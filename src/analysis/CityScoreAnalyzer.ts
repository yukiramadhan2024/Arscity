import * as THREE from 'three';
import { Engine } from '../core/engine/Engine';
import { RoadManager } from '../roads/RoadManager';
import { BuildingManager } from '../buildings/BuildingManager';
import { LandscapeManager } from '../world/LandscapeManager';
import { LotManager } from '../zones/LotManager';
import { BuildingCatalogRegistry } from '../buildings/BuildingCatalogRegistry';
import { costEstimator } from '../simulation/CostEstimator';
import { simulationWorkerBridge } from '../simulation/SimulationWorkerBridge';
import { runoffSimulator } from '../simulation/RunoffSimulator';
import { acousticAnalyzer } from './AcousticAnalyzer';
import { WasmCoreBridge } from '../wasm/WasmCoreBridge';

export interface PublicFacilityCoverage {
  buildingId: string;
  name: string;
  position: THREE.Vector3;
  type: 'school' | 'mosque' | 'puskesmas' | 'retail';
  coverageRadiusM: number;
}

export interface CityUrbanScore {
  walkabilityPercent: number;        // Percentage of residences within 400m of essential facilities via road network
  greenSpaceRatioPercent: number;    // RTH Kota % (Target 30% per UU No. 26/2007)
  isGreenSpaceTargetMet: boolean;
  surfaceHeatIslandIndex: number;    // Surface heat index (°C relative delta)
  roadConnectivityRatio: number;     // Ratio of connected junctions vs cul-de-sacs
  overallSustainabilityScore: number; // 0 to 100
  aestheticScoreBonus?: number;       // Bonus up to +15 poin for placemaking elements
  facilities: PublicFacilityCoverage[];
  isolatedBuildingIds: string[];    // Buildings with no road access within 50m
  isolatedLotIds: string[];         // Lots with no road access within 50m
  reachableEdgeIds: string[];        // Edges within 400m walk network of public facilities
}

export interface CityScoreSettings {
  walkabilityRadiusM: number;       // default 400 m (Permen PU 03/2014)
  targetGreenSpacePercent: number;  // default 30 % (UU 26/2007)
}

export class CityScoreAnalyzer {
  private static instance: CityScoreAnalyzer;

  public settings: CityScoreSettings = {
    walkabilityRadiusM: 400.0,
    targetGreenSpacePercent: 30.0
  };

  public static getInstance(): CityScoreAnalyzer {
    if (!this.instance) {
      this.instance = new CityScoreAnalyzer();
    }
    return this.instance;
  }

  /**
   * Evaluates overall city metrics: 400m walkability via road network, RTH (green space ratio),
   * UHI heat index, and connectivity.
   */
  public evaluateCity(
    buildingManager: BuildingManager,
    roadManager: RoadManager,
    landscapeManager: LandscapeManager,
    lotManager?: LotManager
  ): CityUrbanScore {
    // 1. Identify public facilities
    const facilities: PublicFacilityCoverage[] = [];
    const residentialBuildings: { id: string; position: THREE.Vector3 }[] = [];
    const isolatedBuildingIds: string[] = [];
    const isolatedLotIds: string[] = [];
    const reachableEdgeSet = new Set<string>();

    for (const bld of buildingManager.buildings.values()) {
      if (bld.presetKey === 'school') {
        facilities.push({ buildingId: bld.id, name: bld.name, position: bld.position, type: 'school', coverageRadiusM: this.settings.walkabilityRadiusM });
      } else if (bld.presetKey === 'mosque') {
        facilities.push({ buildingId: bld.id, name: bld.name, position: bld.position, type: 'mosque', coverageRadiusM: this.settings.walkabilityRadiusM });
      } else if (bld.presetKey === 'puskesmas' || bld.presetKey === 'apotek_klinik_24jam') {
        facilities.push({ buildingId: bld.id, name: bld.name, position: bld.position, type: 'puskesmas', coverageRadiusM: this.settings.walkabilityRadiusM });
      } else if (
        bld.presetKey === 'minimarket' ||
        bld.presetKey === 'ruko_3fl' ||
        bld.presetKey === 'community_hall' ||
        (bld.presetKey && BuildingCatalogRegistry.isPublicAmenity(bld.presetKey))
      ) {
        facilities.push({ buildingId: bld.id, name: bld.name, position: bld.position, type: 'retail', coverageRadiusM: this.settings.walkabilityRadiusM });
      } else {
        residentialBuildings.push({ id: bld.id, position: bld.position });
      }
    }

    // Collect road edges reachable within 400m from each facility along network
    if (typeof roadManager.graph?.getReachableEdges === 'function') {
      for (const fac of facilities) {
        const edges = roadManager.graph.getReachableEdges(fac.position, this.settings.walkabilityRadiusM);
        for (const eId of edges) reachableEdgeSet.add(eId);
      }
    }

    // Check road connectivity and walkability for residential buildings
    let coveredResidences = 0;
    for (const res of residentialBuildings) {
      if (typeof roadManager.graph?.findNearestNode === 'function') {
        const nearestNode = roadManager.graph.findNearestNode(res.position, 50.0);
        if (!nearestNode) {
          isolatedBuildingIds.push(res.id);
          continue;
        }
      }

      // Check walkability to any facility along connected road network
      let isCovered = false;
      for (const fac of facilities) {
        if (typeof roadManager.graph?.getNetworkWalkDistance === 'function') {
          const walkDist = roadManager.graph.getNetworkWalkDistance(fac.position, res.position, this.settings.walkabilityRadiusM);
          if (walkDist !== null && walkDist <= this.settings.walkabilityRadiusM) {
            isCovered = true;
            break;
          }
        } else {
          // Fallback to Euclidean distance if graph pathfinding methods are not mocked
          const dist = new THREE.Vector2(res.position.x - fac.position.x, res.position.z - fac.position.z).length();
          if (dist <= this.settings.walkabilityRadiusM) {
            isCovered = true;
            break;
          }
        }
      }

      if (isCovered) {
        coveredResidences++;
      }
    }

    // Check isolated lots
    if (lotManager) {
      for (const lot of lotManager.lots.values()) {
        if (typeof roadManager.graph?.findNearestNode === 'function') {
          const nearest = roadManager.graph.findNearestNode(lot.position, 50.0);
          if (!nearest) {
            isolatedLotIds.push(lot.id);
          }
        }
      }
    }

    const walkabilityPercent = residentialBuildings.length > 0
      ? Math.round((coveredResidences / residentialBuildings.length) * 100)
      : (facilities.length > 0 ? 100 : 0);

    // 2. Calculate Green Space Ratio (RTH Kota)
    let totalBuiltFootprintM2 = 0;
    for (const bld of buildingManager.buildings.values()) {
      totalBuiltFootprintM2 += (bld.width * bld.length);
    }

    let roadAreaM2 = 0;
    for (const edge of roadManager.graph.edges.values()) {
      const w = edge.customProfile?.width || 8.0;
      roadAreaM2 += (edge.length || 0) * w;
    }

    let greenAreaM2 = 0;
    let aestheticScoreBonus = 0;
    for (const item of landscapeManager.items.values()) {
      if (item.type === 'grass_garden' || item.type === 'bioswale_channel' || item.type === 'river_segment') {
        greenAreaM2 += (item.width || 4) * (item.length || 4);
      } else if (item.type === 'shade_tree' || item.type.startsWith('tree_') || item.type.startsWith('flora_')) {
        const r = item.radius || 3.0;
        greenAreaM2 += Math.PI * r * r;
      } else if (item.type === 'retention_pond' || item.type === 'fountain_reflecting_pool' || item.type === 'waterfront_wood_deck' || item.type === 'pavilion_garden_gazebo') {
        greenAreaM2 += (item.width || 6) * (item.length || 6) * 0.5;
      }

      // Placemaking & Visual Quality bonus (Statues, Tugu, Amphitheater, Malioboro bollards/benches, Pergolas, etc.)
      if (
        item.type === 'monument_tugu_jogja' ||
        item.type === 'sculpture_kinetic_steel' ||
        item.type === 'sculpture_candi_stone' ||
        item.type === 'sculpture_wayang_corten' ||
        item.type === 'fountain_reflecting_pool' ||
        item.type === 'monument_clock_tower' ||
        item.type === 'plaza_mini_amphitheater' ||
        item.type === 'street_malioboro_bollards' ||
        item.type === 'street_timber_pergola' ||
        item.type === 'gate_candi_bentar' ||
        item.type === 'bridge_green_pedestrian' ||
        item.type === 'street_festoon_lights' ||
        item.type === 'waterfront_wood_deck'
      ) {
        aestheticScoreBonus += 2.5;
      }
    }
    aestheticScoreBonus = Math.min(15, Math.round(aestheticScoreBonus));

    const totalDevelopedAreaM2 = Math.max(1000, totalBuiltFootprintM2 + roadAreaM2 + greenAreaM2);
    const greenSpaceRatioPercent = Math.min(100, Math.round((greenAreaM2 / totalDevelopedAreaM2) * 100));
    const isGreenSpaceTargetMet = greenSpaceRatioPercent >= this.settings.targetGreenSpacePercent;

    // 3. Surface Urban Heat Island (UHI) Index (°C delta)
    // Dark asphalt & roofs trap heat; tree canopy & grass provide cooling
    const heatLoad = (totalBuiltFootprintM2 * 0.85 + roadAreaM2 * 1.1) / totalDevelopedAreaM2;
    const coolLoad = (greenAreaM2 * 1.5) / totalDevelopedAreaM2;
    const surfaceHeatIslandIndex = Math.round((heatLoad * 4.0 - coolLoad * 3.5 + 28.5) * 10) / 10;

    // 4. Road Connectivity Ratio
    let junctions = 0;
    let deadEnds = 0;
    for (const node of roadManager.graph.nodes.values()) {
      if (node.connectedEdgeIds.length >= 3) junctions++;
      else if (node.connectedEdgeIds.length === 1) deadEnds++;
    }
    const roadConnectivityRatio = (deadEnds + junctions) > 0
      ? Math.round((junctions / Math.max(1, deadEnds + junctions)) * 100) / 100
      : 1.0;

    // 5. Overall Sustainability Score
    let score = Math.round(
      (walkabilityPercent * 0.35) +
      (Math.min(100, (greenSpaceRatioPercent / this.settings.targetGreenSpacePercent) * 100) * 0.40) +
      (Math.min(100, roadConnectivityRatio * 100) * 0.25) +
      aestheticScoreBonus
    );
    score = Math.max(10, Math.min(100, score));

    return {
      walkabilityPercent,
      greenSpaceRatioPercent,
      isGreenSpaceTargetMet,
      surfaceHeatIslandIndex,
      roadConnectivityRatio,
      overallSustainabilityScore: score,
      aestheticScoreBonus,
      facilities,
      isolatedBuildingIds,
      isolatedLotIds,
      reachableEdgeIds: Array.from(reachableEdgeSet)
    };
  }
  public async evaluateCityAcousticsAsync(engine: {
    buildingManager: BuildingManager;
    roadManager: RoadManager;
    landscapeManager: LandscapeManager;
    lotManager: LotManager;
  }) {
    return simulationWorkerBridge.evaluateAcoustics(
      engine.buildingManager,
      engine.roadManager,
      engine.landscapeManager,
      engine.lotManager
    );
  }

  public static evaluateCityEconomyViaWasm(params: {
    buildings: ReadonlyArray<{ x: number; z: number; footprintM2: number; floors: number; zoneClass?: number }>;
    stops?: ReadonlyArray<{ x: number; z: number }>;
    cityGreenKdhPct?: number;
    renewableSolarKwhYr?: number;
  }): {
    totalCapexIdrM: number;
    annualTaxIdrM: number;
    population: number;
    jobs: number;
    powerPeakKva: number;
    waterDemandM3Day: number;
    transitCoveragePct: number;
    sustainabilityIndex: number;
  } | null {
    const inst = WasmCoreBridge.getShared();
    if (!inst || typeof inst.exports.city_econ_evaluate !== 'function') {
      return null;
    }
    const ex = inst.exports;
    ex.city_econ_reset();
    for (let i = 0; i < Math.min(512, params.buildings.length); i++) {
      const b = params.buildings[i];
      ex.city_econ_add_building(b.x, b.z, b.footprintM2, b.floors, b.zoneClass ?? 0);
    }
    if (params.stops) {
      for (let i = 0; i < Math.min(64, params.stops.length); i++) {
        ex.city_econ_add_stop(params.stops[i].x, params.stops[i].z);
      }
    }
    const sustainabilityIndex = ex.city_econ_evaluate(
      params.cityGreenKdhPct ?? 32,
      params.renewableSolarKwhYr ?? 45000
    );
    return {
      totalCapexIdrM: ex.city_econ_total_capex(),
      annualTaxIdrM: ex.city_econ_annual_tax(),
      population: ex.city_econ_population(),
      jobs: ex.city_econ_jobs(),
      powerPeakKva: ex.city_econ_power_kva(),
      waterDemandM3Day: ex.city_econ_water_m3d(),
      transitCoveragePct: ex.city_econ_transit_cov_pct(),
      sustainabilityIndex,
    };
  }
}

export const cityScoreAnalyzer = CityScoreAnalyzer.getInstance();

export interface ScenarioSnapshot {
  id: string;
  name: string;
  timestamp: number;
  buildingCount: number;
  averageIndoorTempC: number;
  totalRunoffDischargeM3Hr: number;
  averageResidentialNoiseDba: number;
  cityKdhPercent: number;
  cityKdbPercent: number;
  walkabilityScore: number;
  regulatoryCompliancePercent: number;
  totalCapexIdr: number;
  totalTenYearOpexIdr: number;
}

export interface MetricDelta {
  baselineValue: number;
  currentValue: number;
  deltaAbsolute: number;
  deltaPercent: number;
  isImproved: boolean;
  unit: string;
  label: string;
  formattedBaseline: string;
  formattedCurrent: string;
  formattedDelta: string;
}

export interface ScenarioComparisonResult {
  baseline: ScenarioSnapshot;
  current: ScenarioSnapshot;
  deltas: {
    temperature: MetricDelta;
    runoff: MetricDelta;
    noise: MetricDelta;
    kdh: MetricDelta;
    walkability: MetricDelta;
    compliance: MetricDelta;
    capex: MetricDelta;
    tenYearOpex: MetricDelta;
  };
  overallImprovementScore: number; // 0 to 100
  summaryText: string;
}

/**
 * ScenarioComparator - Scientific A/B Masterplan Design Comparison Engine.
 * Evaluates macro-urban and micro-architectural deltas between a locked
 * Baseline (Scenario A) and the current city state (Scenario B).
 */
export class ScenarioComparator {
  private static instance: ScenarioComparator;
  private baseline: ScenarioSnapshot | null = null;

  public static getInstance(): ScenarioComparator {
    if (!this.instance) {
      this.instance = new ScenarioComparator();
    }
    return this.instance;
  }

  public setBaseline(snapshot: ScenarioSnapshot): void {
    this.baseline = snapshot;
  }

  public getBaseline(): ScenarioSnapshot | null {
    return this.baseline;
  }

  public clearBaseline(): void {
    this.baseline = null;
  }

  public hasBaseline(): boolean {
    return this.baseline !== null;
  }

  /**
   * Captures an instantaneous snapshot of the city's key environmental, physical, and financial metrics.
   */
  public captureSnapshot(engine: Engine, name: string = 'Skenario A (Baseline)'): ScenarioSnapshot {
    const buildings = Array.from(engine.buildingManager.buildings.values());
    const buildingCount = buildings.length;

    // 1. Temperature
    let tempSum = 0;
    for (const bld of buildings) {
      const rep = engine.ventilationAnalyzer.analyzeBuilding(bld.id);
      tempSum += rep?.indoorEstimatedTempC ?? 32.5;
    }
    const averageIndoorTempC = buildingCount > 0 ? Math.round((tempSum / buildingCount) * 10) / 10 : 32.5;

    // 2. Runoff Hydrology
    const runoff = runoffSimulator.evaluateCityRunoff(
      engine.terrain,
      engine.roadManager,
      engine.buildingManager,
      engine.landscapeManager,
      engine.lotManager
    );
    const totalRunoffDischargeM3Hr = Math.round(runoff.netDischargeM3PerSec * 3600 * 10) / 10;

    // 3. Acoustics
    const acoustic = acousticAnalyzer.evaluateCity(
      engine.buildingManager,
      engine.roadManager,
      engine.landscapeManager,
      engine.lotManager
    );
    const averageResidentialNoiseDba = acoustic.averageNoiseDba;

    // 4. Urban Score & Regulations
    const urbanScore = cityScoreAnalyzer.evaluateCity(
      engine.buildingManager,
      engine.roadManager,
      engine.landscapeManager,
      engine.lotManager
    );
    const walkabilityScore = urbanScore.walkabilityPercent;

    let compliantLots = 0;
    const totalLots = engine.lotManager.lots.size;
    for (const lot of engine.lotManager.lots.values()) {
      engine.lotManager.evaluateBuildingCode(lot);
      if (lot.violations.length === 0) compliantLots++;
    }
    const regulatoryCompliancePercent = totalLots > 0 ? Math.round((compliantLots / totalLots) * 100) : 100;

    // 5. Land Cover (KDH & KDB)
    let totalLotArea = 0;
    let totalGreenArea = 0;
    let totalBuiltArea = 0;
    for (const lot of engine.lotManager.lots.values()) {
      totalLotArea += lot.areaM2;
      totalGreenArea += lot.metrics.greenAreaM2;
      totalBuiltArea += lot.metrics.groundFootprintM2;
    }
    const cityKdhPercent = totalLotArea > 0 ? Math.round((totalGreenArea / totalLotArea) * 100) : 0;
    const cityKdbPercent = totalLotArea > 0 ? Math.round((totalBuiltArea / totalLotArea) * 100) : 0;

    // 6. Economics (CAPEX & 10-Year OPEX)
    const budget = costEstimator.estimateCityBudget(
      engine.buildingManager,
      engine.roadManager,
      engine.landscapeManager
    );
    const totalCapexIdr = budget.totalCityCost;

    let opexSum = 0;
    for (const bld of buildings) {
      const bCost = costEstimator.estimateBuildingCost(bld);
      opexSum += bCost.tenYearTotalOpexIdr;
    }
    const totalTenYearOpexIdr = Math.round(opexSum);

    return {
      id: `snap_${Date.now()}`,
      name,
      timestamp: Date.now(),
      buildingCount,
      averageIndoorTempC,
      totalRunoffDischargeM3Hr,
      averageResidentialNoiseDba,
      cityKdhPercent,
      cityKdbPercent,
      walkabilityScore,
      regulatoryCompliancePercent,
      totalCapexIdr,
      totalTenYearOpexIdr
    };
  }

  /**
   * Compares the current city state with the active baseline.
   */
  public compareWithCurrent(engine: Engine, currentName: string = 'Skenario B (Saat Ini)'): ScenarioComparisonResult | null {
    if (!this.baseline) return null;
    const current = this.captureSnapshot(engine, currentName);
    return this.compareSnapshots(this.baseline, current);
  }

  /**
   * Calculates delta matrix between any two snapshots.
   */
  public compareSnapshots(baseline: ScenarioSnapshot, current: ScenarioSnapshot): ScenarioComparisonResult {
    const makeDelta = (
      base: number,
      curr: number,
      lowerIsBetter: boolean,
      unit: string,
      label: string,
      formatter?: (val: number) => string
    ): MetricDelta => {
      const deltaAbsolute = Math.round((curr - base) * 100) / 100;
      const deltaPercent = base !== 0
        ? Math.round(((curr - base) / Math.abs(base)) * 1000) / 10
        : curr > 0 ? 100 : 0;

      const isImproved = lowerIsBetter ? deltaAbsolute < 0 : deltaAbsolute > 0;

      const formatVal = formatter || ((v) => `${v.toFixed(1)} ${unit}`);
      const sign = deltaAbsolute > 0 ? '+' : '';

      return {
        baselineValue: base,
        currentValue: curr,
        deltaAbsolute,
        deltaPercent,
        isImproved,
        unit,
        label,
        formattedBaseline: formatVal(base),
        formattedCurrent: formatVal(curr),
        formattedDelta: `${sign}${formatVal(deltaAbsolute)} (${sign}${deltaPercent.toFixed(1)}%)`
      };
    };

    const formatCurrency = (val: number): string => costEstimator.formatRupiah(val);

    const temperature = makeDelta(
      baseline.averageIndoorTempC,
      current.averageIndoorTempC,
      true,
      '°C',
      'Suhu Ruang Rata-rata'
    );

    const runoff = makeDelta(
      baseline.totalRunoffDischargeM3Hr,
      current.totalRunoffDischargeM3Hr,
      true,
      'm³/jam',
      'Debit Limpasan Banjir'
    );

    const noise = makeDelta(
      baseline.averageResidentialNoiseDba,
      current.averageResidentialNoiseDba,
      true,
      'dBA',
      'Tingkat Kebisingan'
    );

    const kdh = makeDelta(
      baseline.cityKdhPercent,
      current.cityKdhPercent,
      false,
      '%',
      'RTH / KDH Kawasan'
    );

    const walkability = makeDelta(
      baseline.walkabilityScore,
      current.walkabilityScore,
      false,
      'Poin',
      'Skor Walkability 400m'
    );

    const compliance = makeDelta(
      baseline.regulatoryCompliancePercent,
      current.regulatoryCompliancePercent,
      false,
      '%',
      'Kepatuhan Regulasi'
    );

    const capex = makeDelta(
      baseline.totalCapexIdr,
      current.totalCapexIdr,
      true,
      'Rp',
      'Biaya Awal (CAPEX)',
      formatCurrency
    );

    const tenYearOpex = makeDelta(
      baseline.totalTenYearOpexIdr,
      current.totalTenYearOpexIdr,
      true,
      'Rp',
      'OPEX 10 Tahun (Energi & Rawat)',
      formatCurrency
    );

    // Compute composite improvement score (0 to 100)
    let score = 50;
    if (temperature.isImproved) score += 10; else if (temperature.deltaAbsolute > 0) score -= 10;
    if (runoff.isImproved) score += 12; else if (runoff.deltaAbsolute > 0) score -= 12;
    if (noise.isImproved) score += 8; else if (noise.deltaAbsolute > 0) score -= 8;
    if (kdh.isImproved) score += 10; else if (kdh.deltaAbsolute < 0) score -= 10;
    if (compliance.isImproved) score += 10; else if (compliance.deltaAbsolute < 0) score -= 10;
    if (tenYearOpex.isImproved) score += 10; else if (tenYearOpex.deltaAbsolute > 0) score -= 10;
    const overallImprovementScore = Math.max(0, Math.min(100, score));

    let summaryText = 'Skenario B menunjukkan performa setara dengan Skenario A.';
    if (overallImprovementScore >= 75) {
      summaryText = 'Skenario B unggul signifikan: iklim mikro lebih sejuk, resapan air meningkat, dan biaya siklus hidup 10 tahun lebih hemat.';
    } else if (overallImprovementScore >= 60) {
      summaryText = 'Skenario B memberikan perbaikan positif pada tata ruang dan efisiensi lingkungan kawasan.';
    } else if (overallImprovementScore <= 40) {
      summaryText = 'Peringatan: Skenario B mengalami degradasi pada kenyamanan termal, beban limpasan air hujan, atau regulasi kawasan.';
    }

    return {
      baseline,
      current,
      deltas: {
        temperature,
        runoff,
        noise,
        kdh,
        walkability,
        compliance,
        capex,
        tenYearOpex
      },
      overallImprovementScore,
      summaryText
    };
  }
}

export const scenarioComparator = ScenarioComparator.getInstance();
