import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import * as THREE from 'three';
import * as fs from 'fs';
import * as path from 'path';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { FirstPersonController } from '../src/core/engine/FirstPersonController';
import { BuildingManager } from '../src/buildings/BuildingManager';
import { BuildingInstance } from '../src/buildings/PrefabTypes';
import { InteriorLayoutFactory } from '../src/buildings/InteriorLayoutFactory';
import { InteriorMeshBuilder } from '../src/buildings/InteriorMeshBuilder';
import { InteriorInteractiveSystem } from '../src/buildings/InteriorInteractiveSystem';
import { FirstPersonFurnitureBuilder } from '../src/buildings/FirstPersonFurnitureCatalog';
import { MaterialLibrary } from '../src/materials/MaterialLibrary';
import * as uiStoreModule from '../src/ui/state/useUIStore';
import { FirstPersonHUD } from '../src/ui/components/FirstPersonHUD';

const { useUIStore } = uiStoreModule;

function createMockDomElement(): HTMLElement {
  return {
    requestPointerLock: () => {},
    addEventListener: () => {},
    removeEventListener: () => {}
  } as unknown as HTMLElement;
}

describe('v4.14 Regression: Hands-Free Mode, X-Ray Phasing & Japandi Interior', () => {
  let scene: THREE.Scene;
  let buildingManager: BuildingManager;
  let camera: THREE.PerspectiveCamera;
  let controller: FirstPersonController;

  beforeEach(() => {
    scene = new THREE.Scene();
    buildingManager = new BuildingManager(scene);
    camera = new THREE.PerspectiveCamera(75, 16 / 9, 0.1, 1000);
    controller = new FirstPersonController(camera, createMockDomElement(), buildingManager);
    InteriorInteractiveSystem.getInstance().clearAll();
  });

  afterEach(() => {
    controller.exit();
    InteriorInteractiveSystem.getInstance().clearAll();
    buildingManager.dispose();
  });

  it('1. Defaults to Hands-Free Mode on enter() and blocks placement/removal until H or Tab', () => {
    const joglo: BuildingInstance = {
      id: 'bld_hf_joglo',
      presetKey: 'joglo',
      name: 'Pendopo Test',
      category: 'public',
      position: new THREE.Vector3(0, 0, 0),
      rotationY: 0,
      width: 14,
      length: 14,
      floorCount: 1,
      floorHeight: 4.5,
      roofType: 'joglo',
      roofOverhang: 1.5,
      wallMaterial: 'plaster',
      wallColor: '#EFECE4',
      roofMaterial: 'clay_tile',
      userData: { placedFurniture: [] }
    };
    buildingManager.addBuilding(joglo);
    const jGrp = buildingManager.getBuildingGroup('bld_hf_joglo')!;
    const floorMat = new THREE.MeshBasicMaterial();
    const floorGeo = new THREE.PlaneGeometry(14, 14);
    floorGeo.rotateX(-Math.PI / 2);
    const floorReceiver = new THREE.Mesh(floorGeo, floorMat);
    floorReceiver.position.set(0, 0.4, 0);
    floorReceiver.userData = { surfaceType: 'floor', buildingId: 'bld_hf_joglo' };
    jGrp.add(floorReceiver);
    jGrp.updateMatrixWorld(true);

    controller.engine = {
      scene,
      buildingManager,
      executeCommand: (cmd: any) => cmd.execute()
    } as any;

    controller.enter(new THREE.Vector3(0, 0, 0), 0);
    expect(controller.fpHandsFreeMode).toBe(true);
    expect(controller.fpGhostWalkXRay).toBe(false);
    expect(useUIStore.getState().fpHandsFreeMode).toBe(true);
    expect(useUIStore.getState().fpGhostWalkXRay).toBe(false);

    // Even when aiming directly at floor inside building in Hands-Free, ghost preview and placement are blocked
    controller.insideBuildingId = 'bld_hf_joglo';
    controller.activeDockTab = 'furniture';
    controller.selectedFurnitureId = 'sofa_l';
    camera.position.set(0, 2.0, 2.0);
    camera.lookAt(0, 0.4, 0);
    camera.updateMatrixWorld(true);
    (controller as any).updateCenterRaycast();
    expect((controller as any).ghostGroup).toBeNull();

    controller.executePlacement();
    expect(joglo.userData?.placedFurniture?.length ?? 0).toBe(0);

    // Toggle to Mode Tata Perabot via H key handler
    (controller as any).onKeyDown({ code: 'KeyH', preventDefault: () => {} });
    expect(controller.fpHandsFreeMode).toBe(false);
    expect(useUIStore.getState().fpHandsFreeMode).toBe(false);

    (controller as any).updateCenterRaycast();
    expect((controller as any).ghostGroup).not.toBeNull();

    // Toggling back via H clears ghost preview cleanly
    (controller as any).onKeyDown({ code: 'KeyH', preventDefault: () => {} });
    expect(controller.fpHandsFreeMode).toBe(true);
    expect((controller as any).ghostGroup).toBeNull();
  });

  it('2. Supports manual door toggling, seated 1.12m eye height, and manualDoorMode without auto-slam', () => {
    const layouts = InteriorLayoutFactory.getLayoutForBuilding('house_36', 6, 6, 3.2, 1);
    const meshGroup = InteriorMeshBuilder.buildFloorInterior(
      layouts[0],
      0.2,
      3.2,
      'bld_door_house',
      'house_36',
      new THREE.Vector3(0, 0, 0)
    );
    scene.add(meshGroup);
    meshGroup.updateMatrixWorld(true);

    const interactive = InteriorInteractiveSystem.getInstance();
    const doors = Array.from(interactive.doors.values());
    expect(doors.length).toBeGreaterThan(0);

    // Compute world position of first door and verify manualDoorMode = true does NOT auto-open
    const firstDoor = doors[0];
    const doorWorldPos = firstDoor.doorCenterLocal.clone().applyMatrix4(firstDoor.group.matrixWorld);
    interactive.update(0.25, doorWorldPos.clone(), false, true);
    expect(firstDoor.isOpen).toBe(false);
    expect(firstDoor.targetRatio).toBe(0);

    // Raycast targeting finds the door and manual toggle opens & closes it
    const rayOrigin = doorWorldPos.clone().add(new THREE.Vector3(1.4, 0, 0));
    const found = interactive.findTargetDoor(rayOrigin, new THREE.Vector3(-1, 0, 0), 3.0);
    expect(found).not.toBeNull();
    expect(found?.door.id).toBe(firstDoor.id);

    const toggledOpen = interactive.toggleDoor(firstDoor.id, doorWorldPos);
    expect(toggledOpen).toBe(true);
    expect(firstDoor.isOpen).toBe(true);
    expect(firstDoor.targetRatio).toBe(1);

    const toggledClosed = interactive.toggleDoor(firstDoor.id, doorWorldPos);
    expect(toggledClosed).toBe(false);
    expect(firstDoor.isOpen).toBe(false);
    expect(firstDoor.targetRatio).toBe(0);

    // Seated height check: floor + 1.12m eye height (= seat.worldPosition.y + 0.67)
    controller.enter(new THREE.Vector3(0, 0, 0), 0);
    const seat = interactive.getNearestSeat(doorWorldPos, 10.0)!;
    expect(seat).toBeDefined();
    controller.sitDown(seat);
    expect(controller.isSeated).toBe(true);
    expect(controller.position.y).toBeCloseTo(seat.worldPosition.y + 0.67, 2);

    controller.standUp();
    expect(controller.isSeated).toBe(false);
  });

  it('3. X-Ray Phasing Mode bypasses walls, clones Seal Blue #DBF2FC within 35m without mutating cache, and restores originals', () => {
    const nearBld: BuildingInstance = {
      id: 'bld_xray_near',
      presetKey: 'house_36',
      name: 'Near House',
      category: 'residential',
      position: new THREE.Vector3(5, 0, 0),
      rotationY: 0,
      width: 6,
      length: 6,
      floorCount: 1,
      floorHeight: 3.2,
      roofType: 'gable',
      roofOverhang: 0.5,
      wallMaterial: 'plaster',
      wallColor: '#F4F1EA',
      roofMaterial: 'clay_tile'
    };
    const farBld: BuildingInstance = {
      id: 'bld_xray_far',
      presetKey: 'house_36',
      name: 'Far House',
      category: 'residential',
      position: new THREE.Vector3(85, 0, 0),
      rotationY: 0,
      width: 6,
      length: 6,
      floorCount: 1,
      floorHeight: 3.2,
      roofType: 'gable',
      roofOverhang: 0.5,
      wallMaterial: 'plaster',
      wallColor: '#F4F1EA',
      roofMaterial: 'clay_tile'
    };

    buildingManager.addBuilding(nearBld);
    buildingManager.addBuilding(farBld);

    const nearGroup = buildingManager.getBuildingGroup('bld_xray_near')!;
    const farGroup = buildingManager.getBuildingGroup('bld_xray_far')!;

    // Capture original wall/floor materials and MaterialLibrary shared plaster ref
    const sharedPlaster = MaterialLibrary.getInstance().getMaterial('plaster', { color: '#F4F1EA' }) as THREE.MeshStandardMaterial;
    const origWallMats = new Map<THREE.Mesh, THREE.Material | THREE.Material[]>();
    const origFloorMats = new Map<THREE.Mesh, THREE.Material | THREE.Material[]>();
    const farOrigMats = new Map<THREE.Mesh, THREE.Material | THREE.Material[]>();

    nearGroup.traverse((child) => {
      if ((child as THREE.Mesh).isMesh) {
        const m = child as THREE.Mesh;
        const role = m.userData?.xrayRole || m.userData?.surfaceType;
        if (role === 'wall') origWallMats.set(m, m.material);
        if (role === 'floor') origFloorMats.set(m, m.material);
      }
    });
    farGroup.traverse((child) => {
      if ((child as THREE.Mesh).isMesh) {
        farOrigMats.set(child as THREE.Mesh, (child as THREE.Mesh).material);
      }
    });

    expect(origWallMats.size).toBeGreaterThan(0);

    // Enable X-Ray phasing near (0,0,0)
    controller.enter(new THREE.Vector3(0, 0, 0), 0);
    (controller as any).onKeyDown({ code: 'KeyN', preventDefault: () => {} });
    expect(controller.fpGhostWalkXRay).toBe(true);
    expect(useUIStore.getState().fpGhostWalkXRay).toBe(true);

    // Wall collision test must return true (unobstructed walk-through)
    const canWalkThroughWall = (controller as any).testWallCollision(new THREE.Vector3(5, 1.65, 3.0));
    expect(canWalkThroughWall).toBe(true);

    // Near walls have cloned translucent Seal Blue #DBF2FC material; shared cache stays opaque
    origWallMats.forEach((origMat, mesh) => {
      expect(mesh.material).not.toBe(origMat);
      const xrayMat = mesh.material as THREE.MeshStandardMaterial;
      expect(xrayMat.transparent).toBe(true);
      expect(xrayMat.opacity).toBeCloseTo(0.22, 2);
      expect(xrayMat.depthWrite).toBe(false);
      expect(xrayMat.color.getHex()).toBe(0xdbf2fc);
      expect(xrayMat.userData?.isXRayMaterial).toBe(true);
    });

    // Near floors stay completely opaque and untouched
    origFloorMats.forEach((origMat, mesh) => {
      expect(mesh.material).toBe(origMat);
    });

    // Shared plaster stays untouched (opaque)
    expect(sharedPlaster.transparent).toBe(false);
    expect(sharedPlaster.opacity).toBe(1.0);

    // Far building (> 35m away) stays completely untouched
    farOrigMats.forEach((origMat, mesh) => {
      expect(mesh.material).toBe(origMat);
    });

    // Disable X-Ray and verify 100% original material restoration
    (controller as any).onKeyDown({ code: 'KeyN', preventDefault: () => {} });
    expect(controller.fpGhostWalkXRay).toBe(false);
    origWallMats.forEach((origMat, mesh) => {
      expect(mesh.material).toBe(origMat);
    });
  });

  it('4. Uses Japandi / Modern Tropical interior styling (zero #3b82f6, joglo lounge, terrace bench, 0 emojis)', () => {
    const jogloLayouts = InteriorLayoutFactory.getLayoutForBuilding('joglo', 14, 14, 4.8, 1);
    const senthong = jogloLayouts[0].rooms.find((r) => r.id === 'rm_joglo_senthong');
    expect(senthong?.type).toBe('living_room');

    const builtJoglo = InteriorMeshBuilder.buildFloorInterior(jogloLayouts[0], 0.4, 4.8, 'bld_j', 'joglo');
    builtJoglo.traverse((child) => {
      if ((child as THREE.Mesh).isMesh) {
        const mat = (child as THREE.Mesh).material as THREE.MeshStandardMaterial;
        if (mat?.color) {
          expect(mat.color.getHexString().toLowerCase()).not.toBe('3b82f6');
        }
      }
    });

    // Verify zero bright blue on catalog furniture either
    const sofa = FirstPersonFurnitureBuilder.buildFurniture('sofa_l');
    sofa.traverse((child) => {
      if ((child as THREE.Mesh).isMesh) {
        const mat = (child as THREE.Mesh).material as THREE.MeshStandardMaterial;
        if (mat?.color) {
          expect(mat.color.getHexString().toLowerCase()).not.toBe('38bdf8');
          expect(mat.color.getHexString().toLowerCase()).not.toBe('3b82f6');
        }
      }
    });

    // Verify 0 Unicode emojis in modified UI/engine modules (DESIGN.md rule)
    const filesToAudit = [
      'src/ui/components/FirstPersonHUD.tsx',
      'src/core/engine/FirstPersonController.ts',
      'src/buildings/InteriorMeshBuilder.ts',
      'src/buildings/FirstPersonFurnitureCatalog.ts',
      'src/ui/state/useUIStore.ts'
    ];
    const emojiRegex = /[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/u;
    for (const relPath of filesToAudit) {
      const content = fs.readFileSync(path.resolve(process.cwd(), relPath), 'utf8');
      expect(emojiRegex.test(content), `${relPath} must contain 0 Unicode emojis per DESIGN.md`).toBe(false);
    }
  });

  it('5. Renders exactly ONE compact Hands-Free HUD capsule at bottom when fpHandsFreeMode === true (no duplicate top bar)', () => {
    const realGetState = useUIStore.getState;
    const hookSpy = vi.spyOn(uiStoreModule, 'useUIStore').mockImplementation(((selector?: any) => {
      const state = realGetState();
      return typeof selector === 'function' ? selector(state) : state;
    }) as any);
    Object.assign(hookSpy, {
      getState: realGetState,
      setState: useUIStore.setState,
      subscribe: useUIStore.subscribe,
      getInitialState: useUIStore.getInitialState,
    });

    try {
      useUIStore.setState({
        cameraMode: 'first_person',
        isPhotoMode: false,
        fpHandsFreeMode: true,
        fpGhostWalkXRay: false,
      } as any);

      const htmlHandsFree = renderToStaticMarkup(React.createElement(FirstPersonHUD));
      const handsFreeCount = (htmlHandsFree.match(/Hands-Free Aktif/g) || []).length;
      const bukaTataCount = (htmlHandsFree.match(/Buka Mode Tata Perabot/g) || []).length;
      const xrayCount = (htmlHandsFree.match(/Tembus Gedung \(X-Ray\)/g) || []).length;

      expect(handsFreeCount).toBe(1);
      expect(bukaTataCount).toBe(1);
      expect(xrayCount).toBe(1);
      expect(htmlHandsFree).not.toContain('Berkendara');
      expect(htmlHandsFree).not.toContain('[1-9]');

      // When switched off (Mode Tata Perabot), top keybinds bar + builder hotbar appear cleanly
      useUIStore.setState({ fpHandsFreeMode: false } as any);
      const htmlBuilder = renderToStaticMarkup(React.createElement(FirstPersonHUD));
      expect(htmlBuilder).toContain('[1-9]');
      expect(htmlBuilder).toContain('Katalog');
    } finally {
      hookSpy.mockRestore();
      useUIStore.setState({
        cameraMode: 'orbit',
        isPhotoMode: false,
        fpHandsFreeMode: true,
        fpGhostWalkXRay: false,
      } as any);
    }
  });
});
