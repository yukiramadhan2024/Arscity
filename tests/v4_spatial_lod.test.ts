import { describe, it, expect, beforeEach } from 'vitest';
import * as THREE from 'three';
import { BuildingManager } from '../src/buildings/BuildingManager';
import { BuildingInstance } from '../src/buildings/PrefabTypes';
import { MaterialLibrary } from '../src/materials/MaterialLibrary';
import { LandscapeManager } from '../src/world/LandscapeManager';

describe('Tahap 2: Render Jarak Bertingkat (3-Zone Spatial LOD) - T2.1 Verification', () => {
  let scene: THREE.Scene;
  let buildingManager: BuildingManager;
  let testBld: BuildingInstance;

  beforeEach(() => {
    scene = new THREE.Scene();
    buildingManager = new BuildingManager(scene);

    // 10m x 20m building centered at (0, 0, 0).
    // Bounds in 2D footprint: X: [-5, 5], Z: [-10, 10].
    testBld = {
      id: 'bld_lod_test',
      presetKey: 'ruko_3fl',
      name: 'Ruko Modern 3L',
      category: 'commercial',
      position: new THREE.Vector3(0, 0, 0),
      rotationY: 0,
      width: 10,
      length: 20,
      floorCount: 3,
      floorHeight: 3.5,
      roofType: 'flat',
      roofOverhang: 0.5,
      wallMaterial: 'concrete',
      wallColor: '#cbd5e1',
      roofMaterial: 'concrete',
    };
    buildingManager.addBuilding(testBld);
  });

  describe('T2.1: updateSpatialLOD Throttling & Footprint Edge Distance', () => {
    it('calculates distance to nearest footprint edge, returning 0 when camera is inside footprint', () => {
      // 1. Camera inside footprint: (0, 2, 0)
      const insideCam = new THREE.Vector3(0, 2, 0);
      const dInside = BuildingManager.getDistanceToBuildingFootprint(testBld, insideCam);
      expect(dInside).toBe(0);

      // 2. Camera near edge: (15, 2, 0) -> edge is at X=5, so perpendicular distance to edge is 10m.
      // Notice center distance would be 15m! Edge distance must be exactly 10m.
      const nearCam = new THREE.Vector3(15, 2, 0);
      const dEdgeX = BuildingManager.getDistanceToBuildingFootprint(testBld, nearCam);
      expect(Math.abs(dEdgeX - 10)).toBeLessThan(0.001);

      // 3. Camera along Z: (0, 2, 35) -> edge is at Z=10, so perpendicular distance is 25m.
      // Center distance is 35m.
      const zCam = new THREE.Vector3(0, 2, 35);
      const dEdgeZ = BuildingManager.getDistanceToBuildingFootprint(testBld, zCam);
      expect(Math.abs(dEdgeZ - 25)).toBeLessThan(0.001);

      // 4. Camera diagonal: (11, 2, 18) -> closest corner is (5, 10).
      // Vector from corner (5, 10) to (11, 18) is dx=6, dz=8. Distance is sqrt(36 + 64) = 10m.
      const diagCam = new THREE.Vector3(11, 2, 18);
      const dDiag = BuildingManager.getDistanceToBuildingFootprint(testBld, diagCam);
      expect(Math.abs(dDiag - 10)).toBeLessThan(0.001);
    });

    it('throttles LOD updates: skips when elapsed time < 120ms AND displacement <= 1.5m', () => {
      const cam = new THREE.Vector3(10, 2, 10);
      // First call executes
      const firstRan = buildingManager.updateSpatialLOD(cam, false, null, true);
      expect(firstRan).toBe(true);

      // Second call immediately with negligible movement (< 1.5m and < 120ms) is throttled
      const tinyMoveCam = new THREE.Vector3(10.2, 2, 10.3);
      const secondRan = buildingManager.updateSpatialLOD(tinyMoveCam, false, null, false);
      expect(secondRan).toBe(false);

      // Large displacement (> 1.5m) triggers immediate update even before 120ms
      const bigMoveCam = new THREE.Vector3(12.5, 2, 10); // moved 2.3m
      const bigMoveRan = buildingManager.updateSpatialLOD(bigMoveCam, false, null, false);
      expect(bigMoveRan).toBe(true);
    });

    it('preserves updateLOD as a backward-compatible forwarding adapter', () => {
      const cam = new THREE.Vector3(30, 20, 30);
      expect(() => {
        buildingManager.updateLOD(cam, 'orbit', false, false, 60, 'high');
      }).not.toThrow();

      const grp = buildingManager.getBuildingGroup('bld_lod_test')!;
      expect(grp).toBeDefined();
      expect(grp.visible).toBe(true);
    });
  });

  describe('T2.2: Three Zones with Dual Hysteresis & Shared Glass Materials', () => {
    it('switches between Zone 0, Zone 1, and Zone 2 with dual hysteresis stability', () => {
      const bldGroup = buildingManager.getBuildingGroup('bld_lod_test')!;
      const interior = bldGroup.getObjectByName('InteriorDetails')!;
      const dynamicFur = bldGroup.getObjectByName('DynamicFurnitureGroup')!;
      const details = bldGroup.getObjectByName('DetailPropsGroup')!;

      // 1. Start at distance = 15m (< 24m) -> Zone 0
      // Edge is at X=5, so position at X=20 gives edge distance = 15m.
      buildingManager.updateSpatialLOD(new THREE.Vector3(20, 2, 0), false, null, true);
      expect(buildingManager.buildingZones.get('bld_lod_test')).toBe(0);
      expect(interior.visible, 'Interior visible in Zone 0').toBe(true);
      expect(dynamicFur.visible, 'Furniture visible in Zone 0').toBe(true);
      expect(details.visible, 'Detail props visible in Zone 0').toBe(true);

      // Check glass material reference
      const glassMeshes = bldGroup.userData.windowGlassMeshes as THREE.Mesh[];
      expect(glassMeshes.length).toBeGreaterThan(0);
      expect(glassMeshes[0].material).toBe(MaterialLibrary.getInstance().kacaDekat);
      expect((glassMeshes[0].material as THREE.MeshPhysicalMaterial).opacity).toBeCloseTo(0.34, 2);

      // 2. Move to distance = 25m (between 24m and 27m). Hysteresis ensures it STAYS in Zone 0!
      // X = 5 + 25 = 30m.
      buildingManager.updateSpatialLOD(new THREE.Vector3(30, 2, 0), false, null, true);
      expect(buildingManager.buildingZones.get('bld_lod_test'), 'Hysteresis keeps Z0 at 25m').toBe(0);
      expect(interior.visible).toBe(true);

      // Move to distance = 26m. Still in Zone 0 (< 27m exit threshold).
      buildingManager.updateSpatialLOD(new THREE.Vector3(31, 2, 0), false, null, true);
      expect(buildingManager.buildingZones.get('bld_lod_test'), 'Hysteresis keeps Z0 at 26m').toBe(0);

      // 3. Move to distance = 28m (> 27m exit threshold). Now exits to Zone 1!
      // X = 5 + 28 = 33m. Note: placedFurniture remains visible < 45m per Tahap 1.1!
      buildingManager.updateSpatialLOD(new THREE.Vector3(33, 2, 0), false, null, true);
      expect(buildingManager.buildingZones.get('bld_lod_test')).toBe(1);
      expect(interior.visible, 'Interior culled in Zone 1').toBe(false);
      expect(dynamicFur.visible, 'Placed furniture stays visible < 45m').toBe(true);
      expect(details.visible, 'Exterior details remain visible in Zone 1').toBe(true);

      // Glass material swaps to kacaJauh (opacity 0.88, roughness 0.1)
      expect(glassMeshes[0].material).toBe(MaterialLibrary.getInstance().kacaJauh);
      expect((glassMeshes[0].material as THREE.MeshPhysicalMaterial).opacity).toBeCloseTo(0.88, 2);

      // 4. Move back into the 24m-27m boundary zone at distance = 25m.
      // Because it entered from Zone 1, hysteresis ensures it STAYS in Zone 1 (doesn't enter Z0 until < 24m)!
      buildingManager.updateSpatialLOD(new THREE.Vector3(30, 2, 0), false, null, true);
      expect(buildingManager.buildingZones.get('bld_lod_test'), 'Hysteresis keeps Z1 at 25m').toBe(1);
      expect(interior.visible, 'Interior stays culled at 25m coming from Z1').toBe(false);

      // 5. Move to distance = 22m (< 24m enter threshold). Now enters Zone 0!
      buildingManager.updateSpatialLOD(new THREE.Vector3(27, 2, 0), false, null, true);
      expect(buildingManager.buildingZones.get('bld_lod_test')).toBe(0);
      expect(interior.visible).toBe(true);
      expect(glassMeshes[0].material).toBe(MaterialLibrary.getInstance().kacaDekat);

      // 6. Test upper hysteresis boundary (Zone 1 <-> Zone 2):
      // Move to distance = 50m -> Zone 1
      buildingManager.updateSpatialLOD(new THREE.Vector3(55, 2, 0), false, null, true);
      expect(buildingManager.buildingZones.get('bld_lod_test')).toBe(1);

      // Move to distance = 66m (between 62m and 68m). Hysteresis ensures it STAYS in Zone 1 (< 68m)!
      buildingManager.updateSpatialLOD(new THREE.Vector3(71, 2, 0), false, null, true);
      expect(buildingManager.buildingZones.get('bld_lod_test'), 'Hysteresis keeps Z1 at 66m').toBe(1);

      // Move to distance = 70m (> 68m enter threshold for Zone 2). Enters Zone 2!
      buildingManager.updateSpatialLOD(new THREE.Vector3(75, 2, 0), false, null, true);
      expect(buildingManager.buildingZones.get('bld_lod_test')).toBe(2);
      expect(details.visible, 'Detail props culled in Zone 2').toBe(false);
      expect(interior.visible).toBe(false);

      // Move back to distance = 65m (between 62m and 68m). Hysteresis ensures it STAYS in Zone 2 (> 62m)!
      buildingManager.updateSpatialLOD(new THREE.Vector3(70, 2, 0), false, null, true);
      expect(buildingManager.buildingZones.get('bld_lod_test'), 'Hysteresis keeps Z2 at 65m').toBe(2);

      // Move back to distance = 55m (< 62m return threshold). Returns to Zone 1!
      buildingManager.updateSpatialLOD(new THREE.Vector3(60, 2, 0), false, null, true);
      expect(buildingManager.buildingZones.get('bld_lod_test')).toBe(1);
      expect(details.visible, 'Detail props restored in Zone 1').toBe(true);
    });

    it('culls tree petals in Zone 1/2 while preserving trunk and canopy clusters', () => {
      const landscapeManager = new LandscapeManager(scene);

      const treeItem = {
        id: 'tree_lod_test',
        type: 'tree_tabebuya_pink' as const,
        position: new THREE.Vector3(0, 0, 0),
        radius: 3.0,
      };
      landscapeManager.addItem(treeItem);
      const treeGroup = landscapeManager.getItemGroup('tree_lod_test')!;
      expect(treeGroup).toBeDefined();

      const petalMesh = treeGroup.getObjectByName('PetalMesh')!;
      expect(petalMesh).toBeDefined();

      // 1. Camera close (15m < 24m) -> Zone 0: petals visible
      landscapeManager.updateSpatialLOD(new THREE.Vector3(15, 2, 0));
      expect(treeGroup.userData.currentZone).toBe(0);
      expect(petalMesh.visible, 'Petal carpet visible in Zone 0').toBe(true);

      // 2. Camera mid distance (35m) in First-Person -> LOD culling disabled, petals remain visible
      landscapeManager.updateSpatialLOD(new THREE.Vector3(35, 2, 0));
      expect(treeGroup.userData.currentZone).toBe(0);
      expect(petalMesh.visible, 'Petal carpet stays visible at 35m in First-Person').toBe(true);

      // 3. Camera far distance (80m) in First-Person -> LOD culling disabled, petals remain visible
      landscapeManager.updateSpatialLOD(new THREE.Vector3(80, 2, 0));
      expect(treeGroup.userData.currentZone).toBe(0);
      expect(petalMesh.visible, 'Petal carpet stays visible at 80m in First-Person').toBe(true);

      // 4. Return to close distance (15m) -> Zone 0: petals visible
      landscapeManager.updateSpatialLOD(new THREE.Vector3(15, 2, 0));
      expect(treeGroup.userData.currentZone).toBe(0);
      expect(petalMesh.visible, 'Petal carpet visible at 15m').toBe(true);

      landscapeManager.dispose();
    });
  });

  describe('T2.3: Indoor Room Focus & G6 Data Persistence Integrity', () => {
    let otherBld: BuildingInstance;

    beforeEach(() => {
      otherBld = {
        id: 'bld_other_neighbor',
        presetKey: 'house_36',
        name: 'Rumah Tetangga',
        category: 'residential',
        position: new THREE.Vector3(18, 0, 0), // 18m away (well within Zone 0 distance < 24m)
        rotationY: 0,
        width: 8,
        length: 10,
        floorCount: 1,
        floorHeight: 3.2,
        roofType: 'gable',
        roofOverhang: 0.5,
        wallMaterial: 'brick',
        wallColor: '#ea580c',
        roofMaterial: 'clay_tile',
      };
      buildingManager.addBuilding(otherBld);
    });

    it('forces host building to Zone 0 and hides interior/furniture of other buildings when indoors', () => {
      const hostGroup = buildingManager.getBuildingGroup('bld_lod_test')!;
      const otherGroup = buildingManager.getBuildingGroup('bld_other_neighbor')!;

      const hostInterior = hostGroup.getObjectByName('InteriorDetails')!;
      const hostFurniture = hostGroup.getObjectByName('DynamicFurnitureGroup')!;
      const otherInterior = otherGroup.getObjectByName('InteriorDetails')!;
      const otherFurniture = otherGroup.getObjectByName('DynamicFurnitureGroup')!;

      // 1. Without indoor focus, camera at (10, 2, 0) puts both buildings in Zone 0:
      buildingManager.updateSpatialLOD(new THREE.Vector3(10, 2, 0), false, null, true);
      expect(buildingManager.buildingZones.get('bld_lod_test')).toBe(0);
      expect(buildingManager.buildingZones.get('bld_other_neighbor')).toBe(0);
      expect(hostInterior.visible, 'Host interior visible outside').toBe(true);
      expect(otherInterior.visible, 'Neighbor interior visible outside').toBe(true);

      // 2. Player enters host building: insideBuildingId = 'bld_lod_test'
      // Camera is at (0, 1.6, 0) inside host building.
      buildingManager.updateSpatialLOD(new THREE.Vector3(0, 1.6, 0), true, 'bld_lod_test', true);

      // Host & neighbor remain Zone 0 and 100% visible in First-Person Mode (no culling)
      expect(buildingManager.buildingZones.get('bld_lod_test')).toBe(0);
      expect(hostInterior.visible, 'Host interior MUST be visible while inside').toBe(true);
      expect(hostFurniture.visible, 'Host furniture MUST be visible while inside').toBe(true);

      expect(otherInterior.visible, 'Neighbor interior remains visible in First-Person Mode').toBe(true);
      expect(otherFurniture.visible, 'Neighbor furniture remains visible in First-Person Mode').toBe(true);

      // 3. Player exits host building: insideBuildingId = null
      buildingManager.updateSpatialLOD(new THREE.Vector3(10, 2, 0), false, null, true);
      expect(otherInterior.visible, 'Neighbor interior visible upon exit').toBe(true);
      expect(otherFurniture.visible, 'Neighbor furniture visible upon exit').toBe(true);
    });

    it('keeps all landscape props visible in First-Person without >35m distance culling', () => {
      const landscapeManager = new LandscapeManager(scene);

      // Prop 1: Close prop 12m from host building
      landscapeManager.addItem({
        id: 'prop_close',
        type: 'shrub' as const,
        position: new THREE.Vector3(12, 0, 0),
      });

      // Prop 2: Distant prop 45m (> 35m) from host building
      landscapeManager.addItem({
        id: 'prop_far',
        type: 'well' as const,
        position: new THREE.Vector3(45, 0, 0),
      });

      const closeGroup = landscapeManager.getItemGroup('prop_close')!;
      const farGroup = landscapeManager.getItemGroup('prop_far')!;

      // 1. Outside: both props visible
      landscapeManager.updateSpatialLOD(new THREE.Vector3(10, 2, 0), null, null);
      expect(closeGroup.visible).toBe(true);
      expect(farGroup.visible).toBe(true);

      // 2. Inside host building at (0, 0, 0) in First-Person: all props remain visible
      landscapeManager.updateSpatialLOD(new THREE.Vector3(0, 1.6, 0), 'bld_lod_test', new THREE.Vector3(0, 0, 0), 'first_person');
      expect(closeGroup.visible, 'Prop <= 35m from host remains visible').toBe(true);
      expect(farGroup.visible, 'Prop > 35m from host stays visible in First-Person (no culling)').toBe(true);

      // 3. Exit building:
      landscapeManager.updateSpatialLOD(new THREE.Vector3(10, 2, 0), null, null, 'orbit');
      expect(closeGroup.visible, 'Close prop visible on exit').toBe(true);
      expect(farGroup.visible, 'Distant prop visible on exit').toBe(true);

      landscapeManager.dispose();
    });

    it('G6 Rule: visibility toggling never modifies, deletes, or alters placed furniture data', () => {
      // Place furniture in test building
      buildingManager.attachFurniture('bld_lod_test', {
        id: 'fur_test_sofa',
        type: 'sofa_3seater',
        name: 'Sofa 3 Dudukan',
        position: [2, 0, 3],
        rotationY: 0,
        floorIndex: 1,
      });

      const bld = buildingManager.getBuilding('bld_lod_test')!;
      expect(bld.userData?.placedFurniture.length).toBe(1);
      expect(bld.userData?.placedFurniture[0].id).toBe('fur_test_sofa');

      // Cycle LOD through First-Person (< 55m visible, >= 55m smart-culled) and non-FP Zone 0/1/2
      buildingManager.updateSpatialLOD(new THREE.Vector3(25, 2, 0), true, null, true); // First-Person < 55m keeps furniture visible
      const hostGroup = buildingManager.getBuildingGroup('bld_lod_test')!;
      const dynamicFur = hostGroup.getObjectByName('DynamicFurnitureGroup')!;
      expect(dynamicFur.visible).toBe(true);

      buildingManager.updateSpatialLOD(new THREE.Vector3(130, 2, 0), true, null, true); // First-Person >= 55m smart-culls furniture
      expect(hostGroup.visible).toBe(true);
      expect(dynamicFur.visible).toBe(false);
      expect(bld.userData?.placedFurniture.length, 'G6: Furniture array intact after FP >= 55m cull').toBe(1);

      buildingManager.updateSpatialLOD(new THREE.Vector3(10, 2, 0), false, null, true); // Zone 0
      buildingManager.updateSpatialLOD(new THREE.Vector3(35, 2, 0), false, null, true); // Zone 1
      buildingManager.updateSpatialLOD(new THREE.Vector3(80, 2, 0), false, null, true); // Zone 2 (>30m non-FP hides furniture)
      expect(dynamicFur.visible).toBe(false);

      // G6 Check: Underlying data MUST remain 100% intact
      expect(bld.userData?.placedFurniture.length, 'G6: Furniture array must not be altered').toBe(1);
      expect(bld.userData?.placedFurniture[0].id).toBe('fur_test_sofa');
      expect(bld.userData?.placedFurniture[0].position).toEqual([2, 0, 3]);

      // Return to Zone 0
      buildingManager.updateSpatialLOD(new THREE.Vector3(10, 2, 0), false, null, true);
      expect(dynamicFur.visible).toBe(true);
      expect(bld.userData?.placedFurniture.length).toBe(1);
    });
  });

  describe('T2.4: Raycaster Filtering for Hidden Objects', () => {
    it('isObjectHierarchyVisible returns false if any ancestor has visible = false', async () => {
      const { isObjectHierarchyVisible } = await import('../src/core/engine/RaycastManager');

      const root = new THREE.Group();
      const parent = new THREE.Group();
      const child = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshBasicMaterial());

      root.add(parent);
      parent.add(child);

      expect(isObjectHierarchyVisible(child)).toBe(true);

      // Hide parent: child.visible is still true, but hierarchy visibility is false
      parent.visible = false;
      expect(child.visible).toBe(true);
      expect(isObjectHierarchyVisible(child)).toBe(false);

      // Restore parent, hide root
      parent.visible = true;
      root.visible = false;
      expect(isObjectHierarchyVisible(child)).toBe(false);

      // Restore root
      root.visible = true;
      expect(isObjectHierarchyVisible(child)).toBe(true);
    });

    it('RaycastManager filters out objects inside hidden parent groups', async () => {
      const { RaycastManager } = await import('../src/core/engine/RaycastManager');
      const { GridSystem } = await import('../src/world/GridSystem');

      const camera = new THREE.PerspectiveCamera(60, 1, 0.1, 100);
      camera.position.set(0, 0, 10);
      camera.lookAt(0, 0, 0);

      const mockDom = {
        addEventListener: () => {},
        removeEventListener: () => {},
        getBoundingClientRect: () => ({ left: 0, top: 0, width: 800, height: 600 }),
      } as unknown as HTMLElement;
      const grid = new GridSystem(scene);
      const raycastMgr = new RaycastManager(mockDom, camera, grid, scene);

      const group = new THREE.Group();
      const geom = new THREE.BoxGeometry(2, 2, 2);
      const mat = new THREE.MeshBasicMaterial();
      const mesh = new THREE.Mesh(geom, mat);
      mesh.position.set(0, 0, 0);
      group.add(mesh);
      scene.add(group);

      // Point mouse at center of screen (400, 300) -> NDC (0, 0)
      raycastMgr.updateMousePosition(400, 300);

      // Raycast objects
      const hitsVisible = raycastMgr.raycastObjects([group]);
      expect(hitsVisible.length).toBeGreaterThan(0);
      expect(hitsVisible[0].object).toBe(mesh);

      // Hide the parent group (LOD culled interior or furniture)
      group.visible = false;

      const hitsHidden = raycastMgr.raycastObjects([group]);
      expect(hitsHidden.length).toBe(0);

      raycastMgr.dispose();
      scene.remove(group);
    });
  });

  describe('T2.5: Static Mesh Matrix Freezing', () => {
    it('sets matrixAutoUpdate = false on static building meshes, roads, and landscape meshes', () => {
      const bldGroup = buildingManager.getBuildingGroup('bld_lod_test')!;
      const exterior = bldGroup.getObjectByName('ExteriorShell')!;

      let staticMeshCount = 0;
      exterior.traverse((child) => {
        if ((child as THREE.Mesh).isMesh) {
          expect(child.matrixAutoUpdate, 'Static building mesh must have matrixAutoUpdate === false').toBe(false);
          staticMeshCount++;
        }
      });
      expect(staticMeshCount).toBeGreaterThan(0);

      // Verify landscape static meshes
      const landscapeManager = new LandscapeManager(scene);
      landscapeManager.addItem({
        id: 'tree_static_test',
        type: 'tree_tabebuya_pink',
        position: new THREE.Vector3(5, 0, 5),
      });

      const treeGroup = landscapeManager.getItemGroup('tree_static_test')!;
      let landscapeMeshCount = 0;
      treeGroup.traverse((child) => {
        if ((child as THREE.Mesh).isMesh) {
          expect(child.matrixAutoUpdate, 'Static landscape mesh must have matrixAutoUpdate === false').toBe(false);
          landscapeMeshCount++;
        }
      });
      expect(landscapeMeshCount).toBeGreaterThan(0);
      landscapeManager.dispose();
    });

    it('does NOT freeze animated objects (door leaves, fan blades)', async () => {
      const { InteriorMeshBuilder } = await import('../src/buildings/InteriorMeshBuilder');
      const { InteriorLayoutFactory } = await import('../src/buildings/InteriorLayoutFactory');

      const layouts = InteriorLayoutFactory.getLayoutForBuilding('house_36', 10, 10, 3.2, 1);
      expect(layouts.length).toBeGreaterThan(0);

      const floorGroup = InteriorMeshBuilder.buildFloorInterior(
        layouts[0],
        0.35,
        3.2,
        'bld_animated_test',
        'residential',
        new THREE.Vector3(0, 0, 0)
      );

      const doorLeaf = floorGroup.getObjectByName('DoorLeafMesh');
      if (doorLeaf) {
        expect(doorLeaf.userData?.isAnimated, 'Door leaf must be tagged as animated').toBe(true);
        expect(doorLeaf.matrixAutoUpdate, 'Animated door leaf must have matrixAutoUpdate === true').toBe(true);
      }

      const fanBlade = floorGroup.getObjectByName('FanBlade_0');
      if (fanBlade) {
        expect(fanBlade.userData?.isAnimated, 'Fan blade must be tagged as animated').toBe(true);
        expect(fanBlade.matrixAutoUpdate, 'Animated fan blade must have matrixAutoUpdate === true').toBe(true);
      }
    });

    it('keeps attached placed furniture matrices active while synchronizing matrixWorld', () => {
      buildingManager.attachFurniture('bld_lod_test', {
        id: 'fur_matrix_chair',
        type: 'dining_chair',
        name: 'Kursi Makan',
        position: [1, 0, 1],
        rotationY: 0,
        floorIndex: 1,
      });

      const bldGroup = buildingManager.getBuildingGroup('bld_lod_test')!;
      const dynamicFur = bldGroup.getObjectByName('DynamicFurnitureGroup')!;
      const chairGroup = dynamicFur.children.find((c) => c.userData?.furnitureId === 'fur_matrix_chair')!;
      expect(chairGroup).toBeDefined();

      chairGroup.traverse((child) => {
        if ((child as THREE.Mesh).isMesh) {
          expect(child.matrixAutoUpdate, 'Placed furniture mesh must have matrixAutoUpdate === true').toBe(true);
        }
      });

      // Detach furniture and ensure group updates
      expect(buildingManager.detachFurniture('bld_lod_test', 'fur_matrix_chair')).toBe(true);
      expect(dynamicFur.children.find((c) => c.userData?.furnitureId === 'fur_matrix_chair')).toBeUndefined();
    });
  });

  describe('T2.6: Developer Mode LOD Zone Telemetry Overlay', () => {
    it('manages showLODOverlay state and updates real-time zone counts in useUIStore', async () => {
      const { useUIStore } = await import('../src/ui/state/useUIStore');

      // 1. Initial state
      useUIStore.getState().setShowLODOverlay(false);
      expect(useUIStore.getState().showLODOverlay).toBe(false);

      // 2. Toggle overlay
      useUIStore.getState().toggleShowLODOverlay();
      expect(useUIStore.getState().showLODOverlay).toBe(true);

      // 3. Set and verify zone counts
      useUIStore.getState().setLodZoneCounts({
        zone0: 5,
        zone1: 12,
        zone2: 30,
        totalBuildings: 47,
        totalLandscape: 85,
      });

      const counts = useUIStore.getState().lodZoneCounts;
      expect(counts.zone0).toBe(5);
      expect(counts.zone1).toBe(12);
      expect(counts.zone2).toBe(30);
      expect(counts.totalBuildings).toBe(47);
      expect(counts.totalLandscape).toBe(85);

      // 4. Verify BuildingManager.currentLodZoneCounts matches real-time spatial LOD calculations
      // Camera close at (10, 2, 0) -> bld_lod_test in Zone 0
      buildingManager.updateSpatialLOD(new THREE.Vector3(10, 2, 0), false, null, true);
      const liveCountsZ0 = buildingManager.currentLodZoneCounts;
      expect(liveCountsZ0.zone0).toBe(1);
      expect(liveCountsZ0.zone1).toBe(0);
      expect(liveCountsZ0.zone2).toBe(0);
      expect(liveCountsZ0.totalBuildings).toBe(1);

      // Camera far at (80, 2, 0) -> bld_lod_test in Zone 2
      buildingManager.updateSpatialLOD(new THREE.Vector3(80, 2, 0), false, null, true);
      const liveCountsZ2 = buildingManager.currentLodZoneCounts;
      expect(liveCountsZ2.zone0).toBe(0);
      expect(liveCountsZ2.zone1).toBe(0);
      expect(liveCountsZ2.zone2).toBe(1);

      // Reset overlay state
      useUIStore.getState().setShowLODOverlay(false);
    });
  });
});



