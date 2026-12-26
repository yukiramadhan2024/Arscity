import React from 'react';
import {
  User,
  Eye,
  X,
  Thermometer,
  Droplets,
  Volume2,
  Sun,
  Bus,
  Sparkles,
  ArrowRight,
  MessageCircle,
} from 'lucide-react';
import { useUIStore } from '../state/useUIStore';
import { proceduralAudio } from '../../audio/ProceduralAudio';
import type { CitizenThoughtSnapshot } from '../../simulation/CitizenTripManager';

const FONT_SANS = "var(--font-sans, 'Plus Jakarta Sans', sans-serif)";
const FONT_MONO = "var(--font-mono, 'JetBrains Mono', monospace)";

/**
 * CitizenThoughtCard — Arscity v9.0 Gate 3 ("Jalani Hari Warga")
 *
 * Dark Navy Archviz Glass HUD card displayed during 1:1 Citizen Follow mode.
 * Surfaces real measured environmental perceptions around the followed citizen:
 * sidewalk shade/temp, flood puddle wetness, indoor Lux/darkness, street dBA noise,
 * BRT/KRL Halte proximity, and active Chrono-Urbanism vibe, with [V] 1P/3P & 1x [Esc] exit.
 */
export const CitizenThoughtCard: React.FC = () => {
  const engine = useUIStore((s) => s.engine);
  const cameraMode = useUIStore((s) => s.cameraMode);
  const isPhotoMode = useUIStore((s) => s.isPhotoMode);
  const citizenFollowTrip = useUIStore((s) => s.citizenFollowTrip);
  const citizenFollowPerspective = useUIStore((s) => s.citizenFollowPerspective);

  const [snapshot, setSnapshot] = React.useState<CitizenThoughtSnapshot | null>(null);

  React.useEffect(() => {
    if (!engine || !citizenFollowTrip) {
      setSnapshot(null);
      return;
    }

    const sync = () => {
      const snap = engine.citizenTripManager?.evaluateCitizenThoughts(citizenFollowTrip.tripKey, {
        floodSimulationSystem: engine.floodSimulationSystem,
        roadManager: engine.roadManager,
        landscapeManager: engine.landscapeManager,
        buildingManager: engine.buildingManager,
        transitSystem: engine.transitWalkabilitySystem,
        chronoUrbanismSystem: engine.chronoUrbanismSystem,
        volumetricSunbeamSystem: engine.volumetricSunbeamSystem,
        hour: engine.lightingSystem?.currentHour ?? 12.0,
        wetness: engine.weatherSystem?.wetnessFactor ?? 0,
      });
      if (snap) setSnapshot(snap);
    };

    sync();
    const id = window.setInterval(sync, 220);
    return () => window.clearInterval(id);
  }, [engine, citizenFollowTrip]);

  if (!citizenFollowTrip || isPhotoMode || cameraMode !== 'first_person') {
    return null;
  }

  const handleTogglePerspective = () => {
    proceduralAudio.playTaptic('selection');
    engine?.toggleCitizenFollowPerspective();
  };

  const handleExit = () => {
    proceduralAudio.playTaptic('light');
    engine?.exitCitizenFollowMode();
  };

  return (
    <div
      role="region"
      aria-label="Kartu Pikiran Warga"
      data-testid="citizen-thought-card"
      className="arscity-hud-panel interactive"
      style={{
        position: 'fixed',
        top: '20px',
        right: '20px',
        width: '332px',
        zIndex: 72,
        borderRadius: '18px',
        padding: '14px 16px',
        pointerEvents: 'auto',
        fontFamily: FONT_SANS,
        color: '#D3EFFA',
        display: 'flex',
        flexDirection: 'column',
        gap: '10px',
      }}
    >
      {/* Header: Citizen Identity + Routine Stage */}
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
            <User size={16} strokeWidth={2.4} />
          </div>
          <div style={{ minWidth: 0 }}>
            <div style={{ fontSize: '10px', fontWeight: 700, letterSpacing: '0.06em', textTransform: 'uppercase', color: '#FC8296' }}>
              Kartu Pikiran Warga
            </div>
            <div
              style={{
                fontSize: '13.5px',
                fontWeight: 800,
                color: '#FFFFFF',
                whiteSpace: 'nowrap',
                overflow: 'hidden',
                textOverflow: 'ellipsis',
              }}
            >
              {citizenFollowTrip.citizenName}
            </div>
          </div>
        </div>

        <button
          type="button"
          data-testid="citizen-follow-exit-btn"
          onClick={handleExit}
          title="Keluar Jalani Hari Warga (Esc)"
          style={{
            display: 'inline-flex',
            alignItems: 'center',
            gap: '4px',
            padding: '5px 9px',
            borderRadius: '9999px',
            border: '1px solid rgba(211, 239, 250, 0.22)',
            background: 'rgba(211, 239, 250, 0.12)',
            color: '#D3EFFA',
            fontSize: '10.5px',
            fontWeight: 700,
            cursor: 'pointer',
            flexShrink: 0,
          }}
        >
          <X size={12} />
          <span>Esc</span>
        </button>
      </div>

      {/* Daily Route Progress Bar */}
      <div
        className="arscity-hud-card"
        style={{
          padding: '8px 10px',
          borderRadius: '12px',
          display: 'flex',
          flexDirection: 'column',
          gap: '4px',
        }}
      >
        <div style={{ fontSize: '10.5px', fontWeight: 700, color: '#D3EFFA', display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
          <span>{snapshot?.routineStageLabel || citizenFollowTrip.purpose}</span>
          <span className="font-mono tabular-nums" style={{ fontSize: '10px', color: '#FC8296' }}>
            {citizenFollowTrip.mode}
          </span>
        </div>
        <div style={{ display: 'flex', alignItems: 'center', gap: '5px', fontSize: '10.5px', color: 'rgba(211, 239, 250, 0.78)' }}>
          <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', maxWidth: '122px' }}>
            {citizenFollowTrip.originLabel}
          </span>
          <ArrowRight size={11} color="#FC8296" style={{ flexShrink: 0 }} />
          <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', maxWidth: '122px', fontWeight: 700, color: '#FFFFFF' }}>
            {citizenFollowTrip.destinationLabel}
          </span>
        </div>
      </div>

      {/* Measured Micro-Sensors around this Citizen */}
      {snapshot && (
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: '5px' }}>
          <div
            style={{
              background: 'rgba(211, 239, 250, 0.08)',
              borderRadius: '10px',
              padding: '6px 6px',
              display: 'flex',
              flexDirection: 'column',
              gap: '2px',
            }}
          >
            <span style={{ fontSize: '9px', color: 'rgba(211, 239, 250, 0.70)', display: 'flex', alignItems: 'center', gap: '3px' }}>
              <Thermometer size={9} color="#FC8296" /> Suhu
            </span>
            <span style={{ fontFamily: FONT_MONO, fontSize: '11px', fontWeight: 700, color: '#FFFFFF' }}>
              {snapshot.tempC.toFixed(1)}°C
            </span>
          </div>

          <div
            style={{
              background: 'rgba(211, 239, 250, 0.08)',
              borderRadius: '10px',
              padding: '6px 6px',
              display: 'flex',
              flexDirection: 'column',
              gap: '2px',
            }}
          >
            <span style={{ fontSize: '9px', color: 'rgba(211, 239, 250, 0.70)', display: 'flex', alignItems: 'center', gap: '3px' }}>
              <Droplets size={9} color="#38BDF8" /> Banjir
            </span>
            <span style={{ fontFamily: FONT_MONO, fontSize: '11px', fontWeight: 700, color: snapshot.floodDepthCm >= 4 ? '#FC8296' : '#FFFFFF' }}>
              {snapshot.floodDepthCm} cm
            </span>
          </div>

          <div
            style={{
              background: 'rgba(211, 239, 250, 0.08)',
              borderRadius: '10px',
              padding: '6px 6px',
              display: 'flex',
              flexDirection: 'column',
              gap: '2px',
            }}
          >
            <span style={{ fontSize: '9px', color: 'rgba(211, 239, 250, 0.70)', display: 'flex', alignItems: 'center', gap: '3px' }}>
              <Volume2 size={9} color="#D3EFFA" /> Suara
            </span>
            <span style={{ fontFamily: FONT_MONO, fontSize: '11px', fontWeight: 700, color: snapshot.noiseDba >= 66 ? '#FC8296' : '#FFFFFF' }}>
              {snapshot.noiseDba.toFixed(0)} dBA
            </span>
          </div>

          <div
            style={{
              background: 'rgba(211, 239, 250, 0.08)',
              borderRadius: '10px',
              padding: '6px 6px',
              display: 'flex',
              flexDirection: 'column',
              gap: '2px',
            }}
          >
            <span style={{ fontSize: '9px', color: 'rgba(211, 239, 250, 0.70)', display: 'flex', alignItems: 'center', gap: '3px' }}>
              <Bus size={9} color="#10B981" /> Halte
            </span>
            <span style={{ fontFamily: FONT_MONO, fontSize: '11px', fontWeight: 700, color: '#FFFFFF' }}>
              {snapshot.nearestHalteM < 900 ? `${snapshot.nearestHalteM}m` : '-'}
            </span>
          </div>
        </div>
      )}

      {/* Live Citizen Thoughts grounded in real spatial measurements */}
      {snapshot && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '5px', fontSize: '10px', fontWeight: 700, color: 'rgba(211, 239, 250, 0.76)' }}>
            <MessageCircle size={11} color="#FC8296" />
            <span>Perasaan Warga di Lokasi Ini</span>
          </div>
          {snapshot.thoughts.map((t, idx) => (
            <div
              key={idx}
              style={{
                padding: '6px 9px',
                borderRadius: '10px',
                background:
                  t.tone === 'warn'
                    ? 'rgba(252, 130, 150, 0.14)'
                    : t.tone === 'positive'
                      ? 'rgba(16, 185, 129, 0.13)'
                      : 'rgba(211, 239, 250, 0.08)',
                border:
                  t.tone === 'warn'
                    ? '1px solid rgba(252, 130, 150, 0.34)'
                    : t.tone === 'positive'
                      ? '1px solid rgba(16, 185, 129, 0.28)'
                      : '1px solid rgba(211, 239, 250, 0.12)',
                fontSize: '11px',
                lineHeight: 1.4,
                color: '#E6F5FC',
                display: 'flex',
                alignItems: 'flex-start',
                gap: '6px',
              }}
            >
              <span style={{ marginTop: '2px', flexShrink: 0, color: t.tone === 'warn' ? '#FC8296' : t.tone === 'positive' ? '#10B981' : '#D3EFFA' }}>
                {t.category === 'sun' ? <Sun size={11} /> : t.category === 'chrono' ? <Sparkles size={11} /> : <MessageCircle size={11} />}
              </span>
              <span>{t.text}</span>
            </div>
          ))}
        </div>
      )}

      {/* Perspective Toggle [V] Footer */}
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '8px', paddingTop: '2px' }}>
        <button
          type="button"
          data-testid="citizen-follow-perspective-btn"
          onClick={handleTogglePerspective}
          style={{
            flex: 1,
            display: 'inline-flex',
            alignItems: 'center',
            justifyContent: 'center',
            gap: '6px',
            padding: '7px 10px',
            borderRadius: '11px',
            border: '1px solid rgba(7, 26, 56, 0.28)',
            background: '#FC8296',
            color: '#072D59',
            fontSize: '11px',
            fontWeight: 800,
            cursor: 'pointer',
          }}
        >
          <Eye size={13} strokeWidth={2.3} />
          <span>
            {citizenFollowPerspective === 'first_person'
              ? 'Sudut Pandang: 1st-Person [V]'
              : 'Sudut Pandang: 3rd-Person [V]'}
          </span>
        </button>
      </div>
    </div>
  );
};
