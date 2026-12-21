import { describe, it, expect, vi } from 'vitest';
import * as THREE from 'three';
import { RoadGraph } from '../src/roads/RoadGraph';
import { AmbientTrafficSystem } from '../src/simulation/AmbientTrafficSystem';
import {
  DrivableVehiclePhysics,
  computeSafeVehicleExitPoint,
} from '../src/simulation/DrivableVehicleController';
import { VEHICLE_ARCHETYPE_SPECS } from '../src/simulation/ProceduralVehicleBuilder';
import { FirstPersonController } from '../src/core/engine/FirstPersonController';
import { proceduralAudio } from '../src/audio/ProceduralAudio';

function createMockDom(): HTMLElement {
  return {
    addEventListener: () => {},
    removeEventListener: () => {},
    requestPointerLock: () => {},
  } as unknown as HTMLElement;
}

describe('Arscity v6.3 Gate 2: Driving Mode Polish & AI Traffic Interaction', () => {
  it('1. AI vehicles brake smoothly and stop safely behind a stationary player vehicle obstacle', () => {
    const scene = new THREE.Scene();
    const graph = new RoadGraph();
    const w = graph.getOrCreateNode(new THREE.Vector3(-80, 0, 0));
    const e = graph.getOrCreateNode(new THREE.Vector3(80, 0, 0));
    const edge = graph.addEdge(w.id, e.id, 'arterial')!;

    const traffic = new AmbientTrafficSystem(scene, graph, null);
    traffic.setEnabled(true);
    traffic.clearAll();

    // Place one AI car traveling +X in the Indonesian left lane (z = -laneOffset)
    const laneOffset = 2.45;
    const aiAgent = {
      id: 1,
      kind: 'sedan' as const,
      edgeId: edge.id,
      t: 0.35, // x ≈ -24
      direction: 1 as const,
      maxSpeed: 10.0,
      currentSpeed: 9.0,
      laneOffset,
      position: new THREE.Vector3(-24, 0.06, -laneOffset),
      headingYaw: Math.PI / 2,
      prevHeadingYaw: Math.PI / 2,
      pitch: 0,
      leanAngle: 0,
      orientation: new THREE.Quaternion(),
      isBraking: false,
      stuckTimer: 0,
      lockedNodeId: null,
      turningInCulDeSac: false,
      turnCenter: new THREE.Vector3(),
      turnStartAngle: 0,
      turnProgress: 0,
      turnRadius: 4,
      color: new THREE.Color(0x23395b),
    };
    traffic.agents.push(aiAgent);

    // Park player's vehicle directly ahead in the same lane (x = 0, z = -laneOffset)
    const playerHalfLen = 2.3;
    traffic.setPlayerVehicleObstacle({
      position: new THREE.Vector3(0, 0.06, -laneOffset),
      forward: new THREE.Vector3(1, 0, 0),
      speed: 0,
      halfLength: playerHalfLen,
      halfWidth: 0.9,
    });

    const minSafeClearance = VEHICLE_ARCHETYPE_SPECS.sedan.length * 0.5 + playerHalfLen + 1.5;
    for (let i = 0; i < 120; i++) {
      traffic.update(0.05);
      const dist = aiAgent.position.distanceTo(new THREE.Vector3(0, 0.06, -laneOffset));
      expect(dist).toBeGreaterThanOrEqual(minSafeClearance - 0.5);
    }

    expect(aiAgent.currentSpeed).toBeLessThan(0.5);
    expect(aiAgent.isBraking).toBe(true);
    expect(aiAgent.position.x).toBeLessThan(0);

    traffic.dispose();
  });

  it('2. computeSafeVehicleExitPoint tests right (+1.8m), left (+1.8m), rear (-2.6m) and locks feet on terrain/bridge', () => {
    const carPos = new THREE.Vector3(10, 2.0, 10);
    const yaw = 0; // facing +Z => right is -X, left is +X, rear is -Z
    const sampleY = (x: number, _z: number) => 1.5 + x * 0.05;

    // Case A: all clear -> chooses right driver door (x <= 10 - 1.8)
    const exitRight = computeSafeVehicleExitPoint(carPos, yaw, 0.9, 2.2, () => true, sampleY);
    expect(exitRight.sideUsed).toBe('right');
    expect(exitRight.x).toBeLessThanOrEqual(10 - 1.8 + 1e-4);
    expect(exitRight.y).toBeCloseTo(sampleY(exitRight.x, exitRight.z), 4);

    // Case B: right blocked by wall -> chooses left side
    const exitLeft = computeSafeVehicleExitPoint(
      carPos,
      yaw,
      0.9,
      2.2,
      (x, _z) => x >= 10,
      sampleY
    );
    expect(exitLeft.sideUsed).toBe('left');
    expect(exitLeft.x).toBeGreaterThanOrEqual(10 + 1.8 - 1e-4);
    expect(exitLeft.y).toBeCloseTo(sampleY(exitLeft.x, exitLeft.z), 4);

    // Case C: both sides blocked -> chooses rear (-2.6m)
    const exitRear = computeSafeVehicleExitPoint(
      carPos,
      yaw,
      0.9,
      2.2,
      (x, z) => Math.abs(x - 10) < 0.5 && z < 9,
      sampleY
    );
    expect(exitRear.sideUsed).toBe('rear');
    expect(exitRear.z).toBeLessThanOrEqual(10 - 2.6 + 1e-4);
    expect(exitRear.y).toBeCloseTo(sampleY(exitRear.x, exitRear.z), 4);
  });

  it('3. Applies damped elastic rebound on wall/AI bumps and smoothly damps camera hill pitch', () => {
    const physics = new DrivableVehiclePhysics();
    physics.mount({
      kind: 'sedan',
      colorHex: 0x23395b,
      position: new THREE.Vector3(0, 0, 0),
      headingYaw: 0,
      pitch: 0,
    });
    physics.forwardSpeed = 12.0;

    // Collide with solid building wall straight ahead
    physics.step(
      0.04,
      { throttle: 1, brakeReverse: 0, steer: 0, boost: false, handbrake: false },
      {
        sampleGroundY: (_x, z) => Math.max(0, z * 0.2),
        canMoveTo: (_fx, _fz, tx, tz) => tz <= 0.05,
      }
    );
    expect(physics.forwardSpeed).toBeLessThan(0); // gentle elastic bounce backward
    expect(Math.abs(physics.forwardSpeed)).toBeLessThanOrEqual(2.5);

    // Verify smooth critically-damped camera pitch on sloped terrain
    physics.forwardSpeed = 8.0;
    physics.step(
      0.04,
      { throttle: 0.5, brakeReverse: 0, steer: 0, boost: false, handbrake: false },
      {
        sampleGroundY: (_x, z) => Math.max(0, z * 0.25),
        canMoveTo: () => true,
      }
    );
    expect(physics.smoothedCameraPitch).toBeGreaterThan(0);
    expect(physics.smoothedCameraPitch).toBeLessThanOrEqual(physics.hillPitch + 1e-4);
  });

  it('4. KeyG honks vehicle horn during driving mode without clashing with Hands-Free (KeyH)', () => {
    const camera = new THREE.PerspectiveCamera(60, 16 / 9, 0.35, 4500);
    const fp = new FirstPersonController(camera, createMockDom());
    const hornSpy = vi.spyOn(proceduralAudio, 'playVehicleHorn').mockImplementation(() => {});

    try {
      fp.enter(new THREE.Vector3(0, 1.65, 0), 0);
      fp.isDrivingMode = true;
      const handsFreeBefore = fp.fpHandsFreeMode;

      const fakeKeyEvent = (code: string) =>
        ({
          code,
          preventDefault: () => {},
          target: null,
        }) as unknown as KeyboardEvent;

      // KeyG honks while driving, Hands-Free stays unchanged
      (fp as any).onKeyDown(fakeKeyEvent('KeyG'));
      expect(hornSpy).toHaveBeenCalledTimes(1);
      expect(fp.fpHandsFreeMode).toBe(handsFreeBefore);

      // KeyH must NOT honk in driving mode
      (fp as any).onKeyDown(fakeKeyEvent('KeyH'));
      expect(hornSpy).toHaveBeenCalledTimes(1);

      // On foot, KeyH still toggles Hands-Free
      fp.isDrivingMode = false;
      (fp as any).onKeyDown(fakeKeyEvent('KeyH'));
      expect(fp.fpHandsFreeMode).toBe(!handsFreeBefore);
    } finally {
      hornSpy.mockRestore();
      fp.dispose();
    }
  });
});
