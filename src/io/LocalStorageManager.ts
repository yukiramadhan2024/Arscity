import { Engine } from '../core/engine/Engine';
import { CitySerializer, CitySaveData } from './CitySerializer';
import { IndexedDBStorage, StorageSlotInfo } from './IndexedDBStorage';
import { useUIStore } from '../ui/state/useUIStore';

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
    return await IndexedDBStorage.listSlots();
  }

  public static async getSlotMetadata(slotId: string): Promise<SlotMetadata> {
    const slots = await IndexedDBStorage.listSlots();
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
      const data = await IndexedDBStorage.loadSlot(slotId);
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
  }
}
