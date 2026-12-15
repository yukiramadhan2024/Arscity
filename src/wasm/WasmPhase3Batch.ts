import type {
  StreetCorridorAnalysisResult,
  StreetCorridorSegmentInput,
  StreetSpatialStatus,
} from '../aesthetics/StreetAnalyzer';
import { WasmCoreBridge, WasmCoreInstance } from './WasmCoreBridge';

export interface WasmBridgeRampProfileResult {
  effectiveGroundY: number[];
  isBridgeSample: boolean[];
  isAbutmentSample: boolean[];
  rampBlendFactor: number[];
  hasBridge: boolean;
}

export interface WasmRoadRibbonResult {
  vertCount: number;
  positions: Float32Array;
  uvs: Float32Array;
  roadBaseY: Float32Array;
  isBridgeSample: boolean[];
  hasBridge: boolean;
  centerX?: Float32Array;
  centerZ?: Float32Array;
  tanX?: Float32Array;
  tanZ?: Float32Array;
  normX?: Float32Array;
  normZ?: Float32Array;
  distances?: Float32Array;
  rawGroundY?: Float32Array;
  effectiveGroundY?: Float32Array;
  isAbutmentSample?: boolean[];
  totalArcLen?: number;
}

export interface WasmLodBuildingInput {
  x: number;
  z: number;
  width: number;
  length: number;
  rotationY: number;
  prevZone: number;
  isSelected: boolean;
  isIndoorHost: boolean;
  isOpenWall: boolean;
}

export interface WasmLodBatchOutput {
  distances: Float32Array;
  zones: Int32Array;
  visFlags: Int32Array;
  countZ0: number;
  countZ1: number;
  countZ2: number;
}

export interface WasmFurnitureColliderInput {
  itemId: number;
  floorIndex: number;
  localX: number;
  localZ: number;
  baseY: number;
  height: number;
  width: number;
  depth: number;
  rotationY: number;
}

export interface WasmSubdivisionParams {
  originX: number;
  originZ: number;
  blockWidthM: number;
  blockDepthM: number;
  rotationY: number;
  topology: 'grid' | 'curvy' | 'cul_de_sac' | 'superblock';
  lotWidthM: number;
  lotDepthM: number;
  roadWidthM: number;
  baseGsbM: number;
  baseFloors: number;
  maxFloors: number;
  zoneType: 'residential' | 'commercial' | 'mixed';
  seed?: number;
}

export interface WasmGeneratedParcel {
  cx: number;
  cz: number;
  width: number;
  depth: number;
  rotationY: number;
  gsbM: number;
  areaM2: number;
  floors: number;
  zoneType: 'residential' | 'commercial' | 'mixed' | 'green_courtyard';
}

const ZONE_TO_CODE: Record<'residential' | 'commercial' | 'mixed', number> = {
  residential: 0,
  commercial: 1,
  mixed: 2,
};

const CODE_TO_PARCEL_ZONE: Array<'residential' | 'commercial' | 'mixed' | 'green_courtyard'> = [
  'residential',
  'commercial',
  'mixed',
  'green_courtyard',
];

const TOPOLOGY_TO_CODE: Record<'grid' | 'curvy' | 'cul_de_sac' | 'superblock', number> = {
  grid: 0,
  curvy: 1,
  cul_de_sac: 2,
  superblock: 3,
};

/**
 * Arscity v5.4 Phase 3 C++20/WASM Zero-Copy Batch Facade.
 * Accelerates RoadGeometryKernel, PhysicsLodKernel, and SubdivisionAestheticKernel
 * with automatic graceful null fallback when WASM is unavailable.
 */
export class WasmPhase3Batch {
  public static computeBridgeAndRampProfileWasm(
    rawGroundY: number[],
    distances: number[],
    abutmentRampLengthM: number = 6.0,
    instance?: WasmCoreInstance | null
  ): WasmBridgeRampProfileResult | null {
    const core = instance ?? WasmCoreBridge.getShared();
    if (!core || typeof core.exports.road_compute_bridge_ramp_profile !== 'function') return null;
    const count = rawGroundY.length;
    if (count === 0) {
      return {
        effectiveGroundY: [],
        isBridgeSample: [],
        isAbutmentSample: [],
        rampBlendFactor: [],
        hasBridge: false,
      };
    }
    const maxSamples = core.exports.road_max_samples();
    if (count > maxSamples) return null;

    const ex = core.exports;
    const rawView = core.f32View(ex.road_raw_ground_y_ptr(), count);
    const distView = core.f32View(ex.road_distances_ptr(), count);
    for (let i = 0; i < count; i++) {
      rawView[i] = rawGroundY[i];
      distView[i] = distances[i] ?? 0;
    }

    const hasBridgeFlag = ex.road_compute_bridge_ramp_profile(count, abutmentRampLengthM) !== 0;

    const effView = core.f32View(ex.road_effective_ground_y_ptr(), count);
    const brView = core.i32View(ex.road_is_bridge_ptr(), count);
    const abView = core.i32View(ex.road_is_abutment_ptr(), count);
    const rbView = core.f32View(ex.road_ramp_blend_ptr(), count);

    const effectiveGroundY = new Array<number>(count);
    const isBridgeSample = new Array<boolean>(count);
    const isAbutmentSample = new Array<boolean>(count);
    const rampBlendFactor = new Array<number>(count);

    for (let i = 0; i < count; i++) {
      effectiveGroundY[i] = effView[i];
      isBridgeSample[i] = brView[i] !== 0;
      isAbutmentSample[i] = abView[i] !== 0;
      rampBlendFactor[i] = rbView[i];
    }

    return {
      effectiveGroundY,
      isBridgeSample,
      isAbutmentSample,
      rampBlendFactor,
      hasBridge: hasBridgeFlag,
    };
  }

  public static tessellateRoadRibbonWasm(
    controlPoints: Array<{ x: number; z: number }>,
    roadWidth: number,
    requestedSegments: number = 0,
    abutmentRampLengthM: number = 6.0,
    useTerrain: boolean = true,
    startJunctionY?: number,
    endJunctionY?: number,
    instance?: WasmCoreInstance | null
  ): WasmRoadRibbonResult | null {
    const core = instance ?? WasmCoreBridge.getShared();
    if (!core || typeof core.exports.road_tessellate_carriageway_ribbon !== 'function') return null;
    if (controlPoints.length < 4) return null;

    const ex = core.exports;
    const p0 = controlPoints[0];
    const p1 = controlPoints[1];
    const p2 = controlPoints[2];
    const p3 = controlPoints[3];

    const vertCount = ex.road_tessellate_carriageway_ribbon(
      useTerrain ? 1 : 0,
      p0.x, p0.z,
      p1.x, p1.z,
      p2.x, p2.z,
      p3.x, p3.z,
      roadWidth,
      requestedSegments,
      abutmentRampLengthM,
      typeof startJunctionY === 'number' ? 1 : 0,
      startJunctionY ?? 0,
      typeof endJunctionY === 'number' ? 1 : 0,
      endJunctionY ?? 0
    );

    if (vertCount <= 0) return null;
    const sampleCount = vertCount >> 1;
    const positions = new Float32Array(core.f32View(ex.road_ribbon_positions_ptr(), vertCount * 3));
    const uvs = new Float32Array(core.f32View(ex.road_ribbon_uvs_ptr(), vertCount * 2));
    const roadBaseY = new Float32Array(core.f32View(ex.road_base_y_ptr(), sampleCount));
    const brView = core.i32View(ex.road_is_bridge_ptr(), sampleCount);
    const abView = core.i32View(ex.road_is_abutment_ptr(), sampleCount);
    const isBridgeSample = new Array<boolean>(sampleCount);
    const isAbutmentSample = new Array<boolean>(sampleCount);
    let hasBridge = false;
    for (let i = 0; i < sampleCount; i++) {
      const b = brView[i] !== 0;
      isBridgeSample[i] = b;
      isAbutmentSample[i] = abView[i] !== 0;
      if (b) hasBridge = true;
    }

    const centerX = new Float32Array(core.f32View(ex.road_center_x_ptr(), sampleCount));
    const centerZ = new Float32Array(core.f32View(ex.road_center_z_ptr(), sampleCount));
    const tanX = new Float32Array(core.f32View(ex.road_tan_x_ptr(), sampleCount));
    const tanZ = new Float32Array(core.f32View(ex.road_tan_z_ptr(), sampleCount));
    const normX = new Float32Array(core.f32View(ex.road_norm_x_ptr(), sampleCount));
    const normZ = new Float32Array(core.f32View(ex.road_norm_z_ptr(), sampleCount));
    const distances = new Float32Array(core.f32View(ex.road_distances_ptr(), sampleCount));
    const rawGroundY = new Float32Array(core.f32View(ex.road_raw_ground_y_ptr(), sampleCount));
    const effectiveGroundY = new Float32Array(core.f32View(ex.road_effective_ground_y_ptr(), sampleCount));
    const totalArcLen = ex.road_total_arc_len();

    return {
      vertCount,
      positions,
      uvs,
      roadBaseY,
      isBridgeSample,
      hasBridge,
      centerX,
      centerZ,
      tanX,
      tanZ,
      normX,
      normZ,
      distances,
      rawGroundY,
      effectiveGroundY,
      isAbutmentSample,
      totalArcLen,
    };
  }

  public static evaluateBuildingLodBatchWasm(
    buildings: WasmLodBuildingInput[],
    camX: number,
    camZ: number,
    isFirstPerson: boolean,
    hasIndoorHost: boolean,
    isXRayActive: boolean,
    instance?: WasmCoreInstance | null
  ): WasmLodBatchOutput | null {
    const core = instance ?? WasmCoreBridge.getShared();
    if (!core || typeof core.exports.lod_evaluate_batch !== 'function') return null;
    if (buildings.length === 0 || buildings.length > 2048) return null;

    const ex = core.exports;
    ex.lod_reset_buildings();
    for (let i = 0; i < buildings.length; i++) {
      const b = buildings[i];
      const flags =
        (b.isSelected ? 1 : 0) |
        (b.isIndoorHost ? 2 : 0) |
        (b.isOpenWall ? 4 : 0);
      ex.lod_add_building(b.x, b.z, b.width, b.length, b.rotationY, b.prevZone, flags);
    }

    ex.lod_evaluate_batch(
      camX,
      camZ,
      isFirstPerson ? 1 : 0,
      hasIndoorHost ? 1 : 0,
      isXRayActive ? 1 : 0
    );

    const n = buildings.length;
    return {
      distances: new Float32Array(core.f32View(ex.lod_out_dist_ptr(), n)),
      zones: new Int32Array(core.i32View(ex.lod_out_zone_ptr(), n)),
      visFlags: new Int32Array(core.i32View(ex.lod_out_vis_flags_ptr(), n)),
      countZ0: ex.lod_out_count_z0(),
      countZ1: ex.lod_out_count_z1(),
      countZ2: ex.lod_out_count_z2(),
    };
  }

  public static syncFurnitureCollidersWasm(
    colliders: WasmFurnitureColliderInput[],
    cellSize: number = 4.0,
    instance?: WasmCoreInstance | null
  ): boolean {
    const core = instance ?? WasmCoreBridge.getShared();
    if (!core || typeof core.exports.phys_reset_colliders !== 'function') return false;
    const ex = core.exports;
    ex.phys_reset_colliders(cellSize);
    const limit = Math.min(colliders.length, 4096);
    for (let i = 0; i < limit; i++) {
      const c = colliders[i];
      ex.phys_add_furniture_collider(
        c.itemId,
        c.floorIndex,
        c.localX,
        c.localZ,
        c.baseY,
        c.height,
        c.width,
        c.depth,
        c.rotationY
      );
    }
    return true;
  }

  public static resolveFurnitureSlideWorldWasm(
    bldX: number,
    bldZ: number,
    bldRotY: number,
    curWorldX: number,
    curWorldZ: number,
    dx: number,
    dz: number,
    playerFeetLocalY: number,
    currentFloor: number,
    ignoredItemId: number = -1,
    playerRadius: number = 0.20,
    instance?: WasmCoreInstance | null
  ): { status: 0 | 1 | 2; slideDx: number; slideDz: number } | null {
    const core = instance ?? WasmCoreBridge.getShared();
    if (!core || typeof core.exports.phys_resolve_furniture_slide_world !== 'function') return null;
    const ex = core.exports;
    const status = ex.phys_resolve_furniture_slide_world(
      bldX, bldZ, bldRotY, curWorldX, curWorldZ, dx, dz,
      playerFeetLocalY, currentFloor, ignoredItemId, playerRadius
    ) as 0 | 1 | 2;
    return {
      status,
      slideDx: ex.phys_slide_dx(),
      slideDz: ex.phys_slide_dz(),
    };
  }

  public static generateDistrictParcelsWasm(
    params: WasmSubdivisionParams,
    instance?: WasmCoreInstance | null
  ): WasmGeneratedParcel[] | null {
    const core = instance ?? WasmCoreBridge.getShared();
    if (!core || typeof core.exports.subdiv_generate_district_parcels !== 'function') return null;

    const ex = core.exports;
    const count = ex.subdiv_generate_district_parcels(
      params.originX,
      params.originZ,
      params.blockWidthM,
      params.blockDepthM,
      params.rotationY,
      TOPOLOGY_TO_CODE[params.topology] ?? 0,
      params.lotWidthM,
      params.lotDepthM,
      params.roadWidthM,
      params.baseGsbM,
      params.baseFloors,
      params.maxFloors,
      ZONE_TO_CODE[params.zoneType] ?? 0,
      (params.seed ?? 1337) >>> 0
    );

    if (count <= 0) return [];
    const cx = core.f32View(ex.subdiv_cx_ptr(), count);
    const cz = core.f32View(ex.subdiv_cz_ptr(), count);
    const w = core.f32View(ex.subdiv_width_ptr(), count);
    const d = core.f32View(ex.subdiv_depth_ptr(), count);
    const rot = core.f32View(ex.subdiv_rot_ptr(), count);
    const gsb = core.f32View(ex.subdiv_gsb_ptr(), count);
    const area = core.f32View(ex.subdiv_area_ptr(), count);
    const floors = core.i32View(ex.subdiv_floors_ptr(), count);
    const zones = core.i32View(ex.subdiv_zone_ptr(), count);

    const out = new Array<WasmGeneratedParcel>(count);
    for (let i = 0; i < count; i++) {
      out[i] = {
        cx: cx[i],
        cz: cz[i],
        width: w[i],
        depth: d[i],
        rotationY: rot[i],
        gsbM: gsb[i],
        areaM2: area[i],
        floors: floors[i],
        zoneType: CODE_TO_PARCEL_ZONE[zones[i]] ?? 'residential',
      };
    }
    return out;
  }

  public static analyzeStreetCorridorsBatchWasm(
    inputs: StreetCorridorSegmentInput[],
    instance?: WasmCoreInstance | null
  ): StreetCorridorAnalysisResult[] | null {
    const core = instance ?? WasmCoreBridge.getShared();
    if (!core || typeof core.exports.aesthetic_evaluate_corridors_batch !== 'function') return null;
    if (inputs.length === 0) return [];

    const ex = core.exports;
    const allResults: StreetCorridorAnalysisResult[] = [];
    const CHUNK_SIZE = 256;

    for (let start = 0; start < inputs.length; start += CHUNK_SIZE) {
      const end = Math.min(inputs.length, start + CHUNK_SIZE);
      const count = end - start;
      ex.aesthetic_reset_corridors();

      for (let i = start; i < end; i++) {
        const inp = inputs[i];
        const identicalCnt = inp.identicalBuildingCount || (inp.areBuildingsIdenticalInRow ? 10 : 0);
        const cIdx = ex.aesthetic_add_corridor(
          inp.averageBuildingHeightMeters,
          inp.streetWidthMeters,
          inp.hasTrees ? 1 : 0,
          ZONE_TO_CODE[inp.zoneType ?? 'residential'] ?? 0,
          inp.buildingFrontageMeters ?? -1.0,
          inp.lotFrontageMeters ?? 0.0,
          identicalCnt,
          inp.areBuildingsIdenticalInRow ? 1 : 0
        );
        if (cIdx < 0) return null;

        if (inp.buildingHeightsInRowFloors) {
          for (let k = 0; k < inp.buildingHeightsInRowFloors.length; k++) {
            ex.aesthetic_append_row_floor(cIdx, inp.buildingHeightsInRowFloors[k]);
          }
        }
        if (inp.setbackDistancesMeters) {
          for (let k = 0; k < inp.setbackDistancesMeters.length; k++) {
            ex.aesthetic_append_setback(cIdx, inp.setbackDistancesMeters[k]);
          }
        }
      }

      ex.aesthetic_evaluate_corridors_batch();

      const hwArr = core.f32View(ex.aesthetic_out_hw_ptr(), count);
      const statusArr = core.i32View(ex.aesthetic_out_status_ptr(), count);
      const wallArr = core.f32View(ex.aesthetic_out_wall_ptr(), count);
      const heightArr = core.i32View(ex.aesthetic_out_height_score_ptr(), count);
      const setbackArr = core.i32View(ex.aesthetic_out_setback_score_ptr(), count);
      const overallArr = core.i32View(ex.aesthetic_out_overall_ptr(), count);
      const warnMaskArr = core.i32View(ex.aesthetic_out_warn_mask_ptr(), count);

      for (let j = 0; j < count; j++) {
        const inp = inputs[start + j];
        const hwRatio = Number(hwArr[j].toFixed(2));
        const stCode = statusArr[j];
        const warnMask = warnMaskArr[j];
        const wallCont = Number(wallArr[j].toFixed(1));
        const warnings: string[] = [];
        const recommendations: string[] = [];

        let spatialStatus: StreetSpatialStatus = 'baik';
        let statusLabel = 'Proporsi Koridor Berimbang';

        if (stCode === 1) {
          spatialStatus = 'terlalu sempit';
          statusLabel = 'Koridor Terlalu Sempit (Urban Canyon)';
          warnings.push(
            `Rasio H/W ${hwRatio.toFixed(2)} membatasi bukaan langit, memicu efek lorong angin gelap dan akumulasi panas.`
          );
          recommendations.push(
            'Perlebar ruang jalan, buat set-back bertingkat (podium), atau batasi tinggi lantai bangunan.'
          );
        } else if (stCode === 2) {
          spatialStatus = 'terlalu terbuka';
          statusLabel = 'Koridor Terlalu Terbuka';
          warnings.push(
            `Rasio H/W ${hwRatio.toFixed(2)} tanpa pohon peneduh menghilangkan rasa pelingkup ruang (sense of enclosure).`
          );
          recommendations.push(
            'Tanam deretan pohon peneduh tepi jalan atau bangun kanopi peneduh pejalan kaki.'
          );
        } else if (hwRatio <= 0.25 && inp.hasTrees) {
          statusLabel = 'Koridor Terbuka Hijau (Didukung Pepohonan)';
        } else {
          const zt = inp.zoneType ?? 'residential';
          const isIdeal =
            (zt === 'commercial' && hwRatio >= 0.45 && hwRatio <= 1.2) ||
            (hwRatio >= 0.3 && hwRatio <= 0.8);
          if (isIdeal) statusLabel = 'Proporsi Koridor Nyaman (Ideal)';
        }

        if ((warnMask & 4) !== 0) {
          warnings.push(
            `Kontinuitas fasad komersial (${wallCont.toFixed(0)}%) di bawah anjuran 75%, mengurangi daya tarik pedestrian.`
          );
          recommendations.push(
            'Rapatkan deretan etalase ruko atau hubungkan celah antar bangunan dengan arkade / pergola.'
          );
        }

        if ((warnMask & 8) !== 0) {
          warnings.push(
            'Ritme tinggi bangunan terlalu monoton atau terjadi lompatan lantai ekstrem pada koridor jalan.'
          );
          recommendations.push(
            'Gunakan variasi artikulasi atap, balkon, atau aksen warna pada fasad unit-unit yang berjejer.'
          );
        }

        allResults.push({
          heightToWidthRatio: hwRatio,
          spatialStatus,
          statusLabel,
          wallContinuityPercentage: wallCont,
          heightVariationScore: heightArr[j],
          setbackConsistencyScore: setbackArr[j],
          overallStreetAestheticScore: overallArr[j],
          warnings,
          recommendations,
          literatureNote:
            'Allan B. Jacobs (1993) "Great Streets"; Permen PUPR RDTR Koridor Jalan Perkotaan.',
        });
      }
    }

    return allResults;
  }
}
