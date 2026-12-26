import React from 'react';
import { Hammer, FastForward, CheckCircle2 } from 'lucide-react';
import { useUIStore } from '../state/useUIStore';
import { constructionAnimator } from '../../core/ConstructionAnimator';
import { proceduralAudio } from '../../audio/ProceduralAudio';

const FONT_SANS = "var(--font-sans, 'Plus Jakarta Sans', sans-serif)";
const FONT_MONO = "var(--font-mono, 'JetBrains Mono', monospace)";

/**
 * ConstructionControlPill — Arscity v9.0 Gate 4
 *
 * Compact Dark Navy Archviz Glass Sandbox HUD control capsule displayed whenever
 * one or more realistic (~18s) multi-stage building constructions are active.
 * Offers live 1x / 5x construction speed toggle and "Selesaikan Instan" button.
 */
export const ConstructionControlPill: React.FC = () => {
  const isPhotoMode = useUIStore((s) => s.isPhotoMode);
  const constructionSpeed = useUIStore((s) => s.constructionSpeed);
  const setConstructionSpeed = useUIStore((s) => s.setConstructionSpeed);
  const completeAllConstructions = useUIStore((s) => s.completeAllConstructions);

  const [activeInfo, setActiveInfo] = React.useState<{ count: number; avgProgressPct: number }>({
    count: 0,
    avgProgressPct: 0,
  });

  React.useEffect(() => {
    const sync = () => {
      const stats = constructionAnimator.getActiveBuildingConstructionSummary();
      setActiveInfo((prev) =>
        prev.count === stats.count && prev.avgProgressPct === stats.avgProgressPct ? prev : stats
      );
    };
    sync();
    const id = window.setInterval(sync, 140);
    return () => window.clearInterval(id);
  }, []);

  if (isPhotoMode || activeInfo.count === 0) {
    return null;
  }

  return (
    <div
      role="status"
      aria-label="Kontrol Konstruksi Aktif"
      data-testid="construction-control-pill"
      className="arscity-hud-panel interactive"
      style={{
        position: 'fixed',
        bottom: '92px',
        left: '50%',
        transform: 'translateX(-50%)',
        zIndex: 48,
        display: 'flex',
        alignItems: 'center',
        gap: '10px',
        padding: '7px 12px',
        borderRadius: '9999px',
        pointerEvents: 'auto',
        fontFamily: FONT_SANS,
        color: '#D3EFFA',
      }}
    >
      <div style={{ display: 'inline-flex', alignItems: 'center', gap: '6px' }}>
        <Hammer size={13} color="#FC8296" />
        <span style={{ fontSize: '11.5px', fontWeight: 700, whiteSpace: 'nowrap' }}>
          Konstruksi ({activeInfo.count})
        </span>
        <span
          style={{
            fontFamily: FONT_MONO,
            fontSize: '11px',
            fontWeight: 700,
            color: '#FC8296',
            minWidth: '32px',
          }}
        >
          {activeInfo.avgProgressPct}%
        </span>
      </div>

      {/* 1x / 5x Speed Segmented Control */}
      <div
        style={{
          display: 'inline-flex',
          alignItems: 'center',
          gap: '3px',
          padding: '2px',
          borderRadius: '9999px',
          background: 'rgba(211, 239, 250, 0.10)',
        }}
      >
        {([1, 5] as const).map((spd) => {
          const isSel = constructionSpeed === spd;
          return (
            <button
              key={spd}
              type="button"
              data-testid={`construction-speed-${spd}x`}
              onClick={() => {
                proceduralAudio.playTaptic('selection');
                setConstructionSpeed(spd);
              }}
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: '3px',
                padding: '4px 9px',
                borderRadius: '9999px',
                border: 'none',
                background: isSel ? '#D3EFFA' : 'transparent',
                color: isSel ? '#072D59' : '#D3EFFA',
                fontFamily: FONT_MONO,
                fontSize: '11px',
                fontWeight: 800,
                cursor: 'pointer',
              }}
            >
              {spd === 5 && <FastForward size={11} />}
              <span>{spd}x</span>
            </button>
          );
        })}
      </div>

      {/* Selesaikan Instan Button */}
      <button
        type="button"
        data-testid="construction-finish-instant-btn"
        onClick={() => {
          proceduralAudio.playTaptic('medium');
          proceduralAudio.playPlacementChord();
          completeAllConstructions();
        }}
        style={{
          display: 'inline-flex',
          alignItems: 'center',
          gap: '5px',
          padding: '5px 11px',
          borderRadius: '9999px',
          border: '1px solid rgba(7, 26, 56, 0.25)',
          background: '#FC8296',
          color: '#072D59',
          fontSize: '11px',
          fontWeight: 800,
          cursor: 'pointer',
          whiteSpace: 'nowrap',
        }}
      >
        <CheckCircle2 size={12} strokeWidth={2.4} />
        <span>Selesaikan Instan</span>
      </button>
    </div>
  );
};
