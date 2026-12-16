import * as THREE from 'three';
import { Engine } from '../core/engine/Engine';
import {
  BLOCK_SIZE_METERS,
  BlockSizeMode,
  DistrictTopology,
  DistrictZoningOptions,
  LOT_DENSITY_SPECS,
  LotDensityMode,
  LotParcel,
  ParkingPolicyMode,
  ZONE_RULES,
  ZoneType,
} from './ZoneTypes';
import { BuildingInstance, RoofType, WallMaterialType, RoofMaterialType } from '../buildings/PrefabTypes';
import { BuildingCatalogRegistry } from '../buildings/BuildingCatalogRegistry';
import { BuildingVariantGenerator } from '../buildings/BuildingVariantGenerator';
import { LandscapeItem, LandscapeType } from '../world/LandscapeManager';
import { ICommand } from '../core/commands/CommandManager';
import {
  CompositeCommand,
  AddBuildingCommand,
  AddLandscapeItemCommand,
  evaluateLotsOrDefer,
  resnapPropsOrDefer,
} from '../core/commands/CityCommands';
import { ROAD_PROFILES, RoadEdge, RoadType } from '../roads/RoadTypes';
import { PolygonMath, Vec2D } from '../core/math/PolygonMath';
import { DISTRICT_GRASS_PALETTE } from './LotManager';
import { WasmCoreBridge } from '../wasm/WasmCoreBridge';

export interface AutoZoningResult {
  building: BuildingInstance;
  tree: LandscapeItem;
  well: LandscapeItem;
  extraTrees?: LandscapeItem[];
}

export interface DistrictSubdivisionResult {
  topology: DistrictTopology;
  lotDensity: LotDensityMode;
  parkingPolicy: ParkingPolicyMode;
  blockSize: BlockSizeMode;
  createdRoads: RoadEdge[];
  createdLots: LotParcel[];
  createdBuildings: BuildingInstance[];
  createdLandscape: LandscapeItem[];
  command: CompositeCommand | null;
}

export interface SubdivisionStreetCorridor {
  start: Vec2D;
  end: Vec2D;
  controlPoints?: Vec2D[];
  width: number;
  type: RoadType;
  isPedestrian?: boolean;
  isCulDeSacBulb?: boolean;
  culDeSacCenter?: Vec2D;
  culDeSacOuterRadius?: number;
  isExternalConnector?: boolean;
}

export interface SubdivisionParcelLot {
  corners: THREE.Vector2[];
  houseFootprint: THREE.Vector2[];
  frontAngle: number;
  center: Vec2D;
  width: number;
  depth: number;
  isParkingPocket?: boolean;
  grassColorHex: string;
  setbackJitterM: number;
}

export interface SubdivisionLayoutOptions extends Partial<DistrictZoningOptions> {
  zoneType?: ZoneType;
  existingRoads?: Array<{ start: Vec2D; end: Vec2D; width?: number }>;
}

export interface SubdivisionLayoutPreview {
  streetCorridors: SubdivisionStreetCorridor[];
  parcelLots: SubdivisionParcelLot[];
  unitCount: number;
  areaM2: number;
  principalAngleRad: number;
  obbWidth: number;
  obbDepth: number;
  superblockParkCore: Vec2D[] | null;
}

const DEFAULT_DISTRICT_OPTIONS: DistrictZoningOptions = {
  topology: 'grid',
  lotDensity: 'roomy',
  parkingPolicy: 'standard',
  drawMode: 'rectangle',
  blockSize: 'auto',
};

const DIVERSE_YARD_TREES: LandscapeType[] = [
  'shade_tree',
  'tree_tabebuya_pink',
  'tree_tabebuya_gold',
  'tree_asam_jawa',
  'tree_flamboyan',
];

const ROOF_PALETTE_COLORS = [
  '#b45309', // Terakota Klasik
  '#475569', // Abu Batu Modern
  '#5c3a21', // Cokelat Tua Jati
  '#9a3412', // Terakota Bakar
  '#334155', // Abu Slate Gelap
  '#6b4226', // Cokelat Kopi
];

const RESIDENTIAL_PRESET_POOLS: Record<LotDensityMode, string[]> = {
  compact: ['house_36', 'townhouse_tropis_modern', 'rumah_tumbuh_modular', 'house_54'],
  roomy: ['house_54', 'house_36', 'house_2fl', 'perumahan_cluster_asri', 'joglo', 'homestay_kampung_wisata'],
  spacious: ['villa_courtyard_tropis', 'house_2fl', 'joglo', 'house_54'],
};

const COMMERCIAL_PRESET_POOL = [
  'ruko_3fl',
  'cafe_joglo_kopi',
  'cafe_minimalis_kaca',
  'minimarket_tropis',
  'toko_roti_heritage',
];

const MIXED_USE_PRESET_POOL = ['ruko_3fl', 'house_2fl', 'cafe_joglo_kopi', 'house_54', 'toko_roti_heritage'];
const OFFICE_PRESET_POOL = ['office_tower', 'coworking_hub_tropis', 'ruko_3fl'];

export class AutoZoningService {
  private static nextAutoSeq = 1;
  private static nextBlockSeq = 1;

  private static getSafeTerrainY(engine: Engine, x: number, z: number): number {
    if (engine.terrain && typeof engine.terrain.getHeightAt === 'function') {
      return engine.terrain.getHeightAt(x, z);
    }
    return 0;
  }

  private static getLotCornersSafe(engine: Engine, lot: LotParcel): Vec2D[] {
    if (engine.lotManager && typeof engine.lotManager.getLotCorners2D === 'function') {
      return engine.lotManager.getLotCorners2D(lot);
    }
    if (lot.polygon && lot.polygon.length >= 3) {
      return lot.polygon;
    }
    const hw = lot.width * 0.5;
    const hl = lot.length * 0.5;
    return [
      { x: lot.position.x - hw, y: lot.position.z - hl },
      { x: lot.position.x + hw, y: lot.position.z - hl },
      { x: lot.position.x + hw, y: lot.position.z + hl },
      { x: lot.position.x - hw, y: lot.position.z + hl },
    ];
  }

  /**
   * Computes minimum-area Oriented Bounding Box (OBB) around polygonPoints
   * and returns the principal axis so U is ALWAYS the longer axis (spanU >= spanV).
   */
  private static computePolygonOBB(poly: Vec2D[], centroid: Vec2D): {
    angleRad: number;
    uAxis: Vec2D;
    vAxis: Vec2D;
    uMin: number;
    uMax: number;
    vMin: number;
    vMax: number;
    localPoly: Vec2D[];
  } {
    const candidateAngles: number[] = [0, Math.PI * 0.5];
    const step = Math.max(1, Math.floor(poly.length / 20));
    for (let i = 0; i < poly.length; i += step) {
      const a = poly[i];
      const b = poly[(i + 1) % poly.length];
      const dx = b.x - a.x;
      const dy = b.y - a.y;
      if (dx * dx + dy * dy > 1e-4) {
        candidateAngles.push(Math.atan2(dy, dx));
      }
    }

    let bestAngle = 0;
    let bestArea = Infinity;
    let bestBounds = { uMin: -10, uMax: 10, vMin: -10, vMax: 10 };

    for (const ang of candidateAngles) {
      const ca = Math.cos(ang);
      const sa = Math.sin(ang);
      let uMin = Infinity,
        uMax = -Infinity,
        vMin = Infinity,
        vMax = -Infinity;
      for (const p of poly) {
        const dx = p.x - centroid.x;
        const dy = p.y - centroid.y;
        const u = dx * ca + dy * sa;
        const v = -dx * sa + dy * ca;
        if (u < uMin) uMin = u;
        if (u > uMax) uMax = u;
        if (v < vMin) vMin = v;
        if (v > vMax) vMax = v;
      }
      const area = (uMax - uMin) * (vMax - vMin);
      if (area < bestArea - 1e-3) {
        bestArea = area;
        bestAngle = ang;
        bestBounds = { uMin, uMax, vMin, vMax };
      }
    }

    // Orient U as the long axis (spanU >= spanV)
    if (bestBounds.vMax - bestBounds.vMin > bestBounds.uMax - bestBounds.uMin + 1e-3) {
      bestAngle += Math.PI * 0.5;
    }

    // Keep angle normalized cleanly in (-PI/2, PI/2] for predictable left-to-right sweep
    while (bestAngle <= -Math.PI * 0.5) bestAngle += Math.PI;
    while (bestAngle > Math.PI * 0.5) bestAngle -= Math.PI;

    const ca = Math.cos(bestAngle);
    const sa = Math.sin(bestAngle);
    const uAxis: Vec2D = { x: ca, y: sa };
    const vAxis: Vec2D = { x: -sa, y: ca };
    let uMin = Infinity,
      uMax = -Infinity,
      vMin = Infinity,
      vMax = -Infinity;
    const localPoly: Vec2D[] = [];

    for (const p of poly) {
      const dx = p.x - centroid.x;
      const dy = p.y - centroid.y;
      const u = dx * ca + dy * sa;
      const v = -dx * sa + dy * ca;
      localPoly.push({ x: u, y: v });
      if (u < uMin) uMin = u;
      if (u > uMax) uMax = u;
      if (v < vMin) vMin = v;
      if (v > vMax) vMax = v;
    }

    return {
      angleRad: bestAngle,
      uAxis,
      vAxis,
      uMin,
      uMax,
      vMin,
      vMax,
      localPoly,
    };
  }

  private static decimatePolygonPoints(pts: Vec2D[], maxPts: number = 32): Vec2D[] {
    if (pts.length <= maxPts) return pts;
    const step = pts.length / maxPts;
    const out: Vec2D[] = [];
    for (let i = 0; i < maxPts; i++) {
      out.push(pts[Math.floor(i * step)]);
    }
    return out;
  }

  private static sampleCubic2D(p0: Vec2D, p1: Vec2D, p2: Vec2D, p3: Vec2D, t: number): Vec2D {
    const u = 1 - t;
    const uu = u * u;
    const tt = t * t;
    return {
      x: u * uu * p0.x + 3 * uu * t * p1.x + 3 * u * tt * p2.x + t * tt * p3.x,
      y: u * uu * p0.y + 3 * uu * t * p1.y + 3 * u * tt * p2.y + t * tt * p3.y,
    };
  }

  private static computePolylineLength2D(pts: Vec2D[]): number {
    let total = 0;
    for (let i = 0; i < pts.length - 1; i++) {
      total += Math.hypot(pts[i + 1].x - pts[i].x, pts[i + 1].y - pts[i].y);
    }
    return total;
  }

  private static projectPointToSegment2D(p: Vec2D, a: Vec2D, b: Vec2D): { point: Vec2D; distSq: number } {
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const lenSq = dx * dx + dy * dy;
    let t = 0;
    if (lenSq > 1e-6) {
      t = THREE.MathUtils.clamp(((p.x - a.x) * dx + (p.y - a.y) * dy) / lenSq, 0, 1);
    }
    const proj = { x: a.x + dx * t, y: a.y + dy * t };
    const ex = p.x - proj.x;
    const ey = p.y - proj.y;
    return { point: proj, distSq: ex * ex + ey * ey };
  }

  private static pointToSegmentDistSq2D(
    px: number,
    py: number,
    ax: number,
    ay: number,
    bx: number,
    by: number
  ): number {
    const dx = bx - ax;
    const dy = by - ay;
    const lenSq = dx * dx + dy * dy;
    let t = 0;
    if (lenSq > 1e-6) {
      t = ((px - ax) * dx + (py - ay) * dy) / lenSq;
      if (t < 0) t = 0;
      else if (t > 1) t = 1;
    }
    const ex = px - (ax + dx * t);
    const ey = py - (ay + dy * t);
    return ex * ex + ey * ey;
  }

  /**
   * Pure 2D Real-Time Subdivision Layout Calculator (< 1.5 ms, 0 Mesh/Scene allocations).
   * Used both by ZoneTool live drag preview (Stage 3) and Dept. of Planning 3D district builder (Stage 4).
   */
  public static computeSubdivisionLayout(
    rawPolygonPoints: Vec2D[],
    options: SubdivisionLayoutOptions = {}
  ): SubdivisionLayoutPreview {
    const resolved: DistrictZoningOptions = { ...DEFAULT_DISTRICT_OPTIONS, ...options };
    const zoneType: ZoneType = options.zoneType ?? 'residential';
    const polygonPoints = this.decimatePolygonPoints(rawPolygonPoints || [], 32);

    if (!polygonPoints || polygonPoints.length < 3) {
      return {
        streetCorridors: [],
        parcelLots: [],
        unitCount: 0,
        areaM2: 0,
        principalAngleRad: 0,
        obbWidth: 0,
        obbDepth: 0,
        superblockParkCore: null,
      };
    }

    const { areaM2, centroid } = this.computePolygonStats(polygonPoints);
    if (areaM2 < 80 || zoneType === 'parking_lot') {
      return {
        streetCorridors: [],
        parcelLots: [],
        unitCount: 0,
        areaM2,
        principalAngleRad: 0,
        obbWidth: 0,
        obbDepth: 0,
        superblockParkCore: null,
      };
    }

    const obb = this.computePolygonOBB(polygonPoints, centroid);
    const spanU = obb.uMax - obb.uMin;
    const spanV = obb.vMax - obb.vMin;
    const localToWorld = (u: number, v: number): Vec2D => ({
      x: centroid.x + u * obb.uAxis.x + v * obb.vAxis.x,
      y: centroid.y + u * obb.uAxis.y + v * obb.vAxis.y,
    });
    const worldToLocal = (wx: number, wy: number): Vec2D => {
      const dx = wx - centroid.x;
      const dy = wy - centroid.y;
      return {
        x: dx * obb.uAxis.x + dy * obb.uAxis.y,
        y: dx * obb.vAxis.x + dy * obb.vAxis.y,
      };
    };

    const blockMeters = BLOCK_SIZE_METERS[resolved.blockSize] || 50;
    const roadType: RoadType =
      resolved.lotDensity === 'compact' && spanU < 42 && spanV < 42 ? 'alley' : 'local';
    const roadProfile = ROAD_PROFILES[roadType];
    const roadWidth = roadProfile.width;
    const roadHalfCorridor = roadProfile.width * 0.5 + (roadProfile.sidewalkWidth || 0);

    const densitySpec = LOT_DENSITY_SPECS[resolved.lotDensity];
    const targetW =
      resolved.lotDensity === 'compact'
        ? 8.0
        : resolved.lotDensity === 'roomy'
        ? 13.0
        : 19.0;
    const baseLotD = THREE.MathUtils.clamp(densitySpec.defaultDepth, 16.0, 24.0);

    // Closest existing city road connection probe (< 40m)
    let nearestExistingRoadPt: Vec2D | null = null;
    let nearestExistingRoadDist = Infinity;
    const existingRoads = options.existingRoads;
    if (existingRoads && existingRoads.length > 0) {
      // Sample polygon vertices & midpoints to find nearest city road point within 40m
      const boundarySamples: Vec2D[] = [centroid];
      for (let i = 0; i < polygonPoints.length; i++) {
        const a = polygonPoints[i];
        const b = polygonPoints[(i + 1) % polygonPoints.length];
        boundarySamples.push(a, { x: (a.x + b.x) * 0.5, y: (a.y + b.y) * 0.5 });
      }
      for (const road of existingRoads) {
        for (const sPt of boundarySamples) {
          const proj = this.projectPointToSegment2D(sPt, road.start, road.end);
          const dist = Math.sqrt(proj.distSq);
          if (dist < nearestExistingRoadDist) {
            nearestExistingRoadDist = dist;
            nearestExistingRoadPt = proj.point;
          }
        }
      }
      if (nearestExistingRoadDist >= 40.0) {
        nearestExistingRoadPt = null;
      }
    }

    const isSegInsidePoly = (aW: Vec2D, bW: Vec2D, steps = 5): boolean => {
      for (let i = 0; i <= steps; i++) {
        const t = i / steps;
        const pt = {
          x: aW.x + (bW.x - aW.x) * t,
          y: aW.y + (bW.y - aW.y) * t,
        };
        if (!PolygonMath.isPointInPolygon(pt, polygonPoints)) return false;
      }
      return true;
    };

    const streetCorridors: SubdivisionStreetCorridor[] = [];
    let superblockParkCore: Vec2D[] | null = null;
    const culDeSacCenterNodes: Array<{ center: Vec2D; outerRadius: number }> = [];
    let adaptedLotD = baseLotD;

    const pushCorridorIfValid = (
      startW: Vec2D,
      endW: Vec2D,
      corridorType: RoadType = roadType,
      cpsW?: Vec2D[],
      extra?: Partial<SubdivisionStreetCorridor>
    ): boolean => {
      const len = cpsW
        ? Math.hypot(endW.x - startW.x, endW.y - startW.y) + 2
        : Math.hypot(endW.x - startW.x, endW.y - startW.y);
      if (len < 7.5) return false;
      if (!extra?.isExternalConnector) {
        if (cpsW && cpsW.length >= 4) {
          for (const t of [0.15, 0.35, 0.5, 0.65, 0.85]) {
            if (!PolygonMath.isPointInPolygon(this.sampleCubic2D(cpsW[0], cpsW[1], cpsW[2], cpsW[3], t), polygonPoints)) {
              return false;
            }
          }
        } else if (!isSegInsidePoly(startW, endW, 5)) {
          return false;
        }
      }
      const prof = ROAD_PROFILES[corridorType] || roadProfile;
      streetCorridors.push({
        start: startW,
        end: endW,
        controlPoints: cpsW,
        width: prof.width,
        type: corridorType,
        isPedestrian: corridorType === 'pedestrian',
        ...extra,
      });
      return true;
    };

    // ---------------------------------------------------------------------
    // 1. Contextual Dept. of Planning Street Network in OBB Local Frame
    // ---------------------------------------------------------------------
    if (resolved.topology === 'grid') {
      // Back-to-back parcel pitch: 2 * adaptedD + 2 * roadHalfCorridor
      const rawBlockPitch = Math.max(36, blockMeters);
      const minDoubleRowPitch = 2 * 16.0 + roadHalfCorridor * 2 + 1.0;
      const maxDoubleRowPitch = 2 * 24.0 + roadHalfCorridor * 2;
      const effectivePitchV =
        resolved.blockSize === 'small'
          ? Math.max(36, minDoubleRowPitch)
          : Math.min(Math.max(minDoubleRowPitch, rawBlockPitch), maxDoubleRowPitch);

      const minOuterBand = roadHalfCorridor + 16.5;
      const minMultiStreetSpanV = minOuterBand * 2 + roadHalfCorridor * 2 + 16.5;
      const vLines: number[] = [];
      if (spanV >= minMultiStreetSpanV) {
        // Place parallel streets every effectivePitchV while leaving outer bands (>= 16m lot depth)
        const minBandEdge = Math.min(24, Math.max(minOuterBand, spanV * 0.22));
        const innerSpanV = Math.max(0, spanV - minBandEdge * 2);
        let countV = Math.max(2, Math.floor(innerSpanV / effectivePitchV) + 1);
        while (countV > 2 && innerSpanV / (countV - 1) - roadHalfCorridor * 2 < 32.0) {
          countV--;
        }
        const stepV = countV > 1 ? innerSpanV / (countV - 1) : 0;
        for (let i = 0; i < countV; i++) {
          vLines.push(obb.vMin + minBandEdge + i * stepV);
        }
        // Adapt parcel depth to touch cleanly back-to-back between parallel streets (16m-24m)
        if (countV >= 2) {
          const bandBetween = stepV - roadHalfCorridor * 2;
          if (bandBetween >= 32) {
            adaptedLotD = THREE.MathUtils.clamp(bandBetween * 0.5, 16.0, 24.0);
          } else {
            adaptedLotD = THREE.MathUtils.clamp(Math.min(bandBetween - 0.8, baseLotD), 16.0, 20.0);
          }
        }
      } else {
        // Compact/medium strip: single central axis avenue along long direction (two deep contiguous rows)
        vLines.push((obb.vMin + obb.vMax) * 0.5);
        const availSide = (spanV - roadHalfCorridor * 2 - 1.0) * 0.5;
        adaptedLotD = availSide >= 16.0
          ? THREE.MathUtils.clamp(availSide, 16.0, 22.0)
          : THREE.MathUtils.clamp(availSide, 11.0, 16.0);
      }

      const clippedUByV: Array<{ v: number; spans: Array<[number, number]> }> = [];
      for (const v of vLines) {
        const spans = this.clipHorizontalRayToPolygonIntervals(v, obb.localPoly, 8.0);
        if (spans.length > 0) {
          clippedUByV.push({ v, spans });
          for (const [u0, u1] of spans) {
            pushCorridorIfValid(localToWorld(u0, v), localToWorld(u1, v), roadType);
          }
        }
      }

      // Cross-connectors between parallel avenues spaced by blockMeters (closed residential blocks, NEVER giant roundabouts!)
      if (clippedUByV.length >= 2) {
        const crossCols = Math.max(2, Math.min(5, Math.floor(spanU / blockMeters) + 1));
        const crossInsetU = Math.min(12, spanU * 0.14);
        const uSpanAvail = Math.max(12, spanU - crossInsetU * 2);
        const uStep = crossCols > 1 ? uSpanAvail / (crossCols - 1) : 0;

        for (let c = 0; c < crossCols; c++) {
          const u = crossCols === 1 ? (obb.uMin + obb.uMax) * 0.5 : obb.uMin + crossInsetU + c * uStep;
          const vMinSpan = clippedUByV[0].v;
          const vMaxSpan = clippedUByV[clippedUByV.length - 1].v;
          const vSpans = this.clipVerticalRayToPolygonIntervals(u, obb.localPoly, 8.0);
          for (const [va, vb] of vSpans) {
            const clampedA = Math.max(va, vMinSpan);
            const clampedB = Math.min(vb, vMaxSpan);
            if (clampedB - clampedA >= 8.0) {
              pushCorridorIfValid(localToWorld(u, clampedA), localToWorld(u, clampedB), roadType);
            }
          }
        }
      }

      if (streetCorridors.length === 0) {
        const midV = (obb.vMin + obb.vMax) * 0.5;
        const spans = this.clipHorizontalRayToPolygonIntervals(midV, obb.localPoly, 6.0);
        for (const [u0, u1] of spans) {
          pushCorridorIfValid(localToWorld(u0, midV), localToWorld(u1, midV), roadType);
        }
      }
    } else if (resolved.topology === 'curvy') {
      // 1 or 2 gentle S-curve avenues flowing smoothly along the OBB long principal axis (NO roundabouts!)
      const useTwoLanes = spanV >= 64;
      const laneVs = useTwoLanes
        ? [
            (obb.vMin + obb.vMax) * 0.5 - Math.min(blockMeters * 0.48, spanV * 0.24),
            (obb.vMin + obb.vMax) * 0.5 + Math.min(blockMeters * 0.48, spanV * 0.24),
          ]
        : [(obb.vMin + obb.vMax) * 0.5];

      if (useTwoLanes) {
        const gapV = Math.abs(laneVs[1] - laneVs[0]) - roadHalfCorridor * 2;
        if (gapV >= 30) {
          adaptedLotD = THREE.MathUtils.clamp(gapV * 0.5, 16.0, 24.0);
        }
      }

      for (let idx = 0; idx < laneVs.length; idx++) {
        const baseV = laneVs[idx];
        const spans = this.clipHorizontalRayToPolygonIntervals(baseV, obb.localPoly, 10.0);
        for (const [u0, u1] of spans) {
          const uSpan = u1 - u0;
          if (uSpan < 10) continue;
          const sign = idx % 2 === 0 ? 1 : -1;
          const p0W = localToWorld(u0, baseV);
          const p3W = localToWorld(u1, baseV);
          let amp = Math.min(spanV * 0.16, Math.max(4.5, uSpan * 0.13));
          let placed = false;

          for (let attempt = 0; attempt < 5; attempt++) {
            const cp1W = localToWorld(u0 + uSpan * 0.33, THREE.MathUtils.clamp(baseV + sign * amp, obb.vMin + 3, obb.vMax - 3));
            const cp2W = localToWorld(u0 + uSpan * 0.67, THREE.MathUtils.clamp(baseV - sign * amp, obb.vMin + 3, obb.vMax - 3));
            if (pushCorridorIfValid(p0W, p3W, roadType, [p0W, cp1W, cp2W, p3W])) {
              placed = true;
              break;
            }
            amp *= 0.5;
          }
          if (!placed) {
            const cp1Flat = localToWorld(u0 + uSpan * 0.33, baseV);
            const cp2Flat = localToWorld(u0 + uSpan * 0.67, baseV);
            pushCorridorIfValid(p0W, p3W, roadType, [p0W, cp1Flat, cp2Flat, p3W]);
          }
        }
      }
    } else if (resolved.topology === 'cul_de_sac') {
      // Single entry road from nearest side ending in ONE proportional turnaround (outer radius 7.5m)
      const culOuterRadius = 7.5;
      const vCenter = (obb.vMin + obb.vMax) * 0.5;
      let spans = this.clipHorizontalRayToPolygonIntervals(vCenter, obb.localPoly, 10.0);
      if (spans.length === 0) {
        // Concave polygon fallback: try shifted V lines
        for (const dv of [-0.18, 0.18, -0.3, 0.3]) {
          spans = this.clipHorizontalRayToPolygonIntervals(vCenter + spanV * dv, obb.localPoly, 10.0);
          if (spans.length > 0) break;
        }
      }

      if (spans.length > 0) {
        // Pick longest interior chord
        spans.sort((a, b) => (b[1] - b[0]) - (a[1] - a[0]));
        const [uA, uB] = spans[0];
        const segV =
          this.clipHorizontalRayToPolygonIntervals(vCenter, obb.localPoly, 10.0).length > 0
            ? vCenter
            : (() => {
                for (const dv of [-0.18, 0.18, -0.3, 0.3]) {
                  const testV = vCenter + spanV * dv;
                  if (this.clipHorizontalRayToPolygonIntervals(testV, obb.localPoly, 10.0).length > 0) return testV;
                }
                return vCenter;
              })();

        // Enter from side closest to existing road if present, else uA
        let enterFromB = false;
        if (nearestExistingRoadPt) {
          const pAW = localToWorld(uA, segV);
          const pBW = localToWorld(uB, segV);
          const dA = Math.hypot(pAW.x - nearestExistingRoadPt.x, pAW.y - nearestExistingRoadPt.y);
          const dB = Math.hypot(pBW.x - nearestExistingRoadPt.x, pBW.y - nearestExistingRoadPt.y);
          enterFromB = dB < dA;
        }

        const entryU = enterFromB ? uB : uA;
        const farU = enterFromB ? uA : uB;
        const dirSign = farU >= entryU ? 1 : -1;
        const chordLen = Math.abs(farU - entryU);
        const tipClearance = Math.min(chordLen * 0.32, culOuterRadius + Math.min(10, adaptedLotD * 0.45));
        let tipU = farU - dirSign * tipClearance;

        const isBulbInside = (centerW: Vec2D, r = culOuterRadius * 0.72): boolean =>
          PolygonMath.isPointInPolygon(centerW, polygonPoints) &&
          PolygonMath.isPointInPolygon({ x: centerW.x + r, y: centerW.y }, polygonPoints) &&
          PolygonMath.isPointInPolygon({ x: centerW.x - r, y: centerW.y }, polygonPoints) &&
          PolygonMath.isPointInPolygon({ x: centerW.x, y: centerW.y + r }, polygonPoints) &&
          PolygonMath.isPointInPolygon({ x: centerW.x, y: centerW.y - r }, polygonPoints);

        // Step inward slightly if tip bulb touches concave edge
        for (let step = 0; step < 4; step++) {
          const candTip = localToWorld(tipU, segV);
          if (isBulbInside(candTip)) break;
          tipU -= dirSign * 4.0;
        }

        const startW = localToWorld(entryU, segV);
        const tipW = localToWorld(tipU, segV);
        if (Math.hypot(tipW.x - startW.x, tipW.y - startW.y) >= 8.0) {
          if (
            pushCorridorIfValid(startW, tipW, roadType, undefined, {
              isCulDeSacBulb: true,
              culDeSacCenter: tipW,
              culDeSacOuterRadius: culOuterRadius,
            })
          ) {
            culDeSacCenterNodes.push({ center: tipW, outerRadius: culOuterRadius });
          }
        }
      }
    } else if (resolved.topology === 'superblock') {
      // Inner perimeter loop road hugging polygon edge + large central shared green park & pedestrian walks
      const loopInset = Math.min(8.5, Math.max(roadHalfCorridor + 1.0, Math.min(spanU, spanV) * 0.08));
      const lu0 = obb.uMin + loopInset;
      const lu1 = obb.uMax - loopInset;
      const lv0 = obb.vMin + loopInset;
      const lv1 = obb.vMax - loopInset;

      const nw = localToWorld(lu0, lv0);
      const ne = localToWorld(lu1, lv0);
      const se = localToWorld(lu1, lv1);
      const sw = localToWorld(lu0, lv1);

      const obbLoopFits =
        lu1 - lu0 >= 22 &&
        lv1 - lv0 >= 22 &&
        isSegInsidePoly(nw, ne) &&
        isSegInsidePoly(ne, se) &&
        isSegInsidePoly(se, sw) &&
        isSegInsidePoly(sw, nw);

      if (obbLoopFits) {
        pushCorridorIfValid(nw, ne, roadType);
        pushCorridorIfValid(ne, se, roadType);
        pushCorridorIfValid(se, sw, roadType);
        pushCorridorIfValid(sw, nw, roadType);

        const parkBelt = roadHalfCorridor + 1.0 + adaptedLotD + 1.5;
        const cu0 = lu0 + parkBelt;
        const cu1 = lu1 - parkBelt;
        const cv0 = lv0 + parkBelt;
        const cv1 = lv1 - parkBelt;
        const uMid = (lu0 + lu1) * 0.5;
        const vMid = (lv0 + lv1) * 0.5;

        if (cu1 - cu0 >= 12 && cv1 - cv0 >= 10) {
          superblockParkCore = [
            localToWorld(cu0, cv0),
            localToWorld(cu1, cv0),
            localToWorld(cu1, cv1),
            localToWorld(cu0, cv1),
          ];
          pushCorridorIfValid(localToWorld(cu0, vMid), localToWorld(cu1, vMid), 'pedestrian');
          if (cv1 - cv0 >= 18) {
            pushCorridorIfValid(localToWorld(uMid, cv0), localToWorld(uMid, cv1), 'pedestrian');
          }
        } else {
          const halfParkV = Math.max(4.5, Math.min(10, (lv1 - lv0) * 0.16));
          const halfParkU = Math.max(6.0, (lu1 - lu0) * 0.28);
          superblockParkCore = [
            localToWorld(uMid - halfParkU, vMid - halfParkV),
            localToWorld(uMid + halfParkU, vMid - halfParkV),
            localToWorld(uMid + halfParkU, vMid + halfParkV),
            localToWorld(uMid - halfParkU, vMid + halfParkV),
          ];
          pushCorridorIfValid(localToWorld(uMid - halfParkU, vMid), localToWorld(uMid + halfParkU, vMid), 'pedestrian');
        }
      } else {
        // Concave / Freehand / L-shaped fallback: polygon-inset loop strictly inside polygonPoints
        const insetScale = THREE.MathUtils.clamp(1.0 - (loopInset * 2) / Math.max(24, Math.min(spanU, spanV)), 0.55, 0.85);
        const insetLoop: Vec2D[] = [];
        for (const p of polygonPoints) {
          const cand = {
            x: centroid.x + (p.x - centroid.x) * insetScale,
            y: centroid.y + (p.y - centroid.y) * insetScale,
          };
          if (PolygonMath.isPointInPolygon(cand, polygonPoints)) {
            insetLoop.push(cand);
          }
        }
        let addedSegs = 0;
        if (insetLoop.length >= 3) {
          for (let i = 0; i < insetLoop.length; i++) {
            const a = insetLoop[i];
            const b = insetLoop[(i + 1) % insetLoop.length];
            if (pushCorridorIfValid(a, b, roadType)) addedSegs++;
          }
        }
        if (addedSegs === 0) {
          const midV = (obb.vMin + obb.vMax) * 0.5;
          for (const [s0, s1] of this.clipHorizontalRayToPolygonIntervals(midV, obb.localPoly, 8.0)) {
            pushCorridorIfValid(localToWorld(s0, midV), localToWorld(s1, midV), roadType);
          }
        }
        const midV = (obb.vMin + obb.vMax) * 0.5;
        const pedSpans = this.clipHorizontalRayToPolygonIntervals(midV, obb.localPoly, 10.0);
        if (pedSpans.length > 0) {
          const pu0 = THREE.MathUtils.lerp(pedSpans[0][0], pedSpans[0][1], 0.28);
          const pu1 = THREE.MathUtils.lerp(pedSpans[0][0], pedSpans[0][1], 0.72);
          pushCorridorIfValid(localToWorld(pu0, midV), localToWorld(pu1, midV), 'pedestrian');
          const coreHalfV = Math.max(4.5, Math.min(9, spanV * 0.14));
          superblockParkCore = [
            localToWorld(pu0, midV - coreHalfV),
            localToWorld(pu1, midV - coreHalfV),
            localToWorld(pu1, midV + coreHalfV),
            localToWorld(pu0, midV + coreHalfV),
          ];
        }
      }
    }

    // Attach connector street to nearest city road if zone boundary is within < 40m
    if (nearestExistingRoadPt && nearestExistingRoadDist < 40.0 && streetCorridors.length > 0) {
      let bestInternalAnchor: Vec2D | null = null;
      let bestDistSq = Infinity;
      for (const sc of streetCorridors) {
        if (sc.isPedestrian) continue;
        if (sc.controlPoints && sc.controlPoints.length >= 4) {
          let prev = sc.controlPoints[0];
          for (let s = 1; s <= 12; s++) {
            const cur = this.sampleCubic2D(
              sc.controlPoints[0],
              sc.controlPoints[1],
              sc.controlPoints[2],
              sc.controlPoints[3],
              s / 12
            );
            const proj = this.projectPointToSegment2D(nearestExistingRoadPt, prev, cur);
            if (proj.distSq < bestDistSq) {
              bestDistSq = proj.distSq;
              bestInternalAnchor = proj.point;
            }
            prev = cur;
          }
        } else {
          const proj = this.projectPointToSegment2D(nearestExistingRoadPt, sc.start, sc.end);
          if (proj.distSq < bestDistSq) {
            bestDistSq = proj.distSq;
            bestInternalAnchor = proj.point;
          }
        }
      }
      const distMeters = Math.sqrt(bestDistSq);
      if (bestInternalAnchor && distMeters >= 4.0) {
        pushCorridorIfValid(bestInternalAnchor, nearestExistingRoadPt, roadType, undefined, {
          isExternalConnector: true,
        });
      }
    }

    // ---------------------------------------------------------------------
    // 2. Back-to-Back Contiguous Parcel Subdivision Along Street Corridors
    // ---------------------------------------------------------------------
    const parcelLots: SubdivisionParcelLot[] = [];
    const parcelCos: number[] = [];
    const parcelSin: number[] = [];
    const probePt: Vec2D = { x: 0, y: 0 };
    const rule = ZONE_RULES[zoneType];
    const sideGSB = resolved.lotDensity === 'compact' ? Math.min(1.0, rule.minGSBSide) : rule.minGSBSide;
    const frontGSB = rule.minGSBFront || 3.0;
    const rearGSB = rule.minGSBRear || 2.0;

    // Fast segment distance check against vehicular road corridors
    const vehicularCorridors = streetCorridors.filter((c) => !c.isPedestrian);
    const sampledCorridors = vehicularCorridors.map((sc) => {
      const segs: Array<{ a: Vec2D; b: Vec2D }> = [];
      let minX = Infinity;
      let maxX = -Infinity;
      let minY = Infinity;
      let maxY = -Infinity;
      const pushSeg = (a: Vec2D, b: Vec2D) => {
        segs.push({ a, b });
        if (a.x < minX) minX = a.x;
        if (b.x < minX) minX = b.x;
        if (a.x > maxX) maxX = a.x;
        if (b.x > maxX) maxX = b.x;
        if (a.y < minY) minY = a.y;
        if (b.y < minY) minY = b.y;
        if (a.y > maxY) maxY = a.y;
        if (b.y > maxY) maxY = b.y;
      };
      if (sc.controlPoints && sc.controlPoints.length >= 4) {
        let prev = sc.controlPoints[0];
        for (let s = 1; s <= 10; s++) {
          const cur = this.sampleCubic2D(sc.controlPoints[0], sc.controlPoints[1], sc.controlPoints[2], sc.controlPoints[3], s / 10);
          pushSeg(prev, cur);
          prev = cur;
        }
      } else {
        pushSeg(sc.start, sc.end);
      }
      return { segs, minX, maxX, minY, maxY };
    });

    const pointHitsRoadXY = (px: number, py: number, extraPad: number = 0.25): boolean => {
      const halfClear = roadHalfCorridor + extraPad;
      const halfClearSq = halfClear * halfClear;
      for (let ci = 0; ci < sampledCorridors.length; ci++) {
        const sc = sampledCorridors[ci];
        if (
          px < sc.minX - halfClear ||
          px > sc.maxX + halfClear ||
          py < sc.minY - halfClear ||
          py > sc.maxY + halfClear
        ) {
          continue;
        }
        const segs = sc.segs;
        for (let si = 0; si < segs.length; si++) {
          const seg = segs[si];
          if (this.pointToSegmentDistSq2D(px, py, seg.a.x, seg.a.y, seg.b.x, seg.b.y) < halfClearSq) {
            return true;
          }
        }
      }
      return false;
    };

    const overlapsParcel = (
      cx: number,
      cz: number,
      hw: number,
      hl: number,
      cosR: number,
      sinR: number
    ): boolean => {
      const checkRadius = Math.max(targetW, adaptedLotD) * 1.15;
      const checkRadiusSq = checkRadius * checkRadius;
      // Exact zero-allocation 2D OBB SAT (shrunk slightly by 0.94 so touching back-to-back/side-by-side 0m boundaries are permitted)
      const uxA = cosR;
      const uzA = -sinR;
      const vxA = sinR;
      const vzA = cosR;
      const sHwA = hw * 0.92;
      const sHlA = hl * 0.92;

      for (let i = 0; i < parcelLots.length; i++) {
        const existing = parcelLots[i];
        const dx = existing.center.x - cx;
        const dz = existing.center.y - cz;
        const dSq = dx * dx + dz * dz;
        if (dSq > checkRadiusSq) continue;

        const eCos = parcelCos[i];
        const eSin = parcelSin[i];
        const uxB = eCos;
        const uzB = -eSin;
        const vxB = eSin;
        const vzB = eCos;
        const sHwB = existing.width * 0.46;
        const sHlB = existing.depth * 0.46;

        if (Math.abs(dx * uxA + dz * uzA) >= sHwA + Math.abs(uxA * uxB + uzA * uzB) * sHwB + Math.abs(uxA * vxB + uzA * vzB) * sHlB) continue;
        if (Math.abs(dx * vxA + dz * vzA) >= sHlA + Math.abs(vxA * uxB + vzA * uzB) * sHwB + Math.abs(vxA * vxB + vzA * vzB) * sHlB) continue;
        if (Math.abs(dx * uxB + dz * uzB) >= sHwB + Math.abs(uxB * uxA + uzB * uzA) * sHwA + Math.abs(uxB * vxA + uzB * vzA) * sHlA) continue;
        if (Math.abs(dx * vxB + dz * vzB) >= sHlB + Math.abs(vxB * uxA + vzB * uzA) * sHwA + Math.abs(vxB * vxA + vzB * vzA) * sHlA) continue;
        return true;
      }
      return false;
    };

    const tryPushParcel = (
      cx: number,
      cz: number,
      w: number,
      d: number,
      outNormalX: number,
      outNormalZ: number
    ): boolean => {
      probePt.x = cx;
      probePt.y = cz;
      if (!PolygonMath.isPointInPolygon(probePt, polygonPoints)) return false;
      if (superblockParkCore && PolygonMath.isPointInPolygon(probePt, superblockParkCore)) return false;
      if (pointHitsRoadXY(cx, cz, 0.15)) return false;
      const minCenterSq = (Math.min(w, d) * 0.72) ** 2;
      for (let i = 0; i < parcelLots.length; i++) {
        const existing = parcelLots[i];
        const dx = cx - existing.center.x;
        const dy = cz - existing.center.y;
        if (dx * dx + dy * dy < minCenterSq) return false;
      }

      const frontAngle = Math.atan2(outNormalX, outNormalZ);
      const cosR = Math.cos(frontAngle);
      const sinR = Math.sin(frontAngle);
      const hw = w * 0.5;
      const hl = d * 0.5;
      if (overlapsParcel(cx, cz, hw, hl, cosR, sinR)) return false;

      // C0 rear-left, C1 rear-right, C2 front-right, C3 front-left (Edge C2->C3 faces road!)
      const hwCos = hw * cosR;
      const hwSin = hw * sinR;
      const hlSin = hl * sinR;
      const hlCos = hl * cosR;
      const c0x = cx - hwCos - hlSin;
      const c0y = cz + hwSin - hlCos;
      const c1x = cx + hwCos - hlSin;
      const c1y = cz - hwSin - hlCos;
      const c2x = cx + hwCos + hlSin;
      const c2y = cz - hwSin + hlCos;
      const c3x = cx - hwCos + hlSin;
      const c3y = cz + hwSin + hlCos;

      // Verify slightly inset boundary corners stay clear of roads & exterior boundary (rejecting < 4m pinch necks)
      let insideCornerCount = 0;
      for (let ci = 0; ci < 4; ci++) {
        const kx = ci === 0 ? c0x : ci === 1 ? c1x : ci === 2 ? c2x : c3x;
        const ky = ci === 0 ? c0y : ci === 1 ? c1y : ci === 2 ? c2y : c3y;
        const px = kx + (cx - kx) * 0.06;
        const py = ky + (cz - ky) * 0.06;
        if (pointHitsRoadXY(px, py, 0.15)) return false;
        probePt.x = kx + (cx - kx) * 0.22;
        probePt.y = ky + (cz - ky) * 0.22;
        if (PolygonMath.isPointInPolygon(probePt, polygonPoints)) {
          insideCornerCount++;
        }
      }
      if (insideCornerCount < 3) return false;

      for (let bi = 0; bi < culDeSacCenterNodes.length; bi++) {
        const bulb = culDeSacCenterNodes[bi];
        const bdx = cx - bulb.center.x;
        const bdz = cz - bulb.center.y;
        const maxBulbDist = bulb.outerRadius + d * 0.45;
        if (bdx * bdx + bdz * bdz < maxBulbDist * maxBulbDist) {
          const minBulbClear = bulb.outerRadius - 0.15;
          const minBulbClearSq = minBulbClear * minBulbClear;
          for (let ci = 0; ci < 4; ci++) {
            const kx = ci === 0 ? c0x : ci === 1 ? c1x : ci === 2 ? c2x : c3x;
            const ky = ci === 0 ? c0y : ci === 1 ? c1y : ci === 2 ? c2y : c3y;
            const sx = kx + (cx - kx) * 0.06 - bulb.center.x;
            const sy = ky + (cz - ky) * 0.06 - bulb.center.y;
            if (sx * sx + sy * sy < minBulbClearSq) {
              return false;
            }
          }
        }
      }

      const center: Vec2D = { x: cx, y: cz };
      const corners = [
        new THREE.Vector2(c0x, c0y),
        new THREE.Vector2(c1x, c1y),
        new THREE.Vector2(c2x, c2y),
        new THREE.Vector2(c3x, c3y),
      ];
      const toWorldV2 = (lx: number, lz: number): THREE.Vector2 =>
        new THREE.Vector2(cx + lx * cosR + lz * sinR, cz - lx * sinR + lz * cosR);

      // Compute deterministic GSB + KDB + setback jitter house footprint preview
      const idx = parcelLots.length;
      const jitterM = ((idx * 37 + 11) % 16) / 10; // +0.0m .. +1.5m
      const grassColorHex = DISTRICT_GRASS_PALETTE[(idx + Math.abs(Math.round(cx + cz))) % DISTRICT_GRASS_PALETTE.length];

      const maxFootW = Math.max(3.6, w - sideGSB * 2);
      const maxFootD = Math.max(3.6, d - frontGSB - rearGSB);
      const maxKdbArea = (w * d * Math.min(rule.maxKDB - 2, densitySpec.targetKDB)) / 100;
      let fpW = Math.min(maxFootW, w * 0.72);
      let fpD = Math.min(maxFootD, d * 0.48);
      if (fpW * fpD > maxKdbArea) {
        const sc = Math.sqrt(maxKdbArea / Math.max(1, fpW * fpD));
        fpW = Math.max(3.5, fpW * sc);
        fpD = Math.max(3.5, fpD * sc);
      }
      const maxFrontOff = Math.max(0, maxFootD - fpD);
      const effJitter = Math.min(jitterM, maxFrontOff);
      // Local +Z faces road (hl). Center of house footprint sits behind frontGSB + effJitter
      const fpCenterZ = hl - frontGSB - effJitter - fpD * 0.5;
      const fhw = fpW * 0.5;
      const fhl = fpD * 0.5;
      const houseFootprint = [
        toWorldV2(-fhw, fpCenterZ - fhl),
        toWorldV2(fhw, fpCenterZ - fhl),
        toWorldV2(fhw, fpCenterZ + fhl),
        toWorldV2(-fhw, fpCenterZ + fhl),
      ];

      parcelCos.push(cosR);
      parcelSin.push(sinR);
      parcelLots.push({
        corners,
        houseFootprint,
        frontAngle,
        center,
        width: w,
        depth: d,
        grassColorHex,
        setbackJitterM: effJitter,
      });
      return true;
    };

    // Sweep along each internal vehicular corridor packing contiguous side-by-side lots (stepAlong = targetW)
    const stepAlong = targetW; // Contiguous 0m wasted side gap!
    const lotOffset = roadHalfCorridor + adaptedLotD * 0.5 + 0.35;

    for (const sc of vehicularCorridors) {
      if (sc.isExternalConnector) continue;
      const cps = sc.controlPoints && sc.controlPoints.length >= 4
        ? sc.controlPoints
        : [
            sc.start,
            { x: THREE.MathUtils.lerp(sc.start.x, sc.end.x, 0.33), y: THREE.MathUtils.lerp(sc.start.y, sc.end.y, 0.33) },
            { x: THREE.MathUtils.lerp(sc.start.x, sc.end.x, 0.67), y: THREE.MathUtils.lerp(sc.start.y, sc.end.y, 0.67) },
            sc.end,
          ];
      const segLen =
        sc.controlPoints && sc.controlPoints.length >= 4
          ? (() => {
              const pts: Vec2D[] = [];
              for (let k = 0; k <= 16; k++) pts.push(this.sampleCubic2D(cps[0], cps[1], cps[2], cps[3], k / 16));
              return this.computePolylineLength2D(pts);
            })()
          : Math.hypot(sc.end.x - sc.start.x, sc.end.y - sc.start.y);
      if (segLen < targetW + 1.0) continue;

      const startMargin = Math.min(segLen * 0.16, roadHalfCorridor + 1.8);
      const endMargin = sc.isCulDeSacBulb
        ? Math.min(segLen * 0.35, 7.8)
        : Math.min(segLen * 0.16, roadHalfCorridor + 1.8);
      let d = startMargin + targetW * 0.5;

      while (d <= segLen - endMargin - targetW * 0.5 + 0.05) {
        const t = THREE.MathUtils.clamp(d / segLen, 0.02, 0.98);
        const dt = Math.min(0.03, 1.0 / Math.max(segLen, 1));
        const p = this.sampleCubic2D(cps[0], cps[1], cps[2], cps[3], t);
        const pBack = this.sampleCubic2D(cps[0], cps[1], cps[2], cps[3], Math.max(0, t - dt));
        const pAhead = this.sampleCubic2D(cps[0], cps[1], cps[2], cps[3], Math.min(1, t + dt));
        let tx = pAhead.x - pBack.x;
        let tz = pAhead.y - pBack.y;
        const tLen = Math.hypot(tx, tz) || 1;
        tx /= tLen;
        tz /= tLen;
        const nx = -tz;
        const nz = tx;

        for (const side of [1, -1] as const) {
          const cx = p.x + nx * side * lotOffset;
          const cz = p.y + nz * side * lotOffset;
          tryPushParcel(cx, cz, targetW, adaptedLotD, -nx * side, -nz * side);
        }

        d += stepAlong;
      }
    }

    // Radial court parcels around the single proportional cul-de-sac turnaround bulb (outer radius 7.5m)
    for (const bulb of culDeSacCenterNodes) {
      const radialRadius = bulb.outerRadius + adaptedLotD * 0.5 + 0.45;
      const radialCount = resolved.lotDensity === 'compact' ? 7 : resolved.lotDensity === 'roomy' ? 5 : 4;
      for (let k = 0; k < radialCount; k++) {
        const angle = (k / radialCount) * Math.PI * 2;
        const cx = bulb.center.x + Math.cos(angle) * radialRadius;
        const cz = bulb.center.y + Math.sin(angle) * radialRadius;
        tryPushParcel(cx, cz, targetW, adaptedLotD, -Math.cos(angle), -Math.sin(angle));
      }
    }

    // Fallback OBB-aligned grid subdivision when polygon is compact / produces zero road-side parcels
    if (parcelLots.length === 0) {
      const usableU = Math.max(8, spanU - 3);
      const usableV = Math.max(8, spanV - 3);
      const cols = Math.max(1, Math.floor(usableU / targetW));
      const rows = Math.max(1, Math.floor(usableV / adaptedLotD));
      const cw = THREE.MathUtils.clamp(usableU / cols, densitySpec.minWidth, densitySpec.maxWidth);
      const cd = THREE.MathUtils.clamp(usableV / rows, 10, adaptedLotD);
      for (let c = 0; c < cols; c++) {
        for (let r = 0; r < rows; r++) {
          const lu = obb.uMin + 1.5 + (c + 0.5) * cw;
          const lv = obb.vMin + 1.5 + (r + 0.5) * cd;
          const wPt = localToWorld(lu, lv);
          tryPushParcel(wPt.x, wPt.y, cw, cd, obb.vAxis.x, obb.vAxis.y);
        }
      }
    }

    // Apply 'generous' parking policy pockets
    if (resolved.parkingPolicy === 'generous' && parcelLots.length >= 3 && zoneType !== 'green_space') {
      const pocketEvery = Math.max(4, Math.min(7, Math.ceil(parcelLots.length / 3)));
      for (let i = Math.floor(pocketEvery / 2); i < parcelLots.length; i += pocketEvery) {
        parcelLots[i].isParkingPocket = true;
      }
    }

    const unitCount =
      zoneType === 'green_space'
        ? 0
        : parcelLots.filter((l) => !l.isParkingPocket).length;

    return {
      streetCorridors,
      parcelLots,
      unitCount,
      areaM2,
      principalAngleRad: obb.angleRad,
      obbWidth: spanU,
      obbDepth: spanV,
      superblockParkCore,
    };
  }

  /**
   * Automatically designs and places a fully compliant building, shade tree(s), and absorption well
   * tailored to the lot's zone, density, parking policy, geometry, BuildingVariantGenerator palette,
   * varied roof colors, and +0.0m..+1.5m front setback jitter.
   */
  public static generateCompliantLotDevelopment(
    engine: Engine,
    lot: LotParcel,
    overrides?: {
      lotDensity?: LotDensityMode;
      parkingPolicy?: ParkingPolicyMode;
      index?: number;
      neighborBuildings?: BuildingInstance[];
      setbackJitterM?: number;
    }
  ): AutoZoningResult | null {
    if ((lot.zone as string) === 'parking_lot') {
      return null;
    }
    const rule = ZONE_RULES[lot.zone];
    if (!rule) return null;

    const density: LotDensityMode =
      overrides?.lotDensity ?? lot.userData?.lotDensity ?? 'roomy';
    const parkingPolicy: ParkingPolicyMode =
      overrides?.parkingPolicy ?? lot.userData?.parkingPolicy ?? 'standard';
    const seedIdx = overrides?.index ?? this.nextAutoSeq++;

    const { frontIdx } = engine.lotManager.getLotEdgeClassification(lot);
    const corners = this.getLotCornersSafe(engine, lot);

    // 1. Choose diverse preset key from catalog pools (no identical clones side-by-side!)
    let presetKey = 'house_36';
    let category: 'residential' | 'commercial' | 'public' = 'residential';
    let baseWidth = 6.0;
    let baseLength = 6.0;
    let floorCount = 1;
    let roofType: RoofType = 'hip';
    let roofMaterial: RoofMaterialType = 'clay_tile';
    let wallMaterial: WallMaterialType = 'plaster';
    let wallColor = '#f8fafc';

    if (lot.zone === 'residential') {
      category = 'residential';
      const pool = RESIDENTIAL_PRESET_POOLS[density] || RESIDENTIAL_PRESET_POOLS.roomy;
      presetKey = pool[seedIdx % pool.length];
      if (lot.areaM2 < 145 && (presetKey === 'villa_courtyard_tropis' || presetKey === 'joglo')) {
        presetKey = seedIdx % 2 === 0 ? 'house_36' : 'house_54';
      }
      const catalogItem = BuildingCatalogRegistry.getBuilding(presetKey);
      baseWidth = catalogItem?.defaultWidth ?? (density === 'compact' ? 5.2 : density === 'spacious' ? 8.5 : 6.5);
      baseLength = catalogItem?.defaultLength ?? (density === 'compact' ? 7.5 : density === 'spacious' ? 10.5 : 8.5);
      floorCount = Math.min(rule.maxFloors, catalogItem?.defaultFloorCount ?? 1);
      const roofCycle: RoofType[] = ['gable', 'hip', 'flat'];
      roofType =
        presetKey === 'joglo'
          ? 'joglo'
          : presetKey === 'townhouse_tropis_modern'
          ? 'flat'
          : roofCycle[seedIdx % roofCycle.length];
      roofMaterial = roofType === 'flat' ? 'metal' : 'clay_tile';
    } else if (lot.zone === 'mixed_use') {
      presetKey = MIXED_USE_PRESET_POOL[seedIdx % MIXED_USE_PRESET_POOL.length];
      const catalogItem = BuildingCatalogRegistry.getBuilding(presetKey);
      category = presetKey.startsWith('house') ? 'residential' : 'commercial';
      baseWidth = catalogItem?.defaultWidth ?? (density === 'compact' ? 5.2 : 7.5);
      baseLength = catalogItem?.defaultLength ?? (density === 'compact' ? 9.5 : 9.0);
      floorCount = Math.min(rule.maxFloors, catalogItem?.defaultFloorCount ?? 2);
      roofType = presetKey === 'ruko_3fl' || presetKey === 'cafe_joglo_kopi' ? (presetKey === 'cafe_joglo_kopi' ? 'joglo' : 'flat') : (seedIdx % 2 === 0 ? 'hip' : 'gable');
      roofMaterial = roofType === 'flat' ? 'concrete' : 'clay_tile';
    } else if (lot.zone === 'commercial') {
      category = 'commercial';
      presetKey = COMMERCIAL_PRESET_POOL[seedIdx % COMMERCIAL_PRESET_POOL.length];
      const catalogItem = BuildingCatalogRegistry.getBuilding(presetKey);
      baseWidth = catalogItem?.defaultWidth ?? (density === 'compact' ? 5.0 : 7.0);
      baseLength = catalogItem?.defaultLength ?? (density === 'compact' ? 9.5 : 10.5);
      floorCount = Math.min(rule.maxFloors, catalogItem?.defaultFloorCount ?? 2);
      roofType = presetKey === 'cafe_joglo_kopi' ? 'joglo' : 'flat';
      roofMaterial = roofType === 'joglo' ? 'clay_tile' : 'metal';
      wallMaterial = roofType === 'joglo' ? 'wood' : 'concrete';
    } else if (lot.zone === 'office') {
      category = 'commercial';
      presetKey = OFFICE_PRESET_POOL[seedIdx % OFFICE_PRESET_POOL.length];
      const catalogItem = BuildingCatalogRegistry.getBuilding(presetKey);
      baseWidth = catalogItem?.defaultWidth ?? (density === 'compact' ? 6.5 : 10.0);
      baseLength = catalogItem?.defaultLength ?? (density === 'compact' ? 9.5 : 12.0);
      floorCount = Math.min(rule.maxFloors, catalogItem?.defaultFloorCount ?? (density === 'compact' ? 3 : 4));
      roofType = 'flat';
      roofMaterial = 'concrete';
      wallMaterial = 'concrete';
    } else if (lot.zone === 'public_facility') {
      category = 'public';
      presetKey = seedIdx % 2 === 0 ? 'joglo' : 'puskesmas';
      baseWidth = 8.5;
      baseLength = 8.5;
      floorCount = 1;
      roofType = presetKey === 'joglo' ? 'joglo' : 'flat';
      roofMaterial = presetKey === 'joglo' ? 'clay_tile' : 'concrete';
      wallMaterial = presetKey === 'joglo' ? 'wood' : 'plaster';
      wallColor = presetKey === 'joglo' ? '#78350f' : '#f8fafc';
    } else if (lot.zone === 'green_space') {
      category = 'public';
      presetKey = 'joglo';
      baseWidth = 4.5;
      baseLength = 4.5;
      floorCount = 1;
      roofType = 'joglo';
      roofMaterial = 'clay_tile';
      wallMaterial = 'wood';
      wallColor = '#78350f';
    }

    // 2. Density-calibrated KDB, KLB & Stretch-to-Fit Lot Massing
    const densityTargetKdb = LOT_DENSITY_SPECS[density].targetKDB;
    const effectiveMaxKdb =
      lot.zone === 'green_space'
        ? rule.maxKDB
        : Math.min(rule.maxKDB - 2, densityTargetKdb);
    const maxKdbArea = Math.max(16, (lot.areaM2 * effectiveMaxKdb) / 100);

    const n = corners.length;
    const fIdx = ((frontIdx % n) + n) % n;
    const pFrontA = corners[fIdx];
    const pFrontB = corners[(fIdx + 1) % n];
    const frontMidX = (pFrontA.x + pFrontB.x) * 0.5;
    const frontMidZ = (pFrontA.y + pFrontB.y) * 0.5;
    const frontSpanW = Math.hypot(pFrontB.x - pFrontA.x, pFrontB.y - pFrontA.y);

    let outX = frontMidX - lot.position.x;
    let outZ = frontMidZ - lot.position.z;
    const outLen = Math.hypot(outX, outZ);
    if (outLen > 1e-4) {
      outX /= outLen;
      outZ /= outLen;
    } else {
      outX = 0;
      outZ = 1;
    }
    const rightX = outZ;
    const rightZ = -outX;

    const isRotatedQuad =
      Math.abs(lot.rotationY ?? lot.userData?.rotationY ?? 0) > 1e-4 ||
      Boolean(lot.userData?.subdividedParcel);

    const isFacingZ = frontIdx === 0 || frontIdx === 2;
    const availableLotWidth = isRotatedQuad && frontSpanW > 1
      ? frontSpanW
      : isFacingZ
      ? lot.width
      : lot.length;
    const availableLotLength = isRotatedQuad && outLen > 1
      ? outLen * 2
      : isFacingZ
      ? lot.length
      : lot.width;

    const sideSetback = density === 'compact' ? Math.min(1.0, rule.minGSBSide) : rule.minGSBSide;
    const frontSetbackReq =
      parkingPolicy === 'none' ? Math.max(2.2, rule.minGSBFront - 0.5) : rule.minGSBFront;
    const rearSetbackReq = rule.minGSBRear;

    const maxAllowedWidth = Math.max(4.0, availableLotWidth - (sideSetback * 2 + 0.8));
    const maxAllowedLength = Math.max(
      4.0,
      availableLotLength - (frontSetbackReq + rearSetbackReq + 1.0)
    );

    const stretchRatioW =
      density === 'compact' ? 0.86 : density === 'spacious' ? 0.62 : 0.76;
    const depthRatio =
      density === 'compact' ? 0.78 : density === 'spacious' ? 0.56 : 0.70;

    let bldW = Math.min(
      Math.max(Math.min(baseWidth, maxAllowedWidth), Math.round(maxAllowedWidth * stretchRatioW * 10) / 10),
      maxAllowedWidth
    );
    let bldL = Math.min(
      Math.max(Math.min(baseLength, maxAllowedLength), Math.round(maxAllowedLength * depthRatio * 10) / 10),
      maxAllowedLength
    );

    if (bldW * bldL > maxKdbArea) {
      const scale = Math.sqrt(maxKdbArea / (bldW * bldL));
      bldW = Math.max(4.0, Math.floor(bldW * scale * 10) / 10);
      bldL = Math.max(4.0, Math.floor(bldL * scale * 10) / 10);
    }

    // Ensure KLB compliance
    const maxAllowedFloorsByKLB = Math.max(1, Math.floor((lot.areaM2 * rule.maxKLB) / Math.max(1, bldW * bldL)));
    floorCount = Math.max(1, Math.min(floorCount, rule.maxFloors, maxAllowedFloorsByKLB));

    const stretchedPodiumWidth = Math.min(maxAllowedWidth, Math.round(bldW * 1.04 * 10) / 10);
    const stretchedApronDepth =
      parkingPolicy === 'none'
        ? Math.max(2.6, Math.round(frontSetbackReq * 10) / 10)
        : Math.max(3.6, Math.round((frontSetbackReq + 0.6) * 10) / 10);

    // 3. Exact road-facing rotation & position + +0.0m..+1.5m front setback variation
    let rotY = Math.atan2(outX, outZ);
    const bldPos = lot.position.clone();
    const treePos = lot.position.clone();
    const wellPos = lot.position.clone();

    const gsbFrontSetback = frontSetbackReq + 0.5;
    const minCenterFromFront = gsbFrontSetback + bldL * 0.5;
    const maxCenterFromFront = Math.max(
      minCenterFromFront,
      availableLotLength - (rearSetbackReq + 0.5) - bldL * 0.5
    );
    const desiredJitter =
      typeof overrides?.setbackJitterM === 'number'
        ? overrides.setbackJitterM
        : typeof lot.userData?.setbackJitterM === 'number'
        ? lot.userData.setbackJitterM
        : ((seedIdx * 37 + 11) % 16) / 10;
    const clampedCenterFromFront = Math.min(
      maxCenterFromFront,
      minCenterFromFront + Math.min(1.5, Math.max(0, desiredJitter))
    );
    const centerOffsetFromFront = Math.max(
      minCenterFromFront,
      THREE.MathUtils.lerp(clampedCenterFromFront, maxCenterFromFront, 0.20)
    );

    if (isRotatedQuad && outLen > 1) {
      const distFromCenterTowardBack = outLen - centerOffsetFromFront;
      bldPos.x = lot.position.x + outX * distFromCenterTowardBack;
      bldPos.z = lot.position.z + outZ * distFromCenterTowardBack;

      const frontYardOffset = outLen - Math.max(1.4, gsbFrontSetback * 0.55);
      treePos.x = lot.position.x + outX * frontYardOffset - rightX * (bldW * 0.36);
      treePos.z = lot.position.z + outZ * frontYardOffset - rightZ * (bldW * 0.36);
      wellPos.x = lot.position.x + outX * frontYardOffset + rightX * (bldW * 0.36);
      wellPos.z = lot.position.z + outZ * frontYardOffset + rightZ * (bldW * 0.36);
    } else {
      if (frontIdx === 2) {
        rotY = 0;
        bldPos.z = lot.position.z + lot.length * 0.5 - centerOffsetFromFront;
        treePos.z = lot.position.z + lot.length * 0.5 - gsbFrontSetback * 0.5;
        treePos.x = lot.position.x - bldW * 0.35;
        wellPos.z = lot.position.z + lot.length * 0.5 - gsbFrontSetback * 0.5;
        wellPos.x = lot.position.x + bldW * 0.35;
      } else if (frontIdx === 0) {
        rotY = Math.PI;
        bldPos.z = lot.position.z - lot.length * 0.5 + centerOffsetFromFront;
        treePos.z = lot.position.z - lot.length * 0.5 + gsbFrontSetback * 0.5;
        treePos.x = lot.position.x + bldW * 0.35;
        wellPos.z = lot.position.z - lot.length * 0.5 + gsbFrontSetback * 0.5;
        wellPos.x = lot.position.x - bldW * 0.35;
      } else if (frontIdx === 1) {
        rotY = Math.PI / 2;
        bldPos.x = lot.position.x + lot.width * 0.5 - centerOffsetFromFront;
        treePos.x = lot.position.x + lot.width * 0.5 - gsbFrontSetback * 0.5;
        treePos.z = lot.position.z - bldW * 0.35;
        wellPos.x = lot.position.x + lot.width * 0.5 - gsbFrontSetback * 0.5;
        wellPos.z = lot.position.z + bldW * 0.35;
      } else if (frontIdx === 3) {
        rotY = -Math.PI / 2;
        bldPos.x = lot.position.x - lot.width * 0.5 + centerOffsetFromFront;
        treePos.x = lot.position.x - lot.width * 0.5 + gsbFrontSetback * 0.5;
        treePos.z = lot.position.z + bldW * 0.35;
        wellPos.x = lot.position.x - lot.width * 0.5 + gsbFrontSetback * 0.5;
        wellPos.z = lot.position.z - bldW * 0.35;
      }
    }

    bldPos.y = this.getSafeTerrainY(engine, bldPos.x, bldPos.z);
    treePos.y = this.getSafeTerrainY(engine, treePos.x, treePos.z);
    wellPos.y = this.getSafeTerrainY(engine, wellPos.x, wellPos.z);

    const uid = `${Date.now()}_${this.nextAutoSeq++}`;
    const building: BuildingInstance = {
      id: `bld_auto_${uid}`,
      name: `${rule.name.split(' (')[0]} ${bldW.toFixed(0)}x${bldL.toFixed(0)}m`,
      presetKey,
      category,
      position: bldPos,
      rotationY: rotY,
      width: bldW,
      length: bldL,
      floorCount,
      floorHeight: 3.2,
      roofType,
      roofOverhang: roofType === 'joglo' ? 1.6 : roofType === 'hip' ? 1.1 : 0.7,
      wallMaterial,
      wallColor,
      roofMaterial,
      lotId: lot.id,
      apronDepth: stretchedApronDepth,
      subParts: {
        podium_base: {
          partWidth: stretchedPodiumWidth,
          partDepth: bldL,
          partFloors: floorCount >= 3 ? 2 : 1,
        },
      },
      userData: {
        lotDensity: density,
        parkingPolicy,
      },
    };

    // Apply BuildingVariantGenerator for anti-clone color & roof diversification
    const neighbors =
      overrides?.neighborBuildings ??
      (engine.buildingManager?.buildings ? Array.from(engine.buildingManager.buildings.values()) : []);
    const variant = BuildingVariantGenerator.getVariantForBuilding(building, neighbors);
    if (lot.zone !== 'public_facility' && lot.zone !== 'green_space') {
      building.wallColor = variant.wallColor;
    }
    const roofColor = ROOF_PALETTE_COLORS[(seedIdx + (variant.seed % ROOF_PALETTE_COLORS.length)) % ROOF_PALETTE_COLORS.length];
    building.roofColor = roofColor;
    building.userData = {
      ...(building.userData || {}),
      variantSeed: variant.seed,
      variantPaletteId: variant.palette.id,
      roofColor,
    };

    const primaryTreeSpecies: LandscapeType =
      overrides?.index !== undefined
        ? DIVERSE_YARD_TREES[seedIdx % DIVERSE_YARD_TREES.length]
        : 'shade_tree';
    const tree: LandscapeItem = {
      id: `land_tree_${uid}`,
      type: primaryTreeSpecies,
      position: treePos,
      radius: density === 'spacious' ? 2.8 : density === 'compact' ? 2.0 : 2.4,
      lotId: lot.id,
    };

    const well: LandscapeItem = {
      id: `land_well_${uid}`,
      type: 'well',
      position: wellPos,
      radius: 0.8,
      lotId: lot.id,
    };

    // Place backyard/frontyard shade tree (1-2 trees per parcel; 'none' parking gets +1 green yard tree)
    const extraTrees: LandscapeItem[] = [];
    if (isRotatedQuad && outLen > 1) {
      if (density === 'spacious' || parkingPolicy === 'none' || (density === 'roomy' && seedIdx % 2 === 0)) {
        const rearYardDist = -outLen + Math.max(1.8, rearSetbackReq + 0.9);
        const backTreeX = lot.position.x + outX * rearYardDist + rightX * (availableLotWidth * 0.22);
        const backTreeZ = lot.position.z + outZ * rearYardDist + rightZ * (availableLotWidth * 0.22);
        const species1 = DIVERSE_YARD_TREES[(seedIdx + 1) % DIVERSE_YARD_TREES.length];
        extraTrees.push({
          id: `land_extra1_${uid}`,
          type: species1,
          position: new THREE.Vector3(
            backTreeX,
            this.getSafeTerrainY(engine, backTreeX, backTreeZ),
            backTreeZ
          ),
          radius: 2.5,
          lotId: lot.id,
        });
      }
      if (parkingPolicy === 'none' || density === 'spacious') {
        const frontRightX = lot.position.x + outX * (outLen - 1.5) + rightX * (availableLotWidth * 0.34);
        const frontRightZ = lot.position.z + outZ * (outLen - 1.5) + rightZ * (availableLotWidth * 0.34);
        const species2 = DIVERSE_YARD_TREES[(seedIdx + 2) % DIVERSE_YARD_TREES.length];
        extraTrees.push({
          id: `land_extra2_${uid}`,
          type: species2,
          position: new THREE.Vector3(
            frontRightX,
            this.getSafeTerrainY(engine, frontRightX, frontRightZ),
            frontRightZ
          ),
          radius: 2.6,
          lotId: lot.id,
        });
      }
    } else if (parkingPolicy === 'none' || density === 'spacious') {
      const frontRightX = lot.position.x + outX * (outLen - 1.5) + rightX * (availableLotWidth * 0.34);
      const frontRightZ = lot.position.z + outZ * (outLen - 1.5) + rightZ * (availableLotWidth * 0.34);
      const species2 = DIVERSE_YARD_TREES[(seedIdx + 2) % DIVERSE_YARD_TREES.length];
      extraTrees.push({
        id: `land_extra2_${uid}`,
        type: species2,
        position: new THREE.Vector3(
          frontRightX,
          this.getSafeTerrainY(engine, frontRightX, frontRightZ),
          frontRightZ
        ),
        radius: 2.6,
        lotId: lot.id,
      });
    }

    return { building, tree, well, extraTrees };
  }

  /**
   * Generates a single undoable CompositeCommand to auto-develop one specific lot.
   */
  public static createAutoDevelopLotCommand(engine: Engine, lotId: string): CompositeCommand | null {
    const lot = engine.lotManager.lots.get(lotId);
    if (!lot) return null;

    if (lot.containedBuildingIds && lot.containedBuildingIds.length > 0) {
      return null;
    }

    const dev = this.generateCompliantLotDevelopment(engine, lot);
    if (!dev) return null;

    const cmd = new CompositeCommand(`Kembangkan Otomatis ${lot.name}`);
    cmd.add(new AddBuildingCommand(engine, dev.building));
    cmd.add(new AddLandscapeItemCommand(engine, dev.tree));
    cmd.add(new AddLandscapeItemCommand(engine, dev.well));
    if (dev.extraTrees) {
      for (const et of dev.extraTrees) {
        cmd.add(new AddLandscapeItemCommand(engine, et));
      }
    }

    return cmd;
  }

  /**
   * Generates an undoable CompositeCommand to auto-develop all empty zoned lots
   * with BuildingVariantGenerator diversity and 4-parcel/frame rAF staggered construction.
   */
  public static createAutoDevelopAllLotsCommand(
    engine: Engine,
    config: { skipAnimation?: boolean } = {}
  ): CompositeCommand | null {
    const emptyLots: LotParcel[] = [];
    for (const lot of engine.lotManager.lots.values()) {
      if (lot.zone === 'parking_lot') continue;
      if (!lot.containedBuildingIds || lot.containedBuildingIds.length === 0) {
        emptyLots.push(lot);
      }
    }

    if (emptyLots.length === 0) return null;

    const existingNeighbors = Array.from(engine.buildingManager.buildings.values());
    const plannedDevs: AutoZoningResult[] = [];

    for (let i = 0; i < emptyLots.length; i++) {
      const lot = emptyLots[i];
      const dev = this.generateCompliantLotDevelopment(engine, lot, {
        index: i,
        neighborBuildings: existingNeighbors,
      });
      if (dev) {
        plannedDevs.push(dev);
        existingNeighbors.push(dev.building);
      }
    }

    if (plannedDevs.length === 0) return null;

    const useStaggeredRaf =
      !config.skipAnimation &&
      typeof window !== 'undefined' &&
      typeof requestAnimationFrame === 'function' &&
      plannedDevs.length > 4;

    if (!useStaggeredRaf) {
      const composite = new CompositeCommand(`Kembangkan Otomatis ${plannedDevs.length} Kavling`);
      plannedDevs.forEach((dev, idx) => {
        const delay = config.skipAnimation ? 0 : idx * 0.05;
        composite.add(new AddBuildingCommand(engine, dev.building, { delay, skipAnimation: Boolean(config.skipAnimation) }));
        composite.add(new AddLandscapeItemCommand(engine, dev.tree, { skipAnimation: Boolean(config.skipAnimation) }));
        composite.add(new AddLandscapeItemCommand(engine, dev.well, { skipAnimation: Boolean(config.skipAnimation) }));
        if (dev.extraTrees) {
          for (const et of dev.extraTrees) {
            composite.add(new AddLandscapeItemCommand(engine, et, { skipAnimation: Boolean(config.skipAnimation) }));
          }
        }
      });
      return composite;
    }

    return this.buildStaggeredBatchCommand(
      engine,
      plannedDevs,
      `Kembangkan Otomatis ${plannedDevs.length} Kavling`,
      false
    );
  }

  /**
   * Builds a CompositeCommand whose execution schedules 4 parcels per animation frame
   * via requestAnimationFrame + ConstructionAnimator so FPS stays high (~60 FPS) across 30-50 lots.
   */
  private static buildStaggeredBatchCommand(
    engine: Engine,
    plannedDevs: AutoZoningResult[],
    description: string,
    skipAnim: boolean
  ): CompositeCommand {
    const composite = new CompositeCommand(description);
    let activeRafId = 0;
    let isCancelled = false;
    const spawnedBuildingIds: string[] = [];
    const spawnedLandscapeIds: string[] = [];

    const spawnOne = (dev: AutoZoningResult, localDelay: number) => {
      engine.buildingManager.addBuilding(dev.building, {
        delay: localDelay,
        skipAnimation: skipAnim,
      });
      spawnedBuildingIds.push(dev.building.id);

      const items = [dev.tree, dev.well, ...(dev.extraTrees || [])];
      for (const item of items) {
        if (engine.landscapeManager) {
          engine.landscapeManager.addItem(item, {
            delay: localDelay + 0.03,
            skipAnimation: skipAnim,
          });
          spawnedLandscapeIds.push(item.id);
        }
      }
    };

    const batchCmd: ICommand & { engine?: Engine } = {
      engine,
      description,
      execute(): void {
        isCancelled = false;
        spawnedBuildingIds.length = 0;
        spawnedLandscapeIds.length = 0;

        if (skipAnim || typeof requestAnimationFrame !== 'function' || plannedDevs.length <= 4) {
          plannedDevs.forEach((dev, idx) => spawnOne(dev, skipAnim ? 0 : idx * 0.05));
          return;
        }

        const BATCH_SIZE = 4;
        let cursor = 0;

        const runBatch = () => {
          if (isCancelled) return;
          const end = Math.min(cursor + BATCH_SIZE, plannedDevs.length);
          const isFinalBatch = end >= plannedDevs.length;
          engine.buildingManager.beginBatch?.();
          try {
            for (let i = cursor; i < end; i++) {
              spawnOne(plannedDevs[i], (i - cursor) * 0.04);
            }
          } finally {
            // Defer arcade canopy rebuild & expensive city-wide lot re-evaluation until the final batch finishes
            engine.buildingManager.endBatch?.(isFinalBatch);
          }
          cursor = end;
          if (!isFinalBatch) {
            activeRafId = requestAnimationFrame(runBatch);
          } else {
            if (engine.landscapeManager && engine.terrain) {
              engine.landscapeManager.resnapAllPropsToTerrain(engine.terrain, engine.roadManager);
            }
            if (!engine.buildingManager.onStatsChanged) {
              engine.lotManager.evaluateAllLots();
            }
          }
        };

        runBatch();
      },
      undo(): void {
        isCancelled = true;
        if (activeRafId && typeof cancelAnimationFrame === 'function') {
          cancelAnimationFrame(activeRafId);
          activeRafId = 0;
        }
        for (let i = spawnedLandscapeIds.length - 1; i >= 0; i--) {
          engine.landscapeManager?.removeItem(spawnedLandscapeIds[i]);
        }
        engine.buildingManager.beginBatch?.();
        try {
          for (let i = spawnedBuildingIds.length - 1; i >= 0; i--) {
            engine.buildingManager.removeBuilding(spawnedBuildingIds[i]);
          }
        } finally {
          engine.buildingManager.endBatch?.(true);
        }
        spawnedBuildingIds.length = 0;
        spawnedLandscapeIds.length = 0;
        resnapPropsOrDefer(engine);
        evaluateLotsOrDefer(engine);
      },
      redo(): void {
        this.execute();
      },
    };

    composite.add(batchCmd);
    return composite;
  }

  /**
   * Parametric District & Subdivision Engine (Dept. of Planning Style):
   * Uses OBB Principal Axis subdivision, connects nearby city roads (< 40m), builds
   * contextual roads without accidental dead-end roundabouts, creates back-to-back fenced lots
   * with merged block grass & fences, and staggers building construction (4/frame) for smooth FPS.
   */
  public static subdivideAndDevelopDistrict(
    engine: Engine,
    polygonVertices: Vec2D[],
    zoneType: ZoneType,
    options: Partial<DistrictZoningOptions> = {},
    config: { skipAnimation?: boolean; autoDevelop?: boolean } = {}
  ): DistrictSubdivisionResult {
    const resolved: DistrictZoningOptions = { ...DEFAULT_DISTRICT_OPTIONS, ...options };
    const createdRoads: RoadEdge[] = [];
    const createdLots: LotParcel[] = [];
    const createdBuildings: BuildingInstance[] = [];
    const createdLandscape: LandscapeItem[] = [];

    if (!polygonVertices || polygonVertices.length < 3) {
      return {
        topology: resolved.topology,
        lotDensity: resolved.lotDensity,
        parkingPolicy: resolved.parkingPolicy,
        blockSize: resolved.blockSize,
        createdRoads,
        createdLots,
        createdBuildings,
        createdLandscape,
        command: null,
      };
    }

    const { areaM2, centroid } = this.computePolygonStats(polygonVertices);
    if (areaM2 < 80) {
      return {
        topology: resolved.topology,
        lotDensity: resolved.lotDensity,
        parkingPolicy: resolved.parkingPolicy,
        blockSize: resolved.blockSize,
        createdRoads,
        createdLots,
        createdBuildings,
        createdLandscape,
        command: null,
      };
    }

    if (zoneType === 'parking_lot') {
      const parkingLot = engine.lotManager.createPolygonLot(polygonVertices, 'parking_lot');
      createdLots.push(parkingLot);
      return {
        topology: resolved.topology,
        lotDensity: resolved.lotDensity,
        parkingPolicy: resolved.parkingPolicy,
        blockSize: resolved.blockSize,
        createdRoads,
        createdLots,
        createdBuildings,
        createdLandscape,
        command: null,
      };
    }

    // Gather existing road segments for < 40m city-road tie-in
    const existingRoads: Array<{ start: Vec2D; end: Vec2D; width?: number }> = [];
    for (const edge of engine.roadManager.graph.edges.values()) {
      const sNode = engine.roadManager.graph.nodes.get(edge.startNodeId);
      const eNode = engine.roadManager.graph.nodes.get(edge.endNodeId);
      if (sNode && eNode) {
        existingRoads.push({
          start: { x: sNode.position.x, y: sNode.position.z },
          end: { x: eNode.position.x, y: eNode.position.z },
          width: ROAD_PROFILES[edge.type]?.width,
        });
      }
    }

    const layout = this.computeSubdivisionLayout(polygonVertices, {
      ...resolved,
      zoneType,
      existingRoads,
    });

    const skipAnim = config.skipAnimation ?? false;
    const autoDevelop = config.autoDevelop ?? true;
    const makeVec3 = (x: number, z: number): THREE.Vector3 =>
      new THREE.Vector3(x, this.getSafeTerrainY(engine, x, z), z);

    interface DistrictRoadSpec {
      start: THREE.Vector3;
      end: THREE.Vector3;
      type: RoadType;
      controlPoints?: THREE.Vector3[];
      disableCulDeSac: boolean;
      endAllowCulDeSac?: boolean;
      culDeSacOuterRadius?: number;
    }

    const existingEdgeIdsBefore = new Set<string>(engine.roadManager.graph.edges.keys());
    const roadSpecs: DistrictRoadSpec[] = [];

    (engine.roadManager as any)?.beginBatch?.();
    try {
      for (const sc of layout.streetCorridors) {
        const p0 = makeVec3(sc.start.x, sc.start.y);
        const p3 = makeVec3(sc.end.x, sc.end.y);
        if (Math.hypot(p3.x - p0.x, p3.z - p0.z) < 7.5) continue;

        const cps =
          sc.controlPoints && sc.controlPoints.length >= 4
            ? sc.controlPoints.map((cp) => makeVec3(cp.x, cp.y))
            : undefined;
        const isSingleBulb = Boolean(sc.isCulDeSacBulb && resolved.topology === 'cul_de_sac');
        const roadOpts = {
          skipAnimation: skipAnim,
          // Keep start node free of roundabouts; cul_de_sac uses endAllowCulDeSac for at most 1 turnaround bulb
          disableCulDeSac: true,
          ...(isSingleBulb
            ? {
                endAllowCulDeSac: true,
                culDeSacOuterRadius: sc.culDeSacOuterRadius ?? 7.5,
              }
            : {}),
        };

        const edge = engine.roadManager.addRoad(p0, p3, sc.type, cps, roadOpts);
        if (edge) {
          roadSpecs.push({
            start: p0,
            end: p3,
            type: sc.type,
            controlPoints: cps,
            disableCulDeSac: true,
            endAllowCulDeSac: isSingleBulb,
            culDeSacOuterRadius: sc.culDeSacOuterRadius,
          });
          createdRoads.push(edge);
        }
      }
    } finally {
      (engine.roadManager as any)?.endBatch?.(true);
    }

    // Filter parcel candidates against live road collisions & terrain water depth
    const validParcels: SubdivisionParcelLot[] = [];
    for (const cand of layout.parcelLots) {
      const groundY = this.getSafeTerrainY(engine, cand.center.x, cand.center.y);
      if (groundY < -0.25) continue;
      if (engine.roadManager.isFootprintOverlappingRoad(cand.corners, 0.15)) continue;
      validParcels.push(cand);
    }

    // Re-ensure generous shared parking pockets survive road-collision filtering
    if (
      resolved.parkingPolicy === 'generous' &&
      validParcels.length >= 2 &&
      zoneType !== 'green_space' &&
      !validParcels.some((p) => p.isParkingPocket)
    ) {
      const pocketStep = Math.max(4, Math.min(7, Math.ceil(validParcels.length / 3)));
      for (
        let pIdx = Math.min(validParcels.length - 1, Math.floor(pocketStep / 2));
        pIdx < validParcels.length;
        pIdx += pocketStep
      ) {
        validParcels[pIdx].isParkingPocket = true;
      }
      if (!validParcels.some((p) => p.isParkingPocket)) {
        validParcels[Math.floor(validParcels.length / 2)].isParkingPocket = true;
      }
    }

    // Instantiate Lots, Merge Block Grass & 0.9m Fences, and Track Infrastructure Undo/Redo
    const blockId = `blk_${Date.now()}_${this.nextBlockSeq++}`;
    let trackedRoadEdgeIds = Array.from(engine.roadManager.graph.edges.keys()).filter(
      (id) => !existingEdgeIdsBefore.has(id)
    );
    const savedLotSnapshots: LotParcel[] = [];

    const cloneLotParcel = (p: LotParcel): LotParcel => ({
      ...p,
      position: p.position.clone(),
      polygon: p.polygon ? p.polygon.map((pt) => ({ ...pt })) : undefined,
      containedBuildingIds: [],
      metrics: { ...p.metrics },
      violations: [...p.violations],
      userData: p.userData ? { ...p.userData } : undefined,
    });

    let firstInfraExecutePending = true;
    const infraCommand: ICommand & { engine?: Engine } = {
      engine,
      description: `Infrastruktur & Kavling Distrik (${validParcels.length} Kavling)`,
      execute(): void {
        if (firstInfraExecutePending) {
          firstInfraExecutePending = false;
          return;
        }
        const beforeRedoIds = new Set(engine.roadManager.graph.edges.keys());
        (engine.roadManager as any)?.beginBatch?.();
        try {
          for (const spec of roadSpecs) {
            engine.roadManager.addRoad(spec.start, spec.end, spec.type, spec.controlPoints, {
              skipAnimation: true,
              disableCulDeSac: spec.disableCulDeSac,
              endAllowCulDeSac: spec.endAllowCulDeSac,
              culDeSacOuterRadius: spec.culDeSacOuterRadius,
            });
          }
        } finally {
          (engine.roadManager as any)?.endBatch?.(true);
        }
        trackedRoadEdgeIds = Array.from(engine.roadManager.graph.edges.keys()).filter(
          (id) => !beforeRedoIds.has(id)
        );
        const restoredLots: LotParcel[] = [];
        (engine.lotManager as any)?.beginBatch?.();
        try {
          for (const snap of savedLotSnapshots) {
            const restored = cloneLotParcel(snap);
            if (restored.userData) delete restored.userData.mergedBlockId;
            engine.lotManager.lots.set(restored.id, restored);
            engine.lotManager.evaluateBuildingCode(restored);
            engine.lotManager.rebuildLotMesh(restored);
            restoredLots.push(restored);
          }
          if (restoredLots.length > 0) {
            engine.lotManager.mergeDistrictBlockMeshes(blockId, restoredLots);
          }
        } finally {
          (engine.lotManager as any)?.endBatch?.(true);
        }
        evaluateLotsOrDefer(engine);
        if (engine.lotManager.onLotsUpdated) engine.lotManager.onLotsUpdated();
      },
      undo(): void {
        (engine.lotManager as any)?.beginBatch?.();
        try {
          for (const snap of savedLotSnapshots) {
            engine.lotManager.removeLot(snap.id);
          }
        } finally {
          (engine.lotManager as any)?.endBatch?.(true);
        }
        (engine.roadManager as any)?.beginBatch?.();
        try {
          for (let r = trackedRoadEdgeIds.length - 1; r >= 0; r--) {
            engine.roadManager.removeRoad(trackedRoadEdgeIds[r]);
          }
        } finally {
          (engine.roadManager as any)?.endBatch?.(true);
        }
        evaluateLotsOrDefer(engine);
        if (engine.lotManager.onLotsUpdated) engine.lotManager.onLotsUpdated();
      },
      redo(): void {
        this.execute();
      },
    };

    const composite = new CompositeCommand(
      `Subdivisi Distrik ${ZONE_RULES[zoneType].name.split(' (')[0]} (${validParcels.length} Kavling)`
    );
    if (trackedRoadEdgeIds.length > 0 || validParcels.length > 0) {
      composite.add(infraCommand);
    }

    const neighborBuildingsPool: BuildingInstance[] = Array.from(engine.buildingManager.buildings.values());
    const plannedDevs: AutoZoningResult[] = [];
    const parkCommands: ICommand[] = [];

    (engine.lotManager as any)?.beginBatch?.();
    try {
      for (let i = 0; i < validParcels.length; i++) {
        const cand = validParcels[i];
        const lotZone: ZoneType = cand.isParkingPocket ? 'parking_lot' : zoneType;
        const vecCorners = cand.corners.map((c) => ({ x: c.x, y: c.y }));
        const parcel = engine.lotManager.createPolygonLot(vecCorners, lotZone, {
          width: cand.width,
          length: cand.depth,
          rotationY: cand.frontAngle,
        });
        parcel.frontEdgeIndex = 2; // C2->C3 edge faces road
        parcel.userData = {
          ...(parcel.userData || {}),
          subdividedParcel: lotZone !== 'parking_lot',
          hasPerimeterFence: lotZone !== 'parking_lot',
          lockFrontEdgeIndex: true,
          lotDensity: resolved.lotDensity,
          parkingPolicy: resolved.parkingPolicy,
          districtTopology: resolved.topology,
          rotationY: cand.frontAngle,
          grassColorHex: cand.grassColorHex,
          setbackJitterM: cand.setbackJitterM,
          districtBlockId: blockId,
        };
        engine.lotManager.evaluateBuildingCode(parcel);
        engine.lotManager.rebuildLotMesh(parcel);
        savedLotSnapshots.push(cloneLotParcel(parcel));
        createdLots.push(parcel);

        if (lotZone === 'parking_lot') continue;

        if (lotZone === 'green_space') {
          const parkSpecies = DIVERSE_YARD_TREES[i % DIVERSE_YARD_TREES.length];
          const treeItem: LandscapeItem = {
            id: `land_park_${Date.now()}_${this.nextAutoSeq++}`,
            type: parkSpecies,
            position: new THREE.Vector3(
              cand.center.x,
              this.getSafeTerrainY(engine, cand.center.x, cand.center.y),
              cand.center.y
            ),
            radius: 3.0,
            lotId: parcel.id,
          };
          parkCommands.push(
            new AddLandscapeItemCommand(engine, treeItem, {
              delay: skipAnim ? 0 : i * 0.04,
              skipAnimation: skipAnim,
            })
          );
          createdLandscape.push(treeItem);
          continue;
        }

        if (autoDevelop) {
          const dev = this.generateCompliantLotDevelopment(engine, parcel, {
            lotDensity: resolved.lotDensity,
            parkingPolicy: resolved.parkingPolicy,
            index: i,
            neighborBuildings: neighborBuildingsPool,
            setbackJitterM: cand.setbackJitterM,
          });
          if (dev) {
            neighborBuildingsPool.push(dev.building);
            plannedDevs.push(dev);
            createdBuildings.push(dev.building);
            createdLandscape.push(dev.tree, dev.well);
            if (dev.extraTrees) createdLandscape.push(...dev.extraTrees);
          }
        }
      }

      // Merge all lot grass turfs & 0.9m fences across this district block into single BufferGeometries
      if (createdLots.length > 0) {
        engine.lotManager.mergeDistrictBlockMeshes(blockId, createdLots);
        for (const snap of savedLotSnapshots) {
          snap.userData = { ...(snap.userData || {}), districtBlockId: blockId };
        }
      }
    } finally {
      (engine.lotManager as any)?.endBatch?.(true);
    }

    for (const pc of parkCommands) {
      composite.add(pc);
    }

    // Superblock Central Green Park & Pedestrian Trees/Gazebo
    if (resolved.topology === 'superblock') {
      const parkCenterX = centroid.x;
      const parkCenterZ = centroid.y;
      const parkSpan = Math.min(layout.obbWidth, layout.obbDepth) * 0.35;
      if (parkSpan >= 8) {
        const gazebo: LandscapeItem = {
          id: `land_sb_gazebo_${Date.now()}_${this.nextAutoSeq++}`,
          type: 'pavilion_garden_gazebo',
          position: new THREE.Vector3(
            parkCenterX,
            this.getSafeTerrainY(engine, parkCenterX, parkCenterZ),
            parkCenterZ
          ),
          width: 3.6,
          length: 3.6,
        };
        composite.add(new AddLandscapeItemCommand(engine, gazebo, { skipAnimation: skipAnim }));
        createdLandscape.push(gazebo);

        const offsets: Array<[number, number, LandscapeType]> = [
          [-parkSpan * 0.55, -parkSpan * 0.45, 'tree_tabebuya_pink'],
          [parkSpan * 0.55, -parkSpan * 0.45, 'tree_tabebuya_gold'],
          [-parkSpan * 0.55, parkSpan * 0.45, 'tree_asam_jawa'],
          [parkSpan * 0.55, parkSpan * 0.45, 'tree_flamboyan'],
        ];
        offsets.forEach(([ox, oz, sp], idx) => {
          const px = parkCenterX + ox;
          const pz = parkCenterZ + oz;
          if (!engine.roadManager.isPointOnRoadAsphalt(px, pz, 1.5)) {
            const pTree: LandscapeItem = {
              id: `land_sb_tree_${Date.now()}_${this.nextAutoSeq++}`,
              type: sp,
              position: new THREE.Vector3(px, this.getSafeTerrainY(engine, px, pz), pz),
              radius: 3.0,
            };
            composite.add(
              new AddLandscapeItemCommand(engine, pTree, {
                delay: skipAnim ? 0 : idx * 0.05,
                skipAnimation: skipAnim,
              })
            );
            createdLandscape.push(pTree);
          }
        });
      }
    }

    // Schedule Staggered Construction Batching (4 parcels per rAF frame) when interactive,
    // or immediate synchronous commands in skipAnimation/headless tests
    if (plannedDevs.length > 0) {
      if (skipAnim || typeof requestAnimationFrame !== 'function' || plannedDevs.length <= 4) {
        plannedDevs.forEach((dev, animIdx) => {
          const delaySec = skipAnim ? 0 : animIdx * 0.05;
          composite.add(
            new AddBuildingCommand(engine, dev.building, {
              delay: delaySec,
              skipAnimation: skipAnim,
            })
          );
          composite.add(
            new AddLandscapeItemCommand(engine, dev.tree, {
              delay: delaySec + 0.03,
              skipAnimation: skipAnim,
            })
          );
          composite.add(
            new AddLandscapeItemCommand(engine, dev.well, {
              delay: delaySec + 0.04,
              skipAnimation: skipAnim,
            })
          );
          if (dev.extraTrees) {
            for (const et of dev.extraTrees) {
              composite.add(
                new AddLandscapeItemCommand(engine, et, {
                  delay: delaySec + 0.06,
                  skipAnimation: skipAnim,
                })
              );
            }
          }
        });
      } else {
        const batchCmd = this.buildStaggeredBatchCommand(
          engine,
          plannedDevs,
          `Konstruksi Bertahap ${plannedDevs.length} Kavling`,
          false
        );
        for (const sub of batchCmd.getCommands()) {
          composite.add(sub);
        }
      }
    }

    if (composite.getCommands().length > 0) {
      if (engine.commandManager && typeof engine.commandManager.execute === 'function') {
        engine.commandManager.execute(composite);
      } else {
        composite.execute();
      }
    }

    if (engine.landscapeManager && engine.terrain) {
      engine.landscapeManager.resnapAllPropsToTerrain(engine.terrain, engine.roadManager);
    }
    engine.lotManager.evaluateAllLots();

    return {
      topology: resolved.topology,
      lotDensity: resolved.lotDensity,
      parkingPolicy: resolved.parkingPolicy,
      blockSize: resolved.blockSize,
      createdRoads,
      createdLots,
      createdBuildings,
      createdLandscape,
      command: composite.getCommands().length > 0 ? composite : null,
    };
  }

  private static computePolygonStats(pts: Vec2D[]): { areaM2: number; centroid: Vec2D } {
    if (!pts || pts.length === 0) {
      return { areaM2: 0, centroid: { x: 0, y: 0 } };
    }
    let twiceArea = 0;
    let cx = 0;
    let cy = 0;
    let minX = Infinity;
    let maxX = -Infinity;
    let minY = Infinity;
    let maxY = -Infinity;
    let sumX = 0;
    let sumY = 0;
    for (let i = 0; i < pts.length; i++) {
      const a = pts[i];
      const b = pts[(i + 1) % pts.length];
      const cross = a.x * b.y - b.x * a.y;
      twiceArea += cross;
      cx += (a.x + b.x) * cross;
      cy += (a.y + b.y) * cross;
      sumX += a.x;
      sumY += a.y;
      if (a.x < minX) minX = a.x;
      if (a.x > maxX) maxX = a.x;
      if (a.y < minY) minY = a.y;
      if (a.y > maxY) maxY = a.y;
    }
    const avgX = sumX / pts.length;
    const avgY = sumY / pts.length;
    let area = Math.abs(twiceArea) * 0.5;
    const bboxArea = Math.max(0, (maxX - minX) * (maxY - minY));

    // Self-intersecting (e.g. figure-8 freehand loop) resilience:
    // If opposing loops cancel signed shoelace area or push shoelace centroid outside AABB, integrate via scanlines.
    let cOutX = Math.abs(twiceArea) >= 1e-6 ? cx / (3 * twiceArea) : avgX;
    let cOutY = Math.abs(twiceArea) >= 1e-6 ? cy / (3 * twiceArea) : avgY;
    const centroidOutOfBounds =
      !Number.isFinite(cOutX) ||
      !Number.isFinite(cOutY) ||
      cOutX < minX ||
      cOutX > maxX ||
      cOutY < minY ||
      cOutY > maxY;

    if (bboxArea > 100 && (area < bboxArea * 0.08 || centroidOutOfBounds)) {
      const slices = 10;
      const dy = (maxY - minY) / slices;
      let scanArea = 0;
      let weightedX = 0;
      let weightedY = 0;
      for (let s = 0; s < slices; s++) {
        const y = minY + (s + 0.5) * dy;
        const xs: number[] = [];
        for (let i = 0; i < pts.length; i++) {
          const a = pts[i];
          const b = pts[(i + 1) % pts.length];
          if ((a.y <= y && b.y > y) || (b.y <= y && a.y > y)) {
            const t = (y - a.y) / (b.y - a.y);
            xs.push(a.x + t * (b.x - a.x));
          }
        }
        xs.sort((u, v) => u - v);
        for (let k = 0; k + 1 < xs.length; k += 2) {
          const w = Math.max(0, xs[k + 1] - xs[k]);
          const stripA = w * dy;
          scanArea += stripA;
          weightedX += ((xs[k] + xs[k + 1]) * 0.5) * stripA;
          weightedY += y * stripA;
        }
      }
      if (scanArea > area) {
        area = scanArea;
      }
      if (scanArea > 1e-3) {
        cOutX = weightedX / scanArea;
        cOutY = weightedY / scanArea;
      } else {
        cOutX = avgX;
        cOutY = avgY;
      }
    }

    return {
      areaM2: area,
      centroid: {
        x: THREE.MathUtils.clamp(cOutX, minX, maxX),
        y: THREE.MathUtils.clamp(cOutY, minY, maxY),
      },
    };
  }

  private static clipHorizontalRayToPolygonIntervals(
    z: number,
    poly: Vec2D[],
    minLen: number = 10
  ): Array<[number, number]> {
    const xs: number[] = [];
    for (let i = 0; i < poly.length; i++) {
      const a = poly[i];
      const b = poly[(i + 1) % poly.length];
      if ((a.y <= z && b.y > z) || (b.y <= z && a.y > z)) {
        const t = (z - a.y) / (b.y - a.y);
        xs.push(a.x + t * (b.x - a.x));
      }
    }
    if (xs.length < 2) return [];
    xs.sort((a, b) => a - b);
    const out: Array<[number, number]> = [];
    for (let i = 0; i + 1 < xs.length; i += 2) {
      const left = xs[i] + 2.5;
      const right = xs[i + 1] - 2.5;
      if (right - left >= minLen) {
        out.push([left, right]);
      }
    }
    return out;
  }

  private static clipVerticalRayToPolygonIntervals(
    x: number,
    poly: Vec2D[],
    minLen: number = 10
  ): Array<[number, number]> {
    const zs: number[] = [];
    for (let i = 0; i < poly.length; i++) {
      const a = poly[i];
      const b = poly[(i + 1) % poly.length];
      if ((a.x <= x && b.x > x) || (b.x <= x && a.x > x)) {
        const t = (x - a.x) / (b.x - a.x);
        zs.push(a.y + t * (b.y - a.y));
      }
    }
    if (zs.length < 2) return [];
    zs.sort((a, b) => a - b);
    const out: Array<[number, number]> = [];
    for (let i = 0; i + 1 < zs.length; i += 2) {
      const top = zs[i] + 2.5;
      const bot = zs[i + 1] - 2.5;
      if (bot - top >= minLen) {
        out.push([top, bot]);
      }
    }
    return out;
  }

  private static clipHorizontalRayToPolygon(
    z: number,
    poly: Vec2D[],
    _minX: number,
    _maxX: number
  ): [number, number] | null {
    const intervals = this.clipHorizontalRayToPolygonIntervals(z, poly);
    return intervals.length > 0 ? intervals[0] : null;
  }

  private static clipVerticalRayToPolygon(
    x: number,
    poly: Vec2D[],
    _minZ: number,
    _maxZ: number
  ): [number, number] | null {
    const intervals = this.clipVerticalRayToPolygonIntervals(x, poly);
    return intervals.length > 0 ? intervals[0] : null;
  }

  public static subdivideBlockViaWasm(
    polygonXZ: ReadonlyArray<{ x: number; z: number }>,
    topology: DistrictTopology = 'grid',
    density: LotDensityMode = 'roomy',
    parking: ParkingPolicyMode = 'standard',
    roadWidth: number = 8.0
  ): {
    roads: { ax: number; az: number; bx: number; bz: number; isPedestrian: boolean }[];
    lots: { cx: number; cz: number; width: number; depth: number; yaw: number; kdbPct: number; kdhPct: number; parkAreaM2: number }[];
    fences: { ax: number; az: number; bx: number; bz: number }[];
    culDeSacCount: number;
    culDeSacCenter: { x: number; z: number } | null;
    parkCenter: { x: number; z: number; radius: number } | null;
  } | null {
    const inst = WasmCoreBridge.getShared();
    if (!inst || typeof inst.exports.subdiv_run !== 'function' || polygonXZ.length < 3) {
      return null;
    }
    const ex = inst.exports;
    ex.subdiv_reset();
    const n = Math.min(64, polygonXZ.length);
    const px = inst.f32View(ex.subdiv_poly_x_ptr(), n);
    const pz = inst.f32View(ex.subdiv_poly_z_ptr(), n);
    for (let i = 0; i < n; i++) {
      px[i] = polygonXZ[i].x;
      pz[i] = polygonXZ[i].z;
    }
    const patternCode = topology === 'curvy' ? 1 : topology === 'cul_de_sac' ? 2 : topology === 'superblock' ? 3 : 0;
    const densityCode = density === 'compact' ? 0 : density === 'spacious' ? 2 : 1;
    const parkingCode = parking === 'none' ? 0 : parking === 'generous' ? 2 : 1;

    ex.subdiv_run(n, patternCode, densityCode, parkingCode, roadWidth);

    const roadCount = ex.subdiv_road_count();
    const rAx = inst.f32View(ex.subdiv_road_ax_ptr(), roadCount);
    const rAz = inst.f32View(ex.subdiv_road_az_ptr(), roadCount);
    const rBx = inst.f32View(ex.subdiv_road_bx_ptr(), roadCount);
    const rBz = inst.f32View(ex.subdiv_road_bz_ptr(), roadCount);
    const rPed = inst.u8View(ex.subdiv_road_ped_ptr(), roadCount);
    const roads: { ax: number; az: number; bx: number; bz: number; isPedestrian: boolean }[] = [];
    for (let i = 0; i < roadCount; i++) {
      roads.push({ ax: rAx[i], az: rAz[i], bx: rBx[i], bz: rBz[i], isPedestrian: rPed[i] !== 0 });
    }

    const lotCount = ex.subdiv_lot_count();
    const lCx = inst.f32View(ex.subdiv_lot_cx_ptr(), lotCount);
    const lCz = inst.f32View(ex.subdiv_lot_cz_ptr(), lotCount);
    const lW = inst.f32View(ex.subdiv_lot_w_ptr(), lotCount);
    const lD = inst.f32View(ex.subdiv_lot_d_ptr(), lotCount);
    const lYaw = inst.f32View(ex.subdiv_lot_yaw_ptr(), lotCount);
    const lKdb = inst.f32View(ex.subdiv_lot_kdb_ptr(), lotCount);
    const lKdh = inst.f32View(ex.subdiv_lot_kdh_ptr(), lotCount);
    const lPark = inst.f32View(ex.subdiv_lot_park_ptr(), lotCount);
    const lots: { cx: number; cz: number; width: number; depth: number; yaw: number; kdbPct: number; kdhPct: number; parkAreaM2: number }[] = [];
    for (let i = 0; i < lotCount; i++) {
      lots.push({
        cx: lCx[i],
        cz: lCz[i],
        width: lW[i],
        depth: lD[i],
        yaw: lYaw[i],
        kdbPct: lKdb[i],
        kdhPct: lKdh[i],
        parkAreaM2: lPark[i],
      });
    }

    const fenceCount = ex.subdiv_fence_count();
    const fAx = inst.f32View(ex.subdiv_fence_ax_ptr(), fenceCount);
    const fAz = inst.f32View(ex.subdiv_fence_az_ptr(), fenceCount);
    const fBx = inst.f32View(ex.subdiv_fence_bx_ptr(), fenceCount);
    const fBz = inst.f32View(ex.subdiv_fence_bz_ptr(), fenceCount);
    const fences: { ax: number; az: number; bx: number; bz: number }[] = [];
    for (let i = 0; i < fenceCount; i++) {
      fences.push({ ax: fAx[i], az: fAz[i], bx: fBx[i], bz: fBz[i] });
    }

    const culDeSacCount = ex.subdiv_cul_de_sac_count();
    const parkRadius = ex.subdiv_park_radius();
    return {
      roads,
      lots,
      fences,
      culDeSacCount,
      culDeSacCenter: culDeSacCount > 0 ? { x: ex.subdiv_cul_de_sac_x(), z: ex.subdiv_cul_de_sac_z() } : null,
      parkCenter: parkRadius > 0 ? { x: ex.subdiv_park_cx(), z: ex.subdiv_park_cz(), radius: parkRadius } : null,
    };
  }
}
