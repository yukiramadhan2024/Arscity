import React, { useEffect, useState } from 'react';
import { useUIStore } from '../state/useUIStore';
import { ScreenshotExporter } from '../../io/ScreenshotExporter';
import {
  PHOTO_MODE_LENSES,
  PhotoLensId,
  CompositionGridMode,
} from '../../core/engine/CameraController';
import type { GeographicAtmospherePreset, CloudDensityMode } from '../../core/engine/LightingSystem';
import type { PresentationMaquetteMode } from '../../core/engine/MaquetteModeController';
import {
  Camera,
  X,
  Grid,
  Sun,
  Cloud,
  CloudRain,
  CloudFog,
  Sunset,
  Sliders,
  Aperture,
  Film,
  Plus,
  Play,
  Box,
  Rainbow,
  FolderOpen,
} from 'lucide-react';
import { proceduralAudio } from '../../audio/ProceduralAudio';
import { getDesktopBridge } from '../../core/desktop/DesktopBridge';
import { showSnackbar } from '../state/useSnackbarStore';

const LENS_ORDER: PhotoLensId[] = ['24mm', '35mm', '50mm', '85mm'];

const COMPOSITION_OPTIONS: { id: CompositionGridMode; label: string }[] = [
  { id: 'none', label: 'Tanpa Garis' },
  { id: 'thirds', label: 'Rule of Thirds' },
  { id: 'diagonals', label: 'Diagonal' },
];

const WEATHER_PRESETS: {
  id: GeographicAtmospherePreset;
  label: string;
  icon: 'sun' | 'sunset' | 'fog' | 'rain';
}[] = [
  { id: 'tropical_sunny', label: 'Cerah', icon: 'sun' },
  { id: 'archipelago_sunset', label: 'Senja', icon: 'sunset' },
  { id: 'highland_mist', label: 'Kabut Gunung', icon: 'fog' },
  { id: 'monsoon_rain', label: 'Hujan', icon: 'rain' },
];

const CLOUD_DENSITY_OPTIONS: { id: CloudDensityMode; label: string }[] = [
  { id: 'auto', label: 'Otomatis' },
  { id: 'clear', label: 'Cerah' },
  { id: 'cloudy', label: 'Berawan' },
  { id: 'overcast', label: 'Mendung' },
];

function formatHourWib(hour: number): string {
  const clamped = Math.max(0, Math.min(23.99, hour));
  const hh = Math.floor(clamped);
  const mm = Math.round((clamped - hh) * 60) % 60;
  return `${hh.toString().padStart(2, '0')}:${mm.toString().padStart(2, '0')} WIB`;
}

export const PhotoModeOverlay: React.FC = () => {
  const {
    engine,
    isPhotoMode,
    setIsPhotoMode,
    cameraMode,
    timeOfDay,
    setTimeOfDay,
    activeAtmospherePreset,
    setAtmospherePreset,
    cloudDensityMode,
    setCloudDensityMode,
    rainbowPreview,
    toggleRainbowPreview,
  } = useUIStore();

  const [activeLens, setActiveLens] = useState<PhotoLensId>('50mm');
  const [gridMode, setGridMode] = useState<CompositionGridMode>('thirds');
  const [exposureEv, setExposureEv] = useState<number>(0.0);
  const [enableDepthVignette, setEnableDepthVignette] = useState<boolean>(false);
  const [isCapturing, setIsCapturing] = useState<boolean>(false);
  const [maquetteMode, setMaquetteMode] = useState<PresentationMaquetteMode>('normal');
  const [isTimelapseActive, setIsTimelapseActive] = useState<boolean>(false);
  const [keyframeCount, setKeyframeCount] = useState<number>(0);
  const [isRecordingWebm, setIsRecordingWebm] = useState<boolean>(false);
  const [lastSavedPhotoPath, setLastSavedPhotoPath] = useState<string | null>(null);
  const desktopBridge = getDesktopBridge();

  // Enter / exit camera optical photo mode with exact FOV, exposure & maquette restoration
  useEffect(() => {
    if (!engine) return;
    if (isPhotoMode) {
      setActiveLens('50mm');
      setExposureEv(0.0);
      setMaquetteMode('normal');
      setIsTimelapseActive(false);
      setKeyframeCount(engine.cinematicDroneController?.customKeyframes?.length || 0);
      engine.cameraController.enterPhotoMode(engine.renderer, '50mm');
      return () => {
        engine.cameraController.exitPhotoMode(engine.renderer);
        engine.setPresentationMaquetteMode?.('normal');
        if (engine.cinematicDroneController?.isRecording) {
          engine.cinematicDroneController.stopVideoRecording?.();
        }
      };
    } else {
      engine.cameraController.exitPhotoMode(engine.renderer);
      engine.setPresentationMaquetteMode?.('normal');
    }
  }, [engine, isPhotoMode]);

  // Smooth 06:00 -> 18:00 WIB shadow timelapse loop
  useEffect(() => {
    if (!isPhotoMode || !isTimelapseActive) return;
    let rafId = 0;
    let lastTs = performance.now();
    const tick = (now: number) => {
      const dt = Math.min(0.1, (now - lastTs) / 1000);
      lastTs = now;
      const cur = useUIStore.getState().timeOfDay;
      let next = cur + dt * 1.4;
      if (next > 18.0 || next < 6.0) next = 6.0;
      setTimeOfDay(next);
      rafId = requestAnimationFrame(tick);
    };
    rafId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafId);
  }, [isPhotoMode, isTimelapseActive, setTimeOfDay]);

  if (!isPhotoMode) return null;

  const handleSelectLens = (lens: PhotoLensId) => {
    setActiveLens(lens);
    engine?.cameraController?.setPhotoLens(lens);
    proceduralAudio.playClick();
  };

  const handleExposureChange = (nextEv: number) => {
    const clamped = Math.max(-1.0, Math.min(1.0, nextEv));
    setExposureEv(clamped);
    engine?.cameraController?.setPhotoExposureEv(clamped, engine.renderer);
  };

  const handleWeatherPreset = (preset: GeographicAtmospherePreset) => {
    setAtmospherePreset(preset);
    proceduralAudio.playClick();
  };

  const handleExitPhotoMode = () => {
    setIsTimelapseActive(false);
    setMaquetteMode('normal');
    engine?.setPresentationMaquetteMode?.('normal');
    if (engine?.cinematicDroneController?.isRecording) {
      engine.cinematicDroneController.stopVideoRecording?.();
      setIsRecordingWebm(false);
    }
    engine?.cameraController?.exitPhotoMode(engine.renderer);
    if (cameraMode === 'first_person' || cameraMode === 'fps') {
      engine?.firstPersonController?.setPhotoModeActive(false);
    }
    setIsPhotoMode(false);
    proceduralAudio.playClick();
  };

  const handleSelectMaquette = (mode: PresentationMaquetteMode) => {
    setMaquetteMode(mode);
    engine?.setPresentationMaquetteMode?.(mode);
    proceduralAudio.playClick();
  };

  const handleAddKeyframe = () => {
    if (!engine?.cinematicDroneController) return;
    engine.cinematicDroneController.addKeyframe(undefined, timeOfDay);
    setKeyframeCount(engine.cinematicDroneController.customKeyframes.length);
    proceduralAudio.playClick();
  };

  const handlePlayCustomTour = () => {
    if (!engine?.cinematicDroneController) return;
    if (engine.cinematicDroneController.customKeyframes.length >= 2) {
      engine.cinematicDroneController.startCustomTour?.();
    } else {
      engine.cinematicDroneController.startTour?.();
    }
    proceduralAudio.playClick();
  };

  const handleToggleRecordVideo = () => {
    const dc = engine?.cinematicDroneController;
    if (!dc) return;
    if (dc.isRecording) {
      dc.stopVideoRecording?.();
      setIsRecordingWebm(false);
    } else {
      const ok = typeof MediaRecorder !== 'undefined' ? dc.startVideoRecording?.() : false;
      setIsRecordingWebm(Boolean(ok));
    }
    proceduralAudio.playClick();
  };

  const handleCapture4K = async () => {
    if (!engine || isCapturing) return;
    setIsCapturing(true);
    try {
      const { nativeResult } = await ScreenshotExporter.captureHighResPhotoNative(engine, {
        resolution: '4k',
        enableTiltShift: enableDepthVignette,
        enableDepthVignette,
        showWatermark: false,
        accumulationPasses: 2,
      });
      if (nativeResult?.success && nativeResult.filePath) {
        setLastSavedPhotoPath(nativeResult.filePath);
        showSnackbar({
          variant: 'success',
          title: 'Foto 4K Disimpan ke Pictures\\Arscity',
          detail: nativeResult.fileName || nativeResult.filePath,
        });
      } else if (nativeResult && !nativeResult.success) {
        showSnackbar({
          variant: 'warning',
          title: 'Gagal Menyimpan Foto 4K',
          detail: nativeResult.error || 'Terjadi kesalahan saat menulis berkas PNG',
        });
      }
    } finally {
      setIsCapturing(false);
    }
  };

  const handleOpenPicturesFolder = async () => {
    proceduralAudio.playClick();
    if (desktopBridge?.openScreenshotsFolder) {
      await desktopBridge.openScreenshotsFolder();
    }
  };

  const lensSpec = PHOTO_MODE_LENSES[activeLens];

  const renderPresetIcon = (kind: 'sun' | 'sunset' | 'fog' | 'rain') => {
    if (kind === 'sun') return <Sun size={13} strokeWidth={2.1} />;
    if (kind === 'sunset') return <Sunset size={13} strokeWidth={2.1} />;
    if (kind === 'fog') return <CloudFog size={13} strokeWidth={2.1} />;
    return <CloudRain size={13} strokeWidth={2.1} />;
  };

  return (
    <div
      data-testid="photo-mode-studio-overlay"
      style={{
        position: 'fixed',
        inset: 0,
        pointerEvents: 'none',
        zIndex: 120,
        display: 'flex',
        flexDirection: 'column',
        justifyContent: 'space-between',
        padding: '18px 20px',
        fontFamily: '"Plus Jakarta Sans", sans-serif',
      }}
    >
      {/* Subtle Optical Depth Vignette / Tilt-Shift Framing Preview */}
      {enableDepthVignette && (
        <div
          aria-hidden="true"
          style={{
            position: 'fixed',
            inset: 0,
            pointerEvents: 'none',
            background:
              'radial-gradient(ellipse at center, rgba(10,46,91,0) 52%, rgba(10,46,91,0.34) 100%)',
            boxShadow: 'inset 0 28px 44px rgba(10,46,91,0.16), inset 0 -28px 44px rgba(10,46,91,0.16)',
          }}
        />
      )}

      {/* Minimalist Architectural Viewfinder Corner Brackets & Composition Grid */}
      <div
        aria-hidden="true"
        style={{
          position: 'fixed',
          inset: '26px',
          pointerEvents: 'none',
        }}
      >
        {/* 4 Corner Brackets in Matte Seal Blue (Top-Left Corner Bracket .. Bottom-Right Corner Bracket) */}
        <div
          style={{
            position: 'absolute',
            top: 0,
            left: 0,
            width: '26px',
            height: '26px',
            borderTop: '2.5px solid #D3EFFA',
            borderLeft: '2.5px solid #D3EFFA',
            borderTopLeftRadius: '6px',
          }}
        />
        <div
          style={{
            position: 'absolute',
            top: 0,
            right: 0,
            width: '26px',
            height: '26px',
            borderTop: '2.5px solid #D3EFFA',
            borderRight: '2.5px solid #D3EFFA',
            borderTopRightRadius: '6px',
          }}
        />
        <div
          style={{
            position: 'absolute',
            bottom: 0,
            left: 0,
            width: '26px',
            height: '26px',
            borderBottom: '2.5px solid #D3EFFA',
            borderLeft: '2.5px solid #D3EFFA',
            borderBottomLeftRadius: '6px',
          }}
        />
        <div
          style={{
            position: 'absolute',
            bottom: 0,
            right: 0,
            width: '26px',
            height: '26px',
            borderBottom: '2.5px solid #D3EFFA',
            borderRight: '2.5px solid #D3EFFA',
            borderBottomRightRadius: '6px',
          }}
        />

        {/* Composition Grid: Rule of Thirds (3x3) */}
        {gridMode === 'thirds' && (
          <div data-grid-mode="thirds" style={{ position: 'absolute', inset: 0 }}>
            <div style={{ position: 'absolute', top: '33.33%', left: 0, right: 0, height: '1px', background: 'rgba(211, 239, 250, 0.45)' }} />
            <div style={{ position: 'absolute', top: '66.66%', left: 0, right: 0, height: '1px', background: 'rgba(211, 239, 250, 0.45)' }} />
            <div style={{ position: 'absolute', left: '33.33%', top: 0, bottom: 0, width: '1px', background: 'rgba(211, 239, 250, 0.45)' }} />
            <div style={{ position: 'absolute', left: '66.66%', top: 0, bottom: 0, width: '1px', background: 'rgba(211, 239, 250, 0.45)' }} />
          </div>
        )}

        {/* Composition Grid: Architectural Diagonals */}
        {gridMode === 'diagonals' && (
          <svg
            data-grid-mode="diagonals"
            viewBox="0 0 100 100"
            preserveAspectRatio="none"
            style={{ position: 'absolute', inset: 0, width: '100%', height: '100%' }}
          >
            <line x1="0" y1="0" x2="100" y2="100" stroke="rgba(211, 239, 250, 0.48)" strokeWidth="0.22" />
            <line x1="100" y1="0" x2="0" y2="100" stroke="rgba(211, 239, 250, 0.48)" strokeWidth="0.22" />
            <line x1="0" y1="50" x2="100" y2="50" stroke="rgba(211, 239, 250, 0.28)" strokeWidth="0.18" strokeDasharray="1.5 1.5" />
            <line x1="50" y1="0" x2="50" y2="100" stroke="rgba(211, 239, 250, 0.28)" strokeWidth="0.18" strokeDasharray="1.5 1.5" />
          </svg>
        )}
      </div>

      {/* Top Studio Viewfinder Header (Navy & Seal Blue Matte Pastel) */}
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', zIndex: 2 }}>
        <div
          className="interactive"
          style={{
            pointerEvents: 'auto',
            background: '#0A2E5B',
            border: '2px solid #D3EFFA',
            borderRadius: '16px',
            padding: '8px 16px',
            display: 'flex',
            alignItems: 'center',
            gap: '12px',
            color: '#D3EFFA',
          }}
        >
          <Aperture size={16} strokeWidth={2.2} style={{ color: '#FC8296' }} />
          <span style={{ fontSize: '13px', fontWeight: 700, letterSpacing: '-0.01em' }}>
            Studio Foto Arsitektur
          </span>
          <span
            style={{
              fontFamily: '"JetBrains Mono", monospace',
              fontSize: '11px',
              fontWeight: 700,
              color: '#0A2E5B',
              background: '#D3EFFA',
              padding: '2px 8px',
              borderRadius: '8px',
            }}
          >
            {lensSpec.label} / FOV {lensSpec.fov}°
          </span>
          <span
            style={{
              fontFamily: '"JetBrains Mono", monospace',
              fontSize: '11px',
              color: 'rgba(211, 239, 250, 0.85)',
            }}
          >
            {formatHourWib(timeOfDay)} | EV {exposureEv >= 0 ? `+${exposureEv.toFixed(1)}` : exposureEv.toFixed(1)}
          </span>
        </div>

        <button
          type="button"
          onClick={handleExitPhotoMode}
          className="interactive"
          aria-label="Keluar dari Mode Foto"
          style={{
            pointerEvents: 'auto',
            display: 'flex',
            alignItems: 'center',
            gap: '6px',
            padding: '8px 14px',
            borderRadius: '14px',
            background: '#D3EFFA',
            border: '2px solid #0A2E5B',
            color: '#0A2E5B',
            fontSize: '12px',
            fontWeight: 700,
            cursor: 'pointer',
          }}
        >
          <X size={14} strokeWidth={2.4} />
          <span>Keluar (Esc / P)</span>
        </button>
      </div>

      {/* Bottom Matte Pastel Studio Control Panel */}
      <div style={{ display: 'flex', justifyContent: 'center', zIndex: 2 }}>
        <div
          className="interactive"
          style={{
            pointerEvents: 'auto',
            background: '#D3EFFA',
            border: '2px solid #0A2E5B',
            borderRadius: '20px',
            padding: '12px 16px',
            display: 'flex',
            flexDirection: 'column',
            gap: '10px',
            maxWidth: '960px',
            width: 'min(96vw, 960px)',
            color: '#0A2E5B',
          }}
        >
          {/* Row 1: Optical Lenses (24/35/50/85mm), Composition Grid, & Weather/Atmosphere */}
          <div
            style={{
              display: 'flex',
              flexWrap: 'wrap',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: '10px',
            }}
          >
            {/* Optical Lenses */}
            <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
              <span style={{ fontSize: '11px', fontWeight: 800, textTransform: 'uppercase', letterSpacing: '0.04em' }}>
                Lensa
              </span>
              <div
                style={{
                  display: 'flex',
                  background: '#0A2E5B',
                  borderRadius: '12px',
                  padding: '3px',
                  gap: '3px',
                }}
              >
                {LENS_ORDER.map((lensId) => {
                  const spec = PHOTO_MODE_LENSES[lensId];
                  const selected = activeLens === lensId;
                  return (
                    <button
                      type="button"
                      key={lensId}
                      onClick={() => handleSelectLens(lensId)}
                      title={`${spec.label} - ${spec.subtitle} (FOV ${spec.fov}°)`}
                      style={{
                        fontFamily: '"JetBrains Mono", monospace',
                        fontSize: '11px',
                        fontWeight: 700,
                        padding: '5px 10px',
                        borderRadius: '9px',
                        border: 'none',
                        cursor: 'pointer',
                        background: selected ? '#FC8296' : 'transparent',
                        color: selected ? '#0A2E5B' : '#D3EFFA',
                      }}
                    >
                      {spec.label}
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Composition Grid Toggle */}
            <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
              <Grid size={13} strokeWidth={2.2} />
              <div
                style={{
                  display: 'flex',
                  background: '#FFFFFF',
                  border: '1.5px solid #0A2E5B',
                  borderRadius: '12px',
                  padding: '2px',
                  gap: '2px',
                }}
              >
                {COMPOSITION_OPTIONS.map((opt) => {
                  const selected = gridMode === opt.id;
                  return (
                    <button
                      type="button"
                      key={opt.id}
                      onClick={() => {
                        setGridMode(opt.id);
                        proceduralAudio.playClick();
                      }}
                      style={{
                        fontSize: '11px',
                        fontWeight: 700,
                        padding: '4px 9px',
                        borderRadius: '9px',
                        border: 'none',
                        cursor: 'pointer',
                        background: selected ? '#0A2E5B' : 'transparent',
                        color: selected ? '#D3EFFA' : '#0A2E5B',
                      }}
                    >
                      {opt.label}
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Quick Weather / Atmosphere Presets */}
            <div style={{ display: 'flex', alignItems: 'center', gap: '4px' }}>
              {WEATHER_PRESETS.map((wp) => {
                const selected = activeAtmospherePreset === wp.id;
                return (
                  <button
                    type="button"
                    key={wp.id}
                    onClick={() => handleWeatherPreset(wp.id)}
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      gap: '4px',
                      fontSize: '11px',
                      fontWeight: 700,
                      padding: '5px 9px',
                      borderRadius: '10px',
                      border: '1.5px solid #0A2E5B',
                      cursor: 'pointer',
                      background: selected ? '#0A2E5B' : '#FFFFFF',
                      color: selected ? '#D3EFFA' : '#0A2E5B',
                    }}
                  >
                    {renderPresetIcon(wp.icon)}
                    <span>{wp.label}</span>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Row 2: Live Sun Time (05:00-23:00 WIB), Exposure (-1.0..+1.0 EV), Vignette Toggle, & 4K Capture */}
          <div
            style={{
              display: 'flex',
              flexWrap: 'wrap',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: '12px',
              paddingTop: '8px',
              borderTop: '1px solid rgba(10, 46, 91, 0.16)',
            }}
          >
            {/* Sun Time Slider (05:00 - 23:00 WIB) */}
            <label
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: '8px',
                minWidth: '195px',
                flex: '1 1 200px',
              }}
            >
              <span style={{ fontSize: '11px', fontWeight: 800, whiteSpace: 'nowrap', flexShrink: 0 }}>Jam</span>
              <input
                type="range"
                aria-label="Jam Matahari (05:00 - 23:00 WIB)"
                min={5}
                max={23}
                step={0.25}
                value={Math.max(5, Math.min(23, timeOfDay))}
                onChange={(e) => setTimeOfDay(parseFloat(e.target.value))}
                style={{ flex: 1, minWidth: 0, width: '100%', accentColor: '#0A2E5B', cursor: 'pointer' }}
              />
              <span
                style={{
                  fontFamily: '"JetBrains Mono", monospace',
                  fontSize: '11px',
                  fontWeight: 700,
                  minWidth: '64px',
                  flexShrink: 0,
                  textAlign: 'right',
                }}
              >
                {formatHourWib(timeOfDay)}
              </span>
            </label>

            {/* Exposure Compensation Slider (-1.0 EV .. +1.0 EV) */}
            <label
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: '8px',
                minWidth: '190px',
                flex: '1 1 190px',
              }}
            >
              <span style={{ fontSize: '11px', fontWeight: 800, whiteSpace: 'nowrap', flexShrink: 0 }}>Exposure</span>
              <input
                type="range"
                aria-label="Exposure (-1.0 EV hingga +1.0 EV)"
                min={-1.0}
                max={1.0}
                step={0.1}
                value={exposureEv}
                onChange={(e) => handleExposureChange(parseFloat(e.target.value))}
                style={{ flex: 1, minWidth: 0, width: '100%', accentColor: '#FC8296', cursor: 'pointer' }}
              />
              <span
                style={{
                  fontFamily: '"JetBrains Mono", monospace',
                  fontSize: '11px',
                  fontWeight: 700,
                  minWidth: '54px',
                  flexShrink: 0,
                  whiteSpace: 'nowrap',
                  textAlign: 'right',
                }}
              >
                {exposureEv >= 0 ? `+${exposureEv.toFixed(1)}` : exposureEv.toFixed(1)} EV
              </span>
            </label>

            {/* Depth Vignette / Tilt-Shift Toggle */}
            <button
              type="button"
              onClick={() => {
                setEnableDepthVignette(!enableDepthVignette);
                proceduralAudio.playClick();
              }}
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: '6px',
                padding: '6px 11px',
                borderRadius: '11px',
                border: '1.5px solid #0A2E5B',
                background: enableDepthVignette ? '#0A2E5B' : '#FFFFFF',
                color: enableDepthVignette ? '#D3EFFA' : '#0A2E5B',
                fontSize: '11px',
                fontWeight: 700,
                cursor: 'pointer',
              }}
            >
              <Sliders size={13} strokeWidth={2.2} />
              <span>Tilt-Shift &amp; Vignette</span>
            </button>

            {/* Primary 4K PNG Shutter Button (saves directly to Pictures\Arscity on Desktop) */}
            <div style={{ display: 'flex', alignItems: 'center', gap: '6px', flexWrap: 'wrap' }}>
              <button
                type="button"
                data-testid="photo-capture-4k-btn"
                onClick={() => void handleCapture4K()}
                disabled={isCapturing}
                title={
                  desktopBridge
                    ? 'Simpan Foto 4K (Pictures\\Arscity)'
                    : 'Unduh Foto 4K PNG'
                }
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: '8px',
                  padding: '8px 16px',
                  borderRadius: '12px',
                  border: '2px solid #0A2E5B',
                  background: '#FC8296',
                  color: '#0A2E5B',
                  fontSize: '12px',
                  fontWeight: 800,
                  cursor: isCapturing ? 'wait' : 'pointer',
                }}
              >
                <Camera size={15} strokeWidth={2.3} />
                <span>Potret Resolusi Tinggi (4K PNG)</span>
                {desktopBridge && (
                  <span
                    style={{
                      fontFamily: '"JetBrains Mono", monospace',
                      fontSize: '9.5px',
                      fontWeight: 800,
                      padding: '2px 6px',
                      borderRadius: '6px',
                      background: '#0A2E5B',
                      color: '#D3EFFA',
                    }}
                  >
                    Pictures\Arscity
                  </span>
                )}
              </button>

              {desktopBridge && (
                <button
                  type="button"
                  data-testid="photo-open-pictures-folder-btn"
                  onClick={() => void handleOpenPicturesFolder()}
                  title={lastSavedPhotoPath || 'Buka Folder Pictures\\Arscity'}
                  style={{
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: '5px',
                    padding: '8px 11px',
                    borderRadius: '12px',
                    border: '1.5px solid #0A2E5B',
                    background: '#FFFFFF',
                    color: '#0A2E5B',
                    fontSize: '11px',
                    fontWeight: 700,
                    cursor: 'pointer',
                  }}
                >
                  <FolderOpen size={13} strokeWidth={2.2} />
                  <span>Folder Foto</span>
                </button>
              )}
            </div>
          </div>

          {/* Row 3: Living Sky Controls (Kerapatan Awan + Pelangi), Maquette, Shadow Timelapse, Keyframe & WebM Recorder */}
          <div
            style={{
              display: 'flex',
              flexWrap: 'wrap',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: '8px',
              paddingTop: '8px',
              borderTop: '1px solid rgba(10, 46, 91, 0.16)',
            }}
          >
            {/* Living Sky: Kerapatan Awan & Pelangi */}
            <div style={{ display: 'flex', alignItems: 'center', gap: '6px', flexWrap: 'wrap' }}>
              <span
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: '4px',
                  fontSize: '10.5px',
                  fontWeight: 800,
                  textTransform: 'uppercase',
                  letterSpacing: '0.03em',
                }}
              >
                <Cloud size={13} strokeWidth={2.2} />
                <span>Awan</span>
              </span>
              <div
                role="radiogroup"
                aria-label="Kerapatan Awan Studio Foto"
                style={{
                  display: 'flex',
                  background: '#FFFFFF',
                  border: '1.5px solid #0A2E5B',
                  borderRadius: '10px',
                  padding: '2px',
                  gap: '2px',
                }}
              >
                {CLOUD_DENSITY_OPTIONS.map((opt) => {
                  const selected = cloudDensityMode === opt.id;
                  return (
                    <button
                      type="button"
                      key={opt.id}
                      role="radio"
                      aria-checked={selected}
                      onClick={() => {
                        setCloudDensityMode(opt.id);
                        proceduralAudio.playClick();
                      }}
                      style={{
                        fontSize: '10.5px',
                        fontWeight: 700,
                        padding: '3px 8px',
                        borderRadius: '7px',
                        border: 'none',
                        cursor: 'pointer',
                        background: selected ? '#0A2E5B' : 'transparent',
                        color: selected ? '#D3EFFA' : '#0A2E5B',
                      }}
                    >
                      {opt.label}
                    </button>
                  );
                })}
              </div>

              <button
                type="button"
                aria-pressed={rainbowPreview}
                aria-label="Pratinjau Pelangi Studio Foto"
                onClick={() => {
                  toggleRainbowPreview();
                  proceduralAudio.playClick();
                }}
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: '5px',
                  fontSize: '11px',
                  fontWeight: 800,
                  padding: '4px 10px',
                  borderRadius: '9px',
                  border: '1.5px solid #0A2E5B',
                  cursor: 'pointer',
                  background: rainbowPreview ? '#FC8296' : '#FFFFFF',
                  color: '#0A2E5B',
                }}
              >
                <Rainbow size={13} strokeWidth={2.2} />
                <span>Pelangi</span>
              </button>
            </div>

            {/* Maquette Mode */}
            <div style={{ display: 'flex', alignItems: 'center', gap: '4px' }}>
              <Box size={13} strokeWidth={2.2} />
              {(
                [
                  { id: 'normal', label: 'Normal' },
                  { id: 'clay_white', label: 'Maket Putih' },
                  { id: 'balsa_wood', label: 'Kayu Balsa' },
                ] as const
              ).map((m) => (
                <button
                  type="button"
                  key={m.id}
                  onClick={() => handleSelectMaquette(m.id)}
                  style={{
                    fontSize: '11px',
                    fontWeight: 700,
                    padding: '4px 9px',
                    borderRadius: '9px',
                    border: '1.5px solid #0A2E5B',
                    cursor: 'pointer',
                    background: maquetteMode === m.id ? '#0A2E5B' : '#FFFFFF',
                    color: maquetteMode === m.id ? '#D3EFFA' : '#0A2E5B',
                  }}
                >
                  {m.label}
                </button>
              ))}
            </div>

            {/* Timelapse + Keyframe Walkthrough + Video Recorder */}
            <div style={{ display: 'flex', alignItems: 'center', gap: '6px', flexWrap: 'wrap' }}>
              <button
                type="button"
                onClick={() => setIsTimelapseActive(!isTimelapseActive)}
                style={{
                  fontSize: '11px',
                  fontWeight: 700,
                  padding: '5px 10px',
                  borderRadius: '9px',
                  border: '1.5px solid #0A2E5B',
                  cursor: 'pointer',
                  background: isTimelapseActive ? '#FC8296' : '#FFFFFF',
                  color: '#0A2E5B',
                }}
              >
                {isTimelapseActive ? 'Stop Timelapse' : 'Timelapse 06-18'}
              </button>

              <button
                type="button"
                onClick={handleAddKeyframe}
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: '4px',
                  fontSize: '11px',
                  fontWeight: 700,
                  padding: '5px 10px',
                  borderRadius: '9px',
                  border: '1.5px solid #0A2E5B',
                  cursor: 'pointer',
                  background: '#FFFFFF',
                  color: '#0A2E5B',
                }}
              >
                <Plus size={12} />
                <span>Keyframe ({keyframeCount})</span>
              </button>

              <button
                type="button"
                onClick={handlePlayCustomTour}
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: '4px',
                  fontSize: '11px',
                  fontWeight: 700,
                  padding: '5px 10px',
                  borderRadius: '9px',
                  border: '1.5px solid #0A2E5B',
                  cursor: 'pointer',
                  background: '#FFFFFF',
                  color: '#0A2E5B',
                }}
              >
                <Play size={12} />
                <span>Putar Tur</span>
              </button>

              <button
                type="button"
                onClick={handleToggleRecordVideo}
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: '4px',
                  fontSize: '11px',
                  fontWeight: 700,
                  padding: '5px 10px',
                  borderRadius: '9px',
                  border: '1.5px solid #0A2E5B',
                  cursor: 'pointer',
                  background: isRecordingWebm ? '#FC8296' : '#0A2E5B',
                  color: isRecordingWebm ? '#0A2E5B' : '#D3EFFA',
                }}
              >
                <Film size={12} />
                <span>{isRecordingWebm ? 'Stop Rekam' : 'Rekam Video'}</span>
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
