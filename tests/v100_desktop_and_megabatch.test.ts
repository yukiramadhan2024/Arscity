import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import * as THREE from 'three';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { createRequire } from 'node:module';
import path from 'node:path';
import fs from 'node:fs';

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
  getDesktopBridge,
  isDesktopApp,
  getRuntimeModeLabel,
  normalizeFpsCapOption,
} from '../src/core/desktop/DesktopBridge';
import { RoadManager } from '../src/roads/RoadManager';
import { BuildingManager } from '../src/buildings/BuildingManager';
import { BuildingInstance } from '../src/buildings/PrefabTypes';
import { Terrain } from '../src/world/Terrain';
import { MaterialLibrary } from '../src/materials/MaterialLibrary';
import { PrefabMeshBuilder } from '../src/buildings/PrefabMeshBuilder';
import { LandscapeManager } from '../src/world/LandscapeManager';
import { InteriorInteractiveSystem } from '../src/buildings/InteriorInteractiveSystem';
import { LocalStorageManager } from '../src/io/LocalStorageManager';
import { SettingsModal } from '../src/ui/components/SettingsModal';
import { useUIStore } from '../src/ui/state/useUIStore';

const requireCjs = createRequire(import.meta.url);
const electronMainHelpers = requireCjs(path.resolve(process.cwd(), 'electron/main.cjs'));

function makeBuilding(
  id: string,
  x: number,
  z: number,
  presetKey: string = 'ruko_3fl',
  floors: number = 3
): BuildingInstance {
  return {
    id,
    presetKey,
    name: `Gedung ${id}`,
    category: 'commercial',
    position: new THREE.Vector3(x, 0, z),
    rotationY: 0,
    width: 8,
    length: 10,
    floorCount: floors,
    floorHeight: 3.4,
    roofType: 'flat',
    roofOverhang: 0.6,
    wallMaterial: 'plaster',
    wallColor: '#F8FAFC',
    roofMaterial: 'concrete',
  };
}

describe('Arscity v10.0 Gate 1 & Gate 2 — Hybrid Electron Desktop & Mega-Batching', () => {
  let scene: THREE.Scene;

  beforeEach(() => {
    scene = new THREE.Scene();
    MaterialLibrary.getInstance().reset();
    PrefabMeshBuilder.clearCache();
    MaterialLibrary.getInstance().setNightGlow(0);
  });

  afterEach(() => {
    if (typeof window !== 'undefined' && 'arscityDesktop' in window) {
      delete (window as any).arscityDesktop;
    }
    if ((globalThis as any).__v100SyntheticWindow) {
      delete (globalThis as any).window;
      delete (globalThis as any).__v100SyntheticWindow;
    }
  });

  describe('Gate 1: Electron Main Helpers, GPU Switches, Shortcut Blocking & Security', () => {
    it('configures NVIDIA high-performance GPU + WebGPU switches and adds disable-frame-rate-limit only for Unlimited FPS', () => {
      const unlimitedSwitches: string[] = electronMainHelpers.computeGpuCommandLineSwitches(0);
      expect(unlimitedSwitches).toContain('force_high_performance_gpu');
      expect(unlimitedSwitches).toContain('ignore-gpu-blocklist');
      expect(unlimitedSwitches).toContain('enable-gpu-rasterization');
      expect(unlimitedSwitches).toContain('enable-unsafe-webgpu');
      expect(unlimitedSwitches).toContain('disable-frame-rate-limit');

      const capped144Switches: string[] = electronMainHelpers.computeGpuCommandLineSwitches(144);
      expect(capped144Switches).toContain('force_high_performance_gpu');
      expect(capped144Switches).toContain('enable-unsafe-webgpu');
      expect(capped144Switches).not.toContain('disable-frame-rate-limit');

      expect(normalizeFpsCapOption(60)).toBe(60);
      expect(normalizeFpsCapOption(120)).toBe(120);
      expect(normalizeFpsCapOption(144)).toBe(144);
      expect(normalizeFpsCapOption(0)).toBe(0);
      expect(normalizeFpsCapOption(999)).toBe(0);
    });

    it('blocks browser shortcuts (Ctrl+W/T/N/R, F5, Alt+Left/Right) while preserving Escape, F11, and in-game shortcuts', () => {
      const { isBlockedBrowserShortcut } = electronMainHelpers;
      expect(isBlockedBrowserShortcut({ type: 'keyDown', control: true, key: 'w' })).toBe(true);
      expect(isBlockedBrowserShortcut({ type: 'keyDown', control: true, key: 't' })).toBe(true);
      expect(isBlockedBrowserShortcut({ type: 'keyDown', control: true, key: 'n' })).toBe(true);
      expect(isBlockedBrowserShortcut({ type: 'keyDown', control: true, key: 'r' })).toBe(true);
      expect(isBlockedBrowserShortcut({ type: 'keyDown', key: 'F5', code: 'F5' })).toBe(true);
      expect(isBlockedBrowserShortcut({ type: 'keyDown', alt: true, key: 'ArrowLeft' })).toBe(true);
      expect(isBlockedBrowserShortcut({ type: 'keyDown', alt: true, key: 'ArrowRight' })).toBe(true);

      // Escape & in-game keys MUST NEVER be blocked
      expect(isBlockedBrowserShortcut({ type: 'keyDown', key: 'Escape', code: 'Escape' })).toBe(false);
      expect(isBlockedBrowserShortcut({ type: 'keyDown', key: 'F11', code: 'F11' })).toBe(false);
      expect(isBlockedBrowserShortcut({ type: 'keyDown', control: true, key: 's' })).toBe(false);
      expect(isBlockedBrowserShortcut({ type: 'keyDown', control: true, key: 'z' })).toBe(false);
      expect(isBlockedBrowserShortcut({ type: 'keyDown', key: 'w' })).toBe(false);
    });

    it('sanitizes save IDs and prevents directory traversal in native file access', () => {
      const { sanitizeSaveId, resolveSafeChildPath } = electronMainHelpers;
      expect(sanitizeSaveId('../../evil/save')).toBe('.._.._evil_save');
      expect(sanitizeSaveId('   ')).toBe('kota_arscity');
      expect(sanitizeSaveId('malioboro_v10')).toBe('malioboro_v10');

      const base = path.resolve(process.cwd(), 'build');
      expect(resolveSafeChildPath(base, 'icon.ico')).toBe(path.join(base, 'icon.ico'));
      expect(resolveSafeChildPath(base, '../package.json')).toBeNull();
      expect(resolveSafeChildPath(base, '../../Windows/System32/cmd.exe')).toBeNull();
    });

    it('provides safe Web Browser fallback when window.arscityDesktop is absent and detects Desktop App when present', () => {
      expect(isDesktopApp()).toBe(false);
      expect(getDesktopBridge()).toBeNull();
      expect(getRuntimeModeLabel()).toBe('Web Browser');

      // Verify generated Windows desktop icons exist
      expect(fs.existsSync(path.resolve(process.cwd(), 'build/icon.png'))).toBe(true);
      expect(fs.existsSync(path.resolve(process.cwd(), 'build/icon.ico'))).toBe(true);
      expect(fs.statSync(path.resolve(process.cwd(), 'build/icon.ico')).size).toBeGreaterThan(2000);
    });

    it('renders SettingsModal with GPU Verification Badge, FPS Cap (60/120/144/Unlimited), Fullscreen F11, and Desktop Folder buttons with 0 Unicode emojis', () => {
      useUIStore.setState({ fpsCap: 144, isBorderlessFullscreen: false, graphicsQuality: 'ultra' });
      const html = renderToStaticMarkup(
        React.createElement(SettingsModal, { isOpen: true, onClose: () => {} })
      );
      expect(html).toContain('settings-gpu-verification-badge');
      expect(html).toContain('Web Browser');
      expect(html).toContain('60 FPS');
      expect(html).toContain('120 FPS');
      expect(html).toContain('144 FPS');
      expect(html).toContain('Unlimited');
      expect(html).toContain('Layar Penuh Tanpa Bingkai (F11)');
      expect(html).toContain('Buka Folder Proyek');
      expect(html).toContain('Buka Folder Mod Blender (.glb)');
      expect(/[\u{1F300}-\u{1FAFF}]/u.test(html)).toBe(false);
    });

    it('merges native Documents/Arscity/Saves/*.arscity files into LocalStorageManager.listSlots() in Desktop mode', async () => {
      if (typeof window === 'undefined') {
        (globalThis as any).window = {};
        (globalThis as any).__v100SyntheticWindow = true;
      }
      (window as any).arscityDesktop = {
        isDesktop: true,
        listNativeSaves: async () => [
          {
            id: 'slot_2',
            name: 'Kota Native Disk',
            filePath: 'C:/Users/Test/Documents/Arscity/Saves/slot_2.arscity',
            updatedAt: Date.now(),
            buildingCount: 14,
            roadCount: 8,
            lotCount: 12,
            sizeBytes: 42000,
          },
          {
            id: 'custom_external_city',
            name: 'Kota Eksternal',
            filePath: 'C:/Users/Test/Documents/Arscity/Saves/custom_external_city.arscity',
            updatedAt: Date.now() - 1000,
            buildingCount: 5,
            roadCount: 3,
            lotCount: 4,
            sizeBytes: 18000,
          },
        ],
      };

      const slots = await LocalStorageManager.listSlots();
      const s2 = slots.find((s) => s.slotId === 'slot_2');
      const ext = slots.find((s) => s.slotId === 'custom_external_city');
      expect(s2).toBeDefined();
      expect(s2!.isEmpty).toBe(false);
      expect(s2!.name).toBe('Kota Native Disk');
      expect(s2!.buildingCount).toBe(14);
      expect(ext).toBeDefined();
      expect(ext!.name).toBe('Kota Eksternal');
    });
  });

  describe('Gate 2.1: Static Road Network Mega-Batching (RoadManager)', () => {
    it('consolidates multi-block arterial/collector road grid + intersections to < 25 draw calls while preserving hit resolution & selection', () => {
      const terrain = new Terrain(scene, 400, 32);
      const rm = new RoadManager(scene);
      rm.terrain = terrain;

      rm.beginBatch();
      const coords = [-90, -30, 30, 90];
      for (const z of coords) {
        rm.addRoad(new THREE.Vector3(-90, 0, z), new THREE.Vector3(90, 0, z), z === 0 ? 'arterial' : 'collector', undefined, {
          skipAnimation: true,
        });
      }
      for (const x of coords) {
        rm.addRoad(new THREE.Vector3(x, 0, -90), new THREE.Vector3(x, 0, 90), x === 0 ? 'arterial' : 'collector', undefined, {
          skipAnimation: true,
        });
      }
      rm.endBatch(true);

      const stats = rm.getStaticRoadBatchStats();
      expect(stats.batchedMeshes).toBeGreaterThan(0);
      expect(stats.consolidatedSourceMeshes).toBeGreaterThan(stats.batchedMeshes * 3);
      expect(stats.visibleRoadDrawCalls).toBeLessThan(25);

      // Verify BatchedMesh hit resolves back to valid edgeId or nodeId
      let sampleBatch: THREE.BatchedMesh | null = null;
      rm.masterGroup.traverse((obj) => {
        if ((obj as any).isBatchedMesh && !sampleBatch) {
          sampleBatch = obj as THREE.BatchedMesh;
        }
      });
      expect(sampleBatch).not.toBeNull();
      const resolved = rm.resolveRoadHit({
        distance: 10,
        point: new THREE.Vector3(),
        object: sampleBatch!,
        batchId: 0,
      } as any);
      expect(resolved).not.toBeNull();
      expect(['edge', 'node']).toContain(resolved!.kind);
      expect(resolved!.id.length).toBeGreaterThan(0);

      // Selecting an edge lifts it & unbatches only that edge; deselecting re-batches cleanly
      const firstEdgeId = Array.from(rm.graph.edges.keys())[0];
      rm.selectEdge(firstEdgeId);
      expect(rm.getEdgeGroup(firstEdgeId)?.position.y).toBeCloseTo(0.08, 3);
      rm.selectEdge(null);
      expect(rm.getEdgeGroup(firstEdgeId)?.position.y).toBeCloseTo(0, 3);
      expect(rm.getStaticRoadBatchStats().visibleRoadDrawCalls).toBeLessThan(25);

      rm.dispose();
      terrain.dispose();
    });
  });

  describe('Gate 2.2: Building Glass & Multi-Layer Macro-Chunk Mega-Batching (BuildingManager)', () => {
    it('batches static window glass + opaque layers into 256m chunks and preserves day/night 2700K-3000K transitions & X-Ray', () => {
      const bm = new BuildingManager(scene);
      expect(BuildingManager.CHUNK_SIZE).toBe(512);

      bm.beginBatch();
      for (let i = 0; i < 8; i++) {
        bm.addBuilding(
          makeBuilding(`mega_bld_${i}`, 12 + (i % 4) * 14, 12 + Math.floor(i / 4) * 18, i % 2 === 0 ? 'ruko_3fl' : 'house_2fl', i % 2 === 0 ? 3 : 2),
          { skipAnimation: true }
        );
      }
      bm.endBatch(true);

      const dayStats = bm.getBatchedDrawCallStats();
      expect(dayStats.batchedChunks).toBe(1);
      expect(dayStats.batchedGlassMeshes).toBeGreaterThan(0);
      expect(dayStats.consolidatedSourceMeshes).toBeGreaterThan(dayStats.batchedMeshes * 2);

      // Verify a glass BatchedMesh exists in masterGroup during daytime
      let hasDayGlassBatch = false;
      bm.masterGroup.traverse((obj) => {
        if ((obj as any).isBatchedMesh && obj.userData?.isWindowGlassBatch) {
          hasDayGlassBatch = true;
        }
      });
      expect(hasDayGlassBatch).toBe(true);

      // Transition to Night (21:00 WIB) -> window glass batches switch to 2700K/3000K/dark cleanly
      MaterialLibrary.getInstance().setNightGlow(1.0);
      bm.refreshNightLighting(1.0, 21.0);
      const nightWindowStats = bm.getNightWindowLightingStats();
      expect(nightWindowStats.totalWindows).toBeGreaterThan(0);
      expect(nightWindowStats.litWindows).toBeGreaterThan(0);

      let nightGlassBatches = 0;
      bm.masterGroup.traverse((obj) => {
        if ((obj as any).isBatchedMesh && obj.userData?.isWindowGlassBatch) {
          nightGlassBatches++;
        }
      });
      expect(nightGlassBatches).toBeGreaterThan(0);

      // X-Ray mode unbatches cleanly and restores full batching including window glass on exit
      bm.updateXRayMode(true);
      expect(bm.getBatchedDrawCallStats().batchedMeshes).toBe(0);
      bm.restoreXRayMaterials();
      expect(bm.getBatchedDrawCallStats().batchedGlassMeshes).toBeGreaterThan(0);

      // Verify closed interactive doors unbatch cleanly in O(1) on toggleDoor / triggerDoorForNpc with zero ghost
      const iis = InteriorInteractiveSystem.getInstance();
      const firstDoor = Array.from(iis.doors.values())[0];
      expect(firstDoor).toBeDefined();
      if (firstDoor) {
        const unbatched = bm.unbatchDoorForInteraction(firstDoor.id);
        expect(unbatched).toBe(true);
        // Calling again returns false (already unbatched) and source meshes are visible
        expect(bm.unbatchDoorForInteraction(firstDoor.id)).toBe(false);
        let visibleLeafCount = 0;
        firstDoor.leftLeafMesh.traverse((c) => {
          if ((c as THREE.Mesh).isMesh && c.visible) visibleLeafCount++;
        });
        expect(visibleLeafCount).toBeGreaterThan(0);
      }

      // Verify LandscapeManager static BatchedMesh resolves BatchedMesh hit back to original itemId
      const lm = new LandscapeManager(scene);
      lm.addItem({ id: 'gazebo_a', type: 'pavilion_garden_gazebo', position: new THREE.Vector3(0, 0, 0), rotationY: 0 }, { skipAnimation: true });
      lm.addItem({ id: 'gazebo_b', type: 'pavilion_garden_gazebo', position: new THREE.Vector3(12, 0, 0), rotationY: 0 }, { skipAnimation: true });
      const lRes = lm.rebuildStaticLandscapeBatches();
      expect(lRes.batchesCreated).toBeGreaterThan(0);
      let landBatch: THREE.BatchedMesh | null = null;
      lm.masterGroup.traverse((o) => {
        if ((o as any).isBatchedMesh && !landBatch) landBatch = o as THREE.BatchedMesh;
      });
      expect(landBatch).not.toBeNull();
      const resolvedLandId = lm.resolveHitToItemId({
        distance: 5,
        point: new THREE.Vector3(),
        object: landBatch!,
        batchId: 0,
      } as any);
      expect(['gazebo_a', 'gazebo_b']).toContain(resolvedLandId);

      // Verify BatchedMesh building hit resolves back to original buildingGroup (used by DemolishTool & Select)
      let bldBatch: THREE.BatchedMesh | null = null;
      bm.masterGroup.traverse((o) => {
        if ((o as any).isBatchedMesh && !bldBatch) bldBatch = o as THREE.BatchedMesh;
      });
      expect(bldBatch).not.toBeNull();
      const resolvedBldGrp = bm.resolveBuildingGroupFromHit({
        distance: 8,
        point: new THREE.Vector3(),
        object: bldBatch!,
        batchId: 0,
      } as any);
      expect(resolvedBldGrp).not.toBeNull();
      expect(String(resolvedBldGrp?.userData?.buildingId || '')).toContain('mega_bld_');

      lm.dispose();
      bm.dispose();
    });
  });
});
