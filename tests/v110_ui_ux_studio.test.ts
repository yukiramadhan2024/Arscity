import { describe, it, expect, afterEach, vi } from 'vitest';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import fs from 'node:fs';
import path from 'node:path';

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

import { VehicleDrivingHUD } from '../src/ui/components/VehicleDrivingHUD';
import { WorldHubModal } from '../src/ui/components/WorldHubModal';
import { PhotoModeOverlay } from '../src/ui/components/PhotoModeOverlay';
import { SettingsModal } from '../src/ui/components/SettingsModal';
import { SaveLoadModal } from '../src/ui/components/SaveLoadModal';
import { BlenderAssetStudioModal } from '../src/ui/components/BlenderAssetStudioModal';
import { useUIStore } from '../src/ui/state/useUIStore';

function mockDesktopWindow(): void {
  if (typeof window === 'undefined') {
    (globalThis as any).window = {
      addEventListener: () => {},
      removeEventListener: () => {},
      matchMedia: () => ({ matches: false, addEventListener: () => {}, removeEventListener: () => {} }),
    };
    (globalThis as any).__v110UiSyntheticWindow = true;
  }
  (window as any).arscityDesktop = {
    isDesktop: true,
    platform: 'win32',
    arch: 'x64',
    versions: { electron: '45.8.2', chrome: '136', node: '22' },
    getInfo: async () => ({}),
    getFullscreen: async () => false,
    setFullscreen: async () => false,
    toggleFullscreen: async () => false,
    onFullscreenChanged: () => () => {},
    getFpsCap: async () => 144,
    setFpsCap: async () => ({ cap: 144, restartRequiredForUnlimited: false }),
    getPaths: async () => ({
      rootDir: 'C:\\Users\\Test\\Documents\\Arscity',
      savesDir: 'C:\\Users\\Test\\Documents\\Arscity\\Saves',
      modsDir: 'C:\\Users\\Test\\Documents\\Arscity\\Mods',
      picturesDir: 'C:\\Users\\Test\\Pictures\\Arscity',
    }),
    openProjectFolder: async () => ({ ok: true, path: 'C:\\Users\\Test\\Documents\\Arscity\\Saves' }),
    openSavesFolder: async () => ({ ok: true, path: 'C:\\Users\\Test\\Documents\\Arscity\\Saves' }),
    openModsFolder: async () => ({ ok: true, path: 'C:\\Users\\Test\\Documents\\Arscity\\Mods' }),
    openScreenshotsFolder: async () => ({ ok: true, path: 'C:\\Users\\Test\\Pictures\\Arscity' }),
    saveScreenshot: async () => ({ success: true, fileName: 'Arscity_20260715_120000.png' }),
    listNativeSaves: async () => [],
    saveNativeCity: async () => ({ success: true }),
    loadNativeCity: async () => ({ success: false }),
    deleteNativeCity: async () => ({ success: true }),
    listModGlbs: async () => [],
    readModGlb: async () => null,
    onModsChanged: () => () => {},
  };
}

afterEach(() => {
  useUIStore.setState({ isPhotoMode: false, isMapHubOpen: false });
  if (typeof window !== 'undefined' && 'arscityDesktop' in window) {
    delete (window as any).arscityDesktop;
  }
  if ((globalThis as any).__v110UiSyntheticWindow) {
    delete (globalThis as any).window;
    delete (globalThis as any).__v110UiSyntheticWindow;
  }
});

describe('Arscity v11.0 Gate 4 — Studio-Grade UI/UX, Driving HUD, & Native Desktop Shortcuts', () => {
  it('1. Renders VehicleDrivingHUD with SVG speedometer dial, P/R/N/D gear strip, live DRIFT [Space] meter, KLAKSON [G], and [C]/[F] pills', () => {
    const html = renderToStaticMarkup(
      React.createElement(VehicleDrivingHUD, {
        speedKmh: 94,
        gear: 'D',
        vehicleLabel: 'Sedan Modern',
        vehicleColorCss: '#23395b',
        cameraMode: 'chase',
        isHeadlightOn: true,
        driftIntensity: 0.76,
        isDrifting: true,
        isHornActive: true,
        floodDepthM: 0.14,
        onToggleCamera: () => {},
        onToggleHeadlight: () => {},
        onHornStart: () => {},
        onHornEnd: () => {},
        onExitVehicle: () => {},
      })
    );

    expect(html).toContain('arscity-hud-panel');
    expect(html).toContain('min-width:246px');
    expect(html).toContain('Sedan Modern');
    expect(html).toContain('driving-speedometer-dial');
    expect(html).toContain('driving-speedometer-needle');
    expect(html).toContain('94');
    expect(html).toContain('KM/H');
    expect(html).toContain('tabular-nums');
    expect(html).toContain('driving-gear-strip');
    expect(html).toContain('>P<');
    expect(html).toContain('>R<');
    expect(html).toContain('>N<');
    expect(html).toContain('>D<');
    expect(html).toContain('driving-drift-meter');
    expect(html).toContain('DRIFT');
    expect(html).toContain('AKTIF 76%');
    expect(html).toContain('data-horn-active="true"');
    expect(html).toContain('KLAKSON');
    expect(html).toContain('[G]');
    expect(html).toContain('[C]');
    expect(html).toContain('[F]');
    expect(html).toContain('GENANGAN 14cm');
    expect(/[\u{1F300}-\u{1FAFF}]/u.test(html)).toBe(false);
  });

  it('2. Renders WorldHubModal with Studio Featured Preset cards & native Buka Folder Save shortcut in Desktop mode', () => {
    mockDesktopWindow();
    useUIStore.setState({ isMapHubOpen: true, savedMapsList: [] });
    const html = renderToStaticMarkup(
      React.createElement(WorldHubModal, { isOpen: true, onClose: () => {} })
    );

    expect(html).toContain('worldhub-preset-cards');
    expect(html).toContain('4 Hero Landmark Blender 4.2');
    expect(html).toContain('Buka Malioboro');
    expect(html).toContain('worldhub-open-saves-folder');
    expect(html).toContain('Buka Folder Save');
    expect(/[\u{1F300}-\u{1FAFF}]/u.test(html)).toBe(false);
  });

  it('3. Renders PhotoModeOverlay with native Pictures\\Arscity destination & Folder Foto shortcut in Desktop mode', () => {
    mockDesktopWindow();
    useUIStore.setState({ isPhotoMode: true, timeOfDay: 16.5 });
    const html = renderToStaticMarkup(React.createElement(PhotoModeOverlay));

    expect(html).toContain('Potret Resolusi Tinggi (4K PNG)');
    expect(html).toContain('Pictures\\Arscity');
    expect(html).toContain('photo-open-pictures-folder-btn');
    expect(html).toContain('Folder Foto');
    expect(/[\u{1F300}-\u{1FAFF}]/u.test(html)).toBe(false);
  });

  it('4. Renders live Auto Hot-Reload Mods Aktif badge and native folder buttons across Settings, SaveLoad, and Blender Asset Studio', () => {
    mockDesktopWindow();

    const settingsHtml = renderToStaticMarkup(
      React.createElement(SettingsModal, { isOpen: true, onClose: () => {} })
    );
    expect(settingsHtml).toContain('settings-mods-hotreload-badge');
    expect(settingsHtml).toContain('Auto Hot-Reload Mods Aktif');
    expect(settingsHtml).toContain('Buka Folder Proyek / Save');
    expect(settingsHtml).toContain('Buka Folder Mod Blender (.glb)');

    const saveLoadHtml = renderToStaticMarkup(
      React.createElement(SaveLoadModal, { isOpen: true, onClose: () => {} })
    );
    expect(saveLoadHtml).toContain('saveload-open-saves-folder');
    expect(saveLoadHtml).toContain('Buka Folder Save (.arscity)');

    const studioHtml = renderToStaticMarkup(
      React.createElement(BlenderAssetStudioModal, { isOpen: true, onClose: () => {} })
    );
    expect(studioHtml).toContain('blender-studio-hotreload-badge');
    expect(studioHtml).toContain('Auto Hot-Reload Mods Aktif');
    expect(studioHtml).toContain('blender-studio-open-mods-btn');
    expect(studioHtml).toContain('Buka Folder Mods');
  });

  it('5. Enforces 0 Unicode emojis across all v11.0 modified UI & Electron source files', () => {
    const files = [
      'src/ui/components/VehicleDrivingHUD.tsx',
      'src/ui/components/FirstPersonHUD.tsx',
      'src/ui/components/WorldHubModal.tsx',
      'src/ui/components/PhotoModeOverlay.tsx',
      'src/ui/components/SettingsModal.tsx',
      'src/ui/components/SaveLoadModal.tsx',
      'src/ui/components/BlenderAssetStudioModal.tsx',
      'src/ui/components/LandscapeSubToolbar.tsx',
      'electron/main.cjs',
      'electron/preload.cjs',
    ];
    for (const rel of files) {
      const content = fs.readFileSync(path.resolve(process.cwd(), rel), 'utf8');
      expect(/[\u{1F300}-\u{1FAFF}]/u.test(content), `Found Unicode emoji in ${rel}`).toBe(false);
    }
  });
});
