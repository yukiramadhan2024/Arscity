import { describe, it, expect, beforeAll } from 'vitest';
import * as THREE from 'three';
import {
  WasmCoreBridge,
  COLLISION_LAYER_BUILDING,
  COLLISION_LAYER_PROP,
  COLLISION_LAYER_VEHICLE,
  COLLISION_LAYER_ALL,
  COLLIDER_KIND_AABB,
  COLLIDER_KIND_OBB,
  VIS_FLAG_ACTIVE,
  VIS_FLAG_ALWAYS_VISIBLE,
  VIS_FLAG_USE_AABB,
  VIS_LOD_NEAR,
  VIS_LOD_MID,
  VIS_LOD_FAR,
  VIS_LOD_CULLED,
} from '../src/wasm/WasmCoreBridge';
import { FloodSimulationSystem } from '../src/simulation/FloodSimulationSystem';
import { ThermalComfortEngine } from '../src/world/ThermalComfortEngine';
import { Terrain } from '../src/world/Terrain';
import { BuildingManager } from '../src/buildings/BuildingManager';
import { LandscapeManager } from '../src/world/LandscapeManager';
import { RiverManager } from '../src/world/RiverManager';
import { LotManager } from '../src/zones/LotManager';

function makeSeededRng(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

describe('Arscity v14.0 Gate 1 — C++20/WASM SIMD128 Collision, VisibilityCuller & ClimateGrid Kernels', () => {
  beforeAll(async () => {
    const ok = await WasmCoreBridge.init();
    expect(ok).toBe(true);
    const caps = WasmCoreBridge.getCapabilities();
    expect(caps.ready).toBe(true);
    expect(caps.version).toBe(560);
    expect(caps.simd128).toBe(true);
  });

  it('1. CollisionKernel achieves 100% WASM vs TS parity on AABB/OBB broadphase, 2D SAT, Circle MTV & Swept Segment CCD', () => {
    const wasmCol = WasmCoreBridge.createCollisionKernel(WasmCoreBridge.createInstanceSync(), false);
    const tsCol = WasmCoreBridge.createCollisionKernel(null, true);
    expect(wasmCol.isUsingWasm()).toBe(true);
    expect(tsCol.isUsingWasm()).toBe(false);

    wasmCol.reset(16.0);
    tsCol.reset(16.0);

    // Populate identical mixed AABB/OBB urban obstacles
    const addBothAabb = (
      id: number,
      mask: number,
      minX: number,
      maxX: number,
      minY: number,
      maxY: number,
      minZ: number,
      maxZ: number
    ) => {
      const a = wasmCol.addAabb(id, mask, minX, maxX, minY, maxY, minZ, maxZ);
      const b = tsCol.addAabb(id, mask, minX, maxX, minY, maxY, minZ, maxZ);
      expect(a).toBe(b);
    };
    const addBothObb = (
      id: number,
      mask: number,
      cx: number,
      cz: number,
      hw: number,
      hd: number,
      yaw: number,
      minY: number,
      maxY: number
    ) => {
      const a = wasmCol.addObb(id, mask, cx, cz, hw, hd, yaw, minY, maxY);
      const b = tsCol.addObb(id, mask, cx, cz, hw, hd, yaw, minY, maxY);
      expect(a).toBe(b);
    };

    addBothAabb(101, COLLISION_LAYER_BUILDING, 10, 12, 0, 8, -20, 20);
    addBothObb(102, COLLISION_LAYER_BUILDING, 30, 0, 4, 2, Math.PI * 0.25, 0, 10);
    addBothAabb(201, COLLISION_LAYER_PROP, -5, -3, 0, 2, -1, 1);
    addBothAabb(301, COLLISION_LAYER_VEHICLE, 50, 54, 0, 2, -2, 2);
    addBothAabb(401, COLLISION_LAYER_BUILDING, 10, 12, 7, 14, -20, 20); // Elevated flyover

    // AABB Broadphase parity
    const qWasm = Array.from(wasmCol.queryAabbBroadphase(-10, 35, 0, 3, -10, 10, COLLISION_LAYER_BUILDING));
    const qTs = Array.from(tsCol.queryAabbBroadphase(-10, 35, 0, 3, -10, 10, COLLISION_LAYER_BUILDING));
    expect(qWasm).toEqual(qTs);
    expect(qWasm).toContain(101);
    expect(qWasm).toContain(102);
    expect(qWasm).not.toContain(201);
    expect(qWasm).not.toContain(401);

    // 2D SAT narrowphase parity on rotated OBB (hit & corner clear)
    const satHitW = wasmCol.testObbOverlap(30, 0, 1.0, 2.2, 0.2, 0, 2, COLLISION_LAYER_BUILDING);
    const satHitT = tsCol.testObbOverlap(30, 0, 1.0, 2.2, 0.2, 0, 2, COLLISION_LAYER_BUILDING);
    expect(satHitW.collided).toBe(true);
    expect(satHitT.collided).toBe(true);
    expect(satHitW.hitUserId).toBe(satHitT.hitUserId);
    expect(satHitW.penetration).toBeCloseTo(satHitT.penetration, 3);
    expect(satHitW.mtvX).toBeCloseTo(satHitT.mtvX, 3);
    expect(satHitW.mtvZ).toBeCloseTo(satHitT.mtvZ, 3);

    const satClearW = wasmCol.testObbOverlap(34.1, 4.1, 0.2, 0.2, 0, 0, 2, COLLISION_LAYER_BUILDING);
    const satClearT = tsCol.testObbOverlap(34.1, 4.1, 0.2, 0.2, 0, 0, 2, COLLISION_LAYER_BUILDING);
    expect(satClearW.collided).toBe(false);
    expect(satClearT.collided).toBe(false);

    // Circle overlap parity (pedestrian)
    const circW = wasmCol.testCircleOverlap(9.8, 0.5, 0.45, 0, 1.8, COLLISION_LAYER_BUILDING);
    const circT = tsCol.testCircleOverlap(9.8, 0.5, 0.45, 0, 1.8, COLLISION_LAYER_BUILDING);
    expect(circW.collided).toBe(true);
    expect(circT.collided).toBe(true);
    expect(circW.hitUserId).toBe(circT.hitUserId);
    expect(circW.normalX).toBeCloseTo(circT.normalX, 3);
    expect(circW.penetration).toBeCloseTo(circT.penetration, 3);

    // Swept OBB CCD anti-tunneling parity (high-speed vehicle hitting thin wall [10..12])
    const swW = wasmCol.sweepObbSegment(0, 0, 24, 6, 1.0, 2.0, 0, 0, 2, COLLISION_LAYER_BUILDING, -1, 0.45);
    const swT = tsCol.sweepObbSegment(0, 0, 24, 6, 1.0, 2.0, 0, 0, 2, COLLISION_LAYER_BUILDING, -1, 0.45);
    expect(swW.clear).toBe(false);
    expect(swT.clear).toBe(false);
    expect(swW.hitUserId).toBe(101);
    expect(swT.hitUserId).toBe(101);
    expect(swW.toi).toBeCloseTo(swT.toi, 3);
    expect(swW.safeX).toBeCloseTo(swT.safeX, 3);
    expect(swW.safeZ).toBeCloseTo(swT.safeZ, 3);
    expect(swW.slideX).toBeCloseTo(swT.slideX, 3);
    expect(swW.slideZ).toBeCloseTo(swT.slideZ, 3);
    expect(swW.safeX).toBeLessThan(9.05);

    // Swept Circle CCD parity (pedestrian)
    const cwW = wasmCol.sweepCircleSegment(6, 0, 16, 4, 0.4, 0, 1.8, COLLISION_LAYER_BUILDING, -1, 0.35);
    const cwT = tsCol.sweepCircleSegment(6, 0, 16, 4, 0.4, 0, 1.8, COLLISION_LAYER_BUILDING, -1, 0.35);
    expect(cwW.clear).toBe(false);
    expect(cwT.clear).toBe(false);
    expect(cwW.toi).toBeCloseTo(cwT.toi, 3);
    expect(cwW.safeX).toBeCloseTo(cwT.safeX, 3);
    expect(cwW.slideZ).toBeCloseTo(cwT.slideZ, 3);
  });

  it('2. CollisionKernel bulk flat-buffer broadphase & batch sweeps match 100% and benchmark fast across 1,024 bodies', () => {
    const rng = makeSeededRng(14001);
    const bodyCount = 1024;
    const userId = new Int32Array(bodyCount);
    const layerMask = new Uint32Array(bodyCount);
    const kind = new Uint8Array(bodyCount);
    const cx = new Float32Array(bodyCount);
    const cz = new Float32Array(bodyCount);
    const halfW = new Float32Array(bodyCount);
    const halfD = new Float32Array(bodyCount);
    const yaw = new Float32Array(bodyCount);
    const minY = new Float32Array(bodyCount);
    const maxY = new Float32Array(bodyCount);

    for (let i = 0; i < bodyCount; i++) {
      userId[i] = 10000 + i;
      layerMask[i] = COLLISION_LAYER_BUILDING;
      kind[i] = i % 2 === 0 ? COLLIDER_KIND_AABB : COLLIDER_KIND_OBB;
      cx[i] = (rng() - 0.5) * 800;
      cz[i] = (rng() - 0.5) * 800;
      halfW[i] = 2.0 + rng() * 5.0;
      halfD[i] = 2.0 + rng() * 5.0;
      yaw[i] = kind[i] === COLLIDER_KIND_OBB ? (rng() - 0.5) * Math.PI : 0;
      minY[i] = 0;
      maxY[i] = 12;
    }

    const wasmCol = WasmCoreBridge.createCollisionKernel(WasmCoreBridge.createInstanceSync(), false);
    const tsCol = WasmCoreBridge.createCollisionKernel(null, true);
    const bulkInput = { count: bodyCount, userId, layerMask, kind, cx, cz, halfW, halfD, yaw, minY, maxY };
    expect(wasmCol.loadBodiesBatch(bulkInput, 16.0)).toBe(bodyCount);
    expect(tsCol.loadBodiesBatch(bulkInput, 16.0)).toBe(bodyCount);

    // Prepare 256 vehicle swept CCD queries
    const qCount = 256;
    const fromX = new Float32Array(qCount);
    const fromZ = new Float32Array(qCount);
    const toX = new Float32Array(qCount);
    const toZ = new Float32Array(qCount);
    const qHw = new Float32Array(qCount).fill(1.0);
    const qHd = new Float32Array(qCount).fill(2.1);
    const qYaw = new Float32Array(qCount);
    const qMinY = new Float32Array(qCount).fill(0);
    const qMaxY = new Float32Array(qCount).fill(2.0);
    const qMask = new Uint32Array(qCount).fill(COLLISION_LAYER_ALL);

    for (let i = 0; i < qCount; i++) {
      fromX[i] = (rng() - 0.5) * 760;
      fromZ[i] = (rng() - 0.5) * 760;
      const ang = rng() * Math.PI * 2;
      const dist = 6.0 + rng() * 14.0;
      toX[i] = fromX[i] + Math.sin(ang) * dist;
      toZ[i] = fromZ[i] + Math.cos(ang) * dist;
      qYaw[i] = ang;
    }

    const batchInput = {
      count: qCount,
      fromX,
      fromZ,
      toX,
      toZ,
      halfW: qHw,
      halfD: qHd,
      yaw: qYaw,
      minY: qMinY,
      maxY: qMaxY,
      layerMask: qMask,
    };

    const resW = wasmCol.batchSweepObb(batchInput, 0.45);
    const resT = tsCol.batchSweepObb(batchInput, 0.45);
    expect(resW.clearCount).toBe(resT.clearCount);
    for (let i = 0; i < qCount; i++) {
      expect(resW.clear[i]).toBe(resT.clear[i]);
      expect(resW.hitUserId[i]).toBe(resT.hitUserId[i]);
      expect(Math.abs(resW.toi[i] - resT.toi[i])).toBeLessThan(2e-3);
      expect(Math.abs(resW.safeX[i] - resT.safeX[i])).toBeLessThan(2e-2);
      expect(Math.abs(resW.safeZ[i] - resT.safeZ[i])).toBeLessThan(2e-2);
    }

    // Batch pedestrian circle overlap parity
    const circW = wasmCol.batchTestCircles(qCount, fromX, fromZ, new Float32Array(qCount).fill(0.5), qMinY, qMaxY, qMask);
    const circT = tsCol.batchTestCircles(qCount, fromX, fromZ, new Float32Array(qCount).fill(0.5), qMinY, qMaxY, qMask);
    expect(circW.collidedCount).toBe(circT.collidedCount);
    for (let i = 0; i < qCount; i++) {
      expect(circW.clear[i]).toBe(circT.clear[i]);
      expect(circW.hitUserId[i]).toBe(circT.hitUserId[i]);
    }

    // Benchmark 20 iterations of 256 swept CCD queries
    const t0W = performance.now();
    for (let it = 0; it < 20; it++) wasmCol.batchSweepObb(batchInput, 0.45);
    const wasmMs = performance.now() - t0W;

    const t0T = performance.now();
    for (let it = 0; it < 20; it++) tsCol.batchSweepObb(batchInput, 0.45);
    const tsMs = performance.now() - t0T;

    expect(wasmMs).toBeLessThan(250);
    expect(tsMs).toBeLessThan(500);
    console.log(`[v14.0 Bench] CollisionKernel (1024 bodies x 256 sweeps x 20): WASM=${wasmMs.toFixed(2)}ms, TS=${tsMs.toFixed(2)}ms`);
  });

  it('3. VisibilityCullerKernel achieves 100% WASM SIMD128 vs TS parity on PerspectiveCamera frustum, AABB/Sphere/Mixed culling, LOD hysteresis & benchmarks 16,384 objects', () => {
    const cam = new THREE.PerspectiveCamera(60, 16 / 9, 0.5, 600);
    cam.position.set(12, 18, 45);
    cam.lookAt(12, 4, -80);
    cam.updateMatrixWorld(true);
    const vp = new THREE.Matrix4().multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse);

    const wasmVis = WasmCoreBridge.createVisibilityCuller(WasmCoreBridge.createInstanceSync(), false);
    const tsVis = WasmCoreBridge.createVisibilityCuller(null, true);
    expect(wasmVis.isUsingWasm()).toBe(true);
    expect(tsVis.isUsingWasm()).toBe(false);

    wasmVis.setViewProjMatrix(vp.elements);
    tsVis.setViewProjMatrix(vp.elements);

    const rng = makeSeededRng(14002);
    const count = 4096;
    const cx = new Float32Array(count);
    const cy = new Float32Array(count);
    const cz = new Float32Array(count);
    const rad = new Float32Array(count);
    const hx = new Float32Array(count);
    const hy = new Float32Array(count);
    const hz = new Float32Array(count);
    const flags = new Uint8Array(count);

    for (let i = 0; i < count; i++) {
      cx[i] = (rng() - 0.5) * 900;
      cy[i] = rng() * 35;
      cz[i] = (rng() - 0.5) * 900;
      rad[i] = 1.5 + rng() * 9.0;
      hx[i] = 1.5 + rng() * 8.0;
      hy[i] = 2.0 + rng() * 14.0;
      hz[i] = 1.5 + rng() * 8.0;
      let f = VIS_FLAG_ACTIVE;
      if (i % 37 === 0) f = 0; // inactive
      else if (i % 97 === 0) f |= VIS_FLAG_ALWAYS_VISIBLE;
      else if (i % 2 === 0) f |= VIS_FLAG_USE_AABB;
      flags[i] = f;
    }

    const opts = {
      camX: cam.position.x,
      camY: cam.position.y,
      camZ: cam.position.z,
      lod0Dist: 65,
      lod1Dist: 210,
      maxDist: 520,
      nearBypassDist: 14,
      hysteresisM: 0,
    };

    // A) Sphere culling parity
    wasmVis.setSpheres(count, cx, cy, cz, rad, flags);
    tsVis.setSpheres(count, cx, cy, cz, rad, flags);
    const sphW = wasmVis.cullSpheres(count, opts);
    const sphT = tsVis.cullSpheres(count, opts);

    expect(sphW.visibleCount).toBe(sphT.visibleCount);
    expect(sphW.frustumCulledCount).toBe(sphT.frustumCulledCount);
    expect(sphW.distanceCulledCount).toBe(sphT.distanceCulledCount);
    expect(sphW.lod0Count).toBe(sphT.lod0Count);
    expect(sphW.lod1Count).toBe(sphT.lod1Count);
    expect(sphW.lod2Count).toBe(sphT.lod2Count);
    expect(sphW.visibleCount).toBeGreaterThan(200);
    expect(sphW.frustumCulledCount).toBeGreaterThan(500);
    expect(Array.from(sphW.visibleIndices)).toEqual(Array.from(sphT.visibleIndices));
    expect(Array.from(sphW.lod0Indices)).toEqual(Array.from(sphT.lod0Indices));
    expect(Array.from(sphW.lod1Indices)).toEqual(Array.from(sphT.lod1Indices));
    expect(Array.from(sphW.lod2Indices)).toEqual(Array.from(sphT.lod2Indices));

    // B) AABB culling parity
    wasmVis.setAabbs(count, cx, cy, cz, hx, hy, hz, flags);
    tsVis.setAabbs(count, cx, cy, cz, hx, hy, hz, flags);
    const boxW = wasmVis.cullAabbs(count, opts);
    const boxT = tsVis.cullAabbs(count, opts);
    expect(boxW.visibleCount).toBe(boxT.visibleCount);
    expect(Array.from(boxW.visibleIndices)).toEqual(Array.from(boxT.visibleIndices));

    // C) Mixed + Hysteresis frame-2 parity
    const mixW1 = wasmVis.cullMixed(count, { ...opts, hysteresisM: 6.0 });
    const mixT1 = tsVis.cullMixed(count, { ...opts, hysteresisM: 6.0 });
    expect(mixW1.visibleCount).toBe(mixT1.visibleCount);
    const mixW2 = wasmVis.cullMixed(count, { ...opts, camZ: cam.position.z + 3.0, hysteresisM: 6.0 });
    const mixT2 = tsVis.cullMixed(count, { ...opts, camZ: cam.position.z + 3.0, hysteresisM: 6.0 });
    expect(Array.from(mixW2.lodTier)).toEqual(Array.from(mixT2.lodTier));
    expect(mixW2.lodTier[0] === VIS_LOD_NEAR || mixW2.lodTier[0] === VIS_LOD_MID || mixW2.lodTier[0] === VIS_LOD_FAR || mixW2.lodTier[0] === VIS_LOD_CULLED).toBe(true);

    // D) Benchmark 16,384 spheres x 50 frames (WASM SIMD128 vs TS)
    const benchN = 16384;
    const bx = new Float32Array(benchN);
    const by = new Float32Array(benchN);
    const bz = new Float32Array(benchN);
    const br = new Float32Array(benchN).fill(4.0);
    for (let i = 0; i < benchN; i++) {
      bx[i] = (rng() - 0.5) * 1600;
      by[i] = rng() * 25;
      bz[i] = (rng() - 0.5) * 1600;
    }
    wasmVis.setSpheres(benchN, bx, by, bz, br);
    tsVis.setSpheres(benchN, bx, by, bz, br);

    const t0W = performance.now();
    for (let f = 0; f < 50; f++) wasmVis.cullSpheres(benchN, opts);
    const wasmMs = performance.now() - t0W;

    const t0T = performance.now();
    for (let f = 0; f < 50; f++) tsVis.cullSpheres(benchN, opts);
    const tsMs = performance.now() - t0T;

    expect(wasmMs).toBeLessThan(200);
    console.log(`[v14.0 Bench] VisibilityCullerKernel (16384 spheres x 50 frames): WASM=${wasmMs.toFixed(2)}ms, TS=${tsMs.toFixed(2)}ms`);
  });

  it('4. ClimateGridKernel achieves 100% WASM SIMD128 vs TS parity across 400m-2000m Flood Runoff & Thermal Microclimate grids + benchmarks', () => {
    const wasmCli = WasmCoreBridge.createClimateGrid(WasmCoreBridge.createInstanceSync(), false);
    const tsCli = WasmCoreBridge.createClimateGrid(null, true);
    expect(wasmCli.isUsingWasm()).toBe(true);
    expect(tsCli.isUsingWasm()).toBe(false);

    // Adaptive resolution check across 400m -> 1000m -> 2000m
    wasmCli.configure(400, 0);
    tsCli.configure(400, 0);
    expect(wasmCli.getGridDim()).toBe(64);
    expect(tsCli.getGridDim()).toBe(64);

    wasmCli.configure(1000, 0);
    tsCli.configure(1000, 0);
    expect(wasmCli.getGridDim()).toBe(96);
    expect(tsCli.getGridDim()).toBe(96);

    wasmCli.configure(2000, 0);
    tsCli.configure(2000, 0);
    expect(wasmCli.getGridDim()).toBe(128);
    expect(tsCli.getGridDim()).toBe(128);

    // Build identical 128x128 valley topography on a 2000m mega-map
    const dim = 128;
    const gW = wasmCli.getGroundView();
    const gT = tsCli.getGroundView();
    for (let r = 0; r < dim; r++) {
      const wz = -1000 + (r / (dim - 1)) * 2000;
      for (let c = 0; c < dim; c++) {
        const wx = -1000 + (c / (dim - 1)) * 2000;
        const dist = Math.hypot(wx, wz);
        const y = dist < 240 ? 0.1 : 3.2;
        gW[r * dim + c] = y;
        gT[r * dim + c] = y;
      }
    }

    wasmCli.resetFloodHydrology();
    tsCli.resetFloodHydrology();
    wasmCli.applyLotKdh(-60, 0, 80, 80, 0.05);
    tsCli.applyLotKdh(-60, 0, 80, 80, 0.05);
    wasmCli.applyLotKdh(360, 0, 80, 80, 0.45);
    tsCli.applyLotKdh(360, 0, 80, 80, 0.45);
    wasmCli.addDrainageCorridor(-200, 50, 200, 50, 90, 0.032);
    tsCli.addDrainageCorridor(-200, 50, 200, 50, 90, 0.032);
    wasmCli.seedFloodPuddle(0, -40, 120, 0.25);
    tsCli.seedFloodPuddle(0, -40, 120, 0.25);

    const t0FloodW = performance.now();
    for (let s = 0; s < 30; s++) wasmCli.stepFlood(0.1, 130, 1.15);
    const floodWasmMs = performance.now() - t0FloodW;

    const t0FloodT = performance.now();
    for (let s = 0; s < 30; s++) tsCli.stepFlood(0.1, 130, 1.15);
    const floodTsMs = performance.now() - t0FloodT;

    const mW = wasmCli.getFloodMetrics();
    const mT = tsCli.getFloodMetrics();
    expect(mW.maxFloodDepthM).toBeGreaterThan(0.05);
    expect(Math.abs(mW.maxFloodDepthM - mT.maxFloodDepthM)).toBeLessThan(2e-3);
    expect(Math.abs(mW.totalVolumeM3 - mT.totalVolumeM3)).toBeLessThan(Math.max(5, mT.totalVolumeM3 * 0.005));
    expect(Math.abs(mW.floodedCellCount - mT.floodedCellCount)).toBeLessThanOrEqual(2);
    expect(Math.abs(mW.peakRunoffSpeedMs - mT.peakRunoffSpeedMs)).toBeLessThan(5e-3);
    expect(Math.abs(wasmCli.sampleFloodDepthAt(-60, 0) - tsCli.sampleFloodDepthAt(-60, 0))).toBeLessThan(2e-3);

    // 64x64 GPU RGBA packing parity (bilinearly resampled from 128x128)
    const rgbaW = new Float32Array(64 * 64 * 4);
    const rgbaT = new Float32Array(64 * 64 * 4);
    wasmCli.packFloodRgba64(rgbaW);
    tsCli.packFloodRgba64(rgbaT);
    for (let i = 0; i < rgbaW.length; i += 17) {
      expect(Math.abs(rgbaW[i] - rgbaT[i])).toBeLessThan(5e-3);
    }

    // Thermal Microclimate 128x128 cellular solve + wind advection + flood coupling + exact lot queries
    wasmCli.resetThermalEntities();
    tsCli.resetThermalEntities();
    const rng = makeSeededRng(14003);
    for (let i = 0; i < 120; i++) {
      const x = (rng() - 0.5) * 1600;
      const z = (rng() - 0.5) * 1600;
      const fl = 1 + Math.floor(rng() * 8);
      wasmCli.addThermalBuilding(x, z, fl);
      tsCli.addThermalBuilding(x, z, fl);
    }
    for (let i = 0; i < 200; i++) {
      const x = (rng() - 0.5) * 1600;
      const z = (rng() - 0.5) * 1600;
      wasmCli.addThermalTree(x, z);
      tsCli.addThermalTree(x, z);
    }
    for (let i = 0; i < 60; i++) {
      const x = -600 + i * 20;
      const z = Math.sin(i * 0.2) * 140;
      wasmCli.addThermalRiverPoint(x, z);
      tsCli.addThermalRiverPoint(x, z);
    }

    const thermalParams = {
      baselineTempC: 28.0,
      tempIncreasePerFloor: 0.35,
      coolingPerTree: 1.5,
      coolingPerRiver: 1.8,
      buildingInfluenceRadius: 45.0,
      treeInfluenceRadius: 30.0,
      riverInfluenceRadius: 55.0,
      windX: 2.5,
      windZ: -1.0,
      diffusionSteps: 3,
      coupleFloodCooling: true,
    };

    const t0ThW = performance.now();
    const thW = wasmCli.solveThermalGrid(thermalParams);
    const thWasmMs = performance.now() - t0ThW;

    const t0ThT = performance.now();
    const thT = tsCli.solveThermalGrid(thermalParams);
    const thTsMs = performance.now() - t0ThT;

    expect(Math.abs(thW.meanTempC - thT.meanTempC)).toBeLessThan(2e-3);
    expect(Math.abs(thW.minTempC - thT.minTempC)).toBeLessThan(2e-3);
    expect(Math.abs(thW.maxTempC - thT.maxTempC)).toBeLessThan(2e-3);
    expect(thW.hotspotCellCount).toBe(thT.hotspotCellCount);
    expect(thW.coolCellCount).toBe(thT.coolCellCount);

    // Exact analytical point queries parity
    const qx = new Float32Array(64);
    const qz = new Float32Array(64);
    for (let i = 0; i < 64; i++) {
      qx[i] = (rng() - 0.5) * 1400;
      qz[i] = (rng() - 0.5) * 1400;
    }
    const eqW = wasmCli.evaluateThermalQueries(qx, qz, thermalParams);
    const eqT = tsCli.evaluateThermalQueries(qx, qz, thermalParams);
    expect(eqW.count).toBe(64);
    expect(eqT.count).toBe(64);
    for (let i = 0; i < 64; i++) {
      expect(Math.abs(eqW.tempC[i] - eqT.tempC[i])).toBeLessThan(2e-3);
      expect(eqW.grassHex[i]).toBe(eqT.grassHex[i]);
    }

    expect(floodWasmMs).toBeLessThan(350);
    expect(thWasmMs).toBeLessThan(200);
    console.log(
      `[v14.0 Bench] ClimateGridKernel 128x128 (2000m): Flood30 WASM=${floodWasmMs.toFixed(2)}ms vs TS=${floodTsMs.toFixed(2)}ms | Thermal WASM=${thWasmMs.toFixed(2)}ms vs TS=${thTsMs.toFixed(2)}ms`
    );
  });

  it('5. FloodSimulationSystem & ThermalComfortEngine wire ClimateGridKernel cleanly with full WASM/TS parity on 1600m maps', () => {
    const scene = new THREE.Scene();
    const terrain = new Terrain(scene, 1600, 32);
    const pos = terrain.mesh.geometry.attributes.position as THREE.BufferAttribute;
    for (let i = 0; i < pos.count; i++) {
      const d = Math.hypot(pos.getX(i), pos.getZ(i));
      const y = d < 180 ? 0.1 : 2.8;
      pos.setY(i, y);
      terrain.unifiedHeightmap[i] = y;
    }
    pos.needsUpdate = true;

    const floodWasm = new FloodSimulationSystem(scene, WasmCoreBridge.createInstanceSync());
    const floodTs = new FloodSimulationSystem(scene, null);

    floodWasm.syncEnvironment(terrain, null, null, null, null, null);
    floodTs.syncEnvironment(terrain, null, null, null, null, null);
    expect(floodWasm.getTelemetry().gridDim).toBe(128);
    expect(floodTs.getTelemetry().gridDim).toBe(128);

    floodWasm.seedFloodPuddle(0, 0, 90, 0.28);
    floodTs.seedFloodPuddle(0, 0, 90, 0.28);
    for (let s = 0; s < 15; s++) {
      floodWasm.update(0.1, 'rain', 1.0, 120);
      floodTs.update(0.1, 'rain', 1.0, 120);
    }

    const telW = floodWasm.getTelemetry();
    const telT = floodTs.getTelemetry();
    expect(telW.isActive).toBe(true);
    expect(telT.isActive).toBe(true);
    expect(Math.abs(telW.maxFloodDepthM - telT.maxFloodDepthM)).toBeLessThan(0.01);
    expect(Math.abs(telW.totalVolumeM3 - telT.totalVolumeM3)).toBeLessThan(Math.max(100, telT.totalVolumeM3 * 0.02));
    expect(floodWasm.overlayMesh.visible).toBe(true);
    expect(floodTs.overlayMesh.visible).toBe(true);

    // ThermalComfortEngine with ClimateGridKernel on 1600m map
    const bm = new BuildingManager(scene);
    const lm = new LandscapeManager(scene);
    const rm = new RiverManager(scene);
    const lots = new LotManager(scene, bm);

    bm.addBuilding({
      id: 'v140_tower',
      presetKey: 'office_4fl',
      name: 'Menara Termal',
      category: 'commercial',
      position: new THREE.Vector3(10, 0, 10),
      rotationY: 0,
      width: 10,
      length: 10,
      floorCount: 6,
      floorHeight: 3.5,
      roofType: 'flat',
      roofOverhang: 0.6,
      wallMaterial: 'concrete',
      wallColor: '#e2e8f0',
      roofMaterial: 'concrete',
    });
    lm.addItem({ id: 'v140_tree', type: 'shade_tree', position: new THREE.Vector3(-80, 0, -80), radius: 4 });
    const lotHot = lots.createLot(new THREE.Vector3(10, 0, 10), 18, 20, 'commercial');
    const lotCool = lots.createLot(new THREE.Vector3(-80, 0, -80), 18, 20, 'residential');

    const thermal = new ThermalComfortEngine(bm, lm, rm, lots);
    thermal.attachWasmCore(WasmCoreBridge.createInstanceSync());
    thermal.setWorldSize(1600);
    thermal.recalculate();

    const gridTel = thermal.getMicroclimateGridTelemetry();
    expect(gridTel.gridDim).toBe(128);
    expect(gridTel.worldSize).toBe(1600);
    expect(gridTel.maxTempC).toBeGreaterThan(29.0);
    expect(gridTel.minTempC).toBeLessThan(27.5);
    expect(lotHot.userData?.microclimateTempC).toBe(30.1);
    expect(lotHot.userData?.grassColorHexInt).toBe(0xd97706);
    expect(lotCool.userData?.microclimateTempC).toBe(26.5);
    expect(lotCool.userData?.grassColorHexInt).toBe(0x22c55e);

    floodWasm.dispose();
    floodTs.dispose();
    bm.dispose();
    lm.dispose();
    terrain.dispose();
  });
});
