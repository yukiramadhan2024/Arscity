import React from 'react';
import {
  Camera,
  Car,
  Lightbulb,
  LogOut,
  Volume2,
  Waves,
  Gauge,
} from 'lucide-react';
import type { VehicleCameraMode, VehicleGear } from '../../simulation/DrivableVehicleController';

const FONT_SANS = "var(--font-sans, 'Plus Jakarta Sans', sans-serif)";
const FONT_MONO = "var(--font-mono, 'JetBrains Mono', monospace)";

export interface VehicleDrivingHUDProps {
  speedKmh: number;
  gear: VehicleGear;
  vehicleLabel: string;
  vehicleColorCss: string;
  cameraMode: VehicleCameraMode;
  isHeadlightOn: boolean;
  driftIntensity: number;
  isDrifting: boolean;
  isHornActive: boolean;
  floodDepthM: number;
  onToggleCamera: () => void;
  onToggleHeadlight: () => void;
  onHornStart: () => void;
  onHornEnd: () => void;
  onExitVehicle: () => void;
}

const GEARS: readonly VehicleGear[] = ['P', 'R', 'N', 'D'];
const MAX_DIAL_SPEED_KMH = 140;
const DIAL_START_DEG = -130; // 0 km/h (bottom-left)
const DIAL_END_DEG = 130;    // 140 km/h (bottom-right)
const DIAL_SWEEP_DEG = DIAL_END_DEG - DIAL_START_DEG; // 260 deg

function polarToCartesian(cx: number, cy: number, r: number, angleDeg: number): { x: number; y: number } {
  const rad = ((angleDeg - 90) * Math.PI) / 180;
  return {
    x: cx + r * Math.cos(rad),
    y: cy + r * Math.sin(rad),
  };
}

function describeArc(cx: number, cy: number, r: number, startAngle: number, endAngle: number): string {
  const start = polarToCartesian(cx, cy, r, endAngle);
  const end = polarToCartesian(cx, cy, r, startAngle);
  const largeArcFlag = endAngle - startAngle <= 180 ? '0' : '1';
  return `M ${start.x.toFixed(2)} ${start.y.toFixed(2)} A ${r} ${r} 0 ${largeArcFlag} 0 ${end.x.toFixed(2)} ${end.y.toFixed(2)}`;
}

/**
 * Arscity v11.0 Studio-Grade Driving HUD
 * Follows DESIGN.md Dark Navy Archviz Glass (.arscity-hud-panel) + Matte Pastel palette,
 * 0 Unicode emojis, 0 neon glow, max 2 fonts (Plus Jakarta Sans & JetBrains Mono).
 */
export const VehicleDrivingHUD: React.FC<VehicleDrivingHUDProps> = ({
  speedKmh,
  gear,
  vehicleLabel,
  vehicleColorCss,
  cameraMode,
  isHeadlightOn,
  driftIntensity,
  isDrifting,
  isHornActive,
  floodDepthM,
  onToggleCamera,
  onToggleHeadlight,
  onHornStart,
  onHornEnd,
  onExitVehicle,
}) => {
  const clampedSpeed = Math.max(0, Math.min(MAX_DIAL_SPEED_KMH, Number.isFinite(speedKmh) ? speedKmh : 0));
  const speedRatio = clampedSpeed / MAX_DIAL_SPEED_KMH;
  const needleAngleDeg = DIAL_START_DEG + speedRatio * DIAL_SWEEP_DEG;
  const activeArcEndDeg = DIAL_START_DEG + Math.max(0.01, speedRatio) * DIAL_SWEEP_DEG;
  const driftPct = Math.round(Math.max(0, Math.min(1, Number.isFinite(driftIntensity) ? driftIntensity : 0)) * 100);
  const isHighSpeed = clampedSpeed >= 80;

  const trackArcPath = describeArc(64, 64, 48, DIAL_START_DEG, DIAL_END_DEG);
  const activeArcPath = describeArc(64, 64, 48, DIAL_START_DEG, activeArcEndDeg);

  return (
    <div
      data-testid="driving-telemetry-bar"
      className="arscity-hud-panel interactive"
      role="region"
      aria-label="Panel Kemudi Kendaraan Arscity"
      style={{
        position: 'absolute',
        bottom: '20px',
        left: '50%',
        transform: 'translateX(-50%)',
        display: 'flex',
        alignItems: 'center',
        gap: '16px',
        padding: '10px 18px 10px 14px',
        borderRadius: '22px',
        color: '#D3EFFA',
        fontFamily: FONT_SANS,
        zIndex: 55,
        pointerEvents: 'auto',
        maxWidth: 'min(96vw, 820px)',
      }}
    >
      {/* 1. Precision SVG Analog-Digital Speedometer Dial */}
      <div
        data-testid="driving-speedometer-dial"
        style={{
          position: 'relative',
          width: '116px',
          height: '96px',
          flexShrink: 0,
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
        }}
      >
        <svg
          width="116"
          height="96"
          viewBox="0 0 128 108"
          aria-label={`Kecepatan ${Math.round(clampedSpeed)} km per jam`}
          style={{ overflow: 'visible' }}
        >
          {/* Outer subtle hairline ring */}
          <path
            d={trackArcPath}
            fill="none"
            stroke="rgba(211, 239, 250, 0.16)"
            strokeWidth="7"
            strokeLinecap="round"
          />

          {/* Active speed arc (Seal Blue -> Crimson Pink at high speed) */}
          {clampedSpeed > 0.5 && (
            <path
              d={activeArcPath}
              fill="none"
              stroke={isHighSpeed ? '#FC8296' : '#D3EFFA'}
              strokeWidth="7"
              strokeLinecap="round"
            />
          )}

          {/* Major & Minor Calibration Ticks (0..140 km/h) */}
          {[0, 10, 20, 30, 40, 50, 60, 70, 80, 90, 100, 110, 120, 130, 140].map((val) => {
            const frac = val / MAX_DIAL_SPEED_KMH;
            const deg = DIAL_START_DEG + frac * DIAL_SWEEP_DEG;
            const isMajor = val % 20 === 0;
            const innerR = isMajor ? 36 : 39;
            const outerR = 42.5;
            const p1 = polarToCartesian(64, 64, innerR, deg);
            const p2 = polarToCartesian(64, 64, outerR, deg);
            const isHotZone = val >= 100;
            return (
              <line
                key={val}
                x1={p1.x}
                y1={p1.y}
                x2={p2.x}
                y2={p2.y}
                stroke={isHotZone ? '#FC8296' : isMajor ? 'rgba(211, 239, 250, 0.72)' : 'rgba(211, 239, 250, 0.30)'}
                strokeWidth={isMajor ? 1.8 : 1.0}
                strokeLinecap="round"
              />
            );
          })}

          {/* Smooth Analog Needle */}
          <g
            data-testid="driving-speedometer-needle"
            style={{
              transformOrigin: '64px 64px',
              transform: `rotate(${needleAngleDeg.toFixed(1)}deg)`,
              transition: 'transform 85ms cubic-bezier(0.22, 1, 0.36, 1)',
            }}
          >
            <line
              x1="64"
              y1="68"
              x2="64"
              y2="24"
              stroke="#FC8296"
              strokeWidth="2.4"
              strokeLinecap="round"
            />
            <circle cx="64" cy="64" r="4.5" fill="#D3EFFA" stroke="#071A38" strokeWidth="1.6" />
          </g>

          {/* Digital Tabular Speed Readout */}
          <text
            x="64"
            y="88"
            textAnchor="middle"
            fill="#D3EFFA"
            style={{
              fontFamily: FONT_MONO,
              fontSize: '21px',
              fontWeight: 800,
              fontVariantNumeric: 'tabular-nums',
            }}
          >
            {Math.round(clampedSpeed)}
          </text>
          <text
            x="64"
            y="101"
            textAnchor="middle"
            fill="rgba(211, 239, 250, 0.72)"
            style={{
              fontFamily: FONT_MONO,
              fontSize: '8.5px',
              fontWeight: 700,
              letterSpacing: '0.08em',
            }}
          >
            KM/H
          </text>
        </svg>
      </div>

      {/* 2. Center Telemetry Column: Vehicle Name, P/R/N/D Gear Rail & Live DRIFT [Space] Meter */}
      <div
        style={{
          display: 'flex',
          flexDirection: 'column',
          gap: '7px',
          minWidth: '246px',
        }}
      >
        {/* Top Row: Vehicle Badge + P / R / N / D Gear Indicator */}
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '10px' }}>
          <div
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: '6px',
              minWidth: 0,
            }}
          >
            <span
              style={{
                width: '9px',
                height: '9px',
                borderRadius: '50%',
                background: vehicleColorCss,
                border: '1px solid rgba(211, 239, 250, 0.55)',
                flexShrink: 0,
              }}
            />
            <Car size={13} strokeWidth={2.2} color="#D3EFFA" style={{ opacity: 0.85, flexShrink: 0 }} />
            <span
              style={{
                fontSize: '12px',
                fontWeight: 700,
                color: '#D3EFFA',
                whiteSpace: 'nowrap',
                overflow: 'hidden',
                textOverflow: 'ellipsis',
              }}
            >
              {vehicleLabel || 'Kendaraan'}
            </span>
          </div>

          {/* Gear Selector Strip (P / R / N / D) */}
          <div
            data-testid="driving-gear-strip"
            aria-label={`Gigi aktif ${gear}`}
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: '2px',
              padding: '2px',
              borderRadius: '8px',
              background: 'rgba(7, 26, 56, 0.65)',
              border: '1px solid rgba(211, 239, 250, 0.16)',
            }}
          >
            {GEARS.map((g) => {
              const active = gear === g;
              const isDriveOrRev = g === 'R' || g === 'D';
              return (
                <span
                  key={g}
                  data-gear-active={active ? 'true' : 'false'}
                  style={{
                    minWidth: '21px',
                    height: '20px',
                    borderRadius: '6px',
                    display: 'inline-flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    fontFamily: FONT_MONO,
                    fontSize: '10.5px',
                    fontWeight: 800,
                    background: active
                      ? isDriveOrRev
                        ? '#FC8296'
                        : '#D3EFFA'
                      : 'transparent',
                    color: active ? '#072D59' : 'rgba(211, 239, 250, 0.48)',
                  }}
                >
                  {g}
                </span>
              );
            })}
          </div>
        </div>

        {/* Middle Row: Live DRIFT [Space] Meter */}
        <div
          data-testid="driving-drift-meter"
          style={{
            display: 'flex',
            flexDirection: 'column',
            gap: '4px',
          }}
        >
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              fontSize: '10px',
              fontWeight: 700,
            }}
          >
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: '5px', color: isDrifting ? '#FC8296' : 'rgba(211, 239, 250, 0.78)' }}>
              <Gauge size={11} strokeWidth={2.2} />
              <span>DRIFT</span>
              <span className="arscity-hud-kbd" style={{ fontSize: '9px', padding: '1px 5px' }}>Space</span>
            </span>
            <span
              style={{
                fontFamily: FONT_MONO,
                fontVariantNumeric: 'tabular-nums',
                color: isDrifting ? '#FC8296' : 'rgba(211, 239, 250, 0.70)',
              }}
            >
              {isDrifting ? `AKTIF ${driftPct}%` : `${driftPct}%`}
            </span>
          </div>
          <div
            style={{
              width: '100%',
              height: '6px',
              borderRadius: '9999px',
              background: 'rgba(211, 239, 250, 0.14)',
              overflow: 'hidden',
            }}
          >
            <div
              style={{
                width: `${driftPct}%`,
                height: '100%',
                borderRadius: '9999px',
                background: isDrifting ? '#FC8296' : '#D3EFFA',
                transition: 'width 60ms linear',
              }}
            />
          </div>
        </div>

        {/* Optional Flood Warning Pill */}
        {floodDepthM > 0.05 && (
          <div
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: '5px',
              alignSelf: 'flex-start',
              padding: '2px 8px',
              borderRadius: '9999px',
              background: '#FC8296',
              color: '#072D59',
              fontFamily: FONT_MONO,
              fontSize: '9.5px',
              fontWeight: 800,
            }}
          >
            <Waves size={11} strokeWidth={2.3} />
            <span>{`GENANGAN ${Math.round(floodDepthM * 100)}cm`}</span>
          </div>
        )}
      </div>

      {/* 3. Right Interactive Control Pills: [C] Camera, [L] Lights, [G] Klakson, [F] Exit */}
      <div
        style={{
          display: 'grid',
          gridTemplateColumns: 'repeat(2, auto)',
          gap: '6px',
          flexShrink: 0,
        }}
      >
        <button
          type="button"
          className="arscity-hud-btn"
          onClick={onToggleCamera}
          style={{
            borderRadius: '10px',
            padding: '5px 10px',
            fontSize: '10.5px',
            display: 'inline-flex',
            alignItems: 'center',
            gap: '5px',
          }}
          title="Ganti Kamera Kejar / Kokpit [C]"
        >
          <Camera size={12} strokeWidth={2.2} color="#FC8296" />
          <span style={{ fontFamily: FONT_MONO, color: '#FC8296', fontWeight: 700 }}>[C]</span>
          <span>{cameraMode === 'chase' ? 'Kejar' : 'Kokpit'}</span>
        </button>

        <button
          type="button"
          className={`arscity-hud-btn${isHeadlightOn ? ' active' : ''}`}
          onClick={onToggleHeadlight}
          style={{
            borderRadius: '10px',
            padding: '5px 10px',
            fontSize: '10.5px',
            display: 'inline-flex',
            alignItems: 'center',
            gap: '5px',
          }}
          title="Lampu Utama [L]"
        >
          <Lightbulb size={12} strokeWidth={2.2} />
          <span style={{ fontFamily: FONT_MONO, fontWeight: 700 }}>[L]</span>
          <span>Lampu</span>
        </button>

        <button
          type="button"
          data-testid="driving-horn-indicator"
          data-horn-active={isHornActive ? 'true' : 'false'}
          className={`arscity-hud-btn${isHornActive ? ' active' : ''}`}
          onPointerDown={onHornStart}
          onPointerUp={onHornEnd}
          onPointerLeave={onHornEnd}
          onPointerCancel={onHornEnd}
          style={{
            borderRadius: '10px',
            padding: '5px 10px',
            fontSize: '10.5px',
            display: 'inline-flex',
            alignItems: 'center',
            gap: '5px',
            background: isHornActive ? '#FC8296' : undefined,
            color: isHornActive ? '#072D59' : undefined,
            fontWeight: isHornActive ? 800 : 600,
          }}
          title="Tahan [G] untuk Klakson"
        >
          <Volume2 size={12} strokeWidth={2.3} />
          <span style={{ fontFamily: FONT_MONO, fontWeight: 700 }}>[G]</span>
          <span>KLAKSON</span>
        </button>

        <button
          type="button"
          className="arscity-hud-btn arscity-hud-btn-accent"
          onClick={onExitVehicle}
          style={{
            borderRadius: '10px',
            padding: '5px 10px',
            fontSize: '10.5px',
            fontWeight: 800,
            display: 'inline-flex',
            alignItems: 'center',
            gap: '5px',
          }}
          title="Keluar dari Kendaraan [F]"
        >
          <LogOut size={12} strokeWidth={2.3} />
          <span style={{ fontFamily: FONT_MONO, fontWeight: 800 }}>[F]</span>
          <span>{/motor|skuter|scooter|vespa/i.test(vehicleLabel) ? 'Keluar Motor' : 'Keluar Mobil'}</span>
        </button>
      </div>
    </div>
  );
};
