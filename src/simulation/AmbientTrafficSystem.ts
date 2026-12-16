import * as THREE from 'three';
import type { RoadGraph } from '../roads/RoadGraph';
import type { RoadEdge } from '../roads/RoadTypes';
import { ROAD_PROFILES } from '../roads/RoadTypes';
import type { Terrain } from '../world/Terrain';
import type { WeatherType } from '../world/WeatherSystem';
import { MaterialLibrary } from '../materials/MaterialLibrary';
import {
  ProceduralVehicleBuilder,
  VEHICLE_ARCHETYPE_SPECS,
  VEHICLE_PAINT_PALETTE,
  VehicleArchetype,
} from './ProceduralVehicleBuilder';
import {
  createStandaloneVehicleVisual,
  getVehicleArchetypeLabel,
  type EnterableVehicleCandidate,
  type VehicleVisualHandle,
} from './DrivableVehicleController';
import { WasmCoreBridge, type WasmCoreInstance } from '../wasm/WasmCoreBridge';

export type UrbanLifeDensity = 'low' | 'normal' | 'high';
export type VehicleKind = VehicleArchetype;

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
  pitch: number;
  orientation: THREE.Quaternion;
  isBraking: boolean;
  stuckTimer: number; // Deadlock recovery timer (relocates cleanly after > 7.0s)
  lockedNodeId: string | null; // Current intersection slot lock held by this vehicle
  turningInCulDeSac: boolean;
  turnCenter: THREE.Vector3;
  turnStartAngle: number;
  turnProgress: number; // 0..1 (0..PI arc)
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

export interface ArchetypeInstancedSet {
  body: THREE.InstancedMesh;
  glass: THREE.InstancedMesh;
  trimWheel: THREE.InstancedMesh;
  rim: THREE.InstancedMesh;
  lights: THREE.InstancedMesh;
  capacity: number;
}

const DENSITY_VEHICLE_TARGETS: Record<UrbanLifeDensity, number> = {
  low: 20,
  normal: 45,
  high: 75,
};

/**
 * Balanced Indonesian urban fleet mix: 35% MPV, 30% Hatchback, 25% Sedan, 10% Shuttle.
 */
const FLEET_DISTRIBUTION_SLOTS: VehicleArchetype[] = [
  'mpv', 'hatchback', 'sedan', 'mpv', 'hatchback',
  'sedan', 'mpv', 'hatchback', 'shuttle', 'sedan',
  'mpv', 'hatchback', 'mpv', 'sedan', 'hatchback',
  'mpv', 'sedan', 'hatchback', 'mpv', 'shuttle',
];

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
  public readonly shadowMesh: THREE.InstancedMesh;
  public readonly headlightBeamMesh: THREE.InstancedMesh;

  // Compatibility aliases referencing primary shared-material meshes
  public readonly bodyMesh: THREE.InstancedMesh;
  public readonly wheelMesh: THREE.InstancedMesh;
  public readonly rimMesh: THREE.InstancedMesh;
  public readonly lightsMesh: THREE.InstancedMesh;

  private readonly bodyMat: THREE.MeshStandardMaterial;
  private readonly glassMat: THREE.MeshStandardMaterial;
  private readonly trimWheelMat: THREE.MeshStandardMaterial;
  private readonly rimMat: THREE.MeshStandardMaterial;
  private readonly lightsMat: THREE.MeshStandardMaterial;
  private readonly shadowMat: THREE.MeshBasicMaterial;
  private readonly shadowGeo: THREE.BufferGeometry;
  private readonly headlightBeamMat: THREE.MeshBasicMaterial;
  private readonly headlightBeamGeo: THREE.BufferGeometry;

  private readonly scene: THREE.Scene;
  private graph: RoadGraph | null = null;
  private terrain: Terrain | null = null;
  public wasmCore: WasmCoreInstance | null = null;
  private readonly capacity: number;
  private wasmSynced: boolean = false;

  public agents: VehicleAgentState[] = [];
  public parkedVehicles: ParkedVehicleState[] = [];
  public readonly parkedGroup: THREE.Group;
  private nextParkedVehicleId: number = 100001;
  private playerVehicleObstacle: THREE.Vector3 | null = null;
  public readonly intersectionLocks: Map<string, number> = new Map();
  public enabled: boolean = true;
  public signalsEnabled: boolean = true;
  public signalClock: number = 0;
  public density: UrbanLifeDensity = 'normal';
  public currentHour: number = 12.0;
  public isRainActive: boolean = false;
  public currentWetness: number = 0.0;
  public isNightLightsActive: boolean = false;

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

    // 1. Refined Studio Automotive Paint Material (per-instance color via setColorAt)
    this.bodyMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      roughness: 0.34,
      metalness: 0.14,
      envMap,
      envMapIntensity: 0.28,
    });

    // 2. Deep Architectural Tinted Greenhouse Glass Material
    this.glassMat = new THREE.MeshStandardMaterial({
      color: 0x1e2c3a,
      roughness: 0.10,
      metalness: 0.35,
      envMap,
      envMapIntensity: 0.55,
    });

    // 3. Matte Rubber Tires, Dark Grilles, Fender Cavities & Pillars (roughness 0.92, zero specular glitter)
    this.trimWheelMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      vertexColors: true,
      roughness: 0.92,
      metalness: 0.0,
      envMap: null,
      envMapIntensity: 0.0,
    });

    // 4. Satin Metallic Alloy Rim & Dark Hubcap Material (#7D8A99 / #2A323D, roughness 0.45, metalness 0.40)
    this.rimMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      vertexColors: true,
      roughness: 0.45,
      metalness: 0.40,
      envMap,
      envMapIntensity: 0.35,
    });

    // 5. Headlights & Taillights Material (emissive activates automatically at night/rain)
    this.lightsMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      vertexColors: true,
      roughness: 0.22,
      metalness: 0.0,
      emissive: new THREE.Color(0x000000),
      emissiveIntensity: 0.0,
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

    // 7. Translucent Warm Asphalt Headlight Light-Cone Fan (active at night & rain)
    this.headlightBeamGeo = ProceduralVehicleBuilder.buildHeadlightConeGeometry();
    this.headlightBeamMat = new THREE.MeshBasicMaterial({
      color: 0xffeeb8,
      vertexColors: true,
      transparent: true,
      opacity: 0.24,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
      polygonOffset: true,
      polygonOffsetFactor: -3,
      polygonOffsetUnits: -3,
    });

    const cap = this.capacity;
    const makeArchetypeSet = (type: VehicleArchetype): ArchetypeInstancedSet => {
      const bundle = ProceduralVehicleBuilder.getArchetype(type);

      const body = new THREE.InstancedMesh(bundle.bodyGeo, this.bodyMat, cap);
      body.name = `TrafficBody_${type}`;
      body.castShadow = true;
      body.receiveShadow = true;
      body.frustumCulled = false;
      body.count = 0;

      const glass = new THREE.InstancedMesh(bundle.glassGeo, this.glassMat, cap);
      glass.name = `TrafficGlass_${type}`;
      glass.castShadow = false;
      glass.receiveShadow = true;
      glass.frustumCulled = false;
      glass.count = 0;

      const trimWheel = new THREE.InstancedMesh(bundle.trimWheelGeo, this.trimWheelMat, cap);
      trimWheel.name = `TrafficTrimWheel_${type}`;
      trimWheel.castShadow = false;
      trimWheel.receiveShadow = true;
      trimWheel.frustumCulled = false;
      trimWheel.count = 0;

      const rim = new THREE.InstancedMesh(bundle.rimGeo, this.rimMat, cap);
      rim.name = `TrafficRim_${type}`;
      rim.castShadow = false;
      rim.receiveShadow = true;
      rim.frustumCulled = false;
      rim.count = 0;

      const lights = new THREE.InstancedMesh(bundle.lightsGeo, this.lightsMat, cap);
      lights.name = `TrafficLights_${type}`;
      lights.castShadow = false;
      lights.receiveShadow = false;
      lights.frustumCulled = false;
      lights.count = 0;

      this.rootGroup.add(body, glass, trimWheel, rim, lights);
      return { body, glass, trimWheel, rim, lights, capacity: cap };
    };

    this.archetypeMeshes = {
      hatchback: makeArchetypeSet('hatchback'),
      mpv: makeArchetypeSet('mpv'),
      sedan: makeArchetypeSet('sedan'),
      shuttle: makeArchetypeSet('shuttle'),
    };

    this.shadowMesh = new THREE.InstancedMesh(this.shadowGeo, this.shadowMat, cap);
    this.shadowMesh.name = 'TrafficContactShadows';
    this.shadowMesh.castShadow = false;
    this.shadowMesh.receiveShadow = false;
    this.shadowMesh.frustumCulled = false;
    this.shadowMesh.renderOrder = 1;
    this.shadowMesh.count = 0;
    this.rootGroup.add(this.shadowMesh);

    this.headlightBeamMesh = new THREE.InstancedMesh(this.headlightBeamGeo, this.headlightBeamMat, cap);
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
    return this.wasmCore !== null && this.wasmSynced;
  }

  private roadTypeToCode(type: string): number {
    if (type === 'arterial') return 0;
    if (type === 'collector') return 1;
    if (type === 'local') return 2;
    return 3;
  }

  private syncGraphToWasmAndRebuild(targetCount: number): boolean {
    const core = this.wasmCore;
    if (!core || !this.graph) return false;
    const ex = core.exports;
    ex.traffic_reset();

    const nodeIdxMap = new Map<string, number>();
    let numericNodeId = 1;
    for (const node of this.graph.nodes.values()) {
      const idx = ex.traffic_add_node(numericNodeId++, node.position.x, node.position.y, node.position.z);
      if (idx >= 0) nodeIdxMap.set(node.id, idx);
    }

    let numericEdgeId = 1;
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
      ex.traffic_add_edge(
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
    const archetypes = ProceduralVehicleBuilder.getAllArchetypes();

    if (this.agents.length !== count) {
      this.agents = new Array(count);
      for (let i = 0; i < count; i++) {
        const k = archetypes[Math.max(0, Math.min(3, kindArr[i]))];
        const colHex = VEHICLE_PAINT_PALETTE[
          Math.abs(colorIdxArr ? colorIdxArr[i] : i) % VEHICLE_PAINT_PALETTE.length
        ];
        this.agents[i] = {
          id: idArr ? idArr[i] : i + 1,
          kind: k,
          edgeId: 'wasm',
          t: 0.5,
          direction: dir[i] >= 0 ? 1 : -1,
          maxSpeed: 10.0,
          currentSpeed: 8.0,
          laneOffset: 2.0,
          position: new THREE.Vector3(posX[i], posY[i], posZ[i]),
          headingYaw: yawArr ? yawArr[i] : 0,
          pitch: pitch[i],
          orientation: new THREE.Quaternion(),
          isBraking: false,
          stuckTimer: 0,
          lockedNodeId: null,
          turningInCulDeSac: false,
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
        if (idArr) a.id = idArr[i];
        a.kind = archetypes[Math.max(0, Math.min(3, kindArr[i]))];
        a.position.set(posX[i], posY[i], posZ[i]);
        if (yawArr) a.headingYaw = yawArr[i];
        a.pitch = pitch[i];
        a.direction = dir[i] >= 0 ? 1 : -1;
        if (colorIdxArr) {
          a.color.setHex(
            VEHICLE_PAINT_PALETTE[Math.abs(colorIdxArr[i]) % VEHICLE_PAINT_PALETTE.length]
          );
        }
      }
    }

    const tmpCol = new THREE.Color();
    for (let kIdx = 0; kIdx < archetypes.length; kIdx++) {
      const type = archetypes[kIdx];
      const set = this.archetypeMeshes[type];
      const c = Math.min(this.capacity, ex.traffic_archetype_count(kIdx));
      set.body.count = c;
      set.glass.count = c;
      set.trimWheel.count = c;
      set.rim.count = c;
      set.lights.count = c;

      if (c > 0) {
        const matView = core.f32View(ex.traffic_body_matrices_ptr(kIdx), c * 16);
        (set.body.instanceMatrix.array as Float32Array).set(matView);
        (set.glass.instanceMatrix.array as Float32Array).set(matView);
        (set.trimWheel.instanceMatrix.array as Float32Array).set(matView);
        (set.rim.instanceMatrix.array as Float32Array).set(matView);
        (set.lights.instanceMatrix.array as Float32Array).set(matView);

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
    }

    const shadowView = core.f32View(ex.traffic_shadow_matrices_ptr(), count * 16);
    (this.shadowMesh.instanceMatrix.array as Float32Array).set(shadowView);
    this.shadowMesh.count = count;
    this.shadowMesh.visible = count > 0;
    this.shadowMesh.instanceMatrix.needsUpdate = true;

    const beamActive = this.isNightLightsActive && count > 0;
    if (beamActive) {
      const beamView = core.f32View(ex.traffic_beam_matrices_ptr(), count * 16);
      (this.headlightBeamMesh.instanceMatrix.array as Float32Array).set(beamView);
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
    if (enabled && this.agents.length === 0 && this.graph) {
      this.rebuildAgents();
    } else if (!enabled) {
      this.zeroAllMeshCounts();
    } else {
      this.syncInstanceMatrices();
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
    if (!this.enabled || this.agents.length === 0) return 0;
    let calls = 0;
    for (const type of ProceduralVehicleBuilder.getAllArchetypes()) {
      if (this.archetypeMeshes[type].body.count > 0) {
        calls += 5; // body + glass + trimWheel + rim + lights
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
    this.wasmCore?.exports?.traffic_set_time_of_day?.(hour);
    this.refreshVehicleLightingState();
  }

  public setSignalsEnabled(enabled: boolean): void {
    this.signalsEnabled = enabled;
    this.trafficSignalGroup.visible = enabled && this.enabled;
    this.wasmCore?.exports?.traffic_set_signals_enabled?.(enabled ? 1 : 0);
  }

  public getSignalClock(): number {
    return this.signalClock;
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
      if (node.connectedEdgeIds.length < 3) continue;
      const gx = node.position.x + 5.8;
      const gz = node.position.z + 5.8;
      const gy = this.sampleSurfaceY(gx, gz, node.position.y);

      const poleGroup = new THREE.Group();
      poleGroup.position.set(gx, gy - 0.06, gz);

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
    this.trafficSignalGroup.visible = this.signalsEnabled && this.enabled && this.signalNodes.length > 0;
  }

  private updateTrafficSignalVisuals(): void {
    if (!this.signalsEnabled || this.signalNodes.length === 0) return;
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
          : Math.floor((this.signalClock + (s.nodeIdx % 4) * 1.5) / 6.0) & 1;

      const ewGreen = phase === 0;
      const ewHex = ewGreen ? 0x22c55e : 0xef4444;
      const nsHex = ewGreen ? 0xef4444 : 0x22c55e;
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
      if (this.enabled && this.agents.length > 0 && (changed || this.headlightBeamMesh.count !== this.agents.length)) {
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
      this.headlightBeamMesh.count = 0;
      this.headlightBeamMesh.visible = false;
    }
  }

  public getVehicularEdges(): RoadEdge[] {
    if (!this.graph) return [];
    const out: RoadEdge[] = [];
    for (const edge of this.graph.edges.values()) {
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
    const wy = this.sampleSurfaceY(wx, wz, pCenter.y);
    outPos.set(wx, wy, wz);
    return { dirX, dirZ };
  }

  private computeLaneOffsetForEdge(edge: RoadEdge): number {
    const profile = { ...ROAD_PROFILES[edge.type], ...edge.customProfile };
    const width = profile.width || 8.0;
    return Math.max(1.35, Math.min(width * 0.25, 2.45));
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
      if (other.position.distanceToSquared(pos) < minSq) {
        return false;
      }
    }
    if (nodeClearanceM > 0 && this.graph) {
      const nodeSq = nodeClearanceM * nodeClearanceM;
      for (const node of this.graph.nodes.values()) {
        if (node.connectedEdgeIds.length >= 2) {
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
    const targetCount = Math.min(this.capacity, maxTarget, Math.max(2, lengthBasedCap));

    // Accelerated C++20/WASM SIMD128 path (O(1) SpatialHash spawn + zero-copy matrix arenas)
    if (this.wasmCore && this.syncGraphToWasmAndRebuild(targetCount)) {
      this.refreshVehicleLightingState();
      return;
    }

    let spawnedId = 1;
    const minSpawnClearance = AmbientTrafficSystem.SPAWN_CLEARANCE_M;

    for (let i = 0; i < targetCount; i++) {
      let chosenEdge: RoadEdge | null = null;
      let chosenT = 0.5;
      let chosenDir: 1 | -1 = i % 2 === 0 ? 1 : -1;
      let chosenLaneOffset = 1.8;

      // Try up to 48 well-spaced candidate slots across all edges; strictly reject any slot < 12.0m from another car
      const maxAttempts = Math.min(64, Math.max(24, edges.length * 6));
      for (let attempt = 0; attempt < maxAttempts; attempt++) {
        const edgeIdx = (i + attempt) % edges.length;
        const edge = edges[edgeIdx];
        const dir: 1 | -1 = (i + attempt) % 2 === 0 ? 1 : -1;
        const laneOff = this.computeLaneOffsetForEdge(edge);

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
          break;
        }
      }

      if (!chosenEdge) {
        continue; // Road network saturated at 12.0m minimum spacing — never force a pile-up!
      }

      let kind: VehicleArchetype = FLEET_DISTRIBUTION_SLOTS[(spawnedId - 1) % FLEET_DISTRIBUTION_SLOTS.length];
      if (kind === 'shuttle' && chosenEdge.type === 'alley') {
        kind = 'hatchback';
      }

      let maxSpeed = 10.0;
      if (kind === 'hatchback') maxSpeed = 9.8;
      else if (kind === 'mpv') maxSpeed = 9.4;
      else if (kind === 'sedan') maxSpeed = 10.8;
      else if (kind === 'shuttle') maxSpeed = 7.4;

      if (chosenEdge.type === 'alley') {
        maxSpeed *= 0.62;
      } else if (chosenEdge.type === 'arterial') {
        maxSpeed *= 1.18;
      }

      // Shuttles favor refined Pearl White / Steel Blue transit tones; passenger cars use full 8-color studio palette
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
        pitch: 0,
        orientation: new THREE.Quaternion(),
        isBraking: false,
        stuckTimer: 0,
        lockedNodeId: null,
        turningInCulDeSac: false,
        turnCenter: new THREE.Vector3(),
        turnStartAngle: 0,
        turnProgress: 0,
        turnRadius: Math.max(2.8, chosenLaneOffset + 1.2),
        color: new THREE.Color(colorHex),
      };

      this.placeAgentOnEdge(agent, chosenEdge);
      this.agents.push(agent);
    }

    this.syncInstanceMatrices(true);
    this.refreshVehicleLightingState();
  }

  /**
   * Samples exact asphalt surface height conforming to RoadGeometryBuilder (+0.06m deck conformance).
   */
  private sampleSurfaceY(x: number, z: number, fallbackY: number): number {
    if (!this.terrain) return Math.max(0.06, fallbackY + 0.06);
    const designY =
      typeof (this.terrain as any).getDesignSurfaceHeightAt === 'function'
        ? (this.terrain as any).getDesignSurfaceHeightAt(x, z)
        : this.terrain.getHeightAt(x, z);
    const rawY = this.terrain.getHeightAt(x, z);
    const base = Math.max(designY, rawY);
    if (base < 0.25) {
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
    fallbackY: number
  ): void {
    const spec = VEHICLE_ARCHETYPE_SPECS[agent.kind];
    const halfWb = spec.wheelbase * 0.5;

    const frontX = centerX + dirX * halfWb;
    const frontZ = centerZ + dirZ * halfWb;
    const rearX = centerX - dirX * halfWb;
    const rearZ = centerZ - dirZ * halfWb;

    const yFront = this.sampleSurfaceY(frontX, frontZ, fallbackY);
    const yRear = this.sampleSurfaceY(rearX, rearZ, fallbackY);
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
    agent.position.set(centerX, wy, centerZ);
    agent.headingYaw = Math.atan2(dirX, dirZ);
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

    this.applyAxleAlignedPose(agent, wx, wz, dirX, dirZ, pCenter.y);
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
      const laneOff = this.computeLaneOffsetForEdge(edge);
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

    for (let j = 0; j < this.agents.length; j++) {
      const other = this.agents[j];
      if (other.id === agent.id) continue;

      this._tmpDelta.subVectors(other.position, agent.position);
      const dist = this._tmpDelta.length();
      if (dist >= detectR) continue;

      const invDist = dist > 1e-4 ? 1 / dist : 0;
      const forwardDot =
        (this._tmpDelta.x * this._tmpFwd.x +
          this._tmpDelta.y * this._tmpFwd.y +
          this._tmpDelta.z * this._tmpFwd.z) *
        invDist;

      // Hard Anti-Clipping Separation (< 4.2m): hold trailing / lower-priority vehicle completely
      if (dist < hardR) {
        if (forwardDot > 0.05 || (Math.abs(forwardDot) <= 0.05 && agent.id > other.id)) {
          hardHold = true;
          speedLimit = 0;
          braking = true;
          break;
        }
      }

      // Smooth 3D Forward Cone Braking (dist < 9.0m and dot > 0.45 -> smooth stop at <= 6.5m)
      if (forwardDot > 0.45) {
        braking = true;
        if (dist <= stopR) {
          speedLimit = 0;
        } else {
          const factor = (dist - stopR) / (detectR - stopR);
          speedLimit = Math.min(speedLimit, agent.maxSpeed * factor);
        }
      }
    }

    if (!hardHold && this.playerVehicleObstacle) {
      this._tmpDelta.subVectors(this.playerVehicleObstacle, agent.position);
      const dist = this._tmpDelta.length();
      if (dist < detectR + 1.0) {
        const invDist = dist > 1e-4 ? 1 / dist : 0;
        const forwardDot =
          (this._tmpDelta.x * this._tmpFwd.x +
            this._tmpDelta.y * this._tmpFwd.y +
            this._tmpDelta.z * this._tmpFwd.z) *
          invDist;
        if (dist < hardR + 0.6 && forwardDot > 0.05) {
          hardHold = true;
          speedLimit = 0;
          braking = true;
        } else if (forwardDot > 0.45) {
          braking = true;
          if (dist <= stopR + 0.6) {
            speedLimit = 0;
          } else {
            const factor = (dist - (stopR + 0.6)) / (detectR - stopR);
            speedLimit = Math.min(speedLimit, agent.maxSpeed * THREE.MathUtils.clamp(factor, 0, 1));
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
    for (let j = 0; j < this.agents.length; j++) {
      const other = this.agents[j];
      if (other.id === agent.id) continue;
      const nextDistSq = candidatePos.distanceToSquared(other.position);
      if (nextDistSq < barrierSq) {
        const curDistSq = agent.position.distanceToSquared(other.position);
        // Reject any step that moves closer or stays trapped inside the 4.0m hard barrier
        if (nextDistSq <= curDistSq + 1e-4) {
          return true;
        }
      }
    }
    if (this.playerVehicleObstacle) {
      const pSq = (barrierR + 0.5) * (barrierR + 0.5);
      const nextDistSq = candidatePos.distanceToSquared(this.playerVehicleObstacle);
      if (nextDistSq < pSq) {
        const curDistSq = agent.position.distanceToSquared(this.playerVehicleObstacle);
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

    // Accelerated C++20/WASM SIMD128 single-call simulation step + zero-copy InstancedMesh upload
    if (this.isUsingWasm() && this.wasmCore) {
      const useTerrain = this.terrain && this.terrain.wasmCore === this.wasmCore ? 1 : 0;
      this.wasmCore.exports.traffic_step(dt, useTerrain, this.isNightLightsActive ? 1 : 0);
      if (typeof this.wasmCore.exports.traffic_signal_clock === 'function') {
        this.signalClock = this.wasmCore.exports.traffic_signal_clock();
      }
      this.updateTrafficSignalVisuals();
      this.pullWasmStateAndMatrices(false);
      return;
    }

    this.updateTrafficSignalVisuals();

    this.simTick++;

    // 1. Maintain Intersection Slot Locks: release locks once owner has cleared > 6.8m past node
    for (const [nodeId, ownerId] of Array.from(this.intersectionLocks.entries())) {
      const node = this.graph.nodes.get(nodeId);
      const owner = this.agents.find((ag) => ag.id === ownerId);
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

    for (let i = 0; i < this.agents.length; i++) {
      const a = this.agents[i];
      const edge = this.graph.edges.get(a.edgeId);
      if (!edge) continue;

      // Global 3D collision check applies to BOTH straight driving AND cul-de-sac U-turns
      const colCheck = this.evaluateGlobalCollisionLimit(a);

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

      if (arrivalNode) {
        const distToNode = Math.hypot(
          a.position.x - arrivalNode.position.x,
          a.position.z - arrivalNode.position.z
        );
        const lockR = AmbientTrafficSystem.INTERSECTION_LOCK_RADIUS_M;
        const stopLine = AmbientTrafficSystem.STOP_LINE_OFFSET_M;

        if (distToNode <= stopLine + 3.5) {
          const currentOwner = this.intersectionLocks.get(arrivalNodeId);
          let otherInsideJunction = false;
          for (let j = 0; j < this.agents.length; j++) {
            const other = this.agents[j];
            if (other.id === a.id) continue;
            const dOther = Math.hypot(
              other.position.x - arrivalNode.position.x,
              other.position.z - arrivalNode.position.z
            );
            if (dOther <= lockR) {
              otherInsideJunction = true;
              break;
            }
          }

          if ((currentOwner !== undefined && currentOwner !== a.id) || (currentOwner !== a.id && otherInsideJunction)) {
            // Another vehicle holds or occupies the intersection: stop cleanly behind stopLineOffset = 7.5m
            if (distToNode <= stopLine + 0.6) {
              targetSpeed = 0;
              isBraking = true;
            } else {
              const ramp = (distToNode - stopLine) / 3.5;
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

      if (nextT >= 0.985 || nextT <= 0.015) {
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

        if (candidates.length > 0) {
          const startIdx = Math.floor(
            seededHash(a.id * 19 + this.simTick + Math.floor(a.position.x + a.position.z)) * candidates.length
          );
          let transitioned = false;

          for (let c = 0; c < candidates.length; c++) {
            const nextEdge = candidates[(startIdx + c) % candidates.length];
            const nextDir: 1 | -1 = nextEdge.startNodeId === arrivalNodeId ? 1 : -1;
            const entryT = nextDir === 1 ? 0.025 : 0.975;
            const nextLaneOff = this.computeLaneOffsetForEdge(nextEdge);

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

    this.syncInstanceMatrices(false);
  }

  private syncInstanceMatrices(updateColors: boolean = false): void {
    const counters: Record<VehicleArchetype, number> = {
      hatchback: 0,
      mpv: 0,
      sedan: 0,
      shuttle: 0,
    };

    const activeCount = this.enabled ? this.agents.length : 0;
    const beamActive = this.isNightLightsActive && activeCount > 0;
    let shadowCount = 0;
    let beamCount = 0;

    for (let i = 0; i < activeCount; i++) {
      const a = this.agents[i];
      const set = this.archetypeMeshes[a.kind];
      const slot = counters[a.kind]++;
      const spec = VEHICLE_ARCHETYPE_SPECS[a.kind];

      this._mat.compose(a.position, a.orientation, this._unitScale);
      set.body.setMatrixAt(slot, this._mat);
      set.glass.setMatrixAt(slot, this._mat);
      set.trimWheel.setMatrixAt(slot, this._mat);
      set.rim.setMatrixAt(slot, this._mat);
      set.lights.setMatrixAt(slot, this._mat);

      if (updateColors) {
        set.body.setColorAt(slot, a.color);
      }

      // Soft oval underbody contact drop-shadow at Y = +0.025m scaled to vehicle footprint
      this._shadowScale.set(spec.width * 1.12, 1, spec.length * 1.08);
      this._mat.compose(a.position, a.orientation, this._shadowScale);
      this.shadowMesh.setMatrixAt(shadowCount++, this._mat);

      if (beamActive) {
        this._beamScale.set(spec.width / 1.76, 1, spec.length / 4.48);
        this._mat.compose(a.position, a.orientation, this._beamScale);
        this.headlightBeamMesh.setMatrixAt(beamCount++, this._mat);
      }
    }

    for (const type of ProceduralVehicleBuilder.getAllArchetypes()) {
      const set = this.archetypeMeshes[type];
      const c = counters[type];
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

  public setPlayerVehicleObstacle(pos: THREE.Vector3 | null): void {
    if (pos) {
      if (!this.playerVehicleObstacle) {
        this.playerVehicleObstacle = pos.clone();
      } else {
        this.playerVehicleObstacle.copy(pos);
      }
    } else {
      this.playerVehicleObstacle = null;
    }
    if (this.isUsingWasm() && this.wasmCore && typeof this.wasmCore.exports.traffic_set_player_obstacle === 'function') {
      this.wasmCore.exports.traffic_set_player_obstacle(
        pos ? 1 : 0,
        pos ? pos.x : 0,
        pos ? pos.y : 0,
        pos ? pos.z : 0
      );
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
      if (idx < 0) return null;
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

    const visual = createStandaloneVehicleVisual(spec.kind, spec.colorHex);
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
   * Checks horizontal proximity of player's car against active traffic and parked cars for soft anti-clipping.
   */
  public checkCollisionWithVehicles(worldPos: THREE.Vector3, minDistM: number = 3.4): THREE.Vector3 | null {
    const minSq = minDistM * minDistM;
    if (this.enabled) {
      for (let i = 0; i < this.agents.length; i++) {
        const p = this.agents[i].position;
        if (Math.abs(p.y - worldPos.y) > 2.6) continue;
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
      if (Math.abs(p.y - worldPos.y) > 2.6) continue;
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
      const set = this.archetypeMeshes[type];
      set.body.dispose();
      set.glass.dispose();
      set.trimWheel.dispose();
      set.rim.dispose();
      set.lights.dispose();
    }
    this.shadowMesh.dispose();
    this.shadowGeo.dispose();
    this.shadowMat.dispose();
    this.headlightBeamMesh.dispose();
    this.headlightBeamGeo.dispose();
    this.bodyMat.dispose();
    this.glassMat.dispose();
    this.trimWheelMat.dispose();
    this.rimMat.dispose();
    this.lightsMat.dispose();
    this.headlightBeamMat.dispose();
    this.scene.remove(this.parkedGroup);
    this.scene.remove(this.rootGroup);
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
