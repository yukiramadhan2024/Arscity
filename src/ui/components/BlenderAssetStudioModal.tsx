import React, { useEffect, useMemo, useRef, useState } from 'react';
import * as THREE from 'three';
import {
  X,
  Upload,
  RotateCcw,
  Download,
  RefreshCw,
  Box,
  CheckCircle2,
  AlertCircle,
  FolderOpen,
} from 'lucide-react';
import {
  blenderAssetManager,
  ALL_BLENDER_CATEGORIES,
  type BlenderAssetCategory,
  type BlenderSlotView,
  type BlenderYawDeg,
} from '../../assets/BlenderAssetManager';
import { getDesktopBridge } from '../../core/desktop/DesktopBridge';
import { useModalA11y } from '../hooks/useModalA11y';
import { proceduralAudio } from '../../audio/ProceduralAudio';

interface BlenderAssetStudioModalProps {
  isOpen: boolean;
  onClose: () => void;
  onReloadWorld?: () => Promise<void> | void;
}

const CATEGORY_LABELS: Record<BlenderAssetCategory, string> = {
  vehicles: 'Kendaraan',
  npcs: 'NPC',
  trees: 'Pohon',
  props: 'Properti',
  furniture: 'Perabot',
  buildings: 'Bangunan',
};

const YAW_OPTIONS: BlenderYawDeg[] = [0, 90, 180, 270];

const FONT_SANS = "'Plus Jakarta Sans', system-ui, sans-serif";
const FONT_MONO = "'JetBrains Mono', ui-monospace, monospace";

function formatBytes(bytes: number): string {
  if (!bytes || bytes <= 0) return '-';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

/**
 * Interactive 3D Turntable Mini-Preview for a selected Blender `.glb` slot.
 * Shows ground grid, `+Z` forward arrow, and orbits smoothly on pointer drag.
 * Degrades cleanly to a diagnostic info card when WebGL is unavailable.
 */
const TurntablePreview: React.FC<{ slot: BlenderSlotView | null; revision: number }> = ({
  slot,
  revision,
}) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const yawRef = useRef<number>(0.65);
  const draggingRef = useRef<boolean>(false);
  const lastXRef = useRef<number>(0);
  const [webglUnavailable, setWebglUnavailable] = useState<boolean>(false);

  useEffect(() => {
    const host = containerRef.current;
    if (!host || !slot || !slot.hasCustomOverride) {
      setWebglUnavailable(false);
      return;
    }

    let renderer: THREE.WebGLRenderer | null = null;
    try {
      renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
    } catch {
      setWebglUnavailable(true);
      return;
    }

    const width = Math.max(240, host.clientWidth || 320);
    const height = Math.max(180, host.clientHeight || 220);
    renderer.setSize(width, height);
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    host.innerHTML = '';
    host.appendChild(renderer.domElement);

    const scene = new THREE.Scene();
    scene.background = new THREE.Color(0xedf7fd);

    const camera = new THREE.PerspectiveCamera(42, width / height, 0.1, 200);
    const ambient = new THREE.AmbientLight(0xffffff, 0.85);
    const keyLight = new THREE.DirectionalLight(0xfff5e6, 1.35);
    keyLight.position.set(6, 10, 8);
    const rimLight = new THREE.DirectionalLight(0xcbe8ff, 0.6);
    rimLight.position.set(-6, 4, -6);
    scene.add(ambient, keyLight, rimLight);

    const pivot = new THREE.Group();
    scene.add(pivot);

    const grid = new THREE.GridHelper(10, 10, 0x072d59, 0xb8d9ec);
    if (Array.isArray(grid.material)) {
      grid.material.forEach((m) => {
        m.transparent = true;
        m.opacity = 0.35;
      });
    } else {
      grid.material.transparent = true;
      grid.material.opacity = 0.35;
    }
    scene.add(grid);

    const forwardArrow = new THREE.ArrowHelper(
      new THREE.Vector3(0, 0, 1),
      new THREE.Vector3(0, 0.04, 0),
      2.2,
      0xfd6e8e,
      0.42,
      0.24
    );
    scene.add(forwardArrow);

    const clone = blenderAssetManager.buildCalibratedSceneClone(slot.category, slot.key);
    let camDist = 5.5;
    let lookY = 1.0;
    if (clone) {
      pivot.add(clone);
      const box = new THREE.Box3().setFromObject(clone);
      const size = new THREE.Vector3();
      const center = new THREE.Vector3();
      box.getSize(size);
      box.getCenter(center);
      const maxDim = Math.max(size.x, size.y, size.z, 1.2);
      camDist = maxDim * 1.95;
      lookY = Math.max(0.4, center.y);
      forwardArrow.setLength(Math.max(1.5, maxDim * 0.72), 0.38, 0.22);
    }

    let rafId = 0;
    const renderLoop = () => {
      if (!draggingRef.current) {
        yawRef.current += 0.006;
      }
      camera.position.set(
        Math.sin(yawRef.current) * camDist,
        lookY + camDist * 0.42,
        Math.cos(yawRef.current) * camDist
      );
      camera.lookAt(0, lookY, 0);
      renderer?.render(scene, camera);
      rafId = requestAnimationFrame(renderLoop);
    };
    rafId = requestAnimationFrame(renderLoop);

    const onDown = (e: PointerEvent) => {
      draggingRef.current = true;
      lastXRef.current = e.clientX;
    };
    const onMove = (e: PointerEvent) => {
      if (!draggingRef.current) return;
      const dx = e.clientX - lastXRef.current;
      lastXRef.current = e.clientX;
      yawRef.current -= dx * 0.012;
    };
    const onUp = () => {
      draggingRef.current = false;
    };

    const dom = renderer.domElement;
    dom.addEventListener('pointerdown', onDown);
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);

    return () => {
      cancelAnimationFrame(rafId);
      dom.removeEventListener('pointerdown', onDown);
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      grid.geometry.dispose();
      if (Array.isArray(grid.material)) {
        grid.material.forEach((m) => m.dispose());
      } else {
        grid.material.dispose();
      }
      forwardArrow.dispose();
      scene.traverse((obj) => {
        const mesh = obj as THREE.Mesh;
        if (!mesh.isMesh) return;
        mesh.geometry?.dispose();
      });
      renderer?.dispose();
      host.innerHTML = '';
    };
  }, [slot?.category, slot?.key, slot?.hasCustomOverride, revision]);

  if (!slot || !slot.hasCustomOverride) {
    return (
      <div
        style={{
          height: '210px',
          borderRadius: '14px',
          background: '#EDF7FD',
          border: '1.5px dashed rgba(7, 45, 89, 0.22)',
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'center',
          justifyContent: 'center',
          gap: '8px',
          color: '#072D59',
          fontFamily: FONT_SANS,
        }}
      >
        <Box size={28} color="#072D59" style={{ opacity: 0.55 }} />
        <div style={{ fontSize: '12px', fontWeight: 700 }}>
          Menggunakan Model Prosedural Bawaan
        </div>
        <div style={{ fontSize: '11px', opacity: 0.68 }}>
          Seret &amp; lepas file .glb ke area unggah untuk melihat pratinjau 3D
        </div>
      </div>
    );
  }

  if (webglUnavailable) {
    return (
      <div
        style={{
          height: '210px',
          borderRadius: '14px',
          background: '#EDF7FD',
          border: '1.5px solid rgba(7, 45, 89, 0.16)',
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'center',
          justifyContent: 'center',
          gap: '6px',
          color: '#072D59',
          fontFamily: FONT_MONO,
          fontSize: '11px',
        }}
      >
        <AlertCircle size={22} color="#072D59" />
        <div>Pratinjau WebGL tidak tersedia di perangkat ini</div>
        <div>{slot.metadata?.fileName}</div>
      </div>
    );
  }

  return (
    <div style={{ position: 'relative', height: '210px', borderRadius: '14px', overflow: 'hidden', border: '1.5px solid rgba(7, 45, 89, 0.16)' }}>
      <div ref={containerRef} style={{ width: '100%', height: '100%', cursor: 'grab' }} />
      <div
        style={{
          position: 'absolute',
          left: '10px',
          bottom: '8px',
          padding: '3px 8px',
          borderRadius: '8px',
          background: 'rgba(255, 255, 255, 0.92)',
          border: '1px solid rgba(7, 45, 89, 0.14)',
          fontSize: '10px',
          fontWeight: 700,
          fontFamily: FONT_MONO,
          color: '#072D59',
          pointerEvents: 'none',
        }}
      >
        Panah Merah Muda = Arah Depan (+Z)
      </div>
    </div>
  );
};

export const BlenderAssetStudioModal: React.FC<BlenderAssetStudioModalProps> = ({
  isOpen,
  onClose,
  onReloadWorld,
}) => {
  const modalRef = useModalA11y(isOpen, onClose);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [activeCategory, setActiveCategory] = useState<BlenderAssetCategory>('vehicles');
  const [selectedKey, setSelectedKey] = useState<string>('mpv');
  const [revision, setRevision] = useState<number>(0);
  const [isDragOver, setIsDragOver] = useState<boolean>(false);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [busy, setBusy] = useState<boolean>(false);
  const desktopBridge = getDesktopBridge();
  const isHotReloadActive = blenderAssetManager.isAutoHotReloadActive();

  const slots = useMemo(
    () => blenderAssetManager.listCategorySlots(activeCategory),
    [activeCategory, revision, isOpen]
  );

  useEffect(() => {
    if (slots.length > 0 && !slots.some((s) => s.key === selectedKey)) {
      setSelectedKey(slots[0].key);
    }
  }, [slots, selectedKey]);

  const selectedSlot = useMemo(
    () => slots.find((s) => s.key === selectedKey) ?? slots[0] ?? null,
    [slots, selectedKey]
  );

  if (!isOpen) return null;

  const triggerReload = async () => {
    setRevision((r) => r + 1);
    if (onReloadWorld) {
      await onReloadWorld();
    }
  };

  const handleFileImport = async (file: File | null | undefined) => {
    if (!file || !selectedSlot) return;
    if (!/\.(glb|gltf)$/i.test(file.name)) {
      setStatusMessage('Format tidak didukung. Pilih file .glb atau .gltf.');
      return;
    }
    setBusy(true);
    setStatusMessage(null);
    try {
      const meta = await blenderAssetManager.uploadSlotGlb(
        selectedSlot.category,
        selectedSlot.key,
        file,
        file.name
      );
      proceduralAudio.playClick();
      setStatusMessage(
        `Berhasil memuat ${meta.fileName} (${meta.triangleCount.toLocaleString()} segitiga) ke penyimpanan lokal.`
      );
      await triggerReload();
    } catch {
      setStatusMessage('Gagal memproses file GLB. Pastikan file valid & terkompresi glTF 2.0.');
    } finally {
      setBusy(false);
    }
  };

  const handleCalibrationChange = async (
    patch: { yawDeg?: BlenderYawDeg; scaleMultiplier?: number; autoFit?: boolean }
  ) => {
    if (!selectedSlot) return;
    await blenderAssetManager.setSlotCalibration(
      selectedSlot.category,
      selectedSlot.key,
      patch
    );
    await triggerReload();
  };

  const handleResetSlot = async () => {
    if (!selectedSlot) return;
    setBusy(true);
    try {
      await blenderAssetManager.resetSlotToProcedural(
        selectedSlot.category,
        selectedSlot.key
      );
      setStatusMessage(`Slot ${selectedSlot.label} dikembalikan ke model prosedural.`);
      await triggerReload();
    } finally {
      setBusy(false);
    }
  };

  const handleExportManifest = () => {
    const json = blenderAssetManager.exportUpdatedManifestJson();
    const blob = new Blob([json], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'manifest.json';
    a.click();
    URL.revokeObjectURL(url);
    proceduralAudio.playClick();
    setStatusMessage('manifest.json diekspor. Salin ke public/models/manifest.json.');
  };

  return (
    <div
      className="modal-overlay interactive"
      role="dialog"
      aria-modal="true"
      aria-labelledby="blender-studio-title"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      style={{
        position: 'fixed',
        inset: 0,
        backgroundColor: 'rgba(7, 45, 89, 0.42)',
        backdropFilter: 'blur(6px)',
        WebkitBackdropFilter: 'blur(6px)',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        zIndex: 1100,
        padding: '16px',
        fontFamily: FONT_SANS,
      }}
    >
      <div
        ref={modalRef}
        style={{
          width: '860px',
          maxWidth: '96vw',
          maxHeight: '90vh',
          background: '#DBF2FC',
          color: '#072D59',
          borderRadius: '20px',
          border: '1.5px solid rgba(7, 45, 89, 0.16)',
          boxShadow: '0 20px 44px rgba(7, 45, 89, 0.22)',
          display: 'flex',
          flexDirection: 'column',
          overflow: 'hidden',
        }}
      >
        {/* Header */}
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            padding: '16px 20px',
            borderBottom: '1px solid rgba(7, 45, 89, 0.12)',
            background: '#FFFFFF',
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
            <Box size={20} color="#072D59" />
            <div>
              <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                <h2
                  id="blender-studio-title"
                  style={{ margin: 0, fontSize: '16px', fontWeight: 800, color: '#072D59' }}
                >
                  Blender 3D Asset Studio
                </h2>
                <span
                  data-testid="blender-studio-hotreload-badge"
                  style={{
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: '5px',
                    padding: '2px 9px',
                    borderRadius: '9999px',
                    background: isHotReloadActive ? '#072D59' : '#DBF2FC',
                    color: isHotReloadActive ? '#DBF2FC' : '#072D59',
                    border: '1px solid rgba(7, 45, 89, 0.22)',
                    fontSize: '10px',
                    fontWeight: 800,
                    fontFamily: FONT_MONO,
                  }}
                >
                  <span
                    style={{
                      width: '6px',
                      height: '6px',
                      borderRadius: '50%',
                      background: isHotReloadActive ? '#FC8296' : '#64748B',
                    }}
                  />
                  <span>
                    {isHotReloadActive
                      ? 'Auto Hot-Reload Mods Aktif'
                      : 'Hot-Reload Otomatis di Desktop'}
                  </span>
                </span>
              </div>
              <div style={{ fontSize: '11px', color: 'rgba(7, 45, 89, 0.68)', fontWeight: 500 }}>
                Drop-in .GLB + Draco tersimpan permanen di lokal &amp; otomatis tersinkronisasi dari Documents\Arscity\Mods
              </div>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Tutup Asset Studio"
            style={{
              width: '32px',
              height: '32px',
              borderRadius: '10px',
              border: '1px solid rgba(7, 45, 89, 0.14)',
              background: '#DBF2FC',
              color: '#072D59',
              display: 'inline-flex',
              alignItems: 'center',
              justifyContent: 'center',
              cursor: 'pointer',
            }}
          >
            <X size={16} />
          </button>
        </div>

        {/* 6 Category Tabs */}
        <div
          style={{
            display: 'flex',
            gap: '6px',
            padding: '10px 20px',
            borderBottom: '1px solid rgba(7, 45, 89, 0.10)',
            overflowX: 'auto',
          }}
        >
          {ALL_BLENDER_CATEGORIES.map((cat) => {
            const active = cat === activeCategory;
            return (
              <button
                key={cat}
                type="button"
                onClick={() => {
                  setActiveCategory(cat);
                  proceduralAudio.playClick();
                }}
                style={{
                  padding: '6px 14px',
                  borderRadius: '10px',
                  border: active ? '1.5px solid #072D59' : '1px solid rgba(7, 45, 89, 0.16)',
                  background: active ? '#072D59' : '#FFFFFF',
                  color: active ? '#DBF2FC' : '#072D59',
                  fontSize: '12px',
                  fontWeight: 700,
                  cursor: 'pointer',
                  whiteSpace: 'nowrap',
                }}
              >
                {CATEGORY_LABELS[cat]}
              </button>
            );
          })}
        </div>

        {/* Body Split */}
        <div
          style={{
            display: 'grid',
            gridTemplateColumns: '260px 1fr',
            gap: '16px',
            padding: '16px 20px',
            flex: 1,
            minHeight: 0,
            overflowY: 'auto',
          }}
        >
          {/* Left Slot List */}
          <div style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
            {slots.map((s) => {
              const isSelected = selectedSlot?.key === s.key;
              return (
                <button
                  key={s.key}
                  type="button"
                  onClick={() => {
                    setSelectedKey(s.key);
                    setStatusMessage(null);
                  }}
                  style={{
                    textAlign: 'left',
                    padding: '10px 12px',
                    borderRadius: '12px',
                    border: isSelected ? '1.5px solid #072D59' : '1px solid rgba(7, 45, 89, 0.12)',
                    background: isSelected ? '#FFFFFF' : 'rgba(255, 255, 255, 0.72)',
                    color: '#072D59',
                    cursor: 'pointer',
                    display: 'flex',
                    flexDirection: 'column',
                    gap: '4px',
                  }}
                >
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '8px' }}>
                    <span style={{ fontSize: '12px', fontWeight: 700 }}>{s.label}</span>
                    <span
                      style={{
                        fontSize: '9.5px',
                        fontWeight: 700,
                        fontFamily: FONT_MONO,
                        padding: '2px 6px',
                        borderRadius: '999px',
                        background: s.hasCustomOverride ? '#FD6E8E' : '#DBF2FC',
                        color: '#072D59',
                        whiteSpace: 'nowrap',
                      }}
                    >
                      {s.hasCustomOverride ? 'Kustom GLB' : 'Prosedural'}
                    </span>
                  </div>
                  <div style={{ fontSize: '10px', fontFamily: FONT_MONO, opacity: 0.65 }}>
                    {s.key} {s.metadata ? `· ${formatBytes(s.metadata.sizeBytes)}` : ''}
                  </div>
                </button>
              );
            })}
          </div>

          {/* Right Preview & Calibration Panel */}
          <div
            style={{
              background: '#FFFFFF',
              borderRadius: '16px',
              border: '1.5px solid rgba(7, 45, 89, 0.12)',
              padding: '14px',
              display: 'flex',
              flexDirection: 'column',
              gap: '12px',
            }}
          >
            <TurntablePreview slot={selectedSlot} revision={revision} />

            {/* Telemetry row */}
            {selectedSlot?.metadata && (
              <div
                style={{
                  display: 'grid',
                  gridTemplateColumns: 'repeat(4, minmax(0, 1fr))',
                  gap: '8px',
                  fontFamily: FONT_MONO,
                  fontSize: '10.5px',
                }}
              >
                <div style={{ background: '#EDF7FD', padding: '7px 9px', borderRadius: '10px' }}>
                  <div style={{ opacity: 0.65, fontSize: '9px' }}>SEGITIGA</div>
                  <div style={{ fontWeight: 700 }}>{selectedSlot.metadata.triangleCount.toLocaleString()}</div>
                </div>
                <div style={{ background: '#EDF7FD', padding: '7px 9px', borderRadius: '10px' }}>
                  <div style={{ opacity: 0.65, fontSize: '9px' }}>MATERIAL</div>
                  <div style={{ fontWeight: 700 }}>{selectedSlot.metadata.materialCount}</div>
                </div>
                <div style={{ background: '#EDF7FD', padding: '7px 9px', borderRadius: '10px' }}>
                  <div style={{ opacity: 0.65, fontSize: '9px' }}>DIMENSI (M)</div>
                  <div style={{ fontWeight: 700 }}>
                    {selectedSlot.metadata.dimensions.width}x{selectedSlot.metadata.dimensions.height}x{selectedSlot.metadata.dimensions.length}
                  </div>
                </div>
                <div style={{ background: '#EDF7FD', padding: '7px 9px', borderRadius: '10px' }}>
                  <div style={{ opacity: 0.65, fontSize: '9px' }}>ANIMASI</div>
                  <div style={{ fontWeight: 700 }}>
                    {selectedSlot.metadata.animationClips.length > 0
                      ? selectedSlot.metadata.animationClips.join(', ')
                      : 'Statis'}
                  </div>
                </div>
              </div>
            )}

            {/* Drag & Drop GLB Zone */}
            <div
              onDragOver={(e) => {
                e.preventDefault();
                setIsDragOver(true);
              }}
              onDragLeave={() => setIsDragOver(false)}
              onDrop={(e) => {
                e.preventDefault();
                setIsDragOver(false);
                handleFileImport(e.dataTransfer.files?.[0]);
              }}
              onClick={() => fileInputRef.current?.click()}
              style={{
                padding: '14px',
                borderRadius: '12px',
                border: isDragOver ? '2px dashed #FD6E8E' : '1.5px dashed rgba(7, 45, 89, 0.28)',
                background: isDragOver ? 'rgba(253, 110, 142, 0.10)' : '#F5FBFE',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                gap: '10px',
                cursor: busy ? 'wait' : 'pointer',
                fontSize: '12px',
                fontWeight: 700,
                color: '#072D59',
              }}
            >
              <Upload size={16} />
              <span>
                {busy
                  ? 'Memproses model GLB...'
                  : `Seret & lepas .GLB untuk "${selectedSlot?.label ?? ''}" atau klik untuk memilih`}
              </span>
              <input
                ref={fileInputRef}
                type="file"
                accept=".glb,.gltf"
                style={{ display: 'none' }}
                onChange={(e) => {
                  handleFileImport(e.target.files?.[0]);
                  e.target.value = '';
                }}
              />
            </div>

            {/* Calibration Controls */}
            {selectedSlot && (
              <div
                style={{
                  display: 'grid',
                  gridTemplateColumns: '1fr 1fr',
                  gap: '10px',
                  padding: '10px 12px',
                  borderRadius: '12px',
                  background: '#EDF7FD',
                  border: '1px solid rgba(7, 45, 89, 0.10)',
                }}
              >
                <div>
                  <div style={{ fontSize: '10.5px', fontWeight: 700, marginBottom: '6px' }}>
                    Rotasi Yaw (+Z Depan)
                  </div>
                  <div style={{ display: 'flex', gap: '4px' }}>
                    {YAW_OPTIONS.map((deg) => {
                      const active = selectedSlot.calibration.yawDeg === deg;
                      return (
                        <button
                          key={deg}
                          type="button"
                          onClick={() => handleCalibrationChange({ yawDeg: deg })}
                          style={{
                            flex: 1,
                            padding: '5px 0',
                            borderRadius: '8px',
                            border: '1px solid rgba(7, 45, 89, 0.16)',
                            background: active ? '#072D59' : '#FFFFFF',
                            color: active ? '#DBF2FC' : '#072D59',
                            fontFamily: FONT_MONO,
                            fontSize: '11px',
                            fontWeight: 700,
                            cursor: 'pointer',
                          }}
                        >
                          {deg}°
                        </button>
                      );
                    })}
                  </div>
                </div>

                <div>
                  <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '10.5px', fontWeight: 700, marginBottom: '6px' }}>
                    <span>Skala Pengali</span>
                    <span style={{ fontFamily: FONT_MONO }}>
                      {selectedSlot.calibration.scaleMultiplier.toFixed(2)}x
                    </span>
                  </div>
                  <input
                    type="range"
                    min={0.5}
                    max={2.0}
                    step={0.05}
                    value={selectedSlot.calibration.scaleMultiplier}
                    onChange={(e) =>
                      handleCalibrationChange({ scaleMultiplier: parseFloat(e.target.value) })
                    }
                    style={{ width: '100%', accentColor: '#FD6E8E' }}
                  />
                </div>

                <label
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    gap: '8px',
                    fontSize: '11.5px',
                    fontWeight: 700,
                    cursor: 'pointer',
                  }}
                >
                  <input
                    type="checkbox"
                    checked={selectedSlot.calibration.autoFit}
                    onChange={(e) => handleCalibrationChange({ autoFit: e.target.checked })}
                    style={{ accentColor: '#072D59' }}
                  />
                  <span>
                    Auto-Fit Skala Target (
                    {selectedSlot.targetHeightM
                      ? `T ${selectedSlot.targetHeightM}m`
                      : `P ${selectedSlot.targetLengthM ?? '-'}m`}
                    )
                  </span>
                </label>

                <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
                  <button
                    type="button"
                    onClick={handleResetSlot}
                    disabled={!selectedSlot.hasCustomOverride || busy}
                    style={{
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: '5px',
                      padding: '5px 10px',
                      borderRadius: '8px',
                      border: '1px solid rgba(7, 45, 89, 0.18)',
                      background: '#FFFFFF',
                      color: '#072D59',
                      fontSize: '11px',
                      fontWeight: 700,
                      cursor: selectedSlot.hasCustomOverride ? 'pointer' : 'not-allowed',
                      opacity: selectedSlot.hasCustomOverride ? 1 : 0.5,
                    }}
                  >
                    <RotateCcw size={12} />
                    Reset ke Prosedural
                  </button>
                </div>
              </div>
            )}

            {statusMessage && (
              <div
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: '6px',
                  fontSize: '11px',
                  fontWeight: 600,
                  color: '#072D59',
                  background: '#DBF2FC',
                  padding: '7px 10px',
                  borderRadius: '10px',
                }}
              >
                <CheckCircle2 size={14} color="#072D59" />
                <span>{statusMessage}</span>
              </div>
            )}
          </div>
        </div>

        {/* Footer */}
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            padding: '12px 20px',
            borderTop: '1px solid rgba(7, 45, 89, 0.12)',
            background: '#FFFFFF',
            gap: '10px',
          }}
        >
          <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
            {desktopBridge && (
              <button
                type="button"
                data-testid="blender-studio-open-mods-btn"
                onClick={async () => {
                  proceduralAudio.playClick();
                  const res = await desktopBridge.openModsFolder();
                  setStatusMessage(
                    res.ok ? `Folder Mods dibuka: ${res.path}` : (res.error || 'Gagal membuka folder Mods')
                  );
                }}
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: '6px',
                  padding: '8px 14px',
                  borderRadius: '10px',
                  border: '1px solid rgba(7, 45, 89, 0.2)',
                  background: '#072D59',
                  color: '#DBF2FC',
                  fontSize: '12px',
                  fontWeight: 700,
                  cursor: 'pointer',
                }}
              >
                <FolderOpen size={14} />
                Buka Folder Mods
              </button>
            )}
            <button
              type="button"
              onClick={handleExportManifest}
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: '6px',
                padding: '8px 14px',
                borderRadius: '10px',
                border: '1px solid rgba(7, 45, 89, 0.2)',
                background: '#DBF2FC',
                color: '#072D59',
                fontSize: '12px',
                fontWeight: 700,
                cursor: 'pointer',
              }}
            >
              <Download size={14} />
              Ekspor manifest.json
            </button>
            <button
              type="button"
              onClick={triggerReload}
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: '6px',
                padding: '8px 14px',
                borderRadius: '10px',
                border: '1px solid rgba(7, 45, 89, 0.2)',
                background: '#FFFFFF',
                color: '#072D59',
                fontSize: '12px',
                fontWeight: 700,
                cursor: 'pointer',
              }}
            >
              <RefreshCw size={14} />
              Muat Ulang Dunia
            </button>
          </div>
          <button
            type="button"
            onClick={onClose}
            style={{
              padding: '8px 22px',
              borderRadius: '10px',
              border: 'none',
              background: '#FD6E8E',
              color: '#072D59',
              fontSize: '12px',
              fontWeight: 800,
              cursor: 'pointer',
            }}
          >
            Tutup
          </button>
        </div>
      </div>
    </div>
  );
};
