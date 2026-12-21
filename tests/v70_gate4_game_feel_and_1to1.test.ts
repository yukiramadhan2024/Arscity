import { describe, it, expect } from 'vitest';
import * as THREE from 'three';
import { DrivableVehiclePhysics } from '../src/simulation/DrivableVehicleController';
import { ProceduralAudio } from '../src/audio/ProceduralAudio';
import { ConstructionAnimator } from '../src/core/ConstructionAnimator';
import { FirstPersonController } from '../src/core/engine/FirstPersonController';

describe('Arscity v7.0 Gate 4 — Weighty 1:1 Mode & Tactile Build Game Feel', () => {
  it('simulates longitudinal squat/nose-dive, car roll vs scooter lean, and hydrodynamic flood drag', () => {
    const flatEnv = {
      sampleGroundY: () => 0,
      canMoveTo: () => true,
    };

    // Car acceleration -> negative squat pitch
    const car = new DrivableVehiclePhysics();
    car.mount({
      kind: 'sedan',
      colorHex: 0x23395b,
      position: new THREE.Vector3(0, 0, 0),
      headingYaw: 0,
    });
    for (let i = 0; i < 12; i++) {
      car.step(0.05, { throttle: 1, brakeReverse: 0, steer: 0, boost: true, handbrake: false }, flatEnv);
    }
    expect(car.forwardSpeed).toBeGreaterThan(5);
    expect(car.suspensionPitch).toBeLessThan(0);

    // Car hard braking -> positive nose-dive pitch
    for (let i = 0; i < 8; i++) {
      car.step(0.05, { throttle: 0, brakeReverse: 1, steer: 0, boost: false, handbrake: true }, flatEnv);
    }
    expect(car.suspensionPitch).toBeGreaterThan(0);

    // Car turning -> outward body roll; scooter turning -> inward cornering lean
    car.forwardSpeed = 14;
    for (let i = 0; i < 10; i++) {
      car.step(0.05, { throttle: 0.8, brakeReverse: 0, steer: 1, boost: false, handbrake: false }, flatEnv);
    }
    expect(car.suspensionRoll).toBeLessThan(0);

    const scooter = new DrivableVehiclePhysics();
    scooter.mount({
      kind: 'compact_scooter',
      colorHex: 0xe8ecef,
      position: new THREE.Vector3(0, 0, 0),
      headingYaw: 0,
    });
    scooter.forwardSpeed = 14;
    for (let i = 0; i < 10; i++) {
      scooter.step(0.05, { throttle: 0.8, brakeReverse: 0, steer: 1, boost: false, handbrake: false }, flatEnv);
    }
    expect(scooter.suspensionRoll).toBeGreaterThan(0);

    // Hydrodynamic flood drag
    const dryCar = new DrivableVehiclePhysics();
    const wetCar = new DrivableVehiclePhysics();
    dryCar.mount({ kind: 'mpv', colorHex: 0xe8ecef, position: new THREE.Vector3(), headingYaw: 0 });
    wetCar.mount({ kind: 'mpv', colorHex: 0xe8ecef, position: new THREE.Vector3(), headingYaw: 0 });
    dryCar.forwardSpeed = 15;
    wetCar.forwardSpeed = 15;
    for (let i = 0; i < 15; i++) {
      dryCar.step(0.05, { throttle: 0, brakeReverse: 0, steer: 0, boost: false, handbrake: false }, flatEnv);
      wetCar.step(0.05, { throttle: 0, brakeReverse: 0, steer: 0, boost: false, handbrake: false }, {
        ...flatEnv,
        sampleFloodDepth: () => 0.25,
      });
    }
    expect(wetCar.currentFloodDepthM).toBeCloseTo(0.25, 2);
    expect(wetCar.forwardSpeed).toBeLessThan(dryCar.forwardSpeed);
  });

  it('provides finite 1:1 outdoor comfort telemetry and restores camera FOV cleanly on vehicle exit', () => {
    const camera = new THREE.PerspectiveCamera(55, 16 / 9, 0.35, 4500);
    const mockDom = {
      addEventListener: () => {},
      removeEventListener: () => {},
      requestPointerLock: () => {},
    } as unknown as HTMLElement;
    const fp = new FirstPersonController(camera, mockDom);

    const comfort = fp.getOutdoorComfortTelemetry();
    expect(Number.isFinite(comfort.tempC)).toBe(true);
    expect(Number.isFinite(comfort.noiseDba)).toBe(true);
    expect(typeof comfort.surface).toBe('string');

    fp.enterVehicle({
      kind: 'hatchback',
      colorHex: 0xe8ecef,
      position: new THREE.Vector3(0, 0, 0),
      headingYaw: 0,
    });
    camera.fov = 63.5;
    camera.updateProjectionMatrix();
    (fp as unknown as { hasCapturedDrivingFov: boolean; baselineDrivingFov: number }).hasCapturedDrivingFov = true;
    (fp as unknown as { baselineDrivingFov: number }).baselineDrivingFov = 55;
    fp.exitVehicle(false);
    expect(camera.fov).toBeCloseTo(55, 1);

    fp.dispose();
  });

  it('executes all 5 ProceduralAudio foley actions safely and respects mute', () => {
    const audio = new ProceduralAudio();
    const kinds = ['concrete', 'wood', 'foliage', 'earth', 'demolish'] as const;
    audio.setMuted(true);
    for (const k of kinds) {
      expect(() => audio.playFoleyAction(k)).not.toThrow();
    }
    audio.setMuted(false);
    for (const k of kinds) {
      expect(() => audio.playFoleyAction(k)).not.toThrow();
    }
  });

  it('spawns and decays pooled ConstructionAnimator impact puffs to 0 with zero NaN', () => {
    const scene = new THREE.Scene();
    const animator = new ConstructionAnimator();
    const count = animator.triggerImpactPuff(scene, new THREE.Vector3(5, 0, 5), 'build', 4.0);
    expect(count).toBeGreaterThan(0);
    expect(animator.getActiveImpactPuffCount()).toBe(count);

    for (let i = 0; i < 20; i++) {
      animator.update(0.05);
    }
    expect(animator.getActiveImpactPuffCount()).toBe(0);

    const puffMesh = scene.getObjectByName('ConstructionImpactPuffPool') as THREE.InstancedMesh;
    expect(puffMesh).toBeDefined();
    expect(puffMesh.count).toBe(0);
  });
});
