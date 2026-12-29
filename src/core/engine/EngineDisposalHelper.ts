import * as THREE from 'three';
import { InteriorInteractiveSystem } from '../../buildings/InteriorInteractiveSystem';
import { MaterialLibrary } from '../../materials/MaterialLibrary';
import { useUIStore } from '../../ui/state/useUIStore';
import type { Engine } from './Engine';

export interface SceneGpuResourceAudit {
  geometryCount: number;
  textureCount: number;
  materialCount: number;
  meshCount: number;
  geometryUuids: Set<string>;
  textureUuids: Set<string>;
}

export interface WorldClearDisposalReport {
  disposedOrphanGeometries: number;
  disposedOrphanMaterials: number;
  disposedOrphanTextures: number;
  clearedViolationTimers: number;
}

const MATERIAL_TEXTURE_SLOTS = [
  'map',
  'normalMap',
  'roughnessMap',
  'metalnessMap',
  'aoMap',
  'bumpMap',
  'emissiveMap',
  'alphaMap',
  'displacementMap',
  'lightMap',
  'clearcoatMap',
  'clearcoatNormalMap',
  'clearcoatRoughnessMap',
  'specularMap',
] as const;

function collectTexturesFromMaterial(mat: THREE.Material, out: Set<THREE.Texture>): void {
  const rec = mat as unknown as Record<string, unknown>;
  for (let i = 0; i < MATERIAL_TEXTURE_SLOTS.length; i++) {
    const val = rec[MATERIAL_TEXTURE_SLOTS[i]];
    if (val && (val as THREE.Texture).isTexture) {
      out.add(val as THREE.Texture);
    }
  }
  const uniforms = (mat as THREE.ShaderMaterial).uniforms;
  if (uniforms) {
    for (const key in uniforms) {
      const uVal = uniforms[key]?.value;
      if (uVal && (uVal as THREE.Texture).isTexture) {
        out.add(uVal as THREE.Texture);
      }
    }
  }
}

/**
 * Counts unique active geometries, materials, textures, and renderable meshes attached to a
 * Three.js Object3D hierarchy. Useful for deterministic GPU memory leak audits across map reloads.
 */
export function auditSceneGpuResources(root: THREE.Object3D): SceneGpuResourceAudit {
  const geomUuids = new Set<string>();
  const matUuids = new Set<string>();
  const texSet = new Set<THREE.Texture>();
  let meshCount = 0;

  root.traverse((obj) => {
    const anyObj = obj as any;
    if (anyObj.isMesh || anyObj.isLine || anyObj.isPoints || anyObj.isSprite) {
      meshCount++;
    }
    const geo = anyObj.geometry as THREE.BufferGeometry | undefined;
    if (geo && typeof geo.uuid === 'string') {
      geomUuids.add(geo.uuid);
    }
    const mat = anyObj.material as THREE.Material | THREE.Material[] | undefined;
    if (Array.isArray(mat)) {
      for (let i = 0; i < mat.length; i++) {
        const m = mat[i];
        if (!m) continue;
        matUuids.add(m.uuid);
        collectTexturesFromMaterial(m, texSet);
      }
    } else if (mat) {
      matUuids.add(mat.uuid);
      collectTexturesFromMaterial(mat, texSet);
    }
  });

  const texUuids = new Set<string>();
  for (const t of texSet) {
    texUuids.add(t.uuid);
  }

  return {
    geometryCount: geomUuids.size,
    textureCount: texUuids.size,
    materialCount: matUuids.size,
    meshCount,
    geometryUuids: geomUuids,
    textureUuids: texUuids,
  };
}

/**
 * Returns true if `tex` is a shared/library PBR texture (or shares a `THREE.Source` with one)
 * and MUST NEVER be disposed during world reset / orphan mesh sweeps.
 */
export function isProtectedLibraryOrSharedTexture(
  tex: THREE.Texture | null | undefined,
  libraryTextures?: ReadonlySet<THREE.Texture>,
  librarySources?: ReadonlySet<THREE.Source>
): boolean {
  if (!tex) return true;
  const ud = tex.userData;
  if (
    ud?.isSharedTexture ||
    ud?.sourceUrl ||
    ud?.realLoaded ||
    ud?.decodedViaImageBitmap ||
    ud?.isInstantPlaceholder ||
    ud?.bitmapClosed ||
    ud?.isLibraryTexture ||
    typeof ud?.uploadedSourceVersion === 'number'
  ) {
    return true;
  }
  if (typeof ImageBitmap !== 'undefined' && tex.image instanceof ImageBitmap) {
    return true;
  }
  if (libraryTextures && libraryTextures.has(tex)) {
    return true;
  }
  if (librarySources && tex.source && librarySources.has(tex.source)) {
    return true;
  }
  return false;
}

function collectMaterialLibraryProtectedSets(): {
  textures: Set<THREE.Texture>;
  sources: Set<THREE.Source>;
} {
  const textures = new Set<THREE.Texture>();
  const sources = new Set<THREE.Source>();
  try {
    const matLib = MaterialLibrary.getInstance() as any;
    const cache = matLib?.textureCache as Map<string, THREE.Texture> | undefined;
    if (cache && typeof cache.values === 'function') {
      for (const tex of cache.values()) {
        if (!tex) continue;
        textures.add(tex);
        if (tex.source) sources.add(tex.source);
      }
    }
  } catch {}
  return { textures, sources };
}

/**
 * Safely disposes all non-shared GPU geometries, materials, and exclusive textures under a container
 * and detaches its direct children. Shared MaterialLibrary entries, library PBR textures (and their
 * clones/sources), or materials marked `userData.isSharedMaterial === true` are preserved intact.
 */
export function sweepOrphanChildrenResources(
  container: THREE.Object3D | null | undefined,
  options?: { preserveChildrenNamed?: Set<string> }
): { geometries: number; materials: number; textures: number } {
  if (!container || container.children.length === 0) {
    return { geometries: 0, materials: 0, textures: 0 };
  }

  const preserve = options?.preserveChildrenNamed;
  const disposedGeos = new Set<THREE.BufferGeometry>();
  const disposedMats = new Set<THREE.Material>();
  const disposedTexs = new Set<THREE.Texture>();
  const { textures: libraryTextures, sources: librarySources } = collectMaterialLibraryProtectedSets();

  const childrenSnapshot = [...container.children];
  for (let i = 0; i < childrenSnapshot.length; i++) {
    const child = childrenSnapshot[i];
    if (preserve && child.name && preserve.has(child.name)) continue;

    child.traverse((node) => {
      const anyNode = node as any;
      if (typeof anyNode.dispose === 'function' && anyNode.isBatchedMesh) {
        anyNode.dispose();
      }
      const geo = anyNode.geometry as THREE.BufferGeometry | undefined;
      if (geo && !geo.userData?.isSharedGeometry && !disposedGeos.has(geo)) {
        geo.dispose();
        disposedGeos.add(geo);
      }
      const mat = anyNode.material as THREE.Material | THREE.Material[] | undefined;
      const matList = Array.isArray(mat) ? mat : mat ? [mat] : [];
      for (let mIdx = 0; mIdx < matList.length; mIdx++) {
        const m = matList[mIdx];
        if (!m || m.userData?.isSharedMaterial || disposedMats.has(m)) continue;
        // Only dispose per-instance / exclusive textures — NEVER dispose shared/MaterialLibrary textures!
        const textures = new Set<THREE.Texture>();
        collectTexturesFromMaterial(m, textures);
        for (const tex of textures) {
          if (
            !isProtectedLibraryOrSharedTexture(tex, libraryTextures, librarySources) &&
            (tex.userData?.isExclusiveTexture === true || (tex as THREE.CanvasTexture).isCanvasTexture === true) &&
            !disposedTexs.has(tex)
          ) {
            tex.dispose();
            disposedTexs.add(tex);
          }
        }
        if (m.userData?.isSharedMaterial === false || (m as THREE.SpriteMaterial).isSpriteMaterial) {
          m.dispose();
          disposedMats.add(m);
        }
      }
    });

    container.remove(child);
  }

  return {
    geometries: disposedGeos.size,
    materials: disposedMats.size,
    textures: disposedTexs.size,
  };
}

/**
 * Leak-Free World Reset (`Engine.clearCurrentWorld()` implementation):
 * Clears every world entity manager, overlay, interactive indoor registry, active timer,
 * and sweeps any residual orphaned geometries/textures so repeated map loads leak 0 GPU resources.
 */
export function clearCurrentWorldResources(engine: Engine): WorldClearDisposalReport {
  // 0. Cancel idle 2D shader warmup & clear active violation highlight intervals
  engine.idle2DWarmupScheduler?.cancel('clear_world');
  const clearedViolationTimers = engine.clearActiveViolationHighlights();

  // Restore any Maquette material overrides BEFORE disposing world meshes so no stale mesh/material refs remain
  if (engine.currentMaquetteLens !== 'none') {
    engine.setMaquetteDataLens('none');
  }

  // Clear active construction & spring animations
  engine.constructionAnimator.clear();
  engine.springAnimator.clear();

  // 1. Clear Command history
  engine.commandManager.clear();

  // 2. Deselect active entities & clear interactive gizmos/highlights
  engine.roadManager.selectEdge(null);
  engine.roadManager.selectNode(null);
  engine.buildingManager.selectBuilding(null);
  engine.lotManager.selectLot(null);
  engine.citizenTripManager?.clearSelection();
  engine.stopFollowingTrain();
  engine.spatialHighlighter?.hideHover();
  engine.spatialHighlighter?.hideGsbGuideline();

  // 2b. Reset FirstPerson transient visuals/caches cleanly if present
  if (engine.firstPersonController) {
    if (engine.firstPersonController.isDrivingMode) {
      engine.firstPersonController.exitVehicle(false);
    }
    if (engine.firstPersonController.isRidingTrain) {
      engine.firstPersonController.exitTrain();
    }
    if (engine.firstPersonController.isRidingBrtBus) {
      engine.firstPersonController.exitBrtBus();
    }
    engine.firstPersonController.clearGhostPreview();
    engine.firstPersonController.clearLaserMeasure();
    engine.firstPersonController.invalidateRoomMetricsCache();
  }

  // 3. Clear interactive indoor registry & all analysis/annotation overlays (prevents CanvasTexture & BufferGeometry leaks!)
  InteriorInteractiveSystem.getInstance().clearAll();
  engine.floorPlanAnnotationOverlay?.clear();
  engine.runoffOverlay?.clear();
  engine.cityScoreOverlay?.clear();
  engine.solarAnalyzer?.setHeatmapVisible(false);
  engine.ventilationAnalyzer?.clearVisuals();
  engine.volumetricSunbeamSystem?.hideAll();
  engine.underlayPlanManager?.disposeMesh();
  engine.floodSimulationSystem?.clearWater();
  if (engine.dataOverlayManager && engine.dataOverlayManager.getActiveLens() !== 'none') {
    engine.setDataLens('none');
  }

  // 4. Clear and dispose simulation & world managers
  engine.ambientTrafficSystem?.clearAll();
  engine.ambientCyclistSystem?.clearAll();
  engine.ambientPedestrianSystem?.clearAll();
  engine.indoorNpcSystem?.clearAll();
  engine.railTransitSystem?.clearAll();
  engine.trafficSignalSystem?.rebuildFromGraph(null);
  engine.transitWalkabilitySystem?.clearManualStops();
  engine.transitWalkabilitySystem?.rebuildTransitNetwork(null, null, null, engine.terrain);
  engine.brtTransitManager?.rebuildFromTransitSystem(
    engine.transitWalkabilitySystem,
    null,
    engine.terrain,
    engine.ambientTrafficSystem,
    engine.ambientPedestrianSystem
  );
  engine.cityEventManager?.clearAll();
  engine.chronoUrbanismSystem?.rebuildForWorld({
    roadManager: null,
    buildingManager: null,
    landscapeManager: null,
    transitSystem: null,
    terrain: engine.terrain,
  });
  engine.venturiWindCorridorSystem?.clear();
  engine.splashParticlePool?.clear();
  engine.subsurfaceUtilityManager?.rebuildFromRoadNetwork(null, engine.terrain);
  engine.marineAndSkyEcosystem?.rebuildFromWorld(null, null);

  engine.buildingManager.clearAll();
  engine.roadManager.clearAll();
  engine.lotManager.clearAll();
  engine.landscapeManager.clearAll();
  engine.riverManager?.clearAll();

  // 4b. Sweep any orphaned children left inside world entity master groups
  let orphanGeos = 0;
  let orphanMats = 0;
  let orphanTexs = 0;
  const worldGroups: Array<THREE.Object3D | undefined> = [
    engine.buildingManager?.masterGroup,
    engine.roadManager?.masterGroup,
    engine.lotManager?.masterGroup,
    engine.landscapeManager?.masterGroup,
    engine.riverManager?.masterGroup,
  ];
  const preserveSharedPoolNames = new Set([
    'RoadPropsInstancedBatcher',
    'LotFenceInstancedBatcher',
    'LandscapeInstancedBatcher',
  ]);
  for (let i = 0; i < worldGroups.length; i++) {
    const res = sweepOrphanChildrenResources(worldGroups[i], {
      preserveChildrenNamed: preserveSharedPoolNames,
    });
    orphanGeos += res.geometries;
    orphanMats += res.materials;
    orphanTexs += res.textures;
  }

  try {
    useUIStore.setState({ railTrainCount: 0 });
  } catch {}

  // 5. Reset Raycast & Spatial Hash Grid
  engine.raycastManager.clearSpatialGrid();

  // 6. Cancel active drawing tools
  engine.roadTool.cancelDrawing();
  engine.railTool?.cancelDrawing();
  engine.footprintTool.cancelDrawing();
  engine.measurementTool.clearAll();
  engine.riverTool?.cancel();

  // 7. Reset Walk Mode if enabled
  if (engine.cameraController.isWalkMode) {
    engine.cameraController.setWalkMode(false);
  }

  // 8. Re-evaluate metrics
  if (engine.onSelectionChanged) engine.onSelectionChanged();
  if (engine.onBuildingStatsChanged) engine.onBuildingStatsChanged(0, 0);
  if (engine.onRoadStatsChanged) engine.onRoadStatsChanged(0);

  return {
    disposedOrphanGeometries: orphanGeos,
    disposedOrphanMaterials: orphanMats,
    disposedOrphanTextures: orphanTexs,
    clearedViolationTimers,
  };
}

/**
 * Full Engine teardown (`Engine.dispose()` implementation):
 * Guarantees zero leaked WebGLRenderTargets, geometries, textures, timers, or DOM listeners.
 */
export function disposeEngineResources(engine: Engine): void {
  const internal = engine as any;
  internal.isDisposed = true;
  engine.idle2DWarmupScheduler?.cancel('dispose');
  engine.clearActiveViolationHighlights();

  if (internal.uiInteractionDebounceTimer !== null) {
    if (typeof window !== 'undefined') {
      window.clearTimeout(internal.uiInteractionDebounceTimer);
    }
    internal.uiInteractionDebounceTimer = null;
  }

  internal.unsubscribeDesktopModsHotReload?.();
  internal.unsubscribeDesktopModsHotReload = null;
  engine.stop();
  engine.setMaquetteDataLens('none');

  engine.renderer.domElement.removeEventListener('click', internal.onCanvasClick);
  engine.renderer.domElement.removeEventListener('pointerdown', internal.onCanvasPointerDown);
  if (typeof window !== 'undefined') {
    window.removeEventListener('pointerup', internal.onCanvasPointerUp);
    window.removeEventListener('pointercancel', internal.onWindowPointerCancel);
    window.removeEventListener('blur', internal.onWindowPointerCancel);
    window.removeEventListener('keydown', internal.onWindowKeyDown);
    window.removeEventListener('resize', engine.handleResize);
  }
  engine.renderer.domElement.removeEventListener('webglcontextlost', internal.onContextLost);
  engine.renderer.domElement.removeEventListener('webglcontextrestored', internal.onContextRestored);

  // Dispose walkthrough & drone controllers (prevents leaked event listeners, avatar, skidmarks, headlight!)
  engine.firstPersonController?.dispose();
  engine.cinematicDroneController?.stopTour();
  engine.cinematicDroneController?.stopVideoRecording();
  InteriorInteractiveSystem.getInstance().clearAll();

  engine.postProcessingManager.dispose();
  engine.planarReflectionPass.dispose();
  engine.measurementTool.dispose();
  engine.demolishTool.dispose();
  engine.terraformTool.dispose();
  engine.riverTool.dispose();
  engine.riverManager.dispose();
  engine.floorPlanAnnotationOverlay.dispose();
  engine.runoffOverlay.dispose();
  engine.cityScoreOverlay.dispose();
  engine.underlayPlanManager.dispose();
  engine.sectionCutManager.dispose();
  engine.ventilationAnalyzer.dispose();
  engine.solarAnalyzer.dispose();
  engine.landscapeTool.dispose();
  engine.landscapeManager.dispose();
  engine.ambientTrafficSystem?.dispose();
  engine.ambientCyclistSystem?.dispose();
  engine.ambientPedestrianSystem?.dispose();
  engine.indoorNpcSystem?.dispose();
  engine.maquetteModeController?.dispose();
  engine.floodSimulationSystem?.dispose();
  engine.splashParticlePool?.dispose();
  engine.venturiWindCorridorSystem?.dispose();
  engine.volumetricSunbeamSystem?.dispose();
  engine.chronoUrbanismSystem?.dispose();
  engine.cityEventManager?.dispose();
  engine.trafficSignalSystem?.dispose();
  engine.brtTransitManager?.dispose();
  engine.railTool?.dispose();
  engine.railTransitSystem?.dispose();
  engine.citizenTripManager?.dispose();
  engine.transitWalkabilitySystem?.dispose();
  engine.subsurfaceUtilityManager?.dispose();
  engine.marineAndSkyEcosystem?.dispose();
  engine.dataOverlayManager?.dispose();
  engine.zoneTool.dispose();
  engine.lotManager.dispose();
  engine.footprintTool.dispose();
  engine.buildingTool.dispose();
  engine.buildingManager.dispose();
  engine.roadTool.dispose();
  engine.roadManager.dispose();
  engine.raycastManager.dispose();
  engine.gridSystem.dispose();
  engine.terrain.dispose();
  engine.lightingSystem.dispose();
  engine.weatherSystem.dispose();
  engine.cameraController.dispose();
  engine.buildingGizmoManager.dispose();
  engine.spatialHighlighter.dispose();
  engine.sunPathVisualizer.dispose();
  engine.springAnimator.clear();
  engine.constructionAnimator.clear();

  engine.renderer.dispose();
  if (engine.renderer.domElement.parentElement) {
    engine.renderer.domElement.parentElement.removeChild(engine.renderer.domElement);
  }
}
