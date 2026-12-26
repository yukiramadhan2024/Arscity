import React, { useEffect, useState } from 'react';
import { AnimatePresence } from 'framer-motion';
import { TopHeader } from './TopHeader';
import { SideUtilityDock } from './SideUtilityDock';
import { Minimap } from './Minimap';
import { AnalysisOverlay } from './AnalysisOverlay';
import { InspectorPanel } from './InspectorPanel';
import { BottomToolbar } from './BottomToolbar';
import { SpatialCursorTooltip } from './SpatialCursorTooltip';
import { CommandPaletteModal } from './CommandPaletteModal';
import { ActiveToolHintStrip } from './ActiveToolHintStrip';
import { ContextualObjectPill } from './ContextualObjectPill';
import { CitizenTripPill } from './CitizenTripPill';
import { ConstructionControlPill } from './ConstructionControlPill';
import { QuickOnboardingToast } from './QuickOnboardingToast';
import { PerformanceProfilerPanel } from './PerformanceProfilerPanel';
import { useUIStore } from '../state/useUIStore';
import type { CityPulseAlert } from '../../simulation/CityPulseAdvisor';
import { DATA_LENS_META } from '../../analysis/DataOverlayManager';

export interface HudLayoutProps {
  onOpenHelp: () => void;
}

/**
 * HudLayout
 * Anti-overlap HUD Zone Container for Arscity.
 * Organizes God-View UI into protected zones with responsive boundaries:
 * - Top: Navigation and stats header
 * - Left Rail: Side utility dock (Save, Load, Photo, Settings, Help)
 * - Left Panel: Analysis Lab (clamped width, vertical scroll bound)
 * - Bottom Left: Minimap radar (auto-collapses to compass when Left Panel is active)
 * - Right: Property Inspector (bounded height, scrollable)
 * - Bottom Center: Bottom Toolbar and contextual sub-toolbars
 */
export const HudLayout: React.FC<HudLayoutProps> = ({ onOpenHelp }) => {
  const { activeTool, isSideDockExpanded, isCanvasDragging, engine, isPhotoMode, gameMode, activeDataLens, setActiveDataLens } = useUIStore();
  const isAnalyzeActive = activeTool === 'analyze';
  const activeLensMeta = DATA_LENS_META[activeDataLens];
  const [cityPulse, setCityPulse] = useState<CityPulseAlert | null>(null);
  const [gizmoTelemetry, setGizmoTelemetry] = useState<{
    active: boolean;
    label: string;
    value: string;
    secondary?: string;
    warning?: string;
  }>({ active: false, label: '', value: '' });

  useEffect(() => {
    if (!engine) return;
    const prevCb = engine.onCityPulseChanged;
    engine.onCityPulseChanged = (alert) => {
      setCityPulse(alert);
      prevCb?.(alert);
    };
    setCityPulse(engine.cityPulseAdvisor?.getActiveAlert() ?? null);
    return () => {
      engine.onCityPulseChanged = prevCb;
    };
  }, [engine]);

  useEffect(() => {
    if (!engine) return;
    const syncTelemetry = () => {
      const t = engine.buildingGizmoManager?.liveGizmoTelemetry;
      if (!t || !t.active) {
        setGizmoTelemetry((prev) => (prev.active ? { active: false, label: '', value: '' } : prev));
        return;
      }
      setGizmoTelemetry((prev) => {
        if (
          prev.active === t.active &&
          prev.label === t.label &&
          prev.value === t.value &&
          prev.secondary === t.secondary &&
          prev.warning === t.warning
        ) {
          return prev;
        }
        return {
          active: t.active,
          label: t.label,
          value: t.value,
          secondary: t.secondary,
          warning: t.warning,
        };
      });
    };
    const interval = window.setInterval(syncTelemetry, 90);
    return () => window.clearInterval(interval);
  }, [engine]);

  return (
    <div
      id="arscity-hud-root"
      style={{
        position: 'fixed',
        inset: 0,
        zIndex: 'var(--z-hud, 10)' as any,
        pointerEvents: 'none',
        overflow: 'hidden',
        userSelect: 'none',
      }}
    >
      {/* 3D World Spatial Cursor Tooltip */}
      <SpatialCursorTooltip />

      {/* Projected 3D->2D Viewport-Clamped Object Action Pill */}
      <ContextualObjectPill />

      {/* Origin-Destination Citizen/Vehicle Trip Capsule & Follow Camera */}
      <CitizenTripPill />

      {/* Realistic ~18s Multi-Stage Construction Speed (1x/5x) & Instant Finish Control */}
      <ConstructionControlPill />

      {/* Non-Blocking 3-Step Empty New City Micro-Guide */}
      <QuickOnboardingToast />

      {/* Quick Search / Command Palette (Ctrl+K or /) */}
      <CommandPaletteModal />

      {/* ZONE 1: Top Navigation & Metrics Header */}
      <div
        id="hud-zone-top"
        style={{
          position: 'absolute',
          top: 0,
          left: 0,
          right: 0,
          display: 'flex',
          justifyContent: 'center',
          pointerEvents: 'none',
        }}
      >
        <div style={{ pointerEvents: 'auto' }}>
          <TopHeader />
        </div>
      </div>

      {/* ZONE 1.5: Empty State Guide Capsule, Live Gizmo Telemetry & Diegetic City Pulse Pill */}
      <div
        id="hud-zone-guide"
        style={{
          position: 'absolute',
          top: 'var(--hud-top-offset, 76px)',
          left: '50%',
          transform: 'translateX(-50%)',
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'center',
          gap: '8px',
          pointerEvents: 'none',
          zIndex: 15,
        }}
      >
        {activeDataLens !== 'none' && !isPhotoMode && !isCanvasDragging && (
          <div
            role="status"
            aria-label="Legenda Lensa Data 3D"
            className="arscity-hud-panel"
            style={{
              pointerEvents: 'auto',
              display: 'flex',
              alignItems: 'center',
              gap: '10px',
              padding: '5px 12px',
              borderRadius: '9999px',
              color: '#D3EFFA',
              fontFamily: '"Plus Jakarta Sans", sans-serif',
              fontSize: '11px',
              maxWidth: 'min(560px, 88vw)',
            }}
          >
            <span style={{ fontWeight: 800, color: '#FC8296', whiteSpace: 'nowrap' }}>
              {activeLensMeta.label}
            </span>
            {activeLensMeta.legend.map((stop) => (
              <span
                key={stop.label}
                style={{ display: 'inline-flex', alignItems: 'center', gap: '5px', whiteSpace: 'nowrap' }}
              >
                <span
                  style={{
                    width: '9px',
                    height: '9px',
                    borderRadius: '9999px',
                    background: stop.color,
                    border: '1px solid rgba(7, 26, 56, 0.45)',
                    display: 'inline-block',
                  }}
                />
                <span style={{ fontSize: '10.5px', fontWeight: 600 }}>{stop.label}</span>
              </span>
            ))}
            <button
              type="button"
              aria-label="Matikan Lensa Data"
              onClick={() => setActiveDataLens('none')}
              style={{
                border: 'none',
                background: 'rgba(211, 239, 250, 0.14)',
                color: '#D3EFFA',
                borderRadius: '9999px',
                cursor: 'pointer',
                fontWeight: 700,
                fontSize: '10px',
                padding: '2px 7px',
              }}
            >
              Normal
            </button>
          </div>
        )}
        {gameMode === 'simulation' && cityPulse && !isPhotoMode && !isCanvasDragging && !gizmoTelemetry.active && (
          <div
            role="status"
            className="arscity-hud-panel"
            style={{
              pointerEvents: 'auto',
              display: 'flex',
              alignItems: 'center',
              gap: '10px',
              padding: '6px 12px',
              borderRadius: '9999px',
              color: '#D3EFFA',
              border:
                cityPulse.severity === 'alert'
                  ? '1px solid rgba(252, 130, 150, 0.55)'
                  : cityPulse.severity === 'positive'
                    ? '1px solid rgba(16, 185, 129, 0.45)'
                    : '1px solid rgba(211, 239, 250, 0.18)',
              fontFamily: '"Plus Jakarta Sans", sans-serif',
              fontSize: '11.5px',
              maxWidth: 'min(620px, 90vw)',
            }}
          >
            <span
              style={{
                width: '7px',
                height: '7px',
                borderRadius: '9999px',
                flexShrink: 0,
                background:
                  cityPulse.severity === 'alert'
                    ? '#FC8296'
                    : cityPulse.severity === 'caution'
                      ? '#F59E0B'
                      : '#10B981',
              }}
            />
            <span style={{ fontWeight: 700, whiteSpace: 'nowrap' }}>{cityPulse.title}</span>
            <span style={{ opacity: 0.85, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
              {cityPulse.detail}
            </span>
            <span
              style={{
                fontFamily: '"JetBrains Mono", monospace',
                fontSize: '10px',
                fontWeight: 700,
                padding: '2px 7px',
                borderRadius: '9999px',
                background: cityPulse.severity === 'positive' ? '#0A2E5B' : '#FC8296',
                color: cityPulse.severity === 'positive' ? '#D3EFFA' : '#0A2E5B',
                flexShrink: 0,
              }}
            >
              {cityPulse.metricTag}
            </span>
            {cityPulse.focusPosition && (
              <button
                type="button"
                aria-label="Fokus Lokasi Masalah"
                onClick={() => {
                  if (engine && cityPulse.focusPosition) {
                    engine.cameraController.focusAt(cityPulse.focusPosition, 48);
                  }
                }}
                style={{
                  border: '1px solid rgba(211, 239, 250, 0.28)',
                  background: '#FC8296',
                  color: '#072D59',
                  borderRadius: '9999px',
                  cursor: 'pointer',
                  fontWeight: 800,
                  fontSize: '10.5px',
                  padding: '3px 9px',
                  whiteSpace: 'nowrap',
                  flexShrink: 0,
                }}
              >
                Fokus Lokasi
              </button>
            )}
            <button
              type="button"
              aria-label="Tutup pemberitahuan kondisi kota"
              onClick={() => {
                engine?.cityPulseAdvisor?.dismiss();
                setCityPulse(null);
              }}
              style={{
                border: 'none',
                background: 'transparent',
                color: 'inherit',
                cursor: 'pointer',
                fontWeight: 700,
                fontSize: '12px',
                padding: '0 4px',
                lineHeight: 1,
                flexShrink: 0,
              }}
            >
              X
            </button>
          </div>
        )}
        {gizmoTelemetry.active && (
          <div
            style={{
              display: 'flex',
              flexDirection: 'column',
              alignItems: 'center',
              gap: '4px',
              padding: '8px 14px',
              borderRadius: '14px',
              background: '#072D59',
              color: '#DBF2FC',
              border: gizmoTelemetry.warning
                ? '1.5px solid #FD6E8E'
                : '1.5px solid rgba(219, 242, 252, 0.25)',
              boxShadow: '0 4px 0 #051E3D',
              fontFamily: '"Plus Jakarta Sans", sans-serif',
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: '8px', fontSize: '12px', fontWeight: 700 }}>
              <span style={{ color: '#DBF2FC' }}>{gizmoTelemetry.label}</span>
              <span style={{ fontFamily: '"JetBrains Mono", monospace', color: '#FFFFFF' }}>
                {gizmoTelemetry.value}
              </span>
              {gizmoTelemetry.secondary && (
                <span
                  style={{
                    fontFamily: '"JetBrains Mono", monospace',
                    fontSize: '11px',
                    color: '#DBF2FC',
                    opacity: 0.85,
                  }}
                >
                  {gizmoTelemetry.secondary}
                </span>
              )}
            </div>
            {gizmoTelemetry.warning && (
              <div
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: '6px',
                  fontSize: '11.5px',
                  fontWeight: 700,
                  color: '#FD6E8E',
                }}
              >
                <svg
                  width="14"
                  height="14"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="#FD6E8E"
                  strokeWidth="2.4"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                >
                  <path d="M10.29 3.86L1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z" />
                  <line x1="12" y1="9" x2="12" y2="13" />
                  <line x1="12" y1="17" x2="12.01" y2="17" />
                </svg>
                <span>{gizmoTelemetry.warning}</span>
              </div>
            )}
          </div>
        )}
        {/* Contextual Micro Action Hint Strip (only when holding an active tool) */}
        <ActiveToolHintStrip />
      </div>

      {/* ZONE 2: Left Utility Rail (Fixed Top-Left Dock Anchored Directly inside SideUtilityDock) */}
      <SideUtilityDock onOpenHelp={onOpenHelp} />

      {/* ZONE 3: Left Laboratory Panel (Analysis Overlay) */}
      <AnimatePresence>
        {isAnalyzeActive && (
          <div
            id="hud-zone-left-panel"
            style={{
              position: 'absolute',
              left: '88px',
              top: 'var(--hud-top-offset, 76px)',
              bottom: 'var(--hud-bottom-reserve, 80px)',
              width: 'var(--hud-left-panel-width, clamp(300px, 25vw, 348px))',
              pointerEvents: 'none',
            }}
          >
            <div style={{ pointerEvents: 'auto', height: '100%' }}>
              <AnalysisOverlay />
            </div>
          </div>
        )}
      </AnimatePresence>

      {/* ZONE 4: Bottom-Right Radar / Minimap */}
      <div
        id="hud-zone-bottom-right"
        style={{
          position: 'absolute',
          right: 'var(--hud-edge, 16px)',
          bottom: 'var(--hud-edge, 16px)',
          display: 'flex',
          justifyContent: 'flex-end',
          alignItems: 'flex-end',
          pointerEvents: 'none',
          zIndex: 10,
        }}
      >
        <div style={{ pointerEvents: 'auto' }}>
          <Minimap />
        </div>
      </div>

      {/* ZONE 5: Right Property Inspector */}
      <div
        id="hud-zone-right"
        style={{
          position: 'absolute',
          right: 'var(--hud-edge, 16px)',
          top: 'var(--hud-top-offset, 76px)',
          bottom: 'calc(var(--hud-edge, 16px) + 196px)',
          pointerEvents: 'none',
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'flex-end',
        }}
      >
        <div
          data-hud-ghost={isCanvasDragging ? 'true' : 'false'}
          style={{
            pointerEvents: isCanvasDragging ? 'none' : 'auto',
            opacity: isCanvasDragging ? 0.12 : 1,
            transition: 'opacity 150ms ease',
          }}
        >
          <AnimatePresence>
            <InspectorPanel />
          </AnimatePresence>
        </div>
      </div>

      {/* ZONE 6: Bottom Center Construction Dock */}
      <div
        id="hud-zone-bottom-center"
        style={{
          position: 'absolute',
          bottom: 'var(--hud-edge, 16px)',
          left: '50%',
          transform: 'translateX(-50%)',
          maxWidth: 'calc(100vw - 380px)',
          pointerEvents: 'none',
          display: 'flex',
          justifyContent: 'center',
        }}
      >
        <div
          data-hud-ghost={isCanvasDragging ? 'true' : 'false'}
          style={{
            pointerEvents: isCanvasDragging ? 'none' : 'auto',
          }}
        >
          <BottomToolbar />
        </div>
      </div>

      {/* In-Game Performance Profiler Panel (toggleable from Settings & TopHeader) */}
      <PerformanceProfilerPanel />
    </div>
  );
};
