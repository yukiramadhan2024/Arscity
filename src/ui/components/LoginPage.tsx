import React, { useState, useEffect, useCallback } from 'react';
import {
  ArrowRight,
  Plus,
  FolderOpen,
  Settings,
  Power,
  Sunrise,
  Sunset,
  Moon,
  Volume2,
  VolumeX,
  Building2,
  Route,
} from 'lucide-react';
import { useUIStore } from '../state/useUIStore';
import { ArscityLogo } from './ArscityLogo';
import { WorldHubModal, type WorldHubMutationEvent } from './WorldHubModal';
import { IndexedDBStorage, SavedMapMeta } from '../../io/IndexedDBStorage';
import { proceduralAudio } from '../../audio/ProceduralAudio';
import { CitySaveData } from '../../io/CitySerializer';
import { createSimpangLayangMapData } from '../../world/SimpangLayangPreset';
import { getDesktopBridge } from '../../core/desktop/DesktopBridge';

export interface LoginPageProps {
  onSuccess?: () => void;
}

export const ArchitecturalCityBackground: React.FC<React.HTMLAttributes<HTMLDivElement>> = (props) => (
  <div {...props} style={{ pointerEvents: 'none', ...(props.style || {}) }} />
);

export const TITLE_TIME_PRESETS: ReadonlyArray<{
  id: 'pagi' | 'senja' | 'malam';
  label: string;
  clock: string;
  hour: number;
}> = [
  { id: 'pagi', label: 'Pagi', clock: '08:30', hour: 8.5 },
  { id: 'senja', label: 'Senja', clock: '17:15', hour: 17.25 },
  { id: 'malam', label: 'Malam', clock: '20:00', hour: 20.0 },
];

interface CityLaunchSummary {
  id: string;
  name: string;
  mapType?: 'saved' | 'simpang_layang' | 'malioboro' | 'empty';
  buildingCount: number;
  roadLengthKm: number;
  isFallbackPreset: boolean;
}

export function resolveClosestTitleTimeId(hour: number | undefined): 'pagi' | 'senja' | 'malam' {
  if (typeof hour !== 'number' || !Number.isFinite(hour)) return 'senja';
  const h = ((hour % 24) + 24) % 24;
  if (h >= 18.5 || h < 5.0) return 'malam';
  if (h >= 5.0 && h < 13.0) return 'pagi';
  return 'senja';
}

export function computeRoadLengthKmFromSave(data: CitySaveData): number {
  const edges = data?.roads?.edges || [];
  let totalMeters = 0;
  for (const edge of edges) {
    if (typeof edge.length === 'number' && Number.isFinite(edge.length) && edge.length > 0) {
      totalMeters += edge.length;
    } else if (Array.isArray(edge.controlPoints) && edge.controlPoints.length >= 2) {
      for (let i = 0; i < edge.controlPoints.length - 1; i++) {
        const pA = edge.controlPoints[i];
        const pB = edge.controlPoints[i + 1];
        totalMeters += Math.hypot((pB[0] || 0) - (pA[0] || 0), (pB[2] || 0) - (pA[2] || 0));
      }
    }
  }
  return totalMeters / 1000;
}

function createDefaultSimpangSummary(): CityLaunchSummary {
  const preset = createSimpangLayangMapData();
  return {
    id: 'simpang_layang_preset',
    name: preset.cityTitle || 'Koridor Simpang Layang Nusantara',
    mapType: 'simpang_layang',
    buildingCount: (preset.buildings?.length || 0) + (preset.customBuildings?.length || 0),
    roadLengthKm: computeRoadLengthKmFromSave(preset),
    isFallbackPreset: true,
  };
}

/**
 * LoginPage — Live 3D Cinematic Title Screen (Arscity v13.0)
 *
 * Full-screen live Three.js city background (100vw x 100vh) framed at Senja Golden Hour (17:15 WIB)
 * with an unobtrusive Dark Navy Archviz Glass editorial vertical menu on the left,
 * right-side slide-over Muat Kota drawer, direct Pengaturan access, quiet Desktop Keluar footer,
 * and subtle bottom-right time-of-day backdrop switches + audio mute toggle.
 */
export const LoginPage: React.FC<LoginPageProps> = ({ onSuccess }) => {
  const engine = useUIStore((s) => s.engine);
  const openNewMapCustomizer = useUIStore((s) => s.openNewMapCustomizer);
  const setShowSettings = useUIStore((s) => s.setShowSettings);
  const continueFromTitleBackdrop = useUIStore((s) => s.continueFromTitleBackdrop);
  const titleBackdropSummary = useUIStore((s) => s.titleBackdropSummary);
  const setTitleBackdropSummary = useUIStore((s) => s.setTitleBackdropSummary);
  const savedMapsFromStore = useUIStore((s) => s.savedMapsList);
  const storeTimeOfDay = useUIStore((s) => s.timeOfDay);
  const soundEnabled = useUIStore((s) => s.soundEnabled);
  const toggleSound = useUIStore((s) => s.toggleSound);

  const desktopBridge = getDesktopBridge();

  const [savedMaps, setSavedMaps] = useState<SavedMapMeta[]>(savedMapsFromStore || []);
  const [latestSummary, setLatestSummary] = useState<CityLaunchSummary>(() =>
    titleBackdropSummary ? { ...titleBackdropSummary } : createDefaultSimpangSummary()
  );
  const [selectedTimeId, setSelectedTimeId] = useState<'pagi' | 'senja' | 'malam'>(() =>
    titleBackdropSummary ? resolveClosestTitleTimeId(storeTimeOfDay) : 'senja'
  );
  const [isLoadDrawerOpen, setIsLoadDrawerOpen] = useState<boolean>(false);
  const [isContinuing, setIsContinuing] = useState<boolean>(false);

  const isAudioMuted = !soundEnabled;

  // Sync live telemetry pushed by App.tsx or Engine.enterTitleAttractFromCurrentWorld()
  useEffect(() => {
    if (titleBackdropSummary) {
      setLatestSummary({ ...titleBackdropSummary });
    }
  }, [titleBackdropSummary]);

  // Keep time-of-day switch synced with live world clock (e.g. when returning from Malam or Pagi gameplay)
  useEffect(() => {
    if (titleBackdropSummary && typeof storeTimeOfDay === 'number' && Number.isFinite(storeTimeOfDay)) {
      setSelectedTimeId(resolveClosestTitleTimeId(storeTimeOfDay));
    }
  }, [titleBackdropSummary, storeTimeOfDay]);

  const syncSavedSummary = useCallback(async (listInput?: SavedMapMeta[]): Promise<CityLaunchSummary> => {
    try {
      const list = listInput ?? (await IndexedDBStorage.listSavedMaps());
      setSavedMaps(list || []);
      if (!list || list.length === 0) {
        const fallback = createDefaultSimpangSummary();
        setLatestSummary(fallback);
        return fallback;
      }
      const latestMeta = list[0];
      const saveData = await IndexedDBStorage.loadMapById(latestMeta.id);
      const nextSummary: CityLaunchSummary = saveData
        ? {
            id: latestMeta.id,
            name: saveData.cityTitle || latestMeta.name,
            mapType: 'saved',
            buildingCount:
              (saveData.buildings?.length || 0) + (saveData.customBuildings?.length || 0),
            roadLengthKm: computeRoadLengthKmFromSave(saveData),
            isFallbackPreset: false,
          }
        : {
            id: latestMeta.id,
            name: latestMeta.name,
            mapType: 'saved',
            buildingCount: latestMeta.buildingCount || 0,
            roadLengthKm: (latestMeta.roadCount || 0) * 0.06,
            isFallbackPreset: false,
          };
      setLatestSummary(nextSummary);
      return nextSummary;
    } catch {
      const fallback = createDefaultSimpangSummary();
      setLatestSummary(fallback);
      return fallback;
    }
  }, []);

  useEffect(() => {
    let active = true;
    IndexedDBStorage.listSavedMaps()
      .then((list) => {
        if (!active) return;
        setSavedMaps(list || []);
        // Do NOT clobber an already-live 3D backdrop summary (e.g. returned from Malioboro or custom city)
        const curStore = useUIStore.getState();
        const curEngine = curStore.engine;
        const hasLiveBackdrop = Boolean(curEngine?.titleBackdropLoaded && curStore.titleBackdropSummary);
        if (!hasLiveBackdrop && list && list.length > 0) {
          void syncSavedSummary(list);
        }
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [syncSavedSummary]);

  // Keep local saved count synced with store mutations
  useEffect(() => {
    if (savedMapsFromStore && savedMapsFromStore.length !== savedMaps.length) {
      setSavedMaps(savedMapsFromStore);
    }
  }, [savedMapsFromStore, savedMaps.length]);

  const activeTimePreset =
    TITLE_TIME_PRESETS.find((t) => t.id === selectedTimeId) || TITLE_TIME_PRESETS[1];

  const handleDrawerSavedMapsMutated = useCallback(
    async (updated: SavedMapMeta[], event?: WorldHubMutationEvent) => {
      setSavedMaps(updated || []);

      if (event?.action === 'rename' && event.mapId === latestSummary.id && event.newName) {
        const renamedSummary: CityLaunchSummary = {
          ...latestSummary,
          name: event.newName,
        };
        setLatestSummary(renamedSummary);
        setTitleBackdropSummary(renamedSummary, true);
        return;
      }

      if (event?.action === 'delete' && event.mapId === latestSummary.id) {
        const nextSummary = await syncSavedSummary(updated);
        const curEngine = engine || useUIStore.getState().engine;
        if (curEngine && typeof curEngine.loadTitleBackdrop === 'function') {
          const nextTop = updated && updated.length > 0 ? updated[0] : null;
          const res = await curEngine.loadTitleBackdrop({
            savedCityId: nextTop?.id ?? null,
            savedCityName: nextTop?.name ?? null,
            timeOfDay: activeTimePreset.hour,
          });
          if (!res.cancelled) {
            const refreshedSummary: CityLaunchSummary = {
              id: res.mapId,
              name: res.mapName,
              mapType: res.mapType,
              buildingCount: res.buildingCount,
              roadLengthKm: res.roadLengthKm,
              isFallbackPreset: res.mapType === 'simpang_layang',
            };
            setLatestSummary(refreshedSummary);
            setTitleBackdropSummary(refreshedSummary, true);
            useUIStore.setState({
              activeMapId: res.mapId,
              activeCityId: res.mapId,
              activeMapName: res.mapName,
            });
          }
        } else {
          setTitleBackdropSummary(nextSummary, false);
        }
        return;
      }

      // If no live backdrop is loaded yet, keep summary synced to the top saved map
      const curEngine = engine || useUIStore.getState().engine;
      if (!curEngine?.titleBackdropLoaded) {
        await syncSavedSummary(updated);
      }
    },
    [activeTimePreset.hour, engine, latestSummary, setTitleBackdropSummary, syncSavedSummary]
  );

  const handleContinue = async () => {
    if (isContinuing) return;
    setIsContinuing(true);
    proceduralAudio.playTaptic('medium');
    try {
      const targetMapType =
        latestSummary.mapType || (latestSummary.isFallbackPreset ? 'simpang_layang' : 'saved');
      await continueFromTitleBackdrop({
        mapType: targetMapType,
        mapId: latestSummary.id,
        mapName: latestSummary.name,
        timeOfDay: useUIStore.getState().timeOfDay ?? activeTimePreset.hour,
        preserveUnsavedChanges: true,
      });
      if (onSuccess) onSuccess();
    } finally {
      setIsContinuing(false);
    }
  };

  const handleNewCity = () => {
    proceduralAudio.playTaptic('medium');
    setIsLoadDrawerOpen(false);
    openNewMapCustomizer();
  };

  const handleToggleLoadDrawer = () => {
    proceduralAudio.playTaptic('light');
    setIsLoadDrawerOpen((prev) => !prev);
  };

  const handleOpenSettings = () => {
    proceduralAudio.playTaptic('light');
    setIsLoadDrawerOpen(false);
    setShowSettings(true);
  };

  const handleQuitApp = () => {
    proceduralAudio.playTaptic('light');
    if (desktopBridge && typeof desktopBridge.quitApp === 'function') {
      void desktopBridge.quitApp();
    }
  };

  const handleSelectBackdropTime = (preset: (typeof TITLE_TIME_PRESETS)[number]) => {
    proceduralAudio.playTaptic('selection');
    setSelectedTimeId(preset.id);
    const curEngine = engine || useUIStore.getState().engine;
    if (curEngine && typeof curEngine.setTimeOfDay === 'function') {
      curEngine.setTimeOfDay(preset.hour, 172);
    }
    useUIStore.setState({ timeOfDay: preset.hour });
  };

  const toggleAudio = () => {
    const willEnable = !soundEnabled;
    toggleSound();
    if (willEnable) {
      proceduralAudio.playTaptic('light');
    }
  };

  const renderTimeIcon = (id: 'pagi' | 'senja' | 'malam') => {
    if (id === 'pagi') return <Sunrise size={13} strokeWidth={2.1} />;
    if (id === 'malam') return <Moon size={13} strokeWidth={2.1} />;
    return <Sunset size={13} strokeWidth={2.1} />;
  };

  return (
    <>
      <main
        className="auth-root-container"
        data-testid="cinematic-title-screen"
        aria-label="Layar Judul Arscity"
        style={{
          position: 'fixed',
          inset: 0,
          zIndex: 70,
          width: '100vw',
          height: '100vh',
          overflow: 'hidden',
          pointerEvents: 'none',
          userSelect: 'none',
          fontFamily: "'Plus Jakarta Sans', -apple-system, BlinkMacSystemFont, sans-serif",
          color: '#DBF2FC',
        }}
      >
        {/* Soft Left Architectural Vignette Scrim (Zero Enclosing Box, Full 3D Viewport Visibility) */}
        <div
          aria-hidden="true"
          style={{
            position: 'fixed',
            inset: 0,
            pointerEvents: 'none',
            background:
              'linear-gradient(90deg, rgba(7, 22, 46, 0.88) 0%, rgba(7, 22, 46, 0.66) 24%, rgba(7, 22, 46, 0.22) 44%, rgba(7, 22, 46, 0) 64%)',
          }}
        />
        <div
          aria-hidden="true"
          style={{
            position: 'fixed',
            inset: 0,
            pointerEvents: 'none',
            background:
              'linear-gradient(0deg, rgba(7, 22, 46, 0.42) 0%, rgba(7, 22, 46, 0) 20%)',
          }}
        />

        {/* Minimalist Left Vertical Column */}
        <div
          style={{
            position: 'relative',
            zIndex: 10,
            width: 'clamp(330px, 28vw, 412px)',
            height: '100%',
            display: 'flex',
            flexDirection: 'column',
            justifyContent: 'space-between',
            padding: 'clamp(28px, 5vh, 52px) clamp(24px, 3.6vw, 52px)',
            boxSizing: 'border-box',
            pointerEvents: 'auto',
          }}
        >
          {/* Top: Quiet Architectural Brand Mark */}
          <header>
            <ArscityLogo size={36} showText={true} variant="dark" textColor="#EFF8FD" />
            <div
              style={{
                marginTop: '10px',
                display: 'flex',
                alignItems: 'center',
                gap: '8px',
                fontFamily: "'JetBrains Mono', monospace",
                fontSize: '10.5px',
                fontWeight: 600,
                letterSpacing: '0.14em',
                textTransform: 'uppercase',
                color: 'rgba(211, 239, 250, 0.62)',
              }}
            >
              <span>v13.0</span>
              <span aria-hidden="true" style={{ opacity: 0.45 }}>
                ·
              </span>
              <span>{desktopBridge ? 'DESKTOP EDITION' : 'ARCHVIZ STUDIO'}</span>
            </div>
            <div
              aria-hidden="true"
              style={{
                marginTop: '14px',
                width: '28px',
                height: '2px',
                borderRadius: '999px',
                background: '#FD6E8E',
              }}
            />
          </header>

          {/* Center: 4 Vertical Minimalist Menu Items */}
          <nav
            aria-label="Menu Utama Arscity"
            style={{
              display: 'flex',
              flexDirection: 'column',
              gap: '6px',
              margin: 'auto 0',
              padding: '20px 0',
            }}
          >
            {/* 1. Lanjutkan (Zero-Reload Instant Glide into Live 3D City) */}
            <button
              type="button"
              data-testid="title-continue-btn"
              onClick={handleContinue}
              disabled={isContinuing}
              className="arscity-title-menu-item is-primary"
              style={{
                flexDirection: 'column',
                alignItems: 'stretch',
                gap: '7px',
                marginBottom: '6px',
              }}
            >
              {/* Quiet Left Crimson Pink Indicator Bar */}
              <span
                aria-hidden="true"
                style={{
                  position: 'absolute',
                  left: 0,
                  top: '12px',
                  bottom: '12px',
                  width: '3px',
                  borderRadius: '0 3px 3px 0',
                  background: '#FD6E8E',
                }}
              />

              <div
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  gap: '12px',
                }}
              >
                <span
                  style={{
                    fontSize: '19px',
                    fontWeight: 700,
                    letterSpacing: '-0.02em',
                    color: '#EFF8FD',
                    lineHeight: 1.15,
                  }}
                >
                  Lanjutkan
                </span>
                <ArrowRight
                  size={18}
                  strokeWidth={2.2}
                  className="arscity-menu-arrow"
                  style={{ color: '#FD6E8E', flexShrink: 0 }}
                />
              </div>

              {/* Quiet Telemetry Sub-Line (City Name + Buildings + Road km in JetBrains Mono tabular-nums) */}
              <div
                data-testid="title-continue-telemetry"
                style={{
                  display: 'flex',
                  flexDirection: 'column',
                  gap: '4px',
                }}
              >
                <span
                  style={{
                    fontSize: '12.5px',
                    fontWeight: 600,
                    color: '#D3EFFA',
                    overflow: 'hidden',
                    textOverflow: 'ellipsis',
                    whiteSpace: 'nowrap',
                  }}
                >
                  {latestSummary.name}
                </span>
                <div
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    gap: '12px',
                    fontFamily: "'JetBrains Mono', monospace",
                    fontVariantNumeric: 'tabular-nums',
                    fontSize: '11px',
                    fontWeight: 500,
                    color: 'rgba(211, 239, 250, 0.72)',
                  }}
                >
                  <span style={{ display: 'inline-flex', alignItems: 'center', gap: '5px' }}>
                    <Building2 size={11.5} style={{ color: '#FC8296' }} />
                    {latestSummary.buildingCount} Gedung
                  </span>
                  <span style={{ display: 'inline-flex', alignItems: 'center', gap: '5px' }}>
                    <Route size={11.5} style={{ color: '#FC8296' }} />
                    {latestSummary.roadLengthKm.toFixed(2)} km
                  </span>
                </div>
              </div>
            </button>

            {/* 2. Kota Baru */}
            <button
              type="button"
              data-testid="title-new-city-btn"
              onClick={handleNewCity}
              className="arscity-title-menu-item"
            >
              <span style={{ display: 'inline-flex', alignItems: 'center', gap: '12px' }}>
                <Plus size={17} strokeWidth={2} style={{ color: 'rgba(211, 239, 250, 0.72)' }} />
                <span style={{ fontSize: '15.5px', fontWeight: 600, letterSpacing: '-0.01em' }}>
                  Kota Baru
                </span>
              </span>
              <ArrowRight
                size={15}
                strokeWidth={2}
                className="arscity-menu-arrow"
                style={{ color: 'rgba(211, 239, 250, 0.44)' }}
              />
            </button>

            {/* 3. Muat Kota (Opens Right-Side Dark Navy Archviz Glass Slide-Over Drawer) */}
            <button
              type="button"
              data-testid="title-load-city-btn"
              aria-expanded={isLoadDrawerOpen}
              onClick={handleToggleLoadDrawer}
              className={`arscity-title-menu-item ${isLoadDrawerOpen ? 'is-active' : ''}`}
            >
              <span style={{ display: 'inline-flex', alignItems: 'center', gap: '12px' }}>
                <FolderOpen
                  size={17}
                  strokeWidth={2}
                  style={{ color: isLoadDrawerOpen ? '#FD6E8E' : 'rgba(211, 239, 250, 0.72)' }}
                />
                <span style={{ fontSize: '15.5px', fontWeight: 600, letterSpacing: '-0.01em' }}>
                  Muat Kota
                </span>
              </span>
              <span
                style={{
                  fontFamily: "'JetBrains Mono', monospace",
                  fontVariantNumeric: 'tabular-nums',
                  fontSize: '10.5px',
                  fontWeight: 600,
                  color: isLoadDrawerOpen ? '#FC8296' : 'rgba(211, 239, 250, 0.58)',
                }}
              >
                {savedMaps.length > 0 ? `${savedMaps.length} Kota` : '3 Preset'}
              </span>
            </button>

            {/* 4. Pengaturan */}
            <button
              type="button"
              data-testid="title-settings-btn"
              onClick={handleOpenSettings}
              className="arscity-title-menu-item"
            >
              <span style={{ display: 'inline-flex', alignItems: 'center', gap: '12px' }}>
                <Settings size={17} strokeWidth={2} style={{ color: 'rgba(211, 239, 250, 0.72)' }} />
                <span style={{ fontSize: '15.5px', fontWeight: 600, letterSpacing: '-0.01em' }}>
                  Pengaturan
                </span>
              </span>
              <ArrowRight
                size={15}
                strokeWidth={2}
                className="arscity-menu-arrow"
                style={{ color: 'rgba(211, 239, 250, 0.44)' }}
              />
            </button>
          </nav>

          {/* Bottom-Left: Quiet Desktop Footer Item (Desktop .exe only) */}
          <footer style={{ minHeight: '36px', display: 'flex', alignItems: 'center' }}>
            {desktopBridge && (
              <button
                type="button"
                data-testid="title-quit-btn"
                onClick={handleQuitApp}
                className="arscity-title-quit-btn"
                title="Keluar dari Arscity Desktop"
              >
                <Power size={15} strokeWidth={2} />
                <span>Keluar</span>
              </button>
            )}
          </footer>
        </div>

        {/* Bottom-Right Subtle Backdrop Controls: 3 Time-of-Day Switches + Minimal Audio Toggle */}
        <div
          data-testid="title-backdrop-controls"
          className="arscity-hud-panel"
          style={{
            position: 'fixed',
            right: 'clamp(18px, 2.6vw, 34px)',
            bottom: 'clamp(18px, 3vh, 30px)',
            zIndex: 75,
            borderRadius: '9999px',
            padding: '5px',
            display: 'flex',
            alignItems: 'center',
            gap: '4px',
            pointerEvents: isLoadDrawerOpen ? 'none' : 'auto',
            opacity: isLoadDrawerOpen ? 0 : 1,
            transition: 'opacity 180ms ease',
          }}
        >
          <div
            role="group"
            aria-label="Pencahayaan Latar 3D"
            style={{ display: 'flex', alignItems: 'center', gap: '3px' }}
          >
            {TITLE_TIME_PRESETS.map((preset) => {
              const active = selectedTimeId === preset.id;
              return (
                <button
                  key={preset.id}
                  type="button"
                  data-testid={`title-time-${preset.id}`}
                  aria-pressed={active}
                  onClick={() => handleSelectBackdropTime(preset)}
                  style={{
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: '6px',
                    padding: '6px 12px',
                    borderRadius: '9999px',
                    border: 'none',
                    background: active ? '#FD6E8E' : 'transparent',
                    color: active ? '#072D59' : '#D3EFFA',
                    fontSize: '11.5px',
                    fontWeight: active ? 800 : 600,
                    cursor: 'pointer',
                    transition: 'background-color 140ms ease, color 140ms ease',
                    whiteSpace: 'nowrap',
                  }}
                >
                  {renderTimeIcon(preset.id)}
                  <span>{preset.label}</span>
                  <span
                    style={{
                      fontFamily: "'JetBrains Mono', monospace",
                      fontVariantNumeric: 'tabular-nums',
                      fontSize: '10.5px',
                      fontWeight: active ? 700 : 500,
                      opacity: active ? 0.88 : 0.68,
                    }}
                  >
                    {preset.clock}
                  </span>
                </button>
              );
            })}
          </div>

          <div
            aria-hidden="true"
            style={{
              width: '1px',
              height: '18px',
              background: 'rgba(211, 239, 250, 0.16)',
              margin: '0 2px',
            }}
          />

          <button
            type="button"
            data-testid="title-audio-toggle"
            onClick={toggleAudio}
            aria-label={isAudioMuted ? 'Aktifkan suara antarmuka' : 'Senyapkan suara antarmuka'}
            title={isAudioMuted ? 'Suara disenyapkan' : 'Suara aktif'}
            style={{
              width: '32px',
              height: '32px',
              borderRadius: '9999px',
              border: 'none',
              background: isAudioMuted ? 'transparent' : 'rgba(211, 239, 250, 0.14)',
              color: isAudioMuted ? 'rgba(211, 239, 250, 0.68)' : '#DBF2FC',
              display: 'inline-flex',
              alignItems: 'center',
              justifyContent: 'center',
              cursor: 'pointer',
              transition: 'background-color 140ms ease, color 140ms ease',
            }}
          >
            {isAudioMuted ? <VolumeX size={15} strokeWidth={2} /> : <Volume2 size={15} strokeWidth={2} />}
          </button>
        </div>
      </main>

      {/* Smooth Right-Side Slide-Over Drawer for Muat Kota (Unified Dark Navy Archviz Glass) */}
      <WorldHubModal
        mode="drawer"
        isOpen={isLoadDrawerOpen}
        onClose={() => setIsLoadDrawerOpen(false)}
        onCityLoaded={() => {
          setIsLoadDrawerOpen(false);
          if (onSuccess) onSuccess();
        }}
        onSavedMapsMutated={(updated, event) => {
          void handleDrawerSavedMapsMutated(updated, event);
        }}
      />
    </>
  );
};

export default LoginPage;
