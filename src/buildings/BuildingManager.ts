import * as THREE from 'three';
import { BuildingInstance, BuildingSubPartDimensions, BuildingSubPartType } from './PrefabTypes';
import { PrefabMeshBuilder } from './PrefabMeshBuilder';
import { LotContextBuilder } from './builders/LotContextBuilder';
import { CustomBuildingMeshBuilder } from './CustomBuildingMeshBuilder';
import { CustomBuilding, generateFloorsForMassingShape, calculateBuildingAreas } from './CustomBuildingModel';
import { PolygonMath, Vec2D } from '../core/math/PolygonMath';
import type { RaycastManager } from '../core/engine/RaycastManager';
import type { BBox2D } from '../core/engine/SpatialHashGrid';

import { springAnimator } from '../core/engine/SpringAnimator';
import { constructionAnimator } from '../core/ConstructionAnimator';
import { proceduralAudio } from '../audio/ProceduralAudio';
import { InteriorInteractiveSystem } from './InteriorInteractiveSystem';
import { normalizeGeometryForBatch } from '../core/engine/BatchGeometryHelper';
import { InteriorMeshBuilder } from './InteriorMeshBuilder';
import type { StairZone } from './PrefabTypes';
import { MaterialLibrary } from '../materials/MaterialLibrary';
import { freezeStaticHierarchy } from '../core/engine/MatrixOptimizer';
import { FirstPersonFurnitureBuilder, FIRST_PERSON_FURNITURE_CATALOG } from './FirstPersonFurnitureCatalog';
import type { PlacedFurnitureData } from '../core/commands/CityCommands';
import type { Terrain } from '../world/Terrain';
import { WasmCoreBridge } from '../wasm/WasmCoreBridge';
import { WasmPhase3Batch, WasmLodBuildingInput } from '../wasm/WasmPhase3Batch';
import { blenderAssetManager } from '../assets/BlenderAssetManager';

export type BuildingNightZoneClass = 'office' | 'ruko_cafe' | 'residential' | 'landmark_public';

export interface ZoneNightOccupancy {
  zoneClass: BuildingNightZoneClass;
  litRatio: number; // 0..1 fraction of windows illuminated
  warmSoftBias: number; // fraction of lit windows using softer 3200K vs 2700K
}

/**
 * Classifies a building into a nightlife occupancy archetype (office, ruko/cafe, residential, landmark/public).
 */
export function classifyBuildingNightZone(
  category?: string,
  presetKey?: string,
  name?: string,
  floorCount: number = 1
): BuildingNightZoneClass {
  const cat = (category || '').toLowerCase();
  const pk = (presetKey || '').toLowerCase();
  const nm = (name || '').toLowerCase();
  const combined = `${pk} ${nm}`;

  if (
    combined.includes('pendopo') ||
    combined.includes('joglo') ||
    combined.includes('monumen') ||
    combined.includes('tugu') ||
    combined.includes('museum') ||
    combined.includes('masjid') ||
    combined.includes('candi') ||
    combined.includes('landmark') ||
    combined.includes('balai') ||
    combined.includes('galeri') ||
    cat === 'public' ||
    cat === 'cultural' ||
    cat === 'civic' ||
    cat === 'landmark'
  ) {
    return 'landmark_public';
  }
  if (
    combined.includes('office') ||
    combined.includes('kantor') ||
    combined.includes('menara') ||
    combined.includes('bank') ||
    combined.includes('cowork') ||
    combined.includes('perkantoran') ||
    (cat === 'commercial' && floorCount >= 4 && !combined.includes('ruko') && !combined.includes('hotel') && !combined.includes('cafe') && !combined.includes('kafe'))
  ) {
    return 'office';
  }
  if (
    combined.includes('ruko') ||
    combined.includes('cafe') ||
    combined.includes('kafe') ||
    combined.includes('kopi') ||
    combined.includes('warung') ||
    combined.includes('resto') ||
    combined.includes('mie') ||
    combined.includes('toko') ||
    combined.includes('kuliner') ||
    combined.includes('retail') ||
    combined.includes('hotel') ||
    combined.includes('pasar') ||
    cat === 'commercial'
  ) {
    return 'ruko_cafe';
  }
  return 'residential';
}

/**
 * Zone-based Nusantara night window occupancy schedule (Arscity v8.0 Gate 7):
 * - Offices: active evening (18:00-21:00), dim sharply after 21:00
 * - Ruko / Cafes: stay warmly lit until 23:00
 * - Residential: staggered natural household schedule across evening & late night
 * - Landmarks / Public: evening civic glow until 23:30
 */
export function getZoneNightWindowOccupancy(
  category: string | undefined,
  presetKey: string | undefined,
  name: string | undefined,
  floorCount: number,
  hour: number
): ZoneNightOccupancy {
  const zoneClass = classifyBuildingNightZone(category, presetKey, name, floorCount);
  const h = ((hour % 24) + 24) % 24;

  if (h >= 6.0 && h < 17.5) {
    return { zoneClass, litRatio: 0, warmSoftBias: 0.3 };
  }

  if (zoneClass === 'office') {
    if (h >= 17.5 && h < 21.0) return { zoneClass, litRatio: 0.76, warmSoftBias: 0.45 };
    if (h >= 21.0 && h < 22.5) return { zoneClass, litRatio: 0.16, warmSoftBias: 0.60 };
    return { zoneClass, litRatio: 0.08, warmSoftBias: 0.65 };
  }

  if (zoneClass === 'ruko_cafe') {
    if (h >= 17.5 && h < 23.0) return { zoneClass, litRatio: 0.84, warmSoftBias: 0.25 };
    if (h >= 23.0 || h < 0.5) return { zoneClass, litRatio: 0.34, warmSoftBias: 0.45 };
    return { zoneClass, litRatio: 0.12, warmSoftBias: 0.50 };
  }

  if (zoneClass === 'landmark_public') {
    if (h >= 17.5 && h < 23.5) return { zoneClass, litRatio: 0.72, warmSoftBias: 0.30 };
    return { zoneClass, litRatio: 0.24, warmSoftBias: 0.40 };
  }

  // Residential: staggered household lighting across evening -> bedtime -> early dawn
  if (h >= 17.5 && h < 20.5) return { zoneClass, litRatio: 0.78, warmSoftBias: 0.35 };
  if (h >= 20.5 && h < 22.5) return { zoneClass, litRatio: 0.50, warmSoftBias: 0.45 };
  if (h >= 22.5 || h < 0.5) return { zoneClass, litRatio: 0.22, warmSoftBias: 0.55 };
  if (h >= 4.5 && h < 6.0) return { zoneClass, litRatio: 0.42, warmSoftBias: 0.40 };
  return { zoneClass, litRatio: 0.08, warmSoftBias: 0.60 };
}

export function isArchitecturalLandmarkOrPendopo(building: Pick<BuildingInstance, 'category' | 'presetKey' | 'name'>): boolean {
  return classifyBuildingNightZone(building.category, building.presetKey, building.name, 1) === 'landmark_public';
}

export class BuildingManager {
  public buildings: Map<string, BuildingInstance> = new Map();
  public masterGroup: THREE.Group;
  private scene: THREE.Scene;

  private buildingGroups: Map<string, THREE.Group> = new Map();
  public selectedBuildingId: string | null = null;
  public selectedSubPart: BuildingSubPartType | null = null;
  public onBuildingCollidersRebuilt?: (buildingId: string) => void;
  private highlightMesh: THREE.BoxHelper | null = null;
  private subPartGlowMesh: THREE.Mesh | null = null;

  // Spatial Hash & Raycasting reference
  private raycastManager: RaycastManager | null = null;

  // Tahap 2: 3-Zone Spatial LOD tracking & throttling
  public lastLodTime: number = 0;
  public lastLodCameraPosition: THREE.Vector3 = new THREE.Vector3(Infinity, Infinity, Infinity);
  public buildingZones: Map<string, 0 | 1 | 2> = new Map();
  public currentLodZoneCounts: { zone0: number; zone1: number; zone2: number; totalBuildings: number } = {
    zone0: 0,
    zone1: 0,
    zone2: 0,
    totalBuildings: 0,
  };

  // Chunk-based Partitioning & BatchedMesh Optimization (512m centered macro-chunks maximize BatchedMesh consolidation!)
  public static readonly CHUNK_SIZE: number = 512;
  private chunkMap: Map<string, Set<string>> = new Map();
  private dirtyChunks: Set<string> = new Set();
  private batchedMeshChunks: Map<string, THREE.BatchedMesh[]> = new Map();
  private batchedSourceMeshes: Map<string, THREE.Mesh[]> = new Map();
  private batchBuildingLookup: WeakMap<
    THREE.BatchedMesh,
    Array<{ bldId: string; layerTag: 'exterior' | 'detail' | 'lot'; isWindowGlass: boolean; doorId?: string }>
  > = new WeakMap();
  private batchedDoorSlots: Map<
    string,
    Array<{ batched: THREE.BatchedMesh; batchId: number; sourceMesh: THREE.Mesh }>
  > = new Map();
  private staticAuxBatches: THREE.BatchedMesh[] = [];
  private staticAuxBatchedSources: THREE.Mesh[] = [];
  private batchedGlassMeshCount: number = 0;
  private batchedNightLitState: boolean = false;
  private batchedNightHourBucket: number = -1;
  private batched2DVisibilityDirty: boolean = false;
  private doorActivateHandler: ((doorId: string) => void) | null = null;
  public chunkBatchingEnabled: boolean = true;

  public onStatsChanged?: (count: number, totalBuiltAreaM2: number) => void;
  public onSelectionChanged?: () => void;

  // Tahap 5: Automatic Entrance Walkways & City Adaptation
  public walkwaysGroup: THREE.Group;
  public arcadeMasterGroup: THREE.Group;
  public roadManager?: any;
  public lotManager?: any;
  public terrain?: Terrain;

  // Mode Tembus Pandang (First-Person X-Ray Phasing, isolated non-shared material clones)
  private isXRayModeActive: boolean = false;
  private xrayOriginalMaterials: WeakMap<THREE.Mesh, THREE.Material | THREE.Material[]> = new WeakMap();
  private xrayAppliedMeshes: Set<THREE.Mesh> = new Set();
  private xrayMaterialPool: Map<string, THREE.Material> = new Map();
  private batchDepth: number = 0;
  private currentNightHour: number = 20.0;
  private activeFacadeUplightCount: number = 0;

  public beginBatch(): void {
    this.batchDepth++;
  }

  public endBatch(notify: boolean = true): void {
    if (this.batchDepth > 0) this.batchDepth--;
    if (this.batchDepth === 0) {
      if (notify) {
        this.updateArcadeCanopies();
      }
      if (this.chunkBatchingEnabled && !this.isXRayModeActive) {
        this.flushDirtyChunkBatches();
      }
      if (notify) {
        this.notifyStatsChanged();
      }
    }
  }

  constructor(scene: THREE.Scene) {
    this.scene = scene;
    this.masterGroup = new THREE.Group();
    this.masterGroup.name = 'BuildingsMasterGroup';
    scene.add(this.masterGroup);

    this.walkwaysGroup = new THREE.Group();
    this.walkwaysGroup.name = 'WalkwaysMasterGroup';
    this.masterGroup.add(this.walkwaysGroup);

    this.arcadeMasterGroup = new THREE.Group();
    this.arcadeMasterGroup.name = 'ArcadeCanopiesMasterGroup';
    this.masterGroup.add(this.arcadeMasterGroup);

    this.doorActivateHandler = (doorId: string) => {
      this.unbatchDoorForInteraction(doorId);
    };
    InteriorInteractiveSystem.getInstance().onDoorActivate = this.doorActivateHandler;
  }

  public setDependencies(roadManager?: any, lotManager?: any): void {
    if (roadManager) this.roadManager = roadManager;
    if (lotManager) this.lotManager = lotManager;
    this.updateAllEntranceWalkways();
    this.updateArcadeCanopies();
  }

  public setRaycastManager(rm: RaycastManager): void {
    this.raycastManager = rm;
    for (const [id, bld] of this.buildings.entries()) {
      const grp = this.buildingGroups.get(id);
      if (grp) {
        this.raycastManager.registerSpatialObject(id, this.computeAABB(bld), grp);
      }
    }
  }

  public static getChunkKey(pos: THREE.Vector3): string {
    const half = BuildingManager.CHUNK_SIZE * 0.5;
    const cx = Math.floor((pos.x + half) / BuildingManager.CHUNK_SIZE);
    const cz = Math.floor((pos.z + half) / BuildingManager.CHUNK_SIZE);
    return `${cx}_${cz}`;
  }

  public markChunkDirty(chunkKey: string): void {
    this.dirtyChunks.add(chunkKey);
  }

  public getDirtyChunks(): string[] {
    return Array.from(this.dirtyChunks);
  }

  public clearDirtyChunks(): void {
    this.dirtyChunks.clear();
  }

  public computeAABB(bld: BuildingInstance): BBox2D {
    const eff = PrefabMeshBuilder.getEffectiveSubParts(bld);
    const spanW = Math.max(bld.width || 10, eff.main_tower.partWidth, eff.podium_base.partWidth, eff.main_tower.partWidth + eff.side_wing.partWidth * 1.15);
    const spanL = Math.max(bld.length || 10, eff.main_tower.partDepth, eff.podium_base.partDepth, eff.side_wing.partDepth);
    const hw = spanW / 2 + 1;
    const hl = spanL / 2 + 1;
    const rad = Math.sqrt(hw * hw + hl * hl);
    return {
      minX: bld.position.x - rad,
      maxX: bld.position.x + rad,
      minZ: bld.position.z - rad,
      maxZ: bld.position.z + rad,
    };
  }

  public getBuildingGroundElevations(
    building: BuildingInstance
  ): { minY: number; maxY: number; deltaY: number; centerY: number } {
    if (!this.terrain) {
      const cy = building.position?.y ?? 0;
      return { minY: cy, maxY: cy, deltaY: 0, centerY: cy };
    }
    const center = building.position || new THREE.Vector3();
    const w = building.width || 10;
    const l = building.length || 10;
    const rot = building.rotationY || 0;
    const halfW = w / 2;
    const halfL = l / 2;
    const cosR = Math.cos(rot);
    const sinR = Math.sin(rot);

    const cornerOffsets = [
      { x: -halfW, z: -halfL },
      { x: halfW, z: -halfL },
      { x: halfW, z: halfL },
      { x: -halfW, z: halfL },
    ];

    const centerY = this.terrain.getHeightAt(center.x, center.z);
    let minY = centerY;
    let maxY = centerY;

    for (const off of cornerOffsets) {
      const wx = center.x + off.x * cosR - off.z * sinR;
      const wz = center.z + off.x * sinR + off.z * cosR;
      const gy = this.terrain.getHeightAt(wx, wz);
      if (gy < minY) minY = gy;
      if (gy > maxY) maxY = gy;
    }

    return { minY, maxY, deltaY: maxY - minY, centerY };
  }

  /**
   * Computes extended lot local bounds including side_wing, podium_base, and front forecourt apron.
   */
  public getLotExtendedBounds(
    building: BuildingInstance
  ): { minLocalX: number; maxLocalX: number; minLocalZ: number; maxLocalZ: number } {
    const w = building.width || 10;
    const l = building.length || 10;
    let minLocalX = -w * 0.5;
    let maxLocalX = w * 0.5;
    let minLocalZ = -l * 0.5;
    let maxLocalZ = l * 0.5;

    const eff = PrefabMeshBuilder.getEffectiveSubParts(building);
    if (eff.podium_base && eff.podium_base.partWidth > 0 && eff.podium_base.partDepth > 0) {
      minLocalX = Math.min(minLocalX, -eff.podium_base.partWidth * 0.5);
      maxLocalX = Math.max(maxLocalX, eff.podium_base.partWidth * 0.5);
      minLocalZ = Math.min(minLocalZ, -eff.podium_base.partDepth * 0.5);
      maxLocalZ = Math.max(maxLocalZ, eff.podium_base.partDepth * 0.5);
    }

    if (eff.side_wing && eff.side_wing.partWidth > 0 && eff.side_wing.partDepth > 0) {
      const ox = eff.side_wing.offsetX ?? 0;
      const oz = eff.side_wing.offsetZ ?? 0;
      minLocalX = Math.min(minLocalX, ox - eff.side_wing.partWidth * 0.5);
      maxLocalX = Math.max(maxLocalX, ox + eff.side_wing.partWidth * 0.5);
      minLocalZ = Math.min(minLocalZ, oz - eff.side_wing.partDepth * 0.5);
      maxLocalZ = Math.max(maxLocalZ, oz + eff.side_wing.partDepth * 0.5);
    }

    const forecourt = LotContextBuilder.getForecourtDimensions(building);
    if (forecourt.depth > 0) {
      minLocalX = Math.min(minLocalX, -forecourt.outerWidth * 0.5);
      maxLocalX = Math.max(maxLocalX, forecourt.outerWidth * 0.5);
      maxLocalZ = Math.max(maxLocalZ, forecourt.frontEdgeZ);
    }

    return { minLocalX, maxLocalX, minLocalZ, maxLocalZ };
  }

  /**
   * Samples ground elevations across the extended lot footprint and its 2.5m outer skirt perimeter
   * using exact Three.js rotation.y kinematics.
   */
  public getLotExtendedElevations(
    building: BuildingInstance
  ): { minY: number; maxY: number; deltaY: number; centerY: number; frontEdgeY: number } {
    if (!this.terrain) {
      return { minY: 0, maxY: 0, deltaY: 0, centerY: 0, frontEdgeY: 0 };
    }

    const bounds = this.getLotExtendedBounds(building);
    const cx = building.position?.x || 0;
    const cz = building.position?.z || 0;
    const rot = building.rotationY || 0;
    const cosR = Math.cos(rot);
    const sinR = Math.sin(rot);

    const toWorld = (lx: number, lz: number): [number, number] => [
      cx + lx * cosR + lz * sinR,
      cz - lx * sinR + lz * cosR,
    ];

    // Sample extended lot + 2.5m outer ring so retaining skirts reach natural hillside slopes cleanly
    const outerMargin = 2.5;
    const sx0 = bounds.minLocalX - outerMargin;
    const sx1 = bounds.maxLocalX + outerMargin;
    const sz0 = bounds.minLocalZ - outerMargin;
    const sz1 = bounds.maxLocalZ + outerMargin;

    let minY = Infinity;
    let maxY = -Infinity;
    const steps = 4;
    for (let ix = 0; ix <= steps; ix++) {
      const lx = sx0 + (sx1 - sx0) * (ix / steps);
      for (let iz = 0; iz <= steps; iz++) {
        const lz = sz0 + (sz1 - sz0) * (iz / steps);
        const [wx, wz] = toWorld(lx, lz);
        const h = this.terrain.getHeightAt(wx, wz);
        if (h < minY) minY = h;
        if (h > maxY) maxY = h;
      }
    }

    // Sample front apron outer edge at maxLocalZ + 0.6m to measure step drop onto front road/ground
    const frontSamples = [-0.5, 0, 0.5];
    let frontSum = 0;
    for (const frac of frontSamples) {
      const lx = bounds.minLocalX + (bounds.maxLocalX - bounds.minLocalX) * (0.5 + frac * 0.45);
      const [wx, wz] = toWorld(lx, bounds.maxLocalZ + 0.6);
      frontSum += this.terrain.getHeightAt(wx, wz);
    }
    const frontEdgeY = frontSum / frontSamples.length;
    const centerY = this.terrain.getHeightAt(cx, cz);

    return {
      minY,
      maxY,
      deltaY: maxY - minY,
      centerY,
      frontEdgeY,
    };
  }

  /**
   * Computes an optimal cut-and-fill terrace target elevation that ties smoothly
   * into adjacent street elevations while preventing hillside excavationextremes.
   */
  public computeTerraceTargetY(
    pos: THREE.Vector3,
    width: number,
    length: number,
    rotationY: number,
    bounds?: { minLocalX: number; maxLocalX: number; minLocalZ: number; maxLocalZ: number }
  ): number {
    if (!this.terrain) return 0;

    const hw = (width || 10) * 0.5;
    const hl = (length || 10) * 0.5;
    const cosR = Math.cos(rotationY || 0);
    const sinR = Math.sin(rotationY || 0);
    const cx = pos.x || 0;
    const cz = pos.z || 0;

    const toWorld = (lx: number, lz: number): [number, number] => [
      cx + lx * cosR + lz * sinR,
      cz - lx * sinR + lz * cosR,
    ];

    const getSurfaceY = (wx: number, wz: number): number =>
      typeof (this.terrain as any).getDesignSurfaceHeightAt === 'function'
        ? (this.terrain as any).getDesignSurfaceHeightAt(wx, wz)
        : this.terrain!.getHeightAt(wx, wz);

    let minCoreY = Infinity;
    let maxCoreY = -Infinity;
    for (const lx of [-hw, 0, hw]) {
      for (const lz of [-hl, 0, hl]) {
        const [wx, wz] = toWorld(lx, lz);
        const h = getSurfaceY(wx, wz);
        if (h < minCoreY) minCoreY = h;
        if (h > maxCoreY) maxCoreY = h;
      }
    }
    const centerY = getSurfaceY(cx, cz);
    const cutFillY = ((minCoreY + maxCoreY) * 0.5) * 0.6 + centerY * 0.4;

    let targetY = cutFillY;
    const frontLocalZ = (bounds?.maxLocalZ ?? hl) + 0.5;
    const [frontX, frontZ] = toWorld(0, frontLocalZ);

    if (this.roadManager?.getNearestRoadSample) {
      const sample = this.roadManager.getNearestRoadSample(new THREE.Vector2(frontX, frontZ));
      if (sample && sample.distance <= sample.corridorHalfWidth + 12.0) {
        const roadY = getSurfaceY(sample.closestPoint.x, sample.closestPoint.y);
        const weight = 1 - Math.max(0, sample.distance - sample.corridorHalfWidth) / 12.0;
        const clampedCutFill = THREE.MathUtils.clamp(cutFillY, roadY - 0.35, roadY + 1.8);
        targetY = THREE.MathUtils.lerp(clampedCutFill, roadY + 0.22, 0.68 * weight);
      } else {
        targetY = minCoreY + (maxCoreY - minCoreY) * 0.58;
      }
    } else {
      targetY = minCoreY + (maxCoreY - minCoreY) * 0.58;
    }

    if (maxCoreY > -0.1) {
      targetY = Math.max(targetY, -0.05);
    }

    return targetY;
  }

  /**
   * Executes cut-and-fill lot terracing in Terrain with protected road corridors.
   */
  public gradeTerrainForBuilding(
    building: BuildingInstance,
    shoulderWidth = 4.2
  ): { indices: number[]; previousHeights: number[]; modifiedCount: number; targetY: number } {
    if (!this.terrain) {
      return { indices: [], previousHeights: [], modifiedCount: 0, targetY: building.position?.y || 0 };
    }

    const bounds = this.getLotExtendedBounds(building);
    const targetY =
      building.userData?.terraceTargetY !== undefined
        ? Number(building.userData.terraceTargetY)
        : this.computeTerraceTargetY(
            building.position,
            building.width || 10,
            building.length || 10,
            building.rotationY || 0,
            bounds
          );

    const isProtected = (wx: number, wz: number): boolean => {
      if (!this.roadManager?.getNearestRoadSample) return false;
      const sample = this.roadManager.getNearestRoadSample(new THREE.Vector2(wx, wz));
      return !!(sample && sample.distance <= sample.corridorHalfWidth + 0.45);
    };

    const res = this.terrain.gradeLotPad(
      building.position.x,
      building.position.z,
      building.rotationY || 0,
      bounds.minLocalX,
      bounds.maxLocalX,
      bounds.minLocalZ,
      bounds.maxLocalZ,
      targetY,
      shoulderWidth,
      isProtected
    );

    return { ...res, targetY };
  }

  private buildMeshForInstance(building: BuildingInstance): THREE.Group {
    if (this.terrain) {
      const elevs = this.getBuildingGroundElevations(building);
      if (building.position && building.position.y < elevs.maxY) {
        building.position.y = elevs.maxY;
      }
      const lotElevs = this.getLotExtendedElevations(building);
      const basePosY = building.position?.y ?? elevs.maxY;
      building.userData = building.userData || {};
      building.userData.forecourtSkirtDepth = Math.max(1.5, basePosY - lotElevs.minY + 0.85);
      building.userData.frontDropM = Math.max(0, basePosY - lotElevs.frontEdgeY);

      if (building.foundationSkirtDepth === undefined || building.foundationSkirtDepth === null) {
        if (building.userData.gradedTerrace) {
          building.foundationSkirtDepth = Math.max(
            1.5,
            Math.max(elevs.deltaY + 0.65, basePosY - lotElevs.minY + 0.75)
          );
        } else {
          building.foundationSkirtDepth = Math.max(1.5, elevs.deltaY + 0.65);
        }
      }
    }

    if (
      building.isCustom ||
      building.presetKey === 'custom_designer' ||
      (building.floors && building.floors.length > 0)
    ) {
      const customModel: CustomBuilding = {
        id: building.id,
        name: building.name,
        position: building.position.clone(),
        rotationY: building.rotationY,
        plinthHeight: building.plinthHeight ?? 0.35,
        floors: building.floors && building.floors.length > 0
          ? building.floors
          : generateFloorsForMassingShape(
              building.massingShape || 'box',
              building.width || 10,
              building.length || 10,
              building.floorCount || 1,
              building.floorHeight || 3.2
            ),
        roof: building.customRoof
          ? {
              ...building.customRoof,
              type: (building.roofType === 'dome' ? 'flat' : (building.roofType || building.customRoof.type)) as any,
            }
          : {
              type: building.roofType === 'dome' ? 'flat' : (building.roofType as any),
              pitchAngle: 30,
              overhang: building.roofOverhang || 1.2,
              material: building.roofMaterial || 'clay_tile',
            },
        wallMaterial: building.wallMaterial,
        wallColor: building.wallColor,
        massingShape: building.massingShape,
        windowStyle: building.windowStyle,
        hasBalcony: building.hasBalcony,
        hasSunLouvers: building.hasSunLouvers,
        hasVerticalGarden: building.hasVerticalGarden,
        hasFrontArcade: building.hasFrontArcade,
        useBasePlinthMaterial: building.useBasePlinthMaterial,
        baseMaterial: building.baseMaterial,
        mullionColor: building.mullionColor,
        hasSkylight: building.hasSkylight,
        hasSolarPV: building.hasSolarPV,
      };
      (customModel as any).subParts = building.subParts;
      (customModel as any).exposeSteelFrame = building.exposeSteelFrame;
      (customModel as any).hasCarportAndTopBalcony = building.hasCarportAndTopBalcony;
      (customModel as any).hasVerticalSecondarySkin = building.hasVerticalSecondarySkin;
      (customModel as any).foundationSkirtDepth = building.foundationSkirtDepth;
      (customModel as any).userData = building.userData;
      const grp = CustomBuildingMeshBuilder.buildCustomBuilding(customModel);
      grp.userData = { ...grp.userData, buildingId: building.id, type: 'building' };
      grp.name = `Building_${building.id}`;
      if (isArchitecturalLandmarkOrPendopo(building)) {
        this.attachArchitecturalFacadeUplights(grp, building);
      }
      return grp;
    }
    const blenderClone = blenderAssetManager.buildCalibratedSceneClone('buildings', building.presetKey);
    if (blenderClone) {
      const grp = new THREE.Group();
      grp.name = `Building_${building.id}`;
      grp.position.copy(building.position);
      grp.rotation.y = building.rotationY || 0;
      grp.userData = { buildingId: building.id, type: 'building', isBlenderOverride: true };
      blenderClone.traverse((c) => {
        if ((c as THREE.Mesh).isMesh) {
          c.castShadow = true;
          c.receiveShadow = true;
          c.userData = { ...c.userData, buildingId: building.id, type: 'building' };
        }
      });
      grp.add(blenderClone);
      if (isArchitecturalLandmarkOrPendopo(building)) {
        this.attachArchitecturalFacadeUplights(grp, building);
      }
      return grp;
    }

    const prefabGrp = PrefabMeshBuilder.buildBuildingGroup(building, {
      roadManager: this.roadManager,
    });
    if (isArchitecturalLandmarkOrPendopo(building)) {
      this.attachArchitecturalFacadeUplights(prefabGrp, building);
    }
    return prefabGrp;
  }

  /**
   * Optional drop-in Blender 3D (.glb) override hook for buildings.
   * Loads configured building slots and rebuilds matching buildings in-place while preserving colliders.
   */
  public async tryApplyBlenderBuildingOverrides(): Promise<number> {
    const keys = ['house_36', 'house_54', 'house_2fl', 'ruko_3fl', 'cafe_joglo_kopi', 'office_tower'];
    let applied = 0;
    const activeTypes = new Set<string>();
    for (const key of keys) {
      const gltf = await blenderAssetManager.loadSlot('buildings', key);
      if (gltf) {
        activeTypes.add(key);
        applied++;
      }
    }

    for (const [id, bld] of this.buildings.entries()) {
      const oldGrp = this.buildingGroups.get(id);
      const wasOverride = Boolean(oldGrp?.userData?.isBlenderOverride);
      const shouldOverride = activeTypes.has(bld.presetKey);
      if (wasOverride !== shouldOverride || shouldOverride) {
        if (oldGrp) {
          this.masterGroup.remove(oldGrp);
          this.disposeGroup(oldGrp);
        }
        const nextGrp = this.buildMeshForInstance(bld);
        freezeStaticHierarchy(nextGrp);
        this.masterGroup.add(nextGrp);
        this.buildingGroups.set(id, nextGrp);
        if (this.raycastManager) {
          this.raycastManager.registerSpatialObject(id, this.computeAABB(bld), nextGrp);
        }
        this.dirtyChunks.add(BuildingManager.getChunkKey(bld.position));
      }
    }
    this.masterGroup.userData._cachedBoundingSphere = undefined;
    return applied;
  }

  public addBuilding(
    building: BuildingInstance,
    options?: { skipAnimation?: boolean; delay?: number; duration?: number; staged?: boolean; realistic?: boolean; onComplete?: () => void }
  ): BuildingInstance {
    this.buildings.set(building.id, building);

    const group = this.buildMeshForInstance(building);
    group.userData.floorCount = building.floorCount || 1;
    freezeStaticHierarchy(group);
    this.masterGroup.add(group);
    this.masterGroup.userData._cachedBoundingSphere = undefined;
    this.buildingGroups.set(building.id, group);

    const matLibAdd = MaterialLibrary.getInstance();
    if (matLibAdd.getNightGlowFactor() > 0.01) {
      this.applyBuildingZoneVisibility(group, 0, null, false, matLibAdd.kacaDekat, matLibAdd.kacaJauh);
    }

    if (options?.skipAnimation) {
      group.matrixAutoUpdate = false;
    } else {
      // Realistic 18s multi-stage construction, 2.5s staged, or standard choreography
      constructionAnimator.animateBuildingConstruction(group, {
        delay: options?.delay,
        duration: options?.duration,
        staged: options?.staged,
        realistic: options?.realistic,
        floorCount: building.floorCount || 1,
        scene: this.scene,
        onComplete: options?.onComplete,
      });
      if (!constructionAnimator.instantConstruction && (!options?.delay || options.delay <= 0)) {
        try {
          proceduralAudio.playConstructionSequence(building.floorCount || 1, building.category || 'residential');
        } catch {}
      }
    }

    // Register into Spatial Hash Grid for fast raycasting
    if (this.raycastManager) {
      this.raycastManager.registerSpatialObject(building.id, this.computeAABB(building), group);
    }

    // Associate with chunk and mark dirty
    const chunkKey = BuildingManager.getChunkKey(building.position);
    let chunkSet = this.chunkMap.get(chunkKey);
    if (!chunkSet) {
      chunkSet = new Set();
      this.chunkMap.set(chunkKey, chunkSet);
    }
    chunkSet.add(building.id);
    this.markChunkDirty(chunkKey);

    this.updateEntranceWalkway(building.id);
    if (this.batchDepth === 0) {
      this.updateArcadeCanopies();
      this.notifyStatsChanged();
    }
    return building;
  }

  public removeBuilding(id: string): boolean {
    const building = this.buildings.get(id);
    if (!building) return false;
    const chunkKeyBefore = BuildingManager.getChunkKey(building.position);
    this.restoreChunkSourceMeshes(chunkKeyBefore);

    // Clean up entrance walkway
    if (this.walkwaysGroup) {
      const existingWalkway = this.walkwaysGroup.getObjectByName(`Walkway_${id}`) as THREE.Mesh | undefined;
      if (existingWalkway) {
        this.walkwaysGroup.remove(existingWalkway);
        if (existingWalkway.geometry) existingWalkway.geometry.dispose();
      }
    }
    if (this.lotManager) {
      const lot = typeof this.lotManager.getLotForBuilding === 'function'
        ? this.lotManager.getLotForBuilding(id)
        : null;
      if (lot && lot.userData?.gateOpening) {
        delete lot.userData.gateOpening;
        if (typeof this.lotManager.rebuildLotMesh === 'function') {
          this.lotManager.rebuildLotMesh(lot);
        }
        if (typeof this.lotManager.evaluateBuildingCode === 'function') {
          this.lotManager.evaluateBuildingCode(lot);
        }
      }
    }

    // Clean up interactive doors and seats for this building
    InteriorInteractiveSystem.getInstance().clearBuilding(id);

    const group = this.buildingGroups.get(id);
    if (group) {
      constructionAnimator.cancelAnimation(group);
      this.masterGroup.remove(group);
      this.disposeGroup(group);
      this.buildingGroups.delete(id);
    }
    this.masterGroup.userData._cachedBoundingSphere = undefined;

    if (this.raycastManager) {
      this.raycastManager.unregisterSpatialObject(id);
    }

    // Update chunk association
    const chunkKey = BuildingManager.getChunkKey(building.position);
    const chunkSet = this.chunkMap.get(chunkKey);
    if (chunkSet) {
      chunkSet.delete(id);
      if (chunkSet.size === 0) {
        this.chunkMap.delete(chunkKey);
      }
    }
    this.markChunkDirty(chunkKey);

    if (this.selectedBuildingId === id) {
      this.selectBuilding(null);
    }

    this.buildings.delete(id);
    if (this.batchDepth === 0) {
      this.updateArcadeCanopies();
      this.notifyStatsChanged();
    }
    return true;
  }

  public updateBuilding(building: BuildingInstance): void {
    if (!this.buildings.has(building.id)) return;
    this.restoreChunkSourceMeshes(BuildingManager.getChunkKey(building.position));

    // Clean up interactive doors and seats before rebuild
    InteriorInteractiveSystem.getInstance().clearBuilding(building.id);

    // Invalidate stale interior layout cache when dimensions/sub-parts differ
    building.interiorLayouts = undefined;
    building.stairZones = undefined;
    if (building.userData) {
      delete building.userData.stairZones;
      delete building.userData.interiorWallColliders;
    }

    this.buildings.set(building.id, building);

    // Rebuild mesh
    const oldGroup = this.buildingGroups.get(building.id);
    if (oldGroup) {
      constructionAnimator.cancelAnimation(oldGroup);
      this.masterGroup.remove(oldGroup);
      this.disposeGroup(oldGroup);
    }

    const newGroup = this.buildMeshForInstance(building);
    newGroup.userData.floorCount = building.floorCount || 1;
    freezeStaticHierarchy(newGroup);
    this.masterGroup.add(newGroup);
    this.masterGroup.userData._cachedBoundingSphere = undefined;
    this.buildingGroups.set(building.id, newGroup);

    const chunkKey = BuildingManager.getChunkKey(building.position);
    this.markChunkDirty(chunkKey);

    if (this.selectedBuildingId === building.id) {
      this.refreshHighlight();
    }

    this.updateEntranceWalkway(building.id);
    this.updateArcadeCanopies();
    this.rebuildInteriorCollidersAndStairZones(building.id);
    this.notifyStatsChanged();
  }

  /**
   * Rebuilds fresh interior partition colliders, StairZone trigger bounds,
   * bounding spheres, and SpatialHash AABB entries whenever a building's footprint,
   * floor count, or sub-parts (main_tower / side_wing) are stretched/resized.
   */
  public rebuildInteriorCollidersAndStairZones(buildingId: string): {
    wallColliderCount: number;
    stairZones: StairZone[];
  } {
    const bld = this.buildings.get(buildingId);
    const group = this.buildingGroups.get(buildingId);
    if (!bld || !group) {
      return { wallColliderCount: 0, stairZones: [] };
    }

    group.updateMatrixWorld(true);
    if (group.userData) {
      delete group.userData._cachedBoundingSphere;
    }
    group.traverse((child) => {
      if (child.userData) {
        delete child.userData._cachedBoundingSphere;
      }
      const mesh = child as THREE.Mesh;
      if (mesh.isMesh && mesh.geometry) {
        if (!mesh.geometry.boundingBox) mesh.geometry.computeBoundingBox();
        if (!mesh.geometry.boundingSphere) mesh.geometry.computeBoundingSphere();
      }
    });
    delete this.masterGroup.userData._cachedBoundingSphere;

    const eff = PrefabMeshBuilder.getEffectiveSubParts(bld);
    const effBld: BuildingInstance = {
      ...bld,
      width: bld.subParts?.main_tower ? eff.main_tower.partWidth : bld.width,
      length: bld.subParts?.main_tower ? eff.main_tower.partDepth : bld.length,
      floorCount: bld.subParts?.main_tower ? eff.main_tower.partFloors : bld.floorCount,
      floorHeight: bld.floorHeight || 3.2
    };

    const plinthH = bld.plinthHeight ?? 0.35;
    const stairZones = InteriorMeshBuilder.computeStairZones(effBld, plinthH);
    group.userData.stairZones = stairZones;
    bld.userData = bld.userData || {};
    bld.userData.stairZones = stairZones;
    bld.stairZones = stairZones;

    // Collect local 2D interior partition colliders from regenerated interiorLayouts
    const wallColliders: Array<{ minX: number; maxX: number; minZ: number; maxZ: number; floorIndex: number }> = [];
    if (bld.interiorLayouts) {
      for (const layout of bld.interiorLayouts) {
        for (const wall of layout.walls || []) {
          const halfT = (wall.thickness || 0.15) * 0.5;
          wallColliders.push({
            minX: Math.min(wall.start.x, wall.end.x) - halfT,
            maxX: Math.max(wall.start.x, wall.end.x) + halfT,
            minZ: Math.min(wall.start.y, wall.end.y) - halfT,
            maxZ: Math.max(wall.start.y, wall.end.y) + halfT,
            floorIndex: layout.floorIndex
          });
        }
      }
    }
    bld.userData.interiorWallColliders = wallColliders;
    group.userData.interiorWallColliders = wallColliders;

    if (this.raycastManager) {
      this.raycastManager.updateSpatialObject(bld.id, this.computeAABB(bld), group);
    }

    if (this.onBuildingCollidersRebuilt) {
      this.onBuildingCollidersRebuilt(buildingId);
    }

    return { wallColliderCount: wallColliders.length, stairZones };
  }

  /**
   * B2: Dynamically attaches placed furniture directly into the building's DynamicFurnitureGroup
   * without rebuilding the whole building group or invalidating caches.
   */
  public attachFurniture(
    buildingId: string,
    furData: PlacedFurnitureData,
    options?: { skipAnimation?: boolean; animateDrop?: boolean }
  ): THREE.Group | null {
    const bld = this.buildings.get(buildingId);
    const grp = this.buildingGroups.get(buildingId);
    if (!bld || !grp) return null;

    bld.userData = bld.userData || {};
    bld.userData.placedFurniture = bld.userData.placedFurniture || [];
    const existingIdx = bld.userData.placedFurniture.findIndex((f: PlacedFurnitureData) => f.id === furData.id);
    if (existingIdx === -1) {
      bld.userData.placedFurniture.push(furData);
    } else {
      bld.userData.placedFurniture[existingIdx] = furData;
    }

    let dynamicGroup = (grp.getObjectByName('DynamicFurnitureGroup') || grp.userData.dynamicFurnitureGroup) as THREE.Group;
    if (!dynamicGroup) {
      dynamicGroup = new THREE.Group();
      dynamicGroup.name = 'DynamicFurnitureGroup';
      grp.add(dynamicGroup);
      grp.userData.dynamicFurnitureGroup = dynamicGroup;
    } else if (dynamicGroup.parent !== grp) {
      grp.add(dynamicGroup);
    }
    dynamicGroup.visible = true;
    dynamicGroup.frustumCulled = false;
    dynamicGroup.matrixAutoUpdate = true;
    dynamicGroup.userData.isDynamic = true;

    // Remove old mesh with same id if already present
    const existing = dynamicGroup.children.find((c) => c.userData?.furnitureId === furData.id);
    if (existing) {
      constructionAnimator.cancelAnimation(existing as THREE.Group);
      dynamicGroup.remove(existing);
    }

    const furMesh = FirstPersonFurnitureBuilder.buildFurniture(furData.type);
    const plinthHeight = bld.plinthHeight ?? 0.35;
    const baseFloorElevation = furData.position[1];
    const accurateY = furData.isGroupLocalY
      ? baseFloorElevation
      : baseFloorElevation + plinthHeight + 0.01;
    const targetLocalPos = new THREE.Vector3(furData.position[0], accurateY, furData.position[2]);
    furMesh.name = `PlacedFurniture_${furData.id}`;
    furMesh.position.copy(targetLocalPos);
    furMesh.rotation.set(0, furData.rotationY || 0, 0);
    furMesh.scale.set(1, 1, 1);
    furMesh.visible = true;
    furMesh.frustumCulled = false;
    furMesh.matrixAutoUpdate = true;
    furMesh.userData = {
      furnitureId: furData.id,
      type: furData.type,
      buildingId: bld.id,
      slot: furData.slot || 'floor',
      parentId: furData.parentId,
      floorIndex: Math.max(0, (furData.floorIndex || 1) - 1),
      isDynamic: true
    };
    furMesh.traverse((child) => {
      child.visible = true;
      child.frustumCulled = false;
      child.matrixAutoUpdate = true;
      if ((child as THREE.Mesh).isMesh) {
        const m = child as THREE.Mesh;
        m.castShadow = false;
        m.receiveShadow = true;
        if (Array.isArray(m.material)) {
          m.material.forEach((mat) => {
            if (!mat) return;
            mat.transparent = false;
            mat.opacity = 1.0;
            mat.depthWrite = true;
            mat.needsUpdate = true;
          });
        } else if (m.material) {
          m.material.transparent = false;
          m.material.opacity = 1.0;
          m.material.depthWrite = true;
          m.material.needsUpdate = true;
        }
        m.updateMatrix();
      }
      child.userData = {
        ...child.userData,
        furnitureId: furData.id,
        isFurniture: true,
        isDynamic: true,
        type: furData.type,
        buildingId: bld.id,
        isSharedGeometry: true,
        isSharedMaterial: child.userData?.isSharedMaterial ?? true,
        slot: furData.slot || 'floor',
        parentId: furData.parentId
      };
    });

    dynamicGroup.add(furMesh);
    grp.visible = true;
    grp.userData._cachedBoundingSphere = undefined;
    this.masterGroup.userData._cachedBoundingSphere = undefined;
    furMesh.updateMatrix();
    dynamicGroup.updateMatrix();
    grp.updateMatrix();
    grp.updateMatrixWorld(true);

    // Register interactive seats if applicable using exact Three.js local-to-world transform
    const furItem = FIRST_PERSON_FURNITURE_CATALOG.find((f) => f.id === furData.type);
    if (furItem?.isSeat) {
      const rot = bld.rotationY || 0;
      const seatWorldPos = new THREE.Vector3();
      grp.localToWorld(seatWorldPos.copy(targetLocalPos));

      InteriorInteractiveSystem.getInstance().registerSeat({
        id: `seat_${furData.id}`,
        type: (furData.type.includes('sofa') ? 'sofa' : 'chair') as any,
        buildingId: bld.id,
        label: furItem.name,
        worldPosition: seatWorldPos,
        facingAngle: (furData.rotationY || 0) + rot,
        floorIndex: furData.floorIndex || 1
      });
    }

    if (!options?.skipAnimation) {
      if (options?.animateDrop) {
        constructionAnimator.animateFurnitureDrop(furMesh, targetLocalPos, { duration: 0.35 });
      }
      springAnimator.triggerLocalFurnitureSpring(furMesh, false, 200);
    }
    return furMesh;
  }

  /**
   * B2: Dynamically detaches placed furniture from the building's DynamicFurnitureGroup
   */
  public detachFurniture(buildingId: string, furnitureId: string): boolean {
    const bld = this.buildings.get(buildingId);
    const grp = this.buildingGroups.get(buildingId);
    if (!bld || !grp) return false;

    if (bld.userData?.placedFurniture) {
      bld.userData.placedFurniture = bld.userData.placedFurniture.filter(
        (f: PlacedFurnitureData) => f.id !== furnitureId
      );
    }

    const dynamicGroup = grp.getObjectByName('DynamicFurnitureGroup') as THREE.Group;
    if (dynamicGroup) {
      const child = dynamicGroup.children.find((c) => c.userData?.furnitureId === furnitureId);
      if (child) {
        constructionAnimator.cancelAnimation(child as THREE.Group);
        dynamicGroup.remove(child);
      }
    }

    grp.userData._cachedBoundingSphere = undefined;
    this.masterGroup.userData._cachedBoundingSphere = undefined;
    grp.updateMatrix();
    grp.updateMatrixWorld(true);

    InteriorInteractiveSystem.getInstance().unregisterSeat(`seat_${furnitureId}`);
    return true;
  }

  private previewBackup: Map<string, Partial<BuildingInstance>> = new Map();

  public previewBuildingChanges(id: string, tempParams: Partial<BuildingInstance>): void {
    const building = this.buildings.get(id);
    if (!building) return;

    if (!this.previewBackup.has(id)) {
      this.previewBackup.set(id, {
        width: building.width,
        length: building.length,
        floorCount: building.floorCount,
        roofType: building.roofType,
        wallMaterial: building.wallMaterial
      });
    }

    Object.assign(building, tempParams);
    this.updateBuilding(building);
  }

  public revertBuildingPreview(id: string): void {
    const backup = this.previewBackup.get(id);
    if (!backup) return;

    const building = this.buildings.get(id);
    if (building) {
      Object.assign(building, backup);
      this.updateBuilding(building);
    }
    this.previewBackup.delete(id);
  }

  public resolveBuildingGroupFromHit(hit: THREE.Intersection | null | undefined): THREE.Group | null {
    if (!hit || !hit.object) return null;
    const obj = hit.object as any;
    if (obj.isBatchedMesh && typeof (hit as any).batchId === 'number') {
      const lookup = this.batchBuildingLookup.get(obj as THREE.BatchedMesh);
      const entry = lookup?.[(hit as any).batchId];
      if (entry?.bldId) {
        return this.buildingGroups.get(entry.bldId) ?? null;
      }
    }
    let curr: THREE.Object3D | null = hit.object;
    while (curr && curr.parent !== this.masterGroup) {
      curr = curr.parent;
    }
    return curr ? (curr as THREE.Group) : null;
  }

  public getBatchedDrawCallStats(): {
    batchedChunks: number;
    batchedMeshes: number;
    consolidatedSourceMeshes: number;
    batchedGlassMeshes: number;
    batchedAuxMeshes: number;
  } {
    let batchedMeshes = 0;
    let consolidatedSourceMeshes = this.staticAuxBatchedSources.length;
    for (const batches of this.batchedMeshChunks.values()) {
      batchedMeshes += batches.length;
    }
    for (const sources of this.batchedSourceMeshes.values()) {
      consolidatedSourceMeshes += sources.length;
    }
    return {
      batchedChunks: this.batchedMeshChunks.size,
      batchedMeshes,
      consolidatedSourceMeshes,
      batchedGlassMeshes: this.batchedGlassMeshCount,
      batchedAuxMeshes: this.staticAuxBatches.length,
    };
  }

  public restoreAuxStaticBatches(): void {
    for (const b of this.staticAuxBatches) {
      this.masterGroup.remove(b);
      b.dispose();
    }
    this.staticAuxBatches = [];
    for (const src of this.staticAuxBatchedSources) {
      src.visible = true;
      if (src.userData) {
        delete src.userData._batchedIntoAux;
      }
    }
    this.staticAuxBatchedSources = [];
  }

  private rebuildAuxStaticBatches(): number {
    this.restoreAuxStaticBatches();
    if (!this.chunkBatchingEnabled || this.isXRayModeActive) return 0;

    const auxRoots: THREE.Object3D[] = [];
    if (this.walkwaysGroup && this.walkwaysGroup.visible && this.walkwaysGroup.children.length > 0) {
      auxRoots.push(this.walkwaysGroup);
    }
    if (this.arcadeMasterGroup && this.arcadeMasterGroup.visible && this.arcadeMasterGroup.children.length > 0) {
      auxRoots.push(this.arcadeMasterGroup);
    }
    if (auxRoots.length === 0) return 0;

    interface AuxBucket {
      material: THREE.Material;
      castShadow: boolean;
      receiveShadow: boolean;
      isIndexed: boolean;
      items: Array<{ mesh: THREE.Mesh; vertCount: number; indexCount: number }>;
      totalVerts: number;
      totalIndices: number;
    }
    const buckets = new Map<string, AuxBucket>();

    for (const root of auxRoots) {
      root.updateMatrixWorld(true);
      root.traverse((child) => {
        const mesh = child as THREE.Mesh;
        if (
          !mesh.isMesh ||
          !mesh.visible ||
          (mesh as THREE.InstancedMesh).isInstancedMesh ||
          (mesh as any).isBatchedMesh ||
          Array.isArray(mesh.material) ||
          !mesh.material ||
          !mesh.geometry
        ) {
          return;
        }
        const posAttr = mesh.geometry.getAttribute('position');
        if (!posAttr || posAttr.count <= 0) return;
        const isIndexed = mesh.geometry.index !== null;
        const attrSig = Object.keys(mesh.geometry.attributes)
          .sort()
          .map((k) => {
            const a = mesh.geometry.getAttribute(k) as THREE.BufferAttribute;
            return `${k}:${a.itemSize}:${a.normalized ? 1 : 0}`;
          })
          .join(',');
        const key = `${mesh.material.uuid}|${mesh.castShadow ? 'C1' : 'C0'}|${mesh.receiveShadow ? 'R1' : 'R0'}|${isIndexed ? 'I' : 'N'}|${attrSig}`;
        let b = buckets.get(key);
        if (!b) {
          b = {
            material: mesh.material,
            castShadow: mesh.castShadow,
            receiveShadow: mesh.receiveShadow,
            isIndexed,
            items: [],
            totalVerts: 0,
            totalIndices: 0,
          };
          buckets.set(key, b);
        }
        const idxCount = isIndexed && mesh.geometry.index ? mesh.geometry.index.count : 0;
        b.items.push({ mesh, vertCount: posAttr.count, indexCount: idxCount });
        b.totalVerts += posAttr.count;
        b.totalIndices += idxCount;
      });
    }

    const candSet = new Set<THREE.Mesh>();
    for (const b of buckets.values()) {
      if (b.items.length >= 2) {
        for (const it of b.items) candSet.add(it.mesh);
      }
    }
    for (const b of buckets.values()) {
      if (b.items.length < 2) continue;
      for (let i = b.items.length - 1; i >= 0; i--) {
        const it = b.items[i];
        if (it.mesh.children.length === 0) continue;
        let hasUnbatchedChild = false;
        it.mesh.traverse((d) => {
          if (d === it.mesh || hasUnbatchedChild) return;
          if ((d as THREE.Mesh).isMesh && d.visible && !candSet.has(d as THREE.Mesh)) {
            hasUnbatchedChild = true;
          }
        });
        if (hasUnbatchedChild) {
          candSet.delete(it.mesh);
          b.totalVerts -= it.vertCount;
          b.totalIndices -= it.indexCount;
          b.items.splice(i, 1);
        }
      }
    }

    let created = 0;
    for (const b of buckets.values()) {
      if (b.items.length < 2 || b.totalVerts <= 0) continue;
      try {
        const batched = new THREE.BatchedMesh(
          b.items.length,
          b.totalVerts,
          b.isIndexed ? b.totalIndices : Math.max(b.totalVerts, 1),
          b.material
        );
        batched.name = `BatchedBuildingAux_${created}`;
        batched.castShadow = b.castShadow;
        batched.receiveShadow = b.receiveShadow;
        batched.frustumCulled = true;
        batched.matrixAutoUpdate = false;
        batched.updateMatrix();
        batched.userData.isAuxBatchedMesh = true;
        for (const it of b.items) {
          const bid = batched.addGeometry(it.mesh.geometry);
          batched.setMatrixAt(bid, it.mesh.matrixWorld);
          batched.setVisibleAt(bid, true);
          it.mesh.visible = false;
          it.mesh.userData._batchedIntoAux = true;
          this.staticAuxBatchedSources.push(it.mesh);
        }
        batched.computeBoundingBox();
        batched.computeBoundingSphere();
        this.masterGroup.add(batched);
        this.staticAuxBatches.push(batched);
        created++;
      } catch {
        for (const it of b.items) {
          it.mesh.visible = true;
          if (it.mesh.userData) delete it.mesh.userData._batchedIntoAux;
        }
      }
    }
    return created;
  }

  /**
   * Unbatches a closed door's BatchedMesh slots in O(1) the instant a player or NPC opens it,
   * restoring the live hinged DoorPivotGroup child meshes seamlessly.
   */
  public unbatchDoorForInteraction(doorId: string): boolean {
    const slots = this.batchedDoorSlots.get(doorId);
    if (!slots || slots.length === 0) return false;
    for (let i = 0; i < slots.length; i++) {
      const s = slots[i];
      try {
        s.batched.setVisibleAt(s.batchId, false);
      } catch {}
      s.sourceMesh.visible = true;
      if (s.sourceMesh.userData) {
        delete s.sourceMesh.userData._batchedIntoChunk;
      }
    }
    this.batchedDoorSlots.delete(doorId);
    return true;
  }

  public restoreChunkSourceMeshes(chunkKey: string): void {
    const oldBatches = this.batchedMeshChunks.get(chunkKey);
    if (oldBatches) {
      const oldBatchSet = new Set(oldBatches);
      for (const [dId, slots] of Array.from(this.batchedDoorSlots.entries())) {
        if (slots.some((s) => oldBatchSet.has(s.batched))) {
          this.batchedDoorSlots.delete(dId);
        }
      }
      for (const b of oldBatches) {
        this.masterGroup.remove(b);
        b.dispose();
      }
      this.batchedMeshChunks.delete(chunkKey);
    }
    const sources = this.batchedSourceMeshes.get(chunkKey);
    if (sources) {
      for (const m of sources) {
        m.visible = true;
        if (m.userData) {
          delete m.userData._batchedIntoChunk;
        }
      }
      this.batchedSourceMeshes.delete(chunkKey);
    }
    let glassCount = 0;
    for (const sList of this.batchedSourceMeshes.values()) {
      for (let i = 0; i < sList.length; i++) {
        if (sList[i].userData?.isWindowGlass) glassCount++;
      }
    }
    this.batchedGlassMeshCount = glassCount;
  }

  public setChunkBatchingEnabled(enabled: boolean): void {
    if (this.chunkBatchingEnabled === enabled) return;
    this.chunkBatchingEnabled = enabled;
    if (!enabled) {
      this.restoreAuxStaticBatches();
      for (const cKey of Array.from(this.batchedMeshChunks.keys())) {
        this.restoreChunkSourceMeshes(cKey);
        this.markChunkDirty(cKey);
      }
    } else if (!this.isXRayModeActive && this.batchDepth === 0) {
      this.evaluateChunkBatching();
    }
  }

  public flushDirtyChunkBatches(): { chunksBatched: number; batchesCreated: number; meshesConsolidated: number } {
    if (this.dirtyChunks.size === 0) {
      if (this.chunkBatchingEnabled && !this.isXRayModeActive && this.staticAuxBatches.length === 0) {
        this.rebuildAuxStaticBatches();
      }
      return { chunksBatched: 0, batchesCreated: 0, meshesConsolidated: 0 };
    }
    let chunksBatched = 0;
    let batchesCreated = 0;
    let meshesConsolidated = 0;
    for (const cKey of Array.from(this.dirtyChunks)) {
      const res = this.evaluateChunkBatching(cKey);
      chunksBatched += res.chunksBatched;
      batchesCreated += res.batchesCreated;
      meshesConsolidated += res.meshesConsolidated;
    }
    this.rebuildAuxStaticBatches();
    return { chunksBatched, batchesCreated, meshesConsolidated };
  }

  /**
   * Evaluates dynamic mega-batching for static 256x256m macro-chunks using THREE.BatchedMesh.
   * Consolidates BOTH opaque sub-meshes (ExteriorShell, DetailPropsGroup, LotGroundContextGroup, ContactAOSkirts)
   * AND static window glass panes (preserving day/night 2700K-3200K lighting & X-Ray unbatching cleanly!)
   * across layers sharing the exact same material, shadow casting, & attribute layout so total draw calls
   * stay ultra-low (< 700 in Malioboro 3D) while preserving raycast resolution & 2D per-floor/viewport culling.
   */
  public evaluateChunkBatching(targetChunkKey?: string): {
    chunksBatched: number;
    batchesCreated: number;
    meshesConsolidated: number;
  } {
    const chunksToEvaluate = targetChunkKey ? [targetChunkKey] : Array.from(this.chunkMap.keys());
    if (!this.chunkBatchingEnabled || this.isXRayModeActive) {
      this.restoreAuxStaticBatches();
      for (const cKey of chunksToEvaluate) {
        this.restoreChunkSourceMeshes(cKey);
      }
      return { chunksBatched: 0, batchesCreated: 0, meshesConsolidated: 0 };
    }

    const matLib = MaterialLibrary.getInstance();
    const isNightLitNow = matLib.getNightGlowFactor() > 0.01;
    const hourBucketNow = isNightLitNow ? Math.floor((((this.currentNightHour % 24) + 24) % 24)) : -1;
    this.batchedNightLitState = isNightLitNow;
    this.batchedNightHourBucket = hourBucketNow;

    let chunksBatched = 0;
    let totalBatchesCreated = 0;
    let totalMeshesConsolidated = 0;

    for (const cKey of chunksToEvaluate) {
      this.restoreChunkSourceMeshes(cKey);
      this.dirtyChunks.delete(cKey);

      const buildingIds = this.chunkMap.get(cKey);
      if (!buildingIds || buildingIds.size < 2) {
        continue;
      }

      const eligible: Array<{
        id: string;
        grp: THREE.Group;
        layers: Array<{ layerTag: 'exterior' | 'detail' | 'lot'; root: THREE.Object3D; castShadow: boolean }>;
      }> = [];
      for (const id of buildingIds) {
        if (id === this.selectedBuildingId) continue;
        const grp = this.buildingGroups.get(id);
        if (!grp || !grp.visible || grp.scale.y < 0.99 || constructionAnimator.isActivelyStepping(grp)) {
          continue;
        }
        const bld = this.buildings.get(id);
        if (isNightLitNow) {
          let glassMeshes: THREE.Mesh[] | undefined = grp.userData.windowGlassMeshes;
          if (!glassMeshes) {
            this.applyBuildingZoneVisibility(grp, 0, null, false, matLib.kacaDekat, matLib.kacaJauh);
            glassMeshes = grp.userData.windowGlassMeshes;
          }
          if (glassMeshes && glassMeshes.length > 0) {
            const occupancy = bld
              ? getZoneNightWindowOccupancy(
                  bld.category,
                  bld.presetKey,
                  bld.name,
                  bld.floorCount || 1,
                  this.currentNightHour
                )
              : undefined;
            this.applyWindowGlassMaterialSet(glassMeshes, String(id), matLib.kacaDekat, true, matLib, occupancy);
          }
        }

        const ext = grp.userData?.exteriorShell || grp.getObjectByName('ExteriorShell');
        const details = grp.userData?.detailPropsGroup || grp.getObjectByName('DetailPropsGroup');
        const lotContext = grp.userData?.lotGroundContext || grp.getObjectByName('LotGroundContextGroup');
        const doors = grp.userData?.interactiveDoorsGroup || grp.getObjectByName('InteractiveDoorsGroup');
        const layers: Array<{ layerTag: 'exterior' | 'detail' | 'lot'; root: THREE.Object3D; castShadow: boolean }> = [];
        if (ext && ext.visible) layers.push({ layerTag: 'exterior', root: ext, castShadow: true });
        if (details && details.visible) layers.push({ layerTag: 'detail', root: details, castShadow: false });
        if (lotContext && lotContext.visible) layers.push({ layerTag: 'lot', root: lotContext, castShadow: false });
        if (doors && doors.visible) layers.push({ layerTag: 'exterior', root: doors, castShadow: true });
        if (layers.length > 0) {
          eligible.push({ id, grp, layers });
        }
      }

      if (eligible.length < 2) {
        continue;
      }

      interface BatchBucket {
        castShadow: boolean;
        receiveShadow: boolean;
        isWindowGlass: boolean;
        material: THREE.Material;
        needUv: boolean;
        needColor: boolean;
        items: Array<{
          bldId: string;
          layerTag: 'exterior' | 'detail' | 'lot';
          isWindowGlass: boolean;
          doorId?: string;
          mesh: THREE.Mesh;
        }>;
      }
      const buckets = new Map<string, BatchBucket>();

      for (const { id, grp, layers } of eligible) {
        grp.updateMatrixWorld(true);
        for (const { layerTag, root, castShadow } of layers) {
          root.traverse((child: THREE.Object3D) => {
            if (
              !(child as THREE.Mesh).isMesh ||
              (child as THREE.InstancedMesh).isInstancedMesh ||
              (child as any).isBatchedMesh
            ) {
              return;
            }
            const mesh = child as THREE.Mesh;
            if (!mesh.visible || Array.isArray(mesh.material) || !mesh.material || !mesh.geometry) {
              return;
            }
            if (mesh.userData?.skipBatching || mesh.userData?.isGhost) {
              return;
            }

            // Allow CLOSED interactive doors into the static chunk batch (O(1) unbatch on interaction!)
            // while skipping actively open/swinging doors or other dynamic/animated meshes.
            let closedDoorId: string | undefined;
            if (mesh.userData?.isInteractiveDoor) {
              const doorId = String(mesh.userData.doorId || '');
              const pivot = mesh.parent;
              const isClosed =
                doorId.length > 0 &&
                !pivot?.userData?.isOpen &&
                Math.abs(Number(pivot?.userData?.currentAngle ?? 0)) < 0.005 &&
                Math.abs(Number(pivot?.userData?.targetAngle ?? 0)) < 0.005;
              if (!isClosed) return;
              closedDoorId = doorId;
            } else if (mesh.userData?.isAnimated || mesh.userData?.isDynamic) {
              return;
            }

            let p: THREE.Object3D | null = mesh.parent;
            while (p && p !== root) {
              if (!p.visible) return;
              if (p.name === 'InteractiveDoorsGroup') {
                p = p.parent;
                continue;
              }
              if (p.userData?.isInteractiveDoor) {
                if (!closedDoorId) {
                  const pDoorId = String(p.userData.doorId || '');
                  const pClosed =
                    pDoorId.length > 0 &&
                    !p.userData.isOpen &&
                    Math.abs(Number(p.userData.currentAngle ?? 0)) < 0.005 &&
                    Math.abs(Number(p.userData.targetAngle ?? 0)) < 0.005;
                  if (!pClosed) return;
                  closedDoorId = pDoorId;
                }
              } else if (p.userData?.isAnimated || p.userData?.isDynamic) {
                return;
              }
              p = p.parent;
            }

            const geom = mesh.geometry;
            const posAttr = geom.getAttribute('position');
            if (!posAttr || posAttr.count <= 0) return;

            const isGlass = Boolean(mesh.userData?.isWindowGlass);
            const isTransparentOrSkirt = Boolean(mesh.material.transparent || isGlass || mesh.userData?.isContactAOSkirt);
            const meshCastShadow = !isTransparentOrSkirt && castShadow && mesh.castShadow;
            // Consolidate identical opaque building materials into 1 batch per material across exterior/detail/lot layers
            const meshReceiveShadow = isTransparentOrSkirt ? (!isGlass && mesh.receiveShadow) : true;
            const bucketKey = isTransparentOrSkirt
              ? `T|${meshReceiveShadow ? 'R1' : 'R0'}|${isGlass ? 'G1' : 'G0'}|${mesh.material.uuid}`
              : `O|${mesh.material.uuid}`;

            let bucket = buckets.get(bucketKey);
            if (!bucket) {
              bucket = {
                castShadow: meshCastShadow,
                receiveShadow: meshReceiveShadow,
                isWindowGlass: isGlass,
                material: mesh.material,
                needUv: false,
                needColor: false,
                items: [],
              };
              buckets.set(bucketKey, bucket);
            } else if (meshCastShadow) {
              bucket.castShadow = true;
            }

            if (geom.getAttribute('uv')) bucket.needUv = true;
            if (geom.getAttribute('color')) bucket.needColor = true;
            bucket.items.push({
              bldId: id,
              layerTag,
              isWindowGlass: isGlass,
              doorId: closedDoorId,
              mesh,
            });
          });
        }
      }

      const chunkBatches: THREE.BatchedMesh[] = [];
      const chunkSources: THREE.Mesh[] = [];

      for (const bucket of buckets.values()) {
        if (bucket.items.length < 2) {
          continue;
        }
        const normGeos: THREE.BufferGeometry[] = [];
        const tempGeosToDispose: THREE.BufferGeometry[] = [];
        let totalVerts = 0;
        let totalIndices = 0;

        for (const item of bucket.items) {
          const ng = normalizeGeometryForBatch(item.mesh.geometry, {
            includeUv: bucket.needUv,
            includeColor: bucket.needColor,
          });
          normGeos.push(ng);
          if (ng !== item.mesh.geometry) {
            tempGeosToDispose.push(ng);
          }
          totalVerts += ng.getAttribute('position').count;
          totalIndices += ng.index ? ng.index.count : ng.getAttribute('position').count;
        }

        if (totalVerts <= 0) {
          for (const tg of tempGeosToDispose) tg.dispose();
          continue;
        }

        try {
          const batched = new THREE.BatchedMesh(
            bucket.items.length,
            totalVerts,
            Math.max(totalIndices, 1),
            bucket.material
          );
          batched.name = bucket.isWindowGlass
            ? `Batched_glass_Chunk_${cKey}`
            : `Batched_mega_Chunk_${cKey}`;
          batched.castShadow = bucket.castShadow;
          batched.receiveShadow = bucket.receiveShadow;
          batched.frustumCulled = true;
          batched.matrixAutoUpdate = false;
          batched.updateMatrix();

          const slotLookup: Array<{
            bldId: string;
            layerTag: 'exterior' | 'detail' | 'lot';
            isWindowGlass: boolean;
            doorId?: string;
          }> = [];
          for (let idx = 0; idx < bucket.items.length; idx++) {
            const item = bucket.items[idx];
            const batchId = batched.addGeometry(normGeos[idx]);
            batched.setMatrixAt(batchId, item.mesh.matrixWorld);
            batched.setVisibleAt(batchId, true);
            slotLookup[batchId] = {
              bldId: item.bldId,
              layerTag: item.layerTag,
              isWindowGlass: item.isWindowGlass,
              doorId: item.doorId,
            };
            if (item.doorId) {
              let dSlots = this.batchedDoorSlots.get(item.doorId);
              if (!dSlots) {
                dSlots = [];
                this.batchedDoorSlots.set(item.doorId, dSlots);
              }
              dSlots.push({ batched, batchId, sourceMesh: item.mesh });
            }
            item.mesh.visible = false;
            item.mesh.userData._batchedIntoChunk = cKey;
            chunkSources.push(item.mesh);
            totalMeshesConsolidated++;
            if (item.isWindowGlass) {
              this.batchedGlassMeshCount++;
            }
          }

          batched.computeBoundingBox();
          batched.computeBoundingSphere();
          batched.userData.chunkKey = cKey;
          batched.userData.isWindowGlassBatch = bucket.isWindowGlass;
          batched.userData.isChunkBatchedMesh = true;
          this.batchBuildingLookup.set(batched, slotLookup);
          this.masterGroup.add(batched);
          chunkBatches.push(batched);
          totalBatchesCreated++;
        } catch (err) {
          for (const item of bucket.items) {
            item.mesh.visible = true;
            if (item.mesh.userData) delete item.mesh.userData._batchedIntoChunk;
          }
          console.warn('[BuildingManager] Skipping incompatible chunk batch:', err);
        } finally {
          for (const tg of tempGeosToDispose) tg.dispose();
        }
      }

      if (chunkBatches.length > 0) {
        this.batchedMeshChunks.set(cKey, chunkBatches);
        this.batchedSourceMeshes.set(cKey, chunkSources);
        chunksBatched++;
      }
    }

    if (!targetChunkKey) {
      this.rebuildAuxStaticBatches();
    }

    this.masterGroup.userData._cachedBoundingSphere = undefined;
    return {
      chunksBatched,
      batchesCreated: totalBatchesCreated,
      meshesConsolidated: totalMeshesConsolidated,
    };
  }

  public selectBuilding(id: string | null, subPart: BuildingSubPartType | null = null): void {
    const prevSelected = this.selectedBuildingId;
    if (prevSelected && prevSelected !== id) {
      const prevBld = this.buildings.get(prevSelected);
      if (prevBld) {
        this.markChunkDirty(BuildingManager.getChunkKey(prevBld.position));
      }
    }
    this.selectedBuildingId = id;
    this.selectedSubPart = id ? (subPart || 'main_tower') : null;
    if (id) {
      const nextBld = this.buildings.get(id);
      if (nextBld) {
        this.restoreChunkSourceMeshes(BuildingManager.getChunkKey(nextBld.position));
      }
    } else if (this.batchDepth === 0 && this.dirtyChunks.size > 0) {
      this.flushDirtyChunkBatches();
    }
    this.refreshHighlight();
    if (this.onSelectionChanged) this.onSelectionChanged();
  }

  public getSubPartDimensions(
    buildingId: string,
    partType: BuildingSubPartType
  ): BuildingSubPartDimensions | null {
    const bld = this.buildings.get(buildingId);
    if (!bld) return null;
    const eff = PrefabMeshBuilder.getEffectiveSubParts(bld);
    return { ...eff[partType] };
  }

  public resizeBuildingSubPart(
    buildingId: string,
    partType: BuildingSubPartType,
    dims: Partial<BuildingSubPartDimensions>,
    triggerSpring: boolean = false
  ): BuildingSubPartDimensions | null {
    const bld = this.buildings.get(buildingId);
    if (!bld) return null;

    const eff = PrefabMeshBuilder.getEffectiveSubParts(bld);
    const current = eff[partType];
    const updated: BuildingSubPartDimensions = {
      partWidth: Math.max(2.5, Math.min(80, Number((dims.partWidth ?? current.partWidth).toFixed(2)))),
      partDepth: Math.max(2.5, Math.min(80, Number((dims.partDepth ?? current.partDepth).toFixed(2)))),
      partFloors: Math.max(1, Math.min(40, Math.round(dims.partFloors ?? current.partFloors)))
    };

    bld.subParts = {
      ...(bld.subParts || {}),
      [partType]: updated
    };

    if (partType === 'main_tower') {
      bld.width = updated.partWidth;
      bld.length = updated.partDepth;
      bld.floorCount = updated.partFloors;
    }

    // Force interior layout & stairwell collider regeneration on sub-part stretch
    bld.interiorLayouts = undefined;
    bld.stairZones = undefined;
    this.updateBuilding(bld);

    if (triggerSpring) {
      const grp = this.buildingGroups.get(buildingId);
      if (grp) {
        if (updated.partFloors > current.partFloors) {
          constructionAnimator.animateRealisticBuildingConstruction(grp, {
            floorCount: bld.floorCount || updated.partFloors,
            scene: this.scene,
          });
        } else {
          constructionAnimator.animateBuildingConstruction(grp);
        }
      }
    }

    return updated;
  }

  private refreshHighlight(): void {
    if (this.highlightMesh) {
      this.scene.remove(this.highlightMesh);
      this.highlightMesh.geometry.dispose();
      (this.highlightMesh.material as THREE.Material).dispose();
      this.highlightMesh = null;
    }
    if (this.subPartGlowMesh) {
      this.scene.remove(this.subPartGlowMesh);
      this.subPartGlowMesh.geometry.dispose();
      const glowMat = this.subPartGlowMesh.material as THREE.Material;
      if (glowMat && !glowMat.userData?.isSharedMaterial) {
        glowMat.dispose();
      }
      this.subPartGlowMesh = null;
    }

    if (!this.selectedBuildingId) return;

    const group = this.buildingGroups.get(this.selectedBuildingId);
    if (!group) return;

    group.updateMatrixWorld(true);
    let targetObj: THREE.Object3D = group;
    if (this.selectedSubPart) {
      const subGrp = group.getObjectByName(`SubPart_${this.selectedSubPart}`);
      if (subGrp && subGrp.children.length > 0) {
        targetObj = subGrp;
      }
    }

    // Crimson Pink (#FD6E8E / 0xfd6e8e) selection BoxHelper & subtle volume glow
    this.highlightMesh = new THREE.BoxHelper(targetObj, 0xfd6e8e);
    (this.highlightMesh.material as THREE.Material).transparent = true;
    (this.highlightMesh.material as THREE.Material).opacity = 0.95;
    (this.highlightMesh.material as THREE.Material).depthTest = false;
    this.scene.add(this.highlightMesh);

    const bbox = new THREE.Box3().setFromObject(targetObj);
    if (!bbox.isEmpty()) {
      const size = new THREE.Vector3();
      const center = new THREE.Vector3();
      bbox.getSize(size);
      bbox.getCenter(center);

      const glowGeo = new THREE.BoxGeometry(
        Math.max(0.5, size.x + 0.18),
        Math.max(0.5, size.y + 0.18),
        Math.max(0.5, size.z + 0.18)
      );
      const glowMat = MaterialLibrary.getInstance().getPooledBasicMaterial('subpart_crimson_glow', () =>
        new THREE.MeshBasicMaterial({
          color: 0xfd6e8e,
          transparent: true,
          opacity: 0.16,
          depthWrite: false,
          depthTest: true
        })
      );
      this.subPartGlowMesh = new THREE.Mesh(glowGeo, glowMat);
      this.subPartGlowMesh.name = 'SelectedSubPartCrimsonGlow';
      this.subPartGlowMesh.position.copy(center);
      this.subPartGlowMesh.renderOrder = 995;
      this.scene.add(this.subPartGlowMesh);
    }
  }

  public getSelectedBuilding(): BuildingInstance | null {
    if (!this.selectedBuildingId) return null;
    return this.buildings.get(this.selectedBuildingId) || null;
  }

  public getBuilding(id: string): BuildingInstance | undefined {
    return this.buildings.get(id);
  }

  public getBuildingGroup(id: string): THREE.Group | undefined {
    return this.buildingGroups.get(id);
  }

  public getBuildingAtPosition(x: number, z: number): BuildingInstance | null {
    for (const bld of this.buildings.values()) {
      const hw = (bld.width || 10) / 2 + 0.6;
      const hl = (bld.length || 10) / 2 + 0.6;
      const maxRadius = Math.max(hw, hl) * 1.5;
      if (Math.abs(x - bld.position.x) > maxRadius || Math.abs(z - bld.position.z) > maxRadius) {
        continue;
      }
      const poly = BuildingManager.getBuildingWorldFootprint(bld);
      if (PolygonMath.isPointInPolygon({ x, y: z }, poly)) {
        return bld;
      }
    }
    return null;
  }

  public static getBuildingGroundArea(building: BuildingInstance): number {
    if (building.footprintPolygon && building.footprintPolygon.length >= 3) {
      return PolygonMath.calculateShoelaceArea(building.footprintPolygon);
    }
    if (building.floors && building.floors.length > 0 && building.floors[0].footprint.length >= 3) {
      return PolygonMath.calculateShoelaceArea(building.floors[0].footprint);
    }
    if (building.massingShape && building.massingShape !== 'box') {
      return calculateBuildingAreas(building.width, building.length, building.floorCount, building.massingShape).kdb;
    }
    return building.width * building.length;
  }

  public static getBuildingTotalFloorArea(building: BuildingInstance): number {
    if (building.floors && building.floors.length > 0) {
      let sum = 0;
      for (const fl of building.floors) {
        sum += PolygonMath.calculateShoelaceArea(fl.footprint);
      }
      return sum;
    }
    if (building.massingShape && building.massingShape !== 'box') {
      return calculateBuildingAreas(building.width, building.length, building.floorCount, building.massingShape).klb;
    }
    return BuildingManager.getBuildingGroundArea(building) * Math.max(1, building.floorCount);
  }

  public static getBuildingWorldFootprint(building: BuildingInstance): Vec2D[] {
    const cos = Math.cos(building.rotationY);
    const sin = Math.sin(building.rotationY);

    let localVertices: { x: number; y: number }[];
    if (building.footprintPolygon && building.footprintPolygon.length >= 3) {
      localVertices = building.footprintPolygon;
    } else if (building.floors && building.floors.length > 0 && building.floors[0].footprint.length >= 3) {
      localVertices = building.floors[0].footprint;
    } else {
      const hw = building.width / 2;
      const hl = building.length / 2;
      localVertices = [
        { x: -hw, y: -hl },
        { x: hw, y: -hl },
        { x: hw, y: hl },
        { x: -hw, y: hl },
      ];
    }

    return localVertices.map((v) => ({
      x: building.position.x + (v.x * cos - v.y * sin),
      y: building.position.z + (v.x * sin + v.y * cos),
    }));
  }

  /**
   * Calculates the shortest distance in meters from camera (x, z) to the nearest edge
   * of the building's 2D footprint polygon.
   * Returns 0 if camera (x, z) is inside the building's footprint polygon.
   */
  public static getDistanceToBuildingFootprint(
    building: BuildingInstance,
    cameraPos: THREE.Vector3
  ): number {
    const footprint = BuildingManager.getBuildingWorldFootprint(building);
    if (!footprint || footprint.length < 3) {
      const halfDiag = Math.hypot(building.width, building.length) * 0.5;
      const centerDist = Math.hypot(cameraPos.x - building.position.x, cameraPos.z - building.position.z);
      return Math.max(0, centerDist - halfDiag);
    }

    const camPt: Vec2D = { x: cameraPos.x, y: cameraPos.z };
    if (PolygonMath.isPointInPolygon(camPt, footprint)) {
      return 0;
    }

    let minDist = Infinity;
    const n = footprint.length;
    for (let i = 0; i < n; i++) {
      const p1 = footprint[i];
      const p2 = footprint[(i + 1) % n];
      const d = PolygonMath.distancePointToSegment(camPt, p1, p2);
      if (d < minDist) {
        minDist = d;
      }
    }

    return minDist;
  }

  private notifyStatsChanged(): void {
    let totalFootprintM2 = 0;
    for (const b of this.buildings.values()) {
      totalFootprintM2 += BuildingManager.getBuildingGroundArea(b);
    }

    if (this.onStatsChanged) {
      this.onStatsChanged(this.buildings.size, totalFootprintM2);
    }
  }

  private disposeGroup(group: THREE.Group): void {
    group.traverse((child) => {
      if ((child as THREE.Mesh).isMesh) {
        const mesh = child as THREE.Mesh;
        if (!mesh.userData?.isSharedGeometry) {
          mesh.geometry?.dispose();
        }
        if (mesh.material && !mesh.userData?.isSharedMaterial) {
          if (Array.isArray(mesh.material)) {
            mesh.material.forEach((m) => {
              if (m && !m.userData?.isSharedMaterial) m.dispose();
            });
          } else if (mesh.material && !mesh.material.userData?.isSharedMaterial) {
            mesh.material.dispose();
          }
        }
      }
    });
  }

  public rebuildAll(): void {
    this.restoreXRayMaterials();
    PrefabMeshBuilder.clearCache();
    for (const group of this.buildingGroups.values()) {
      constructionAnimator.cancelAnimation(group);
      this.masterGroup.remove(group);
      this.disposeGroup(group);
    }
    this.buildingGroups.clear();
    this.chunkMap.clear();
    this.dirtyChunks.clear();

    if (this.raycastManager) {
      this.raycastManager.clearSpatialGrid();
    }
    this.masterGroup.userData._cachedBoundingSphere = undefined;

    for (const building of this.buildings.values()) {
      const group = this.buildMeshForInstance(building);
      freezeStaticHierarchy(group);
      this.masterGroup.add(group);
      this.buildingGroups.set(building.id, group);

      if (this.raycastManager) {
        this.raycastManager.registerSpatialObject(building.id, this.computeAABB(building), group);
      }

      const chunkKey = BuildingManager.getChunkKey(building.position);
      let chunkSet = this.chunkMap.get(chunkKey);
      if (!chunkSet) {
        chunkSet = new Set();
        this.chunkMap.set(chunkKey, chunkSet);
      }
      chunkSet.add(building.id);
    }

    this.updateAllEntranceWalkways();
    this.updateArcadeCanopies();
    this.refreshHighlight();
    this.notifyStatsChanged();
  }

  public getWalkwayAreaInLot(lot: { containedBuildingIds?: string[] }): number {
    let totalWalkwayArea = 0;
    if (lot.containedBuildingIds) {
      for (const bldId of lot.containedBuildingIds) {
        const bld = this.buildings.get(bldId);
        if (bld?.userData?.walkwayArea) {
          totalWalkwayArea += bld.userData.walkwayArea;
        }
      }
    }
    return totalWalkwayArea;
  }

  public updateEntranceWalkway(buildingId: string): THREE.Mesh | null {
    if (this.staticAuxBatches.length > 0) {
      this.restoreAuxStaticBatches();
    }
    if (!this.walkwaysGroup) {
      this.walkwaysGroup = new THREE.Group();
      this.walkwaysGroup.name = 'WalkwaysMasterGroup';
      this.masterGroup.add(this.walkwaysGroup);
    } else if (!this.walkwaysGroup.parent) {
      this.masterGroup.add(this.walkwaysGroup);
    }

    // Remove existing walkway for this building
    const existing = this.walkwaysGroup.getObjectByName(`Walkway_${buildingId}`) as THREE.Mesh | undefined;
    if (existing) {
      this.walkwaysGroup.remove(existing);
      if (existing.geometry) existing.geometry.dispose();
    }

    const building = this.buildings.get(buildingId);
    if (!building) return null;
    if (!this.roadManager) return null;

    if (!building.userData) building.userData = {};
    delete building.userData.walkwayArea;
    delete building.userData.walkwayPath;
    delete building.userData.walkwayObstacle;

    // Door world position (front is +Z in local coordinates: (0, 0, length * 0.5))
    const halfL = (building.length || 10) * 0.5;
    const rot = building.rotationY || 0;
    const doorWorldX = building.position.x + Math.sin(rot) * halfL;
    const doorWorldZ = building.position.z + Math.cos(rot) * halfL;
    const doorWorldY = building.position.y || 0;

    const sample = typeof this.roadManager.getNearestRoadSample === 'function'
      ? this.roadManager.getNearestRoadSample(new THREE.Vector2(doorWorldX, doorWorldZ))
      : null;

    if (!sample) return null;

    // Outer edge of the sidewalk
    const swX = sample.closestPoint.x + sample.normal.x * sample.corridorHalfWidth;
    const swZ = sample.closestPoint.y + sample.normal.y * sample.corridorHalfWidth;

    const dist = Math.hypot(swX - doorWorldX, swZ - doorWorldZ);

    // Prompt rule: "Bangunan dalam jarak 1 m sampai 18 m dari jalan raya"
    if (dist < 1.0 || dist > 18.0) {
      return null;
    }

    // "Jika terhalang bangunan atau kavling lain, lewati dan beri catatan"
    const segStartX = doorWorldX;
    const segStartZ = doorWorldZ;
    const segEndX = swX;
    const segEndZ = swZ;

    for (const [otherId, other] of this.buildings.entries()) {
      if (otherId === buildingId) continue;
      const otherHalfW = (other.width || 10) * 0.5;
      const otherHalfL = (other.length || 10) * 0.5;
      const otherRad = Math.hypot(otherHalfW, otherHalfL);

      // Distance from other center to segment
      const dx = segEndX - segStartX;
      const dz = segEndZ - segStartZ;
      const segLenSq = dx * dx + dz * dz;
      let u = segLenSq > 1e-6 ? ((other.position.x - segStartX) * dx + (other.position.z - segStartZ) * dz) / segLenSq : 0;
      u = Math.max(0, Math.min(1, u));
      const projX = segStartX + u * dx;
      const projZ = segStartZ + u * dz;
      const dToSeg = Math.hypot(other.position.x - projX, other.position.z - projZ);

      if (dToSeg < otherRad * 0.85) {
        building.userData.walkwayObstacle = `Terhalang bangunan ${other.name || other.id}`;
        return null;
      }
    }

    // Build 1.2m stone paving path pitched along slope
    const walkwayWidth = 1.2;
    const thickness = 0.04;
    const swY = this.terrain
      ? (typeof (this.terrain as any).getDesignSurfaceHeightAt === 'function'
          ? (this.terrain as any).getDesignSurfaceHeightAt(swX, swZ)
          : this.terrain.getHeightAt(swX, swZ))
      : doorWorldY;
    const dy = swY - doorWorldY;
    const slopeLen = Math.hypot(dist, dy);
    const geom = new THREE.BoxGeometry(walkwayWidth, thickness, slopeLen);
    const mat = MaterialLibrary.getInstance().getMaterial('paving') ||
      MaterialLibrary.getInstance().getPooledStandardMaterial('walkway_fallback', () =>
        new THREE.MeshStandardMaterial({ color: 0x94a3b8, roughness: 0.85 })
      );

    const mesh = new THREE.Mesh(geom, mat);
    mesh.name = `Walkway_${buildingId}`;
    mesh.castShadow = false;
    mesh.receiveShadow = true;

    // Midpoint between door and sidewalk
    const midX = (doorWorldX + swX) * 0.5;
    const midZ = (doorWorldZ + swZ) * 0.5;
    const midY = (doorWorldY + swY) * 0.5;
    mesh.position.set(midX, midY + thickness * 0.5 + 0.005, midZ);

    // Orientation along vector from door to sidewalk (pitched along slope)
    const angle = Math.atan2(swX - doorWorldX, swZ - doorWorldZ);
    mesh.rotation.order = 'YXZ';
    mesh.rotation.y = angle;
    mesh.rotation.x = -Math.atan2(dy, Math.max(0.01, dist));

    if (Math.abs(dy) > 0.15) {
      const skirtDepth = Math.abs(dy) + 1.2;
      const skirtGeom = new THREE.BoxGeometry(walkwayWidth + 0.12, skirtDepth, Math.max(0.4, slopeLen * 0.96));
      const skirtMat = MaterialLibrary.getInstance().getMaterial('concrete', { color: '#64748b' });
      const skirtMesh = new THREE.Mesh(skirtGeom, skirtMat);
      skirtMesh.name = `WalkwaySkirt_${buildingId}`;
      skirtMesh.position.set(0, -skirtDepth * 0.5 - thickness * 0.5, 0);
      skirtMesh.castShadow = true;
      skirtMesh.receiveShadow = true;
      mesh.add(skirtMesh);
    }

    mesh.userData = {
      type: 'walkway',
      buildingId,
      areaM2: dist * walkwayWidth,
      dist,
    };

    this.walkwaysGroup.add(mesh);

    building.userData.walkwayArea = dist * walkwayWidth;
    building.userData.walkwayPath = {
      start: { x: doorWorldX, z: doorWorldZ },
      end: { x: swX, z: swZ },
      width: walkwayWidth,
      dist,
    };

    // If within a lot, open gate in lot boundary and re-evaluate
    if (this.lotManager) {
      const lot = typeof this.lotManager.getLotForBuilding === 'function'
        ? this.lotManager.getLotForBuilding(buildingId)
        : null;
      if (lot) {
        if (!lot.userData) lot.userData = {};
        lot.userData.gateOpening = { x: swX, z: swZ, width: 1.4 };
        if (typeof this.lotManager.rebuildLotMesh === 'function') {
          this.lotManager.rebuildLotMesh(lot);
        }
        if (typeof this.lotManager.evaluateBuildingCode === 'function') {
          this.lotManager.evaluateBuildingCode(lot);
        }
      }
    }

    return mesh;
  }

  public updateAllEntranceWalkways(): void {
    for (const bldId of this.buildings.keys()) {
      this.updateEntranceWalkway(bldId);
    }
  }

  public updateArcadeCanopies(): void {
    if (this.staticAuxBatches.length > 0) {
      this.restoreAuxStaticBatches();
    }
    if (!this.arcadeMasterGroup) {
      this.arcadeMasterGroup = new THREE.Group();
      this.arcadeMasterGroup.name = 'ArcadeCanopiesMasterGroup';
      this.masterGroup.add(this.arcadeMasterGroup);
    } else if (!this.arcadeMasterGroup.parent) {
      this.masterGroup.add(this.arcadeMasterGroup);
    }

    // Clean old arcade meshes
    while (this.arcadeMasterGroup.children.length > 0) {
      const child = this.arcadeMasterGroup.children[0] as THREE.Group;
      this.arcadeMasterGroup.remove(child);
      child.traverse((c) => {
        if ((c as THREE.Mesh).isMesh) {
          (c as THREE.Mesh).geometry?.dispose();
        }
      });
    }

    const bldArray = Array.from(this.buildings.values());
    const processedPairs = new Set<string>();

    for (let i = 0; i < bldArray.length; i++) {
      const bldA = bldArray[i];
      const isRukoA =
        bldA.category === 'commercial' ||
        (bldA.presetKey && bldA.presetKey.includes('ruko')) ||
        Boolean(bldA.hasFrontArcade);

      if (!isRukoA) continue;

      for (let j = i + 1; j < bldArray.length; j++) {
        const bldB = bldArray[j];
        const isRukoB =
          bldB.category === 'commercial' ||
          (bldB.presetKey && bldB.presetKey.includes('ruko')) ||
          Boolean(bldB.hasFrontArcade);

        if (!isRukoB) continue;

        // Check if orientations are reasonably parallel
        const rotA = bldA.rotationY || 0;
        const rotB = bldB.rotationY || 0;
        if (Math.abs(Math.sin(rotA - rotB)) > 0.35) continue;

        const wA = bldA.width || 6;
        const wB = bldB.width || 6;
        const lA = bldA.length || 10;
        const lB = bldB.length || 10;

        // Transform B into A's local space
        const dx = bldB.position.x - bldA.position.x;
        const dz = bldB.position.z - bldA.position.z;
        const localX = Math.cos(-rotA) * dx - Math.sin(-rotA) * dz;
        const localZ = Math.sin(-rotA) * dx + Math.cos(-rotA) * dz;

        // Check if side-by-side (fronts roughly aligned)
        if (Math.abs(localZ) > Math.min(lA, lB) * 0.4) continue;

        // Distance between side edges
        const sideGap = Math.abs(localX) - (wA * 0.5 + wB * 0.5);

        // Prompt requirement: "Dua ruko berdampingan kurang dari 1,5 m"
        if (sideGap < -0.2 || sideGap > 1.5) continue;

        const pairKey = [bldA.id, bldB.id].sort().join('_');
        if (processedPairs.has(pairKey)) continue;
        processedPairs.add(pairKey);

        // Lot boundary crossing check:
        // "tidak boleh melewati batas kavling tanpa peringatan"
        if (this.lotManager && typeof this.lotManager.getLotForBuilding === 'function') {
          const lotA = this.lotManager.getLotForBuilding(bldA.id);
          const lotB = this.lotManager.getLotForBuilding(bldB.id);
          if (lotA && lotB && lotA.id !== lotB.id) {
            const warnMsg = 'Arkade ruko melintasi batas kavling antar-pemilik';
            if (!bldA.userData) bldA.userData = {};
            if (!bldB.userData) bldB.userData = {};
            bldA.userData.arcadeWarning = warnMsg;
            bldB.userData.arcadeWarning = warnMsg;
          } else {
            if (bldA.userData?.arcadeWarning) delete bldA.userData.arcadeWarning;
            if (bldB.userData?.arcadeWarning) delete bldB.userData.arcadeWarning;
          }
        }

        // Create unified arcade canopy connecting the two rukos with joint column
        const bridgeGroup = new THREE.Group();
        bridgeGroup.name = `ArcadeBridge_${bldA.id}_${bldB.id}`;

        const gapWidth = Math.max(0.2, sideGap + 0.1);
        const canopyDepth = 2.0;
        const canopyThick = 0.15;
        const flH = Math.min(bldA.floorHeight || 3.5, bldB.floorHeight || 3.5);

        const canopyMat = MaterialLibrary.getInstance().getMaterial('concrete') ||
          MaterialLibrary.getInstance().getPooledStandardMaterial('arcade_canopy_fallback', () =>
            new THREE.MeshStandardMaterial({ color: 0xe2e8f0, roughness: 0.8 })
          );
        const columnMat = MaterialLibrary.getInstance().getMaterial('concrete_board') ||
          MaterialLibrary.getInstance().getPooledStandardMaterial('arcade_column_fallback', () =>
            new THREE.MeshStandardMaterial({ color: 0x94a3b8, roughness: 0.7 })
          );

        // 1. Canopy Slab bridging across the gap
        const slabGeom = new THREE.BoxGeometry(gapWidth, canopyThick, canopyDepth);
        const slabMesh = new THREE.Mesh(slabGeom, canopyMat);
        slabMesh.name = 'ArcadeCanopySlab';
        slabMesh.castShadow = true;
        slabMesh.receiveShadow = true;

        const gapCenterX = Math.sign(localX) * (wA * 0.5 + sideGap * 0.5);
        const canopyLocalZ = lA * 0.5 + canopyDepth * 0.5;
        slabMesh.position.set(gapCenterX, flH + canopyThick * 0.5, canopyLocalZ);
        bridgeGroup.add(slabMesh);

        // 2. Joint Column at the front junction
        const colSize = 0.3;
        const colGeom = new THREE.BoxGeometry(colSize, flH, colSize);
        const colMesh = new THREE.Mesh(colGeom, columnMat);
        colMesh.name = 'ArcadeJointColumn';
        colMesh.castShadow = true;
        colMesh.receiveShadow = true;

        const colLocalZ = lA * 0.5 + canopyDepth - colSize * 0.5;
        colMesh.position.set(gapCenterX, flH * 0.5, colLocalZ);
        bridgeGroup.add(colMesh);

        // Orient bridge in A's frame and place at A's world position
        bridgeGroup.position.copy(bldA.position);
        bridgeGroup.rotation.y = rotA;

        bridgeGroup.userData = {
          type: 'arcade_canopy_bridge',
          buildingAId: bldA.id,
          buildingBId: bldB.id,
          sideGap,
        };

        freezeStaticHierarchy(bridgeGroup);
        this.arcadeMasterGroup.add(bridgeGroup);
        this.masterGroup.userData._cachedBoundingSphere = undefined;
      }
    }
  }

  public clearAll(): void {
    this.restoreAuxStaticBatches();
    if (this.walkwaysGroup) {
      while (this.walkwaysGroup.children.length > 0) {
        const child = this.walkwaysGroup.children[0] as THREE.Mesh;
        this.walkwaysGroup.remove(child);
        if (child.geometry) child.geometry.dispose();
      }
      if (this.walkwaysGroup.parent === this.masterGroup) {
        this.masterGroup.remove(this.walkwaysGroup);
      }
    }
    if (this.arcadeMasterGroup) {
      while (this.arcadeMasterGroup.children.length > 0) {
        const child = this.arcadeMasterGroup.children[0] as THREE.Group;
        this.arcadeMasterGroup.remove(child);
        child.traverse((c) => {
          if ((c as THREE.Mesh).isMesh) (c as THREE.Mesh).geometry?.dispose();
        });
      }
      if (this.arcadeMasterGroup.parent === this.masterGroup) {
        this.masterGroup.remove(this.arcadeMasterGroup);
      }
    }
    if (this.highlightMesh) {
      this.scene.remove(this.highlightMesh);
      this.highlightMesh.geometry.dispose();
      (this.highlightMesh.material as THREE.Material).dispose();
      this.highlightMesh = null;
    }
    this.selectedBuildingId = null;

    for (const group of this.buildingGroups.values()) {
      constructionAnimator.cancelAnimation(group);
      this.masterGroup.remove(group);
      this.disposeGroup(group);
    }
    for (const batches of this.batchedMeshChunks.values()) {
      for (const b of batches) {
        this.masterGroup.remove(b);
        b.dispose();
      }
    }
    if (this.raycastManager) {
      this.raycastManager.clearSpatialGrid();
    }
    this.masterGroup.userData._cachedBoundingSphere = undefined;
    this.batchedMeshChunks.clear();
    this.batchedSourceMeshes.clear();
    this.buildings.clear();
    this.buildingGroups.clear();
    this.chunkMap.clear();
    this.dirtyChunks.clear();
    PrefabMeshBuilder.clearCache();
    this.notifyStatsChanged();
    if (this.onSelectionChanged) this.onSelectionChanged();
  }

  /**
   * Computes LOD zone with dual hysteresis to prevent flickering / thrashing:
   * - Zone 0 (near): enter < 24m, exit > 27m
   * - Zone 1 (mid): 27m to 65m (exit to Z2 > 68m, return to Z0 < 24m)
   * - Zone 2 (far): > 65m (return to Z1 < 62m, return to Z0 < 24m)
   */
  public computeLODZoneWithHysteresis(currentZone: 0 | 1 | 2, dist: number): 0 | 1 | 2 {
    if (currentZone === 0) {
      if (dist > 27.0) {
        return dist > 68.0 ? 2 : 1;
      }
      return 0;
    } else if (currentZone === 1) {
      if (dist < 24.0) return 0;
      if (dist > 68.0) return 2;
      return 1;
    } else { // currentZone === 2
      if (dist < 24.0) return 0;
      if (dist < 62.0) return 1;
      return 2;
    }
  }

  private static isOpenWallBuilding(bld: BuildingInstance | undefined, grp: THREE.Group): boolean {
    if (grp.userData?.isOpenWallStructure || grp.userData?.isOpenWall) return true;
    if (!bld) return false;
    const pk = (bld.presetKey || '').toLowerCase();
    const name = (bld.name || '').toLowerCase();
    return (
      pk === 'joglo' ||
      pk === 'pendopo_open' ||
      pk === 'community_hall' ||
      pk === 'gazebo' ||
      pk.includes('pendopo') ||
      pk.includes('gazebo') ||
      name.includes('pendopo') ||
      Boolean(bld.userData?.isOpenWallStructure) ||
      Boolean(bld.userData?.isOpenWall)
    );
  }

  public static readonly FP_INTERIOR_CULL_RADIUS_M = 55.0;
  public static readonly FP_FRUSTUM_UNCULLED_RADIUS_M = 20.0;

  private applyBuildingFrustumCulling(grp: THREE.Group, frustumCulled: boolean): void {
    if (grp.userData._lastFrustumCulled === frustumCulled && grp.frustumCulled === frustumCulled) {
      return;
    }
    grp.frustumCulled = frustumCulled;
    grp.userData._lastFrustumCulled = frustumCulled;
    grp.traverse((child: THREE.Object3D) => {
      if (child === grp) return;
      if (child.userData?.isConstructionEffect) return;
      child.frustumCulled = frustumCulled;
    });
  }

  /**
   * Applies layer visibility and shared glass material references per building zone.
   * G6 invariant: Visibility only alters rendering, never deletes data or changes collision.
   *
   * Arscity v5.0 Smart Hybrid Culling (First-Person):
   * - Exterior shell, roofs, facades, and lot context stay 100% visible up to far = 4500m.
   * - InteriorDetails & DynamicFurnitureGroup are visible ONLY if dist < 55m, indoor host, or X-Ray active.
   * - frustumCulled = false ONLY for buildings < 20m (or indoor host); frustumCulled = true for >= 20m.
   */
  public applyBuildingZoneVisibility(
    grp: THREE.Group,
    zone: 0 | 1 | 2,
    currentIndoorBuildingId: string | null = null,
    isIndoorHost: boolean = false,
    kacaDekat?: THREE.Material,
    kacaJauh?: THREE.Material,
    footprintDistance: number = zone === 0 ? 0 : zone === 1 ? 35 : 80,
    isFirstPerson: boolean = false,
    isXRayActive: boolean = false
  ): void {
    const isSelected = grp.userData?.buildingId === this.selectedBuildingId;
    const forceFullDetail = isSelected || isIndoorHost || isFirstPerson;
    const bld = grp.userData?.buildingId ? this.buildings.get(grp.userData.buildingId) : undefined;
    const isOpenWall = BuildingManager.isOpenWallBuilding(bld, grp);
    const effectiveXRay = isXRayActive || this.isXRayModeActive;

    if (isFirstPerson) {
      grp.visible = true;
      grp.userData.fpOuterVisible = true;
    }

    // 1. LOD2 Massing Check (> 250m, never active in First-Person Mode)
    const lod2Massing = grp.userData?.lod2MassingGroup || grp.getObjectByName('LOD2MassingGroup');
    const isLOD2Far = !forceFullDetail && zone === 2;

    if (lod2Massing) {
      lod2Massing.visible = isLOD2Far;
    }

    // Exterior shell visible in Zone 0, 1, First-Person (100% up to 4500m), or if LOD2 massing is not active
    const ext = grp.userData?.exteriorShell || grp.getObjectByName('ExteriorShell');
    if (ext) {
      ext.visible = isFirstPerson || !isLOD2Far || !lod2Massing;
    }

    const isAnimatingNow = constructionAnimator.isActivelyStepping(grp);

    // Detail props (window frames, balcony railings, equipment): visible in Zone 0, 1, and 100% in First-Person
    const details = grp.userData?.detailPropsGroup || grp.getObjectByName('DetailPropsGroup');
    if (details && !isAnimatingNow) {
      details.visible = forceFullDetail || zone === 0 || zone === 1;
    }

    // Lot Ground Context: 100% visible in First-Person and Zone 0/1
    const lotContext = grp.userData?.lotGroundContext || grp.getObjectByName('LotGroundContextGroup');
    if (lotContext && !isAnimatingNow) {
      lotContext.visible = forceFullDetail || zone !== 2;
      const lotDetails = lotContext.userData?.detailPropsGroup || lotContext.getObjectByName('LotDetailProps');
      if (lotDetails) {
        lotDetails.visible = forceFullDetail || zone === 0;
      }
    }

    // Smart Hybrid Culling for InteriorDetails & DynamicFurnitureGroup in First-Person:
    // visible ONLY if distance < 55m, player is inside this building, or X-Ray mode is active.
    const showInterior = isFirstPerson
      ? isIndoorHost || effectiveXRay || footprintDistance < BuildingManager.FP_INTERIOR_CULL_RADIUS_M
      : forceFullDetail || (currentIndoorBuildingId !== null ? isIndoorHost : zone === 0 || isOpenWall);

    const interiorGroup = grp.userData?.interiorDetails || grp.getObjectByName('InteriorDetails');
    if (interiorGroup) {
      interiorGroup.visible = showInterior;
    }

    const showPlacedFurniture = isFirstPerson
      ? isIndoorHost || effectiveXRay || footprintDistance < BuildingManager.FP_INTERIOR_CULL_RADIUS_M
      : forceFullDetail || (currentIndoorBuildingId !== null ? isIndoorHost : footprintDistance < 30.0);

    const dynamicFurniture = grp.userData?.dynamicFurnitureGroup || grp.getObjectByName('DynamicFurnitureGroup');
    const keepUnculled = isFirstPerson
      ? isIndoorHost || footprintDistance < BuildingManager.FP_FRUSTUM_UNCULLED_RADIUS_M
      : isIndoorHost;

    if (isFirstPerson) {
      this.applyBuildingFrustumCulling(grp, !keepUnculled);
    }

    if (dynamicFurniture) {
      dynamicFurniture.visible = showPlacedFurniture;
      const furFrustumCulled = isFirstPerson ? !keepUnculled : false;
      dynamicFurniture.frustumCulled = furFrustumCulled;
      if (showPlacedFurniture) {
        dynamicFurniture.traverse((child: THREE.Object3D) => {
          child.visible = true;
          child.frustumCulled = furFrustumCulled;
        });
      }
    }

    // Glass material switching: Zone 0 uses kacaDekat, Zone 1 & 2 use kacaJauh
    // Strictly exclude DynamicFurnitureGroup / isFurniture / isGhost meshes from glass replacement.
    const matLib = MaterialLibrary.getInstance();
    const glassNear = kacaDekat || matLib.kacaDekat;
    const glassFar = kacaJauh || matLib.kacaJauh;

    let glassMeshes: THREE.Mesh[] = grp.userData.windowGlassMeshes;
    if (!glassMeshes) {
      glassMeshes = [];
      grp.traverse((obj) => {
        if ((obj as THREE.Mesh).isMesh) {
          const m = obj as THREE.Mesh;
          if (m.userData?.isFurniture || m.userData?.isGhost || m.userData?.isDynamic || m.userData?.isConstructionEffect) {
            return;
          }
          let p: THREE.Object3D | null = m.parent;
          while (p && p !== grp) {
            if (
              p.name === 'DynamicFurnitureGroup' ||
              p.name === 'ConstructionScaffolding' ||
              p.name === 'ConstructionDustRing' ||
              p.userData?.isFurniture ||
              p.userData?.isGhost ||
              p.userData?.isConstructionEffect
            ) {
              return;
            }
            p = p.parent;
          }
          const mat = m.material as any;
          const matName = typeof mat?.name === 'string' ? mat.name : '';
          const isRailingOrRoofGlass =
            matName.startsWith('balcony_glass') ||
            matName.startsWith('ultra_glass') ||
            matName.startsWith('glass_balustrade') ||
            matName.startsWith('warm_') ||
            matName.startsWith('water');
          const isGlass =
            !isRailingOrRoofGlass &&
            (m.name === 'WindowGlass' ||
              m.userData?.isWindowGlass ||
              matName === 'kacaDekat' ||
              matName === 'kacaJauh' ||
              matName === 'glass' ||
              matName === 'glass_lit' ||
              matName === 'glass_lit_soft' ||
              matName === 'glass_dark' ||
              (mat && 'transmission' in mat && mat.transmission > 0) ||
              (mat?.transparent && mat?.opacity < 0.8 && !m.name.includes('Petal')));

          if (isGlass) {
            m.userData.isWindowGlass = true;
            if (
              !m.userData.nightGlassVariant &&
              (matName === 'glass_lit' || matName === 'glass_lit_soft' || matName === 'glass_dark')
            ) {
              m.userData.nightGlassVariant = matName;
            }
            glassMeshes.push(m);
          }
        }
      });
      grp.userData.windowGlassMeshes = glassMeshes;
    }

    if (!isAnimatingNow) {
      const isNightLit = matLib.getNightGlowFactor() > 0.01;
      const bldId = String(grp.userData?.buildingId || grp.name || '');
      this.applyWindowGlassMaterialSet(glassMeshes, bldId, zone === 0 ? glassNear : glassFar, isNightLit, matLib);
    }
  }

  private attachArchitecturalFacadeUplights(group: THREE.Group, building: BuildingInstance): void {
    const existing = group.getObjectByName(`FacadeUplightRig_${building.id}`);
    if (existing) return;

    const rig = new THREE.Group();
    rig.name = `FacadeUplightRig_${building.id}`;
    rig.userData = { isFacadeUplightRig: true, buildingId: building.id };

    const halfW = Math.max(2.0, (building.width || 8) * 0.5);
    const halfL = Math.max(2.0, (building.length || 8) * 0.5);
    const wallH = Math.max(3.2, (building.floorCount || 1) * (building.floorHeight || 3.4));
    const coneH = Math.min(9.5, wallH * 0.88);
    const coneR = Math.min(2.6, Math.max(1.1, Math.min(halfW, halfL) * 0.34));

    const fixtureMat = MaterialLibrary.getInstance().getPooledStandardMaterial(
      'facade_uplight_fixture_v10',
      () =>
        new THREE.MeshStandardMaterial({
          color: 0x1e293b,
          roughness: 0.7,
          metalness: 0.35,
        })
    );
    const washMat = new THREE.MeshBasicMaterial({
      color: 0xffd599, // Warm architectural 2700K facade graze (zero neon)
      transparent: true,
      opacity: 0.24,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
    });

    const fixtureGeo = new THREE.CylinderGeometry(0.14, 0.18, 0.22, 8);
    const coneGeo = new THREE.CylinderGeometry(coneR, 0.16, coneH, 10, 1, true);

    const anchorOffsets: Array<[number, number]> = [
      [-halfW * 0.65, halfL + 0.35],
      [halfW * 0.65, halfL + 0.35],
      [-halfW * 0.65, -halfL - 0.35],
      [halfW * 0.65, -halfL - 0.35],
    ];

    for (let i = 0; i < anchorOffsets.length; i++) {
      const [ox, oz] = anchorOffsets[i];
      const baseFix = new THREE.Mesh(fixtureGeo, fixtureMat);
      baseFix.position.set(ox, 0.14, oz);
      rig.add(baseFix);

      const washCone = new THREE.Mesh(coneGeo, washMat);
      washCone.name = `FacadeUplightWash_${i}`;
      washCone.position.set(ox, 0.24 + coneH * 0.5, oz);
      washCone.renderOrder = 3;
      rig.add(washCone);
    }

    const isNightNow = MaterialLibrary.getInstance().getNightGlowFactor() > 0.01;
    rig.visible = isNightNow;
    rig.userData.washMat = washMat;
    group.userData.facadeUplightRig = rig;
    group.add(rig);
  }

  public getActiveFacadeUplightCount(): number {
    return this.activeFacadeUplightCount;
  }

  public getLandmarkPositions(): Array<{ id: string; position: THREE.Vector3; height: number }> {
    const out: Array<{ id: string; position: THREE.Vector3; height: number }> = [];
    for (const b of this.buildings.values()) {
      if (isArchitecturalLandmarkOrPendopo(b)) {
        out.push({
          id: b.id,
          position: b.position.clone(),
          height: Math.max(3.5, (b.floorCount || 1) * (b.floorHeight || 3.4)),
        });
      }
    }
    return out;
  }

  private resolveNightWindowVariant(
    gm: THREE.Mesh,
    index: number,
    bldId: string,
    occupancy?: ZoneNightOccupancy
  ): 'glass_lit' | 'glass_lit_soft' | 'glass_dark' {
    let h = index * 37 + 13;
    for (let i = 0; i < bldId.length; i++) {
      h = (h * 31 + bldId.charCodeAt(i)) | 0;
    }
    const unit = (((h % 100) + 100) % 100) / 100;

    if (occupancy) {
      if (unit >= occupancy.litRatio) {
        return 'glass_dark';
      }
      const litPos = occupancy.litRatio > 1e-4 ? unit / occupancy.litRatio : 0;
      return litPos < occupancy.warmSoftBias ? 'glass_lit_soft' : 'glass_lit';
    }

    const tagged = gm.userData?.nightGlassVariant;
    if (tagged === 'glass_lit' || tagged === 'glass_lit_soft' || tagged === 'glass_dark') {
      return tagged;
    }
    const bucket = ((h % 4) + 4) % 4;
    if (bucket === 0 || bucket === 1) return 'glass_lit';
    if (bucket === 2) return 'glass_lit_soft';
    return 'glass_dark';
  }

  private applyWindowGlassMaterialSet(
    glassMeshes: THREE.Mesh[],
    bldId: string,
    dayTargetGlass: THREE.Material,
    isNightLit: boolean,
    matLib: MaterialLibrary,
    occupancy?: ZoneNightOccupancy
  ): void {
    for (let i = 0; i < glassMeshes.length; i++) {
      const gm = glassMeshes[i];
      const targetMat = isNightLit
        ? matLib.getMaterial(this.resolveNightWindowVariant(gm, i, bldId, occupancy))
        : dayTargetGlass;
      if (gm.material !== targetMat) {
        gm.material = targetMat;
      }
    }
  }

  public getNightWindowLightingStats(): {
    totalWindows: number;
    litWindows: number;
    darkWindows: number;
    byZone: Record<BuildingNightZoneClass, { total: number; lit: number }>;
  } {
    const byZone: Record<BuildingNightZoneClass, { total: number; lit: number }> = {
      office: { total: 0, lit: 0 },
      ruko_cafe: { total: 0, lit: 0 },
      residential: { total: 0, lit: 0 },
      landmark_public: { total: 0, lit: 0 },
    };
    let totalWindows = 0;
    let litWindows = 0;
    let darkWindows = 0;
    for (const [id, grp] of this.buildingGroups.entries()) {
      const b = this.buildings.get(id);
      const zc = classifyBuildingNightZone(b?.category, b?.presetKey, b?.name, b?.floorCount ?? 1);
      const glassMeshes: THREE.Mesh[] = grp.userData.windowGlassMeshes || [];
      for (let i = 0; i < glassMeshes.length; i++) {
        totalWindows++;
        byZone[zc].total++;
        const matName = (glassMeshes[i].material as THREE.Material)?.name || '';
        if (matName === 'glass_lit' || matName === 'glass_lit_soft') {
          litWindows++;
          byZone[zc].lit++;
        } else {
          darkWindows++;
        }
      }
    }
    return { totalWindows, litWindows, darkWindows, byZone };
  }

  public refreshNightLighting(nightGlowFactor?: number, hour?: number): void {
    const matLib = MaterialLibrary.getInstance();
    const effectiveGlow = typeof nightGlowFactor === 'number' ? nightGlowFactor : matLib.getNightGlowFactor();
    const isNightLit = effectiveGlow > 0.01;
    if (typeof hour === 'number' && Number.isFinite(hour)) {
      this.currentNightHour = hour;
    }
    const scheduleHour = typeof hour === 'number' && Number.isFinite(hour) ? hour : this.currentNightHour;

    let uplightCount = 0;
    for (const [id, grp] of this.buildingGroups.entries()) {
      const b = this.buildings.get(id);
      const occupancy =
        isNightLit && b
          ? getZoneNightWindowOccupancy(b.category, b.presetKey, b.name, b.floorCount || 1, scheduleHour)
          : undefined;

      const uplightRig = grp.userData.facadeUplightRig as THREE.Group | undefined;
      if (uplightRig) {
        const showUplight = isNightLit && (scheduleHour >= 17.5 || scheduleHour < 5.75);
        uplightRig.visible = showUplight;
        const washMat = uplightRig.userData?.washMat as THREE.MeshBasicMaterial | undefined;
        if (washMat) {
          washMat.opacity = showUplight ? THREE.MathUtils.clamp(effectiveGlow * 0.26, 0.08, 0.28) : 0;
        }
        if (showUplight) uplightCount++;
      }

      let glassMeshes: THREE.Mesh[] | undefined = grp.userData.windowGlassMeshes;
      if (!glassMeshes) {
        const zone = (typeof grp.userData.currentZone === 'number' ? grp.userData.currentZone : 0) as 0 | 1 | 2;
        this.applyBuildingZoneVisibility(grp, zone, null, false, matLib.kacaDekat, matLib.kacaJauh);
        glassMeshes = grp.userData.windowGlassMeshes;
      }
      if (glassMeshes && glassMeshes.length > 0) {
        const zone = typeof grp.userData.currentZone === 'number' ? grp.userData.currentZone : 0;
        const dayGlass = zone === 0 ? matLib.kacaDekat : matLib.kacaJauh;
        this.applyWindowGlassMaterialSet(glassMeshes, String(id), dayGlass, isNightLit, matLib, occupancy);
      }
    }
    this.activeFacadeUplightCount = uplightCount;

    const hourBucket = isNightLit ? Math.floor((((scheduleHour % 24) + 24) % 24)) : -1;
    if (
      this.chunkBatchingEnabled &&
      !this.isXRayModeActive &&
      this.batchedMeshChunks.size > 0 &&
      (isNightLit !== this.batchedNightLitState || hourBucket !== this.batchedNightHourBucket)
    ) {
      this.evaluateChunkBatching();
    }
  }

  /**
   * Tahap 2 (T2.1): Render Jarak Bertingkat (3-Zone Spatial LOD).
   * - Throttled: runs every 120ms OR when camera displacement > 1.5m.
   * - Calculates distance from camera (x, z) to nearest edge of the footprint polygon.
   * - Three distance zones with dual hysteresis:
   *   * Zone 0 (< 24m / 27m): Full detail, interior, furniture, window frames, shared kacaDekat.
   *   * Zone 1 (27m - 65m, hysteresis 62m/68m): Shell & exterior details, hidden interior/furniture, shared kacaJauh.
   *   * Zone 2 (> 65m): Masses, roof, culls small props/frames.
   * - Indoor focus: host building forced to Zone 0, hides all other interiors.
   */
  public updateSpatialLOD(
    cameraPosition: THREE.Vector3,
    isFirstPerson: boolean = false,
    currentIndoorBuildingId: string | null = null,
    forceUpdate: boolean = false,
    isXRayActive: boolean = false
  ): boolean {
    const now = typeof performance !== 'undefined' ? performance.now() : Date.now();
    const displacement = cameraPosition.distanceTo(this.lastLodCameraPosition);
    const timeElapsed = now - this.lastLodTime;

    if (!forceUpdate && timeElapsed < 120 && displacement <= 1.5) {
      return false; // Throttled: skipped LOD evaluation
    }

    this.lastLodTime = now;
    this.lastLodCameraPosition.copy(cameraPosition);

    let z0 = 0;
    let z1 = 0;
    let z2 = 0;

    const matLib = MaterialLibrary.getInstance();
    const kacaDekat = matLib.kacaDekat;
    const kacaJauh = matLib.kacaJauh;

    // C++20/WASM Phase 3 batch path for large cities (>= 16 buildings, <= 2048)
    if (WasmCoreBridge.isReady() && this.buildings.size >= 16 && this.buildings.size <= 2048) {
      const entries: Array<{ id: string; bld: BuildingInstance; grp: THREE.Group; hasCustomPoly: boolean }> = [];
      const wasmInputs: WasmLodBuildingInput[] = [];

      for (const [id, bld] of this.buildings.entries()) {
        const grp = this.buildingGroups.get(id);
        if (!grp) continue;
        const isSelected = id === this.selectedBuildingId;
        const isIndoorHost = currentIndoorBuildingId !== null && id === currentIndoorBuildingId;
        const hasCustomPoly =
          Boolean(bld.footprintPolygon && bld.footprintPolygon.length >= 3) ||
          Boolean(bld.floors && bld.floors.length > 0 && bld.floors[0].footprint.length >= 3);
        const prevZone = this.buildingZones.get(id);

        entries.push({ id, bld, grp, hasCustomPoly });
        wasmInputs.push({
          x: bld.position.x,
          z: bld.position.z,
          width: bld.width,
          length: bld.length,
          rotationY: bld.rotationY || 0,
          prevZone: typeof prevZone === 'number' ? prevZone : -1,
          isSelected,
          isIndoorHost,
          isOpenWall: BuildingManager.isOpenWallBuilding(bld, grp),
        });
      }

      const batchOut = WasmPhase3Batch.evaluateBuildingLodBatchWasm(
        wasmInputs,
        cameraPosition.x,
        cameraPosition.z,
        isFirstPerson,
        currentIndoorBuildingId !== null,
        isXRayActive || this.isXRayModeActive
      );

      if (batchOut) {
        for (let i = 0; i < entries.length; i++) {
          const { id, bld, grp, hasCustomPoly } = entries[i];
          const isSelected = wasmInputs[i].isSelected;
          const isIndoorHost = wasmInputs[i].isIndoorHost;
          const dist = hasCustomPoly
            ? BuildingManager.getDistanceToBuildingFootprint(bld, cameraPosition)
            : batchOut.distances[i];

          let zone: 0 | 1 | 2;
          if (!hasCustomPoly) {
            zone = batchOut.zones[i] as 0 | 1 | 2;
          } else if (isFirstPerson || isSelected || isIndoorHost) {
            zone = 0;
          } else {
            const prevZone = this.buildingZones.get(id) ?? (dist < 24.0 ? 0 : dist > 65.0 ? 2 : 1);
            zone = this.computeLODZoneWithHysteresis(prevZone, dist);
          }

          this.buildingZones.set(id, zone);
          grp.userData.currentZone = zone;
          if (zone === 0) z0++;
          else if (zone === 1) z1++;
          else z2++;

          this.applyBuildingZoneVisibility(
            grp,
            zone,
            currentIndoorBuildingId,
            isIndoorHost,
            kacaDekat,
            kacaJauh,
            dist,
            isFirstPerson,
            isXRayActive
          );
        }

        this.currentLodZoneCounts = {
          zone0: z0,
          zone1: z1,
          zone2: z2,
          totalBuildings: this.buildings.size,
        };
        return true;
      }
    }

    for (const [id, bld] of this.buildings.entries()) {
      const grp = this.buildingGroups.get(id);
      if (!grp) continue;

      const isSelected = id === this.selectedBuildingId;
      const isIndoorHost = currentIndoorBuildingId !== null && id === currentIndoorBuildingId;

      // Distance to footprint edge (0 if inside footprint)
      const dist = BuildingManager.getDistanceToBuildingFootprint(bld, cameraPosition);

      // Determine LOD zone: First-Person Mode keeps 100% exterior Zone 0 with Smart Hybrid Interior/Frustum Culling
      let zone: 0 | 1 | 2;
      if (isFirstPerson || isSelected || isIndoorHost) {
        zone = 0;
      } else {
        const prevZone = this.buildingZones.get(id) ?? (dist < 24.0 ? 0 : dist > 65.0 ? 2 : 1);
        zone = this.computeLODZoneWithHysteresis(prevZone, dist);
      }

      this.buildingZones.set(id, zone);
      grp.userData.currentZone = zone;

      if (zone === 0) z0++;
      else if (zone === 1) z1++;
      else z2++;

      this.applyBuildingZoneVisibility(
        grp,
        zone,
        currentIndoorBuildingId,
        isIndoorHost,
        kacaDekat,
        kacaJauh,
        dist,
        isFirstPerson,
        isXRayActive
      );
    }

    this.currentLodZoneCounts = {
      zone0: z0,
      zone1: z1,
      zone2: z2,
      totalBuildings: this.buildings.size,
    };

    return true;
  }

  /**
   * Tahap 1: Kunci Logika Render Jarak (LOD) Hanya di Mode First-Person (Hilangkan di Mode Orbit & Drone).
   * - Mode Orbit & Drone (cameraMode !== 'first_person'):
   *   * NONAKTIFKAN pemangkasan jarak (spatial distance LOD culling).
   *   * 100% detail eksterior (dinding, jendela, kusen, balkon, atap, dan kanopi) dirender utuh dan stabil dari jarak berapa pun.
   *   * Sembunyikan hanya grup perabot dalam ruangan (DynamicFurnitureGroup) saat di Mode 3D Orbit agar performa tetap 144 FPS
   *     (kecuali ketika Mode 2D Denah / section cut aktif, tampilkan perabot lantai 1).
   * - Mode First-Person / Pejalan Kaki (cameraMode === 'first_person'):
   *   * Objek dekat (< 30 meter atau host building): 100% detail penuh termasuk seluruh perabot yang sudah ditaruh, interior, detail props.
   *   * Objek menengah dan jauh (>= 30 meter): sederhanakan detail interior dan furniture agar penjelajahan jalan kaki sangat ringan.
   */
  public updateLOD(
    cameraPosition: THREE.Vector3,
    cameraMode: string = 'orbit',
    isSectionCutActive: boolean = false,
    isSubsurfaceLensActive: boolean = false,
    _lodCutoffDistance: number = 60,
    _graphicsPreset: string = 'high',
    currentIndoorBuildingId: string | null = null,
    active2DFloorIndex: number = 0,
    _fpNearRadius: number = BuildingManager.FP_INTERIOR_CULL_RADIUS_M,
    isXRayActive: boolean = false,
    orthoViewportBounds?: { minX: number; maxX: number; minZ: number; maxZ: number } | null
  ): void {
    const isFirstPerson = cameraMode === 'first_person';
    const is2D = cameraMode === '2d';
    const safeFloorIdx = Number.isFinite(active2DFloorIndex) ? Math.max(0, Math.floor(active2DFloorIndex)) : 0;
    const effectiveXRay = isXRayActive || this.isXRayModeActive;

    for (const [id, bld] of this.buildings.entries()) {
      const grp = this.buildingGroups.get(id);
      if (!grp) continue;

      const isIndoorHost = currentIndoorBuildingId !== null && id === currentIndoorBuildingId;
      const footprintDist = isFirstPerson
        ? BuildingManager.getDistanceToBuildingFootprint(bld, cameraPosition)
        : 0;
      const totalFloors = Math.max(1, bld.floorCount || 1);
      const hasRequested2DFloor = !is2D || safeFloorIdx < totalFloors;

      // Orthographic viewport culling for 2D interior & furniture (preserves 100% quality inside view, eliminates off-screen work)
      let in2DViewport = true;
      if (is2D && orthoViewportBounds) {
        const halfRad = Math.hypot((bld.width || 10) * 0.5, (bld.length || 10) * 0.5) + 18.0;
        in2DViewport =
          bld.position.x + halfRad >= orthoViewportBounds.minX &&
          bld.position.x - halfRad <= orthoViewportBounds.maxX &&
          bld.position.z + halfRad >= orthoViewportBounds.minZ &&
          bld.position.z - halfRad <= orthoViewportBounds.maxZ;
      }

      // Architectural Layer Groups — prefer cached userData pointers before subtree scan
      const lod2Massing = grp.userData?.lod2MassingGroup || grp.getObjectByName('LOD2MassingGroup');
      const ext = grp.userData?.exteriorShell || grp.getObjectByName('ExteriorShell');
      const details = grp.userData?.detailPropsGroup || grp.getObjectByName('DetailPropsGroup');
      const lotContext = grp.userData?.lotGroundContext || grp.getObjectByName('LotGroundContextGroup');
      const interior = grp.userData?.interiorDetails || grp.getObjectByName('InteriorDetails');
      const dynamicFurniture = grp.userData?.dynamicFurnitureGroup || grp.getObjectByName('DynamicFurnitureGroup');
      const subsurface = grp.userData?.subsurfaceFoundation || grp.getObjectByName('SubsurfaceFoundation');

      // =========================================================================
      // 1. NON-FIRST-PERSON MODES (Orbit, Drone, 2D Floor Plan)
      // =========================================================================
      if (!isFirstPerson) {
        grp.visible = true;
        delete grp.userData.fpOuterVisible;

        // Disable distance LOD culling: never show low-poly impostor massing
        if (lod2Massing) lod2Massing.visible = false;

        // 100% exterior shell and facade details are visible without popping;
        // In 2D Plan mode, buildings with fewer floors than active floor show silhouette
        const isAnimatingNow = constructionAnimator.isActivelyStepping(grp);
        if (ext && !isAnimatingNow) ext.visible = !is2D || hasRequested2DFloor;
        if (details && !isAnimatingNow) details.visible = hasRequested2DFloor && (!is2D || in2DViewport);
        if (lotContext && !isAnimatingNow) {
          lotContext.visible = true;
          const lotDetails = lotContext.userData?.detailPropsGroup || lotContext.getObjectByName('LotDetailProps');
          if (lotDetails) lotDetails.visible = hasRequested2DFloor && (!is2D || in2DViewport);
        }

        // Interior details: only visible when in 2D Floor Plan mode (in viewport & floor exists) or vertical section cut
        if (interior) {
          interior.visible = is2D ? (hasRequested2DFloor && in2DViewport) : isSectionCutActive;
        }

        // Placed furniture: hide in 3D Orbit / Drone to maintain 144 FPS,
        // EXCEPT when 2D Floor Plan is active (matching active floor & in viewport) or section cut is active
        if (dynamicFurniture) {
          if ((is2D && hasRequested2DFloor && in2DViewport) || (!is2D && isSectionCutActive)) {
            dynamicFurniture.visible = true;
            dynamicFurniture.frustumCulled = false;
            const targetFloor = is2D ? safeFloorIdx : 0;
            for (const child of dynamicFurniture.children) {
              const childFloor = typeof child.userData?.floorIndex === 'number' ? child.userData.floorIndex : 0;
              child.visible = childFloor === targetFloor;
            }
          } else {
            dynamicFurniture.visible = false;
          }
        }

        // Subsurface foundation: NEVER shown in normal 2D plan unless X-Ray lens is explicitly active
        if (subsurface) {
          subsurface.visible = is2D ? isSubsurfaceLensActive : (isSubsurfaceLensActive || isSectionCutActive);
        }

        const orbitMatLib = MaterialLibrary.getInstance();
        const orbitNightLit = orbitMatLib.getNightGlowFactor() > 0.01;
        const orbitGlassMeshes: THREE.Mesh[] | undefined = grp.userData.windowGlassMeshes;
        if (orbitGlassMeshes && !isAnimatingNow) {
          this.applyWindowGlassMaterialSet(orbitGlassMeshes, String(id), orbitMatLib.kacaDekat, orbitNightLit, orbitMatLib);
        }

        this.buildingZones.set(id, 0);
        continue;
      }

      // =========================================================================
      // 2. FIRST-PERSON MODE: Arscity v5.0 Smart Hybrid Culling (144 FPS Target)
      // - 100% Exterior visible up to far = 4500m (no distant building pop-in)
      // - Interior & DynamicFurnitureGroup visible ONLY if < 55m, indoor host, or X-Ray active
      // - frustumCulled = false ONLY if < 20m (or indoor host); true for >= 20m
      // =========================================================================
      grp.userData.fpOuterVisible = true;
      grp.visible = true;

      const isAnimatingNow = constructionAnimator.isActivelyStepping(grp);
      const showInteriorAndFurniture =
        isIndoorHost || effectiveXRay || footprintDist < BuildingManager.FP_INTERIOR_CULL_RADIUS_M;
      const keepUnculled =
        isIndoorHost || footprintDist < BuildingManager.FP_FRUSTUM_UNCULLED_RADIUS_M;

      this.applyBuildingFrustumCulling(grp, !keepUnculled);

      if (lod2Massing) lod2Massing.visible = false;
      if (ext && !isAnimatingNow) ext.visible = true;
      if (details && !isAnimatingNow) details.visible = true;
      if (lotContext && !isAnimatingNow) {
        lotContext.visible = true;
        const lotDetails = lotContext.getObjectByName('LotDetailProps') || lotContext.userData?.detailPropsGroup;
        if (lotDetails) lotDetails.visible = true;
      }
      if (interior) interior.visible = showInteriorAndFurniture;

      if (dynamicFurniture) {
        dynamicFurniture.visible = showInteriorAndFurniture;
        const furFrustumCulled = !keepUnculled;
        dynamicFurniture.frustumCulled = furFrustumCulled;
        if (showInteriorAndFurniture) {
          dynamicFurniture.traverse((child: THREE.Object3D) => {
            child.visible = true;
            child.frustumCulled = furFrustumCulled;
          });
        }
      }

      if (subsurface) {
        subsurface.visible = isSubsurfaceLensActive || isSectionCutActive;
      }

      const matLibFP = MaterialLibrary.getInstance();
      const glassMeshes: THREE.Mesh[] | undefined = grp.userData.windowGlassMeshes;
      if (glassMeshes && !isAnimatingNow) {
        this.applyWindowGlassMaterialSet(
          glassMeshes,
          String(id),
          matLibFP.kacaDekat,
          matLibFP.getNightGlowFactor() > 0.01,
          matLibFP
        );
      }

      this.buildingZones.set(id, 0);
      grp.userData.currentZone = 0;
    }

    // Sync BatchedMesh per-building visibility cleanly across 2D floor cuts / viewport culling vs 3D full detail
    if (this.batchedMeshChunks.size > 0 && (is2D || this.batched2DVisibilityDirty)) {
      for (const batches of this.batchedMeshChunks.values()) {
        for (const batched of batches) {
          const lookup = this.batchBuildingLookup.get(batched);
          if (!lookup) continue;
          for (let bi = 0; bi < lookup.length; bi++) {
            const entry = lookup[bi];
            if (entry.doorId && !this.batchedDoorSlots.has(entry.doorId)) {
              batched.setVisibleAt(bi, false);
              continue;
            }
            if (!is2D) {
              batched.setVisibleAt(bi, true);
              continue;
            }
            const bld = this.buildings.get(entry.bldId);
            if (!bld) {
              batched.setVisibleAt(bi, false);
              continue;
            }
            const bLayer = entry.layerTag;
            const totalFloors = Math.max(1, bld.floorCount || 1);
            const hasFloor = safeFloorIdx < totalFloors;
            let inView = true;
            if (orthoViewportBounds && (bLayer === 'detail' || bLayer === 'lot')) {
              const halfRad = Math.hypot((bld.width || 10) * 0.5, (bld.length || 10) * 0.5) + 18.0;
              inView =
                bld.position.x + halfRad >= orthoViewportBounds.minX &&
                bld.position.x - halfRad <= orthoViewportBounds.maxX &&
                bld.position.z + halfRad >= orthoViewportBounds.minZ &&
                bld.position.z - halfRad <= orthoViewportBounds.maxZ;
            }
            const showSlot = bLayer === 'lot' ? inView : (hasFloor && (bLayer === 'exterior' || inView));
            batched.setVisibleAt(bi, showSlot);
          }
        }
      }
      this.batched2DVisibilityDirty = is2D;
    }
  }

  private getIsolatedXRayMaterial(orig: THREE.Material): THREE.Material {
    const cached = this.xrayMaterialPool.get(orig.uuid);
    if (cached) return cached;

    const cloned = orig.clone();
    if ('color' in cloned && (cloned as any).color instanceof THREE.Color) {
      (cloned as any).color.set('#DBF2FC');
    }
    if ('map' in cloned) {
      (cloned as any).map = null;
    }
    if ('emissive' in cloned && (cloned as any).emissive instanceof THREE.Color) {
      (cloned as any).emissive.set('#000000');
      (cloned as any).emissiveIntensity = 0;
    }
    cloned.transparent = true;
    cloned.opacity = 0.22;
    cloned.depthWrite = false;
    cloned.side = THREE.DoubleSide;
    cloned.userData = { ...(cloned.userData || {}), isSharedMaterial: false, isXRayMaterial: true };
    cloned.needsUpdate = true;

    this.xrayMaterialPool.set(orig.uuid, cloned);
    return cloned;
  }

  private shouldApplyXRayToMesh(mesh: THREE.Mesh, grpRoot: THREE.Group): boolean {
    let curr: THREE.Object3D | null = mesh;
    while (curr && curr !== grpRoot) {
      const name = curr.name || '';
      if (
        name === 'DynamicFurnitureGroup' ||
        name === 'LotGroundContextGroup' ||
        name === 'SubsurfaceFoundation' ||
        name === 'EntrancePavingPath' ||
        name === 'FoundationSkirt' ||
        name === 'SideWingFoundationSkirt' ||
        name === 'DoorPivot' ||
        name === 'SlideDoorGroup' ||
        name.startsWith('Stairwell_') ||
        curr.userData?.furnitureId ||
        curr.userData?.isFoundationSkirt ||
        curr.userData?.isAnimated === true
      ) {
        return false;
      }
      curr = curr.parent;
    }

    const role = mesh.userData?.xrayRole || mesh.userData?.surfaceType;
    if (
      role === 'floor' ||
      role === 'stair' ||
      role === 'stair_guardrail' ||
      role === 'column' ||
      role === 'furniture' ||
      role === 'door' ||
      role === 'light'
    ) {
      return false;
    }
    if (role === 'wall' || role === 'roof' || mesh.userData?.partType === 'roof_crown') {
      return true;
    }

    // Keep interior room floor tiles / furniture / lamps solid even when role isn't tagged
    if (mesh.userData?.layerType === 'interior') {
      return role === 'wall';
    }

    // Keep low podium plinth slabs solid while walls & roofs become translucent
    if (mesh.userData?.partType === 'podium_base' && mesh.geometry) {
      if (!mesh.geometry.boundingBox) mesh.geometry.computeBoundingBox();
      const bb = mesh.geometry.boundingBox;
      if (bb && bb.max.y - bb.min.y <= 0.7 && bb.max.y <= 1.0) {
        return false;
      }
    }

    return true;
  }

  /**
   * Applies isolated Seal Blue X-Ray translucency (opacity 0.22) to building walls & roofs within radius (default 35m),
   * while keeping structural columns, floor slabs, stairs, doors, and furniture solid. Restores originals outside radius or off.
   */
  public updateXRayMode(enabled: boolean, playerPos?: THREE.Vector3, radius: number = 35.0): void {
    this.isXRayModeActive = enabled;
    if (!enabled) {
      this.restoreXRayMaterials();
      return;
    }

    this.restoreAuxStaticBatches();
    for (const cKey of Array.from(this.batchedMeshChunks.keys())) {
      this.restoreChunkSourceMeshes(cKey);
      this.markChunkDirty(cKey);
    }

    const activeSet = new Set<THREE.Mesh>();

    for (const [id, bld] of this.buildings.entries()) {
      const grp = this.buildingGroups.get(id);
      if (!grp) continue;

      let withinRadius = true;
      if (playerPos) {
        const dx = playerPos.x - bld.position.x;
        const dz = playerPos.z - bld.position.z;
        const halfDiag = Math.hypot((bld.width || 10) * 0.5, (bld.length || 10) * 0.5);
        withinRadius = Math.hypot(dx, dz) - halfDiag <= radius;
      }
      if (!withinRadius) continue;

      grp.traverse((child) => {
        if (!(child as THREE.Mesh).isMesh) return;
        const mesh = child as THREE.Mesh;
        if (!mesh.material || !this.shouldApplyXRayToMesh(mesh, grp)) return;

        activeSet.add(mesh);
        if (!this.xrayOriginalMaterials.has(mesh)) {
          this.xrayOriginalMaterials.set(mesh, mesh.material);
        }
        const orig = this.xrayOriginalMaterials.get(mesh)!;
        if (Array.isArray(orig)) {
          mesh.material = orig.map((m) => this.getIsolatedXRayMaterial(m));
        } else {
          mesh.material = this.getIsolatedXRayMaterial(orig);
        }
        this.xrayAppliedMeshes.add(mesh);
      });
    }

    // Restore any previously X-Rayed meshes that fell outside the 35m radius
    for (const mesh of Array.from(this.xrayAppliedMeshes)) {
      if (!activeSet.has(mesh)) {
        const orig = this.xrayOriginalMaterials.get(mesh);
        if (orig) {
          mesh.material = orig;
        }
        this.xrayOriginalMaterials.delete(mesh);
        this.xrayAppliedMeshes.delete(mesh);
      }
    }
  }

  public restoreXRayMaterials(): void {
    this.isXRayModeActive = false;
    for (const mesh of this.xrayAppliedMeshes) {
      const orig = this.xrayOriginalMaterials.get(mesh);
      if (orig) {
        mesh.material = orig;
      }
      this.xrayOriginalMaterials.delete(mesh);
    }
    this.xrayAppliedMeshes.clear();
    if (this.chunkBatchingEnabled && this.batchDepth === 0 && this.dirtyChunks.size > 0) {
      this.flushDirtyChunkBatches();
    }
  }

  public dispose(): void {
    const iis = InteriorInteractiveSystem.getInstance();
    if (this.doorActivateHandler && iis.onDoorActivate === this.doorActivateHandler) {
      iis.onDoorActivate = undefined;
    }
    this.doorActivateHandler = null;
    this.restoreXRayMaterials();
    this.restoreAuxStaticBatches();
    for (const m of this.xrayMaterialPool.values()) {
      m.dispose();
    }
    this.xrayMaterialPool.clear();
    if (this.highlightMesh) {
      this.scene.remove(this.highlightMesh);
    }
    for (const group of this.buildingGroups.values()) {
      constructionAnimator.cancelAnimation(group);
      this.disposeGroup(group);
    }
    for (const batches of this.batchedMeshChunks.values()) {
      for (const b of batches) {
        this.masterGroup.remove(b);
        b.dispose();
      }
    }
    if (this.raycastManager) {
      this.raycastManager.clearSpatialGrid();
    }
    this.masterGroup.userData._cachedBoundingSphere = undefined;
    this.batchedMeshChunks.clear();
    this.batchedSourceMeshes.clear();
    this.buildings.clear();
    this.buildingGroups.clear();
    this.chunkMap.clear();
    this.dirtyChunks.clear();
    this.scene.remove(this.masterGroup);
    PrefabMeshBuilder.clearCache();
  }

  public static buildCurtainWallViaWasm(
    width: number,
    depth: number,
    floors: number,
    floorH: number = 3.4,
    nightLitRatio: number = 0.35,
    includeBalconies: boolean = true,
    seed: number = 101
  ): { geometry: THREE.BufferGeometry; vertCount: number; indexCount: number } | null {
    const inst = WasmCoreBridge.getShared();
    if (!inst || typeof inst.exports.curtain_wall_build !== 'function') {
      return null;
    }
    const ex = inst.exports;
    const totalIdx = ex.curtain_wall_build(width, depth, floors, floorH, nightLitRatio, includeBalconies ? 1 : 0, seed);
    const vCount = ex.curtain_wall_vert_count();
    if (totalIdx <= 0 || vCount <= 0) return null;

    const geom = new THREE.BufferGeometry();
    geom.setAttribute('position', new THREE.BufferAttribute(new Float32Array(inst.f32View(ex.curtain_wall_positions_ptr(), vCount * 3)), 3));
    geom.setAttribute('normal', new THREE.BufferAttribute(new Float32Array(inst.f32View(ex.curtain_wall_normals_ptr(), vCount * 3)), 3));
    geom.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(inst.f32View(ex.curtain_wall_uvs_ptr(), vCount * 2)), 2));
    geom.setAttribute('color', new THREE.BufferAttribute(new Float32Array(inst.f32View(ex.curtain_wall_colors_ptr(), vCount * 3)), 3));
    geom.setIndex(new THREE.BufferAttribute(new Uint32Array(inst.u32View(ex.curtain_wall_indices_ptr(), totalIdx)), 1));
    for (let r = 0; r < 4; r++) {
      const start = ex.curtain_wall_range_start(r);
      const count = ex.curtain_wall_range_count(r);
      if (count > 0) geom.addGroup(start, count, r);
    }
    geom.computeBoundingSphere();
    return { geometry: geom, vertCount: vCount, indexCount: totalIdx };
  }
}
