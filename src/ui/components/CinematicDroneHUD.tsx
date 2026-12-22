import React, { useEffect, useState } from 'react';
import {
  Video,
  Camera,
  Play,
  Pause,
  Square,
  Plus,
  Trash2,
  Eye,
  EyeOff,
  Compass,
  Car,
  Film,
  Sun,
  Sliders,
  X,
  RotateCw,
} from 'lucide-react';
import { useUIStore } from '../state/useUIStore';
import {
  DSLR_LENS_MAP,
  type DslrLensType,
  type CinematicPresetType,
} from '../../core/engine/CinematicDroneController';
import { proceduralAudio } from '../../audio/ProceduralAudio';
import { showSnackbar } from '../state/useSnackbarStore';

export const CINEMATIC_PRESETS: ReadonlyArray<{
  id: CinematicPresetType;
  label: string;
  desc: string;
}> = [
  { id: 'landmark_tour', label: 'Tur Landmark', desc: 'Terbang sinematik melintasi bangunan utama' },
  { id: 'cinematic_orbit', label: 'Orbit Sinematik', desc: 'Sapuan melingkar 360 derajat kawasan kota' },
  { id: 'vehicle_chase', label: 'Vehicle Chase Cam', desc: 'Ikuti kendaraan aktif secara real-time' },
];

export const CINEMATIC_LENS_OPTIONS: readonly DslrLensType[] = ['24mm', '35mm', '50mm', '85mm'];

export const CinematicDroneHUD: React.FC = () => {
  const engine = useUIStore((s) => s.engine);
  const cameraMode = useUIStore((s) => s.cameraMode);
  const setCameraMode = useUIStore((s) => s.setCameraMode);
  const timeOfDay = useUIStore((s) => s.timeOfDay);
  const setTimeOfDay = useUIStore((s) => s.setTimeOfDay);
  const dslrLens = useUIStore((s) => s.dslrLens);
  const setDslrLens = useUIStore((s) => s.setDslrLens);
  const isRecordingVideo = useUIStore((s) => s.isRecordingVideo);
  const recordingSeconds = useUIStore((s) => s.recordingSeconds);
  const startVideoRecording = useUIStore((s) => s.startVideoRecording);
  const stopVideoRecording = useUIStore((s) => s.stopVideoRecording);
  const captureDslrPhoto = useUIStore((s) => s.captureDslrPhoto);

  const [hudHidden, setHudHidden] = useState<boolean>(false);
  const [letterbox239, setLetterbox239] = useState<boolean>(false);
  const [droneSpeed, setDroneSpeed] = useState<number>(() => engine?.cameraController?.droneSpeed ?? 12);
  const [droneDamping, setDroneDamping] = useState<number>(() => engine?.cameraController?.droneInertiaDamping ?? 12);
  const [timelineProgress, setTimelineProgress] = useState<number>(0);
  const [activePreset, setActivePreset] = useState<CinematicPresetType | null>(null);
  const [isPlayingTour, setIsPlayingTour] = useState<boolean>(false);
  const [isPaused, setIsPaused] = useState<boolean>(false);
  const [kfRevision, setKfRevision] = useState<number>(0);

  const isDroneActive = cameraMode === 'cinematic_drone' || cameraMode === 'drone';

  const handleExitToOrbit = () => {
    proceduralAudio.playTaptic('medium');
    setHudHidden(false);
    setLetterbox239(false);
    setActivePreset(null);
    setIsPlayingTour(false);
    if (engine && typeof engine.exitCinematicDroneToOrbit === 'function') {
      engine.exitCinematicDroneToOrbit();
    } else {
      engine?.cinematicDroneController?.stopTour();
      engine?.cinematicDroneController?.stopVideoRecording();
      setCameraMode('orbit');
    }
  };

  // Global keyboard shortcuts while in Cinematic Drone mode:
  // 1x Esc ALWAYS exits immediately to Orbit (even when HUD is hidden with [H])!
  useEffect(() => {
    if (!isDroneActive) return;

    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement)?.tagName === 'INPUT' || (e.target as HTMLElement)?.tagName === 'TEXTAREA') {
        return;
      }
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        handleExitToOrbit();
      } else if (!e.ctrlKey && !e.metaKey && !e.altKey && e.key.toLowerCase() === 'h') {
        e.preventDefault();
        setHudHidden((prev) => !prev);
      }
    };

    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [isDroneActive, engine]);

  // Subscribe to CinematicDroneController progress/state updates
  useEffect(() => {
    if (!isDroneActive || !engine?.cinematicDroneController) return;
    const ctrl = engine.cinematicDroneController;
    const prev = ctrl.onStateChanged;
    ctrl.onStateChanged = (st) => {
      setTimelineProgress(st.progress);
      setIsPlayingTour(st.isActive);
      setIsPaused(st.isPaused);
      setActivePreset(st.activePreset ?? null);
      prev?.(st);
    };
    return () => {
      ctrl.onStateChanged = prev;
    };
  }, [isDroneActive, engine]);

  if (!isDroneActive) {
    return null;
  }

  const keyframes = engine?.cinematicDroneController?.getKeyframes?.() ?? [];

  const handleSpeedChange = (val: number) => {
    setDroneSpeed(val);
    engine?.cameraController?.setDroneSpeed?.(val);
  };

  const handleDampingChange = (val: number) => {
    setDroneDamping(val);
    engine?.cameraController?.setDroneInertiaDamping?.(val);
  };

  const handleAddKeyframe = () => {
    if (!engine?.cinematicDroneController) return;
    proceduralAudio.playTaptic('selection');
    engine.cinematicDroneController.addKeyframe(`Titik ${keyframes.length + 1}`, timeOfDay);
    setKfRevision((v) => v + 1);
  };

  const handleRemoveKeyframe = (id: string) => {
    if (!engine?.cinematicDroneController) return;
    proceduralAudio.playTaptic('light');
    engine.cinematicDroneController.removeKeyframe(id);
    setKfRevision((v) => v + 1);
  };

  const handleScrub = (val: number) => {
    setTimelineProgress(val);
    engine?.cinematicDroneController?.scrubCustomTour?.(val);
  };

  const handlePlayCustomTimeline = () => {
    if (!engine?.cinematicDroneController) return;
    proceduralAudio.playTaptic('medium');
    if (isPlayingTour && engine.cinematicDroneController.subMode === 'custom_tour') {
      engine.cinematicDroneController.togglePause();
      return;
    }
    const ok = engine.cinematicDroneController.startCustomTour(24);
    if (!ok) {
      showSnackbar({
        variant: 'info',
        title: 'Tambahkan Minimal 2 Keyframe',
        detail: 'Terbang ke posisi kamera lalu klik "+ Titik" minimal 2 kali untuk memutar timeline.',
        groupKey: 'cinematic_kf_hint',
      });
    }
  };

  const handleTriggerPreset = (preset: CinematicPresetType) => {
    const ctrl = engine?.cinematicDroneController;
    if (!ctrl) return;
    proceduralAudio.playTaptic('medium');
    if (activePreset === preset && isPlayingTour) {
      ctrl.stopTour();
      setActivePreset(null);
      setIsPlayingTour(false);
      return;
    }
    if (preset === 'landmark_tour') {
      ctrl.startTour();
    } else if (preset === 'cinematic_orbit') {
      ctrl.startCinematicOrbit(undefined, 75, 26, 32);
    } else if (preset === 'vehicle_chase') {
      ctrl.startVehicleChaseCam();
    }
    setActivePreset(preset);
    setIsPlayingTour(true);
  };

  const formatTimeWib = (h: number): string => {
    const hh = Math.floor(h);
    const mm = Math.floor((h - hh) * 60);
    return `${hh.toString().padStart(2, '0')}:${mm.toString().padStart(2, '0')} WIB`;
  };

  const formatRecTime = (sec: number): string => {
    const m = Math.floor(sec / 60);
    const s = sec % 60;
    return `${m.toString().padStart(2, '0')}:${s.toString().padStart(2, '0')}`;
  };

  return (
    <div
      id="cinematic-director-hud"
      data-cinematic-hud="true"
      data-kf-rev={kfRevision}
      style={{
        position: 'fixed',
        inset: 0,
        zIndex: 60,
        pointerEvents: 'none',
        fontFamily: '"Plus Jakarta Sans", sans-serif',
        userSelect: 'none',
      }}
    >
      {/* 2.39:1 Anamorphic Cinema Letterbox Bars */}
      {letterbox239 && (
        <>
          <div
            data-letterbox="top"
            style={{
              position: 'fixed',
              top: 0,
              left: 0,
              right: 0,
              height: 'max(44px, calc((100vh - (100vw / 2.39)) / 2))',
              background: '#040B16',
              pointerEvents: 'none',
              zIndex: 61,
            }}
          />
          <div
            data-letterbox="bottom"
            style={{
              position: 'fixed',
              bottom: 0,
              left: 0,
              right: 0,
              height: 'max(44px, calc((100vh - (100vw / 2.39)) / 2))',
              background: '#040B16',
              pointerEvents: 'none',
              zIndex: 61,
            }}
          />
        </>
      )}

      {/* Permanent Top-Right Escape Bar (ALWAYS visible or minimal when [H] hidden so user is NEVER trapped) */}
      <div
        style={{
          position: 'fixed',
          top: '16px',
          right: '16px',
          display: 'flex',
          alignItems: 'center',
          gap: '8px',
          zIndex: 65,
          pointerEvents: 'auto',
        }}
      >
        {isRecordingVideo && (
          <div
            className="arscity-hud-panel font-mono"
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: '6px',
              padding: '6px 12px',
              borderRadius: '9999px',
              color: '#FC8296',
              fontSize: '11px',
              fontWeight: 800,
              border: '1px solid rgba(252, 130, 150, 0.5)',
            }}
          >
            <span style={{ width: '8px', height: '8px', borderRadius: '50%', background: '#FC8296' }} />
            <span>REC {formatRecTime(recordingSeconds)}</span>
          </div>
        )}

        <button
          type="button"
          aria-label={hudHidden ? 'Tampilkan HUD Sutradara' : 'Sembunyikan HUD Sutradara'}
          onClick={() => {
            proceduralAudio.playTaptic('light');
            setHudHidden((v) => !v);
          }}
          className="arscity-hud-panel"
          style={{
            display: 'inline-flex',
            alignItems: 'center',
            gap: '6px',
            padding: '7px 12px',
            borderRadius: '9999px',
            color: '#D3EFFA',
            fontSize: '11.5px',
            fontWeight: 700,
            cursor: 'pointer',
          }}
          title="Sembunyikan / Tampilkan antarmuka [H]"
        >
          {hudHidden ? <Eye size={14} /> : <EyeOff size={14} />}
          <span>{hudHidden ? 'Tampilkan HUD [H]' : 'Sembunyikan [H]'}</span>
        </button>

        <button
          type="button"
          aria-label="Keluar ke Orbit"
          onClick={handleExitToOrbit}
          style={{
            display: 'inline-flex',
            alignItems: 'center',
            gap: '6px',
            padding: '7px 14px',
            borderRadius: '9999px',
            background: '#FC8296',
            color: '#072D59',
            border: '1.5px solid #072D59',
            fontSize: '12px',
            fontWeight: 800,
            cursor: 'pointer',
          }}
          title="Keluar langsung dari Mode Drone ke 3D Orbit [Esc]"
        >
          <X size={14} strokeWidth={2.5} />
          <span>Keluar ke Orbit [Esc]</span>
        </button>
      </div>

      {/* Full Cinematic Director Studio Controls (Hidden cleanly when [H] is active) */}
      {!hudHidden && (
        <>
          {/* Top-Left Studio Badge + 3 Instant Presets + Letterbox 2.39:1 */}
          <div
            className="arscity-hud-panel"
            style={{
              position: 'fixed',
              top: '16px',
              left: '16px',
              zIndex: 64,
              pointerEvents: 'auto',
              borderRadius: '18px',
              padding: '10px 14px',
              display: 'flex',
              flexDirection: 'column',
              gap: '8px',
              maxWidth: 'min(480px, calc(100vw - 340px))',
              color: '#D3EFFA',
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '10px' }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                <Film size={15} style={{ color: '#FC8296' }} />
                <span style={{ fontSize: '12px', fontWeight: 800 }}>Cinematic Director Studio</span>
              </div>
              <span className="font-mono" style={{ fontSize: '10px', opacity: 0.78 }}>
                WASD Terbang • Q/E Turun/Naik • Drag Putar
              </span>
            </div>

            <div style={{ display: 'flex', alignItems: 'center', gap: '6px', flexWrap: 'wrap' }}>
              {CINEMATIC_PRESETS.map((preset) => {
                const isSel = activePreset === preset.id && isPlayingTour;
                const Icon =
                  preset.id === 'landmark_tour'
                    ? Compass
                    : preset.id === 'cinematic_orbit'
                      ? RotateCw
                      : Car;
                return (
                  <button
                    key={preset.id}
                    type="button"
                    onClick={() => handleTriggerPreset(preset.id)}
                    style={{
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: '5px',
                      padding: '5px 10px',
                      borderRadius: '9999px',
                      border: isSel ? '1px solid #072D59' : '1px solid rgba(211, 239, 250, 0.18)',
                      background: isSel ? '#FC8296' : 'rgba(211, 239, 250, 0.08)',
                      color: isSel ? '#072D59' : '#D3EFFA',
                      fontSize: '11px',
                      fontWeight: 700,
                      cursor: 'pointer',
                    }}
                    title={preset.desc}
                  >
                    <Icon size={12} />
                    <span>{preset.label}</span>
                  </button>
                );
              })}

              <button
                type="button"
                aria-pressed={letterbox239}
                onClick={() => {
                  proceduralAudio.playTaptic('selection');
                  setLetterbox239((v) => !v);
                }}
                style={{
                  padding: '5px 10px',
                  borderRadius: '9999px',
                  border: letterbox239 ? '1px solid #072D59' : '1px solid rgba(211, 239, 250, 0.18)',
                  background: letterbox239 ? '#FC8296' : 'rgba(211, 239, 250, 0.08)',
                  color: letterbox239 ? '#072D59' : '#D3EFFA',
                  fontSize: '11px',
                  fontWeight: 700,
                  cursor: 'pointer',
                }}
                title="Aktifkan bingkai sinema anamorfik 2.39:1"
              >
                Letterbox 2.39:1
              </button>
            </div>
          </div>

          {/* Bottom Director Dock: Flight Dynamics, Optics, Solar Timelapse, Keyframe Timeline & Capture */}
          <div
            className="arscity-hud-panel"
            style={{
              position: 'fixed',
              bottom: '18px',
              left: '50%',
              transform: 'translateX(-50%)',
              width: 'min(920px, calc(100vw - 32px))',
              zIndex: 64,
              pointerEvents: 'auto',
              borderRadius: '20px',
              padding: '12px 16px',
              display: 'flex',
              flexDirection: 'column',
              gap: '10px',
              color: '#D3EFFA',
            }}
          >
            {/* Row 1: Flight Sliders + 24-85mm Lens + Solar Time + Capture */}
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '12px', flexWrap: 'wrap' }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: '12px', flexWrap: 'wrap' }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                  <Sliders size={13} style={{ color: '#FC8296' }} />
                  <span className="font-mono" style={{ fontSize: '10.5px', fontWeight: 700 }}>
                    Kecepatan {Math.round(droneSpeed)} m/s
                  </span>
                  <input
                    type="range"
                    aria-label="Kecepatan Terbang Drone"
                    min={2}
                    max={45}
                    step={1}
                    value={droneSpeed}
                    onChange={(e) => handleSpeedChange(Number(e.target.value))}
                    style={{ width: '74px', accentColor: '#FC8296', cursor: 'pointer' }}
                  />
                </div>

                <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                  <span className="font-mono" style={{ fontSize: '10.5px', fontWeight: 700 }}>
                    Inersia {Math.round(droneDamping)}
                  </span>
                  <input
                    type="range"
                    aria-label="Redaman Inersia Drone"
                    min={2}
                    max={20}
                    step={1}
                    value={droneDamping}
                    onChange={(e) => handleDampingChange(Number(e.target.value))}
                    style={{ width: '68px', accentColor: '#FC8296', cursor: 'pointer' }}
                  />
                </div>

                <div style={{ display: 'flex', alignItems: 'center', gap: '4px' }}>
                  {CINEMATIC_LENS_OPTIONS.map((lens) => {
                    const isSel = dslrLens === lens;
                    return (
                      <button
                        key={lens}
                        type="button"
                        onClick={() => {
                          proceduralAudio.playTaptic('selection');
                          setDslrLens(lens);
                        }}
                        className="font-mono"
                        style={{
                          padding: '4px 8px',
                          borderRadius: '9999px',
                          border: isSel ? '1px solid #072D59' : '1px solid rgba(211, 239, 250, 0.16)',
                          background: isSel ? '#FC8296' : 'rgba(211, 239, 250, 0.08)',
                          color: isSel ? '#072D59' : '#D3EFFA',
                          fontSize: '10.5px',
                          fontWeight: 700,
                          cursor: 'pointer',
                        }}
                        title={DSLR_LENS_MAP[lens].desc}
                      >
                        {lens}
                      </button>
                    );
                  })}
                </div>

                <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                  <Sun size={13} style={{ color: '#F59E0B' }} />
                  <span className="font-mono" style={{ fontSize: '10.5px', fontWeight: 700, minWidth: '64px' }}>
                    {formatTimeWib(timeOfDay)}
                  </span>
                  <input
                    type="range"
                    aria-label="Timelapse Waktu Matahari"
                    min={5}
                    max={20}
                    step={0.1}
                    value={timeOfDay}
                    onChange={(e) => setTimeOfDay(parseFloat(e.target.value))}
                    style={{ width: '82px', accentColor: '#FC8296', cursor: 'pointer' }}
                  />
                </div>
              </div>

              <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                <button
                  type="button"
                  onClick={() => {
                    proceduralAudio.playTaptic('medium');
                    captureDslrPhoto();
                  }}
                  style={{
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: '5px',
                    padding: '6px 11px',
                    borderRadius: '9999px',
                    border: '1px solid rgba(211, 239, 250, 0.2)',
                    background: 'rgba(211, 239, 250, 0.10)',
                    color: '#D3EFFA',
                    fontSize: '11px',
                    fontWeight: 700,
                    cursor: 'pointer',
                  }}
                >
                  <Camera size={13} />
                  <span>Foto PNG</span>
                </button>

                <button
                  type="button"
                  onClick={() => {
                    proceduralAudio.playTaptic('medium');
                    if (isRecordingVideo) stopVideoRecording();
                    else startVideoRecording();
                  }}
                  style={{
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: '5px',
                    padding: '6px 12px',
                    borderRadius: '9999px',
                    border: '1px solid #072D59',
                    background: isRecordingVideo ? '#FC8296' : '#D3EFFA',
                    color: '#072D59',
                    fontSize: '11px',
                    fontWeight: 800,
                    cursor: 'pointer',
                  }}
                >
                  {isRecordingVideo ? <Square size={12} /> : <Video size={13} />}
                  <span>{isRecordingVideo ? `Stop REC (${formatRecTime(recordingSeconds)})` : 'Rekam 60fps .webm'}</span>
                </button>
              </div>
            </div>

            {/* Row 2: Interactive Keyframe Timeline */}
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: '8px',
                paddingTop: '6px',
                borderTop: '1px solid rgba(211, 239, 250, 0.12)',
                flexWrap: 'wrap',
              }}
            >
              <button
                type="button"
                onClick={handleAddKeyframe}
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: '4px',
                  padding: '5px 10px',
                  borderRadius: '9999px',
                  border: '1px solid #072D59',
                  background: '#FC8296',
                  color: '#072D59',
                  fontSize: '11px',
                  fontWeight: 800,
                  cursor: 'pointer',
                }}
              >
                <Plus size={12} />
                <span>Tambah Keyframe ({keyframes.length})</span>
              </button>

              <button
                type="button"
                onClick={handlePlayCustomTimeline}
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: '4px',
                  padding: '5px 10px',
                  borderRadius: '9999px',
                  border: '1px solid rgba(211, 239, 250, 0.2)',
                  background: 'rgba(211, 239, 250, 0.10)',
                  color: '#D3EFFA',
                  fontSize: '11px',
                  fontWeight: 700,
                  cursor: 'pointer',
                }}
              >
                {isPlayingTour && !isPaused ? <Pause size={12} /> : <Play size={12} />}
                <span>{isPlayingTour && !isPaused ? 'Jeda' : 'Putar Timeline'}</span>
              </button>

              <input
                type="range"
                aria-label="Scrubber Timeline Keyframe"
                min={0}
                max={1}
                step={0.005}
                value={timelineProgress}
                onChange={(e) => handleScrub(parseFloat(e.target.value))}
                style={{ flex: 1, minWidth: '140px', accentColor: '#FC8296', cursor: 'pointer' }}
              />

              <span className="font-mono" style={{ fontSize: '10.5px', fontWeight: 700, minWidth: '38px', textAlign: 'right' }}>
                {Math.round(timelineProgress * 100)}%
              </span>

              {keyframes.length > 0 && (
                <div style={{ display: 'flex', alignItems: 'center', gap: '4px', flexWrap: 'wrap' }}>
                  {keyframes.slice(0, 6).map((kf, idx) => (
                    <span
                      key={kf.id}
                      style={{
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: '4px',
                        padding: '3px 7px',
                        borderRadius: '9999px',
                        background: 'rgba(211, 239, 250, 0.12)',
                        fontSize: '10px',
                        fontWeight: 700,
                      }}
                    >
                      <span className="font-mono">K{idx + 1}</span>
                      <button
                        type="button"
                        aria-label={`Hapus ${kf.name}`}
                        onClick={() => handleRemoveKeyframe(kf.id)}
                        style={{
                          border: 'none',
                          background: 'transparent',
                          color: '#FC8296',
                          cursor: 'pointer',
                          padding: 0,
                          display: 'inline-flex',
                        }}
                      >
                        <Trash2 size={10} />
                      </button>
                    </span>
                  ))}
                </div>
              )}
            </div>
          </div>
        </>
      )}
    </div>
  );
};
