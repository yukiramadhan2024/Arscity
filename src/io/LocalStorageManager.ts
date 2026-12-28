import { Engine } from '../core/engine/Engine';
import { CitySerializer, CitySaveData } from './CitySerializer';
import { IndexedDBStorage, StorageSlotInfo } from './IndexedDBStorage';
import { useUIStore } from '../ui/state/useUIStore';
import { getDesktopBridge } from '../core/desktop/DesktopBridge';

const EPHEMERAL_MAP_IDS = new Set([
  '',
  'malioboro_preset',
  'empty_map',
  'saved_map',
  'custom_map_active',
  'autosave',
]);

/**
 * Persists the currently active city cleanly into IndexedDB, auto-forking preset or
 * ephemeral IDs so built-in presets are never overwritten and unsaved changes reset cleanly.
 */
export async function saveActiveCity(
  engine: Engine,
  overrideTitle?: string
): Promise<{ success: boolean; mapId: string; title: string; error?: string }> {
  try {
    const uiState = useUIStore.getState();
    const rawId = uiState.activeMapId || uiState.activeCityId || engine.activeCityId || '';
    const mapId = EPHEMERAL_MAP_IDS.has(rawId) ? `custom_map_${Date.now()}` : rawId;
    const title =
      (overrideTitle && overrideTitle.trim()) ||
      uiState.activeMapName ||
      'Kota Tropis Mandiri';

    const data = CitySerializer.serialize(engine, title);
    const res = await IndexedDBStorage.saveMapById(mapId, title, data);
    if (!res.success) {
      return { success: false, mapId, title, error: res.error };
    }

    // Mirror save natively to Documents/Arscity/Saves/*.arscity when running in Desktop App
    const desktop = getDesktopBridge();
    if (desktop) {
      try {
        await desktop.saveNativeCity(mapId, title, JSON.stringify(data));
      } catch (err) {
        console.warn('[LocalStorageManager] Native desktop save mirror warning:', err);
      }
    }

    engine.activeCityId = mapId;
    engine.markUnsavedChanges(false);
    try {
      uiState.setActiveMap(mapId, title);
      uiState.setActiveCityId(mapId);
      uiState.setHasUnsavedChanges(false);
      await uiState.refreshSavedMaps();
    } catch {}

    return { success: true, mapId, title };
  } catch (err: any) {
    return {
      success: false,
      mapId: '',
      title: overrideTitle || 'Kota Saat Ini',
      error: err?.message || 'Gagal menyimpan perubahan kota.',
    };
  }
}

export type SlotMetadata = StorageSlotInfo;

export class LocalStorageManager {
  public static async listSlots(): Promise<SlotMetadata[]> {
    const slots = await IndexedDBStorage.listSlots();
    const desktop = getDesktopBridge();
    if (!desktop) return slots;

    try {
      const nativeSaves = await desktop.listNativeSaves();
      if (!Array.isArray(nativeSaves) || nativeSaves.length === 0) return slots;

      const slotMap = new Map<string, SlotMetadata>();
      for (const s of slots) {
        slotMap.set(s.slotId, { ...s });
      }
      for (const ns of nativeSaves) {
        const existing = slotMap.get(ns.id);
        if (!existing || existing.isEmpty || ns.updatedAt > existing.timestamp) {
          slotMap.set(ns.id, {
            slotId: ns.id,
            name: ns.name || ns.id,
            timestamp: ns.updatedAt,
            buildingCount: ns.buildingCount,
            roadCount: ns.roadCount,
            lotCount: ns.lotCount,
            isEmpty: false,
            version: '2.0.0',
          });
        }
      }
      // Preserve canonical fixed slot order first (autosave, slot_1..slot_3), followed by extra native .arscity files
      const fixedOrder = ['autosave', 'slot_1', 'slot_2', 'slot_3'];
      const ordered: SlotMetadata[] = [];
      for (const id of fixedOrder) {
        const entry = slotMap.get(id);
        if (entry) {
          ordered.push(entry);
          slotMap.delete(id);
        }
      }
      const extras = Array.from(slotMap.values()).sort((a, b) => b.timestamp - a.timestamp);
      return [...ordered, ...extras];
    } catch {
      return slots;
    }
  }

  public static async getSlotMetadata(slotId: string): Promise<SlotMetadata> {
    const slots = await this.listSlots();
    return (
      slots.find((s) => s.slotId === slotId) || {
        slotId,
        name: slotId === 'autosave' ? 'Simpan Otomatis' : `Slot Penyimpanan #${slotId.split('_')[1]}`,
        timestamp: 0,
        buildingCount: 0,
        roadCount: 0,
        lotCount: 0,
        isEmpty: true,
        version: '2.0.0',
      }
    );
  }

  public static async saveToSlot(
    slotId: string,
    engine: Engine,
    title?: string
  ): Promise<{ success: boolean; error?: string }> {
    try {
      const name = title || (slotId === 'autosave' ? 'Simpan Otomatis' : `Kota #${slotId.split('_')[1]}`);
      const data = CitySerializer.serialize(engine, name);
      const res = await IndexedDBStorage.saveSlot(slotId, data);
      if (res.success) {
        const desktop = getDesktopBridge();
        if (desktop) {
          try {
            await desktop.saveNativeCity(slotId, name, JSON.stringify(data));
          } catch {}
        }
        if (slotId !== 'autosave') {
          IndexedDBStorage.addKnownMapId(slotId);
        }
        engine.activeCityId = slotId;
        engine.markUnsavedChanges(false);
        try {
          const uiState = useUIStore.getState();
          uiState.setActiveMap(slotId, name);
          uiState.setActiveCityId(slotId);
          uiState.setHasUnsavedChanges(false);
          await uiState.refreshSavedMaps();
        } catch {}
      }
      return res;
    } catch (err: any) {
      console.error('Gagal menyimpan kota:', err);
      return { success: false, error: err?.message || 'Gagal menyimpan kota.' };
    }
  }

  public static async loadFromSlot(
    slotId: string,
    engine: Engine
  ): Promise<{ success: boolean; error?: string }> {
    try {
      let data = await IndexedDBStorage.loadSlot(slotId);
      if (!data) {
        const desktop = getDesktopBridge();
        if (desktop) {
          try {
            const nativeRes = await desktop.loadNativeCity(slotId);
            if (nativeRes.success && nativeRes.data) {
              data = JSON.parse(nativeRes.data) as CitySaveData;
            }
          } catch {}
        }
      }
      if (!data) {
        return { success: false, error: `Slot "${slotId}" kosong atau tidak ditemukan.` };
      }
      if (!data.terrain) {
        engine.riverManager?.clearAll();
        engine.terrain?.resetFlat();
      }
      const res = CitySerializer.deserialize(engine, data);
      if (res.success) {
        engine.activeCityId = slotId;
        engine.markUnsavedChanges(false);
        try {
          const uiState = useUIStore.getState();
          uiState.setActiveMap(slotId, data.cityTitle || slotId);
          uiState.setActiveCityId(slotId);
          uiState.setHasUnsavedChanges(false);
        } catch {}
      }
      return res;
    } catch (err: any) {
      console.error('Gagal memuat kota:', err);
      return { success: false, error: err?.message || 'Gagal memuat kota.' };
    }
  }

  public static async deleteSlot(slotId: string): Promise<void> {
    await IndexedDBStorage.deleteSlot(slotId);
    const desktop = getDesktopBridge();
    if (desktop) {
      try {
        await desktop.deleteNativeCity(slotId);
      } catch {}
    }
  }
}
