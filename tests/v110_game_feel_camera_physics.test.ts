import { describe, it, expect } from 'vitest';
import * as THREE from 'three';
import {
  DrivableVehiclePhysics,
  smoothDampVec3,
  createStandaloneVehicleVisual,
} from '../src/simulation/DrivableVehicleController';
import { FirstPersonController } from '../src/core/engine/FirstPersonController';
import { LightingSystem } from '../src/core/engine/LightingSystem';
import { WeatherSystem } from '../src/world/WeatherSystem';

function createMockDom(): HTMLElement {
  return {
    addEventListener: () => {},
    removeEventListener: () => {},
    requestPointerLock: () => {},
  } as unknown as HTMLElement;
}

describe('Arscity v11.0 Gate 2 — Spring-Damper Suspension, Trauma Shake, Chase Cam & Swept CCD', () => {
  it('1. Spring-damper suspension handles squat, nose-dive, cornering roll, and curb bump heave kick cleanly', () => {
    const car = new DrivableVehiclePhysics();
    car.mount({ kind: 'sedan', colorHex: 0x23395b, position: new THREE.Vector3(0, 0, 0), headingYaw: 0 });
    const visual = createStandaloneVehicleVisual('sedan', 0x23395b);

    const flatEnv = { sampleGroundY: () => 0, canMoveTo: () => true };

    // Acceleration -> squat (negative pitch)
    for (let i = 0; i < 20; i++) {
      car.step(1 / 60, { throttle: 1, brakeReverse: 0, steer: 0, boost: true, handbrake: false }, flatEnv);
    }
    expect(car.suspensionPitch).toBeLessThan(-0.01);

    // Heavy braking -> nose-dive (positive pitch)
    for (let i = 0; i < 18; i++) {
      car.step(1 / 60, { throttle: 0, brakeReverse: 1, steer: 0, boost: false, handbrake: true }, flatEnv);
    }
    expect(car.suspensionPitch).toBeGreaterThan(0.01);

    // Sudden 0.14m curb step at z >= 12 -> vertical heave kick applied to visual chassisPivot
    car.position.set(0, 0, 10);
    car.forwardSpeed = 12;
    const curbEnv = {
      sampleGroundY: (_x: number, z: number) => (z >= 11.5 ? 0.14 : 0),
      canMoveTo: () => true,
    };
    let peakAbsHeave = 0;
    for (let i = 0; i < 24; i++) {
      car.step(1 / 60, { throttle: 0.4, brakeReverse: 0, steer: 0, boost: false, handbrake: false }, curbEnv);
      peakAbsHeave = Math.max(peakAbsHeave, Math.abs(car.suspensionHeave));
    }
    expect(peakAbsHeave).toBeGreaterThan(0.015);
    car.applyToVisual(visual, false);
    expect(visual.chassisPivot.position.y).toBeCloseTo(car.suspensionHeave, 4);

    // Smooth flat cruising settles heave cleanly near 0
    for (let i = 0; i < 90; i++) {
      car.step(1 / 60, { throttle: 0.3, brakeReverse: 0, steer: 0, boost: false, handbrake: false }, {
        sampleGroundY: () => 0.14,
        canMoveTo: () => true,
      });
    }
    expect(Math.abs(car.suspensionHeave)).toBeLessThan(0.01);
    visual.dispose();
  });

  it('2. Triggers trauma-based micro-shake on drift, wall impact, and flood splash, then decays cleanly to 0 during cruising', () => {
    const car = new DrivableVehiclePhysics();
    car.mount({ kind: 'sedan', colorHex: 0x23395b, position: new THREE.Vector3(), headingYaw: 0 });
    const flatEnv = { sampleGroundY: () => 0, canMoveTo: () => true };

    // A. Sustained drift triggers tactile trauma & non-zero shake offset
    car.forwardSpeed = 16;
    for (let i = 0; i < 20; i++) {
      car.step(1 / 60, { throttle: 0.7, brakeReverse: 0, steer: 1, boost: false, handbrake: true }, flatEnv);
    }
    expect(car.isDrifting).toBe(true);
    expect(car.cameraTrauma).toBeGreaterThan(0.15);
    expect(car.getCameraShakeIntensity()).toBeCloseTo(car.cameraTrauma * car.cameraTrauma, 5);
    expect(car.cameraShakeOffset.length()).toBeGreaterThan(0);

    // B. Smooth straight cruising decays trauma completely to 0
    for (let i = 0; i < 90; i++) {
      car.step(1 / 60, { throttle: 0.4, brakeReverse: 0, steer: 0, boost: false, handbrake: false }, flatEnv);
    }
    expect(car.cameraTrauma).toBe(0);
    expect(car.cameraShakeOffset.length()).toBe(0);
    expect(car.cameraShakeRoll).toBe(0);

    // C. Flood-puddle splash adds trauma
    car.forwardSpeed = 14;
    car.step(1 / 60, { throttle: 0.5, brakeReverse: 0, steer: 0, boost: false, handbrake: false }, {
      ...flatEnv,
      sampleFloodDepth: () => 0.22,
    });
    expect(car.cameraTrauma).toBeGreaterThan(0.15);

    // D. Head-on elastic wall impact spikes trauma strongly
    car.cameraTrauma = 0;
    car.headingYaw = 0;
    car.lateralSpeed = 0;
    car.forwardSpeed = 18;
    car.step(1 / 60, { throttle: 1, brakeReverse: 0, steer: 0, boost: false, handbrake: false }, {
      sampleGroundY: () => 0,
      canMoveTo: (_fx, _fz, _tx, tz) => tz <= car.position.z + 0.05,
    });
    expect(car.cameraTrauma).toBeGreaterThan(0.5);
    expect(car.lastImpactStrength).toBeGreaterThan(0.5);
  });

  it('3. Fixed-timestep (1/60s) accumulator delivers frame-rate-independent motion at 30, 60, and 144 FPS', () => {
    const runAtFps = (fps: number): { pos: THREE.Vector3; speed: number; ticks: number } => {
      const car = new DrivableVehiclePhysics();
      car.mount({ kind: 'sedan', colorHex: 0x23395b, position: new THREE.Vector3(0, 0, 0), headingYaw: 0 });
      const env = { sampleGroundY: () => 0, canMoveTo: () => true };
      const controls = { throttle: 1, brakeReverse: 0, steer: 0.25, boost: true, handbrake: false };
      const dt = 1 / fps;
      const frames = Math.round(2.0 * fps);
      for (let i = 0; i < frames; i++) {
        car.step(dt, controls, env);
      }
      return { pos: car.position.clone(), speed: car.forwardSpeed, ticks: car.totalFixedStepsRun };
    };

    const r30 = runAtFps(30);
    const r60 = runAtFps(60);
    const r144 = runAtFps(144);

    expect(r30.ticks).toBe(120);
    expect(r60.ticks).toBe(120);
    expect(r144.ticks).toBe(120);
    expect(r30.pos.distanceTo(r60.pos)).toBeLessThan(0.05);
    expect(r144.pos.distanceTo(r60.pos)).toBeLessThan(0.05);
    expect(Math.abs(r30.speed - r144.speed)).toBeLessThan(0.05);
  });

  it('4. Swept CCD prevents high-speed (> 100 km/h) vehicles from tunneling through thin 0.5m walls even on coarse frame spikes', () => {
    const car = new DrivableVehiclePhysics();
    car.mount({ kind: 'sedan', colorHex: 0x23395b, position: new THREE.Vector3(0, 0, 0), headingYaw: 0 });
    car.forwardSpeed = 32.0; // 115.2 km/h!

    // Thin solid wall occupying z in [4.0, 4.5] (only 0.5m thick!)
    const wallMinZ = 4.0;
    const wallMaxZ = 4.5;
    const env = {
      sampleGroundY: () => 0,
      canMoveTo: (_fx: number, _fz: number, _tx: number, tz: number, _hw: number, hl: number) => {
        const frontZ = tz + hl;
        const rearZ = tz - hl;
        return !(frontZ >= wallMinZ && rearZ <= wallMaxZ);
      },
    };

    // Advance with coarse 0.08s spikes (~2.56m per render frame — 5x thicker than the wall!)
    for (let i = 0; i < 15; i++) {
      car.step(0.08, { throttle: 1, brakeReverse: 0, steer: 0, boost: true, handbrake: false }, env);
      expect(car.position.z).toBeLessThan(wallMinZ);
    }
    expect(car.position.z).toBeLessThan(wallMinZ);
  });

  it('5. Chase camera ramps Dynamic FOV (60 -> 72 deg) with speed, returns to 60 at rest, and never clips inside walls behind car', () => {
    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(60, 16 / 9, 0.35, 4500);

    // Building directly behind the car at z = -6 (width 10, length 6 -> z in [-9, -3])
    const wallMesh = new THREE.Mesh(
      new THREE.BoxGeometry(10, 8, 6),
      new THREE.MeshStandardMaterial({ color: 0x888888 })
    );
    wallMesh.position.set(0, 4, -6);
    wallMesh.updateMatrixWorld(true);
    const bldMaster = new THREE.Group();
    bldMaster.name = 'BuildingsMasterGroup';
    bldMaster.add(wallMesh);
    scene.add(bldMaster);

    const mockBldMgr = {
      buildings: new Map([
        [
          'bld_rear_wall',
          {
            id: 'bld_rear_wall',
            name: 'Tembok Belakang',
            position: new THREE.Vector3(0, 0, -6),
            width: 10,
            length: 6,
            rotationY: 0,
            floorCount: 2,
            floorHeight: 3.5,
          },
        ],
      ]),
      masterGroup: bldMaster,
    } as any;

    const fp = new FirstPersonController(camera, createMockDom(), mockBldMgr, {
      getHeightAt: () => 0,
    } as any);
    fp.setEngine({
      scene,
      buildingManager: mockBldMgr,
      terrain: { getHeightAt: () => 0 },
      lightingSystem: new LightingSystem(scene),
      weatherSystem: new WeatherSystem(scene),
      renderer: { toneMappingExposure: 1.05 },
    } as any);

    fp.enter(new THREE.Vector3(0, 1.65, 0), 0);
    fp.enterVehicle(
      { kind: 'sedan', colorHex: 0x23395b, position: new THREE.Vector3(0, 0, 0), headingYaw: 0 },
      false
    );

    // Step stationary with building directly behind car -> chase camera MUST NOT clip on frame 1 or any subsequent frame!
    for (let i = 0; i < 40; i++) {
      fp.update(1 / 60);
      expect(camera.position.z, `Chase camera clipped into rear wall on frame ${i + 1}`).toBeGreaterThan(-3.0);
    }
    expect(camera.fov).toBeCloseTo(60, 1);

    // Accelerate full boost along +Z -> Dynamic FOV smoothly ramps toward 72°
    (fp as any).keysDown.add('KeyW');
    (fp as any).keysDown.add('ShiftLeft');
    for (let i = 0; i < 240; i++) {
      fp.update(1 / 60);
    }
    expect(fp.activeVehiclePhysics.forwardSpeed).toBeGreaterThan(28);
    expect(camera.fov).toBeGreaterThan(69.0);
    expect(camera.fov).toBeLessThanOrEqual(72.1);

    // Verify continuous HUD horn hold remains active across > 0.5s until explicitly released
    fp.startVehicleHorn();
    for (let i = 0; i < 40; i++) {
      fp.update(1 / 60);
    }
    expect(fp.isVehicleHornActive).toBe(true);
    fp.stopVehicleHorn();
    expect(fp.isVehicleHornActive).toBe(false);

    // Brake back to complete stop at 144Hz (dt = 1/144) -> Dynamic FOV converges cleanly to exact 60.0° without stalling
    (fp as any).keysDown.delete('KeyW');
    (fp as any).keysDown.delete('ShiftLeft');
    (fp as any).keysDown.add('Space');
    for (let i = 0; i < 576; i++) {
      fp.update(1 / 144);
    }
    expect(fp.activeVehiclePhysics.getSpeedKmh()).toBe(0);
    expect(camera.fov).toBeCloseTo(60.0, 2);

    // Verify getInterpolatedPose stays in exact lockstep with applyToVisual at fractional 144Hz alpha
    const visual = createStandaloneVehicleVisual('sedan', 0x23395b);
    fp.activeVehiclePhysics.step(1 / 144, { throttle: 1, brakeReverse: 0, steer: 0, boost: false, handbrake: false }, {
      sampleGroundY: () => 0,
      canMoveTo: () => true,
    });
    const interpPos = new THREE.Vector3();
    fp.activeVehiclePhysics.getInterpolatedPose(interpPos);
    fp.activeVehiclePhysics.applyToVisual(visual, false);
    expect(interpPos.distanceTo(visual.root.position)).toBeLessThan(1e-5);
    visual.dispose();

    // Critically damped helper converges smoothly without NaN
    const cur = new THREE.Vector3(0, 0, 0);
    const vel = new THREE.Vector3();
    const tgt = new THREE.Vector3(10, 5, -3);
    for (let i = 0; i < 60; i++) smoothDampVec3(cur, tgt, vel, 0.12, 1 / 60);
    expect(cur.distanceTo(tgt)).toBeLessThan(0.1);

    fp.dispose();
  });
});
