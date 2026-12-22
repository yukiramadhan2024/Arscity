import * as THREE from 'three';
import { WasmCoreBridge, WasmCoreInstance } from '../wasm/WasmCoreBridge';
import type { Terrain } from '../world/Terrain';
import type { LotManager } from '../zones/LotManager';
import type { LandscapeManager } from '../world/LandscapeManager';
import type { RiverManager } from '../world/RiverManager';
import type { SubsurfaceUtilityManager } from '../world/SubsurfaceUtilityManager';
import type { BuildingManager } from '../buildings/BuildingManager';
import type { WeatherType } from '../world/WeatherSystem';
import { simulationWorkerBridge } from './SimulationWorkerBridge';

export interface FloodTelemetry {
  gridDim: number;
  maxFloodDepthM: number;
  floodedAreaM2: number;
  totalVolumeM3: number;
  floodedCellCount: number;
  floodedBuildingCount: number;
  drainagePipeReliefPct: number;
  isActive: boolean;
  riskStatus: 'safe' | 'watch' | 'flood';
}

const TS_DIM = 32;
const TS_CELLS = TS_DIM * TS_DIM;

/**
 * FloodSimulationSystem
 * Real-time 2D Shallow-Water urban flooding & stormwater runoff simulator.
 * Powered by C++20/WASM FloodSimulationKernel (64x64 zero-copy grid) with pure TS 32x32 fallback.
 */
export class FloodSimulationSystem {
  private scene: THREE.Scene;
  private wasmCore: WasmCoreInstance | null = null;
  public overlayMesh: THREE.Mesh;
  private overlayGeo: THREE.PlaneGeometry;
  private overlayMat: THREE.MeshStandardMaterial;
  private overlayVisible: boolean = true;
  private readonly floodDataArray = new Float32Array(64 * 64 * 4);
  private readonly floodDataTex: THREE.DataTexture;

  private worldSize: number = 400;
  private gridDim: number = 64;
  private hasSubsurfaceDrainage: boolean = false;
  private drainageCorridorCount: number = 0;
  private drainageCapacityMultiplier: number = 1.0;

  // TS fallback grid (when WASM not initialized)
  private tsGround = new Float32Array(TS_CELLS);
  private tsDepth = new Float32Array(TS_CELLS);
  private tsNext = new Float32Array(TS_CELLS);
  private tsInfil = new Float32Array(TS_CELLS).fill(0.0025);
  private tsDrain = new Float32Array(TS_CELLS);
  private tsFluxL = new Float32Array(TS_CELLS);
  private tsFluxR = new Float32Array(TS_CELLS);
  private tsFluxT = new Float32Array(TS_CELLS);
  private tsFluxB = new Float32Array(TS_CELLS);

  private lastMaxDepthM: number = 0;
  private lastFloodedAreaM2: number = 0;
  private lastTotalVolumeM3: number = 0;
  private lastFloodedCellCount: number = 0;
  private lastFloodedBuildingCount: number = 0;
  private buildingPositionsCache: Array<{ x: number; z: number }> = [];

  constructor(scene: THREE.Scene, wasmCore?: WasmCoreInstance | null) {
    this.scene = scene;
    this.wasmCore = wasmCore ?? WasmCoreBridge.getShared();

    const segs = 63;
    this.overlayGeo = new THREE.PlaneGeometry(this.worldSize, this.worldSize, segs, segs);
    this.overlayGeo.rotateX(-Math.PI / 2);

    // 64x64 RGBA Float32 GPU DataTexture (R = groundY, G = floodDepth) -> 0 CPU vertex-loop updates!
    this.floodDataTex = new THREE.DataTexture(
      this.floodDataArray,
      64,
      64,
      THREE.RGBAFormat,
      THREE.FloatType
    );
    this.floodDataTex.magFilter = THREE.NearestFilter;
    this.floodDataTex.minFilter = THREE.NearestFilter;
    this.floodDataTex.wrapS = THREE.ClampToEdgeWrapping;
    this.floodDataTex.wrapT = THREE.ClampToEdgeWrapping;
    this.floodDataTex.flipY = false;
    this.floodDataTex.generateMipmaps = false;

    this.overlayMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      roughness: 0.25,
      metalness: 0.05,
      transparent: true,
      opacity: 0.72,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -1.5,
      polygonOffsetUnits: -1.5,
    });
    this.overlayMat.customProgramCacheKey = () => 'arscity_flood_gpu_datatex_v6';
    this.overlayMat.onBeforeCompile = (shader) => {
      shader.uniforms.uFloodDataTex = { value: this.floodDataTex };
      shader.vertexShader = shader.vertexShader
        .replace(
          '#include <common>',
          `#include <common>
uniform sampler2D uFloodDataTex;
varying float vFloodDepth;
varying float vFloodGround;`
        )
        .replace(
          '#include <begin_vertex>',
          `#include <begin_vertex>
vec2 floodUv = vec2((uv.x * 63.0 + 0.5) / 64.0, ((1.0 - uv.y) * 63.0 + 0.5) / 64.0);
vec4 floodTexel = texture2D(uFloodDataTex, floodUv);
float fGround = floodTexel.r;
float fDepth = floodTexel.g;
vFloodGround = fGround;
vFloodDepth = fDepth;
transformed.y = (fDepth > 0.03 && fGround >= -0.25) ? (fGround + fDepth + 0.02) : (fGround - 0.65);`
        );
      shader.fragmentShader = shader.fragmentShader
        .replace(
          '#include <common>',
          `#include <common>
varying float vFloodDepth;
varying float vFloodGround;`
        )
        .replace(
          '#include <color_fragment>',
          `#include <color_fragment>
float fRatio = clamp(vFloodDepth / 0.35, 0.0, 1.0);
vec3 shallowCol = vec3(0.55, 0.84, 0.95);
vec3 deepCol = vec3(0.14, 0.50, 0.78);
diffuseColor.rgb *= mix(shallowCol, deepCol, fRatio);
diffuseColor.a *= smoothstep(0.03, 0.055, vFloodDepth) * step(-0.25, vFloodGround);`
        );
    };

    this.overlayMesh = new THREE.Mesh(this.overlayGeo, this.overlayMat);
    this.overlayMesh.name = 'FloodWaterOverlayMesh';
    this.overlayMesh.visible = false;
    this.overlayMesh.renderOrder = 4;
    this.scene.add(this.overlayMesh);
  }

  public attachWasmCore(core: WasmCoreInstance | null): void {
    this.wasmCore = core;
  }

  private resolveCore(): WasmCoreInstance | null {
    if (this.wasmCore && typeof this.wasmCore.exports.flood_step === 'function') {
      return this.wasmCore;
    }
    const shared = WasmCoreBridge.getShared();
    if (shared && typeof shared.exports.flood_step === 'function') {
      this.wasmCore = shared;
      return shared;
    }
    return null;
  }

  public setOverlayVisible(visible: boolean): void {
    this.overlayVisible = visible;
    if (!visible) {
      this.overlayMesh.visible = false;
    } else if (this.lastFloodedCellCount > 0) {
      this.overlayMesh.visible = true;
    }
  }

  public clearWater(): void {
    const core = this.resolveCore();
    if (core) {
      core.exports.flood_clear_water();
    }
    this.tsDepth.fill(0);
    this.tsNext.fill(0);
    this.tsFluxL.fill(0);
    this.tsFluxR.fill(0);
    this.tsFluxT.fill(0);
    this.tsFluxB.fill(0);
    this.lastMaxDepthM = 0;
    this.lastFloodedAreaM2 = 0;
    this.lastTotalVolumeM3 = 0;
    this.lastFloodedCellCount = 0;
    this.lastFloodedBuildingCount = 0;
    this.floodDataArray.fill(0);
    this.floodDataTex.needsUpdate = true;
    this.overlayMesh.visible = false;
  }

  public syncEnvironment(
    terrain?: Terrain | null,
    lotManager?: LotManager | null,
    landscapeManager?: LandscapeManager | null,
    riverManager?: RiverManager | null,
    subsurfaceUtilityManager?: SubsurfaceUtilityManager | null,
    buildingManager?: BuildingManager | null
  ): void {
    const size = terrain?.size ?? 400;
    if (Math.abs(size - this.worldSize) > 0.5) {
      this.worldSize = size;
      this.scene.remove(this.overlayMesh);
      this.overlayGeo.dispose();
      this.overlayGeo = new THREE.PlaneGeometry(this.worldSize, this.worldSize, 63, 63);
      this.overlayGeo.rotateX(-Math.PI / 2);
      this.overlayMesh = new THREE.Mesh(this.overlayGeo, this.overlayMat);
      this.overlayMesh.name = 'FloodWaterOverlayMesh';
      this.overlayMesh.visible = false;
      this.overlayMesh.renderOrder = 4;
      this.scene.add(this.overlayMesh);
    }

    this.buildingPositionsCache = [];
    if (buildingManager) {
      for (const b of buildingManager.buildings.values()) {
        this.buildingPositionsCache.push({ x: b.position.x, z: b.position.z });
      }
    }

    const drainCorridors = subsurfaceUtilityManager ? subsurfaceUtilityManager.getDrainageCorridors() : [];
    this.drainageCorridorCount = drainCorridors.length;
    this.hasSubsurfaceDrainage = drainCorridors.length > 0;
    this.drainageCapacityMultiplier = subsurfaceUtilityManager
      ? subsurfaceUtilityManager.getDrainageCapacityMultiplier()
      : 1.0;

    const core = this.resolveCore();
    if (core) {
      const ex = core.exports;
      this.gridDim = ex.flood_grid_dim();
      const prevDepths = new Float32Array(core.f32View(ex.flood_depths_ptr(), this.gridDim * this.gridDim));
      ex.flood_configure(this.worldSize);

      if (terrain) {
        const terrainSyncedToSameCore = (terrain as any).wasmCore === core && terrain.syncHeightsToWasm?.();
        if (terrainSyncedToSameCore) {
          ex.flood_sync_ground_from_terrain();
        } else {
          const groundView = core.f32View(ex.flood_ground_ptr(), this.gridDim * this.gridDim);
          const half = this.worldSize * 0.5;
          const invDenom = 1 / Math.max(1, this.gridDim - 1);
          for (let r = 0; r < this.gridDim; r++) {
            const wz = -half + r * invDenom * this.worldSize;
            for (let c = 0; c < this.gridDim; c++) {
              const wx = -half + c * invDenom * this.worldSize;
              groundView[r * this.gridDim + c] = terrain.getHeightAt(wx, wz);
            }
          }
        }
      }
      ex.flood_reset_hydrology();

      if (lotManager) {
        for (const lot of lotManager.lots.values()) {
          const kdhRatio = (lot.metrics?.kdhPercent ?? 20) / 100.0;
          ex.flood_apply_lot_kdh(
            lot.position.x,
            lot.position.z,
            Math.max(4, (lot.width || 16) * 0.5),
            Math.max(4, (lot.length || 16) * 0.5),
            kdhRatio
          );
        }
      }

      if (landscapeManager) {
        for (const item of landscapeManager.items.values()) {
          if (item.type === 'grass_garden' || item.type === 'tree_banyan_kurung' || item.type.startsWith('tree_')) {
            ex.flood_apply_lot_kdh(item.position.x, item.position.z, 6.0, 6.0, 0.45);
          }
        }
      }

      if (riverManager && (riverManager as any).segments) {
        for (const seg of (riverManager as any).segments.values()) {
          const cps = seg.controlPoints;
          if (!Array.isArray(cps) || cps.length < 2) continue;
          for (let i = 0; i < cps.length - 1; i++) {
            ex.flood_add_drainage_corridor(
              cps[i].x,
              cps[i].z,
              cps[i + 1].x,
              cps[i + 1].z,
              22.0,
              0.015
            );
          }
        }
      }

      for (const c of drainCorridors) {
        ex.flood_add_drainage_corridor(c.ax, c.az, c.bx, c.bz, c.radiusM, c.drainRate);
      }

      // Restore previous depth smoothly if dimension matches
      if (prevDepths.length === this.gridDim * this.gridDim) {
        core.f32View(ex.flood_depths_ptr(), prevDepths.length).set(prevDepths);
      }
      return;
    }

    // Pure TS fallback ground + hydrology sync (32x32)
    this.tsInfil.fill(0.0025);
    this.tsDrain.fill(0);
    const half = this.worldSize * 0.5;
    for (let r = 0; r < TS_DIM; r++) {
      const wz = -half + (r / (TS_DIM - 1)) * this.worldSize;
      for (let c = 0; c < TS_DIM; c++) {
        const wx = -half + (c / (TS_DIM - 1)) * this.worldSize;
        this.tsGround[r * TS_DIM + c] = terrain ? terrain.getHeightAt(wx, wz) : 0;
      }
    }
    if (lotManager) {
      for (const lot of lotManager.lots.values()) {
        const kdhRatio = (lot.metrics?.kdhPercent ?? 20) / 100.0;
        const infil = kdhRatio < 0.15 ? 0.0002 : kdhRatio >= 0.35 ? 0.0095 : 0.0022;
        const hw = Math.max(4, (lot.width || 16) * 0.5);
        const hl = Math.max(4, (lot.length || 16) * 0.5);
        for (let r = 0; r < TS_DIM; r++) {
          const wz = -half + (r / (TS_DIM - 1)) * this.worldSize;
          if (Math.abs(wz - lot.position.z) > hl) continue;
          for (let c = 0; c < TS_DIM; c++) {
            const wx = -half + (c / (TS_DIM - 1)) * this.worldSize;
            if (Math.abs(wx - lot.position.x) <= hw) {
              this.tsInfil[r * TS_DIM + c] = infil;
            }
          }
        }
      }
    }
    for (const c of drainCorridors) {
      for (let r = 0; r < TS_DIM; r++) {
        const wz = -half + (r / (TS_DIM - 1)) * this.worldSize;
        for (let col = 0; col < TS_DIM; col++) {
          const wx = -half + (col / (TS_DIM - 1)) * this.worldSize;
          const dx = c.bx - c.ax;
          const dz = c.bz - c.az;
          const l2 = dx * dx + dz * dz;
          const t = l2 > 1e-6 ? Math.max(0, Math.min(1, ((wx - c.ax) * dx + (wz - c.az) * dz) / l2)) : 0;
          const d = Math.hypot(wx - (c.ax + dx * t), wz - (c.az + dz * t));
          if (d <= c.radiusM) {
            this.tsDrain[r * TS_DIM + col] += c.drainRate * (1 - (d / c.radiusM) * 0.4);
          }
        }
      }
    }
  }

  public getWaterDepthAt(worldX: number, worldZ: number): number {
    const core = this.resolveCore();
    if (core) {
      return core.exports.flood_depth_at(worldX, worldZ);
    }
    const half = this.worldSize * 0.5;
    const nx = Math.max(0, Math.min(1, (worldX + half) / this.worldSize));
    const nz = Math.max(0, Math.min(1, (worldZ + half) / this.worldSize));
    const c = Math.round(nx * (TS_DIM - 1));
    const r = Math.round(nz * (TS_DIM - 1));
    return this.tsDepth[r * TS_DIM + c] || 0;
  }

  public update(
    dtSec: number,
    weatherType: WeatherType,
    wetnessFactor: number,
    forcedRainfallMmHr?: number
  ): void {
    const rainMm =
      typeof forcedRainfallMmHr === 'number'
        ? Math.max(0, forcedRainfallMmHr)
        : weatherType === 'rain'
          ? 78.0 * Math.max(0.35, wetnessFactor)
          : 0.0;

    if (rainMm <= 0.1 && this.lastTotalVolumeM3 <= 0.05) {
      if (this.overlayMesh.visible) this.overlayMesh.visible = false;
      return;
    }

    const core = this.resolveCore();
    const drainMul = this.hasSubsurfaceDrainage
      ? 1.15 * Math.max(1.0, this.drainageCapacityMultiplier)
      : 0.65;

    if (core) {
      const ex = core.exports;
      ex.flood_step(dtSec, rainMm, drainMul);
      this.lastMaxDepthM = ex.flood_out_max_depth();
      this.lastFloodedAreaM2 = ex.flood_out_flooded_area();
      this.lastTotalVolumeM3 = ex.flood_out_volume();
      this.lastFloodedCellCount = ex.flood_out_cell_count();
    } else {
      this.stepTSFallback(dtSec, rainMm, drainMul);
    }

    // Count impacted buildings (> 4cm standing water)
    let impacted = 0;
    for (let i = 0; i < this.buildingPositionsCache.length; i++) {
      const bp = this.buildingPositionsCache[i];
      if (this.getWaterDepthAt(bp.x, bp.z) > 0.04) {
        impacted++;
      }
    }
    this.lastFloodedBuildingCount = impacted;

    this.refreshOverlayGeometry(core);
  }

  private stepTSFallback(dtSec: number, rainMm: number, drainMul: number): void {
    const dt = Math.max(0.001, Math.min(0.10, dtSec));
    const rainAdd = ((rainMm * 0.001) / 3600.0) * dt * 180.0;
    const gFactor = 4.5 * dt;
    const damping = 0.86;
    const cellSize = this.worldSize / TS_DIM;

    for (let i = 0; i < TS_CELLS; i++) {
      const seaDrain = this.tsGround[i] < -0.25 ? 0.025 : 0.0;
      const dryEvap = rainMm <= 0.1 ? 0.015 : 0.0;
      const loss = (this.tsInfil[i] + this.tsDrain[i] * drainMul + seaDrain + dryEvap) * dt;
      this.tsDepth[i] = Math.max(0, this.tsDepth[i] + rainAdd - loss);
    }

    for (let r = 0; r < TS_DIM; r++) {
      for (let c = 0; c < TS_DIM; c++) {
        const idx = r * TS_DIM + c;
        const d = this.tsDepth[idx];
        if (d <= 1e-5) {
          this.tsFluxL[idx] = this.tsFluxR[idx] = this.tsFluxT[idx] = this.tsFluxB[idx] = 0;
          continue;
        }
        const h = this.tsGround[idx] + d;
        let fL = c > 0 ? Math.max(0, this.tsFluxL[idx] * damping + gFactor * (h - (this.tsGround[idx - 1] + this.tsDepth[idx - 1]))) : 0;
        let fR = c < TS_DIM - 1 ? Math.max(0, this.tsFluxR[idx] * damping + gFactor * (h - (this.tsGround[idx + 1] + this.tsDepth[idx + 1]))) : 0;
        let fT = r > 0 ? Math.max(0, this.tsFluxT[idx] * damping + gFactor * (h - (this.tsGround[idx - TS_DIM] + this.tsDepth[idx - TS_DIM]))) : 0;
        let fB = r < TS_DIM - 1 ? Math.max(0, this.tsFluxB[idx] * damping + gFactor * (h - (this.tsGround[idx + TS_DIM] + this.tsDepth[idx + TS_DIM]))) : 0;
        const outSum = fL + fR + fT + fB;
        if (outSum * dt > d && outSum > 1e-8) {
          const k = d / (outSum * dt + 1e-7);
          fL *= k;
          fR *= k;
          fT *= k;
          fB *= k;
        }
        this.tsFluxL[idx] = fL;
        this.tsFluxR[idx] = fR;
        this.tsFluxT[idx] = fT;
        this.tsFluxB[idx] = fB;
      }
    }

    let maxD = 0;
    let totalVol = 0;
    let cells = 0;
    const cellArea = cellSize * cellSize;
    for (let r = 0; r < TS_DIM; r++) {
      for (let c = 0; c < TS_DIM; c++) {
        const idx = r * TS_DIM + c;
        const inL = c > 0 ? this.tsFluxR[idx - 1] : 0;
        const inR = c < TS_DIM - 1 ? this.tsFluxL[idx + 1] : 0;
        const inT = r > 0 ? this.tsFluxB[idx - TS_DIM] : 0;
        const inB = r < TS_DIM - 1 ? this.tsFluxT[idx + TS_DIM] : 0;
        const outSum = this.tsFluxL[idx] + this.tsFluxR[idx] + this.tsFluxT[idx] + this.tsFluxB[idx];
        const nextD = Math.max(0, this.tsDepth[idx] + (inL + inR + inT + inB - outSum) * dt);
        this.tsNext[idx] = nextD;
        if (nextD > maxD) maxD = nextD;
        totalVol += nextD * cellArea;
        if (nextD > 0.03 && this.tsGround[idx] >= -0.25) cells++;
      }
    }
    this.tsDepth.set(this.tsNext);
    this.lastMaxDepthM = maxD;
    this.lastFloodedCellCount = cells;
    this.lastFloodedAreaM2 = cells * cellArea;
    this.lastTotalVolumeM3 = totalVol;
  }

  public getFloodDataTexture(): THREE.DataTexture {
    return this.floodDataTex;
  }

  public async stepAsyncViaWorker(
    dtSec: number,
    rainfallMmHr: number,
    drainageMultiplier: number
  ) {
    return simulationWorkerBridge.evaluateFloodOffThread(
      this.worldSize,
      dtSec,
      rainfallMmHr,
      drainageMultiplier
    );
  }

  private refreshOverlayGeometry(core: WasmCoreInstance | null): void {
    if (!this.overlayVisible || this.lastFloodedCellCount === 0) {
      this.overlayMesh.visible = false;
      return;
    }

    const data = this.floodDataArray;
    if (core) {
      const dim = core.exports.flood_grid_dim();
      const depths = core.f32View(core.exports.flood_depths_ptr(), dim * dim);
      const grounds = core.f32View(core.exports.flood_ground_ptr(), dim * dim);
      const len = Math.min(4096, dim * dim);
      for (let i = 0; i < len; i++) {
        const base = i * 4;
        data[base + 0] = grounds[i];
        data[base + 1] = depths[i];
        data[base + 2] = 0;
        data[base + 3] = 1;
      }
    } else {
      for (let r = 0; r < 64; r++) {
        const sr = Math.min(TS_DIM - 1, Math.floor((r / 63) * (TS_DIM - 1)));
        for (let c = 0; c < 64; c++) {
          const sc = Math.min(TS_DIM - 1, Math.floor((c / 63) * (TS_DIM - 1)));
          const sIdx = sr * TS_DIM + sc;
          const base = (r * 64 + c) * 4;
          data[base + 0] = this.tsGround[sIdx];
          data[base + 1] = this.tsDepth[sIdx];
          data[base + 2] = 0;
          data[base + 3] = 1;
        }
      }
    }

    this.floodDataTex.needsUpdate = true;
    this.overlayMesh.visible = true;
  }

  public getTelemetry(): FloodTelemetry {
    const riskStatus: FloodTelemetry['riskStatus'] =
      this.lastFloodedAreaM2 >= 500 || this.lastMaxDepthM >= 0.22
        ? 'flood'
        : this.lastFloodedAreaM2 >= 80 || this.lastMaxDepthM >= 0.08
          ? 'watch'
          : 'safe';
    return {
      gridDim: this.resolveCore() ? this.gridDim : TS_DIM,
      maxFloodDepthM: Number(this.lastMaxDepthM.toFixed(3)),
      floodedAreaM2: Math.round(this.lastFloodedAreaM2),
      totalVolumeM3: Math.round(this.lastTotalVolumeM3),
      floodedCellCount: this.lastFloodedCellCount,
      floodedBuildingCount: this.lastFloodedBuildingCount,
      drainagePipeReliefPct: this.hasSubsurfaceDrainage
        ? Math.min(92, Math.round((22 + this.drainageCorridorCount * 3) * (0.75 + 0.25 * this.drainageCapacityMultiplier)))
        : 0,
      isActive: this.lastFloodedCellCount > 0,
      riskStatus,
    };
  }

  public dispose(): void {
    this.clearWater();
    if (this.overlayMesh.parent) {
      this.overlayMesh.parent.remove(this.overlayMesh);
    }
    this.overlayGeo.dispose();
    this.overlayMat.dispose();
    this.floodDataTex.dispose();
  }
}
