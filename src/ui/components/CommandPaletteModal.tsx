import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Search,
  Building2,
  Trees,
  Route,
  Mountain,
  Sun,
  Compass,
  Camera,
  Save,
  SlidersHorizontal,
  X,
} from 'lucide-react';
import { BuildingCatalogRegistry } from '../../buildings/BuildingCatalogRegistry';
import { ROAD_PROFILES, type RoadType } from '../../roads/RoadTypes';
import { LANDSCAPE_CATALOG } from './LandscapeSubToolbar';
import {
  TERRAFORM_BRUSH_MODES,
  GEOGRAPHIC_PRESET_BUTTONS,
  ATMOSPHERE_PRESET_BUTTONS,
} from './TerraformSubToolbar';
import { useUIStore } from '../state/useUIStore';
import { saveActiveCity } from '../../io/LocalStorageManager';
import { useSnackbarStore } from '../state/useSnackbarStore';
import { proceduralAudio } from '../../audio/ProceduralAudio';

export type PaletteCategory = 'gedung' | 'lansekap' | 'jalan' | 'geografi' | 'suasana' | 'aksi';

export interface PaletteCommandEntry {
  id: string;
  title: string;
  subtitle: string;
  category: PaletteCategory;
  keywords: string;
  shortcut?: string;
}

const CATEGORY_LABELS: Record<PaletteCategory, string> = {
  gedung: 'Gedung',
  lansekap: 'Lansekap',
  jalan: 'Jalan',
  geografi: 'Geografi',
  suasana: 'Suasana',
  aksi: 'Aksi',
};

let cachedIndex: PaletteCommandEntry[] | null = null;

export function buildArscityCommandIndex(): PaletteCommandEntry[] {
  if (cachedIndex) return cachedIndex;
  const entries: PaletteCommandEntry[] = [];

  for (const b of BuildingCatalogRegistry.getAllBuildings()) {
    entries.push({
      id: `build:${b.id}`,
      title: b.name,
      subtitle: `${b.defaultWidth}x${b.defaultDepth}m · ${b.defaultFloors} Lantai`,
      category: 'gedung',
      keywords: `${b.name} ${b.id} ${b.category} ${b.description || ''} gedung bangunan`.toLowerCase(),
    });
  }

  for (const l of LANDSCAPE_CATALOG) {
    entries.push({
      id: `nature:${l.type}`,
      title: l.label,
      subtitle: l.sublabel,
      category: 'lansekap',
      keywords: `${l.label} ${l.sublabel} ${l.type} ${l.desc} pohon flora lansekap`.toLowerCase(),
    });
  }

  for (const rt of Object.keys(ROAD_PROFILES) as RoadType[]) {
    const p = ROAD_PROFILES[rt];
    entries.push({
      id: `road:${rt}`,
      title: p.name,
      subtitle: `Lebar ${p.width}m`,
      category: 'jalan',
      keywords: `${p.name} ${rt} jalan arteri kolektor lokal`.toLowerCase(),
    });
  }

  for (const tb of TERRAFORM_BRUSH_MODES) {
    entries.push({
      id: `brush:${tb.id}`,
      title: `Kuas ${tb.label}`,
      subtitle: tb.sublabel,
      category: 'geografi',
      keywords: `${tb.label} ${tb.sublabel} ${tb.id} kuas pahat tanah`.toLowerCase(),
    });
  }

  for (const g of GEOGRAPHIC_PRESET_BUTTONS) {
    entries.push({
      id: `geo:${g.id}`,
      title: `Bentang Alam: ${g.label}`,
      subtitle: 'Ubah geografi peta langsung',
      category: 'geografi',
      keywords: `${g.label} ${g.id} preset geografi bioma pulau pantai gunung`.toLowerCase(),
    });
  }

  for (const atm of ATMOSPHERE_PRESET_BUTTONS) {
    entries.push({
      id: `atm:${atm.id}`,
      title: `Suasana: ${atm.label}`,
      subtitle: 'Atmosfer & pencahayaan geografis',
      category: 'suasana',
      keywords: `${atm.label} ${atm.id} suasana atmosfer kabut senja hujan`.toLowerCase(),
    });
  }

  entries.push(
    { id: 'weather:clear', title: 'Cuaca Cerah', subtitle: 'Simulasi termal optimum', category: 'suasana', keywords: 'cerah cuaca matahari' },
    { id: 'weather:overcast', title: 'Cuaca Berawan', subtitle: 'Cahaya difusi lembut', category: 'suasana', keywords: 'berawan mendung cuaca' },
    { id: 'weather:rain', title: 'Cuaca Hujan', subtitle: 'Aspal basah & genangan banjir', category: 'suasana', keywords: 'hujan basah badai cuaca' },
    { id: 'cam:2d', title: 'Mode 2D Denah', subtitle: 'Proyeksi ortografis masterplan', category: 'aksi', keywords: '2d denah kamera atas' },
    { id: 'cam:orbit', title: 'Mode 3D Orbit', subtitle: 'Navigasi god-view bebas', category: 'aksi', keywords: '3d orbit kamera' },
    { id: 'cam:first_person', title: 'Mode Pejalan Kaki (1:1)', subtitle: 'Tur jalan kaki & berkendara', category: 'aksi', keywords: 'pejalan kaki first person fps jalan' },
    { id: 'cam:cinematic_drone', title: 'Mode Drone Sinematik', subtitle: 'Navigasi udara halus', category: 'aksi', keywords: 'drone kamera sinematik' },
    { id: 'action:photo', title: 'Mode Foto 4K', subtitle: 'Jendela bidik 24-85mm', category: 'aksi', keywords: 'foto kamera potret screenshot', shortcut: 'P' },
    { id: 'action:studio', title: 'Toggle Mode Studio', subtitle: 'Tampilkan kontrol teknis Potongan X/Z', category: 'aksi', keywords: 'studio teknis potongan fps lod' },
    { id: 'action:save', title: 'Simpan Cepat Kota', subtitle: 'Simpan perubahan ke IndexedDB lokal', category: 'aksi', keywords: 'simpan save backup', shortcut: 'Ctrl+S' }
  );

  cachedIndex = entries;
  return entries;
}

export function searchArscityCommands(query: string, limit: number = 24): PaletteCommandEntry[] {
  const index = buildArscityCommandIndex();
  const q = query.trim().toLowerCase();
  if (!q) {
    return [
      ...index.filter((e) => e.category === 'aksi').slice(0, 5),
      ...index.filter((e) => e.category === 'gedung').slice(0, 5),
      ...index.filter((e) => e.category === 'lansekap').slice(0, 4),
      ...index.filter((e) => e.category === 'geografi').slice(0, 4),
    ].slice(0, limit);
  }
  const tokens = q.split(/\s+/).filter(Boolean);
  const scored: Array<{ entry: PaletteCommandEntry; score: number }> = [];
  for (const entry of index) {
    const titleLower = entry.title.toLowerCase();
    let matchesAll = true;
    let score = 0;
    for (const tok of tokens) {
      if (titleLower.includes(tok)) {
        score += titleLower.startsWith(tok) ? 10 : 6;
      } else if (entry.keywords.includes(tok)) {
        score += 3;
      } else {
        matchesAll = false;
        break;
      }
    }
    if (matchesAll) scored.push({ entry, score });
  }
  scored.sort((a, b) => b.score - a.score || a.entry.title.localeCompare(b.entry.title));
  return scored.slice(0, limit).map((s) => s.entry);
}

const CategoryIcon: React.FC<{ category: PaletteCategory }> = ({ category }) => {
  switch (category) {
    case 'gedung':
      return <Building2 size={14} strokeWidth={2} />;
    case 'lansekap':
      return <Trees size={14} strokeWidth={2} />;
    case 'jalan':
      return <Route size={14} strokeWidth={2} />;
    case 'geografi':
      return <Mountain size={14} strokeWidth={2} />;
    case 'suasana':
      return <Sun size={14} strokeWidth={2} />;
    default:
      return <Compass size={14} strokeWidth={2} />;
  }
};

export const CommandPaletteModal: React.FC = () => {
  const isOpen = useUIStore((s) => s.isCommandPaletteOpen);
  const setOpen = useUIStore((s) => s.setCommandPaletteOpen);
  const toggleOpen = useUIStore((s) => s.toggleCommandPalette);
  const engine = useUIStore((s) => s.engine);
  const setActiveTool = useUIStore((s) => s.setActiveTool);
  const recordRecentBuilding = useUIStore((s) => s.recordRecentBuilding);
  const setActiveTerrainMode = useUIStore((s) => s.setActiveTerrainMode);
  const applyGeographicPreset = useUIStore((s) => s.applyGeographicPreset);
  const setAtmospherePreset = useUIStore((s) => s.setAtmospherePreset);
  const setWeather = useUIStore((s) => s.setWeather);
  const setCameraMode = useUIStore((s) => s.setCameraMode);
  const setIsPhotoMode = useUIStore((s) => s.setIsPhotoMode);
  const toggleStudioMode = useUIStore((s) => s.toggleStudioMode);
  const activeMapName = useUIStore((s) => s.activeMapName);

  const [query, setQuery] = useState<string>('');
  const [selectedIdx, setSelectedIdx] = useState<number>(0);
  const inputRef = useRef<HTMLInputElement | null>(null);

  const results = useMemo(() => searchArscityCommands(query, 24), [query]);

  useEffect(() => {
    const onGlobalKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const inInput =
        target instanceof HTMLInputElement ||
        target instanceof HTMLTextAreaElement ||
        Boolean(target?.isContentEditable);

      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        toggleOpen();
        return;
      }
      if (!inInput && !isOpen && e.key === '/' && document.pointerLockElement == null) {
        e.preventDefault();
        setOpen(true);
        return;
      }
      if (isOpen && e.key === 'Escape') {
        e.preventDefault();
        setOpen(false);
      }
    };
    window.addEventListener('keydown', onGlobalKey);
    return () => window.removeEventListener('keydown', onGlobalKey);
  }, [isOpen, setOpen, toggleOpen]);

  useEffect(() => {
    if (isOpen) {
      setQuery('');
      setSelectedIdx(0);
      window.setTimeout(() => inputRef.current?.focus(), 20);
    }
  }, [isOpen]);

  useEffect(() => {
    setSelectedIdx(0);
  }, [query]);

  if (!isOpen) return null;

  const executeEntry = async (entry: PaletteCommandEntry) => {
    proceduralAudio.playTaptic('selection');
    setOpen(false);

    const [kind, payload] = entry.id.split(':');
    if (kind === 'build') {
      setActiveTool('build');
      recordRecentBuilding(payload);
      engine?.buildingTool.setPreset(payload);
    } else if (kind === 'nature') {
      setActiveTool('nature');
      engine?.landscapeTool.setType(payload as never);
    } else if (kind === 'road') {
      setActiveTool('road');
      engine?.roadTool.setRoadType(payload as RoadType);
    } else if (kind === 'brush') {
      setActiveTool('terraform');
      setActiveTerrainMode(payload as never);
      engine?.terraformTool?.setMode(payload as never);
    } else if (kind === 'geo') {
      applyGeographicPreset(payload as never);
    } else if (kind === 'atm') {
      setAtmospherePreset(payload as never);
    } else if (kind === 'weather') {
      setWeather(payload as never);
    } else if (kind === 'cam') {
      setCameraMode(payload as never);
    } else if (entry.id === 'action:photo') {
      setIsPhotoMode(true);
    } else if (entry.id === 'action:studio') {
      toggleStudioMode();
    } else if (entry.id === 'action:save' && engine) {
      const res = await saveActiveCity(engine, activeMapName);
      useSnackbarStore.getState().showSnackbar({
        variant: res.success ? 'success' : 'warning',
        title: res.success ? 'Perubahan Tersimpan' : 'Gagal Menyimpan Kota',
        detail: res.success ? res.title : res.error || 'Terjadi kesalahan saat menyimpan.',
      });
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Pencarian Cepat Arscity"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) setOpen(false);
      }}
      style={{
        position: 'fixed',
        inset: 0,
        zIndex: 1200,
        background: 'rgba(3, 10, 24, 0.56)',
        backdropFilter: 'blur(6px)',
        WebkitBackdropFilter: 'blur(6px)',
        display: 'flex',
        alignItems: 'flex-start',
        justifyContent: 'center',
        paddingTop: '11vh',
        pointerEvents: 'auto',
      }}
    >
      <div
        className="arscity-hud-panel"
        style={{
          width: 'min(580px, 92vw)',
          maxHeight: '68vh',
          borderRadius: '20px',
          display: 'flex',
          flexDirection: 'column',
          overflow: 'hidden',
          background: 'rgba(7, 22, 46, 0.94)',
        }}
      >
        {/* Search Header */}
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: '10px',
            padding: '14px 16px',
            borderBottom: '1px solid rgba(211, 239, 250, 0.12)',
          }}
        >
          <Search size={17} strokeWidth={2.2} style={{ color: '#FD6E8E', flexShrink: 0 }} />
          <input
            ref={inputRef}
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'ArrowDown') {
                e.preventDefault();
                setSelectedIdx((i) => Math.min(results.length - 1, i + 1));
              } else if (e.key === 'ArrowUp') {
                e.preventDefault();
                setSelectedIdx((i) => Math.max(0, i - 1));
              } else if (e.key === 'Enter' && results[selectedIdx]) {
                e.preventDefault();
                void executeEntry(results[selectedIdx]);
              }
            }}
            placeholder="Cari 101 gedung, pohon, jalan, bioma, cuaca, atau mode kamera..."
            aria-label="Ketik kata kunci pencarian cepat"
            style={{
              flex: 1,
              background: 'transparent',
              border: 'none',
              outline: 'none',
              color: '#D3EFFA',
              fontSize: '13.5px',
              fontFamily: 'var(--font-sans)',
            }}
          />
          <button
            type="button"
            onClick={() => setOpen(false)}
            aria-label="Tutup Pencarian Cepat"
            style={{
              width: '24px',
              height: '24px',
              borderRadius: '9999px',
              border: '1px solid rgba(211, 239, 250, 0.16)',
              background: 'rgba(211, 239, 250, 0.08)',
              color: '#D3EFFA',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              cursor: 'pointer',
              padding: 0,
            }}
          >
            <X size={13} />
          </button>
        </div>

        {/* Results */}
        <div
          style={{
            overflowY: 'auto',
            padding: '8px',
            display: 'flex',
            flexDirection: 'column',
            gap: '3px',
          }}
        >
          {results.length === 0 ? (
            <div
              style={{
                padding: '28px 16px',
                textAlign: 'center',
                fontSize: '12.5px',
                color: 'rgba(211, 239, 250, 0.65)',
              }}
            >
              Tidak ditemukan perintah atau aset untuk &ldquo;{query}&rdquo;.
            </div>
          ) : (
            results.map((entry, idx) => {
              const isSelected = idx === selectedIdx;
              return (
                <button
                  key={entry.id}
                  type="button"
                  onMouseEnter={() => setSelectedIdx(idx)}
                  onClick={() => void executeEntry(entry)}
                  style={{
                    width: '100%',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    gap: '10px',
                    padding: '9px 12px',
                    borderRadius: '12px',
                    border: isSelected
                      ? '1px solid rgba(253, 110, 142, 0.45)'
                      : '1px solid transparent',
                    background: isSelected
                      ? 'rgba(253, 110, 142, 0.16)'
                      : 'transparent',
                    color: '#D3EFFA',
                    cursor: 'pointer',
                    textAlign: 'left',
                  }}
                >
                  <div style={{ display: 'flex', alignItems: 'center', gap: '10px', minWidth: 0 }}>
                    <span
                      style={{
                        width: '28px',
                        height: '28px',
                        borderRadius: '9px',
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        flexShrink: 0,
                        background: isSelected ? '#FD6E8E' : 'rgba(211, 239, 250, 0.08)',
                        color: isSelected ? '#072D59' : '#D3EFFA',
                      }}
                    >
                      {entry.id === 'action:photo' ? (
                        <Camera size={14} strokeWidth={2} />
                      ) : entry.id === 'action:save' ? (
                        <Save size={14} strokeWidth={2} />
                      ) : entry.id === 'action:studio' ? (
                        <SlidersHorizontal size={14} strokeWidth={2} />
                      ) : (
                        <CategoryIcon category={entry.category} />
                      )}
                    </span>
                    <div style={{ minWidth: 0 }}>
                      <div
                        style={{
                          fontSize: '12.5px',
                          fontWeight: 700,
                          color: '#D3EFFA',
                          whiteSpace: 'nowrap',
                          overflow: 'hidden',
                          textOverflow: 'ellipsis',
                        }}
                      >
                        {entry.title}
                      </div>
                      <div
                        style={{
                          fontSize: '10.5px',
                          color: 'rgba(211, 239, 250, 0.65)',
                          whiteSpace: 'nowrap',
                          overflow: 'hidden',
                          textOverflow: 'ellipsis',
                        }}
                      >
                        {entry.subtitle}
                      </div>
                    </div>
                  </div>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '6px', flexShrink: 0 }}>
                    {entry.shortcut && <span className="arscity-hud-kbd">{entry.shortcut}</span>}
                    <span
                      className="font-mono"
                      style={{
                        fontSize: '9.5px',
                        fontWeight: 700,
                        textTransform: 'uppercase',
                        letterSpacing: '0.04em',
                        color: isSelected ? '#FD6E8E' : 'rgba(211, 239, 250, 0.52)',
                      }}
                    >
                      {CATEGORY_LABELS[entry.category]}
                    </span>
                  </div>
                </button>
              );
            })
          )}
        </div>

        {/* Footer Hints */}
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            padding: '8px 14px',
            borderTop: '1px solid rgba(211, 239, 250, 0.10)',
            fontSize: '10.5px',
            color: 'rgba(211, 239, 250, 0.62)',
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: '4px' }}>
              <span className="arscity-hud-kbd">↑↓</span> Pilih
            </span>
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: '4px' }}>
              <span className="arscity-hud-kbd">Enter</span> Jalankan
            </span>
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: '4px' }}>
              <span className="arscity-hud-kbd">Esc</span> Tutup
            </span>
          </div>
          <span className="font-mono" style={{ opacity: 0.72 }}>
            {results.length} hasil
          </span>
        </div>
      </div>
    </div>
  );
};
