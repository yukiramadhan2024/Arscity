import React from 'react';
import { useUIStore, type MainToolType } from '../state/useUIStore';

export interface ActiveToolHint {
  key: string;
  label: string;
}

export function getActiveToolHints(tool: MainToolType): ActiveToolHint[] | null {
  switch (tool) {
    case 'build':
      return [
        { key: 'R', label: 'Putar 90°' },
        { key: 'Klik', label: 'Bangun' },
        { key: 'Ctrl+K', label: 'Cari Gedung' },
        { key: 'Esc', label: 'Selesai' },
      ];
    case 'road':
      return [
        { key: 'Klik', label: 'Titik Jalan' },
        { key: 'Klik 2x', label: 'Akhiri Ruas' },
        { key: 'Esc', label: 'Batal' },
      ];
    case 'zone':
      return [
        { key: 'Tarik', label: 'Gambar Kavling' },
        { key: 'Esc', label: 'Batal' },
      ];
    case 'nature':
      return [
        { key: 'Klik', label: 'Tanam' },
        { key: 'Ctrl+K', label: 'Cari Flora' },
        { key: 'Esc', label: 'Selesai' },
      ];
    case 'terraform':
      return [
        { key: 'Tarik', label: 'Pahat Tanah' },
        { key: 'Esc', label: 'Selesai' },
      ];
    case 'demolish':
      return [
        { key: 'Klik', label: 'Bongkar Objek' },
        { key: 'Ctrl+Z', label: 'Urungkan' },
        { key: 'Esc', label: 'Selesai' },
      ];
    case 'analyze':
      return [
        { key: 'Klik', label: 'Inspeksi Lensa' },
        { key: 'Esc', label: 'Tutup Analisis' },
      ];
    default:
      return null;
  }
}

export const ActiveToolHintStrip: React.FC = () => {
  const activeTool = useUIStore((s) => s.activeTool);
  const isCanvasDragging = useUIStore((s) => s.isCanvasDragging);
  const isPhotoMode = useUIStore((s) => s.isPhotoMode);

  if (isCanvasDragging || isPhotoMode) return null;
  const hints = getActiveToolHints(activeTool);
  if (!hints) return null;

  return (
    <div
      role="note"
      aria-label="Pintasan alat aktif"
      className="arscity-hud-panel"
      style={{
        display: 'inline-flex',
        alignItems: 'center',
        gap: '10px',
        padding: '4px 12px',
        borderRadius: '9999px',
        pointerEvents: 'none',
        fontSize: '10.5px',
        fontWeight: 600,
        color: 'rgba(211, 239, 250, 0.84)',
        whiteSpace: 'nowrap',
      }}
    >
      {hints.map((h) => (
        <span key={`${h.key}-${h.label}`} style={{ display: 'inline-flex', alignItems: 'center', gap: '4px' }}>
          <span className="arscity-hud-kbd" style={{ fontSize: '9.5px', padding: '1px 5px' }}>
            {h.key}
          </span>
          <span>{h.label}</span>
        </span>
      ))}
    </div>
  );
};
