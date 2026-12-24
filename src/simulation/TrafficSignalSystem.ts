import * as THREE from 'three';
import type { RoadGraph } from '../roads/RoadGraph';
import type { RoadNode } from '../roads/RoadTypes';
import type { Terrain } from '../world/Terrain';
import type { WasmCoreInstance } from '../wasm/WasmCoreBridge';

export const APILL_DEFAULT_GREEN_SEC = 6.0;
export const APILL_YELLOW_CLEARANCE_SEC = 2.5;

export type ApillSignalColor = 'green' | 'yellow' | 'red';

/**
 * Matches C++20 TrafficKernel ABI 560 `ApillSignalPhase` enum 1:1.
 */
export const APILL_PHASE = {
  EW_GREEN: 0,
  EW_YELLOW: 1,
  NS_GREEN: 2,
  NS_YELLOW: 3,
} as const;

export type ApillPhaseCode = 0 | 1 | 2 | 3;

export interface ApillPhaseEvaluation {
  phaseCode: ApillPhaseCode;
  ewColor: ApillSignalColor;
  nsColor: ApillSignalColor;
  ewPedWalk: boolean; // Pedestrians moving E-W (crossing N-S carriageway while N-S traffic is RED)
  nsPedWalk: boolean; // Pedestrians moving N-S (crossing E-W carriageway while E-W traffic is RED)
  remainingInPhaseS: number;
}

export interface ApillBulbMaterialSet {
  ewRed: THREE.MeshStandardMaterial;
  ewYellow: THREE.MeshStandardMaterial;
  ewGreen: THREE.MeshStandardMaterial;
  nsRed: THREE.MeshStandardMaterial;
  nsYellow: THREE.MeshStandardMaterial;
  nsGreen: THREE.MeshStandardMaterial;
  pedEwWalk?: THREE.MeshStandardMaterial;
  pedNsWalk?: THREE.MeshStandardMaterial;
}

export interface ApillJunctionRuntime {
  nodeId: string;
  nodeIdx: number;
  position: THREE.Vector3;
  degree: number;
  hasArterial: boolean;
  phaseOffsetSec: number;
  phaseCode: ApillPhaseCode;
  ewColor: ApillSignalColor;
  nsColor: ApillSignalColor;
  ewPedWalk: boolean;
  nsPedWalk: boolean;
  overridePhase: ApillPhaseCode | null;
  bulbSets: ApillBulbMaterialSet[];
  ownedMaterials: THREE.MeshStandardMaterial[];
}

export interface ApillCrosswalkQueryResult {
  nearSignalizedCrosswalk: boolean;
  allowedToCross: boolean;
  nodeId: string | null;
  phaseCode: ApillPhaseCode | null;
}

export interface TrafficSignalSnapshot {
  enabled: boolean;
  signalClock: number;
  greenDurationSec: number;
  yellowClearanceSec: number;
  junctionCount: number;
  junctions: Array<{
    nodeId: string;
    degree: number;
    phaseCode: ApillPhaseCode;
    ewColor: ApillSignalColor;
    nsColor: ApillSignalColor;
    ewPedWalk: boolean;
    nsPedWalk: boolean;
  }>;
}

/**
 * Pure deterministic APILL 4-phase evaluator (100% parity with C++20 TrafficKernel ABI 560).
 * Coordinates N-S vs E-W green phases with exact 2.5s yellow clearance intervals.
 */
export function computeApillPhaseState(
  clockSec: number,
  phaseOffsetSec: number = 0,
  greenSec: number = APILL_DEFAULT_GREEN_SEC,
  yellowSec: number = APILL_YELLOW_CLEARANCE_SEC
): ApillPhaseEvaluation {
  const safeGreen = Math.max(3.0, greenSec);
  const safeYellow = Math.max(1.0, yellowSec);
  const halfCycle = safeGreen + safeYellow;
  const fullCycle = halfCycle * 2.0;
  const raw = Math.max(0, clockSec + phaseOffsetSec);
  const modT = raw - Math.floor(raw / fullCycle) * fullCycle;

  if (modT < safeGreen) {
    return {
      phaseCode: APILL_PHASE.EW_GREEN,
      ewColor: 'green',
      nsColor: 'red',
      ewPedWalk: true,
      nsPedWalk: false,
      remainingInPhaseS: safeGreen - modT,
    };
  }
  if (modT < halfCycle) {
    return {
      phaseCode: APILL_PHASE.EW_YELLOW,
      ewColor: 'yellow',
      nsColor: 'red',
      ewPedWalk: false,
      nsPedWalk: false,
      remainingInPhaseS: halfCycle - modT,
    };
  }
  if (modT < halfCycle + safeGreen) {
    return {
      phaseCode: APILL_PHASE.NS_GREEN,
      ewColor: 'red',
      nsColor: 'green',
      ewPedWalk: false,
      nsPedWalk: true,
      remainingInPhaseS: halfCycle + safeGreen - modT,
    };
  }
  return {
    phaseCode: APILL_PHASE.NS_YELLOW,
    ewColor: 'red',
    nsColor: 'yellow',
    ewPedWalk: false,
    nsPedWalk: false,
    remainingInPhaseS: fullCycle - modT,
  };
}

export function evaluatePhaseCodeDetails(phaseCode: ApillPhaseCode): Omit<ApillPhaseEvaluation, 'remainingInPhaseS'> {
  if (phaseCode === APILL_PHASE.EW_GREEN) {
    return { phaseCode, ewColor: 'green', nsColor: 'red', ewPedWalk: true, nsPedWalk: false };
  }
  if (phaseCode === APILL_PHASE.EW_YELLOW) {
    return { phaseCode, ewColor: 'yellow', nsColor: 'red', ewPedWalk: false, nsPedWalk: false };
  }
  if (phaseCode === APILL_PHASE.NS_GREEN) {
    return { phaseCode, ewColor: 'red', nsColor: 'green', ewPedWalk: false, nsPedWalk: true };
  }
  return { phaseCode, ewColor: 'red', nsColor: 'yellow', ewPedWalk: false, nsPedWalk: false };
}

/**
 * Returns true if the intersection node is a 3-way or 4-way (or more) arterial/collector junction
 * eligible for automatic 3-color APILL traffic light poles.
 */
export function isEligibleApillIntersection(node: RoadNode, graph: RoadGraph): boolean {
  if (!node || node.connectedEdgeIds.length < 3) return false;
  if (node.isRoundabout) return false;
  let vehicularCount = 0;
  let hasArterialOrCollector = false;
  for (const edgeId of node.connectedEdgeIds) {
    const edge = graph.edges.get(edgeId);
    if (!edge) continue;
    if (edge.type === 'pedestrian' || edge.type === 'cycle') continue;
    vehicularCount++;
    if (edge.type === 'arterial' || edge.type === 'collector') {
      hasArterialOrCollector = true;
    }
  }
  return vehicularCount >= 3 && hasArterialOrCollector;
}

/**
 * Builds a realistic 3-color Nusantara APILL traffic-light pole (Red / Yellow / Green vertical stack
 * + cantilever mast + pedestrian crossing indicator) at a sidewalk corner of an intersection.
 */
export function createApillPoleAssembly(
  poleName: string,
  basePos: THREE.Vector3,
  facingYawRad: number,
  axisRole: 'ew' | 'ns',
  freezeStatic: boolean = true,
  sharedBulbMats?: {
    redMat: THREE.MeshStandardMaterial;
    yellowMat: THREE.MeshStandardMaterial;
    greenMat: THREE.MeshStandardMaterial;
    pedWalkMat: THREE.MeshStandardMaterial;
  }
): {
  group: THREE.Group;
  redMat: THREE.MeshStandardMaterial;
  yellowMat: THREE.MeshStandardMaterial;
  greenMat: THREE.MeshStandardMaterial;
  pedWalkMat: THREE.MeshStandardMaterial;
} {
  const group = new THREE.Group();
  group.name = poleName;
  group.position.copy(basePos);
  group.rotation.y = facingYawRad;

  const steelMat = new THREE.MeshStandardMaterial({
    color: 0x0a2e5b, // Nusantara Navy structural steel pole
    roughness: 0.62,
    metalness: 0.25,
  });
  const housingMat = new THREE.MeshStandardMaterial({
    color: 0x1e293b,
    roughness: 0.72,
    metalness: 0.15,
  });

  const redMat = sharedBulbMats?.redMat ?? new THREE.MeshStandardMaterial({
    color: 0xef4444,
    emissive: new THREE.Color(0xef4444),
    emissiveIntensity: axisRole === 'ns' ? 1.5 : 0.08,
    roughness: 0.3,
  });
  const yellowMat = sharedBulbMats?.yellowMat ?? new THREE.MeshStandardMaterial({
    color: 0xf59e0b,
    emissive: new THREE.Color(0xf59e0b),
    emissiveIntensity: 0.08,
    roughness: 0.3,
  });
  const greenMat = sharedBulbMats?.greenMat ?? new THREE.MeshStandardMaterial({
    color: 0x22c55e,
    emissive: new THREE.Color(0x22c55e),
    emissiveIntensity: axisRole === 'ew' ? 1.5 : 0.08,
    roughness: 0.3,
  });
  const pedWalkMat = sharedBulbMats?.pedWalkMat ?? new THREE.MeshStandardMaterial({
    color: axisRole === 'ew' ? 0x22c55e : 0xef4444,
    emissive: new THREE.Color(axisRole === 'ew' ? 0x22c55e : 0xef4444),
    emissiveIntensity: 1.1,
    roughness: 0.35,
  });

  // Base flange + vertical steel mast (5.1m tall)
  const flange = new THREE.Mesh(new THREE.CylinderGeometry(0.22, 0.28, 0.18, 10), steelMat);
  flange.position.set(0, 0.09, 0);
  group.add(flange);

  const mast = new THREE.Mesh(new THREE.CylinderGeometry(0.09, 0.12, 5.1, 10), steelMat);
  mast.position.set(0, 2.55, 0);
  group.add(mast);

  // Cantilever overhead arm extending 2.4m over carriageway
  const arm = new THREE.Mesh(new THREE.CylinderGeometry(0.065, 0.08, 2.4, 8), steelMat);
  arm.rotation.z = Math.PI * 0.5;
  arm.position.set(1.15, 4.95, 0);
  group.add(arm);

  // Primary vertical 3-color APILL signal housing on mast + overhead head
  const mainBox = new THREE.Mesh(new THREE.BoxGeometry(0.38, 1.12, 0.32), housingMat);
  mainBox.position.set(0, 4.25, 0.22);
  mainBox.name = `ApillHousing_${axisRole.toUpperCase()}`;
  group.add(mainBox);

  const overheadBox = new THREE.Mesh(new THREE.BoxGeometry(0.36, 1.04, 0.30), housingMat);
  overheadBox.position.set(1.85, 4.72, 0.18);
  group.add(overheadBox);

  const bulbGeo = new THREE.SphereGeometry(0.115, 10, 8);
  const tag = axisRole.toUpperCase();

  const redBulb = new THREE.Mesh(bulbGeo, redMat);
  redBulb.name = `ApillBulb_${tag}_Red`;
  redBulb.position.set(0, 4.58, 0.38);
  group.add(redBulb);

  const yellowBulb = new THREE.Mesh(bulbGeo, yellowMat);
  yellowBulb.name = `ApillBulb_${tag}_Yellow`;
  yellowBulb.position.set(0, 4.25, 0.38);
  group.add(yellowBulb);

  const greenBulb = new THREE.Mesh(bulbGeo, greenMat);
  greenBulb.name = `ApillBulb_${tag}_Green`;
  greenBulb.position.set(0, 3.92, 0.38);
  group.add(greenBulb);

  // Duplicate overhead bulbs sharing exact same materials for overhead visibility
  const ovRed = new THREE.Mesh(bulbGeo, redMat);
  ovRed.name = `ApillBulb_${tag}_Overhead_Red`;
  ovRed.position.set(1.85, 5.02, 0.33);
  const ovYellow = new THREE.Mesh(bulbGeo, yellowMat);
  ovYellow.name = `ApillBulb_${tag}_Overhead_Yellow`;
  ovYellow.position.set(1.85, 4.72, 0.33);
  const ovGreen = new THREE.Mesh(bulbGeo, greenMat);
  ovGreen.name = `ApillBulb_${tag}_Overhead_Green`;
  ovGreen.position.set(1.85, 4.42, 0.33);
  group.add(ovRed, ovYellow, ovGreen);

  // Pedestrian Zebra Cross signal box at eye-level height (2.4m)
  const pedBox = new THREE.Mesh(new THREE.BoxGeometry(0.28, 0.42, 0.24), housingMat);
  pedBox.position.set(0, 2.45, 0.18);
  group.add(pedBox);

  const pedLamp = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.22, 0.04), pedWalkMat);
  pedLamp.name = `ApillPedLamp_${tag}`;
  pedLamp.position.set(0, 2.45, 0.31);
  group.add(pedLamp);

  group.userData = {
    isApillPole: true,
    axisRole,
    redMat,
    yellowMat,
    greenMat,
    pedWalkMat,
  };

  if (freezeStatic) {
    group.traverse((obj) => {
      obj.matrixAutoUpdate = false;
      obj.updateMatrix();
      obj.updateMatrixWorld(true);
    });
  }

  return { group, redMat, yellowMat, greenMat, pedWalkMat };
}

/**
 * TrafficSignalSystem — Arscity v8.0 Gate 6 (APILL Traffic Lights & Synchronized Zebra Cross)
 *
 * Coordinates 3-color APILL traffic-light poles at arterial/collector 3-way & 4-way intersections
 * with N-S vs E-W green phases + 2.5s yellow clearance, synchronizes WASM ABI 560 `TrafficKernel`
 * stop-line yielding, BRT bus yielding, and pedestrian zebra-cross crossing phases.
 */
export class TrafficSignalSystem {
  private scene: THREE.Scene;
  public readonly rootGroup: THREE.Group;
  public enabled: boolean = true;
  public signalClock: number = 0.0;
  public greenDurationSec: number = APILL_DEFAULT_GREEN_SEC;
  public yellowClearanceSec: number = APILL_YELLOW_CLEARANCE_SEC;

  public junctions: Map<string, ApillJunctionRuntime> = new Map();
  private nodeIndexById: Map<string, number> = new Map();

  constructor(scene: THREE.Scene) {
    this.scene = scene;
    this.rootGroup = new THREE.Group();
    this.rootGroup.name = 'ApillTrafficSignalSystemGroup';
    this.scene.add(this.rootGroup);
  }

  public setEnabled(enabled: boolean): void {
    this.enabled = enabled;
    this.rootGroup.visible = enabled;
  }

  public setTiming(greenSec: number, yellowSec: number = APILL_YELLOW_CLEARANCE_SEC): void {
    this.greenDurationSec = Math.max(3.0, Math.min(60.0, greenSec));
    this.yellowClearanceSec = Math.max(1.0, Math.min(6.0, yellowSec));
  }

  public setSignalClock(clockSec: number): void {
    this.signalClock = Math.max(0, clockSec);
    this.evaluateAllJunctions();
  }

  public setJunctionPhaseOverride(nodeId: string, phase: ApillPhaseCode | null): void {
    const j = this.junctions.get(nodeId);
    if (!j) return;
    j.overridePhase = phase;
    this.evaluateSingleJunction(j);
    this.applyJunctionBulbVisuals(j);
  }

  public clearOverrides(): void {
    for (const j of this.junctions.values()) {
      j.overridePhase = null;
    }
    this.evaluateAllJunctions();
  }

  private clearOwnedMeshes(): void {
    for (const j of this.junctions.values()) {
      for (const mat of j.ownedMaterials) {
        mat.dispose();
      }
    }
    while (this.rootGroup.children.length > 0) {
      const child = this.rootGroup.children[0];
      this.rootGroup.remove(child);
      child.traverse((obj) => {
        if ((obj as THREE.Mesh).isMesh) {
          const m = obj as THREE.Mesh;
          m.geometry?.dispose();
          if (Array.isArray(m.material)) {
            m.material.forEach((mm) => mm.dispose());
          } else if (m.material) {
            m.material.dispose();
          }
        }
      });
    }
    this.junctions.clear();
    this.nodeIndexById.clear();
  }

  /**
   * Discovers all 3-way & 4-way arterial/collector intersections from RoadGraph,
   * binds existing `ApillSignalRig_${node.id}` poles built by `IntersectionBuilder`
   * (or spawns standalone poles into `rootGroup` when `roadMasterGroup` has none),
   * and evaluates initial coordinated phases.
   */
  public rebuildFromGraph(
    graph: RoadGraph | null | undefined,
    terrain?: Terrain | null,
    roadMasterGroup?: THREE.Group | null
  ): number {
    this.clearOwnedMeshes();
    if (!graph || graph.nodes.size === 0) return 0;

    let nodeIdx = 0;
    for (const node of graph.nodes.values()) {
      this.nodeIndexById.set(node.id, nodeIdx);
      if (isEligibleApillIntersection(node, graph)) {
        const hasArterial = node.connectedEdgeIds.some(
          (eid) => graph.edges.get(eid)?.type === 'arterial'
        );
        const phaseOffsetSec = (nodeIdx % 4) * 1.5;

        const bulbSets: ApillBulbMaterialSet[] = [];
        const ownedMaterials: THREE.MeshStandardMaterial[] = [];

        // Try binding poles already placed by IntersectionBuilder inside roadMasterGroup
        const existingRig = roadMasterGroup?.getObjectByName(`ApillSignalRig_${node.id}`);
        if (existingRig && existingRig.userData?.bulbSet) {
          bulbSets.push(existingRig.userData.bulbSet as ApillBulbMaterialSet);
        } else {
          // Build pair of 3-color APILL poles directly inside TrafficSignalSystem rootGroup
          const cornerDist = hasArterial ? 8.2 : 6.8;
          const y1 = terrain
            ? Math.max(0.06, terrain.getHeightAt(node.position.x + cornerDist, node.position.z + cornerDist))
            : node.position.y;
          const y2 = terrain
            ? Math.max(0.06, terrain.getHeightAt(node.position.x - cornerDist, node.position.z - cornerDist))
            : node.position.y;

          const ewPole = createApillPoleAssembly(
            `ApillPole_EW_${node.id}`,
            new THREE.Vector3(node.position.x + cornerDist, y1, node.position.z + cornerDist),
            -Math.PI * 0.5,
            'ew',
            true
          );
          const nsPole = createApillPoleAssembly(
            `ApillPole_NS_${node.id}`,
            new THREE.Vector3(node.position.x - cornerDist, y2, node.position.z - cornerDist),
            0,
            'ns',
            true
          );

          this.rootGroup.add(ewPole.group, nsPole.group);
          bulbSets.push({
            ewRed: ewPole.redMat,
            ewYellow: ewPole.yellowMat,
            ewGreen: ewPole.greenMat,
            nsRed: nsPole.redMat,
            nsYellow: nsPole.yellowMat,
            nsGreen: nsPole.greenMat,
            pedEwWalk: ewPole.pedWalkMat,
            pedNsWalk: nsPole.pedWalkMat,
          });
          ownedMaterials.push(
            ewPole.redMat, ewPole.yellowMat, ewPole.greenMat, ewPole.pedWalkMat,
            nsPole.redMat, nsPole.yellowMat, nsPole.greenMat, nsPole.pedWalkMat
          );
        }

        const runtime: ApillJunctionRuntime = {
          nodeId: node.id,
          nodeIdx,
          position: node.position.clone(),
          degree: node.connectedEdgeIds.length,
          hasArterial,
          phaseOffsetSec,
          phaseCode: APILL_PHASE.EW_GREEN,
          ewColor: 'green',
          nsColor: 'red',
          ewPedWalk: true,
          nsPedWalk: false,
          overridePhase: null,
          bulbSets,
          ownedMaterials,
        };
        this.evaluateSingleJunction(runtime);
        this.applyJunctionBulbVisuals(runtime);
        this.junctions.set(node.id, runtime);
      }
      nodeIdx++;
    }

    this.rootGroup.visible = this.enabled && this.rootGroup.children.length > 0;
    return this.junctions.size;
  }

  private evaluateSingleJunction(j: ApillJunctionRuntime): void {
    if (j.overridePhase !== null) {
      const det = evaluatePhaseCodeDetails(j.overridePhase);
      j.phaseCode = det.phaseCode;
      j.ewColor = det.ewColor;
      j.nsColor = det.nsColor;
      j.ewPedWalk = det.ewPedWalk;
      j.nsPedWalk = det.nsPedWalk;
      return;
    }
    const ev = computeApillPhaseState(
      this.signalClock,
      j.phaseOffsetSec,
      this.greenDurationSec,
      this.yellowClearanceSec
    );
    j.phaseCode = ev.phaseCode;
    j.ewColor = ev.ewColor;
    j.nsColor = ev.nsColor;
    j.ewPedWalk = ev.ewPedWalk;
    j.nsPedWalk = ev.nsPedWalk;
  }

  private applyJunctionBulbVisuals(j: ApillJunctionRuntime): void {
    const dim = 0.08;
    const bright = 1.65;
    for (let i = 0; i < j.bulbSets.length; i++) {
      const b = j.bulbSets[i];
      b.ewRed.emissiveIntensity = j.ewColor === 'red' ? bright : dim;
      b.ewYellow.emissiveIntensity = j.ewColor === 'yellow' ? bright : dim;
      b.ewGreen.emissiveIntensity = j.ewColor === 'green' ? bright : dim;

      b.nsRed.emissiveIntensity = j.nsColor === 'red' ? bright : dim;
      b.nsYellow.emissiveIntensity = j.nsColor === 'yellow' ? bright : dim;
      b.nsGreen.emissiveIntensity = j.nsColor === 'green' ? bright : dim;

      if (b.pedEwWalk) {
        const hex = j.ewPedWalk ? 0x22c55e : 0xef4444;
        b.pedEwWalk.color.setHex(hex);
        b.pedEwWalk.emissive.setHex(hex);
      }
      if (b.pedNsWalk) {
        const hex = j.nsPedWalk ? 0x22c55e : 0xef4444;
        b.pedNsWalk.color.setHex(hex);
        b.pedNsWalk.emissive.setHex(hex);
      }
    }
  }

  private evaluateAllJunctions(): void {
    for (const j of this.junctions.values()) {
      this.evaluateSingleJunction(j);
      this.applyJunctionBulbVisuals(j);
    }
  }

  public update(deltaTime: number, wasmCore?: WasmCoreInstance | null): void {
    if (!this.enabled) {
      wasmCore?.exports?.traffic_set_signals_enabled?.(0);
      return;
    }
    const dt = Math.min(Math.max(deltaTime, 0), 0.1);
    this.signalClock += dt;
    this.evaluateAllJunctions();

    // Synchronize ABI 560 C++20/WASM TrafficKernel timing & overrides
    if (wasmCore?.exports) {
      const ex = wasmCore.exports;
      ex.traffic_set_signals_enabled?.(1);
      ex.traffic_set_signal_timing?.(this.greenDurationSec, this.yellowClearanceSec);
      ex.traffic_set_signal_clock?.(this.signalClock);
      if (typeof ex.traffic_set_node_signal_phase === 'function') {
        for (const j of this.junctions.values()) {
          ex.traffic_set_node_signal_phase(j.nodeIdx, j.overridePhase !== null ? j.overridePhase : -1);
        }
      }
    }
  }

  public getJunctionState(nodeId: string): ApillJunctionRuntime | undefined {
    return this.junctions.get(nodeId);
  }

  /**
   * Returns true if a vehicle at (x, z) traveling along (dirX, dirZ) is approaching
   * a signalized intersection stop-line that is currently RED or YELLOW (2.5s clearance).
   */
  public isVehicleApproachingStopSignal(
    x: number,
    z: number,
    dirX: number,
    dirZ: number,
    stopLineOffsetM: number = 7.5
  ): boolean {
    if (!this.enabled || this.junctions.size === 0) return false;
    const maxCheckDist = stopLineOffsetM + 6.5;
    const minCheckDist = stopLineOffsetM - 0.5;
    const approachIsEW = Math.abs(dirX) >= Math.abs(dirZ);

    for (const j of this.junctions.values()) {
      const dx = j.position.x - x;
      const dz = j.position.z - z;
      const dist = Math.hypot(dx, dz);
      if (dist < minCheckDist || dist > maxCheckDist) continue;

      // Only stop if actually heading TOWARD the intersection center
      const dot = (dx * dirX + dz * dirZ) / Math.max(dist, 1e-4);
      if (dot < 0.45) continue;

      const color = approachIsEW ? j.ewColor : j.nsColor;
      if (color === 'red') return true;
      if (color === 'yellow' && dist >= stopLineOffsetM + 0.25) return true;
    }
    return false;
  }

  /**
   * Synchronized Zebra Cross crossing permission query for AmbientPedestrianSystem.
   * Pedestrians walking along (walkDirX, walkDirZ) near a signalized intersection may cross
   * ONLY when their parallel vehicle phase is GREEN (cross-traffic is RED and NOT in yellow clearance).
   */
  public canPedestrianCrossAt(
    x: number,
    z: number,
    walkDirX: number,
    walkDirZ: number,
    crosswalkRadiusM: number = 11.5
  ): ApillCrosswalkQueryResult {
    if (!this.enabled || this.junctions.size === 0) {
      return { nearSignalizedCrosswalk: false, allowedToCross: true, nodeId: null, phaseCode: null };
    }
    const rSq = crosswalkRadiusM * crosswalkRadiusM;
    const walkIsEW = Math.abs(walkDirX) >= Math.abs(walkDirZ);

    for (const j of this.junctions.values()) {
      const dx = x - j.position.x;
      const dz = z - j.position.z;
      const dSq = dx * dx + dz * dz;
      if (dSq <= rSq) {
        const allowed = walkIsEW ? j.ewPedWalk : j.nsPedWalk;
        return {
          nearSignalizedCrosswalk: true,
          allowedToCross: allowed,
          nodeId: j.nodeId,
          phaseCode: j.phaseCode,
        };
      }
    }
    return { nearSignalizedCrosswalk: false, allowedToCross: true, nodeId: null, phaseCode: null };
  }

  public getSnapshot(): TrafficSignalSnapshot {
    const list: TrafficSignalSnapshot['junctions'] = [];
    for (const j of this.junctions.values()) {
      list.push({
        nodeId: j.nodeId,
        degree: j.degree,
        phaseCode: j.phaseCode,
        ewColor: j.ewColor,
        nsColor: j.nsColor,
        ewPedWalk: j.ewPedWalk,
        nsPedWalk: j.nsPedWalk,
      });
    }
    return {
      enabled: this.enabled,
      signalClock: Number(this.signalClock.toFixed(2)),
      greenDurationSec: this.greenDurationSec,
      yellowClearanceSec: this.yellowClearanceSec,
      junctionCount: this.junctions.size,
      junctions: list,
    };
  }

  public dispose(): void {
    this.clearOwnedMeshes();
    if (this.rootGroup.parent) {
      this.rootGroup.parent.remove(this.rootGroup);
    }
  }
}
