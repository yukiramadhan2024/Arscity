import * as THREE from 'three';
import { RoadNode, RoadEdge, RoadType, ROAD_PROFILES } from './RoadTypes';

export class RoadGraph {
  public nodes: Map<string, RoadNode> = new Map();
  public edges: Map<string, RoadEdge> = new Map();

  private nextNodeId: number = 1;
  private nextEdgeId: number = 1;

  public getOrCreateNode(
    position: THREE.Vector3,
    snapRadius: number = 2.0,
    elevationOffset?: number
  ): RoadNode {
    // Check if near existing node on compatible elevation level
    const existing = this.findClosestNode(position, snapRadius, elevationOffset);
    if (existing) {
      return existing;
    }

    const id = `node_${this.nextNodeId++}`;
    const resolvedElev = elevationOffset ?? 0;
    const node: RoadNode = {
      id,
      position: position.clone(),
      connectedEdgeIds: [],
      ...(resolvedElev !== 0 ? { elevationOffset: resolvedElev } : {})
    };
    this.nodes.set(id, node);
    return node;
  }

  public findClosestNode(
    point: THREE.Vector3,
    maxDist: number = 2.0,
    elevationOffset?: number
  ): RoadNode | null {
    let closest: RoadNode | null = null;
    let minDistSq = maxDist * maxDist;

    for (const node of this.nodes.values()) {
      if (elevationOffset !== undefined) {
        const nodeElev = node.elevationOffset ?? 0;
        if (Math.abs(nodeElev - elevationOffset) > 1.5) continue;
      }
      const dx = node.position.x - point.x;
      const dz = node.position.z - point.z;
      const distSq = dx * dx + dz * dz;
      if (distSq < minDistSq) {
        minDistSq = distSq;
        closest = node;
      }
    }
    return closest;
  }

  public addEdge(
    startNodeId: string,
    endNodeId: string,
    type: RoadType,
    controlPoints?: THREE.Vector3[]
  ): RoadEdge | null {
    if (startNodeId === endNodeId) return null; // Avoid self-loop

    const startNode = this.nodes.get(startNodeId);
    const endNode = this.nodes.get(endNodeId);
    if (!startNode || !endNode) return null;

    // Check if edge already exists between these two
    for (const edgeId of startNode.connectedEdgeIds) {
      const edge = this.edges.get(edgeId);
      if (
        edge &&
        ((edge.startNodeId === startNodeId && edge.endNodeId === endNodeId) ||
          (edge.startNodeId === endNodeId && edge.endNodeId === startNodeId))
      ) {
        return edge; // Edge already exists
      }
    }

    const id = `edge_${this.nextEdgeId++}`;
    const pStart = startNode.position.clone();
    const pEnd = endNode.position.clone();

    // Default control points for cubic Bezier
    let cps = controlPoints;
    if (!cps || cps.length !== 4) {
      const cp1 = new THREE.Vector3().lerpVectors(pStart, pEnd, 0.33);
      const cp2 = new THREE.Vector3().lerpVectors(pStart, pEnd, 0.67);
      cps = [pStart, cp1, cp2, pEnd];
    } else {
      cps[0].copy(pStart);
      cps[3].copy(pEnd);
    }

    const length = this.calculateEdgeLength(cps);
    const startElev = startNode.elevationOffset ?? 0;
    const endElev = endNode.elevationOffset ?? 0;
    const maxElev = Math.max(startElev, endElev);
    const isFlyover = maxElev >= 3.0;
    const isRamp = Math.abs(startElev - endElev) > 0.5;

    const edge: RoadEdge = {
      id,
      startNodeId,
      endNodeId,
      type,
      controlPoints: cps,
      length,
      ...(maxElev > 0 ? {
        elevationOffset: maxElev,
        startElevationOffset: startElev,
        endElevationOffset: endElev,
        isFlyover,
        isRamp,
      } : {})
    };

    this.edges.set(id, edge);
    startNode.connectedEdgeIds.push(id);
    endNode.connectedEdgeIds.push(id);

    return edge;
  }

  public calculateEdgeLength(cps: THREE.Vector3[], samples: number = 20): number {
    let totalLen = 0;
    let prev = this.sampleBezier(cps, 0);

    for (let i = 1; i <= samples; i++) {
      const t = i / samples;
      const current = this.sampleBezier(cps, t);
      totalLen += prev.distanceTo(current);
      prev = current;
    }
    return totalLen;
  }

  public sampleBezier(cps: THREE.Vector3[], t: number): THREE.Vector3 {
    if (!cps || cps.length === 0) return new THREE.Vector3();
    if (cps.length === 1) return cps[0].clone();
    if (cps.length === 2) {
      return new THREE.Vector3().lerpVectors(cps[0], cps[1], t);
    }
    if (cps.length === 3) {
      const u = 1 - t;
      const x = u * u * cps[0].x + 2 * u * t * cps[1].x + t * t * cps[2].x;
      const y = u * u * cps[0].y + 2 * u * t * cps[1].y + t * t * cps[2].y;
      const z = u * u * cps[0].z + 2 * u * t * cps[1].z + t * t * cps[2].z;
      return new THREE.Vector3(x, y, z);
    }

    const p0 = cps[0];
    const p1 = cps[1];
    const p2 = cps[2];
    const p3 = cps[3];

    const u = 1 - t;
    const tt = t * t;
    const uu = u * u;
    const uuu = uu * u;
    const ttt = tt * t;

    const x = uuu * p0.x + 3 * uu * t * p1.x + 3 * u * tt * p2.x + ttt * p3.x;
    const y = uuu * p0.y + 3 * uu * t * p1.y + 3 * u * tt * p2.y + ttt * p3.y;
    const z = uuu * p0.z + 3 * uu * t * p1.z + 3 * u * tt * p2.z + ttt * p3.z;

    return new THREE.Vector3(x, y, z);
  }

  /**
   * Finds the parameter t (0..1) on a cubic Bezier curve that is closest to a given 3D point.
   */
  public findParameterForPointOnBezier(cps: THREE.Vector3[], point: THREE.Vector3): number {
    let bestT = 0.5;
    let bestDistSq = Infinity;
    const samples = 48;
    for (let i = 0; i <= samples; i++) {
      const t = i / samples;
      const pt = this.sampleBezier(cps, t);
      const dx = pt.x - point.x;
      const dz = pt.z - point.z;
      const distSq = dx * dx + dz * dz;
      if (distSq < bestDistSq) {
        bestDistSq = distSq;
        bestT = t;
      }
    }

    let low = Math.max(0, bestT - 1 / samples);
    let high = Math.min(1, bestT + 1 / samples);
    for (let iter = 0; iter < 8; iter++) {
      const tA = low + (high - low) * 0.33;
      const tB = low + (high - low) * 0.67;
      const ptA = this.sampleBezier(cps, tA);
      const ptB = this.sampleBezier(cps, tB);
      const distA = (ptA.x - point.x) ** 2 + (ptA.z - point.z) ** 2;
      const distB = (ptB.x - point.x) ** 2 + (ptB.z - point.z) ** 2;
      if (distA < distB) {
        high = tB;
      } else {
        low = tA;
      }
    }
    return Math.max(0.01, Math.min(0.99, (low + high) * 0.5));
  }

  /**
   * Subdivides a cubic Bezier curve at parameter t into two equivalent cubic Bezier curves
   * using de Casteljau's algorithm.
   */
  public subdivideCubicBezier(
    cps: THREE.Vector3[],
    t: number
  ): { left: THREE.Vector3[]; right: THREE.Vector3[] } {
    const p0 = cps[0].clone();
    const p1 = cps[1].clone();
    const p2 = cps[2].clone();
    const p3 = cps[3].clone();

    const p01 = new THREE.Vector3().lerpVectors(p0, p1, t);
    const p12 = new THREE.Vector3().lerpVectors(p1, p2, t);
    const p23 = new THREE.Vector3().lerpVectors(p2, p3, t);

    const p012 = new THREE.Vector3().lerpVectors(p01, p12, t);
    const p123 = new THREE.Vector3().lerpVectors(p12, p23, t);

    const p0123 = new THREE.Vector3().lerpVectors(p012, p123, t);

    return {
      left: [p0, p01, p012, p0123],
      right: [p0123, p123, p23, p3]
    };
  }

  public removeEdge(edgeId: string): boolean {
    const edge = this.edges.get(edgeId);
    if (!edge) return false;

    // Remove from nodes
    const startNode = this.nodes.get(edge.startNodeId);
    if (startNode) {
      startNode.connectedEdgeIds = startNode.connectedEdgeIds.filter((id) => id !== edgeId);
      if (startNode.connectedEdgeIds.length === 0) {
        this.nodes.delete(startNode.id);
      }
    }

    const endNode = this.nodes.get(edge.endNodeId);
    if (endNode) {
      endNode.connectedEdgeIds = endNode.connectedEdgeIds.filter((id) => id !== edgeId);
      if (endNode.connectedEdgeIds.length === 0) {
        this.nodes.delete(endNode.id);
      }
    }

    this.edges.delete(edgeId);
    return true;
  }

  public getTotalLengthKm(): number {
    let sumMeters = 0;
    for (const edge of this.edges.values()) {
      sumMeters += edge.length;
    }
    return sumMeters / 1000;
  }

  /**
   * Finds the closest node to a 3D point with its distance.
   */
  public findNearestNode(
    point: THREE.Vector3,
    maxDist: number = Infinity,
    elevationOffset?: number
  ): { node: RoadNode; distance: number } | null {
    let closest: RoadNode | null = null;
    let minDist = maxDist;

    for (const node of this.nodes.values()) {
      if (elevationOffset !== undefined) {
        const nodeElev = node.elevationOffset ?? 0;
        if (Math.abs(nodeElev - elevationOffset) > 1.5) continue;
      }
      const dist = new THREE.Vector2(node.position.x - point.x, node.position.z - point.z).length();
      if (dist < minDist) {
        minDist = dist;
        closest = node;
      }
    }

    if (!closest) return null;
    return { node: closest, distance: minDist };
  }

  /**
   * Computes topological network walking distances from an origin point to all reachable nodes
   * using Dijkstra's shortest path algorithm along connected road edges (GlassBox routing).
   */
  public computeNetworkDistancesFromPoint(
    origin: THREE.Vector3,
    maxDistanceMeters: number
  ): Map<string, number> {
    const distances = new Map<string, number>();
    const nearest = this.findNearestNode(origin, 60.0);
    if (!nearest) return distances;

    const startNode = nearest.node;
    const initialDist = nearest.distance;
    if (initialDist > maxDistanceMeters) return distances;

    distances.set(startNode.id, initialDist);

    // Min-priority queue: [nodeId, dist]
    const queue: { nodeId: string; dist: number }[] = [{ nodeId: startNode.id, dist: initialDist }];

    while (queue.length > 0) {
      // Find element with minimum distance
      let minIdx = 0;
      for (let i = 1; i < queue.length; i++) {
        if (queue[i].dist < queue[minIdx].dist) {
          minIdx = i;
        }
      }

      const { nodeId: u, dist: du } = queue.splice(minIdx, 1)[0];
      if (du > (distances.get(u) ?? Infinity)) continue;

      const nodeU = this.nodes.get(u);
      if (!nodeU) continue;

      for (const edgeId of nodeU.connectedEdgeIds) {
        const edge = this.edges.get(edgeId);
        if (!edge) continue;

        const v = edge.startNodeId === u ? edge.endNodeId : edge.startNodeId;
        const edgeLen = edge.length || 0;
        const alt = du + edgeLen;

        if (alt <= maxDistanceMeters) {
          const currentBest = distances.get(v) ?? Infinity;
          if (alt < currentBest) {
            distances.set(v, alt);
            queue.push({ nodeId: v, dist: alt });
          }
        }
      }
    }

    return distances;
  }

  /**
   * Calculates actual walking distance between origin and destination along the road network.
   * Returns null if either point is isolated (>60m from roads) or no connected path exists.
   */
  public getNetworkWalkDistance(
    origin: THREE.Vector3,
    destination: THREE.Vector3,
    maxDistanceMeters: number = 2000
  ): number | null {
    const nearestOrigin = this.findNearestNode(origin, 60.0);
    const nearestDest = this.findNearestNode(destination, 60.0);
    if (!nearestOrigin || !nearestDest) return null;

    if (nearestOrigin.node.id === nearestDest.node.id) {
      const direct = nearestOrigin.distance + nearestDest.distance;
      return direct <= maxDistanceMeters ? direct : null;
    }

    const nodeDistances = this.computeNetworkDistancesFromPoint(origin, maxDistanceMeters);
    const destNodeDist = nodeDistances.get(nearestDest.node.id);
    if (destNodeDist === undefined) return null;

    const totalWalk = destNodeDist + nearestDest.distance;
    return totalWalk <= maxDistanceMeters ? Math.round(totalWalk * 10) / 10 : null;
  }

  /**
   * Retrieves all road edge IDs reachable within a network walking distance from origin.
   */
  public getReachableEdges(origin: THREE.Vector3, maxDistanceMeters: number = 400): Set<string> {
    const reachable = new Set<string>();
    const nodeDists = this.computeNetworkDistancesFromPoint(origin, maxDistanceMeters);
    if (nodeDists.size === 0) return reachable;

    for (const edge of this.edges.values()) {
      const dStart = nodeDists.get(edge.startNodeId);
      const dEnd = nodeDists.get(edge.endNodeId);
      if (dStart !== undefined || dEnd !== undefined) {
        reachable.add(edge.id);
      }
    }

    return reachable;
  }

  /**
   * Computes a unit XZ tangent vector pointing AWAY from `nodeId` along `edge`.
   */
  public getEdgeIncidentTangent(edge: RoadEdge, nodeId: string): THREE.Vector3 {
    const dir = new THREE.Vector3();
    const isStart = edge.startNodeId === nodeId;
    const isEnd = edge.endNodeId === nodeId;

    if (edge.controlPoints && edge.controlPoints.length >= 2) {
      if (isStart) {
        const p0 = this.sampleBezier(edge.controlPoints, 0);
        const p1 = this.sampleBezier(edge.controlPoints, 0.06);
        dir.subVectors(p1, p0);
      } else if (isEnd) {
        const p1 = this.sampleBezier(edge.controlPoints, 1);
        const p0 = this.sampleBezier(edge.controlPoints, 0.94);
        dir.subVectors(p0, p1);
      }
    }
    dir.y = 0;

    if (dir.lengthSq() < 1e-6) {
      const otherId = isStart ? edge.endNodeId : edge.startNodeId;
      const nA = this.nodes.get(nodeId);
      const nB = this.nodes.get(otherId);
      if (nA && nB) {
        dir.subVectors(nB.position, nA.position);
        dir.y = 0;
      }
    }
    return dir.lengthSq() > 1e-6 ? dir.normalize() : new THREE.Vector3(1, 0, 0);
  }

  /**
   * Computes smooth C1 Hermite elevation offset (0m ground / +6m flyover / transition ramp)
   * at parameter t (0..1) along an edge.
   */
  public getEdgeElevationOffsetAt(edge: RoadEdge, t: number): number {
    const startNode = this.nodes.get(edge.startNodeId);
    const endNode = this.nodes.get(edge.endNodeId);
    const e0 = edge.startElevationOffset ?? startNode?.elevationOffset ?? edge.elevationOffset ?? 0;
    const e1 = edge.endElevationOffset ?? endNode?.elevationOffset ?? edge.elevationOffset ?? 0;
    if (Math.abs(e0) < 1e-4 && Math.abs(e1) < 1e-4) return 0;
    if (Math.abs(e0 - e1) < 1e-4) return e0;
    const u = THREE.MathUtils.clamp(t, 0, 1);
    const smooth = u * u * (3 - 2 * u);
    return e0 + (e1 - e0) * smooth;
  }

  /**
   * Finds the closest point on any road edge within maxDist.
   * Samples Bezier curves accurately so snapping works along curved roads.
   */
  public findNearestEdgePoint(
    point: THREE.Vector3,
    maxDist?: number,
    elevationOffset?: number
  ): { edge: RoadEdge; point: THREE.Vector3; distance: number } | null {
    let bestMatch: { edge: RoadEdge; point: THREE.Vector3; distance: number } | null = null;
    let minDistance = Infinity;

    for (const edge of this.edges.values()) {
      if (!edge.controlPoints || edge.controlPoints.length < 2) continue;
      const profile = ROAD_PROFILES[edge.type];
      const edgeWidth = profile ? profile.width : 8.0;
      const allowedDist = maxDist !== undefined ? maxDist : Math.max(5.0, edgeWidth * 0.5 + 2.0);
      const steps = edge.controlPoints.length > 2 ? 16 : 1;
      let pA = this.sampleBezier(edge.controlPoints, 0);

      for (let s = 1; s <= steps; s++) {
        const pB = this.sampleBezier(edge.controlPoints, s / steps);

        const dx = pB.x - pA.x;
        const dz = pB.z - pA.z;
        const segLenSq = dx * dx + dz * dz;
        if (segLenSq >= 0.0001) {
          let t = ((point.x - pA.x) * dx + (point.z - pA.z) * dz) / segLenSq;
          t = Math.max(0, Math.min(1, t));

          const globalT = (s - 1 + t) / steps;
          if (elevationOffset !== undefined) {
            const edgeElevAt = this.getEdgeElevationOffsetAt(edge, globalT);
            if (Math.abs(edgeElevAt - elevationOffset) > 1.5) {
              pA = pB;
              continue;
            }
          }

          const projX = pA.x + t * dx;
          const projZ = pA.z + t * dz;
          const dist = Math.hypot(point.x - projX, point.z - projZ);

          if (dist <= allowedDist && dist < minDistance) {
            minDistance = dist;
            bestMatch = {
              edge,
              point: new THREE.Vector3(projX, 0, projZ),
              distance: dist
            };
          }
        }
        pA = pB;
      }
    }

    return bestMatch;
  }

  /**
   * Determines if a node is a true roadway junction (valency >= 3 or sharp turn < 150 deg)
   * vs a collinear / smoothly tangential continuation node.
   */
  public isJunctionNode(nodeId: string): boolean {
    const node = this.nodes.get(nodeId);
    if (!node || node.connectedEdgeIds.length < 2) return false;
    if (node.connectedEdgeIds.length >= 3) return true;

    // Node with exactly 2 edges: compare true incident Bezier tangents at the node
    const e1 = this.edges.get(node.connectedEdgeIds[0]);
    const e2 = this.edges.get(node.connectedEdgeIds[1]);
    if (!e1 || !e2) return false;

    const d1 = this.getEdgeIncidentTangent(e1, node.id);
    const d2 = this.getEdgeIncidentTangent(e2, node.id);
    // Dot product > -0.85 means sharp bend (< 150 deg), requiring intersection fillet treatment
    return d1.dot(d2) > -0.85;
  }

  /**
   * Splits an existing edge at a given 3D position, creating a new junction node
   * and replacing the edge with two connected sub-edges.
   */
  public splitEdgeAtPoint(
    edgeId: string,
    splitPoint: THREE.Vector3
  ): { node: RoadNode; edge1: RoadEdge | null; edge2: RoadEdge | null } | null {
    const edge = this.edges.get(edgeId);
    if (!edge) return null;

    const startNode = this.nodes.get(edge.startNodeId);
    const endNode = this.nodes.get(edge.endNodeId);
    if (!startNode || !endNode) return null;

    // If split point is within 2.5m (XZ) of an existing endpoint node, reuse it without splitting
    if (Math.hypot(startNode.position.x - splitPoint.x, startNode.position.z - splitPoint.z) <= 2.5) {
      return { node: startNode, edge1: edge, edge2: null };
    }
    if (Math.hypot(endNode.position.x - splitPoint.x, endNode.position.z - splitPoint.z) <= 2.5) {
      return { node: endNode, edge1: edge, edge2: null };
    }

    const roadType = edge.type;
    const customProfile = edge.customProfile;

    const splitT = edge.controlPoints && edge.controlPoints.length === 4
      ? this.findParameterForPointOnBezier(edge.controlPoints, splitPoint)
      : 0.5;
    const edgeStartElev = edge.startElevationOffset ?? startNode.elevationOffset ?? edge.elevationOffset ?? 0;
    const edgeEndElev = edge.endElevationOffset ?? endNode.elevationOffset ?? edge.elevationOffset ?? 0;
    const splitElev = this.getEdgeElevationOffsetAt(edge, splitT);

    // Create split node at the intersection point on matching elevation
    const splitNode = this.getOrCreateNode(splitPoint, 1.5, splitElev);
    if (splitElev > 0 && splitNode.elevationOffset === undefined) {
      splitNode.elevationOffset = splitElev;
    }

    let cps1: THREE.Vector3[] | undefined;
    let cps2: THREE.Vector3[] | undefined;

    if (edge.controlPoints && edge.controlPoints.length === 4) {
      const sub = this.subdivideCubicBezier(edge.controlPoints, splitT);
      cps1 = sub.left;
      cps2 = sub.right;
    }

    // Add two new edges connecting startNode -> splitNode and splitNode -> endNode BEFORE removing old edge
    // (prevents removeEdge from deleting startNode/endNode as temporary orphans)
    const edge1 = this.addEdge(startNode.id, splitNode.id, roadType, cps1);
    if (edge1) {
      if (edge.name) edge1.name = edge.name;
      if (customProfile) edge1.customProfile = { ...customProfile };
      if (edge.disableCulDeSac) edge1.disableCulDeSac = true;
      if (typeof edge.culDeSacOuterRadius === 'number') edge1.culDeSacOuterRadius = edge.culDeSacOuterRadius;
      const maxE1 = Math.max(edgeStartElev, splitElev);
      if (maxE1 > 0 || edgeStartElev > 0 || splitElev > 0) {
        edge1.startElevationOffset = edgeStartElev;
        edge1.endElevationOffset = splitElev;
        edge1.elevationOffset = maxE1;
        edge1.isFlyover = maxE1 >= 3.0;
        edge1.isRamp = Math.abs(edgeStartElev - splitElev) > 0.5;
      }
    }

    const edge2 = this.addEdge(splitNode.id, endNode.id, roadType, cps2);
    if (edge2) {
      if (edge.name) edge2.name = edge.name;
      if (customProfile) edge2.customProfile = { ...customProfile };
      if (edge.disableCulDeSac) edge2.disableCulDeSac = true;
      if (typeof edge.culDeSacOuterRadius === 'number') edge2.culDeSacOuterRadius = edge.culDeSacOuterRadius;
      const maxE2 = Math.max(splitElev, edgeEndElev);
      if (maxE2 > 0 || splitElev > 0 || edgeEndElev > 0) {
        edge2.startElevationOffset = splitElev;
        edge2.endElevationOffset = edgeEndElev;
        edge2.elevationOffset = maxE2;
        edge2.isFlyover = maxE2 >= 3.0;
        edge2.isRamp = Math.abs(splitElev - edgeEndElev) > 0.5;
      }
    }

    // Remove the old unsplit edge
    this.removeEdge(edgeId);

    return { node: splitNode, edge1, edge2 };
  }

  /**
   * Finds all 2D planar intersections between a candidate road (line segment or Bezier curve)
   * and existing road edges (sampling curves into accurate polylines).
   * Skips grade-separated flyovers whose vertical clearance differs by >= 3.0m.
   */
  public findCrossings(
    start: THREE.Vector3,
    end: THREE.Vector3,
    candidateControlPoints?: THREE.Vector3[],
    startElevationOffset: number = 0,
    endElevationOffset: number = 0
  ): { edge: RoadEdge; point: THREE.Vector3; t: number }[] {
    const crossings: { edge: RoadEdge; point: THREE.Vector3; t: number }[] = [];
    const candidatePts: THREE.Vector3[] = [];

    if (candidateControlPoints && candidateControlPoints.length >= 3) {
      const cSteps = 16;
      for (let i = 0; i <= cSteps; i++) {
        candidatePts.push(this.sampleBezier(candidateControlPoints, i / cSteps));
      }
    } else {
      candidatePts.push(start, end);
    }

    const candidateSegCount = candidatePts.length - 1;
    if (candidateSegCount <= 0) return crossings;
    if (start.distanceToSquared(end) < 1.0 && candidateSegCount === 1) return crossings;

    for (const edge of this.edges.values()) {
      if (!edge.controlPoints || edge.controlPoints.length < 2) continue;
      const edgeSteps = edge.controlPoints.length > 2 ? 16 : 1;
      const edgeSamples: THREE.Vector3[] = [];
      for (let s = 0; s <= edgeSteps; s++) {
        edgeSamples.push(this.sampleBezier(edge.controlPoints, s / edgeSteps));
      }

      for (let cSeg = 0; cSeg < candidateSegCount; cSeg++) {
        const cA = candidatePts[cSeg];
        const cB = candidatePts[cSeg + 1];
        const dx1 = cB.x - cA.x;
        const dz1 = cB.z - cA.z;
        if (dx1 * dx1 + dz1 * dz1 < 0.001) continue;

        for (let i = 0; i < edgeSteps; i++) {
          const pA = edgeSamples[i];
          const pB = edgeSamples[i + 1];
          const dx2 = pB.x - pA.x;
          const dz2 = pB.z - pA.z;

          const denom = dx1 * dz2 - dz1 * dx2;
          if (Math.abs(denom) < 1e-5) continue;

          const ox = pA.x - cA.x;
          const oz = pA.z - cA.z;
          const localT1 = (ox * dz2 - oz * dx2) / denom;
          const localT2 = (ox * dz1 - oz * dx1) / denom;

          if (localT1 < -1e-4 || localT1 > 1 + 1e-4 || localT2 < -1e-4 || localT2 > 1 + 1e-4) {
            continue;
          }

          const globalT1 = (cSeg + THREE.MathUtils.clamp(localT1, 0, 1)) / candidateSegCount;
          const globalT2 = (i + THREE.MathUtils.clamp(localT2, 0, 1)) / edgeSteps;

          // Interior intersection excluding exact node endpoints
          if (globalT1 > 0.03 && globalT1 < 0.97 && globalT2 > 0.03 && globalT2 < 0.97) {
            // Grade-separation check: Flyovers / ramps whose vertical clearance differs by > 1.5m never create a planar junction
            const u1 = THREE.MathUtils.clamp(globalT1, 0, 1);
            const smooth1 = u1 * u1 * (3 - 2 * u1);
            const candElevAt = startElevationOffset + (endElevationOffset - startElevationOffset) * smooth1;
            const edgeElevAt = this.getEdgeElevationOffsetAt(edge, globalT2);
            if (Math.abs(candElevAt - edgeElevAt) > 1.5) {
              continue;
            }

            const ix = cA.x + localT1 * dx1;
            const iz = cA.z + localT1 * dz1;
            crossings.push({
              edge,
              point: new THREE.Vector3(ix, 0, iz),
              t: globalT1
            });
          }
        }
      }
    }

    // Sort by parameter t1 from start to end
    crossings.sort((a, b) => a.t - b.t);

    // Deduplicate any crossings that are within 1.5m of each other
    const filtered: typeof crossings = [];
    for (const c of crossings) {
      if (filtered.length === 0) {
        filtered.push(c);
      } else {
        const last = filtered[filtered.length - 1];
        if (last.point.distanceTo(c.point) > 1.5) {
          filtered.push(c);
        }
      }
    }

    return filtered;
  }
}
