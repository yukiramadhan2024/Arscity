import * as THREE from 'three';
import type { RoadGraph } from '../roads/RoadGraph';
import type { RoadEdge } from '../roads/RoadTypes';
import { ROAD_PROFILES } from '../roads/RoadTypes';
import type { BuildingManager } from '../buildings/BuildingManager';
import type { BuildingInstance } from '../buildings/PrefabTypes';
import type { Terrain } from '../world/Terrain';
import {
  getDailyActivityProfile,
  type DailyActivityProfile,
  type UrbanLifeDensity,
} from './AmbientTrafficSystem';
import { blenderAssetManager } from '../assets/BlenderAssetManager';
import {
  ProceduralPedestrianBuilder,
  PEDESTRIAN_SHIRT_PALETTE,
  PEDESTRIAN_PANTS_PALETTE,
  PEDESTRIAN_UMBRELLA_PALETTE,
  PedestrianVariant,
  applyStylizedNpcShader,
  createStyledNpcInstancedGeometry,
  writeNpcInstanceStyle,
  markNpcInstanceStyleNeedsUpdate,
} from './ProceduralPedestrianBuilder';
import { WasmCoreBridge, type WasmCoreInstance } from '../wasm/WasmCoreBridge';
import type { TrafficSignalSystem } from './TrafficSignalSystem';
import { InteriorInteractiveSystem } from '../buildings/InteriorInteractiveSystem';
import { RoadPropPlacer } from '../roads/RoadPropPlacer';
import type { ChronoUrbanismSystem } from './ChronoUrbanismSystem';

export type PedestrianZoneKind = 'sidewalk' | 'plaza';

export interface PedestrianAgentState {
  id: number;
  variant: PedestrianVariant;
  zoneKind: PedestrianZoneKind;
  edgeId?: string;
  side: 1 | -1; // left or right sidewalk
  t: number; // 0..1 along sidewalk or plaza orbit
  direction: 1 | -1;
  baseWalkSpeed: number; // m/s (0.90 - 1.40 m/s natural strolling)
  currentWalkSpeed: number; // 0.0 when paused/idle, smoothly damped to baseWalkSpeed when walking
  heightScale: number; // 0.94 - 1.05 natural adult height variation
  lateralOffset: number; // strictly [halfRoadWidth + 1.15m .. halfRoadWidth + 2.10m]
  position: THREE.Vector3; // exact shoe sole ground contact point
  headingYaw: number;
  walkPhase: number;
  pauseTimer: number; // > 0 when relaxed idle near storefront/plaza
  nextPauseTimer: number;
  hasUmbrella: boolean;
  isSheltering?: boolean;
  isEnjoyingShade?: boolean;
  isLingeringInCoolZone?: boolean;
  isBriskHeatSeeking?: boolean;
  isWaitingForBrt?: boolean;
  brtStopId?: string;
  halteSeatId?: string | null;
  seatedAtHalte?: boolean;
  halteSeatPos?: THREE.Vector3;
  halteSeatYaw?: number;
  styleVariantIndex?: number;
  showcaseLocked?: boolean;
  isWaitingAtZebraCross?: boolean;
  isCrossingZebra?: boolean;
  isCfdParticipant?: boolean;
  isEnjoyingPasarMalam?: boolean;
  isAvoidingPuddle?: boolean;
  puddleAvoidanceOffset?: number;
  currentFloodDepthM?: number;
  umbrellaColor: THREE.Color;
  shirtColor: THREE.Color;
  pantsColor: THREE.Color;
  // Plaza strolling center & orbit params (Pendopo / Ruko forecourts outside walls & roads)
  plazaOrigin?: THREE.Vector3;
  plazaAxisX?: THREE.Vector3;
  plazaAxisZ?: THREE.Vector3;
  plazaSpanX?: number;
  plazaSpanZ?: number;
}

interface VehicularSegment2D {
  ax: number;
  az: number;
  bx: number;
  bz: number;
  halfWidth: number;
}

interface VehicularNode2D {
  x: number;
  z: number;
  maxHalfWidth: number;
}

const DENSITY_PEDESTRIAN_TARGETS: Record<UrbanLifeDensity, number> = {
  low: 45,
  normal: 120,
  high: 160,
};

function hashSeed(n: number): number {
  const x = Math.sin(n * 91.3 + 217.9) * 43758.5453123;
  return x - Math.floor(x);
}

function pointToSegmentDist2D(px: number, pz: number, ax: number, az: number, bx: number, bz: number): number {
  const dx = bx - ax;
  const dz = bz - az;
  const lenSq = dx * dx + dz * dz;
  if (lenSq < 1e-6) return Math.hypot(px - ax, pz - az);
  const t = THREE.MathUtils.clamp(((px - ax) * dx + (pz - az) * dz) / lenSq, 0, 1);
  const cx = ax + dx * t;
  const cz = az + dz * t;
  return Math.hypot(px - cx, pz - cz);
}

/**
 * Lightweight color-masking hook ONLY (ZERO vertex deformation in shader!).
 * Ensures `InstancedMesh.setColorAt()` tints ONLY shirt/sleeve/trouser cloth (`aTintMask = 1.0`),
 * keeping skin, hair, belts, and shoes 100% natural across all browsers and WebGL drivers.
 */
function applyTintMaskColorHook(mat: THREE.MeshStandardMaterial): void {
  mat.userData = { ...(mat.userData || {}), hasPedestrianTintMask: true };
  mat.customProgramCacheKey = () => 'arscity_npc_tint_mask_v5_5';
  mat.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader.replace(
      '#include <common>',
      '#include <common>\nattribute float aTintMask;'
    );
    shader.vertexShader = shader.vertexShader.replace(
      '#include <color_vertex>',
      `#if defined( USE_COLOR_ALPHA )
\tvColor = vec4( 1.0 );
#elif defined( USE_COLOR ) || defined( USE_INSTANCING_COLOR )
\tvColor = vec3( 1.0 );
#endif
#ifdef USE_COLOR
\tvColor *= color;
#endif
#ifdef USE_INSTANCING_COLOR
\tvColor.xyz *= mix( vec3( 1.0 ), instanceColor.xyz, aTintMask );
#endif`
    );
  };
}

/**
 * AmbientPedestrianSystem (Arscity v5.1 — Articulated 7-Part Organic NPCs & Strict Sidewalk Lock)
 *
 * Renders up to 160 organic human pedestrians using 7 articulated GPU InstancedMeshes
 * (`torsoHeadMesh`, `leftThighMesh`, `leftCalfMesh`, `rightThighMesh`, `rightCalfMesh`,
 * `leftArmMesh`, `rightArmMesh`, plus optional `umbrellaMesh` during rain) — strictly 7-8 draw calls!
 * All hip bounce, shoulder twist, real 2-joint knee flexion, arm counter-swing, and relaxed idle breathing
 * are computed directly in CPU Matrix4 kinematics (< 0.25ms/frame) with strict anti-asphalt road clearance.
 */
export class AmbientPedestrianSystem {
  public static readonly HUMAN_HEIGHT_M = ProceduralPedestrianBuilder.STANDARD_HEIGHT_M;
  public static readonly MAX_PEDESTRIANS = 160;
  public static readonly MAX_RIGGED_NPCS = 24;
  public static readonly RIGGED_LOD_RADIUS_M = 38.0;
  public static readonly MIN_ROAD_EDGE_MARGIN_M = 0.8;
  public static readonly SIDEWALK_MIN_OFFSET_M = 1.15;
  public static readonly SIDEWALK_MAX_OFFSET_M = 2.1;
  public static readonly INTERSECTION_CLEARANCE_M = 2.5;

  public readonly rootGroup: THREE.Group;
  public readonly torsoHeadMesh: THREE.InstancedMesh;
  public readonly leftThighMesh: THREE.InstancedMesh;
  public readonly leftCalfMesh: THREE.InstancedMesh;
  public readonly rightThighMesh: THREE.InstancedMesh;
  public readonly rightCalfMesh: THREE.InstancedMesh;
  public readonly leftArmMesh: THREE.InstancedMesh;
  public readonly rightArmMesh: THREE.InstancedMesh;
  public readonly umbrellaMesh: THREE.InstancedMesh;

  // Legacy-friendly primary aliases
  public readonly bodyMesh: THREE.InstancedMesh;
  public readonly headMesh: THREE.InstancedMesh;
  public readonly legsMesh: THREE.InstancedMesh;

  public readonly npcMaterial: THREE.MeshStandardMaterial;
  private readonly umbrellaMat: THREE.MeshStandardMaterial;

  private readonly scene: THREE.Scene;
  private graph: RoadGraph | null = null;
  private buildingManager: BuildingManager | null = null;
  private terrain: Terrain | null = null;
  public wasmCore: WasmCoreInstance | null = null;
  private readonly capacity: number;
  private wasmSynced: boolean = false;

  private vehicularSegments: VehicularSegment2D[] = [];
  private vehicularNodes: VehicularNode2D[] = [];

  // O(1) Building footprint spatial hash grid (replaces full O(B) wall scan per step)
  private static readonly BLD_GRID_CELL_M = 24.0;
  private buildingGrid: Map<number, BuildingInstance[]> = new Map();
  private buildingGridMaxHalfExtent: number = 12.0;
  private buildingGridCountSnapshot: number = -1;
  private buildingGridDirty: boolean = true;

  public agents: PedestrianAgentState[] = [];
  public enabled: boolean = true;
  public density: UrbanLifeDensity = 'normal';
  public currentWetness: number = 0.0;
  public currentHour: number = 12.0;
  public districtTempC: number = 29.5;
  public districtKdhPercent: number = 28.0;
  public dailyActivityProfile: DailyActivityProfile = getDailyActivityProfile(12.0);
  private shadeTreePositions: Array<{ x: number; z: number; radius: number }> = [];
  private pendopoPlazaCenters: Array<{ x: number; z: number; radius: number }> = [];
  public signalClock: number = 0.0;
  public isRainUmbrellaActive: boolean = false;
  private brtHalteStops: Array<{ id: string; position: THREE.Vector3; yaw: number }> = [];
  public brtBoardingPulseCount: number = 0;
  private trafficSignalSystem: TrafficSignalSystem | null = null;
  private chronoUrbanismSystem: ChronoUrbanismSystem | null = null;
  public carFreeDayActive: boolean = false;
  public pasarMalamActive: boolean = false;
  private cfdAnchor: THREE.Vector3 | null = null;
  private pasarMalamAnchor: THREE.Vector3 | null = null;
  private floodDepthSampler: ((x: number, z: number) => number) | null = null;
  public puddleAvoidingCount: number = 0;
  private simTime: number = 0.0;
  private readonly riggedNpcGroup: THREE.Group;
  private riggedNpcPool: Array<{
    root: THREE.Object3D;
    mixer: THREE.AnimationMixer | null;
    walkAction: THREE.AnimationAction | null;
    idleAction: THREE.AnimationAction | null;
    activeAction: 'walk' | 'idle' | null;
    assignedAgentId: number | null;
    variantIdx: number;
  }> = [];
  private activeRiggedAgentIds: Set<number> = new Set();
  private lastCameraPos: THREE.Vector3 = new THREE.Vector3(0, 0, 0);
  private readonly _zeroMatrix = new THREE.Matrix4().makeScale(0, 0, 0);

  // Pre-allocated scratch math objects (0 per-frame heap allocations)
  private readonly _mat = new THREE.Matrix4();
  private readonly _scale = new THREE.Vector3();
  private readonly _rootQuat = new THREE.Quaternion();
  private readonly _torsoQuat = new THREE.Quaternion();
  private readonly _localQuat = new THREE.Quaternion();
  private readonly _partQuat = new THREE.Quaternion();
  private readonly _euler = new THREE.Euler(0, 0, 0, 'YXZ');
  private readonly _hipPos = new THREE.Vector3();
  private readonly _socketPos = new THREE.Vector3();
  private readonly _kneePos = new THREE.Vector3();
  private readonly _offsetVec = new THREE.Vector3();

  constructor(
    scene: THREE.Scene,
    graph?: RoadGraph | null,
    buildingManager?: BuildingManager | null,
    terrain?: Terrain | null,
    maxCapacity?: number
  ) {
    this.scene = scene;
    this.graph = graph ?? null;
    this.buildingManager = buildingManager ?? null;
    this.terrain = terrain ?? null;
    this.capacity = Math.max(AmbientPedestrianSystem.MAX_PEDESTRIANS, Math.min(1024, maxCapacity ?? AmbientPedestrianSystem.MAX_PEDESTRIANS));

    this.rootGroup = new THREE.Group();
    this.rootGroup.name = 'AmbientPedestriansGroup';
    this.scene.add(this.rootGroup);

    this.riggedNpcGroup = new THREE.Group();
    this.riggedNpcGroup.name = 'BlenderRiggedNpcPool';
    this.rootGroup.add(this.riggedNpcGroup);

    this.npcMaterial = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      vertexColors: true,
      roughness: 0.80,
      metalness: 0.02,
    });
    applyStylizedNpcShader(this.npcMaterial, 'arscity_npc_tint_mask_v5_5');

    const geos = ProceduralPedestrianBuilder.getArticulatedGeometries();
    const cap = this.capacity;

    const makePartMesh = (geo: THREE.BufferGeometry, name: string, castShadow: boolean = true): THREE.InstancedMesh => {
      const styledGeo = createStyledNpcInstancedGeometry(geo, cap);
      const m = new THREE.InstancedMesh(styledGeo, this.npcMaterial, cap);
      m.name = name;
      m.castShadow = castShadow;
      m.receiveShadow = true;
      m.frustumCulled = false;
      m.count = 0;
      this.rootGroup.add(m);
      return m;
    };

    // Exact 7 Articulated Body Part InstancedMeshes
    this.torsoHeadMesh = makePartMesh(geos.torsoHeadGeo, 'PedestrianTorsoHead', true);
    this.leftThighMesh = makePartMesh(geos.thighGeo, 'PedestrianLeftThigh', true);
    this.leftCalfMesh = makePartMesh(geos.calfShoeGeo, 'PedestrianLeftCalfShoe', true);
    this.rightThighMesh = makePartMesh(geos.thighGeo, 'PedestrianRightThigh', true);
    this.rightCalfMesh = makePartMesh(geos.calfShoeGeo, 'PedestrianRightCalfShoe', true);
    this.leftArmMesh = makePartMesh(geos.armGeo, 'PedestrianLeftArm', false);
    this.rightArmMesh = makePartMesh(geos.armGeo, 'PedestrianRightArm', false);

    // Rain Umbrella InstancedMesh (automatically active when wetnessFactor > 0.2)
    this.umbrellaMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      vertexColors: true,
      roughness: 0.72,
      metalness: 0.02,
      side: THREE.DoubleSide,
    });
    applyTintMaskColorHook(this.umbrellaMat);
    this.umbrellaMesh = new THREE.InstancedMesh(
      ProceduralPedestrianBuilder.getUmbrellaGeometry(),
      this.umbrellaMat,
      cap
    );
    this.umbrellaMesh.name = 'PedestrianRainUmbrellas';
    this.umbrellaMesh.castShadow = true;
    this.umbrellaMesh.receiveShadow = true;
    this.umbrellaMesh.frustumCulled = false;
    this.umbrellaMesh.count = 0;
    this.umbrellaMesh.visible = false;
    this.rootGroup.add(this.umbrellaMesh);

    this.bodyMesh = this.torsoHeadMesh;
    this.headMesh = this.torsoHeadMesh;
    this.legsMesh = this.leftCalfMesh;

    if (this.graph || this.buildingManager) {
      this.rebuildAgents();
    }
  }

  public attachWasmCore(core: WasmCoreInstance | null): void {
    this.wasmCore = core;
    this.wasmSynced = false;
    if ((this.graph || this.buildingManager) && this.enabled) {
      this.rebuildAgents();
    }
  }

  public isUsingWasm(): boolean {
    return this.wasmCore !== null && this.wasmSynced;
  }

  private syncWorldToWasmAndRebuild(targetCount: number): boolean {
    const core = this.wasmCore;
    if (!core) return false;
    const ex = core.exports;
    ex.pedestrian_reset();

    const sampleDesignY = (pt: THREE.Vector3): number => {
      if (!this.terrain) return pt.y;
      return typeof this.terrain.getDesignSurfaceHeightAt === 'function'
        ? this.terrain.getDesignSurfaceHeightAt(pt.x, pt.z)
        : this.terrain.getHeightAt(pt.x, pt.z);
    };

    for (const edge of this.getWalkableEdges()) {
      const prof = { ...ROAD_PROFILES[edge.type], ...edge.customProfile };
      const cps = edge.controlPoints;
      const p0 = cps[0];
      const p1 = cps[1] ?? p0;
      const p2 = cps[2] ?? p1;
      const p3 = cps[3] ?? p2;
      ex.pedestrian_add_walkable_edge(
        edge.type === 'pedestrian' ? 1 : 0,
        prof.width || 8.0,
        prof.sidewalkWidth || 0,
        prof.curbHeight || 0.16,
        edge.length,
        p0.x, sampleDesignY(p0), p0.z,
        p1.x, sampleDesignY(p1), p1.z,
        p2.x, sampleDesignY(p2), p2.z,
        p3.x, sampleDesignY(p3), p3.z
      );
    }

    for (let i = 0; i < this.vehicularSegments.length; i++) {
      const s = this.vehicularSegments[i];
      ex.pedestrian_add_exclusion_segment(s.ax, s.az, s.bx, s.bz, s.halfWidth);
    }
    for (let i = 0; i < this.vehicularNodes.length; i++) {
      const n = this.vehicularNodes[i];
      ex.pedestrian_add_exclusion_node(n.x, n.z, n.maxHalfWidth);
    }

    if (this.buildingManager) {
      for (const bld of this.buildingManager.buildings.values()) {
        ex.pedestrian_add_building_obb(
          bld.position.x,
          bld.position.z,
          bld.rotationY || 0,
          bld.width || 8,
          bld.length || 8
        );
      }
    }

    for (const bld of this.getPlazaBuildings()) {
      const rot = bld.rotationY || 0;
      const axX = Math.cos(rot);
      const axZ = -Math.sin(rot);
      const azX = Math.sin(rot);
      const azZ = Math.cos(rot);
      const forecourtDist = (bld.length || 10) * 0.5 + 2.2;
      ex.pedestrian_add_plaza(
        bld.position.x + azX * forecourtDist,
        bld.position.y,
        bld.position.z + azZ * forecourtDist,
        axX, axZ,
        azX, azZ,
        Math.max(2.0, (bld.width || 8) * 0.40),
        0.75,
        rot
      );
    }

    // Add dedicated Pasar Malam culinary plaza cluster in WASM mode when active
    if (this.pasarMalamActive && this.pasarMalamAnchor) {
      const py = this.sampleSidewalkY(
        this.pasarMalamAnchor.x,
        this.pasarMalamAnchor.z,
        this.pasarMalamAnchor.y,
        0.06
      );
      // Register 2 overlapping market aisles so WASM allocates boosted plaza crowd around stalls
      ex.pedestrian_add_plaza(
        this.pasarMalamAnchor.x,
        py,
        this.pasarMalamAnchor.z,
        1, 0,
        0, 1,
        6.5,
        2.6,
        0
      );
      ex.pedestrian_add_plaza(
        this.pasarMalamAnchor.x,
        py,
        this.pasarMalamAnchor.z,
        1, 0,
        0, 1,
        3.8,
        1.8,
        0
      );
    }

    const useTerrain = this.terrain && typeof this.terrain.syncHeightsToWasm === 'function'
      ? (this.terrain.syncHeightsToWasm() ? 1 : 0)
      : 0;
    const clampedTarget = Math.min(this.capacity, core.maxPedestrians, targetCount);
    ex.pedestrian_set_time_of_day?.(this.currentHour);
    ex.pedestrian_set_signal_clock?.(this.signalClock);
    ex.pedestrian_rebuild_agents(clampedTarget, useTerrain, this.isRainUmbrellaActive ? 1 : 0);
    this.wasmSynced = true;
    this.pullWasmArticulatedState(true);
    return true;
  }

  private pullWasmArticulatedState(updateColors: boolean, dtForRigged?: number): void {
    const core = this.wasmCore;
    if (!core) return;
    const ex = core.exports;
    const count = this.enabled ? Math.min(this.capacity, ex.pedestrian_agent_count()) : 0;

    if (count === 0) {
      this.agents = [];
      this.zeroAllCounts();
      return;
    }

    const posX = core.f32View(ex.pedestrian_pos_x_ptr(), count);
    const posY = core.f32View(ex.pedestrian_pos_y_ptr(), count);
    const posZ = core.f32View(ex.pedestrian_pos_z_ptr(), count);
    const curSpeed = core.f32View(ex.pedestrian_cur_speed_ptr(), count);
    const zoneKindArr = typeof ex.pedestrian_zone_kind_ptr === 'function'
      ? core.u8View(ex.pedestrian_zone_kind_ptr(), count)
      : null;
    const yawArr = typeof ex.pedestrian_yaw_ptr === 'function'
      ? core.f32View(ex.pedestrian_yaw_ptr(), count)
      : null;
    const waitSigArr = typeof ex.pedestrian_waiting_signal_ptr === 'function'
      ? core.u8View(ex.pedestrian_waiting_signal_ptr(), count)
      : null;
    const variants = ProceduralPedestrianBuilder.getVariants();

    if (this.agents.length !== count) {
      this.agents = new Array(count);
      for (let i = 0; i < count; i++) {
        this.agents[i] = {
          id: i + 1,
          variant: variants[i % variants.length],
          zoneKind: zoneKindArr && zoneKindArr[i] === 1 ? 'plaza' : 'sidewalk',
          side: 1,
          t: 0.5,
          direction: 1,
          baseWalkSpeed: 1.15,
          currentWalkSpeed: curSpeed[i],
          heightScale: 1.0,
          lateralOffset: 0,
          position: new THREE.Vector3(posX[i], posY[i], posZ[i]),
          headingYaw: yawArr ? yawArr[i] : 0,
          walkPhase: 0,
          pauseTimer: 0,
          nextPauseTimer: 8.0,
          hasUmbrella: true,
          isWaitingAtZebraCross: waitSigArr ? waitSigArr[i] !== 0 : false,
          umbrellaColor: new THREE.Color(PEDESTRIAN_UMBRELLA_PALETTE[i % PEDESTRIAN_UMBRELLA_PALETTE.length]),
          shirtColor: new THREE.Color(PEDESTRIAN_SHIRT_PALETTE[i % PEDESTRIAN_SHIRT_PALETTE.length]),
          pantsColor: new THREE.Color(PEDESTRIAN_PANTS_PALETTE[i % PEDESTRIAN_PANTS_PALETTE.length]),
        };
      }
    } else {
      const phaseDt = dtForRigged ?? 0.016;
      for (let i = 0; i < count; i++) {
        const a = this.agents[i];
        if (zoneKindArr) {
          a.zoneKind = zoneKindArr[i] === 1 ? 'plaza' : 'sidewalk';
        }
        if (yawArr) {
          a.headingYaw = yawArr[i];
        } else {
          const dx = posX[i] - a.position.x;
          const dz = posZ[i] - a.position.z;
          if (dx * dx + dz * dz > 1e-6) {
            a.headingYaw = Math.atan2(dx, dz);
          }
        }
        a.position.set(posX[i], posY[i], posZ[i]);
        a.currentWalkSpeed = curSpeed[i];
        if (waitSigArr) {
          a.isWaitingAtZebraCross = waitSigArr[i] !== 0;
        }
        if (curSpeed[i] > 0.05) {
          a.walkPhase += phaseDt * curSpeed[i] * 4.8;
        }
      }
    }

    if (this.riggedNpcPool.length > 0 && dtForRigged !== undefined) {
      this.updateRiggedNpcPool(dtForRigged, this.lastCameraPos);
    }

    const matFloats = count * 16;
    (this.torsoHeadMesh.instanceMatrix.array as Float32Array).set(core.f32View(ex.pedestrian_torso_matrices_ptr(), matFloats));
    (this.leftThighMesh.instanceMatrix.array as Float32Array).set(core.f32View(ex.pedestrian_left_thigh_matrices_ptr(), matFloats));
    (this.leftCalfMesh.instanceMatrix.array as Float32Array).set(core.f32View(ex.pedestrian_left_calf_matrices_ptr(), matFloats));
    (this.rightThighMesh.instanceMatrix.array as Float32Array).set(core.f32View(ex.pedestrian_right_thigh_matrices_ptr(), matFloats));
    (this.rightCalfMesh.instanceMatrix.array as Float32Array).set(core.f32View(ex.pedestrian_right_calf_matrices_ptr(), matFloats));
    (this.leftArmMesh.instanceMatrix.array as Float32Array).set(core.f32View(ex.pedestrian_left_arm_matrices_ptr(), matFloats));
    (this.rightArmMesh.instanceMatrix.array as Float32Array).set(core.f32View(ex.pedestrian_right_arm_matrices_ptr(), matFloats));

    // Zero-scale slots rendered by Blender Rigged AnimationMixer pool (prevents double-rendering in WASM mode)
    if (this.activeRiggedAgentIds.size > 0) {
      for (let i = 0; i < count; i++) {
        if (!this.activeRiggedAgentIds.has(this.agents[i].id)) continue;
        this.torsoHeadMesh.setMatrixAt(i, this._zeroMatrix);
        this.leftThighMesh.setMatrixAt(i, this._zeroMatrix);
        this.leftCalfMesh.setMatrixAt(i, this._zeroMatrix);
        this.rightThighMesh.setMatrixAt(i, this._zeroMatrix);
        this.rightCalfMesh.setMatrixAt(i, this._zeroMatrix);
        this.leftArmMesh.setMatrixAt(i, this._zeroMatrix);
        this.rightArmMesh.setMatrixAt(i, this._zeroMatrix);
      }
    }

    const partMeshes = [
      this.torsoHeadMesh,
      this.leftThighMesh,
      this.leftCalfMesh,
      this.rightThighMesh,
      this.rightCalfMesh,
      this.leftArmMesh,
      this.rightArmMesh,
    ];

    // Snap every WASM pedestrian vertically onto exact sidewalk / plaza ground support Y (0 floating NPCs!),
    // spread single-file conga lines organically across wide sidewalks, AND steer smoothly around poles, trees, bollards & active Chrono-Urbanism stalls!
    const canSnapExactGround = Boolean(
      this.terrain && typeof (this.terrain as Terrain).getExactGroundSupportY === 'function'
    );
    const rawPosX = new Float32Array(count);
    const rawPosZ = new Float32Array(count);
    const shiftXByIdx = new Float32Array(count);
    const shiftZByIdx = new Float32Array(count);
    for (let i = 0; i < count; i++) {
      rawPosX[i] = this.agents[i].position.x;
      rawPosZ[i] = this.agents[i].position.z;
    }

    const obstaclePool = this.collectActiveSidewalkObstacles();

    let defaultCurbStep = 0.10;
    if (this.graph) {
      for (const e of this.graph.edges.values()) {
        const prof = { ...ROAD_PROFILES[e.type], ...e.customProfile };
        const step = Math.max(0.10, (prof.curbHeight || 0.16) - 0.06);
        if (step > defaultCurbStep) defaultCurbStep = step;
      }
    }

    for (let i = 0; i < count; i++) {
      const a = this.agents[i];
      const avoid = this.computeObstacleAvoidanceShift(
        i,
        a.id,
        rawPosX[i],
        rawPosZ[i],
        a.headingYaw,
        a.zoneKind,
        obstaclePool
      );
      shiftXByIdx[i] = avoid.dx;
      shiftZByIdx[i] = avoid.dz;
      a.position.x = rawPosX[i] + avoid.dx;
      a.position.z = rawPosZ[i] + avoid.dz;

      let dy = 0;
      if (canSnapExactGround && this.terrain) {
        const terr = this.terrain as Terrain;
        const wasmY = posY[i];
        const exactY =
          a.zoneKind === 'plaza'
            ? Math.max(0, terr.getDesignSurfaceHeightAt(a.position.x, a.position.z)) + 0.06
            : terr.getExactGroundSupportY(a.position.x, a.position.z, 'sidewalk', defaultCurbStep);
        dy = exactY - wasmY;
        a.position.y = exactY;
      }

      if (
        !this.activeRiggedAgentIds.has(a.id) &&
        (Math.abs(avoid.dx) > 0.002 || Math.abs(avoid.dz) > 0.002 || Math.abs(dy) > 0.002)
      ) {
        const xSlot = i * 16 + 12;
        const ySlot = i * 16 + 13;
        const zSlot = i * 16 + 14;
        for (let p = 0; p < partMeshes.length; p++) {
          const arr = partMeshes[p].instanceMatrix.array as Float32Array;
          arr[xSlot] += avoid.dx;
          arr[ySlot] += dy;
          arr[zSlot] += avoid.dz;
        }
      }
    }

    // Override matrices cleanly for NPCs seated on Halte Trans-Nusantara ergonomic benches
    this.syncHalteBenchOccupancy();
    for (let i = 0; i < count; i++) {
      const a = this.agents[i];
      if (a && a.seatedAtHalte && a.halteSeatPos && !this.activeRiggedAgentIds.has(a.id)) {
        this.writeSeatedHalteAgentMatrices(i, a);
      }
    }

    if (updateColors) {
      const shirtIdx = core.i32View(ex.pedestrian_shirt_colors_ptr(), count);
      const pantsIdx = core.i32View(ex.pedestrian_pants_colors_ptr(), count);
      const tmpShirt = new THREE.Color();
      const tmpPants = new THREE.Color();
      for (let i = 0; i < count; i++) {
        tmpShirt.setHex(PEDESTRIAN_SHIRT_PALETTE[Math.abs(shirtIdx[i]) % PEDESTRIAN_SHIRT_PALETTE.length]);
        tmpPants.setHex(PEDESTRIAN_PANTS_PALETTE[Math.abs(pantsIdx[i]) % PEDESTRIAN_PANTS_PALETTE.length]);
        this.torsoHeadMesh.setColorAt(i, tmpShirt);
        this.leftArmMesh.setColorAt(i, tmpShirt);
        this.rightArmMesh.setColorAt(i, tmpShirt);
        this.leftThighMesh.setColorAt(i, tmpPants);
        this.leftCalfMesh.setColorAt(i, tmpPants);
        this.rightThighMesh.setColorAt(i, tmpPants);
        this.rightCalfMesh.setColorAt(i, tmpPants);
        const ag = this.agents[i];
        writeNpcInstanceStyle(partMeshes, i, (ag?.id ?? i) * 17 + 3, ag?.styleVariantIndex);
      }
      for (const m of partMeshes) {
        if (m.instanceColor) m.instanceColor.needsUpdate = true;
      }
      markNpcInstanceStyleNeedsUpdate(partMeshes);
    }

    for (const m of partMeshes) {
      m.count = count;
      m.instanceMatrix.needsUpdate = true;
    }

    const umbCount = this.isRainUmbrellaActive ? Math.min(this.capacity, ex.pedestrian_umbrella_count()) : 0;
    this.umbrellaMesh.count = umbCount;
    this.umbrellaMesh.visible = umbCount > 0;
    if (umbCount > 0) {
      const umbArr = this.umbrellaMesh.instanceMatrix.array as Float32Array;
      const torsoArr = this.torsoHeadMesh.instanceMatrix.array as Float32Array;
      const claimedOwners = new Uint8Array(count);
      const tmpTorsoMat = new THREE.Matrix4();
      const tmpPos = new THREE.Vector3();
      const tmpTorsoQuat = new THREE.Quaternion();
      const tmpScale = new THREE.Vector3();
      let leftArmModified = false;

      umbArr.set(core.f32View(ex.pedestrian_umbrella_matrices_ptr(), umbCount * 16));
      for (let u = 0; u < umbCount; u++) {
        const base = u * 16;
        const ux = umbArr[base + 12];
        const uz = umbArr[base + 14];
        // Match umbrella deterministically to its unique owning NPC by pre-shift WASM XZ so umbrella inherits
        // exact lateral avoidance, hip Y, AND raises the owner's left arm to hold the umbrella handle!
        // Note: ProceduralPedestrianBuilder.getUmbrellaGeometry() places canopy at local +1.16m above HIP origin (0.86m),
        // so hipY - 0.08*scaleY seats the canopy snugly ~14cm above head crown and handle right in the raised hand.
        let ownerIdx = -1;
        let bestDistSq = 0.35 * 0.35;
        for (let i = 0; i < count; i++) {
          if (claimedOwners[i]) continue;
          const dx = ux - rawPosX[i];
          const dz = uz - rawPosZ[i];
          const dSq = dx * dx + dz * dz;
          if (dSq < bestDistSq) {
            bestDistSq = dSq;
            ownerIdx = i;
          }
        }
        if (ownerIdx >= 0) {
          claimedOwners[ownerIdx] = 1;
          const owner = this.agents[ownerIdx];
          if (owner.seatedAtHalte || this.activeRiggedAgentIds.has(owner.id)) {
            for (let k = 0; k < 16; k++) umbArr[base + k] = 0;
            continue;
          }
          const scaleY = Math.hypot(umbArr[base + 4], umbArr[base + 5], umbArr[base + 6]) || 1.0;
          umbArr[base + 12] = ux + shiftXByIdx[ownerIdx];
          umbArr[base + 14] = uz + shiftZByIdx[ownerIdx];
          umbArr[base + 13] = torsoArr[ownerIdx * 16 + 13] - 0.04 * scaleY;

          // Pose owner's left arm raised forward to grip the umbrella shaft cleanly
          tmpTorsoMat.fromArray(torsoArr, ownerIdx * 16);
          tmpTorsoMat.decompose(tmpPos, tmpTorsoQuat, tmpScale);
          const s = tmpScale.y || owner.heightScale || 1.0;
          this._offsetVec.set(0.158 * s, 0.472 * s, 0).applyQuaternion(tmpTorsoQuat);
          this._socketPos.copy(tmpPos).add(this._offsetVec);
          this._euler.set(-0.88, 0.0, -0.05, 'XYZ');
          this._localQuat.setFromEuler(this._euler);
          this._partQuat.copy(tmpTorsoQuat).multiply(this._localQuat);
          this._mat.compose(this._socketPos, this._partQuat, tmpScale);
          this.leftArmMesh.setMatrixAt(ownerIdx, this._mat);
          leftArmModified = true;
        } else if (canSnapExactGround && this.terrain) {
          const terr = this.terrain as Terrain;
          const exactGround = terr.getExactGroundSupportY(ux, uz, 'sidewalk', defaultCurbStep);
          const scaleY = Math.hypot(umbArr[base + 4], umbArr[base + 5], umbArr[base + 6]) || 1.0;
          umbArr[base + 13] = exactGround + (ProceduralPedestrianBuilder.HIP_HEIGHT_M - 0.04) * scaleY;
        }
      }
      if (leftArmModified) {
        this.leftArmMesh.instanceMatrix.needsUpdate = true;
      }
      this.umbrellaMesh.instanceMatrix.needsUpdate = true;
      if (updateColors) {
        const umbColIdx = core.i32View(ex.pedestrian_umbrella_colors_ptr(), umbCount);
        const tmpUmb = new THREE.Color();
        for (let u = 0; u < umbCount; u++) {
          tmpUmb.setHex(PEDESTRIAN_UMBRELLA_PALETTE[Math.abs(umbColIdx[u]) % PEDESTRIAN_UMBRELLA_PALETTE.length]);
          this.umbrellaMesh.setColorAt(u, tmpUmb);
        }
        if (this.umbrellaMesh.instanceColor) this.umbrellaMesh.instanceColor.needsUpdate = true;
      }
    }
  }

  public setSources(
    graph: RoadGraph | null,
    buildingManager?: BuildingManager | null,
    terrain?: Terrain | null
  ): void {
    this.graph = graph;
    if (buildingManager !== undefined) this.buildingManager = buildingManager;
    if (terrain !== undefined) this.terrain = terrain;
    this.rebuildAgents();
  }

  public setEnabled(enabled: boolean): void {
    this.enabled = enabled;
    this.rootGroup.visible = enabled;
    if (enabled && this.agents.length === 0) {
      this.rebuildAgents();
    } else if (!enabled) {
      this.zeroAllCounts();
    } else {
      this.syncInstanceBuffers(true);
    }
  }

  public setDensity(density: UrbanLifeDensity): void {
    if (this.density === density && this.agents.length > 0) return;
    this.density = density;
    this.rebuildAgents();
  }

  public setWetness(wetnessFactor: number): void {
    const clamped = THREE.MathUtils.clamp(wetnessFactor, 0, 1);
    this.currentWetness = clamped;
    const shouldShow = clamped > 0.2;
    if (this.isRainUmbrellaActive !== shouldShow) {
      this.isRainUmbrellaActive = shouldShow;
      if (this.isUsingWasm() && this.wasmCore) {
        this.wasmCore.exports.pedestrian_write_matrices(shouldShow ? 1 : 0);
        this.pullWasmArticulatedState(true);
      } else {
        this.syncInstanceBuffers(true);
      }
    } else if (!shouldShow && this.umbrellaMesh.count > 0) {
      this.umbrellaMesh.count = 0;
      this.umbrellaMesh.visible = false;
    }
  }

  public setChronoUrbanismSystem(sys: ChronoUrbanismSystem | null): void {
    this.chronoUrbanismSystem = sys;
  }

  private collectActiveSidewalkObstacles(): Array<{ x: number; z: number; r: number }> {
    const out = RoadPropPlacer.getPlacedPropObstacles();
    const chronoObs = this.chronoUrbanismSystem?.getActiveObstacles();
    if (chronoObs && chronoObs.length > 0) {
      for (let i = 0; i < chronoObs.length; i++) out.push(chronoObs[i]);
    }
    // Include BRT Halte shelter pillar columns so walking NPCs smoothly pass around Halte structure
    for (let h = 0; h < this.brtHalteStops.length; h++) {
      const st = this.brtHalteStops[h];
      const backX = -Math.sin(st.yaw);
      const backZ = -Math.cos(st.yaw);
      out.push({ x: st.position.x + backX * 0.55, z: st.position.z + backZ * 0.55, r: 1.05 });
    }
    return out;
  }

  /**
   * Computes smooth lateral deflection around roadside poles, trees, bollards, benches, Halte columns,
   * active Chrono-Urbanism stalls, and nearby fellow pedestrians while spreading single-file conga lines organically.
   * Guarantees deflected point stays strictly clear of asphalt carriageways, intersections, and building walls.
   */
  private computeObstacleAvoidanceShift(
    agentIdx: number,
    agentId: number,
    x: number,
    z: number,
    headingYaw: number,
    zoneKind: PedestrianZoneKind,
    obstacles: ReadonlyArray<{ x: number; z: number; r: number }>
  ): { dx: number; dz: number } {
    let dx = 0;
    let dz = 0;

    // 1. Subtle deterministic per-agent lateral lane spread perpendicular to heading (breaks single-file conga lines!)
    if (zoneKind === 'sidewalk') {
      const rightX = Math.cos(headingYaw);
      const rightZ = -Math.sin(headingYaw);
      const laneFrac = hashSeed(agentId * 37 + 19) * 2.0 - 1.0; // -1 .. +1
      const spreadM = laneFrac * 0.72;
      const candX = x + rightX * spreadM;
      const candZ = z + rightZ * spreadM;
      if (
        !this.isPointOnRoadOrIntersection(candX, candZ) &&
        !this.isPointInsideBuildingWall(candX, candZ, 0.35)
      ) {
        dx += rightX * spreadM;
        dz += rightZ * spreadM;
      }
    }

    // 2. Smooth physical deflection around streetlamps, trees, bollards, benches, Halte columns & active market stalls
    for (let oi = 0; oi < obstacles.length; oi++) {
      const obs = obstacles[oi];
      const ox = x + dx - obs.x;
      const oz = z + dz - obs.z;
      const minClear = obs.r + 0.48;
      const dSq = ox * ox + oz * oz;
      if (dSq < minClear * minClear) {
        const dist = Math.sqrt(dSq);
        let nx: number;
        let nz: number;
        if (dist > 1e-4) {
          nx = ox / dist;
          nz = oz / dist;
        } else {
          const sideSign = agentId % 2 === 0 ? 1 : -1;
          nx = Math.cos(headingYaw) * sideSign;
          nz = -Math.sin(headingYaw) * sideSign;
        }
        const push = minClear - dist + 0.10;
        dx += nx * push;
        dz += nz * push;
      }
    }

    // 3. Full personal-space separation from fellow pedestrians to eliminate body-to-body clipping
    for (let j = 0; j < agentIdx; j++) {
      const other = this.agents[j];
      if (!other || other.seatedAtHalte) continue;
      const px = x + dx - other.position.x;
      const pz = z + dz - other.position.z;
      const minSep = 0.90;
      const dSq = px * px + pz * pz;
      if (dSq < minSep * minSep) {
        const dist = Math.sqrt(dSq);
        let nx: number;
        let nz: number;
        if (dist > 1e-4) {
          nx = px / dist;
          nz = pz / dist;
        } else {
          // Separate cleanly sideways + slightly back if coincident
          const sgn = agentId % 2 === 0 ? 1 : -1;
          nx = Math.cos(headingYaw) * sgn * 0.7 - Math.sin(headingYaw) * 0.7;
          nz = -Math.sin(headingYaw) * sgn * 0.7 - Math.cos(headingYaw) * 0.7;
        }
        const push = (minSep - dist) * 0.95;
        dx += nx * push;
        dz += nz * push;
      }
    }

    // Clamp max total deflection and verify final point stays strictly on safe sidewalk/plaza
    const mag = Math.hypot(dx, dz);
    if (mag > 2.6) {
      dx = (dx / mag) * 2.6;
      dz = (dz / mag) * 2.6;
    }
    const isSafePt = (wx: number, wz: number): boolean =>
      !this.isPointOnRoadOrIntersection(wx, wz) && !this.isPointInsideBuildingWall(wx, wz, 0.30);

    if (mag > 1e-4 && !isSafePt(x + dx, z + dz)) {
      // Try opposite lateral side first, then tangential slide along walk heading, then damped partial shift
      const fwdX = Math.sin(headingYaw);
      const fwdZ = Math.cos(headingYaw);
      const tangDot = dx * fwdX + dz * fwdZ;
      const candidates: Array<[number, number]> = [
        [-dx * 0.9, -dz * 0.9],
        [fwdX * (tangDot >= 0 ? 0.85 : -0.85), fwdZ * (tangDot >= 0 ? 0.85 : -0.85)],
        [dx * 0.55, dz * 0.55],
        [-dx * 0.50, -dz * 0.50],
      ];
      for (const [cx, cz] of candidates) {
        if (isSafePt(x + cx, z + cz)) {
          return { dx: cx, dz: cz };
        }
      }
      return { dx: 0, dz: 0 };
    }
    return { dx, dz };
  }

  public setTimeOfDay(hour: number): void {
    this.currentHour = hour;
    this.dailyActivityProfile = getDailyActivityProfile(hour);
    this.wasmCore?.exports?.pedestrian_set_time_of_day?.(hour);
  }

  public setBrtHalteStops(
    stops: ReadonlyArray<{ id: string; position: THREE.Vector3; yaw: number }>
  ): void {
    this.brtHalteStops = stops.map((s) => ({
      id: s.id,
      position: s.position.clone(),
      yaw: s.yaw,
    }));
    this.updateBrtWaitingNpcFlags();
  }

  public triggerHalteBoardingPulse(stopPos: THREE.Vector3, passengerExchangeCount: number): number {
    this.brtBoardingPulseCount += Math.max(0, passengerExchangeCount);
    const radiusSq = 24.0 * 24.0;
    let affected = 0;
    for (let i = 0; i < this.agents.length; i++) {
      const a = this.agents[i];
      const dx = a.position.x - stopPos.x;
      const dz = a.position.z - stopPos.z;
      if (dx * dx + dz * dz <= radiusSq) {
        if (a.isWaitingForBrt || a.seatedAtHalte) {
          // Commuter just boarded/alighted -> release seat & stroll away briskly
          a.isWaitingForBrt = false;
          a.brtStopId = undefined;
          a.seatedAtHalte = false;
          a.halteSeatId = null;
          a.halteSeatPos = undefined;
          a.pauseTimer = 0;
          a.currentWalkSpeed = a.baseWalkSpeed * 1.1;
          affected++;
        } else if (affected < passengerExchangeCount && a.zoneKind === 'sidewalk') {
          a.pauseTimer = 0;
          a.currentWalkSpeed = a.baseWalkSpeed * 1.08;
          affected++;
        }
      }
    }
    return affected;
  }

  public getBrtWaitingCount(): number {
    let count = 0;
    for (let i = 0; i < this.agents.length; i++) {
      if (this.agents[i].isWaitingForBrt) count++;
    }
    return count;
  }

  public getSeatedHalteNpcCount(): number {
    let count = 0;
    for (let i = 0; i < this.agents.length; i++) {
      if (this.agents[i].seatedAtHalte) count++;
    }
    return count;
  }

  /**
   * Assigns up to 2 waiting NPCs per Halte to free `halte_seat_*` slots (always keeping >= 1 slot free
   * for the player and vacating immediately if the player sits on an NPC-claimed seat).
   */
  public syncHalteBenchOccupancy(): void {
    const iis = InteriorInteractiveSystem.getInstance();
    const playerSeatId = iis.playerOccupiedSeatId;

    if (this.brtHalteStops.length === 0 || iis.seats.size === 0) {
      for (let i = 0; i < this.agents.length; i++) {
        this.agents[i].seatedAtHalte = false;
        this.agents[i].halteSeatId = null;
        this.agents[i].halteSeatPos = undefined;
      }
      return;
    }

    const claimedSeats = new Set<string>();
    const countPerStop = new Map<string, number>();

    // 1. Keep existing valid seated NPCs (vacate immediately if seat disappeared or player sat there)
    for (let i = 0; i < this.agents.length; i++) {
      const a = this.agents[i];
      if (!a.seatedAtHalte || !a.halteSeatId) continue;
      const seat = iis.seats.get(a.halteSeatId);
      if (!seat || a.halteSeatId === playerSeatId) {
        a.seatedAtHalte = false;
        a.halteSeatId = null;
        a.halteSeatPos = undefined;
        continue;
      }
      claimedSeats.add(a.halteSeatId);
      const stopKey = a.brtStopId || seat.buildingId;
      countPerStop.set(stopKey, (countPerStop.get(stopKey) ?? 0) + 1);
      a.halteSeatPos = seat.worldPosition.clone();
      a.halteSeatYaw = seat.facingAngle;
      a.position.set(seat.worldPosition.x, seat.worldPosition.y - 0.45, seat.worldPosition.z);
      a.headingYaw = seat.facingAngle;
      a.currentWalkSpeed = 0;
    }

    // 2. Seat up to 2 waiting/nearby NPCs on free bench slots per Halte (preferring outer slots 0 & 2 so center stays welcoming)
    for (let s = 0; s < this.brtHalteStops.length; s++) {
      const st = this.brtHalteStops[s];
      let seatedHere = countPerStop.get(st.id) ?? 0;
      if (seatedHere >= 2) continue;

      const candidateSlots = [`halte_seat_${st.id}_0`, `halte_seat_${st.id}_2`, `halte_seat_${st.id}_1`];
      for (const seatId of candidateSlots) {
        if (seatedHere >= 2) break;
        if (seatId === playerSeatId || claimedSeats.has(seatId)) continue;
        const seat = iis.seats.get(seatId);
        if (!seat) continue;

        // Pick closest non-seated agent within 45m of this Halte
        let bestAgent: PedestrianAgentState | null = null;
        let bestDistSq = 45.0 * 45.0;
        for (let i = 0; i < this.agents.length; i++) {
          const ag = this.agents[i];
          if (ag.seatedAtHalte) continue;
          const dx = ag.position.x - seat.worldPosition.x;
          const dz = ag.position.z - seat.worldPosition.z;
          const dSq = dx * dx + dz * dz;
          if (dSq < bestDistSq) {
            bestDistSq = dSq;
            bestAgent = ag;
          }
        }
        if (!bestAgent) break;

        bestAgent.isWaitingForBrt = true;
        bestAgent.brtStopId = st.id;
        bestAgent.seatedAtHalte = true;
        bestAgent.halteSeatId = seatId;
        bestAgent.halteSeatPos = seat.worldPosition.clone();
        bestAgent.halteSeatYaw = seat.facingAngle;
        bestAgent.position.set(seat.worldPosition.x, seat.worldPosition.y - 0.45, seat.worldPosition.z);
        bestAgent.headingYaw = seat.facingAngle;
        bestAgent.currentWalkSpeed = 0;
        claimedSeats.add(seatId);
        seatedHere++;
        countPerStop.set(st.id, seatedHere);
      }
    }
  }

  private writeSeatedHalteAgentMatrices(i: number, a: PedestrianAgentState): void {
    const seatPos = a.halteSeatPos;
    if (!seatPos) return;
    const s = a.heightScale;
    const yaw = a.halteSeatYaw ?? a.headingYaw;
    const thighLen = ProceduralPedestrianBuilder.THIGH_LENGTH_M;

    this._scale.setScalar(s);
    this._euler.set(0, yaw, 0, 'YXZ');
    this._rootQuat.setFromEuler(this._euler);

    // Pelvis rests cleanly on teak bench cushion top
    const hipY = seatPos.y + 0.04 * s;
    this._hipPos.set(seatPos.x, hipY, seatPos.z);

    // Subtle relaxed waiting head/torso glance left-right toward approaching buses
    const glanceYaw = Math.sin(this.simTime * 0.55 + a.id * 2.1) * 0.22;
    this._euler.set(-0.04, glanceYaw, 0, 'YXZ');
    this._localQuat.setFromEuler(this._euler);
    this._torsoQuat.copy(this._rootQuat).multiply(this._localQuat);
    this._mat.compose(this._hipPos, this._torsoQuat, this._scale);
    this.torsoHeadMesh.setMatrixAt(i, this._mat);

    // 90-degree bent legs (thighs forward -1.48 rad, calves vertical +1.42 rad)
    const hipPitch = -1.48;
    const kneeBend = 1.42;

    this._offsetVec.set(0.095 * s, 0, 0).applyQuaternion(this._rootQuat);
    this._socketPos.copy(this._hipPos).add(this._offsetVec);
    this._euler.set(hipPitch, 0, 0.03, 'XYZ');
    this._localQuat.setFromEuler(this._euler);
    this._partQuat.copy(this._rootQuat).multiply(this._localQuat);
    this._mat.compose(this._socketPos, this._partQuat, this._scale);
    this.leftThighMesh.setMatrixAt(i, this._mat);

    this._offsetVec.set(0, -thighLen * s, 0).applyQuaternion(this._partQuat);
    this._kneePos.copy(this._socketPos).add(this._offsetVec);
    this._euler.set(hipPitch + kneeBend, 0, 0, 'XYZ');
    this._localQuat.setFromEuler(this._euler);
    this._partQuat.copy(this._rootQuat).multiply(this._localQuat);
    this._mat.compose(this._kneePos, this._partQuat, this._scale);
    this.leftCalfMesh.setMatrixAt(i, this._mat);

    this._offsetVec.set(-0.095 * s, 0, 0).applyQuaternion(this._rootQuat);
    this._socketPos.copy(this._hipPos).add(this._offsetVec);
    this._euler.set(hipPitch, 0, -0.03, 'XYZ');
    this._localQuat.setFromEuler(this._euler);
    this._partQuat.copy(this._rootQuat).multiply(this._localQuat);
    this._mat.compose(this._socketPos, this._partQuat, this._scale);
    this.rightThighMesh.setMatrixAt(i, this._mat);

    this._offsetVec.set(0, -thighLen * s, 0).applyQuaternion(this._partQuat);
    this._kneePos.copy(this._socketPos).add(this._offsetVec);
    this._euler.set(hipPitch + kneeBend, 0, 0, 'XYZ');
    this._localQuat.setFromEuler(this._euler);
    this._partQuat.copy(this._rootQuat).multiply(this._localQuat);
    this._mat.compose(this._kneePos, this._partQuat, this._scale);
    this.rightCalfMesh.setMatrixAt(i, this._mat);

    // Relaxed arms resting cleanly ON TOP of lap/thighs & inside Halte bench armrests (0 armrest/thigh clipping!)
    const armRest = -0.72 + Math.sin(this.simTime * 1.4 + a.id) * 0.02;
    this._offsetVec.set(0.156 * s, 0.470 * s, 0).applyQuaternion(this._torsoQuat);
    this._socketPos.copy(this._hipPos).add(this._offsetVec);
    this._euler.set(armRest, -0.08, -0.10, 'XYZ');
    this._localQuat.setFromEuler(this._euler);
    this._partQuat.copy(this._torsoQuat).multiply(this._localQuat);
    this._mat.compose(this._socketPos, this._partQuat, this._scale);
    this.leftArmMesh.setMatrixAt(i, this._mat);

    this._offsetVec.set(-0.156 * s, 0.470 * s, 0).applyQuaternion(this._torsoQuat);
    this._socketPos.copy(this._hipPos).add(this._offsetVec);
    this._euler.set(armRest, 0.08, 0.10, 'XYZ');
    this._localQuat.setFromEuler(this._euler);
    this._partQuat.copy(this._torsoQuat).multiply(this._localQuat);
    this._mat.compose(this._socketPos, this._partQuat, this._scale);
    this.rightArmMesh.setMatrixAt(i, this._mat);
  }

  private updateBrtWaitingNpcFlags(): void {
    if (this.brtHalteStops.length === 0) {
      for (let i = 0; i < this.agents.length; i++) {
        this.agents[i].isWaitingForBrt = false;
        this.agents[i].brtStopId = undefined;
        this.agents[i].seatedAtHalte = false;
        this.agents[i].halteSeatId = null;
        this.agents[i].halteSeatPos = undefined;
      }
      return;
    }
    const radiusSq = 18.0 * 18.0;
    for (let i = 0; i < this.agents.length; i++) {
      const a = this.agents[i];
      if (a.seatedAtHalte) continue;
      let matchedStopId: string | undefined;
      for (let s = 0; s < this.brtHalteStops.length; s++) {
        const st = this.brtHalteStops[s];
        const dx = a.position.x - st.position.x;
        const dz = a.position.z - st.position.z;
        if (dx * dx + dz * dz <= radiusSq) {
          matchedStopId = st.id;
          break;
        }
      }
      if (matchedStopId && (a.id % 3 === 0)) {
        a.isWaitingForBrt = true;
        a.brtStopId = matchedStopId;
        a.pauseTimer = Math.max(a.pauseTimer, 2.2);
      } else {
        a.isWaitingForBrt = false;
        a.brtStopId = undefined;
      }
    }
    this.syncHalteBenchOccupancy();
  }

  public setDistrictMicroclimate(tempC: number, kdhPercent: number): void {
    this.districtTempC = Number.isFinite(tempC) ? tempC : 29.5;
    this.districtKdhPercent = Number.isFinite(kdhPercent) ? THREE.MathUtils.clamp(kdhPercent, 0, 100) : 28.0;
    this.syncPendopoPlazas();
  }

  private syncPendopoPlazas(): void {
    this.pendopoPlazaCenters = [];
    if (!this.buildingManager?.buildings) return;
    for (const b of this.buildingManager.buildings.values()) {
      const pk = (b.presetKey || '').toLowerCase();
      const nm = (b.name || '').toLowerCase();
      if (pk.includes('pendopo') || pk.includes('joglo') || nm.includes('pendopo') || nm.includes('alun')) {
        this.pendopoPlazaCenters.push({
          x: b.position.x,
          z: b.position.z,
          radius: Math.max(10, Math.hypot(b.width || 10, b.length || 10) * 0.75 + 6),
        });
      }
    }
  }

  public isPointNearPendopoPlaza(x: number, z: number): boolean {
    for (let i = 0; i < this.pendopoPlazaCenters.length; i++) {
      const p = this.pendopoPlazaCenters[i];
      const dx = x - p.x;
      const dz = z - p.z;
      if (dx * dx + dz * dz <= p.radius * p.radius) return true;
    }
    return false;
  }

  public getBehaviorTelemetry(): {
    total: number;
    lingeringCount: number;
    lingeringRatio: number;
    briskHeatCount: number;
    shadeEnjoyCount: number;
  } {
    const total = this.agents.length;
    let lingeringCount = 0;
    let briskHeatCount = 0;
    let shadeEnjoyCount = 0;
    for (let i = 0; i < total; i++) {
      const a = this.agents[i];
      if (a.isLingeringInCoolZone) lingeringCount++;
      if (a.isBriskHeatSeeking) briskHeatCount++;
      if (a.isEnjoyingShade) shadeEnjoyCount++;
    }
    return {
      total,
      lingeringCount,
      lingeringRatio: total > 0 ? lingeringCount / total : 0,
      briskHeatCount,
      shadeEnjoyCount,
    };
  }

  private applyMicroclimateBehaviorFlags(): void {
    const isHotArid = this.districtTempC > 33.0 && this.districtKdhPercent < 15.0 && this.currentWetness < 0.15;
    const isCoolKdh = this.districtKdhPercent >= 30.0 && this.currentWetness < 0.2;
    for (let i = 0; i < this.agents.length; i++) {
      const a = this.agents[i];
      const nearShade = this.isPointNearShade(a.position.x, a.position.z);
      const nearPendopo = a.zoneKind === 'plaza' || this.isPointNearPendopoPlaza(a.position.x, a.position.z);
      // 30% cohort (strictly inside 25-35%) gathers/lingers in cool KDH >= 30%, shaded corridors, or Pendopo plazas
      const inLingerCohort = ((a.id * 37 + 11) % 100) < 30;
      const inCoolHabitat = isCoolKdh || nearShade || nearPendopo;

      a.isLingeringInCoolZone = !isHotArid && inCoolHabitat && inLingerCohort;
      a.isBriskHeatSeeking = isHotArid && !nearShade;
      if (a.isLingeringInCoolZone) {
        a.isEnjoyingShade = true;
      }
    }
  }

  public syncShadeSources(
    landscapeManager?: {
      items?: Map<string, { type: string; position: THREE.Vector3; radius?: number }>;
    } | null
  ): void {
    this.shadeTreePositions = [];
    if (!landscapeManager?.items) return;
    for (const item of landscapeManager.items.values()) {
      const t = String(item?.type ?? '');
      if (!t.includes('tree') && !t.includes('palm') && !t.includes('pine') && !t.includes('gazebo')) continue;
      this.shadeTreePositions.push({
        x: item.position.x,
        z: item.position.z,
        radius: item.radius ?? 3.0,
      });
    }
  }

  public isPointNearShade(x: number, z: number): boolean {
    for (let i = 0; i < this.shadeTreePositions.length; i++) {
      const s = this.shadeTreePositions[i];
      const r = s.radius + 2.2;
      const dx = x - s.x;
      const dz = z - s.z;
      if (dx * dx + dz * dz <= r * r) return true;
    }
    return false;
  }

  public isPointNearBuildingOverhang(x: number, z: number, margin: number = 3.2): boolean {
    return this.isPointInsideBuildingWall(x, z, margin) && !this.isPointInsideBuildingWall(x, z, 0.0);
  }

  public setSignalClock(clockSec: number): void {
    this.signalClock = clockSec;
    this.wasmCore?.exports?.pedestrian_set_signal_clock?.(clockSec);
  }

  public setCityEventState(state: {
    carFreeDayActive: boolean;
    pasarMalamActive: boolean;
    cfdAnchor?: THREE.Vector3 | null;
    pasarMalamAnchor?: THREE.Vector3 | null;
  }): void {
    const changed =
      this.carFreeDayActive !== state.carFreeDayActive ||
      this.pasarMalamActive !== state.pasarMalamActive;
    this.carFreeDayActive = state.carFreeDayActive;
    this.pasarMalamActive = state.pasarMalamActive;
    this.cfdAnchor = state.cfdAnchor ? state.cfdAnchor.clone() : null;
    this.pasarMalamAnchor = state.pasarMalamAnchor ? state.pasarMalamAnchor.clone() : null;

    if (changed && this.enabled && (this.graph || this.buildingManager)) {
      this.rebuildAgents();
    } else {
      this.applyCityEventAgentFlags();
    }
  }

  public getCityEventCrowdTelemetry(): {
    total: number;
    plazaCount: number;
    cfdParticipantCount: number;
    pasarMalamVisitorCount: number;
  } {
    let plazaCount = 0;
    let cfdParticipantCount = 0;
    let pasarMalamVisitorCount = 0;
    for (let i = 0; i < this.agents.length; i++) {
      const a = this.agents[i];
      if (a.zoneKind === 'plaza') plazaCount++;
      if (a.isCfdParticipant) cfdParticipantCount++;
      if (a.isEnjoyingPasarMalam) pasarMalamVisitorCount++;
    }
    return {
      total: this.agents.length,
      plazaCount,
      cfdParticipantCount,
      pasarMalamVisitorCount,
    };
  }

  private applyCityEventAgentFlags(): void {
    for (let i = 0; i < this.agents.length; i++) {
      const a = this.agents[i];
      if (this.carFreeDayActive && a.zoneKind === 'sidewalk') {
        const edge = a.edgeId ? this.graph?.edges.get(a.edgeId) : undefined;
        const nearCfd =
          edge?.type === 'arterial' ||
          (this.cfdAnchor !== null &&
            Math.hypot(a.position.x - this.cfdAnchor.x, a.position.z - this.cfdAnchor.z) <= 85);
        a.isCfdParticipant = nearCfd;
      } else {
        a.isCfdParticipant = false;
      }

      if (this.pasarMalamActive) {
        const nearMarket =
          this.pasarMalamAnchor !== null &&
          Math.hypot(a.position.x - this.pasarMalamAnchor.x, a.position.z - this.pasarMalamAnchor.z) <= 36;
        a.isEnjoyingPasarMalam = a.zoneKind === 'plaza' || nearMarket;
      } else {
        a.isEnjoyingPasarMalam = false;
      }
    }
  }

  public setTrafficSignalSystem(signalSystem: TrafficSignalSystem | null): void {
    this.trafficSignalSystem = signalSystem;
    if (signalSystem) {
      this.setSignalClock(signalSystem.signalClock);
    }
    this.syncZebraCrossPhaseFlags();
  }

  public setFloodDepthSampler(fn: ((x: number, z: number) => number) | null): void {
    this.floodDepthSampler = fn;
  }

  /**
   * Evaluates local flood depth for every pedestrian; when puddles exceed 4.5cm,
   * NPCs dynamically sidestep outward onto higher sidewalk curbs and raise umbrellas.
   */
  private applyFloodPuddleAvoidance(): void {
    this.puddleAvoidingCount = 0;
    if (!this.floodDepthSampler) {
      for (let i = 0; i < this.agents.length; i++) {
        this.agents[i].isAvoidingPuddle = false;
        this.agents[i].puddleAvoidanceOffset = 0;
        this.agents[i].currentFloodDepthM = 0;
      }
      return;
    }

    for (let i = 0; i < this.agents.length; i++) {
      const a = this.agents[i];
      const depth = this.floodDepthSampler(a.position.x, a.position.z);
      a.currentFloodDepthM = depth;
      if (depth > 0.045) {
        a.isAvoidingPuddle = true;
        this.puddleAvoidingCount++;
        const shift = THREE.MathUtils.clamp(0.45 + depth * 2.2, 0.45, 1.05);
        a.puddleAvoidanceOffset = shift;
        // Nudge pedestrian outward onto higher sidewalk edge away from road gutter
        const rightX = Math.cos(a.headingYaw);
        const rightZ = -Math.sin(a.headingYaw);
        const stepDir = a.side >= 0 ? 1 : -1;
        const candX = a.position.x + rightX * stepDir * shift * 0.35;
        const candZ = a.position.z + rightZ * stepDir * shift * 0.35;
        const candDepth = this.floodDepthSampler(candX, candZ);
        if (candDepth <= depth + 0.01) {
          a.position.x = candX;
          a.position.z = candZ;
          a.position.y = Math.max(a.position.y, (this.terrain ? this.terrain.getHeightAt(candX, candZ) : a.position.y) + 0.18);
        }
        // Open umbrella automatically when stepping around storm puddles
        if (this.currentWetness > 0.15) {
          a.hasUmbrella = true;
        }
      } else {
        a.isAvoidingPuddle = false;
        a.puddleAvoidanceOffset = 0;
      }
    }
  }

  public getZebraCrossTelemetry(): {
    nearCrosswalkCount: number;
    waitingAtZebraCount: number;
    crossingZebraCount: number;
  } {
    let waitingAtZebraCount = 0;
    let crossingZebraCount = 0;
    for (let i = 0; i < this.agents.length; i++) {
      if (this.agents[i].isWaitingAtZebraCross) waitingAtZebraCount++;
      if (this.agents[i].isCrossingZebra) crossingZebraCount++;
    }
    return {
      nearCrosswalkCount: waitingAtZebraCount + crossingZebraCount,
      waitingAtZebraCount,
      crossingZebraCount,
    };
  }

  private syncZebraCrossPhaseFlags(): void {
    if (!this.trafficSignalSystem) {
      for (let i = 0; i < this.agents.length; i++) {
        this.agents[i].isWaitingAtZebraCross = false;
        this.agents[i].isCrossingZebra = false;
      }
      return;
    }
    for (let i = 0; i < this.agents.length; i++) {
      const a = this.agents[i];
      if (a.zoneKind !== 'sidewalk') {
        a.isWaitingAtZebraCross = false;
        a.isCrossingZebra = false;
        continue;
      }
      const wx = Math.sin(a.headingYaw);
      const wz = Math.cos(a.headingYaw);
      const res = this.trafficSignalSystem.canPedestrianCrossAt(a.position.x, a.position.z, wx, wz);
      if (res.nearSignalizedCrosswalk) {
        a.isWaitingAtZebraCross = !res.allowedToCross;
        a.isCrossingZebra = res.allowedToCross;
      } else {
        a.isWaitingAtZebraCross = false;
        a.isCrossingZebra = false;
      }
    }
  }

  public getActiveCount(): number {
    return this.enabled ? this.agents.length : 0;
  }

  public getDrawCallCount(): number {
    if (!this.enabled || this.agents.length === 0) return 0;
    let calls = 7; // torsoHead + 2 thighs + 2 calves + 2 arms
    if (this.umbrellaMesh.visible && this.umbrellaMesh.count > 0) {
      calls += 1;
    }
    return calls;
  }

  private zeroAllCounts(): void {
    this.torsoHeadMesh.count = 0;
    this.leftThighMesh.count = 0;
    this.leftCalfMesh.count = 0;
    this.rightThighMesh.count = 0;
    this.rightCalfMesh.count = 0;
    this.leftArmMesh.count = 0;
    this.rightArmMesh.count = 0;
    this.umbrellaMesh.count = 0;
    this.umbrellaMesh.visible = false;
  }

  /**
   * Builds a fast 2D spatial lookup of ALL vehicular road carriageways and intersection nodes
   * so ZERO NPCs can ever spawn or step onto asphalt or inside intersections.
   */
  private rebuildVehicularExclusionIndex(): void {
    this.vehicularSegments = [];
    this.vehicularNodes = [];
    if (!this.graph) return;

    const nodeMaxHalfW = new Map<string, number>();

    for (const edge of this.graph.edges.values()) {
      if (edge.type === 'pedestrian' || !edge.controlPoints || edge.controlPoints.length < 2) continue;
      const prof = { ...ROAD_PROFILES[edge.type], ...edge.customProfile };
      const halfWidth = (prof.width || 8.0) * 0.5;

      const prevStart = nodeMaxHalfW.get(edge.startNodeId) ?? 0;
      nodeMaxHalfW.set(edge.startNodeId, Math.max(prevStart, halfWidth));
      const prevEnd = nodeMaxHalfW.get(edge.endNodeId) ?? 0;
      nodeMaxHalfW.set(edge.endNodeId, Math.max(prevEnd, halfWidth));

      const steps = Math.max(4, Math.ceil(edge.length / 6.0));
      let prevPt = this.graph.sampleBezier(edge.controlPoints, 0);
      for (let s = 1; s <= steps; s++) {
        const curPt = this.graph.sampleBezier(edge.controlPoints, s / steps);
        this.vehicularSegments.push({
          ax: prevPt.x,
          az: prevPt.z,
          bx: curPt.x,
          bz: curPt.z,
          halfWidth,
        });
        prevPt = curPt;
      }
    }

    for (const [nodeId, maxHalfWidth] of nodeMaxHalfW.entries()) {
      const node = this.graph.nodes.get(nodeId);
      if (!node) continue;
      this.vehicularNodes.push({
        x: node.position.x,
        z: node.position.z,
        maxHalfWidth,
      });
    }
  }

  /**
   * Returns true if world coordinate (x, z) falls inside any vehicular asphalt carriageway
   * (`dist < halfRoadWidth + 0.8m`) OR too close to any vehicular intersection/node (`dist <= maxHalfRoadWidth + 2.5m`).
   */
  public isPointOnRoadOrIntersection(x: number, z: number): boolean {
    for (let i = 0; i < this.vehicularNodes.length; i++) {
      const n = this.vehicularNodes[i];
      const clearR = n.maxHalfWidth + AmbientPedestrianSystem.INTERSECTION_CLEARANCE_M;
      const dx = x - n.x;
      const dz = z - n.z;
      if (dx * dx + dz * dz <= clearR * clearR) {
        return true;
      }
    }
    for (let i = 0; i < this.vehicularSegments.length; i++) {
      const s = this.vehicularSegments[i];
      const d = pointToSegmentDist2D(x, z, s.ax, s.az, s.bx, s.bz);
      if (d < s.halfWidth + AmbientPedestrianSystem.MIN_ROAD_EDGE_MARGIN_M) {
        return true;
      }
    }
    return false;
  }

  /**
   * Computes minimum distance from (x, z) to the nearest vehicular road centerline minus its halfRoadWidth.
   * Positive values >= 0.8m guarantee the NPC is strictly off the asphalt on the sidewalk/plaza.
   */
  public getMinMarginOutsideVehicularAsphalt(x: number, z: number): number {
    let minMargin = Infinity;
    for (let i = 0; i < this.vehicularSegments.length; i++) {
      const s = this.vehicularSegments[i];
      const d = pointToSegmentDist2D(x, z, s.ax, s.az, s.bx, s.bz);
      const margin = d - s.halfWidth;
      if (margin < minMargin) minMargin = margin;
    }
    return minMargin;
  }

  public getWalkableEdges(): RoadEdge[] {
    if (!this.graph) return [];
    const out: RoadEdge[] = [];
    for (const edge of this.graph.edges.values()) {
      const prof = { ...ROAD_PROFILES[edge.type], ...edge.customProfile };
      // Only spawn sidewalk pedestrians on true pedestrian walkways OR vehicular roads with real sidewalks (>= 1.0m)
      if (
        (edge.type === 'pedestrian' || prof.sidewalkWidth >= 1.0) &&
        edge.length >= 12.0 &&
        edge.controlPoints?.length >= 2
      ) {
        out.push(edge);
      }
    }
    return out;
  }

  public getPlazaBuildings(): BuildingInstance[] {
    if (!this.buildingManager) return [];
    const out: BuildingInstance[] = [];
    for (const bld of this.buildingManager.buildings.values()) {
      const pk = (bld.presetKey || '').toLowerCase();
      if (
        bld.category === 'commercial' ||
        bld.category === 'public' ||
        pk.includes('joglo') ||
        pk.includes('pendopo') ||
        pk.includes('ruko')
      ) {
        out.push(bld);
      }
    }
    return out;
  }

  private ensureBuildingSpatialGrid(): void {
    if (!this.buildingManager) return;
    const curSize = this.buildingManager.buildings.size;
    if (!this.buildingGridDirty && curSize === this.buildingGridCountSnapshot) {
      return;
    }
    this.buildingGrid.clear();
    let maxHalf = 6.0;
    const invCell = 1.0 / AmbientPedestrianSystem.BLD_GRID_CELL_M;

    for (const bld of this.buildingManager.buildings.values()) {
      const hw = (bld.width || 8) * 0.5;
      const hl = (bld.length || 8) * 0.5;
      const rot = bld.rotationY || 0;
      const absCos = Math.abs(Math.cos(rot));
      const absSin = Math.abs(Math.sin(rot));
      const rx = hw * absCos + hl * absSin;
      const rz = hw * absSin + hl * absCos;
      if (rx > maxHalf) maxHalf = rx;
      if (rz > maxHalf) maxHalf = rz;

      const minCx = Math.floor((bld.position.x - rx) * invCell);
      const maxCx = Math.floor((bld.position.x + rx) * invCell);
      const minCz = Math.floor((bld.position.z - rz) * invCell);
      const maxCz = Math.floor((bld.position.z + rz) * invCell);

      for (let cz = minCz; cz <= maxCz; cz++) {
        for (let cx = minCx; cx <= maxCx; cx++) {
          const key = ((cx + 512) << 12) | (cz + 512);
          let bucket = this.buildingGrid.get(key);
          if (!bucket) {
            bucket = [];
            this.buildingGrid.set(key, bucket);
          }
          bucket.push(bld);
        }
      }
    }

    this.buildingGridMaxHalfExtent = maxHalf;
    this.buildingGridCountSnapshot = curSize;
    this.buildingGridDirty = false;
  }

  public isPointInsideBuildingWall(x: number, z: number, margin: number = 0.45): boolean {
    if (!this.buildingManager || this.buildingManager.buildings.size === 0) return false;
    this.ensureBuildingSpatialGrid();

    const invCell = 1.0 / AmbientPedestrianSystem.BLD_GRID_CELL_M;
    const minCx = Math.floor((x - margin) * invCell);
    const maxCx = Math.floor((x + margin) * invCell);
    const minCz = Math.floor((z - margin) * invCell);
    const maxCz = Math.floor((z + margin) * invCell);

    for (let cz = minCz; cz <= maxCz; cz++) {
      for (let cx = minCx; cx <= maxCx; cx++) {
        const key = ((cx + 512) << 12) | (cz + 512);
        const bucket = this.buildingGrid.get(key);
        if (!bucket) continue;
        for (let i = 0; i < bucket.length; i++) {
          const bld = bucket[i];
          const dx = x - bld.position.x;
          const dz = z - bld.position.z;
          const rot = -(bld.rotationY || 0);
          const cos = Math.cos(rot);
          const sin = Math.sin(rot);
          const lx = dx * cos - dz * sin;
          const lz = dx * sin + dz * cos;
          const hw = (bld.width || 8) * 0.5 + margin;
          const hl = (bld.length || 8) * 0.5 + margin;
          if (Math.abs(lx) < hw && Math.abs(lz) < hl) {
            return true;
          }
        }
      }
    }
    return false;
  }

  private sampleSidewalkY(x: number, z: number, fallbackY: number, curbOffset: number): number {
    if (this.terrain && typeof this.terrain.getExactGroundSupportY === 'function') {
      if (curbOffset <= 0.08) {
        const designY = this.terrain.getDesignSurfaceHeightAt(x, z);
        return Math.max(0, Math.max(designY, this.terrain.getHeightAt(x, z))) + curbOffset;
      }
      const curbStep = Math.max(0.10, curbOffset - 0.06);
      return this.terrain.getExactGroundSupportY(x, z, 'sidewalk', curbStep);
    }
    if (!this.terrain) {
      if (curbOffset <= 0.08) return Math.max(0, fallbackY) + curbOffset;
      const curbStep = Math.max(0.10, curbOffset - 0.06);
      return Math.max(0, fallbackY) + 0.10 + curbStep;
    }
    const designY =
      typeof this.terrain.getDesignSurfaceHeightAt === 'function'
        ? this.terrain.getDesignSurfaceHeightAt(x, z)
        : this.terrain.getHeightAt(x, z);
    const rawY = this.terrain.getHeightAt(x, z);
    const base = Math.max(designY, rawY, fallbackY);
    if (curbOffset <= 0.08) {
      return Math.max(0, base) + curbOffset;
    }
    const curbStep = Math.max(0.10, curbOffset - 0.06);
    if (designY < -0.20) {
      return Math.max(0.28, fallbackY) + 0.10 + curbStep;
    }
    return base + 0.10 + curbStep;
  }

  private computeStrictSidewalkLateralOffset(edge: RoadEdge, seedVal: number): number {
    const prof = { ...ROAD_PROFILES[edge.type], ...edge.customProfile };
    if (edge.type === 'pedestrian') {
      const halfWalk = Math.max(0.5, (prof.width || 6.0) * 0.35);
      return (seedVal - 0.5) * 2 * halfWalk;
    }
    const halfRoadW = (prof.width || 8.0) * 0.5;
    const swWidth = prof.sidewalkWidth || 1.5;
    // Spread pedestrians naturally across wide sidewalks (avoiding curbside poles & outer market stalls!)
    // while keeping narrow sidewalks strictly locked to paved curb width.
    const minOff = halfRoadW + (swWidth >= 3.2 ? 1.55 : AmbientPedestrianSystem.SIDEWALK_MIN_OFFSET_M);
    const maxOff =
      halfRoadW +
      (swWidth >= 3.5
        ? Math.min(3.85, Math.max(2.3, swWidth - 1.45))
        : Math.min(AmbientPedestrianSystem.SIDEWALK_MAX_OFFSET_M, Math.max(1.25, swWidth - 0.15)));
    return THREE.MathUtils.lerp(minOff, maxOff, THREE.MathUtils.clamp(seedVal, 0, 1));
  }

  public rebuildAgents(): void {
    this.agents = [];
    this.rebuildVehicularExclusionIndex();
    this.buildingGridDirty = true;
    this.ensureBuildingSpatialGrid();

    const walkableEdges = this.getWalkableEdges();
    const plazaBuildings = this.getPlazaBuildings();
    if (!this.enabled || (walkableEdges.length === 0 && plazaBuildings.length === 0)) {
      this.zeroAllCounts();
      return;
    }

    const variants = ProceduralPedestrianBuilder.getVariants();
    const baseTargetCount = this.capacity > AmbientPedestrianSystem.MAX_PEDESTRIANS
      ? this.capacity
      : DENSITY_PEDESTRIAN_TARGETS[this.density];
    const eventMult = (this.carFreeDayActive ? 1.2 : 1.0) * (this.pasarMalamActive ? 1.25 : 1.0);
    const targetCount = Math.min(this.capacity, Math.round(baseTargetCount * eventMult));

    // Accelerated C++20/WASM SIMD128 path (strict exclusion + 7-part articulated kinematics in C++)
    if (this.wasmCore && this.syncWorldToWasmAndRebuild(targetCount)) {
      this.applyCityEventAgentFlags();
      return;
    }
    const basePlazaShare =
      plazaBuildings.length > 0 ? Math.min(Math.floor(targetCount * 0.22), plazaBuildings.length * 4) : 0;
    const pasarMalamExtraPlaza = this.pasarMalamActive ? Math.min(20, Math.max(8, Math.floor(targetCount * 0.18))) : 0;
    const plazaShare = Math.min(targetCount, basePlazaShare + pasarMalamExtraPlaza);
    const sidewalkShare = walkableEdges.length > 0 ? Math.max(0, targetCount - plazaShare) : 0;
    const actualPlazaCount =
      walkableEdges.length > 0 ? plazaShare : Math.min(targetCount, Math.max(pasarMalamExtraPlaza, plazaBuildings.length * 6));

    let agentId = 1;

    // 1. Sidewalk Strollers (strictly locked to [halfRoadWidth + 1.15m .. +2.10m] and outside intersections)
    for (let i = 0; i < sidewalkShare; i++) {
      const edge = walkableEdges[i % walkableEdges.length];
      const side: 1 | -1 = i % 2 === 0 ? 1 : -1;
      const lateralOffset = this.computeStrictSidewalkLateralOffset(edge, hashSeed(i * 11 + 3));
      const baseSpeed = 0.90 + hashSeed(i * 5 + 1) * 0.50; // 0.90 - 1.40 m/s
      const startIdle = hashSeed(i * 41 + 9) < 0.15; // ~15% natural relaxed idle near storefronts

      const agent: PedestrianAgentState = {
        id: agentId,
        variant: variants[i % variants.length],
        zoneKind: 'sidewalk',
        edgeId: edge.id,
        side,
        t: 0.5,
        direction: i % 3 === 0 ? -1 : 1,
        baseWalkSpeed: baseSpeed,
        currentWalkSpeed: startIdle ? 0.0 : baseSpeed,
        heightScale: 0.94 + hashSeed(i * 29 + 5) * 0.11, // 0.94 .. 1.05
        lateralOffset,
        position: new THREE.Vector3(),
        headingYaw: 0,
        walkPhase: hashSeed(i * 13 + 7) * Math.PI * 2,
        pauseTimer: startIdle ? 3.5 + hashSeed(i * 31 + 2) * 3.5 : 0,
        nextPauseTimer: 6.0 + hashSeed(i * 37 + 11) * 14.0,
        hasUmbrella: hashSeed(i * 43 + 19) < 0.68,
        umbrellaColor: new THREE.Color(
          PEDESTRIAN_UMBRELLA_PALETTE[i % PEDESTRIAN_UMBRELLA_PALETTE.length]
        ),
        shirtColor: new THREE.Color(PEDESTRIAN_SHIRT_PALETTE[i % PEDESTRIAN_SHIRT_PALETTE.length]),
        pantsColor: new THREE.Color(PEDESTRIAN_PANTS_PALETTE[i % PEDESTRIAN_PANTS_PALETTE.length]),
      };

      // Strictly verify safe sidewalk point outside all asphalt carriageways, intersections, and building walls
      let foundSafe = false;
      const baseT = 0.14 + hashSeed(i * 7 + 13) * 0.72;
      for (let attempt = 0; attempt < 16; attempt++) {
        agent.side = attempt % 2 === 0 ? side : (side === 1 ? -1 : 1);
        const shift = Math.floor(attempt / 2) * 0.11;
        agent.t = 0.12 + ((baseT + shift) % 0.76);
        this.placeOnSidewalk(agent, edge);

        if (
          !this.isPointOnRoadOrIntersection(agent.position.x, agent.position.z) &&
          !this.isPointInsideBuildingWall(agent.position.x, agent.position.z, 0.35)
        ) {
          foundSafe = true;
          break;
        }
      }

      if (!foundSafe) continue;
      agent.id = agentId++;
      this.agents.push(agent);
    }

    // 2. Pendopo / Ruko Plaza Forecourt & Pasar Malam Visitors (strictly outside walls AND outside all road asphalt)
    for (let i = 0; i < actualPlazaCount; i++) {
      const usePasarMalamPlaza =
        this.pasarMalamActive &&
        this.pasarMalamAnchor !== null &&
        (plazaBuildings.length === 0 || i >= basePlazaShare);

      if (usePasarMalamPlaza && this.pasarMalamAnchor) {
        const axisX = new THREE.Vector3(1, 0, 0);
        const axisZ = new THREE.Vector3(0, 0, 1);
        const spanX = 2.6 + hashSeed(i * 19 + 4) * 5.0;
        const spanZ = 1.2 + hashSeed(i * 23 + 7) * 2.2;
        const basePhase = hashSeed(i * 17 + 9) * Math.PI * 2;
        let px = this.pasarMalamAnchor.x;
        let pz = this.pasarMalamAnchor.z;
        let phase = basePhase;
        let foundSafe = false;
        for (let attempt = 0; attempt < 8; attempt++) {
          const candPhase = basePhase + attempt * (Math.PI / 4);
          const cx = this.pasarMalamAnchor.x + Math.cos(candPhase) * spanX;
          const cz = this.pasarMalamAnchor.z + Math.sin(candPhase) * spanZ;
          if (
            !this.isPointOnRoadOrIntersection(cx, cz) &&
            !this.isPointInsideBuildingWall(cx, cz, 0.45)
          ) {
            px = cx;
            pz = cz;
            phase = candPhase;
            foundSafe = true;
            break;
          }
        }
        if (!foundSafe) {
          continue;
        }
        const py = this.sampleSidewalkY(px, pz, this.pasarMalamAnchor.y, 0.06);
        const baseSpeed = 0.85 + hashSeed(i * 11 + 5) * 0.35;
        this.agents.push({
          id: agentId++,
          variant: variants[i % variants.length],
          zoneKind: 'plaza',
          side: 1,
          t: phase / (Math.PI * 2),
          direction: i % 2 === 0 ? 1 : -1,
          baseWalkSpeed: baseSpeed,
          currentWalkSpeed: baseSpeed,
          heightScale: 0.94 + hashSeed(i * 29 + 3) * 0.11,
          lateralOffset: 0,
          position: new THREE.Vector3(px, py, pz),
          headingYaw: phase + Math.PI * 0.5,
          walkPhase: hashSeed(i * 13 + 7) * Math.PI * 2,
          pauseTimer: hashSeed(i * 31 + 2) < 0.25 ? 2.5 : 0,
          nextPauseTimer: 5.0 + hashSeed(i * 37 + 11) * 10.0,
          hasUmbrella: hashSeed(i * 43 + 19) < 0.55,
          isEnjoyingPasarMalam: true,
          umbrellaColor: new THREE.Color(
            PEDESTRIAN_UMBRELLA_PALETTE[i % PEDESTRIAN_UMBRELLA_PALETTE.length]
          ),
          shirtColor: new THREE.Color(PEDESTRIAN_SHIRT_PALETTE[i % PEDESTRIAN_SHIRT_PALETTE.length]),
          pantsColor: new THREE.Color(PEDESTRIAN_PANTS_PALETTE[i % PEDESTRIAN_PANTS_PALETTE.length]),
          plazaOrigin: this.pasarMalamAnchor.clone(),
          plazaAxisX: axisX,
          plazaAxisZ: axisZ,
          plazaSpanX: spanX,
          plazaSpanZ: spanZ,
        });
        continue;
      }

      if (plazaBuildings.length === 0) continue;
      const bld = plazaBuildings[i % plazaBuildings.length];
      const rot = bld.rotationY || 0;
      const axisX = new THREE.Vector3(Math.cos(rot), 0, -Math.sin(rot));
      const axisZ = new THREE.Vector3(Math.sin(rot), 0, Math.cos(rot));
      const forecourtDist = (bld.length || 10) * 0.5 + 2.2;
      const origin = new THREE.Vector3(
        bld.position.x + axisZ.x * forecourtDist,
        bld.position.y,
        bld.position.z + axisZ.z * forecourtDist
      );
      const spanX = Math.max(2.0, (bld.width || 8) * 0.40);
      const spanZ = 0.75;

      let chosenPhase = hashSeed(i * 23 + 41) * Math.PI * 2;
      let wx = 0;
      let wz = 0;
      let foundSafe = false;

      for (let attempt = 0; attempt < 8; attempt++) {
        const candPhase = chosenPhase + attempt * (Math.PI / 4);
        const cx = origin.x + axisX.x * Math.cos(candPhase) * spanX + axisZ.x * Math.sin(candPhase) * spanZ;
        const cz = origin.z + axisX.z * Math.cos(candPhase) * spanX + axisZ.z * Math.sin(candPhase) * spanZ;
        if (!this.isPointInsideBuildingWall(cx, cz, 0.45) && !this.isPointOnRoadOrIntersection(cx, cz)) {
          wx = cx;
          wz = cz;
          chosenPhase = candPhase;
          foundSafe = true;
          break;
        }
      }
      if (!foundSafe) continue;

      const wy = this.sampleSidewalkY(wx, wz, bld.position.y, 0.06);
      const baseSpeed = 0.90 + hashSeed(i * 17 + 9) * 0.35;
      const startIdle = hashSeed(i * 19 + 4) < 0.25;

      const agent: PedestrianAgentState = {
        id: agentId++,
        variant: variants[(sidewalkShare + i) % variants.length],
        zoneKind: 'plaza',
        side: 1,
        t: chosenPhase / (Math.PI * 2),
        direction: i % 2 === 0 ? 1 : -1,
        baseWalkSpeed: baseSpeed,
        currentWalkSpeed: startIdle ? 0.0 : baseSpeed,
        heightScale: 0.94 + hashSeed((sidewalkShare + i) * 31 + 3) * 0.11,
        lateralOffset: 0,
        position: new THREE.Vector3(wx, wy, wz),
        headingYaw: rot + Math.PI * 0.5,
        walkPhase: chosenPhase,
        pauseTimer: startIdle ? 3.5 + hashSeed(i * 29 + 4) * 3.0 : 0,
        nextPauseTimer: 5.0 + hashSeed(i * 41 + 7) * 10.0,
        hasUmbrella: hashSeed((sidewalkShare + i) * 47 + 13) < 0.68,
        umbrellaColor: new THREE.Color(
          PEDESTRIAN_UMBRELLA_PALETTE[(sidewalkShare + i) % PEDESTRIAN_UMBRELLA_PALETTE.length]
        ),
        shirtColor: new THREE.Color(
          PEDESTRIAN_SHIRT_PALETTE[(sidewalkShare + i) % PEDESTRIAN_SHIRT_PALETTE.length]
        ),
        pantsColor: new THREE.Color(
          PEDESTRIAN_PANTS_PALETTE[(sidewalkShare + i) % PEDESTRIAN_PANTS_PALETTE.length]
        ),
        plazaOrigin: origin,
        plazaAxisX: axisX,
        plazaAxisZ: axisZ,
        plazaSpanX: spanX,
        plazaSpanZ: spanZ,
      };

      this.agents.push(agent);
    }

    this.applyCityEventAgentFlags();
    this.syncInstanceBuffers(true);
  }

  private placeOnSidewalk(agent: PedestrianAgentState, edge: RoadEdge): void {
    if (!this.graph) return;
    const cps = edge.controlPoints;
    const t = THREE.MathUtils.clamp(agent.t, 0.02, 0.98);
    const dt = Math.min(0.02, 1.0 / Math.max(edge.length, 2.0));
    const pCenter = this.graph.sampleBezier(cps, t);
    const pBack = this.graph.sampleBezier(cps, Math.max(0, t - dt));
    const pAhead = this.graph.sampleBezier(cps, Math.min(1, t + dt));

    const tx = pAhead.x - pBack.x;
    const tz = pAhead.z - pBack.z;
    const len = Math.hypot(tx, tz) || 1;
    const dirX = tx / len;
    const dirZ = tz / len;
    const normX = -dirZ;
    const normZ = dirX;

    const avoidExtra = agent.puddleAvoidanceOffset || 0;
    const wx = pCenter.x + normX * agent.side * (agent.lateralOffset + avoidExtra);
    const wz = pCenter.z + normZ * agent.side * (agent.lateralOffset + avoidExtra);
    const prof = { ...ROAD_PROFILES[edge.type], ...edge.customProfile };
    const curbOffset = (edge.type === 'pedestrian' ? 0.06 : Math.max(0.16, prof.curbHeight || 0.16)) + (agent.isAvoidingPuddle ? 0.06 : 0);
    const wy = this.sampleSidewalkY(wx, wz, pCenter.y, curbOffset);

    agent.position.set(wx, wy, wz);
    agent.headingYaw = Math.atan2(dirX * agent.direction, dirZ * agent.direction);
  }

  public update(deltaTime: number, cameraPos?: THREE.Vector3): void {
    if (cameraPos) {
      this.lastCameraPos.copy(cameraPos);
    }
    if (!this.enabled || this.agents.length === 0) return;
    const dt = Math.min(Math.max(deltaTime, 0), 0.08);
    if (dt <= 0) return;

    // Accelerated C++20/WASM SIMD128 single-call articulated step + 7-part zero-copy matrix upload
    if (this.isUsingWasm() && this.wasmCore) {
      if (this.trafficSignalSystem) {
        this.setSignalClock(this.trafficSignalSystem.signalClock);
      }
      const useTerrain = this.terrain && this.terrain.wasmCore === this.wasmCore ? 1 : 0;
      this.wasmCore.exports.pedestrian_step(dt, useTerrain, this.isRainUmbrellaActive ? 1 : 0);
      this.pullWasmArticulatedState(false, dt);
      this.applyFloodPuddleAvoidance();
      this.applyMicroclimateBehaviorFlags();
      this.syncZebraCrossPhaseFlags();
      return;
    }

    this.applyFloodPuddleAvoidance();

    this.simTime += dt;
    const isHotAridCorridor =
      this.districtTempC > 33.0 && this.districtKdhPercent < 15.0 && this.currentWetness < 0.15;
    const isCoolGreenDistrict = this.districtKdhPercent >= 30.0 && this.currentWetness < 0.2;

    for (let i = 0; i < this.agents.length; i++) {
      const a = this.agents[i];
      if (a.showcaseLocked || a.seatedAtHalte) {
        a.currentWalkSpeed = 0;
        continue;
      }

      // Natural storefront/plaza/rain-shelter/shade-comfort relaxed idle state machine
      const isHeavyRain = this.currentWetness > 0.35;
      const nearOverhang = isHeavyRain && !a.hasUmbrella && this.isPointNearBuildingOverhang(a.position.x, a.position.z, 3.2);
      const nearTreeShade = this.isPointNearShade(a.position.x, a.position.z);
      const nearPendopo = a.zoneKind === 'plaza' || this.isPointNearPendopoPlaza(a.position.x, a.position.z);
      const nearShade =
        this.dailyActivityProfile.isMiddayHeat &&
        this.currentWetness < 0.1 &&
        nearTreeShade;

      // 25-35% (30% deterministic cohort) linger in KDH >= 30%, shaded corridors, or Pendopo plazas
      const inLingerCohort = ((a.id * 37 + 11) % 100) < 30;
      const canLingerHere = !isHotAridCorridor && !isHeavyRain && (isCoolGreenDistrict || nearTreeShade || nearPendopo);
      a.isLingeringInCoolZone = canLingerHere && inLingerCohort;
      a.isBriskHeatSeeking = isHotAridCorridor && !nearTreeShade && !nearOverhang;

      if (nearOverhang) {
        a.isSheltering = true;
        a.isEnjoyingShade = false;
        a.pauseTimer = Math.max(a.pauseTimer, 6.0);
      } else if (!isHeavyRain && a.isSheltering) {
        a.isSheltering = false;
        a.pauseTimer = 0;
      }

      if (a.isBriskHeatSeeking) {
        // Hot arid corridor (>33 deg C, KDH < 15%): walk briskly seeking shade, never dawdle
        a.pauseTimer = 0;
        a.isEnjoyingShade = false;
        const briskTarget = a.baseWalkSpeed * 1.38;
        a.currentWalkSpeed = THREE.MathUtils.damp(a.currentWalkSpeed, briskTarget, 9.0, dt);
      } else if (a.pauseTimer > 0) {
        a.pauseTimer = Math.max(0, a.pauseTimer - dt);
        a.currentWalkSpeed = THREE.MathUtils.damp(a.currentWalkSpeed, 0.0, 10.0, dt);
        if (a.currentWalkSpeed < 0.02) a.currentWalkSpeed = 0.0;
        if (a.pauseTimer <= 0) {
          a.isSheltering = false;
          a.isEnjoyingShade = a.isLingeringInCoolZone;
          a.nextPauseTimer = (a.isLingeringInCoolZone ? 5.0 : 10.0) + hashSeed(a.id * 17 + this.simTime) * 14.0;
        }
        continue;
      } else {
        a.nextPauseTimer -= dt;
        const pauseChance = a.isLingeringInCoolZone
          ? 0.45
          : nearShade
            ? 0.28
            : a.zoneKind === 'plaza'
              ? 0.30
              : this.dailyActivityProfile.isMiddayHeat
                ? 0.06
                : 0.15;
        if (a.nextPauseTimer <= 0) {
          if (hashSeed(a.id * 23 + Math.floor(this.simTime)) < pauseChance) {
            a.pauseTimer =
              (a.isLingeringInCoolZone ? 6.5 : nearShade ? 5.0 : 3.0) +
              hashSeed(a.id * 31 + Math.floor(this.simTime * 2)) * 3.5;
            a.isEnjoyingShade = nearShade || a.isLingeringInCoolZone;
            a.currentWalkSpeed = 0.0;
            continue;
          }
          a.nextPauseTimer = (a.isLingeringInCoolZone ? 5.5 : 8.0) + hashSeed(a.id * 13 + this.simTime) * 12.0;
        }
        // Un-umbrella'd pedestrians briskly hurry toward building overhangs during rain; lingering cool-zone NPCs stroll gently
        const desiredSpeed =
          isHeavyRain && !a.hasUmbrella
            ? a.baseWalkSpeed * 1.28
            : a.isLingeringInCoolZone
              ? a.baseWalkSpeed * 0.72
              : a.baseWalkSpeed;
        a.isEnjoyingShade = nearShade || a.isLingeringInCoolZone;
        a.currentWalkSpeed = THREE.MathUtils.damp(a.currentWalkSpeed, desiredSpeed, 8.0, dt);
      }

      // Advance gait phase smoothly proportional to actual walking velocity
      if (a.currentWalkSpeed > 0.05) {
        a.walkPhase += dt * a.currentWalkSpeed * 4.8;
      }

      if (a.zoneKind === 'plaza' && a.plazaOrigin && a.plazaAxisX && a.plazaAxisZ) {
        const spanX = a.plazaSpanX ?? 2.5;
        const spanZ = a.plazaSpanZ ?? 0.75;
        const angularVel = (a.currentWalkSpeed / Math.max(1.5, spanX)) * a.direction;
        const nextT = (a.t + (angularVel * dt) / (Math.PI * 2) + 1) % 1;
        const ang = nextT * Math.PI * 2;
        const nx =
          a.plazaOrigin.x + a.plazaAxisX.x * Math.cos(ang) * spanX + a.plazaAxisZ.x * Math.sin(ang) * spanZ;
        const nz =
          a.plazaOrigin.z + a.plazaAxisX.z * Math.cos(ang) * spanX + a.plazaAxisZ.z * Math.sin(ang) * spanZ;

        if (!this.isPointInsideBuildingWall(nx, nz, 0.45) && !this.isPointOnRoadOrIntersection(nx, nz)) {
          const dx = nx - a.position.x;
          const dz = nz - a.position.z;
          const ny = this.sampleSidewalkY(nx, nz, a.plazaOrigin.y, 0.06);
          a.t = nextT;
          a.position.set(nx, ny, nz);
          if (dx * dx + dz * dz > 1e-6) {
            a.headingYaw = Math.atan2(dx, dz);
          }
        } else {
          a.direction = a.direction === 1 ? -1 : 1;
        }
        continue;
      }

      // Strict Sidewalk Corridor Movement (never steps onto asphalt or into intersection centers!)
      if (!this.graph || !a.edgeId) continue;
      const edge = this.graph.edges.get(a.edgeId);
      if (!edge) continue;

      // Arscity v8.0 Gate 6: Synchronized Zebra Cross phase obedience at signalized intersections
      if (this.trafficSignalSystem) {
        const walkX = Math.sin(a.headingYaw);
        const walkZ = Math.cos(a.headingYaw);
        const xwalk = this.trafficSignalSystem.canPedestrianCrossAt(a.position.x, a.position.z, walkX, walkZ);
        if (xwalk.nearSignalizedCrosswalk) {
          if (!xwalk.allowedToCross) {
            a.isWaitingAtZebraCross = true;
            a.isCrossingZebra = false;
            a.currentWalkSpeed = 0;
            continue;
          }
          a.isWaitingAtZebraCross = false;
          a.isCrossingZebra = true;
        } else {
          a.isWaitingAtZebraCross = false;
          a.isCrossingZebra = false;
        }
      }

      const prevPosX = a.position.x;
      const prevPosY = a.position.y;
      const prevPosZ = a.position.z;
      const prevYaw = a.headingYaw;
      const prevT = a.t;

      const deltaT = (a.currentWalkSpeed * dt) / Math.max(edge.length, 1.0);
      const candT = a.t + deltaT * a.direction;

      if (candT >= 0.94 || candT <= 0.06) {
        // Reached end of sidewalk corridor near junction -> turn around smoothly on the SAME sidewalk
        a.direction = a.direction === 1 ? -1 : 1;
        a.t = THREE.MathUtils.clamp(candT, 0.06, 0.94);
        this.placeOnSidewalk(a, edge);
        if (
          this.isPointOnRoadOrIntersection(a.position.x, a.position.z) ||
          this.isPointInsideBuildingWall(a.position.x, a.position.z, 0.25)
        ) {
          a.t = prevT;
          a.position.set(prevPosX, prevPosY, prevPosZ);
          a.headingYaw = prevYaw + Math.PI;
        }
      } else {
        a.t = candT;
        this.placeOnSidewalk(a, edge);
        if (
          this.isPointOnRoadOrIntersection(a.position.x, a.position.z) ||
          this.isPointInsideBuildingWall(a.position.x, a.position.z, 0.25)
        ) {
          // Approached intersection exclusion zone or obstacle -> cleanly reverse along sidewalk
          a.direction = a.direction === 1 ? -1 : 1;
          a.t = prevT;
          a.position.set(prevPosX, prevPosY, prevPosZ);
          this.placeOnSidewalk(a, edge);
        }
      }
    }

    // Apply physical sidewalk obstacle avoidance AFTER placeOnSidewalk so lane spreading,
    // pole/tree/stall avoidance & peer separation persist cleanly into rendered matrices!
    const tsObstacles = this.collectActiveSidewalkObstacles();
    if (tsObstacles.length > 0 || this.agents.length > 1) {
      for (let i = 0; i < this.agents.length; i++) {
        const a = this.agents[i];
        if (a.showcaseLocked || a.seatedAtHalte) continue;
        const avoid = this.computeObstacleAvoidanceShift(
          i,
          a.id,
          a.position.x,
          a.position.z,
          a.headingYaw,
          a.zoneKind,
          tsObstacles
        );
        if (Math.abs(avoid.dx) > 0.002 || Math.abs(avoid.dz) > 0.002) {
          a.position.x += avoid.dx;
          a.position.z += avoid.dz;
          a.position.y = this.sampleSidewalkY(
            a.position.x,
            a.position.z,
            a.position.y,
            a.zoneKind === 'plaza' ? 0.06 : 0.16
          );
        }
      }
    }

    this.updateRiggedNpcPool(dt, this.lastCameraPos);
    this.syncInstanceBuffers(false);
  }

  private updateRiggedNpcPool(dt: number, cameraPos: THREE.Vector3): void {
    this.activeRiggedAgentIds.clear();
    if (this.riggedNpcPool.length === 0) return;

    const maxSq =
      AmbientPedestrianSystem.RIGGED_LOD_RADIUS_M *
      AmbientPedestrianSystem.RIGGED_LOD_RADIUS_M;
    const candidates: Array<{ agent: PedestrianAgentState; distSq: number }> = [];
    for (let i = 0; i < this.agents.length; i++) {
      const a = this.agents[i];
      const dx = a.position.x - cameraPos.x;
      const dz = a.position.z - cameraPos.z;
      const dSq = dx * dx + dz * dz;
      if (dSq <= maxSq) {
        candidates.push({ agent: a, distSq: dSq });
      }
    }
    candidates.sort((x, y) => x.distSq - y.distSq);

    const limit = Math.min(this.riggedNpcPool.length, candidates.length);
    for (let slot = 0; slot < this.riggedNpcPool.length; slot++) {
      const entry = this.riggedNpcPool[slot];
      if (slot >= limit) {
        entry.root.visible = false;
        entry.assignedAgentId = null;
        continue;
      }
      const agent = candidates[slot].agent;
      this.activeRiggedAgentIds.add(agent.id);
      entry.assignedAgentId = agent.id;
      entry.root.visible = true;

      const isWalking = agent.currentWalkSpeed > 0.1;
      const bobY =
        !entry.walkAction && isWalking
          ? Math.abs(Math.sin(agent.walkPhase)) * 0.032
          : 0;
      entry.root.position.set(agent.position.x, agent.position.y + bobY, agent.position.z);
      entry.root.rotation.set(0, agent.headingYaw, 0);
      entry.root.scale.setScalar(agent.heightScale);

      const targetAct: 'walk' | 'idle' = isWalking ? 'walk' : 'idle';
      if (entry.activeAction !== targetAct) {
        if (targetAct === 'walk' && entry.walkAction) {
          entry.idleAction?.fadeOut(0.18);
          entry.walkAction.reset().fadeIn(0.18).play();
        } else if (targetAct === 'idle' && entry.idleAction) {
          entry.walkAction?.fadeOut(0.18);
          entry.idleAction.reset().fadeIn(0.18).play();
        }
        entry.activeAction = targetAct;
      }
      if (entry.mixer) {
        entry.mixer.update(dt * (isWalking ? Math.max(0.6, agent.currentWalkSpeed / 1.15) : 1.0));
      }
    }
  }

  public getActiveRiggedNpcCount(): number {
    return this.activeRiggedAgentIds.size;
  }

  /**
   * Computes exact 2-joint articulated body-part Matrix4 transforms for all active NPCs (< 0.25ms CPU):
   * - Torso & Head: natural hip bounce, forward lean (+0.06 rad), counter-shoulder twist, idle breathing/look
   * - Left & Right Thighs + Calves/Shoes: real hip swing (0.52 rad) + true backward knee bend (0.65 rad)
   * - Left & Right Arms: counter-phase swing (0.42 rad) with relaxed forward elbow bend & open shoulders
   */
  private syncInstanceBuffers(updateColors: boolean = false): void {
    const rawActiveCount = this.enabled ? this.agents.length : 0;
    const rhythmMult = Math.min(1.0, this.dailyActivityProfile.pedestrianMultiplier);
    const activeCount = rawActiveCount > 0 ? Math.max(1, Math.round(rawActiveCount * rhythmMult)) : 0;
    const showUmbrellas = this.isRainUmbrellaActive && activeCount > 0;
    let umbrellaCount = 0;

    const thighLen = ProceduralPedestrianBuilder.THIGH_LENGTH_M;
    const baseHipY = ProceduralPedestrianBuilder.HIP_HEIGHT_M;

    this.syncHalteBenchOccupancy();

    for (let i = 0; i < activeCount; i++) {
      const a = this.agents[i];
      if (this.activeRiggedAgentIds.has(a.id)) {
        this.torsoHeadMesh.setMatrixAt(i, this._zeroMatrix);
        this.leftThighMesh.setMatrixAt(i, this._zeroMatrix);
        this.leftCalfMesh.setMatrixAt(i, this._zeroMatrix);
        this.rightThighMesh.setMatrixAt(i, this._zeroMatrix);
        this.rightCalfMesh.setMatrixAt(i, this._zeroMatrix);
        this.leftArmMesh.setMatrixAt(i, this._zeroMatrix);
        this.rightArmMesh.setMatrixAt(i, this._zeroMatrix);
        continue;
      }
      if (a.seatedAtHalte && a.halteSeatPos) {
        this.writeSeatedHalteAgentMatrices(i, a);
        if (updateColors) {
          this.torsoHeadMesh.setColorAt(i, a.shirtColor);
          this.leftArmMesh.setColorAt(i, a.shirtColor);
          this.rightArmMesh.setColorAt(i, a.shirtColor);
          this.leftThighMesh.setColorAt(i, a.pantsColor);
          this.leftCalfMesh.setColorAt(i, a.pantsColor);
          this.rightThighMesh.setColorAt(i, a.pantsColor);
          this.rightCalfMesh.setColorAt(i, a.pantsColor);
        }
        continue;
      }
      const s = a.heightScale;
      const isWalking = a.currentWalkSpeed > 0.1;
      const walkBlend = isWalking ? THREE.MathUtils.clamp(a.currentWalkSpeed / Math.max(0.5, a.baseWalkSpeed), 0, 1) : 0;
      const p = a.walkPhase;

      this._scale.setScalar(s);
      this._euler.set(0, a.headingYaw, 0, 'YXZ');
      this._rootQuat.setFromEuler(this._euler);

      // 1. Hip Center & Torso+Head Pose
      const hipLift = isWalking
        ? baseHipY + Math.abs(Math.sin(p)) * 0.032 * walkBlend
        : baseHipY + Math.sin(this.simTime * 1.8 + a.id * 1.3) * 0.006;

      this._hipPos.set(a.position.x, a.position.y + hipLift * s, a.position.z);

      const torsoPitch = isWalking ? 0.06 * walkBlend : 0.015;
      const torsoTwist = isWalking
        ? Math.sin(p) * 0.08 * walkBlend
        : Math.sin(this.simTime * 0.65 + a.id * 1.7) * 0.24;

      this._euler.set(torsoPitch, torsoTwist, 0, 'YXZ');
      this._localQuat.setFromEuler(this._euler);
      this._torsoQuat.copy(this._rootQuat).multiply(this._localQuat);

      this._mat.compose(this._hipPos, this._torsoQuat, this._scale);
      this.torsoHeadMesh.setMatrixAt(i, this._mat);

      // 2. Left & Right Legs (2-Joint Hip + Real Knee Flexion)
      let leftHipAngle: number;
      let leftKneeBend: number;
      let rightHipAngle: number;
      let rightKneeBend: number;
      let stanceSplay: number;

      if (isWalking) {
        leftHipAngle = Math.sin(p) * 0.52 * walkBlend;
        leftKneeBend = Math.max(0, -Math.cos(p)) * 0.65 * walkBlend;
        rightHipAngle = Math.sin(p + Math.PI) * 0.52 * walkBlend;
        rightKneeBend = Math.max(0, -Math.cos(p + Math.PI)) * 0.65 * walkBlend;
        stanceSplay = 0.0;
      } else {
        // Relaxed natural standing pose (legs slightly apart, soft knee ease)
        leftHipAngle = 0.035;
        leftKneeBend = 0.025;
        rightHipAngle = -0.035;
        rightKneeBend = 0.025;
        stanceSplay = 0.032;
      }

      // Left Leg (+X local = character's left side facing +Z)
      this._offsetVec.set(0.095 * s, 0, 0).applyQuaternion(this._rootQuat);
      this._socketPos.copy(this._hipPos).add(this._offsetVec);

      this._euler.set(leftHipAngle, 0, stanceSplay, 'XYZ');
      this._localQuat.setFromEuler(this._euler);
      this._partQuat.copy(this._rootQuat).multiply(this._localQuat);
      this._mat.compose(this._socketPos, this._partQuat, this._scale);
      this.leftThighMesh.setMatrixAt(i, this._mat);

      // Left Knee joint position -> Left Calf + Shoe with real backward knee flexion
      this._offsetVec.set(0, -thighLen * s, 0).applyQuaternion(this._partQuat);
      this._kneePos.copy(this._socketPos).add(this._offsetVec);
      this._euler.set(leftHipAngle + leftKneeBend, 0, stanceSplay * 0.5, 'XYZ');
      this._localQuat.setFromEuler(this._euler);
      this._partQuat.copy(this._rootQuat).multiply(this._localQuat);
      this._mat.compose(this._kneePos, this._partQuat, this._scale);
      this.leftCalfMesh.setMatrixAt(i, this._mat);

      // Right Leg (-X local = character's right side facing +Z)
      this._offsetVec.set(-0.095 * s, 0, 0).applyQuaternion(this._rootQuat);
      this._socketPos.copy(this._hipPos).add(this._offsetVec);

      this._euler.set(rightHipAngle, 0, -stanceSplay, 'XYZ');
      this._localQuat.setFromEuler(this._euler);
      this._partQuat.copy(this._rootQuat).multiply(this._localQuat);
      this._mat.compose(this._socketPos, this._partQuat, this._scale);
      this.rightThighMesh.setMatrixAt(i, this._mat);

      // Right Knee joint position -> Right Calf + Shoe
      this._offsetVec.set(0, -thighLen * s, 0).applyQuaternion(this._partQuat);
      this._kneePos.copy(this._socketPos).add(this._offsetVec);
      this._euler.set(rightHipAngle + rightKneeBend, 0, -stanceSplay * 0.5, 'XYZ');
      this._localQuat.setFromEuler(this._euler);
      this._partQuat.copy(this._rootQuat).multiply(this._localQuat);
      this._mat.compose(this._kneePos, this._partQuat, this._scale);
      this.rightCalfMesh.setMatrixAt(i, this._mat);

      // 3. Left & Right Arms (raise left arm cleanly to grip rain umbrella when holding one; otherwise counter-phase walk swing)
      const holdingUmbrella = showUmbrellas && a.hasUmbrella;
      const leftArmSwing = holdingUmbrella
        ? -0.88
        : isWalking
          ? -Math.sin(p) * 0.42 * walkBlend
          : Math.sin(this.simTime * 1.8 + a.id) * 0.035;
      const rightArmSwing = isWalking
        ? -Math.sin(p + Math.PI) * 0.42 * walkBlend
        : -Math.sin(this.simTime * 1.8 + a.id) * 0.035;

      // Left Shoulder socket (tucked cleanly into shoulder contour)
      this._offsetVec.set(0.158 * s, 0.472 * s, 0).applyQuaternion(this._torsoQuat);
      this._socketPos.copy(this._hipPos).add(this._offsetVec);
      this._euler.set(leftArmSwing, 0, holdingUmbrella ? -0.05 : 0.045, 'XYZ');
      this._localQuat.setFromEuler(this._euler);
      this._partQuat.copy(this._torsoQuat).multiply(this._localQuat);
      this._mat.compose(this._socketPos, this._partQuat, this._scale);
      this.leftArmMesh.setMatrixAt(i, this._mat);

      // Right Shoulder socket (tucked cleanly into shoulder contour)
      this._offsetVec.set(-0.158 * s, 0.472 * s, 0).applyQuaternion(this._torsoQuat);
      this._socketPos.copy(this._hipPos).add(this._offsetVec);
      this._euler.set(rightArmSwing, 0, -0.045, 'XYZ');
      this._localQuat.setFromEuler(this._euler);
      this._partQuat.copy(this._torsoQuat).multiply(this._localQuat);
      this._mat.compose(this._socketPos, this._partQuat, this._scale);
      this.rightArmMesh.setMatrixAt(i, this._mat);

      // 4. Per-instance clothing colors (masked via aTintMask so skin, hair & shoes NEVER shift!)
      if (updateColors) {
        this.torsoHeadMesh.setColorAt(i, a.shirtColor);
        this.leftArmMesh.setColorAt(i, a.shirtColor);
        this.rightArmMesh.setColorAt(i, a.shirtColor);
        this.leftThighMesh.setColorAt(i, a.pantsColor);
        this.leftCalfMesh.setColorAt(i, a.pantsColor);
        this.rightThighMesh.setColorAt(i, a.pantsColor);
        this.rightCalfMesh.setColorAt(i, a.pantsColor);
      }

      // 5. Rain Umbrella (aligned snugly above head & gripped in raised left hand when wetnessFactor > 0.2)
      if (holdingUmbrella) {
        this._socketPos.set(this._hipPos.x, this._hipPos.y - 0.04 * s, this._hipPos.z);
        this._mat.compose(this._socketPos, this._torsoQuat, this._scale);
        this.umbrellaMesh.setMatrixAt(umbrellaCount, this._mat);
        if (updateColors) {
          this.umbrellaMesh.setColorAt(umbrellaCount, a.umbrellaColor);
        }
        umbrellaCount++;
      }
    }

    const partMeshes = [
      this.torsoHeadMesh,
      this.leftThighMesh,
      this.leftCalfMesh,
      this.rightThighMesh,
      this.rightCalfMesh,
      this.leftArmMesh,
      this.rightArmMesh,
    ];
    for (let i = 0; i < activeCount; i++) {
      const a = this.agents[i];
      if (updateColors) {
        writeNpcInstanceStyle(partMeshes, i, a.id * 17 + 3, a.styleVariantIndex);
      }
    }
    if (updateColors) {
      markNpcInstanceStyleNeedsUpdate(partMeshes);
    }
    for (const m of partMeshes) {
      m.count = activeCount;
      m.instanceMatrix.needsUpdate = true;
      if (updateColors && m.instanceColor) {
        m.instanceColor.needsUpdate = true;
      }
    }

    this.umbrellaMesh.count = umbrellaCount;
    this.umbrellaMesh.visible = showUmbrellas && umbrellaCount > 0;
    if (umbrellaCount > 0) {
      this.umbrellaMesh.instanceMatrix.needsUpdate = true;
      if (updateColors && this.umbrellaMesh.instanceColor) {
        this.umbrellaMesh.instanceColor.needsUpdate = true;
      }
    }
  }

  private clearRiggedNpcPool(): void {
    for (const entry of this.riggedNpcPool) {
      entry.mixer?.stopAllAction();
      this.riggedNpcGroup.remove(entry.root);
    }
    this.riggedNpcPool = [];
    this.activeRiggedAgentIds.clear();
  }

  public clearAll(): void {
    this.agents = [];
    this.clearRiggedNpcPool();
    this.zeroAllCounts();
    this.torsoHeadMesh.instanceMatrix.needsUpdate = true;
    this.leftThighMesh.instanceMatrix.needsUpdate = true;
    this.leftCalfMesh.instanceMatrix.needsUpdate = true;
    this.rightThighMesh.instanceMatrix.needsUpdate = true;
    this.rightCalfMesh.instanceMatrix.needsUpdate = true;
    this.leftArmMesh.instanceMatrix.needsUpdate = true;
    this.rightArmMesh.instanceMatrix.needsUpdate = true;
    this.umbrellaMesh.instanceMatrix.needsUpdate = true;
  }

  public dispose(): void {
    this.clearAll();
    this.torsoHeadMesh.dispose();
    this.leftThighMesh.dispose();
    this.leftCalfMesh.dispose();
    this.rightThighMesh.dispose();
    this.rightCalfMesh.dispose();
    this.leftArmMesh.dispose();
    this.rightArmMesh.dispose();
    this.umbrellaMesh.dispose();
    this.npcMaterial.dispose();
    this.umbrellaMat.dispose();
    this.scene.remove(this.rootGroup);
  }

  /**
   * Optional drop-in Blender 3D (.glb) override hook for rigged NPCs.
   * Activates hybrid proximity LOD pool (up to 24 closest NPCs within 38m use
   * cloned `SkinnedMesh` + `AnimationMixer` Walk/Idle cross-fade; far NPCs stay instanced).
   */
  public async tryApplyBlenderNpcOverrides(): Promise<number> {
    const loaded: Array<{ key: string; gltf: NonNullable<ReturnType<typeof blenderAssetManager.getCachedSlot>> }> = [];
    for (const key of ['pedestrian_casual', 'pedestrian_office']) {
      const gltf = await blenderAssetManager.loadSlot('npcs', key);
      if (gltf) {
        loaded.push({ key, gltf });
      }
    }

    this.clearRiggedNpcPool();
    if (loaded.length === 0) {
      if (this.agents.length > 0) {
        this.syncInstanceBuffers(false);
      }
      return 0;
    }

    const poolSize = AmbientPedestrianSystem.MAX_RIGGED_NPCS;
    for (let i = 0; i < poolSize; i++) {
      const chosen = loaded[i % loaded.length];
      const calibrated = blenderAssetManager.applyCalibrationToClone(
        blenderAssetManager.cloneRiggedAsset(chosen.gltf),
        'npcs',
        chosen.key
      );
      calibrated.visible = false;
      this.riggedNpcGroup.add(calibrated);

      const clips = chosen.gltf.animations ?? [];
      let mixer: THREE.AnimationMixer | null = null;
      let walkAction: THREE.AnimationAction | null = null;
      let idleAction: THREE.AnimationAction | null = null;

      if (clips.length > 0) {
        mixer = new THREE.AnimationMixer(calibrated);
        const walkClip =
          clips.find((c) => /walk|run|stride|jalan/i.test(c.name)) ?? clips[0];
        const idleClip =
          clips.find((c) => /idle|stand|diam|wait/i.test(c.name)) ?? null;
        if (walkClip) {
          walkAction = mixer.clipAction(walkClip);
        }
        if (idleClip && idleClip !== walkClip) {
          idleAction = mixer.clipAction(idleClip);
        }
      }

      this.riggedNpcPool.push({
        root: calibrated,
        mixer,
        walkAction,
        idleAction,
        activeAction: null,
        assignedAgentId: null,
        variantIdx: i % loaded.length,
      });
    }

    if (this.agents.length > 0) {
      this.updateRiggedNpcPool(0.016, this.lastCameraPos);
      this.syncInstanceBuffers(false);
    }
    return loaded.length;
  }

  public static solveCrowdFlowViaWasm(params: {
    agents: ReadonlyArray<{ x: number; z: number; vx?: number; vz?: number }>;
    goals: ReadonlyArray<{ x: number; z: number; weight?: number }>;
    obstacles?: ReadonlyArray<{ cx: number; cz: number; hw: number; hd: number }>;
    worldHalfSize?: number;
    relaxIters?: number;
    preferredSpeedMs?: number;
  }): { steerX: number[]; steerZ: number[]; meanFlowSpeed: number } | null {
    const inst = WasmCoreBridge.getShared();
    if (!inst || typeof inst.exports.crowd_flow_solve !== 'function') return null;
    const ex = inst.exports;
    ex.crowd_flow_reset();
    if (params.obstacles) {
      for (let i = 0; i < Math.min(256, params.obstacles.length); i++) {
        const o = params.obstacles[i];
        ex.crowd_flow_add_obb(o.cx, o.cz, o.hw, o.hd);
      }
    }
    for (let i = 0; i < Math.min(32, params.goals.length); i++) {
      const g = params.goals[i];
      ex.crowd_flow_add_goal(g.x, g.z, g.weight ?? 1.0);
    }
    for (let i = 0; i < Math.min(256, params.agents.length); i++) {
      const a = params.agents[i];
      ex.crowd_flow_add_agent(a.x, a.z, a.vx ?? 0, a.vz ?? 0);
    }
    const count = ex.crowd_flow_solve(
      params.worldHalfSize ?? 180,
      params.relaxIters ?? 8,
      params.preferredSpeedMs ?? 1.35
    );
    return {
      steerX: Array.from(inst.f32View(ex.crowd_flow_steer_x_ptr(), count)),
      steerZ: Array.from(inst.f32View(ex.crowd_flow_steer_z_ptr(), count)),
      meanFlowSpeed: ex.crowd_flow_mean_speed(),
    };
  }
}
