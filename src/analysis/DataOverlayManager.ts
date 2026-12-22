import * as THREE from 'three';
import type { Terrain } from '../world/Terrain';
import type { BuildingManager } from '../buildings/BuildingManager';
import type { LotManager } from '../zones/LotManager';
import type { LandscapeManager } from '../world/LandscapeManager';
import type { RoadManager } from '../roads/RoadManager';
import type { FloodSimulationSystem } from '../simulation/FloodSimulationSystem';
import type { AmbientTrafficSystem } from '../simulation/AmbientTrafficSystem';

export type DataLensType = 'none' | 'microclimate' | 'drainage' | 'livability' | 'traffic';

export interface DataLensLegendStop {
  label: string;
  color: string;
}

export interface DataLensMeta {
  id: DataLensType;
  label: string;
  shortLabel: string;
  description: string;
  unit: string;
  legend: readonly DataLensLegendStop[];
}

/**
 * Official Matte Pastel 3D Data Lenses (DESIGN.md v7.1: opacity 0.48, 0 neon glow).
 */
export const DATA_LENS_META: Record<DataLensType, DataLensMeta> = {
  none: {
    id: 'none',
    label: 'Normal',
    shortLabel: 'Normal',
    description: 'Tampilan arsitektur alami tanpa lensa data',
    unit: '',
    legend: [],
  },
  microclimate: {
    id: 'microclimate',
    label: 'Mikroklimat & Suhu',
    shortLabel: 'Mikroklimat',
    description: 'Distribusi suhu permukaan & efek pulau panas perkotaan',
    unit: '°C',
    legend: [
      { label: 'Sejuk (< 29°C)', color: '#93C5FD' },
      { label: 'Hangat (30-32°C)', color: '#FDE68A' },
      { label: 'Panas (> 33°C)', color: '#FC8296' },
    ],
  },
  drainage: {
    id: 'drainage',
    label: 'Drainase & KDH',
    shortLabel: 'Drainase',
    description: 'Daya resap tanah (KDH) dan potensi genangan air hujan',
    unit: '% KDH',
    legend: [
      { label: 'Resapan Baik', color: '#86EFAC' },
      { label: 'Sedang', color: '#D3EFFA' },
      { label: 'Rawan Genangan', color: '#FC8296' },
    ],
  },
  livability: {
    id: 'livability',
    label: 'Kenyamanan Huni',
    shortLabel: 'Livability',
    description: 'Kualitas naungan, ruang terbuka hijau, & kenyamanan pejalan kaki',
    unit: 'Skor',
    legend: [
      { label: 'Nyaman & Teduh', color: '#A7F3D0' },
      { label: 'Cukup', color: '#BAE6FD' },
      { label: 'Gersang', color: '#FDA4AF' },
    ],
  },
  traffic: {
    id: 'traffic',
    label: 'Kepadatan Lalu Lintas',
    shortLabel: 'Lalu Lintas',
    description: 'Tingkat kepadatan kendaraan pada koridor jalan & simpang',
    unit: 'Arus',
    legend: [
      { label: 'Lancar', color: '#BAE6FD' },
      { label: 'Ramai', color: '#FDE68A' },
      { label: 'Padat / Macet', color: '#FC8296' },
    ],
  },
};

export const DATA_LENS_LIST: readonly DataLensType[] = [
  'none',
  'microclimate',
  'drainage',
  'livability',
  'traffic',
];

export interface DataOverlayEvalContext {
  terrain?: Terrain | null;
  buildingManager?: BuildingManager | null;
  lotManager?: LotManager | null;
  landscapeManager?: LandscapeManager | null;
  roadManager?: RoadManager | null;
  floodSimulationSystem?: FloodSimulationSystem | null;
  ambientTrafficSystem?: AmbientTrafficSystem | null;
  hour?: number;
}

const CELL_COUNT_PER_SIDE = 24;
const MAX_CELLS = CELL_COUNT_PER_SIDE * CELL_COUNT_PER_SIDE;

export class DataOverlayManager {
  public static readonly OVERLAY_OPACITY = 0.48;

  private readonly scene: THREE.Scene;
  public readonly rootGroup: THREE.Group;
  public readonly overlayMesh: THREE.InstancedMesh;
  public readonly material: THREE.MeshBasicMaterial;
  private readonly geometry: THREE.PlaneGeometry;

  private activeLens: DataLensType = 'none';
  private lastSampleCount: number = 0;
  private lastAvgScore: number = 0;

  private readonly _mat = new THREE.Matrix4();
  private readonly _pos = new THREE.Vector3();
  private readonly _quat = new THREE.Quaternion();
  private readonly _scale = new THREE.Vector3();
  private readonly _color = new THREE.Color();
  private readonly _cLow = new THREE.Color();
  private readonly _cMid = new THREE.Color();
  private readonly _cHigh = new THREE.Color();

  constructor(scene: THREE.Scene) {
    this.scene = scene;
    this.rootGroup = new THREE.Group();
    this.rootGroup.name = 'DataOverlayManagerGroup';
    this.rootGroup.visible = false;
    this.scene.add(this.rootGroup);

    this.geometry = new THREE.PlaneGeometry(1, 1);
    this.geometry.rotateX(-Math.PI / 2);

    // Strictly Matte Pastel (MeshBasicMaterial, opacity 0.48, zero emissive / zero neon bloom)
    this.material = new THREE.MeshBasicMaterial({
      color: 0xffffff,
      transparent: true,
      opacity: DataOverlayManager.OVERLAY_OPACITY,
      depthWrite: false,
      side: THREE.DoubleSide,
      polygonOffset: true,
      polygonOffsetFactor: -2,
      polygonOffsetUnits: -2,
      fog: false,
    });

    this.overlayMesh = new THREE.InstancedMesh(this.geometry, this.material, MAX_CELLS);
    this.overlayMesh.name = 'MattePastelDataLensGrid';
    this.overlayMesh.frustumCulled = false;
    this.overlayMesh.renderOrder = 6;
    this.overlayMesh.count = 0;
    this.rootGroup.add(this.overlayMesh);
  }

  public getActiveLens(): DataLensType {
    return this.activeLens;
  }

  public getLegend(): readonly DataLensLegendStop[] {
    return DATA_LENS_META[this.activeLens].legend;
  }

  public getStats(): { lens: DataLensType; cellCount: number; averageValue: number; opacity: number } {
    return {
      lens: this.activeLens,
      cellCount: this.lastSampleCount,
      averageValue: this.lastAvgScore,
      opacity: this.material.opacity,
    };
  }

  public setLens(lens: DataLensType, ctx?: DataOverlayEvalContext): void {
    this.activeLens = lens;
    if (lens === 'none') {
      this.overlayMesh.count = 0;
      this.rootGroup.visible = false;
      this.lastSampleCount = 0;
      return;
    }
    this.rootGroup.visible = true;
    if (ctx) {
      this.refresh(ctx);
    }
  }

  private resolveRamp(lens: DataLensType): void {
    switch (lens) {
      case 'microclimate':
        this._cLow.set('#93C5FD'); // Cool Seal Blue
        this._cMid.set('#FDE68A'); // Warm Sand
        this._cHigh.set('#FC8296'); // Hot Crimson Pink
        break;
      case 'drainage':
        this._cLow.set('#86EFAC'); // Good KDH Sage
        this._cMid.set('#D3EFFA'); // Moderate Seal Blue
        this._cHigh.set('#FC8296'); // Flood Risk Crimson Pink
        break;
      case 'livability':
        this._cLow.set('#A7F3D0'); // High Livability Mint
        this._cMid.set('#BAE6FD'); // Balanced Seal Blue
        this._cHigh.set('#FDA4AF'); // Low / Arid Coral Pink
        break;
      case 'traffic':
      default:
        this._cLow.set('#BAE6FD'); // Free Flow
        this._cMid.set('#FDE68A'); // Moderate Flow
        this._cHigh.set('#FC8296'); // Congested
        break;
    }
  }

  private sampleRamp(severity01: number): THREE.Color {
    const t = THREE.MathUtils.clamp(severity01, 0, 1);
    if (t <= 0.5) {
      return this._color.lerpColors(this._cLow, this._cMid, t * 2);
    }
    return this._color.lerpColors(this._cMid, this._cHigh, (t - 0.5) * 2);
  }

  public refresh(ctx: DataOverlayEvalContext): void {
    if (this.activeLens === 'none') {
      this.overlayMesh.count = 0;
      this.rootGroup.visible = false;
      return;
    }

    const terrain = ctx.terrain ?? null;
    const mapSize = terrain?.size ?? 400;
    // Focus grid cleanly around city core (clamped to <= 640m span for crisp visual cell resolution on 2000m maps)
    const span = Math.min(mapSize, Math.max(320, mapSize * 0.6));
    const half = span * 0.5;
    const cellSize = span / CELL_COUNT_PER_SIDE;
    const tileScale = cellSize * 0.94;
    const hour = ctx.hour ?? 12.0;
    const sunHeatFactor = hour >= 10.5 && hour <= 15.5 ? 1.0 : hour >= 7.5 && hour <= 17.5 ? 0.55 : 0.15;

    this.resolveRamp(this.activeLens);

    const buildings = ctx.buildingManager ? Array.from(ctx.buildingManager.buildings.values()) : [];
    const lots = ctx.lotManager ? Array.from(ctx.lotManager.lots.values()) : [];
    const trees = ctx.landscapeManager
      ? Array.from(ctx.landscapeManager.items.values()).filter((it) =>
          String(it.type).includes('tree') || String(it.type).includes('palm') || String(it.type).includes('pine') || String(it.type).includes('garden')
        )
      : [];
    const trafficAgents = ctx.ambientTrafficSystem?.agents ?? [];
    const roadEdges = ctx.roadManager?.graph ? Array.from(ctx.roadManager.graph.edges.values()) : [];

    let count = 0;
    let sumVal = 0;

    for (let rz = 0; rz < CELL_COUNT_PER_SIDE; rz++) {
      const wz = -half + (rz + 0.5) * cellSize;
      for (let cx = 0; cx < CELL_COUNT_PER_SIDE; cx++) {
        const wx = -half + (cx + 0.5) * cellSize;
        const groundY = terrain ? terrain.getHeightAt(wx, wz) : 0;
        if (groundY < -0.35) continue; // Skip deep ocean / riverbed

        let bldNearby = 0;
        for (let i = 0; i < buildings.length; i++) {
          const b = buildings[i];
          const dx = b.position.x - wx;
          const dz = b.position.z - wz;
          if (dx * dx + dz * dz <= 900) bldNearby++;
        }

        let treeNearby = 0;
        for (let i = 0; i < trees.length; i++) {
          const t = trees[i];
          const dx = t.position.x - wx;
          const dz = t.position.z - wz;
          if (dx * dx + dz * dz <= 625) treeNearby++;
        }

        let localKdh = 35;
        for (let i = 0; i < lots.length; i++) {
          const lot = lots[i];
          if (
            Math.abs(wx - lot.position.x) <= Math.max(8, lot.width * 0.55) &&
            Math.abs(wz - lot.position.z) <= Math.max(8, lot.length * 0.55)
          ) {
            localKdh = lot.metrics?.kdhPercent ?? 25;
            break;
          }
        }

        let severity = 0.25;
        if (this.activeLens === 'microclimate') {
          const heatRaw = 0.22 + sunHeatFactor * 0.35 + bldNearby * 0.085 - treeNearby * 0.07 - (localKdh >= 30 ? 0.14 : 0);
          severity = THREE.MathUtils.clamp(heatRaw, 0, 1);
        } else if (this.activeLens === 'drainage') {
          const floodDepth = ctx.floodSimulationSystem?.getWaterDepthAt?.(wx, wz) ?? 0;
          const kdhPenalty = THREE.MathUtils.clamp((32 - localKdh) / 32, 0, 1);
          const lowGround = groundY < 0.8 ? 0.25 : 0;
          severity = THREE.MathUtils.clamp(kdhPenalty * 0.55 + lowGround + Math.min(1, floodDepth * 3.2) * 0.65 - treeNearby * 0.05, 0, 1);
        } else if (this.activeLens === 'livability') {
          // Higher severity = poorer livability (arid / zero shade)
          const comfort = 0.45 + treeNearby * 0.12 + (localKdh / 100) * 0.5 - bldNearby * 0.04;
          severity = THREE.MathUtils.clamp(1.0 - comfort, 0, 1);
        } else if (this.activeLens === 'traffic') {
          let nearRoad = false;
          for (let i = 0; i < roadEdges.length; i++) {
            const e = roadEdges[i];
            const p0 = e.controlPoints[0];
            const p1 = e.controlPoints[e.controlPoints.length - 1];
            const mx = (p0.x + p1.x) * 0.5;
            const mz = (p0.z + p1.z) * 0.5;
            const spanR = Math.max(18, e.length * 0.55);
            if ((wx - mx) * (wx - mx) + (wz - mz) * (wz - mz) <= spanR * spanR) {
              nearRoad = true;
              break;
            }
          }
          let vehCount = 0;
          let stoppedCount = 0;
          for (let i = 0; i < trafficAgents.length; i++) {
            const ag = trafficAgents[i];
            const dx = ag.position.x - wx;
            const dz = ag.position.z - wz;
            if (dx * dx + dz * dz <= 784) {
              vehCount++;
              if (ag.currentSpeed < 0.8) stoppedCount++;
            }
          }
          if (!nearRoad && vehCount === 0) continue;
          severity = THREE.MathUtils.clamp(0.12 + vehCount * 0.14 + stoppedCount * 0.22, 0, 1);
        }

        this._pos.set(wx, groundY + 0.22, wz);
        this._scale.set(tileScale, 1, tileScale);
        this._mat.compose(this._pos, this._quat, this._scale);
        this.overlayMesh.setMatrixAt(count, this._mat);
        this.overlayMesh.setColorAt(count, this.sampleRamp(severity));
        sumVal += severity;
        count++;
      }
    }

    this.overlayMesh.count = count;
    this.overlayMesh.instanceMatrix.needsUpdate = true;
    if (this.overlayMesh.instanceColor) {
      this.overlayMesh.instanceColor.needsUpdate = true;
    }
    this.lastSampleCount = count;
    this.lastAvgScore = count > 0 ? sumVal / count : 0;
    this.rootGroup.visible = true;
  }

  public dispose(): void {
    this.overlayMesh.dispose();
    this.geometry.dispose();
    this.material.dispose();
    if (this.rootGroup.parent) {
      this.rootGroup.parent.remove(this.rootGroup);
    }
  }
}
