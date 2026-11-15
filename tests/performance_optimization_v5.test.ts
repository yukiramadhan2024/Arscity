import { describe, it, expect, beforeEach, vi } from 'vitest';
import * as THREE from 'three';
import { BuildingManager } from '../src/buildings/BuildingManager';
import { BuildingInstance, PREFAB_CATALOG } from '../src/buildings/PrefabTypes';
import { PrefabMeshBuilder } from '../src/buildings/PrefabMeshBuilder';
import {
  FirstPersonFurnitureBuilder,
  FIRST_PERSON_FURNITURE_CATALOG
} from '../src/buildings/FirstPersonFurnitureCatalog';
import { FirstPersonController } from '../src/core/engine/FirstPersonController';
import { CameraController } from '../src/core/engine/CameraController';
import { freezeStaticHierarchy } from '../src/core/engine/MatrixOptimizer';
import {
  RaycastManager,
  getCachedWorldBoundingSphere,
  doesRayIntersectCachedSphere
} from '../src/core/engine/RaycastManager';
import { LightingSystem } from '../src/core/engine/LightingSystem';
import { GRAPHICS_PRESETS } from '../src/core/engine/GraphicsPresets';
import { MaterialLibrary } from '../src/materials/MaterialLibrary';
import { GridSystem } from '../src/world/GridSystem';
import { ThermalComfortEngine } from '../src/world/ThermalComfortEngine';
import { SolarAnalyzer } from '../src/analysis/SolarAnalyzer';
import { LotManager } from '../src/zones/LotManager';
import { RoadManager } from '../src/roads/RoadManager';
import { InteriorInteractiveSystem } from '../src/buildings/InteriorInteractiveSystem';
import { Terrain } from '../src/world/Terrain';

function makeBuilding(id: string, x: number, z: number, presetKey: string = 'house_36'): BuildingInstance {
  const preset = PREFAB_CATALOG[presetKey] || PREFAB_CATALOG.house_36;
  return {
    id,
    presetKey: preset.key,
    name: `${preset.name} (${id})`,
    category: preset.category,
    position: new THREE.Vector3(x, 0, z),
    rotationY: 0,
    width: preset.defaultWidth,
    length: preset.defaultLength,
    floorCount: preset.defaultFloorCount,
    floorHeight: preset.floorHeight,
    roofType: preset.defaultRoofType,
    roofOverhang: preset.defaultRoofOverhang,
    wallMaterial: preset.defaultWallMaterial,
    wallColor: preset.defaultWallColor,
    roofMaterial: preset.defaultRoofMaterial,
  };
}

function makeMockDom(): HTMLElement {
  return {
    clientWidth: 800,
    clientHeight: 600,
    addEventListener: () => {},
    removeEventListener: () => {},
    requestPointerLock: () => {},
    getBoundingClientRect: () => ({ left: 0, top: 0, width: 800, height: 600 }),
  } as unknown as HTMLElement;
}

describe('Arscity Engine Performance Optimization Suite (Stages 1-5)', () => {
  let scene: THREE.Scene;

  beforeEach(() => {
    scene = new THREE.Scene();
    InteriorInteractiveSystem.getInstance().clearAll();
  });

  // =========================================================================
  // STAGE 1: Decoupling Simulation SNI, Amortization, & Semi-Fixed Timestep
  // =========================================================================
  describe('Stage 1: Simulation Decoupling, Amortization & Semi-Fixed Timestep', () => {
    it('clamps deltaTime to safeDt <= 0.05s in FirstPersonController and CameraController', () => {
      const camera = new THREE.PerspectiveCamera(60, 1.33, 0.2, 2000);
      const dom = makeMockDom();
      const terrain = new Terrain(scene, 400);
      const bm = new BuildingManager(scene);

      const fpc = new FirstPersonController(camera, dom, bm, terrain);
      fpc.position.set(0, 1.65, 0);
      fpc.yaw = 0;
      fpc.isActive = true;
      // Hold W key to move forward
      (fpc as any).keysDown.add('KeyW');

      const startPos = fpc.position.clone();
      // Simulate massive 2.5s browser-tab switch spike
      fpc.update(2.5);
      const displacement = Math.hypot(fpc.position.x - startPos.x, fpc.position.z - startPos.z);

      // Even at sprint speed (7.5 m/s), max movement in clamped 0.05s step is <= 0.4m (instead of 10-18m)
      expect(displacement).toBeLessThan(0.5);
      expect(displacement).toBeGreaterThan(0);

      // CameraController drone fly spike test
      const camCtrl = new CameraController(dom);
      camCtrl.setDroneMode(true);
      camCtrl.enabled = true;
      (camCtrl as any).keysDown.add('KeyW');
      const camStart = camCtrl.camera.position.clone();
      camCtrl.update(2.5);
      const camDisp = camCtrl.camera.position.distanceTo(camStart);
      expect(camDisp).toBeLessThan(2.5);
      expect(camDisp).toBeGreaterThan(0);

      camCtrl.dispose();
      fpc.dispose();
    });

    it('throttles SNI micro-room telemetry to 200ms or > 0.8m displacement', () => {
      const camera = new THREE.PerspectiveCamera(60, 1.33, 0.2, 2000);
      const dom = makeMockDom();
      const bm = new BuildingManager(scene);
      const bld = makeBuilding('sni_bld_1', 0, 0, 'house_36');
      bm.addBuilding(bld);

      const fpc = new FirstPersonController(camera, dom, bm);
      fpc.insideBuildingId = bld.id;
      fpc.currentFloor = 1;
      fpc.position.set(0, 2.0, 0);

      // First call evaluates and increments count
      const m1 = fpc.getCurrentRoomMetrics();
      expect(fpc.roomMetricsEvalCount).toBe(1);

      // Repeated high-frequency calls (144Hz simulation) within <200ms & <0.8m hit cache
      for (let i = 0; i < 20; i++) {
        fpc.position.set(0.01 * i, 2.0, 0);
        const m = fpc.getCurrentRoomMetrics();
        expect(m).toBe(m1);
      }
      expect(fpc.roomMetricsEvalCount).toBe(1);

      // Moving > 0.8m forces fresh re-evaluation immediately
      fpc.position.set(1.2, 2.0, 0);
      fpc.getCurrentRoomMetrics();
      expect(fpc.roomMetricsEvalCount).toBe(2);

      // Changing ceiling light state key also invalidates cache cleanly
      fpc.isCeilingLightOn = !fpc.isCeilingLightOn;
      fpc.getCurrentRoomMetrics();
      expect(fpc.roomMetricsEvalCount).toBe(3);

      fpc.dispose();
    });

    it('amortizes ThermalComfortEngine and SolarAnalyzer evaluations at <= 5 items per frame', () => {
      const bm = new BuildingManager(scene);
      const lots = new LotManager(scene, bm);

      for (let i = 0; i < 12; i++) {
        lots.createLot(new THREE.Vector3((i % 4) * 20, 0, Math.floor(i / 4) * 25), 14, 20, 'residential');
        bm.addBuilding(makeBuilding(`solar_bld_${i}`, (i % 4) * 20, Math.floor(i / 4) * 25));
      }

      const thermal = new ThermalComfortEngine(bm, undefined, undefined, lots);
      thermal.scheduleRecalculate();
      expect(thermal.isAmortizing).toBe(true);

      const batch1 = thermal.processAmortizedStep(5);
      const batch2 = thermal.processAmortizedStep(5);
      const batch3 = thermal.processAmortizedStep(5);
      const batch4 = thermal.processAmortizedStep(5);

      expect(batch1).toBe(5);
      expect(batch2).toBe(5);
      expect(batch3).toBe(2);
      expect(batch4).toBe(0);
      expect(thermal.isAmortizing).toBe(false);

      const solar = new SolarAnalyzer(bm, scene);
      // setHeatmapVisible automatically processes first 5 buildings
      solar.setHeatmapVisible(true, 14.0, 172);
      const sBatch2 = solar.processAmortizedStep(5);
      const sBatch3 = solar.processAmortizedStep(5);
      const sBatch4 = solar.processAmortizedStep(5);

      expect(sBatch2).toBe(5);
      expect(sBatch3).toBe(2);
      expect(sBatch4).toBe(0);
    });
  });

  // =========================================================================
  // STAGE 2: Material Pooling & Static Matrix Freezing
  // =========================================================================
  describe('Stage 2: Material Pooling & Static Matrix Freezing', () => {
    it('pools Standard and Basic materials deterministically without duplicates', () => {
      const matLib = MaterialLibrary.getInstance();
      let factoryCalls = 0;
      const m1 = matLib.getPooledStandardMaterial('v5_test_pooled_std', () => {
        factoryCalls++;
        return new THREE.MeshStandardMaterial({ color: 0x072d59 });
      });
      const m2 = matLib.getPooledStandardMaterial('v5_test_pooled_std', () => {
        factoryCalls++;
        return new THREE.MeshStandardMaterial({ color: 0xffffff });
      });

      expect(m1).toBe(m2);
      expect(factoryCalls).toBe(1);
      expect(m1.userData.isSharedMaterial).toBe(true);

      let basicCalls = 0;
      const b1 = matLib.getPooledBasicMaterial('v5_test_pooled_basic', () => {
        basicCalls++;
        return new THREE.MeshBasicMaterial({ color: 0xfd6e8e });
      });
      const b2 = matLib.getPooledBasicMaterial('v5_test_pooled_basic', () => {
        basicCalls++;
        return new THREE.MeshBasicMaterial({ color: 0x000000 });
      });

      expect(b1).toBe(b2);
      expect(basicCalls).toBe(1);
      expect(b1.userData.isSharedMaterial).toBe(true);
    });

    it('freezes static matrices while exempting animated, door, ghost, and dynamic furniture nodes', () => {
      const root = new THREE.Group();
      const staticMesh = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1));
      const fanGroup = new THREE.Group();
      fanGroup.name = 'CeilingFanBlades';
      fanGroup.userData.isAnimated = true;
      const fanBlade = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.05, 0.1));
      fanGroup.add(fanBlade);

      const doorMesh = new THREE.Mesh(new THREE.BoxGeometry(0.9, 2.1, 0.05));
      doorMesh.userData.isDoor = true;

      const dynamicGrp = new THREE.Group();
      dynamicGrp.name = 'DynamicFurnitureGroup';
      dynamicGrp.userData.isDynamic = true;
      const sofa = new THREE.Mesh(new THREE.BoxGeometry(2, 0.8, 1));
      dynamicGrp.add(sofa);

      root.add(staticMesh, fanGroup, doorMesh, dynamicGrp);
      const frozenCount = freezeStaticHierarchy(root);

      expect(frozenCount).toBe(1);
      expect(staticMesh.matrixAutoUpdate).toBe(false);
      expect(fanGroup.matrixAutoUpdate).toBe(true);
      expect(fanBlade.matrixAutoUpdate).toBe(true);
      expect(doorMesh.matrixAutoUpdate).toBe(true);
      expect(dynamicGrp.matrixAutoUpdate).toBe(true);
      expect(sofa.matrixAutoUpdate).toBe(true);
    });
  });

  // =========================================================================
  // STAGE 3: Instanced Road Props & Static Matrix Freezing
  // =========================================================================
  describe('Stage 3: Road Instancing & Matrix Freezing', () => {
    it('batches corridor trees, street lamps, bollards, benches, and planter pits via InstancedMesh', () => {
      const roadMgr = new RoadManager(scene);
      const edge = roadMgr.addRoad(
        new THREE.Vector3(-60, 0, 0),
        new THREE.Vector3(60, 0, 0),
        'arterial'
      );
      expect(edge).not.toBeNull();

      let instancedCount = 0;
      let staticFrozenMeshes = 0;
      roadMgr.masterGroup.traverse((obj) => {
        if ((obj as THREE.InstancedMesh).isInstancedMesh) {
          instancedCount++;
        }
        if ((obj as THREE.Mesh).isMesh && !obj.userData?.isDynamic && !obj.userData?.isAnimated) {
          if (!obj.matrixAutoUpdate) staticFrozenMeshes++;
        }
      });

      expect(instancedCount).toBeGreaterThanOrEqual(4);
      expect(staticFrozenMeshes).toBeGreaterThan(0);

      roadMgr.dispose();
    });
  });

  // =========================================================================
  // STAGE 4: Shadow Budget, Graphics Presets & LOD Hysteresis
  // =========================================================================
  describe('Stage 4: Shadow Overdraw Culling & LOD Hysteresis', () => {
    it('configures 2048/90m on default & High presets while preserving 4096/150m on Ultra', () => {
      const lighting = new LightingSystem(scene);
      expect(lighting.sunLight.shadow.mapSize.width).toBe(2048);
      expect(lighting.sunLight.shadow.camera.right).toBe(90);

      expect(GRAPHICS_PRESETS.high.shadowMapSize).toBe(2048);
      expect(GRAPHICS_PRESETS.high.shadowFrustumRadius).toBe(90);
      expect(GRAPHICS_PRESETS.ultra.shadowMapSize).toBe(4096);
      expect(GRAPHICS_PRESETS.ultra.shadowFrustumRadius).toBe(150);

      lighting.setGraphicsQuality('ultra');
      expect(lighting.sunLight.shadow.mapSize.width).toBe(4096);
      expect(lighting.sunLight.shadow.camera.right).toBe(150);

      lighting.setGraphicsQuality('high');
      expect(lighting.sunLight.shadow.mapSize.width).toBe(2048);
      expect(lighting.sunLight.shadow.camera.right).toBe(90);

      lighting.dispose();
    });

    it('disables castShadow on all First-Person furniture items and architectural micro-details', () => {
      for (const item of FIRST_PERSON_FURNITURE_CATALOG) {
        const furGrp = FirstPersonFurnitureBuilder.buildFurniture(item.id);
        expect(furGrp).not.toBeNull();
        furGrp?.traverse((child) => {
          if ((child as THREE.Mesh).isMesh) {
            expect(child.castShadow, `Furniture ${item.id} mesh ${child.name} must not castShadow`).toBe(false);
          }
        });
      }

      const bm = new BuildingManager(scene);
      const bld = makeBuilding('shadow_audit_bld', 0, 0, 'ruko_3fl');
      bm.addBuilding(bld);
      const grp = bm.getBuildingGroup(bld.id)!;
      const details = grp.getObjectByName('DetailPropsGroup');
      details?.traverse((obj) => {
        if ((obj as THREE.Mesh).isMesh) {
          expect(obj.castShadow, `Detail prop ${obj.name} must not castShadow`).toBe(false);
        }
      });
    });

    it('keeps 100% visibility at all distances in FP mode (spatial culling disabled) without mutating shared glass', () => {
      const bm = new BuildingManager(scene);
      const bld = makeBuilding('lod_hyst_bld', 0, 0, 'house_36');
      bm.addBuilding(bld);
      const grp = bm.getBuildingGroup(bld.id)!;
      const matLib = MaterialLibrary.getInstance();
      const origTransparent = matLib.kacaDekat.transparent;
      const origDepthWrite = matLib.kacaDekat.depthWrite;

      // Building half extents are <= ~6m, so measure camera from Z beyond footprint
      const edgeZ = (bld.length * 0.5);
      // 1. Inside 108m -> visible
      bm.updateLOD(new THREE.Vector3(0, 1.65, edgeZ + 100), 'first_person');
      expect(grp.visible).toBe(true);

      // 2. Move into 110m distance -> remains visible
      bm.updateLOD(new THREE.Vector3(0, 1.65, edgeZ + 110), 'first_person');
      expect(grp.visible).toBe(true);

      // 3. Move beyond 112m -> remains 100% visible in First-Person
      bm.updateLOD(new THREE.Vector3(0, 1.65, edgeZ + 115), 'first_person');
      expect(grp.visible).toBe(true);

      // 4. Far 250m -> still 100% visible in First-Person
      bm.updateLOD(new THREE.Vector3(0, 1.65, edgeZ + 250), 'first_person');
      expect(grp.visible).toBe(true);

      // 5. Return <= 108m -> still visible
      bm.updateLOD(new THREE.Vector3(0, 1.65, edgeZ + 105), 'first_person');
      expect(grp.visible).toBe(true);

      // Verify shared glass material flags were never mutated during LOD updates
      expect(matLib.kacaDekat.transparent).toBe(origTransparent);
      expect(matLib.kacaDekat.depthWrite).toBe(origDepthWrite);

      // Verify Orbit mode restores visibility unconditionally
      bm.updateLOD(new THREE.Vector3(0, 100, 400), 'orbit');
      expect(grp.visible).toBe(true);
    });
  });

  // =========================================================================
  // STAGE 5: Spatial Raycast Broadphase, Cached Spheres & Feature Regressions
  // =========================================================================
  describe('Stage 5: Spatial Raycasting & Feature Preservation Regressions', () => {
    it('caches bounding spheres for static groups and bypasses caching for isDynamic objects', () => {
      const staticGrp = new THREE.Group();
      const box = new THREE.Mesh(new THREE.BoxGeometry(4, 4, 4));
      staticGrp.add(box);
      scene.add(staticGrp);

      const s1 = getCachedWorldBoundingSphere(staticGrp);
      const s2 = getCachedWorldBoundingSphere(staticGrp);
      expect(s1).toBe(s2);
      expect(staticGrp.userData._cachedBoundingSphere).toBeDefined();

      // Dynamic group (like DynamicFurnitureGroup) is always recomputed when mutated
      const dynGrp = new THREE.Group();
      dynGrp.userData.isDynamic = true;
      const small = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1));
      dynGrp.add(small);
      scene.add(dynGrp);

      const d1 = getCachedWorldBoundingSphere(dynGrp).radius;
      const huge = new THREE.Mesh(new THREE.BoxGeometry(10, 10, 10));
      huge.position.set(10, 0, 0);
      dynGrp.add(huge);
      const d2 = getCachedWorldBoundingSphere(dynGrp).radius;
      expect(d2).toBeGreaterThan(d1);

      const ray = new THREE.Ray(new THREE.Vector3(0, 2, 10), new THREE.Vector3(0, 0, -1));
      expect(doesRayIntersectCachedSphere(ray, staticGrp)).toBe(true);
    });

    it('strictly skips brute-force raycast fallback for spatial-managed entities and cleanly untracks removed parents', () => {
      const camera = new THREE.PerspectiveCamera(60, 1, 0.1, 500);
      camera.position.set(0, 10, 50);
      camera.lookAt(0, 0, 0);
      camera.updateMatrixWorld(true);

      const dom = makeMockDom();
      const grid = new GridSystem(scene);
      const rm = new RaycastManager(dom, camera, grid, scene);
      const bm = new BuildingManager(scene);
      bm.setRaycastManager(rm);

      const bld = makeBuilding('spatial_bld', 0, 0, 'house_36');
      bm.addBuilding(bld);

      // Aim mouse far off to empty sky/margin away from (0,0)
      rm.updateMousePosition(10, 10);
      const raycasterSpy = vi.spyOn((rm as any).raycaster, 'intersectObjects');
      const missHits = rm.raycastObjects([bm.masterGroup]);
      expect(missHits.length).toBe(0);
      expect(raycasterSpy).not.toHaveBeenCalled();

      // Now aim directly at building center (0, 0) -> (400, 300)
      rm.updateMousePosition(400, 300);
      const directHits = rm.raycastObjects([bm.masterGroup]);
      expect(directHits.length).toBeGreaterThan(0);

      // Remove building (BuildingManager calls masterGroup.remove BEFORE unregisterSpatialObject)
      bm.removeBuilding(bld.id);
      expect(rm.spatialGrid.getItemCount()).toBe(0);
      const afterRemoveHits = rm.raycastObjects([bm.masterGroup]);
      expect(afterRemoveHits.length).toBe(0);

      raycasterSpy.mockRestore();
      rm.dispose();
    });

    it('preserves Miniopolis SubPart selection, Stretch Building resize, and First-Person furniture placement', () => {
      const bm = new BuildingManager(scene);
      const bld = makeBuilding('miniopolis_bld', 0, 0, 'ruko_3fl');
      bm.addBuilding(bld);

      const grp = bm.getBuildingGroup(bld.id)!;
      const ext = grp.getObjectByName('ExteriorShell')!;
      expect(ext).toBeDefined();
      expect(grp.getObjectByName('SubPart_main_tower')).toBeDefined();
      expect(grp.getObjectByName('SubPart_podium_base')).toBeDefined();

      // Stretch Building: update main_tower subPart floors
      const prevFloors = bld.floorCount;
      bm.resizeBuildingSubPart(bld.id, 'main_tower', { partFloors: prevFloors + 2 });
      const updatedBld = bm.buildings.get(bld.id)!;
      expect(updatedBld.floorCount).toBe(prevFloors + 2);

      // First-Person furniture attachment into DynamicFurnitureGroup
      const furMesh = bm.attachFurniture(bld.id, {
        id: 'fp_fur_test_1',
        type: 'sofa_3seater',
        name: 'Sofa Uji',
        position: [0, 0, 1],
        rotationY: 0,
        floorIndex: 1,
        slot: 'floor',
      });
      expect(furMesh).not.toBeNull();
      const updatedGrp = bm.getBuildingGroup(bld.id)!;
      const dynGrp = updatedGrp.getObjectByName('DynamicFurnitureGroup')!;
      expect(dynGrp).toBeDefined();
      expect(dynGrp.userData.isDynamic).toBe(true);
      expect(dynGrp.matrixAutoUpdate).toBe(true);

      // Verify JSON export integrity preserves subParts and placedFurniture
      const jsonStr = JSON.stringify(updatedBld);
      const parsed = JSON.parse(jsonStr);
      expect(parsed.userData.placedFurniture.length).toBe(1);
      expect(parsed.floorCount).toBe(prevFloors + 2);
    });
  });
});
