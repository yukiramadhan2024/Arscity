import * as THREE from 'three';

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
}

/**
 * Lightweight contextual urban pulse evaluator (Arscity v7.0 Gate 2).
 * Surfaces calm, non-blocking diegetic feedback connecting architecture/ecology
 * decisions (KDH, shade trees, flood drainage) to live urban comfort.
 */
export class CityPulseAdvisor {
  public static readonly COOLDOWN_SECONDS = 45;
  public static readonly EVAL_INTERVAL_SECONDS = 6;

  private activeAlert: CityPulseAlert | null = null;
  private dismissedId: string | null = null;
  private lastShownAt: Map<string, number> = new Map();
  private evalAccumS: number = 0;
  private elapsedS: number = 0;

  public getActiveAlert(): CityPulseAlert | null {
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
    this.elapsedS += Math.max(0, dt);
    this.evalAccumS += Math.max(0, dt);
    if (this.evalAccumS < CityPulseAdvisor.EVAL_INTERVAL_SECONDS) {
      return this.getActiveAlert();
    }
    this.evalAccumS = 0;
    return this.evaluate(input, this.elapsedS);
  }

  public evaluate(input: CityPulseInput, nowSec: number = this.elapsedS): CityPulseAlert | null {
    let candidate: CityPulseAlert | null = null;

    if (input.wetnessFactor > 0.25 && input.floodedAreaM2 >= 120) {
      candidate = {
        id: 'flood_active',
        severity: 'alert',
        title: 'Genangan Mengganggu Lalu Lintas',
        detail:
          input.floodedBuildingCount > 0
            ? `${Math.round(input.floodedAreaM2)} m2 tergenang (${input.floodedBuildingCount} bangunan terdampak). Tambah KDH atau drainase bawah tanah.`
            : `${Math.round(input.floodedAreaM2)} m2 jalan tergenang — kendaraan otomatis melambat. Tambah taman resapan.`,
        metricTag: `${Math.round(input.floodedAreaM2)} m2`,
        focusPosition: input.sampleFocusPos?.clone(),
      };
    } else if (
      input.hour >= 11.0 &&
      input.hour <= 15.0 &&
      input.wetnessFactor < 0.1 &&
      input.buildingCount >= 4 &&
      input.greenRatioPercent < 18
    ) {
      candidate = {
        id: 'midday_heat_corridor',
        severity: 'caution',
        title: 'Trotoar Terbuka Terasa Panas',
        detail: `Rasio hijau ${Math.round(input.greenRatioPercent)}% di tengah hari. Tambahkan pohon peneduh agar warga nyaman berjalan.`,
        metricTag: `KDH ${Math.round(input.greenRatioPercent)}%`,
        focusPosition: input.sampleFocusPos?.clone(),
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
