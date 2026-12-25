import React, { useState, useRef, useEffect } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { useUIStore } from '../state/useUIStore';
import {
  Sun,
  Cloud,
  CloudRain,
  MoreHorizontal,
  X,
  Grid,
  RotateCcw,
  Compass,
  Check,
  Footprints,
  User,
  Video,
  Settings,
  Search,
  Layers,
  Sparkles,
  Rainbow
} from 'lucide-react';
import { WeatherType } from '../../world/WeatherSystem';
import type { CloudDensityMode } from '../../core/engine/LightingSystem';
import { DATA_LENS_LIST, DATA_LENS_META, type DataLensType } from '../../analysis/DataOverlayManager';
import { SolarSeason, SOLAR_SEASONS } from '../../core/math/SolarPosition';
import { SPRING_TACTILE, SPRING_SHEET } from '../motion/appleSprings';
import { proceduralAudio } from '../../audio/ProceduralAudio';
import { showSnackbar } from '../state/useSnackbarStore';

const MAGNETIC_ANCHORS = [
  { hour: 7.0, label: '07:00 WIB (Pagi)' },
  { hour: 12.0, label: '12:00 WIB (Tengah Hari)' },
  { hour: 16.25, label: '16:15 WIB (Sore Emas)' },
  { hour: 19.0, label: '19:00 WIB (Malam)' },
];

const FpsDisplay: React.FC = React.memo(() => {
  const fps = useUIStore((s) => s.fps);
  return (
    <div
      style={{
        display: 'inline-flex',
        alignItems: 'center',
        gap: '6px',
        padding: '4px 10px',
        borderRadius: '9999px',
        background: 'rgba(16, 185, 129, 0.12)',
        border: '1px solid rgba(16, 185, 129, 0.28)',
        whiteSpace: 'nowrap',
        flexShrink: 0
      }}
    >
      <span
        style={{
          width: '8px',
          height: '8px',
          borderRadius: '9999px',
          background: '#10B981',
          boxShadow: 'none',
          display: 'inline-block',
          flexShrink: 0
        }}
      />
      <span
        style={{
          fontFamily: "var(--font-mono)",
          fontSize: '12px',
          fontWeight: 600,
          color: 'var(--label)',
          whiteSpace: 'nowrap',
          lineHeight: 1
        }}
      >
        {fps || 60} FPS
      </span>
    </div>
  );
});

const LodTelemetryDisplay: React.FC = React.memo(() => {
  const counts = useUIStore((s) => s.lodZoneCounts);
  return (
    <div
      style={{
        display: 'inline-flex',
        alignItems: 'center',
        gap: '6px',
        padding: '4px 10px',
        borderRadius: '9999px',
        background: 'rgba(59, 130, 246, 0.12)',
        border: '1px solid rgba(59, 130, 246, 0.28)',
        whiteSpace: 'nowrap',
        flexShrink: 0
      }}
      title={`LOD 3-Zona: Z0 (<24m): ${counts.zone0} | Z1 (27-65m): ${counts.zone1} | Z2 (>65m): ${counts.zone2} (Total: ${counts.totalBuildings})`}
    >
      <span
        style={{
          width: '8px',
          height: '8px',
          borderRadius: '9999px',
          background: '#3B82F6',
          boxShadow: 'none',
          display: 'inline-block',
          flexShrink: 0
        }}
      />
      <span
        style={{
          fontFamily: "var(--font-mono)",
          fontSize: '11px',
          fontWeight: 600,
          color: 'var(--label)',
          whiteSpace: 'nowrap',
          lineHeight: 1
        }}
      >
        LOD Z0:{counts.zone0} Z1:{counts.zone1} Z2:{counts.zone2}
      </span>
    </div>
  );
});

export const TopHeader: React.FC = React.memo(() => {
  const timeOfDay = useUIStore((s) => s.timeOfDay);
  const setTimeOfDay = useUIStore((s) => s.setTimeOfDay);
  const weather = useUIStore((s) => s.weather);
  const setWeather = useUIStore((s) => s.setWeather);
  const cloudDensityMode = useUIStore((s) => s.cloudDensityMode);
  const setCloudDensityMode = useUIStore((s) => s.setCloudDensityMode);
  const rainbowPreview = useUIStore((s) => s.rainbowPreview);
  const toggleRainbowPreview = useUIStore((s) => s.toggleRainbowPreview);
  const solarSeason = useUIStore((s) => s.solarSeason);
  const setSolarSeason = useUIStore((s) => s.setSolarSeason);
  const gridSnap = useUIStore((s) => s.gridSnap);
  const setGridSnap = useUIStore((s) => s.setGridSnap);
  const gridVisible = useUIStore((s) => s.gridVisible);
  const toggleGridVisible = useUIStore((s) => s.toggleGridVisible);
  const isTopDown = useUIStore((s) => s.isTopDown);
  const toggleTopDown = useUIStore((s) => s.toggleTopDown);
  const engine = useUIStore((s) => s.engine);
  const cameraMode = useUIStore((s) => s.cameraMode);
  const setCameraMode = useUIStore((s) => s.setCameraMode);
  const active2DFloorIndex = useUIStore((s) => s.active2DFloorIndex);
  const set2DFloorIndex = useUIStore((s) => s.set2DFloorIndex);
  const sectionCutMode = useUIStore((s) => s.sectionCutMode);
  const verticalCutOffset = useUIStore((s) => s.verticalCutOffset);
  const setSectionCut = useUIStore((s) => s.setSectionCut);
  const showFps = useUIStore((s) => s.showFps);
  const toggleShowFps = useUIStore((s) => s.toggleShowFps);
  const isStudioMode = useUIStore((s) => s.isStudioMode);
  const toggleStudioMode = useUIStore((s) => s.toggleStudioMode);
  const showLODOverlay = useUIStore((s) => s.showLODOverlay);
  const toggleShowLODOverlay = useUIStore((s) => s.toggleShowLODOverlay);
  const toggleCommandPalette = useUIStore((s) => s.toggleCommandPalette);
  const setShowSettings = useUIStore((s) => s.setShowSettings);
  const activeDataLens = useUIStore((s) => s.activeDataLens);
  const setActiveDataLens = useUIStore((s) => s.setActiveDataLens);
  const carFreeDayActive = useUIStore((s) => s.carFreeDayActive);
  const pasarMalamActive = useUIStore((s) => s.pasarMalamActive);
  const toggleCarFreeDay = useUIStore((s) => s.toggleCarFreeDay);
  const togglePasarMalam = useUIStore((s) => s.togglePasarMalam);
  const showPerformanceProfiler = useUIStore((s) => s.showPerformanceProfiler);
  const toggleShowPerformanceProfiler = useUIStore((s) => s.toggleShowPerformanceProfiler);

  const [showUtilityMenu, setShowUtilityMenu] = useState<boolean>(false);
  const [showWeatherMenu, setShowWeatherMenu] = useState<boolean>(false);
  const [showLensMenu, setShowLensMenu] = useState<boolean>(false);
  const [weatherMenuLeft, setWeatherMenuLeft] = useState<number>(175);
  const headerRef = useRef<HTMLElement | null>(null);
  const weatherButtonRef = useRef<HTMLButtonElement | null>(null);
  const [isNarrowScreen, setIsNarrowScreen] = useState<boolean>(() => typeof window !== 'undefined' && window.innerWidth < 1440);

  const syncWeatherPopoverPosition = () => {
    if (headerRef.current && weatherButtonRef.current) {
      const hRect = headerRef.current.getBoundingClientRect();
      const bRect = weatherButtonRef.current.getBoundingClientRect();
      setWeatherMenuLeft(Math.max(40, (bRect.left - hRect.left) + (bRect.width / 2)));
    }
  };

  useEffect(() => {
    const handleResize = () => {
      setIsNarrowScreen(window.innerWidth < 1440);
    };
    window.addEventListener('resize', handleResize);
    return () => window.removeEventListener('resize', handleResize);
  }, []);

  useEffect(() => {
    if (!showWeatherMenu) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setShowWeatherMenu(false);
    };
    const handlePointerDownOutside = (e: MouseEvent) => {
      if (headerRef.current && !headerRef.current.contains(e.target as Node)) {
        setShowWeatherMenu(false);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    document.addEventListener('mousedown', handlePointerDownOutside);
    return () => {
      window.removeEventListener('keydown', handleKeyDown);
      document.removeEventListener('mousedown', handlePointerDownOutside);
    };
  }, [showWeatherMenu]);

  const lastHourRef = useRef<number>(Math.floor(timeOfDay));
  const lastSnappedRef = useRef<number | null>(null);

  const handleTimeSliderChange = (rawVal: number) => {
    let finalVal = rawVal;
    let isSnapped = false;
    const SNAP_RADIUS = 0.16; // ~10 minutes snap catchment

    for (const anchor of MAGNETIC_ANCHORS) {
      if (Math.abs(rawVal - anchor.hour) <= SNAP_RADIUS) {
        finalVal = anchor.hour;
        isSnapped = true;
        if (lastSnappedRef.current !== anchor.hour) {
          proceduralAudio.playTaptic('selection');
          lastSnappedRef.current = anchor.hour;
        }
        break;
      }
    }

    if (!isSnapped) {
      lastSnappedRef.current = null;
      // Bunyikan detak selection halus saat slider waktu melewati jam bulat (tiap 1 jam)
      const currentIntHour = Math.floor(rawVal);
      if (currentIntHour !== lastHourRef.current) {
        proceduralAudio.playTaptic('selection');
        lastHourRef.current = currentIntHour;
      }
    }

    setTimeOfDay(finalVal);
    engine?.sunPathVisualizer?.setVisible(true);
  };

  const formatTime = (h: number): string => {
    const hours = Math.floor(h);
    const mins = Math.floor((h - hours) * 60);
    return `${hours.toString().padStart(2, '0')}:${mins.toString().padStart(2, '0')} WIB`;
  };

  const weatherOptions: Array<{ id: WeatherType; label: string; icon: React.ElementType }> = [
    { id: 'clear', label: 'Cerah', icon: Sun },
    { id: 'overcast', label: 'Berawan', icon: Cloud },
    { id: 'rain', label: 'Hujan', icon: CloudRain }
  ];

  const cloudDensityOptions: Array<{ id: CloudDensityMode; label: string }> = [
    { id: 'auto', label: 'Otomatis' },
    { id: 'clear', label: 'Cerah' },
    { id: 'cloudy', label: 'Berawan' },
    { id: 'overcast', label: 'Mendung' }
  ];

  const currentWeather = weatherOptions.find((w) => w.id === weather) || weatherOptions[0];
  const WeatherIcon = currentWeather.icon;

  const handleWeatherChange = (newWeather: WeatherType) => {
    setWeather(newWeather);
    const labels: Record<WeatherType, { title: string; detail: string }> = {
      clear: { title: 'Cuaca Cerah', detail: 'Simulasi Termal Optimum' },
      overcast: { title: 'Cuaca Berawan', detail: 'Cahaya Difusi Lembut' },
      rain: { title: 'Cuaca Hujan', detail: 'Pendinginan Alami Aktif' },
      fog: { title: 'Cuaca Berkabut', detail: 'Jarak Pandang Terbatas' }
    };
    const info = labels[newWeather] || { title: 'Cuaca Diperbarui', detail: newWeather };
    showSnackbar({
      variant: 'info',
      title: info.title,
      detail: info.detail,
      groupKey: 'weather_status'
    });
  };

  const handleCameraModeChange = (mode: '2d' | 'orbit' | 'first_person' | 'cinematic_drone', label: string) => {
    setCameraMode(mode);
    const details: Record<string, string> = {
      '2d': 'Denah ortografis 90 derajat masterplan kota',
      orbit: 'Putar dengan Drag Kanan • Zoom Roll',
      first_person: 'Gunakan WASD untuk berjalan',
      cinematic_drone: 'Navigasi halus ketinggian dinamis'
    };
    showSnackbar({
      variant: 'info',
      title: `Mode ${label} Aktif`,
      detail: details[mode],
      groupKey: 'camera_mode_status'
    });
  };

  return (
    <>
      {/* Kapsul Kaca Navy Terpusat — Outer wrapper 100% transparan, single capsule overflow hidden */}
      <header
        ref={headerRef}
        className="top-header interactive"
        style={{
          position: 'fixed',
          top: '16px',
          left: '50%',
          transform: 'translateX(-50%)',
          width: 'max-content',
          maxWidth: 'calc(100vw - 32px)',
          zIndex: 50,
          pointerEvents: 'auto',
          background: 'transparent',
          border: 'none',
          boxShadow: 'none',
          backdropFilter: 'none',
          WebkitBackdropFilter: 'none'
        }}
      >
        <div
          className="top-header-capsule arscity-navy-panel arscity-hud-panel"
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: '14px',
            padding: '6px 18px',
            borderRadius: '9999px',
            overflow: 'hidden',
            backgroundClip: 'padding-box',
            userSelect: 'none'
          }}
        >
          {/* Bagian Kiri: Jam Matahari & Slider Waktu dengan Magnetic Snap & Low Touch Latency */}
          <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
            <Sun size={16} strokeWidth={2.2} style={{ color: '#F59E0B', flexShrink: 0 }} />
            <span
              className="font-mono tabular-nums"
              style={{
                fontSize: '12px',
                color: 'var(--label)',
                fontWeight: 600,
                minWidth: '70px',
                letterSpacing: '-0.01em'
              }}
            >
              {formatTime(timeOfDay)}
            </span>
            {!isNarrowScreen && (
              <input
                type="range"
                min="5.0"
                max="20.0"
                step="0.05"
                value={timeOfDay}
                onChange={(e) => handleTimeSliderChange(parseFloat(e.target.value))}
                onPointerDown={() => {
                  proceduralAudio.playTaptic('light');
                  engine?.setUIInteractionActive(true);
                  engine?.sunPathVisualizer?.setVisible(true);
                }}
                onPointerUp={() => {
                  engine?.setUIInteractionActive(false);
                  setTimeout(() => {
                    engine?.sunPathVisualizer?.setVisible(false);
                  }, 2000);
                }}
                aria-label="Pengatur Waktu Matahari"
                style={{
                  width: '100px',
                  height: '4px',
                  borderRadius: '9999px',
                  accentColor: 'var(--accent)',
                  background: 'var(--fill-control)',
                  cursor: 'pointer',
                  margin: 0
                }}
              />
            )}
          </div>

          {/* Bagian Tengah: Tombol Cuaca Interaktif Langsung (Cerah, Berawan, Hujan) */}
          <div style={{ position: 'relative' }}>
            <motion.button
              ref={weatherButtonRef}
              onClick={() => {
                syncWeatherPopoverPosition();
                setShowWeatherMenu(!showWeatherMenu);
                setShowLensMenu(false);
                setShowUtilityMenu(false);
              }}
              onPointerDown={() => proceduralAudio.playTaptic('light')}
              whileTap={{ scale: 0.95 }}
              whileHover={{ scale: 1.02 }}
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: '6px',
                padding: '4px 12px',
                background: showWeatherMenu ? 'var(--accent-subtle)' : 'var(--fill-control)',
                border: '1px solid var(--border)',
                borderRadius: '9999px',
                cursor: 'pointer',
                color: 'var(--label)',
                boxShadow: '0 2px 8px rgba(15, 23, 42, 0.06)'
              }}
              title="Atur cuaca, kerapatan awan, pelangi & musim surya"
              aria-label={`Cuaca: ${currentWeather.label}`}
            >
              <WeatherIcon size={15} strokeWidth={2} style={{ color: 'currentColor' }} />
              <span style={{ fontSize: '12px', fontWeight: 600, color: 'var(--label)', whiteSpace: 'nowrap' }}>
                {currentWeather.label}
              </span>
            </motion.button>
          </div>

          {/* Mode Kamera: Orbit / Pejalan Kaki / Drone View dengan Apple Spring Pill */}
          <div
            style={{
              position: 'relative',
              display: 'flex',
              alignItems: 'center',
              background: 'var(--fill-control)',
              borderRadius: '9999px',
              padding: '2px',
              gap: '2px',
              border: '1px solid var(--border)'
            }}
          >
            {[
              { id: '2d' as const, label: '2D Denah', icon: Grid },
              { id: 'orbit' as const, label: '3D Orbit', icon: Compass },
              { id: 'first_person' as const, label: 'Pejalan Kaki', icon: Footprints },
              { id: 'cinematic_drone' as const, label: 'Drone', icon: Video }
            ].map((m) => {
              const IconComp = m.icon;
              const isActive = cameraMode === m.id;
              return (
                <motion.button
                  key={m.id}
                  onClick={() => handleCameraModeChange(m.id, m.label)}
                  onPointerDown={() => proceduralAudio.playTaptic('selection')}
                  whileTap={{ scale: 0.95 }}
                  whileHover={{ scale: 1.02 }}
                  style={{
                    position: 'relative',
                    display: 'flex',
                    alignItems: 'center',
                    gap: '5px',
                    padding: '4px 10px',
                    borderRadius: '9999px',
                    background: 'transparent',
                    color: isActive ? '#072D59' : 'var(--label)',
                    fontWeight: isActive ? 700 : 500,
                    fontSize: '11px',
                    border: 'none',
                    cursor: 'pointer',
                    whiteSpace: 'nowrap',
                    zIndex: 1
                  }}
                  title={`Aktifkan mode kamera ${m.label}`}
                  aria-label={m.label}
                >
                  {isActive && (
                    <motion.div
                      layoutId="top-header-camera-pill"
                      layout="position"
                      transition={SPRING_TACTILE}
                      style={{
                        position: 'absolute',
                        inset: 0,
                        borderRadius: '9999px',
                        background: '#FD6E8E',
                        border: '1px solid rgba(7, 26, 56, 0.28)',
                        boxShadow: '0 4px 12px rgba(3, 10, 24, 0.30)',
                        zIndex: -1
                      }}
                    />
                  )}
                  <IconComp size={15} strokeWidth={isActive ? 2.5 : 2} style={{ color: isActive ? '#072D59' : 'var(--label-secondary)' }} />
                  <span style={{ color: isActive ? '#072D59' : 'inherit', fontWeight: isActive ? 800 : 500 }}>{m.label}</span>
                </motion.button>
              );
            })}
          </div>

          {/* T5.6: Pemilih Lantai Denah 2D Bertingkat (Lt. 1, Lt. 2, Lt. 3, Lt. 4) */}
          {cameraMode === '2d' && (
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: '2px',
                background: 'var(--fill-control)',
                borderRadius: '9999px',
                padding: '2px 4px',
                border: '1px solid var(--border)'
              }}
            >
              {[1, 2, 3, 4].map((fl) => {
                const isSelected = active2DFloorIndex === fl - 1;
                return (
                  <motion.button
                    key={fl}
                    onClick={() => {
                      set2DFloorIndex(fl - 1);
                      if (sectionCutMode !== 'none' && sectionCutMode !== 'floor_plan') {
                        setSectionCut('floor_plan');
                      }
                      proceduralAudio.playTaptic('selection');
                    }}
                    whileTap={{ scale: 0.95 }}
                    whileHover={{ scale: 1.02 }}
                    style={{
                      padding: '4px 8px',
                      borderRadius: '9999px',
                      background: isSelected ? 'var(--accent)' : 'transparent',
                      border: isSelected ? '1px solid rgba(7, 26, 56, 0.28)' : '1px solid transparent',
                      color: isSelected ? '#072D59' : 'var(--label)',
                      boxShadow: isSelected ? '0 3px 10px rgba(3, 10, 24, 0.28)' : 'none',
                      fontSize: '11px',
                      fontWeight: isSelected ? 700 : 500,
                      cursor: 'pointer',
                      whiteSpace: 'nowrap'
                    }}
                    title={`Potongan horizontal lantai ${fl} (+${((fl - 1) * 3.6 + 2.2).toFixed(1).replace('.', ',')} m)`}
                    aria-label={`Lantai ${fl}`}
                  >
                    Lt. {fl}
                  </motion.button>
                );
              })}
            </div>
          )}

          {/* T4.3: Potongan Melintang Vertikal (hanya tampil saat Mode Studio aktif atau potongan sedang dipakai) */}
          {(isStudioMode || sectionCutMode !== 'none') && (cameraMode === 'orbit' || cameraMode === '2d') && (
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: '2px',
                background: 'var(--fill-control)',
                borderRadius: '9999px',
                padding: '2px 4px',
                border: '1px solid var(--border)'
              }}
            >
              {[
                { id: 'vertical_x' as const, label: 'Pot. X', title: 'Potongan Melintang Vertikal Sumbu X [1,0,0]' },
                { id: 'vertical_z' as const, label: 'Pot. Z', title: 'Potongan Melintang Vertikal Sumbu Z [0,0,1]' }
              ].map((axisBtn) => {
                const isActive = sectionCutMode === axisBtn.id;
                return (
                  <motion.button
                    key={axisBtn.id}
                    onClick={() => {
                      setSectionCut(isActive ? 'none' : axisBtn.id);
                      proceduralAudio.playTaptic('selection');
                    }}
                    whileTap={{ scale: 0.95 }}
                    whileHover={{ scale: 1.02 }}
                    style={{
                      padding: '4px 7px',
                      borderRadius: '9999px',
                      background: isActive ? '#FD6E8E' : 'transparent',
                      border: isActive ? '1.5px solid #072D59' : '1.5px solid transparent',
                      color: isActive ? '#072D59' : 'var(--label)',
                      fontSize: '11px',
                      fontWeight: isActive ? 700 : 500,
                      cursor: 'pointer',
                      whiteSpace: 'nowrap'
                    }}
                    title={axisBtn.title}
                    aria-label={axisBtn.title}
                  >
                    {axisBtn.label}
                  </motion.button>
                );
              })}
            </div>
          )}

          {/* Bagian Kanan: Status FPS & Tombol Menu Kontrol Cepat */}
          <div
            className="whitespace-nowrap"
            style={{ display: 'flex', alignItems: 'center', gap: '8px', flexShrink: 0, whiteSpace: 'nowrap' }}
          >
            {showFps && <FpsDisplay />}
            {showLODOverlay && <LodTelemetryDisplay />}

            {/* Tombol Lensa Data 3D Cepat (Matte Pastel) */}
            <motion.button
              type="button"
              onClick={() => {
                proceduralAudio.playTaptic('selection');
                setShowLensMenu((v) => !v);
                setShowWeatherMenu(false);
                setShowUtilityMenu(false);
              }}
              whileTap={{ scale: 0.94 }}
              whileHover={{ scale: 1.03 }}
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: '5px',
                padding: '4px 10px',
                borderRadius: '9999px',
                background: activeDataLens !== 'none' ? '#FC8296' : 'var(--fill-control)',
                border: activeDataLens !== 'none' ? '1.5px solid #072D59' : '1px solid var(--border)',
                color: activeDataLens !== 'none' ? '#072D59' : 'var(--label)',
                fontSize: '11px',
                fontWeight: activeDataLens !== 'none' ? 800 : 600,
                cursor: 'pointer',
                whiteSpace: 'nowrap',
              }}
              title="Pilih Lensa Data 3D (Mikroklimat, Drainase, Livability, Lalu Lintas)"
              aria-label="Lensa Data 3D"
            >
              <Layers size={13} strokeWidth={2} />
              <span>{activeDataLens === 'none' ? 'Lensa' : DATA_LENS_META[activeDataLens].shortLabel}</span>
            </motion.button>

            {/* Tombol Pencarian Cepat / Command Palette (Ctrl+K) */}
            <motion.button
              type="button"
              onClick={() => {
                proceduralAudio.playTaptic('selection');
                toggleCommandPalette();
              }}
              whileTap={{ scale: 0.94 }}
              whileHover={{ scale: 1.03 }}
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: '5px',
                padding: '4px 9px',
                borderRadius: '9999px',
                background: 'rgba(211, 239, 250, 0.08)',
                border: '1px solid rgba(211, 239, 250, 0.16)',
                color: 'var(--label)',
                fontSize: '11px',
                fontWeight: 600,
                cursor: 'pointer',
                whiteSpace: 'nowrap',
              }}
              title="Pencarian Cepat (Ctrl+K atau /)"
              aria-label="Buka Pencarian Cepat"
            >
              <Search size={13} strokeWidth={2} />
              <span className="arscity-hud-kbd" style={{ fontSize: '9px', padding: '1px 4px' }}>Ctrl+K</span>
            </motion.button>

            {/* Tombol Toggle Mode Studio (Progressive Disclosure) */}
            <motion.button
              onClick={() => {
                proceduralAudio.playTaptic('selection');
                toggleStudioMode();
              }}
              whileTap={{ scale: 0.94 }}
              whileHover={{ scale: 1.03 }}
              style={{
                padding: '5px 10px',
                borderRadius: '9999px',
                background: isStudioMode ? '#FC8296' : 'var(--fill-control)',
                border: isStudioMode ? '1.5px solid #072D59' : '1px solid var(--border)',
                color: isStudioMode ? '#072D59' : 'var(--label)',
                fontSize: '11px',
                fontWeight: isStudioMode ? 800 : 600,
                cursor: 'pointer',
                whiteSpace: 'nowrap',
              }}
              title="Beralih antara tampilan bermain bersih dan kontrol teknis Studio (Potongan X/Z)"
              aria-label="Mode Studio"
              aria-pressed={isStudioMode}
            >
              Studio
            </motion.button>

            {/* Tombol Pengaturan Cepat */}
            <motion.button
              onClick={() => setShowSettings(true)}
              onPointerDown={() => proceduralAudio.playTaptic('light')}
              whileTap={{ scale: 0.94 }}
              whileHover={{ scale: 1.04 }}
              style={{
                width: '30px',
                height: '30px',
                borderRadius: '50%',
                background: 'var(--fill-control)',
                border: '1px solid var(--border)',
                color: 'var(--label)',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                cursor: 'pointer',
                boxShadow: '0 2px 8px rgba(15, 23, 42, 0.06)',
                transition: 'background-color 0.15s ease, border-color 0.15s ease'
              }}
              title="Buka Pengaturan Kota"
              aria-label="Pengaturan Cepat"
            >
              <Settings size={14} style={{ color: 'currentColor' }} />
            </motion.button>

            {/* Menu Popover Trigger Button */}
            <motion.button
              onClick={() => setShowUtilityMenu(!showUtilityMenu)}
              onPointerDown={() => proceduralAudio.playTaptic('light')}
              whileTap={{ scale: 0.94 }}
              whileHover={{ scale: 1.04 }}
              style={{
                width: '30px',
                height: '30px',
                borderRadius: '50%',
                background: showUtilityMenu ? 'var(--accent-subtle)' : 'var(--fill-control)',
                border: '1px solid var(--border)',
                color: showUtilityMenu ? 'var(--accent)' : 'var(--label)',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                cursor: 'pointer',
                boxShadow: '0 2px 8px rgba(15, 23, 42, 0.06)',
                transition: 'background-color 0.15s ease, border-color 0.15s ease'
              }}
              title="Kontrol Cepat Viewport & Grid"
              aria-label="Kontrol Cepat"
            >
              <MoreHorizontal size={14} style={{ color: 'currentColor' }} />
            </motion.button>
          </div>
        </div>

        {/* Floating Slider Posisi Bidang Irisan Vertikal (Sumbu X / Sumbu Z) */}
        {(sectionCutMode === 'vertical_x' || sectionCutMode === 'vertical_z' || sectionCutMode === 'section_vertical') && (
          <div
            style={{
              position: 'absolute',
              top: '50px',
              left: '50%',
              transform: 'translateX(-50%)',
              background: '#072D59',
              border: '1.5px solid #DBF2FC',
              borderRadius: '9999px',
              padding: '5px 14px',
              display: 'flex',
              alignItems: 'center',
              gap: '10px',
              color: '#DBF2FC',
              fontSize: '11px',
              fontWeight: 600,
              boxShadow: '0 10px 26px rgba(3, 10, 24, 0.42)',
              zIndex: 'var(--z-hud-popover)' as any
            }}
          >
            <span style={{ whiteSpace: 'nowrap' }}>
              {sectionCutMode === 'vertical_z' ? 'Irisan Vertikal Z [0,0,1]' : 'Irisan Vertikal X [1,0,0]'}
            </span>
            <input
              type="range"
              min={-16}
              max={16}
              step={0.25}
              value={verticalCutOffset}
              onChange={(e) => setSectionCut(sectionCutMode, parseFloat(e.target.value))}
              aria-label="Geser Posisi Potongan Vertikal"
              style={{ width: '130px', accentColor: '#FD6E8E', cursor: 'pointer' }}
            />
            <span className="tabular-nums" style={{ minWidth: '52px', textAlign: 'right', fontFamily: 'var(--font-mono)', fontWeight: 700, color: '#FD6E8E' }}>
              {verticalCutOffset >= 0 ? '+' : ''}{verticalCutOffset.toFixed(2)} m
            </span>
            <button
              onClick={() => setSectionCut('none')}
              style={{
                padding: '2px 8px',
                borderRadius: '9999px',
                border: '1px solid #DBF2FC',
                background: '#133F6F',
                color: '#DBF2FC',
                fontSize: '10px',
                fontWeight: 700,
                cursor: 'pointer'
              }}
              aria-label="Tutup Potongan Vertikal"
            >
              Tutup
            </button>
          </div>
        )}

        {/* Quick 3D Data Lens Popover (5 options: Normal + 4 Matte Pastel Lenses) */}
        <AnimatePresence>
          {showLensMenu && (
            <motion.div
              className="arscity-hud-panel"
              initial={{ opacity: 0, scale: 0.92, y: -6 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.92, y: -6 }}
              transition={SPRING_SHEET}
              role="menu"
              aria-label="Pemilih Lensa Data 3D"
              style={{
                position: 'absolute',
                top: '48px',
                right: '110px',
                width: '240px',
                transformOrigin: 'top right',
                background: 'rgba(7, 22, 46, 0.94)',
                backdropFilter: 'blur(18px) saturate(165%)',
                WebkitBackdropFilter: 'blur(18px) saturate(165%)',
                border: '1px solid rgba(211, 239, 250, 0.16)',
                borderRadius: '16px',
                boxShadow: '0 16px 40px rgba(3, 10, 24, 0.50)',
                padding: '10px',
                display: 'flex',
                flexDirection: 'column',
                gap: '4px',
                zIndex: 'var(--z-hud-popover)' as any
              }}
            >
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '2px 4px 4px 4px' }}>
                <span style={{ fontSize: '10.5px', fontWeight: 700, color: '#D3EFFA', textTransform: 'uppercase', letterSpacing: '0.04em' }}>
                  Lensa Data 3D
                </span>
                <button
                  type="button"
                  onClick={() => setShowLensMenu(false)}
                  style={{ background: 'none', border: 'none', color: '#D3EFFA', cursor: 'pointer', padding: 0 }}
                  aria-label="Tutup Lensa Data"
                >
                  <X size={13} />
                </button>
              </div>
              {DATA_LENS_LIST.map((lensId: DataLensType) => {
                const meta = DATA_LENS_META[lensId];
                const isSel = activeDataLens === lensId;
                return (
                  <button
                    key={lensId}
                    type="button"
                    role="menuitemradio"
                    aria-checked={isSel}
                    onClick={() => {
                      proceduralAudio.playTaptic('selection');
                      setActiveDataLens(lensId);
                      setShowLensMenu(false);
                    }}
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      gap: '8px',
                      padding: '7px 10px',
                      borderRadius: '10px',
                      border: isSel ? '1px solid #072D59' : '1px solid transparent',
                      background: isSel ? '#FC8296' : 'rgba(211, 239, 250, 0.06)',
                      color: isSel ? '#072D59' : '#D3EFFA',
                      fontSize: '11.5px',
                      fontWeight: isSel ? 800 : 600,
                      cursor: 'pointer',
                      textAlign: 'left',
                    }}
                  >
                    <span>{meta.label}</span>
                    {meta.legend.length > 0 && (
                      <span style={{ display: 'inline-flex', gap: '3px', flexShrink: 0 }}>
                        {meta.legend.map((stop) => (
                          <span
                            key={stop.label}
                            style={{
                              width: '8px',
                              height: '8px',
                              borderRadius: '9999px',
                              background: stop.color,
                              border: '1px solid rgba(7, 26, 56, 0.35)',
                            }}
                          />
                        ))}
                      </span>
                    )}
                  </button>
                );
              })}
            </motion.div>
          )}
        </AnimatePresence>

        {/* Quick 3-Choice Weather Popover (Rendered outside capsule so overflow:hidden never clips) */}
        <AnimatePresence>
          {showWeatherMenu && (
            <motion.div
              className="arscity-hud-panel"
              initial={{ opacity: 0, scale: 0.92, y: -6 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.92, y: -6 }}
              transition={SPRING_SHEET}
              style={{
                position: 'absolute',
                top: '48px',
                left: `${weatherMenuLeft}px`,
                transform: 'translateX(-50%)',
                transformOrigin: 'top center',
                background: 'rgba(7, 22, 46, 0.94)',
                backdropFilter: 'blur(18px) saturate(165%)',
                WebkitBackdropFilter: 'blur(18px) saturate(165%)',
                border: '1px solid rgba(211, 239, 250, 0.18)',
                borderRadius: '16px',
                boxShadow: '0 14px 36px rgba(3, 10, 24, 0.48)',
                padding: '10px',
                display: 'flex',
                flexDirection: 'column',
                gap: '6px',
                zIndex: 'var(--z-hud-popover)' as any
              }}
            >
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '0 2px 2px 2px' }}>
                <span style={{ fontSize: '10px', fontWeight: 700, color: '#D3EFFA', textTransform: 'uppercase', letterSpacing: '0.04em' }}>
                  Cuaca & Langit
                </span>
                <button
                  type="button"
                  onClick={() => setShowWeatherMenu(false)}
                  style={{ background: 'none', border: 'none', color: 'rgba(211, 239, 250, 0.78)', cursor: 'pointer', padding: 0, display: 'inline-flex', alignItems: 'center' }}
                  aria-label="Tutup Menu Cuaca"
                >
                  <X size={13} />
                </button>
              </div>
              <div style={{ display: 'flex', gap: '4px' }}>
                {weatherOptions.map((opt) => {
                  const OptIcon = opt.icon;
                  const isSel = weather === opt.id;
                  return (
                    <motion.button
                      key={opt.id}
                      onClick={() => {
                        handleWeatherChange(opt.id);
                        setShowWeatherMenu(false);
                      }}
                      onPointerDown={() => proceduralAudio.playTaptic('selection')}
                      whileTap={{ scale: 0.95 }}
                      whileHover={{ scale: 1.02 }}
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        gap: '5px',
                        padding: '6px 10px',
                        borderRadius: '9999px',
                        background: isSel ? 'var(--accent)' : 'var(--fill-control)',
                        border: isSel ? '1px solid var(--accent)' : '1px solid var(--separator)',
                        boxShadow: isSel ? 'var(--shadow-accent)' : 'none',
                        color: isSel ? 'var(--on-accent)' : 'var(--label)',
                        fontSize: '11px',
                        fontWeight: isSel ? 700 : 500,
                        cursor: 'pointer',
                        whiteSpace: 'nowrap'
                      }}
                    >
                      <OptIcon size={13} style={{ color: isSel ? 'var(--on-accent)' : 'currentColor' }} />
                      <span>{opt.label}</span>
                    </motion.button>
                  );
                })}
              </div>

              <div style={{ marginTop: '6px', paddingTop: '2px' }}>
                <div style={{ fontSize: '9px', fontWeight: 600, color: 'var(--label-secondary)', marginBottom: '4px', textTransform: 'uppercase', letterSpacing: '0.04em', fontFamily: 'var(--font-mono)' }}>
                  Kerapatan Awan
                </div>
                <div
                  role="radiogroup"
                  aria-label="Kerapatan Awan"
                  style={{ display: 'flex', gap: '3px', background: 'var(--fill-control)', border: 'none', padding: '2px', borderRadius: '8px' }}
                >
                  {cloudDensityOptions.map((opt) => {
                    const isSel = cloudDensityMode === opt.id;
                    return (
                      <motion.button
                        key={opt.id}
                        type="button"
                        role="radio"
                        aria-checked={isSel}
                        onClick={() => {
                          setCloudDensityMode(opt.id);
                          proceduralAudio.playTaptic('selection');
                        }}
                        whileTap={{ scale: 0.95 }}
                        whileHover={{ scale: 1.02 }}
                        style={{
                          flex: 1,
                          padding: '4px 6px',
                          borderRadius: '5px',
                          background: isSel ? '#FC8296' : 'transparent',
                          border: 'none',
                          color: isSel ? '#072D59' : 'var(--label)',
                          fontSize: '10px',
                          fontWeight: isSel ? 700 : 500,
                          cursor: 'pointer',
                          textAlign: 'center',
                          whiteSpace: 'nowrap'
                        }}
                        title={`Kerapatan awan langit: ${opt.label}`}
                      >
                        {opt.label}
                      </motion.button>
                    );
                  })}
                </div>
              </div>

              <div style={{ marginTop: '4px', display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '8px' }}>
                <motion.button
                  type="button"
                  onClick={() => {
                    const willEnable = !rainbowPreview;
                    toggleRainbowPreview();
                    proceduralAudio.playTaptic('selection');
                    if (willEnable && (timeOfDay < 5.5 || timeOfDay > 18.0)) {
                      showSnackbar({
                        variant: 'info',
                        title: 'Pratinjau Pelangi Aktif',
                        detail: 'Geser waktu ke pagi atau sore (06:00–17:45 WIB) untuk melihat pelangi',
                        groupKey: 'rainbow_hint'
                      });
                    }
                  }}
                  whileTap={{ scale: 0.95 }}
                  whileHover={{ scale: 1.02 }}
                  aria-pressed={rainbowPreview}
                  aria-label="Pratinjau Pelangi Ganda"
                  className={`arscity-hud-btn${rainbowPreview ? ' active' : ''}`}
                  style={{
                    flex: 1,
                    padding: '6px 10px',
                    borderRadius: '10px',
                    fontSize: '10.5px',
                    fontWeight: rainbowPreview ? 800 : 600,
                    cursor: 'pointer'
                  }}
                  title="Tampilkan pratinjau pelangi ganda tipis (otomatis muncul seusai hujan)"
                >
                  <Rainbow size={13} strokeWidth={2.2} />
                  <span>Pelangi</span>
                  <span style={{ fontFamily: 'var(--font-mono)', fontSize: '9.5px', opacity: 0.85 }}>
                    {rainbowPreview ? 'Aktif' : 'Otomatis'}
                  </span>
                </motion.button>
              </div>

              <div style={{ marginTop: '6px', paddingTop: '2px' }}>
                <div style={{ fontSize: '9px', fontWeight: 600, color: 'var(--label-secondary)', marginBottom: '4px', textTransform: 'uppercase', letterSpacing: '0.04em', fontFamily: 'var(--font-mono)' }}>
                  Musim Surya & Deklinasi
                </div>
                <div style={{ display: 'flex', gap: '3px', background: 'var(--fill-control)', border: 'none', padding: '2px', borderRadius: '8px' }}>
                  {(['equinox_mar', 'solstice_jun', 'solstice_dec'] as SolarSeason[]).map((s) => {
                    const info = SOLAR_SEASONS[s];
                    const isSel = solarSeason === s;
                    return (
                      <motion.button
                        key={s}
                        onClick={() => {
                          setSolarSeason(s);
                          setShowWeatherMenu(false);
                        }}
                        onPointerDown={() => proceduralAudio.playTaptic('selection')}
                        whileTap={{ scale: 0.95 }}
                        whileHover={{ scale: 1.02 }}
                        style={{
                          flex: 1,
                          padding: '4px 8px',
                          borderRadius: '5px',
                          background: isSel ? 'var(--accent)' : 'transparent',
                          border: 'none',
                          color: isSel ? 'var(--on-accent)' : 'var(--label)',
                          fontSize: '10px',
                          fontWeight: isSel ? 700 : 500,
                          fontFamily: 'var(--font-mono)',
                          cursor: 'pointer',
                          textAlign: 'center',
                          whiteSpace: 'nowrap'
                        }}
                        title={info.description}
                      >
                        {info.shortLabel}
                      </motion.button>
                    );
                  })}
                </div>
              </div>
            </motion.div>
          )}
        </AnimatePresence>

        {/* Menu Popover "Kontrol Cepat" dengan Apple Sheet Spring */}
        <AnimatePresence>
          {showUtilityMenu && (
            <motion.div
              className="arscity-hud-panel"
              initial={{ opacity: 0, scale: 0.92, y: -8 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.92, y: -8 }}
              transition={SPRING_SHEET}
              style={{
                position: 'absolute',
                top: '48px',
                right: '0',
                width: '270px',
                transformOrigin: 'top right',
                background: 'rgba(7, 22, 46, 0.92)',
                backdropFilter: 'blur(18px) saturate(165%)',
                WebkitBackdropFilter: 'blur(18px) saturate(165%)',
                border: '1px solid rgba(211, 239, 250, 0.16)',
                borderRadius: '16px',
                boxShadow: '0 16px 40px rgba(3, 10, 24, 0.50)',
                padding: '14px',
                display: 'flex',
                flexDirection: 'column',
                gap: '12px',
                zIndex: 'var(--z-hud-popover)' as any
              }}
            >
              {/* Header Popover */}
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', paddingBottom: '2px' }}>
                <span style={{ fontSize: '11px', fontWeight: 700, color: 'var(--label)', textTransform: 'uppercase', letterSpacing: '0.04em' }}>
                  Kontrol Cepat
                </span>
                <button
                  onClick={() => setShowUtilityMenu(false)}
                  style={{ background: 'none', border: 'none', color: 'var(--label-secondary)', cursor: 'pointer', padding: 0 }}
                  aria-label="Tutup Kontrol Cepat"
                >
                  <X size={14} />
                </button>
              </div>

              {/* Slider Waktu (khusus saat layar sempit / collapsed) */}
              {isNarrowScreen && (
                <div style={{ display: 'flex', flexDirection: 'column', gap: '6px', paddingBottom: '4px', borderBottom: '1px solid var(--separator)' }}>
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                    <span style={{ fontSize: '11px', color: 'var(--label)', fontWeight: 600, display: 'flex', alignItems: 'center', gap: '5px' }}>
                      <Sun size={13} style={{ color: '#F59E0B' }} />
                      Waktu Matahari:
                    </span>
                    <span className="font-mono tabular-nums" style={{ fontSize: '11px', color: 'var(--label)', fontWeight: 600 }}>
                      {formatTime(timeOfDay)}
                    </span>
                  </div>
                  <input
                    type="range"
                    min="5.0"
                    max="20.0"
                    step="0.05"
                    value={timeOfDay}
                    onChange={(e) => handleTimeSliderChange(parseFloat(e.target.value))}
                    onPointerDown={() => {
                      proceduralAudio.playTaptic('light');
                      engine?.setUIInteractionActive(true);
                      engine?.sunPathVisualizer?.setVisible(true);
                    }}
                    onPointerUp={() => {
                      engine?.setUIInteractionActive(false);
                      setTimeout(() => {
                        engine?.sunPathVisualizer?.setVisible(false);
                      }, 2000);
                    }}
                    aria-label="Pengatur Waktu Matahari Popover"
                    style={{
                      width: '100%',
                      height: '4px',
                      borderRadius: '9999px',
                      accentColor: 'var(--accent)',
                      background: 'var(--fill-control)',
                      cursor: 'pointer',
                      margin: 0
                    }}
                  />
                </div>
              )}

              {/* Kontrol Grid Spasial */}
              <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                  <span style={{ fontSize: '11px', color: 'var(--label)', fontWeight: 600, display: 'flex', alignItems: 'center', gap: '5px' }}>
                    <Grid size={13} style={{ color: 'var(--accent)' }} />
                    Snap Grid:
                  </span>
                  <div style={{ display: 'flex', gap: '5px' }}>
                    {[1, 5, 10].map((step) => {
                      const isSel = gridSnap === step;
                      return (
                        <button
                          key={step}
                          onClick={() => setGridSnap(step)}
                          style={{
                            padding: '4px 10px',
                            borderRadius: '12px',
                            background: isSel ? 'var(--accent-subtle)' : 'var(--fill-control)',
                            border: 'none',
                            color: isSel ? 'var(--accent)' : 'var(--label)',
                            fontSize: '11px',
                            fontWeight: isSel ? 700 : 500,
                            cursor: 'pointer',
                            boxShadow: '0 2px 8px rgba(15, 23, 42, 0.06)'
                          }}
                        >
                          {step}m
                        </button>
                      );
                    })}
                  </div>
                </div>

                {/* Toggle Garis Grid */}
                <button
                  onClick={toggleGridVisible}
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    padding: '8px 12px',
                    borderRadius: '12px',
                    background: 'var(--fill-control)',
                    border: 'none',
                    color: 'var(--label)',
                    fontSize: '11px',
                    fontWeight: 500,
                    cursor: 'pointer',
                    boxShadow: '0 2px 8px rgba(15, 23, 42, 0.06)'
                  }}
                >
                  <span>Tampilkan Garis Grid</span>
                  <span style={{ color: gridVisible ? 'var(--accent)' : 'var(--label-tertiary)', fontWeight: 700 }}>
                    {gridVisible ? 'Aktif' : 'Mati'}
                  </span>
                </button>

                <button
                  onClick={toggleStudioMode}
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    padding: '8px 12px',
                    borderRadius: '12px',
                    background: isStudioMode ? 'var(--accent-subtle)' : 'var(--fill-control)',
                    border: 'none',
                    color: 'var(--label)',
                    fontSize: '11px',
                    fontWeight: 500,
                    cursor: 'pointer',
                    boxShadow: '0 2px 8px rgba(15, 23, 42, 0.06)'
                  }}
                >
                  <span>Mode Studio (Potongan X/Z)</span>
                  <span style={{ color: isStudioMode ? 'var(--accent)' : 'var(--label-tertiary)', fontWeight: 700 }}>
                    {isStudioMode ? 'Aktif' : 'Mati'}
                  </span>
                </button>

                <button
                  onClick={toggleShowFps}
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    padding: '8px 12px',
                    borderRadius: '12px',
                    background: 'var(--fill-control)',
                    border: 'none',
                    color: 'var(--label)',
                    fontSize: '11px',
                    fontWeight: 500,
                    cursor: 'pointer',
                    boxShadow: '0 2px 8px rgba(15, 23, 42, 0.06)'
                  }}
                >
                  <span>Tampilkan FPS</span>
                  <span style={{ color: showFps ? 'var(--accent)' : 'var(--label-tertiary)', fontWeight: 700 }}>
                    {showFps ? 'Aktif' : 'Mati'}
                  </span>
                </button>

                <button
                  onClick={toggleShowLODOverlay}
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    padding: '8px 12px',
                    borderRadius: '12px',
                    background: 'var(--fill-control)',
                    border: 'none',
                    color: 'var(--label)',
                    fontSize: '11px',
                    fontWeight: 500,
                    cursor: 'pointer',
                    boxShadow: '0 2px 8px rgba(15, 23, 42, 0.06)'
                  }}
                >
                  <span>Overlay Telemetri LOD</span>
                  <span style={{ color: showLODOverlay ? 'var(--accent)' : 'var(--label-tertiary)', fontWeight: 700 }}>
                    {showLODOverlay ? 'Aktif' : 'Mati'}
                  </span>
                </button>

                <button
                  onClick={toggleShowPerformanceProfiler}
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    padding: '8px 12px',
                    borderRadius: '12px',
                    background: 'var(--fill-control)',
                    border: 'none',
                    color: 'var(--label)',
                    fontSize: '11px',
                    fontWeight: 500,
                    cursor: 'pointer',
                    boxShadow: '0 2px 8px rgba(15, 23, 42, 0.06)'
                  }}
                >
                  <span>Profiler Performa (ABI 560)</span>
                  <span style={{ color: showPerformanceProfiler ? 'var(--accent)' : 'var(--label-tertiary)', fontWeight: 700 }}>
                    {showPerformanceProfiler ? 'Aktif' : 'Mati'}
                  </span>
                </button>
              </div>

              {/* Acara Kota Cepat: Car Free Day (06:00-09:00) & Pasar Malam (18:30-22:30) */}
              <div style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
                <span style={{ fontSize: '10px', fontWeight: 700, color: 'var(--label-secondary)', textTransform: 'uppercase', letterSpacing: '0.04em' }}>
                  Acara Kota Nusantara
                </span>
                <div style={{ display: 'flex', gap: '6px' }}>
                  <button
                    type="button"
                    onClick={() => {
                      proceduralAudio.playTaptic('selection');
                      toggleCarFreeDay();
                    }}
                    title="Car Free Day (otomatis 06:00-09:00 atau manual)"
                    style={{
                      flex: 1,
                      display: 'inline-flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      gap: '5px',
                      padding: '7px 8px',
                      borderRadius: '10px',
                      border: carFreeDayActive ? '1.5px solid #072D59' : '1px solid var(--border)',
                      background: carFreeDayActive ? '#FC8296' : 'var(--fill-control)',
                      color: carFreeDayActive ? '#072D59' : 'var(--label)',
                      fontSize: '10.5px',
                      fontWeight: carFreeDayActive ? 800 : 600,
                      cursor: 'pointer',
                    }}
                  >
                    <Footprints size={12} />
                    <span>Car Free Day</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      proceduralAudio.playTaptic('selection');
                      togglePasarMalam();
                    }}
                    title="Pasar Malam & Kuliner (otomatis 18:30-22:30 atau manual)"
                    className={`arscity-hud-btn${pasarMalamActive ? ' active' : ''}`}
                    style={{
                      flex: 1,
                      padding: '7px 8px',
                      borderRadius: '10px',
                      fontSize: '10.5px',
                    }}
                  >
                    <Sparkles size={12} />
                    <span>Pasar Malam</span>
                  </button>
                </div>
              </div>

              {/* Kontrol Sudut Pandang Kamera */}
              <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
                <div style={{ display: 'flex', gap: '8px' }}>
                  <button
                    onClick={toggleTopDown}
                    style={{
                      flex: 1,
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      gap: '5px',
                      padding: '8px 10px',
                      borderRadius: '12px',
                      background: isTopDown ? 'var(--accent-subtle)' : 'var(--fill-control)',
                      border: 'none',
                      color: isTopDown ? 'var(--accent)' : 'var(--label)',
                      fontSize: '11px',
                      fontWeight: 500,
                      cursor: 'pointer',
                      boxShadow: '0 2px 8px rgba(15, 23, 42, 0.06)'
                    }}
                    title="Ganti Sudut Pandang 2D Tegak Lurus / 3D Isometrik"
                  >
                    <Compass size={13} style={{ color: 'var(--accent)' }} />
                    <span>{isTopDown ? 'Mode 2D' : 'Mode 3D'}</span>
                  </button>

                  <button
                    onClick={() => {
                      engine?.cameraController.resetCamera();
                      setShowUtilityMenu(false);
                    }}
                    style={{
                      flex: 1,
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      gap: '5px',
                      padding: '8px 10px',
                      borderRadius: '12px',
                      background: 'var(--fill-control)',
                      border: 'none',
                      color: 'var(--label)',
                      fontSize: '11px',
                      fontWeight: 500,
                      cursor: 'pointer',
                      boxShadow: '0 2px 8px rgba(15, 23, 42, 0.06)'
                    }}
                    title="Reset Posisi Kamera ke Pusat Kota"
                  >
                    <RotateCcw size={13} style={{ color: 'var(--icon)' }} />
                    <span>Reset Kamera</span>
                  </button>
                </div>
              </div>
            </motion.div>
          )}
        </AnimatePresence>
      </header>
    </>
  );
});
