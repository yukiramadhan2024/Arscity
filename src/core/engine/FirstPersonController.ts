import * as THREE from 'three';
import { BuildingManager } from '../../buildings/BuildingManager';
import { Terrain } from '../../world/Terrain';
import { InteriorInteractiveSystem, InteractiveSeat } from '../../buildings/InteriorInteractiveSystem';
import { proceduralAudio, FootstepMaterial } from '../../audio/ProceduralAudio';
import { isObjectHierarchyVisible } from './RaycastManager';
import { BuildingInstance } from '../../buildings/PrefabTypes';
import { useUIStore } from '../../ui/state/useUIStore';
import {
  FurnitureSlotType,
  computeRotatedFurnitureHalfExtents,
  getIndoorHotbarItems,
  getOutdoorHotbarItems,
} from '../../buildings/FirstPersonFurnitureCatalog';
import { AutoFurnishRoomCommand, PlacedFurnitureData } from '../commands/CityCommands';
import { WasmCoreBridge, WasmCoreInstance } from '../../wasm/WasmCoreBridge';
import type { Engine } from './Engine';
import type { VehicleArchetype } from '../../simulation/ProceduralVehicleBuilder';
import { isScooterArchetype } from '../../simulation/ProceduralVehicleBuilder';
import {
  DrivableVehiclePhysics,
  SkidmarkPool,
  TireSmokePool,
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
import {
  buildingLocalToWorldImpl,
  checkHeadroomAboveImpl,
  checkIfUnderRoofImpl,
  classifySurfaceFromObjectImpl,
  detectSurfaceMaterialImpl,
  evaluatePredictiveStepUpImpl,
  filterNearbyRayTargetsImpl,
  findSafeFloorClearancePointImpl,
  isDeepUnbridgedWaterImpl,
  isPlacedFurnitureObjectImpl,
  isPositionInsideInnerWallsImpl,
  isSurfaceFurnitureImpl,
  sampleGroundHeightImpl,
  syncFurnitureCollidersToWasmImpl,
  testFurnitureCollision2DImpl,
  testWallCollisionImpl,
  worldToBuildingLocalImpl,
} from './fp/FpCollisionHelper';
import {
  cancelGrabFurnitureImpl,
  checkFurniturePlacementValidityImpl,
  clearGhostPreviewImpl,
  clearLaserMeasureImpl,
  cloneHoveredFurnitureImpl,
  createLaserLabelSpriteImpl,
  executePlacementImpl,
  executeRemoveImpl,
  findFacingBuildingForRenovationImpl,
  findNearbyFollowNpcImpl,
  getCurrentRoomMetricsImpl,
  getOutdoorComfortTelemetryImpl,
  grabHoveredFurnitureImpl,
  handleHandsFreePrimaryActionImpl,
  updateCenterRaycastImpl,
  updateGhostPreviewImpl,
} from './fp/FpFurnitureInteractionHelper';
import {
  boardBrtBusImpl,
  boardTrainImpl,
  canVehicleMoveToImpl,
  clearTireSprayImpl,
  computeThirdPersonCameraPosImpl,
  ensureDriftPoolsImpl,
  ensureTireSprayPoolImpl,
  ensureVehicleHeadlightImpl,
  enterNearestVehicleImpl,
  enterVehicleImpl,
  exitBrtBusImpl,
  exitTrainImpl,
  exitVehicleImpl,
  isPointClearOfBuildingWallsImpl,
  resolveAttachedSceneImpl,
  resolveChaseCameraObstructionImpl,
  sampleDriveGroundYImpl,
  setDrivingModeImpl,
  shouldVehicleHeadlightBeOnImpl,
  solveFpMovementViaWasmImpl,
  startCitizenFollowImpl,
  stopCitizenFollowImpl,
  toggleCitizenFollowPerspectiveImpl,
  updateAvatarAndThirdPersonCameraImpl,
  updateCitizenFollowCameraImpl,
  updateDriftEffectsImpl,
  updateDrivingImpl,
  updateRidingBrtBusImpl,
  updateRidingTrainImpl,
  updateTireSprayImpl,
  updateVehicleHeadlightImpl,
} from './fp/FpVehicleBridgeHelper';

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
  public walkSpeed: number = 4.0;
  public sprintSpeed: number = 7.5;
  public drivingSpeed: number = 14.5;
  public drivingBoostSpeed: number = 22.0;
  public jumpSpeed: number = 6.0;
  public gravity: number = -18.0;
  public eyeHeight: number = 1.65;
  public ceilingHeadClearance: number = 0.25;

  // Driving Mode & Vehicle-Nose Headlight SpotLight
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

  // Urban Rail Boarding / Riding Mode
  public isRidingTrain: boolean = false;
  public activeTrainId: string | null = null;
  public activeTrainLabel: string | null = null;
  public nearbyTrainId: string | null = null;
  public nearbyTrainLabel: string | null = null;
  public trainSpeedKmh: number = 0;
  public trainActiveStationName: string | null = null;
  private trainFreelookYaw: number = 0;
  private trainFreelookPitch: number = 0;

  // BRT Trans-Nusantara Bus Boarding / Riding Mode
  public isRidingBrtBus: boolean = false;
  public activeBrtBusId: string | null = null;
  public activeBrtBusLabel: string | null = null;
  public nearbyBrtBusId: string | null = null;
  public nearbyBrtBusLabel: string | null = null;
  public brtBusSpeedKmh: number = 0;
  public brtBusActiveStopName: string | null = null;

  // Citizen Follow & Live Street-Level Facade Renovation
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

  // Third-Person View & Customizable Stylized Player Avatar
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

  // Smooth horizontal velocity
  public currentVelocityX: number = 0;
  public currentVelocityZ: number = 0;
  private velocityY: number = 0;
  public isGrounded: boolean = true;
  private isOnStairs: boolean = false;
  private activeStairFlightIndex: number | null = null;
  private activeStairBuildingId: string | null = null;
  private smoothedCameraY: number = 1.65;

  // Throttled roof check
  public isUnderRoof: boolean = false;
  private roofCheckAccumulatorMs: number = 150;

  // Cached SNI Micro-Room Telemetry
  private cachedRoomMetrics: MicroRoomMetrics | null = null;
  private lastRoomMetricsEvalTime: number = -Infinity;
  private lastRoomMetricsPos: THREE.Vector3 = new THREE.Vector3(Infinity, Infinity, Infinity);
  private lastRoomMetricsStateKey: string = '';
  public roomMetricsEvalCount: number = 0;

  // Eye Light Adaptation Exposure Module
  public currentExposure: number = 1.05;
  public targetExposure: number = 1.05;
  public baseDiurnalExposure: number = 1.05;
  public indoorExposureFactor: number = 1.2190476;
  private prevCameraNear: number = 0.35;
  private prevCameraFar: number = 4500;

  // Interactive Seating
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

  public isFloorFading: boolean = false;
  private floorFadeTimeout: any = null;

  public traversedDistance: number = 0;

  // Smooth Camera Bobbing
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
  public placementRotation: number = 0;
  private hasManualPlacementRotation: boolean = false;
  public exteriorDistance: number = 14.0;
  public ghostGroup: THREE.Group | null = null;
  public isPlacementValid: boolean = false;
  public currentPlacementTarget: THREE.Vector3 = new THREE.Vector3();
  public hoveredFurniture: { id: string; type: string; name: string; buildingId: string } | null = null;
  public grabbedFurniture: { buildingId: string; data: PlacedFurnitureData } | null = null;
  public hoveredSurface: {
    type: 'wall' | 'floor';
    buildingId: string;
    point: THREE.Vector3;
    wallSurfaceId?: string;
  } | null = null;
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

  private filterNearbyRayTargets(
    targets: THREE.Object3D | THREE.Object3D[] | undefined,
    origin: THREE.Vector3,
    maxDistXZ: number,
    out: THREE.Object3D[] = this._nearbyTargetsScratch,
    ray?: THREE.Ray,
    forceMatrixUpdate: boolean = false
  ): THREE.Object3D[] {
    return filterNearbyRayTargetsImpl(targets, origin, maxDistXZ, out, ray, forceMatrixUpdate);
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

  public static readonly LASER_LABEL_CANVAS_FONT = '600 22px "Space Mono", monospace';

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
      this.activeVehiclePhysics.addFreelookDelta(-e.movementX * 0.0024, e.movementY * 0.0018);
      return;
    }

    this.seatYawTarget = null;
    const sensitivity = 0.0022;
    this.yaw -= e.movementX * sensitivity;
    this.pitch -= e.movementY * sensitivity;

    const maxPitch = (85 * Math.PI) / 180;
    this.pitch = Math.max(-maxPitch, Math.min(maxPitch, this.pitch));
  };

  private onCanvasClick = (e: MouseEvent): void => {
    if (!this.isActive || this.isPhotoModeOpen) return;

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
      } catch {}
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
          lockPromise.catch(() => {});
        }
      } catch {}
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
    } catch {}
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
    } catch {}
    this.emitState();
    return next;
  }

  public handleHandsFreePrimaryAction(clickEvent?: MouseEvent): boolean {
    return handleHandsFreePrimaryActionImpl(this, clickEvent);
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
        } catch {}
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
        } catch {}
        this.emitState();
      }
    }
  }

  private onWheel = (e: WheelEvent): void => {
    if (!this.isActive || !this.isPointerLocked) return;
    e.preventDefault();

    if (this.activeDockTab === 'exterior' && !this.insideBuildingId) {
      this.exteriorDistance += e.deltaY > 0 ? 1.5 : -1.5;
      this.exteriorDistance = Math.max(4.0, Math.min(35.0, this.exteriorDistance));
    } else {
      this.rotatePlacement(e.deltaY > 0 ? Math.PI / 12 : -Math.PI / 12);
    }
    this.emitState();
  };

  private onKeyDown = (e: KeyboardEvent): void => {
    if (!this.isActive) return;

    const tag = (e.target as HTMLElement)?.tagName;
    if (tag === 'INPUT' || tag === 'TEXTAREA') return;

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
        } else if (!this.openFacingFacadeRenovation()) {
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
    } catch {}
  };

  public rotatePlacement(delta: number): void {
    if (this.fpHandsFreeMode) return;
    this.hasManualPlacementRotation = true;
    this.placementRotation = (this.placementRotation + delta) % (Math.PI * 2);
    if (this.placementRotation < 0) this.placementRotation += Math.PI * 2;
    try {
      proceduralAudio.playClick();
    } catch {}
  }

  public grabHoveredFurniture(): boolean {
    return grabHoveredFurnitureImpl(this);
  }

  public cancelGrabFurniture(): void {
    cancelGrabFurnitureImpl(this);
  }

  public cloneHoveredFurniture(): boolean {
    return cloneHoveredFurnitureImpl(this);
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
      } catch {}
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

    if (this.engine?.renderer) {
      this.baseDiurnalExposure = this.engine.renderer.toneMappingExposure || 1.05;
    }
    this.isUnderRoof = this.checkIfUnderRoof(this.position);
    this.targetExposure = this.isUnderRoof
      ? this.baseDiurnalExposure * this.indoorExposureFactor
      : this.baseDiurnalExposure;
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
    this.position.y = seat.worldPosition.y + 0.67;
    this.seatYawTarget =
      this.perspectiveMode === 'third_person'
        ? seat.facingAngle + Math.PI - 0.55
        : seat.facingAngle;
    this.velocityY = 0;
    this.isGrounded = true;
    try {
      proceduralAudio.playSitDown();
    } catch {}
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
    } catch {}
    this.emitState();
  }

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
    const floorIdx =
      this.isOnStairs && this.activeStairFlightIndex !== null && this.activeStairBuildingId === bld.id
        ? Math.min(totalFloors, this.activeStairFlightIndex + 2)
        : Math.max(1, this.currentFloor);
    return bld.position.y + plinth + floorIdx * flH;
  }

  private syncIndoorLightingTransition(): void {
    if (this.insideBuildingId !== this.prevInsideBuildingId) {
      if (this.insideBuildingId && !this.prevInsideBuildingId) {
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

    const dt = Math.min(Math.max(deltaTime, 0), 0.05);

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

        this.updateVehicleHeadlight();
        this.syncIndoorLightingTransition();
        this.updateCenterRaycast();
        this.updateGhostPreview();
        this.emitState();
        return;
      }
    }

    const seatCandidate = InteriorInteractiveSystem.getInstance().getNearestSeat(this.position, 2.8);
    if (seatCandidate && this.buildingManager) {
      const seatBldGroup = this.buildingManager.getBuildingGroup(seatCandidate.buildingId);
      const furGroup =
        seatBldGroup?.getObjectByName('DynamicFurnitureGroup') ||
        seatBldGroup?.userData?.dynamicFurnitureGroup;
      if (furGroup && !isObjectHierarchyVisible(furGroup)) {
        this.nearbySeat = null;
      } else {
        this.nearbySeat = seatCandidate;
      }
    } else {
      this.nearbySeat = seatCandidate;
    }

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
      ? isSprinting
        ? this.drivingBoostSpeed
        : this.drivingSpeed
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
      const totalStepDist = Math.hypot(dx, dz);
      const ccdSlices = Math.max(1, Math.min(12, Math.ceil(totalStepDist / 0.25)));
      const sliceDx = dx / ccdSlices;
      const sliceDz = dz / ccdSlices;

      for (let s = 0; s < ccdSlices; s++) {
        if (this.fpGhostWalkXRay) {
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

    const rawGroundY = this.calculateGroundHeight(this.position.x, this.position.z);
    const groundY =
      !this.insideBuildingId && !this.fpGhostWalkXRay && rawGroundY < -0.15
        ? Math.max(rawGroundY, -0.12)
        : rawGroundY;
    const targetY = groundY + this.eyeHeight;

    if (this.isOnStairs && this.isGrounded && this.velocityY <= 0) {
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

      if (this.position.y < targetY) {
        const stepDelta = targetY - this.position.y;
        if (this.isGrounded && stepDelta <= 0.45 && this.velocityY <= 0) {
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

    this.roofCheckAccumulatorMs += dt * 1000;
    if (this.insideBuildingId) {
      this.isUnderRoof = true;
    } else if (this.roofCheckAccumulatorMs >= 150) {
      this.roofCheckAccumulatorMs = 0;
      this.isUnderRoof = this.checkIfUnderRoof(this.position);
    }

    this.syncIndoorLightingTransition();
    this.updateEyeLightAdaptation(dt);

    if (this.isOnStairs && this.isGrounded) {
      this.smoothedCameraY = THREE.MathUtils.damp(this.smoothedCameraY, this.position.y, 16.0, dt);
    } else if (this.isGrounded && Math.abs(this.smoothedCameraY - this.position.y) > 0.001) {
      this.smoothedCameraY = THREE.MathUtils.damp(this.smoothedCameraY, this.position.y, 24.0, dt);
    } else {
      this.smoothedCameraY = this.position.y;
    }

    const uiState = useUIStore.getState();
    const isReducedMotion =
      uiState.reduceMotion ||
      (typeof window !== 'undefined' &&
        window.matchMedia &&
        window.matchMedia('(prefers-reduced-motion: reduce)').matches);
    const isSettingEnabled = uiState.cameraBobbing !== false && this.cameraBobbingEnabled;
    const isMoving = this.isGrounded && Math.hypot(this.currentVelocityX, this.currentVelocityZ) > 0.15;
    const isAimingOrPlacing = Boolean(
      this.activeTool !== 'pointer' ||
        this.isDrawerOpen ||
        this.grabbedFurniture ||
        this.isPhotoModeOpen ||
        Boolean(this.hoveredFurniture)
    );

    const shouldBob =
      isSettingEnabled && !isReducedMotion && isMoving && !isAimingOrPlacing && !this.isDrivingMode;
    const targetBobAmp = shouldBob ? this.bobbingAmplitude : 0.0;

    this.smoothedBobbingTarget = THREE.MathUtils.damp(this.smoothedBobbingTarget, targetBobAmp, 20.0, dt);

    if (shouldBob) {
      const moveSpeed = Math.hypot(this.currentVelocityX, this.currentVelocityZ);
      const cadenceFreq = moveSpeed * 3.5;
      this.bobbingPhase += cadenceFreq * dt;
    }

    this.currentBobbingOffset = Math.sin(this.bobbingPhase) * this.smoothedBobbingTarget;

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

    this.updateVehicleHeadlight();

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

    this.updateCenterRaycast();
    this.updateGhostPreview();
    this.emitState();
  }

  private worldToBuildingLocal(
    bld: BuildingInstance,
    bldGroup: THREE.Object3D | undefined | null,
    worldPoint: THREE.Vector3
  ): THREE.Vector3 {
    return worldToBuildingLocalImpl(bld, bldGroup, worldPoint);
  }

  private buildingLocalToWorld(
    bld: BuildingInstance,
    bldGroup: THREE.Object3D | undefined | null,
    localPoint: THREE.Vector3
  ): THREE.Vector3 {
    return buildingLocalToWorldImpl(bld, bldGroup, localPoint);
  }

  public isPositionInsideInnerWalls(bld: BuildingInstance, x: number, z: number): boolean {
    return isPositionInsideInnerWallsImpl(bld, x, z);
  }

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
    return isPlacedFurnitureObjectImpl(obj);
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
    syncFurnitureCollidersToWasmImpl(this, bld, plinth, core);
  }

  public testFurnitureCollision2D(dx: number, dz: number, playerRadius: number = 0.20): boolean {
    return testFurnitureCollision2DImpl(this, dx, dz, playerRadius);
  }

  public testWallCollision(dx: number, dz: number): boolean {
    return testWallCollisionImpl(this, dx, dz);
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
    return sampleGroundHeightImpl(this, x, z, isSpawning, probeOnly);
  }

  public isDeepUnbridgedWater(wx: number, wz: number): boolean {
    return isDeepUnbridgedWaterImpl(this, wx, wz);
  }

  public checkIfUnderRoof(pos: THREE.Vector3): boolean {
    return checkIfUnderRoofImpl(this, pos);
  }

  public updateEyeLightAdaptation(dt: number): void {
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

  public checkHeadroomAbove(x: number, groundY: number, z: number, minHeadroom: number = 1.7): boolean {
    return checkHeadroomAboveImpl(this, x, groundY, z, minHeadroom);
  }

  public isSurfaceFurniture(x: number, groundY: number, z: number): boolean {
    return isSurfaceFurnitureImpl(this, x, groundY, z);
  }

  public evaluatePredictiveStepUp(dx: number, dz: number): {
    canStep: boolean;
    aheadGroundY: number;
    deltaY: number;
    blocked: boolean;
    reason?: 'ok' | 'wall' | 'headroom' | 'furniture' | 'flat';
  } {
    return evaluatePredictiveStepUpImpl(this, dx, dz);
  }

  public detectSurfaceMaterial(): FootstepMaterial {
    return detectSurfaceMaterialImpl(this);
  }

  public classifySurfaceFromObject(obj: THREE.Object3D): FootstepMaterial | null {
    return classifySurfaceFromObjectImpl(obj);
  }

  public checkFurniturePlacementValidity(
    bld: BuildingInstance,
    localX: number,
    localZ: number,
    furnitureId: string,
    localRotationY: number,
    floorIndex: number,
    ignoreFurnitureId?: string
  ): { valid: boolean; reason: 'ok' | 'wall' | 'overlap' } {
    return checkFurniturePlacementValidityImpl(
      bld,
      localX,
      localZ,
      furnitureId,
      localRotationY,
      floorIndex,
      ignoreFurnitureId
    );
  }

  private updateCenterRaycast(): void {
    updateCenterRaycastImpl(this);
  }

  public updateGhostPreview(): void {
    updateGhostPreviewImpl(this);
  }

  public clearGhostPreview(): void {
    clearGhostPreviewImpl(this);
  }

  public executePlacement(): void {
    executePlacementImpl(
      this,
      FirstPersonController.formatLaserDistanceLabel,
      FirstPersonController.LASER_LABEL_CANVAS_FONT
    );
  }

  public executeRemove(): void {
    executeRemoveImpl(this);
  }

  public autoFurnishCurrentRoom(): void {
    if (!this.engine || !this.insideBuildingId) return;
    this.cancelGrabFurniture();
    this.engine.executeCommand(new AutoFurnishRoomCommand(this.engine, this.insideBuildingId));
  }

  public clearLaserMeasure(): void {
    clearLaserMeasureImpl(this);
  }

  private createLaserLabelSprite(text: string): THREE.Sprite {
    return createLaserLabelSpriteImpl(text, FirstPersonController.LASER_LABEL_CANVAS_FONT);
  }

  public findSafeFloorClearancePoint(bld: BuildingInstance, floorNum: number): THREE.Vector3 {
    return findSafeFloorClearancePointImpl(this, bld, floorNum);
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
    const bld =
      this.buildingManager?.getBuildingAtPosition?.(this.position.x, this.position.z) ||
      (this.insideBuildingId ? this.buildingManager?.buildings.get(this.insideBuildingId) : undefined);
    if (!bld && !this.insideBuildingId) return false;

    if (bld) {
      const total = Math.max(1, bld.floorCount || (bld.floors ? bld.floors.length : 1));
      this.totalFloors = total;
      this.insideBuildingId = bld.id;
      this.insideBuildingName = bld.name;
      this.floorHeight = bld.floorHeight || 3.2;
    }

    if (floorNum < 1 || floorNum > this.totalFloors) return false;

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
      'Kompak',
    ];
    const nextIdx = (variants.indexOf(this.currentVariantName) + 1) % variants.length;
    this.currentVariantName = variants[nextIdx];

    if (this.onCycleInteriorVariant) {
      this.onCycleInteriorVariant();
    }
    if (this.insideBuildingId && this.buildingManager) {
      const bld = this.buildingManager.buildings.get(this.insideBuildingId);
      if (bld) {
        const variantKeys: Record<
          'Standar Tropis' | 'Open-Plan Modern' | 'Kompak',
          'variant_a' | 'variant_b' | 'variant_c'
        > = {
          'Standar Tropis': 'variant_a',
          'Open-Plan Modern': 'variant_b',
          Kompak: 'variant_c',
        };
        bld.interiorVariant = variantKeys[this.currentVariantName];
        this.buildingManager.updateBuilding(bld);
      }
    }
    try {
      proceduralAudio.playClick();
    } catch {}
    this.emitState();
    return this.currentVariantName;
  }

  public toggleCeilingLight(): boolean {
    this.isCeilingLightOn = !this.isCeilingLightOn;
    this.manualLightOverride = this.isCeilingLightOn;
    try {
      proceduralAudio.playClick();
    } catch {}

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
    return getCurrentRoomMetricsImpl(this, forceRefresh);
  }

  public getInsideBuildingId(): string | null {
    return this.insideBuildingId;
  }

  public startCitizenFollow(
    tripKey: string,
    perspective: 'third_person' | 'first_person' = 'third_person',
    returnMode: 'orbit' | 'first_person' = 'orbit'
  ): boolean {
    return startCitizenFollowImpl(this, tripKey, perspective, returnMode);
  }

  public stopCitizenFollow(): 'orbit' | 'first_person' {
    return stopCitizenFollowImpl(this);
  }

  public toggleCitizenFollowPerspective(): 'third_person' | 'first_person' {
    return toggleCitizenFollowPerspectiveImpl(this);
  }

  private updateCitizenFollowCamera(dt: number): void {
    updateCitizenFollowCameraImpl(this, dt);
  }

  public findNearbyFollowNpc(maxDistM: number = 12.0): { tripKey: string; citizenName: string; distance: number } | null {
    return findNearbyFollowNpcImpl(this, maxDistM);
  }

  public findFacingBuildingForRenovation(maxDistM: number = 28.0): BuildingInstance | null {
    return findFacingBuildingForRenovationImpl(this, maxDistM);
  }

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

  public toggleDrivingMode(): boolean {
    this.setDrivingMode(!this.isDrivingMode);
    return this.isDrivingMode;
  }

  public setDrivingMode(enabled: boolean): void {
    setDrivingModeImpl(this, enabled);
  }

  public enterNearestVehicle(maxRadiusM: number = 6.5): boolean {
    return enterNearestVehicleImpl(this, maxRadiusM);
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
    return enterVehicleImpl(this, spec, fromWorldTraffic);
  }

  public exitVehicle(parkInWorld: boolean = true): void {
    exitVehicleImpl(this, parkInWorld);
  }

  public toggleVehicleCameraMode(): VehicleCameraMode {
    this.vehicleCameraMode = this.vehicleCameraMode === 'chase' ? 'hood' : 'chase';
    this.activeVehiclePhysics.cameraMode = this.vehicleCameraMode;
    this.activeVehiclePhysics.chaseOrbitYawOffset = 0;
    this.activeVehiclePhysics.chaseOrbitPitch = this.vehicleCameraMode === 'chase' ? 0.18 : 0.0;
    try {
      proceduralAudio.playClick();
    } catch {}
    this.emitState();
    return this.vehicleCameraMode;
  }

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
      this.playerAvatar.setVisible(
        this.isActive &&
          !this.isDrivingMode &&
          !this.isRidingTrain &&
          !this.isRidingBrtBus &&
          next === 'third_person'
      );
    }
    try {
      useUIStore.setState({ fpPerspectiveMode: next });
      proceduralAudio.playClick();
    } catch {}
    this.emitState();
    return next;
  }

  public togglePerspectiveMode(): PlayerPerspectiveMode {
    return this.setPerspectiveMode(
      this.perspectiveMode === 'third_person' ? 'first_person' : 'third_person'
    );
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

  public computeThirdPersonCameraPos(
    anchor: THREE.Vector3,
    yaw: number,
    pitch: number,
    outPos: THREE.Vector3,
    desiredDistance: number = this.thirdPersonDistanceM,
    shoulderOffset: number = this.thirdPersonShoulderOffsetM
  ): { hitWall: boolean; effectiveDistance: number } {
    return computeThirdPersonCameraPosImpl(
      this,
      anchor,
      yaw,
      pitch,
      outPos,
      desiredDistance,
      shoulderOffset
    );
  }

  private updateAvatarAndThirdPersonCamera(
    animMode: 'idle' | 'walk' | 'run' | 'sit' | 'drive',
    speedMps: number,
    dt: number,
    footGroundY: number,
    headingYaw: number
  ): void {
    updateAvatarAndThirdPersonCameraImpl(this, animMode, speedMps, dt, footGroundY, headingYaw);
  }

  public boardNearestBrtBus(maxRadiusM: number = 11.5): boolean {
    const brt = this.engine?.brtTransitManager;
    if (!brt || !brt.enabled) return false;
    const bus = brt.findNearestBoardableBus(this.position, maxRadiusM);
    if (!bus) return false;
    return this.boardBrtBus(bus.id);
  }

  public boardBrtBus(busId: string): boolean {
    return boardBrtBusImpl(this, busId);
  }

  public exitBrtBus(): boolean {
    return exitBrtBusImpl(this);
  }

  private updateRidingBrtBus(): void {
    updateRidingBrtBusImpl(this);
  }

  public toggleVehicleHeadlightManual(): boolean {
    if (!this.isDrivingMode) return false;
    const currentlyOn = this.manualHeadlightOverride ?? this.shouldVehicleHeadlightBeOn();
    this.manualHeadlightOverride = !currentlyOn;
    this.updateVehicleHeadlight();
    this.activeVehiclePhysics.applyToVisual(this.activeVehicleVisual, this.isVehicleHeadlightOn);
    try {
      proceduralAudio.playClick();
    } catch {}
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
    return boardTrainImpl(this, trainId);
  }

  public exitTrain(): boolean {
    return exitTrainImpl(this);
  }

  private updateRidingTrain(): void {
    updateRidingTrainImpl(this);
  }

  public startVehicleHorn(): void {
    if (!this.isDrivingMode) return;
    this.isVehicleHornActive = true;
    this.isVehicleHornHeld = true;
    this.hornPulseTimer = 0.28;
    const isScooter = isScooterArchetype(this.activeVehiclePhysics.archetype);
    try {
      proceduralAudio.startVehicleHorn(isScooter);
      proceduralAudio.playVehicleHorn(isScooter);
    } catch {}
    this.emitState();
  }

  public stopVehicleHorn(): void {
    const wasActive = this.isVehicleHornActive || this.isVehicleHornHeld;
    this.isVehicleHornActive = false;
    this.isVehicleHornHeld = false;
    this.hornPulseTimer = 0;
    try {
      proceduralAudio.stopVehicleHorn();
    } catch {}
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
    } catch {}
    this.emitState();
  }

  private sampleDriveGroundY(
    x: number,
    z: number,
    referenceY: number = this.activeVehiclePhysics.position.y
  ): number {
    return sampleDriveGroundYImpl(this, x, z, referenceY);
  }

  private isPointClearOfBuildingWalls(x: number, z: number, margin: number): boolean {
    return isPointClearOfBuildingWallsImpl(this, x, z, margin);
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
    return canVehicleMoveToImpl(this, fromX, fromZ, toX, toZ, halfW, halfL, yaw);
  }

  private resolveChaseCameraObstruction(
    carPos: THREE.Vector3,
    idealPos: THREE.Vector3
  ): { obstructed: boolean; resolvedDist: number; targetDist: number } {
    return resolveChaseCameraObstructionImpl(this, carPos, idealPos);
  }

  private updateDriving(dt: number): void {
    updateDrivingImpl(
      this,
      dt,
      FirstPersonController.DRIVING_REST_FOV,
      FirstPersonController.DRIVING_MAX_FOV
    );
  }

  private ensureDriftPools(): void {
    ensureDriftPoolsImpl(this);
  }

  private updateDriftEffects(dt: number): void {
    updateDriftEffectsImpl(this, dt);
  }

  private ensureTireSprayPool(): void {
    ensureTireSprayPoolImpl(this);
  }

  private clearTireSpray(): void {
    clearTireSprayImpl(this);
  }

  private updateTireSpray(dt: number): void {
    updateTireSprayImpl(this, dt);
  }

  public getOutdoorComfortTelemetry(): {
    tempC: number;
    noiseDba: number;
    surface: FootstepMaterial;
    isShaded: boolean;
    weatherLabel: string;
  } {
    return getOutdoorComfortTelemetryImpl(this);
  }

  private resolveAttachedScene(): THREE.Scene | null {
    return resolveAttachedSceneImpl(this);
  }

  private ensureVehicleHeadlight(): void {
    ensureVehicleHeadlightImpl(this);
  }

  public shouldVehicleHeadlightBeOn(): boolean {
    return shouldVehicleHeadlightBeOnImpl(this);
  }

  public updateVehicleHeadlight(): void {
    updateVehicleHeadlightImpl(this);
  }

  public emitState(): void {
    const uiState = useUIStore.getState();
    if (
      uiState.fpHandsFreeMode !== this.fpHandsFreeMode ||
      uiState.fpGhostWalkXRay !== this.fpGhostWalkXRay
    ) {
      useUIStore.setState({
        fpHandsFreeMode: this.fpHandsFreeMode,
        fpGhostWalkXRay: this.fpGhostWalkXRay,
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
      brtBusActiveStopName: this.brtBusActiveStopName,
    });
  }

  public dispose(): void {
    if (this.floorFadeTimeout) {
      clearTimeout(this.floorFadeTimeout);
      this.floorFadeTimeout = null;
    }
    this.exit();
    if (this.playerAvatar) {
      this.playerAvatar.dispose();
      this.playerAvatar = null;
    }
    this.stopVehicleHorn();
    try {
      proceduralAudio.stopTireScreech();
    } catch {}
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
    obbs?: ReadonlyArray<{
      cx: number;
      cz: number;
      halfW: number;
      halfD: number;
      yaw: number;
      minY: number;
      maxY: number;
      hasDoorway?: boolean;
    }>;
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
    return solveFpMovementViaWasmImpl(params);
  }
}
