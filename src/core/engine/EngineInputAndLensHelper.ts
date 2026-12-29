import * as THREE from 'three';
import { BuildingInstance, type BuildingSubPartType } from '../../buildings/PrefabTypes';
import { MaterialLibrary } from '../../materials/MaterialLibrary';
import { ZONE_RULES } from '../../zones/ZoneTypes';
import { runoffSimulator } from '../../simulation/RunoffSimulator';
import { cityScoreAnalyzer } from '../../analysis/CityScoreAnalyzer';
import { acousticAnalyzer } from '../../analysis/AcousticAnalyzer';
import { useUIStore } from '../../ui/state/useUIStore';
import { ROAD_PROFILES } from '../../roads/RoadTypes';
import type { Engine, MaquetteDataLensType } from './Engine';

export interface ActiveViolationHighlight {
  intervalId: ReturnType<typeof setInterval>;
  helper: THREE.BoxHelper | THREE.Mesh;
}

export function handleCanvasClickImpl(engine: Engine, e: MouseEvent): void {
  if (e.button !== 0) return;
  if (engine.currentCameraMode !== 'orbit' && engine.currentCameraMode !== '2d') return;
  engine.raycastManager.updateMousePosition(e.clientX, e.clientY);
  if (engine.currentCameraMode === '2d' && engine.activeToolName !== 'select') return;

  if (engine.activeToolName === 'road') {
    if (engine.raycastManager.isHoveringGround) {
      if (engine.isRailMode) {
        engine.railTool.handleClick(engine.raycastManager.snappedPoint);
      } else if (engine.isPlacingBrtHalte) {
        engine.placeManualBrtHalte(engine.raycastManager.snappedPoint);
      } else if (engine.isRoundaboutMode) {
        engine.convertIntersectionAtPointToRoundabout(engine.raycastManager.snappedPoint);
      } else {
        engine.roadTool.handleClick(engine.raycastManager.snappedPoint);
      }
    }
  } else if (engine.activeToolName === 'build') {
    if (engine.footprintTool.isDrawing) {
      engine.footprintTool.handleClick(engine.raycastManager.snappedPoint);
    } else if (engine.raycastManager.isHoveringGround) {
      engine.buildingTool.setAltPressed(e.altKey);
      engine.buildingTool.handleClick(engine.raycastManager.snappedPoint);
      engine.lotManager.evaluateAllLots();
    }
  } else if (engine.activeToolName === 'zone') {
    if (engine.raycastManager.isHoveringGround) {
      engine.zoneTool.handleClick(engine.raycastManager.snappedPoint);
    }
  } else if (engine.activeToolName === 'nature' || engine.activeToolName === 'landscape') {
    if (engine.raycastManager.isHoveringGround) {
      engine.landscapeTool.handleClick(engine.raycastManager.snappedPoint);
    }
  } else if (engine.activeToolName === 'river') {
    if (engine.raycastManager.isHoveringGround) {
      engine.riverTool.handleClick(engine.raycastManager.snappedPoint);
    }
  } else if (engine.activeToolName === 'terraform') {
    if (engine.raycastManager.isHoveringGround) {
      engine.terraformTool.applyBrush(engine.raycastManager.snappedPoint);
    }
  } else if (engine.activeToolName === 'demolish') {
    engine.demolishTool.handleClick();
  } else if (engine.activeToolName === 'analyze') {
    if (engine.measurementTool.isActive && engine.raycastManager.isHoveringGround) {
      engine.measurementTool.handleClick(engine.raycastManager.snappedPoint);
    }
  } else if (engine.activeToolName === 'select') {
    if (
      engine.buildingGizmoManager.consumePointerHandled() ||
      engine.buildingGizmoManager.getHandleUnderPointer(e)
    ) {
      return;
    }

    // 0. Raycast Active Vehicles, Cyclists, & Pedestrians
    const hitCitizenTrip = engine.citizenTripManager?.pickNearestAgentToRay(
      engine.raycastManager.getCurrentRay(),
      3.2
    );
    if (hitCitizenTrip) {
      engine.roadManager.selectEdge(null);
      engine.roadManager.selectNode(null);
      engine.buildingManager.selectBuilding(null);
      engine.lotManager.selectLot(null);
      engine.citizenTripManager.selectTrip(hitCitizenTrip.tripKey);
      if (engine.onSelectionChanged) engine.onSelectionChanged();
      return;
    }

    // 1. Raycast Buildings
    const bldHits = engine.raycastManager.raycastObjects([engine.buildingManager.masterGroup]);
    if (bldHits.length > 0) {
      let curr: THREE.Object3D | null = bldHits[0].object;
      let bldId: string | null = null;
      let hitSubPart: BuildingSubPartType | null = null;
      while (curr && curr !== engine.buildingManager.masterGroup) {
        if (!hitSubPart && curr.userData && curr.userData.partType) {
          hitSubPart = curr.userData.partType;
        }
        if (curr.userData && curr.userData.buildingId) {
          bldId = curr.userData.buildingId;
          if (hitSubPart) break;
        }
        curr = curr.parent;
      }
      if (!bldId) {
        const resolvedGrp = engine.buildingManager.resolveBuildingGroupFromHit(bldHits[0]);
        if (resolvedGrp?.userData?.buildingId) {
          bldId = resolvedGrp.userData.buildingId;
        }
      }

      if (bldId) {
        engine.roadManager.selectEdge(null);
        engine.lotManager.selectLot(null);
        engine.buildingManager.selectBuilding(bldId, hitSubPart || 'main_tower');
        try {
          if (useUIStore.getState().activeTool !== 'analyze') {
            useUIStore.getState().setInspectorVisible(false);
          }
        } catch {}
        if (engine.onSelectionChanged) engine.onSelectionChanged();
        return;
      }
    }

    // 2. Raycast Lots
    const lotHits = engine.raycastManager.raycastObjects([engine.lotManager.masterGroup]);
    if (lotHits.length > 0) {
      let curr: THREE.Object3D | null = lotHits[0].object;
      let lotId: string | null = null;
      while (curr && curr !== engine.lotManager.masterGroup) {
        if (curr.userData && curr.userData.lotId) {
          lotId = curr.userData.lotId;
          break;
        }
        curr = curr.parent;
      }

      if (lotId) {
        engine.roadManager.selectEdge(null);
        engine.buildingManager.selectBuilding(null);
        engine.lotManager.selectLot(lotId);
        try {
          if (useUIStore.getState().activeTool !== 'analyze') {
            useUIStore.getState().setInspectorVisible(false);
          }
        } catch {}
        if (engine.onSelectionChanged) engine.onSelectionChanged();
        return;
      }
    }

    // 3. Raycast Roads & Intersections / Roundabouts
    const roadHits = engine.raycastManager.raycastObjects([engine.roadManager.masterGroup]);
    if (roadHits.length > 0) {
      const resolvedRoad = engine.roadManager.resolveRoadHit?.(roadHits[0]) ?? null;
      let edgeId: string | null = resolvedRoad?.kind === 'edge' ? resolvedRoad.id : null;
      let hitNodeId: string | null = resolvedRoad?.kind === 'node' ? resolvedRoad.id : null;
      if (!edgeId && !hitNodeId) {
        let curr: THREE.Object3D | null = roadHits[0].object;
        while (curr && curr !== engine.roadManager.masterGroup) {
          if (!hitNodeId && curr.userData && curr.userData.nodeId) {
            hitNodeId = curr.userData.nodeId;
          }
          if (!edgeId && curr.userData && curr.userData.edgeId) {
            edgeId = curr.userData.edgeId;
            break;
          }
          curr = curr.parent;
        }
      }

      if (hitNodeId && engine.roadManager.canConvertToRoundabout(hitNodeId)) {
        engine.buildingManager.selectBuilding(null);
        engine.lotManager.selectLot(null);
        engine.roadManager.selectNode(hitNodeId);
        try {
          if (useUIStore.getState().activeTool !== 'analyze') {
            useUIStore.getState().setInspectorVisible(false);
          }
        } catch {}
        if (engine.onSelectionChanged) engine.onSelectionChanged();
        return;
      }

      if (edgeId) {
        engine.buildingManager.selectBuilding(null);
        engine.lotManager.selectLot(null);
        engine.roadManager.selectEdge(edgeId);
        try {
          if (useUIStore.getState().activeTool !== 'analyze') {
            useUIStore.getState().setInspectorVisible(false);
          }
        } catch {}
        if (engine.onSelectionChanged) engine.onSelectionChanged();
        return;
      }
    }

    engine.clearSelection();
  }
}

export function handleCanvasPointerDownImpl(engine: Engine, e: PointerEvent): void {
  if (e.button !== 0 || e.altKey) return;
  if (engine.activeToolName === 'terraform') {
    engine.raycastManager.updateMousePosition(e.clientX, e.clientY);
    if (engine.raycastManager.isHoveringGround) {
      engine.terraformTool.handlePointerDown(engine.raycastManager.groundPoint);
    }
  } else if (engine.activeToolName === 'build' && !engine.footprintTool.isDrawing) {
    engine.raycastManager.updateMousePosition(e.clientX, e.clientY);
    if (engine.raycastManager.isHoveringGround) {
      engine.buildingTool.handlePointerDown(engine.raycastManager.snappedPoint);
    }
  } else if (engine.activeToolName === 'road') {
    engine.raycastManager.updateMousePosition(e.clientX, e.clientY);
    if (engine.raycastManager.isHoveringGround && (engine.roadTool as any).handlePointerDown) {
      (engine.roadTool as any).handlePointerDown(engine.raycastManager.snappedPoint);
    }
  } else if (engine.activeToolName === 'zone') {
    engine.raycastManager.updateMousePosition(e.clientX, e.clientY);
    if (engine.zoneTool.shouldSuppressOrbitDrag?.()) {
      engine.cameraController.enabled = false;
    }
    if (engine.raycastManager.isHoveringGround && (engine.zoneTool as any).handlePointerDown) {
      (engine.zoneTool as any).handlePointerDown(engine.raycastManager.snappedPoint);
    }
  }
}

export function handleCanvasPointerUpImpl(engine: Engine, e: PointerEvent): void {
  if (engine.activeToolName === 'terraform') {
    engine.terraformTool.handlePointerUp();
  } else if (engine.activeToolName === 'build' && !engine.footprintTool.isDrawing) {
    engine.raycastManager.updateMousePosition(e.clientX, e.clientY);
    engine.buildingTool.handlePointerUp(engine.raycastManager.snappedPoint);
    engine.lotManager.evaluateAllLots();
  } else if (engine.activeToolName === 'road') {
    engine.raycastManager.updateMousePosition(e.clientX, e.clientY);
    if ((engine.roadTool as any).handlePointerUp) {
      (engine.roadTool as any).handlePointerUp(engine.raycastManager.snappedPoint);
    }
  } else if (engine.activeToolName === 'zone') {
    engine.raycastManager.updateMousePosition(e.clientX, e.clientY);
    if ((engine.zoneTool as any).handlePointerUp) {
      (engine.zoneTool as any).handlePointerUp(engine.raycastManager.snappedPoint);
    }
    engine.cameraController.enabled = true;
  }
  useUIStore.getState().setIsCanvasDragging(false);
}

export function handleWindowPointerCancelImpl(engine: Engine): void {
  if (engine.activeToolName === 'terraform') {
    engine.terraformTool.handlePointerUp();
  } else if (engine.activeToolName === 'build' && !engine.footprintTool.isDrawing) {
    engine.buildingTool.handlePointerUp(engine.raycastManager.snappedPoint);
  } else if (engine.activeToolName === 'road' && (engine.roadTool as any).handlePointerUp) {
    (engine.roadTool as any).handlePointerUp(engine.raycastManager.snappedPoint);
  } else if (engine.activeToolName === 'zone' && (engine.zoneTool as any).handlePointerUp) {
    (engine.zoneTool as any).handlePointerUp(engine.raycastManager.snappedPoint);
  }
  engine.cameraController.enabled = true;
  useUIStore.getState().setIsCanvasDragging(false);
}

export function set2DPlanModeImpl(engine: Engine, enabled: boolean): void {
  if (enabled) {
    engine.cancelIdle2DShaderWarmup('enter_2d_plan');
  }
  const t0 = typeof performance !== 'undefined' ? performance.now() : Date.now();
  engine.is2DPlanMode = enabled;
  if (engine.cameraController) {
    engine.cameraController.setOrthographicMode(enabled, 'plan');
  }
  if (engine.raycastManager && engine.cameraController) {
    engine.raycastManager.setCamera(engine.cameraController.activeCamera);
  }
  const sliceHeight = engine.compute2DSliceHeight(engine.active2DFloorIndex);
  if (engine.sectionCutManager) {
    if (engine.cameraController) {
      engine.sectionCutManager.setCamera(engine.cameraController.activeCamera);
    }
    if (enabled) {
      engine.slicePlane.constant = sliceHeight;
      engine.sectionCutManager.setCutHeight(sliceHeight);
      engine.sectionCutManager.setCutMode('floor_plan');
      engine.sectionCutManager.visualizerGroup.visible = false;
    } else {
      engine.sectionCutManager.setCutMode('none');
    }
  }
  const viewportBounds = enabled ? engine.compute2DViewportBounds() : null;
  if (engine.floorPlanAnnotationOverlay) {
    engine.floorPlanAnnotationOverlay.setActiveFloor(engine.active2DFloorIndex);
    engine.floorPlanAnnotationOverlay.setVisible(enabled, sliceHeight, viewportBounds);
  }
  if (engine.landscapeManager) {
    engine.landscapeManager.set2DSymbolMode(enabled);
  }
  engine.floodSimulationSystem?.set2DModeHidden(enabled);
  engine.venturiWindCorridorSystem?.set2DModeHidden(enabled);
  engine.volumetricSunbeamSystem?.set2DModeHidden(enabled);
  engine.chronoUrbanismSystem?.set2DModeHidden(enabled);
  if (enabled) {
    engine.splashParticlePool?.setVisible(false);
  }
  const t1 = typeof performance !== 'undefined' ? performance.now() : Date.now();
  const elapsedMs = Number((t1 - t0).toFixed(2));
  if (enabled || engine.last2DSwitchMs === 0) {
    engine.last2DSwitchMs = elapsedMs;
  }
}

export function set2DFloorImpl(engine: Engine, floorIndex: number): void {
  const safeIdx = Number.isFinite(floorIndex) ? Math.max(0, Math.floor(floorIndex)) : 0;
  engine.active2DFloorIndex = safeIdx;
  const sliceHeight = engine.compute2DSliceHeight(safeIdx);
  engine.slicePlane.constant = sliceHeight;
  if (engine.sectionCutManager) {
    engine.sectionCutManager.setCutHeight(sliceHeight);
  }
  const viewportBounds = engine.is2DPlanMode ? engine.compute2DViewportBounds() : null;
  if (engine.floorPlanAnnotationOverlay) {
    engine.floorPlanAnnotationOverlay.setActiveFloor(safeIdx);
    if (engine.is2DPlanMode) {
      engine.floorPlanAnnotationOverlay.setVisible(true, sliceHeight, viewportBounds);
    }
  }
  if (engine.is2DPlanMode && engine.buildingManager && engine.cameraController) {
    engine.buildingManager.updateLOD(
      engine.cameraController.camera.position,
      '2d',
      true,
      engine.isSubsurfaceLensActive,
      60,
      engine.currentQuality,
      null,
      safeIdx,
      55.0,
      false,
      viewportBounds
    );
  }
}

export function setCameraModeImpl(
  engine: Engine,
  mode: 'orbit' | 'first_person' | 'cinematic_drone' | '2d'
): void {
  const internal = engine as any;
  if (mode === '2d') {
    engine.cancelIdle2DShaderWarmup('enter_2d_mode');
    if (engine.currentCameraMode === '2d' && engine.is2DPlanMode) return;

    if (engine.currentCameraMode === 'first_person') {
      engine.volumetricSunbeamSystem?.hideAll();
      useUIStore.getState().setFacadeRenovationBuildingId(null);
      if (engine.firstPersonController.citizenFollowTripKey) {
        engine.firstPersonController.stopCitizenFollow();
        useUIStore.getState().setCitizenFollowState(null);
      }
      engine.cameraController.target.copy(engine.firstPersonController.position);
      engine.cameraController.target.y = 0;
      engine.firstPersonController.exit();
      engine.cameraController.enabled = true;
    } else if (engine.currentCameraMode === 'cinematic_drone') {
      engine.cinematicDroneController.stopTour();
      engine.cameraController.setDroneMode(false);
      engine.cameraController.enabled = true;
    }

    if (engine.currentCameraMode !== '2d') {
      engine.previousCameraMode =
        engine.currentCameraMode === 'first_person' || engine.currentCameraMode === 'cinematic_drone'
          ? engine.currentCameraMode
          : 'orbit';
    }

    engine.set2DPlanMode(true);
    engine.currentCameraMode = '2d';
    engine.lotManager?.setFirstPersonMode(false);
    engine.cameraController.enabled = true;
    if (engine.onCameraModeChanged) engine.onCameraModeChanged('2d');

    const indoorId2D = engine.firstPersonController ? engine.firstPersonController.getInsideBuildingId() : null;
    const viewportBounds2D = engine.compute2DViewportBounds();
    engine.buildingManager.updateLOD(
      engine.cameraController.camera.position,
      '2d',
      true,
      engine.isSubsurfaceLensActive,
      60,
      engine.currentQuality,
      indoorId2D,
      engine.active2DFloorIndex,
      55.0,
      false,
      viewportBounds2D
    );
    return;
  } else if (engine.is2DPlanMode || engine.currentCameraMode === '2d') {
    engine.set2DPlanMode(false);
  }

  if (engine.currentCameraMode === mode) return;

  const wasImmersive =
    engine.currentCameraMode === 'first_person' || engine.currentCameraMode === 'cinematic_drone';
  if (engine.currentCameraMode === 'first_person') {
    engine.volumetricSunbeamSystem?.hideAll();
    useUIStore.getState().setFacadeRenovationBuildingId(null);
    if (engine.firstPersonController.citizenFollowTripKey) {
      engine.firstPersonController.stopCitizenFollow();
      useUIStore.getState().setCitizenFollowState(null);
    }
    engine.cameraController.target.copy(engine.firstPersonController.position);
    engine.cameraController.target.y = 0;
    engine.cameraController.focusAt(engine.cameraController.target);
    engine.cameraController.enabled = true;
    engine.firstPersonController.exit();
  } else if (engine.currentCameraMode === 'cinematic_drone') {
    engine.cinematicDroneController.stopTour();
    engine.cameraController.setDroneMode(false);
  }

  engine.currentCameraMode = mode;
  engine.lightingSystem?.setCameraAnchoredShadowMode(mode, engine.terrain?.size || 400);
  engine.lotManager?.setFirstPersonMode(mode === 'first_person');
  const isNowImmersive = mode === 'first_person' || mode === 'cinematic_drone';
  if (!wasImmersive && isNowImmersive) {
    internal.gridVisibleBeforeImmersive = engine.gridSystem.isVisible;
    engine.gridSystem.setVisible(false);
  } else if (wasImmersive && !isNowImmersive) {
    engine.gridSystem.setVisible(internal.gridVisibleBeforeImmersive);
  }
  engine.raycastManager.setCursorVisible(!isNowImmersive);
  if (isNowImmersive) {
    engine.spatialHighlighter?.hideHover();
    engine.lotManager?.updateVisibility('select', false, null);
  } else {
    engine.lotManager?.updateVisibility(engine.activeToolName, useUIStore.getState().showLotOverlays);
  }

  if (mode === 'first_person') {
    engine.buildingManager.selectBuilding(null);
    engine.lotManager.selectLot(null);
    engine.roadManager.selectEdge(null);
    if (engine.onSelectionChanged) engine.onSelectionChanged();

    const startPos = engine.cameraController.target.clone();
    engine.cameraController.enabled = false;
    engine.firstPersonController.enter(startPos, engine.cameraController.azimuth + Math.PI);
  } else if (mode === 'cinematic_drone') {
    engine.cameraController.setDroneMode(true);
  } else {
    if (engine.cameraController.isDroneMode) {
      engine.cameraController.setDroneMode(false);
    }
    if (engine.cameraController.isWalkMode) {
      engine.cameraController.setWalkMode(false);
    }
  }

  if (engine.onCameraModeChanged) {
    engine.onCameraModeChanged(engine.currentCameraMode);
  }

  const isSection = engine.sectionCutManager ? engine.sectionCutManager.currentMode !== 'none' : false;
  const indoorId = engine.firstPersonController ? engine.firstPersonController.getInsideBuildingId() : null;
  engine.buildingManager.updateLOD(
    engine.cameraController.camera.position,
    engine.currentCameraMode,
    isSection,
    engine.isSubsurfaceLensActive,
    60,
    engine.currentQuality,
    indoorId,
    engine.active2DFloorIndex
  );
  if (engine.landscapeManager && engine.currentCameraMode !== 'first_person') {
    engine.landscapeManager.setOrbitFullDetailMode();
  }
}

export function setArchitecturalWorkModeImpl(
  engine: Engine,
  mode: '3d' | 'plan' | 'section' | 'elevation',
  building?: BuildingInstance
): void {
  const targetBld =
    building ||
    (engine.buildingManager.selectedBuildingId
      ? engine.buildingManager.buildings.get(engine.buildingManager.selectedBuildingId)
      : undefined);

  const center = targetBld ? targetBld.position.clone() : engine.cameraController.target;
  if (targetBld) center.y = (targetBld.floorCount * (targetBld.floorHeight || 3.2)) / 2;

  if (mode === '3d') {
    engine.cameraController.setOrthographicMode(false);
    engine.sectionCutManager.setCutMode('none');
    engine.floorPlanAnnotationOverlay.setVisible(false);
  } else if (mode === 'plan') {
    engine.cameraController.setOrthographicMode(true, 'top', center, targetBld ? targetBld.length * 2.5 : 45);
    engine.sectionCutManager.setCutMode('floor_plan');
    engine.floorPlanAnnotationOverlay.setVisible(true);
  } else if (mode === 'section') {
    engine.cameraController.setOrthographicMode(true, 'section', center, targetBld ? targetBld.length * 2.8 : 55);
    engine.sectionCutManager.setVerticalSectionCut(center);
    if (targetBld) {
      engine.floorPlanAnnotationOverlay.renderElevationAnnotations(targetBld, 'section');
    }
  } else if (mode === 'elevation') {
    engine.cameraController.setOrthographicMode(true, 'front', center, targetBld ? targetBld.length * 2.8 : 55);
    engine.sectionCutManager.setCutMode('none');
    if (targetBld) {
      engine.floorPlanAnnotationOverlay.renderElevationAnnotations(targetBld, 'elevation');
    }
  }
}

export function highlightViolationImpl(
  engine: Engine,
  activeSet: Set<ActiveViolationHighlight>,
  target: THREE.Object3D | THREE.Vector3,
  boxSize?: THREE.Vector3,
  durationMs: number = 2000
): void {
  let focusPos: THREE.Vector3;
  let helper: THREE.BoxHelper | THREE.Mesh;

  if ((target as THREE.Object3D).isObject3D) {
    const obj = target as THREE.Object3D;
    focusPos = new THREE.Vector3();
    obj.getWorldPosition(focusPos);
    helper = new THREE.BoxHelper(obj, 0xff3b30);
    (helper.material as THREE.Material).transparent = true;
    (helper.material as THREE.Material).depthTest = false;
  } else {
    focusPos = (target as THREE.Vector3).clone();
    const size = boxSize || new THREE.Vector3(6, 4, 6);
    const geom = new THREE.BoxGeometry(size.x, size.y, size.z);
    const mat = new THREE.MeshBasicMaterial({
      color: 0xff3b30,
      wireframe: true,
      transparent: true,
      opacity: 0.9,
      depthTest: false,
    });
    const mesh = new THREE.Mesh(geom, mat);
    mesh.position.copy(focusPos);
    mesh.position.y += size.y / 2;
    helper = mesh;
  }

  engine.scene.add(helper);
  engine.cameraController.focusAt(focusPos, 24);

  const startTime = performance.now();
  const entry: ActiveViolationHighlight = {
    intervalId: null as unknown as ReturnType<typeof setInterval>,
    helper,
  };
  const cleanup = () => {
    clearInterval(entry.intervalId);
    activeSet.delete(entry);
    engine.scene.remove(helper);
    if ((helper as THREE.BoxHelper).isLineSegments) {
      (helper as THREE.BoxHelper).geometry?.dispose();
      ((helper as THREE.BoxHelper).material as THREE.Material)?.dispose();
    } else if ((helper as THREE.Mesh).isMesh) {
      (helper as THREE.Mesh).geometry?.dispose();
      ((helper as THREE.Mesh).material as THREE.Material)?.dispose();
    }
  };
  entry.intervalId = setInterval(() => {
    const elapsed = performance.now() - startTime;
    if (elapsed > durationMs) {
      cleanup();
    } else {
      const pulse = 0.5 + 0.5 * Math.sin((elapsed / 200) * Math.PI);
      const mat = (helper as any).material;
      if (mat) {
        mat.opacity = 0.4 + 0.6 * pulse;
      }
    }
  }, 30);
  activeSet.add(entry);
}

export function clearViolationHighlightsImpl(
  engine: Engine,
  activeSet: Set<ActiveViolationHighlight>
): number {
  let count = 0;
  for (const entry of Array.from(activeSet)) {
    clearInterval(entry.intervalId);
    engine.scene?.remove(entry.helper);
    const h = entry.helper;
    if ((h as THREE.BoxHelper).isLineSegments) {
      (h as THREE.BoxHelper).geometry?.dispose();
      ((h as THREE.BoxHelper).material as THREE.Material)?.dispose();
    } else if ((h as THREE.Mesh).isMesh) {
      (h as THREE.Mesh).geometry?.dispose();
      ((h as THREE.Mesh).material as THREE.Material)?.dispose();
    }
    activeSet.delete(entry);
    count++;
  }
  return count;
}

export function setMaquetteDataLensImpl(
  engine: Engine,
  originalMaterials: Map<THREE.Mesh, THREE.Material | THREE.Material[]>,
  lens: MaquetteDataLensType,
  analyzeStreetCorridorFn: (input: {
    averageBuildingHeightMeters: number;
    streetWidthMeters: number;
    hasTrees: boolean;
    buildingHeightsInRowFloors: number[];
  }) => { overallStreetAestheticScore: number }
): void {
  if (originalMaterials.size > 0) {
    for (const [mesh, origMat] of originalMaterials.entries()) {
      mesh.material = origMat;
    }
    originalMaterials.clear();
  }
  engine.terrain?.setMaterialOverride(null);

  engine.currentMaquetteLens = lens;
  if (lens === 'none') return;

  const mq = MaterialLibrary.getInstance().maquetteMaterials;

  if (engine.terrain && engine.terrain.mesh) {
    originalMaterials.set(engine.terrain.mesh, engine.terrain.mesh.material);
    engine.terrain.setMaterialOverride(mq.terrain);
  }

  if (engine.roadManager && engine.roadManager.masterGroup) {
    engine.roadManager.masterGroup.traverse((child) => {
      if ((child as THREE.Mesh).isMesh) {
        const mesh = child as THREE.Mesh;
        if (!originalMaterials.has(mesh)) {
          originalMaterials.set(mesh, mesh.material);
        }
        mesh.material = mq.road;
      }
    });
  }

  let cityScoreCache: any = null;
  if (lens === 'walkability') {
    cityScoreCache = cityScoreAnalyzer.evaluateCity(
      engine.buildingManager,
      engine.roadManager,
      engine.landscapeManager,
      engine.lotManager
    );
  }

  for (const bld of engine.buildingManager.buildings.values()) {
    let targetMat = mq.neutral;

    if (lens === 'kdb_gsb') {
      const lot = engine.lotManager.getLotForBuilding(bld.id);
      if (lot) {
        if (lot.violations.length > 0) {
          targetMat = mq.bad;
        } else if (lot.metrics.kdbPercent > ZONE_RULES[lot.zone]?.maxKDB * 0.85) {
          targetMat = mq.warn;
        } else {
          targetMat = mq.good;
        }
      }
    } else if (lens === 'solar_vent') {
      const report = engine.ventilationAnalyzer.analyzeBuilding(bld.id);
      if (report) {
        if (report.hasCrossVentilation && report.comfortRating === 'Nyaman Alami') {
          targetMat = mq.good;
        } else if (report.hasCrossVentilation || report.overhangMeters >= 1.0) {
          targetMat = mq.warn;
        } else {
          targetMat = mq.bad;
        }
      }
    } else if (lens === 'runoff') {
      const lot = engine.lotManager.getLotForBuilding(bld.id);
      if (lot) {
        const flood = runoffSimulator.evaluateLotFlooding(lot, engine.landscapeManager, 60.0, engine.lotManager);
        if (flood.riskLevel === 'safe') {
          targetMat = mq.good;
        } else if (flood.riskLevel === 'warning') {
          targetMat = mq.warn;
        } else {
          targetMat = mq.bad;
        }
      }
    } else if (lens === 'walkability') {
      if (cityScoreCache?.isolatedBuildingIds?.includes(bld.id)) {
        targetMat = mq.bad;
      } else {
        let isWalkable = false;
        for (const fac of cityScoreCache?.facilities || []) {
          const dist = engine.roadManager.graph.getNetworkWalkDistance(fac.position, bld.position, 400);
          if (dist !== null && dist <= 400) {
            isWalkable = true;
            break;
          }
        }
        targetMat = isWalkable ? mq.good : mq.warn;
      }
    } else if (lens === 'acoustic') {
      const report = acousticAnalyzer.evaluateBuilding(
        bld,
        engine.roadManager,
        engine.landscapeManager,
        engine.buildingManager,
        engine.lotManager
      );
      if (report.status === 'calm') {
        targetMat = mq.good;
      } else if (report.status === 'moderate') {
        targetMat = mq.warn;
      } else {
        targetMat = mq.bad;
      }
    } else if (lens === 'street_aesthetic') {
      let nearestEdge: any = null;
      let minDistSq = Infinity;
      if (engine.roadManager && engine.roadManager.graph) {
        for (const edge of engine.roadManager.graph.edges.values()) {
          const p1 = engine.roadManager.graph.nodes.get(edge.startNodeId)?.position;
          const p2 = engine.roadManager.graph.nodes.get(edge.endNodeId)?.position;
          if (!p1 || !p2) continue;
          const segLenSq = (p2.x - p1.x) ** 2 + (p2.z - p1.z) ** 2;
          let t = 0;
          if (segLenSq > 0.001) {
            t = Math.max(
              0,
              Math.min(1, ((bld.position.x - p1.x) * (p2.x - p1.x) + (bld.position.z - p1.z) * (p2.z - p1.z)) / segLenSq)
            );
          }
          const projX = p1.x + t * (p2.x - p1.x);
          const projZ = p1.z + t * (p2.z - p1.z);
          const dSq = (bld.position.x - projX) ** 2 + (bld.position.z - projZ) ** 2;
          if (dSq < minDistSq) {
            minDistSq = dSq;
            nearestEdge = edge;
          }
        }
      }

      if (nearestEdge) {
        const profile = ROAD_PROFILES[nearestEdge.type as keyof typeof ROAD_PROFILES] || { width: 12.0 };
        const roadWidth = nearestEdge.customProfile?.width || profile.width || 12.0;
        const bldHeight = Math.max(3.0, (bld.floorCount || 1) * 3.2);
        let hasTrees = false;
        if (engine.landscapeManager) {
          for (const item of engine.landscapeManager.items.values()) {
            if (
              item.type.includes('tree') ||
              item.type.includes('pohon') ||
              item.type.includes('palm') ||
              item.type.includes('ketapang')
            ) {
              const d = Math.hypot(item.position.x - bld.position.x, item.position.z - bld.position.z);
              if (d <= 20.0) {
                hasTrees = true;
                break;
              }
            }
          }
        }

        const corridor = analyzeStreetCorridorFn({
          averageBuildingHeightMeters: bldHeight,
          streetWidthMeters: roadWidth,
          hasTrees,
          buildingHeightsInRowFloors: [bld.floorCount || 1],
        });

        if (corridor.overallStreetAestheticScore >= 75) {
          targetMat = mq.good;
        } else if (corridor.overallStreetAestheticScore >= 50) {
          targetMat = mq.warn;
        } else {
          targetMat = mq.bad;
        }
      } else {
        targetMat = mq.warn;
      }
    }

    const grp = engine.buildingManager.getBuildingGroup(bld.id);
    if (grp) {
      grp.traverse((child) => {
        if ((child as THREE.Mesh).isMesh) {
          const mesh = child as THREE.Mesh;
          if (!originalMaterials.has(mesh)) {
            originalMaterials.set(mesh, mesh.material);
          }
          mesh.material = targetMat;
        }
      });
    }
  }
}
