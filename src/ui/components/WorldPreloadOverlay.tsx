import React from 'react';
import { useUIStore } from '../state/useUIStore';
import { ArscityLogo } from './ArscityLogo';

/**
 * WorldPreloadOverlay — Minimalist Cinematic Loading Curtain (Arscity v13.0)
 *
 * Calm Dark Navy Archviz curtain displaying only:
 * - Arscity brand logo
 * - Active city name being loaded
 * - Single ultra-fine 2px progress hairline (zero neon glow)
 * - 1 concise status line + JetBrains Mono tabular-nums percentage
 */
export const WorldPreloadOverlay: React.FC = () => {
  const isPreloadingWorld = useUIStore((s) => s.isPreloadingWorld);
  const preloadProgress = useUIStore((s) => s.preloadProgress);
  const preloadStageLabel = useUIStore((s) => s.preloadStageLabel);
  const preloadDetail = useUIStore((s) => s.preloadDetail);
  const preloadCityName = useUIStore((s) => s.preloadCityName);
  const activeMapName = useUIStore((s) => s.activeMapName);

  if (!isPreloadingWorld) return null;

  const pct = Math.max(0, Math.min(100, Math.round(preloadProgress)));
  const cityLabel = (preloadCityName || activeMapName || 'Koridor Simpang Layang Nusantara').trim();
  const statusLine = (preloadDetail || preloadStageLabel || 'Menyiapkan kota 3D...').trim();

  return (
    <div
      role="status"
      aria-live="polite"
      aria-label={`Memuat ${cityLabel}`}
      data-testid="world-preload-overlay"
      style={{
        position: 'fixed',
        inset: 0,
        zIndex: 99990,
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        padding: '32px',
        background:
          'radial-gradient(ellipse at 50% 42%, rgba(10, 46, 91, 0.94) 0%, rgba(7, 22, 46, 0.98) 68%, rgba(4, 13, 28, 0.99) 100%)',
        backdropFilter: 'blur(22px)',
        WebkitBackdropFilter: 'blur(22px)',
        fontFamily: "'Plus Jakarta Sans', -apple-system, BlinkMacSystemFont, sans-serif",
        color: '#DBF2FC',
        userSelect: 'none',
      }}
    >
      <div
        style={{
          width: '100%',
          maxWidth: '420px',
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'center',
          textAlign: 'center',
          gap: '22px',
        }}
      >
        {/* Quiet Architectural Brand Mark */}
        <ArscityLogo size={40} showText={true} variant="dark" textColor="#DBF2FC" />

        {/* Active City Name */}
        <div
          data-testid="preload-city-name"
          style={{
            fontSize: '20px',
            fontWeight: 700,
            letterSpacing: '-0.02em',
            color: '#EFF8FD',
            lineHeight: 1.25,
            maxWidth: '100%',
            overflow: 'hidden',
            textOverflow: 'ellipsis',
            whiteSpace: 'nowrap',
          }}
        >
          {cityLabel}
        </div>

        {/* Ultra-Fine 2px Progress Hairline + Concise Status & Mono Percentage */}
        <div style={{ width: '100%', display: 'flex', flexDirection: 'column', gap: '10px' }}>
          <div
            data-testid="preload-progress-hairline"
            style={{
              width: '100%',
              height: '2px',
              borderRadius: '999px',
              background: 'rgba(211, 239, 250, 0.14)',
              overflow: 'hidden',
            }}
          >
            <div
              style={{
                width: `${pct}%`,
                height: '100%',
                borderRadius: '999px',
                background: '#FD6E8E',
                transition: 'width 200ms cubic-bezier(0.22, 1, 0.36, 1)',
              }}
            />
          </div>

          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: '14px',
            }}
          >
            <span
              data-testid="preload-status-line"
              style={{
                fontSize: '12px',
                fontWeight: 500,
                color: 'rgba(211, 239, 250, 0.68)',
                overflow: 'hidden',
                textOverflow: 'ellipsis',
                whiteSpace: 'nowrap',
                textAlign: 'left',
              }}
            >
              {statusLine}
            </span>

            <span
              data-testid="preload-percent"
              style={{
                fontFamily: "'JetBrains Mono', monospace",
                fontVariantNumeric: 'tabular-nums',
                fontSize: '12px',
                fontWeight: 600,
                color: '#FC8296',
                letterSpacing: '0.02em',
                flexShrink: 0,
              }}
            >
              {pct}%
            </span>
          </div>
        </div>
      </div>
    </div>
  );
};
