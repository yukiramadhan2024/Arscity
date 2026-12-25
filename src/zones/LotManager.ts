import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { LotParcel, ZoneType, ZONE_RULES, BuildingCodeViolation } from './ZoneTypes';
import { BuildingManager } from '../buildings/BuildingManager';
import { MaterialLibrary } from '../materials/MaterialLibrary';
import { freezeStaticHierarchy } from '../core/engine/MatrixOptimizer';
import { PolygonMath, Vec2D } from '../core/math/PolygonMath';
import { InstancedWorldBatcher } from '../world/InstancedWorldBatcher';
import { runoffSimulator } from '../simulation/RunoffSimulator';
import { WasmPhase2Batch, WasmLotSpatialResult } from '../wasm/WasmPhase2Batch';
import { WasmCoreBridge } from '../wasm/WasmCoreBridge';
import type { RoadManager } from '../roads/RoadManager';
import type { LandscapeManager } from '../world/LandscapeManager';
import type { Terrain } from '../world/Terrain';
import type { LotParkedVehicleSlot } from '../simulation/AmbientTrafficSystem';
import {
  VEHICLE_PAINT_PALETTE,
  VEHICLE_ARCHETYPE_SPECS,
  type VehicleArchetype,
} from '../simulation/ProceduralVehicleBuilder';
import type { BuildingInstance } from '../buildings/PrefabTypes';

export const DISTRICT_GRASS_PALETTE = ['#5B8C5A', '#689B63', '#4F7D4E', '#72A36B'] as const;

export interface ParkingGateBarrierState {
  lotId: string;
  position: THREE.Vector3;
  gateGroup: THREE.Group;
  pivotGroup: THREE.Group;
  armMesh: THREE.Mesh;
  currentAngleDeg: number;
  targetAngleDeg: number;
  isOpen: boolean;
}

export type CommuterParkingPhase =
  | 'morning_commute'
  | 'midday_work'
  | 'evening_commute'
  | 'night_home';

export interface CommuterParkingOccupancy {
  phase: CommuterParkingPhase;
  residentialRate: number;
  commercialRate: number;
  parkingLotRate: number;
}

/**
 * Dynamic residential/commercial/parking-lot occupancy profile driven by commuter hours:
 * - Morning commute (06:30 - 09:30): homes empty as commuters fill commercial & public parking lots
 * - Midday work (09:30 - 16:30): commercial & public parking lots peak (~86%), homes quiet (~28%)
 * - Evening commute (16:30 - 19:30): commercial lots drain as residents return home
 * - Night (19:30 - 06:30): residential carports full (~88%), commercial lots quiet (~24%)
 */
export function getParkingCommuterOccupancy(hour: number): CommuterParkingOccupancy {
  const h = ((hour % 24) + 24) % 24;
  if (h >= 6.5 && h < 9.5) {
    const t = (h - 6.5) / 3.0;
    return {
      phase: 'morning_commute',
      residentialRate: THREE.MathUtils.lerp(0.88, 0.30, t),
      commercialRate: THREE.MathUtils.lerp(0.24, 0.86, t),
      parkingLotRate: THREE.MathUtils.lerp(0.28, 0.86, t),
    };
  }
  if (h >= 9.5 && h < 16.5) {
    return {
      phase: 'midday_work',
      residentialRate: 0.28,
      commercialRate: 0.86,
      parkingLotRate: 0.86,
    };
  }
  if (h >= 16.5 && h < 19.5) {
    const t = (h - 16.5) / 3.0;
    return {
      phase: 'evening_commute',
      residentialRate: THREE.MathUtils.lerp(0.30, 0.88, t),
      commercialRate: THREE.MathUtils.lerp(0.86, 0.24, t),
      parkingLotRate: THREE.MathUtils.lerp(0.86, 0.28, t),
    };
  }
  return {
    phase: 'night_home',
    residentialRate: 0.88,
    commercialRate: 0.24,
    parkingLotRate: 0.28,
  };
}

export class LotManager {
  public static readonly PARKING_GATE_TRIGGER_DIST_M = 5.5;
  public static readonly PARKING_GATE_OPEN_DEG = 78;

  public lots: Map<string, LotParcel> = new Map();
  public parkingGateBarriers: Map<string, ParkingGateBarrierState> = new Map();
  public currentOccupancyHour: number | null = null;
  public masterGroup: THREE.Group;
  public readonly fenceBatcher: InstancedWorldBatcher;
  private fenceUnitRailGeom: THREE.BoxGeometry | null = null;
  private fenceUnitPostGeom: THREE.BoxGeometry | null = null;
  private scene: THREE.Scene;
  private buildingManager: BuildingManager;
  public roadManager?: RoadManager;
  public landscapeManager?: LandscapeManager;
  public terrain?: Terrain;

  private lotMeshGroups: Map<string, THREE.Group> = new Map();
  private districtMergedGroups: Map<string, THREE.Group> = new Map();
  public rainPuddleGroup: THREE.Group;
  public rainPuddleMeshes: Map<string, THREE.Mesh> = new Map();
  private rainPuddleMat: THREE.MeshStandardMaterial | null = null;
  private batchDepth: number = 0;
  private pendingLotsUpdated: boolean = false;
  private dirtyMergedBlocks: Set<string> = new Set();
  public selectedLotId: string | null = null;
  public isFirstPersonMode: boolean = false;
  public onSelectionChanged?: () => void;
  public onLotsUpdated?: () => void;

  private nextLotId: number = 1;

  public beginBatch(): void {
    this.batchDepth++;
  }

  public endBatch(notify: boolean = true): void {
    if (this.batchDepth > 0) this.batchDepth--;
    if (this.batchDepth === 0) {
      if (this.dirtyMergedBlocks.size > 0) {
        const blocks = Array.from(this.dirtyMergedBlocks);
        this.dirtyMergedBlocks.clear();
        for (const blockId of blocks) {
          if (!this.districtMergedGroups.has(blockId)) continue;
          const remaining = Array.from(this.lots.values()).filter(
            (l) => l.userData?.districtBlockId === blockId
          );
          if (remaining.length > 0) {
            for (const rem of remaining) {
              if (rem.userData) delete rem.userData.mergedBlockId;
              this.rebuildLotMesh(rem);
            }
            this.mergeDistrictBlockMeshes(blockId, remaining);
          } else {
            this.disposeDistrictMergedBlock(blockId);
          }
        }
      }
      const needNotify = this.pendingLotsUpdated;
      this.pendingLotsUpdated = false;
      if (needNotify && notify && this.onLotsUpdated) {
        this.onLotsUpdated();
      }
    }
  }

  private notifyLotsUpdatedOrDefer(): void {
    if (this.batchDepth > 0) {
      this.pendingLotsUpdated = true;
      return;
    }
    if (this.onLotsUpdated) this.onLotsUpdated();
  }

  constructor(
    scene: THREE.Scene,
    buildingManager: BuildingManager,
    roadManager?: RoadManager,
    landscapeManager?: LandscapeManager
  ) {
    this.scene = scene;
    this.buildingManager = buildingManager;
    this.roadManager = roadManager;
    this.landscapeManager = landscapeManager;
    this.masterGroup = new THREE.Group();
    this.masterGroup.name = 'LotsMasterGroup';
    scene.add(this.masterGroup);
    this.fenceBatcher = new InstancedWorldBatcher(this.masterGroup, 'LotInstancedFences');
    this.rainPuddleGroup = new THREE.Group();
    this.rainPuddleGroup.name = 'LowKdhRainPuddlesGroup';
    if (scene && scene.userData) {
      scene.userData._activeLotManager = this;
    }
  }

  private ensureFenceBatcherRegistered(): void {
    if (this.fenceBatcher.hasSpecies('lot_fence_rail') && this.fenceBatcher.hasSpecies('lot_fence_post')) {
      return;
    }
    const matLib = MaterialLibrary.getInstance();
    if (!this.fenceUnitRailGeom) {
      this.fenceUnitRailGeom = new THREE.BoxGeometry(0.08, 0.90, 1.0);
    }
    if (!this.fenceUnitPostGeom) {
      this.fenceUnitPostGeom = new THREE.BoxGeometry(0.14, 0.94, 0.14);
    }
    this.fenceBatcher.registerSpecies(
      'lot_fence_rail',
      [
        {
          name: 'InstancedLotFenceRails',
          geometry: this.fenceUnitRailGeom,
          material: matLib.getMaterial('wood', { color: 0x9a7b56, roughness: 0.85 }),
          castShadow: true,
          receiveShadow: true,
        },
      ],
      128
    );
    this.fenceBatcher.registerSpecies(
      'lot_fence_post',
      [
        {
          name: 'InstancedLotFencePosts',
          geometry: this.fenceUnitPostGeom,
          material: matLib.getMaterial('stone_plinth', { color: 0xe2e8f0, roughness: 0.88 }),
          castShadow: true,
          receiveShadow: true,
        },
      ],
      128
    );
  }

  public setDependencies(roadManager?: RoadManager, landscapeManager?: LandscapeManager): void {
    if (roadManager) this.roadManager = roadManager;
    if (landscapeManager) this.landscapeManager = landscapeManager;
    this.evaluateAllLots();
  }

  /**
   * Smart Block Subdivider: Subdivides a rectangular area into a regular grid
   * of uniform parcels, each automatically calibrated to face the nearest road.
   */
  public subdivideBlock(
    center: THREE.Vector3,
    blockWidth: number,
    blockLength: number,
    parcelWidth: number = 10,
    parcelLength: number = 20,
    zone: ZoneType = 'residential'
  ): LotParcel[] {
    const createdParcels: LotParcel[] = [];
    const safeBlockW = Math.max(1, Math.abs(blockWidth));
    const safeBlockL = Math.max(1, Math.abs(blockLength));
    const safeParcelW = Math.max(1, Math.abs(parcelWidth));
    const safeParcelL = Math.max(1, Math.abs(parcelLength));

    const cols = Math.max(1, Math.floor(safeBlockW / safeParcelW));
    const rows = Math.max(1, Math.floor(safeBlockL / safeParcelL));

    const actualW = safeBlockW / cols;
    const actualL = safeBlockL / rows;

    const startX = center.x - safeBlockW / 2 + actualW / 2;
    const startZ = center.z - safeBlockL / 2 + actualL / 2;

    for (let c = 0; c < cols; c++) {
      for (let r = 0; r < rows; r++) {
        const px = startX + c * actualW;
        const pz = startZ + r * actualL;
        const pos = new THREE.Vector3(px, center.y, pz);

        const parcel = this.createLot(pos, actualW, actualL, zone);

        if (this.roadManager) {
          const nearest = this.roadManager.findNearestRoadEdge(pos);
          if (nearest) {
            const dx = nearest.closestPt.x - pos.x;
            const dz = nearest.closestPt.z - pos.z;
            if (Math.abs(dz) >= Math.abs(dx)) {
              parcel.frontEdgeIndex = dz > 0 ? 0 : 2;
            } else {
              parcel.frontEdgeIndex = dx > 0 ? 1 : 3;
            }
          }
        }

        createdParcels.push(parcel);
      }
    }

    if (this.onLotsUpdated) this.onLotsUpdated();
    return createdParcels;
  }

  public static formatIndonesianInt(n: number): string {
    const rounded = Math.max(0, Math.round(n));
    return rounded.toString().replace(/\B(?=(\d{3})+(?!\d))/g, '.');
  }

  public static formatParkingBadgeText(areaM2: number, stallCount: number): string {
    return `Luas ${LotManager.formatIndonesianInt(areaM2)} m2 - ${Math.max(0, Math.round(stallCount))} Slot Parkir`;
  }

  public static computePolygonAreaAndCentroid(poly: Vec2D[]): { areaM2: number; centroid: Vec2D } {
    if (!poly || poly.length < 3) {
      return { areaM2: 0, centroid: { x: 0, y: 0 } };
    }
    let signedArea2 = 0;
    let cx = 0;
    let cy = 0;
    for (let i = 0; i < poly.length; i++) {
      const p0 = poly[i];
      const p1 = poly[(i + 1) % poly.length];
      const cross = p0.x * p1.y - p1.x * p0.y;
      signedArea2 += cross;
      cx += (p0.x + p1.x) * cross;
      cy += (p0.y + p1.y) * cross;
    }
    const area = Math.abs(signedArea2) * 0.5;
    if (area < 1e-4) {
      let sx = 0;
      let sy = 0;
      for (const p of poly) {
        sx += p.x;
        sy += p.y;
      }
      return { areaM2: 0, centroid: { x: sx / poly.length, y: sy / poly.length } };
    }
    const factor = 1 / (3 * signedArea2);
    return {
      areaM2: Math.round(area * 10) / 10,
      centroid: { x: cx * factor, y: cy * factor }
    };
  }

  /**
   * Computes 2.5m x 5.0m parking stalls aligned with the longest polygon edge,
   * separated by 6.0m two-way circulation aisles, inset safely inside the polygon boundary.
   */
  public static computeParkingLotLayout(poly: Vec2D[]): {
    areaM2: number;
    centroid: Vec2D;
    longestEdgeIndex: number;
    axisU: Vec2D;
    axisV: Vec2D;
    stalls: { center: Vec2D; facingSign: 1 | -1 }[];
    aisles: { start: Vec2D; end: Vec2D }[];
    badgeText: string;
  } {
    const { areaM2, centroid } = LotManager.computePolygonAreaAndCentroid(poly);
    if (!poly || poly.length < 3 || areaM2 < 12) {
      return {
        areaM2,
        centroid,
        longestEdgeIndex: 0,
        axisU: { x: 1, y: 0 },
        axisV: { x: 0, y: 1 },
        stalls: [],
        aisles: [],
        badgeText: LotManager.formatParkingBadgeText(areaM2, 0)
      };
    }

    // 1. Find longest polygon edge
    let longestEdgeIndex = 0;
    let maxEdgeLen = -1;
    for (let i = 0; i < poly.length; i++) {
      const a = poly[i];
      const b = poly[(i + 1) % poly.length];
      const len = Math.hypot(b.x - a.x, b.y - a.y);
      if (len > maxEdgeLen) {
        maxEdgeLen = len;
        longestEdgeIndex = i;
      }
    }
    const pA = poly[longestEdgeIndex];
    const pB = poly[(longestEdgeIndex + 1) % poly.length];
    const eLen = Math.max(1e-4, Math.hypot(pB.x - pA.x, pB.y - pA.y));
    const axisU: Vec2D = { x: (pB.x - pA.x) / eLen, y: (pB.y - pA.y) / eLen };
    const axisV: Vec2D = { x: -axisU.y, y: axisU.x };

    const toLocal = (w: Vec2D) => {
      const dx = w.x - centroid.x;
      const dy = w.y - centroid.y;
      return { u: dx * axisU.x + dy * axisU.y, v: dx * axisV.x + dy * axisV.y };
    };
    const toWorld = (u: number, v: number): Vec2D => ({
      x: centroid.x + u * axisU.x + v * axisV.x,
      y: centroid.y + u * axisU.y + v * axisV.y
    });

    let minU = Infinity;
    let maxU = -Infinity;
    let minV = Infinity;
    let maxV = -Infinity;
    for (const p of poly) {
      const loc = toLocal(p);
      minU = Math.min(minU, loc.u);
      maxU = Math.max(maxU, loc.u);
      minV = Math.min(minV, loc.v);
      maxV = Math.max(maxV, loc.v);
    }

    const STALL_W = 2.5;
    const STALL_D = 5.0;
    const AISLE_W = 6.0;
    const MARGIN = 0.65;

    const isInsideWithMargin = (pt: Vec2D, margin: number): boolean => {
      if (!PolygonMath.isPointInPolygon(pt, poly)) return false;
      if (margin <= 0) return true;
      for (let i = 0; i < poly.length; i++) {
        const d = PolygonMath.distancePointToSegment(pt, poly[i], poly[(i + 1) % poly.length]);
        if (d < margin) return false;
      }
      return true;
    };

    const stalls: { center: Vec2D; facingSign: 1 | -1 }[] = [];
    const aisles: { start: Vec2D; end: Vec2D }[] = [];

    const spanV = maxV - minV - MARGIN * 2;
    const rowSpecs: { vCenter: number; facingSign: 1 | -1 }[] = [];
    const aisleVs: number[] = [];

    if (spanV >= STALL_D * 2 + AISLE_W) {
      // Double-loaded module repeating every (STALL_D + AISLE_W + STALL_D = 16m)
      let cursorV = minV + MARGIN;
      while (cursorV + STALL_D <= maxV - MARGIN + 0.05) {
        // Bottom stall row facing +V into aisle
        rowSpecs.push({ vCenter: cursorV + STALL_D * 0.5, facingSign: 1 });
        cursorV += STALL_D;

        if (cursorV + AISLE_W <= maxV - MARGIN + 0.5) {
          aisleVs.push(cursorV + AISLE_W * 0.5);
          cursorV += AISLE_W;

          if (cursorV + STALL_D <= maxV - MARGIN + 0.05) {
            // Top stall row facing -V into aisle
            rowSpecs.push({ vCenter: cursorV + STALL_D * 0.5, facingSign: -1 });
            cursorV += STALL_D + 0.6; // Buffer island between bays
          }
        } else {
          break;
        }
      }
    } else if (spanV >= STALL_D) {
      // Single-loaded row + circulation lane
      const vRow = minV + MARGIN + STALL_D * 0.5;
      rowSpecs.push({ vCenter: vRow, facingSign: 1 });
      if (maxV - (minV + MARGIN + STALL_D) >= 3.5) {
        aisleVs.push(minV + MARGIN + STALL_D + Math.min(AISLE_W * 0.5, (maxV - (minV + MARGIN + STALL_D)) * 0.5));
      }
    }

    for (const row of rowSpecs) {
      for (let u = minU + MARGIN + STALL_W * 0.5; u <= maxU - MARGIN - STALL_W * 0.5 + 0.01; u += STALL_W) {
        const hw = STALL_W * 0.48;
        const hd = STALL_D * 0.48;
        const c0 = toWorld(u - hw, row.vCenter - hd);
        const c1 = toWorld(u + hw, row.vCenter - hd);
        const c2 = toWorld(u + hw, row.vCenter + hd);
        const c3 = toWorld(u - hw, row.vCenter + hd);
        if (
          isInsideWithMargin(c0, 0.35) &&
          isInsideWithMargin(c1, 0.35) &&
          isInsideWithMargin(c2, 0.35) &&
          isInsideWithMargin(c3, 0.35)
        ) {
          stalls.push({ center: toWorld(u, row.vCenter), facingSign: row.facingSign });
        }
      }
    }

    for (const av of aisleVs) {
      let firstU: number | null = null;
      let lastU: number | null = null;
      for (let u = minU + 1.5; u <= maxU - 1.5; u += 1.0) {
        const wPt = toWorld(u, av);
        if (isInsideWithMargin(wPt, 0.8)) {
          if (firstU === null) firstU = u;
          lastU = u;
        }
      }
      if (firstU !== null && lastU !== null && lastU - firstU >= 4.0) {
        aisles.push({ start: toWorld(firstU, av), end: toWorld(lastU, av) });
      }
    }

    return {
      areaM2,
      centroid,
      longestEdgeIndex,
      axisU,
      axisV,
      stalls,
      aisles,
      badgeText: LotManager.formatParkingBadgeText(areaM2, stalls.length)
    };
  }

  public createPolygonLot(
    polygonPoints: Vec2D[],
    zone: ZoneType = 'parking_lot',
    dimensions?: { width?: number; length?: number; rotationY?: number }
  ): LotParcel {
    const cleanPoly = polygonPoints.map((p) => ({ x: p.x, y: p.y }));
    const { areaM2, centroid } = LotManager.computePolygonAreaAndCentroid(cleanPoly);
    let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
    for (const p of cleanPoly) {
      minX = Math.min(minX, p.x);
      maxX = Math.max(maxX, p.x);
      minZ = Math.min(minZ, p.y);
      maxZ = Math.max(maxZ, p.y);
    }
    const width = Math.max(4, dimensions?.width ?? (maxX - minX));
    const length = Math.max(4, dimensions?.length ?? (maxZ - minZ));
    const id = `lot_${this.nextLotId++}`;

    const parcel: LotParcel = {
      id,
      name: zone === 'parking_lot' ? `Parkir Terpadu #${this.nextLotId - 1}` : `Kavling #${this.nextLotId - 1}`,
      zone,
      position: new THREE.Vector3(centroid.x, 0, centroid.y),
      rotationY: dimensions?.rotationY,
      width,
      length,
      areaM2: Math.max(16, areaM2),
      polygon: cleanPoly,
      containedBuildingIds: [],
      metrics: {
        groundFootprintM2: 0,
        totalFloorAreaM2: 0,
        greenAreaM2: Math.round(areaM2 * 0.16),
        pavedAreaM2: Math.round(areaM2 * 0.84),
        kdbPercent: 0,
        klbRatio: 0,
        kdhPercent: 16,
        gsbFrontActualM: 1.5,
        gsbSideActualM: 1.5,
        gsbRearActualM: 1.5,
        gsbDistanceM: 1.5,
        maxFloors: 0
      },
      violations: []
    };

    this.lots.set(id, parcel);
    this.evaluateBuildingCode(parcel);
    this.rebuildLotMesh(parcel);
    this.notifyLotsUpdatedOrDefer();
    return parcel;
  }

  public createLot(
    position: THREE.Vector3,
    width: number,
    length: number,
    zone: ZoneType = 'residential'
  ): LotParcel {
    const id = `lot_${this.nextLotId++}`;
    const areaM2 = width * length;

    const parcel: LotParcel = {
      id,
      name: `Kavling #${this.nextLotId - 1}`,
      zone,
      position: position.clone(),
      width,
      length,
      areaM2,
      containedBuildingIds: [],
      metrics: {
        groundFootprintM2: 0,
        totalFloorAreaM2: 0,
        greenAreaM2: 0,
        pavedAreaM2: areaM2,
        kdbPercent: 0,
        klbRatio: 0,
        kdhPercent: 0,
        gsbFrontActualM: 4.0,
        gsbSideActualM: 3.0,
        gsbRearActualM: 3.0,
        gsbDistanceM: 4.0,
        maxFloors: 0
      },
      violations: []
    };

    this.lots.set(id, parcel);
    this.evaluateBuildingCode(parcel);
    this.rebuildLotMesh(parcel);

    if (this.onLotsUpdated) this.onLotsUpdated();
    return parcel;
  }

  public removeLot(id: string): boolean {
    if (!this.lots.has(id)) return false;

    this.fenceBatcher.removeByPrefix(`${id}:fence:`);
    this.parkingGateBarriers.delete(id);
    const group = this.lotMeshGroups.get(id);
    if (group) {
      this.masterGroup.remove(group);
      this.disposeGroup(group);
      this.lotMeshGroups.delete(id);
    }
    this.masterGroup.userData._cachedBoundingSphere = undefined;

    if (this.selectedLotId === id) {
      this.selectedLotId = null;
      if (this.onSelectionChanged) this.onSelectionChanged();
    }

    this.lots.delete(id);
    const mergedBlockId = group?.userData?.mergedBlockId || undefined;
    if (mergedBlockId && this.districtMergedGroups.has(mergedBlockId)) {
      if (this.batchDepth > 0) {
        this.dirtyMergedBlocks.add(mergedBlockId);
      } else {
        const remaining = Array.from(this.lots.values()).filter(
          (l) => l.userData?.districtBlockId === mergedBlockId
        );
        if (remaining.length > 0) {
          for (const rem of remaining) {
            if (rem.userData) delete rem.userData.mergedBlockId;
            this.rebuildLotMesh(rem);
          }
          this.mergeDistrictBlockMeshes(mergedBlockId, remaining);
        } else {
          this.disposeDistrictMergedBlock(mergedBlockId);
        }
      }
    }
    this.notifyLotsUpdatedOrDefer();
    return true;
  }

  public setLotZone(lotId: string, newZone: ZoneType): void {
    const lot = this.lots.get(lotId);
    if (!lot) return;

    lot.zone = newZone;
    this.evaluateBuildingCode(lot);
    this.rebuildLotMesh(lot);
    if (this.onLotsUpdated) this.onLotsUpdated();
  }

  /**
   * Get 2D lot boundary corners in world coordinate space (counter-clockwise).
   * Edge 0: C0 -> C1 (North / top edge)
   * Edge 1: C1 -> C2 (East / right edge)
   * Edge 2: C2 -> C3 (South / bottom edge)
   * Edge 3: C3 -> C0 (West / left edge)
   */
  public getLotCorners2D(lot: LotParcel): Vec2D[] {
    if (lot.polygon && lot.polygon.length >= 3) {
      return lot.polygon;
    }
    const hw = lot.width * 0.5;
    const hl = lot.length * 0.5;
    const cx = lot.position.x;
    const cz = lot.position.z;
    const rotY = lot.rotationY ?? lot.userData?.rotationY ?? 0;

    if (Math.abs(rotY) > 1e-4) {
      const cosR = Math.cos(rotY);
      const sinR = Math.sin(rotY);
      const rotateCorner = (lx: number, lz: number): Vec2D => ({
        x: cx + lx * cosR + lz * sinR,
        y: cz - lx * sinR + lz * cosR,
      });
      return [
        rotateCorner(-hw, -hl), // C0
        rotateCorner(hw, -hl),  // C1
        rotateCorner(hw, hl),   // C2
        rotateCorner(-hw, hl),  // C3
      ];
    }

    return [
      { x: cx - hw, y: cz - hl }, // C0: North-West
      { x: cx + hw, y: cz - hl }, // C1: North-East
      { x: cx + hw, y: cz + hl }, // C2: South-East
      { x: cx - hw, y: cz + hl }, // C3: South-West
    ];
  }

  /**
   * Identifies lot edges and detects which edge faces the nearest road (Front Edge).
   * Supports both straight road edges and curved Bezier roads (`getNearestRoadSample`).
   * Returns indices: front, rear, sideIndices.
   */
  public getLotEdgeClassification(lot: LotParcel): {
    frontIdx: number;
    rearIdx: number;
    sideIndices: number[];
  } {
    const corners = this.getLotCorners2D(lot);
    const n = corners.length;
    let frontIdx = Math.min(2, n - 1);

    if (lot.userData?.lockFrontEdgeIndex && typeof lot.frontEdgeIndex === 'number') {
      frontIdx = ((lot.frontEdgeIndex % n) + n) % n;
    } else if (this.roadManager && this.roadManager.graph.edges.size > 0) {
      let minDistanceToRoad = Infinity;
      const samplePt = new THREE.Vector2();
      const hasBezierSampler = typeof this.roadManager.getNearestRoadSample === 'function';

      for (let i = 0; i < n; i++) {
        const p1 = corners[i];
        const p2 = corners[(i + 1) % n];
        const edgeMid = { x: (p1.x + p2.x) * 0.5, y: (p1.y + p2.y) * 0.5 };

        if (hasBezierSampler) {
          samplePt.set(edgeMid.x, edgeMid.y);
          const s = this.roadManager.getNearestRoadSample(samplePt);
          if (s && s.distance < minDistanceToRoad) {
            minDistanceToRoad = s.distance;
            frontIdx = i;
          }
        } else {
          for (const edge of this.roadManager.graph.edges.values()) {
            const sNode = this.roadManager.graph.nodes.get(edge.startNodeId);
            const eNode = this.roadManager.graph.nodes.get(edge.endNodeId);
            if (!sNode || !eNode) continue;

            const segA = { x: sNode.position.x, y: sNode.position.z };
            const segB = { x: eNode.position.x, y: eNode.position.z };
            const dist = PolygonMath.distancePointToSegment(edgeMid, segA, segB);

            if (dist < minDistanceToRoad) {
              minDistanceToRoad = dist;
              frontIdx = i;
            }
          }
        }
      }
    }

    const rearIdx = (frontIdx + Math.max(1, Math.floor(n / 2))) % n;
    const sideIndices: number[] = [];
    for (let i = 0; i < n; i++) {
      if (i !== frontIdx && i !== rearIdx) {
        sideIndices.push(i);
      }
    }

    return { frontIdx, rearIdx, sideIndices };
  }

  public evaluateBuildingCode(lot: LotParcel, precomputedSpatial?: WasmLotSpatialResult): void {
    if (lot.zone === 'parking_lot') {
      const poly = this.getLotCorners2D(lot);
      const layout = LotManager.computeParkingLotLayout(poly);
      lot.areaM2 = Math.max(16, layout.areaM2);
      lot.parkingCapacity = layout.stalls.length;
      lot.userData = {
        ...(lot.userData || {}),
        parkingCapacity: layout.stalls.length,
        infoBadgeText: layout.badgeText
      };
      const greenM2 = Math.round(lot.areaM2 * 0.16);
      lot.metrics = {
        groundFootprintM2: 0,
        totalFloorAreaM2: 0,
        greenAreaM2: greenM2,
        pavedAreaM2: Math.max(0, lot.areaM2 - greenM2),
        kdbPercent: 0,
        klbRatio: 0,
        kdhPercent: 16,
        gsbFrontActualM: 1.5,
        gsbSideActualM: 1.5,
        gsbRearActualM: 1.5,
        gsbDistanceM: 1.5,
        maxFloors: 0
      };
      lot.violations = [];
      return;
    }

    const rule = ZONE_RULES[lot.zone];
    const lotCorners = this.getLotCorners2D(lot);
    const { frontIdx, rearIdx, sideIndices } = this.getLotEdgeClassification(lot);

    // Edges of the lot
    const lotEdges = lotCorners.map((pt, idx) => ({
      start: pt,
      end: lotCorners[(idx + 1) % lotCorners.length]
    }));

    const insideBuildingIds: string[] = [];
    let groundArea = 0;
    let totalFloorArea = 0;
    let highestFloor = 0;

    let minGsbFront = Infinity;
    let minGsbSide = Infinity;
    let minGsbRear = Infinity;

    const violations: BuildingCodeViolation[] = [];

    if (precomputedSpatial) {
      groundArea = precomputedSpatial.groundArea;
      totalFloorArea = precomputedSpatial.totalFloorArea;
      highestFloor = precomputedSpatial.highestFloor;
      minGsbFront = precomputedSpatial.minGsbFront;
      minGsbSide = precomputedSpatial.minGsbSide;
      minGsbRear = precomputedSpatial.minGsbRear;

      for (const match of precomputedSpatial.matches) {
        const bld = match.building;
        insideBuildingIds.push(bld.id);
        if (match.oobFlag === 2) {
          violations.push({
            code: 'CROSS_LOTS',
            title: 'Bangunan Melintasi Batas Kavling',
            actual: 'Melintasi 2 kavling',
            allowed: '1 kavling utuh',
            message: `Bangunan '${bld.name}' berdiri melintasi dua kavling berbeda.`,
            advice: 'Posisikan bangunan seutuhnya dalam satu kepemilikan kavling atau satukan kavling terlebih dahulu.'
          });
        } else if (match.oobFlag === 1) {
          violations.push({
            code: 'OUT_OF_BOUNDS',
            title: 'Bangunan Keluar Batas Kavling',
            actual: 'Menjorok ke luar',
            allowed: 'Dalam kavling',
            message: `Sebagian tapak bangunan '${bld.name}' menjorok keluar dari batas kavling.`,
            advice: 'Kecilkan ukuran bangunan atau geser posisinya agar seluruh tapak berada di dalam kavling.'
          });
        }
      }
    } else {
      // Find and evaluate all buildings against this lot's polygon footprint
      for (const bld of this.buildingManager.buildings.values()) {
        const bldFootprint = BuildingManager.getBuildingWorldFootprint(bld);
        if (bldFootprint.length < 3) continue;

        const bldPoly: Vec2D[] = bldFootprint.map((p) => ({ x: p.x, y: p.y }));

        // Check how many vertices are inside this lot
        let insideCount = 0;
        for (const v of bldPoly) {
          if (PolygonMath.isPointInPolygon(v, lotCorners)) {
            insideCount++;
          }
        }

        // Check if center or any part is inside lot
        const bldCenter: Vec2D = { x: bld.position.x, y: bld.position.z };
        const centerInside = PolygonMath.isPointInPolygon(bldCenter, lotCorners);

        if (insideCount > 0 || centerInside) {
          insideBuildingIds.push(bld.id);

          const bldGround = BuildingManager.getBuildingGroundArea(bld);
          const bldTotal = BuildingManager.getBuildingTotalFloorArea(bld);
          groundArea += bldGround;
          totalFloorArea += bldTotal;
          highestFloor = Math.max(highestFloor, bld.floorCount);

          // Check OUT_OF_BOUNDS or CROSS_LOTS
          if (insideCount < bldPoly.length) {
            // Check if outer vertices fall into another lot
            let fallsIntoOtherLot = false;
            for (const otherLot of this.lots.values()) {
              if (otherLot.id === lot.id) continue;
              const otherCorners = this.getLotCorners2D(otherLot);
              for (const v of bldPoly) {
                if (PolygonMath.isPointInPolygon(v, otherCorners)) {
                  fallsIntoOtherLot = true;
                  break;
                }
              }
              if (fallsIntoOtherLot) break;
            }

            if (fallsIntoOtherLot) {
              violations.push({
                code: 'CROSS_LOTS',
                title: 'Bangunan Melintasi Batas Kavling',
                actual: 'Melintasi 2 kavling',
                allowed: '1 kavling utuh',
                message: `Bangunan '${bld.name}' berdiri melintasi dua kavling berbeda.`,
                advice: 'Posisikan bangunan seutuhnya dalam satu kepemilikan kavling atau satukan kavling terlebih dahulu.'
              });
            } else {
              violations.push({
                code: 'OUT_OF_BOUNDS',
                title: 'Bangunan Keluar Batas Kavling',
                actual: 'Menjorok ke luar',
                allowed: 'Dalam kavling',
                message: `Sebagian tapak bangunan '${bld.name}' menjorok keluar dari batas kavling.`,
                advice: 'Kecilkan ukuran bangunan atau geser posisinya agar seluruh tapak berada di dalam kavling.'
              });
            }
          }

          // Measure GSB: Shortest distance to Front, Side, and Rear edges
          const dFront = PolygonMath.minDistancePolygonToSegment(
            bldPoly,
            lotEdges[frontIdx].start,
            lotEdges[frontIdx].end
          );
          const dRear = PolygonMath.minDistancePolygonToSegment(
            bldPoly,
            lotEdges[rearIdx].start,
            lotEdges[rearIdx].end
          );
          const dSide = Math.min(
            PolygonMath.minDistancePolygonToSegment(bldPoly, lotEdges[sideIndices[0]].start, lotEdges[sideIndices[0]].end),
            PolygonMath.minDistancePolygonToSegment(bldPoly, lotEdges[sideIndices[1]].start, lotEdges[sideIndices[1]].end)
          );

          if (dFront < minGsbFront) minGsbFront = dFront;
          if (dSide < minGsbSide) minGsbSide = dSide;
          if (dRear < minGsbRear) minGsbRear = dRear;
        }
      }
    }

    lot.containedBuildingIds = insideBuildingIds;

    // Evaluate true green area from LandscapeManager (unmarked space is paved, not green)
    const walkwayArea = this.buildingManager && typeof (this.buildingManager as any).getWalkwayAreaInLot === 'function'
      ? (this.buildingManager as any).getWalkwayAreaInLot(lot)
      : 0;
    const rawGreenArea = this.landscapeManager ? this.landscapeManager.getGreenAreaInLot(lot) : 0;
    const greenArea = Math.max(0, rawGreenArea - walkwayArea);
    const pavedArea = Math.max(0, lot.areaM2 - groundArea - greenArea);

    const kdb = Math.min(100, Math.round((groundArea / lot.areaM2) * 100));
    const klb = parseFloat((totalFloorArea / lot.areaM2).toFixed(2));
    const kdh = Math.min(100, Math.round((greenArea / lot.areaM2) * 100));

    const gsbFrontActual = isFinite(minGsbFront) ? parseFloat(minGsbFront.toFixed(1)) : lot.length * 0.5;
    const gsbSideActual = isFinite(minGsbSide) ? parseFloat(minGsbSide.toFixed(1)) : lot.width * 0.5;
    const gsbRearActual = isFinite(minGsbRear) ? parseFloat(minGsbRear.toFixed(1)) : lot.length * 0.5;
    const gsbMinOverall = Math.min(gsbFrontActual, gsbSideActual, gsbRearActual);

    lot.metrics = {
      groundFootprintM2: groundArea,
      totalFloorAreaM2: totalFloorArea,
      greenAreaM2: greenArea,
      pavedAreaM2: pavedArea,
      walkwayAreaM2: walkwayArea,
      kdbPercent: kdb,
      klbRatio: klb,
      kdhPercent: kdh,
      gsbFrontActualM: gsbFrontActual,
      gsbSideActualM: gsbSideActual,
      gsbRearActualM: gsbRearActual,
      gsbDistanceM: gsbMinOverall,
      maxFloors: highestFloor
    };

    // 1. KDB violation
    if (kdb > rule.maxKDB) {
      violations.push({
        code: 'KDB',
        title: 'Pelanggaran KDB (Kepadatan Lahan Berlebih)',
        actual: `${kdb}%`,
        allowed: `maks ${rule.maxKDB}%`,
        message: `KDB ${kdb}% melebihi batas zonasi ${rule.maxKDB}%. Lahan terlalu padat tertutup bangunan.`,
        advice: 'Kecilkan denah bangunan atau sisakan ruang terbuka agar resapan air hujan optimal.'
      });
    }

    // 2. KLB violation
    if (klb > rule.maxKLB) {
      violations.push({
        code: 'KLB',
        title: 'Pelanggaran KLB (Kapasitas Lantai Berlebih)',
        actual: `${klb}`,
        allowed: `maks ${rule.maxKLB}`,
        message: `KLB ${klb} melebihi batas zonasi ${rule.maxKLB}. Luas lantai total terlalu masif untuk daya dukung lingkungan.`,
        advice: 'Kurangi jumlah lantai atau kurangi luas lantai atas (buat teras/setback).'
      });
    }

    // 3. KDH violation (true green area test)
    if (kdh < rule.minKDH) {
      violations.push({
        code: 'KDH',
        title: 'Kekurangan Ruang Terbuka Hijau (KDH)',
        actual: `${kdh}%`,
        allowed: `min ${rule.minKDH}%`,
        message: `KDH ${kdh}% kurang dari syarat minimum ${rule.minKDH}%. Sisa lahan tanpa lansekap dihitung sebagai perkerasan.`,
        advice: 'Tanam pohon peneduh atau buat taman berumput menggunakan alat Lansekap.'
      });
    }

    // 4. Height violation
    if (highestFloor > rule.maxFloors) {
      violations.push({
        code: 'HEIGHT',
        title: 'Tinggi Bangunan Melebihi Batas',
        actual: `${highestFloor} lantai`,
        allowed: `maks ${rule.maxFloors} lantai`,
        message: `Tinggi ${highestFloor} lantai melebihi batas zonasi ${rule.maxFloors} lantai.`,
        advice: 'Pangkas jumlah lantai agar sesuai dengan karakter kawasan peruntukan.'
      });
    }

    // 5. GSB Front violation
    if (insideBuildingIds.length > 0 && gsbFrontActual < rule.minGSBFront) {
      violations.push({
        code: 'GSB_FRONT',
        title: 'Pelanggaran GSB Depan (Menjorok ke Jalan)',
        actual: `${gsbFrontActual} m`,
        allowed: `min ${rule.minGSBFront} m`,
        message: `Jarak dinding ke sisi jalan ${gsbFrontActual}m lebih kecil dari sempadan jalan minimum ${rule.minGSBFront}m.`,
        advice: 'Mundurkan bangunan dari arah jalan agar berada di belakang garis sempadan muka.'
      });
    }

    // 6. GSB Side violation
    if (insideBuildingIds.length > 0 && gsbSideActual < rule.minGSBSide) {
      violations.push({
        code: 'GSB_SIDE',
        title: 'Pelanggaran GSB Samping (Terlalu Rapat Tetangga)',
        actual: `${gsbSideActual} m`,
        allowed: `min ${rule.minGSBSide} m`,
        message: `Jarak samping ${gsbSideActual}m lebih kecil dari jarak bebas samping minimum ${rule.minGSBSide}m.`,
        advice: 'Sisakan celah samping untuk sirkulasi udara alami dan jalur evakuasi kebakaran.'
      });
    }

    // 7. GSB Rear violation
    if (insideBuildingIds.length > 0 && gsbRearActual < rule.minGSBRear) {
      violations.push({
        code: 'GSB_REAR',
        title: 'Pelanggaran GSB Belakang',
        actual: `${gsbRearActual} m`,
        allowed: `min ${rule.minGSBRear} m`,
        message: `Jarak belakang ${gsbRearActual}m lebih kecil dari sempadan belakang minimum ${rule.minGSBRear}m.`,
        advice: 'Sisakan halaman belakang untuk ruang terbuka dan resapan air.'
      });
    }

    // 8. GSS (Garis Sempadan Sungai) Check (Permen PUPR No. 28/PRT/M/2015)
    if (this.landscapeManager && insideBuildingIds.length > 0) {
      let minRiverDistance = Infinity;
      for (const item of this.landscapeManager.items.values()) {
        if (item.type === 'river_segment') {
          const rW = item.width || 12;
          const rL = item.length || 24;
          for (const bldId of insideBuildingIds) {
            const bld = this.buildingManager.buildings.get(bldId);
            if (bld) {
              const dx = Math.max(0, Math.abs(bld.position.x - item.position.x) - (rW / 2 + bld.width / 2));
              const dz = Math.max(0, Math.abs(bld.position.z - item.position.z) - (rL / 2 + bld.length / 2));
              const d = Math.hypot(dx, dz);
              if (d < minRiverDistance) minRiverDistance = d;
            }
          }
        }
      }

      if (minRiverDistance < 10.0) {
        violations.push({
          code: 'GSS',
          title: 'Pelanggaran Garis Sempadan Sungai (GSS)',
          actual: `${minRiverDistance.toFixed(1)} m`,
          allowed: 'min 10.0 m',
          message: `Jarak bangunan ke tepi alur sungai (${minRiverDistance.toFixed(1)} m) kurang dari batas sempadan 10.0 m (Permen PUPR No. 28/PRT/M/2015).`,
          advice: 'Mundurkan tapak bangunan minimal 10 meter dari tepi sungai dan pertahankan sabuk hijau sempadan.'
        });
      }
    }

    lot.violations = violations;
  }

  public evaluateAllLots(): void {
    const spatialBatch =
      this.lots.size > 0 && this.buildingManager?.buildings?.size > 0
        ? WasmPhase2Batch.evaluateLotsSpatialBatch(this, this.buildingManager)
        : null;
    for (const lot of this.lots.values()) {
      this.evaluateBuildingCode(lot, spatialBatch?.get(lot.id));
      this.rebuildLotMesh(lot);
    }
    if (this.buildingManager && typeof (this.buildingManager as any).updateArcadeCanopies === 'function') {
      (this.buildingManager as any).updateArcadeCanopies();
    }
  }

  private static carBodyGeom: THREE.BufferGeometry | null = null;
  private static carCabinGeom: THREE.BufferGeometry | null = null;
  private static carWheelsGeom: THREE.BufferGeometry | null = null;
  private static lampStructGeom: THREE.BufferGeometry | null = null;
  private static lampLensGeom: THREE.BufferGeometry | null = null;

  private static safeMerge(geometries: THREE.BufferGeometry[]): THREE.BufferGeometry {
    if (geometries.length === 0) return new THREE.BoxGeometry(0.1, 0.1, 0.1);
    if (geometries.length === 1) return geometries[0];
    const hasIdx = geometries.some((g) => g.index !== null);
    const hasNonIdx = geometries.some((g) => g.index === null);
    const needNonIdx = hasIdx && hasNonIdx;
    const prepared = geometries.map((g) => {
      const work = needNonIdx && g.index !== null ? g.toNonIndexed() : g;
      if (work !== g) g.dispose();
      return work;
    });
    const merged = mergeGeometries(prepared, false);
    if (merged) {
      prepared.forEach((g) => g.dispose());
      return merged;
    }
    return prepared[0];
  }

  public setFirstPersonMode(active: boolean): void {
    this.isFirstPersonMode = active;
    for (const group of this.lotMeshGroups.values()) {
      group.traverse((obj) => {
        if (obj.userData?.isParkingInfoBadge === true || obj.name === 'ParkingInfoBadge') {
          obj.visible = !active;
        }
      });
    }
  }

  private createParkingGardenLamp(): THREE.Group {
    const lamp = new THREE.Group();
    lamp.name = 'ParkingLightPole';

    const matLib = MaterialLibrary.getInstance();
    const poleMat = matLib.getPooledStandardMaterial('parking_lamp_pole', () => new THREE.MeshStandardMaterial({
      color: 0x1e293b,
      roughness: 0.45,
      metalness: 0.65
    }));
    const bulbMat = matLib.getPooledBasicMaterial('parking_lamp_bulb', () => new THREE.MeshBasicMaterial({ color: 0xfef3c7 }));

    if (!LotManager.lampStructGeom) {
      const poleG = new THREE.CylinderGeometry(0.06, 0.09, 4.4, 10);
      poleG.translate(0, 2.2, 0);
      const crossArmG = new THREE.BoxGeometry(1.2, 0.07, 0.12);
      crossArmG.translate(0, 4.38, 0);
      const headL = new THREE.BoxGeometry(0.32, 0.09, 0.22);
      headL.translate(-0.52, 4.35, 0);
      const headR = new THREE.BoxGeometry(0.32, 0.09, 0.22);
      headR.translate(0.52, 4.35, 0);
      LotManager.lampStructGeom = LotManager.safeMerge([poleG, crossArmG, headL, headR]);
      LotManager.lampStructGeom.userData.isSharedGeometry = true;
    }
    if (!LotManager.lampLensGeom) {
      const lensL = new THREE.PlaneGeometry(0.26, 0.16);
      lensL.rotateX(Math.PI / 2);
      lensL.translate(-0.52, 4.30, 0);
      const lensR = new THREE.PlaneGeometry(0.26, 0.16);
      lensR.rotateX(Math.PI / 2);
      lensR.translate(0.52, 4.30, 0);
      LotManager.lampLensGeom = LotManager.safeMerge([lensL, lensR]);
      LotManager.lampLensGeom.userData.isSharedGeometry = true;
    }

    const poleMesh = new THREE.Mesh(LotManager.lampStructGeom, poleMat);
    poleMesh.castShadow = true;
    lamp.add(poleMesh);

    const lensMesh = new THREE.Mesh(LotManager.lampLensGeom, bulbMat);
    lensMesh.castShadow = false;
    lamp.add(lensMesh);

    return lamp;
  }

  private buildParkingLotMeshGroup(lot: LotParcel, group: THREE.Group): void {
    const poly = this.getLotCorners2D(lot);
    const layout = LotManager.computeParkingLotLayout(poly);
    lot.areaM2 = Math.max(16, layout.areaM2);
    lot.parkingCapacity = layout.stalls.length;
    lot.userData = {
      ...(lot.userData || {}),
      parkingCapacity: layout.stalls.length,
      infoBadgeText: layout.badgeText
    };

    const cx = lot.position.x;
    const cz = lot.position.z;
    const matLib = MaterialLibrary.getInstance();

    // 1. Dark-Grey Smooth Parking Asphalt Polygon
    const shape = new THREE.Shape();
    poly.forEach((pt, idx) => {
      const lx = pt.x - cx;
      const ly = -(pt.y - cz);
      if (idx === 0) shape.moveTo(lx, ly);
      else shape.lineTo(lx, ly);
    });
    shape.closePath();

    const asphaltGeom = new THREE.ShapeGeometry(shape);
    asphaltGeom.rotateX(-Math.PI / 2);
    if (this.terrain) {
      const posAttr = asphaltGeom.attributes.position;
      const baseGroundY = this.terrain.getHeightAt(cx, cz);
      for (let i = 0; i < posAttr.count; i++) {
        const lx = posAttr.getX(i);
        const lz = posAttr.getZ(i);
        const wx = cx + lx;
        const wz = cz + lz;
        const gy = this.terrain.getHeightAt(wx, wz);
        posAttr.setY(i, gy - baseGroundY);
      }
      posAttr.needsUpdate = true;
      asphaltGeom.computeVertexNormals();
    }
    const asphaltMat = matLib.getPooledStandardMaterial('parking_lot_asphalt', () => new THREE.MeshStandardMaterial({
      color: 0x2c3543,
      roughness: 0.86,
      metalness: 0.04,
      side: THREE.DoubleSide,
      polygonOffset: true,
      polygonOffsetFactor: -1,
      polygonOffsetUnits: -1
    }));
    const asphaltMesh = new THREE.Mesh(asphaltGeom, asphaltMat);
    asphaltMesh.name = 'ParkingAsphaltSurface';
    asphaltMesh.position.y = 0.015;
    asphaltMesh.castShadow = false;
    asphaltMesh.receiveShadow = true;
    group.add(asphaltMesh);

    // Identify nearest road edge for entrance apron & curb cut
    const { frontIdx } = this.getLotEdgeClassification(lot);
    const frontA = poly[frontIdx];
    const frontB = poly[(frontIdx + 1) % poly.length];
    const frontMid: Vec2D = { x: (frontA.x + frontB.x) * 0.5, y: (frontA.y + frontB.y) * 0.5 };

    // 2. Crisp White Concrete Perimeter Curbs (consolidated into single draw call)
    const curbMat = matLib.getPooledStandardMaterial('parking_lot_curb', () => new THREE.MeshStandardMaterial({
      color: 0xeef2f6,
      roughness: 0.72,
      metalness: 0.05
    }));
    const curbGeoms: THREE.BufferGeometry[] = [];

    const addCurbSegment = (a: Vec2D, b: Vec2D) => {
      const dx = b.x - a.x;
      const dz = b.y - a.y;
      const segLen = Math.hypot(dx, dz);
      if (segLen < 0.25) return;
      const segGeom = new THREE.BoxGeometry(0.26, 0.18, segLen);
      segGeom.rotateY(Math.atan2(dx, dz));
      segGeom.translate(((a.x + b.x) * 0.5) - cx, 0.10, ((a.y + b.y) * 0.5) - cz);
      curbGeoms.push(segGeom);
    };

    for (let i = 0; i < poly.length; i++) {
      const a = poly[i];
      const b = poly[(i + 1) % poly.length];
      const edgeLen = Math.hypot(b.x - a.x, b.y - a.y);
      if (i === frontIdx && edgeLen > 7.5) {
        const halfGapRatio = Math.min(0.4, 3.0 / edgeLen);
        const g1: Vec2D = {
          x: THREE.MathUtils.lerp(a.x, b.x, 0.5 - halfGapRatio),
          y: THREE.MathUtils.lerp(a.y, b.y, 0.5 - halfGapRatio)
        };
        const g2: Vec2D = {
          x: THREE.MathUtils.lerp(a.x, b.x, 0.5 + halfGapRatio),
          y: THREE.MathUtils.lerp(a.y, b.y, 0.5 + halfGapRatio)
        };
        addCurbSegment(a, g1);
        addCurbSegment(g2, b);
      } else {
        addCurbSegment(a, b);
      }
    }
    const curbGroup = new THREE.Mesh(LotManager.safeMerge(curbGeoms), curbMat);
    curbGroup.name = 'ParkingPerimeterCurb';
    curbGroup.castShadow = true;
    curbGroup.receiveShadow = true;
    group.add(curbGroup);

    // 3. Green Landscaped Corner Planter Islands
    const planterGrassMat = matLib.getPooledStandardMaterial('parking_lot_planter_grass', () => new THREE.MeshStandardMaterial({
      color: 0x2e7d32,
      roughness: 0.88,
      metalness: 0.02
    }));
    const bushMat = matLib.getPooledStandardMaterial('parking_lot_shrub', () => new THREE.MeshStandardMaterial({
      color: 0x388e3c,
      roughness: 0.82,
      metalness: 0.02
    }));

    for (let i = 0; i < poly.length; i++) {
      const corner = poly[i];
      const toC = { x: layout.centroid.x - corner.x, y: layout.centroid.y - corner.y };
      const distToC = Math.hypot(toC.x, toC.y);
      if (distToC < 3.2) continue;
      const insetX = corner.x + (toC.x / distToC) * 1.55;
      const insetZ = corner.y + (toC.y / distToC) * 1.55;
      if (!PolygonMath.isPointInPolygon({ x: insetX, y: insetZ }, poly)) continue;

      const island = new THREE.Group();
      island.name = 'CornerPlanterIsland';
      island.position.set(insetX - cx, 0.02, insetZ - cz);

      const ringCurb = new THREE.Mesh(new THREE.CylinderGeometry(1.08, 1.14, 0.20, 14), curbMat);
      ringCurb.position.y = 0.10;
      island.add(ringCurb);

      const turf = new THREE.Mesh(new THREE.CylinderGeometry(0.96, 0.96, 0.22, 14), planterGrassMat);
      turf.position.y = 0.11;
      island.add(turf);

      const shrub = new THREE.Mesh(new THREE.DodecahedronGeometry(0.68, 1), bushMat);
      shrub.scale.set(1.15, 0.85, 1.15);
      shrub.position.y = 0.56;
      shrub.castShadow = false;
      island.add(shrub);

      group.add(island);
    }

    // 4. Entrance Apron Connecting to Nearest Road
    const fDx = frontB.x - frontA.x;
    const fDz = frontB.y - frontA.y;
    const fLen = Math.max(1e-4, Math.hypot(fDx, fDz));
    let outNx = -fDz / fLen;
    let outNz = fDx / fLen;
    // Ensure normal points outward from centroid
    if ((frontMid.x - layout.centroid.x) * outNx + (frontMid.y - layout.centroid.y) * outNz < 0) {
      outNx = -outNx;
      outNz = -outNz;
    }

    let apronLen = 3.2;
    if (this.roadManager) {
      const sample = this.roadManager.getNearestRoadSample(new THREE.Vector2(frontMid.x, frontMid.y));
      if (sample && sample.distance < 24) {
        apronLen = Math.max(2.0, Math.min(12.0, sample.distance - sample.asphaltHalfWidth + 0.35));
      }
    }

    const apronGroup = new THREE.Group();
    apronGroup.name = 'ParkingEntranceApron';
    apronGroup.position.set(
      frontMid.x + outNx * (apronLen * 0.5) - cx,
      0.02,
      frontMid.y + outNz * (apronLen * 0.5) - cz
    );
    apronGroup.rotation.y = Math.atan2(outNx, outNz);

    const apronSlab = new THREE.Mesh(new THREE.BoxGeometry(6.0, 0.05, apronLen), asphaltMat);
    apronSlab.castShadow = false;
    apronSlab.receiveShadow = true;
    apronGroup.add(apronSlab);

    // 4b. Automatic ParkingGateBarrier at parking lot entrance (raises smoothly 0 deg -> 78 deg when vehicle < 5.5m)
    const gateGroup = new THREE.Group();
    gateGroup.name = 'ParkingGateBarrier';
    gateGroup.userData = { isAnimated: true, lotId: lot.id };
    // Position housing on right kerb of entrance apron
    const gateLocalX = 2.65;
    const gateLocalZ = -apronLen * 0.5 + 0.55;
    gateGroup.position.set(gateLocalX, 0.025, gateLocalZ);

    const housingMat = matLib.getPooledStandardMaterial('parking_gate_housing', () => new THREE.MeshStandardMaterial({
      color: 0x0a2e5b,
      roughness: 0.55,
      metalness: 0.25,
    }));
    const armMat = matLib.getPooledStandardMaterial('parking_gate_arm', () => new THREE.MeshStandardMaterial({
      color: 0xfd6e8e,
      roughness: 0.45,
      metalness: 0.1,
    }));
    const stripeMat = matLib.getPooledStandardMaterial('parking_gate_stripe', () => new THREE.MeshStandardMaterial({
      color: 0xd3effa,
      roughness: 0.5,
      metalness: 0.05,
    }));

    const housing = new THREE.Mesh(new THREE.BoxGeometry(0.42, 1.08, 0.38), housingMat);
    housing.position.set(0, 0.54, 0);
    housing.castShadow = true;
    housing.receiveShadow = true;
    gateGroup.add(housing);

    const pivotGroup = new THREE.Group();
    pivotGroup.name = 'ParkingGateArmPivot';
    pivotGroup.position.set(-0.18, 0.92, 0);
    pivotGroup.userData = { isAnimated: true };

    const armLen = 4.6;
    const armMesh = new THREE.Mesh(new THREE.BoxGeometry(armLen, 0.08, 0.06), armMat);
    armMesh.name = 'ParkingGateArm';
    armMesh.position.set(-armLen * 0.5, 0, 0);
    armMesh.castShadow = false;
    pivotGroup.add(armMesh);

    for (let st = 0; st < 4; st++) {
      const band = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.084, 0.066), stripeMat);
      band.position.set(-0.6 - st * 1.05, 0, 0);
      pivotGroup.add(band);
    }

    gateGroup.add(pivotGroup);
    apronGroup.add(gateGroup);
    group.add(apronGroup);

    // Compute world entrance center for proximity detection (< 5.5m)
    const baseGroundY = this.terrain
      ? (this.terrain.getDesignSurfaceHeightAt?.(lot.position.x, lot.position.z) ?? this.terrain.getHeightAt(lot.position.x, lot.position.z))
      : (lot.position.y || 0);
    this.parkingGateBarriers.set(lot.id, {
      lotId: lot.id,
      position: new THREE.Vector3(frontMid.x, baseGroundY + 0.06, frontMid.y),
      gateGroup,
      pivotGroup,
      armMesh,
      currentAngleDeg: 0,
      targetAngleDeg: 0,
      isOpen: false,
    });

    // 5. Procedural 2.5m x 5.0m White Stall Lines, Circulation Arrows, Lamps & Low-Poly Cars
    const lineMat = matLib.getPooledBasicMaterial('parking_lot_line_white', () => new THREE.MeshBasicMaterial({
      color: 0xf8fafc,
      side: THREE.DoubleSide,
      polygonOffset: true,
      polygonOffsetFactor: -2,
      polygonOffsetUnits: -2
    }));

    const stallPositions: number[] = [];
    const stallIndices: number[] = [];
    let sVert = 0;

    const pushWorldQuad = (centerW: Vec2D, halfU: number, halfV: number, yLocal: number) => {
      const ux = layout.axisU.x;
      const uz = layout.axisU.y;
      const vx = layout.axisV.x;
      const vz = layout.axisV.y;

      const cornersLocal = [
        [-halfU, -halfV],
        [halfU, -halfV],
        [halfU, halfV],
        [-halfU, halfV]
      ];
      const base = sVert;
      for (const [cu, cv] of cornersLocal) {
        const wx = centerW.x + cu * ux + cv * vx - cx;
        const wz = centerW.y + cu * uz + cv * vz - cz;
        stallPositions.push(wx, yLocal, wz);
        sVert++;
      }
      stallIndices.push(base, base + 1, base + 2, base, base + 2, base + 3);
    };

    const rowAngleY = Math.atan2(layout.axisV.x, layout.axisV.y);
    const wheelStopGeoms: THREE.BufferGeometry[] = [];

    layout.stalls.forEach((stall) => {
      const ux = layout.axisU.x;
      const uz = layout.axisU.y;
      const vx = layout.axisV.x;
      const vz = layout.axisV.y;

      // Left & right 5.0m stall divider lines (width 0.09m, length 5.0m)
      for (const sideU of [-1.25, 1.25]) {
        const lineCenter: Vec2D = {
          x: stall.center.x + sideU * ux,
          y: stall.center.y + sideU * uz
        };
        pushWorldQuad(lineCenter, 0.045, 2.48, 0.035);
      }
      // Rear wheel-stop line opposite facingSign
      const backV = -stall.facingSign * 2.45;
      pushWorldQuad(
        { x: stall.center.x + backV * vx, y: stall.center.y + backV * vz },
        1.25,
        0.05,
        0.035
      );

      // Architectural precast concrete wheel stop (single merged draw call per lot)
      const backStopV = -stall.facingSign * 1.72;
      const stopGeom = new THREE.BoxGeometry(1.72, 0.13, 0.18);
      stopGeom.rotateY(rowAngleY);
      stopGeom.translate(
        stall.center.x + backStopV * vx - cx,
        0.08,
        stall.center.y + backStopV * vz - cz
      );
      wheelStopGeoms.push(stopGeom);
    });

    if (wheelStopGeoms.length > 0) {
      const wheelStopMat = matLib.getPooledStandardMaterial('parking_wheel_stop_concrete', () => new THREE.MeshStandardMaterial({
        color: 0xcbd5e1,
        roughness: 0.88,
        metalness: 0.0
      }));
      const wheelStopsMesh = new THREE.Mesh(LotManager.safeMerge(wheelStopGeoms), wheelStopMat);
      wheelStopsMesh.name = 'ParkingWheelStops';
      wheelStopsMesh.castShadow = false;
      wheelStopsMesh.receiveShadow = true;
      group.add(wheelStopsMesh);
    }

    if (stallPositions.length > 0) {
      const stallGeom = new THREE.BufferGeometry();
      stallGeom.setAttribute('position', new THREE.Float32BufferAttribute(stallPositions, 3));
      stallGeom.setIndex(stallIndices);
      stallGeom.computeVertexNormals();
      const stallMesh = new THREE.Mesh(stallGeom, lineMat);
      stallMesh.name = 'ParkingStallLines';
      stallMesh.castShadow = false;
      group.add(stallMesh);
    }

    // Two-way circulation aisle arrows (consolidated into 1 geometry) + garden lamps
    const arrowAngleY = Math.atan2(layout.axisU.x, layout.axisU.y);
    const arrowGeoms: THREE.BufferGeometry[] = [];
    for (const aisle of layout.aisles) {
      const adx = aisle.end.x - aisle.start.x;
      const adz = aisle.end.y - aisle.start.y;
      const aLen = Math.hypot(adx, adz);
      const steps = Math.max(1, Math.floor(aLen / 11));

      for (let s = 0; s <= steps; s++) {
        const t = steps === 0 ? 0.5 : (s + 0.5) / (steps + 1);
        const ax = THREE.MathUtils.lerp(aisle.start.x, aisle.end.x, t) - cx;
        const az = THREE.MathUtils.lerp(aisle.start.y, aisle.end.y, t) - cz;

        for (const laneSign of [-1, 1]) {
          const px = ax + layout.axisV.x * laneSign * 1.35;
          const pz = az + layout.axisV.y * laneSign * 1.35;
          const rotY = laneSign > 0 ? arrowAngleY : arrowAngleY + Math.PI;

          const shaftG = new THREE.PlaneGeometry(0.24, 1.8);
          shaftG.rotateX(-Math.PI / 2);
          shaftG.rotateY(rotY);
          shaftG.translate(px, 0.038, pz);
          arrowGeoms.push(shaftG);

          const headG = new THREE.ConeGeometry(0.45, 0.75, 3);
          headG.rotateX(Math.PI / 2);
          headG.scale(1, 0.05, 1);
          headG.translate(0, 0, 1.15);
          headG.rotateY(rotY);
          headG.translate(px, 0.038, pz);
          arrowGeoms.push(headG);
        }
      }

      // Garden lamp at aisle start & end
      const lampA = this.createParkingGardenLamp();
      lampA.position.set(aisle.start.x - cx, 0.02, aisle.start.y - cz);
      group.add(lampA);
      if (aLen >= 14) {
        const lampB = this.createParkingGardenLamp();
        lampB.position.set(aisle.end.x - cx, 0.02, aisle.end.y - cz);
        group.add(lampB);
      }
    }

    if (arrowGeoms.length > 0) {
      const arrowsMesh = new THREE.Mesh(LotManager.safeMerge(arrowGeoms), lineMat);
      arrowsMesh.name = 'CirculationArrows';
      arrowsMesh.castShadow = false;
      group.add(arrowsMesh);
    }

    // Ensure at least one garden lamp even for compact lots
    if (layout.aisles.length === 0) {
      const lampCenter = this.createParkingGardenLamp();
      lampCenter.position.set(0, 0.02, 0);
      group.add(lampCenter);
    }

    // 6. Floating Indonesian Info Badge ("Luas 1.450 m2 - 32 Slot Parkir")
    let badgeTex: THREE.CanvasTexture | undefined;
    if (typeof document !== 'undefined') {
      try {
        const badgeCanvas = document.createElement('canvas');
        badgeCanvas.width = 860;
        badgeCanvas.height = 148;
        const bCtx = badgeCanvas.getContext('2d');
        if (bCtx) {
          bCtx.clearRect(0, 0, 860, 148);
          bCtx.beginPath();
          bCtx.fillStyle = '#072D59';
          if ((bCtx as any).roundRect) {
            (bCtx as any).roundRect(6, 6, 848, 136, 36);
          } else {
            bCtx.rect(6, 6, 848, 136);
          }
          bCtx.fill();
          bCtx.strokeStyle = '#FD6E8E';
          bCtx.lineWidth = 5;
          bCtx.stroke();

          bCtx.fillStyle = '#DBF2FC';
          bCtx.font = 'bold 42px "Plus Jakarta Sans", sans-serif';
          bCtx.textAlign = 'center';
          bCtx.textBaseline = 'middle';
          bCtx.fillText(layout.badgeText, 430, 74);

          badgeTex = new THREE.CanvasTexture(badgeCanvas);
          badgeTex.colorSpace = THREE.SRGBColorSpace;
        }
      } catch {
        // Ignore headless canvas context unavailability
      }
    }

    const badgeSprite = new THREE.Sprite(
      new THREE.SpriteMaterial({
        ...(badgeTex ? { map: badgeTex } : { color: 0x072d59 }),
        depthTest: false,
        depthWrite: false,
        transparent: true
      })
    );
    badgeSprite.position.set(0, 5.4, 0);
    badgeSprite.scale.set(8.2, 1.42, 1.0);
    badgeSprite.name = 'ParkingInfoBadge';
    badgeSprite.userData = {
      isParkingInfoBadge: true,
      lotId: lot.id,
      badgeText: layout.badgeText
    };
    badgeSprite.visible = !this.isFirstPersonMode;
    badgeSprite.renderOrder = 999;
    group.add(badgeSprite);
  }

  public rebuildLotMesh(lot: LotParcel): void {
    this.fenceBatcher.removeByPrefix(`${lot.id}:fence:`);
    const existing = this.lotMeshGroups.get(lot.id);
    if (existing) {
      this.masterGroup.remove(existing);
      this.disposeGroup(existing);
    }

    const group = new THREE.Group();
    group.name = `Lot_${lot.id}`;
    const baseGroundY = this.terrain
      ? (this.terrain.getDesignSurfaceHeightAt?.(lot.position.x, lot.position.z) ?? this.terrain.getHeightAt(lot.position.x, lot.position.z))
      : (lot.position.y || 0);
    group.position.set(lot.position.x, baseGroundY + 0.06, lot.position.z);
    const activeMergedBlock =
      typeof lot.userData?.mergedBlockId === 'string' && this.districtMergedGroups.has(lot.userData.mergedBlockId)
        ? (lot.userData.mergedBlockId as string)
        : null;
    group.userData = {
      lotId: lot.id,
      type: 'lot',
      zone: lot.zone,
      ...(activeMergedBlock ? { mergedBlockId: activeMergedBlock } : {}),
    };

    if (lot.zone === 'parking_lot') {
      this.parkingGateBarriers.delete(lot.id);
      this.buildParkingLotMeshGroup(lot, group);
      freezeStaticHierarchy(group);
      // Keep animated ParkingGateBarrier arm pivot unfrozen so 0 -> 78 deg raise works cleanly
      const gateState = this.parkingGateBarriers.get(lot.id);
      if (gateState) {
        gateState.gateGroup.matrixAutoUpdate = true;
        gateState.pivotGroup.matrixAutoUpdate = true;
        gateState.armMesh.matrixAutoUpdate = true;
      }
      this.masterGroup.add(group);
      this.masterGroup.userData._cachedBoundingSphere = undefined;
      this.lotMeshGroups.set(lot.id, group);
      return;
    }

    const rule = ZONE_RULES[lot.zone];
    const hasViolations = lot.violations.length > 0;
    const COLOR_BAD = 0xe11d48;
    const COLOR_GOOD = 0x30d158;
    const matLib = MaterialLibrary.getInstance();

    const corners = this.getLotCorners2D(lot);
    const isQuadOriented = Boolean((lot.polygon && lot.polygon.length === 4) || Math.abs(lot.rotationY ?? lot.userData?.rotationY ?? 0) > 1e-4);

    // 1. Transparent tinted zone surface plane & thin terrain-conforming grass yard for subdivided parcels
    const planeGeom = new THREE.PlaneGeometry(lot.width - 0.2, lot.length - 0.2, 8, 8);
    planeGeom.rotateX(-Math.PI / 2);
    if (isQuadOriented && corners.length >= 4) {
      const c0 = corners[0];
      const c1 = corners[1];
      const c2 = corners[2];
      const c3 = corners[3];
      const posAttr = planeGeom.attributes.position;
      const halfW = Math.max(0.1, (lot.width - 0.2) * 0.5);
      const halfL = Math.max(0.1, (lot.length - 0.2) * 0.5);
      for (let i = 0; i < posAttr.count; i++) {
        const u = THREE.MathUtils.clamp((posAttr.getX(i) + halfW) / (2 * halfW), 0, 1);
        const v = THREE.MathUtils.clamp((posAttr.getZ(i) + halfL) / (2 * halfL), 0, 1);
        const topX = THREE.MathUtils.lerp(c0.x, c1.x, u);
        const topZ = THREE.MathUtils.lerp(c0.y, c1.y, u);
        const botX = THREE.MathUtils.lerp(c3.x, c2.x, u);
        const botZ = THREE.MathUtils.lerp(c3.y, c2.y, u);
        const wx = THREE.MathUtils.lerp(topX, botX, v);
        const wz = THREE.MathUtils.lerp(topZ, botZ, v);
        const gy = this.terrain
          ? (this.terrain.getDesignSurfaceHeightAt?.(wx, wz) ?? this.terrain.getHeightAt(wx, wz))
          : baseGroundY;
        posAttr.setXYZ(i, wx - lot.position.x, gy - baseGroundY, wz - lot.position.z);
      }
      posAttr.needsUpdate = true;
      planeGeom.computeVertexNormals();
    } else if (this.terrain) {
      const posAttr = planeGeom.attributes.position;
      for (let i = 0; i < posAttr.count; i++) {
        const lx = posAttr.getX(i);
        const lz = posAttr.getZ(i);
        const wx = lot.position.x + lx;
        const wz = lot.position.z + lz;
        const gy = this.terrain.getDesignSurfaceHeightAt?.(wx, wz) ?? this.terrain.getHeightAt(wx, wz);
        posAttr.setY(i, gy - baseGroundY);
      }
      posAttr.needsUpdate = true;
      planeGeom.computeVertexNormals();
    }

    const surfaceColorHex = hasViolations ? COLOR_BAD : (lot.userData?.grassColorHexInt || rule.colorHexInt);
    const surfaceOpacity = hasViolations ? 0.20 : 0.14;
    const planeMatKey = `lot_surface_${surfaceColorHex.toString(16)}_${surfaceOpacity.toFixed(2)}`;
    const planeMat = matLib.getPooledBasicMaterial(planeMatKey, () => new THREE.MeshBasicMaterial({
      color: surfaceColorHex,
      transparent: true,
      opacity: surfaceOpacity,
      depthWrite: false
    }));
    const surfaceMesh = new THREE.Mesh(planeGeom, planeMat);
    surfaceMesh.name = 'LotZoneOverlaySurface';
    surfaceMesh.userData.isZoneOverlay = true;
    group.add(surfaceMesh);

    // 1b. Thin terrain-conforming grass turf (y + 0.015m) with varied natural green tone per lot
    if (lot.userData?.subdividedParcel) {
      if (activeMergedBlock) {
        const marker = new THREE.Group();
        marker.name = 'LotGrassYardTurf';
        marker.userData = { isZoneOverlay: false, isPersistentLotStructure: true, mergedInBlock: activeMergedBlock };
        group.add(marker);
      } else {
        const lawnGeom = planeGeom.clone();
        lawnGeom.translate(0, -0.045, 0); // group.y = baseGroundY + 0.06 => turf sits at ground + 0.015m
        const grassHex =
          typeof lot.userData?.grassColorHex === 'string'
            ? lot.userData.grassColorHex
            : DISTRICT_GRASS_PALETTE[
                Math.abs((lot.id.charCodeAt(lot.id.length - 1) || 0) + Math.round(lot.position.x + lot.position.z)) %
                  DISTRICT_GRASS_PALETTE.length
              ];
        const grassMat = matLib.getMaterial('grass', { color: grassHex, roughness: 0.94 });
        const lawnMesh = new THREE.Mesh(lawnGeom, grassMat);
        lawnMesh.name = 'LotGrassYardTurf';
        lawnMesh.userData.isZoneOverlay = false;
        lawnMesh.userData.isPersistentLotStructure = true;
        lawnMesh.userData.grassColorHex = grassHex;
        lawnMesh.receiveShadow = true;
        lawnMesh.castShadow = false;
        group.add(lawnMesh);
      }
    }

    // 2. Lot Boundary Border Line (supporting rotated/polygon parcels + gate opening)
    const hw = lot.width * 0.5;
    const hl = lot.length * 0.5;
    const borderSegments: THREE.Vector3[] = [];

    if (isQuadOriented && corners.length >= 3) {
      for (let i = 0; i < corners.length; i++) {
        const pA = corners[i];
        const pB = corners[(i + 1) % corners.length];
        borderSegments.push(
          new THREE.Vector3(pA.x - lot.position.x, 0.01, pA.y - lot.position.z),
          new THREE.Vector3(pB.x - lot.position.x, 0.01, pB.y - lot.position.z)
        );
      }
    } else {
      // Top: (-hw, -hl) -> (hw, -hl)
      borderSegments.push(new THREE.Vector3(-hw, 0.01, -hl), new THREE.Vector3(hw, 0.01, -hl));
      // Right: (hw, -hl) -> (hw, hl)
      borderSegments.push(new THREE.Vector3(hw, 0.01, -hl), new THREE.Vector3(hw, 0.01, hl));

      // Bottom (Front): check if gate opening
      if (lot.userData?.gateOpening) {
        const gateW = lot.userData.gateOpening.width || 1.4;
        const rawGateX = lot.userData.gateOpening.x - lot.position.x;
        const gateX = Math.max(-hw + 0.8, Math.min(hw - 0.8, rawGateX));
        const gMin = Math.max(-hw, gateX - gateW * 0.5);
        const gMax = Math.min(hw, gateX + gateW * 0.5);

        // (hw, hl) -> (gMax, hl)
        borderSegments.push(new THREE.Vector3(hw, 0.01, hl), new THREE.Vector3(gMax, 0.01, hl));
        // (gMin, hl) -> (-hw, hl)
        borderSegments.push(new THREE.Vector3(gMin, 0.01, hl), new THREE.Vector3(-hw, 0.01, hl));
      } else {
        borderSegments.push(new THREE.Vector3(hw, 0.01, hl), new THREE.Vector3(-hw, 0.01, hl));
      }

      // Left: (-hw, hl) -> (-hw, -hl)
      borderSegments.push(new THREE.Vector3(-hw, 0.01, hl), new THREE.Vector3(-hw, 0.01, -hl));
    }

    const elevatedBorderSegments = borderSegments.map((pt) => {
      const wx = lot.position.x + pt.x;
      const wz = lot.position.z + pt.z;
      const gy = this.terrain
        ? (this.terrain.getDesignSurfaceHeightAt?.(wx, wz) ?? this.terrain.getHeightAt(wx, wz))
        : baseGroundY;
      return new THREE.Vector3(pt.x, (gy - baseGroundY) + 0.01, pt.z);
    });

    const lineGeom = new THREE.BufferGeometry().setFromPoints(elevatedBorderSegments);
    const lineMat = new THREE.LineBasicMaterial({
      color: hasViolations ? COLOR_BAD : rule.colorHexInt,
      linewidth: 2
    });
    const lineMesh = new THREE.LineSegments(lineGeom, lineMat);
    lineMesh.name = 'LotZoneOverlayBorder';
    lineMesh.userData.isZoneOverlay = true;
    group.add(lineMesh);

    // 2b. Neat 3D Side & Rear Perimeter Fences / Low Hedges (0.9m height, open on street-facing front edge)
    if (lot.userData?.hasPerimeterFence && corners.length >= 3) {
      if (activeMergedBlock) {
        const marker = new THREE.Group();
        marker.name = 'LotPerimeterFence';
        marker.userData = { isZoneOverlay: false, isPersistentLotStructure: true, mergedInBlock: activeMergedBlock };
        group.add(marker);
      } else {
        this.ensureFenceBatcherRegistered();
        const { frontIdx } = this.getLotEdgeClassification(lot);
        const railSpecs: Array<{ wx: number; wy: number; wz: number; angleY: number; segLen: number }> = [];
        const postSpecs: Array<{ wx: number; wy: number; wz: number }> = [];
        const placedPostKeys = new Set<string>();
        const fenceH = 0.90;
        const postH = 0.94;
        const tmpMat = new THREE.Matrix4();
        const tmpPos = new THREE.Vector3();
        const tmpQuat = new THREE.Quaternion();
        const tmpScale = new THREE.Vector3();
        const tmpEuler = new THREE.Euler(0, 0, 0, 'YXZ');

        const addUniquePost = (wx: number, wz: number) => {
          const pKey = `${Math.round(wx * 20)}_${Math.round(wz * 20)}`;
          if (placedPostKeys.has(pKey)) return;
          placedPostKeys.add(pKey);
          const groundY = this.terrain
            ? (this.terrain.getDesignSurfaceHeightAt?.(wx, wz) ?? this.terrain.getHeightAt(wx, wz))
            : baseGroundY;
          const wy = groundY + 0.06 - 0.06 + postH * 0.5;
          postSpecs.push({ wx, wy, wz });
        };

        for (let i = 0; i < corners.length; i++) {
          if (i === frontIdx) continue; // Keep road frontage open for entrance/driveway
          const pA = corners[i];
          const pB = corners[(i + 1) % corners.length];
          const dx = pB.x - pA.x;
          const dz = pB.y - pA.y;
          const edgeLen = Math.hypot(dx, dz);
          if (edgeLen < 1.0) continue;

          const segCount = Math.max(1, Math.min(6, Math.ceil(edgeLen / 5.5)));
          const angleY = Math.atan2(dx, dz);

          for (let s = 0; s < segCount; s++) {
            const t0 = s / segCount;
            const t1 = (s + 1) / segCount;
            const ax = THREE.MathUtils.lerp(pA.x, pB.x, t0);
            const az = THREE.MathUtils.lerp(pA.y, pB.y, t0);
            const bx = THREE.MathUtils.lerp(pA.x, pB.x, t1);
            const bz = THREE.MathUtils.lerp(pA.y, pB.y, t1);
            const midX = (ax + bx) * 0.5;
            const midZ = (az + bz) * 0.5;
            const segLen = Math.max(0.2, Math.hypot(bx - ax, bz - az) - 0.14);
            const midGroundY = this.terrain
              ? (this.terrain.getDesignSurfaceHeightAt?.(midX, midZ) ?? this.terrain.getHeightAt(midX, midZ))
              : baseGroundY;
            const wy = midGroundY + 0.06 - 0.06 + fenceH * 0.5;

            railSpecs.push({ wx: midX, wy, wz: midZ, angleY, segLen });
            addUniquePost(ax, az);
          }

          addUniquePost(pB.x, pB.y);
        }

        for (let r = 0; r < railSpecs.length; r++) {
          const rs = railSpecs[r];
          tmpPos.set(rs.wx, rs.wy, rs.wz);
          tmpEuler.set(0, rs.angleY, 0);
          tmpQuat.setFromEuler(tmpEuler);
          tmpScale.set(1, 1, rs.segLen);
          tmpMat.compose(tmpPos, tmpQuat, tmpScale);
          this.fenceBatcher.upsertInstance(`${lot.id}:fence:rail:${r}`, 'lot_fence_rail', tmpMat, {
            userData: { lotId: lot.id },
          });
        }

        for (let p = 0; p < postSpecs.length; p++) {
          const ps = postSpecs[p];
          tmpPos.set(ps.wx, ps.wy, ps.wz);
          tmpQuat.identity();
          tmpScale.set(1, 1, 1);
          tmpMat.compose(tmpPos, tmpQuat, tmpScale);
          this.fenceBatcher.upsertInstance(`${lot.id}:fence:post:${p}`, 'lot_fence_post', tmpMat, {
            userData: { lotId: lot.id },
          });
        }

        if (railSpecs.length > 0 || postSpecs.length > 0) {
          const marker = new THREE.Group();
          marker.name = 'LotPerimeterFence';
          marker.userData = {
            isZoneOverlay: false,
            isPersistentLotStructure: true,
            isInstancedFence: true,
            railSpecs,
            postSpecs,
          };
          group.add(marker);
        }
      }
    }

    // 3. Setback (GSB) Envelope Line: Inward permissible building envelope
    const gsbFront = rule.minGSBFront || 3.0;
    const gsbSide = rule.minGSBSide || 1.5;
    const gsbRear = rule.minGSBRear || 2.0;

    const envLeft = -hw + gsbSide;
    const envRight = hw - gsbSide;
    const envTop = -hl + gsbRear;
    const envBottom = hl - gsbFront;

    if (!isQuadOriented && envRight > envLeft && envBottom > envTop) {
      const setbackPoints = [
        new THREE.Vector3(envLeft, 0.045, envTop),
        new THREE.Vector3(envRight, 0.045, envTop),
        new THREE.Vector3(envRight, 0.045, envBottom),
        new THREE.Vector3(envLeft, 0.045, envBottom),
        new THREE.Vector3(envLeft, 0.045, envTop)
      ];
      const elevatedSetbackPoints = setbackPoints.map((pt) => {
        const wx = lot.position.x + pt.x;
        const wz = lot.position.z + pt.z;
        const gy = this.terrain ? this.terrain.getHeightAt(wx, wz) : baseGroundY;
        return new THREE.Vector3(pt.x, (gy - baseGroundY) + 0.045, pt.z);
      });
      const setbackGeom = new THREE.BufferGeometry().setFromPoints(elevatedSetbackPoints);
      const isGsbViolated = lot.violations.some(v => v.code.startsWith('GSB'));
      const gsbColor = isGsbViolated ? COLOR_BAD : COLOR_GOOD;

      const setbackMat = new THREE.LineDashedMaterial({
        color: gsbColor,
        dashSize: 1.2,
        gapSize: 0.6,
        linewidth: 2.0,
        transparent: true,
        opacity: 0.85
      });
      const setbackLine = new THREE.Line(setbackGeom, setbackMat);
      setbackLine.name = 'LotZoneOverlaySetback';
      setbackLine.userData.isZoneOverlay = true;
      setbackLine.computeLineDistances();
      setbackLine.renderOrder = 920;
      group.add(setbackLine);
    }

    // 4. Compact 3D Floating Violation Badge Elevated Above Roof
    if (hasViolations && typeof document !== 'undefined') {
      try {
        const badgeCanvas = document.createElement('canvas');
        badgeCanvas.width = 768;
        badgeCanvas.height = 144;
        const bCtx = badgeCanvas.getContext('2d');
        if (bCtx) {
          bCtx.fillStyle = '#DC2626';
          if ((bCtx as any).roundRect) {
            (bCtx as any).roundRect(6, 6, 756, 132, 28);
          } else {
            bCtx.rect(6, 6, 756, 132);
          }
          bCtx.fill();
          bCtx.strokeStyle = '#FFFFFF';
          bCtx.lineWidth = 4;
          bCtx.stroke();

          bCtx.fillStyle = '#FFFFFF';
          bCtx.font = 'bold 44px "Plus Jakarta Sans", sans-serif';
          bCtx.textAlign = 'center';
          bCtx.textBaseline = 'middle';
          const badgeText = lot.violations[0].title || 'Pelanggaran Regulasi';
          bCtx.fillText(badgeText, 384, 72);

          const badgeTex = new THREE.CanvasTexture(badgeCanvas);
          badgeTex.colorSpace = THREE.SRGBColorSpace;
          const spriteMat = new THREE.SpriteMaterial({
            map: badgeTex,
            depthTest: false,
            transparent: true
          });
          const badgeSprite = new THREE.Sprite(spriteMat);
          
          // Calculate height above any existing building on this lot
          let buildingH = 0;
          const bldId = lot.containedBuildingIds?.[0];
          if (bldId) {
            const bld = this.buildingManager.buildings.get(bldId);
            if (bld) {
              buildingH = (bld.floorCount || 1) * (bld.floorHeight || 3.5) + 3.0;
            }
          }
          const badgeY = Math.max(5.0, buildingH + 2.5);
          badgeSprite.position.set(0, badgeY, 0);
          badgeSprite.scale.set(6.8, 1.28, 1.0);
          badgeSprite.name = 'ViolationBadge';
          badgeSprite.userData = { isViolationBadge: true, lotId: lot.id };
          badgeSprite.visible = false;
          badgeSprite.renderOrder = 999;
          group.add(badgeSprite);
        }
      } catch (err) {
        // Ignore canvas errors in headless environments
      }
    }

    this.masterGroup.add(group);
    this.masterGroup.userData._cachedBoundingSphere = undefined;
    this.lotMeshGroups.set(lot.id, group);
    freezeStaticHierarchy(group);
  }

  /**
   * Updates lot mesh visibility based on active tool or layer toggle (Spec B1).
   * Default mode displays a pristine, clean city without noisy lot outlines.
   */
  public updateVisibility(
    activeToolName: string,
    forceOverlays: boolean = false,
    hoveredLotId: string | null = null
  ): void {
    const isToolNeedingLots =
      activeToolName === 'zone' || activeToolName === 'build' || activeToolName === 'analyze';
    const showAll = isToolNeedingLots || forceOverlays;

    for (const [lotId, group] of this.lotMeshGroups.entries()) {
      const isSelected = lotId === this.selectedLotId;
      const isHovered = lotId === hoveredLotId;
      const lot = this.lots.get(lotId);
      const isParkingLot = lot?.zone === 'parking_lot';
      const isPersistentSubdivided = Boolean(
        lot?.userData?.subdividedParcel || lot?.userData?.hasPerimeterFence
      );
      const hasViolations = Boolean(lot && lot.violations && lot.violations.length > 0);
      const showOverlay =
        showAll || isSelected || isHovered || (hasViolations && activeToolName === 'analyze');

      if (isParkingLot || isPersistentSubdivided || showOverlay) {
        group.visible = true;
      } else {
        group.visible = false;
      }

      for (const child of group.children) {
        if (child.userData?.isZoneOverlay) {
          child.visible = showOverlay;
        }
      }

      const parkingBadge = group.getObjectByName('ParkingInfoBadge');
      if (parkingBadge) {
        parkingBadge.visible =
          isSelected || isHovered || activeToolName === 'zone' || activeToolName === 'analyze' || forceOverlays;
      }

      const badge = group.getObjectByName('ViolationBadge');
      if (badge) {
        const showBadge = isSelected || activeToolName === 'zone' || activeToolName === 'build' || forceOverlays;
        badge.visible = showBadge;
      }
    }
  }


  public selectLot(id: string | null): void {
    this.selectedLotId = id;
    if (this.onSelectionChanged) this.onSelectionChanged();
  }

  public getSelectedLot(): LotParcel | null {
    if (!this.selectedLotId) return null;
    return this.lots.get(this.selectedLotId) || null;
  }

  public getLotForBuilding(buildingId: string): LotParcel | null {
    for (const lot of this.lots.values()) {
      if (lot.containedBuildingIds && lot.containedBuildingIds.includes(buildingId)) {
        return lot;
      }
    }
    const bld = this.buildingManager.buildings.get(buildingId);
    if (!bld) return null;

    // Check if building position is inside lot 2D bounding box
    for (const lot of this.lots.values()) {
      const hw = lot.width * 0.5;
      const hl = lot.length * 0.5;
      if (
        bld.position.x >= lot.position.x - hw &&
        bld.position.x <= lot.position.x + hw &&
        bld.position.z >= lot.position.z - hl &&
        bld.position.z <= lot.position.z + hl
      ) {
        return lot;
      }
    }

    let nearest: LotParcel | null = null;
    let minDist = Infinity;
    for (const lot of this.lots.values()) {
      const d = lot.position.distanceTo(bld.position);
      if (d < minDist) {
        minDist = d;
        nearest = lot;
      }
    }
    return nearest;
  }

  public getLotAtPosition(x: number, z: number): LotParcel | null {
    const pt = { x, y: z };
    for (const lot of this.lots.values()) {
      const corners = this.getLotCorners2D(lot);
      if (PolygonMath.isPointInPolygon(pt, corners)) {
        return lot;
      }
    }
    return null;
  }

  public findLotAtPosition(x: number, z: number): LotParcel | null {
    return this.getLotAtPosition(x, z);
  }

  private disposeGroup(group: THREE.Group): void {
    group.traverse((child) => {
      if ((child as THREE.Mesh).isMesh || (child as THREE.Line).isLine) {
        const obj = child as THREE.Mesh;
        if (obj.geometry && !obj.geometry.userData?.isSharedGeometry) {
          obj.geometry.dispose();
        }
        if (Array.isArray(obj.material)) {
          obj.material.forEach((m) => {
            if (m && !m.userData?.isSharedMaterial) m.dispose();
          });
        } else if (obj.material && !obj.material.userData?.isSharedMaterial) {
          obj.material.dispose();
        }
      }
    });
  }

  public rebuildAll(): void {
    for (const lot of this.lots.values()) {
      this.evaluateBuildingCode(lot);
      this.rebuildLotMesh(lot);
    }
  }

  private disposeDistrictMergedBlock(blockId: string): void {
    const grp = this.districtMergedGroups.get(blockId);
    if (!grp) return;
    this.masterGroup.remove(grp);
    this.disposeGroup(grp);
    this.districtMergedGroups.delete(blockId);
    this.masterGroup.userData._cachedBoundingSphere = undefined;
  }

  /**
   * Merges parcel grass slabs and 0.9m side/rear perimeter fences across a district block
   * into 1 BufferGeometry for turf (with per-lot vertex color variations) and 1 BufferGeometry
   * for fences (+ 1 for posts), drastically cutting GPU draw calls without altering per-lot queries.
   */
  public mergeDistrictBlockMeshes(blockId: string, blockLots: LotParcel[]): { grassMerged: boolean; fenceMerged: boolean } {
    this.disposeDistrictMergedBlock(blockId);
    if (!blockLots || blockLots.length === 0) {
      return { grassMerged: false, fenceMerged: false };
    }

    const matLib = MaterialLibrary.getInstance();
    const mergedGroup = new THREE.Group();
    mergedGroup.name = `DistrictBlockMerged_${blockId}`;
    mergedGroup.userData = { districtBlockId: blockId, isZoneOverlay: false };

    const grassGeoms: THREE.BufferGeometry[] = [];
    const fenceRailGeoms: THREE.BufferGeometry[] = [];
    const fencePostGeoms: THREE.BufferGeometry[] = [];
    const seenRailCentroids = new Set<string>();
    const seenPostCentroids = new Set<string>();

    const deduplicateBoxSubGeometries = (
      geo: THREE.BufferGeometry,
      seenSet: Set<string>,
      gridScale: number = 5
    ): THREE.BufferGeometry | null => {
      const pos = geo.getAttribute('position') as THREE.BufferAttribute | undefined;
      if (!pos || pos.count === 0 || pos.count % 36 !== 0) return geo;
      const norm = geo.getAttribute('normal') as THREE.BufferAttribute | undefined;
      const uv = geo.getAttribute('uv') as THREE.BufferAttribute | undefined;
      const boxCount = pos.count / 36;
      const keepIndices: number[] = [];
      for (let b = 0; b < boxCount; b++) {
        let sx = 0;
        let sz = 0;
        const base = b * 36;
        for (let v = 0; v < 36; v++) {
          sx += pos.getX(base + v);
          sz += pos.getZ(base + v);
        }
        const cx = sx / 36;
        const cz = sz / 36;
        const key = `${Math.round(cx * gridScale)}_${Math.round(cz * gridScale)}`;
        if (!seenSet.has(key)) {
          seenSet.add(key);
          keepIndices.push(b);
        }
      }
      if (keepIndices.length === 0) {
        geo.dispose();
        return null;
      }
      if (keepIndices.length === boxCount) return geo;
      const newCount = keepIndices.length * 36;
      const newPos = new Float32Array(newCount * 3);
      const newNorm = norm ? new Float32Array(newCount * 3) : null;
      const newUv = uv ? new Float32Array(newCount * 2) : null;
      for (let k = 0; k < keepIndices.length; k++) {
        const srcBase = keepIndices[k] * 36;
        const dstBase = k * 36;
        for (let v = 0; v < 36; v++) {
          const si = srcBase + v;
          const di = dstBase + v;
          newPos[di * 3] = pos.getX(si);
          newPos[di * 3 + 1] = pos.getY(si);
          newPos[di * 3 + 2] = pos.getZ(si);
          if (newNorm && norm) {
            newNorm[di * 3] = norm.getX(si);
            newNorm[di * 3 + 1] = norm.getY(si);
            newNorm[di * 3 + 2] = norm.getZ(si);
          }
          if (newUv && uv) {
            newUv[di * 2] = uv.getX(si);
            newUv[di * 2 + 1] = uv.getY(si);
          }
        }
      }
      geo.dispose();
      const out = new THREE.BufferGeometry();
      out.setAttribute('position', new THREE.BufferAttribute(newPos, 3));
      if (newNorm) out.setAttribute('normal', new THREE.BufferAttribute(newNorm, 3));
      if (newUv) out.setAttribute('uv', new THREE.BufferAttribute(newUv, 2));
      return out;
    };

    const normalizeGeo = (src: THREE.BufferGeometry, worldOffset: THREE.Vector3, vertexColor?: THREE.Color): THREE.BufferGeometry => {
      const g = src.index ? src.toNonIndexed() : src.clone();
      g.translate(worldOffset.x, worldOffset.y, worldOffset.z);
      if (!g.hasAttribute('normal')) g.computeVertexNormals();
      const count = g.attributes.position.count;
      if (!g.hasAttribute('uv')) {
        g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(count * 2), 2));
      }
      if (vertexColor) {
        const colors = new Float32Array(count * 3);
        for (let i = 0; i < count; i++) {
          colors[i * 3] = vertexColor.r;
          colors[i * 3 + 1] = vertexColor.g;
          colors[i * 3 + 2] = vertexColor.b;
        }
        g.setAttribute('color', new THREE.BufferAttribute(colors, 3));
      } else if (g.hasAttribute('color')) {
        g.deleteAttribute('color');
      }
      return g;
    };

    for (const lot of blockLots) {
      if (lot.zone === 'parking_lot') continue;
      lot.userData = { ...(lot.userData || {}), districtBlockId: blockId, mergedBlockId: blockId };
      const lotGrp = this.lotMeshGroups.get(lot.id);
      if (!lotGrp) continue;
      lotGrp.userData.mergedBlockId = blockId;

      const worldPos = lotGrp.position;
      const grassHex =
        typeof lot.userData?.grassColorHex === 'string'
          ? lot.userData.grassColorHex
          : DISTRICT_GRASS_PALETTE[0];
      const vColor = new THREE.Color(grassHex);

      const turfObj = lotGrp.getObjectByName('LotGrassYardTurf');
      if (turfObj && (turfObj as THREE.Mesh).isMesh) {
        const turfMesh = turfObj as THREE.Mesh;
        if (turfMesh.geometry) {
          grassGeoms.push(normalizeGeo(turfMesh.geometry, worldPos, vColor));
          turfMesh.geometry.dispose();
        }
        lotGrp.remove(turfMesh);
        const marker = new THREE.Group();
        marker.name = 'LotGrassYardTurf';
        marker.userData = { isZoneOverlay: false, isPersistentLotStructure: true, mergedInBlock: blockId };
        lotGrp.add(marker);
      }

      const fenceObj = lotGrp.getObjectByName('LotPerimeterFence');
      if (fenceObj && fenceObj.userData?.isInstancedFence) {
        const rSpecs = (fenceObj.userData.railSpecs || []) as Array<{ wx: number; wy: number; wz: number; angleY: number; segLen: number }>;
        const pSpecs = (fenceObj.userData.postSpecs || []) as Array<{ wx: number; wy: number; wz: number }>;
        const zeroOrigin = new THREE.Vector3(0, 0, 0);
        for (const rs of rSpecs) {
          const key = `${Math.round(rs.wx * 5)}_${Math.round(rs.wz * 5)}`;
          if (seenRailCentroids.has(key)) continue;
          seenRailCentroids.add(key);
          const rail = new THREE.BoxGeometry(0.08, 0.90, rs.segLen);
          rail.rotateY(rs.angleY);
          rail.translate(rs.wx, rs.wy, rs.wz);
          fenceRailGeoms.push(normalizeGeo(rail, zeroOrigin));
          rail.dispose();
        }
        for (const ps of pSpecs) {
          const key = `${Math.round(ps.wx * 10)}_${Math.round(ps.wz * 10)}`;
          if (seenPostCentroids.has(key)) continue;
          seenPostCentroids.add(key);
          const post = new THREE.BoxGeometry(0.14, 0.94, 0.14);
          post.translate(ps.wx, ps.wy, ps.wz);
          fencePostGeoms.push(normalizeGeo(post, zeroOrigin));
          post.dispose();
        }
        this.fenceBatcher.removeByPrefix(`${lot.id}:fence:`);
        fenceObj.userData = { isZoneOverlay: false, isPersistentLotStructure: true, mergedInBlock: blockId };
      } else if (fenceObj && (fenceObj as THREE.Mesh).isMesh) {
        const fenceMesh = fenceObj as THREE.Mesh;
        if (fenceMesh.geometry) {
          const deduped = deduplicateBoxSubGeometries(normalizeGeo(fenceMesh.geometry, worldPos), seenRailCentroids, 5);
          if (deduped) fenceRailGeoms.push(deduped);
          fenceMesh.geometry.dispose();
        }
        lotGrp.remove(fenceMesh);
        const marker = new THREE.Group();
        marker.name = 'LotPerimeterFence';
        marker.userData = { isZoneOverlay: false, isPersistentLotStructure: true, mergedInBlock: blockId };
        lotGrp.add(marker);
      }

      const postsObj = lotGrp.getObjectByName('LotPerimeterFencePosts');
      if (postsObj && (postsObj as THREE.Mesh).isMesh) {
        const postsMesh = postsObj as THREE.Mesh;
        if (postsMesh.geometry) {
          const deduped = deduplicateBoxSubGeometries(normalizeGeo(postsMesh.geometry, worldPos), seenPostCentroids, 10);
          if (deduped) fencePostGeoms.push(deduped);
          postsMesh.geometry.dispose();
        }
        lotGrp.remove(postsMesh);
      }
    }

    let grassMerged = false;
    if (grassGeoms.length > 0) {
      const mergedGrassGeo = mergeGeometries(grassGeoms, false);
      grassGeoms.forEach((g) => g.dispose());
      if (mergedGrassGeo) {
        const mergedGrassMat = matLib.getPooledStandardMaterial('district_merged_grass_vc', () => {
          const baseGrass = matLib.getMaterial('grass', { roughness: 0.94 }) as THREE.MeshStandardMaterial;
          const m = baseGrass.clone();
          m.color.setHex(0xffffff);
          m.vertexColors = true;
          return m;
        });
        const mergedGrassMesh = new THREE.Mesh(mergedGrassGeo, mergedGrassMat);
        mergedGrassMesh.name = `DistrictMergedGrass_${blockId}`;
        mergedGrassMesh.userData = { isZoneOverlay: false, isPersistentLotStructure: true, districtBlockId: blockId };
        mergedGrassMesh.receiveShadow = true;
        mergedGrassMesh.castShadow = false;
        mergedGroup.add(mergedGrassMesh);
        grassMerged = true;
      }
    }

    let fenceMerged = false;
    if (fenceRailGeoms.length > 0) {
      const mergedFenceGeo = mergeGeometries(fenceRailGeoms, false);
      fenceRailGeoms.forEach((g) => g.dispose());
      if (mergedFenceGeo) {
        const fenceWallMat = matLib.getMaterial('wood', { color: 0x9a7b56, roughness: 0.85 });
        const mergedFenceMesh = new THREE.Mesh(mergedFenceGeo, fenceWallMat);
        mergedFenceMesh.name = `DistrictMergedFence_${blockId}`;
        mergedFenceMesh.userData = { isZoneOverlay: false, isPersistentLotStructure: true, districtBlockId: blockId };
        mergedFenceMesh.castShadow = true;
        mergedFenceMesh.receiveShadow = true;
        mergedGroup.add(mergedFenceMesh);
        fenceMerged = true;
      }
    }

    if (fencePostGeoms.length > 0) {
      const mergedPostsGeo = mergeGeometries(fencePostGeoms, false);
      fencePostGeoms.forEach((g) => g.dispose());
      if (mergedPostsGeo) {
        const postMat = matLib.getMaterial('stone_plinth', { color: 0xe2e8f0, roughness: 0.88 });
        const mergedPostsMesh = new THREE.Mesh(mergedPostsGeo, postMat);
        mergedPostsMesh.name = `DistrictMergedFencePosts_${blockId}`;
        mergedPostsMesh.userData = { isZoneOverlay: false, isPersistentLotStructure: true, districtBlockId: blockId };
        mergedPostsMesh.castShadow = true;
        mergedPostsMesh.receiveShadow = true;
        mergedGroup.add(mergedPostsMesh);
      }
    }

    if (mergedGroup.children.length > 0) {
      freezeStaticHierarchy(mergedGroup);
      this.masterGroup.add(mergedGroup);
      this.districtMergedGroups.set(blockId, mergedGroup);
      this.masterGroup.userData._cachedBoundingSphere = undefined;
    }

    return { grassMerged, fenceMerged };
  }

  /**
   * Renders visual low-KDH (< 15%) rain puddles across parcels during rain events
   * based on RunoffSimulator telemetry as direct educational urban planning feedback (Arscity v5.0).
   */
  public updateRainPuddles(wetnessFactor: number, landscapeManager?: LandscapeManager): number {
    const w = THREE.MathUtils.clamp(wetnessFactor, 0, 1);
    const activeLm = landscapeManager ?? this.landscapeManager;

    if (w <= 0.02 || this.lots.size === 0) {
      this.clearRainPuddles();
      return 0;
    }

    const specs = runoffSimulator.evaluateLowKdhRainPuddles(this, activeLm, w);
    const activeIds = new Set<string>();

    if (!this.rainPuddleMat) {
      this.rainPuddleMat = new THREE.MeshStandardMaterial({
        color: 0x1e3a5f,
        roughness: 0.14,
        metalness: 0.0,
        envMap: MaterialLibrary.getGlobalEnvMap(),
        envMapIntensity: 0.65,
        transparent: true,
        opacity: 0.55,
        depthWrite: false,
        polygonOffset: true,
        polygonOffsetFactor: -3,
        polygonOffsetUnits: -3,
      });
      this.rainPuddleMat.userData.isLowKdhPuddleMaterial = true;
    }
    this.rainPuddleMat.envMap = MaterialLibrary.getGlobalEnvMap();

    for (const spec of specs) {
      activeIds.add(spec.lotId);
      let mesh = this.rainPuddleMeshes.get(spec.lotId);
      if (!mesh) {
        // Organic elliptical rain puddle disk conforming inside the low-KDH lot
        const geo = new THREE.CircleGeometry(0.5, 20);
        geo.rotateX(-Math.PI / 2);
        const mat = this.rainPuddleMat.clone();
        mesh = new THREE.Mesh(geo, mat);
        mesh.name = `LowKdhRainPuddle_${spec.lotId}`;
        mesh.castShadow = false;
        mesh.receiveShadow = true;
        mesh.renderOrder = 3;
        this.rainPuddleGroup.add(mesh);
        this.rainPuddleMeshes.set(spec.lotId, mesh);
      }

      const groundY = this.terrain
        ? this.terrain.getHeightAt(spec.position.x, spec.position.z)
        : spec.position.y;
      mesh.position.set(spec.position.x, Math.max(groundY, spec.position.y) + 0.075, spec.position.z);
      mesh.rotation.y = spec.rotationY;
      mesh.scale.set(spec.width * (0.65 + 0.35 * spec.puddleIntensity), 1, spec.length * (0.65 + 0.35 * spec.puddleIntensity));
      const pMat = mesh.material as THREE.MeshStandardMaterial;
      pMat.opacity = THREE.MathUtils.clamp(spec.puddleIntensity * 0.68, 0.05, 0.68);
      pMat.roughness = THREE.MathUtils.lerp(0.32, 0.12, spec.puddleIntensity);
      mesh.visible = true;
      mesh.userData = {
        isLowKdhRainPuddle: true,
        lotId: spec.lotId,
        kdhPercent: spec.kdhPercent,
        puddleIntensity: spec.puddleIntensity,
        floodDepthCm: spec.floodDepthCm,
      };
    }

    // Remove puddles for lots that are now green (KDH >= 15%) or deleted
    for (const [lotId, mesh] of Array.from(this.rainPuddleMeshes.entries())) {
      if (!activeIds.has(lotId)) {
        this.rainPuddleGroup.remove(mesh);
        mesh.geometry.dispose();
        (mesh.material as THREE.Material).dispose();
        this.rainPuddleMeshes.delete(lotId);
      }
    }

    if (this.rainPuddleMeshes.size > 0 && this.rainPuddleGroup.parent !== this.masterGroup) {
      this.masterGroup.add(this.rainPuddleGroup);
    } else if (this.rainPuddleMeshes.size === 0 && this.rainPuddleGroup.parent === this.masterGroup) {
      this.masterGroup.remove(this.rainPuddleGroup);
    }

    return this.rainPuddleMeshes.size;
  }

  public clearRainPuddles(): void {
    for (const mesh of this.rainPuddleMeshes.values()) {
      this.rainPuddleGroup.remove(mesh);
      mesh.geometry.dispose();
      (mesh.material as THREE.Material).dispose();
    }
    this.rainPuddleMeshes.clear();
    if (this.rainPuddleGroup.parent === this.masterGroup) {
      this.masterGroup.remove(this.rainPuddleGroup);
    }
  }

  public clearAll(): void {
    this.selectLot(null);
    this.clearRainPuddles();
    this.fenceBatcher.clearAll();
    for (const blockId of Array.from(this.districtMergedGroups.keys())) {
      this.disposeDistrictMergedBlock(blockId);
    }
    for (const g of this.lotMeshGroups.values()) {
      this.masterGroup.remove(g);
      this.disposeGroup(g);
    }
    this.lots.clear();
    this.lotMeshGroups.clear();
    this.districtMergedGroups.clear();
    this.masterGroup.userData._cachedBoundingSphere = undefined;
    if (this.onLotsUpdated) this.onLotsUpdated();
    if (this.onSelectionChanged) this.onSelectionChanged();
  }

  public dispose(): void {
    this.clearRainPuddles();
    this.rainPuddleMat?.dispose();
    this.rainPuddleMat = null;
    this.fenceBatcher.dispose();
    this.fenceUnitRailGeom?.dispose();
    this.fenceUnitPostGeom?.dispose();
    this.fenceUnitRailGeom = null;
    this.fenceUnitPostGeom = null;
    for (const g of this.districtMergedGroups.values()) {
      this.disposeGroup(g);
    }
    for (const g of this.lotMeshGroups.values()) {
      this.disposeGroup(g);
    }
    this.lots.clear();
    this.lotMeshGroups.clear();
    this.districtMergedGroups.clear();
    this.masterGroup.userData._cachedBoundingSphere = undefined;
    this.scene.remove(this.masterGroup);
  }

  public static evaluateLotsBatchViaWasm(
    lots: ReadonlyArray<{
      cx: number; cz: number; w: number; d: number; yaw?: number;
      maxKdb?: number; maxKlb?: number; minKdh?: number;
      minGsbFront?: number; minGsbSide?: number; maxFloors?: number;
      reqParking?: number; hasParking?: number; pavedArea?: number;
    }>,
    buildings: ReadonlyArray<{ cx: number; cz: number; w: number; d: number; floors: number }>
  ): {
    compliantCount: number;
    meanScore: number;
    results: { kdbPct: number; klb: number; kdhPct: number; runoffCoeff: number; score: number; violationMask: number }[];
  } | null {
    const inst = WasmCoreBridge.getShared();
    if (!inst || typeof inst.exports.lot_eval_run !== 'function') {
      return null;
    }
    const ex = inst.exports;
    ex.lot_eval_reset();
    const nl = Math.min(512, lots.length);
    const nb = Math.min(512, buildings.length);
    ex.lot_eval_set_counts(nl, nb);

    const lcx = inst.f32View(ex.lot_eval_lot_cx_ptr(), nl);
    const lcz = inst.f32View(ex.lot_eval_lot_cz_ptr(), nl);
    const lw = inst.f32View(ex.lot_eval_lot_w_ptr(), nl);
    const ld = inst.f32View(ex.lot_eval_lot_d_ptr(), nl);
    const lyaw = inst.f32View(ex.lot_eval_lot_yaw_ptr(), nl);
    const lkdb = inst.f32View(ex.lot_eval_lot_max_kdb_ptr(), nl);
    const lklb = inst.f32View(ex.lot_eval_lot_max_klb_ptr(), nl);
    const lkdh = inst.f32View(ex.lot_eval_lot_min_kdh_ptr(), nl);
    const lgsbf = inst.f32View(ex.lot_eval_lot_gsb_front_ptr(), nl);
    const lgsbs = inst.f32View(ex.lot_eval_lot_gsb_side_ptr(), nl);
    const lfl = inst.i32View(ex.lot_eval_lot_max_fl_ptr(), nl);
    const lrp = inst.i32View(ex.lot_eval_lot_req_park_ptr(), nl);
    const lhp = inst.i32View(ex.lot_eval_lot_has_park_ptr(), nl);
    const lpav = inst.f32View(ex.lot_eval_lot_paved_ptr(), nl);

    for (let i = 0; i < nl; i++) {
      const l = lots[i];
      lcx[i] = l.cx; lcz[i] = l.cz; lw[i] = l.w; ld[i] = l.d; lyaw[i] = l.yaw ?? 0;
      lkdb[i] = l.maxKdb ?? 60; lklb[i] = l.maxKlb ?? 1.5; lkdh[i] = l.minKdh ?? 25;
      lgsbf[i] = l.minGsbFront ?? 3.0; lgsbs[i] = l.minGsbSide ?? 1.5;
      lfl[i] = l.maxFloors ?? 3; lrp[i] = l.reqParking ?? 0; lhp[i] = l.hasParking ?? 0;
      lpav[i] = l.pavedArea ?? 0;
    }

    const bcx = inst.f32View(ex.lot_eval_bld_cx_ptr(), nb);
    const bcz = inst.f32View(ex.lot_eval_bld_cz_ptr(), nb);
    const bw = inst.f32View(ex.lot_eval_bld_w_ptr(), nb);
    const bd = inst.f32View(ex.lot_eval_bld_d_ptr(), nb);
    const bfl = inst.i32View(ex.lot_eval_bld_floors_ptr(), nb);
    for (let i = 0; i < nb; i++) {
      const b = buildings[i];
      bcx[i] = b.cx; bcz[i] = b.cz; bw[i] = b.w; bd[i] = b.d; bfl[i] = b.floors;
    }

    const compliantCount = ex.lot_eval_run();
    const outKdb = inst.f32View(ex.lot_eval_out_kdb_ptr(), nl);
    const outKlb = inst.f32View(ex.lot_eval_out_klb_ptr(), nl);
    const outKdh = inst.f32View(ex.lot_eval_out_kdh_ptr(), nl);
    const outRun = inst.f32View(ex.lot_eval_out_runoff_ptr(), nl);
    const outScr = inst.f32View(ex.lot_eval_out_score_ptr(), nl);
    const outMask = inst.u32View(ex.lot_eval_out_v_mask_ptr(), nl);
    const results = [];
    for (let i = 0; i < nl; i++) {
      results.push({
        kdbPct: outKdb[i],
        klb: outKlb[i],
        kdhPct: outKdh[i],
        runoffCoeff: outRun[i],
        score: outScr[i],
        violationMask: outMask[i],
      });
    }
    return { compliantCount, meanScore: ex.lot_eval_mean_score(), results };
  }

  /**
   * Smoothly animates all ParkingGateBarrier arms (0 deg -> 78 deg) when any AI vehicle
   * or player-driven [F] vehicle is within < 5.5m of the unified parking lot entrance.
   */
  public updateParkingGates(
    deltaTime: number,
    vehiclePositions: ReadonlyArray<{ x: number; z: number }>
  ): number {
    if (this.parkingGateBarriers.size === 0) return 0;
    const dt = Math.min(Math.max(deltaTime, 0), 0.1);
    const triggerSq = LotManager.PARKING_GATE_TRIGGER_DIST_M * LotManager.PARKING_GATE_TRIGGER_DIST_M;
    let openCount = 0;

    for (const barrier of this.parkingGateBarriers.values()) {
      let triggered = false;
      for (let i = 0; i < vehiclePositions.length; i++) {
        const vp = vehiclePositions[i];
        const dx = vp.x - barrier.position.x;
        const dz = vp.z - barrier.position.z;
        if (dx * dx + dz * dz < triggerSq) {
          triggered = true;
          break;
        }
      }
      barrier.targetAngleDeg = triggered ? LotManager.PARKING_GATE_OPEN_DEG : 0;
      barrier.currentAngleDeg = THREE.MathUtils.damp(
        barrier.currentAngleDeg,
        barrier.targetAngleDeg,
        7.5,
        dt
      );
      if (Math.abs(barrier.currentAngleDeg - barrier.targetAngleDeg) < 0.25) {
        barrier.currentAngleDeg = barrier.targetAngleDeg;
      }
      barrier.isOpen = barrier.currentAngleDeg > 35;
      if (barrier.isOpen) openCount++;

      // Pivot arm upward (negative Z around right-hand hinge lifts -X arm toward +Y)
      barrier.pivotGroup.rotation.z = -THREE.MathUtils.degToRad(barrier.currentAngleDeg);
      barrier.pivotGroup.updateMatrix();
    }
    return openCount;
  }

  public getParkingOccupancySummary(hour?: number): {
    totalCapacity: number;
    occupiedCount: number;
    occupancyPct: number;
    fullestLotPos?: THREE.Vector3;
    fullestLotPct: number;
  } {
    const effectiveHour = hour ?? this.currentOccupancyHour;
    const commuterProfile =
      typeof effectiveHour === 'number' ? getParkingCommuterOccupancy(effectiveHour) : null;
    const lotRate = commuterProfile ? commuterProfile.parkingLotRate : 0.65;

    let totalCapacity = 0;
    let occupiedCount = 0;
    let fullestLotPct = 0;
    let fullestLotPos: THREE.Vector3 | undefined;

    for (const lot of this.lots.values()) {
      if (lot.zone !== 'parking_lot') continue;
      const cap = lot.parkingCapacity ?? 0;
      if (cap <= 0) continue;
      const occ = Math.min(cap, Math.round(cap * lotRate));
      const pct = Math.round((occ / cap) * 100);
      totalCapacity += cap;
      occupiedCount += occ;
      if (pct >= fullestLotPct) {
        fullestLotPct = pct;
        fullestLotPos = lot.position.clone();
      }
    }

    const occupancyPct = totalCapacity > 0 ? Math.round((occupiedCount / totalCapacity) * 100) : 0;
    return {
      totalCapacity,
      occupiedCount,
      occupancyPct,
      fullestLotPos,
      fullestLotPct,
    };
  }

  /**
   * 2D Oriented Bounding Box (SAT) overlap test for parked vehicles vs building footprints.
   * Matches Three.js right-handed Y-rotation: world = c + lx*(cos,-sin) + lz*(sin,cos).
   */
  private static makeObb2D(
    cx: number,
    cz: number,
    rotY: number,
    hw: number,
    hl: number
  ): { cx: number; cz: number; ux: number; uz: number; vx: number; vz: number; hw: number; hl: number } {
    const c = Math.cos(rotY);
    const s = Math.sin(rotY);
    return { cx, cz, ux: c, uz: -s, vx: s, vz: c, hw, hl };
  }

  private static obbsOverlap2D(
    a: { cx: number; cz: number; ux: number; uz: number; vx: number; vz: number; hw: number; hl: number },
    b: { cx: number; cz: number; ux: number; uz: number; vx: number; vz: number; hw: number; hl: number }
  ): boolean {
    const dx = b.cx - a.cx;
    const dz = b.cz - a.cz;
    const axes: ReadonlyArray<[number, number]> = [
      [a.ux, a.uz],
      [a.vx, a.vz],
      [b.ux, b.uz],
      [b.vx, b.vz],
    ];
    for (let i = 0; i < 4; i++) {
      const [ax, az] = axes[i];
      const dist = Math.abs(dx * ax + dz * az);
      const projA = Math.abs(a.ux * ax + a.uz * az) * a.hw + Math.abs(a.vx * ax + a.vz * az) * a.hl;
      const projB = Math.abs(b.ux * ax + b.uz * az) * b.hw + Math.abs(b.vx * ax + b.vz * az) * b.hl;
      if (dist >= projA + projB) return false;
    }
    return true;
  }

  private static buildBuildingSafetyObbs(
    bld: BuildingInstance,
    safetyMarginM: number = 0.65
  ): Array<{ cx: number; cz: number; ux: number; uz: number; vx: number; vz: number; hw: number; hl: number }> {
    const rot = bld.rotationY || 0;
    const c = Math.cos(rot);
    const s = Math.sin(rot);
    let minLx = -(bld.width || 10) * 0.5;
    let maxLx = (bld.width || 10) * 0.5;
    let minLz = -(bld.length || 10) * 0.5;
    let maxLz = (bld.length || 10) * 0.5;

    const poly =
      bld.footprintPolygon && bld.footprintPolygon.length >= 3
        ? bld.footprintPolygon
        : bld.floors?.[0]?.footprint && bld.floors[0].footprint.length >= 3
          ? bld.floors[0].footprint
          : null;
    if (poly) {
      for (const pt of poly) {
        if (pt.x < minLx) minLx = pt.x;
        if (pt.x > maxLx) maxLx = pt.x;
        if (pt.y < minLz) minLz = pt.y;
        if (pt.y > maxLz) maxLz = pt.y;
      }
    }
    if (bld.subParts?.main_tower) {
      const mt = bld.subParts.main_tower;
      const ox = mt.offsetX ?? 0;
      const oz = mt.offsetZ ?? 0;
      const mw = mt.partWidth * 0.5;
      const md = mt.partDepth * 0.5;
      minLx = Math.min(minLx, ox - mw);
      maxLx = Math.max(maxLx, ox + mw);
      minLz = Math.min(minLz, oz - md);
      maxLz = Math.max(maxLz, oz + md);
    }
    if (bld.subParts?.podium_base) {
      const pb = bld.subParts.podium_base;
      const ox = pb.offsetX ?? 0;
      const oz = pb.offsetZ ?? 0;
      const pw = pb.partWidth * 0.5 + 0.08;
      const pd = pb.partDepth * 0.5 + 0.08;
      minLx = Math.min(minLx, ox - pw);
      maxLx = Math.max(maxLx, ox + pw);
      minLz = Math.min(minLz, oz - pd);
      maxLz = Math.max(maxLz, oz + pd);
    }

    const localCx = (minLx + maxLx) * 0.5;
    const localCz = (minLz + maxLz) * 0.5;
    const hw = (maxLx - minLx) * 0.5 + safetyMarginM;
    const hl = (maxLz - minLz) * 0.5 + safetyMarginM;
    const wx = bld.position.x + localCx * c + localCz * s;
    const wz = bld.position.z - localCx * s + localCz * c;

    const obbs = [LotManager.makeObb2D(wx, wz, rot, hw, hl)];

    if (bld.subParts?.side_wing) {
      const sw = bld.subParts.side_wing;
      const baseTowerW = Math.max(bld.width || 10, bld.subParts?.main_tower?.partWidth ?? 0);
      const offX = (sw.offsetX !== undefined ? sw.offsetX : baseTowerW * 0.5 + sw.partWidth * 0.5 - 0.09);
      const offZ = sw.offsetZ ?? 0;
      const wCx = bld.position.x + offX * c + offZ * s;
      const wCz = bld.position.z - offX * s + offZ * c;
      obbs.push(LotManager.makeObb2D(wCx, wCz, rot, sw.partWidth * 0.5 + safetyMarginM, sw.partDepth * 0.5 + safetyMarginM));
    }

    return obbs;
  }

  /**
   * Public geometric audit helper: returns true if a parked vehicle's OBB intersects a building's
   * footprint OBB (inflated by `safetyMarginM`).
   */
  public static doesVehicleOverlapBuilding(
    position: { x: number; z: number },
    headingYaw: number,
    kind: VehicleArchetype,
    building: BuildingInstance,
    safetyMarginM: number = 0.55
  ): boolean {
    const spec = VEHICLE_ARCHETYPE_SPECS[kind];
    const vObb = LotManager.makeObb2D(
      position.x,
      position.z,
      headingYaw,
      (spec?.width ?? 1.85) * 0.5 + 0.12,
      (spec?.length ?? 4.4) * 0.5 + 0.15
    );
    const bObbs = LotManager.buildBuildingSafetyObbs(building, safetyMarginM);
    for (let i = 0; i < bObbs.length; i++) {
      if (LotManager.obbsOverlap2D(vObb, bObbs[i])) return true;
    }
    return false;
  }

  /**
   * Collects neatly aligned parked vehicle slots (cars & scooters) from:
   * - `parking_lot` open stalls (fluctuating dynamically by commuter hours when `hour` is given)
   * - residential/commercial/office/mixed_use/public_facility carports when `parkingPolicy` is 'standard' or 'generous'
   * Every candidate slot is strictly SAT-checked against ALL building footprints (with safety margin),
   * road asphalt, and sibling parked vehicles so 0 parked vehicles ever clip or poke through a building wall.
   */
  public collectParkedVehicleSlots(
    hour?: number,
    buildingsOverride?: ReadonlyArray<BuildingInstance>
  ): LotParkedVehicleSlot[] {
    if (typeof hour === 'number' && Number.isFinite(hour)) {
      this.currentOccupancyHour = hour;
    }
    const effectiveHour = typeof hour === 'number' && Number.isFinite(hour) ? hour : this.currentOccupancyHour;
    const commuterProfile =
      typeof effectiveHour === 'number' ? getParkingCommuterOccupancy(effectiveHour) : null;
    const slots: LotParkedVehicleSlot[] = [];

    // Collect all buildings for strict OBB clearance verification
    const allBuildings: ReadonlyArray<BuildingInstance> =
      buildingsOverride ??
      (this.buildingManager?.buildings ? Array.from(this.buildingManager.buildings.values()) : []);
    const allBuildingObbs: Array<{ cx: number; cz: number; ux: number; uz: number; vx: number; vz: number; hw: number; hl: number }> = [];
    for (let i = 0; i < allBuildings.length; i++) {
      const obbs = LotManager.buildBuildingSafetyObbs(allBuildings[i], 0.65);
      for (let j = 0; j < obbs.length; j++) {
        allBuildingObbs.push(obbs[j]);
      }
    }
    const placedVehicleObbs: Array<{ cx: number; cz: number; ux: number; uz: number; vx: number; vz: number; hw: number; hl: number }> = [];

    const isPointInsideLot = (lot: LotParcel, wx: number, wz: number, insetM: number = 0.05): boolean => {
      if (lot.polygon && lot.polygon.length >= 3) {
        const pt = { x: wx, y: wz };
        if (!PolygonMath.isPointInPolygon(pt, lot.polygon)) return false;
        if (insetM > 0) {
          for (let i = 0; i < lot.polygon.length; i++) {
            const d = PolygonMath.distancePointToSegment(pt, lot.polygon[i], lot.polygon[(i + 1) % lot.polygon.length]);
            if (d < insetM) return false;
          }
        }
        return true;
      }
      const rot = lot.rotationY ?? 0;
      const c = Math.cos(rot);
      const s = Math.sin(rot);
      const dx = wx - lot.position.x;
      const dz = wz - lot.position.z;
      const lx = dx * c - dz * s;
      const lz = dx * s + dz * c;
      return Math.abs(lx) <= Math.max(0.5, lot.width * 0.5 - insetM) &&
        Math.abs(lz) <= Math.max(0.5, lot.length * 0.5 - insetM);
    };

    const tryAcceptVehicleSlot = (
      wx: number,
      wz: number,
      yaw: number,
      kind: VehicleArchetype,
      enforceLotBounds?: LotParcel
    ): boolean => {
      const spec = VEHICLE_ARCHETYPE_SPECS[kind];
      const hw = (spec?.width ?? 1.85) * 0.5 + 0.15;
      const hl = (spec?.length ?? 4.4) * 0.5 + 0.20;
      const vObb = LotManager.makeObb2D(wx, wz, yaw, hw, hl);

      // 1. Strict zero-overlap check against EVERY building footprint (with 0.65m wall/overhang margin)
      for (let i = 0; i < allBuildingObbs.length; i++) {
        if (LotManager.obbsOverlap2D(vObb, allBuildingObbs[i])) return false;
      }

      // 2. Strict zero-overlap against already-placed parked vehicles
      for (let i = 0; i < placedVehicleObbs.length; i++) {
        if (LotManager.obbsOverlap2D(vObb, placedVehicleObbs[i])) return false;
      }

      // 3. Check 4 corners + center against road asphalt & (for carports) lot perimeter
      const samplePts: ReadonlyArray<[number, number]> = [
        [wx, wz],
        [wx + vObb.ux * hw + vObb.vx * hl, wz + vObb.uz * hw + vObb.vz * hl],
        [wx - vObb.ux * hw + vObb.vx * hl, wz - vObb.uz * hw + vObb.vz * hl],
        [wx + vObb.ux * hw - vObb.vx * hl, wz + vObb.uz * hw - vObb.vz * hl],
        [wx - vObb.ux * hw - vObb.vx * hl, wz - vObb.uz * hw - vObb.vz * hl],
      ];

      if (this.roadManager && typeof this.roadManager.isPointOnRoadAsphalt === 'function') {
        for (let i = 0; i < samplePts.length; i++) {
          if (this.roadManager.isPointOnRoadAsphalt(samplePts[i][0], samplePts[i][1], 0.35)) {
            return false;
          }
        }
      }

      if (enforceLotBounds) {
        for (let i = 0; i < samplePts.length; i++) {
          if (!isPointInsideLot(enforceLotBounds, samplePts[i][0], samplePts[i][1], 0.02)) {
            return false;
          }
        }
      }

      placedVehicleObbs.push(vObb);
      return true;
    };

    // Realistic Nusantara parking lot mix (~80% cars, ~20% scooters)
    const lotMix: VehicleArchetype[] = [
      'mpv',
      'hatchback',
      'sedan',
      'mpv',
      'hatchback',
      'compact_scooter',
      'sedan',
      'mpv',
      'hatchback',
      'maxi_scooter',
    ];
    const carportMix: VehicleArchetype[] = [
      'mpv',
      'hatchback',
      'compact_scooter',
      'sedan',
      'maxi_scooter',
    ];
    const pseudoRand = (seed: number): number => {
      const x = Math.sin(seed * 127.1 + 311.7) * 43758.5453123;
      return x - Math.floor(x);
    };
    let lotIdx = 0;

    for (const lot of this.lots.values()) {
      const rotY = lot.rotationY ?? 0;
      const sampleLotAsphaltY = (wx: number, wz: number): number => {
        if (this.terrain && typeof this.terrain.getHeightAt === 'function') {
          // Lot group sits at baseGroundY + 0.06, asphalt plane sits at +0.015 => +0.075
          return this.terrain.getHeightAt(wx, wz) + 0.075;
        }
        return (lot.position?.y ?? 0) + 0.075;
      };
      const sampleCarportY = (wx: number, wz: number): number => {
        if (this.terrain && typeof this.terrain.getHeightAt === 'function') {
          return this.terrain.getHeightAt(wx, wz) + 0.04;
        }
        return (lot.position?.y ?? 0) + 0.04;
      };

      if (lot.zone === 'parking_lot') {
        const hw = Math.max(4, lot.width * 0.5);
        const hl = Math.max(4, lot.length * 0.5);
        const cosR = Math.cos(rotY);
        const sinR = Math.sin(rotY);
        const toLotPolyPt = (lx: number, lz: number): Vec2D => ({
          x: lot.position.x + lx * cosR + lz * sinR,
          y: lot.position.z - lx * sinR + lz * cosR,
        });
        const poly: Vec2D[] =
          lot.polygon && lot.polygon.length >= 3
            ? lot.polygon
            : [
                toLotPolyPt(-hw, -hl),
                toLotPolyPt(hw, -hl),
                toLotPolyPt(hw, hl),
                toLotPolyPt(-hw, hl),
              ];
        const layout = LotManager.computeParkingLotLayout(poly);
        const rowAngleY = Math.atan2(layout.axisV.x, layout.axisV.y);
        const stallThreshold20 = commuterProfile
          ? Math.max(1, Math.min(20, Math.round(commuterProfile.parkingLotRate * 20)))
          : 13;
        let addedForLot = 0;
        layout.stalls.forEach((stall, idx) => {
          // Natural commuter-hour fluctuating occupancy with real GPU-instanced drivable vehicles
          if ((idx * 11 + lotIdx * 5 + 3) % 20 < stallThreshold20) {
            const h1 = pseudoRand(lotIdx * 97 + idx * 17 + 3);
            const h2 = pseudoRand(lotIdx * 53 + idx * 29 + 11);
            const h3 = pseudoRand(lotIdx * 71 + idx * 41 + 19);
            const kind = lotMix[(lotIdx * 3 + idx) % lotMix.length];
            const colorHex = VEHICLE_PAINT_PALETTE[(lotIdx * 5 + idx * 3) % VEHICLE_PAINT_PALETTE.length];
            // ~58% reverse-parked facing aisle, ~42% nose-in
            const baseYaw = stall.facingSign > 0 ? rowAngleY : rowAngleY + Math.PI;
            const reverseFlip = h2 < 0.58 ? 0 : Math.PI;
            // Subtle +/-2.0 deg yaw jitter & +/-0.08m stall offset
            const yawJitter = (h1 - 0.5) * 0.07;
            const latJitter = (h2 - 0.5) * 0.16;
            const longJitter = (h3 - 0.5) * 0.16;
            const wx = stall.center.x + latJitter * layout.axisU.x + longJitter * layout.axisV.x;
            const wz = stall.center.y + latJitter * layout.axisU.y + longJitter * layout.axisV.y;
            const headingYaw = baseYaw + reverseFlip + yawJitter;
            if (!tryAcceptVehicleSlot(wx, wz, headingYaw, kind)) return;
            slots.push({
              lotId: lot.id,
              slotKey: `${lot.id}:stall:${idx}`,
              kind,
              colorHex,
              position: new THREE.Vector3(wx, sampleLotAsphaltY(wx, wz), wz),
              headingYaw,
            });
            addedForLot++;
          }
        });
        if (addedForLot === 0 && layout.stalls.length > 0) {
          for (let sIdx = layout.stalls.length - 1; sIdx >= 0; sIdx--) {
            const stall = layout.stalls[sIdx];
            const kind = lotMix[lotIdx % lotMix.length];
            const headingYaw = stall.facingSign > 0 ? rowAngleY : rowAngleY + Math.PI;
            if (!tryAcceptVehicleSlot(stall.center.x, stall.center.y, headingYaw, kind)) continue;
            slots.push({
              lotId: lot.id,
              slotKey: `${lot.id}:stall:${sIdx}`,
              kind,
              colorHex: VEHICLE_PAINT_PALETTE[lotIdx % VEHICLE_PAINT_PALETTE.length],
              position: new THREE.Vector3(stall.center.x, sampleLotAsphaltY(stall.center.x, stall.center.y), stall.center.y),
              headingYaw,
            });
            break;
          }
        }
      } else if (lot.zone !== 'green_space') {
        const policy: string = lot.userData?.parkingPolicy ?? 'standard';
        if (policy === 'standard' || policy === 'generous') {
          const zoneRate = commuterProfile
            ? (lot.zone === 'residential' ? commuterProfile.residentialRate : commuterProfile.commercialRate)
            : 1.0;
          const slotRoll1 = pseudoRand(lotIdx * 43 + 7);
          const slotRoll2 = pseudoRand(lotIdx * 79 + 19);

          const cosR = Math.cos(rotY);
          const sinR = Math.sin(rotY);
          const frontOff = Math.max(1.5, lot.length * 0.5 - 2.6);
          const sideOff = Math.min(lot.width * 0.30, 3.2);

          const toLotWorld = (lx: number, lz: number) => ({
            x: lot.position.x + lx * cosR + lz * sinR,
            z: lot.position.z - lx * sinR + lz * cosR,
          });

          // Find host building seated on this lot so front-yard parking aligns with the building's true front setback!
          let hostBld: BuildingInstance | null = null;
          for (let bi = 0; bi < allBuildings.length; bi++) {
            const b = allBuildings[bi];
            if (isPointInsideLot(lot, b.position.x, b.position.z, 0.0)) {
              hostBld = b;
              break;
            }
          }

          const buildCandidatesForSlot = (isPrimary: boolean): Array<{ x: number; z: number; yaw: number }> => {
            const cands: Array<{ x: number; z: number; yaw: number }> = [];
            if (hostBld) {
              const bRot = hostBld.rotationY || 0;
              const bCos = Math.cos(bRot);
              const bSin = Math.sin(bRot);
              const bHalfW = (hostBld.width || 10) * 0.5;
              const bHalfL = (hostBld.length || 10) * 0.5;
              const toBldWorld = (lx: number, lz: number) => ({
                x: hostBld!.position.x + lx * bCos + lz * bSin,
                z: hostBld!.position.z - lx * bSin + lz * bCos,
              });
              const sideSign = isPrimary ? 1 : -1;
              const sideX = Math.max(2.2, Math.min(bHalfW * 0.75, 3.35));
              // 1. Parallel-parked neatly inside front setback apron (left/right of entrance walkway)
              for (const frontDist of [bHalfL + 2.45, bHalfL + 3.05, bHalfL + 2.10]) {
                const pPar = toBldWorld(sideSign * sideX, frontDist);
                cands.push({ x: pPar.x, z: pPar.z, yaw: bRot + Math.PI * 0.5 });
                const pParAlt = toBldWorld(-sideSign * sideX, frontDist);
                cands.push({ x: pParAlt.x, z: pParAlt.z, yaw: bRot + Math.PI * 0.5 });
              }
              // 2. Nose-out perpendicular carport spot in deeper front setbacks
              for (const frontDist of [bHalfL + 3.4, bHalfL + 2.75]) {
                const pPerp = toBldWorld(sideSign * Math.min(bHalfW * 0.65, 2.9), frontDist);
                cands.push({ x: pPerp.x, z: pPerp.z, yaw: bRot });
                const pPerpAlt = toBldWorld(-sideSign * Math.min(bHalfW * 0.65, 2.9), frontDist);
                cands.push({ x: pPerpAlt.x, z: pPerpAlt.z, yaw: bRot });
              }
            }
            // Classic lot-frame carport positions (preserved for empty lots without buildings)
            const pLot = isPrimary ? toLotWorld(sideOff, frontOff) : toLotWorld(-sideOff * 0.72, frontOff);
            cands.push({ x: pLot.x, z: pLot.z, yaw: rotY });
            const pLotAlt = isPrimary ? toLotWorld(-sideOff, frontOff) : toLotWorld(sideOff * 0.72, frontOff);
            cands.push({ x: pLotAlt.x, z: pLotAlt.z, yaw: rotY });
            return cands;
          };

          const placeCarportSlot = (
            slotIdx: number,
            preferredKind: VehicleArchetype,
            colorHex: number
          ): void => {
            const cands = buildCandidatesForSlot(slotIdx === 0);
            // Enforce strict lot bounds when a building is present so parked vehicles never spill onto neighbor lots
            const lotGuard = hostBld ? lot : undefined;
            for (let ci = 0; ci < cands.length; ci++) {
              const c = cands[ci];
              if (tryAcceptVehicleSlot(c.x, c.z, c.yaw, preferredKind, lotGuard)) {
                slots.push({
                  lotId: lot.id,
                  slotKey: `${lot.id}:carport:${slotIdx}`,
                  kind: preferredKind,
                  colorHex,
                  position: new THREE.Vector3(c.x, sampleCarportY(c.x, c.z), c.z),
                  headingYaw: c.yaw,
                });
                return;
              }
            }
            // If a full-size car couldn't fit safely in a tight built-up setback, try a compact scooter before skipping
            if (hostBld && preferredKind !== 'compact_scooter' && preferredKind !== 'maxi_scooter') {
              const fallbackScooter: VehicleArchetype = lotIdx % 2 === 0 ? 'compact_scooter' : 'maxi_scooter';
              for (let ci = 0; ci < cands.length; ci++) {
                const c = cands[ci];
                if (tryAcceptVehicleSlot(c.x, c.z, c.yaw, fallbackScooter, lotGuard)) {
                  slots.push({
                    lotId: lot.id,
                    slotKey: `${lot.id}:carport:${slotIdx}`,
                    kind: fallbackScooter,
                    colorHex,
                    position: new THREE.Vector3(c.x, sampleCarportY(c.x, c.z), c.z),
                    headingYaw: c.yaw,
                  });
                  return;
                }
              }
            }
          };

          if (!commuterProfile || slotRoll1 <= zoneRate) {
            const primaryKind: VehicleArchetype =
              lotIdx % 2 === 0
                ? carportMix[lotIdx % carportMix.length]
                : (lotIdx % 3 === 0 ? 'compact_scooter' : 'maxi_scooter');
            placeCarportSlot(0, primaryKind, VEHICLE_PAINT_PALETTE[lotIdx % VEHICLE_PAINT_PALETTE.length]);
          }

          if (policy === 'generous' && lot.width >= 11 && (!commuterProfile || slotRoll2 <= zoneRate)) {
            const secondaryKind: VehicleArchetype =
              lotIdx % 2 === 0 ? 'compact_scooter' : 'hatchback';
            placeCarportSlot(1, secondaryKind, VEHICLE_PAINT_PALETTE[(lotIdx + 2) % VEHICLE_PAINT_PALETTE.length]);
          }
        }
      }

      lotIdx++;
    }

    return slots;
  }
}
