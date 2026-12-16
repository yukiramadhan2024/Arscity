import { describe, it, expect, beforeAll, vi } from 'vitest';
import * as THREE from 'three';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { RoadGraph } from '../src/roads/RoadGraph';
import { AmbientTrafficSystem } from '../src/simulation/AmbientTrafficSystem';
import { FirstPersonController } from '../src/core/engine/FirstPersonController';
import { LightingSystem } from '../src/core/engine/LightingSystem';
import { WeatherSystem } from '../src/world/WeatherSystem';
import { FirstPersonHUD } from '../src/ui/components/FirstPersonHUD';
import * as uiStoreModule from '../src/ui/state/useUIStore';
import { useUIStore } from '../src/ui/state/useUIStore';
import { WasmCoreBridge } from '../src/wasm/WasmCoreBridge';
import { getVehicleArchetypeLabel } from '../src/simulation/DrivableVehicleController';

function createMockDomElement(): HTMLElement {
  return {
    addEventListener: () => {},
    removeEventListener: () => {},
    requestPointerLock: () => {},
  } as unknown as HTMLElement;
}

function buildTestRoadGraph(): RoadGraph {
  const graph = new RoadGraph();
  const w = graph.getOrCreateNode(new THREE.Vector3(-80, 0, 0));
  const c = graph.getOrCreateNode(new THREE.Vector3(0, 0, 0));
  const e = graph.getOrCreateNode(new THREE.Vector3(80, 0, 0));
  const n = graph.getOrCreateNode(new THREE.Vector3(0, 0, -80));
  const s = graph.getOrCreateNode(new THREE.Vector3(0, 0, 80));
  graph.addEdge(w.id, c.id, 'arterial');
  graph.addEdge(c.id, e.id, 'arterial');
  graph.addEdge(n.id, c.id, 'collector');
  graph.addEdge(c.id, s.id, 'collector');
  return graph;
}

describe('GTA-Style Vehicle Hijacking & Realistic Driving', () => {
  beforeAll(async () => {
    await WasmCoreBridge.init();
  });

  it('hijacks ANY existing AI car from traffic, preserves exact model & color, parks it on exit, and re-boards it later', () => {
    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(60, 16 / 9, 0.35, 4500);
    const graph = buildTestRoadGraph();
    const traffic = new AmbientTrafficSystem(scene, graph, null);
    traffic.setEnabled(true);
    traffic.rebuildAgents();

    expect(traffic.agents.length).toBeGreaterThan(2);
    const targetCar = traffic.agents[0];
    const stolenKind = targetCar.kind;
    const stolenColor = targetCar.color.getHex();
    const initialTrafficCount = traffic.agents.length;

    const lightingSystem = new LightingSystem(scene);
    const weatherSystem = new WeatherSystem(scene);
    const fp = new FirstPersonController(camera, createMockDomElement());
    fp.setEngine({
      scene,
      lightingSystem,
      weatherSystem,
      ambientTrafficSystem: traffic,
      renderer: { toneMappingExposure: 1.05 },
    } as any);

    // Stand right beside target AI car on foot
    fp.enter(new THREE.Vector3(targetCar.position.x + 2.0, 1.65, targetCar.position.z + 1.5), 0);
    fp.update(0.016);

    expect(fp.nearbyVehicle).not.toBeNull();
    expect(fp.nearbyVehicle!.kind).toBe(stolenKind);
    expect(fp.nearbyVehicle!.colorHex).toBe(stolenColor);
    expect(fp.reticleActionLabel).toContain(`Kendarai ${getVehicleArchetypeLabel(stolenKind)}`);

    // Hijack the car!
    const boarded = fp.enterNearestVehicle(6.5);
    expect(boarded).toBe(true);
    expect(fp.isDrivingMode).toBe(true);
    expect(traffic.agents.length).toBe(initialTrafficCount - 1);
    expect(fp.activeVehiclePhysics.archetype).toBe(stolenKind);
    expect(fp.activeVehiclePhysics.colorHex).toBe(stolenColor);
    expect(fp.activeVehicleVisual).not.toBeNull();
    expect(fp.activeVehicleVisual!.root.parent).toBe(scene);

    // Exit car -> car stays physically parked right where it stopped
    fp.exitVehicle(true);
    expect(fp.isDrivingMode).toBe(false);
    expect(fp.eyeHeight).toBeCloseTo(1.65, 2);
    expect(traffic.parkedVehicles.length).toBe(1);
    expect(traffic.parkedVehicles[0].kind).toBe(stolenKind);
    expect(traffic.parkedVehicles[0].colorHex).toBe(stolenColor);

    // Player walks up & re-boards the parked car!
    fp.update(0.016);
    expect(fp.nearbyVehicle?.source).toBe('parked');
    expect(fp.enterNearestVehicle(6.5)).toBe(true);
    expect(fp.isDrivingMode).toBe(true);
    expect(traffic.parkedVehicles.length).toBe(0);
    expect(fp.activeVehiclePhysics.archetype).toBe(stolenKind);
    expect(fp.activeVehiclePhysics.colorHex).toBe(stolenColor);

    fp.dispose();
    traffic.dispose();
    weatherSystem.dispose();
    lightingSystem.dispose();
  });

  it('accelerates, steers (A/D), brakes & reverses (S), drifts with handbrake (Space), aligns hill pitch, and blocks walls', () => {
    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(60, 16 / 9, 0.35, 4500);
    const graph = buildTestRoadGraph();
    const traffic = new AmbientTrafficSystem(scene, graph, null);
    traffic.setEnabled(true);
    traffic.clearAll();

    // Sloped terrain upward in +Z (10% grade) + mock building at X = 25..35, Z = -5..5
    const mockTerrain = {
      getHeightAt: (_x: number, z: number) => Math.max(0, z * 0.1),
    } as any;
    const mockBuildingManager = {
      buildings: new Map([
        [
          'bld_wall',
          {
            id: 'bld_wall',
            name: 'Kantor',
            position: new THREE.Vector3(30, 0, 0),
            width: 8,
            length: 8,
            rotationY: 0,
            floorCount: 1,
            floorHeight: 3.2,
          },
        ],
      ]),
      masterGroup: new THREE.Group(),
    } as any;

    const fp = new FirstPersonController(camera, createMockDomElement(), mockBuildingManager, mockTerrain);
    fp.setEngine({
      scene,
      buildingManager: mockBuildingManager,
      terrain: mockTerrain,
      ambientTrafficSystem: traffic,
      lightingSystem: new LightingSystem(scene),
      weatherSystem: new WeatherSystem(scene),
      renderer: { toneMappingExposure: 1.05 },
    } as any);

    fp.enter(new THREE.Vector3(0, 1.65, 0), 0);
    expect(
      fp.enterVehicle(
        {
          kind: 'sedan',
          colorHex: 0x23395b,
          position: new THREE.Vector3(0, 0.04, 0),
          headingYaw: 0,
          pitch: 0,
        },
        true
      )
    ).toBe(true);

    // 1. Hold W to accelerate forward along +Z up the 10% slope
    (fp as any).keysDown.add('KeyW');
    for (let i = 0; i < 30; i++) fp.update(0.05);
    const speedAfterAccel = fp.activeVehiclePhysics.forwardSpeed;
    expect(speedAfterAccel).toBeGreaterThan(10.0);
    expect(fp.activeVehiclePhysics.gear).toBe('D');
    expect(fp.activeVehiclePhysics.position.z).toBeGreaterThan(5.0);
    expect(fp.activeVehiclePhysics.hillPitch).toBeGreaterThan(0.04);

    // 2. Steer Left (KeyA) increases headingYaw; Steer Right (KeyD) decreases headingYaw
    const yawBeforeLeft = fp.activeVehiclePhysics.headingYaw;
    (fp as any).keysDown.add('KeyA');
    for (let i = 0; i < 12; i++) fp.update(0.04);
    expect(fp.activeVehiclePhysics.headingYaw).toBeGreaterThan(yawBeforeLeft + 0.1);
    (fp as any).keysDown.delete('KeyA');

    const yawBeforeRight = fp.activeVehiclePhysics.headingYaw;
    (fp as any).keysDown.add('KeyD');
    for (let i = 0; i < 20; i++) fp.update(0.04);
    expect(fp.activeVehiclePhysics.headingYaw).toBeLessThan(yawBeforeRight - 0.15);
    (fp as any).keysDown.delete('KeyD');
    (fp as any).keysDown.delete('KeyW');

    // 3. Handbrake (Space) decelerates rapidly without jumping into the air
    const speedBeforeHandbrake = fp.activeVehiclePhysics.forwardSpeed;
    const yBeforeHb = fp.activeVehiclePhysics.position.y;
    (fp as any).keysDown.add('Space');
    for (let i = 0; i < 10; i++) fp.update(0.04);
    expect(fp.activeVehiclePhysics.isBraking).toBe(true);
    expect(fp.activeVehiclePhysics.forwardSpeed).toBeLessThan(speedBeforeHandbrake);
    expect(Math.abs(fp.activeVehiclePhysics.position.y - yBeforeHb)).toBeLessThan(1.5);
    (fp as any).keysDown.delete('Space');

    // 4. Reverse (KeyS) illuminates red brake light and transitions to 'R'
    (fp as any).keysDown.add('KeyS');
    for (let i = 0; i < 35; i++) fp.update(0.05);
    expect(fp.activeVehiclePhysics.forwardSpeed).toBeLessThan(-1.0);
    expect(fp.activeVehiclePhysics.gear).toBe('R');
    expect(fp.activeVehicleVisual!.brakeMat.emissiveIntensity).toBeGreaterThan(2.0);
    (fp as any).keysDown.delete('KeyS');

    // 5. Camera mode cycles between chase (behind car) & hood (on front hood)
    expect(fp.vehicleCameraMode).toBe('chase');
    const chaseCamDist = camera.position.distanceTo(fp.activeVehiclePhysics.position);
    expect(chaseCamDist).toBeGreaterThan(4.5);

    fp.toggleVehicleCameraMode();
    fp.update(0.016);
    expect(fp.vehicleCameraMode).toBe('hood');
    const hoodCamDist = camera.position.distanceTo(fp.activeVehiclePhysics.position);
    expect(hoodCamDist).toBeLessThan(2.5);

    // 6. Building wall collision prevents driving through 'bld_wall' at (30, 0, 0)
    fp.activeVehiclePhysics.mount({
      kind: 'hatchback',
      colorHex: 0xe8ecef,
      position: new THREE.Vector3(23.5, 0.04, 0),
      headingYaw: Math.PI / 2, // pointing +X straight toward building center at X=30 (width 8 -> wall at X=26)
      pitch: 0,
    });
    (fp as any).keysDown.add('KeyW');
    for (let i = 0; i < 20; i++) fp.update(0.05);
    expect(fp.activeVehiclePhysics.position.x).toBeLessThan(26.0);
    (fp as any).keysDown.delete('KeyW');

    fp.dispose();
    traffic.dispose();
  });

  it('prevents AI traffic from driving through the player car obstacle', () => {
    const scene = new THREE.Scene();
    const graph = new RoadGraph();
    const a = graph.getOrCreateNode(new THREE.Vector3(-80, 0, 0));
    const b = graph.getOrCreateNode(new THREE.Vector3(80, 0, 0));
    graph.addEdge(a.id, b.id, 'arterial');

    const traffic = new AmbientTrafficSystem(scene, graph, null);
    traffic.setEnabled(true);
    traffic.rebuildAgents();
    expect(traffic.agents.length).toBeGreaterThan(0);

    const agent = traffic.agents[0];
    // Place player car 5m directly ahead of agent along its headingYaw
    const fwdX = Math.sin(agent.headingYaw);
    const fwdZ = Math.cos(agent.headingYaw);
    const blockPos = new THREE.Vector3(
      agent.position.x + fwdX * 5.0,
      agent.position.y,
      agent.position.z + fwdZ * 5.0
    );
    traffic.setPlayerVehicleObstacle(blockPos);

    for (let s = 0; s < 25; s++) {
      traffic.update(0.05);
    }

    const dist = agent.position.distanceTo(blockPos);
    expect(dist).toBeGreaterThan(3.5);

    traffic.dispose();
  });

  it('renders Matte Pastel GTA Driving Telemetry HUD cleanly with zero Unicode emojis', () => {
    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(60, 16 / 9, 0.35, 4500);
    const fp = new FirstPersonController(camera, createMockDomElement());
    fp.enter(new THREE.Vector3(0, 1.65, 0), 0);
    fp.enterVehicle(
      {
        kind: 'mpv',
        colorHex: 0x23395b,
        position: new THREE.Vector3(0, 0.04, 0),
        headingYaw: 0,
      },
      true
    );

    const realGetState = useUIStore.getState;
    const realSetState = useUIStore.setState;
    const realSubscribe = useUIStore.subscribe;
    const realGetInitialState = useUIStore.getInitialState;
    const hookSpy = vi.spyOn(uiStoreModule, 'useUIStore').mockImplementation(((selector?: any) => {
      const state = realGetState();
      return typeof selector === 'function' ? selector(state) : state;
    }) as any);
    Object.assign(hookSpy, {
      getState: realGetState,
      setState: realSetState,
      subscribe: realSubscribe,
      getInitialState: realGetInitialState,
    });

    try {
      realSetState({
        cameraMode: 'first_person',
        isPhotoMode: false,
        engine: { firstPersonController: fp } as any,
      });

      const html = renderToStaticMarkup(React.createElement(FirstPersonHUD));
      expect(html).toContain('Mode Berkendara');
      expect(html).toContain('MPV Keluarga');
      expect(html).toContain('KM/H');
      expect(html).toContain('Keluar Mobil');
      expect(html).toContain('#072D59');
      expect(html).toContain('#DBF2FC');
      expect(html).toContain('#FD6E8E');
      expect(/\p{Extended_Pictographic}/u.test(html)).toBe(false);
    } finally {
      hookSpy.mockRestore();
      realSetState({
        cameraMode: 'orbit',
        isPhotoMode: false,
        engine: null,
      });
      fp.dispose();
    }
  });
});
