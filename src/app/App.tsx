import React, { Suspense, lazy, useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import { Engine } from '../core/engine/Engine';
import { createArscityDebugBridge } from '../core/engine/ArscityDebugBridge';
import { useUIStore } from '../ui/state/useUIStore';
import { HudLayout } from '../ui/components/HudLayout';
import { LoginPage } from '../ui/components/LoginPage';
import { WorldHubModal } from '../ui/components/WorldHubModal';
import { WorldPreloadOverlay } from '../ui/components/WorldPreloadOverlay';
import { SnackbarHost } from '../ui/components/SnackbarHost';
import { saveActiveCity } from '../io/LocalStorageManager';
import { IndexedDBStorage } from '../io/IndexedDBStorage';
import { useSnackbarStore } from '../ui/state/useSnackbarStore';
import { getDesktopBridge } from '../core/desktop/DesktopBridge';

const FirstPersonHUD = lazy(() =>
  import('../ui/components/FirstPersonHUD').then((m) => ({ default: m.FirstPersonHUD }))
);
const CinematicDroneHUD = lazy(() =>
  import('../ui/components/CinematicDroneHUD').then((m) => ({ default: m.CinematicDroneHUD }))
);

const HelpModal = lazy(() =>
  import('../ui/components/HelpModal').then((m) => ({ default: m.HelpModal }))
);
const GlossaryModal = lazy(() =>
  import('../ui/components/GlossaryModal').then((m) => ({ default: m.GlossaryModal }))
);
const StyleLibraryModal = lazy(() =>
  import('../ui/components/StyleLibraryModal').then((m) => ({ default: m.StyleLibraryModal }))
);
const SaveLoadModal = lazy(() =>
  import('../ui/components/SaveLoadModal').then((m) => ({ default: m.SaveLoadModal }))
);
const SettingsModal = lazy(() =>
  import('../ui/components/SettingsModal').then((m) => ({ default: m.SettingsModal }))
);
const CustomBuildingCreatorModal = lazy(() =>
  import('../ui/components/CustomBuildingCreatorModal').then((m) => ({ default: m.CustomBuildingCreatorModal }))
);
const PhotoModeOverlay = lazy(() =>
  import('../ui/components/PhotoModeOverlay').then((m) => ({ default: m.PhotoModeOverlay }))
);
const RealWorldExportModal = lazy(() =>
  import('../ui/components/RealWorldExportModal').then((m) => ({ default: m.RealWorldExportModal }))
);
const StudioHubModal = lazy(() =>
  import('../ui/components/StudioHubModal').then((m) => ({ default: m.StudioHubModal }))
);
const NewMapCustomizerModal = lazy(() =>
  import('../ui/components/NewMapCustomizerModal').then((m) => ({ default: m.NewMapCustomizerModal }))
);

export const App: React.FC = () => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const {
    isLoggedIn,
    currentScreen,
    isMapHubOpen,
    login,
    loginAsGuest,
    cameraMode,
    setEngine,
    setFps,
    setStats,
    setHistoryState,
    showGlossary,
    setShowGlossary,
    showStyles,
    setShowStyles,
    showSaveLoad,
    setShowSaveLoad,
    showSettings,
    setShowSettings,
    isCustomBuildingModalOpen,
    setCustomBuildingModalOpen,
    showCustomBuildingStudio,
    setShowCustomBuildingStudio,
    isPhotoMode,
    setIsPhotoMode,
    isRecordingVideo,
    showRealWorldExport,
    setShowRealWorldExport,
    showStudioHub,
    setShowStudioHub,
    isWalkMode,
    toggleWalkMode,
    showHelp,
    setShowHelp,
    isNewMapCustomizerOpen,
  } = useUIStore();
  const [, setSelectionTrigger] = useState<number>(0);

  useEffect(() => {
    if (!containerRef.current) return;

    const engine = new Engine(containerRef.current);
    engine.onFpsUpdate = (fps) => setFps(fps);
    engine.onRoadStatsChanged = (roadLengthKm) => setStats({ roadLengthKm });
    engine.onBuildingStatsChanged = (buildingCount, builtAreaM2) => setStats({ buildingCount, builtAreaM2 });
    engine.onSelectionChanged = () => setSelectionTrigger((prev) => prev + 1);
    engine.lotManager.onLotsUpdated = () => setSelectionTrigger((prev) => prev + 1);
    engine.onHistoryStateChanged = (canUndo, canRedo) => setHistoryState(canUndo, canRedo);
    engine.cameraController.mousepadSensitivity = useUIStore.getState().mousepadSensitivity;
    engine.start();

    setEngine(engine);
    if (typeof window !== 'undefined') {
      (window as any).__ARSCITY_ENGINE__ = engine;
      (window as any).__ARSCITY_UI_STORE__ = useUIStore;
      (window as any).__ARSCITY_THREE__ = THREE;
      (window as any).THREE = THREE;
      (window as any).__arscityDebug = createArscityDebugBridge(engine);
    }

    // QA & Visual Benchmarking Automation (?autoload=malioboro&time=16.25&azimuth=45&elevation=35)
    let isCancelled = false;
    let hasAutoloadParam = false;
    if (typeof window !== 'undefined' && window.location.search) {
      const params = new URLSearchParams(window.location.search);
      const autoMap = params.get('autoload');
      if (autoMap) {
        hasAutoloadParam = true;
        useUIStore.setState({ isLoggedIn: true, currentScreen: 'game', isMapHubOpen: false });
        engine.loadMap(autoMap as any).then(() => {
          if (isCancelled) return;
          const t = parseFloat(params.get('time') || '16.25');
          engine.setTimeOfDay(t, 172);
          useUIStore.setState({ timeOfDay: t });
          const cam = engine.cameraController;
          const azDeg = parseFloat(params.get('azimuth') || '45');
          const elDeg = parseFloat(params.get('elevation') || '35');
          const dist = parseFloat(params.get('dist') || '85');
          const az = (azDeg * Math.PI) / 180;
          const pol = ((90 - elDeg) * Math.PI) / 180;
          cam.setOrbitView(new THREE.Vector3(0, 0, 0), dist, az, pol, true);
        });
      }
    }

    // Arscity v13.0: Auto-load the user's last saved city (or fallback Koridor Simpang Layang Nusantara)
    // live on the 3D canvas behind the Cinematic Title Screen at Senja Golden Hour (17:15 WIB)
    const initScreen = useUIStore.getState();
    if (!hasAutoloadParam && (!initScreen.isLoggedIn || initScreen.currentScreen === 'auth' || initScreen.currentScreen === 'login')) {
      initScreen.setWorldPreloadState({
        active: true,
        progress: 4,
        stage: 1,
        label: 'Menyiapkan Dunia 3D',
        detail: 'Memeriksa proyek kota lokal...',
        cityName: 'Koridor Simpang Layang Nusantara',
      });
      (async () => {
        try {
          const savedList = await IndexedDBStorage.listSavedMaps().catch(() => []);
          if (isCancelled) return;
          const latestMeta = savedList.length > 0 ? savedList[0] : null;
          const initialCityName = latestMeta?.name || 'Koridor Simpang Layang Nusantara';
          const ui = useUIStore.getState();
          ui.setSavedMapsList(savedList);
          // Skip if user already opened New Map Customizer, triggered a manual load, or entered gameplay
          if (ui.currentScreen === 'game' || ui.isLoadingMap || ui.isNewMapCustomizerOpen) {
            if (!ui.isLoadingMap) {
              ui.setWorldPreloadState({ active: false });
            }
            return;
          }

          ui.setWorldPreloadState({
            active: true,
            progress: 10,
            stage: 1,
            label: 'Menyiapkan Dunia 3D',
            detail: 'Menyiapkan tata kota & pencahayaan senja...',
            cityName: initialCityName,
          });

          const prefersReduced =
            typeof window !== 'undefined' &&
            typeof window.matchMedia === 'function' &&
            window.matchMedia('(prefers-reduced-motion: reduce)').matches;
          engine.cameraController.titleAttractReducedMotion = Boolean(
            useUIStore.getState().reduceMotion || prefersReduced
          );

          const res = await engine.loadTitleBackdrop({
            savedCityId: latestMeta?.id ?? null,
            savedCityName: latestMeta?.name ?? null,
            timeOfDay: 17.25,
          });
          if (isCancelled || res.cancelled) return;

          const afterState = useUIStore.getState();
          if (afterState.currentScreen !== 'game' && engine.titleBackdropLoaded) {
            afterState.setTitleBackdropSummary(
              {
                id: res.mapId,
                name: res.mapName,
                mapType: res.mapType,
                buildingCount: res.buildingCount,
                roadLengthKm: res.roadLengthKm,
                isFallbackPreset: res.mapType === 'simpang_layang',
              },
              true
            );
            useUIStore.setState({
              timeOfDay: res.timeOfDay,
              activeMapId: res.mapId,
              activeCityId: res.mapId,
              activeMapName: res.mapName,
            });
          }

          await new Promise((r) => setTimeout(r, 140));
          if (!isCancelled && !useUIStore.getState().isLoadingMap) {
            useUIStore.getState().setWorldPreloadState({ active: false });
          }
        } catch (err) {
          if (!isCancelled) {
            console.warn('[App] Title backdrop init warning:', err);
            useUIStore.getState().setWorldPreloadState({ active: false });
          }
        }
      })();
    }

    const handleKeyDown = (e: KeyboardEvent) => {
      // Don't intercept if user is typing in input
      if ((e.target as HTMLElement)?.tagName === 'INPUT' || (e.target as HTMLElement)?.tagName === 'TEXTAREA') {
        return;
      }

      if (e.key === 'F11') {
        e.preventDefault();
        if (!e.repeat) {
          void useUIStore.getState().toggleBorderlessFullscreen();
        }
        return;
      }

      // Prevent in-game shortcuts from firing on Title Screen or World Hub
      if (useUIStore.getState().currentScreen !== 'game' || useUIStore.getState().isMapHubOpen) {
        return;
      }

      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') {
        e.preventDefault();
        if (e.shiftKey) {
          engine.redo();
        } else {
          engine.undo();
        }
      } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'y') {
        e.preventDefault();
        engine.redo();
      } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'd') {
        e.preventDefault();
        engine.duplicateSelection();
      } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
        e.preventDefault();
        void saveActiveCity(engine).then((res) => {
          useSnackbarStore.getState().showSnackbar({
            variant: res.success ? 'success' : 'warning',
            title: res.success ? 'Perubahan Tersimpan' : 'Gagal Menyimpan Kota',
            detail: res.success ? `${res.title} telah disimpan ke daftar proyek.` : (res.error || 'Terjadi kesalahan saat menyimpan.'),
            durationMs: 2400,
          });
        });
      } else if (e.key === '?' || (e.shiftKey && e.key === '/')) {
        setShowHelp(!useUIStore.getState().showHelp);
      } else if (e.key === 'Escape') {
        const uiState = useUIStore.getState();
        // Guaranteed 1x Esc exit from Cinematic / Drone mode back to Orbit Mode
        if (uiState.cameraMode === 'cinematic_drone' || uiState.cameraMode === 'drone') {
          e.preventDefault();
          engine.exitCinematicDroneToOrbit();
          return;
        }
        setShowHelp(false);
        if (uiState.isPhotoMode) {
          setIsPhotoMode(false);
          return;
        }
        const hasAnySel = Boolean(
          engine.buildingManager.getSelectedBuilding() ||
            engine.lotManager.getSelectedLot() ||
            engine.roadManager.selectedEdgeId ||
            uiState.inspectorVisible
        );
        if (hasAnySel) {
          engine.clearSelection();
          uiState.setInspectorVisible(false);
        }
        if (uiState.activeTool !== 'select') {
          uiState.setActiveTool('select');
        }
      } else if (
        !e.ctrlKey &&
        !e.metaKey &&
        !e.altKey &&
        e.code === 'KeyP' &&
        useUIStore.getState().cameraMode !== 'first_person' &&
        useUIStore.getState().cameraMode !== 'fps'
      ) {
        e.preventDefault();
        setIsPhotoMode(!useUIStore.getState().isPhotoMode);
      } else if (!e.ctrlKey && !e.metaKey && !e.altKey && (useUIStore.getState().cameraMode === 'orbit' || useUIStore.getState().cameraMode === '2d')) {
        // Quick Tool Switching Hotkeys (1-8) matching exact visual order of BottomToolbar
        const toolMap: Record<string, import('../ui/state/useUIStore').MainToolType> = {
          '1': 'select',     // 1. Pilih
          '2': 'road',       // 2. Jalan
          '3': 'zone',       // 3. Zona
          '4': 'build',      // 4. Bangun
          '5': 'nature',     // 5. Lansekap
          '6': 'terraform',  // 6. Tanah dan Air
          '7': 'demolish',   // 7. Bongkar
          '8': 'analyze'     // 8. Analisis
        };
        const targetTool = toolMap[e.key];
        if (targetTool) {
          e.preventDefault();
          useUIStore.getState().setActiveTool(targetTool);
        }
      }
    };
    window.addEventListener('keydown', handleKeyDown);

    // Sync fullscreen state across Electron Desktop IPC and Web Fullscreen API
    const desktop = getDesktopBridge();
    let unsubscribeDesktopFs: (() => void) | null = null;
    if (desktop) {
      desktop.getFullscreen().then((fs) => {
        useUIStore.setState({ isBorderlessFullscreen: Boolean(fs) });
      }).catch(() => {});
      desktop.getFpsCap().then((cap) => {
        useUIStore.getState().setFpsCap(cap);
      }).catch(() => {});
      unsubscribeDesktopFs = desktop.onFullscreenChanged((isFs) => {
        useUIStore.setState({ isBorderlessFullscreen: Boolean(isFs) });
      });
    }
    const handleWebFullscreenChange = () => {
      if (!desktop && typeof document !== 'undefined') {
        useUIStore.setState({ isBorderlessFullscreen: Boolean(document.fullscreenElement) });
      }
    };
    if (typeof document !== 'undefined') {
      document.addEventListener('fullscreenchange', handleWebFullscreenChange);
    }

    return () => {
      isCancelled = true;
      window.removeEventListener('keydown', handleKeyDown);
      if (unsubscribeDesktopFs) unsubscribeDesktopFs();
      if (typeof document !== 'undefined') {
        document.removeEventListener('fullscreenchange', handleWebFullscreenChange);
      }
      engine.dispose();
      setEngine(null);
    };
  }, [setEngine, setFps, setStats, setHistoryState, setIsPhotoMode]);

  return (
    <div style={{ position: 'relative', width: '100%', height: '100%', overflow: 'hidden' }}>
      {/* Layer 1: Content Layer (3D Canvas Viewport Fullscreen) */}
      <div id="canvas-container" ref={containerRef} />

      {/* Gerbang Masuk 1: Glassmorphic Auth / Sign-Up / Login Screen Gateway (Layar 1) */}
      {(!isLoggedIn || currentScreen === 'auth' || currentScreen === 'login') && (
        <LoginPage />
      )}

      {/* Gerbang Masuk 2: World Hub / Map Launcher Screen (Layar 2) */}
      {isLoggedIn && (currentScreen === 'hub' || isMapHubOpen) && (
        <WorldHubModal />
      )}

      {/* Layar 3: In-Game UI Controls & Modals (Hanya saat sesi game aktif) */}
      {isLoggedIn && currentScreen === 'game' && !isMapHubOpen && (
        <>
          {!isPhotoMode && (cameraMode === 'orbit' || cameraMode === '2d') && (
            <HudLayout onOpenHelp={() => setShowHelp(true)} />
          )}

          <Suspense fallback={null}>
            {(cameraMode === 'first_person' || cameraMode === 'fps' || isRecordingVideo) && <FirstPersonHUD />}
            {(cameraMode === 'cinematic_drone' || cameraMode === 'drone') && <CinematicDroneHUD />}

            {/* Dedicated Help Modal */}
            {showHelp && <HelpModal isOpen={showHelp} onClose={() => setShowHelp(false)} />}

            {/* Architectural Education Modals */}
            {showGlossary && <GlossaryModal isOpen={showGlossary} onClose={() => setShowGlossary(false)} />}
            {showStyles && <StyleLibraryModal isOpen={showStyles} onClose={() => setShowStyles(false)} />}

            {/* Polish Modals & Photo Mode */}
            {isPhotoMode && <PhotoModeOverlay />}
            {showSaveLoad && <SaveLoadModal isOpen={showSaveLoad} onClose={() => setShowSaveLoad(false)} />}
            {showRealWorldExport && (
              <RealWorldExportModal
                isOpen={showRealWorldExport}
                onClose={() => setShowRealWorldExport(false)}
              />
            )}
            {showStudioHub && (
              <StudioHubModal
                isOpen={showStudioHub}
                onClose={() => setShowStudioHub(false)}
              />
            )}
          </Suspense>
        </>
      )}

      {/* Studio Rancang Bangunan (Studio CAD) - Top-Level Fullscreen Layer (z-index: 99999) */}
      {(isCustomBuildingModalOpen || showCustomBuildingStudio) && (
        <Suspense fallback={null}>
          <CustomBuildingCreatorModal
            isOpen={true}
            onClose={() => {
              setCustomBuildingModalOpen(false);
              setShowCustomBuildingStudio(false);
            }}
          />
        </Suspense>
      )}

      {/* Pengaturan Global - Dapat dibuka langsung dari Title Screen maupun dari dalam game */}
      {showSettings && (
        <Suspense fallback={null}>
          <SettingsModal isOpen={showSettings} onClose={() => setShowSettings(false)} />
        </Suspense>
      )}

      {/* Modal Kustomisasi Peta Baru (Tahap 2) */}
      {isNewMapCustomizerOpen && (
        <Suspense fallback={null}>
          <NewMapCustomizerModal />
        </Suspense>
      )}

      {/* Minimalist Cinematic Loading Curtain (Dark Navy Archviz Glass) */}
      <WorldPreloadOverlay />

      {/* Global Apple Dynamic Island Feedback Host */}
      <SnackbarHost />
    </div>
  );
};
