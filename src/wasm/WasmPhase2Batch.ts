import { BuildingManager } from '../buildings/BuildingManager';
import type { BuildingInstance } from '../buildings/PrefabTypes';
import type { RoadManager } from '../roads/RoadManager';
import type { LandscapeManager } from '../world/LandscapeManager';
import type { LotManager } from '../zones/LotManager';
import { advancedBuildingCodeRegistry } from '../zones/AdvancedBuildingCode';
import { BuildingCatalogRegistry } from '../buildings/BuildingCatalogRegistry';
import { InteriorInteractiveSystem } from '../buildings/InteriorInteractiveSystem';
import { calculateSolarPosition } from '../core/math/SolarPosition';
import { WasmCoreBridge, WasmCoreInstance } from './WasmCoreBridge';

export interface WasmAcousticBatchResult {
  buildingId: string;
  roadNoiseDba: number;
  activityNoiseDba: number;
  gsbAttenuationDba: number;
  treeBufferDba: number;
  receivedNoiseDba: number;
  facadeDampingDba: number;
  indoorNoiseDba: number;
  status: 'calm' | 'moderate' | 'noisy';
  hasVentilationNoiseDilemma: boolean;
  isSniCompliant: boolean;
}

export interface WasmThermalBatchResult {
  buildingId: string;
  indoorEstimatedTempC: number;
  neighborhoodCoolingC: number;
  neighborhoodHeatIslandC: number;
  neighborhoodRunoffSurplusM3Hr: number;
  neighborhoodWaterAbsorptionAidM3Hr: number;
  acPowerKw: number;
  monthlyAcCostIdr: number;
  crossVentilationScore: number;
  hasCrossVentilation: boolean;
  hasShadeTreesNearby: boolean;
}

export interface WasmSolarBatchResult {
  buildingId: string;
  northScore: number;
  southScore: number;
  eastScore: number;
  westScore: number;
  overallComfortScore: number;
  shadowLengthMeters: number;
}

export interface WasmCandidateFootprint {
  x: number;
  z: number;
  width: number;
  length: number;
  rotationY: number;
  gsbMargin: number;
}

export interface WasmCandidateCheckResult {
  validCount: number;
  flags: Int32Array; // 0=valid, 1=building_overlap, 2=road_intrusion, 3=both
}

export interface WasmLotSpatialMatch {
  building: BuildingInstance;
  oobFlag: 0 | 1 | 2; // 0=inside, 1=OUT_OF_BOUNDS, 2=CROSS_LOTS
}

export interface WasmLotSpatialResult {
  matches: WasmLotSpatialMatch[];
  groundArea: number;
  totalFloorArea: number;
  highestFloor: number;
  minGsbFront: number;
  minGsbSide: number;
  minGsbRear: number;
}

const COMMERCIAL_ACTIVITY_NOISE: Record<string, number> = {
  resto_mie_gacoan: 72.0,
  mall_grand_atrium: 70.0,
  pasar_rakyat_modern: 71.0,
  stasiun_komuter_heritage: 74.0,
  burger_drivethru: 68.0,
  supermarket_lifestyle: 67.0,
  cafe_roastery: 65.0,
  coffeelounge_2fl: 64.0,
};

function resolveCore(core?: WasmCoreInstance | null): WasmCoreInstance | null {
  return core ?? WasmCoreBridge.getShared();
}

const CROSS_VENTILATED_FALLBACK_PRESETS = new Set([
  'joglo',
  'limasan',
  'house_36',
  'house_54',
  'villa_2fl',
  'community_hall',
  'school',
]);

function evaluateBuildingCrossVent(bld: BuildingInstance): boolean {
  if (bld.floors && bld.floors.length > 0) {
    const sidesWithOpenings = new Set<number>();
    for (const floor of bld.floors) {
      if (!floor.walls) continue;
      for (let i = 0; i < floor.walls.length; i++) {
        const w = floor.walls[i];
        if (
          w.openings &&
          w.openings.some(
            (op) => op.type.startsWith('window') || op.type.startsWith('door') || op.type === 'balcony'
          )
        ) {
          sidesWithOpenings.add(i % 4);
        }
      }
    }
    return sidesWithOpenings.size >= 2;
  }
  const cat = bld.presetKey ? BuildingCatalogRegistry.getBuilding(bld.presetKey) : undefined;
  if (cat) return cat.hasCrossVentilation;
  return CROSS_VENTILATED_FALLBACK_PRESETS.has(bld.presetKey || '');
}

function uploadUrbanAnalysisScene(
  core: WasmCoreInstance,
  buildingManager: BuildingManager,
  roadManager?: RoadManager | null,
  landscapeManager?: LandscapeManager | null,
  lotManager?: LotManager | null
): { blds: BuildingInstance[]; hasCrossVentFlags: boolean[] } {
  const ex = core.exports;
  ex.analysis_reset();

  const blds: BuildingInstance[] = [];
  const hasCrossVentFlags: boolean[] = [];
  const doorSys = InteriorInteractiveSystem.getInstance();

  for (const bld of buildingManager.buildings.values()) {
    const cat = bld.presetKey ? BuildingCatalogRegistry.getBuilding(bld.presetKey) : undefined;
    const hasCrossVent = evaluateBuildingCrossVent(bld);
    const overhang = bld.roofOverhang ?? cat?.defaultOverhang ?? 1.2;
    const lot = lotManager?.getLotForBuilding(bld.id);
    const gsbFront = lot?.metrics?.gsbFrontActualM || lot?.metrics?.gsbDistanceM || 3.0;
    const commEmission = bld.presetKey ? (COMMERCIAL_ACTIVITY_NOISE[bld.presetKey] ?? 0.0) : 0.0;
    const doorOpen = doorSys.getBuildingDoorOpenFactor(bld.id);
    const floorCount = Math.max(1, bld.floorCount || 1);
    const floorH = bld.floorHeight || 3.2;
    const totalArea =
      typeof BuildingManager?.getBuildingTotalFloorArea === 'function'
        ? BuildingManager.getBuildingTotalFloorArea(bld)
        : (bld.width || 8) * (bld.length || 8) * floorCount;
    const isJogloOrHall = bld.presetKey === 'joglo' || bld.presetKey === 'community_hall' ? 1 : 0;
    const riverCoolingBonus = landscapeManager
      ? (() => {
          const rb = advancedBuildingCodeRegistry.checkRiverBufferBenefits(bld, landscapeManager);
          return rb.hasShadeTrees ? Math.abs(rb.microclimateBonusC) : 0.0;
        })()
      : 0.0;

    const idx = ex.analysis_add_building(
      bld.position.x,
      bld.position.z,
      bld.width || 8,
      bld.length || 8,
      bld.rotationY || 0,
      floorCount * floorH,
      totalArea,
      overhang,
      gsbFront,
      commEmission,
      doorOpen,
      riverCoolingBonus,
      hasCrossVent ? 1 : 0,
      bld.category === 'commercial' ? 1 : 0,
      isJogloOrHall
    );
    if (idx >= 0) {
      blds.push(bld);
      hasCrossVentFlags.push(hasCrossVent);
    }
  }

  if (roadManager) {
    for (const edge of roadManager.graph.edges.values()) {
      const p1 = roadManager.graph.nodes.get(edge.startNodeId)?.position;
      const p2 = roadManager.graph.nodes.get(edge.endNodeId)?.position;
      if (!p1 || !p2) continue;
      const w = edge.customProfile?.width || 8.0;
      let baseEmission = 58.0;
      if (w <= 5.0) baseEmission = 48.0;
      else if (w >= 16.0) baseEmission = 76.0;
      else if (w >= 10.0) baseEmission = 68.0;
      ex.analysis_add_road((p1.x + p2.x) * 0.5, (p1.z + p2.z) * 0.5, w, baseEmission);
    }
  }

  if (landscapeManager) {
    for (const item of landscapeManager.items.values()) {
      const isTree = item.type === 'shade_tree' || item.type.startsWith('tree_') ? 1 : 0;
      let specificCool = 0.0;
      if (item.type === 'tree_tabebuya_pink' || item.type === 'tree_tabebuya_gold') specificCool = 2.0;
      else if (item.type === 'tree_flamboyan') specificCool = 2.4;
      else if (item.type === 'tree_banyan_kurung') specificCool = 3.2;
      else if (item.type === 'fountain_reflecting_pool' || item.type === 'flora_lotus_water') specificCool = 2.5;
      else if (item.type === 'tree_asam_jawa') specificCool = 2.8;
      else if (item.type === 'street_timber_pergola') specificCool = 1.5;

      const denseAcoustic =
        item.type === 'flora_yellow_bamboo' || item.type === 'tree_banyan_kurung' ? 5.0 : 0.0;

      if (isTree || specificCool > 0 || denseAcoustic > 0) {
        ex.analysis_add_tree(item.position.x, item.position.z, specificCool, denseAcoustic, isTree);
      }
    }
  }

  if (lotManager) {
    for (const lot of lotManager.lots.values()) {
      const kdh = lot.metrics?.kdhPercent ?? ((lot as any).kdhMin !== undefined ? (lot as any).kdhMin * 100 : 0);
      const kdb = lot.metrics?.kdbPercent ?? ((lot as any).kdbMax !== undefined ? (lot as any).kdbMax * 100 : 0);
      ex.analysis_add_lot(lot.position.x, lot.position.z, kdh, kdb);
    }
  }

  return { blds, hasCrossVentFlags };
}

/**
 * Batch C++20/WASM Environmental Physics & Spatial Zoning Accelerators (Phase 2).
 * Returns `null` when WASM isn't loaded yet so callers cleanly fall back to TS.
 */
export class WasmPhase2Batch {
  public static evaluateCityAcoustics(
    buildingManager: BuildingManager,
    roadManager: RoadManager,
    landscapeManager: LandscapeManager,
    lotManager?: LotManager,
    coreArg?: WasmCoreInstance | null
  ): Map<string, WasmAcousticBatchResult> | null {
    const core = resolveCore(coreArg);
    if (!core) return null;

    const { blds } = uploadUrbanAnalysisScene(core, buildingManager, roadManager, landscapeManager, lotManager);
    const n = blds.length;
    const out = new Map<string, WasmAcousticBatchResult>();
    if (n === 0) return out;

    const ex = core.exports;
    ex.analysis_evaluate_acoustics();

    const roadArr = core.f32View(ex.analysis_ac_road_ptr(), n);
    const actArr = core.f32View(ex.analysis_ac_activity_ptr(), n);
    const gsbArr = core.f32View(ex.analysis_ac_gsb_ptr(), n);
    const treeArr = core.f32View(ex.analysis_ac_tree_ptr(), n);
    const outArr = core.f32View(ex.analysis_ac_outdoor_ptr(), n);
    const dampArr = core.f32View(ex.analysis_ac_damping_ptr(), n);
    const inArr = core.f32View(ex.analysis_ac_indoor_ptr(), n);
    const statusArr = core.i32View(ex.analysis_ac_status_ptr(), n);
    const dilemmaArr = core.u8View(ex.analysis_ac_dilemma_ptr(), n);

    for (let i = 0; i < n; i++) {
      const b = blds[i];
      const sc = statusArr[i];
      const status: 'calm' | 'moderate' | 'noisy' = sc === 2 ? 'noisy' : sc === 1 ? 'moderate' : 'calm';
      const threshold = b.category === 'commercial' ? 65.0 : 55.0;
      out.set(b.id, {
        buildingId: b.id,
        roadNoiseDba: roadArr[i],
        activityNoiseDba: actArr[i],
        gsbAttenuationDba: gsbArr[i],
        treeBufferDba: treeArr[i],
        receivedNoiseDba: outArr[i],
        facadeDampingDba: dampArr[i],
        indoorNoiseDba: inArr[i],
        status,
        hasVentilationNoiseDilemma: dilemmaArr[i] === 1,
        isSniCompliant: outArr[i] <= threshold,
      });
    }
    return out;
  }

  public static evaluateCityThermal(
    buildingManager: BuildingManager,
    landscapeManager: LandscapeManager,
    lotManager?: LotManager,
    outdoorBaselineTempC: number = 32.5,
    coreArg?: WasmCoreInstance | null
  ): Map<string, WasmThermalBatchResult> | null {
    const core = resolveCore(coreArg);
    if (!core) return null;

    const { blds, hasCrossVentFlags } = uploadUrbanAnalysisScene(
      core,
      buildingManager,
      null,
      landscapeManager,
      lotManager
    );
    const n = blds.length;
    const out = new Map<string, WasmThermalBatchResult>();
    if (n === 0) return out;

    const ex = core.exports;
    ex.analysis_evaluate_thermal(outdoorBaselineTempC);

    const indoor = core.f32View(ex.analysis_th_indoor_ptr(), n);
    const cool = core.f32View(ex.analysis_th_cool_ptr(), n);
    const heat = core.f32View(ex.analysis_th_heat_ptr(), n);
    const runoff = core.f32View(ex.analysis_th_runoff_ptr(), n);
    const waterAid = core.f32View(ex.analysis_th_water_aid_ptr(), n);
    const acKw = core.f32View(ex.analysis_th_ac_kw_ptr(), n);
    const acCost = core.f32View(ex.analysis_th_ac_cost_ptr(), n);
    const ventScore = core.i32View(ex.analysis_th_vent_score_ptr(), n);
    const hasShade = core.u8View(ex.analysis_th_shade_ptr(), n);

    for (let i = 0; i < n; i++) {
      const b = blds[i];
      out.set(b.id, {
        buildingId: b.id,
        indoorEstimatedTempC: indoor[i],
        neighborhoodCoolingC: cool[i],
        neighborhoodHeatIslandC: heat[i],
        neighborhoodRunoffSurplusM3Hr: runoff[i],
        neighborhoodWaterAbsorptionAidM3Hr: waterAid[i],
        acPowerKw: acKw[i],
        monthlyAcCostIdr: acCost[i],
        crossVentilationScore: ventScore[i],
        hasCrossVentilation: hasCrossVentFlags[i],
        hasShadeTreesNearby: hasShade[i] === 1,
      });
    }
    return out;
  }

  public static evaluateCitySolar(
    buildingManager: BuildingManager,
    currentHour: number = 14.0,
    dayOfYear: number = 172,
    coreArg?: WasmCoreInstance | null
  ): Map<string, WasmSolarBatchResult> | null {
    const core = resolveCore(coreArg);
    if (!core) return null;

    const { blds } = uploadUrbanAnalysisScene(core, buildingManager, null, null, null);
    const n = blds.length;
    const out = new Map<string, WasmSolarBatchResult>();
    if (n === 0) return out;

    const coords = calculateSolarPosition(currentHour, dayOfYear);
    const ex = core.exports;
    ex.analysis_evaluate_solar(
      coords.direction.x,
      coords.direction.y,
      coords.direction.z,
      coords.altitude,
      coords.intensity,
      coords.isDaylight ? 1 : 0
    );

    const north = core.f32View(ex.analysis_sol_north_ptr(), n);
    const south = core.f32View(ex.analysis_sol_south_ptr(), n);
    const east = core.f32View(ex.analysis_sol_east_ptr(), n);
    const west = core.f32View(ex.analysis_sol_west_ptr(), n);
    const comfort = core.f32View(ex.analysis_sol_comfort_ptr(), n);
    const shadow = core.f32View(ex.analysis_sol_shadow_ptr(), n);

    for (let i = 0; i < n; i++) {
      const b = blds[i];
      out.set(b.id, {
        buildingId: b.id,
        northScore: north[i],
        southScore: south[i],
        eastScore: east[i],
        westScore: west[i],
        overallComfortScore: comfort[i],
        shadowLengthMeters: shadow[i],
      });
    }
    return out;
  }

  /**
   * Batch 2D OBB SAT + Road GSB Corridor Clearance check in C++20 SpatialHashGrid.
   */
  public static checkCandidateFootprintsBatch(
    buildingManager: BuildingManager,
    roadManager: RoadManager | null,
    candidates: WasmCandidateFootprint[],
    buildingPadMargin: number = 0.5,
    coreArg?: WasmCoreInstance | null
  ): WasmCandidateCheckResult | null {
    const core = resolveCore(coreArg);
    if (!core) return null;

    const ex = core.exports;
    ex.zoning_reset();

    for (const b of buildingManager.buildings.values()) {
      ex.zoning_add_existing_obb(
        b.position.x,
        b.position.z,
        b.width || 8,
        b.length || 8,
        b.rotationY || 0,
        buildingPadMargin
      );
    }

    if (roadManager) {
      for (const edge of roadManager.graph.edges.values()) {
        const p1 = roadManager.graph.nodes.get(edge.startNodeId)?.position;
        const p2 = roadManager.graph.nodes.get(edge.endNodeId)?.position;
        if (!p1 || !p2) continue;
        const halfW = (edge.customProfile?.width || 8.0) * 0.5;
        ex.zoning_add_road_seg(p1.x, p1.z, p2.x, p2.z, halfW);
      }
    }

    ex.zoning_clear_candidates();
    const limit = Math.min(candidates.length, 1024);
    for (let i = 0; i < limit; i++) {
      const c = candidates[i];
      ex.zoning_add_candidate_obb(c.x, c.z, c.width, c.length, c.rotationY, c.gsbMargin);
    }

    const validCount = ex.zoning_check_candidates_batch();
    const flagsView = core.i32View(ex.zoning_candidate_flags_ptr(), limit);
    return { validCount, flags: new Int32Array(flagsView) };
  }

  /**
   * Batch C++20/WASM Lot-Building spatial containment, OUT_OF_BOUNDS/CROSS_LOTS detection,
   * and Front/Side/Rear GSB segment distance evaluation for LotManager.evaluateAllLots().
   */
  public static evaluateLotsSpatialBatch(
    lotManager: LotManager,
    buildingManager: BuildingManager,
    coreArg?: WasmCoreInstance | null
  ): Map<string, WasmLotSpatialResult> | null {
    const core = resolveCore(coreArg);
    const ex = core?.exports;
    if (!core || !ex || typeof ex.zoning_spatial_evaluate_batch !== 'function') return null;

    const lots = Array.from(lotManager.lots.values());
    const nLots = lots.length;
    if (nLots === 0) return new Map();
    if (nLots > 512) return null;

    const blds: BuildingInstance[] = [];
    for (const bld of buildingManager.buildings.values()) {
      blds.push(bld);
    }
    if (blds.length > 1024) return null;

    ex.zoning_spatial_reset();
    const lotVertsView = core.f32View(ex.zoning_spatial_lot_verts_ptr(), 4096 * 2);
    const bldVertsView = core.f32View(ex.zoning_spatial_bld_verts_ptr(), 8192 * 2);

    let lotVertCursor = 0;
    for (let li = 0; li < nLots; li++) {
      const lot = lots[li];
      const corners = lotManager.getLotCorners2D(lot);
      if (corners.length < 3 || lotVertCursor + corners.length > 4096) return null;

      const offset = lotVertCursor;
      for (let k = 0; k < corners.length; k++) {
        lotVertsView[(offset + k) * 2 + 0] = corners[k].x;
        lotVertsView[(offset + k) * 2 + 1] = corners[k].y;
      }
      lotVertCursor += corners.length;

      const { frontIdx, rearIdx, sideIndices } = lotManager.getLotEdgeClassification(lot);
      const side0 = sideIndices.length > 0 ? sideIndices[0] : -1;
      const side1 = sideIndices.length > 1 ? sideIndices[1] : -1;
      const isParking = lot.zone === 'parking_lot' ? 1 : 0;

      if (ex.zoning_spatial_add_lot(offset, corners.length, frontIdx, rearIdx, side0, side1, isParking) < 0) {
        return null;
      }
    }

    const uploadedBlds: BuildingInstance[] = [];
    let bldVertCursor = 0;
    for (let bi = 0; bi < blds.length; bi++) {
      const bld = blds[bi];
      const fp = BuildingManager.getBuildingWorldFootprint(bld);
      if (fp.length < 3) continue;
      if (bldVertCursor + fp.length > 8192) return null;

      const offset = bldVertCursor;
      for (let k = 0; k < fp.length; k++) {
        bldVertsView[(offset + k) * 2 + 0] = fp[k].x;
        bldVertsView[(offset + k) * 2 + 1] = fp[k].y;
      }
      bldVertCursor += fp.length;

      const bldGround = BuildingManager.getBuildingGroundArea(bld);
      const bldTotal = BuildingManager.getBuildingTotalFloorArea(bld);
      if (
        ex.zoning_spatial_add_bld(
          offset,
          fp.length,
          bld.position.x,
          bld.position.z,
          bldGround,
          bldTotal,
          bld.floorCount || 1
        ) < 0
      ) {
        return null;
      }
      uploadedBlds.push(bld);
    }

    const totalMatches = ex.zoning_spatial_evaluate_batch();
    if (totalMatches < 0) return null;

    const matchBldPtr = core.i32View(ex.zoning_spatial_match_bld_ptr(), totalMatches);
    const matchOobPtr = core.u8View(ex.zoning_spatial_match_oob_ptr(), totalMatches);
    const lotOffsets = core.i32View(ex.zoning_spatial_lot_offset_ptr(), nLots);
    const lotCounts = core.i32View(ex.zoning_spatial_lot_count_ptr(), nLots);
    const lotGrounds = core.f32View(ex.zoning_spatial_lot_ground_ptr(), nLots);
    const lotFloors = core.f32View(ex.zoning_spatial_lot_floor_ptr(), nLots);
    const lotMaxFloors = core.i32View(ex.zoning_spatial_lot_max_floors_ptr(), nLots);
    const lotGsbFront = core.f32View(ex.zoning_spatial_lot_gsb_front_ptr(), nLots);
    const lotGsbSide = core.f32View(ex.zoning_spatial_lot_gsb_side_ptr(), nLots);
    const lotGsbRear = core.f32View(ex.zoning_spatial_lot_gsb_rear_ptr(), nLots);

    const resultMap = new Map<string, WasmLotSpatialResult>();
    for (let li = 0; li < nLots; li++) {
      const mOffset = lotOffsets[li];
      const mCount = lotCounts[li];
      const matches: WasmLotSpatialMatch[] = new Array(mCount);
      for (let m = 0; m < mCount; m++) {
        const bIdx = matchBldPtr[mOffset + m];
        const flag = matchOobPtr[mOffset + m];
        matches[m] = {
          building: uploadedBlds[bIdx],
          oobFlag: flag === 2 ? 2 : flag === 1 ? 1 : 0,
        };
      }
      resultMap.set(lots[li].id, {
        matches,
        groundArea: lotGrounds[li],
        totalFloorArea: lotFloors[li],
        highestFloor: lotMaxFloors[li],
        minGsbFront: lotGsbFront[li] < 0 ? Infinity : lotGsbFront[li],
        minGsbSide: lotGsbSide[li] < 0 ? Infinity : lotGsbSide[li],
        minGsbRear: lotGsbRear[li] < 0 ? Infinity : lotGsbRear[li],
      });
    }

    return resultMap;
  }
}
