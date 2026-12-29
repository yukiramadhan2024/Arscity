import * as THREE from 'three';
import { CameraController } from './CameraController';
import {
  LightingSystem,
  GeographicAtmospherePreset,
  type CloudDensityMode,
} from './LightingSystem';
import { PlanarReflectionPass } from './PlanarReflectionPass';
import { type FpsCapOption, normalizeFpsCapOption } from '../desktop/DesktopBridge';
import { Terrain, GeographicPresetMode } from '../../world/Terrain';
import { GridSystem } from '../../world/GridSystem';
import { WeatherSystem, WeatherType } from '../../world/WeatherSystem';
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
import { LandscapeManager } from '../../world/LandscapeManager';
import { LandscapeTool } from '../../tools/LandscapeTool';
import { MaterialLibrary } from '../../materials/MaterialLibrary';
import { GraphicsQuality } from './GraphicsPresets';
import { GpuDiagnostics, detectGpuDiagnostics } from './GpuDiagnostics';
import { PostProcessingManager } from './PostProcessingManager';
import { CitySaveData } from '../../io/CitySerializer';
import { type CustomMapConfig, type GameMode } from '../../world/MapCustomGenerator';

export type { CustomMapConfig, GameMode };
import { AmbientTrafficSystem, UrbanLifeDensity } from '../../simulation/AmbientTrafficSystem';
import { AmbientCyclistSystem } from '../../simulation/AmbientCyclistSystem';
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
import {
  WasmCoreBridge,
  WasmCoreInstance,
  VisibilityCullerAdapter,
  type VisibilityCullResult,
} from '../../wasm/WasmCoreBridge';
import { BuildingGizmoManager } from './BuildingGizmoManager';
import { SpatialHighlighter } from './SpatialHighlighter';
import { SunPathVisualizer } from './SunPathVisualizer';
import { springAnimator, SpringAnimator } from './SpringAnimator';
import { constructionAnimator, ConstructionAnimator } from '../ConstructionAnimator';
import { FirstPersonController } from './FirstPersonController';
import { CinematicDroneController } from './CinematicDroneController';
import { spatialAudio } from '../../audio/SpatialAudioSystem';
import { proceduralAudio } from '../../audio/ProceduralAudio';
import { blenderAssetManager, type BlenderAssetStatusSummary } from '../../assets/BlenderAssetManager';
import { RoadPropPlacer } from '../../roads/RoadPropPlacer';
import { InteriorInteractiveSystem } from '../../buildings/InteriorInteractiveSystem';
import { RiverManager } from '../../world/RiverManager';
import { RiverTool } from '../../tools/RiverTool';
import { TerraformTool } from '../../tools/TerraformTool';
import { DemolishTool } from '../../tools/DemolishTool';
import { useUIStore } from '../../ui/state/useUIStore';
import { showSnackbar } from '../../ui/state/useSnackbarStore';
import { analyzeStreetCorridor } from '../../aesthetics';
import {
  IdleShaderWarmupScheduler,
  type IdleShaderWarmupTelemetry,
} from './IdleShaderWarmupScheduler';
import {
  clearCurrentWorldResources,
  disposeEngineResources,
  type WorldClearDisposalReport,
} from './EngineDisposalHelper';
import {
  expandMapBoundsImpl,
  enterGameplayFromTitleBackdropImpl,
  enterTitleAttractFromCurrentWorldImpl,
  handleContextRestoredImpl,
  initializeCustomMapImpl,
  loadMapImpl,
  loadTitleBackdropImpl,
  loadWorldStateImpl,
  preloadAndWarmupWorldImpl,
  prewarm2DShadersIfNeededImpl,
  setGraphicsQualityImpl,
} from './EngineSceneLifecycle';
import {
  computeCameraDistanceToWaterMImpl,
  evaluateBuildingFrustumVisibilityImpl,
  resolveActivePlanarWaterContextImpl,
  stepEngineFrame,
} from './EngineFrameLoopHelper';
import {
  clearViolationHighlightsImpl,
  handleCanvasClickImpl,
  handleCanvasPointerDownImpl,
  handleCanvasPointerUpImpl,
  handleWindowPointerCancelImpl,
  highlightViolationImpl,
  set2DFloorImpl,
  set2DPlanModeImpl,
  setArchitecturalWorkModeImpl,
  setCameraModeImpl,
  setMaquetteDataLensImpl,
  type ActiveViolationHighlight,
} from './EngineInputAndLensHelper';

export type MaquetteDataLensType =
  | 'none'
  | 'kdb_gsb'
  | 'solar_vent'
  | 'runoff'
  | 'walkability'
  | 'acoustic'
  | 'street_aesthetic';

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
  public readonly idle2DWarmupScheduler: IdleShaderWarmupScheduler = new IdleShaderWarmupScheduler();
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
  public readonly visibilityCuller: VisibilityCullerAdapter = WasmCoreBridge.createVisibilityCuller();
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
  private readonly activeViolationHighlights: Set<ActiveViolationHighlight> = new Set();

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
  public lastWorldDisposalReport: WorldClearDisposalReport | null = null;

  public is2DPlanMode: boolean = false;
  public active2DFloorIndex: number = 0;
  public previousCameraMode: 'orbit' | 'first_person' | 'cinematic_drone' = 'orbit';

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
      logarithmicDepthBuffer: true,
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

    // Rivers, Terraforming & Demolition
    this.riverManager = new RiverManager(this.scene, this.terrain);
    this.riverTool = new RiverTool(this, this.raycastManager, this.scene);
    this.terraformTool = new TerraformTool(this, this.raycastManager, this.scene);
    this.demolishTool = new DemolishTool(this, this.raycastManager, this.scene);
    this.zoneTool.setEngine(this);

    // Wire dependencies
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

    // Living Nusantara Engine subsystems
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
    this.brtTransitManager.setTrafficSignalQuery(
      (x, z, dirX, dirZ) =>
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

    // Non-blocking hydration of permanent IndexedDB + Desktop Mods/ Blender .glb overrides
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

    // Non-blocking C++20/WASM SIMD128 Core attachment
    WasmCoreBridge.init().then((ready) => {
      if (!ready || this.isDisposed) return;
      const core = WasmCoreBridge.createInstanceSync();
      if (!core) return;
      this.wasmCore = core;
      this.visibilityCuller.attachWasmCore(core);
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

  /**
   * Starts progressive <= 4ms idle 2D Denah shader compilation during Title Screen attract-orbit frames.
   */
  public startIdle2DShaderWarmup(): void {
    if (this.has2DShadersPrewarmed || this.isDisposed) return;
    this.slicePlane.constant = this.compute2DSliceHeight(this.active2DFloorIndex);
    this.idle2DWarmupScheduler.schedule({
      scene: this.scene,
      orthoCamera: this.cameraController.orthoCamera,
      renderer: this.renderer,
      slicePlane: this.slicePlane,
      onComplete: () => {
        if (!this.isDisposed) {
          this.has2DShadersPrewarmed = true;
        }
      },
    });
  }

  /**
   * Immediately cancels any pending progressive idle 2D shader warmup slices.
   */
  public cancelIdle2DShaderWarmup(reason: string = 'cancelled'): void {
    this.idle2DWarmupScheduler.cancel(reason);
  }

  /**
   * Advances progressive idle 2D shader warmup by one bounded <= 4ms slice.
   */
  public stepIdle2DShaderWarmup(budgetMs: number = IdleShaderWarmupScheduler.DEFAULT_MAX_SLICE_MS): boolean {
    return this.idle2DWarmupScheduler.stepSlice(budgetMs);
  }

  public getIdle2DShaderWarmupTelemetry(): IdleShaderWarmupTelemetry {
    return this.idle2DWarmupScheduler.getTelemetry();
  }

  public clearActiveViolationHighlights(): number {
    return clearViolationHighlightsImpl(this, this.activeViolationHighlights);
  }

  private onContextLost = (e: Event): void => {
    e.preventDefault();
    console.warn('[Engine] WebGL context lost. Pausing render loop and preserving city state...');
    this.cancelIdle2DShaderWarmup('webgl_context_lost');
    this.stop();
  };

  private onContextRestored = (): void => {
    console.info('[Engine] WebGL context restored. Rebuilding GPU resources and city meshes...');
    this.handleContextRestored();
  };

  public handleContextRestored(): void {
    handleContextRestoredImpl(this);
  }

  private onCanvasClick = (e: MouseEvent): void => {
    handleCanvasClickImpl(this, e);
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
    handleCanvasPointerDownImpl(this, e);
  };

  private onCanvasPointerUp = (e: PointerEvent): void => {
    handleCanvasPointerUpImpl(this, e);
  };

  private onWindowPointerCancel = (): void => {
    handleWindowPointerCancelImpl(this);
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

  public compute2DSliceHeight(floorIndex: number, targetX?: number, targetZ?: number): number {
    const selectedFloor = Math.max(1, Math.floor(floorIndex) + 1);
    let focusGroundY = 0;
    if (this.terrain) {
      const qx = targetX ?? this.cameraController?.target?.x ?? 0;
      const qz = targetZ ?? this.cameraController?.target?.z ?? 0;
      focusGroundY = this.terrain.getHeightAt(qx, qz);
    }
    return focusGroundY + (selectedFloor - 1) * 3.6 + 2.2;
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
    set2DPlanModeImpl(this, enabled);
  }

  public set2DFloor(floorIndex: number): void {
    set2DFloorImpl(this, floorIndex);
  }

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
    setCameraModeImpl(this, mode);
  }

  public start(): void {
    if (this.isRunning) return;
    this.isRunning = true;
    this.clock.start();
    this.loop();
  }

  public stop(): void {
    this.isRunning = false;
    this.cancelIdle2DShaderWarmup('engine_stop');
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

  public resolveActivePlanarWaterContext(): { hasWater: boolean; waterLevelY: number } {
    return resolveActivePlanarWaterContextImpl(this);
  }

  /**
   * Evaluates 6-plane frustum + distance LOD culling across active building bounding spheres
   * via C++20/WASM SIMD128 VisibilityCullerKernel (with 100%-parity TS fallback & zero allocs).
   */
  public evaluateBuildingFrustumVisibility(
    camera?: THREE.Camera,
    lod0Dist: number = 85,
    lod1Dist: number = 220,
    maxDist: number = 1400
  ): VisibilityCullResult {
    return evaluateBuildingFrustumVisibilityImpl(this, camera, lod0Dist, lod1Dist, maxDist);
  }

  private loop = (): void => {
    if (!this.isRunning) return;

    this.animationFrameId = requestAnimationFrame(this.loop);

    if (this._isPreloadWarmupActive) return;

    const now = performance.now();

    if (this.fpsCap > 0) {
      const minIntervalMs = 1000 / this.fpsCap;
      if (this.lastRenderedFrameMs > 0 && now - this.lastRenderedFrameMs < minIntervalMs - 0.75) {
        return;
      }
    }
    this.lastRenderedFrameMs = now;

    if (this.isLowPowerMode && this.frameCount % 4 !== 0) {
      this.frameCount++;
      return;
    }

    const rawDelta = this.clock.getDelta();
    const deltaTime = Math.min(rawDelta, 0.05);

    this.frameCount++;
    if (now - this.lastFpsUpdateTime >= 500) {
      this.currentFps = Math.round((this.frameCount * 1000) / (now - this.lastFpsUpdateTime));
      this.frameCount = 0;
      this.lastFpsUpdateTime = now;
      if (this.onFpsUpdate) this.onFpsUpdate(this.currentFps);
    }

    stepEngineFrame(this, deltaTime);
  };

  public setUIInteractionActive(active: boolean): void {
    this.isUIInteractionActive = active;
    if (this.uiInteractionDebounceTimer !== null) {
      window.clearTimeout(this.uiInteractionDebounceTimer);
      this.uiInteractionDebounceTimer = null;
    }

    if (!active) {
      this.uiInteractionDebounceTimer = window.setTimeout(() => {
        this.lightingSystem.markShadowsDirty();
        if (this.solarAnalyzer && this.solarAnalyzer.isHeatmapActive) {
          this.solarAnalyzer.setHeatmapVisible(
            true,
            this.lightingSystem.currentHour,
            this.lightingSystem.currentDayOfYear
          );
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
    const occBucket = Math.floor((((hour % 24) + 24) % 24) * 2);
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

  public computeCameraDistanceToWaterM(camPos: THREE.Vector3): number {
    return computeCameraDistanceToWaterMImpl(this, camPos);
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
    setArchitecturalWorkModeImpl(this, mode, building);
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
    this.buildingManager?.refreshNightLighting(
      this.lightingSystem.currentNightGlowFactor,
      this.lightingSystem.currentHour
    );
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
    this.buildingManager?.refreshNightLighting(
      this.lightingSystem.currentNightGlowFactor,
      this.lightingSystem.currentHour
    );
    this.ambientTrafficSystem?.setTimeOfDay(cfg.hour);
    this.ambientTrafficSystem?.setWeather(nextWeather);
    this.cityEventManager?.setWeather(nextWeather);
    this.chronoUrbanismSystem?.update(0, cfg.hour, nextWeather);
    this.sunPathVisualizer?.updateTime(cfg.hour, this.lightingSystem, this.lightingSystem.currentDayOfYear);
    try {
      useUIStore.setState({ timeOfDay: cfg.hour, weather: nextWeather });
    } catch {}
  }

  public expandMapBounds(newSize: number): {
    oldSize: number;
    newSize: number;
    preservedCenterHeight: number;
    plantedInNewBelt: number;
  } {
    return expandMapBoundsImpl(this, newSize);
  }

  public setGridSnap(step: number): void {
    this.gridSystem.setSnapStep(step);
  }

  public toggleGrid(visible: boolean): void {
    this.gridSystem.setVisible(visible);
  }

  public setGraphicsQuality(level: GraphicsQuality): void {
    setGraphicsQualityImpl(this, level);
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

  public async preloadAndWarmupWorld(
    onProgress?: (p: WorldPreloadProgress) => void,
    options?: { skip2DPlanPrecompile?: boolean; warmupFrameCount?: number }
  ): Promise<WorldPreloadSummary> {
    return preloadAndWarmupWorldImpl(this, onProgress, options);
  }

  public clearCurrentWorld(): void {
    this.lastWorldDisposalReport = clearCurrentWorldResources(this);
  }

  public loadWorldState(data: CitySaveData): boolean {
    return loadWorldStateImpl(this, data);
  }

  public enforceRoadClearance(): void {
    this.roadManager.enforceRoadClearance(this.landscapeManager, this.lotManager, this.buildingManager);
  }

  public async prewarm2DShadersIfNeeded(): Promise<void> {
    return prewarm2DShadersIfNeededImpl(this);
  }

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
    return loadTitleBackdropImpl(this, options);
  }

  public enterGameplayFromTitleBackdrop(): void {
    enterGameplayFromTitleBackdropImpl(this);
  }

  public enterTitleAttractFromCurrentWorld(): {
    id: string;
    name: string;
    mapType: 'saved' | 'simpang_layang' | 'malioboro' | 'empty';
    buildingCount: number;
    roadLengthKm: number;
    timeOfDay: number;
  } {
    return enterTitleAttractFromCurrentWorldImpl(this);
  }

  public async loadMap(
    mapType: 'empty' | 'malioboro' | 'simpang_layang' | 'saved',
    mapId?: string,
    customData?: CitySaveData
  ): Promise<boolean> {
    return loadMapImpl(this, mapType, mapId, customData);
  }

  public async initializeCustomMap(config: CustomMapConfig): Promise<boolean> {
    return initializeCustomMapImpl(this, config);
  }

  public highlightViolation(
    target: THREE.Object3D | THREE.Vector3,
    boxSize?: THREE.Vector3,
    durationMs: number = 2000
  ): void {
    highlightViolationImpl(this, this.activeViolationHighlights, target, boxSize, durationMs);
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

  public setMaquetteDataLens(lens: MaquetteDataLensType): void {
    setMaquetteDataLensImpl(this, this.maquetteOriginalMaterials, lens, analyzeStreetCorridor);
  }

  public getGpuInfo(): GpuDiagnostics {
    if (!this.gpuDiagnostics) {
      this.gpuDiagnostics = detectGpuDiagnostics(
        this.renderer.getContext(),
        this.renderer.capabilities.getMaxAnisotropy()
      );
    }
    return this.gpuDiagnostics;
  }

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
    disposeEngineResources(this);
  }
}
