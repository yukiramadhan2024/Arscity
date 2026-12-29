import { create } from 'zustand';
import { Engine } from '../../core/engine/Engine';
import { WeatherType } from '../../world/WeatherSystem';
import type { GeographicPresetMode, TerrainSculptMode } from '../../world/Terrain';
import type { GameMode } from '../../world/MapCustomGenerator';
import type { DataLensType } from '../../analysis/DataOverlayManager';
import type { GeographicAtmospherePreset, CloudDensityMode } from '../../core/engine/LightingSystem';
import type { PresentationMaquetteMode } from '../../core/engine/MaquetteModeController';
import { SolarSeason, getSolarSeasonDayOfYear } from '../../core/math/SolarPosition';
import type { SavedMapMeta } from '../../io/IndexedDBStorage';
import type { DslrLensType } from '../../core/engine/CinematicDroneController';
import type {
  BlockSizeMode,
  DistrictTopology,
  LotDensityMode,
  ParkingPolicyMode,
  ZoneDrawMode,
} from '../../zones/ZoneTypes';

export type MainToolType = 'select' | 'road' | 'zone' | 'build' | 'nature' | 'analyze' | 'view' | 'terraform' | 'demolish';
export type ThemeMode = 'auto' | 'light' | 'dark';
export type GlassStyle = 'clear' | 'tinted';
export type { GraphicsQuality } from '../../core/engine/GraphicsPresets';
import type { GraphicsQuality } from '../../core/engine/GraphicsPresets';
import {
  type FpsCapOption,
  getDesktopBridge,
  normalizeFpsCapOption,
} from '../../core/desktop/DesktopBridge';
export type { FpsCapOption };
import type { UrbanLifeDensity } from '../../simulation/AmbientTrafficSystem';
import type { CitizenTripProfile } from '../../simulation/CitizenTripManager';
import { constructionAnimator } from '../../core/ConstructionAnimator';
import { proceduralAudio } from '../../audio/ProceduralAudio';
import {
  normalizeRoadElevationLevel,
  type RoadElevationLevel,
} from '../../roads/RoadTypes';
import {
  type PlayerAvatarConfig,
  type PlayerPerspectiveMode,
  loadSavedPlayerAvatarConfig,
  savePlayerAvatarConfig,
} from '../../simulation/PlayerAvatarTypes';
export type { UrbanLifeDensity, PlayerAvatarConfig, PlayerPerspectiveMode };
export type ViewMode = 'perspective' | 'topdown' | 'inspect';
export type AppScreen = 'auth' | 'login' | 'hub' | 'game';
export type CameraMode = 'orbit' | 'first_person' | 'cinematic_drone' | 'drone' | '2d' | 'fps';
export type ModalId =
  | 'glossary'
  | 'styles'
  | 'saveLoad'
  | 'settings'
  | 'customBuildingStudio'
  | 'realWorldExport'
  | 'studioHub'
  | 'help';

interface UIState {
  engine: Engine | null;
  setEngine: (engine: Engine | null) => void;

  activeTool: MainToolType;
  setActiveTool: (tool: MainToolType) => void;

  // Parametric District & Subdivision Zoning Planner (Dept. of Planning)
  districtTopology: DistrictTopology;
  setDistrictTopology: (topology: DistrictTopology) => void;
  lotDensity: LotDensityMode;
  setLotDensity: (density: LotDensityMode) => void;
  parkingPolicy: ParkingPolicyMode;
  setParkingPolicy: (policy: ParkingPolicyMode) => void;
  zoneDrawingMode: ZoneDrawMode;
  setZoneDrawingMode: (mode: ZoneDrawMode) => void;
  blockSize: BlockSizeMode;
  setBlockSize: (size: BlockSizeMode) => void;

  timeOfDay: number; // 0.0 to 24.0
  setTimeOfDay: (hour: number) => void;

  dayOfYear: number;
  setDayOfYear: (day: number) => void;
  solarSeason: SolarSeason;
  setSolarSeason: (season: SolarSeason) => void;

  weather: WeatherType;
  setWeather: (weather: WeatherType) => void;

  cloudDensityMode: CloudDensityMode;
  setCloudDensityMode: (mode: CloudDensityMode) => void;
  rainbowPreview: boolean;
  setRainbowPreview: (enabled: boolean) => void;
  toggleRainbowPreview: () => void;

  gridSnap: number | boolean; // 1, 5, 10 or boolean toggle
  setGridSnap: (step: number | boolean) => void;

  gridVisible: boolean;
  toggleGridVisible: () => void;

  isTopDown: boolean;
  toggleTopDown: () => void;

  isInspectMode: boolean;
  toggleInspectMode: () => void;

  // Camera Modes: Orbit (God-View), First-Person Walkthrough, Cinematic Drone Tour
  cameraMode: CameraMode;
  setCameraMode: (mode: CameraMode) => void;
  active2DFloorIndex: number;
  set2DFloorIndex: (index: number) => void;
  sectionCutMode: 'none' | 'floor_plan' | 'section_vertical' | 'vertical_x' | 'vertical_z';
  verticalCutOffset: number;
  setSectionCut: (
    mode: 'none' | 'floor_plan' | 'section_vertical' | 'vertical_x' | 'vertical_z',
    offset?: number
  ) => void;
  isDroneTour: boolean;
  toggleDroneTour: () => void;

  // Video Recording & DSLR Photo Mode
  isRecordingVideo: boolean;
  recordingSeconds: number;
  startVideoRecording: () => void;
  stopVideoRecording: () => void;
  dslrLens: DslrLensType;
  setDslrLens: (lens: DslrLensType) => void;
  captureDslrPhoto: () => void;

  fps: number;
  setFps: (fps: number) => void;
  showFps: boolean;
  setShowFps: (show: boolean) => void;
  toggleShowFps: () => void;
  isStudioMode: boolean;
  setStudioMode: (val: boolean) => void;
  toggleStudioMode: () => void;
  isCommandPaletteOpen: boolean;
  setCommandPaletteOpen: (open: boolean) => void;
  toggleCommandPalette: () => void;
  recentBuildingKeys: string[];
  recordRecentBuilding: (key: string) => void;
  favoriteBuildingKeys: string[];
  toggleFavoriteBuilding: (key: string) => void;
  showLODOverlay: boolean;
  setShowLODOverlay: (show: boolean) => void;
  toggleShowLODOverlay: () => void;
  showPerformanceProfiler: boolean;
  setShowPerformanceProfiler: (show: boolean) => void;
  toggleShowPerformanceProfiler: () => void;
  lodZoneCounts: {
    zone0: number;
    zone1: number;
    zone2: number;
    totalBuildings: number;
    totalLandscape?: number;
  };
  setLodZoneCounts: (counts: {
    zone0: number;
    zone1: number;
    zone2: number;
    totalBuildings: number;
    totalLandscape?: number;
  }) => void;
  showLotOverlays: boolean;
  setShowLotOverlays: (show: boolean) => void;
  toggleShowLotOverlays: () => void;
  adaptiveGlass: 'normal' | 'low';

  canUndo: boolean;
  canRedo: boolean;
  historyVersion: number;
  setHistoryState: (canUndo: boolean, canRedo: boolean) => void;

  // City statistics
  stats: {
    buildingCount: number;
    roadLengthKm: number;
    builtAreaM2: number;
    greenRatioPercent: number;
  };
  setStats: (stats: Partial<UIState['stats']>) => void;

  // iOS 27 Liquid Glass Settings
  themeMode: ThemeMode;
  resolvedTheme: 'light' | 'dark';
  setThemeMode: (mode: ThemeMode) => void;

  glassStyle: GlassStyle;
  setGlassStyle: (style: GlassStyle) => void;

  glassOpacity: number; // 0.35 - 0.95, default 0.60
  setGlassOpacity: (val: number) => void;

  textScale: number; // 0.9 - 1.3, default 1.0
  setTextScale: (val: number) => void;

  reduceMotion: boolean;
  setReduceMotion: (val: boolean) => void;

  cameraBobbing: boolean;
  setCameraBobbing: (val: boolean) => void;

  highContrast: boolean;
  setHighContrast: (val: boolean) => void;

  inspectorVisible: boolean;
  setInspectorVisible: (val: boolean) => void;

  isSideDockExpanded: boolean;
  setIsSideDockExpanded: (val: boolean) => void;

  // Canvas Drag Ghosting (auto-transparent HUD when dragging ZoneTool / RoadTool)
  isCanvasDragging: boolean;
  setIsCanvasDragging: (dragging: boolean) => void;

  // Centralized Modal Management (Single Modal Rule)
  activeModal: ModalId | null;
  openModal: (id: ModalId) => void;
  closeModal: () => void;
  showHelp: boolean;
  setShowHelp: (val: boolean) => void;

  // Education modals
  showGlossary: boolean;
  setShowGlossary: (val: boolean) => void;
  showStyles: boolean;
  setShowStyles: (val: boolean) => void;

  // Polish modals & modes
  showSaveLoad: boolean;
  setShowSaveLoad: (val: boolean) => void;
  showSettings: boolean;
  setShowSettings: (val: boolean) => void;
  isPhotoMode: boolean;
  setIsPhotoMode: (val: boolean) => void;
  graphicsQuality: GraphicsQuality;
  setGraphicsQuality: (val: GraphicsQuality) => void;
  fpsCap: FpsCapOption;
  setFpsCap: (cap: FpsCapOption) => void;
  isBorderlessFullscreen: boolean;
  setBorderlessFullscreen: (enabled: boolean) => Promise<void>;
  toggleBorderlessFullscreen: () => Promise<void>;
  urbanLifeEnabled: boolean;
  setUrbanLifeEnabled: (enabled: boolean) => void;
  noVehicles: boolean;
  setNoVehicles: (noVehicles: boolean) => void;
  noNpcs: boolean;
  setNoNpcs: (noNpcs: boolean) => void;
  instantConstruction: boolean;
  setInstantConstruction: (instant: boolean) => void;
  urbanLifeDensity: UrbanLifeDensity;
  setUrbanLifeDensity: (density: UrbanLifeDensity) => void;
  soundEnabled: boolean;
  toggleSound: () => void;

  // Mousepad sensitivity (0.2x to 3.0x, default 1.0x)
  mousepadSensitivity: number;
  setMousepadSensitivity: (val: number) => void;

  // Custom building designer studio modal
  isCustomBuildingModalOpen: boolean;
  setCustomBuildingModalOpen: (val: boolean) => void;
  showCustomBuildingStudio: boolean;
  setShowCustomBuildingStudio: (val: boolean) => void;

  // Active Terrain Mode, Geography Presets, Atmosphere Presets, & Live Map Expansion
  activeTerrainMode: TerrainSculptMode;
  setActiveTerrainMode: (mode: TerrainSculptMode) => void;
  autoBiomeFlora: boolean;
  setAutoBiomeFlora: (enabled: boolean) => void;
  activeGeographicPreset: GeographicPresetMode;
  applyGeographicPreset: (preset: GeographicPresetMode) => void;
  activeAtmospherePreset: GeographicAtmospherePreset;
  setAtmospherePreset: (preset: GeographicAtmospherePreset) => void;
  mapSize: number;
  setMapSize: (size: number) => void;
  expandMapBounds: (newSize: number) => void;
  gameMode: GameMode;
  setGameMode: (mode: GameMode) => void;
  activeDataLens: DataLensType;
  setActiveDataLens: (lens: DataLensType) => void;
  brtTransitEnabled: boolean;
  setBrtTransitEnabled: (enabled: boolean) => void;
  isPlacingBrtHalte: boolean;
  setIsPlacingBrtHalte: (active: boolean) => void;
  roadElevationOffset: RoadElevationLevel;
  setRoadElevationOffset: (level: RoadElevationLevel | number) => void;
  isRoundaboutMode: boolean;
  setIsRoundaboutMode: (active: boolean) => void;
  isRailMode: boolean;
  setIsRailMode: (active: boolean) => void;
  railElevationMode: 'krl_surface' | 'lrt_elevated';
  setRailElevationMode: (mode: 'krl_surface' | 'lrt_elevated') => void;
  railSubMode: 'track' | 'station';
  setRailSubMode: (subMode: 'track' | 'station') => void;
  railTrainCount: number;
  setRailTrainCount: (count: number) => void;
  followingTrainId: string | null;
  setFollowingTrainId: (trainId: string | null) => void;
  selectedCitizenTrip: CitizenTripProfile | null;
  isFollowingCitizen: boolean;
  setSelectedCitizenTrip: (trip: CitizenTripProfile | null, following?: boolean) => void;
  citizenFollowTrip: CitizenTripProfile | null;
  citizenFollowPerspective: 'third_person' | 'first_person';
  setCitizenFollowState: (
    trip: CitizenTripProfile | null,
    perspective?: 'third_person' | 'first_person'
  ) => void;
  facadeRenovationBuildingId: string | null;
  setFacadeRenovationBuildingId: (buildingId: string | null) => void;
  constructionSpeed: 1 | 5;
  setConstructionSpeed: (speed: 1 | 5) => void;
  completeAllConstructions: () => void;
  carFreeDayActive: boolean;
  pasarMalamActive: boolean;
  toggleCarFreeDay: () => void;
  togglePasarMalam: () => void;
  isSubsurfaceXRay: boolean;
  setSubsurfaceXRay: (enabled: boolean) => void;
  drainageCapacityTier: 1 | 2 | 3;
  upgradeDrainageCapacity: () => void;
  rooftopSolarEnabled: boolean;
  toggleRooftopSolar: () => void;

  // Milestone T6: Real-World CAD/3D Exporter & Underlay modal
  showRealWorldExport: boolean;
  setShowRealWorldExport: (val: boolean) => void;

  // Arscity v6.0 Studio Hub & Maquette Presentation
  showStudioHub: boolean;
  setShowStudioHub: (val: boolean) => void;
  presentationMaquetteMode: PresentationMaquetteMode;
  setPresentationMaquetteMode: (mode: PresentationMaquetteMode) => void;

  // Milestone T6: Walk Mode (1.6m eye level)
  isWalkMode: boolean;
  toggleWalkMode: () => void;

  // First-Person Hands-Free, X-Ray Phasing, Third-Person View & Avatar
  fpHandsFreeMode: boolean;
  setFpHandsFreeMode: (val: boolean) => void;
  toggleFpHandsFreeMode: () => void;
  fpGhostWalkXRay: boolean;
  setFpGhostWalkXRay: (val: boolean) => void;
  toggleFpGhostWalkXRay: () => void;
  fpPerspectiveMode: PlayerPerspectiveMode;
  setFpPerspectiveMode: (mode: PlayerPerspectiveMode) => void;
  toggleFpPerspectiveMode: () => void;
  playerAvatarConfig: PlayerAvatarConfig;
  setPlayerAvatarConfig: (partial: Partial<PlayerAvatarConfig>) => void;

  // World Preload Pipeline (Minimalist Cinematic Loading Curtain)
  isPreloadingWorld: boolean;
  preloadProgress: number;
  preloadStage: number;
  preloadStageLabel: string;
  preloadDetail: string;
  preloadCityName: string;
  setWorldPreloadState: (state: {
    active?: boolean;
    progress?: number;
    stage?: number;
    label?: string;
    detail?: string;
    cityName?: string;
  }) => void;

  // Live 3D Title Screen Backdrop State (Arscity v13.0)
  titleBackdropReady: boolean;
  titleBackdropSummary: {
    id: string;
    name: string;
    mapType?: 'saved' | 'simpang_layang' | 'malioboro' | 'empty';
    buildingCount: number;
    roadLengthKm: number;
    isFallbackPreset: boolean;
  } | null;
  setTitleBackdropSummary: (
    summary: UIState['titleBackdropSummary'],
    ready?: boolean
  ) => void;
  continueFromTitleBackdrop: (target: {
    mapType: 'saved' | 'simpang_layang' | 'malioboro' | 'empty';
    mapId: string;
    mapName: string;
    timeOfDay?: number;
    preserveUnsavedChanges?: boolean;
  }) => Promise<boolean>;

  // Authentication & Screen Navigation
  isLoggedIn: boolean;
  userEmail: string | null;
  currentScreen: AppScreen;
  setCurrentScreen: (screen: AppScreen) => void;
  login: (email: string) => void;
  loginAsGuest: () => void;
  logout: () => void;

  // World Hub & Map Loading Pipeline
  isMapHubOpen: boolean;
  isNewMapCustomizerOpen: boolean;
  openNewMapCustomizer: () => void;
  closeNewMapCustomizer: () => void;
  isLoadingMap: boolean;
  loadingMapMessage: string;
  activeMapId: string;
  activeCityId: string | null;
  hasUnsavedChanges: boolean;
  activeMapName: string;
  savedMapsList: SavedMapMeta[];
  openMapHub: () => void;
  closeMapHub: () => void;
  startGame: () => void;
  setLoadingMap: (loading: boolean, message?: string) => void;
  setActiveMap: (id: string, name: string) => void;
  setActiveCityId: (id: string | null) => void;
  setHasUnsavedChanges: (dirty: boolean) => void;
  setSavedMapsList: (list: SavedMapMeta[]) => void;
  refreshSavedMaps: () => Promise<void>;
  loadMap: (mapType: 'empty' | 'malioboro' | 'simpang_layang' | 'saved', mapId?: string, mapName?: string) => Promise<boolean>;
}

const STORAGE_KEY_SETTINGS = 'arscity_ios27_settings';
const STORAGE_KEY_AUTH = 'arscity_auth_session';

const loadSavedAuth = () => {
  try {
    // Purge legacy persisted auth from localStorage so browser refresh won't bypass login
    localStorage.removeItem(STORAGE_KEY_AUTH);
    const raw = sessionStorage.getItem(STORAGE_KEY_AUTH);
    if (raw) {
      const data = JSON.parse(raw);
      if (data && data.isLoggedIn) {
        return { isLoggedIn: true, userEmail: data.userEmail || 'Pengguna Arscity' };
      }
    }
  } catch {}
  return { isLoggedIn: false, userEmail: null };
};

const savedAuth = typeof window !== 'undefined' ? loadSavedAuth() : { isLoggedIn: false, userEmail: null };

const loadSavedSettings = () => {
  try {
    const raw = localStorage.getItem(STORAGE_KEY_SETTINGS);
    if (raw) return JSON.parse(raw);
  } catch (e) {
    // Ignore storage read errors
  }
  return {};
};

const savedSettings = loadSavedSettings();
const initialThemeMode: ThemeMode = (savedSettings.themeMode === 'light' || savedSettings.themeMode === 'dark' || savedSettings.themeMode === 'auto') ? savedSettings.themeMode : 'light';
const initialGlassStyle: GlassStyle = savedSettings.glassStyle || 'clear';
const initialGlassOpacity: number = typeof savedSettings.glassOpacity === 'number' ? savedSettings.glassOpacity : 0.60;
const initialTextScale: number = typeof savedSettings.textScale === 'number' ? savedSettings.textScale : 1.0;
const initialReduceMotion: boolean = !!savedSettings.reduceMotion;
const initialCameraBobbing: boolean = savedSettings.cameraBobbing !== false;
const initialHighContrast: boolean = !!savedSettings.highContrast;
const initialMousepadSensitivity: number = typeof savedSettings.mousepadSensitivity === 'number' ? savedSettings.mousepadSensitivity : 1.0;
const initialGraphicsQuality: GraphicsQuality = savedSettings.graphicsQuality || 'ultra';
const initialFpsCap: FpsCapOption = normalizeFpsCapOption(savedSettings.fpsCap ?? 0);
const initialUrbanLifeEnabled: boolean = savedSettings.urbanLifeEnabled !== false;
const initialNoVehicles: boolean = savedSettings.noVehicles === true;
const initialNoNpcs: boolean = savedSettings.noNpcs === true;
const initialInstantConstruction: boolean = savedSettings.instantConstruction === true;
constructionAnimator.setInstantConstruction(initialInstantConstruction);
const initialUrbanLifeDensity: UrbanLifeDensity =
  savedSettings.urbanLifeDensity === 'low' ||
  savedSettings.urbanLifeDensity === 'normal' ||
  savedSettings.urbanLifeDensity === 'high'
    ? savedSettings.urbanLifeDensity
    : 'normal';
const initialCloudDensityMode: CloudDensityMode =
  savedSettings.cloudDensityMode === 'auto' ||
  savedSettings.cloudDensityMode === 'clear' ||
  savedSettings.cloudDensityMode === 'cloudy' ||
  savedSettings.cloudDensityMode === 'overcast'
    ? savedSettings.cloudDensityMode
    : 'auto';

const applyThemeTokensToDOM = (
  theme: 'light' | 'dark',
  glassStyle: GlassStyle,
  opacity: number,
  quality: GraphicsQuality,
  textScale: number,
  reduceMotion: boolean,
  highContrast: boolean
) => {
  if (typeof document === 'undefined') return;
  const root = document.documentElement;
  root.setAttribute('data-theme', theme);
  root.setAttribute('data-glass', glassStyle);
  root.setAttribute('data-contrast', highContrast ? 'high' : 'normal');
  root.setAttribute('data-reduced-motion', reduceMotion ? 'true' : 'false');
  root.style.setProperty('--glass-opacity', opacity.toFixed(2));
  const blurValue = quality === 'low' ? '0px' : quality === 'ultra' ? '24px' : quality === 'high' ? '16px' : '12px';
  root.style.setProperty('--glass-blur', blurValue);
  root.style.setProperty('--font-scale', '1.0');
};

let lowFpsStartTime: number | null = null;

export const useUIStore = create<UIState>((set, get) => {
  const calculateResolvedTheme = (mode: ThemeMode, hour: number): 'light' | 'dark' => {
    if (mode === 'light') return 'light';
    if (mode === 'dark') return 'dark';
    if (typeof window !== 'undefined' && window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches) {
      return 'dark';
    }
    return 'light';
  };

  const initialHour = 16.25; // 16:15 WIB Golden Hour Default
  const initialResolved = calculateResolvedTheme(initialThemeMode, initialHour);

  // Sync with OS theme changes when themeMode === 'auto'
  if (typeof window !== 'undefined' && window.matchMedia) {
    const mq = window.matchMedia('(prefers-color-scheme: dark)');
    mq.addEventListener('change', () => {
      const state = get();
      if (state.themeMode === 'auto') {
        const resolved = mq.matches ? 'dark' : 'light';
        set({ resolvedTheme: resolved });
        applyThemeTokensToDOM(
          resolved,
          state.glassStyle,
          state.glassOpacity,
          state.graphicsQuality,
          state.textScale,
          state.reduceMotion,
          state.highContrast
        );
      }
    });
  }

  // Apply initial settings immediately to document
  applyThemeTokensToDOM(
    initialResolved,
    initialGlassStyle,
    initialGlassOpacity,
    initialGraphicsQuality,
    initialTextScale,
    initialReduceMotion,
    initialHighContrast
  );

  const saveSettings = () => {
    try {
      const state = get();
      localStorage.setItem(
        STORAGE_KEY_SETTINGS,
        JSON.stringify({
          themeMode: state.themeMode,
          glassStyle: state.glassStyle,
          glassOpacity: state.glassOpacity,
          textScale: state.textScale,
          reduceMotion: state.reduceMotion,
          cameraBobbing: state.cameraBobbing,
          highContrast: state.highContrast,
          graphicsQuality: state.graphicsQuality,
          fpsCap: state.fpsCap,
          mousepadSensitivity: state.mousepadSensitivity,
          urbanLifeEnabled: state.urbanLifeEnabled,
          noVehicles: state.noVehicles,
          noNpcs: state.noNpcs,
          instantConstruction: state.instantConstruction,
          urbanLifeDensity: state.urbanLifeDensity,
          cloudDensityMode: state.cloudDensityMode
        })
      );
    } catch (e) {
      // Ignore storage write errors
    }
  };

  return {
    engine: null,
    isCanvasDragging: false,
    setIsCanvasDragging: (isCanvasDragging: boolean) => {
      if (get().isCanvasDragging !== isCanvasDragging) {
        set({ isCanvasDragging });
      }
    },
    setEngine: (engine) => {
      set({ engine });
      if (engine) {
        engine.setGraphicsQuality(get().graphicsQuality);
        engine.setFpsCap?.(get().fpsCap);
        engine.setCloudDensityMode?.(get().cloudDensityMode, true);
        engine.setRainbowPreview?.(get().rainbowPreview, true);
        if (engine.cameraController) {
          engine.cameraController.titleAttractReducedMotion = get().reduceMotion;
        }
        engine.setUrbanLifeConfig?.(get().urbanLifeEnabled, get().urbanLifeDensity, {
          noVehicles: get().noVehicles,
          noNpcs: get().noNpcs
        });
        engine.onCameraModeChanged = (mode) => {
          set({
            cameraMode: mode,
            isWalkMode: mode === 'first_person',
            isDroneTour: mode === 'cinematic_drone'
          });
        };
        engine.cinematicDroneController.onRecordingStateChanged = (isRecording, seconds) => {
          set({ isRecordingVideo: isRecording, recordingSeconds: seconds });
        };
        engine.onLODZoneCountsChanged = (counts) => {
          if (get().showLODOverlay) {
            set({ lodZoneCounts: counts });
          }
        };
        engine.zoneTool?.setDistrictOptions({
          topology: get().districtTopology,
          lotDensity: get().lotDensity,
          parkingPolicy: get().parkingPolicy,
          drawMode: get().zoneDrawingMode,
          blockSize: get().blockSize,
        });
      }
    },

    activeTool: 'select',
    setActiveTool: (activeTool) => {
      set({ activeTool });
      const engine = get().engine;
      if (engine) {
        engine.setActiveTool(activeTool);
        if (activeTool === 'terraform') {
          const mode = get().activeTerrainMode || 'river';
          if (engine.terraformTool) engine.terraformTool.setMode(mode);
          if (engine.terrainTool) engine.terrainTool.setMode(mode);
        }
      }
    },

    districtTopology: 'grid',
    setDistrictTopology: (districtTopology) => {
      set({ districtTopology });
      get().engine?.zoneTool?.setTopology(districtTopology);
    },
    lotDensity: 'roomy',
    setLotDensity: (lotDensity) => {
      set({ lotDensity });
      get().engine?.zoneTool?.setLotDensity(lotDensity);
    },
    parkingPolicy: 'standard',
    setParkingPolicy: (parkingPolicy) => {
      set({ parkingPolicy });
      get().engine?.zoneTool?.setParkingPolicy(parkingPolicy);
    },
    zoneDrawingMode: 'rectangle',
    setZoneDrawingMode: (zoneDrawingMode) => {
      set({ zoneDrawingMode });
      get().engine?.zoneTool?.setDrawMode(zoneDrawingMode);
    },
    blockSize: 'auto',
    setBlockSize: (blockSize) => {
      set({ blockSize });
      get().engine?.zoneTool?.setBlockSize(blockSize);
    },

    timeOfDay: initialHour,
    setTimeOfDay: (timeOfDay) => {
      const currentMode = get().themeMode;
      const nextResolved = calculateResolvedTheme(currentMode, timeOfDay);
      if (nextResolved !== get().resolvedTheme) {
        set({ resolvedTheme: nextResolved });
        applyThemeTokensToDOM(
          nextResolved,
          get().glassStyle,
          get().glassOpacity,
          get().graphicsQuality,
          get().textScale,
          get().reduceMotion,
          get().highContrast
        );
      }
      set({ timeOfDay });
      get().engine?.setTimeOfDay(timeOfDay, get().dayOfYear);
    },

    dayOfYear: 172,
    setDayOfYear: (dayOfYear) => {
      set({ dayOfYear });
      get().engine?.setTimeOfDay(get().timeOfDay, dayOfYear);
    },

    solarSeason: 'solstice_jun' as SolarSeason,
    setSolarSeason: (solarSeason: SolarSeason) => {
      const day = getSolarSeasonDayOfYear(solarSeason);
      set({ solarSeason, dayOfYear: day });
      get().engine?.setTimeOfDay(get().timeOfDay, day);
    },

    weather: 'clear',
    setWeather: (weather) => {
      set({ weather });
      get().engine?.setWeather(weather);
    },

    cloudDensityMode: initialCloudDensityMode,
    setCloudDensityMode: (cloudDensityMode) => {
      set({ cloudDensityMode });
      get().engine?.setCloudDensityMode?.(cloudDensityMode);
      saveSettings();
    },

    rainbowPreview: false,
    setRainbowPreview: (rainbowPreview) => {
      const enabled = Boolean(rainbowPreview);
      set({ rainbowPreview: enabled });
      get().engine?.setRainbowPreview?.(enabled);
    },
    toggleRainbowPreview: () => {
      get().setRainbowPreview(!get().rainbowPreview);
    },

    gridSnap: 1,
    setGridSnap: (gridSnap) => {
      set({ gridSnap });
      if (typeof gridSnap === 'number') {
        get().engine?.setGridSnap(gridSnap);
      }
    },

    gridVisible: true,
    toggleGridVisible: () => {
      const next = !get().gridVisible;
      set({ gridVisible: next });
      get().engine?.toggleGrid(next);
    },

    isTopDown: false,
    toggleTopDown: () => {
      const engine = get().engine;
      if (engine) {
        engine.cameraController.toggleTopDown();
        set({ isTopDown: engine.cameraController.isOrthographic });
      }
    },

    isInspectMode: false,
    toggleInspectMode: () => {
      const engine = get().engine;
      if (engine) {
        engine.cameraController.isInspectMode = !engine.cameraController.isInspectMode;
        set({ isInspectMode: engine.cameraController.isInspectMode });
      }
    },

    cameraMode: 'orbit',
    active2DFloorIndex: 0,
    sectionCutMode: 'none',
    verticalCutOffset: 0,
    setSectionCut: (mode, offset) => {
      const nextOffset = offset !== undefined && Number.isFinite(offset) ? offset : get().verticalCutOffset;
      const engine = get().engine;
      if (engine && engine.sectionCutManager) {
        const selectedBld = engine.buildingManager?.getSelectedBuilding?.();
        const center = selectedBld
          ? selectedBld.position.clone()
          : engine.cameraController.target.clone();
        engine.sectionCutManager.updateCenter(center);
        engine.sectionCutManager.setCutOffset(nextOffset);
        engine.sectionCutManager.setCutMode(mode);
        if (mode === 'vertical_x' || mode === 'vertical_z' || mode === 'section_vertical') {
          engine.sectionCutManager.visualizerGroup.visible = true;
        }
      }
      set({ sectionCutMode: mode, verticalCutOffset: nextOffset });
    },
    set2DFloorIndex: (index: number) => {
      const safeIndex = Number.isFinite(index) ? Math.max(0, Math.floor(index)) : 0;
      if (get().active2DFloorIndex === safeIndex) return;
      const engine = get().engine;
      if (engine && typeof engine.set2DFloor === 'function') {
        engine.set2DFloor(safeIndex);
      }
      set({ active2DFloorIndex: safeIndex });
    },
    setCameraMode: (mode) => {
      const engine = get().engine;
      const enteringFirstPerson = mode === 'first_person' || mode === 'fps';
      if (engine) {
        if (mode === '2d') {
          const needsLazy2DWarmup =
            !engine.is2DPlanMode &&
            engine.has2DShadersPrewarmed === false &&
            typeof engine.prewarm2DShadersIfNeeded === 'function' &&
            Boolean(
              typeof window !== 'undefined' &&
              engine.renderer &&
              typeof (engine.renderer as any).getContext === 'function' &&
              (engine.renderer as any).getContext()
            );

          if (needsLazy2DWarmup) {
            const curName = get().activeMapName || 'Koridor Simpang Layang Nusantara';
            get().setWorldPreloadState({
              active: true,
              progress: 45,
              stage: 4,
              label: 'Menyiapkan Tampilan Denah 2D',
              detail: 'Mengompilasi shader potongan denah arsitektur...',
              cityName: curName,
            });
            void (async () => {
              try {
                await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
                await engine.prewarm2DShadersIfNeeded();
                get().setWorldPreloadState({ progress: 96, detail: 'Membuka mode Denah 2D...' });
                if (!engine.is2DPlanMode) {
                  engine.setCameraMode('2d');
                }
                set({
                  cameraMode: '2d',
                  isTopDown: true,
                  isWalkMode: false,
                  isDroneTour: false,
                  fpGhostWalkXRay: false,
                });
              } finally {
                get().setWorldPreloadState({ active: false });
              }
            })();
            return;
          }

          if (!engine.is2DPlanMode) {
            engine.setCameraMode('2d');
          }
        } else {
          const engineMode = mode === 'drone' ? 'cinematic_drone' : (mode === 'fps' ? 'first_person' : mode);
          engine.setCameraMode(engineMode);
        }
      }
      set({
        cameraMode: mode,
        isTopDown: mode === '2d',
        isWalkMode: enteringFirstPerson,
        isDroneTour: mode === 'cinematic_drone' || mode === 'drone',
        ...(enteringFirstPerson
          ? { fpHandsFreeMode: true, fpGhostWalkXRay: false }
          : { fpGhostWalkXRay: false })
      });
    },

    isWalkMode: false,
    toggleWalkMode: () => {
      const current = get().cameraMode;
      const nextMode = current === 'first_person' ? 'orbit' : 'first_person';
      get().setCameraMode(nextMode);
    },

    fpHandsFreeMode: true,
    setFpHandsFreeMode: (val) => {
      const next = Boolean(val);
      set({ fpHandsFreeMode: next });
      const engine = get().engine;
      const fp = engine?.firstPersonController;
      if (fp && fp.fpHandsFreeMode !== next && typeof fp.setHandsFreeMode === 'function') {
        fp.setHandsFreeMode(next);
      }
    },
    toggleFpHandsFreeMode: () => {
      get().setFpHandsFreeMode(!get().fpHandsFreeMode);
    },

    fpGhostWalkXRay: false,
    setFpGhostWalkXRay: (val) => {
      const next = Boolean(val);
      set({ fpGhostWalkXRay: next });
      const engine = get().engine;
      const fp = engine?.firstPersonController;
      if (fp && fp.fpGhostWalkXRay !== next && typeof fp.toggleGhostWalkXRay === 'function') {
        fp.toggleGhostWalkXRay(next);
      }
    },
    toggleFpGhostWalkXRay: () => {
      get().setFpGhostWalkXRay(!get().fpGhostWalkXRay);
    },

    fpPerspectiveMode: 'first_person',
    setFpPerspectiveMode: (mode) => {
      const next: PlayerPerspectiveMode = mode === 'third_person' ? 'third_person' : 'first_person';
      set({ fpPerspectiveMode: next });
      const engine = get().engine;
      const fp = engine?.firstPersonController as any;
      if (fp && fp.perspectiveMode !== next && typeof fp.setPerspectiveMode === 'function') {
        fp.setPerspectiveMode(next);
      }
    },
    toggleFpPerspectiveMode: () => {
      const next: PlayerPerspectiveMode =
        get().fpPerspectiveMode === 'third_person' ? 'first_person' : 'third_person';
      get().setFpPerspectiveMode(next);
    },

    playerAvatarConfig: loadSavedPlayerAvatarConfig(),
    setPlayerAvatarConfig: (partial) => {
      const current = get().playerAvatarConfig;
      const next: PlayerAvatarConfig = { ...current, ...partial };
      savePlayerAvatarConfig(next);
      set({ playerAvatarConfig: next });
      const engine = get().engine;
      const fp = engine?.firstPersonController as any;
      if (fp && typeof fp.setAvatarConfig === 'function') {
        fp.setAvatarConfig(next);
      }
    },

    isPreloadingWorld: false,
    preloadProgress: 0,
    preloadStage: 1,
    preloadStageLabel: 'Menyiapkan Mesin Kota',
    preloadDetail: 'Menginisialisasi tata kota & material 3D...',
    preloadCityName: 'Koridor Simpang Layang Nusantara',
    setWorldPreloadState: (patch) => {
      set((prev) => ({
        isPreloadingWorld: patch.active !== undefined ? patch.active : prev.isPreloadingWorld,
        preloadProgress: patch.progress !== undefined ? Math.max(0, Math.min(100, patch.progress)) : prev.preloadProgress,
        preloadStage: patch.stage !== undefined ? patch.stage : prev.preloadStage,
        preloadStageLabel: patch.label !== undefined ? patch.label : prev.preloadStageLabel,
        preloadDetail: patch.detail !== undefined ? patch.detail : prev.preloadDetail,
        preloadCityName: patch.cityName !== undefined ? patch.cityName : prev.preloadCityName,
      }));
    },

    titleBackdropReady: false,
    titleBackdropSummary: null,
    setTitleBackdropSummary: (summary, ready) => {
      set((prev) => ({
        titleBackdropSummary: summary,
        titleBackdropReady: ready !== undefined ? ready : prev.titleBackdropReady,
      }));
    },
    continueFromTitleBackdrop: async (target) => {
      const store = get();
      const guestEmail = store.userEmail || 'Tamu Demo Arscity';
      try {
        localStorage.removeItem(STORAGE_KEY_AUTH);
        sessionStorage.setItem(STORAGE_KEY_AUTH, JSON.stringify({ isLoggedIn: true, userEmail: guestEmail }));
      } catch {}

      const eng = store.engine;
      if (
        eng &&
        eng.titleBackdropLoaded &&
        eng.titleBackdropCityId === target.mapId
      ) {
        eng.enterGameplayFromTitleBackdrop();
        if (typeof target.timeOfDay === 'number' && Number.isFinite(target.timeOfDay)) {
          set({ timeOfDay: target.timeOfDay });
        }
        const keepUnsaved =
          target.preserveUnsavedChanges === false
            ? false
            : store.hasUnsavedChanges;
        set({
          isLoggedIn: true,
          userEmail: guestEmail,
          activeMapId: target.mapId,
          activeCityId: target.mapId,
          activeMapName: target.mapName,
          hasUnsavedChanges: keepUnsaved,
          currentScreen: 'game',
          isMapHubOpen: false,
        });
        return true;
      }

      set({ isLoggedIn: true, userEmail: guestEmail, isMapHubOpen: false });
      return store.loadMap(target.mapType, target.mapId, target.mapName);
    },

    isDroneTour: false,
    toggleDroneTour: () => {
      const current = get().cameraMode;
      const nextMode = current === 'cinematic_drone' ? 'orbit' : 'cinematic_drone';
      get().setCameraMode(nextMode);
    },

    isRecordingVideo: false,
    recordingSeconds: 0,
    startVideoRecording: () => {
      const engine = get().engine;
      if (engine) {
        const ok = engine.cinematicDroneController.startVideoRecording();
        if (ok) {
          set({ isRecordingVideo: true, recordingSeconds: 0 });
        }
      }
    },
    stopVideoRecording: () => {
      const engine = get().engine;
      if (engine) {
        engine.cinematicDroneController.stopVideoRecording();
      }
      set({ isRecordingVideo: false });
    },

    isPhotoMode: false,
    setIsPhotoMode: (isPhotoMode) => set({ isPhotoMode }),

    dslrLens: '50mm',
    setDslrLens: (dslrLens) => {
      set({ dslrLens });
      const engine = get().engine;
      if (engine) {
        engine.cinematicDroneController.setDslrLens(dslrLens);
      }
    },

    captureDslrPhoto: () => {
      const engine = get().engine;
      if (engine) {
        engine.cinematicDroneController.capturePhoto(get().activeMapName || 'Arscity');
      }
    },

    fps: 60,
    adaptiveGlass: 'normal',
    setFps: (fps) => {
      const state = get();
      const now = typeof performance !== 'undefined' ? performance.now() : Date.now();
      let nextAdaptive = state.adaptiveGlass;

      if (fps < 48) {
        if (!lowFpsStartTime || now < lowFpsStartTime) {
          lowFpsStartTime = now;
        } else if (now - lowFpsStartTime >= 3000 && state.adaptiveGlass !== 'low') {
          nextAdaptive = 'low';
          if (typeof document !== 'undefined') {
            document.documentElement.setAttribute('data-adaptive-glass', 'low');
          }
        }
      } else if (fps >= 54) {
        lowFpsStartTime = null;
        if (state.adaptiveGlass !== 'normal') {
          nextAdaptive = 'normal';
          if (typeof document !== 'undefined') {
            document.documentElement.setAttribute('data-adaptive-glass', 'normal');
          }
        }
      }

      set({ fps, adaptiveGlass: nextAdaptive });
    },

    showFps: false,
    setShowFps: (showFps) => set({ showFps }),
    toggleShowFps: () => set((s) => ({ showFps: !s.showFps })),

    isStudioMode: false,
    setStudioMode: (isStudioMode) => set({ isStudioMode }),
    toggleStudioMode: () => set((s) => ({ isStudioMode: !s.isStudioMode })),

    isCommandPaletteOpen: false,
    setCommandPaletteOpen: (isCommandPaletteOpen) => set({ isCommandPaletteOpen }),
    toggleCommandPalette: () => set((s) => ({ isCommandPaletteOpen: !s.isCommandPaletteOpen })),

    recentBuildingKeys: (() => {
      try {
        const raw = typeof localStorage !== 'undefined' ? localStorage.getItem('arscity_recent_buildings') : null;
        const parsed = raw ? JSON.parse(raw) : [];
        return Array.isArray(parsed) ? parsed.slice(0, 12) : [];
      } catch {
        return [];
      }
    })(),
    recordRecentBuilding: (key) => {
      if (!key) return;
      const prev = get().recentBuildingKeys;
      const next = [key, ...prev.filter((k) => k !== key)].slice(0, 12);
      set({ recentBuildingKeys: next });
      try {
        if (typeof localStorage !== 'undefined') {
          localStorage.setItem('arscity_recent_buildings', JSON.stringify(next));
        }
      } catch { }
    },

    favoriteBuildingKeys: (() => {
      try {
        const raw = typeof localStorage !== 'undefined' ? localStorage.getItem('arscity_favorite_buildings') : null;
        const parsed = raw ? JSON.parse(raw) : [];
        return Array.isArray(parsed) ? parsed : [];
      } catch {
        return [];
      }
    })(),
    toggleFavoriteBuilding: (key) => {
      if (!key) return;
      const prev = get().favoriteBuildingKeys;
      const exists = prev.includes(key);
      const next = exists ? prev.filter((k) => k !== key) : [key, ...prev];
      set({ favoriteBuildingKeys: next });
      try {
        if (typeof localStorage !== 'undefined') {
          localStorage.setItem('arscity_favorite_buildings', JSON.stringify(next));
        }
      } catch { }
    },

    showLODOverlay: false,
    setShowLODOverlay: (showLODOverlay) => {
      set({ showLODOverlay });
      if (showLODOverlay) {
        const counts = get().engine?.getLODZoneCounts?.();
        if (counts) set({ lodZoneCounts: counts });
      }
    },
    toggleShowLODOverlay: () => {
      const next = !get().showLODOverlay;
      set({ showLODOverlay: next });
      if (next) {
        const counts = get().engine?.getLODZoneCounts?.();
        if (counts) set({ lodZoneCounts: counts });
      }
    },
    lodZoneCounts: { zone0: 0, zone1: 0, zone2: 0, totalBuildings: 0, totalLandscape: 0 },
    setLodZoneCounts: (lodZoneCounts) => set({ lodZoneCounts }),

    showLotOverlays: false,
    setShowLotOverlays: (showLotOverlays) => set({ showLotOverlays }),
    toggleShowLotOverlays: () => set((s) => ({ showLotOverlays: !s.showLotOverlays })),

    canUndo: false,
    canRedo: false,
    historyVersion: 0,
    setHistoryState: (canUndo, canRedo) =>
      set((s) => ({ canUndo, canRedo, historyVersion: s.historyVersion + 1 })),

    stats: {
      buildingCount: 0,
      roadLengthKm: 0,
      builtAreaM2: 0,
      greenRatioPercent: 100
    },
    setStats: (newStats) =>
      set((state) => ({ stats: { ...state.stats, ...newStats } })),

    // iOS 27 Liquid Glass Settings
    themeMode: initialThemeMode,
    resolvedTheme: initialResolved,
    setThemeMode: (themeMode) => {
      const resolved = calculateResolvedTheme(themeMode, get().timeOfDay);
      set({ themeMode, resolvedTheme: resolved });
      applyThemeTokensToDOM(
        resolved,
        get().glassStyle,
        get().glassOpacity,
        get().graphicsQuality,
        get().textScale,
        get().reduceMotion,
        get().highContrast
      );
      saveSettings();
    },

    glassStyle: initialGlassStyle,
    setGlassStyle: (glassStyle) => {
      set({ glassStyle });
      applyThemeTokensToDOM(
        get().resolvedTheme,
        glassStyle,
        get().glassOpacity,
        get().graphicsQuality,
        get().textScale,
        get().reduceMotion,
        get().highContrast
      );
      saveSettings();
    },

    glassOpacity: initialGlassOpacity,
    setGlassOpacity: (glassOpacity) => {
      const clamped = Math.max(0.35, Math.min(0.95, glassOpacity));
      set({ glassOpacity: clamped });
      applyThemeTokensToDOM(
        get().resolvedTheme,
        get().glassStyle,
        clamped,
        get().graphicsQuality,
        get().textScale,
        get().reduceMotion,
        get().highContrast
      );
      saveSettings();
    },

    textScale: initialTextScale,
    setTextScale: (textScale) => {
      const clamped = Math.max(0.9, Math.min(1.3, textScale));
      set({ textScale: clamped });
      applyThemeTokensToDOM(
        get().resolvedTheme,
        get().glassStyle,
        get().glassOpacity,
        get().graphicsQuality,
        clamped,
        get().reduceMotion,
        get().highContrast
      );
      saveSettings();
    },

    reduceMotion: initialReduceMotion,
    setReduceMotion: (reduceMotion) => {
      set({ reduceMotion });
      const eng = get().engine;
      if (eng?.cameraController) {
        eng.cameraController.titleAttractReducedMotion = reduceMotion;
      }
      applyThemeTokensToDOM(
        get().resolvedTheme,
        get().glassStyle,
        get().glassOpacity,
        get().graphicsQuality,
        get().textScale,
        reduceMotion,
        get().highContrast
      );
      saveSettings();
    },

    cameraBobbing: initialCameraBobbing,
    setCameraBobbing: (cameraBobbing) => {
      set({ cameraBobbing });
      saveSettings();
    },

    highContrast: initialHighContrast,
    setHighContrast: (highContrast) => {
      set({ highContrast });
      applyThemeTokensToDOM(
        get().resolvedTheme,
        get().glassStyle,
        get().glassOpacity,
        get().graphicsQuality,
        get().textScale,
        get().reduceMotion,
        highContrast
      );
      saveSettings();
    },

    inspectorVisible: false,
    setInspectorVisible: (inspectorVisible) => set({ inspectorVisible }),

    isSideDockExpanded: false,
    setIsSideDockExpanded: (isSideDockExpanded) => set({ isSideDockExpanded }),

    // Centralized Modal Management (Single Modal Rule)
    activeModal: null,
    openModal: (id) => {
      set({
        activeModal: id,
        showGlossary: id === 'glossary',
        showStyles: id === 'styles',
        showSaveLoad: id === 'saveLoad',
        showSettings: id === 'settings',
        showCustomBuildingStudio: id === 'customBuildingStudio',
        isCustomBuildingModalOpen: id === 'customBuildingStudio',
        showRealWorldExport: id === 'realWorldExport',
        showStudioHub: id === 'studioHub',
        showHelp: id === 'help',
      });
    },
    closeModal: () => {
      set({
        activeModal: null,
        showGlossary: false,
        showStyles: false,
        showSaveLoad: false,
        showSettings: false,
        showCustomBuildingStudio: false,
        isCustomBuildingModalOpen: false,
        showRealWorldExport: false,
        showStudioHub: false,
        showHelp: false,
      });
    },

    showStudioHub: false,
    setShowStudioHub: (val) => {
      if (val) get().openModal('studioHub');
      else if (get().activeModal === 'studioHub') get().closeModal();
      else set({ showStudioHub: false });
    },

    presentationMaquetteMode: 'normal',
    setPresentationMaquetteMode: (mode) => {
      set({ presentationMaquetteMode: mode });
      get().engine?.setPresentationMaquetteMode?.(mode);
    },

    showHelp: false,
    setShowHelp: (val) => {
      if (val) get().openModal('help');
      else if (get().activeModal === 'help') get().closeModal();
      else set({ showHelp: false });
    },

    showGlossary: false,
    setShowGlossary: (val) => {
      if (val) get().openModal('glossary');
      else if (get().activeModal === 'glossary') get().closeModal();
      else set({ showGlossary: false });
    },

    showStyles: false,
    setShowStyles: (val) => {
      if (val) get().openModal('styles');
      else if (get().activeModal === 'styles') get().closeModal();
      else set({ showStyles: false });
    },

    showSaveLoad: false,
    setShowSaveLoad: (val) => {
      if (val) get().openModal('saveLoad');
      else if (get().activeModal === 'saveLoad') get().closeModal();
      else set({ showSaveLoad: false });
    },

    showSettings: false,
    setShowSettings: (val) => {
      if (val) get().openModal('settings');
      else if (get().activeModal === 'settings') get().closeModal();
      else set({ showSettings: false });
    },

    isCustomBuildingModalOpen: false,
    setCustomBuildingModalOpen: (val) => {
      if (val) get().openModal('customBuildingStudio');
      else if (get().activeModal === 'customBuildingStudio') get().closeModal();
      else set({ isCustomBuildingModalOpen: false, showCustomBuildingStudio: false });
    },

    showCustomBuildingStudio: false,
    setShowCustomBuildingStudio: (val) => {
      get().setCustomBuildingModalOpen(val);
    },

    activeTerrainMode: 'river',
    setActiveTerrainMode: (mode) => {
      set({ activeTerrainMode: mode });
      const engine = get().engine;
      if (engine) {
        if (engine.terraformTool) engine.terraformTool.setMode(mode);
        if ((engine as any).terrainTool) (engine as any).terrainTool.setMode(mode);
      }
    },

    autoBiomeFlora: true,
    setAutoBiomeFlora: (autoBiomeFlora) => {
      set({ autoBiomeFlora });
      const engine = get().engine;
      if (engine?.terraformTool) {
        engine.terraformTool.setAutoBiomeFlora(autoBiomeFlora);
      }
    },

    activeGeographicPreset: 'mainland',
    applyGeographicPreset: (preset) => {
      set({ activeGeographicPreset: preset });
      const engine = get().engine;
      if (engine && typeof engine.applyGeographicPresetInGame === 'function') {
        engine.applyGeographicPresetInGame(preset, true);
      }
    },

    activeAtmospherePreset: 'tropical_sunny',
    setAtmospherePreset: (preset) => {
      set({ activeAtmospherePreset: preset });
      const engine = get().engine;
      if (engine && typeof engine.applyAtmospherePreset === 'function') {
        engine.applyAtmospherePreset(preset);
        set({
          timeOfDay: engine.lightingSystem.currentHour,
          weather: engine.weatherSystem.currentWeather,
        });
      }
    },

    mapSize: 400,
    setMapSize: (mapSize) => {
      set({ mapSize });
    },
    expandMapBounds: (newSize) => {
      const safeSize = Math.min(2000, Math.max(400, Math.round(newSize)));
      set({ mapSize: safeSize });
      const engine = get().engine;
      if (engine && typeof engine.expandMapBounds === 'function') {
        const res = engine.expandMapBounds(safeSize);
        set({ mapSize: res.newSize });
      }
    },
    gameMode: 'simulation',
    setGameMode: (gameMode) => {
      set({ gameMode });
      const engine = get().engine;
      if (engine && typeof engine.setGameMode === 'function') {
        engine.setGameMode(gameMode);
      }
    },
    activeDataLens: 'none',
    setActiveDataLens: (activeDataLens) => {
      set({ activeDataLens });
      const engine = get().engine;
      if (engine && typeof engine.setDataLens === 'function') {
        engine.setDataLens(activeDataLens);
      }
    },
    brtTransitEnabled: true,
    setBrtTransitEnabled: (brtTransitEnabled) => {
      set({ brtTransitEnabled });
      const engine = get().engine;
      if (engine && typeof engine.setBrtTransitEnabled === 'function') {
        engine.setBrtTransitEnabled(brtTransitEnabled);
      }
    },
    isPlacingBrtHalte: false,
    setIsPlacingBrtHalte: (isPlacingBrtHalte) => {
      set({
        isPlacingBrtHalte,
        ...(isPlacingBrtHalte ? { isRoundaboutMode: false, isRailMode: false } : {}),
      });
      const engine = get().engine;
      if (engine && typeof engine.setPlaceBrtHalteMode === 'function') {
        engine.setPlaceBrtHalteMode(isPlacingBrtHalte);
      }
    },
    roadElevationOffset: 0,
    setRoadElevationOffset: (roadElevationOffset) => {
      const normalized = normalizeRoadElevationLevel(roadElevationOffset);
      set({ roadElevationOffset: normalized });
      get().engine?.roadTool?.setElevationOffset?.(normalized);
    },
    isRoundaboutMode: false,
    setIsRoundaboutMode: (isRoundaboutMode) => {
      set({
        isRoundaboutMode,
        ...(isRoundaboutMode ? { isPlacingBrtHalte: false, isRailMode: false } : {}),
      });
      const engine = get().engine;
      if (engine && typeof (engine as any).setRoundaboutMode === 'function') {
        (engine as any).setRoundaboutMode(isRoundaboutMode);
      }
    },
    isRailMode: false,
    setIsRailMode: (isRailMode) => {
      set({
        isRailMode,
        ...(isRailMode ? { isPlacingBrtHalte: false, isRoundaboutMode: false } : {}),
      });
      get().engine?.setRailMode?.(isRailMode);
    },
    railElevationMode: 'krl_surface',
    setRailElevationMode: (railElevationMode) => {
      set({ railElevationMode });
      get().engine?.setRailElevationMode?.(railElevationMode);
    },
    railSubMode: 'track',
    setRailSubMode: (railSubMode) => {
      set({ railSubMode });
      get().engine?.setRailSubMode?.(railSubMode);
    },
    railTrainCount: 0,
    setRailTrainCount: (railTrainCount) => set({ railTrainCount }),
    followingTrainId: null,
    setFollowingTrainId: (followingTrainId) => {
      set({ followingTrainId });
      if (followingTrainId) {
        get().engine?.followTrainInOrbit?.(followingTrainId);
      } else {
        get().engine?.stopFollowingTrain?.();
      }
    },
    selectedCitizenTrip: null,
    isFollowingCitizen: false,
    setSelectedCitizenTrip: (selectedCitizenTrip, following = false) => {
      set({ selectedCitizenTrip, isFollowingCitizen: Boolean(selectedCitizenTrip && following) });
    },
    citizenFollowTrip: null,
    citizenFollowPerspective: 'third_person',
    setCitizenFollowState: (citizenFollowTrip, perspective) => {
      set((s) => ({
        citizenFollowTrip,
        citizenFollowPerspective: perspective ?? s.citizenFollowPerspective,
      }));
    },
    facadeRenovationBuildingId: null,
    setFacadeRenovationBuildingId: (facadeRenovationBuildingId) => {
      set({ facadeRenovationBuildingId });
      const fp = get().engine?.firstPersonController;
      if (fp && facadeRenovationBuildingId) {
        fp.releasePointerLock();
      }
    },
    constructionSpeed: 1,
    setConstructionSpeed: (constructionSpeed) => {
      const safe: 1 | 5 = constructionSpeed === 5 ? 5 : 1;
      constructionAnimator.setSpeedMultiplier(safe);
      set({ constructionSpeed: safe });
    },
    completeAllConstructions: () => {
      constructionAnimator.completeAllActiveConstructions();
    },
    carFreeDayActive: false,
    pasarMalamActive: false,
    toggleCarFreeDay: () => {
      const engine = get().engine;
      if (engine && typeof engine.toggleCarFreeDay === 'function') {
        const next = engine.toggleCarFreeDay();
        set({ carFreeDayActive: next });
      } else {
        set({ carFreeDayActive: !get().carFreeDayActive });
      }
    },
    togglePasarMalam: () => {
      const engine = get().engine;
      if (engine && typeof engine.togglePasarMalam === 'function') {
        const next = engine.togglePasarMalam();
        set({ pasarMalamActive: next });
      } else {
        set({ pasarMalamActive: !get().pasarMalamActive });
      }
    },
    isSubsurfaceXRay: false,
    setSubsurfaceXRay: (enabled) => {
      set({ isSubsurfaceXRay: enabled });
      get().engine?.setSubsurfaceXRay?.(enabled);
    },
    drainageCapacityTier: 1,
    upgradeDrainageCapacity: () => {
      const engine = get().engine;
      if (engine && typeof engine.upgradeDrainageCapacity === 'function') {
        const next = engine.upgradeDrainageCapacity();
        set({ drainageCapacityTier: next });
      } else {
        const cur = get().drainageCapacityTier;
        set({ drainageCapacityTier: (Math.min(3, cur + 1) as 1 | 2 | 3) });
      }
    },
    rooftopSolarEnabled: false,
    toggleRooftopSolar: () => {
      const engine = get().engine;
      if (engine && typeof engine.toggleRooftopSolar === 'function') {
        const next = engine.toggleRooftopSolar();
        set({ rooftopSolarEnabled: next });
      } else {
        set({ rooftopSolarEnabled: !get().rooftopSolarEnabled });
      }
    },
    showPerformanceProfiler: false,
    setShowPerformanceProfiler: (showPerformanceProfiler) => {
      set({ showPerformanceProfiler });
    },
    toggleShowPerformanceProfiler: () => {
      set((s) => ({ showPerformanceProfiler: !s.showPerformanceProfiler }));
    },

    showRealWorldExport: false,
    setShowRealWorldExport: (val) => {
      if (val) get().openModal('realWorldExport');
      else if (get().activeModal === 'realWorldExport') get().closeModal();
      else set({ showRealWorldExport: false });
    },

    graphicsQuality: initialGraphicsQuality,
    setGraphicsQuality: (graphicsQuality) => {
      set({ graphicsQuality });
      get().engine?.setGraphicsQuality(graphicsQuality);
      saveSettings();
      applyThemeTokensToDOM(
        get().resolvedTheme,
        get().glassStyle,
        get().glassOpacity,
        graphicsQuality,
        get().textScale,
        get().reduceMotion,
        get().highContrast
      );
    },

    fpsCap: initialFpsCap,
    setFpsCap: (rawCap) => {
      const fpsCap = normalizeFpsCapOption(rawCap);
      set({ fpsCap });
      get().engine?.setFpsCap?.(fpsCap);
      const desktop = getDesktopBridge();
      if (desktop) {
        desktop
          .setFpsCap(fpsCap)
          .then((res) => {
            if (res && res.restartRequiredForUnlimited) {
              import('./useSnackbarStore')
                .then(({ showSnackbar }) => {
                  showSnackbar({
                    variant: 'info',
                    title: 'FPS Unlimited Diaktifkan',
                    detail: 'Mulai ulang Arscity.exe untuk membuka batas VSync driver GPU penuh.',
                  });
                })
                .catch(() => {});
            }
          })
          .catch(() => {});
      }
      saveSettings();
    },

    isBorderlessFullscreen: false,
    setBorderlessFullscreen: async (enabled) => {
      const desktop = getDesktopBridge();
      if (desktop) {
        try {
          const actual = await desktop.setFullscreen(enabled);
          set({ isBorderlessFullscreen: Boolean(actual) });
          return;
        } catch {}
      }
      if (typeof document !== 'undefined') {
        try {
          if (enabled && !document.fullscreenElement && document.documentElement.requestFullscreen) {
            await document.documentElement.requestFullscreen();
            set({ isBorderlessFullscreen: true });
          } else if (!enabled && document.fullscreenElement && document.exitFullscreen) {
            await document.exitFullscreen();
            set({ isBorderlessFullscreen: false });
          } else {
            set({ isBorderlessFullscreen: Boolean(document.fullscreenElement) });
          }
        } catch {
          set({ isBorderlessFullscreen: Boolean(document.fullscreenElement) });
        }
      }
    },
    toggleBorderlessFullscreen: async () => {
      const desktop = getDesktopBridge();
      if (desktop) {
        try {
          const actual = await desktop.toggleFullscreen();
          set({ isBorderlessFullscreen: Boolean(actual) });
          return;
        } catch {}
      }
      const current =
        typeof document !== 'undefined'
          ? Boolean(document.fullscreenElement)
          : get().isBorderlessFullscreen;
      await get().setBorderlessFullscreen(!current);
    },

    urbanLifeEnabled: initialUrbanLifeEnabled,
    setUrbanLifeEnabled: (urbanLifeEnabled) => {
      set({ urbanLifeEnabled });
      get().engine?.setUrbanLifeConfig?.(urbanLifeEnabled, get().urbanLifeDensity, {
        noVehicles: get().noVehicles,
        noNpcs: get().noNpcs
      });
      saveSettings();
    },

    noVehicles: initialNoVehicles,
    setNoVehicles: (noVehicles) => {
      set({ noVehicles });
      get().engine?.setUrbanLifeConfig?.(get().urbanLifeEnabled, get().urbanLifeDensity, {
        noVehicles,
        noNpcs: get().noNpcs
      });
      saveSettings();
    },

    noNpcs: initialNoNpcs,
    setNoNpcs: (noNpcs) => {
      set({ noNpcs });
      get().engine?.setUrbanLifeConfig?.(get().urbanLifeEnabled, get().urbanLifeDensity, {
        noVehicles: get().noVehicles,
        noNpcs
      });
      saveSettings();
    },

    instantConstruction: initialInstantConstruction,
    setInstantConstruction: (instantConstruction) => {
      set({ instantConstruction });
      constructionAnimator.setInstantConstruction(instantConstruction);
      saveSettings();
    },

    urbanLifeDensity: initialUrbanLifeDensity,
    setUrbanLifeDensity: (urbanLifeDensity) => {
      set({ urbanLifeDensity });
      get().engine?.setUrbanLifeConfig?.(get().urbanLifeEnabled, urbanLifeDensity, {
        noVehicles: get().noVehicles,
        noNpcs: get().noNpcs
      });
      saveSettings();
    },

    soundEnabled: true,
    toggleSound: () => {
      const next = !get().soundEnabled;
      proceduralAudio.setMuted(!next);
      set({ soundEnabled: next });
    },

    mousepadSensitivity: initialMousepadSensitivity,
    setMousepadSensitivity: (mousepadSensitivity) => {
      set({ mousepadSensitivity });
      if (get().engine) {
        get().engine!.cameraController.mousepadSensitivity = mousepadSensitivity;
      }
      saveSettings();
    },

    // Authentication & Screen Navigation
    isLoggedIn: savedAuth.isLoggedIn,
    userEmail: savedAuth.userEmail,
    currentScreen: savedAuth.isLoggedIn ? 'hub' : 'auth',
    setCurrentScreen: (currentScreen: AppScreen) => set({ currentScreen }),
    login: (email: string) => {
      try {
        localStorage.removeItem(STORAGE_KEY_AUTH);
        sessionStorage.setItem(STORAGE_KEY_AUTH, JSON.stringify({ isLoggedIn: true, userEmail: email }));
      } catch {}
      set({ isLoggedIn: true, userEmail: email, currentScreen: 'hub', isMapHubOpen: true });
      get().refreshSavedMaps();
    },
    loginAsGuest: () => {
      const guestEmail = 'Tamu Demo Arscity';
      try {
        localStorage.removeItem(STORAGE_KEY_AUTH);
        sessionStorage.setItem(STORAGE_KEY_AUTH, JSON.stringify({ isLoggedIn: true, userEmail: guestEmail }));
      } catch {}
      set({ isLoggedIn: true, userEmail: guestEmail, currentScreen: 'hub', isMapHubOpen: true });
      get().refreshSavedMaps();
    },
    logout: () => {
      try {
        localStorage.removeItem(STORAGE_KEY_AUTH);
        sessionStorage.removeItem(STORAGE_KEY_AUTH);
      } catch {}
      set({ isLoggedIn: false, userEmail: null, currentScreen: 'auth', isMapHubOpen: false });
    },

    // World Hub & Map Loading Pipeline
    isMapHubOpen: true,
    isNewMapCustomizerOpen: false,
    openNewMapCustomizer: () => set({ isNewMapCustomizerOpen: true }),
    closeNewMapCustomizer: () => set({ isNewMapCustomizerOpen: false }),
    isLoadingMap: false,
    loadingMapMessage: 'Menyiapkan geometri jalan & bangunan...',
    activeMapId: 'empty_map',
    activeCityId: 'empty_map',
    hasUnsavedChanges: false,
    activeMapName: 'Map Kosong Baru',
    savedMapsList: [],
    openMapHub: () => {
      set({ currentScreen: 'hub', isMapHubOpen: true });
      get().refreshSavedMaps();
    },
    closeMapHub: () => {
      set({ currentScreen: 'game', isMapHubOpen: false });
    },
    startGame: () => {
      set({ currentScreen: 'game', isMapHubOpen: false });
    },
    setLoadingMap: (isLoadingMap: boolean, loadingMapMessage: string = 'Menyiapkan geometri jalan & bangunan...') => {
      set({ isLoadingMap, loadingMapMessage });
    },
    setActiveMap: (activeMapId: string, activeMapName: string) => {
      set({ activeMapId, activeCityId: activeMapId, activeMapName });
    },
    setActiveCityId: (activeCityId: string | null) => {
      set({ activeCityId });
    },
    setHasUnsavedChanges: (hasUnsavedChanges: boolean) => {
      set({ hasUnsavedChanges });
    },
    setSavedMapsList: (savedMapsList: SavedMapMeta[]) => {
      set({ savedMapsList });
    },
    refreshSavedMaps: async () => {
      try {
        const { IndexedDBStorage } = await import('../../io/IndexedDBStorage');
        const list = await IndexedDBStorage.listSavedMaps();
        set({ savedMapsList: list });
      } catch (err) {
        console.warn('[useUIStore] Failed to refresh saved maps list:', err);
      }
    },
    loadMap: async (mapType: 'empty' | 'malioboro' | 'simpang_layang' | 'saved', mapId?: string, mapName?: string): Promise<boolean> => {
      const store = get();
      const resolvedName =
        mapName ||
        (mapType === 'malioboro'
          ? 'Koridor Malioboro Yogyakarta'
          : mapType === 'simpang_layang'
          ? 'Koridor Simpang Layang Nusantara'
          : mapType === 'empty'
          ? 'Lahan Kosong Standar'
          : 'Peta Tersimpan');
      const initialLabel =
        mapType === 'malioboro'
          ? 'Menyiapkan Koridor Malioboro & Arsitektur Joglo'
          : mapType === 'simpang_layang'
          ? 'Menyiapkan Koridor Simpang Layang Nusantara'
          : mapType === 'empty'
          ? 'Menyiapkan Lahan & Grid Arsitektur 3D'
          : 'Memuat Proyek Kota Tersimpan';
      store.setLoadingMap(true, initialLabel);
      store.setWorldPreloadState({
        active: true,
        progress: 6,
        stage: 1,
        label: 'Menyiapkan Dunia 3D',
        detail: initialLabel,
        cityName: resolvedName,
      });
      try {
        let success = false;
        if (store.engine) {
          success = await store.engine.loadMap(mapType, mapId);
        }
        const resolvedId =
          mapId ||
          (mapType === 'malioboro'
            ? 'malioboro_preset'
            : mapType === 'simpang_layang'
            ? 'simpang_layang_preset'
            : mapType === 'empty'
            ? 'empty_map'
            : 'saved_map');

        set({
          activeMapId: resolvedId,
          activeCityId: resolvedId,
          activeMapName: resolvedName,
          hasUnsavedChanges: false,
          currentScreen: 'game',
          isMapHubOpen: false,
        });

        if (store.engine) {
          store.engine.activeCityId = resolvedId;
          store.engine.hasUnsavedChanges = false;
        }

        // Smooth fade-out after 100% GPU warmup completion
        await new Promise((r) => setTimeout(r, 180));
        set({ isLoadingMap: false, isPreloadingWorld: false });
        return success;
      } catch (err) {
        console.error('[useUIStore] loadMap failed:', err);
        set({ isLoadingMap: false, isPreloadingWorld: false });
        return false;
      }
    }
  };
});

if (typeof window !== 'undefined' && window.matchMedia) {
  const mq = window.matchMedia('(prefers-color-scheme: dark)');
  const handleMediaChange = () => {
    const state = useUIStore.getState();
    if (state.themeMode === 'auto') {
      const resolved = mq.matches ? 'dark' : 'light';
      if (resolved !== state.resolvedTheme) {
        state.setThemeMode('auto');
      }
    }
  };
  if (mq.addEventListener) {
    mq.addEventListener('change', handleMediaChange);
  } else if ((mq as any).addListener) {
    (mq as any).addListener(handleMediaChange);
  }
}

