import React, { useState } from 'react';
import { Route, Building2, Footprints, X } from 'lucide-react';
import { useUIStore } from '../state/useUIStore';
import { proceduralAudio } from '../../audio/ProceduralAudio';

export const QUICK_ONBOARDING_STORAGE_KEY = 'arscity_quick_onboarding_dismissed_v74';

export const ONBOARDING_STEPS: ReadonlyArray<{
  step: number;
  title: string;
  hint: string;
  hotkey: string;
}> = [
  {
    step: 1,
    title: 'Tarik Jaringan Jalan',
    hint: 'Pilih alat Jalan lalu klik-tarik untuk membentuk koridor utama.',
    hotkey: '2',
  },
  {
    step: 2,
    title: 'Zonasi atau Bangun Gedung',
    hint: 'Gunakan Zona untuk subdivisi blok otomatis atau Bangun untuk katalog 101 gedung.',
    hotkey: '3 / 4',
  },
  {
    step: 3,
    title: 'Jelajah Skala 1:1 & Lensa Data',
    hint: 'Klik objek untuk aksi cepat atau masuk Pejalan Kaki / Drone Sinematik.',
    hotkey: 'Ctrl+K',
  },
];

export function isQuickOnboardingDismissed(): boolean {
  try {
    if (typeof localStorage === 'undefined') return false;
    return localStorage.getItem(QUICK_ONBOARDING_STORAGE_KEY) === '1';
  } catch {
    return false;
  }
}

export function dismissQuickOnboardingPermanently(): void {
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(QUICK_ONBOARDING_STORAGE_KEY, '1');
    }
  } catch {
    // Ignore storage quota / private mode errors
  }
}

export const QuickOnboardingToast: React.FC = () => {
  const stats = useUIStore((s) => s.stats);
  const isPhotoMode = useUIStore((s) => s.isPhotoMode);
  const isCanvasDragging = useUIStore((s) => s.isCanvasDragging);
  const activeTool = useUIStore((s) => s.activeTool);
  const [dismissed, setDismissed] = useState<boolean>(() => isQuickOnboardingDismissed());

  const isCityEmpty = (stats.buildingCount || 0) === 0 && (stats.roadLengthKm || 0) < 0.01;

  if (dismissed || !isCityEmpty || isPhotoMode || isCanvasDragging || activeTool === 'analyze') {
    return null;
  }

  const handleDismiss = () => {
    proceduralAudio.playTaptic('light');
    dismissQuickOnboardingPermanently();
    setDismissed(true);
  };

  const icons = [Route, Building2, Footprints];

  return (
    <aside
      role="region"
      aria-label="Panduan Singkat Kota Baru"
      data-quick-onboarding="true"
      className="arscity-hud-panel interactive"
      style={{
        position: 'fixed',
        left: '84px',
        bottom: '20px',
        width: '272px',
        maxWidth: 'calc(100vw - 120px)',
        borderRadius: '16px',
        padding: '12px 14px',
        zIndex: 18,
        pointerEvents: 'auto',
        color: '#D3EFFA',
        fontFamily: '"Plus Jakarta Sans", sans-serif',
      }}
    >
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '8px' }}>
        <span style={{ fontSize: '11px', fontWeight: 800, color: '#FC8296', letterSpacing: '0.03em', textTransform: 'uppercase' }}>
          Mulai Cepat — 3 Langkah
        </span>
        <button
          type="button"
          aria-label="Tutup panduan awal permanen"
          onClick={handleDismiss}
          style={{
            width: '20px',
            height: '20px',
            borderRadius: '50%',
            border: 'none',
            background: 'rgba(211, 239, 250, 0.14)',
            color: '#D3EFFA',
            display: 'inline-flex',
            alignItems: 'center',
            justifyContent: 'center',
            cursor: 'pointer',
            padding: 0,
          }}
        >
          <X size={12} />
        </button>
      </div>

      <div style={{ display: 'flex', flexDirection: 'column', gap: '7px' }}>
        {ONBOARDING_STEPS.map((item, idx) => {
          const Icon = icons[idx] || Route;
          return (
            <div key={item.step} style={{ display: 'flex', alignItems: 'flex-start', gap: '8px' }}>
              <div
                style={{
                  width: '22px',
                  height: '22px',
                  borderRadius: '8px',
                  background: 'rgba(211, 239, 250, 0.10)',
                  border: '1px solid rgba(211, 239, 250, 0.18)',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  color: '#FC8296',
                  flexShrink: 0,
                  marginTop: '1px',
                }}
              >
                <Icon size={12} />
              </div>
              <div style={{ flex: 1, minWidth: 0 }}>
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '6px' }}>
                  <span style={{ fontSize: '11.5px', fontWeight: 700, color: '#D3EFFA' }}>
                    {item.step}. {item.title}
                  </span>
                  <span className="arscity-hud-kbd" style={{ fontSize: '9px', padding: '1px 4px' }}>
                    {item.hotkey}
                  </span>
                </div>
                <div style={{ fontSize: '10px', color: 'rgba(211, 239, 250, 0.74)', lineHeight: 1.35, marginTop: '1px' }}>
                  {item.hint}
                </div>
              </div>
            </div>
          );
        })}
      </div>

      <button
        type="button"
        onClick={handleDismiss}
        style={{
          marginTop: '10px',
          width: '100%',
          padding: '5px 10px',
          borderRadius: '9999px',
          border: '1px solid rgba(211, 239, 250, 0.18)',
          background: 'rgba(211, 239, 250, 0.10)',
          color: '#D3EFFA',
          fontSize: '10.5px',
          fontWeight: 700,
          cursor: 'pointer',
        }}
      >
        Mengerti, Jangan Tampilkan Lagi
      </button>
    </aside>
  );
};
