import { describe, it, expect, beforeAll } from 'vitest';
import * as THREE from 'three';
import { RoadManager } from '../src/roads/RoadManager';
import { CitySerializer } from '../src/io/CitySerializer';
import { createSimpangLayangMapData } from '../src/world/SimpangLayangPreset';
import { FirstPersonController } from '../src/core/engine/FirstPersonController';
import { WasmCoreBridge } from '../src/wasm/WasmCoreBridge';

function createMockEngine(roadManager: RoadManager) {
  return {
    scene: new THREE.Scene(),
    roadManager,
    buildingManager: {
      buildings: new Map(),
      removeBuilding: () => {},
      addBuilding: () => {},
    },
    lotManager: {
      lots: new Map(),
      removeLot: () => {},
      rebuildLotMesh: () => {},
      evaluateAllLots: () => {},
    },
    landscapeManager: {
      items: new Map(),
      removeItem: () => {},
      addItem: () => {},
      resnapAllPropsToTerrain: () => {},
    },
    lightingSystem: {
      currentHour: 15.5,
      currentDayOfYear: 172,
      setTime: () => {},
    },
    weatherSystem: {
      currentWeather: 'clear' as const,
      setWeather: () => {},
    },
    terrain: {
      size: 400,
      segments: 32,
      getHeightAt: () => 0,
      getDesignSurfaceHeightAt: () => 0,
      getExactGroundSupportY: () => 0,
      resetFlat: () => {},
      restoreElevations: () => {},
    } as any,
    setTimeOfDay: () => {},
    setWeather: () => {},
    onSelectionChanged: () => {},
    executeCommand: (cmd: { execute: () => void }) => cmd.execute(),
  } as any;
}

function createMockDomElement(): HTMLElement {
  return {
    addEventListener: () => {},
    removeEventListener: () => {},
    requestPointerLock: () => Promise.resolve(),
    getBoundingClientRect: () => ({ left: 0, top: 0, width: 1280, height: 720 }),
  } as unknown as HTMLElement;
}

describe('Arscity v12.0 Challenger Regression — Ramp-to-Junction Surface Lock', () => {
  beforeAll(async () => {
    WasmCoreBridge.resetForTests();
    await WasmCoreBridge.init();
  });

  it('keeps vehicle locked onto edge_l1_ramp_nw near elevated T-junction sl_l1_0_n45 without picking perpendicular edge_l1_ns_1 or falling to 0m', () => {
    const scene = new THREE.Scene();
    const rm = new RoadManager(scene);
    const eng = createMockEngine(rm);
    const data = createSimpangLayangMapData();
    const res = CitySerializer.deserialize(eng, data);
    expect(res.success).toBe(true);

    const cam = new THREE.PerspectiveCamera(60, 16 / 9, 0.3, 1000);
    const fp = new FirstPersonController(cam, createMockDomElement());
    fp.setEngine(eng);
    fp.enter(new THREE.Vector3(-46, 1.75, -45), Math.PI * 0.5);
    fp.isPointerLocked = true;

    // Analytical surface check right on centerline of edge_l1_ramp_nw (-48, -45) -> (0, -45)
    // At x = -12.25, z = -45, the vehicle is dead-center (distance = 0) on the ramp (~5.5m),
    // while perpendicular edge_l1_ns_1 is 12.25m away (outside its 10.5m corridorHalfWidth).
    const infoAtRamp = rm.getRoadSurfaceInfoAt(-12.25, -45, undefined, 6.5);
    expect(infoAtRamp).toBeTruthy();
    expect(infoAtRamp!.sample.edge.id).toBe('edge_l1_ramp_nw');

    const driveY = (fp as any).sampleDriveGroundY(-12.25, -45, 6.5) as number;
    expect(driveY).toBeGreaterThan(5.0);

    // Physics climb from bottom of ramp (-46, -45) up onto elevated T-junction sl_l1_0_n45 (0, -45)
    fp.enterVehicle(
      {
        kind: 'sedan',
        colorHex: 0xfd6e8e,
        position: new THREE.Vector3(-46, 0.1, -45),
        headingYaw: Math.PI * 0.5,
        pitch: 0,
      },
      false
    );
    fp.isPointerLocked = true;

    let prevY = fp.activeVehiclePhysics.position.y;
    let minDropAfterClimb = 0;
    const keys = (fp as any).keysDown as Set<string>;
    keys.add('KeyW');
    keys.add('ShiftLeft');

    for (let i = 0; i < 160 && fp.activeVehiclePhysics.position.x < 2.0; i++) {
      fp.update(0.025);
      const curY = fp.activeVehiclePhysics.position.y;
      if (curY < prevY - 0.15) {
        minDropAfterClimb = Math.min(minDropAfterClimb, curY - prevY);
      }
      prevY = curY;
    }

    keys.clear();
    expect(minDropAfterClimb).toBe(0);
    expect(fp.activeVehiclePhysics.position.x).toBeGreaterThan(-1.0);
    expect(fp.activeVehiclePhysics.position.y).toBeGreaterThan(6.2);

    fp.exitVehicle(false);
    fp.exit();
    fp.dispose();
    rm.dispose();
  });
});
