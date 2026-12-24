import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { RoadGraph } from '../roads/RoadGraph';
import type { RoadEdge } from '../roads/RoadTypes';
import { ROAD_PROFILES } from '../roads/RoadTypes';
import { RoadGeometryBuilder } from '../roads/RoadGeometryBuilder';
import type { Terrain } from '../world/Terrain';
import type { UrbanLifeDensity } from './AmbientTrafficSystem';

export interface CyclistAgentState {
  id: number;
  edgeId: string;
  t: number; // 0..1 along cycle edge
  direction: 1 | -1;
  maxSpeed: number; // m/s (~4.5..6.2 m/s = 16..22 km/h)
  currentSpeed: number;
  laneOffset: number; // Left-hand lane offset within 3.0m cycle track
  position: THREE.Vector3;
  headingYaw: number;
  pitch: number;
  pedalPhase: number;
  frameColorHex: number;
  jerseyColorHex: number;
}

const CYCLIST_FRAME_PALETTE = [
  0xd3effa, // Seal Blue commuter bike
  0xfc8296, // Crimson Pink city bike
  0x0a2e5b, // Nusantara Navy road bike
  0x22c55e, // Eco Green bike
  0xf59e0b, // Warm Amber foldie
  0xe2e8f0, // Matte Silver aluminum
] as const;

const CYCLIST_JERSEY_PALETTE = [
  0x0a2e5b, // Navy jersey
  0xd3effa, // Seal Blue windbreaker
  0xfc8296, // Crimson Pink jersey
  0x475569, // Slate athletic tee
  0x3b6e5c, // Tropical Sage jersey
  0xead9c5, // Warm Sand tee
] as const;

function seededHash(seed: number): number {
  const x = Math.sin(seed * 12.9898 + 78.233) * 43758.5453;
  return x - Math.floor(x);
}

function normalizeForMerge(geo: THREE.BufferGeometry): THREE.BufferGeometry {
  const g = geo.index ? geo.toNonIndexed() : geo.clone();
  if (!g.attributes.normal) g.computeVertexNormals();
  if (!g.attributes.uv) {
    g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(g.attributes.position.count * 2), 2));
  }
  geo.dispose();
  return g;
}

/**
 * Builds GPU-instanced geometries for Nusantara urban commuter cyclists:
 * - Bicycle diamond frame + handlebars + saddle
 * - Front & rear spoked tires (combined static wheelset geometry)
 * - Articulated leaning cyclist rider + helmet + arms/legs
 */
function buildCyclistGeometries(): {
  frameGeo: THREE.BufferGeometry;
  wheelsGeo: THREE.BufferGeometry;
  riderGeo: THREE.BufferGeometry;
  shadowGeo: THREE.BufferGeometry;
} {
  // 1. Bicycle diamond frame + fork + handlebars (local +Z = forward, Y=0 = tire ground contact)
  const frameParts: THREE.BufferGeometry[] = [];
  const topTube = new THREE.CylinderGeometry(0.022, 0.022, 0.62, 6);
  topTube.rotateX(Math.PI * 0.5);
  topTube.translate(0, 0.72, 0.02);
  frameParts.push(normalizeForMerge(topTube));

  const downTube = new THREE.CylinderGeometry(0.024, 0.024, 0.68, 6);
  downTube.rotateX(0.95);
  downTube.translate(0, 0.52, 0.09);
  frameParts.push(normalizeForMerge(downTube));

  const seatTube = new THREE.CylinderGeometry(0.022, 0.022, 0.58, 6);
  seatTube.rotateX(-0.22);
  seatTube.translate(0, 0.58, -0.22);
  frameParts.push(normalizeForMerge(seatTube));

  const fork = new THREE.CylinderGeometry(0.022, 0.018, 0.66, 6);
  fork.rotateX(-0.24);
  fork.translate(0, 0.58, 0.36);
  frameParts.push(normalizeForMerge(fork));

  const handlebar = new THREE.CylinderGeometry(0.018, 0.018, 0.52, 6);
  handlebar.rotateZ(Math.PI * 0.5);
  handlebar.translate(0, 0.90, 0.34);
  frameParts.push(normalizeForMerge(handlebar));

  const saddle = new THREE.BoxGeometry(0.14, 0.05, 0.24);
  saddle.translate(0, 0.89, -0.26);
  frameParts.push(normalizeForMerge(saddle));

  const frameGeo = mergeGeometries(frameParts, false)!;
  frameParts.forEach((p) => p.dispose());

  // 2. Front & Rear Bicycle Wheels (radius 0.33m, oriented along YZ plane)
  const wheelParts: THREE.BufferGeometry[] = [];
  for (const zOff of [-0.52, 0.52]) {
    const tire = new THREE.TorusGeometry(0.31, 0.036, 7, 16);
    tire.rotateY(Math.PI * 0.5);
    tire.translate(0, 0.33, zOff);
    wheelParts.push(normalizeForMerge(tire));

    const hub = new THREE.CylinderGeometry(0.04, 0.04, 0.08, 8);
    hub.rotateZ(Math.PI * 0.5);
    hub.translate(0, 0.33, zOff);
    wheelParts.push(normalizeForMerge(hub));
  }
  const wheelsGeo = mergeGeometries(wheelParts, false)!;
  wheelParts.forEach((p) => p.dispose());

  // 3. Rider silhouette (leaning forward torso, helmeted head, arms reaching handlebars, pedaling legs)
  const riderParts: THREE.BufferGeometry[] = [];
  const torso = new THREE.BoxGeometry(0.32, 0.50, 0.22);
  torso.rotateX(0.36);
  torso.translate(0, 1.24, -0.10);
  riderParts.push(normalizeForMerge(torso));

  const helmet = new THREE.SphereGeometry(0.135, 10, 8);
  helmet.scale(0.95, 0.92, 1.12);
  helmet.translate(0, 1.58, 0.05);
  riderParts.push(normalizeForMerge(helmet));

  for (const side of [-1, 1] as const) {
    const arm = new THREE.CylinderGeometry(0.042, 0.035, 0.48, 6);
    arm.rotateX(1.12);
    arm.translate(side * 0.20, 1.12, 0.14);
    riderParts.push(normalizeForMerge(arm));

    const leg = new THREE.CylinderGeometry(0.062, 0.045, 0.56, 6);
    leg.rotateX(side === -1 ? -0.25 : 0.25);
    leg.translate(side * 0.11, 0.72, side === -1 ? -0.14 : -0.02);
    riderParts.push(normalizeForMerge(leg));
  }
  const riderGeo = mergeGeometries(riderParts, false)!;
  riderParts.forEach((p) => p.dispose());

  // 4. Soft ground shadow quad beneath bicycle
  const shadowGeo = new THREE.PlaneGeometry(0.65, 1.65);
  shadowGeo.rotateX(-Math.PI * 0.5);
  shadowGeo.translate(0, 0.025, 0);

  return { frameGeo, wheelsGeo, riderGeo, shadowGeo };
}

/**
 * AmbientCyclistSystem — Arscity v8.5 Gate 1
 *
 * GPU-instanced active cyclists riding smoothly on `cycle` roads (`ROAD_PROFILES.cycle`).
 * Respects `noVehicles` & `urbanLifeEnabled` settings, time-of-day cycling peaks,
 * multi-level (+6m) cycle flyovers/ramps, and safe headway spacing.
 */
export class AmbientCyclistSystem {
  public static readonly DEFAULT_CAPACITY = 64;
  public static readonly MIN_HEADWAY_M = 3.2;

  private scene: THREE.Scene;
  private graph: RoadGraph | null = null;
  private terrain: Terrain | null = null;
  private readonly capacity: number;

  public readonly rootGroup: THREE.Group;
  public readonly frameMesh: THREE.InstancedMesh;
  public readonly wheelsMesh: THREE.InstancedMesh;
  public readonly riderMesh: THREE.InstancedMesh;
  public readonly shadowMesh: THREE.InstancedMesh;

  public enabled: boolean = true;
  public density: UrbanLifeDensity = 'normal';
  public currentHour: number = 10.0;
  public agents: CyclistAgentState[] = [];

  private readonly _dummyMat = new THREE.Matrix4();
  private readonly _dummyPos = new THREE.Vector3();
  private readonly _dummyQuat = new THREE.Quaternion();
  private readonly _dummyEuler = new THREE.Euler(0, 0, 0, 'YXZ');
  private readonly _dummyScale = new THREE.Vector3(1, 1, 1);
  private readonly _tmpColor = new THREE.Color();
  private simTick: number = 0;

  constructor(
    scene: THREE.Scene,
    graph: RoadGraph | null = null,
    terrain: Terrain | null = null,
    capacity: number = AmbientCyclistSystem.DEFAULT_CAPACITY
  ) {
    this.scene = scene;
    this.graph = graph;
    this.terrain = terrain;
    this.capacity = Math.max(8, capacity);

    this.rootGroup = new THREE.Group();
    this.rootGroup.name = 'AmbientCyclistSystemGroup';
    this.scene.add(this.rootGroup);

    const { frameGeo, wheelsGeo, riderGeo, shadowGeo } = buildCyclistGeometries();

    const frameMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      roughness: 0.42,
      metalness: 0.32,
    });
    const wheelsMat = new THREE.MeshStandardMaterial({
      color: 0x1e293b,
      roughness: 0.78,
      metalness: 0.15,
    });
    const riderMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      roughness: 0.72,
      metalness: 0.04,
    });
    const shadowMat = new THREE.MeshBasicMaterial({
      color: 0x071a38,
      transparent: true,
      opacity: 0.28,
      depthWrite: false,
    });

    this.frameMesh = new THREE.InstancedMesh(frameGeo, frameMat, this.capacity);
    this.frameMesh.name = 'InstancedCyclistFrames';
    this.frameMesh.castShadow = true;
    this.frameMesh.receiveShadow = false;
    this.frameMesh.frustumCulled = false;
    this.frameMesh.count = 0;

    this.wheelsMesh = new THREE.InstancedMesh(wheelsGeo, wheelsMat, this.capacity);
    this.wheelsMesh.name = 'InstancedCyclistWheels';
    this.wheelsMesh.castShadow = false;
    this.wheelsMesh.receiveShadow = false;
    this.wheelsMesh.frustumCulled = false;
    this.wheelsMesh.count = 0;

    this.riderMesh = new THREE.InstancedMesh(riderGeo, riderMat, this.capacity);
    this.riderMesh.name = 'InstancedCyclistRiders';
    this.riderMesh.castShadow = true;
    this.riderMesh.receiveShadow = false;
    this.riderMesh.frustumCulled = false;
    this.riderMesh.count = 0;

    this.shadowMesh = new THREE.InstancedMesh(shadowGeo, shadowMat, this.capacity);
    this.shadowMesh.name = 'InstancedCyclistShadows';
    this.shadowMesh.frustumCulled = false;
    this.shadowMesh.count = 0;

    this.rootGroup.add(this.frameMesh, this.wheelsMesh, this.riderMesh, this.shadowMesh);

    if (this.graph) {
      this.rebuildAgents();
    }
  }

  public setGraph(graph: RoadGraph | null, terrain?: Terrain | null): void {
    this.graph = graph;
    if (terrain !== undefined) this.terrain = terrain;
    this.rebuildAgents();
  }

  public setEnabled(enabled: boolean): void {
    this.enabled = enabled;
    this.rootGroup.visible = enabled;
    if (!enabled) {
      this.zeroAllMeshCounts();
    } else if (this.agents.length === 0 && this.graph) {
      this.rebuildAgents();
    } else {
      this.syncInstanceMatrices(true);
    }
  }

  public setDensity(density: UrbanLifeDensity): void {
    if (this.density === density) return;
    this.density = density;
    this.rebuildAgents();
  }

  public setTimeOfDay(hour: number): void {
    this.currentHour = ((hour % 24) + 24) % 24;
  }

  public getCycleEdges(): RoadEdge[] {
    if (!this.graph) return [];
    const out: RoadEdge[] = [];
    for (const edge of this.graph.edges.values()) {
      if (edge.type === 'cycle' && edge.length >= 4.0) {
        out.push(edge);
      }
    }
    return out;
  }

  private getTimeActivityMultiplier(): number {
    const h = this.currentHour;
    if ((h >= 6.0 && h <= 9.5) || (h >= 15.5 && h <= 19.0)) return 1.0; // Morning/afternoon Nusantara cycling peak
    if (h > 9.5 && h < 15.5) return 0.65;
    if (h > 19.0 && h <= 22.0) return 0.45;
    return 0.15; // Late night
  }

  private zeroAllMeshCounts(): void {
    this.frameMesh.count = 0;
    this.wheelsMesh.count = 0;
    this.riderMesh.count = 0;
    this.shadowMesh.count = 0;
  }

  public rebuildAgents(): void {
    this.agents = [];
    if (!this.graph) {
      this.zeroAllMeshCounts();
      return;
    }

    const cycleEdges = this.getCycleEdges();
    if (cycleEdges.length === 0) {
      this.zeroAllMeshCounts();
      return;
    }

    let totalLen = 0;
    for (const e of cycleEdges) totalLen += e.length;

    const densityScale = this.density === 'low' ? 0.55 : this.density === 'high' ? 1.45 : 1.0;
    const rawTarget = Math.max(2, Math.round((totalLen / 22.0) * densityScale));
    const targetCount = Math.min(this.capacity, rawTarget);

    for (let i = 0; i < targetCount; i++) {
      const edge = cycleEdges[i % cycleEdges.length];
      const profile = { ...ROAD_PROFILES[edge.type], ...edge.customProfile };
      const halfW = (profile.width || ROAD_PROFILES.cycle.width) * 0.5;
      const direction: 1 | -1 = i % 2 === 0 ? 1 : -1;
      const laneOffset = Math.min(halfW - 0.45, Math.max(0.45, halfW * 0.46));
      const t = 0.08 + seededHash((i + 1) * 41 + edge.length) * 0.84;
      const maxSpeed = 4.4 + seededHash((i + 1) * 73) * 1.9; // 16..22.5 km/h

      const agent: CyclistAgentState = {
        id: i + 1,
        edgeId: edge.id,
        t,
        direction,
        maxSpeed,
        currentSpeed: maxSpeed * 0.85,
        laneOffset,
        position: new THREE.Vector3(),
        headingYaw: 0,
        pitch: 0,
        pedalPhase: seededHash((i + 1) * 19) * Math.PI * 2,
        frameColorHex: CYCLIST_FRAME_PALETTE[i % CYCLIST_FRAME_PALETTE.length],
        jerseyColorHex: CYCLIST_JERSEY_PALETTE[(i * 3 + 1) % CYCLIST_JERSEY_PALETTE.length],
      };

      this.placeAgentOnEdge(agent, edge);
      this.agents.push(agent);
    }

    if (this.enabled) {
      this.syncInstanceMatrices(true);
    } else {
      this.zeroAllMeshCounts();
    }
  }

  private placeAgentOnEdge(agent: CyclistAgentState, edge: RoadEdge): void {
    if (!this.graph) return;
    const t = THREE.MathUtils.clamp(agent.t, 0.005, 0.995);
    const dt = Math.min(0.03, 0.9 / Math.max(edge.length, 2.0));
    const t0 = THREE.MathUtils.clamp(t - dt * agent.direction, 0, 1);
    const t1 = THREE.MathUtils.clamp(t + dt * agent.direction, 0, 1);

    const pCenter = this.graph.sampleBezier(edge.controlPoints, t);
    const pBack = this.graph.sampleBezier(edge.controlPoints, t0);
    const pAhead = this.graph.sampleBezier(edge.controlPoints, t1);

    const tx = pAhead.x - pBack.x;
    const tz = pAhead.z - pBack.z;
    const horizLen = Math.hypot(tx, tz) || 1;
    const dirX = tx / horizLen;
    const dirZ = tz / horizLen;

    // Indonesian LHT left-hand normal
    const leftX = dirZ;
    const leftZ = -dirX;
    const wx = pCenter.x + leftX * agent.laneOffset;
    const wz = pCenter.z + leftZ * agent.laneOffset;

    const yFront = RoadGeometryBuilder.sampleEdgeElevationY(edge, this.graph, t1, this.terrain);
    const yRear = RoadGeometryBuilder.sampleEdgeElevationY(edge, this.graph, t0, this.terrain);
    const wy = (yFront + yRear) * 0.5;

    agent.position.set(wx, wy, wz);
    agent.headingYaw = Math.atan2(dirX, dirZ);
    agent.pitch = Math.atan2(yFront - yRear, Math.max(0.25, horizLen));
  }

  public update(deltaTime: number): void {
    if (!this.enabled || !this.graph || this.agents.length === 0) {
      if (!this.enabled) this.zeroAllMeshCounts();
      return;
    }

    const dt = Math.min(Math.max(deltaTime, 0), 0.1);
    if (dt <= 0) return;
    this.simTick++;

    const activeCount = this.getActiveCount();
    for (let i = 0; i < activeCount; i++) {
      const a = this.agents[i];
      const edge = this.graph.edges.get(a.edgeId);
      if (!edge || edge.type !== 'cycle') continue;

      // Headway check against cyclists ahead on the same direction/edge
      let targetSpeed = a.maxSpeed;
      const fx = Math.sin(a.headingYaw);
      const fz = Math.cos(a.headingYaw);
      for (let j = 0; j < activeCount; j++) {
        if (i === j) continue;
        const other = this.agents[j];
        if (Math.abs(other.position.y - a.position.y) >= 2.5) continue;
        const dx = other.position.x - a.position.x;
        const dz = other.position.z - a.position.z;
        const d = Math.hypot(dx, dz);
        if (d > 0.05 && d < AmbientCyclistSystem.MIN_HEADWAY_M) {
          const dot = (dx * fx + dz * fz) / d;
          if (dot > 0.65) {
            targetSpeed = Math.min(targetSpeed, other.currentSpeed * 0.85);
          }
        }
      }

      a.currentSpeed = THREE.MathUtils.lerp(a.currentSpeed, targetSpeed, Math.min(1, dt * 4.5));
      a.pedalPhase += dt * Math.max(2.5, a.currentSpeed * 1.9);

      const deltaT = (a.currentSpeed * dt) / Math.max(edge.length, 1.0);
      const nextT = a.t + deltaT * a.direction;

      if (nextT >= 0.98 || nextT <= 0.02) {
        const nodeId = a.direction === 1 ? edge.endNodeId : edge.startNodeId;
        const node = this.graph.nodes.get(nodeId);
        const connectedCycleEdges = node
          ? node.connectedEdgeIds
              .filter((eid) => eid !== edge.id)
              .map((eid) => this.graph!.edges.get(eid))
              .filter((e): e is RoadEdge => Boolean(e && e.type === 'cycle' && e.length >= 4.0))
          : [];

        if (connectedCycleEdges.length > 0) {
          const pick = connectedCycleEdges[(a.id + this.simTick) % connectedCycleEdges.length];
          a.edgeId = pick.id;
          a.direction = pick.startNodeId === nodeId ? 1 : -1;
          a.t = a.direction === 1 ? 0.03 : 0.97;
          this.placeAgentOnEdge(a, pick);
        } else {
          // Turn around cleanly at dead-end of cycle lane
          a.direction = a.direction === 1 ? -1 : 1;
          a.t = a.direction === 1 ? 0.03 : 0.97;
          this.placeAgentOnEdge(a, edge);
        }
      } else {
        a.t = nextT;
        this.placeAgentOnEdge(a, edge);
      }
    }

    this.syncInstanceMatrices(false);
  }

  public getActiveCount(): number {
    if (!this.enabled || this.agents.length === 0) return 0;
    const mult = this.getTimeActivityMultiplier();
    return Math.min(this.capacity, Math.max(1, Math.round(this.agents.length * mult)));
  }

  private syncInstanceMatrices(updateColors: boolean): void {
    const count = this.getActiveCount();
    this.frameMesh.count = count;
    this.wheelsMesh.count = count;
    this.riderMesh.count = count;
    this.shadowMesh.count = count;

    for (let i = 0; i < count; i++) {
      const a = this.agents[i];
      const bobY = Math.abs(Math.sin(a.pedalPhase)) * 0.035;
      const rollSway = Math.sin(a.pedalPhase) * 0.045;

      this._dummyPos.set(a.position.x, a.position.y, a.position.z);
      this._dummyEuler.set(-a.pitch, a.headingYaw, rollSway, 'YXZ');
      this._dummyQuat.setFromEuler(this._dummyEuler);
      this._dummyMat.compose(this._dummyPos, this._dummyQuat, this._dummyScale);

      this.frameMesh.setMatrixAt(i, this._dummyMat);
      this.wheelsMesh.setMatrixAt(i, this._dummyMat);

      this._dummyPos.y += bobY;
      this._dummyMat.compose(this._dummyPos, this._dummyQuat, this._dummyScale);
      this.riderMesh.setMatrixAt(i, this._dummyMat);

      this._dummyPos.set(a.position.x, a.position.y + 0.01, a.position.z);
      this._dummyEuler.set(0, a.headingYaw, 0, 'YXZ');
      this._dummyQuat.setFromEuler(this._dummyEuler);
      this._dummyMat.compose(this._dummyPos, this._dummyQuat, this._dummyScale);
      this.shadowMesh.setMatrixAt(i, this._dummyMat);

      if (updateColors) {
        this._tmpColor.setHex(a.frameColorHex);
        this.frameMesh.setColorAt(i, this._tmpColor);
        this._tmpColor.setHex(a.jerseyColorHex);
        this.riderMesh.setColorAt(i, this._tmpColor);
      }
    }

    this.frameMesh.instanceMatrix.needsUpdate = true;
    this.wheelsMesh.instanceMatrix.needsUpdate = true;
    this.riderMesh.instanceMatrix.needsUpdate = true;
    this.shadowMesh.instanceMatrix.needsUpdate = true;
    if (updateColors) {
      for (let i = 0; i < this.agents.length && i < this.capacity; i++) {
        const a = this.agents[i];
        this._tmpColor.setHex(a.frameColorHex);
        this.frameMesh.setColorAt(i, this._tmpColor);
        this._tmpColor.setHex(a.jerseyColorHex);
        this.riderMesh.setColorAt(i, this._tmpColor);
      }
      if (this.frameMesh.instanceColor) this.frameMesh.instanceColor.needsUpdate = true;
      if (this.riderMesh.instanceColor) this.riderMesh.instanceColor.needsUpdate = true;
    }
  }

  public clearAll(): void {
    this.agents = [];
    this.zeroAllMeshCounts();
  }

  public dispose(): void {
    this.frameMesh.geometry.dispose();
    (this.frameMesh.material as THREE.Material).dispose();
    this.wheelsMesh.geometry.dispose();
    (this.wheelsMesh.material as THREE.Material).dispose();
    this.riderMesh.geometry.dispose();
    (this.riderMesh.material as THREE.Material).dispose();
    this.shadowMesh.geometry.dispose();
    (this.shadowMesh.material as THREE.Material).dispose();
    if (this.rootGroup.parent) {
      this.rootGroup.parent.remove(this.rootGroup);
    }
  }
}
