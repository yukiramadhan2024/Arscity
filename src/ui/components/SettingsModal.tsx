import React, { Suspense, lazy, useEffect, useState } from 'react';
import { useUIStore, GraphicsQuality, UrbanLifeDensity, type FpsCapOption } from '../state/useUIStore';
import { proceduralAudio } from '../../audio/ProceduralAudio';
import { X, Settings, ChevronDown, RefreshCw, Box, FolderOpen, Monitor, Cpu, Maximize2 } from 'lucide-react';
import { blenderAssetManager, type BlenderAssetStatusSummary } from '../../assets/BlenderAssetManager';
import { useModalA11y } from '../hooks/useModalA11y';
import { SegmentedControl } from '../primitives/SegmentedControl';
import {
  getDesktopBridge,
  getRuntimeModeLabel,
  type DesktopPathsInfo,
} from '../../core/desktop/DesktopBridge';
import { showSnackbar } from '../state/useSnackbarStore';

const BlenderAssetStudioModal = lazy(() =>
  import('./BlenderAssetStudioModal').then((m) => ({ default: m.BlenderAssetStudioModal }))
);

interface SettingsModalProps {
  isOpen: boolean;
  onClose: () => void;
}

export const SettingsModal: React.FC<SettingsModalProps> = ({ isOpen, onClose }) => {
  const modalRef = useModalA11y(isOpen, onClose);
  const {
    reduceMotion,
    setReduceMotion,
    cameraBobbing,
    setCameraBobbing,
    highContrast,
    setHighContrast,
    graphicsQuality,
    setGraphicsQuality,
    fpsCap,
    setFpsCap,
    isBorderlessFullscreen,
    setBorderlessFullscreen,
    setShowSaveLoad,
    urbanLifeEnabled,
    setUrbanLifeEnabled,
    noVehicles,
    setNoVehicles,
    noNpcs,
    setNoNpcs,
    instantConstruction,
    setInstantConstruction,
    urbanLifeDensity,
    setUrbanLifeDensity,
    soundEnabled,
    toggleSound,
    mousepadSensitivity,
    setMousepadSensitivity,
    showFps,
    toggleShowFps,
    showLODOverlay,
    toggleShowLODOverlay,
    showPerformanceProfiler,
    toggleShowPerformanceProfiler,
    engine
  } = useUIStore();

  const [softShadows, setSoftShadows] = useState<boolean>(true);
  const [bloomSSAO, setBloomSSAO] = useState<boolean>(graphicsQuality === 'ultra');
  const [ambientSound, setAmbientSound] = useState<boolean>(true);
  const [devSectionOpen, setDevSectionOpen] = useState<boolean>(false);
  const [blenderStatus, setBlenderStatus] = useState<BlenderAssetStatusSummary>(() =>
    blenderAssetManager.getStatusSummary()
  );
  const [reloadingBlender, setReloadingBlender] = useState<boolean>(false);
  const [studioOpen, setStudioOpen] = useState<boolean>(false);
  const [desktopPaths, setDesktopPaths] = useState<DesktopPathsInfo | null>(null);
  const desktopBridge = getDesktopBridge();
  const runtimeModeLabel = getRuntimeModeLabel();
  const isAutoHotReloadModsActive = blenderAssetManager.isAutoHotReloadActive();

  useEffect(() => {
    if (!isOpen || !desktopBridge) return;
    let active = true;
    desktopBridge.getPaths().then((p) => {
      if (active) setDesktopPaths(p);
    }).catch(() => {});
    return () => {
      active = false;
    };
  }, [isOpen, desktopBridge]);

  const handleOpenProjectFolder = async () => {
    proceduralAudio.playClick();
    if (desktopBridge) {
      const openFn = desktopBridge.openSavesFolder || desktopBridge.openProjectFolder;
      const res = await openFn();
      if (res.ok) {
        showSnackbar({
          variant: 'info',
          title: 'Folder Save Dibuka',
          detail: res.path,
        });
      } else {
        showSnackbar({
          variant: 'warning',
          title: 'Gagal Membuka Folder Save',
          detail: res.error || res.path,
        });
      }
      return;
    }
    onClose();
    setShowSaveLoad(true);
  };

  const handleOpenModsFolder = async () => {
    proceduralAudio.playClick();
    if (desktopBridge) {
      const res = await desktopBridge.openModsFolder();
      if (res.ok) {
        showSnackbar({
          variant: 'info',
          title: 'Folder Mod Blender (.glb) Dibuka',
          detail: res.path,
        });
      } else {
        showSnackbar({
          variant: 'warning',
          title: 'Gagal Membuka Folder Mod',
          detail: res.error || res.path,
        });
      }
      return;
    }
    setStudioOpen(true);
  };

  const handleReloadBlenderAssets = async () => {
    setReloadingBlender(true);
    try {
      const next = engine?.reloadBlenderAssets
        ? await engine.reloadBlenderAssets()
        : await blenderAssetManager.reloadAll();
      setBlenderStatus(next);
      proceduralAudio.playClick();
    } finally {
      setReloadingBlender(false);
    }
  };

  if (!isOpen) return null;

  const handleQualityChange = (q: GraphicsQuality) => {
    setGraphicsQuality(q);
    if (q === 'low') {
      setSoftShadows(false);
      setBloomSSAO(false);
    } else if (q === 'ultra') {
      setSoftShadows(true);
      setBloomSSAO(true);
    }
    proceduralAudio.playClick();
  };

  const handleToggleShadows = (enabled: boolean) => {
    setSoftShadows(enabled);
    if (engine?.renderer) {
      engine.renderer.shadowMap.enabled = enabled;
      engine.renderer.shadowMap.needsUpdate = true;
    }
  };

  const handleToggleBloomSSAO = (enabled: boolean) => {
    setBloomSSAO(enabled);
    if (engine?.postProcessingManager) {
      engine.postProcessingManager.setEnabled(enabled);
    }
  };

  const handleSoundToggle = () => {
    toggleSound();
    proceduralAudio.enabled = !soundEnabled;
    if (!soundEnabled) {
      proceduralAudio.playClick();
    }
  };

  const gpuInfo = engine?.getGpuInfo();
  const gpuName = gpuInfo?.renderer || 'Akselerator Grafis WebGL';
  const cleanGpuName = (() => {
    if (!gpuName) return 'Akselerator Grafis WebGL';
    const stripPciAndDriver = (s: string) =>
      s
        .replace(/\s*\(0x[0-9a-fA-F]+\)?/g, '')
        .replace(/\s*Direct3D\d+\b.*$/i, '')
        .replace(/\s*vs_\d+_\d+.*$/i, '')
        .replace(/\s*\(+$/g, '')
        .trim();
    const match = gpuName.match(/(?:NVIDIA\s+GeForce\s+[^,)]+|Apple\s+M\d+[^,)]*|AMD\s+Radeon\s+[^,)]+|Intel\s+[^,)]+)/i);
    if (match) return stripPciAndDriver(match[0]);
    if (/SwiftShader/i.test(gpuName)) return 'SwiftShader Software WebGL';
    const angleMatch = gpuName.match(/ANGLE\s*\([^,]+,\s*([^,)]+)/i);
    if (angleMatch) return stripPciAndDriver(angleMatch[1]);
    const cleaned = stripPciAndDriver(gpuName);
    return cleaned.length > 36 ? cleaned.slice(0, 36) + '...' : cleaned;
  })();

  return (
    <div
      className="modal-overlay interactive"
      role="dialog"
      aria-modal="true"
      aria-labelledby="settings-modal-title"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      style={{
        position: 'fixed',
        inset: 0,
        backgroundColor: 'var(--scrim)',
        backdropFilter: 'blur(8px)',
        WebkitBackdropFilter: 'blur(8px)',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        zIndex: 1000,
        padding: '16px'
      }}
    >
      <div
        ref={modalRef}
        className="modal-sheet"
        style={{
          width: '560px',
          maxWidth: '92vw',
          maxHeight: '88vh',
          background: 'var(--surface)',
          backdropFilter: 'blur(var(--glass-blur, 24px)) saturate(var(--glass-saturate, 180%))',
          WebkitBackdropFilter: 'blur(var(--glass-blur, 24px)) saturate(var(--glass-saturate, 180%))',
          borderRadius: '24px',
          border: '1px solid var(--border-glass)',
          boxShadow: 'var(--shadow-glass)',
          display: 'flex',
          flexDirection: 'column',
          overflow: 'hidden',
          color: '#072D59',
          fontFamily: 'var(--font-sans)'
        }}
      >
        {/* Modal Header (Navy Blue Structural Panel) */}
        <div
          className="modal-sheet-header"
          style={{
            padding: '20px 24px 16px 24px',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            background: 'var(--surface-navy)',
            borderBottom: '2px solid rgba(7, 45, 89, 0.20)',
            ['--btn-3d-shadow-color' as string]: '#8CD3F5'
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: '14px' }}>
            <div
              style={{
                width: '40px',
                height: '40px',
                borderRadius: '12px',
                background: '#FD6E8E',
                border: '2px solid #072D59',
                boxShadow: '2px 2px 0px #8CD3F5',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                flexShrink: 0,
                color: '#072D59'
              }}
            >
              <Settings size={20} style={{ color: 'currentColor' }} strokeWidth={2.4} />
            </div>
            <div>
              <div
                id="settings-modal-title"
                style={{
                  fontSize: '18px',
                  fontWeight: 800,
                  color: '#DBF2FC',
                  letterSpacing: '-0.02em',
                  lineHeight: 1.2
                }}
              >
                Pengaturan Kota
              </div>
              <div
                style={{
                  fontSize: '13px',
                  color: 'rgba(219, 242, 252, 0.80)',
                  marginTop: '3px',
                  fontWeight: 500
                }}
              >
                Konfigurasi grafis, kontrol kamera, suara, dan tampilan antarmuka
              </div>
            </div>
          </div>
          <button
            onClick={onClose}
            className="btn-3d-pastel-pink"
            aria-label="Tutup Pengaturan"
            style={{
              position: 'relative',
              width: '34px',
              height: '34px',
              borderRadius: '50%',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              cursor: 'pointer',
              color: '#072D59',
              padding: 0,
              flexShrink: 0
            }}
          >
            <X size={16} color="#072D59" strokeWidth={2.5} />
          </button>
        </div>

        {/* Modal Body */}
        <div
          className="modal-sheet-body"
          style={{
            padding: '18px 24px 24px 24px',
            overflowY: 'auto',
            display: 'flex',
            flexDirection: 'column',
            gap: '16px',
            background: 'linear-gradient(145deg, #DBF2FC 0%, #EBF7FD 100%)',
            ['--btn-3d-shadow-color' as string]: '#072D59'
          }}
        >
          {/* BAGIAN 1: TAMPILAN & AKSESIBILITAS */}
          <div>
            <div
              className="inset-header"
              style={{
                fontSize: '11px',
                fontWeight: 800,
                color: 'var(--label)',
                letterSpacing: '0.06em',
                textTransform: 'uppercase',
                marginBottom: '8px'
              }}
            >
              TAMPILAN &amp; AKSESIBILITAS
            </div>
            <div
              className="inset-group"
              style={{
                background: '#FFFFFF',
                borderRadius: '16px',
                border: '1.5px solid rgba(7, 45, 89, 0.14)',
                boxShadow: '0 4px 12px rgba(7, 45, 89, 0.06)',
                overflow: 'hidden',
                color: 'var(--label)',
                '--label': '#072D59',
                '--label-secondary': 'rgba(7, 45, 89, 0.70)',
                '--labelSecondary': 'rgba(7, 45, 89, 0.70)',
                '--foreground': '#072D59',
                '--fill-control': '#DBF2FC',
                '--hairline': 'rgba(7, 45, 89, 0.16)',
              } as React.CSSProperties}
            >
              {/* Toggle Kurangi Animasi Antarmuka */}
              <div
                className="inset-row"
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  padding: '12px 16px',
                  borderBottom: '1px solid rgba(7, 45, 89, 0.08)'
                }}
              >
                <div>
                  <div style={{ fontSize: '13px', fontWeight: 700, color: 'var(--label)' }}>
                    Kurangi Animasi Antarmuka
                  </div>
                  <div style={{ fontSize: '11px', color: 'var(--label-secondary)', marginTop: '2px', fontWeight: 500 }}>
                    Menonaktifkan efek transisi gerak demi kenyamanan mata
                  </div>
                </div>
                <label className="ios-switch">
                  <input
                    type="checkbox"
                    checked={reduceMotion}
                    onChange={(e) => setReduceMotion(e.target.checked)}
                  />
                  <span className="ios-switch-slider" />
                </label>
              </div>

              {/* Toggle Goyangan Kamera (T3.6) */}
              <div
                className="inset-row"
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  padding: '12px 16px',
                  borderBottom: '1px solid rgba(7, 45, 89, 0.08)'
                }}
              >
                <div>
                  <div style={{ fontSize: '13px', fontWeight: 700, color: 'var(--label)' }}>
                    Goyangan Kamera
                  </div>
                  <div style={{ fontSize: '11px', color: 'var(--label-secondary)', marginTop: '2px', fontWeight: 500 }}>
                    Simulasi gerak langkah alami saat berjalan di mode pejalan kaki
                  </div>
                </div>
                <label className="ios-switch">
                  <input
                    type="checkbox"
                    checked={cameraBobbing}
                    onChange={(e) => setCameraBobbing(e.target.checked)}
                  />
                  <span className="ios-switch-slider" />
                </label>
              </div>

              {/* Toggle Kontras Tinggi */}
              <div
                className="inset-row"
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  padding: '12px 16px'
                }}
              >
                <div>
                  <div style={{ fontSize: '13px', fontWeight: 700, color: 'var(--label)' }}>
                    Kontras Tinggi
                  </div>
                  <div style={{ fontSize: '11px', color: 'var(--label-secondary)', marginTop: '2px', fontWeight: 500 }}>
                    Mempertegas garis tepi panel dan keterbacaan teks
                  </div>
                </div>
                <label className="ios-switch">
                  <input
                    type="checkbox"
                    checked={highContrast}
                    onChange={(e) => setHighContrast(e.target.checked)}
                  />
                  <span className="ios-switch-slider" />
                </label>
              </div>
            </div>
          </div>

          {/* BAGIAN 2: KUALITAS GRAFIS & PERFORMA */}
          <div>
            <div
              className="inset-header"
              style={{
                fontSize: '11px',
                fontWeight: 800,
                color: 'var(--label)',
                letterSpacing: '0.06em',
                textTransform: 'uppercase',
                marginBottom: '8px'
              }}
            >
              KUALITAS GRAFIS &amp; PERFORMA
            </div>
            <div
              className="inset-group"
              style={{
                background: '#FFFFFF',
                borderRadius: '16px',
                border: '1.5px solid rgba(7, 45, 89, 0.14)',
                boxShadow: '0 4px 12px rgba(7, 45, 89, 0.06)',
                overflow: 'hidden',
                color: 'var(--label)',
                '--label': '#072D59',
                '--label-secondary': 'rgba(7, 45, 89, 0.70)',
                '--labelSecondary': 'rgba(7, 45, 89, 0.70)',
                '--foreground': '#072D59',
                '--fill-control': '#DBF2FC',
                '--hairline': 'rgba(7, 45, 89, 0.16)',
              } as React.CSSProperties}
            >
              {/* Segmented Control iOS Preset Grafis */}
              <div
                className="inset-row"
                style={{
                  display: 'flex',
                  flexDirection: 'column',
                  alignItems: 'stretch',
                  gap: '10px',
                  padding: '14px 16px',
                  borderBottom: '1px solid rgba(7, 45, 89, 0.08)'
                }}
              >
                <div>
                  <div style={{ fontSize: '13px', fontWeight: 700, color: 'var(--label)' }}>
                    Preset Grafis
                  </div>
                  <div style={{ fontSize: '11px', color: 'var(--label-secondary)', marginTop: '2px', fontWeight: 500 }}>
                    Optimasi otomatis untuk resolusi, bayangan, dan refresh rate monitor
                  </div>
                </div>
                <SegmentedControl<GraphicsQuality>
                  ariaLabel="Preset Kualitas Grafis"
                  options={[
                    { value: 'low', label: 'Rendah' },
                    { value: 'medium', label: 'Sedang' },
                    { value: 'high', label: 'Tinggi' },
                    { value: 'ultra', label: 'Ultra 144Hz' }
                  ]}
                  value={graphicsQuality}
                  onChange={handleQualityChange}
                  style={{
                    width: '100%',
                    backgroundColor: '#DBF2FC',
                    border: '1.5px solid rgba(7, 45, 89, 0.16)'
                  }}
                />
              </div>

              {/* Soft Shadows Toggle */}
              <div
                className="inset-row"
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  padding: '12px 16px',
                  borderBottom: '1px solid rgba(7, 45, 89, 0.08)'
                }}
              >
                <div>
                  <div style={{ fontSize: '13px', fontWeight: 700, color: 'var(--label)' }}>
                    Bayangan Matahari Halus
                  </div>
                  <div style={{ fontSize: '11px', color: 'var(--label-secondary)', marginTop: '2px', fontWeight: 500 }}>
                    Pencahayaan realistis dengan bayangan dinamis sesuai posisi matahari
                  </div>
                </div>
                <label className="ios-switch">
                  <input
                    type="checkbox"
                    checked={softShadows}
                    onChange={(e) => handleToggleShadows(e.target.checked)}
                  />
                  <span className="ios-switch-slider" />
                </label>
              </div>

              {/* Bloom & SSAO Toggle */}
              <div
                className="inset-row"
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  padding: '12px 16px',
                  borderBottom: '1px solid rgba(7, 45, 89, 0.08)'
                }}
              >
                <div>
                  <div style={{ fontSize: '13px', fontWeight: 700, color: 'var(--label)' }}>
                    Efek Cahaya dan Bayangan Sudut
                  </div>
                  <div style={{ fontSize: '11px', color: 'var(--label-secondary)', marginTop: '2px', fontWeight: 500 }}>
                    Pendaran cahaya lembut dan bayangan sudut ruang arsitektur
                  </div>
                </div>
                <label className="ios-switch">
                  <input
                    type="checkbox"
                    checked={bloomSSAO}
                    onChange={(e) => handleToggleBloomSSAO(e.target.checked)}
                  />
                  <span className="ios-switch-slider" />
                </label>
              </div>

              {/* Batas FPS (FPS Cap 60 / 120 / 144 / Unlimited) */}
              <div
                className="inset-row"
                style={{
                  display: 'flex',
                  flexDirection: 'column',
                  alignItems: 'stretch',
                  gap: '10px',
                  padding: '14px 16px',
                  borderBottom: '1px solid rgba(7, 45, 89, 0.08)'
                }}
              >
                <div>
                  <div style={{ fontSize: '13px', fontWeight: 700, color: 'var(--label)' }}>
                    Batas Frame Rate (FPS Cap)
                  </div>
                  <div style={{ fontSize: '11px', color: 'rgba(7, 45, 89, 0.70)', marginTop: '2px', fontWeight: 500 }}>
                    Kunci frame pacing untuk stabilitas termal atau pilih Unlimited untuk refresh rate penuh
                  </div>
                </div>
                <SegmentedControl<string>
                  ariaLabel="Batas Frame Rate FPS"
                  options={[
                    { value: '60', label: '60 FPS' },
                    { value: '120', label: '120 FPS' },
                    { value: '144', label: '144 FPS' },
                    { value: '0', label: 'Unlimited' }
                  ]}
                  value={String(fpsCap)}
                  onChange={(val) => {
                    const nextCap = Number(val) as FpsCapOption;
                    setFpsCap(nextCap);
                    proceduralAudio.playClick();
                  }}
                  style={{
                    width: '100%',
                    backgroundColor: '#DBF2FC',
                    border: '1.5px solid rgba(7, 45, 89, 0.16)'
                  }}
                />
              </div>

              {/* Layar Penuh Tanpa Bingkai (F11) */}
              <div
                className="inset-row"
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  padding: '12px 16px',
                  borderBottom: '1px solid rgba(7, 45, 89, 0.08)'
                }}
              >
                <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
                  <Maximize2 size={16} color="#072D59" strokeWidth={2.2} />
                  <div>
                    <div style={{ fontSize: '13px', fontWeight: 700, color: 'var(--label)' }}>
                      Layar Penuh Tanpa Bingkai (F11)
                    </div>
                    <div style={{ fontSize: '11px', color: 'var(--label-secondary)', marginTop: '2px', fontWeight: 500 }}>
                      Tampilan PC game penuh tanpa bilah browser; tombol Esc tetap berada di dalam game
                    </div>
                  </div>
                </div>
                <label className="ios-switch">
                  <input
                    type="checkbox"
                    aria-label="Layar Penuh Tanpa Bingkai (F11)"
                    checked={isBorderlessFullscreen}
                    onChange={(e) => {
                      void setBorderlessFullscreen(e.target.checked);
                      proceduralAudio.playClick();
                    }}
                  />
                  <span className="ios-switch-slider" />
                </label>
              </div>

              {/* Perangkat Grafis + Live GPU Verification Badge & Mode Aplikasi */}
              <div
                className="inset-row"
                data-testid="settings-gpu-verification-badge"
                style={{
                  padding: '14px 16px',
                  borderBottom: '1px solid rgba(7, 45, 89, 0.08)'
                }}
              >
                <div style={{ width: '100%', display: 'flex', flexDirection: 'column', gap: '8px' }}>
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '8px', flexWrap: 'wrap' }}>
                    <div style={{ display: 'inline-flex', alignItems: 'center', gap: '6px', fontSize: '11px', color: 'rgba(7, 45, 89, 0.72)', fontWeight: 800, textTransform: 'uppercase', letterSpacing: '0.04em' }}>
                      <Cpu size={13} color="#072D59" strokeWidth={2.2} />
                      <span>Verifikasi GPU &amp; Mode Runtime</span>
                    </div>
                    <div style={{ display: 'inline-flex', alignItems: 'center', gap: '6px', flexWrap: 'wrap' }}>
                      <span
                        data-testid="settings-runtime-mode-badge"
                        style={{
                          display: 'inline-flex',
                          alignItems: 'center',
                          gap: '5px',
                          padding: '3px 9px',
                          borderRadius: '9999px',
                          background: desktopBridge ? '#072D59' : '#DBF2FC',
                          color: desktopBridge ? '#DBF2FC' : '#072D59',
                          border: '1px solid rgba(7, 45, 89, 0.24)',
                          fontSize: '10px',
                          fontWeight: 800,
                          letterSpacing: '0.04em',
                          textTransform: 'uppercase',
                          fontFamily: 'var(--font-mono)'
                        }}
                      >
                        <Monitor size={11} strokeWidth={2.3} />
                        {runtimeModeLabel}
                      </span>
                      <span
                        data-testid="settings-gpu-tier-badge"
                        style={{
                          display: 'inline-flex',
                          alignItems: 'center',
                          padding: '3px 9px',
                          borderRadius: '9999px',
                          background: gpuInfo?.isDiscreteGpu ? '#FD6E8E' : '#EFF7FF',
                          color: '#072D59',
                          border: '1px solid rgba(7, 45, 89, 0.22)',
                          fontSize: '10px',
                          fontWeight: 800,
                          letterSpacing: '0.04em',
                          textTransform: 'uppercase',
                          fontFamily: 'var(--font-mono)'
                        }}
                      >
                        {gpuInfo?.isDiscreteGpu ? 'Discrete GPU' : gpuInfo?.tier === 'integrated' ? 'Integrated GPU' : 'WebGL GPU'}
                      </span>
                    </div>
                  </div>
                  <div
                    data-testid="settings-gpu-renderer-name"
                    style={{
                      fontSize: '12px',
                      fontWeight: 700,
                      color: '#072D59',
                      whiteSpace: 'nowrap',
                      overflow: 'hidden',
                      textOverflow: 'ellipsis',
                      fontFamily: 'var(--font-mono)',
                      padding: '8px 10px',
                      borderRadius: '10px',
                      background: '#EFF8FD',
                      border: '1px solid rgba(7, 45, 89, 0.14)'
                    }}
                    title={gpuName}
                  >
                    {cleanGpuName}
                  </div>
                </div>
              </div>

              {/* Penyimpanan Disk Lokal Windows & Folder Mod Blender (.glb) */}
              <div
                className="inset-row"
                data-testid="settings-desktop-storage-row"
                style={{
                  display: 'flex',
                  flexDirection: 'column',
                  alignItems: 'stretch',
                  gap: '10px',
                  padding: '14px 16px'
                }}
              >
                <div>
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '8px', flexWrap: 'wrap' }}>
                    <div style={{ fontSize: '13px', fontWeight: 700, color: 'var(--label)' }}>
                      Penyimpanan Proyek &amp; Mod Blender (.glb)
                    </div>
                    <span
                      data-testid="settings-mods-hotreload-badge"
                      style={{
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: '5px',
                        padding: '2px 8px',
                        borderRadius: '9999px',
                        background: isAutoHotReloadModsActive ? '#072D59' : '#EFF7FF',
                        color: isAutoHotReloadModsActive ? '#DBF2FC' : '#072D59',
                        border: '1px solid rgba(7, 45, 89, 0.22)',
                        fontSize: '10px',
                        fontWeight: 800,
                        fontFamily: 'var(--font-mono)',
                      }}
                    >
                      <span
                        style={{
                          width: '6px',
                          height: '6px',
                          borderRadius: '50%',
                          background: isAutoHotReloadModsActive ? '#FC8296' : '#64748B',
                        }}
                      />
                      <span>
                        {isAutoHotReloadModsActive
                          ? 'Auto Hot-Reload Mods Aktif'
                          : 'Hot-Reload Mods (Desktop)'}
                      </span>
                    </span>
                  </div>
                  <div
                    style={{
                      fontSize: '11px',
                      color: 'var(--label-secondary)',
                      marginTop: '3px',
                      fontWeight: 500,
                      fontFamily: desktopPaths ? 'var(--font-mono)' : 'var(--font-sans)'
                    }}
                  >
                    {desktopPaths
                      ? desktopPaths.rootDir
                      : 'Mode Web Browser: simpanan memakai IndexedDB lokal. Jalankan Arscity.exe untuk akses langsung folder Documents/Arscity.'}
                  </div>
                </div>
                <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
                  <button
                    type="button"
                    data-testid="settings-open-saves-btn"
                    onClick={handleOpenProjectFolder}
                    style={{
                      flex: 1,
                      minWidth: '170px',
                      display: 'inline-flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      gap: '7px',
                      padding: '8px 12px',
                      borderRadius: '11px',
                      border: '1.5px solid #072D59',
                      background: '#072D59',
                      color: '#DBF2FC',
                      fontSize: '12px',
                      fontWeight: 700,
                      cursor: 'pointer'
                    }}
                  >
                    <FolderOpen size={14} strokeWidth={2.2} />
                    <span>Buka Folder Proyek / Save</span>
                  </button>
                  <button
                    type="button"
                    data-testid="settings-open-mods-btn"
                    onClick={handleOpenModsFolder}
                    style={{
                      flex: 1,
                      minWidth: '190px',
                      display: 'inline-flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      gap: '7px',
                      padding: '8px 12px',
                      borderRadius: '11px',
                      border: '1.5px solid #072D59',
                      background: '#FD6E8E',
                      color: '#072D59',
                      fontSize: '12px',
                      fontWeight: 800,
                      cursor: 'pointer'
                    }}
                  >
                    <Box size={14} strokeWidth={2.2} />
                    <span>Buka Folder Mod Blender (.glb)</span>
                  </button>
                </div>
              </div>
            </div>
          </div>

          {/* BAGIAN 2B: KEHIDUPAN KOTA (LALU LINTAS & PEJALAN KAKI) */}
          <div>
            <div
              className="inset-header"
              style={{
                fontSize: '11px',
                fontWeight: 800,
                color: 'var(--label)',
                letterSpacing: '0.06em',
                textTransform: 'uppercase',
                marginBottom: '8px'
              }}
            >
              KEHIDUPAN KOTA &amp; SIMULASI
            </div>
            <div
              className="inset-group"
              style={{
                background: '#FFFFFF',
                borderRadius: '16px',
                border: '1.5px solid rgba(7, 45, 89, 0.14)',
                boxShadow: '0 4px 12px rgba(7, 45, 89, 0.06)',
                overflow: 'hidden',
                color: 'var(--label)',
                '--label': '#072D59',
                '--label-secondary': 'rgba(7, 45, 89, 0.70)',
                '--labelSecondary': 'rgba(7, 45, 89, 0.70)',
                '--foreground': '#072D59',
                '--fill-control': '#DBF2FC',
                '--hairline': 'rgba(7, 45, 89, 0.16)',
              } as React.CSSProperties}
            >
              {/* Switch Kehidupan Kota */}
              <div
                className="inset-row"
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  padding: '12px 16px',
                  borderBottom: '1px solid rgba(7, 45, 89, 0.08)'
                }}
              >
                <div>
                  <div style={{ fontSize: '13px', fontWeight: 700, color: 'var(--label)' }}>
                    Kehidupan Kota (Lalu Lintas &amp; Pejalan Kaki)
                  </div>
                  <div style={{ fontSize: '11px', color: 'var(--label-secondary)', marginTop: '2px', fontWeight: 500 }}>
                    Kendaraan lajur kiri Nusantara dan pejalan kaki di trotoar serta plaza
                  </div>
                </div>
                <label className="ios-switch">
                  <input
                    type="checkbox"
                    aria-label="Kehidupan Kota (Lalu Lintas & Pejalan Kaki)"
                    checked={urbanLifeEnabled}
                    onChange={(e) => {
                      setUrbanLifeEnabled(e.target.checked);
                      proceduralAudio.playClick();
                    }}
                  />
                  <span className="ios-switch-slider" />
                </label>
              </div>

              {/* Switch Tanpa Kendaraan (No Kendaraan) */}
              <div
                className="inset-row"
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  padding: '12px 16px',
                  borderBottom: '1px solid rgba(7, 45, 89, 0.08)',
                  opacity: urbanLifeEnabled ? 1 : 0.55,
                  transition: 'opacity 0.2s ease'
                }}
              >
                <div>
                  <div style={{ fontSize: '13px', fontWeight: 700, color: 'var(--label)' }}>
                    Tanpa Kendaraan (No Kendaraan)
                  </div>
                  <div style={{ fontSize: '11px', color: 'var(--label-secondary)', marginTop: '2px', fontWeight: 500 }}>
                    Menonaktifkan seluruh mobil, skuter, bus BRT, dan kendaraan parkir di kota
                  </div>
                </div>
                <label className="ios-switch">
                  <input
                    type="checkbox"
                    aria-label="Tanpa Kendaraan (No Kendaraan)"
                    checked={noVehicles}
                    onChange={(e) => {
                      setNoVehicles(e.target.checked);
                      proceduralAudio.playClick();
                    }}
                  />
                  <span className="ios-switch-slider" />
                </label>
              </div>

              {/* Switch Tanpa NPC (No NPC) */}
              <div
                className="inset-row"
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  padding: '12px 16px',
                  borderBottom: '1px solid rgba(7, 45, 89, 0.08)',
                  opacity: urbanLifeEnabled ? 1 : 0.55,
                  transition: 'opacity 0.2s ease'
                }}
              >
                <div>
                  <div style={{ fontSize: '13px', fontWeight: 700, color: 'var(--label)' }}>
                    Tanpa NPC (No NPC)
                  </div>
                  <div style={{ fontSize: '11px', color: 'var(--label-secondary)', marginTop: '2px', fontWeight: 500 }}>
                    Menonaktifkan seluruh pejalan kaki (NPC) di trotoar dan plaza
                  </div>
                </div>
                <label className="ios-switch">
                  <input
                    type="checkbox"
                    aria-label="Tanpa NPC (No NPC)"
                    checked={noNpcs}
                    onChange={(e) => {
                      setNoNpcs(e.target.checked);
                      proceduralAudio.playClick();
                    }}
                  />
                  <span className="ios-switch-slider" />
                </label>
              </div>

              {/* Switch Konstruksi Instan (Tanpa Tahap Konstruksi 2.5s) */}
              <div
                className="inset-row"
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  padding: '12px 16px',
                  borderBottom: '1px solid rgba(7, 45, 89, 0.08)'
                }}
              >
                <div>
                  <div style={{ fontSize: '13px', fontWeight: 700, color: 'var(--label)' }}>
                    Instan (Tanpa Tahap Konstruksi)
                  </div>
                  <div style={{ fontSize: '11px', color: 'var(--label-secondary)', marginTop: '2px', fontWeight: 500 }}>
                    Bangunan langsung berdiri penuh tanpa animasi konstruksi bertahap 2,5 detik
                  </div>
                </div>
                <label className="ios-switch">
                  <input
                    type="checkbox"
                    aria-label="Instan (Tanpa Tahap Konstruksi)"
                    checked={instantConstruction}
                    onChange={(e) => {
                      setInstantConstruction(e.target.checked);
                      proceduralAudio.playClick();
                    }}
                  />
                  <span className="ios-switch-slider" />
                </label>
              </div>

              {/* Segmented Control Kepadatan Kehidupan Kota */}
              <div
                className="inset-row"
                style={{
                  display: 'flex',
                  flexDirection: 'column',
                  alignItems: 'stretch',
                  gap: '10px',
                  padding: '14px 16px',
                  opacity: urbanLifeEnabled && !(noVehicles && noNpcs) ? 1 : 0.55,
                  transition: 'opacity 0.2s ease'
                }}
              >
                <div>
                  <div style={{ fontSize: '13px', fontWeight: 700, color: 'var(--label)' }}>
                    Kepadatan Aktivitas Kota
                  </div>
                  <div style={{ fontSize: '11px', color: 'var(--label-secondary)', marginTop: '2px', fontWeight: 500 }}>
                    Atur volume kendaraan dan pejalan kaki aktif tanpa membebani GPU
                  </div>
                </div>
                <SegmentedControl<UrbanLifeDensity>
                  ariaLabel="Kepadatan Kehidupan Kota"
                  options={[
                    { value: 'low', label: 'Sepi' },
                    { value: 'normal', label: 'Normal' },
                    { value: 'high', label: 'Ramai' }
                  ]}
                  value={urbanLifeDensity}
                  onChange={(d) => {
                    setUrbanLifeDensity(d);
                    proceduralAudio.playClick();
                  }}
                  style={{
                    width: '100%',
                    backgroundColor: '#DBF2FC',
                    border: '1.5px solid rgba(7, 45, 89, 0.16)'
                  }}
                />
              </div>
            </div>
          </div>

          {/* BAGIAN 3: SUARA & KAMERA */}
          <div>
            <div
              className="inset-header"
              style={{
                fontSize: '11px',
                fontWeight: 800,
                color: 'var(--label)',
                letterSpacing: '0.06em',
                textTransform: 'uppercase',
                marginBottom: '8px'
              }}
            >
              SUARA &amp; KAMERA
            </div>
            <div
              className="inset-group"
              style={{
                background: '#FFFFFF',
                borderRadius: '16px',
                border: '1.5px solid rgba(7, 45, 89, 0.14)',
                boxShadow: '0 4px 12px rgba(7, 45, 89, 0.06)',
                overflow: 'hidden',
                color: 'var(--label)',
                '--label': '#072D59',
                '--label-secondary': 'rgba(7, 45, 89, 0.70)',
                '--labelSecondary': 'rgba(7, 45, 89, 0.70)',
                '--foreground': '#072D59',
                '--fill-control': '#DBF2FC',
                '--hairline': 'rgba(7, 45, 89, 0.16)',
              } as React.CSSProperties}
            >
              {/* Toggle Efek Suara Interaksi */}
              <div
                className="inset-row"
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  padding: '12px 16px',
                  borderBottom: '1px solid rgba(7, 45, 89, 0.08)'
                }}
              >
                <div>
                  <div style={{ fontSize: '13px', fontWeight: 700, color: 'var(--label)' }}>
                    Efek Suara Interaksi
                  </div>
                  <div style={{ fontSize: '11px', color: 'var(--label-secondary)', marginTop: '2px', fontWeight: 500 }}>
                    Suara tombol antarmuka, penempatan jalan, dan konstruksi bangunan
                  </div>
                </div>
                <label className="ios-switch">
                  <input
                    type="checkbox"
                    checked={soundEnabled}
                    onChange={handleSoundToggle}
                  />
                  <span className="ios-switch-slider" />
                </label>
              </div>

              {/* Toggle Suara Suasana Kota */}
              <div
                className="inset-row"
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  padding: '12px 16px',
                  borderBottom: '1px solid rgba(7, 45, 89, 0.08)'
                }}
              >
                <div>
                  <div style={{ fontSize: '13px', fontWeight: 700, color: 'var(--label)' }}>
                    Suara Suasana Kota
                  </div>
                  <div style={{ fontSize: '11px', color: 'var(--label-secondary)', marginTop: '2px', fontWeight: 500 }}>
                    Efek angin tropis, tetesan hujan, dan hembusan udara lingkungan
                  </div>
                </div>
                <label className="ios-switch">
                  <input
                    type="checkbox"
                    checked={ambientSound}
                    onChange={(e) => setAmbientSound(e.target.checked)}
                  />
                  <span className="ios-switch-slider" />
                </label>
              </div>

              {/* Slider Kecepatan Geser & Putar Kamera (Sensitivitas) */}
              <div
                className="inset-row"
                style={{
                  display: 'flex',
                  flexDirection: 'column',
                  alignItems: 'stretch',
                  gap: '8px',
                  padding: '12px 16px'
                }}
              >
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                  <div>
                    <div style={{ fontSize: '13px', fontWeight: 700, color: 'var(--label)' }}>
                      Sensitivitas Kamera &amp; Mousepad
                    </div>
                    <div style={{ fontSize: '11px', color: 'var(--label-secondary)', marginTop: '2px', fontWeight: 500 }}>
                      Responsivitas pergerakan kamera saat digeser atau diputar
                    </div>
                  </div>
                  <span
                    style={{
                      fontFamily: 'var(--font-mono)',
                      fontSize: '13px',
                      fontWeight: 700,
                      color: 'var(--label)'
                    }}
                  >
                    {mousepadSensitivity.toFixed(1)}x
                  </span>
                </div>
                <input
                  type="range"
                  min="0.2"
                  max="3.0"
                  step="0.1"
                  value={mousepadSensitivity}
                  onChange={(e) => setMousepadSensitivity(parseFloat(e.target.value))}
                  className="ios-slider"
                  aria-label="Sensitivitas Kamera"
                  style={{
                    width: '100%',
                    height: '6px',
                    borderRadius: '9999px',
                    accentColor: '#FD6E8E',
                    cursor: 'pointer'
                  }}
                />
              </div>
            </div>
          </div>

          {/* BAGIAN 4: PENGEMBANG (Collapsible) */}
          <div style={{ marginTop: '4px' }}>
            <button
              onClick={() => setDevSectionOpen(!devSectionOpen)}
              style={{
                width: '100%',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                padding: '8px 4px',
                background: 'transparent',
                border: 'none',
                cursor: 'pointer',
                fontSize: '11px',
                fontWeight: 800,
                color: 'var(--label)',
                letterSpacing: '0.06em',
                textTransform: 'uppercase'
              }}
            >
              <span>PENGEMBANG &amp; DIAGNOSTIK</span>
              <ChevronDown
                size={14}
                style={{
                  transform: devSectionOpen ? 'rotate(180deg)' : 'none',
                  transition: 'transform 0.2s ease',
                  color: 'var(--label)'
                }}
              />
            </button>

            {devSectionOpen && (
              <div
                className="inset-group"
                style={{
                  marginTop: '6px',
                  background: '#FFFFFF',
                  borderRadius: '16px',
                  border: '1.5px solid rgba(7, 45, 89, 0.14)',
                  boxShadow: '0 4px 12px rgba(7, 45, 89, 0.06)',
                  overflow: 'hidden',
                  color: 'var(--label)',
                  '--label': '#072D59',
                  '--label-secondary': 'rgba(7, 45, 89, 0.70)',
                  '--foreground': '#072D59',
                  '--fill-control': '#DBF2FC',
                } as React.CSSProperties}
              >
                {/* Indikator FPS */}
                <div
                  className="inset-row"
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    padding: '12px 16px',
                    borderBottom: '1px solid rgba(7, 45, 89, 0.08)'
                  }}
                >
                  <div>
                    <div style={{ fontSize: '13px', fontWeight: 700, color: 'var(--label)' }}>
                      Indikator FPS Real-Time
                    </div>
                    <div style={{ fontSize: '11px', color: 'var(--label-secondary)', marginTop: '2px', fontWeight: 500 }}>
                      Tampilkan kapsul frame rate rendering real-time di bilah atas
                    </div>
                  </div>
                  <label className="ios-switch">
                    <input
                      type="checkbox"
                      checked={showFps}
                      onChange={toggleShowFps}
                    />
                    <span className="ios-switch-slider" />
                  </label>
                </div>

                {/* Telemetri 3-Zona LOD (Tahap 2 / T2.6) */}
                <div
                  className="inset-row"
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    padding: '12px 16px',
                    borderBottom: '1px solid rgba(7, 45, 89, 0.08)'
                  }}
                >
                  <div>
                    <div style={{ fontSize: '13px', fontWeight: 700, color: 'var(--label)' }}>
                      Telemetri 3-Zona LOD Real-Time
                    </div>
                    <div style={{ fontSize: '11px', color: 'var(--label-secondary)', marginTop: '2px', fontWeight: 500 }}>
                      Tampilkan jumlah gedung di Zona 0 (dekat), 1 (menengah), dan 2 (jauh) di bilah atas
                    </div>
                  </div>
                  <label className="ios-switch">
                    <input
                      type="checkbox"
                      checked={showLODOverlay}
                      onChange={toggleShowLODOverlay}
                    />
                    <span className="ios-switch-slider" />
                  </label>
                </div>

                {/* Profiler Performa In-Game (FPS, Draw Calls, VRAM, WASM ABI 560, Sweep 2000m) */}
                <div
                  className="inset-row"
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    padding: '12px 16px',
                    borderBottom: '1px solid rgba(7, 45, 89, 0.08)'
                  }}
                >
                  <div>
                    <div style={{ fontSize: '13px', fontWeight: 700, color: 'var(--label)' }}>
                      Profiler Performa In-Game (ABI 560)
                    </div>
                    <div style={{ fontSize: '11px', color: 'var(--label-secondary)', marginTop: '2px', fontWeight: 500 }}>
                      Grafik frame-time, draw calls, triangles, estimasi VRAM, &amp; Benchmark Sweep 2000m
                    </div>
                  </div>
                  <label className="ios-switch">
                    <input
                      type="checkbox"
                      checked={showPerformanceProfiler}
                      onChange={toggleShowPerformanceProfiler}
                    />
                    <span className="ios-switch-slider" />
                  </label>
                </div>

                {/* Status Aset Blender 3D (GLB) */}
                <div
                  className="inset-row"
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    gap: '12px',
                    padding: '12px 16px',
                  }}
                >
                  <div>
                    <div style={{ fontSize: '13px', fontWeight: 700, color: 'var(--label)' }}>
                      Status Aset Blender 3D (GLB)
                    </div>
                    <div
                      style={{
                        fontSize: '11px',
                        color: 'var(--label-secondary)',
                        marginTop: '2px',
                        fontWeight: 500,
                        fontFamily: "'JetBrains Mono', monospace",
                      }}
                    >
                      {blenderStatus.customLoadedCount} kustom / {blenderStatus.fallbackCount} prosedural (total {blenderStatus.totalSlots} slot)
                    </div>
                  </div>
                  <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap', justifyContent: 'flex-end' }}>
                    <button
                      type="button"
                      onClick={() => setStudioOpen(true)}
                      style={{
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: '6px',
                        padding: '6px 12px',
                        borderRadius: '10px',
                        border: 'none',
                        background: '#FD6E8E',
                        color: '#072D59',
                        fontSize: '11px',
                        fontWeight: 800,
                        cursor: 'pointer',
                        whiteSpace: 'nowrap',
                      }}
                    >
                      <Box size={12} />
                      Buka Blender 3D Asset Studio
                    </button>
                    <button
                      type="button"
                      onClick={handleReloadBlenderAssets}
                      disabled={reloadingBlender}
                      style={{
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: '6px',
                        padding: '6px 12px',
                        borderRadius: '10px',
                        border: '1px solid rgba(7, 45, 89, 0.18)',
                        background: '#DBF2FC',
                        color: '#072D59',
                        fontSize: '11px',
                        fontWeight: 700,
                        cursor: reloadingBlender ? 'wait' : 'pointer',
                        whiteSpace: 'nowrap',
                      }}
                    >
                      <RefreshCw size={12} />
                      {reloadingBlender ? 'Memuat...' : 'Muat Ulang Aset GLB'}
                    </button>
                  </div>
                </div>
              </div>
            )}
          </div>

          {/* Modal Footer Done Button */}
          <div style={{ display: 'flex', justifyContent: 'flex-end', marginTop: '8px' }}>
            <button
              onClick={onClose}
              className="btn-3d-pastel-pink"
              style={{
                padding: '9px 28px',
                borderRadius: '12px',
                fontWeight: 700,
                fontSize: '13px',
                cursor: 'pointer'
              }}
            >
              Selesai
            </button>
          </div>
        </div>
      </div>
      {studioOpen && (
        <Suspense fallback={null}>
          <BlenderAssetStudioModal
            isOpen={studioOpen}
            onClose={() => {
              setStudioOpen(false);
              setBlenderStatus(blenderAssetManager.getStatusSummary());
            }}
            onReloadWorld={async () => {
              const next = engine?.reloadBlenderAssets
                ? await engine.reloadBlenderAssets()
                : await blenderAssetManager.reloadAll();
              setBlenderStatus(next);
            }}
          />
        </Suspense>
      )}
    </div>
  );
};
