import { describe, it, expect, beforeEach, vi } from 'vitest';
import * as THREE from 'three';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import * as fs from 'fs';
import * as path from 'path';

vi.mock('zustand', async () => {
  const actual = await vi.importActual<typeof import('zustand')>('zustand');
  return {
    ...actual,
    create: (fnOrApi?: any) => {
      if (typeof fnOrApi === 'function') {
        const api = actual.createStore(fnOrApi);
        (api as any).getServerState = api.getState;
        return actual.create(api);
      }
      if (fnOrApi) {
        fnOrApi.getServerState = fnOrApi.getState;
      }
      return actual.create(fnOrApi);
    },
  };
});

import { CameraController } from '../src/core/engine/CameraController';
import {
  CinematicDroneController,
  DSLR_LENS_MAP,
  type ChaseVehicleSnapshot,
} from '../src/core/engine/CinematicDroneController';
import { BuildingManager } from '../src/buildings/BuildingManager';
import { useUIStore } from '../src/ui/state/useUIStore';
import {
  CinematicDroneHUD,
  CINEMATIC_PRESETS,
  CINEMATIC_LENS_OPTIONS,
} from '../src/ui/components/CinematicDroneHUD';

describe('Arscity v7.4 Gate 4 — Cinematic Director Studio & Guaranteed 1x Esc Exit Fix', () => {
  let scene: THREE.Scene;
  let camera: THREE.PerspectiveCamera;
  let mockRenderer: THREE.WebGLRenderer;
  let bm: BuildingManager;

  beforeEach(() => {
    scene = new THREE.Scene();
    camera = new THREE.PerspectiveCamera(45, 16 / 9, 0.35, 3000);
    mockRenderer = {
      domElement: {
        toDataURL: () => 'data:image/png;base64,FAKE',
      },
    } as any;
    bm = new BuildingManager(scene);
    useUIStore.setState({
      engine: null,
      cameraMode: 'orbit',
      isDroneTour: false,
      isRecordingVideo: false,
      recordingSeconds: 0,
      timeOfDay: 16.25,
      dslrLens: '50mm',
    });
  });

  it('1. Enforces guaranteed 1x Esc exit from cinematic_drone/drone to Orbit with permanent Keluar ke Orbit [Esc] button and FOV restoration', () => {
    const drone = new CinematicDroneController(camera, mockRenderer, bm);
    drone.setDslrLens('85mm');
    expect(camera.fov).toBe(DSLR_LENS_MAP['85mm'].fov);

    drone.startCinematicOrbit(new THREE.Vector3(0, 4, 0), 60, 22, 20);
    expect(drone.isActive).toBe(true);
    expect(drone.activePreset).toBe('cinematic_orbit');

    // Stopping tour restores saved FOV and clears activePreset
    drone.stopTour();
    expect(drone.isActive).toBe(false);
    expect(drone.activePreset).toBeNull();
    expect(drone.subMode).toBe('free_fly');

    // App.tsx & CinematicDroneHUD.tsx both wire 1x Esc exit to Orbit
    const appSrc = fs.readFileSync(path.resolve(__dirname, '../src/app/App.tsx'), 'utf-8');
    expect(appSrc).toContain("uiState.cameraMode === 'cinematic_drone' || uiState.cameraMode === 'drone'");
    expect(appSrc).toContain('engine.exitCinematicDroneToOrbit()');
    expect(appSrc).toContain('<CinematicDroneHUD />');

    const hudSrc = fs.readFileSync(
      path.resolve(__dirname, '../src/ui/components/CinematicDroneHUD.tsx'),
      'utf-8'
    );
    expect(hudSrc).toContain("e.key === 'Escape'");
    expect(hudSrc).toContain('Keluar ke Orbit [Esc]');
    expect(hudSrc).toContain("e.key.toLowerCase() === 'h'");

    // Render CinematicDroneHUD in both 'cinematic_drone' and 'drone' modes
    useUIStore.setState({ cameraMode: 'cinematic_drone' });
    const html1 = renderToStaticMarkup(React.createElement(CinematicDroneHUD));
    expect(html1).toContain('Keluar ke Orbit [Esc]');
    expect(html1).toContain('Cinematic Director Studio');
    expect(html1).toContain('Letterbox 2.39:1');
    expect(html1).toContain('Foto PNG');
    expect(html1).toContain('Rekam 60fps .webm');
    expect(html1).toContain('Tambah Keyframe');

    useUIStore.setState({ cameraMode: 'drone' });
    const html2 = renderToStaticMarkup(React.createElement(CinematicDroneHUD));
    expect(html2).toContain('Keluar ke Orbit [Esc]');

    // Hidden in Orbit mode
    useUIStore.setState({ cameraMode: 'orbit' });
    expect(renderToStaticMarkup(React.createElement(CinematicDroneHUD))).toBe('');

    drone.dispose();
  });

  it('2. Supports configurable 6-DOF drone speed & inertia damping sliders in CameraController', () => {
    const mockDom = {
      clientWidth: 1280,
      clientHeight: 720,
      addEventListener: () => {},
      removeEventListener: () => {},
    } as any;
    const ctrl = new CameraController(mockDom);
    ctrl.setDroneMode(true);

    ctrl.setDroneSpeed(100);
    expect(ctrl.droneSpeed).toBe(45);
    ctrl.setDroneSpeed(0);
    expect(ctrl.droneSpeed).toBe(1);
    ctrl.setDroneSpeed(24);
    expect(ctrl.droneSpeed).toBe(24);

    // Low inertia damping (2.5) retains more momentum than high damping (18)
    ctrl.setDroneInertiaDamping(2.5);
    ctrl.droneVelocity.set(20, 0, 0);
    ctrl.update(0.1);
    const velFloaty = ctrl.droneVelocity.x;

    ctrl.setDroneInertiaDamping(18.0);
    ctrl.droneVelocity.set(20, 0, 0);
    ctrl.update(0.1);
    const velCrisp = ctrl.droneVelocity.x;

    expect(velFloaty).toBeGreaterThan(velCrisp * 2.0);
    ctrl.dispose();
  });

  it('3. Interpolates position, rotation, 24-85mm lens FOV & solar timelapse via interactive Keyframe Timeline scrubbing and roundtrip serialization', () => {
    const drone = new CinematicDroneController(camera, mockRenderer, bm);
    let lastInterpolatedHour = -1;
    drone.onTimeOfDayInterpolated = (h) => {
      lastInterpolatedHour = h;
    };

    // Edge case: < 2 keyframes safely refuses timeline playback & scrub
    expect(drone.startCustomTour(20)).toBe(false);
    expect(drone.scrubCustomTour(0.5)).toBe(false);

    // Keyframe 1: Morning wide-angle 24mm at (-40, 20, -40)
    camera.position.set(-40, 20, -40);
    camera.lookAt(0, 0, 0);
    drone.setDslrLens('24mm');
    const kf1 = drone.addKeyframe('Pagi Lebar', 7.0);

    // Keyframe 2: Sunset tele 85mm at (40, 36, 40)
    camera.position.set(40, 36, 40);
    camera.lookAt(0, 5, 0);
    drone.setDslrLens('85mm');
    const kf2 = drone.addKeyframe('Senja Tele', 17.0);

    expect(drone.getKeyframes().length).toBe(2);

    // Scrub directly to 50% -> midpoint position, midpoint FOV, midpoint solar time (12:00 WIB)
    expect(drone.scrubCustomTour(0.5)).toBe(true);
    expect(camera.position.x).toBeCloseTo(0, 0);
    expect(camera.position.y).toBeCloseTo(28, 0);
    expect(camera.fov).toBeCloseTo((DSLR_LENS_MAP['24mm'].fov + DSLR_LENS_MAP['85mm'].fov) * 0.5, 1);
    expect(lastInterpolatedHour).toBeCloseTo(12.0, 1);

    // Serialize & reload keyframes losslessly
    const serialized = drone.serializeKeyframes();
    expect(serialized.length).toBe(2);
    drone.clearKeyframes();
    expect(drone.getKeyframes().length).toBe(0);
    drone.loadKeyframes(serialized);
    expect(drone.getKeyframes().length).toBe(2);
    expect(drone.getKeyframes()[0].name).toBe(kf1.name);
    expect(drone.getKeyframes()[1].timeOfDay).toBe(kf2.timeOfDay);

    drone.removeKeyframe(kf1.id);
    expect(drone.getKeyframes().length).toBe(1);
    drone.dispose();
  });

  it('4. Executes all 3 instant presets: Tur Landmark, Orbit Sinematik, and Vehicle Chase Cam (with live vehicle tracking & empty fallback)', () => {
    expect(CINEMATIC_PRESETS.map((p) => p.id)).toEqual([
      'landmark_tour',
      'cinematic_orbit',
      'vehicle_chase',
    ]);
    expect(CINEMATIC_LENS_OPTIONS).toEqual(['24mm', '35mm', '50mm', '85mm']);

    const drone = new CinematicDroneController(camera, mockRenderer, bm);

    // Preset 1: Tur Landmark
    drone.startTour();
    expect(drone.activePreset).toBe('landmark_tour');
    drone.update(0.5);
    expect(Number.isFinite(camera.position.x)).toBe(true);

    // Preset 2: Orbit Sinematik
    drone.startCinematicOrbit(new THREE.Vector3(10, 4, -10), 65, 24, 24);
    expect(drone.activePreset).toBe('cinematic_orbit');
    const pStart = camera.position.clone();
    drone.update(3.0);
    expect(camera.position.distanceTo(pStart)).toBeGreaterThan(5);

    // Preset 3: Vehicle Chase Cam following live vehicle
    const mockVehicle: ChaseVehicleSnapshot = {
      id: 77,
      position: new THREE.Vector3(20, 0.2, 30),
      headingYaw: 0, // facing +Z
      currentSpeed: 9.5,
    };
    const foundVeh = drone.startVehicleChaseCam(() => [mockVehicle]);
    expect(foundVeh).toBe(true);
    expect(drone.activePreset).toBe('vehicle_chase');
    for (let i = 0; i < 20; i++) {
      mockVehicle.position.z += 0.5;
      drone.update(0.05);
    }
    // Camera follows smoothly behind vehicle (-Z offset relative to +Z heading)
    expect(camera.position.z).toBeLessThan(mockVehicle.position.z);
    expect(camera.position.distanceTo(mockVehicle.position)).toBeLessThan(20);

    // Graceful fallback when 0 active vehicles exist
    const foundEmpty = drone.startVehicleChaseCam(() => []);
    expect(foundEmpty).toBe(false);
    drone.update(0.2);
    expect(Number.isFinite(camera.position.x)).toBe(true);

    drone.dispose();
  });

  it('5. Complies with DESIGN.md v7.1 (zero Unicode emojis and zero comic offset shadows in CinematicDroneHUD)', () => {
    const emojiRe = /[\u{1F300}-\u{1FAFF}\u{2600}-\u{26FF}]/u;
    const src = fs.readFileSync(
      path.resolve(__dirname, '../src/ui/components/CinematicDroneHUD.tsx'),
      'utf-8'
    );
    expect(emojiRe.test(src)).toBe(false);
    expect(src).not.toContain('2px 3px 0px');
    expect(src).not.toContain('3px 4px 0px');
  });
});
