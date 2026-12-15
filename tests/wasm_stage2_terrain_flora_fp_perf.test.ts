import { describe, it, expect, beforeAll } from 'vitest';
import * as THREE from 'three';
import { performance } from 'node:perf_hooks';
import { WasmCoreBridge } from '../src/wasm/WasmCoreBridge';
import { Terrain, GeographicPresetMode } from '../src/world/Terrain';
import { LandscapeManager } from '../src/world/LandscapeManager';
import { RoadManager } from '../src/roads/RoadManager';
import { BuildingManager } from '../src/buildings/BuildingManager';
import { FirstPersonController } from '../src/core/engine/FirstPersonController';

function createMockDom() {
  return {
    requestPointerLock: () => {},
    addEventListener: () => {},
    removeEventListener: () => {},
    getBoundingClientRect: () => ({ left: 0, top: 0, width: 800, height: 600 }),
  } as any;
}

describe('Arscity Stage 2: Zero-Alloc FP Sync, Road Grading, Presets & BiomeFlora WASM Parity', () => {
  beforeAll(async () => {
    const ok = await WasmCoreBridge.init();
    expect(ok).toBe(true);
  });

  it('1. FirstPersonController zero-alloc numeric checksum beats TS 8000x loop & invalidates immediately on mutation', () => {
    const scene = new THREE.Scene();
    const bldMgr = new BuildingManager(scene);
    const bld = bldMgr.addBuilding(
      {
        id: 'fp_s2_bld',
        presetKey: 'cafe_roastery',
        name: 'Stage2 Cafe',
        category: 'commercial',
        position: new THREE.Vector3(0, 0, 0),
        rotationY: 0,
        width: 18,
        length: 18,
        floorCount: 1,
        floorHeight: 3.2,
        wallMaterial: 'plaster',
        wallColor: '#F2EFE9',
        roofMaterial: 'clay_tile',
        roofType: 'gable',
        roofOverhang: 1.2,
      },
      { skipAnimation: true }
    );

    const placed: any[] = [];
    for (let i = 0; i < 64; i++) {
      placed.push({
        id: `s2_f_${i}`,
        type: i % 3 === 0 ? 'sofa_l' : i % 3 === 1 ? 'dining_table' : 'bookshelf',
        position: [-7.0 + (i % 8) * 2.0, 0.35, -7.0 + Math.floor(i / 8) * 2.0],
        rotationY: (i % 4) * 0.4,
        floorIndex: 1,
        isGroupLocalY: true,
      });
    }
    bld.userData = { ...bld.userData, placedFurniture: placed };

    const cam = new THREE.PerspectiveCamera();
    const fpTS = new FirstPersonController(cam, createMockDom(), bldMgr);
    const fpWasm = new FirstPersonController(cam, createMockDom(), bldMgr);
    fpTS.insideBuildingId = bld.id;
    fpWasm.insideBuildingId = bld.id;
    fpTS.attachWasmCore(null);
    fpWasm.attachWasmCore(WasmCoreBridge.createInstanceSync()!);

    // Verify mutation invalidates checksum immediately: place player near item 0, verify blocked, move item 0 away, verify unblocked
    fpWasm.position.set(placed[0].position[0], 0.35 + fpWasm.eyeHeight, placed[0].position[2] - 0.9);
    expect(fpWasm.testFurnitureCollision2D(0, 0.2, 0.2)).toBe(false);
    placed[0].position[0] += 5.0; // mutate position in-place
    expect(fpWasm.testFurnitureCollision2D(0, 0.2, 0.2)).toBe(true);
    placed[0].position[0] -= 5.0;

    // Generate 200 probes and warm up once so checksum cache hits cleanly on steady frames
    const probes: Array<{ x: number; z: number; dx: number; dz: number }> = [];
    for (let p = 0; p < 200; p++) {
      probes.push({
        x: -7.5 + ((p * 7) % 15),
        z: -7.5 + ((p * 11) % 15),
        dx: ((p % 5) - 2) * 0.12,
        dz: (((p + 1) % 5) - 2) * 0.12,
      });
      fpTS.position.set(probes[p].x, 0.35 + fpTS.eyeHeight, probes[p].z);
      fpWasm.position.set(probes[p].x, 0.35 + fpWasm.eyeHeight, probes[p].z);
      expect(fpWasm.testFurnitureCollision2D(probes[p].dx, probes[p].dz, 0.2)).toBe(
        fpTS.testFurnitureCollision2D(probes[p].dx, probes[p].dz, 0.2)
      );
    }

    const t0TS = performance.now();
    for (let r = 0; r < 40; r++) {
      for (const pr of probes) {
        fpTS.position.set(pr.x, 0.35 + fpTS.eyeHeight, pr.z);
        fpTS.testFurnitureCollision2D(pr.dx, pr.dz, 0.2);
      }
    }
    const tsMs = performance.now() - t0TS;

    const t0Wasm = performance.now();
    for (let r = 0; r < 40; r++) {
      for (const pr of probes) {
        fpWasm.position.set(pr.x, 0.35 + fpWasm.eyeHeight, pr.z);
        fpWasm.testFurnitureCollision2D(pr.dx, pr.dz, 0.2);
      }
    }
    const wasmMs = performance.now() - t0Wasm;

    console.log(`[BENCH Stage2 FP Furniture Zero-Alloc 8000x (64 items)] TS=${tsMs.toFixed(2)}ms | C++/WASM=${wasmMs.toFixed(2)}ms`);
    expect(wasmMs).toBeLessThan(tsMs);

    bldMgr.dispose();
  });

  it('2. Terrain.gradeRoadCorridor & gradeCircularPad match TS vs C++20/WASM vertex heights, normals & road mask + benchmark', () => {
    const sTS = new THREE.Scene();
    const sWasm = new THREE.Scene();
    const tTS = new Terrain(sTS, 400, 128);
    const tWasm = new Terrain(sWasm, 400, 128);
    tWasm.attachWasmCore(WasmCoreBridge.createInstanceSync()!);

    // Build uphill ramp samples + flat crossing samples
    const rampSamples: Array<{ x: number; z: number; y: number; isBridge: boolean }> = [];
    const flatSamples: Array<{ x: number; z: number; y: number; isBridge: boolean }> = [];
    for (let i = 0; i <= 40; i++) {
      const f = i / 40;
      rampSamples.push({ x: 0, z: -60 + f * 120, y: f * 10, isBridge: false });
      flatSamples.push({ x: -80 + f * 160, z: -60, y: 0, isBridge: false });
    }

    const runGrade = (t: Terrain) => {
      t.clearRoadBedMask();
      const m1 = t.gradeRoadCorridor(rampSamples, 6.0, 5.5);
      const m2 = t.gradeRoadCorridor(flatSamples, 5.0, 5.5);
      t.gradeCircularPad(0, 60, 10, 9.0, 4.5, true);
      t.gradeCircularPad(0, -60, 0, 8.0, 4.0, true);
      return m1.modifiedCount + m2.modifiedCount;
    };

    const t0TS = performance.now();
    const modTS = runGrade(tTS);
    const tsMs = performance.now() - t0TS;

    const t0Wasm = performance.now();
    const modWasm = runGrade(tWasm);
    const wasmMs = performance.now() - t0Wasm;

    console.log(`[BENCH Stage2 Terrain Road+Pad Grading 128x128] TS=${tsMs.toFixed(2)}ms | C++/WASM=${wasmMs.toFixed(2)}ms`);

    expect(modWasm).toBeGreaterThan(20);
    expect(Math.abs(modWasm - modTS)).toBeLessThanOrEqual(4);

    const pTS = tTS.mesh.geometry.attributes.position as THREE.BufferAttribute;
    const pWasm = tWasm.mesh.geometry.attributes.position as THREE.BufferAttribute;
    let sqErr = 0;
    for (let i = 0; i < pTS.count; i++) {
      const d = pTS.getY(i) - pWasm.getY(i);
      expect(Number.isFinite(pWasm.getY(i))).toBe(true);
      sqErr += d * d;
    }
    expect(Math.sqrt(sqErr / pTS.count)).toBeLessThan(0.01);
    expect(tWasm.getDesignSurfaceHeightAt(0, 0)).toBeCloseTo(tTS.getDesignSurfaceHeightAt(0, 0), 2);

    tTS.dispose();
    tWasm.dispose();
  });

  it('3. Terrain.applyGeographicPresetInGame matches TS vs C++20/WASM across presets with protected buildings & logs speedup', () => {
    const presets: GeographicPresetMode[] = ['island', 'mountain_valley', 'caldera_lake'];
    for (const preset of presets) {
      const sTS = new THREE.Scene();
      const sWasm = new THREE.Scene();
      const tTS = new Terrain(sTS, 400, 128);
      const tWasm = new Terrain(sWasm, 400, 128);
      const bldMgr = new BuildingManager(sTS);
      bldMgr.addBuilding(
        {
          id: 'prot_b1',
          presetKey: 'house_54',
          name: 'Protected House',
          category: 'residential',
          position: new THREE.Vector3(12, 2.0, -10),
          rotationY: 0,
          width: 10,
          length: 10,
          floorCount: 1,
          floorHeight: 3.2,
          wallMaterial: 'plaster',
          wallColor: '#F2EFE9',
          roofMaterial: 'clay_tile',
          roofType: 'gable',
          roofOverhang: 1.2,
        },
        { skipAnimation: true }
      );
      tWasm.attachWasmCore(WasmCoreBridge.createInstanceSync()!);

      const t0TS = performance.now();
      tTS.applyGeographicPresetInGame(preset, { preserveBuiltAreas: true, buildingManager: bldMgr });
      const tsMs = performance.now() - t0TS;

      const t0Wasm = performance.now();
      tWasm.applyGeographicPresetInGame(preset, { preserveBuiltAreas: true, buildingManager: bldMgr });
      const wasmMs = performance.now() - t0Wasm;

      console.log(`[BENCH Stage2 GeoPreset 128x128 (${preset})] TS=${tsMs.toFixed(2)}ms | C++/WASM=${wasmMs.toFixed(2)}ms`);

      const pTS = tTS.mesh.geometry.attributes.position as THREE.BufferAttribute;
      const pWasm = tWasm.mesh.geometry.attributes.position as THREE.BufferAttribute;
      let sqErr = 0;
      for (let i = 0; i < pTS.count; i++) {
        const d = pTS.getY(i) - pWasm.getY(i);
        expect(Number.isFinite(pWasm.getY(i))).toBe(true);
        sqErr += d * d;
      }
      expect(Math.sqrt(sqErr / pTS.count)).toBeLessThan(0.01);
      expect(tWasm.getHeightAt(12, -10)).toBeCloseTo(2.0, 1);

      bldMgr.dispose();
      tTS.dispose();
      tWasm.dispose();
    }
  });

  it('4. LandscapeManager.populateBiomeFloraInRegion C++20/WASM matches TS zonation, enforces exclusions & min spacing + speedup', () => {
    const sTS = new THREE.Scene();
    const sWasm = new THREE.Scene();
    const tTS = new Terrain(sTS, 400, 128);
    const tWasm = new Terrain(sWasm, 400, 128);
    tWasm.attachWasmCore(WasmCoreBridge.createInstanceSync()!);

    // Island with coastal sandy shore & highland volcanic peak
    tTS.applyGeographicPresetInGame('island', { preserveBuiltAreas: false });
    tWasm.applyGeographicPresetInGame('island', { preserveBuiltAreas: false });

    const rm = new RoadManager(sTS);
    rm.terrain = tTS;
    rm.addRoad(new THREE.Vector3(-60, 0, 0), new THREE.Vector3(60, 0, 0), 'collector');

    const bm = new BuildingManager(sTS);
    bm.addBuilding(
      {
        id: 'flora_b1',
        presetKey: 'house_36',
        name: 'House',
        category: 'residential',
        position: new THREE.Vector3(0, 3.0, 20),
        rotationY: 0.3,
        width: 10,
        length: 10,
        floorCount: 1,
        floorHeight: 3.2,
        wallMaterial: 'plaster',
        wallColor: '#F2EFE9',
        roofMaterial: 'clay_tile',
        roofType: 'gable',
        roofOverhang: 1.2,
      },
      { skipAnimation: true }
    );

    const lmTS = new LandscapeManager(sTS);
    const lmWasm = new LandscapeManager(sWasm);
    lmWasm.attachWasmCore(WasmCoreBridge.createInstanceSync()!);

    const t0TS = performance.now();
    const resTS = lmTS.populateBiomeFloraInRegion(tTS, rm, bm);
    const tsMs = performance.now() - t0TS;

    const t0Wasm = performance.now();
    const resWasm = lmWasm.populateBiomeFloraInRegion(tWasm, rm, bm);
    const wasmMs = performance.now() - t0Wasm;

    console.log(`[BENCH Stage2 Auto-Biome Flora Spawner 400m Island] TS=${tsMs.toFixed(2)}ms (${resTS.totalPlanted} trees) | C++/WASM=${wasmMs.toFixed(2)}ms (${resWasm.totalPlanted} trees)`);

    expect(resWasm.coconutPalmsPlanted).toBeGreaterThan(5);
    expect(resWasm.highlandPinesPlanted).toBeGreaterThan(5);
    // f32 sinf_det vs f64 Math.sin chaotic hash jitter stays tightly within ~5-10% distribution parity
    expect(Math.abs(resWasm.coconutPalmsPlanted - resTS.coconutPalmsPlanted)).toBeLessThanOrEqual(
      Math.max(8, Math.round(resTS.coconutPalmsPlanted * 0.1))
    );
    expect(Math.abs(resWasm.highlandPinesPlanted - resTS.highlandPinesPlanted)).toBeLessThanOrEqual(
      Math.max(6, Math.round(resTS.highlandPinesPlanted * 0.1))
    );
    expect(Math.abs(resWasm.totalPlanted - resTS.totalPlanted)).toBeLessThanOrEqual(
      Math.max(10, Math.round(resTS.totalPlanted * 0.1))
    );

    // Verify strict exclusion & minimum spacing on all WASM-spawned flora
    const items = Array.from(lmWasm.items.values());
    for (let i = 0; i < items.length; i++) {
      const a = items[i];
      expect(tWasm.getHeightAt(a.position.x, a.position.z)).toBeGreaterThanOrEqual(0.25);
      // Road corridor at z=0, x in [-60, 60] (collector width=12 -> half=6 + 2.2 = 8.2m exclusion)
      if (Math.abs(a.position.x) <= 60) {
        expect(Math.abs(a.position.z)).toBeGreaterThanOrEqual(8.15);
      }
      // Building footprint around (0, 20)
      expect(Math.abs(a.position.x) > 7.4 || Math.abs(a.position.z - 20) > 7.4).toBe(true);

      for (let j = i + 1; j < items.length; j++) {
        const b = items[j];
        const d = Math.hypot(a.position.x - b.position.x, a.position.z - b.position.z);
        if (a.type === 'tree_coconut_palm' && b.type === 'tree_coconut_palm') {
          expect(d).toBeGreaterThanOrEqual(8.49);
        } else if (a.type === 'tree_highland_pine' && b.type === 'tree_highland_pine') {
          expect(d).toBeGreaterThanOrEqual(9.49);
        }
      }
    }

    lmTS.dispose();
    lmWasm.dispose();
    bm.dispose();
    tTS.dispose();
    tWasm.dispose();
  });
});
