import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { RoadGraph } from '../roads/RoadGraph';
import { ROAD_PROFILES, type RoadNode } from '../roads/RoadTypes';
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
  if ((node.elevationOffset ?? 0) >= 2.5) return false;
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

export const APILL_UNLIT_LENS_HEX = 0x141921;
export const APILL_RED_HEX = 0xef4444;
export const APILL_YELLOW_HEX = 0xf59e0b;
export const APILL_GREEN_HEX = 0x22c55e;

export interface ApillCornerPlacementMetrics {
  cornerX: number;
  cornerZ: number;
  halfEW: number;
  halfNS: number;
  maxHalfWidth: number;
  zebraOuterDist: number;
  sidewalkStep: number;
  armLengthEW: number;
  armLengthNS: number;
  hasWideArterial: boolean;
  hasEast: boolean;
  hasWest: boolean;
  hasNorth: boolean;
  hasSouth: boolean;
}

/**
 * Computes exact outer-sidewalk corner offsets for APILL traffic light poles
 * strictly OUTSIDE all connected road carriageways and strictly BEHIND zebra crosswalks,
 * along with which directional approaches (E/W/N/S) actually exist at the junction.
 */
export function computeApillCornerMetrics(
  node: RoadNode,
  graph: RoadGraph
): ApillCornerPlacementMetrics {
  let halfEW = 4.5;
  let halfNS = 4.5;
  let maxW = 9.0;
  let maxSidewalkStep = 0.14;
  let hasWideArterial = false;
  let sawEW = false;
  let sawNS = false;
  let hasEast = false;
  let hasWest = false;
  let hasNorth = false;
  let hasSouth = false;

  for (const edgeId of node.connectedEdgeIds) {
    const edge = graph.edges.get(edgeId);
    if (!edge || edge.type === 'pedestrian' || edge.type === 'cycle') continue;
    const prof = { ...ROAD_PROFILES[edge.type], ...edge.customProfile };
    const w = prof.width || 9.0;
    const halfW = w * 0.5;
    if (w > maxW) maxW = w;
    if (edge.type === 'arterial') hasWideArterial = true;
    const swStep = Math.max(0.10, (prof.curbHeight || 0.16) - 0.06);
    if (swStep > maxSidewalkStep) maxSidewalkStep = swStep;

    const dir = graph.getEdgeIncidentTangent(edge, node.id);
    if (Math.abs(dir.x) >= Math.abs(dir.z)) {
      halfEW = sawEW ? Math.max(halfEW, halfW) : halfW;
      sawEW = true;
      if (dir.x > 0.25) hasEast = true;
      else if (dir.x < -0.25) hasWest = true;
    } else {
      halfNS = sawNS ? Math.max(halfNS, halfW) : halfW;
      sawNS = true;
      if (dir.z > 0.25) hasSouth = true;
      else if (dir.z < -0.25) hasNorth = true;
    }
  }

  if (!sawEW) halfEW = maxW * 0.5;
  if (!sawNS) halfNS = maxW * 0.5;

  const radius = maxW * 0.52;
  const zebraOuterDist = radius * 0.80 + 1.05; // Zebra center = radius*0.80, half-length = 1.0m
  const curbSetback = hasWideArterial ? 1.15 : 0.95;

  // Place pole base strictly on the outer sidewalk corner, outside BOTH carriageways and behind BOTH zebra crosswalks
  const cornerX = Math.max(halfNS, zebraOuterDist) + curbSetback;
  const cornerZ = Math.max(halfEW, zebraOuterDist) + curbSetback;

  // Single sleek cantilever arm overhanging the approaching LHT travel lane
  const armLengthEW = THREE.MathUtils.clamp(halfEW * 0.34 + 1.4, 2.4, 4.2);
  const armLengthNS = THREE.MathUtils.clamp(halfNS * 0.34 + 1.4, 2.4, 4.2);

  return {
    cornerX,
    cornerZ,
    halfEW,
    halfNS,
    maxHalfWidth: maxW * 0.5,
    zebraOuterDist,
    sidewalkStep: maxSidewalkStep,
    armLengthEW,
    armLengthNS,
    hasWideArterial,
    hasEast,
    hasWest,
    hasNorth,
    hasSouth,
  };
}

/**
 * Builds a realistic single-head 3-color Nusantara APILL traffic-light pole
 * (clean steel mast on sidewalk corner + single sleek cantilever arm overhanging the lane
 * with ONE 3-lens vertical signal box + curved visors + pedestrian indicator).
 * Unlit bulbs stay genuinely dark (#141921, emissive 0.0) so ONLY 1 color ever lights per axis.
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
  },
  options?: {
    armLength?: number;
    useOverheadBulbNames?: boolean;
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

  const armLen = THREE.MathUtils.clamp(options?.armLength ?? 3.1, 2.2, 4.5);
  const headX = armLen * 0.84;

  // Shared city-wide APILL structural steel & housing materials so ALL traffic-light poles
  // across the entire map batch into 2 single BatchedMesh draw calls!
  if (!(createApillPoleAssembly as any)._sharedSteelMat) {
    const sm = new THREE.MeshStandardMaterial({
      color: 0x0a2e5b, // Nusantara Navy structural steel pole
      roughness: 0.56,
      metalness: 0.32,
    });
    sm.userData.isSharedMaterial = true;
    (createApillPoleAssembly as any)._sharedSteelMat = sm;
  }
  if (!(createApillPoleAssembly as any)._sharedHousingMat) {
    const hm = new THREE.MeshStandardMaterial({
      color: 0x161d28,
      roughness: 0.72,
      metalness: 0.18,
    });
    hm.userData.isSharedMaterial = true;
    (createApillPoleAssembly as any)._sharedHousingMat = hm;
  }
  const steelMat: THREE.MeshStandardMaterial = (createApillPoleAssembly as any)._sharedSteelMat;
  const housingMat: THREE.MeshStandardMaterial = (createApillPoleAssembly as any)._sharedHousingMat;

  // Initial state: EW green / NS red — unlit bulbs genuinely OFF (dark lens + 0 emissive)
  const ewStartsLit = axisRole === 'ew';
  const redMat = sharedBulbMats?.redMat ?? new THREE.MeshStandardMaterial({
    color: ewStartsLit ? APILL_UNLIT_LENS_HEX : APILL_RED_HEX,
    emissive: new THREE.Color(ewStartsLit ? 0x000000 : APILL_RED_HEX),
    emissiveIntensity: ewStartsLit ? 0.0 : 2.35,
    roughness: 0.25,
  });
  const yellowMat = sharedBulbMats?.yellowMat ?? new THREE.MeshStandardMaterial({
    color: APILL_UNLIT_LENS_HEX,
    emissive: new THREE.Color(0x000000),
    emissiveIntensity: 0.0,
    roughness: 0.25,
  });
  const greenMat = sharedBulbMats?.greenMat ?? new THREE.MeshStandardMaterial({
    color: ewStartsLit ? APILL_GREEN_HEX : APILL_UNLIT_LENS_HEX,
    emissive: new THREE.Color(ewStartsLit ? APILL_GREEN_HEX : 0x000000),
    emissiveIntensity: ewStartsLit ? 2.35 : 0.0,
    roughness: 0.25,
  });
  const pedWalkMat = sharedBulbMats?.pedWalkMat ?? new THREE.MeshStandardMaterial({
    color: ewStartsLit ? APILL_GREEN_HEX : APILL_RED_HEX,
    emissive: new THREE.Color(ewStartsLit ? APILL_GREEN_HEX : APILL_RED_HEX),
    emissiveIntensity: 1.4,
    roughness: 0.32,
  });

  // Merge 5 steel structural parts (flange + mast + knee brace + cantilever arm + hanger) into 1 mesh
  const flangeGeo = new THREE.CylinderGeometry(0.20, 0.26, 0.16, 10);
  flangeGeo.translate(0, 0.08, 0);
  const mastGeo = new THREE.CylinderGeometry(0.085, 0.115, 5.35, 10);
  mastGeo.translate(0, 2.675, 0);
  const braceGeo = new THREE.CylinderGeometry(0.032, 0.036, 0.95, 6);
  braceGeo.rotateZ(-Math.PI * 0.25);
  braceGeo.translate(0.36, 4.92, 0);
  const armGeo = new THREE.CylinderGeometry(0.058, 0.075, armLen, 8);
  armGeo.rotateZ(Math.PI * 0.5);
  armGeo.translate(armLen * 0.5, 5.26, 0);
  const hangerGeo = new THREE.CylinderGeometry(0.032, 0.032, 0.28, 6);
  hangerGeo.translate(headX, 5.12, 0.04);

  const mergedSteelGeo = mergeGeometries([flangeGeo, mastGeo, braceGeo, armGeo, hangerGeo], false);
  flangeGeo.dispose();
  mastGeo.dispose();
  braceGeo.dispose();
  armGeo.dispose();
  hangerGeo.dispose();
  if (mergedSteelGeo) {
    const steelMesh = new THREE.Mesh(mergedSteelGeo, steelMat);
    steelMesh.name = `ApillPoleSteel_${axisRole.toUpperCase()}`;
    group.add(steelMesh);
  }

  // Merge signal housing + 3 curved visors + pedestrian box into 1 dark housing mesh
  const signalBoxGeo = new THREE.BoxGeometry(0.36, 1.06, 0.28);
  signalBoxGeo.translate(headX, 4.62, 0.08);
  const pedBoxGeo = new THREE.BoxGeometry(0.24, 0.36, 0.20);
  pedBoxGeo.translate(0, 2.45, 0.16);
  const housingGeos: THREE.BufferGeometry[] = [signalBoxGeo, pedBoxGeo];

  const bulbGeo = new THREE.SphereGeometry(0.105, 10, 8);
  const tag = axisRole.toUpperCase();
  const bulbPrefix = options?.useOverheadBulbNames ? `ApillBulb_${tag}_Overhead` : `ApillBulb_${tag}`;

  const lensSpecs: Array<{ suffix: 'Red' | 'Yellow' | 'Green'; y: number; mat: THREE.MeshStandardMaterial }> = [
    { suffix: 'Red', y: 4.93, mat: redMat },
    { suffix: 'Yellow', y: 4.62, mat: yellowMat },
    { suffix: 'Green', y: 4.31, mat: greenMat },
  ];

  for (const spec of lensSpecs) {
    const bulb = new THREE.Mesh(bulbGeo, spec.mat);
    bulb.name = `${bulbPrefix}_${spec.suffix}`;
    bulb.position.set(headX, spec.y, 0.21);
    bulb.userData.isApillBulb = true;
    group.add(bulb);

    const visorGeo = new THREE.CylinderGeometry(0.125, 0.125, 0.16, 8, 1, true, -Math.PI * 0.5, Math.PI);
    visorGeo.rotateX(Math.PI * 0.5);
    visorGeo.translate(headX, spec.y + 0.015, 0.25);
    housingGeos.push(visorGeo);
  }

  const mergedHousingGeo = mergeGeometries(housingGeos, false);
  for (const hg of housingGeos) hg.dispose();
  if (mergedHousingGeo) {
    const housingMesh = new THREE.Mesh(mergedHousingGeo, housingMat);
    housingMesh.name = `ApillHousing_${axisRole.toUpperCase()}`;
    group.add(housingMesh);
  }

  const pedLamp = new THREE.Mesh(new THREE.BoxGeometry(0.15, 0.18, 0.04), pedWalkMat);
  pedLamp.name = `ApillPedLamp_${tag}`;
  pedLamp.position.set(0, 2.45, 0.27);
  pedLamp.userData.isApillBulb = true;
  group.add(pedLamp);

  group.userData = {
    isApillPole: true,
    isNoCollision: true,
    axisRole,
    headCount: 1,
    redMat,
    yellowMat,
    greenMat,
    pedWalkMat,
  };

  if (freezeStatic) {
    group.traverse((obj) => {
      obj.userData.isApillPole = true;
      obj.userData.isNoCollision = true;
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
            m.material.forEach((mm) => {
              if (mm && !mm.userData?.isSharedMaterial) mm.dispose();
            });
          } else if (m.material && !m.material.userData?.isSharedMaterial) {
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
          // Build clean 4-corner outer-sidewalk 3-color APILL poles directly inside TrafficSignalSystem rootGroup
          const cornerMetrics = computeApillCornerMetrics(node, graph);
          const { cornerX, cornerZ, sidewalkStep, armLengthEW, armLengthNS } = cornerMetrics;
          const sampleCornerY = (wx: number, wz: number): number => {
            if (terrain && typeof terrain.getExactGroundSupportY === 'function') {
              return terrain.getExactGroundSupportY(wx, wz, 'sidewalk');
            }
            return terrain
              ? Math.max(0.06, terrain.getHeightAt(wx, wz)) + 0.10 + sidewalkStep
              : node.position.y + 0.10 + sidewalkStep;
          };

          // Corner SE (+X, +Z) -> faces +X (westbound LHT), cantilever reaches -Z over lane
          const ewPole = createApillPoleAssembly(
            `ApillPole_EW_${node.id}`,
            new THREE.Vector3(
              node.position.x + cornerX,
              sampleCornerY(node.position.x + cornerX, node.position.z + cornerZ),
              node.position.z + cornerZ
            ),
            Math.PI * 0.5,
            'ew',
            true,
            undefined,
            { armLength: armLengthEW }
          );
          // Corner SW (-X, +Z) -> faces +Z (northbound LHT), cantilever reaches +X over lane
          const nsPole = createApillPoleAssembly(
            `ApillPole_NS_${node.id}`,
            new THREE.Vector3(
              node.position.x - cornerX,
              sampleCornerY(node.position.x - cornerX, node.position.z + cornerZ),
              node.position.z + cornerZ
            ),
            0,
            'ns',
            true,
            undefined,
            { armLength: armLengthNS }
          );
          this.rootGroup.add(ewPole.group, nsPole.group);

          if (node.connectedEdgeIds.length >= 4) {
            // Corner NW (-X, -Z) -> faces -X (eastbound LHT), cantilever reaches +Z over lane
            const ewPole2 = createApillPoleAssembly(
              `ApillPole_EW2_${node.id}`,
              new THREE.Vector3(
                node.position.x - cornerX,
                sampleCornerY(node.position.x - cornerX, node.position.z - cornerZ),
                node.position.z - cornerZ
              ),
              -Math.PI * 0.5,
              'ew',
              true,
              {
                redMat: ewPole.redMat,
                yellowMat: ewPole.yellowMat,
                greenMat: ewPole.greenMat,
                pedWalkMat: ewPole.pedWalkMat,
              },
              { armLength: armLengthEW, useOverheadBulbNames: true }
            );
            // Corner NE (+X, -Z) -> faces -Z (southbound LHT), cantilever reaches -X over lane
            const nsPole2 = createApillPoleAssembly(
              `ApillPole_NS2_${node.id}`,
              new THREE.Vector3(
                node.position.x + cornerX,
                sampleCornerY(node.position.x + cornerX, node.position.z - cornerZ),
                node.position.z - cornerZ
              ),
              Math.PI,
              'ns',
              true,
              {
                redMat: nsPole.redMat,
                yellowMat: nsPole.yellowMat,
                greenMat: nsPole.greenMat,
                pedWalkMat: nsPole.pedWalkMat,
              },
              { armLength: armLengthNS, useOverheadBulbNames: true }
            );
            this.rootGroup.add(ewPole2.group, nsPole2.group);
          }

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

        const runtimePos = node.position.clone();
        if (terrain) {
          runtimePos.y = Math.max(runtimePos.y, terrain.getHeightAt(runtimePos.x, runtimePos.z));
        }

        const runtime: ApillJunctionRuntime = {
          nodeId: node.id,
          nodeIdx,
          position: runtimePos,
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
    const bright = 2.35;
    const setLens = (mat: THREE.MeshStandardMaterial, active: boolean, litHex: number) => {
      if (active) {
        mat.color.setHex(litHex);
        mat.emissive.setHex(litHex);
        mat.emissiveIntensity = bright;
      } else {
        mat.color.setHex(APILL_UNLIT_LENS_HEX);
        mat.emissive.setHex(0x000000);
        mat.emissiveIntensity = 0.0;
      }
    };

    for (let i = 0; i < j.bulbSets.length; i++) {
      const b = j.bulbSets[i];
      // Strictly 1 lit color per axis (never 2 or 3 colors simultaneously)
      setLens(b.ewRed, j.ewColor === 'red', APILL_RED_HEX);
      setLens(b.ewYellow, j.ewColor === 'yellow', APILL_YELLOW_HEX);
      setLens(b.ewGreen, j.ewColor === 'green', APILL_GREEN_HEX);

      setLens(b.nsRed, j.nsColor === 'red', APILL_RED_HEX);
      setLens(b.nsYellow, j.nsColor === 'yellow', APILL_YELLOW_HEX);
      setLens(b.nsGreen, j.nsColor === 'green', APILL_GREEN_HEX);

      if (b.pedEwWalk) {
        const hex = j.ewPedWalk ? APILL_GREEN_HEX : APILL_RED_HEX;
        b.pedEwWalk.color.setHex(hex);
        b.pedEwWalk.emissive.setHex(hex);
        b.pedEwWalk.emissiveIntensity = 1.4;
      }
      if (b.pedNsWalk) {
        const hex = j.nsPedWalk ? APILL_GREEN_HEX : APILL_RED_HEX;
        b.pedNsWalk.color.setHex(hex);
        b.pedNsWalk.emissive.setHex(hex);
        b.pedNsWalk.emissiveIntensity = 1.4;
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
    stopLineOffsetM: number = 7.5,
    referenceY?: number
  ): boolean {
    if (!this.enabled || this.junctions.size === 0) return false;
    const maxCheckDist = stopLineOffsetM + 6.5;
    const minCheckDist = stopLineOffsetM - 0.5;
    const approachIsEW = Math.abs(dirX) >= Math.abs(dirZ);

    for (const j of this.junctions.values()) {
      if (referenceY !== undefined && Math.abs(j.position.y - referenceY) > 2.8) {
        continue;
      }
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
    crosswalkRadiusM: number = 11.5,
    referenceY?: number
  ): ApillCrosswalkQueryResult {
    if (!this.enabled || this.junctions.size === 0) {
      return { nearSignalizedCrosswalk: false, allowedToCross: true, nodeId: null, phaseCode: null };
    }
    const rSq = crosswalkRadiusM * crosswalkRadiusM;
    const walkIsEW = Math.abs(walkDirX) >= Math.abs(walkDirZ);

    for (const j of this.junctions.values()) {
      if (referenceY !== undefined && Math.abs(j.position.y - referenceY) > 2.8) {
        continue;
      }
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
