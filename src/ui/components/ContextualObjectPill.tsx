import React, { useEffect, useState } from 'react';
import * as THREE from 'three';
import {
  RotateCw,
  Footprints,
  Sparkles,
  SlidersHorizontal,
  Trash2,
  ArrowUpCircle,
  ArrowLeftRight,
  X,
} from 'lucide-react';
import { useUIStore } from '../state/useUIStore';
import { proceduralAudio } from '../../audio/ProceduralAudio';
import { showSnackbar } from '../state/useSnackbarStore';
import {
  RemoveBuildingCommand,
  RemoveLotCommand,
  RemoveRoadCommand,
  UpdateBuildingParamCommand,
  UpdateRoadEdgeCommand,
} from '../../core/commands/CityCommands';
import type { RoadType } from '../../roads/RoadTypes';
import type { ZoneType } from '../../zones/ZoneTypes';

export interface ClampedPillPosition {
  x: number;
  y: number;
  isOnScreen: boolean;
}

const ROAD_UPGRADE_ORDER: RoadType[] = ['alley', 'local', 'collector', 'arterial'];
const ZONE_VARIATION_CYCLE: ZoneType[] = ['residential', 'commercial', 'office', 'mixed_use', 'public_facility', 'green_space'];
const BUILDING_COLOR_VARIATIONS: string[] = ['#F8FAFC', '#FEF3C7', '#E2E8F0', '#F1F5F9', '#E0F2FE', '#FCE7F3'];

/**
 * Projects a 3D world anchor into 2D viewport pixel coordinates and clamps the pill
 * strictly inside safe viewport bounds so it never clips off-screen or collides with TopHeader / BottomToolbar.
 */
export function projectWorldToClampedViewport(
  worldPos: THREE.Vector3,
  camera: THREE.Camera | null | undefined,
  viewportW: number,
  viewportH: number,
  pillW: number = 360,
  pillH: number = 46
): ClampedPillPosition {
  const safeW = Math.max(320, Number.isFinite(viewportW) ? viewportW : 1280);
  const safeH = Math.max(240, Number.isFinite(viewportH) ? viewportH : 720);
  const marginX = 20;
  const topMargin = 82;
  const bottomMargin = 104;

  const fallbackX = Math.max(marginX, Math.min(safeW - pillW - marginX, (safeW - pillW) * 0.5));
  const fallbackY = Math.max(topMargin, Math.min(safeH - pillH - bottomMargin, safeH * 0.28));

  if (!camera) {
    return { x: fallbackX, y: fallbackY, isOnScreen: true };
  }

  const projected = worldPos.clone().project(camera);
  if (
    !Number.isFinite(projected.x) ||
    !Number.isFinite(projected.y) ||
    !Number.isFinite(projected.z) ||
    projected.z > 1.0
  ) {
    return { x: fallbackX, y: fallbackY, isOnScreen: false };
  }

  const rawX = (projected.x * 0.5 + 0.5) * safeW - pillW * 0.5;
  const rawY = (-projected.y * 0.5 + 0.5) * safeH - pillH - 22;

  const clampedX = Math.max(marginX, Math.min(safeW - pillW - marginX, rawX));
  const clampedY = Math.max(topMargin, Math.min(safeH - pillH - bottomMargin, rawY));

  return {
    x: Math.round(clampedX),
    y: Math.round(clampedY),
    isOnScreen: projected.z >= -1.0 && projected.z <= 1.0,
  };
}

export const ContextualObjectPill: React.FC = () => {
  const engine = useUIStore((s) => s.engine);
  const cameraMode = useUIStore((s) => s.cameraMode);
  const setCameraMode = useUIStore((s) => s.setCameraMode);
  const setInspectorVisible = useUIStore((s) => s.setInspectorVisible);
  const isPhotoMode = useUIStore((s) => s.isPhotoMode);
  const isCanvasDragging = useUIStore((s) => s.isCanvasDragging);

  const selectedBuilding = engine?.buildingManager?.getSelectedBuilding?.() ?? null;
  const selectedLot = engine?.lotManager?.getSelectedLot?.() ?? null;
  const selectedEdgeId = engine?.roadManager?.selectedEdgeId ?? null;
  const selectedRoad =
    selectedEdgeId && engine?.roadManager?.graph?.edges
      ? engine.roadManager.graph.edges.get(selectedEdgeId) ?? null
      : null;

  const hasSelection = Boolean(selectedBuilding || selectedLot || selectedRoad);
  const [screenPos, setScreenPos] = useState<ClampedPillPosition>({ x: 460, y: 180, isOnScreen: true });

  const computeWorldAnchor = (): THREE.Vector3 | null => {
    if (selectedBuilding) {
      const h = (selectedBuilding.floorCount || 1) * (selectedBuilding.floorHeight || 3.4);
      return new THREE.Vector3(
        selectedBuilding.position.x,
        selectedBuilding.position.y + Math.min(18, h * 0.65),
        selectedBuilding.position.z
      );
    }
    if (selectedLot) {
      return new THREE.Vector3(
        selectedLot.position.x,
        (selectedLot.position.y || 0) + 2.5,
        selectedLot.position.z
      );
    }
    if (selectedRoad && selectedRoad.controlPoints.length >= 2) {
      const midIdx = Math.floor(selectedRoad.controlPoints.length / 2);
      const a = selectedRoad.controlPoints[0];
      const b = selectedRoad.controlPoints[selectedRoad.controlPoints.length - 1];
      const m = selectedRoad.controlPoints[midIdx] ?? a;
      return new THREE.Vector3(
        (a.x + b.x + m.x) / 3,
        Math.max(a.y, b.y) + 1.8,
        (a.z + b.z + m.z) / 3
      );
    }
    return null;
  };

  useEffect(() => {
    if (!hasSelection || !engine) return;

    const updatePosition = () => {
      const anchor = computeWorldAnchor();
      if (!anchor) return;
      const vw = typeof window !== 'undefined' ? window.innerWidth : 1280;
      const vh = typeof window !== 'undefined' ? window.innerHeight : 720;
      const pillW = selectedRoad ? 350 : 490;
      const next = projectWorldToClampedViewport(
        anchor,
        engine.cameraController?.activeCamera,
        vw,
        vh,
        pillW,
        46
      );
      setScreenPos((prev) =>
        Math.abs(prev.x - next.x) > 1 || Math.abs(prev.y - next.y) > 1 ? next : prev
      );
    };

    updatePosition();
    const timer = typeof window !== 'undefined' ? window.setInterval(updatePosition, 50) : null;
    return () => {
      if (timer !== null) window.clearInterval(timer);
    };
  }, [hasSelection, engine, selectedBuilding?.id, selectedLot?.id, selectedRoad?.id]);

  if (
    !hasSelection ||
    isPhotoMode ||
    isCanvasDragging ||
    (cameraMode !== 'orbit' && cameraMode !== '2d')
  ) {
    return null;
  }

  const handleClose = () => {
    proceduralAudio.playTaptic('light');
    if (typeof engine?.clearSelection === 'function') {
      engine.clearSelection();
    } else {
      engine?.buildingManager?.selectBuilding?.(null);
      engine?.lotManager?.selectLot?.(null);
      engine?.roadManager?.selectEdge?.(null);
      engine?.onSelectionChanged?.();
    }
    setInspectorVisible(false);
  };

  // --- Building / Lot Actions ---
  const handleRotate90 = () => {
    if (!engine) return;
    proceduralAudio.playTaptic('selection');
    if (selectedBuilding) {
      const prevRot = selectedBuilding.rotationY || 0;
      const nextRot = (prevRot + Math.PI * 0.5) % (Math.PI * 2);
      const cmd = new UpdateBuildingParamCommand(
        engine,
        selectedBuilding.id,
        { rotationY: prevRot },
        { rotationY: nextRot },
        `Putar ${selectedBuilding.name} 90°`
      );
      engine.commandManager.execute(cmd);
      engine.onSelectionChanged?.();
    } else if (selectedLot) {
      selectedLot.rotationY = ((selectedLot.rotationY || 0) + Math.PI * 0.5) % (Math.PI * 2);
      engine.lotManager.rebuildLotMesh(selectedLot);
      engine.onSelectionChanged?.();
    }
  };

  const handleEnter1to1Here = () => {
    if (!engine) return;
    proceduralAudio.playTaptic('medium');
    const targetObj = selectedBuilding ?? selectedLot;
    if (!targetObj) return;
    const rot = targetObj.rotationY || 0;
    const frontDist = ((targetObj.length || 10) * 0.5) + 4.5;
    const spawnX = targetObj.position.x + Math.sin(rot) * frontDist;
    const spawnZ = targetObj.position.z + Math.cos(rot) * frontDist;
    const groundY = engine.terrain?.getHeightAt?.(spawnX, spawnZ) ?? targetObj.position.y ?? 0;

    engine.cameraController.target.set(spawnX, groundY, spawnZ);
    setInspectorVisible(false);
    setCameraMode('first_person');
    if (engine.firstPersonController) {
      engine.firstPersonController.position.set(spawnX, groundY + 1.65, spawnZ);
      engine.firstPersonController.yaw = rot + Math.PI;
    }
  };

  const handleCycleVariation = () => {
    if (!engine) return;
    proceduralAudio.playTaptic('selection');
    if (selectedBuilding) {
      const prevColor = selectedBuilding.wallColor || '#F8FAFC';
      const curIdx = BUILDING_COLOR_VARIATIONS.indexOf(prevColor.toUpperCase());
      const nextColor =
        BUILDING_COLOR_VARIATIONS[(curIdx + 1 + BUILDING_COLOR_VARIATIONS.length) % BUILDING_COLOR_VARIATIONS.length];
      const cmd = new UpdateBuildingParamCommand(
        engine,
        selectedBuilding.id,
        { wallColor: prevColor },
        { wallColor: nextColor },
        `Ganti Variasi ${selectedBuilding.name}`
      );
      engine.commandManager.execute(cmd);
      showSnackbar({
        variant: 'info',
        title: 'Variasi Fasad Diperbarui',
        detail: `${selectedBuilding.name} kini memakai palet fasad ${nextColor}.`,
        groupKey: 'pill_variation',
      });
    } else if (selectedLot) {
      const idx = ZONE_VARIATION_CYCLE.indexOf(selectedLot.zone);
      const nextZone =
        ZONE_VARIATION_CYCLE[(idx + 1 + ZONE_VARIATION_CYCLE.length) % ZONE_VARIATION_CYCLE.length];
      engine.lotManager.setLotZone(selectedLot.id, nextZone);
      engine.onSelectionChanged?.();
    }
  };

  const handleOpenDetail = () => {
    proceduralAudio.playTaptic('selection');
    setInspectorVisible(true);
  };

  const handleDemolish = () => {
    if (!engine) return;
    proceduralAudio.playTaptic('medium');
    if (selectedBuilding) {
      const cmd = new RemoveBuildingCommand(engine, selectedBuilding);
      engine.commandManager.execute(cmd);
    } else if (selectedLot) {
      const cmd = new RemoveLotCommand(engine, selectedLot);
      engine.commandManager.execute(cmd);
    } else if (selectedRoad) {
      const cmd = new RemoveRoadCommand(engine, selectedRoad.id);
      engine.commandManager.execute(cmd);
    }
    setInspectorVisible(false);
    engine.onSelectionChanged?.();
  };

  // --- Road Actions ---
  const handleUpgradeRoadType = () => {
    if (!engine || !selectedRoad) return;
    proceduralAudio.playTaptic('selection');
    const curIdx = ROAD_UPGRADE_ORDER.indexOf(selectedRoad.type);
    const nextType =
      curIdx >= 0
        ? ROAD_UPGRADE_ORDER[(curIdx + 1) % ROAD_UPGRADE_ORDER.length]
        : 'collector';
    const cmd = new UpdateRoadEdgeCommand(engine, selectedRoad.id, { type: nextType });
    engine.commandManager.execute(cmd);
    engine.onSelectionChanged?.();
    showSnackbar({
      variant: 'success',
      title: 'Tipe Jalan Diperbarui',
      detail: `Segmen jalan ditingkatkan ke kelas ${nextType.toUpperCase()}.`,
      groupKey: 'pill_road_upgrade',
    });
  };

  const handleFlipOrCheckRoadDirection = () => {
    if (!engine || !selectedRoad) return;
    proceduralAudio.playTaptic('selection');
    const prevStart = selectedRoad.startNodeId;
    selectedRoad.startNodeId = selectedRoad.endNodeId;
    selectedRoad.endNodeId = prevStart;
    selectedRoad.controlPoints = [...selectedRoad.controlPoints].reverse();
    engine.roadManager.rebuildEdgeMesh(selectedRoad.id);
    engine.ambientTrafficSystem?.rebuildAgents?.();
    engine.onSelectionChanged?.();
    showSnackbar({
      variant: 'info',
      title: 'Arah Ruas Jalan Dibalik',
      detail: `Orientasi arus segmen ${selectedRoad.type} (${Math.round(selectedRoad.length)}m) telah diperbarui.`,
      groupKey: 'pill_road_dir',
    });
  };

  const btnStyle: React.CSSProperties = {
    display: 'inline-flex',
    alignItems: 'center',
    gap: '5px',
    padding: '5px 10px',
    borderRadius: '9999px',
    border: '1px solid rgba(211, 239, 250, 0.16)',
    background: 'rgba(211, 239, 250, 0.08)',
    color: '#D3EFFA',
    fontSize: '11px',
    fontWeight: 700,
    cursor: 'pointer',
    whiteSpace: 'nowrap',
  };

  const objectTitle = selectedBuilding
    ? selectedBuilding.name
    : selectedLot
      ? selectedLot.name
      : selectedRoad
        ? `Jalan ${selectedRoad.type.toUpperCase()}`
        : '';

  return (
    <div
      role="toolbar"
      aria-label="Aksi Cepat Objek Terpilih"
      data-contextual-pill="true"
      className="arscity-hud-panel interactive"
      style={{
        position: 'fixed',
        left: `${screenPos.x}px`,
        top: `${screenPos.y}px`,
        zIndex: 42,
        display: 'flex',
        alignItems: 'center',
        gap: '6px',
        padding: '6px 10px',
        borderRadius: '9999px',
        pointerEvents: 'auto',
        fontFamily: '"Plus Jakarta Sans", sans-serif',
      }}
    >
      <span
        style={{
          fontSize: '11px',
          fontWeight: 800,
          color: '#FC8296',
          padding: '0 6px 0 4px',
          maxWidth: '125px',
          overflow: 'hidden',
          textOverflow: 'ellipsis',
          whiteSpace: 'nowrap',
        }}
        title={objectTitle}
      >
        {objectTitle}
      </span>

      {(selectedBuilding || selectedLot) && (
        <>
          <button type="button" onClick={handleRotate90} style={btnStyle} title="Putar objek 90 derajat">
            <RotateCw size={12} />
            <span>Putar 90°</span>
          </button>
          <button
            type="button"
            onClick={handleEnter1to1Here}
            style={{
              ...btnStyle,
              background: '#FC8296',
              color: '#072D59',
              border: '1px solid rgba(7, 26, 56, 0.25)',
            }}
            title="Masuk mode Pejalan Kaki Skala 1:1 tepat di lokasi ini"
          >
            <Footprints size={12} />
            <span>Masuk Skala 1:1 di Sini</span>
          </button>
          <button type="button" onClick={handleCycleVariation} style={btnStyle} title="Ganti variasi fasad atau zona">
            <Sparkles size={12} />
            <span>Ganti Variasi</span>
          </button>
          <button type="button" onClick={handleOpenDetail} style={btnStyle} title="Buka panel detail inspektor kanan">
            <SlidersHorizontal size={12} />
            <span>Detail</span>
          </button>
          <button
            type="button"
            onClick={handleDemolish}
            style={{ ...btnStyle, color: '#FCA5A5', borderColor: 'rgba(252, 130, 150, 0.35)' }}
            title="Bongkar objek terpilih"
          >
            <Trash2 size={12} />
            <span>Bongkar</span>
          </button>
        </>
      )}

      {selectedRoad && !selectedBuilding && !selectedLot && (
        <>
          <button
            type="button"
            onClick={handleUpgradeRoadType}
            style={{
              ...btnStyle,
              background: '#FC8296',
              color: '#072D59',
              border: '1px solid rgba(7, 26, 56, 0.25)',
            }}
            title="Tingkatkan hierarki kelas jalan"
          >
            <ArrowUpCircle size={12} />
            <span>Upgrade Tipe Jalan</span>
          </button>
          <button
            type="button"
            onClick={handleFlipOrCheckRoadDirection}
            style={btnStyle}
            title="Balik dan periksa arah segmen jalan"
          >
            <ArrowLeftRight size={12} />
            <span>Balik/Cek Arah</span>
          </button>
          <button
            type="button"
            onClick={handleDemolish}
            style={{ ...btnStyle, color: '#FCA5A5', borderColor: 'rgba(252, 130, 150, 0.35)' }}
            title="Bongkar segmen jalan terpilih"
          >
            <Trash2 size={12} />
            <span>Bongkar</span>
          </button>
        </>
      )}

      <button
        type="button"
        aria-label="Tutup Aksi Cepat Objek"
        onClick={handleClose}
        style={{
          width: '22px',
          height: '22px',
          borderRadius: '50%',
          border: 'none',
          background: 'rgba(211, 239, 250, 0.14)',
          color: '#D3EFFA',
          display: 'inline-flex',
          alignItems: 'center',
          justifyContent: 'center',
          cursor: 'pointer',
          padding: 0,
        }}
      >
        <X size={12} />
      </button>
    </div>
  );
};
