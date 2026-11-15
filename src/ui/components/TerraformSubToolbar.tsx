import React, { useState } from 'react';
import { motion } from 'framer-motion';
import { Waves, ArrowUp, ArrowDown, Minus, X, Eye, EyeOff } from 'lucide-react';
import { useUIStore } from '../state/useUIStore';
import { TerraformBrushMode } from '../../tools/TerraformTool';
import { SPRING_SHEET } from '../motion/appleSprings';
import { proceduralAudio } from '../../audio/ProceduralAudio';

export const TerraformSubToolbar = React.forwardRef<HTMLDivElement>((_props, ref) => {
  const engine = useUIStore((s) => s.engine);
  const activeTool = useUIStore((s) => s.activeTool);
  const setActiveTool = useUIStore((s) => s.setActiveTool);
  const activeTerrainMode = useUIStore((s) => s.activeTerrainMode);
  const setActiveTerrainMode = useUIStore((s) => s.setActiveTerrainMode);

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

  const modes: Array<{
    id: TerraformBrushMode;
    label: string;
    sublabel: string;
    icon: React.ElementType;
    selectedBg: string;
  }> = [
    {
      id: 'river',
      label: 'Buat Sungai',
      sublabel: 'Gali Alur Berair',
      icon: Waves,
      selectedBg: '#E0F2FE'
    },
    {
      id: 'raise',
      label: 'Naikkan Bukit',
      sublabel: 'Bentuk Puncak',
      icon: ArrowUp,
      selectedBg: '#DCFCE7'
    },
    {
      id: 'lower',
      label: 'Turunkan Lembah',
      sublabel: 'Bentuk Cekungan',
      icon: ArrowDown,
      selectedBg: '#DBEAFE'
    },
    {
      id: 'flatten',
      label: 'Ratakan Tanah',
      sublabel: 'Elevasi Nol',
      icon: Minus,
      selectedBg: '#FEF3C7'
    }
  ];

  return (
    <motion.div
      ref={ref}
      initial={{ opacity: 0, scale: 0.94, y: 16 }}
      animate={{ opacity: 1, scale: 1, y: 0 }}
      exit={{ opacity: 0, scale: 0.94, y: 16 }}
      transition={SPRING_SHEET}
      className="arscity-glass-bar"
      style={{
        width: '490px',
        maxWidth: '92vw',
        borderRadius: '20px',
        padding: '12px 14px',
        display: 'flex',
        flexDirection: 'column',
        gap: '10px'
      }}
    >
      {/* Top Header & Close Button */}
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          paddingBottom: '6px',
          borderBottom: '1px solid var(--separator)'
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
          <div
            style={{
              width: '28px',
              height: '28px',
              borderRadius: '8px',
              background: 'var(--info-subtle)',
              border: '1px solid var(--border)',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              color: 'var(--info-ink)'
            }}
          >
            <Waves size={16} />
          </div>
          <div>
            <div style={{ fontSize: '12px', fontWeight: 700, color: 'var(--label)', letterSpacing: '-0.01em' }}>
              Terraform & Pembuatan Sungai
            </div>
            <div style={{ fontSize: '10px', color: 'var(--label-secondary)' }}>
              Tarik kuas di atas tanah untuk menggali sungai atau mengubah kontur
            </div>
          </div>
        </div>

        <button
          onClick={() => {
            proceduralAudio.playTaptic('light');
            setActiveTool('select');
          }}
          style={{
            width: '24px',
            height: '24px',
            borderRadius: '50%',
            background: 'var(--fill-control)',
            border: 'none',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            color: 'var(--label-secondary)',
            cursor: 'pointer'
          }}
          title="Tutup Panel Terraform"
        >
          <X size={13} />
        </button>
      </div>

      {/* 4 Tool Modes Grid */}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: '6px' }}>
        {modes.map((m) => {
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
                gap: '3px',
                padding: '8px 4px',
                borderRadius: '12px',
                border: isSelected ? '1.5px solid #072D59' : '1px solid var(--border)',
                background: isSelected ? m.selectedBg : 'var(--surface-raised)',
                boxShadow: isSelected ? '2px 2px 0px var(--btn-3d-shadow-color, #072D59)' : 'none',
                cursor: 'pointer',
                textAlign: 'center',
                transition: 'all 0.15s ease'
              }}
            >
              <Icon size={16} style={{ color: isSelected ? '#072D59' : 'var(--label-secondary)' }} />
              <span
                style={{
                  fontSize: '11px',
                  fontWeight: isSelected ? 800 : 600,
                  color: isSelected ? '#072D59' : 'var(--label)',
                  whiteSpace: 'nowrap'
                }}
              >
                {m.label}
              </span>
              <span style={{ fontSize: '9px', color: isSelected ? '#133F6E' : 'var(--label-secondary)' }}>
                {m.sublabel}
              </span>
            </button>
          );
        })}
      </div>

      {/* Sliders for Radius and Strength */}
      <div
        style={{
          display: 'grid',
          gridTemplateColumns: 'repeat(2, 1fr)',
          gap: '10px',
          background: 'var(--surface-raised)',
          padding: '8px 10px',
          borderRadius: '12px',
          border: '1px solid var(--border)'
        }}
      >
        <div style={{ display: 'flex', flexDirection: 'column', gap: '4px' }}>
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              fontSize: '10px',
              color: 'var(--label-secondary)',
              fontFamily: 'monospace'
            }}
          >
            <span>Radius Kuas</span>
            <span style={{ color: 'var(--info-ink)', fontWeight: 700 }}>{brushRadius}m</span>
          </div>
          <input
            type="range"
            min={6}
            max={36}
            step={2}
            value={brushRadius}
            onChange={(e) => handleRadiusChange(Number(e.target.value))}
            style={{ width: '100%', accentColor: 'var(--accent)', height: '4px', cursor: 'pointer' }}
          />
        </div>

        <div style={{ display: 'flex', flexDirection: 'column', gap: '4px' }}>
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              fontSize: '10px',
              color: 'var(--label-secondary)',
              fontFamily: 'monospace'
            }}
          >
            <span>Kecepatan Pahat</span>
            <span style={{ color: 'var(--info-ink)', fontWeight: 700 }}>{brushStrength.toFixed(1)}x</span>
          </div>
          <input
            type="range"
            min={0.4}
            max={3.0}
            step={0.2}
            value={brushStrength}
            onChange={(e) => handleStrengthChange(Number(e.target.value))}
            style={{ width: '100%', accentColor: 'var(--accent)', height: '4px', cursor: 'pointer' }}
          />
        </div>
      </div>

      {/* Topographic Contour Lines Toggle */}
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          paddingTop: '6px',
          borderTop: '1px solid var(--separator)',
          fontSize: '11px'
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: '6px', color: 'var(--label)' }}>
          <span
            style={{
              width: '8px',
              height: '8px',
              borderRadius: '50%',
              backgroundColor: contourActive ? 'var(--good)' : 'var(--label-muted)',
              boxShadow: 'none'
            }}
          />
          <span style={{ fontWeight: 600 }}>Garis Kontur Topografi</span>
        </div>
        <button
          onClick={handleToggleContour}
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: '6px',
            padding: '3px 10px',
            borderRadius: '9999px',
            fontSize: '11px',
            fontWeight: 700,
            border: contourActive ? '1px solid var(--good-border)' : '1px solid var(--border)',
            background: contourActive ? 'var(--good-subtle)' : 'var(--fill-control)',
            color: contourActive ? 'var(--good-ink)' : 'var(--label-secondary)',
            cursor: 'pointer',
            transition: 'all 0.15s ease'
          }}
        >
          {contourActive ? <Eye size={12} /> : <EyeOff size={12} />}
          <span>{contourActive ? 'Aktif' : 'Nonaktif'}</span>
        </button>
      </div>
    </motion.div>
  );
});
TerraformSubToolbar.displayName = 'TerraformSubToolbar';
