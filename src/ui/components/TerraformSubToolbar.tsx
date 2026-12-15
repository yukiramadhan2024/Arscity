import React, { useState } from 'react';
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
import type { GeographicAtmospherePreset } from '../../core/engine/LightingSystem';
import { SPRING_SHEET } from '../motion/appleSprings';
import { proceduralAudio } from '../../audio/ProceduralAudio';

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
      className="arscity-glass-bar"
      style={{
        width: '760px',
        maxWidth: '94vw',
        borderRadius: '20px',
        padding: '12px 14px',
        display: 'flex',
        flexDirection: 'column',
        gap: '9px',
        background: '#D3EFFA',
        border: '2px solid #0A2E5B',
        boxShadow: '3px 4px 0px #0A2E5B',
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
          borderBottom: '1px solid rgba(10, 46, 91, 0.16)',
          flexWrap: 'wrap',
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
          <div
            style={{
              width: '28px',
              height: '28px',
              borderRadius: '8px',
              background: '#0A2E5B',
              border: '1.5px solid #0A2E5B',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              color: '#D3EFFA',
            }}
          >
            <Mountain size={15} />
          </div>
          <div>
            <div style={{ fontSize: '12px', fontWeight: 800, color: '#0A2E5B', letterSpacing: '-0.01em' }}>
              Tanah dan Air — Studio Geografi, Bioma & Perluasan Peta
            </div>
            <div style={{ fontSize: '10px', color: '#0A2E5B', opacity: 0.8 }}>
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
              boxShadow: '1.5px 1.5px 0px #0A2E5B',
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

      {/* Row 1: 9 Kuas Pahat Geografi */}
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
                boxShadow: isSelected ? '2px 2px 0px #0A2E5B' : 'none',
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

      {/* Row 2: Live Geographic Presets & Brush Sliders */}
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: '8px',
          background: '#0A2E5B',
          padding: '6px 10px',
          borderRadius: '12px',
          flexWrap: 'wrap',
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: '4px', flexWrap: 'wrap' }}>
          <span style={{ fontSize: '10px', fontWeight: 800, color: '#D3EFFA', marginRight: '2px' }}>
            Bentuk Geografi:
          </span>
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
                  padding: '3px 8px',
                  borderRadius: '9999px',
                  border: '1.5px solid #D3EFFA',
                  background: isActive ? '#FC8296' : '#D3EFFA',
                  color: '#0A2E5B',
                  fontSize: '10px',
                  fontWeight: isActive ? 800 : 700,
                  cursor: 'pointer',
                  whiteSpace: 'nowrap',
                }}
              >
                {preset.label}
              </button>
            );
          })}
        </div>

        {/* Compact Brush Radius & Strength Sliders */}
        <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '5px' }}>
            <span className="font-mono" style={{ fontSize: '9.5px', color: '#D3EFFA', fontWeight: 700 }}>
              Radius {brushRadius}m
            </span>
            <input
              type="range"
              min={6}
              max={42}
              step={2}
              value={brushRadius}
              onChange={(e) => handleRadiusChange(Number(e.target.value))}
              style={{ width: '68px', accentColor: '#FC8296', height: '4px', cursor: 'pointer' }}
            />
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: '5px' }}>
            <span className="font-mono" style={{ fontSize: '9.5px', color: '#D3EFFA', fontWeight: 700 }}>
              Kuat {brushStrength.toFixed(1)}x
            </span>
            <input
              type="range"
              min={0.4}
              max={3.0}
              step={0.2}
              value={brushStrength}
              onChange={(e) => handleStrengthChange(Number(e.target.value))}
              style={{ width: '58px', accentColor: '#FC8296', height: '4px', cursor: 'pointer' }}
            />
          </div>
        </div>
      </div>

      {/* Row 3: Live Atmosphere Presets & Live Map Expansion */}
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: '8px',
          flexWrap: 'wrap',
        }}
      >
        {/* 6 Live Atmosphere Buttons */}
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: '4px',
            background: '#FFFFFF',
            padding: '4px 8px',
            borderRadius: '9999px',
            border: '1.5px solid #0A2E5B',
            flexWrap: 'wrap',
          }}
        >
          <span style={{ fontSize: '10px', fontWeight: 800, color: '#0A2E5B', marginRight: '2px' }}>
            Suasana:
          </span>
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
                  gap: '3px',
                  padding: '2.5px 7px',
                  borderRadius: '9999px',
                  border: isSel ? '1.5px solid #0A2E5B' : '1px solid transparent',
                  background: isSel ? '#FC8296' : '#D3EFFA',
                  color: '#0A2E5B',
                  fontSize: '9.5px',
                  fontWeight: isSel ? 800 : 700,
                  cursor: 'pointer',
                  whiteSpace: 'nowrap',
                }}
              >
                <Icon size={11} />
                <span>{atm.label}</span>
              </button>
            );
          })}
        </div>

        {/* Live Map Expansion Buttons: 400m -> 600m -> 800m -> 1000m -> 1200m */}
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: '4px',
            background: '#0A2E5B',
            padding: '4px 9px',
            borderRadius: '9999px',
            border: '1.5px solid #0A2E5B',
          }}
        >
          <Maximize2 size={11} style={{ color: '#D3EFFA' }} />
          <span className="font-mono" style={{ fontSize: '9.5px', fontWeight: 800, color: '#D3EFFA' }}>
            Ukuran Peta: [{currentMapSize}m]
          </span>
          {MAP_EXPANSION_SIZES.filter((sz) => sz > 400).map((sz) => {
            const isCurrentOrSmaller = sz <= currentMapSize;
            return (
              <button
                key={sz}
                disabled={isCurrentOrSmaller}
                onClick={() => {
                  proceduralAudio.playTaptic('medium');
                  expandMapBounds(sz);
                }}
                className="font-mono"
                style={{
                  padding: '2px 6px',
                  borderRadius: '9999px',
                  border: '1px solid #D3EFFA',
                  background: sz === currentMapSize ? '#FC8296' : isCurrentOrSmaller ? 'rgba(211, 239, 250, 0.25)' : '#D3EFFA',
                  color: isCurrentOrSmaller && sz !== currentMapSize ? '#D3EFFA' : '#0A2E5B',
                  fontSize: '9.5px',
                  fontWeight: 800,
                  cursor: isCurrentOrSmaller ? 'default' : 'pointer',
                  opacity: isCurrentOrSmaller && sz !== currentMapSize ? 0.55 : 1,
                  whiteSpace: 'nowrap',
                }}
                title={`Perluas Peta ke ${sz}m x ${sz}m`}
              >
                {`+ ${sz}m`}
              </button>
            );
          })}
        </div>
      </div>
    </motion.div>
  );
});
TerraformSubToolbar.displayName = 'TerraformSubToolbar';
