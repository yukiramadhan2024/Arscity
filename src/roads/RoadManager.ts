import * as THREE from 'three';
import { RoadGraph } from './RoadGraph';
import { RoadNode, RoadEdge, RoadType, RoadProfile, ROAD_PROFILES } from './RoadTypes';
import { RoadGeometryBuilder } from './RoadGeometryBuilder';
import { IntersectionBuilder } from './IntersectionBuilder';
import { Terrain } from '../world/Terrain';
import { InstancedWorldBatcher } from '../world/InstancedWorldBatcher';
import { constructionAnimator } from '../core/ConstructionAnimator';
import { WasmCoreBridge, WasmCoreInstance } from '../wasm/WasmCoreBridge';
import { normalizeGeometryForBatch } from '../core/engine/BatchGeometryHelper';
import type { LandscapeManager } from '../world/LandscapeManager';
import type { LotManager } from '../zones/LotManager';
import type { BuildingManager } from '../buildings/BuildingManager';

export interface RoadSample {
  distance: number;
  closestPoint: THREE.Vector2;
  normal: THREE.Vector2;
  asphaltHalfWidth: number;
  corridorHalfWidth: number;
  edge: RoadEdge;
  t: number;
}

export interface RoadSurfaceInfo {
  sample: RoadSample;
  asphaltY: number;
  sidewalkY: number;
  curbStep: number;
  sidewalkWidth: number;
  inJunction: boolean;
  inCulDeSacAsphalt: boolean;
  inCulDeSacIsland: boolean;
  nodePushCenter?: THREE.Vector2;
  nodePushRadius?: number;
}

export class RoadManager {
  public graph: RoadGraph;
  public masterGroup: THREE.Group;
  public readonly propBatcher: InstancedWorldBatcher;
  public terrain?: Terrain;
  private scene: THREE.Scene;

  public landscapeManager?: LandscapeManager;
  public lotManager?: LotManager;
  public buildingManager?: BuildingManager;

  private edgeGroups: Map<string, THREE.Group> = new Map();
  private intersectionMeshes: Map<string, THREE.Mesh> = new Map();
  private static readonly EMPTY_BATCH_GEOMETRY = new THREE.BufferGeometry();
  public roadBatchingEnabled: boolean = true;
  private staticRoadBatches: THREE.BatchedMesh[] = [];
  private staticRoadBatchedSources: THREE.Mesh[] = [];
  private staticRoadGeoSwappedParents: THREE.Mesh[] = [];
  private batchRoadSlotLookup: WeakMap<
    THREE.BatchedMesh,
    Array<{ kind: 'edge' | 'node'; id: string; sourceMesh: THREE.Mesh }>
  > = new WeakMap();
  private roadBatchDirty: boolean = false;

  public selectedEdgeId: string | null = null;
  public selectedNodeId: string | null = null;
  public onGraphChanged?: (totalKm: number) => void;
  private batchDepth: number = 0;
  private pendingGraphChanged: boolean = false;
  private pendingResnap: boolean = false;
  private wasmCore: WasmCoreInstance | null = null;
  private wasmOptOut: boolean = false;
  private _wasmSpatialEdgeCount: number = -1;
  private _wasmSpatialHashA: number = 0;
  private _wasmSpatialHashB: number = 0;
  private _wasmEdgeBySlot: RoadEdge[] = [];
  private _wasmSlotByEdgeId: Map<string, number> = new Map();

  public attachWasmCore(core: WasmCoreInstance | null): void {
    this.wasmCore = core;
    this.wasmOptOut = core === null;
    this._wasmSpatialEdgeCount = -1;
  }

  public isUsingWasm(): boolean {
    return (this.wasmCore ?? (!this.wasmOptOut ? WasmCoreBridge.getShared() : null)) !== null;
  }

  private resolveWasmCore(): WasmCoreInstance | null {
    return this.wasmCore ?? (!this.wasmOptOut ? WasmCoreBridge.getShared() : null);
  }

  private syncRoadSpatialToWasm(core: WasmCoreInstance): boolean {
    const edges = this.graph.edges;
    const count = edges.size;
    if (count > 2048) return false;

    let hA = 2166136261;
    let hB = 0;
    let ordinal = 1;
    for (const edge of edges.values()) {
      const cps = edge.controlPoints;
      const cpLen = cps ? cps.length : 0;
      const w = edge.customProfile?.width ?? ROAD_PROFILES[edge.type]?.width ?? 8.0;
      const sw = edge.customProfile?.sidewalkWidth ?? ROAD_PROFILES[edge.type]?.sidewalkWidth ?? 0;
      const idLen = edge.id.length;
      const idLast = idLen > 0 ? edge.id.charCodeAt(idLen - 1) : 0;
      hA = ((hA * 33) + cpLen * 17 + idLen * 29 + idLast) | 0;
      if (cpLen >= 2) {
        const p0 = cps[0];
        const p1 = cps[1];
        const pLast = cps[cpLen - 1];
        hB += (p0.x * 3.1 + p0.z * 7.3 + p1.x * 11.7 + pLast.x * 5.7 + pLast.z * 13.1 + (edge.length || 0) * 2.3 + w * 1.9 + sw * 4.1) * ordinal;
      }
      ordinal++;
    }

    if (
      count === this._wasmSpatialEdgeCount &&
      hA === this._wasmSpatialHashA &&
      hB === this._wasmSpatialHashB
    ) {
      return true;
    }

    const ex = core.exports;
    ex.road_spatial_reset();
    this._wasmEdgeBySlot.length = 0;
    this._wasmSlotByEdgeId.clear();

    for (const edge of edges.values()) {
      const cps = edge.controlPoints;
      if (!cps || cps.length < 2) continue;
      const profile = ROAD_PROFILES[edge.type];
      const width = edge.customProfile?.width ?? profile?.width ?? 8.0;
      const sidewalkWidth = edge.customProfile?.sidewalkWidth ?? profile?.sidewalkWidth ?? 0;
      const asphaltHalfW = width * 0.5;
      const corridorHalfW = asphaltHalfW + sidewalkWidth;

      let slot = -1;
      if (cps.length >= 4) {
        slot = ex.road_spatial_add_cubic_edge(
          cps[0].x, cps[0].z,
          cps[1].x, cps[1].z,
          cps[2].x, cps[2].z,
          cps[3].x, cps[3].z,
          edge.length || Math.hypot(cps[3].x - cps[0].x, cps[3].z - cps[0].z),
          asphaltHalfW,
          corridorHalfW
        );
      } else {
        const pA = cps[0];
        const pB = cps[cps.length - 1];
        slot = ex.road_spatial_add_linear_edge(
          pA.x, pA.z,
          pB.x, pB.z,
          asphaltHalfW,
          corridorHalfW
        );
      }
      if (slot >= 0) {
        this._wasmEdgeBySlot[slot] = edge;
        this._wasmSlotByEdgeId.set(edge.id, slot);
      }
    }

    this._wasmSpatialEdgeCount = count;
    this._wasmSpatialHashA = hA;
    this._wasmSpatialHashB = hB;
    return true;
  }

  constructor(scene: THREE.Scene) {
    this.scene = scene;
    this.graph = new RoadGraph();
    this.masterGroup = new THREE.Group();
    this.masterGroup.name = 'RoadsMasterGroup';
    scene.add(this.masterGroup);
    this.propBatcher = new InstancedWorldBatcher(this.masterGroup, 'RoadInstancedProps');
  }

  public beginBatch(): void {
    this.batchDepth++;
  }

  public endBatch(notify: boolean = true): void {
    if (this.batchDepth > 0) this.batchDepth--;
    if (this.batchDepth === 0) {
      const needResnap = this.pendingResnap;
      const needGraphChanged = this.pendingGraphChanged;
      this.pendingResnap = false;
      this.pendingGraphChanged = false;
      if (
        needResnap &&
        this.terrain &&
        this.landscapeManager &&
        this.landscapeManager.items.size > 0 &&
        typeof this.landscapeManager.resnapAllPropsToTerrain === 'function'
      ) {
        this.landscapeManager.resnapAllPropsToTerrain(this.terrain, this);
      }
      if (needGraphChanged && notify && this.onGraphChanged) {
        this.onGraphChanged(this.graph.getTotalLengthKm());
      }
      if (this.roadBatchingEnabled && (this.roadBatchDirty || this.staticRoadBatches.length === 0)) {
        this.rebuildStaticRoadBatches();
      }
    }
  }

  private notifyGraphChangedOrDefer(): void {
    if (this.batchDepth > 0) {
      this.pendingGraphChanged = true;
      return;
    }
    if (this.onGraphChanged) {
      this.onGraphChanged(this.graph.getTotalLengthKm());
    }
  }

  private resnapPropsOrDefer(): void {
    if (
      !this.terrain ||
      !this.landscapeManager ||
      this.landscapeManager.items.size === 0 ||
      typeof this.landscapeManager.resnapAllPropsToTerrain !== 'function'
    ) {
      return;
    }
    if (this.batchDepth > 0) {
      this.pendingResnap = true;
      return;
    }
    this.landscapeManager.resnapAllPropsToTerrain(this.terrain, this);
  }

  public setDependencies(
    landscapeManager?: LandscapeManager,
    lotManager?: LotManager,
    buildingManager?: BuildingManager
  ): void {
    if (landscapeManager) this.landscapeManager = landscapeManager;
    if (lotManager) this.lotManager = lotManager;
    if (buildingManager) this.buildingManager = buildingManager;
  }

  /**
   * Splits an existing road edge at a given intersection point,
   * cleaning up the old 3D mesh, updating the graph, and creating 2 new edge meshes
   * while rebuilding intersection geometry for all affected nodes.
   */
  public splitEdgeAndRebuild(
    edgeId: string,
    splitPoint: THREE.Vector3
  ): { node: RoadNode; edge1: RoadEdge | null; edge2: RoadEdge | null } | null {
    const edge = this.graph.edges.get(edgeId);
    if (!edge) return null;

    const startNodeId = edge.startNodeId;
    const endNodeId = edge.endNodeId;

    // Dispose old 3D group
    const oldGroup = this.edgeGroups.get(edgeId);
    if (oldGroup) {
      constructionAnimator.cancelAnimation(oldGroup);
      this.masterGroup.remove(oldGroup);
      this.masterGroup.userData._cachedBoundingSphere = undefined;
      this.disposeGroup(oldGroup);
      this.edgeGroups.delete(edgeId);
    }

    // Graph split
    const split = this.graph.splitEdgeAtPoint(edgeId, splitPoint);
    if (!split) return null;

    // Rebuild intersections and connected edges (including elevated chains) for endpoints and the split node
    this.rebuildNodeAndConnectedEdges(startNodeId);
    this.rebuildNodeAndConnectedEdges(endNodeId);
    if (split.node.id !== startNodeId && split.node.id !== endNodeId) {
      this.rebuildNodeIntersections(split.node.id);
    }

    return split;
  }

  public addRoad(
    startPos: THREE.Vector3,
    endPos: THREE.Vector3,
    type: RoadType,
    controlPoints?: THREE.Vector3[],
    options?: {
      skipAnimation?: boolean;
      duration?: number;
      disableCulDeSac?: boolean;
      endAllowCulDeSac?: boolean;
      culDeSacOuterRadius?: number;
      elevationOffset?: number;
      startElevationOffset?: number;
      endElevationOffset?: number;
    }
  ): RoadEdge | null {
    const startElev = options?.startElevationOffset ?? options?.elevationOffset ?? 0;
    const endElev = options?.endElevationOffset ?? options?.elevationOffset ?? 0;

    // 1. Resolve start node: snap to existing node or snap-to-edge on compatible elevation level
    let effectiveStart = startPos.clone();
    let startNode = this.graph.findClosestNode(effectiveStart, 3.5, startElev);
    if (!startNode) {
      const hitEdge = this.graph.findNearestEdgePoint(effectiveStart, undefined, startElev);
      if (hitEdge) {
        effectiveStart.copy(hitEdge.point);
        const split = this.splitEdgeAndRebuild(hitEdge.edge.id, hitEdge.point);
        if (split) {
          startNode = split.node;
        }
      }
    }
    if (!startNode) {
      startNode = this.graph.getOrCreateNode(effectiveStart, 2.5, startElev);
    }

    // 2. Resolve end node: snap to existing node or snap-to-edge on compatible elevation level
    let effectiveEnd = endPos.clone();
    let endNode = this.graph.findClosestNode(effectiveEnd, 3.5, endElev);
    if (!endNode) {
      const hitEdge = this.graph.findNearestEdgePoint(effectiveEnd, undefined, endElev);
      if (hitEdge) {
        effectiveEnd.copy(hitEdge.point);
        const split = this.splitEdgeAndRebuild(hitEdge.edge.id, hitEdge.point);
        if (split) {
          endNode = split.node;
        }
      }
    }
    if (!endNode) {
      endNode = this.graph.getOrCreateNode(effectiveEnd, 2.5, endElev);
    }

    if (startNode.id === endNode.id) return null;

    const resolvedStartElev = startNode.elevationOffset ?? startElev;
    const resolvedEndElev = endNode.elevationOffset ?? endElev;
    const isFullyElevatedFlyover = resolvedStartElev >= 2.5 && resolvedEndElev >= 2.5;

    if (options?.disableCulDeSac) {
      if (startNode.connectedEdgeIds.length === 0) {
        startNode.disableCulDeSac = true;
      }
      if (endNode.connectedEdgeIds.length === 0 && !options.endAllowCulDeSac) {
        endNode.disableCulDeSac = true;
      }
    }
    if (options?.endAllowCulDeSac) {
      endNode.disableCulDeSac = false;
      endNode.culDeSacOuterRadius = options.culDeSacOuterRadius ?? 7.5;
    }

    // 3. Detect any intermediate road crossings on the same elevation band (flyovers pass over ground roads cleanly)
    const crossings = this.graph.findCrossings(
      startNode.position,
      endNode.position,
      controlPoints,
      resolvedStartElev,
      resolvedEndElev
    );

    if (crossings.length === 0) {
      // Direct edge with no collisions
      const edge = this.graph.addEdge(startNode.id, endNode.id, type, controlPoints);
      if (!edge) return null;
      if (options?.disableCulDeSac) edge.disableCulDeSac = true;
      if (typeof options?.culDeSacOuterRadius === 'number') {
        edge.culDeSacOuterRadius = options.culDeSacOuterRadius;
      }
      if (resolvedStartElev > 0 || resolvedEndElev > 0) {
        edge.startElevationOffset = resolvedStartElev;
        edge.endElevationOffset = resolvedEndElev;
        edge.elevationOffset = Math.max(resolvedStartElev, resolvedEndElev);
        edge.isFlyover = edge.elevationOffset >= 3.0;
        edge.isRamp = Math.abs(resolvedStartElev - resolvedEndElev) > 0.5;
      }

      if (!isFullyElevatedFlyover) {
        this.gradeTerrainForRoad(edge);
      }
      const impactedNodes = this.collectImpactedNodesForEdge(edge);
      impactedNodes.add(startNode.id);
      impactedNodes.add(endNode.id);
      for (const nid of impactedNodes) {
        this.rebuildNodeAndConnectedEdges(nid);
      }

      if (!options?.skipAnimation) {
        const edgeGroup = this.edgeGroups.get(edge.id);
        if (edgeGroup) {
          constructionAnimator.animateRoadConstruction(edgeGroup, {
            duration: options?.duration,
          });
        }
      }

      this.notifyGraphChangedOrDefer();

      if (!isFullyElevatedFlyover) {
        this.enforceRoadClearance();
      }
      if (this.batchDepth === 0 && this.roadBatchingEnabled) {
        this.rebuildStaticRoadBatches();
      }

      return edge;
    }

    // 4. Handle intermediate intersections: split crossed roads and construct connected chain
    const chainNodes: RoadNode[] = [startNode];
    const affectedNodeIds = new Set<string>([startNode.id, endNode.id]);

    for (const cross of crossings) {
      const targetEdge =
        this.graph.edges.get(cross.edge.id) ||
        this.graph.findNearestEdgePoint(cross.point, 2.0, resolvedStartElev)?.edge;
      if (!targetEdge) continue;

      const split = this.splitEdgeAndRebuild(targetEdge.id, cross.point);
      if (split) {
        chainNodes.push(split.node);
        affectedNodeIds.add(split.node.id);
        if (split.edge1) affectedNodeIds.add(split.edge1.startNodeId);
        if (split.edge2) affectedNodeIds.add(split.edge2.endNodeId);
      }
    }
    chainNodes.push(endNode);

    let primaryEdge: RoadEdge | null = null;
    const createdSubEdges: RoadEdge[] = [];
    let remainingCps = controlPoints && controlPoints.length === 4 ? controlPoints.map((p) => p.clone()) : null;

    for (let i = 0; i < chainNodes.length - 1; i++) {
      const nA = chainNodes[i];
      const nB = chainNodes[i + 1];
      if (nA.id === nB.id) continue;

      let subCps: THREE.Vector3[] | undefined;
      if (remainingCps) {
        if (i < chainNodes.length - 2) {
          const splitT = this.graph.findParameterForPointOnBezier(remainingCps, nB.position);
          const sub = this.graph.subdivideCubicBezier(remainingCps, splitT);
          subCps = sub.left;
          remainingCps = sub.right;
        } else {
          subCps = remainingCps;
        }
      }

      const subEdge = this.graph.addEdge(nA.id, nB.id, type, subCps);
      if (subEdge) {
        if (options?.disableCulDeSac) subEdge.disableCulDeSac = true;
        if (typeof options?.culDeSacOuterRadius === 'number') {
          subEdge.culDeSacOuterRadius = options.culDeSacOuterRadius;
        }
        const nAElev = nA.elevationOffset ?? 0;
        const nBElev = nB.elevationOffset ?? 0;
        const subMaxElev = Math.max(nAElev, nBElev);
        if (subMaxElev > 0 || nAElev > 0 || nBElev > 0) {
          subEdge.startElevationOffset = nAElev;
          subEdge.endElevationOffset = nBElev;
          subEdge.elevationOffset = subMaxElev;
          subEdge.isFlyover = subMaxElev >= 3.0;
          subEdge.isRamp = Math.abs(nAElev - nBElev) > 0.5;
        }
        createdSubEdges.push(subEdge);
        if (!primaryEdge) primaryEdge = subEdge;
      }
    }

    for (const subEdge of createdSubEdges) {
      const sE = subEdge.startElevationOffset ?? 0;
      const eE = subEdge.endElevationOffset ?? 0;
      if (!(sE >= 2.5 && eE >= 2.5)) {
        this.gradeTerrainForRoad(subEdge);
      }
      for (const nid of this.collectImpactedNodesForEdge(subEdge)) {
        affectedNodeIds.add(nid);
      }
    }

    // Rebuild all affected intersections and their connected edges
    for (const nid of affectedNodeIds) {
      if (nid) this.rebuildNodeAndConnectedEdges(nid);
    }

    if (!options?.skipAnimation) {
      for (const subEdge of createdSubEdges) {
        const edgeGroup = this.edgeGroups.get(subEdge.id);
        if (edgeGroup) {
          constructionAnimator.animateRoadConstruction(edgeGroup, {
            duration: options?.duration,
          });
        }
      }
    }

    this.notifyGraphChangedOrDefer();

    if (!isFullyElevatedFlyover) {
      this.enforceRoadClearance();
    }
    if (this.batchDepth === 0 && this.roadBatchingEnabled) {
      this.rebuildStaticRoadBatches();
    }

    return primaryEdge;
  }

  public getEdgeGroup(edgeId: string): THREE.Group | undefined {
    return this.edgeGroups.get(edgeId);
  }

  public removeRoad(edgeId: string): boolean {
    const edge = this.graph.edges.get(edgeId);
    if (!edge) return false;
    this.restoreStaticRoadSourceMeshes();

    const startNodeId = edge.startNodeId;
    const endNodeId = edge.endNodeId;

    // Remove 3D group & centralized instanced props for this edge
    this.propBatcher.removeByPrefix(`${edgeId}:`);
    const group = this.edgeGroups.get(edgeId);
    if (group) {
      constructionAnimator.cancelAnimation(group);
      this.masterGroup.remove(group);
      this.masterGroup.userData._cachedBoundingSphere = undefined;
      this.disposeGroup(group);
      this.edgeGroups.delete(edgeId);
    }

    if (this.selectedEdgeId === edgeId) {
      this.selectedEdgeId = null;
    }

    this.graph.removeEdge(edgeId);

    // Rebuild intersections and remaining connected edges for affected nodes
    this.rebuildNodeAndConnectedEdges(startNodeId);
    this.rebuildNodeAndConnectedEdges(endNodeId);

    this.resnapPropsOrDefer();

    this.notifyGraphChangedOrDefer();
    if (this.batchDepth === 0 && this.roadBatchingEnabled) {
      this.rebuildStaticRoadBatches();
    }

    return true;
  }

  /**
   * Collects all contiguous degree-2 smooth-continuation elevated edges at matching
   * elevation tier (elev >= 3.0m, without crossing junction nodes or roundabouts),
   * ordered along the chain from start to end.
   */
  public collectConnectedElevatedChainEdges(edgeId: string): RoadEdge[] {
    const startEdge = this.graph.edges.get(edgeId);
    if (!startEdge) return [];

    const e0 = this.graph.getEdgeElevationOffsetAt(startEdge, 0);
    const e1 = this.graph.getEdgeElevationOffsetAt(startEdge, 1);
    if (e0 < 3.0 || e1 < 3.0 || Math.abs(e0 - e1) > 1.5) {
      return [];
    }
    const baseElev = (e0 + e1) * 0.5;
    const visited = new Set<string>([edgeId]);

    const walkDirection = (initialNodeId: string): RoadEdge[] => {
      const collected: RoadEdge[] = [];
      let currEdge = startEdge;
      let currNodeId = initialNodeId;

      while (true) {
        const node = this.graph.nodes.get(currNodeId);
        if (!node || node.connectedEdgeIds.length !== 2 || node.isRoundabout || this.graph.isJunctionNode(node.id)) {
          break;
        }
        const nodeElev = node.elevationOffset ?? 0;
        if (nodeElev < 3.0 || Math.abs(nodeElev - baseElev) > 1.5) {
          break;
        }

        const nextEdgeId = node.connectedEdgeIds[0] === currEdge.id ? node.connectedEdgeIds[1] : node.connectedEdgeIds[0];
        if (!nextEdgeId || visited.has(nextEdgeId)) break;

        const nextEdge = this.graph.edges.get(nextEdgeId);
        if (!nextEdge) break;

        const ne0 = this.graph.getEdgeElevationOffsetAt(nextEdge, 0);
        const ne1 = this.graph.getEdgeElevationOffsetAt(nextEdge, 1);
        if (ne0 < 3.0 || ne1 < 3.0 || Math.abs(ne0 - baseElev) > 1.5 || Math.abs(ne1 - baseElev) > 1.5) {
          break;
        }

        visited.add(nextEdgeId);
        collected.push(nextEdge);
        currNodeId = nextEdge.startNodeId === currNodeId ? nextEdge.endNodeId : nextEdge.startNodeId;
        currEdge = nextEdge;
      }

      return collected;
    };

    const backward = walkDirection(startEdge.startNodeId);
    const forward = walkDirection(startEdge.endNodeId);
    return [...backward.reverse(), startEdge, ...forward];
  }

  /**
   * Rebuilds both the intersection mesh and ALL connected edges at a node
   * (plus any contiguous elevated chain edges so multi-segment Cable-Stayed spans stay in sync),
   * guaranteeing that edge trimming radii and sidewalks update in sync when branches are added or removed.
   */
  public rebuildNodeAndConnectedEdges(nodeId: string): void {
    const node = this.graph.nodes.get(nodeId);
    if (!node) return;

    this.rebuildNodeIntersections(nodeId);

    const edgesToRebuild = new Set<string>(node.connectedEdgeIds);
    for (const edgeId of node.connectedEdgeIds) {
      const chain = this.collectConnectedElevatedChainEdges(edgeId);
      for (const chainEdge of chain) {
        edgesToRebuild.add(chainEdge.id);
      }
    }

    for (const edgeId of edgesToRebuild) {
      this.rebuildEdgeMesh(edgeId);
    }
  }

  public rebuildEdgeMesh(edgeId: string): void {
    const edge = this.graph.edges.get(edgeId);
    if (!edge) return;

    if (this.staticRoadBatches.length > 0) {
      this.restoreStaticRoadSourceMeshes();
    }
    this.roadBatchDirty = true;

    // Remove existing if any & purge old instanced props for this edge
    this.propBatcher.removeByPrefix(`${edgeId}:`);
    const existingGroup = this.edgeGroups.get(edgeId);
    if (existingGroup) {
      constructionAnimator.cancelAnimation(existingGroup);
      this.masterGroup.remove(existingGroup);
      this.disposeGroup(existingGroup);
    }

    const newGroup = RoadGeometryBuilder.buildRoadMeshGroup(edge, this.graph, this.terrain, this);
    this.masterGroup.add(newGroup);
    this.masterGroup.userData._cachedBoundingSphere = undefined;
    this.edgeGroups.set(edgeId, newGroup);
  }

  public isAreaClearForCulDeSac(center: THREE.Vector3, radius: number): boolean {
    if (this.buildingManager) {
      for (const bld of this.buildingManager.buildings.values()) {
        const bw = (bld.width || 6) * 0.5;
        const bl = (bld.length || 10) * 0.5;
        const dx = center.x - bld.position.x;
        const dz = center.z - bld.position.z;
        const rot = bld.rotationY || 0;
        const cos = Math.cos(-rot);
        const sin = Math.sin(-rot);
        const lx = dx * cos - dz * sin;
        const lz = dx * sin + dz * cos;
        const cx = Math.max(-bw, Math.min(bw, lx));
        const cz = Math.max(-bl, Math.min(bl, lz));
        const distToFootprint = Math.hypot(lx - cx, lz - cz);
        if (distToFootprint < radius + 0.45) {
          return false;
        }
      }
    }
    if (this.landscapeManager?.isPositionInWater(center.x, center.z, radius * 0.65)) {
      return false;
    }
    if (this.terrain) {
      const tAny = this.terrain as any;
      const groundY =
        typeof tAny.getDesignSurfaceHeightAt === 'function'
          ? tAny.getDesignSurfaceHeightAt(center.x, center.z)
          : this.terrain.getHeightAt(center.x, center.z);
      if (groundY < -0.20) {
        return false;
      }
    }
    return true;
  }

  public rebuildNodeIntersections(nodeId: string): void {
    const node = this.graph.nodes.get(nodeId);

    if (this.staticRoadBatches.length > 0) {
      this.restoreStaticRoadSourceMeshes();
    }
    this.roadBatchDirty = true;

    // Remove existing intersection mesh if present
    const existingMesh = this.intersectionMeshes.get(nodeId);
    if (existingMesh) {
      this.masterGroup.remove(existingMesh);
      existingMesh.traverse((child) => {
        if ((child as THREE.Mesh).isMesh) {
          (child as THREE.Mesh).geometry?.dispose();
        }
      });
      this.intersectionMeshes.delete(nodeId);
    }

    if (!node || node.connectedEdgeIds.length === 0) return;

    if (node.isRoundabout && !this.canConvertToRoundabout(nodeId)) {
      node.isRoundabout = false;
    }

    const newMesh = node.connectedEdgeIds.length === 1
      ? IntersectionBuilder.buildCulDeSacMesh(
          node,
          this.graph,
          this.terrain,
          (center, radius) => this.isAreaClearForCulDeSac(center, radius)
        )
      : IntersectionBuilder.buildIntersectionMesh(node, this.graph, this.terrain);

    if (newMesh) {
      this.masterGroup.add(newMesh);
      this.masterGroup.userData._cachedBoundingSphere = undefined;
      this.intersectionMeshes.set(nodeId, newMesh);
    }
  }

  public findNearestRoadWithTangent(
    point: THREE.Vector3,
    maxRadius = 25
  ): { edge: RoadEdge; nearestPoint: THREE.Vector3; tangent: THREE.Vector3; distance: number; angle: number } | null {
    const core = this.resolveWasmCore();
    if (
      core &&
      typeof core.exports.road_spatial_query_nearest === 'function' &&
      this.syncRoadSpatialToWasm(core)
    ) {
      const ex = core.exports;
      const slot = ex.road_spatial_query_nearest(point.x, point.z, -1, maxRadius);
      if (slot < 0) return null;
      const edge = this._wasmEdgeBySlot[slot];
      if (!edge) return null;
      const tanX = ex.road_spatial_out_tan_x();
      const tanZ = ex.road_spatial_out_tan_z();
      return {
        edge,
        nearestPoint: new THREE.Vector3(ex.road_spatial_out_proj_x(), 0, ex.road_spatial_out_proj_z()),
        tangent: new THREE.Vector3(tanX, 0, tanZ),
        distance: ex.road_spatial_out_dist(),
        angle: ex.road_spatial_out_angle(),
      };
    }

    let bestMatch: {
      edge: RoadEdge;
      nearestPoint: THREE.Vector3;
      tangent: THREE.Vector3;
      distance: number;
      angle: number;
    } | null = null;
    let minDistance = maxRadius;

    for (const edge of this.graph.edges.values()) {
      if (!edge.controlPoints || edge.controlPoints.length < 2) continue;
      const steps = edge.controlPoints.length > 2 ? 16 : 1;
      let pA = this.graph.sampleBezier(edge.controlPoints, 0);

      for (let i = 1; i <= steps; i++) {
        const pB = this.graph.sampleBezier(edge.controlPoints, i / steps);

        const dx = pB.x - pA.x;
        const dz = pB.z - pA.z;
        const segLenSq = dx * dx + dz * dz;
        if (segLenSq >= 0.0001) {
          let t = ((point.x - pA.x) * dx + (point.z - pA.z) * dz) / segLenSq;
          t = Math.max(0, Math.min(1, t));

          const projX = pA.x + t * dx;
          const projZ = pA.z + t * dz;
          const dist = Math.hypot(point.x - projX, point.z - projZ);

          if (dist < minDistance) {
            minDistance = dist;
            const segLen = Math.sqrt(segLenSq);
            const tangent = new THREE.Vector3(dx / segLen, 0, dz / segLen);
            const angle = Math.atan2(tangent.x, tangent.z);

            bestMatch = {
              edge,
              nearestPoint: new THREE.Vector3(projX, 0, projZ),
              tangent,
              distance: dist,
              angle
            };
          }
        }
        pA = pB;
      }
    }

    return bestMatch;
  }

  public findNearestRoadEdge(point: THREE.Vector3): { edge: RoadEdge; dist: number; closestPt: THREE.Vector3 } | null {
    let best: { edge: RoadEdge; dist: number; closestPt: THREE.Vector3 } | null = null;
    let minDistSq = Infinity;

    for (const edge of this.graph.edges.values()) {
      if (!edge.controlPoints || edge.controlPoints.length === 0) continue;
      const p1 = edge.controlPoints[0];
      const p2 = edge.controlPoints[edge.controlPoints.length - 1];
      const mid = new THREE.Vector3().addVectors(p1, p2).multiplyScalar(0.5);
      const distSq = point.distanceToSquared(mid);
      if (distSq < minDistSq) {
        minDistSq = distSq;
        best = { edge, dist: Math.sqrt(distSq), closestPt: mid };
      }
    }
    return best;
  }

  public getEdge(edgeId: string): RoadEdge | undefined {
    return this.graph.edges.get(edgeId);
  }

  public updateRoad(
    edgeId: string,
    newType?: RoadType,
    customProfile?: Partial<RoadProfile>
  ): RoadEdge | null {
    const edge = this.graph.edges.get(edgeId);
    if (!edge) return null;

    if (newType !== undefined) edge.type = newType;
    if (customProfile !== undefined) {
      edge.customProfile = { ...edge.customProfile, ...customProfile };
    }

    this.rebuildEdgeMesh(edgeId);
    this.rebuildNodeIntersections(edge.startNodeId);
    this.rebuildNodeIntersections(edge.endNodeId);

    this.notifyGraphChangedOrDefer();

    this.enforceRoadClearance();
    if (this.batchDepth === 0 && this.roadBatchingEnabled) {
      this.rebuildStaticRoadBatches();
    }

    return edge;
  }

  private resolveEdgeSurfaceYAndCurb(
    edge: RoadEdge,
    t: number,
    projX: number,
    projZ: number
  ): { asphaltY: number; curbStep: number } {
    const profile = { ...ROAD_PROFILES[edge.type], ...edge.customProfile };
    const defaultCurbStep = Math.max(0.10, (profile.curbHeight || 0.16) - 0.06);

    const edgeGroup = this.edgeGroups.get(edge.id);
    const elevProfile = edgeGroup?.userData?.roadElevationProfile as
      | { distances: number[]; roadBaseY: number[]; totalArcLen: number; curbStep: number }
      | undefined;

    if (
      elevProfile &&
      elevProfile.distances.length >= 2 &&
      elevProfile.roadBaseY.length === elevProfile.distances.length
    ) {
      const curbStep = elevProfile.curbStep ?? defaultCurbStep;
      const targetDist = THREE.MathUtils.clamp(t, 0, 1) * elevProfile.totalArcLen;
      const dists = elevProfile.distances;
      const ys = elevProfile.roadBaseY;
      let lo = 0;
      let hi = dists.length - 2;
      while (lo < hi) {
        const mid = (lo + hi + 1) >> 1;
        if (dists[mid] <= targetDist) lo = mid;
        else hi = mid - 1;
      }
      const d0 = dists[lo];
      const d1 = dists[lo + 1];
      const frac = d1 > d0 + 1e-6 ? THREE.MathUtils.clamp((targetDist - d0) / (d1 - d0), 0, 1) : 0;
      return {
        asphaltY: THREE.MathUtils.lerp(ys[lo], ys[lo + 1], frac),
        curbStep,
      };
    }

    const getGround = (wx: number, wz: number): number => {
      if (!this.terrain) return 0;
      const phys = this.terrain.getHeightAt(wx, wz);
      const design =
        typeof (this.terrain as any).getDesignSurfaceHeightAt === 'function'
          ? (this.terrain as any).getDesignSurfaceHeightAt(wx, wz)
          : phys;
      return Math.max(design, phys);
    };

    const clampedT = THREE.MathUtils.clamp(t, 0, 1);
    const startNode = this.graph.nodes.get(edge.startNodeId);
    const endNode = this.graph.nodes.get(edge.endNodeId);
    const startElev = edge.startElevationOffset ?? startNode?.elevationOffset ?? edge.elevationOffset ?? 0;
    const endElev = edge.endElevationOffset ?? endNode?.elevationOffset ?? edge.elevationOffset ?? 0;
    const localGround = getGround(projX, projZ);

    if (startElev <= 0.1 && endElev <= 0.1) {
      return {
        asphaltY: localGround < -0.20 ? 0.38 : localGround + 0.10,
        curbStep: defaultCurbStep,
      };
    }

    const p0 = this.graph.sampleBezier(edge.controlPoints, 0);
    const p1 = this.graph.sampleBezier(edge.controlPoints, 1);
    const g0 = Math.max(-0.15, getGround(p0.x, p0.z));
    const g1 = Math.max(-0.15, getGround(p1.x, p1.z));
    const smoothU = clampedT * clampedT * (3 - 2 * clampedT);
    const startDeckY = g0 + startElev + 0.10;
    const endDeckY = g1 + endElev + 0.10;
    const interpY = THREE.MathUtils.lerp(startDeckY, endDeckY, smoothU);
    const elevAt = startElev + (endElev - startElev) * smoothU;
    return {
      asphaltY: Math.max(interpY, localGround + Math.max(0.10, elevAt * 0.85)),
      curbStep: defaultCurbStep,
    };
  }

  private isSampleBeyondDeadEnd(edge: RoadEdge, t: number, x: number, z: number): boolean {
    if (t <= 0.01) {
      const sNode = this.graph.nodes.get(edge.startNodeId);
      if (sNode && sNode.connectedEdgeIds.length <= 1) {
        const p1 = this.graph.sampleBezier(edge.controlPoints, 0);
        const p2 = this.graph.sampleBezier(edge.controlPoints, 0.05);
        const dirX = p2.x - p1.x;
        const dirZ = p2.z - p1.z;
        if ((x - p1.x) * dirX + (z - p1.z) * dirZ < 0) {
          return true;
        }
      }
    } else if (t >= 0.99) {
      const eNode = this.graph.nodes.get(edge.endNodeId);
      if (eNode && eNode.connectedEdgeIds.length <= 1) {
        const p1 = this.graph.sampleBezier(edge.controlPoints, 0.95);
        const p2 = this.graph.sampleBezier(edge.controlPoints, 1.0);
        const dirX = p2.x - p1.x;
        const dirZ = p2.z - p1.z;
        if ((x - p2.x) * dirX + (z - p2.z) * dirZ > 0) {
          return true;
        }
      }
    }
    return false;
  }

  private sampleSingleEdge(point: THREE.Vector2, edge: RoadEdge): RoadSample | null {
    if (!edge.controlPoints || edge.controlPoints.length < 2) return null;

    const profile = { ...ROAD_PROFILES[edge.type], ...edge.customProfile };
    const asphaltHalfWidth = (profile.width || 8.0) * 0.5;
    const sidewalkWidth = profile.sidewalkWidth ?? 0;
    const corridorHalfWidth = asphaltHalfWidth + sidewalkWidth;

    const numSamples = Math.max(12, Math.min(60, Math.ceil(edge.length * 1.5)));
    let prevPt = this.graph.sampleBezier(edge.controlPoints, 0);

    let bestSample: RoadSample | null = null;
    let minDistance = Infinity;

    for (let i = 1; i <= numSamples; i++) {
      const tCurr = i / numSamples;
      const currPt = this.graph.sampleBezier(edge.controlPoints, tCurr);

      const dx = currPt.x - prevPt.x;
      const dz = currPt.z - prevPt.z;
      const segLenSq = dx * dx + dz * dz;

      if (segLenSq > 1e-6) {
        let u = ((point.x - prevPt.x) * dx + (point.y - prevPt.z) * dz) / segLenSq;
        u = Math.max(0, Math.min(1, u));

        const projX = prevPt.x + u * dx;
        const projZ = prevPt.z + u * dz;
        const dist = Math.hypot(point.x - projX, point.y - projZ);

        if (dist < minDistance) {
          minDistance = dist;
          const segLen = Math.sqrt(segLenSq);
          const tanX = dx / segLen;
          const tanZ = dz / segLen;

          const normal = new THREE.Vector2();
          if (dist > 1e-4) {
            normal.set((point.x - projX) / dist, (point.y - projZ) / dist);
          } else {
            normal.set(-tanZ, tanX).normalize();
          }

          bestSample = {
            distance: dist,
            closestPoint: new THREE.Vector2(projX, projZ),
            normal,
            asphaltHalfWidth,
            corridorHalfWidth,
            edge,
            t: ((i - 1) + u) / numSamples,
          };
        }
      }
      prevPt = currPt;
    }

    return bestSample;
  }

  /**
   * Finds the closest point on the Bezier curves of all RoadEdges.
   * When `referenceY !== undefined`, bypasses the 2D-only WASM fast-path and evaluates
   * candidate road edges in 3D to disambiguate stacked flyovers, ramps, and ground roads.
   */
  public getNearestRoadSample(
    point: THREE.Vector2,
    excludeEdgeId?: string,
    referenceY?: number
  ): RoadSample | null {
    if (referenceY === undefined) {
      const core = this.resolveWasmCore();
      if (
        core &&
        typeof core.exports.road_spatial_query_nearest === 'function' &&
        this.syncRoadSpatialToWasm(core)
      ) {
        const ex = core.exports;
        const excludeSlot = excludeEdgeId ? (this._wasmSlotByEdgeId.get(excludeEdgeId) ?? -1) : -1;
        const slot = ex.road_spatial_query_nearest(point.x, point.y, excludeSlot, 0.0);
        if (slot < 0) return null;
        const edge = this._wasmEdgeBySlot[slot];
        if (!edge) return null;
        return {
          distance: ex.road_spatial_out_dist(),
          closestPoint: new THREE.Vector2(ex.road_spatial_out_proj_x(), ex.road_spatial_out_proj_z()),
          normal: new THREE.Vector2(ex.road_spatial_out_norm_x(), ex.road_spatial_out_norm_z()),
          asphaltHalfWidth: ex.road_spatial_out_asphalt_hw(),
          corridorHalfWidth: ex.road_spatial_out_corridor_hw(),
          edge,
          t: ex.road_spatial_out_t(),
        };
      }

      let bestSample: RoadSample | null = null;
      let minDistance = Infinity;

      for (const edge of this.graph.edges.values()) {
        if (excludeEdgeId && edge.id === excludeEdgeId) continue;
        const cand = this.sampleSingleEdge(point, edge);
        if (cand && cand.distance < minDistance) {
          minDistance = cand.distance;
          bestSample = cand;
        }
      }

      return bestSample;
    }

    // 3D Multi-Layer Disambiguation Path (referenceY !== undefined)
    type Candidate3D = {
      sample: RoadSample;
      deltaY: number;
      inDriveCorridor: boolean;
      inMarginCorridor: boolean;
      sameTier: boolean;
    };
    const candidates: Candidate3D[] = [];

    for (const edge of this.graph.edges.values()) {
      if (excludeEdgeId && edge.id === excludeEdgeId) continue;
      const sample = this.sampleSingleEdge(point, edge);
      if (!sample) continue;
      const { asphaltY } = this.resolveEdgeSurfaceYAndCurb(
        edge,
        sample.t,
        sample.closestPoint.x,
        sample.closestPoint.y
      );
      const deltaY = Math.abs(asphaltY - referenceY);
      const inDriveCorridor = sample.distance <= sample.corridorHalfWidth + 0.85;
      const inMarginCorridor = sample.distance <= sample.corridorHalfWidth + 2.5;
      const sameTier = deltaY <= 2.6;
      candidates.push({ sample, deltaY, inDriveCorridor, inMarginCorridor, sameTier });
    }

    if (candidates.length === 0) return null;

    const sortSameTier = (a: Candidate3D, b: Candidate3D): number => {
      // Only let deltaY override horizontal closeness when separating distinct vertical layers (> 2.0m)
      if (Math.abs(a.deltaY - b.deltaY) > 2.0) return a.deltaY - b.deltaY;
      if (Math.abs(a.sample.distance - b.sample.distance) > 1e-3) {
        return a.sample.distance - b.sample.distance;
      }
      return a.deltaY - b.deltaY;
    };

    // 1. Strictly prefer candidates inside the driveable corridor AND within vertical tier (<= 2.6m)
    const driveSameTier = candidates.filter((c) => c.inDriveCorridor && c.sameTier);
    if (driveSameTier.length > 0) {
      driveSameTier.sort(sortSameTier);
      return driveSameTier[0].sample;
    }

    // 2. Next prefer margin-only corridor candidates within vertical tier (<= 2.6m)
    const marginSameTier = candidates.filter((c) => c.inMarginCorridor && c.sameTier);
    if (marginSameTier.length > 0) {
      marginSameTier.sort(sortSameTier);
      return marginSameTier[0].sample;
    }

    // 3. Otherwise prefer candidates within vertical tier (<= 2.6m) by horizontal distance
    const sameTier = candidates.filter((c) => c.sameTier);
    if (sameTier.length > 0) {
      sameTier.sort((a, b) => {
        if (Math.abs(a.sample.distance - b.sample.distance) > 1e-3) {
          return a.sample.distance - b.sample.distance;
        }
        return a.deltaY - b.deltaY;
      });
      return sameTier[0].sample;
    }

    // 4. Fallback: minimize |surfaceY - referenceY|, tie-breaker smaller horizontal centerline distance
    candidates.sort((a, b) => {
      if (Math.abs(a.deltaY - b.deltaY) > 1e-3) return a.deltaY - b.deltaY;
      return a.sample.distance - b.sample.distance;
    });
    return candidates[0].sample;
  }

  private buildSurfaceInfoFromSample(
    x: number,
    z: number,
    sample: RoadSample,
    referenceY?: number
  ): RoadSurfaceInfo {
    const profile = { ...ROAD_PROFILES[sample.edge.type], ...sample.edge.customProfile };
    const sidewalkWidth = profile.sidewalkWidth ?? 0;
    const resolved = this.resolveEdgeSurfaceYAndCurb(
      sample.edge,
      sample.t,
      sample.closestPoint.x,
      sample.closestPoint.y
    );
    let asphaltY = resolved.asphaltY;
    const curbStep = resolved.curbStep;
    const tierRefY = referenceY !== undefined ? referenceY : asphaltY;

    let inJunction = false;
    let inCulDeSacAsphalt = false;
    let inCulDeSacIsland = false;
    let nodePushCenter: THREE.Vector2 | undefined;
    let nodePushRadius: number | undefined;

    for (const node of this.graph.nodes.values()) {
      const distNode = Math.hypot(x - node.position.x, z - node.position.z);
      if (this.graph.isJunctionNode(node.id)) {
        let maxAsphaltHalfW = 4.0;
        let maxSidewalkW = 0;
        for (const eid of node.connectedEdgeIds) {
          const e = this.graph.edges.get(eid);
          if (!e) continue;
          const p = { ...ROAD_PROFILES[e.type], ...e.customProfile };
          maxAsphaltHalfW = Math.max(maxAsphaltHalfW, (p.width || 8.0) * 0.5);
          maxSidewalkW = Math.max(maxSidewalkW, p.sidewalkWidth ?? 0);
        }
        const jRadius = maxAsphaltHalfW * 1.25;
        const apronWidth = Math.max(0.35, maxSidewalkW + 0.35);
        if (distNode <= jRadius + apronWidth) {
          const jY = IntersectionBuilder.getJunctionAsphaltY(node, this.graph, this.terrain);
          if (Math.abs(jY - tierRefY) > 2.6) continue;
          if (distNode <= jRadius) {
            asphaltY = Math.max(asphaltY, jY);
          } else {
            const u = THREE.MathUtils.clamp((jRadius + apronWidth - distNode) / apronWidth, 0, 1);
            const smooth = u * u * (3 - 2 * u);
            const blendedJY = THREE.MathUtils.lerp(asphaltY, Math.max(asphaltY, jY), smooth);
            asphaltY = Math.max(asphaltY, blendedJY);
          }
          if (distNode < jRadius - 0.1) {
            inJunction = true;
            nodePushCenter = new THREE.Vector2(node.position.x, node.position.z);
            nodePushRadius = Math.max(jRadius + 1.2, maxAsphaltHalfW * Math.SQRT2 + 1.8);
          }
        }
      } else if (
        node.connectedEdgeIds.length === 1 &&
        IntersectionBuilder.canBuildCulDeSac(node, this.graph, this.terrain)
      ) {
        const edge = this.graph.edges.get(node.connectedEdgeIds[0]);
        if (edge) {
          const nodeY = IntersectionBuilder.getJunctionAsphaltY(node, this.graph, this.terrain);
          if (Math.abs(nodeY - tierRefY) > 2.6) continue;
          const p = { ...ROAD_PROFILES[edge.type], ...edge.customProfile };
          const metrics = IntersectionBuilder.getCulDeSacMetrics(edge.type, p.width, p.sidewalkWidth);
          if (distNode <= metrics.outerRadius + 0.35) {
            if (distNode < metrics.islandRadius - 0.05) {
              inCulDeSacIsland = true;
              nodePushCenter = new THREE.Vector2(node.position.x, node.position.z);
              nodePushRadius = metrics.asphaltRadius + 1.2;
            } else if (distNode < metrics.asphaltRadius - 0.25) {
              inCulDeSacAsphalt = true;
              nodePushCenter = new THREE.Vector2(node.position.x, node.position.z);
              nodePushRadius = metrics.asphaltRadius + 1.2;
            }
          }
        }
      }
    }

    return {
      sample,
      asphaltY,
      sidewalkY: asphaltY + curbStep,
      curbStep,
      sidewalkWidth,
      inJunction,
      inCulDeSacAsphalt,
      inCulDeSacIsland,
      nodePushCenter,
      nodePushRadius,
    };
  }

  /**
   * Resolves the built 3D road carriageway & sidewalk top elevation near (x, z),
   * accounting for built roadBaseY profiles, multi-layer flyovers/ramps via optional `referenceY`,
   * junction circles, and cul-de-sac turnaround bulbs.
   */
  public getRoadSurfaceInfoAt(
    x: number,
    z: number,
    excludeEdgeId?: string,
    referenceY?: number
  ): RoadSurfaceInfo | null {
    const sample = this.getNearestRoadSample(new THREE.Vector2(x, z), excludeEdgeId, referenceY);
    if (!sample) return null;
    return this.buildSurfaceInfoFromSample(x, z, sample, referenceY);
  }

  /**
   * Returns all vertically stacked road surface layers at (x, z), sorted ascending by `asphaltY`.
   */
  public getAllRoadSurfaceInfosAt(
    x: number,
    z: number,
    excludeEdgeId?: string
  ): RoadSurfaceInfo[] {
    const pt = new THREE.Vector2(x, z);
    const layerInfos: RoadSurfaceInfo[] = [];

    for (const edge of this.graph.edges.values()) {
      if (excludeEdgeId && edge.id === excludeEdgeId) continue;
      const sample = this.sampleSingleEdge(pt, edge);
      if (!sample) continue;
      if (sample.distance > sample.corridorHalfWidth + 1.5) continue;
      if (this.isSampleBeyondDeadEnd(edge, sample.t, x, z)) continue;

      const info = this.buildSurfaceInfoFromSample(x, z, sample, undefined);
      const existingIdx = layerInfos.findIndex((other) => Math.abs(other.asphaltY - info.asphaltY) <= 1.0);
      if (existingIdx >= 0) {
        if (info.sample.distance < layerInfos[existingIdx].sample.distance) {
          layerInfos[existingIdx] = info;
        }
      } else {
        layerInfos.push(info);
      }
    }

    layerInfos.sort((a, b) => a.asphaltY - b.asphaltY);
    return layerInfos;
  }

  /**
   * Returns true if point (x, z) falls within the asphalt carriageway of any road
   * or within an intersection polygon/zone, accounting for safetyMargin.
   * When `referenceElevation !== undefined`, skips junction nodes and road edges
   * whose elevation at (x, z) differs by > 2.5m.
   */
  public isPointOnRoadAsphalt(
    x: number,
    z: number,
    safetyMargin = 0.6,
    excludeEdgeId?: string,
    referenceElevation?: number
  ): boolean {
    // 1. Check intersections (junction nodes with valency >= 2)
    for (const node of this.graph.nodes.values()) {
      if (referenceElevation !== undefined) {
        const nodeElev = node.elevationOffset ?? 0;
        if (Math.abs(nodeElev - referenceElevation) > 2.5) continue;
      }
      if (this.graph.isJunctionNode(node.id)) {
        let maxAsphaltHalfW = 0;
        let connectedCount = 0;

        for (const edgeId of node.connectedEdgeIds) {
          if (excludeEdgeId && edgeId === excludeEdgeId) continue;
          const e = this.graph.edges.get(edgeId);
          if (e) {
            connectedCount++;
            const prof = { ...ROAD_PROFILES[e.type], ...e.customProfile };
            maxAsphaltHalfW = Math.max(maxAsphaltHalfW, (prof.width || 8.0) * 0.5);
          }
        }

        if (connectedCount > 0 && maxAsphaltHalfW > 0) {
          // Matching IntersectionBuilder: radius = maxW * 0.65 = maxAsphaltHalfW * 1.3
          const junctionRadius = maxAsphaltHalfW * 1.25;
          const distToNode = Math.hypot(x - node.position.x, z - node.position.z);
          if (distToNode <= junctionRadius + safetyMargin) {
            return true;
          }
        }
      }
    }

    // 2. Check linear road edge carriageway
    if (referenceElevation !== undefined) {
      // Bypass 2D-only WASM fast-path and evaluate edges at compatible elevation
      for (const edge of this.graph.edges.values()) {
        if (excludeEdgeId && edge.id === excludeEdgeId) continue;
        if (!edge.controlPoints || edge.controlPoints.length < 2) continue;

        const profile = { ...ROAD_PROFILES[edge.type], ...edge.customProfile };
        const asphaltHalfWidth = (profile.width || 8.0) * 0.5;
        const numSamples = Math.max(12, Math.min(60, Math.ceil(edge.length * 1.5)));
        let prevPt = this.graph.sampleBezier(edge.controlPoints, 0);

        for (let i = 1; i <= numSamples; i++) {
          const currPt = this.graph.sampleBezier(edge.controlPoints, i / numSamples);
          const dx = currPt.x - prevPt.x;
          const dz = currPt.z - prevPt.z;
          const segLenSq = dx * dx + dz * dz;
          if (segLenSq > 1e-6) {
            let u = ((x - prevPt.x) * dx + (z - prevPt.z) * dz) / segLenSq;
            u = Math.max(0, Math.min(1, u));
            const globalT = ((i - 1) + u) / numSamples;
            const edgeElevAt = this.graph.getEdgeElevationOffsetAt(edge, globalT);
            if (Math.abs(edgeElevAt - referenceElevation) <= 2.5) {
              const projX = prevPt.x + u * dx;
              const projZ = prevPt.z + u * dz;
              const dist = Math.hypot(x - projX, z - projZ);
              if (
                dist < asphaltHalfWidth + safetyMargin &&
                !this.isSampleBeyondDeadEnd(edge, globalT, x, z)
              ) {
                return true;
              }
            }
          }
          prevPt = currPt;
        }
      }
      return false;
    }

    const sample = this.getNearestRoadSample(new THREE.Vector2(x, z), excludeEdgeId);
    if (sample) {
      const isBeyondDeadEnd = this.isSampleBeyondDeadEnd(sample.edge, sample.t, x, z);
      if (!isBeyondDeadEnd && sample.distance < (sample.asphaltHalfWidth + safetyMargin)) {
        return true;
      }
    }

    return false;
  }

  /**
   * Returns true if a pier footing centered at (x, z) with given radius overlaps any lower
   * roadway, junction, or roundabout whose elevation at (x, z) is < currentElevAt - 2.5m.
   */
  public isPierFootprintOnLowerRoad(
    x: number,
    z: number,
    radius: number,
    currentElevAt: number,
    excludeEdgeId?: string
  ): boolean {
    // 1. Check lower junction / roundabout / cul-de-sac nodes
    for (const node of this.graph.nodes.values()) {
      const nodeElev = node.elevationOffset ?? 0;
      if (nodeElev >= currentElevAt - 2.5) continue;

      if (excludeEdgeId && node.connectedEdgeIds.length > 0 && node.connectedEdgeIds.every((eid) => eid === excludeEdgeId)) {
        continue;
      }

      const dist = Math.hypot(x - node.position.x, z - node.position.z);
      if (node.isRoundabout) {
        const rbMetrics = IntersectionBuilder.getRoundaboutMetrics(node, this.graph);
        if (dist <= rbMetrics.outerSidewalkRadius + radius + 0.65) {
          return true;
        }
      } else if (this.graph.isJunctionNode(node.id)) {
        let maxCorridorHalfW = 0;
        for (const eid of node.connectedEdgeIds) {
          if (excludeEdgeId && eid === excludeEdgeId) continue;
          const e = this.graph.edges.get(eid);
          if (!e) continue;
          const prof = { ...ROAD_PROFILES[e.type], ...e.customProfile };
          const corridor = (prof.width || 8.0) * 0.5 + (prof.sidewalkWidth ?? 0);
          maxCorridorHalfW = Math.max(maxCorridorHalfW, corridor);
        }
        if (maxCorridorHalfW > 0) {
          const jRadius = maxCorridorHalfW * 1.25;
          if (dist <= jRadius + radius + 0.65) {
            return true;
          }
        }
      } else if (
        node.connectedEdgeIds.length === 1 &&
        IntersectionBuilder.canBuildCulDeSac(node, this.graph, this.terrain)
      ) {
        const edge = this.graph.edges.get(node.connectedEdgeIds[0]);
        if (edge && edge.id !== excludeEdgeId) {
          const prof = { ...ROAD_PROFILES[edge.type], ...edge.customProfile };
          const metrics = IntersectionBuilder.getCulDeSacMetrics(
            edge.type,
            prof.width,
            prof.sidewalkWidth,
            node.culDeSacOuterRadius ?? edge.culDeSacOuterRadius
          );
          if (dist <= metrics.outerRadius + radius + 0.65) {
            return true;
          }
        }
      }
    }

    // 2. Check lower road edges
    for (const edge of this.graph.edges.values()) {
      if (excludeEdgeId && edge.id === excludeEdgeId) continue;
      if (!edge.controlPoints || edge.controlPoints.length < 2) continue;

      const prof = { ...ROAD_PROFILES[edge.type], ...edge.customProfile };
      const lowerCorridorHalfW = (prof.width || 8.0) * 0.5 + (prof.sidewalkWidth ?? 0);
      const numSamples = Math.max(12, Math.min(60, Math.ceil(edge.length * 1.5)));
      let prevPt = this.graph.sampleBezier(edge.controlPoints, 0);

      for (let i = 1; i <= numSamples; i++) {
        const currPt = this.graph.sampleBezier(edge.controlPoints, i / numSamples);
        const dx = currPt.x - prevPt.x;
        const dz = currPt.z - prevPt.z;
        const segLenSq = dx * dx + dz * dz;
        if (segLenSq > 1e-6) {
          let u = ((x - prevPt.x) * dx + (z - prevPt.z) * dz) / segLenSq;
          u = Math.max(0, Math.min(1, u));
          const globalT = ((i - 1) + u) / numSamples;
          const lowerElevAt = this.graph.getEdgeElevationOffsetAt(edge, globalT);
          if (lowerElevAt < currentElevAt - 2.5) {
            const projX = prevPt.x + u * dx;
            const projZ = prevPt.z + u * dz;
            const dist = Math.hypot(x - projX, z - projZ);
            if (
              dist <= lowerCorridorHalfW + radius + 0.65 &&
              !this.isSampleBeyondDeadEnd(edge, globalT, x, z)
            ) {
              return true;
            }
          }
        }
        prevPt = currPt;
      }
    }

    return false;
  }

  /**
   * Resolves elastic solid concrete parapet collision on elevated flyover & ramp decks (elevOffset >= 0.8m).
   * Parapets stay continuous across smooth degree-2 joints and only open inside true elevated junctions.
   */
  public resolveElevatedParapetCollision(
    x: number,
    z: number,
    y: number,
    halfWidth: number
  ): {
    collided: boolean;
    clampedX: number;
    clampedZ: number;
    normalX: number;
    normalZ: number;
    edgeId: string;
  } | null {
    const info = this.getRoadSurfaceInfoAt(x, z, undefined, y);
    if (!info) return null;

    const elevOffset = this.graph.getEdgeElevationOffsetAt(info.sample.edge, info.sample.t);
    if (elevOffset < 0.8) return null;
    if (Math.abs(info.asphaltY - y) > 2.6) return null;
    if (info.inJunction) return null;

    const sw = info.sidewalkWidth > 0 ? info.sidewalkWidth : 0;
    const maxCorridorCheck = info.sample.asphaltHalfWidth + sw + 3.0;
    if (info.sample.distance > maxCorridorCheck) return null;
    if (this.isSampleBeyondDeadEnd(info.sample.edge, info.sample.t, x, z)) return null;

    // Only open parapet envelopes inside true elevated junctions / roundabouts (never degree-2 joints)
    for (const node of this.graph.nodes.values()) {
      if (!this.graph.isJunctionNode(node.id) && !node.isRoundabout) continue;
      const nodeY = IntersectionBuilder.getJunctionAsphaltY(node, this.graph, this.terrain);
      if (Math.abs(nodeY - y) > 2.5) continue;

      let junctionOpenRadius = 4.0 * 1.25;
      if (node.isRoundabout) {
        junctionOpenRadius = IntersectionBuilder.getRoundaboutMetrics(node, this.graph).outerSidewalkRadius + 0.35;
      } else {
        let maxAsphaltHalfW = 4.0;
        let maxSidewalkW = 0;
        for (const eid of node.connectedEdgeIds) {
          const e = this.graph.edges.get(eid);
          if (!e) continue;
          const p = { ...ROAD_PROFILES[e.type], ...e.customProfile };
          maxAsphaltHalfW = Math.max(maxAsphaltHalfW, (p.width || 8.0) * 0.5);
          maxSidewalkW = Math.max(maxSidewalkW, p.sidewalkWidth ?? 0);
        }
        junctionOpenRadius = maxAsphaltHalfW * 1.25 + maxSidewalkW + 0.35;
      }

      if (Math.hypot(x - node.position.x, z - node.position.z) <= junctionOpenRadius) {
        return null;
      }
    }

    const limit = Math.max(0.35, info.sample.asphaltHalfWidth + sw - 0.26 - halfWidth);
    const outX = info.sample.normal.x;
    const outZ = info.sample.normal.y;

    if (info.sample.distance <= limit) {
      return {
        collided: false,
        clampedX: x,
        clampedZ: z,
        normalX: -outX,
        normalZ: -outZ,
        edgeId: info.sample.edge.id,
      };
    }

    const clampedX = info.sample.closestPoint.x + outX * limit;
    const clampedZ = info.sample.closestPoint.y + outZ * limit;
    return {
      collided: true,
      clampedX,
      clampedZ,
      normalX: -outX,
      normalZ: -outZ,
      edgeId: info.sample.edge.id,
    };
  }

  /**
   * Checks whether a polygon (building or lot footprint) penetrates into any road or sidewalk corridor.
   * Tests all vertices, edge midpoints, and centroid.
   */
  public isFootprintOverlappingRoad(polygon: THREE.Vector2[], safetyMargin = 0.5): boolean {
    if (!polygon || polygon.length === 0) return false;

    const pointsToTest: THREE.Vector2[] = [];
    let sumX = 0;
    let sumY = 0;

    for (let i = 0; i < polygon.length; i++) {
      const p = polygon[i];
      pointsToTest.push(p);
      sumX += p.x;
      sumY += p.y;

      const nextP = polygon[(i + 1) % polygon.length];
      pointsToTest.push(new THREE.Vector2((p.x + nextP.x) * 0.5, (p.y + nextP.y) * 0.5));
    }

    pointsToTest.push(new THREE.Vector2(sumX / polygon.length, sumY / polygon.length));

    for (const pt of pointsToTest) {
      // 1. Check nearest road corridor (asphalt + sidewalk)
      const sample = this.getNearestRoadSample(pt);
      if (sample) {
        let isBeyondDeadEnd = false;
        if (sample.t <= 0.01) {
          const sNode = this.graph.nodes.get(sample.edge.startNodeId);
          if (sNode && sNode.connectedEdgeIds.length <= 1) {
            const p1 = this.graph.sampleBezier(sample.edge.controlPoints, 0);
            const p2 = this.graph.sampleBezier(sample.edge.controlPoints, 0.05);
            const dirX = p2.x - p1.x;
            const dirZ = p2.z - p1.z;
            if ((pt.x - p1.x) * dirX + (pt.y - p1.z) * dirZ < 0) {
              isBeyondDeadEnd = true;
            }
          }
        } else if (sample.t >= 0.99) {
          const eNode = this.graph.nodes.get(sample.edge.endNodeId);
          if (eNode && eNode.connectedEdgeIds.length <= 1) {
            const p1 = this.graph.sampleBezier(sample.edge.controlPoints, 0.95);
            const p2 = this.graph.sampleBezier(sample.edge.controlPoints, 1.0);
            const dirX = p2.x - p1.x;
            const dirZ = p2.z - p1.z;
            if ((pt.x - p2.x) * dirX + (pt.y - p2.z) * dirZ > 0) {
              isBeyondDeadEnd = true;
            }
          }
        }

        if (!isBeyondDeadEnd && sample.distance < (sample.corridorHalfWidth + safetyMargin)) {
          return true;
        }
      }

      // 2. Check junction intersection boxes
      for (const node of this.graph.nodes.values()) {
        if (this.graph.isJunctionNode(node.id)) {
          let maxCorridorHalfW = 0;
          for (const edgeId of node.connectedEdgeIds) {
            const e = this.graph.edges.get(edgeId);
            if (e) {
              const prof = { ...ROAD_PROFILES[e.type], ...e.customProfile };
              const corridor = (prof.width || 8.0) * 0.5 + (prof.sidewalkWidth || 0);
              maxCorridorHalfW = Math.max(maxCorridorHalfW, corridor);
            }
          }
          if (maxCorridorHalfW > 0) {
            const jRadius = maxCorridorHalfW * 1.25;
            const dist = Math.hypot(pt.x - node.position.x, pt.y - node.position.z);
            if (dist <= jRadius + safetyMargin) {
              return true;
            }
          }
        }
      }
    }

    return false;
  }

  /**
   * Road Clearance & Auto-Eviction System:
   * Clears objects that accidentally invade the road asphalt or corridor:
   * - Landscape items in intersections are cleanly disposed.
   * - Landscape items on road asphalt are relocated to the safe sidewalk edge.
   * - Lots and buildings penetrating the road corridor are shifted along the normal vector.
   */
  public enforceRoadClearance(
    landscapeManager?: LandscapeManager,
    lotManager?: LotManager,
    buildingManager?: BuildingManager
  ): {
    evictedCount: number;
    relocatedLandscapeCount: number;
    shiftedLotsCount: number;
    shiftedBuildingsCount: number;
  } {
    const lm = landscapeManager || this.landscapeManager;
    const lotMgr = lotManager || this.lotManager;
    const bldMgr = buildingManager || this.buildingManager;

    let evictedCount = 0;
    let relocatedLandscapeCount = 0;
    let shiftedLotsCount = 0;
    let shiftedBuildingsCount = 0;

    // 1. Landscape Items
    if (lm) {
      const itemsSnapshot = Array.from(lm.items.values());
      for (const item of itemsSnapshot) {
        const pt = new THREE.Vector2(item.position.x, item.position.z);
        const sample = this.getNearestRoadSample(pt);
        if (!sample) continue;
        // Elevated flyover (+6m) spans overhead — do not evict ground trees/props beneath it
        if (this.graph.getEdgeElevationOffsetAt(sample.edge, sample.t) >= 3.0) continue;

        if (sample.distance < sample.asphaltHalfWidth + 0.6) {
          // Check if located in an intersection
          let isIntersection = false;
          for (const node of this.graph.nodes.values()) {
            if ((node.elevationOffset ?? 0) >= 3.0) continue;
            if (this.graph.isJunctionNode(node.id)) {
              let maxAsphaltHalfW = 4.0;
              for (const edgeId of node.connectedEdgeIds) {
                const e = this.graph.edges.get(edgeId);
                if (e) {
                  const prof = { ...ROAD_PROFILES[e.type], ...e.customProfile };
                  maxAsphaltHalfW = Math.max(maxAsphaltHalfW, (prof.width || 8.0) * 0.5);
                }
              }
              const jRadius = maxAsphaltHalfW * 1.25;
              if (Math.hypot(item.position.x - node.position.x, item.position.z - node.position.z) <= jRadius + 0.6) {
                isIntersection = true;
                break;
              }
            }
          }

          if (isIntersection) {
            lm.removeItem(item.id);
            evictedCount++;
          } else {
            const sidewalkWidth = Math.max(1.2, sample.corridorHalfWidth - sample.asphaltHalfWidth);
            const safeDist = sample.asphaltHalfWidth + Math.max(0.8, sidewalkWidth * 0.7);
            const newX = sample.closestPoint.x + sample.normal.x * safeDist;
            const newZ = sample.closestPoint.y + sample.normal.y * safeDist;
            const snappedY = this.terrain ? this.terrain.getHeightAt(newX, newZ) : item.position.y;
            lm.updateItemPosition(item.id, new THREE.Vector3(newX, snappedY, newZ));
            relocatedLandscapeCount++;
          }
        }
      }

      this.resnapPropsOrDefer();
    }

    // 2. Lots
    if (lotMgr) {
      for (const lot of lotMgr.lots.values()) {
        const hw = lot.width * 0.5;
        const hl = lot.length * 0.5;
        const corners = [
          new THREE.Vector2(lot.position.x - hw, lot.position.z - hl),
          new THREE.Vector2(lot.position.x + hw, lot.position.z - hl),
          new THREE.Vector2(lot.position.x + hw, lot.position.z + hl),
          new THREE.Vector2(lot.position.x - hw, lot.position.z + hl),
        ];
        const testPts = [...corners];
        for (let i = 0; i < 4; i++) {
          testPts.push(new THREE.Vector2((corners[i].x + corners[(i + 1) % 4].x) * 0.5, (corners[i].y + corners[(i + 1) % 4].y) * 0.5));
        }
        testPts.push(new THREE.Vector2(lot.position.x, lot.position.z));

        let maxPen = 0;
        let pushNormal = new THREE.Vector2(0, 0);

        for (const pt of testPts) {
          const sample = this.getNearestRoadSample(pt);
          if (
            sample &&
            this.graph.getEdgeElevationOffsetAt(sample.edge, sample.t) < 3.0 &&
            sample.distance < sample.corridorHalfWidth + 0.5
          ) {
            const pen = (sample.corridorHalfWidth + 0.5) - sample.distance;
            if (pen > maxPen) {
              maxPen = pen;
              pushNormal.copy(sample.normal);
            }
          }
        }

        if (maxPen > 0 && pushNormal.lengthSq() > 0.001) {
          lot.position.x += pushNormal.x * (maxPen + 0.1);
          lot.position.z += pushNormal.y * (maxPen + 0.1);
          lotMgr.rebuildLotMesh(lot);
          shiftedLotsCount++;
        }
      }
    }

    // 3. Buildings
    if (bldMgr) {
      for (const bld of bldMgr.buildings.values()) {
        const hw = (bld.width || 10) * 0.5;
        const hl = (bld.length || 10) * 0.5;
        const rot = bld.rotationY || 0;
        const cos = Math.cos(rot);
        const sin = Math.sin(rot);
        const corners = [
          new THREE.Vector2(bld.position.x + (-hw * cos - -hl * sin), bld.position.z + (-hw * sin + -hl * cos)),
          new THREE.Vector2(bld.position.x + (hw * cos - -hl * sin),  bld.position.z + (hw * sin + -hl * cos)),
          new THREE.Vector2(bld.position.x + (hw * cos - hl * sin),   bld.position.z + (hw * sin + hl * cos)),
          new THREE.Vector2(bld.position.x + (-hw * cos - hl * sin),  bld.position.z + (-hw * sin + hl * cos)),
        ];
        const testPts = [...corners];
        for (let i = 0; i < 4; i++) {
          testPts.push(new THREE.Vector2((corners[i].x + corners[(i + 1) % 4].x) * 0.5, (corners[i].y + corners[(i + 1) % 4].y) * 0.5));
        }
        testPts.push(new THREE.Vector2(bld.position.x, bld.position.z));

        let maxPen = 0;
        let pushNormal = new THREE.Vector2(0, 0);

        for (const pt of testPts) {
          const sample = this.getNearestRoadSample(pt);
          if (
            sample &&
            this.graph.getEdgeElevationOffsetAt(sample.edge, sample.t) < 3.0 &&
            sample.distance < sample.corridorHalfWidth + 0.5
          ) {
            const pen = (sample.corridorHalfWidth + 0.5) - sample.distance;
            if (pen > maxPen) {
              maxPen = pen;
              pushNormal.copy(sample.normal);
            }
          }
        }

        if (maxPen > 0 && pushNormal.lengthSq() > 0.001) {
          bld.position.x += pushNormal.x * (maxPen + 0.2);
          bld.position.z += pushNormal.y * (maxPen + 0.2);
          bldMgr.updateBuilding(bld);
          shiftedBuildingsCount++;
        }
      }
    }

    return {
      evictedCount,
      relocatedLandscapeCount,
      shiftedLotsCount,
      shiftedBuildingsCount,
    };
  }

  public setSubsurfaceDrainageVisible(visible: boolean): void {
    for (const group of this.edgeGroups.values()) {
      const drainage = group.getObjectByName('SubsurfaceDrainage') || group.userData.subsurfaceDrainage;
      if (drainage) {
        drainage.visible = visible;
      }
    }
  }

  public selectEdge(edgeId: string | null): void {
    const prevSelected = this.selectedEdgeId;
    // Un-highlight previous
    if (this.selectedEdgeId && this.edgeGroups.has(this.selectedEdgeId)) {
      const g = this.edgeGroups.get(this.selectedEdgeId)!;
      g.position.y = 0;
    }

    this.selectedEdgeId = edgeId;
    if (edgeId) {
      this.selectedNodeId = null;
    }

    // Highlight new
    if (edgeId && this.edgeGroups.has(edgeId)) {
      const g = this.edgeGroups.get(edgeId)!;
      g.position.y = 0.08; // Slight lift to indicate selection
    }

    if (prevSelected !== edgeId && this.roadBatchingEnabled && this.batchDepth === 0) {
      this.rebuildStaticRoadBatches();
    }
  }

  public selectNode(nodeId: string | null): void {
    const prevNode = this.selectedNodeId;
    if (nodeId && this.selectedEdgeId) {
      this.selectEdge(null);
    }
    this.selectedNodeId = nodeId && this.graph.nodes.has(nodeId) ? nodeId : null;
    if (prevNode !== this.selectedNodeId && this.roadBatchingEnabled && this.batchDepth === 0) {
      this.rebuildStaticRoadBatches();
    }
  }

  public resolveRoadHit(
    hit: THREE.Intersection | null | undefined
  ): { kind: 'edge' | 'node'; id: string; object: THREE.Object3D } | null {
    if (!hit || !hit.object) return null;
    const obj = hit.object as any;
    if (obj.isBatchedMesh && typeof (hit as any).batchId === 'number') {
      const lookup = this.batchRoadSlotLookup.get(obj as THREE.BatchedMesh);
      const entry = lookup?.[(hit as any).batchId];
      if (entry) {
        const targetObj =
          entry.kind === 'edge'
            ? this.edgeGroups.get(entry.id)
            : this.intersectionMeshes.get(entry.id);
        return { kind: entry.kind, id: entry.id, object: targetObj || entry.sourceMesh };
      }
    }
    let curr: THREE.Object3D | null = hit.object;
    while (curr && curr !== this.masterGroup) {
      if (curr.userData?.nodeId) {
        return { kind: 'node', id: String(curr.userData.nodeId), object: curr };
      }
      if (curr.userData?.edgeId) {
        return { kind: 'edge', id: String(curr.userData.edgeId), object: curr };
      }
      curr = curr.parent;
    }
    return null;
  }

  public restoreStaticRoadSourceMeshes(): void {
    for (const b of this.staticRoadBatches) {
      this.masterGroup.remove(b);
      b.dispose();
    }
    this.staticRoadBatches = [];
    for (const parentMesh of this.staticRoadGeoSwappedParents) {
      if (parentMesh.userData?._batchedOrigDrawRange && parentMesh.geometry) {
        const dr = parentMesh.userData._batchedOrigDrawRange as { start: number; count: number };
        parentMesh.geometry.setDrawRange(dr.start, dr.count);
        delete parentMesh.userData._batchedOrigDrawRange;
      }
      if (parentMesh.userData) {
        delete parentMesh.userData._batchedIntoRoadMesh;
      }
    }
    this.staticRoadGeoSwappedParents = [];
    for (const src of this.staticRoadBatchedSources) {
      src.visible = true;
      if (src.userData) {
        delete src.userData._batchedIntoRoadMesh;
      }
    }
    this.staticRoadBatchedSources = [];
  }

  public setRoadBatchingEnabled(enabled: boolean): void {
    if (this.roadBatchingEnabled === enabled) return;
    this.roadBatchingEnabled = enabled;
    if (!enabled) {
      this.restoreStaticRoadSourceMeshes();
    } else if (this.batchDepth === 0) {
      this.rebuildStaticRoadBatches();
    }
  }

  public flushStaticRoadBatches(): { batchesCreated: number; meshesConsolidated: number } {
    if (!this.roadBatchingEnabled) return { batchesCreated: 0, meshesConsolidated: 0 };
    if (!this.roadBatchDirty && this.staticRoadBatches.length > 0) {
      return {
        batchesCreated: this.staticRoadBatches.length,
        meshesConsolidated: this.staticRoadBatchedSources.length,
      };
    }
    return this.rebuildStaticRoadBatches();
  }

  public getStaticRoadBatchStats(): {
    batchedMeshes: number;
    consolidatedSourceMeshes: number;
    visibleRoadDrawCalls: number;
  } {
    let visibleRoadDrawCalls = this.staticRoadBatches.length;
    const countUnbatched = (root: THREE.Object3D) => {
      if (!root.visible) return;
      root.traverse((obj) => {
        if (!obj.visible) return;
        if (
          obj.name === 'SubsurfaceDrainage' ||
          obj.userData?.isSubsurfaceDrainage ||
          obj.userData?.isApillBulb ||
          obj.userData?._batchedOrigDrawRange
        ) {
          return;
        }
        const m = obj as THREE.Mesh;
        if (m.isMesh && !(m as THREE.InstancedMesh).isInstancedMesh && !(m as any).isBatchedMesh) {
          let p: THREE.Object3D | null = m.parent;
          let hiddenAncestor = false;
          while (p && p !== root) {
            if (!p.visible) {
              hiddenAncestor = true;
              break;
            }
            p = p.parent;
          }
          if (!hiddenAncestor) visibleRoadDrawCalls++;
        }
      });
    };
    for (const g of this.edgeGroups.values()) countUnbatched(g);
    for (const m of this.intersectionMeshes.values()) countUnbatched(m);
    return {
      batchedMeshes: this.staticRoadBatches.length,
      consolidatedSourceMeshes:
        this.staticRoadBatchedSources.length + this.staticRoadGeoSwappedParents.length,
      visibleRoadDrawCalls,
    };
  }

  /**
   * Arscity v10.0 Gate 2: Static Road Network Mega-Batching.
   * Consolidates static per-edge & intersection road sub-meshes sharing identical materials
   * (asphalt, sidewalk, curb, retaining skirt, markings, zebra, tactile strip, medians, APILL poles/housings)
   * into THREE.BatchedMesh buffers so RoadsMasterGroup static road draw calls drop from ~427 to < 25
   * while preserving interactive road editing, hillside grading, selection, APILL signals, and 2D Denah.
   */
  public rebuildStaticRoadBatches(): { batchesCreated: number; meshesConsolidated: number } {
    this.restoreStaticRoadSourceMeshes();
    this.roadBatchDirty = false;
    if (!this.roadBatchingEnabled) {
      return { batchesCreated: 0, meshesConsolidated: 0 };
    }

    interface RoadBatchItem {
      kind: 'edge' | 'node';
      id: string;
      mesh: THREE.Mesh;
    }
    interface RoadBatchBucket {
      material: THREE.Material;
      castShadow: boolean;
      receiveShadow: boolean;
      needUv: boolean;
      needColor: boolean;
      items: RoadBatchItem[];
    }

    const buckets = new Map<string, RoadBatchBucket>();

    const isInsideExcludedSubtree = (obj: THREE.Object3D, stopAt: THREE.Object3D | null): boolean => {
      let cur: THREE.Object3D | null = obj;
      while (cur && cur !== stopAt) {
        if (
          !cur.visible ||
          cur.name === 'SubsurfaceDrainage' ||
          cur.name === 'TrafficSignalsMasterGroup' ||
          cur.name === 'RoadInstancedProps' ||
          cur.userData?.isSubsurfaceDrainage ||
          cur.userData?.isApillBulb ||
          cur.userData?.isAnimated ||
          cur.userData?.skipBatching ||
          cur.userData?.isTrafficSignal
        ) {
          return true;
        }
        cur = cur.parent;
      }
      return false;
    };

    const collectMesh = (kind: 'edge' | 'node', id: string, root: THREE.Object3D) => {
      root.updateMatrixWorld(true);
      root.traverse((child) => {
        const mesh = child as THREE.Mesh;
        if (
          !mesh.isMesh ||
          (mesh as THREE.InstancedMesh).isInstancedMesh ||
          (mesh as any).isBatchedMesh
        ) {
          return;
        }
        if (isInsideExcludedSubtree(mesh, root.parent)) return;
        if (Array.isArray(mesh.material) || !mesh.material || !mesh.geometry) return;

        const geom = mesh.geometry;
        const posAttr = geom.getAttribute('position');
        if (!posAttr || posAttr.count <= 0) return;

        // Consolidate identical static road materials into 1 batch per material (promoting castShadow when needed)
        // so RoadsMasterGroup stays strictly < 25 draw calls even on large metropolitan grids!
        const bucketKey = mesh.material.uuid;

        let bucket = buckets.get(bucketKey);
        if (!bucket) {
          bucket = {
            material: mesh.material,
            castShadow: mesh.castShadow,
            receiveShadow: true,
            needUv: false,
            needColor: false,
            items: [],
          };
          buckets.set(bucketKey, bucket);
        } else if (mesh.castShadow) {
          bucket.castShadow = true;
        }

        if (geom.getAttribute('uv')) bucket.needUv = true;
        if (geom.getAttribute('color')) bucket.needColor = true;
        bucket.items.push({ kind, id, mesh });
      });
    };

    for (const [edgeId, group] of this.edgeGroups.entries()) {
      if (edgeId === this.selectedEdgeId) continue;
      if (!group.visible || constructionAnimator.isActivelyStepping(group)) continue;
      collectMesh('edge', edgeId, group);
    }

    for (const [nodeId, intMesh] of this.intersectionMeshes.entries()) {
      if (nodeId === this.selectedNodeId) continue;
      if (!intMesh.visible) continue;
      collectMesh('node', nodeId, intMesh);
    }

    let batchesCreated = 0;
    let meshesConsolidated = 0;
    let bucketIdx = 0;

    for (const bucket of buckets.values()) {
      if (bucket.items.length < 2) continue;

      const normGeos: THREE.BufferGeometry[] = [];
      const tempGeosToDispose: THREE.BufferGeometry[] = [];
      let totalVerts = 0;
      let totalIndices = 0;

      for (const item of bucket.items) {
        const ng = normalizeGeometryForBatch(item.mesh.geometry, {
          includeUv: bucket.needUv,
          includeColor: bucket.needColor,
        });
        normGeos.push(ng);
        if (ng !== item.mesh.geometry) {
          tempGeosToDispose.push(ng);
        }
        totalVerts += ng.getAttribute('position').count;
        totalIndices += ng.index ? ng.index.count : ng.getAttribute('position').count;
      }

      if (totalVerts <= 0) {
        for (const tg of tempGeosToDispose) tg.dispose();
        continue;
      }

      try {
        const batched = new THREE.BatchedMesh(
          bucket.items.length,
          totalVerts,
          Math.max(totalIndices, 1),
          bucket.material
        );
        batched.name = `BatchedRoadStatic_${bucketIdx++}`;
        batched.castShadow = bucket.castShadow;
        batched.receiveShadow = bucket.receiveShadow;
        batched.frustumCulled = true;
        batched.matrixAutoUpdate = false;
        batched.updateMatrix();
        batched.userData.isStaticRoadBatchedMesh = true;

        const slotMeta: Array<{ kind: 'edge' | 'node'; id: string; sourceMesh: THREE.Mesh }> = [];
        for (let idx = 0; idx < bucket.items.length; idx++) {
          const item = bucket.items[idx];
          const batchId = batched.addGeometry(normGeos[idx]);
          batched.setMatrixAt(batchId, item.mesh.matrixWorld);
          batched.setVisibleAt(batchId, true);
          slotMeta[batchId] = { kind: item.kind, id: item.id, sourceMesh: item.mesh };
          item.mesh.userData._batchedIntoRoadMesh = true;

          // If a batched mesh carries visible child objects (e.g. IntersectionMesh carrying Zebra/ApillSignalRig),
          // suppress parent rendering via drawRange(0, 0) so children keep rendering AND real geometry attributes remain intact!
          if (item.mesh.children.length > 0) {
            item.mesh.userData._batchedOrigDrawRange = {
              start: item.mesh.geometry.drawRange.start,
              count: item.mesh.geometry.drawRange.count,
            };
            item.mesh.geometry.setDrawRange(0, 0);
            this.staticRoadGeoSwappedParents.push(item.mesh);
          } else {
            item.mesh.visible = false;
            this.staticRoadBatchedSources.push(item.mesh);
          }
          meshesConsolidated++;
        }

        batched.computeBoundingBox();
        batched.computeBoundingSphere();
        this.batchRoadSlotLookup.set(batched, slotMeta);
        this.masterGroup.add(batched);
        this.staticRoadBatches.push(batched);
        batchesCreated++;
      } catch (err) {
        for (const item of bucket.items) {
          if (item.mesh.userData?._batchedOrigDrawRange && item.mesh.geometry) {
            const dr = item.mesh.userData._batchedOrigDrawRange as { start: number; count: number };
            item.mesh.geometry.setDrawRange(dr.start, dr.count);
            delete item.mesh.userData._batchedOrigDrawRange;
          }
          item.mesh.visible = true;
          if (item.mesh.userData) delete item.mesh.userData._batchedIntoRoadMesh;
        }
        console.warn('[RoadManager] Skipping incompatible road batch:', err);
      } finally {
        for (const tg of tempGeosToDispose) tg.dispose();
      }
    }

    this.masterGroup.userData._cachedBoundingSphere = undefined;
    return { batchesCreated, meshesConsolidated };
  }

  public getSelectedNode(): RoadNode | null {
    return this.selectedNodeId ? this.graph.nodes.get(this.selectedNodeId) ?? null : null;
  }

  public getIntersectionMesh(nodeId: string): THREE.Mesh | undefined {
    return this.intersectionMeshes.get(nodeId);
  }

  /**
   * Returns true if a road node is a 3-way or 4-way+ vehicular intersection eligible
   * for 1-click conversion into a landscaped Nusantara Roundabout (Bundaran).
   */
  public canConvertToRoundabout(nodeId: string): boolean {
    const node = this.graph.nodes.get(nodeId);
    if (!node || node.connectedEdgeIds.length < 3) return false;
    let vehicularCount = 0;
    for (const eid of node.connectedEdgeIds) {
      const e = this.graph.edges.get(eid);
      if (!e) continue;
      if (e.type !== 'pedestrian' && e.type !== 'cycle') {
        vehicularCount++;
      }
    }
    return vehicularCount >= 3;
  }

  /**
   * Converts a 3-way / 4-way+ intersection into a landscaped Roundabout (or restores it),
   * rebuilding intersection + connected road meshes and triggering graph/APILL refresh.
   */
  public setNodeRoundabout(nodeId: string, isRoundabout: boolean): boolean {
    const node = this.graph.nodes.get(nodeId);
    if (!node) return false;
    if (isRoundabout && !this.canConvertToRoundabout(nodeId)) return false;

    node.isRoundabout = isRoundabout;
    this.rebuildNodeAndConnectedEdges(nodeId);
    this.notifyGraphChangedOrDefer();
    return true;
  }

  public toggleRoundabout(nodeId: string): boolean {
    const node = this.graph.nodes.get(nodeId);
    if (!node) return false;
    return this.setNodeRoundabout(nodeId, !node.isRoundabout);
  }

  /**
   * Finds the nearest 3-way / 4-way intersection node eligible for Roundabout conversion.
   */
  public findNearestRoundaboutCandidate(point: THREE.Vector3, maxRadius: number = 18.0): RoadNode | null {
    let best: RoadNode | null = null;
    let bestDist = maxRadius;
    for (const node of this.graph.nodes.values()) {
      if (!this.canConvertToRoundabout(node.id)) continue;
      const d = Math.hypot(node.position.x - point.x, node.position.z - point.z);
      if (d <= bestDist) {
        bestDist = d;
        best = node;
      }
    }
    return best;
  }

  private disposeGroup(group: THREE.Group): void {
    group.traverse((child) => {
      if ((child as THREE.Mesh).isMesh) {
        const mesh = child as THREE.Mesh;
        if (mesh.geometry && !mesh.geometry.userData?.isSharedGeometry) {
          mesh.geometry.dispose();
        }
        if (mesh.userData?.isUniqueMaterial && mesh.material) {
          if (Array.isArray(mesh.material)) {
            mesh.material.forEach((m) => {
              if (m && !m.userData?.isSharedMaterial) m.dispose();
            });
          } else if (!mesh.material.userData?.isSharedMaterial) {
            mesh.material.dispose();
          }
        }
      }
    });
  }

  /**
   * Computes the outgoing continuation unit tangent (XZ plane) from a dead-end node,
   * pointing outward away from the existing road segment so a new road continues seamlessly.
   */
  public getNodeOutgoingTangent(nodeId: string): THREE.Vector3 | null {
    const node = this.graph.nodes.get(nodeId);
    if (!node || node.connectedEdgeIds.length !== 1) return null;
    const edge = this.graph.edges.get(node.connectedEdgeIds[0]);
    if (!edge || !edge.controlPoints || edge.controlPoints.length < 2) return null;

    if (edge.startNodeId === node.id) {
      const p0 = this.graph.sampleBezier(edge.controlPoints, 0.0);
      const p1 = this.graph.sampleBezier(edge.controlPoints, 0.08);
      const tan = new THREE.Vector3(p0.x - p1.x, 0, p0.z - p1.z);
      return tan.lengthSq() > 1e-6 ? tan.normalize() : null;
    }
    if (edge.endNodeId === node.id) {
      const p0 = this.graph.sampleBezier(edge.controlPoints, 0.92);
      const p1 = this.graph.sampleBezier(edge.controlPoints, 1.0);
      const tan = new THREE.Vector3(p1.x - p0.x, 0, p1.z - p0.z);
      return tan.lengthSq() > 1e-6 ? tan.normalize() : null;
    }
    return null;
  }

  /**
   * Finds the closest magnetic continuation / junction snap node within `snapRadius` (default 8.0m).
   */
  public findContinuationSnapNode(
    cursorPos: THREE.Vector3,
    snapRadius = 8.0
  ): {
    node: RoadNode;
    position: THREE.Vector3;
    outgoingTangent: THREE.Vector3 | null;
    isDeadEnd: boolean;
    distance: number;
  } | null {
    let bestNode: RoadNode | null = null;
    let bestDist = snapRadius;

    for (const node of this.graph.nodes.values()) {
      const d = Math.hypot(cursorPos.x - node.position.x, cursorPos.z - node.position.z);
      if (d <= bestDist) {
        bestDist = d;
        bestNode = node;
      }
    }

    if (!bestNode) return null;

    const isDeadEnd = bestNode.connectedEdgeIds.length === 1;
    return {
      node: bestNode,
      position: bestNode.position.clone(),
      outgoingTangent: isDeadEnd ? this.getNodeOutgoingTangent(bestNode.id) : null,
      isDeadEnd,
      distance: bestDist
    };
  }

  /**
   * Collects all graph node IDs whose roads/intersections fall within the grading
   * influence zone of `edge` so nearby edges re-conform cleanly to updated terrain.
   */
  private collectImpactedNodesForEdge(edge: RoadEdge): Set<string> {
    const impacted = new Set<string>([edge.startNodeId, edge.endNodeId]);
    let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
    for (let s = 0; s <= 12; s++) {
      const p = this.graph.sampleBezier(edge.controlPoints, s / 12);
      minX = Math.min(minX, p.x);
      maxX = Math.max(maxX, p.x);
      minZ = Math.min(minZ, p.z);
      maxZ = Math.max(maxZ, p.z);
    }
    const profile = { ...ROAD_PROFILES[edge.type], ...edge.customProfile };
    const pad = (profile.width || 8) * 0.5 + (profile.sidewalkWidth || 0) + 12.0;
    minX -= pad;
    maxX += pad;
    minZ -= pad;
    maxZ += pad;

    for (const node of this.graph.nodes.values()) {
      if (
        node.position.x >= minX &&
        node.position.x <= maxX &&
        node.position.z >= minZ &&
        node.position.z <= maxZ
      ) {
        impacted.add(node.id);
      }
    }
    return impacted;
  }

  /**
   * Grades hillside terrain beneath a single road corridor and its junction pads
   * so carriageways and intersections never suffer terrain poke-through or jagged ramps.
   */
  public gradeTerrainForRoad(edge: RoadEdge): void {
    const startNode = this.graph.nodes.get(edge.startNodeId);
    const endNode = this.graph.nodes.get(edge.endNodeId);
    const sElev = edge.startElevationOffset ?? startNode?.elevationOffset ?? edge.elevationOffset ?? 0;
    const eElev = edge.endElevationOffset ?? endNode?.elevationOffset ?? edge.elevationOffset ?? 0;
    // Pure elevated flyovers (+6m) float cleanly on viaduct piers without bulldozing ground terrain
    if (sElev >= 2.5 && eElev >= 2.5) return;

    const terrainAny = this.terrain as any;
    if (!this.terrain || typeof terrainAny.gradeRoadCorridor !== 'function') return;

    const getDesignY = (x: number, z: number): number =>
      typeof terrainAny.getDesignSurfaceHeightAt === 'function'
        ? terrainAny.getDesignSurfaceHeightAt(x, z)
        : this.terrain!.getHeightAt(x, z);

    const segments = Math.max(12, Math.ceil((edge.length || 20) / 1.25));
    const pts: THREE.Vector3[] = [];
    const rawY: number[] = [];
    const gradedY: number[] = [];
    const isBridge: boolean[] = [];

    for (let i = 0; i <= segments; i++) {
      const pt = this.graph.sampleBezier(edge.controlPoints, i / segments);
      pts.push(pt);
      const y = getDesignY(pt.x, pt.z);
      rawY.push(y);
      gradedY.push(y);
      isBridge.push(y < -0.20);
    }

    // Smooth non-bridge interior longitudinal profile (anchors start/end endpoints & river banks)
    const scratch = [...gradedY];
    for (let pass = 0; pass < 6; pass++) {
      for (let i = 1; i < segments; i++) {
        if (isBridge[i] || isBridge[i - 1] || isBridge[i + 1]) {
          scratch[i] = gradedY[i];
          continue;
        }
        let smoothed = 0.25 * gradedY[i - 1] + 0.5 * gradedY[i] + 0.25 * gradedY[i + 1];
        if (rawY[i] >= 0.20) {
          smoothed = Math.max(0.20, smoothed);
        }
        scratch[i] = smoothed;
      }
      for (let i = 1; i < segments; i++) {
        gradedY[i] = scratch[i];
      }
    }

    const samples = pts.map((pt, i) => ({
      x: pt.x,
      z: pt.z,
      y: gradedY[i],
      isBridge: isBridge[i],
    }));

    const profile = { ...ROAD_PROFILES[edge.type], ...edge.customProfile };
    const roadHalfWidth = (profile.width || 8.0) * 0.5 + (profile.sidewalkWidth || 0);
    terrainAny.gradeRoadCorridor(samples, roadHalfWidth, 6.3);

    if (typeof terrainAny.gradeCircularPad === 'function') {
      for (const nid of [edge.startNodeId, edge.endNodeId]) {
        const node = this.graph.nodes.get(nid);
        if (!node) continue;
        const nodeY = getDesignY(node.position.x, node.position.z);
        if (nodeY < -0.20) continue;

        if (this.graph.isJunctionNode(node.id)) {
          let maxW = profile.width || 8.0;
          let maxSw = profile.sidewalkWidth || 0;
          for (const ceId of node.connectedEdgeIds) {
            const ce = this.graph.edges.get(ceId);
            if (!ce) continue;
            const cp = { ...ROAD_PROFILES[ce.type], ...ce.customProfile };
            maxW = Math.max(maxW, cp.width || 8.0);
            maxSw = Math.max(maxSw, cp.sidewalkWidth || 0);
          }
          terrainAny.gradeCircularPad(
            node.position.x,
            node.position.z,
            nodeY,
            maxW * 0.62 + maxSw * 0.5 + 0.6,
            4.5,
            true
          );
        } else if (
          IntersectionBuilder.canBuildCulDeSac(
            node,
            this.graph,
            this.terrain,
            (c, r) => this.isAreaClearForCulDeSac(c, r)
          )
        ) {
          const culMetrics = IntersectionBuilder.getCulDeSacMetrics(
            edge.type,
            profile.width || 8.0,
            profile.sidewalkWidth || 0,
            node.culDeSacOuterRadius ?? edge.culDeSacOuterRadius
          );
          terrainAny.gradeCircularPad(
            node.position.x,
            node.position.z,
            nodeY,
            culMetrics.outerRadius + 1.2,
            4.0,
            true
          );
        }
      }
    }
  }

  /**
   * Grades terrain for every road in the graph before mesh rebuilding.
   */
  public gradeTerrainForAllRoads(): void {
    const terrainAny = this.terrain as any;
    if (!this.terrain || typeof terrainAny.gradeRoadCorridor !== 'function') return;

    if (typeof terrainAny.clearRoadBedMask === 'function') {
      terrainAny.clearRoadBedMask();
    }

    const getDesignY = (x: number, z: number): number =>
      typeof terrainAny.getDesignSurfaceHeightAt === 'function'
        ? terrainAny.getDesignSurfaceHeightAt(x, z)
        : this.terrain!.getHeightAt(x, z);

    for (const edge of this.graph.edges.values()) {
      this.gradeTerrainForRoad(edge);
    }

    if (typeof terrainAny.gradeCircularPad === 'function') {
      for (const node of this.graph.nodes.values()) {
        if ((node.elevationOffset ?? 0) >= 2.5) continue;
        const nodeY = getDesignY(node.position.x, node.position.z);
        if (nodeY < -0.20) continue;

        if (this.graph.isJunctionNode(node.id)) {
          let maxW = 8.0;
          let maxSw = 0;
          for (const ceId of node.connectedEdgeIds) {
            const ce = this.graph.edges.get(ceId);
            if (!ce) continue;
            const cp = { ...ROAD_PROFILES[ce.type], ...ce.customProfile };
            maxW = Math.max(maxW, cp.width || 8.0);
            maxSw = Math.max(maxSw, cp.sidewalkWidth || 0);
          }
          terrainAny.gradeCircularPad(
            node.position.x,
            node.position.z,
            nodeY,
            maxW * 0.62 + maxSw * 0.5 + 0.6,
            4.5,
            true
          );
        } else if (
          node.connectedEdgeIds.length === 1 &&
          IntersectionBuilder.canBuildCulDeSac(
            node,
            this.graph,
            this.terrain,
            (c, r) => this.isAreaClearForCulDeSac(c, r)
          )
        ) {
          const edge = this.graph.edges.get(node.connectedEdgeIds[0]);
          if (edge) {
            const cp = { ...ROAD_PROFILES[edge.type], ...edge.customProfile };
            const culMetrics = IntersectionBuilder.getCulDeSacMetrics(
              edge.type,
              cp.width || 8.0,
              cp.sidewalkWidth || 0,
              node.culDeSacOuterRadius ?? edge.culDeSacOuterRadius
            );
            terrainAny.gradeCircularPad(
              node.position.x,
              node.position.z,
              nodeY,
              culMetrics.outerRadius + 1.2,
              4.0,
              true
            );
          }
        }
      }
    }

    const pos = this.terrain.mesh?.geometry?.attributes?.position;
    if (pos) {
      pos.needsUpdate = true;
      this.terrain.mesh.geometry.computeVertexNormals();
    }
  }

  public rebuildAll(): void {
    this.restoreStaticRoadSourceMeshes();
    this.gradeTerrainForAllRoads();
    for (const edgeId of this.graph.edges.keys()) {
      this.rebuildEdgeMesh(edgeId);
    }
    for (const nodeId of this.graph.nodes.keys()) {
      this.rebuildNodeIntersections(nodeId);
    }
    this.resnapPropsOrDefer();
    if (this.roadBatchingEnabled) {
      this.rebuildStaticRoadBatches();
    }
  }

  public clearAll(): void {
    this.restoreStaticRoadSourceMeshes();
    this.selectEdge(null);
    this.selectedNodeId = null;
    this.propBatcher.clearAll();
    for (const group of this.edgeGroups.values()) {
      constructionAnimator.cancelAnimation(group);
      this.masterGroup.remove(group);
      this.disposeGroup(group);
    }
    for (const mesh of this.intersectionMeshes.values()) {
      this.masterGroup.remove(mesh);
      mesh.traverse((child) => {
        if ((child as THREE.Mesh).isMesh) {
          (child as THREE.Mesh).geometry?.dispose();
        }
      });
    }
    this.edgeGroups.clear();
    this.intersectionMeshes.clear();
    this.masterGroup.userData._cachedBoundingSphere = undefined;
    this.graph.edges.clear();
    this.graph.nodes.clear();
    if (this.onGraphChanged) {
      this.onGraphChanged(0);
    }
  }

  public dispose(): void {
    this.restoreStaticRoadSourceMeshes();
    this.propBatcher.dispose();
    for (const group of this.edgeGroups.values()) {
      constructionAnimator.cancelAnimation(group);
      this.disposeGroup(group);
    }
    for (const mesh of this.intersectionMeshes.values()) {
      mesh.geometry?.dispose();
    }
    this.edgeGroups.clear();
    this.intersectionMeshes.clear();
    this.masterGroup.userData._cachedBoundingSphere = undefined;
    this.scene.remove(this.masterGroup);
  }

  public static sampleRoadSplineViaWasm(
    controlsXZ: ReadonlyArray<{ x: number; z: number }>,
    sampleCount: number = 32,
    bridgeDeckLiftY: number = 0.0,
    useTerrain: boolean = true
  ): {
    points: { x: number; y: number; z: number; tx: number; tz: number; nx: number; nz: number; dist: number; curvature: number }[];
    totalLength: number;
    minTurnRadius: number;
    maxSlopePct: number;
  } | null {
    const inst = WasmCoreBridge.getShared();
    if (!inst || typeof inst.exports.road_spline_sample !== 'function' || controlsXZ.length < 2) {
      return null;
    }
    const ex = inst.exports;
    ex.road_spline_reset();
    const nc = Math.min(64, controlsXZ.length);
    ex.road_spline_set_ctrl_count(nc);
    const cx = inst.f32View(ex.road_spline_ctrl_x_ptr(), nc);
    const cz = inst.f32View(ex.road_spline_ctrl_z_ptr(), nc);
    for (let i = 0; i < nc; i++) {
      cx[i] = controlsXZ[i].x;
      cz[i] = controlsXZ[i].z;
    }
    const ns = ex.road_spline_sample(sampleCount, bridgeDeckLiftY, useTerrain ? 1 : 0);
    if (ns <= 0) return null;

    const ox = inst.f32View(ex.road_spline_out_x_ptr(), ns);
    const oy = inst.f32View(ex.road_spline_out_y_ptr(), ns);
    const oz = inst.f32View(ex.road_spline_out_z_ptr(), ns);
    const tx = inst.f32View(ex.road_spline_out_tx_ptr(), ns);
    const tz = inst.f32View(ex.road_spline_out_tz_ptr(), ns);
    const nx = inst.f32View(ex.road_spline_out_nx_ptr(), ns);
    const nz = inst.f32View(ex.road_spline_out_nz_ptr(), ns);
    const dist = inst.f32View(ex.road_spline_out_dist_ptr(), ns);
    const curv = inst.f32View(ex.road_spline_out_curv_ptr(), ns);

    const points = [];
    for (let i = 0; i < ns; i++) {
      points.push({
        x: ox[i], y: oy[i], z: oz[i],
        tx: tx[i], tz: tz[i], nx: nx[i], nz: nz[i],
        dist: dist[i], curvature: curv[i],
      });
    }
    return {
      points,
      totalLength: ex.road_spline_total_len(),
      minTurnRadius: ex.road_spline_min_radius(),
      maxSlopePct: ex.road_spline_max_slope_pct(),
    };
  }
}
