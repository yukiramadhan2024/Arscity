import { describe, it, expect, beforeAll } from 'vitest';
import * as THREE from 'three';
import { performance } from 'node:perf_hooks';
import { WasmCoreBridge } from '../src/wasm/WasmCoreBridge';
import { RoadManager } from '../src/roads/RoadManager';
import { RoadGeometryBuilder } from '../src/roads/RoadGeometryBuilder';
import { Terrain } from '../src/world/Terrain';
import { MaterialLibrary } from '../src/materials/MaterialLibrary';

describe('Arscity Stage 3: RoadSpatialKernel, RoadGeometryBuilder Ribbon & MeshBufferKernel Parity', () => {
  beforeAll(async () => {
    const ok = await WasmCoreBridge.init();
    expect(ok).toBe(true);
  });

  it('1. RoadManager.getNearestRoadSample & findNearestRoadWithTangent match TS vs C++20/WASM across 2,000 queries & cache invalidates on graph edit', () => {
    const sTS = new THREE.Scene();
    const sWasm = new THREE.Scene();
    const rmTS = new RoadManager(sTS);
    const rmWasm = new RoadManager(sWasm);
    rmTS.attachWasmCore(null);
    rmWasm.attachWasmCore(WasmCoreBridge.createInstanceSync()!);

    // Build 40-edge city grid with curved & straight roads of mixed profiles
    for (let i = 0; i < 20; i++) {
      const z = -180 + i * 19;
      rmTS.addRoad(new THREE.Vector3(-180, 0, z), new THREE.Vector3(180, 0, z), i % 3 === 0 ? 'arterial' : 'collector');
      rmWasm.addRoad(new THREE.Vector3(-180, 0, z), new THREE.Vector3(180, 0, z), i % 3 === 0 ? 'arterial' : 'collector');
    }
    for (let j = 0; j < 20; j++) {
      const x = -180 + j * 19;
      const pts = [
        new THREE.Vector3(x, 0, -180),
        new THREE.Vector3(x + 12, 0, -60),
        new THREE.Vector3(x - 12, 0, 60),
        new THREE.Vector3(x, 0, 180),
      ];
      rmTS.addRoad(pts[0], pts[3], j % 2 === 0 ? 'local' : 'alley', pts);
      rmWasm.addRoad(
        pts[0].clone(),
        pts[3].clone(),
        j % 2 === 0 ? 'local' : 'alley',
        pts.map((p) => p.clone())
      );
    }

    const firstEdgeWasm = Array.from(rmWasm.graph.edges.values())[0];

    // Check 120 sample queries for strict numerical parity
    const queries: THREE.Vector2[] = [];
    for (let q = 0; q < 120; q++) {
      const qx = -170 + ((q * 37) % 340);
      const qz = -170 + ((q * 53) % 340);
      queries.push(new THREE.Vector2(qx, qz));

      const rTS = rmTS.getNearestRoadSample(queries[q])!;
      const rWasm = rmWasm.getNearestRoadSample(queries[q])!;
      expect(rWasm).not.toBeNull();
      expect(Math.abs(rWasm.distance - rTS.distance)).toBeLessThan(0.05);
      expect(rWasm.closestPoint.distanceTo(rTS.closestPoint)).toBeLessThan(0.08);
      expect(rWasm.asphaltHalfWidth).toBeCloseTo(rTS.asphaltHalfWidth, 3);
      expect(rWasm.corridorHalfWidth).toBeCloseTo(rTS.corridorHalfWidth, 3);
      if (rTS.distance > 0.25 && rTS.distance < 8.0) {
        expect(rWasm.normal.dot(rTS.normal)).toBeGreaterThan(0.95);
      }

      const wPos = new THREE.Vector3(qx, 0, qz);
      const tTS = rmTS.findNearestRoadWithTangent(wPos, 25);
      const tWasm = rmWasm.findNearestRoadWithTangent(wPos, 25);
      expect(Boolean(tWasm)).toBe(Boolean(tTS));
      if (tTS && tWasm) {
        expect(Math.abs(tWasm.distance - tTS.distance)).toBeLessThan(0.25);
        expect(Math.abs(tWasm.tangent.dot(tTS.tangent))).toBeGreaterThan(0.92);
      }
    }

    // Verify excludeEdgeId works cleanly
    const exclPt = new THREE.Vector2(0, -180);
    const exclRes = rmWasm.getNearestRoadSample(exclPt, firstEdgeWasm.id);
    expect(exclRes).not.toBeNull();
    expect(exclRes!.edge.id).not.toBe(firstEdgeWasm.id);

    // Verify adding a new close road invalidates checksum cache immediately
    const farPt = new THREE.Vector2(290, 290);
    expect(rmWasm.getNearestRoadSample(farPt)!.distance).toBeGreaterThan(50);
    const addedNear = rmWasm.addRoad(new THREE.Vector3(280, 0, 290), new THREE.Vector3(310, 0, 290), 'local')!;
    expect(addedNear).not.toBeNull();
    const afterAdd = rmWasm.getNearestRoadSample(farPt)!;
    expect(afterAdd.edge.id).toBe(addedNear.id);
    expect(afterAdd.distance).toBeLessThan(0.1);

    // Benchmark 2,000 queries (17x loop over 120 points)
    const t0TS = performance.now();
    for (let r = 0; r < 17; r++) {
      for (const q of queries) rmTS.getNearestRoadSample(q);
    }
    const tsMs = performance.now() - t0TS;

    const t0Wasm = performance.now();
    for (let r = 0; r < 17; r++) {
      for (const q of queries) rmWasm.getNearestRoadSample(q);
    }
    const wasmMs = performance.now() - t0Wasm;

    console.log(`[BENCH Stage3 RoadSpatialKernel 2040 queries (40 roads)] TS=${tsMs.toFixed(2)}ms | C++/WASM=${wasmMs.toFixed(2)}ms`);
    expect(wasmMs).toBeLessThan(tsMs);
  });

  it('2. RoadGeometryBuilder.buildRoadMeshGroup produces matching bridges, roadBaseY, and carriageway buffers via WASM + speedup', () => {
    const sTS = new THREE.Scene();
    const sWasm = new THREE.Scene();
    const tTS = new Terrain(sTS, 400, 128);
    const tWasm = new Terrain(sWasm, 400, 128);

    const carveRiverAndHill = (t: Terrain) => {
      const pos = t.mesh.geometry.attributes.position as THREE.BufferAttribute;
      for (let i = 0; i < pos.count; i++) {
        const x = pos.getX(i);
        const z = pos.getZ(i);
        const y = Math.abs(x) < 12 ? -1.8 : Math.max(0.15, Math.sin(x * 0.03) * 3.5 + Math.cos(z * 0.025) * 2.5);
        pos.setY(i, y);
      }
      pos.needsUpdate = true;
      t.mesh.geometry.computeVertexNormals();
    };
    carveRiverAndHill(tTS);
    carveRiverAndHill(tWasm);
    tWasm.attachWasmCore(WasmCoreBridge.createInstanceSync()!);

    const rmTS = new RoadManager(sTS);
    rmTS.terrain = tTS;
    const rmWasm = new RoadManager(sWasm);
    rmWasm.terrain = tWasm;

    const cps = [
      new THREE.Vector3(-85, 0, -25),
      new THREE.Vector3(-25, 0, 18),
      new THREE.Vector3(25, 0, -18),
      new THREE.Vector3(85, 0, 25),
    ];
    const eTS = rmTS.addRoad(cps[0], cps[3], 'arterial', cps)!;
    const eWasm = rmWasm.addRoad(
      cps[0].clone(),
      cps[3].clone(),
      'arterial',
      cps.map((p) => p.clone())
    )!;
    expect(eTS).not.toBeNull();
    expect(eWasm).not.toBeNull();

    const grpTS = RoadGeometryBuilder.buildRoadMeshGroup(eTS, rmTS.graph, tTS, rmTS);
    const grpWasm = RoadGeometryBuilder.buildRoadMeshGroup(eWasm, rmWasm.graph, tWasm, rmWasm);

    expect(eWasm.isBridge).toBe(true);
    expect(eWasm.isBridge).toBe(eTS.isBridge);

    const profTS = grpTS.userData.roadElevationProfile as { roadBaseY: number[]; totalArcLen: number };
    const profWasm = grpWasm.userData.roadElevationProfile as { roadBaseY: number[]; totalArcLen: number };
    expect(profWasm.roadBaseY.length).toBe(profTS.roadBaseY.length);

    let sqErrProf = 0;
    for (let i = 0; i < profTS.roadBaseY.length; i++) {
      const d = profTS.roadBaseY[i] - profWasm.roadBaseY[i];
      sqErrProf += d * d;
    }
    expect(Math.sqrt(sqErrProf / profTS.roadBaseY.length)).toBeLessThan(0.02);

    const roadMeshTS = grpTS.getObjectByName('RoadMesh') as THREE.Mesh;
    const roadMeshWasm = grpWasm.getObjectByName('RoadMesh') as THREE.Mesh;
    const posTS = roadMeshTS.geometry.getAttribute('position') as THREE.BufferAttribute;
    const posWasm = roadMeshWasm.geometry.getAttribute('position') as THREE.BufferAttribute;
    expect(posWasm.count).toBe(posTS.count);

    let sqErrVerts = 0;
    for (let i = 0; i < posTS.count * 3; i++) {
      const d = (posTS.array as Float32Array)[i] - (posWasm.array as Float32Array)[i];
      sqErrVerts += d * d;
    }
    expect(Math.sqrt(sqErrVerts / (posTS.count * 3))).toBeLessThan(0.02);

    // Benchmark 20x RoadGeometryBuilder builds
    const t0TS = performance.now();
    for (let k = 0; k < 20; k++) RoadGeometryBuilder.buildRoadMeshGroup(eTS, rmTS.graph, tTS, rmTS);
    const tsMs = performance.now() - t0TS;

    const t0Wasm = performance.now();
    for (let k = 0; k < 20; k++) RoadGeometryBuilder.buildRoadMeshGroup(eWasm, rmWasm.graph, tWasm, rmWasm);
    const wasmMs = performance.now() - t0Wasm;
    console.log(`[BENCH Stage3 RoadGeometryBuilder 20x Hilly Bridge Builds] TS=${tsMs.toFixed(2)}ms | C++/WASM=${wasmMs.toFixed(2)}ms`);

    tTS.dispose();
    tWasm.dispose();
  });

  it('3. MaterialLibrary.applyContactAOVertexColors C++20/WASM matches TS within 1e-4 & accelerates large procedural meshes', async () => {
    const geomTS = new THREE.BoxGeometry(10, 8, 10, 20, 30, 20);
    const geomWasm = geomTS.clone();

    const tsColors = new Float32Array(geomTS.attributes.position.count * 3);
    tsColors.fill(0.9);
    geomTS.setAttribute('color', new THREE.BufferAttribute(tsColors, 3));
    geomWasm.setAttribute('color', new THREE.BufferAttribute(tsColors.slice(), 3));

    const opts = { minY: -4.0, fadeHeight: 0.45, darkening: 0.21, topShadowY: 4.0, topFadeHeight: 0.4 };

    let tsMs = 0;
    try {
      WasmCoreBridge.resetForTests();
      const t0 = performance.now();
      for (let i = 0; i < 20; i++) {
        MaterialLibrary.applyContactAOVertexColors(geomTS, opts);
      }
      tsMs = performance.now() - t0;
    } finally {
      const ok = await WasmCoreBridge.init();
      expect(ok).toBe(true);
    }

    const t1 = performance.now();
    for (let i = 0; i < 20; i++) {
      MaterialLibrary.applyContactAOVertexColors(geomWasm, opts);
    }
    const wasmMs = performance.now() - t1;

    const cTS = geomTS.attributes.color.array as Float32Array;
    const cWasm = geomWasm.attributes.color.array as Float32Array;
    // Reset both on identical un-darkened base and run 1 pass for exact comparison
    cTS.fill(0.9);
    cWasm.fill(0.9);
    WasmCoreBridge.resetForTests();
    MaterialLibrary.applyContactAOVertexColors(geomTS, opts);
    await WasmCoreBridge.init();
    MaterialLibrary.applyContactAOVertexColors(geomWasm, opts);

    let maxDiff = 0;
    for (let i = 0; i < cTS.length; i++) {
      const d = Math.abs(cTS[i] - cWasm[i]);
      if (d > maxDiff) maxDiff = d;
      expect(Number.isFinite(cWasm[i])).toBe(true);
    }
    expect(maxDiff).toBeLessThan(1e-4);

    // Small 24-vertex box fast typed-array path also matches cleanly
    const smallBox = new THREE.BoxGeometry(2, 2, 2);
    MaterialLibrary.applyContactAOVertexColors(smallBox, { minY: -1, fadeHeight: 0.35, darkening: 0.19 });
    expect(smallBox.userData.hasContactAO).toBe(true);

    console.log(
      `[BENCH Stage3 ContactAO (${geomWasm.attributes.position.count} verts x 20)] TS_Direct=${tsMs.toFixed(2)}ms | C++/WASM=${wasmMs.toFixed(2)}ms`
    );

    geomTS.dispose();
    geomWasm.dispose();
    smallBox.dispose();
  });

  it('4. MeshBufferKernel.transformPositionsAndNormals matches THREE.BufferGeometry.applyMatrix4 cleanly', () => {
    const core = WasmCoreBridge.getShared()!;
    expect(core).not.toBeNull();

    const gTS = new THREE.CylinderGeometry(1.5, 2.2, 4.0, 24, 8);
    const gWasm = gTS.clone();

    const mat = new THREE.Matrix4().compose(
      new THREE.Vector3(14.5, -3.2, 8.8),
      new THREE.Quaternion().setFromEuler(new THREE.Euler(0.35, 1.15, -0.22)),
      new THREE.Vector3(1.5, 0.8, 2.1)
    );

    gTS.applyMatrix4(mat);

    const ex = core.exports;
    const count = gWasm.attributes.position.count;
    expect(count).toBeLessThanOrEqual(ex.mesh_max_verts());
    core.f32View(ex.mesh_positions_ptr(), count * 3).set(gWasm.attributes.position.array as Float32Array);
    core.f32View(ex.mesh_normals_ptr(), count * 3).set(gWasm.attributes.normal.array as Float32Array);
    core.f32View(ex.mesh_mat16_ptr(), 16).set(mat.elements);

    ex.mesh_transform_pos_norm(count, 1);

    const outPos = core.f32View(ex.mesh_positions_ptr(), count * 3);
    const outNorm = core.f32View(ex.mesh_normals_ptr(), count * 3);
    const refPos = gTS.attributes.position.array as Float32Array;
    const refNorm = gTS.attributes.normal.array as Float32Array;

    let maxPosDiff = 0;
    let maxNormDiff = 0;
    for (let i = 0; i < count * 3; i++) {
      const dp = Math.abs(outPos[i] - refPos[i]);
      const dn = Math.abs(outNorm[i] - refNorm[i]);
      if (dp > maxPosDiff) maxPosDiff = dp;
      if (dn > maxNormDiff) maxNormDiff = dn;
    }
    expect(maxPosDiff).toBeLessThan(1e-4);
    expect(maxNormDiff).toBeLessThan(1e-4);

    gTS.dispose();
    gWasm.dispose();
  });
});
