import * as THREE from 'three';
import type { RoadManager } from '../roads/RoadManager';
import { ROAD_PROFILES, type RoadEdge } from '../roads/RoadTypes';
import { RoadPropPlacer } from '../roads/RoadPropPlacer';
import type { BuildingManager } from '../buildings/BuildingManager';
import type { LotManager } from '../zones/LotManager';
import type { Terrain } from '../world/Terrain';
import { WasmCoreBridge } from '../wasm/WasmCoreBridge';

export const HALTE_SHELTER_HALF_LENGTH_M = 2.75; // 5.44m roof/stripe width along curb
export const HALTE_SHELTER_HALF_DEPTH_M = 1.30;  // 2.25m roof + front accent trim (+1.29m forward)
export const HALTE_CURB_CLEARANCE_M = 0.45;      // Mandatory setback behind curb line

export interface TransitStopInfo {
  id: string;
  name: string;
  position: THREE.Vector3;
  yaw: number;
  isManual?: boolean;
  corridorT?: number;
  waitingPassengers?: number;
  boardedTotal?: number;
  alightedTotal?: number;
}

export interface SerializedManualTransitStop {
  id: string;
  name: string;
  x: number;
  y: number;
  z: number;
  yaw: number;
}

export interface TransitWalkabilityReport {
  stopCount: number;
  autoStopCount: number;
  manualStopCount: number;
  routeLengthM: number;
  transitCoveragePct: number;
  walkabilityScore: number; // 0..100
  avgDistanceToStopM: number;
  coveredBuildingIds: string[];
  stops: TransitStopInfo[];
  routePoints: THREE.Vector3[];
}

/**
 * TransitWalkabilitySystem
 * Computes an A-star / Dijkstra public transit corridor over RoadGraph connecting residential
 * and commercial/public districts (prioritizing main arterial corridors), builds procedural
 * Nusantara BRT Trans-Nusantara Halte shelters along sidewalks (Hybrid Auto + Manual Halte stops),
 * and evaluates real 15-Minute Walkable City accessibility metrics.
 */
export class TransitWalkabilitySystem {
  private scene: THREE.Scene;
  public readonly rootGroup: THREE.Group;
  public readonly corridorRibbonGroup: THREE.Group;
  public readonly sheltersGroup: THREE.Group;
  private isVisible: boolean = false;
  private sheltersAlwaysVisible: boolean = false;
  private manualStops: TransitStopInfo[] = [];
  private manualStopSeq: number = 1;
  private lastRoutePoints: THREE.Vector3[] = [];
  private lastReport: TransitWalkabilityReport = {
    stopCount: 0,
    autoStopCount: 0,
    manualStopCount: 0,
    routeLengthM: 0,
    transitCoveragePct: 0,
    walkabilityScore: 0,
    avgDistanceToStopM: 0,
    coveredBuildingIds: [],
    stops: [],
    routePoints: [],
  };

  constructor(scene: THREE.Scene) {
    this.scene = scene;
    this.rootGroup = new THREE.Group();
    this.rootGroup.name = 'TransitWalkabilityGroup';
    this.rootGroup.visible = false;

    this.corridorRibbonGroup = new THREE.Group();
    this.corridorRibbonGroup.name = 'BrtCorridorRibbonGroup';
    this.corridorRibbonGroup.visible = false;
    this.rootGroup.add(this.corridorRibbonGroup);

    this.sheltersGroup = new THREE.Group();
    this.sheltersGroup.name = 'BrtSheltersGroup';
    this.sheltersGroup.visible = false;
    this.rootGroup.add(this.sheltersGroup);

    this.scene.add(this.rootGroup);
  }

  private syncGroupVisibility(): void {
    const showShelters = this.isVisible || this.sheltersAlwaysVisible;
    this.corridorRibbonGroup.visible = this.isVisible;
    this.sheltersGroup.visible = showShelters;
    this.rootGroup.visible = this.isVisible || showShelters;
  }

  public setVisible(visible: boolean): void {
    this.isVisible = visible;
    this.syncGroupVisibility();
  }

  public setSheltersAlwaysVisible(visible: boolean): void {
    this.sheltersAlwaysVisible = visible;
    this.syncGroupVisibility();
  }

  public getSheltersAlwaysVisible(): boolean {
    return this.sheltersAlwaysVisible;
  }

  public getVisible(): boolean {
    return this.isVisible;
  }

  public getReport(): TransitWalkabilityReport {
    return this.lastReport;
  }

  public getRoutePoints(): THREE.Vector3[] {
    return this.lastRoutePoints;
  }

  public getManualStops(): TransitStopInfo[] {
    return this.manualStops.map((s) => ({
      ...s,
      position: s.position.clone(),
    }));
  }

  public clearManualStops(): void {
    this.manualStops = [];
  }

  public serializeManualStops(): SerializedManualTransitStop[] {
    return this.manualStops.map((s) => ({
      id: s.id,
      name: s.name,
      x: s.position.x,
      y: s.position.y,
      z: s.position.z,
      yaw: s.yaw,
    }));
  }

  public deserializeManualStops(
    stops: SerializedManualTransitStop[] | undefined,
    roadManager?: RoadManager | null,
    buildingManager?: BuildingManager | null,
    lotManager?: LotManager | null,
    terrain?: Terrain | null
  ): TransitWalkabilityReport {
    this.manualStops = [];
    if (Array.isArray(stops)) {
      for (const s of stops) {
        if (!Number.isFinite(s.x) || !Number.isFinite(s.z)) continue;
        const wy = terrain
          ? (typeof terrain.getExactGroundSupportY === 'function'
              ? terrain.getExactGroundSupportY(s.x, s.z, 'sidewalk')
              : Math.max(0.05, terrain.getHeightAt(s.x, s.z) + 0.12))
          : Number.isFinite(s.y) ? s.y : 0.12;
        this.manualStops.push({
          id: s.id || `manual_halte_${this.manualStopSeq++}`,
          name: s.name || `Halte Trans-Nusantara M${this.manualStopSeq}`,
          position: new THREE.Vector3(s.x, wy, s.z),
          yaw: Number.isFinite(s.yaw) ? s.yaw : 0,
          isManual: true,
        });
      }
    }
    return this.rebuildTransitNetwork(roadManager, buildingManager, lotManager, terrain);
  }

  /**
   * Computes exact half total carriageway width (accounting for actual ROAD_PROFILES width
   * and median width on boulevard edges) and places a Halte strictly on the outer sidewalk:
   *   lateralOffset = halfTotalRoadWidth + 0.45m + halfShelterDepth (1.30m)
   * Verifies mathematically that 0% of the shelter's 4-corner bounding box touches ANY road asphalt.
   */
  public static resolveSidewalkHaltePlacement(
    anchorPos: THREE.Vector3,
    preferredNormal: THREE.Vector3 | null,
    roadManager: RoadManager | null | undefined,
    terrain: Terrain | null | undefined
  ): { position: THREE.Vector3; yaw: number; overlapsAsphalt: boolean } {
    const sampleY = (wx: number, wz: number, fallbackY: number): number => {
      if (terrain && typeof terrain.getExactGroundSupportY === 'function') {
        return terrain.getExactGroundSupportY(wx, wz, 'sidewalk');
      }
      if (terrain) {
        return Math.max(0.05, terrain.getHeightAt(wx, wz) + 0.20);
      }
      return Math.max(0.05, fallbackY + 0.20);
    };

    const isShelterBoxClearOfAsphalt = (
      cx: number,
      cz: number,
      yawRad: number,
      rm: RoadManager
    ): boolean => {
      if (typeof rm.isPointOnRoadAsphalt !== 'function') return true;
      // Local +Z faces road (sin(yaw), cos(yaw)), local +X runs along curb (cos(yaw), -sin(yaw))
      const fwdX = Math.sin(yawRad);
      const fwdZ = Math.cos(yawRad);
      const sideX = Math.cos(yawRad);
      const sideZ = -Math.sin(yawRad);
      const testPoints: Array<[number, number]> = [
        [0, 0],
        [HALTE_SHELTER_HALF_LENGTH_M, HALTE_SHELTER_HALF_DEPTH_M],
        [-HALTE_SHELTER_HALF_LENGTH_M, HALTE_SHELTER_HALF_DEPTH_M],
        [HALTE_SHELTER_HALF_LENGTH_M, -HALTE_SHELTER_HALF_DEPTH_M],
        [-HALTE_SHELTER_HALF_LENGTH_M, -HALTE_SHELTER_HALF_DEPTH_M],
        [0, HALTE_SHELTER_HALF_DEPTH_M],
        [HALTE_SHELTER_HALF_LENGTH_M, 0],
        [-HALTE_SHELTER_HALF_LENGTH_M, 0],
      ];
      for (const [lx, lz] of testPoints) {
        const wx = cx + sideX * lx + fwdX * lz;
        const wz = cz + sideZ * lx + fwdZ * lz;
        if (rm.isPointOnRoadAsphalt(wx, wz, 0.20)) {
          return false;
        }
      }
      return true;
    };

    if (!roadManager || !roadManager.graph || roadManager.graph.edges.size === 0) {
      const y = sampleY(anchorPos.x, anchorPos.z, anchorPos.y);
      const yaw = preferredNormal ? Math.atan2(-preferredNormal.x, -preferredNormal.z) : 0;
      return {
        position: new THREE.Vector3(anchorPos.x, y, anchorPos.z),
        yaw,
        overlapsAsphalt: false,
      };
    }

    // Locate the nearest vehicular road edge (supports both full RoadManager and lightweight { graph } mocks)
    let nearest: { edge: RoadEdge; t: number; distance: number } | null = null;
    if (typeof roadManager.getNearestRoadSample === 'function') {
      nearest = roadManager.getNearestRoadSample(new THREE.Vector2(anchorPos.x, anchorPos.z));
    } else {
      let bestDistSq = Infinity;
      for (const e of roadManager.graph.edges.values()) {
        if (e.type === 'pedestrian' || !e.controlPoints || e.controlPoints.length < 2) continue;
        for (let i = 0; i <= 16; i++) {
          const t = i / 16;
          const pt = roadManager.graph.sampleBezier(e.controlPoints, t);
          const dSq = (anchorPos.x - pt.x) ** 2 + (anchorPos.z - pt.z) ** 2;
          if (dSq < bestDistSq) {
            bestDistSq = dSq;
            nearest = { edge: e, t, distance: Math.sqrt(dSq) };
          }
        }
      }
    }
    if (!nearest || nearest.edge.type === 'pedestrian' || nearest.distance > 45.0) {
      const y = sampleY(anchorPos.x, anchorPos.z, anchorPos.y);
      const yaw = preferredNormal ? Math.atan2(-preferredNormal.x, -preferredNormal.z) : 0;
      const overlaps = !isShelterBoxClearOfAsphalt(anchorPos.x, anchorPos.z, yaw, roadManager);
      return {
        position: new THREE.Vector3(anchorPos.x, y, anchorPos.z),
        yaw,
        overlapsAsphalt: overlaps,
      };
    }

    const edge = nearest.edge;
    const prof = { ...ROAD_PROFILES[edge.type], ...edge.customProfile };
    const roadWidth = prof.width || ROAD_PROFILES[edge.type]?.width || 9.0;
    const medianExtra =
      prof.hasMedian && prof.medianWidth > 0 && roadWidth < prof.laneCount * 3.5 + prof.medianWidth
        ? prof.medianWidth
        : 0;
    const halfTotalRoadWidth = (roadWidth + medianExtra) * 0.5;
    const baseLateralOffset = halfTotalRoadWidth + HALTE_CURB_CLEARANCE_M + HALTE_SHELTER_HALF_DEPTH_M;

    const evalCandidateAt = (
      tVal: number,
      sideSign: 1 | -1,
      extraLateral: number = 0
    ): { pos: THREE.Vector3; yaw: number; clear: boolean; clearOfAsphalt: boolean } => {
      const clampedT = THREE.MathUtils.clamp(tVal, 0.08, 0.92);
      const pt = roadManager.graph.sampleBezier(edge.controlPoints, clampedT);
      const tA = Math.max(0, clampedT - 0.03);
      const tB = Math.min(1, clampedT + 0.03);
      const pA = roadManager.graph.sampleBezier(edge.controlPoints, tA);
      const pB = roadManager.graph.sampleBezier(edge.controlPoints, tB);
      const tx = pB.x - pA.x;
      const tz = pB.z - pA.z;
      const tLen = Math.hypot(tx, tz) || 1;
      const nx = (-tz / tLen) * sideSign;
      const nz = (tx / tLen) * sideSign;
      const offset = baseLateralOffset + extraLateral;
      const wx = pt.x + nx * offset;
      const wz = pt.z + nz * offset;
      const yaw = Math.atan2(-nx, -nz);
      const wy = sampleY(wx, wz, pt.y);
      const clearOfAsphalt = isShelterBoxClearOfAsphalt(wx, wz, yaw, roadManager);
      let clearOfProps = clearOfAsphalt;
      // Avoid clipping existing sidewalk streetlight poles, road trees, benches, bollards, or landscape items
      if (clearOfProps && RoadPropPlacer.isPointNearRoadProp(wx, wz, 2.95)) {
        clearOfProps = false;
      }
      const landMgr =
        (roadManager as any)?.landscapeManager ??
        (terrain as any)?.landscapeManager ??
        (terrain as any)?.scene?.userData?._activeLandscapeManager;
      if (clearOfProps && landMgr?.items) {
        for (const item of landMgr.items.values()) {
          const dx = item.position.x - wx;
          const dz = item.position.z - wz;
          if (dx * dx + dz * dz < 4.2 * 4.2) {
            clearOfProps = false;
            break;
          }
        }
      }
      return { pos: new THREE.Vector3(wx, wy, wz), yaw, clear: clearOfProps, clearOfAsphalt };
    };

    // Determine preferred side sign based on anchor offset or preferredNormal
    const pt0 = roadManager.graph.sampleBezier(edge.controlPoints, nearest.t);
    const tA0 = Math.max(0, nearest.t - 0.03);
    const tB0 = Math.min(1, nearest.t + 0.03);
    const pA0 = roadManager.graph.sampleBezier(edge.controlPoints, tA0);
    const pB0 = roadManager.graph.sampleBezier(edge.controlPoints, tB0);
    const tx0 = pB0.x - pA0.x;
    const tz0 = pB0.z - pA0.z;
    const tLen0 = Math.hypot(tx0, tz0) || 1;
    const baseNx = -tz0 / tLen0;
    const baseNz = tx0 / tLen0;
    const refVecX = preferredNormal ? preferredNormal.x : anchorPos.x - pt0.x;
    const refVecZ = preferredNormal ? preferredNormal.z : anchorPos.z - pt0.z;
    const prefSide: 1 | -1 = refVecX * baseNx + refVecZ * baseNz >= 0 ? 1 : -1;
    const altSide: 1 | -1 = prefSide === 1 ? -1 : 1;

    // Try exact spot on preferred side, opposite side, then slide away from intersections & poles along the edge
    const tShifts = [0, 0.04, -0.04, 0.08, -0.08, 0.13, -0.13, 0.19, -0.19, 0.26, -0.26, 0.34, -0.34];
    let fallbackCand = evalCandidateAt(nearest.t, prefSide, 0);
    let asphaltClearCand: { pos: THREE.Vector3; yaw: number; clear: boolean; clearOfAsphalt: boolean } | null = null;
    for (const shift of tShifts) {
      for (const side of [prefSide, altSide] as const) {
        const cand = evalCandidateAt(nearest.t + shift, side, 0);
        if (cand.clear) {
          return { position: cand.pos, yaw: cand.yaw, overlapsAsphalt: false };
        }
        if (cand.clearOfAsphalt && !asphaltClearCand) {
          asphaltClearCand = cand;
        }
      }
    }
    if (asphaltClearCand) {
      return { position: asphaltClearCand.pos, yaw: asphaltClearCand.yaw, overlapsAsphalt: false };
    }
    // Final outward sidewalk setback nudge if junction fillet is unusually wide
    for (const extra of [1.0, 2.0, 3.5]) {
      for (const side of [prefSide, altSide] as const) {
        const cand = evalCandidateAt(0.5, side, extra);
        if (cand.clearOfAsphalt) {
          return { position: cand.pos, yaw: cand.yaw, overlapsAsphalt: false };
        }
        fallbackCand = cand;
      }
    }

    return {
      position: fallbackCand.pos,
      yaw: fallbackCand.yaw,
      overlapsAsphalt: !fallbackCand.clear,
    };
  }

  public addManualStop(
    worldPos: THREE.Vector3,
    roadManager?: RoadManager | null,
    buildingManager?: BuildingManager | null,
    lotManager?: LotManager | null,
    terrain?: Terrain | null,
    customName?: string
  ): TransitStopInfo {
    const placed = TransitWalkabilitySystem.resolveSidewalkHaltePlacement(
      worldPos,
      null,
      roadManager,
      terrain
    );
    const finalPos = placed.position;
    const yaw = placed.yaw;

    const seq = this.manualStopSeq++;
    const stop: TransitStopInfo = {
      id: `manual_halte_${seq}`,
      name: customName || `Halte Trans-Nusantara M${seq}`,
      position: finalPos,
      yaw,
      isManual: true,
    };
    this.manualStops.push(stop);

    if (roadManager) {
      this.rebuildTransitNetwork(roadManager, buildingManager, lotManager, terrain);
    } else {
      this.sheltersGroup.add(this.buildShelterMesh(stop));
      this.lastReport = {
        ...this.lastReport,
        stops: [...this.lastReport.stops, stop],
        stopCount: this.lastReport.stops.length + 1,
        manualStopCount: this.manualStops.length,
      };
      this.syncGroupVisibility();
    }

    return stop;
  }

  public removeManualStop(
    stopId: string,
    roadManager?: RoadManager | null,
    buildingManager?: BuildingManager | null,
    lotManager?: LotManager | null,
    terrain?: Terrain | null
  ): boolean {
    const idx = this.manualStops.findIndex((s) => s.id === stopId);
    if (idx < 0) return false;
    this.manualStops.splice(idx, 1);
    if (roadManager) {
      this.rebuildTransitNetwork(roadManager, buildingManager, lotManager, terrain);
    }
    return true;
  }

  private clearChildGroup(group: THREE.Group): void {
    while (group.children.length > 0) {
      const child = group.children[0];
      group.remove(child);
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

  private clearGroup(): void {
    this.clearChildGroup(this.corridorRibbonGroup);
    this.clearChildGroup(this.sheltersGroup);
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

        // Prioritize main arterial & collector corridors for BRT Trans-Nusantara routes
        const hierarchyWeight =
          edge.type === 'arterial' ? 0.55 :
          edge.type === 'collector' ? 0.82 :
          edge.type === 'local' ? 1.25 : 1.9;
        const stepLen = (edge.length || curNode.position.distanceTo(nNode.position)) * hierarchyWeight;
        const tentativeG = (gScore.get(current) ?? Infinity) + stepLen;
        if (tentativeG < (gScore.get(neighbor) ?? Infinity)) {
          cameFrom.set(neighbor, current);
          gScore.set(neighbor, tentativeG);
          fScore.set(neighbor, tentativeG + nNode.position.distanceTo(goalPos) * 0.55);
          openSet.add(neighbor);
        }
      }
    }
    return [];
  }

  private projectStopOntoCurve(
    curve: THREE.CatmullRomCurve3 | null,
    pos: THREE.Vector3
  ): number {
    if (!curve) return 0.5;
    let bestT = 0.5;
    let bestDistSq = Infinity;
    const samples = 48;
    for (let i = 0; i <= samples; i++) {
      const t = i / samples;
      const p = curve.getPoint(t);
      const dx = p.x - pos.x;
      const dz = p.z - pos.z;
      const dSq = dx * dx + dz * dz;
      if (dSq < bestDistSq) {
        bestDistSq = dSq;
        bestT = t;
      }
    }
    return bestT;
  }

  private evaluateWalkabilityMetrics(
    stops: TransitStopInfo[],
    buildingManager?: BuildingManager | null
  ): { transitCoveragePct: number; walkabilityScore: number; avgDistanceToStopM: number; coveredBuildingIds: string[] } {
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
    const distanceScore = totalBlds > 0 ? Math.max(0, 100 - avgDist / 4.5) : stops.length > 0 ? 80 : 0;
    const walkabilityScore = Math.round(
      Math.max(0, Math.min(100, transitCoveragePct * 0.65 + distanceScore * 0.35))
    );
    return {
      transitCoveragePct,
      walkabilityScore,
      avgDistanceToStopM: Math.round(avgDist),
      coveredBuildingIds: coveredIds,
    };
  }

  private buildShelterMesh(stop: TransitStopInfo): THREE.Group {
    const shelter = new THREE.Group();
    shelter.name = `BrtShelter_${stop.id}`;
    shelter.userData = {
      stopId: stop.id,
      stopName: stop.name,
      isManualStop: Boolean(stop.isManual),
    };
    shelter.position.copy(stop.position);
    shelter.rotation.y = stop.yaw;

    const frameMat = new THREE.MeshStandardMaterial({ color: 0x0a2e5b, roughness: 0.72, metalness: 0.12 });
    const canopyMat = new THREE.MeshStandardMaterial({ color: 0xd3effa, roughness: 0.84, metalness: 0.0 });
    const accentMat = new THREE.MeshStandardMaterial({ color: 0xfc8296, roughness: 0.62, metalness: 0.0 });
    const baseMat = new THREE.MeshStandardMaterial({ color: 0xcbd5e1, roughness: 0.90, metalness: 0.0 });

    const deck = new THREE.Mesh(new THREE.BoxGeometry(5.2, 0.16, 2.0), baseMat);
    deck.position.set(0, 0.08, 0);
    shelter.add(deck);

    // Tactile yellow-cream boarding edge strip along street side
    const tactileStrip = new THREE.Mesh(
      new THREE.BoxGeometry(4.8, 0.03, 0.24),
      new THREE.MeshStandardMaterial({ color: 0xfde68a, roughness: 0.85, metalness: 0.0 })
    );
    tactileStrip.position.set(0, 0.17, 0.82);
    shelter.add(tactileStrip);

    const pillarGeo = new THREE.BoxGeometry(0.14, 2.6, 0.14);
    for (const sx of [-2.1, 0, 2.1]) {
      const post = new THREE.Mesh(pillarGeo, frameMat);
      post.position.set(sx, 1.38, -0.74);
      shelter.add(post);
    }

    const backScreen = new THREE.Mesh(new THREE.BoxGeometry(4.3, 1.8, 0.08), frameMat);
    backScreen.position.set(0, 1.12, -0.78);
    shelter.add(backScreen);

    const routeMapPanel = new THREE.Mesh(new THREE.BoxGeometry(1.4, 0.88, 0.04), canopyMat);
    routeMapPanel.position.set(0, 1.42, -0.72);
    shelter.add(routeMapPanel);

    const roof = new THREE.Mesh(new THREE.BoxGeometry(5.4, 0.16, 2.25), canopyMat);
    roof.position.set(0, 2.72, 0.1);
    shelter.add(roof);

    const stripe = new THREE.Mesh(new THREE.BoxGeometry(5.44, 0.10, 0.14), accentMat);
    stripe.position.set(0, 2.73, 1.22);
    shelter.add(stripe);

    const bench = new THREE.Mesh(new THREE.BoxGeometry(2.9, 0.42, 0.46), accentMat);
    bench.position.set(0, 0.36, -0.36);
    shelter.add(bench);

    // Trans-Nusantara Halte Totem Pylon on right edge
    const totemPost = new THREE.Mesh(new THREE.BoxGeometry(0.16, 3.1, 0.16), frameMat);
    totemPost.position.set(2.45, 1.55, 0.55);
    shelter.add(totemPost);
    const totemFlag = new THREE.Mesh(new THREE.BoxGeometry(0.55, 0.55, 0.1), accentMat);
    totemFlag.position.set(2.45, 2.85, 0.55);
    shelter.add(totemFlag);

    return shelter;
  }

  private mergeManualStopsIntoNetwork(
    autoStops: TransitStopInfo[],
    sampleCurve: THREE.CatmullRomCurve3 | null,
    terrain?: Terrain | null
  ): TransitStopInfo[] {
    const merged: TransitStopInfo[] = [];
    for (const s of autoStops) {
      const stopCopy: TransitStopInfo = {
        ...s,
        isManual: false,
        corridorT: s.corridorT ?? this.projectStopOntoCurve(sampleCurve, s.position),
      };
      merged.push(stopCopy);
      this.sheltersGroup.add(this.buildShelterMesh(stopCopy));
    }

    for (const m of this.manualStops) {
      const wy = terrain
        ? (typeof terrain.getExactGroundSupportY === 'function'
            ? terrain.getExactGroundSupportY(m.position.x, m.position.z, 'sidewalk')
            : Math.max(0.05, terrain.getHeightAt(m.position.x, m.position.z) + 0.12))
        : m.position.y;
      const mPos = new THREE.Vector3(m.position.x, wy, m.position.z);
      const stopCopy: TransitStopInfo = {
        ...m,
        position: mPos,
        isManual: true,
        corridorT: this.projectStopOntoCurve(sampleCurve, mPos),
      };
      merged.push(stopCopy);
      this.sheltersGroup.add(this.buildShelterMesh(stopCopy));
    }

    merged.sort((a, b) => (a.corridorT ?? 0) - (b.corridorT ?? 0));
    return merged;
  }

  public rebuildTransitNetwork(
    roadManager?: RoadManager | null,
    buildingManager?: BuildingManager | null,
    _lotManager?: LotManager | null,
    terrain?: Terrain | null
  ): TransitWalkabilityReport {
    this.clearGroup();
    this.lastRoutePoints = [];

    const graph = roadManager?.graph;
    if (!graph || graph.edges.size === 0 || graph.nodes.size < 2) {
      const manualOnly = this.mergeManualStopsIntoNetwork([], null, terrain);
      const metrics = this.evaluateWalkabilityMetrics(manualOnly, buildingManager);
      this.lastReport = {
        stopCount: manualOnly.length,
        autoStopCount: 0,
        manualStopCount: manualOnly.length,
        routeLengthM: 0,
        ...metrics,
        stops: manualOnly,
        routePoints: [],
      };
      this.syncGroupVisibility();
      return this.lastReport;
    }

    const vehicularNodes = Array.from(graph.nodes.values()).filter((n) => n.connectedEdgeIds.length > 0);
    if (vehicularNodes.length < 2) {
      const manualOnly = this.mergeManualStopsIntoNetwork([], null, terrain);
      const metrics = this.evaluateWalkabilityMetrics(manualOnly, buildingManager);
      this.lastReport = {
        stopCount: manualOnly.length,
        autoStopCount: 0,
        manualStopCount: manualOnly.length,
        routeLengthM: 0,
        ...metrics,
        stops: manualOnly,
        routePoints: [],
      };
      this.syncGroupVisibility();
      return this.lastReport;
    }

    // Check if there are arterial roads — if we have a rich multi-tier road network or manual stops,
    // use arterial-prioritized TS corridor or WASM fast path and merge manual stops.
    const hasArterials = Array.from(graph.edges.values()).some((e) => e.type === 'arterial');
    const core = WasmCoreBridge.getShared();
    if (
      !hasArterials &&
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
      this.lastRoutePoints = pathPoints;

      const sampleCurve = pathPoints.length >= 2 ? new THREE.CatmullRomCurve3(pathPoints) : null;
      if (sampleCurve) {
        const ribbonGeo = new THREE.TubeGeometry(sampleCurve, Math.max(12, pathPoints.length * 6), 0.35, 6, false);
        const ribbonMat = new THREE.MeshStandardMaterial({ color: 0xfc8296, roughness: 0.75, metalness: 0.0 });
        const routeRibbon = new THREE.Mesh(ribbonGeo, ribbonMat);
        routeRibbon.name = 'BrtRouteCorridorTube';
        this.corridorRibbonGroup.add(routeRibbon);
      }

      const sx = core.f32View(ex.transit_stop_x_ptr(), Math.max(0, stopCountW));
      const sy = core.f32View(ex.transit_stop_y_ptr(), Math.max(0, stopCountW));
      const sz = core.f32View(ex.transit_stop_z_ptr(), Math.max(0, stopCountW));
      const autoStops: TransitStopInfo[] = [];
      for (let s = 0; s < stopCountW; s++) {
        const placed = TransitWalkabilitySystem.resolveSidewalkHaltePlacement(
          new THREE.Vector3(sx[s], sy[s], sz[s]),
          null,
          roadManager,
          terrain
        );
        autoStops.push({
          id: `halte_${s + 1}`,
          name: `Halte BRT ${s + 1}`,
          position: placed.position,
          yaw: placed.yaw,
          isManual: false,
        });
      }

      const allStops = this.mergeManualStopsIntoNetwork(autoStops, sampleCurve, terrain);
      const metrics = this.manualStops.length > 0
        ? this.evaluateWalkabilityMetrics(allStops, buildingManager)
        : (() => {
            const covMask = core.u8View(ex.transit_out_bld_covered_ptr(), bldIds.length);
            const coveredIds: string[] = [];
            for (let i = 0; i < bldIds.length; i++) {
              if (covMask[i]) coveredIds.push(bldIds[i]);
            }
            return {
              transitCoveragePct: ex.transit_out_coverage_pct(),
              walkabilityScore: ex.transit_out_walkability_score(),
              avgDistanceToStopM: ex.transit_out_avg_distance_m(),
              coveredBuildingIds: coveredIds,
            };
          })();

      this.lastReport = {
        stopCount: allStops.length,
        autoStopCount: autoStops.length,
        manualStopCount: this.manualStops.length,
        routeLengthM: Math.round(ex.transit_out_route_length_m()),
        ...metrics,
        stops: allStops,
        routePoints: pathPoints,
      };
      this.syncGroupVisibility();
      return this.lastReport;
    }

    // Arterial-prioritized TS corridor solver (prioritizes arterial/collector endpoints & routes)
    const arterialNodes = vehicularNodes.filter((n) =>
      n.connectedEdgeIds.some((eid) => graph.edges.get(eid)?.type === 'arterial')
    );
    const candidateNodes = arterialNodes.length >= 2 ? arterialNodes : vehicularNodes;

    let startNode = candidateNodes[0];
    let endNode = candidateNodes[candidateNodes.length - 1];
    let bestSpan = -1;

    for (let i = 0; i < candidateNodes.length; i++) {
      for (let j = i + 1; j < candidateNodes.length; j++) {
        const d = candidateNodes[i].position.distanceToSquared(candidateNodes[j].position);
        if (d > bestSpan) {
          bestSpan = d;
          startNode = candidateNodes[i];
          endNode = candidateNodes[j];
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
        let candStart = startNode;
        let candEnd = endNode;
        for (const n of candidateNodes) {
          const dr = n.position.distanceToSquared(rc);
          if (dr < minRSq) {
            minRSq = dr;
            candStart = n;
          }
          const dc = n.position.distanceToSquared(cc);
          if (dc < minCSq) {
            minCSq = dc;
            candEnd = n;
          }
        }
        if (candStart.id !== candEnd.id) {
          startNode = candStart;
          endNode = candEnd;
        }
      }
    }

    let pathIds = startNode.id !== endNode.id ? this.findShortestNodePath(roadManager, startNode.id, endNode.id) : [];
    if (pathIds.length < 2) {
      pathIds = [startNode.id, endNode.id];
    }

    // Sample intermediate bezier points along each edge so curves follow arterial bends accurately
    const pathPoints: THREE.Vector3[] = [];
    let routeLengthM = 0;
    for (let i = 0; i < pathIds.length - 1; i++) {
      const nA = graph.nodes.get(pathIds[i]);
      const nB = graph.nodes.get(pathIds[i + 1]);
      if (!nA || !nB) continue;
      let edgeMatch = null;
      for (const eid of nA.connectedEdgeIds) {
        const e = graph.edges.get(eid);
        if (e && ((e.startNodeId === nA.id && e.endNodeId === nB.id) || (e.startNodeId === nB.id && e.endNodeId === nA.id))) {
          edgeMatch = e;
          break;
        }
      }
      if (edgeMatch && edgeMatch.controlPoints && edgeMatch.controlPoints.length >= 2) {
        const forward = edgeMatch.startNodeId === nA.id;
        const steps = 4;
        for (let s = i === 0 ? 0 : 1; s <= steps; s++) {
          const u = forward ? s / steps : 1 - s / steps;
          const p = graph.sampleBezier(edgeMatch.controlPoints, u);
          const y = terrain ? Math.max(0.08, terrain.getHeightAt(p.x, p.z) + 0.16) : 0.16;
          const pt = new THREE.Vector3(p.x, y, p.z);
          if (pathPoints.length > 0) routeLengthM += pt.distanceTo(pathPoints[pathPoints.length - 1]);
          pathPoints.push(pt);
        }
      } else {
        if (i === 0) {
          const y0 = terrain ? Math.max(0.08, terrain.getHeightAt(nA.position.x, nA.position.z) + 0.16) : 0.16;
          pathPoints.push(new THREE.Vector3(nA.position.x, y0, nA.position.z));
        }
        const y1 = terrain ? Math.max(0.08, terrain.getHeightAt(nB.position.x, nB.position.z) + 0.16) : 0.16;
        const pt = new THREE.Vector3(nB.position.x, y1, nB.position.z);
        if (pathPoints.length > 0) routeLengthM += pt.distanceTo(pathPoints[pathPoints.length - 1]);
        pathPoints.push(pt);
      }
    }
    this.lastRoutePoints = pathPoints;

    const sampleCurve = pathPoints.length >= 2 ? new THREE.CatmullRomCurve3(pathPoints) : null;

    // Build subtle elevated ribbon marking the BRT corridor
    if (sampleCurve) {
      const ribbonGeo = new THREE.TubeGeometry(sampleCurve, Math.max(12, pathPoints.length * 4), 0.35, 6, false);
      const ribbonMat = new THREE.MeshStandardMaterial({
        color: 0xfc8296,
        roughness: 0.75,
        metalness: 0.0,
      });
      const routeRibbon = new THREE.Mesh(ribbonGeo, ribbonMat);
      routeRibbon.name = 'BrtRouteCorridorTube';
      this.corridorRibbonGroup.add(routeRibbon);
    }

    // Place up to 8 auto BRT shelters along sidewalk margin of the main corridor
    const stopCount = Math.min(8, Math.max(2, Math.floor(routeLengthM / 75) + 1));
    const autoStops: TransitStopInfo[] = [];

    if (sampleCurve) {
      for (let s = 0; s < stopCount; s++) {
        const t = stopCount === 1 ? 0.5 : 0.08 + (s / (stopCount - 1)) * 0.84;
        const pos = sampleCurve.getPoint(t);
        const tan = sampleCurve.getTangent(t);
        const normal = new THREE.Vector3(-tan.z, 0, tan.x).normalize();
        const placed = TransitWalkabilitySystem.resolveSidewalkHaltePlacement(
          pos,
          normal,
          roadManager,
          terrain
        );
        autoStops.push({
          id: `halte_${s + 1}`,
          name: `Halte Trans-Nusantara ${s + 1}`,
          position: placed.position,
          yaw: placed.yaw,
          isManual: false,
          corridorT: t,
        });
      }
    }

    const allStops = this.mergeManualStopsIntoNetwork(autoStops, sampleCurve, terrain);
    const metrics = this.evaluateWalkabilityMetrics(allStops, buildingManager);

    this.lastReport = {
      stopCount: allStops.length,
      autoStopCount: autoStops.length,
      manualStopCount: this.manualStops.length,
      routeLengthM: Math.round(routeLengthM),
      ...metrics,
      stops: allStops,
      routePoints: pathPoints,
    };
    this.syncGroupVisibility();
    return this.lastReport;
  }

  public dispose(): void {
    this.clearGroup();
    if (this.rootGroup.parent) {
      this.rootGroup.parent.remove(this.rootGroup);
    }
  }
}
