import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import * as THREE from 'three';
import { MaterialLibrary } from '../src/materials/MaterialLibrary';
import { BuildingManager } from '../src/buildings/BuildingManager';
import { BuildingInstance } from '../src/buildings/PrefabTypes';
import { FirstPersonFurnitureBuilder } from '../src/buildings/FirstPersonFurnitureCatalog';
import { FirstPersonController } from '../src/core/engine/FirstPersonController';
import { PlaceFurnitureCommand, MoveFurnitureCommand, PlacedFurnitureData } from '../src/core/commands/CityCommands';
import { springAnimator } from '../src/core/engine/SpringAnimator';

describe('v4.12 Regression: First-Person Furniture Visibility, Coordinate Sync & LOD', () => {
  let scene: THREE.Scene;
  let buildingManager: BuildingManager;

  beforeEach(() => {
    scene = new THREE.Scene();
    buildingManager = new BuildingManager(scene);
  });

  afterEach(() => {
    buildingManager.dispose();
  });

  // =========================================================================
  // 1. MATERIAL LIBRARY & ISOLATED GHOST PREVIEW MATERIALS
  // =========================================================================
  describe('Tahap 2: Opaque MaterialLibrary Types & Isolated Ghost Preview Materials', () => {
    it('returns explicit opaque MeshStandardMaterial for dark_wood, fabric, and tile', () => {
      const matLib = MaterialLibrary.getInstance();
      for (const type of ['dark_wood', 'fabric', 'tile'] as const) {
        const mat = matLib.getMaterial(type) as THREE.MeshStandardMaterial;
        expect(mat, `${type} material must exist`).toBeDefined();
        expect(mat.transparent, `${type} must NOT be transparent`).toBe(false);
        expect(mat.opacity, `${type} opacity must be 1.0`).toBe(1.0);
        expect(mat.depthWrite, `${type} depthWrite must be true`).toBe(true);
      }
    });

    it('builds solid opaque furniture meshes and isolates ghost preview materials cleanly', () => {
      const sofa = FirstPersonFurnitureBuilder.buildFurniture('sofa_l');
      expect(sofa.visible).toBe(true);
      expect(sofa.frustumCulled).toBe(false);
      expect(sofa.matrixAutoUpdate).toBe(true);
      expect(sofa.scale.x).toBe(1);
      expect(sofa.scale.y).toBe(1);
      expect(sofa.scale.z).toBe(1);

      const solidMaterials = new Set<THREE.Material>();
      sofa.traverse((child) => {
        expect(child.visible).toBe(true);
        expect(child.frustumCulled).toBe(false);
        expect(child.matrixAutoUpdate).toBe(true);
        if ((child as THREE.Mesh).isMesh) {
          const mat = (child as THREE.Mesh).material as THREE.Material;
          solidMaterials.add(mat);
          expect(mat.transparent).toBe(false);
          expect(mat.opacity).toBe(1.0);
          expect(mat.depthWrite).toBe(true);
        }
      });
      expect(solidMaterials.size).toBeGreaterThan(0);

      // Build valid & invalid ghost previews and verify zero shared-material contamination
      const validGhost = FirstPersonFurnitureBuilder.buildGhostPreview('sofa_l', true);
      const invalidGhost = FirstPersonFurnitureBuilder.buildGhostPreview('sofa_l', false);

      const ghostMats: THREE.Material[] = [];
      for (const g of [validGhost, invalidGhost]) {
        g.traverse((child) => {
          if ((child as THREE.Mesh).isMesh) {
            const m = child as THREE.Mesh;
            expect(m.userData.isGhost).toBe(true);
            expect(m.userData.isSharedMaterial).toBe(false);
            const mat = m.material as THREE.MeshStandardMaterial;
            expect(solidMaterials.has(mat), 'Ghost material must never alias a solid material').toBe(false);
            expect(mat.userData.isSharedMaterial).toBe(false);
            expect(mat.userData.isGhostMaterial).toBe(true);
            expect(mat.transparent).toBe(true);
            expect(mat.depthWrite).toBe(false);
            ghostMats.push(mat);
          }
        });
      }
      expect(ghostMats.length).toBeGreaterThanOrEqual(2);

      // Solid materials and subsequent solid builds remain 100% opaque
      for (const sm of solidMaterials) {
        expect(sm.transparent).toBe(false);
        expect(sm.opacity).toBe(1.0);
        expect(sm.depthWrite).toBe(true);
      }

      const freshBed = FirstPersonFurnitureBuilder.buildFurniture('bed_king');
      freshBed.traverse((child) => {
        if ((child as THREE.Mesh).isMesh) {
          const mat = (child as THREE.Mesh).material as THREE.Material;
          expect(mat.transparent).toBe(false);
          expect(mat.opacity).toBe(1.0);
          expect(mat.depthWrite).toBe(true);
        }
      });
    });
  });

  // =========================================================================
  // 2. WORLD <-> BUILDING LOCAL SYNC & IMMEDIATE VISIBILITY IN ROTATED BUILDINGS
  // =========================================================================
  describe('Tahap 1: Rotated Building Coordinate Sync, Plinth Elevation & Immediate Visibility', () => {
    it('places sofa_l on rotated Pendopo Joglo at exact world raycast point (no 180-deg flip, no sinking, immediately visible)', () => {
      const joglo: BuildingInstance = {
        id: 'bld_joglo_rot90',
        presetKey: 'joglo',
        name: 'Pendopo Joglo Yogyakarta',
        category: 'public',
        position: new THREE.Vector3(-42, 0, -48),
        rotationY: Math.PI / 2,
        width: 18,
        length: 22,
        floorCount: 1,
        floorHeight: 5.2,
        plinthHeight: 0.50,
        roofType: 'joglo',
        roofOverhang: 2.2,
        wallMaterial: 'wood',
        wallColor: '#78350f',
        roofMaterial: 'clay_tile',
      };
      buildingManager.addBuilding(joglo);

      const jogloGroup = buildingManager.getBuildingGroup('bld_joglo_rot90')!;
      jogloGroup.scale.set(1, 1, 1);
      jogloGroup.updateMatrixWorld(true);

      // Clear previous test furniture cleanly & add a horizontal floor raycast receiver matching Y = 0.50m plinth
      const testFloorMat = new THREE.MeshBasicMaterial();
      const testFloorGeo = new THREE.PlaneGeometry(18, 22);
      testFloorGeo.rotateX(-Math.PI / 2);
      const testFloorMesh = new THREE.Mesh(testFloorGeo, testFloorMat);
      testFloorMesh.name = 'TestPendopoFloorSurface';
      testFloorMesh.position.set(0, 0.50, 0);
      jogloGroup.add(testFloorMesh);
      jogloGroup.updateMatrixWorld(true);

      const camera = new THREE.PerspectiveCamera(75, 16 / 9, 0.1, 1000);
      const mockDom = { addEventListener: vi.fn(), removeEventListener: vi.fn() } as unknown as HTMLElement;
      const controller = new FirstPersonController(camera, mockDom, buildingManager);

      const mockEngine = {
        scene,
        buildingManager,
        executeCommand: (cmd: any) => cmd.execute(),
      } as any;
      controller.engine = mockEngine;
      controller.isActive = true;
      controller.setHandsFreeMode(false);
      controller.insideBuildingId = 'bld_joglo_rot90';
      controller.insideBuildingName = joglo.name;
      controller.activeDockTab = 'furniture';
      controller.activeTool = 'pointer';
      controller.selectedFurnitureId = 'sofa_l';
      controller.currentFloor = 1;
      controller.placementRotation = Math.PI / 2;

      // Aim camera from (-43.5, 2.15, -49.5) directly down at world floor point (-40.5, 0.50, -45.5)
      // Note: both dx (+1.5m) and dz (+2.5m) are asymmetric so any 180-deg rotation sign error is glaringly exposed!
      const aimedWorldFloor = new THREE.Vector3(-40.5, 0.50, -45.5);
      camera.position.set(-43.5, 2.15, -49.5);
      camera.lookAt(aimedWorldFloor);
      camera.updateMatrixWorld(true);

      controller['updateCenterRaycast']();
      expect(controller.isPlacementValid, 'Target spot on Pendopo floor should be valid').toBe(true);
      expect(controller.currentPlacementTarget.x).toBeCloseTo(aimedWorldFloor.x, 1);
      expect(controller.currentPlacementTarget.y).toBeCloseTo(aimedWorldFloor.y, 1);
      expect(controller.currentPlacementTarget.z).toBeCloseTo(aimedWorldFloor.z, 1);

      // Update ghost preview then place furniture
      controller.updateGhostPreview();
      expect(controller.ghostGroup).not.toBeNull();

      controller.executePlacement();

      // Verify stored data
      const placed = joglo.userData?.placedFurniture as PlacedFurnitureData[];
      expect(placed.length).toBe(1);
      expect(placed[0].isGroupLocalY).toBe(true);
      expect(placed[0].position[1]).toBeCloseTo(0.51, 2); // raycast floor Y (0.50) + 0.01m

      // Verify 3D mesh hierarchy visibility, culling disabled, opaque materials & world transform
      const dynGrp = jogloGroup.getObjectByName('DynamicFurnitureGroup') as THREE.Group;
      expect(dynGrp).toBeDefined();
      expect(dynGrp.parent).toBe(jogloGroup);
      expect(dynGrp.visible).toBe(true);
      expect(dynGrp.frustumCulled).toBe(false);
      expect(dynGrp.matrixAutoUpdate).toBe(true);

      const placedMesh = dynGrp.children.find((c) => c.userData?.furnitureId === placed[0].id)!;
      expect(placedMesh).toBeDefined();
      expect(placedMesh.visible).toBe(true);
      expect(placedMesh.frustumCulled).toBe(false);
      expect(placedMesh.matrixAutoUpdate).toBe(true);

      placedMesh.traverse((child) => {
        expect(child.visible).toBe(true);
        expect(child.frustumCulled).toBe(false);
        expect(child.matrixAutoUpdate).toBe(true);
        if ((child as THREE.Mesh).isMesh) {
          const mat = (child as THREE.Mesh).material as THREE.Material;
          expect(mat.transparent).toBe(false);
          expect(mat.opacity).toBe(1.0);
          expect(mat.depthWrite).toBe(true);
        }
      });

      // Settle pop-in spring and verify world position equals aimedWorldFloor (+0.01 Y) and NEVER mirrored
      springAnimator.update(performance.now() + 300);
      jogloGroup.updateMatrixWorld(true);
      expect(placedMesh.scale.x).toBeCloseTo(1.0, 2);
      expect(placedMesh.scale.y).toBeCloseTo(1.0, 2);
      expect(placedMesh.scale.z).toBeCloseTo(1.0, 2);

      const actualWorldPos = new THREE.Vector3();
      placedMesh.getWorldPosition(actualWorldPos);
      expect(actualWorldPos.x, 'World X must match aimed cursor X, not mirrored').toBeCloseTo(aimedWorldFloor.x, 1);
      expect(actualWorldPos.z, 'World Z must match aimed cursor Z, not mirrored').toBeCloseTo(aimedWorldFloor.z, 1);
      expect(actualWorldPos.y, 'World Y must sit cleanly atop 0.50m stone plinth').toBeCloseTo(0.51, 2);

      // Validity check: 180-degree opposite corner (-43.5, -50.5) in world coords must NOT report false overlap
      const oppositeLocal = jogloGroup.worldToLocal(new THREE.Vector3(-43.5, 0.50, -50.5));
      const oppositeCheck = controller.checkFurniturePlacementValidity(
        joglo,
        oppositeLocal.x,
        oppositeLocal.z,
        'sofa_l',
        0,
        1
      );
      expect(oppositeCheck.valid, 'Opposite side of Pendopo must NOT false-overlap').toBe(true);

      // Direct placed local coordinate MUST trigger overlap (when checking placement at same local spot)
      const sameSpotCheck = controller.checkFurniturePlacementValidity(
        joglo,
        placed[0].position[0],
        placed[0].position[2],
        'sofa_l',
        0,
        1
      );
      expect(sameSpotCheck.valid).toBe(false);
      expect(sameSpotCheck.reason).toBe('overlap');

      // Clear ghost preview without losing placed furniture opacity
      controller.clearGhostPreview();
      placedMesh.traverse((child) => {
        if ((child as THREE.Mesh).isMesh) {
          const mat = (child as THREE.Mesh).material as THREE.Material;
          expect(mat.transparent).toBe(false);
          expect(mat.opacity).toBe(1.0);
        }
      });
    });

    it('keeps MoveFurnitureCommand furniture and children opaque, visible, and at accurate group-local Y on undo/redo', () => {
      const ruko: BuildingInstance = {
        id: 'bld_ruko_rot',
        presetKey: 'ruko_3fl',
        name: 'Ruko Malioboro',
        category: 'commercial',
        position: new THREE.Vector3(35, 0, 12),
        rotationY: -Math.PI / 2,
        width: 8,
        length: 14,
        floorCount: 2,
        floorHeight: 4.5,
        plinthHeight: 0.45,
        roofType: 'flat',
        roofOverhang: 0.6,
        wallMaterial: 'plaster',
        wallColor: '#ffffff',
        roofMaterial: 'concrete',
      };
      buildingManager.addBuilding(ruko);

      const mockEngine = {
        scene,
        buildingManager,
        executeCommand: (cmd: any) => cmd.execute(),
      } as any;

      const prevTable: PlacedFurnitureData = {
        id: 'fur_table_1',
        type: 'dining_set',
        name: 'Meja Makan + 4 Kursi',
        position: [1.0, 0.46, -1.5],
        rotationY: 0,
        floorIndex: 1,
        slot: 'floor',
        isGroupLocalY: true,
      };
      const placeCmd = new PlaceFurnitureCommand(mockEngine, 'bld_ruko_rot', prevTable);
      placeCmd.execute();

      const nextTable: PlacedFurnitureData = {
        ...prevTable,
        position: [-1.2, 0.46, 2.0],
        rotationY: Math.PI * 0.5,
      };
      const moveCmd = new MoveFurnitureCommand(mockEngine, 'bld_ruko_rot', prevTable, nextTable);
      moveCmd.execute();

      const grp = buildingManager.getBuildingGroup('bld_ruko_rot')!;
      springAnimator.update(performance.now() + 300);
      grp.updateMatrixWorld(true);

      const dyn = grp.getObjectByName('DynamicFurnitureGroup')!;
      const movedObj = dyn.children.find((c) => c.userData?.furnitureId === 'fur_table_1')!;
      expect(movedObj).toBeDefined();
      expect(movedObj.visible).toBe(true);
      expect(movedObj.frustumCulled).toBe(false);
      expect(movedObj.position.y).toBeCloseTo(0.46, 2);

      movedObj.traverse((child) => {
        if ((child as THREE.Mesh).isMesh) {
          const mat = (child as THREE.Mesh).material as THREE.Material;
          expect(mat.transparent).toBe(false);
          expect(mat.opacity).toBe(1.0);
          expect(mat.depthWrite).toBe(true);
        }
      });

      moveCmd.undo();
      const undoneObj = dyn.children.find((c) => c.userData?.furnitureId === 'fur_table_1')!;
      expect(undoneObj.visible).toBe(true);
      expect(undoneObj.position.x).toBeCloseTo(1.0, 2);
      expect(undoneObj.position.z).toBeCloseTo(-1.5, 2);
    });
  });

  // =========================================================================
  // 3. FIRST-PERSON LOD NEVER HIDES FURNITURE < 110M OR OPEN PAVILIONS
  // =========================================================================
  describe('Tahap 3: First-Person Spatial LOD Preservation & Glass Exclusion', () => {
    it('keeps DynamicFurnitureGroup and open-wall InteriorDetails visible < 110m even when currentIndoorBuildingId targets another building', () => {
      const pendopo: BuildingInstance = {
        id: 'bld_pendopo_lod',
        presetKey: 'pendopo_open',
        name: 'Pendopo Terbuka',
        category: 'public',
        position: new THREE.Vector3(0, 0, 0),
        rotationY: Math.PI / 2,
        width: 14,
        length: 14,
        floorCount: 1,
        floorHeight: 4.5,
        plinthHeight: 0.50,
        roofType: 'joglo',
        roofOverhang: 1.8,
        wallMaterial: 'wood',
        wallColor: '#78350f',
        roofMaterial: 'clay_tile',
      };
      const neighborRuko: BuildingInstance = {
        id: 'bld_neighbor_ruko',
        presetKey: 'ruko_3fl',
        name: 'Ruko Sebelah',
        category: 'commercial',
        position: new THREE.Vector3(0, 0, 20),
        rotationY: 0,
        width: 8,
        length: 12,
        floorCount: 2,
        floorHeight: 4.0,
        roofType: 'flat',
        roofOverhang: 0.5,
        wallMaterial: 'plaster',
        wallColor: '#ffffff',
        roofMaterial: 'concrete',
      };
      buildingManager.addBuilding(pendopo);
      buildingManager.addBuilding(neighborRuko);

      buildingManager.attachFurniture('bld_pendopo_lod', {
        id: 'fur_pendopo_sofa',
        type: 'sofa_l',
        name: 'Sofa Pendopo',
        position: [1.5, 0.51, 2.0],
        rotationY: 0,
        floorIndex: 1,
        isGroupLocalY: true,
      });

      const pendopoGrp = buildingManager.getBuildingGroup('bld_pendopo_lod')!;
      const pendopoDyn = pendopoGrp.getObjectByName('DynamicFurnitureGroup')!;
      const pendopoInterior = pendopoGrp.getObjectByName('InteriorDetails')!;
      const rukoGrp = buildingManager.getBuildingGroup('bld_neighbor_ruko')!;
      const rukoInterior = rukoGrp.getObjectByName('InteriorDetails')!;

      // Case A: updateSpatialLOD in First-Person Mode while standing at door threshold (indoor = ruko, camera 15m from pendopo)
      buildingManager.updateSpatialLOD(new THREE.Vector3(0, 1.65, 15), true, 'bld_neighbor_ruko', true);
      expect(pendopoDyn.visible, 'Pendopo DynamicFurnitureGroup must stay visible < 110m').toBe(true);
      expect(pendopoInterior.visible, 'Open-plan Pendopo InteriorDetails must stay visible < 110m').toBe(true);
      expect(rukoInterior.visible, 'Host Ruko interior stays visible').toBe(true);

      // Case B: updateLOD in first_person mode at ~45m (> 30m nearThreshold, < 110m FP radius) while indoor host = neighbor
      buildingManager.updateLOD(
        new THREE.Vector3(0, 1.65, 55),
        'first_person',
        false,
        false,
        60,
        'high',
        'bld_neighbor_ruko'
      );
      expect(pendopoDyn.visible, 'Pendopo placed furniture stays visible < 110m in First-Person Mode').toBe(true);
      expect(pendopoInterior.visible, 'Open-plan Pendopo interior stays visible < 110m').toBe(true);

      // Verify neighbor interior follows v5.0 Smart Hybrid Culling (< 55m visible, >= 55m culled unless X-Ray)
      buildingManager.updateLOD(
        new THREE.Vector3(0, 1.65, -45),
        'first_person',
        false,
        false,
        60,
        'high',
        'bld_pendopo_lod'
      );
      expect(rukoGrp.visible, 'Neighbor exterior remains 100% visible in First-Person').toBe(true);
      expect(rukoInterior.visible, 'Neighbor interior >= 55m is smart-culled in First-Person').toBe(false);

      buildingManager.updateLOD(
        new THREE.Vector3(0, 1.65, -20),
        'first_person',
        false,
        false,
        60,
        'high',
        'bld_pendopo_lod'
      );
      expect(rukoInterior.visible, 'Neighbor interior < 55m remains visible in First-Person').toBe(true);

      // Verify windowGlassMeshes NEVER captures placed furniture
      const glassList = (pendopoGrp.userData.windowGlassMeshes || []) as THREE.Mesh[];
      for (const gm of glassList) {
        expect(gm.userData?.isFurniture).not.toBe(true);
      }

      // Case C: Beyond 55m (140m) in First-Person Smart Hybrid Culling -> exterior stays 100% visible,
      // interior/placedFurniture culls until < 55m or X-Ray active, while preserving G6 placedFurniture array
      buildingManager.updateLOD(
        new THREE.Vector3(0, 1.65, 140),
        'first_person',
        false,
        false,
        60,
        'high',
        null
      );
      expect(pendopoGrp.visible).toBe(true);
      expect(pendopoDyn.visible).toBe(false);
      expect(pendopo.userData?.placedFurniture?.length).toBe(1);

      // X-Ray active restores visibility even at 140m
      buildingManager.updateLOD(
        new THREE.Vector3(0, 1.65, 140),
        'first_person',
        false,
        false,
        60,
        'high',
        null,
        0,
        55.0,
        true
      );
      expect(pendopoDyn.visible).toBe(true);
    });
  });
});

