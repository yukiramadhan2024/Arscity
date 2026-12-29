import * as THREE from 'three';
import { LightingSystem } from './LightingSystem';
import { Terrain } from '../../world/Terrain';
import { GridSystem } from '../../world/GridSystem';
import { BuildingManager } from '../../buildings/BuildingManager';
import { LandscapeType } from '../../world/LandscapeManager';
import { MaterialLibrary } from '../../materials/MaterialLibrary';
import { GraphicsQuality, GRAPHICS_PRESETS } from './GraphicsPresets';
import { CitySerializer, CitySaveData } from '../../io/CitySerializer';
import { createMalioboroMapData } from '../../world/MalioboroPreset';
import { createSimpangLayangMapData } from '../../world/SimpangLayangPreset';
import { IndexedDBStorage } from '../../io/IndexedDBStorage';
import {
  CustomMapConfig,
  computeRiverCurves,
  createCustomMapCityData,
  generateDeterministicTreeCandidates,
  getMapSizePreset,
  normalizeTopographyMode,
  resolveRiverMode,
  resolveTreeDensityPercent,
} from '../../world/MapCustomGenerator';
import { WasmCoreBridge } from '../../wasm/WasmCoreBridge';
import { useUIStore } from '../../ui/state/useUIStore';
import type { Engine, WorldPreloadProgress, WorldPreloadSummary } from './Engine';

export function handleContextRestoredImpl(engine: Engine): void {
  engine.cancelIdle2DShaderWarmup('context_restored');
  if (engine.container) {
    engine.renderer.setSize(engine.container.clientWidth, engine.container.clientHeight);
  }
  engine.renderer.shadowMap.needsUpdate = true;

  // 1. Reset MaterialLibrary caches
  MaterialLibrary.getInstance().reset();

  // 2. Rebuild lighting
  engine.lightingSystem.dispose();
  engine.lightingSystem = new LightingSystem(engine.scene);

  // 3. Rebuild terrain & grid
  engine.terrain.dispose();
  engine.terrain = new Terrain(engine.scene, 1600);
  if (engine.wasmCore) {
    engine.terrain.attachWasmCore(engine.wasmCore);
  }
  engine.raycastManager.setTerrain(engine.terrain);
  engine.roadManager.terrain = engine.terrain;
  engine.buildingManager.terrain = engine.terrain;
  engine.lotManager.terrain = engine.terrain;
  engine.riverManager.terrain = engine.terrain;

  engine.gridSystem.dispose();
  engine.gridSystem = new GridSystem(engine.scene, 1600, 1);

  // 4. Rebuild road meshes
  engine.roadManager.rebuildAll();

  // 5. Rebuild building meshes & cache
  engine.buildingManager.rebuildAll();

  // 6. Rebuild lot boundary meshes
  engine.lotManager.rebuildAll();

  // 7. Rebuild landscape vegetation
  engine.landscapeManager.rebuildAll();

  // 8. Re-wire spatial hash grid
  engine.buildingManager.setRaycastManager(engine.raycastManager);

  // 9. Resume render loop
  engine.start();
}

export function setGraphicsQualityImpl(engine: Engine, level: GraphicsQuality): void {
  engine.currentQuality = level;
  const config = GRAPHICS_PRESETS[level] || GRAPHICS_PRESETS.medium;

  engine.lightingSystem.setGraphicsQuality(level);
  engine.lightingSystem.setDualCascadeEnabled(config.dualCascadeShadows);
  engine.weatherSystem.setGraphicsQuality(level);
  engine.venturiWindCorridorSystem?.setGraphicsQuality(level);
  engine.volumetricSunbeamSystem?.setGraphicsQuality(level);
  engine.commandManager.setMaxHistory(config.maxUndoHistory);

  const rtW = engine.container?.clientWidth || 1024;
  const rtH = engine.container?.clientHeight || 768;
  engine.planarReflectionPass.configure(level, rtW, rtH);

  // Dynamic Anisotropic Filtering & Adaptive Texture Resolution Tiering (low=512, medium=1024, high/ultra=2048)
  const maxAniso = engine.renderer.capabilities.getMaxAnisotropy();
  const targetAniso = config.anisotropy === 'max' ? maxAniso : config.anisotropy;
  const matLib = MaterialLibrary.getInstance();
  matLib.setMaxAnisotropy(targetAniso);
  matLib.setMaxTextureResolution(config.maxTextureSize);

  // Weathering shader intensity per graphics preset
  const weatheringMap: Record<GraphicsQuality, number> = {
    low: 0.0,
    medium: 0.4,
    high: 0.85,
    ultra: 1.0,
  };
  MaterialLibrary.getInstance().setWeatheringIntensity(weatheringMap[level] ?? 0.85);

  if (level === 'low') {
    engine.renderer.shadowMap.enabled = false;
    engine.renderer.setPixelRatio(1);
  } else {
    engine.renderer.shadowMap.enabled = true;
    engine.renderer.shadowMap.type = config.shadowType;
    const pr = typeof window !== 'undefined' ? Math.min(window.devicePixelRatio, config.pixelRatio) : 1;
    engine.renderer.setPixelRatio(pr);
  }
  engine.renderer.shadowMap.needsUpdate = true;

  // Post-Processing pipeline lifecycle & memory management
  if (config.postProcessing) {
    const w = engine.container?.clientWidth || 1024;
    const h = engine.container?.clientHeight || 768;
    const success = engine.postProcessingManager.init(
      engine.renderer,
      engine.scene,
      engine.cameraController.activeCamera,
      w,
      h,
      level
    );
    engine.postProcessingManager.setQuality(level);
    engine.postProcessingManager.setNightBloomFactor(engine.lightingSystem.currentNightGlowFactor);
    engine.postProcessingManager.setEnabled(success);
  } else {
    engine.postProcessingManager.dispose();
  }
}

export function expandMapBoundsImpl(
  engine: Engine,
  newSize: number
): {
  oldSize: number;
  newSize: number;
  preservedCenterHeight: number;
  plantedInNewBelt: number;
} {
  const res = engine.terrain.expandMapBounds(newSize, {
    landscapeManager: engine.landscapeManager,
    roadManager: engine.roadManager,
    buildingManager: engine.buildingManager,
  });
  if (engine.roadManager?.graph?.edges?.size > 0 && typeof engine.roadManager.gradeTerrainForAllRoads === 'function') {
    engine.roadManager.gradeTerrainForAllRoads();
    engine.terrain.updateTerrainBiomeColors();
  }
  engine.gridSystem?.resize(res.newSize);
  engine.cameraController?.setWorldBounds(res.newSize);
  engine.lightingSystem?.setCameraAnchoredShadowMode(engine.currentCameraMode, res.newSize);
  engine.lightingSystem?.markShadowsDirty();
  engine.marineAndSkyEcosystem?.rebuildFromWorld(engine.terrain, engine.riverManager);
  engine.markUnsavedChanges(true);
  try {
    const store = useUIStore.getState();
    if (store.mapSize !== res.newSize) {
      useUIStore.setState({ mapSize: res.newSize });
    }
  } catch {}
  return res;
}

export async function preloadAndWarmupWorldImpl(
  engine: Engine,
  onProgress?: (p: WorldPreloadProgress) => void,
  options?: { skip2DPlanPrecompile?: boolean; warmupFrameCount?: number }
): Promise<WorldPreloadSummary> {
  const internal = engine as any;
  engine.cancelIdle2DShaderWarmup('preload_world');
  internal._isPreloadWarmupActive = true;
  const skip2D = Boolean(options?.skip2DPlanPrecompile);
  const targetWarmupFrames = Math.max(1, Math.min(3, options?.warmupFrameCount ?? 3));
  try {
    const t0 = typeof performance !== 'undefined' ? performance.now() : Date.now();
    const hasRealGl = Boolean(
      typeof window !== 'undefined' &&
      engine.renderer &&
      typeof (engine.renderer as any).getContext === 'function' &&
      (engine.renderer as any).getContext()
    );

    const yieldFrame = async (): Promise<void> => {
      if (!hasRealGl || typeof requestAnimationFrame !== 'function') return;
      await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
    };

    const emit = (stage: number, progress: number, label: string, detail: string) => {
      const payload: WorldPreloadProgress = { stage, totalStages: 5, progress, label, detail };
      onProgress?.(payload);
      try {
        const st = useUIStore.getState();
        if (st.isPreloadingWorld) {
          st.setWorldPreloadState({ stage, progress, label, detail });
        }
      } catch {}
    };

    // Stage 1: WASM SIMD & Material PBR
    emit(1, 16, 'WASM SIMD & Material PBR', 'Memastikan kernel simulasi & material arsitektur siap...');
    try {
      const ready = await WasmCoreBridge.init();
      if (ready && !engine.wasmCore && !internal.isDisposed) {
        const core = WasmCoreBridge.createInstanceSync();
        if (core) {
          engine.wasmCore = core;
          engine.visibilityCuller?.attachWasmCore(core);
          engine.terrain?.attachWasmCore(core);
          engine.roadManager?.attachWasmCore(core);
          engine.landscapeManager?.attachWasmCore(core);
          engine.ambientTrafficSystem?.attachWasmCore(core);
          engine.ambientPedestrianSystem?.attachWasmCore(core);
          engine.firstPersonController?.attachWasmCore(core);
          engine.floodSimulationSystem?.attachWasmCore(core);
        }
      }
    } catch {}
    await yieldFrame();

    // Stage 2: BatchedMesh Pre-batching (Buildings + Static Road Network) & 2D Floor Plan Pre-warm
    emit(2, 42, 'Batching Geometri & Denah 2D', 'Menggabungkan chunk bangunan, jalan, & menyiapkan denah arsitektur...');
    let batchedChunks = 0;
    let batchedMeshes = 0;
    if (engine.roadManager) {
      engine.roadManager.flushStaticRoadBatches();
    }
    if (engine.landscapeManager) {
      engine.landscapeManager.flushStaticLandscapeBatches();
    }
    if (engine.buildingManager) {
      engine.buildingManager.flushDirtyChunkBatches();
      const bStats = engine.buildingManager.getBatchedDrawCallStats();
      batchedChunks = bStats.batchedChunks;
      batchedMeshes = bStats.batchedMeshes;
      engine.buildingManager.updateLOD(
        engine.cameraController.camera.position,
        engine.currentCameraMode,
        engine.sectionCutManager.currentMode !== 'none',
        engine.isSubsurfaceLensActive,
        60,
        engine.currentQuality,
        null,
        engine.active2DFloorIndex
      );
    }
    engine.floorPlanAnnotationOverlay?.prewarm();
    await yieldFrame();

    // Stage 3: GPU PBR Texture Pre-Upload
    emit(3, 68, 'Pra-Unggah Tekstur PBR GPU', 'Mengunggah tekstur batu, kayu, aspal, & kaca ke memori GPU...');
    let texturesUploaded = 0;
    try {
      const matLib = MaterialLibrary.getInstance();
      if (hasRealGl) {
        const texRes = await matLib.preloadAllActiveTextures(engine.renderer, 1600, (loaded, total) => {
          const subPct = total > 0 ? 68 + Math.round((loaded / total) * 14) : 78;
          emit(3, subPct, 'Pra-Unggah Tekstur PBR GPU', `Mengunggah tekstur PBR (${loaded}/${total})...`);
        });
        texturesUploaded = texRes.loaded;
      } else {
        texturesUploaded = matLib.flushTextureUploadQueue(64);
      }
    } catch {}
    await yieldFrame();

    // Stage 4: WebGL Shader Pre-Compilation (3D Perspective + FULL 2D Denah Clipping/Interior/Furniture/Overlay Variant)
    emit(4, 82, 'Kompilasi Shader 3D & 2D', 'Mengompilasi program shader WebGL 3D...');
    await yieldFrame();
    let shadersPrewarmed = false;
    if (hasRealGl && engine.renderer) {
      try {
        engine.renderer.compile(engine.scene, engine.cameraController.camera);
        await yieldFrame();

        if (!skip2D) {
          emit(4, 88, 'Kompilasi Shader 3D & 2D', 'Mengompilasi shader potongan denah 2D & interior...');
          await yieldFrame();

          const was2D = engine.is2DPlanMode;
          const prevShadowUpdate = engine.renderer.shadowMap.needsUpdate;
          const prevSelectedBldId = engine.buildingManager?.selectedBuildingId ?? null;
          if (prevSelectedBldId && engine.buildingManager) {
            engine.buildingManager.selectBuilding(null);
            engine.buildingManager.flushDirtyChunkBatches();
            engine.renderer.compile(engine.scene, engine.cameraController.camera);
          }

          engine.set2DPlanMode(true);
          if (engine.buildingManager) {
            engine.buildingManager.updateLOD(
              engine.cameraController.camera.position,
              '2d',
              true,
              false,
              60,
              engine.currentQuality,
              null,
              engine.active2DFloorIndex,
              55.0,
              false,
              null
            );
            for (const bldId of engine.buildingManager.buildings.keys()) {
              const grp = engine.buildingManager.getBuildingGroup(bldId);
              if (!grp) continue;
              const dyn = grp.userData?.dynamicFurnitureGroup || grp.getObjectByName('DynamicFurnitureGroup');
              if (dyn) {
                dyn.visible = true;
                for (const c of dyn.children) c.visible = true;
              }
            }
          }
          engine.renderer.shadowMap.needsUpdate = false;
          engine.renderer.compile(engine.scene, engine.cameraController.orthoCamera);
          engine.renderer.render(engine.scene, engine.cameraController.orthoCamera);
          if (prevSelectedBldId && engine.buildingManager) {
            engine.buildingManager.selectBuilding(prevSelectedBldId);
            engine.renderer.compile(engine.scene, engine.cameraController.orthoCamera);
          }
          await yieldFrame();

          if (!was2D) {
            engine.set2DPlanMode(false);
            if (engine.buildingManager) {
              engine.buildingManager.updateLOD(
                engine.cameraController.camera.position,
                engine.currentCameraMode,
                engine.sectionCutManager.currentMode !== 'none',
                engine.isSubsurfaceLensActive,
                60,
                engine.currentQuality,
                null,
                engine.active2DFloorIndex
              );
            }
          }
          engine.renderer.shadowMap.needsUpdate = prevShadowUpdate;
          engine.last2DSwitchMs = 0;
          engine.has2DShadersPrewarmed = true;
        }
        shadersPrewarmed = true;
      } catch (err) {
        console.warn('[Engine] Shader pre-compilation warning:', err);
      }
    }
    await yieldFrame();

    // Stage 5: 4K Shadow Bake + Silent GPU Warm-up Frames
    emit(5, 95, 'Pemanasan Frame & Bayangan 4K', 'Menstabilkan pipeline bayangan & pasca-proses GPU...');
    let warmupFrames = 0;
    engine.lightingSystem?.markShadowsDirty();
    if (hasRealGl && !internal.isDisposed) {
      for (let f = 0; f < targetWarmupFrames; f++) {
        try {
          if (f === 0 && !skip2D) {
            engine.renderer.render(engine.scene, engine.cameraController.camera);
          }
          if (engine.postProcessingManager.isEnabled() && !engine.is2DPlanMode && !engine.cameraController.isOrthographic) {
            engine.postProcessingManager.setCamera(engine.cameraController.activeCamera);
            engine.postProcessingManager.render();
          } else {
            engine.renderer.render(engine.scene, engine.cameraController.activeCamera);
          }
          warmupFrames++;
        } catch {}
        await yieldFrame();
      }
    }

    emit(5, 100, 'Dunia Arscity Siap', 'Seluruh aset 3D, tekstur PBR, & shader terkompilasi penuh.');

    const totalMs = Number(((typeof performance !== 'undefined' ? performance.now() : Date.now()) - t0).toFixed(1));
    const summary: WorldPreloadSummary = {
      totalMs,
      stages: 5,
      batchedChunks,
      batchedMeshes,
      texturesUploaded,
      shadersPrewarmed,
      warmupFrames,
    };
    engine.lastPreloadSummary = summary;
    return summary;
  } finally {
    internal._isPreloadWarmupActive = false;
  }
}

export function loadWorldStateImpl(engine: Engine, data: CitySaveData): boolean {
  const internal = engine as any;
  engine.clearCurrentWorld();
  const res = CitySerializer.deserialize(engine, data);
  if (res.success) {
    engine.enforceRoadClearance();
    engine.ambientTrafficSystem?.rebuildAgents();
    engine.ambientPedestrianSystem?.rebuildAgents();
    engine.ambientTrafficSystem?.setTimeOfDay(engine.lightingSystem.currentHour);
    engine.ambientCyclistSystem?.setTimeOfDay(engine.lightingSystem.currentHour);
    engine.ambientPedestrianSystem?.setTimeOfDay(engine.lightingSystem.currentHour);
    engine.ambientTrafficSystem?.setEnabled(internal.urbanLifeEnabled && !internal.noVehicles);
    engine.ambientCyclistSystem?.setEnabled(internal.urbanLifeEnabled && !internal.noVehicles);
    engine.ambientCyclistSystem?.rebuildAgents();
    engine.railTransitSystem?.setEnabled(internal.urbanLifeEnabled && !internal.noVehicles);
    engine.ambientPedestrianSystem?.setEnabled(internal.urbanLifeEnabled && !internal.noNpcs);
    engine.indoorNpcSystem?.setTimeOfDay(engine.lightingSystem.currentHour);
    engine.indoorNpcSystem?.setEnabled(internal.urbanLifeEnabled && !internal.noNpcs);
    try {
      useUIStore.setState({ railTrainCount: engine.railTransitSystem?.trains.length ?? 0 });
    } catch {}
    engine.syncUrbanV6Systems();
    engine.citizenTripManager?.rebuildTrips();

    if (engine.onBuildingStatsChanged) {
      let totalFootprint = 0;
      for (const b of engine.buildingManager.buildings.values()) {
        totalFootprint += BuildingManager.getBuildingGroundArea(b);
      }
      engine.onBuildingStatsChanged(engine.buildingManager.buildings.size, totalFootprint);
    }
    if (engine.onRoadStatsChanged) {
      engine.onRoadStatsChanged(engine.roadManager.graph.getTotalLengthKm());
    }
    if (engine.onSelectionChanged) engine.onSelectionChanged();
    engine.commandManager.clear();
    return true;
  }
  console.error('[Engine] Failed to load world state:', res.error);
  return false;
}

export async function prewarm2DShadersIfNeededImpl(engine: Engine): Promise<void> {
  const internal = engine as any;
  engine.cancelIdle2DShaderWarmup('explicit_2d_prewarm');
  if (engine.has2DShadersPrewarmed || internal.isDisposed) return;
  const hasRealGl = Boolean(
    typeof window !== 'undefined' &&
    engine.renderer &&
    typeof (engine.renderer as any).getContext === 'function' &&
    (engine.renderer as any).getContext()
  );
  if (!hasRealGl) {
    engine.has2DShadersPrewarmed = true;
    return;
  }

  const yieldFrame = async (): Promise<void> => {
    if (typeof requestAnimationFrame !== 'function') return;
    await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
  };

  internal._isPreloadWarmupActive = true;
  try {
    await yieldFrame();
    const was2D = engine.is2DPlanMode;
    const prevShadowUpdate = engine.renderer.shadowMap.needsUpdate;
    const prevSelectedBldId = engine.buildingManager?.selectedBuildingId ?? null;
    if (prevSelectedBldId && engine.buildingManager) {
      engine.buildingManager.selectBuilding(null);
      engine.buildingManager.flushDirtyChunkBatches();
    }

    engine.set2DPlanMode(true);
    if (engine.buildingManager) {
      engine.buildingManager.updateLOD(
        engine.cameraController.camera.position,
        '2d',
        true,
        false,
        60,
        engine.currentQuality,
        null,
        engine.active2DFloorIndex,
        55.0,
        false,
        null
      );
      for (const bldId of engine.buildingManager.buildings.keys()) {
        const grp = engine.buildingManager.getBuildingGroup(bldId);
        if (!grp) continue;
        const dyn = grp.userData?.dynamicFurnitureGroup || grp.getObjectByName('DynamicFurnitureGroup');
        if (dyn) {
          dyn.visible = true;
          for (const c of dyn.children) c.visible = true;
        }
      }
    }
    engine.renderer.shadowMap.needsUpdate = false;
    engine.renderer.compile(engine.scene, engine.cameraController.orthoCamera);
    engine.renderer.render(engine.scene, engine.cameraController.orthoCamera);
    if (prevSelectedBldId && engine.buildingManager) {
      engine.buildingManager.selectBuilding(prevSelectedBldId);
      engine.renderer.compile(engine.scene, engine.cameraController.orthoCamera);
    }
    await yieldFrame();

    if (!was2D) {
      engine.set2DPlanMode(false);
      if (engine.buildingManager) {
        engine.buildingManager.updateLOD(
          engine.cameraController.camera.position,
          engine.currentCameraMode,
          engine.sectionCutManager.currentMode !== 'none',
          engine.isSubsurfaceLensActive,
          60,
          engine.currentQuality,
          null,
          engine.active2DFloorIndex
        );
      }
    }
    engine.renderer.shadowMap.needsUpdate = prevShadowUpdate;
    engine.last2DSwitchMs = 0;
    engine.has2DShadersPrewarmed = true;
  } catch (err) {
    console.warn('[Engine] 2D shader prewarm warning:', err);
    engine.has2DShadersPrewarmed = true;
  } finally {
    internal._isPreloadWarmupActive = false;
  }
}

export async function loadTitleBackdropImpl(
  engine: Engine,
  options?: {
    savedCityId?: string | null;
    savedCityName?: string | null;
    timeOfDay?: number;
  }
): Promise<{
  mapType: 'saved' | 'simpang_layang';
  mapId: string;
  mapName: string;
  buildingCount: number;
  roadLengthKm: number;
  timeOfDay: number;
  cancelled?: boolean;
}> {
  const internal = engine as any;
  engine.cancelIdle2DShaderWarmup('load_title_backdrop');
  const loadGen = ++internal._worldLoadGeneration;
  const targetHour = options?.timeOfDay ?? 17.25;
  let loadedType: 'saved' | 'simpang_layang' = 'simpang_layang';
  let resolvedId = 'simpang_layang_preset';
  let resolvedName = 'Koridor Simpang Layang Nusantara';
  let loadedOk = false;

  let savedData: CitySaveData | null = null;
  if (options?.savedCityId) {
    try {
      savedData = await IndexedDBStorage.loadMapById(options.savedCityId);
    } catch {
      savedData = null;
    }
  }

  if (internal.isDisposed || loadGen !== internal._worldLoadGeneration) {
    return {
      mapType: loadedType,
      mapId: resolvedId,
      mapName: resolvedName,
      buildingCount: 0,
      roadLengthKm: 0,
      timeOfDay: targetHour,
      cancelled: true,
    };
  }

  engine.riverManager?.clearAll();
  engine.terrain?.resetFlat();
  engine.has2DShadersPrewarmed = false;

  if (savedData && options?.savedCityId) {
    loadedOk = engine.loadWorldState(savedData);
    if (loadedOk) {
      loadedType = 'saved';
      resolvedId = options.savedCityId;
      resolvedName = savedData.cityTitle || options.savedCityName || 'Kota Tersimpan';
    }
  }

  if (!loadedOk && !internal.isDisposed) {
    const presetData = createSimpangLayangMapData();
    engine.loadWorldState(presetData);
    loadedType = 'simpang_layang';
    resolvedId = 'simpang_layang_preset';
    resolvedName = presetData.cityTitle || 'Koridor Simpang Layang Nusantara';
  }

  if (internal.isDisposed || loadGen !== internal._worldLoadGeneration) {
    return {
      mapType: loadedType,
      mapId: resolvedId,
      mapName: resolvedName,
      buildingCount: 0,
      roadLengthKm: 0,
      timeOfDay: targetHour,
      cancelled: true,
    };
  }

  engine.activeCityId = resolvedId;
  engine.hasUnsavedChanges = false;
  engine.titleBackdropLoaded = true;
  engine.titleBackdropCityId = resolvedId;
  engine.titleBackdropMapType = loadedType;

  engine.setWeather('clear', true);
  engine.setTimeOfDay(targetHour, 172);
  engine.clearSelection();
  engine.gridSystem?.setVisible(false);
  engine.lotManager?.updateVisibility('select', false);
  engine.raycastManager?.setCursorVisible(false);

  const focalTarget = new THREE.Vector3(-8, 7, 0);
  if (loadedType === 'saved' && engine.buildingManager.buildings.size > 0) {
    let sx = 0;
    let sz = 0;
    let count = 0;
    for (const b of engine.buildingManager.buildings.values()) {
      sx += b.position.x;
      sz += b.position.z;
      count++;
    }
    if (count > 0) {
      focalTarget.set(sx / count, 5, sz / count);
    }
  }

  const heroDist = loadedType === 'simpang_layang' ? 138 : 120;
  const heroPolar = (67 * Math.PI) / 180;
  const heroAzimuth = 0.64;
  engine.cameraController.setTitleAttractView(focalTarget, heroDist, heroAzimuth, heroPolar, true);

  await engine.preloadAndWarmupWorld(undefined, {
    skip2DPlanPrecompile: true,
    warmupFrameCount: 1,
  });

  if (internal.isDisposed || loadGen !== internal._worldLoadGeneration) {
    return {
      mapType: loadedType,
      mapId: resolvedId,
      mapName: resolvedName,
      buildingCount: 0,
      roadLengthKm: 0,
      timeOfDay: targetHour,
      cancelled: true,
    };
  }

  engine.lotManager?.updateVisibility('select', false);
  engine.gridSystem?.setVisible(false);
  engine.lightingSystem?.markShadowsDirty();

  // Arscity v14.0: Begin progressive <= 4ms idle 2D Denah shader warmup during attract-orbit frames
  if (!engine.has2DShadersPrewarmed && engine.cameraController.isTitleAttractMode) {
    engine.startIdle2DShaderWarmup();
  }

  return {
    mapType: loadedType,
    mapId: resolvedId,
    mapName: resolvedName,
    buildingCount: engine.buildingManager.buildings.size,
    roadLengthKm: engine.roadManager.graph.getTotalLengthKm(),
    timeOfDay: targetHour,
  };
}

export function enterGameplayFromTitleBackdropImpl(engine: Engine): void {
  const internal = engine as any;
  engine.cancelIdle2DShaderWarmup('enter_gameplay');
  internal._worldLoadGeneration++;
  const uiState = useUIStore.getState();
  engine.gridSystem?.setVisible(Boolean(uiState.gridVisible));
  engine.lotManager?.updateVisibility('select', Boolean(uiState.showLotOverlays), null);
  engine.setActiveTool('select');
  engine.clearSelection();
  const target =
    engine.titleBackdropMapType === 'simpang_layang'
      ? new THREE.Vector3(0, 4, 0)
      : new THREE.Vector3(engine.cameraController.target.x, 0, engine.cameraController.target.z);
  const gameplayDist =
    engine.titleBackdropMapType === 'simpang_layang'
      ? 158
      : engine.titleBackdropMapType === 'malioboro'
        ? 145
        : 108;
  const gameplayPolar = (48 * Math.PI) / 180;
  engine.cameraController.transitionFromTitleToGameplay(target, gameplayDist, gameplayPolar);
  engine.lightingSystem?.markShadowsDirty();
}

export function enterTitleAttractFromCurrentWorldImpl(engine: Engine): {
  id: string;
  name: string;
  mapType: 'saved' | 'simpang_layang' | 'malioboro' | 'empty';
  buildingCount: number;
  roadLengthKm: number;
  timeOfDay: number;
} {
  const internal = engine as any;
  internal._worldLoadGeneration++;
  engine.clearSelection();
  engine.setCameraMode('orbit');
  engine.gridSystem?.setVisible(false);
  engine.lotManager?.updateVisibility('select', false);
  engine.raycastManager?.setCursorVisible(false);
  const curTarget = engine.cameraController.target.clone();
  curTarget.y = Math.max(4, curTarget.y);
  engine.cameraController.setTitleAttractView(
    curTarget,
    THREE.MathUtils.clamp(engine.cameraController.distance, 105, 165),
    engine.cameraController.azimuth,
    (62 * Math.PI) / 180,
    false
  );

  const uiState = useUIStore.getState();
  const resolvedId = engine.activeCityId || uiState.activeMapId || 'simpang_layang_preset';
  const inferredType: 'saved' | 'simpang_layang' | 'malioboro' | 'empty' =
    resolvedId === 'simpang_layang_preset'
      ? 'simpang_layang'
      : resolvedId === 'malioboro_preset'
        ? 'malioboro'
        : resolvedId === 'empty_map'
          ? 'empty'
          : 'saved';
  const resolvedName =
    uiState.activeMapName ||
    (inferredType === 'simpang_layang'
      ? 'Koridor Simpang Layang Nusantara'
      : inferredType === 'malioboro'
        ? 'Koridor Malioboro Yogyakarta'
        : inferredType === 'empty'
          ? 'Lahan Kosong Standar'
          : 'Kota Tersimpan');

  engine.titleBackdropLoaded = true;
  engine.titleBackdropCityId = resolvedId;
  engine.titleBackdropMapType = inferredType;

  const liveSummary = {
    id: resolvedId,
    name: resolvedName,
    mapType: inferredType,
    buildingCount: engine.buildingManager.buildings.size,
    roadLengthKm: engine.roadManager.graph.getTotalLengthKm(),
    isFallbackPreset: inferredType === 'simpang_layang',
  };
  const liveHour = engine.lightingSystem?.currentHour ?? uiState.timeOfDay ?? 17.25;
  try {
    useUIStore.setState({
      cameraMode: 'orbit',
      timeOfDay: liveHour,
    });
    uiState.setTitleBackdropSummary(liveSummary, true);
  } catch {}

  if (!engine.has2DShadersPrewarmed) {
    engine.startIdle2DShaderWarmup();
  }

  return {
    ...liveSummary,
    timeOfDay: liveHour,
  };
}

export async function loadMapImpl(
  engine: Engine,
  mapType: 'empty' | 'malioboro' | 'simpang_layang' | 'saved',
  mapId?: string,
  customData?: CitySaveData
): Promise<boolean> {
  const internal = engine as any;
  engine.cancelIdle2DShaderWarmup('load_map');
  internal._worldLoadGeneration++;
  engine.cameraController.isTitleAttractMode = false;
  engine.titleBackdropLoaded = false;
  engine.titleBackdropCityId = null;
  engine.titleBackdropMapType = null;
  try {
    engine.gridSystem?.setVisible(Boolean(useUIStore.getState().gridVisible));
  } catch {}
  const resolvedId =
    mapId ||
    (mapType === 'malioboro'
      ? 'malioboro_preset'
      : mapType === 'simpang_layang'
        ? 'simpang_layang_preset'
        : mapType === 'empty'
          ? 'empty_map'
          : 'saved_map');
  engine.activeCityId = resolvedId;
  engine.hasUnsavedChanges = false;
  if (mapType === 'empty') {
    engine.clearCurrentWorld();
    engine.riverManager?.clearAll();
    engine.terrain?.resetFlat();
    engine.setTimeOfDay(9.0, 172);
    engine.setWeather('clear', true);
    engine.cameraController.resetCamera();
    engine.cameraController.focusAt(new THREE.Vector3(0, 0, 0), 75);
    await engine.preloadAndWarmupWorld();
    return true;
  }

  if (mapType === 'malioboro') {
    engine.riverManager?.clearAll();
    engine.terrain?.resetFlat();
    const data = createMalioboroMapData();
    const success = engine.loadWorldState(data);
    if (success) {
      engine.cameraController.focusAt(new THREE.Vector3(0, 0, 0), 160);
      engine.setTimeOfDay(16.25, 172);
      engine.buildingManager.selectBuilding('bld_joglo_yogyakarta');
      if (engine.onSelectionChanged) engine.onSelectionChanged();
      await engine.preloadAndWarmupWorld();
    }
    return success;
  }

  if (mapType === 'simpang_layang') {
    engine.riverManager?.clearAll();
    engine.terrain?.resetFlat();
    const data = createSimpangLayangMapData();
    const success = engine.loadWorldState(data);
    if (success) {
      engine.cameraController.focusAt(new THREE.Vector3(0, 6, 0), 175);
      engine.setTimeOfDay(16.25, 172);
      if (engine.onSelectionChanged) engine.onSelectionChanged();
      await engine.preloadAndWarmupWorld();
    }
    return success;
  }

  if (mapType === 'saved') {
    let data: CitySaveData | null = customData || null;
    if (!data && mapId) {
      data = await IndexedDBStorage.loadMapById(mapId);
    }
    if (!data) {
      console.error(`[Engine] Could not find saved map with id: ${mapId}`);
      return false;
    }
    engine.riverManager?.clearAll();
    engine.terrain?.resetFlat();
    const success = engine.loadWorldState(data);
    if (success) {
      engine.cameraController.focusAt(new THREE.Vector3(0, 0, 0), 90);
      await engine.preloadAndWarmupWorld();
    }
    return success;
  }

  return false;
}

export async function initializeCustomMapImpl(engine: Engine, config: CustomMapConfig): Promise<boolean> {
  const internal = engine as any;
  engine.cancelIdle2DShaderWarmup('initialize_custom_map');
  internal._worldLoadGeneration++;
  engine.cameraController.isTitleAttractMode = false;
  engine.titleBackdropLoaded = false;
  engine.titleBackdropCityId = null;
  engine.titleBackdropMapType = null;
  try {
    engine.gridSystem?.setVisible(Boolean(useUIStore.getState().gridVisible));
  } catch {}

  engine.clearCurrentWorld();
  if (engine.riverManager && typeof engine.riverManager.clearAll === 'function') {
    engine.riverManager.clearAll();
  }
  const targetMapSize = Math.min(2000, Math.max(400, Math.round(config.mapSize ?? 400)));
  const presetSpec = getMapSizePreset(targetMapSize);
  if (engine.terrain) {
    if (engine.terrain.size !== targetMapSize) {
      engine.terrain.segments = presetSpec.recommendedSegments;
      engine.terrain.resize(targetMapSize);
    }
    if (typeof engine.terrain.resetFlat === 'function') {
      engine.terrain.resetFlat();
    }
  }
  engine.gridSystem?.resize(targetMapSize);
  engine.cameraController?.setWorldBounds(targetMapSize);
  engine.lightingSystem?.setCameraAnchoredShadowMode(engine.currentCameraMode, targetMapSize);
  engine.setGameMode(config.gameMode ?? 'simulation');
  try {
    useUIStore.setState({
      mapSize: targetMapSize,
      gameMode: engine.gameMode,
      activeGeographicPreset: config.geographicPreset ?? 'mainland',
    });
  } catch {}

  const topoMode = normalizeTopographyMode(config.topography);
  const riverMode = resolveRiverMode(config);
  const riverWidth = Math.max(8, Math.min(36, config.riverWidth ?? 18));
  const riverAngleDeg = config.riverAngleDeg ?? 20;
  const hillHeight = Math.max(4, Math.min(24, config.hillHeight ?? 12));
  const riverSpan = Math.round(targetMapSize * 0.4375);

  const riverCurves2D = riverMode !== 'none'
    ? computeRiverCurves(riverMode, riverAngleDeg, riverSpan)
    : [];

  if (config.geographicPreset && config.geographicPreset !== 'mainland' && engine.terrain) {
    engine.terrain.applyGeographicPresetInGame(config.geographicPreset, {
      preserveBuiltAreas: false,
      riverManager: engine.riverManager,
    });
  } else if (topoMode === 'hills' && engine.terrain) {
    if (typeof engine.terrain.generateHillsWithHeight === 'function') {
      engine.terrain.generateHillsWithHeight(hillHeight);
    } else if (typeof engine.terrain.generateNaturalPerimeterHills === 'function') {
      engine.terrain.generateNaturalPerimeterHills();
    }
  } else if (topoMode === 'river_valley' && engine.terrain && typeof engine.terrain.generateRiverValleySlope === 'function') {
    engine.terrain.generateRiverValleySlope(riverCurves2D.map((c) => c.points));
  }

  let riverCurves: THREE.Vector3[][] = [];
  if (riverCurves2D.length > 0 && engine.terrain) {
    if (typeof engine.terrain.generateCustomRiverChannels === 'function') {
      riverCurves = engine.terrain.generateCustomRiverChannels(
        riverCurves2D.map((c) => c.points),
        riverWidth,
        riverMode === 'confluence'
      );
    } else if (typeof engine.terrain.generateTropicalRiverValley === 'function') {
      riverCurves = [engine.terrain.generateTropicalRiverValley()];
    }
  }

  const presetCityData = createCustomMapCityData(config);
  if (presetCityData) {
    engine.loadWorldState(presetCityData);
  }

  if (riverCurves.length > 0 && engine.roadManager) {
    engine.roadManager.rebuildAll();
  }

  if (
    (config.topography && config.topography !== 'flat_plain') ||
    (config.geographicPreset && config.geographicPreset !== 'mainland') ||
    riverCurves.length > 0
  ) {
    for (const bld of engine.buildingManager.buildings.values()) {
      bld.userData = { ...(bld.userData || {}) };
      const gradeRes = engine.buildingManager.gradeTerrainForBuilding(bld);
      bld.position.y = gradeRes.targetY;
      bld.userData.gradedTerrace = true;
      bld.userData.terraceTargetY = gradeRes.targetY;
      bld.foundationSkirtDepth = undefined;
      engine.buildingManager.updateBuilding(bld);
    }
    engine.roadManager?.rebuildAll();
    engine.buildingManager.updateAllEntranceWalkways();
    engine.lotManager?.evaluateAllLots();
  }

  const treePercent = resolveTreeDensityPercent(config);
  if (treePercent <= 0) {
    if (config.layoutTemplate === 'blank_canvas') {
      engine.landscapeManager.clearAll();
    }
  } else {
    const targetTreeCount = Math.round((treePercent / 100) * 85);
    const treeSpecies: LandscapeType[] = [
      'shade_tree',
      'tree_tabebuya_pink',
      'tree_tabebuya_gold',
      'tree_flamboyan',
      'tree_asam_jawa',
    ];
    const candidates = generateDeterministicTreeCandidates(targetTreeCount, 125);
    let seeded = 0;
    for (const cand of candidates) {
      if (seeded >= targetTreeCount) break;
      const { x: tx, z: tz, rotY, scale } = cand;
      const canopyRadius = 3.0 * scale;

      const elev = engine.terrain ? engine.terrain.getHeightAt(tx, tz) : 0;
      const isCoastalGeo =
        config.geographicPreset === 'coastal_beach' ||
        config.geographicPreset === 'island' ||
        config.geographicPreset === 'archipelago' ||
        config.geographicPreset === 'caldera_lake';
      const minDryElev = isCoastalGeo ? 0.30 : -0.15;
      if (engine.terrain) {
        if (elev < minDryElev) continue;
        if (
          typeof (engine.terrain as any).isPointInLakeWater === 'function' &&
          (engine.terrain as any).isPointInLakeWater(tx, tz, 1.0)
        ) {
          continue;
        }
        if (engine.riverManager && typeof engine.riverManager.isPointInRiver === 'function' && engine.riverManager.isPointInRiver(tx, tz)) {
          continue;
        }
      }

      if (engine.roadManager && typeof engine.roadManager.getNearestRoadSample === 'function') {
        const sample = engine.roadManager.getNearestRoadSample(new THREE.Vector2(tx, tz));
        if (sample && sample.distance < sample.corridorHalfWidth + 2.5) {
          continue;
        }
      }

      if (engine.buildingManager) {
        if (engine.buildingManager.getBuildingAtPosition(tx, tz)) continue;
        const canopyClearance = Math.max(3.8, canopyRadius + 0.85);
        let tooCloseToBuilding = false;
        for (const bld of engine.buildingManager.buildings.values()) {
          const dx = tx - bld.position.x;
          const dz = tz - bld.position.z;
          const rot = bld.rotationY || 0;
          const cosR = Math.cos(rot);
          const sinR = Math.sin(rot);
          const lx = dx * cosR - dz * sinR;
          const lz = dx * sinR + dz * cosR;
          if (
            Math.abs(lx) <= (bld.width || 10) * 0.5 + canopyClearance &&
            Math.abs(lz) <= (bld.length || 10) * 0.5 + canopyClearance
          ) {
            tooCloseToBuilding = true;
            break;
          }
        }
        if (tooCloseToBuilding) continue;
      }

      const species = treeSpecies[seeded % treeSpecies.length];
      engine.landscapeManager.addItem(
        {
          id: `custom_tree_${seeded}_${Date.now()}`,
          type: species,
          position: new THREE.Vector3(tx, elev, tz),
          rotationY: rotY,
          radius: canopyRadius,
        },
        { skipAnimation: true }
      );
      seeded++;
    }
  }

  if (engine.landscapeManager && engine.terrain) {
    engine.landscapeManager.resnapAllPropsToTerrain(engine.terrain, engine.roadManager);
  }

  if (engine.onBuildingStatsChanged) {
    let totalFootprint = 0;
    for (const b of engine.buildingManager.buildings.values()) {
      totalFootprint += BuildingManager.getBuildingGroundArea(b);
    }
    engine.onBuildingStatsChanged(engine.buildingManager.buildings.size, totalFootprint);
  }
  if (engine.onRoadStatsChanged) {
    engine.onRoadStatsChanged(engine.roadManager.graph.getTotalLengthKm());
  }

  const startTime = typeof config.startTime === 'number' ? config.startTime : 8.5;
  engine.setTimeOfDay(startTime, 172);
  engine.setWeather('clear', true);
  engine.ambientTrafficSystem?.rebuildAgents();
  engine.ambientPedestrianSystem?.rebuildAgents();
  engine.ambientCyclistSystem?.rebuildAgents();
  engine.ambientTrafficSystem?.setTimeOfDay(startTime);
  engine.ambientCyclistSystem?.setTimeOfDay(startTime);
  engine.ambientTrafficSystem?.setEnabled(internal.urbanLifeEnabled && !internal.noVehicles);
  engine.ambientCyclistSystem?.setEnabled(internal.urbanLifeEnabled && !internal.noVehicles);
  engine.ambientPedestrianSystem?.setEnabled(internal.urbanLifeEnabled && !internal.noNpcs);
  engine.indoorNpcSystem?.setTimeOfDay(startTime);
  engine.indoorNpcSystem?.setEnabled(internal.urbanLifeEnabled && !internal.noNpcs);
  engine.syncLotParkedVehicles();

  engine.cameraController.resetCamera();
  engine.cameraController.focusAt(new THREE.Vector3(0, 0, 0), 120);
  await engine.preloadAndWarmupWorld();

  try {
    const currentCityData = CitySerializer.serialize(engine);
    currentCityData.cityTitle = config.cityName || 'Kota Tropis Nusantara';
    const mapId = `custom_map_${Date.now()}`;
    await IndexedDBStorage.saveMapById(mapId, currentCityData.cityTitle, currentCityData);
    engine.activeCityId = mapId;
    engine.hasUnsavedChanges = false;
    try {
      useUIStore.getState().setActiveCityId(mapId);
      useUIStore.getState().setActiveMap(mapId, currentCityData.cityTitle);
      useUIStore.getState().setHasUnsavedChanges(false);
    } catch {}
    localStorage.setItem('arscity_last_custom_map_config', JSON.stringify(config));
    localStorage.setItem('arscity_current_active_map_id', mapId);
  } catch (err) {
    console.warn('[Engine] Failed to persist initial custom map to IndexedDB:', err);
  }

  return true;
}
