import { describe, it, expect, beforeAll } from 'vitest';
import * as THREE from 'three';
import fs from 'node:fs';
import path from 'node:path';
import { WasmCoreBridge } from '../src/wasm/WasmCoreBridge';
import { InteriorInteractiveSystem } from '../src/buildings/InteriorInteractiveSystem';
import { PrefabMeshBuilder } from '../src/buildings/PrefabMeshBuilder';
import { CustomBuildingMeshBuilder } from '../src/buildings/CustomBuildingMeshBuilder';
import { AestheticLandscapeBuilder } from '../src/world/AestheticLandscapeBuilder';
import { AutoZoningService } from '../src/zones/AutoZoningService';
import { RoadGeometryBuilder } from '../src/roads/RoadGeometryBuilder';
import { WeatherSystem } from '../src/world/WeatherSystem';
import { RoofEquipmentBuilder } from '../src/buildings/builders/RoofEquipmentBuilder';
import { InteriorLayoutFactory } from '../src/buildings/InteriorLayoutFactory';
import { RoofMeshBuilder } from '../src/buildings/builders/RoofMeshBuilder';
import { ProceduralAudio } from '../src/audio/ProceduralAudio';
import { ProceduralTextureGen } from '../src/materials/ProceduralTextureGen';
import { ConstructionAnimator } from '../src/core/ConstructionAnimator';
import { FirstPersonController } from '../src/core/engine/FirstPersonController';
import { CitySerializer } from '../src/io/CitySerializer';
import { LotManager } from '../src/zones/LotManager';
import { RoadManager } from '../src/roads/RoadManager';
import { BuildingCatalogRegistry } from '../src/buildings/BuildingCatalogRegistry';
import { BuildingGizmoManager } from '../src/core/engine/BuildingGizmoManager';
import { SolarAnalyzer } from '../src/analysis/SolarAnalyzer';
import { generateErodedTerrainViaWasm } from '../src/world/MapCustomGenerator';
import { LightingSystem } from '../src/core/engine/LightingSystem';
import { CityScoreAnalyzer } from '../src/analysis/CityScoreAnalyzer';
import { LandscapeManager } from '../src/world/LandscapeManager';
import { BuildingManager } from '../src/buildings/BuildingManager';
import { evaluateWindFieldViaWasm } from '../src/materials/WindShader';
import { AmbientTrafficSystem } from '../src/simulation/AmbientTrafficSystem';
import { AmbientPedestrianSystem } from '../src/simulation/AmbientPedestrianSystem';
import { CameraController } from '../src/core/engine/CameraController';
import { ThermalVentilationAnalyzer } from '../src/analysis/ThermalVentilationAnalyzer';
import { RiverManager } from '../src/world/RiverManager';

function assertFiniteGroup(group: THREE.Group, label: string): void {
  let meshCount = 0;
  group.traverse((obj) => {
    if (obj instanceof THREE.Mesh && obj.geometry instanceof THREE.BufferGeometry) {
      const pos = obj.geometry.getAttribute('position');
      expect(pos, `${label} mesh missing position`).toBeDefined();
      expect(pos.count, `${label} mesh has 0 vertices`).toBeGreaterThan(0);
      const arr = pos.array as Float32Array;
      for (let i = 0; i < arr.length; i++) {
        expect(Number.isFinite(arr[i]), `${label} non-finite vertex`).toBe(true);
      }
      meshCount++;
    }
  });
  expect(meshCount, `${label} emitted zero meshes`).toBeGreaterThan(0);
}

describe('Arscity C++20/WASM Wave 2-4 Parity & 15%+ Expansion Suite', () => {
  beforeAll(() => {
    const wasmPath = path.resolve(process.cwd(), 'public', 'wasm', 'arscity_core.wasm');
    const bytes = fs.readFileSync(wasmPath);
    const ok = WasmCoreBridge.initFromBytes(bytes);
    expect(ok).toBe(true);
  });

  it('preserves ABI version 560, SIMD128 enabled, and v8.5 pooled interior ceiling light budget (MAX_ACTIVE_CEILING_LIGHTS=3)', () => {
    const core = WasmCoreBridge.getShared()!;
    expect(core).toBeTruthy();
    expect(core.version).toBe(560);
    expect(core.simd128).toBe(true);
    expect(InteriorInteractiveSystem.MAX_ACTIVE_CEILING_LIGHTS).toBe(3);
  });

  it('Wave 2 Kernels (8/8): interior geo, furniture, tectonic roster, hydrology, streetscape, spatial cull, microclimate, structural', () => {
    const core = WasmCoreBridge.getShared()!;
    const ex = core.exports;

    const roomIdx = ex.int_geo_build_room_shell(8.0, 6.0, 0.35, 3.0, 0.05, 0.08, 1);
    expect(roomIdx).toBeGreaterThan(36);
    expect(ex.int_geo_vert_count()).toBeGreaterThan(16);

    const sofaIdx = ex.furn_geo_build_archetype(1, 2.1, 0.88, 0.85);
    expect(sofaIdx).toBeGreaterThan(24);

    const rostIdx = ex.tect_geo_build_roster(4.0, 2.5, 0.16, 4, 3, 0);
    expect(rostIdx).toBeGreaterThan(12);

    const lakeIdx = ex.hydro_mesh_build_lake_disc(14.0, 14.0, 0.4, 18, 3);
    expect(lakeIdx).toBeGreaterThan(24);

    const lampIdx = ex.prop_geo_build(0);
    expect(lampIdx).toBeGreaterThan(18);

    // Spatial culling batch: 1 object inside interior cutoff, 1 far beyond interior range
    const px = core.f32View(ex.cull_batch_pos_x_ptr(), 2);
    const py = core.f32View(ex.cull_batch_pos_y_ptr(), 2);
    const pz = core.f32View(ex.cull_batch_pos_z_ptr(), 2);
    px[0] = 0; py[0] = 0; pz[0] = 0;
    px[1] = 0; py[1] = 0; pz[1] = 220;
    const vis = ex.cull_batch_classify_buildings(2, 0, 5, 55, 20, 0, -1);
    const intMask = core.u8View(ex.cull_batch_out_int_mask_ptr(), 2);
    expect(vis).toBeGreaterThanOrEqual(1);
    expect(intMask[0]).toBe(1);
    expect(intMask[1]).toBe(0);

    // Microclimate & acoustic + Hydro runoff & structural checker
    ex.micro_env_reset();
    ex.micro_env_add_building(0, 0, 5, 4, 9.6, 3, 55, 3, 0);
    const qx = core.f32View(ex.micro_env_query_x_ptr(), 1);
    const qz = core.f32View(ex.micro_env_query_z_ptr(), 1);
    qx[0] = 10; qz[0] = 10;
    const evalN = ex.micro_env_eval_thermal(1, 29.0, 0.45, 1.2, 0.9, 25, 22, 30);
    expect(evalN).toBe(1);
    const temp = core.f32View(ex.micro_env_out_temp_ptr(), 1)[0];
    expect(Number.isFinite(temp)).toBe(true);
    expect(temp).toBeGreaterThan(20.0);

    ex.runoff_struct_reset_runoff();
    ex.runoff_struct_add_lot(0, 0, 14, 14, 150, 12, 0, 0, 0);
    const lotN = ex.runoff_struct_eval_lots(80.0, 1.0);
    expect(lotN).toBe(1);
    const puddleIntensity = core.f32View(ex.runoff_struct_out_puddle_ptr(), 1)[0];
    expect(puddleIntensity).toBeGreaterThan(0);

    ex.runoff_struct_reset_structural();
    ex.runoff_struct_add_building(10, 10, 8, 3.2, 1.2, 0, 1, 1);
    const meanScore = ex.runoff_struct_eval_structural(12, 3.5, 4.0, 2.5);
    expect(meanScore).toBeGreaterThan(0);
    expect(meanScore).toBeLessThanOrEqual(100);
    expect(core.u32View(ex.runoff_struct_out_flags_ptr(), 1)[0]).toBeGreaterThan(0);
  });

  it('Wave 3 Kernels (6/6): prefab archetypes, custom CAD, placemaking, district subdiv, bridge viaduct, atmosphere', () => {
    const prefabGroup = PrefabMeshBuilder.buildArchetypeShellViaWasm(1, 10, 8, 2, 3.2)!;
    expect(prefabGroup).toBeTruthy();
    assertFiniteGroup(prefabGroup, 'PrefabArchetypeShellViaWasm');

    const cadGroup = CustomBuildingMeshBuilder.buildCustomVolumeViaWasm(
      [
        { x: -6, z: -5 },
        { x: 6, z: -5 },
        { x: 6, z: 0 },
        { x: 1, z: 0 },
        { x: 1, z: 5 },
        { x: -6, z: 5 },
      ],
      0,
      3.4,
      0.20,
      true
    )!;
    expect(cadGroup).toBeTruthy();
    assertFiniteGroup(cadGroup, 'CustomVolumeViaWasm');

    const placeGroup = AestheticLandscapeBuilder.buildPlacemakingViaWasm(5, 1.2)!;
    expect(placeGroup).toBeTruthy();
    assertFiniteGroup(placeGroup, 'PlacemakingViaWasm');
    const placeBox = new THREE.Box3().setFromObject(placeGroup);
    expect(placeBox.min.y).toBeGreaterThanOrEqual(-0.04);
    expect(placeBox.min.y).toBeLessThanOrEqual(0.04);

    const subdiv = AutoZoningService.subdivideBlockViaWasm(
      [
        { x: -45, z: -45 },
        { x: 45, z: -45 },
        { x: 45, z: 45 },
        { x: -45, z: 45 },
      ],
      'cul_de_sac',
      'roomy',
      'standard',
      8.0
    )!;
    expect(subdiv).toBeTruthy();
    expect(subdiv.culDeSacCount).toBeLessThanOrEqual(1);
    expect(subdiv.lots.length).toBeGreaterThan(0);
    expect(subdiv.fences.length).toBeGreaterThan(0);

    const bridgeSamples = [];
    for (let i = 0; i < 20; i++) {
      const t = i / 19;
      bridgeSamples.push({
        x: -50 + t * 100,
        y: i >= 3 && i <= 16 ? 8.5 : 1.0,
        z: 0,
        nx: 0,
        nz: 1,
        dist: t * 100,
        isBridge: i >= 3 && i <= 16,
      });
    }
    const bridgeRes = RoadGeometryBuilder.buildBridgeSuperstructureViaWasm(bridgeSamples, 5.2, 0.25, 0.85, 22, false)!;
    expect(bridgeRes).toBeTruthy();
    expect(bridgeRes.pierCount).toBeGreaterThanOrEqual(2);
    expect(bridgeRes.geometry.getAttribute('position').count).toBeGreaterThan(20);

    const dryAtmo = WeatherSystem.evaluateAtmosphereViaWasm(12.0, 0, false, 0.016, 0.0)!;
    expect(dryAtmo).toBeTruthy();
    expect(dryAtmo.asphaltRoughness).toBeGreaterThanOrEqual(0.90);
    expect(dryAtmo.fogRgb[0]).toBeCloseTo(dryAtmo.horizonRgb[0], 4);
    expect(dryAtmo.fogRgb[1]).toBeCloseTo(dryAtmo.horizonRgb[1], 4);
    expect(dryAtmo.fogRgb[2]).toBeCloseTo(dryAtmo.horizonRgb[2], 4);

    const nightAtmo = WeatherSystem.evaluateAtmosphereViaWasm(20.0, 5, true, 4.0, 0.0)!;
    expect(nightAtmo.nightGlowFactor).toBe(1.0);
    expect(nightAtmo.wetnessFactor).toBeCloseTo(1.0, 3);
    expect(nightAtmo.asphaltRoughness).toBeLessThan(0.35);
  });

  it('Wave 4 Phase G & H Kernels: roof equipment, interior floorplan solver, roofs, audio DSP, PBR atlas, spring & FP solver', () => {
    const eqRes = RoofEquipmentBuilder.buildRoofEquipmentViaWasm(6, 16, 14, 9.6, 42)!;
    expect(eqRes).toBeTruthy();
    expect(eqRes.unitCount).toBeGreaterThanOrEqual(4);
    expect(eqRes.geometry.getAttribute('position').count).toBeGreaterThan(40);

    const fp = InteriorLayoutFactory.solveFloorplanViaWasm(2, 14, 12, 0, 3.2, 0, 11)!;
    expect(fp).toBeTruthy();
    expect(fp.rooms.length).toBeGreaterThanOrEqual(3);
    expect(fp.items.length).toBeGreaterThanOrEqual(2);
    expect(fp.minCorridorWidth).toBeGreaterThanOrEqual(1.1);

    const roofRes = RoofMeshBuilder.buildRoofGeometryViaWasm(0, 10, 8, 6.4, 0.85, 30, 0)!;
    expect(roofRes).toBeTruthy();
    expect(roofRes.peakY).toBeGreaterThan(8.0);
    expect(roofRes.geometry.getAttribute('position').count).toBeGreaterThan(20);

    const pcm = ProceduralAudio.synthesizePcmBufferViaWasm(0, 1024, 44100, 0.9, 1.5, 99)!;
    expect(pcm).toBeTruthy();
    expect(pcm.left.length).toBe(1024);
    expect(pcm.peak).toBeLessThanOrEqual(1.0);
    expect(pcm.rms).toBeGreaterThan(0.001);

    const pbrDry = ProceduralTextureGen.generateArchitecturalTextureViaWasm(6, 64, 0.0, 404)!;
    expect(pbrDry).toBeTruthy();
    expect(pbrDry.dim).toBe(64);
    expect(pbrDry.minRoughness).toBeGreaterThanOrEqual(0.895);

    const springs = ConstructionAnimator.stepSpringBatchViaWasm(
      [
        { pos: 0, vel: 0, target: 1, stiffness: 200, damping: 24 },
        { pos: 2, vel: 0, target: 0, stiffness: 180, damping: 20 },
      ],
      0.016
    )!;
    expect(springs).toBeTruthy();
    expect(springs.pos[0]).toBeGreaterThan(0);

    const fpStep = FirstPersonController.solveFpMovementViaWasm({
      x: 0,
      y: 1.68,
      z: 3.1,
      velY: 0,
      heading: 0,
      speed: 0,
      wishFwd: 1,
      wishRight: 0,
      wishSteer: 0,
      dtSec: 0.05,
      obbs: [{ cx: 0, cz: 5, halfW: 4, halfD: 2, yaw: 0, minY: 0, maxY: 6 }],
    })!;
    expect(fpStep).toBeTruthy();
    expect(fpStep.collided).toBe(true);
    expect(fpStep.z).toBeLessThanOrEqual(3.05);
  });

  it('Wave 4 Phase I & J Kernels: binary codec, batch lots, splines, catalog, gizmo SAT, solar score & hydraulic erosion', () => {
    const core = WasmCoreBridge.getShared()!;
    core.exports.terrain_configure(400, 32);
    core.exports.terrain_apply_geographic_preset(0);

    const snap = CitySerializer.encodeSnapshotBinaryViaWasm({
      mapSize: 800,
      geoPreset: 2,
      atmoPreset: 1,
      hourWib: 15.5,
      nodes: [
        { x: -20, y: 1, z: 0 },
        { x: 20, y: 1, z: 0 },
      ],
      edges: [{ start: 0, end: 1, typeCode: 1 }],
      buildings: [{ x: 0, y: 1, z: 12, yaw: 0, w: 8, d: 10, floors: 2, hash: 0x1001 }],
      lots: [{ cx: 0, cz: 12, w: 16, d: 20, zoneCode: 0 }],
    })!;
    expect(snap).toBeTruthy();
    const decoded = CitySerializer.decodeSnapshotBinaryViaWasm(snap.payload)!;
    expect(decoded.valid).toBe(true);
    expect(decoded.mapSize).toBeCloseTo(800, 1);
    expect(decoded.nodeCount).toBe(2);
    expect(decoded.buildingCount).toBe(1);

    // Tamper 1 byte -> checksum MUST reject
    const tampered = new Uint8Array(snap.payload);
    tampered[10] ^= 0x10;
    const tamperedDecoded = CitySerializer.decodeSnapshotBinaryViaWasm(tampered)!;
    expect(tamperedDecoded.valid).toBe(false);

    const lotRes = LotManager.evaluateLotsBatchViaWasm(
      [{ cx: 0, cz: 0, w: 18, d: 22, maxKdb: 60, maxKlb: 1.5, minKdh: 25, maxFloors: 3 }],
      [{ cx: 0, cz: 0, w: 8, d: 9, floors: 2 }]
    )!;
    expect(lotRes).toBeTruthy();
    expect(lotRes.compliantCount).toBe(1);
    expect(lotRes.results[0].violationMask).toBe(0);

    const spline = RoadManager.sampleRoadSplineViaWasm(
      [
        { x: -40, z: 0 },
        { x: 0, z: 15 },
        { x: 40, z: 0 },
      ],
      24,
      0.0,
      true
    )!;
    expect(spline).toBeTruthy();
    expect(spline.points.length).toBe(24);
    expect(spline.totalLength).toBeGreaterThan(80);

    const matches = BuildingCatalogRegistry.matchCatalogForLotViaWasm(14, 20, 1, 60, 1.5, 3, 5)!;
    expect(matches).toBeTruthy();
    expect(matches.length).toBeGreaterThan(0);

    const snapSat = BuildingGizmoManager.solveGizmoSnapViaWasm({
      candX: 0,
      candZ: 10.7,
      candYaw: 0.2,
      candHalfW: 4,
      candHalfD: 4,
      setbackM: 3,
      snapThresholdM: 2,
      edges: [{ ax: -50, az: 0, bx: 50, bz: 0, halfW: 4 }],
      obbs: [{ cx: 0, cz: 11.2, halfW: 4, halfD: 4, yaw: 0 }],
    })!;
    expect(snapSat).toBeTruthy();
    expect(snapSat.didSnap).toBe(true);
    expect(snapSat.satCollided).toBe(true);

    const solarRes = SolarAnalyzer.evaluateSolarAndScoreViaWasm({
      hourWib: 12.0,
      dayOfYear: 80,
      buildings: [
        { cx: 0, cz: 0, w: 10, d: 8, height: 9 },
        { cx: 16, cz: 0, w: 10, d: 8, height: 9 },
      ],
    })!;
    expect(solarRes).toBeTruthy();
    expect(solarRes.solarAltDeg).toBeGreaterThan(70);
    expect(solarRes.cityScore).toBeGreaterThan(50);

    const eroded = generateErodedTerrainViaWasm(2, 800, 2026)!;
    expect(eroded).toBeTruthy();
    expect(eroded.vertCount).toBe(33 * 33);
    expect(eroded.maxH).toBeGreaterThan(eroded.minH);
  });

  it('Wave 4 Phase K Kernels: sky lighting & horizon-safe stars, city economy, biome scatter & curtain wall', () => {
    const core = WasmCoreBridge.getShared()!;
    core.exports.terrain_configure(400, 32);
    core.exports.terrain_apply_geographic_preset(3); // Mountain preset for lowland & slope coverage

    const skyNight = LightingSystem.evaluateSkyLightingViaWasm(21.0, false, 0.0, 128)!;
    expect(skyNight).toBeTruthy();
    expect(skyNight.windowGlowFactor).toBe(1.0);
    expect(skyNight.starVisibility).toBeGreaterThan(0.9);
    expect(skyNight.starsYMin).toBeGreaterThanOrEqual(1200 * 0.155);

    const econ = CityScoreAnalyzer.evaluateCityEconomyViaWasm({
      buildings: [
        { x: 0, z: 0, footprintM2: 120, floors: 2, zoneClass: 0 },
        { x: 50, z: 20, footprintM2: 300, floors: 4, zoneClass: 1 },
      ],
      stops: [{ x: 20, z: 10 }],
      cityGreenKdhPct: 35,
      renewableSolarKwhYr: 50000,
    })!;
    expect(econ).toBeTruthy();
    expect(econ.totalCapexIdrM).toBeGreaterThan(1000);
    expect(econ.transitCoveragePct).toBeCloseTo(100, 1);

    const flora = LandscapeManager.scatterBiomePoissonViaWasm({
      minX: -160,
      maxX: 160,
      minZ: -160,
      maxZ: 160,
      maxTrees: 80,
      roads: [{ ax: -200, az: 0, bx: 200, bz: 0, halfW: 5 }],
      obbs: [{ cx: 0, cz: 30, halfW: 12, halfD: 12, yaw: 0 }],
    })!;
    expect(Array.isArray(flora)).toBe(true);
    for (const p of flora) {
      expect(p.y).toBeGreaterThanOrEqual(0.25);
      expect(Math.abs(p.z)).toBeGreaterThanOrEqual(7.0);
    }

    const cw = BuildingManager.buildCurtainWallViaWasm(16, 12, 5, 3.4, 0.5, true, 77)!;
    expect(cw).toBeTruthy();
    expect(cw.vertCount).toBeGreaterThan(100);
    expect(cw.geometry.groups.length).toBe(4);
  });

  it('Wave 4 Phase L Kernels: wind sway, signal FSM, crowd flow, photo optics, SNI OTTV & coastal waves', () => {
    const windRes = evaluateWindFieldViaWasm({
      trees: [
        { x: 15, z: 0, h: 9, species: 0 },
        { x: 40, z: 12, h: 11, species: 1 },
      ],
      buildings: [{ cx: 0, cz: 0, w: 12, d: 10, h: 14 }],
      timeSec: 3.1,
      baseWindMs: 5.0,
    })!;
    expect(windRes).toBeTruthy();
    expect(windRes.bendX.length).toBe(2);
    expect(windRes.meanSpeedMs).toBeGreaterThan(2);

    const sigRes = AmbientTrafficSystem.stepTrafficSignalsViaWasm(
      [{ x: 0, z: 0, nsDur: 16, ewDur: 14, queueNs: 1, queueEw: 2, queuePed: 2 }],
      2.5
    )!;
    expect(sigRes).toBeTruthy();
    expect(sigRes.phases[0]).toBe(0);

    const crowdRes = AmbientPedestrianSystem.solveCrowdFlowViaWasm({
      agents: [
        { x: -20, z: 4 },
        { x: -19.5, z: 4.1 },
      ],
      goals: [{ x: 30, z: 0, weight: 2.0 }],
      obstacles: [{ cx: 0, cz: 0, hw: 8, hd: 8 }],
    })!;
    expect(crowdRes).toBeTruthy();
    expect(crowdRes.steerX.length).toBe(2);
    expect(crowdRes.meanFlowSpeed).toBeGreaterThan(0.1);

    const optWide = CameraController.computePhotoOpticsViaWasm({ focalMm: 24, fStop: 8, focusDistM: 30 })!;
    const optTele = CameraController.computePhotoOpticsViaWasm({ focalMm: 85, fStop: 2.8, focusDistM: 12 })!;
    expect(optWide.fovVerticalDeg).toBeGreaterThan(optTele.fovVerticalDeg * 2);
    expect(optTele.exportW).toBe(3840);

    const ottvRes = ThermalVentilationAnalyzer.evaluateOttvBatchViaWasm({
      buildings: [
        { w: 10, d: 8, floors: 2, wwr: 0.22, sc: 0.30, wallU: 1.8 },
        { w: 16, d: 14, floors: 6, wwr: 0.80, sc: 0.85, wallU: 2.8 },
      ],
    })!;
    expect(ottvRes).toBeTruthy();
    expect(ottvRes.compliantCount).toBe(1);
    expect(ottvRes.ottvWm2[0]).toBeLessThanOrEqual(35);

    const waveRes = RiverManager.sampleCoastalWavesViaWasm({
      pointsXZ: [
        { x: 0, z: 120 },
        { x: 20, z: -80 },
      ],
      timeSec: 5.0,
      windMs: 7.5,
      useTerrain: true,
    })!;
    expect(waveRes).toBeTruthy();
    expect(waveRes.waveY.length).toBe(2);
    expect(Number.isFinite(waveRes.maxCrestM)).toBe(true);
  });

  it('meets sub-millisecond performance target across Wave 2-4 WASM kernels', () => {
    const core = WasmCoreBridge.getShared()!;
    const ex = core.exports;
    const t0 = performance.now();
    for (let i = 0; i < 50; i++) {
      ex.atmo_wx_eval_state(12 + (i % 10), i % 6, 0, 0.016, 0);
      ex.lot_eval_run();
      ex.cat_param_match(14, 20, 1, 60, 1.5, 3, 5);
    }
    const elapsedMs = performance.now() - t0;
    expect(elapsedMs).toBeLessThan(150);
  });
});
