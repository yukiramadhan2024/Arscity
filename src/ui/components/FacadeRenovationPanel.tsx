import React from 'react';
import {
  Palette,
  X,
  RotateCcw,
  RotateCw,
  Sparkles,
  Thermometer,
  Check,
  Building2,
} from 'lucide-react';
import { useUIStore } from '../state/useUIStore';
import { proceduralAudio } from '../../audio/ProceduralAudio';
import { UpdateBuildingParamCommand } from '../../core/commands/CityCommands';
import {
  FACADE_STYLE_LIST,
  FACADE_WALL_COLORS,
  FACADE_WALL_MATERIALS,
  buildStyleRenovationPatch,
  evaluateLiveFacadeScores,
  type FacadeArchitecturalStyleId,
} from '../../buildings/FacadeRenovationPresets';
import type { BuildingInstance, WallMaterialType } from '../../buildings/PrefabTypes';

const FONT_SANS = "var(--font-sans, 'Plus Jakarta Sans', sans-serif)";
const FONT_MONO = "var(--font-mono, 'JetBrains Mono', monospace)";

/**
 * FacadeRenovationPanel — Arscity v9.0 Gate 4
 *
 * Side-docked Dark Navy Archviz Glass renovation drawer opened in 1:1 street view
 * via [B] or the HUD "Ubah Fasad" button. Docked strictly to the right viewport edge
 * so the player keeps an unobstructed view of the building facade changing live!
 */
export const FacadeRenovationPanel: React.FC = () => {
  const engine = useUIStore((s) => s.engine);
  const cameraMode = useUIStore((s) => s.cameraMode);
  const isPhotoMode = useUIStore((s) => s.isPhotoMode);
  const facadeRenovationBuildingId = useUIStore((s) => s.facadeRenovationBuildingId);
  const setFacadeRenovationBuildingId = useUIStore((s) => s.setFacadeRenovationBuildingId);
  const canUndo = useUIStore((s) => s.canUndo);
  const canRedo = useUIStore((s) => s.canRedo);
  // Subscribe to historyVersion so keyboard Ctrl+Z / Ctrl+Y immediately re-renders scores & selected presets
  const _historyVersion = useUIStore((s) => s.historyVersion);
  void _historyVersion;

  const [, setTick] = React.useState(0);

  if (
    !facadeRenovationBuildingId ||
    !engine ||
    cameraMode !== 'first_person' ||
    isPhotoMode
  ) {
    return null;
  }

  const building = engine.buildingManager.buildings.get(facadeRenovationBuildingId);
  if (!building) {
    return null;
  }

  const scores = evaluateLiveFacadeScores(building);

  const applyPatch = (patch: Partial<BuildingInstance>, description: string) => {
    const prev: Partial<BuildingInstance> = {};
    for (const key of Object.keys(patch) as Array<keyof BuildingInstance>) {
      (prev as any)[key] = (building as any)[key];
    }
    const cmd = new UpdateBuildingParamCommand(engine, building.id, prev, patch, description);
    engine.commandManager.execute(cmd);
    engine.markUnsavedChanges(true);
    engine.thermalComfortEngine?.processAmortizedStep(10);
    proceduralAudio.playPlacementChord();
    setTick((n) => n + 1);
  };

  const handleSelectStyle = (styleId: FacadeArchitecturalStyleId) => {
    proceduralAudio.playTaptic('selection');
    const patch = buildStyleRenovationPatch(styleId, building);
    applyPatch(patch, `Renovasi Gaya Fasad: ${styleId}`);
  };

  const handleSelectColor = (hex: string, label: string) => {
    proceduralAudio.playTaptic('selection');
    applyPatch({ wallColor: hex }, `Ubah Warna Fasad: ${label}`);
  };

  const handleSelectMaterial = (mat: WallMaterialType, label: string) => {
    proceduralAudio.playTaptic('selection');
    applyPatch({ wallMaterial: mat }, `Ubah Material Fasad: ${label}`);
  };

  const handleClose = () => {
    proceduralAudio.playTaptic('light');
    setFacadeRenovationBuildingId(null);
  };

  return (
    <aside
      role="dialog"
      aria-label="Renovasi Fasad 1:1"
      data-testid="facade-renovation-panel"
      className="arscity-hud-panel interactive"
      style={{
        position: 'fixed',
        top: '20px',
        right: '20px',
        width: '318px',
        maxHeight: 'calc(100vh - 108px)',
        overflowY: 'auto',
        zIndex: 75,
        borderRadius: '18px',
        padding: '14px 16px',
        pointerEvents: 'auto',
        fontFamily: FONT_SANS,
        color: '#D3EFFA',
        display: 'flex',
        flexDirection: 'column',
        gap: '12px',
      }}
    >
      {/* Header */}
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '8px' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: '9px', minWidth: 0 }}>
          <div
            style={{
              width: '32px',
              height: '32px',
              borderRadius: '10px',
              background: '#FC8296',
              color: '#072D59',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              flexShrink: 0,
            }}
          >
            <Palette size={16} strokeWidth={2.3} />
          </div>
          <div style={{ minWidth: 0 }}>
            <div style={{ fontSize: '10px', fontWeight: 700, letterSpacing: '0.06em', textTransform: 'uppercase', color: '#FC8296' }}>
              Renovasi Fasad Langsung [B]
            </div>
            <div
              style={{
                fontSize: '13px',
                fontWeight: 800,
                color: '#FFFFFF',
                whiteSpace: 'nowrap',
                overflow: 'hidden',
                textOverflow: 'ellipsis',
              }}
            >
              {building.name}
            </div>
          </div>
        </div>

        <button
          type="button"
          data-testid="facade-renovation-close-btn"
          onClick={handleClose}
          title="Tutup Renovasi Fasad (Esc / B)"
          style={{
            width: '28px',
            height: '28px',
            borderRadius: '9999px',
            border: '1px solid rgba(211, 239, 250, 0.20)',
            background: 'rgba(211, 239, 250, 0.10)',
            color: '#D3EFFA',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            cursor: 'pointer',
            flexShrink: 0,
          }}
        >
          <X size={14} />
        </button>
      </div>

      {/* Live Aesthetic & Microclimate Impact Telemetry */}
      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '7px' }}>
        <div
          className="arscity-hud-card"
          data-testid="facade-aesthetic-score"
          style={{ padding: '8px 10px', borderRadius: '12px', display: 'flex', flexDirection: 'column', gap: '2px' }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: '4px', fontSize: '10px', color: 'rgba(211, 239, 250, 0.72)' }}>
            <Sparkles size={11} color="#FC8296" />
            <span>Estetika</span>
          </div>
          <div style={{ fontFamily: FONT_MONO, fontSize: '15px', fontWeight: 800, color: '#FFFFFF' }}>
            {scores.aestheticScore}/100
          </div>
          <div style={{ fontSize: '9.5px', color: '#D3EFFA', opacity: 0.8 }}>
            {scores.styleLabel}
          </div>
        </div>

        <div
          className="arscity-hud-card"
          data-testid="facade-microclimate-score"
          style={{ padding: '8px 10px', borderRadius: '12px', display: 'flex', flexDirection: 'column', gap: '2px' }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: '4px', fontSize: '10px', color: 'rgba(211, 239, 250, 0.72)' }}>
            <Thermometer size={11} color="#10B981" />
            <span>Iklim Mikro</span>
          </div>
          <div style={{ fontFamily: FONT_MONO, fontSize: '15px', fontWeight: 800, color: '#FFFFFF' }}>
            {scores.microclimateScore}/100
          </div>
          <div style={{ fontSize: '9.5px', color: '#10B981', fontWeight: 700 }}>
            {scores.coolingDeltaC <= 0 ? `${scores.coolingDeltaC.toFixed(1)}°C Teduh` : `+${scores.coolingDeltaC.toFixed(1)}°C`}
          </div>
        </div>
      </div>

      {/* 4 Architectural Styles Selector */}
      <div style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
        <div style={{ fontSize: '10.5px', fontWeight: 700, color: 'rgba(211, 239, 250, 0.80)', display: 'flex', alignItems: 'center', gap: '5px' }}>
          <Building2 size={12} color="#FC8296" />
          <span>4 Gaya Arsitektur</span>
        </div>
        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '6px' }}>
          {FACADE_STYLE_LIST.map((preset) => {
            const active = building.architecturalStyle === preset.id;
            return (
              <button
                key={preset.id}
                type="button"
                data-testid={`facade-style-${preset.id}`}
                onClick={() => handleSelectStyle(preset.id)}
                style={{
                  padding: '8px 9px',
                  borderRadius: '11px',
                  border: active ? '1.5px solid #FC8296' : '1px solid rgba(211, 239, 250, 0.16)',
                  background: active ? '#FC8296' : 'rgba(211, 239, 250, 0.08)',
                  color: active ? '#072D59' : '#D3EFFA',
                  textAlign: 'left',
                  cursor: 'pointer',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: '3px',
                }}
                title={preset.tagline}
              >
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', fontSize: '11px', fontWeight: 800 }}>
                  <span>{preset.name}</span>
                  {active && <Check size={12} strokeWidth={2.8} />}
                </div>
                <div
                  style={{
                    fontSize: '9.5px',
                    lineHeight: 1.3,
                    opacity: active ? 0.88 : 0.72,
                  }}
                >
                  {preset.tagline}
                </div>
              </button>
            );
          })}
        </div>
      </div>

      {/* Facade Wall Color Swatches */}
      <div style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
        <div style={{ fontSize: '10.5px', fontWeight: 700, color: 'rgba(211, 239, 250, 0.80)' }}>
          Warna Dinding Fasad
        </div>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(8, 1fr)', gap: '6px' }}>
          {FACADE_WALL_COLORS.map((swatch) => {
            const active = (building.wallColor || '').toUpperCase() === swatch.hex.toUpperCase();
            return (
              <button
                key={swatch.id}
                type="button"
                data-testid={`facade-color-${swatch.id}`}
                onClick={() => handleSelectColor(swatch.hex, swatch.label)}
                title={swatch.label}
                aria-label={swatch.label}
                style={{
                  width: '28px',
                  height: '28px',
                  borderRadius: '8px',
                  background: swatch.hex,
                  border: active ? '2.5px solid #FC8296' : '1.5px solid rgba(7, 26, 56, 0.45)',
                  cursor: 'pointer',
                  padding: 0,
                }}
              />
            );
          })}
        </div>
      </div>

      {/* Wall Material Accents */}
      <div style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
        <div style={{ fontSize: '10.5px', fontWeight: 700, color: 'rgba(211, 239, 250, 0.80)' }}>
          Material Dinding Utama
        </div>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: '5px' }}>
          {FACADE_WALL_MATERIALS.map((m) => {
            const active = building.wallMaterial === m.id;
            return (
              <button
                key={m.id}
                type="button"
                data-testid={`facade-material-${m.id}`}
                onClick={() => handleSelectMaterial(m.id, m.label)}
                style={{
                  padding: '5px 9px',
                  borderRadius: '9999px',
                  border: active ? '1px solid #072D59' : '1px solid rgba(211, 239, 250, 0.18)',
                  background: active ? '#D3EFFA' : 'rgba(211, 239, 250, 0.08)',
                  color: active ? '#072D59' : '#D3EFFA',
                  fontSize: '10.5px',
                  fontWeight: active ? 800 : 600,
                  cursor: 'pointer',
                }}
              >
                {m.label}
              </button>
            );
          })}
        </div>
      </div>

      {/* Undo / Redo Footer */}
      <div style={{ display: 'flex', alignItems: 'center', gap: '6px', paddingTop: '2px' }}>
        <button
          type="button"
          data-testid="facade-undo-btn"
          disabled={!canUndo}
          onClick={() => {
            proceduralAudio.playTaptic('light');
            engine.commandManager.undo();
            setTick((n) => n + 1);
          }}
          style={{
            flex: 1,
            display: 'inline-flex',
            alignItems: 'center',
            justifyContent: 'center',
            gap: '5px',
            padding: '6px 10px',
            borderRadius: '10px',
            border: '1px solid rgba(211, 239, 250, 0.18)',
            background: 'rgba(211, 239, 250, 0.10)',
            color: canUndo ? '#D3EFFA' : 'rgba(211, 239, 250, 0.35)',
            fontSize: '11px',
            fontWeight: 700,
            cursor: canUndo ? 'pointer' : 'not-allowed',
          }}
        >
          <RotateCcw size={12} />
          <span>Urungkan</span>
        </button>

        <button
          type="button"
          data-testid="facade-redo-btn"
          disabled={!canRedo}
          onClick={() => {
            proceduralAudio.playTaptic('light');
            engine.commandManager.redo();
            setTick((n) => n + 1);
          }}
          style={{
            flex: 1,
            display: 'inline-flex',
            alignItems: 'center',
            justifyContent: 'center',
            gap: '5px',
            padding: '6px 10px',
            borderRadius: '10px',
            border: '1px solid rgba(211, 239, 250, 0.18)',
            background: 'rgba(211, 239, 250, 0.10)',
            color: canRedo ? '#D3EFFA' : 'rgba(211, 239, 250, 0.35)',
            fontSize: '11px',
            fontWeight: 700,
            cursor: canRedo ? 'pointer' : 'not-allowed',
          }}
        >
          <RotateCw size={12} />
          <span>Ulangi</span>
        </button>
      </div>
    </aside>
  );
};
