import * as THREE from 'three';
import { computeTrueSolarDirection } from './LightingSystem';
import { type RainBuildingOccluder } from '../../world/WeatherSystem';
import { RoadMaterialHelper } from '../../roads/RoadMaterialHelper';
import { MaterialLibrary } from '../../materials/MaterialLibrary';
import { updateWindTime } from '../../materials/WindShader';
import { GRAPHICS_PRESETS } from './GraphicsPresets';
import { isScooterArchetype } from '../../simulation/ProceduralVehicleBuilder';
import { spatialAudio } from '../../audio/SpatialAudioSystem';
import { proceduralAudio } from '../../audio/ProceduralAudio';
import { RoadPropPlacer } from '../../roads/RoadPropPlacer';
import { acousticAnalyzer } from '../../analysis/AcousticAnalyzer';
import { InteriorInteractiveSystem } from '../../buildings/InteriorInteractiveSystem';
import { useUIStore } from '../../ui/state/useUIStore';
import { IdleShaderWarmupScheduler } from './IdleShaderWarmupScheduler';
import { VIS_FLAG_ACTIVE, type VisibilityCullResult } from '../../wasm/WasmCoreBridge';
import type { Engine } from './Engine';

const _trainLerpScratch = new THREE.Vector3();
const _rainOccludersScratch: RainBuildingOccluder[] = [];
const _visProjScreenMatScratch = new THREE.Matrix4();

/**
 * Zero-alloc 6-plane frustum + distance LOD visibility evaluation over active buildings
 * backed by C++20/WASM SIMD128 VisibilityCullerKernel (with 100%-parity TS fallback).
 */
export function evaluateBuildingFrustumVisibilityImpl(
  engine: Engine,
  camera?: THREE.Camera,
  lod0Dist: number = 85,
  lod1Dist: number = 220,
  maxDist: number = 1400
): VisibilityCullResult {
  const cam = camera ?? engine.cameraController.activeCamera;
  cam.updateMatrixWorld();
  _visProjScreenMatScratch.multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse);
  engine.visibilityCuller.setViewProjMatrix(_visProjScreenMatScratch.elements);

  const blds = engine.buildingManager?.buildings;
  const maxObj = engine.visibilityCuller.getMaxObjects();
  const count = blds ? Math.min(blds.size, maxObj) : 0;
  engine.visibilityCuller.reset(count);

  if (blds && count > 0) {
    const cxView = engine.visibilityCuller.getCenterXView(count);
    const cyView = engine.visibilityCuller.getCenterYView(count);
    const czView = engine.visibilityCuller.getCenterZView(count);
    const rView = engine.visibilityCuller.getRadiusView(count);
    const fView = engine.visibilityCuller.getFlagsView(count);
    let i = 0;
    for (const b of blds.values()) {
      if (i >= count) break;
      const w = b.width || 10;
      const l = b.length || 10;
      const h = Math.max(3.2, (b.floorCount || 1) * (b.floorHeight || 3.4));
      cxView[i] = b.position.x;
      cyView[i] = b.position.y + h * 0.5;
      czView[i] = b.position.z;
      rView[i] = 0.5 * Math.hypot(w, h, l);
      fView[i] = VIS_FLAG_ACTIVE;
      i++;
    }
  }

  return engine.visibilityCuller.cullSpheres(count, {
    camX: cam.position.x,
    camY: cam.position.y,
    camZ: cam.position.z,
    lod0Dist,
    lod1Dist,
    maxDist,
    nearBypassDist: 20,
    hysteresisM: 4,
  });
}

/**
 * Resolves whether real-time water / flood surfaces are actively visible in 3D
 * and returns the optimal mirror plane Y height for PlanarReflectionPass.
 */
export function resolveActivePlanarWaterContextImpl(engine: Engine): {
  hasWater: boolean;
  waterLevelY: number;
} {
  if (engine.is2DPlanMode || engine.cameraController.isOrthographic) {
    return { hasWater: false, waterLevelY: -0.45 };
  }

  const activeCamPos = engine.cameraController.activeCamera.position;

  // 1. Active deep reflective flood puddles (highest priority when urban floodwater is present)
  if (engine.floodSimulationSystem?.overlayMesh?.visible) {
    const tel = engine.floodSimulationSystem.getTelemetry();
    if (tel.floodedAreaM2 >= 2 && tel.maxFloodDepthM >= 0.03) {
      return {
        hasWater: true,
        waterLevelY: engine.floodSimulationSystem.getAverageFloodSurfaceY(),
      };
    }
  }

  // 2. Elevated Caldera Lake or Crater Lake basins
  const lakes = (engine.terrain as any)?.lakeBasins as
    | Array<{ x: number; z: number; radius: number; waterLevelY: number }>
    | undefined;
  if (Array.isArray(lakes) && lakes.length > 0) {
    let bestLake = lakes[0];
    let bestDistSq = Infinity;
    for (let i = 0; i < lakes.length; i++) {
      const lk = lakes[i];
      const dSq = (lk.x - activeCamPos.x) ** 2 + (lk.z - activeCamPos.z) ** 2;
      if (dSq < bestDistSq) {
        bestDistSq = dSq;
        bestLake = lk;
      }
    }
    return {
      hasWater: true,
      waterLevelY: Number.isFinite(bestLake.waterLevelY) ? bestLake.waterLevelY : -0.45,
    };
  }

  // 3. Active river network
  const hasRivers = Boolean(engine.riverManager && engine.riverManager.segments.size > 0);
  if (hasRivers && engine.riverManager) {
    let bestDistSq = Infinity;
    let bestRiverY = engine.terrain?.waterMesh ? engine.terrain.waterMesh.position.y : -0.45;
    for (const segGrp of engine.riverManager.segmentMeshes.values()) {
      const rw = segGrp.getObjectByName('RiverWater') as THREE.Mesh | undefined;
      if (!rw || !rw.geometry) continue;
      if (!rw.geometry.boundingBox) rw.geometry.computeBoundingBox();
      const bb = rw.geometry.boundingBox;
      if (!bb) continue;
      const cx = (bb.min.x + bb.max.x) * 0.5;
      const cz = (bb.min.z + bb.max.z) * 0.5;
      const dSq = (cx - activeCamPos.x) ** 2 + (cz - activeCamPos.z) ** 2;
      if (dSq < bestDistSq) {
        bestDistSq = dSq;
        bestRiverY = bb.max.y;
      }
    }
    return {
      hasWater: true,
      waterLevelY: Number.isFinite(bestRiverY) ? bestRiverY : -0.45,
    };
  }

  // 4. Coastal/island/archipelago/caldera geography with exposed sea plane
  const geoPreset = engine.terrain?.activeGeographicPreset ?? 'mainland';
  const hasCoastalSea = geoPreset !== 'mainland' && geoPreset !== 'mountain_valley';

  if (hasCoastalSea) {
    return {
      hasWater: true,
      waterLevelY: engine.terrain?.waterMesh ? engine.terrain.waterMesh.position.y : -0.45,
    };
  }

  return { hasWater: false, waterLevelY: -0.45 };
}

/**
 * Computes approximate horizontal distance (m) from camera to nearest coastal water,
 * lake basin, or river segment for dynamic surf soundscape fading.
 */
export function computeCameraDistanceToWaterMImpl(engine: Engine, camPos: THREE.Vector3): number {
  let minDist = Infinity;
  const terrain = engine.terrain;

  const lakes = (terrain as any)?.lakeBasins as Array<{ x: number; z: number; radius: number }> | undefined;
  if (Array.isArray(lakes)) {
    for (let i = 0; i < lakes.length; i++) {
      const lk = lakes[i];
      const edgeDist = Math.max(0, Math.hypot(camPos.x - lk.x, camPos.z - lk.z) - (lk.radius || 0));
      if (edgeDist < minDist) minDist = edgeDist;
    }
  }

  const riverSegs = (engine.riverManager as any)?.segments as
    | Map<string, { controlPoints?: THREE.Vector3[]; width?: number }>
    | undefined;
  if (riverSegs && typeof riverSegs.values === 'function') {
    for (const seg of riverSegs.values()) {
      const pts = seg.controlPoints;
      if (!pts || pts.length === 0) continue;
      const halfW = (seg.width || 10) * 0.5;
      for (let i = 0; i < pts.length; i++) {
        const d = Math.max(0, Math.hypot(camPos.x - pts[i].x, camPos.z - pts[i].z) - halfW);
        if (d < minDist) minDist = d;
      }
    }
  }

  if (terrain && typeof terrain.getHeightAt === 'function') {
    if (terrain.getHeightAt(camPos.x, camPos.z) < 0.25) {
      return 0;
    }
    const radii = [10, 22, 36, 50];
    for (const r of radii) {
      if (r >= minDist) break;
      for (let s = 0; s < 8; s++) {
        const ang = (s / 8) * Math.PI * 2;
        const sy = terrain.getHeightAt(camPos.x + Math.cos(ang) * r, camPos.z + Math.sin(ang) * r);
        if (sy < 0.25) {
          minDist = Math.min(minDist, r);
          break;
        }
      }
    }
  }

  return Number.isFinite(minDist) ? minDist : 999;
}

/**
 * Executes a single simulation + rendering frame for `Engine.loop()`.
 * Also budgets `<= 4ms` progressive idle 2D shader pre-warmup slices during Title Screen attract-orbit.
 */
export function stepEngineFrame(engine: Engine, deltaTime: number): void {
  const internal = engine as any;

  // Camera, Audio & Raycast
  if (engine.currentCameraMode === 'first_person') {
    engine.firstPersonController.update(deltaTime);
    InteriorInteractiveSystem.getInstance().update(
      deltaTime,
      engine.cameraController.camera.position,
      true,
      undefined,
      undefined,
      false
    );
    if (useUIStore.getState().currentScreen === 'game') {
      const hostId = engine.firstPersonController.getInsideBuildingId();
      const hostBld = hostId ? engine.buildingManager.getBuilding(hostId) : undefined;
      engine.volumetricSunbeamSystem?.update({
        dtSec: deltaTime,
        insideBuildingId: hostId,
        currentFloor: engine.firstPersonController.currentFloor,
        buildingManager: engine.buildingManager,
        solarCoords: engine.lightingSystem.currentSolarCoords,
        weather: engine.weatherSystem.currentWeather,
      });
      const iis = InteriorInteractiveSystem.getInstance();
      const doorOpenFactor = hostId ? iis.getBuildingDoorOpenFactor(hostId) : 0;
      const windowOpenFactor = hostId ? iis.getBuildingWindowOpenFactor(hostId) : 0;
      const doorBucket = Math.round(doorOpenFactor * 20);
      internal.fpAcousticCacheAccumS += deltaTime;
      if (
        internal.fpAcousticCacheAccumS >= 0.18 ||
        internal.fpAcousticCacheHostId !== hostId ||
        internal.fpAcousticCacheDoorBucket !== doorBucket
      ) {
        internal.fpAcousticCacheAccumS = 0;
        internal.fpAcousticCacheHostId = hostId;
        internal.fpAcousticCacheDoorBucket = doorBucket;
        if (hostBld) {
          const acRep = acousticAnalyzer.evaluateBuilding(
            hostBld,
            engine.roadManager,
            engine.landscapeManager,
            engine.buildingManager,
            engine.lotManager
          );
          internal.fpAcousticCacheTreeDba = acRep.treeBufferDba;
          internal.fpAcousticCacheIndoorDba = acRep.indoorNoiseDba;
          internal.fpAcousticCacheOutdoorDba = acRep.receivedNoiseDba;
        } else {
          const ptAc = acousticAnalyzer.evaluatePointNoiseDba(
            engine.cameraController.camera.position.x,
            engine.cameraController.camera.position.z,
            engine.roadManager,
            engine.landscapeManager,
            engine.buildingManager
          );
          internal.fpAcousticCacheTreeDba = ptAc.treeBufferDba;
          internal.fpAcousticCacheOutdoorDba = ptAc.outdoorDba;
          internal.fpAcousticCacheIndoorDba = ptAc.outdoorDba;
        }
      }
      spatialAudio.update(
        engine.cameraController.camera.position,
        engine.weatherSystem.currentWeather,
        engine.firstPersonController.isUnderRoof,
        hostBld?.roofMaterial,
        {
          doorOpenFactor,
          windowOpenFactor,
          treeBufferDba: internal.fpAcousticCacheTreeDba,
          indoorDba: internal.fpAcousticCacheIndoorDba,
          outdoorDba: internal.fpAcousticCacheOutdoorDba,
        }
      );
    }
  } else if (engine.currentCameraMode === 'cinematic_drone') {
    engine.volumetricSunbeamSystem?.hideAll();
    InteriorInteractiveSystem.getInstance().update(
      deltaTime,
      engine.cameraController.camera.position,
      false
    );
    if (engine.cinematicDroneController.isActive) {
      engine.cinematicDroneController.update(deltaTime);
    } else {
      engine.cameraController.update(deltaTime);
    }
    if (useUIStore.getState().currentScreen === 'game') {
      spatialAudio.update(
        engine.cameraController.camera.position,
        engine.weatherSystem.currentWeather,
        false
      );
    }
  } else {
    engine.cameraController.update(deltaTime);
    InteriorInteractiveSystem.getInstance().update(
      deltaTime,
      engine.cameraController.activeCamera.position,
      false
    );
    if (useUIStore.getState().currentScreen === 'game') {
      spatialAudio.update(
        engine.cameraController.camera.position,
        engine.weatherSystem.currentWeather,
        false
      );
    }
  }

  const activeCam = engine.cameraController.activeCamera;
  engine.raycastManager.setCamera(activeCam);
  if (engine.cameraController.isTitleAttractMode) {
    engine.raycastManager.setCursorVisible(false);
  } else {
    const ptrGen = engine.raycastManager.pointerGeneration ?? 0;
    const camMovedGround =
      activeCam.position.distanceToSquared(internal._lastGroundRayCamPos) > 1e-6 ||
      Math.abs(1 - Math.abs(activeCam.quaternion.dot(internal._lastGroundRayCamQuat))) > 1e-6;
    if (
      ptrGen !== internal._lastGroundRayPtrGen ||
      camMovedGround ||
      engine.activeToolName === 'terraform' ||
      engine.activeToolName === 'river'
    ) {
      internal._lastGroundRayPtrGen = ptrGen;
      internal._lastGroundRayCamPos.copy(activeCam.position);
      internal._lastGroundRayCamQuat.copy(activeCam.quaternion);
      engine.raycastManager.update();
    }
  }

  // Tools
  if (engine.activeToolName === 'road') {
    if (engine.isRailMode) {
      engine.railTool.update();
    } else {
      engine.roadTool.update();
    }
  } else if (engine.activeToolName === 'build') {
    if (engine.footprintTool.isDrawing) {
      engine.footprintTool.update();
    } else {
      engine.buildingTool.update();
    }
  } else if (engine.activeToolName === 'zone') {
    engine.zoneTool.update();
  } else if (engine.activeToolName === 'nature' || engine.activeToolName === 'landscape') {
    engine.landscapeTool.update();
  } else if (engine.activeToolName === 'river') {
    engine.riverTool.update();
  } else if (engine.activeToolName === 'terraform') {
    engine.terraformTool.update();
  } else if (engine.activeToolName === 'demolish') {
    engine.demolishTool.update();
  } else if (engine.activeToolName === 'analyze') {
    if (engine.measurementTool.isActive) {
      engine.measurementTool.update();
    }
  }

  engine.riverManager.updateWaterAnimation(deltaTime);

  if (engine.ventilationAnalyzer.isWindActive) {
    engine.ventilationAnalyzer.update(deltaTime);
  }

  engine.springAnimator.update();
  engine.constructionAnimator.update(deltaTime);

  const isFirstPerson = engine.currentCameraMode === 'first_person';
  const indoorId = engine.firstPersonController ? engine.firstPersonController.getInsideBuildingId() : null;
  const isFpXRay = Boolean(engine.firstPersonController?.fpGhostWalkXRay);

  if (isFirstPerson) {
    engine.buildingManager.updateSpatialLOD(
      engine.cameraController.camera.position,
      true,
      indoorId,
      false,
      isFpXRay
    );
    if (engine.landscapeManager) {
      const hostBuilding = indoorId ? engine.buildingManager.getBuilding(indoorId) : null;
      engine.landscapeManager.updateSpatialLOD(
        engine.cameraController.camera.position,
        indoorId,
        hostBuilding ? hostBuilding.position : null,
        'first_person'
      );
    }
  } else if (engine.landscapeManager) {
    engine.landscapeManager.setOrbitFullDetailMode();
  }

  // Smart Hierarchical LOD (executed every 6 frames)
  internal.lodFrameCount++;
  if (internal.lodFrameCount % 6 === 0) {
    const isSection = engine.sectionCutManager.currentMode !== 'none';
    const preset = GRAPHICS_PRESETS[engine.currentQuality];
    const cutoff = preset ? Math.min(preset.propDrawDistance, 60) : 60;
    const orthoBounds = engine.is2DPlanMode ? engine.compute2DViewportBounds() : null;
    if (engine.is2DPlanMode && engine.floorPlanAnnotationOverlay) {
      engine.floorPlanAnnotationOverlay.updateViewportCulling(orthoBounds);
    }
    engine.buildingManager.updateLOD(
      engine.cameraController.camera.position,
      engine.currentCameraMode,
      isSection,
      engine.isSubsurfaceLensActive,
      cutoff,
      engine.currentQuality,
      indoorId,
      engine.active2DFloorIndex,
      55.0,
      isFpXRay,
      orthoBounds
    );
    if (engine.onLODZoneCountsChanged) {
      const counts = engine.getLODZoneCounts();
      const lodKey = `${counts.zone0}|${counts.zone1}|${counts.zone2}|${counts.totalBuildings}|${counts.totalLandscape ?? 0}`;
      if (lodKey !== internal.lastEmittedLodKey) {
        internal.lastEmittedLodKey = lodKey;
        engine.onLODZoneCountsChanged(counts);
      }
    }
  }

  engine.buildingGizmoManager.setCamera(engine.cameraController.activeCamera);
  engine.buildingGizmoManager.update();
  if (engine.sunPathVisualizer.isVisible) {
    engine.sunPathVisualizer.updateTime(engine.lightingSystem.currentHour, engine.lightingSystem);
  }

  if (engine.sectionCutManager.currentMode === 'floor_plan') {
    engine.sectionCutManager.updateCenter(engine.cameraController.target);
  }

  // 3D Selection & Hover Outline Ring (Dirty-gated)
  if (
    engine.activeToolName === 'select' &&
    !engine.buildingGizmoManager.liveGizmoTelemetry.active &&
    !engine.cameraController.isTitleAttractMode
  ) {
    const hoverCam = engine.cameraController.activeCamera;
    const hoverPtrGen = engine.raycastManager.pointerGeneration ?? 0;
    const showLotOverlays = useUIStore.getState().showLotOverlays;
    const bldCount = engine.buildingManager.buildings.size;
    const lotCount = engine.lotManager.lots.size;
    const hoverCamMoved =
      hoverCam.position.distanceToSquared(internal._lastHoverCamPos) > 1e-6 ||
      Math.abs(1 - Math.abs(hoverCam.quaternion.dot(internal._lastHoverCamQuat))) > 1e-6;

    if (
      hoverPtrGen !== internal._lastHoverPtrGen ||
      hoverCamMoved ||
      internal._lastHoverTool !== engine.activeToolName ||
      internal._lastHoverBldCount !== bldCount ||
      internal._lastHoverLotCount !== lotCount ||
      internal._lastHoverLotOverlay !== showLotOverlays
    ) {
      internal._lastHoverPtrGen = hoverPtrGen;
      internal._lastHoverCamPos.copy(hoverCam.position);
      internal._lastHoverCamQuat.copy(hoverCam.quaternion);
      internal._lastHoverTool = engine.activeToolName;
      internal._lastHoverBldCount = bldCount;
      internal._lastHoverLotCount = lotCount;
      internal._lastHoverLotOverlay = showLotOverlays;
      engine.hoverRaycastEvaluations++;

      const bldHits = engine.raycastManager.raycastObjects([engine.buildingManager.masterGroup]);
      if (bldHits.length > 0) {
        const hitGrp = engine.buildingManager.resolveBuildingGroupFromHit(bldHits[0]);
        if (hitGrp) {
          engine.spatialHighlighter.showHoverAt(hitGrp.position, 4.0, 0xfd6e8e);
        }
        engine.lotManager.updateVisibility(engine.activeToolName, showLotOverlays, null);
      } else {
        engine.spatialHighlighter.hideHover();
        const lotHits = engine.raycastManager.raycastObjects([engine.lotManager.masterGroup]);
        let hoveredLotId: string | null = null;
        if (lotHits.length > 0) {
          let currLot: THREE.Object3D | null = lotHits[0].object;
          while (currLot && currLot !== engine.lotManager.masterGroup) {
            if (currLot.userData?.lotId) {
              hoveredLotId = currLot.userData.lotId;
              break;
            }
            currLot = currLot.parent;
          }
        }
        engine.lotManager.updateVisibility(engine.activeToolName, showLotOverlays, hoveredLotId);
      }
    }
  } else {
    internal._lastHoverPtrGen = -1;
    engine.spatialHighlighter.hideHover();
    if (engine.cameraController.isTitleAttractMode) {
      engine.lotManager.updateVisibility('select', false, null);
    }
    if (engine.currentCameraMode === 'first_person' || engine.currentCameraMode === 'cinematic_drone') {
      engine.raycastManager.setCursorVisible(false);
    }
  }

  // Lighting, Weather & Vegetation Wind
  const shadowFocusTarget =
    engine.currentCameraMode === 'first_person' && engine.firstPersonController
      ? engine.firstPersonController.position
      : engine.cameraController.target;
  engine.lightingSystem.updateCameraAnchoredShadow(
    shadowFocusTarget,
    engine.currentCameraMode,
    engine.terrain?.size || 400,
    engine.isUIInteractionActive
  );
  engine.lightingSystem.updateStarDome(engine.cameraController.activeCamera);
  engine.lightingSystem.updateStreetPointLights(engine.cameraController.activeCamera.position, engine.roadManager);
  if (engine.lightingSystem.currentNightGlowFactor > 0.01 && engine.buildingManager) {
    internal.facadeUplightRefreshAccumS += deltaTime;
    if (internal.facadeUplightRefreshAccumS >= 0.35) {
      internal.facadeUplightRefreshAccumS = 0;
      engine.lightingSystem.updateFacadeUplights(
        engine.buildingManager.getLandmarkPositions(),
        engine.cameraController.activeCamera.position
      );
    }
  }

  _rainOccludersScratch.length = 0;
  if (engine.weatherSystem.currentWeather === 'rain' && engine.buildingManager?.buildings?.size > 0) {
    for (const b of engine.buildingManager.buildings.values()) {
      if (!b?.position) continue;
      const rot = -(b.rotationY || 0);
      const totalH = (b.floorCount || 1) * (b.floorHeight || 3.4) + 1.2;
      _rainOccludersScratch.push({
        cx: b.position.x,
        cz: b.position.z,
        halfW: (b.width || 10) * 0.5,
        halfL: (b.length || 10) * 0.5,
        cosNegRot: Math.cos(rot),
        sinNegRot: Math.sin(rot),
        roofTopY: b.position.y + totalH,
        baseY: b.position.y,
      });
    }
  }
  engine.weatherSystem.update(deltaTime, engine.cameraController.camera.position, _rainOccludersScratch);
  engine.lightingSystem.updateSky(
    deltaTime,
    engine.weatherSystem.getWindStrength(),
    engine.weatherSystem.getWetnessFactor()
  );
  const curWetness = engine.weatherSystem.wetnessFactor;
  if (
    Math.abs(curWetness - internal.lastWetnessPuddleSync) > 0.02 ||
    (curWetness === 0 && internal.lastWetnessPuddleSync !== 0) ||
    (curWetness === 1 && internal.lastWetnessPuddleSync !== 1)
  ) {
    internal.lastWetnessPuddleSync = curWetness;
    RoadMaterialHelper.applyWetWeatherState(curWetness);
    engine.lotManager?.updateRainPuddles(curWetness, engine.landscapeManager);
    engine.ambientTrafficSystem?.setWetness(curWetness);
    engine.ambientPedestrianSystem?.setWetness(curWetness);
  }
  const baseWindStr = engine.weatherSystem.getWindStrength();
  const coupledWindStr = engine.venturiWindCorridorSystem
    ? engine.venturiWindCorridorSystem.getCoupledWindShaderStrength(baseWindStr, activeCam.position)
    : baseWindStr;
  updateWindTime(deltaTime, coupledWindStr, {
    rainIntensity: curWetness,
    sunDirection: engine.lightingSystem?.sunLight?.position,
    nightFactor: engine.lightingSystem?.currentNightGlowFactor ?? 0,
  });
  engine.venturiWindCorridorSystem?.update(deltaTime, baseWindStr, activeCam.position);
  const matLib = MaterialLibrary.getInstance();
  matLib.updateWaterTime(deltaTime);
  matLib.flushTextureUploadQueue(MaterialLibrary.MAX_TEXTURE_UPLOADS_PER_FRAME);
  if (engine.trafficSignalSystem) {
    engine.trafficSignalSystem.update(deltaTime, engine.wasmCore);
  }
  engine.ambientTrafficSystem?.update(deltaTime);
  engine.ambientCyclistSystem?.update(deltaTime);

  // Parking lot entry gate barriers
  if (engine.lotManager && engine.lotManager.parkingGateBarriers.size > 0) {
    const vCoords: Array<{ x: number; z: number }> = internal._parkingGateVehicleScratch;
    vCoords.length = 0;
    const trafficAgents = engine.ambientTrafficSystem?.agents;
    if (trafficAgents) {
      for (let i = 0; i < trafficAgents.length; i++) {
        const p = trafficAgents[i].position;
        vCoords.push({ x: p.x, z: p.z });
      }
    }
    const fp = engine.firstPersonController;
    if (fp?.isDrivingMode && fp.activeVehiclePhysics) {
      vCoords.push({
        x: fp.activeVehiclePhysics.position.x,
        z: fp.activeVehiclePhysics.position.z,
      });
    }
    engine.lotManager.updateParkingGates(deltaTime, vCoords);
  }

  if (engine.ambientTrafficSystem && engine.ambientPedestrianSystem) {
    engine.ambientPedestrianSystem.setSignalClock(engine.ambientTrafficSystem.getSignalClock());
  }
  engine.brtTransitManager?.update(
    deltaTime,
    engine.lightingSystem?.currentHour ?? 12.0,
    engine.weatherSystem?.currentWeather === 'rain'
  );
  engine.railTransitSystem?.update(deltaTime);
  if (engine.followingTrainId && engine.currentCameraMode === 'orbit') {
    const pose = engine.railTransitSystem?.getTrainCameraPose(engine.followingTrainId, 'chase');
    if (pose && engine.railTransitSystem?.enabled) {
      _trainLerpScratch.copy(pose.lookAt).lerp(pose.position, 0.72);
      engine.cameraController.target.lerp(_trainLerpScratch, Math.min(1, deltaTime * 5.0));
    } else {
      engine.stopFollowingTrain();
    }
  }
  if (
    engine.citizenTripManager?.followingTripKey &&
    (engine.currentCameraMode === 'orbit' || engine.currentCameraMode === '2d')
  ) {
    const livePos = engine.citizenTripManager.getLiveAgentPosition(engine.citizenTripManager.followingTripKey);
    if (livePos) {
      engine.cameraController.target.lerp(livePos, Math.min(1, deltaTime * 6.5));
    } else {
      engine.citizenTripManager.stopFollowing();
    }
  }
  engine.ambientPedestrianSystem?.update(deltaTime, activeCam.position);
  engine.indoorNpcSystem?.update(deltaTime, activeCam.position, engine.lightingSystem?.currentHour ?? 12.0);
  engine.marineAndSkyEcosystem?.update(deltaTime);
  engine.floodSimulationSystem?.update(deltaTime, engine.weatherSystem.currentWeather, curWetness);
  if (engine.floodSimulationSystem) {
    internal.floodReflectionClockS += deltaTime;
    const skyU = engine.lightingSystem.getSkyDomeUniforms();
    const skyTop =
      (skyU?.uZenithColor?.value as THREE.Color | undefined) ??
      internal._floodSkyTopScratch.setHex(0x5da9e9);
    const skyHor =
      (skyU?.uHorizonColor?.value as THREE.Color | undefined) ??
      internal._floodSkyHorScratch.setHex(0xd3effa);
    const nightFac = engine.lightingSystem.currentNightGlowFactor;
    const lampList: THREE.Vector3[] = internal._floodLampAnchorsScratch;
    const focusX = engine.currentCameraMode === 'orbit' ? engine.cameraController.target.x : activeCam.position.x;
    const focusZ = engine.currentCameraMode === 'orbit' ? engine.cameraController.target.z : activeCam.position.z;
    let lampCount = RoadPropPlacer.getNearestStreetLights(focusX, focusZ, 8, lampList);
    if (lampCount < 8 && engine.buildingManager.buildings.size > 0) {
      const landmarks = engine.buildingManager.getLandmarkPositions();
      for (let li = 0; li < landmarks.length && lampCount < 8; li++) {
        const lp = landmarks[li].position;
        lampList[lampCount++].set(lp.x, lp.y + 4.5, lp.z);
      }
    }
    if (lampCount < 8 && engine.roadManager?.graph?.nodes) {
      for (const nd of engine.roadManager.graph.nodes.values()) {
        if (lampCount >= 8) break;
        lampList[lampCount++].set(nd.position.x, nd.position.y + 5.2, nd.position.z);
      }
    }
    const qNum = engine.currentQuality === 'low' ? 0 : engine.currentQuality === 'medium' ? 1 : 2;
    engine.floodSimulationSystem.setReflectionEnvironment({
      timeSec: internal.floodReflectionClockS,
      skyTopColor: skyTop,
      skyHorizonColor: skyHor,
      sunDirection: engine.lightingSystem.currentSolarCoords.direction,
      nightFactor: nightFac,
      rainIntensity:
        engine.weatherSystem.currentWeather === 'rain' ? Math.max(0.75, curWetness) : curWetness * 0.25,
      lampPositions: lampList.slice(0, lampCount),
      qualityLevel: qNum,
    });
  }
  engine.splashParticlePool?.update(deltaTime, engine.lightingSystem?.currentNightGlowFactor ?? 0);
  engine.chronoUrbanismSystem?.update(
    deltaTime,
    engine.lightingSystem?.currentHour ?? 12.0,
    engine.weatherSystem.currentWeather
  );

  if (engine.subsurfaceUtilityManager) {
    const buildingCount = engine.buildingManager.buildings.size;
    internal.utilitySolarAccumS += deltaTime;
    if (internal.utilitySolarAccumS >= 0.5 || buildingCount !== internal.lastUtilityBuildingCount) {
      internal.utilitySolarAccumS = 0;
      internal.lastUtilityBuildingCount = buildingCount;
      let solarCount = 0;
      for (const b of engine.buildingManager.buildings.values()) {
        if (b.hasSolarPV) solarCount++;
      }
      internal.cachedSolarBuildingCount = solarCount;
    }
    engine.subsurfaceUtilityManager.update(deltaTime, {
      buildingCount,
      solarBuildingCount: internal.cachedSolarBuildingCount,
      rainIntensity:
        engine.weatherSystem.currentWeather === 'rain' ? Math.max(0.5, curWetness) : curWetness * 0.4,
      floodedAreaM2: engine.floodSimulationSystem?.getTelemetry()?.floodedAreaM2 ?? 0,
      hour: engine.lightingSystem?.currentHour ?? 12.0,
    });
  }

  internal.shadeSyncAccumS += deltaTime;
  if (internal.shadeSyncAccumS >= 3.0) {
    internal.shadeSyncAccumS = 0;
    const greenRatioPct = engine.calculateGreenRatioPercent();
    const hourNow = engine.lightingSystem?.currentHour ?? 12.0;
    const middayBump =
      hourNow >= 11.0 && hourNow <= 15.0 ? 4.2 : hourNow >= 8.5 && hourNow <= 17.0 ? 2.0 : -2.5;
    const estimatedTempC = 30.8 + middayBump - (greenRatioPct / 100) * 5.2 - curWetness * 3.8;
    engine.ambientPedestrianSystem?.syncShadeSources(engine.landscapeManager);
    engine.ambientPedestrianSystem?.setDistrictMicroclimate(estimatedTempC, greenRatioPct);
  }

  if (engine.dataOverlayManager && engine.dataOverlayManager.getActiveLens() !== 'none') {
    internal.dataOverlayRefreshAccumS += deltaTime;
    if (internal.dataOverlayRefreshAccumS >= 2.0) {
      internal.dataOverlayRefreshAccumS = 0;
      engine.refreshDataOverlay();
    }
  }

  if (engine.cityPulseAdvisor && engine.gameMode === 'simulation') {
    internal.cityPulseAccumS += deltaTime;
    if (internal.cityPulseAccumS >= 1.0) {
      const pulseDt = internal.cityPulseAccumS;
      internal.cityPulseAccumS = 0;
      const floodTelemetry = engine.floodSimulationSystem?.getTelemetry();
      const bldCount = engine.buildingManager?.buildings?.size ?? 0;
      const greenRatioPct = engine.calculateGreenRatioPercent();
      const hourNow = engine.lightingSystem.currentHour;
      const middayBump =
        hourNow >= 11.0 && hourNow <= 15.0 ? 4.2 : hourNow >= 8.5 && hourNow <= 17.0 ? 2.0 : -2.5;
      const ambientTempC = 30.8 + middayBump - (greenRatioPct / 100) * 5.2 - curWetness * 3.8;

      let stoppedCount = 0;
      let congestionFocusPos: THREE.Vector3 | undefined;
      const tAgents = engine.ambientTrafficSystem?.agents ?? [];
      for (let i = 0; i < tAgents.length; i++) {
        if (tAgents[i].currentSpeed < 0.6) {
          stoppedCount++;
          if (!congestionFocusPos) congestionFocusPos = tAgents[i].position.clone();
        }
      }
      const congestedIntersections = stoppedCount >= 6 ? Math.max(1, Math.floor(stoppedCount / 5)) : 0;

      const parkSummary = engine.lotManager?.getParkingOccupancySummary(hourNow);
      let firstBuildingPos: THREE.Vector3 | undefined;
      for (const b of engine.buildingManager.buildings.values()) {
        firstBuildingPos = b.position.clone();
        break;
      }

      const utilTel = engine.subsurfaceUtilityManager?.getTelemetry();
      const jhBalance = engine.citizenTripManager?.getJobsHousingBalance();
      const pulse = engine.cityPulseAdvisor.tick(pulseDt, {
        hour: hourNow,
        wetnessFactor: curWetness,
        floodedAreaM2: floodTelemetry?.floodedAreaM2 ?? 0,
        floodedBuildingCount: floodTelemetry?.floodedBuildingCount ?? 0,
        buildingCount: bldCount,
        greenRatioPercent: greenRatioPct,
        trafficPhaseLabel: engine.ambientTrafficSystem?.dailyActivityProfile?.phaseLabel ?? 'Siang Plaza',
        isRushHour: Boolean(engine.ambientTrafficSystem?.dailyActivityProfile?.isRushHour),
        sampleFocusPos: firstBuildingPos,
        congestedIntersections,
        stoppedVehicleCount: stoppedCount,
        congestionFocusPos,
        ambientTempC,
        heatFocusPos: firstBuildingPos,
        floodFocusPos: firstBuildingPos,
        parkingOccupancyPct: parkSummary?.fullestLotPct ?? 0,
        parkingFocusPos: parkSummary?.fullestLotPos,
        drainageLoadPct: utilTel?.drainage.loadPct ?? 0,
        drainageCapacityTier: utilTel?.drainage.capacityTier ?? 1,
        powerGridLoadPct: utilTel?.power.loadPct ?? 0,
        rooftopSolarEnabled: utilTel?.power.rooftopSolarEnabled ?? false,
        solarGridOffsetPct: utilTel?.power.gridLoadReductionPct ?? 0,
        sustainabilityScore: utilTel?.power.sustainabilityScore ?? 55,
        jobsHousingBalanceScore: jhBalance?.balanceScore ?? 100,
        jobsHousingStatus: jhBalance?.status ?? 'seimbang',
        jobsToHousingRatio: jhBalance?.jobsToHousingRatio ?? 1.0,
        housingUnits: jhBalance?.housingUnits ?? 0,
        jobsCount: jhBalance?.jobsCount ?? 0,
      });
      const nextId = pulse?.id ?? null;
      if (nextId !== internal.lastCityPulseId) {
        internal.lastCityPulseId = nextId;
        engine.onCityPulseChanged?.(pulse);
      }
    }
  }

  internal.soundscapeAccumS += deltaTime;
  if (internal.soundscapeAccumS >= 0.1) {
    internal.soundscapeAccumS = 0;
    const fp = engine.firstPersonController;
    const isDriving = Boolean(fp?.isDrivingMode);
    const distanceToWaterM = engine.computeCameraDistanceToWaterM(activeCam.position);
    proceduralAudio.updateBiomeSoundscape({
      cameraY: activeCam.position.y,
      geographyPreset: engine.terrain?.activeGeographicPreset ?? 'mainland',
      atmospherePreset: engine.lightingSystem?.activeAtmospherePreset ?? 'tropical_sunny',
      wetnessFactor: curWetness,
      isDriving,
      vehicleSpeedMs: isDriving ? (fp?.activeVehiclePhysics?.forwardSpeed ?? 0) : 0,
      isScooter:
        isDriving && fp?.activeVehiclePhysics ? isScooterArchetype(fp.activeVehiclePhysics.archetype) : false,
      distanceToWaterM,
    });
  }

  engine.thermalComfortEngine.processAmortizedStep(5);
  engine.solarAnalyzer.processAmortizedStep(5);

  // Real-Time Planar Mirror Reflection Pass
  const waterCtx = engine.resolveActivePlanarWaterContext();
  const nightFacNow = engine.lightingSystem?.currentNightGlowFactor ?? 0;
  if (waterCtx.hasWater && engine.planarReflectionPass.isEnabled()) {
    const hidden: THREE.Object3D[] = internal._planarHiddenScratch;
    hidden.length = 0;
    if (engine.terrain?.waterMesh) hidden.push(engine.terrain.waterMesh);
    if (engine.terrain?.lakeWaterGroup) hidden.push(engine.terrain.lakeWaterGroup);
    if (engine.riverManager?.masterGroup) {
      engine.riverManager.masterGroup.traverse((obj) => {
        if (obj.name === 'RiverWater' || obj.name === 'LakeWaterMesh') {
          hidden.push(obj);
        }
      });
    }
    if (engine.floodSimulationSystem?.overlayMesh) hidden.push(engine.floodSimulationSystem.overlayMesh);
    if (engine.gridSystem?.gridHelper) hidden.push(engine.gridSystem.gridHelper);

    const renderedPlanar = engine.planarReflectionPass.render({
      renderer: engine.renderer,
      scene: engine.scene,
      camera: engine.cameraController.activeCamera,
      waterLevelY: waterCtx.waterLevelY,
      hiddenObjects: hidden,
      onSyncSkyDome: (cam) => engine.lightingSystem.updateStarDome(cam),
    });
    const reflTex = engine.planarReflectionPass.getTexture();
    const reflStrength = renderedPlanar ? engine.planarReflectionPass.getActiveStrength() : 0.0;
    matLib.setPlanarReflection(reflTex, engine.planarReflectionPass.textureMatrix, reflStrength, nightFacNow);
    engine.floodSimulationSystem?.setPlanarReflection(
      reflTex,
      engine.planarReflectionPass.textureMatrix,
      reflStrength
    );
  } else {
    engine.planarReflectionPass.skipFrame(waterCtx.hasWater ? 'disabled_by_quality' : 'no_active_water');
    matLib.setPlanarReflection(null, engine.planarReflectionPass.textureMatrix, 0.0, nightFacNow);
    engine.floodSimulationSystem?.setPlanarReflection(null, engine.planarReflectionPass.textureMatrix, 0.0);
  }

  // Render
  const prevAutoReset = engine.renderer.info.autoReset;
  engine.renderer.info.autoReset = false;
  engine.renderer.info.reset();
  if (engine.postProcessingManager.isEnabled() && !engine.is2DPlanMode && !engine.cameraController.isOrthographic) {
    engine.postProcessingManager.update(
      engine.cameraController.camera.position,
      engine.cameraController.target
    );
    const skyUniforms = engine.lightingSystem.getSkyDomeUniforms();
    engine.postProcessingManager.updateAtmosphereAndGrading({
      camera: engine.cameraController.activeCamera,
      sunDirection: computeTrueSolarDirection(engine.lightingSystem.currentSolarCoords),
      sunAltitudeDeg: engine.lightingSystem.currentSolarCoords.altitudeDegrees,
      hour: engine.lightingSystem.currentHour,
      isOvercastOrRain:
        engine.weatherSystem.currentWeather === 'rain' ||
        engine.weatherSystem.currentWeather === 'overcast',
      nightFactor: nightFacNow,
      horizonColor: skyUniforms?.uHorizonColor?.value as THREE.Color | undefined,
      mapSize: engine.terrain?.size || 400,
    });
    engine.postProcessingManager.setCamera(engine.cameraController.activeCamera);
    engine.postProcessingManager.render();
  } else {
    engine.renderer.render(engine.scene, engine.cameraController.activeCamera);
  }
  internal.lastFrameDrawCalls = engine.renderer.info.render.calls;
  internal.lastFrameTriangles = engine.renderer.info.render.triangles;
  engine.renderer.info.autoReset = prevAutoReset;

  // Arscity v14.0: Progressive <= 4ms idle 2D shader pre-warmup slice during Title Screen attract-orbit
  if (
    engine.cameraController.isTitleAttractMode &&
    !engine.is2DPlanMode &&
    !internal._isPreloadWarmupActive &&
    engine.idle2DWarmupScheduler?.isActive
  ) {
    engine.idle2DWarmupScheduler.stepSlice(IdleShaderWarmupScheduler.DEFAULT_MAX_SLICE_MS);
  }
}
