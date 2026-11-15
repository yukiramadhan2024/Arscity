import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import * as THREE from 'three';
import { MaterialLibrary } from '../src/materials/MaterialLibrary';
import { BuildingManager } from '../src/buildings/BuildingManager';
import { BuildingInstance } from '../src/buildings/PrefabTypes';
import { FirstPersonController } from '../src/core/engine/FirstPersonController';
import { RoadGeometryBuilder } from '../src/roads/RoadGeometryBuilder';
import { RoadGraph } from '../src/roads/RoadGraph';
import { IntersectionBuilder } from '../src/roads/IntersectionBuilder';
import { RoadManager } from '../src/roads/RoadManager';
import { SectionCutManager } from '../src/analysis/SectionCutManager';
import { BuildingTool } from '../src/tools/BuildingTool';
import { RaycastManager } from '../src/core/engine/RaycastManager';
import { GridSystem } from '../src/world/GridSystem';
import { Terrain } from '../src/world/Terrain';
import { BuildingGizmoManager } from '../src/core/engine/BuildingGizmoManager';

function createMockDomElement(): HTMLElement {
  return {
    requestPointerLock: () => {},
    addEventListener: () => {},
    removeEventListener: () => {},
    getBoundingClientRect: () => ({ left: 0, top: 0, width: 1280, height: 720 }),
    style: { cursor: 'default' },
  } as unknown as HTMLElement;
}

function makeBuilding(overrides: Partial<BuildingInstance> = {}): BuildingInstance {
  return {
    id: 'bld_test_1',
    presetKey: 'office_midrise',
    name: 'Uji Arsitektur v4.13',
    category: 'office',
    position: new THREE.Vector3(0, 0, 0),
    rotationY: 0,
    width: 10,
    length: 12,
    floorCount: 2,
    floorHeight: 3.4,
    roofType: 'flat',
    roofOverhang: 1.0,
    wallMaterial: 'plaster',
    wallColor: '#f8fafc',
    roofMaterial: 'clay_tile',
    ...overrides,
  };
}

describe('Arscity v4.13 Architectural Fixes & Engineering Features', () => {
  let scene: THREE.Scene;

  beforeEach(() => {
    MaterialLibrary.getInstance().reset();
    scene = new THREE.Scene();
  });

  afterEach(() => {
    MaterialLibrary.getInstance().reset();
  });

  it('TAHAP 2A: Synchronizes interior wall colliders & stairZones immediately after sub-part stretching (width, depth, floorCount)', () => {
    const buildingManager = new BuildingManager(scene);
    const camera = new THREE.PerspectiveCamera(60, 16 / 9, 0.1, 500);
    const dom = createMockDomElement();
    const fpp = new FirstPersonController(camera, dom, buildingManager);
    const rebuiltEvents: string[] = [];

    buildingManager.onBuildingCollidersRebuilt = (id) => {
      rebuiltEvents.push(id);
      fpp.rebuildInteriorCollidersAndStairZones(id, false);
    };

    const bld = makeBuilding({
      id: 'bld_stretch_sync',
      presetKey: 'office_midrise',
      width: 10,
      length: 12,
      floorCount: 2,
    });
    buildingManager.addBuilding(bld);

    const initialStair = bld.stairZones?.[0] ? { ...bld.stairZones[0] } : undefined;
    expect(initialStair).toBeDefined();
    expect(bld.interiorLayouts?.length).toBeGreaterThanOrEqual(2);

    // Stretch main_tower width & floor count and side_wing width
    buildingManager.resizeBuildingSubPart(bld.id, 'main_tower', {
      partWidth: 18,
      partDepth: 16,
      partFloors: 4,
    });
    buildingManager.resizeBuildingSubPart(bld.id, 'side_wing', {
      partWidth: 10,
      partDepth: 10,
      partFloors: 2,
    });

    expect(rebuiltEvents).toContain(bld.id);
    expect(bld.floorCount).toBe(4);
    expect(bld.interiorLayouts?.length).toBe(4);

    // Stairwell core shifts dynamically with resized footprint & clears bounding sphere cache
    const updatedStair = bld.stairZones?.[0] as (NonNullable<typeof bld.stairZones>[number] & { localMinX?: number });
    const prevLocalMinX = (initialStair as { localMinX?: number })?.localMinX ?? initialStair!.minX;
    expect(updatedStair).toBeDefined();
    expect(bld.stairZones?.length).toBe(3); // 4 floors -> 3 vertical stair flights (0->1, 1->2, 2->3)
    expect(updatedStair.totalFloors).toBe(4);
    expect((updatedStair.localMinX ?? updatedStair.minX)).not.toBeCloseTo(prevLocalMinX, 2);

    const grp = buildingManager.getBuildingGroup(bld.id)!;
    expect(grp.userData._cachedBoundingSphere).toBeUndefined();

    // Stretched side_wing region (local X > 11m) is now recognized as interior space by FPP controller
    const insideExtendedWing = fpp.isPositionInsideInnerWalls(bld, 12.5, 0);
    expect(insideExtendedWing).toBe(true);

    fpp.dispose();
    buildingManager.dispose();
  });

  it('TAHAP 2B: Smooths river bridge abutment transitions across a 6.0m Hermite cosine ramp without vertical step', () => {
    const rawGroundY: number[] = [];
    const distances: number[] = [];
    const totalSamples = 40; // 40m road, 1m per sample

    for (let i = 0; i <= totalSamples; i++) {
      distances.push(i * 1.0);
      if (i >= 15 && i <= 25) {
        rawGroundY.push(-1.25); // River channel (< -0.20m)
      } else {
        rawGroundY.push(0.15); // Land banks
      }
    }

    const profile = RoadGeometryBuilder.computeBridgeAndRampProfile(rawGroundY, distances, 6.0);
    expect(profile.hasBridge).toBe(true);

    // Mid-span deck sits safely at or above 0.28m
    expect(profile.effectiveGroundY[20]).toBeGreaterThanOrEqual(0.28);

    // Check 6.0m approach ramp samples (e.g. distances 9m..14m before bridge entry at 15m)
    expect(profile.isAbutmentSample[10]).toBe(true);
    expect(profile.isAbutmentSample[14]).toBe(true);
    expect(profile.effectiveGroundY[9]).toBeCloseTo(0.15, 2);
    expect(profile.effectiveGroundY[14]).toBeGreaterThan(profile.effectiveGroundY[11]);

    // Step-by-step vertical delta across transition must be gentle (no vertical step jumps!)
    let maxStepSlope = 0;
    for (let i = 1; i <= totalSamples; i++) {
      const dy = Math.abs(profile.effectiveGroundY[i] - profile.effectiveGroundY[i - 1]);
      maxStepSlope = Math.max(maxStepSlope, dy);
    }
    expect(maxStepSlope).toBeLessThan(0.08);
  });

  it('TAHAP 3: Creates X/Z vertical section cut planes, slider offsets, and DoubleSide material toggling', () => {
    const meshMat = new THREE.MeshStandardMaterial({ color: 0xffffff, side: THREE.FrontSide });
    const wallMesh = new THREE.Mesh(new THREE.BoxGeometry(4, 3, 4), meshMat);
    const terrainMat = new THREE.MeshStandardMaterial({ color: 0x00ff00, side: THREE.FrontSide });
    const terrainMesh = new THREE.Mesh(new THREE.PlaneGeometry(20, 20), terrainMat);
    terrainMesh.userData.isTerrain = true;
    scene.add(wallMesh);
    scene.add(terrainMesh);

    const mockRenderer = {
      localClippingEnabled: false,
      clippingPlanes: [] as THREE.Plane[],
    } as unknown as THREE.WebGLRenderer;

    const cutManager = new SectionCutManager(mockRenderer, scene);

    // Enable vertical X cut at offset +4.5m
    cutManager.setVerticalSectionCut(new THREE.Vector3(10, 0, 20), 'x', 4.5);
    const planeX = cutManager.getVerticalPlane();
    expect(planeX.normal.x).toBeCloseTo(1, 5);
    expect(planeX.normal.z).toBeCloseTo(0, 5);
    expect(planeX.constant).toBeCloseTo(-(10 + 4.5), 5);
    expect(mockRenderer.clippingPlanes.length).toBe(1);
    expect(meshMat.side).toBe(THREE.DoubleSide);
    expect(terrainMat.side).toBe(THREE.FrontSide);

    // Switch axis to Z and update cutPosition slider
    cutManager.setVerticalAxis('z');
    cutManager.setCutPosition(-3.0);
    const planeZ = cutManager.getVerticalPlane();
    expect(planeZ.normal.x).toBeCloseTo(0, 5);
    expect(planeZ.normal.z).toBeCloseTo(1, 5);
    expect(planeZ.constant).toBeCloseTo(-(20 - 3.0), 5);

    // Restore on 'none'
    cutManager.setCutMode('none');
    expect(mockRenderer.clippingPlanes.length).toBe(0);
    expect(meshMat.side).toBe(THREE.FrontSide);

    cutManager.dispose();
  });

  it('TAHAP 4A: Snaps to neighbor front/rear/centerline facades within 35m (<0.45m) and honors Alt bypass', () => {
    const buildingManager = new BuildingManager(scene);
    const gridSystem = new GridSystem(scene, 200, 1);
    const camera = new THREE.PerspectiveCamera(60, 16 / 9, 0.1, 500);
    const raycastManager = new RaycastManager(createMockDomElement(), camera, gridSystem, scene);
    const tool = new BuildingTool(buildingManager, raycastManager, scene);

    // Neighbor at (0, 0, 0), width 8, length 10, rotationY = 0 (front facade at z = +5, rear at z = -5)
    buildingManager.addBuilding(
      makeBuilding({
        id: 'nbr_align',
        width: 8,
        length: 10,
        rotationY: 0,
        position: new THREE.Vector3(0, 0, 0),
      })
    );

    // 1. Candidate within 35m (x=15) whose front facade (z + 6 = +5.30) is +0.30m off neighbor front (+5.0)
    const candFront = new THREE.Vector3(15, 0, -0.70); // front edge at +5.30 vs neighbor +5.0 -> delta = +0.30m < 0.45m
    const frontSnap = tool.computeFacadeAlignment(candFront, 8, 12, 0, false);
    expect(frontSnap.matched).toBe(true);
    expect(frontSnap.alignmentType).toBe('front');
    expect(frontSnap.snappedPosition.z + 6).toBeCloseTo(5.0, 3);
    expect(frontSnap.guideStart).toBeDefined();
    expect(frontSnap.guideEnd).toBeDefined();

    // 2. Candidate aligned on centerline along street (z = +0.28m from neighbor center 0) with different depth
    const candCenter = new THREE.Vector3(16, 0, 0.28);
    const centerSnap = tool.computeFacadeAlignment(candCenter, 8, 8, 0, false);
    expect(centerSnap.matched).toBe(true);
    expect(centerSnap.alignmentType).toBe('centerline_transverse');
    expect(centerSnap.snappedPosition.z).toBeCloseTo(0, 3);

    // 3. Alt key cleanly bypasses magnetic alignment snap
    const altBypass = tool.computeFacadeAlignment(candFront, 8, 12, 0, true);
    expect(altBypass.matched).toBe(false);
    expect(altBypass.snappedPosition.z).toBeCloseTo(candFront.z, 5);

    // 4. Beyond 35m does NOT snap
    const tooFar = tool.computeFacadeAlignment(new THREE.Vector3(40, 0, -0.70), 8, 12, 0, false);
    expect(tooFar.matched).toBe(false);

    tool.dispose();
    raycastManager.dispose();
    buildingManager.dispose();
  });

  it('TAHAP 4B: Generates residential dead-end cul-de-sac with central island tree when clear, plus arterial boulevard medians', () => {
    const terrain = new Terrain(scene, 256, 64);
    const roadManager = new RoadManager(scene);
    roadManager.terrain = terrain;

    // 1. Unobstructed local residential street with dead-end nodes
    const localEdge = roadManager.addRoad(
      new THREE.Vector3(0, 0, 0),
      new THREE.Vector3(36, 0, 0),
      'local'
    );
    expect(localEdge).not.toBeNull();

    const deadEndNode = roadManager.graph.nodes.get(localEdge!.endNodeId)!;
    const culMesh = IntersectionBuilder.buildCulDeSacMesh(deadEndNode, roadManager.graph, terrain);
    expect(culMesh).not.toBeNull();
    expect(culMesh!.name).toContain('CulDeSac_');
    expect(culMesh!.matrixAutoUpdate).toBe(false);

    const islandTreeCanopies = culMesh!.children.filter((c) => c.name.includes('CulDeSacIslandTreeCanopy'));
    expect(islandTreeCanopies.length).toBeGreaterThanOrEqual(1);
    const islandGrass = culMesh!.children.find((c) => c.name.includes('CulDeSacIslandGrass'));
    expect(islandGrass).toBeDefined();

    // 2. Clearance check blocks cul-de-sac if obstructed (e.g. building overlaps bulb)
    const blockedCul = IntersectionBuilder.buildCulDeSacMesh(
      deadEndNode,
      roadManager.graph,
      terrain,
      () => false
    );
    expect(blockedCul).toBeNull();

    // 3. Non-residential road (collector) does not get residential cul-de-sac
    const collectorGraph = new RoadGraph();
    const cn1 = collectorGraph.getOrCreateNode(new THREE.Vector3(0, 0, 40));
    const cn2 = collectorGraph.getOrCreateNode(new THREE.Vector3(36, 0, 40));
    collectorGraph.addEdge(cn1.id, cn2.id, 'collector');
    expect(IntersectionBuilder.buildCulDeSacMesh(cn2, collectorGraph, terrain)).toBeNull();

    // 4. Arterial boulevard renders raised green median & curb strips
    const arterialEdge = roadManager.addRoad(
      new THREE.Vector3(-45, 0, -40),
      new THREE.Vector3(45, 0, -40),
      'arterial'
    )!;
    const artGroup = RoadGeometryBuilder.buildRoadMeshGroup(arterialEdge, roadManager.graph, terrain, roadManager);
    expect(artGroup.children.some((c) => c.name === 'BoulevardMedianGrass')).toBe(true);
    expect(artGroup.children.some((c) => c.name === 'BoulevardMedianCurb')).toBe(true);

    roadManager.dispose();
  });

  it('TAHAP 4C: Evaluates 09:00 & 15:00 WIB Solar Right-to-Light warnings when >70% neighbor facade is shadowed', () => {
    const buildingManager = new BuildingManager(scene);
    const roadManager = new RoadManager(scene);
    const lotManager = {
      getLotForBuilding: () => null,
      evaluateAllLots: () => {},
    };
    const mockEngine = {
      activeToolName: 'select',
      buildingManager,
      roadManager,
      lotManager,
      lightingSystem: { currentDayOfYear: 80 }, // March equinox (~pure East->West sun trajectory)
      cameraController: { enabled: true },
      executeCommand: () => {},
    } as any;

    const camera = new THREE.PerspectiveCamera(60, 16 / 9, 0.1, 500);
    const gizmo = new BuildingGizmoManager(mockEngine, scene, camera, createMockDomElement());

    // Source commercial tower on East side (x = +12, z = 0)
    const tower = makeBuilding({
      id: 'bld_tower_east',
      presetKey: 'office_midrise',
      category: 'office',
      position: new THREE.Vector3(12, 0, 0),
      width: 10,
      length: 10,
      floorCount: 1,
      floorHeight: 3.4,
    });
    // Low 1-story residential house immediately West (x = 0, z = 0)
    const houseWest = makeBuilding({
      id: 'bld_house_west',
      presetKey: 'house_36',
      category: 'residential',
      name: 'Rumah Tipe 36',
      position: new THREE.Vector3(0, 0, 0),
      width: 8,
      length: 8,
      floorCount: 1,
      floorHeight: 3.2,
    });

    buildingManager.addBuilding(tower);
    buildingManager.addBuilding(houseWest);

    // At 1 floor (3.4m) with clear setback, shadow does NOT block >70% at 09:00 WIB
    const lowResult = gizmo.evaluateSolarRightToLight(tower, 1, 80);
    expect(lowResult.blocked).toBe(false);

    // Stretching tower to 6 floors (~20.7m) casts 09:00 WIB shadow across full facade of neighbor house
    const tallResult = gizmo.evaluateSolarRightToLight(tower, 6, 80);
    expect(tallResult.blocked).toBe(true);
    expect(tallResult.criticalHourWIB).toBe(9);
    expect(tallResult.maxCoverageRatio).toBeGreaterThan(0.70);
    expect(tallResult.warningMessage).toBe('Peringatan: Menutup cahaya matahari bangunan sebelah');
    expect(tallResult.warningRayStart).toBeDefined();
    expect(tallResult.warningRayEnd).toBeDefined();

    gizmo.dispose();
    roadManager.dispose();
    buildingManager.dispose();
  });
});
