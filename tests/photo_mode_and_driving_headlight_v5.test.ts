import { describe, it, expect, beforeEach, vi } from 'vitest';
import * as THREE from 'three';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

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

import { CameraController, PHOTO_MODE_LENSES, PhotoLensId } from '../src/core/engine/CameraController';
import { FirstPersonController } from '../src/core/engine/FirstPersonController';
import { LightingSystem } from '../src/core/engine/LightingSystem';
import { WeatherSystem } from '../src/world/WeatherSystem';
import { PhotoModeOverlay } from '../src/ui/components/PhotoModeOverlay';
import { useUIStore } from '../src/ui/state/useUIStore';

function createMockDomElement(): HTMLElement {
  return {
    clientWidth: 1280,
    clientHeight: 720,
    addEventListener: () => {},
    removeEventListener: () => {},
    getBoundingClientRect: () => ({ left: 0, top: 0, width: 1280, height: 720 }),
  } as unknown as HTMLElement;
}

describe('Arscity v5.0 Fase 4: Architectural Photo Mode (24-85mm) & Driving Mode Headlights', () => {
  beforeEach(() => {
    useUIStore.setState({
      isPhotoMode: false,
      cameraMode: 'orbit',
      timeOfDay: 16.25,
      activeAtmospherePreset: 'tropical_sunny',
      engine: null,
    });
  });

  it('1. Switches real optical lenses (24mm/74°, 35mm/54°, 50mm/39°, 85mm/24°), adjusts exposure EV, and restores exact FOV & exposure on exit', () => {
    const dom = createMockDomElement();
    const camCtrl = new CameraController(dom, { fov: 45 });
    const mockRenderer = { toneMappingExposure: 1.05 } as unknown as THREE.WebGLRenderer;

    expect(camCtrl.camera.fov).toBe(45);
    expect(mockRenderer.toneMappingExposure).toBeCloseTo(1.05, 4);

    // Enter Photo Mode (default 50mm -> 39 deg)
    camCtrl.enterPhotoMode(mockRenderer, '50mm');
    expect(camCtrl.isPhotoModeActive).toBe(true);
    expect(camCtrl.camera.fov).toBe(39);

    // Verify all 4 real optical lenses match exact architectural focal FOVs
    const expectedFovs: Record<PhotoLensId, number> = {
      '24mm': 74,
      '35mm': 54,
      '50mm': 39,
      '85mm': 24,
    };
    for (const lens of ['24mm', '35mm', '50mm', '85mm'] as PhotoLensId[]) {
      expect(PHOTO_MODE_LENSES[lens].fov).toBe(expectedFovs[lens]);
      const applied = camCtrl.setPhotoLens(lens);
      expect(applied).toBe(expectedFovs[lens]);
      expect(camCtrl.camera.fov).toBe(expectedFovs[lens]);
      expect(camCtrl.activePhotoLens).toBe(lens);
    }

    // Verify photographic EV exposure compensation (-1.0 EV .. +1.0 EV)
    camCtrl.setPhotoExposureEv(1.0, mockRenderer);
    expect(mockRenderer.toneMappingExposure).toBeCloseTo(2.10, 2);
    camCtrl.setPhotoExposureEv(-1.0, mockRenderer);
    expect(mockRenderer.toneMappingExposure).toBeCloseTo(0.525, 3);

    // Exit Photo Mode: MUST restore exact original FOV (45) and exposure (1.05)
    camCtrl.exitPhotoMode(mockRenderer);
    expect(camCtrl.isPhotoModeActive).toBe(false);
    expect(camCtrl.camera.fov).toBe(45);
    expect(mockRenderer.toneMappingExposure).toBeCloseTo(1.05, 4);

    camCtrl.dispose();
  });

  it('2. Renders unified Matte Pastel PhotoModeOverlay across Orbit, Drone, & First-Person with all studio controls and 0 emojis', () => {
    for (const mode of ['orbit', 'cinematic_drone', 'first_person'] as const) {
      useUIStore.setState({ isPhotoMode: true, cameraMode: mode });
      const html = renderToStaticMarkup(React.createElement(PhotoModeOverlay));

      expect(html).toContain('Studio Foto Arsitektur');
      expect(html).toContain('24mm');
      expect(html).toContain('35mm');
      expect(html).toContain('50mm');
      expect(html).toContain('85mm');
      expect(html).toContain('Tanpa Garis');
      expect(html).toContain('Rule of Thirds');
      expect(html).toContain('Diagonal');
      expect(html).toContain('Cerah');
      expect(html).toContain('Senja');
      expect(html).toContain('Kabut Gunung');
      expect(html).toContain('Hujan');
      expect(html).toContain('Exposure');
      expect(html).toContain('Tilt-Shift');
      expect(html).toContain('Potret Resolusi Tinggi (4K PNG)');
      // Verify DESIGN.md Matte Pastel colors and zero Unicode emoji
      expect(html).toContain('#D3EFFA');
      expect(html).toContain('#0A2E5B');
      expect(html).toContain('#FC8296');
      expect(/\p{Extended_Pictographic}/u.test(html)).toBe(false);
    }

    // When Photo Mode is OFF, renders empty
    useUIStore.setState({ isPhotoMode: false });
    expect(renderToStaticMarkup(React.createElement(PhotoModeOverlay))).toBe('');
  });

  it('3. Activates Driving Mode (V) single vehicle-nose SpotLight automatically at night (17:40-05:45 WIB) and dark rain, and turns OFF in clear daytime or on exit', () => {
    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(60, 16 / 9, 0.35, 4500);
    const dom = createMockDomElement();
    const lightingSystem = new LightingSystem(scene);
    const weatherSystem = new WeatherSystem(scene);

    const fp = new FirstPersonController(camera, dom);
    fp.setEngine({
      scene,
      lightingSystem,
      weatherSystem,
      renderer: { toneMappingExposure: 1.05 },
    } as any);

    fp.enter(new THREE.Vector3(0, 1.65, 0), 0);

    // 1. Midday clear: enter Driving Mode -> SpotLight created & positioned forward-downward, but OFF in daylight
    lightingSystem.setTime(12.0);
    weatherSystem.setWeather('clear', { immediate: true });
    fp.setDrivingMode(true);

    expect(fp.isDrivingMode).toBe(true);
    expect(fp.vehicleHeadlight).toBeInstanceOf(THREE.SpotLight);
    expect(fp.vehicleHeadlight!.parent).toBe(scene);
    expect(fp.vehicleHeadlightTarget).not.toBeNull();
    // Nose mounted forward along +Z (yaw = 0) and aiming downward (target.y < light.y)
    expect(fp.vehicleHeadlight!.position.z).toBeGreaterThan(fp.position.z + 1.0);
    expect(fp.vehicleHeadlightTarget!.position.z).toBeGreaterThan(fp.vehicleHeadlight!.position.z + 10.0);
    expect(fp.vehicleHeadlightTarget!.position.y).toBeLessThan(fp.vehicleHeadlight!.position.y);

    expect(fp.isVehicleHeadlightOn).toBe(false);
    expect(fp.vehicleHeadlight!.visible).toBe(false);
    expect(fp.vehicleHeadlight!.intensity).toBe(0);

    // 2. Nighttime (19:30 WIB): headlight activates automatically!
    lightingSystem.setTime(19.5);
    fp.updateVehicleHeadlight();
    expect(fp.isVehicleHeadlightOn).toBe(true);
    expect(fp.vehicleHeadlight!.visible).toBe(true);
    expect(fp.vehicleHeadlight!.intensity).toBeGreaterThan(2.0);

    // 3. Pre-dawn (05:15 WIB): headlight remains ON!
    lightingSystem.setTime(5.25);
    fp.updateVehicleHeadlight();
    expect(fp.isVehicleHeadlightOn).toBe(true);
    expect(fp.vehicleHeadlight!.visible).toBe(true);

    // 4. Daytime dark rain (14:00 WIB + rain): headlight activates automatically!
    lightingSystem.setTime(14.0);
    weatherSystem.setWeather('rain', { immediate: true });
    fp.updateVehicleHeadlight();
    expect(fp.isVehicleHeadlightOn).toBe(true);
    expect(fp.vehicleHeadlight!.visible).toBe(true);

    // 5. Exit Driving Mode: headlight turns OFF cleanly
    fp.setDrivingMode(false);
    expect(fp.isDrivingMode).toBe(false);
    expect(fp.isVehicleHeadlightOn).toBe(false);
    expect(fp.vehicleHeadlight!.visible).toBe(false);
    expect(fp.vehicleHeadlight!.intensity).toBe(0);

    // Confirm strictly ONE SpotLight in scene for Driving Mode
    const spotLights = scene.children.filter((c) => (c as THREE.SpotLight).isSpotLight);
    expect(spotLights.length).toBe(1);

    fp.dispose();
    weatherSystem.dispose();
    lightingSystem.dispose();
  });
});
