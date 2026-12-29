import * as THREE from 'three';
import { BuildingManager } from '../../buildings/BuildingManager';
import { Terrain } from '../../world/Terrain';
import { InteriorInteractiveSystem, InteractiveSeat } from '../../buildings/InteriorInteractiveSystem';
import { proceduralAudio, FootstepMaterial } from '../../audio/ProceduralAudio';
import { acousticAnalyzer } from '../../analysis/AcousticAnalyzer';
import { PolygonMath } from '../math/PolygonMath';
import {
  doesRayIntersectCachedSphere,
  getCachedWorldBoundingSphere,
  isObjectHierarchyVisible
} from './RaycastManager';
import { BuildingInstance, PREFAB_CATALOG } from '../../buildings/PrefabTypes';
import { LandscapeItem } from '../../world/LandscapeManager';
import { useUIStore } from '../../ui/state/useUIStore';
import {
  FirstPersonFurnitureBuilder,
  FIRST_PERSON_FURNITURE_CATALOG,
  FIRST_PERSON_EXTERIOR_CATALOG,
  FIRST_PERSON_MATERIAL_PALETTE,
  FurnitureCatalogItem,
  FurnitureSlotType,
  computeRotatedFurnitureHalfExtents,
  getIndoorHotbarItems,
  getOutdoorHotbarItems
} from '../../buildings/FirstPersonFurnitureCatalog';
import {
  PlaceFurnitureCommand,
  RemoveFurnitureCommand,
  MoveFurnitureCommand,
  AutoFurnishRoomCommand,
  PaintSurfaceCommand,
  PlacedFurnitureData,
  AddBuildingCommand,
  AddLandscapeItemCommand
} from '../commands/CityCommands';
import { showSnackbar } from '../../ui/state/useSnackbarStore';
import { WasmCoreBridge, WasmCoreInstance } from '../../wasm/WasmCoreBridge';
import { WasmPhase3Batch, WasmFurnitureColliderInput } from '../../wasm/WasmPhase3Batch';
import type { Engine } from './Engine';
import type { VehicleArchetype } from '../../simulation/ProceduralVehicleBuilder';
import {
  ProceduralVehicleBuilder,
  VEHICLE_PAINT_PALETTE,
  isScooterArchetype,
} from '../../simulation/ProceduralVehicleBuilder';
import {
  computeSafeVehicleExitPoint,
  createStandaloneVehicleVisual,
  DrivableVehiclePhysics,
  SkidmarkPool,
  TireSmokePool,
  smoothDampVec3,
  type EnterableVehicleCandidate,
  type VehicleCameraMode,
  type VehicleGear,
  type VehicleVisualHandle,
} from '../../simulation/DrivableVehicleController';
import { PlayerAvatarMesh } from '../../simulation/PlayerAvatarMesh';
import {
  loadSavedPlayerAvatarConfig,
  savePlayerAvatarConfig,
  type PlayerAvatarConfig,
  type PlayerPerspectiveMode,
} from '../../simulation/PlayerAvatarTypes';

const FURNITURE_CATALOG_BY_ID = new Map<string, FurnitureCatalogItem>(
  FIRST_PERSON_FURNITURE_CATALOG.map((it) => [it.id, it])
);

export { computeRotatedFurnitureHalfExtents };

export interface MicroRoomMetrics {
  roomId: string;
  roomName: string;
  floorLabel: string;
  areaM2: number;
  lux: number;
  sniLuxStatus: 'Optimum (SNI)' | 'Cukup' | 'Kurang Cahaya' | 'Terlalu Terang';
  ach: number;
  temperatureC: number;
  noiseDba: number;
  acousticStatusLabel: 'Tenang' | 'Sedang' | 'Bising';
  doorOpenRatio: number;
  treeBufferDba: number;
  neighborShadowOcclusion: number;
  blockingNeighborName: string | null;
  activeSunbeamCount: number;
  interiorVariantName: string;
}

export interface FirstPersonState {
  isActive: boolean;
  position: THREE.Vector3;
  yaw: number;
  pitch: number;
  isGrounded: boolean;
  isSprinting: boolean;
  isUnderRoof: boolean;
  insideBuildingId: string | null;
  insideBuildingName: string | null;
  currentFloor: number;
  totalFloors: number;
  isSeated: boolean;
  nearbySeatLabel: string | null;
  // Enhanced First-Person Builder Mode
  activeDockTab: 'furniture' | 'exterior' | 'tools' | null;
  selectedFurnitureId: string;
  selectedExteriorId: string;
  selectedMaterialId: string;
  activeTool: 'pointer' | 'material_painter' | 'laser_measure';
  isPlacementValid: boolean;
  hoveredFurnitureName: string | null;
  hoveredDoorLabel: string | null;
  canSit: boolean;
  laserDistanceM: number | null;
  reticleActionLabel: string | null;
  pendingFurnitureSlot?: FurnitureSlotType;
  pendingParentId?: string;
  fpHandsFreeMode: boolean;
  fpGhostWalkXRay: boolean;
  isDrawerOpen: boolean;
  isGrabbingFurniture?: boolean;
  isFloorFading?: boolean;
  isDrivingMode?: boolean;
  isVehicleHeadlightOn?: boolean;
  nearbyVehicleLabel?: string | null;
  nearbyVehicleKind?: VehicleArchetype | null;
  activeVehicleLabel?: string | null;
  activeVehicleKind?: VehicleArchetype | null;
  activeVehicleColorHex?: number | null;
  vehicleSpeedKmh?: number;
  vehicleGear?: VehicleGear;
  vehicleCameraMode?: VehicleCameraMode;
  vehicleDriftIntensity?: number;
  vehicleIsDrifting?: boolean;
  vehicleTrauma?: number;
  vehicleHornActive?: boolean;
  perspectiveMode?: PlayerPerspectiveMode;
  isRidingTrain?: boolean;
  nearbyTrainLabel?: string | null;
  activeTrainLabel?: string | null;
  trainSpeedKmh?: number;
  trainActiveStationName?: string | null;
  isRidingBrtBus?: boolean;
  nearbyBrtBusLabel?: string | null;
  activeBrtBusLabel?: string | null;
  brtBusSpeedKmh?: number;
  brtBusActiveStopName?: string | null;
}

export class FirstPersonController {
  private camera: THREE.PerspectiveCamera;
  private domElement: HTMLElement;
  private buildingManager?: BuildingManager;
  private terrain?: Terrain;
  public engine?: Engine;

  public isActive: boolean = false;
  public position: THREE.Vector3 = new THREE.Vector3(0, 1.65, 0);
  public yaw: number = 0;
  public pitch: number = 0;

  // Speeds & Physics
  public walkSpeed: number = 4.0;   // m/s
  public sprintSpeed: number = 7.5; // m/s
  public drivingSpeed: number = 14.5; // m/s (Driving Mode V)
  public drivingBoostSpeed: number = 22.0; // m/s (Shift in Driving Mode)
  public jumpSpeed: number = 6.0;   // m/s
  public gravity: number = -18.0;   // m/s²
  public eyeHeight: number = 1.65;  // Human scale 1.65m
  public ceilingHeadClearance: number = 0.25; // 0.25m head clearance from ceiling

  // Driving Mode (Key V / F) & Single Vehicle-Nose Headlight SpotLight (Arscity v5.0+)
  public isDrivingMode: boolean = false;
  public vehicleHeadlight: THREE.SpotLight | null = null;
  public vehicleHeadlightTarget: THREE.Object3D | null = null;
  public isVehicleHeadlightOn: boolean = false;
  public nearbyVehicle: EnterableVehicleCandidate | null = null;
  public activeVehiclePhysics: DrivableVehiclePhysics = new DrivableVehiclePhysics();
  public activeVehicleVisual: VehicleVisualHandle | null = null;
  public skidmarkPool: SkidmarkPool | null = null;
  public tireSmokePool: TireSmokePool | null = null;
  public vehicleCameraMode: VehicleCameraMode = 'chase';
  private manualHeadlightOverride: boolean | null = null;
  private hasActiveRealWorldVehicle: boolean = false;
  private drivingCameraPos: THREE.Vector3 = new THREE.Vector3();
  private drivingCameraVel: THREE.Vector3 = new THREE.Vector3();
  private chaseLookAheadOffset: THREE.Vector3 = new THREE.Vector3();
  private lastVehicleObstacleSyncPos: THREE.Vector3 = new THREE.Vector3(Infinity, Infinity, Infinity);
  private baselineDrivingFov: number = 60;
  public static readonly DRIVING_REST_FOV = 60;
  public static readonly DRIVING_MAX_FOV = 72;
  public isVehicleHornActive: boolean = false;
  private isVehicleHornHeld: boolean = false;
  private hornPulseTimer: number = 0;
  private readonly _scratchInterpCarPos = new THREE.Vector3();
  private readonly _scratchShakeRight = new THREE.Vector3();
  private readonly _scratchShakeUp = new THREE.Vector3();
  private readonly _scratchShakeFwd = new THREE.Vector3();
  private readonly _scratchProbeOrigin = new THREE.Vector3();
  private readonly _scratchProbeDir = new THREE.Vector3();
  private readonly _scratchProbeTarget = new THREE.Vector3();

  // Urban Rail Boarding / Riding Mode ([F] Board/Follow KRL & LRT Train — Arscity v8.5 Gate 2)
  public isRidingTrain: boolean = false;
  public activeTrainId: string | null = null;
  public activeTrainLabel: string | null = null;
  public nearbyTrainId: string | null = null;
  public nearbyTrainLabel: string | null = null;
  public trainSpeedKmh: number = 0;
  public trainActiveStationName: string | null = null;
  private trainFreelookYaw: number = 0;
  private trainFreelookPitch: number = 0;

  // BRT Trans-Nusantara Bus Boarding / Riding Mode ([F] at Halte — Arscity v8.7)
  public isRidingBrtBus: boolean = false;
  public activeBrtBusId: string | null = null;
  public activeBrtBusLabel: string | null = null;
  public nearbyBrtBusId: string | null = null;
  public nearbyBrtBusLabel: string | null = null;
  public brtBusSpeedKmh: number = 0;
  public brtBusActiveStopName: string | null = null;

  // Arscity v9.0 Gate 3 & 4: "Jalani Hari Warga" 1:1 Citizen Follow & Live Street-Level Facade Renovation
  public citizenFollowTripKey: string | null = null;
  public citizenFollowPerspective: 'third_person' | 'first_person' = 'third_person';
  public citizenFollowReturnMode: 'orbit' | 'first_person' = 'orbit';
  public facingRenovationBuildingId: string | null = null;
  public facingRenovationBuildingName: string | null = null;
  public nearbyFollowNpcTripKey: string | null = null;
  public nearbyFollowNpcName: string | null = null;
  private citizenFollowCamPos: THREE.Vector3 = new THREE.Vector3();
  private citizenFollowCamInit: boolean = false;
  private sidewalkProbeAccumS: number = 0;

  // Third-Person View ([V]) & Customizable Stylized Player Avatar (Arscity v8.7)
  public perspectiveMode: PlayerPerspectiveMode = 'first_person';
  public playerAvatar: PlayerAvatarMesh | null = null;
  public avatarConfig: PlayerAvatarConfig = loadSavedPlayerAvatarConfig();
  public thirdPersonDistanceM: number = 3.4;
  public thirdPersonShoulderOffsetM: number = 0.48;
  private thirdPersonCamPos: THREE.Vector3 = new THREE.Vector3();
  private thirdPersonCamInitialized: boolean = false;
  private avatarHeadingYaw: number = 0;
  private readonly _tpAnchor: THREE.Vector3 = new THREE.Vector3();
  private readonly _tpIdeal: THREE.Vector3 = new THREE.Vector3();
  private readonly _tpRayDir: THREE.Vector3 = new THREE.Vector3();
  private readonly _tpFootPos: THREE.Vector3 = new THREE.Vector3();
  private hasCapturedDrivingFov: boolean = false;
  private tireSprayMesh: THREE.InstancedMesh | null = null;
  private tireSprayMat: THREE.MeshBasicMaterial | null = null;
  private tireSprayGeo: THREE.BufferGeometry | null = null;
  private tireSprayParticles: Array<{
    active: boolean;
    age: number;
    life: number;
    pos: THREE.Vector3;
    vel: THREE.Vector3;
  }> = [];
  private tireSprayCursor: number = 0;
  private tireSprayEmitAccum: number = 0;
  private outdoorComfortCache: {
    tempC: number;
    noiseDba: number;
    surface: FootstepMaterial;
    isShaded: boolean;
    weatherLabel: string;
  } = { tempC: 28.5, noiseDba: 52, surface: 'paving', isShaded: false, weatherLabel: 'Cerah' };
  private outdoorComfortAccumS: number = 1.0;
  private lastOutdoorWeather: string = '';
  private lastOutdoorHourBucket: number = -1;
  private readonly _sprayMat4 = new THREE.Matrix4();
  private readonly _sprayPos = new THREE.Vector3();
  private readonly _sprayScale = new THREE.Vector3();
  private readonly _sprayQuat = new THREE.Quaternion();
  private readonly _scratchAimDir = new THREE.Vector3();
  private readonly _scratchChaseIdeal = new THREE.Vector3();
  private readonly _scratchCamOrigin = new THREE.Vector3();
  private readonly _scratchCamDir = new THREE.Vector3();

  // Smooth horizontal velocity (m/s)
  public currentVelocityX: number = 0;
  public currentVelocityZ: number = 0;
  private velocityY: number = 0;
  public isGrounded: boolean = true;
  private isOnStairs: boolean = false;
  private activeStairFlightIndex: number | null = null;
  private activeStairBuildingId: string | null = null;
  private smoothedCameraY: number = 1.65;

  // Throttled roof check (every 150ms)
  public isUnderRoof: boolean = false;
  private roofCheckAccumulatorMs: number = 150;

  // Tahap 1: Cached SNI Micro-Room Telemetry (re-evaluated only every 200ms or > 0.8m movement)
  private cachedRoomMetrics: MicroRoomMetrics | null = null;
  private lastRoomMetricsEvalTime: number = -Infinity;
  private lastRoomMetricsPos: THREE.Vector3 = new THREE.Vector3(Infinity, Infinity, Infinity);
  private lastRoomMetricsStateKey: string = '';
  public roomMetricsEvalCount: number = 0;

  // T3.1: Eye Light Adaptation Exposure Module
  public currentExposure: number = 1.05;
  public targetExposure: number = 1.05;
  public baseDiurnalExposure: number = 1.05;
  public indoorExposureFactor: number = 1.2190476; // 1.05 * 1.2190476 = 1.28
  private prevCameraNear: number = 0.35;
  private prevCameraFar: number = 4500;

  // Interactive Seating (0.45m Ergonomic Height)
  public isSeated: boolean = false;
  public seatedSeat: InteractiveSeat | null = null;
  public nearbySeat: InteractiveSeat | null = null;

  // Multi-floor traversal & interior location state
  public insideBuildingId: string | null = null;
  public insideBuildingName: string | null;
  private prevInsideBuildingId: string | null = null;
  public currentFloor: number = 1;
  public targetFloor: number = 1;
  public totalFloors: number = 1;
  public floorHeight: number = 3.2;
  private targetFloorGroundY: number = 0;

  // T3.4: Dual Floor Navigation & 150ms screen fade
  public isFloorFading: boolean = false;
  private floorFadeTimeout: any = null;

  // T3.5: Surface Material Footstep Audio Accumulator
  public traversedDistance: number = 0;

  // T3.6: Smooth Camera Bobbing (Vertical Amplitude ~0.015m)
  public cameraBobbingEnabled: boolean = true;
  public bobbingPhase: number = 0;
  public currentBobbingOffset: number = 0;
  public bobbingAmplitude: number = 0.015;
  public smoothedBobbingTarget: number = 0;

  // Keyboard and mouse input state
  private keysDown: Set<string> = new Set();
  public isPointerLocked: boolean = false;
  public isDrawerOpen: boolean = false;
  public isPhotoModeOpen: boolean = false;
  public fpHandsFreeMode: boolean = true;
  public fpGhostWalkXRay: boolean = false;

  // Hands-free interactive reticle targets
  public hoveredDoor: { id: string; label: string; isOpen: boolean } | null = null;
  public hoveredLightTarget: { buildingId: string; label: string } | null = null;
  private lastXRaySyncTime: number = 0;
  private lastXRaySyncPos: THREE.Vector3 = new THREE.Vector3(Infinity, Infinity, Infinity);
  private seatYawTarget: number | null = null;
  private wasmCore: WasmCoreInstance | null = null;
  private wasmOptOut: boolean = false;
  private _wasmSyncedBldId: string = '';
  private _wasmSyncedPlinth: number = Number.NaN;
  private _wasmSyncedLen: number = -1;
  private _wasmSyncedHashA: number = 0;
  private _wasmSyncedHashB: number = 0;
  private _wasmFurnitureIdMap: Map<string, number> = new Map();

  // Center Raycaster & Builder Dock State
  public centerRaycaster: THREE.Raycaster;
  public activeDockTab: 'furniture' | 'exterior' | 'tools' | null = 'furniture';
  public selectedFurnitureId: string = 'sofa_l';
  public selectedExteriorId: string = 'tree_tabebuya_pink';
  public selectedMaterialId: string = 'wood_teak';
  public activeTool: 'pointer' | 'material_painter' | 'laser_measure' = 'pointer';
  public placementRotation: number = 0; // In radians, 15° steps
  private hasManualPlacementRotation: boolean = false;
  public exteriorDistance: number = 14.0; // In meters (4m - 35m)
  public ghostGroup: THREE.Group | null = null;
  public isPlacementValid: boolean = false;
  public currentPlacementTarget: THREE.Vector3 = new THREE.Vector3();
  public hoveredFurniture: { id: string; type: string; name: string; buildingId: string } | null = null;
  public grabbedFurniture: { buildingId: string; data: PlacedFurnitureData } | null = null;
  public hoveredSurface: { type: 'wall' | 'floor'; buildingId: string; point: THREE.Vector3; wallSurfaceId?: string } | null = null;
  public laserPoints: THREE.Vector3[] = [];
  public laserDistanceM: number | null = null;
  public lastLaserLabelText: string = '';
  public laserLineMesh: THREE.Line | null = null;
  public laserLabelSprite: THREE.Sprite | null = null;
  public reticleActionLabel: string | null = null;
  public pendingFurnitureSlot: FurnitureSlotType = 'floor';
  public pendingParentId?: string;

  private currentGhostType: string = '';
  private currentGhostValid: boolean | null = null;

  // Collision raycasters
  private downRaycaster: THREE.Raycaster;
  private upRaycaster: THREE.Raycaster;
  private horizontalRaycaster: THREE.Raycaster;

  // Callbacks & Lighting State
  public onStateChanged?: (state: FirstPersonState) => void;
  public onExit?: () => void;
  public onCycleInteriorVariant?: () => void;
  public onToggleCeilingLight?: () => void;
  public onTogglePhotoMode?: (forceOpen?: boolean) => void;
  public isCeilingLightOn: boolean = false;
  private manualLightOverride: boolean | null = null;
  public currentVariantName: 'Standar Tropis' | 'Open-Plan Modern' | 'Kompak' = 'Standar Tropis';

  // Scratchpad vectors
  private readonly _scratchMoveDir: THREE.Vector3 = new THREE.Vector3();
  private readonly _scratchOriginLow: THREE.Vector3 = new THREE.Vector3();
  private readonly _scratchOriginWaist: THREE.Vector3 = new THREE.Vector3();
  private readonly _scratchOriginChest: THREE.Vector3 = new THREE.Vector3();
  private readonly _scratchLookTarget: THREE.Vector3 = new THREE.Vector3();
  private readonly _scratchWorldQuat: THREE.Quaternion = new THREE.Quaternion();
  private readonly _scratchWorldNormal: THREE.Vector3 = new THREE.Vector3();
  private readonly _scratchUpDir: THREE.Vector3 = new THREE.Vector3(0, 1, 0);
  private readonly _scratchDownDir: THREE.Vector3 = new THREE.Vector3(0, -1, 0);
  private readonly _scratchRayOrigin: THREE.Vector3 = new THREE.Vector3();
  private readonly _nearbyTargetsScratch: THREE.Object3D[] = [];
  private readonly _nearbyRayScratch: THREE.Object3D[] = [];
  private readonly _nearbyLaserScratch: THREE.Object3D[] = [];

  private static readonly RAY_CONTAINER_NAMES = new Set([
    'BuildingsMasterGroup',
    'ArcadeCanopiesMasterGroup',
    'RoadsMasterGroup',
    'LotsMasterGroup',
    'LandscapeMasterGroup',
    'RiverManager_Master',
  ]);

  private filterNearbyRayTargets(
    targets: THREE.Object3D | THREE.Object3D[] | undefined,
    origin: THREE.Vector3,
    maxDistXZ: number,
    out: THREE.Object3D[] = this._nearbyTargetsScratch,
    ray?: THREE.Ray,
    forceMatrixUpdate: boolean = false
  ): THREE.Object3D[] {
    out.length = 0;
    if (!targets) return out;

    const candidates = Array.isArray(targets) ? targets : [targets];
    for (let i = 0; i < candidates.length; i++) {
      const target = candidates[i];
      if (!target || !target.visible) continue;

      if (
        FirstPersonController.RAY_CONTAINER_NAMES.has(target.name) &&
        target.children.length > 0
      ) {
        if (target.matrixAutoUpdate) target.updateMatrix();
        if (target.parent) {
          target.matrixWorld.multiplyMatrices(target.parent.matrixWorld, target.matrix);
        } else {
          target.matrixWorld.copy(target.matrix);
        }
        const children = target.children;
        for (let c = 0; c < children.length; c++) {
          const child = children[c];
          if (!child.visible) continue;
          const sphere = getCachedWorldBoundingSphere(child);
          if (sphere.radius < 0 || !Number.isFinite(sphere.radius)) continue;
          const dx = sphere.center.x - origin.x;
          const dz = sphere.center.z - origin.z;
          const limit = maxDistXZ + sphere.radius;
          if (dx * dx + dz * dz > limit * limit) continue;
          if (ray && !ray.intersectsSphere(sphere)) continue;
          if (forceMatrixUpdate) child.updateMatrixWorld(true);
          out.push(child);
        }
      } else {
        const sphere = getCachedWorldBoundingSphere(target);
        if (sphere.radius < 0 || !Number.isFinite(sphere.radius)) continue;
        const dx = sphere.center.x - origin.x;
        const dz = sphere.center.z - origin.z;
        const limit = maxDistXZ + sphere.radius;
        if (dx * dx + dz * dz > limit * limit) continue;
        if (ray && !ray.intersectsSphere(sphere)) continue;
        if (forceMatrixUpdate) target.updateMatrixWorld(true);
        out.push(target);
      }
    }
    return out;
  }

  constructor(
    camera: THREE.PerspectiveCamera,
    domElement: HTMLElement,
    buildingManager?: BuildingManager,
    terrain?: Terrain
  ) {
    this.camera = camera;
    this.domElement = domElement;
    this.buildingManager = buildingManager;
    this.terrain = terrain;
    this.insideBuildingName = null;

    this.centerRaycaster = new THREE.Raycaster();
    this.downRaycaster = new THREE.Raycaster();
    this.downRaycaster.far = 100.0;
    this.upRaycaster = new THREE.Raycaster();
    this.upRaycaster.far = 6.0;
    this.horizontalRaycaster = new THREE.Raycaster();
    this.horizontalRaycaster.far = 0.55;

    this.bindEvents();
  }

  public static formatLaserDistanceLabel(distanceM: number): string {
    return `${distanceM.toFixed(2)} m`;
  }

  public setEngine(engine: Engine): void {
    this.engine = engine;
    this.buildingManager = engine.buildingManager;
    this.terrain = engine.terrain;
    if (engine.scene) {
      InteriorInteractiveSystem.getInstance().setScene(engine.scene);
    }
  }

  private bindEvents(): void {
    if (typeof document !== 'undefined' && typeof document.addEventListener === 'function') {
      document.addEventListener('pointerlockchange', this.onPointerLockChange);
      document.addEventListener('mousemove', this.onMouseMove);
    }
    if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
      window.addEventListener('keydown', this.onKeyDown);
      window.addEventListener('keyup', this.onKeyUp);
      window.addEventListener('blur', this.onWindowBlur);
    }
    if (this.domElement) {
      this.domElement.addEventListener('click', this.onCanvasClick);
      this.domElement.addEventListener('wheel', this.onWheel, { passive: false });
    }
  }

  private onPointerLockChange = (): void => {
    this.isPointerLocked =
      typeof document !== 'undefined' && document.pointerLockElement === this.domElement;
    if (!this.isPointerLocked && this.isActive) {
      this.emitState();
    }
  };

  private onMouseMove = (e: MouseEvent): void => {
    if (!this.isActive || !this.isPointerLocked) return;

    if (this.isRidingTrain) {
      this.trainFreelookYaw = THREE.MathUtils.clamp(
        this.trainFreelookYaw - e.movementX * 0.0022,
        -Math.PI * 0.65,
        Math.PI * 0.65
      );
      this.trainFreelookPitch = THREE.MathUtils.clamp(
        this.trainFreelookPitch - e.movementY * 0.0018,
        -0.45,
        0.45
      );
      return;
    }

    if (this.isDrivingMode) {
      this.activeVehiclePhysics.addFreelookDelta(
        -e.movementX * 0.0024,
        e.movementY * 0.0018
      );
      return;
    }

    this.seatYawTarget = null;
    const sensitivity = 0.0022;
    this.yaw -= e.movementX * sensitivity;
    this.pitch -= e.movementY * sensitivity;

    // Clamp vertical pitch to prevent flipping (-85° to 85°)
    const maxPitch = (85 * Math.PI) / 180;
    this.pitch = Math.max(-maxPitch, Math.min(maxPitch, this.pitch));
  };

  private onCanvasClick = (e: MouseEvent): void => {
    if (!this.isActive || this.isPhotoModeOpen) return;

    // While following a citizen in 1:1 or editing a facade panel, never lock pointer or place furniture
    if (this.citizenFollowTripKey || useUIStore.getState().facadeRenovationBuildingId) {
      return;
    }

    if (this.isDrawerOpen) {
      this.toggleDrawer(false);
      return;
    }

    if (this.fpHandsFreeMode) {
      if (e.button === 0) {
        const handled = this.handleHandsFreePrimaryAction(e);
        if (handled && (this.citizenFollowTripKey || useUIStore.getState().facadeRenovationBuildingId)) {
          return;
        }
      }
      if (!this.isPointerLocked) {
        this.lockPointer();
      }
      return;
    }

    if (!this.isPointerLocked) {
      this.lockPointer();
      if (e.button === 0 && this.isPlacementValid) {
        this.executePlacement();
      }
      return;
    }

    if (e.button === 0) {
      this.executePlacement();
    }
  };

  public releasePointerLock(): void {
    this.isPointerLocked = false;
    if (typeof document !== 'undefined' && document.pointerLockElement) {
      try {
        document.exitPointerLock();
      } catch { }
    }
  }

  public lockPointer(): void {
    if (
      this.isActive &&
      !this.isDrawerOpen &&
      !this.isPhotoModeOpen &&
      !this.citizenFollowTripKey &&
      !useUIStore.getState().facadeRenovationBuildingId &&
      this.domElement &&
      typeof this.domElement.requestPointerLock === 'function'
    ) {
      try {
        const lockPromise = this.domElement.requestPointerLock() as unknown as Promise<void> | undefined;
        if (lockPromise && typeof lockPromise.catch === 'function') {
          lockPromise.catch(() => { });
        }
      } catch { }
    }
  }

  public toggleDrawer(open?: boolean): void {
    const nextOpen = open !== undefined ? open : !this.isDrawerOpen;
    this.isDrawerOpen = nextOpen;

    if (this.isDrawerOpen) {
      this.fpHandsFreeMode = false;
      this.cancelGrabFurniture();
      this.clearGhostPreview();
      this.releasePointerLock();
    } else {
      this.clearGhostPreview();
      this.lockPointer();
    }
    this.emitState();
  }

  public setHandsFreeMode(enabled: boolean): void {
    this.fpHandsFreeMode = Boolean(enabled);
    if (this.fpHandsFreeMode) {
      this.cancelGrabFurniture();
      this.clearGhostPreview();
      this.isDrawerOpen = false;
      this.activeTool = 'pointer';
      this.clearLaserMeasure();
    }
    this.updateCenterRaycast();
    if (this.fpHandsFreeMode) {
      this.clearGhostPreview();
    } else {
      this.updateGhostPreview();
    }
    this.emitState();
  }

  public toggleHandsFreeMode(enabled?: boolean): boolean {
    const next = enabled !== undefined ? Boolean(enabled) : !this.fpHandsFreeMode;
    this.setHandsFreeMode(next);
    try {
      proceduralAudio.playClick();
    } catch { }
    return next;
  }

  public toggleGhostWalkXRay(enabled?: boolean): boolean {
    const next = enabled !== undefined ? Boolean(enabled) : !this.fpGhostWalkXRay;
    this.fpGhostWalkXRay = next;
    if (this.buildingManager && typeof this.buildingManager.updateXRayMode === 'function') {
      this.buildingManager.updateXRayMode(next, this.position, 35.0);
      this.lastXRaySyncTime = typeof performance !== 'undefined' ? performance.now() : Date.now();
      this.lastXRaySyncPos.copy(this.position);
    }
    try {
      proceduralAudio.playClick();
    } catch { }
    this.emitState();
    return next;
  }

  public handleHandsFreePrimaryAction(clickEvent?: MouseEvent): boolean {
    if (this.isDrivingMode || this.citizenFollowTripKey) {
      return false;
    }
    if (this.hoveredDoor) {
      InteriorInteractiveSystem.getInstance().toggleDoor(this.hoveredDoor.id, this.position);
      this.updateCenterRaycast();
      this.emitState();
      return true;
    }
    if (this.nearbyVehicle && this.enterNearestVehicle(7.5)) {
      return true;
    }
    if (this.isSeated) {
      this.standUp();
      return true;
    }
    if (this.nearbySeat) {
      this.sitDown(this.nearbySeat);
      return true;
    }
    if (this.hoveredLightTarget) {
      this.toggleCeilingLight();
      this.updateCenterRaycast();
      this.emitState();
      return true;
    }

    // Arscity v9.0 Gate 3 & 4: When walking outdoors on sidewalks, clicking an NPC enters "Jalani Harinya"
    // and clicking a building facade opens Live 1:1 Street-Level Facade Renovation!
    if (!this.insideBuildingId && this.engine) {
      const ndc = new THREE.Vector2(0, 0);
      if (clickEvent && !this.isPointerLocked && this.domElement) {
        const rect = this.domElement.getBoundingClientRect();
        if (rect.width > 0 && rect.height > 0) {
          ndc.x = ((clickEvent.clientX - rect.left) / rect.width) * 2 - 1;
          ndc.y = -((clickEvent.clientY - rect.top) / rect.height) * 2 + 1;
        }
      }
      const raycaster = new THREE.Raycaster();
      raycaster.setFromCamera(ndc, this.camera);

      // 1. Check click on active NPC within 14m -> enter "Jalani Harinya"
      const pedSys = this.engine.ambientPedestrianSystem;
      const tripMgr = this.engine.citizenTripManager;
      if (pedSys?.enabled && tripMgr) {
        if (tripMgr.trips.size === 0) tripMgr.rebuildTrips();
        let bestPedKey: string | null = null;
        let bestScore = Infinity;
        const center = new THREE.Vector3();
        const toAgent = new THREE.Vector3();
        for (let i = 0; i < pedSys.agents.length; i++) {
          const a = pedSys.agents[i];
          center.set(a.position.x, a.position.y + 0.95, a.position.z);
          toAgent.copy(center).sub(raycaster.ray.origin);
          const distAlong = toAgent.dot(raycaster.ray.direction);
          if (distAlong <= 0.4 || distAlong > 14.0) continue;
          const perpDist = raycaster.ray.distanceToPoint(center);
          if (perpDist <= 0.95 && distAlong < bestScore) {
            const key = `pedestrian:${a.id}`;
            if (tripMgr.getTrip(key)) {
              bestScore = distAlong;
              bestPedKey = key;
            }
          }
        }
        if (bestPedKey && this.engine.enterCitizenFollowMode(bestPedKey, 'third_person')) {
          return true;
        }
      }

      // 2. Check click on a building facade from the sidewalk within 26m -> open Live 1:1 Facade Renovation
      if (this.buildingManager?.masterGroup) {
        raycaster.far = 26.0;
        const hits = raycaster.intersectObjects([this.buildingManager.masterGroup], true);
        for (let i = 0; i < hits.length; i++) {
          const h = hits[i];
          if (h.object.userData?.isNoCollision || h.distance < 1.2) continue;
          let curr: THREE.Object3D | null = h.object;
          let bldId: string | null = null;
          while (curr && curr !== this.buildingManager.masterGroup) {
            if (curr.userData?.buildingId) {
              bldId = curr.userData.buildingId;
              break;
            }
            curr = curr.parent;
          }
          if (!bldId) {
            const resolved = this.buildingManager.resolveBuildingGroupFromHit(h);
            if (resolved?.userData?.buildingId) bldId = resolved.userData.buildingId;
          }
          if (bldId && this.buildingManager.buildings.has(bldId)) {
            this.openFacingFacadeRenovation(bldId);
            return true;
          }
        }
      }
    }

    return false;
  }

  public setPhotoModeActive(open: boolean): void {
    this.isPhotoModeOpen = open;
    if (open) {
      this.cancelGrabFurniture();
      this.clearGhostPreview();
      this.releasePointerLock();
    } else {
      this.lockPointer();
    }
    this.emitState();
  }

  public selectHotbarIndex(index: number): void {
    this.cancelGrabFurniture();
    this.hasManualPlacementRotation = false;

    if (this.insideBuildingId) {
      const items = getIndoorHotbarItems();
      const item = items[index];
      if (item) {
        this.activeDockTab = 'furniture';
        this.selectedFurnitureId = item.id;
        this.activeTool = 'pointer';
        this.clearGhostPreview();
        this.clearLaserMeasure();
        try {
          proceduralAudio.playClick();
        } catch { }
        this.emitState();
      }
    } else {
      const items = getOutdoorHotbarItems();
      const item = items[index];
      if (item) {
        this.activeDockTab = 'exterior';
        this.selectedExteriorId = item.id;
        this.activeTool = 'pointer';
        this.clearGhostPreview();
        this.clearLaserMeasure();
        try {
          proceduralAudio.playClick();
        } catch { }
        this.emitState();
      }
    }
  }

  private onWheel = (e: WheelEvent): void => {
    if (!this.isActive || !this.isPointerLocked) return;
    e.preventDefault();

    if (this.activeDockTab === 'exterior' && !this.insideBuildingId) {
      // Adjust placement distance between 4m and 35m
      this.exteriorDistance += e.deltaY > 0 ? 1.5 : -1.5;
      this.exteriorDistance = Math.max(4.0, Math.min(35.0, this.exteriorDistance));
    } else {
      // Rotate furniture by 15°
      this.rotatePlacement(e.deltaY > 0 ? Math.PI / 12 : -Math.PI / 12);
    }
    this.emitState();
  };

  private onKeyDown = (e: KeyboardEvent): void => {
    if (!this.isActive) return;

    // Ignore when typing in inputs
    const tag = (e.target as HTMLElement)?.tagName;
    if (tag === 'INPUT' || tag === 'TEXTAREA') return;

    // Allow Ctrl+Z / Ctrl+Y undo/redo cleanly (cancelling active grab first if needed)
    if (e.ctrlKey || e.metaKey) {
      if (e.code === 'KeyZ' || e.code === 'KeyY') {
        this.cancelGrabFurniture();
      }
      return;
    }

    this.keysDown.add(e.code);

    if (e.code === 'Space') {
      if (this.isDrivingMode) {
        e.preventDefault();
      } else if (this.isSeated) {
        e.preventDefault();
        this.standUp();
      } else if (this.isGrounded) {
        this.velocityY = this.jumpSpeed;
        this.isGrounded = false;
        this.isOnStairs = false;
      }
    } else if (e.code === 'KeyH') {
      e.preventDefault();
      if (!this.isDrivingMode) {
        this.toggleHandsFreeMode();
      }
    } else if (e.code === 'KeyN') {
      e.preventDefault();
      this.toggleGhostWalkXRay();
    } else if (e.code === 'KeyE') {
      if (this.isDrivingMode) {
        e.preventDefault();
        if (!e.repeat) this.startVehicleHorn();
      } else if (this.hoveredDoor) {
        e.preventDefault();
        InteriorInteractiveSystem.getInstance().toggleDoor(this.hoveredDoor.id, this.position);
        this.updateCenterRaycast();
        this.emitState();
      } else if (this.isSeated || this.nearbySeat) {
        e.preventDefault();
        this.sitOrStand();
      } else if (this.insideBuildingId && this.fpGhostWalkXRay && this.totalFloors > 1) {
        e.preventDefault();
        this.traverseFloor('up');
      } else if (!this.fpHandsFreeMode) {
        e.preventDefault();
        this.rotatePlacement(e.shiftKey ? Math.PI / 4 : Math.PI / 12);
        this.emitState();
      }
    } else if (e.code === 'KeyQ') {
      if (this.insideBuildingId && this.fpGhostWalkXRay && this.totalFloors > 1) {
        e.preventDefault();
        this.traverseFloor('down');
      } else if (!this.fpHandsFreeMode && !this.isDrivingMode) {
        e.preventDefault();
        this.rotatePlacement(e.shiftKey ? -Math.PI / 4 : -Math.PI / 12);
        this.emitState();
      }
    } else if (e.code === 'KeyR') {
      if (!this.fpHandsFreeMode && !this.isDrivingMode) {
        e.preventDefault();
        this.rotatePlacement(e.shiftKey ? -Math.PI / 12 : Math.PI / 12);
        this.emitState();
      }
    } else if (e.code === 'KeyX') {
      if (!this.fpHandsFreeMode && !this.isDrivingMode) {
        this.executeRemove();
      }
    } else if (e.code === 'KeyG') {
      if (this.isDrivingMode) {
        e.preventDefault();
        if (!e.repeat) this.startVehicleHorn();
      } else if (!this.fpHandsFreeMode) {
        this.grabHoveredFurniture();
      }
    } else if (e.code === 'KeyV') {
      if (this.citizenFollowTripKey) {
        e.preventDefault();
        this.toggleCitizenFollowPerspective();
      } else if (!this.fpHandsFreeMode && !this.isDrivingMode && this.hoveredFurniture) {
        this.cloneHoveredFurniture();
      } else if (this.isDrivingMode) {
        e.preventDefault();
        this.toggleVehicleCameraMode();
      } else {
        e.preventDefault();
        this.togglePerspectiveMode();
      }
    } else if (e.code === 'KeyJ') {
      if (!this.citizenFollowTripKey && !this.isDrivingMode && !this.insideBuildingId) {
        const candidate = this.nearbyFollowNpcTripKey || this.findNearbyFollowNpc()?.tripKey || null;
        if (candidate) {
          e.preventDefault();
          this.engine?.enterCitizenFollowMode(candidate, 'third_person');
        }
      }
    } else if (e.code === 'KeyC') {
      if (this.isDrivingMode) {
        e.preventDefault();
        this.toggleVehicleCameraMode();
      } else if (!this.fpHandsFreeMode) {
        this.cancelGrabFurniture();
        this.activeTool = this.activeTool === 'material_painter' ? 'pointer' : 'material_painter';
        this.clearLaserMeasure();
        this.emitState();
      }
    } else if (e.code === 'KeyM') {
      if (!this.fpHandsFreeMode && !this.isDrivingMode) {
        this.cancelGrabFurniture();
        this.activeTool = this.activeTool === 'laser_measure' ? 'pointer' : 'laser_measure';
        if (this.activeTool === 'pointer') {
          this.clearLaserMeasure();
        }
        this.emitState();
      }
    } else if (e.code === 'KeyF') {
      if (this.isRidingBrtBus) {
        e.preventDefault();
        this.exitBrtBus();
      } else if (this.isRidingTrain) {
        e.preventDefault();
        this.exitTrain();
      } else if (this.isDrivingMode) {
        e.preventDefault();
        this.exitVehicle(true);
      } else if (this.nearbyBrtBusId) {
        e.preventDefault();
        this.boardNearestBrtBus(11.5);
      } else if (this.nearbyTrainId && !this.nearbyVehicle) {
        e.preventDefault();
        this.boardNearestTrain(22.0);
      } else if (this.nearbyVehicle) {
        e.preventDefault();
        this.enterNearestVehicle(7.5);
      } else if (this.nearbyTrainId) {
        e.preventDefault();
        this.boardNearestTrain(22.0);
      } else {
        this.sitOrStand();
      }
    } else if (e.code === 'KeyL') {
      if (this.isDrivingMode) {
        e.preventDefault();
        this.toggleVehicleHeadlightManual();
      } else {
        this.toggleCeilingLight();
      }
    } else if (e.code === 'KeyP') {
      e.preventDefault();
      const nextOpen = !this.isPhotoModeOpen;
      this.setPhotoModeActive(nextOpen);
      if (this.onTogglePhotoMode) {
        this.onTogglePhotoMode(nextOpen);
      }
    } else if (e.code === 'PageUp') {
      e.preventDefault();
      this.traverseFloor('up');
    } else if (e.code === 'PageDown') {
      e.preventDefault();
      this.traverseFloor('down');
    } else if (e.code === 'Tab') {
      e.preventDefault();
      if (this.fpHandsFreeMode) {
        this.setHandsFreeMode(false);
        this.lockPointer();
      } else {
        this.toggleDrawer();
      }
    } else if (e.code === 'KeyB') {
      e.preventDefault();
      if (!this.insideBuildingId && !this.isDrivingMode && !this.citizenFollowTripKey) {
        const curOpen = useUIStore.getState().facadeRenovationBuildingId;
        if (curOpen) {
          useUIStore.getState().setFacadeRenovationBuildingId(null);
          this.emitState();
        } else if (this.openFacingFacadeRenovation()) {
          // Opened side-docked 1:1 street-level facade renovation panel cleanly
        } else {
          this.toggleDrawer();
        }
      } else {
        this.toggleDrawer();
      }
    } else if (e.code.startsWith('Digit')) {
      if (!this.fpHandsFreeMode) {
        const num = parseInt(e.code.replace('Digit', ''), 10);
        if (num >= 1 && num <= 9) {
          this.selectHotbarIndex(num - 1);
        }
      }
    } else if (e.code === 'Escape') {
      if (this.citizenFollowTripKey) {
        e.preventDefault();
        this.engine?.exitCitizenFollowMode();
      } else if (useUIStore.getState().facadeRenovationBuildingId) {
        e.preventDefault();
        useUIStore.getState().setFacadeRenovationBuildingId(null);
        this.emitState();
      } else if (this.isRidingBrtBus) {
        e.preventDefault();
        this.exitBrtBus();
      } else if (this.isRidingTrain) {
        e.preventDefault();
        this.exitTrain();
      } else if (this.grabbedFurniture) {
        this.cancelGrabFurniture();
        this.emitState();
      } else if (this.isPhotoModeOpen) {
        this.setPhotoModeActive(false);
        if (this.onTogglePhotoMode) {
          this.onTogglePhotoMode(false);
        }
      } else if (this.isSeated) {
        this.standUp();
      } else if (this.isDrawerOpen) {
        this.toggleDrawer(false);
      } else if (this.activeTool !== 'pointer') {
        this.activeTool = 'pointer';
        this.clearLaserMeasure();
        this.emitState();
      } else if (this.isPointerLocked) {
        this.releasePointerLock();
        this.emitState();
      } else if (this.onExit) {
        this.onExit();
      }
    }
  };

  private onKeyUp = (e: KeyboardEvent): void => {
    this.keysDown.delete(e.code);
    if (e.code === 'KeyG' || e.code === 'KeyE') {
      this.stopVehicleHorn();
    }
  };

  private onWindowBlur = (): void => {
    this.keysDown.clear();
    this.stopVehicleHorn();
    try {
      proceduralAudio.stopTireScreech();
    } catch { }
  };

  public rotatePlacement(delta: number): void {
    if (this.fpHandsFreeMode) return;
    this.hasManualPlacementRotation = true;
    this.placementRotation = (this.placementRotation + delta) % (Math.PI * 2);
    if (this.placementRotation < 0) this.placementRotation += Math.PI * 2;
    try {
      proceduralAudio.playClick();
    } catch { }
  }

  public grabHoveredFurniture(): boolean {
    if (this.fpHandsFreeMode) return false;
    if (this.grabbedFurniture) {
      this.cancelGrabFurniture();
      this.emitState();
      return false;
    }

    if (!this.hoveredFurniture || !this.buildingManager) return false;
    const bld = this.buildingManager.buildings.get(this.hoveredFurniture.buildingId);
    if (!bld || !bld.userData?.placedFurniture) return false;

    const existing = bld.userData.placedFurniture.find(
      (f: PlacedFurnitureData) => f.id === this.hoveredFurniture!.id
    );
    if (!existing) return false;

    const savedCopy: PlacedFurnitureData = {
      ...existing,
      position: [...existing.position] as [number, number, number]
    };

    // Temporarily detach original mesh while moving as ghost preview
    if (typeof this.buildingManager.detachFurniture === 'function') {
      this.buildingManager.detachFurniture(bld.id, existing.id);
    } else {
      bld.userData.placedFurniture = bld.userData.placedFurniture.filter(
        (f: PlacedFurnitureData) => f.id !== existing.id
      );
    }

    const bldRot = bld.rotationY || 0;
    this.grabbedFurniture = {
      buildingId: bld.id,
      data: savedCopy
    };
    this.activeDockTab = 'furniture';
    this.activeTool = 'pointer';
    this.selectedFurnitureId = savedCopy.type;
    this.placementRotation = ((bldRot + (savedCopy.rotationY || 0)) % (Math.PI * 2) + Math.PI * 2) % (Math.PI * 2);
    this.hasManualPlacementRotation = true;
    this.hoveredFurniture = null;
    this.clearGhostPreview();

    try {
      proceduralAudio.playClick();
    } catch { }
    this.updateCenterRaycast();
    this.updateGhostPreview();
    this.emitState();
    return true;
  }

  public cancelGrabFurniture(): void {
    if (!this.grabbedFurniture) return;
    const { buildingId, data } = this.grabbedFurniture;
    this.grabbedFurniture = null;

    if (this.buildingManager) {
      const bld = this.buildingManager.buildings.get(buildingId);
      if (bld) {
        if (!bld.userData) bld.userData = {};
        if (!bld.userData.placedFurniture) bld.userData.placedFurniture = [];
        if (!bld.userData.placedFurniture.some((f: PlacedFurnitureData) => f.id === data.id)) {
          bld.userData.placedFurniture.push(data);
        }
        if (typeof this.buildingManager.attachFurniture === 'function') {
          this.buildingManager.attachFurniture(buildingId, data);
        }
      }
    }
    this.clearGhostPreview();
  }

  public cloneHoveredFurniture(): boolean {
    if (this.fpHandsFreeMode) return false;
    if (!this.hoveredFurniture) return false;

    const targetBldId = this.hoveredFurniture.buildingId;
    const targetFurId = this.hoveredFurniture.id;
    let targetType = this.hoveredFurniture.type;
    let targetName = this.hoveredFurniture.name;
    let localRot = 0;
    let bldRot = 0;

    if (this.buildingManager) {
      const bld = this.buildingManager.buildings.get(targetBldId);
      if (bld) {
        bldRot = bld.rotationY || 0;
        const found = bld.userData?.placedFurniture?.find(
          (f: PlacedFurnitureData) => f.id === targetFurId
        );
        if (found) {
          targetType = found.type;
          targetName = found.name;
          localRot = found.rotationY || 0;
        }
      }
    }

    if (!targetType) return false;

    this.cancelGrabFurniture();
    this.activeDockTab = 'furniture';
    this.activeTool = 'pointer';
    this.selectedFurnitureId = targetType;
    this.placementRotation = ((bldRot + localRot) % (Math.PI * 2) + Math.PI * 2) % (Math.PI * 2);
    this.hasManualPlacementRotation = true;
    this.clearGhostPreview();
    this.clearLaserMeasure();

    try {
      proceduralAudio.playClick();
      showSnackbar({
        variant: 'info',
        title: 'Perabot Disalin',
        detail: targetName,
        groupKey: 'fp_clone_furniture'
      });
    } catch { }

    this.emitState();
    return true;
  }

  public sitOrStand(): void {
    if (this.isSeated) {
      this.standUp();
    } else if (this.nearbySeat) {
      this.sitDown(this.nearbySeat);
    } else if (this.insideBuildingId) {
      this.isSeated = true;
      this.currentVelocityX = 0;
      this.currentVelocityZ = 0;
      this.eyeHeight = 1.12;
      this.position.y = this.calculateGroundHeight(this.position.x, this.position.z) + this.eyeHeight;
      try {
        proceduralAudio.playSitDown();
      } catch { }
      this.emitState();
    }
  }

  public enter(startPos?: THREE.Vector3, initialYaw?: number): void {
    this.isActive = true;
    this.fpHandsFreeMode = true;
    this.fpGhostWalkXRay = false;
    this.hoveredDoor = null;
    this.hoveredLightTarget = null;
    this.seatYawTarget = null;
    this.prevCameraNear = this.camera.near;
    this.prevCameraFar = this.camera.far;
    this.camera.near = 0.35;
    this.camera.far = Math.max(4500, this.camera.far);
    this.camera.updateProjectionMatrix();
    if (startPos) {
      this.position.copy(startPos);
    }
    if (initialYaw !== undefined) {
      this.yaw = initialYaw;
    }
    this.pitch = 0;
    this.velocityY = 0;
    this.currentVelocityX = 0;
    this.currentVelocityZ = 0;
    this.keysDown.clear();
    this.currentFloor = 1;
    this.targetFloor = 1;
    this.activeStairFlightIndex = null;
    this.activeStairBuildingId = null;
    this.isSeated = false;
    this.seatedSeat = null;
    InteriorInteractiveSystem.getInstance().playerOccupiedSeatId = null;
    this.eyeHeight = 1.65;
    this.isDrawerOpen = false;
    this.isPhotoModeOpen = false;
    this.activeTool = 'pointer';
    this.clearGhostPreview();
    if (this.buildingManager && typeof this.buildingManager.restoreXRayMaterials === 'function') {
      this.buildingManager.restoreXRayMaterials();
    }
    this.roofCheckAccumulatorMs = 150;

    const groundY = this.calculateGroundHeight(this.position.x, this.position.z, true);
    this.position.y = groundY + this.eyeHeight;
    this.smoothedCameraY = this.position.y;
    this.avatarHeadingYaw = this.yaw;
    this.thirdPersonCamInitialized = false;
    try {
      const uiSt = useUIStore.getState();
      if (uiSt.fpPerspectiveMode === 'third_person' || uiSt.fpPerspectiveMode === 'first_person') {
        this.perspectiveMode = uiSt.fpPerspectiveMode;
      }
      if (uiSt.playerAvatarConfig) {
        this.avatarConfig = { ...uiSt.playerAvatarConfig };
      }
    } catch {}
    this.ensurePlayerAvatar();
    if (this.playerAvatar) {
      this.playerAvatar.applyConfig(this.avatarConfig);
      this.playerAvatar.setVisible(this.perspectiveMode === 'third_person');
    }
    this.syncIndoorLightingTransition();

    // T3.1: Initialize eye light exposure module
    if (this.engine?.renderer) {
      this.baseDiurnalExposure = this.engine.renderer.toneMappingExposure || 1.05;
    }
    this.isUnderRoof = this.checkIfUnderRoof(this.position);
    this.targetExposure = this.isUnderRoof ? this.baseDiurnalExposure * this.indoorExposureFactor : this.baseDiurnalExposure;
    this.currentExposure = this.targetExposure;
    if (this.engine?.renderer) {
      this.engine.renderer.toneMappingExposure = this.currentExposure;
    }

    this.lockPointer();
    this.emitState();
  }

  public exit(): void {
    this.cancelGrabFurniture();
    this.isActive = false;
    this.fpHandsFreeMode = true;
    this.fpGhostWalkXRay = false;
    this.hoveredDoor = null;
    this.hoveredLightTarget = null;
    this.seatYawTarget = null;
    this.isDrawerOpen = false;
    this.isPhotoModeOpen = false;
    this.setDrivingMode(false);
    if (this.isRidingBrtBus) {
      this.isRidingBrtBus = false;
      this.activeBrtBusId = null;
      this.activeBrtBusLabel = null;
      this.brtBusSpeedKmh = 0;
      this.brtBusActiveStopName = null;
    }
    this.nearbyBrtBusId = null;
    this.nearbyBrtBusLabel = null;
    if (this.playerAvatar) {
      this.playerAvatar.setVisible(false);
    }
    this.thirdPersonCamInitialized = false;
    if (this.isRidingTrain) {
      this.isRidingTrain = false;
      this.activeTrainId = null;
      this.activeTrainLabel = null;
      this.trainSpeedKmh = 0;
      this.trainActiveStationName = null;
    }
    this.nearbyTrainId = null;
    this.nearbyTrainLabel = null;
    this.keysDown.clear();
    this.currentVelocityX = 0;
    this.currentVelocityZ = 0;
    this.velocityY = 0;
    this.clearGhostPreview();
    this.clearLaserMeasure();
    if (this.buildingManager && typeof this.buildingManager.restoreXRayMaterials === 'function') {
      this.buildingManager.restoreXRayMaterials();
    }
    InteriorInteractiveSystem.getInstance().ceilingLightMasterEnabled = false;
    InteriorInteractiveSystem.getInstance().activeIndoorBuildingId = null;
    InteriorInteractiveSystem.getInstance().disableCeilingLights();

    // T3.1: Orbit mode unaffected - restore baseline exposure and camera clip planes
    if (this.engine?.renderer) {
      this.engine.renderer.toneMappingExposure = this.baseDiurnalExposure;
    }
    this.camera.near = this.prevCameraNear || 0.35;
    this.camera.far = this.prevCameraFar || 4500;
    this.camera.updateProjectionMatrix();

    this.releasePointerLock();
    this.emitState();
  }

  public sitDown(seat: InteractiveSeat): void {
    this.isSeated = true;
    this.seatedSeat = seat;
    InteriorInteractiveSystem.getInstance().playerOccupiedSeatId = seat.id;
    this.currentVelocityX = 0;
    this.currentVelocityZ = 0;
    this.eyeHeight = 1.12;
    this.position.x = seat.worldPosition.x;
    this.position.z = seat.worldPosition.z;
    this.position.y = seat.worldPosition.y + 0.67; // Floor + 1.12m ergonomic seated eye height
    // In 1st-person, align gaze outward with seat facing; in 3rd-person, frame a clear front-oblique view outside any shelter back wall
    this.seatYawTarget =
      this.perspectiveMode === 'third_person'
        ? seat.facingAngle + Math.PI - 0.55
        : seat.facingAngle;
    this.velocityY = 0;
    this.isGrounded = true;
    try {
      proceduralAudio.playSitDown();
    } catch { }
    this.emitState();
  }

  public standUp(): void {
    if (!this.isSeated) return;
    this.isSeated = false;
    this.seatedSeat = null;
    InteriorInteractiveSystem.getInstance().playerOccupiedSeatId = null;
    this.seatYawTarget = null;
    this.currentVelocityX = 0;
    this.currentVelocityZ = 0;
    this.eyeHeight = 1.65;
    const groundY = this.calculateGroundHeight(this.position.x, this.position.z);
    this.position.y = groundY + this.eyeHeight;
    try {
      proceduralAudio.playStandUp();
    } catch { }
    this.emitState();
  }

  /**
   * Computes the current floor ceiling Y coordinate when inside a building,
   * or null when outdoors.
   */
  public getCurrentFloorCeilingY(): number | null {
    if (!this.buildingManager) return null;

    let bld: BuildingInstance | undefined;
    if (this.insideBuildingId) {
      bld = this.buildingManager.buildings.get(this.insideBuildingId);
    }
    if (!bld && typeof this.buildingManager.getBuildingAtPosition === 'function') {
      const cand = this.buildingManager.getBuildingAtPosition(this.position.x, this.position.z);
      if (cand && this.isPositionInsideInnerWalls(cand, this.position.x, this.position.z)) {
        bld = cand;
      }
    }
    if (!bld) return null;

    const plinth = bld.plinthHeight ?? 0.35;
    const flH = bld.floorHeight || 3.2;
    const totalFloors = Math.max(1, bld.floorCount || (bld.floors ? bld.floors.length : 1));
    // While climbing an active stairwell flight through its open 4-slab floor cutout, headroom clears up to the upper landing's ceiling
    const floorIdx =
      this.isOnStairs && this.activeStairFlightIndex !== null && this.activeStairBuildingId === bld.id
        ? Math.min(totalFloors, this.activeStairFlightIndex + 2)
        : Math.max(1, this.currentFloor);
    return bld.position.y + plinth + floorIdx * flH;
  }

  private syncIndoorLightingTransition(): void {
    if (this.insideBuildingId !== this.prevInsideBuildingId) {
      if (this.insideBuildingId && !this.prevInsideBuildingId) {
        // Stepped indoors: auto-enable warm 2700K lights at night unless manually overridden
        if (this.manualLightOverride === null && this.engine?.lightingSystem) {
          const hour = this.engine.lightingSystem.currentHour;
          this.isCeilingLightOn = hour >= 17.5 || hour <= 6.0;
        }
      } else if (!this.insideBuildingId) {
        this.manualLightOverride = null;
        this.isCeilingLightOn = false;
      }
      this.prevInsideBuildingId = this.insideBuildingId;
    }

    const iis = InteriorInteractiveSystem.getInstance();
    iis.ceilingLightMasterEnabled = Boolean(this.insideBuildingId && this.isCeilingLightOn);
    iis.activeIndoorBuildingId = this.insideBuildingId;
  }

  public update(deltaTime: number): void {
    if (!this.isActive) return;

    const safeDt = Math.min(Math.max(deltaTime, 0), 0.05);
    const dt = safeDt;

    if (this.citizenFollowTripKey) {
      this.updateCitizenFollowCamera(dt);
      return;
    }

    if (this.isRidingBrtBus) {
      this.updateRidingBrtBus();
      return;
    }

    if (this.isRidingTrain) {
      this.updateRidingTrain();
      return;
    }

    if (this.isDrivingMode) {
      this.updateDriving(Math.min(Math.max(deltaTime, 0), 0.10));
      return;
    }

    // Query nearest boardable Trans-Nusantara BRT bus (works standing OR sitting on Halte bench!)
    // Also probe facing building for 1:1 Facade Renovation [B] and nearby NPC for "Jalani Harinya" [J]
    this.sidewalkProbeAccumS += dt;
    if (!this.insideBuildingId && this.sidewalkProbeAccumS >= 0.14) {
      this.sidewalkProbeAccumS = 0;
      const facing = this.findFacingBuildingForRenovation(28.0);
      const nextBldId = facing?.id ?? null;
      const nextBldName = facing?.name ?? null;
      const nearNpc = this.findNearbyFollowNpc(12.0);
      const nextNpcKey = nearNpc?.tripKey ?? null;
      const nextNpcName = nearNpc?.citizenName ?? null;
      if (
        nextBldId !== this.facingRenovationBuildingId ||
        nextNpcKey !== this.nearbyFollowNpcTripKey
      ) {
        this.facingRenovationBuildingId = nextBldId;
        this.facingRenovationBuildingName = nextBldName;
        this.nearbyFollowNpcTripKey = nextNpcKey;
        this.nearbyFollowNpcName = nextNpcName;
        this.emitState();
      }
    } else if (this.insideBuildingId && (this.facingRenovationBuildingId || this.nearbyFollowNpcTripKey)) {
      this.facingRenovationBuildingId = null;
      this.facingRenovationBuildingName = null;
      this.nearbyFollowNpcTripKey = null;
      this.nearbyFollowNpcName = null;
    }

    const prevNearbyBusId = this.nearbyBrtBusId;
    const prevNearbyBusLabel = this.nearbyBrtBusLabel;
    if (!this.insideBuildingId && this.engine?.brtTransitManager) {
      const nearBus = this.engine.brtTransitManager.findNearestBoardableBus(this.position, 11.5);
      if (nearBus) {
        this.nearbyBrtBusId = nearBus.id;
        this.nearbyBrtBusLabel = nearBus.lineName;
      } else {
        this.nearbyBrtBusId = null;
        this.nearbyBrtBusLabel = null;
      }
    } else {
      this.nearbyBrtBusId = null;
      this.nearbyBrtBusLabel = null;
    }
    if (this.nearbyBrtBusId !== prevNearbyBusId || this.nearbyBrtBusLabel !== prevNearbyBusLabel) {
      this.emitState();
    }

    // Query nearest boardable KRL/LRT train or Nusantara station when walking outdoors
    const prevNearbyTrainId = this.nearbyTrainId;
    const prevNearbyTrainLabel = this.nearbyTrainLabel;
    if (!this.insideBuildingId && this.engine?.railTransitSystem) {
      const nearestTrain = this.engine.railTransitSystem.findNearestBoardableTrain(this.position, 22.0);
      if (nearestTrain) {
        this.nearbyTrainId = nearestTrain.train.id;
        this.nearbyTrainLabel = nearestTrain.station
          ? `${nearestTrain.train.name} (${nearestTrain.station.name})`
          : nearestTrain.train.name;
      } else {
        this.nearbyTrainId = null;
        this.nearbyTrainLabel = null;
      }
    } else {
      this.nearbyTrainId = null;
      this.nearbyTrainLabel = null;
    }
    if (this.nearbyTrainId !== prevNearbyTrainId || this.nearbyTrainLabel !== prevNearbyTrainLabel) {
      this.emitState();
    }

    // Query nearest enterable AI traffic or parked car when exploring outdoors
    if (!this.insideBuildingId && this.engine?.ambientTrafficSystem) {
      if (typeof this.camera.getWorldDirection === 'function') {
        this.camera.getWorldDirection(this._scratchAimDir);
      } else {
        this._scratchAimDir.set(Math.sin(this.yaw), 0, Math.cos(this.yaw));
      }
      this.nearbyVehicle = this.engine.ambientTrafficSystem.findNearestEnterableVehicle(
        this.position,
        6.5,
        this._scratchAimDir
      );
    } else {
      this.nearbyVehicle = null;
    }

    // Seated state check
    if (this.isSeated) {
      const wantsMove =
        this.keysDown.has('KeyW') ||
        this.keysDown.has('KeyS') ||
        this.keysDown.has('KeyA') ||
        this.keysDown.has('KeyD') ||
        this.keysDown.has('ArrowUp') ||
        this.keysDown.has('ArrowDown') ||
        this.keysDown.has('ArrowLeft') ||
        this.keysDown.has('ArrowRight') ||
        this.keysDown.has('Space');

      if (wantsMove) {
        this.standUp();
      } else {
        if (this.seatedSeat) {
          this.position.x = this.seatedSeat.worldPosition.x;
          this.position.z = this.seatedSeat.worldPosition.z;
          this.position.y = this.seatedSeat.worldPosition.y + 0.67;
        }
        this.smoothedCameraY = THREE.MathUtils.damp(this.smoothedCameraY, this.position.y, 12.0, dt);
        if (this.seatYawTarget !== null) {
          let diff = (this.seatYawTarget - this.yaw) % (Math.PI * 2);
          if (diff > Math.PI) diff -= Math.PI * 2;
          if (diff < -Math.PI) diff += Math.PI * 2;
          this.yaw = THREE.MathUtils.damp(this.yaw, this.yaw + diff, 8.0, dt);
          if (Math.abs(diff) < 0.015) {
            this.yaw = this.seatYawTarget;
            this.seatYawTarget = null;
          }
        }
        if (this.perspectiveMode === 'third_person') {
          const seatGroundY = this.seatedSeat
            ? this.seatedSeat.worldPosition.y - 0.45
            : this.position.y - 1.12;
          const seatFaceYaw = this.seatedSeat ? this.seatedSeat.facingAngle : this.yaw;
          this.updateAvatarAndThirdPersonCamera('sit', 0, dt, seatGroundY, seatFaceYaw);
        } else {
          if (this.playerAvatar) this.playerAvatar.setVisible(false);
          this.camera.position.set(this.position.x, this.smoothedCameraY, this.position.z);
          this._scratchLookTarget.set(
            this.position.x + Math.sin(this.yaw) * Math.cos(this.pitch),
            this.smoothedCameraY + Math.sin(this.pitch),
            this.position.z + Math.cos(this.yaw) * Math.cos(this.pitch)
          );
          this.camera.lookAt(this._scratchLookTarget);
        }

    // Update Driving Mode single vehicle-nose headlight SpotLight (auto ON during 17:40-05:45 WIB or dark rain)
    this.updateVehicleHeadlight();
        this.syncIndoorLightingTransition();
        this.updateCenterRaycast();
        this.updateGhostPreview();
        this.emitState();
        return;
      }
    }

    // Query nearby chair/sofa (must be hierarchy visible)
    const seatCandidate = InteriorInteractiveSystem.getInstance().getNearestSeat(this.position, 2.8);
    if (seatCandidate && this.buildingManager) {
      const seatBldGroup = this.buildingManager.getBuildingGroup(seatCandidate.buildingId);
      const furGroup = seatBldGroup?.getObjectByName('DynamicFurnitureGroup') || seatBldGroup?.userData?.dynamicFurnitureGroup;
      if (furGroup && !isObjectHierarchyVisible(furGroup)) {
        this.nearbySeat = null;
      } else {
        this.nearbySeat = seatCandidate;
      }
    } else {
      this.nearbySeat = seatCandidate;
    }

    // Smooth horizontal velocity acceleration & deceleration (heavier momentum in Driving Mode)
    const isSprinting = this.keysDown.has('ShiftLeft') || this.keysDown.has('ShiftRight');
    const walkingFloodDepth =
      !this.isDrivingMode && !this.insideBuildingId && this.engine?.floodSimulationSystem
        ? this.engine.floodSimulationSystem.getWaterDepthAt(this.position.x, this.position.z)
        : 0;
    const wadeSpeedScale =
      walkingFloodDepth > 0.035
        ? THREE.MathUtils.lerp(0.88, 0.56, THREE.MathUtils.clamp((walkingFloodDepth - 0.035) / 0.36, 0, 1))
        : 1.0;
    const maxSpeed = this.isDrivingMode
      ? (isSprinting ? this.drivingBoostSpeed : this.drivingSpeed)
      : (isSprinting ? this.sprintSpeed : this.walkSpeed) * wadeSpeedScale;

    let forward = 0;
    let strafe = 0;

    if (!this.isDrawerOpen && !this.isPhotoModeOpen) {
      if (this.keysDown.has('KeyW') || this.keysDown.has('ArrowUp')) forward += 1;
      if (this.keysDown.has('KeyS') || this.keysDown.has('ArrowDown')) forward -= 1;
      if (this.keysDown.has('KeyA') || this.keysDown.has('ArrowLeft')) strafe -= 1;
      if (this.keysDown.has('KeyD') || this.keysDown.has('ArrowRight')) strafe += 1;
    }

    let targetVx = 0;
    let targetVz = 0;
    if (forward !== 0 || strafe !== 0) {
      const len = Math.hypot(forward, strafe);
      forward /= len;
      strafe /= len;

      const sinY = Math.sin(this.yaw);
      const cosY = Math.cos(this.yaw);

      targetVx = (sinY * forward - cosY * strafe) * maxSpeed;
      targetVz = (cosY * forward + sinY * strafe) * maxSpeed;
    }

    const velLambda = this.isDrivingMode ? 6.5 : 14.0;
    this.currentVelocityX = THREE.MathUtils.damp(this.currentVelocityX, targetVx, velLambda, dt);
    this.currentVelocityZ = THREE.MathUtils.damp(this.currentVelocityZ, targetVz, velLambda, dt);

    if (Math.abs(this.currentVelocityX) < 0.0005) this.currentVelocityX = 0;
    if (Math.abs(this.currentVelocityZ) < 0.0005) this.currentVelocityZ = 0;

    const dx = this.currentVelocityX * dt;
    const dz = this.currentVelocityZ * dt;

    if (Math.abs(dx) > 0.00001 || Math.abs(dz) > 0.00001) {
      // Arscity v11.0 Swept CCD horizontal movement slices (<= 0.25m per substep) so sprinting or frame spikes never tunnel through thin walls
      const totalStepDist = Math.hypot(dx, dz);
      const ccdSlices = Math.max(1, Math.min(12, Math.ceil(totalStepDist / 0.25)));
      const sliceDx = dx / ccdSlices;
      const sliceDz = dz / ccdSlices;

      for (let s = 0; s < ccdSlices; s++) {
        if (this.fpGhostWalkXRay) {
          // X-Ray ("Tembus Gedung") bypasses building wall colliders, but NEVER lets the player stroll off-map into deep open ocean!
          const nx = this.position.x + sliceDx;
          const nz = this.position.z + sliceDz;
          if (!this.isDeepUnbridgedWater(nx, nz)) {
            this.position.x = nx;
            this.position.z = nz;
          } else {
            if (Math.abs(sliceDx) > 0.00001 && !this.isDeepUnbridgedWater(this.position.x + sliceDx, this.position.z)) {
              this.position.x += sliceDx;
              this.currentVelocityZ = 0;
            } else if (Math.abs(sliceDz) > 0.00001 && !this.isDeepUnbridgedWater(this.position.x, this.position.z + sliceDz)) {
              this.position.z += sliceDz;
              this.currentVelocityX = 0;
            } else {
              this.currentVelocityX = 0;
              this.currentVelocityZ = 0;
              break;
            }
          }
        } else {
          const stepUp = this.evaluatePredictiveStepUp(sliceDx, sliceDz);
          const canMove =
            !stepUp.blocked &&
            this.testWallCollision(sliceDx, sliceDz) &&
            !this.isDeepUnbridgedWater(this.position.x + sliceDx, this.position.z + sliceDz);
          if (canMove) {
            this.position.x += sliceDx;
            this.position.z += sliceDz;
          } else {
            const stepX = this.evaluatePredictiveStepUp(sliceDx, 0);
            const stepZ = this.evaluatePredictiveStepUp(0, sliceDz);
            if (
              Math.abs(sliceDx) > 0.00001 &&
              !stepX.blocked &&
              this.testWallCollision(sliceDx, 0) &&
              !this.isDeepUnbridgedWater(this.position.x + sliceDx, this.position.z)
            ) {
              this.position.x += sliceDx;
              this.currentVelocityZ = 0;
            } else if (
              Math.abs(sliceDz) > 0.00001 &&
              !stepZ.blocked &&
              this.testWallCollision(0, sliceDz) &&
              !this.isDeepUnbridgedWater(this.position.x, this.position.z + sliceDz)
            ) {
              this.position.z += sliceDz;
              this.currentVelocityX = 0;
            } else {
              this.currentVelocityX = 0;
              this.currentVelocityZ = 0;
              break;
            }
          }
        }
      }
    }

    // Ground and Multi-Floor Elevation Evaluation (auto-clamps outdoor deep water/underdeck traps)
    const rawGroundY = this.calculateGroundHeight(this.position.x, this.position.z);
    const groundY =
      !this.insideBuildingId && !this.fpGhostWalkXRay && rawGroundY < -0.15
        ? Math.max(rawGroundY, -0.12)
        : rawGroundY;
    const targetY = groundY + this.eyeHeight;

    // Apply gravity & jumping with Indoor Ceiling Head-Bump Check (0.25m clearance)
    if (this.isOnStairs && this.isGrounded && this.velocityY <= 0) {
      // Physical feet lock cleanly to stair ramp while camera Y damps smoothly below
      this.position.y = targetY;
      this.velocityY = 0;
      this.isGrounded = true;
    } else {
      const wasUploadingJump = this.velocityY > 0;
      this.velocityY += this.gravity * dt;
      this.position.y += this.velocityY * dt;

      if (wasUploadingJump || this.velocityY > 0) {
        const ceilingY = this.getCurrentFloorCeilingY();
        if (ceilingY !== null) {
          const maxEyeY = ceilingY - this.ceilingHeadClearance;
          if (this.position.y >= maxEyeY) {
            this.position.y = maxEyeY;
            if (this.velocityY > 0) {
              this.velocityY = 0;
            }
          }
        }
      }

      // Smooth step-up elevation vs regular landing
      if (this.position.y < targetY) {
        const stepDelta = targetY - this.position.y;
        if (this.isGrounded && stepDelta <= 0.45 && this.velocityY <= 0) {
          // T3.2: Elevate avatar Y with damp (lambda ~12) for smooth step-up without jumping
          this.position.y = THREE.MathUtils.damp(this.position.y, targetY, 12.0, dt);
          if (Math.abs(targetY - this.position.y) < 0.005) {
            this.position.y = targetY;
          }
          this.velocityY = 0;
          this.isGrounded = true;
        } else {
          this.position.y = targetY;
          this.velocityY = 0;
          this.isGrounded = true;
        }
      } else if (this.position.y === targetY) {
        this.velocityY = 0;
        this.isGrounded = true;
      } else {
        this.isGrounded = false;
      }
    }

    // T3.5 + v9.0 Gate 1: Surface material footstep audio + 3D shallow-water splash bursts
    const horizontalDist = Math.hypot(dx, dz);
    if (this.isGrounded && horizontalDist > 0.0001) {
      this.traversedDistance += horizontalDist;
      const strideInterval = walkingFloodDepth > 0.035 ? 1.15 : 1.8;
      if (this.traversedDistance >= strideInterval) {
        this.traversedDistance -= strideInterval;
        if (walkingFloodDepth > 0.035) {
          const speedNow = Math.hypot(this.currentVelocityX, this.currentVelocityZ);
          this.engine?.splashParticlePool?.emitFootstepSplash(
            this.position.x,
            groundY,
            this.position.z,
            walkingFloodDepth,
            speedNow
          );
          proceduralAudio.playWaterSplash(
            THREE.MathUtils.clamp(0.42 + walkingFloodDepth * 1.4, 0.42, 0.95),
            'footstep'
          );
        } else {
          const mat = this.detectSurfaceMaterial();
          proceduralAudio.playFootstep(mat);
        }
      }
    }

    // Throttled roof raycast (every 150ms instead of every frame)
    this.roofCheckAccumulatorMs += dt * 1000;
    if (this.insideBuildingId) {
      this.isUnderRoof = true;
    } else if (this.roofCheckAccumulatorMs >= 150) {
      this.roofCheckAccumulatorMs = 0;
      this.isUnderRoof = this.checkIfUnderRoof(this.position);
    }

    this.syncIndoorLightingTransition();
    this.updateEyeLightAdaptation(dt);

    // Smooth camera Y on stairs via THREE.MathUtils.damp so stair transition never jitters
    if (this.isOnStairs && this.isGrounded) {
      this.smoothedCameraY = THREE.MathUtils.damp(this.smoothedCameraY, this.position.y, 16.0, dt);
    } else if (this.isGrounded && Math.abs(this.smoothedCameraY - this.position.y) > 0.001) {
      this.smoothedCameraY = THREE.MathUtils.damp(this.smoothedCameraY, this.position.y, 24.0, dt);
    } else {
      this.smoothedCameraY = this.position.y;
    }

    // T3.6: Smooth vertical head bobbing (~0.015m amplitude)
    const uiState = useUIStore.getState();
    const isReducedMotion = uiState.reduceMotion || (typeof window !== 'undefined' && window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);
    const isSettingEnabled = uiState.cameraBobbing !== false && this.cameraBobbingEnabled;
    const isMoving = this.isGrounded && Math.hypot(this.currentVelocityX, this.currentVelocityZ) > 0.15;
    const isAimingOrPlacing = Boolean(
      this.activeTool !== 'pointer' ||
      this.isDrawerOpen ||
      this.grabbedFurniture ||
      this.isPhotoModeOpen ||
      Boolean(this.hoveredFurniture)
    );

    const shouldBob = isSettingEnabled && !isReducedMotion && isMoving && !isAimingOrPlacing && !this.isDrivingMode;
    const targetBobAmp = shouldBob ? this.bobbingAmplitude : 0.0;

    // Smoothly damp to stop within ~0.15s when idle or aiming (lambda = 20)
    this.smoothedBobbingTarget = THREE.MathUtils.damp(this.smoothedBobbingTarget, targetBobAmp, 20.0, dt);

    if (shouldBob) {
      const moveSpeed = Math.hypot(this.currentVelocityX, this.currentVelocityZ);
      const cadenceFreq = moveSpeed * 3.5;
      this.bobbingPhase += cadenceFreq * dt;
    }

    this.currentBobbingOffset = Math.sin(this.bobbingPhase) * this.smoothedBobbingTarget;

    // Apply to Three.js camera (1st-Person eye OR 3rd-Person spring-arm with wall collision + visible Avatar)
    const moveSpeedNow = Math.hypot(this.currentVelocityX, this.currentVelocityZ);
    if (moveSpeedNow > 0.25) {
      this.avatarHeadingYaw = Math.atan2(this.currentVelocityX, this.currentVelocityZ);
    } else if (this.perspectiveMode === 'third_person') {
      let diffY = this.yaw - this.avatarHeadingYaw;
      while (diffY > Math.PI) diffY -= Math.PI * 2;
      while (diffY < -Math.PI) diffY += Math.PI * 2;
      this.avatarHeadingYaw += diffY * Math.min(1, dt * 6.0);
    }

    if (this.perspectiveMode === 'third_person') {
      const animMode = moveSpeedNow > 5.4 ? 'run' : moveSpeedNow > 0.2 ? 'walk' : 'idle';
      this.updateAvatarAndThirdPersonCamera(animMode, moveSpeedNow, dt, groundY, this.avatarHeadingYaw);
    } else {
      if (this.playerAvatar) this.playerAvatar.setVisible(false);
      this.camera.position.set(this.position.x, this.smoothedCameraY + this.currentBobbingOffset, this.position.z);
      this._scratchLookTarget.set(
        this.position.x + Math.sin(this.yaw) * Math.cos(this.pitch),
        this.smoothedCameraY + this.currentBobbingOffset + Math.sin(this.pitch),
        this.position.z + Math.cos(this.yaw) * Math.cos(this.pitch)
      );
      this.camera.lookAt(this._scratchLookTarget);
    }

    // Update Driving Mode single vehicle-nose headlight SpotLight (auto ON during 17:40-05:45 WIB or dark rain)
    this.updateVehicleHeadlight();

    // Sync X-Ray translucency across nearby <= 35m buildings when active
    if (this.fpGhostWalkXRay && this.buildingManager && typeof this.buildingManager.updateXRayMode === 'function') {
      const now = typeof performance !== 'undefined' ? performance.now() : Date.now();
      const movedSq =
        (this.position.x - this.lastXRaySyncPos.x) ** 2 +
        (this.position.z - this.lastXRaySyncPos.z) ** 2;
      if (now - this.lastXRaySyncTime >= 150 && movedSq >= 2.25) {
        this.lastXRaySyncTime = now;
        this.lastXRaySyncPos.copy(this.position);
        this.buildingManager.updateXRayMode(true, this.position, 35.0);
      }
    }

    // Interactive Raycast & Ghost update
    this.updateCenterRaycast();
    this.updateGhostPreview();

    this.emitState();
  }

  /**
   * Converts a World Space point into Building Group Local Space using Three.js Matrix4
   * (updateMatrixWorld(true) + worldToLocal) when the building group is available,
   * falling back to exact Three.js Y-rotation math when only BuildingInstance data exists.
   */
  private worldToBuildingLocal(
    bld: BuildingInstance,
    bldGroup: THREE.Object3D | undefined | null,
    worldPoint: THREE.Vector3
  ): THREE.Vector3 {
    if (bldGroup) {
      const needsRigidNormalize =
        Math.abs(bldGroup.scale.x - 1) > 1e-4 ||
        Math.abs(bldGroup.scale.y - 1) > 1e-4 ||
        Math.abs(bldGroup.scale.z - 1) > 1e-4;
      if (needsRigidNormalize) {
        const sx = bldGroup.scale.x;
        const sy = bldGroup.scale.y;
        const sz = bldGroup.scale.z;
        bldGroup.scale.set(1, 1, 1);
        bldGroup.parent?.updateMatrixWorld(true);
        bldGroup.updateMatrixWorld(true);
        const res = bldGroup.worldToLocal(worldPoint.clone());
        bldGroup.scale.set(sx, sy, sz);
        bldGroup.updateMatrixWorld(true);
        return res;
      }
      bldGroup.parent?.updateMatrixWorld(true);
      bldGroup.updateMatrixWorld(true);
      return bldGroup.worldToLocal(worldPoint.clone());
    }
    const dx = worldPoint.x - bld.position.x;
    const dy = worldPoint.y - bld.position.y;
    const dz = worldPoint.z - bld.position.z;
    const rot = bld.rotationY || 0;
    const cos = Math.cos(rot);
    const sin = Math.sin(rot);
    return new THREE.Vector3(
      dx * cos - dz * sin,
      dy,
      dx * sin + dz * cos
    );
  }

  /**
   * Converts a Building Group Local Space point into World Space using Three.js Matrix4
   * (updateMatrixWorld(true) + localToWorld) with exact Three.js Y-rotation fallback.
   */
  private buildingLocalToWorld(
    bld: BuildingInstance,
    bldGroup: THREE.Object3D | undefined | null,
    localPoint: THREE.Vector3
  ): THREE.Vector3 {
    if (bldGroup) {
      const needsRigidNormalize =
        Math.abs(bldGroup.scale.x - 1) > 1e-4 ||
        Math.abs(bldGroup.scale.y - 1) > 1e-4 ||
        Math.abs(bldGroup.scale.z - 1) > 1e-4;
      if (needsRigidNormalize) {
        const sx = bldGroup.scale.x;
        const sy = bldGroup.scale.y;
        const sz = bldGroup.scale.z;
        bldGroup.scale.set(1, 1, 1);
        bldGroup.parent?.updateMatrixWorld(true);
        bldGroup.updateMatrixWorld(true);
        const res = bldGroup.localToWorld(localPoint.clone());
        bldGroup.scale.set(sx, sy, sz);
        bldGroup.updateMatrixWorld(true);
        return res;
      }
      bldGroup.parent?.updateMatrixWorld(true);
      bldGroup.updateMatrixWorld(true);
      return bldGroup.localToWorld(localPoint.clone());
    }
    const rot = bld.rotationY || 0;
    const cos = Math.cos(rot);
    const sin = Math.sin(rot);
    return new THREE.Vector3(
      bld.position.x + (localPoint.x * cos + localPoint.z * sin),
      bld.position.y + localPoint.y,
      bld.position.z + (-localPoint.x * sin + localPoint.z * cos)
    );
  }

  /**
   * Indoor room check: Player (x, z) is inside the building walls.
   * Uses wallInset = 0.12m so that the moment the player crosses the door threshold,
   * indoor room detection and furniture mode activate smoothly.
   */
  public isPositionInsideInnerWalls(bld: BuildingInstance, x: number, z: number): boolean {
    const dx = x - bld.position.x;
    const dz = z - bld.position.z;
    const rot = bld.rotationY || 0;
    const cos = Math.cos(rot);
    const sin = Math.sin(rot);
    const localX = dx * cos - dz * sin;
    const localZ = dx * sin + dz * cos;

    const wallInset = 0.12;
    const effMainW = bld.subParts?.main_tower?.partWidth ?? bld.width ?? 10;
    const effMainL = bld.subParts?.main_tower?.partDepth ?? bld.length ?? 10;
    const hw = effMainW * 0.5 - wallInset;
    const hl = effMainL * 0.5 - wallInset;

    if (hw <= 0 || hl <= 0) return false;

    if (bld.footprintPolygon && bld.footprintPolygon.length >= 3) {
      const inPoly = PolygonMath.isPointInPolygon(
        { x: localX, y: localZ },
        bld.footprintPolygon.map((p) => ({ x: p.x, y: p.y }))
      );
      if (inPoly) return true;
    }

    if (Math.abs(localX) <= hw && Math.abs(localZ) <= hl) {
      return true;
    }

    // Check stretched side_wing interior bay if customized separately
    if (bld.subParts?.side_wing) {
      const wingW = bld.subParts.side_wing.partWidth;
      const wingD = bld.subParts.side_wing.partDepth;
      const wingCenterX = hw + wingW * 0.5;
      const wingHalfW = Math.max(0.1, wingW * 0.5 - wallInset);
      const wingHalfL = Math.max(0.1, wingD * 0.5 - wallInset);
      if (
        Math.abs(localX - wingCenterX) <= wingHalfW &&
        Math.abs(localZ) <= wingHalfL
      ) {
        return true;
      }
    }

    return false;
  }

  /**
   * Synchronizes First-Person collision volumes and stairwell zones immediately
   * after a building is stretched or its sub-parts (main_tower / side_wing / floorCount)
   * are resized, preventing phantom collisions with stale walls or misaligned stairs.
   */
  public rebuildInteriorCollidersAndStairZones(buildingId: string, syncManager: boolean = true): void {
    if (syncManager && this.buildingManager) {
      this.buildingManager.rebuildInteriorCollidersAndStairZones(buildingId);
    }

    const grp = this.buildingManager?.getBuildingGroup(buildingId);
    if (grp) {
      grp.updateMatrixWorld(true);
      if (grp.userData) delete grp.userData._cachedBoundingSphere;
      grp.traverse((child) => {
        if (child.userData) delete child.userData._cachedBoundingSphere;
      });
    }

    this.hoveredSurface = null;
    this.hoveredFurniture = null;

    if (this.isActive && this.insideBuildingId === buildingId && this.buildingManager) {
      const bld = this.buildingManager.buildings.get(buildingId);
      if (bld) {
        this.totalFloors = Math.max(1, bld.floorCount || (bld.floors ? bld.floors.length : 1));
        this.currentFloor = Math.min(this.currentFloor, this.totalFloors);
        this.targetFloor = Math.min(this.targetFloor, this.totalFloors);
        this.calculateGroundHeight(this.position.x, this.position.z, false);
        this.emitState();
      }
    }
  }

  private isPlacedFurnitureObject(obj: THREE.Object3D | null): boolean {
    let cur: THREE.Object3D | null = obj;
    while (cur) {
      if (
        cur.userData?.furnitureId ||
        cur.userData?.isFurniture ||
        cur.name === 'DynamicFurnitureGroup' ||
        (typeof cur.name === 'string' && cur.name.startsWith('Furniture_'))
      ) {
        return true;
      }
      cur = cur.parent;
    }
    return false;
  }

  private getBuildingFromObject(obj: THREE.Object3D | null): BuildingInstance | null {
    let cur: THREE.Object3D | null = obj;
    while (cur) {
      if (cur.userData?.buildingId && this.buildingManager) {
        const found = this.buildingManager.buildings.get(cur.userData.buildingId);
        if (found) return found;
      }
      cur = cur.parent;
    }
    return null;
  }

  public getPlacedFurnitureFromObject(obj: THREE.Object3D | null): { id: string; type: string } | null {
    let cur: THREE.Object3D | null = obj;
    while (cur) {
      if (cur.userData?.furnitureId) {
        return { id: cur.userData.furnitureId, type: cur.userData.type || '' };
      }
      cur = cur.parent;
    }
    return null;
  }

  /**
   * 2D bounding-box collision test against placed furniture with height > 0.4m
   * (tables, beds, cafe counters, wardrobes), allowing smooth sliding along sides.
   */
  public attachWasmCore(core: WasmCoreInstance | null): void {
    this.wasmCore = core;
    this.wasmOptOut = core === null;
    this._wasmSyncedBldId = '';
    this._wasmSyncedLen = -1;
  }

  public isUsingWasm(): boolean {
    return (this.wasmCore ?? (!this.wasmOptOut ? WasmCoreBridge.getShared() : null)) !== null;
  }

  private resolveWasmCore(): WasmCoreInstance | null {
    return this.wasmCore ?? (!this.wasmOptOut ? WasmCoreBridge.getShared() : null);
  }

  private syncFurnitureCollidersToWasm(bld: BuildingInstance, plinth: number, core: WasmCoreInstance): void {
    const placed = (bld.userData?.placedFurniture || []) as PlacedFurnitureData[];
    const len = placed.length;
    let hA = 2166136261;
    let hB = 0;
    for (let i = 0; i < len; i++) {
      const f = placed[i];
      const px = f.position[0];
      const py = f.position[1] || 0;
      const pz = f.position[2];
      const rot = f.rotationY || 0;
      const fl = f.floorIndex || 1;
      const loc = f.isGroupLocalY ? 1 : 0;
      const t0 = f.type.charCodeAt(0) || 0;
      const idLen = f.id.length;
      const idLast = idLen > 0 ? f.id.charCodeAt(idLen - 1) : 0;
      hA = ((hA * 33) + fl * 97 + loc * 13 + t0 * 7 + idLen * 29 + idLast) | 0;
      hB += (px * 13.37 + py * 7.91 + pz * 19.73 + rot * 31.11) * (i + 1);
    }

    if (
      bld.id === this._wasmSyncedBldId &&
      plinth === this._wasmSyncedPlinth &&
      len === this._wasmSyncedLen &&
      hA === this._wasmSyncedHashA &&
      hB === this._wasmSyncedHashB
    ) {
      return;
    }

    this._wasmFurnitureIdMap.clear();
    const colliders: WasmFurnitureColliderInput[] = new Array(len);
    for (let i = 0; i < len; i++) {
      const fur = placed[i];
      const itemId = i + 1;
      this._wasmFurnitureIdMap.set(fur.id, itemId);
      const furItem = FURNITURE_CATALOG_BY_ID.get(fur.type);
      const furBaseY = fur.isGroupLocalY ? (fur.position[1] - plinth) : (fur.position[1] || 0);
      colliders[i] = {
        itemId,
        floorIndex: fur.floorIndex || 1,
        localX: fur.position[0],
        localZ: fur.position[2],
        baseY: furBaseY,
        height: furItem?.height ?? 0.85,
        width: furItem?.width ?? 0.8,
        depth: furItem?.depth ?? 0.8,
        rotationY: fur.rotationY || 0,
      };
    }
    WasmPhase3Batch.syncFurnitureCollidersWasm(colliders, 4.0, core);
    this._wasmSyncedBldId = bld.id;
    this._wasmSyncedPlinth = plinth;
    this._wasmSyncedLen = len;
    this._wasmSyncedHashA = hA;
    this._wasmSyncedHashB = hB;
  }

  public testFurnitureCollision2D(dx: number, dz: number, playerRadius: number = 0.20): boolean {
    if (!this.buildingManager) return true;

    const nextX = this.position.x + dx;
    const nextZ = this.position.z + dz;

    let bld: BuildingInstance | undefined;
    if (this.insideBuildingId) {
      bld = this.buildingManager.buildings.get(this.insideBuildingId);
    }
    if (!bld && typeof this.buildingManager.getBuildingAtPosition === 'function') {
      bld = this.buildingManager.getBuildingAtPosition(nextX, nextZ) ?? undefined;
    }
    if (!bld || !bld.userData?.placedFurniture || bld.userData.placedFurniture.length === 0) {
      return true;
    }

    const rot = bld.rotationY || 0;
    const cosR = Math.cos(rot);
    const sinR = Math.sin(rot);

    const curDx = this.position.x - bld.position.x;
    const curDz = this.position.z - bld.position.z;
    const curLocalX = curDx * cosR - curDz * sinR;
    const curLocalZ = curDx * sinR + curDz * cosR;

    const nextDx = nextX - bld.position.x;
    const nextDz = nextZ - bld.position.z;
    const nextLocalX = nextDx * cosR - nextDz * sinR;
    const nextLocalZ = nextDx * sinR + nextDz * cosR;

    const plinth = bld.plinthHeight ?? 0.35;
    const playerFeetLocalY = (this.position.y - this.eyeHeight) - (bld.position.y + plinth);

    const core = this.resolveWasmCore();
    if (core && typeof core.exports.phys_test_furniture_move_local === 'function') {
      this.syncFurnitureCollidersToWasm(bld, plinth, core);
      const ignoredId = this.grabbedFurniture
        ? (this._wasmFurnitureIdMap.get(this.grabbedFurniture.data.id) ?? -1)
        : -1;
      return (
        core.exports.phys_test_furniture_move_local(
          curLocalX,
          curLocalZ,
          nextLocalX,
          nextLocalZ,
          playerFeetLocalY,
          this.currentFloor,
          ignoredId,
          playerRadius
        ) === 1
      );
    }

    for (const fur of bld.userData.placedFurniture as PlacedFurnitureData[]) {
      if (this.grabbedFurniture && fur.id === this.grabbedFurniture.data.id) continue;
      if ((fur.floorIndex || 1) !== this.currentFloor) continue;

      const furItem = FURNITURE_CATALOG_BY_ID.get(fur.type);
      const furHeight = furItem?.height ?? 0.85;
      if (furHeight <= 0.4) continue;

      // Allow jumping cleanly above low furniture if feet clear the top
      const furBaseY = fur.isGroupLocalY
        ? (fur.position[1] - plinth)
        : (fur.position[1] || 0);
      if (playerFeetLocalY >= furBaseY + furHeight - 0.05) continue;

      const { effectiveHalfW, effectiveHalfD } = computeRotatedFurnitureHalfExtents(
        furItem?.width ?? 0.8,
        furItem?.depth ?? 0.8,
        fur.rotationY || 0
      );

      const padW = effectiveHalfW + playerRadius;
      const padD = effectiveHalfD + playerRadius;

      const relNextX = Math.abs(nextLocalX - fur.position[0]);
      const relNextZ = Math.abs(nextLocalZ - fur.position[2]);

      if (relNextX < padW && relNextZ < padD) {
        const relCurX = Math.abs(curLocalX - fur.position[0]);
        const relCurZ = Math.abs(curLocalZ - fur.position[2]);

        // If already slightly inside (e.g., standing up from a seat), permit outward escape
        if (relCurX < padW && relCurZ < padD) {
          const curNormDist = Math.hypot(relCurX / padW, relCurZ / padD);
          const nextNormDist = Math.hypot(relNextX / padW, relNextZ / padD);
          if (nextNormDist < curNormDist) {
            return false;
          }
        } else {
          return false;
        }
      }
    }

    return true;
  }

  public testWallCollision(dx: number, dz: number): boolean {
    if (this.fpGhostWalkXRay) return true;
    const moveLen = Math.hypot(dx, dz);
    if (moveLen < 0.0001) return true;

    const playerRadius = 0.20;

    // 1. Check 2D bounding boxes of solid furniture (height > 0.4m)
    if (!this.testFurnitureCollision2D(dx, dz, playerRadius)) {
      return false;
    }

    this._scratchMoveDir.set(dx, 0, dz).normalize();
    // Test at knee/step (>0.42m wall check), waist, and chest heights
    this._scratchOriginLow.set(this.position.x, this.position.y - 1.15, this.position.z);
    this._scratchOriginWaist.set(this.position.x, this.position.y - 0.75, this.position.z);
    this._scratchOriginChest.set(this.position.x, this.position.y - 0.35, this.position.z);

    if (!this.buildingManager || this.buildingManager.masterGroup.children.length === 0) {
      return true;
    }

    const nearby = this.filterNearbyRayTargets(
      this.buildingManager.masterGroup.children,
      this.position,
      Math.max(1.0, moveLen + playerRadius + 0.5),
      this._nearbyTargetsScratch
    );
    if (nearby.length === 0) {
      return true;
    }

    const origins = [this._scratchOriginLow, this._scratchOriginWaist, this._scratchOriginChest];
    for (const origin of origins) {
      this.horizontalRaycaster.set(origin, this._scratchMoveDir);
      this.horizontalRaycaster.far = Math.max(0.35, moveLen + playerRadius);

      this._nearbyRayScratch.length = 0;
      for (let i = 0; i < nearby.length; i++) {
        if (doesRayIntersectCachedSphere(this.horizontalRaycaster.ray, nearby[i])) {
          this._nearbyRayScratch.push(nearby[i]);
        }
      }
      if (this._nearbyRayScratch.length === 0) continue;

      const hits = this.horizontalRaycaster.intersectObjects(
        this._nearbyRayScratch,
        true
      );

      for (const hit of hits) {
        // Skip door leaves, portal casings, interactive doors, walkable stair treads/stringers, and non-collidable overlays
        // (upper-floor drop-off guardrails use xrayRole === 'stair_guardrail' and remain solid barriers!)
        if (
          hit.object.userData?.isDoor ||
          hit.object.userData?.isWalkThroughPortal ||
          hit.object.userData?.isNoCollision ||
          hit.object.userData?.isStairStep ||
          hit.object.userData?.isStairStringer ||
          hit.object.userData?.isStairRailing ||
          hit.object.userData?.xrayRole === 'stair' ||
          this.isPlacedFurnitureObject(hit.object) ||
          hit.object.name?.toLowerCase().includes('door') ||
          hit.object.name?.toLowerCase().includes('portal') ||
          hit.object.name?.toLowerCase().includes('silhouette')
        ) {
          continue;
        }

        // Open-wall pavilion handling (pendopo, gazebo): never block entry with outer bounding box;
        // only collide with solid support columns/pillars (radius 0.25m) or actual solid interior walls
        const hitBld = this.getBuildingFromObject(hit.object);
        const isOpenWallBld =
          hitBld &&
          (hitBld.presetKey?.includes('pendopo') ||
            hitBld.presetKey?.includes('gazebo') ||
            hitBld.userData?.isOpenWallStructure ||
            hitBld.userData?.isOpenWall);

        if (isOpenWallBld) {
          const isSupportColumn =
            hit.object.userData?.isColumn ||
            hit.object.userData?.isPillar ||
            hit.object.name?.toLowerCase().includes('col') ||
            hit.object.name?.toLowerCase().includes('pillar') ||
            hit.object.name?.toLowerCase().includes('soko') ||
            hit.object.name?.toLowerCase().includes('umpak');

          if (!isSupportColumn) {
            // Free walk-through for open pavilion perimeter
            continue;
          }
        }

        if (hit.distance < playerRadius) {
          if (hit.face) {
            this._scratchWorldNormal.copy(hit.face.normal).applyQuaternion(
              hit.object.getWorldQuaternion(this._scratchWorldQuat)
            );
            if (this._scratchMoveDir.dot(this._scratchWorldNormal) < -0.15) {
              return false;
            }
          } else {
            return false;
          }
        }
      }
    }

    return true;
  }

  private calculateGroundHeight(x: number, z: number, isSpawning: boolean = false): number {
    return this.sampleGroundHeight(x, z, isSpawning, false).y;
  }

  private sampleGroundHeight(
    x: number,
    z: number,
    isSpawning: boolean = false,
    probeOnly: boolean = false
  ): { y: number; onStairs: boolean } {
    if (!probeOnly) {
      this.isOnStairs = false;
    }

    const bld = this.buildingManager?.getBuildingAtPosition?.(x, z);
    const isStrictlyInside = bld ? this.isPositionInsideInnerWalls(bld, x, z) : false;

    // Check if player is on the building's plinth or entrance porch threshold
    let isAtPlinth = false;
    let plinthTargetY = 0;
    if (bld) {
      const dx = x - bld.position.x;
      const dz = z - bld.position.z;
      const rot = bld.rotationY || 0;
      const cos = Math.cos(rot);
      const sin = Math.sin(rot);
      const localX = dx * cos - dz * sin;
      const localZ = dx * sin + dz * cos;
      const hw = (bld.width || 10) * 0.5 + 0.25;
      const hl = (bld.length || 10) * 0.5 + 0.25;
      if (Math.abs(localX) <= hw && Math.abs(localZ) <= hl) {
        isAtPlinth = true;
        plinthTargetY = bld.position.y + (bld.plinthHeight ?? 0.35);
      }
    }

    if (bld && isStrictlyInside) {
      const totalFloors = Math.max(1, bld.floorCount || (bld.floors ? bld.floors.length : 1));
      const flH = bld.floorHeight || 3.2;
      const plinth = bld.plinthHeight ?? 0.35;

      let effActiveFlight =
        this.activeStairBuildingId === bld.id ? this.activeStairFlightIndex : null;
      let effTargetFloor = Math.max(1, Math.min(totalFloors, this.targetFloor));

      if (!probeOnly) {
        this.insideBuildingId = bld.id;
        this.insideBuildingName = bld.name;
        this.totalFloors = totalFloors;
        if (this.activeStairBuildingId !== bld.id) {
          this.activeStairFlightIndex = null;
          this.activeStairBuildingId = bld.id;
          effActiveFlight = null;
        }
      }

      // 1. Continuous Physical StairZone Check (synced 1:1 with single-source-of-truth StairwellSpec!)
      // Locks onto a single stair flight until the player exits the stairwell footprint so 3+ floor buildings
      // increment/decrement cleanly by exactly 1 floor per flight (never chaining premature multi-floor jumps).
      const stairZones: any[] = bld.userData?.stairZones || (bld as any).stairZones || [];
      if (stairZones.length > 0) {
        const dx = x - bld.position.x;
        const dz = z - bld.position.z;
        const rot = bld.rotationY || 0;
        const cos = Math.cos(rot);
        const sin = Math.sin(rot);
        const localX = dx * cos - dz * sin;
        const localZ = dx * sin + dz * cos;

        const refZone = stairZones[0] as any;
        const spec = bld.stairwellSpec || bld.userData?.stairwellSpec || refZone?.stairwellSpec;
        const effW = bld.subParts?.main_tower?.partWidth ?? bld.width ?? 12;
        const coreX = spec?.x ?? refZone?.coreX ?? -Math.max(1.2, Math.min(effW * 0.35, effW * 0.22));
        const runLength = spec?.runLength ?? refZone?.runLength ?? 3.2;
        const flightW = spec?.width ?? 1.35;
        const fMinX = spec?.holeMinX ?? refZone?.localFlightMinX ?? (coreX - flightW * 0.55);
        const fMaxX = spec?.holeMaxX ?? refZone?.localFlightMaxX ?? (coreX + flightW * 0.55);
        const zEnd = spec ? spec.holeMaxZ - 0.02 : (refZone?.coreZ ?? 0) + runLength * 0.5;
        const zStart = spec ? zEnd - runLength : (refZone?.coreZ ?? 0) - runLength * 0.5;
        const fMinZ = (spec?.holeMinZ ?? zStart) - 0.35;
        const fMaxZ = (spec?.holeMaxZ ?? zEnd) + 0.35;

        const inStairFootprint =
          localX >= fMinX &&
          localX <= fMaxX &&
          localZ >= fMinZ &&
          localZ <= fMaxZ;

        if (inStairFootprint) {
          const spanZ = Math.max(0.25, zEnd - zStart);
          const t = Math.max(0.0, Math.min(1.0, (localZ - zStart) / spanZ));

          let currentZone: any = null;
          if (effActiveFlight !== null) {
            currentZone = stairZones.find((sz: any) => sz.floorIndex === effActiveFlight) ?? null;
          } else {
            // Entering the stairwell from a flat floor landing:
            // - On Floor 2+ entering at the top (t >= 0.65), mount the descending flight (targetFloor - 2)
            //   so players smoothly descend instead of jumping up onto the next flight.
            // - Otherwise mount the ascending flight (targetFloor - 1) if present.
            const upZone = stairZones.find((sz: any) => sz.floorIndex === effTargetFloor - 1);
            const downZone = stairZones.find((sz: any) => sz.floorIndex === effTargetFloor - 2);

            if (downZone && t >= 0.65) {
              currentZone = downZone;
            } else if (upZone) {
              currentZone = upZone;
            } else if (downZone && isSpawning) {
              currentZone = downZone;
            }
            if (currentZone && !probeOnly) {
              this.activeStairFlightIndex = currentZone.floorIndex;
            }
          }

          if (currentZone) {
            const stairElevation = bld.position.y + currentZone.baseFloorY + t * currentZone.floorHeight;

            if (!probeOnly) {
              this.isOnStairs = true;
              // Update floor label cleanly once per flight without unlocking activeStairFlightIndex
              // until the player steps completely out of the stairwell footprint.
              if (t >= 0.96) {
                this.targetFloor = Math.min(totalFloors, currentZone.floorIndex + 2);
                this.currentFloor = this.targetFloor;
              } else if (t <= 0.04) {
                this.targetFloor = Math.max(1, currentZone.floorIndex + 1);
                this.currentFloor = this.targetFloor;
              }
            }

            return { y: stairElevation, onStairs: true };
          }
        } else if (effActiveFlight !== null) {
          // Exited stairwell footprint: resolve landing floor based on exit side (handles mid-flight turnarounds cleanly)
          const exitedFloor =
            localZ >= (zStart + zEnd) * 0.5
              ? Math.min(totalFloors, effActiveFlight + 2)
              : Math.max(1, effActiveFlight + 1);
          effTargetFloor = exitedFloor;
          if (!probeOnly) {
            this.targetFloor = exitedFloor;
            this.activeStairFlightIndex = null;
          }
        }
      } else if (!probeOnly) {
        this.activeStairFlightIndex = null;
      }

      const targetY = bld.position.y + plinth + (effTargetFloor - 1) * flH;
      if (!probeOnly) {
        this.currentFloor = effTargetFloor;
      }
      return { y: targetY, onStairs: false };
    }

    // Outside the building
    if (!probeOnly) {
      this.insideBuildingId = null;
      this.insideBuildingName = null;
      this.currentFloor = 1;
      this.targetFloor = 1;
      this.totalFloors = 1;
      this.activeStairFlightIndex = null;
      this.activeStairBuildingId = null;
    }

    let highestFloorY = -Infinity;
    const terrainY = this.terrain ? this.terrain.getHeightAt(x, z) : 0;

    // Raycast down to find elevated floors, decks, rooftops, or road/sidewalk surfaces.
    const currentFeetY = this.position.y - this.eyeHeight;
    const rayCastStartY = isSpawning
      ? Math.max(50.0, this.position.y + 10.0)
      : Math.max(currentFeetY + 0.55, terrainY + 0.55);

    this._scratchRayOrigin.set(x, rayCastStartY, z);
    this.downRaycaster.set(this._scratchRayOrigin, this._scratchDownDir);
    this.downRaycaster.far = isSpawning ? 100.0 : Math.max(5.0, rayCastStartY - terrainY + 1.0);

    if (this.buildingManager?.masterGroup && this.buildingManager.masterGroup.children.length > 0) {
      const nearby = this.filterNearbyRayTargets(
        this.buildingManager.masterGroup.children,
        this._scratchRayOrigin,
        1.0,
        this._nearbyTargetsScratch,
        this.downRaycaster.ray,
        true
      );
      if (nearby.length > 0) {
        const hits = this.downRaycaster.intersectObjects(nearby, true);
        for (const hit of hits) {
          // Ignore placed furniture & doors so player never stands on top of tables, beds, or wardrobes
          if (
            this.isPlacedFurnitureObject(hit.object) ||
            hit.object.userData?.isDoor ||
            hit.object.userData?.isWalkThroughPortal
          ) {
            continue;
          }

          // Upward-facing walkable surfaces (floors, stairs, plinths, decks)
          if (hit.face) {
            this._scratchWorldNormal
              .copy(hit.face.normal)
              .applyQuaternion(hit.object.getWorldQuaternion(this._scratchWorldQuat));
            if (this._scratchWorldNormal.y > 0.6) {
              if (isSpawning || hit.point.y <= currentFeetY + 0.55) {
                if (hit.point.y > highestFloorY) {
                  highestFloorY = hit.point.y;
                }
              }
            }
          }
        }
      }
    }

    // Raycast walkable road asphalt, sidewalks, intersections, cul-de-sacs, and bridges
    // When walking (!isSpawning):
    // - On dry ground (currentFeetY >= -0.15), cast from currentFeetY + 0.85m so pedestrians on 0m ground
    //   under a flyover stay on 0m instead of snapping upward onto the elevated bridge overhead.
    // - Below water/ground level (currentFeetY < -0.15), allow rescue up to +2.4m onto low river bridges (y <= 1.5m).
    const roadMaster =
      (this.engine as any)?.roadManager?.masterGroup ??
      (this.buildingManager as any)?.roadManager?.masterGroup;
    if (roadMaster && roadMaster.children && roadMaster.children.length > 0) {
      const isUnderWaterBed = !isSpawning && currentFeetY < -0.15;
      const roadRayStartY = isSpawning
        ? Math.max(rayCastStartY, terrainY + 6.0, 20.0)
        : Math.max(rayCastStartY, currentFeetY + (isUnderWaterBed ? 2.4 : 0.85));
      this._scratchRayOrigin.set(x, roadRayStartY, z);
      this.downRaycaster.set(this._scratchRayOrigin, this._scratchDownDir);
      this.downRaycaster.far = isSpawning
        ? Math.max(25.0, roadRayStartY - terrainY + 5.0)
        : Math.max(5.0, roadRayStartY - terrainY + 2.0);

      const nearbyRoads = this.filterNearbyRayTargets(
        roadMaster.children,
        this._scratchRayOrigin,
        1.0,
        this._nearbyTargetsScratch,
        this.downRaycaster.ray,
        true
      );
      if (nearbyRoads.length > 0) {
        const roadHits = this.downRaycaster.intersectObjects(nearbyRoads, true);
        for (const hit of roadHits) {
          const obj = hit.object;
          if ((obj as THREE.InstancedMesh).isInstancedMesh) continue;
          if (obj.userData?.isApillPole || obj.userData?.isNoCollision) continue;
          const objName = obj.name || '';
          if (
            objName.startsWith('RoadProps') ||
            objName.startsWith('Apill') ||
            objName.startsWith('BridgeParapet') ||
            objName.startsWith('BridgePier') ||
            objName.startsWith('BridgeArch') ||
            objName.startsWith('BridgePylon') ||
            objName.startsWith('BridgeCable') ||
            objName.startsWith('BridgeRailing') ||
            objName.startsWith('FlyoverRail') ||
            objName.includes('Tree') ||
            objName.includes('Canopy') ||
            objName.includes('Island') ||
            objName.includes('Skirt') ||
            objName === 'SubsurfaceDrainage' ||
            objName === 'BoulevardMedianCurb'
          ) {
            continue;
          }
          if (hit.face) {
            this._scratchWorldNormal
              .copy(hit.face.normal)
              .applyQuaternion(obj.getWorldQuaternion(this._scratchWorldQuat));
            if (this._scratchWorldNormal.y > 0.6) {
              const allowRiverBridgeRescue =
                isUnderWaterBed &&
                hit.point.y <= 1.5 &&
                hit.point.y - currentFeetY <= 2.4;
              const underDeckRescue =
                !this.insideBuildingId &&
                currentFeetY < hit.point.y - 0.15 &&
                (hit.point.y - currentFeetY <= 0.85 || allowRiverBridgeRescue);
              if (isSpawning || hit.point.y <= currentFeetY + 0.55 || underDeckRescue) {
                if (hit.point.y > highestFloorY) {
                  highestFloorY = hit.point.y;
                }
              }
            }
          }
        }
      }
    }

    // Raycast walkable timber waterfront docks / piers so stepping onto coastal piers keeps feet firmly ON the deck!
    const docksGroup = (this.engine as any)?.marineAndSkyEcosystem?.docksGroup;
    if (docksGroup && docksGroup.children && docksGroup.children.length > 0) {
      const dockRayStartY = Math.max(rayCastStartY, terrainY + 6.0, 12.0);
      this._scratchRayOrigin.set(x, dockRayStartY, z);
      this.downRaycaster.set(this._scratchRayOrigin, this._scratchDownDir);
      this.downRaycaster.far = Math.max(20.0, dockRayStartY - terrainY + 5.0);
      const dockHits = this.downRaycaster.intersectObjects(docksGroup.children, true);
      for (const hit of dockHits) {
        if (hit.face) {
          this._scratchWorldNormal
            .copy(hit.face.normal)
            .applyQuaternion(hit.object.getWorldQuaternion(this._scratchWorldQuat));
          if (this._scratchWorldNormal.y > 0.6) {
            const underDockRescue = !this.insideBuildingId && currentFeetY < hit.point.y - 0.10;
            if (isSpawning || hit.point.y <= currentFeetY + 0.65 || underDockRescue) {
              if (hit.point.y > highestFloorY) {
                highestFloorY = hit.point.y;
              }
            }
          }
        }
      }
    }

    if (isAtPlinth) {
      if (isSpawning || plinthTargetY <= currentFeetY + 0.55) {
        if (plinthTargetY > highestFloorY) {
          highestFloorY = plinthTargetY;
        }
      }
    }

    return { y: Math.max(terrainY, highestFloorY), onStairs: false };
  }

  /**
   * Prevents First-Person from stepping off beaches, bridges, docks, or riverbanks into deep unbridged
   * sea/lake/river water or outside terrain world bounds unless there is a walkable road bridge deck,
   * dock pier, sidewalk, or building overhead. Enforced even during X-Ray ("Tembus Gedung") outdoors.
   */
  public isDeepUnbridgedWater(wx: number, wz: number): boolean {
    if (!this.terrain || this.insideBuildingId) return false;

    const worldHalf = ((this.terrain as any).size ?? 400) * 0.5;
    if (Math.abs(wx) > worldHalf - 2.0 || Math.abs(wz) > worldHalf - 2.0) {
      return true;
    }

    const terrainY = this.terrain.getHeightAt(wx, wz);
    let inLakeBasin = false;
    let lakeSurfaceY = -0.45;
    const lakeBasins: Array<{ x: number; z: number; radius: number; waterLevelY: number }> | undefined =
      (this.terrain as any).lakeBasins;
    if (lakeBasins && lakeBasins.length > 0) {
      for (let i = 0; i < lakeBasins.length; i++) {
        const lake = lakeBasins[i];
        const r = lake.radius + 0.2;
        const dx = wx - lake.x;
        const dz = wz - lake.z;
        if (dx * dx + dz * dz <= r * r && terrainY < lake.waterLevelY - 0.10) {
          inLakeBasin = true;
          lakeSurfaceY = Math.max(lakeSurfaceY, lake.waterLevelY);
        }
      }
    } else if (
      typeof (this.terrain as any).isPointInLakeWater === 'function' &&
      (this.terrain as any).isPointInLakeWater(wx, wz, 0.2)
    ) {
      inLakeBasin = true;
      lakeSurfaceY = Math.max(0.0, terrainY + 0.5);
    }

    const riverMgr = (this.engine as any)?.riverManager ?? (this.terrain as any)?.riverManager;
    const inRiverChannel =
      riverMgr && typeof riverMgr.isPointInRiver === 'function' && riverMgr.isPointInRiver(wx, wz);

    // Dry land outside deep sea, lakes, and rivers is freely walkable
    if (terrainY >= -0.15 && !inLakeBasin && !inRiverChannel) return false;

    // Walkable bridge/dock/building deck must sit cleanly above the actual local water surface
    // (critical on elevated caldera_lake where lakeSurfaceY = +4.8m!)
    const minWalkableSurfaceY = inLakeBasin ? lakeSurfaceY - 0.12 : -0.10;

    const rayStartY = Math.max(terrainY + 12.0, lakeSurfaceY + 12.0, 24.0);
    this._scratchRayOrigin.set(wx, rayStartY, wz);
    this.downRaycaster.set(this._scratchRayOrigin, this._scratchDownDir);
    this.downRaycaster.far = Math.max(36.0, rayStartY - terrainY + 8.0);

    const roadMaster =
      (this.engine as any)?.roadManager?.masterGroup ??
      (this.buildingManager as any)?.roadManager?.masterGroup;
    if (roadMaster && roadMaster.children && roadMaster.children.length > 0) {
      const nearbyRoads = this.filterNearbyRayTargets(
        roadMaster.children,
        this._scratchRayOrigin,
        1.0,
        this._nearbyTargetsScratch,
        this.downRaycaster.ray,
        true
      );
      if (nearbyRoads.length > 0) {
        const roadHits = this.downRaycaster.intersectObjects(nearbyRoads, true);
        for (const hit of roadHits) {
          const objName = hit.object.name || '';
          if (
            (hit.object as THREE.InstancedMesh).isInstancedMesh ||
            objName.startsWith('RoadProps') ||
            objName.startsWith('BridgeParapet') ||
            objName.startsWith('BridgePier') ||
            objName.includes('Skirt')
          ) {
            continue;
          }
          if (hit.point.y >= minWalkableSurfaceY) return false;
        }
      }
    }

    // Allow walking onto timber waterfront docks / piers over coastal or lake water
    const docksGroup = (this.engine as any)?.marineAndSkyEcosystem?.docksGroup;
    if (docksGroup && docksGroup.children && docksGroup.children.length > 0) {
      const dockHits = this.downRaycaster.intersectObjects(docksGroup.children, true);
      for (const hit of dockHits) {
        if (hit.point.y >= minWalkableSurfaceY) return false;
      }
    }

    if (this.buildingManager?.masterGroup && this.buildingManager.masterGroup.children.length > 0) {
      const nearbyBlds = this.filterNearbyRayTargets(
        this.buildingManager.masterGroup.children,
        this._scratchRayOrigin,
        1.0,
        this._nearbyTargetsScratch,
        this.downRaycaster.ray,
        true
      );
      if (nearbyBlds.length > 0) {
        const bldHits = this.downRaycaster.intersectObjects(nearbyBlds, true);
        for (const hit of bldHits) {
          if (hit.point.y >= minWalkableSurfaceY) return false;
        }
      }
    }

    return true;
  }

  public checkIfUnderRoof(pos: THREE.Vector3): boolean {
    if (this.insideBuildingId) return true;
    if (!this.buildingManager || !this.buildingManager.masterGroup || this.buildingManager.masterGroup.children.length === 0) {
      return false;
    }

    this.upRaycaster.set(pos, this._scratchUpDir);
    this.upRaycaster.far = 6.0;
    const nearby = this.filterNearbyRayTargets(
      this.buildingManager.masterGroup.children,
      pos,
      1.0,
      this._nearbyTargetsScratch,
      this.upRaycaster.ray,
      true
    );
    if (nearby.length === 0) return false;
    const hits = this.upRaycaster.intersectObjects(nearby, true);
    return hits.some((h) => !this.isPlacedFurnitureObject(h.object) && h.distance <= 6.0);
  }

  /**
   * T3.1: Eye Light Adaptation
   * Damp toneMappingExposure with lambda ~3.0 (transition ~1.0s).
   * Outdoor baseline 1.05; under roof rises by factor ~1.22 to 1.28.
   */
  public updateEyeLightAdaptation(dt: number): void {
    // Pause auto-exposure while Architectural Photo Mode manual EV slider is active
    if (this.isPhotoModeOpen) return;
    const targetFactor = this.isUnderRoof ? this.indoorExposureFactor : 1.0;
    this.targetExposure = this.baseDiurnalExposure * targetFactor;
    this.currentExposure = THREE.MathUtils.damp(this.currentExposure, this.targetExposure, 3.0, dt);
    if (this.engine?.renderer) {
      this.engine.renderer.toneMappingExposure = this.currentExposure;
    }
  }

  public getExposure(): number {
    return this.currentExposure;
  }

  /**
   * T3.2: Check if headroom above candidate ground height is >= minHeadroom (default 1.7m).
   */
  public checkHeadroomAbove(x: number, groundY: number, z: number, minHeadroom: number = 1.7): boolean {
    // 1. Check indoor ceiling Y if inside building
    const bld = this.buildingManager?.getBuildingAtPosition?.(x, z);
    if (bld) {
      const flH = bld.floorHeight || 3.2;
      const plinth = bld.plinthHeight ?? 0.35;
      const totalFloors = Math.max(1, bld.floorCount || (bld.floors ? bld.floors.length : 1));
      const effFloor =
        this.isOnStairs && this.activeStairFlightIndex !== null && this.activeStairBuildingId === bld.id
          ? Math.min(totalFloors, this.activeStairFlightIndex + 2)
          : Math.max(1, this.currentFloor);
      const ceilingY = bld.position.y + plinth + effFloor * flH;
      if (ceilingY - groundY < minHeadroom) {
        return false;
      }
    }

    // 2. Upward raycast from groundY + 0.05
    if (this.buildingManager && this.buildingManager.masterGroup && this.buildingManager.masterGroup.children.length > 0) {
      this._scratchRayOrigin.set(x, groundY + 0.05, z);
      this.upRaycaster.set(this._scratchRayOrigin, this._scratchUpDir);
      this.upRaycaster.far = minHeadroom;
      const nearby = this.filterNearbyRayTargets(
        this.buildingManager.masterGroup.children,
        this._scratchRayOrigin,
        1.0,
        this._nearbyTargetsScratch,
        this.upRaycaster.ray,
        true
      );
      if (nearby.length > 0) {
        const hits = this.upRaycaster.intersectObjects(nearby, true);
        for (const hit of hits) {
          const ud = hit.object.userData || {};
          if (
            this.isPlacedFurnitureObject(hit.object) ||
            ud.isNoCollision ||
            ud.isWindowGlass ||
            ud.isDoor ||
            ud.isInteractiveDoor ||
            ud.isStairStep ||
            ud.isStairStringer ||
            ud.isStairRailing ||
            ud.xrayRole === 'stair'
          ) {
            continue;
          }
          if (hit.distance < minHeadroom - 0.05) {
            return false;
          }
        }
      }
    }
    return true;
  }

  /**
   * T3.2: Check if surface at candidate coordinate is a placed furniture surface.
   */
  public isSurfaceFurniture(x: number, groundY: number, z: number): boolean {
    if (!this.buildingManager || !this.buildingManager.masterGroup || this.buildingManager.masterGroup.children.length === 0) return false;
    this._scratchRayOrigin.set(x, groundY + 1.0, z);
    this.downRaycaster.set(this._scratchRayOrigin, this._scratchDownDir);
    this.downRaycaster.far = 1.5;
    const nearby = this.filterNearbyRayTargets(
      this.buildingManager.masterGroup.children,
      this._scratchRayOrigin,
      1.0,
      this._nearbyTargetsScratch,
      this.downRaycaster.ray,
      true
    );
    if (nearby.length === 0) return false;
    const hits = this.downRaycaster.intersectObjects(nearby, true);
    for (const hit of hits) {
      if (this.isPlacedFurnitureObject(hit.object)) {
        return true;
      }
    }
    return false;
  }

  /**
   * T3.2: Predictive auto step-up evaluation.
   * Predictive auto step-up when moving forward and surface ahead is 0.05m to 0.42m higher.
   * Constraints: headroom above new height >= 1.7m, not a furniture surface, not a vertical wall (>0.42m blocks forward motion).
   */
  public evaluatePredictiveStepUp(dx: number, dz: number): {
    canStep: boolean;
    aheadGroundY: number;
    deltaY: number;
    blocked: boolean;
    reason?: 'ok' | 'wall' | 'headroom' | 'furniture' | 'flat';
  } {
    const moveLen = Math.hypot(dx, dz);
    if (moveLen < 0.0001) {
      return { canStep: false, aheadGroundY: this.position.y - this.eyeHeight, deltaY: 0, blocked: false, reason: 'flat' };
    }

    const dirX = dx / moveLen;
    const dirZ = dz / moveLen;
    const probeDist = Math.max(0.25, Math.min(0.45, moveLen * 2.0));
    const probeX = this.position.x + dirX * probeDist;
    const probeZ = this.position.z + dirZ * probeDist;

    // Read-only ground sampling: lookahead probes MUST NEVER mutate insideBuildingId, targetFloor, or activeStairFlightIndex!
    const currentSample = this.sampleGroundHeight(this.position.x, this.position.z, false, true);
    const aheadSample = this.sampleGroundHeight(probeX, probeZ, false, true);
    const currentGroundY = currentSample.y;
    const aheadGroundY = aheadSample.y;
    const deltaY = aheadGroundY - currentGroundY;

    if (this.fpGhostWalkXRay) {
      return { canStep: deltaY >= 0.05 && deltaY <= 0.42, aheadGroundY, deltaY, blocked: false, reason: 'ok' };
    }

    // Continuous stair ramp traversal: sloped interior stairs (rise 3.2–4.5m over 2.0–3.2m run) are walkable ramps, never vertical walls!
    if (currentSample.onStairs || aheadSample.onStairs) {
      if (deltaY > 1.25) {
        return { canStep: false, aheadGroundY, deltaY, blocked: true, reason: 'wall' };
      }
      return {
        canStep: deltaY >= 0.05,
        aheadGroundY,
        deltaY,
        blocked: false,
        reason: deltaY >= 0.05 ? 'ok' : 'flat',
      };
    }

    // Vertical wall > 0.42m blocks forward motion
    if (deltaY > 0.42) {
      return { canStep: false, aheadGroundY, deltaY, blocked: true, reason: 'wall' };
    }

    // Step-up range: 0.05m to 0.42m
    if (deltaY >= 0.05 && deltaY <= 0.42) {
      // 1. Headroom above new height must be >= 1.7m
      const hasHeadroom = this.checkHeadroomAbove(probeX, aheadGroundY, probeZ, 1.7);
      if (!hasHeadroom) {
        return { canStep: false, aheadGroundY, deltaY, blocked: true, reason: 'headroom' };
      }

      // 2. Target surface must not be furniture
      if (this.isSurfaceFurniture(probeX, aheadGroundY, probeZ)) {
        return { canStep: false, aheadGroundY, deltaY, blocked: true, reason: 'furniture' };
      }

      return { canStep: true, aheadGroundY, deltaY, blocked: false, reason: 'ok' };
    }

    return { canStep: false, aheadGroundY, deltaY, blocked: false, reason: 'flat' };
  }

  /**
   * T3.5: Surface material footstep detection.
   * Checks ground surface under avatar feet: 'grass', 'asphalt', 'paving', 'wood', 'ceramic', 'dirt'.
   */
  public detectSurfaceMaterial(): FootstepMaterial {
    // 1. If inside building: check active floor / room material or default to 'ceramic' (or 'wood' for terrace)
    if (this.insideBuildingId && this.buildingManager) {
      const bld = this.buildingManager.buildings.get(this.insideBuildingId);
      if (bld) {
        const floorIdx = Math.max(0, this.currentFloor - 1);
        const layout = bld.interiorLayouts?.[floorIdx];
        if (layout?.rooms) {
          const dx = this.position.x - bld.position.x;
          const dz = this.position.z - bld.position.z;
          const rot = bld.rotationY || 0;
          const lx = Math.cos(rot) * dx - Math.sin(rot) * dz;
          const lz = Math.sin(rot) * dx + Math.cos(rot) * dz;
          const room = layout.rooms.find((r) => PolygonMath.isPointInPolygon({ x: lx, y: lz }, r.boundary));
          if (room) {
            if ((room as any).floorMaterial === 'wood' || room.name.toLowerCase().includes('teras') || (room.type as string) === 'terrace') {
              return 'wood';
            }
          }
        }
        return 'ceramic';
      }
    }

    // 2. Downward raycast to detect hit object, userData, or material name
    this._scratchRayOrigin.set(this.position.x, this.position.y, this.position.z);
    this.downRaycaster.set(this._scratchRayOrigin, this._scratchDownDir);
    this.downRaycaster.far = 2.5;

    // Check buildingManager meshes (plinths, decks, entrance walkways)
    if (this.buildingManager?.masterGroup && this.buildingManager.masterGroup.children.length > 0) {
      const nearbyBlds = this.filterNearbyRayTargets(
        this.buildingManager.masterGroup.children,
        this._scratchRayOrigin,
        1.0,
        this._nearbyTargetsScratch,
        this.downRaycaster.ray
      );
      if (nearbyBlds.length > 0) {
        const hits = this.downRaycaster.intersectObjects(nearbyBlds, true);
        for (const hit of hits) {
          if (this.isPlacedFurnitureObject(hit.object)) continue;
          const mat = this.classifySurfaceFromObject(hit.object);
          if (mat) return mat;
        }
      }
    }

    // Check roads
    if (this.engine?.roadManager?.masterGroup && this.engine.roadManager.masterGroup.children.length > 0) {
      const nearbyRoads = this.filterNearbyRayTargets(
        this.engine.roadManager.masterGroup.children,
        this._scratchRayOrigin,
        1.0,
        this._nearbyTargetsScratch,
        this.downRaycaster.ray
      );
      if (nearbyRoads.length > 0) {
        const roadHits = this.downRaycaster.intersectObjects(nearbyRoads, true);
        for (const hit of roadHits) {
          const name = (hit.object.name || '').toLowerCase();
          if (name.includes('sidewalk') || name.includes('trotoar') || name.includes('curb') || name.includes('paving')) {
            return 'paving';
          }
          return 'asphalt';
        }
      }
    }

    // Check terrain
    if (this.terrain) {
      const h = this.terrain.getHeightAt(this.position.x, this.position.z);
      if (h < -0.2) return 'dirt';
      return 'grass';
    }

    return 'paving';
  }

  public classifySurfaceFromObject(obj: THREE.Object3D): FootstepMaterial | null {
    const tag = (obj.userData?.surfaceType || obj.userData?.materialType || obj.name || '').toLowerCase();
    const mat = (obj as THREE.Mesh).material;
    const matName = (Array.isArray(mat) ? mat.map(m => m.name).join(' ') : (mat?.name || '')).toLowerCase();
    const str = `${tag} ${matName}`;

    if (str.includes('wood') || str.includes('kayu') || str.includes('parket') || str.includes('deck')) return 'wood';
    if (str.includes('ceramic') || str.includes('keramik') || str.includes('marble') || str.includes('marmer') || str.includes('tile') || str.includes('granit')) return 'ceramic';
    if (str.includes('paving') || str.includes('concrete') || str.includes('beton') || str.includes('trotoar') || str.includes('sidewalk') || str.includes('plinth')) return 'paving';
    if (str.includes('asphalt') || str.includes('aspal') || str.includes('road') || str.includes('street')) return 'asphalt';
    if (str.includes('grass') || str.includes('rumput') || str.includes('lawn') || str.includes('taman')) return 'grass';
    if (str.includes('dirt') || str.includes('tanah') || str.includes('soil') || str.includes('gravel') || str.includes('pasir')) return 'dirt';
    return null;
  }

  /**
   * Evaluates rotated AABB validity for a candidate furniture placement against
   * inner building walls and existing placed furniture on the same floor.
   */
  public checkFurniturePlacementValidity(
    bld: BuildingInstance,
    localX: number,
    localZ: number,
    furnitureId: string,
    localRotationY: number,
    floorIndex: number,
    ignoreFurnitureId?: string
  ): { valid: boolean; reason: 'ok' | 'wall' | 'overlap' } {
    const furItem = FIRST_PERSON_FURNITURE_CATALOG.find((f) => f.id === furnitureId);
    const { effectiveHalfW, effectiveHalfD } = computeRotatedFurnitureHalfExtents(
      furItem?.width ?? 0.8,
      furItem?.depth ?? 0.8,
      localRotationY
    );

    // 1. Inner wall clearance check using rotated effective half-width and half-depth
    const innerHalfW = (bld.width || 10) * 0.5 - 0.16;
    const innerHalfL = (bld.length || 10) * 0.5 - 0.16;
    if (
      Math.abs(localX) + effectiveHalfW > innerHalfW + 0.015 ||
      Math.abs(localZ) + effectiveHalfD > innerHalfL + 0.015
    ) {
      return { valid: false, reason: 'wall' };
    }

    // 2. Rotated AABB overlap check against existing furniture on this floor
    const existing: PlacedFurnitureData[] = bld.userData?.placedFurniture || [];
    const candMinX = localX - effectiveHalfW;
    const candMaxX = localX + effectiveHalfW;
    const candMinZ = localZ - effectiveHalfD;
    const candMaxZ = localZ + effectiveHalfD;
    const eps = 0.02;

    const hasOverlap = existing.some((f) => {
      if (ignoreFurnitureId && f.id === ignoreFurnitureId) return false;
      if ((f.floorIndex || 1) !== floorIndex) return false;

      const otherItem = FIRST_PERSON_FURNITURE_CATALOG.find((it) => it.id === f.type);
      const { effectiveHalfW: otherHW, effectiveHalfD: otherHD } = computeRotatedFurnitureHalfExtents(
        otherItem?.width ?? 0.8,
        otherItem?.depth ?? 0.8,
        f.rotationY || 0
      );

      const otherMinX = f.position[0] - otherHW;
      const otherMaxX = f.position[0] + otherHW;
      const otherMinZ = f.position[2] - otherHD;
      const otherMaxZ = f.position[2] + otherHD;

      return (
        candMinX < otherMaxX - eps &&
        candMaxX > otherMinX + eps &&
        candMinZ < otherMaxZ - eps &&
        candMaxZ > otherMinZ + eps
      );
    });

    if (hasOverlap) {
      return { valid: false, reason: 'overlap' };
    }

    return { valid: true, reason: 'ok' };
  }

  private updateCenterRaycast(): void {
    if (!this.isActive) return;

    this.centerRaycaster.setFromCamera(new THREE.Vector2(0, 0), this.camera);
    const isInside = Boolean(this.insideBuildingId);
    this.centerRaycaster.near = isInside ? 0.3 : 1.5;
    this.centerRaycaster.far = isInside ? 8.0 : 40.0;

    this.reticleActionLabel = null;
    this.hoveredFurniture = null;
    this.hoveredDoor = null;
    this.hoveredLightTarget = null;
    this.hoveredSurface = null;
    this.isPlacementValid = false;

    // 0. Interactive Doors (within 3.0m) in Hands-Free or Exploration
    const doorTarget = InteriorInteractiveSystem.getInstance().findTargetDoor(
      this.centerRaycaster.ray.origin,
      this.centerRaycaster.ray.direction,
      3.0
    );
    if (doorTarget) {
      const actionText = doorTarget.door.targetRatio >= 0.5 ? 'Tutup Pintu' : 'Buka Pintu';
      this.hoveredDoor = {
        id: doorTarget.door.id,
        label: actionText,
        isOpen: doorTarget.door.isOpen
      };
      this.reticleActionLabel = `[Klik Kiri / E] ${actionText}`;
      if (this.fpHandsFreeMode) {
        return;
      }
    }

    // 1. Check hovered placed furniture / interactive fixtures if inside building
    const isPlacingTabletop =
      !this.fpHandsFreeMode &&
      this.activeDockTab === 'furniture' &&
      Boolean(
        FIRST_PERSON_FURNITURE_CATALOG.find((f) => f.id === this.selectedFurnitureId)?.allowedSlots?.includes('tabletop') &&
        !FIRST_PERSON_FURNITURE_CATALOG.find((f) => f.id === this.selectedFurnitureId)?.allowedSlots?.includes('floor')
      );

    if (isInside && this.insideBuildingId && this.buildingManager && !this.grabbedFurniture && !isPlacingTabletop) {
      const bldGroup = this.buildingManager.getBuildingGroup(this.insideBuildingId);
      if (bldGroup) {
        this._nearbyRayScratch.length = 0;
        for (let i = 0; i < bldGroup.children.length; i++) {
          const child = bldGroup.children[i];
          if (doesRayIntersectCachedSphere(this.centerRaycaster.ray, child)) {
            this._nearbyRayScratch.push(child);
          }
        }
        const hits = this._nearbyRayScratch.length > 0
          ? this.centerRaycaster.intersectObjects(this._nearbyRayScratch, true)
              .filter((h) => isObjectHierarchyVisible(h.object))
          : [];
        for (const hit of hits) {
          let cur: THREE.Object3D | null = hit.object;
          while (cur && cur !== bldGroup) {
            if (cur.userData?.furnitureId) {
              const furType = cur.userData.type || '';
              const furItem = FIRST_PERSON_FURNITURE_CATALOG.find((f) => f.id === furType);
              this.hoveredFurniture = {
                id: cur.userData.furnitureId,
                type: furType,
                name: furItem?.name || 'Perabot',
                buildingId: this.insideBuildingId
              };
              if (this.fpHandsFreeMode) {
                if ((furItem?.isSeat || this.nearbySeat) && hit.distance <= 2.8) {
                  this.reticleActionLabel = `[Klik Kiri / F] Duduk di ${this.hoveredFurniture.name}`;
                } else if (furType === 'table_lamp' || furType === 'floor_lamp' || furType === 'wall_sconce') {
                  this.hoveredLightTarget = {
                    buildingId: this.insideBuildingId,
                    label: this.hoveredFurniture.name
                  };
                  this.reticleActionLabel = `[Klik Kiri / L] Lampu 2700K (${this.hoveredFurniture.name})`;
                } else {
                  this.reticleActionLabel = null;
                }
              } else {
                this.reticleActionLabel = `[G] Geser  [V] Salin  [X] Hapus ${this.hoveredFurniture.name}${furItem?.isSeat ? '  [F] Duduk' : ''}`;
              }
              this.isPlacementValid = false;
              return;
            }
            cur = cur.parent;
          }
        }
      }
    }

    if (this.fpHandsFreeMode) {
      if (this.isSeated) {
        // Bottom HUD renders the dedicated clickable [E / Spasi / F] Berdiri Kembali pill;
        // only surface reticle label when a BRT bus is ready to board so prompts never duplicate!
        this.reticleActionLabel = this.nearbyBrtBusLabel
          ? `[F] Naik Bus ${this.nearbyBrtBusLabel}`
          : null;
      } else if (this.nearbyBrtBusLabel) {
        this.reticleActionLabel = `[F] Naik Bus ${this.nearbyBrtBusLabel}`;
      } else if (this.nearbyVehicle) {
        const srcTag = this.nearbyVehicle.source === 'parked' ? ' (Parkir)' : '';
        this.reticleActionLabel = `[Klik Kiri / F] Kendarai ${this.nearbyVehicle.label}${srcTag}`;
      } else if (this.nearbySeat) {
        this.reticleActionLabel = `[E / F / Klik] Duduk di ${this.nearbySeat.label}`;
      } else if (isInside && this.insideBuildingId) {
        // Aiming up near ceiling fixture triggers warm 2700K room lighting switch prompt
        if (this.centerRaycaster.ray.direction.y > 0.35) {
          this.hoveredLightTarget = { buildingId: this.insideBuildingId, label: 'Lampu Ruangan 2700K' };
          this.reticleActionLabel = `[Klik Kiri / L] ${this.isCeilingLightOn ? 'Matikan' : 'Nyalakan'} Lampu 2700K`;
        }
      }
      return;
    }

    if (this.nearbyVehicle && this.activeTool === 'pointer') {
      const srcTag = this.nearbyVehicle.source === 'parked' ? ' (Parkir)' : '';
      this.reticleActionLabel = `[F] Kendarai ${this.nearbyVehicle.label}${srcTag}`;
    }

    // 2. Active Tool: Laser Measure
    if (this.activeTool === 'laser_measure') {
      const targets: THREE.Object3D[] = [];
      if (this.buildingManager) {
        const nearbyBlds = this.filterNearbyRayTargets(
          this.buildingManager.masterGroup.children,
          this.camera.position,
          this.centerRaycaster.far + 1.0,
          this._nearbyLaserScratch,
          this.centerRaycaster.ray
        );
        for (let i = 0; i < nearbyBlds.length; i++) {
          targets.push(nearbyBlds[i]);
        }
      }
      if (this.terrain?.chunkGroup && this.terrain.chunkGroup.visible && this.terrain.chunkMeshes?.length > 0) {
        targets.push(this.terrain.chunkGroup);
      } else if (this.terrain?.mesh && this.terrain.mesh.visible) {
        targets.push(this.terrain.mesh);
      }
      const hits = targets.length > 0
        ? this.centerRaycaster.intersectObjects(targets, true)
            .filter((h) => isObjectHierarchyVisible(h.object))
        : [];
      if (hits.length > 0) {
        const hit = hits[0];
        this.currentPlacementTarget.copy(hit.point);
        this.isPlacementValid = true;
        const ptNum = this.laserPoints.length === 0 ? '1' : '2';
        this.reticleActionLabel = `[Klik Kiri] Titik ${ptNum} Laser (${hit.distance.toFixed(2)} m)`;
      }
      return;
    }

    // 3. Active Tool: Material Painter (pierces glass/doors/triggers cleanly to hit paintableWall or floor directly!)
    if (this.activeTool === 'material_painter') {
      if (this.buildingManager) {
        this.centerRaycaster.near = 0.15;
        this.centerRaycaster.far = 16.0;
        const nearbyBlds = this.filterNearbyRayTargets(
          this.buildingManager.masterGroup.children,
          this.camera.position,
          this.centerRaycaster.far + 2.0,
          this._nearbyTargetsScratch,
          this.centerRaycaster.ray
        );
        const rawHits = nearbyBlds.length > 0
          ? this.centerRaycaster.intersectObjects(nearbyBlds, true)
              .filter((h) => {
                if (!isObjectHierarchyVisible(h.object)) return false;
                const ud = h.object.userData || {};
                // Pierce glass, interactive doors, triggers, detail props, and placed furniture
                if (
                  ud.isWindowGlass ||
                  ud.isSeeThroughWindow ||
                  ud.isInteractiveDoor ||
                  ud.isDoor ||
                  ud.isDetailProp ||
                  ud.isNoCollision ||
                  h.object.name === 'WindowGlass' ||
                  this.isPlacedFurnitureObject(h.object)
                ) {
                  return false;
                }
                return true;
              })
          : [];
        if (rawHits.length > 0) {
          // Prefer a tagged paintableWall hit if available
          const hit =
            rawHits.find((h) => Boolean(h.object.userData?.paintableWall || h.object.userData?.xrayRole === 'wall' || h.object.userData?.surfaceType === 'floor')) ||
            rawHits[0];
          const isFloor =
            hit.object.userData?.surfaceType === 'floor' ||
            hit.object.userData?.xrayRole === 'floor' ||
            (hit.face ? Math.abs(hit.face.normal.y) > 0.65 && !hit.object.userData?.paintableWall : false);
          const surfaceType: 'wall' | 'floor' = isFloor ? 'floor' : 'wall';
          let bldId = this.insideBuildingId || hit.object.userData?.buildingId || '';
          if (!bldId) {
            let cur: THREE.Object3D | null = hit.object;
            while (cur) {
              if (cur.userData?.buildingId) {
                bldId = cur.userData.buildingId;
                break;
              }
              cur = cur.parent;
            }
          }
          const wallSurfaceId: string | undefined = hit.object.userData?.wallSurfaceId;
          this.hoveredSurface = { type: surfaceType, buildingId: bldId, point: hit.point, wallSurfaceId };
          this.isPlacementValid = Boolean(bldId);
          const matItem = FIRST_PERSON_MATERIAL_PALETTE.find((m) => m.id === this.selectedMaterialId);
          this.reticleActionLabel = `[Klik Kiri] Cat ${surfaceType === 'wall' ? 'Dinding' : 'Lantai'} (${matItem?.name || ''})`;
        }
      }
      return;
    }

    // 4. Tab 1: Furnitur Interior
    if (this.activeDockTab === 'furniture') {
      if (!isInside || !this.insideBuildingId) {
        this.reticleActionLabel = 'Masuk ke dalam gedung untuk menaruh perabot';
        this.isPlacementValid = false;
        return;
      }
      const bld = this.buildingManager?.buildings.get(this.insideBuildingId);
      const bldGroup = this.buildingManager?.getBuildingGroup(this.insideBuildingId);
      if (!bld || !bldGroup) return;

      bldGroup.parent?.updateMatrixWorld(true);
      bldGroup.updateMatrixWorld(true);

      const curFurItem = FIRST_PERSON_FURNITURE_CATALOG.find((f) => f.id === this.selectedFurnitureId);
      const allowedSlots = curFurItem?.allowedSlots || ['floor'];
      const isTabletopOnly = allowedSlots.includes('tabletop') && !allowedSlots.includes('floor');
      const isWallOnly = allowedSlots.includes('wall') && !allowedSlots.includes('floor');
      const plinthH = bld.plinthHeight ?? 0.35;
      const rot = bld.rotationY || 0;

      this._nearbyRayScratch.length = 0;
      for (let i = 0; i < bldGroup.children.length; i++) {
        const child = bldGroup.children[i];
        if (doesRayIntersectCachedSphere(this.centerRaycaster.ray, child)) {
          this._nearbyRayScratch.push(child);
        }
      }
      const hits = this._nearbyRayScratch.length > 0
        ? this.centerRaycaster.intersectObjects(this._nearbyRayScratch, true)
            .filter((h) => isObjectHierarchyVisible(h.object))
        : [];

      if (hits.length === 0) {
        this.isPlacementValid = false;
        return;
      }

      if (isTabletopOnly) {
        // Tabletop placement: Must target the top surface of a piece with hasTopSurface === true
        const furHit = hits.find((h) => this.isPlacedFurnitureObject(h.object));
        let validTabletop = false;
        if (furHit && furHit.face && furHit.face.normal.y > 0.6) {
          const parentInfo = this.getPlacedFurnitureFromObject(furHit.object);
          const parentFur = bld.userData?.placedFurniture?.find((f: PlacedFurnitureData) => f.id === parentInfo?.id);
          const parentSpec = FIRST_PERSON_FURNITURE_CATALOG.find((f) => f.id === parentFur?.type);

          if (parentFur && parentSpec?.hasTopSurface) {
            // Local coordinates relative to building group using Three.js matrix
            const hitLocal = this.worldToBuildingLocal(bld, bldGroup, furHit.point);
            const localHitX = hitLocal.x;
            const localHitZ = hitLocal.z;

            // Coordinates relative to parent table center (exact Three.js Y-rotation inverse)
            const parentRot = parentFur.rotationY || 0;
            const cosP = Math.cos(parentRot);
            const sinP = Math.sin(parentRot);
            const relX = localHitX - parentFur.position[0];
            const relZ = localHitZ - parentFur.position[2];

            const tableLocalX = relX * cosP - relZ * sinP;
            const tableLocalZ = relX * sinP + relZ * cosP;

            // Snap to 0.05m local grid
            const snappedX = Math.round(tableLocalX / 0.05) * 0.05;
            const snappedZ = Math.round(tableLocalZ / 0.05) * 0.05;

            // Clamp within surface bounds without overflowing edges
            const bounds = parentSpec.topSurfaceBounds || {
              width: (parentSpec.width || 1.0) * 0.9,
              depth: (parentSpec.depth || 0.6) * 0.9
            };
            const itemHalfW = (curFurItem?.width || 0.3) * 0.5;
            const itemHalfD = (curFurItem?.depth || 0.3) * 0.5;
            const maxHalfX = Math.max(0, (bounds.width * 0.5) - itemHalfW);
            const maxHalfZ = Math.max(0, (bounds.depth * 0.5) - itemHalfD);
            const clampedX = Math.max(-maxHalfX, Math.min(maxHalfX, snappedX));
            const clampedZ = Math.max(-maxHalfZ, Math.min(maxHalfZ, snappedZ));

            // Convert back to building local coordinates (exact Three.js forward Y-rotation)
            const newRelX = clampedX * cosP + clampedZ * sinP;
            const newRelZ = -clampedX * sinP + clampedZ * cosP;
            const finalLocalX = parentFur.position[0] + newRelX;
            const finalLocalZ = parentFur.position[2] + newRelZ;
            const topElevation = parentSpec.topSurfaceHeight ?? parentSpec.height;
            const parentGroupLocalY = parentFur.isGroupLocalY
              ? parentFur.position[1]
              : plinthH + parentFur.position[1];
            const finalGroupLocalY = parentGroupLocalY + topElevation;

            const worldTarget = this.buildingLocalToWorld(
              bld,
              bldGroup,
              new THREE.Vector3(finalLocalX, finalGroupLocalY, finalLocalZ)
            );

            this.currentPlacementTarget.copy(worldTarget);
            this.pendingFurnitureSlot = 'tabletop';
            this.pendingParentId = parentFur.id;
            this.isPlacementValid = true;
            this.reticleActionLabel = `[Klik Kiri] Taruh ${curFurItem?.name || 'Perabot'} di atas meja  [R] Putar`;
            validTabletop = true;
          }
        }

        if (!validTabletop) {
          this.isPlacementValid = false;
          this.pendingFurnitureSlot = 'tabletop';
          this.pendingParentId = undefined;
          this.currentPlacementTarget.copy(hits[0].point);
          this.reticleActionLabel = 'Membutuhkan permukaan meja (tabletop)';
        }
      } else if (isWallOnly) {
        // Wall placement: Must target vertical wall surfaces at 0.8m - 2.2m height
        const wallHit = hits.find((h) => {
          if (this.isPlacedFurnitureObject(h.object)) return false;
          return h.face && Math.abs(h.face.normal.y) < 0.2;
        });

        let validWall = false;
        if (wallHit && wallHit.face) {
          const floorBaseY = (this.currentFloor - 1) * (bld.floorHeight || 3.2);
          const heightFromFloor = (wallHit.point.y - bld.position.y - plinthH) - floorBaseY;

          if (heightFromFloor >= 0.8 && heightFromFloor <= 2.2) {
            const worldNormal = wallHit.face.normal.clone()
              .applyQuaternion(wallHit.object.getWorldQuaternion(new THREE.Quaternion()))
              .normalize();

            // Offset 0.02m along normal flush with wall
            const targetPos = wallHit.point.clone().add(worldNormal.clone().multiplyScalar(0.02));
            this.currentPlacementTarget.copy(targetPos);
            this.placementRotation = Math.atan2(worldNormal.x, worldNormal.z);
            this.pendingFurnitureSlot = 'wall';
            this.pendingParentId = undefined;
            this.isPlacementValid = true;
            this.reticleActionLabel = `[Klik Kiri] Pasang ${curFurItem?.name || 'Hiasan'} pada dinding`;
            validWall = true;
          }
        }

        if (!validWall) {
          this.isPlacementValid = false;
          this.pendingFurnitureSlot = 'wall';
          this.pendingParentId = undefined;
          this.currentPlacementTarget.copy(hits[0].point);
          this.reticleActionLabel = 'Membutuhkan dinding vertikal (wall) (0,8 m - 2,2 m)';
        }
      } else {
        // Floor placement: Must target horizontal floor
        const firstHit = hits[0];
        const isAimingAtWall = firstHit && firstHit.face && Math.abs(firstHit.face.normal.y) < 0.2;
        const isAimingAtFurniture = firstHit && this.isPlacedFurnitureObject(firstHit.object);

        if (isAimingAtWall || isAimingAtFurniture) {
          this.isPlacementValid = false;
          this.pendingFurnitureSlot = 'floor';
          this.pendingParentId = undefined;
          this.currentPlacementTarget.copy(firstHit.point);
          this.reticleActionLabel = 'Membutuhkan lantai (floor)';
          return;
        }

        const floorHit = hits.find(
          (h) => h.face && h.face.normal.y > 0.7 && !this.isPlacedFurnitureObject(h.object)
        );

        if (floorHit) {
          this.pendingFurnitureSlot = 'floor';
          this.pendingParentId = undefined;

          const hitLocal = this.worldToBuildingLocal(bld, bldGroup, floorHit.point);
          let localX = hitLocal.x;
          const localY = hitLocal.y;
          let localZ = hitLocal.z;

          const innerHalfW = (bld.width || 10) * 0.5 - 0.18;
          const innerHalfL = (bld.length || 10) * 0.5 - 0.18;

          let snapped = false;
          let autoSnapLocalRot = 0;

          if (Math.abs(localX - innerHalfW) < 0.6) {
            autoSnapLocalRot = -Math.PI * 0.5;
            snapped = true;
          } else if (Math.abs(localX - (-innerHalfW)) < 0.6) {
            autoSnapLocalRot = Math.PI * 0.5;
            snapped = true;
          } else if (Math.abs(localZ - innerHalfL) < 0.6) {
            autoSnapLocalRot = Math.PI;
            snapped = true;
          } else if (Math.abs(localZ - (-innerHalfL)) < 0.6) {
            autoSnapLocalRot = 0;
            snapped = true;
          }

          if (snapped && !this.hasManualPlacementRotation) {
            this.placementRotation = ((rot + autoSnapLocalRot) % (Math.PI * 2) + Math.PI * 2) % (Math.PI * 2);
          }

          const localRotY = this.placementRotation - rot;
          const { effectiveHalfW, effectiveHalfD } = computeRotatedFurnitureHalfExtents(
            curFurItem?.width ?? 0.8,
            curFurItem?.depth ?? 0.8,
            localRotY
          );

          // Snap flush against inner wall using rotated effective half-extents so 90° items never pierce walls
          if (Math.abs(localX - innerHalfW) < 0.6 && innerHalfW > effectiveHalfW) {
            localX = innerHalfW - effectiveHalfW;
          } else if (Math.abs(localX - (-innerHalfW)) < 0.6 && innerHalfW > effectiveHalfW) {
            localX = -innerHalfW + effectiveHalfW;
          }

          if (Math.abs(localZ - innerHalfL) < 0.6 && innerHalfL > effectiveHalfD) {
            localZ = innerHalfL - effectiveHalfD;
          } else if (Math.abs(localZ - (-innerHalfL)) < 0.6 && innerHalfL > effectiveHalfD) {
            localZ = -innerHalfL + effectiveHalfD;
          }

          // T4.4: Chair magnet to nearest table (< 1.3m), bypass if holding Alt
          const isAltHeld = this.keysDown.has('AltLeft') || this.keysDown.has('AltRight');
          let chairMagnetActive = false;

          if (curFurItem?.isChair && !isAltHeld && bld.userData?.placedFurniture) {
            let nearestTable: { data: PlacedFurnitureData; spec: FurnitureCatalogItem; dist: number } | null = null;
            for (const other of bld.userData.placedFurniture as PlacedFurnitureData[]) {
              if (this.grabbedFurniture && other.id === this.grabbedFurniture.data.id) continue;
              const spec = FIRST_PERSON_FURNITURE_CATALOG.find((f) => f.id === other.type);
              if (spec?.hasTopSurface) {
                const dist = Math.hypot(other.position[0] - localX, other.position[2] - localZ);
                if (dist < 1.3 && (!nearestTable || dist < nearestTable.dist)) {
                  nearestTable = { data: other, spec, dist };
                }
              }
            }

            if (nearestTable) {
              const tableX = nearestTable.data.position[0];
              const tableZ = nearestTable.data.position[2];
              const tableRot = nearestTable.data.rotationY || 0;
              const cosT = Math.cos(tableRot);
              const sinT = Math.sin(tableRot);

              const halfW = (nearestTable.spec.width || 1.2) * 0.5;
              const halfD = (nearestTable.spec.depth || 0.8) * 0.5;

              // Relative to table center in table's local coordinates (exact Three.js Y-rotation inverse)
              const relX = localX - tableX;
              const relZ = localZ - tableZ;
              const tableLocalX = relX * cosT - relZ * sinT;
              const tableLocalZ = relX * sinT + relZ * cosT;

              let snappedTableLocalX = tableLocalX;
              let snappedTableLocalZ = tableLocalZ;

              if (Math.abs(tableLocalZ) >= Math.abs(tableLocalX)) {
                const sign = Math.sign(tableLocalZ) || 1;
                snappedTableLocalZ = sign * (halfD + 0.45);
                snappedTableLocalX = Math.max(-halfW * 0.7, Math.min(halfW * 0.7, tableLocalX));
              } else {
                const sign = Math.sign(tableLocalX) || 1;
                snappedTableLocalX = sign * (halfW + 0.45);
                snappedTableLocalZ = Math.max(-halfD * 0.7, Math.min(halfD * 0.7, tableLocalZ));
              }

              // Transform back to building local coordinates (exact Three.js forward Y-rotation)
              localX = tableX + (snappedTableLocalX * cosT + snappedTableLocalZ * sinT);
              localZ = tableZ + (-snappedTableLocalX * sinT + snappedTableLocalZ * cosT);

              // Auto-rotate chair to face the table center
              const finalFacing = Math.atan2(tableX - localX, tableZ - localZ);
              this.placementRotation = ((rot + finalFacing) % (Math.PI * 2) + Math.PI * 2) % (Math.PI * 2);
              chairMagnetActive = true;
            }
          }

          const snappedWorld = this.buildingLocalToWorld(
            bld,
            bldGroup,
            new THREE.Vector3(localX, localY, localZ)
          );
          this.currentPlacementTarget.copy(snappedWorld);

          const validity = this.checkFurniturePlacementValidity(
            bld,
            localX,
            localZ,
            this.selectedFurnitureId,
            chairMagnetActive ? (this.placementRotation - rot) : localRotY,
            this.currentFloor,
            this.grabbedFurniture?.data.id
          );

          if (!validity.valid) {
            this.isPlacementValid = false;
            this.reticleActionLabel =
              validity.reason === 'wall'
                ? 'Terlalu dekat dengan dinding ruangan'
                : 'Area terhalang oleh perabot lain';
          } else {
            this.isPlacementValid = true;
            const name = curFurItem?.name || 'Perabot';
            const magnetHint = chairMagnetActive ? ' (Magnet Meja - Tahan Alt untuk Bebas)' : '';
            if (this.grabbedFurniture) {
              this.reticleActionLabel = `[Klik Kiri] Pindahkan ${name}${magnetHint}  [R] Putar  [Esc] Batal`;
            } else {
              this.reticleActionLabel = `[Klik Kiri] Taruh ${name}${magnetHint}  [R / Scroll] Putar`;
            }
          }
        } else {
          this.isPlacementValid = false;
          this.currentPlacementTarget.copy(firstHit.point);
          this.reticleActionLabel = 'Membutuhkan lantai (floor)';
        }
      }
    } else if (this.activeDockTab === 'exterior') {
      // Tab 2: Exterior Placement - Crosshair Raycast to Terrain
      let hitTerrain = false;
      if (this.terrain?.mesh) {
        const hits = this.centerRaycaster.intersectObject(this.terrain.mesh, false);
        if (hits.length > 0 && hits[0].distance >= 1.5 && hits[0].distance <= 60.0) {
          this.currentPlacementTarget.copy(hits[0].point);
          hitTerrain = true;
        }
      }

      if (!hitTerrain) {
        const camDir = new THREE.Vector3();
        this.camera.getWorldDirection(camDir);
        const dist = Math.min(Math.max(4.0, this.exteriorDistance), 35.0);
        const targetX = this.position.x + camDir.x * dist;
        const targetZ = this.position.z + camDir.z * dist;
        const targetY = this.terrain ? this.terrain.getHeightAt(targetX, targetZ) : 0;
        this.currentPlacementTarget.set(targetX, targetY, targetZ);
      }

      const targetX = this.currentPlacementTarget.x;
      const targetZ = this.currentPlacementTarget.z;

      // Validate not on road asphalt
      const isOnRoad = this.engine?.roadManager?.isPointOnRoadAsphalt?.(targetX, targetZ, 1.2) ?? false;
      const extItem = FIRST_PERSON_EXTERIOR_CATALOG.find((e) => e.id === this.selectedExteriorId);

      if (isOnRoad) {
        this.isPlacementValid = false;
        this.reticleActionLabel = `Lokasi terhalang jalan raya (${extItem?.name || ''})`;
      } else {
        this.isPlacementValid = true;
        this.reticleActionLabel = `[Klik Kiri] Bangun ${extItem?.name || ''}  [R / Scroll] Putar`;
      }
    }
  }

  public updateGhostPreview(): void {
    if (!this.isActive || !this.engine?.scene || this.isDrawerOpen || this.isPhotoModeOpen || this.fpHandsFreeMode) {
      this.clearGhostPreview();
      return;
    }

    if (
      this.activeTool !== 'pointer' ||
      (this.hoveredFurniture && !this.grabbedFurniture)
    ) {
      this.clearGhostPreview();
      return;
    }

    if (this.activeDockTab === 'furniture' && this.insideBuildingId) {
      if (this.currentGhostType !== this.selectedFurnitureId || this.currentGhostValid !== this.isPlacementValid) {
        this.clearGhostPreview();
        this.ghostGroup = FirstPersonFurnitureBuilder.buildGhostPreview(this.selectedFurnitureId, this.isPlacementValid);
        this.engine.scene.add(this.ghostGroup);
        this.currentGhostType = this.selectedFurnitureId;
        this.currentGhostValid = this.isPlacementValid;
      }
      if (this.ghostGroup) {
        this.ghostGroup.visible = true;
        this.ghostGroup.position.copy(this.currentPlacementTarget);
        this.ghostGroup.rotation.y = this.placementRotation;
      }
    } else if (this.activeDockTab === 'exterior' && !this.insideBuildingId) {
      if (this.currentGhostType !== this.selectedExteriorId || this.currentGhostValid !== this.isPlacementValid) {
        this.clearGhostPreview();
        const extItem = FIRST_PERSON_EXTERIOR_CATALOG.find((e) => e.id === this.selectedExteriorId);
        const group = new THREE.Group();
        const color = this.isPlacementValid ? 0x007aff : 0xff3b30;

        if (extItem?.category === 'building') {
          const ghostMat = new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.45, wireframe: true });
          ghostMat.userData.isSharedMaterial = false;
          const box = new THREE.Mesh(
            new THREE.BoxGeometry(10, 6, 12),
            ghostMat
          );
          box.userData.isGhostExclusiveGeometry = true;
          box.userData.isGhost = true;
          box.position.y = 3;
          group.add(box);
        } else {
          const sphereMat = new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.45 });
          sphereMat.userData.isSharedMaterial = false;
          const sphere = new THREE.Mesh(
            new THREE.DodecahedronGeometry(1.8),
            sphereMat
          );
          sphere.userData.isGhostExclusiveGeometry = true;
          sphere.userData.isGhost = true;
          sphere.position.y = 3.2;
          group.add(sphere);
          const trunkMat = new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.45 });
          trunkMat.userData.isSharedMaterial = false;
          const trunk = new THREE.Mesh(
            new THREE.CylinderGeometry(0.25, 0.3, 2.2),
            trunkMat
          );
          trunk.userData.isGhostExclusiveGeometry = true;
          trunk.userData.isGhost = true;
          trunk.position.y = 1.1;
          group.add(trunk);
        }
        group.userData.isGhost = true;
        this.ghostGroup = group;
        this.engine.scene.add(this.ghostGroup);
        this.currentGhostType = this.selectedExteriorId;
        this.currentGhostValid = this.isPlacementValid;
      }
      if (this.ghostGroup) {
        this.ghostGroup.visible = true;
        this.ghostGroup.position.copy(this.currentPlacementTarget);
        this.ghostGroup.rotation.y = this.placementRotation;
      }
    } else {
      this.clearGhostPreview();
    }
  }

  public clearGhostPreview(): void {
    if (this.ghostGroup) {
      this.ghostGroup.traverse((child) => {
        if ((child as THREE.Mesh).isMesh) {
          const m = child as THREE.Mesh;
          if (m.userData?.isGhostExclusiveGeometry && m.geometry) {
            m.geometry.dispose();
          }
          if (Array.isArray(m.material)) {
            for (const mat of m.material) {
              if (mat && !mat.userData?.isSharedMaterial) {
                mat.dispose();
              }
            }
          } else if (m.material && !m.material.userData?.isSharedMaterial) {
            m.material.dispose();
          }
        }
      });
      if (this.engine?.scene) {
        this.engine.scene.remove(this.ghostGroup);
      } else if (this.ghostGroup.parent) {
        this.ghostGroup.parent.remove(this.ghostGroup);
      }
      this.ghostGroup = null;
      this.currentGhostType = '';
      this.currentGhostValid = null;
    }
  }

  public executePlacement(): void {
    if (!this.engine || this.fpHandsFreeMode) return;

    if (this.activeTool === 'laser_measure') {
      if (this.laserPoints.length === 0) {
        this.laserPoints.push(this.currentPlacementTarget.clone());
        try {
          proceduralAudio.playClick();
        } catch { }
      } else if (this.laserPoints.length === 1) {
        this.laserPoints.push(this.currentPlacementTarget.clone());
        this.laserDistanceM = Math.round(this.laserPoints[0].distanceTo(this.laserPoints[1]) * 100) / 100;

        // Draw 3D laser line
        if (this.laserLineMesh) {
          this.engine.scene.remove(this.laserLineMesh);
        }
        const geo = new THREE.BufferGeometry().setFromPoints(this.laserPoints);
        const mat = new THREE.LineBasicMaterial({ color: 0x007aff });
        this.laserLineMesh = new THREE.Line(geo, mat);
        this.engine.scene.add(this.laserLineMesh);

        // Draw 3D Midpoint Billboard Distance Badge (Space Mono, zero Unicode emoji)
        if (this.laserLabelSprite) {
          this.engine.scene.remove(this.laserLabelSprite);
        }
        const midPoint = new THREE.Vector3().addVectors(this.laserPoints[0], this.laserPoints[1]).multiplyScalar(0.5);
        midPoint.y += 0.35;
        const cleanLabel = FirstPersonController.formatLaserDistanceLabel(this.laserDistanceM);
        this.lastLaserLabelText = cleanLabel;
        this.laserLabelSprite = this.createLaserLabelSprite(cleanLabel);
        this.laserLabelSprite.position.copy(midPoint);
        this.engine.scene.add(this.laserLabelSprite);

        try {
          proceduralAudio.playPlaceBuilding();
          showSnackbar({
            variant: 'info',
            title: 'Pengukuran Laser',
            detail: `Jarak Terukur: ${cleanLabel}`,
            groupKey: 'fp_laser_measure'
          });
        } catch { }
      } else {
        this.clearLaserMeasure();
      }
      this.emitState();
      return;
    }

    if (this.activeTool === 'material_painter') {
      if (this.hoveredSurface && this.hoveredSurface.buildingId) {
        this.engine.executeCommand(
          new PaintSurfaceCommand(
            this.engine,
            this.hoveredSurface.buildingId,
            this.hoveredSurface.type,
            this.selectedMaterialId,
            this.hoveredSurface.wallSurfaceId
          )
        );
      }
      return;
    }

    if (this.activeDockTab === 'furniture' && this.isPlacementValid && this.insideBuildingId) {
      const bld = this.buildingManager?.buildings.get(this.insideBuildingId);
      if (!bld) return;

      const bldGrp = this.buildingManager?.getBuildingGroup?.(bld.id);
      const localPos = this.worldToBuildingLocal(bld, bldGrp, this.currentPlacementTarget);
      const rot = bld.rotationY || 0;
      const furItem = FIRST_PERSON_FURNITURE_CATALOG.find((f) => f.id === this.selectedFurnitureId);
      const effectiveSlot: FurnitureSlotType = this.pendingFurnitureSlot || 'floor';
      const localY = effectiveSlot === 'floor'
        ? localPos.y + 0.01
        : localPos.y;

      const ensurePlacedFurnitureVisible = () => {
        const targetGrp = this.buildingManager?.getBuildingGroup(bld.id);
        if (!targetGrp) return;
        targetGrp.visible = true;
        targetGrp.matrixAutoUpdate = true;
        const dynGrp = (targetGrp.getObjectByName('DynamicFurnitureGroup') || targetGrp.userData?.dynamicFurnitureGroup) as THREE.Group | undefined;
        if (dynGrp) {
          if (dynGrp.parent !== targetGrp) {
            targetGrp.add(dynGrp);
          }
          dynGrp.visible = true;
          dynGrp.frustumCulled = false;
          dynGrp.matrixAutoUpdate = true;
          dynGrp.traverse((obj) => {
            obj.visible = true;
            obj.frustumCulled = false;
            obj.matrixAutoUpdate = true;
            if ((obj as THREE.Mesh).isMesh) {
              const m = obj as THREE.Mesh;
              if (Array.isArray(m.material)) {
                m.material.forEach((mat) => {
                  if (!mat) return;
                  mat.transparent = false;
                  mat.opacity = 1.0;
                  mat.depthWrite = true;
                  mat.needsUpdate = true;
                });
              } else if (m.material) {
                m.material.transparent = false;
                m.material.opacity = 1.0;
                m.material.depthWrite = true;
                m.material.needsUpdate = true;
              }
            }
          });
          dynGrp.updateMatrix();
        }
        targetGrp.updateMatrix();
        targetGrp.updateMatrixWorld(true);
      };

      if (this.grabbedFurniture && this.grabbedFurniture.buildingId === bld.id) {
        const prevData = this.grabbedFurniture.data;
        const nextData: PlacedFurnitureData = {
          id: prevData.id,
          type: prevData.type,
          name: prevData.name,
          position: [localPos.x, localY, localPos.z],
          rotationY: this.placementRotation - rot,
          floorIndex: this.currentFloor,
          slot: this.pendingFurnitureSlot || prevData.slot || 'floor',
          parentId: this.pendingParentId ?? prevData.parentId,
          isGroupLocalY: true
        };
        this.grabbedFurniture = null;
        this.engine.executeCommand(new MoveFurnitureCommand(this.engine, bld.id, prevData, nextData));
        ensurePlacedFurnitureVisible();
        this.emitState();
        return;
      }

      const furData: PlacedFurnitureData = {
        id: `fur_${Date.now()}_${Math.floor(Math.random() * 10000)}`,
        type: this.selectedFurnitureId,
        name: furItem?.name || 'Perabot',
        position: [localPos.x, localY, localPos.z],
        rotationY: this.placementRotation - rot,
        floorIndex: this.currentFloor,
        slot: this.pendingFurnitureSlot || 'floor',
        parentId: this.pendingParentId,
        isGroupLocalY: true
      };

      // Local furniture drop animation (targetY + 0.22m -> targetY over 0.35s with 100% opaque material)
      // runs directly on the furniture mesh via ConstructionAnimator.animateFurnitureDrop;
      // never shake the parent building group while standing indoors.
      this.engine.executeCommand(new PlaceFurnitureCommand(this.engine, bld.id, furData));
      ensurePlacedFurnitureVisible();
    } else if (this.activeDockTab === 'exterior' && this.isPlacementValid) {
      const extItem = FIRST_PERSON_EXTERIOR_CATALOG.find((e) => e.id === this.selectedExteriorId);
      if (extItem?.category === 'building') {
        const newId = `bld_${Date.now()}_${Math.floor(Math.random() * 10000)}`;
        const preset = PREFAB_CATALOG[extItem.presetKey || 'house_36'] || Object.values(PREFAB_CATALOG)[0];
        const instance: BuildingInstance = {
          id: newId,
          presetKey: preset.key,
          name: extItem.name,
          category: (preset.category as any) || 'residential',
          position: this.currentPlacementTarget.clone(),
          rotationY: this.placementRotation,
          width: preset.defaultWidth || 10,
          length: preset.defaultLength || 10,
          floorCount: preset.defaultFloorCount || 1,
          floorHeight: preset.floorHeight || 3.2,
          roofType: preset.defaultRoofType || 'gable',
          roofOverhang: preset.defaultRoofOverhang || 0.6,
          wallMaterial: preset.defaultWallMaterial || 'plaster',
          wallColor: preset.defaultWallColor || '#FFFFFF',
          roofMaterial: preset.defaultRoofMaterial || 'clay_tile'
        };
        this.engine.executeCommand(new AddBuildingCommand(this.engine, instance));
      } else if (extItem) {
        const item: LandscapeItem = {
          id: `land_${Date.now()}_${Math.floor(Math.random() * 10000)}`,
          type: extItem.id as any,
          position: this.currentPlacementTarget.clone(),
          rotationY: this.placementRotation,
          width: 3.0,
          length: 3.0,
          radius: 2.0
        };
        this.engine.executeCommand(new AddLandscapeItemCommand(this.engine, item));
      }
    }
  }

  public executeRemove(): void {
    if (!this.engine || !this.hoveredFurniture || this.fpHandsFreeMode) return;
    this.engine.executeCommand(
      new RemoveFurnitureCommand(this.engine, this.hoveredFurniture.buildingId, {
        id: this.hoveredFurniture.id,
        type: this.hoveredFurniture.type || '',
        name: this.hoveredFurniture.name,
        position: [0, 0, 0],
        rotationY: 0,
        floorIndex: this.currentFloor
      })
    );
    this.hoveredFurniture = null;
  }

  public autoFurnishCurrentRoom(): void {
    if (!this.engine || !this.insideBuildingId) return;
    this.cancelGrabFurniture();
    this.engine.executeCommand(new AutoFurnishRoomCommand(this.engine, this.insideBuildingId));
  }

  public clearLaserMeasure(): void {
    this.laserPoints = [];
    this.laserDistanceM = null;
    this.lastLaserLabelText = '';
    if (this.laserLineMesh && this.engine?.scene) {
      this.engine.scene.remove(this.laserLineMesh);
      this.laserLineMesh = null;
    }
    if (this.laserLabelSprite && this.engine?.scene) {
      this.engine.scene.remove(this.laserLabelSprite);
      this.laserLabelSprite = null;
    }
  }

  private createLaserLabelSprite(text: string): THREE.Sprite {
    if (typeof document === 'undefined') {
      const fallback = new THREE.Sprite();
      fallback.userData = { labelText: text };
      return fallback;
    }
    const canvas = document.createElement('canvas');
    canvas.width = 256;
    canvas.height = 64;
    const ctx = canvas.getContext('2d');
    if (ctx) {
      ctx.fillStyle = 'rgba(15, 23, 42, 0.92)';
      if (typeof (ctx as any).roundRect === 'function') {
        (ctx as any).roundRect(12, 10, 232, 44, 22);
      } else {
        ctx.rect(12, 10, 232, 44);
      }
      ctx.fill();
      ctx.strokeStyle = 'rgba(56, 189, 248, 0.65)';
      ctx.lineWidth = 2;
      ctx.stroke();

      ctx.fillStyle = '#F8FAFC';
      ctx.font = '600 22px "Space Mono", monospace';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(text, 128, 32);
    }

    const texture = new THREE.CanvasTexture(canvas);
    const spriteMat = new THREE.SpriteMaterial({ map: texture, depthTest: false });
    const sprite = new THREE.Sprite(spriteMat);
    sprite.scale.set(1.35, 0.34, 1);
    sprite.userData = { labelText: text };
    return sprite;
  }

  /**
   * T3.4: Safe clearance point determination on target floor.
   * Teleport to nearest safe clearance point on target floor
   * (near stair top or clear spot, not inside walls or furniture).
   */
  public findSafeFloorClearancePoint(bld: BuildingInstance, floorNum: number): THREE.Vector3 {
    const rot = bld.rotationY || 0;
    const cosR = Math.cos(rot);
    const sinR = Math.sin(rot);
    const flH = bld.floorHeight || 3.2;
    const plinth = bld.plinthHeight ?? 0.35;
    const groundY = bld.position.y + plinth + (floorNum - 1) * flH;

    // Check if player's current (x, z) is already safe on this floor (exact Three.js Y-rotation inverse)
    const curDx = this.position.x - bld.position.x;
    const curDz = this.position.z - bld.position.z;
    const curLocalX = cosR * curDx - sinR * curDz;
    const curLocalZ = sinR * curDx + cosR * curDz;

    const innerHalfW = (bld.width || 10) * 0.5 - 0.25;
    const innerHalfL = (bld.length || 10) * 0.5 - 0.25;
    const isInsideWalls = Math.abs(curLocalX) <= innerHalfW && Math.abs(curLocalZ) <= innerHalfL;

    const placed: PlacedFurnitureData[] = bld.userData?.placedFurniture || [];
    const collidesWithFurniture = placed.some((fur) => {
      if ((fur.floorIndex || 1) !== floorNum) return false;
      const furItem = FIRST_PERSON_FURNITURE_CATALOG.find((it) => it.id === fur.type);
      const furHW = (furItem?.width ?? 0.8) * 0.5 + 0.25;
      const furHD = (furItem?.depth ?? 0.8) * 0.5 + 0.25;
      return Math.abs(curLocalX - fur.position[0]) < furHW && Math.abs(curLocalZ - fur.position[2]) < furHD;
    });

    if (isInsideWalls && !collidesWithFurniture) {
      return new THREE.Vector3(this.position.x, groundY + this.eyeHeight, this.position.z);
    }

    // Try stair landing / core landing spot
    const stairLandingLocal = new THREE.Vector3(-Math.max(1.2, (bld.width || 12) * 0.22) - 0.68, 0, 1.8);
    const landingCollides = placed.some((fur) => {
      if ((fur.floorIndex || 1) !== floorNum) return false;
      const furItem = FIRST_PERSON_FURNITURE_CATALOG.find((it) => it.id === fur.type);
      const furHW = (furItem?.width ?? 0.8) * 0.5 + 0.25;
      const furHD = (furItem?.depth ?? 0.8) * 0.5 + 0.25;
      return Math.abs(stairLandingLocal.x - fur.position[0]) < furHW && Math.abs(stairLandingLocal.z - fur.position[2]) < furHD;
    });

    if (!landingCollides && Math.abs(stairLandingLocal.x) <= innerHalfW && Math.abs(stairLandingLocal.z) <= innerHalfL) {
      const worldX = bld.position.x + (cosR * stairLandingLocal.x + sinR * stairLandingLocal.z);
      const worldZ = bld.position.z + (-sinR * stairLandingLocal.x + cosR * stairLandingLocal.z);
      return new THREE.Vector3(worldX, groundY + this.eyeHeight, worldZ);
    }

    // Fallback: room center
    return new THREE.Vector3(bld.position.x, groundY + this.eyeHeight, bld.position.z);
  }

  public triggerFloorTransitionFade(durationMs: number = 150): void {
    this.isFloorFading = true;
    if (this.floorFadeTimeout) clearTimeout(this.floorFadeTimeout);
    this.floorFadeTimeout = setTimeout(() => {
      this.isFloorFading = false;
      this.emitState();
    }, durationMs);
    this.emitState();
  }

  public goToFloor(floorNum: number): boolean {
    const bld = this.buildingManager?.getBuildingAtPosition?.(this.position.x, this.position.z) ||
      (this.insideBuildingId ? this.buildingManager?.buildings.get(this.insideBuildingId) : undefined);
    if (!bld && !this.insideBuildingId) return false;

    if (bld) {
      const total = Math.max(1, bld.floorCount || (bld.floors ? bld.floors.length : 1));
      this.totalFloors = total;
      this.insideBuildingId = bld.id;
      this.insideBuildingName = bld.name;
      this.floorHeight = bld.floorHeight || 3.2;
    }

    // Only allow floors that exist on the host building
    if (floorNum < 1 || floorNum > this.totalFloors) return false;

    // Trigger 150ms screen fade
    this.triggerFloorTransitionFade(150);

    this.targetFloor = floorNum;
    this.currentFloor = floorNum;
    this.activeStairFlightIndex = null;
    this.isOnStairs = false;

    if (bld) {
      const safePos = this.findSafeFloorClearancePoint(bld, floorNum);
      this.position.copy(safePos);
    } else {
      const flH = this.floorHeight || 3.2;
      this.targetFloorGroundY = (this.targetFloor - 1) * flH;
      this.position.y = this.targetFloorGroundY + this.eyeHeight;
    }

    this.smoothedCameraY = this.position.y;
    this.camera.position.copy(this.position);

    // After floor change: trigger update for isUnderRoof, updateSpatialLOD, and microclimate card
    this.isUnderRoof = this.checkIfUnderRoof(this.position);
    this.buildingManager?.updateSpatialLOD(this.camera.position, true, this.insideBuildingId);
    this.updateEyeLightAdaptation(0.016);
    this.emitState();
    return true;
  }

  public traverseFloor(direction: 'up' | 'down'): boolean {
    const target = direction === 'up' ? this.currentFloor + 1 : this.currentFloor - 1;
    return this.goToFloor(target);
  }

  public cycleInteriorVariant(): string {
    const variants: ('Standar Tropis' | 'Open-Plan Modern' | 'Kompak')[] = [
      'Standar Tropis',
      'Open-Plan Modern',
      'Kompak'
    ];
    const nextIdx = (variants.indexOf(this.currentVariantName) + 1) % variants.length;
    this.currentVariantName = variants[nextIdx];

    if (this.onCycleInteriorVariant) {
      this.onCycleInteriorVariant();
    }
    if (this.insideBuildingId && this.buildingManager) {
      const bld = this.buildingManager.buildings.get(this.insideBuildingId);
      if (bld) {
        const variantKeys: Record<'Standar Tropis' | 'Open-Plan Modern' | 'Kompak', 'variant_a' | 'variant_b' | 'variant_c'> = {
          'Standar Tropis': 'variant_a',
          'Open-Plan Modern': 'variant_b',
          'Kompak': 'variant_c'
        };
        bld.interiorVariant = variantKeys[this.currentVariantName];
        this.buildingManager.updateBuilding(bld);
      }
    }
    try {
      proceduralAudio.playClick();
    } catch { }
    this.emitState();
    return this.currentVariantName;
  }

  public toggleCeilingLight(): boolean {
    this.isCeilingLightOn = !this.isCeilingLightOn;
    this.manualLightOverride = this.isCeilingLightOn;
    try {
      proceduralAudio.playClick();
    } catch { }

    const iis = InteriorInteractiveSystem.getInstance();
    iis.ceilingLightMasterEnabled = Boolean(this.insideBuildingId && this.isCeilingLightOn);
    iis.activeIndoorBuildingId = this.insideBuildingId;
    iis.updateCeilingLights(
      this.position,
      Boolean(this.insideBuildingId && this.isCeilingLightOn),
      this.insideBuildingId
    );

    if (this.onToggleCeilingLight) {
      this.onToggleCeilingLight();
    }
    this.emitState();
    return this.isCeilingLightOn;
  }

  public invalidateRoomMetricsCache(): void {
    this.cachedRoomMetrics = null;
    this.lastRoomMetricsEvalTime = -Infinity;
    this.lastRoomMetricsStateKey = '';
  }

  public getCurrentRoomMetrics(forceRefresh: boolean = false): MicroRoomMetrics | null {
    if (!this.insideBuildingId || !this.buildingManager) {
      this.cachedRoomMetrics = null;
      this.lastRoomMetricsStateKey = '';
      return null;
    }
    const bld = this.buildingManager.buildings.get(this.insideBuildingId);
    if (!bld || !bld.interiorLayouts || bld.interiorLayouts.length === 0) {
      this.cachedRoomMetrics = null;
      return null;
    }

    const iis = InteriorInteractiveSystem.getInstance();
    const doorOpenRatio = iis.getBuildingDoorOpenFactor(bld.id);
    const sunMetrics = this.engine?.volumetricSunbeamSystem?.getLastMetrics();
    const solarIntensity = this.engine?.lightingSystem?.currentSolarCoords?.intensity ?? 0.8;
    const isDay = this.engine?.lightingSystem?.currentSolarCoords?.isDaylight ?? true;
    const sunMatchesRoom = sunMetrics && sunMetrics.buildingId === bld.id && sunMetrics.floor === this.currentFloor;
    const occlusionFrac = sunMatchesRoom ? sunMetrics.avgOcclusionFactor : 0;
    const directBeamLux = sunMatchesRoom ? sunMetrics.directSolarLuxContribution : 0;

    const now = typeof performance !== 'undefined' ? performance.now() : Date.now();
    const stateKey = `${this.insideBuildingId}|${this.currentFloor}|${this.isCeilingLightOn ? 1 : 0}|${bld.interiorVariant || 'variant_a'}|${Math.round(doorOpenRatio * 10)}|${Math.round(occlusionFrac * 10)}|${Math.round(solarIntensity * 10)}`;
    const movedDistSq = this.position.distanceToSquared(this.lastRoomMetricsPos);

    if (
      !forceRefresh &&
      this.cachedRoomMetrics !== null &&
      stateKey === this.lastRoomMetricsStateKey &&
      (now - this.lastRoomMetricsEvalTime) < 200 &&
      movedDistSq <= 0.64 // 0.8m^2
    ) {
      return this.cachedRoomMetrics;
    }

    const floorIdx = Math.max(0, Math.min(bld.interiorLayouts.length - 1, this.currentFloor - 1));
    const layout = bld.interiorLayouts[floorIdx];
    if (!layout || !layout.rooms || layout.rooms.length === 0) return null;

    this._scratchMoveDir.subVectors(this.position, bld.position);
    this._scratchMoveDir.applyAxisAngle(this._scratchUpDir, -bld.rotationY);
    const localPt = new THREE.Vector2(this._scratchMoveDir.x, this._scratchMoveDir.z);

    let activeRoom = layout.rooms.find((r) => PolygonMath.isPointInPolygon(localPt, r.boundary));
    if (!activeRoom) {
      activeRoom = layout.rooms[0];
    }

    // Real daylight Lux = diffuse sky daylight (attenuated by neighbor shadow) + direct VolumetricSunbeam lux + [L] ceiling light
    const daylightFactor = activeRoom.type === 'living_room' || activeRoom.type === 'terrace' ? 0.024 : 0.015;
    const diffuseSkyLux = isDay
      ? 6800 * Math.max(0.08, solarIntensity) * daylightFactor * (1.0 - occlusionFrac * 0.58)
      : 12;
    const lampLux = this.isCeilingLightOn ? 260 : 0;
    const rawLux = Math.round(diffuseSkyLux + directBeamLux + lampLux);
    const lux = Math.max(18, Math.min(1200, rawLux));

    let sniLuxStatus: MicroRoomMetrics['sniLuxStatus'] = 'Optimum (SNI)';
    if (lux < 120) sniLuxStatus = 'Kurang Cahaya';
    else if (lux > 550) sniLuxStatus = 'Terlalu Terang';
    else if (lux >= 150 && lux <= 380) sniLuxStatus = 'Optimum (SNI)';
    else sniLuxStatus = 'Cukup';

    // Real live room acoustics coupled to AcousticAnalyzer + physical door open/closed + roadside trees
    let noiseDba = activeRoom.type === 'terrace' ? 56 : 41;
    let treeBufferDba = 0;
    if (this.engine?.roadManager && this.engine?.landscapeManager && this.buildingManager) {
      const rep = acousticAnalyzer.evaluateBuilding(
        bld,
        this.engine.roadManager,
        this.engine.landscapeManager,
        this.buildingManager,
        this.engine.lotManager
      );
      noiseDba = activeRoom.type === 'terrace' ? rep.receivedNoiseDba : rep.indoorNoiseDba;
      treeBufferDba = rep.treeBufferDba;
    } else if (doorOpenRatio > 0.05) {
      noiseDba = Math.round((noiseDba + doorOpenRatio * 10.5) * 10) / 10;
    }

    const acousticStatusLabel: MicroRoomMetrics['acousticStatusLabel'] =
      noiseDba <= 45 ? 'Tenang' : noiseDba <= 56 ? 'Sedang' : 'Bising';

    const ach = activeRoom.type === 'terrace' ? 12.5 : Number((5.2 + doorOpenRatio * 4.4).toFixed(1));
    const temperatureC = Number((27.6 - treeBufferDba * 0.12 - doorOpenRatio * 0.25 - occlusionFrac * 0.5).toFixed(1));

    const variantKey = bld.interiorVariant || 'variant_a';
    const variantNames: Record<string, string> = {
      variant_a: 'Varian A: Standar Tropis',
      variant_b: 'Varian B: Open-Plan Modern',
      variant_c: 'Varian C: Kompak Efisien'
    };

    const result: MicroRoomMetrics = {
      roomId: activeRoom.id,
      roomName: activeRoom.name,
      floorLabel: `Lantai ${this.currentFloor}`,
      areaM2: Math.round(activeRoom.areaM2 * 10) / 10,
      lux,
      sniLuxStatus,
      ach,
      temperatureC,
      noiseDba: Math.round(noiseDba * 10) / 10,
      acousticStatusLabel,
      doorOpenRatio: Number(doorOpenRatio.toFixed(2)),
      treeBufferDba: Number(treeBufferDba.toFixed(1)),
      neighborShadowOcclusion: occlusionFrac,
      blockingNeighborName: sunMatchesRoom ? sunMetrics.blockingNeighborName : null,
      activeSunbeamCount: sunMatchesRoom ? sunMetrics.activeShaftCount : 0,
      interiorVariantName: variantNames[variantKey] || 'Varian A: Standar Tropis'
    };

    this.cachedRoomMetrics = result;
    this.lastRoomMetricsEvalTime = now;
    this.lastRoomMetricsPos.copy(this.position);
    this.lastRoomMetricsStateKey = stateKey;
    this.roomMetricsEvalCount++;

    return result;
  }

  public getInsideBuildingId(): string | null {
    return this.insideBuildingId;
  }

  /**
   * Arscity v9.0 Gate 3: Starts 1:1 "Jalani Hari Warga" follow mode tracking a real citizen's daily routine.
   */
  public startCitizenFollow(
    tripKey: string,
    perspective: 'third_person' | 'first_person' = 'third_person',
    returnMode: 'orbit' | 'first_person' = 'orbit'
  ): boolean {
    const tripMgr = this.engine?.citizenTripManager;
    if (!tripMgr) return false;
    const pose = tripMgr.getLiveAgentPose(tripKey);
    if (!pose) return false;
    this.citizenFollowTripKey = tripKey;
    this.citizenFollowPerspective = perspective;
    this.citizenFollowReturnMode = returnMode;
    this.citizenFollowCamInit = false;
    if (this.playerAvatar) this.playerAvatar.setVisible(false);
    this.releasePointerLock();
    useUIStore.getState().setFacadeRenovationBuildingId(null);
    this.updateCitizenFollowCamera(0.016);
    this.emitState();
    return true;
  }

  public stopCitizenFollow(): 'orbit' | 'first_person' {
    const ret = this.citizenFollowReturnMode;
    this.citizenFollowTripKey = null;
    this.citizenFollowCamInit = false;
    if (ret === 'first_person' && this.perspectiveMode === 'third_person' && this.playerAvatar) {
      this.playerAvatar.setVisible(true);
    }
    this.emitState();
    return ret;
  }

  public toggleCitizenFollowPerspective(): 'third_person' | 'first_person' {
    this.citizenFollowPerspective =
      this.citizenFollowPerspective === 'third_person' ? 'first_person' : 'third_person';
    this.citizenFollowCamInit = false;
    const trip = this.citizenFollowTripKey
      ? this.engine?.citizenTripManager?.getTrip(this.citizenFollowTripKey) ?? null
      : null;
    useUIStore.getState().setCitizenFollowState(trip, this.citizenFollowPerspective);
    this.updateCitizenFollowCamera(0.016);
    this.emitState();
    return this.citizenFollowPerspective;
  }

  private updateCitizenFollowCamera(dt: number): void {
    if (!this.citizenFollowTripKey || !this.engine?.citizenTripManager) return;
    const pose = this.engine.citizenTripManager.getLiveAgentPose(this.citizenFollowTripKey);
    if (!pose) {
      this.engine.exitCitizenFollowMode();
      return;
    }

    const fwdX = Math.sin(pose.headingYaw);
    const fwdZ = Math.cos(pose.headingYaw);
    const rightX = Math.cos(pose.headingYaw);
    const rightZ = -Math.sin(pose.headingYaw);

    this.yaw = pose.headingYaw;
    this.position.set(pose.position.x, pose.position.y + 1.56, pose.position.z);
    if (this.playerAvatar) this.playerAvatar.setVisible(false);

    if (this.citizenFollowPerspective === 'first_person') {
      // Eye-level POV walking in the citizen's shoes
      const targetCam = this._scratchCamOrigin.set(
        pose.position.x + fwdX * 0.24,
        pose.position.y + 1.56,
        pose.position.z + fwdZ * 0.24
      );
      if (!this.citizenFollowCamInit) {
        this.citizenFollowCamPos.copy(targetCam);
        this.citizenFollowCamInit = true;
      } else {
        this.citizenFollowCamPos.lerp(targetCam, Math.min(1, dt * 12.0));
      }
      this.camera.position.copy(this.citizenFollowCamPos);
      this._scratchLookTarget.set(
        pose.position.x + fwdX * 8.0,
        pose.position.y + 1.48,
        pose.position.z + fwdZ * 8.0
      );
      this.camera.lookAt(this._scratchLookTarget);
    } else {
      // Smooth 3rd-person over-shoulder citizen follow camera
      const targetCam = this._scratchCamOrigin.set(
        pose.position.x - fwdX * 3.6 + rightX * 0.65,
        pose.position.y + 2.25,
        pose.position.z - fwdZ * 3.6 + rightZ * 0.65
      );
      if (!this.citizenFollowCamInit) {
        this.citizenFollowCamPos.copy(targetCam);
        this.citizenFollowCamInit = true;
      } else {
        this.citizenFollowCamPos.lerp(targetCam, Math.min(1, dt * 7.5));
      }
      this.camera.position.copy(this.citizenFollowCamPos);
      this._scratchLookTarget.set(
        pose.position.x + fwdX * 2.2,
        pose.position.y + 1.32,
        pose.position.z + fwdZ * 2.2
      );
      this.camera.lookAt(this._scratchLookTarget);
    }
    this.camera.updateMatrixWorld(true);
  }

  /**
   * Finds the nearest active pedestrian/citizen near the 1:1 walking player for [J] Jalani Harinya.
   */
  public findNearbyFollowNpc(maxDistM: number = 12.0): { tripKey: string; citizenName: string; distance: number } | null {
    const tripMgr = this.engine?.citizenTripManager;
    const pedSys = this.engine?.ambientPedestrianSystem;
    if (!tripMgr || !pedSys || !pedSys.enabled) return null;
    if (tripMgr.trips.size === 0) tripMgr.rebuildTrips();

    let best: { tripKey: string; citizenName: string; distance: number } | null = null;
    for (let i = 0; i < pedSys.agents.length; i++) {
      const a = pedSys.agents[i];
      const d = Math.hypot(a.position.x - this.position.x, a.position.z - this.position.z);
      if (d <= maxDistM && (!best || d < best.distance)) {
        const key = `pedestrian:${a.id}`;
        const trip = tripMgr.getTrip(key);
        if (trip) {
          best = { tripKey: key, citizenName: trip.citizenName, distance: d };
        }
      }
    }
    return best;
  }

  /**
   * Arscity v9.0 Gate 4: Finds the building currently faced by the 1:1 sidewalk player
   * for live street-level Facade Renovation ([B]).
   */
  public findFacingBuildingForRenovation(maxDistM: number = 28.0): BuildingInstance | null {
    if (!this.buildingManager || this.buildingManager.buildings.size === 0) return null;
    const lookX = Math.sin(this.yaw);
    const lookZ = Math.cos(this.yaw);

    let best: BuildingInstance | null = null;
    let bestScore = Infinity;

    for (const b of this.buildingManager.buildings.values()) {
      const dx = b.position.x - this.position.x;
      const dz = b.position.z - this.position.z;
      const dist = Math.hypot(dx, dz);
      const radius = Math.max(b.width || 8, b.length || 8) * 0.55;
      const edgeDist = Math.max(0.5, dist - radius);
      if (edgeDist > maxDistM) continue;
      if (dist < 0.5) continue;

      const dot = (dx * lookX + dz * lookZ) / dist;
      if (dot < 0.42) continue; // Must be generally facing the building (~65 deg forward cone)
      const score = edgeDist / Math.max(0.35, dot);
      if (score < bestScore) {
        bestScore = score;
        best = b;
      }
    }
    return best;
  }

  /**
   * Opens the side-docked 1:1 Live Facade Renovation panel for the facing (or explicitly specified) building.
   */
  public openFacingFacadeRenovation(explicitBuildingId?: string): string | null {
    const targetId =
      explicitBuildingId ||
      this.facingRenovationBuildingId ||
      this.findFacingBuildingForRenovation(30.0)?.id ||
      null;
    if (!targetId) return null;
    this.releasePointerLock();
    useUIStore.getState().setFacadeRenovationBuildingId(targetId);
    this.emitState();
    return targetId;
  }

  /**
   * Toggles Driving Mode (Key V): enters nearby traffic/parked car or a studio car,
   * or exits cleanly leaving the car parked physically in the world.
   */
  public toggleDrivingMode(): boolean {
    this.setDrivingMode(!this.isDrivingMode);
    return this.isDrivingMode;
  }

  public setDrivingMode(enabled: boolean): void {
    if (enabled) {
      if (this.isDrivingMode) return;
      if (this.enterNearestVehicle(12.0)) {
        return;
      }
      const feetY = this.position.y - this.eyeHeight;
      const groundY = this.sampleDriveGroundY(this.position.x, this.position.z, feetY);
      const carPos = new THREE.Vector3(
        this.position.x,
        Math.max(-0.1, groundY) + 0.04,
        this.position.z
      );
      this.enterVehicle(
        {
          kind: 'mpv',
          colorHex: VEHICLE_PAINT_PALETTE[0],
          position: carPos,
          headingYaw: this.yaw,
          pitch: 0,
        },
        Boolean(this.engine?.ambientTrafficSystem)
      );
    } else {
      this.exitVehicle(true);
    }
  }

  public enterNearestVehicle(maxRadiusM: number = 6.5): boolean {
    const traffic = this.engine?.ambientTrafficSystem;
    if (!traffic) return false;
    if (typeof this.camera.getWorldDirection === 'function') {
      this.camera.getWorldDirection(this._scratchAimDir);
    } else {
      this._scratchAimDir.set(Math.sin(this.yaw), 0, Math.cos(this.yaw));
    }
    const candidate = traffic.findNearestEnterableVehicle(this.position, maxRadiusM, this._scratchAimDir);
    if (!candidate) return false;
    const hijacked = traffic.hijackVehicle(candidate.source, candidate.id);
    if (!hijacked) return false;
    return this.enterVehicle(hijacked, true);
  }

  public enterVehicle(
    spec: {
      kind: VehicleArchetype;
      colorHex: number;
      position: THREE.Vector3;
      headingYaw: number;
      pitch?: number;
    },
    fromWorldTraffic: boolean = true
  ): boolean {
    if (this.isSeated) this.standUp();
    this.cancelGrabFurniture();
    this.clearGhostPreview();
    this.clearLaserMeasure();
    this.nearbySeat = null;
    this.nearbyVehicle = null;
    this.insideBuildingId = null;
    this.insideBuildingName = null;

    if (this.activeVehicleVisual) {
      this.activeVehicleVisual.dispose();
      this.activeVehicleVisual = null;
    }

    this.activeVehiclePhysics.mount(spec);
    this.activeVehiclePhysics.cameraMode = this.vehicleCameraMode;

    const visual = createStandaloneVehicleVisual(spec.kind, spec.colorHex);
    const scene = this.resolveAttachedScene();
    if (scene) {
      scene.add(visual.root);
    }
    this.activeVehicleVisual = visual;

    this.isDrivingMode = true;
    this.hasActiveRealWorldVehicle = fromWorldTraffic;
    this.manualHeadlightOverride = null;
    this.eyeHeight = 1.42;
    this.yaw = spec.headingYaw;
    this.pitch = 0;
    this.currentVelocityX = 0;
    this.currentVelocityZ = 0;
    this.velocityY = 0;
    this.position.set(spec.position.x, spec.position.y + 1.42, spec.position.z);
    this.smoothedCameraY = this.position.y;

    const driveSpec = this.activeVehiclePhysics.getSpec();
    const fwdX = Math.sin(spec.headingYaw);
    const fwdZ = Math.cos(spec.headingYaw);
    this.drivingCameraPos.set(
      spec.position.x - fwdX * driveSpec.chaseDist,
      spec.position.y + driveSpec.chaseHeight,
      spec.position.z - fwdZ * driveSpec.chaseDist
    );
    const initGroundUnderCam = this.sampleDriveGroundY(
      this.drivingCameraPos.x,
      this.drivingCameraPos.z,
      spec.position.y
    );
    if (this.drivingCameraPos.y < initGroundUnderCam + 0.85) {
      this.drivingCameraPos.y = initGroundUnderCam + 0.85;
    }
    this.resolveChaseCameraObstruction(spec.position, this.drivingCameraPos);
    this.drivingCameraVel.set(0, 0, 0);
    this.chaseLookAheadOffset.set(0, 0, 0);
    if (this.camera && !this.hasCapturedDrivingFov) {
      this.baselineDrivingFov = this.camera.fov;
      this.hasCapturedDrivingFov = true;
    }

    this.lastVehicleObstacleSyncPos.copy(spec.position);
    const bodySpec = ProceduralVehicleBuilder.getArchetype(spec.kind).spec;
    this.engine?.ambientTrafficSystem?.setPlayerVehicleObstacle({
      position: spec.position,
      forward: new THREE.Vector3(fwdX, 0, fwdZ),
      speed: 0,
      halfLength: bodySpec.length * 0.5,
      halfWidth: bodySpec.width * 0.5,
    });

    this.ensureVehicleHeadlight();
    this.updateVehicleHeadlight();
    this.activeVehiclePhysics.applyToVisual(this.activeVehicleVisual, this.isVehicleHeadlightOn);

    try {
      proceduralAudio.playCarDoor(true);
      proceduralAudio.playVehicleIgnition(isScooterArchetype(spec.kind));
    } catch { }

    this.emitState();
    return true;
  }

  public exitVehicle(parkInWorld: boolean = true): void {
    const wasDriving = this.isDrivingMode;
    const carPos = this.activeVehiclePhysics.position.clone();
    const carKind = this.activeVehiclePhysics.archetype;
    const carColor = this.activeVehiclePhysics.colorHex;
    const carYaw = this.activeVehiclePhysics.headingYaw;
    const carPitch = this.activeVehiclePhysics.hillPitch;

    if (this.activeVehicleVisual) {
      this.activeVehicleVisual.dispose();
      this.activeVehicleVisual = null;
    }

    this.engine?.ambientTrafficSystem?.setPlayerVehicleObstacle(null);
    this.lastVehicleObstacleSyncPos.set(Infinity, Infinity, Infinity);

    if (wasDriving && parkInWorld && this.hasActiveRealWorldVehicle && this.engine?.ambientTrafficSystem) {
      this.engine.ambientTrafficSystem.parkVehicle({
        kind: carKind,
        colorHex: carColor,
        position: carPos,
        headingYaw: carYaw,
        pitch: carPitch,
      });

      // Evaluate 3 safe exit candidates: right (+1.8m driver door), left (+1.8m), rear (-2.6m)
      // Require candidate surface within +-1.2m of carPos.y so exiting beside a flyover parapet stays on the elevated deck
      const bodySpec = ProceduralVehicleBuilder.getArchetype(carKind).spec;
      const exitPt = computeSafeVehicleExitPoint(
        carPos,
        carYaw,
        bodySpec.width * 0.5,
        bodySpec.length * 0.5,
        (cx, cz) =>
          !this.isDeepUnbridgedWater(cx, cz) &&
          this.isPointClearOfBuildingWalls(cx, cz, 0.38) &&
          Math.abs(this.sampleDriveGroundY(cx, cz, carPos.y) - carPos.y) <= 1.2,
        (cx, cz) => this.sampleDriveGroundY(cx, cz, carPos.y)
      );
      this.eyeHeight = 1.65;
      this.position.set(exitPt.x, Math.max(-0.1, exitPt.y) + 1.65, exitPt.z);
      this.smoothedCameraY = this.position.y;
      this.yaw = carYaw;
      this.pitch = 0;
    } else {
      this.eyeHeight = this.isSeated ? 1.12 : 1.65;
    }

    this.isDrivingMode = false;
    this.hasActiveRealWorldVehicle = false;
    this.manualHeadlightOverride = null;
    this.currentVelocityX = 0;
    this.currentVelocityZ = 0;
    this.velocityY = 0;
    this.isVehicleHeadlightOn = false;
    this.stopVehicleHorn();
    try {
      proceduralAudio.stopTireScreech();
    } catch { }
    if (this.hasCapturedDrivingFov && this.camera && !this.isPhotoModeOpen) {
      this.camera.fov = this.baselineDrivingFov;
      this.camera.updateProjectionMatrix();
      this.hasCapturedDrivingFov = false;
    }
    this.clearTireSpray();
    this.tireSmokePool?.clear();
    if (this.vehicleHeadlight) {
      this.vehicleHeadlight.intensity = 0.0;
      this.vehicleHeadlight.visible = false;
    }

    if (wasDriving) {
      try {
        proceduralAudio.playCarDoor(false);
      } catch { }
    }
    this.emitState();
  }

  public toggleVehicleCameraMode(): VehicleCameraMode {
    this.vehicleCameraMode = this.vehicleCameraMode === 'chase' ? 'hood' : 'chase';
    this.activeVehiclePhysics.cameraMode = this.vehicleCameraMode;
    this.activeVehiclePhysics.chaseOrbitYawOffset = 0;
    this.activeVehiclePhysics.chaseOrbitPitch = this.vehicleCameraMode === 'chase' ? 0.18 : 0.0;
    try {
      proceduralAudio.playClick();
    } catch { }
    this.emitState();
    return this.vehicleCameraMode;
  }

  // ===== THIRD-PERSON VIEW ([V]) & CUSTOMIZABLE PLAYER AVATAR =====

  public ensurePlayerAvatar(): PlayerAvatarMesh | null {
    const activeScene = this.resolveAttachedScene();
    if (!activeScene) return this.playerAvatar;
    if (!this.playerAvatar) {
      this.playerAvatar = new PlayerAvatarMesh(this.avatarConfig);
      this.playerAvatar.setVisible(false);
      activeScene.add(this.playerAvatar.root);
    } else if (!this.playerAvatar.root.parent) {
      activeScene.add(this.playerAvatar.root);
    }
    return this.playerAvatar;
  }

  public setPerspectiveMode(mode: PlayerPerspectiveMode): PlayerPerspectiveMode {
    const next: PlayerPerspectiveMode = mode === 'third_person' ? 'third_person' : 'first_person';
    if (this.perspectiveMode === next) return next;
    this.perspectiveMode = next;
    if (this.isDrivingMode) {
      const targetVehCam: VehicleCameraMode = next === 'third_person' ? 'chase' : 'hood';
      if (this.vehicleCameraMode !== targetVehCam) {
        this.vehicleCameraMode = targetVehCam;
        this.activeVehiclePhysics.cameraMode = targetVehCam;
      }
    }
    this.thirdPersonCamInitialized = false;
    this.ensurePlayerAvatar();
    if (this.playerAvatar) {
      this.playerAvatar.setVisible(this.isActive && !this.isDrivingMode && !this.isRidingTrain && !this.isRidingBrtBus && next === 'third_person');
    }
    try {
      useUIStore.setState({ fpPerspectiveMode: next });
      proceduralAudio.playClick();
    } catch {}
    this.emitState();
    return next;
  }

  public togglePerspectiveMode(): PlayerPerspectiveMode {
    return this.setPerspectiveMode(this.perspectiveMode === 'third_person' ? 'first_person' : 'third_person');
  }

  public setAvatarConfig(partial: Partial<PlayerAvatarConfig>): PlayerAvatarConfig {
    this.avatarConfig = { ...this.avatarConfig, ...partial };
    savePlayerAvatarConfig(this.avatarConfig);
    this.ensurePlayerAvatar();
    this.playerAvatar?.applyConfig(this.avatarConfig);
    try {
      useUIStore.setState({ playerAvatarConfig: { ...this.avatarConfig } });
    } catch {}
    return this.avatarConfig;
  }

  /**
   * Computes spring-arm 3rd-person camera coordinates behind & slightly over the avatar's shoulder,
   * pulling forward automatically on building wall collisions and clamping above terrain.
   */
  public computeThirdPersonCameraPos(
    anchor: THREE.Vector3,
    yaw: number,
    pitch: number,
    outPos: THREE.Vector3,
    desiredDistance: number = this.thirdPersonDistanceM,
    shoulderOffset: number = this.thirdPersonShoulderOffsetM
  ): { hitWall: boolean; effectiveDistance: number } {
    const fwdX = Math.sin(yaw);
    const fwdZ = Math.cos(yaw);
    const rightX = -Math.cos(yaw);
    const rightZ = Math.sin(yaw);

    const clampedPitch = THREE.MathUtils.clamp(pitch, -0.68, 0.72);
    const horizDist = Math.cos(clampedPitch) * desiredDistance;
    const vertOffset = -Math.sin(clampedPitch) * desiredDistance + 0.35;

    this._tpIdeal.set(
      anchor.x - fwdX * horizDist + rightX * shoulderOffset,
      anchor.y + vertOffset,
      anchor.z - fwdZ * horizDist + rightZ * shoulderOffset
    );

    const groundY = this.terrain ? this.terrain.getHeightAt(this._tpIdeal.x, this._tpIdeal.z) : 0;
    if (this._tpIdeal.y < groundY + 0.45) {
      this._tpIdeal.y = groundY + 0.45;
    }

    let hitWall = false;
    let effectiveDistance = anchor.distanceTo(this._tpIdeal);

    if (!this.fpGhostWalkXRay && effectiveDistance > 0.35) {
      this._tpRayDir.subVectors(this._tpIdeal, anchor).multiplyScalar(1 / effectiveDistance);

      // 1. Analytical Indoor Envelope & Ceiling Clamp (handles FrontSide back-faces of exterior walls!)
      if (this.insideBuildingId && this.buildingManager) {
        const bld = this.buildingManager.buildings.get(this.insideBuildingId);
        if (bld) {
          const rot = bld.rotationY || 0;
          const cos = Math.cos(rot);
          const sin = Math.sin(rot);
          const adx = anchor.x - bld.position.x;
          const adz = anchor.z - bld.position.z;
          const aLocalX = adx * cos - adz * sin;
          const aLocalZ = adx * sin + adz * cos;

          const dLocalX = this._tpRayDir.x * cos - this._tpRayDir.z * sin;
          const dLocalZ = this._tpRayDir.x * sin + this._tpRayDir.z * cos;
          const dLocalY = this._tpRayDir.y;

          const hw = Math.max(0.8, (bld.width || 8) * 0.5 - 0.38);
          const hl = Math.max(0.8, (bld.length || 8) * 0.5 - 0.38);
          const bldBaseY = bld.position.y + 0.35;
          const flH = bld.floorHeight || 3.4;
          const floorMinY = bldBaseY + Math.max(0, this.currentFloor - 1) * flH + 0.35;
          const floorMaxY = bldBaseY + Math.max(1, this.currentFloor) * flH - 0.25;

          let tMinHit = effectiveDistance;
          const testPlane = (originCoord: number, dirCoord: number, planeVal: number) => {
            if (Math.abs(dirCoord) < 1e-5) return;
            const t = (planeVal - originCoord) / dirCoord;
            if (t > 0.05 && t < tMinHit) {
              tMinHit = t;
            }
          };

          if (dLocalX > 0) testPlane(aLocalX, dLocalX, hw);
          else if (dLocalX < 0) testPlane(aLocalX, dLocalX, -hw);
          if (dLocalZ > 0) testPlane(aLocalZ, dLocalZ, hl);
          else if (dLocalZ < 0) testPlane(aLocalZ, dLocalZ, -hl);
          if (dLocalY > 0) testPlane(anchor.y, dLocalY, floorMaxY);
          else if (dLocalY < 0) testPlane(anchor.y, dLocalY, floorMinY);

          if (tMinHit < effectiveDistance) {
            const safeDist = Math.max(0.55, tMinHit - 0.08);
            this._tpIdeal.copy(anchor).addScaledVector(this._tpRayDir, safeDist);
            effectiveDistance = safeDist;
            hitWall = true;
          }
        }
      }

      // 2. 3D Building & Interior Partition Raycast (forward + reverse check catches single-sided walls cleanly)
      if (
        this.buildingManager?.masterGroup &&
        this.buildingManager.masterGroup.children.length > 0 &&
        effectiveDistance > 0.4
      ) {
        this.horizontalRaycaster.set(anchor, this._tpRayDir);
        this.horizontalRaycaster.far = effectiveDistance;
        const nearbyBlds = this.filterNearbyRayTargets(
          this.buildingManager.masterGroup.children,
          anchor,
          effectiveDistance + 1.5,
          this._nearbyTargetsScratch,
          this.horizontalRaycaster.ray
        );
        if (nearbyBlds.length > 0) {
          const hits = this.horizontalRaycaster.intersectObjects(nearbyBlds, true);
          for (const hit of hits) {
            if (hit.object.userData?.isNoCollision) continue;
            if (hit.distance > 0.25 && hit.distance < effectiveDistance) {
              const safeDist = Math.max(0.55, hit.distance - 0.28);
              this._tpIdeal.copy(anchor).addScaledVector(this._tpRayDir, safeDist);
              effectiveDistance = safeDist;
              hitWall = true;
              break;
            }
          }
          // Reverse raycast (_tpIdeal -> anchor) catches FrontSide backfaces of exterior walls / partitions!
          if (!hitWall && effectiveDistance > 0.6) {
            const revDir = this._scratchCamDir.copy(this._tpRayDir).negate();
            this.horizontalRaycaster.set(this._tpIdeal, revDir);
            this.horizontalRaycaster.far = effectiveDistance - 0.25;
            const revHits = this.horizontalRaycaster.intersectObjects(nearbyBlds, true);
            let farthestRevDist = -1;
            for (const hit of revHits) {
              if (hit.object.userData?.isNoCollision) continue;
              if (hit.distance > 0.02 && hit.distance < effectiveDistance - 0.25) {
                if (hit.distance > farthestRevDist) farthestRevDist = hit.distance;
              }
            }
            if (farthestRevDist > 0) {
              const wallDistFromAnchor = effectiveDistance - farthestRevDist;
              const safeDist = Math.max(0.55, wallDistFromAnchor - 0.28);
              this._tpIdeal.copy(anchor).addScaledVector(this._tpRayDir, safeDist);
              effectiveDistance = safeDist;
              hitWall = true;
            }
          }
        }
      }
    }

    outPos.copy(this._tpIdeal);
    return { hitWall, effectiveDistance };
  }

  private updateAvatarAndThirdPersonCamera(
    animMode: 'idle' | 'walk' | 'run' | 'sit' | 'drive',
    speedMps: number,
    dt: number,
    footGroundY: number,
    headingYaw: number
  ): void {
    const avatar = this.ensurePlayerAvatar();
    if (avatar) {
      avatar.setVisible(true);
      this._tpFootPos.set(this.position.x, footGroundY, this.position.z);
      avatar.updateAnimation(animMode, speedMps, dt, this._tpFootPos, headingYaw, this.yaw, this.pitch);
    }

    const anchorHeight = animMode === 'sit' ? 1.12 : 1.52;
    this._tpAnchor.set(this.position.x, footGroundY + anchorHeight, this.position.z);
    const targetDist = animMode === 'sit' ? 2.85 : this.thirdPersonDistanceM;
    const shoulder = animMode === 'sit' ? 0.35 : this.thirdPersonShoulderOffsetM;
    const idealOut = new THREE.Vector3();
    this.computeThirdPersonCameraPos(this._tpAnchor, this.yaw, this.pitch, idealOut, targetDist, shoulder);

    if (!this.thirdPersonCamInitialized || this.thirdPersonCamPos.distanceToSquared(idealOut) > 64) {
      this.thirdPersonCamPos.copy(idealOut);
      this.thirdPersonCamInitialized = true;
    } else {
      const lam = 16.0;
      this.thirdPersonCamPos.x = THREE.MathUtils.damp(this.thirdPersonCamPos.x, idealOut.x, lam, dt);
      this.thirdPersonCamPos.y = THREE.MathUtils.damp(this.thirdPersonCamPos.y, idealOut.y, lam, dt);
      this.thirdPersonCamPos.z = THREE.MathUtils.damp(this.thirdPersonCamPos.z, idealOut.z, lam, dt);
    }

    this.camera.position.copy(this.thirdPersonCamPos);
    const lookFwd = 6.0;
    this._scratchLookTarget.set(
      this._tpAnchor.x + Math.sin(this.yaw) * Math.cos(this.pitch) * lookFwd,
      this._tpAnchor.y + Math.sin(this.pitch) * lookFwd,
      this._tpAnchor.z + Math.cos(this.yaw) * Math.cos(this.pitch) * lookFwd
    );
    this.camera.lookAt(this._scratchLookTarget);
  }

  // ===== BRT TRANS-NUSANTARA BUS BOARDING ([F] AT HALTE) =====

  public boardNearestBrtBus(maxRadiusM: number = 11.5): boolean {
    const brt = this.engine?.brtTransitManager;
    if (!brt || !brt.enabled) return false;
    const bus = brt.findNearestBoardableBus(this.position, maxRadiusM);
    if (!bus) return false;
    return this.boardBrtBus(bus.id);
  }

  public boardBrtBus(busId: string): boolean {
    const brt = this.engine?.brtTransitManager;
    if (!brt || !brt.enabled) return false;
    const bus = brt.getBusById(busId);
    if (!bus) return false;
    if (this.isDrivingMode) this.exitVehicle(false);
    if (this.isRidingTrain) this.exitTrain();
    if (this.isSeated) this.standUp();
    if (this.playerAvatar) this.playerAvatar.setVisible(false);

    this.isRidingBrtBus = true;
    this.activeBrtBusId = bus.id;
    this.activeBrtBusLabel = bus.lineName;
    this.nearbyBrtBusId = null;
    this.nearbyBrtBusLabel = null;
    this.reticleActionLabel = null;
    this.updateRidingBrtBus();
    try {
      proceduralAudio.playPlacementChord();
    } catch {}
    this.emitState();
    return true;
  }

  public exitBrtBus(): boolean {
    if (!this.isRidingBrtBus) return false;
    const brt = this.engine?.brtTransitManager;
    const disembark =
      brt && this.activeBrtBusId
        ? brt.getSafeDisembarkPosition(this.activeBrtBusId)
        : this.position.clone();

    this.isRidingBrtBus = false;
    this.activeBrtBusId = null;
    this.activeBrtBusLabel = null;
    this.brtBusSpeedKmh = 0;
    this.brtBusActiveStopName = null;
    this.position.set(disembark.x, disembark.y + 1.65, disembark.z);
    this.camera.position.copy(this.position);
    this.velocityY = 0;
    this.currentVelocityX = 0;
    this.currentVelocityZ = 0;
    this.thirdPersonCamInitialized = false;
    try {
      proceduralAudio.playClick();
    } catch {}
    this.emitState();
    return true;
  }

  private updateRidingBrtBus(): void {
    const brt = this.engine?.brtTransitManager;
    if (!brt || !brt.enabled || !this.activeBrtBusId) {
      this.exitBrtBus();
      return;
    }
    const camMode = this.perspectiveMode === 'third_person' ? 'chase' : 'cabin';
    const pose = brt.getBusCameraPose(this.activeBrtBusId, camMode);
    if (!pose) {
      this.exitBrtBus();
      return;
    }
    this.position.copy(pose.position);
    this.camera.position.copy(pose.position);
    this.camera.lookAt(pose.lookAt);
    this.yaw = pose.headingYaw;
    this.brtBusSpeedKmh = pose.speedKmh;
    this.brtBusActiveStopName = pose.activeStopName;
    this.activeBrtBusLabel = pose.lineName;
    this.emitState();
  }

  public toggleVehicleHeadlightManual(): boolean {
    if (!this.isDrivingMode) return false;
    const currentlyOn = this.manualHeadlightOverride ?? this.shouldVehicleHeadlightBeOn();
    this.manualHeadlightOverride = !currentlyOn;
    this.updateVehicleHeadlight();
    this.activeVehiclePhysics.applyToVisual(this.activeVehicleVisual, this.isVehicleHeadlightOn);
    try {
      proceduralAudio.playClick();
    } catch { }
    this.emitState();
    return this.isVehicleHeadlightOn;
  }

  public boardNearestTrain(maxRadiusM: number = 22.0): boolean {
    const rail = this.engine?.railTransitSystem;
    if (!rail || !rail.enabled) return false;
    const found = rail.findNearestBoardableTrain(this.position, maxRadiusM);
    if (!found) return false;
    return this.boardTrain(found.train.id);
  }

  public boardTrain(trainId: string): boolean {
    const rail = this.engine?.railTransitSystem;
    if (!rail || !rail.enabled) return false;
    const tr = rail.getTrainById(trainId);
    if (!tr) return false;
    if (this.isDrivingMode) {
      this.exitVehicle(false);
    }
    if (this.isSeated) {
      this.standUp();
    }
    this.isRidingTrain = true;
    this.activeTrainId = tr.id;
    this.activeTrainLabel = tr.name;
    this.trainFreelookYaw = 0;
    this.trainFreelookPitch = 0;
    this.updateRidingTrain();
    try {
      proceduralAudio.playPlacementChord();
    } catch {}
    this.emitState();
    return true;
  }

  public exitTrain(): boolean {
    if (!this.isRidingTrain) return false;
    const rail = this.engine?.railTransitSystem;
    const disembark =
      rail && this.activeTrainId
        ? rail.getSafeDisembarkPosition(this.activeTrainId)
        : this.position.clone();

    this.isRidingTrain = false;
    this.activeTrainId = null;
    this.activeTrainLabel = null;
    this.trainSpeedKmh = 0;
    this.trainActiveStationName = null;
    this.position.set(disembark.x, disembark.y + 1.65, disembark.z);
    this.camera.position.copy(this.position);
    this.velocityY = 0;
    this.currentVelocityX = 0;
    this.currentVelocityZ = 0;
    try {
      proceduralAudio.playClick();
    } catch {}
    this.emitState();
    return true;
  }

  private updateRidingTrain(): void {
    const rail = this.engine?.railTransitSystem;
    if (!rail || !rail.enabled || !this.activeTrainId) {
      this.exitTrain();
      return;
    }
    const pose = rail.getTrainCameraPose(this.activeTrainId, 'cabin');
    if (!pose) {
      this.exitTrain();
      return;
    }
    this.position.copy(pose.position);
    this.camera.position.copy(pose.position);
    this.yaw = pose.headingYaw + Math.PI + this.trainFreelookYaw;
    this.pitch = this.trainFreelookPitch;
    this.camera.rotation.order = 'YXZ';
    this.camera.rotation.set(this.pitch, this.yaw, 0);
    const prevSpeed = this.trainSpeedKmh;
    const prevStation = this.trainActiveStationName;
    const prevLabel = this.activeTrainLabel;
    this.trainSpeedKmh = pose.speedKmh;
    this.trainActiveStationName = pose.stationName;
    this.activeTrainLabel = pose.trainName;
    if (
      this.trainSpeedKmh !== prevSpeed ||
      this.trainActiveStationName !== prevStation ||
      this.activeTrainLabel !== prevLabel
    ) {
      this.emitState();
    }
  }

  public startVehicleHorn(): void {
    if (!this.isDrivingMode) return;
    this.isVehicleHornActive = true;
    this.isVehicleHornHeld = true;
    this.hornPulseTimer = 0.28;
    const isScooter = isScooterArchetype(this.activeVehiclePhysics.archetype);
    try {
      proceduralAudio.startVehicleHorn(isScooter);
      // Preserves spy compatibility while remaining a strict no-op when hornActive is already true
      proceduralAudio.playVehicleHorn(isScooter);
    } catch { }
    this.emitState();
  }

  public stopVehicleHorn(): void {
    const wasActive = this.isVehicleHornActive || this.isVehicleHornHeld;
    this.isVehicleHornActive = false;
    this.isVehicleHornHeld = false;
    this.hornPulseTimer = 0;
    try {
      proceduralAudio.stopVehicleHorn();
    } catch { }
    if (wasActive) this.emitState();
  }

  public honkVehicleHorn(): void {
    if (!this.isDrivingMode) return;
    this.isVehicleHornActive = true;
    this.isVehicleHornHeld = false;
    this.hornPulseTimer = 0.30;
    const isScooter = isScooterArchetype(this.activeVehiclePhysics.archetype);
    try {
      proceduralAudio.playVehicleHorn(isScooter);
    } catch { }
    this.emitState();
  }

  private sampleDriveGroundY(
    x: number,
    z: number,
    referenceY: number = this.activeVehiclePhysics.position.y
  ): number {
    // Primary: Single Source of Truth multi-layer analytical surface elevation (NEVER snaps onto poles/trees/arches!)
    const roadMgr =
      (this.engine as any)?.roadManager ??
      (this.buildingManager as any)?.roadManager ??
      null;
    if (roadMgr && typeof roadMgr.getRoadSurfaceInfoAt === 'function') {
      const info = roadMgr.getRoadSurfaceInfoAt(x, z, undefined, referenceY);
      if (info && (info.inJunction || info.inCulDeSacAsphalt || info.sample.distance <= info.sample.asphaltHalfWidth + 1.25)) {
        if (Math.abs(info.asphaltY - referenceY) <= 2.6) {
          return info.asphaltY;
        }
      }
      if (info && info.sample.distance <= info.sample.corridorHalfWidth + 0.85) {
        if (Math.abs(info.sidewalkY - referenceY) <= 2.6) {
          return info.sidewalkY;
        }
      }
    }
    if (this.terrain && typeof this.terrain.getExactGroundSupportY === 'function') {
      const rawTerr = this.terrain.getHeightAt(x, z);
      const designTerr = this.terrain.getDesignSurfaceHeightAt(x, z);
      // Outside paved roads, follow exact natural terrain / lot pad surface
      return Math.max(rawTerr, designTerr);
    }
    return this.terrain ? this.terrain.getHeightAt(x, z) : 0;
  }

  private isPointClearOfBuildingWalls(x: number, z: number, margin: number): boolean {
    if (!this.buildingManager || !this.buildingManager.buildings) return true;
    for (const bld of this.buildingManager.buildings.values()) {
      const dx = x - bld.position.x;
      const dz = z - bld.position.z;
      const maxSpan = Math.max(bld.width || 12, bld.length || 12) + margin + 2.0;
      if (Math.abs(dx) > maxSpan || Math.abs(dz) > maxSpan) continue;
      const rot = bld.rotationY || 0;
      const cos = Math.cos(rot);
      const sin = Math.sin(rot);
      const localX = dx * cos - dz * sin;
      const localZ = dx * sin + dz * cos;
      const hw = (bld.width || 10) * 0.5 + margin;
      const hl = (bld.length || 10) * 0.5 + margin;
      if (Math.abs(localX) < hw && Math.abs(localZ) < hl) {
        return false;
      }
    }
    return true;
  }

  private canVehicleMoveTo(
    fromX: number,
    fromZ: number,
    toX: number,
    toZ: number,
    halfW: number,
    halfL: number,
    yaw: number
  ): boolean {
    const segDx = toX - fromX;
    const segDz = toZ - fromZ;
    const segDist = Math.hypot(segDx, segDz);
    const sweepSteps = Math.max(1, Math.min(16, Math.ceil(segDist / 0.30)));

    const fwdX = Math.sin(yaw);
    const fwdZ = Math.cos(yaw);
    const leftX = Math.cos(yaw);
    const leftZ = -Math.sin(yaw);

    for (let stepIdx = 1; stepIdx <= sweepSteps; stepIdx++) {
      const t = stepIdx / sweepSteps;
      const cx = fromX + segDx * t;
      const cz = fromZ + segDz * t;

      // Never allow driving out into deep unbridged ocean/lake water even while X-Ray walkthrough is enabled!
      if (this.isDeepUnbridgedWater(cx, cz)) return false;
      if (this.fpGhostWalkXRay) continue;

      // Sample 4 corners + front/rear bumpers + center against building OBBs at every swept CCD slice
      const samples: Array<[number, number]> = [
        [cx, cz],
        [cx + fwdX * halfL + leftX * halfW, cz + fwdZ * halfL + leftZ * halfW],
        [cx + fwdX * halfL - leftX * halfW, cz + fwdZ * halfL - leftZ * halfW],
        [cx - fwdX * halfL + leftX * halfW, cz - fwdZ * halfL + leftZ * halfW],
        [cx - fwdX * halfL - leftX * halfW, cz - fwdZ * halfL - leftZ * halfW],
        [cx + fwdX * halfL, cz + fwdZ * halfL],
        [cx - fwdX * halfL, cz - fwdZ * halfL],
      ];
      for (const [sx, sz] of samples) {
        if (!this.isPointClearOfBuildingWalls(sx, sz, 0.25)) {
          return false;
        }
      }
    }
    return true;
  }

  /**
   * Resolves wall anti-clipping for the 3rd-person chase camera using multi-probe frustum margin
   * raycasting + analytical building OBB sweep along the camera arm. Mutates `idealPos` in-place
   * when obstructed so the chase camera never penetrates building walls.
   */
  private resolveChaseCameraObstruction(
    carPos: THREE.Vector3,
    idealPos: THREE.Vector3
  ): { obstructed: boolean; resolvedDist: number; targetDist: number } {
    if (this.fpGhostWalkXRay) {
      return { obstructed: false, resolvedDist: 0, targetDist: 0 };
    }
    this._scratchCamOrigin.set(carPos.x, carPos.y + 1.35, carPos.z);
    this._scratchCamDir.subVectors(idealPos, this._scratchCamOrigin);
    const targetDist = this._scratchCamDir.length();
    if (targetDist <= 0.5) {
      return { obstructed: false, resolvedDist: targetDist, targetDist };
    }

    this._scratchCamDir.multiplyScalar(1 / targetDist);
    let resolvedDist = targetDist;

    // 1. Multi-probe mesh raycast (center + 4 near-plane margin offsets)
    if (this.buildingManager?.masterGroup && this.buildingManager.masterGroup.children.length > 0) {
      this._scratchShakeRight.crossVectors(this._scratchCamDir, this._scratchUpDir);
      if (this._scratchShakeRight.lengthSq() > 1e-6) {
        this._scratchShakeRight.normalize();
      } else {
        this._scratchShakeRight.set(1, 0, 0);
      }
      this._scratchShakeUp.crossVectors(this._scratchShakeRight, this._scratchCamDir).normalize();

      const probeOffsets: Array<[number, number]> = [
        [0, 0],
        [0.30, 0],
        [-0.30, 0],
        [0, 0.24],
        [0, -0.18],
      ];
      this.horizontalRaycaster.set(this._scratchCamOrigin, this._scratchCamDir);
      this.horizontalRaycaster.far = targetDist;
      const nearbyBlds = this.filterNearbyRayTargets(
        this.buildingManager.masterGroup.children,
        this._scratchCamOrigin,
        targetDist + 2.5,
        this._nearbyTargetsScratch,
        this.horizontalRaycaster.ray
      );
      if (nearbyBlds.length > 0) {
        for (const [ox, oy] of probeOffsets) {
          this._scratchProbeOrigin
            .copy(this._scratchCamOrigin)
            .addScaledVector(this._scratchShakeRight, ox)
            .addScaledVector(this._scratchShakeUp, oy);
          this._scratchProbeTarget
            .copy(idealPos)
            .addScaledVector(this._scratchShakeRight, ox)
            .addScaledVector(this._scratchShakeUp, oy);
          this._scratchProbeDir.subVectors(this._scratchProbeTarget, this._scratchProbeOrigin);
          const probeLen = this._scratchProbeDir.length();
          if (probeLen < 0.4) continue;
          this._scratchProbeDir.multiplyScalar(1 / probeLen);
          this.horizontalRaycaster.set(this._scratchProbeOrigin, this._scratchProbeDir);
          this.horizontalRaycaster.far = Math.min(resolvedDist, probeLen);
          const hits = this.horizontalRaycaster.intersectObjects(nearbyBlds, true);
          for (const hit of hits) {
            if (!hit.object.userData?.isPlayerVehicle && hit.distance > 0.65 && hit.distance < resolvedDist) {
              resolvedDist = Math.max(1.15, hit.distance - 0.38);
              break;
            }
          }
        }
      }
    }

    // 2. Analytical building OBB sweep along camera arm (guarantees zero wall clipping even without ray triangles)
    if (this.buildingManager?.buildings && this.buildingManager.buildings.size > 0) {
      const sweepSamples = 16;
      for (let s = 1; s <= sweepSamples; s++) {
        const frac = s / sweepSamples;
        const d = resolvedDist * frac;
        const px = this._scratchCamOrigin.x + this._scratchCamDir.x * d;
        const pz = this._scratchCamOrigin.z + this._scratchCamDir.z * d;
        if (!this.isPointClearOfBuildingWalls(px, pz, 0.42)) {
          resolvedDist = Math.max(1.15, resolvedDist * ((s - 1) / sweepSamples) - 0.25);
          break;
        }
      }
    }

    const obstructed = resolvedDist < targetDist - 1e-3;
    if (obstructed) {
      idealPos.copy(this._scratchCamOrigin).addScaledVector(this._scratchCamDir, resolvedDist);
    }
    return { obstructed, resolvedDist, targetDist };
  }

  private updateDriving(dt: number): void {
    const blockedByUi = this.isDrawerOpen || this.isPhotoModeOpen;
    const throttle = !blockedByUi && (this.keysDown.has('KeyW') || this.keysDown.has('ArrowUp')) ? 1 : 0;
    const brakeReverse = !blockedByUi && (this.keysDown.has('KeyS') || this.keysDown.has('ArrowDown')) ? 1 : 0;
    let steer = 0;
    if (!blockedByUi) {
      if (this.keysDown.has('KeyA') || this.keysDown.has('ArrowLeft')) steer += 1;
      if (this.keysDown.has('KeyD') || this.keysDown.has('ArrowRight')) steer -= 1;
    }
    const boost = !blockedByUi && (this.keysDown.has('ShiftLeft') || this.keysDown.has('ShiftRight'));
    const handbrake = !blockedByUi && this.keysDown.has('Space');

    const traffic = this.engine?.ambientTrafficSystem;
    const floodSys = this.engine?.floodSimulationSystem;
    const roadMgr =
      (this.engine as any)?.roadManager ??
      (this.buildingManager as any)?.roadManager ??
      null;
    this.activeVehiclePhysics.step(
      dt,
      { throttle, brakeReverse, steer, boost, handbrake },
      {
        sampleGroundY: (x, z) => this.sampleDriveGroundY(x, z, this.activeVehiclePhysics.position.y),
        canMoveTo: (fx, fz, tx, tz, hw, hl, yaw) =>
          this.canVehicleMoveTo(fx, fz, tx, tz, hw, hl, yaw),
        checkTrafficBump: traffic
          ? (x, z) => {
              this._scratchAimDir.set(x, this.activeVehiclePhysics.position.y, z);
              return traffic.checkCollisionWithVehicles(this._scratchAimDir, 2.35);
            }
          : undefined,
        sampleFloodDepth: floodSys ? (x, z) => floodSys.getWaterDepthAt(x, z) : undefined,
        resolveParapetCollision:
          roadMgr && typeof roadMgr.resolveElevatedParapetCollision === 'function'
            ? (x, z, y, hw) => roadMgr.resolveElevatedParapetCollision(x, z, y, hw)
            : undefined,
      }
    );

    // Maintain horn pulse indicator for one-shot taps while keeping continuous hold active for [G]/[E]/HUD hold
    if (
      this.hornPulseTimer > 0 &&
      !this.isVehicleHornHeld &&
      !this.keysDown.has('KeyG') &&
      !this.keysDown.has('KeyE')
    ) {
      this.hornPulseTimer = Math.max(0, this.hornPulseTimer - dt);
      if (this.hornPulseTimer === 0) {
        this.isVehicleHornActive = false;
      }
    }

    // Smooth Dynamic Speed-Reactive FOV (60° -> 72° with speed, converging cleanly to exact 60° at any refresh rate)
    if (!this.isPhotoModeOpen && this.camera) {
      if (!this.hasCapturedDrivingFov) {
        this.baselineDrivingFov = this.camera.fov;
        this.hasCapturedDrivingFov = true;
      }
      const dSpec = this.activeVehiclePhysics.getSpec();
      const speedNorm = THREE.MathUtils.clamp(
        Math.abs(this.activeVehiclePhysics.forwardSpeed) / Math.max(8, dSpec.boostSpeed),
        0,
        1
      );
      const targetFov = THREE.MathUtils.lerp(
        FirstPersonController.DRIVING_REST_FOV,
        FirstPersonController.DRIVING_MAX_FOV,
        speedNorm
      );
      let nextFov = THREE.MathUtils.damp(this.camera.fov, targetFov, 6.2, dt);
      if (Math.abs(targetFov - nextFov) <= 0.025) {
        nextFov = targetFov;
      }
      if (Math.abs(nextFov - this.camera.fov) > 1e-4) {
        this.camera.fov = nextFov;
        this.camera.updateProjectionMatrix();
      }
    }

    // Wet-road / flood-water tire spray droplets + 3D water splash bursts + handbrake drift skidmarks
    this.updateTireSpray(dt);
    const vehicleFloodDepthNow = this.activeVehiclePhysics.currentFloodDepthM;
    const vehicleAbsSpeed = Math.abs(this.activeVehiclePhysics.forwardSpeed);
    if (vehicleFloodDepthNow > 0.035 && vehicleAbsSpeed > 1.5) {
      const bSpec = ProceduralVehicleBuilder.getArchetype(this.activeVehiclePhysics.archetype).spec;
      this.engine?.splashParticlePool?.emitVehicleSplash(
        this.activeVehiclePhysics.position.x,
        this.activeVehiclePhysics.position.y,
        this.activeVehiclePhysics.position.z,
        this.activeVehiclePhysics.headingYaw,
        this.activeVehiclePhysics.forwardSpeed,
        vehicleFloodDepthNow,
        bSpec.width * 0.48,
        bSpec.length * 0.44
      );
      proceduralAudio.playWaterSplash(
        THREE.MathUtils.clamp(0.4 + vehicleFloodDepthNow * 1.3 + vehicleAbsSpeed * 0.02, 0.4, 1.0),
        'tire'
      );
    }
    this.updateDriftEffects(dt);

    // Use frame-interpolated pose in lockstep with applyToVisual() so 90/144Hz cameras have zero 60Hz judder
    const { position: carPos, headingYaw: renderYaw } =
      this.activeVehiclePhysics.getInterpolatedPose(this._scratchInterpCarPos);
    this.yaw = renderYaw;
    this.position.set(carPos.x, carPos.y + 1.42, carPos.z);
    this.smoothedCameraY = this.position.y;
    const fwdX = Math.sin(renderYaw);
    const fwdZ = Math.cos(renderYaw);
    this.currentVelocityX = fwdX * this.activeVehiclePhysics.forwardSpeed;
    this.currentVelocityZ = fwdZ * this.activeVehiclePhysics.forwardSpeed;
    this.isGrounded = true;

    if (traffic) {
      const bodySpec = ProceduralVehicleBuilder.getArchetype(this.activeVehiclePhysics.archetype).spec;
      this.lastVehicleObstacleSyncPos.copy(this.activeVehiclePhysics.position);
      this._scratchCamDir.set(fwdX, 0, fwdZ);
      traffic.setPlayerVehicleObstacle({
        position: this.activeVehiclePhysics.position,
        forward: this._scratchCamDir,
        speed: this.activeVehiclePhysics.forwardSpeed,
        halfLength: bodySpec.length * 0.5,
        halfWidth: bodySpec.width * 0.5,
      });
    }

    this.updateVehicleHeadlight();
    this.activeVehiclePhysics.applyToVisual(this.activeVehicleVisual, this.isVehicleHeadlightOn);

    // Update Chase vs Hood camera
    const driveSpec = this.activeVehiclePhysics.getSpec();
    if (this.activeVehiclePhysics.cameraMode === 'chase') {
      const camYaw = renderYaw + this.activeVehiclePhysics.chaseOrbitYawOffset;
      const camPitch = this.activeVehiclePhysics.chaseOrbitPitch;
      const speedPullback = THREE.MathUtils.clamp(
        Math.abs(this.activeVehiclePhysics.forwardSpeed) * 0.045,
        0,
        1.15
      );
      const dist = driveSpec.chaseDist + speedPullback;
      const horizDist = dist * Math.cos(camPitch);
      const vertHeight = driveSpec.chaseHeight + Math.sin(camPitch) * 2.5;

      this._scratchChaseIdeal.set(
        carPos.x - Math.sin(camYaw) * horizDist,
        carPos.y + vertHeight,
        carPos.z - Math.cos(camYaw) * horizDist
      );

      // Camera ground clamp
      const groundUnderCam = this.sampleDriveGroundY(
        this._scratchChaseIdeal.x,
        this._scratchChaseIdeal.z,
        carPos.y
      );
      if (this._scratchChaseIdeal.y < groundUnderCam + 0.85) {
        this._scratchChaseIdeal.y = groundUnderCam + 0.85;
      }

      // Camera wall anti-clipping (snap INWARD immediately when obstructed, spring smoothly OUT when clear)
      const { obstructed } = this.resolveChaseCameraObstruction(carPos, this._scratchChaseIdeal);

      if (
        obstructed ||
        this.drivingCameraPos.distanceToSquared(this._scratchChaseIdeal) > 2500 ||
        (!this.fpGhostWalkXRay && !this.isPointClearOfBuildingWalls(this.drivingCameraPos.x, this.drivingCameraPos.z, 0.36))
      ) {
        this.drivingCameraPos.copy(this._scratchChaseIdeal);
        this.drivingCameraVel.set(0, 0, 0);
      } else {
        smoothDampVec3(this.drivingCameraPos, this._scratchChaseIdeal, this.drivingCameraVel, 0.11, dt);
        if (!this.fpGhostWalkXRay && !this.isPointClearOfBuildingWalls(this.drivingCameraPos.x, this.drivingCameraPos.z, 0.34)) {
          this.drivingCameraPos.copy(this._scratchChaseIdeal);
          this.drivingCameraVel.set(0, 0, 0);
        }
      }

      // Gentle turn & drift look-ahead eased cleanly so direction flips never whip
      const leftX = Math.cos(renderYaw);
      const leftZ = -Math.sin(renderYaw);
      const speedLeadFactor = THREE.MathUtils.clamp(Math.abs(this.activeVehiclePhysics.forwardSpeed) / 18.0, 0, 1);
      const lateralLead =
        (this.activeVehiclePhysics.steerInputSmoothed * 1.45 + this.activeVehiclePhysics.driftSlipAngle * 3.6) *
        speedLeadFactor;
      const forwardLead = 2.4 + speedLeadFactor * 2.4;
      const dampedPitchY = Math.sin(this.activeVehiclePhysics.smoothedCameraPitch) * 2.4;
      const leadLerp = 1.0 - Math.exp(-7.5 * Math.max(0, dt));
      this.chaseLookAheadOffset.x = THREE.MathUtils.lerp(
        this.chaseLookAheadOffset.x,
        fwdX * forwardLead + leftX * lateralLead,
        leadLerp
      );
      this.chaseLookAheadOffset.y = THREE.MathUtils.lerp(
        this.chaseLookAheadOffset.y,
        1.32 + dampedPitchY,
        leadLerp
      );
      this.chaseLookAheadOffset.z = THREE.MathUtils.lerp(
        this.chaseLookAheadOffset.z,
        fwdZ * forwardLead + leftZ * lateralLead,
        leadLerp
      );

      // Apply smooth follow FIRST, then layer trauma-based micro-shake ON TOP (never pushing into walls)
      this.camera.position.copy(this.drivingCameraPos);
      this._scratchLookTarget.set(
        carPos.x + this.chaseLookAheadOffset.x,
        carPos.y + this.chaseLookAheadOffset.y,
        carPos.z + this.chaseLookAheadOffset.z
      );
      const shakeOff = this.activeVehiclePhysics.cameraShakeOffset;
      if (shakeOff.lengthSq() > 1e-8) {
        const shakeScale = obstructed ? 0.30 : 1.0;
        this._scratchShakeFwd.subVectors(this._scratchLookTarget, this.camera.position).normalize();
        this._scratchShakeRight.crossVectors(this._scratchShakeFwd, this._scratchUpDir);
        if (this._scratchShakeRight.lengthSq() > 1e-6) this._scratchShakeRight.normalize();
        this._scratchShakeUp.crossVectors(this._scratchShakeRight, this._scratchShakeFwd).normalize();
        const candX =
          this.camera.position.x +
          (this._scratchShakeRight.x * shakeOff.x +
            this._scratchShakeUp.x * shakeOff.y +
            this._scratchShakeFwd.x * shakeOff.z) *
            shakeScale;
        const candY =
          this.camera.position.y +
          (this._scratchShakeRight.y * shakeOff.x +
            this._scratchShakeUp.y * shakeOff.y +
            this._scratchShakeFwd.y * shakeOff.z) *
            shakeScale;
        const candZ =
          this.camera.position.z +
          (this._scratchShakeRight.z * shakeOff.x +
            this._scratchShakeUp.z * shakeOff.y +
            this._scratchShakeFwd.z * shakeOff.z) *
            shakeScale;
        if (this.fpGhostWalkXRay || this.isPointClearOfBuildingWalls(candX, candZ, 0.30)) {
          this.camera.position.set(candX, candY, candZ);
        }
      }
      this.camera.lookAt(this._scratchLookTarget);
      if (Math.abs(this.activeVehiclePhysics.cameraShakeRoll) > 1e-5) {
        this.camera.rotateZ(this.activeVehiclePhysics.cameraShakeRoll);
      }

      // Show customizable player avatar riding scooter or seated inside vehicle in 3rd-person chase cam
      const driverAvatar = this.ensurePlayerAvatar();
      if (driverAvatar) {
        const isScooter = isScooterArchetype(this.activeVehiclePhysics.archetype);
        driverAvatar.setVisible(true);
        const seatOffsetFwd = isScooter ? -0.18 : -0.05;
        const seatOffsetSide = isScooter ? 0.0 : -0.32;
        const seatBaseY = isScooter ? carPos.y + 0.24 : carPos.y + 0.14;
        const rightX = -Math.cos(renderYaw);
        const rightZ = Math.sin(renderYaw);
        this._tpFootPos.set(
          carPos.x + fwdX * seatOffsetFwd + rightX * seatOffsetSide,
          seatBaseY,
          carPos.z + fwdZ * seatOffsetFwd + rightZ * seatOffsetSide
        );
        driverAvatar.updateAnimation(
          'drive',
          Math.abs(this.activeVehiclePhysics.forwardSpeed),
          dt,
          this._tpFootPos,
          renderYaw,
          renderYaw,
          0
        );
      }
    } else {
      if (this.playerAvatar) this.playerAvatar.setVisible(false);
      const lookYaw = renderYaw + this.activeVehiclePhysics.chaseOrbitYawOffset;
      const lookPitch =
        -this.activeVehiclePhysics.chaseOrbitPitch * 0.65 +
        this.activeVehiclePhysics.smoothedCameraPitch * 0.85;
      const shakeOff = this.activeVehiclePhysics.cameraShakeOffset;
      this.camera.position.set(
        carPos.x + fwdX * driveSpec.hoodEyeZ + shakeOff.x * 0.35,
        carPos.y + driveSpec.hoodEyeY + this.activeVehiclePhysics.suspensionHeave * 0.55 + shakeOff.y * 0.45,
        carPos.z + fwdZ * driveSpec.hoodEyeZ + shakeOff.z * 0.35
      );
      this._scratchLookTarget.set(
        this.camera.position.x + Math.sin(lookYaw) * Math.cos(lookPitch),
        this.camera.position.y + Math.sin(lookPitch),
        this.camera.position.z + Math.cos(lookYaw) * Math.cos(lookPitch)
      );
      this.camera.lookAt(this._scratchLookTarget);
      if (Math.abs(this.activeVehiclePhysics.cameraShakeRoll) > 1e-5) {
        this.camera.rotateZ(this.activeVehiclePhysics.cameraShakeRoll * 0.6);
      }
    }

    if (this.fpGhostWalkXRay && this.buildingManager && typeof this.buildingManager.updateXRayMode === 'function') {
      const now = typeof performance !== 'undefined' ? performance.now() : Date.now();
      const movedSq =
        (this.position.x - this.lastXRaySyncPos.x) ** 2 +
        (this.position.z - this.lastXRaySyncPos.z) ** 2;
      if (now - this.lastXRaySyncTime >= 150 && movedSq >= 2.25) {
        this.lastXRaySyncTime = now;
        this.lastXRaySyncPos.copy(this.position);
        this.buildingManager.updateXRayMode(true, this.position, 35.0);
      }
    }

    this.reticleActionLabel = null;
    this.emitState();
  }

  private ensureDriftPools(): void {
    const activeScene = this.resolveAttachedScene();
    if (!activeScene) return;
    if (!this.skidmarkPool) {
      this.skidmarkPool = new SkidmarkPool(activeScene, 320);
    }
    if (!this.tireSmokePool) {
      this.tireSmokePool = new TireSmokePool(activeScene, 96);
    }
  }

  private updateDriftEffects(dt: number): void {
    const isScooter = isScooterArchetype(this.activeVehiclePhysics.archetype);
    const intensity = this.activeVehiclePhysics.isDrifting ? this.activeVehiclePhysics.driftIntensity : 0;
    try {
      proceduralAudio.updateTireScreech(intensity, isScooter);
    } catch { }

    if (this.activeVehiclePhysics.isDrifting) {
      this.ensureDriftPools();
      this.skidmarkPool?.emitForVehicle(
        this.activeVehiclePhysics,
        (x, z) => this.sampleDriveGroundY(x, z, this.activeVehiclePhysics.position.y),
        dt
      );
    }
    if (this.tireSmokePool) {
      this.tireSmokePool.update(this.activeVehiclePhysics, dt);
    }
  }

  private ensureTireSprayPool(): void {
    const activeScene = this.engine?.scene;
    if (this.tireSprayMesh || !activeScene) return;
    const cap = 48;
    this.tireSprayGeo = new THREE.SphereGeometry(0.11, 5, 4);
    this.tireSprayMat = new THREE.MeshBasicMaterial({
      color: 0xdbf2fc,
      transparent: true,
      opacity: 0.45,
      depthWrite: false,
    });
    this.tireSprayMesh = new THREE.InstancedMesh(this.tireSprayGeo, this.tireSprayMat, cap);
    this.tireSprayMesh.name = 'VehicleTireSprayPool';
    this.tireSprayMesh.frustumCulled = false;
    this.tireSprayMesh.count = 0;
    activeScene.add(this.tireSprayMesh);
    this.tireSprayParticles = Array.from({ length: cap }, () => ({
      active: false,
      age: 0,
      life: 0.42,
      pos: new THREE.Vector3(),
      vel: new THREE.Vector3(),
    }));
  }

  private clearTireSpray(): void {
    if (this.tireSprayMesh) this.tireSprayMesh.count = 0;
    for (let i = 0; i < this.tireSprayParticles.length; i++) {
      this.tireSprayParticles[i].active = false;
    }
  }

  private updateTireSpray(dt: number): void {
    const wetness = this.engine?.weatherSystem?.wetnessFactor ?? 0;
    const floodDepth = this.activeVehiclePhysics.currentFloodDepthM;
    const speed = Math.abs(this.activeVehiclePhysics.forwardSpeed);
    const shouldEmit = speed > 4.5 && (wetness > 0.25 || floodDepth > 0.04);

    if (!this.tireSprayMesh) {
      if (!shouldEmit) return;
      this.ensureTireSprayPool();
    }
    if (!this.tireSprayMesh) return;

    if (shouldEmit) {
      this.tireSprayEmitAccum += dt;
      const emitStep = floodDepth > 0.05 ? 0.025 : 0.045;
      while (this.tireSprayEmitAccum >= emitStep) {
        this.tireSprayEmitAccum -= emitStep;
        const bodySpec = ProceduralVehicleBuilder.getArchetype(this.activeVehiclePhysics.archetype).spec;
        const fwdX = Math.sin(this.yaw);
        const fwdZ = Math.cos(this.yaw);
        const rightX = -fwdZ;
        const rightZ = fwdX;
        const rearDist = bodySpec.length * 0.34;
        const sideDist = bodySpec.width * 0.42;
        for (const side of [-1, 1]) {
          const p = this.tireSprayParticles[this.tireSprayCursor];
          this.tireSprayCursor = (this.tireSprayCursor + 1) % this.tireSprayParticles.length;
          p.active = true;
          p.age = 0;
          p.life = floodDepth > 0.05 ? 0.48 : 0.36;
          p.pos.set(
            this.activeVehiclePhysics.position.x - fwdX * rearDist + rightX * side * sideDist,
            this.activeVehiclePhysics.position.y + 0.14,
            this.activeVehiclePhysics.position.z - fwdZ * rearDist + rightZ * side * sideDist
          );
          p.vel.set(
            -fwdX * (1.2 + speed * 0.12) + rightX * side * (0.9 + floodDepth * 2.2),
            1.4 + Math.min(2.2, speed * 0.08 + floodDepth * 3.0),
            -fwdZ * (1.2 + speed * 0.12) + rightZ * side * (0.9 + floodDepth * 2.2)
          );
        }
      }
    }

    let visibleCount = 0;
    for (let i = 0; i < this.tireSprayParticles.length; i++) {
      const p = this.tireSprayParticles[i];
      if (!p.active) continue;
      p.age += dt;
      if (p.age >= p.life) {
        p.active = false;
        continue;
      }
      p.vel.y -= 7.8 * dt;
      p.pos.addScaledVector(p.vel, dt);
      const t = p.age / p.life;
      const sc = THREE.MathUtils.lerp(0.65, 1.85, t) * (1.0 - t * 0.6);
      this._sprayPos.copy(p.pos);
      this._sprayScale.set(sc, sc * 0.72, sc);
      this._sprayMat4.compose(this._sprayPos, this._sprayQuat, this._sprayScale);
      this.tireSprayMesh.setMatrixAt(visibleCount++, this._sprayMat4);
    }
    this.tireSprayMesh.count = visibleCount;
    if (visibleCount > 0) {
      this.tireSprayMesh.instanceMatrix.needsUpdate = true;
    }
  }

  /**
   * Cached 1:1 outdoor local microclimate readout (refreshed ~every 0.5s outdoors).
   * Accurately reflects real WeatherSystem state & solar time (NEVER reports 'Terik' during rain, fog, overcast, or night!).
   */
  public getOutdoorComfortTelemetry(): {
    tempC: number;
    noiseDba: number;
    surface: FootstepMaterial;
    isShaded: boolean;
    weatherLabel: string;
  } {
    const curWeather = this.engine?.weatherSystem?.currentWeather ?? 'clear';
    const curHour = this.engine?.lightingSystem?.currentHour ?? 12;
    const curHourBucket = Math.floor(curHour * 2);
    const weatherOrTimeChanged =
      curWeather !== this.lastOutdoorWeather || curHourBucket !== this.lastOutdoorHourBucket;
    this.outdoorComfortAccumS += 0.05;
    if (this.outdoorComfortAccumS >= 0.5 || weatherOrTimeChanged) {
      this.outdoorComfortAccumS = 0;
      this.lastOutdoorWeather = curWeather;
      this.lastOutdoorHourBucket = curHourBucket;
      const hour = curHour;
      const weather = curWeather;
      const wetness = this.engine?.weatherSystem?.wetnessFactor ?? 0;
      const isShaded =
        this.engine?.ambientPedestrianSystem?.isPointNearShade(this.position.x, this.position.z) ?? false;
      const isNight = hour < 6.0 || hour >= 18.5;
      const cloudAttenuation =
        weather === 'rain' ? 0.22 : weather === 'overcast' ? 0.55 : weather === 'fog' ? 0.45 : 1.0;
      const solarWarmth =
        Math.sin(THREE.MathUtils.clamp((hour - 6) / 12, 0, 1) * Math.PI) * 5.2 * cloudAttenuation;
      const baseTemp =
        26.0 +
        solarWarmth -
        (weather === 'rain' ? Math.max(2.6, wetness * 3.4) : wetness * 2.2) -
        (isShaded && weather === 'clear' && !isNight ? 2.4 : 0) -
        (isNight ? 1.8 : 0);

      let weatherLabel: string;
      if (weather === 'rain' || wetness >= 0.35) {
        weatherLabel = 'Hujan';
      } else if (weather === 'fog') {
        weatherLabel = 'Berkabut';
      } else if (weather === 'overcast') {
        weatherLabel = 'Mendung';
      } else if (isNight) {
        weatherLabel = 'Malam Sejuk';
      } else if (isShaded) {
        weatherLabel = 'Teduh';
      } else if (hour < 9.0 || hour >= 16.0) {
        weatherLabel = 'Cerah';
      } else {
        weatherLabel = 'Terik';
      }

      const surface = this.detectSurfaceMaterial();
      const nearestRoad = this.engine?.roadManager?.getNearestRoadSample?.(
        new THREE.Vector2(this.position.x, this.position.z)
      );
      const distRoad = nearestRoad?.distance ?? 30;
      const noiseDba = Math.round(
        THREE.MathUtils.clamp(42 + Math.max(0, 18 - distRoad) * 1.4 - (isShaded ? 2 : 0), 38, 72)
      );
      this.outdoorComfortCache = {
        tempC: Math.round(baseTemp * 10) / 10,
        noiseDba,
        surface,
        isShaded,
        weatherLabel,
      };
    }
    return { ...this.outdoorComfortCache };
  }

  private resolveAttachedScene(): THREE.Scene | null {
    if (this.engine?.scene) return this.engine.scene;
    const bmScene = (this.buildingManager as any)?.scene;
    if (bmScene) return bmScene as THREE.Scene;
    const terrainParent = (this.terrain as any)?.mesh?.parent;
    if (terrainParent && (terrainParent as THREE.Scene).isScene) return terrainParent as THREE.Scene;
    return null;
  }

  private ensureVehicleHeadlight(): void {
    if (this.vehicleHeadlight && this.vehicleHeadlightTarget) {
      const scene = this.resolveAttachedScene();
      if (scene) {
        if (this.vehicleHeadlight.parent !== scene) scene.add(this.vehicleHeadlight);
        if (this.vehicleHeadlightTarget.parent !== scene) scene.add(this.vehicleHeadlightTarget);
      }
      return;
    }

    const spot = new THREE.SpotLight(0xfff3d6, 0.0, 62.0, Math.PI / 4.2, 0.55, 1.4);
    spot.name = 'DrivingVehicleHeadlight';
    spot.castShadow = false; // Zero extra shadow-map pass -> stays 144 FPS
    spot.visible = false;

    const target = new THREE.Object3D();
    target.name = 'DrivingVehicleHeadlightTarget';
    spot.target = target;

    const scene = this.resolveAttachedScene();
    if (scene) {
      scene.add(spot);
      scene.add(target);
    }

    this.vehicleHeadlight = spot;
    this.vehicleHeadlightTarget = target;
  }

  /**
   * Determines whether the Driving Mode headlight should automatically illuminate:
   * active during night (17:40 - 05:45 WIB) or dark rain/overcast conditions.
   */
  public shouldVehicleHeadlightBeOn(): boolean {
    if (!this.isDrivingMode) return false;
    const rawHour = this.engine?.lightingSystem?.currentHour ?? 12.0;
    const h = ((rawHour % 24) + 24) % 24;
    const isNightWindow = h >= 17 + 40 / 60 - 1e-4 || h <= 5 + 45 / 60 + 1e-4;
    const weather = this.engine?.weatherSystem?.currentWeather ?? 'clear';
    const isDarkRain = weather === 'rain' || (weather === 'overcast' && (h >= 16.5 || h <= 6.5));
    const streetlightGlow = this.engine?.lightingSystem?.currentStreetlightGlowFactor ?? 0;
    return isNightWindow || isDarkRain || streetlightGlow >= 0.5;
  }

  /**
   * Positions the single vehicle-nose SpotLight forward and angled slightly downward onto hilly roads.
   */
  public updateVehicleHeadlight(): void {
    if (!this.isDrivingMode) {
      this.isVehicleHeadlightOn = false;
      if (this.vehicleHeadlight) {
        this.vehicleHeadlight.visible = false;
        this.vehicleHeadlight.intensity = 0.0;
      }
      return;
    }

    this.ensureVehicleHeadlight();
    if (!this.vehicleHeadlight || !this.vehicleHeadlightTarget) return;

    const driveSpec = this.activeVehiclePhysics.getSpec();
    const noseOffset = driveSpec.noseOffsetZ;
    const carBaseY = this.activeVehicleVisual
      ? this.activeVehiclePhysics.position.y
      : Math.max(0.0, this.smoothedCameraY - this.eyeHeight);
    const dirX = Math.sin(this.yaw);
    const dirZ = Math.cos(this.yaw);
    const noseY = Math.max(0.45, carBaseY + 0.68);

    // Mount at front bumper/nose ahead of vehicle chassis
    this.vehicleHeadlight.position.set(
      this.position.x + dirX * noseOffset,
      noseY,
      this.position.z + dirZ * noseOffset
    );
    // Point forward-downward onto the road ahead (~18m forward, dipping -2.6m downward)
    const aimPitchOffset = Math.sin(THREE.MathUtils.clamp(this.pitch, -0.35, 0.25)) * 5.0;
    this.vehicleHeadlightTarget.position.set(
      this.position.x + dirX * (noseOffset + 18.0),
      noseY - 2.6 + aimPitchOffset,
      this.position.z + dirZ * (noseOffset + 18.0)
    );
    this.vehicleHeadlightTarget.updateMatrixWorld();

    const shouldLight = this.manualHeadlightOverride !== null
      ? this.manualHeadlightOverride
      : this.shouldVehicleHeadlightBeOn();
    this.isVehicleHeadlightOn = shouldLight;
    this.vehicleHeadlight.visible = shouldLight;
    this.vehicleHeadlight.intensity = shouldLight ? 4.5 : 0.0;
    if (this.activeVehicleVisual) {
      this.activeVehiclePhysics.applyToVisual(this.activeVehicleVisual, shouldLight);
    }
  }

  public emitState(): void {
    const uiState = useUIStore.getState();
    if (uiState.fpHandsFreeMode !== this.fpHandsFreeMode || uiState.fpGhostWalkXRay !== this.fpGhostWalkXRay) {
      useUIStore.setState({
        fpHandsFreeMode: this.fpHandsFreeMode,
        fpGhostWalkXRay: this.fpGhostWalkXRay
      });
    }
    if (!this.onStateChanged) return;
    this.onStateChanged({
      isActive: this.isActive,
      position: this.position,
      yaw: this.yaw,
      pitch: this.pitch,
      isGrounded: this.isGrounded,
      isSprinting: this.keysDown.has('ShiftLeft') || this.keysDown.has('ShiftRight'),
      isUnderRoof: this.isUnderRoof,
      insideBuildingId: this.insideBuildingId,
      insideBuildingName: this.insideBuildingName,
      currentFloor: this.currentFloor,
      totalFloors: this.totalFloors,
      isSeated: this.isSeated,
      nearbySeatLabel: this.nearbySeat ? this.nearbySeat.label : null,
      activeDockTab: this.activeDockTab,
      selectedFurnitureId: this.selectedFurnitureId,
      selectedExteriorId: this.selectedExteriorId,
      selectedMaterialId: this.selectedMaterialId,
      activeTool: this.activeTool,
      isPlacementValid: this.isPlacementValid,
      hoveredFurnitureName: this.hoveredFurniture ? this.hoveredFurniture.name : null,
      hoveredDoorLabel: this.hoveredDoor ? this.hoveredDoor.label : null,
      canSit: Boolean(this.isSeated || this.nearbySeat),
      laserDistanceM: this.laserDistanceM,
      reticleActionLabel: this.reticleActionLabel,
      pendingFurnitureSlot: this.pendingFurnitureSlot,
      pendingParentId: this.pendingParentId,
      fpHandsFreeMode: this.fpHandsFreeMode,
      fpGhostWalkXRay: this.fpGhostWalkXRay,
      isDrawerOpen: this.isDrawerOpen,
      isGrabbingFurniture: Boolean(this.grabbedFurniture),
      isFloorFading: this.isFloorFading,
      isDrivingMode: this.isDrivingMode,
      isVehicleHeadlightOn: this.isVehicleHeadlightOn,
      nearbyVehicleLabel: this.nearbyVehicle ? this.nearbyVehicle.label : null,
      nearbyVehicleKind: this.nearbyVehicle ? this.nearbyVehicle.kind : null,
      activeVehicleLabel: this.isDrivingMode ? this.activeVehiclePhysics.label : null,
      activeVehicleKind: this.isDrivingMode ? this.activeVehiclePhysics.archetype : null,
      activeVehicleColorHex: this.isDrivingMode ? this.activeVehiclePhysics.colorHex : null,
      vehicleSpeedKmh: this.isDrivingMode ? this.activeVehiclePhysics.getSpeedKmh() : 0,
      vehicleGear: this.isDrivingMode ? this.activeVehiclePhysics.gear : 'P',
      vehicleCameraMode: this.vehicleCameraMode,
      vehicleDriftIntensity: this.isDrivingMode ? this.activeVehiclePhysics.driftIntensity : 0,
      vehicleIsDrifting: this.isDrivingMode ? this.activeVehiclePhysics.isDrifting : false,
      vehicleTrauma: this.isDrivingMode ? this.activeVehiclePhysics.cameraTrauma : 0,
      vehicleHornActive: this.isDrivingMode ? this.isVehicleHornActive : false,
      perspectiveMode: this.perspectiveMode,
      isRidingTrain: this.isRidingTrain,
      nearbyTrainLabel: this.nearbyTrainLabel,
      activeTrainLabel: this.activeTrainLabel,
      trainSpeedKmh: this.trainSpeedKmh,
      trainActiveStationName: this.trainActiveStationName,
      isRidingBrtBus: this.isRidingBrtBus,
      nearbyBrtBusLabel: this.nearbyBrtBusLabel,
      activeBrtBusLabel: this.activeBrtBusLabel,
      brtBusSpeedKmh: this.brtBusSpeedKmh,
      brtBusActiveStopName: this.brtBusActiveStopName
    });
  }

  public dispose(): void {
    this.exit();
    if (this.playerAvatar) {
      this.playerAvatar.dispose();
      this.playerAvatar = null;
    }
    this.stopVehicleHorn();
    try {
      proceduralAudio.stopTireScreech();
    } catch { }
    if (this.skidmarkPool) {
      this.skidmarkPool.dispose();
      this.skidmarkPool = null;
    }
    if (this.tireSmokePool) {
      this.tireSmokePool.dispose();
      this.tireSmokePool = null;
    }
    if (this.tireSprayMesh) {
      this.tireSprayMesh.parent?.remove(this.tireSprayMesh);
      this.tireSprayGeo?.dispose();
      this.tireSprayMat?.dispose();
      this.tireSprayMesh = null;
      this.tireSprayGeo = null;
      this.tireSprayMat = null;
    }
    if (this.activeVehicleVisual) {
      this.activeVehicleVisual.dispose();
      this.activeVehicleVisual = null;
    }
    if (this.vehicleHeadlight) {
      this.vehicleHeadlight.parent?.remove(this.vehicleHeadlight);
      this.vehicleHeadlight.dispose();
      this.vehicleHeadlight = null;
    }
    if (this.vehicleHeadlightTarget) {
      this.vehicleHeadlightTarget.parent?.remove(this.vehicleHeadlightTarget);
      this.vehicleHeadlightTarget = null;
    }
    if (typeof document !== 'undefined' && typeof document.removeEventListener === 'function') {
      document.removeEventListener('pointerlockchange', this.onPointerLockChange);
      document.removeEventListener('mousemove', this.onMouseMove);
    }
    if (typeof window !== 'undefined') {
      window.removeEventListener('keydown', this.onKeyDown);
      window.removeEventListener('keyup', this.onKeyUp);
      window.removeEventListener('blur', this.onWindowBlur);
    }
    if (this.domElement) {
      this.domElement.removeEventListener('click', this.onCanvasClick);
      this.domElement.removeEventListener('wheel', this.onWheel);
    }
  }

  public static solveFpMovementViaWasm(params: {
    x: number;
    y: number;
    z: number;
    velY: number;
    heading: number;
    speed: number;
    wishFwd: number;
    wishRight: number;
    wishSteer: number;
    dtSec: number;
    eyeHeight?: number;
    playerRadius?: number;
    mapSize?: number;
    xRayGhost?: boolean;
    jumpPressed?: boolean;
    drivingMode?: boolean;
    useTerrain?: boolean;
    obbs?: ReadonlyArray<{ cx: number; cz: number; halfW: number; halfD: number; yaw: number; minY: number; maxY: number; hasDoorway?: boolean }>;
  }): {
    x: number;
    y: number;
    z: number;
    velY: number;
    heading: number;
    speed: number;
    pitch: number;
    roll: number;
    collided: boolean;
  } | null {
    const inst = WasmCoreBridge.getShared();
    if (!inst || typeof inst.exports.spring_kin_solve_fp !== 'function') {
      return null;
    }
    const ex = inst.exports;
    if (params.obbs) {
      ex.spring_kin_reset_obbs();
      const limit = Math.min(512, params.obbs.length);
      for (let i = 0; i < limit; i++) {
        const o = params.obbs[i];
        ex.spring_kin_add_obb(o.cx, o.cz, o.halfW, o.halfD, o.yaw, o.minY, o.maxY, o.hasDoorway ? 1 : 0);
      }
    }
    ex.spring_kin_solve_fp(
      params.x, params.y, params.z, params.velY, params.heading, params.speed,
      params.wishFwd, params.wishRight, params.wishSteer, params.dtSec,
      params.eyeHeight ?? 1.68, params.playerRadius ?? 0.42, params.mapSize ?? 400,
      params.xRayGhost ? 1 : 0, params.jumpPressed ? 1 : 0, params.drivingMode ? 1 : 0,
      params.useTerrain ? 1 : 0
    );
    return {
      x: ex.spring_kin_fp_x(),
      y: ex.spring_kin_fp_y(),
      z: ex.spring_kin_fp_z(),
      velY: ex.spring_kin_fp_vel_y(),
      heading: ex.spring_kin_fp_heading(),
      speed: ex.spring_kin_fp_speed(),
      pitch: ex.spring_kin_fp_pitch(),
      roll: ex.spring_kin_fp_roll(),
      collided: ex.spring_kin_fp_collided() !== 0,
    };
  }
}
