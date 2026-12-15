import { cityScoreAnalyzer } from '../analysis/CityScoreAnalyzer';
import { acousticAnalyzer } from '../analysis/AcousticAnalyzer';
import { costEstimator } from './CostEstimator';
import { analyzeStreetCorridor } from '../aesthetics';
import { ROAD_PROFILES } from '../roads/RoadTypes';
import type { Engine } from '../core/engine/Engine';

export interface ChallengeCriterionResult {
  id: string;
  label: string;
  actualText: string;
  targetText: string;
  passed: boolean;
}

export interface StudioChallengeSpec {
  id: 'tropis_teduh' | 'tangguh_banjir' | 'kota_15_menit' | 'efisien_rab';
  title: string;
  subtitle: string;
  description: string;
}

export interface StudioChallengeEvaluation {
  spec: StudioChallengeSpec;
  passedCount: number;
  totalCount: number;
  progressPct: number;
  isCompleted: boolean;
  criteria: ChallengeCriterionResult[];
}

export interface CitySnapshotKPI {
  id: string;
  label: string;
  timestamp: number;
  cityScore: number;
  aestheticScore: number;
  avgKdhPct: number;
  avgTempC: number;
  avgNoiseDba: number;
  floodAreaM2: number;
  walkabilityScore: number;
  totalCostIdr: number;
  buildingCount: number;
  violationCount: number;
  thumbnailDataUrl?: string;
}

export interface SnapshotDeltaMetric {
  key: keyof Pick<
    CitySnapshotKPI,
    | 'cityScore'
    | 'aestheticScore'
    | 'avgKdhPct'
    | 'avgTempC'
    | 'avgNoiseDba'
    | 'floodAreaM2'
    | 'walkabilityScore'
    | 'totalCostIdr'
    | 'violationCount'
  >;
  label: string;
  beforeVal: number;
  afterVal: number;
  delta: number;
  higherIsBetter: boolean;
  unit: string;
}

export const STUDIO_CHALLENGES: StudioChallengeSpec[] = [
  {
    id: 'tropis_teduh',
    title: 'Koridor Tropis Teduh',
    subtitle: 'Mikroklimat & Estetika A1-A10',
    description:
      'Capai KDH rata-rata >= 25%, skor estetika koridor >= 75, suhu ruangan <= 30.5 C, dengan minimal 6 bangunan.',
  },
  {
    id: 'tangguh_banjir',
    title: 'Kota Tangguh Banjir Monsun',
    subtitle: 'Resapan & Drainase Bawah Tanah',
    description:
      'Jaga genangan banjir 2D < 400 m2, KDH rata-rata >= 22%, serta aktifkan utilitas drainase di bawah jalan raya.',
  },
  {
    id: 'kota_15_menit',
    title: 'Kawasan 15-Menit Berkelanjutan',
    subtitle: 'Transit BRT & Kenyamanan Akustik',
    description:
      'Capai indeks walkability >= 70, cakupan halte BRT >= 60% bangunan, dan rata-rata kebisingan <= 60 dBA.',
  },
  {
    id: 'efisien_rab',
    title: 'Masterplan Efisien & Patuh Zonasi',
    subtitle: 'Tata Ruang & Anggaran RAB',
    description:
      'Raih skor kota >= 78 dengan 0 pelanggaran kavling (KDB/KLB/KDH/GSB) dan RAB total <= Rp 50 Miliar.',
  },
];

export class StudioChallengeManager {
  private beforeSnapshot: CitySnapshotKPI | null = null;
  private afterSnapshot: CitySnapshotKPI | null = null;

  public getBeforeSnapshot(): CitySnapshotKPI | null {
    return this.beforeSnapshot;
  }

  public getAfterSnapshot(): CitySnapshotKPI | null {
    return this.afterSnapshot;
  }

  public captureSnapshot(engine: Engine, slot: 'before' | 'after', label?: string): CitySnapshotKPI {
    const kpi = this.collectKPI(engine, label || (slot === 'before' ? 'Kondisi Awal' : 'Setelah Perbaikan'));
    if (slot === 'before') {
      this.beforeSnapshot = kpi;
    } else {
      this.afterSnapshot = kpi;
    }
    return kpi;
  }

  public collectKPI(engine: Engine, label: string = 'Snapshot'): CitySnapshotKPI {
    const scoreReport = cityScoreAnalyzer.evaluateCity(
      engine.buildingManager,
      engine.roadManager,
      engine.landscapeManager,
      engine.lotManager
    );
    const acoustic = acousticAnalyzer.evaluateCity(
      engine.buildingManager,
      engine.roadManager,
      engine.landscapeManager,
      engine.lotManager
    );
    const rab = costEstimator.estimateCityBudget(
      engine.buildingManager,
      engine.roadManager,
      engine.landscapeManager
    );
    const flood = engine.floodSimulationSystem?.getTelemetry();
    const transit = engine.transitWalkabilitySystem?.getReport();

    let sumKdh = 0;
    let lotN = 0;
    let violationCount = 0;
    for (const lot of engine.lotManager.lots.values()) {
      sumKdh += lot.metrics?.kdhPercent ?? 0;
      lotN++;
      violationCount += lot.violations?.length ?? 0;
    }
    const avgKdhPct = lotN > 0 ? Math.round(sumKdh / lotN) : 0;

    // Average street aesthetic score from road corridors
    let sumAesthetic = 0;
    let roadN = 0;
    for (const edge of engine.roadManager.graph.edges.values()) {
      const prof = ROAD_PROFILES[edge.type as keyof typeof ROAD_PROFILES] || { width: 10 };
      const rWidth = edge.customProfile?.width || prof.width || 10;
      const corridor = analyzeStreetCorridor({
        averageBuildingHeightMeters: 7.2,
        streetWidthMeters: rWidth,
        hasTrees: engine.landscapeManager.items.size > 0,
        buildingHeightsInRowFloors: [2, 3, 2],
      });
      sumAesthetic += corridor.overallStreetAestheticScore;
      roadN++;
    }
    const aestheticScore = roadN > 0 ? Math.round(sumAesthetic / roadN) : 72;

    // Thermal average
    let sumTemp = 0;
    let tempN = 0;
    for (const b of engine.buildingManager.buildings.values()) {
      const rep = engine.ventilationAnalyzer.analyzeBuilding(b.id);
      if (rep) {
        sumTemp += rep.indoorEstimatedTempC;
        tempN++;
      }
    }
    const avgTempC = tempN > 0 ? Number((sumTemp / tempN).toFixed(1)) : 29.5;

    return {
      id: `snap_${Date.now()}`,
      label,
      timestamp: Date.now(),
      cityScore: scoreReport.overallSustainabilityScore,
      aestheticScore,
      avgKdhPct,
      avgTempC,
      avgNoiseDba: Number(acoustic.avgNoiseDba.toFixed(1)),
      floodAreaM2: flood?.floodedAreaM2 ?? 0,
      walkabilityScore: transit?.walkabilityScore ?? 0,
      totalCostIdr: rab.totalCityCost,
      buildingCount: engine.buildingManager.buildings.size,
      violationCount,
    };
  }

  public evaluateChallenge(
    challengeId: StudioChallengeSpec['id'],
    engine: Engine
  ): StudioChallengeEvaluation {
    const spec = STUDIO_CHALLENGES.find((c) => c.id === challengeId) || STUDIO_CHALLENGES[0];
    const kpi = this.collectKPI(engine, spec.title);
    const transit = engine.transitWalkabilitySystem?.getReport();
    const drainPipeCount = engine.subsurfaceUtilityManager?.pipeCount ?? 0;

    let criteria: ChallengeCriterionResult[] = [];
    if (challengeId === 'tropis_teduh') {
      criteria = [
        {
          id: 'kdh',
          label: 'Rata-rata Ruang Hijau (KDH)',
          actualText: `${kpi.avgKdhPct}%`,
          targetText: '>= 25%',
          passed: kpi.avgKdhPct >= 25,
        },
        {
          id: 'aest',
          label: 'Skor Estetika Koridor A1-A10',
          actualText: `${kpi.aestheticScore}`,
          targetText: '>= 75',
          passed: kpi.aestheticScore >= 75,
        },
        {
          id: 'temp',
          label: 'Suhu Termal Ruangan Rata-rata',
          actualText: `${kpi.avgTempC} C`,
          targetText: '<= 30.5 C',
          passed: kpi.avgTempC <= 30.5,
        },
        {
          id: 'blds',
          label: 'Jumlah Bangunan Terbangun',
          actualText: `${kpi.buildingCount}`,
          targetText: '>= 6',
          passed: kpi.buildingCount >= 6,
        },
      ];
    } else if (challengeId === 'tangguh_banjir') {
      criteria = [
        {
          id: 'flood_area',
          label: 'Luas Genangan Banjir 2D',
          actualText: `${kpi.floodAreaM2} m2`,
          targetText: '< 400 m2',
          passed: kpi.floodAreaM2 < 400,
        },
        {
          id: 'kdh_drain',
          label: 'Rata-rata KDH Resapan',
          actualText: `${kpi.avgKdhPct}%`,
          targetText: '>= 22%',
          passed: kpi.avgKdhPct >= 22,
        },
        {
          id: 'pipes',
          label: 'Jaringan Pipa Drainase Bawah Tanah',
          actualText: `${drainPipeCount} segmen`,
          targetText: '>= 1 segmen',
          passed: drainPipeCount >= 1,
        },
      ];
    } else if (challengeId === 'kota_15_menit') {
      const cov = transit?.transitCoveragePct ?? 0;
      criteria = [
        {
          id: 'walk',
          label: 'Indeks 15-Menit Walkability',
          actualText: `${kpi.walkabilityScore}`,
          targetText: '>= 70',
          passed: kpi.walkabilityScore >= 70,
        },
        {
          id: 'coverage',
          label: 'Cakupan Halte BRT (< 300m)',
          actualText: `${cov}%`,
          targetText: '>= 60%',
          passed: cov >= 60,
        },
        {
          id: 'noise',
          label: 'Kebisingan Kota Rata-rata',
          actualText: `${kpi.avgNoiseDba} dBA`,
          targetText: '<= 60.0 dBA',
          passed: kpi.avgNoiseDba <= 60.0,
        },
      ];
    } else {
      const costB = kpi.totalCostIdr / 1_000_000_000;
      criteria = [
        {
          id: 'score',
          label: 'Skor Performa Kota',
          actualText: `${kpi.cityScore}`,
          targetText: '>= 78',
          passed: kpi.cityScore >= 78,
        },
        {
          id: 'violations',
          label: 'Pelanggaran Tata Ruang',
          actualText: `${kpi.violationCount}`,
          targetText: '0 pelanggaran',
          passed: kpi.violationCount === 0,
        },
        {
          id: 'budget',
          label: 'Estimasi Anggaran RAB',
          actualText: `Rp ${costB.toFixed(1)} M`,
          targetText: '<= Rp 50.0 M',
          passed: costB <= 50.0,
        },
      ];
    }

    const passedCount = criteria.filter((c) => c.passed).length;
    const totalCount = criteria.length;
    return {
      spec,
      passedCount,
      totalCount,
      progressPct: totalCount > 0 ? Math.round((passedCount / totalCount) * 100) : 0,
      isCompleted: passedCount === totalCount && totalCount > 0,
      criteria,
    };
  }

  public evaluateAllChallenges(engine: Engine): StudioChallengeEvaluation[] {
    return STUDIO_CHALLENGES.map((s) => this.evaluateChallenge(s.id, engine));
  }

  public compareSnapshots(before: CitySnapshotKPI, after: CitySnapshotKPI): SnapshotDeltaMetric[] {
    return [
      {
        key: 'cityScore',
        label: 'Skor Kota',
        beforeVal: before.cityScore,
        afterVal: after.cityScore,
        delta: after.cityScore - before.cityScore,
        higherIsBetter: true,
        unit: 'poin',
      },
      {
        key: 'aestheticScore',
        label: 'Estetika A1-A10',
        beforeVal: before.aestheticScore,
        afterVal: after.aestheticScore,
        delta: after.aestheticScore - before.aestheticScore,
        higherIsBetter: true,
        unit: 'poin',
      },
      {
        key: 'avgKdhPct',
        label: 'Rata-rata KDH',
        beforeVal: before.avgKdhPct,
        afterVal: after.avgKdhPct,
        delta: after.avgKdhPct - before.avgKdhPct,
        higherIsBetter: true,
        unit: '%',
      },
      {
        key: 'avgTempC',
        label: 'Suhu Termal',
        beforeVal: before.avgTempC,
        afterVal: after.avgTempC,
        delta: Number((after.avgTempC - before.avgTempC).toFixed(1)),
        higherIsBetter: false,
        unit: 'C',
      },
      {
        key: 'avgNoiseDba',
        label: 'Kebisingan',
        beforeVal: before.avgNoiseDba,
        afterVal: after.avgNoiseDba,
        delta: Number((after.avgNoiseDba - before.avgNoiseDba).toFixed(1)),
        higherIsBetter: false,
        unit: 'dBA',
      },
      {
        key: 'floodAreaM2',
        label: 'Luas Banjir 2D',
        beforeVal: before.floodAreaM2,
        afterVal: after.floodAreaM2,
        delta: after.floodAreaM2 - before.floodAreaM2,
        higherIsBetter: false,
        unit: 'm2',
      },
      {
        key: 'walkabilityScore',
        label: 'Walkability 15-Menit',
        beforeVal: before.walkabilityScore,
        afterVal: after.walkabilityScore,
        delta: after.walkabilityScore - before.walkabilityScore,
        higherIsBetter: true,
        unit: 'poin',
      },
      {
        key: 'violationCount',
        label: 'Pelanggaran Kavling',
        beforeVal: before.violationCount,
        afterVal: after.violationCount,
        delta: after.violationCount - before.violationCount,
        higherIsBetter: false,
        unit: 'item',
      },
    ];
  }
}
