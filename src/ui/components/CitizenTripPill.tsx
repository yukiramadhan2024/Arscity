import React from 'react';
import {
  Car,
  Bike,
  Bus,
  TrainFront,
  Footprints,
  Navigation,
  ArrowRight,
  X,
  User,
} from 'lucide-react';
import { useUIStore } from '../state/useUIStore';
import { proceduralAudio } from '../../audio/ProceduralAudio';
import type { CitizenTransportMode } from '../../simulation/CitizenTripManager';

function renderModeIcon(mode: CitizenTransportMode) {
  switch (mode) {
    case 'Mobil':
    case 'Skuter':
      return <Car size={12} strokeWidth={2.2} />;
    case 'Sepeda':
      return <Bike size={12} strokeWidth={2.2} />;
    case 'BRT':
      return <Bus size={12} strokeWidth={2.2} />;
    case 'LRT':
      return <TrainFront size={12} strokeWidth={2.2} />;
    default:
      return <Footprints size={12} strokeWidth={2.2} />;
  }
}

/**
 * CitizenTripPill — Arscity v8.5 Gate 3
 *
 * Compact Dark Navy Archviz Glass capsule displayed in Orbit/2D when clicking any active
 * vehicle, cyclist, or pedestrian. Displays citizen name, Origin -> Destination, transport mode,
 * and a 1-click [Ikuti Perjalanan] camera-follow toggle (Esc detaches cleanly).
 */
export const CitizenTripPill: React.FC = () => {
  const engine = useUIStore((s) => s.engine);
  const cameraMode = useUIStore((s) => s.cameraMode);
  const isPhotoMode = useUIStore((s) => s.isPhotoMode);
  const isCanvasDragging = useUIStore((s) => s.isCanvasDragging);
  const selectedCitizenTrip = useUIStore((s) => s.selectedCitizenTrip);
  const isFollowingCitizen = useUIStore((s) => s.isFollowingCitizen);

  if (
    !selectedCitizenTrip ||
    isPhotoMode ||
    isCanvasDragging ||
    (cameraMode !== 'orbit' && cameraMode !== '2d')
  ) {
    return null;
  }

  const handleToggleFollow = () => {
    proceduralAudio.playTaptic('selection');
    engine?.citizenTripManager?.setFollowingTrip(!isFollowingCitizen);
  };

  const handleJalaniHarinya = () => {
    proceduralAudio.playTaptic('selection');
    if (selectedCitizenTrip) {
      engine?.enterCitizenFollowMode(selectedCitizenTrip.tripKey, 'third_person');
    }
  };

  const handleClose = () => {
    proceduralAudio.playTaptic('light');
    engine?.citizenTripManager?.clearSelection();
  };

  return (
    <div
      role="status"
      aria-label="Detail Perjalanan Warga"
      data-testid="citizen-trip-pill"
      className="arscity-hud-panel interactive"
      style={{
        position: 'fixed',
        top: '76px',
        left: '50%',
        transform: 'translateX(-50%)',
        zIndex: 44,
        display: 'flex',
        alignItems: 'center',
        gap: '10px',
        padding: '7px 12px',
        borderRadius: '9999px',
        pointerEvents: 'auto',
        fontFamily: "var(--font-sans, 'Plus Jakarta Sans', sans-serif)",
        color: '#D3EFFA',
        maxWidth: 'min(740px, calc(100vw - 40px))',
      }}
    >
      {/* Citizen Identity */}
      <div
        style={{
          display: 'inline-flex',
          alignItems: 'center',
          gap: '6px',
          padding: '3px 9px',
          borderRadius: '9999px',
          background: 'rgba(211, 239, 250, 0.10)',
          border: '1px solid rgba(211, 239, 250, 0.16)',
          whiteSpace: 'nowrap',
        }}
      >
        <User size={12} color="#FC8296" />
        <span style={{ fontSize: '11.5px', fontWeight: 800, color: '#D3EFFA' }}>
          {selectedCitizenTrip.citizenName}
        </span>
      </div>

      {/* Mode Badge */}
      <span
        style={{
          display: 'inline-flex',
          alignItems: 'center',
          gap: '4px',
          padding: '3px 8px',
          borderRadius: '9999px',
          background: '#D3EFFA',
          color: '#072D59',
          fontSize: '10.5px',
          fontWeight: 800,
          whiteSpace: 'nowrap',
        }}
      >
        {renderModeIcon(selectedCitizenTrip.mode)}
        <span>{selectedCitizenTrip.mode}</span>
      </span>

      {/* Origin -> Destination Route */}
      <div
        style={{
          display: 'inline-flex',
          alignItems: 'center',
          gap: '6px',
          fontSize: '11px',
          fontWeight: 600,
          color: '#D3EFFA',
          overflow: 'hidden',
          whiteSpace: 'nowrap',
        }}
        title={`${selectedCitizenTrip.originLabel} -> ${selectedCitizenTrip.destinationLabel} (${selectedCitizenTrip.purpose})`}
      >
        <span
          style={{
            maxWidth: '140px',
            overflow: 'hidden',
            textOverflow: 'ellipsis',
            color: 'rgba(211, 239, 250, 0.84)',
          }}
        >
          {selectedCitizenTrip.originLabel}
        </span>
        <ArrowRight size={12} color="#FC8296" style={{ flexShrink: 0 }} />
        <span
          style={{
            maxWidth: '140px',
            overflow: 'hidden',
            textOverflow: 'ellipsis',
            fontWeight: 700,
            color: '#FFFFFF',
          }}
        >
          {selectedCitizenTrip.destinationLabel}
        </span>
        <span
          className="font-mono tabular-nums"
          style={{
            fontSize: '10px',
            color: 'rgba(211, 239, 250, 0.68)',
          }}
        >
          {selectedCitizenTrip.distanceM}m
        </span>
      </div>

      {/* Jalani Harinya (1:1 Citizen Follow Mode) Primary CTA */}
      <button
        type="button"
        data-testid="jalani-harinya-btn"
        onClick={handleJalaniHarinya}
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
        title="Masuk ke sudut pandang 1:1 (3P/1P) mengikuti keseharian warga + Kartu Pikiran Warga"
      >
        <User size={12} strokeWidth={2.4} />
        <span>Jalani Harinya</span>
      </button>

      {/* Orbit Follow Camera Button */}
      <button
        type="button"
        onClick={handleToggleFollow}
        style={{
          display: 'inline-flex',
          alignItems: 'center',
          gap: '5px',
          padding: '5px 10px',
          borderRadius: '9999px',
          border: '1px solid rgba(211, 239, 250, 0.24)',
          background: isFollowingCitizen ? '#D3EFFA' : 'rgba(211, 239, 250, 0.12)',
          color: isFollowingCitizen ? '#072D59' : '#D3EFFA',
          fontSize: '11px',
          fontWeight: 700,
          cursor: 'pointer',
          whiteSpace: 'nowrap',
        }}
        title={isFollowingCitizen ? 'Lepas kamera pengikut Orbit (Esc)' : 'Ikuti dari kamera Orbit'}
      >
        <Navigation size={12} strokeWidth={2.2} />
        <span>{isFollowingCitizen ? 'Lepas Orbit' : 'Orbit'}</span>
      </button>

      {/* Close */}
      <button
        type="button"
        aria-label="Tutup Kartu Perjalanan Warga"
        onClick={handleClose}
        style={{
          width: '22px',
          height: '22px',
          borderRadius: '50%',
          border: 'none',
          background: 'rgba(211, 239, 250, 0.14)',
          color: '#D3EFFA',
          display: 'inline-flex',
          alignItems: 'center',
          justifyContent: 'center',
          cursor: 'pointer',
          padding: 0,
          flexShrink: 0,
        }}
      >
        <X size={12} />
      </button>
    </div>
  );
};
