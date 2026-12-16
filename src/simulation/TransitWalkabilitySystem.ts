import * as THREE from 'three';
import type { RoadManager } from '../roads/RoadManager';
import type { BuildingManager } from '../buildings/BuildingManager';
import type { LotManager } from '../zones/LotManager';
import type { Terrain } from '../world/Terrain';
import { WasmCoreBridge } from '../wasm/WasmCoreBridge';

export interface TransitStopInfo {
  id: string;
  name: string;
  position: THREE.Vector3;
  yaw: number;
}

export interface TransitWalkabilityReport {
  stopCount: number;
  routeLengthM: number;
  transitCoveragePct: number;
  walkabilityScore: number; // 0..100
  avgDistanceToStopM: number;
  coveredBuildingIds: string[];
  stops: TransitStopInfo[];
}

/**
 * TransitWalkabilitySystem
 * Computes an A-star / Dijkstra public transit corridor over RoadGraph connecting residential
 * and commercial/public districts, builds procedural Nusantara BRT Halte shelters along sidewalks,
 * and evaluates real 15-Minute Walkable City accessibility metrics.
 */
export class TransitWalkabilitySystem {
  private scene: THREE.Scene;
  public readonly rootGroup: THREE.Group;
  private isVisible: boolean = false;
  private lastReport: TransitWalkabilityReport = {
    stopCount: 0,
    routeLengthM: 0,
    transitCoveragePct: 0,
    walkabilityScore: 0,
    avgDistanceToStopM: 0,
    coveredBuildingIds: [],
    stops: [],
  };

  constructor(scene: THREE.Scene) {
    this.scene = scene;
    this.rootGroup = new THREE.Group();
    this.rootGroup.name = 'TransitWalkabilityGroup';
    this.rootGroup.visible = false;
    this.scene.add(this.rootGroup);
  }

  public setVisible(visible: boolean): void {
    this.isVisible = visible;
    this.rootGroup.visible = visible;
  }

  public getVisible(): boolean {
    return this.isVisible;
  }

  public getReport(): TransitWalkabilityReport {
    return this.lastReport;
  }

  private clearGroup(): void {
    while (this.rootGroup.children.length > 0) {
      const child = this.rootGroup.children[0];
      this.rootGroup.remove(child);
      child.traverse((obj) => {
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
    }
  }

  /**
   * Finds shortest node path using A* over RoadGraph between startNodeId and goalNodeId.
   */
  private findShortestNodePath(
    roadManager: RoadManager,
    startId: string,
    goalId: string
  ): string[] {
    const graph = roadManager.graph;
    const goalPos = graph.nodes.get(goalId)?.position;
    if (!goalPos) return [];

    const openSet = new Set<string>([startId]);
    const cameFrom = new Map<string, string>();
    const gScore = new Map<string, number>([[startId, 0]]);
    const fScore = new Map<string, number>([
      [startId, graph.nodes.get(startId)?.position.distanceTo(goalPos) ?? 0],
    ]);

    while (openSet.size > 0) {
      let current = '';
      let bestF = Infinity;
      for (const id of openSet) {
        const f = fScore.get(id) ?? Infinity;
        if (f < bestF) {
          bestF = f;
          current = id;
        }
      }
      if (!current) break;
      if (current === goalId) {
        const path: string[] = [current];
        let curr = current;
        while (cameFrom.has(curr)) {
          curr = cameFrom.get(curr)!;
          path.unshift(curr);
        }
        return path;
      }

      openSet.delete(current);
      const curNode = graph.nodes.get(current);
      if (!curNode) continue;

      for (const edgeId of curNode.connectedEdgeIds) {
        const edge = graph.edges.get(edgeId);
        if (!edge || edge.type === 'pedestrian') continue;
        const neighbor = edge.startNodeId === current ? edge.endNodeId : edge.startNodeId;
        const nNode = graph.nodes.get(neighbor);
        if (!nNode) continue;

        const tentativeG = (gScore.get(current) ?? Infinity) + (edge.length || curNode.position.distanceTo(nNode.position));
        if (tentativeG < (gScore.get(neighbor) ?? Infinity)) {
          cameFrom.set(neighbor, current);
          gScore.set(neighbor, tentativeG);
          fScore.set(neighbor, tentativeG + nNode.position.distanceTo(goalPos));
          openSet.add(neighbor);
        }
      }
    }
    return [];
  }

  private buildShelterMesh(stop: TransitStopInfo): THREE.Group {
    const shelter = new THREE.Group();
    shelter.name = `BrtShelter_${stop.id}`;
    shelter.position.copy(stop.position);
    shelter.rotation.y = stop.yaw;

    const frameMat = new THREE.MeshStandardMaterial({ color: 0x0a2e5b, roughness: 0.72, metalness: 0.1 });
    const canopyMat = new THREE.MeshStandardMaterial({ color: 0xd3effa, roughness: 0.86, metalness: 0.0 });
    const accentMat = new THREE.MeshStandardMaterial({ color: 0xfc8296, roughness: 0.65, metalness: 0.0 });
    const baseMat = new THREE.MeshStandardMaterial({ color: 0xcbd5e1, roughness: 0.90, metalness: 0.0 });

    const deck = new THREE.Mesh(new THREE.BoxGeometry(4.4, 0.14, 1.8), baseMat);
    deck.position.set(0, 0.07, 0);
    shelter.add(deck);

    const pillarGeo = new THREE.BoxGeometry(0.14, 2.55, 0.14);
    for (const sx of [-1.85, 1.85]) {
      const post = new THREE.Mesh(pillarGeo, frameMat);
      post.position.set(sx, 1.35, -0.68);
      shelter.add(post);
    }

    const backScreen = new THREE.Mesh(new THREE.BoxGeometry(3.8, 1.75, 0.08), frameMat);
    backScreen.position.set(0, 1.1, -0.72);
    shelter.add(backScreen);

    const roof = new THREE.Mesh(new THREE.BoxGeometry(4.6, 0.16, 2.1), canopyMat);
    roof.position.set(0, 2.65, 0.08);
    shelter.add(roof);

    const stripe = new THREE.Mesh(new THREE.BoxGeometry(4.62, 0.08, 0.12), accentMat);
    stripe.position.set(0, 2.66, 1.12);
    shelter.add(stripe);

    const bench = new THREE.Mesh(new THREE.BoxGeometry(2.6, 0.42, 0.45), accentMat);
    bench.position.set(0, 0.35, -0.35);
    shelter.add(bench);

    return shelter;
  }

  public rebuildTransitNetwork(
    roadManager?: RoadManager | null,
    buildingManager?: BuildingManager | null,
    _lotManager?: LotManager | null,
    terrain?: Terrain | null
  ): TransitWalkabilityReport {
    this.clearGroup();

    const graph = roadManager?.graph;
    if (!graph || graph.edges.size === 0 || graph.nodes.size < 2) {
      this.lastReport = {
        stopCount: 0,
        routeLengthM: 0,
        transitCoveragePct: 0,
        walkabilityScore: 0,
        avgDistanceToStopM: 0,
        coveredBuildingIds: [],
        stops: [],
      };
      return this.lastReport;
    }

    const vehicularNodes = Array.from(graph.nodes.values()).filter((n) => n.connectedEdgeIds.length > 0);
    if (vehicularNodes.length < 2) {
      this.lastReport = {
        stopCount: 0,
        routeLengthM: 0,
        transitCoveragePct: 0,
        walkabilityScore: 0,
        avgDistanceToStopM: 0,
        coveredBuildingIds: [],
        stops: [],
      };
      return this.lastReport;
    }

    // Accelerated C++20/WASM TransitGraphKernel pathfinding + 15-min walkability
    const core = WasmCoreBridge.getShared();
    if (
      core &&
      typeof core.exports.transit_build_brt_and_walkability === 'function' &&
      graph.nodes.size <= 2048 &&
      graph.edges.size <= 8192 &&
      (!buildingManager || buildingManager.buildings.size <= 4096)
    ) {
      const ex = core.exports;
      ex.transit_reset();
      const nodeIdxById = new Map<string, number>();
      const nodeByIdx: Array<{ id: string; position: THREE.Vector3 }> = [];
      for (const n of graph.nodes.values()) {
        const idx = ex.transit_add_node(n.position.x, n.position.y, n.position.z);
        if (idx >= 0) {
          nodeIdxById.set(n.id, idx);
          nodeByIdx.push(n);
        }
      }
      for (const e of graph.edges.values()) {
        const aIdx = nodeIdxById.get(e.startNodeId);
        const bIdx = nodeIdxById.get(e.endNodeId);
        if (aIdx !== undefined && bIdx !== undefined) {
          ex.transit_add_edge(aIdx, bIdx, e.length || 0, e.type === 'pedestrian' ? 1 : 0);
        }
      }
      const bldIds: string[] = [];
      if (buildingManager) {
        for (const b of buildingManager.buildings.values()) {
          const isRes = b.category === 'residential' ? 1 : 0;
          if (ex.transit_add_building(b.position.x, b.position.z, isRes) >= 0) {
            bldIds.push(b.id);
          }
        }
      }
      const terrainSynced = terrain?.syncHeightsToWasm?.() ? 1 : 0;
      const stopCountW = ex.transit_build_brt_and_walkability(terrainSynced, 8, 300.0);

      const pLen = ex.transit_out_path_len();
      const pPtr = core.i32View(ex.transit_out_path_ptr(), Math.max(0, pLen));
      const pathPoints: THREE.Vector3[] = [];
      for (let i = 0; i < pLen; i++) {
        const nObj = nodeByIdx[pPtr[i]];
        if (!nObj) continue;
        const y = terrain ? Math.max(0.08, terrain.getHeightAt(nObj.position.x, nObj.position.z) + 0.16) : 0.16;
        pathPoints.push(new THREE.Vector3(nObj.position.x, y, nObj.position.z));
      }

      if (pathPoints.length >= 2) {
        const curve = new THREE.CatmullRomCurve3(pathPoints);
        const ribbonGeo = new THREE.TubeGeometry(curve, Math.max(12, pathPoints.length * 6), 0.35, 6, false);
        const ribbonMat = new THREE.MeshStandardMaterial({ color: 0xfc8296, roughness: 0.75, metalness: 0.0 });
        const routeRibbon = new THREE.Mesh(ribbonGeo, ribbonMat);
        routeRibbon.name = 'BrtRouteCorridorTube';
        this.rootGroup.add(routeRibbon);
      }

      const sx = core.f32View(ex.transit_stop_x_ptr(), Math.max(0, stopCountW));
      const sy = core.f32View(ex.transit_stop_y_ptr(), Math.max(0, stopCountW));
      const sz = core.f32View(ex.transit_stop_z_ptr(), Math.max(0, stopCountW));
      const syaw = core.f32View(ex.transit_stop_yaw_ptr(), Math.max(0, stopCountW));
      const stops: TransitStopInfo[] = [];
      for (let s = 0; s < stopCountW; s++) {
        const wy = terrain ? Math.max(0.05, terrain.getHeightAt(sx[s], sz[s]) + 0.12) : sy[s];
        const stopInfo: TransitStopInfo = {
          id: `halte_${s + 1}`,
          name: `Halte BRT ${s + 1}`,
          position: new THREE.Vector3(sx[s], wy, sz[s]),
          yaw: syaw[s],
        };
        stops.push(stopInfo);
        this.rootGroup.add(this.buildShelterMesh(stopInfo));
      }

      const covMask = core.u8View(ex.transit_out_bld_covered_ptr(), bldIds.length);
      const coveredIds: string[] = [];
      for (let i = 0; i < bldIds.length; i++) {
        if (covMask[i]) coveredIds.push(bldIds[i]);
      }

      this.lastReport = {
        stopCount: stops.length,
        routeLengthM: Math.round(ex.transit_out_route_length_m()),
        transitCoveragePct: ex.transit_out_coverage_pct(),
        walkabilityScore: ex.transit_out_walkability_score(),
        avgDistanceToStopM: ex.transit_out_avg_distance_m(),
        coveredBuildingIds: coveredIds,
        stops,
      };
      this.rootGroup.visible = this.isVisible;
      return this.lastReport;
    }

    // Pure TS fallback (pre-WASM or massive graphs > 2048 nodes)
    // Pick origin & destination pair spanning largest residential <-> commercial/public or farthest pair
    let startNode = vehicularNodes[0];
    let endNode = vehicularNodes[vehicularNodes.length - 1];
    let bestSpan = -1;

    for (let i = 0; i < vehicularNodes.length; i++) {
      for (let j = i + 1; j < vehicularNodes.length; j++) {
        const d = vehicularNodes[i].position.distanceToSquared(vehicularNodes[j].position);
        if (d > bestSpan) {
          bestSpan = d;
          startNode = vehicularNodes[i];
          endNode = vehicularNodes[j];
        }
      }
    }

    // Refine endpoints toward residential centroid and commercial/public centroid if available
    if (buildingManager && buildingManager.buildings.size > 0) {
      let resX = 0, resZ = 0, resN = 0;
      let comX = 0, comZ = 0, comN = 0;
      for (const b of buildingManager.buildings.values()) {
        if (b.category === 'residential') {
          resX += b.position.x;
          resZ += b.position.z;
          resN++;
        } else {
          comX += b.position.x;
          comZ += b.position.z;
          comN++;
        }
      }
      if (resN > 0 && comN > 0) {
        const rc = new THREE.Vector3(resX / resN, 0, resZ / resN);
        const cc = new THREE.Vector3(comX / comN, 0, comZ / comN);
        let minRSq = Infinity;
        let minCSq = Infinity;
        for (const n of vehicularNodes) {
          const dr = n.position.distanceToSquared(rc);
          if (dr < minRSq) {
            minRSq = dr;
            startNode = n;
          }
          const dc = n.position.distanceToSquared(cc);
          if (dc < minCSq) {
            minCSq = dc;
            endNode = n;
          }
        }
      }
    }

    let pathIds = startNode.id !== endNode.id ? this.findShortestNodePath(roadManager, startNode.id, endNode.id) : [];
    if (pathIds.length < 2) {
      pathIds = [startNode.id, endNode.id];
    }

    const pathPoints: THREE.Vector3[] = [];
    let routeLengthM = 0;
    for (let i = 0; i < pathIds.length; i++) {
      const node = graph.nodes.get(pathIds[i]);
      if (!node) continue;
      const y = terrain ? Math.max(0.08, terrain.getHeightAt(node.position.x, node.position.z) + 0.16) : 0.16;
      const pt = new THREE.Vector3(node.position.x, y, node.position.z);
      if (pathPoints.length > 0) {
        routeLengthM += pt.distanceTo(pathPoints[pathPoints.length - 1]);
      }
      pathPoints.push(pt);
    }

    // Build subtle elevated ribbon marking the BRT corridor
    if (pathPoints.length >= 2) {
      const curve = new THREE.CatmullRomCurve3(pathPoints);
      const ribbonGeo = new THREE.TubeGeometry(curve, Math.max(12, pathPoints.length * 6), 0.35, 6, false);
      const ribbonMat = new THREE.MeshStandardMaterial({
        color: 0xfc8296,
        roughness: 0.75,
        metalness: 0.0,
      });
      const routeRibbon = new THREE.Mesh(ribbonGeo, ribbonMat);
      routeRibbon.name = 'BrtRouteCorridorTube';
      this.rootGroup.add(routeRibbon);
    }

    // Place up to 8 BRT shelters along sidewalk margin of the route
    const stopCount = Math.min(8, Math.max(2, Math.floor(routeLengthM / 75) + 1));
    const stops: TransitStopInfo[] = [];
    const sampleCurve = pathPoints.length >= 2 ? new THREE.CatmullRomCurve3(pathPoints) : null;

    if (sampleCurve) {
      for (let s = 0; s < stopCount; s++) {
        const t = stopCount === 1 ? 0.5 : 0.08 + (s / (stopCount - 1)) * 0.84;
        const pos = sampleCurve.getPoint(t);
        const tan = sampleCurve.getTangent(t);
        const normal = new THREE.Vector3(-tan.z, 0, tan.x).normalize();
        const wx = pos.x + normal.x * 6.2;
        const wz = pos.z + normal.z * 6.2;
        const wy = terrain ? Math.max(0.05, terrain.getHeightAt(wx, wz) + 0.12) : 0.12;
        const stopInfo: TransitStopInfo = {
          id: `halte_${s + 1}`,
          name: `Halte BRT ${s + 1}`,
          position: new THREE.Vector3(wx, wy, wz),
          yaw: Math.atan2(normal.x, normal.z),
        };
        stops.push(stopInfo);
        this.rootGroup.add(this.buildShelterMesh(stopInfo));
      }
    }

    // Compute 15-Minute Walkable City Score across all buildings
    const coveredIds: string[] = [];
    let sumMinDist = 0;
    let totalBlds = 0;
    if (buildingManager && buildingManager.buildings.size > 0 && stops.length > 0) {
      for (const b of buildingManager.buildings.values()) {
        totalBlds++;
        let minD = Infinity;
        for (const st of stops) {
          const d = Math.hypot(b.position.x - st.position.x, b.position.z - st.position.z);
          if (d < minD) minD = d;
        }
        sumMinDist += minD;
        if (minD <= 300.0) {
          coveredIds.push(b.id);
        }
      }
    }

    const transitCoveragePct = totalBlds > 0 ? Math.round((coveredIds.length / totalBlds) * 100) : stops.length > 0 ? 100 : 0;
    const avgDist = totalBlds > 0 ? sumMinDist / totalBlds : 0;
    const distanceScore = totalBlds > 0 ? Math.max(0, 100 - (avgDist / 4.5)) : stops.length > 0 ? 80 : 0;
    const walkabilityScore = Math.round(
      Math.max(0, Math.min(100, transitCoveragePct * 0.65 + distanceScore * 0.35))
    );

    this.lastReport = {
      stopCount: stops.length,
      routeLengthM: Math.round(routeLengthM),
      transitCoveragePct,
      walkabilityScore,
      avgDistanceToStopM: Math.round(avgDist),
      coveredBuildingIds: coveredIds,
      stops,
    };
    this.rootGroup.visible = this.isVisible;
    return this.lastReport;
  }

  public dispose(): void {
    this.clearGroup();
    if (this.rootGroup.parent) {
      this.rootGroup.parent.remove(this.rootGroup);
    }
  }
}
