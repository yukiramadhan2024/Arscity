import React from 'react';
import { Check, Cpu, Layers, Image as ImageIcon, Sparkles, Monitor, type LucideIcon } from 'lucide-react';
import { useUIStore } from '../state/useUIStore';
import { ArscityLogo } from './ArscityLogo';

const PRELOAD_STAGES: ReadonlyArray<{
  id: number;
  title: string;
  Icon: LucideIcon;
}> = [
  { id: 1, title: 'WASM SIMD & Material PBR', Icon: Cpu },
  { id: 2, title: 'Batching Geometri & Denah 2D', Icon: Layers },
  { id: 3, title: 'Pra-Unggah Tekstur PBR GPU', Icon: ImageIcon },
  { id: 4, title: 'Kompilasi Shader 3D & 2D', Icon: Sparkles },
  { id: 5, title: 'Pemanasan Frame & Bayangan 4K', Icon: Monitor },
];

export const WorldPreloadOverlay: React.FC = () => {
  const isPreloadingWorld = useUIStore((s) => s.isPreloadingWorld);
  const preloadProgress = useUIStore((s) => s.preloadProgress);
  const preloadStage = useUIStore((s) => s.preloadStage);
  const preloadStageLabel = useUIStore((s) => s.preloadStageLabel);
  const preloadDetail = useUIStore((s) => s.preloadDetail);

  if (!isPreloadingWorld) return null;

  const pct = Math.max(0, Math.min(100, Math.round(preloadProgress)));

  return (
    <div
      role="status"
      aria-live="polite"
      aria-label="Memuat dan menyiapkan dunia Arscity"
      data-testid="world-preload-overlay"
      style={{
        position: 'fixed',
        inset: 0,
        zIndex: 99990,
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        padding: '24px',
        background: 'linear-gradient(155deg, rgba(7, 26, 56, 0.96) 0%, rgba(10, 46, 91, 0.95) 60%, rgba(7, 26, 56, 0.98) 100%)',
        backdropFilter: 'blur(26px)',
        WebkitBackdropFilter: 'blur(26px)',
        fontFamily: '"Plus Jakarta Sans", -apple-system, BlinkMacSystemFont, sans-serif',
        color: '#DBF2FC',
      }}
    >
      <div
        className="arscity-hud-panel"
        style={{
          width: '100%',
          maxWidth: '540px',
          borderRadius: '20px',
          padding: '28px 30px',
          background: 'rgba(7, 26, 56, 0.86)',
          border: '1px solid rgba(211, 239, 250, 0.18)',
          boxShadow: '0 24px 64px rgba(3, 14, 34, 0.52)',
          display: 'flex',
          flexDirection: 'column',
          gap: '20px',
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '16px' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '12px' }}>
            <ArscityLogo size={36} iconOnly={true} variant="light" />
            <div>
              <div style={{ fontSize: '16px', fontWeight: 700, letterSpacing: '-0.01em', color: '#DBF2FC' }}>
                Arscity Studio
              </div>
              <div style={{ fontSize: '12px', color: 'rgba(211, 239, 250, 0.72)' }}>
                Pra-kompilasi Mesin 3D Kualitas Tertinggi
              </div>
            </div>
          </div>

          <div
            style={{
              fontFamily: '"JetBrains Mono", monospace',
              fontSize: '20px',
              fontWeight: 700,
              color: '#FC8296',
              letterSpacing: '-0.02em',
              minWidth: '58px',
              textAlign: 'right',
            }}
          >
            {pct}%
          </div>
        </div>

        {/* Active Stage Title & Detail */}
        <div style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '10px' }}>
            <span style={{ fontSize: '13.5px', fontWeight: 600, color: '#D3EFFA' }}>
              {preloadStageLabel}
            </span>
            <span
              style={{
                fontFamily: '"JetBrains Mono", monospace',
                fontSize: '11px',
                color: 'rgba(211, 239, 250, 0.68)',
              }}
            >
              TAHAP {Math.min(5, Math.max(1, preloadStage))}/5
            </span>
          </div>
          <div style={{ fontSize: '12px', color: 'rgba(211, 239, 250, 0.68)', minHeight: '18px' }}>
            {preloadDetail}
          </div>

          {/* Crisp Matte Progress Track (Zero Neon Glow) */}
          <div
            style={{
              marginTop: '6px',
              width: '100%',
              height: '8px',
              borderRadius: '999px',
              background: 'rgba(211, 239, 250, 0.12)',
              overflow: 'hidden',
              border: '1px solid rgba(211, 239, 250, 0.14)',
            }}
          >
            <div
              style={{
                width: `${pct}%`,
                height: '100%',
                borderRadius: '999px',
                background: 'linear-gradient(90deg, #FC8296 0%, #FD6E8E 100%)',
                transition: 'width 180ms cubic-bezier(0.22, 1, 0.36, 1)',
              }}
            />
          </div>
        </div>

        {/* 5-Stage Pipeline Checklist */}
        <div
          style={{
            display: 'flex',
            flexDirection: 'column',
            gap: '8px',
            padding: '12px 14px',
            borderRadius: '14px',
            background: 'rgba(10, 46, 91, 0.54)',
            border: '1px solid rgba(211, 239, 250, 0.12)',
          }}
        >
          {PRELOAD_STAGES.map((st) => {
            const isDone = preloadStage > st.id || pct >= 100;
            const isCurrent = !isDone && preloadStage === st.id;
            const Icon = st.Icon;
            return (
              <div
                key={st.id}
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  gap: '10px',
                  fontSize: '12px',
                  color: isDone
                    ? '#D3EFFA'
                    : isCurrent
                    ? '#FFFFFF'
                    : 'rgba(211, 239, 250, 0.44)',
                  fontWeight: isCurrent ? 600 : 500,
                }}
              >
                <div style={{ display: 'flex', alignItems: 'center', gap: '9px' }}>
                  <span
                    style={{
                      width: '20px',
                      height: '20px',
                      borderRadius: '6px',
                      display: 'inline-flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      background: isDone
                        ? 'rgba(52, 211, 153, 0.18)'
                        : isCurrent
                        ? 'rgba(252, 130, 150, 0.22)'
                        : 'rgba(211, 239, 250, 0.06)',
                      border: isDone
                        ? '1px solid rgba(52, 211, 153, 0.45)'
                        : isCurrent
                        ? '1px solid rgba(252, 130, 150, 0.55)'
                        : '1px solid rgba(211, 239, 250, 0.12)',
                      color: isDone ? '#6EE7B7' : isCurrent ? '#FC8296' : 'rgba(211, 239, 250, 0.4)',
                    }}
                  >
                    {isDone ? <Check size={12} /> : <Icon size={12} />}
                  </span>
                  <span>{st.title}</span>
                </div>
                <span
                  style={{
                    fontFamily: '"JetBrains Mono", monospace',
                    fontSize: '10.5px',
                    letterSpacing: '0.02em',
                    color: isDone
                      ? '#6EE7B7'
                      : isCurrent
                      ? '#FC8296'
                      : 'rgba(211, 239, 250, 0.34)',
                  }}
                >
                  {isDone ? 'SIAP' : isCurrent ? 'MEMPROSES' : 'MENUNGGU'}
                </span>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
};
