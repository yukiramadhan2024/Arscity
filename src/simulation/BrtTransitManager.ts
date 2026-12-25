import * as THREE from 'three';
import type { Terrain } from '../world/Terrain';
import type { RoadManager } from '../roads/RoadManager';
import { ROAD_PROFILES } from '../roads/RoadTypes';
import type {
  TransitWalkabilitySystem,
  TransitStopInfo,
  TransitWalkabilityReport,
} from './TransitWalkabilitySystem';
import {
  AmbientTrafficSystem,
} from './AmbientTrafficSystem';
import type { AmbientPedestrianSystem } from './AmbientPedestrianSystem';
import {
  createStandaloneVehicleVisual,
  type VehicleVisualHandle,
} from './DrivableVehicleController';
import { blenderAssetManager } from '../assets/BlenderAssetManager';

export const BRT_CAR_REDUCTION_RADIUS_M = 250.0;
export const BRT_MAX_CAR_REDUCTION_RATIO = 0.25;
export const BRT_MIN_DWELL_SECONDS = 4.0;
export const BRT_MAX_DWELL_SECONDS = 5.0;
export const BRT_BUS_CAPACITY = 32;
export const BRT_TRANS_NUSANTARA_LIVERY = {
  bodyHex: 0xd3effa,     // Matte Seal Blue upper livery
  skirtHex: 0x0a2e5b,    // Deep Navy structural skirt
  stripeHex: 0xfc8296,   // Crimson Pink Trans-Nusantara BRT corridor band
  routeLedHex: 0xffe49c, // Warm amber route display
} as const;

export type BrtBusPhase = 'cruising' | 'approaching' | 'dwelling' | 'departing';

export interface BrtStopRuntimeState {
  stop: TransitStopInfo;
  corridorT: number;
  waitingPassengers: number;
  boardedTotal: number;
  alightedTotal: number;
  lastServedBusId: string | null;
}

export interface BrtBusAgent {
  id: string;
  lineName: string;
  corridorT: number; // 0..1 along route curve
  direction: 1 | -1;
  speedMps: number;
  maxSpeedMps: number;
  phase: BrtBusPhase;
  dwellTimerS: number;
  dwellDurationS: number;
  activeStopId: string | null;
  lastDepartedStopId: string | null;
  lastDepartedCooldownS: number;
  passengersOnboard: number;
  boardedThisStop: number;
  alightedThisStop: number;
  position: THREE.Vector3;
  headingYaw: number;
  pitch: number;
  usingGlbModel: boolean;
  visual: VehicleVisualHandle;
  liveryGroup: THREE.Group;
}

export interface BrtBusSnapshot {
  id: string;
  lineName: string;
  phase: BrtBusPhase;
  corridorT: number;
  speedMps: number;
  dwellRemainingS: number;
  dwellDurationS: number;
  activeStopId: string | null;
  passengersOnboard: number;
  position: { x: number; y: number; z: number };
  usingGlbModel: boolean;
}

export interface BrtTransitSnapshot {
  enabled: boolean;
  activeBusCount: number;
  stopCount: number;
  autoStopCount: number;
  manualStopCount: number;
  routeLengthM: number;
  totalPassengersOnboard: number;
  totalBoarded: number;
  totalAlighted: number;
  totalWaitingAtHalte: number;
  privateCarReductionPct: number;
  dwellingBusCount: number;
  buses: BrtBusSnapshot[];
}

export interface BrtReductionEvaluation {
  coveredCorridorRatio: number; // 0..1
  reductionRatio: number;       // 0..0.25
  reductionPct: number;         // 0..25
}

/**
 * Pure helper evaluating private car density reduction from active BRT Halte stops.
 * Each vehicular corridor midpoint within 250m of any active Halte contributes toward
 * up to 25% private car density reduction.
 */
export function computeBrtPrivateCarReduction(
  stops: ReadonlyArray<{ x: number; z: number }>,
  corridorPoints: ReadonlyArray<{ x: number; z: number }>,
  enabled: boolean
): BrtReductionEvaluation {
  if (!enabled || stops.length === 0 || corridorPoints.length === 0) {
    return { coveredCorridorRatio: 0, reductionRatio: 0, reductionPct: 0 };
  }
  const radiusSq = BRT_CAR_REDUCTION_RADIUS_M * BRT_CAR_REDUCTION_RADIUS_M;
  let covered = 0;
  for (let i = 0; i < corridorPoints.length; i++) {
    const cp = corridorPoints[i];
    let nearHalte = false;
    for (let j = 0; j < stops.length; j++) {
      const dx = cp.x - stops[j].x;
      const dz = cp.z - stops[j].z;
      if (dx * dx + dz * dz <= radiusSq) {
        nearHalte = true;
        break;
      }
    }
    if (nearHalte) covered++;
  }
  const coveredRatio = covered / corridorPoints.length;
  const reductionRatio = Math.min(
    BRT_MAX_CAR_REDUCTION_RATIO,
    Math.max(0, coveredRatio * BRT_MAX_CAR_REDUCTION_RATIO)
  );
  return {
    coveredCorridorRatio: coveredRatio,
    reductionRatio,
    reductionPct: Math.round(reductionRatio * 100),
  };
}

/**
 * Returns 0.25 (25% reduction) if (x, z) is within 250m of an active Halte stop, else 0.
 */
export function getLocalBrtCarSuppressionAt(
  x: number,
  z: number,
  stops: ReadonlyArray<{ x: number; z: number }>,
  enabled: boolean
): number {
  if (!enabled || stops.length === 0) return 0;
  const rSq = BRT_CAR_REDUCTION_RADIUS_M * BRT_CAR_REDUCTION_RADIUS_M;
  for (let i = 0; i < stops.length; i++) {
    const dx = x - stops[i].x;
    const dz = z - stops[i].z;
    if (dx * dx + dz * dz <= rSq) {
      return BRT_MAX_CAR_REDUCTION_RATIO;
    }
  }
  return 0;
}

/**
 * BrtTransitManager — Arscity v8.0 Gate 5 (BRT Trans-Nusantara Active Public Transit)
 *
 * Manages animated BRT Trans-Nusantara buses (`shuttle.glb` with Seal Blue / Navy / Crimson Pink
 * livery), deterministic 4–5 second Halte dwell stops, NPC passenger boarding/alighting, and
 * real-time up-to-25% private car density reduction within 250m of active Halte stops.
 */
export class BrtTransitManager {
  private scene: THREE.Scene;
  public readonly rootGroup: THREE.Group;
  public enabled: boolean = true;

  public buses: BrtBusAgent[] = [];
  public stopStates: BrtStopRuntimeState[] = [];
  private routeCurve: THREE.CatmullRomCurve3 | null = null;
  private routeLengthM: number = 0;
  private corridorCruiseLaneOffset: number = 2.35;
  private corridorDwellLaneOffset: number = 3.2;
  private autoStopCount: number = 0;
  private manualStopCount: number = 0;
  private terrain: Terrain | null = null;
  private roadManager: RoadManager | null = null;
  private trafficSystem: AmbientTrafficSystem | null = null;
  private pedestrianSystem: AmbientPedestrianSystem | null = null;
  private signalRedQuery: ((x: number, z: number, dirX: number, dirZ: number) => boolean) | null = null;
  private carFreePaused: boolean = false;

  public totalBoarded: number = 0;
  public totalAlighted: number = 0;
  public privateCarReductionPct: number = 0;

  private waitingAccumS: number = 0;
  private readonly _tmpPos = new THREE.Vector3();
  private readonly _tmpBack = new THREE.Vector3();
  private readonly _tmpAhead = new THREE.Vector3();
  private readonly _tmpLeft = new THREE.Vector3();

  constructor(scene: THREE.Scene) {
    this.scene = scene;
    this.rootGroup = new THREE.Group();
    this.rootGroup.name = 'BrtTransNusantaraFleetGroup';
    this.scene.add(this.rootGroup);
  }

  public setTrafficSignalQuery(
    query: ((x: number, z: number, dirX: number, dirZ: number) => boolean) | null
  ): void {
    this.signalRedQuery = query;
  }

  public setCarFreeCorridorPaused(paused: boolean): void {
    this.carFreePaused = paused;
    this.rootGroup.visible = this.enabled && !this.carFreePaused;
  }

  public setEnabled(
    enabled: boolean,
    transitSystem?: TransitWalkabilitySystem | null,
    roadManager?: RoadManager | null
  ): void {
    this.enabled = enabled;
    this.rootGroup.visible = enabled && !this.carFreePaused;
    if (transitSystem) {
      transitSystem.setSheltersAlwaysVisible(enabled && this.stopStates.length > 0);
    }
    this.syncCarReductionToTraffic(roadManager);
    this.syncStopsToPedestrians();
  }

  /**
   * Hot-swaps BRT bus meshes in-place when async `shuttle.glb` finishes loading,
   * preserving bus route positions, dwell timers, and passenger counts.
   */
  public refreshVehicleVisuals(): boolean {
    if (this.buses.length === 0) return false;
    const hasGlb = blenderAssetManager.getCachedSlot('vehicles', 'shuttle') !== null;
    let upgraded = false;
    for (let i = 0; i < this.buses.length; i++) {
      const bus = this.buses[i];
      if (bus.usingGlbModel === hasGlb) continue;
      // Dispose old visual cleanly
      const disposedGeos = new Set<THREE.BufferGeometry>();
      const disposedMats = new Set<THREE.Material>();
      bus.liveryGroup.traverse((obj) => {
        if ((obj as THREE.Mesh).isMesh) {
          const m = obj as THREE.Mesh;
          if (m.geometry && !disposedGeos.has(m.geometry)) {
            disposedGeos.add(m.geometry);
            m.geometry.dispose();
          }
          const mats = Array.isArray(m.material) ? m.material : [m.material];
          for (const mat of mats) {
            if (mat && !disposedMats.has(mat)) {
              disposedMats.add(mat);
              mat.dispose();
            }
          }
        }
      });
      if (bus.visual.root.parent) {
        bus.visual.root.parent.remove(bus.visual.root);
      }
      bus.visual.dispose();

      const next = this.buildTransNusantaraBusVisual(i);
      bus.visual = next.visual;
      bus.liveryGroup = next.liveryGroup;
      bus.usingGlbModel = next.usingGlbModel;
      this.positionBusOnCurve(bus);
      this.rootGroup.add(bus.visual.root);
      upgraded = true;
    }
    return upgraded;
  }

  private buildTransNusantaraBusVisual(busIndex: number): {
    visual: VehicleVisualHandle;
    liveryGroup: THREE.Group;
    usingGlbModel: boolean;
  } {
    const visual = createStandaloneVehicleVisual('shuttle', BRT_TRANS_NUSANTARA_LIVERY.bodyHex);
    visual.root.name = `BrtTransNusantaraBus_${busIndex + 1}`;
    const usingGlbModel = blenderAssetManager.getCachedSlot('vehicles', 'shuttle') !== null;

    // Apply Matte Pastel Trans-Nusantara livery accents (Navy skirt + Crimson Pink corridor stripe + route LED)
    const liveryGroup = new THREE.Group();
    liveryGroup.name = 'TransNusantaraLiveryOverlay';

    const stripeMat = new THREE.MeshStandardMaterial({
      color: BRT_TRANS_NUSANTARA_LIVERY.stripeHex,
      roughness: 0.45,
      metalness: 0.08,
    });
    const navyMat = new THREE.MeshStandardMaterial({
      color: BRT_TRANS_NUSANTARA_LIVERY.skirtHex,
      roughness: 0.55,
      metalness: 0.12,
    });
    const ledMat = new THREE.MeshStandardMaterial({
      color: BRT_TRANS_NUSANTARA_LIVERY.routeLedHex,
      emissive: new THREE.Color(BRT_TRANS_NUSANTARA_LIVERY.routeLedHex),
      emissiveIntensity: 0.75,
      roughness: 0.35,
    });

    // Side Crimson Pink BRT stripes (left & right along chassis)
    const sideStripeGeo = new THREE.BoxGeometry(0.05, 0.24, 5.4);
    for (const sx of [-1.07, 1.07]) {
      const stripe = new THREE.Mesh(sideStripeGeo, stripeMat);
      stripe.position.set(sx, 1.18, 0.0);
      liveryGroup.add(stripe);
    }

    // Navy roof-top HVAC fairing & Trans-Nusantara header pod
    const roofPod = new THREE.Mesh(new THREE.BoxGeometry(1.55, 0.22, 2.8), navyMat);
    roofPod.position.set(0, 2.72, -0.35);
    liveryGroup.add(roofPod);

    // Front destination LED bar ("KORIDOR 1 TRANS-NUSANTARA")
    const frontSign = new THREE.Mesh(new THREE.BoxGeometry(1.32, 0.22, 0.06), ledMat);
    frontSign.position.set(0, 2.34, 3.12);
    liveryGroup.add(frontSign);

    // Rear crimson corridor tail band
    const rearStripe = new THREE.Mesh(new THREE.BoxGeometry(1.96, 0.22, 0.05), stripeMat);
    rearStripe.position.set(0, 1.18, -3.14);
    liveryGroup.add(rearStripe);

    visual.chassisPivot.add(liveryGroup);
    return { visual, liveryGroup, usingGlbModel };
  }

  private clearBuses(): void {
    for (const bus of this.buses) {
      bus.liveryGroup.traverse((obj) => {
        if ((obj as THREE.Mesh).isMesh) {
          const m = obj as THREE.Mesh;
          m.geometry?.dispose();
          if (Array.isArray(m.material)) {
            m.material.forEach((mat) => mat.dispose());
          } else {
            m.material?.dispose();
          }
        }
      });
      if (bus.visual.root.parent) {
        bus.visual.root.parent.remove(bus.visual.root);
      }
      bus.visual.dispose();
    }
    this.buses = [];
  }

  public rebuildFromTransitSystem(
    transitSystem: TransitWalkabilitySystem | null | undefined,
    roadManager?: RoadManager | null,
    terrain?: Terrain | null,
    trafficSystem?: AmbientTrafficSystem | null,
    pedestrianSystem?: AmbientPedestrianSystem | null
  ): BrtTransitSnapshot {
    this.clearBuses();
    this.terrain = terrain ?? this.terrain;
    if (roadManager !== undefined) this.roadManager = roadManager;
    if (trafficSystem !== undefined) this.trafficSystem = trafficSystem;
    if (pedestrianSystem !== undefined) this.pedestrianSystem = pedestrianSystem;

    const report: TransitWalkabilityReport | null = transitSystem?.getReport() ?? null;
    const routePoints = report?.routePoints ?? transitSystem?.getRoutePoints() ?? [];
    const stops = report?.stops ?? [];
    this.autoStopCount = report?.autoStopCount ?? 0;
    this.manualStopCount = report?.manualStopCount ?? 0;
    this.routeLengthM = report?.routeLengthM ?? 0;

    if (routePoints.length < 2 || stops.length === 0) {
      this.routeCurve = null;
      this.stopStates = stops.map((s, idx) => ({
        stop: s,
        corridorT: s.corridorT ?? (stops.length > 1 ? idx / (stops.length - 1) : 0.5),
        waitingPassengers: 4 + (idx % 4) * 2,
        boardedTotal: 0,
        alightedTotal: 0,
        lastServedBusId: null,
      }));
      this.syncCarReductionToTraffic(roadManager);
      this.syncStopsToPedestrians();
      return this.getSnapshot();
    }

    this.routeCurve = new THREE.CatmullRomCurve3(routePoints);
    if (this.routeLengthM <= 0) {
      this.routeLengthM = Math.round(this.routeCurve.getLength());
    }

    // Compute median-cleared asphalt lane offset for the BRT corridor (never overlapping central boulevard medians!)
    this.corridorCruiseLaneOffset = 2.35;
    this.corridorDwellLaneOffset = 3.2;
    if (roadManager?.graph?.edges) {
      let maxMedianCruise = 2.35;
      let maxMedianDwell = 3.2;
      for (const edge of roadManager.graph.edges.values()) {
        if (edge.type !== 'arterial' && edge.type !== 'collector') continue;
        const prof = { ...ROAD_PROFILES[edge.type], ...edge.customProfile };
        if (prof.hasMedian && prof.medianWidth > 0) {
          const halfW = (prof.width || 26) * 0.5;
          const medianHalf = Math.min(prof.medianWidth, halfW * 0.45) * 0.5;
          const cruise = Math.min(halfW - 2.6, Math.max(medianHalf + 2.4, (prof.width || 26) * 0.16));
          const dwell = Math.min(halfW - 1.65, cruise + 1.65);
          if (cruise > maxMedianCruise) maxMedianCruise = cruise;
          if (dwell > maxMedianDwell) maxMedianDwell = dwell;
        }
      }
      this.corridorCruiseLaneOffset = maxMedianCruise;
      this.corridorDwellLaneOffset = maxMedianDwell;
    }

    this.stopStates = stops
      .map((s, idx) => ({
        stop: s,
        corridorT: THREE.MathUtils.clamp(
          s.corridorT ?? (stops.length > 1 ? 0.08 + (idx / (stops.length - 1)) * 0.84 : 0.5),
          0.04,
          0.96
        ),
        waitingPassengers: 5 + ((idx * 3 + 2) % 7),
        boardedTotal: 0,
        alightedTotal: 0,
        lastServedBusId: null,
      }))
      .sort((a, b) => a.corridorT - b.corridorT);

    // Keep physical Halte shelters visible when BRT Trans-Nusantara is active
    if (transitSystem) {
      transitSystem.setSheltersAlwaysVisible(this.enabled && this.stopStates.length > 0);
    }

    // Spawn 1..4 animated BRT Trans-Nusantara buses spaced evenly along the route
    const busCount = Math.max(1, Math.min(4, Math.ceil(this.routeLengthM / 180)));
    for (let i = 0; i < busCount; i++) {
      const { visual, liveryGroup, usingGlbModel } = this.buildTransNusantaraBusVisual(i);
      const startT = busCount === 1 ? 0.06 : 0.06 + (i / busCount) * 0.86;
      const direction: 1 | -1 = i % 2 === 0 ? 1 : -1;
      // Deterministic dwell duration strictly in [4.0, 5.0] seconds
      const dwellDurationS = Number((4.2 + (i % 3) * 0.35).toFixed(2));
      const bus: BrtBusAgent = {
        id: `brt_bus_${i + 1}`,
        lineName: 'Koridor 1 Trans-Nusantara',
        corridorT: THREE.MathUtils.clamp(startT, 0.03, 0.97),
        direction,
        speedMps: 8.5,
        maxSpeedMps: 10.5,
        phase: 'cruising',
        dwellTimerS: 0,
        dwellDurationS,
        activeStopId: null,
        lastDepartedStopId: null,
        lastDepartedCooldownS: 0,
        passengersOnboard: 8 + (i * 5) % 14,
        boardedThisStop: 0,
        alightedThisStop: 0,
        position: new THREE.Vector3(),
        headingYaw: 0,
        pitch: 0,
        usingGlbModel,
        visual,
        liveryGroup,
      };
      this.positionBusOnCurve(bus);
      this.rootGroup.add(bus.visual.root);
      this.buses.push(bus);
    }

    this.rootGroup.visible = this.enabled && !this.carFreePaused;
    this.syncCarReductionToTraffic(roadManager);
    this.syncStopsToPedestrians();
    return this.getSnapshot();
  }

  private syncCarReductionToTraffic(roadManager?: RoadManager | null): void {
    const stopCoords = this.stopStates.map((s) => ({
      x: s.stop.position.x,
      z: s.stop.position.z,
    }));

    if (this.trafficSystem) {
      this.privateCarReductionPct = this.trafficSystem.setBrtTransitStops(
        stopCoords,
        this.enabled && stopCoords.length > 0
      );
      return;
    }

    // Fallback evaluation when trafficSystem isn't attached (e.g., standalone unit test)
    const roadMids: Array<{ x: number; z: number }> = [];
    if (roadManager?.graph) {
      for (const edge of roadManager.graph.edges.values()) {
        if (edge.type === 'pedestrian' || !edge.controlPoints || edge.controlPoints.length < 2) continue;
        const mid = roadManager.graph.sampleBezier(edge.controlPoints, 0.5);
        roadMids.push({ x: mid.x, z: mid.z });
      }
    }
    const evalRes = computeBrtPrivateCarReduction(
      stopCoords,
      roadMids.length > 0 ? roadMids : stopCoords,
      this.enabled
    );
    this.privateCarReductionPct = evalRes.reductionPct;
  }

  private syncStopsToPedestrians(): void {
    if (!this.pedestrianSystem) return;
    if (!this.enabled || this.stopStates.length === 0) {
      this.pedestrianSystem.setBrtHalteStops([]);
      return;
    }
    this.pedestrianSystem.setBrtHalteStops(
      this.stopStates.map((st) => ({
        id: st.stop.id,
        position: st.stop.position.clone(),
        yaw: st.stop.yaw,
      }))
    );
  }

  private positionBusOnCurve(bus: BrtBusAgent): void {
    if (!this.routeCurve) return;
    const t = THREE.MathUtils.clamp(bus.corridorT, 0.005, 0.995);
    const dtSample = Math.min(0.018, 1.5 / Math.max(this.routeLengthM, 10));
    const tBack = THREE.MathUtils.clamp(t - dtSample * bus.direction, 0, 1);
    const tAhead = THREE.MathUtils.clamp(t + dtSample * bus.direction, 0, 1);

    this.routeCurve.getPoint(t, this._tmpPos);
    this.routeCurve.getPoint(tBack, this._tmpBack);
    this.routeCurve.getPoint(tAhead, this._tmpAhead);

    const dx = this._tmpAhead.x - this._tmpBack.x;
    const dz = this._tmpAhead.z - this._tmpBack.z;
    const hLen = Math.hypot(dx, dz) || 1;
    const dirX = dx / hLen;
    const dirZ = dz / hLen;

    // Indonesian Left-Hand Traffic lane offset (strictly clear of boulevard center median & strictly inside local asphalt width)
    let laneOffset = bus.phase === 'dwelling' ? this.corridorDwellLaneOffset : this.corridorCruiseLaneOffset;
    if (this.roadManager && typeof this.roadManager.getNearestRoadSample === 'function') {
      const localSample = this.roadManager.getNearestRoadSample(new THREE.Vector2(this._tmpPos.x, this._tmpPos.z));
      if (localSample?.edge) {
        const prof = { ...ROAD_PROFILES[localSample.edge.type], ...localSample.edge.customProfile };
        const halfW = (prof.width || 16) * 0.5;
        const hasMedian = !!(prof.hasMedian && prof.medianWidth > 0);
        const medianHalf = hasMedian ? Math.min(prof.medianWidth, halfW * 0.45) * 0.5 : 0;
        const localCruise = hasMedian
          ? Math.min(halfW - 2.6, Math.max(medianHalf + 2.4, (prof.width || 26) * 0.16))
          : Math.max(1.35, Math.min(halfW - 1.5, (prof.width || 16) * 0.25));
        const localDwell = Math.min(halfW - 1.45, localCruise + 1.65);
        laneOffset = bus.phase === 'dwelling' ? Math.max(localCruise, localDwell) : localCruise;
      }
    }
    const left = AmbientTrafficSystem.computeLeftHandNormal(dirX, dirZ, this._tmpLeft);
    const wx = this._tmpPos.x + left.x * laneOffset;
    const wz = this._tmpPos.z + left.z * laneOffset;
    const sampleBusAsphaltY = (x: number, z: number, fallback: number): number => {
      if (!this.terrain) return Math.max(0.06, fallback);
      if (typeof this.terrain.getExactGroundSupportY === 'function') {
        return this.terrain.getExactGroundSupportY(x, z, 'asphalt');
      }
      return Math.max(0.06, this.terrain.getHeightAt(x, z) + 0.10);
    };
    const wy = sampleBusAsphaltY(wx, wz, this._tmpPos.y);
    const yBack = sampleBusAsphaltY(this._tmpBack.x + left.x * laneOffset, this._tmpBack.z + left.z * laneOffset, this._tmpBack.y);
    const yAhead = sampleBusAsphaltY(this._tmpAhead.x + left.x * laneOffset, this._tmpAhead.z + left.z * laneOffset, this._tmpAhead.y);
    const pitch = THREE.MathUtils.clamp(Math.atan2(yAhead - yBack, Math.max(0.5, hLen)), -0.32, 0.32);

    bus.position.set(wx, wy, wz);
    bus.headingYaw = Math.atan2(dirX, dirZ);
    bus.pitch = pitch;

    bus.visual.root.position.set(wx, wy, wz);
    // Positive hill pitch (nose higher than rear) tilts local +Z upward via negative X rotation
    bus.visual.root.rotation.set(-pitch, bus.headingYaw, 0, 'YXZ');
  }

  private performBoardingAndAlighting(bus: BrtBusAgent, st: BrtStopRuntimeState): void {
    // Alight 20-45% of onboard passengers at each Halte
    const alighted = bus.passengersOnboard > 0
      ? Math.max(1, Math.min(bus.passengersOnboard, Math.round(bus.passengersOnboard * 0.32)))
      : 0;
    bus.passengersOnboard -= alighted;

    // Board waiting passengers up to bus capacity
    const seatsLeft = Math.max(0, BRT_BUS_CAPACITY - bus.passengersOnboard);
    const availableWaiting = Math.max(2, st.waitingPassengers);
    const boarded = Math.min(seatsLeft, availableWaiting);
    bus.passengersOnboard += boarded;
    st.waitingPassengers = Math.max(0, st.waitingPassengers - boarded);

    bus.boardedThisStop = boarded;
    bus.alightedThisStop = alighted;
    st.boardedTotal += boarded;
    st.alightedTotal += alighted;
    st.lastServedBusId = bus.id;
    st.stop.waitingPassengers = st.waitingPassengers;
    st.stop.boardedTotal = st.boardedTotal;
    st.stop.alightedTotal = st.alightedTotal;

    this.totalBoarded += boarded;
    this.totalAlighted += alighted;

    // Trigger visible NPC boarding/alighting movement around the Halte shelter
    this.pedestrianSystem?.triggerHalteBoardingPulse(st.stop.position, boarded + alighted);
  }

  public update(deltaTime: number, currentHour: number = 12.0, isRain: boolean = false): void {
    if (!this.enabled || !this.routeCurve || this.buses.length === 0) return;
    const dt = Math.min(Math.max(deltaTime, 0), 0.1);
    if (dt <= 0) return;

    const isNightOrRain = AmbientTrafficSystem.isNightHour(currentHour) || isRain;
    const routeLen = Math.max(20, this.routeLengthM);

    // Replenish waiting NPC commuters at Halte stops naturally over time
    this.waitingAccumS += dt;
    if (this.waitingAccumS >= 3.0) {
      this.waitingAccumS = 0;
      const rushBoost = (currentHour >= 6.5 && currentHour <= 9.5) || (currentHour >= 16.5 && currentHour <= 19.5) ? 2 : 1;
      for (const st of this.stopStates) {
        if (st.waitingPassengers < 14) {
          st.waitingPassengers = Math.min(14, st.waitingPassengers + rushBoost);
          st.stop.waitingPassengers = st.waitingPassengers;
        }
      }
    }

    const stopTriggerDeltaT = Math.min(0.055, 6.5 / routeLen);
    const approachDeltaT = Math.min(0.14, 18.0 / routeLen);

    for (const bus of this.buses) {
      if (bus.lastDepartedCooldownS > 0) {
        bus.lastDepartedCooldownS = Math.max(0, bus.lastDepartedCooldownS - dt);
        if (bus.lastDepartedCooldownS === 0) {
          bus.lastDepartedStopId = null;
        }
      }

      if (this.carFreePaused) {
        bus.speedMps = Math.max(0, bus.speedMps - 14.0 * dt);
        bus.visual.setLightingState(isNightOrRain, true);
        continue;
      }

      if (bus.phase === 'dwelling') {
        bus.speedMps = 0;
        bus.dwellTimerS += dt;
        bus.visual.setLightingState(isNightOrRain, true);
        this.positionBusOnCurve(bus);

        if (bus.dwellTimerS >= bus.dwellDurationS) {
          bus.lastDepartedStopId = bus.activeStopId;
          bus.lastDepartedCooldownS = 4.5;
          bus.activeStopId = null;
          bus.dwellTimerS = 0;
          bus.phase = 'departing';
        }
        continue;
      }

      // Check upcoming Halte stops along current travel direction
      let nearestAheadDistT = Infinity;
      let nearestStop: BrtStopRuntimeState | null = null;
      for (const st of this.stopStates) {
        if (st.stop.id === bus.lastDepartedStopId) continue;
        const signedDiffT = (st.corridorT - bus.corridorT) * bus.direction;
        if (signedDiffT >= -stopTriggerDeltaT * 0.35 && signedDiffT < nearestAheadDistT) {
          nearestAheadDistT = signedDiffT;
          nearestStop = st;
        }
      }

      // Check if an APILL traffic signal ahead is red
      let blockedByRedSignal = false;
      if (this.signalRedQuery) {
        const dirX = Math.sin(bus.headingYaw);
        const dirZ = Math.cos(bus.headingYaw);
        blockedByRedSignal = this.signalRedQuery(bus.position.x, bus.position.z, dirX, dirZ);
      }

      if (nearestStop && nearestAheadDistT <= stopTriggerDeltaT) {
        // Arrive at Halte -> stop for 4-5s and board/alight passengers
        bus.corridorT = nearestStop.corridorT;
        bus.phase = 'dwelling';
        bus.activeStopId = nearestStop.stop.id;
        bus.dwellTimerS = 0;
        bus.speedMps = 0;
        this.performBoardingAndAlighting(bus, nearestStop);
        bus.visual.setLightingState(isNightOrRain, true);
        this.positionBusOnCurve(bus);
        continue;
      }

      const weatherCap = isRain ? 0.78 : 1.0;
      let targetSpeed = bus.maxSpeedMps * weatherCap;
      let braking = false;

      if (blockedByRedSignal) {
        targetSpeed = 0;
        braking = true;
      } else if (nearestStop && nearestAheadDistT <= approachDeltaT) {
        bus.phase = 'approaching';
        const frac = THREE.MathUtils.clamp(nearestAheadDistT / approachDeltaT, 0.25, 1.0);
        targetSpeed = bus.maxSpeedMps * weatherCap * frac;
        braking = targetSpeed < bus.speedMps - 0.5;
      } else if (bus.phase !== 'departing' || bus.speedMps >= targetSpeed * 0.75) {
        bus.phase = 'cruising';
      }

      const accelRate = targetSpeed < bus.speedMps ? 9.5 : 4.2;
      if (bus.speedMps < targetSpeed) {
        bus.speedMps = Math.min(targetSpeed, bus.speedMps + accelRate * dt);
      } else {
        bus.speedMps = Math.max(targetSpeed, bus.speedMps - accelRate * dt);
      }

      // Advance along BRT corridor and turn around smoothly at terminals
      const deltaT = (bus.speedMps * dt) / routeLen;
      bus.corridorT += deltaT * bus.direction;
      if (bus.corridorT >= 0.985) {
        bus.corridorT = 0.985;
        bus.direction = -1;
        bus.lastDepartedStopId = null;
      } else if (bus.corridorT <= 0.015) {
        bus.corridorT = 0.015;
        bus.direction = 1;
        bus.lastDepartedStopId = null;
      }

      bus.visual.setLightingState(isNightOrRain, braking || bus.speedMps < 0.6);
      this.positionBusOnCurve(bus);
    }
  }

  public getBusById(busId: string): BrtBusAgent | null {
    for (let i = 0; i < this.buses.length; i++) {
      if (this.buses[i].id === busId) return this.buses[i];
    }
    return null;
  }

  /**
   * Finds the nearest Trans-Nusantara BRT bus that a player at a Halte or curbside can board.
   * Prioritizes dwelling/slow buses within `maxRadiusM` (default 11.0m).
   */
  public findNearestBoardableBus(worldPos: THREE.Vector3, maxRadiusM: number = 11.0): BrtBusAgent | null {
    if (!this.enabled || this.carFreePaused || this.buses.length === 0) return null;
    const maxDistSq = maxRadiusM * maxRadiusM;
    let best: BrtBusAgent | null = null;
    let bestScore = Infinity;

    for (let i = 0; i < this.buses.length; i++) {
      const bus = this.buses[i];
      const dx = bus.position.x - worldPos.x;
      const dz = bus.position.z - worldPos.z;
      const dSq = dx * dx + dz * dz;
      if (dSq > maxDistSq) continue;
      // Allow boarding when dwelling, approaching/departing slowly, or very close
      if (bus.phase !== 'dwelling' && bus.speedMps > 4.5 && dSq > 6.5 * 6.5) continue;
      const score = dSq * (bus.phase === 'dwelling' ? 0.5 : 1.0);
      if (score < bestScore) {
        bestScore = score;
        best = bus;
      }
    }
    return best;
  }

  public getBusCameraPose(
    busId: string,
    mode: 'cabin' | 'chase' = 'cabin'
  ): {
    position: THREE.Vector3;
    lookAt: THREE.Vector3;
    headingYaw: number;
    speedKmh: number;
    lineName: string;
    activeStopName: string | null;
  } | null {
    const bus = this.getBusById(busId);
    if (!bus) return null;
    const fwdX = Math.sin(bus.headingYaw);
    const fwdZ = Math.cos(bus.headingYaw);
    const activeStop = bus.activeStopId
      ? this.stopStates.find((s) => s.stop.id === bus.activeStopId)?.stop.name ?? null
      : null;

    if (mode === 'chase') {
      const pos = new THREE.Vector3(
        bus.position.x - fwdX * 11.2,
        bus.position.y + 4.4,
        bus.position.z - fwdZ * 11.2
      );
      const lookAt = new THREE.Vector3(
        bus.position.x + fwdX * 3.0,
        bus.position.y + 2.0,
        bus.position.z + fwdZ * 3.0
      );
      return {
        position: pos,
        lookAt,
        headingYaw: bus.headingYaw,
        speedKmh: Math.round(bus.speedMps * 3.6),
        lineName: bus.lineName,
        activeStopName: activeStop,
      };
    }

    // Cabin passenger window vantage inside bus
    const pos = new THREE.Vector3(
      bus.position.x + fwdX * 2.2,
      bus.position.y + 2.15,
      bus.position.z + fwdZ * 2.2
    );
    const lookAt = new THREE.Vector3(
      bus.position.x + fwdX * 14.0,
      bus.position.y + 1.95,
      bus.position.z + fwdZ * 14.0
    );
    return {
      position: pos,
      lookAt,
      headingYaw: bus.headingYaw,
      speedKmh: Math.round(bus.speedMps * 3.6),
      lineName: bus.lineName,
      activeStopName: activeStop,
    };
  }

  public getSafeDisembarkPosition(busId: string): THREE.Vector3 {
    const bus = this.getBusById(busId);
    if (!bus) return new THREE.Vector3(0, 0, 0);

    const resolveGroundY = (x: number, z: number): number =>
      this.terrain
        ? typeof (this.terrain as any).getExactGroundSupportY === 'function'
          ? (this.terrain as any).getExactGroundSupportY(x, z, 'sidewalk')
          : this.terrain.getHeightAt(x, z)
        : bus.position.y;

    // 1. If dwelling at or passing right beside a Halte stop, disembark cleanly onto the Halte sidewalk!
    let targetStop = bus.activeStopId
      ? this.stopStates.find((s) => s.stop.id === bus.activeStopId)?.stop ?? null
      : null;
    if (!targetStop && this.stopStates.length > 0) {
      let bestDistSq = 16.0 * 16.0;
      for (const st of this.stopStates) {
        const dx = st.stop.position.x - bus.position.x;
        const dz = st.stop.position.z - bus.position.z;
        const dSq = dx * dx + dz * dz;
        if (dSq < bestDistSq) {
          bestDistSq = dSq;
          targetStop = st.stop;
        }
      }
    }
    if (targetStop) {
      const fwdX = Math.sin(targetStop.yaw);
      const fwdZ = Math.cos(targetStop.yaw);
      const tx = targetStop.position.x + fwdX * 1.45;
      const tz = targetStop.position.z + fwdZ * 1.45;
      return new THREE.Vector3(tx, resolveGroundY(tx, tz), tz);
    }

    // 2. Indonesian Left-Hand Traffic (LHT): outer sidewalk curb is on the LEFT of bus forward (+cos(yaw), -sin(yaw))!
    const leftX = Math.cos(bus.headingYaw);
    const leftZ = -Math.sin(bus.headingYaw);
    const tx = bus.position.x + leftX * 3.6;
    const tz = bus.position.z + leftZ * 3.6;
    return new THREE.Vector3(tx, resolveGroundY(tx, tz), tz);
  }

  public getSnapshot(): BrtTransitSnapshot {
    let totalOnboard = 0;
    let dwellingCount = 0;
    const busSnaps: BrtBusSnapshot[] = this.buses.map((b) => {
      totalOnboard += b.passengersOnboard;
      if (b.phase === 'dwelling') dwellingCount++;
      return {
        id: b.id,
        lineName: b.lineName,
        phase: b.phase,
        corridorT: Number(b.corridorT.toFixed(4)),
        speedMps: Number(b.speedMps.toFixed(2)),
        dwellRemainingS: b.phase === 'dwelling'
          ? Number(Math.max(0, b.dwellDurationS - b.dwellTimerS).toFixed(2))
          : 0,
        dwellDurationS: b.dwellDurationS,
        activeStopId: b.activeStopId,
        passengersOnboard: b.passengersOnboard,
        position: { x: b.position.x, y: b.position.y, z: b.position.z },
        usingGlbModel: b.usingGlbModel,
      };
    });

    let totalWaiting = 0;
    for (const st of this.stopStates) {
      totalWaiting += st.waitingPassengers;
    }

    return {
      enabled: this.enabled,
      activeBusCount: this.enabled ? this.buses.length : 0,
      stopCount: this.stopStates.length,
      autoStopCount: this.autoStopCount,
      manualStopCount: this.manualStopCount,
      routeLengthM: this.routeLengthM,
      totalPassengersOnboard: totalOnboard,
      totalBoarded: this.totalBoarded,
      totalAlighted: this.totalAlighted,
      totalWaitingAtHalte: totalWaiting,
      privateCarReductionPct: this.enabled ? this.privateCarReductionPct : 0,
      dwellingBusCount: dwellingCount,
      buses: busSnaps,
    };
  }

  public dispose(): void {
    this.clearBuses();
    this.stopStates = [];
    this.routeCurve = null;
    if (this.rootGroup.parent) {
      this.rootGroup.parent.remove(this.rootGroup);
    }
  }
}
