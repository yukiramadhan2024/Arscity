import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import * as THREE from 'three';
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

import {
  LoginPage,
  TITLE_TIME_PRESETS,
  resolveClosestTitleTimeId,
  computeRoadLengthKmFromSave,
} from '../src/ui/components/LoginPage';
import { WorldPreloadOverlay } from '../src/ui/components/WorldPreloadOverlay';
import { WorldHubModal } from '../src/ui/components/WorldHubModal';
import { NewMapCustomizerModal } from '../src/ui/components/NewMapCustomizerModal';
import { useUIStore } from '../src/ui/state/useUIStore';
import { CameraController } from '../src/core/engine/CameraController';
import { LightingSystem } from '../src/core/engine/LightingSystem';
import { getContrastRatio } from '../src/ui/constants/themeTokens';
import { proceduralAudio } from '../src/audio/ProceduralAudio';
import { IndexedDBStorage } from '../src/io/IndexedDBStorage';
import { saveActiveCity } from '../src/io/LocalStorageManager';

const ROOT = path.resolve(__dirname, '..');
const readSrc = (rel: string) => fs.readFileSync(path.join(ROOT, rel), 'utf8');

function mockDesktopBridge(quitSpy?: ReturnType<typeof vi.fn>) {
  if (typeof window === 'undefined') {
    (globalThis as any).window = {
      addEventListener: () => {},
      removeEventListener: () => {},
      matchMedia: () => ({
        matches: false,
        addEventListener: () => {},
        removeEventListener: () => {},
      }),
    };
    (globalThis as any).__v130SyntheticWindow = true;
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
    getFpsCap: async () => 0,
    setFpsCap: async () => ({ cap: 0, restartRequiredForUnlimited: false }),
    getPaths: async () => ({
      rootDir: 'C:\\Users\\Test\\Documents\\Arscity',
      savesDir: 'C:\\Users\\Test\\Documents\\Arscity\\Saves',
      modsDir: 'C:\\Users\\Test\\Documents\\Arscity\\Mods',
    }),
    openProjectFolder: async () => ({ ok: true, path: 'C:\\Users\\Test\\Documents\\Arscity\\Saves' }),
    openSavesFolder: async () => ({ ok: true, path: 'C:\\Users\\Test\\Documents\\Arscity\\Saves' }),
    openModsFolder: async () => ({ ok: true, path: 'C:\\Users\\Test\\Documents\\Arscity\\Mods' }),
    listNativeSaves: async () => [],
    saveNativeCity: async () => ({ success: true }),
    loadNativeCity: async () => ({ success: false }),
    deleteNativeCity: async () => ({ success: true }),
    listModGlbs: async () => [],
    readModGlb: async () => null,
    quitApp: quitSpy ?? vi.fn(async () => ({ ok: true })),
  };
}

function clearDesktopBridge() {
  if (typeof window !== 'undefined' && 'arscityDesktop' in window) {
    delete (window as any).arscityDesktop;
  }
  if ((globalThis as any).__v130SyntheticWindow) {
    delete (globalThis as any).window;
    delete (globalThis as any).__v130SyntheticWindow;
  }
}

describe('Arscity v13.0 — Live 3D Cinematic Title Screen & Unified Dark Navy Archviz Glass', () => {
  beforeEach(() => {
    clearDesktopBridge();
    proceduralAudio.setMuted(false);
    useUIStore.setState({
      engine: null,
      isLoggedIn: false,
      currentScreen: 'auth',
      isMapHubOpen: false,
      isNewMapCustomizerOpen: false,
      isPreloadingWorld: false,
      preloadProgress: 0,
      preloadCityName: 'Koridor Simpang Layang Nusantara',
      savedMapsList: [],
      titleBackdropReady: false,
      titleBackdropSummary: null,
      timeOfDay: 17.25,
      soundEnabled: true,
      hasUnsavedChanges: false,
    });
  });

  afterEach(() => {
    clearDesktopBridge();
  });

  describe('1. Live 3D Cinematic Title Screen (LoginPage.tsx)', () => {
    it('renders minimalist left vertical menu, live telemetry, 3 time-of-day switches (08:30/17:15/20:00), and zero legacy gimmicks', () => {
      useUIStore.setState({
        titleBackdropSummary: {
          id: 'simpang_layang_preset',
          name: 'Koridor Simpang Layang Nusantara',
          buildingCount: 18,
          roadLengthKm: 2.45,
          isFallbackPreset: true,
        },
        titleBackdropReady: true,
      });

      const html = renderToStaticMarkup(React.createElement(LoginPage));

      expect(html).toContain('cinematic-title-screen');
      expect(html).toContain('ARSCITY');
      expect(html).toContain('Lanjutkan');
      expect(html).toContain('Koridor Simpang Layang Nusantara');
      expect(html).toContain('18 Gedung');
      expect(html).toContain('2.45 km');
      expect(html).toContain('tabular-nums');
      expect(html).toContain('Kota Baru');
      expect(html).toContain('Muat Kota');
      expect(html).toContain('Pengaturan');

      // Bottom-right backdrop lighting switches & audio toggle
      expect(html).toContain('title-time-pagi');
      expect(html).toContain('08:30');
      expect(html).toContain('title-time-senja');
      expect(html).toContain('17:15');
      expect(html).toContain('title-time-malam');
      expect(html).toContain('20:00');
      expect(html).toContain('title-audio-toggle');

      // Senja (17:15) is active by default
      expect(TITLE_TIME_PRESETS.map((p) => p.hour)).toEqual([8.5, 17.25, 20.0]);
      expect(html).toMatch(/data-testid="title-time-senja"[^>]*aria-pressed="true"/);

      // Web mode hides Desktop-only Keluar button
      expect(html).not.toContain('title-quit-btn');

      // Eliminated legacy gimmicks
      expect(html).not.toContain('Rancang Kota Impian');
      expect(html).not.toContain('rounded-[36px]');
      expect(html).not.toContain('2px 2px 0px #072D59');
      expect(html).not.toContain('gf-folder');
      expect(/[\u{1F300}-\u{1FAFF}]/u.test(html)).toBe(false);
    });

    it('renders quiet Desktop-only Keluar footer button when window.arscityDesktop is present', () => {
      mockDesktopBridge();
      const html = renderToStaticMarkup(React.createElement(LoginPage));

      expect(html).toContain('title-quit-btn');
      expect(html).toContain('Keluar');
      expect(html).toContain('DESKTOP EDITION');
    });
  });

  describe('2. Zero-Reload Seamless "Lanjutkan" Transition & Attract-Orbit Camera', () => {
    it('CameraController attract-orbit rotates smoothly, respects reduced-motion, and glides into gameplay without camera cut', () => {
      const mockDom = {
        clientWidth: 1920,
        clientHeight: 1080,
        addEventListener: () => {},
        removeEventListener: () => {},
      } as unknown as HTMLElement;
      const cam = new CameraController(mockDom);

      cam.setTitleAttractView(new THREE.Vector3(0, 6, 0), 142, 0.62, (62 * Math.PI) / 180, true);
      expect(cam.isTitleAttractMode).toBe(true);
      const azStart = cam.azimuth;

      // Advance several frames -> camera orbits smoothly
      for (let i = 0; i < 10; i++) cam.update(0.05);
      expect(cam.azimuth).toBeGreaterThan(azStart);

      // Reduced motion halts attract-orbit rotation
      cam.titleAttractReducedMotion = true;
      const azBeforeReduced = cam.azimuth;
      for (let i = 0; i < 10; i++) cam.update(0.05);
      expect(Math.abs(cam.azimuth - azBeforeReduced)).toBeLessThan(0.02);

      // Transition into playable gameplay without abrupt jump (when reduced motion is off)
      cam.titleAttractReducedMotion = false;
      const distBefore = cam.distance;
      cam.transitionFromTitleToGameplay(new THREE.Vector3(0, 4, 0), 158, (48 * Math.PI) / 180);
      expect(cam.isTitleAttractMode).toBe(false);
      // Immediate distance stays near prior distance and glides smoothly over frames
      expect(Math.abs(cam.distance - distBefore)).toBeLessThan(0.01);
      for (let i = 0; i < 30; i++) cam.update(0.016);
      expect(cam.distance).toBeGreaterThan(distBefore);
      expect(cam.distance).toBeLessThanOrEqual(158.1);

      cam.dispose();
    });

    it('continueFromTitleBackdrop enters gameplay with ZERO reload when backdrop already matches target city', async () => {
      const enterSpy = vi.fn();
      const loadMapSpy = vi.fn(async () => true);
      const clearSpy = vi.fn();

      const mockEngine = {
        titleBackdropLoaded: true,
        titleBackdropCityId: 'simpang_layang_preset',
        enterGameplayFromTitleBackdrop: enterSpy,
        loadMap: loadMapSpy,
        clearCurrentWorld: clearSpy,
      } as any;

      useUIStore.setState({ engine: mockEngine, currentScreen: 'auth', isLoggedIn: false });

      const ok = await useUIStore.getState().continueFromTitleBackdrop({
        mapType: 'simpang_layang',
        mapId: 'simpang_layang_preset',
        mapName: 'Koridor Simpang Layang Nusantara',
        timeOfDay: 17.25,
      });

      expect(ok).toBe(true);
      expect(enterSpy).toHaveBeenCalledTimes(1);
      expect(loadMapSpy).toHaveBeenCalledTimes(0);
      expect(clearSpy).toHaveBeenCalledTimes(0);

      const st = useUIStore.getState();
      expect(st.isLoggedIn).toBe(true);
      expect(st.currentScreen).toBe('game');
      expect(st.isMapHubOpen).toBe(false);
      expect(st.activeMapId).toBe('simpang_layang_preset');
      expect(st.timeOfDay).toBe(17.25);
    });

    it('continueFromTitleBackdrop falls back cleanly to loadMap when backdrop is not loaded or city changed', async () => {
      const enterSpy = vi.fn();
      const loadMapSpy = vi.fn(async () => true);

      const mockEngine = {
        titleBackdropLoaded: false,
        titleBackdropCityId: null,
        enterGameplayFromTitleBackdrop: enterSpy,
        loadMap: loadMapSpy,
      } as any;

      useUIStore.setState({ engine: mockEngine, currentScreen: 'auth', isLoggedIn: false });

      const ok = await useUIStore.getState().continueFromTitleBackdrop({
        mapType: 'saved',
        mapId: 'city_custom_99',
        mapName: 'Kota Nusantara Saya',
      });

      expect(ok).toBe(true);
      expect(enterSpy).toHaveBeenCalledTimes(0);
      expect(loadMapSpy).toHaveBeenCalledWith('saved', 'city_custom_99');
      expect(useUIStore.getState().currentScreen).toBe('game');
    });

    it('LightingSystem 17:15 WIB Senja Golden Hour glows 2700K street/window lights while keeping stars hidden', () => {
      const scene = new THREE.Scene();
      const lighting = new LightingSystem(scene);
      lighting.setTime(17.25, 172);
      expect(lighting.currentNightGlowFactor).toBe(0);
      expect(lighting.currentStreetlightGlowFactor).toBeGreaterThan(0.35);

      // Midday stays strictly off
      lighting.setTime(12.0, 172);
      expect(lighting.currentStreetlightGlowFactor).toBe(0);

      // Night 20:00 stays at full glow
      lighting.setTime(20.0, 172);
      expect(lighting.currentNightGlowFactor).toBe(1.0);
      expect(lighting.currentStreetlightGlowFactor).toBe(1.0);
      lighting.dispose();
    });
  });

  describe('3. Minimalist Cinematic Loading Curtain (WorldPreloadOverlay.tsx)', () => {
    it('renders logo, city name, 1 concise status line, single 2px progress hairline, and JetBrains Mono percentage', () => {
      useUIStore.getState().setWorldPreloadState({
        active: true,
        progress: 42,
        stage: 2,
        label: 'Menyiapkan Dunia 3D',
        detail: 'Menyiapkan jaringan jalan & pencahayaan senja...',
        cityName: 'Kota Nusantara Baru',
      });

      const html = renderToStaticMarkup(React.createElement(WorldPreloadOverlay));
      expect(html).toContain('world-preload-overlay');
      expect(html).toContain('ARSCITY');
      expect(html).toContain('Kota Nusantara Baru');
      expect(html).toContain('Menyiapkan jaringan jalan &amp; pencahayaan senja...');
      expect(html).toContain('preload-progress-hairline');
      expect(html).toContain('height:2px');
      expect(html).toContain('42%');
      expect(html).toContain('tabular-nums');
      expect(html).not.toContain('TAHAP');
      expect(html).not.toContain('MENUNGGU');
      expect(html).not.toContain('MEMPROSES');
    });

    it('clamps boundary progress values (< 0 and > 100) and hides completely when inactive', () => {
      useUIStore.getState().setWorldPreloadState({ active: true, progress: 185, cityName: '' });
      const htmlMax = renderToStaticMarkup(React.createElement(WorldPreloadOverlay));
      expect(htmlMax).toContain('100%');

      useUIStore.getState().setWorldPreloadState({ active: true, progress: -25 });
      const htmlMin = renderToStaticMarkup(React.createElement(WorldPreloadOverlay));
      expect(htmlMin).toContain('0%');

      useUIStore.getState().setWorldPreloadState({ active: false });
      const htmlHidden = renderToStaticMarkup(React.createElement(WorldPreloadOverlay));
      expect(htmlHidden).toBe('');
    });
  });

  describe('4. Unified Dark Navy Archviz Glass — WorldHubModal (Drawer & Modal) & NewMapCustomizerModal', () => {
    it('renders WorldHubModal in right-side drawer mode with all 3 presets, Desktop save folder, saved cities & 0 GlassFolders', () => {
      mockDesktopBridge();
      useUIStore.setState({
        savedMapsList: [
          {
            id: 'slot_1',
            name: 'Bandung Utara Tropis',
            buildingCount: 34,
            roadCount: 19,
            updatedAt: Date.now(),
          },
        ],
      });

      const html = renderToStaticMarkup(
        React.createElement(WorldHubModal, { mode: 'drawer', isOpen: true, onClose: () => {} })
      );

      expect(html).toContain('title-load-drawer');
      expect(html).toContain('arscity-drawer-sheet');
      expect(html).toContain('arscity-hud-panel');
      expect(html).toContain('Koridor Simpang Layang Nusantara');
      expect(html).toContain('Koridor Malioboro Yogyakarta');
      expect(html).toContain('Lahan Kosong Standar');
      expect(html).toContain('Bandung Utara Tropis');
      expect(html).toContain('worldhub-open-saves-folder');
      expect(html).toContain('Buka Folder Save');
      expect(html).toContain('Impor .arscity / GeoJSON');
      expect(html).not.toContain('gf-folder');
      expect(html).not.toContain('<canvas');
      expect(/[\u{1F300}-\u{1FAFF}]/u.test(html)).toBe(false);
    });

    it('renders NewMapCustomizerModal in unified Dark Navy Archviz Glass with 400m-2000m sizes, 6 geographies & 0 comic shadows', () => {
      useUIStore.setState({ isNewMapCustomizerOpen: true });
      const html = renderToStaticMarkup(React.createElement(NewMapCustomizerModal));

      expect(html).toContain('new-map-customizer-modal');
      expect(html).toContain('arscity-hud-panel');
      expect(html).toContain('rgba(7, 22, 46, 0.94)');
      expect(html).toContain('400m');
      expect(html).toContain('2000m');
      expect(html).toContain('Danau Kaldera');
      expect(html).toContain('Live Map Preview');
      expect(html).not.toContain('4px 5px 0px #072D59');
      expect(html).not.toContain('3px 4px 0px #072D59');
      expect(/[\u{1F300}-\u{1FAFF}]/u.test(html)).toBe(false);
    });

    it('satisfies WCAG 2.1 AA >= 4.5:1 contrast across all Dark Navy Archviz Glass palette pairs', () => {
      expect(getContrastRatio('#DBF2FC', '#07162E')).toBeGreaterThanOrEqual(12.0);
      expect(getContrastRatio('#EFF8FD', '#07162E')).toBeGreaterThanOrEqual(14.0);
      expect(getContrastRatio('#FC8296', '#07162E')).toBeGreaterThanOrEqual(7.0);
      expect(getContrastRatio('#072D59', '#FD6E8E')).toBeGreaterThanOrEqual(4.5);
      expect(getContrastRatio('#FCA5A5', '#07162E')).toBeGreaterThanOrEqual(8.5);
    });
  });

  describe('5. Electron Quit IPC, Top-Level SettingsModal, DESIGN.md & Zero Emoji Audit', () => {
    it('wires desktop:quit-app across electron/main.cjs, electron/preload.cjs, and DesktopBridge.ts', () => {
      const mainSrc = readSrc('electron/main.cjs');
      const preloadSrc = readSrc('electron/preload.cjs');
      const bridgeSrc = readSrc('src/core/desktop/DesktopBridge.ts');

      expect(mainSrc).toContain("ipcMain.handle('desktop:quit-app'");
      expect(mainSrc).toContain('app.quit()');
      expect(preloadSrc).toContain("quitApp: () => ipcRenderer.invoke('desktop:quit-app')");
      expect(bridgeSrc).toContain('quitApp?: () => Promise<{ ok: boolean }>');
    });

    it('renders SettingsModal at top level in App.tsx and updates DESIGN.md to v13.0', () => {
      const appSrc = readSrc('src/app/App.tsx');
      const designSrc = readSrc('DESIGN.md');

      expect(appSrc).toContain('loadTitleBackdrop');
      expect(appSrc).toContain("if (useUIStore.getState().currentScreen !== 'game'");
      // SettingsModal appears after the game-only block so Title Screen can open it directly
      const gameBlockIdx = appSrc.indexOf("currentScreen === 'game' && !isMapHubOpen");
      const settingsMountIdx = appSrc.indexOf('{showSettings && (');
      expect(gameBlockIdx).toBeGreaterThan(-1);
      expect(settingsMountIdx).toBeGreaterThan(gameBlockIdx);

      expect(designSrc).toContain('v13.0');
      expect(designSrc).toContain('Live 3D Cinematic Title Screen');
      expect(designSrc).toContain('Minimalist Cinematic Loading Curtain');
      expect(designSrc).toContain('desktop:quit-app');
    });

    it('enforces 0 Unicode emojis across all files in src/ and electron/', () => {
      const emojiRegex = /[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/u;
      const walk = (dir: string, out: string[] = []): string[] => {
        if (!fs.existsSync(dir)) return out;
        for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
          const full = path.join(dir, entry.name);
          if (entry.isDirectory()) walk(full, out);
          else if (/\.(ts|tsx|js|jsx|cjs|mjs)$/.test(entry.name)) out.push(full);
        }
        return out;
      };
      const files = [...walk(path.join(ROOT, 'src')), ...walk(path.join(ROOT, 'electron'))];
      const violations: string[] = [];
      for (const f of files) {
        if (emojiRegex.test(fs.readFileSync(f, 'utf8'))) {
          violations.push(path.relative(ROOT, f));
        }
      }
      expect(violations).toEqual([]);
    });
  });

  describe('6. Adversarial Review Regression Fixes (Electron Safety, Audio Sync, Return-to-Title & Persistence)', () => {
    it('syncs Title Screen audio toggle with useUIStore.soundEnabled and proceduralAudio (zero inverted initial state)', () => {
      // Initial state: soundEnabled = true -> button should offer to mute ("Senyapkan suara antarmuka")
      const htmlActive = renderToStaticMarkup(React.createElement(LoginPage));
      expect(htmlActive).toContain('aria-label="Senyapkan suara antarmuka"');
      expect(htmlActive).toContain('title="Suara aktif"');
      expect(proceduralAudio.isMuted()).toBe(false);

      // Toggling store sound mutes proceduralAudio and updates Title Screen button
      useUIStore.getState().toggleSound();
      expect(useUIStore.getState().soundEnabled).toBe(false);
      expect(proceduralAudio.isMuted()).toBe(true);

      const htmlMuted = renderToStaticMarkup(React.createElement(LoginPage));
      expect(htmlMuted).toContain('aria-label="Aktifkan suara antarmuka"');
      expect(htmlMuted).toContain('title="Suara disenyapkan"');

      // Re-enable sound
      useUIStore.getState().toggleSound();
      expect(useUIStore.getState().soundEnabled).toBe(true);
      expect(proceduralAudio.isMuted()).toBe(false);
    });

    it('eliminates unsupported Electron window.prompt and blocking window.confirm from WorldHubModal', () => {
      const hubSrc = readSrc('src/ui/components/WorldHubModal.tsx');
      expect(hubSrc).not.toContain('window.prompt(');
      expect(hubSrc).not.toContain('window.confirm(');
      expect(hubSrc).toContain('worldhub-rename-input-');
      expect(hubSrc).toContain('worldhub-delete-confirm-');
    });

    it('mirrors IndexedDBStorage.saveMapById to Desktop native Documents/Arscity/Saves and prefers newer disk saves on loadMapById', async () => {
      const saveNativeSpy = vi.fn(
        async (_id: string, _name: string, _json: string) => ({ success: true })
      );
      const loadNativeSpy = vi.fn(async () => ({
        success: true,
        data: JSON.stringify({
          version: '2.0.0',
          cityTitle: 'Kota Disk Terbaru',
          timestamp: Date.now() + 5000,
          roads: { nodes: [], edges: [] },
          buildings: [],
          lots: [],
        }),
      }));
      mockDesktopBridge();
      (window as any).arscityDesktop.saveNativeCity = saveNativeSpy;
      (window as any).arscityDesktop.loadNativeCity = loadNativeSpy;

      const sampleData: any = {
        version: '2.0.0',
        cityTitle: 'Kota Uji Desktop',
        timestamp: Date.now(),
        roads: { nodes: [], edges: [] },
        buildings: [],
        lots: [],
      };
      const saveRes = await IndexedDBStorage.saveMapById('slot_native_test', 'Kota Uji Desktop', sampleData);
      expect(saveRes.success).toBe(true);
      expect(saveNativeSpy).toHaveBeenCalledTimes(1);
      expect(saveNativeSpy.mock.calls[0][0]).toBe('slot_native_test');
      expect(saveNativeSpy.mock.calls[0][1]).toBe('Kota Uji Desktop');

      const loaded = await IndexedDBStorage.loadMapById('slot_native_test');
      expect(loaded?.cityTitle).toBe('Kota Disk Terbaru');
      await IndexedDBStorage.deleteMapById('slot_native_test');
    });

    it('auto-forks simpang_layang_preset in saveActiveCity so saving never clobbers the preset ID', async () => {
      const mockEngine: any = {
        activeCityId: 'simpang_layang_preset',
        markUnsavedChanges: vi.fn(),
        terrain: { size: 400, getHeightData: () => null },
        roadManager: { graph: { nodes: new Map(), edges: new Map() } },
        buildingManager: { buildings: new Map() },
        lotManager: { lots: new Map() },
        landscapeManager: { items: new Map() },
        riverManager: { rivers: [] },
        lightingSystem: { currentHour: 17.25, dayOfYear: 172 },
        weatherSystem: { currentWeather: 'clear' },
      };
      useUIStore.setState({
        activeMapId: 'simpang_layang_preset',
        activeCityId: 'simpang_layang_preset',
        activeMapName: 'Koridor Simpang Layang Nusantara',
        hasUnsavedChanges: true,
      });

      const res = await saveActiveCity(mockEngine);
      expect(res.success).toBe(true);
      expect(res.mapId).not.toBe('simpang_layang_preset');
      expect(res.mapId.startsWith('custom_map_')).toBe(true);
      await IndexedDBStorage.deleteMapById(res.mapId);
    });

    it('preserves live city, Malam time-of-day highlight, unsaved changes, and zero-reload when returning to Title Screen from gameplay', async () => {
      expect(resolveClosestTitleTimeId(8.5)).toBe('pagi');
      expect(resolveClosestTitleTimeId(17.25)).toBe('senja');
      expect(resolveClosestTitleTimeId(20.0)).toBe('malam');
      expect(resolveClosestTitleTimeId(1.5)).toBe('malam');

      useUIStore.setState({
        timeOfDay: 20.0,
        hasUnsavedChanges: true,
        titleBackdropReady: true,
        titleBackdropSummary: {
          id: 'malioboro_preset',
          name: 'Koridor Malioboro Yogyakarta',
          mapType: 'malioboro',
          buildingCount: 24,
          roadLengthKm: 1.92,
          isFallbackPreset: false,
        },
      });

      const html = renderToStaticMarkup(React.createElement(LoginPage));
      expect(html).toContain('Koridor Malioboro Yogyakarta');
      expect(html).toContain('24 Gedung');
      expect(html).toContain('1.92 km');
      expect(html).toMatch(/data-testid="title-time-malam"[^>]*aria-pressed="true"/);

      const enterSpy = vi.fn();
      const loadSpy = vi.fn(async () => true);
      useUIStore.setState({
        engine: {
          titleBackdropLoaded: true,
          titleBackdropCityId: 'malioboro_preset',
          enterGameplayFromTitleBackdrop: enterSpy,
          loadMap: loadSpy,
        } as any,
      });

      const ok = await useUIStore.getState().continueFromTitleBackdrop({
        mapType: 'malioboro',
        mapId: 'malioboro_preset',
        mapName: 'Koridor Malioboro Yogyakarta',
        timeOfDay: 20.0,
        preserveUnsavedChanges: true,
      });
      expect(ok).toBe(true);
      expect(enterSpy).toHaveBeenCalledTimes(1);
      expect(loadSpy).toHaveBeenCalledTimes(0);
      expect(useUIStore.getState().hasUnsavedChanges).toBe(true);
      expect(useUIStore.getState().activeMapId).toBe('malioboro_preset');
    });

    it('computes curved and closed-loop road lengths accurately segment-by-segment in computeRoadLengthKmFromSave', () => {
      const closedLoopSave: any = {
        roads: {
          edges: [
            {
              // Square loop returning to origin (p0 === pN -> chord distance would be 0m, real length is 400m = 0.40km)
              controlPoints: [
                [0, 0, 0],
                [100, 0, 0],
                [100, 0, 100],
                [0, 0, 100],
                [0, 0, 0],
              ],
            },
          ],
        },
      };
      expect(computeRoadLengthKmFromSave(closedLoopSave)).toBeCloseTo(0.4, 3);
    });
  });
});
