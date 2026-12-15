import { describe, it, expect, beforeAll, vi } from 'vitest';
import * as THREE from 'three';
import { performance } from 'node:perf_hooks';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { WasmCoreBridge } from '../src/wasm/WasmCoreBridge';
import { WasmMeshOps } from '../src/wasm/WasmMeshOps';
import { Terrain } from '../src/world/Terrain';
import { CitySerializer, SerializedLakeBasin, SerializedRiverSegment, SerializedRoadEdge } from '../src/io/CitySerializer';
import { BuildingManager } from '../src/buildings/BuildingManager';
import type { BuildingInstance } from '../src/buildings/PrefabTypes';
import { LotManager } from '../src/zones/LotManager';
import type { LotParcel } from '../src/zones/ZoneTypes';

describe('Arscity Stage 4: CitySerializer Legacy Heal, LotManager Batch Spatial/GSB & WasmMeshOps Parity', () => {
  beforeAll(async () => {
    const ok = await WasmCoreBridge.init();
    expect(ok).toBe(true);
  });

  it('1. CitySerializer.healLegacyRecessedRoadbeds matches pure TS vs C++20/WASM 100% and heals dry roadbeds only', () => {
    const buildCorruptedTerrain = (): {
      terrain: Terrain;
      roads: SerializedRoadEdge[];
      rivers: SerializedRiverSegment[];
      lakes: SerializedLakeBasin[];
    } => {
      const scene = new THREE.Scene();
      const terrain = new Terrain(scene, 400, 128);
      const pos = terrain.mesh.geometry.attributes.position as THREE.BufferAttribute;

      const roads: SerializedRoadEdge[] = [];
      for (let r = 0; r < 6; r++) {
        const z = -120 + r * 48;
        roads.push({
          id: `road_${r}`,
          startNodeId: `n_${r}_a`,
          endNodeId: `n_${r}_b`,
          type: r % 2 === 0 ? 'collector' : 'local',
          controlPoints: [
            [-160, 0, z],
            [-55, 0, z],
            [55, 0, z],
            [160, 0, z],
          ],
          length: 320,
        });
      }

      const rivers: SerializedRiverSegment[] = [
        {
          id: 'river_1',
          startNodeId: 'rn_1',
          endNodeId: 'rn_2',
          type: 'urban_river',
          controlPoints: [
            [85, 0, -180],
            [95, 0, 180],
          ],
          length: 360,
        },
      ];
      const lakes: SerializedLakeBasin[] = [{ x: -95, z: -95, radius: 18, waterLevelY: -0.45 }];

      for (let i = 0; i < pos.count; i++) {
        const vx = pos.getX(i);
        const vz = pos.getZ(i);
        let y = 1.6;
        // River trench around x ~ 90
        if (Math.abs(vx - (85 + ((vz + 180) / 360) * 10)) < 11) {
          y = -0.36;
        }
        // Lake basin around (-95, -95)
        if (Math.hypot(vx + 95, vz + 95) < 20) {
          y = -0.36;
        }
        // Legacy -0.36m roadbed trench along all 6 east-west roads
        for (const rd of roads) {
          const rz = rd.controlPoints[0][2];
          if (Math.abs(vz - rz) < 9 && vx > -160 && vx < 160) {
            y = -0.36;
          }
        }
        pos.setY(i, y);
      }
      pos.needsUpdate = true;
      return { terrain, roads, rivers, lakes };
    };

    const tsSetup = buildCorruptedTerrain();
    tsSetup.terrain.attachWasmCore(null);
    const sharedSpy = vi.spyOn(WasmCoreBridge, 'getShared').mockReturnValue(null);
    const t0Ts = performance.now();
    const healedTS = (CitySerializer as any).healLegacyRecessedRoadbeds(
      tsSetup.terrain,
      tsSetup.roads,
      tsSetup.rivers,
      tsSetup.lakes
    ) as number;
    const msTs = performance.now() - t0Ts;
    sharedSpy.mockRestore();

    const wasmSetup = buildCorruptedTerrain();
    wasmSetup.terrain.attachWasmCore(WasmCoreBridge.createInstanceSync()!);
    const t0Wasm = performance.now();
    const healedWasm = (CitySerializer as any).healLegacyRecessedRoadbeds(
      wasmSetup.terrain,
      wasmSetup.roads,
      wasmSetup.rivers,
      wasmSetup.lakes
    ) as number;
    const msWasm = performance.now() - t0Wasm;

    expect(healedWasm).toBeGreaterThan(100);
    expect(healedWasm).toBe(healedTS);

    const posTs = tsSetup.terrain.mesh.geometry.attributes.position as THREE.BufferAttribute;
    const posWasm = wasmSetup.terrain.mesh.geometry.attributes.position as THREE.BufferAttribute;
    let maxDiff = 0;
    for (let i = 0; i < posTs.count; i++) {
      maxDiff = Math.max(maxDiff, Math.abs(posWasm.getY(i) - posTs.getY(i)));
    }
    expect(maxDiff).toBeLessThan(1e-4);

    // River and lake beds must remain depressed (< -0.30m), while dry center roadbed is healed (>= 1.0m)
    expect(wasmSetup.terrain.getHeightAt(-95, -95)).toBeLessThan(-0.30);
    expect(wasmSetup.terrain.getHeightAt(90, 0)).toBeLessThan(-0.30);
    expect(wasmSetup.terrain.getHeightAt(0, -120)).toBeGreaterThan(1.0);

    console.info(
      `[Stage4 Bench] CitySerializer.healLegacyRecessedRoadbeds (128x128): TS=${msTs.toFixed(2)}ms vs WASM=${msWasm.toFixed(2)}ms (speedup ${(msTs / Math.max(0.01, msWasm)).toFixed(1)}x, healed=${healedWasm})`
    );
  });

  it('2. LotManager.evaluateAllLots C++20/WASM spatial+GSB batch matches pure TS 100% across 64 lots & buildings', () => {
    const createScenario = (): { lotMgr: LotManager } => {
      const scene = new THREE.Scene();
      const bm = new BuildingManager(scene);
      const lotMgr = new LotManager(scene, bm);

      // Build an 8x8 grid of contiguous 24m x 24m lots
      let idx = 0;
      for (let gx = 0; gx < 8; gx++) {
        for (let gz = 0; gz < 8; gz++) {
          const cx = -100 + gx * 24;
          const cz = -100 + gz * 24;
          const isParking = idx === 63;
          const lot: LotParcel = {
            id: `lot_${idx}`,
            name: `Kavling ${idx}`,
            zone: isParking ? 'parking_lot' : gx % 2 === 0 ? 'residential' : 'commercial',
            position: new THREE.Vector3(cx, 0, cz),
            rotationY: (idx % 3) * 0.25,
            frontEdgeIndex: 2,
            width: 24,
            length: 24,
            areaM2: 576,
            containedBuildingIds: [],
            metrics: {
              groundFootprintM2: 0,
              totalFloorAreaM2: 0,
              greenAreaM2: 0,
              pavedAreaM2: 576,
              kdbPercent: 0,
              klbRatio: 0,
              kdhPercent: 0,
              gsbFrontActualM: 12,
              gsbSideActualM: 12,
              gsbRearActualM: 12,
              gsbDistanceM: 12,
              maxFloors: 0,
            },
            violations: [],
          };
          lotMgr.lots.set(lot.id, lot);

          // Place a building inside/crossing/overhanging on each lot except the last parking lot
          if (!isParking) {
            let bx = cx;
            let bz = cz + 1;
            let bw = 10;
            let bl = 10;
            if (idx % 10 === 3) {
              // Crossing into neighboring lot (+X)
              bx = cx + 11.5;
              bw = 8;
            } else if (idx % 10 === 7) {
              // Overhanging outside grid boundary
              bx = cx + 10.5;
              bw = 10;
            }
            const bld: BuildingInstance = {
              id: `bld_${idx}`,
              presetKey: 'house_54',
              name: `Rumah ${idx}`,
              category: gx % 2 === 0 ? 'residential' : 'commercial',
              position: new THREE.Vector3(bx, 0, bz),
              rotationY: (idx % 3) * 0.25,
              width: bw,
              length: bl,
              floorCount: (idx % 3) + 1,
              floorHeight: 3.2,
              roofType: 'hip',
              roofOverhang: 1.0,
              wallMaterial: 'plaster',
              wallColor: '#F8FAFC',
              roofMaterial: 'clay_tile',
            };
            bm.buildings.set(bld.id, bld);
          }
          idx++;
        }
      }
      return { lotMgr };
    };

    const tsEnv = createScenario();
    const wasmEnv = createScenario();

    // Warmup & time pure TS evaluateAllLots
    const sharedSpy = vi.spyOn(WasmCoreBridge, 'getShared').mockReturnValue(null);
    const t0Ts = performance.now();
    for (let iter = 0; iter < 5; iter++) {
      tsEnv.lotMgr.evaluateAllLots();
    }
    const msTs = (performance.now() - t0Ts) / 5;
    sharedSpy.mockRestore();

    // Warmup & time C++20/WASM batch evaluateAllLots
    const t0Wasm = performance.now();
    for (let iter = 0; iter < 5; iter++) {
      wasmEnv.lotMgr.evaluateAllLots();
    }
    const msWasm = (performance.now() - t0Wasm) / 5;

    let sawCrossLots = false;
    let sawOutOfBounds = false;
    for (const [lotId, lotTS] of tsEnv.lotMgr.lots.entries()) {
      const lotWasm = wasmEnv.lotMgr.lots.get(lotId)!;
      expect(lotWasm).toBeDefined();
      expect(lotWasm.containedBuildingIds).toEqual(lotTS.containedBuildingIds);
      expect(lotWasm.metrics.groundFootprintM2).toBeCloseTo(lotTS.metrics.groundFootprintM2, 3);
      expect(lotWasm.metrics.totalFloorAreaM2).toBeCloseTo(lotTS.metrics.totalFloorAreaM2, 3);
      expect(lotWasm.metrics.kdbPercent).toBe(lotTS.metrics.kdbPercent);
      expect(lotWasm.metrics.klbRatio).toBe(lotTS.metrics.klbRatio);
      expect(lotWasm.metrics.kdhPercent).toBe(lotTS.metrics.kdhPercent);
      expect(lotWasm.metrics.gsbFrontActualM).toBeCloseTo(lotTS.metrics.gsbFrontActualM, 1);
      expect(lotWasm.metrics.gsbSideActualM).toBeCloseTo(lotTS.metrics.gsbSideActualM, 1);
      expect(lotWasm.metrics.gsbRearActualM).toBeCloseTo(lotTS.metrics.gsbRearActualM, 1);
      expect(lotWasm.metrics.maxFloors).toBe(lotTS.metrics.maxFloors);
      expect(lotWasm.violations.map((v) => v.code)).toEqual(lotTS.violations.map((v) => v.code));

      if (lotWasm.violations.some((v) => v.code === 'CROSS_LOTS')) sawCrossLots = true;
      if (lotWasm.violations.some((v) => v.code === 'OUT_OF_BOUNDS')) sawOutOfBounds = true;
    }

    expect(sawCrossLots).toBe(true);
    expect(sawOutOfBounds).toBe(true);
    console.info(
      `[Stage4 Bench] LotManager.evaluateAllLots (64 lots x 63 blds): TS=${msTs.toFixed(2)}ms vs WASM=${msWasm.toFixed(2)}ms (speedup ${(msTs / Math.max(0.01, msWasm)).toFixed(2)}x)`
    );
  });

  it('3. WasmMeshOps (transformGeometryFast, computeVertexNormalsFast, mergeTransformedGeometriesFast) matches Three.js', () => {
    // A. Large mesh transform parity (non-uniform + negative scale mirror test)
    const mat = new THREE.Matrix4().compose(
      new THREE.Vector3(14.5, -3.2, 22.1),
      new THREE.Quaternion().setFromEuler(new THREE.Euler(0.35, -1.1, 0.22)),
      new THREE.Vector3(1.5, -0.8, 2.2)
    );
    const gRef = new THREE.SphereGeometry(4, 32, 24);
    const gFast = gRef.clone();
    gRef.applyMatrix4(mat);
    WasmMeshOps.transformGeometryFast(gFast, mat);

    const pRef = gRef.attributes.position.array as Float32Array;
    const pFast = gFast.attributes.position.array as Float32Array;
    const nRef = gRef.attributes.normal.array as Float32Array;
    const nFast = gFast.attributes.normal.array as Float32Array;
    let maxPosDiff = 0;
    let maxNormDiff = 0;
    for (let i = 0; i < pRef.length; i++) {
      expect(Number.isNaN(pFast[i])).toBe(false);
      expect(Number.isNaN(nFast[i])).toBe(false);
      maxPosDiff = Math.max(maxPosDiff, Math.abs(pFast[i] - pRef[i]));
      maxNormDiff = Math.max(maxNormDiff, Math.abs(nFast[i] - nRef[i]));
    }
    expect(maxPosDiff).toBeLessThan(1e-4);
    expect(maxNormDiff).toBeLessThan(1e-4);

    // B. Indexed + non-indexed vertex normal parity
    const gNormRef = new THREE.CylinderGeometry(2, 3, 5, 24, 10);
    gNormRef.deleteAttribute('normal');
    const gNormFast = gNormRef.clone();
    gNormRef.computeVertexNormals();
    WasmMeshOps.computeVertexNormalsFast(gNormFast);

    const nr = gNormRef.attributes.normal.array as Float32Array;
    const nf = gNormFast.attributes.normal.array as Float32Array;
    let maxGenNormDiff = 0;
    for (let i = 0; i < nr.length; i++) {
      expect(Number.isNaN(nf[i])).toBe(false);
      maxGenNormDiff = Math.max(maxGenNormDiff, Math.abs(nf[i] - nr[i]));
    }
    expect(maxGenNormDiff).toBeLessThan(1e-4);

    // C. Mixed indexed + non-indexed mergeTransformedGeometriesFast benchmark & parity
    const items: Array<{ geo: THREE.BufferGeometry; matrix: THREE.Matrix4 }> = [];
    for (let k = 0; k < 40; k++) {
      const geo =
        k % 3 === 0
          ? new THREE.BoxGeometry(2.2, 3.1, 1.4).toNonIndexed()
          : new THREE.BoxGeometry(1.5, 2.4, 1.2);
      if (k % 4 === 0) geo.deleteAttribute('uv');
      if (k % 5 === 0) geo.deleteAttribute('normal');
      const m = new THREE.Matrix4().compose(
        new THREE.Vector3((k % 8) * 3.5, Math.floor(k / 8) * 3.2, (k % 5) * 2.1),
        new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), k * 0.2),
        new THREE.Vector3(1, 1, 1)
      );
      items.push({ geo, matrix: m });
    }

    const t0Three = performance.now();
    const clonedForThree: THREE.BufferGeometry[] = [];
    for (let run = 0; run < 20; run++) {
      const list = items.map((it) => {
        const g = it.geo.clone().applyMatrix4(it.matrix);
        return g;
      });
      const hasIdx = list.some((g) => g.index !== null);
      const hasNonIdx = list.some((g) => g.index === null);
      for (let i = 0; i < list.length; i++) {
        if (hasIdx && hasNonIdx && list[i].index !== null) {
          const ni = list[i].toNonIndexed();
          list[i].dispose();
          list[i] = ni;
        }
        if (!list[i].hasAttribute('normal')) list[i].computeVertexNormals();
        if (!list[i].hasAttribute('uv')) {
          list[i].setAttribute('uv', new THREE.BufferAttribute(new Float32Array(list[i].attributes.position.count * 2), 2));
        }
      }
      const res = mergeGeometries(list, false);
      if (run === 19 && res) {
        clonedForThree.push(res);
      } else {
        res?.dispose();
      }
      for (const g of list) g.dispose();
    }
    const msThree = performance.now() - t0Three;

    let fastRes: THREE.BufferGeometry | null = null;
    const t0Fast = performance.now();
    for (let run = 0; run < 20; run++) {
      const res = WasmMeshOps.mergeTransformedGeometriesFast(items);
      if (run === 19) {
        fastRes = res;
      } else {
        res?.dispose();
      }
    }
    const msFast = performance.now() - t0Fast;

    const threeRef = clonedForThree[0]!;
    expect(fastRes).not.toBeNull();
    expect(fastRes!.attributes.position.count).toBe(threeRef.attributes.position.count);
    expect(fastRes!.hasAttribute('normal')).toBe(true);
    expect(fastRes!.hasAttribute('uv')).toBe(true);

    const tp = threeRef.attributes.position.array as Float32Array;
    const fp = fastRes!.attributes.position.array as Float32Array;
    let mergePosDiff = 0;
    for (let i = 0; i < tp.length; i++) {
      mergePosDiff = Math.max(mergePosDiff, Math.abs(fp[i] - tp[i]));
    }
    expect(mergePosDiff).toBeLessThan(1e-4);

    threeRef.dispose();
    fastRes?.dispose();
    gRef.dispose();
    gFast.dispose();
    gNormRef.dispose();
    gNormFast.dispose();
    for (const it of items) it.geo.dispose();

    console.info(
      `[Stage4 Bench] Merge 40 building sub-geometries (20 runs): Three.js=${msThree.toFixed(2)}ms vs WasmMeshOps=${msFast.toFixed(2)}ms (speedup ${(msThree / Math.max(0.01, msFast)).toFixed(1)}x)`
    );
  });
});
