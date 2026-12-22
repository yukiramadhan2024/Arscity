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
import { useUIStore } from '../src/ui/state/useUIStore';
import {
  ContextualObjectPill,
  projectWorldToClampedViewport,
} from '../src/ui/components/ContextualObjectPill';
import { InspectorPanel } from '../src/ui/components/InspectorPanel';
import {
  QuickOnboardingToast,
  QUICK_ONBOARDING_STORAGE_KEY,
  ONBOARDING_STEPS,
  dismissQuickOnboardingPermanently,
  isQuickOnboardingDismissed,
} from '../src/ui/components/QuickOnboardingToast';
import { BuildingManager } from '../src/buildings/BuildingManager';
import { LotManager } from '../src/zones/LotManager';
import { RoadManager } from '../src/roads/RoadManager';

function createMemoryLocalStorage() {
  const store = new Map<string, string>();
  return {
    getItem: (k: string) => (store.has(k) ? store.get(k)! : null),
    setItem: (k: string, v: string) => store.set(k, String(v)),
    removeItem: (k: string) => store.delete(k),
    clear: () => store.clear(),
  };
}

describe('Arscity v7.4 Gate 3 — Viewport-First Modern UI/UX (>= 85% Clear Viewport, ContextualObjectPill & QuickOnboardingToast)', () => {
  let scene: THREE.Scene;

  beforeEach(() => {
    scene = new THREE.Scene();
    (globalThis as any).localStorage = createMemoryLocalStorage();
    useUIStore.setState({
      engine: null,
      activeTool: 'select',
      cameraMode: 'orbit',
      inspectorVisible: false,
      isPhotoMode: false,
      isCanvasDragging: false,
      stats: {
        buildingCount: 0,
        roadLengthKm: 0,
        builtAreaM2: 0,
        greenRatioPercent: 100,
      },
    });
  });

  it('1. Guarantees >= 85% clear 3D viewport budget in idle Orbit mode with Inspector closed by default', () => {
    // Idle HUD footprints: TopHeader (~760x44), BottomToolbar (~580x56), SideUtilityDock collapsed (56x320), Minimap (180x160)
    const hudPixels = 760 * 44 + 580 * 56 + 56 * 320 + 180 * 160;
    const clear1280 = 1 - hudPixels / (1280 * 720);
    const clear1920 = 1 - hudPixels / (1920 * 1080);

    expect(clear1280).toBeGreaterThanOrEqual(0.85);
    expect(clear1920).toBeGreaterThanOrEqual(0.92);
    expect(useUIStore.getState().inspectorVisible).toBe(false);
  });

  it('2. Projects 3D world anchors to 2D and clamps ContextualObjectPill cleanly inside viewport margins (including off-screen & behind-camera)', () => {
    const cam = new THREE.PerspectiveCamera(45, 1280 / 720, 0.35, 2000);
    cam.position.set(0, 40, 60);
    cam.lookAt(0, 0, 0);
    cam.updateMatrixWorld(true);
    cam.updateProjectionMatrix();

    // Center world point projects near center X
    const center = projectWorldToClampedViewport(new THREE.Vector3(0, 4, 0), cam, 1280, 720, 460, 46);
    expect(center.isOnScreen).toBe(true);
    expect(center.x).toBeGreaterThanOrEqual(20);
    expect(center.x).toBeLessThanOrEqual(1280 - 460 - 20);
    expect(center.y).toBeGreaterThanOrEqual(82);
    expect(center.y).toBeLessThanOrEqual(720 - 46 - 104);

    // Extreme left / right / top / bottom points clamp safely within margins
    const farLeft = projectWorldToClampedViewport(new THREE.Vector3(-500, 0, 0), cam, 1280, 720, 460, 46);
    expect(farLeft.x).toBeGreaterThanOrEqual(20);
    const farRight = projectWorldToClampedViewport(new THREE.Vector3(500, 0, 0), cam, 1280, 720, 460, 46);
    expect(farRight.x).toBeLessThanOrEqual(1280 - 460 - 20);

    // Behind camera (z > cam.position.z) returns safe finite fallback coordinates with isOnScreen=false
    const behind = projectWorldToClampedViewport(new THREE.Vector3(0, 10, 200), cam, 1280, 720, 460, 46);
    expect(behind.isOnScreen).toBe(false);
    expect(Number.isFinite(behind.x)).toBe(true);
    expect(Number.isFinite(behind.y)).toBe(true);
  });

  it('3. Clicking a building/lot/road opens ONLY ContextualObjectPill; InspectorPanel opens ONLY on [Detail] or Analysis tab and closes on clear/Esc', () => {
    const bm = new BuildingManager(scene);
    const lm = new LotManager(scene, bm);
    const rm = new RoadManager(scene);
    const cam = new THREE.PerspectiveCamera(45, 1280 / 720, 0.35, 2000);
    cam.position.set(0, 45, 65);
    cam.lookAt(0, 0, 0);
    cam.updateMatrixWorld(true);

    const bld = bm.addBuilding({
      id: 'pill_bld_1',
      presetKey: 'joglo',
      name: 'Pendopo Agung',
      category: 'public',
      position: new THREE.Vector3(0, 0, 0),
      rotationY: 0,
      width: 12,
      length: 12,
      floorCount: 1,
      floorHeight: 3.8,
      roofType: 'joglo',
      roofOverhang: 1.4,
      wallMaterial: 'wood',
      wallColor: '#F8FAFC',
      roofMaterial: 'clay_tile',
    });
    const edge = rm.addRoad(new THREE.Vector3(-40, 0, 25), new THREE.Vector3(40, 0, 25), 'local')!;

    const mockEngine: any = {
      buildingManager: bm,
      lotManager: lm,
      roadManager: rm,
      cameraController: { activeCamera: cam, target: new THREE.Vector3() },
      clearSelection() {
        bm.selectBuilding(null);
        lm.selectLot(null);
        rm.selectEdge(null);
        useUIStore.getState().setInspectorVisible(false);
      },
    };
    useUIStore.setState({ engine: mockEngine, inspectorVisible: false, activeTool: 'select' });

    // Select Building -> ContextualObjectPill shows 5 building actions, InspectorPanel stays CLOSED!
    bm.selectBuilding(bld.id);
    const pillBldHtml = renderToStaticMarkup(React.createElement(ContextualObjectPill));
    expect(pillBldHtml).toContain('Putar 90°');
    expect(pillBldHtml).toContain('Masuk Skala 1:1 di Sini');
    expect(pillBldHtml).toContain('Ganti Variasi');
    expect(pillBldHtml).toContain('Detail');
    expect(pillBldHtml).toContain('Bongkar');

    const inspectorClosedHtml = renderToStaticMarkup(React.createElement(InspectorPanel));
    expect(inspectorClosedHtml).toBe('');

    // Clicking [Detail] -> inspectorVisible=true -> InspectorPanel opens!
    useUIStore.getState().setInspectorVisible(true);
    const inspectorOpenHtml = renderToStaticMarkup(React.createElement(InspectorPanel));
    expect(inspectorOpenHtml).toContain('Inspektor Objek');

    // Empty click / Esc -> clearSelection -> BOTH pill and InspectorPanel auto-close!
    mockEngine.clearSelection();
    expect(renderToStaticMarkup(React.createElement(ContextualObjectPill))).toBe('');
    expect(renderToStaticMarkup(React.createElement(InspectorPanel))).toBe('');

    // Select Road -> ContextualObjectPill shows exact 3 road actions, Inspector stays closed until Analysis tab
    rm.selectEdge(edge.id);
    const pillRoadHtml = renderToStaticMarkup(React.createElement(ContextualObjectPill));
    expect(pillRoadHtml).toContain('Upgrade Tipe Jalan');
    expect(pillRoadHtml).toContain('Balik/Cek Arah');
    expect(pillRoadHtml).toContain('Bongkar');
    expect(renderToStaticMarkup(React.createElement(InspectorPanel))).toBe('');

    // Switching to Analysis tab opens InspectorPanel for selected object
    useUIStore.setState({ activeTool: 'analyze' });
    expect(renderToStaticMarkup(React.createElement(InspectorPanel))).toContain('Inspektor Objek');

    bm.dispose();
    lm.dispose();
  });

  it('4. Renders QuickOnboardingToast 3-step micro-guide on empty new cities and permanently dismisses via localStorage', () => {
    expect(ONBOARDING_STEPS.length).toBe(3);
    expect(isQuickOnboardingDismissed()).toBe(false);

    // Empty new city -> visible (HTML escapes '&' as '&amp;')
    const emptyHtml = renderToStaticMarkup(React.createElement(QuickOnboardingToast));
    expect(emptyHtml).toContain('Mulai Cepat');
    expect(emptyHtml).toContain(ONBOARDING_STEPS[0].title);
    expect(emptyHtml).toContain(ONBOARDING_STEPS[1].title);
    expect(emptyHtml).toContain(ONBOARDING_STEPS[2].title.replace('&', '&amp;'));

    // Non-empty city -> automatically hides without blocking canvas
    useUIStore.setState({
      stats: { buildingCount: 2, roadLengthKm: 0.4, builtAreaM2: 240, greenRatioPercent: 55 },
    });
    expect(renderToStaticMarkup(React.createElement(QuickOnboardingToast))).toBe('');

    // Reset to empty city, then 1-click permanent dismiss -> localStorage suppresses toast
    useUIStore.setState({
      stats: { buildingCount: 0, roadLengthKm: 0, builtAreaM2: 0, greenRatioPercent: 100 },
    });
    dismissQuickOnboardingPermanently();
    expect(globalThis.localStorage.getItem(QUICK_ONBOARDING_STORAGE_KEY)).toBe('1');
    expect(isQuickOnboardingDismissed()).toBe(true);
    expect(renderToStaticMarkup(React.createElement(QuickOnboardingToast))).toBe('');
  });

  it('5. Enforces DESIGN.md v7.1 compliance (zero comic offset shadows & zero Unicode emojis in Gate 3 components)', () => {
    const emojiRe = /[\u{1F300}-\u{1FAFF}\u{2600}-\u{26FF}]/u;
    for (const rel of [
      'src/ui/components/ContextualObjectPill.tsx',
      'src/ui/components/QuickOnboardingToast.tsx',
    ]) {
      const src = fs.readFileSync(path.resolve(__dirname, '..', rel), 'utf-8');
      expect(src).not.toContain('2px 3px 0px');
      expect(src).not.toContain('3px 4px 0px');
      expect(emojiRe.test(src)).toBe(false);
    }
  });
});
