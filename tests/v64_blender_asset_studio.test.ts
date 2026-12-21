import { describe, it, expect, afterEach } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import * as THREE from 'three';
import { blenderAssetManager } from '../src/assets/BlenderAssetManager';
import { InstancedWorldBatcher } from '../src/world/InstancedWorldBatcher';
import { AmbientTrafficSystem } from '../src/simulation/AmbientTrafficSystem';
import { createStandaloneVehicleVisual } from '../src/simulation/DrivableVehicleController';
import { AmbientPedestrianSystem } from '../src/simulation/AmbientPedestrianSystem';
import { LandscapeManager } from '../src/world/LandscapeManager';
import { RoadPropPlacer } from '../src/roads/RoadPropPlacer';
import { RoadGraph } from '../src/roads/RoadGraph';
import { FirstPersonFurnitureBuilder } from '../src/buildings/FirstPersonFurnitureCatalog';
import { BuildingManager } from '../src/buildings/BuildingManager';
import { Engine } from '../src/core/engine/Engine';

const ROOT = process.cwd();

afterEach(async () => {
  await blenderAssetManager.resetSlotToProcedural('vehicles', 'mpv');
  await blenderAssetManager.resetSlotToProcedural('npcs', 'pedestrian_casual');
  await blenderAssetManager.resetSlotToProcedural('trees', 'tree_rain');
  await blenderAssetManager.resetSlotToProcedural('props', 'bench');
  await blenderAssetManager.resetSlotToProcedural('furniture', 'sofa_l');
  await blenderAssetManager.resetSlotToProcedural('buildings', 'house_36');
});

describe('Arscity v6.4 — Blender 3D Asset Studio & Full .GLB Live Pipeline', () => {
  it('aligns manifest.json to exact real catalog IDs across all 6 categories', () => {
    const manifest = JSON.parse(
      fs.readFileSync(path.join(ROOT, 'public/models/manifest.json'), 'utf8')
    );
    expect(manifest.categories.vehicles.compact_scooter).toBeDefined();
    expect(manifest.categories.vehicles.maxi_scooter).toBeDefined();
    expect(manifest.categories.npcs.pedestrian_casual).toBeDefined();
    expect(manifest.categories.trees.tree_tabebuya_pink).toBeDefined();
    expect(manifest.categories.props.street_lamp).toBeDefined();
    expect(manifest.categories.furniture.sofa_l).toBeDefined();
    expect(manifest.categories.furniture.bed_king).toBeDefined();
    expect(manifest.categories.buildings.house_36).toBeDefined();
    expect(manifest.categories.buildings.ruko_3fl).toBeDefined();
    expect(manifest.categories.buildings.cafe_joglo_kopi).toBeDefined();
  });

  it('supports calibration (Auto-Fit, Yaw, Scale), manifest export, emissive light tagging & foliage wind shader', async () => {
    const carGroup = new THREE.Group();
    const body = new THREE.Mesh(
      new THREE.BoxGeometry(1, 1, 2),
      new THREE.MeshStandardMaterial({ name: 'CarPaint_Red', color: 0x991b1b, roughness: 0.25, metalness: 0.2 })
    );
    body.name = 'CarBody';
    const lamp = new THREE.Mesh(
      new THREE.BoxGeometry(0.4, 0.2, 0.1),
      new THREE.MeshStandardMaterial({ name: 'Headlight_LED', color: 0xffffff })
    );
    lamp.name = 'HeadlightMesh';
    lamp.position.set(0, 0.2, 1.0);
    carGroup.add(body, lamp);

    const meta = blenderAssetManager.registerSyntheticOverrideForTest('vehicles', 'mpv', carGroup, {
      fileName: 'custom_mpv.glb',
      calibration: { yawDeg: 90, scaleMultiplier: 1.0, autoFit: true },
    });
    expect(meta.triangleCount).toBeGreaterThan(0);
    expect(meta.materialCount).toBe(2);

    const parts = blenderAssetManager.getCalibratedInstancedParts('vehicles', 'mpv');
    expect(parts).not.toBeNull();
    expect(parts!.length).toBe(2);
    expect(parts!.some((p) => p.isEmissiveLight)).toBe(true);

    // Exported manifest JSON should contain the drop-in path and calibration
    const exported = JSON.parse(blenderAssetManager.exportUpdatedManifestJson());
    expect(exported.categories.vehicles.mpv.path).toBe('/models/vehicles/mpv.glb');
    expect(exported.categories.vehicles.mpv.calibration.yawDeg).toBe(90);

    // Foliage wind shader auto-injection for tree overrides
    const treeGroup = new THREE.Group();
    const trunk = new THREE.Mesh(
      new THREE.CylinderGeometry(0.2, 0.3, 2, 6),
      new THREE.MeshStandardMaterial({ name: 'BarkMat', color: 0x6b4f3a })
    );
    const leaves = new THREE.Mesh(
      new THREE.PlaneGeometry(2, 2),
      new THREE.MeshStandardMaterial({ name: 'PalmLeaves', color: 0x3a6b4e, transparent: true })
    );
    leaves.position.y = 3;
    treeGroup.add(trunk, leaves);
    blenderAssetManager.registerSyntheticOverrideForTest('trees', 'tree_rain', treeGroup);

    const treeParts = blenderAssetManager.getCalibratedInstancedParts('trees', 'tree_rain', {
      applyTreeWind: true,
    });
    expect(treeParts).not.toBeNull();
    const foliagePart = treeParts!.find((p) => p.isFoliage);
    expect(foliagePart).toBeDefined();
    expect(foliagePart!.material.userData?.hasWindShader).toBe(true);
  });

  it('InstancedWorldBatcher.replaceSpecies swaps live geometry & material while preserving transforms', () => {
    const parent = new THREE.Group();
    const batcher = new InstancedWorldBatcher(parent, 'TestBatcher');
    const g1 = new THREE.BoxGeometry(1, 1, 1);
    const m1 = new THREE.MeshStandardMaterial({ color: 0x112233 });
    batcher.registerSpecies('tree_test', [{ name: 'trunk', geometry: g1, material: m1 }], 8);

    const mat = new THREE.Matrix4().makeTranslation(12, 3, -7);
    batcher.upsertInstance('t1', 'tree_test', mat);

    const g2 = new THREE.CylinderGeometry(0.5, 0.5, 4, 8);
    const m2 = new THREE.MeshStandardMaterial({ color: 0x44aa55 });
    expect(batcher.replaceSpecies('tree_test', [{ name: 'custom_mesh', geometry: g2, material: m2 }])).toBe(true);

    const stats = batcher.getStats();
    expect(stats.totalInstances).toBe(1);
    expect(stats.buckets.tree_test.drawCalls).toBe(1);

    const bbox = batcher.getInstanceBoundingBox('t1');
    expect(bbox).not.toBeNull();
    expect(bbox!.min.x).toBeCloseTo(11.5, 2);
    expect(bbox!.min.z).toBeCloseTo(-7.5, 2);

    batcher.dispose();
    g1.dispose();
    g2.dispose();
    m1.dispose();
    m2.dispose();
  });

  it('applies multi-material custom vehicle override to traffic, parked lots & standalone driving visual, then resets cleanly', async () => {
    const scene = new THREE.Scene();
    const graph = new RoadGraph();
    const a = graph.getOrCreateNode(new THREE.Vector3(-40, 0, 0));
    const b = graph.getOrCreateNode(new THREE.Vector3(40, 0, 0));
    graph.addEdge(a.id, b.id, 'arterial');
    const traffic = new AmbientTrafficSystem(scene, graph, null, 24);

    const carGroup = new THREE.Group();
    carGroup.add(
      new THREE.Mesh(
        new THREE.BoxGeometry(1.8, 1.4, 4.4),
        new THREE.MeshStandardMaterial({ name: 'CustomBody', color: 0x23395b })
      ),
      new THREE.Mesh(
        new THREE.BoxGeometry(1.2, 0.2, 0.1),
        new THREE.MeshStandardMaterial({ name: 'Headlight', color: 0xfff3d1 })
      )
    );
    blenderAssetManager.registerSyntheticOverrideForTest('vehicles', 'mpv', carGroup);

    expect(await traffic.tryApplyBlenderVehicleOverrides()).toBe(1);
    expect(traffic.customArchetypeMeshes.mpv?.length).toBe(2);
    expect(traffic.customLotParkedMeshes.mpv?.length).toBe(2);

    // Night lights brighten emissive headlight material
    traffic.setTimeOfDay(21.0);
    const lightEntry = traffic.customArchetypeMeshes.mpv!.find((x) => x.isEmissiveLight);
    expect(lightEntry).toBeDefined();
    expect((lightEntry!.mesh.material as THREE.MeshStandardMaterial).emissiveIntensity).toBeGreaterThan(1.0);

    // Standalone drivable vehicle visual uses calibrated Blender override
    const visual = createStandaloneVehicleVisual('mpv', 0x23395b);
    expect(visual.chassisPivot.children[0].name).toContain('BlenderAsset_vehicles_mpv');
    visual.dispose();

    // Reset reverts cleanly to procedural meshes
    await blenderAssetManager.resetSlotToProcedural('vehicles', 'mpv');
    expect(await traffic.tryApplyBlenderVehicleOverrides()).toBe(0);
    expect(traffic.customArchetypeMeshes.mpv).toBeUndefined();

    traffic.dispose();
  });

  it('runs hybrid proximity rigged LOD NPCs (<= 24 within 38m) with AnimationMixer and reverts cleanly on reset', async () => {
    const scene = new THREE.Scene();
    const graph = new RoadGraph();
    const a = graph.getOrCreateNode(new THREE.Vector3(-40, 0, 0));
    const b = graph.getOrCreateNode(new THREE.Vector3(40, 0, 0));
    graph.addEdge(a.id, b.id, 'arterial');
    const ped = new AmbientPedestrianSystem(scene, graph, null, null, 60);
    ped.rebuildAgents();

    const npc = new THREE.Group();
    const mesh = new THREE.Mesh(
      new THREE.CapsuleGeometry(0.25, 1.2, 4, 8),
      new THREE.MeshStandardMaterial({ name: 'CasualOutfit', color: 0x4a6fa5 })
    );
    mesh.position.y = 0.85;
    npc.add(mesh);

    const walkTrack = new THREE.VectorKeyframeTrack('.position', [0, 0.5, 1], [0, 0, 0, 0, 0.1, 0, 0, 0, 0]);
    const walkClip = new THREE.AnimationClip('Walk', 1.0, [walkTrack]);
    const idleClip = new THREE.AnimationClip('Idle', 1.0, [walkTrack]);

    blenderAssetManager.registerSyntheticOverrideForTest('npcs', 'pedestrian_casual', npc, {
      animations: [walkClip, idleClip],
    });
    expect(await ped.tryApplyBlenderNpcOverrides()).toBe(1);

    ped.update(0.05, new THREE.Vector3(0, 0, 0));
    const activeRigged = ped.getActiveRiggedNpcCount();
    expect(activeRigged).toBeGreaterThan(0);
    expect(activeRigged).toBeLessThanOrEqual(AmbientPedestrianSystem.MAX_RIGGED_NPCS);

    // Moving camera far away drops rigged active count to 0 cleanly
    ped.update(0.05, new THREE.Vector3(500, 0, 500));
    expect(ped.getActiveRiggedNpcCount()).toBe(0);

    await blenderAssetManager.resetSlotToProcedural('npcs', 'pedestrian_casual');
    expect(await ped.tryApplyBlenderNpcOverrides()).toBe(0);
    expect(ped.getActiveRiggedNpcCount()).toBe(0);

    ped.dispose();
  });

  it('supports live overrides & reset for trees, props, furniture, and buildings', async () => {
    const scene = new THREE.Scene();
    const land = new LandscapeManager(scene);
    const bldMgr = new BuildingManager(scene);

    // Trees
    const tree = new THREE.Group();
    tree.add(
      new THREE.Mesh(
        new THREE.CylinderGeometry(0.2, 0.3, 4, 6),
        new THREE.MeshStandardMaterial({ name: 'Trunk', color: 0x6b4f3a })
      )
    );
    blenderAssetManager.registerSyntheticOverrideForTest('trees', 'tree_rain', tree);
    expect(await land.tryApplyBlenderTreeOverrides()).toBe(1);

    // Props
    const bench = new THREE.Group();
    bench.add(
      new THREE.Mesh(
        new THREE.BoxGeometry(1.6, 0.5, 0.5),
        new THREE.MeshStandardMaterial({ name: 'BenchWood', color: 0x7c5a3a })
      )
    );
    blenderAssetManager.registerSyntheticOverrideForTest('props', 'bench', bench);
    expect(await RoadPropPlacer.tryApplyBlenderPropOverrides(null)).toBe(1);

    // Furniture
    const sofa = new THREE.Group();
    sofa.add(
      new THREE.Mesh(
        new THREE.BoxGeometry(2.4, 0.8, 1.0),
        new THREE.MeshStandardMaterial({ name: 'SofaFabric', color: 0x8da9c4 })
      )
    );
    blenderAssetManager.registerSyntheticOverrideForTest('furniture', 'sofa_l', sofa);
    const builtSofa = FirstPersonFurnitureBuilder.buildFurniture('sofa_l');
    expect(builtSofa.userData.isBlenderOverride).toBe(true);

    // Buildings
    const bld = bldMgr.addBuilding(
      {
        id: 'test_house_36',
        presetKey: 'house_36',
        name: 'Rumah Uji',
        position: new THREE.Vector3(0, 0, 0),
        rotationY: 0,
        width: 6,
        length: 8,
        floorCount: 1,
        floorHeight: 3.5,
        roofType: 'gable',
        roofOverhang: 0.6,
        wallMaterial: 'plaster',
        wallColor: '#F4F1EA',
        roofMaterial: 'terracotta',
        category: 'residential',
      } as any,
      { skipAnimation: true }
    );
    const customHouse = new THREE.Group();
    customHouse.add(
      new THREE.Mesh(
        new THREE.BoxGeometry(6, 4, 8),
        new THREE.MeshStandardMaterial({ name: 'HouseWall', color: 0xe8ecef })
      )
    );
    blenderAssetManager.registerSyntheticOverrideForTest('buildings', 'house_36', customHouse);
    expect(await bldMgr.tryApplyBlenderBuildingOverrides()).toBe(1);
    expect(bldMgr.getBuildingGroup(bld.id)?.userData.isBlenderOverride).toBe(true);

    await blenderAssetManager.resetSlotToProcedural('buildings', 'house_36');
    expect(await bldMgr.tryApplyBlenderBuildingOverrides()).toBe(0);
    expect(bldMgr.getBuildingGroup(bld.id)?.userData.isBlenderOverride).toBeFalsy();
  });

  it('fixes FirstPersonHUD horn key label to [G] and computes real water distance in Engine', () => {
    const hudSrc = fs.readFileSync(path.join(ROOT, 'src/ui/components/FirstPersonHUD.tsx'), 'utf8');
    expect(hudSrc).toContain('[G]');
    expect(hudSrc).toContain('G / L (Di Mobil)');
    expect(hudSrc).not.toContain('E / L (Di Mobil)');

    const mockEngine = {
      terrain: {
        lakeBasins: [{ x: 10, z: 0, radius: 4 }],
        getHeightAt: () => 5.0,
      },
      riverManager: { segments: new Map() },
    };
    const d = Engine.prototype.computeCameraDistanceToWaterM.call(mockEngine, new THREE.Vector3(0, 2, 0));
    expect(d).toBeCloseTo(6, 1);
  });

  it('prevents WASM rigged NPC double-rendering, updates headingYaw from delta, and isolates player vehicle light materials', async () => {
    // 1. Standalone custom vehicle must clone emissive material so source cache isn't mutated
    const cachedLampMat = new THREE.MeshStandardMaterial({ name: 'Headlight_Shared', color: 0xffffff, emissive: 0x000000, emissiveIntensity: 0 });
    const carGroup = new THREE.Group();
    carGroup.add(new THREE.Mesh(new THREE.BoxGeometry(1, 0.5, 0.2), cachedLampMat));
    blenderAssetManager.registerSyntheticOverrideForTest('vehicles', 'mpv', carGroup);

    const visual = createStandaloneVehicleVisual('mpv', 0x23395b);
    visual.setLightingState(true, false);
    expect(cachedLampMat.emissiveIntensity).toBe(0);
    visual.dispose();

    // 2. WASM pullWasmArticulatedState computes yaw from delta & zeroes rigged slots in all 7 instanced meshes
    const scene = new THREE.Scene();
    const ped = new AmbientPedestrianSystem(scene, null, null, null, 16);
    const npc = new THREE.Group();
    npc.add(new THREE.Mesh(new THREE.BoxGeometry(0.4, 1.7, 0.4), new THREE.MeshStandardMaterial({ color: 0x446688 })));
    blenderAssetManager.registerSyntheticOverrideForTest('npcs', 'pedestrian_casual', npc);
    await ped.tryApplyBlenderNpcOverrides();

    const posX = new Float32Array([5.0]);
    const posY = new Float32Array([0.0]);
    const posZ = new Float32Array([0.0]);
    const spd = new Float32Array([1.2]);
    const mats = new Float32Array(16);
    mats[0] = 1; mats[5] = 1; mats[10] = 1; mats[15] = 1;
    const mockCore = {
      exports: {
        pedestrian_agent_count: () => 1,
        pedestrian_pos_x_ptr: () => 0,
        pedestrian_pos_y_ptr: () => 0,
        pedestrian_pos_z_ptr: () => 0,
        pedestrian_cur_speed_ptr: () => 0,
        pedestrian_torso_matrices_ptr: () => 1,
        pedestrian_left_thigh_matrices_ptr: () => 1,
        pedestrian_left_calf_matrices_ptr: () => 1,
        pedestrian_right_thigh_matrices_ptr: () => 1,
        pedestrian_right_calf_matrices_ptr: () => 1,
        pedestrian_left_arm_matrices_ptr: () => 1,
        pedestrian_right_arm_matrices_ptr: () => 1,
        pedestrian_umbrella_count: () => 0,
      },
      f32View: (ptr: number) => (ptr === 1 ? mats : posX),
    };
    // Provide distinct views per ptr call
    let callIdx = 0;
    mockCore.f32View = () => {
      const idx = callIdx++;
      if (idx === 0) return posX;
      if (idx === 1) return posY;
      if (idx === 2) return posZ;
      if (idx === 3) return spd;
      return mats;
    };
    (ped as any).wasmCore = mockCore;
    (ped as any).agents = [
      {
        id: 1,
        variant: 'male_casual',
        zoneKind: 'sidewalk',
        side: 1,
        t: 0.5,
        direction: 1,
        baseWalkSpeed: 1.2,
        currentWalkSpeed: 1.2,
        heightScale: 1.0,
        lateralOffset: 0,
        position: new THREE.Vector3(4.0, 0.0, 0.0), // deltaX = +1.0 -> yaw = +PI/2
        headingYaw: 0,
        walkPhase: 0,
        pauseTimer: 0,
        nextPauseTimer: 8,
        hasUmbrella: false,
        umbrellaColor: new THREE.Color(),
        shirtColor: new THREE.Color(),
        pantsColor: new THREE.Color(),
      },
    ];
    (ped as any).lastCameraPos.set(5, 0, 0);
    (ped as any).pullWasmArticulatedState(false, 0.05);

    expect(ped.agents[0].headingYaw).toBeCloseTo(Math.PI / 2, 2);
    expect(ped.getActiveRiggedNpcCount()).toBe(1);
    const instArr = ped.torsoHeadMesh.instanceMatrix.array as Float32Array;
    expect(instArr[0]).toBe(0);
    expect(instArr[5]).toBe(0);
    expect(instArr[10]).toBe(0);
    ped.dispose();

    // 3. Git hygiene files exist
    expect(fs.existsSync(path.join(ROOT, '.gitignore'))).toBe(true);
    expect(fs.existsSync(path.join(ROOT, '.gitattributes'))).toBe(true);
  });
});
