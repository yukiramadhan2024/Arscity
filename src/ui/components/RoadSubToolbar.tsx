import React, { useState, useEffect } from 'react';
import { useUIStore } from '../state/useUIStore';
import { RoadType, ROAD_PROFILES } from '../../roads/RoadTypes';
import { Spline, Minus, Check } from 'lucide-react';

export const RoadSubToolbar: React.FC = () => {
  const { activeTool, engine } = useUIStore();
  const [selectedType, setSelectedType] = useState<RoadType>('collector');
  const [drawMode, setDrawMode] = useState<'straight' | 'bezier'>('straight');
  const [roadLength, setRoadLength] = useState<number>(0);
  const [isValid, setIsValid] = useState<boolean>(false);

  useEffect(() => {
    if (!engine) return;

    engine.roadTool.onLengthUpdate = (len, valid) => {
      setRoadLength(len);
      setIsValid(valid);
    };
  }, [engine]);

  if (activeTool !== 'road') return null;

  const handleTypeChange = (type: RoadType) => {
    setSelectedType(type);
    engine?.roadTool.setRoadType(type);
  };

  const handleModeChange = (mode: 'straight' | 'bezier') => {
    setDrawMode(mode);
    engine?.roadTool.setDrawMode(mode);
  };

  return (
    <div className="sub-dock-wrapper" style={{ pointerEvents: 'none' }}>
      <div
        className="glass-surface sub-dock-container interactive arscity-glass-bar"
        style={{
          borderRadius: '24px',
        }}
      >
        {/* Draw Mode Segmented Control */}
        <div style={{ display: 'flex', alignItems: 'center', background: 'var(--fill-control)', borderRadius: '9999px', padding: '2px', border: '1px solid var(--border)' }}>
          <button
            onClick={() => handleModeChange('straight')}
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: '4px',
              padding: '4px 10px',
              borderRadius: '9999px',
              border: drawMode === 'straight' ? '1.5px solid #072D59' : '1.5px solid transparent',
              background: drawMode === 'straight' ? '#FD6E8E' : 'transparent',
              color: drawMode === 'straight' ? '#072D59' : 'var(--label)',
              boxShadow: drawMode === 'straight' ? '2px 2px 0px var(--btn-3d-shadow-color, #072D59)' : 'none',
              fontSize: '11px',
              fontWeight: drawMode === 'straight' ? 700 : 600,
              cursor: 'pointer'
            }}
            title="Mode Garis Lurus"
            aria-label="Mode Garis Lurus"
          >
            <Minus size={13} strokeWidth={1.75} />
            <span>Lurus</span>
          </button>
          <button
            onClick={() => handleModeChange('bezier')}
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: '4px',
              padding: '4px 10px',
              borderRadius: '9999px',
              border: drawMode === 'bezier' ? '1.5px solid #072D59' : '1.5px solid transparent',
              background: drawMode === 'bezier' ? '#FD6E8E' : 'transparent',
              color: drawMode === 'bezier' ? '#072D59' : 'var(--label)',
              boxShadow: drawMode === 'bezier' ? '2px 2px 0px var(--btn-3d-shadow-color, #072D59)' : 'none',
              fontSize: '11px',
              fontWeight: drawMode === 'bezier' ? 700 : 600,
              cursor: 'pointer'
            }}
            title="Mode Kurva Lengkung (Bezier)"
            aria-label="Mode Kurva Lengkung"
          >
            <Spline size={13} strokeWidth={1.75} />
            <span>Lengkung</span>
          </button>
        </div>

        <div style={{ width: '1px', height: '20px', background: 'var(--separator)' }} />

        {/* Road Type Chips */}
        <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
          {(Object.keys(ROAD_PROFILES) as RoadType[]).map((type) => {
            const profile = ROAD_PROFILES[type];
            const isSel = selectedType === type;

            return (
              <button
                key={type}
                onClick={() => handleTypeChange(type)}
                className="ios-btn"
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: '4px',
                  padding: '4px 10px',
                  borderRadius: '9999px',
                  border: isSel ? '1.5px solid #072D59' : '1px solid var(--border)',
                  background: isSel ? '#FD6E8E' : 'var(--surface-raised)',
                  color: isSel ? '#072D59' : 'var(--label)',
                  boxShadow: isSel ? '2px 2px 0px var(--btn-3d-shadow-color, #072D59)' : 'none',
                  fontSize: '11px',
                  fontWeight: isSel ? 700 : 600,
                  cursor: 'pointer'
                }}
                title={`${profile.name} (${profile.width}m) - ${profile.description}`}
              >
                <span>{profile.name}</span>
                <span className="font-mono tabular-nums" style={{ fontSize: '10px', opacity: 0.85 }}>
                  {profile.width}m
                </span>
              </button>
            );
          })}
        </div>

        {/* Real-time length indicator if drawing */}
        {roadLength > 0 && (
          <>
            <div className="divider-v" />
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: '4px',
                fontSize: '12px',
                fontWeight: 600,
                color: isValid ? 'var(--good-ink)' : 'var(--bad-ink)',
                padding: '4px 8px',
                borderRadius: 'var(--radius-capsule)',
                background: isValid ? 'var(--good-subtle)' : 'var(--bad-surface)',
                border: isValid ? '1px solid var(--good-border)' : '1px solid var(--bad-border)'
              }}
            >
              <span className="tabular-nums">{roadLength.toFixed(1)} m</span>
              {isValid && <Check size={12} strokeWidth={2} />}
            </div>
          </>
        )}
      </div>
    </div>
  );
};
