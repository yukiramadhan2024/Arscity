import * as THREE from 'three';
import type { RoadGraph } from '../roads/RoadGraph';
import type { RoadEdge } from '../roads/RoadTypes';
import { ROAD_PROFILES } from '../roads/RoadTypes';
import { RoadGeometryBuilder } from '../roads/RoadGeometryBuilder';
import { IntersectionBuilder } from '../roads/IntersectionBuilder';
import type { Terrain } from '../world/Terrain';
import type { WeatherType } from '../world/WeatherSystem';
import { MaterialLibrary } from '../materials/MaterialLibrary';
import {
  ProceduralVehicleBuilder,
  VEHICLE_ARCHETYPE_SPECS,
  VEHICLE_PAINT_PALETTE,
  isScooterArchetype,
  type VehicleArchetype,
} from './ProceduralVehicleBuilder';
import {
  createStandaloneVehicleVisual,
  getVehicleArchetypeLabel,
  type EnterableVehicleCandidate,
  type VehicleVisualHandle,
} from './DrivableVehicleController';
import { WasmCoreBridge, type WasmCoreInstance } from '../wasm/WasmCoreBridge';
import type { TrafficSignalSystem } from './TrafficSignalSystem';
import { computeApillCornerMetrics, computeApillPhaseState, APILL_PHASE } from './TrafficSignalSystem';
import { blenderAssetManager } from '../assets/BlenderAssetManager';
import {
  applySelectiveVehiclePaintTint,
  getVehicleBodyTintProfile,
} from '../assets/VehiclePaintTintShader';
import type { SplashParticlePool } from './SplashParticlePool';

export type UrbanLifeDensity = 'low' | 'normal' | 'high';
export type VehicleKind = VehicleArchetype;

export interface DailyActivityProfile {
  trafficMultiplier: number;
  pedestrianMultiplier: number;
  phaseLabel: string;
  isMiddayHeat: boolean;
  isRushHour: boolean;
}

/**
 * Pure daily urban rhythm profile for living traffic & pedestrian activity.
 * Note: Noon (11:30-14:30) returns exact 1.0 / 1.0 so default 12:00 tests see full counts.
 */
export function getDailyActivityProfile(hour: number): DailyActivityProfile {
  const h = ((hour % 24) + 24) % 24;
  if (h >= 5.5 && h < 9.0) {
    return {
      trafficMultiplier: 1.22,
      pedestrianMultiplier: 1.15,
      phaseLabel: 'Komuter Pagi',
      isMiddayHeat: false,
      isRushHour: true,
    };
  }
  if (h >= 9.0 && h < 11.5) {
    return {
      trafficMultiplier: 0.95,
      pedestrianMultiplier: 1.0,
      phaseLabel: 'Pagi Produktif',
      isMiddayHeat: false,
      isRushHour: false,
    };
  }
  if (h >= 11.5 && h < 14.5) {
    return {
      trafficMultiplier: 1.0,
      pedestrianMultiplier: 1.0,
      phaseLabel: 'Siang Plaza',
      isMiddayHeat: true,
      isRushHour: false,
    };
  }
  if (h >= 14.5 && h < 16.5) {
    return {
      trafficMultiplier: 1.0,
      pedestrianMultiplier: 1.05,
      phaseLabel: 'Sore Awal',
      isMiddayHeat: false,
      isRushHour: false,
    };
  }
  if (h >= 16.5 && h < 19.5) {
    return {
      trafficMultiplier: 1.25,
      pedestrianMultiplier: 1.2,
      phaseLabel: 'Jam Pulang Sore',
      isMiddayHeat: false,
      isRushHour: true,
    };
  }
  if (h >= 19.5 && h < 22.0) {
    return {
      trafficMultiplier: 0.7,
      pedestrianMultiplier: 0.72,
      phaseLabel: 'Malam Santai',
      isMiddayHeat: false,
      isRushHour: false,
    };
  }
  return {
    trafficMultiplier: 0.3,
    pedestrianMultiplier: 0.22,
    phaseLabel: 'Malam Tenang',
    isMiddayHeat: false,
    isRushHour: false,
  };
}

export interface PlayerVehicleObstacle {
  position: THREE.Vector3;
  forward: THREE.Vector3;
  speed: number;
  halfLength: number;
  halfWidth: number;
}

export interface VehicleAgentState {
  id: number;
  kind: VehicleArchetype;
  edgeId: string;
  t: number; // 0..1 along edge control points
  direction: 1 | -1; // 1 = start->end, -1 = end->start
  maxSpeed: number; // m/s
  currentSpeed: number; // m/s
  laneOffset: number; // positive = Indonesian left-hand lane offset
  position: THREE.Vector3;
  headingYaw: number;
  prevHeadingYaw: number;
  pitch: number;
  leanAngle: number;
  orientation: THREE.Quaternion;
  isBraking: boolean;
  isInFloodWater?: boolean;
  isYieldingToPedestrian?: boolean;
  stuckTimer: number; // Deadlock recovery timer (relocates cleanly after > 7.0s)
  lockedNodeId: string | null; // Current intersection slot lock held by this vehicle
  turningInCulDeSac: boolean;
  turningInRoundabout?: boolean;
  roundaboutNodeId?: string | null;
  roundaboutExitEdgeId?: string | null;
  roundaboutExitDir?: 1 | -1;
  roundaboutExitLaneOffset?: number;
  roundaboutArcSpan?: number;
  turnCenter: THREE.Vector3;
  turnStartAngle: number;
  turnProgress: number; // 0..1 (0..PI arc or roundabout arc)
  turnRadius: number;
  color: THREE.Color;
}

export interface ParkedVehicleState {
  id: number;
  kind: VehicleArchetype;
  colorHex: number;
  position: THREE.Vector3;
  headingYaw: number;
  pitch: number;
  visual: VehicleVisualHandle;
}

export interface LotParkedVehicleSlot {
  lotId: string;
  slotKey?: string;
  kind: VehicleArchetype;
  colorHex: number;
  position: THREE.Vector3;
  headingYaw: number;
  pitch?: number;
}

export interface LotParkedVehicleState {
  id: number;
  lotId: string;
  slotKey?: string;
  kind: VehicleArchetype;
  colorHex: number;
  position: THREE.Vector3;
  headingYaw: number;
  pitch: number;
}

export interface ArchetypeInstancedSet {
  body: THREE.InstancedMesh;
  glass: THREE.InstancedMesh;
  trimWheel: THREE.InstancedMesh;
  rim: THREE.InstancedMesh;
  lights: THREE.InstancedMesh;
  rider?: THREE.InstancedMesh;
  capacity: number;
}

const DENSITY_VEHICLE_TARGETS: Record<UrbanLifeDensity, number> = {
  low: 20,
  normal: 45,
  high: 75,
};

/**
 * arscity_core.wasm (ABI 550) packs all 6 unified Nusantara vehicle archetypes (0..5):
 * 4 cars/bus + 2 scooters inside ONE deterministic SpatialHash solver.
 */
const ALL_TRAFFIC_ARCHETYPES: readonly VehicleArchetype[] = [
  'hatchback',
  'mpv',
  'sedan',
  'shuttle',
  'compact_scooter',
  'maxi_scooter',
];

/**
 * Balanced Nusantara urban fleet mix (100 slots):
 * 22% compact_scooter, 14% maxi_scooter, 24% mpv, 18% hatchback, 15% sedan, 7% shuttle.
 */
function buildNusantaraFleetSlots(): VehicleArchetype[] {
  const weights: Array<[VehicleArchetype, number]> = [
    ['mpv', 24],
    ['compact_scooter', 22],
    ['hatchback', 18],
    ['sedan', 15],
    ['maxi_scooter', 14],
    ['shuttle', 7],
  ];
  const accum = weights.map(() => 0);
  const out: VehicleArchetype[] = [];
  for (let i = 0; i < 100; i++) {
    let bestIdx = 0;
    let bestVal = -Infinity;
    for (let k = 0; k < weights.length; k++) {
      accum[k] += weights[k][1];
      if (accum[k] > bestVal) {
        bestVal = accum[k];
        bestIdx = k;
      }
    }
    accum[bestIdx] -= 100;
    out.push(weights[bestIdx][0]);
  }
  return out;
}

const FLEET_DISTRIBUTION_SLOTS: VehicleArchetype[] = buildNusantaraFleetSlots();

const VEHICULAR_ROAD_TYPES = new Set(['arterial', 'collector', 'local', 'alley']);

function seededHash(n: number): number {
  const x = Math.sin(n * 127.1 + 311.7) * 43758.5453123;
  return x - Math.floor(x);
}

/**
 * AmbientTrafficSystem (Arscity v5.1 — Anti-Pileup Traffic AI & Studio Vehicle Fleet)
 *
 * GPU-Instanced Indonesian Left-Hand Traffic (Lajur Kiri) simulator featuring:
 * - Global 3D anti-collision (12.0m spawn clearance, 9.0m->6.5m forward cone braking, 4.2m hard separation)
 * - Per-node Intersection Slot Lock (6.0m lock radius, 7.5m stop line) + 7.0s Deadlock Recovery
 * - 4 sculpted tumblehome archetypes with matte rubber tires, satin alloy rims (#7D8A99),
 *   soft oval underbody contact shadows, front/rear axle hill pitch alignment, and night/rain headlights.
 */
export class AmbientTrafficSystem {
  public static readonly MAX_VEHICLES = 75;
  public static readonly MAX_LOT_PARKED_VEHICLES = 640;
  public static readonly SCOOTER_LANE_BIAS_M = 1.65;
  public static readonly SCOOTER_MAX_LEAN_RAD = THREE.MathUtils.degToRad(14);
  public static readonly SPAWN_CLEARANCE_M = 12.0;
  public static readonly CONE_DETECT_DISTANCE_M = 9.0;
  public static readonly FOLLOW_SAFE_DISTANCE_M = 6.5;
  public static readonly HARD_SEPARATION_M = 4.2;
  public static readonly INTERSECTION_LOCK_RADIUS_M = 6.0;
  public static readonly STOP_LINE_OFFSET_M = 7.5;
  public static readonly DEADLOCK_TIMEOUT_S = 7.0;
  public static readonly NIGHT_START_HOUR = 17 + 40 / 60; // 17:40 WIB
  public static readonly NIGHT_END_HOUR = 5 + 45 / 60;    // 05:45 WIB

  public readonly rootGroup: THREE.Group;
  public readonly archetypeMeshes: Record<VehicleArchetype, ArchetypeInstancedSet>;
  public readonly lotParkedMeshes: Record<VehicleArchetype, ArchetypeInstancedSet>;
  public customArchetypeMeshes: Partial<
    Record<VehicleArchetype, Array<{ mesh: THREE.InstancedMesh; isEmissiveLight: boolean; isPaintTintable: boolean }>>
  > = {};
  public customLotParkedMeshes: Partial<
    Record<VehicleArchetype, Array<{ mesh: THREE.InstancedMesh; isPaintTintable: boolean }>>
  > = {};
  public readonly lotParkedShadowMesh: THREE.InstancedMesh;
  public readonly shadowMesh: THREE.InstancedMesh;
  public readonly headlightBeamMesh: THREE.InstancedMesh;

  // Compatibility aliases referencing primary shared-material meshes
  public readonly bodyMesh: THREE.InstancedMesh;
  public readonly wheelMesh: THREE.InstancedMesh;
  public readonly rimMesh: THREE.InstancedMesh;
  public readonly lightsMesh: THREE.InstancedMesh;

  private readonly bodyMat: THREE.MeshPhysicalMaterial;
  private readonly glassMat: THREE.MeshPhysicalMaterial;
  private readonly trimWheelMat: THREE.MeshStandardMaterial;
  private readonly rimMat: THREE.MeshStandardMaterial;
  private readonly riderMat: THREE.MeshStandardMaterial;
  private readonly lightsMat: THREE.MeshStandardMaterial;
  private readonly parkedLightsMat: THREE.MeshStandardMaterial;
  private readonly shadowMat: THREE.MeshBasicMaterial;
  private readonly shadowGeo: THREE.BufferGeometry;
  private readonly lotParkedShadowMat: THREE.MeshBasicMaterial;
  private readonly lotParkedShadowGeo: THREE.BufferGeometry;
  private readonly headlightBeamMat: THREE.MeshBasicMaterial;
  private readonly headlightBeamGeo: THREE.BufferGeometry;

  private readonly scene: THREE.Scene;
  private graph: RoadGraph | null = null;
  private terrain: Terrain | null = null;
  public wasmCore: WasmCoreInstance | null = null;
  private readonly capacity: number;
  private wasmSynced: boolean = false;
  private wasmEdgeIds: string[] = [];
  private lastWasmTickMs: number = 0;

  public agents: VehicleAgentState[] = [];
  public parkedVehicles: ParkedVehicleState[] = [];
  public lotParkedVehicles: LotParkedVehicleState[] = [];
  private takenLotSlotKeys: Set<string> = new Set();
  public readonly parkedGroup: THREE.Group;
  public readonly lotParkedGroup: THREE.Group;
  private nextParkedVehicleId: number = 100001;
  private nextLotParkedVehicleId: number = 200001;
  private playerVehicleObstacle: PlayerVehicleObstacle | null = null;
  public readonly intersectionLocks: Map<string, number> = new Map();
  public enabled: boolean = true;
  public signalsEnabled: boolean = true;
  public signalClock: number = 0;
  public density: UrbanLifeDensity = 'normal';
  public currentHour: number = 12.0;
  public dailyActivityProfile: DailyActivityProfile = getDailyActivityProfile(12.0);
  private floodDepthSampler: ((x: number, z: number) => number) | null = null;
  private splashParticlePool: SplashParticlePool | null = null;
  private aiSplashEmitAccum: number = 0;
  private pedestrianYieldSource: {
    agents: ReadonlyArray<{ position: THREE.Vector3; currentWalkSpeed: number }>;
  } | null = null;
  public isRainActive: boolean = false;
  public currentWetness: number = 0.0;
  public isNightLightsActive: boolean = false;

  // Arscity v8.0 Gate 5: Active BRT Trans-Nusantara private car density reduction (up to 25% within 250m)
  private brtTransitStops: Array<{ x: number; z: number }> = [];
  private brtTransitActive: boolean = false;
  public brtCarReductionRatio: number = 0; // 0.0 .. 0.25
  public brtCarReductionPct: number = 0;   // 0 .. 25

  // Arscity v8.0 Gate 6: Coordinated APILL 3-color traffic light controller (ABI 560 parity)
  private trafficSignalSystem: TrafficSignalSystem | null = null;
  public yieldingSignalCount: number = 0;

  // Arscity v8.5 Gate 2: Surface KRL Automatic Level-Crossing Gate stop query
  private levelCrossingQuery: ((x: number, z: number, dirX: number, dirZ: number) => boolean) | null = null;
  private hasActiveLevelCrossingsQuery: (() => boolean) | null = null;

  // Arscity v8.5 Gate 3: Jobs vs Housing commuter traffic volume multiplier (0.80..1.40)
  public jobsHousingCommuterMultiplier: number = 1.0;

  // Arscity v8.0 Gate 7: Car Free Day frees main arterial corridor from motor vehicles
  public carFreeDayActive: boolean = false;

  public readonly trafficSignalGroup: THREE.Group;
  private signalNodes: Array<{
    nodeId: string;
    nodeIdx: number;
    ewBulbMat: THREE.MeshStandardMaterial;
    nsBulbMat: THREE.MeshStandardMaterial;
  }> = [];
  private readonly signalPoleGeo: THREE.CylinderGeometry;
  private readonly signalBoxGeo: THREE.BoxGeometry;
  private readonly signalBulbGeo: THREE.SphereGeometry;
  private readonly signalPoleMat: THREE.MeshStandardMaterial;

  private simTick: number = 0;

  private readonly _mat = new THREE.Matrix4();
  private readonly _basisMat = new THREE.Matrix4();
  private readonly _unitScale = new THREE.Vector3(1, 1, 1);
  private readonly _shadowScale = new THREE.Vector3(1, 1, 1);
  private readonly _beamScale = new THREE.Vector3(1, 1, 1);
  private readonly _worldUp = new THREE.Vector3(0, 1, 0);
  private readonly _fwd3D = new THREE.Vector3();
  private readonly _right3D = new THREE.Vector3();
  private readonly _up3D = new THREE.Vector3();
  private readonly _leanQuat = new THREE.Quaternion();
  private readonly _localFwdAxis = new THREE.Vector3(0, 0, 1);
  private readonly _tmpLeft = new THREE.Vector3();
  private readonly _tmpDelta = new THREE.Vector3();
  private readonly _tmpFwd = new THREE.Vector3();
  private readonly _candPos = new THREE.Vector3();

  constructor(scene: THREE.Scene, graph?: RoadGraph | null, terrain?: Terrain | null, maxCapacity?: number) {
    this.scene = scene;
    this.graph = graph ?? null;
    this.terrain = terrain ?? null;
    this.capacity = Math.max(AmbientTrafficSystem.MAX_VEHICLES, Math.min(512, maxCapacity ?? AmbientTrafficSystem.MAX_VEHICLES));

    this.rootGroup = new THREE.Group();
    this.rootGroup.name = 'AmbientTrafficGroup';
    this.scene.add(this.rootGroup);

    this.parkedGroup = new THREE.Group();
    this.parkedGroup.name = 'ParkedPlayerVehiclesGroup';
    this.scene.add(this.parkedGroup);

    this.lotParkedGroup = new THREE.Group();
    this.lotParkedGroup.name = 'LotParkedVehiclesGroup';
    this.scene.add(this.lotParkedGroup);

    this.trafficSignalGroup = new THREE.Group();
    this.trafficSignalGroup.name = 'IntersectionTrafficSignalsGroup';
    this.rootGroup.add(this.trafficSignalGroup);

    this.signalPoleGeo = new THREE.CylinderGeometry(0.11, 0.14, 4.4, 8);
    this.signalBoxGeo = new THREE.BoxGeometry(0.45, 0.85, 0.45);
    this.signalBulbGeo = new THREE.SphereGeometry(0.14, 8, 8);
    this.signalPoleMat = new THREE.MeshStandardMaterial({
      color: 0x0a2e5b,
      roughness: 0.78,
      metalness: 0.12,
    });

    const envMap = MaterialLibrary.getGlobalEnvMap();

    // 1. Multi-Material Hard-Surface Archviz PBR Automotive Paint (clearcoat 0.85, clearcoatRoughness 0.12)
    const matLib = MaterialLibrary.getInstance();
    this.bodyMat = new THREE.MeshPhysicalMaterial({
      color: 0xffffff,
      roughness: 0.28,
      metalness: 0.18,
      clearcoat: 0.85,
      clearcoatRoughness: 0.12,
      envMap,
      envMapIntensity: 0.92,
    });
    matLib.registerExternalEnvMapMaterial(this.bodyMat);

    // 2. Reflective Dark Tinted Greenhouse & Windshield Glass (roughness 0.06, metalness 0.10, envMapIntensity 1.2)
    this.glassMat = new THREE.MeshPhysicalMaterial({
      color: 0x0e1824,
      roughness: 0.06,
      metalness: 0.10,
      clearcoat: 0.85,
      clearcoatRoughness: 0.08,
      envMap,
      envMapIntensity: 1.2,
    });
    matLib.registerExternalEnvMapMaterial(this.glassMat);

    // 3. Matte Rubber Tires, Dark Grilles, Fender Cavities & Pillars
    this.trimWheelMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      vertexColors: true,
      roughness: 0.90,
      metalness: 0.02,
      envMap: null,
      envMapIntensity: 0.0,
    });

    // 4. Crisp 3D Metallic 5-Spoke Alloy Rims, Brake Rotors & Chrome Bezels (metalness 0.78, roughness 0.25)
    this.rimMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      vertexColors: true,
      roughness: 0.25,
      metalness: 0.78,
      envMap,
      envMapIntensity: 1.15,
    });
    matLib.registerExternalEnvMapMaterial(this.rimMat);

    // 5. Headlights & Taillights Material (sharp subtle daytime DRL glow, bright emissive at night/rain)
    this.lightsMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      vertexColors: true,
      roughness: 0.18,
      metalness: 0.05,
      emissive: new THREE.Color(0xfff4d6),
      emissiveIntensity: 0.28,
    });

    // Parked vehicles keep headlights/taillights strictly OFF
    this.parkedLightsMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      vertexColors: true,
      roughness: 0.26,
      metalness: 0.0,
      emissive: new THREE.Color(0x000000),
      emissiveIntensity: 0.0,
    });

    // Matte vertex-colored helmeted scooter rider material
    this.riderMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      vertexColors: true,
      roughness: 0.78,
      metalness: 0.05,
      envMap: null,
      envMapIntensity: 0.0,
    });

    // 6. Feathered Oval Underbody Contact Shadow at Y = +0.025m (grounds vehicles cleanly on daytime asphalt)
    this.shadowGeo = new THREE.PlaneGeometry(1, 1);
    this.shadowGeo.rotateX(-Math.PI / 2);
    this.shadowGeo.translate(0, 0.025, 0);
    this.shadowMat = new THREE.MeshBasicMaterial({
      map: ProceduralVehicleBuilder.getContactShadowTexture(),
      transparent: true,
      opacity: 0.42,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -2,
      polygonOffsetUnits: -2,
    });

    // 7. Translucent Warm Asphalt Headlight Light-Cone Fan (feathered alpha texture, active at night & rain)
    this.headlightBeamGeo = ProceduralVehicleBuilder.buildHeadlightConeGeometry();
    this.headlightBeamMat = new THREE.MeshBasicMaterial({
      color: 0xffeeb8,
      map: ProceduralVehicleBuilder.getHeadlightBeamTexture(),
      vertexColors: true,
      transparent: true,
      opacity: 0.22,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
      polygonOffset: true,
      polygonOffsetFactor: -3,
      polygonOffsetUnits: -3,
    });

    const cap = this.capacity;
    const makeArchetypeSet = (
      type: VehicleArchetype,
      targetGroup: THREE.Group,
      setCapacity: number,
      lightsMaterial: THREE.MeshStandardMaterial,
      includeRider: boolean,
      prefix: string
    ): ArchetypeInstancedSet => {
      const bundle = ProceduralVehicleBuilder.getArchetype(type);

      const body = new THREE.InstancedMesh(bundle.bodyGeo, this.bodyMat, setCapacity);
      body.name = `${prefix}Body_${type}`;
      body.castShadow = prefix === 'Traffic';
      body.receiveShadow = true;
      body.frustumCulled = false;
      body.count = 0;

      const glass = new THREE.InstancedMesh(bundle.glassGeo, this.glassMat, setCapacity);
      glass.name = `${prefix}Glass_${type}`;
      glass.castShadow = false;
      glass.receiveShadow = true;
      glass.frustumCulled = false;
      glass.count = 0;

      const trimWheel = new THREE.InstancedMesh(bundle.trimWheelGeo, this.trimWheelMat, setCapacity);
      trimWheel.name = `${prefix}TrimWheel_${type}`;
      trimWheel.castShadow = false;
      trimWheel.receiveShadow = true;
      trimWheel.frustumCulled = false;
      trimWheel.count = 0;

      const rim = new THREE.InstancedMesh(bundle.rimGeo, this.rimMat, setCapacity);
      rim.name = `${prefix}Rim_${type}`;
      rim.castShadow = false;
      rim.receiveShadow = true;
      rim.frustumCulled = false;
      rim.count = 0;

      const lights = new THREE.InstancedMesh(bundle.lightsGeo, lightsMaterial, setCapacity);
      lights.name = `${prefix}Lights_${type}`;
      lights.castShadow = false;
      lights.receiveShadow = false;
      lights.frustumCulled = false;
      lights.count = 0;

      targetGroup.add(body, glass, trimWheel, rim, lights);

      let rider: THREE.InstancedMesh | undefined;
      if (includeRider && bundle.riderGeo) {
        rider = new THREE.InstancedMesh(bundle.riderGeo, this.riderMat, setCapacity);
        rider.name = `${prefix}Rider_${type}`;
        rider.castShadow = false;
        rider.receiveShadow = true;
        rider.frustumCulled = false;
        rider.count = 0;
        targetGroup.add(rider);
      }

      return { body, glass, trimWheel, rim, lights, rider, capacity: setCapacity };
    };

    this.archetypeMeshes = {
      hatchback: makeArchetypeSet('hatchback', this.rootGroup, cap, this.lightsMat, true, 'Traffic'),
      mpv: makeArchetypeSet('mpv', this.rootGroup, cap, this.lightsMat, true, 'Traffic'),
      sedan: makeArchetypeSet('sedan', this.rootGroup, cap, this.lightsMat, true, 'Traffic'),
      shuttle: makeArchetypeSet('shuttle', this.rootGroup, cap, this.lightsMat, true, 'Traffic'),
      compact_scooter: makeArchetypeSet('compact_scooter', this.rootGroup, cap, this.lightsMat, true, 'Traffic'),
      maxi_scooter: makeArchetypeSet('maxi_scooter', this.rootGroup, cap, this.lightsMat, true, 'Traffic'),
    };

    const lotCap = AmbientTrafficSystem.MAX_LOT_PARKED_VEHICLES;
    this.lotParkedMeshes = {
      hatchback: makeArchetypeSet('hatchback', this.lotParkedGroup, lotCap, this.parkedLightsMat, false, 'LotParked'),
      mpv: makeArchetypeSet('mpv', this.lotParkedGroup, lotCap, this.parkedLightsMat, false, 'LotParked'),
      sedan: makeArchetypeSet('sedan', this.lotParkedGroup, lotCap, this.parkedLightsMat, false, 'LotParked'),
      shuttle: makeArchetypeSet('shuttle', this.lotParkedGroup, lotCap, this.parkedLightsMat, false, 'LotParked'),
      compact_scooter: makeArchetypeSet('compact_scooter', this.lotParkedGroup, lotCap, this.parkedLightsMat, false, 'LotParked'),
      maxi_scooter: makeArchetypeSet('maxi_scooter', this.lotParkedGroup, lotCap, this.parkedLightsMat, false, 'LotParked'),
    };

    // Dedicated static parking lot contact shadow plane at Y = +0.018m (1 draw call, zero shadow-map cost)
    this.lotParkedShadowGeo = new THREE.PlaneGeometry(1, 1);
    this.lotParkedShadowGeo.rotateX(-Math.PI / 2);
    this.lotParkedShadowGeo.translate(0, 0.018, 0);
    this.lotParkedShadowMat = new THREE.MeshBasicMaterial({
      map: ProceduralVehicleBuilder.getContactShadowTexture(),
      transparent: true,
      opacity: 0.46,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -2,
      polygonOffsetUnits: -2,
    });

    this.lotParkedShadowMesh = new THREE.InstancedMesh(
      this.lotParkedShadowGeo,
      this.lotParkedShadowMat,
      lotCap
    );
    this.lotParkedShadowMesh.name = 'ParkedVehicleContactShadow';
    this.lotParkedShadowMesh.castShadow = false;
    this.lotParkedShadowMesh.receiveShadow = false;
    this.lotParkedShadowMesh.frustumCulled = false;
    this.lotParkedShadowMesh.renderOrder = 1;
    this.lotParkedShadowMesh.count = 0;
    this.lotParkedGroup.add(this.lotParkedShadowMesh);

    const shadowBeamCap = cap * 2;
    this.shadowMesh = new THREE.InstancedMesh(this.shadowGeo, this.shadowMat, shadowBeamCap);
    this.shadowMesh.name = 'TrafficContactShadows';
    this.shadowMesh.castShadow = false;
    this.shadowMesh.receiveShadow = false;
    this.shadowMesh.frustumCulled = false;
    this.shadowMesh.renderOrder = 1;
    this.shadowMesh.count = 0;
    this.rootGroup.add(this.shadowMesh);

    this.headlightBeamMesh = new THREE.InstancedMesh(this.headlightBeamGeo, this.headlightBeamMat, shadowBeamCap);
    this.headlightBeamMesh.name = 'TrafficHeadlightBeams';
    this.headlightBeamMesh.castShadow = false;
    this.headlightBeamMesh.receiveShadow = false;
    this.headlightBeamMesh.frustumCulled = false;
    this.headlightBeamMesh.renderOrder = 2;
    this.headlightBeamMesh.count = 0;
    this.headlightBeamMesh.visible = false;
    this.rootGroup.add(this.headlightBeamMesh);

    this.bodyMesh = this.archetypeMeshes.mpv.body;
    this.wheelMesh = this.archetypeMeshes.mpv.trimWheel;
    this.rimMesh = this.archetypeMeshes.mpv.rim;
    this.lightsMesh = this.archetypeMeshes.mpv.lights;

    if (this.graph) {
      this.rebuildAgents();
    }
  }

  public attachWasmCore(core: WasmCoreInstance | null): void {
    this.wasmCore = core;
    this.wasmSynced = false;
    if (this.graph && this.enabled) {
      this.rebuildAgents();
    }
  }

  public isUsingWasm(): boolean {
    if (this.hasActiveLevelCrossingsQuery && this.hasActiveLevelCrossingsQuery()) {
      return false;
    }
    return this.wasmCore !== null && this.wasmSynced;
  }

  public getLastWasmTickMs(): number {
    return this.lastWasmTickMs;
  }

  private roadTypeToCode(type: string): number {
    if (type === 'arterial') return 0;
    if (type === 'collector') return 1;
    if (type === 'local') return 2;
    return 3;
  }

  private graphHasMultiLevelOrRoundabout(): boolean {
    if (!this.graph) return false;
    if (this.hasActiveLevelCrossingsQuery && this.hasActiveLevelCrossingsQuery()) return true;
    for (const node of this.graph.nodes.values()) {
      if (node.isRoundabout) return true;
    }
    for (const edge of this.graph.edges.values()) {
      // Route custom non-standard median profiles (e.g. collector/local with customProfile.hasMedian=true,
      // arterial with hasMedian=false, or non-default medianWidth) through full TS physics while keeping ABI 560 intact!
      if (edge.type === 'arterial' || edge.type === 'collector' || edge.type === 'local' || edge.type === 'alley') {
        const prof = { ...ROAD_PROFILES[edge.type], ...edge.customProfile };
        const hasMedian = !!(prof.hasMedian && prof.medianWidth > 0);
        const width = prof.width || 8.0;
        const wasmAssumesMedian = edge.type === 'arterial' && width >= 20.0;
        if (hasMedian !== wasmAssumesMedian) return true;
        if (hasMedian && Math.abs((prof.medianWidth || 2.5) - 2.5) > 0.25) return true;
      }
    }
    return false;
  }

  private syncGraphToWasmAndRebuild(targetCount: number): boolean {
    const core = this.wasmCore;
    if (!core || !this.graph) return false;
    // Multi-level flyovers & ramps sync directly into C++20/WASM TrafficKernel;
    // reserve TS fallback for roundabouts, custom non-standard medians, or active surface rail crossings.
    if (this.graphHasMultiLevelOrRoundabout()) {
      this.wasmSynced = false;
      return false;
    }
    const ex = core.exports;
    ex.traffic_reset();

    const nodeIdxMap = new Map<string, number>();
    let numericNodeId = 1;
    for (const node of this.graph.nodes.values()) {
      const idx = ex.traffic_add_node(numericNodeId++, node.position.x, node.position.y, node.position.z);
      if (idx >= 0) {
        nodeIdxMap.set(node.id, idx);
        ex.traffic_set_node_elevation?.(idx, node.elevationOffset ?? 0, node.isRoundabout ? 1 : 0);
      }
    }

    let numericEdgeId = 1;
    this.wasmEdgeIds = [];
    for (const edge of this.getVehicularEdges()) {
      const sIdx = nodeIdxMap.get(edge.startNodeId);
      const eIdx = nodeIdxMap.get(edge.endNodeId);
      if (sIdx === undefined || eIdx === undefined) continue;
      const prof = { ...ROAD_PROFILES[edge.type], ...edge.customProfile };
      const cps = edge.controlPoints;
      const p0 = cps[0];
      const p1 = cps[1] ?? p0;
      const p2 = cps[2] ?? p1;
      const p3 = cps[3] ?? p2;
      const addedIdx = ex.traffic_add_edge(
        numericEdgeId++,
        sIdx,
        eIdx,
        this.roadTypeToCode(edge.type),
        prof.width || 8.0,
        edge.length,
        p0.x, p0.y, p0.z,
        p1.x, p1.y, p1.z,
        p2.x, p2.y, p2.z,
        p3.x, p3.y, p3.z
      );
      if (addedIdx >= 0) {
        this.wasmEdgeIds[addedIdx] = edge.id;
        const startNode = this.graph.nodes.get(edge.startNodeId);
        const endNode = this.graph.nodes.get(edge.endNodeId);
        const sElev = edge.startElevationOffset ?? startNode?.elevationOffset ?? edge.elevationOffset ?? 0;
        const eElev = edge.endElevationOffset ?? endNode?.elevationOffset ?? edge.elevationOffset ?? 0;
        ex.traffic_set_edge_elevation?.(addedIdx, sElev, eElev);
      }
    }

    const useTerrain = this.terrain && typeof this.terrain.syncHeightsToWasm === 'function'
      ? (this.terrain.syncHeightsToWasm() ? 1 : 0)
      : 0;

    const clampedTarget = Math.min(this.capacity, core.maxVehicles, targetCount);
    ex.traffic_set_time_of_day?.(this.currentHour);
    ex.traffic_set_signals_enabled?.(this.signalsEnabled ? 1 : 0);
    ex.traffic_rebuild_agents(clampedTarget, useTerrain);
    this.wasmSynced = true;
    this.pullWasmStateAndMatrices(true);
    return true;
  }

  private pullWasmStateAndMatrices(updateColors: boolean): void {
    const core = this.wasmCore;
    if (!core) return;
    const ex = core.exports;
    const count = this.enabled ? Math.min(this.capacity, ex.traffic_agent_count()) : 0;

    if (count === 0) {
      this.agents = [];
      this.zeroAllMeshCounts();
      return;
    }

    const transformsPtr = typeof ex.traffic_transforms_ptr === 'function' ? ex.traffic_transforms_ptr() : 0;
    const stride = typeof ex.traffic_transform_stride === 'function' ? ex.traffic_transform_stride() : 9;
    const transformsView = transformsPtr > 0 && stride >= 9
      ? core.f32View(transformsPtr, count * stride)
      : null;

    const posX = core.f32View(ex.traffic_pos_x_ptr(), count);
    const posY = core.f32View(ex.traffic_pos_y_ptr(), count);
    const posZ = core.f32View(ex.traffic_pos_z_ptr(), count);
    const pitch = core.f32View(ex.traffic_pitch_ptr(), count);
    const dir = core.i32View(ex.traffic_dir_ptr(), count);
    const kindArr = core.i32View(ex.traffic_kind_ptr(), count);
    const yawArr = typeof ex.traffic_yaw_ptr === 'function'
      ? core.f32View(ex.traffic_yaw_ptr(), count)
      : null;
    const colorIdxArr = typeof ex.traffic_color_idx_ptr === 'function'
      ? core.i32View(ex.traffic_color_idx_ptr(), count)
      : null;
    const idArr = typeof ex.traffic_id_ptr === 'function'
      ? core.i32View(ex.traffic_id_ptr(), count)
      : null;
    const edgeIdxArr = typeof ex.traffic_edge_idx_ptr === 'function'
      ? core.i32View(ex.traffic_edge_idx_ptr(), count)
      : null;
    const archetypes = ALL_TRAFFIC_ARCHETYPES;

    if (this.agents.length !== count) {
      this.agents = new Array(count);
      for (let i = 0; i < count; i++) {
        const base = i * stride;
        const rawKind = transformsView ? Math.round(transformsView[base + 8]) : kindArr[i];
        const k = archetypes[Math.max(0, Math.min(archetypes.length - 1, rawKind))];
        const colHex = VEHICLE_PAINT_PALETTE[
          Math.abs(colorIdxArr ? colorIdxArr[i] : i) % VEHICLE_PAINT_PALETTE.length
        ];
        const px = transformsView ? transformsView[base + 0] : posX[i];
        const py = transformsView ? transformsView[base + 1] : posY[i];
        const pz = transformsView ? transformsView[base + 2] : posZ[i];
        const y0 = transformsView ? transformsView[base + 3] : (yawArr ? yawArr[i] : 0);
        const p0 = transformsView ? transformsView[base + 4] : pitch[i];
        const lean0 = transformsView ? transformsView[base + 5] : 0;
        const spd0 = transformsView ? transformsView[base + 6] : 8.0;
        const flags0 = transformsView ? Math.round(transformsView[base + 7]) : 0;
        const realEdgeId = (edgeIdxArr && this.wasmEdgeIds[edgeIdxArr[i]]) || 'wasm';
        this.agents[i] = {
          id: idArr ? idArr[i] : i + 1,
          kind: k,
          edgeId: realEdgeId,
          t: 0.5,
          direction: dir[i] >= 0 ? 1 : -1,
          maxSpeed: 10.0,
          currentSpeed: spd0,
          laneOffset: 2.0,
          position: new THREE.Vector3(px, py, pz),
          headingYaw: y0,
          prevHeadingYaw: y0,
          pitch: p0,
          leanAngle: lean0,
          orientation: new THREE.Quaternion(),
          isBraking: (flags0 & 1) !== 0,
          isInFloodWater: (flags0 & 2) !== 0,
          isYieldingToPedestrian: (flags0 & 4) !== 0,
          stuckTimer: 0,
          lockedNodeId: null,
          turningInCulDeSac: (flags0 & 8) !== 0,
          turnCenter: new THREE.Vector3(),
          turnStartAngle: 0,
          turnProgress: 0,
          turnRadius: 3.0,
          color: new THREE.Color(colHex),
        };
      }
    } else {
      for (let i = 0; i < count; i++) {
        const a = this.agents[i];
        const base = i * stride;
        const rawKind = transformsView ? Math.round(transformsView[base + 8]) : kindArr[i];
        if (idArr) a.id = idArr[i];
        if (edgeIdxArr && this.wasmEdgeIds[edgeIdxArr[i]]) {
          a.edgeId = this.wasmEdgeIds[edgeIdxArr[i]];
        }
        a.kind = archetypes[Math.max(0, Math.min(archetypes.length - 1, rawKind))];
        if (transformsView) {
          a.position.set(transformsView[base + 0], transformsView[base + 1], transformsView[base + 2]);
          a.prevHeadingYaw = a.headingYaw;
          a.headingYaw = transformsView[base + 3];
          a.pitch = transformsView[base + 4];
          a.leanAngle = transformsView[base + 5];
          a.currentSpeed = transformsView[base + 6];
          const flags0 = Math.round(transformsView[base + 7]);
          a.isBraking = (flags0 & 1) !== 0;
          a.isInFloodWater = (flags0 & 2) !== 0;
          a.isYieldingToPedestrian = (flags0 & 4) !== 0;
          a.turningInCulDeSac = (flags0 & 8) !== 0;
        } else {
          a.position.set(posX[i], posY[i], posZ[i]);
          if (yawArr) {
            a.prevHeadingYaw = a.headingYaw;
            a.headingYaw = yawArr[i];
          }
          a.pitch = pitch[i];
        }
        a.direction = dir[i] >= 0 ? 1 : -1;
        if (colorIdxArr) {
          a.color.setHex(
            VEHICLE_PAINT_PALETTE[Math.abs(colorIdxArr[i]) % VEHICLE_PAINT_PALETTE.length]
          );
        }
      }
    }

    const canSnapExactGround = Boolean(
      this.terrain && typeof (this.terrain as Terrain).getExactGroundSupportY === 'function'
    );
    const snapAsphaltY = (mx: number, mz: number, fallbackY: number): number =>
      canSnapExactGround
        ? (this.terrain as Terrain).getExactGroundSupportY(mx, mz, 'asphalt')
        : fallbackY;

    if (canSnapExactGround) {
      for (let i = 0; i < count; i++) {
        const a = this.agents[i];
        const edge = this.graph?.edges.get(a.edgeId);
        const isElevated = Boolean(
          edge &&
            ((edge.elevationOffset ?? 0) > 0.1 ||
              (edge.startElevationOffset ?? 0) > 0.1 ||
              (edge.endElevationOffset ?? 0) > 0.1)
        );
        if (!isElevated) {
          a.position.y = snapAsphaltY(a.position.x, a.position.z, a.position.y);
        }
      }
    }

    const tmpCol = new THREE.Color();
    const snapMatrixArrayY = (arr: Float32Array, instanceCount: number): void => {
      if (!canSnapExactGround) return;
      for (let s = 0; s < instanceCount; s++) {
        const base = s * 16;
        const mx = arr[base + 12];
        const my = arr[base + 13];
        const mz = arr[base + 14];
        const terrainY = (this.terrain as Terrain).getHeightAt(mx, mz);
        if (my > terrainY + 0.55) continue;
        arr[base + 13] = snapAsphaltY(mx, mz, my);
      }
    };

    for (let kIdx = 0; kIdx < ALL_TRAFFIC_ARCHETYPES.length; kIdx++) {
      const type = ALL_TRAFFIC_ARCHETYPES[kIdx];
      const set = this.archetypeMeshes[type];
      const customSet = this.customArchetypeMeshes[type];
      const c = Math.min(this.capacity, ex.traffic_archetype_count(kIdx));
      const isScooter = isScooterArchetype(type);

      if (customSet && customSet.length > 0) {
        set.body.count = 0;
        set.glass.count = 0;
        set.trimWheel.count = 0;
        set.rim.count = 0;
        set.lights.count = 0;
        if (c > 0) {
          const matView = core.f32View(ex.traffic_body_matrices_ptr(kIdx), c * 16);
          const colIdxView = core.i32View(ex.traffic_body_colors_ptr(kIdx), c);
          if (isScooter && set.rider) {
            const riderArr = set.rider.instanceMatrix.array as Float32Array;
            riderArr.set(matView);
            snapMatrixArrayY(riderArr, c);
            set.rider.count = c;
            set.rider.instanceMatrix.needsUpdate = true;
          }
          for (const cm of customSet) {
            const cmArr = cm.mesh.instanceMatrix.array as Float32Array;
            cmArr.set(matView);
            snapMatrixArrayY(cmArr, c);
            cm.mesh.count = c;
            cm.mesh.instanceMatrix.needsUpdate = true;
            if (cm.isPaintTintable && (updateColors || !cm.mesh.instanceColor)) {
              for (let s = 0; s < c; s++) {
                const hex = VEHICLE_PAINT_PALETTE[Math.abs(colIdxView[s]) % VEHICLE_PAINT_PALETTE.length];
                tmpCol.setHex(hex);
                cm.mesh.setColorAt(s, tmpCol);
              }
              if (cm.mesh.instanceColor) cm.mesh.instanceColor.needsUpdate = true;
            }
          }
        } else {
          if (isScooter && set.rider) {
            set.rider.count = 0;
            set.rider.instanceMatrix.needsUpdate = true;
          }
          for (const cm of customSet) {
            cm.mesh.count = 0;
            cm.mesh.instanceMatrix.needsUpdate = true;
          }
        }
        continue;
      }

      set.body.count = c;
      set.glass.count = c;
      set.trimWheel.count = c;
      set.rim.count = c;
      set.lights.count = c;
      if (set.rider) set.rider.count = c;

      if (c > 0) {
        const matView = core.f32View(ex.traffic_body_matrices_ptr(kIdx), c * 16);
        const bodyArr = set.body.instanceMatrix.array as Float32Array;
        bodyArr.set(matView);
        snapMatrixArrayY(bodyArr, c);
        (set.glass.instanceMatrix.array as Float32Array).set(bodyArr.subarray(0, c * 16));
        (set.trimWheel.instanceMatrix.array as Float32Array).set(bodyArr.subarray(0, c * 16));
        (set.rim.instanceMatrix.array as Float32Array).set(bodyArr.subarray(0, c * 16));
        (set.lights.instanceMatrix.array as Float32Array).set(bodyArr.subarray(0, c * 16));
        if (set.rider) {
          (set.rider.instanceMatrix.array as Float32Array).set(bodyArr.subarray(0, c * 16));
        }

        if (updateColors) {
          const colIdxView = core.i32View(ex.traffic_body_colors_ptr(kIdx), c);
          for (let s = 0; s < c; s++) {
            const hex = VEHICLE_PAINT_PALETTE[Math.abs(colIdxView[s]) % VEHICLE_PAINT_PALETTE.length];
            tmpCol.setHex(hex);
            set.body.setColorAt(s, tmpCol);
          }
          if (set.body.instanceColor) set.body.instanceColor.needsUpdate = true;
        }
      }
      set.body.instanceMatrix.needsUpdate = true;
      set.glass.instanceMatrix.needsUpdate = true;
      set.trimWheel.instanceMatrix.needsUpdate = true;
      set.rim.instanceMatrix.needsUpdate = true;
      set.lights.instanceMatrix.needsUpdate = true;
      if (set.rider) set.rider.instanceMatrix.needsUpdate = true;
    }

    const shadowView = core.f32View(ex.traffic_shadow_matrices_ptr(), count * 16);
    const shadowArr = this.shadowMesh.instanceMatrix.array as Float32Array;
    shadowArr.set(shadowView);
    snapMatrixArrayY(shadowArr, count);
    this.shadowMesh.count = count;
    this.shadowMesh.visible = count > 0;
    this.shadowMesh.instanceMatrix.needsUpdate = true;

    const beamActive = this.isNightLightsActive && count > 0;
    if (beamActive) {
      const beamView = core.f32View(ex.traffic_beam_matrices_ptr(), count * 16);
      const beamArr = this.headlightBeamMesh.instanceMatrix.array as Float32Array;
      beamArr.set(beamView);
      snapMatrixArrayY(beamArr, count);
      this.headlightBeamMesh.count = count;
      this.headlightBeamMesh.visible = true;
      this.headlightBeamMesh.instanceMatrix.needsUpdate = true;
    } else {
      this.headlightBeamMesh.count = 0;
      this.headlightBeamMesh.visible = false;
    }
  }

  public setSources(graph: RoadGraph | null, terrain?: Terrain | null): void {
    this.graph = graph;
    if (terrain !== undefined) {
      this.terrain = terrain;
    }
    this.rebuildAgents();
  }

  public setEnabled(enabled: boolean): void {
    this.enabled = enabled;
    this.rootGroup.visible = enabled;
    this.parkedGroup.visible = enabled;
    this.lotParkedGroup.visible = enabled;
    if (enabled && this.agents.length === 0 && this.graph) {
      this.rebuildAgents();
    } else if (!enabled) {
      this.zeroAllMeshCounts();
      this.lotParkedShadowMesh.count = 0;
      this.lotParkedShadowMesh.visible = false;
    } else {
      this.syncInstanceMatrices();
      this.rebuildLotParkedMatrices();
    }
  }

  public setDensity(density: UrbanLifeDensity): void {
    if (this.density === density && this.agents.length > 0) return;
    this.density = density;
    this.rebuildAgents();
  }

  public getActiveCount(): number {
    return this.enabled ? this.agents.length : 0;
  }

  public getDrawCallCount(): number {
    if (!this.enabled || this.getActiveCount() === 0) return 0;
    let calls = 0;
    for (const type of ProceduralVehicleBuilder.getAllArchetypes()) {
      const set = this.archetypeMeshes[type];
      const customSet = this.customArchetypeMeshes[type];
      if (customSet && customSet.length > 0) {
        const activeCustom = customSet.filter((cm) => cm.mesh.count > 0).length;
        if (activeCustom > 0) {
          calls += activeCustom + (set.rider && set.rider.count > 0 ? 1 : 0);
        }
      } else if (set.body.count > 0) {
        calls += set.rider ? 6 : 5; // body + glass + trimWheel + rim + lights (+ rider for scooters)
      }
    }
    if (this.shadowMesh.visible && this.shadowMesh.count > 0) {
      calls += 1;
    }
    if (this.headlightBeamMesh.visible && this.headlightBeamMesh.count > 0) {
      calls += 1;
    }
    return calls;
  }

  public static isNightHour(hour: number): boolean {
    const h = ((hour % 24) + 24) % 24;
    return h >= AmbientTrafficSystem.NIGHT_START_HOUR || h <= AmbientTrafficSystem.NIGHT_END_HOUR;
  }

  public setTimeOfDay(hour: number): void {
    this.currentHour = hour;
    this.dailyActivityProfile = getDailyActivityProfile(hour);
    this.wasmCore?.exports?.traffic_set_time_of_day?.(hour);
    this.refreshVehicleLightingState();
  }

  public setFloodDepthSampler(fn: ((x: number, z: number) => number) | null): void {
    this.floodDepthSampler = fn;
  }

  public setSplashParticlePool(pool: SplashParticlePool | null): void {
    this.splashParticlePool = pool;
  }

  private emitAiFloodSplashes(dt: number): void {
    if (!this.splashParticlePool || !this.floodDepthSampler || this.agents.length === 0) return;
    this.aiSplashEmitAccum += dt;
    if (this.aiSplashEmitAccum < 0.09) return;
    this.aiSplashEmitAccum = 0;

    let emittedCars = 0;
    for (let i = 0; i < this.agents.length && emittedCars < 6; i++) {
      const a = this.agents[i];
      if (Math.abs(a.currentSpeed) < 1.5) continue;
      const depth = this.floodDepthSampler(a.position.x, a.position.z);
      if (depth > 0.035) {
        a.isInFloodWater = true;
        const spec = VEHICLE_ARCHETYPE_SPECS[a.kind];
        this.splashParticlePool.emitVehicleSplash(
          a.position.x,
          a.position.y,
          a.position.z,
          a.headingYaw,
          a.currentSpeed,
          depth,
          (spec?.width ?? 1.7) * 0.46,
          (spec?.length ?? 3.8) * 0.44
        );
        emittedCars++;
      }
    }
  }

  public setPedestrianYieldSource(
    source: { agents: ReadonlyArray<{ position: THREE.Vector3; currentWalkSpeed: number }> } | null
  ): void {
    this.pedestrianYieldSource = source;
  }

  public setSignalsEnabled(enabled: boolean): void {
    this.signalsEnabled = enabled;
    this.trafficSignalGroup.visible = enabled && this.enabled;
    this.wasmCore?.exports?.traffic_set_signals_enabled?.(enabled ? 1 : 0);
  }

  public setTrafficSignalSystem(signalSystem: TrafficSignalSystem | null): void {
    this.trafficSignalSystem = signalSystem;
    if (signalSystem) {
      // Avoid duplicate mini-poles when IntersectionBuilder + TrafficSignalSystem render full 3-color APILL rigs
      this.trafficSignalGroup.visible = false;
    } else {
      this.trafficSignalGroup.visible = this.signalsEnabled && this.enabled && this.signalNodes.length > 0;
    }
  }

  public setLevelCrossingQuery(
    query: ((x: number, z: number, dirX: number, dirZ: number) => boolean) | null,
    hasCrossingsCheck?: (() => boolean) | null
  ): void {
    this.levelCrossingQuery = query;
    this.hasActiveLevelCrossingsQuery = hasCrossingsCheck ?? null;
  }

  public setJobsHousingCommuterMultiplier(mult: number, rebuildIfChanged: boolean = false): void {
    const clamped = THREE.MathUtils.clamp(Number.isFinite(mult) ? mult : 1.0, 0.75, 1.45);
    const changed = Math.abs(clamped - this.jobsHousingCommuterMultiplier) >= 0.05;
    this.jobsHousingCommuterMultiplier = clamped;
    if (rebuildIfChanged && changed && this.graph && this.enabled) {
      this.rebuildAgents();
    }
  }

  public getYieldingSignalCount(): number {
    return this.yieldingSignalCount;
  }

  public getSignalClock(): number {
    return this.trafficSignalSystem ? this.trafficSignalSystem.signalClock : this.signalClock;
  }

  public getSignalPoleCount(): number {
    return this.signalNodes.length;
  }

  private clearTrafficSignals(): void {
    for (const s of this.signalNodes) {
      s.ewBulbMat.dispose();
      s.nsBulbMat.dispose();
    }
    this.signalNodes = [];
    while (this.trafficSignalGroup.children.length > 0) {
      this.trafficSignalGroup.remove(this.trafficSignalGroup.children[0]);
    }
  }

  private rebuildTrafficSignals(): void {
    this.clearTrafficSignals();
    if (!this.graph) return;
    const nodes = Array.from(this.graph.nodes.values());
    let created = 0;
    for (let idx = 0; idx < nodes.length && created < 24; idx++) {
      const node = nodes[idx];
      if (node.connectedEdgeIds.length < 3 || node.isRoundabout) continue;
      const metrics = computeApillCornerMetrics(node, this.graph);
      const gx = node.position.x + metrics.cornerX;
      const gz = node.position.z + metrics.cornerZ;
      const gy =
        this.terrain && typeof this.terrain.getExactGroundSupportY === 'function'
          ? this.terrain.getExactGroundSupportY(gx, gz, 'sidewalk')
          : this.sampleSurfaceY(gx, gz, node.position.y);

      const poleGroup = new THREE.Group();
      poleGroup.position.set(gx, gy, gz);

      const pole = new THREE.Mesh(this.signalPoleGeo, this.signalPoleMat);
      pole.position.y = 2.2;
      poleGroup.add(pole);

      const box = new THREE.Mesh(this.signalBoxGeo, this.signalPoleMat);
      box.position.y = 4.35;
      poleGroup.add(box);

      const ewBulbMat = new THREE.MeshStandardMaterial({
        color: 0x22c55e,
        emissive: 0x22c55e,
        emissiveIntensity: 0.9,
        roughness: 0.35,
      });
      const nsBulbMat = new THREE.MeshStandardMaterial({
        color: 0xef4444,
        emissive: 0xef4444,
        emissiveIntensity: 0.9,
        roughness: 0.35,
      });

      const ewBulb = new THREE.Mesh(this.signalBulbGeo, ewBulbMat);
      ewBulb.position.set(0.26, 4.35, 0);
      const nsBulb = new THREE.Mesh(this.signalBulbGeo, nsBulbMat);
      nsBulb.position.set(0, 4.35, 0.26);
      poleGroup.add(ewBulb, nsBulb);

      this.trafficSignalGroup.add(poleGroup);
      this.signalNodes.push({
        nodeId: node.id,
        nodeIdx: idx,
        ewBulbMat,
        nsBulbMat,
      });
      created++;
    }
    this.trafficSignalGroup.visible =
      !this.trafficSignalSystem && this.signalsEnabled && this.enabled && this.signalNodes.length > 0;
  }

  private updateTrafficSignalVisuals(): void {
    if (!this.signalsEnabled || this.signalNodes.length === 0 || this.trafficSignalSystem) return;
    const core = this.isUsingWasm() ? this.wasmCore : null;
    const wasmPhases =
      core && this.graph && typeof core.exports.traffic_node_signal_ptr === 'function'
        ? core.u8View(core.exports.traffic_node_signal_ptr(), Math.min(512, this.graph.nodes.size))
        : null;

    for (let i = 0; i < this.signalNodes.length; i++) {
      const s = this.signalNodes[i];
      const phase =
        wasmPhases && s.nodeIdx < wasmPhases.length
          ? wasmPhases[s.nodeIdx]
          : computeApillPhaseState(this.signalClock, (s.nodeIdx % 4) * 1.5).phaseCode;

      const ewHex = phase === APILL_PHASE.EW_GREEN ? 0x22c55e : phase === APILL_PHASE.EW_YELLOW ? 0xf59e0b : 0xef4444;
      const nsHex = phase === APILL_PHASE.NS_GREEN ? 0x22c55e : phase === APILL_PHASE.NS_YELLOW ? 0xf59e0b : 0xef4444;
      s.ewBulbMat.color.setHex(ewHex);
      s.ewBulbMat.emissive.setHex(ewHex);
      s.nsBulbMat.color.setHex(nsHex);
      s.nsBulbMat.emissive.setHex(nsHex);
    }
  }

  public setWeather(weather: WeatherType): void {
    this.isRainActive = weather === 'rain';
    this.refreshVehicleLightingState();
  }

  public setWetness(wetnessFactor: number): void {
    this.currentWetness = THREE.MathUtils.clamp(wetnessFactor, 0, 1);
    this.wasmCore?.exports?.traffic_set_wetness?.(this.currentWetness);
    this.refreshVehicleLightingState();
  }

  private refreshVehicleLightingState(): void {
    const active =
      AmbientTrafficSystem.isNightHour(this.currentHour) ||
      this.isRainActive ||
      this.currentWetness > 0.2;
    const changed = this.isNightLightsActive !== active;
    this.isNightLightsActive = active;
    if (active) {
      this.lightsMat.emissive.setHex(0xffffff);
      this.lightsMat.emissiveIntensity = 2.2;
      for (const list of Object.values(this.customArchetypeMeshes)) {
        if (!list) continue;
        for (const item of list) {
          if (!item.isEmissiveLight) continue;
          const std = item.mesh.material as THREE.MeshStandardMaterial;
          if (std && (std.isMeshStandardMaterial || (std as THREE.MeshPhysicalMaterial).isMeshPhysicalMaterial)) {
            std.emissive.setHex(0xfff0c8);
            std.emissiveIntensity = 1.8;
          }
        }
      }
      const totalActive = this.getActiveCount();
      if (this.enabled && totalActive > 0 && (changed || this.headlightBeamMesh.count !== totalActive)) {
        if (this.isUsingWasm() && this.wasmCore) {
          this.wasmCore.exports.traffic_write_matrices(1);
          this.pullWasmStateAndMatrices(false);
        } else {
          this.syncInstanceMatrices(false);
        }
      } else {
        this.headlightBeamMesh.visible = this.enabled && this.headlightBeamMesh.count > 0;
      }
    } else {
      this.lightsMat.emissive.setHex(0x000000);
      this.lightsMat.emissiveIntensity = 0.0;
      for (const list of Object.values(this.customArchetypeMeshes)) {
        if (!list) continue;
        for (const item of list) {
          if (!item.isEmissiveLight) continue;
          const std = item.mesh.material as THREE.MeshStandardMaterial;
          if (std && (std.isMeshStandardMaterial || (std as THREE.MeshPhysicalMaterial).isMeshPhysicalMaterial)) {
            std.emissive.setHex(0x000000);
            std.emissiveIntensity = 0.0;
          }
        }
      }
      this.headlightBeamMesh.count = 0;
      this.headlightBeamMesh.visible = false;
    }
  }

  public setCarFreeDayActive(active: boolean): void {
    if (this.carFreeDayActive === active) return;
    this.carFreeDayActive = active;
    if (this.graph && this.enabled) {
      this.rebuildAgents();
    }
  }

  public getArterialVehicleCount(): number {
    if (!this.graph) return 0;
    let count = 0;
    for (let i = 0; i < this.agents.length; i++) {
      const edge = this.graph.edges.get(this.agents[i].edgeId);
      if (edge?.type === 'arterial') count++;
    }
    return count;
  }

  public getVehicularEdges(): RoadEdge[] {
    if (!this.graph) return [];
    const out: RoadEdge[] = [];
    for (const edge of this.graph.edges.values()) {
      if (this.carFreeDayActive && edge.type === 'arterial') continue;
      if (VEHICULAR_ROAD_TYPES.has(edge.type) && edge.length >= 12.0 && edge.controlPoints?.length >= 2) {
        out.push(edge);
      }
    }
    return out;
  }

  /**
   * Computes Indonesian Left-Hand Lane vector (U x T = (tz, 0, -tx)) in Three.js Y-up coordinates.
   */
  public static computeLeftHandNormal(
    tangentX: number,
    tangentZ: number,
    out: THREE.Vector3 = new THREE.Vector3()
  ): THREE.Vector3 {
    const len = Math.hypot(tangentX, tangentZ);
    if (len < 1e-6) {
      return out.set(1, 0, 0);
    }
    const tx = tangentX / len;
    const tz = tangentZ / len;
    return out.set(tz, 0, -tx);
  }

  private zeroAllMeshCounts(): void {
    for (const type of ProceduralVehicleBuilder.getAllArchetypes()) {
      const set = this.archetypeMeshes[type];
      set.body.count = 0;
      set.glass.count = 0;
      set.trimWheel.count = 0;
      set.rim.count = 0;
      set.lights.count = 0;
      if (set.rider) set.rider.count = 0;
    }
    this.shadowMesh.count = 0;
    this.shadowMesh.visible = false;
    this.headlightBeamMesh.count = 0;
    this.headlightBeamMesh.visible = false;
  }

  /**
   * Computes exact world position for a candidate slot (edge, t, direction, laneOffset) without mutating agents.
   */
  private computeEdgeWorldPos(
    edge: RoadEdge,
    tRaw: number,
    direction: 1 | -1,
    laneOffset: number,
    outPos: THREE.Vector3
  ): { dirX: number; dirZ: number } {
    const cps = edge.controlPoints;
    const t = THREE.MathUtils.clamp(tRaw, 0.005, 0.995);
    const dt = Math.min(0.02, 1.2 / Math.max(edge.length, 2.0));
    const t0 = THREE.MathUtils.clamp(t - dt * direction, 0, 1);
    const t1 = THREE.MathUtils.clamp(t + dt * direction, 0, 1);

    const pCenter = this.graph!.sampleBezier(cps, t);
    const pBack = this.graph!.sampleBezier(cps, t0);
    const pAhead = this.graph!.sampleBezier(cps, t1);

    const tx = pAhead.x - pBack.x;
    const tz = pAhead.z - pBack.z;
    const horizLen = Math.hypot(tx, tz) || 1;
    const dirX = tx / horizLen;
    const dirZ = tz / horizLen;

    const left = AmbientTrafficSystem.computeLeftHandNormal(dirX, dirZ, this._tmpLeft);
    const wx = pCenter.x + left.x * laneOffset;
    const wz = pCenter.z + left.z * laneOffset;
    const hasElev =
      (edge.elevationOffset ?? 0) > 0.1 ||
      (edge.startElevationOffset ?? 0) > 0.1 ||
      (edge.endElevationOffset ?? 0) > 0.1;
    const wy = hasElev
      ? RoadGeometryBuilder.sampleEdgeElevationY(edge, this.graph!, t, this.terrain)
      : this.sampleSurfaceY(wx, wz, pCenter.y);
    outPos.set(wx, wy, wz);
    return { dirX, dirZ };
  }

  public computeLaneOffsetForEdge(edge: RoadEdge, kind: VehicleArchetype = 'mpv'): number {
    const profile = { ...ROAD_PROFILES[edge.type], ...edge.customProfile };
    const width = profile.width || 8.0;
    const halfWidth = width * 0.5;
    const hasMedian = !!(profile.hasMedian && profile.medianWidth > 0);
    const medianHalf = hasMedian ? Math.min(profile.medianWidth, halfWidth * 0.45) * 0.5 : 0;
    // Keep cars & buses strictly on asphalt lanes well clear of any raised green central median
    const base = hasMedian
      ? Math.min(halfWidth - 2.6, Math.max(medianHalf + 2.4, width * 0.16))
      : Math.max(1.35, Math.min(width * 0.25, 2.45));
    if (isScooterArchetype(kind) && width >= 10.0) {
      // Separated left-curb scooter lane outside car doors on wide collector/arterial roads
      return Math.min(halfWidth - 0.85, base + AmbientTrafficSystem.SCOOTER_LANE_BIAS_M);
    }
    // Cars and scooters on narrow roads (< 10m) share the primary lane inline (0.0m bias)
    return base;
  }

  private distToNearestJunction(x: number, z: number, y?: number): number {
    if (!this.graph) return 999;
    let minSq = Infinity;
    for (const node of this.graph.nodes.values()) {
      if (node.connectedEdgeIds.length >= 2) {
        if (y !== undefined) {
          const nodeY = node.position.y + (node.elevationOffset ?? 0);
          if (Math.abs(y - nodeY) > 3.5) continue;
        }
        const dx = x - node.position.x;
        const dz = z - node.position.z;
        const dSq = dx * dx + dz * dz;
        if (dSq < minSq) minSq = dSq;
      }
    }
    return Number.isFinite(minSq) ? Math.sqrt(minSq) : 999;
  }

  /**
   * Checks whether candidate 3D position is strictly clear of all other active vehicles (`>= minClearanceM`)
   * and optionally outside all multi-edge intersections (`>= nodeClearanceM`).
   */
  private isPositionClearOfVehicles(
    pos: THREE.Vector3,
    minClearanceM: number,
    excludeAgentId: number = -1,
    nodeClearanceM: number = 0
  ): boolean {
    const minSq = minClearanceM * minClearanceM;
    for (let i = 0; i < this.agents.length; i++) {
      const other = this.agents[i];
      if (other.id === excludeAgentId) continue;
      if (Math.abs(other.position.y - pos.y) > 3.5) continue;
      if (other.position.distanceToSquared(pos) < minSq) {
        return false;
      }
    }
    if (nodeClearanceM > 0 && this.graph) {
      const nodeSq = nodeClearanceM * nodeClearanceM;
      for (const node of this.graph.nodes.values()) {
        if (node.connectedEdgeIds.length >= 2) {
          const nodeY = node.position.y + (node.elevationOffset ?? 0);
          if (Math.abs(pos.y - nodeY) > 3.5) continue;
          const dx = pos.x - node.position.x;
          const dz = pos.z - node.position.z;
          if (dx * dx + dz * dz < nodeSq) {
            return false;
          }
        }
      }
    }
    return true;
  }

  public setBrtTransitStops(
    stops: ReadonlyArray<{ x: number; z: number }>,
    active: boolean,
    rebuildIfChanged: boolean = true
  ): number {
    this.brtTransitStops = stops.map((s) => ({ x: s.x, z: s.z }));
    this.brtTransitActive = active && this.brtTransitStops.length > 0;

    let nextRatio = 0;
    if (this.brtTransitActive && this.graph) {
      const edges = this.getVehicularEdges();
      if (edges.length > 0) {
        const radiusSq = 250.0 * 250.0;
        let covered = 0;
        for (const edge of edges) {
          const mid = this.graph.sampleBezier(edge.controlPoints, 0.5);
          for (let j = 0; j < this.brtTransitStops.length; j++) {
            const dx = mid.x - this.brtTransitStops[j].x;
            const dz = mid.z - this.brtTransitStops[j].z;
            if (dx * dx + dz * dz <= radiusSq) {
              covered++;
              break;
            }
          }
        }
        const coveredRatio = covered / edges.length;
        nextRatio = Math.min(0.25, Math.max(0, coveredRatio * 0.25));
      }
    }

    const prevPct = this.brtCarReductionPct;
    this.brtCarReductionRatio = nextRatio;
    this.brtCarReductionPct = Math.round(nextRatio * 100);

    if (rebuildIfChanged && prevPct !== this.brtCarReductionPct && this.graph && this.enabled) {
      this.rebuildAgents();
    }
    return this.brtCarReductionPct;
  }

  public getBrtPrivateCarReductionPct(): number {
    return this.brtCarReductionPct;
  }

  public getActiveBrtStopCount(): number {
    return this.brtTransitActive ? this.brtTransitStops.length : 0;
  }

  public rebuildAgents(): void {
    this.agents = [];
    this.intersectionLocks.clear();
    this.rebuildTrafficSignals();
    const edges = this.getVehicularEdges();
    if (!this.enabled || edges.length === 0) {
      this.zeroAllMeshCounts();
      return;
    }

    const totalLen = edges.reduce((acc, e) => acc + e.length, 0);
    const maxTarget = this.capacity > AmbientTrafficSystem.MAX_VEHICLES
      ? this.capacity
      : DENSITY_VEHICLE_TARGETS[this.density];
    // Proportional fleet cap (~1 vehicle per 22m of bidirectional corridor, bounded by density target)
    const lengthBasedCap = Math.max(Math.min(edges.length * 2, maxTarget), Math.floor(totalLen / 22));
    const baseTargetCount = Math.min(this.capacity, maxTarget, Math.max(2, lengthBasedCap));
    // Active BRT Trans-Nusantara cuts private car fleet density up to 25% within 250m of Halte stops,
    // while Jobs vs Housing Balance modulates commuter traffic volume (0.75x..1.45x).
    const brtScale = 1.0 - THREE.MathUtils.clamp(this.brtCarReductionRatio, 0, 0.25);
    const combinedScale = brtScale * this.jobsHousingCommuterMultiplier;
    const targetCount = Math.abs(combinedScale - 1.0) > 0.01
      ? Math.min(this.capacity, Math.max(2, Math.round(baseTargetCount * combinedScale)))
      : baseTargetCount;

    // Unified C++20/WASM SIMD128 path (ABI 550): ALL 6 archetypes (cars + scooters) in ONE solver!
    if (this.wasmCore) {
      if (this.syncGraphToWasmAndRebuild(targetCount)) {
        this.refreshVehicleLightingState();
        return;
      }
    }

    let spawnedId = 1;
    const minSpawnClearance = AmbientTrafficSystem.SPAWN_CLEARANCE_M;

    for (let i = 0; i < targetCount; i++) {
      let kind: VehicleArchetype = FLEET_DISTRIBUTION_SLOTS[(spawnedId - 1) % FLEET_DISTRIBUTION_SLOTS.length];
      let chosenEdge: RoadEdge | null = null;
      let chosenT = 0.5;
      let chosenDir: 1 | -1 = i % 2 === 0 ? 1 : -1;
      let chosenLaneOffset = 1.8;

      // Try up to 48 well-spaced candidate slots across all edges; strictly reject any slot < 12.0m from another vehicle
      const maxAttempts = Math.min(64, Math.max(24, edges.length * 6));
      for (let attempt = 0; attempt < maxAttempts; attempt++) {
        const edgeIdx = (i + attempt) % edges.length;
        const edge = edges[edgeIdx];
        const dir: 1 | -1 = (i + attempt) % 2 === 0 ? 1 : -1;
        const effectiveKind = kind === 'shuttle' && edge.type === 'alley' ? 'hatchback' : kind;
        const laneOff = this.computeLaneOffsetForEdge(edge, effectiveKind);

        // Stay cleanly outside intersection stop lines at spawn
        const safeMarginT = Math.min(0.32, (AmbientTrafficSystem.STOP_LINE_OFFSET_M + 1.5) / Math.max(edge.length, 12.0));
        const spanT = Math.max(0.12, 1.0 - safeMarginT * 2);
        const t = safeMarginT + seededHash((i + 1) * 37 + attempt * 19 + 5) * spanT;

        this.computeEdgeWorldPos(edge, t, dir, laneOff, this._candPos);
        if (this.isPositionClearOfVehicles(this._candPos, minSpawnClearance, -1, AmbientTrafficSystem.STOP_LINE_OFFSET_M)) {
          chosenEdge = edge;
          chosenT = t;
          chosenDir = dir;
          chosenLaneOffset = laneOff;
          kind = effectiveKind;
          break;
        }
      }

      if (!chosenEdge) {
        continue; // Road network saturated at 12.0m minimum spacing — never force a pile-up!
      }

      let maxSpeed = 10.0;
      if (kind === 'compact_scooter') maxSpeed = 9.2;
      else if (kind === 'maxi_scooter') maxSpeed = 10.2;
      else if (kind === 'hatchback') maxSpeed = 9.8;
      else if (kind === 'mpv') maxSpeed = 9.4;
      else if (kind === 'sedan') maxSpeed = 10.8;
      else if (kind === 'shuttle') maxSpeed = 7.4;

      if (chosenEdge.type === 'alley') {
        maxSpeed *= isScooterArchetype(kind) ? 0.78 : 0.62;
      } else if (chosenEdge.type === 'arterial') {
        maxSpeed *= 1.18;
      }

      // Shuttles favor refined Pearl White / Steel Blue transit tones; cars/scooters use full 8-color studio palette
      const colorHex =
        kind === 'shuttle'
          ? (spawnedId % 2 === 0 ? 0xe8ecef : 0x8da9c4)
          : VEHICLE_PAINT_PALETTE[(spawnedId - 1) % VEHICLE_PAINT_PALETTE.length];

      const agent: VehicleAgentState = {
        id: spawnedId++,
        kind,
        edgeId: chosenEdge.id,
        t: chosenT,
        direction: chosenDir,
        maxSpeed,
        currentSpeed: maxSpeed * 0.7,
        laneOffset: chosenLaneOffset,
        position: new THREE.Vector3(),
        headingYaw: 0,
        prevHeadingYaw: 0,
        pitch: 0,
        leanAngle: 0,
        orientation: new THREE.Quaternion(),
        isBraking: false,
        stuckTimer: 0,
        lockedNodeId: null,
        turningInCulDeSac: false,
        turnCenter: new THREE.Vector3(),
        turnStartAngle: 0,
        turnProgress: 0,
        turnRadius: Math.max(2.6, chosenLaneOffset + 1.0),
        color: new THREE.Color(colorHex),
      };

      this.placeAgentOnEdge(agent, chosenEdge);
      this.agents.push(agent);
    }

    this.syncInstanceMatrices(true);
    this.refreshVehicleLightingState();
  }

  /**
   * Samples exact asphalt surface height via Terrain.getExactGroundSupportY so all
   * car and scooter wheels kiss the built road asphalt within <= 0.02m (zero float!).
   */
  private sampleSurfaceY(x: number, z: number, fallbackY: number): number {
    if (!this.terrain) return Math.max(0.06, fallbackY + 0.06);
    if (typeof this.terrain.getExactGroundSupportY === 'function') {
      return this.terrain.getExactGroundSupportY(x, z, 'asphalt');
    }
    const designY =
      typeof this.terrain.getDesignSurfaceHeightAt === 'function'
        ? this.terrain.getDesignSurfaceHeightAt(x, z)
        : this.terrain.getHeightAt(x, z);
    const rawY = this.terrain.getHeightAt(x, z);
    const base = Math.max(designY, rawY);
    // Only lift genuine submerged riverbeds (< -0.20m) to bridge deck height; never float flat ground!
    if (base < -0.20) {
      return Math.max(0.32, fallbackY + 0.06);
    }
    return base + 0.06;
  }

  /**
   * Computes exact 3D hill-pitch orientation basis (right, up, forward3D) from front & rear axle
   * surface elevation samples so tires kiss uphill/downhill asphalt seamlessly with zero clipping or float.
   */
  private applyAxleAlignedPose(
    agent: VehicleAgentState,
    centerX: number,
    centerZ: number,
    dirX: number,
    dirZ: number,
    fallbackY: number,
    explicitFrontY?: number,
    explicitRearY?: number
  ): void {
    const spec = VEHICLE_ARCHETYPE_SPECS[agent.kind];
    const halfWb = spec.wheelbase * 0.5;

    const frontX = centerX + dirX * halfWb;
    const frontZ = centerZ + dirZ * halfWb;
    const rearX = centerX - dirX * halfWb;
    const rearZ = centerZ - dirZ * halfWb;

    const yFront = explicitFrontY !== undefined ? explicitFrontY : this.sampleSurfaceY(frontX, frontZ, fallbackY);
    const yRear = explicitRearY !== undefined ? explicitRearY : this.sampleSurfaceY(rearX, rearZ, fallbackY);
    const wy = (yFront + yRear) * 0.5;

    this._fwd3D.set(frontX - rearX, yFront - yRear, frontZ - rearZ);
    if (this._fwd3D.lengthSq() < 1e-6) {
      this._fwd3D.set(dirX, 0, dirZ).normalize();
    } else {
      this._fwd3D.normalize();
    }

    this._right3D.crossVectors(this._worldUp, this._fwd3D);
    if (this._right3D.lengthSq() < 1e-6) {
      this._right3D.set(1, 0, 0);
    } else {
      this._right3D.normalize();
    }
    this._up3D.crossVectors(this._fwd3D, this._right3D).normalize();

    this._basisMat.makeBasis(this._right3D, this._up3D, this._fwd3D);
    agent.orientation.setFromRotationMatrix(this._basisMat);
    const nextYaw = Math.atan2(dirX, dirZ);

    // Speed-gated cornering lean (+/-0.24 rad max) for scooters matching C++ TrafficKernel ABI 550
    if (isScooterArchetype(agent.kind)) {
      let dYaw = nextYaw - agent.prevHeadingYaw;
      while (dYaw > Math.PI) dYaw -= Math.PI * 2;
      while (dYaw < -Math.PI) dYaw += Math.PI * 2;
      let targetLean = 0;
      if (agent.turningInCulDeSac) {
        targetLean = AmbientTrafficSystem.SCOOTER_MAX_LEAN_RAD;
      } else if (agent.currentSpeed > 2.5) {
        targetLean = THREE.MathUtils.clamp(
          dYaw * 6.5,
          -AmbientTrafficSystem.SCOOTER_MAX_LEAN_RAD,
          AmbientTrafficSystem.SCOOTER_MAX_LEAN_RAD
        );
      }
      agent.leanAngle = THREE.MathUtils.lerp(agent.leanAngle, targetLean, 0.28);
      if (Math.abs(agent.leanAngle) > 1e-4) {
        this._leanQuat.setFromAxisAngle(this._localFwdAxis, -agent.leanAngle);
        agent.orientation.multiply(this._leanQuat);
      }
    } else {
      agent.leanAngle = 0;
    }

    agent.prevHeadingYaw = nextYaw;
    agent.position.set(centerX, wy, centerZ);
    agent.headingYaw = nextYaw;
    agent.pitch = Math.asin(THREE.MathUtils.clamp(this._fwd3D.y, -0.5, 0.5));
  }

  private placeAgentOnEdge(agent: VehicleAgentState, edge: RoadEdge): void {
    if (!this.graph) return;
    const cps = edge.controlPoints;
    const t = THREE.MathUtils.clamp(agent.t, 0.001, 0.999);
    const dt = Math.min(0.02, 1.2 / Math.max(edge.length, 2.0));
    const t0 = THREE.MathUtils.clamp(t - dt * agent.direction, 0, 1);
    const t1 = THREE.MathUtils.clamp(t + dt * agent.direction, 0, 1);

    const pCenter = this.graph.sampleBezier(cps, t);
    const pBack = this.graph.sampleBezier(cps, t0);
    const pAhead = this.graph.sampleBezier(cps, t1);

    const tx = pAhead.x - pBack.x;
    const tz = pAhead.z - pBack.z;
    const horizLen = Math.hypot(tx, tz) || 1;
    const dirX = tx / horizLen;
    const dirZ = tz / horizLen;

    const left = AmbientTrafficSystem.computeLeftHandNormal(dirX, dirZ, this._tmpLeft);
    const wx = pCenter.x + left.x * agent.laneOffset;
    const wz = pCenter.z + left.z * agent.laneOffset;

    const hasElev =
      (edge.elevationOffset ?? 0) > 0.1 ||
      (edge.startElevationOffset ?? 0) > 0.1 ||
      (edge.endElevationOffset ?? 0) > 0.1;
    if (hasElev) {
      const halfWbT = (VEHICLE_ARCHETYPE_SPECS[agent.kind].wheelbase * 0.5) / Math.max(edge.length, 2.0);
      const tFront = THREE.MathUtils.clamp(t + halfWbT * agent.direction, 0, 1);
      const tRear = THREE.MathUtils.clamp(t - halfWbT * agent.direction, 0, 1);
      const yFront = RoadGeometryBuilder.sampleEdgeElevationY(edge, this.graph, tFront, this.terrain);
      const yRear = RoadGeometryBuilder.sampleEdgeElevationY(edge, this.graph, tRear, this.terrain);
      this.applyAxleAlignedPose(agent, wx, wz, dirX, dirZ, (yFront + yRear) * 0.5, yFront, yRear);
    } else {
      this.applyAxleAlignedPose(agent, wx, wz, dirX, dirZ, pCenter.y);
    }
  }

  private releaseAgentNodeLock(agent: VehicleAgentState): void {
    if (agent.lockedNodeId) {
      if (this.intersectionLocks.get(agent.lockedNodeId) === agent.id) {
        this.intersectionLocks.delete(agent.lockedNodeId);
      }
      agent.lockedNodeId = null;
    }
  }

  /**
   * Relocates a deadlocked vehicle (> 7.0s stationary) safely onto an empty road segment away from congestion.
   */
  private relocateDeadlockedAgent(agent: VehicleAgentState): boolean {
    if (!this.graph) return false;
    const edges = this.getVehicularEdges();
    if (edges.length === 0) return false;

    this.releaseAgentNodeLock(agent);

    let bestEdge: RoadEdge | null = null;
    let bestT = 0.5;
    let bestDir: 1 | -1 = 1;
    let bestLaneOffset = agent.laneOffset;
    let bestDistFromOld = -1;

    for (let attempt = 0; attempt < Math.min(40, Math.max(16, edges.length * 4)); attempt++) {
      const edge = edges[(agent.id + this.simTick + attempt) % edges.length];
      if (agent.kind === 'shuttle' && edge.type === 'alley') continue;
      const dir: 1 | -1 = (attempt + this.simTick) % 2 === 0 ? 1 : -1;
      const laneOff = this.computeLaneOffsetForEdge(edge, agent.kind);
      const safeMarginT = Math.min(0.32, (AmbientTrafficSystem.STOP_LINE_OFFSET_M + 2.0) / Math.max(edge.length, 12.0));
      const spanT = Math.max(0.12, 1.0 - safeMarginT * 2);
      const t = safeMarginT + seededHash(agent.id * 53 + this.simTick * 17 + attempt * 29) * spanT;

      this.computeEdgeWorldPos(edge, t, dir, laneOff, this._candPos);
      if (
        this.isPositionClearOfVehicles(
          this._candPos,
          AmbientTrafficSystem.SPAWN_CLEARANCE_M,
          agent.id,
          AmbientTrafficSystem.STOP_LINE_OFFSET_M
        )
      ) {
        const dOld = this._candPos.distanceTo(agent.position);
        if (dOld > bestDistFromOld) {
          bestDistFromOld = dOld;
          bestEdge = edge;
          bestT = t;
          bestDir = dir;
          bestLaneOffset = laneOff;
        }
      }
    }

    if (!bestEdge) return false;

    agent.edgeId = bestEdge.id;
    agent.t = bestT;
    agent.direction = bestDir;
    agent.laneOffset = bestLaneOffset;
    agent.turningInCulDeSac = false;
    agent.stuckTimer = 0;
    agent.currentSpeed = agent.maxSpeed * 0.45;
    agent.isBraking = false;
    this.placeAgentOnEdge(agent, bestEdge);
    return true;
  }

  /**
   * Evaluates global 3D anti-collision (9.0m forward cone braking -> 0 at 6.5m, hard separation < 4.2m)
   * against ALL other active vehicles regardless of road segment.
   */
  private evaluateGlobalCollisionLimit(agent: VehicleAgentState): {
    speedLimit: number;
    hardHold: boolean;
    braking: boolean;
  } {
    let speedLimit = agent.maxSpeed;
    let hardHold = false;
    let braking = false;

    this._tmpFwd.set(Math.sin(agent.headingYaw), 0, Math.cos(agent.headingYaw)).normalize();
    const detectR = AmbientTrafficSystem.CONE_DETECT_DISTANCE_M;
    const stopR = AmbientTrafficSystem.FOLLOW_SAFE_DISTANCE_M;
    const hardR = AmbientTrafficSystem.HARD_SEPARATION_M;

    const specA = VEHICLE_ARCHETYPE_SPECS[agent.kind];
    const halfLenA = specA.length * 0.5;
    const checkOther = (other: VehicleAgentState) => {
      if (other.id === agent.id) return;
      // Grade-separated flyover vs ground road vehicles do not collide vertically
      if (Math.abs(other.position.y - agent.position.y) > 3.5) return;

      this._tmpDelta.subVectors(other.position, agent.position);
      const dist = this._tmpDelta.length();
      const specB = VEHICLE_ARCHETYPE_SPECS[other.kind];
      const halfLenB = specB.length * 0.5;
      const halfWidA = specA.width * 0.5;
      const halfWidB = specB.width * 0.5;
      const mixedScooterCar = isScooterArchetype(agent.kind) !== isScooterArchetype(other.kind);

      const dynStopR = isScooterArchetype(agent.kind) && isScooterArchetype(other.kind)
        ? Math.max(4.0, halfLenA + halfLenB + 2.15)
        : Math.max(AmbientTrafficSystem.FOLLOW_SAFE_DISTANCE_M, halfLenA + halfLenB + 2.0);
      const dynDetectR = Math.max(detectR, dynStopR + 2.8);
      const dynHardR = Math.max(4.0, Math.min(hardR, halfLenA + halfLenB + 1.85));
      if (dist >= dynDetectR) return;

      // On wide roads with separated curb scooter sub-lanes away from junctions, allow side-by-side passing
      if (mixedScooterCar && !agent.turningInCulDeSac && !other.turningInCulDeSac) {
        const nearJunction = this.distToNearestJunction(agent.position.x, agent.position.z, agent.position.y) <= 12.0;
        if (!nearJunction) {
          const latDist = Math.abs(
            this._tmpDelta.x * -this._tmpFwd.z + this._tmpDelta.z * this._tmpFwd.x
          );
          if (latDist > halfWidA + halfWidB + 0.45) {
            return;
          }
        }
      }

      const invDist = dist > 1e-4 ? 1 / dist : 0;
      const forwardDot =
        (this._tmpDelta.x * this._tmpFwd.x +
          this._tmpDelta.y * this._tmpFwd.y +
          this._tmpDelta.z * this._tmpFwd.z) *
        invDist;

      // Hard Anti-Clipping Separation (>= 4.0m): hold trailing / lower-priority vehicle completely
      if (dist < dynHardR) {
        if (forwardDot > 0.05 || (Math.abs(forwardDot) <= 0.05 && agent.id > other.id)) {
          hardHold = true;
          speedLimit = 0;
          braking = true;
          return;
        }
      }

      // Smooth 3D Forward Cone Braking
      if (forwardDot > 0.45) {
        braking = true;
        if (dist <= dynStopR) {
          speedLimit = 0;
        } else {
          const factor = (dist - dynStopR) / Math.max(0.5, dynDetectR - dynStopR);
          speedLimit = Math.min(speedLimit, agent.maxSpeed * factor);
        }
      }
    };

    for (let j = 0; j < this.agents.length; j++) {
      checkOther(this.agents[j]);
      if (hardHold) break;
    }

    if (!hardHold && this.playerVehicleObstacle && Math.abs(this.playerVehicleObstacle.position.y - agent.position.y) <= 3.5) {
      const obs = this.playerVehicleObstacle;
      const specA = VEHICLE_ARCHETYPE_SPECS[agent.kind];
      const halfLenA = specA.length * 0.5;
      const halfWidA = specA.width * 0.5;
      const safeStopDist = halfLenA + obs.halfLength + 2.2;
      const detectDist = safeStopDist + 3.5;
      const hardBarrier = halfLenA + obs.halfLength + 0.85;

      this._tmpDelta.subVectors(obs.position, agent.position);
      const dist = this._tmpDelta.length();
      if (dist < detectDist) {
        const invDist = dist > 1e-4 ? 1 / dist : 0;
        const forwardDot =
          (this._tmpDelta.x * this._tmpFwd.x +
            this._tmpDelta.y * this._tmpFwd.y +
            this._tmpDelta.z * this._tmpFwd.z) *
          invDist;
        // Lateral offset perpendicular to AI heading so opposite-lane traffic flows cleanly
        const lateralDist = Math.abs(
          this._tmpDelta.x * -this._tmpFwd.z + this._tmpDelta.z * this._tmpFwd.x
        );
        const inPathWidth = halfWidA + obs.halfWidth + 0.9;
        if (lateralDist <= inPathWidth || forwardDot > 0.72) {
          if (dist < hardBarrier && forwardDot > 0.05) {
            hardHold = true;
            speedLimit = 0;
            braking = true;
          } else if (forwardDot > 0.35) {
            braking = true;
            if (dist <= safeStopDist) {
              speedLimit = 0;
            } else {
              const factor = (dist - safeStopDist) / Math.max(0.5, detectDist - safeStopDist);
              speedLimit = Math.min(speedLimit, agent.maxSpeed * THREE.MathUtils.clamp(factor, 0, 1));
            }
          }
        }
      }
    }

    return { speedLimit, hardHold, braking };
  }

  /**
   * Verifies that advancing an agent to `candidatePos` will NEVER violate minimum 4.0m separation
   * against any other active vehicle.
   */
  private wouldMoveClipAnyVehicle(agent: VehicleAgentState, candidatePos: THREE.Vector3): boolean {
    const barrierR = 4.0;
    const barrierSq = barrierR * barrierR;
    const specA = VEHICLE_ARCHETYPE_SPECS[agent.kind];
    const halfWidA = specA.width * 0.5;
    const fx = Math.sin(agent.headingYaw);
    const fz = Math.cos(agent.headingYaw);

    const nearJunction = this.distToNearestJunction(candidatePos.x, candidatePos.z, candidatePos.y) <= 12.0;
    const checkList = (list: VehicleAgentState[]): boolean => {
      for (let j = 0; j < list.length; j++) {
        const other = list[j];
        if (other.id === agent.id) continue;
        if (Math.abs(other.position.y - candidatePos.y) > 3.5) continue;
        const mixedScooterCar = isScooterArchetype(agent.kind) !== isScooterArchetype(other.kind);
        if (mixedScooterCar && !nearJunction && !agent.turningInCulDeSac && !other.turningInCulDeSac) {
          const dx = other.position.x - candidatePos.x;
          const dz = other.position.z - candidatePos.z;
          const halfWidB = VEHICLE_ARCHETYPE_SPECS[other.kind].width * 0.5;
          const latDist = Math.abs(dx * -fz + dz * fx);
          if (latDist > halfWidA + halfWidB + 0.45) {
            continue;
          }
        }
        const nextDistSq = candidatePos.distanceToSquared(other.position);
        if (nextDistSq < barrierSq) {
          const curDistSq = agent.position.distanceToSquared(other.position);
          // Reject any step that moves closer or stays trapped inside the 4.0m hard barrier
          if (nextDistSq <= curDistSq + 1e-4) {
            return true;
          }
        }
      }
      return false;
    };

    if (checkList(this.agents)) return true;
    if (this.playerVehicleObstacle && Math.abs(this.playerVehicleObstacle.position.y - candidatePos.y) <= 3.5) {
      const obs = this.playerVehicleObstacle;
      const halfLenA = VEHICLE_ARCHETYPE_SPECS[agent.kind].length * 0.5;
      const playerBarrier = Math.max(3.6, halfLenA + obs.halfLength + 0.8);
      const pSq = playerBarrier * playerBarrier;
      const nextDistSq = candidatePos.distanceToSquared(obs.position);
      if (nextDistSq < pSq) {
        const curDistSq = agent.position.distanceToSquared(obs.position);
        if (nextDistSq <= curDistSq + 1e-4) {
          return true;
        }
      }
    }
    return false;
  }

  public update(deltaTime: number, currentHour?: number): void {
    if (currentHour !== undefined) {
      this.setTimeOfDay(currentHour);
    }
    if (!this.enabled || !this.graph || this.agents.length === 0) return;
    const dt = Math.min(Math.max(deltaTime, 0), 0.08);
    if (dt <= 0) return;
    this.signalClock += dt;

    // If Surface KRL level crossings were newly added while WASM solver was active,
    // cleanly reinitialize agents in the full TS physics loop so level-crossing gates halt cars immediately.
    if (this.wasmSynced && this.hasActiveLevelCrossingsQuery && this.hasActiveLevelCrossingsQuery()) {
      this.rebuildAgents();
    }

    // Unified C++20/WASM SIMD128 single-call solver for ALL 6 archetypes (cars + scooters, ABI 560)
    if (this.isUsingWasm() && this.wasmCore) {
      const ex = this.wasmCore.exports;
      const useTerrain = this.terrain && this.terrain.wasmCore === this.wasmCore ? 1 : 0;
      ex.traffic_set_wetness?.(this.currentWetness);
      if (this.trafficSignalSystem) {
        const effectiveSigEnabled = this.signalsEnabled && this.trafficSignalSystem.enabled ? 1 : 0;
        ex.traffic_set_signals_enabled?.(effectiveSigEnabled);
        ex.traffic_set_signal_timing?.(
          this.trafficSignalSystem.greenDurationSec,
          this.trafficSignalSystem.yellowClearanceSec
        );
        ex.traffic_set_signal_clock?.(this.trafficSignalSystem.signalClock);
        if (typeof ex.traffic_set_node_signal_phase === 'function') {
          for (const j of this.trafficSignalSystem.junctions.values()) {
            ex.traffic_set_node_signal_phase(j.nodeIdx, j.overridePhase !== null ? j.overridePhase : -1);
          }
        }
      }
      if (typeof ex.traffic_clear_pedestrian_yields === 'function' && typeof ex.traffic_add_pedestrian_yield === 'function') {
        ex.traffic_clear_pedestrian_yields();
        const peds = this.pedestrianYieldSource?.agents;
        if (peds && peds.length > 0) {
          const maxP = Math.min(256, peds.length);
          for (let pi = 0; pi < maxP; pi++) {
            ex.traffic_add_pedestrian_yield(peds[pi].position.x, peds[pi].position.z);
          }
        }
      }
      const tWasm0 = typeof performance !== 'undefined' ? performance.now() : Date.now();
      ex.traffic_step(dt, useTerrain, this.isNightLightsActive ? 1 : 0);
      const tWasm1 = typeof performance !== 'undefined' ? performance.now() : Date.now();
      this.lastWasmTickMs = Number(Math.max(0.01, tWasm1 - tWasm0).toFixed(3));
      if (typeof ex.traffic_signal_clock === 'function') {
        this.signalClock = ex.traffic_signal_clock();
      }
      if (typeof ex.traffic_yielding_signal_count === 'function') {
        this.yieldingSignalCount = ex.traffic_yielding_signal_count();
      }
      this.updateTrafficSignalVisuals();
      this.pullWasmStateAndMatrices(false);
      this.emitAiFloodSplashes(dt);
      return;
    }

    // Unified TypeScript fallback solver (100% parity with C++ TrafficKernel ABI 560)
    this.updateTrafficSignalVisuals();
    this.stepAgentListTS(this.agents, dt);
    this.syncInstanceMatrices(false);
    this.emitAiFloodSplashes(dt);
  }

  private stepAgentListTS(list: VehicleAgentState[], dt: number): void {
    if (!this.graph) return;
    this.simTick++;
    this.yieldingSignalCount = 0;

    // 1. Maintain Intersection Slot Locks: release locks once owner has cleared > 6.8m past node
    for (const [nodeId, ownerId] of Array.from(this.intersectionLocks.entries())) {
      const node = this.graph.nodes.get(nodeId);
      const owner = list.find((ag) => ag.id === ownerId);
      if (!node || !owner) {
        this.intersectionLocks.delete(nodeId);
        continue;
      }
      const dNode = Math.hypot(owner.position.x - node.position.x, owner.position.z - node.position.z);
      if (dNode > AmbientTrafficSystem.INTERSECTION_LOCK_RADIUS_M + 1.0 && owner.lockedNodeId === nodeId) {
        this.intersectionLocks.delete(nodeId);
        owner.lockedNodeId = null;
      }
    }

    for (let i = 0; i < list.length; i++) {
      const a = list[i];
      const edge = this.graph.edges.get(a.edgeId);
      if (!edge) continue;

      // Global 3D collision check applies to BOTH straight driving AND cul-de-sac U-turns
      const colCheck = this.evaluateGlobalCollisionLimit(a);

      if (a.turningInRoundabout) {
        const rbSpeed = Math.min(colCheck.speedLimit, Math.max(4.0, a.maxSpeed * 0.62));
        if (colCheck.hardHold || rbSpeed <= 0.1) {
          a.currentSpeed = 0;
          a.isBraking = true;
          a.stuckTimer += dt;
          if (a.stuckTimer > AmbientTrafficSystem.DEADLOCK_TIMEOUT_S) {
            a.turningInRoundabout = false;
            this.relocateDeadlockedAgent(a);
          }
          continue;
        }
        const arcSpan = Math.max(0.35, a.roundaboutArcSpan ?? Math.PI * 0.5);
        const arcLen = Math.max(3.0, arcSpan * a.turnRadius);
        const nextProgress = a.turnProgress + (rbSpeed * dt) / arcLen;
        if (nextProgress >= 1.0) {
          const exitEdge = a.roundaboutExitEdgeId ? this.graph.edges.get(a.roundaboutExitEdgeId) : null;
          if (exitEdge) {
            const nextDir: 1 | -1 = a.roundaboutExitDir ?? 1;
            const rbNode = a.roundaboutNodeId ? this.graph.nodes.get(a.roundaboutNodeId) : null;
            const rbOuter = rbNode ? IntersectionBuilder.getRoundaboutMetrics(rbNode, this.graph).outerAsphaltRadius : a.turnRadius + 3.0;
            const exitDistFrac = Math.min(0.45, Math.max(0.03, (rbOuter * 0.92) / Math.max(exitEdge.length, 8.0)));
            const entryT = nextDir === 1 ? exitDistFrac : 1.0 - exitDistFrac;
            a.edgeId = exitEdge.id;
            a.direction = nextDir;
            a.t = entryT;
            a.laneOffset = a.roundaboutExitLaneOffset ?? this.computeLaneOffsetForEdge(exitEdge, a.kind);
            a.turningInRoundabout = false;
            a.roundaboutNodeId = null;
            a.roundaboutExitEdgeId = null;
            a.currentSpeed = rbSpeed;
            a.stuckTimer = 0;
            this.placeAgentOnEdge(a, exitEdge);
          } else {
            a.turningInRoundabout = false;
          }
        } else {
          // Indonesian Left-Hand Traffic (LHT) circulates clockwise around roundabout island
          const angle = a.turnStartAngle + nextProgress * arcSpan;
          const wx = a.turnCenter.x + Math.cos(angle) * a.turnRadius;
          const wz = a.turnCenter.z + Math.sin(angle) * a.turnRadius;
          const deckY = a.turnCenter.y;
          a.turnProgress = nextProgress;
          a.currentSpeed = rbSpeed;
          a.isBraking = false;
          a.stuckTimer = 0;
          const dirX = -Math.sin(angle);
          const dirZ = Math.cos(angle);
          this.applyAxleAlignedPose(a, wx, wz, dirX, dirZ, deckY, deckY, deckY);
        }
        continue;
      }

      if (a.turningInCulDeSac) {
        if (colCheck.hardHold || colCheck.speedLimit <= 0.1) {
          a.currentSpeed = 0;
          a.isBraking = true;
          a.stuckTimer += dt;
          if (a.stuckTimer > AmbientTrafficSystem.DEADLOCK_TIMEOUT_S) {
            this.relocateDeadlockedAgent(a);
          }
          continue;
        }

        const arcSpeed = Math.min(colCheck.speedLimit, Math.max(3.0, a.maxSpeed * 0.45));
        const arcLen = Math.PI * a.turnRadius;
        const nextProgress = a.turnProgress + (arcSpeed * dt) / Math.max(1.0, arcLen);

        if (nextProgress >= 1.0) {
          const nextDir: 1 | -1 = a.direction === 1 ? -1 : 1;
          const nextT = nextDir === 1 ? 0.04 : 0.96;
          this.computeEdgeWorldPos(edge, nextT, nextDir, a.laneOffset, this._candPos);
          if (this.wouldMoveClipAnyVehicle(a, this._candPos)) {
            a.currentSpeed = 0;
            a.isBraking = true;
            a.stuckTimer += dt;
            if (a.stuckTimer > AmbientTrafficSystem.DEADLOCK_TIMEOUT_S) {
              this.relocateDeadlockedAgent(a);
            }
            continue;
          }
          a.turningInCulDeSac = false;
          a.direction = nextDir;
          a.t = nextT;
          a.currentSpeed = arcSpeed;
          a.stuckTimer = 0;
          this.placeAgentOnEdge(a, edge);
          this.releaseAgentNodeLock(a);
        } else {
          const angle = a.turnStartAngle - nextProgress * Math.PI;
          const wx = a.turnCenter.x + Math.cos(angle) * a.turnRadius;
          const wz = a.turnCenter.z + Math.sin(angle) * a.turnRadius;
          const wy = this.sampleSurfaceY(wx, wz, a.turnCenter.y);
          this._candPos.set(wx, wy, wz);
          if (this.wouldMoveClipAnyVehicle(a, this._candPos)) {
            a.currentSpeed = 0;
            a.isBraking = true;
            a.stuckTimer += dt;
            if (a.stuckTimer > AmbientTrafficSystem.DEADLOCK_TIMEOUT_S) {
              this.relocateDeadlockedAgent(a);
            }
            continue;
          }
          a.turnProgress = nextProgress;
          a.currentSpeed = arcSpeed;
          a.stuckTimer = 0;
          const dirX = Math.sin(angle);
          const dirZ = -Math.cos(angle);
          this.applyAxleAlignedPose(a, wx, wz, dirX, dirZ, a.turnCenter.y);
        }
        continue;
      }

      // 2. Intersection Slot Lock Check (stop behind 7.5m stopLineOffset if junction is locked/occupied within 6.0m)
      const arrivalNodeId = a.direction === 1 ? edge.endNodeId : edge.startNodeId;
      const arrivalNode = this.graph.nodes.get(arrivalNodeId);
      let targetSpeed = colCheck.speedLimit;
      let isBraking = colCheck.braking;

      const distToEnd = (a.direction === 1 ? 1 - a.t : a.t) * edge.length;

      const arrivalIsRoundabout = Boolean(arrivalNode?.isRoundabout && arrivalNode.connectedEdgeIds.length >= 3);
      const arrivalNodeY = arrivalNode ? arrivalNode.position.y + (arrivalNode.elevationOffset ?? 0) : a.position.y;

      if (arrivalNode && !arrivalIsRoundabout && Math.abs(a.position.y - arrivalNodeY) <= 3.5) {
        const distToNode = Math.hypot(
          a.position.x - arrivalNode.position.x,
          a.position.z - arrivalNode.position.z
        );
        const lockR = AmbientTrafficSystem.INTERSECTION_LOCK_RADIUS_M;
        const stopLine = AmbientTrafficSystem.STOP_LINE_OFFSET_M;

        if (distToNode <= stopLine + 6.0) {
          const currentOwner = this.intersectionLocks.get(arrivalNodeId);
          let signalHold = false;
          if (this.signalsEnabled && currentOwner !== a.id && distToNode >= stopLine - 0.5 && (arrivalNode.elevationOffset ?? 0) < 2.5) {
            const fwdX = Math.sin(a.headingYaw);
            const fwdZ = Math.cos(a.headingYaw);
            if (this.trafficSignalSystem) {
              signalHold = this.trafficSignalSystem.isVehicleApproachingStopSignal(
                a.position.x,
                a.position.z,
                fwdX,
                fwdZ,
                stopLine,
                a.position.y
              );
            } else if (arrivalNode.connectedEdgeIds.length >= 3) {
              const approachIsEW = Math.abs(fwdX) >= Math.abs(fwdZ);
              const ev = computeApillPhaseState(this.signalClock, 0);
              const col = approachIsEW ? ev.ewColor : ev.nsColor;
              signalHold = col === 'red' || (col === 'yellow' && distToNode >= stopLine + 0.25);
            }
          }

          let otherInsideJunction = false;
          if (!signalHold) {
            for (let j = 0; j < this.agents.length; j++) {
              const other = this.agents[j];
              if (other.id === a.id) continue;
              if (Math.abs(other.position.y - a.position.y) > 3.5) continue;
              const dOther = Math.hypot(
                other.position.x - arrivalNode.position.x,
                other.position.z - arrivalNode.position.z
              );
              if (dOther <= lockR) {
                otherInsideJunction = true;
                break;
              }
            }
          }

          if (signalHold) {
            this.yieldingSignalCount++;
          }
          if (signalHold || (currentOwner !== undefined && currentOwner !== a.id) || (currentOwner !== a.id && otherInsideJunction)) {
            // Red/yellow APILL signal or occupied junction: stop cleanly behind stopLineOffset = 7.5m
            if (distToNode <= stopLine + 0.8) {
              targetSpeed = 0;
              isBraking = true;
            } else {
              const ramp = (distToNode - stopLine) / 5.5;
              targetSpeed = Math.min(targetSpeed, a.maxSpeed * THREE.MathUtils.clamp(ramp, 0, 1));
              isBraking = true;
            }
          } else if (currentOwner === undefined && distToNode <= stopLine + 1.5 && !colCheck.hardHold) {
            // Intersection is clear: acquire exclusive slot lock for this vehicle
            this.releaseAgentNodeLock(a);
            this.intersectionLocks.set(arrivalNodeId, a.id);
            a.lockedNodeId = arrivalNodeId;
          }
        }
      }

      if (distToEnd < 8.5 && targetSpeed > 0) {
        targetSpeed = Math.min(targetSpeed, a.maxSpeed * 0.6);
      }

      // 2a-rail. Automatic Surface KRL Level-Crossing Gate Halt (Palang Perlintasan Otomatis)
      // Uses road elevation offset above terrain (< 2.5m) so hillside ground roads (world Y > 3m) still obey gates while +6m flyovers pass overhead
      if (this.levelCrossingQuery && this.graph.getEdgeElevationOffsetAt(edge, a.t) < 2.5) {
        const fwdX = Math.sin(a.headingYaw);
        const fwdZ = Math.cos(a.headingYaw);
        if (this.levelCrossingQuery(a.position.x, a.position.z, fwdX, fwdZ)) {
          targetSpeed = 0;
          isBraking = true;
          this.yieldingSignalCount++;
        }
      }

      // 2b. Living World: Flood depth slowdown
      a.isInFloodWater = false;
      if (this.floodDepthSampler) {
        const floodDepth = this.floodDepthSampler(a.position.x, a.position.z);
        if (floodDepth > 0.05) {
          const factor = THREE.MathUtils.lerp(
            0.55,
            0.22,
            THREE.MathUtils.clamp((floodDepth - 0.05) / 0.35, 0, 1)
          );
          targetSpeed = Math.min(targetSpeed, a.maxSpeed * factor);
          a.isInFloodWater = true;
          isBraking = true;
        }
      }

      // 2c. Living World: Yield smoothly to pedestrians crossing near ground/hillside intersections (skip on elevated flyovers)
      a.isYieldingToPedestrian = false;
      if (this.pedestrianYieldSource && this.pedestrianYieldSource.agents.length > 0 && arrivalNode && (arrivalNode.elevationOffset ?? 0) < 2.5) {
        const distNodeCheck = Math.hypot(
          a.position.x - arrivalNode.position.x,
          a.position.z - arrivalNode.position.z
        );
        if (distNodeCheck <= 9.0 && distNodeCheck > 2.5) {
          const fx = Math.sin(a.headingYaw);
          const fz = Math.cos(a.headingYaw);
          const peds = this.pedestrianYieldSource.agents;
          for (let pi = 0; pi < peds.length; pi++) {
            const ped = peds[pi];
            if (Math.abs(ped.position.y - a.position.y) > 3.5) continue;
            const pdx = ped.position.x - a.position.x;
            const pdz = ped.position.z - a.position.z;
            const pd = Math.hypot(pdx, pdz);
            if (pd > 0.05 && pd <= 4.2) {
              const dot = (pdx * fx + pdz * fz) / pd;
              if (dot > 0.45) {
                targetSpeed = 0;
                isBraking = true;
                a.isYieldingToPedestrian = true;
                break;
              }
            }
          }
        }
      }

      // Modulate cruise speed subtly by daily urban rhythm + wet-surface slowdown (0.78x scooters, 0.90x cars)
      if (!a.isInFloodWater && !a.isYieldingToPedestrian && targetSpeed > 0) {
        const rhythmSpeedMult = this.dailyActivityProfile.isRushHour
          ? 1.06
          : this.dailyActivityProfile.trafficMultiplier <= 0.35
            ? 0.82
            : 1.0;
        const wetTargetMult = isScooterArchetype(a.kind) ? 0.78 : 0.90;
        const wetScale = this.currentWetness > 0.01
          ? THREE.MathUtils.lerp(1.0, wetTargetMult, this.currentWetness)
          : 1.0;
        targetSpeed = Math.min(targetSpeed, a.maxSpeed * rhythmSpeedMult * wetScale);
      }

      if (colCheck.hardHold) {
        a.currentSpeed = 0;
        a.isBraking = true;
      } else {
        a.isBraking = isBraking;
        const accel = targetSpeed < a.currentSpeed ? 18.0 : 5.2;
        if (a.currentSpeed < targetSpeed) {
          a.currentSpeed = Math.min(targetSpeed, a.currentSpeed + accel * dt);
        } else {
          a.currentSpeed = Math.max(targetSpeed, a.currentSpeed - accel * dt);
        }
      }

      // 3. Deadlock Recovery: stationary > 7.0s -> safe relocation to open road
      if (a.currentSpeed < 0.05) {
        a.stuckTimer += dt;
        if (a.stuckTimer > AmbientTrafficSystem.DEADLOCK_TIMEOUT_S) {
          this.relocateDeadlockedAgent(a);
        }
        continue;
      } else {
        a.stuckTimer = 0;
      }

      const deltaT = (a.currentSpeed * dt) / Math.max(edge.length, 1.0);
      const nextT = a.t + deltaT * a.direction;

      const rbEntryFrac = arrivalIsRoundabout && arrivalNode
        ? Math.min(0.42, (IntersectionBuilder.getRoundaboutMetrics(arrivalNode, this.graph).outerAsphaltRadius * 0.92) / Math.max(edge.length, 10.0))
        : 0.015;
      const reachedArrival = a.direction === 1 ? nextT >= 1.0 - rbEntryFrac : nextT <= rbEntryFrac;

      if (reachedArrival) {
        const candidates = arrivalNode
          ? arrivalNode.connectedEdgeIds
              .filter((eid) => eid !== edge.id)
              .map((eid) => this.graph!.edges.get(eid))
              .filter((e): e is RoadEdge =>
                Boolean(
                  e &&
                    VEHICULAR_ROAD_TYPES.has(e.type) &&
                    e.length >= 10.0 &&
                    !(a.kind === 'shuttle' && e.type === 'alley')
                )
              )
          : [];

        if (candidates.length > 0 && arrivalIsRoundabout && arrivalNode) {
          const rbMetrics = IntersectionBuilder.getRoundaboutMetrics(arrivalNode, this.graph);
          const pickIdx = Math.floor(
            seededHash(a.id * 19 + this.simTick + Math.floor(a.position.x + a.position.z)) * candidates.length
          );
          const nextEdge = candidates[pickIdx % candidates.length];
          const nextDir: 1 | -1 = nextEdge.startNodeId === arrivalNodeId ? 1 : -1;
          const nextLaneOff = this.computeLaneOffsetForEdge(nextEdge, a.kind);
          const exitTan = this.graph.getEdgeIncidentTangent(nextEdge, arrivalNode.id);
          const entryAngle = Math.atan2(a.position.z - arrivalNode.position.z, a.position.x - arrivalNode.position.x);
          const exitAngle = Math.atan2(exitTan.z, exitTan.x);
          // Positive clockwise sweep in XZ plane (0.45 rad .. 2*PI)
          let deltaAng = exitAngle - entryAngle;
          while (deltaAng < 0.35) deltaAng += Math.PI * 2;
          if (deltaAng > Math.PI * 2 - 0.15) deltaAng = Math.PI * 0.5;

          const rbDeckY = IntersectionBuilder.getJunctionAsphaltY(arrivalNode, this.graph, this.terrain ?? undefined);
          a.turningInRoundabout = true;
          a.roundaboutNodeId = arrivalNode.id;
          a.roundaboutExitEdgeId = nextEdge.id;
          a.roundaboutExitDir = nextDir;
          a.roundaboutExitLaneOffset = nextLaneOff;
          a.roundaboutArcSpan = deltaAng;
          a.turnCenter.set(arrivalNode.position.x, rbDeckY, arrivalNode.position.z);
          a.turnRadius = rbMetrics.circulationRadius;
          a.turnStartAngle = entryAngle;
          a.turnProgress = 0;
          a.isBraking = false;
          this.releaseAgentNodeLock(a);
        } else if (candidates.length > 0) {
          const startIdx = Math.floor(
            seededHash(a.id * 19 + this.simTick + Math.floor(a.position.x + a.position.z)) * candidates.length
          );
          let transitioned = false;

          for (let c = 0; c < candidates.length; c++) {
            const nextEdge = candidates[(startIdx + c) % candidates.length];
            const nextDir: 1 | -1 = nextEdge.startNodeId === arrivalNodeId ? 1 : -1;
            const entryT = nextDir === 1 ? 0.025 : 0.975;
            const nextLaneOff = this.computeLaneOffsetForEdge(nextEdge, a.kind);

            this.computeEdgeWorldPos(nextEdge, entryT, nextDir, nextLaneOff, this._candPos);
            if (this.isPositionClearOfVehicles(this._candPos, 6.2, a.id, 0)) {
              a.edgeId = nextEdge.id;
              a.direction = nextDir;
              a.t = entryT;
              a.laneOffset = nextLaneOff;
              this.placeAgentOnEdge(a, nextEdge);
              transitioned = true;
              break;
            }
          }

          if (!transitioned) {
            // All outgoing lanes momentarily occupied: hold cleanly before entering junction
            a.currentSpeed = 0;
            a.isBraking = true;
            a.stuckTimer += dt;
          }
        } else {
          // Dead-end cul-de-sac smooth 180-deg turn (only start if clear!)
          const nodePos = arrivalNode
            ? arrivalNode.position
            : this.graph.sampleBezier(edge.controlPoints, a.direction === 1 ? 1 : 0);
          a.turningInCulDeSac = true;
          a.turnCenter.copy(nodePos);
          a.turnRadius = Math.max(2.8, a.laneOffset);
          a.turnStartAngle = Math.atan2(a.position.z - nodePos.z, a.position.x - nodePos.x);
          a.turnProgress = 0;
        }
      } else {
        // Hard anti-clipping commit guard: verify new position never drops < 4.0m to any other vehicle
        this.computeEdgeWorldPos(edge, nextT, a.direction, a.laneOffset, this._candPos);
        if (this.wouldMoveClipAnyVehicle(a, this._candPos)) {
          a.currentSpeed = 0;
          a.isBraking = true;
          a.stuckTimer += dt;
        } else {
          a.t = nextT;
          this.placeAgentOnEdge(a, edge);
        }
      }
    }
  }

  private syncInstanceMatrices(updateColors: boolean = false): void {
    const counters: Record<VehicleArchetype, number> = {
      hatchback: 0,
      mpv: 0,
      sedan: 0,
      shuttle: 0,
      compact_scooter: 0,
      maxi_scooter: 0,
    };

    const rawActiveCount = this.enabled ? this.agents.length : 0;
    const rhythmMult = Math.min(1.0, this.dailyActivityProfile.trafficMultiplier);
    const activeCount = rawActiveCount > 0 ? Math.max(1, Math.round(rawActiveCount * rhythmMult)) : 0;
    const beamActive = this.isNightLightsActive && activeCount > 0;
    let shadowCount = 0;
    let beamCount = 0;

    for (let i = 0; i < activeCount; i++) {
      const a = this.agents[i];
      const set = this.archetypeMeshes[a.kind];
      const slot = counters[a.kind]++;
      const spec = VEHICLE_ARCHETYPE_SPECS[a.kind];

      this._mat.compose(a.position, a.orientation, this._unitScale);
      const customSet = this.customArchetypeMeshes[a.kind];
      if (customSet && customSet.length > 0) {
        for (const cm of customSet) {
          cm.mesh.setMatrixAt(slot, this._mat);
          if (cm.isPaintTintable && (updateColors || !cm.mesh.instanceColor)) {
            cm.mesh.setColorAt(slot, a.color);
          }
        }
        if (isScooterArchetype(a.kind)) {
          set.rider?.setMatrixAt(slot, this._mat);
        }
      } else {
        set.body.setMatrixAt(slot, this._mat);
        set.glass.setMatrixAt(slot, this._mat);
        set.trimWheel.setMatrixAt(slot, this._mat);
        set.rim.setMatrixAt(slot, this._mat);
        set.lights.setMatrixAt(slot, this._mat);
        set.rider?.setMatrixAt(slot, this._mat);

        if (updateColors) {
          set.body.setColorAt(slot, a.color);
        }
      }

      // Soft oval underbody contact drop-shadow at Y = +0.025m scaled to vehicle footprint
      this._shadowScale.set(spec.width * (isScooterArchetype(a.kind) ? 1.25 : 1.12), 1, spec.length * 1.08);
      this._mat.compose(a.position, a.orientation, this._shadowScale);
      this.shadowMesh.setMatrixAt(shadowCount++, this._mat);

      if (beamActive) {
        this._beamScale.set(Math.max(0.45, spec.width / 1.76), 1, spec.length / 4.48);
        this._mat.compose(a.position, a.orientation, this._beamScale);
        this.headlightBeamMesh.setMatrixAt(beamCount++, this._mat);
      }
    }

    for (const type of ProceduralVehicleBuilder.getAllArchetypes()) {
      const set = this.archetypeMeshes[type];
      const customSet = this.customArchetypeMeshes[type];
      const c = counters[type];
      if (customSet && customSet.length > 0) {
        set.body.count = 0;
        set.glass.count = 0;
        set.trimWheel.count = 0;
        set.rim.count = 0;
        set.lights.count = 0;
        if (set.rider) {
          set.rider.count = isScooterArchetype(type) ? c : 0;
          set.rider.instanceMatrix.needsUpdate = true;
        }
        for (const cm of customSet) {
          cm.mesh.count = c;
          cm.mesh.instanceMatrix.needsUpdate = true;
          if (cm.isPaintTintable && cm.mesh.instanceColor) {
            cm.mesh.instanceColor.needsUpdate = true;
          }
        }
        continue;
      }
      set.body.count = c;
      set.glass.count = c;
      set.trimWheel.count = c;
      set.rim.count = c;
      set.lights.count = c;
      if (set.rider) {
        set.rider.count = c;
        set.rider.instanceMatrix.needsUpdate = true;
      }
      set.body.instanceMatrix.needsUpdate = true;
      set.glass.instanceMatrix.needsUpdate = true;
      set.trimWheel.instanceMatrix.needsUpdate = true;
      set.rim.instanceMatrix.needsUpdate = true;
      set.lights.instanceMatrix.needsUpdate = true;
      if (updateColors && set.body.instanceColor) {
        set.body.instanceColor.needsUpdate = true;
      }
    }

    this.shadowMesh.count = shadowCount;
    this.shadowMesh.visible = shadowCount > 0;
    if (shadowCount > 0) {
      this.shadowMesh.instanceMatrix.needsUpdate = true;
    }

    this.headlightBeamMesh.count = beamCount;
    this.headlightBeamMesh.visible = beamActive && beamCount > 0;
    if (beamCount > 0) {
      this.headlightBeamMesh.instanceMatrix.needsUpdate = true;
    }
  }

  public setPlayerVehicleObstacle(
    obstacle: PlayerVehicleObstacle | THREE.Vector3 | null
  ): void {
    if (obstacle) {
      if (obstacle instanceof THREE.Vector3) {
        if (!this.playerVehicleObstacle) {
          this.playerVehicleObstacle = {
            position: obstacle.clone(),
            forward: new THREE.Vector3(0, 0, 1),
            speed: 0,
            halfLength: 2.25,
            halfWidth: 0.9,
          };
        } else {
          this.playerVehicleObstacle.position.copy(obstacle);
          this.playerVehicleObstacle.speed = 0;
        }
      } else {
        if (!this.playerVehicleObstacle) {
          this.playerVehicleObstacle = {
            position: obstacle.position.clone(),
            forward: obstacle.forward.clone().normalize(),
            speed: obstacle.speed,
            halfLength: obstacle.halfLength,
            halfWidth: obstacle.halfWidth,
          };
        } else {
          this.playerVehicleObstacle.position.copy(obstacle.position);
          if (obstacle.forward.lengthSq() > 1e-6) {
            this.playerVehicleObstacle.forward.copy(obstacle.forward).normalize();
          }
          this.playerVehicleObstacle.speed = obstacle.speed;
          this.playerVehicleObstacle.halfLength = obstacle.halfLength;
          this.playerVehicleObstacle.halfWidth = obstacle.halfWidth;
        }
      }
    } else {
      this.playerVehicleObstacle = null;
    }
    const obs = this.playerVehicleObstacle;
    if (this.isUsingWasm() && this.wasmCore) {
      const ex = this.wasmCore.exports;
      if (typeof ex.traffic_set_player_obstacle_ex === 'function') {
        ex.traffic_set_player_obstacle_ex(
          obs ? 1 : 0,
          obs ? obs.position.x : 0,
          obs ? obs.position.y : 0,
          obs ? obs.position.z : 0,
          obs ? obs.forward.x : 0,
          obs ? obs.forward.z : 1,
          obs ? obs.speed : 0,
          obs ? obs.halfLength : 2.25,
          obs ? obs.halfWidth : 0.9
        );
      } else if (typeof ex.traffic_set_player_obstacle === 'function') {
        ex.traffic_set_player_obstacle(
          obs ? 1 : 0,
          obs ? obs.position.x : 0,
          obs ? obs.position.y : 0,
          obs ? obs.position.z : 0
        );
      }
    }
  }

  /**
   * Finds the nearest enterable vehicle (moving AI traffic OR previously parked car) within maxRadiusM.
   */
  public findNearestEnterableVehicle(
    worldPos: THREE.Vector3,
    maxRadiusM: number = 6.5,
    aimDir?: THREE.Vector3 | null
  ): EnterableVehicleCandidate | null {
    if (!this.enabled) return null;
    let best: EnterableVehicleCandidate | null = null;
    let bestScore = Infinity;

    const consider = (
      source: 'traffic' | 'parked',
      id: number,
      kind: VehicleArchetype,
      colorHex: number,
      pos: THREE.Vector3,
      headingYaw: number,
      pitch: number
    ): void => {
      if (Math.abs(pos.y - (worldPos.y - 1.5)) > 2.8) return;
      const dx = pos.x - worldPos.x;
      const dy = pos.y - worldPos.y;
      const dz = pos.z - worldPos.z;
      const dist = Math.hypot(dx, dy * 0.45, dz);
      if (dist > maxRadiusM) return;

      let score = dist;
      if (aimDir && dist > 0.25) {
        const inv = 1 / dist;
        const dot = (dx * aimDir.x + dz * aimDir.z) * inv;
        if (dot > 0.72) {
          score -= 1.4;
        }
      }
      if (score < bestScore) {
        bestScore = score;
        best = {
          source,
          id,
          kind,
          label: getVehicleArchetypeLabel(kind),
          colorHex,
          position: pos.clone(),
          headingYaw,
          pitch,
          distance: dist,
        };
      }
    };

    for (let i = 0; i < this.parkedVehicles.length; i++) {
      const p = this.parkedVehicles[i];
      consider('parked', p.id, p.kind, p.colorHex, p.position, p.headingYaw, p.pitch);
    }

    for (let i = 0; i < this.lotParkedVehicles.length; i++) {
      const p = this.lotParkedVehicles[i];
      consider('parked', p.id, p.kind, p.colorHex, p.position, p.headingYaw, p.pitch);
    }

    if (this.enabled) {
      for (let i = 0; i < this.agents.length; i++) {
        const a = this.agents[i];
        consider('traffic', a.id, a.kind, a.color.getHex(), a.position, a.headingYaw, a.pitch);
      }
    }

    return best;
  }

  /**
   * Hijacks a moving traffic car OR boards a parked player car, returning its exact appearance and pose.
   */
  public hijackVehicle(
    source: 'traffic' | 'parked',
    id: number
  ): {
    kind: VehicleArchetype;
    colorHex: number;
    position: THREE.Vector3;
    headingYaw: number;
    pitch: number;
  } | null {
    if (source === 'parked') {
      const idx = this.parkedVehicles.findIndex((p) => p.id === id);
      if (idx >= 0) {
        const [removed] = this.parkedVehicles.splice(idx, 1);
        removed.visual.dispose();
        return {
          kind: removed.kind,
          colorHex: removed.colorHex,
          position: removed.position.clone(),
          headingYaw: removed.headingYaw,
          pitch: removed.pitch,
        };
      }
      const lotIdx = this.lotParkedVehicles.findIndex((p) => p.id === id);
      if (lotIdx >= 0) {
        const [removed] = this.lotParkedVehicles.splice(lotIdx, 1);
        if (removed.slotKey) {
          this.takenLotSlotKeys.add(removed.slotKey);
        }
        this.rebuildLotParkedMatrices();
        return {
          kind: removed.kind,
          colorHex: removed.colorHex,
          position: removed.position.clone(),
          headingYaw: removed.headingYaw,
          pitch: removed.pitch,
        };
      }
      return null;
    }

    const idx = this.agents.findIndex((a) => a.id === id);
    if (idx < 0) return null;
    const a = this.agents[idx];
    const snapshot = {
      kind: a.kind,
      colorHex: a.color.getHex(),
      position: a.position.clone(),
      headingYaw: a.headingYaw,
      pitch: a.pitch,
    };

    if (
      this.isUsingWasm() &&
      this.wasmCore &&
      typeof this.wasmCore.exports.traffic_remove_agent === 'function'
    ) {
      this.wasmCore.exports.traffic_remove_agent(idx, this.isNightLightsActive ? 1 : 0);
      this.pullWasmStateAndMatrices(true);
    } else {
      this.releaseAgentNodeLock(a);
      this.agents.splice(idx, 1);
      this.syncInstanceMatrices(true);
    }

    return snapshot;
  }

  /**
   * Leaves an exited player car physically parked in the world so it can be walked around or re-entered later.
   */
  public parkVehicle(spec: {
    kind: VehicleArchetype;
    colorHex: number;
    position: THREE.Vector3;
    headingYaw: number;
    pitch?: number;
  }): ParkedVehicleState {
    while (this.parkedVehicles.length >= 12) {
      const oldest = this.parkedVehicles.shift();
      oldest?.visual.dispose();
    }

    const visual = createStandaloneVehicleVisual(spec.kind, spec.colorHex, { includeRider: false });
    visual.root.position.copy(spec.position);
    visual.root.rotation.order = 'YXZ';
    visual.root.rotation.set(-(spec.pitch ?? 0), spec.headingYaw, 0);
    visual.setLightingState(false, false);
    this.parkedGroup.add(visual.root);

    const parked: ParkedVehicleState = {
      id: this.nextParkedVehicleId++,
      kind: spec.kind,
      colorHex: spec.colorHex,
      position: spec.position.clone(),
      headingYaw: spec.headingYaw,
      pitch: spec.pitch ?? 0,
      visual,
    };
    this.parkedVehicles.push(parked);
    return parked;
  }

  /**
   * Populates GPU-instanced parked cars & scooters inside lot carports and parking_lot zones.
   * Stored separately from player-exited `parkedVehicles` (IDs >= 200001), lights OFF, 0 AI update cost.
   */
  public syncLotParkedVehicles(slots: LotParkedVehicleSlot[]): void {
    const cap = AmbientTrafficSystem.MAX_LOT_PARKED_VEHICLES;
    this.lotParkedVehicles = [];
    this.nextLotParkedVehicleId = 200001;
    for (let i = 0; i < slots.length && this.lotParkedVehicles.length < cap; i++) {
      const s = slots[i];
      if (s.slotKey && this.takenLotSlotKeys.has(s.slotKey)) continue;
      this.lotParkedVehicles.push({
        id: this.nextLotParkedVehicleId++,
        lotId: s.lotId,
        slotKey: s.slotKey,
        kind: s.kind,
        colorHex: s.colorHex,
        position: s.position.clone(),
        headingYaw: s.headingYaw,
        pitch: s.pitch ?? 0,
      });
    }
    this.rebuildLotParkedMatrices();
  }

  private rebuildLotParkedMatrices(): void {
    const counters: Record<VehicleArchetype, number> = {
      hatchback: 0,
      mpv: 0,
      sedan: 0,
      shuttle: 0,
      compact_scooter: 0,
      maxi_scooter: 0,
    };
    const euler = new THREE.Euler(0, 0, 0, 'YXZ');
    const q = new THREE.Quaternion();
    const col = new THREE.Color();
    let shadowCount = 0;

    for (let i = 0; i < this.lotParkedVehicles.length; i++) {
      const p = this.lotParkedVehicles[i];
      const set = this.lotParkedMeshes[p.kind];
      const slot = counters[p.kind]++;
      if (slot >= set.capacity) continue;
      const spec = VEHICLE_ARCHETYPE_SPECS[p.kind];

      euler.set(-p.pitch, p.headingYaw, 0, 'YXZ');
      q.setFromEuler(euler);
      this._mat.compose(p.position, q, this._unitScale);
      const customLotSet = this.customLotParkedMeshes[p.kind];
      if (customLotSet && customLotSet.length > 0) {
        col.setHex(p.colorHex);
        for (const cm of customLotSet) {
          cm.mesh.setMatrixAt(slot, this._mat);
          if (cm.isPaintTintable) {
            cm.mesh.setColorAt(slot, col);
          }
        }
      } else {
        set.body.setMatrixAt(slot, this._mat);
        set.glass.setMatrixAt(slot, this._mat);
        set.trimWheel.setMatrixAt(slot, this._mat);
        set.rim.setMatrixAt(slot, this._mat);
        set.lights.setMatrixAt(slot, this._mat);
        col.setHex(p.colorHex);
        set.body.setColorAt(slot, col);
      }

      if (shadowCount < AmbientTrafficSystem.MAX_LOT_PARKED_VEHICLES) {
        this._shadowScale.set(spec.width * (isScooterArchetype(p.kind) ? 1.25 : 1.12), 1, spec.length * 1.08);
        this._mat.compose(p.position, q, this._shadowScale);
        this.lotParkedShadowMesh.setMatrixAt(shadowCount++, this._mat);
      }
    }

    for (const type of ProceduralVehicleBuilder.getAllArchetypes()) {
      const set = this.lotParkedMeshes[type];
      const customLotSet = this.customLotParkedMeshes[type];
      const c = Math.min(set.capacity, counters[type]);
      if (customLotSet && customLotSet.length > 0) {
        set.body.count = 0;
        set.glass.count = 0;
        set.trimWheel.count = 0;
        set.rim.count = 0;
        set.lights.count = 0;
        for (const cm of customLotSet) {
          cm.mesh.count = c;
          cm.mesh.instanceMatrix.needsUpdate = true;
          if (cm.isPaintTintable && cm.mesh.instanceColor) {
            cm.mesh.instanceColor.needsUpdate = true;
          }
        }
        continue;
      }
      set.body.count = c;
      set.glass.count = c;
      set.trimWheel.count = c;
      set.rim.count = c;
      set.lights.count = c;
      set.body.instanceMatrix.needsUpdate = true;
      set.glass.instanceMatrix.needsUpdate = true;
      set.trimWheel.instanceMatrix.needsUpdate = true;
      set.rim.instanceMatrix.needsUpdate = true;
      set.lights.instanceMatrix.needsUpdate = true;
      if (set.body.instanceColor) set.body.instanceColor.needsUpdate = true;
    }
    this.lotParkedShadowMesh.count = this.enabled ? shadowCount : 0;
    this.lotParkedShadowMesh.visible = this.enabled && shadowCount > 0;
    this.lotParkedShadowMesh.instanceMatrix.needsUpdate = true;
    this.lotParkedGroup.visible = this.enabled;
  }

  /**
   * Checks horizontal proximity of player's car against active traffic and parked cars for soft anti-clipping.
   */
  public checkCollisionWithVehicles(worldPos: THREE.Vector3, minDistM: number = 3.4): THREE.Vector3 | null {
    const minSq = minDistM * minDistM;
    if (this.enabled) {
      for (let i = 0; i < this.agents.length; i++) {
        const p = this.agents[i].position;
        if (Math.abs(p.y - worldPos.y) > 3.5) continue;
        const dx = worldPos.x - p.x;
        const dz = worldPos.z - p.z;
        const dSq = dx * dx + dz * dz;
        if (dSq < minSq && dSq > 1e-6) {
          const d = Math.sqrt(dSq);
          const overlap = minDistM - d;
          return new THREE.Vector3((dx / d) * overlap, 0, (dz / d) * overlap);
        }
      }
    }
    for (let i = 0; i < this.parkedVehicles.length; i++) {
      const p = this.parkedVehicles[i].position;
      if (Math.abs(p.y - worldPos.y) > 3.5) continue;
      const dx = worldPos.x - p.x;
      const dz = worldPos.z - p.z;
      const dSq = dx * dx + dz * dz;
      if (dSq < minSq && dSq > 1e-6) {
        const d = Math.sqrt(dSq);
        const overlap = minDistM - d;
        return new THREE.Vector3((dx / d) * overlap, 0, (dz / d) * overlap);
      }
    }
    for (let i = 0; i < this.lotParkedVehicles.length; i++) {
      const p = this.lotParkedVehicles[i].position;
      if (Math.abs(p.y - worldPos.y) > 3.5) continue;
      const dx = worldPos.x - p.x;
      const dz = worldPos.z - p.z;
      const dSq = dx * dx + dz * dz;
      if (dSq < minSq && dSq > 1e-6) {
        const d = Math.sqrt(dSq);
        const overlap = minDistM - d;
        return new THREE.Vector3((dx / d) * overlap, 0, (dz / d) * overlap);
      }
    }
    return null;
  }

  public clearAll(): void {
    this.agents = [];
    for (const p of this.parkedVehicles) {
      p.visual.dispose();
    }
    this.parkedVehicles = [];
    this.lotParkedVehicles = [];
    this.takenLotSlotKeys.clear();
    this.rebuildLotParkedMatrices();
    this.playerVehicleObstacle = null;
    if (this.isUsingWasm() && this.wasmCore && typeof this.wasmCore.exports.traffic_set_player_obstacle === 'function') {
      this.wasmCore.exports.traffic_set_player_obstacle(0, 0, 0, 0);
    }
    this.intersectionLocks.clear();
    this.zeroAllMeshCounts();
    for (const type of ProceduralVehicleBuilder.getAllArchetypes()) {
      const set = this.archetypeMeshes[type];
      set.body.instanceMatrix.needsUpdate = true;
      set.glass.instanceMatrix.needsUpdate = true;
      set.trimWheel.instanceMatrix.needsUpdate = true;
      set.rim.instanceMatrix.needsUpdate = true;
      set.lights.instanceMatrix.needsUpdate = true;
      if (set.rider) set.rider.instanceMatrix.needsUpdate = true;
    }
    this.shadowMesh.instanceMatrix.needsUpdate = true;
    this.headlightBeamMesh.instanceMatrix.needsUpdate = true;
  }

  public dispose(): void {
    this.clearAll();
    this.clearTrafficSignals();
    this.signalPoleGeo.dispose();
    this.signalBoxGeo.dispose();
    this.signalBulbGeo.dispose();
    this.signalPoleMat.dispose();
    for (const type of ProceduralVehicleBuilder.getAllArchetypes()) {
      this.disposeCustomVehicleMeshes(type);
      const set = this.archetypeMeshes[type];
      set.body.dispose();
      set.glass.dispose();
      set.trimWheel.dispose();
      set.rim.dispose();
      set.lights.dispose();
      set.rider?.dispose();

      const lotSet = this.lotParkedMeshes[type];
      lotSet.body.dispose();
      lotSet.glass.dispose();
      lotSet.trimWheel.dispose();
      lotSet.rim.dispose();
      lotSet.lights.dispose();
    }
    this.lotParkedShadowMesh.dispose();
    this.lotParkedShadowGeo.dispose();
    this.lotParkedShadowMat.dispose();
    this.shadowMesh.dispose();
    this.shadowGeo.dispose();
    this.shadowMat.dispose();
    this.headlightBeamMesh.dispose();
    this.headlightBeamGeo.dispose();
    const matLib = MaterialLibrary.getInstance();
    matLib.unregisterExternalEnvMapMaterial(this.bodyMat);
    matLib.unregisterExternalEnvMapMaterial(this.glassMat);
    matLib.unregisterExternalEnvMapMaterial(this.rimMat);
    this.bodyMat.dispose();
    this.glassMat.dispose();
    this.trimWheelMat.dispose();
    this.rimMat.dispose();
    this.riderMat.dispose();
    this.lightsMat.dispose();
    this.parkedLightsMat.dispose();
    this.headlightBeamMat.dispose();
    this.scene.remove(this.lotParkedGroup);
    this.scene.remove(this.parkedGroup);
    this.scene.remove(this.rootGroup);
  }

  private disposeCustomVehicleMeshes(kind: VehicleArchetype): void {
    const disposedGeos = new Set<THREE.BufferGeometry>();
    const disposedMats = new Set<THREE.Material>();
    const tList = this.customArchetypeMeshes[kind];
    if (tList) {
      for (const item of tList) {
        this.rootGroup.remove(item.mesh);
        if (item.mesh.geometry && !disposedGeos.has(item.mesh.geometry)) {
          disposedGeos.add(item.mesh.geometry);
          item.mesh.geometry.dispose();
        }
        const mat = item.mesh.material;
        if (mat && !Array.isArray(mat) && !disposedMats.has(mat)) {
          disposedMats.add(mat);
          mat.dispose();
        }
        item.mesh.dispose();
      }
      delete this.customArchetypeMeshes[kind];
    }
    const pList = this.customLotParkedMeshes[kind];
    if (pList) {
      for (const item of pList) {
        this.lotParkedGroup.remove(item.mesh);
        if (item.mesh.geometry && !disposedGeos.has(item.mesh.geometry)) {
          disposedGeos.add(item.mesh.geometry);
          item.mesh.geometry.dispose();
        }
        const mat = item.mesh.material;
        if (mat && !Array.isArray(mat) && !disposedMats.has(mat)) {
          disposedMats.add(mat);
          mat.dispose();
        }
        item.mesh.dispose();
      }
      delete this.customLotParkedMeshes[kind];
    }
  }

  /**
   * Optional drop-in Blender 3D (.glb) override hook for all 6 vehicle archetypes.
   * Preserves original Blender PBR materials while applying selective automotive paint tinting
   * per instance for BOTH moving AI traffic AND GPU-instanced parked lot vehicles.
   */
  public async tryApplyBlenderVehicleOverrides(): Promise<number> {
    let applied = 0;
    for (const kind of ProceduralVehicleBuilder.getAllArchetypes()) {
      await blenderAssetManager.loadSlot('vehicles', kind);
      const parts = blenderAssetManager.getCalibratedInstancedParts('vehicles', kind);
      this.disposeCustomVehicleMeshes(kind);

      if (!parts || parts.length === 0) {
        continue;
      }

      const paintStrength = kind === 'shuttle' ? 0.50 : 0.90;
      const trafficList: Array<{ mesh: THREE.InstancedMesh; isEmissiveLight: boolean; isPaintTintable: boolean }> = [];
      const parkedList: Array<{ mesh: THREE.InstancedMesh; isPaintTintable: boolean }> = [];
      for (let idx = 0; idx < parts.length; idx++) {
        const p = parts[idx];
        const tMat = p.material.clone();
        const pMat = p.material.clone();
        const isPaintTintable = !p.isEmissiveLight && Boolean(
          (tMat as THREE.MeshStandardMaterial).isMeshStandardMaterial ||
          (tMat as THREE.MeshPhysicalMaterial).isMeshPhysicalMaterial
        );
        if (isPaintTintable) {
          const bodyTintProfile =
            blenderAssetManager.getManifestEntry('vehicles', kind)?.bodyTintProfile ??
            getVehicleBodyTintProfile(kind);
          applySelectiveVehiclePaintTint(tMat, {
            mode: 'instanced',
            strength: paintStrength,
            bodyTintProfile,
          });
          applySelectiveVehiclePaintTint(pMat, {
            mode: 'instanced',
            strength: paintStrength,
            bodyTintProfile,
          });
        }

        const tMesh = new THREE.InstancedMesh(p.geometry, tMat, this.capacity);
        tMesh.name = `CustomTraffic_${kind}_${idx}_${p.name}`;
        tMesh.castShadow = true;
        tMesh.receiveShadow = true;
        tMesh.frustumCulled = false;
        tMesh.count = 0;
        this.rootGroup.add(tMesh);
        trafficList.push({ mesh: tMesh, isEmissiveLight: p.isEmissiveLight, isPaintTintable });

        const pMesh = new THREE.InstancedMesh(
          p.geometry,
          pMat,
          AmbientTrafficSystem.MAX_LOT_PARKED_VEHICLES
        );
        pMesh.name = `CustomLotParked_${kind}_${idx}_${p.name}`;
        pMesh.castShadow = false;
        pMesh.receiveShadow = true;
        pMesh.frustumCulled = false;
        pMesh.count = 0;
        this.lotParkedGroup.add(pMesh);
        parkedList.push({ mesh: pMesh, isPaintTintable });
      }

      this.customArchetypeMeshes[kind] = trafficList;
      this.customLotParkedMeshes[kind] = parkedList;
      applied++;
    }

    if (this.isUsingWasm() && this.wasmCore) {
      this.pullWasmStateAndMatrices(true);
    } else {
      this.syncInstanceMatrices(true);
    }
    this.rebuildLotParkedMatrices();
    this.refreshVehicleLightingState();
    return applied;
  }

  public static stepTrafficSignalsViaWasm(
    junctions: ReadonlyArray<{ x: number; z: number; nsDur?: number; ewDur?: number; queueNs?: number; queueEw?: number; queuePed?: number }>,
    dtSec: number,
    emergencyMult: number = 1.0
  ): { phases: number[]; activeNsGreen: number; activeEwGreen: number } | null {
    const inst = WasmCoreBridge.getShared();
    if (!inst || typeof inst.exports.sig_phase_step !== 'function') return null;
    const ex = inst.exports;
    ex.sig_phase_reset();
    const n = Math.min(128, junctions.length);
    for (let i = 0; i < n; i++) {
      const j = junctions[i];
      ex.sig_phase_add_junction(j.x, j.z, j.nsDur ?? 18, j.ewDur ?? 16, 0);
      ex.sig_phase_set_queues(i, j.queueNs ?? 0, j.queueEw ?? 0, j.queuePed ?? 0);
    }
    const count = ex.sig_phase_step(dtSec, emergencyMult);
    return {
      phases: Array.from(inst.i32View(ex.sig_phase_state_ptr(), count)),
      activeNsGreen: ex.sig_phase_active_ns(),
      activeEwGreen: ex.sig_phase_active_ew(),
    };
  }
}
