import { describe, it, expect, beforeAll } from 'vitest';
import * as THREE from 'three';
import { performance } from 'node:perf_hooks';
import { WasmCoreBridge } from '../src/wasm/WasmCoreBridge';
import { Terrain, TerrainSculptMode, GeographicPresetMode } from '../src/world/Terrain';
import { FirstPersonController } from '../src/core/engine/FirstPersonController';
import { BuildingManager } from '../src/buildings/BuildingManager';
import { LandscapeManager } from '../src/world/LandscapeManager';
import { ThermalVentilationAnalyzer } from '../src/analysis/ThermalVentilationAnalyzer';
import { SolarAnalyzer } from '../src/analysis/SolarAnalyzer';

function createMockDom() {
  return {
    requestPointerLock: () => {},
    addEventListener: () => {},
    removeEventListener: () => {},
    getBoundingClientRect: () => ({ left: 0, top: 0, width: 800, height: 600 }),
  } as any;
}

describe('Arscity Stage 1 Quick Wins: C++20/WASM Wiring, Parity & Benchmarks', () => {
  beforeAll(async () => {
    const ok = await WasmCoreBridge.init();
    expect(ok).toBe(true);
  });

  it('1. Terrain.modifyElevation matches TS vs C++20/WASM across all 9 sculpt brush modes with 0 NaN', () => {
    const modes: Array<{ mode: TerrainSculptMode; x: number; z: number; deltaY: number; target?: number }> = [
      { mode: 'raise', x: -60, z: -40, deltaY: 2.2 },
      { mode: 'lower', x: 60, z: 40, deltaY: 1.5 },
      { mode: 'flatten', x: -50, z: 50, deltaY: 1.0, target: 3.5 },
      { mode: 'mountain_ridge', x: 0, z: -70, deltaY: 1.8 },
      { mode: 'lake_basin', x: 75, z: -55, deltaY: 1.5 },
      { mode: 'beach_coast', x: -85, z: 0, deltaY: 1.4 },
      { mode: 'island_raise', x: 10, z: 85, deltaY: 1.6 },
      { mode: 'river', x: -15, z: 25, deltaY: 1.3 },
      { mode: 'smooth', x: 0, z: -65, deltaY: 1.2 },
    ];

    const sceneTS = new THREE.Scene();
    const sceneWasm = new THREE.Scene();
    const tTS = new Terrain(sceneTS, 400, 128);
    const tWasm = new Terrain(sceneWasm, 400, 128);
    const core = WasmCoreBridge.createInstanceSync()!;
    expect(core).not.toBeNull();
    tWasm.attachWasmCore(core);

    const t0TS = performance.now();
    for (const m of modes) {
      tTS.modifyElevation(m.x, m.z, 32, m.deltaY, m.mode, m.target);
    }
    const tsMs = performance.now() - t0TS;

    const t0Wasm = performance.now();
    for (const m of modes) {
      tWasm.modifyElevation(m.x, m.z, 32, m.deltaY, m.mode, m.target);
    }
    const wasmMs = performance.now() - t0Wasm;

    console.log(`[BENCH Terrain Sculpt 9 Brushes 128x128] TS=${tsMs.toFixed(2)}ms | C++/WASM=${wasmMs.toFixed(2)}ms`);

    const pTS = tTS.mesh.geometry.attributes.position as THREE.BufferAttribute;
    const pWasm = tWasm.mesh.geometry.attributes.position as THREE.BufferAttribute;
    const nWasm = tWasm.mesh.geometry.attributes.normal as THREE.BufferAttribute;
    expect(pWasm.count).toBe(pTS.count);

    let sqErr = 0;
    for (let i = 0; i < pTS.count; i++) {
      const yA = pTS.getY(i);
      const yB = pWasm.getY(i);
      expect(Number.isFinite(yB)).toBe(true);
      expect(Number.isFinite(nWasm.getY(i))).toBe(true);
      const d = yA - yB;
      sqErr += d * d;
    }
    const rmsHeight = Math.sqrt(sqErr / pTS.count);
    expect(rmsHeight).toBeLessThan(0.02);

    tTS.dispose();
    tWasm.dispose();
  });

  it('2. Terrain.expandMapBounds (400m -> 800m) matches TS vs C++20/WASM across presets and preserves (0, 0)', () => {
    const presets: GeographicPresetMode[] = ['mainland', 'island', 'mountain_valley'];

    for (const preset of presets) {
      const sTS = new THREE.Scene();
      const sWasm = new THREE.Scene();
      const tTS = new Terrain(sTS, 400, 128);
      const tWasm = new Terrain(sWasm, 400, 128);

      tTS.activeGeographicPreset = preset;
      tWasm.activeGeographicPreset = preset;

      // Carve a known marker plateau around (0, 0)
      tTS.modifyElevation(0, 0, 24, 2.0, 'flatten', 4.25);
      tWasm.modifyElevation(0, 0, 24, 2.0, 'flatten', 4.25);
      const centerBefore = tTS.getHeightAt(0, 0);

      const core = WasmCoreBridge.createInstanceSync()!;
      tWasm.attachWasmCore(core);

      const t0TS = performance.now();
      const rTS = tTS.expandMapBounds(800);
      const tsMs = performance.now() - t0TS;

      const t0Wasm = performance.now();
      const rWasm = tWasm.expandMapBounds(800);
      const wasmMs = performance.now() - t0Wasm;

      console.log(`[BENCH Terrain Expand 400->800 (${preset})] TS=${tsMs.toFixed(2)}ms | C++/WASM=${wasmMs.toFixed(2)}ms`);

      expect(rWasm.newSize).toBe(rTS.newSize);
      expect(tWasm.getHeightAt(0, 0)).toBeCloseTo(centerBefore, 3);

      const pTS = tTS.mesh.geometry.attributes.position as THREE.BufferAttribute;
      const pWasm = tWasm.mesh.geometry.attributes.position as THREE.BufferAttribute;
      const nTS = tTS.mesh.geometry.attributes.normal as THREE.BufferAttribute;
      const nWasm = tWasm.mesh.geometry.attributes.normal as THREE.BufferAttribute;
      expect(pWasm.count).toBe(pTS.count);

      let sqErrY = 0;
      let dotSum = 0;
      for (let i = 0; i < pTS.count; i++) {
        const d = pTS.getY(i) - pWasm.getY(i);
        expect(Number.isFinite(pWasm.getY(i))).toBe(true);
        sqErrY += d * d;
        dotSum +=
          nTS.getX(i) * nWasm.getX(i) +
          nTS.getY(i) * nWasm.getY(i) +
          nTS.getZ(i) * nWasm.getZ(i);
      }
      expect(Math.sqrt(sqErrY / pTS.count)).toBeLessThan(0.01);
      expect(dotSum / pTS.count).toBeGreaterThan(0.99);

      tTS.dispose();
      tWasm.dispose();
    }
  });

  it('3. FirstPersonController.testFurnitureCollision2D matches TS vs C++20/WASM PhysicsLodKernel across 200 probes & benchmarks speedup', () => {
    const scene = new THREE.Scene();
    const bldMgr = new BuildingManager(scene);
    const bld = bldMgr.addBuilding(
      {
        id: 'fp_wasm_bld',
        presetKey: 'cafe_roastery',
        name: 'Test Cafe',
        category: 'commercial',
        position: new THREE.Vector3(12, 0, -8),
        rotationY: 0.42,
        width: 16,
        length: 16,
        floorCount: 2,
        floorHeight: 3.2,
        wallMaterial: 'plaster',
        wallColor: '#F2EFE9',
        roofMaterial: 'clay_tile',
        roofType: 'gable',
        roofOverhang: 1.2,
      },
      { skipAnimation: true }
    );

    // Populate dense furniture across floor 1 & floor 2, plus a low table & grabbed item
    const placed: any[] = [];
    for (let i = 0; i < 48; i++) {
      placed.push({
        id: `fur_${i}`,
        type: i % 4 === 0 ? 'sofa_l' : i % 4 === 1 ? 'dining_table' : i % 4 === 2 ? 'coffee_table' : 'bookshelf',
        position: [-5.5 + (i % 8) * 1.5, i >= 40 ? 3.55 : 0.35, -5.5 + Math.floor(i / 8) * 1.8],
        rotationY: (i % 6) * 0.5,
        floorIndex: i >= 40 ? 2 : 1,
        isGroupLocalY: true,
      });
    }
    bld.userData = { ...bld.userData, placedFurniture: placed };

    const cam = new THREE.PerspectiveCamera();
    const fpTS = new FirstPersonController(cam, createMockDom(), bldMgr);
    const fpWasm = new FirstPersonController(cam, createMockDom(), bldMgr);
    fpTS.insideBuildingId = bld.id;
    fpWasm.insideBuildingId = bld.id;
    fpTS.currentFloor = 1;
    fpWasm.currentFloor = 1;

    fpTS.attachWasmCore(null);
    const core = WasmCoreBridge.createInstanceSync()!;
    fpWasm.attachWasmCore(core);
    expect(fpTS.isUsingWasm()).toBe(false);
    expect(fpWasm.isUsingWasm()).toBe(true);

    // Generate 200 diverse local & world probes: normal moves, jumping clearance, grabbed bypass, floor 2 isolation
    const probes: Array<{
      x: number;
      y: number;
      z: number;
      dx: number;
      dz: number;
      floor: number;
      grabbed?: any;
    }> = [];
    for (let p = 0; p < 200; p++) {
      const lx = -6.0 + ((p * 7) % 13) * 1.0;
      const lz = -6.0 + ((p * 11) % 13) * 1.0;
      const cosR = Math.cos(bld.rotationY);
      const sinR = Math.sin(bld.rotationY);
      const wx = bld.position.x + lx * cosR + lz * sinR;
      const wz = bld.position.z - lx * sinR + lz * cosR;
      const floor = p % 15 === 0 ? 2 : 1;
      const jumpY = p % 9 === 0 ? 0.95 : 0.0;
      probes.push({
        x: wx,
        y: bld.position.y + 0.35 + jumpY + fpTS.eyeHeight,
        z: wz,
        dx: ((p % 5) - 2) * 0.14,
        dz: (((p + 2) % 5) - 2) * 0.14,
        floor,
        grabbed: p % 20 === 0 ? { buildingId: bld.id, data: placed[0] } : null,
      });
    }

    // 100% decision parity between TS and WASM
    let blockedCount = 0;
    for (const pr of probes) {
      fpTS.position.set(pr.x, pr.y, pr.z);
      fpWasm.position.set(pr.x, pr.y, pr.z);
      fpTS.currentFloor = pr.floor;
      fpWasm.currentFloor = pr.floor;
      fpTS.grabbedFurniture = pr.grabbed;
      fpWasm.grabbedFurniture = pr.grabbed;

      const resTS = fpTS.testFurnitureCollision2D(pr.dx, pr.dz, 0.2);
      const resWasm = fpWasm.testFurnitureCollision2D(pr.dx, pr.dz, 0.2);
      expect(resWasm).toBe(resTS);
      if (!resWasm) blockedCount++;
    }
    expect(blockedCount).toBeGreaterThan(10);

    // Benchmark 40x loop (8,000 collision checks)
    fpTS.currentFloor = 1;
    fpWasm.currentFloor = 1;
    fpTS.grabbedFurniture = null;
    fpWasm.grabbedFurniture = null;
    const t0TS = performance.now();
    for (let r = 0; r < 40; r++) {
      for (const pr of probes) {
        fpTS.position.set(pr.x, pr.y, pr.z);
        fpTS.testFurnitureCollision2D(pr.dx, pr.dz, 0.2);
      }
    }
    const tsMs = performance.now() - t0TS;

    const t0Wasm = performance.now();
    for (let r = 0; r < 40; r++) {
      for (const pr of probes) {
        fpWasm.position.set(pr.x, pr.y, pr.z);
        fpWasm.testFurnitureCollision2D(pr.dx, pr.dz, 0.2);
      }
    }
    const wasmMs = performance.now() - t0Wasm;
    console.log(`[BENCH FP Furniture SpatialHash 8000x] TS=${tsMs.toFixed(2)}ms | C++/WASM=${wasmMs.toFixed(2)}ms`);

    bldMgr.dispose();
  });

  it('4. ThermalVentilationAnalyzer & SolarAnalyzer WASM batch wiring matches TS summary & heatmap counts identically', async () => {
    const scene = new THREE.Scene();
    const bldMgr = new BuildingManager(scene);
    const landMgr = new LandscapeManager(scene);

    for (let i = 0; i < 60; i++) {
      bldMgr.addBuilding(
        {
          id: `th_sol_${i}`,
          presetKey: i % 3 === 0 ? 'joglo' : i % 3 === 1 ? 'cafe_roastery' : 'rumah_joglo_jawa',
          name: `Unit ${i}`,
          category: i % 3 === 1 ? 'commercial' : 'residential',
          position: new THREE.Vector3(-90 + (i % 10) * 20, 0, -60 + Math.floor(i / 10) * 24),
          rotationY: (i % 4) * 0.4,
          width: 9,
          length: 11,
          floorCount: (i % 3) + 1,
          floorHeight: 3.2,
          wallMaterial: 'plaster',
          wallColor: '#F2EFE9',
          roofMaterial: 'clay_tile',
          roofType: 'gable',
          roofOverhang: 1.25,
        },
        { skipAnimation: true }
      );
    }
    for (let t = 0; t < 50; t++) {
      landMgr.addItem(
        {
          id: `th_tree_${t}`,
          type: t % 2 === 0 ? 'tree_banyan_kurung' : 'tree_rain',
          position: new THREE.Vector3(-85 + (t % 10) * 19, 0, -55 + Math.floor(t / 10) * 24),
          rotationY: 0,
          radius: 4.0,
        },
        { skipAnimation: true }
      );
    }

    const thermal = new ThermalVentilationAnalyzer(bldMgr, landMgr, scene);
    const solar = new SolarAnalyzer(bldMgr, scene);

    // 1. Measure TS fallback path
    expect(WasmCoreBridge.isReady()).toBe(true);
    let tsSummary: ReturnType<ThermalVentilationAnalyzer['getCityThermalVentilationSummary']>;
    let tsThMs = 0;
    let tsSolMs = 0;
    try {
      WasmCoreBridge.resetForTests();
      const t0 = performance.now();
      tsSummary = thermal.getCityThermalVentilationSummary();
      tsThMs = performance.now() - t0;

      const s0 = performance.now();
      solar.setHeatmapVisible(true, 14.0, 172);
      solar.processAmortizedStep(100);
      tsSolMs = performance.now() - s0;
    } finally {
      const ok = await WasmCoreBridge.init();
      expect(ok).toBe(true);
    }
    const tsHeatmapChildren = (solar as any).heatmapOverlayGroup.children.length;
    solar.setHeatmapVisible(false);

    // 2. Measure C++20/WASM wired path
    const t1 = performance.now();
    const wasmSummary = thermal.getCityThermalVentilationSummary();
    const wasmThMs = performance.now() - t1;

    const s1 = performance.now();
    solar.setHeatmapVisible(true, 14.0, 172);
    solar.processAmortizedStep(100);
    const wasmSolMs = performance.now() - s1;
    const wasmHeatmapChildren = (solar as any).heatmapOverlayGroup.children.length;

    console.log(
      `[BENCH City Summary + Solar Heatmap (60 blds)] Thermal: TS=${tsThMs.toFixed(2)}ms vs WASM=${wasmThMs.toFixed(2)}ms | Solar: TS=${tsSolMs.toFixed(2)}ms vs WASM=${wasmSolMs.toFixed(2)}ms`
    );

    expect(wasmSummary.totalBuildings).toBe(tsSummary.totalBuildings);
    expect(wasmSummary.crossVentilatedCount).toBe(tsSummary.crossVentilatedCount);
    expect(Math.abs(wasmSummary.averageIndoorTempC - tsSummary.averageIndoorTempC)).toBeLessThanOrEqual(0.2);
    expect(wasmHeatmapChildren).toBe(tsHeatmapChildren);
    expect(wasmHeatmapChildren).toBeGreaterThanOrEqual(60);

    solar.dispose();
    thermal.dispose();
    landMgr.dispose();
    bldMgr.dispose();
  });
});
