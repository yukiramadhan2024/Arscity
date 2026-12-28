import * as THREE from 'three';
import type { GameMode } from '../world/MapCustomGenerator';

export interface CityPulseAlert {
  id: string;
  severity: 'positive' | 'caution' | 'alert';
  title: string;
  detail: string;
  metricTag: string;
  focusPosition?: THREE.Vector3;
}

export interface CityPulseInput {
  hour: number;
  wetnessFactor: number;
  floodedAreaM2: number;
  floodedBuildingCount: number;
  buildingCount: number;
  greenRatioPercent: number;
  trafficPhaseLabel: string;
  isRushHour: boolean;
  sampleFocusPos?: THREE.Vector3;
  // Gate 2 extended real urban issue telemetry
  congestedIntersections?: number;
  stoppedVehicleCount?: number;
  congestionFocusPos?: THREE.Vector3;
  ambientTempC?: number;
  heatFocusPos?: THREE.Vector3;
  floodFocusPos?: THREE.Vector3;
  parkingOccupancyPct?: number;
  parkingFocusPos?: THREE.Vector3;
  // Gate 8 subsurface utilities & rooftop solar telemetry
  drainageLoadPct?: number;
  drainageCapacityTier?: number;
  powerGridLoadPct?: number;
  rooftopSolarEnabled?: boolean;
  solarGridOffsetPct?: number;
  sustainabilityScore?: number;
  // v8.5 Gate 3: Keseimbangan Hunian vs Lapangan Kerja
  jobsHousingBalanceScore?: number;
  jobsHousingStatus?: string;
  jobsToHousingRatio?: number;
  housingUnits?: number;
  jobsCount?: number;
}

/**
 * Lightweight contextual urban pulse evaluator (Arscity v7.0 -> v7.4 Gate 2).
 * Surfaces calm, non-blocking diegetic feedback connecting architecture/ecology
 * decisions (KDH, shade trees, flood drainage, intersections, parking) to live urban comfort.
 * - In 'sandbox' mode (Sandbox Bebas): notifications are disabled while 3D world mechanics stay identical.
 * - In 'simulation' mode (Simulasi Tata Ruang): alerts surface with concrete focusPosition for "Fokus Lokasi".
 */
export class CityPulseAdvisor {
  public static readonly COOLDOWN_SECONDS = 45;
  public static readonly EVAL_INTERVAL_SECONDS = 6;

  public enabled: boolean = true;
  private activeAlert: CityPulseAlert | null = null;
  private dismissedId: string | null = null;
  private lastShownAt: Map<string, number> = new Map();
  private evalAccumS: number = 0;
  private elapsedS: number = 0;

  public setEnabled(enabled: boolean): void {
    this.enabled = enabled;
    if (!enabled) {
      this.activeAlert = null;
    }
  }

  public setGameMode(mode: GameMode): void {
    this.setEnabled(mode === 'simulation');
  }

  public getActiveAlert(): CityPulseAlert | null {
    if (!this.enabled) return null;
    if (!this.activeAlert) return null;
    if (this.dismissedId === this.activeAlert.id) return null;
    return this.activeAlert;
  }

  public dismiss(): void {
    if (this.activeAlert) {
      this.dismissedId = this.activeAlert.id;
    }
    this.activeAlert = null;
  }

  public reset(): void {
    this.activeAlert = null;
    this.dismissedId = null;
    this.lastShownAt.clear();
    this.evalAccumS = 0;
    this.elapsedS = 0;
  }

  public tick(dt: number, input: CityPulseInput): CityPulseAlert | null {
    if (!this.enabled) {
      this.activeAlert = null;
      return null;
    }
    this.elapsedS += Math.max(0, dt);
    this.evalAccumS += Math.max(0, dt);
    if (this.evalAccumS < CityPulseAdvisor.EVAL_INTERVAL_SECONDS) {
      return this.getActiveAlert();
    }
    this.evalAccumS = 0;
    return this.evaluate(input, this.elapsedS);
  }

  public evaluate(input: CityPulseInput, nowSec: number = this.elapsedS): CityPulseAlert | null {
    if (!this.enabled) {
      this.activeAlert = null;
      return null;
    }

    let candidate: CityPulseAlert | null = null;
    const isHeatIsland =
      (typeof input.ambientTempC === 'number' &&
        input.ambientTempC > 33.0 &&
        input.greenRatioPercent < 15 &&
        input.wetnessFactor < 0.15) ||
      (input.hour >= 11.0 &&
        input.hour <= 15.0 &&
        input.wetnessFactor < 0.1 &&
        input.buildingCount >= 4 &&
        input.greenRatioPercent < 18);

    const hasCongestion =
      (input.congestedIntersections ?? 0) > 0 || (input.stoppedVehicleCount ?? 0) >= 6;
    const hasParkingFull = (input.parkingOccupancyPct ?? 0) >= 85;
    const hasDrainageOverload =
      (input.drainageLoadPct ?? 0) >= 92 && (input.drainageCapacityTier ?? 1) < 3;
    const hasPowerGridStrain =
      (input.powerGridLoadPct ?? 0) >= 88 && !input.rooftopSolarEnabled;
    const hasStrongSolarDistrict =
      Boolean(input.rooftopSolarEnabled) &&
      (input.solarGridOffsetPct ?? 0) >= 20 &&
      input.floodedAreaM2 < 40;
    const hasJobsHousingImbalance =
      input.buildingCount >= 3 &&
      (input.jobsHousingStatus === 'kurang_kerja' || input.jobsHousingStatus === 'kurang_hunian') &&
      (input.jobsHousingBalanceScore ?? 100) < 70;

    if (input.wetnessFactor > 0.25 && input.floodedAreaM2 >= 120) {
      // 1. Genangan KDH Rendah
      candidate = {
        id: 'flood_active',
        severity: 'alert',
        title: 'Genangan KDH Rendah',
        detail:
          input.floodedBuildingCount > 0
            ? `${Math.round(input.floodedAreaM2)} m2 tergenang (${input.floodedBuildingCount} bangunan terdampak). Upgrade Kapasitas Drainase atau tambah KDH.`
            : `${Math.round(input.floodedAreaM2)} m2 jalan tergenang — kendaraan otomatis melambat. Upgrade Kapasitas Drainase bawah tanah.`,
        metricTag: `${Math.round(input.floodedAreaM2)} m2`,
        focusPosition: (input.floodFocusPos ?? input.sampleFocusPos)?.clone(),
      };
    } else if (hasDrainageOverload) {
      candidate = {
        id: 'drainage_capacity_overload',
        severity: 'alert',
        title: 'Kapasitas Drainase Penuh',
        detail: `Beban saluran bawah tanah mencapai ${Math.round(input.drainageLoadPct ?? 95)}%. Gunakan Upgrade Kapasitas Drainase untuk mempercepat surutnya genangan.`,
        metricTag: `Drainase ${Math.round(input.drainageLoadPct ?? 95)}%`,
        focusPosition: (input.floodFocusPos ?? input.sampleFocusPos)?.clone(),
      };
    } else if (hasCongestion) {
      // 2. Kemacetan Simpang
      const jamCount = Math.max(1, input.congestedIntersections ?? 1);
      candidate = {
        id: 'intersection_congestion',
        severity: 'alert',
        title: 'Kemacetan Simpang',
        detail: `${jamCount} simpang mengalami antrean padat (${input.stoppedVehicleCount ?? 6}+ kendaraan tertahan). Perlebar arteri atau aktifkan transit BRT.`,
        metricTag: `${jamCount} Simpang`,
        focusPosition: (input.congestionFocusPos ?? input.sampleFocusPos)?.clone(),
      };
    } else if (isHeatIsland) {
      // 3. Pulau Panas Perkotaan
      const tempLabel =
        typeof input.ambientTempC === 'number'
          ? `${input.ambientTempC.toFixed(1)}°C`
          : `KDH ${Math.round(input.greenRatioPercent)}%`;
      candidate = {
        id: 'midday_heat_corridor',
        severity: 'caution',
        title: 'Pulau Panas Perkotaan',
        detail: `Rasio hijau ${Math.round(input.greenRatioPercent)}% memicu koridor panas. Tambahkan pohon peneduh agar warga nyaman berjalan.`,
        metricTag: tempLabel,
        focusPosition: (input.heatFocusPos ?? input.sampleFocusPos)?.clone(),
      };
    } else if (hasPowerGridStrain) {
      candidate = {
        id: 'power_grid_high_load',
        severity: 'caution',
        title: 'Beban Grid Listrik Tinggi',
        detail: `Beban jaringan bawah tanah mencapai ${Math.round(input.powerGridLoadPct ?? 90)}%. Aktifkan Panel Surya Atap untuk memangkas beban grid & tingkatkan skor keberlanjutan.`,
        metricTag: `Grid ${Math.round(input.powerGridLoadPct ?? 90)}%`,
        focusPosition: input.sampleFocusPos?.clone(),
      };
    } else if (hasParkingFull) {
      // 4. Parkir Penuh
      const occPct = Math.round(input.parkingOccupancyPct ?? 88);
      candidate = {
        id: 'parking_full',
        severity: 'caution',
        title: 'Parkir Penuh',
        detail: `Okupansi kantong parkir terpadu mencapai ${occPct}% di jam sibuk. Tambah zona parkir atau koridor BRT.`,
        metricTag: `${occPct}% Terisi`,
        focusPosition: (input.parkingFocusPos ?? input.sampleFocusPos)?.clone(),
      };
    } else if (hasJobsHousingImbalance) {
      const isShortJobs = input.jobsHousingStatus === 'kurang_kerja';
      const ratioStr = typeof input.jobsToHousingRatio === 'number' ? input.jobsToHousingRatio.toFixed(2) : '0.00';
      candidate = {
        id: 'jobs_housing_imbalance',
        severity: 'caution',
        title: isShortJobs ? 'Defisit Lapangan Kerja' : 'Defisit Hunian Kota',
        detail: isShortJobs
          ? `Rasio kerja/hunian ${ratioStr} (${input.jobsCount ?? 0} kerja vs ${input.housingUnits ?? 0} hunian) memicu lonjakan komuter keluar. Tambahkan ruko, kantor, atau stasiun LRT/BRT.`
          : `Rasio kerja/hunian ${ratioStr} (${input.jobsCount ?? 0} kerja vs ${input.housingUnits ?? 0} hunian) memicu arus komuter masuk tinggi. Tambahkan perumahan atau rusun dekat koridor kerja.`,
        metricTag: `Rasio ${ratioStr}`,
        focusPosition: input.sampleFocusPos?.clone(),
      };
    } else if (hasStrongSolarDistrict) {
      candidate = {
        id: 'rooftop_solar_sustainability',
        severity: 'positive',
        title: 'Distrik Panel Surya Atap',
        detail: `Panel Surya Atap memangkas beban grid listrik ${Math.round(input.solarGridOffsetPct ?? 25)}% (Skor Keberlanjutan ${Math.round(input.sustainabilityScore ?? 85)}/100).`,
        metricTag: `Grid -${Math.round(input.solarGridOffsetPct ?? 25)}%`,
      };
    } else if (input.buildingCount >= 4 && input.greenRatioPercent >= 28 && input.floodedAreaM2 < 40) {
      candidate = {
        id: 'shaded_nusantara_corridor',
        severity: 'positive',
        title: 'Koridor Teduh & Nyaman',
        detail: `Rasio hijau ${Math.round(input.greenRatioPercent)}% mendukung mikroklimat sejuk dan pejalan kaki aktif di trotoar.`,
        metricTag: `KDH ${Math.round(input.greenRatioPercent)}%`,
      };
    }

    // Clear stale weather-dependent flood/drainage alerts immediately once weather dries up!
    if (
      this.activeAlert &&
      (this.activeAlert.id === 'flood_active' || this.activeAlert.id === 'drainage_capacity_overload') &&
      input.wetnessFactor <= 0.15 &&
      input.floodedAreaM2 < 80
    ) {
      this.activeAlert = null;
    }

    if (!candidate) {
      return this.getActiveAlert();
    }

    const last = this.lastShownAt.get(candidate.id);
    if (last !== undefined && nowSec - last < CityPulseAdvisor.COOLDOWN_SECONDS) {
      if (this.activeAlert?.id === candidate.id && this.dismissedId !== candidate.id) {
        this.activeAlert = candidate;
      }
      return this.getActiveAlert();
    }

    this.lastShownAt.set(candidate.id, nowSec);
    if (this.dismissedId === candidate.id) {
      this.dismissedId = null;
    }
    this.activeAlert = candidate;
    return candidate;
  }
}
