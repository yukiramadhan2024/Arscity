import React, { useState, useEffect } from 'react';
import { motion } from 'framer-motion';
import {
  Waves,
  ArrowUp,
  ArrowDown,
  Minus,
  X,
  Eye,
  EyeOff,
  Mountain,
  Droplets,
  Sun,
  Compass,
  Trees,
  Sparkles,
  CloudRain,
  CloudFog,
  Sunset,
  Maximize2,
  CheckSquare,
  Square,
} from 'lucide-react';
import { useUIStore } from '../state/useUIStore';
import { TerraformBrushMode } from '../../tools/TerraformTool';
import type { GeographicPresetMode } from '../../world/Terrain';
import { MAP_SIZE_PRESETS, type MapSizePreset } from '../../world/MapCustomGenerator';
import type { GeographicAtmospherePreset } from '../../core/engine/LightingSystem';
import { SPRING_SHEET } from '../motion/appleSprings';
import { proceduralAudio } from '../../audio/ProceduralAudio';

export { MAP_SIZE_PRESETS, type MapSizePreset };

export const TERRAFORM_BRUSH_MODES: Array<{
  id: TerraformBrushMode;
  label: string;
  sublabel: string;
  icon: React.ElementType;
}> = [
  { id: 'mountain_ridge', label: 'Pegunungan', sublabel: 'Puncak & Pinus', icon: Mountain },
  { id: 'lake_basin', label: 'Danau', sublabel: 'Cekungan Air', icon: Droplets },
  { id: 'beach_coast', label: 'Pantai', sublabel: 'Pasir & Kelapa', icon: Waves },
  { id: 'island_raise', label: 'Pulau', sublabel: 'Daratan Pesisir', icon: Compass },
  { id: 'raise', label: 'Bukit', sublabel: 'Naikkan Tanah', icon: ArrowUp },
  { id: 'lower', label: 'Lembah', sublabel: 'Turunkan Tanah', icon: ArrowDown },
  { id: 'flatten', label: 'Ratakan', sublabel: 'Elevasi Nol', icon: Minus },
  { id: 'smooth', label: 'Haluskan', sublabel: 'Kontur Lembut', icon: Sparkles },
  { id: 'river', label: 'Sungai', sublabel: 'Alur Berair', icon: Waves },
];

export const GEOGRAPHIC_PRESET_BUTTONS: Array<{
  id: GeographicPresetMode;
  label: string;
}> = [
  { id: 'mainland', label: 'Daratan' },
  { id: 'coastal_beach', label: 'Pantai' },
  { id: 'island', label: 'Pulau' },
  { id: 'archipelago', label: 'Kepulauan' },
  { id: 'mountain_valley', label: 'Pegunungan' },
  { id: 'caldera_lake', label: 'Danau Kaldera' },
];

export const ATMOSPHERE_PRESET_BUTTONS: Array<{
  id: GeographicAtmospherePreset;
  label: string;
  icon: React.ElementType;
}> = [
  { id: 'tropical_sunny', label: 'Khatulistiwa', icon: Sun },
  { id: 'coastal_breeze', label: 'Pantai Toska', icon: Waves },
  { id: 'highland_mist', label: 'Kabut Gunung', icon: CloudFog },
  { id: 'caldera_serenity', label: 'Danau Asri', icon: Droplets },
  { id: 'archipelago_sunset', label: 'Senja Pulau', icon: Sunset },
  { id: 'monsoon_rain', label: 'Hujan', icon: CloudRain },
];

export const MAP_EXPANSION_SIZES: number[] = [400, 600, 800, 1000, 1200];

export const TerraformSubToolbar = React.forwardRef<HTMLDivElement>((_props, ref) => {
  const engine = useUIStore((s) => s.engine);
  const activeTool = useUIStore((s) => s.activeTool);
  const setActiveTool = useUIStore((s) => s.setActiveTool);
  const activeTerrainMode = useUIStore((s) => s.activeTerrainMode);
  const setActiveTerrainMode = useUIStore((s) => s.setActiveTerrainMode);
  const autoBiomeFlora = useUIStore((s) => s.autoBiomeFlora);
  const setAutoBiomeFlora = useUIStore((s) => s.setAutoBiomeFlora);
  const activeGeographicPreset = useUIStore((s) => s.activeGeographicPreset);
  const applyGeographicPreset = useUIStore((s) => s.applyGeographicPreset);
  const activeAtmospherePreset = useUIStore((s) => s.activeAtmospherePreset);
  const setAtmospherePreset = useUIStore((s) => s.setAtmospherePreset);
  const mapSize = useUIStore((s) => s.mapSize);
  const expandMapBounds = useUIStore((s) => s.expandMapBounds);

  const [brushRadius, setBrushRadius] = useState<number>(14);
  const [brushStrength, setBrushStrength] = useState<number>(1.2);
  const [contourActive, setContourActive] = useState<boolean>(true);
  const [activeTab, setActiveTab] = useState<'pahat' | 'geografi' | 'suasana' | 'peta'>('pahat');
  const [hoveredExpandSize, setHoveredExpandSize] = useState<number | null>(null);

  useEffect(() => {
    if (activeTool !== 'terraform' || activeTab !== 'peta') {
      setHoveredExpandSize(null);
      engine?.setExpansionPreviewBounds?.(null);
    }
    return () => {
      engine?.setExpansionPreviewBounds?.(null);
    };
  }, [activeTool, activeTab, engine]);

  if (activeTool !== 'terraform') {
    return null;
  }

  const handleToggleContour = () => {
    const next = !contourActive;
    setContourActive(next);
    engine?.terrain?.setContourLinesVisible(next);
    proceduralAudio.playTaptic('light');
  };

  const handleSelectMode = (mode: TerraformBrushMode) => {
    setActiveTerrainMode(mode);
    if (engine) {
      if (engine.terraformTool) engine.terraformTool.setMode(mode);
      if (engine.terrainTool) engine.terrainTool.setMode(mode);
      engine.setActiveTool('terraform');
    }
    proceduralAudio.playTaptic('selection');
  };

  const handleRadiusChange = (r: number) => {
    setBrushRadius(r);
    engine?.terraformTool?.setRadius(r);
  };

  const handleStrengthChange = (s: number) => {
    setBrushStrength(s);
    engine?.terraformTool?.setStrength(s);
  };

  const currentMapSize = engine?.terrain?.size || mapSize || 400;

  return (
    <motion.div
      ref={ref}
      initial={{ opacity: 0, scale: 0.94, y: 16 }}
      animate={{ opacity: 1, scale: 1, y: 0 }}
      exit={{ opacity: 0, scale: 0.94, y: 16 }}
      transition={SPRING_SHEET}
      className="arscity-hud-panel"
      style={{
        width: '760px',
        maxWidth: '94vw',
        borderRadius: '20px',
        padding: '12px 14px',
        display: 'flex',
        flexDirection: 'column',
        gap: '9px',
        background: 'rgba(7, 22, 46, 0.88)',
        border: '1px solid rgba(211, 239, 250, 0.16)',
        boxShadow: '0 12px 32px rgba(3, 10, 24, 0.42)',
      }}
    >
      {/* Top Header, Auto-Biome Flora Toggle & Close Button */}
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: '8px',
          paddingBottom: '6px',
          borderBottom: '1px solid rgba(211, 239, 250, 0.12)',
          flexWrap: 'wrap',
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
          <div
            style={{
              width: '28px',
              height: '28px',
              borderRadius: '8px',
              background: 'rgba(253, 110, 142, 0.18)',
              border: '1px solid rgba(253, 110, 142, 0.42)',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              color: '#FD6E8E',
            }}
          >
            <Mountain size={15} />
          </div>
          <div>
            <div style={{ fontSize: '12px', fontWeight: 800, color: '#D3EFFA', letterSpacing: '-0.01em' }}>
              Tanah dan Air — Studio Geografi, Bioma & Perluasan Peta
            </div>
            <div style={{ fontSize: '10px', color: 'rgba(211, 239, 250, 0.72)' }}>
              Pahat pegunungan, danau, pulau, dan pantai pasir atau perluas peta langsung
            </div>
          </div>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
          {/* Auto-Biome Flora Toggle */}
          <button
            onClick={() => {
              proceduralAudio.playTaptic('selection');
              setAutoBiomeFlora(!autoBiomeFlora);
            }}
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: '5px',
              padding: '4px 10px',
              borderRadius: '9999px',
              border: '1.5px solid #0A2E5B',
              background: autoBiomeFlora ? '#FC8296' : '#FFFFFF',
              color: '#0A2E5B',
              fontSize: '10.5px',
              fontWeight: 800,
              cursor: 'pointer',
              boxShadow: '0 2px 8px rgba(3, 10, 24, 0.24)',
            }}
            title="Tanam otomatis Pohon Kelapa di pantai pasir dan Pohon Pinus di lereng pegunungan"
          >
            {autoBiomeFlora ? <CheckSquare size={12} /> : <Square size={12} />}
            <Trees size={12} />
            <span>Flora Bioma Otomatis (Kelapa & Pinus)</span>
          </button>

          {/* Contour Toggle */}
          <button
            onClick={handleToggleContour}
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: '4px',
              padding: '4px 9px',
              borderRadius: '9999px',
              fontSize: '10.5px',
              fontWeight: 700,
              border: '1.5px solid #0A2E5B',
              background: contourActive ? '#0A2E5B' : '#FFFFFF',
              color: contourActive ? '#D3EFFA' : '#0A2E5B',
              cursor: 'pointer',
            }}
            title="Tampilkan Garis Kontur Topografi"
          >
            {contourActive ? <Eye size={12} /> : <EyeOff size={12} />}
            <span>Kontur</span>
          </button>

          <button
            onClick={() => {
              proceduralAudio.playTaptic('light');
              setActiveTool('select');
            }}
            style={{
              width: '24px',
              height: '24px',
              borderRadius: '50%',
              background: '#0A2E5B',
              border: 'none',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              color: '#D3EFFA',
              cursor: 'pointer',
            }}
            title="Tutup Panel Tanah dan Air"
          >
            <X size={13} />
          </button>
        </div>
      </div>

      {/* Compact 4-Tab Segmented Switcher (reduces vertical footprint by >60%) */}
      <div
        role="tablist"
        aria-label="Tab Tanah dan Air"
        style={{
          display: 'grid',
          gridTemplateColumns: 'repeat(4, 1fr)',
          gap: '4px',
          background: 'rgba(6, 20, 40, 0.58)',
          padding: '4px',
          borderRadius: '12px',
        }}
      >
        {(
          [
            { id: 'pahat', label: 'Pahat' },
            { id: 'geografi', label: 'Geografi' },
            { id: 'suasana', label: 'Suasana' },
            { id: 'peta', label: `Ukuran Peta (${currentMapSize}m)` },
          ] as const
        ).map((tab) => {
          const isSel = activeTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              role="tab"
              aria-selected={isSel}
              onClick={() => {
                proceduralAudio.playTaptic('selection');
                setActiveTab(tab.id);
              }}
              style={{
                padding: '5px 8px',
                borderRadius: '9px',
                border: 'none',
                background: isSel ? '#FC8296' : 'transparent',
                color: isSel ? '#0A2E5B' : '#D3EFFA',
                fontSize: '10.5px',
                fontWeight: isSel ? 800 : 600,
                cursor: 'pointer',
                whiteSpace: 'nowrap',
              }}
            >
              {tab.label}
            </button>
          );
        })}
      </div>

      {/* TAB 1: Pahat Geografi + Compact Sliders */}
      {activeTab === 'pahat' && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(9, 1fr)', gap: '5px' }}>
            {TERRAFORM_BRUSH_MODES.map((m) => {
              const isSelected = activeTerrainMode === m.id;
              const Icon = m.icon;
              return (
                <button
                  key={m.id}
                  onClick={() => handleSelectMode(m.id)}
                  style={{
                    display: 'flex',
                    flexDirection: 'column',
                    alignItems: 'center',
                    justifyContent: 'center',
                    gap: '2px',
                    padding: '6px 3px',
                    borderRadius: '11px',
                    border: '1.5px solid #0A2E5B',
                    background: isSelected ? '#FC8296' : '#FFFFFF',
                    boxShadow: isSelected ? '0 4px 12px rgba(3, 10, 24, 0.30)' : 'none',
                    cursor: 'pointer',
                    textAlign: 'center',
                  }}
                >
                  <Icon size={14} style={{ color: '#0A2E5B' }} />
                  <span
                    style={{
                      fontSize: '10px',
                      fontWeight: isSelected ? 800 : 700,
                      color: '#0A2E5B',
                      whiteSpace: 'nowrap',
                    }}
                  >
                    {m.label}
                  </span>
                  <span style={{ fontSize: '8.5px', color: '#0A2E5B', opacity: 0.78, whiteSpace: 'nowrap' }}>
                    {m.sublabel}
                  </span>
                </button>
              );
            })}
          </div>
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '18px' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
              <span className="font-mono" style={{ fontSize: '10px', color: 'rgba(211, 239, 250, 0.80)', fontWeight: 700 }}>
                Radius {brushRadius}m
              </span>
              <input
                type="range"
                min={6}
                max={42}
                step={2}
                value={brushRadius}
                onChange={(e) => handleRadiusChange(Number(e.target.value))}
                style={{ width: '96px', accentColor: '#FD6E8E', height: '4px', cursor: 'pointer' }}
              />
            </div>
            <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
              <span className="font-mono" style={{ fontSize: '10px', color: 'rgba(211, 239, 250, 0.80)', fontWeight: 700 }}>
                Kuat {brushStrength.toFixed(1)}x
              </span>
              <input
                type="range"
                min={0.4}
                max={3.0}
                step={0.2}
                value={brushStrength}
                onChange={(e) => handleStrengthChange(Number(e.target.value))}
                style={{ width: '88px', accentColor: '#FD6E8E', height: '4px', cursor: 'pointer' }}
              />
            </div>
          </div>
        </div>
      )}

      {/* TAB 2: Live Geographic Presets */}
      {activeTab === 'geografi' && (
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            gap: '6px',
            flexWrap: 'wrap',
            padding: '4px 0',
          }}
        >
          {GEOGRAPHIC_PRESET_BUTTONS.map((preset) => {
            const isActive = activeGeographicPreset === preset.id;
            return (
              <button
                key={preset.id}
                onClick={() => {
                  proceduralAudio.playTaptic('medium');
                  applyGeographicPreset(preset.id);
                }}
                style={{
                  padding: '6px 14px',
                  borderRadius: '9999px',
                  border: '1.5px solid #0A2E5B',
                  background: isActive ? '#FC8296' : '#FFFFFF',
                  color: '#0A2E5B',
                  fontSize: '11px',
                  fontWeight: isActive ? 800 : 700,
                  boxShadow: isActive ? '0 4px 12px rgba(3, 10, 24, 0.30)' : 'none',
                  cursor: 'pointer',
                  whiteSpace: 'nowrap',
                }}
              >
                {preset.label}
              </button>
            );
          })}
        </div>
      )}

      {/* TAB 3: Live Atmosphere Presets */}
      {activeTab === 'suasana' && (
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            gap: '6px',
            flexWrap: 'wrap',
            padding: '4px 0',
          }}
        >
          {ATMOSPHERE_PRESET_BUTTONS.map((atm) => {
            const Icon = atm.icon;
            const isSel = activeAtmospherePreset === atm.id;
            return (
              <button
                key={atm.id}
                onClick={() => {
                  proceduralAudio.playTaptic('selection');
                  setAtmospherePreset(atm.id);
                }}
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: '5px',
                  padding: '6px 12px',
                  borderRadius: '9999px',
                  border: '1.5px solid #0A2E5B',
                  background: isSel ? '#FC8296' : '#FFFFFF',
                  color: '#0A2E5B',
                  fontSize: '11px',
                  fontWeight: isSel ? 800 : 700,
                  boxShadow: isSel ? '0 4px 12px rgba(3, 10, 24, 0.30)' : 'none',
                  cursor: 'pointer',
                  whiteSpace: 'nowrap',
                }}
              >
                <Icon size={13} />
                <span>{atm.label}</span>
              </button>
            );
          })}
        </div>
      )}

      {/* TAB 4: Live Map Expansion (400m - 2000m) + Live Boundary Preview on Hover */}
      {activeTab === 'peta' && (
        <div
          style={{
            display: 'flex',
            flexDirection: 'column',
            gap: '6px',
            padding: '2px 0',
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '8px', flexWrap: 'wrap' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
              <Maximize2 size={14} style={{ color: '#FD6E8E' }} />
              <span className="font-mono" style={{ fontSize: '11px', fontWeight: 800, color: '#D3EFFA' }}>
                Ukuran Aktif: {currentMapSize}m x {currentMapSize}m ({Math.round((currentMapSize * currentMapSize) / 10000)} ha)
              </span>
            </div>
            <span style={{ fontSize: '10px', color: hoveredExpandSize ? '#FD6E8E' : 'rgba(211, 239, 250, 0.72)', fontWeight: 700 }}>
              {hoveredExpandSize
                ? `Pratinjau batas perluasan: ${hoveredExpandSize}m x ${hoveredExpandSize}m (pusat kota tetap aman)`
                : 'Arahkan kursor ke ukuran lebih besar untuk pratinjau batas perluasan 3D'}
            </span>
          </div>
          <div
            style={{
              display: 'grid',
              gridTemplateColumns: 'repeat(5, minmax(0, 1fr))',
              gap: '6px',
            }}
          >
            {MAP_SIZE_PRESETS.map((preset) => {
              const isCurrent = preset.size === currentMapSize;
              const isSmaller = preset.size < currentMapSize;
              const isDisabled = isCurrent || isSmaller;
              const isPreviewed = hoveredExpandSize === preset.size;
              return (
                <button
                  key={preset.size}
                  type="button"
                  disabled={isDisabled}
                  onMouseEnter={() => {
                    if (!isDisabled) {
                      setHoveredExpandSize(preset.size);
                      engine?.setExpansionPreviewBounds?.(preset.size);
                    }
                  }}
                  onMouseLeave={() => {
                    setHoveredExpandSize(null);
                    engine?.setExpansionPreviewBounds?.(null);
                  }}
                  onFocus={() => {
                    if (!isDisabled) {
                      setHoveredExpandSize(preset.size);
                      engine?.setExpansionPreviewBounds?.(preset.size);
                    }
                  }}
                  onBlur={() => {
                    setHoveredExpandSize(null);
                    engine?.setExpansionPreviewBounds?.(null);
                  }}
                  onClick={() => {
                    proceduralAudio.playTaptic('medium');
                    setHoveredExpandSize(null);
                    engine?.setExpansionPreviewBounds?.(null);
                    expandMapBounds(preset.size);
                  }}
                  style={{
                    display: 'flex',
                    flexDirection: 'column',
                    alignItems: 'flex-start',
                    gap: '1px',
                    padding: '6px 8px',
                    borderRadius: '11px',
                    border: isPreviewed
                      ? '1.5px solid #FD6E8E'
                      : '1.5px solid #0A2E5B',
                    background: isCurrent
                      ? '#FC8296'
                      : isSmaller
                        ? 'rgba(211, 239, 250, 0.22)'
                        : isPreviewed
                          ? '#D3EFFA'
                          : '#FFFFFF',
                    color: '#0A2E5B',
                    cursor: isDisabled ? 'default' : 'pointer',
                    opacity: isSmaller ? 0.55 : 1,
                    textAlign: 'left',
                  }}
                  title={`${preset.label} (${preset.areaHa} ha) — ${preset.performanceLabel}`}
                >
                  <span style={{ fontSize: '10.5px', fontWeight: 800, whiteSpace: 'nowrap' }}>
                    {preset.shortLabel}
                  </span>
                  <span className="font-mono" style={{ fontSize: '10px', fontWeight: 700, whiteSpace: 'nowrap' }}>
                    {preset.size}m • {preset.areaHa} ha
                  </span>
                  <span style={{ fontSize: '8.5px', opacity: 0.78, lineHeight: 1.2 }}>
                    {preset.performanceLabel}
                  </span>
                </button>
              );
            })}
          </div>
        </div>
      )}
    </motion.div>
  );
});
TerraformSubToolbar.displayName = 'TerraformSubToolbar';
