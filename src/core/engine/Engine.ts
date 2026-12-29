import * as THREE from 'three';
import { CameraController } from './CameraController';
import {
  LightingSystem,
  GeographicAtmospherePreset,
  type CloudDensityMode,
  computeTrueSolarDirection,
} from './LightingSystem';
import { PlanarReflectionPass } from './PlanarReflectionPass';
import { type FpsCapOption, normalizeFpsCapOption } from '../desktop/DesktopBridge';
import { Terrain, GeographicPresetMode } from '../../world/Terrain';
import { GridSystem } from '../../world/GridSystem';
import { WeatherSystem, WeatherType, type RainBuildingOccluder } from '../../world/WeatherSystem';
import { RaycastManager } from './RaycastManager';
import { RoadManager } from '../../roads/RoadManager';
import { RoadMaterialHelper } from '../../roads/RoadMaterialHelper';
import { RoadTool } from '../../tools/RoadTool';
import { BuildingManager } from '../../buildings/BuildingManager';
import { BuildingTool } from '../../tools/BuildingTool';
import { FootprintTool } from '../../tools/FootprintTool';
import { LotManager } from '../../zones/LotManager';
import { ZoneTool } from '../../tools/ZoneTool';
import { SolarAnalyzer } from '../../analysis/SolarAnalyzer';
import { VentilationAnalyzer } from '../../analysis/VentilationAnalyzer';
import { SectionCutManager } from '../../analysis/SectionCutManager';
import { FloorPlanAnnotationOverlay } from '../../analysis/FloorPlanAnnotationOverlay';
import { RunoffOverlay } from '../../analysis/RunoffOverlay';
import { CityScoreOverlay } from '../../analysis/CityScoreOverlay';
import { UnderlayPlanManager } from '../../world/UnderlayPlanManager';
import { MeasurementTool } from '../../analysis/MeasurementTool';
import { ThermalComfortEngine } from '../../world/ThermalComfortEngine';
import { CommandManager, ICommand } from '../commands/CommandManager';
import {
  RemoveBuildingCommand,
  RemoveRoadCommand,
  RemoveLotCommand,
  SwapInteriorVariantCommand,
  DuplicateDistrictCommand,
  ToggleRoundaboutCommand,
  evaluateLotsOrDefer,
} from '../commands/CityCommands';
import { BuildingInstance } from '../../buildings/PrefabTypes';
import { LandscapeManager, LandscapeType } from '../../world/LandscapeManager';
import { LandscapeTool } from '../../tools/LandscapeTool';
import { MaterialLibrary } from '../../materials/MaterialLibrary';
import { updateWindTime } from '../../materials/WindShader';
import { GraphicsQuality, GRAPHICS_PRESETS } from './GraphicsPresets';
import { GpuDiagnostics, detectGpuDiagnostics } from './GpuDiagnostics';
import { PostProcessingManager } from './PostProcessingManager';
import { CitySerializer, CitySaveData } from '../../io/CitySerializer';
import { createMalioboroMapData } from '../../world/MalioboroPreset';
import { createSimpangLayangMapData } from '../../world/SimpangLayangPreset';
import { createModernGridMapData } from '../../world/ModernGridPreset';
import { IndexedDBStorage } from '../../io/IndexedDBStorage';
import {
  CustomMapConfig,
  computeRiverCurves,
  createCustomMapCityData,
  generateDeterministicTreeCandidates,
  getMapSizePreset,
  normalizeTopographyMode,
  resolveRiverMode,
  resolveTreeDensityPercent,
  type GameMode,
} from '../../world/MapCustomGenerator';

export type { CustomMapConfig, GameMode };
import { ZONE_RULES } from '../../zones/ZoneTypes';
import { runoffSimulator } from '../../simulation/RunoffSimulator';
import { AmbientTrafficSystem, UrbanLifeDensity } from '../../simulation/AmbientTrafficSystem';
import { AmbientCyclistSystem } from '../../simulation/AmbientCyclistSystem';
import { isScooterArchetype } from '../../simulation/ProceduralVehicleBuilder';
import { AmbientPedestrianSystem } from '../../simulation/AmbientPedestrianSystem';
import { IndoorNpcSystem } from '../../simulation/IndoorNpcSystem';
import { FloodSimulationSystem } from '../../simulation/FloodSimulationSystem';
import { SplashParticlePool } from '../../simulation/SplashParticlePool';
import { VenturiWindCorridorSystem } from '../../simulation/VenturiWindCorridorSystem';
import { ChronoUrbanismSystem } from '../../simulation/ChronoUrbanismSystem';
import { VolumetricSunbeamSystem } from '../../buildings/VolumetricSunbeamSystem';
import { TransitWalkabilitySystem, type TransitStopInfo } from '../../simulation/TransitWalkabilitySystem';
import { BrtTransitManager } from '../../simulation/BrtTransitManager';
import { RailTransitSystem, type RailElevationMode } from '../../simulation/RailTransitSystem';
import { RailTool, type RailToolSubMode } from '../../tools/RailTool';
import { CitizenTripManager } from '../../simulation/CitizenTripManager';
import { TrafficSignalSystem } from '../../simulation/TrafficSignalSystem';
import { CityEventManager, type CityEventToggleMode } from '../../simulation/CityEventManager';
import { StudioChallengeManager } from '../../simulation/StudioChallengeManager';
import { CityPulseAdvisor, type CityPulseAlert } from '../../simulation/CityPulseAdvisor';
import { DataOverlayManager, type DataLensType } from '../../analysis/DataOverlayManager';
import { simulationWorkerBridge } from '../../simulation/SimulationWorkerBridge';
import {
  SubsurfaceUtilityManager,
  type DrainageCapacityTier,
  type UtilityTelemetrySnapshot,
} from '../../world/SubsurfaceUtilityManager';
import { MarineAndSkyEcosystem } from '../../world/MarineAndSkyEcosystem';
import { MaquetteModeController, PresentationMaquetteMode } from './MaquetteModeController';
import { WasmCoreBridge, WasmCoreInstance } from '../../wasm/WasmCoreBridge';
import { cityScoreAnalyzer } from '../../analysis/CityScoreAnalyzer';
import { BuildingGizmoManager } from './BuildingGizmoManager';
import { SpatialHighlighter } from './SpatialHighlighter';
import { SunPathVisualizer } from './SunPathVisualizer';
import { springAnimator, SpringAnimator } from './SpringAnimator';
import { constructionAnimator, ConstructionAnimator } from '../ConstructionAnimator';
import { FirstPersonController, FirstPersonState } from './FirstPersonController';
import { CinematicDroneController, DroneTourState } from './CinematicDroneController';
import { spatialAudio } from '../../audio/SpatialAudioSystem';
import { proceduralAudio } from '../../audio/ProceduralAudio';
import { blenderAssetManager, type BlenderAssetStatusSummary } from '../../assets/BlenderAssetManager';
import { RoadPropPlacer } from '../../roads/RoadPropPlacer';
import { acousticAnalyzer } from '../../analysis/AcousticAnalyzer';
import { InteriorInteractiveSystem } from '../../buildings/InteriorInteractiveSystem';
import { RiverManager } from '../../world/RiverManager';
import { RiverTool } from '../../tools/RiverTool';
import { TerraformTool } from '../../tools/TerraformTool';
import { DemolishTool } from '../../tools/DemolishTool';
import { useUIStore } from '../../ui/state/useUIStore';
import { showSnackbar } from '../../ui/state/useSnackbarStore';
import { analyzeStreetCorridor } from '../../aesthetics';
import { ROAD_PROFILES } from '../../roads/RoadTypes';

export type MaquetteDataLensType = 'none' | 'kdb_gsb' | 'solar_vent' | 'runoff' | 'walkability' | 'acoustic' | 'street_aesthetic';

export interface PerformanceStats {
  fps: number;
  drawCalls: number;
  triangles: number;
  geometries: number;
  textures: number;
  programs: number;
  last2DSwitchMs?: number;
}

export interface WorldPreloadProgress {
  stage: number;
  totalStages: number;
  progress: number;
  label: string;
  detail: string;
}

export interface WorldPreloadSummary {
  totalMs: number;
  stages: number;
  batchedChunks: number;
  batchedMeshes: number;
  texturesUploaded: number;
  shadersPrewarmed: boolean;
  warmupFrames: number;
}

export class Engine {
  public postProcessingManager: PostProcessingManager;
  public planarReflectionPass: PlanarReflectionPass;
  public currentQuality: GraphicsQuality = 'ultra';
  public fpsCap: FpsCapOption = 0;
  private lastRenderedFrameMs: number = 0;
  private readonly _planarHiddenScratch: THREE.Object3D[] = [];
  private gpuDiagnostics: GpuDiagnostics | null = null;
  public container: HTMLElement;
  public renderer: THREE.WebGLRenderer;
  public scene: THREE.Scene;
  public cameraController: CameraController;
  public lightingSystem: LightingSystem;
  public terrain: Terrain;
  public gridSystem: GridSystem;
  public weatherSystem: WeatherSystem;
  public raycastManager: RaycastManager;
  public roadManager: RoadManager;
  public roadTool: RoadTool;
  public buildingManager: BuildingManager;
  public buildingTool: BuildingTool;
  public footprintTool: FootprintTool;
  public lotManager: LotManager;
  public zoneTool: ZoneTool;
  public landscapeManager: LandscapeManager;
  public landscapeTool: LandscapeTool;
  public riverManager: RiverManager;
  public riverTool: RiverTool;
  public terraformTool: TerraformTool;
  public get terrainTool(): TerraformTool {
    return this.terraformTool;
  }
  public demolishTool: DemolishTool;
  public solarAnalyzer: SolarAnalyzer;
  public ventilationAnalyzer: VentilationAnalyzer;
  public sectionCutManager: SectionCutManager;
  public readonly slicePlane: THREE.Plane;
  public floorPlanAnnotationOverlay: FloorPlanAnnotationOverlay;
  public runoffOverlay: RunoffOverlay;
  public cityScoreOverlay: CityScoreOverlay;
  public underlayPlanManager: UnderlayPlanManager;
  public measurementTool: MeasurementTool;
  public commandManager: CommandManager;
  public thermalComfortEngine: ThermalComfortEngine;
  public ambientTrafficSystem: AmbientTrafficSystem;
  public ambientCyclistSystem: AmbientCyclistSystem;
  public ambientPedestrianSystem: AmbientPedestrianSystem;
  public indoorNpcSystem: IndoorNpcSystem;
  public subsurfaceUtilityManager: SubsurfaceUtilityManager;
  public marineAndSkyEcosystem: MarineAndSkyEcosystem;
  public floodSimulationSystem: FloodSimulationSystem;
  public splashParticlePool: SplashParticlePool;
  public venturiWindCorridorSystem: VenturiWindCorridorSystem;
  public volumetricSunbeamSystem: VolumetricSunbeamSystem;
  public chronoUrbanismSystem: ChronoUrbanismSystem;
  private floodReflectionClockS: number = 0;
  private fpAcousticCacheAccumS: number = 0;
  private fpAcousticCacheHostId: string | null = '__init__';
  private fpAcousticCacheDoorBucket: number = -1;
  private fpAcousticCacheTreeDba: number = 0;
  private fpAcousticCacheIndoorDba: number = 42;
  private fpAcousticCacheOutdoorDba: number = 56;
  private readonly _floodLampAnchorsScratch: THREE.Vector3[] = Array.from({ length: 8 }, () => new THREE.Vector3());
  private readonly _floodSkyTopScratch: THREE.Color = new THREE.Color();
  private readonly _floodSkyHorScratch: THREE.Color = new THREE.Color();
  public transitWalkabilitySystem: TransitWalkabilitySystem;
  public brtTransitManager: BrtTransitManager;
  public railTransitSystem: RailTransitSystem;
  public railTool: RailTool;
  public citizenTripManager: CitizenTripManager;
  public trafficSignalSystem: TrafficSignalSystem;
  public cityEventManager: CityEventManager;
  public isPlacingBrtHalte: boolean = false;
  public isRoundaboutMode: boolean = false;
  public isRailMode: boolean = false;
  public followingTrainId: string | null = null;
  public maquetteModeController: MaquetteModeController;
  public studioChallengeManager: StudioChallengeManager;
  public readonly cityPulseAdvisor: CityPulseAdvisor = new CityPulseAdvisor();
  public dataOverlayManager: DataOverlayManager;
  public onCityPulseChanged?: (alert: CityPulseAlert | null) => void;
  private lastCityPulseId: string | null = null;
  private lastParkingOccupancyBucket: number = -1;
  private dataOverlayRefreshAccumS: number = 0;
  private facadeUplightRefreshAccumS: number = 0;
  private readonly _parkingGateVehicleScratch: Array<{ x: number; z: number }> = [];
  private shadeSyncAccumS: number = 0;
  public readonly simulationWorkerBridge = simulationWorkerBridge;
  public wasmCore: WasmCoreInstance | null = null;
  private unsubscribeDesktopModsHotReload: (() => void) | null = null;
  private blenderReloadInFlight: Promise<BlenderAssetStatusSummary> | null = null;
  private blenderReloadQueued: boolean = false;
  private isDisposed: boolean = false;

  // Interactive 3D Handles, Highlights & Celestial Visualizer
  public buildingGizmoManager: BuildingGizmoManager;
  public spatialHighlighter: SpatialHighlighter;
  public sunPathVisualizer: SunPathVisualizer;
  public springAnimator: SpringAnimator = springAnimator;
  public constructionAnimator: ConstructionAnimator = constructionAnimator;

  // Human-Scale Walkthrough & Cinematic Drone Tour
  public firstPersonController: FirstPersonController;
  public cinematicDroneController: CinematicDroneController;
  public currentCameraMode: 'orbit' | 'first_person' | 'cinematic_drone' | '2d' = 'orbit';
  private gridVisibleBeforeImmersive: boolean = true;
  public onCameraModeChanged?: (mode: 'orbit' | 'first_person' | 'cinematic_drone' | '2d') => void;

  public activeToolName: string = 'select';
  public isLowPowerMode: boolean = false;
  public isSubsurfaceLensActive: boolean = false;
  public isUIInteractionActive: boolean = false;
  public activeCityId: string | null = null;
  public hasUnsavedChanges: boolean = false;
  public titleBackdropLoaded: boolean = false;
  public titleBackdropCityId: string | null = null;
  public titleBackdropMapType: 'saved' | 'simpang_layang' | 'malioboro' | 'empty' | null = null;
  public has2DShadersPrewarmed: boolean = false;
  public gameMode: GameMode = 'simulation';
  public last2DSwitchMs: number = 0;
  public lastPreloadSummary: WorldPreloadSummary | null = null;

  public setGameMode(mode: GameMode): void {
    this.gameMode = mode;
    this.cityPulseAdvisor.setGameMode(mode);
    if (mode === 'sandbox') {
      this.lastCityPulseId = null;
      this.onCityPulseChanged?.(null);
    }
    try {
      const st = useUIStore.getState();
      if (st.gameMode !== mode) {
        useUIStore.setState({ gameMode: mode });
      }
    } catch {}
  }

  public setDataLens(lens: DataLensType): void {
    this.dataOverlayManager?.setLens(lens, {
      terrain: this.terrain,
      buildingManager: this.buildingManager,
      lotManager: this.lotManager,
      landscapeManager: this.landscapeManager,
      roadManager: this.roadManager,
      floodSimulationSystem: this.floodSimulationSystem,
      ambientTrafficSystem: this.ambientTrafficSystem,
      hour: this.lightingSystem?.currentHour ?? 12,
    });
  }

  public refreshDataOverlay(): void {
    if (!this.dataOverlayManager || this.dataOverlayManager.getActiveLens() === 'none') return;
    this.dataOverlayManager.refresh({
      terrain: this.terrain,
      buildingManager: this.buildingManager,
      lotManager: this.lotManager,
      landscapeManager: this.landscapeManager,
      roadManager: this.roadManager,
      floodSimulationSystem: this.floodSimulationSystem,
      ambientTrafficSystem: this.ambientTrafficSystem,
      hour: this.lightingSystem?.currentHour ?? 12,
    });
  }

  public setExpansionPreviewBounds(previewSize: number | null): void {
    this.terrain?.setExpansionPreviewBounds(previewSize);
  }
  public markUnsavedChanges(dirty: boolean = true): void {
    this.hasUnsavedChanges = dirty;
    try {
      useUIStore.getState().setHasUnsavedChanges(dirty);
    } catch {}
  }
  private uiInteractionDebounceTimer: number | null = null;
  private soundscapeAccumS: number = 0;
  private cityPulseAccumS: number = 0;
  private utilitySolarAccumS: number = 0;
  private cachedSolarBuildingCount: number = 0;
  private lastUtilityBuildingCount: number = -1;
  private lastEmittedLodKey: string = '';
  private lodFrameCount: number = 0;
  private urbanLifeEnabled: boolean = true;
  private noVehicles: boolean = false;
  private noNpcs: boolean = false;
  private lastWetnessPuddleSync: number = -1;
  private _lastGroundRayPtrGen: number = -1;
  private readonly _lastGroundRayCamPos: THREE.Vector3 = new THREE.Vector3(Infinity, Infinity, Infinity);
  private readonly _lastGroundRayCamQuat: THREE.Quaternion = new THREE.Quaternion(0, 0, 0, 0);
  private _lastHoverPtrGen: number = -1;
  private _lastHoverTool: string = '';
  private _lastHoverBldCount: number = -1;
  private _lastHoverLotCount: number = -1;
  private _lastHoverLotOverlay: boolean = false;
  private readonly _lastHoverCamPos: THREE.Vector3 = new THREE.Vector3(Infinity, Infinity, Infinity);
  private readonly _lastHoverCamQuat: THREE.Quaternion = new THREE.Quaternion(0, 0, 0, 0);
  public hoverRaycastEvaluations: number = 0;

  private isRunning: boolean = false;
  private _isPreloadWarmupActive: boolean = false;
  private _worldLoadGeneration: number = 0;
  private animationFrameId: number | null = null;
  private clock: THREE.Clock;

  // Performance metrics
  private frameCount: number = 0;
  private lastFpsUpdateTime: number = 0;
  public currentFps: number = 60;
  private lastFrameDrawCalls: number = 0;
  private lastFrameTriangles: number = 0;
  public onFpsUpdate?: (fps: number) => void;
  public onRoadStatsChanged?: (lengthKm: number) => void;
  public onBuildingStatsChanged?: (count: number, areaM2: number) => void;
  public onSelectionChanged?: () => void;
  public onHistoryStateChanged?: (canUndo: boolean, canRedo: boolean) => void;
  public onLODZoneCountsChanged?: (counts: {
    zone0: number;
    zone1: number;
    zone2: number;
    totalBuildings: number;
    totalLandscape?: number;
  }) => void;

  // Architectural Maquette Data Lens Mode
  public currentMaquetteLens: MaquetteDataLensType = 'none';
  private maquetteOriginalMaterials: Map<THREE.Mesh, THREE.Material | THREE.Material[]> = new Map();

  constructor(container: HTMLElement) {
    this.container = container;
    this.clock = new THREE.Clock();

    this.renderer = new THREE.WebGLRenderer({
      powerPreference: 'high-performance',
      antialias: true,
      stencil: false,
      depth: true,
      logarithmicDepthBuffer: true
    });
    this.renderer.setSize(container.clientWidth, container.clientHeight);
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2.0));
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.toneMapping =
      (THREE as unknown as { AgXToneMapping?: THREE.ToneMapping }).AgXToneMapping ??
      THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.05; // Calibrated 1.05 outdoor baseline (T3.1)
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.localClippingEnabled = true;
    MaterialLibrary.getInstance().initKTX2(this.renderer);

    container.appendChild(this.renderer.domElement);

    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(0x87ceeb);
    InteriorInteractiveSystem.getInstance().setScene(this.scene);

    // Systems & Diagnostics
    this.postProcessingManager = new PostProcessingManager();
    this.planarReflectionPass = new PlanarReflectionPass();
    this.gpuDiagnostics = detectGpuDiagnostics(
      this.renderer.getContext(),
      this.renderer.capabilities.getMaxAnisotropy()
    );

    this.cameraController = new CameraController(this.renderer.domElement);
    this.cameraController.camera.near = 0.35;
    this.cameraController.camera.far = 4500;
    this.cameraController.camera.updateProjectionMatrix();
    this.cameraController.orthoCamera.far = 4500;
    this.cameraController.orthoCamera.updateProjectionMatrix();
    this.lightingSystem = new LightingSystem(this.scene);
    this.lightingSystem.initEnvironment(this.renderer);
    this.lightingSystem.setRenderer(this.renderer);
    this.renderer.shadowMap.autoUpdate = false;
    this.renderer.shadowMap.needsUpdate = true;
    this.terrain = new Terrain(this.scene, 400);
    this.gridSystem = new GridSystem(this.scene, 400, 1);
    this.weatherSystem = new WeatherSystem(this.scene);
    this.raycastManager = new RaycastManager(
      this.renderer.domElement,
      this.cameraController.activeCamera,
      this.gridSystem,
      this.scene
    );
    this.raycastManager.setTerrain(this.terrain);

    // Roads
    this.roadManager = new RoadManager(this.scene);
    this.roadManager.terrain = this.terrain;
    this.lightingSystem.setRoadManager(this.roadManager);
    this.roadTool = new RoadTool(this.roadManager, this.raycastManager, this.scene);

    this.roadManager.onGraphChanged = (totalKm) => {
      if (this.onRoadStatsChanged) {
        this.onRoadStatsChanged(totalKm);
      }
    };

    // Buildings
    this.buildingManager = new BuildingManager(this.scene);
    this.buildingManager.terrain = this.terrain;
    this.buildingManager.setRaycastManager(this.raycastManager);
    this.buildingTool = new BuildingTool(this.buildingManager, this.raycastManager, this.scene, this);
    this.buildingTool.setVisible(false);
    this.footprintTool = new FootprintTool(this.buildingManager, this.raycastManager, this.scene, this);

    // Lots & Zones
    this.lotManager = new LotManager(this.scene, this.buildingManager);
    this.lotManager.terrain = this.terrain;
    this.zoneTool = new ZoneTool(this.lotManager, this.raycastManager, this.scene);
    this.zoneTool.setVisible(false);

    // Landscape & Green Area Management
    this.landscapeManager = new LandscapeManager(this.scene);
    this.landscapeTool = new LandscapeTool(this.landscapeManager, this.raycastManager, this.scene, this);
    this.landscapeTool.setVisible(false);

    // Rivers, Terraforming & Demolition (SimCity Build Mode)
    this.riverManager = new RiverManager(this.scene, this.terrain);
    this.riverTool = new RiverTool(this, this.raycastManager, this.scene);
    this.terraformTool = new TerraformTool(this, this.raycastManager, this.scene);
    this.demolishTool = new DemolishTool(this, this.raycastManager, this.scene);
    this.zoneTool.setEngine(this);

    // Wire dependencies: LotManager needs roadManager for GSB and landscapeManager for KDH
    this.lotManager.setDependencies(this.roadManager, this.landscapeManager);
    this.roadManager.setDependencies(this.landscapeManager, this.lotManager, this.buildingManager);
    this.buildingManager.setDependencies(this.roadManager, this.lotManager);
    this.terrain.setDependencies({
      landscapeManager: this.landscapeManager,
      roadManager: this.roadManager,
      buildingManager: this.buildingManager,
      lotManager: this.lotManager,
      riverManager: this.riverManager,
    });
    this.scene.userData._activeRoadManager = this.roadManager;
    this.scene.userData._activeBuildingManager = this.buildingManager;
    this.scene.userData._activeLotManager = this.lotManager;
    this.thermalComfortEngine = new ThermalComfortEngine(
      this.buildingManager,
      this.landscapeManager,
      this.riverManager,
      this.lotManager
    );
    this.riverManager.onRiverUpdated = () => {
      this.thermalComfortEngine.scheduleRecalculate();
    };

    // Analysis Tools
    this.solarAnalyzer = new SolarAnalyzer(this.buildingManager, this.scene);
    this.ventilationAnalyzer = new VentilationAnalyzer(this.buildingManager, this.scene, this.landscapeManager);
    this.sectionCutManager = new SectionCutManager(this.renderer);
    this.slicePlane = this.sectionCutManager.slicePlane;
    this.floorPlanAnnotationOverlay = new FloorPlanAnnotationOverlay(this.scene, this.buildingManager);
    this.runoffOverlay = new RunoffOverlay(this.scene);
    this.cityScoreOverlay = new CityScoreOverlay(this.scene);
    this.underlayPlanManager = new UnderlayPlanManager(this.scene);
    this.measurementTool = new MeasurementTool(this.raycastManager, this.scene);

    // Interactive 3D Spatial Highlighter, Sun Path & Building Handles
    this.spatialHighlighter = new SpatialHighlighter(this.scene, this);
    this.sunPathVisualizer = new SunPathVisualizer(this.scene);
    this.sunPathVisualizer.setVisible(false);
    this.buildingGizmoManager = new BuildingGizmoManager(
      this,
      this.scene,
      this.cameraController.activeCamera,
      this.renderer.domElement
    );
    this.sectionCutManager.setContext(
      this.scene,
      this.cameraController.activeCamera,
      this.renderer.domElement
    );

    this.commandManager = new CommandManager();
    this.commandManager.onStateChanged = (canUndo, canRedo) => {
      if (this.onHistoryStateChanged) {
        this.onHistoryStateChanged(canUndo, canRedo);
      }
    };

    this.roadManager.onGraphChanged = (totalKm) => {
      if (this.onRoadStatsChanged) {
        this.onRoadStatsChanged(totalKm);
      }
      this.buildingManager.updateAllEntranceWalkways();
      evaluateLotsOrDefer(this);
      this.thermalComfortEngine.scheduleRecalculate();
      this.trafficSignalSystem?.rebuildFromGraph(
        this.roadManager.graph,
        this.terrain,
        this.roadManager.masterGroup
      );
      this.railTransitSystem?.rebuildLevelCrossings(this.roadManager);
      this.ambientTrafficSystem?.rebuildAgents();
      this.ambientCyclistSystem?.rebuildAgents();
      this.ambientPedestrianSystem?.rebuildAgents();
      this.citizenTripManager?.rebuildTrips();
      this.subsurfaceUtilityManager?.rebuildFromRoadNetwork(this.roadManager, this.terrain);
      this.floodSimulationSystem?.syncEnvironment(
        this.terrain,
        this.lotManager,
        this.landscapeManager,
        this.riverManager,
        this.subsurfaceUtilityManager,
        this.buildingManager
      );
      this.chronoUrbanismSystem?.rebuildForWorld({
        roadManager: this.roadManager,
        buildingManager: this.buildingManager,
        landscapeManager: this.landscapeManager,
        transitSystem: this.transitWalkabilitySystem,
        terrain: this.terrain,
      });
    };

    this.buildingManager.onStatsChanged = (count, areaM2) => {
      if (this.onBuildingStatsChanged) {
        this.onBuildingStatsChanged(count, areaM2);
      }
      evaluateLotsOrDefer(this);
      this.syncLotParkedVehicles();
      this.thermalComfortEngine.scheduleRecalculate();
      spatialAudio.rebuildZones(this.buildingManager, this.roadManager, this.landscapeManager);
      this.ambientPedestrianSystem?.rebuildAgents();
      this.citizenTripManager?.rebuildTrips();
      this.venturiWindCorridorSystem?.rebuildCorridors(this.buildingManager, this.terrain);
      this.chronoUrbanismSystem?.rebuildForWorld({
        roadManager: this.roadManager,
        buildingManager: this.buildingManager,
        landscapeManager: this.landscapeManager,
        transitSystem: this.transitWalkabilitySystem,
        terrain: this.terrain,
      });
    };

    // Living Nusantara Engine (Arscity v5.0 / v6.0 / v8.5 / v9.0): Traffic, Cyclists, Pedestrians, Flood, Splash, Venturi Wind, Sunbeams, Chrono-Urbanism
    this.ambientTrafficSystem = new AmbientTrafficSystem(this.scene, this.roadManager.graph, this.terrain);
    this.ambientCyclistSystem = new AmbientCyclistSystem(this.scene, this.roadManager.graph, this.terrain);
    this.ambientPedestrianSystem = new AmbientPedestrianSystem(
      this.scene,
      this.roadManager.graph,
      this.buildingManager,
      this.terrain
    );
    this.indoorNpcSystem = new IndoorNpcSystem(this.scene, this.buildingManager);
    this.subsurfaceUtilityManager = new SubsurfaceUtilityManager(this.scene);
    this.marineAndSkyEcosystem = new MarineAndSkyEcosystem(this.scene);
    this.dataOverlayManager = new DataOverlayManager(this.scene);
    this.floodSimulationSystem = new FloodSimulationSystem(this.scene);
    this.splashParticlePool = new SplashParticlePool(this.scene, 220);
    this.venturiWindCorridorSystem = new VenturiWindCorridorSystem(this.scene);
    this.volumetricSunbeamSystem = new VolumetricSunbeamSystem(this.scene);
    this.chronoUrbanismSystem = new ChronoUrbanismSystem(this.scene);
    this.ambientPedestrianSystem.setChronoUrbanismSystem(this.chronoUrbanismSystem);
    this.transitWalkabilitySystem = new TransitWalkabilitySystem(this.scene);
    this.brtTransitManager = new BrtTransitManager(this.scene);
    this.railTransitSystem = new RailTransitSystem(this.scene, this.terrain, this.roadManager);
    this.railTool = new RailTool(this.railTransitSystem, this.raycastManager, this.scene);
    this.citizenTripManager = new CitizenTripManager(this.scene);
    this.citizenTripManager.bindSubsystems({
      buildingManager: this.buildingManager,
      lotManager: this.lotManager,
      roadManager: this.roadManager,
      terrain: this.terrain,
      trafficSystem: this.ambientTrafficSystem,
      pedestrianSystem: this.ambientPedestrianSystem,
      cyclistSystem: this.ambientCyclistSystem,
      transitSystem: this.transitWalkabilitySystem,
      railSystem: this.railTransitSystem,
    });
    this.citizenTripManager.onSelectedTripChanged = (trip, isFollowing) => {
      try {
        useUIStore.getState().setSelectedCitizenTrip(trip, isFollowing);
      } catch {}
    };
    this.railTransitSystem.onRailChanged = () => {
      // Ensure road traffic transitions cleanly out of WASM mode if Surface KRL level crossings exist
      if (this.railTransitSystem.levelCrossings.size > 0 && this.ambientTrafficSystem) {
        this.ambientTrafficSystem.rebuildAgents();
      }
      try {
        useUIStore.setState({ railTrainCount: this.railTransitSystem.trains.length });
      } catch {}
      this.citizenTripManager?.rebuildTrips();
    };
    this.trafficSignalSystem = new TrafficSignalSystem(this.scene);
    this.ambientTrafficSystem.setTrafficSignalSystem(this.trafficSignalSystem);
    this.ambientTrafficSystem.setLevelCrossingQuery(
      (x, z, dirX, dirZ) => this.railTransitSystem.isVehicleBlockedByLevelCrossing(x, z, dirX, dirZ),
      () => this.railTransitSystem.levelCrossings.size > 0
    );
    this.ambientPedestrianSystem.setTrafficSignalSystem(this.trafficSignalSystem);
    this.brtTransitManager.setTrafficSignalQuery((x, z, dirX, dirZ) =>
      this.trafficSignalSystem.isVehicleApproachingStopSignal(x, z, dirX, dirZ) ||
      this.railTransitSystem.isVehicleBlockedByLevelCrossing(x, z, dirX, dirZ)
    );
    this.cityEventManager = new CityEventManager(this.scene);
    this.cityEventManager.bindSubsystems({
      roadManager: this.roadManager,
      buildingManager: this.buildingManager,
      terrain: this.terrain,
      trafficSystem: this.ambientTrafficSystem,
      pedestrianSystem: this.ambientPedestrianSystem,
      brtManager: this.brtTransitManager,
    });
    this.maquetteModeController = new MaquetteModeController(this.scene);
    this.studioChallengeManager = new StudioChallengeManager();
    this.ambientTrafficSystem.setTimeOfDay(this.lightingSystem.currentHour);
    this.ambientCyclistSystem.setTimeOfDay(this.lightingSystem.currentHour);
    this.ambientPedestrianSystem.setTimeOfDay(this.lightingSystem.currentHour);
    this.indoorNpcSystem.setTimeOfDay(this.lightingSystem.currentHour);
    this.citizenTripManager.setTimeOfDay(this.lightingSystem.currentHour);
    const sampleFloodDepth = (x: number, z: number) =>
      this.floodSimulationSystem ? this.floodSimulationSystem.getWaterDepthAt(x, z) : 0;
    this.ambientTrafficSystem.setFloodDepthSampler(sampleFloodDepth);
    this.ambientTrafficSystem.setSplashParticlePool(this.splashParticlePool);
    this.ambientTrafficSystem.setPedestrianYieldSource(this.ambientPedestrianSystem);
    this.ambientPedestrianSystem.setFloodDepthSampler(sampleFloodDepth);
    this.ambientPedestrianSystem.syncShadeSources(this.landscapeManager);
    this.landscapeManager.onLandscapeUpdated = () => {
      this.lotManager.evaluateAllLots();
      this.lotManager.updateVisibility(
        this.cameraController.isTitleAttractMode ? 'select' : this.activeToolName,
        this.cameraController.isTitleAttractMode ? false : useUIStore.getState().showLotOverlays,
        null
      );
      this.thermalComfortEngine.scheduleRecalculate();
      spatialAudio.rebuildZones(this.buildingManager, this.roadManager, this.landscapeManager);
      this.floodSimulationSystem?.syncEnvironment(
        this.terrain,
        this.lotManager,
        this.landscapeManager,
        this.riverManager,
        this.subsurfaceUtilityManager,
        this.buildingManager
      );
      this.ambientPedestrianSystem?.syncShadeSources(this.landscapeManager);
      this.chronoUrbanismSystem?.rebuildForWorld({
        roadManager: this.roadManager,
        buildingManager: this.buildingManager,
        landscapeManager: this.landscapeManager,
        transitSystem: this.transitWalkabilitySystem,
        terrain: this.terrain,
      });
    };
    this.lotManager.onLotsUpdated = () => {
      this.syncLotParkedVehicles();
    };

    // Non-blocking hydration of permanent IndexedDB + Windows Desktop Mods/ Blender .glb overrides + bundled CC0 vehicle fleet
    Promise.all([
      blenderAssetManager.hydrateFromIndexedDB(),
      blenderAssetManager.hydrateFromDesktopModsFolder(),
    ])
      .then(async ([idbCount, modCount]) => {
        if (this.isDisposed) return;
        if (idbCount + modCount > 0) {
          await this.reloadBlenderAssets();
        } else if (typeof window !== 'undefined' && typeof document !== 'undefined' && typeof fetch === 'function') {
          await blenderAssetManager.loadManifest();
          if (!this.isDisposed) {
            await Promise.all([
              this.ambientTrafficSystem?.tryApplyBlenderVehicleOverrides(),
              this.landscapeManager?.tryApplyBlenderHeroOverrides(),
            ]);
            this.brtTransitManager?.refreshVehicleVisuals();
          }
        }
      })
      .catch(() => {});

    // Auto Hot-Reload watcher subscription for native Desktop `Documents\Arscity\Mods\*.glb`
    this.unsubscribeDesktopModsHotReload = blenderAssetManager.subscribeDesktopModsHotReload(
      async (payload) => {
        if (this.isDisposed) return;
        const summary = await this.reloadBlenderAssets();
        const changedName = payload?.changedFile ? ` (${payload.changedFile})` : '';
        showSnackbar({
          variant: 'success',
          title: 'Mod Blender Diperbarui Otomatis',
          detail: `${summary.customLoadedCount} slot GLB aktif${changedName}`,
          groupKey: 'desktop_mods_hot_reload',
        });
      }
    );

    // Non-blocking C++20/WASM SIMD128 Core attachment (falls back transparently to TS until loaded)
    WasmCoreBridge.init().then((ready) => {
      if (!ready || this.isDisposed) return;
      const core = WasmCoreBridge.createInstanceSync();
      if (!core) return;
      this.wasmCore = core;
      this.terrain?.attachWasmCore(core);
      this.roadManager?.attachWasmCore(core);
      this.landscapeManager?.attachWasmCore(core);
      this.ambientTrafficSystem?.attachWasmCore(core);
      this.ambientPedestrianSystem?.attachWasmCore(core);
      this.firstPersonController?.attachWasmCore(core);
      this.floodSimulationSystem?.attachWasmCore(core);
      this.floodSimulationSystem?.syncEnvironment(
        this.terrain,
        this.lotManager,
        this.landscapeManager,
        this.riverManager,
        this.subsurfaceUtilityManager,
        this.buildingManager
      );
    });
    this.buildingManager.onSelectionChanged = () => {
      if (this.onSelectionChanged) this.onSelectionChanged();
    };
    this.lotManager.onSelectionChanged = () => {
      if (this.onSelectionChanged) this.onSelectionChanged();
    };

    // Clean initial lot overlay state (hidden by default)
    this.lotManager.updateVisibility('select', false);
    useUIStore.subscribe((state, prevState) => {
      if (state.showLotOverlays !== prevState.showLotOverlays) {
        this.lotManager.updateVisibility(this.activeToolName, state.showLotOverlays);
      }
    });

    // Human-Scale Walkthrough & Drone Tour Controllers
    this.firstPersonController = new FirstPersonController(
      this.cameraController.camera,
      this.renderer.domElement,
      this.buildingManager,
      this.terrain
    );
    this.firstPersonController.setEngine(this);
    if (this.wasmCore) {
      this.firstPersonController.attachWasmCore(this.wasmCore);
    }
    this.firstPersonController.onExit = () => {
      this.setCameraMode('orbit');
    };
    this.firstPersonController.onCycleInteriorVariant = () => {
      this.cycleInsideBuildingInteriorVariant();
    };
    this.buildingManager.onBuildingCollidersRebuilt = (buildingId: string) => {
      this.firstPersonController?.rebuildInteriorCollidersAndStairZones(buildingId, false);
    };

    this.cinematicDroneController = new CinematicDroneController(
      this.cameraController.camera,
      this.renderer,
      this.buildingManager
    );
    this.cinematicDroneController.setVehicleProvider(() =>
      (this.ambientTrafficSystem?.agents ?? []).map((a) => ({
        id: a.id,
        position: a.position,
        headingYaw: a.headingYaw,
        currentSpeed: a.currentSpeed,
      }))
    );
    this.cinematicDroneController.onTimeOfDayInterpolated = (hour) => {
      this.setTimeOfDay(hour);
    };

    // Initial spatial sound zones
    spatialAudio.rebuildZones(this.buildingManager, this.roadManager, this.landscapeManager);

    // User input listeners
    this.renderer.domElement.addEventListener('click', this.onCanvasClick);
    this.renderer.domElement.addEventListener('pointerdown', this.onCanvasPointerDown);
    window.addEventListener('pointerup', this.onCanvasPointerUp);
    window.addEventListener('pointercancel', this.onWindowPointerCancel);
    window.addEventListener('blur', this.onWindowPointerCancel);
    window.addEventListener('keydown', this.onWindowKeyDown);
    window.addEventListener('resize', this.handleResize);

    // WebGL Context Loss Recovery
    this.renderer.domElement.addEventListener('webglcontextlost', this.onContextLost, false);
    this.renderer.domElement.addEventListener('webglcontextrestored', this.onContextRestored, false);
  }

  private onContextLost = (e: Event): void => {
    e.preventDefault();
    console.warn('[Engine] WebGL context lost. Pausing render loop and preserving city state...');
    this.stop();
  };

  private onContextRestored = (): void => {
    console.info('[Engine] WebGL context restored. Rebuilding GPU resources and city meshes...');
    this.handleContextRestored();
  };

  public handleContextRestored(): void {
    if (this.container) {
      this.renderer.setSize(this.container.clientWidth, this.container.clientHeight);
    }
    this.renderer.shadowMap.needsUpdate = true;

    // 1. Reset MaterialLibrary caches
    MaterialLibrary.getInstance().reset();

    // 2. Rebuild lighting
    this.lightingSystem.dispose();
    this.lightingSystem = new LightingSystem(this.scene);

    // 3. Rebuild terrain & grid
    this.terrain.dispose();
    this.terrain = new Terrain(this.scene, 1600);
    if (this.wasmCore) {
      this.terrain.attachWasmCore(this.wasmCore);
    }
    this.raycastManager.setTerrain(this.terrain);
    this.roadManager.terrain = this.terrain;
    this.buildingManager.terrain = this.terrain;
    this.lotManager.terrain = this.terrain;
    this.riverManager.terrain = this.terrain;

    this.gridSystem.dispose();
    this.gridSystem = new GridSystem(this.scene, 1600, 1);

    // 4. Rebuild road meshes
    this.roadManager.rebuildAll();

    // 5. Rebuild building meshes & cache
    this.buildingManager.rebuildAll();

    // 6. Rebuild lot boundary meshes
    this.lotManager.rebuildAll();

    // 7. Rebuild landscape vegetation
    this.landscapeManager.rebuildAll();

    // 8. Re-wire spatial hash grid
    this.buildingManager.setRaycastManager(this.raycastManager);

    // 9. Resume render loop
    this.start();
  }

  private onCanvasClick = (e: MouseEvent): void => {
    if (e.button !== 0) return;
    if (this.currentCameraMode !== 'orbit' && this.currentCameraMode !== '2d') return;
    this.raycastManager.updateMousePosition(e.clientX, e.clientY);
    if (this.currentCameraMode === '2d' && this.activeToolName !== 'select') return;

    if (this.activeToolName === 'road') {
      if (this.raycastManager.isHoveringGround) {
        if (this.isRailMode) {
          this.railTool.handleClick(this.raycastManager.snappedPoint);
        } else if (this.isPlacingBrtHalte) {
          this.placeManualBrtHalte(this.raycastManager.snappedPoint);
        } else if (this.isRoundaboutMode) {
          this.convertIntersectionAtPointToRoundabout(this.raycastManager.snappedPoint);
        } else {
          this.roadTool.handleClick(this.raycastManager.snappedPoint);
        }
      }
    } else if (this.activeToolName === 'build') {
      if (this.footprintTool.isDrawing) {
        this.footprintTool.handleClick(this.raycastManager.snappedPoint);
      } else if (this.raycastManager.isHoveringGround) {
        this.buildingTool.setAltPressed(e.altKey);
        this.buildingTool.handleClick(this.raycastManager.snappedPoint);
        this.lotManager.evaluateAllLots();
      }
    } else if (this.activeToolName === 'zone') {
      if (this.raycastManager.isHoveringGround) {
        this.zoneTool.handleClick(this.raycastManager.snappedPoint);
      }
    } else if (this.activeToolName === 'nature' || this.activeToolName === 'landscape') {
      if (this.raycastManager.isHoveringGround) {
        this.landscapeTool.handleClick(this.raycastManager.snappedPoint);
      }
    } else if (this.activeToolName === 'river') {
      if (this.raycastManager.isHoveringGround) {
        this.riverTool.handleClick(this.raycastManager.snappedPoint);
      }
    } else if (this.activeToolName === 'terraform') {
      if (this.raycastManager.isHoveringGround) {
        this.terraformTool.applyBrush(this.raycastManager.snappedPoint);
      }
    } else if (this.activeToolName === 'demolish') {
      this.demolishTool.handleClick();
    } else if (this.activeToolName === 'analyze') {
      if (this.measurementTool.isActive && this.raycastManager.isHoveringGround) {
        this.measurementTool.handleClick(this.raycastManager.snappedPoint);
      }
    } else if (this.activeToolName === 'select') {
      if (
        this.buildingGizmoManager.consumePointerHandled() ||
        this.buildingGizmoManager.getHandleUnderPointer(e)
      ) {
        return;
      }

      // 0. Raycast Active Vehicles, Cyclists, & Pedestrians (Click-to-Inspect & Follow Origin-Destination Trip)
      const hitCitizenTrip = this.citizenTripManager?.pickNearestAgentToRay(this.raycastManager.getCurrentRay(), 3.2);
      if (hitCitizenTrip) {
        this.roadManager.selectEdge(null);
        this.roadManager.selectNode(null);
        this.buildingManager.selectBuilding(null);
        this.lotManager.selectLot(null);
        this.citizenTripManager.selectTrip(hitCitizenTrip.tripKey);
        if (this.onSelectionChanged) this.onSelectionChanged();
        return;
      }

      // 1. Raycast Buildings (extract specific sub-part + buildingId, supporting BatchedMesh chunks)
      const bldHits = this.raycastManager.raycastObjects([this.buildingManager.masterGroup]);
      if (bldHits.length > 0) {
        let curr: THREE.Object3D | null = bldHits[0].object;
        let bldId: string | null = null;
        let hitSubPart: import('../../buildings/PrefabTypes').BuildingSubPartType | null = null;
        while (curr && curr !== this.buildingManager.masterGroup) {
          if (!hitSubPart && curr.userData && curr.userData.partType) {
            hitSubPart = curr.userData.partType;
          }
          if (curr.userData && curr.userData.buildingId) {
            bldId = curr.userData.buildingId;
            if (hitSubPart) break;
          }
          curr = curr.parent;
        }
        if (!bldId) {
          const resolvedGrp = this.buildingManager.resolveBuildingGroupFromHit(bldHits[0]);
          if (resolvedGrp?.userData?.buildingId) {
            bldId = resolvedGrp.userData.buildingId;
          }
        }

        if (bldId) {
          this.roadManager.selectEdge(null);
          this.lotManager.selectLot(null);
          this.buildingManager.selectBuilding(bldId, hitSubPart || 'main_tower');
          try {
            if (useUIStore.getState().activeTool !== 'analyze') {
              useUIStore.getState().setInspectorVisible(false);
            }
          } catch {}
          if (this.onSelectionChanged) this.onSelectionChanged();
          return;
        }
      }

      // 2. Raycast Lots
      const lotHits = this.raycastManager.raycastObjects([this.lotManager.masterGroup]);
      if (lotHits.length > 0) {
        let curr: THREE.Object3D | null = lotHits[0].object;
        let lotId: string | null = null;
        while (curr && curr !== this.lotManager.masterGroup) {
          if (curr.userData && curr.userData.lotId) {
            lotId = curr.userData.lotId;
            break;
          }
          curr = curr.parent;
        }

        if (lotId) {
          this.roadManager.selectEdge(null);
          this.buildingManager.selectBuilding(null);
          this.lotManager.selectLot(lotId);
          try {
            if (useUIStore.getState().activeTool !== 'analyze') {
              useUIStore.getState().setInspectorVisible(false);
            }
          } catch {}
          if (this.onSelectionChanged) this.onSelectionChanged();
          return;
        }
      }

      // 3. Raycast Roads & Intersections / Roundabouts (supports both BatchedMesh and unbatched groups)
      const roadHits = this.raycastManager.raycastObjects([this.roadManager.masterGroup]);
      if (roadHits.length > 0) {
        const resolvedRoad = this.roadManager.resolveRoadHit?.(roadHits[0]) ?? null;
        let edgeId: string | null = resolvedRoad?.kind === 'edge' ? resolvedRoad.id : null;
        let hitNodeId: string | null = resolvedRoad?.kind === 'node' ? resolvedRoad.id : null;
        if (!edgeId && !hitNodeId) {
          let curr: THREE.Object3D | null = roadHits[0].object;
          while (curr && curr !== this.roadManager.masterGroup) {
            if (!hitNodeId && curr.userData && curr.userData.nodeId) {
              hitNodeId = curr.userData.nodeId;
            }
            if (!edgeId && curr.userData && curr.userData.edgeId) {
              edgeId = curr.userData.edgeId;
              break;
            }
            curr = curr.parent;
          }
        }

        if (hitNodeId && this.roadManager.canConvertToRoundabout(hitNodeId)) {
          this.buildingManager.selectBuilding(null);
          this.lotManager.selectLot(null);
          this.roadManager.selectNode(hitNodeId);
          try {
            if (useUIStore.getState().activeTool !== 'analyze') {
              useUIStore.getState().setInspectorVisible(false);
            }
          } catch {}
          if (this.onSelectionChanged) this.onSelectionChanged();
          return;
        }

        if (edgeId) {
          this.buildingManager.selectBuilding(null);
          this.lotManager.selectLot(null);
          this.roadManager.selectEdge(edgeId);
          try {
            if (useUIStore.getState().activeTool !== 'analyze') {
              useUIStore.getState().setInspectorVisible(false);
            }
          } catch {}
          if (this.onSelectionChanged) this.onSelectionChanged();
          return;
        }
      }

      // Deselect all & auto-close right InspectorPanel cleanly
      this.clearSelection();
    }
  };

  public clearSelection(): void {
    this.roadManager.selectEdge(null);
    this.roadManager.selectNode(null);
    this.buildingManager.selectBuilding(null);
    this.lotManager.selectLot(null);
    this.citizenTripManager?.clearSelection();
    try {
      useUIStore.getState().setInspectorVisible(false);
    } catch {}
    if (this.onSelectionChanged) this.onSelectionChanged();
  }

  private onCanvasPointerDown = (e: PointerEvent): void => {
    if (e.button !== 0 || e.altKey) return;
    if (this.activeToolName === 'terraform') {
      this.raycastManager.updateMousePosition(e.clientX, e.clientY);
      if (this.raycastManager.isHoveringGround) {
        this.terraformTool.handlePointerDown(this.raycastManager.groundPoint);
      }
    } else if (this.activeToolName === 'build' && !this.footprintTool.isDrawing) {
      this.raycastManager.updateMousePosition(e.clientX, e.clientY);
      if (this.raycastManager.isHoveringGround) {
        this.buildingTool.handlePointerDown(this.raycastManager.snappedPoint);
      }
    } else if (this.activeToolName === 'road') {
      this.raycastManager.updateMousePosition(e.clientX, e.clientY);
      if (this.raycastManager.isHoveringGround && (this.roadTool as any).handlePointerDown) {
        (this.roadTool as any).handlePointerDown(this.raycastManager.snappedPoint);
      }
    } else if (this.activeToolName === 'zone') {
      this.raycastManager.updateMousePosition(e.clientX, e.clientY);
      if (this.zoneTool.shouldSuppressOrbitDrag?.()) {
        this.cameraController.enabled = false;
      }
      if (this.raycastManager.isHoveringGround && (this.zoneTool as any).handlePointerDown) {
        (this.zoneTool as any).handlePointerDown(this.raycastManager.snappedPoint);
      }
    }
  };

  private onCanvasPointerUp = (e: PointerEvent): void => {
    if (this.activeToolName === 'terraform') {
      this.terraformTool.handlePointerUp();
    } else if (this.activeToolName === 'build' && !this.footprintTool.isDrawing) {
      this.raycastManager.updateMousePosition(e.clientX, e.clientY);
      this.buildingTool.handlePointerUp(this.raycastManager.snappedPoint);
      this.lotManager.evaluateAllLots();
    } else if (this.activeToolName === 'road') {
      this.raycastManager.updateMousePosition(e.clientX, e.clientY);
      if ((this.roadTool as any).handlePointerUp) {
        (this.roadTool as any).handlePointerUp(this.raycastManager.snappedPoint);
      }
    } else if (this.activeToolName === 'zone') {
      this.raycastManager.updateMousePosition(e.clientX, e.clientY);
      if ((this.zoneTool as any).handlePointerUp) {
        (this.zoneTool as any).handlePointerUp(this.raycastManager.snappedPoint);
      }
      this.cameraController.enabled = true;
    }
    useUIStore.getState().setIsCanvasDragging(false);
  };

  private onWindowPointerCancel = (): void => {
    if (this.activeToolName === 'terraform') {
      this.terraformTool.handlePointerUp();
    } else if (this.activeToolName === 'build' && !this.footprintTool.isDrawing) {
      this.buildingTool.handlePointerUp(this.raycastManager.snappedPoint);
    } else if (this.activeToolName === 'road' && (this.roadTool as any).handlePointerUp) {
      (this.roadTool as any).handlePointerUp(this.raycastManager.snappedPoint);
    } else if (this.activeToolName === 'zone' && (this.zoneTool as any).handlePointerUp) {
      (this.zoneTool as any).handlePointerUp(this.raycastManager.snappedPoint);
    }
    this.cameraController.enabled = true;
    useUIStore.getState().setIsCanvasDragging(false);
  };

  private onWindowKeyDown = (e: KeyboardEvent): void => {
    if ((e.ctrlKey || e.metaKey) && (e.key === 'z' || e.key === 'Z')) {
      e.preventDefault();
      if (e.shiftKey) {
        this.commandManager.redo();
      } else {
        this.commandManager.undo();
      }
      return;
    } else if ((e.ctrlKey || e.metaKey) && (e.key === 'y' || e.key === 'Y')) {
      e.preventDefault();
      this.commandManager.redo();
      return;
    } else if ((e.ctrlKey || e.metaKey) && (e.key === 'd' || e.key === 'D')) {
      e.preventDefault();
      this.duplicateSelection();
      return;
    }

    if (e.code === 'PageUp' && this.activeToolName === 'road') {
      e.preventDefault();
      if (this.isRailMode) {
        this.railTool.stepElevation(1);
      } else {
        this.roadTool.stepElevation(1);
      }
      return;
    } else if (e.code === 'PageDown' && this.activeToolName === 'road') {
      e.preventDefault();
      if (this.isRailMode) {
        this.railTool.stepElevation(-1);
      } else {
        this.roadTool.stepElevation(-1);
      }
      return;
    }

    if (e.code === 'KeyR' && this.activeToolName === 'build') {
      this.buildingTool.rotate();
    } else if (e.code === 'Enter' && this.activeToolName === 'zone') {
      if (this.zoneTool.polygonVertices.length >= 3) {
        this.zoneTool.finishPolygon();
      }
    } else if (e.code === 'Escape') {
      // FirstPersonController owns Escape exclusively while in 1:1 / Citizen Follow / Facade Renovation
      if (this.currentCameraMode === 'first_person') {
        return;
      }
      if (this.citizenTripManager?.followingTripKey) {
        this.citizenTripManager.stopFollowing();
      } else if (this.followingTrainId) {
        this.stopFollowingTrain();
      } else if (this.citizenTripManager?.selectedTripKey) {
        this.citizenTripManager.clearSelection();
      } else if (this.railTool.isDrawing) {
        this.railTool.cancelDrawing();
      } else if (this.zoneTool.polygonVertices.length > 0) {
        this.zoneTool.cancelPolygon();
      } else if (this.roadTool.isDrawing) {
        this.roadTool.cancelDrawing();
      } else if (this.footprintTool.isDrawing) {
        this.footprintTool.cancelDrawing();
      } else if (this.roadManager.selectedEdgeId) {
        this.roadManager.selectEdge(null);
        if (this.onSelectionChanged) this.onSelectionChanged();
      } else if (this.buildingManager.selectedBuildingId) {
        this.buildingManager.selectBuilding(null);
        if (this.onSelectionChanged) this.onSelectionChanged();
      } else if (this.lotManager.selectedLotId) {
        this.lotManager.selectLot(null);
        if (this.onSelectionChanged) this.onSelectionChanged();
      }
    } else if (e.code === 'Delete' || e.code === 'Backspace') {
      if (this.roadManager.selectedEdgeId) {
        const edgeId = this.roadManager.selectedEdgeId;
        this.commandManager.execute(new RemoveRoadCommand(this, edgeId));
        this.roadManager.selectEdge(null);
        if (this.onSelectionChanged) this.onSelectionChanged();
      } else if (this.buildingManager.selectedBuildingId) {
        const bld = this.buildingManager.buildings.get(this.buildingManager.selectedBuildingId);
        if (bld) {
          this.commandManager.execute(new RemoveBuildingCommand(this, bld));
          this.buildingManager.selectBuilding(null);
          if (this.onSelectionChanged) this.onSelectionChanged();
        }
      } else if (this.lotManager.selectedLotId) {
        const lot = this.lotManager.lots.get(this.lotManager.selectedLotId);
        if (lot) {
          this.commandManager.execute(new RemoveLotCommand(this, lot));
          this.lotManager.selectLot(null);
          if (this.onSelectionChanged) this.onSelectionChanged();
        }
      }
    }
  };

  public executeCommand(command: ICommand): void {
    this.commandManager.execute(command);
    this.lightingSystem.markShadowsDirty();
    this.markUnsavedChanges(true);
  }

  public undo(): boolean {
    const success = this.commandManager.undo();
    if (success) {
      this.lightingSystem.markShadowsDirty();
      this.markUnsavedChanges(true);
      if (this.onSelectionChanged) this.onSelectionChanged();
    }
    return success;
  }

  public redo(): boolean {
    const success = this.commandManager.redo();
    if (success) {
      this.lightingSystem.markShadowsDirty();
      this.markUnsavedChanges(true);
      if (this.onSelectionChanged) this.onSelectionChanged();
    }
    return success;
  }

  public duplicateSelection(offset = new THREE.Vector3(14, 0, 14)): DuplicateDistrictCommand | null {
    let buildingIdsToDuplicate: string[] = [];

    if (this.buildingManager.selectedBuildingId) {
      buildingIdsToDuplicate = [this.buildingManager.selectedBuildingId];
    } else if (this.lotManager.selectedLotId) {
      const lot = this.lotManager.lots.get(this.lotManager.selectedLotId);
      if (lot && lot.containedBuildingIds.length > 0) {
        buildingIdsToDuplicate = [...lot.containedBuildingIds];
      }
    }

    if (buildingIdsToDuplicate.length === 0) return null;

    const cmd = new DuplicateDistrictCommand(this, buildingIdsToDuplicate, offset);
    this.executeCommand(cmd);

    // Select the first duplicated building
    if (cmd.duplicatedBuildingIds.length > 0) {
      this.buildingManager.selectBuilding(cmd.duplicatedBuildingIds[0]);
      if (this.onSelectionChanged) this.onSelectionChanged();
    }

    return cmd;
  }

  public setActiveTool(toolName: string): void {
    this.activeToolName = toolName;
    if (toolName !== 'road' && this.isPlacingBrtHalte) {
      this.isPlacingBrtHalte = false;
      try {
        useUIStore.setState({ isPlacingBrtHalte: false });
      } catch {}
    }
    if (toolName !== 'road' && this.isRoundaboutMode) {
      this.isRoundaboutMode = false;
      try {
        useUIStore.setState({ isRoundaboutMode: false });
      } catch {}
    }
    if (toolName !== 'road' && this.isRailMode) {
      this.isRailMode = false;
      this.railTool.setVisible(false);
      try {
        useUIStore.setState({ isRailMode: false });
      } catch {}
    }
    this.cameraController.enabled = true;
    useUIStore.getState().setIsCanvasDragging(false);

    if (toolName === 'road') {
      this.roadTool.setVisible(!this.isPlacingBrtHalte && !this.isRoundaboutMode && !this.isRailMode);
      this.railTool.setVisible(this.isRailMode);
      this.buildingTool.setVisible(false);
      this.zoneTool.setVisible(false);
      this.landscapeTool.setVisible(false);
      this.riverTool.cancel();
    } else if (toolName === 'build') {
      this.roadTool.setVisible(false);
      this.buildingTool.setVisible(true);
      this.zoneTool.setVisible(false);
      this.landscapeTool.setVisible(false);
      this.riverTool.cancel();
    } else if (toolName === 'zone') {
      this.roadTool.setVisible(false);
      this.buildingTool.setVisible(false);
      this.zoneTool.setVisible(true);
      this.landscapeTool.setVisible(false);
      this.riverTool.cancel();
    } else if (toolName === 'nature' || toolName === 'landscape') {
      this.roadTool.setVisible(false);
      this.buildingTool.setVisible(false);
      this.zoneTool.setVisible(false);
      this.landscapeTool.setVisible(true);
      this.riverTool.cancel();
    } else if (toolName === 'river') {
      this.roadTool.setVisible(false);
      this.buildingTool.setVisible(false);
      this.zoneTool.setVisible(false);
      this.landscapeTool.setVisible(false);
    } else if (toolName === 'terraform') {
      this.roadTool.setVisible(false);
      this.buildingTool.setVisible(false);
      this.zoneTool.setVisible(false);
      this.landscapeTool.setVisible(false);
      this.riverTool.cancel();
    } else if (toolName === 'demolish') {
      this.roadTool.setVisible(false);
      this.buildingTool.setVisible(false);
      this.zoneTool.setVisible(false);
      this.landscapeTool.setVisible(false);
      this.riverTool.cancel();
    } else {
      this.roadTool.setVisible(false);
      this.buildingTool.setVisible(false);
      this.zoneTool.setVisible(false);
      this.landscapeTool.setVisible(false);
      this.riverTool.cancel();
    }

    if (toolName !== 'select') {
      this.roadManager.selectEdge(null);
      this.buildingManager.selectBuilding(null);
      this.lotManager.selectLot(null);
      if (this.onSelectionChanged) this.onSelectionChanged();
    }

    if (this.lotManager) {
      this.lotManager.updateVisibility(toolName, useUIStore.getState().showLotOverlays);
    }
  }

  public is2DPlanMode: boolean = false;
  public active2DFloorIndex: number = 0;
  public previousCameraMode: 'orbit' | 'first_person' | 'cinematic_drone' = 'orbit';

  public compute2DSliceHeight(floorIndex: number, targetX?: number, targetZ?: number): number {
    const selectedFloor = Math.max(1, Math.floor(floorIndex) + 1);
    let focusGroundY = 0;
    if (this.terrain) {
      const qx = targetX ?? this.cameraController?.target?.x ?? 0;
      const qz = targetZ ?? this.cameraController?.target?.z ?? 0;
      focusGroundY = this.terrain.getHeightAt(qx, qz);
    }
    return focusGroundY + ((selectedFloor - 1) * 3.6) + 2.2;
  }

  public compute2DViewportBounds(): { minX: number; maxX: number; minZ: number; maxZ: number } | null {
    const ortho = this.cameraController?.orthoCamera;
    if (!ortho) return null;
    const zoom = Math.max(0.05, ortho.zoom || 1);
    const halfW = Math.max(Math.abs(ortho.left), Math.abs(ortho.right)) / zoom;
    const halfH = Math.max(Math.abs(ortho.top), Math.abs(ortho.bottom)) / zoom;
    const halfSpan = Math.max(halfW, halfH) + 18.0;
    const cx = Number.isFinite(ortho.position.x) ? ortho.position.x : (this.cameraController.target?.x ?? 0);
    const cz = Number.isFinite(ortho.position.z) ? ortho.position.z : (this.cameraController.target?.z ?? 0);
    return {
      minX: cx - halfSpan,
      maxX: cx + halfSpan,
      minZ: cz - halfSpan,
      maxZ: cz + halfSpan,
    };
  }

  public set2DPlanMode(enabled: boolean): void {
    const t0 = typeof performance !== 'undefined' ? performance.now() : Date.now();
    this.is2DPlanMode = enabled;
    // Keep THREE.BatchedMesh chunks intact across 2D transitions — global renderer.clippingPlanes
    // clips BatchedMesh natively without teardown/rebuild stalls.
    if (this.cameraController) {
      this.cameraController.setOrthographicMode(enabled, 'plan');
    }
    if (this.raycastManager && this.cameraController) {
      this.raycastManager.setCamera(this.cameraController.activeCamera);
    }
    const sliceHeight = this.compute2DSliceHeight(this.active2DFloorIndex);
    if (this.sectionCutManager) {
      if (this.cameraController) {
        this.sectionCutManager.setCamera(this.cameraController.activeCamera);
      }
      if (enabled) {
        this.slicePlane.constant = sliceHeight;
        this.sectionCutManager.setCutHeight(sliceHeight);
        this.sectionCutManager.setCutMode('floor_plan');
        this.sectionCutManager.visualizerGroup.visible = false;
      } else {
        this.sectionCutManager.setCutMode('none');
      }
    }
    const viewportBounds = enabled ? this.compute2DViewportBounds() : null;
    if (this.floorPlanAnnotationOverlay) {
      this.floorPlanAnnotationOverlay.setActiveFloor(this.active2DFloorIndex);
      this.floorPlanAnnotationOverlay.setVisible(enabled, sliceHeight, viewportBounds);
    }
    if (this.landscapeManager) {
      this.landscapeManager.set2DSymbolMode(enabled);
    }
    this.floodSimulationSystem?.set2DModeHidden(enabled);
    this.venturiWindCorridorSystem?.set2DModeHidden(enabled);
    this.volumetricSunbeamSystem?.set2DModeHidden(enabled);
    this.chronoUrbanismSystem?.set2DModeHidden(enabled);
    if (enabled) {
      this.splashParticlePool?.setVisible(false);
    }
    const t1 = typeof performance !== 'undefined' ? performance.now() : Date.now();
    const elapsedMs = Number((t1 - t0).toFixed(2));
    if (enabled || this.last2DSwitchMs === 0) {
      this.last2DSwitchMs = elapsedMs;
    }
  }

  public set2DFloor(floorIndex: number): void {
    const safeIdx = Number.isFinite(floorIndex) ? Math.max(0, Math.floor(floorIndex)) : 0;
    this.active2DFloorIndex = safeIdx;
    const sliceHeight = this.compute2DSliceHeight(safeIdx);
    this.slicePlane.constant = sliceHeight;
    if (this.sectionCutManager) {
      this.sectionCutManager.setCutHeight(sliceHeight);
    }
    const viewportBounds = this.is2DPlanMode ? this.compute2DViewportBounds() : null;
    if (this.floorPlanAnnotationOverlay) {
      this.floorPlanAnnotationOverlay.setActiveFloor(safeIdx);
      if (this.is2DPlanMode) {
        this.floorPlanAnnotationOverlay.setVisible(true, sliceHeight, viewportBounds);
      }
    }
    if (this.is2DPlanMode && this.buildingManager && this.cameraController) {
      this.buildingManager.updateLOD(
        this.cameraController.camera.position,
        '2d',
        true,
        this.isSubsurfaceLensActive,
        60,
        this.currentQuality,
        null,
        safeIdx,
        55.0,
        false,
        viewportBounds
      );
    }
  }

  /**
   * Guaranteed 1-step exit from Cinematic / Drone mode back to Orbit Mode:
   * stops any active tour/preset, stops video recording, restores default FOV (45 deg),
   * exits drone flight, and restores Orbit HUD cleanly.
   */
  public exitCinematicDroneToOrbit(): void {
    this.cinematicDroneController?.stopTour();
    this.cinematicDroneController?.stopVideoRecording();
    if (this.cameraController) {
      this.cameraController.setDroneMode(false);
      this.cameraController.camera.fov = 45;
      this.cameraController.camera.updateProjectionMatrix();
      this.cameraController.enabled = true;
    }
    this.setCameraMode('orbit');
    try {
      useUIStore.setState({
        cameraMode: 'orbit',
        isDroneTour: false,
        isRecordingVideo: false,
      });
    } catch {}
  }

  public setCameraMode(mode: 'orbit' | 'first_person' | 'cinematic_drone' | '2d'): void {
    if (mode === '2d') {
      if (this.currentCameraMode === '2d' && this.is2DPlanMode) return;

      // Cleanly teardown first-person or drone state before switching to orthographic 2D plan
      if (this.currentCameraMode === 'first_person') {
        this.volumetricSunbeamSystem?.hideAll();
        useUIStore.getState().setFacadeRenovationBuildingId(null);
        if (this.firstPersonController.citizenFollowTripKey) {
          this.firstPersonController.stopCitizenFollow();
          useUIStore.getState().setCitizenFollowState(null);
        }
        this.cameraController.target.copy(this.firstPersonController.position);
        this.cameraController.target.y = 0;
        this.firstPersonController.exit();
        this.cameraController.enabled = true;
      } else if (this.currentCameraMode === 'cinematic_drone') {
        this.cinematicDroneController.stopTour();
        this.cameraController.setDroneMode(false);
        this.cameraController.enabled = true;
      }

      if (this.currentCameraMode !== '2d') {
        this.previousCameraMode =
          this.currentCameraMode === 'first_person' || this.currentCameraMode === 'cinematic_drone'
            ? this.currentCameraMode
            : 'orbit';
      }

      this.set2DPlanMode(true);
      this.currentCameraMode = '2d';
      this.lotManager?.setFirstPersonMode(false);
      this.cameraController.enabled = true;
      if (this.onCameraModeChanged) this.onCameraModeChanged('2d');

      const indoorId2D = this.firstPersonController ? this.firstPersonController.getInsideBuildingId() : null;
      const viewportBounds2D = this.compute2DViewportBounds();
      this.buildingManager.updateLOD(
        this.cameraController.camera.position,
        '2d',
        true,
        this.isSubsurfaceLensActive,
        60,
        this.currentQuality,
        indoorId2D,
        this.active2DFloorIndex,
        55.0,
        false,
        viewportBounds2D
      );
      return;
    } else if (this.is2DPlanMode || this.currentCameraMode === '2d') {
      this.set2DPlanMode(false);
    }

    if (this.currentCameraMode === mode) return;

    // Teardown previous mode
    const wasImmersive = this.currentCameraMode === 'first_person' || this.currentCameraMode === 'cinematic_drone';
    if (this.currentCameraMode === 'first_person') {
      this.volumetricSunbeamSystem?.hideAll();
      useUIStore.getState().setFacadeRenovationBuildingId(null);
      if (this.firstPersonController.citizenFollowTripKey) {
        this.firstPersonController.stopCitizenFollow();
        useUIStore.getState().setCitizenFollowState(null);
      }
      this.cameraController.target.copy(this.firstPersonController.position);
      this.cameraController.target.y = 0;
      this.cameraController.focusAt(this.cameraController.target);
      this.cameraController.enabled = true;
      this.firstPersonController.exit();
    } else if (this.currentCameraMode === 'cinematic_drone') {
      this.cinematicDroneController.stopTour();
      this.cameraController.setDroneMode(false);
    }

    this.currentCameraMode = mode;
    this.lightingSystem?.setCameraAnchoredShadowMode(mode, this.terrain?.size || 400);
    this.lotManager?.setFirstPersonMode(mode === 'first_person');
    const isNowImmersive = mode === 'first_person' || mode === 'cinematic_drone';
    if (!wasImmersive && isNowImmersive) {
      this.gridVisibleBeforeImmersive = this.gridSystem.isVisible;
      this.gridSystem.setVisible(false);
    } else if (wasImmersive && !isNowImmersive) {
      this.gridSystem.setVisible(this.gridVisibleBeforeImmersive);
    }
    this.raycastManager.setCursorVisible(!isNowImmersive);
    if (isNowImmersive) {
      this.spatialHighlighter?.hideHover();
      this.lotManager?.updateVisibility('select', false, null);
    } else {
      this.lotManager?.updateVisibility(this.activeToolName, useUIStore.getState().showLotOverlays);
    }

    // Setup new mode
    if (mode === 'first_person') {
      this.buildingManager.selectBuilding(null);
      this.lotManager.selectLot(null);
      this.roadManager.selectEdge(null);
      if (this.onSelectionChanged) this.onSelectionChanged();

      const startPos = this.cameraController.target.clone();
      this.cameraController.enabled = false;
      this.firstPersonController.enter(startPos, this.cameraController.azimuth + Math.PI);
    } else if (mode === 'cinematic_drone') {
      this.cameraController.setDroneMode(true);
    } else {
      // Orbit: maintain smooth vantage without snapping back to (0,0,0)
      if (this.cameraController.isDroneMode) {
        this.cameraController.setDroneMode(false);
      }
      if (this.cameraController.isWalkMode) {
        this.cameraController.setWalkMode(false);
      }
    }

    if (this.onCameraModeChanged) {
      this.onCameraModeChanged(this.currentCameraMode);
    }

    // Tahap 1: Instantly sync LOD & exterior detail on camera mode change
    const isSection = this.sectionCutManager ? this.sectionCutManager.currentMode !== 'none' : false;
    const indoorId = this.firstPersonController ? this.firstPersonController.getInsideBuildingId() : null;
    this.buildingManager.updateLOD(
      this.cameraController.camera.position,
      this.currentCameraMode,
      isSection,
      this.isSubsurfaceLensActive,
      60,
      this.currentQuality,
      indoorId,
      this.active2DFloorIndex
    );
    if (this.landscapeManager) {
      if (this.currentCameraMode !== 'first_person') {
        this.landscapeManager.setOrbitFullDetailMode();
      }
    }
  }

  public start(): void {
    if (this.isRunning) return;
    this.isRunning = true;
    this.clock.start();
    this.loop();
  }

  public stop(): void {
    this.isRunning = false;
    if (this.animationFrameId !== null) {
      cancelAnimationFrame(this.animationFrameId);
      this.animationFrameId = null;
    }
  }

  public setFpsCap(cap: FpsCapOption): void {
    this.fpsCap = normalizeFpsCapOption(cap);
    this.lastRenderedFrameMs = 0;
  }

  public getFpsCap(): FpsCapOption {
    return this.fpsCap;
  }

  /**
   * Resolves whether real-time water / flood surfaces are actively visible in 3D
   * and returns the optimal mirror plane Y height for PlanarReflectionPass.
   */
  public resolveActivePlanarWaterContext(): { hasWater: boolean; waterLevelY: number } {
    if (this.is2DPlanMode || this.cameraController.isOrthographic) {
      return { hasWater: false, waterLevelY: -0.45 };
    }

    const activeCamPos = this.cameraController.activeCamera.position;

    // 1. Active deep reflective flood puddles (highest priority when urban floodwater is present)
    if (this.floodSimulationSystem?.overlayMesh?.visible) {
      const tel = this.floodSimulationSystem.getTelemetry();
      if (tel.floodedAreaM2 >= 2 && tel.maxFloodDepthM >= 0.03) {
        return {
          hasWater: true,
          waterLevelY: this.floodSimulationSystem.getAverageFloodSurfaceY(),
        };
      }
    }

    // 2. Elevated Caldera Lake or Crater Lake basins
    const lakes = (this.terrain as any)?.lakeBasins as
      | Array<{ x: number; z: number; radius: number; waterLevelY: number }>
      | undefined;
    if (Array.isArray(lakes) && lakes.length > 0) {
      let bestLake = lakes[0];
      let bestDistSq = Infinity;
      for (let i = 0; i < lakes.length; i++) {
        const lk = lakes[i];
        const dSq = (lk.x - activeCamPos.x) ** 2 + (lk.z - activeCamPos.z) ** 2;
        if (dSq < bestDistSq) {
          bestDistSq = dSq;
          bestLake = lk;
        }
      }
      return {
        hasWater: true,
        waterLevelY: Number.isFinite(bestLake.waterLevelY) ? bestLake.waterLevelY : -0.45,
      };
    }

    // 3. Active river network (resolve actual nearest river water elevation for elevated/hillside rivers!)
    const hasRivers = Boolean(this.riverManager && this.riverManager.segments.size > 0);
    if (hasRivers && this.riverManager) {
      let bestDistSq = Infinity;
      let bestRiverY = this.terrain?.waterMesh ? this.terrain.waterMesh.position.y : -0.45;
      for (const segGrp of this.riverManager.segmentMeshes.values()) {
        const rw = segGrp.getObjectByName('RiverWater') as THREE.Mesh | undefined;
        if (!rw || !rw.geometry) continue;
        if (!rw.geometry.boundingBox) rw.geometry.computeBoundingBox();
        const bb = rw.geometry.boundingBox;
        if (!bb) continue;
        const cx = (bb.min.x + bb.max.x) * 0.5;
        const cz = (bb.min.z + bb.max.z) * 0.5;
        const dSq = (cx - activeCamPos.x) ** 2 + (cz - activeCamPos.z) ** 2;
        if (dSq < bestDistSq) {
          bestDistSq = dSq;
          bestRiverY = bb.max.y;
        }
      }
      return {
        hasWater: true,
        waterLevelY: Number.isFinite(bestRiverY) ? bestRiverY : -0.45,
      };
    }

    // 4. Coastal/island/archipelago/caldera geography with exposed sea plane
    const geoPreset = this.terrain?.activeGeographicPreset ?? 'mainland';
    const hasCoastalSea = geoPreset !== 'mainland' && geoPreset !== 'mountain_valley';

    if (hasCoastalSea) {
      return {
        hasWater: true,
        waterLevelY: this.terrain?.waterMesh ? this.terrain.waterMesh.position.y : -0.45,
      };
    }

    return { hasWater: false, waterLevelY: -0.45 };
  }

  private loop = (): void => {
    if (!this.isRunning) return;

    this.animationFrameId = requestAnimationFrame(this.loop);

    // Avoid redundant unbatched WebGL renders while preloadAndWarmupWorld is batching & compiling shaders
    if (this._isPreloadWarmupActive) return;

    const now = performance.now();

    // Configurable FPS Cap pacing (60 / 120 / 144 / Unlimited=0) with 0.75ms vsync jitter tolerance
    if (this.fpsCap > 0) {
      const minIntervalMs = 1000 / this.fpsCap;
      if (this.lastRenderedFrameMs > 0 && now - this.lastRenderedFrameMs < minIntervalMs - 0.75) {
        return;
      }
    }
    this.lastRenderedFrameMs = now;

    // Low power mode when secondary canvas is active (e.g. custom building studio)
    if (this.isLowPowerMode && this.frameCount % 4 !== 0) {
      this.frameCount++;
      return;
    }

    const rawDelta = this.clock.getDelta();
    const safeDt = Math.min(rawDelta, 0.05);
    const deltaTime = safeDt;

    // FPS
    this.frameCount++;
    if (now - this.lastFpsUpdateTime >= 500) {
      this.currentFps = Math.round((this.frameCount * 1000) / (now - this.lastFpsUpdateTime));
      this.frameCount = 0;
      this.lastFpsUpdateTime = now;
      if (this.onFpsUpdate) this.onFpsUpdate(this.currentFps);
    }

    // Camera, Audio & Raycast
    if (this.currentCameraMode === 'first_person') {
      this.firstPersonController.update(deltaTime);
      InteriorInteractiveSystem.getInstance().update(
        deltaTime,
        this.cameraController.camera.position,
        true,
        undefined,
        undefined,
        false
      );
      if (useUIStore.getState().currentScreen === 'game') {
        const hostId = this.firstPersonController.getInsideBuildingId();
        const hostBld = hostId ? this.buildingManager.getBuilding(hostId) : undefined;
        // Arscity v9.0 Gate 2: Volumetric Indoor Sunbeams & live neighbor shadow occlusion (Floors 1-3)
        this.volumetricSunbeamSystem?.update({
          dtSec: deltaTime,
          insideBuildingId: hostId,
          currentFloor: this.firstPersonController.currentFloor,
          buildingManager: this.buildingManager,
          solarCoords: this.lightingSystem.currentSolarCoords,
          weather: this.weatherSystem.currentWeather,
        });
        // Couple SpatialAudio lowpassFilter & attenuation to live door open/closed state & roadside trees (throttled ~180ms or immediate on door/room transition)
        const iis = InteriorInteractiveSystem.getInstance();
        const doorOpenFactor = hostId ? iis.getBuildingDoorOpenFactor(hostId) : 0;
        const windowOpenFactor = hostId ? iis.getBuildingWindowOpenFactor(hostId) : 0;
        const doorBucket = Math.round(doorOpenFactor * 20);
        this.fpAcousticCacheAccumS += deltaTime;
        if (
          this.fpAcousticCacheAccumS >= 0.18 ||
          this.fpAcousticCacheHostId !== hostId ||
          this.fpAcousticCacheDoorBucket !== doorBucket
        ) {
          this.fpAcousticCacheAccumS = 0;
          this.fpAcousticCacheHostId = hostId;
          this.fpAcousticCacheDoorBucket = doorBucket;
          if (hostBld) {
            const acRep = acousticAnalyzer.evaluateBuilding(
              hostBld,
              this.roadManager,
              this.landscapeManager,
              this.buildingManager,
              this.lotManager
            );
            this.fpAcousticCacheTreeDba = acRep.treeBufferDba;
            this.fpAcousticCacheIndoorDba = acRep.indoorNoiseDba;
            this.fpAcousticCacheOutdoorDba = acRep.receivedNoiseDba;
          } else {
            const ptAc = acousticAnalyzer.evaluatePointNoiseDba(
              this.cameraController.camera.position.x,
              this.cameraController.camera.position.z,
              this.roadManager,
              this.landscapeManager,
              this.buildingManager
            );
            this.fpAcousticCacheTreeDba = ptAc.treeBufferDba;
            this.fpAcousticCacheOutdoorDba = ptAc.outdoorDba;
            this.fpAcousticCacheIndoorDba = ptAc.outdoorDba;
          }
        }
        spatialAudio.update(
          this.cameraController.camera.position,
          this.weatherSystem.currentWeather,
          this.firstPersonController.isUnderRoof,
          hostBld?.roofMaterial,
          {
            doorOpenFactor,
            windowOpenFactor,
            treeBufferDba: this.fpAcousticCacheTreeDba,
            indoorDba: this.fpAcousticCacheIndoorDba,
            outdoorDba: this.fpAcousticCacheOutdoorDba,
          }
        );
      }
    } else if (this.currentCameraMode === 'cinematic_drone') {
      this.volumetricSunbeamSystem?.hideAll();
      InteriorInteractiveSystem.getInstance().update(
        deltaTime,
        this.cameraController.camera.position,
        false
      );
      if (this.cinematicDroneController.isActive) {
        this.cinematicDroneController.update(deltaTime);
      } else {
        this.cameraController.update(deltaTime);
      }
      if (useUIStore.getState().currentScreen === 'game') {
        spatialAudio.update(
          this.cameraController.camera.position,
          this.weatherSystem.currentWeather,
          false
        );
      }
    } else {
      this.cameraController.update(deltaTime);
      InteriorInteractiveSystem.getInstance().update(
        deltaTime,
        this.cameraController.activeCamera.position,
        false
      );
      if (useUIStore.getState().currentScreen === 'game') {
        spatialAudio.update(
          this.cameraController.camera.position,
          this.weatherSystem.currentWeather,
          false
        );
      }
    }
    const activeCam = this.cameraController.activeCamera;
    this.raycastManager.setCamera(activeCam);
    if (this.cameraController.isTitleAttractMode) {
      this.raycastManager.setCursorVisible(false);
    } else {
      const ptrGen = this.raycastManager.pointerGeneration ?? 0;
      const camMovedGround =
        activeCam.position.distanceToSquared(this._lastGroundRayCamPos) > 1e-6 ||
        Math.abs(1 - Math.abs(activeCam.quaternion.dot(this._lastGroundRayCamQuat))) > 1e-6;
      if (
        ptrGen !== this._lastGroundRayPtrGen ||
        camMovedGround ||
        this.activeToolName === 'terraform' ||
        this.activeToolName === 'river'
      ) {
        this._lastGroundRayPtrGen = ptrGen;
        this._lastGroundRayCamPos.copy(activeCam.position);
        this._lastGroundRayCamQuat.copy(activeCam.quaternion);
        this.raycastManager.update();
      }
    }

    // Tools
    if (this.activeToolName === 'road') {
      if (this.isRailMode) {
        this.railTool.update();
      } else {
        this.roadTool.update();
      }
    } else if (this.activeToolName === 'build') {
      if (this.footprintTool.isDrawing) {
        this.footprintTool.update();
      } else {
        this.buildingTool.update();
      }
    } else if (this.activeToolName === 'zone') {
      this.zoneTool.update();
    } else if (this.activeToolName === 'nature' || this.activeToolName === 'landscape') {
      this.landscapeTool.update();
    } else if (this.activeToolName === 'river') {
      this.riverTool.update();
    } else if (this.activeToolName === 'terraform') {
      this.terraformTool.update();
    } else if (this.activeToolName === 'demolish') {
      this.demolishTool.update();
    } else if (this.activeToolName === 'analyze') {
      if (this.measurementTool.isActive) {
        this.measurementTool.update();
      }
    }

    // River wave flow animation
    this.riverManager.updateWaterAnimation(deltaTime);

    // Ventilation simulation particles
    if (this.ventilationAnalyzer.isWindActive) {
      this.ventilationAnalyzer.update(deltaTime);
    }

    // Spring & Construction animations & Interactive 3D Handles
    this.springAnimator.update();
    this.constructionAnimator.update(deltaTime);

    // Tahap 1: Smart Hybrid Distance Rendering in First-Person Mode (100% Exterior, <55m Interior/Furniture, <20m Unculled Frustum)
    const isFirstPerson = this.currentCameraMode === 'first_person';
    const indoorId = this.firstPersonController ? this.firstPersonController.getInsideBuildingId() : null;
    const isFpXRay = Boolean(this.firstPersonController?.fpGhostWalkXRay);

    if (isFirstPerson) {
      this.buildingManager.updateSpatialLOD(
        this.cameraController.camera.position,
        true,
        indoorId,
        false,
        isFpXRay
      );
      if (this.landscapeManager) {
        const hostBuilding = indoorId ? this.buildingManager.getBuilding(indoorId) : null;
        this.landscapeManager.updateSpatialLOD(
          this.cameraController.camera.position,
          indoorId,
          hostBuilding ? hostBuilding.position : null,
          'first_person'
        );
      }
    } else {
      if (this.landscapeManager) {
        this.landscapeManager.setOrbitFullDetailMode();
      }
    }

    // Smart Hierarchical LOD (executed every 6 frames)
    this.lodFrameCount++;
    if (this.lodFrameCount % 6 === 0) {
      const isSection = this.sectionCutManager.currentMode !== 'none';
      const preset = GRAPHICS_PRESETS[this.currentQuality];
      const cutoff = preset ? Math.min(preset.propDrawDistance, 60) : 60;
      const orthoBounds = this.is2DPlanMode ? this.compute2DViewportBounds() : null;
      if (this.is2DPlanMode && this.floorPlanAnnotationOverlay) {
        this.floorPlanAnnotationOverlay.updateViewportCulling(orthoBounds);
      }
      this.buildingManager.updateLOD(
        this.cameraController.camera.position,
        this.currentCameraMode,
        isSection,
        this.isSubsurfaceLensActive,
        cutoff,
        this.currentQuality,
        indoorId,
        this.active2DFloorIndex,
        55.0,
        isFpXRay,
        orthoBounds
      );
      if (this.onLODZoneCountsChanged) {
        const counts = this.getLODZoneCounts();
        const lodKey = `${counts.zone0}|${counts.zone1}|${counts.zone2}|${counts.totalBuildings}|${counts.totalLandscape ?? 0}`;
        if (lodKey !== this.lastEmittedLodKey) {
          this.lastEmittedLodKey = lodKey;
          this.onLODZoneCountsChanged(counts);
        }
      }
    }

    this.buildingGizmoManager.setCamera(this.cameraController.activeCamera);
    this.buildingGizmoManager.update();
    if (this.sunPathVisualizer.isVisible) {
      this.sunPathVisualizer.updateTime(this.lightingSystem.currentHour, this.lightingSystem);
    }

    if (this.sectionCutManager.currentMode === 'floor_plan') {
      this.sectionCutManager.updateCenter(this.cameraController.target);
    }

    // 3D Selection & Hover Outline Ring (Dirty-gated: only raycast when pointer, camera, or scene counts changed)
    if (
      this.activeToolName === 'select' &&
      !this.buildingGizmoManager.liveGizmoTelemetry.active &&
      !this.cameraController.isTitleAttractMode
    ) {
      const hoverCam = this.cameraController.activeCamera;
      const hoverPtrGen = this.raycastManager.pointerGeneration ?? 0;
      const showLotOverlays = useUIStore.getState().showLotOverlays;
      const bldCount = this.buildingManager.buildings.size;
      const lotCount = this.lotManager.lots.size;
      const hoverCamMoved =
        hoverCam.position.distanceToSquared(this._lastHoverCamPos) > 1e-6 ||
        Math.abs(1 - Math.abs(hoverCam.quaternion.dot(this._lastHoverCamQuat))) > 1e-6;

      if (
        hoverPtrGen !== this._lastHoverPtrGen ||
        hoverCamMoved ||
        this._lastHoverTool !== this.activeToolName ||
        this._lastHoverBldCount !== bldCount ||
        this._lastHoverLotCount !== lotCount ||
        this._lastHoverLotOverlay !== showLotOverlays
      ) {
        this._lastHoverPtrGen = hoverPtrGen;
        this._lastHoverCamPos.copy(hoverCam.position);
        this._lastHoverCamQuat.copy(hoverCam.quaternion);
        this._lastHoverTool = this.activeToolName;
        this._lastHoverBldCount = bldCount;
        this._lastHoverLotCount = lotCount;
        this._lastHoverLotOverlay = showLotOverlays;
        this.hoverRaycastEvaluations++;

        const bldHits = this.raycastManager.raycastObjects([this.buildingManager.masterGroup]);
        if (bldHits.length > 0) {
          const hitGrp = this.buildingManager.resolveBuildingGroupFromHit(bldHits[0]);
          if (hitGrp) {
            this.spatialHighlighter.showHoverAt(hitGrp.position, 4.0, 0xfd6e8e);
          }
          this.lotManager.updateVisibility(this.activeToolName, showLotOverlays, null);
        } else {
          this.spatialHighlighter.hideHover();
          const lotHits = this.raycastManager.raycastObjects([this.lotManager.masterGroup]);
          let hoveredLotId: string | null = null;
          if (lotHits.length > 0) {
            let currLot: THREE.Object3D | null = lotHits[0].object;
            while (currLot && currLot !== this.lotManager.masterGroup) {
              if (currLot.userData?.lotId) {
                hoveredLotId = currLot.userData.lotId;
                break;
              }
              currLot = currLot.parent;
            }
          }
          this.lotManager.updateVisibility(this.activeToolName, showLotOverlays, hoveredLotId);
        }
      }
    } else {
      this._lastHoverPtrGen = -1;
      this.spatialHighlighter.hideHover();
      if (this.cameraController.isTitleAttractMode) {
        this.lotManager.updateVisibility('select', false, null);
      }
      if (this.currentCameraMode === 'first_person' || this.currentCameraMode === 'cinematic_drone') {
        this.raycastManager.setCursorVisible(false);
      }
    }

    // Lighting, Weather & Vegetation Wind (track player position in First-Person mode so shadows follow avatar)
    const shadowFocusTarget =
      this.currentCameraMode === 'first_person' && this.firstPersonController
        ? this.firstPersonController.position
        : this.cameraController.target;
    this.lightingSystem.updateCameraAnchoredShadow(
      shadowFocusTarget,
      this.currentCameraMode,
      this.terrain?.size || 400,
      this.isUIInteractionActive
    );
    this.lightingSystem.updateStarDome(this.cameraController.activeCamera);
    this.lightingSystem.updateStreetPointLights(this.cameraController.activeCamera.position, this.roadManager);
    if (this.lightingSystem.currentNightGlowFactor > 0.01 && this.buildingManager) {
      this.facadeUplightRefreshAccumS += deltaTime;
      if (this.facadeUplightRefreshAccumS >= 0.35) {
        this.facadeUplightRefreshAccumS = 0;
        this.lightingSystem.updateFacadeUplights(
          this.buildingManager.getLandmarkPositions(),
          this.cameraController.activeCamera.position
        );
      }
    }
    const rainOccluders: RainBuildingOccluder[] = [];
    if (this.weatherSystem.currentWeather === 'rain' && this.buildingManager?.buildings?.size > 0) {
      for (const b of this.buildingManager.buildings.values()) {
        if (!b?.position) continue;
        const rot = -(b.rotationY || 0);
        const totalH = (b.floorCount || 1) * (b.floorHeight || 3.4) + 1.2;
        rainOccluders.push({
          cx: b.position.x,
          cz: b.position.z,
          halfW: (b.width || 10) * 0.5,
          halfL: (b.length || 10) * 0.5,
          cosNegRot: Math.cos(rot),
          sinNegRot: Math.sin(rot),
          roofTopY: b.position.y + totalH,
          baseY: b.position.y,
        });
      }
    }
    this.weatherSystem.update(deltaTime, this.cameraController.camera.position, rainOccluders);
    this.lightingSystem.updateSky(
      deltaTime,
      this.weatherSystem.getWindStrength(),
      this.weatherSystem.getWetnessFactor()
    );
    const curWetness = this.weatherSystem.wetnessFactor;
    if (
      Math.abs(curWetness - this.lastWetnessPuddleSync) > 0.02 ||
      (curWetness === 0 && this.lastWetnessPuddleSync !== 0) ||
      (curWetness === 1 && this.lastWetnessPuddleSync !== 1)
    ) {
      this.lastWetnessPuddleSync = curWetness;
      RoadMaterialHelper.applyWetWeatherState(curWetness);
      this.lotManager?.updateRainPuddles(curWetness, this.landscapeManager);
      this.ambientTrafficSystem?.setWetness(curWetness);
      this.ambientPedestrianSystem?.setWetness(curWetness);
    }
    const baseWindStr = this.weatherSystem.getWindStrength();
    const coupledWindStr = this.venturiWindCorridorSystem
      ? this.venturiWindCorridorSystem.getCoupledWindShaderStrength(baseWindStr, activeCam.position)
      : baseWindStr;
    updateWindTime(deltaTime, coupledWindStr, {
      rainIntensity: curWetness,
      sunDirection: this.lightingSystem?.sunLight?.position,
      nightFactor: this.lightingSystem?.currentNightGlowFactor ?? 0,
    });
    this.venturiWindCorridorSystem?.update(deltaTime, baseWindStr, activeCam.position);
    const matLib = MaterialLibrary.getInstance();
    matLib.updateWaterTime(deltaTime);
    matLib.flushTextureUploadQueue(MaterialLibrary.MAX_TEXTURE_UPLOADS_PER_FRAME);
    if (this.trafficSignalSystem) {
      this.trafficSignalSystem.update(deltaTime, this.wasmCore);
    }
    this.ambientTrafficSystem?.update(deltaTime);
    this.ambientCyclistSystem?.update(deltaTime);

    // Update unified parking lot entry gate barriers (0 -> 78 deg when AI or player [F] vehicle < 5.5m)
    if (this.lotManager && this.lotManager.parkingGateBarriers.size > 0) {
      const vCoords = this._parkingGateVehicleScratch;
      vCoords.length = 0;
      const trafficAgents = this.ambientTrafficSystem?.agents;
      if (trafficAgents) {
        for (let i = 0; i < trafficAgents.length; i++) {
          const p = trafficAgents[i].position;
          vCoords.push({ x: p.x, z: p.z });
        }
      }
      const fp = this.firstPersonController;
      if (fp?.isDrivingMode && fp.activeVehiclePhysics) {
        vCoords.push({
          x: fp.activeVehiclePhysics.position.x,
          z: fp.activeVehiclePhysics.position.z,
        });
      }
      this.lotManager.updateParkingGates(deltaTime, vCoords);
    }

    if (this.ambientTrafficSystem && this.ambientPedestrianSystem) {
      this.ambientPedestrianSystem.setSignalClock(this.ambientTrafficSystem.getSignalClock());
    }
    this.brtTransitManager?.update(
      deltaTime,
      this.lightingSystem?.currentHour ?? 12.0,
      this.weatherSystem?.currentWeather === 'rain'
    );
    this.railTransitSystem?.update(deltaTime);
    if (this.followingTrainId && this.currentCameraMode === 'orbit') {
      const pose = this.railTransitSystem?.getTrainCameraPose(this.followingTrainId, 'chase');
      if (pose && this.railTransitSystem?.enabled) {
        this.cameraController.target.lerp(pose.lookAt.clone().lerp(pose.position, 0.72), Math.min(1, deltaTime * 5.0));
      } else {
        this.stopFollowingTrain();
      }
    }
    if (
      this.citizenTripManager?.followingTripKey &&
      (this.currentCameraMode === 'orbit' || this.currentCameraMode === '2d')
    ) {
      const livePos = this.citizenTripManager.getLiveAgentPosition(this.citizenTripManager.followingTripKey);
      if (livePos) {
        this.cameraController.target.lerp(livePos, Math.min(1, deltaTime * 6.5));
      } else {
        this.citizenTripManager.stopFollowing();
      }
    }
    this.ambientPedestrianSystem?.update(deltaTime, activeCam.position);
    this.indoorNpcSystem?.update(deltaTime, activeCam.position, this.lightingSystem?.currentHour ?? 12.0);
    this.marineAndSkyEcosystem?.update(deltaTime);
    this.floodSimulationSystem?.update(deltaTime, this.weatherSystem.currentWeather, curWetness);
    if (this.floodSimulationSystem) {
      this.floodReflectionClockS += deltaTime;
      const skyU = this.lightingSystem.getSkyDomeUniforms();
      const skyTop = (skyU?.uZenithColor?.value as THREE.Color | undefined) ?? this._floodSkyTopScratch.setHex(0x5da9e9);
      const skyHor = (skyU?.uHorizonColor?.value as THREE.Color | undefined) ?? this._floodSkyHorScratch.setHex(0xd3effa);
      const nightFac = this.lightingSystem.currentNightGlowFactor;
      const lampList = this._floodLampAnchorsScratch;
      // Pick the 8 ACTUAL nearest roadside streetlights around the camera / target so nighttime puddle reflections match real streetlamps!
      const focusX = this.currentCameraMode === 'orbit' ? this.cameraController.target.x : activeCam.position.x;
      const focusZ = this.currentCameraMode === 'orbit' ? this.cameraController.target.z : activeCam.position.z;
      let lampCount = RoadPropPlacer.getNearestStreetLights(focusX, focusZ, 8, lampList);
      if (lampCount < 8 && this.buildingManager.buildings.size > 0) {
        const landmarks = this.buildingManager.getLandmarkPositions();
        for (let li = 0; li < landmarks.length && lampCount < 8; li++) {
          const lp = landmarks[li].position;
          lampList[lampCount++].set(lp.x, lp.y + 4.5, lp.z);
        }
      }
      if (lampCount < 8 && this.roadManager?.graph?.nodes) {
        for (const nd of this.roadManager.graph.nodes.values()) {
          if (lampCount >= 8) break;
          lampList[lampCount++].set(nd.position.x, nd.position.y + 5.2, nd.position.z);
        }
      }
      const qNum = this.currentQuality === 'low' ? 0 : this.currentQuality === 'medium' ? 1 : 2;
      this.floodSimulationSystem.setReflectionEnvironment({
        timeSec: this.floodReflectionClockS,
        skyTopColor: skyTop,
        skyHorizonColor: skyHor,
        sunDirection: this.lightingSystem.currentSolarCoords.direction,
        nightFactor: nightFac,
        rainIntensity: this.weatherSystem.currentWeather === 'rain' ? Math.max(0.75, curWetness) : curWetness * 0.25,
        lampPositions: lampList.slice(0, lampCount),
        qualityLevel: qNum,
      });
    }
    this.splashParticlePool?.update(deltaTime, this.lightingSystem?.currentNightGlowFactor ?? 0);
    this.chronoUrbanismSystem?.update(
      deltaTime,
      this.lightingSystem?.currentHour ?? 12.0,
      this.weatherSystem.currentWeather
    );

    if (this.subsurfaceUtilityManager) {
      const buildingCount = this.buildingManager.buildings.size;
      this.utilitySolarAccumS += deltaTime;
      if (this.utilitySolarAccumS >= 0.5 || buildingCount !== this.lastUtilityBuildingCount) {
        this.utilitySolarAccumS = 0;
        this.lastUtilityBuildingCount = buildingCount;
        let solarCount = 0;
        for (const b of this.buildingManager.buildings.values()) {
          if (b.hasSolarPV) solarCount++;
        }
        this.cachedSolarBuildingCount = solarCount;
      }
      this.subsurfaceUtilityManager.update(deltaTime, {
        buildingCount,
        solarBuildingCount: this.cachedSolarBuildingCount,
        rainIntensity: this.weatherSystem.currentWeather === 'rain' ? Math.max(0.5, curWetness) : curWetness * 0.4,
        floodedAreaM2: this.floodSimulationSystem?.getTelemetry()?.floodedAreaM2 ?? 0,
        hour: this.lightingSystem?.currentHour ?? 12.0,
      });
    }

    this.shadeSyncAccumS += deltaTime;
    if (this.shadeSyncAccumS >= 3.0) {
      this.shadeSyncAccumS = 0;
      const greenRatioPct = this.calculateGreenRatioPercent();
      const hourNow = this.lightingSystem?.currentHour ?? 12.0;
      const middayBump = hourNow >= 11.0 && hourNow <= 15.0 ? 4.2 : hourNow >= 8.5 && hourNow <= 17.0 ? 2.0 : -2.5;
      const estimatedTempC = 30.8 + middayBump - (greenRatioPct / 100) * 5.2 - curWetness * 3.8;
      this.ambientPedestrianSystem?.syncShadeSources(this.landscapeManager);
      this.ambientPedestrianSystem?.setDistrictMicroclimate(estimatedTempC, greenRatioPct);
    }

    if (this.dataOverlayManager && this.dataOverlayManager.getActiveLens() !== 'none') {
      this.dataOverlayRefreshAccumS += deltaTime;
      if (this.dataOverlayRefreshAccumS >= 2.0) {
        this.dataOverlayRefreshAccumS = 0;
        this.refreshDataOverlay();
      }
    }

    if (this.cityPulseAdvisor && this.gameMode === 'simulation') {
      this.cityPulseAccumS += deltaTime;
      if (this.cityPulseAccumS >= 1.0) {
        const pulseDt = this.cityPulseAccumS;
        this.cityPulseAccumS = 0;
        const floodTelemetry = this.floodSimulationSystem?.getTelemetry();
        const bldCount = this.buildingManager?.buildings?.size ?? 0;
        const greenRatioPct = this.calculateGreenRatioPercent();
        const hourNow = this.lightingSystem.currentHour;
        const middayBump = hourNow >= 11.0 && hourNow <= 15.0 ? 4.2 : hourNow >= 8.5 && hourNow <= 17.0 ? 2.0 : -2.5;
        const ambientTempC = 30.8 + middayBump - (greenRatioPct / 100) * 5.2 - curWetness * 3.8;

        // Detect stopped-vehicle intersection congestion & focus point
        let stoppedCount = 0;
        let congestionFocusPos: THREE.Vector3 | undefined;
        const tAgents = this.ambientTrafficSystem?.agents ?? [];
        for (let i = 0; i < tAgents.length; i++) {
          if (tAgents[i].currentSpeed < 0.6) {
            stoppedCount++;
            if (!congestionFocusPos) congestionFocusPos = tAgents[i].position.clone();
          }
        }
        const congestedIntersections = stoppedCount >= 6 ? Math.max(1, Math.floor(stoppedCount / 5)) : 0;

        // Detect parking occupancy summary & focus point
        const parkSummary = this.lotManager?.getParkingOccupancySummary(hourNow);
        let firstBuildingPos: THREE.Vector3 | undefined;
        for (const b of this.buildingManager.buildings.values()) {
          firstBuildingPos = b.position.clone();
          break;
        }

        const utilTel = this.subsurfaceUtilityManager?.getTelemetry();
        const jhBalance = this.citizenTripManager?.getJobsHousingBalance();
        const pulse = this.cityPulseAdvisor.tick(pulseDt, {
          hour: hourNow,
          wetnessFactor: curWetness,
          floodedAreaM2: floodTelemetry?.floodedAreaM2 ?? 0,
          floodedBuildingCount: floodTelemetry?.floodedBuildingCount ?? 0,
          buildingCount: bldCount,
          greenRatioPercent: greenRatioPct,
          trafficPhaseLabel: this.ambientTrafficSystem?.dailyActivityProfile?.phaseLabel ?? 'Siang Plaza',
          isRushHour: Boolean(this.ambientTrafficSystem?.dailyActivityProfile?.isRushHour),
          sampleFocusPos: firstBuildingPos,
          congestedIntersections,
          stoppedVehicleCount: stoppedCount,
          congestionFocusPos,
          ambientTempC,
          heatFocusPos: firstBuildingPos,
          floodFocusPos: firstBuildingPos,
          parkingOccupancyPct: parkSummary?.fullestLotPct ?? 0,
          parkingFocusPos: parkSummary?.fullestLotPos,
          drainageLoadPct: utilTel?.drainage.loadPct ?? 0,
          drainageCapacityTier: utilTel?.drainage.capacityTier ?? 1,
          powerGridLoadPct: utilTel?.power.loadPct ?? 0,
          rooftopSolarEnabled: utilTel?.power.rooftopSolarEnabled ?? false,
          solarGridOffsetPct: utilTel?.power.gridLoadReductionPct ?? 0,
          sustainabilityScore: utilTel?.power.sustainabilityScore ?? 55,
          jobsHousingBalanceScore: jhBalance?.balanceScore ?? 100,
          jobsHousingStatus: jhBalance?.status ?? 'seimbang',
          jobsToHousingRatio: jhBalance?.jobsToHousingRatio ?? 1.0,
          housingUnits: jhBalance?.housingUnits ?? 0,
          jobsCount: jhBalance?.jobsCount ?? 0,
        });
        const nextId = pulse?.id ?? null;
        if (nextId !== this.lastCityPulseId) {
          this.lastCityPulseId = nextId;
          this.onCityPulseChanged?.(pulse);
        }
      }
    }

    this.soundscapeAccumS += deltaTime;
    if (this.soundscapeAccumS >= 0.1) {
      this.soundscapeAccumS = 0;
      const fp = this.firstPersonController;
      const isDriving = Boolean(fp?.isDrivingMode);
      const distanceToWaterM = this.computeCameraDistanceToWaterM(activeCam.position);
      proceduralAudio.updateBiomeSoundscape({
        cameraY: activeCam.position.y,
        geographyPreset: this.terrain?.activeGeographicPreset ?? 'mainland',
        atmospherePreset: this.lightingSystem?.activeAtmospherePreset ?? 'tropical_sunny',
        wetnessFactor: curWetness,
        isDriving,
        vehicleSpeedMs: isDriving ? (fp?.activeVehiclePhysics?.forwardSpeed ?? 0) : 0,
        isScooter: isDriving && fp?.activeVehiclePhysics ? isScooterArchetype(fp.activeVehiclePhysics.archetype) : false,
        distanceToWaterM,
      });
    }

    // Tahap 1: Amortized macro city simulations (max 5 lots/buildings per frame)
    this.thermalComfortEngine.processAmortizedStep(5);
    this.solarAnalyzer.processAmortizedStep(5);

    // Arscity v10.0 Gate 3: Real-Time Planar Mirror Reflection Pass (High/Ultra, 3D only, auto-skipped when dry/no water!)
    const waterCtx = this.resolveActivePlanarWaterContext();
    const nightFacNow = this.lightingSystem?.currentNightGlowFactor ?? 0;
    if (waterCtx.hasWater && this.planarReflectionPass.isEnabled()) {
      const hidden = this._planarHiddenScratch;
      hidden.length = 0;
      if (this.terrain?.waterMesh) hidden.push(this.terrain.waterMesh);
      if (this.terrain?.lakeWaterGroup) hidden.push(this.terrain.lakeWaterGroup);
      if (this.riverManager?.masterGroup) {
        this.riverManager.masterGroup.traverse((obj) => {
          if (obj.name === 'RiverWater' || obj.name === 'LakeWaterMesh') {
            hidden.push(obj);
          }
        });
      }
      if (this.floodSimulationSystem?.overlayMesh) hidden.push(this.floodSimulationSystem.overlayMesh);
      if (this.gridSystem?.gridHelper) hidden.push(this.gridSystem.gridHelper);

      const renderedPlanar = this.planarReflectionPass.render({
        renderer: this.renderer,
        scene: this.scene,
        camera: this.cameraController.activeCamera,
        waterLevelY: waterCtx.waterLevelY,
        hiddenObjects: hidden,
        onSyncSkyDome: (cam) => this.lightingSystem.updateStarDome(cam),
      });
      const reflTex = this.planarReflectionPass.getTexture();
      const reflStrength = renderedPlanar ? this.planarReflectionPass.getActiveStrength() : 0.0;
      matLib.setPlanarReflection(reflTex, this.planarReflectionPass.textureMatrix, reflStrength, nightFacNow);
      this.floodSimulationSystem?.setPlanarReflection(reflTex, this.planarReflectionPass.textureMatrix, reflStrength);
    } else {
      this.planarReflectionPass.skipFrame(waterCtx.hasWater ? 'disabled_by_quality' : 'no_active_water');
      matLib.setPlanarReflection(null, this.planarReflectionPass.textureMatrix, 0.0, nightFacNow);
      this.floodSimulationSystem?.setPlanarReflection(null, this.planarReflectionPass.textureMatrix, 0.0);
    }

    // Render: uses PostProcessingManager if enabled in 3D perspective modes, otherwise direct WebGLRenderer (safe & sharp for Orthographic 2D Plan)
    const prevAutoReset = this.renderer.info.autoReset;
    this.renderer.info.autoReset = false;
    this.renderer.info.reset();
    if (this.postProcessingManager.isEnabled() && !this.is2DPlanMode && !this.cameraController.isOrthographic) {
      this.postProcessingManager.update(
        this.cameraController.camera.position,
        this.cameraController.target
      );
      const skyUniforms = this.lightingSystem.getSkyDomeUniforms();
      this.postProcessingManager.updateAtmosphereAndGrading({
        camera: this.cameraController.activeCamera,
        sunDirection: computeTrueSolarDirection(this.lightingSystem.currentSolarCoords),
        sunAltitudeDeg: this.lightingSystem.currentSolarCoords.altitudeDegrees,
        hour: this.lightingSystem.currentHour,
        isOvercastOrRain:
          this.weatherSystem.currentWeather === 'rain' ||
          this.weatherSystem.currentWeather === 'overcast',
        nightFactor: nightFacNow,
        horizonColor: skyUniforms?.uHorizonColor?.value as THREE.Color | undefined,
        mapSize: this.terrain?.size || 400,
      });
      this.postProcessingManager.setCamera(this.cameraController.activeCamera);
      this.postProcessingManager.render();
    } else {
      this.renderer.render(this.scene, this.cameraController.activeCamera);
    }
    this.lastFrameDrawCalls = this.renderer.info.render.calls;
    this.lastFrameTriangles = this.renderer.info.render.triangles;
    this.renderer.info.autoReset = prevAutoReset;
  };

  /**
   * Prioritas Utama Input Sentuhan & Kursor (Low Touch Latency)
   * Mengatur mode interaksi aktif saat pengguna menggeser slider waktu matahari atau slider ukuran bangunan.
   * Menunda perhitungan ulang shadow map 4K dan kalkulasi analisis berat hingga 80ms setelah interaksi selesai (onPointerUp).
   */
  public setUIInteractionActive(active: boolean): void {
    this.isUIInteractionActive = active;
    if (this.uiInteractionDebounceTimer !== null) {
      window.clearTimeout(this.uiInteractionDebounceTimer);
      this.uiInteractionDebounceTimer = null;
    }

    if (!active) {
      // Tunda recalculation shadow map 4K & heavy analysis 80ms setelah jari/kursor dilepas
      this.uiInteractionDebounceTimer = window.setTimeout(() => {
        this.lightingSystem.markShadowsDirty();
        if (this.solarAnalyzer && this.solarAnalyzer.isHeatmapActive) {
          this.solarAnalyzer.setHeatmapVisible(true, this.lightingSystem.currentHour, this.lightingSystem.currentDayOfYear);
        }
        this.uiInteractionDebounceTimer = null;
      }, 80);
    }
  }

  public setTimeOfDay(hour: number, dayOfYear: number = 172): void {
    if (this.sunPathVisualizer && this.sunPathVisualizer.currentDayOfYear !== dayOfYear) {
      this.sunPathVisualizer.rebuildArc(dayOfYear);
    }
    const shadowFocusTarget =
      this.currentCameraMode === 'first_person' && this.firstPersonController
        ? this.firstPersonController.position
        : this.cameraController.target;
    this.lightingSystem.setTime(hour, dayOfYear, shadowFocusTarget, this.isUIInteractionActive);
    this.postProcessingManager.setNightBloomFactor(this.lightingSystem.currentNightGlowFactor);
    this.buildingManager?.refreshNightLighting(this.lightingSystem.currentNightGlowFactor, hour);
    if (this.buildingManager && this.lightingSystem) {
      this.lightingSystem.updateFacadeUplights(
        this.buildingManager.getLandmarkPositions(),
        this.cameraController.camera.position
      );
    }
    this.venturiWindCorridorSystem?.rebuildCorridors(this.buildingManager, this.terrain);
    this.chronoUrbanismSystem?.rebuildForWorld({
      roadManager: this.roadManager,
      buildingManager: this.buildingManager,
      landscapeManager: this.landscapeManager,
      transitSystem: this.transitWalkabilitySystem,
      terrain: this.terrain,
    });
    this.chronoUrbanismSystem?.update(
      0.016,
      this.lightingSystem?.currentHour ?? 12.0,
      this.weatherSystem.currentWeather
    );
    if (this.cityEventManager) {
      this.cityEventManager.updateForHour(hour);
      try {
        useUIStore.setState({
          carFreeDayActive: this.cityEventManager.carFreeDayActive,
          pasarMalamActive: this.cityEventManager.pasarMalamActive,
        });
      } catch {}
    }
    this.ambientTrafficSystem?.setTimeOfDay(hour);
    this.ambientCyclistSystem?.setTimeOfDay(hour);
    this.ambientPedestrianSystem?.setTimeOfDay(hour);
    this.indoorNpcSystem?.setTimeOfDay(hour);
    this.citizenTripManager?.setTimeOfDay(hour);
    this.chronoUrbanismSystem?.update(0.016, hour, this.weatherSystem.currentWeather);
    this.sunPathVisualizer?.updateTime(hour, this.lightingSystem, dayOfYear);
    const occBucket = Math.floor((((hour % 24) + 24) % 24) * 2); // 30-min buckets
    if (occBucket !== this.lastParkingOccupancyBucket) {
      this.lastParkingOccupancyBucket = occBucket;
      this.syncLotParkedVehicles(hour);
    }
    this.refreshDataOverlay();
  }

  public setPresentationMaquetteMode(mode: PresentationMaquetteMode): void {
    this.maquetteModeController?.setMode(mode);
    this.lightingSystem?.markShadowsDirty();
  }

  public calculateGreenRatioPercent(): number {
    const lots = this.lotManager?.lots;
    if (lots && lots.size > 0) {
      let sum = 0;
      let count = 0;
      for (const lot of lots.values()) {
        if (typeof lot.metrics?.kdhPercent === 'number' && Number.isFinite(lot.metrics.kdhPercent)) {
          sum += lot.metrics.kdhPercent;
          count++;
        }
      }
      if (count > 0) return Math.round(sum / count);
    }
    const items = this.landscapeManager?.items?.size ?? 0;
    const blds = Math.max(1, this.buildingManager?.buildings?.size ?? 1);
    return Math.min(80, Math.round((items / (blds * 4)) * 30));
  }

  public syncLotParkedVehicles(hour?: number): void {
    if (!this.ambientTrafficSystem || !this.lotManager) return;
    const effectiveHour = typeof hour === 'number' ? hour : this.lightingSystem?.currentHour;
    const allBuildings = this.buildingManager?.buildings
      ? Array.from(this.buildingManager.buildings.values())
      : undefined;
    this.ambientTrafficSystem.syncLotParkedVehicles(
      this.lotManager.collectParkedVehicleSlots(effectiveHour, allBuildings)
    );
  }

  /**
   * Computes approximate horizontal distance (m) from camera to nearest coastal water,
   * lake basin, or river segment for dynamic surf soundscape fading.
   */
  public computeCameraDistanceToWaterM(camPos: THREE.Vector3): number {
    let minDist = Infinity;
    const terrain = this.terrain;

    // 1. Lake basins
    const lakes = (terrain as any)?.lakeBasins as Array<{ x: number; z: number; radius: number }> | undefined;
    if (Array.isArray(lakes)) {
      for (let i = 0; i < lakes.length; i++) {
        const lk = lakes[i];
        const edgeDist = Math.max(0, Math.hypot(camPos.x - lk.x, camPos.z - lk.z) - (lk.radius || 0));
        if (edgeDist < minDist) minDist = edgeDist;
      }
    }

    // 2. River segments
    const riverSegs = (this.riverManager as any)?.segments as Map<string, { controlPoints?: THREE.Vector3[]; width?: number }> | undefined;
    if (riverSegs && typeof riverSegs.values === 'function') {
      for (const seg of riverSegs.values()) {
        const pts = seg.controlPoints;
        if (!pts || pts.length === 0) continue;
        const halfW = (seg.width || 10) * 0.5;
        for (let i = 0; i < pts.length; i++) {
          const d = Math.max(0, Math.hypot(camPos.x - pts[i].x, camPos.z - pts[i].z) - halfW);
          if (d < minDist) minDist = d;
        }
      }
    }

    // 3. Radial terrain coastline scan (y < 0.25m)
    if (terrain && typeof terrain.getHeightAt === 'function') {
      if (terrain.getHeightAt(camPos.x, camPos.z) < 0.25) {
        return 0;
      }
      const radii = [10, 22, 36, 50];
      for (const r of radii) {
        if (r >= minDist) break;
        for (let s = 0; s < 8; s++) {
          const ang = (s / 8) * Math.PI * 2;
          const sy = terrain.getHeightAt(camPos.x + Math.cos(ang) * r, camPos.z + Math.sin(ang) * r);
          if (sy < 0.25) {
            minDist = Math.min(minDist, r);
            break;
          }
        }
      }
    }

    return Number.isFinite(minDist) ? minDist : 999;
  }

  public async reloadBlenderAssets(): Promise<BlenderAssetStatusSummary> {
    if (this.blenderReloadInFlight) {
      this.blenderReloadQueued = true;
      return this.blenderReloadInFlight;
    }
    const runReload = async (): Promise<BlenderAssetStatusSummary> => {
      let latestSummary: BlenderAssetStatusSummary;
      do {
        this.blenderReloadQueued = false;
        const summary = await blenderAssetManager.reloadAll();
        if (this.isDisposed) return summary;
        await Promise.all([
          this.ambientTrafficSystem?.tryApplyBlenderVehicleOverrides(),
          this.ambientPedestrianSystem?.tryApplyBlenderNpcOverrides(),
          this.landscapeManager?.tryApplyBlenderTreeOverrides(),
          this.landscapeManager?.tryApplyBlenderHeroOverrides(),
          RoadPropPlacer.tryApplyBlenderPropOverrides(this.roadManager?.propBatcher ?? null),
          this.buildingManager?.tryApplyBlenderBuildingOverrides(),
        ]);
        this.brtTransitManager?.refreshVehicleVisuals();
        latestSummary = blenderAssetManager.getStatusSummary() ?? summary;
      } while (this.blenderReloadQueued && !this.isDisposed);
      return latestSummary;
    };

    const promise = runReload().finally(() => {
      this.blenderReloadInFlight = null;
    });
    this.blenderReloadInFlight = promise;
    return promise;
  }

  public syncUrbanV6Systems(): void {
    this.syncLotParkedVehicles();
    this.subsurfaceUtilityManager?.rebuildFromRoadNetwork(this.roadManager, this.terrain);
    this.marineAndSkyEcosystem?.rebuildFromWorld(this.terrain, this.riverManager);
    this.floodSimulationSystem?.syncEnvironment(
      this.terrain,
      this.lotManager,
      this.landscapeManager,
      this.riverManager,
      this.subsurfaceUtilityManager,
      this.buildingManager
    );
    this.transitWalkabilitySystem?.rebuildTransitNetwork(
      this.roadManager,
      this.buildingManager,
      this.lotManager,
      this.terrain
    );
    this.trafficSignalSystem?.rebuildFromGraph(
      this.roadManager?.graph,
      this.terrain,
      this.roadManager?.masterGroup
    );
    this.brtTransitManager?.rebuildFromTransitSystem(
      this.transitWalkabilitySystem,
      this.roadManager,
      this.terrain,
      this.ambientTrafficSystem,
      this.ambientPedestrianSystem
    );
    this.venturiWindCorridorSystem?.rebuildCorridors(this.buildingManager, this.terrain);
    this.chronoUrbanismSystem?.rebuildForWorld({
      roadManager: this.roadManager,
      buildingManager: this.buildingManager,
      landscapeManager: this.landscapeManager,
      transitSystem: this.transitWalkabilitySystem,
      terrain: this.terrain,
    });
    this.chronoUrbanismSystem?.update(
      0.016,
      this.lightingSystem?.currentHour ?? 12.0,
      this.weatherSystem.currentWeather
    );
    if (this.cityEventManager) {
      this.cityEventManager.rebuildForWorld();
      this.cityEventManager.updateForHour(this.lightingSystem?.currentHour ?? 16.25);
      try {
        useUIStore.setState({
          carFreeDayActive: this.cityEventManager.carFreeDayActive,
          pasarMalamActive: this.cityEventManager.pasarMalamActive,
        });
      } catch {}
    }
    if (this.buildingManager && this.lightingSystem) {
      this.buildingManager.refreshNightLighting(
        this.lightingSystem.currentNightGlowFactor,
        this.lightingSystem.currentHour
      );
      this.lightingSystem.updateFacadeUplights(
        this.buildingManager.getLandmarkPositions(),
        this.cameraController.camera.position
      );
    }
  }

  public enterCitizenFollowMode(
    tripKey: string,
    perspective: 'third_person' | 'first_person' = 'third_person'
  ): boolean {
    if (!this.citizenTripManager) return false;
    if (this.citizenTripManager.trips.size === 0) {
      this.citizenTripManager.rebuildTrips();
    }
    const trip = this.citizenTripManager.getTrip(tripKey);
    if (!trip) return false;

    const returnMode: 'orbit' | 'first_person' =
      this.currentCameraMode === 'first_person' ? 'first_person' : 'orbit';
    if (this.currentCameraMode !== 'first_person') {
      this.setCameraMode('first_person');
      try {
        useUIStore.setState({ cameraMode: 'first_person' });
      } catch {}
    }

    const ok = this.firstPersonController.startCitizenFollow(tripKey, perspective, returnMode);
    if (ok) {
      this.citizenTripManager.selectTrip(tripKey);
      // Hide the Orbit ground route polyline during 1:1 follow so it never slices through the citizen's feet!
      this.citizenTripManager.setRouteHighlightVisible(false);
      try {
        useUIStore.getState().setCitizenFollowState(trip, perspective);
      } catch {}
    }
    return ok;
  }

  public exitCitizenFollowMode(): void {
    const returnMode = this.firstPersonController.stopCitizenFollow();
    this.citizenTripManager?.clearSelection();
    this.citizenTripManager?.setRouteHighlightVisible(true);
    try {
      useUIStore.getState().setCitizenFollowState(null);
    } catch {}
    if (returnMode === 'orbit' && this.currentCameraMode === 'first_person') {
      this.setCameraMode('orbit');
      try {
        useUIStore.setState({ cameraMode: 'orbit' });
      } catch {}
    }
  }

  public toggleCitizenFollowPerspective(): 'third_person' | 'first_person' {
    return this.firstPersonController.toggleCitizenFollowPerspective();
  }

  public toggleCarFreeDay(): boolean {
    if (!this.cityEventManager) return false;
    const active = this.cityEventManager.toggleCarFreeDay();
    try {
      useUIStore.setState({ carFreeDayActive: active });
    } catch {}
    return active;
  }

  public togglePasarMalam(): boolean {
    if (!this.cityEventManager) return false;
    const active = this.cityEventManager.togglePasarMalam();
    try {
      useUIStore.setState({ pasarMalamActive: active });
    } catch {}
    return active;
  }

  public setCityEventMode(event: 'car_free_day' | 'pasar_malam', mode: CityEventToggleMode): void {
    if (!this.cityEventManager) return;
    if (event === 'car_free_day') {
      this.cityEventManager.setCarFreeDayMode(mode);
    } else {
      this.cityEventManager.setPasarMalamMode(mode);
    }
    try {
      useUIStore.setState({
        carFreeDayActive: this.cityEventManager.carFreeDayActive,
        pasarMalamActive: this.cityEventManager.pasarMalamActive,
      });
    } catch {}
  }

  public setBrtTransitEnabled(enabled: boolean): void {
    this.brtTransitManager?.setEnabled(enabled, this.transitWalkabilitySystem, this.roadManager);
    try {
      useUIStore.setState({ brtTransitEnabled: enabled });
    } catch {}
  }

  public setPlaceBrtHalteMode(active: boolean): void {
    this.isPlacingBrtHalte = active;
    if (active) {
      this.isRoundaboutMode = false;
      this.isRailMode = false;
      this.railTool.setVisible(false);
    }
    if (active && this.activeToolName !== 'road') {
      this.setActiveTool('road');
    } else if (this.activeToolName === 'road') {
      this.roadTool.setVisible(!active && !this.isRoundaboutMode && !this.isRailMode);
      this.railTool.setVisible(this.isRailMode);
    }
    try {
      useUIStore.setState({
        isPlacingBrtHalte: active,
        ...(active ? { isRoundaboutMode: false, isRailMode: false } : {}),
      });
    } catch {}
  }

  public setRoundaboutMode(active: boolean): void {
    this.isRoundaboutMode = active;
    if (active) {
      this.isPlacingBrtHalte = false;
      this.isRailMode = false;
      this.railTool.setVisible(false);
    }
    if (active && this.activeToolName !== 'road') {
      this.setActiveTool('road');
    } else if (this.activeToolName === 'road') {
      this.roadTool.setVisible(!active && !this.isPlacingBrtHalte && !this.isRailMode);
      this.railTool.setVisible(this.isRailMode);
    }
    try {
      useUIStore.setState({
        isRoundaboutMode: active,
        ...(active ? { isPlacingBrtHalte: false, isRailMode: false } : {}),
      });
    } catch {}
  }

  public convertIntersectionToRoundabout(nodeId: string, forceValue?: boolean): boolean {
    if (!this.roadManager.canConvertToRoundabout(nodeId)) return false;
    const cmd = new ToggleRoundaboutCommand(this, nodeId, forceValue);
    this.executeCommand(cmd);
    return true;
  }

  public convertIntersectionAtPointToRoundabout(worldPos: THREE.Vector3): boolean {
    const candidate = this.roadManager.findNearestRoundaboutCandidate(worldPos, 20.0);
    if (!candidate) return false;
    return this.convertIntersectionToRoundabout(candidate.id);
  }

  public placeManualBrtHalte(worldPos: THREE.Vector3, customName?: string): TransitStopInfo | null {
    if (!this.transitWalkabilitySystem) return null;
    const stop = this.transitWalkabilitySystem.addManualStop(
      worldPos,
      this.roadManager,
      this.buildingManager,
      this.lotManager,
      this.terrain,
      customName
    );
    this.brtTransitManager?.rebuildFromTransitSystem(
      this.transitWalkabilitySystem,
      this.roadManager,
      this.terrain,
      this.ambientTrafficSystem,
      this.ambientPedestrianSystem
    );
    proceduralAudio.playTaptic('medium');
    this.markUnsavedChanges(true);
    return stop;
  }

  public clearManualBrtHaltes(): void {
    this.transitWalkabilitySystem?.clearManualStops();
    this.syncUrbanV6Systems();
  }

  public setRailMode(active: boolean): void {
    this.isRailMode = active;
    if (active) {
      this.isPlacingBrtHalte = false;
      this.isRoundaboutMode = false;
    }
    if (active && this.activeToolName !== 'road') {
      this.setActiveTool('road');
    } else if (this.activeToolName === 'road') {
      this.roadTool.setVisible(!active && !this.isPlacingBrtHalte && !this.isRoundaboutMode);
      this.railTool.setVisible(active);
    }
    try {
      useUIStore.setState({
        isRailMode: active,
        ...(active ? { isPlacingBrtHalte: false, isRoundaboutMode: false } : {}),
      });
    } catch {}
  }

  public setRailElevationMode(mode: RailElevationMode): void {
    this.railTool.setRailMode(mode);
  }

  public setRailSubMode(subMode: RailToolSubMode): void {
    this.railTool.setSubMode(subMode);
  }

  public followTrainInOrbit(trainId?: string): boolean {
    const rail = this.railTransitSystem;
    if (!rail || !rail.enabled || rail.trains.length === 0) return false;
    const target = trainId ? rail.getTrainById(trainId) : rail.trains[0];
    if (!target) return false;
    this.followingTrainId = target.id;
    this.cameraController.focusAt(target.position.clone(), 42);
    try {
      useUIStore.setState({ followingTrainId: target.id });
    } catch {}
    return true;
  }

  public stopFollowingTrain(): void {
    this.followingTrainId = null;
    try {
      useUIStore.setState({ followingTrainId: null });
    } catch {}
  }

  public boardOrFollowTrain(trainId?: string): boolean {
    if (this.currentCameraMode === 'first_person') {
      if (trainId) return this.firstPersonController.boardTrain(trainId);
      const firstTrain = this.railTransitSystem?.trains[0];
      return firstTrain ? this.firstPersonController.boardTrain(firstTrain.id) : false;
    }
    return this.followTrainInOrbit(trainId);
  }

  public setUrbanLifeConfig(
    enabled: boolean,
    density?: UrbanLifeDensity,
    options?: { noVehicles?: boolean; noNpcs?: boolean }
  ): void {
    this.urbanLifeEnabled = enabled;
    if (options?.noVehicles !== undefined) {
      this.noVehicles = options.noVehicles;
    }
    if (options?.noNpcs !== undefined) {
      this.noNpcs = options.noNpcs;
    }
    const vehiclesOn = this.urbanLifeEnabled && !this.noVehicles;
    const npcsOn = this.urbanLifeEnabled && !this.noNpcs;

    if (density) {
      this.ambientTrafficSystem?.setDensity(density);
      this.ambientCyclistSystem?.setDensity(density);
      this.ambientPedestrianSystem?.setDensity(density);
    }
    this.ambientTrafficSystem?.setEnabled(vehiclesOn);
    this.ambientCyclistSystem?.setEnabled(vehiclesOn);
    this.brtTransitManager?.setEnabled(vehiclesOn, this.transitWalkabilitySystem, this.roadManager);
    this.railTransitSystem?.setEnabled(vehiclesOn);
    this.ambientPedestrianSystem?.setEnabled(npcsOn);
    this.indoorNpcSystem?.setEnabled(npcsOn);

    if (!vehiclesOn && this.firstPersonController?.isDrivingMode) {
      this.firstPersonController.exitVehicle(false);
    }
    if (!vehiclesOn && this.firstPersonController?.isRidingTrain) {
      this.firstPersonController.exitTrain();
    }
    if (!vehiclesOn && this.followingTrainId) {
      this.stopFollowingTrain();
    }
    // Clear selected/followed CitizenTripPill if its agent category was just disabled
    const activeTrip = this.citizenTripManager?.getSelectedTrip();
    if (activeTrip) {
      const isVehicleCategory = activeTrip.agentType === 'vehicle' || activeTrip.agentType === 'cyclist';
      if ((isVehicleCategory && !vehiclesOn) || (activeTrip.agentType === 'pedestrian' && !npcsOn)) {
        this.citizenTripManager.clearSelection();
      }
    }
  }

  public setSubsurfaceXRay(enabled: boolean): void {
    this.isSubsurfaceLensActive = enabled;
    this.terrain.setSubsurfaceXRay(enabled);
    this.roadManager.setSubsurfaceDrainageVisible(enabled);
    if (enabled) {
      this.subsurfaceUtilityManager?.rebuildFromRoadNetwork(this.roadManager, this.terrain);
    }
    this.subsurfaceUtilityManager?.setXRayVisible(enabled);
    try {
      useUIStore.setState({ isSubsurfaceXRay: enabled });
    } catch {}
    this.buildingManager.updateLOD(
      this.cameraController.camera.position,
      this.currentCameraMode,
      this.sectionCutManager.currentMode !== 'none',
      enabled,
      60,
      this.currentQuality
    );
  }

  public setDrainageCapacityTier(tier: DrainageCapacityTier): DrainageCapacityTier {
    if (!this.subsurfaceUtilityManager) return 1;
    const nextTier = this.subsurfaceUtilityManager.setDrainageCapacityTier(
      tier,
      this.roadManager,
      this.terrain
    );
    this.floodSimulationSystem?.syncEnvironment(
      this.terrain,
      this.lotManager,
      this.landscapeManager,
      this.riverManager,
      this.subsurfaceUtilityManager,
      this.buildingManager
    );
    try {
      useUIStore.setState({ drainageCapacityTier: nextTier });
    } catch {}
    this.markUnsavedChanges(true);
    return nextTier;
  }

  public upgradeDrainageCapacity(): DrainageCapacityTier {
    if (!this.subsurfaceUtilityManager) return 1;
    const nextTier = this.subsurfaceUtilityManager.upgradeDrainageCapacity(
      this.roadManager,
      this.terrain
    );
    this.floodSimulationSystem?.syncEnvironment(
      this.terrain,
      this.lotManager,
      this.landscapeManager,
      this.riverManager,
      this.subsurfaceUtilityManager,
      this.buildingManager
    );
    try {
      useUIStore.setState({ drainageCapacityTier: nextTier });
    } catch {}
    proceduralAudio.playTaptic('medium');
    this.markUnsavedChanges(true);
    return nextTier;
  }

  public setRooftopSolarEnabled(enabled: boolean): boolean {
    if (!this.subsurfaceUtilityManager) return false;
    const res = this.subsurfaceUtilityManager.setRooftopSolarEnabled(enabled, this.buildingManager);
    this.subsurfaceUtilityManager.simulateUtilities({
      buildingCount: this.buildingManager?.buildings.size ?? 0,
      solarBuildingCount: enabled ? this.buildingManager?.buildings.size ?? 0 : 0,
      rainIntensity: this.weatherSystem?.currentWeather === 'rain' ? 0.7 : 0,
      floodedAreaM2: this.floodSimulationSystem?.getTelemetry()?.floodedAreaM2 ?? 0,
      hour: this.lightingSystem?.currentHour ?? 12.0,
    });
    try {
      useUIStore.setState({ rooftopSolarEnabled: res });
    } catch {}
    proceduralAudio.playTaptic('selection');
    this.markUnsavedChanges(true);
    return res;
  }

  public toggleRooftopSolar(): boolean {
    const next = !(this.subsurfaceUtilityManager?.rooftopSolarEnabled ?? false);
    return this.setRooftopSolarEnabled(next);
  }

  public getUtilitySnapshot(): UtilityTelemetrySnapshot | null {
    return this.subsurfaceUtilityManager?.getTelemetry() ?? null;
  }

  public setLowPowerMode(lowPower: boolean): void {
    this.isLowPowerMode = lowPower;
  }

  public setArchitecturalWorkMode(
    mode: '3d' | 'plan' | 'section' | 'elevation',
    building?: BuildingInstance
  ): void {
    const targetBld =
      building ||
      (this.buildingManager.selectedBuildingId
        ? this.buildingManager.buildings.get(this.buildingManager.selectedBuildingId)
        : undefined);

    const center = targetBld ? targetBld.position.clone() : this.cameraController.target;
    if (targetBld) center.y = (targetBld.floorCount * (targetBld.floorHeight || 3.2)) / 2;

    if (mode === '3d') {
      this.cameraController.setOrthographicMode(false);
      this.sectionCutManager.setCutMode('none');
      this.floorPlanAnnotationOverlay.setVisible(false);
    } else if (mode === 'plan') {
      this.cameraController.setOrthographicMode(true, 'top', center, targetBld ? targetBld.length * 2.5 : 45);
      this.sectionCutManager.setCutMode('floor_plan');
      this.floorPlanAnnotationOverlay.setVisible(true);
    } else if (mode === 'section') {
      this.cameraController.setOrthographicMode(true, 'section', center, targetBld ? targetBld.length * 2.8 : 55);
      this.sectionCutManager.setVerticalSectionCut(center);
      if (targetBld) {
        this.floorPlanAnnotationOverlay.renderElevationAnnotations(targetBld, 'section');
      }
    } else if (mode === 'elevation') {
      this.cameraController.setOrthographicMode(true, 'front', center, targetBld ? targetBld.length * 2.8 : 55);
      this.sectionCutManager.setCutMode('none');
      if (targetBld) {
        this.floorPlanAnnotationOverlay.renderElevationAnnotations(targetBld, 'elevation');
      }
    }
  }

  public cycleInsideBuildingInteriorVariant(): void {
    const bldId = this.firstPersonController.insideBuildingId;
    if (!bldId) return;
    const bld = this.buildingManager.buildings.get(bldId);
    if (!bld) return;

    const currentVariant = bld.interiorVariant || 'variant_a';
    const nextVariant: 'variant_a' | 'variant_b' | 'variant_c' =
      currentVariant === 'variant_a'
        ? 'variant_b'
        : currentVariant === 'variant_b'
        ? 'variant_c'
        : 'variant_a';

    this.executeCommand(new SwapInteriorVariantCommand(this, bldId, nextVariant));
  }

  public setWeather(weather: WeatherType, immediate: boolean = false): void {
    this.weatherSystem.setWeather(weather, immediate ? { immediate: true } : undefined);
    this.lightingSystem.setWeatherState(weather, immediate);
    this.lightingSystem.syncAerialFogWithSkyDome();
    this.postProcessingManager?.setNightBloomFactor(this.lightingSystem.currentNightGlowFactor);
    this.buildingManager?.refreshNightLighting(this.lightingSystem.currentNightGlowFactor, this.lightingSystem.currentHour);
    this.ambientTrafficSystem?.setWeather(weather);
    this.cityEventManager?.setWeather(weather);
    this.chronoUrbanismSystem?.update(0, this.lightingSystem?.currentHour ?? 12.0, weather);
    if (immediate) {
      this.lastWetnessPuddleSync = this.weatherSystem.wetnessFactor;
      RoadMaterialHelper.applyWetWeatherState(this.weatherSystem.wetnessFactor);
      RoadPropPlacer.setWetness(this.weatherSystem.wetnessFactor);
      this.lotManager?.updateRainPuddles(this.weatherSystem.wetnessFactor, this.landscapeManager);
      this.ambientTrafficSystem?.setWetness(this.weatherSystem.wetnessFactor);
      this.ambientPedestrianSystem?.setWetness(this.weatherSystem.wetnessFactor);
    }
  }

  public setCloudDensityMode(mode: CloudDensityMode, immediate: boolean = false): void {
    this.lightingSystem?.setCloudDensityMode(mode, immediate);
  }

  public setRainbowPreview(enabled: boolean, immediate: boolean = false): void {
    this.lightingSystem?.setRainbowPreview(enabled, immediate);
  }

  /**
   * Applies one of the 6 Geographic Presets live in-game (Tahap 3.2):
   * 'mainland', 'coastal_beach', 'island', 'archipelago', 'mountain_valley', or 'caldera_lake'.
   */
  public applyGeographicPresetInGame(mode: GeographicPresetMode, preserveBuiltAreas: boolean = true): void {
    if (!this.terrain) return;
    this.terrain.applyGeographicPresetInGame(mode, {
      preserveBuiltAreas,
      roadManager: this.roadManager,
      buildingManager: this.buildingManager,
      lotManager: this.lotManager,
      landscapeManager: this.landscapeManager,
      riverManager: this.riverManager,
    });
    this.lightingSystem?.markShadowsDirty();
    this.marineAndSkyEcosystem?.rebuildFromWorld(this.terrain, this.riverManager);
    this.markUnsavedChanges(true);
  }

  /**
   * Applies one of the 6 Geographic Atmosphere Presets live in-game (Tahap 5.1).
   */
  public applyAtmospherePreset(preset: GeographicAtmospherePreset): void {
    if (!this.lightingSystem) return;
    const targetCenter =
      this.currentCameraMode === 'first_person' && this.firstPersonController
        ? this.firstPersonController.position
        : this.cameraController.target;
    const cfg = this.lightingSystem.applyAtmospherePreset(preset, targetCenter);
    const nextWeather = cfg.isRain ? 'rain' : 'clear';
    this.weatherSystem?.setWeather(nextWeather);
    this.postProcessingManager?.setNightBloomFactor(this.lightingSystem.currentNightGlowFactor);
    this.buildingManager?.refreshNightLighting(this.lightingSystem.currentNightGlowFactor, this.lightingSystem.currentHour);
    this.ambientTrafficSystem?.setTimeOfDay(cfg.hour);
    this.ambientTrafficSystem?.setWeather(nextWeather);
    this.cityEventManager?.setWeather(nextWeather);
    this.chronoUrbanismSystem?.update(0, cfg.hour, nextWeather);
    this.sunPathVisualizer?.updateTime(cfg.hour, this.lightingSystem, this.lightingSystem.currentDayOfYear);
    try {
      useUIStore.setState({ timeOfDay: cfg.hour, weather: nextWeather });
    } catch {}
  }

  /**
   * Expands map bounds live in-game (400m -> 600m -> 800m -> 1000m -> 1200m) (Tahap 4.1)
   * without altering existing center terrain, buildings, or roads, while automatically
   * populating biome flora (coconut palms & highland pines) in the new outer belt.
   */
  public expandMapBounds(newSize: number): {
    oldSize: number;
    newSize: number;
    preservedCenterHeight: number;
    plantedInNewBelt: number;
  } {
    const res = this.terrain.expandMapBounds(newSize, {
      landscapeManager: this.landscapeManager,
      roadManager: this.roadManager,
      buildingManager: this.buildingManager,
    });
    if (this.roadManager?.graph?.edges?.size > 0 && typeof this.roadManager.gradeTerrainForAllRoads === 'function') {
      this.roadManager.gradeTerrainForAllRoads();
      this.terrain.updateTerrainBiomeColors();
    }
    this.gridSystem?.resize(res.newSize);
    this.cameraController?.setWorldBounds(res.newSize);
    this.lightingSystem?.setCameraAnchoredShadowMode(this.currentCameraMode, res.newSize);
    this.lightingSystem?.markShadowsDirty();
    this.marineAndSkyEcosystem?.rebuildFromWorld(this.terrain, this.riverManager);
    this.markUnsavedChanges(true);
    try {
      const store = useUIStore.getState();
      if (store.mapSize !== res.newSize) {
        useUIStore.setState({ mapSize: res.newSize });
      }
    } catch {}
    return res;
  }

  public setGridSnap(step: number): void {
    this.gridSystem.setSnapStep(step);
  }

  public toggleGrid(visible: boolean): void {
    this.gridSystem.setVisible(visible);
  }

  public setGraphicsQuality(level: GraphicsQuality): void {
    this.currentQuality = level;
    const config = GRAPHICS_PRESETS[level] || GRAPHICS_PRESETS.medium;

    this.lightingSystem.setGraphicsQuality(level);
    this.lightingSystem.setDualCascadeEnabled(config.dualCascadeShadows);
    this.weatherSystem.setGraphicsQuality(level);
    this.venturiWindCorridorSystem?.setGraphicsQuality(level);
    this.volumetricSunbeamSystem?.setGraphicsQuality(level);
    this.commandManager.setMaxHistory(config.maxUndoHistory);

    const rtW = this.container?.clientWidth || 1024;
    const rtH = this.container?.clientHeight || 768;
    this.planarReflectionPass.configure(level, rtW, rtH);

    // Dynamic Anisotropic Filtering & Adaptive Texture Resolution Tiering (low=512, medium=1024, high/ultra=2048)
    const maxAniso = this.renderer.capabilities.getMaxAnisotropy();
    const targetAniso = config.anisotropy === 'max' ? maxAniso : config.anisotropy;
    const matLib = MaterialLibrary.getInstance();
    matLib.setMaxAnisotropy(targetAniso);
    matLib.setMaxTextureResolution(config.maxTextureSize);

    // Weathering shader intensity per graphics preset
    const weatheringMap: Record<GraphicsQuality, number> = {
      low: 0.0,
      medium: 0.4,
      high: 0.85,
      ultra: 1.0,
    };
    MaterialLibrary.getInstance().setWeatheringIntensity(weatheringMap[level] ?? 0.85);

    if (level === 'low') {
      this.renderer.shadowMap.enabled = false;
      this.renderer.setPixelRatio(1);
    } else {
      this.renderer.shadowMap.enabled = true;
      this.renderer.shadowMap.type = config.shadowType;
      const pr = typeof window !== 'undefined' ? Math.min(window.devicePixelRatio, config.pixelRatio) : 1;
      this.renderer.setPixelRatio(pr);
    }
    this.renderer.shadowMap.needsUpdate = true;

    // Post-Processing pipeline lifecycle & memory management
    if (config.postProcessing) {
      const w = this.container?.clientWidth || 1024;
      const h = this.container?.clientHeight || 768;
      const success = this.postProcessingManager.init(
        this.renderer,
        this.scene,
        this.cameraController.activeCamera,
        w,
        h,
        level
      );
      this.postProcessingManager.setQuality(level);
      this.postProcessingManager.setNightBloomFactor(this.lightingSystem.currentNightGlowFactor);
      this.postProcessingManager.setEnabled(success);
    } else {
      this.postProcessingManager.dispose();
    }
  }

  public getPerformanceStats(): PerformanceStats {
    const drawCalls = this.lastFrameDrawCalls > 0 ? this.lastFrameDrawCalls : this.renderer.info.render.calls;
    const triangles = this.lastFrameTriangles > 0 ? this.lastFrameTriangles : this.renderer.info.render.triangles;
    return {
      fps: this.currentFps,
      drawCalls,
      triangles,
      geometries: this.renderer.info.memory.geometries,
      textures: this.renderer.info.memory.textures,
      programs: this.renderer.info.programs?.length || 0,
      last2DSwitchMs: this.last2DSwitchMs,
    };
  }

  /**
   * 5-Stage World Preload & GPU Warm-Up Pipeline (Arscity v8.7):
   * 1. WASM SIMD128 & Material PBR initialization
   * 2. BatchedMesh chunk pre-batching & FloorPlanAnnotationOverlay pre-warm
   * 3. GPU PBR texture pre-upload (flush pending & preload active textures)
   * 4. WebGL shader pre-compilation (3D Perspective + 2D Orthographic clipping variant)
   * 5. 4K Shadow bake + 3 silent GPU warm-up frames so gameplay starts at full FPS with 0 stutter
   */
  public async preloadAndWarmupWorld(
    onProgress?: (p: WorldPreloadProgress) => void,
    options?: { skip2DPlanPrecompile?: boolean; warmupFrameCount?: number }
  ): Promise<WorldPreloadSummary> {
    this._isPreloadWarmupActive = true;
    const skip2D = Boolean(options?.skip2DPlanPrecompile);
    const targetWarmupFrames = Math.max(1, Math.min(3, options?.warmupFrameCount ?? 3));
    try {
    const t0 = typeof performance !== 'undefined' ? performance.now() : Date.now();
    const hasRealGl = Boolean(
      typeof window !== 'undefined' &&
      this.renderer &&
      typeof (this.renderer as any).getContext === 'function' &&
      (this.renderer as any).getContext()
    );

    const yieldFrame = async (): Promise<void> => {
      if (!hasRealGl || typeof requestAnimationFrame !== 'function') return;
      await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
    };

    const emit = (stage: number, progress: number, label: string, detail: string) => {
      const payload: WorldPreloadProgress = { stage, totalStages: 5, progress, label, detail };
      onProgress?.(payload);
      try {
        const st = useUIStore.getState();
        if (st.isPreloadingWorld) {
          st.setWorldPreloadState({ stage, progress, label, detail });
        }
      } catch {}
    };

    // Stage 1: WASM SIMD & Material PBR
    emit(1, 16, 'WASM SIMD & Material PBR', 'Memastikan kernel simulasi & material arsitektur siap...');
    try {
      const ready = await WasmCoreBridge.init();
      if (ready && !this.wasmCore && !this.isDisposed) {
        const core = WasmCoreBridge.createInstanceSync();
        if (core) {
          this.wasmCore = core;
          this.terrain?.attachWasmCore(core);
          this.roadManager?.attachWasmCore(core);
          this.landscapeManager?.attachWasmCore(core);
          this.ambientTrafficSystem?.attachWasmCore(core);
          this.ambientPedestrianSystem?.attachWasmCore(core);
          this.firstPersonController?.attachWasmCore(core);
          this.floodSimulationSystem?.attachWasmCore(core);
        }
      }
    } catch {}
    await yieldFrame();

    // Stage 2: BatchedMesh Pre-batching (Buildings + Static Road Network) & 2D Floor Plan Pre-warm
    emit(2, 42, 'Batching Geometri & Denah 2D', 'Menggabungkan chunk bangunan, jalan, & menyiapkan denah arsitektur...');
    let batchedChunks = 0;
    let batchedMeshes = 0;
    if (this.roadManager) {
      this.roadManager.flushStaticRoadBatches();
    }
    if (this.landscapeManager) {
      this.landscapeManager.flushStaticLandscapeBatches();
    }
    if (this.buildingManager) {
      this.buildingManager.flushDirtyChunkBatches();
      const bStats = this.buildingManager.getBatchedDrawCallStats();
      batchedChunks = bStats.batchedChunks;
      batchedMeshes = bStats.batchedMeshes;
      this.buildingManager.updateLOD(
        this.cameraController.camera.position,
        this.currentCameraMode,
        this.sectionCutManager.currentMode !== 'none',
        this.isSubsurfaceLensActive,
        60,
        this.currentQuality,
        null,
        this.active2DFloorIndex
      );
    }
    this.floorPlanAnnotationOverlay?.prewarm();
    await yieldFrame();

    // Stage 3: GPU PBR Texture Pre-Upload
    emit(3, 68, 'Pra-Unggah Tekstur PBR GPU', 'Mengunggah tekstur batu, kayu, aspal, & kaca ke memori GPU...');
    let texturesUploaded = 0;
    try {
      const matLib = MaterialLibrary.getInstance();
      if (hasRealGl) {
        const texRes = await matLib.preloadAllActiveTextures(this.renderer, 1600, (loaded, total) => {
          const subPct = total > 0 ? 68 + Math.round((loaded / total) * 14) : 78;
          emit(3, subPct, 'Pra-Unggah Tekstur PBR GPU', `Mengunggah tekstur PBR (${loaded}/${total})...`);
        });
        texturesUploaded = texRes.loaded;
      } else {
        texturesUploaded = matLib.flushTextureUploadQueue(64);
      }
    } catch {}
    await yieldFrame();

    // Stage 4: WebGL Shader Pre-Compilation (3D Perspective + FULL 2D Denah Clipping/Interior/Furniture/Overlay Variant)
    // Uses frame-yielding renderer.compile() rather than Three.js r160's compileAsync()
    // (r160's compileAsync polls `program.isReady()` without null-checking materials without a currentProgram).
    emit(4, 82, 'Kompilasi Shader 3D & 2D', 'Mengompilasi program shader WebGL 3D...');
    await yieldFrame();
    let shadersPrewarmed = false;
    if (hasRealGl && this.renderer) {
      try {
        this.renderer.compile(this.scene, this.cameraController.camera);
        await yieldFrame();

        if (!skip2D) {
          // Temporarily activate REAL 2D Plan visibility (InteriorDetails, DynamicFurnitureGroup,
          // FloorPlanAnnotationOverlay, Landscape 2D symbols, & clipping plane) so EVERY 2D shader
          // program compiles NOW during preload instead of freezing on the user's first click to 2D Denah!
          emit(4, 88, 'Kompilasi Shader 3D & 2D', 'Mengompilasi shader potongan denah 2D & interior...');
          await yieldFrame();

          const was2D = this.is2DPlanMode;
          const prevShadowUpdate = this.renderer.shadowMap.needsUpdate;
          const prevSelectedBldId = this.buildingManager?.selectedBuildingId ?? null;
          if (prevSelectedBldId && this.buildingManager) {
            // Temporarily batch the initially-selected landmark too so BOTH USE_BATCHING & unbatched 2D shader variants pre-compile!
            this.buildingManager.selectBuilding(null);
            this.buildingManager.flushDirtyChunkBatches();
            this.renderer.compile(this.scene, this.cameraController.camera);
          }

          this.set2DPlanMode(true);
          if (this.buildingManager) {
            this.buildingManager.updateLOD(
              this.cameraController.camera.position,
              '2d',
              true,
              false,
              60,
              this.currentQuality,
              null,
              this.active2DFloorIndex,
              55.0,
              false,
              null // No viewport cull -> compile EVERY building's interior & furniture materials!
            );
            for (const bldId of this.buildingManager.buildings.keys()) {
              const grp = this.buildingManager.getBuildingGroup(bldId);
              if (!grp) continue;
              const dyn = grp.userData?.dynamicFurnitureGroup || grp.getObjectByName('DynamicFurnitureGroup');
              if (dyn) {
                dyn.visible = true;
                for (const c of dyn.children) c.visible = true;
              }
            }
          }
          // Compile & render 1 silent 2D frame with clippingPlanes active (skip 4K shadow rebuild during compile pass)
          this.renderer.shadowMap.needsUpdate = false;
          this.renderer.compile(this.scene, this.cameraController.orthoCamera);
          this.renderer.render(this.scene, this.cameraController.orthoCamera);
          if (prevSelectedBldId && this.buildingManager) {
            this.buildingManager.selectBuilding(prevSelectedBldId);
            this.renderer.compile(this.scene, this.cameraController.orthoCamera);
          }
          await yieldFrame();

          // Restore exact pre-Stage-4 mode cleanly
          if (!was2D) {
            this.set2DPlanMode(false);
            if (this.buildingManager) {
              this.buildingManager.updateLOD(
                this.cameraController.camera.position,
                this.currentCameraMode,
                this.sectionCutManager.currentMode !== 'none',
                this.isSubsurfaceLensActive,
                60,
                this.currentQuality,
                null,
                this.active2DFloorIndex
              );
            }
          }
          this.renderer.shadowMap.needsUpdate = prevShadowUpdate;
          this.last2DSwitchMs = 0;
          this.has2DShadersPrewarmed = true;
        }
        shadersPrewarmed = true;
      } catch (err) {
        console.warn('[Engine] Shader pre-compilation warning:', err);
      }
    }
    await yieldFrame();

    // Stage 5: 4K Shadow Bake + 3 Silent GPU Warm-up Frames (both PostProcessing & direct WebGLRenderer paths)
    emit(5, 95, 'Pemanasan Frame & Bayangan 4K', 'Menstabilkan pipeline bayangan & pasca-proses GPU...');
    let warmupFrames = 0;
    this.lightingSystem?.markShadowsDirty();
    if (hasRealGl && !this.isDisposed) {
      for (let f = 0; f < targetWarmupFrames; f++) {
        try {
          if (f === 0 && !skip2D) {
            // Ensure direct WebGLRenderer 3D path is also warm for instant 2D->3D transitions
            this.renderer.render(this.scene, this.cameraController.camera);
          }
          if (this.postProcessingManager.isEnabled() && !this.is2DPlanMode && !this.cameraController.isOrthographic) {
            this.postProcessingManager.setCamera(this.cameraController.activeCamera);
            this.postProcessingManager.render();
          } else {
            this.renderer.render(this.scene, this.cameraController.activeCamera);
          }
          warmupFrames++;
        } catch {}
        await yieldFrame();
      }
    }

    emit(5, 100, 'Dunia Arscity Siap', 'Seluruh aset 3D, tekstur PBR, & shader terkompilasi penuh.');

    const totalMs = Number(((typeof performance !== 'undefined' ? performance.now() : Date.now()) - t0).toFixed(1));
    const summary: WorldPreloadSummary = {
      totalMs,
      stages: 5,
      batchedChunks,
      batchedMeshes,
      texturesUploaded,
      shadersPrewarmed,
      warmupFrames,
    };
    this.lastPreloadSummary = summary;
    return summary;
    } finally {
      this._isPreloadWarmupActive = false;
    }
  }

  /**
   * Resets the entire world without memory leaks:
   * 1. Clears CommandManager (undoStack & redoStack).
   * 2. Removes and disposes all building, road, intersection, lot, and landscape meshes.
   * 3. Resets UI selection and spatial hash grid.
   * 4. Cancels ongoing tools and measurement lines.
   */
  public clearCurrentWorld(): void {
    // 0. Clear active construction animations
    this.constructionAnimator.clear();

    // 1. Clear Command history
    this.commandManager.clear();

    // 2. Deselect active entity
    this.roadManager.selectEdge(null);
    this.roadManager.selectNode(null);
    this.buildingManager.selectBuilding(null);
    this.lotManager.selectLot(null);
    this.citizenTripManager?.clearSelection();
    this.stopFollowingTrain();

    // 3. Clear and dispose managers
    this.ambientTrafficSystem?.clearAll();
    this.ambientCyclistSystem?.clearAll();
    this.ambientPedestrianSystem?.clearAll();
    this.indoorNpcSystem?.clearAll();
    this.railTransitSystem?.clearAll();
    this.trafficSignalSystem?.rebuildFromGraph(null);
    this.transitWalkabilitySystem?.clearManualStops();
    this.transitWalkabilitySystem?.rebuildTransitNetwork(null, null, null, this.terrain);
    this.brtTransitManager?.rebuildFromTransitSystem(
      this.transitWalkabilitySystem,
      null,
      this.terrain,
      this.ambientTrafficSystem,
      this.ambientPedestrianSystem
    );
    this.cityEventManager?.clearAll();
    this.chronoUrbanismSystem?.rebuildForWorld({
      roadManager: null,
      buildingManager: null,
      landscapeManager: null,
      transitSystem: null,
      terrain: this.terrain,
    });
    this.venturiWindCorridorSystem?.clear();
    this.splashParticlePool?.clear();
    this.buildingManager.clearAll();
    this.roadManager.clearAll();
    this.lotManager.clearAll();
    this.landscapeManager.clearAll();
    try {
      useUIStore.setState({ railTrainCount: 0 });
    } catch {}

    // 4. Reset Raycast & Spatial Hash Grid
    this.raycastManager.clearSpatialGrid();

    // 5. Cancel active drawing tools
    this.roadTool.cancelDrawing();
    this.railTool?.cancelDrawing();
    this.footprintTool.cancelDrawing();
    this.measurementTool.clearAll();

    // 6. Reset Walk Mode if enabled
    if (this.cameraController.isWalkMode) {
      this.cameraController.setWalkMode(false);
    }

    // 7. Re-evaluate metrics
    if (this.onSelectionChanged) this.onSelectionChanged();
    if (this.onBuildingStatsChanged) this.onBuildingStatsChanged(0, 0);
    if (this.onRoadStatsChanged) this.onRoadStatsChanged(0);
  }

  /**
   * Atomically loads a serialized city state into the engine
   */
  public loadWorldState(data: CitySaveData): boolean {
    this.clearCurrentWorld();
    const res = CitySerializer.deserialize(this, data);
    if (res.success) {
      // Enforce road clearance across landscape, lots, and buildings
      this.enforceRoadClearance();
      this.ambientTrafficSystem?.rebuildAgents();
      this.ambientPedestrianSystem?.rebuildAgents();
      this.ambientTrafficSystem?.setTimeOfDay(this.lightingSystem.currentHour);
      this.ambientCyclistSystem?.setTimeOfDay(this.lightingSystem.currentHour);
      this.ambientPedestrianSystem?.setTimeOfDay(this.lightingSystem.currentHour);
      this.ambientTrafficSystem?.setEnabled(this.urbanLifeEnabled && !this.noVehicles);
      this.ambientCyclistSystem?.setEnabled(this.urbanLifeEnabled && !this.noVehicles);
      this.ambientCyclistSystem?.rebuildAgents();
      this.railTransitSystem?.setEnabled(this.urbanLifeEnabled && !this.noVehicles);
      this.ambientPedestrianSystem?.setEnabled(this.urbanLifeEnabled && !this.noNpcs);
      this.indoorNpcSystem?.setTimeOfDay(this.lightingSystem.currentHour);
      this.indoorNpcSystem?.setEnabled(this.urbanLifeEnabled && !this.noNpcs);
      try {
        useUIStore.setState({ railTrainCount: this.railTransitSystem?.trains.length ?? 0 });
      } catch {}
      this.syncUrbanV6Systems();
      this.citizenTripManager?.rebuildTrips();

      if (this.onBuildingStatsChanged) {
        let totalFootprint = 0;
        for (const b of this.buildingManager.buildings.values()) {
          totalFootprint += BuildingManager.getBuildingGroundArea(b);
        }
        this.onBuildingStatsChanged(this.buildingManager.buildings.size, totalFootprint);
      }
      if (this.onRoadStatsChanged) {
        this.onRoadStatsChanged(this.roadManager.graph.getTotalLengthKm());
      }
      if (this.onSelectionChanged) this.onSelectionChanged();
      this.commandManager.clear();
      return true;
    }
    console.error('[Engine] Failed to load world state:', res.error);
    return false;
  }

  /**
   * Enforces road clearance: auto-evicts/relocates items overlapping road asphalt or sidewalks.
   */
  public enforceRoadClearance(): void {
    this.roadManager.enforceRoadClearance(this.landscapeManager, this.lotManager, this.buildingManager);
  }

  /**
   * One-time lazy 2D Floor Plan shader warm-up used when the player entered gameplay
   * via fast zero-reload Title Screen "Lanjutkan" and clicks 2D Denah for the first time.
   */
  public async prewarm2DShadersIfNeeded(): Promise<void> {
    if (this.has2DShadersPrewarmed || this.isDisposed) return;
    const hasRealGl = Boolean(
      typeof window !== 'undefined' &&
      this.renderer &&
      typeof (this.renderer as any).getContext === 'function' &&
      (this.renderer as any).getContext()
    );
    if (!hasRealGl) {
      this.has2DShadersPrewarmed = true;
      return;
    }

    const yieldFrame = async (): Promise<void> => {
      if (typeof requestAnimationFrame !== 'function') return;
      await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
    };

    this._isPreloadWarmupActive = true;
    try {
      await yieldFrame();
      const was2D = this.is2DPlanMode;
      const prevShadowUpdate = this.renderer.shadowMap.needsUpdate;
      const prevSelectedBldId = this.buildingManager?.selectedBuildingId ?? null;
      if (prevSelectedBldId && this.buildingManager) {
        this.buildingManager.selectBuilding(null);
        this.buildingManager.flushDirtyChunkBatches();
      }

      this.set2DPlanMode(true);
      if (this.buildingManager) {
        this.buildingManager.updateLOD(
          this.cameraController.camera.position,
          '2d',
          true,
          false,
          60,
          this.currentQuality,
          null,
          this.active2DFloorIndex,
          55.0,
          false,
          null
        );
        for (const bldId of this.buildingManager.buildings.keys()) {
          const grp = this.buildingManager.getBuildingGroup(bldId);
          if (!grp) continue;
          const dyn = grp.userData?.dynamicFurnitureGroup || grp.getObjectByName('DynamicFurnitureGroup');
          if (dyn) {
            dyn.visible = true;
            for (const c of dyn.children) c.visible = true;
          }
        }
      }
      this.renderer.shadowMap.needsUpdate = false;
      this.renderer.compile(this.scene, this.cameraController.orthoCamera);
      this.renderer.render(this.scene, this.cameraController.orthoCamera);
      if (prevSelectedBldId && this.buildingManager) {
        this.buildingManager.selectBuilding(prevSelectedBldId);
        this.renderer.compile(this.scene, this.cameraController.orthoCamera);
      }
      await yieldFrame();

      if (!was2D) {
        this.set2DPlanMode(false);
        if (this.buildingManager) {
          this.buildingManager.updateLOD(
            this.cameraController.camera.position,
            this.currentCameraMode,
            this.sectionCutManager.currentMode !== 'none',
            this.isSubsurfaceLensActive,
            60,
            this.currentQuality,
            null,
            this.active2DFloorIndex
          );
        }
      }
      this.renderer.shadowMap.needsUpdate = prevShadowUpdate;
      this.last2DSwitchMs = 0;
      this.has2DShadersPrewarmed = true;
    } catch (err) {
      console.warn('[Engine] 2D shader prewarm warning:', err);
      this.has2DShadersPrewarmed = true;
    } finally {
      this._isPreloadWarmupActive = false;
    }
  }

  /**
   * Loads the live 3D city behind the Title Screen (Arscity v13.0):
   * Uses the user's latest saved city if available, otherwise defaults to
   * Koridor Simpang Layang Nusantara at Senja Golden Hour (17:15 WIB)
   * with a slow cinematic attract-orbit camera.
   */
  public async loadTitleBackdrop(options?: {
    savedCityId?: string | null;
    savedCityName?: string | null;
    timeOfDay?: number;
  }): Promise<{
    mapType: 'saved' | 'simpang_layang';
    mapId: string;
    mapName: string;
    buildingCount: number;
    roadLengthKm: number;
    timeOfDay: number;
    cancelled?: boolean;
  }> {
    const loadGen = ++this._worldLoadGeneration;
    const targetHour = options?.timeOfDay ?? 17.25; // 17:15 WIB Senja Golden Hour
    let loadedType: 'saved' | 'simpang_layang' = 'simpang_layang';
    let resolvedId = 'simpang_layang_preset';
    let resolvedName = 'Koridor Simpang Layang Nusantara';
    let loadedOk = false;

    let savedData: CitySaveData | null = null;
    if (options?.savedCityId) {
      try {
        savedData = await IndexedDBStorage.loadMapById(options.savedCityId);
      } catch {
        savedData = null;
      }
    }

    if (this.isDisposed || loadGen !== this._worldLoadGeneration) {
      return {
        mapType: loadedType,
        mapId: resolvedId,
        mapName: resolvedName,
        buildingCount: 0,
        roadLengthKm: 0,
        timeOfDay: targetHour,
        cancelled: true,
      };
    }

    this.riverManager?.clearAll();
    this.terrain?.resetFlat();

    if (savedData && options?.savedCityId) {
      loadedOk = this.loadWorldState(savedData);
      if (loadedOk) {
        loadedType = 'saved';
        resolvedId = options.savedCityId;
        resolvedName = savedData.cityTitle || options.savedCityName || 'Kota Tersimpan';
      }
    }

    if (!loadedOk && !this.isDisposed) {
      const presetData = createSimpangLayangMapData();
      this.loadWorldState(presetData);
      loadedType = 'simpang_layang';
      resolvedId = 'simpang_layang_preset';
      resolvedName = presetData.cityTitle || 'Koridor Simpang Layang Nusantara';
    }

    if (this.isDisposed || loadGen !== this._worldLoadGeneration) {
      return {
        mapType: loadedType,
        mapId: resolvedId,
        mapName: resolvedName,
        buildingCount: 0,
        roadLengthKm: 0,
        timeOfDay: targetHour,
        cancelled: true,
      };
    }

    this.activeCityId = resolvedId;
    this.hasUnsavedChanges = false;
    this.titleBackdropLoaded = true;
    this.titleBackdropCityId = resolvedId;
    this.titleBackdropMapType = loadedType;

    // Frame the hero skyline in Senja Golden Hour & hide editor grid + zoning lot overlays on Title Screen
    this.setWeather('clear', true);
    this.setTimeOfDay(targetHour, 172);
    this.clearSelection();
    this.gridSystem?.setVisible(false);
    this.lotManager?.updateVisibility('select', false);
    this.raycastManager?.setCursorVisible(false);

    // Compute clean hero focal center (for Simpang Layang focus on the 3-layer interchange)
    const focalTarget = new THREE.Vector3(-8, 7, 0);
    if (loadedType === 'saved' && this.buildingManager.buildings.size > 0) {
      let sx = 0;
      let sz = 0;
      let count = 0;
      for (const b of this.buildingManager.buildings.values()) {
        sx += b.position.x;
        sz += b.position.z;
        count++;
      }
      if (count > 0) {
        focalTarget.set(sx / count, 5, sz / count);
      }
    }

    const heroDist = loadedType === 'simpang_layang' ? 138 : 120;
    const heroPolar = (67 * Math.PI) / 180; // 23 deg elevation above horizon -> dramatic skyline + sunset dome
    const heroAzimuth = 0.64;
    this.cameraController.setTitleAttractView(focalTarget, heroDist, heroAzimuth, heroPolar, true);

    await this.preloadAndWarmupWorld(undefined, {
      skip2DPlanPrecompile: true,
      warmupFrameCount: 1,
    });

    if (this.isDisposed || loadGen !== this._worldLoadGeneration) {
      return {
        mapType: loadedType,
        mapId: resolvedId,
        mapName: resolvedName,
        buildingCount: 0,
        roadLengthKm: 0,
        timeOfDay: targetHour,
        cancelled: true,
      };
    }

    // Ensure any deferred lot evaluation overlays stay hidden on the cinematic Title Screen
    this.lotManager?.updateVisibility('select', false);
    this.gridSystem?.setVisible(false);

    // Ensure lighting shadows are fresh after warmup
    this.lightingSystem?.markShadowsDirty();

    return {
      mapType: loadedType,
      mapId: resolvedId,
      mapName: resolvedName,
      buildingCount: this.buildingManager.buildings.size,
      roadLengthKm: this.roadManager.graph.getTotalLengthKm(),
      timeOfDay: targetHour,
    };
  }

  /**
   * Seamless zero-reload transition when user clicks "Lanjutkan" on the Title Screen:
   * Glides camera smoothly from attract-orbit straight into playable Orbit view.
   */
  public enterGameplayFromTitleBackdrop(): void {
    this._worldLoadGeneration++;
    const uiState = useUIStore.getState();
    this.gridSystem?.setVisible(Boolean(uiState.gridVisible));
    this.lotManager?.updateVisibility('select', Boolean(uiState.showLotOverlays), null);
    this.setActiveTool('select');
    this.clearSelection();
    const target =
      this.titleBackdropMapType === 'simpang_layang'
        ? new THREE.Vector3(0, 4, 0)
        : new THREE.Vector3(this.cameraController.target.x, 0, this.cameraController.target.z);
    const gameplayDist =
      this.titleBackdropMapType === 'simpang_layang'
        ? 158
        : this.titleBackdropMapType === 'malioboro'
          ? 145
          : 108;
    const gameplayPolar = (48 * Math.PI) / 180;
    this.cameraController.transitionFromTitleToGameplay(target, gameplayDist, gameplayPolar);
    this.lightingSystem?.markShadowsDirty();
  }

  /**
   * Smoothly re-engages cinematic Title Screen attract-orbit over the currently loaded city
   * without reloading geometry when returning to Title Screen, syncing live telemetry into UIStore.
   */
  public enterTitleAttractFromCurrentWorld(): {
    id: string;
    name: string;
    mapType: 'saved' | 'simpang_layang' | 'malioboro' | 'empty';
    buildingCount: number;
    roadLengthKm: number;
    timeOfDay: number;
  } {
    this._worldLoadGeneration++;
    this.clearSelection();
    this.setCameraMode('orbit');
    this.gridSystem?.setVisible(false);
    this.lotManager?.updateVisibility('select', false);
    this.raycastManager?.setCursorVisible(false);
    const curTarget = this.cameraController.target.clone();
    curTarget.y = Math.max(4, curTarget.y);
    this.cameraController.setTitleAttractView(
      curTarget,
      THREE.MathUtils.clamp(this.cameraController.distance, 105, 165),
      this.cameraController.azimuth,
      (62 * Math.PI) / 180,
      false
    );

    const uiState = useUIStore.getState();
    const resolvedId = this.activeCityId || uiState.activeMapId || 'simpang_layang_preset';
    const inferredType: 'saved' | 'simpang_layang' | 'malioboro' | 'empty' =
      resolvedId === 'simpang_layang_preset'
        ? 'simpang_layang'
        : resolvedId === 'malioboro_preset'
          ? 'malioboro'
          : resolvedId === 'empty_map'
            ? 'empty'
            : 'saved';
    const resolvedName =
      uiState.activeMapName ||
      (inferredType === 'simpang_layang'
        ? 'Koridor Simpang Layang Nusantara'
        : inferredType === 'malioboro'
          ? 'Koridor Malioboro Yogyakarta'
          : inferredType === 'empty'
            ? 'Lahan Kosong Standar'
            : 'Kota Tersimpan');

    this.titleBackdropLoaded = true;
    this.titleBackdropCityId = resolvedId;
    this.titleBackdropMapType = inferredType;

    const liveSummary = {
      id: resolvedId,
      name: resolvedName,
      mapType: inferredType,
      buildingCount: this.buildingManager.buildings.size,
      roadLengthKm: this.roadManager.graph.getTotalLengthKm(),
      isFallbackPreset: inferredType === 'simpang_layang',
    };
    const liveHour = this.lightingSystem?.currentHour ?? uiState.timeOfDay ?? 17.25;
    try {
      useUIStore.setState({
        cameraMode: 'orbit',
        timeOfDay: liveHour,
      });
      uiState.setTitleBackdropSummary(liveSummary, true);
    } catch {}

    return {
      ...liveSummary,
      timeOfDay: liveHour,
    };
  }

  /**
   * High-level map loader: switches between empty new map, Malioboro preset, Simpang Layang preset, or saved map
   */
  public async loadMap(
    mapType: 'empty' | 'malioboro' | 'simpang_layang' | 'saved',
    mapId?: string,
    customData?: CitySaveData
  ): Promise<boolean> {
    this._worldLoadGeneration++;
    this.cameraController.isTitleAttractMode = false;
    this.titleBackdropLoaded = false;
    this.titleBackdropCityId = null;
    this.titleBackdropMapType = null;
    try {
      this.gridSystem?.setVisible(Boolean(useUIStore.getState().gridVisible));
    } catch {}
    const resolvedId =
      mapId ||
      (mapType === 'malioboro'
        ? 'malioboro_preset'
        : mapType === 'simpang_layang'
          ? 'simpang_layang_preset'
          : mapType === 'empty'
            ? 'empty_map'
            : 'saved_map');
    this.activeCityId = resolvedId;
    this.hasUnsavedChanges = false;

    if (mapType === 'empty') {
      this.clearCurrentWorld();
      this.riverManager?.clearAll();
      this.terrain?.resetFlat();
      this.setTimeOfDay(9.0, 172);
      this.setWeather('clear', true);
      this.cameraController.resetCamera();
      this.cameraController.focusAt(new THREE.Vector3(0, 0, 0), 75);
      await this.preloadAndWarmupWorld();
      return true;
    }

    if (mapType === 'malioboro') {
      this.riverManager?.clearAll();
      this.terrain?.resetFlat();
      const data = createMalioboroMapData();
      const success = this.loadWorldState(data);
      if (success) {
        // Position camera in bird's-eye overview over Malioboro corridor
        this.cameraController.focusAt(new THREE.Vector3(0, 0, 0), 160);
        this.setTimeOfDay(16.25, 172); // 16:15 WIB golden hour shadows
        this.buildingManager.selectBuilding('bld_joglo_yogyakarta');
        if (this.onSelectionChanged) this.onSelectionChanged();
        await this.preloadAndWarmupWorld();
      }
      return success;
    }

    if (mapType === 'simpang_layang') {
      this.riverManager?.clearAll();
      this.terrain?.resetFlat();
      const data = createSimpangLayangMapData();
      const success = this.loadWorldState(data);
      if (success) {
        this.cameraController.focusAt(new THREE.Vector3(0, 6, 0), 175);
        this.setTimeOfDay(16.25, 172);
        if (this.onSelectionChanged) this.onSelectionChanged();
        await this.preloadAndWarmupWorld();
      }
      return success;
    }

    if (mapType === 'saved') {
      let data: CitySaveData | null = customData || null;
      if (!data && mapId) {
        data = await IndexedDBStorage.loadMapById(mapId);
      }
      if (!data) {
        console.error(`[Engine] Could not find saved map with id: ${mapId}`);
        return false;
      }
      this.riverManager?.clearAll();
      this.terrain?.resetFlat();
      const success = this.loadWorldState(data);
      if (success) {
        this.cameraController.focusAt(new THREE.Vector3(0, 0, 0), 90);
        await this.preloadAndWarmupWorld();
      }
      return success;
    }

    return false;
  }

  /**
   * Tahap 2: Custom Map Initializer.
   * Clears old world, resets terrain, carves topography/river valley or hills,
   * generates initial road/building layout (with automatic bridges across river),
   * scatters initial tree density, sets lighting time, and persists to storage.
   */
  public async initializeCustomMap(config: CustomMapConfig): Promise<boolean> {
    this._worldLoadGeneration++;
    this.cameraController.isTitleAttractMode = false;
    this.titleBackdropLoaded = false;
    this.titleBackdropCityId = null;
    this.titleBackdropMapType = null;
    try {
      this.gridSystem?.setVisible(Boolean(useUIStore.getState().gridVisible));
    } catch {}
    // 1. Clear previous world, apply target mapSize & gameMode, and reset terrain to flat 0
    this.clearCurrentWorld();
    if (this.riverManager && typeof this.riverManager.clearAll === 'function') {
      this.riverManager.clearAll();
    }
    const targetMapSize = Math.min(2000, Math.max(400, Math.round(config.mapSize ?? 400)));
    const presetSpec = getMapSizePreset(targetMapSize);
    if (this.terrain) {
      if (this.terrain.size !== targetMapSize) {
        this.terrain.segments = presetSpec.recommendedSegments;
        this.terrain.resize(targetMapSize);
      }
      if (typeof this.terrain.resetFlat === 'function') {
        this.terrain.resetFlat();
      }
    }
    this.gridSystem?.resize(targetMapSize);
    this.cameraController?.setWorldBounds(targetMapSize);
    this.lightingSystem?.setCameraAnchoredShadowMode(this.currentCameraMode, targetMapSize);
    this.setGameMode(config.gameMode ?? 'simulation');
    try {
      useUIStore.setState({
        mapSize: targetMapSize,
        gameMode: this.gameMode,
        activeGeographicPreset: config.geographicPreset ?? 'mainland',
      });
    } catch {}

    // 2. Sculpt initial geography preset or topography + configurable river parameters
    const topoMode = normalizeTopographyMode(config.topography);
    const riverMode = resolveRiverMode(config);
    const riverWidth = Math.max(8, Math.min(36, config.riverWidth ?? 18));
    const riverAngleDeg = config.riverAngleDeg ?? 20;
    const hillHeight = Math.max(4, Math.min(24, config.hillHeight ?? 12));
    const riverSpan = Math.round(targetMapSize * 0.4375);

    const riverCurves2D = riverMode !== 'none'
      ? computeRiverCurves(riverMode, riverAngleDeg, riverSpan)
      : [];

    if (config.geographicPreset && config.geographicPreset !== 'mainland' && this.terrain) {
      this.terrain.applyGeographicPresetInGame(config.geographicPreset, {
        preserveBuiltAreas: false,
        riverManager: this.riverManager,
      });
    } else if (topoMode === 'hills' && this.terrain) {
      if (typeof this.terrain.generateHillsWithHeight === 'function') {
        this.terrain.generateHillsWithHeight(hillHeight);
      } else if (typeof this.terrain.generateNaturalPerimeterHills === 'function') {
        this.terrain.generateNaturalPerimeterHills();
      }
    } else if (topoMode === 'river_valley' && this.terrain && typeof this.terrain.generateRiverValleySlope === 'function') {
      this.terrain.generateRiverValleySlope(riverCurves2D.map((c) => c.points));
    }

    let riverCurves: THREE.Vector3[][] = [];
    if (riverCurves2D.length > 0 && this.terrain) {
      if (typeof this.terrain.generateCustomRiverChannels === 'function') {
        riverCurves = this.terrain.generateCustomRiverChannels(
          riverCurves2D.map((c) => c.points),
          riverWidth,
          riverMode === 'confluence'
        );
      } else if (typeof this.terrain.generateTropicalRiverValley === 'function') {
        riverCurves = [this.terrain.generateTropicalRiverValley()];
      }
    }

    // 3. Layout template (blank, malioboro, modern_grid, radial_boulevard, waterfront_coastal)
    const presetCityData = createCustomMapCityData(config);
    if (presetCityData) {
      this.loadWorldState(presetCityData);
    }

    // Rebuild all road geometries and automatic concrete bridges across carved rivers
    if (riverCurves.length > 0 && this.roadManager) {
      this.roadManager.rebuildAll();
    }

    // Slope-aware lot cut-and-fill terracing & retaining skirts for generated hillside / valley / coastal buildings
    if (
      (config.topography && config.topography !== 'flat_plain') ||
      (config.geographicPreset && config.geographicPreset !== 'mainland') ||
      riverCurves.length > 0
    ) {
      for (const bld of this.buildingManager.buildings.values()) {
        bld.userData = { ...(bld.userData || {}) };
        const gradeRes = this.buildingManager.gradeTerrainForBuilding(bld);
        bld.position.y = gradeRes.targetY;
        bld.userData.gradedTerrace = true;
        bld.userData.terraceTargetY = gradeRes.targetY;
        bld.foundationSkirtDepth = undefined;
        this.buildingManager.updateBuilding(bld);
      }
      this.roadManager?.rebuildAll();
      this.buildingManager.updateAllEntranceWalkways();
      this.lotManager?.evaluateAllLots();
    }

    // 4. Initial tree scattering according to treeDensityPercent (0% - 100%)
    const treePercent = resolveTreeDensityPercent(config);
    if (treePercent <= 0) {
      if (config.layoutTemplate === 'blank_canvas') {
        this.landscapeManager.clearAll();
      }
    } else {
      const targetTreeCount = Math.round((treePercent / 100) * 85);
      const treeSpecies: LandscapeType[] = [
        'shade_tree',
        'tree_tabebuya_pink',
        'tree_tabebuya_gold',
        'tree_flamboyan',
        'tree_asam_jawa',
      ];
      const candidates = generateDeterministicTreeCandidates(targetTreeCount, 125);
      let seeded = 0;
      for (const cand of candidates) {
        if (seeded >= targetTreeCount) break;
        const { x: tx, z: tz, rotY, scale } = cand;
        const canopyRadius = 3.0 * scale;

        // Prevent underwater trees on ALL geographic presets (coastal_beach, island, archipelago, caldera_lake, river_valley)
        const elev = this.terrain ? this.terrain.getHeightAt(tx, tz) : 0;
        const isCoastalGeo =
          config.geographicPreset === 'coastal_beach' ||
          config.geographicPreset === 'island' ||
          config.geographicPreset === 'archipelago' ||
          config.geographicPreset === 'caldera_lake';
        const minDryElev = isCoastalGeo ? 0.30 : -0.15;
        if (this.terrain) {
          if (elev < minDryElev) continue;
          if (
            typeof (this.terrain as any).isPointInLakeWater === 'function' &&
            (this.terrain as any).isPointInLakeWater(tx, tz, 1.0)
          ) {
            continue;
          }
          if (this.riverManager && typeof this.riverManager.isPointInRiver === 'function' && this.riverManager.isPointInRiver(tx, tz)) {
            continue;
          }
        }

        // Avoid asphalt/sidewalks if roads exist
        if (this.roadManager && typeof this.roadManager.getNearestRoadSample === 'function') {
          const sample = this.roadManager.getNearestRoadSample(new THREE.Vector2(tx, tz));
          if (sample && sample.distance < sample.corridorHalfWidth + 2.5) {
            continue;
          }
        }

        // Enforce full oriented building canopy clearance (>= canopyRadius + 0.85m) so trees NEVER poke into rooms!
        if (this.buildingManager) {
          if (this.buildingManager.getBuildingAtPosition(tx, tz)) continue;
          const canopyClearance = Math.max(3.8, canopyRadius + 0.85);
          let tooCloseToBuilding = false;
          for (const bld of this.buildingManager.buildings.values()) {
            const dx = tx - bld.position.x;
            const dz = tz - bld.position.z;
            const rot = bld.rotationY || 0;
            const cosR = Math.cos(rot);
            const sinR = Math.sin(rot);
            const lx = dx * cosR - dz * sinR;
            const lz = dx * sinR + dz * cosR;
            if (
              Math.abs(lx) <= (bld.width || 10) * 0.5 + canopyClearance &&
              Math.abs(lz) <= (bld.length || 10) * 0.5 + canopyClearance
            ) {
              tooCloseToBuilding = true;
              break;
            }
          }
          if (tooCloseToBuilding) continue;
        }

        const species = treeSpecies[seeded % treeSpecies.length];
        this.landscapeManager.addItem(
          {
            id: `custom_tree_${seeded}_${Date.now()}`,
            type: species,
            position: new THREE.Vector3(tx, elev, tz),
            rotationY: rotY,
            radius: canopyRadius,
          },
          { skipAnimation: true }
        );
        seeded++;
      }
    }

    // Ensure all preset/custom landscape trees & props sit cleanly on graded terrain & outside asphalt
    if (this.landscapeManager && this.terrain) {
      this.landscapeManager.resnapAllPropsToTerrain(this.terrain, this.roadManager);
    }

    // Emit latest city stats to UIStore HUD
    if (this.onBuildingStatsChanged) {
      let totalFootprint = 0;
      for (const b of this.buildingManager.buildings.values()) {
        totalFootprint += BuildingManager.getBuildingGroundArea(b);
      }
      this.onBuildingStatsChanged(this.buildingManager.buildings.size, totalFootprint);
    }
    if (this.onRoadStatsChanged) {
      this.onRoadStatsChanged(this.roadManager.graph.getTotalLengthKm());
    }

    // 5. Start time and weather
    const startTime = typeof config.startTime === 'number' ? config.startTime : 8.5;
    this.setTimeOfDay(startTime, 172);
    this.setWeather('clear', true);
    this.ambientTrafficSystem?.rebuildAgents();
    this.ambientPedestrianSystem?.rebuildAgents();
    this.ambientCyclistSystem?.rebuildAgents();
    this.ambientTrafficSystem?.setTimeOfDay(startTime);
    this.ambientCyclistSystem?.setTimeOfDay(startTime);
    this.ambientTrafficSystem?.setEnabled(this.urbanLifeEnabled && !this.noVehicles);
    this.ambientCyclistSystem?.setEnabled(this.urbanLifeEnabled && !this.noVehicles);
    this.ambientPedestrianSystem?.setEnabled(this.urbanLifeEnabled && !this.noNpcs);
    this.indoorNpcSystem?.setTimeOfDay(startTime);
    this.indoorNpcSystem?.setEnabled(this.urbanLifeEnabled && !this.noNpcs);
    this.syncLotParkedVehicles();

    // Focus camera & run 5-stage GPU preload/warmup before revealing 3D canvas
    this.cameraController.resetCamera();
    this.cameraController.focusAt(new THREE.Vector3(0, 0, 0), 120);
    await this.preloadAndWarmupWorld();

    // 6. Persist map and metadata
    try {
      const currentCityData = CitySerializer.serialize(this);
      currentCityData.cityTitle = config.cityName || 'Kota Tropis Nusantara';
      const mapId = `custom_map_${Date.now()}`;
      await IndexedDBStorage.saveMapById(mapId, currentCityData.cityTitle, currentCityData);
      this.activeCityId = mapId;
      this.hasUnsavedChanges = false;
      try {
        useUIStore.getState().setActiveCityId(mapId);
        useUIStore.getState().setActiveMap(mapId, currentCityData.cityTitle);
        useUIStore.getState().setHasUnsavedChanges(false);
      } catch {}
      localStorage.setItem('arscity_last_custom_map_config', JSON.stringify(config));
      localStorage.setItem('arscity_current_active_map_id', mapId);
    } catch (err) {
      console.warn('[Engine] Failed to persist initial custom map to IndexedDB:', err);
    }

    return true;
  }

  /**
   * Highlights a specific violation in 3D for 2 seconds with a pulsing red/warning box and smooth camera focus
   */
  public highlightViolation(target: THREE.Object3D | THREE.Vector3, boxSize?: THREE.Vector3, durationMs: number = 2000): void {
    let focusPos: THREE.Vector3;
    let helper: THREE.BoxHelper | THREE.Mesh;

    if ((target as THREE.Object3D).isObject3D) {
      const obj = target as THREE.Object3D;
      focusPos = new THREE.Vector3();
      obj.getWorldPosition(focusPos);
      helper = new THREE.BoxHelper(obj, 0xff3b30);
      (helper.material as THREE.Material).transparent = true;
      (helper.material as THREE.Material).depthTest = false;
    } else {
      focusPos = (target as THREE.Vector3).clone();
      const size = boxSize || new THREE.Vector3(6, 4, 6);
      const geom = new THREE.BoxGeometry(size.x, size.y, size.z);
      const mat = new THREE.MeshBasicMaterial({
        color: 0xff3b30,
        wireframe: true,
        transparent: true,
        opacity: 0.9,
        depthTest: false,
      });
      const mesh = new THREE.Mesh(geom, mat);
      mesh.position.copy(focusPos);
      mesh.position.y += size.y / 2;
      helper = mesh;
    }

    this.scene.add(helper);
    this.cameraController.focusAt(focusPos, 24);

    const startTime = performance.now();
    const pulseInterval = setInterval(() => {
      const elapsed = performance.now() - startTime;
      if (elapsed > durationMs) {
        clearInterval(pulseInterval);
        this.scene.remove(helper);
        if ((helper as THREE.BoxHelper).isLineSegments) {
          (helper as THREE.BoxHelper).geometry?.dispose();
          ((helper as THREE.BoxHelper).material as THREE.Material)?.dispose();
        } else if ((helper as THREE.Mesh).isMesh) {
          (helper as THREE.Mesh).geometry?.dispose();
          ((helper as THREE.Mesh).material as THREE.Material)?.dispose();
        }
      } else {
        const pulse = 0.5 + 0.5 * Math.sin((elapsed / 200) * Math.PI);
        const mat = (helper as any).material;
        if (mat) {
          mat.opacity = 0.4 + 0.6 * pulse;
        }
      }
    }, 30);
  }

  public handleResize = (): void => {
    if (!this.container) return;
    const width = this.container.clientWidth;
    const height = this.container.clientHeight;
    if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) {
      return;
    }

    this.renderer.setSize(width, height);
    this.cameraController.handleResize();
    this.postProcessingManager.setSize(width, height);
    this.planarReflectionPass.setSize(width, height);
  };

  /**
   * SimCity Architectural Data Lens / Maquette Mode:
   * Overrides scene materials with architectural matte white maquette and dynamically
   * color-codes evaluated buildings and lots based on regulatory compliance, microclimate,
   * flood runoff, or 400m walkability.
   * Switching back to 'none' instantly restores authentic PBR materials in 0ms.
   */
  public setMaquetteDataLens(lens: MaquetteDataLensType): void {
    // 1. Instantly restore original materials (0ms) if already in maquette mode
    if (this.maquetteOriginalMaterials.size > 0) {
      for (const [mesh, origMat] of this.maquetteOriginalMaterials.entries()) {
        mesh.material = origMat;
      }
      this.maquetteOriginalMaterials.clear();
    }
    this.terrain?.setMaterialOverride(null);

    this.currentMaquetteLens = lens;
    if (lens === 'none') return;

    const mq = MaterialLibrary.getInstance().maquetteMaterials;

    // 2. Override Terrain (including modular 200m chunks) with matte off-white
    if (this.terrain && this.terrain.mesh) {
      this.maquetteOriginalMaterials.set(this.terrain.mesh, this.terrain.mesh.material);
      this.terrain.setMaterialOverride(mq.terrain);
    }

    // 3. Override Road Network with neutral off-white road matte
    if (this.roadManager && this.roadManager.masterGroup) {
      this.roadManager.masterGroup.traverse((child) => {
        if ((child as THREE.Mesh).isMesh) {
          const mesh = child as THREE.Mesh;
          if (!this.maquetteOriginalMaterials.has(mesh)) {
            this.maquetteOriginalMaterials.set(mesh, mesh.material);
          }
          mesh.material = mq.road;
        }
      });
    }

    // 4. Evaluate Buildings dynamically based on the selected Data Lens
    let cityScoreCache: any = null;
    if (lens === 'walkability') {
      cityScoreCache = cityScoreAnalyzer.evaluateCity(
        this.buildingManager,
        this.roadManager,
        this.landscapeManager,
        this.lotManager
      );
    }

    for (const bld of this.buildingManager.buildings.values()) {
      let targetMat = mq.neutral;

      if (lens === 'kdb_gsb') {
        const lot = this.lotManager.getLotForBuilding(bld.id);
        if (lot) {
          if (lot.violations.length > 0) {
            targetMat = mq.bad;
          } else if (lot.metrics.kdbPercent > (ZONE_RULES[lot.zone]?.maxKDB * 0.85)) {
            targetMat = mq.warn;
          } else {
            targetMat = mq.good;
          }
        }
      } else if (lens === 'solar_vent') {
        const report = this.ventilationAnalyzer.analyzeBuilding(bld.id);
        if (report) {
          if (report.hasCrossVentilation && report.comfortRating === 'Nyaman Alami') {
            targetMat = mq.good;
          } else if (report.hasCrossVentilation || report.overhangMeters >= 1.0) {
            targetMat = mq.warn;
          } else {
            targetMat = mq.bad;
          }
        }
      } else if (lens === 'runoff') {
        const lot = this.lotManager.getLotForBuilding(bld.id);
        if (lot) {
          const flood = runoffSimulator.evaluateLotFlooding(lot, this.landscapeManager, 60.0, this.lotManager);
          if (flood.riskLevel === 'safe') {
            targetMat = mq.good;
          } else if (flood.riskLevel === 'warning') {
            targetMat = mq.warn;
          } else {
            targetMat = mq.bad;
          }
        }
      } else if (lens === 'walkability') {
        if (cityScoreCache?.isolatedBuildingIds?.includes(bld.id)) {
          targetMat = mq.bad;
        } else {
          let isWalkable = false;
          for (const fac of (cityScoreCache?.facilities || [])) {
            const dist = this.roadManager.graph.getNetworkWalkDistance(fac.position, bld.position, 400);
            if (dist !== null && dist <= 400) {
              isWalkable = true;
              break;
            }
          }
          targetMat = isWalkable ? mq.good : mq.warn;
        }
      } else if (lens === 'acoustic') {
        const report = acousticAnalyzer.evaluateBuilding(
          bld,
          this.roadManager,
          this.landscapeManager,
          this.buildingManager,
          this.lotManager
        );
        if (report.status === 'calm') {
          targetMat = mq.good;
        } else if (report.status === 'moderate') {
          targetMat = mq.warn;
        } else {
          targetMat = mq.bad;
        }
      } else if (lens === 'street_aesthetic') {
        let nearestEdge: any = null;
        let minDistSq = Infinity;
        if (this.roadManager && this.roadManager.graph) {
          for (const edge of this.roadManager.graph.edges.values()) {
            const p1 = this.roadManager.graph.nodes.get(edge.startNodeId)?.position;
            const p2 = this.roadManager.graph.nodes.get(edge.endNodeId)?.position;
            if (!p1 || !p2) continue;
            const segLenSq = (p2.x - p1.x) ** 2 + (p2.z - p1.z) ** 2;
            let t = 0;
            if (segLenSq > 0.001) {
              t = Math.max(0, Math.min(1, ((bld.position.x - p1.x) * (p2.x - p1.x) + (bld.position.z - p1.z) * (p2.z - p1.z)) / segLenSq));
            }
            const projX = p1.x + t * (p2.x - p1.x);
            const projZ = p1.z + t * (p2.z - p1.z);
            const dSq = (bld.position.x - projX) ** 2 + (bld.position.z - projZ) ** 2;
            if (dSq < minDistSq) {
              minDistSq = dSq;
              nearestEdge = edge;
            }
          }
        }

        if (nearestEdge) {
          const profile = ROAD_PROFILES[nearestEdge.type as keyof typeof ROAD_PROFILES] || { width: 12.0 };
          const roadWidth = nearestEdge.customProfile?.width || profile.width || 12.0;
          const bldHeight = Math.max(3.0, (bld.floorCount || 1) * 3.2);
          let hasTrees = false;
          if (this.landscapeManager) {
            for (const item of this.landscapeManager.items.values()) {
              if (item.type.includes('tree') || item.type.includes('pohon') || item.type.includes('palm') || item.type.includes('ketapang')) {
                const d = Math.hypot(item.position.x - bld.position.x, item.position.z - bld.position.z);
                if (d <= 20.0) {
                  hasTrees = true;
                  break;
                }
              }
            }
          }

          const corridor = analyzeStreetCorridor({
            averageBuildingHeightMeters: bldHeight,
            streetWidthMeters: roadWidth,
            hasTrees,
            buildingHeightsInRowFloors: [bld.floorCount || 1]
          });

          if (corridor.overallStreetAestheticScore >= 75) {
            targetMat = mq.good;
          } else if (corridor.overallStreetAestheticScore >= 50) {
            targetMat = mq.warn;
          } else {
            targetMat = mq.bad;
          }
        } else {
          targetMat = mq.warn;
        }
      }

      // Apply material to all meshes in this building group
      const grp = this.buildingManager.getBuildingGroup(bld.id);
      if (grp) {
        grp.traverse((child) => {
          if ((child as THREE.Mesh).isMesh) {
            const mesh = child as THREE.Mesh;
            if (!this.maquetteOriginalMaterials.has(mesh)) {
              this.maquetteOriginalMaterials.set(mesh, mesh.material);
            }
            mesh.material = targetMat;
          }
        });
      }
    }
  }

  /**
   * Returns active GPU diagnostic telemetry (Renderer, Vendor, Discrete GPU, Max Anisotropy, VRAM/Texture Tier)
   */
  public getGpuInfo(): GpuDiagnostics {
    if (!this.gpuDiagnostics) {
      this.gpuDiagnostics = detectGpuDiagnostics(
        this.renderer.getContext(),
        this.renderer.capabilities.getMaxAnisotropy()
      );
    }
    return this.gpuDiagnostics;
  }

  /**
   * Tahap 2 (T2.6): Real-time telemetry for 3-zone spatial LOD counts across buildings and landscape
   */
  public getLODZoneCounts(): {
    zone0: number;
    zone1: number;
    zone2: number;
    totalBuildings: number;
    totalLandscape: number;
  } {
    const bCounts = this.buildingManager
      ? this.buildingManager.currentLodZoneCounts
      : { zone0: 0, zone1: 0, zone2: 0, totalBuildings: 0 };
    let l0 = 0;
    let l1 = 0;
    let l2 = 0;
    if (this.landscapeManager) {
      for (const z of (this.landscapeManager as any).itemZones.values()) {
        if (z === 0) l0++;
        else if (z === 1) l1++;
        else if (z === 2) l2++;
      }
    }
    return {
      zone0: bCounts.zone0,
      zone1: bCounts.zone1,
      zone2: bCounts.zone2,
      totalBuildings: bCounts.totalBuildings,
      totalLandscape: l0 + l1 + l2,
    };
  }

  public dispose(): void {
    this.isDisposed = true;
    this.unsubscribeDesktopModsHotReload?.();
    this.unsubscribeDesktopModsHotReload = null;
    this.stop();
    this.setMaquetteDataLens('none');
    this.renderer.domElement.removeEventListener('click', this.onCanvasClick);
    this.renderer.domElement.removeEventListener('pointerdown', this.onCanvasPointerDown);
    window.removeEventListener('pointerup', this.onCanvasPointerUp);
    window.removeEventListener('pointercancel', this.onWindowPointerCancel);
    window.removeEventListener('blur', this.onWindowPointerCancel);
    this.renderer.domElement.removeEventListener('webglcontextlost', this.onContextLost);
    this.renderer.domElement.removeEventListener('webglcontextrestored', this.onContextRestored);
    window.removeEventListener('keydown', this.onWindowKeyDown);
    window.removeEventListener('resize', this.handleResize);

    this.postProcessingManager.dispose();
    this.planarReflectionPass.dispose();
    this.measurementTool.dispose();
    this.demolishTool.dispose();
    this.terraformTool.dispose();
    this.riverTool.dispose();
    this.riverManager.dispose();
    this.floorPlanAnnotationOverlay.dispose();
    this.runoffOverlay.dispose();
    this.cityScoreOverlay.dispose();
    this.underlayPlanManager.dispose();
    this.sectionCutManager.dispose();
    this.ventilationAnalyzer.dispose();
    this.solarAnalyzer.dispose();
    this.landscapeTool.dispose();
    this.landscapeManager.dispose();
    this.ambientTrafficSystem?.dispose();
    this.ambientCyclistSystem?.dispose();
    this.ambientPedestrianSystem?.dispose();
    this.indoorNpcSystem?.dispose();
    this.maquetteModeController?.dispose();
    this.floodSimulationSystem?.dispose();
    this.splashParticlePool?.dispose();
    this.venturiWindCorridorSystem?.dispose();
    this.volumetricSunbeamSystem?.dispose();
    this.chronoUrbanismSystem?.dispose();
    this.cityEventManager?.dispose();
    this.trafficSignalSystem?.dispose();
    this.brtTransitManager?.dispose();
    this.railTool?.dispose();
    this.railTransitSystem?.dispose();
    this.citizenTripManager?.dispose();
    this.transitWalkabilitySystem?.dispose();
    this.subsurfaceUtilityManager?.dispose();
    this.marineAndSkyEcosystem?.dispose();
    this.dataOverlayManager?.dispose();
    this.zoneTool.dispose();
    this.lotManager.dispose();
    this.footprintTool.dispose();
    this.buildingTool.dispose();
    this.buildingManager.dispose();
    this.roadTool.dispose();
    this.roadManager.dispose();
    this.raycastManager.dispose();
    this.gridSystem.dispose();
    this.terrain.dispose();
    this.lightingSystem.dispose();
    this.weatherSystem.dispose();
    this.cameraController.dispose();
    this.buildingGizmoManager.dispose();
    this.spatialHighlighter.dispose();
    this.sunPathVisualizer.dispose();
    this.springAnimator.clear();
    this.constructionAnimator.clear();

    this.renderer.dispose();
    if (this.renderer.domElement.parentElement) {
      this.renderer.domElement.parentElement.removeChild(this.renderer.domElement);
    }
  }
}
