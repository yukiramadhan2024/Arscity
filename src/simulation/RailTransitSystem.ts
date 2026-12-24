import * as THREE from 'three';
import type { Terrain } from '../world/Terrain';
import type { RoadManager } from '../roads/RoadManager';
import type { RoadEdge } from '../roads/RoadTypes';
import { proceduralAudio } from '../audio/ProceduralAudio';

export type RailElevationMode = 'krl_surface' | 'lrt_elevated';

export const KRL_SURFACE_ELEVATION_M = 0;
export const LRT_ELEVATED_ELEVATION_M = 7;
export const RAIL_STATION_DWELL_SECONDS = 5.0;
export const LEVEL_CROSSING_MAX_ANGLE_DEG = 85;
export const LEVEL_CROSSING_APPROACH_DIST_M = 48.0;

export interface RailTrackSegment {
  id: string;
  mode: RailElevationMode;
  elevationM: number; // 0 for Surface KRL, 7 for Elevated LRT
  controlPoints: THREE.Vector3[]; // 4 cubic Bezier control points
  length: number;
  meshGroup: THREE.Group;
}

export interface RailStation {
  id: string;
  name: string;
  trackId: string;
  t: number; // 0..1 along trackId
  mode: RailElevationMode;
  elevationM: number;
  position: THREE.Vector3;
  headingYaw: number;
  waitingPassengers: number;
  boardedTotal: number;
  alightedTotal: number;
  meshGroup: THREE.Group;
}

export interface LevelCrossingGate {
  id: string;
  trackId: string;
  roadEdgeId: string;
  position: THREE.Vector3;
  trackTangent: THREE.Vector3;
  roadTangent: THREE.Vector3;
  gateAngleDeg: number; // 0 = open upright, 85 = lowered across road
  isActive: boolean;
  isFlashOn: boolean;
  flashTimerS: number;
  bellCooldownS: number;
  barrierPivotLeft: THREE.Group;
  barrierPivotRight: THREE.Group;
  redLampMatA: THREE.MeshStandardMaterial;
  redLampMatB: THREE.MeshStandardMaterial;
  meshGroup: THREE.Group;
}

export type TrainPhase = 'cruising' | 'braking' | 'dwelling' | 'accelerating';

export interface RailCorridorSample {
  position: THREE.Vector3;
  tangent: THREE.Vector3;
  elevationM: number;
  trackId: string;
  localT: number;
}

export interface RailCorridorSegmentRef {
  trackId: string;
  reversed: boolean;
}

export interface ArticulatedTrainAgent {
  id: string;
  name: string;
  mode: RailElevationMode;
  elevationM: number;
  corridorTrackIds: string[];
  corridorSegments?: RailCorridorSegmentRef[];
  totalLengthM: number;
  distanceM: number; // Center car distance along corridor (0..totalLengthM)
  direction: 1 | -1;
  speedMps: number;
  maxSpeedMps: number;
  phase: TrainPhase;
  dwellTimerS: number;
  dwellDurationS: number;
  activeStationId: string | null;
  lastDepartedStationId: string | null;
  lastDepartedCooldownS: number;
  passengersOnboard: number;
  position: THREE.Vector3;
  headingYaw: number;
  rootGroup: THREE.Group;
  carGroups: [THREE.Group, THREE.Group, THREE.Group];
  carPositions: [THREE.Vector3, THREE.Vector3, THREE.Vector3];
}

export interface SerializedRailTrack {
  id: string;
  mode: RailElevationMode;
  elevationM: number;
  controlPoints: [number, number, number][];
  length: number;
}

export interface SerializedRailStation {
  id: string;
  name: string;
  trackId: string;
  t: number;
  mode: RailElevationMode;
  elevationM: number;
  position: [number, number, number];
  headingYaw: number;
}

export interface SerializedRailNetwork {
  tracks: SerializedRailTrack[];
  stations: SerializedRailStation[];
}

export interface RailTransitSnapshot {
  enabled: boolean;
  trackCount: number;
  krlTrackCount: number;
  lrtTrackCount: number;
  stationCount: number;
  levelCrossingCount: number;
  activeCrossingCount: number;
  trainCount: number;
  totalPassengersOnboard: number;
  totalBoarded: number;
  totalAlighted: number;
}

const STATION_NAMES_NUSANTARA = [
  'Stasiun Tugu Nusantara',
  'Stasiun Malioboro Sentral',
  'Stasiun Sudirman Baru',
  'Stasiun Diponegoro',
  'Stasiun Mataram Raya',
  'Stasiun Kartini Plaza',
  'Stasiun Pemuda',
  'Stasiun Taman Kota',
] as const;

function sampleCubicBezier(cps: THREE.Vector3[], tRaw: number): THREE.Vector3 {
  const t = THREE.MathUtils.clamp(tRaw, 0, 1);
  if (cps.length < 4) {
    return new THREE.Vector3().lerpVectors(cps[0], cps[cps.length - 1], t);
  }
  const u = 1 - t;
  const uu = u * u;
  const tt = t * t;
  const uuu = uu * u;
  const ttt = tt * t;
  return new THREE.Vector3(
    uuu * cps[0].x + 3 * uu * t * cps[1].x + 3 * u * tt * cps[2].x + ttt * cps[3].x,
    uuu * cps[0].y + 3 * uu * t * cps[1].y + 3 * u * tt * cps[2].y + ttt * cps[3].y,
    uuu * cps[0].z + 3 * uu * t * cps[1].z + 3 * u * tt * cps[2].z + ttt * cps[3].z
  );
}

function sampleCubicTangent(cps: THREE.Vector3[], tRaw: number): THREE.Vector3 {
  const t = THREE.MathUtils.clamp(tRaw, 0, 1);
  const t0 = Math.max(0, t - 0.01);
  const t1 = Math.min(1, t + 0.01);
  const p0 = sampleCubicBezier(cps, t0);
  const p1 = sampleCubicBezier(cps, t1);
  const tan = new THREE.Vector3(p1.x - p0.x, 0, p1.z - p0.z);
  if (tan.lengthSq() < 1e-6) return new THREE.Vector3(0, 0, 1);
  return tan.normalize();
}

function computeBezierLength(cps: THREE.Vector3[], samples: number = 24): number {
  let len = 0;
  let prev = sampleCubicBezier(cps, 0);
  for (let i = 1; i <= samples; i++) {
    const cur = sampleCubicBezier(cps, i / samples);
    len += Math.hypot(cur.x - prev.x, cur.z - prev.z);
    prev = cur;
  }
  return len;
}

/**
 * RailTransitSystem — Arscity v8.5 Gate 2
 *
 * Dual-mode urban rail transit:
 * - Surface KRL (0m ballast + sleepers + automatic road Level-Crossing Gates)
 * - Elevated LRT (+7m concrete viaduct + hammerhead piers + sound barriers)
 * - Arched-roof Nusantara LRT/KRL Stations
 * - Articulated 3-car Nusantara trains smoothly following rail curves, dwelling 5.0s at stations,
 *   and supporting First-Person [F] boarding & Orbit follow camera.
 */
export class RailTransitSystem {
  private scene: THREE.Scene;
  private terrain: Terrain | null = null;
  private roadManager: RoadManager | null = null;

  public readonly rootGroup: THREE.Group;
  public readonly tracksGroup: THREE.Group;
  public readonly stationsGroup: THREE.Group;
  public readonly crossingsGroup: THREE.Group;
  public readonly trainsGroup: THREE.Group;

  public tracks: Map<string, RailTrackSegment> = new Map();
  public stations: Map<string, RailStation> = new Map();
  public levelCrossings: Map<string, LevelCrossingGate> = new Map();
  public trains: ArticulatedTrainAgent[] = [];

  public enabled: boolean = true; // Controls active trains (respects noVehicles & urbanLifeEnabled)
  public totalBoarded: number = 0;
  public totalAlighted: number = 0;

  private nextTrackId: number = 1;
  private nextStationId: number = 1;
  private nextTrainId: number = 1;

  // Shared materials
  private ballastMat: THREE.MeshStandardMaterial;
  private sleeperMat: THREE.MeshStandardMaterial;
  private railSteelMat: THREE.MeshStandardMaterial;
  private viaductConcreteMat: THREE.MeshStandardMaterial;
  private navySteelMat: THREE.MeshStandardMaterial;
  private sealBlueMat: THREE.MeshStandardMaterial;
  private crimsonAccentMat: THREE.MeshStandardMaterial;
  private windowDarkMat: THREE.MeshStandardMaterial;
  private glassCanopyMat: THREE.MeshStandardMaterial;
  private warmCabinMat: THREE.MeshStandardMaterial;
  private crossingBarrierWhiteMat: THREE.MeshStandardMaterial;
  private crossingBarrierRedMat: THREE.MeshStandardMaterial;

  public onRailChanged?: () => void;

  constructor(
    scene: THREE.Scene,
    terrain: Terrain | null = null,
    roadManager: RoadManager | null = null
  ) {
    this.scene = scene;
    this.terrain = terrain;
    this.roadManager = roadManager;

    this.rootGroup = new THREE.Group();
    this.rootGroup.name = 'RailTransitSystemGroup';
    this.tracksGroup = new THREE.Group();
    this.tracksGroup.name = 'RailTracksGroup';
    this.stationsGroup = new THREE.Group();
    this.stationsGroup.name = 'RailStationsGroup';
    this.crossingsGroup = new THREE.Group();
    this.crossingsGroup.name = 'RailLevelCrossingsGroup';
    this.trainsGroup = new THREE.Group();
    this.trainsGroup.name = 'RailTrainsGroup';

    this.rootGroup.add(this.tracksGroup, this.stationsGroup, this.crossingsGroup, this.trainsGroup);
    this.scene.add(this.rootGroup);

    this.ballastMat = new THREE.MeshStandardMaterial({ color: 0x64748b, roughness: 0.94, metalness: 0.02 });
    this.sleeperMat = new THREE.MeshStandardMaterial({ color: 0x475569, roughness: 0.88, metalness: 0.04 });
    this.railSteelMat = new THREE.MeshStandardMaterial({ color: 0x94a3b8, roughness: 0.34, metalness: 0.72 });
    this.viaductConcreteMat = new THREE.MeshStandardMaterial({ color: 0x9aa5b1, roughness: 0.86, metalness: 0.05 });
    this.navySteelMat = new THREE.MeshStandardMaterial({ color: 0x0a2e5b, roughness: 0.48, metalness: 0.32 });
    this.sealBlueMat = new THREE.MeshStandardMaterial({ color: 0xd3effa, roughness: 0.42, metalness: 0.12 });
    this.crimsonAccentMat = new THREE.MeshStandardMaterial({ color: 0xfc8296, roughness: 0.45, metalness: 0.08 });
    this.windowDarkMat = new THREE.MeshStandardMaterial({ color: 0x071a38, roughness: 0.18, metalness: 0.45 });
    this.glassCanopyMat = new THREE.MeshStandardMaterial({
      color: 0xd3effa,
      roughness: 0.22,
      metalness: 0.12,
      transparent: true,
      opacity: 0.68,
      side: THREE.DoubleSide,
    });
    this.warmCabinMat = new THREE.MeshStandardMaterial({
      color: 0xfff3d1,
      emissive: new THREE.Color(0xffd782),
      emissiveIntensity: 0.55,
      roughness: 0.4,
    });
    this.crossingBarrierWhiteMat = new THREE.MeshStandardMaterial({ color: 0xf8fafc, roughness: 0.5 });
    this.crossingBarrierRedMat = new THREE.MeshStandardMaterial({ color: 0xef4444, roughness: 0.45 });
  }

  public setDependencies(terrain: Terrain | null, roadManager: RoadManager | null): void {
    this.terrain = terrain;
    this.roadManager = roadManager;
  }

  public setEnabled(enabled: boolean): void {
    this.enabled = enabled;
    this.trainsGroup.visible = enabled;
    if (!enabled) {
      // Raise all level-crossing gates back open cleanly when trains are disabled
      for (const gate of this.levelCrossings.values()) {
        gate.isActive = false;
        gate.gateAngleDeg = 0;
        gate.barrierPivotLeft.rotation.z = 0;
        gate.barrierPivotRight.rotation.z = 0;
        gate.redLampMatA.emissiveIntensity = 0.05;
        gate.redLampMatB.emissiveIntensity = 0.05;
      }
    } else if (this.tracks.size > 0 && this.trains.length === 0) {
      this.rebuildTrains();
    }
  }

  private sampleGroundY(x: number, z: number): number {
    if (!this.terrain) return 0;
    const phys = this.terrain.getHeightAt(x, z);
    const design =
      typeof (this.terrain as any).getDesignSurfaceHeightAt === 'function'
        ? (this.terrain as any).getDesignSurfaceHeightAt(x, z)
        : phys;
    return Math.max(-0.1, design, phys);
  }

  public getTrackSurfaceY(track: RailTrackSegment, t: number): number {
    const pt = sampleCubicBezier(track.controlPoints, t);
    const groundY = this.sampleGroundY(pt.x, pt.z);
    if (track.mode === 'lrt_elevated' || track.elevationM >= 3.5) {
      const p0 = track.controlPoints[0];
      const p3 = track.controlPoints[track.controlPoints.length - 1];
      const g0 = this.sampleGroundY(p0.x, p0.z);
      const g1 = this.sampleGroundY(p3.x, p3.z);
      const smoothY = THREE.MathUtils.lerp(g0, g1, t) + track.elevationM;
      return Math.max(smoothY, groundY + track.elevationM * 0.85);
    }
    return groundY + 0.14;
  }

  public findNearestTrackEndpoint(
    point: THREE.Vector3,
    mode: RailElevationMode,
    maxRadius: number = 9.0
  ): { point: THREE.Vector3; trackId: string; isStart: boolean; tangent: THREE.Vector3 } | null {
    let best: { point: THREE.Vector3; trackId: string; isStart: boolean; tangent: THREE.Vector3 } | null = null;
    let bestDist = maxRadius;

    for (const track of this.tracks.values()) {
      if (track.mode !== mode) continue;
      const startPt = track.controlPoints[0];
      const endPt = track.controlPoints[track.controlPoints.length - 1];

      const dStart = Math.hypot(point.x - startPt.x, point.z - startPt.z);
      if (dStart < bestDist) {
        bestDist = dStart;
        best = {
          point: startPt.clone(),
          trackId: track.id,
          isStart: true,
          tangent: sampleCubicTangent(track.controlPoints, 0).negate(),
        };
      }
      const dEnd = Math.hypot(point.x - endPt.x, point.z - endPt.z);
      if (dEnd < bestDist) {
        bestDist = dEnd;
        best = {
          point: endPt.clone(),
          trackId: track.id,
          isStart: false,
          tangent: sampleCubicTangent(track.controlPoints, 1),
        };
      }
    }
    return best;
  }

  public findNearestTrackPoint(
    point: THREE.Vector3,
    maxRadius: number = 14.0
  ): { track: RailTrackSegment; t: number; point: THREE.Vector3; tangent: THREE.Vector3; distance: number } | null {
    let best: { track: RailTrackSegment; t: number; point: THREE.Vector3; tangent: THREE.Vector3; distance: number } | null = null;
    let bestDist = maxRadius;

    for (const track of this.tracks.values()) {
      const steps = Math.max(16, Math.ceil(track.length / 2.0));
      for (let i = 0; i <= steps; i++) {
        const t = i / steps;
        const p = sampleCubicBezier(track.controlPoints, t);
        const d = Math.hypot(point.x - p.x, point.z - p.z);
        if (d < bestDist) {
          bestDist = d;
          const wy = this.getTrackSurfaceY(track, t);
          best = {
            track,
            t,
            point: new THREE.Vector3(p.x, wy, p.z),
            tangent: sampleCubicTangent(track.controlPoints, t),
            distance: d,
          };
        }
      }
    }
    return best;
  }

  /**
   * Adds a new rail track segment (Surface KRL 0m or Elevated LRT +7m), builds its 3D geometry,
   * automatically installs Level-Crossing Gates where Surface KRL crosses 0m roads, and refreshes trains.
   */
  public addTrack(
    startPos: THREE.Vector3,
    endPos: THREE.Vector3,
    mode: RailElevationMode = 'krl_surface',
    controlPoints?: THREE.Vector3[],
    explicitId?: string
  ): RailTrackSegment | null {
    const p0 = startPos.clone();
    p0.y = 0;
    const p3 = endPos.clone();
    p3.y = 0;
    if (Math.hypot(p3.x - p0.x, p3.z - p0.z) < 6.0) return null;

    const cps: THREE.Vector3[] =
      controlPoints && controlPoints.length === 4
        ? controlPoints.map((p) => new THREE.Vector3(p.x, 0, p.z))
        : [
            p0.clone(),
            new THREE.Vector3().lerpVectors(p0, p3, 0.33),
            new THREE.Vector3().lerpVectors(p0, p3, 0.67),
            p3.clone(),
          ];

    const length = computeBezierLength(cps, 24);
    if (length < 6.0) return null;

    const elevationM = mode === 'lrt_elevated' ? LRT_ELEVATED_ELEVATION_M : KRL_SURFACE_ELEVATION_M;
    const id = explicitId || `rail_track_${this.nextTrackId++}`;
    const track: RailTrackSegment = {
      id,
      mode,
      elevationM,
      controlPoints: cps,
      length,
      meshGroup: new THREE.Group(),
    };

    track.meshGroup = this.buildTrackMeshGroup(track);
    this.tracks.set(id, track);
    this.tracksGroup.add(track.meshGroup);

    this.rebuildLevelCrossings();
    this.rebuildTrains();
    this.onRailChanged?.();
    return track;
  }

  public removeTrack(trackId: string): boolean {
    const track = this.tracks.get(trackId);
    if (!track) return false;

    this.tracksGroup.remove(track.meshGroup);
    this.disposeObject3D(track.meshGroup);
    this.tracks.delete(trackId);

    // Remove stations attached to this track
    for (const [sid, st] of Array.from(this.stations.entries())) {
      if (st.trackId === trackId) {
        this.stationsGroup.remove(st.meshGroup);
        this.disposeObject3D(st.meshGroup);
        this.stations.delete(sid);
      }
    }

    this.rebuildLevelCrossings();
    this.rebuildTrains();
    this.onRailChanged?.();
    return true;
  }

  /**
   * Places an arched-roof Nusantara LRT/KRL Station snapped cleanly onto the nearest rail track.
   */
  public addStationAtPosition(
    worldPos: THREE.Vector3,
    customName?: string,
    explicitId?: string
  ): RailStation | null {
    const snap = this.findNearestTrackPoint(worldPos, 18.0);
    if (!snap) return null;

    const id = explicitId || `rail_station_${this.nextStationId++}`;
    const name =
      customName ||
      STATION_NAMES_NUSANTARA[(this.stations.size) % STATION_NAMES_NUSANTARA.length];
    const headingYaw = Math.atan2(snap.tangent.x, snap.tangent.z);

    const station: RailStation = {
      id,
      name,
      trackId: snap.track.id,
      t: THREE.MathUtils.clamp(snap.t, 0.08, 0.92),
      mode: snap.track.mode,
      elevationM: snap.track.elevationM,
      position: snap.point.clone(),
      headingYaw,
      waitingPassengers: 6 + (this.stations.size % 5) * 3,
      boardedTotal: 0,
      alightedTotal: 0,
      meshGroup: new THREE.Group(),
    };

    station.meshGroup = this.buildNusantaraStationMesh(station);
    this.stations.set(id, station);
    this.stationsGroup.add(station.meshGroup);
    this.onRailChanged?.();
    return station;
  }

  private buildTrackMeshGroup(track: RailTrackSegment): THREE.Group {
    const group = new THREE.Group();
    group.name = `RailTrack_${track.id}`;
    group.userData = {
      type: 'rail_track',
      trackId: track.id,
      mode: track.mode,
      elevationM: track.elevationM,
    };

    const segments = Math.max(12, Math.ceil(track.length / 1.5));
    const pts: THREE.Vector3[] = [];
    const norms: THREE.Vector3[] = [];
    const ys: number[] = [];
    const grounds: number[] = [];

    for (let i = 0; i <= segments; i++) {
      const t = i / segments;
      const p = sampleCubicBezier(track.controlPoints, t);
      const tan = sampleCubicTangent(track.controlPoints, t);
      const norm = new THREE.Vector3(-tan.z, 0, tan.x).normalize();
      pts.push(p);
      norms.push(norm);
      ys.push(this.getTrackSurfaceY(track, t));
      grounds.push(this.sampleGroundY(p.x, p.z));
    }

    const isElevated = track.mode === 'lrt_elevated' || track.elevationM >= 3.5;
    const bedHalfW = isElevated ? 2.15 : 1.85;

    // 1. Track Bed Ribbon (Ballast for Surface KRL, Concrete Viaduct Slab for Elevated LRT)
    const bedPos: number[] = [];
    const bedIdx: number[] = [];
    for (let i = 0; i <= segments; i++) {
      const p = pts[i];
      const n = norms[i];
      const y = ys[i];
      const l = p.clone().addScaledVector(n, -bedHalfW);
      const r = p.clone().addScaledVector(n, bedHalfW);
      bedPos.push(l.x, y, l.z, r.x, y, r.z);
      if (i < segments) {
        const b = i * 2;
        bedIdx.push(b, b + 1, b + 2, b + 1, b + 3, b + 2);
      }
    }
    const bedGeo = new THREE.BufferGeometry();
    bedGeo.setAttribute('position', new THREE.Float32BufferAttribute(bedPos, 3));
    bedGeo.setIndex(bedIdx);
    bedGeo.computeVertexNormals();
    const bedMesh = new THREE.Mesh(bedGeo, isElevated ? this.viaductConcreteMat : this.ballastMat);
    bedMesh.name = isElevated ? 'LrtViaductDeckTop' : 'KrlBallastBed';
    bedMesh.receiveShadow = true;
    group.add(bedMesh);

    // 2. Twin Steel Rails (Standard gauge 1.435m => +-0.7175m)
    const railHalfGauge = 0.72;
    for (const side of [-1, 1] as const) {
      const rPos: number[] = [];
      const rIdx: number[] = [];
      const rw = 0.065;
      const rh = 0.14;
      for (let i = 0; i <= segments; i++) {
        const p = pts[i];
        const n = norms[i];
        const y = ys[i] + 0.04;
        const c = p.clone().addScaledVector(n, side * railHalfGauge);
        const l = c.clone().addScaledVector(n, -rw);
        const r = c.clone().addScaledVector(n, rw);
        rPos.push(l.x, y + rh, l.z, r.x, y + rh, r.z);
        if (i < segments) {
          const b = i * 2;
          rIdx.push(b, b + 1, b + 2, b + 1, b + 3, b + 2);
        }
      }
      const rGeo = new THREE.BufferGeometry();
      rGeo.setAttribute('position', new THREE.Float32BufferAttribute(rPos, 3));
      rGeo.setIndex(rIdx);
      rGeo.computeVertexNormals();
      const railMesh = new THREE.Mesh(rGeo, this.railSteelMat);
      railMesh.name = side === -1 ? 'RailSteel_Left' : 'RailSteel_Right';
      group.add(railMesh);
    }

    // 3. Sleepers (Surface KRL) OR Viaduct Box Girder + Parapets + Concrete Piers (Elevated LRT +7m)
    if (!isElevated) {
      const sleeperCount = Math.max(4, Math.floor(track.length / 1.1));
      const sleeperGeo = new THREE.BoxGeometry(2.4, 0.09, 0.24);
      const sleepersInst = new THREE.InstancedMesh(sleeperGeo, this.sleeperMat, sleeperCount);
      sleepersInst.name = 'KrlSleepers';
      const dummy = new THREE.Object3D();
      for (let s = 0; s < sleeperCount; s++) {
        const t = (s + 0.5) / sleeperCount;
        const p = sampleCubicBezier(track.controlPoints, t);
        const tan = sampleCubicTangent(track.controlPoints, t);
        dummy.position.set(p.x, this.getTrackSurfaceY(track, t) + 0.04, p.z);
        dummy.rotation.set(0, Math.atan2(tan.x, tan.z), 0);
        dummy.updateMatrix();
        sleepersInst.setMatrixAt(s, dummy.matrix);
      }
      sleepersInst.instanceMatrix.needsUpdate = true;
      group.add(sleepersInst);
    } else {
      // Box girder underside & acoustic side barriers
      const gPos: number[] = [];
      const gIdx: number[] = [];
      for (let i = 0; i <= segments; i++) {
        const p = pts[i];
        const n = norms[i];
        const yTop = ys[i];
        const yBot = yTop - 1.05;
        const lT = p.clone().addScaledVector(n, -bedHalfW);
        const rT = p.clone().addScaledVector(n, bedHalfW);
        const lB = p.clone().addScaledVector(n, -(bedHalfW * 0.72));
        const rB = p.clone().addScaledVector(n, bedHalfW * 0.72);
        gPos.push(lT.x, yTop, lT.z, rT.x, yTop, rT.z, lB.x, yBot, lB.z, rB.x, yBot, rB.z);
        if (i < segments) {
          const b = i * 4;
          const c = (i + 1) * 4;
          // Bottom soffit + tapered walls
          gIdx.push(b + 2, c + 2, b + 3, b + 3, c + 2, c + 3);
          gIdx.push(b + 0, b + 2, c + 0, b + 2, c + 2, c + 0);
          gIdx.push(b + 1, c + 1, b + 3, b + 3, c + 1, c + 3);
        }
      }
      const girderGeo = new THREE.BufferGeometry();
      girderGeo.setAttribute('position', new THREE.Float32BufferAttribute(gPos, 3));
      girderGeo.setIndex(gIdx);
      girderGeo.computeVertexNormals();
      const girderMesh = new THREE.Mesh(girderGeo, this.viaductConcreteMat);
      girderMesh.name = 'LrtViaductBoxGirder';
      girderMesh.castShadow = true;
      girderMesh.receiveShadow = true;
      group.add(girderMesh);

      // Acoustic safety parapets on left & right of LRT viaduct
      for (const side of [-1, 1] as const) {
        const pPos: number[] = [];
        const pIdx: number[] = [];
        for (let i = 0; i <= segments; i++) {
          const p = pts[i];
          const n = norms[i];
          const y0 = ys[i];
          const y1 = y0 + 0.78;
          const outP = p.clone().addScaledVector(n, side * bedHalfW);
          const inP = p.clone().addScaledVector(n, side * (bedHalfW - 0.18));
          pPos.push(inP.x, y1, inP.z, outP.x, y1, outP.z, inP.x, y0, inP.z, outP.x, y0, outP.z);
          if (i < segments) {
            const b = i * 4;
            const c = (i + 1) * 4;
            pIdx.push(b + 0, b + 1, c + 0, b + 1, c + 1, c + 0);
            pIdx.push(b + 1, b + 3, c + 1, b + 3, c + 3, c + 1);
            pIdx.push(b + 2, b + 0, c + 2, b + 0, c + 0, c + 2);
          }
        }
        const parGeo = new THREE.BufferGeometry();
        parGeo.setAttribute('position', new THREE.Float32BufferAttribute(pPos, 3));
        parGeo.setIndex(pIdx);
        parGeo.computeVertexNormals();
        const parMesh = new THREE.Mesh(parGeo, this.viaductConcreteMat);
        parMesh.name = side === -1 ? 'LrtAcousticParapet_Left' : 'LrtAcousticParapet_Right';
        parMesh.castShadow = true;
        group.add(parMesh);
      }

      // Concrete Viaduct Piers spaced every ~16m with hammerhead caps
      const pierCount = Math.max(2, Math.floor(track.length / 16.0) + 1);
      for (let pi = 0; pi < pierCount; pi++) {
        const t = pierCount === 1 ? 0.5 : THREE.MathUtils.clamp((pi + 0.5) / pierCount, 0.06, 0.94);
        const idx = Math.min(segments, Math.round(t * segments));
        const p = pts[idx];
        const n = norms[idx];
        const deckBotY = ys[idx] - 1.05;
        const footY = grounds[idx] - 0.6;
        const capH = 0.65;
        const shaftH = Math.max(1.0, deckBotY - capH - footY);

        const cap = new THREE.Mesh(new THREE.BoxGeometry(1.1, capH, bedHalfW * 1.75), this.viaductConcreteMat);
        cap.name = `LrtPierCap_${pi}`;
        cap.position.set(p.x, deckBotY - capH * 0.5, p.z);
        cap.rotation.y = Math.atan2(n.x, n.z);
        cap.castShadow = true;
        group.add(cap);

        const shaft = new THREE.Mesh(new THREE.CylinderGeometry(0.62, 0.78, shaftH, 8), this.viaductConcreteMat);
        shaft.name = `LrtViaductPier_${pi}`;
        shaft.position.set(p.x, footY + shaftH * 0.5, p.z);
        shaft.castShadow = true;
        shaft.receiveShadow = true;
        group.add(shaft);
      }
    }

    return group;
  }

  /**
   * Builds an arched-roof Stasiun LRT/KRL Nusantara (Matte Seal Blue vaulted canopy,
   * Navy structural arch ribs, Crimson Pink station signage fascia, boarding platform & vertical access core).
   */
  private buildNusantaraStationMesh(station: RailStation): THREE.Group {
    const group = new THREE.Group();
    group.name = `RailStation_${station.id}`;
    group.position.copy(station.position);
    group.rotation.y = station.headingYaw;
    group.userData = {
      type: 'rail_station',
      stationId: station.id,
      stationName: station.name,
      mode: station.mode,
      elevationM: station.elevationM,
    };

    const platformLen = 26.0;
    const platformW = 7.4;

    // 1. Twin side boarding platforms flanking the rail track (+-2.45m offset)
    for (const side of [-1, 1] as const) {
      const plat = new THREE.Mesh(new THREE.BoxGeometry(2.35, 0.95, platformLen), this.viaductConcreteMat);
      plat.name = side === -1 ? 'StationPlatform_Left' : 'StationPlatform_Right';
      plat.position.set(side * 2.55, 0.45, 0);
      plat.castShadow = true;
      plat.receiveShadow = true;
      group.add(plat);

      // Crimson Pink Nusantara station platform trim stripe
      const stripe = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.14, platformLen), this.crimsonAccentMat);
      stripe.position.set(side * 1.44, 0.96, 0);
      group.add(stripe);

      // Platform benches
      for (const bz of [-6.5, 0, 6.5]) {
        const bench = new THREE.Mesh(new THREE.BoxGeometry(0.55, 0.45, 2.2), this.navySteelMat);
        bench.position.set(side * 2.95, 1.15, bz);
        group.add(bench);
      }
    }

    // 2. Iconic Arched Nusantara Vaulted Roof Canopy (5 arched ribs + curved translucent Seal Blue barrel vault)
    const archRadius = platformW * 0.54;
    const canopyGeo = new THREE.CylinderGeometry(
      archRadius,
      archRadius,
      platformLen + 1.2,
      16,
      1,
      true,
      -Math.PI * 0.42,
      Math.PI * 0.84
    );
    canopyGeo.rotateZ(Math.PI * 0.5);
    canopyGeo.rotateY(Math.PI * 0.5);
    const canopyMesh = new THREE.Mesh(canopyGeo, this.glassCanopyMat);
    canopyMesh.name = 'NusantaraArchedCanopy';
    canopyMesh.position.set(0, 3.3, 0);
    canopyMesh.castShadow = true;
    group.add(canopyMesh);

    for (let r = 0; r < 5; r++) {
      const rz = -platformLen * 0.46 + (r / 4) * (platformLen * 0.92);
      const ribGeo = new THREE.TorusGeometry(archRadius + 0.08, 0.14, 8, 20, Math.PI * 0.84);
      const ribMesh = new THREE.Mesh(ribGeo, this.navySteelMat);
      ribMesh.name = `StationArchRib_${r}`;
      ribMesh.rotation.z = Math.PI * 0.08;
      ribMesh.position.set(0, 3.3, rz);
      ribMesh.castShadow = true;
      group.add(ribMesh);

      // Vertical steel columns anchoring arch ribs to outer platform edge
      for (const side of [-1, 1] as const) {
        const col = new THREE.Mesh(new THREE.CylinderGeometry(0.14, 0.16, 3.4, 8), this.navySteelMat);
        col.position.set(side * (platformW * 0.5), 2.1, rz);
        group.add(col);
      }
    }

    // Station fascia name board in Navy + Crimson Pink
    for (const endZ of [-platformLen * 0.5 - 0.2, platformLen * 0.5 + 0.2]) {
      const signBoard = new THREE.Mesh(new THREE.BoxGeometry(platformW * 0.72, 0.72, 0.18), this.navySteelMat);
      signBoard.name = 'StationSignageFascia';
      signBoard.position.set(0, 5.15, endZ);
      group.add(signBoard);

      const accentBar = new THREE.Mesh(new THREE.BoxGeometry(platformW * 0.68, 0.14, 0.22), this.crimsonAccentMat);
      accentBar.position.set(0, 4.78, endZ);
      group.add(accentBar);
    }

    // 3. Elevated LRT (+7m) concourse & stair/escalator tower reaching ground level
    if (station.elevationM >= 3.5) {
      const groundY = this.sampleGroundY(station.position.x, station.position.z);
      const dropH = Math.max(2.0, station.position.y - groundY + 0.5);
      for (const side of [-1, 1] as const) {
        const concourseCore = new THREE.Mesh(new THREE.BoxGeometry(2.6, dropH, 6.2), this.sealBlueMat);
        concourseCore.name = side === -1 ? 'LrtEscalatorCore_Left' : 'LrtEscalatorCore_Right';
        concourseCore.position.set(side * 3.1, -dropH * 0.5 + 0.4, 0);
        concourseCore.castShadow = true;
        concourseCore.receiveShadow = true;
        group.add(concourseCore);
      }
    }

    return group;
  }

  /**
   * Automatically scans Surface KRL (0m) tracks against ground-level (0m) roads and installs
   * animated Level-Crossing Gates (Palang Perlintasan Otomatis) at every planar intersection.
   */
  public rebuildLevelCrossings(roadManagerOverride?: RoadManager | null): number {
    const rm = roadManagerOverride ?? this.roadManager;
    // Dispose previous crossings
    for (const gate of this.levelCrossings.values()) {
      this.crossingsGroup.remove(gate.meshGroup);
      this.disposeObject3D(gate.meshGroup);
      gate.redLampMatA.dispose();
      gate.redLampMatB.dispose();
    }
    this.levelCrossings.clear();

    if (!rm || rm.graph.edges.size === 0 || this.tracks.size === 0) return 0;

    let gateIdx = 1;
    for (const track of this.tracks.values()) {
      // Elevated LRT (+7m) passes cleanly overhead — no level-crossing gate needed!
      if (track.mode !== 'krl_surface' || track.elevationM >= 3.0) continue;

      const tSteps = 16;
      const trackSamples: THREE.Vector3[] = [];
      for (let i = 0; i <= tSteps; i++) {
        trackSamples.push(sampleCubicBezier(track.controlPoints, i / tSteps));
      }

      for (const roadEdge of rm.graph.edges.values()) {
        // Elevated flyover roads (+6m) pass cleanly over surface KRL — skip level crossing!
        if ((roadEdge.startElevationOffset ?? 0) >= 3.0 && (roadEdge.endElevationOffset ?? 0) >= 3.0) {
          continue;
        }
        if (roadEdge.type === 'pedestrian') continue;

        const rSteps = roadEdge.controlPoints.length > 2 ? 14 : 1;
        const roadSamples: THREE.Vector3[] = [];
        for (let j = 0; j <= rSteps; j++) {
          roadSamples.push(rm.graph.sampleBezier(roadEdge.controlPoints, j / rSteps));
        }

        for (let i = 0; i < tSteps; i++) {
          const tA = trackSamples[i];
          const tB = trackSamples[i + 1];
          const dx1 = tB.x - tA.x;
          const dz1 = tB.z - tA.z;
          if (dx1 * dx1 + dz1 * dz1 < 0.01) continue;

          for (let j = 0; j < rSteps; j++) {
            const rA = roadSamples[j];
            const rB = roadSamples[j + 1];
            const dx2 = rB.x - rA.x;
            const dz2 = rB.z - rA.z;

            const denom = dx1 * dz2 - dz1 * dx2;
            if (Math.abs(denom) < 1e-5) continue;

            const ox = rA.x - tA.x;
            const oz = rA.z - tA.z;
            const u1 = (ox * dz2 - oz * dx2) / denom;
            const u2 = (ox * dz1 - oz * dx1) / denom;
            if (u1 < 0 || u1 > 1 || u2 < 0 || u2 > 1) continue;

            // Check road elevation at crossing point (skip if ramp is already >= 3m high)
            const roadT = (j + u2) / rSteps;
            const roadElevAt = rm.graph.getEdgeElevationOffsetAt(roadEdge, roadT);
            if (roadElevAt >= 3.0) continue;

            const ix = tA.x + u1 * dx1;
            const iz = tA.z + u1 * dz1;

            // Deduplicate nearby crossings within 7m
            let tooClose = false;
            for (const existing of this.levelCrossings.values()) {
              if (Math.hypot(existing.position.x - ix, existing.position.z - iz) < 7.0) {
                tooClose = true;
                break;
              }
            }
            if (tooClose) continue;

            const iy = this.sampleGroundY(ix, iz) + 0.12;
            const trackTan = new THREE.Vector3(dx1, 0, dz1).normalize();
            const roadTan = new THREE.Vector3(dx2, 0, dz2).normalize();
            const gateId = `level_crossing_${gateIdx++}`;
            const gate = this.createLevelCrossingGate(
              gateId,
              track.id,
              roadEdge.id,
              new THREE.Vector3(ix, iy, iz),
              trackTan,
              roadTan
            );
            this.levelCrossings.set(gateId, gate);
            this.crossingsGroup.add(gate.meshGroup);
          }
        }
      }
    }

    return this.levelCrossings.size;
  }

  private createLevelCrossingGate(
    id: string,
    trackId: string,
    roadEdgeId: string,
    position: THREE.Vector3,
    trackTangent: THREE.Vector3,
    roadTangent: THREE.Vector3
  ): LevelCrossingGate {
    const group = new THREE.Group();
    group.name = `LevelCrossingGate_${id}`;
    group.position.copy(position);
    // Align local +Z along road tangent, local +X across road width
    group.rotation.y = Math.atan2(roadTangent.x, roadTangent.z);
    group.userData = { type: 'level_crossing', crossingId: id, trackId, roadEdgeId };

    const redLampMatA = new THREE.MeshStandardMaterial({
      color: 0xef4444,
      emissive: new THREE.Color(0xef4444),
      emissiveIntensity: 0.05,
      roughness: 0.25,
    });
    const redLampMatB = new THREE.MeshStandardMaterial({
      color: 0xef4444,
      emissive: new THREE.Color(0xef4444),
      emissiveIntensity: 0.05,
      roughness: 0.25,
    });

    const buildGateSide = (sideSign: -1 | 1): THREE.Group => {
      const sideHolder = new THREE.Group();
      // Place gate housing 4.4m back along road & 3.6m off centerline
      sideHolder.position.set(sideSign * 3.6, 0, sideSign * 4.4);

      const post = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.14, 2.8, 8), this.navySteelMat);
      post.position.set(0, 1.4, 0);
      post.castShadow = true;
      sideHolder.add(post);

      // Signal light cross-bar with dual flashing red lamps
      const lightBar = new THREE.Mesh(new THREE.BoxGeometry(0.95, 0.14, 0.14), this.navySteelMat);
      lightBar.position.set(0, 2.45, 0);
      sideHolder.add(lightBar);

      const lampA = new THREE.Mesh(new THREE.SphereGeometry(0.13, 8, 6), redLampMatA);
      lampA.name = 'CrossingFlashLampA';
      lampA.position.set(-0.34, 2.45, sideSign * 0.1);
      const lampB = new THREE.Mesh(new THREE.SphereGeometry(0.13, 8, 6), redLampMatB);
      lampB.name = 'CrossingFlashLampB';
      lampB.position.set(0.34, 2.45, sideSign * 0.1);
      sideHolder.add(lampA, lampB);

      // Motor box + pivoting red/white striped barrier arm (upright at 0 deg, lowers to 85 deg across road)
      const motorBox = new THREE.Mesh(new THREE.BoxGeometry(0.36, 0.42, 0.36), this.viaductConcreteMat);
      motorBox.position.set(0, 0.95, 0);
      sideHolder.add(motorBox);

      const pivot = new THREE.Group();
      pivot.name = sideSign === -1 ? 'BarrierPivot_Left' : 'BarrierPivot_Right';
      pivot.position.set(0, 1.05, 0);

      // 6 alternating red & white segments forming a 4.5m vertical arm when upright (+Y)
      const segLen = 0.75;
      for (let s = 0; s < 6; s++) {
        const seg = new THREE.Mesh(
          new THREE.BoxGeometry(0.10, segLen, 0.08),
          s % 2 === 0 ? this.crossingBarrierRedMat : this.crossingBarrierWhiteMat
        );
        seg.position.set(0, (s + 0.5) * segLen, 0);
        pivot.add(seg);
      }

      sideHolder.add(pivot);
      group.add(sideHolder);
      return pivot;
    };

    const barrierPivotLeft = buildGateSide(-1);
    const barrierPivotRight = buildGateSide(1);

    return {
      id,
      trackId,
      roadEdgeId,
      position: position.clone(),
      trackTangent: trackTangent.clone(),
      roadTangent: roadTangent.clone(),
      gateAngleDeg: 0,
      isActive: false,
      isFlashOn: false,
      flashTimerS: 0,
      bellCooldownS: 0,
      barrierPivotLeft,
      barrierPivotRight,
      redLampMatA,
      redLampMatB,
      meshGroup: group,
    };
  }

  /**
   * Builds connected rail corridors (chaining tracks that share endpoints within 4m and same mode)
   * and spawns articulated 3-car Nusantara trainsets on each corridor.
   */
  public rebuildTrains(): number {
    for (const tr of this.trains) {
      this.trainsGroup.remove(tr.rootGroup);
      this.disposeObject3D(tr.rootGroup);
    }
    this.trains = [];

    if (this.tracks.size === 0) return 0;

    // Group tracks into connected chains per elevation mode (supporting both forward & reversed track orientations)
    const unvisited = new Set<string>(this.tracks.keys());
    const corridors: RailCorridorSegmentRef[][] = [];

    const getSegStart = (seg: RailCorridorSegmentRef) => {
      const tr = this.tracks.get(seg.trackId)!;
      return seg.reversed ? tr.controlPoints[tr.controlPoints.length - 1] : tr.controlPoints[0];
    };
    const getSegEnd = (seg: RailCorridorSegmentRef) => {
      const tr = this.tracks.get(seg.trackId)!;
      return seg.reversed ? tr.controlPoints[0] : tr.controlPoints[tr.controlPoints.length - 1];
    };

    while (unvisited.size > 0) {
      const seedId = unvisited.values().next().value as string;
      unvisited.delete(seedId);
      const seed = this.tracks.get(seedId)!;
      const chain: RailCorridorSegmentRef[] = [{ trackId: seedId, reversed: false }];

      let extended = true;
      while (extended) {
        extended = false;
        const headPt = getSegStart(chain[0]);
        const tailPt = getSegEnd(chain[chain.length - 1]);

        for (const candId of Array.from(unvisited)) {
          const cand = this.tracks.get(candId)!;
          if (cand.mode !== seed.mode) continue;
          const cStart = cand.controlPoints[0];
          const cEnd = cand.controlPoints[cand.controlPoints.length - 1];

          if (Math.hypot(cStart.x - tailPt.x, cStart.z - tailPt.z) <= 4.5) {
            chain.push({ trackId: candId, reversed: false });
            unvisited.delete(candId);
            extended = true;
            break;
          }
          if (Math.hypot(cEnd.x - tailPt.x, cEnd.z - tailPt.z) <= 4.5) {
            chain.push({ trackId: candId, reversed: true });
            unvisited.delete(candId);
            extended = true;
            break;
          }
          if (Math.hypot(cEnd.x - headPt.x, cEnd.z - headPt.z) <= 4.5) {
            chain.unshift({ trackId: candId, reversed: false });
            unvisited.delete(candId);
            extended = true;
            break;
          }
          if (Math.hypot(cStart.x - headPt.x, cStart.z - headPt.z) <= 4.5) {
            chain.unshift({ trackId: candId, reversed: true });
            unvisited.delete(candId);
            extended = true;
            break;
          }
        }
      }
      corridors.push(chain);
    }

    for (let cIdx = 0; cIdx < corridors.length; cIdx++) {
      const chainSegs = corridors[cIdx];
      const chainIds = chainSegs.map((s) => s.trackId);
      let totalLen = 0;
      for (const seg of chainSegs) {
        totalLen += this.tracks.get(seg.trackId)?.length ?? 0;
      }
      if (totalLen < 12.0) continue;

      const leadTrack = this.tracks.get(chainSegs[0].trackId)!;
      const trainId = `train_${this.nextTrainId++}`;
      const isLrt = leadTrack.mode === 'lrt_elevated';
      const label = isLrt
        ? `LRT Nusantara #${cIdx + 1}`
        : `KRL Commuter Nusantara #${cIdx + 1}`;

      const { rootGroup, carGroups } = this.buildArticulated3CarTrainMesh(trainId, leadTrack.mode);
      const startDist = Math.min(totalLen * 0.35, Math.max(12.0, totalLen * 0.25));

      const train: ArticulatedTrainAgent = {
        id: trainId,
        name: label,
        mode: leadTrack.mode,
        elevationM: leadTrack.elevationM,
        corridorTrackIds: chainIds,
        corridorSegments: chainSegs,
        totalLengthM: totalLen,
        distanceM: startDist,
        direction: 1,
        speedMps: isLrt ? 10.5 : 9.5,
        maxSpeedMps: isLrt ? 15.5 : 14.0,
        phase: 'cruising',
        dwellTimerS: 0,
        dwellDurationS: RAIL_STATION_DWELL_SECONDS,
        activeStationId: null,
        lastDepartedStationId: null,
        lastDepartedCooldownS: 0,
        passengersOnboard: 24 + (cIdx * 7) % 36,
        position: new THREE.Vector3(),
        headingYaw: 0,
        rootGroup,
        carGroups,
        carPositions: [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()],
      };

      this.syncTrain3CarTransforms(train);
      this.trains.push(train);
      this.trainsGroup.add(rootGroup);
    }

    this.trainsGroup.visible = this.enabled;
    return this.trains.length;
  }

  private buildArticulated3CarTrainMesh(
    trainId: string,
    mode: RailElevationMode
  ): { rootGroup: THREE.Group; carGroups: [THREE.Group, THREE.Group, THREE.Group] } {
    const rootGroup = new THREE.Group();
    rootGroup.name = `ArticulatedTrain_${trainId}`;
    rootGroup.userData = { type: 'rail_train', trainId, mode };

    const carLen = 8.4;
    const carW = 2.68;
    const carH = 3.15;

    const buildCar = (carIndex: 0 | 1 | 2): THREE.Group => {
      const car = new THREE.Group();
      car.name = `TrainCar_${trainId}_${carIndex}`;
      car.userData = { type: 'rail_train', trainId, carIndex };

      // Underframe bogie skirt
      const skirt = new THREE.Mesh(new THREE.BoxGeometry(carW * 0.94, 0.52, carLen * 0.92), this.navySteelMat);
      skirt.position.set(0, 0.44, 0);
      car.add(skirt);

      // Matte Seal Blue upper body shell
      const body = new THREE.Mesh(new THREE.BoxGeometry(carW, carH - 0.65, carLen), this.sealBlueMat);
      body.position.set(0, 0.68 + (carH - 0.65) * 0.5, 0);
      body.castShadow = true;
      body.receiveShadow = true;
      car.add(body);

      // Crimson Pink Nusantara beltline livery stripe
      const stripe = new THREE.Mesh(new THREE.BoxGeometry(carW + 0.04, 0.28, carLen + 0.02), this.crimsonAccentMat);
      stripe.position.set(0, 1.38, 0);
      car.add(stripe);

      // Continuous Navy tinted panoramic side window band + warm interior glow strip
      const winBand = new THREE.Mesh(new THREE.BoxGeometry(carW + 0.03, 0.92, carLen * 0.86), this.windowDarkMat);
      winBand.position.set(0, 2.08, 0);
      car.add(winBand);

      const cabinGlow = new THREE.Mesh(new THREE.BoxGeometry(carW - 0.14, 0.58, carLen * 0.80), this.warmCabinMat);
      cabinGlow.position.set(0, 2.06, 0);
      car.add(cabinGlow);

      // Roof HVAC pods + pantograph (Surface KRL only)
      const hvac = new THREE.Mesh(new THREE.BoxGeometry(1.55, 0.28, 3.6), this.viaductConcreteMat);
      hvac.position.set(0, carH + 0.14, 0);
      car.add(hvac);

      if (mode === 'krl_surface' && carIndex === 1) {
        const panto = new THREE.Mesh(new THREE.BoxGeometry(1.25, 0.48, 0.85), this.navySteelMat);
        panto.name = 'KrlPantograph';
        panto.position.set(0, carH + 0.45, 0);
        car.add(panto);
      }

      // Aerodynamic sloped front/rear cab nose + headlights on end cars
      if (carIndex === 0 || carIndex === 2) {
        const zSign = carIndex === 0 ? 1 : -1;
        const nose = new THREE.Mesh(new THREE.BoxGeometry(carW * 0.92, 1.85, 0.85), this.navySteelMat);
        nose.position.set(0, 1.75, zSign * (carLen * 0.5 + 0.32));
        car.add(nose);

        const headlamp = new THREE.Mesh(new THREE.BoxGeometry(1.85, 0.22, 0.12), this.warmCabinMat);
        headlamp.position.set(0, 1.15, zSign * (carLen * 0.5 + 0.76));
        car.add(headlamp);
      }

      // Flexible articulation bellows on inner car faces
      if (carIndex === 1) {
        for (const bz of [-carLen * 0.5 - 0.35, carLen * 0.5 + 0.35]) {
          const bellows = new THREE.Mesh(new THREE.BoxGeometry(carW * 0.72, 2.2, 0.7), this.navySteelMat);
          bellows.position.set(0, 1.82, bz);
          car.add(bellows);
        }
      }

      return car;
    };

    const car0 = buildCar(0);
    const car1 = buildCar(1);
    const car2 = buildCar(2);
    rootGroup.add(car0, car1, car2);

    return { rootGroup, carGroups: [car0, car1, car2] };
  }

  public sampleCorridorAtDistance(
    corridorTrackIds: string[],
    distM: number,
    corridorSegments?: RailCorridorSegmentRef[]
  ): RailCorridorSample | null {
    const segs: RailCorridorSegmentRef[] =
      corridorSegments && corridorSegments.length > 0
        ? corridorSegments
        : corridorTrackIds.map((trackId) => ({ trackId, reversed: false }));
    let remaining = Math.max(0, distM);
    for (let i = 0; i < segs.length; i++) {
      const seg = segs[i];
      const track = this.tracks.get(seg.trackId);
      if (!track) continue;
      if (remaining <= track.length || i === segs.length - 1) {
        const rawT = THREE.MathUtils.clamp(remaining / Math.max(track.length, 0.01), 0, 1);
        const localT = seg.reversed ? 1 - rawT : rawT;
        const p = sampleCubicBezier(track.controlPoints, localT);
        const tan = sampleCubicTangent(track.controlPoints, localT);
        if (seg.reversed) tan.negate();
        const wy = this.getTrackSurfaceY(track, localT);
        return {
          position: new THREE.Vector3(p.x, wy, p.z),
          tangent: tan,
          elevationM: track.elevationM,
          trackId: track.id,
          localT,
        };
      }
      remaining -= track.length;
    }
    return null;
  }

  private getStationDistanceOnCorridor(
    station: RailStation,
    corridorTrackIds: string[],
    corridorSegments?: RailCorridorSegmentRef[]
  ): number | null {
    const segs: RailCorridorSegmentRef[] =
      corridorSegments && corridorSegments.length > 0
        ? corridorSegments
        : corridorTrackIds.map((trackId) => ({ trackId, reversed: false }));
    let acc = 0;
    for (const seg of segs) {
      const track = this.tracks.get(seg.trackId);
      if (!track) continue;
      if (seg.trackId === station.trackId) {
        const effectiveT = seg.reversed ? 1 - station.t : station.t;
        return acc + effectiveT * track.length;
      }
      acc += track.length;
    }
    return null;
  }

  private syncTrain3CarTransforms(train: ArticulatedTrainAgent): void {
    // 3 cars spaced 9.15m apart along spline curve: [lead, center, rear]
    const spacingM = 9.15;
    const offsets = [spacingM * train.direction, 0, -spacingM * train.direction];

    for (let i = 0; i < 3; i++) {
      const carDist = THREE.MathUtils.clamp(train.distanceM + offsets[i], 0.5, Math.max(0.5, train.totalLengthM - 0.5));
      const samp = this.sampleCorridorAtDistance(train.corridorTrackIds, carDist, train.corridorSegments);
      if (!samp) continue;
      const carGrp = train.carGroups[i];
      carGrp.position.copy(samp.position);
      const dirX = samp.tangent.x * train.direction;
      const dirZ = samp.tangent.z * train.direction;
      const yaw = Math.atan2(dirX, dirZ);
      carGrp.rotation.set(0, yaw, 0);
      train.carPositions[i].copy(samp.position);

      if (i === 1) {
        train.position.copy(samp.position);
        train.headingYaw = yaw;
      }
    }
  }

  public update(deltaTime: number): void {
    const dt = Math.min(Math.max(deltaTime, 0), 0.1);
    if (dt <= 0) return;

    if (!this.enabled) {
      this.trainsGroup.visible = false;
      return;
    }
    this.trainsGroup.visible = true;

    // 1. Step all articulated 3-car trainsets
    for (let ti = 0; ti < this.trains.length; ti++) {
      const train = this.trains[ti];
      if (train.lastDepartedCooldownS > 0) {
        train.lastDepartedCooldownS = Math.max(0, train.lastDepartedCooldownS - dt);
      }

      if (train.phase === 'dwelling') {
        train.speedMps = 0;
        train.dwellTimerS += dt;
        if (train.dwellTimerS >= train.dwellDurationS) {
          train.phase = 'accelerating';
          train.lastDepartedStationId = train.activeStationId;
          train.lastDepartedCooldownS = 4.0;
          train.activeStationId = null;
          train.dwellTimerS = 0;
        }
        continue;
      }

      // Find nearest upcoming station along direction of travel
      let upcomingStation: { station: RailStation; distAhead: number } | null = null;
      for (const st of this.stations.values()) {
        if (st.id === train.lastDepartedStationId && train.lastDepartedCooldownS > 0) continue;
        const stDist = this.getStationDistanceOnCorridor(st, train.corridorTrackIds, train.corridorSegments);
        if (stDist === null) continue;
        const delta = (stDist - train.distanceM) * train.direction;
        if (delta >= -1.2 && delta <= 42.0) {
          if (!upcomingStation || delta < upcomingStation.distAhead) {
            upcomingStation = { station: st, distAhead: delta };
          }
        }
      }

      let targetSpeed = train.maxSpeedMps;
      if (upcomingStation) {
        if (upcomingStation.distAhead <= 1.4) {
          // Stop cleanly at station platform & dwell 5.0 seconds to board/alight commuters
          train.phase = 'dwelling';
          train.speedMps = 0;
          train.dwellTimerS = 0;
          train.dwellDurationS = RAIL_STATION_DWELL_SECONDS;
          train.activeStationId = upcomingStation.station.id;

          const alighted = Math.min(train.passengersOnboard, Math.max(2, Math.round(train.passengersOnboard * 0.35)));
          const boarded = Math.max(3, Math.min(18, upcomingStation.station.waitingPassengers + 4));
          train.passengersOnboard = Math.max(0, Math.min(180, train.passengersOnboard - alighted + boarded));
          upcomingStation.station.alightedTotal += alighted;
          upcomingStation.station.boardedTotal += boarded;
          upcomingStation.station.waitingPassengers = Math.max(2, Math.floor(Math.random() * 6) + 3);
          this.totalAlighted += alighted;
          this.totalBoarded += boarded;
          continue;
        } else {
          // Smooth braking curve into station platform
          train.phase = 'braking';
          const brakeFrac = THREE.MathUtils.clamp(upcomingStation.distAhead / 38.0, 0.08, 1.0);
          targetSpeed = Math.max(2.2, train.maxSpeedMps * Math.sqrt(brakeFrac));
        }
      } else {
        train.phase = train.speedMps < train.maxSpeedMps * 0.9 ? 'accelerating' : 'cruising';
      }

      // Smooth speed integration
      const accelRate = targetSpeed < train.speedMps ? 5.2 : 3.2;
      if (train.speedMps < targetSpeed) {
        train.speedMps = Math.min(targetSpeed, train.speedMps + accelRate * dt);
      } else {
        train.speedMps = Math.max(targetSpeed, train.speedMps - accelRate * dt);
      }

      const marginEnd = Math.min(10.0, train.totalLengthM * 0.15);
      train.distanceM += train.speedMps * dt * train.direction;
      if (train.distanceM >= train.totalLengthM - marginEnd) {
        train.distanceM = train.totalLengthM - marginEnd;
        train.direction = -1;
        train.speedMps = Math.min(train.speedMps, 2.5);
      } else if (train.distanceM <= marginEnd) {
        train.distanceM = marginEnd;
        train.direction = 1;
        train.speedMps = Math.min(train.speedMps, 2.5);
      }

      this.syncTrain3CarTransforms(train);
    }

    // 2. Update automatic Level-Crossing Gates (lower 0° -> 85° & flash red lights when Surface KRL train is within 48m)
    for (const gate of this.levelCrossings.values()) {
      let trainApproaching = false;
      for (let ti = 0; ti < this.trains.length; ti++) {
        const tr = this.trains[ti];
        if (tr.mode !== 'krl_surface' || tr.elevationM >= 3.0) continue;
        // Check all 3 car positions against crossing center
        for (let ci = 0; ci < 3; ci++) {
          const d = Math.hypot(
            tr.carPositions[ci].x - gate.position.x,
            tr.carPositions[ci].z - gate.position.z
          );
          if (d <= LEVEL_CROSSING_APPROACH_DIST_M) {
            trainApproaching = true;
            break;
          }
        }
        if (trainApproaching) break;
      }

      const wasActive = gate.isActive;
      gate.isActive = trainApproaching;
      const targetAngle = trainApproaching ? LEVEL_CROSSING_MAX_ANGLE_DEG : 0;
      const gateSpeedDegPerSec = 72.0; // Smooth ~1.2s lowering / raising
      if (gate.gateAngleDeg < targetAngle) {
        gate.gateAngleDeg = Math.min(targetAngle, gate.gateAngleDeg + gateSpeedDegPerSec * dt);
      } else if (gate.gateAngleDeg > targetAngle) {
        gate.gateAngleDeg = Math.max(targetAngle, gate.gateAngleDeg - gateSpeedDegPerSec * dt);
      }

      const rad = THREE.MathUtils.degToRad(gate.gateAngleDeg);
      // Left barrier swings clockwise (-Z), right barrier swings counter-clockwise (+Z) across roadway
      gate.barrierPivotLeft.rotation.z = -rad;
      gate.barrierPivotRight.rotation.z = rad;

      if (gate.isActive || gate.gateAngleDeg > 5) {
        gate.flashTimerS += dt;
        if (gate.flashTimerS >= 0.35) {
          gate.flashTimerS = 0;
          gate.isFlashOn = !gate.isFlashOn;
        }
        gate.redLampMatA.emissiveIntensity = gate.isFlashOn ? 2.1 : 0.12;
        gate.redLampMatB.emissiveIntensity = gate.isFlashOn ? 0.12 : 2.1;

        gate.bellCooldownS = Math.max(0, gate.bellCooldownS - dt);
        if ((!wasActive && gate.isActive) || (gate.isActive && gate.bellCooldownS <= 0)) {
          gate.bellCooldownS = 1.6;
          proceduralAudio.playLevelCrossingBell();
        }
      } else {
        gate.isFlashOn = false;
        gate.flashTimerS = 0;
        gate.redLampMatA.emissiveIntensity = 0.05;
        gate.redLampMatB.emissiveIntensity = 0.05;
      }
    }
  }

  /**
   * Queried by AmbientTrafficSystem & BrtTransitManager: returns true if a ground vehicle
   * at (x, z) heading (dirX, dirZ) must stop for a lowered/active Surface KRL level-crossing gate.
   */
  public isVehicleBlockedByLevelCrossing(
    x: number,
    z: number,
    dirX: number,
    dirZ: number,
    stopBufferM: number = 11.5
  ): boolean {
    if (!this.enabled || this.levelCrossings.size === 0) return false;
    for (const gate of this.levelCrossings.values()) {
      if (!gate.isActive && gate.gateAngleDeg < 22) continue;
      const dx = gate.position.x - x;
      const dz = gate.position.z - z;
      const dist = Math.hypot(dx, dz);
      if (dist < 2.2 || dist > stopBufferM) continue;
      const dot = (dx * dirX + dz * dirZ) / Math.max(dist, 1e-4);
      if (dot > 0.45) {
        return true;
      }
    }
    return false;
  }

  /**
   * Locates the nearest boardable train (directly or via a nearby Nusantara station) for [F] Ride/Follow.
   */
  public findNearestBoardableTrain(
    playerPos: THREE.Vector3,
    maxRadiusM: number = 22.0
  ): { train: ArticulatedTrainAgent; station: RailStation | null; distance: number } | null {
    if (!this.enabled || this.trains.length === 0) return null;

    let bestTrain: ArticulatedTrainAgent | null = null;
    let bestStation: RailStation | null = null;
    let bestDist = maxRadiusM;

    // 1. Direct proximity to any train car
    for (const tr of this.trains) {
      for (const cp of tr.carPositions) {
        const d = Math.hypot(cp.x - playerPos.x, cp.z - playerPos.z);
        if (d < bestDist) {
          bestDist = d;
          bestTrain = tr;
          bestStation = tr.activeStationId ? this.stations.get(tr.activeStationId) ?? null : null;
        }
      }
    }

    // 2. Proximity to any station platform (allows boarding/following the corridor's train from the station)
    for (const st of this.stations.values()) {
      const d = Math.hypot(st.position.x - playerPos.x, st.position.z - playerPos.z);
      if (d < bestDist) {
        const corridorTrain = this.trains.find((tr) => tr.corridorTrackIds.includes(st.trackId));
        if (corridorTrain) {
          bestDist = d;
          bestTrain = corridorTrain;
          bestStation = st;
        }
      }
    }

    if (!bestTrain) return null;
    return { train: bestTrain, station: bestStation, distance: bestDist };
  }

  public getTrainById(trainId: string): ArticulatedTrainAgent | null {
    return this.trains.find((t) => t.id === trainId) ?? null;
  }

  public getTrainCameraPose(
    trainId: string,
    viewMode: 'cabin' | 'chase' = 'cabin'
  ): {
    position: THREE.Vector3;
    lookAt: THREE.Vector3;
    headingYaw: number;
    speedKmh: number;
    phase: TrainPhase;
    trainName: string;
    stationName: string | null;
  } | null {
    const tr = this.getTrainById(trainId);
    if (!tr) return null;
    const leadPos = tr.carPositions[0];
    const fwdX = Math.sin(tr.headingYaw);
    const fwdZ = Math.cos(tr.headingYaw);

    const camPos =
      viewMode === 'cabin'
        ? new THREE.Vector3(leadPos.x + fwdX * 5.05, leadPos.y + 2.35, leadPos.z + fwdZ * 5.05)
        : new THREE.Vector3(leadPos.x - fwdX * 14.0, leadPos.y + 6.5, leadPos.z - fwdZ * 14.0);
    const lookAt = new THREE.Vector3(
      leadPos.x + fwdX * 28.0,
      leadPos.y + 1.9,
      leadPos.z + fwdZ * 28.0
    );

    const activeStation = tr.activeStationId ? this.stations.get(tr.activeStationId) : null;
    return {
      position: camPos,
      lookAt,
      headingYaw: tr.headingYaw,
      speedKmh: Math.round(tr.speedMps * 3.6),
      phase: tr.phase,
      trainName: tr.name,
      stationName: activeStation?.name ?? null,
    };
  }

  /**
   * Computes a safe disembark point onto the active/nearest station platform (or safe ground beside the track).
   */
  public getSafeDisembarkPosition(trainId: string): THREE.Vector3 {
    const tr = this.getTrainById(trainId);
    if (!tr) return new THREE.Vector3(0, 1.65, 0);

    // 1. Active station where train is dwelling
    if (tr.activeStationId) {
      const st = this.stations.get(tr.activeStationId);
      if (st) {
        const rightX = Math.cos(st.headingYaw);
        const rightZ = -Math.sin(st.headingYaw);
        return new THREE.Vector3(
          st.position.x + rightX * 2.75,
          st.position.y + 0.96,
          st.position.z + rightZ * 2.75
        );
      }
    }

    // 2. Nearest station on this corridor within 35m
    let nearestSt: RailStation | null = null;
    let nearestD = 35.0;
    for (const st of this.stations.values()) {
      const d = Math.hypot(st.position.x - tr.position.x, st.position.z - tr.position.z);
      if (d < nearestD) {
        nearestD = d;
        nearestSt = st;
      }
    }
    if (nearestSt) {
      const rightX = Math.cos(nearestSt.headingYaw);
      const rightZ = -Math.sin(nearestSt.headingYaw);
      return new THREE.Vector3(
        nearestSt.position.x + rightX * 2.75,
        nearestSt.position.y + 0.96,
        nearestSt.position.z + rightZ * 2.75
      );
    }

    // 3. Mid-span safe ground beside track (offset 5.5m laterally)
    const sideX = Math.cos(tr.headingYaw);
    const sideZ = -Math.sin(tr.headingYaw);
    const wx = tr.position.x + sideX * 5.5;
    const wz = tr.position.z + sideZ * 5.5;
    const groundY = this.sampleGroundY(wx, wz);
    return new THREE.Vector3(wx, groundY, wz);
  }

  public getSnapshot(): RailTransitSnapshot {
    let krlCount = 0;
    let lrtCount = 0;
    for (const tr of this.tracks.values()) {
      if (tr.mode === 'lrt_elevated') lrtCount++;
      else krlCount++;
    }
    let activeCrossings = 0;
    for (const g of this.levelCrossings.values()) {
      if (g.isActive || g.gateAngleDeg > 15) activeCrossings++;
    }
    let onboard = 0;
    for (const t of this.trains) onboard += t.passengersOnboard;

    return {
      enabled: this.enabled,
      trackCount: this.tracks.size,
      krlTrackCount: krlCount,
      lrtTrackCount: lrtCount,
      stationCount: this.stations.size,
      levelCrossingCount: this.levelCrossings.size,
      activeCrossingCount: activeCrossings,
      trainCount: this.enabled ? this.trains.length : 0,
      totalPassengersOnboard: onboard,
      totalBoarded: this.totalBoarded,
      totalAlighted: this.totalAlighted,
    };
  }

  public serialize(): SerializedRailNetwork {
    const tracks: SerializedRailTrack[] = [];
    for (const tr of this.tracks.values()) {
      tracks.push({
        id: tr.id,
        mode: tr.mode,
        elevationM: tr.elevationM,
        controlPoints: tr.controlPoints.map((cp) => [
          Math.round(cp.x * 1000) / 1000,
          Math.round(cp.y * 1000) / 1000,
          Math.round(cp.z * 1000) / 1000,
        ]),
        length: Math.round(tr.length * 1000) / 1000,
      });
    }

    const stations: SerializedRailStation[] = [];
    for (const st of this.stations.values()) {
      stations.push({
        id: st.id,
        name: st.name,
        trackId: st.trackId,
        t: st.t,
        mode: st.mode,
        elevationM: st.elevationM,
        position: [
          Math.round(st.position.x * 1000) / 1000,
          Math.round(st.position.y * 1000) / 1000,
          Math.round(st.position.z * 1000) / 1000,
        ],
        headingYaw: st.headingYaw,
      });
    }

    return { tracks, stations };
  }

  public deserialize(data: SerializedRailNetwork | undefined | null, roadManagerOverride?: RoadManager | null): void {
    this.clearAll();
    if (!data) return;

    if (Array.isArray(data.tracks)) {
      let maxTrackNum = 0;
      for (const t of data.tracks) {
        if (!Array.isArray(t.controlPoints) || t.controlPoints.length < 2) continue;
        const mTrack = /^rail_track_(\d+)$/.exec(t.id);
        if (mTrack) maxTrackNum = Math.max(maxTrackNum, Number(mTrack[1]));
        const cps = t.controlPoints.map((c) => new THREE.Vector3(c[0], c[1], c[2]));
        const p0 = cps[0];
        const p3 = cps[cps.length - 1];
        const fourCps =
          cps.length === 4
            ? cps
            : [
                p0.clone(),
                new THREE.Vector3().lerpVectors(p0, p3, 0.33),
                new THREE.Vector3().lerpVectors(p0, p3, 0.67),
                p3.clone(),
              ];
        const mode: RailElevationMode = t.mode === 'lrt_elevated' || t.elevationM >= 3.5 ? 'lrt_elevated' : 'krl_surface';
        const track: RailTrackSegment = {
          id: t.id,
          mode,
          elevationM: mode === 'lrt_elevated' ? LRT_ELEVATED_ELEVATION_M : KRL_SURFACE_ELEVATION_M,
          controlPoints: fourCps,
          length: t.length || computeBezierLength(fourCps, 24),
          meshGroup: new THREE.Group(),
        };
        track.meshGroup = this.buildTrackMeshGroup(track);
        this.tracks.set(track.id, track);
        this.tracksGroup.add(track.meshGroup);
      }
      this.nextTrackId = Math.max(this.nextTrackId, maxTrackNum + 1);
    }

    if (Array.isArray(data.stations)) {
      let maxStationNum = 0;
      for (const s of data.stations) {
        const track = this.tracks.get(s.trackId);
        if (!track) continue;
        const mSt = /^rail_station_(\d+)$/.exec(s.id);
        if (mSt) maxStationNum = Math.max(maxStationNum, Number(mSt[1]));
        const station: RailStation = {
          id: s.id,
          name: s.name || 'Stasiun Nusantara',
          trackId: s.trackId,
          t: THREE.MathUtils.clamp(s.t ?? 0.5, 0.08, 0.92),
          mode: track.mode,
          elevationM: track.elevationM,
          position: new THREE.Vector3(s.position[0], s.position[1], s.position[2]),
          headingYaw: s.headingYaw ?? 0,
          waitingPassengers: 8,
          boardedTotal: 0,
          alightedTotal: 0,
          meshGroup: new THREE.Group(),
        };
        station.meshGroup = this.buildNusantaraStationMesh(station);
        this.stations.set(station.id, station);
        this.stationsGroup.add(station.meshGroup);
      }
      this.nextStationId = Math.max(this.nextStationId, maxStationNum + 1);
    }

    this.rebuildLevelCrossings(roadManagerOverride);
    this.rebuildTrains();
    this.onRailChanged?.();
  }

  public clearAll(): void {
    for (const tr of this.tracks.values()) {
      this.tracksGroup.remove(tr.meshGroup);
      this.disposeObject3D(tr.meshGroup);
    }
    for (const st of this.stations.values()) {
      this.stationsGroup.remove(st.meshGroup);
      this.disposeObject3D(st.meshGroup);
    }
    for (const g of this.levelCrossings.values()) {
      this.crossingsGroup.remove(g.meshGroup);
      this.disposeObject3D(g.meshGroup);
      g.redLampMatA.dispose();
      g.redLampMatB.dispose();
    }
    for (const tr of this.trains) {
      this.trainsGroup.remove(tr.rootGroup);
      this.disposeObject3D(tr.rootGroup);
    }
    this.tracks.clear();
    this.stations.clear();
    this.levelCrossings.clear();
    this.trains = [];
  }

  private disposeObject3D(obj: THREE.Object3D): void {
    obj.traverse((child) => {
      if ((child as THREE.Mesh).isMesh) {
        (child as THREE.Mesh).geometry?.dispose();
      }
    });
  }

  public dispose(): void {
    this.clearAll();
    this.ballastMat.dispose();
    this.sleeperMat.dispose();
    this.railSteelMat.dispose();
    this.viaductConcreteMat.dispose();
    this.navySteelMat.dispose();
    this.sealBlueMat.dispose();
    this.crimsonAccentMat.dispose();
    this.windowDarkMat.dispose();
    this.glassCanopyMat.dispose();
    this.warmCabinMat.dispose();
    this.crossingBarrierWhiteMat.dispose();
    this.crossingBarrierRedMat.dispose();
    if (this.rootGroup.parent) {
      this.rootGroup.parent.remove(this.rootGroup);
    }
  }
}
