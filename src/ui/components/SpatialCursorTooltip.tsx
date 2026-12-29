import React, { useEffect, useState } from 'react';
import { useUIStore } from '../state/useUIStore';
import { Route, Building, LayoutGrid, AlertTriangle } from 'lucide-react';
import { ROAD_PROFILES, RoadType } from '../../roads/RoadTypes';
import { PREFAB_CATALOG } from '../../buildings/PrefabTypes';
import { BuildingCatalogRegistry } from '../../buildings/BuildingCatalogRegistry';

export const SpatialCursorTooltip: React.FC = () => {
  const engine = useUIStore((s) => s.engine);
  const activeTool = useUIStore((s) => s.activeTool);
  const containerRef = React.useRef<HTMLDivElement | null>(null);
  const lastPosRef = React.useRef<{ x: number; y: number } | null>(null);
  const [, setTick] = useState<number>(0);

  useEffect(() => {
    const intervalId = window.setInterval(() => {
      setTick((t) => (t + 1) % 1000);
    }, 60);

    const handlePointerMove = (e: MouseEvent) => {
      const target = e.target as HTMLElement;
      const isUiBlocked =
        !target ||
        Boolean(
          target.closest('.interactive') ||
            target.closest('.modal-overlay') ||
            target.closest('.modal-sheet') ||
            target.closest('header') ||
            target.closest('aside') ||
            target.closest('button') ||
            target.closest('input') ||
            target.closest('.wh-overlay') ||
            target.tagName === 'BUTTON' ||
            target.tagName === 'INPUT'
        );

      if (isUiBlocked) {
        if (containerRef.current) containerRef.current.style.display = 'none';
        return;
      }

      const posX = Math.min(window.innerWidth - 360, Math.max(16, e.clientX + 16));
      const posY = Math.min(window.innerHeight - 60, Math.max(16, e.clientY + 16));
      lastPosRef.current = { x: posX, y: posY };

      if (containerRef.current) {
        containerRef.current.style.transform = `translate3d(${posX}px, ${posY}px, 0)`;
        containerRef.current.style.display = 'flex';
      }
    };

    const handlePointerLeave = () => {
      if (containerRef.current) {
        containerRef.current.style.display = 'none';
      }
    };

    window.addEventListener('mousemove', handlePointerMove, { passive: true });
    window.addEventListener('pointermove', handlePointerMove as EventListener, { passive: true });
    document.addEventListener('mouseleave', handlePointerLeave);

    return () => {
      window.clearInterval(intervalId);
      window.removeEventListener('mousemove', handlePointerMove);
      window.removeEventListener('pointermove', handlePointerMove as EventListener);
      document.removeEventListener('mouseleave', handlePointerLeave);
    };
  }, []);

  if (!engine) {
    return null;
  }

  // Hide tooltips for nature, terraform, and select to prevent obstructing view
  if (activeTool === 'nature' || activeTool === 'terraform' || activeTool === 'select') {
    return null;
  }

  const capsuleStyle: React.CSSProperties = {
    position: 'fixed',
    left: 0,
    top: 0,
    transform: lastPosRef.current
      ? `translate3d(${lastPosRef.current.x}px, ${lastPosRef.current.y}px, 0)`
      : 'translate3d(-999px, -999px, 0)',
    pointerEvents: 'none',
    zIndex: 150,
    padding: '5px 12px',
    borderRadius: '9999px',
    background: 'rgba(7, 22, 46, 0.88)',
    backdropFilter: 'blur(16px) saturate(160%)',
    WebkitBackdropFilter: 'blur(16px) saturate(160%)',
    border: '1px solid rgba(211, 239, 250, 0.18)',
    boxShadow: '0 8px 24px rgba(3, 10, 24, 0.40)',
    display: 'flex',
    alignItems: 'center',
    gap: '6px',
    whiteSpace: 'nowrap',
    userSelect: 'none',
    color: '#D3EFFA',
    fontSize: '11px',
    fontWeight: 600
  };

  // 1. Zone Tool Live Lot & Subdivision Preview: floating cursor capsule
  if (activeTool === 'zone' && engine.zoneTool?.liveSubdivisionSummary) {
    const summary = engine.zoneTool.liveSubdivisionSummary;
    if (summary.areaM2 > 0) {
      return (
        <div ref={containerRef} style={capsuleStyle}>
          <span
            style={{
              width: '7px',
              height: '7px',
              borderRadius: '50%',
              backgroundColor: summary.lotCount > 0 ? '#fd6e8e' : 'var(--label-secondary)',
              flexShrink: 0,
            }}
          />
          <LayoutGrid size={12} strokeWidth={2} style={{ color: '#fd6e8e' }} />
          <span className="tabular-nums">
            Pratinjau: {summary.lotCount} Petak Kavling • {summary.unitCount} Unit Bangunan • Luas {Math.round(summary.areaM2)} m²
          </span>
        </div>
      );
    }
  }

  // 2. Road Tool Drawing: single-line capsule showing length, elevation/transition, slope %, and steep ramp warning (< 36m)
  if (activeTool === 'road' && engine.roadTool) {
    const rt = engine.roadTool;
    if (rt.isDrawing && rt.startPoint) {
      const currentPt = engine.raycastManager.snappedPoint;
      const telemetry =
        typeof rt.getPreviewRampTelemetry === 'function' ? rt.getPreviewRampTelemetry() : null;
      const fallbackLen = rt.startPoint.distanceTo(currentPt);
      const lengthM =
        telemetry && typeof telemetry.lengthM === 'number' && telemetry.lengthM > 0.15
          ? telemetry.lengthM
          : fallbackLen;
      const startElev = telemetry?.startElevM ?? rt.startElevationOffset ?? 0;
      const endElev = telemetry?.endElevM ?? rt.elevationOffset ?? 0;
      const deltaElevM = telemetry?.deltaElevM ?? Math.abs(endElev - startElev);
      const slopePct =
        telemetry && typeof telemetry.slopePct === 'number' && telemetry.lengthM > 0.15
          ? telemetry.slopePct
          : (deltaElevM / Math.max(0.1, lengthM)) * 100;
      const isRamp = telemetry?.isRamp ?? deltaElevM > 0.5;
      const isSteepRampWarning =
        telemetry?.isSteepRampWarning ?? (isRamp && lengthM < 36.0);
      const isValid = lengthM >= 3.5 && lengthM <= 400.0;

      const fmtElev = (v: number): string => {
        if (v <= 0.05) return '0m';
        const rounded = Math.round(v * 10) / 10;
        const text = Number.isInteger(rounded)
          ? String(rounded)
          : rounded.toFixed(1).replace('.', ',');
        return `+${text}m`;
      };

      const elevText = isRamp
        ? `${fmtElev(startElev)} -> ${fmtElev(endElev)}`
        : fmtElev(endElev);

      const roadCapsuleStyle: React.CSSProperties = isSteepRampWarning
        ? {
            ...capsuleStyle,
            border: '1px solid rgba(252, 211, 77, 0.72)',
          }
        : capsuleStyle;

      return (
        <div ref={containerRef} style={roadCapsuleStyle} data-testid="road-cursor-telemetry">
          <span
            style={{
              width: '7px',
              height: '7px',
              borderRadius: '50%',
              backgroundColor: isValid
                ? isSteepRampWarning
                  ? '#FCD34D'
                  : 'var(--good-ink)'
                : 'var(--bad-ink)',
              boxShadow: 'none',
              flexShrink: 0,
            }}
          />
          <Route
            size={12}
            strokeWidth={2}
            style={{
              color: isValid
                ? isSteepRampWarning
                  ? '#FCD34D'
                  : 'var(--good-ink)'
                : 'var(--bad-ink)',
              flexShrink: 0,
            }}
          />
          <span className="font-mono tabular-nums">
            {lengthM.toFixed(1)}m • {elevText} • {slopePct.toFixed(1)}%
          </span>
          {isSteepRampWarning && (
            <span
              data-testid="road-steep-ramp-warning"
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: '4px',
                color: '#FCD34D',
                fontWeight: 700,
                paddingLeft: '4px',
                borderLeft: '1px solid rgba(252, 211, 77, 0.35)',
              }}
            >
              <AlertTriangle size={12} strokeWidth={2.2} style={{ color: '#FCD34D', flexShrink: 0 }} />
              <span>Tanjakan curam &lt; 36m</span>
            </span>
          )}
        </div>
      );
    }
  }

  // 2. Building Placement: single-line capsule showing name and dimensions
  if (activeTool === 'build' && engine.buildingTool) {
    const bt = engine.buildingTool;
    const catalogItem = BuildingCatalogRegistry.getBuilding(bt.activePresetKey);
    const legacyItem = PREFAB_CATALOG[bt.activePresetKey];
    const name = catalogItem?.name || legacyItem?.name;
    const width = catalogItem?.defaultWidth || legacyItem?.defaultWidth;
    const length = catalogItem?.defaultLength || legacyItem?.defaultLength;

    if (name && width && length) {
      const isValid = bt.isPlacementValid;
      return (
        <div ref={containerRef} style={capsuleStyle}>
          <span
            style={{
              width: '7px',
              height: '7px',
              borderRadius: '50%',
              backgroundColor: isValid ? 'var(--good-ink)' : 'var(--bad-ink)',
              boxShadow: 'none',
              flexShrink: 0
            }}
          />
          <Building size={12} strokeWidth={2} style={{ color: isValid ? 'var(--good-ink)' : 'var(--bad-ink)' }} />
          <span>{name} ({width}×{length}m)</span>
        </div>
      );
    }
  }

  return null;
};
