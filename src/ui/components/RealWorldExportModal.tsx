import React, { useState } from 'react';
import { useUIStore } from '../state/useUIStore';
import { RealWorldExporter } from '../../io/RealWorldExporter';
import { GeoJSONImporter, REAL_WORLD_INDONESIA_DISTRICTS, RealWorldDistrictId } from '../../io/GeoJSONImporter';
import { MasterplanSheetExporter } from '../../io/MasterplanSheetExporter';
import { CitySerializer } from '../../io/CitySerializer';
import { UnderlaySettings } from '../../world/UnderlayPlanManager';
import { X, FileCode, Box, Image, Download, Upload, Check, Eye, Layout, MapPin, FileText, Share2, Package } from 'lucide-react';
import { useSnackbarStore } from '../state/useSnackbarStore';
import { useModalA11y } from '../hooks/useModalA11y';

interface RealWorldExportModalProps {
  isOpen: boolean;
  onClose: () => void;
}

export const RealWorldExportModal: React.FC<RealWorldExportModalProps> = ({ isOpen, onClose }) => {
  const modalRef = useModalA11y(isOpen, onClose);
  const { engine } = useUIStore();
  const [underlayFile, setUnderlayFile] = useState<string | null>(null);
  const [underlaySettings, setUnderlaySettings] = useState<UnderlaySettings>({
    visible: true,
    opacity: 0.65,
    widthM: 60.0,
    lengthM: 60.0,
    offsetX: 0,
    offsetZ: 0,
    rotationDeg: 0
  });

  if (!isOpen || !engine) return null;

  const handleExportDXF = () => {
    const dxfString = RealWorldExporter.exportFloorPlanToDXF(
      engine.buildingManager,
      engine.lotManager,
      engine.roadManager
    );
    RealWorldExporter.downloadDXF(dxfString, 'arscity_denah_2d.dxf');
  };

  const handleExportGLTF = () => {
    RealWorldExporter.exportToGLTF(engine.scene, 'arscity_kota_3d.gltf');
  };

  const handleExportOBJ = () => {
    RealWorldExporter.exportToOBJ(engine.scene, 'arscity_kota_3d.obj');
  };

  const handleExportA3Sheet = () => {
    MasterplanSheetExporter.downloadA3Png(engine, 'Masterplan Kawasan Nusantara');
    useSnackbarStore.getState().showSnackbar({
      variant: 'success',
      title: 'Lembar Presentasi A3 PNG Diunduh',
      detail: 'Perspektif 3D, skor KDB/KDH/BRT/Utilitas, A1-A10, dan kop gambar studio tersimpan.',
      durationMs: 2600,
    });
  };

  const handleOpenPrintableA3Pdf = () => {
    MasterplanSheetExporter.openPrintableA3Pdf(engine, 'Masterplan Kawasan Nusantara');
  };

  const handleExportArscityBundle = () => {
    const json = CitySerializer.downloadPortableBundle(engine, 'kota_nusantara.arscity');
    useSnackbarStore.getState().showSnackbar({
      variant: 'success',
      title: 'Bundel .arscity Diekspor',
      detail: `${(json.length / 1024).toFixed(1)} KB (Kota + Keyframe Sinematik + Manifest Blender GLB).`,
      durationMs: 2800,
    });
  };

  const handleImportArscityBundle = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const text = await file.text();
      const res = CitySerializer.importPortableBundle(engine, text);
      if (res.success) {
        engine.syncUrbanV6Systems?.();
        useSnackbarStore.getState().showSnackbar({
          variant: 'success',
          title: 'Bundel .arscity Berhasil Dimuat',
          detail: `${res.restoredKeyframes} keyframe sinematik & ${res.manifestSlotCount} slot manifest GLB dipulihkan.`,
          durationMs: 3000,
        });
        onClose();
      } else {
        useSnackbarStore.getState().showSnackbar({
          variant: 'destructive',
          title: 'Gagal Memuat .arscity',
          detail: res.error || 'Berkas tidak valid.',
          durationMs: 3200,
        });
      }
    } catch (err: any) {
      useSnackbarStore.getState().showSnackbar({
        variant: 'destructive',
        title: 'Gagal Membaca Berkas',
        detail: err?.message || 'Tidak dapat membaca berkas .arscity.',
        durationMs: 3000,
      });
    } finally {
      e.target.value = '';
    }
  };

  const handleExportSectionDXF = () => {
    const targetZ = engine.sectionCutManager?.slicePlane?.constant ?? 0;
    const dxfString = RealWorldExporter.exportSectionCutToDXF(engine, 'z', -targetZ);
    RealWorldExporter.downloadDXF(dxfString, 'arscity_potongan_2d.dxf');
  };

  const handleExportStudioReport = () => {
    RealWorldExporter.exportArchitecturalStudioReport(engine, 'Laporan Studio Arscity');
  };

  const handleCopyShareCode = async () => {
    const code = RealWorldExporter.encodeShareableCityCode(engine);
    try {
      if (navigator?.clipboard?.writeText) {
        await navigator.clipboard.writeText(code);
      }
      useSnackbarStore.getState().showSnackbar({
        variant: 'success',
        title: 'Kode Proyek Disalin',
        detail: `${code.length} karakter siap dibagikan.`,
        durationMs: 2200,
      });
    } catch {
      useSnackbarStore.getState().showSnackbar({
        variant: 'info',
        title: 'Kode Proyek Dibuat',
        detail: `${code.slice(0, 28)}...`,
        durationMs: 2200,
      });
    }
  };

  const handleImportDistrict = async (districtId: RealWorldDistrictId) => {
    const res = await GeoJSONImporter.importRealWorldDistrict(engine, districtId, {
      tryLiveOverpass: true,
      timeoutMs: 4500,
    });
    useSnackbarStore.getState().showSnackbar({
      variant: 'success',
      title: `Kawasan ${res.districtName} Dimuat`,
      detail: `${res.importedRoads} jalan & ${res.importedBuildings} bangunan (${res.source === 'overpass' ? 'Live OSM' : 'Preset Lokal'}).`,
      durationMs: 2800,
    });
  };

  const handleFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    setUnderlayFile(file.name);
    await engine.underlayPlanManager.loadPlanFromFile(file);
    setUnderlaySettings(engine.underlayPlanManager.settings);
  };

  const handleUpdateUnderlay = (updates: Partial<UnderlaySettings>) => {
    const next = { ...underlaySettings, ...updates };
    setUnderlaySettings(next);
    engine.underlayPlanManager.updateTransform(updates);
  };

  return (
    <div
      className="modal-overlay interactive"
      role="dialog"
      aria-modal="true"
      aria-labelledby="export-modal-title"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        ref={modalRef}
        className="modal-sheet"
        style={{
          width: '540px',
          maxWidth: '92vw',
          maxHeight: '85vh'
        }}
      >
        {/* Header */}
        <div className="modal-sheet-header">
          <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
            <FileCode size={18} strokeWidth={1.75} style={{ color: 'var(--accent)' }} />
            <div>
              <div id="export-modal-title" style={{ fontSize: '15px', fontWeight: 600, color: 'var(--label)' }}>
                Jembatan Dunia Nyata (CAD & 3D Export)
              </div>
              <div style={{ fontSize: '11px', color: 'var(--label-secondary)' }}>
                Interoperabilitas AutoCAD, SketchUp, Blender, dan Gambar Denah
              </div>
            </div>
          </div>
          <button
            onClick={onClose}
            className="icon-btn"
            aria-label="Tutup Modal"
            style={{
              width: '32px',
              height: '32px',
              borderRadius: '50%',
              background: 'var(--surface-raised)',
              border: '1px solid var(--border)',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              cursor: 'pointer',
              color: 'var(--label)',
              transition: 'all 0.15s ease'
            }}
          >
            <X size={16} strokeWidth={1.75} />
          </button>
        </div>

        {/* Body */}
        <div className="modal-sheet-body">
          {/* Section 1: Ekspor 2D CAD & 3D */}
          <div className="inset-header">EKSPOR GAMBAR KERJA & MODEL 3D</div>
          <div className="inset-group">
            {/* DXF */}
            <div className="inset-row" style={{ justifyContent: 'space-between', alignItems: 'center' }}>
              <div>
                <div style={{ fontSize: '13px', fontWeight: 600, color: 'var(--label)' }}>Gambar Denah AutoCAD 2D (.DXF)</div>
                <div style={{ fontSize: '11px', color: 'var(--label-secondary)' }}>
                  Garis kavling, dinding luar, partisi dalam 15cm, dan label ruang
                </div>
              </div>
              <button
                onClick={handleExportDXF}
                className="ios-btn ios-btn-primary"
                style={{ fontSize: '12px', padding: '5px 12px', gap: '6px' }}
              >
                <Download size={13} strokeWidth={1.75} />
                <span>Unduh DXF</span>
              </button>
            </div>

            {/* glTF */}
            <div className="inset-row" style={{ justifyContent: 'space-between', alignItems: 'center' }}>
              <div>
                <div style={{ fontSize: '13px', fontWeight: 600, color: 'var(--label)' }}>Model 3D Standar Web (.glTF)</div>
                <div style={{ fontSize: '11px', color: 'var(--label-secondary)' }}>
                  Format universal untuk Blender, Three.js, dan engine rendering
                </div>
              </div>
              <button
                onClick={handleExportGLTF}
                className="ios-btn"
                style={{
                  fontSize: '12px',
                  padding: '5px 12px',
                  gap: '6px',
                  background: 'var(--surface-raised)',
                  border: '1px solid var(--border)',
                  color: 'var(--label)'
                }}
              >
                <Box size={13} strokeWidth={1.75} />
                <span>Unduh glTF</span>
              </button>
            </div>

            {/* OBJ */}
            <div className="inset-row" style={{ justifyContent: 'space-between', alignItems: 'center' }}>
              <div>
                <div style={{ fontSize: '13px', fontWeight: 600, color: 'var(--label)' }}>Model Geometri Wavefront (.OBJ)</div>
                <div style={{ fontSize: '11px', color: 'var(--label-secondary)' }}>
                  Kompatibel dengan SketchUp, Rhino, ArchiCAD, dan Revit
                </div>
              </div>
              <button
                onClick={handleExportOBJ}
                className="ios-btn"
                style={{
                  fontSize: '12px',
                  padding: '5px 12px',
                  gap: '6px',
                  background: 'var(--surface-raised)',
                  border: '1px solid var(--border)',
                  color: 'var(--label)'
                }}
              >
                <Download size={13} strokeWidth={1.75} />
                <span>Unduh OBJ</span>
              </button>
            </div>

            {/* Lembar Presentasi Studio A3 (PNG + Cetak/PDF) */}
            <div className="inset-row" style={{ justifyContent: 'space-between', alignItems: 'center', gap: '8px', background: 'var(--accent-subtle)' }}>
              <div>
                <div style={{ fontSize: '13px', fontWeight: 600, color: 'var(--label)' }}>
                  Lembar Presentasi Masterplan A3 (PNG &amp; Cetak PDF)
                </div>
                <div style={{ fontSize: '11px', color: 'var(--label-secondary)' }}>
                  Perspektif 3D, denah vektor 2D, scorecard KDB/KDH/BRT/Utilitas/A1-A10, &amp; kop Matte Pastel
                </div>
              </div>
              <div style={{ display: 'flex', gap: '6px', flexShrink: 0 }}>
                <button
                  onClick={handleExportA3Sheet}
                  className="ios-btn ios-btn-primary"
                  style={{ fontSize: '12px', padding: '5px 10px', gap: '5px' }}
                >
                  <Layout size={13} strokeWidth={1.75} />
                  <span>A3 PNG</span>
                </button>
                <button
                  onClick={handleOpenPrintableA3Pdf}
                  className="ios-btn"
                  style={{
                    fontSize: '12px',
                    padding: '5px 10px',
                    gap: '5px',
                    background: 'var(--surface-raised)',
                    border: '1px solid var(--border)',
                    color: 'var(--label)',
                  }}
                >
                  <FileText size={13} strokeWidth={1.75} />
                  <span>Cetak PDF A3</span>
                </button>
              </div>
            </div>

            {/* Bundel Portabel .arscity (Ekspor & Impor 1-Klik) */}
            <div className="inset-row" style={{ justifyContent: 'space-between', alignItems: 'center', gap: '8px' }}>
              <div>
                <div style={{ fontSize: '13px', fontWeight: 600, color: 'var(--label)' }}>
                  Bundel Kota Portabel (.arscity)
                </div>
                <div style={{ fontSize: '11px', color: 'var(--label-secondary)' }}>
                  1-klik ekspor/impor kota utuh + Keyframe Drone Sinematik + Manifest GLB Blender
                </div>
              </div>
              <div style={{ display: 'flex', gap: '6px', flexShrink: 0 }}>
                <button
                  onClick={handleExportArscityBundle}
                  className="ios-btn ios-btn-primary"
                  style={{ fontSize: '12px', padding: '5px 10px', gap: '5px' }}
                >
                  <Package size={13} strokeWidth={1.75} />
                  <span>Ekspor .arscity</span>
                </button>
                <label
                  className="ios-btn"
                  style={{
                    fontSize: '12px',
                    padding: '5px 10px',
                    gap: '5px',
                    background: 'var(--surface-raised)',
                    border: '1px solid var(--border)',
                    color: 'var(--label)',
                    cursor: 'pointer',
                  }}
                >
                  <Upload size={13} strokeWidth={1.75} />
                  <span>Impor .arscity</span>
                  <input
                    type="file"
                    accept=".arscity,.json"
                    onChange={handleImportArscityBundle}
                    style={{ display: 'none' }}
                  />
                </label>
              </div>
            </div>

            {/* Section Cut 2D DXF */}
            <div className="inset-row" style={{ justifyContent: 'space-between', alignItems: 'center' }}>
              <div>
                <div style={{ fontSize: '13px', fontWeight: 600, color: 'var(--label)' }}>Potongan Bangunan 2D (.DXF)</div>
                <div style={{ fontSize: '11px', color: 'var(--label-secondary)' }}>
                  Profil elevasi terain, dinding terpotong, pelat lantai, &amp; atap CAD
                </div>
              </div>
              <button
                onClick={handleExportSectionDXF}
                className="ios-btn"
                style={{
                  fontSize: '12px',
                  padding: '5px 12px',
                  gap: '6px',
                  background: 'var(--surface-raised)',
                  border: '1px solid var(--border)',
                  color: 'var(--label)',
                }}
              >
                <Download size={13} strokeWidth={1.75} />
                <span>Section DXF</span>
              </button>
            </div>

            {/* Laporan Studio HTML / PDF + Share Code */}
            <div className="inset-row" style={{ justifyContent: 'space-between', alignItems: 'center', gap: '8px' }}>
              <div>
                <div style={{ fontSize: '13px', fontWeight: 600, color: 'var(--label)' }}>Laporan Studio PDF/HTML &amp; Kode Berbagi</div>
                <div style={{ fontSize: '11px', color: 'var(--label-secondary)' }}>
                  Rekap KDB/KLB/KDH/GSB, skor estetika, RAB, banjir, &amp; portabel link
                </div>
              </div>
              <div style={{ display: 'flex', gap: '6px' }}>
                <button
                  onClick={handleExportStudioReport}
                  className="ios-btn ios-btn-primary"
                  style={{ fontSize: '12px', padding: '5px 10px', gap: '5px' }}
                >
                  <FileText size={13} strokeWidth={1.75} />
                  <span>Laporan Studio</span>
                </button>
                <button
                  onClick={handleCopyShareCode}
                  className="ios-btn"
                  style={{
                    fontSize: '12px',
                    padding: '5px 10px',
                    gap: '5px',
                    background: 'var(--surface-raised)',
                    border: '1px solid var(--border)',
                    color: 'var(--label)',
                  }}
                >
                  <Share2 size={13} strokeWidth={1.75} />
                  <span>Salin Kode</span>
                </button>
              </div>
            </div>
          </div>

          {/* Section 1B: 1-Klik Impor Kawasan Dunia Nyata Indonesia */}
          <div className="inset-header">IMPOR LOKASI DUNIA NYATA (1-KLIK OSM / NUSANTARA)</div>
          <div className="inset-group" style={{ padding: '10px 12px' }}>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, 1fr)', gap: '8px' }}>
              {REAL_WORLD_INDONESIA_DISTRICTS.map((dist) => (
                <button
                  key={dist.id}
                  type="button"
                  onClick={() => handleImportDistrict(dist.id)}
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    gap: '6px',
                    padding: '8px 10px',
                    borderRadius: '10px',
                    border: '1.5px solid #0A2E5B',
                    background: '#D3EFFA',
                    color: '#0A2E5B',
                    fontSize: '12px',
                    fontWeight: 700,
                    cursor: 'pointer',
                    textAlign: 'left',
                  }}
                >
                  <MapPin size={14} strokeWidth={2} />
                  <span>{dist.name}</span>
                </button>
              ))}
            </div>
          </div>

          {/* Section 2: Impor Gambar Denah Underlay (Tracing) */}
          <div className="inset-header">IMPOR GAMBAR DENAH SEBAGAI DASAR JIPLAK (UNDERLAY)</div>
          <div className="inset-group">
            <div className="inset-row" style={{ justifyContent: 'space-between', alignItems: 'center' }}>
              <div>
                <div style={{ fontSize: '13px', fontWeight: 600, color: 'var(--label)' }}>Unggah Gambar Denah Arsitektur</div>
                <div style={{ fontSize: '11px', color: 'var(--label-secondary)' }}>
                  {underlayFile ? `Berkas aktif: ${underlayFile}` : 'Pilih file PNG atau JPG denah rumah/site plan dari komputermu'}
                </div>
              </div>
              <label
                className="ios-btn"
                style={{
                  fontSize: '12px',
                  padding: '5px 12px',
                  gap: '6px',
                  cursor: 'pointer',
                  background: 'var(--surface-raised)',
                  border: '1px solid var(--border)',
                  color: 'var(--label)'
                }}
              >
                <Upload size={13} strokeWidth={1.75} />
                <span>Pilih Berkas</span>
                <input
                  type="file"
                  accept="image/png,image/jpeg,image/webp"
                  onChange={handleFileUpload}
                  style={{ display: 'none' }}
                />
              </label>
            </div>

            {engine.underlayPlanManager.hasUnderlay() && (
              <>
                {/* Opacity Slider */}
                <div className="inset-row" style={{ flexDirection: 'column', alignItems: 'stretch', gap: '4px' }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '12px' }}>
                    <span style={{ color: 'var(--label-secondary)' }}>Transparansi Gambar</span>
                    <span className="tabular-nums" style={{ fontWeight: 600 }}>
                      {Math.round(underlaySettings.opacity * 100)}%
                    </span>
                  </div>
                  <input
                    type="range"
                    min="0.1"
                    max="1.0"
                    step="0.05"
                    value={underlaySettings.opacity}
                    onChange={(e) => handleUpdateUnderlay({ opacity: parseFloat(e.target.value) })}
                    className="ios-slider"
                    aria-label="Transparansi Underlay"
                  />
                </div>

                {/* Dimension Width/Length */}
                <div className="inset-row" style={{ flexDirection: 'column', alignItems: 'stretch', gap: '4px' }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '12px' }}>
                    <span style={{ color: 'var(--label-secondary)' }}>Skala Ukuran Denah (Lebar)</span>
                    <span className="tabular-nums" style={{ fontWeight: 600 }}>
                      {underlaySettings.widthM} m
                    </span>
                  </div>
                  <input
                    type="range"
                    min="10"
                    max="200"
                    step="5"
                    value={underlaySettings.widthM}
                    onChange={(e) => {
                      const v = parseFloat(e.target.value);
                      handleUpdateUnderlay({ widthM: v, lengthM: v });
                    }}
                    className="ios-slider"
                    aria-label="Ukuran Underlay"
                  />
                </div>
              </>
            )}

            <div className="inset-footer">
              Gambar denah diproyeksikan langsung pada permukaan tanah untuk mempermudah jiplak (*tracing*) jalan dan tapak bangunan dengan skala presisi.
            </div>
          </div>

          <div style={{ display: 'flex', justifyContent: 'flex-end', marginTop: '16px' }}>
            <button
              onClick={onClose}
              className="ios-btn ios-btn-primary"
              style={{ padding: '8px 22px', fontSize: '13px' }}
            >
              Selesai
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
