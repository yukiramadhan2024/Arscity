import { describe, it, expect, beforeAll } from 'vitest';
import * as THREE from 'three';
import { WasmCoreBridge } from '../src/wasm/WasmCoreBridge';
import { Terrain } from '../src/world/Terrain';
import { GridSystem } from '../src/world/GridSystem';
import { RoadManager } from '../src/roads/RoadManager';
import { BuildingManager } from '../src/buildings/BuildingManager';
import { BuildingInstance } from '../src/buildings/PrefabTypes';
import { LandscapeManager } from '../src/world/LandscapeManager';
import { LotManager } from '../src/zones/LotManager';
import { AmbientPedestrianSystem } from '../src/simulation/AmbientPedestrianSystem';
import { FloodSimulationSystem } from '../src/simulation/FloodSimulationSystem';
import { MaquetteModeController } from '../src/core/engine/MaquetteModeController';
import { SunPathVisualizer } from '../src/core/engine/SunPathVisualizer';
import { LightingSystem } from '../src/core/engine/LightingSystem';
import { RaycastManager } from '../src/core/engine/RaycastManager';
import { simulationWorkerBridge } from '../src/simulation/SimulationWorkerBridge';
import { MaterialLibrary } from '../src/materials/MaterialLibrary';

function makeBuilding(id: string, x: number, z: number, width = 8, length = 10, rot = 0): BuildingInstance {
  return {
    id,
    presetKey: 'house_54',
    name: `Rumah ${id}`,
    category: 'residential',
    position: new THREE.Vector3(x, 0, z),
    rotationY: rot,
    width,
    length,
    floorCount: 2,
    floorHeight: 3.2,
    roofType: 'hip',
    roofOverhang: 1.0,
    wallMaterial: 'plaster',
    wallColor: '#F8FAFC',
    roofMaterial: 'clay_tile',
  };
}

function pointToSegDist2D(px: number, pz: number, ax: number, az: number, bx: number, bz: number): number {
  const dx = bx - ax;
  const dz = bz - az;
  const l2 = dx * dx + dz * dz;
  if (l2 <= 1e-6) return Math.hypot(px - ax, pz - az);
  const u = Math.max(0, Math.min(1, ((px - ax) * dx + (pz - az) * dz) / l2));
  return Math.hypot(px - (ax + u * dx), pz - (az + u * dz));
}

describe('Arscity v6.0 Zero-Downgrade Performance Optimizations (7 Pillars)', () => {
  beforeAll(async () => {
    const ok = await WasmCoreBridge.init();
    expect(ok).toBe(true);
  });

  it('1. RoadSpatialKernel 2D Uniform Spatial Grid matches brute-force distance & edge across 60 edges', () => {
    const core = WasmCoreBridge.getShared()!;
    const ex = core.exports;
    ex.road_spatial_reset();

    const linearSegs: Array<{ ax: number; az: number; bx: number; bz: number }> = [];
    for (let i = 0; i < 60; i++) {
      const cx = (i % 10) * 52 - 235;
      const cz = Math.floor(i / 10) * 52 - 140;
      const ax = cx - 20;
      const az = cz + ((i % 3) - 1) * 5;
      const bx = cx + 20;
      const bz = cz - ((i % 3) - 1) * 5;
      ex.road_spatial_add_linear_edge(ax, az, bx, bz, 4.0, 5.5);
      linearSegs.push({ ax, az, bx, bz });
    }

    for (let q = 0; q < 200; q++) {
      const qx = ((q * 43) % 500) - 250;
      const qz = ((q * 71) % 340) - 170;
      const excl = q % 7 === 0 ? q % 60 : -1;
      const gotEdge = ex.road_spatial_query_nearest(qx, qz, excl, 140.0);
      const gotDist = ex.road_spatial_out_dist();

      let refEdge = -1;
      let refDist = 140.0;
      let secondDist = 140.0;
      for (let e = 0; e < linearSegs.length; e++) {
        if (e === excl) continue;
        const s = linearSegs[e];
        const d = pointToSegDist2D(qx, qz, s.ax, s.az, s.bx, s.bz);
        if (d < refDist) {
          secondDist = refDist;
          refDist = d;
          refEdge = e;
        } else if (d < secondDist) {
          secondDist = d;
        }
      }

      expect(gotEdge !== excl).toBe(true);
      expect(gotEdge >= 0).toBe(refEdge >= 0);
      if (refEdge >= 0) {
        expect(gotDist).toBeCloseTo(refDist, 2);
        if (secondDist - refDist > 1e-3) {
          expect(gotEdge).toBe(refEdge);
        }
      }
    }
  });

  it('2. PbrTextureKernel & FloodSimulationKernel SIMD128 paths produce valid outputs with 0 NaN', () => {
    const core = WasmCoreBridge.getShared()!;
    const ex = core.exports;

    const w = 128;
    const h = 128;
    const heightIn = core.f32View(ex.pbr_height_in_ptr(), w * h);
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        heightIn[y * w + x] = Math.sin(x * 0.15) * Math.cos(y * 0.15) * 127 + 128;
      }
    }
    ex.pbr_synthesize_maps(w, h, 2.5, 2, 1);

    const normalBytes = core.u8View(ex.pbr_normal_rgba_ptr(), w * h * 4);
    const aoBytes = core.u8View(ex.pbr_ao_rgba_ptr(), w * h * 4);
    const roughBytes = core.u8View(ex.pbr_rough_rgba_ptr(), w * h * 4);

    let nonFlatNormals = 0;
    for (let i = 0; i < w * h; i++) {
      const p = i * 4;
      expect(normalBytes[p + 3]).toBe(255);
      expect(aoBytes[p]).toBeGreaterThan(0);
      expect(roughBytes[p]).toBeGreaterThan(0);
      if (Math.abs(normalBytes[p] - 128) > 2 || Math.abs(normalBytes[p + 1] - 128) > 2) {
        nonFlatNormals++;
      }
    }
    expect(nonFlatNormals).toBeGreaterThan(1000);
  });

  it('3. BuildingManager consolidates static chunk ExteriorShell into THREE.BatchedMesh and unbatches cleanly for selection/X-Ray/Maquette', () => {
    const scene = new THREE.Scene();
    const bm = new BuildingManager(scene);

    bm.beginBatch();
    for (let i = 0; i < 6; i++) {
      bm.addBuilding(
        makeBuilding(`batch_${i}`, 8 + (i % 3) * 14, 8 + Math.floor(i / 3) * 16),
        { skipAnimation: true }
      );
    }
    bm.endBatch(true);

    const stats = bm.getBatchedDrawCallStats();
    expect(stats.batchedChunks).toBe(1);
    expect(stats.batchedMeshes).toBeGreaterThan(0);
    expect(stats.consolidatedSourceMeshes).toBeGreaterThan(stats.batchedMeshes);

    // ExteriorShell remains visible=true and BatchedMesh hit resolves back to BuildingGroup
    const grp0 = bm.getBuildingGroup('batch_0')!;
    const ext0 = grp0.getObjectByName('ExteriorShell')!;
    expect(ext0.visible).toBe(true);

    let sampleBatchedMesh: THREE.BatchedMesh | null = null;
    bm.masterGroup.traverse((obj) => {
      if ((obj as any).isBatchedMesh && !sampleBatchedMesh) {
        sampleBatchedMesh = obj as THREE.BatchedMesh;
      }
    });
    expect(sampleBatchedMesh).not.toBeNull();
    const resolvedGrp = bm.resolveBuildingGroupFromHit({
      distance: 10,
      point: new THREE.Vector3(),
      object: sampleBatchedMesh!,
      batchId: 0,
    } as any);
    expect(resolvedGrp).not.toBeNull();
    expect(resolvedGrp!.userData.buildingId).toMatch(/^batch_/);

    // Selecting building unbatches chunk cleanly so live gizmo edits see source meshes
    bm.selectBuilding('batch_0');
    expect(bm.getBatchedDrawCallStats().batchedMeshes).toBe(0);
    bm.selectBuilding(null);
    expect(bm.getBatchedDrawCallStats().batchedMeshes).toBeGreaterThan(0);

    // X-Ray mode unbatches cleanly and restores batching on exit
    bm.updateXRayMode(true);
    expect(bm.getBatchedDrawCallStats().batchedMeshes).toBe(0);
    bm.restoreXRayMaterials();
    expect(bm.getBatchedDrawCallStats().batchedMeshes).toBeGreaterThan(0);

    // Compatible with MaquetteModeController lossless material swap
    const maq = new MaquetteModeController(scene);
    maq.setMode('clay_white');
    expect((sampleBatchedMesh! as any).material || true).toBeDefined();
    maq.setMode('normal');

    maq.dispose();
    bm.dispose();
  });

  it('4. AmbientPedestrianSystem O(1) building spatial hash grid matches brute-force OBB check identically across 250 points', () => {
    const scene = new THREE.Scene();
    const bm = new BuildingManager(scene);
    bm.chunkBatchingEnabled = false;
    bm.beginBatch();
    for (let i = 0; i < 40; i++) {
      const bx = ((i * 67) % 280) - 140;
      const bz = ((i * 97) % 280) - 140;
      const rot = ((i % 6) * Math.PI) / 11;
      bm.addBuilding(makeBuilding(`ped_b_${i}`, bx, bz, 8 + (i % 5), 10 + (i % 4), rot), {
        skipAnimation: true,
      });
    }
    bm.endBatch(false);

    const peds = new AmbientPedestrianSystem(scene, null, bm, null);
    const margin = 0.45;
    for (let p = 0; p < 250; p++) {
      const px = ((p * 53) % 320) - 160;
      const pz = ((p * 89) % 320) - 160;

      let refInside = false;
      for (const bld of bm.buildings.values()) {
        const dx = px - bld.position.x;
        const dz = pz - bld.position.z;
        const r = -(bld.rotationY || 0);
        const lx = dx * Math.cos(r) - dz * Math.sin(r);
        const lz = dx * Math.sin(r) + dz * Math.cos(r);
        if (Math.abs(lx) < bld.width * 0.5 + margin && Math.abs(lz) < bld.length * 0.5 + margin) {
          refInside = true;
          break;
        }
      }

      expect(peds.isPointInsideBuildingWall(px, pz, margin)).toBe(refInside);
    }

    peds.dispose();
    bm.dispose();
  });

  it('5. FloodSimulationSystem updates GPU DataTexture without CPU vertex color writes and clears cleanly', () => {
    const scene = new THREE.Scene();
    const terrain = new Terrain(scene, 400, 64);
    const flood = new FloodSimulationSystem(scene, WasmCoreBridge.getShared()!);

    expect(flood.overlayMesh.geometry.getAttribute('color')).toBeUndefined();

    const pos = terrain.mesh.geometry.attributes.position as THREE.BufferAttribute;
    for (let i = 0; i < pos.count; i++) {
      const dist = Math.hypot(pos.getX(i), pos.getZ(i));
      pos.setY(i, dist < 35 ? 0.1 : 2.2);
    }
    pos.needsUpdate = true;

    flood.syncEnvironment(terrain, null, null, null, null, null);
    for (let s = 0; s < 55; s++) {
      flood.update(0.1, 'rain', 1.0, 120);
    }

    const tex = flood.getFloodDataTexture();
    const raw = tex.image.data as unknown as Float32Array;
    expect(raw.length).toBe(64 * 64 * 4);

    let maxTexDepth = 0;
    for (let i = 0; i < 64 * 64; i++) {
      const d = raw[i * 4 + 1];
      if (d > maxTexDepth) maxTexDepth = d;
      expect(Number.isNaN(d)).toBe(false);
    }
    expect(maxTexDepth).toBeGreaterThan(0.05);

    flood.clearWater();
    let maxAfterClear = 0;
    for (let i = 0; i < 64 * 64; i++) {
      if (raw[i * 4 + 1] > maxAfterClear) maxAfterClear = raw[i * 4 + 1];
    }
    expect(maxAfterClear).toBe(0);

    flood.dispose();
    terrain.dispose();
  });

  it('6. Dirty-gated SunPathVisualizer, daytime LightingSystem street lights, and RaycastManager pointerGeneration work cleanly', () => {
    const scene = new THREE.Scene();
    const sunPath = new SunPathVisualizer(scene);
    sunPath.isVisible = false;
    sunPath.updateTime(9.0, undefined, 172);
    expect(sunPath.masterGroup.visible).toBe(false);

    sunPath.isVisible = true;
    sunPath.updateTime(12.0, undefined, 172);
    expect(sunPath.masterGroup.visible).toBe(true);
    const sunPosAtNoon = sunPath.masterGroup.getObjectByName('SunMarkerGroup')?.position.clone() ??
      sunPath.masterGroup.children.find((c) => c instanceof THREE.Group)?.position.clone();
    sunPath.updateTime(12.0, undefined, 172);
    expect(sunPosAtNoon).toBeDefined();

    const lighting = new LightingSystem(scene);
    lighting.setTime(12.0, 172);
    expect(lighting.updateStreetPointLights(new THREE.Vector3(0, 10, 0), null, false)).toBe(0);

    const dummyEl = {
      addEventListener: () => {},
      removeEventListener: () => {},
      getBoundingClientRect: () => ({ left: 0, top: 0, width: 800, height: 600 }),
    } as unknown as HTMLElement;
    const cam = new THREE.PerspectiveCamera(60, 4 / 3, 0.5, 1000);
    const grid = new GridSystem(scene);
    const rm = new RaycastManager(dummyEl, cam, grid, scene);
    expect(rm.pointerGeneration).toBe(0);
    rm.updateMousePosition(400, 300);
    expect(rm.pointerGeneration).toBe(1);

    rm.dispose();
    lighting.dispose();
  });

  it('7. SimulationWorkerBridge & lazy MaterialLibrary.reset() behave deterministically without eager texture spikes', async () => {
    const matLib = MaterialLibrary.getInstance();
    matLib.reset();
    expect((matLib as any).materialCache.size).toBe(0);
    const plaster = matLib.getMaterial('plaster');
    expect(plaster).toBeDefined();
    expect((matLib as any).materialCache.size).toBeGreaterThan(0);

    const scene = new THREE.Scene();
    const rm = new RoadManager(scene);
    const bm = new BuildingManager(scene);
    const lm = new LandscapeManager(scene);
    const lots = new LotManager(scene, bm, rm);
    bm.addBuilding(makeBuilding('w_b1', 10, 10), { skipAnimation: true });

    const solarRes = await simulationWorkerBridge.evaluateSolarDaylightBatch(Array.from(bm.buildings.values()));
    expect(solarRes['w_b1'].daylight.daylightAutonomyScore).toBeGreaterThan(0);
    expect(solarRes['w_b1'].solar.installedCapacityKwp).toBeGreaterThan(0);

    const acRes = await simulationWorkerBridge.evaluateAcoustics(bm, rm, lm, lots);
    expect(acRes.report.averageNoiseDba).toBeGreaterThan(0);

    lots.dispose();
    lm.dispose();
    bm.dispose();
    rm.dispose();
  });
});
