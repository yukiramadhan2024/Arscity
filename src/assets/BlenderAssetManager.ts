import * as THREE from 'three';
import { GLTFLoader, type GLTF } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { DRACOLoader } from 'three/examples/jsm/loaders/DRACOLoader.js';
import { clone as cloneSkeleton } from 'three/examples/jsm/utils/SkeletonUtils.js';
import { applyWindShader } from '../materials/WindShader';
import { getDesktopBridge, type DesktopModsChangedPayload } from '../core/desktop/DesktopBridge';

export type BlenderAssetCategory =
  | 'vehicles'
  | 'npcs'
  | 'trees'
  | 'props'
  | 'furniture'
  | 'buildings';

export type BlenderYawDeg = 0 | 90 | 180 | 270;

export interface BlenderSlotCalibration {
  yawDeg: BlenderYawDeg;
  scaleMultiplier: number;
  autoFit: boolean;
}

export interface BlenderSlotMetadata {
  fileName: string;
  sizeBytes: number;
  triangleCount: number;
  materialCount: number;
  animationClips: string[];
  dimensions: { width: number; height: number; length: number };
  source: 'indexeddb' | 'manifest';
}

export interface BlenderAssetManifestEntry {
  path: string | null;
  defaultDisabled?: boolean;
  label?: string;
  targetLengthM?: number;
  targetHeightM?: number;
  isFoliage?: boolean;
  rigged?: boolean;
  bodyTintProfile?: 'neutral' | 'mint_green';
  calibration?: Partial<BlenderSlotCalibration>;
}

export interface BlenderAssetManifest {
  version: string;
  description?: string;
  dracoDecoderPath?: string;
  categories: Partial<Record<BlenderAssetCategory, Record<string, BlenderAssetManifestEntry>>>;
}

export interface BlenderSlotView {
  category: BlenderAssetCategory;
  key: string;
  label: string;
  targetLengthM?: number;
  targetHeightM?: number;
  isFoliage: boolean;
  rigged: boolean;
  hasCustomOverride: boolean;
  calibration: BlenderSlotCalibration;
  metadata: BlenderSlotMetadata | null;
}

export interface NormalizedAssetOptions {
  isFoliage?: boolean;
  isVehicle?: boolean;
  maxAnisotropy?: number;
  targetGroundY?: number;
}

export interface InstancedSubMeshPart {
  name: string;
  geometry: THREE.BufferGeometry;
  material: THREE.Material;
}

export interface CalibratedInstancedSubMeshPart extends InstancedSubMeshPart {
  isEmissiveLight: boolean;
  isFoliage: boolean;
}

export interface BlenderAssetStatusSummary {
  manifestLoaded: boolean;
  totalSlots: number;
  customLoadedCount: number;
  fallbackCount: number;
  categories: Record<BlenderAssetCategory, { total: number; loaded: number }>;
}

interface StoredGlbRecord {
  cacheKey: string;
  category: BlenderAssetCategory;
  key: string;
  fileName: string;
  buffer: ArrayBuffer;
  sizeBytes: number;
  calibration: BlenderSlotCalibration;
  updatedAt: number;
}

export const ALL_BLENDER_CATEGORIES: readonly BlenderAssetCategory[] = [
  'vehicles',
  'npcs',
  'trees',
  'props',
  'furniture',
  'buildings',
];

const DEFAULT_CALIBRATION: BlenderSlotCalibration = {
  yawDeg: 0,
  scaleMultiplier: 1.0,
  autoFit: true,
};

const DEFAULT_MANIFEST_SLOTS: Record<BlenderAssetCategory, Record<string, BlenderAssetManifestEntry>> = {
  vehicles: {
    hatchback: { path: null, label: 'City Car / Hatchback', targetLengthM: 3.65, isFoliage: false },
    mpv: { path: null, label: 'MPV Keluarga', targetLengthM: 4.48, isFoliage: false },
    sedan: { path: null, label: 'Sedan Modern', targetLengthM: 4.66, isFoliage: false },
    shuttle: { path: null, label: 'Bus Kota Mini', targetLengthM: 6.35, isFoliage: false },
    compact_scooter: { path: null, label: 'Skuter Matic', targetLengthM: 1.85, isFoliage: false },
    maxi_scooter: { path: null, label: 'Skuter Maxi', targetLengthM: 1.98, isFoliage: false },
  },
  npcs: {
    pedestrian_casual: { path: null, label: 'Pejalan Kaki Kasual', targetHeightM: 1.70, isFoliage: false, rigged: true },
    pedestrian_office: { path: null, label: 'Pejalan Kaki Kantor', targetHeightM: 1.72, isFoliage: false, rigged: true },
  },
  trees: {
    tree_rain: { path: null, label: 'Pohon Hujan / Trembesi', targetHeightM: 9.5, isFoliage: true },
    tree_tabebuya_pink: { path: null, label: 'Pohon Tabebuya Pink', targetHeightM: 7.2, isFoliage: true },
    tree_coconut_palm: { path: null, label: 'Pohon Kelapa Pantai', targetHeightM: 10.5, isFoliage: true },
    tree_highland_pine: { path: null, label: 'Pohon Pinus Pegunungan', targetHeightM: 8.5, isFoliage: true },
  },
  props: {
    street_lamp: { path: null, label: 'Tiang Lampu Jalan', targetHeightM: 5.4, isFoliage: false },
    bench: { path: null, label: 'Bangku Trotoar', targetLengthM: 1.6, isFoliage: false },
    trash_bin: { path: null, label: 'Tempat Sampah Kota', targetHeightM: 0.95, isFoliage: false },
    tugu_nusantara: { path: null, label: 'Tugu Monumental Nusantara', targetHeightM: 12.5, isFoliage: false },
    gapura_nusantara: { path: null, label: 'Gapura Nusantara / Malioboro', targetHeightM: 7.83, isFoliage: false },
    kios_angkringan: { path: null, label: 'Kios Kopi & Gerobak Angkringan', targetLengthM: 4.18, isFoliage: false },
    ornate_street_lamp: { path: null, label: 'Lampu Jalan Ornamen Klasik Malioboro', targetHeightM: 5.43, isFoliage: false },
  },
  furniture: {
    sofa_l: { path: null, label: 'Sofa Sudut L', targetLengthM: 2.4, isFoliage: false },
    sofa_3seater: { path: null, label: 'Sofa 3 Dudukan', targetLengthM: 2.1, isFoliage: false },
    bed_king: { path: null, label: 'Tempat Tidur King', targetLengthM: 2.1, isFoliage: false },
    dining_set: { path: null, label: 'Set Meja Makan', targetLengthM: 1.6, isFoliage: false },
    desk_office: { path: null, label: 'Meja Kerja Kantor', targetLengthM: 1.5, isFoliage: false },
    bar_counter: { path: null, label: 'Meja Bar / Kasir', targetLengthM: 2.4, isFoliage: false },
    plant_monstera: { path: null, label: 'Pot Tanaman Monstera', targetHeightM: 1.1, isFoliage: true },
  },
  buildings: {
    house_36: { path: null, label: 'Rumah Tipe 36', targetLengthM: 8.0, isFoliage: false },
    house_54: { path: null, label: 'Rumah Tipe 54', targetLengthM: 10.0, isFoliage: false },
    house_2fl: { path: null, label: 'Rumah 2 Lantai', targetLengthM: 11.0, isFoliage: false },
    ruko_3fl: { path: null, label: 'Ruko 3 Lantai', targetLengthM: 14.0, isFoliage: false },
    cafe_joglo_kopi: { path: null, label: 'Kafe Joglo Kopi', targetLengthM: 12.0, isFoliage: false },
    office_tower: { path: null, label: 'Menara Perkantoran', targetHeightM: 24.0, isFoliage: false },
  },
};

const GLOSSY_MATERIAL_RE = /glass|kaca|window|chrome|krom|mirror|paint|carpaint|body_paint|metal|velg|rim/i;
const FOLIAGE_NAME_RE = /leaf|leaves|daun|foliage|canopy|frond|palm|pine|needle|branch/i;
const EMISSIVE_LIGHT_RE = /headlight|taillight|brake|lamp|light|emissive|led|beacon/i;

function normalizeYawDeg(val: number | undefined): BlenderYawDeg {
  if (val === 90 || val === 180 || val === 270) return val;
  return 0;
}

function measureSceneStats(
  root: THREE.Object3D,
  animations: THREE.AnimationClip[],
  fileName: string,
  sizeBytes: number,
  source: 'indexeddb' | 'manifest'
): BlenderSlotMetadata {
  let triangleCount = 0;
  const matSet = new Set<THREE.Material>();
  root.traverse((obj) => {
    const mesh = obj as THREE.Mesh;
    if (!mesh.isMesh || !mesh.geometry) return;
    const geo = mesh.geometry;
    if (geo.index) {
      triangleCount += Math.floor(geo.index.count / 3);
    } else if (geo.attributes.position) {
      triangleCount += Math.floor(geo.attributes.position.count / 3);
    }
    if (Array.isArray(mesh.material)) {
      mesh.material.forEach((m) => matSet.add(m));
    } else if (mesh.material) {
      matSet.add(mesh.material);
    }
  });

  root.updateMatrixWorld(true);
  const box = new THREE.Box3().setFromObject(root);
  const size = new THREE.Vector3();
  if (!box.isEmpty()) {
    box.getSize(size);
  }

  return {
    fileName,
    sizeBytes,
    triangleCount,
    materialCount: matSet.size,
    animationClips: animations.map((c) => c.name || 'Clip'),
    dimensions: {
      width: Number(size.x.toFixed(2)),
      height: Number(size.y.toFixed(2)),
      length: Number(size.z.toFixed(2)),
    },
    source,
  };
}

/**
 * BlenderAssetManager (Arscity v6.4 — Full Drop-In Blender .GLB + Draco Live Pipeline)
 *
 * Singleton manager providing:
 * - Permanent local IndexedDB persistence (`ArscityAssetOverridesDB`) for drag-and-drop `.glb` overrides
 * - Per-slot calibration (`yawDeg: 0|90|180|270`, `scaleMultiplier`, `autoFit`)
 * - 100% original Blender PBR material preservation + multi-InstancedMesh extraction
 * - Emissive light tagging for vehicle night/rain illumination & GPU wind shader injection for foliage
 * - Clean silent fallback (`0 console.error`) to built-in procedural assets when absent
 */
export class BlenderAssetManager {
  private static readonly IDB_NAME = 'ArscityAssetOverridesDB';
  private static readonly IDB_VERSION = 1;
  private static readonly IDB_STORE = 'glb_overrides';

  private static instance: BlenderAssetManager | null = null;

  private manifest: BlenderAssetManifest = {
    version: '1.1.0',
    dracoDecoderPath: '/draco/',
    categories: JSON.parse(JSON.stringify(DEFAULT_MANIFEST_SLOTS)),
  };
  private manifestLoaded: boolean = false;
  private gltfLoader: GLTFLoader | null = null;
  private dracoLoader: DRACOLoader | null = null;
  private loadedCache: Map<string, GLTF> = new Map();
  private metadataCache: Map<string, BlenderSlotMetadata> = new Map();
  private calibrationCache: Map<string, BlenderSlotCalibration> = new Map();
  private missedKeys: Set<string> = new Set();
  private reloadListeners: Set<() => void> = new Set();
  private rendererMaxAnisotropy: number = 16;
  private desktopHotReloadActive: boolean = false;
  private lastHotReloadAt: number = 0;

  // In-memory IndexedDB fallback for headless Node/Vitest environments
  private memoryStore: Map<string, StoredGlbRecord> = new Map();
  private dbPromise: Promise<IDBDatabase | null> | null = null;

  public static getInstance(): BlenderAssetManager {
    if (!this.instance) {
      this.instance = new BlenderAssetManager();
    }
    return this.instance;
  }

  public setRendererMaxAnisotropy(anisotropy: number): void {
    if (Number.isFinite(anisotropy) && anisotropy >= 1) {
      this.rendererMaxAnisotropy = Math.min(16, anisotropy);
    }
  }

  private getOrCreateLoader(): GLTFLoader {
    if (!this.gltfLoader) {
      const draco = new DRACOLoader();
      draco.setDecoderPath(this.manifest.dracoDecoderPath || '/draco/');
      const loader = new GLTFLoader();
      loader.setDRACOLoader(draco);
      this.dracoLoader = draco;
      this.gltfLoader = loader;
    }
    return this.gltfLoader;
  }

  private slotCacheKey(category: BlenderAssetCategory, key: string): string {
    return `${category}/${key}`;
  }

  private openDatabase(): Promise<IDBDatabase | null> {
    if (this.dbPromise) return this.dbPromise;
    if (typeof indexedDB === 'undefined') {
      this.dbPromise = Promise.resolve(null);
      return this.dbPromise;
    }
    this.dbPromise = new Promise((resolve) => {
      try {
        const req = indexedDB.open(
          BlenderAssetManager.IDB_NAME,
          BlenderAssetManager.IDB_VERSION
        );
        req.onupgradeneeded = () => {
          const db = req.result;
          if (!db.objectStoreNames.contains(BlenderAssetManager.IDB_STORE)) {
            db.createObjectStore(BlenderAssetManager.IDB_STORE, { keyPath: 'cacheKey' });
          }
        };
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => resolve(null);
      } catch {
        resolve(null);
      }
    });
    return this.dbPromise;
  }

  private async putStoredRecord(record: StoredGlbRecord): Promise<void> {
    this.memoryStore.set(record.cacheKey, record);
    const db = await this.openDatabase();
    if (!db) return;
    await new Promise<void>((resolve) => {
      try {
        const tx = db.transaction(BlenderAssetManager.IDB_STORE, 'readwrite');
        tx.objectStore(BlenderAssetManager.IDB_STORE).put(record);
        tx.oncomplete = () => resolve();
        tx.onerror = () => resolve();
      } catch {
        resolve();
      }
    });
  }

  private async deleteStoredRecord(cacheKey: string): Promise<void> {
    this.memoryStore.delete(cacheKey);
    const db = await this.openDatabase();
    if (!db) return;
    await new Promise<void>((resolve) => {
      try {
        const tx = db.transaction(BlenderAssetManager.IDB_STORE, 'readwrite');
        tx.objectStore(BlenderAssetManager.IDB_STORE).delete(cacheKey);
        tx.oncomplete = () => resolve();
        tx.onerror = () => resolve();
      } catch {
        resolve();
      }
    });
  }

  private async getAllStoredRecords(): Promise<StoredGlbRecord[]> {
    const db = await this.openDatabase();
    if (!db) return Array.from(this.memoryStore.values());
    return new Promise<StoredGlbRecord[]>((resolve) => {
      try {
        const tx = db.transaction(BlenderAssetManager.IDB_STORE, 'readonly');
        const req = tx.objectStore(BlenderAssetManager.IDB_STORE).getAll();
        req.onsuccess = () => resolve(Array.isArray(req.result) ? req.result : []);
        req.onerror = () => resolve(Array.from(this.memoryStore.values()));
      } catch {
        resolve(Array.from(this.memoryStore.values()));
      }
    });
  }

  public async loadManifest(url: string = '/models/manifest.json'): Promise<BlenderAssetManifest> {
    if (typeof fetch !== 'function') {
      this.manifestLoaded = true;
      return this.manifest;
    }
    try {
      const res = await fetch(url, { cache: 'no-cache' });
      if (!res || !res.ok) {
        this.manifestLoaded = false;
        return this.manifest;
      }
      const data = (await res.json()) as Partial<BlenderAssetManifest>;
      if (data && typeof data === 'object') {
        this.manifest = {
          version: typeof data.version === 'string' ? data.version : '1.1.0',
          description: data.description,
          dracoDecoderPath: typeof data.dracoDecoderPath === 'string' ? data.dracoDecoderPath : '/draco/',
          categories:
            data.categories && typeof data.categories === 'object'
              ? data.categories
              : JSON.parse(JSON.stringify(DEFAULT_MANIFEST_SLOTS)),
        };
        // Seed default calibration from manifest entries if not overridden
        for (const cat of ALL_BLENDER_CATEGORIES) {
          const group = this.manifest.categories?.[cat];
          if (!group) continue;
          for (const [k, entry] of Object.entries(group)) {
            const cKey = this.slotCacheKey(cat, k);
            if (!this.calibrationCache.has(cKey) && entry?.calibration) {
              this.calibrationCache.set(cKey, {
                yawDeg: normalizeYawDeg(entry.calibration.yawDeg),
                scaleMultiplier: THREE.MathUtils.clamp(entry.calibration.scaleMultiplier ?? 1.0, 0.25, 4.0),
                autoFit: entry.calibration.autoFit ?? true,
              });
            }
          }
        }
        if (this.dracoLoader) {
          this.dracoLoader.setDecoderPath(this.manifest.dracoDecoderPath || '/draco/');
        }
        this.manifestLoaded = true;
      }
    } catch {
      this.manifestLoaded = false;
    }
    return this.manifest;
  }

  /**
   * Hydrates permanently stored drag-and-drop `.glb` overrides from IndexedDB on startup.
   */
  public async hydrateFromIndexedDB(): Promise<number> {
    const records = await this.getAllStoredRecords();
    let hydrated = 0;
    for (const rec of records) {
      if (!rec?.buffer || rec.buffer.byteLength === 0) continue;
      try {
        const loader = this.getOrCreateLoader();
        const gltf = await loader.parseAsync(rec.buffer.slice(0), '');
        const entry = this.getManifestEntry(rec.category, rec.key);
        this.normalizeLoadedAsset(gltf.scene, {
          isFoliage: Boolean(entry?.isFoliage || rec.category === 'trees'),
          isVehicle: rec.category === 'vehicles',
          maxAnisotropy: this.rendererMaxAnisotropy,
        });
        this.loadedCache.set(rec.cacheKey, gltf);
        this.calibrationCache.set(rec.cacheKey, {
          yawDeg: normalizeYawDeg(rec.calibration?.yawDeg),
          scaleMultiplier: THREE.MathUtils.clamp(rec.calibration?.scaleMultiplier ?? 1.0, 0.25, 4.0),
          autoFit: rec.calibration?.autoFit ?? true,
        });
        this.metadataCache.set(
          rec.cacheKey,
          measureSceneStats(gltf.scene, gltf.animations ?? [], rec.fileName, rec.sizeBytes, 'indexeddb')
        );
        this.missedKeys.delete(rec.cacheKey);
        hydrated++;
      } catch {
        // Ignore corrupt/unparseable record silently
      }
    }
    if (hydrated > 0) {
      this.notifyReloadListeners();
    }
    return hydrated;
  }

  /**
   * Uploads & permanently persists a drag-and-drop `.glb` override into IndexedDB.
   */
  public async uploadSlotGlb(
    category: BlenderAssetCategory,
    key: string,
    data: ArrayBuffer | Blob | File,
    fileName: string,
    calibration?: Partial<BlenderSlotCalibration>
  ): Promise<BlenderSlotMetadata> {
    const buffer =
      data instanceof ArrayBuffer
        ? data.slice(0)
        : await data.arrayBuffer();
    const loader = this.getOrCreateLoader();
    const gltf = await loader.parseAsync(buffer.slice(0), '');
    const entry = this.getManifestEntry(category, key);
    this.normalizeLoadedAsset(gltf.scene, {
      isFoliage: Boolean(entry?.isFoliage || category === 'trees'),
      isVehicle: category === 'vehicles',
      maxAnisotropy: this.rendererMaxAnisotropy,
    });

    const cKey = this.slotCacheKey(category, key);
    const prevCal = this.getSlotCalibration(category, key);
    const mergedCal: BlenderSlotCalibration = {
      yawDeg: normalizeYawDeg(calibration?.yawDeg ?? prevCal.yawDeg),
      scaleMultiplier: THREE.MathUtils.clamp(calibration?.scaleMultiplier ?? prevCal.scaleMultiplier, 0.25, 4.0),
      autoFit: calibration?.autoFit ?? prevCal.autoFit,
    };

    const meta = measureSceneStats(gltf.scene, gltf.animations ?? [], fileName, buffer.byteLength, 'indexeddb');
    this.loadedCache.set(cKey, gltf);
    this.calibrationCache.set(cKey, mergedCal);
    this.metadataCache.set(cKey, meta);
    this.missedKeys.delete(cKey);

    await this.putStoredRecord({
      cacheKey: cKey,
      category,
      key,
      fileName,
      buffer,
      sizeBytes: buffer.byteLength,
      calibration: mergedCal,
      updatedAt: Date.now(),
    });

    this.notifyReloadListeners();
    return meta;
  }

  /**
   * Registers an already-constructed `THREE.Object3D` override directly in memory
   * (useful for live procedural tests and headless unit verification).
   */
  public registerSyntheticOverrideForTest(
    category: BlenderAssetCategory,
    key: string,
    scene: THREE.Object3D,
    options?: {
      animations?: THREE.AnimationClip[];
      fileName?: string;
      calibration?: Partial<BlenderSlotCalibration>;
    }
  ): BlenderSlotMetadata {
    const entry = this.getManifestEntry(category, key);
    this.normalizeLoadedAsset(scene, {
      isFoliage: Boolean(entry?.isFoliage || category === 'trees'),
      isVehicle: category === 'vehicles',
      maxAnisotropy: this.rendererMaxAnisotropy,
    });

    const cKey = this.slotCacheKey(category, key);
    const prevCal = this.getSlotCalibration(category, key);
    const mergedCal: BlenderSlotCalibration = {
      yawDeg: normalizeYawDeg(options?.calibration?.yawDeg ?? prevCal.yawDeg),
      scaleMultiplier: THREE.MathUtils.clamp(options?.calibration?.scaleMultiplier ?? prevCal.scaleMultiplier, 0.25, 4.0),
      autoFit: options?.calibration?.autoFit ?? prevCal.autoFit,
    };

    const animations = options?.animations ?? [];
    const gltfLike = {
      scene: scene as unknown as THREE.Group,
      scenes: [scene as unknown as THREE.Group],
      animations,
      cameras: [],
      asset: { version: '2.0' },
      parser: null as any,
      userData: {},
    } as GLTF;

    const meta = measureSceneStats(
      scene,
      animations,
      options?.fileName ?? `${key}.glb`,
      0,
      'indexeddb'
    );
    this.loadedCache.set(cKey, gltfLike);
    this.calibrationCache.set(cKey, mergedCal);
    this.metadataCache.set(cKey, meta);
    this.missedKeys.delete(cKey);
    this.notifyReloadListeners();
    return meta;
  }

  public getSlotCalibration(category: BlenderAssetCategory, key: string): BlenderSlotCalibration {
    const cKey = this.slotCacheKey(category, key);
    const existing = this.calibrationCache.get(cKey);
    if (existing) return { ...existing };
    const entry = this.getManifestEntry(category, key);
    if (entry?.calibration) {
      return {
        yawDeg: normalizeYawDeg(entry.calibration.yawDeg),
        scaleMultiplier: THREE.MathUtils.clamp(entry.calibration.scaleMultiplier ?? 1.0, 0.25, 4.0),
        autoFit: entry.calibration.autoFit ?? true,
      };
    }
    return { ...DEFAULT_CALIBRATION };
  }

  public getSlotMetadata(category: BlenderAssetCategory, key: string): BlenderSlotMetadata | null {
    return this.metadataCache.get(this.slotCacheKey(category, key)) ?? null;
  }

  public async setSlotCalibration(
    category: BlenderAssetCategory,
    key: string,
    calibration: Partial<BlenderSlotCalibration>
  ): Promise<BlenderSlotCalibration> {
    const cKey = this.slotCacheKey(category, key);
    const prev = this.getSlotCalibration(category, key);
    const next: BlenderSlotCalibration = {
      yawDeg: normalizeYawDeg(calibration.yawDeg ?? prev.yawDeg),
      scaleMultiplier: THREE.MathUtils.clamp(calibration.scaleMultiplier ?? prev.scaleMultiplier, 0.25, 4.0),
      autoFit: calibration.autoFit ?? prev.autoFit,
    };
    this.calibrationCache.set(cKey, next);

    const existingMem = this.memoryStore.get(cKey);
    if (existingMem) {
      await this.putStoredRecord({ ...existingMem, calibration: next, updatedAt: Date.now() });
    } else {
      const records = await this.getAllStoredRecords();
      const found = records.find((r) => r.cacheKey === cKey);
      if (found) {
        await this.putStoredRecord({ ...found, calibration: next, updatedAt: Date.now() });
      }
    }
    this.notifyReloadListeners();
    return { ...next };
  }

  public async resetSlotToProcedural(category: BlenderAssetCategory, key: string): Promise<void> {
    const cKey = this.slotCacheKey(category, key);
    this.loadedCache.delete(cKey);
    this.metadataCache.delete(cKey);
    this.calibrationCache.delete(cKey);
    this.missedKeys.add(cKey);
    await this.deleteStoredRecord(cKey);
    this.notifyReloadListeners();
  }

  public getManifestEntry(
    category: BlenderAssetCategory,
    key: string
  ): BlenderAssetManifestEntry | null {
    const group = this.manifest.categories?.[category];
    if (!group) return null;
    const entry = group[key];
    return entry ?? null;
  }

  public listCategorySlots(category: BlenderAssetCategory): BlenderSlotView[] {
    const group = this.manifest.categories?.[category] ?? {};
    return Object.entries(group).map(([key, entry]) => {
      const cKey = this.slotCacheKey(category, key);
      return {
        category,
        key,
        label: entry.label || key,
        targetLengthM: entry.targetLengthM,
        targetHeightM: entry.targetHeightM,
        isFoliage: Boolean(entry.isFoliage || category === 'trees'),
        rigged: Boolean(entry.rigged),
        hasCustomOverride: this.loadedCache.has(cKey),
        calibration: this.getSlotCalibration(category, key),
        metadata: this.metadataCache.get(cKey) ?? null,
      };
    });
  }

  /**
   * Loads an optional `.glb` override for `(category, key)`.
   * Returns `null` silently (0 console.error) when unconfigured or missing.
   */
  public async loadSlot(
    category: BlenderAssetCategory,
    key: string
  ): Promise<GLTF | null> {
    const cacheKey = this.slotCacheKey(category, key);
    const cached = this.loadedCache.get(cacheKey);
    if (cached) return cached;
    if (this.missedKeys.has(cacheKey)) return null;

    if (!this.manifestLoaded && typeof fetch === 'function') {
      await this.loadManifest();
    }

    const entry = this.getManifestEntry(category, key);
    if (entry?.defaultDisabled) {
      this.missedKeys.add(cacheKey);
      return null;
    }
    const assetPath = entry?.path;
    if (!assetPath || typeof assetPath !== 'string' || assetPath.trim().length === 0) {
      this.missedKeys.add(cacheKey);
      return null;
    }

    try {
      const loader = this.getOrCreateLoader();
      const gltf = await loader.loadAsync(assetPath);
      this.normalizeLoadedAsset(gltf.scene, {
        isFoliage: Boolean(entry?.isFoliage || category === 'trees'),
        isVehicle: category === 'vehicles',
        maxAnisotropy: this.rendererMaxAnisotropy,
      });
      this.loadedCache.set(cacheKey, gltf);
      this.metadataCache.set(
        cacheKey,
        measureSceneStats(gltf.scene, gltf.animations ?? [], assetPath.split('/').pop() || `${key}.glb`, 0, 'manifest')
      );
      return gltf;
    } catch {
      this.missedKeys.add(cacheKey);
      return null;
    }
  }

  public getCachedSlot(category: BlenderAssetCategory, key: string): GLTF | null {
    return this.loadedCache.get(this.slotCacheKey(category, key)) ?? null;
  }

  /**
   * Normalizes a loaded Blender GLB hierarchy for Arscity rendering standards:
   * - Shifts root vertically so `boundingBox.min.y === targetGroundY` (default 0)
   * - Applies `anisotropy = 16` across all PBR textures
   * - Configures crisp foliage cutout (`alphaTest = 0.45`, `DoubleSide`, opaque cutout)
   * - Protects matte materials without `roughnessMap` (`roughness >= 0.70`)
   */
  public normalizeLoadedAsset(
    root: THREE.Object3D,
    options: NormalizedAssetOptions = {}
  ): THREE.Object3D {
    const targetGroundY = options.targetGroundY ?? 0;
    const maxAniso = Math.min(16, Math.max(1, options.maxAnisotropy ?? this.rendererMaxAnisotropy));

    root.updateMatrixWorld(true);
    const bbox = new THREE.Box3().setFromObject(root);
    if (!bbox.isEmpty() && Number.isFinite(bbox.min.y)) {
      root.position.y += targetGroundY - bbox.min.y;
      root.updateMatrixWorld(true);
    }

    const tuneMaterial = (mat: THREE.Material, meshName: string): void => {
      const matName = mat.name || '';
      const std = mat as THREE.MeshStandardMaterial;
      if (std.isMeshStandardMaterial || (mat as THREE.MeshPhysicalMaterial).isMeshPhysicalMaterial) {
        const maps: Array<THREE.Texture | null | undefined> = [
          std.map,
          std.normalMap,
          std.roughnessMap,
          std.metalnessMap,
          std.aoMap,
          std.emissiveMap,
        ];
        for (const tex of maps) {
          if (tex) {
            tex.anisotropy = maxAniso;
            tex.needsUpdate = true;
          }
        }

        const isFoliageMat =
          Boolean(
            options.isFoliage &&
              (std.transparent ||
                std.alphaTest > 0 ||
                FOLIAGE_NAME_RE.test(matName) ||
                FOLIAGE_NAME_RE.test(meshName))
          ) || FOLIAGE_NAME_RE.test(matName);

        if (isFoliageMat) {
          std.alphaTest = 0.45;
          std.side = THREE.DoubleSide;
          std.transparent = false;
          std.depthWrite = true;
          std.needsUpdate = true;
        }

        const isGlossy =
          Boolean(options.isVehicle) ||
          GLOSSY_MATERIAL_RE.test(matName) ||
          GLOSSY_MATERIAL_RE.test(meshName);
        if (!isGlossy && !std.roughnessMap && (std.metalness ?? 0) < 0.25 && std.roughness < 0.70) {
          std.roughness = 0.70;
          std.needsUpdate = true;
        }
      }
    };

    root.traverse((obj) => {
      const mesh = obj as THREE.Mesh;
      if (!mesh.isMesh) return;
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      if (Array.isArray(mesh.material)) {
        mesh.material.forEach((m) => tuneMaterial(m, mesh.name || ''));
      } else if (mesh.material) {
        tuneMaterial(mesh.material, mesh.name || '');
      }
    });

    return root;
  }

  /**
   * Applies slot Auto-Fit scaling, yaw rotation, and ground alignment (`min.y === 0`)
   * onto a cloned hierarchy while preserving 100% original Blender PBR materials.
   */
  public applyCalibrationToClone(
    sourceScene: THREE.Object3D,
    category: BlenderAssetCategory,
    key: string,
    overrideCalibration?: Partial<BlenderSlotCalibration>
  ): THREE.Object3D {
    const entry = this.getManifestEntry(category, key);
    const baseCal = this.getSlotCalibration(category, key);
    const cal: BlenderSlotCalibration = {
      yawDeg: normalizeYawDeg(overrideCalibration?.yawDeg ?? baseCal.yawDeg),
      scaleMultiplier: THREE.MathUtils.clamp(
        overrideCalibration?.scaleMultiplier ?? baseCal.scaleMultiplier,
        0.25,
        4.0
      ),
      autoFit: overrideCalibration?.autoFit ?? baseCal.autoFit,
    };

    const inner = sourceScene.clone(true);
    inner.position.set(0, 0, 0);
    inner.rotation.set(0, THREE.MathUtils.degToRad(cal.yawDeg), 0);
    inner.scale.set(1, 1, 1);
    inner.updateMatrixWorld(true);

    const box = new THREE.Box3().setFromObject(inner);
    let fitScale = 1.0;
    if (cal.autoFit && !box.isEmpty()) {
      const size = new THREE.Vector3();
      box.getSize(size);
      if (entry?.targetHeightM && entry.targetHeightM > 0.05 && size.y > 0.05) {
        fitScale = entry.targetHeightM / size.y;
      } else if (entry?.targetLengthM && entry.targetLengthM > 0.05) {
        const horizSpan = Math.max(size.z, size.x);
        if (horizSpan > 0.05) {
          fitScale = entry.targetLengthM / horizSpan;
        }
      }
      fitScale = THREE.MathUtils.clamp(fitScale, 0.01, 100.0);
    }

    const totalScale = fitScale * cal.scaleMultiplier;
    inner.scale.setScalar(totalScale);
    inner.updateMatrixWorld(true);

    const scaledBox = new THREE.Box3().setFromObject(inner);
    if (!scaledBox.isEmpty()) {
      const center = new THREE.Vector3();
      scaledBox.getCenter(center);
      inner.position.x -= center.x;
      inner.position.z -= center.z;
      inner.position.y -= scaledBox.min.y;
      inner.updateMatrixWorld(true);
    }

    const wrapper = new THREE.Group();
    wrapper.name = `BlenderAsset_${category}_${key}`;
    wrapper.add(inner);
    wrapper.updateMatrixWorld(true);
    return wrapper;
  }

  /**
   * Synchronously returns a calibrated scene clone for `(category, key)` if loaded,
   * preserving 100% original Blender PBR materials, or `null` otherwise.
   */
  public buildCalibratedSceneClone(
    category: BlenderAssetCategory,
    key: string
  ): THREE.Object3D | null {
    const gltf = this.getCachedSlot(category, key);
    if (!gltf) return null;
    return this.applyCalibrationToClone(gltf.scene, category, key);
  }

  /**
   * Extracts geometry/material pairs baked into root-local space for `THREE.InstancedMesh` rendering.
   */
  public extractInstancedSubMeshes(root: THREE.Object3D): InstancedSubMeshPart[] {
    root.updateMatrixWorld(true);
    const invRoot = new THREE.Matrix4().copy(root.matrixWorld).invert();
    const relMat = new THREE.Matrix4();
    const parts: InstancedSubMeshPart[] = [];

    root.traverse((obj) => {
      const mesh = obj as THREE.Mesh;
      if (!mesh.isMesh || !mesh.geometry) return;
      const geo = mesh.geometry.clone();
      relMat.multiplyMatrices(invRoot, mesh.matrixWorld);
      geo.applyMatrix4(relMat);
      if (!geo.attributes.normal) {
        geo.computeVertexNormals();
      }
      geo.computeBoundingBox();
      geo.computeBoundingSphere();

      const material = Array.isArray(mesh.material) ? mesh.material[0] : mesh.material;
      parts.push({
        name: mesh.name || `submesh_${parts.length}`,
        geometry: geo,
        material,
      });
    });

    return parts;
  }

  /**
   * Extracts calibrated multi-material sub-meshes preserving 100% original Blender PBR materials,
   * tagging emissive vehicle lights and optionally injecting GPU wind animation onto foliage.
   */
  public getCalibratedInstancedParts(
    category: BlenderAssetCategory,
    key: string,
    options?: { applyTreeWind?: boolean }
  ): CalibratedInstancedSubMeshPart[] | null {
    const clone = this.buildCalibratedSceneClone(category, key);
    if (!clone) return null;
    const rawParts = this.extractInstancedSubMeshes(clone);
    const entry = this.getManifestEntry(category, key);

    return rawParts.map((p) => {
      const matName = p.material?.name || '';
      const combined = `${p.name} ${matName}`;
      const isEmissiveLight = EMISSIVE_LIGHT_RE.test(combined);
      const isFoliage =
        Boolean(entry?.isFoliage && FOLIAGE_NAME_RE.test(combined)) ||
        FOLIAGE_NAME_RE.test(matName);

      if (options?.applyTreeWind && isFoliage && p.material && !p.material.userData?.hasWindShader) {
        applyWindShader(p.material);
      }
      return {
        ...p,
        isEmissiveLight,
        isFoliage,
      };
    });
  }

  /**
   * Clones a rigged GLTF scene or Object3D using `SkeletonUtils.clone` so each NPC
   * gets its own independent bone hierarchy for `THREE.AnimationMixer`.
   */
  public cloneRiggedAsset(source: GLTF | THREE.Object3D): THREE.Object3D {
    const root = 'scene' in source && source.scene ? source.scene : (source as THREE.Object3D);
    return cloneSkeleton(root);
  }

  /**
   * Exports an updated `manifest.json` string including drop-in paths and calibration
   * for every active custom slot so users can commit directly into `public/models/`.
   */
  public exportUpdatedManifestJson(): string {
    const exportObj: BlenderAssetManifest = {
      version: this.manifest.version || '1.1.0',
      description: this.manifest.description,
      dracoDecoderPath: this.manifest.dracoDecoderPath || '/draco/',
      categories: {},
    };
    for (const cat of ALL_BLENDER_CATEGORIES) {
      const group = this.manifest.categories?.[cat] ?? {};
      const outGroup: Record<string, BlenderAssetManifestEntry> = {};
      for (const [key, entry] of Object.entries(group)) {
        const cKey = this.slotCacheKey(cat, key);
        const hasCustom = this.loadedCache.has(cKey);
        const cal = this.getSlotCalibration(cat, key);
        outGroup[key] = {
          ...entry,
          path: hasCustom ? `/models/${cat}/${key}.glb` : entry.path,
          calibration: cal,
        };
      }
      exportObj.categories[cat] = outGroup;
    }
    return JSON.stringify(exportObj, null, 2);
  }

  private notifyReloadListeners(): void {
    for (const listener of this.reloadListeners) {
      try {
        listener();
      } catch {}
    }
  }

  public onReload(listener: () => void): () => void {
    this.reloadListeners.add(listener);
    return () => {
      this.reloadListeners.delete(listener);
    };
  }

  /**
   * Hydrates drop-in `.glb` overrides directly from native Windows `Documents/Arscity/Mods/`
   * when running inside Arscity Desktop App (zero-op in standard Web browsers).
   */
  public async hydrateFromDesktopModsFolder(): Promise<number> {
    const desktop = getDesktopBridge();
    if (!desktop) return 0;

    let loaded = 0;
    try {
      const entries = await desktop.listModGlbs();
      if (!Array.isArray(entries) || entries.length === 0) return 0;

      for (const entry of entries) {
        let resolvedCategory: BlenderAssetCategory | null = null;
        if (ALL_BLENDER_CATEGORIES.includes(entry.category as BlenderAssetCategory)) {
          resolvedCategory = entry.category as BlenderAssetCategory;
        } else {
          // Match bare Mods/<key>.glb against known manifest slot keys
          for (const cat of ALL_BLENDER_CATEGORIES) {
            if (this.getManifestEntry(cat, entry.key)) {
              resolvedCategory = cat;
              break;
            }
          }
        }
        if (!resolvedCategory) continue;

        const buffer = await desktop.readModGlb(entry.relativePath);
        if (!buffer || buffer.byteLength === 0) continue;

        try {
          const loader = this.getOrCreateLoader();
          const gltf = await loader.parseAsync(buffer.slice(0), '');
          const manifestEntry = this.getManifestEntry(resolvedCategory, entry.key);
          this.normalizeLoadedAsset(gltf.scene, {
            isFoliage: Boolean(manifestEntry?.isFoliage || resolvedCategory === 'trees'),
            isVehicle: resolvedCategory === 'vehicles',
            maxAnisotropy: this.rendererMaxAnisotropy,
          });
          const cKey = this.slotCacheKey(resolvedCategory, entry.key);
          this.loadedCache.set(cKey, gltf);
          this.metadataCache.set(
            cKey,
            measureSceneStats(
              gltf.scene,
              gltf.animations ?? [],
              `Mods/${entry.relativePath}`,
              buffer.byteLength,
              'manifest'
            )
          );
          this.missedKeys.delete(cKey);
          loaded++;
        } catch {
          // Skip invalid or corrupt mod .glb silently
        }
      }
      if (loaded > 0) {
        this.notifyReloadListeners();
      }
    } catch {
      return loaded;
    }
    return loaded;
  }

  public isAutoHotReloadActive(): boolean {
    const desktop = getDesktopBridge();
    return Boolean(this.desktopHotReloadActive || (desktop && typeof desktop.onModsChanged === 'function'));
  }

  public getLastHotReloadTimestamp(): number {
    return this.lastHotReloadAt;
  }

  /**
   * Subscribes to native Electron `desktop:mods-changed` push events so adding or updating
   * `.glb` files in `Documents\Arscity\Mods\` triggers automatic live hot-reload without clicks.
   */
  public subscribeDesktopModsHotReload(
    onHotReload?: (payload: DesktopModsChangedPayload) => Promise<void> | void
  ): () => void {
    const desktop = getDesktopBridge();
    if (!desktop || typeof desktop.onModsChanged !== 'function') {
      return () => {};
    }
    this.desktopHotReloadActive = true;
    const unsubscribe = desktop.onModsChanged((payload) => {
      this.lastHotReloadAt = payload?.timestamp || Date.now();
      if (onHotReload) {
        Promise.resolve(onHotReload(payload)).catch(() => {});
      } else {
        this.reloadAll().catch(() => {});
      }
    });
    return () => {
      this.desktopHotReloadActive = false;
      try {
        unsubscribe();
      } catch {}
    };
  }

  public async reloadAll(): Promise<BlenderAssetStatusSummary> {
    // Keep IndexedDB-hydrated overrides while re-checking manifest & Desktop Mods folder slots
    for (const [cKey, meta] of Array.from(this.metadataCache.entries())) {
      if (meta.source === 'manifest') {
        this.loadedCache.delete(cKey);
        this.metadataCache.delete(cKey);
      }
    }
    this.missedKeys.clear();
    this.manifestLoaded = false;
    await this.loadManifest();
    await this.hydrateFromDesktopModsFolder();
    this.notifyReloadListeners();
    return this.getStatusSummary();
  }

  public getStatusSummary(): BlenderAssetStatusSummary {
    const categories = {} as Record<BlenderAssetCategory, { total: number; loaded: number }>;
    let totalSlots = 0;
    let customLoadedCount = 0;

    for (const cat of ALL_BLENDER_CATEGORIES) {
      const group = this.manifest.categories?.[cat] ?? {};
      const keys = Object.keys(group);
      let loadedInCat = 0;
      for (const k of keys) {
        if (this.loadedCache.has(this.slotCacheKey(cat, k))) {
          loadedInCat++;
        }
      }
      categories[cat] = { total: keys.length, loaded: loadedInCat };
      totalSlots += keys.length;
      customLoadedCount += loadedInCat;
    }

    return {
      manifestLoaded: this.manifestLoaded,
      totalSlots,
      customLoadedCount,
      fallbackCount: Math.max(0, totalSlots - customLoadedCount),
      categories,
    };
  }

  public dispose(): void {
    this.loadedCache.clear();
    this.metadataCache.clear();
    this.calibrationCache.clear();
    this.missedKeys.clear();
    this.dracoLoader?.dispose();
    this.dracoLoader = null;
    this.gltfLoader = null;
  }
}

export const blenderAssetManager = BlenderAssetManager.getInstance();
