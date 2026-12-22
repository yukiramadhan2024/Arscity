import { describe, it, expect, beforeAll } from 'vitest';
import * as THREE from 'three';
import fs from 'node:fs';
import path from 'node:path';
import { WasmCoreBridge } from '../src/wasm/WasmCoreBridge';
import { SubQuadWallBuilder } from '../src/buildings/SubQuadWallBuilder';
import { RoofMeshBuilder } from '../src/buildings/builders/RoofMeshBuilder';
import { IntersectionBuilder } from '../src/roads/IntersectionBuilder';
import { RoadGraph } from '../src/roads/RoadGraph';
import { TransitWalkabilitySystem } from '../src/simulation/TransitWalkabilitySystem';
import { AestheticLandscapeBuilder } from '../src/world/AestheticLandscapeBuilder';
import { MaterialLibrary } from '../src/materials/MaterialLibrary';
import { ProceduralVehicleBuilder, VehicleArchetype } from '../src/simulation/ProceduralVehicleBuilder';
import { ProceduralPedestrianBuilder } from '../src/simulation/ProceduralPedestrianBuilder';

function assertNoNaNGeometry(geom: THREE.BufferGeometry, label: string): void {
  const pos = geom.getAttribute('position');
  expect(pos, `${label} missing position attribute`).toBeDefined();
  expect(pos.count, `${label} empty vertices`).toBeGreaterThan(0);
  const arr = pos.array as Float32Array;
  for (let i = 0; i < arr.length; i++) {
    expect(Number.isFinite(arr[i]), `${label} position NaN/Inf at index ${i}`).toBe(true);
  }
}

describe('Arscity C++20/WASM ~15% Expansion — 6 Geometry & Transit Kernels Parity', () => {
  beforeAll(() => {
    const wasmPath = path.resolve(process.cwd(), 'public', 'wasm', 'arscity_core.wasm');
    const bytes = fs.readFileSync(wasmPath);
    const ok = WasmCoreBridge.initFromBytes(bytes);
    expect(ok).toBe(true);
  });

  it('keeps ABI version 560 and enables SIMD128', () => {
    const core = WasmCoreBridge.getShared();
    expect(core).not.toBeNull();
    expect(core!.version).toBe(560);
    expect(core!.simd128).toBe(true);
  });

  it('Phase 1: BuildingGeometryKernel + FacadeTectonicKernel + wired SubQuadWallBuilder & RoofMeshBuilder', () => {
    const core = WasmCoreBridge.getShared()!;
    const ex = core.exports;

    // 1. SubQuadWallBuilder with door & window openings via WASM
    const matLib = MaterialLibrary.getInstance();
    const wallMat = matLib.getMaterial('wall_plaster', { color: 0xf5f5f5 });
    const frameMat = matLib.getMaterial('metal_trim', { color: 0x334155 });
    const glassMat = matLib.getMaterial('glass_window', { color: 0x93c5fd });

    const wallGroup = SubQuadWallBuilder.buildWallSegment(
      new THREE.Vector2(0, 0),
      new THREE.Vector2(8, 0),
      0,
      3.2,
      0.18,
      [
        { id: 'win1', type: 'window_single', positionRatio: 0.25, width: 1.2, height: 1.3, sillHeight: 0.9 },
        { id: 'door1', type: 'door_single', positionRatio: 0.72, width: 1.1, height: 2.2, sillHeight: 0.0 },
      ],
      wallMat,
      frameMat,
      glassMat
    );
    let wallMeshes = 0;
    wallGroup.traverse((obj) => {
      if ((obj as THREE.Mesh).isMesh) {
        wallMeshes++;
        assertNoNaNGeometry((obj as THREE.Mesh).geometry, 'SubQuadWallMesh');
      }
    });
    expect(wallMeshes).toBe(3);

    // 2. RoofMeshBuilder Joglo & Overhang Contact AO via WASM
    const roofGroup = new THREE.Group();
    const tileMat = matLib.getMaterial('roof_tile', { color: 0x9a3412 });
    RoofMeshBuilder.buildJogloRoof(roofGroup, 10, 10, 3.2, tileMat);
    const aoMesh = RoofMeshBuilder.addOverhangContactAO(roofGroup, 10, 10, 3.2, 0.19);
    assertNoNaNGeometry(aoMesh.geometry, 'OverhangContactAO');
    expect(aoMesh.geometry.getAttribute('color')).toBeDefined();

    // 3. Direct FacadeTectonicKernel Ear-Clipping + Fenestration + Louvers + Balcony + ColumnGrid
    const polyX = core.f32View(ex.facade_poly_x_ptr(), 6);
    const polyZ = core.f32View(ex.facade_poly_z_ptr(), 6);
    const lX = [-4, 4, 4, 0, 0, -4];
    const lZ = [-4, -4, 0, 0, 4, 4];
    for (let i = 0; i < 6; i++) {
      polyX[i] = lX[i];
      polyZ[i] = lZ[i];
    }
    expect(ex.facade_extrude_polygon(6, 0, 4.0, 0.25, 1, 0.20)).toBeGreaterThanOrEqual(36);
    expect(ex.facade_build_fenestration(10, 0, 3, 3.2, 1.4, 1.6, 0.9, 2.8, 0.15, 0.10)).toBeGreaterThan(0);
    expect(ex.facade_build_louvers(8, 0, 5.0, 0.4, 0.05, 0.2, 0.18)).toBeGreaterThan(0);
    expect(ex.facade_build_balcony(4.0, 1.2, 3.2, 1.05, 0.8)).toBeGreaterThan(0);
    expect(ex.facade_build_column_grid(8, 8, 0, 3.5, 0.35, 3, 3)).toBe(8 * 2 * 36);
  });

  it('Phase 2: IntersectionGeometryKernel + TransitGraphKernel + wired TS builders', () => {
    const core = WasmCoreBridge.getShared()!;
    const ex = core.exports;

    // 1. Direct cul-de-sac + crosswalks in C++20/WASM
    ex.junc_reset_arms();
    ex.junc_add_arm(1, 0, 9, 0);
    ex.junc_add_arm(0, 1, 9, Math.PI / 2);
    ex.junc_add_arm(-1, 0, 9, Math.PI);
    ex.junc_add_arm(0, -1, 9, (3 * Math.PI) / 2);
    expect(ex.junc_build_deck(0, 0, 1.5)).toBeGreaterThan(12);
    expect(ex.junc_build_crosswalks(0, 0, 1.53, 4.68, 0.45, 2.2)).toBeGreaterThan(24);
    expect(ex.junc_build_culdesac(0, 0, 0.5, 1, 0, 7, 7.5, 9.5, 0.16, 24, 0)).toBeGreaterThan(60);

    // 2. Wired IntersectionBuilder on 4-way junction
    const graph = new RoadGraph();
    const center = graph.getOrCreateNode(new THREE.Vector3(0, 0, 0));
    const nN = graph.getOrCreateNode(new THREE.Vector3(0, 0, -40));
    const nS = graph.getOrCreateNode(new THREE.Vector3(0, 0, 40));
    const nE = graph.getOrCreateNode(new THREE.Vector3(40, 0, 0));
    const nW = graph.getOrCreateNode(new THREE.Vector3(-40, 0, 0));
    graph.addEdge(center.id, nN.id, 'arterial');
    graph.addEdge(center.id, nS.id, 'arterial');
    graph.addEdge(center.id, nE.id, 'arterial');
    graph.addEdge(center.id, nW.id, 'arterial');
    const junctionMesh = IntersectionBuilder.buildIntersectionMesh(center, graph);
    expect(junctionMesh).not.toBeNull();
    assertNoNaNGeometry(junctionMesh!.geometry, 'WiredIntersectionDeck');

    // 3. TransitWalkabilitySystem wired A* + multi-source Dijkstra + BRT stop report
    const scene = new THREE.Scene();
    const transit = new TransitWalkabilitySystem(scene);
    const mockRoadMgr = { graph } as any;
    const mockBuildings = new Map([
      ['b1', { id: 'b1', category: 'residential', position: new THREE.Vector3(10, 0, 10) }],
      ['b2', { id: 'b2', category: 'commercial', position: new THREE.Vector3(-12, 0, -10) }],
      ['b3', { id: 'b3', category: 'civic', position: new THREE.Vector3(18, 0, -8) }],
    ]);
    const mockBldMgr = {
      buildings: mockBuildings,
    } as any;
    const report = transit.rebuildTransitNetwork(mockRoadMgr, mockBldMgr);
    expect(report.stopCount).toBeGreaterThanOrEqual(2);
    expect(report.transitCoveragePct).toBe(100);
    expect(report.walkabilityScore).toBeGreaterThan(0);
    expect(Number.isFinite(report.routeLengthM)).toBe(true);
  });

  it('Phase 3: FloraGeometryKernel + AgentMeshKernel + wired AestheticLandscape, Vehicle & Pedestrian builders', () => {
    const matLib = MaterialLibrary.getInstance();

    // 1. Coconut Palm & Highland Pine via AestheticLandscapeBuilder backed by FloraGeometryKernel
    const palmGroup = AestheticLandscapeBuilder.buildMesh(
      { id: 'palm_wasm', type: 'tree_coconut_palm', position: new THREE.Vector3(), rotationY: 0, radius: 2.8 },
      matLib
    );
    expect(palmGroup.children.length).toBe(2);
    const palmBox = new THREE.Box3().setFromObject(palmGroup);
    expect(palmBox.min.y).toBeCloseTo(-0.25, 2);
    expect(palmBox.max.y).toBeGreaterThan(5.5);
    const palmCanopy = palmGroup.getObjectByName('CoconutPalmCanopy') as THREE.Mesh;
    assertNoNaNGeometry(palmCanopy.geometry, 'CoconutPalmCanopy');
    const canopyBox = new THREE.Box3().setFromObject(palmCanopy);
    expect(canopyBox.max.z).toBeGreaterThan(1.5);

    const pineGroup = AestheticLandscapeBuilder.buildMesh(
      { id: 'pine_wasm', type: 'tree_highland_pine', position: new THREE.Vector3(), rotationY: 0, radius: 2.4 },
      matLib
    );
    expect(pineGroup.children.length).toBe(2);
    const pineBox = new THREE.Box3().setFromObject(pineGroup);
    expect(pineBox.min.y).toBeCloseTo(-0.35, 2);
    expect(pineBox.max.y).toBeCloseTo(8.5, 1);

    // 2. All 4 vehicle archetypes via ProceduralVehicleBuilder backed by AgentMeshKernel
    ProceduralVehicleBuilder.disposeCache();
    const archetypes: VehicleArchetype[] = ['hatchback', 'mpv', 'sedan', 'shuttle'];
    for (const arch of archetypes) {
      const bundle = ProceduralVehicleBuilder.getArchetype(arch);
      assertNoNaNGeometry(bundle.bodyGeo, `${arch}.body`);
      assertNoNaNGeometry(bundle.glassGeo, `${arch}.glass`);
      assertNoNaNGeometry(bundle.trimWheelGeo, `${arch}.trimWheel`);
      assertNoNaNGeometry(bundle.rimGeo, `${arch}.rim`);
      assertNoNaNGeometry(bundle.lightsGeo, `${arch}.lights`);
      assertNoNaNGeometry(bundle.shadowGeo, `${arch}.shadow`);

      bundle.trimWheelGeo.computeBoundingBox();
      expect(bundle.trimWheelGeo.boundingBox!.min.y).toBeGreaterThanOrEqual(-0.03);
      expect(bundle.trimWheelGeo.boundingBox!.min.y).toBeLessThanOrEqual(0.03);

      bundle.shadowGeo.computeBoundingBox();
      expect(bundle.shadowGeo.boundingBox!.min.y).toBeCloseTo(0.025, 3);

      const rimCol = bundle.rimGeo.getAttribute('color');
      expect(rimCol).toBeDefined();
      for (let v = 0; v < rimCol.count; v++) {
        const isPureWhite = rimCol.getX(v) > 0.95 && rimCol.getY(v) > 0.95 && rimCol.getZ(v) > 0.95;
        expect(isPureWhite).toBe(false);
      }
    }

    // 3. Articulated NPC parts + umbrella via ProceduralPedestrianBuilder backed by AgentMeshKernel
    ProceduralPedestrianBuilder.disposeCache();
    const pedParts = ProceduralPedestrianBuilder.getArticulatedGeometries();
    const umbGeo = ProceduralPedestrianBuilder.getUmbrellaGeometry();
    for (const g of [
      pedParts.torsoHeadGeo,
      pedParts.upperArmGeo,
      pedParts.forearmGeo,
      pedParts.armGeo,
      pedParts.thighGeo,
      pedParts.calfShoeGeo,
      umbGeo,
    ]) {
      assertNoNaNGeometry(g, 'PedestrianPart');
      expect(g.getAttribute('color')).toBeDefined();
      expect(g.getAttribute('aTintMask')).toBeDefined();
    }
    pedParts.torsoHeadGeo.computeBoundingBox();
    expect(pedParts.torsoHeadGeo.boundingBox!.max.y).toBeGreaterThan(0.78);
    expect(pedParts.torsoHeadGeo.boundingBox!.max.y).toBeLessThan(0.86);

    pedParts.calfShoeGeo.computeBoundingBox();
    expect(pedParts.calfShoeGeo.boundingBox!.min.y).toBeCloseTo(-0.44, 2);
  });

  it('benchmarks C++20/WASM procedural kernels under tight latency budget', () => {
    const core = WasmCoreBridge.getShared()!;
    const ex = core.exports;
    const t0 = performance.now();
    for (let i = 0; i < 10; i++) {
      ex.bld_build_roof_typology(0, 10, 10, 3.2, 3.4, 0, 0.18);
      ex.flora_geo_build_coconut_palm(2.8);
      ex.flora_geo_build_highland_pine(2.4, 1);
      ex.agent_mesh_build_vehicle_part(1, 0);
      ex.agent_mesh_build_pedestrian_part(0);
    }
    const elapsedMs = performance.now() - t0;
    expect(elapsedMs).toBeLessThan(200);
  });
});
