import * as THREE from 'three';
import { RoadEdge, ROAD_PROFILES } from './RoadTypes';
import { RoadGraph } from './RoadGraph';
import { MaterialLibrary } from '../materials/MaterialLibrary';
import { freezeStaticHierarchy } from '../core/engine/MatrixOptimizer';
import { RoadPropPlacer } from './RoadPropPlacer';
import { ProceduralTextureGen } from '../materials/ProceduralTextureGen';
import { RoadMaterialHelper } from './RoadMaterialHelper';
import { IntersectionBuilder } from './IntersectionBuilder';
import type { Terrain } from '../world/Terrain';
import type { RoadManager } from './RoadManager';
import { WasmCoreBridge } from '../wasm/WasmCoreBridge';
import { WasmPhase3Batch } from '../wasm/WasmPhase3Batch';

export type LongSpanBridgeType = 'standard' | 'arch' | 'cable_stayed';

/**
 * Classifies automatic bridge structural typology by clear water-crossing span length:
 * - < 30m: standard concrete box girder bridge
 * - 30m..61.9m: Nusantara steel-concrete tied arch bridge (wide rivers)
 * - >= 62m: landmark twin-pylon cable-stayed bridge (broad rivers & island straits)
 */
export function classifyLongSpanBridgeType(spanLengthM: number): LongSpanBridgeType {
  if (spanLengthM >= 62.0) return 'cable_stayed';
  if (spanLengthM >= 30.0) return 'arch';
  return 'standard';
}

export class RoadGeometryBuilder {
  private static asphaltMaterial: THREE.MeshStandardMaterial | null = null;
  private static sidewalkMaterial: THREE.MeshStandardMaterial | null = null;
  private static curbMaterial: THREE.MeshStandardMaterial | null = null;
  private static embankmentMaterial: THREE.MeshStandardMaterial | null = null;
  private static tactileMaterial: THREE.MeshStandardMaterial | null = null;
  private static markingMaterial: THREE.MeshStandardMaterial | null = null;
  private static roadTextMaterial: THREE.MeshStandardMaterial | null = null;
  private static flyoverRailMaterial: THREE.MeshStandardMaterial | null = null;
  private static roadTextMaterials: Map<string, THREE.MeshStandardMaterial> = new Map();
  private static longSpanMaterials: {
    archRib: THREE.MeshStandardMaterial;
    pylonAccent: THREE.MeshStandardMaterial;
    cable: THREE.MeshStandardMaterial;
    beacon: THREE.MeshStandardMaterial;
  } | null = null;

  private static getLongSpanBridgeMaterials() {
    if (!this.longSpanMaterials) {
      const archRib = new THREE.MeshStandardMaterial({
        color: 0xd3effa, // Matte Seal Blue structural steel arch/pylon finish
        roughness: 0.48,
        metalness: 0.25,
      });
      const pylonAccent = new THREE.MeshStandardMaterial({
        color: 0x0a2e5b, // Deep Nusantara Navy structural steel
        roughness: 0.55,
        metalness: 0.28,
      });
      const cable = new THREE.MeshStandardMaterial({
        color: 0xe2e8f0,
        roughness: 0.42,
        metalness: 0.35,
      });
      const beacon = RoadPropPlacer.getPylonBeaconMaterial();
      archRib.userData.isSharedMaterial = true;
      pylonAccent.userData.isSharedMaterial = true;
      cable.userData.isSharedMaterial = true;
      beacon.userData.isSharedMaterial = true;
      this.longSpanMaterials = { archRib, pylonAccent, cable, beacon };
    }
    return this.longSpanMaterials;
  }

  public static getRoadTextMaterial(roadName: string): THREE.MeshStandardMaterial {
    const key = (roadName || 'JL. KOTA').toUpperCase().trim();
    if (this.roadTextMaterials.has(key)) {
      return this.roadTextMaterials.get(key)!;
    }
    const tex = ProceduralTextureGen.getRoadSurfaceNameTexture(key);
    tex.anisotropy = 16;
    const mat = new THREE.MeshStandardMaterial({
      map: tex,
      color: 0xe2e8f0,
      transparent: true,
      opacity: 0.94,
      roughness: 0.88,
      metalness: 0.0,
      emissive: new THREE.Color(0x000000),
      emissiveIntensity: 0.0,
      depthWrite: false,
      side: THREE.DoubleSide,
      polygonOffset: true,
      polygonOffsetFactor: -3,
      polygonOffsetUnits: -3
    });
    mat.userData.isSharedMaterial = true;
    this.roadTextMaterials.set(key, mat);
    return mat;
  }

  public static resolveRoadName(edge: RoadEdge): string {
    if (edge.name) return edge.name;

    const ARTERIAL_NAMES = [
      'JL. MALIOBORO',
      'JL. MANGKUBUMI',
      'JL. JEND. SUDIRMAN',
      'JL. A. YANI',
      'JL. DIPONEGORO',
      'JL. VETERAN'
    ];
    const COLLECTOR_NAMES = [
      'JL. KALIURANG',
      'JL. GEJAYAN',
      'JL. PALAGAN',
      'JL. MATARAM',
      'JL. SENOPATI',
      'JL. KHA DAHLAN'
    ];
    const LOCAL_NAMES = [
      'JL. KEMETIRAN',
      'JL. DAGEN',
      'JL. SOSROWIJAYAN',
      'JL. PAJEKSAN',
      'JL. PASAR KEMBANG'
    ];
    const ALLEY_NAMES = [
      'GG. CEMPAKA',
      'GG. KENANGA',
      'GG. MAWAR',
      'GG. MELATI'
    ];

    let hash = 0;
    for (let i = 0; i < edge.id.length; i++) {
      hash = (hash * 31 + edge.id.charCodeAt(i)) >>> 0;
    }

    if (edge.type === 'arterial') {
      return ARTERIAL_NAMES[hash % ARTERIAL_NAMES.length];
    } else if (edge.type === 'collector') {
      return COLLECTOR_NAMES[hash % COLLECTOR_NAMES.length];
    } else if (edge.type === 'local') {
      return LOCAL_NAMES[hash % LOCAL_NAMES.length];
    } else if (edge.type === 'alley') {
      return ALLEY_NAMES[hash % ALLEY_NAMES.length];
    }
    return 'JL. KOTA';
  }

  private static initMaterials(): void {
    if (this.asphaltMaterial) return;

    this.asphaltMaterial = MaterialLibrary.get('road_asphalt');
    this.asphaltMaterial.side = THREE.DoubleSide;
    this.asphaltMaterial.depthWrite = true;
    this.asphaltMaterial.polygonOffset = true;
    this.asphaltMaterial.polygonOffsetFactor = -1;
    this.asphaltMaterial.polygonOffsetUnits = -1;

    this.sidewalkMaterial = MaterialLibrary.getInstance().getMaterial('paving', {
      roughness: 0.90,
      metalness: 0.0,
      color: 0xd8d5ce
    });
    this.sidewalkMaterial.side = THREE.DoubleSide;
    this.sidewalkMaterial.polygonOffset = true;
    this.sidewalkMaterial.polygonOffsetFactor = -1;
    this.sidewalkMaterial.polygonOffsetUnits = -1;

    this.curbMaterial = MaterialLibrary.getInstance().getPooledStandardMaterial(
      'road_curb_shared_v10',
      () => {
        const baseConcreteMat = MaterialLibrary.getInstance().getMaterial('concrete', {
          roughness: 0.90,
          metalness: 0.0,
          color: 0x94a3b8
        });
        const m = baseConcreteMat.clone();
        m.color.setHex(0x94a3b8);
        m.roughness = 0.90;
        m.metalness = 0.0;
        m.aoMap = null;
        m.envMap = null;
        m.envMapIntensity = 0.0;
        m.side = THREE.DoubleSide;
        m.userData.isSharedMaterial = true;
        return m;
      }
    );
    this.curbMaterial.userData.isSharedMaterial = true;

    // Separate retaining wall / talud material (shared city-wide between RoadGeometryBuilder & IntersectionBuilder for Mega-Batching)
    this.embankmentMaterial = MaterialLibrary.getInstance().getPooledStandardMaterial(
      'road_embankment_shared_v10',
      () => {
        const m = new THREE.MeshStandardMaterial({
          color: 0x64748b,
          roughness: 0.92,
          metalness: 0.0,
          side: THREE.DoubleSide
        });
        m.userData.isSharedMaterial = true;
        return m;
      }
    );
    this.embankmentMaterial.userData.isSharedMaterial = true;

    this.tactileMaterial = MaterialLibrary.getInstance().getMaterial('tactile_paving', {
      roughness: 0.88,
      metalness: 0.0
    });
    this.tactileMaterial.side = THREE.DoubleSide;

    this.markingMaterial = RoadMaterialHelper.getWhiteMarkingMaterial();

    const roadTextTex = ProceduralTextureGen.getMalioboroRoadMarkingTexture();
    roadTextTex.anisotropy = 16;
    this.roadTextMaterial = new THREE.MeshStandardMaterial({
      map: roadTextTex,
      color: 0xe2e8f0,
      transparent: true,
      opacity: 0.94,
      roughness: 0.88,
      metalness: 0.0,
      emissive: new THREE.Color(0x000000),
      emissiveIntensity: 0.0,
      depthWrite: false,
      side: THREE.DoubleSide,
      polygonOffset: true,
      polygonOffsetFactor: -2,
      polygonOffsetUnits: -2
    });
    this.roadTextMaterial.userData.isSharedMaterial = true;
  }

  /**
   * Computes smooth Hermite bridge abutment ramps (6.0m transition) and deck elevations (>= 0.28m)
   * when crossing rivers/valleys (rawGroundY < -0.20m) so vehicles and cameras transition smoothly.
   */
  public static computeBridgeAndRampProfile(
    rawGroundY: number[],
    distances: number[],
    abutmentRampLengthM: number = 6.0
  ): {
    effectiveGroundY: number[];
    isBridgeSample: boolean[];
    isAbutmentSample: boolean[];
    rampBlendFactor: number[];
    hasBridge: boolean;
  } {
    const count = rawGroundY.length;
    if (count > 0 && count <= 1025 && WasmCoreBridge.isReady()) {
      const wasmRes = WasmPhase3Batch.computeBridgeAndRampProfileWasm(
        rawGroundY,
        distances,
        abutmentRampLengthM
      );
      if (wasmRes) return wasmRes;
    }

    const effectiveGroundY = [...rawGroundY];
    const isBridgeSample = new Array<boolean>(count).fill(false);
    const isAbutmentSample = new Array<boolean>(count).fill(false);
    const rampBlendFactor = new Array<number>(count).fill(0);

    let hasBridge = false;
    const spans: Array<{ runStart: number; runEnd: number; leftDeckY: number; rightDeckY: number }> = [];

    let idx = 0;
    while (idx < count) {
      if (rawGroundY[idx] < -0.20) {
        hasBridge = true;
        const runStart = idx;
        while (idx < count && rawGroundY[idx] < -0.20) {
          isBridgeSample[idx] = true;
          idx++;
        }
        const runEnd = idx - 1;
        const leftDeckY = Math.max(0.28, runStart > 0 ? rawGroundY[runStart - 1] : rawGroundY[runStart]);
        const rightDeckY = Math.max(0.28, runEnd < count - 1 ? rawGroundY[runEnd + 1] : rawGroundY[runEnd]);
        const spanLen = Math.max(1, runEnd - runStart + 2);
        for (let k = runStart; k <= runEnd; k++) {
          const spanT = (k - runStart + 1) / spanLen;
          effectiveGroundY[k] = Math.max(0.28, THREE.MathUtils.lerp(leftDeckY, rightDeckY, spanT));
        }
        spans.push({ runStart, runEnd, leftDeckY, rightDeckY });
      } else {
        idx++;
      }
    }

    if (hasBridge && abutmentRampLengthM > 0) {
      const weightSum = new Array<number>(count).fill(0);
      const targetYSum = new Array<number>(count).fill(0);

      for (const span of spans) {
        const leftAbutmentDist = distances[span.runStart] ?? 0;
        const rightAbutmentDist = distances[span.runEnd] ?? 0;

        for (let i = 0; i < count; i++) {
          if (isBridgeSample[i]) continue;
          const d = distances[i] ?? 0;
          let distFromAbutment = Infinity;
          let deckY = span.leftDeckY;

          if (i < span.runStart) {
            distFromAbutment = leftAbutmentDist - d;
            deckY = span.leftDeckY;
          } else if (i > span.runEnd) {
            distFromAbutment = d - rightAbutmentDist;
            deckY = span.rightDeckY;
          }

          if (distFromAbutment > 0 && distFromAbutment <= abutmentRampLengthM) {
            const u = THREE.MathUtils.clamp(1.0 - distFromAbutment / abutmentRampLengthM, 0, 1);
            // Cubic Hermite smoothstep (C1 zero-slope blend at land boundary and deck abutment)
            const smooth = u * u * (3 - 2 * u);
            if (smooth > 0.001) {
              isAbutmentSample[i] = true;
              weightSum[i] += smooth;
              targetYSum[i] += smooth * deckY;
              rampBlendFactor[i] = Math.max(rampBlendFactor[i], smooth);
            }
          }
        }
      }

      for (let i = 0; i < count; i++) {
        if (weightSum[i] > 0) {
          const blendedDeckY = targetYSum[i] / weightSum[i];
          effectiveGroundY[i] = THREE.MathUtils.lerp(rawGroundY[i], blendedDeckY, rampBlendFactor[i]);
        }
      }
    }

    return {
      effectiveGroundY,
      isBridgeSample,
      isAbutmentSample,
      rampBlendFactor,
      hasBridge
    };
  }

  public static checkPierFootprintOnLowerRoad(
    roadManager: RoadManager | undefined,
    graph: RoadGraph,
    x: number,
    z: number,
    radius: number,
    currentElevAt: number,
    excludeEdgeId?: string
  ): boolean {
    if (roadManager && typeof (roadManager as any).isPierFootprintOnLowerRoad === 'function') {
      return (roadManager as any).isPierFootprintOnLowerRoad(x, z, radius, currentElevAt, excludeEdgeId);
    }
    return IntersectionBuilder.isPierFootprintOnLowerRoad(graph, x, z, radius, currentElevAt, excludeEdgeId);
  }

  public static collectConnectedElevatedChain(
    seedEdge: RoadEdge,
    graph: RoadGraph
  ): {
    edges: Array<{ edge: RoadEdge; reversed: boolean }>;
    totalLength: number;
    hostEdgeId: string;
  } {
    const getEdgeElevPair = (e: RoadEdge): [number, number] => {
      const sn = graph.nodes.get(e.startNodeId);
      const en = graph.nodes.get(e.endNodeId);
      return [
        e.startElevationOffset ?? sn?.elevationOffset ?? e.elevationOffset ?? 0,
        e.endElevationOffset ?? en?.elevationOffset ?? e.elevationOffset ?? 0,
      ];
    };
    const isElevatedChainSegment = (e: RoadEdge, baseTier?: number): boolean => {
      const [e0, e1] = getEdgeElevPair(e);
      if (Math.min(e0, e1) < 4.0) return false;
      if (Math.abs(e0 - e1) > 1.5) return false;
      if (baseTier !== undefined) {
        if (Math.abs(e0 - baseTier) > 1.5 || Math.abs(e1 - baseTier) > 1.5) return false;
      }
      return true;
    };

    if (!isElevatedChainSegment(seedEdge)) {
      return {
        edges: [{ edge: seedEdge, reversed: false }],
        totalLength: seedEdge.length || 0,
        hostEdgeId: seedEdge.id,
      };
    }

    const [seedE0, seedE1] = getEdgeElevPair(seedEdge);
    const baseTier = (seedE0 + seedE1) * 0.5;
    const visited = new Set<string>([seedEdge.id]);
    const forwardList: Array<{ edge: RoadEdge; reversed: boolean }> = [];
    const backwardList: Array<{ edge: RoadEdge; reversed: boolean }> = [];

    // Walk forward from seedEdge.endNodeId
    let currNodeId = seedEdge.endNodeId;
    while (currNodeId) {
      const node = graph.nodes.get(currNodeId);
      if (!node || node.connectedEdgeIds.length !== 2 || node.isRoundabout || graph.isJunctionNode(node.id)) break;
      const nodeElev = node.elevationOffset ?? 0;
      if (nodeElev < 4.0 || Math.abs(nodeElev - baseTier) > 1.5) break;
      const nextId = node.connectedEdgeIds.find((id) => !visited.has(id));
      if (!nextId) break;
      const nextEdge = graph.edges.get(nextId);
      if (!nextEdge || !isElevatedChainSegment(nextEdge, baseTier)) break;
      visited.add(nextId);
      const reversed = nextEdge.endNodeId === currNodeId;
      forwardList.push({ edge: nextEdge, reversed });
      currNodeId = reversed ? nextEdge.startNodeId : nextEdge.endNodeId;
    }

    // Walk backward from seedEdge.startNodeId
    currNodeId = seedEdge.startNodeId;
    while (currNodeId) {
      const node = graph.nodes.get(currNodeId);
      if (!node || node.connectedEdgeIds.length !== 2 || node.isRoundabout || graph.isJunctionNode(node.id)) break;
      const nodeElev = node.elevationOffset ?? 0;
      if (nodeElev < 4.0 || Math.abs(nodeElev - baseTier) > 1.5) break;
      const prevId = node.connectedEdgeIds.find((id) => !visited.has(id));
      if (!prevId) break;
      const prevEdge = graph.edges.get(prevId);
      if (!prevEdge || !isElevatedChainSegment(prevEdge, baseTier)) break;
      visited.add(prevId);
      const reversed = prevEdge.startNodeId === currNodeId;
      backwardList.unshift({ edge: prevEdge, reversed });
      currNodeId = reversed ? prevEdge.endNodeId : prevEdge.startNodeId;
    }

    const edges = [...backwardList, { edge: seedEdge, reversed: false }, ...forwardList];
    let totalLength = 0;
    let bestHost = edges[0].edge;
    let bestScore = -1;
    const midIdx = (edges.length - 1) * 0.5;
    for (let i = 0; i < edges.length; i++) {
      const e = edges[i].edge;
      const len = e.length || 0;
      totalLength += len;
      const centerBias = 1.0 - Math.abs(i - midIdx) * 0.001;
      const score = len * centerBias;
      if (score > bestScore) {
        bestScore = score;
        bestHost = e;
      }
    }

    return { edges, totalLength, hostEdgeId: bestHost.id };
  }

  /**
   * Computes exact carriageway surface elevation Y at parameter t (0..1) along a road edge,
   * supporting flat ground (0m), elevated flyovers (+6m), and C1 Hermite transition ramps (0m <-> +6m).
   */
  public static sampleEdgeElevationY(
    edge: RoadEdge,
    graph: RoadGraph,
    t: number,
    terrain?: Terrain | null
  ): number {
    const clampedT = THREE.MathUtils.clamp(t, 0, 1);
    const startNode = graph.nodes.get(edge.startNodeId);
    const endNode = graph.nodes.get(edge.endNodeId);
    const startElev = edge.startElevationOffset ?? startNode?.elevationOffset ?? edge.elevationOffset ?? 0;
    const endElev = edge.endElevationOffset ?? endNode?.elevationOffset ?? edge.elevationOffset ?? 0;

    const getGround = (wx: number, wz: number): number => {
      if (!terrain) return 0;
      const phys = terrain.getHeightAt(wx, wz);
      const design =
        typeof (terrain as any).getDesignSurfaceHeightAt === 'function'
          ? (terrain as any).getDesignSurfaceHeightAt(wx, wz)
          : phys;
      return Math.max(design, phys);
    };

    const pt = graph.sampleBezier(edge.controlPoints, clampedT);
    const localGround = getGround(pt.x, pt.z);

    if (startElev <= 0.1 && endElev <= 0.1) {
      if (localGround < -0.20) return 0.38;
      return localGround + 0.10;
    }

    const p0 = graph.sampleBezier(edge.controlPoints, 0);
    const p1 = graph.sampleBezier(edge.controlPoints, 1);
    const g0 = Math.max(-0.15, getGround(p0.x, p0.z));
    const g1 = Math.max(-0.15, getGround(p1.x, p1.z));
    const smoothU = clampedT * clampedT * (3 - 2 * clampedT);
    const startDeckY = g0 + startElev + 0.10;
    const endDeckY = g1 + endElev + 0.10;
    const interpY = THREE.MathUtils.lerp(startDeckY, endDeckY, smoothU);
    const elevAt = startElev + (endElev - startElev) * smoothU;
    return Math.max(interpY, localGround + Math.max(0.10, elevAt * 0.85));
  }

  public static buildRoadMeshGroup(
    edge: RoadEdge,
    graph: RoadGraph,
    terrain?: Terrain,
    roadManager?: RoadManager
  ): THREE.Group {
    this.initMaterials();

    const profile = { ...ROAD_PROFILES[edge.type], ...edge.customProfile };
    const matConfig = RoadMaterialHelper.getConfig(edge.type);

    const group = new THREE.Group();
    group.name = `Road_${edge.id}`;
    group.userData = { edgeId: edge.id, type: 'road' };

    // High-density road curve & hillside sampling (max 1.25m interval along full length)
    const segments = Math.max(12, Math.ceil(edge.length / 1.25));
    const startNode = graph.nodes.get(edge.startNodeId);
    const endNode = graph.nodes.get(edge.endNodeId);
    const startIsJunction = startNode ? graph.isJunctionNode(startNode.id) : false;
    const endIsJunction = endNode ? graph.isJunctionNode(endNode.id) : false;

    const startElevOffset = edge.startElevationOffset ?? startNode?.elevationOffset ?? edge.elevationOffset ?? 0;
    const endElevOffset = edge.endElevationOffset ?? endNode?.elevationOffset ?? edge.elevationOffset ?? 0;
    const isElevatedEdge = startElevOffset > 0.1 || endElevOffset > 0.1;
    const isRampEdge = Math.abs(startElevOffset - endElevOffset) > 0.5;
    const isFlyoverEdge = Math.max(startElevOffset, endElevOffset) >= 3.0;
    edge.startElevationOffset = startElevOffset;
    edge.endElevationOffset = endElevOffset;
    edge.elevationOffset = Math.max(startElevOffset, endElevOffset);
    edge.isFlyover = isFlyoverEdge;
    edge.isRamp = isRampEdge;

    const points: THREE.Vector3[] = [];
    const tangents: THREE.Vector3[] = [];
    const normals: THREE.Vector3[] = []; // lateral normals (perpendicular to tangent and UP)
    const distances: number[] = new Array(segments + 1);
    let totalArcLen = 0.001;
    let rawGroundY: number[] = [];
    let effectiveGroundY: number[] = [];
    let isBridgeSample: boolean[] = [];
    let isAbutmentSample: boolean[] = [];
    let hasBridge = false;
    let roadBaseY: number[] = [];
    let wasmPositions: Float32Array | null = null;
    let wasmUvs: Float32Array | null = null;

    const terrainWasmCore = terrain
      ? ((terrain as any).wasmCore ?? null)
      : (WasmCoreBridge.isReady() ? WasmCoreBridge.getShared() : null);

    let usedWasmRibbon = false;
    if (
      !isElevatedEdge &&
      terrainWasmCore &&
      edge.controlPoints.length === 4 &&
      segments <= 1024 &&
      (!terrain || (typeof terrain.syncHeightsToWasm === 'function' && terrain.syncHeightsToWasm()))
    ) {
      if (terrain && typeof (terrain as any).syncRoadMaskToWasm === 'function') {
        (terrain as any).syncRoadMaskToWasm();
      }
      const startJunctionY =
        startIsJunction && startNode ? IntersectionBuilder.getJunctionAsphaltY(startNode, graph, terrain) : 0;
      const endJunctionY =
        endIsJunction && endNode ? IntersectionBuilder.getJunctionAsphaltY(endNode, graph, terrain) : 0;
      const wasmRes = WasmPhase3Batch.tessellateRoadRibbonWasm(
        edge.controlPoints,
        profile.width,
        segments,
        6.0,
        !!terrain,
        startIsJunction && startNode ? startJunctionY : undefined,
        endIsJunction && endNode ? endJunctionY : undefined,
        terrainWasmCore
      );
      if (
        wasmRes &&
        wasmRes.centerX &&
        wasmRes.centerZ &&
        wasmRes.tanX &&
        wasmRes.tanZ &&
        wasmRes.normX &&
        wasmRes.normZ &&
        wasmRes.distances &&
        wasmRes.rawGroundY &&
        wasmRes.effectiveGroundY &&
        wasmRes.isAbutmentSample
      ) {
        usedWasmRibbon = true;
        const count = segments + 1;
        for (let i = 0; i < count; i++) {
          points.push(new THREE.Vector3(wasmRes.centerX[i], 0, wasmRes.centerZ[i]));
          tangents.push(new THREE.Vector3(wasmRes.tanX[i], 0, wasmRes.tanZ[i]));
          normals.push(new THREE.Vector3(wasmRes.normX[i], 0, wasmRes.normZ[i]));
          distances[i] = wasmRes.distances[i];
          rawGroundY[i] = wasmRes.rawGroundY[i];
          roadBaseY[i] = wasmRes.roadBaseY[i];
          effectiveGroundY[i] = wasmRes.effectiveGroundY[i];
        }
        totalArcLen = Math.max(0.001, wasmRes.totalArcLen ?? distances[segments]);
        isBridgeSample = wasmRes.isBridgeSample;
        isAbutmentSample = wasmRes.isAbutmentSample;
        hasBridge = wasmRes.hasBridge;
        wasmPositions = wasmRes.positions;
        wasmUvs = wasmRes.uvs;
      }
    }

    const getDesignGround = (wx: number, wz: number): number => {
      if (!terrain) return 0;
      return typeof (terrain as any).getDesignSurfaceHeightAt === 'function'
        ? (terrain as any).getDesignSurfaceHeightAt(wx, wz)
        : terrain.getHeightAt(wx, wz);
    };

    const getMaxGround = (wx: number, wz: number): number => {
      if (!terrain) return 0;
      const physY = terrain.getHeightAt(wx, wz);
      const designY = getDesignGround(wx, wz);
      return Math.max(designY, physY);
    };

    const halfWidth = profile.width * 0.5;
    const curbStep = Math.max(0.10, (profile.curbHeight || 0.16) - 0.06);

    if (!usedWasmRibbon) {
      for (let i = 0; i <= segments; i++) {
        const t = i / segments;
        const pt = graph.sampleBezier(edge.controlPoints, t);
        points.push(pt);

        const deltaT = 0.005;
        const tNext = Math.min(1, t + deltaT);
        const tPrev = Math.max(0, t - deltaT);
        const ptNext = graph.sampleBezier(edge.controlPoints, tNext);
        const ptPrev = graph.sampleBezier(edge.controlPoints, tPrev);
        const tan = new THREE.Vector3().subVectors(ptNext, ptPrev);
        tan.y = 0;
        if (tan.lengthSq() < 1e-6) tan.set(0, 0, 1);
        else tan.normalize();
        tangents.push(tan);

        const lat = new THREE.Vector3(-tan.z, 0, tan.x).normalize();
        normals.push(lat);

        rawGroundY.push(getDesignGround(pt.x, pt.z));
      }

      distances[0] = 0;
      for (let i = 1; i <= segments; i++) {
        distances[i] = distances[i - 1] + points[i].distanceTo(points[i - 1]);
      }
      totalArcLen = Math.max(0.001, distances[segments]);

      const rampRes = RoadGeometryBuilder.computeBridgeAndRampProfile(rawGroundY, distances, 6.0);
      effectiveGroundY = rampRes.effectiveGroundY;
      isBridgeSample = rampRes.isBridgeSample;
      isAbutmentSample = rampRes.isAbutmentSample;
      hasBridge = rampRes.hasBridge;

      if (isElevatedEdge) {
        const startGroundY = Math.max(-0.15, getMaxGround(points[0].x, points[0].z));
        const endGroundY = Math.max(-0.15, getMaxGround(points[segments].x, points[segments].z));
        const startDeckY = startGroundY + startElevOffset + 0.10;
        const endDeckY = endGroundY + endElevOffset + 0.10;
        roadBaseY = new Array(segments + 1);
        for (let i = 0; i <= segments; i++) {
          const u = distances[i] / totalArcLen;
          const smoothU = u * u * (3 - 2 * u);
          const elevAt = startElevOffset + (endElevOffset - startElevOffset) * smoothU;
          const interpY = THREE.MathUtils.lerp(startDeckY, endDeckY, smoothU);
          const localMaxGround = getMaxGround(points[i].x, points[i].z);
          roadBaseY[i] = Math.max(interpY, localMaxGround + Math.max(0.10, elevAt * 0.85));
        }
        if (startIsJunction && startNode) {
          const junctionY = IntersectionBuilder.getJunctionAsphaltY(startNode, graph, terrain);
          roadBaseY[0] = Math.max(roadBaseY[0], junctionY);
        }
        if (endIsJunction && endNode) {
          const junctionY = IntersectionBuilder.getJunctionAsphaltY(endNode, graph, terrain);
          roadBaseY[segments] = Math.max(roadBaseY[segments], junctionY);
        }
      } else {
        // 5-point cross-sectional floor clamping (-halfW, -0.5*halfW, 0, +0.5*halfW, +halfW) + 0.10m safety margin
        const crossOffsets = [-halfWidth, -0.5 * halfWidth, 0, 0.5 * halfWidth, halfWidth];
        const rawMinRoadY: number[] = new Array(segments + 1);
        for (let i = 0; i <= segments; i++) {
          if (isBridgeSample[i] || !terrain) {
            rawMinRoadY[i] = effectiveGroundY[i] + 0.10;
          } else {
            let maxCrossY = isAbutmentSample[i] ? effectiveGroundY[i] : getMaxGround(points[i].x, points[i].z);
            for (const off of crossOffsets) {
              const sx = points[i].x + normals[i].x * off;
              const sz = points[i].z + normals[i].z * off;
              const h = getMaxGround(sx, sz);
              if (h > maxCrossY) maxCrossY = h;
            }
            rawMinRoadY[i] = maxCrossY + 0.10;
          }
        }

        if (startIsJunction && startNode && !isBridgeSample[0]) {
          const junctionY = IntersectionBuilder.getJunctionAsphaltY(startNode, graph, terrain);
          rawMinRoadY[0] = Math.max(rawMinRoadY[0], junctionY);
        }
        if (endIsJunction && endNode && !isBridgeSample[segments]) {
          const junctionY = IntersectionBuilder.getJunctionAsphaltY(endNode, graph, terrain);
          rawMinRoadY[segments] = Math.max(rawMinRoadY[segments], junctionY);
        }

        // Upward-only 3-point longitudinal moving average so road crests never sink into hills
        roadBaseY = [...rawMinRoadY];
        for (let pass = 0; pass < 3; pass++) {
          const prev = [...roadBaseY];
          for (let i = 1; i < segments; i++) {
            if (isBridgeSample[i]) continue;
            const smoothedY = (prev[i - 1] + prev[i] + prev[i + 1]) / 3;
            roadBaseY[i] = Math.max(smoothedY, rawMinRoadY[i]);
          }
        }
      }
    }

    if (points.length >= 2) {
      group.userData.startPoint = points[0].clone();
      group.userData.endPoint = points[points.length - 1].clone();
    }

    edge.isBridge = hasBridge;
    group.userData.isBridge = hasBridge;
    group.userData.isFlyover = isFlyoverEdge;
    group.userData.isRamp = isRampEdge;
    group.userData.elevationOffset = edge.elevationOffset ?? 0;

    const culClearanceCheck = roadManager
      ? (c: THREE.Vector3, r: number) => roadManager.isAreaClearForCulDeSac(c, r)
      : undefined;
    const startHasCulDeSac = !!startNode && !startIsJunction && startElevOffset <= 0.1 &&
      IntersectionBuilder.canBuildCulDeSac(startNode, graph, terrain, culClearanceCheck);
    const endHasCulDeSac = !!endNode && !endIsJunction && endElevOffset <= 0.1 &&
      IntersectionBuilder.canBuildCulDeSac(endNode, graph, terrain, culClearanceCheck);
    const startCulMetrics = startHasCulDeSac
      ? IntersectionBuilder.getCulDeSacMetrics(
          edge.type,
          profile.width,
          profile.sidewalkWidth,
          startNode?.culDeSacOuterRadius ?? edge.culDeSacOuterRadius
        )
      : null;
    const endCulMetrics = endHasCulDeSac
      ? IntersectionBuilder.getCulDeSacMetrics(
          edge.type,
          profile.width,
          profile.sidewalkWidth,
          endNode?.culDeSacOuterRadius ?? edge.culDeSacOuterRadius
        )
      : null;

    const startRadius = startIsJunction && startNode
      ? (startNode.isRoundabout && startNode.connectedEdgeIds.length >= 3
          ? IntersectionBuilder.getRoundaboutMetrics(startNode, graph).outerAsphaltRadius
          : Math.max(...(startNode.connectedEdgeIds.map((id) => {
              const e = graph.edges.get(id);
              return e ? (ROAD_PROFILES[e.type]?.width || profile.width) : profile.width;
            }))) * 0.52)
      : 0;

    const endRadius = endIsJunction && endNode
      ? (endNode.isRoundabout && endNode.connectedEdgeIds.length >= 3
          ? IntersectionBuilder.getRoundaboutMetrics(endNode, graph).outerAsphaltRadius
          : Math.max(...(endNode.connectedEdgeIds.map((id) => {
              const e = graph.edges.get(id);
              return e ? (ROAD_PROFILES[e.type]?.width || profile.width) : profile.width;
            }))) * 0.52)
      : 0;

    const startSwRadius = startIsJunction
      ? startRadius
      : (startCulMetrics ? Math.min(totalArcLen * 0.42, startCulMetrics.neckTrimDistance) : 0);
    const endSwRadius = endIsJunction
      ? endRadius
      : (endCulMetrics ? Math.min(totalArcLen * 0.42, endCulMetrics.neckTrimDistance) : 0);

    // Smoothly level road ends to match exact intersection asphalt elevation across the junction overlap
    // + a 4m C1 transition ramp so hilly road-to-intersection seams NEVER exhibit vertical steps or dark gaps.
    if (terrain && !isElevatedEdge) {
      const startJunctionY =
        startIsJunction && startNode && !isBridgeSample[0]
          ? IntersectionBuilder.getJunctionAsphaltY(startNode, graph, terrain)
          : null;
      const endJunctionY =
        endIsJunction && endNode && !isBridgeSample[segments]
          ? IntersectionBuilder.getJunctionAsphaltY(endNode, graph, terrain)
          : null;
      if (startJunctionY !== null || endJunctionY !== null) {
        const blendSpan = 4.5;
        for (let i = 0; i <= segments; i++) {
          if (isBridgeSample[i]) continue;
          const d = distances[i];
          let y = roadBaseY[i];
          if (startJunctionY !== null && d <= startRadius + blendSpan) {
            if (d <= startRadius + 0.15) {
              y = Math.max(y, startJunctionY);
            } else {
              const u = THREE.MathUtils.clamp((d - startRadius - 0.15) / blendSpan, 0, 1);
              const s = u * u * (3 - 2 * u);
              y = Math.max(y, THREE.MathUtils.lerp(startJunctionY, y, s));
            }
          }
          if (endJunctionY !== null && d >= totalArcLen - endRadius - blendSpan) {
            if (d >= totalArcLen - endRadius - 0.15) {
              y = Math.max(y, endJunctionY);
            } else {
              const u = THREE.MathUtils.clamp((totalArcLen - endRadius - 0.15 - d) / blendSpan, 0, 1);
              const s = u * u * (3 - 2 * u);
              y = Math.max(y, THREE.MathUtils.lerp(endJunctionY, y, s));
            }
          }
          roadBaseY[i] = y;
          if (wasmPositions) {
            const baseIdx = i * 2;
            wasmPositions[baseIdx * 3 + 1] = y;
            wasmPositions[(baseIdx + 1) * 3 + 1] = y;
          }
        }
      }
    }

    // 1. Road Carriageway Ribbon (Badan Jalan Utama)
    const roadGeom = new THREE.BufferGeometry();
    const posCount = (segments + 1) * 2;
    const positions = wasmPositions ?? new Float32Array(posCount * 3);
    const uvs = wasmUvs ? new Float32Array(wasmUvs) : new Float32Array(posCount * 2);
    const uWidthTiles = Math.max(1.0, profile.width / 4.0);
    const indices: number[] = [];

    const sampleAtDistance = (targetDist: number): {
      pt: THREE.Vector3;
      norm: THREE.Vector3;
      tan: THREE.Vector3;
      gy: number;
      isBridge: boolean;
      dist: number;
    } => {
      const clampedD = THREE.MathUtils.clamp(targetDist, 0, totalArcLen);
      let lo = 0;
      let hi = segments - 1;
      while (lo < hi) {
        const mid = (lo + hi + 1) >> 1;
        if (distances[mid] <= clampedD) lo = mid;
        else hi = mid - 1;
      }
      const d0 = distances[lo];
      const d1 = distances[lo + 1];
      const frac = d1 > d0 + 1e-6 ? THREE.MathUtils.clamp((clampedD - d0) / (d1 - d0), 0, 1) : 0;

      const t = clampedD / totalArcLen;
      const pt = graph.sampleBezier(edge.controlPoints, t);
      const norm = new THREE.Vector3().lerpVectors(normals[lo], normals[lo + 1], frac);
      norm.y = 0;
      if (norm.lengthSq() < 1e-6) norm.copy(normals[lo]);
      else norm.normalize();

      const tan = new THREE.Vector3().lerpVectors(tangents[lo], tangents[lo + 1], frac);
      tan.y = 0;
      if (tan.lengthSq() < 1e-6) tan.copy(tangents[lo]);
      else tan.normalize();

      const gy = THREE.MathUtils.lerp(roadBaseY[lo], roadBaseY[lo + 1], frac);
      const bridgeFlag = isBridgeSample[lo] || isAbutmentSample[lo] || (frac > 0.05 && (isBridgeSample[lo + 1] || isAbutmentSample[lo + 1]));
      return { pt, norm, tan, gy, isBridge: bridgeFlag, dist: clampedD };
    };

    const resolveSurfaceY = (_wx: number, _wz: number, lerpedAsphaltY: number, _bridgeFlag: boolean): number => {
      return lerpedAsphaltY;
    };

    if (usedWasmRibbon) {
      if (wasmUvs) {
        for (let k = 0; k < posCount; k++) {
          uvs[k * 2] *= uWidthTiles;
        }
      }
      for (let i = 0; i < segments; i++) {
        const baseIdx = i * 2;
        indices.push(baseIdx, baseIdx + 1, baseIdx + 2);
        indices.push(baseIdx + 1, baseIdx + 3, baseIdx + 2);
      }
    } else {
      for (let i = 0; i <= segments; i++) {
        const pt = points[i];
        const norm = normals[i];
        const dist = distances[i];
        const sectionAsphaltY = roadBaseY[i];

        const leftPt = pt.clone().addScaledVector(norm, -halfWidth);
        const rightPt = pt.clone().addScaledVector(norm, halfWidth);

        const baseIdx = i * 2;
        // Left & right asphalt vertices share the clamped, smoothed cross-sectional base Y
        positions[baseIdx * 3] = leftPt.x;
        positions[baseIdx * 3 + 1] = sectionAsphaltY;
        positions[baseIdx * 3 + 2] = leftPt.z;
        uvs[baseIdx * 2] = 0.0;
        uvs[baseIdx * 2 + 1] = dist / 4.0;

        positions[(baseIdx + 1) * 3] = rightPt.x;
        positions[(baseIdx + 1) * 3 + 1] = sectionAsphaltY;
        positions[(baseIdx + 1) * 3 + 2] = rightPt.z;
        uvs[(baseIdx + 1) * 2] = uWidthTiles;
        uvs[(baseIdx + 1) * 2 + 1] = dist / 4.0;

        if (i < segments) {
          const v0 = baseIdx;
          const v1 = baseIdx + 1;
          const v2 = baseIdx + 2;
          const v3 = baseIdx + 3;

          // Segitiga menghadap ke atas (+Y normal)
          indices.push(v0, v1, v2);
          indices.push(v1, v3, v2);
        }
      }
    }

    roadGeom.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    roadGeom.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
    roadGeom.setIndex(indices);
    roadGeom.computeVertexNormals();
    roadGeom.computeTangents();

    const roadMat = RoadMaterialHelper.getRoadSurfaceMaterial(edge.type);
    const roadMesh = new THREE.Mesh(roadGeom, roadMat);
    roadMesh.name = 'RoadMesh';
    roadMesh.receiveShadow = true;
    roadMesh.userData = { edgeId: edge.id };
    group.add(roadMesh);

    const markTrimStart = startSwRadius > 0 ? Math.min(totalArcLen * 0.45, startSwRadius + 0.25) : 0;
    const markTrimEnd = endSwRadius > 0 ? Math.max(totalArcLen * 0.55, totalArcLen - endSwRadius - 0.25) : totalArcLen;
    const hasMedianStrip = !!(profile.hasMedian && profile.medianWidth > 0 && totalArcLen >= 24);
    const medianTrimStart = Math.max(markTrimStart, totalArcLen * 0.08);
    const medianTrimEnd = Math.min(markTrimEnd, totalArcLen * 0.92);

    // 2. Road Markings (Marka Tengah & Garis Tepi)
    // 2a. Marka Tengah
    if (matConfig.hasCenterMarking) {
      if (matConfig.centerMarkingType === 'double_solid') {
        // Marka Kuning Ganda Solid (Double Solid Yellow Centerlines) untuk Jalan Arteri
        const doubleOffsets = [-0.18, 0.18];
        const lineHalfW = 0.08;
        const yellowMat = RoadMaterialHelper.getMarkingMaterial(matConfig.centerMarkingColor);

        doubleOffsets.forEach((offset) => {
          const doubleLineGeom = new THREE.BufferGeometry();
          const linePositions: number[] = [];
          const lineIndices: number[] = [];
          let vLine = 0;

          for (let i = 0; i < segments; i++) {
            const ca = Math.max(distances[i], markTrimStart);
            const cb = Math.min(distances[i + 1], markTrimEnd);
            if (cb - ca <= 1e-4) continue;
            if (
              hasMedianStrip &&
              !isBridgeSample[i] &&
              !isBridgeSample[i + 1] &&
              ca >= medianTrimStart - 0.1 &&
              cb <= medianTrimEnd + 0.1
            ) {
              continue;
            }

            const s0 = sampleAtDistance(ca);
            const s1 = sampleAtDistance(cb);

            const c0 = s0.pt.clone().addScaledVector(s0.norm, offset);
            const c1 = s1.pt.clone().addScaledVector(s1.norm, offset);
            const pL0 = c0.clone().addScaledVector(s0.norm, -lineHalfW);
            const pR0 = c0.clone().addScaledVector(s0.norm, lineHalfW);
            const pL1 = c1.clone().addScaledVector(s1.norm, -lineHalfW);
            const pR1 = c1.clone().addScaledVector(s1.norm, lineHalfW);

            const gy0 = resolveSurfaceY(c0.x, c0.z, s0.gy, s0.isBridge);
            const gy1 = resolveSurfaceY(c1.x, c1.z, s1.gy, s1.isBridge);

            const baseV = vLine;
            linePositions.push(pL0.x, gy0 + 0.025, pL0.z);
            linePositions.push(pR0.x, gy0 + 0.025, pR0.z);
            linePositions.push(pL1.x, gy1 + 0.025, pL1.z);
            linePositions.push(pR1.x, gy1 + 0.025, pR1.z);

            lineIndices.push(baseV, baseV + 1, baseV + 2);
            lineIndices.push(baseV + 1, baseV + 3, baseV + 2);
            vLine += 4;
          }

          if (linePositions.length > 0) {
            doubleLineGeom.setAttribute('position', new THREE.Float32BufferAttribute(linePositions, 3));
            doubleLineGeom.setIndex(lineIndices);
            doubleLineGeom.computeVertexNormals();

            const doubleMesh = new THREE.Mesh(doubleLineGeom, yellowMat);
            doubleMesh.name = 'RoadCenterMarking';
            group.add(doubleMesh);
          }
        });
      } else if (matConfig.centerMarkingType === 'dashed') {
        // Garis Marka Putus-putus (Dashed Centerline)
        const dashLen = 2.4;
        const gapLen = 1.8;
        const cycleLen = dashLen + gapLen;
        const markHalfW = 0.09;
        const centerDashIndices: number[] = [];
        const centerDashPositions: number[] = [];
        let cVertIdx = 0;

        let d = markTrimStart;
        while (d < markTrimEnd) {
          const dEnd = Math.min(d + dashLen, markTrimEnd);
          const midD = 0.5 * (d + dEnd);
          const midSegIdx = Math.min(
            segments,
            Math.max(0, Math.round((midD / Math.max(totalArcLen, 1e-6)) * segments))
          );
          const overlapsMedianStrip =
            hasMedianStrip &&
            !isBridgeSample[midSegIdx] &&
            dEnd >= medianTrimStart - 0.1 &&
            d <= medianTrimEnd + 0.1;

          if (!overlapsMedianStrip && dEnd - d >= 0.4) {
            const segsInDash = Math.max(2, Math.round((dEnd - d) * 3));
            const baseV = cVertIdx;
            for (let s = 0; s <= segsInDash; s++) {
              const curD = d + (s / segsInDash) * (dEnd - d);
              const cur = sampleAtDistance(curD);
              const gy = resolveSurfaceY(cur.pt.x, cur.pt.z, cur.gy, cur.isBridge);

              const mL = cur.pt.clone().addScaledVector(cur.norm, -markHalfW);
              const mR = cur.pt.clone().addScaledVector(cur.norm, markHalfW);

              centerDashPositions.push(mL.x, gy + 0.025, mL.z);
              centerDashPositions.push(mR.x, gy + 0.025, mR.z);
              cVertIdx += 2;

              if (s < segsInDash) {
                const v0 = baseV + s * 2;
                const v1 = v0 + 1;
                const v2 = v0 + 2;
                const v3 = v0 + 3;
                centerDashIndices.push(v0, v1, v2);
                centerDashIndices.push(v1, v3, v2);
              }
            }
          }
          d += cycleLen;
        }

        if (centerDashPositions.length > 0) {
          const centerGeom = new THREE.BufferGeometry();
          centerGeom.setAttribute('position', new THREE.BufferAttribute(new Float32Array(centerDashPositions), 3));
          centerGeom.setIndex(centerDashIndices);
          centerGeom.computeVertexNormals();

          const dashMat = RoadMaterialHelper.getMarkingMaterial(matConfig.centerMarkingColor);
          const centerMesh = new THREE.Mesh(centerGeom, dashMat);
          centerMesh.name = 'RoadCenterMarking';
          group.add(centerMesh);
        }
      }
    }

    // 2b. Garis Tepi Tegas (Crisp Edge Markings)
    if (matConfig.hasEdgeMarking) {
      const edgeMarkDist = Math.max(0.4, halfWidth - (edge.type === 'alley' ? 0.18 : 0.28));
      const edgeMarkMat = RoadMaterialHelper.getMarkingMaterial(matConfig.edgeMarkingColor);

      const edgeTrimStart = startSwRadius > 0 ? Math.min(totalArcLen * 0.45, startSwRadius) : 0;
      const edgeTrimEnd = endSwRadius > 0 ? Math.max(totalArcLen * 0.55, totalArcLen - endSwRadius) : totalArcLen;

      [-1, 1].forEach((side) => {
        const edgeMarkGeom = new THREE.BufferGeometry();
        const edgePositions: number[] = [];
        const edgeIndices: number[] = [];
        let vEdge = 0;
        const w = edge.type === 'alley' ? 0.06 : 0.09;

        for (let i = 0; i < segments; i++) {
          const ca = Math.max(distances[i], edgeTrimStart);
          const cb = Math.min(distances[i + 1], edgeTrimEnd);
          if (cb - ca <= 1e-4) continue;

          const s0 = sampleAtDistance(ca);
          const s1 = sampleAtDistance(cb);
          const c0 = s0.pt.clone().addScaledVector(s0.norm, side * edgeMarkDist);
          const c1 = s1.pt.clone().addScaledVector(s1.norm, side * edgeMarkDist);
          const gy0 = resolveSurfaceY(c0.x, c0.z, s0.gy, s0.isBridge);
          const gy1 = resolveSurfaceY(c1.x, c1.z, s1.gy, s1.isBridge);

          const eL0 = c0.clone().addScaledVector(s0.norm, -w);
          const eR0 = c0.clone().addScaledVector(s0.norm, w);
          const eL1 = c1.clone().addScaledVector(s1.norm, -w);
          const eR1 = c1.clone().addScaledVector(s1.norm, w);

          const baseV = vEdge;
          edgePositions.push(eL0.x, gy0 + 0.025, eL0.z);
          edgePositions.push(eR0.x, gy0 + 0.025, eR0.z);
          edgePositions.push(eL1.x, gy1 + 0.025, eL1.z);
          edgePositions.push(eR1.x, gy1 + 0.025, eR1.z);

          edgeIndices.push(baseV, baseV + 1, baseV + 2);
          edgeIndices.push(baseV + 1, baseV + 3, baseV + 2);
          vEdge += 4;
        }

        if (edgePositions.length > 0) {
          edgeMarkGeom.setAttribute('position', new THREE.Float32BufferAttribute(edgePositions, 3));
          edgeMarkGeom.setIndex(edgeIndices);
          edgeMarkGeom.computeVertexNormals();

          const edgeMarkMesh = new THREE.Mesh(edgeMarkGeom, edgeMarkMat);
          edgeMarkMesh.name = 'RoadEdgeMarking';
          group.add(edgeMarkMesh);
        }
      });
    }

    // 2c. Clean White Stencil Road Text on asphalt surface (tilted to match hillside longitudinal grade)
    if (edge.length >= 20 && (edge.type === 'arterial' || edge.type === 'collector' || edge.type === 'local')) {
      const roadName = RoadGeometryBuilder.resolveRoadName(edge);
      const textMat = RoadGeometryBuilder.getRoadTextMaterial(roadName);
      const planeW = Math.max(5.5, Math.min(10.0, roadName.length * 0.42));
      const planeH = 1.4;
      const step = Math.min(45, totalArcLen * 0.5);
      let d = step;
      while (d < totalArcLen) {
        if (d >= markTrimStart + planeW * 0.5 && d <= markTrimEnd - planeW * 0.5) {
          const cur = sampleAtDistance(d);
          const halfSpan = planeW * 0.45;
          const backS = sampleAtDistance(d - halfSpan);
          const aheadS = sampleAtDistance(d + halfSpan);
          const yBack = resolveSurfaceY(backS.pt.x, backS.pt.z, backS.gy, backS.isBridge);
          const yAhead = resolveSurfaceY(aheadS.pt.x, aheadS.pt.z, aheadS.gy, aheadS.isBridge);
          const yCenter = Math.max(resolveSurfaceY(cur.pt.x, cur.pt.z, cur.gy, cur.isBridge), (yBack + yAhead) * 0.5);

          const spanDist = Math.max(0.5, aheadS.dist - backS.dist);
          const tangent3D = new THREE.Vector3(
            aheadS.pt.x - backS.pt.x,
            yAhead - yBack,
            aheadS.pt.z - backS.pt.z
          ).normalize();
          const lat3D = cur.norm.clone().setY(0).normalize();
          const up3D = new THREE.Vector3().crossVectors(lat3D, tangent3D).normalize();
          if (up3D.y < 0) up3D.negate();
          const orthoZ = new THREE.Vector3().crossVectors(tangent3D, up3D).normalize();

          const textPlane = new THREE.Mesh(new THREE.PlaneGeometry(planeW, planeH), textMat);
          textPlane.name = 'RoadSurfaceLabel';
          textPlane.geometry.rotateX(-Math.PI / 2);
          const basisMat = new THREE.Matrix4().makeBasis(tangent3D, up3D, orthoZ);
          textPlane.quaternion.setFromRotationMatrix(basisMat);
          textPlane.position.set(cur.pt.x, yCenter + 0.025, cur.pt.z);
          if (Math.abs(yAhead - yBack) > 0.01 && spanDist > 0.5) {
            textPlane.updateMatrix();
          }
          group.add(textPlane);
        }
        d += step * 2;
      }
    }

    // 3. Sidewalks, Beveled Curbs & Yellow Tactile Paving (clamped seamlessly to junction & cul-de-sac trim radii)
    const swTrimStart = startSwRadius > 0 ? Math.min(totalArcLen * 0.45, startSwRadius) : 0;
    const swTrimEnd = endSwRadius > 0 ? Math.max(totalArcLen * 0.55, totalArcLen - endSwRadius) : totalArcLen;

    if (profile.sidewalkWidth > 0) {
      const swWidth = profile.sidewalkWidth;
      const swHeight = Math.max(0.16, profile.curbHeight || 0.16);

      const createSidewalkMesh = (sideMultiplier: number): THREE.Mesh | null => {
        const swPositions: number[] = [];
        const swUvs: number[] = [];
        const swIndices: number[] = [];
        let vertIdx = 0;

        for (let i = 0; i < segments; i++) {
          const ca = Math.max(distances[i], swTrimStart);
          const cb = Math.min(distances[i + 1], swTrimEnd);
          if (cb - ca <= 1e-4) continue;

          const s0 = sampleAtDistance(ca);
          const s1 = sampleAtDistance(cb);

          const in0 = s0.pt.clone().addScaledVector(s0.norm, sideMultiplier * halfWidth);
          const out0 = s0.pt.clone().addScaledVector(s0.norm, sideMultiplier * (halfWidth + swWidth));
          const in1 = s1.pt.clone().addScaledVector(s1.norm, sideMultiplier * halfWidth);
          const out1 = s1.pt.clone().addScaledVector(s1.norm, sideMultiplier * (halfWidth + swWidth));

          const inY0 = resolveSurfaceY(in0.x, in0.z, s0.gy, s0.isBridge);
          const outY0 = resolveSurfaceY(out0.x, out0.z, s0.gy, s0.isBridge);
          const inY1 = resolveSurfaceY(in1.x, in1.z, s1.gy, s1.isBridge);
          const outY1 = resolveSurfaceY(out1.x, out1.z, s1.gy, s1.isBridge);

          const baseV = vertIdx;
          swPositions.push(in0.x, inY0 + curbStep, in0.z);
          swPositions.push(out0.x, outY0 + curbStep, out0.z);
          swPositions.push(in1.x, inY1 + curbStep, in1.z);
          swPositions.push(out1.x, outY1 + curbStep, out1.z);

          swUvs.push(0, ca / 1.5, swWidth / 1.5, ca / 1.5, 0, cb / 1.5, swWidth / 1.5, cb / 1.5);

          swIndices.push(baseV, baseV + 1, baseV + 2);
          swIndices.push(baseV + 1, baseV + 3, baseV + 2);
          vertIdx += 4;
        }

        if (swPositions.length === 0) return null;

        const swGeom = new THREE.BufferGeometry();
        swGeom.setAttribute('position', new THREE.Float32BufferAttribute(swPositions, 3));
        swGeom.setAttribute('uv', new THREE.Float32BufferAttribute(swUvs, 2));
        swGeom.setIndex(swIndices);
        swGeom.computeVertexNormals();

        const swMesh = new THREE.Mesh(swGeom, RoadGeometryBuilder.sidewalkMaterial!);
        swMesh.receiveShadow = true;
        swMesh.castShadow = false;
        return swMesh;
      };

      // Concrete Curb Bevel (Batu Pembatas Trotoar 3D) with grounded base lip on slopes
      const createCurbBevelMesh = (sideMultiplier: number): THREE.Mesh | null => {
        const curbPositions: number[] = [];
        const curbUvs: number[] = [];
        const curbIndices: number[] = [];
        let vertIdx = 0;

        for (let i = 0; i < segments; i++) {
          const ca = Math.max(distances[i], swTrimStart);
          const cb = Math.min(distances[i + 1], swTrimEnd);
          if (cb - ca <= 1e-4) continue;

          const s0 = sampleAtDistance(ca);
          const s1 = sampleAtDistance(cb);

          const p0 = s0.pt.clone().addScaledVector(s0.norm, sideMultiplier * halfWidth);
          const p1 = s1.pt.clone().addScaledVector(s1.norm, sideMultiplier * halfWidth);

          const pY0 = resolveSurfaceY(p0.x, p0.z, s0.gy, s0.isBridge);
          const pY1 = resolveSurfaceY(p1.x, p1.z, s1.gy, s1.isBridge);

          const baseV = vertIdx;
          curbPositions.push(p0.x, pY0, p0.z);
          curbPositions.push(p0.x, pY0 + curbStep, p0.z);
          curbPositions.push(p1.x, pY1, p1.z);
          curbPositions.push(p1.x, pY1 + curbStep, p1.z);
          curbUvs.push(ca * 0.5, 0, ca * 0.5, curbStep, cb * 0.5, 0, cb * 0.5, curbStep);

          curbIndices.push(baseV, baseV + 1, baseV + 2);
          curbIndices.push(baseV + 1, baseV + 3, baseV + 2);
          vertIdx += 4;
        }

        if (curbPositions.length === 0) return null;

        const curbGeom = new THREE.BufferGeometry();
        curbGeom.setAttribute('position', new THREE.Float32BufferAttribute(curbPositions, 3));
        curbGeom.setAttribute('uv', new THREE.Float32BufferAttribute(curbUvs, 2));
        curbGeom.setIndex(curbIndices);
        curbGeom.computeVertexNormals();

        const curbMesh = new THREE.Mesh(curbGeom, RoadGeometryBuilder.curbMaterial!);
        curbMesh.castShadow = false;
        curbMesh.receiveShadow = true;
        return curbMesh;
      };

      // Yellow Tactile Paving Blocks (Jalur Ubin Pemandu Disabilitas Kuning)
      const createTactileStripMesh = (sideMultiplier: number): THREE.Mesh | null => {
        const tacPositions: number[] = [];
        const tacUvs: number[] = [];
        const tacIndices: number[] = [];
        let vertIdx = 0;
        const tacWidth = 0.45;
        // Keep tactile strip well clear of curbside granite tree pits on both collector (2.5m) & arterial (5.5m) sidewalks
        const innerWalkRatio = swWidth >= 3.5 ? 0.60 : swWidth >= 2.2 ? 0.68 : 0.46;
        const tacOffset = sideMultiplier * (halfWidth + swWidth * innerWalkRatio);

        for (let i = 0; i < segments; i++) {
          const ca = Math.max(distances[i], swTrimStart);
          const cb = Math.min(distances[i + 1], swTrimEnd);
          if (cb - ca <= 1e-4) continue;

          const s0 = sampleAtDistance(ca);
          const s1 = sampleAtDistance(cb);

          const c0 = s0.pt.clone().addScaledVector(s0.norm, tacOffset);
          const c1 = s1.pt.clone().addScaledVector(s1.norm, tacOffset);
          const l0 = c0.clone().addScaledVector(s0.norm, -tacWidth * 0.5);
          const r0 = c0.clone().addScaledVector(s0.norm, tacWidth * 0.5);
          const l1 = c1.clone().addScaledVector(s1.norm, -tacWidth * 0.5);
          const r1 = c1.clone().addScaledVector(s1.norm, tacWidth * 0.5);

          const gy0 = resolveSurfaceY(c0.x, c0.z, s0.gy, s0.isBridge);
          const gy1 = resolveSurfaceY(c1.x, c1.z, s1.gy, s1.isBridge);

          const baseV = vertIdx;
          tacPositions.push(l0.x, gy0 + curbStep + 0.005, l0.z);
          tacPositions.push(r0.x, gy0 + curbStep + 0.005, r0.z);
          tacPositions.push(l1.x, gy1 + curbStep + 0.005, l1.z);
          tacPositions.push(r1.x, gy1 + curbStep + 0.005, r1.z);

          tacUvs.push(0, ca / 0.6, tacWidth / 0.45, ca / 0.6, 0, cb / 0.6, tacWidth / 0.45, cb / 0.6);

          tacIndices.push(baseV, baseV + 1, baseV + 2);
          tacIndices.push(baseV + 1, baseV + 3, baseV + 2);
          vertIdx += 4;
        }

        if (tacPositions.length === 0) return null;

        const tacGeom = new THREE.BufferGeometry();
        tacGeom.setAttribute('position', new THREE.Float32BufferAttribute(tacPositions, 3));
        tacGeom.setAttribute('uv', new THREE.Float32BufferAttribute(tacUvs, 2));
        tacGeom.setIndex(tacIndices);
        tacGeom.computeVertexNormals();

        const tacMesh = new THREE.Mesh(tacGeom, RoadGeometryBuilder.tactileMaterial!);
        tacMesh.receiveShadow = true;
        return tacMesh;
      };

      // Add sidewalks, curb bevels, and tactile strips on both sides
      [-1, 1].forEach((side) => {
        const sw = createSidewalkMesh(side);
        if (sw) group.add(sw);
        const curb = createCurbBevelMesh(side);
        if (curb) group.add(curb);
        const tac = createTactileStripMesh(side);
        if (tac) group.add(tac);
      });
    } else {
      // 3b. Bahu Pembatas Beton (#94A3B8) untuk jalan tanpa trotoar lebar
      const curbW = 0.22;
      const curbH = 0.16; // Standar elevasi 0.16m
      [-1, 1].forEach((side) => {
        const curbPositions: number[] = [];
        const curbUvs: number[] = [];
        const curbIndices: number[] = [];
        let vertIdx = 0;

        for (let i = 0; i < segments; i++) {
          const ca = Math.max(distances[i], swTrimStart);
          const cb = Math.min(distances[i + 1], swTrimEnd);
          if (cb - ca <= 1e-4) continue;

          const s0 = sampleAtDistance(ca);
          const s1 = sampleAtDistance(cb);

          const in0 = s0.pt.clone().addScaledVector(s0.norm, side * halfWidth);
          const out0 = s0.pt.clone().addScaledVector(s0.norm, side * (halfWidth + curbW));
          const in1 = s1.pt.clone().addScaledVector(s1.norm, side * halfWidth);
          const out1 = s1.pt.clone().addScaledVector(s1.norm, side * (halfWidth + curbW));

          const gyIn0 = resolveSurfaceY(in0.x, in0.z, s0.gy, s0.isBridge);
          const gyOut0 = resolveSurfaceY(out0.x, out0.z, s0.gy, s0.isBridge);
          const gyIn1 = resolveSurfaceY(in1.x, in1.z, s1.gy, s1.isBridge);
          const gyOut1 = resolveSurfaceY(out1.x, out1.z, s1.gy, s1.isBridge);

          const baseV = vertIdx;
          curbPositions.push(in0.x, gyIn0 + curbStep, in0.z);
          curbPositions.push(out0.x, gyOut0 + curbStep, out0.z);
          curbPositions.push(in1.x, gyIn1 + curbStep, in1.z);
          curbPositions.push(out1.x, gyOut1 + curbStep, out1.z);
          curbUvs.push(0, ca * 0.5, curbW, ca * 0.5, 0, cb * 0.5, curbW, cb * 0.5);

          curbIndices.push(baseV, baseV + 1, baseV + 2);
          curbIndices.push(baseV + 1, baseV + 3, baseV + 2);
          vertIdx += 4;
        }

        if (curbPositions.length > 0) {
          const curbGeom = new THREE.BufferGeometry();
          curbGeom.setAttribute('position', new THREE.Float32BufferAttribute(curbPositions, 3));
          curbGeom.setAttribute('uv', new THREE.Float32BufferAttribute(curbUvs, 2));
          curbGeom.setIndex(curbIndices);
          curbGeom.computeVertexNormals();

          const curbMesh = new THREE.Mesh(curbGeom, RoadGeometryBuilder.curbMaterial!);
          curbMesh.castShadow = false;
          curbMesh.receiveShadow = true;
          group.add(curbMesh);
        }
      });
    }

    // 3c. Roadside Retaining Embankment Skirts + Solid Sidewalk End-Cap Walls on hills/slopes
    // Eliminates hollow sidewalk underbellies ("trotoar terlihat kolongnya") along edges, junctions & termini.
    if (terrain) {
      const outerEdgeDist = halfWidth + (profile.sidewalkWidth > 0 ? profile.sidewalkWidth : 0.22);
      const skirtDepthBelowTerrain = 1.5;

      const pushRetainingQuad = (
        positionsOut: number[],
        uvsOut: number[],
        indicesOut: number[],
        vCountRef: { v: number },
        x0: number,
        z0: number,
        topY0: number,
        botY0: number,
        x1: number,
        z1: number,
        topY1: number,
        botY1: number,
        u0: number,
        u1: number
      ): void => {
        const baseV = vCountRef.v;
        positionsOut.push(x0, topY0, z0);
        positionsOut.push(x0, botY0, z0);
        positionsOut.push(x1, topY1, z1);
        positionsOut.push(x1, botY1, z1);
        uvsOut.push(
          u0,
          0,
          u0,
          Math.max(0.25, topY0 - botY0),
          u1,
          0,
          u1,
          Math.max(0.25, topY1 - botY1)
        );
        indicesOut.push(baseV, baseV + 1, baseV + 2);
        indicesOut.push(baseV + 1, baseV + 3, baseV + 2);
        vCountRef.v += 4;
      };

      [-1, 1].forEach((side) => {
        const embPositions: number[] = [];
        const embUvs: number[] = [];
        const embIndices: number[] = [];
        const vertRef = { v: 0 };

        let firstSpanSample: ReturnType<typeof sampleAtDistance> | null = null;
        let lastSpanSample: ReturnType<typeof sampleAtDistance> | null = null;

        for (let i = 0; i < segments; i++) {
          if (isBridgeSample[i] || isBridgeSample[i + 1]) continue;
          if (isElevatedEdge && (roadBaseY[i] - rawGroundY[i] >= 0.85 || roadBaseY[i + 1] - rawGroundY[i + 1] >= 0.85)) {
            continue;
          }
          const ca = Math.max(distances[i], swTrimStart);
          const cb = Math.min(distances[i + 1], swTrimEnd);
          if (cb - ca <= 1e-4) continue;

          const s0 = sampleAtDistance(ca);
          const s1 = sampleAtDistance(cb);
          if (!firstSpanSample) firstSpanSample = s0;
          lastSpanSample = s1;

          const out0 = s0.pt.clone().addScaledVector(s0.norm, side * outerEdgeDist);
          const out1 = s1.pt.clone().addScaledVector(s1.norm, side * outerEdgeDist);
          const gy0 = terrain.getHeightAt(out0.x, out0.z);
          const gy1 = terrain.getHeightAt(out1.x, out1.z);
          const topY0 = resolveSurfaceY(out0.x, out0.z, s0.gy, s0.isBridge) + curbStep;
          const topY1 = resolveSurfaceY(out1.x, out1.z, s1.gy, s1.isBridge) + curbStep;
          const botY0 = Math.min(gy0, topY0) - skirtDepthBelowTerrain;
          const botY1 = Math.min(gy1, topY1) - skirtDepthBelowTerrain;

          pushRetainingQuad(
            embPositions,
            embUvs,
            embIndices,
            vertRef,
            out0.x,
            out0.z,
            topY0,
            botY0,
            out1.x,
            out1.z,
            topY1,
            botY1,
            ca * 0.25,
            cb * 0.25
          );
        }

        // Solid cross-sectional end-cap retaining walls at start & end of every sidewalk span
        // so looking at a sidewalk terminus or junction corner NEVER exposes a hollow underbelly.
        const appendSidewalkEndCap = (sample: ReturnType<typeof sampleAtDistance> | null): void => {
          if (!sample || sample.isBridge) return;
          const inPt = sample.pt.clone().addScaledVector(sample.norm, side * halfWidth);
          const outPt = sample.pt.clone().addScaledVector(sample.norm, side * outerEdgeDist);
          const gyIn = terrain.getHeightAt(inPt.x, inPt.z);
          const gyOut = terrain.getHeightAt(outPt.x, outPt.z);
          const topIn = resolveSurfaceY(inPt.x, inPt.z, sample.gy, sample.isBridge) + curbStep;
          const topOut = resolveSurfaceY(outPt.x, outPt.z, sample.gy, sample.isBridge) + curbStep;
          const botIn = Math.min(gyIn, topIn) - skirtDepthBelowTerrain;
          const botOut = Math.min(gyOut, topOut) - skirtDepthBelowTerrain;
          const capWidth = Math.max(0.2, outerEdgeDist - halfWidth);
          pushRetainingQuad(
            embPositions,
            embUvs,
            embIndices,
            vertRef,
            inPt.x,
            inPt.z,
            topIn,
            botIn,
            outPt.x,
            outPt.z,
            topOut,
            botOut,
            0,
            capWidth * 0.25
          );
        };
        appendSidewalkEndCap(firstSpanSample);
        appendSidewalkEndCap(lastSpanSample);

        if (embPositions.length > 0) {
          const embGeom = new THREE.BufferGeometry();
          embGeom.setAttribute('position', new THREE.Float32BufferAttribute(embPositions, 3));
          embGeom.setAttribute('uv', new THREE.Float32BufferAttribute(embUvs, 2));
          embGeom.setIndex(embIndices);
          embGeom.computeVertexNormals();

          const embMesh = new THREE.Mesh(embGeom, RoadGeometryBuilder.embankmentMaterial!);
          embMesh.name = side === -1 ? 'RoadEmbankmentSkirt_Left' : 'RoadEmbankmentSkirt_Right';
          embMesh.receiveShadow = true;
          embMesh.castShadow = true;
          group.add(embMesh);
        }
      });

      // Seal dead-end carriageway termini (where no intersection or cul-de-sac caps the asphalt end)
      const capPositions: number[] = [];
      const capUvs: number[] = [];
      const capIndices: number[] = [];
      const capVertRef = { v: 0 };
      const appendCarriagewayEndCap = (dPos: number, isEndOpen: boolean): void => {
        if (!isEndOpen || isElevatedEdge) return;
        const s = sampleAtDistance(dPos);
        if (s.isBridge) return;
        const pL = s.pt.clone().addScaledVector(s.norm, -halfWidth);
        const pR = s.pt.clone().addScaledVector(s.norm, halfWidth);
        const topY = resolveSurfaceY(s.pt.x, s.pt.z, s.gy, false);
        const gyL = terrain.getHeightAt(pL.x, pL.z);
        const gyR = terrain.getHeightAt(pR.x, pR.z);
        pushRetainingQuad(
          capPositions,
          capUvs,
          capIndices,
          capVertRef,
          pL.x,
          pL.z,
          topY,
          Math.min(gyL, topY) - skirtDepthBelowTerrain,
          pR.x,
          pR.z,
          topY,
          Math.min(gyR, topY) - skirtDepthBelowTerrain,
          0,
          halfWidth * 0.5
        );
      };
      appendCarriagewayEndCap(0, startSwRadius <= 0);
      appendCarriagewayEndCap(totalArcLen, endSwRadius <= 0);
      if (capPositions.length > 0) {
        const capGeom = new THREE.BufferGeometry();
        capGeom.setAttribute('position', new THREE.Float32BufferAttribute(capPositions, 3));
        capGeom.setAttribute('uv', new THREE.Float32BufferAttribute(capUvs, 2));
        capGeom.setIndex(capIndices);
        capGeom.computeVertexNormals();
        const capMesh = new THREE.Mesh(capGeom, RoadGeometryBuilder.embankmentMaterial!);
        capMesh.name = 'RoadEmbankmentEndCap';
        capMesh.receiveShadow = true;
        group.add(capMesh);
      }
    }

    // 3d. Boulevard Central Planted Median (Arterial / Median Roads)
    if (hasMedianStrip && medianTrimEnd - medianTrimStart > 2.0) {
      const halfMedian = Math.min(profile.medianWidth, halfWidth * 0.45) * 0.5;
      const medianHeight = Math.max(0.16, profile.curbHeight || 0.16);
      const medTopPositions: number[] = [];
      const medTopUvs: number[] = [];
      const medTopIndices: number[] = [];
      const medCurbPositions: number[] = [];
      const medCurbUvs: number[] = [];
      const medCurbIndices: number[] = [];
      let mTopV = 0;
      let mCurbV = 0;

      let spanOpen = false;
      let capStartL = new THREE.Vector3();
      let capStartR = new THREE.Vector3();
      let capStartLy = 0;
      let capStartRy = 0;
      let capEndL = new THREE.Vector3();
      let capEndR = new THREE.Vector3();
      let capEndLy = 0;
      let capEndRy = 0;

      const flushMedianCaps = (): void => {
        if (!spanOpen) return;
        // Start end-cap facing backward (-tangent)
        medCurbPositions.push(capStartL.x, capStartLy, capStartL.z);
        medCurbPositions.push(capStartL.x, capStartLy + curbStep, capStartL.z);
        medCurbPositions.push(capStartR.x, capStartRy, capStartR.z);
        medCurbPositions.push(capStartR.x, capStartRy + curbStep, capStartR.z);
        medCurbUvs.push(0, 0, 0, curbStep, halfMedian * 2, 0, halfMedian * 2, curbStep);
        medCurbIndices.push(mCurbV, mCurbV + 2, mCurbV + 1);
        medCurbIndices.push(mCurbV + 1, mCurbV + 2, mCurbV + 3);
        mCurbV += 4;

        // End end-cap facing forward (+tangent)
        medCurbPositions.push(capEndL.x, capEndLy, capEndL.z);
        medCurbPositions.push(capEndL.x, capEndLy + curbStep, capEndL.z);
        medCurbPositions.push(capEndR.x, capEndRy, capEndR.z);
        medCurbPositions.push(capEndR.x, capEndRy + curbStep, capEndR.z);
        medCurbUvs.push(0, 0, 0, curbStep, halfMedian * 2, 0, halfMedian * 2, curbStep);
        medCurbIndices.push(mCurbV, mCurbV + 1, mCurbV + 2);
        medCurbIndices.push(mCurbV + 1, mCurbV + 3, mCurbV + 2);
        mCurbV += 4;

        spanOpen = false;
      };

      for (let i = 0; i < segments; i++) {
        if (isBridgeSample[i] || isBridgeSample[i + 1]) {
          flushMedianCaps();
          continue;
        }
        const ca = Math.max(distances[i], medianTrimStart);
        const cb = Math.min(distances[i + 1], medianTrimEnd);
        if (cb - ca <= 1e-4) continue;

        const s0 = sampleAtDistance(ca);
        const s1 = sampleAtDistance(cb);
        const l0 = s0.pt.clone().addScaledVector(s0.norm, -halfMedian);
        const r0 = s0.pt.clone().addScaledVector(s0.norm, halfMedian);
        const l1 = s1.pt.clone().addScaledVector(s1.norm, -halfMedian);
        const r1 = s1.pt.clone().addScaledVector(s1.norm, halfMedian);

        const ly0 = resolveSurfaceY(l0.x, l0.z, s0.gy, s0.isBridge);
        const ry0 = resolveSurfaceY(r0.x, r0.z, s0.gy, s0.isBridge);
        const ly1 = resolveSurfaceY(l1.x, l1.z, s1.gy, s1.isBridge);
        const ry1 = resolveSurfaceY(r1.x, r1.z, s1.gy, s1.isBridge);

        if (!spanOpen) {
          capStartL.copy(l0);
          capStartR.copy(r0);
          capStartLy = ly0;
          capStartRy = ry0;
          spanOpen = true;
        }
        capEndL.copy(l1);
        capEndR.copy(r1);
        capEndLy = ly1;
        capEndRy = ry1;

        // Top green turf plane
        medTopPositions.push(l0.x, ly0 + curbStep + 0.005, l0.z);
        medTopPositions.push(r0.x, ry0 + curbStep + 0.005, r0.z);
        medTopPositions.push(l1.x, ly1 + curbStep + 0.005, l1.z);
        medTopPositions.push(r1.x, ry1 + curbStep + 0.005, r1.z);
        medTopUvs.push(0, ca * 0.5, 1, ca * 0.5, 0, cb * 0.5, 1, cb * 0.5);
        medTopIndices.push(mTopV, mTopV + 1, mTopV + 2);
        medTopIndices.push(mTopV + 1, mTopV + 3, mTopV + 2);
        mTopV += 4;

        // Left & right median curb walls
        medCurbPositions.push(l0.x, ly0, l0.z);
        medCurbPositions.push(l0.x, ly0 + curbStep, l0.z);
        medCurbPositions.push(l1.x, ly1, l1.z);
        medCurbPositions.push(l1.x, ly1 + curbStep, l1.z);
        medCurbUvs.push(ca * 0.5, 0, ca * 0.5, curbStep, cb * 0.5, 0, cb * 0.5, curbStep);
        medCurbIndices.push(mCurbV, mCurbV + 1, mCurbV + 2);
        medCurbIndices.push(mCurbV + 1, mCurbV + 3, mCurbV + 2);
        mCurbV += 4;

        medCurbPositions.push(r0.x, ry0, r0.z);
        medCurbPositions.push(r0.x, ry0 + curbStep, r0.z);
        medCurbPositions.push(r1.x, ry1, r1.z);
        medCurbPositions.push(r1.x, ry1 + curbStep, r1.z);
        medCurbUvs.push(ca * 0.5, 0, ca * 0.5, curbStep, cb * 0.5, 0, cb * 0.5, curbStep);
        medCurbIndices.push(mCurbV, mCurbV + 2, mCurbV + 1);
        medCurbIndices.push(mCurbV + 1, mCurbV + 2, mCurbV + 3);
        mCurbV += 4;
      }
      flushMedianCaps();

      if (medCurbPositions.length > 0) {
        const medCurbGeom = new THREE.BufferGeometry();
        medCurbGeom.setAttribute('position', new THREE.Float32BufferAttribute(medCurbPositions, 3));
        medCurbGeom.setAttribute('uv', new THREE.Float32BufferAttribute(medCurbUvs, 2));
        medCurbGeom.setIndex(medCurbIndices);
        medCurbGeom.computeVertexNormals();
        const medCurbMesh = new THREE.Mesh(medCurbGeom, RoadGeometryBuilder.curbMaterial!);
        medCurbMesh.name = 'BoulevardMedianCurb';
        medCurbMesh.castShadow = false;
        medCurbMesh.receiveShadow = true;
        group.add(medCurbMesh);
      }

      if (medTopPositions.length > 0) {
        const medGrassMat = MaterialLibrary.getInstance().getMaterial('boulevard_median_grass', {
          color: 0x5aa449,
          roughness: 0.9,
          metalness: 0.02,
        });
        medGrassMat.side = THREE.DoubleSide;
        const medTopGeom = new THREE.BufferGeometry();
        medTopGeom.setAttribute('position', new THREE.Float32BufferAttribute(medTopPositions, 3));
        medTopGeom.setAttribute('uv', new THREE.Float32BufferAttribute(medTopUvs, 2));
        medTopGeom.setIndex(medTopIndices);
        medTopGeom.computeVertexNormals();
        const medTopMesh = new THREE.Mesh(medTopGeom, medGrassMat);
        medTopMesh.name = 'BoulevardMedianGrass';
        medTopMesh.receiveShadow = true;
        group.add(medTopMesh);
      }
    }

    // 4. Props: Street Lights, Trees, Planter Pits, Benches, and Bollards
    RoadPropPlacer.placeRoadProps({
      edge,
      profile,
      graph,
      group,
      points,
      normals,
      distances,
      effectiveGroundY: roadBaseY,
      isBridgeSample,
      segments,
      startRadius: startSwRadius,
      endRadius: endSwRadius,
      roadManager,
      terrain,
      sidewalkStepAboveAsphalt: curbStep
    });

    // 5. Automatic Bridge Deck, Open Architectural Railings & Riverbed Piers when crossing rivers/valleys (groundY < -0.20m)
    if (hasBridge) {
      const bridgeDeckGeom = new THREE.BufferGeometry();
      const bridgePositions: number[] = [];
      const bridgeUvs: number[] = [];
      const bridgeIndices: number[] = [];
      let bVertCount = 0;

      const totalBridgeHalfW = halfWidth + (profile.sidewalkWidth > 0 ? profile.sidewalkWidth : 0.22);
      const concreteMat = this.curbMaterial!;

      // 5a. 3D Box-Girder Concrete Bridge Deck Slab (cleanly segmented per bridge span, full UVs)
      let deckSpanOpen = false;
      for (let i = 0; i <= segments; i++) {
        if (!isBridgeSample[i] && !(i > 0 && isBridgeSample[i - 1]) && !(i < segments && isBridgeSample[i + 1])) {
          deckSpanOpen = false;
          continue;
        }
        const pt = points[i];
        const norm = normals[i];
        const dist = distances[i];
        const deckTopY = roadBaseY[i];
        const deckBottomY = roadBaseY[i] - 0.48;

        const leftOuter = pt.clone().addScaledVector(norm, -totalBridgeHalfW);
        const rightOuter = pt.clone().addScaledVector(norm, totalBridgeHalfW);

        // 4 vertices per cross-section: [leftTop, rightTop, leftBottom, rightBottom]
        bridgePositions.push(leftOuter.x, deckTopY, leftOuter.z);
        bridgePositions.push(rightOuter.x, deckTopY, rightOuter.z);
        bridgePositions.push(leftOuter.x, deckBottomY, leftOuter.z);
        bridgePositions.push(rightOuter.x, deckBottomY, rightOuter.z);
        bridgeUvs.push(0, dist * 0.25, 1, dist * 0.25, 0, dist * 0.25 + 0.2, 1, dist * 0.25 + 0.2);

        if (deckSpanOpen && bVertCount >= 4) {
          const pLT = bVertCount - 4;
          const pRT = bVertCount - 3;
          const pLB = bVertCount - 2;
          const pRB = bVertCount - 1;
          const cLT = bVertCount;
          const cRT = bVertCount + 1;
          const cLB = bVertCount + 2;
          const cRB = bVertCount + 3;

          // Bottom soffit face
          bridgeIndices.push(pLB, cLB, pRB);
          bridgeIndices.push(pRB, cLB, cRB);
          // Left concrete fascia wall
          bridgeIndices.push(pLT, pLB, cLT);
          bridgeIndices.push(pLB, cLB, cLT);
          // Right concrete fascia wall
          bridgeIndices.push(pRT, cRT, pRB);
          bridgeIndices.push(pRB, cRT, cRB);
        }
        deckSpanOpen = true;
        bVertCount += 4;
      }

      if (bridgePositions.length > 0) {
        bridgeDeckGeom.setAttribute('position', new THREE.Float32BufferAttribute(bridgePositions, 3));
        bridgeDeckGeom.setAttribute('uv', new THREE.Float32BufferAttribute(bridgeUvs, 2));
        bridgeDeckGeom.setIndex(bridgeIndices);
        bridgeDeckGeom.computeVertexNormals();
        const bridgeDeckMesh = new THREE.Mesh(bridgeDeckGeom, concreteMat);
        bridgeDeckMesh.name = 'BridgeDeck';
        bridgeDeckMesh.receiveShadow = true;
        bridgeDeckMesh.castShadow = true;
        group.add(bridgeDeckMesh);
      }

      // 5b. Open Modern Architectural Bridge Railings (0.30m concrete kerb + slender posts & top/mid rails to 1.00m)
      // Strictly trimmed to [swTrimStart, swTrimEnd] so railings NEVER invade intersections or zebra crosswalks.
      const curbLowH = 0.30;
      const curbLowThick = 0.22;
      const railMetalH = 1.00;
      const railMetalMat = MaterialLibrary.getInstance().getPooledStandardMaterial(
        'road_bridge_rail_metal_v10',
        () => {
          const m = new THREE.MeshStandardMaterial({
            color: 0x243b55, // Matte architectural Navy steel
            roughness: 0.45,
            metalness: 0.35,
            side: THREE.DoubleSide,
          });
          m.userData.isSharedMaterial = true;
          return m;
        }
      );

      const appendBoxSegment = (
        posArr: number[],
        uvArr: number[],
        idxArr: number[],
        vOffset: number,
        ax: number, ay: number, az: number,
        bx: number, by: number, bz: number,
        nx: number, nz: number,
        halfThick: number,
        halfHeight: number
      ): number => {
        // Build 4-face extruded rectangular bar from A to B
        const hX = nx * halfThick;
        const hZ = nz * halfThick;
        const pts = [
          [ax - hX, ay + halfHeight, az - hZ],
          [ax + hX, ay + halfHeight, az + hZ],
          [ax - hX, ay - halfHeight, az - hZ],
          [ax + hX, ay - halfHeight, az + hZ],
          [bx - hX, by + halfHeight, bz - hZ],
          [bx + hX, by + halfHeight, bz + hZ],
          [bx - hX, by - halfHeight, bz - hZ],
          [bx + hX, by - halfHeight, bz + hZ],
        ];
        const segLen = Math.hypot(bx - ax, bz - az) || 1;
        for (let k = 0; k < 8; k++) {
          posArr.push(pts[k][0], pts[k][1], pts[k][2]);
          uvArr.push(k >= 4 ? segLen : 0, (k % 2) * 0.2);
        }
        const b = vOffset;
        // Top, Outer, Inner, Bottom
        idxArr.push(b + 0, b + 1, b + 4, b + 1, b + 5, b + 4);
        idxArr.push(b + 1, b + 3, b + 5, b + 3, b + 7, b + 5);
        idxArr.push(b + 2, b + 0, b + 6, b + 0, b + 4, b + 6);
        idxArr.push(b + 3, b + 2, b + 7, b + 2, b + 6, b + 7);
        return vOffset + 8;
      };

      const appendVerticalPost = (
        posArr: number[],
        uvArr: number[],
        idxArr: number[],
        vOffset: number,
        px: number, yBot: number, yTop: number, pz: number,
        halfS: number
      ): number => {
        const pts = [
          [px - halfS, yBot, pz - halfS],
          [px + halfS, yBot, pz - halfS],
          [px + halfS, yBot, pz + halfS],
          [px - halfS, yBot, pz + halfS],
          [px - halfS, yTop, pz - halfS],
          [px + halfS, yTop, pz - halfS],
          [px + halfS, yTop, pz + halfS],
          [px - halfS, yTop, pz + halfS],
        ];
        for (let k = 0; k < 8; k++) {
          posArr.push(pts[k][0], pts[k][1], pts[k][2]);
          uvArr.push((k % 2) * 0.1, k >= 4 ? 0.7 : 0);
        }
        const b = vOffset;
        idxArr.push(b + 0, b + 1, b + 5, b + 0, b + 5, b + 4);
        idxArr.push(b + 1, b + 2, b + 6, b + 1, b + 6, b + 5);
        idxArr.push(b + 2, b + 3, b + 7, b + 2, b + 7, b + 6);
        idxArr.push(b + 3, b + 0, b + 4, b + 3, b + 4, b + 7);
        idxArr.push(b + 4, b + 5, b + 6, b + 4, b + 6, b + 7);
        return vOffset + 8;
      };

      [-1, 1].forEach((side) => {
        const kerbPositions: number[] = [];
        const kerbUvs: number[] = [];
        const kerbIndices: number[] = [];
        let kVertCount = 0;
        let railSpanOpen = false;

        const metalPositions: number[] = [];
        const metalUvs: number[] = [];
        const metalIndices: number[] = [];
        let mVertCount = 0;

        let prevSample: {
          center: THREE.Vector3;
          norm: THREE.Vector3;
          baseRailY: number;
          dist: number;
        } | null = null;
        let lastPostDist = -999;

        for (let i = 0; i <= segments; i++) {
          const d = distances[i];
          const inBridge =
            isBridgeSample[i] ||
            (i > 0 && isBridgeSample[i - 1]) ||
            (i < segments && isBridgeSample[i + 1]);
          if (!inBridge || d < swTrimStart || d > swTrimEnd) {
            railSpanOpen = false;
            prevSample = null;
            continue;
          }

          const pt = points[i];
          const norm = normals[i];
          const baseRailY = roadBaseY[i] + curbStep;
          const topKerbY = baseRailY + curbLowH;
          const railOffset = side * totalBridgeHalfW;

          const innerR = pt.clone().addScaledVector(norm, railOffset - side * curbLowThick);
          const outerR = pt.clone().addScaledVector(norm, railOffset);

          kerbPositions.push(innerR.x, topKerbY, innerR.z);
          kerbPositions.push(outerR.x, topKerbY, outerR.z);
          kerbPositions.push(innerR.x, baseRailY, innerR.z);
          kerbPositions.push(outerR.x, baseRailY, outerR.z);
          kerbUvs.push(d * 0.5, curbLowH, d * 0.5, 0, d * 0.5, 0, d * 0.5, curbLowH);

          if (railSpanOpen && kVertCount >= 4) {
            const v0 = kVertCount - 4;
            const v1 = kVertCount - 3;
            const v2 = kVertCount - 2;
            const v3 = kVertCount - 1;
            const c0 = kVertCount;
            const c1 = kVertCount + 1;
            const c2 = kVertCount + 2;
            const c3 = kVertCount + 3;
            kerbIndices.push(v0, v1, c0, v1, c1, c0);
            kerbIndices.push(v1, v3, c1, v3, c3, c1);
            kerbIndices.push(v2, v0, c2, v0, c0, c2);
          }

          const railCenter = pt.clone().addScaledVector(norm, railOffset - side * (curbLowThick * 0.5));
          if (d - lastPostDist >= 2.4 || !prevSample) {
            mVertCount = appendVerticalPost(
              metalPositions,
              metalUvs,
              metalIndices,
              mVertCount,
              railCenter.x,
              baseRailY + curbLowH,
              baseRailY + railMetalH,
              railCenter.z,
              0.032
            );
            lastPostDist = d;
          }

          if (prevSample) {
            // Top handrail (+1.00m) and mid safety rail (+0.65m)
            mVertCount = appendBoxSegment(
              metalPositions,
              metalUvs,
              metalIndices,
              mVertCount,
              prevSample.center.x, prevSample.baseRailY + railMetalH - 0.025, prevSample.center.z,
              railCenter.x, baseRailY + railMetalH - 0.025, railCenter.z,
              norm.x, norm.z,
              0.034,
              0.028
            );
            mVertCount = appendBoxSegment(
              metalPositions,
              metalUvs,
              metalIndices,
              mVertCount,
              prevSample.center.x, prevSample.baseRailY + 0.65, prevSample.center.z,
              railCenter.x, baseRailY + 0.65, railCenter.z,
              norm.x, norm.z,
              0.022,
              0.020
            );
          }

          prevSample = { center: railCenter, norm: norm.clone(), baseRailY, dist: d };
          railSpanOpen = true;
          kVertCount += 4;
        }

        if (kerbPositions.length > 0) {
          const kerbGeom = new THREE.BufferGeometry();
          kerbGeom.setAttribute('position', new THREE.Float32BufferAttribute(kerbPositions, 3));
          kerbGeom.setAttribute('uv', new THREE.Float32BufferAttribute(kerbUvs, 2));
          kerbGeom.setIndex(kerbIndices);
          kerbGeom.computeVertexNormals();
          const railMesh = new THREE.Mesh(kerbGeom, concreteMat);
          railMesh.name = side === -1 ? 'BridgeParapetRailing_Left' : 'BridgeParapetRailing_Right';
          railMesh.castShadow = true;
          railMesh.receiveShadow = true;

          if (metalPositions.length > 0) {
            const metalGeom = new THREE.BufferGeometry();
            metalGeom.setAttribute('position', new THREE.Float32BufferAttribute(metalPositions, 3));
            metalGeom.setAttribute('uv', new THREE.Float32BufferAttribute(metalUvs, 2));
            metalGeom.setIndex(metalIndices);
            metalGeom.computeVertexNormals();
            const metalMesh = new THREE.Mesh(metalGeom, railMetalMat);
            metalMesh.name = side === -1 ? 'BridgeParapetRailingMetal_Left' : 'BridgeParapetRailingMetal_Right';
            metalMesh.castShadow = true;
            metalMesh.receiveShadow = true;
            railMesh.add(metalMesh);
          }

          group.add(railMesh);
        }
      });

      // 5c. Vertical Concrete Support Piers descending down to riverbed
      const pierInterval = Math.max(2, Math.floor(segments / 4));
      let pierIdx = 0;
      for (let i = 1; i < segments; i++) {
        if (isBridgeSample[i] && (i % pierInterval === 0 || i === Math.floor(segments / 2))) {
          const pt = points[i];
          const norm = normals[i];
          const deckBottomY = roadBaseY[i] - 0.46;
          const bedY = rawGroundY[i];
          const pierH = Math.max(0.6, deckBottomY - bedY);
          const pierRadius = Math.min(0.65, Math.max(0.32, totalBridgeHalfW * 0.14));

          const lateralOffsets = totalBridgeHalfW >= 6.5 ? [-totalBridgeHalfW * 0.52, totalBridgeHalfW * 0.52] : [0];
          for (const latOff of lateralOffsets) {
            const pierPos = pt.clone().addScaledVector(norm, latOff);
            const pierGeom = new THREE.CylinderGeometry(pierRadius, pierRadius * 1.18, pierH, 16);
            const pierMesh = new THREE.Mesh(pierGeom, concreteMat);
            pierMesh.name = `BridgePier_${pierIdx++}`;
            pierMesh.position.set(pierPos.x, bedY + pierH * 0.5, pierPos.z);
            pierMesh.castShadow = true;
            pierMesh.receiveShadow = true;
            group.add(pierMesh);
          }
        }
      }

      // 5d. Automatic Long-Span Arch / Cable-Stayed Superstructure for Wide Rivers & Island Straits
      let maxBridgeSpanM = 0;
      let detectedLongSpanType: LongSpanBridgeType = 'standard';
      let runStart = -1;
      for (let i = 0; i <= segments; i++) {
        const inSpan = i < segments && isBridgeSample[i];
        if (inSpan && runStart < 0) {
          runStart = i;
        } else if ((!inSpan || i === segments) && runStart >= 0) {
          const runEnd = Math.min(segments, i);
          const spanLen = Math.max(0, (distances[runEnd] ?? 0) - (distances[runStart] ?? 0));
          if (spanLen > maxBridgeSpanM) maxBridgeSpanM = spanLen;
          const spanKind = classifyLongSpanBridgeType(spanLen);

          if (spanKind === 'arch') {
            const lsMats = this.getLongSpanBridgeMaterials();
            if (detectedLongSpanType === 'standard') detectedLongSpanType = 'arch';
            const archGroup = new THREE.Group();
            archGroup.name = `LongSpanArchBridge_${runStart}`;
            const archHeight = THREE.MathUtils.clamp(spanLen * 0.20, 6.5, 15.0);
            const archSamples = Math.max(10, Math.min(24, runEnd - runStart + 2));

            for (const side of [-1, 1] as const) {
              const ribPts: THREE.Vector3[] = [];
              for (let s = 0; s <= archSamples; s++) {
                const u = s / archSamples;
                const distAt = THREE.MathUtils.lerp(distances[runStart], distances[runEnd], u);
                const samp = sampleAtDistance(distAt);
                const deckY = Math.max(0.28, samp.gy) + 0.15;
                const rise = Math.sin(u * Math.PI) * archHeight;
                const p = samp.pt.clone().addScaledVector(samp.norm, side * (totalBridgeHalfW - 0.15));
                p.y = deckY + rise;
                ribPts.push(p);

                // Vertical suspender hanger cables every other step
                if (s > 0 && s < archSamples && s % 2 === 0 && rise > 1.2) {
                  const hangerGeo = new THREE.CylinderGeometry(0.06, 0.06, rise, 6);
                  const hanger = new THREE.Mesh(hangerGeo, lsMats.cable);
                  hanger.position.set(p.x, deckY + rise * 0.5, p.z);
                  archGroup.add(hanger);
                }
              }
              const curve = new THREE.CatmullRomCurve3(ribPts);
              const ribGeo = new THREE.TubeGeometry(curve, archSamples * 2, 0.38, 8, false);
              const ribMesh = new THREE.Mesh(ribGeo, lsMats.archRib);
              ribMesh.name = side === -1 ? 'ArchRib_Left' : 'ArchRib_Right';
              archGroup.add(ribMesh);
            }

            // Transverse overhead bracing struts connecting left & right arch ribs
            for (const uBrace of [0.3, 0.5, 0.7]) {
              const distAt = THREE.MathUtils.lerp(distances[runStart], distances[runEnd], uBrace);
              const samp = sampleAtDistance(distAt);
              const rise = Math.sin(uBrace * Math.PI) * archHeight;
              const yBrace = Math.max(0.28, samp.gy) + 0.15 + rise;
              const pL = samp.pt.clone().addScaledVector(samp.norm, -(totalBridgeHalfW - 0.15));
              const pR = samp.pt.clone().addScaledVector(samp.norm, totalBridgeHalfW - 0.15);
              const strutLen = pL.distanceTo(pR);
              const strutGeo = new THREE.BoxGeometry(strutLen, 0.36, 0.36);
              const strut = new THREE.Mesh(strutGeo, lsMats.pylonAccent);
              strut.position.set(samp.pt.x, yBrace, samp.pt.z);
              strut.rotation.y = Math.atan2(-(pR.z - pL.z), pR.x - pL.x);
              archGroup.add(strut);
            }
            group.add(archGroup);
          } else if (spanKind === 'cable_stayed') {
            const lsMats = this.getLongSpanBridgeMaterials();
            detectedLongSpanType = 'cable_stayed';
            const csGroup = new THREE.Group();
            csGroup.name = `LongSpanCableStayedBridge_${runStart}`;
            const pylonH = THREE.MathUtils.clamp(spanLen * 0.28, 16.0, 38.0);
            const towerFractions = [0.28, 0.72];

            for (let ti = 0; ti < towerFractions.length; ti++) {
              const uTower = towerFractions[ti];
              const dTower = THREE.MathUtils.lerp(distances[runStart], distances[runEnd], uTower);
              const sampT = sampleAtDistance(dTower);
              const deckY = Math.max(0.28, sampT.gy);
              const towerOffset = totalBridgeHalfW + 0.35;

              const pLeftBase = sampT.pt.clone().addScaledVector(sampT.norm, -towerOffset);
              const pRightBase = sampT.pt.clone().addScaledVector(sampT.norm, towerOffset);
              const crossSpan = pLeftBase.distanceTo(pRightBase);
              const yawAngle = Math.atan2(-(pRightBase.z - pLeftBase.z), pRightBase.x - pLeftBase.x);

              // Twin H-frame concrete/steel pylon legs (aligned to bridge deck yaw) + upper crossbeams
              for (const basePt of [pLeftBase, pRightBase]) {
                const leg = new THREE.Mesh(new THREE.BoxGeometry(1.15, pylonH + 4.0, 1.45), lsMats.pylonAccent);
                leg.name = `CableStayedPylonLeg_${ti}`;
                leg.position.set(basePt.x, deckY + pylonH * 0.5 - 1.5, basePt.z);
                leg.rotation.y = yawAngle;
                csGroup.add(leg);

                // Warm Crimson Pink aviation crown beacon atop pylon
                const beacon = new THREE.Mesh(new THREE.SphereGeometry(0.32, 8, 6), lsMats.beacon);
                beacon.position.set(basePt.x, deckY + pylonH + 0.75, basePt.z);
                csGroup.add(beacon);
              }

              for (const yFrac of [0.55, 0.88]) {
                const crossBeam = new THREE.Mesh(new THREE.BoxGeometry(crossSpan, 0.95, 0.95), lsMats.archRib);
                crossBeam.position.set(sampT.pt.x, deckY + pylonH * yFrac, sampT.pt.z);
                crossBeam.rotation.y = yawAngle;
                csGroup.add(crossBeam);
              }

              // Fanned stay cables anchoring pylon head to bridge deck along both directions
              const cableOffsets = [-0.22, -0.15, -0.09, 0.09, 0.15, 0.22];
              for (let ci = 0; ci < cableOffsets.length; ci++) {
                const uAnchor = THREE.MathUtils.clamp(uTower + cableOffsets[ci], 0.04, 0.96);
                const dAnchor = THREE.MathUtils.lerp(distances[runStart], distances[runEnd], uAnchor);
                const sampA = sampleAtDistance(dAnchor);
                const anchorDeckY = Math.max(0.28, sampA.gy) + 0.2;
                const topFrac = 0.92 - (ci % 3) * 0.07;

                for (const side of [-1, 1] as const) {
                  const topPt = sampT.pt.clone().addScaledVector(sampT.norm, side * towerOffset);
                  topPt.y = deckY + pylonH * topFrac;
                  const botPt = sampA.pt.clone().addScaledVector(sampA.norm, side * (totalBridgeHalfW - 0.15));
                  botPt.y = anchorDeckY;
                  const cLen = topPt.distanceTo(botPt);
                  if (cLen < 1.0) continue;
                  const cGeo = new THREE.CylinderGeometry(0.055, 0.055, cLen, 5);
                  const cMesh = new THREE.Mesh(cGeo, lsMats.cable);
                  cMesh.name = `StayCable_${ti}_${ci}`;
                  cMesh.position.copy(topPt).add(botPt).multiplyScalar(0.5);
                  const cDir = new THREE.Vector3().subVectors(botPt, topPt).normalize();
                  cMesh.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), cDir);
                  csGroup.add(cMesh);
                }
              }
            }
            group.add(csGroup);
          }

          runStart = -1;
        }
      }
      group.userData.longSpanBridgeType = detectedLongSpanType;
      group.userData.maxBridgeSpanM = Math.round(maxBridgeSpanM);
    }

    // 5e. Multi-Level Flyover Viaduct Superstructure (Beveled Box-Girder, Jersey Parapets, Straddle-Bent Piers & Auto Cable-Stayed >70m)
    if (isElevatedEdge) {
      const viaductHalfW = halfWidth + (profile.sidewalkWidth > 0 ? profile.sidewalkWidth : 0.28);
      const concreteMat = this.curbMaterial!;
      if (!this.flyoverRailMaterial) {
        this.flyoverRailMaterial = new THREE.MeshStandardMaterial({
          color: 0x0a2e5b, // Nusantara Navy safety top rail
          roughness: 0.45,
          metalness: 0.35,
          side: THREE.DoubleSide,
        });
        this.flyoverRailMaterial.userData.isSharedMaterial = true;
      }
      const railMetalMat = this.flyoverRailMaterial;

      const appendBoxSegmentLocal = (
        posArr: number[],
        uvArr: number[],
        idxArr: number[],
        vOffset: number,
        ax: number, ay: number, az: number,
        bx: number, by: number, bz: number,
        nx: number, nz: number,
        halfThick: number,
        halfHeight: number
      ): number => {
        const hX = nx * halfThick;
        const hZ = nz * halfThick;
        const pts = [
          [ax - hX, ay + halfHeight, az - hZ],
          [ax + hX, ay + halfHeight, az + hZ],
          [ax - hX, ay - halfHeight, az - hZ],
          [ax + hX, ay - halfHeight, az + hZ],
          [bx - hX, by + halfHeight, bz - hZ],
          [bx + hX, by + halfHeight, bz + hZ],
          [bx - hX, by - halfHeight, bz - hZ],
          [bx + hX, by - halfHeight, bz + hZ],
        ];
        const segLen = Math.hypot(bx - ax, bz - az) || 1;
        for (let k = 0; k < 8; k++) {
          posArr.push(pts[k][0], pts[k][1], pts[k][2]);
          uvArr.push(k >= 4 ? segLen : 0, (k % 2) * 0.2);
        }
        const b = vOffset;
        idxArr.push(b + 0, b + 1, b + 4, b + 1, b + 5, b + 4);
        idxArr.push(b + 1, b + 3, b + 5, b + 3, b + 7, b + 5);
        idxArr.push(b + 2, b + 0, b + 6, b + 0, b + 4, b + 6);
        idxArr.push(b + 3, b + 2, b + 7, b + 2, b + 6, b + 7);
        return vOffset + 8;
      };

      const appendVerticalPostLocal = (
        posArr: number[],
        uvArr: number[],
        idxArr: number[],
        vOffset: number,
        px: number, yBot: number, yTop: number, pz: number,
        halfS: number
      ): number => {
        const pts = [
          [px - halfS, yBot, pz - halfS],
          [px + halfS, yBot, pz - halfS],
          [px + halfS, yBot, pz + halfS],
          [px - halfS, yBot, pz + halfS],
          [px - halfS, yTop, pz - halfS],
          [px + halfS, yTop, pz - halfS],
          [px + halfS, yTop, pz + halfS],
          [px - halfS, yTop, pz + halfS],
        ];
        for (let k = 0; k < 8; k++) {
          posArr.push(pts[k][0], pts[k][1], pts[k][2]);
          uvArr.push((k % 2) * 0.1, k >= 4 ? 0.7 : 0);
        }
        const b = vOffset;
        idxArr.push(b + 0, b + 1, b + 5, b + 0, b + 5, b + 4);
        idxArr.push(b + 1, b + 2, b + 6, b + 1, b + 6, b + 5);
        idxArr.push(b + 2, b + 3, b + 7, b + 2, b + 7, b + 6);
        idxArr.push(b + 3, b + 0, b + 4, b + 3, b + 4, b + 7);
        idxArr.push(b + 4, b + 5, b + 6, b + 4, b + 6, b + 7);
        return vOffset + 8;
      };

      // 5e-1. Multi-step Beveled Concrete Box-Girder Viaduct Deck (fascia lip + angled soffit haunch + end-cap diaphragms)
      const deckPos: number[] = [];
      const deckUvs: number[] = [];
      const deckIdx: number[] = [];
      let dvCount = 0;
      let spanOpen = false;
      const spineHalfW = viaductHalfW * 0.62;

      const pushBoxEndCap = (baseIdx: number, isStartCap: boolean): void => {
        if (isStartCap) {
          deckIdx.push(
            baseIdx + 0, baseIdx + 1, baseIdx + 5,
            baseIdx + 1, baseIdx + 4, baseIdx + 5,
            baseIdx + 1, baseIdx + 2, baseIdx + 4,
            baseIdx + 2, baseIdx + 3, baseIdx + 4
          );
        } else {
          deckIdx.push(
            baseIdx + 0, baseIdx + 5, baseIdx + 1,
            baseIdx + 1, baseIdx + 5, baseIdx + 4,
            baseIdx + 1, baseIdx + 4, baseIdx + 2,
            baseIdx + 2, baseIdx + 4, baseIdx + 3
          );
        }
      };

      for (let i = 0; i <= segments; i++) {
        const clearance = roadBaseY[i] - rawGroundY[i];
        if (clearance < 0.35) {
          if (spanOpen && dvCount >= 6) {
            pushBoxEndCap(dvCount - 6, false);
          }
          spanOpen = false;
          continue;
        }
        const pt = points[i];
        const norm = normals[i];
        const dist = distances[i];
        const deckTopY = roadBaseY[i] - 0.02;
        const deckDepth = THREE.MathUtils.clamp(clearance * 0.32, 0.42, 0.95);
        const fasciaLip = Math.min(0.22, deckDepth * 0.45);
        const lipY = deckTopY - fasciaLip;
        const deckBotY = deckTopY - deckDepth;

        const lTop = pt.clone().addScaledVector(norm, -viaductHalfW);
        const lLip = lTop;
        const lSpine = pt.clone().addScaledVector(norm, -spineHalfW);
        const rSpine = pt.clone().addScaledVector(norm, spineHalfW);
        const rLip = pt.clone().addScaledVector(norm, viaductHalfW);
        const rTop = rLip;

        deckPos.push(
          lTop.x, deckTopY, lTop.z,
          lLip.x, lipY, lLip.z,
          lSpine.x, deckBotY, lSpine.z,
          rSpine.x, deckBotY, rSpine.z,
          rLip.x, lipY, rLip.z,
          rTop.x, deckTopY, rTop.z
        );
        const vCoord = dist * 0.25;
        deckUvs.push(
          0.0, vCoord,
          0.06, vCoord,
          0.22, vCoord,
          0.78, vCoord,
          0.94, vCoord,
          1.0, vCoord
        );

        if (!spanOpen) {
          pushBoxEndCap(dvCount, true);
        } else if (dvCount >= 6) {
          const pv = dvCount - 6;
          const cv = dvCount;
          for (let k = 0; k < 5; k++) {
            deckIdx.push(pv + k, cv + k, pv + k + 1, pv + k + 1, cv + k, cv + k + 1);
          }
        }
        spanOpen = true;
        dvCount += 6;
      }
      if (spanOpen && dvCount >= 6) {
        pushBoxEndCap(dvCount - 6, false);
      }

      if (deckPos.length > 0) {
        const deckGeo = new THREE.BufferGeometry();
        deckGeo.setAttribute('position', new THREE.Float32BufferAttribute(deckPos, 3));
        deckGeo.setAttribute('uv', new THREE.Float32BufferAttribute(deckUvs, 2));
        deckGeo.setIndex(deckIdx);
        deckGeo.computeVertexNormals();
        const deckMesh = new THREE.Mesh(deckGeo, concreteMat);
        deckMesh.name = 'FlyoverViaductDeck';
        deckMesh.castShadow = true;
        deckMesh.receiveShadow = true;
        group.add(deckMesh);
      }

      // 5e-2. Solid Concrete Jersey Parapets (0.68m, beveled inner batter, full UVs) & Steel Guardrail Posts + Dual Rails (+1.06m & +0.86m)
      for (const side of [-1, 1] as const) {
        const barPos: number[] = [];
        const barUvs: number[] = [];
        const barIdx: number[] = [];
        let bv = 0;
        let gOpen = false;

        const metalPos: number[] = [];
        const metalUvs: number[] = [];
        const metalIdx: number[] = [];
        let mv = 0;

        const parapetH = 0.68;
        const parapetBaseThick = 0.26;
        const parapetKneeThick = 0.22;
        const parapetTopThick = 0.16;
        const parapetKneeH = 0.20;
        const topRailH = 1.06;
        const midRailH = 0.86;

        let prevRailSample: { center: THREE.Vector3; norm: THREE.Vector3; baseY: number } | null = null;
        let lastPostDist = -999;

        const pushParapetCap = (baseIdx: number, isStartCap: boolean): void => {
          // 5 vertices: 0=inBot, 1=inKnee, 2=inTop, 3=outTop, 4=outBot
          const flip = (side === -1) !== isStartCap;
          if (!flip) {
            barIdx.push(
              baseIdx + 0, baseIdx + 1, baseIdx + 4,
              baseIdx + 1, baseIdx + 2, baseIdx + 3,
              baseIdx + 1, baseIdx + 3, baseIdx + 4
            );
          } else {
            barIdx.push(
              baseIdx + 0, baseIdx + 4, baseIdx + 1,
              baseIdx + 1, baseIdx + 3, baseIdx + 2,
              baseIdx + 1, baseIdx + 4, baseIdx + 3
            );
          }
        };

        for (let i = 0; i <= segments; i++) {
          const d = distances[i];
          const clearance = roadBaseY[i] - rawGroundY[i];
          if (clearance < 0.28 || d < swTrimStart || d > swTrimEnd) {
            if (gOpen && bv >= 5) {
              pushParapetCap(bv - 5, false);
            }
            gOpen = false;
            prevRailSample = null;
            continue;
          }
          const pt = points[i];
          const norm = normals[i];
          const baseY = roadBaseY[i] + (profile.sidewalkWidth > 0 ? curbStep : 0.02);
          const outerOff = side * viaductHalfW;

          const pInBot = pt.clone().addScaledVector(norm, outerOff - side * parapetBaseThick);
          const pInKnee = pt.clone().addScaledVector(norm, outerOff - side * parapetKneeThick);
          const pInTop = pt.clone().addScaledVector(norm, outerOff - side * parapetTopThick);
          const pOut = pt.clone().addScaledVector(norm, outerOff);

          barPos.push(
            pInBot.x, baseY, pInBot.z,
            pInKnee.x, baseY + parapetKneeH, pInKnee.z,
            pInTop.x, baseY + parapetH, pInTop.z,
            pOut.x, baseY + parapetH, pOut.z,
            pOut.x, baseY, pOut.z
          );
          const uDist = d * 0.5;
          barUvs.push(
            uDist, 0.0,
            uDist, parapetKneeH,
            uDist, parapetH,
            uDist, parapetH + 0.16,
            uDist, parapetH + 0.84
          );

          if (!gOpen) {
            pushParapetCap(bv, true);
          } else if (bv >= 5) {
            const pv = bv - 5;
            const cv = bv;
            for (let k = 0; k < 4; k++) {
              if (side === 1) {
                barIdx.push(pv + k, cv + k, pv + k + 1, pv + k + 1, cv + k, cv + k + 1);
              } else {
                barIdx.push(pv + k, pv + k + 1, cv + k, pv + k + 1, cv + k + 1, cv + k);
              }
            }
          }
          bv += 5;
          gOpen = true;

          // Steel posts (~2.4m interval) + top (+1.06m) & mid (+0.86m) safety rails seated atop Jersey parapet
          const railCenter = pt.clone().addScaledVector(norm, outerOff - side * (parapetTopThick * 0.5));
          if (d - lastPostDist >= 2.4 || !prevRailSample) {
            mv = appendVerticalPostLocal(
              metalPos,
              metalUvs,
              metalIdx,
              mv,
              railCenter.x,
              baseY + parapetH,
              baseY + topRailH + 0.02,
              railCenter.z,
              0.032
            );
            lastPostDist = d;
          }
          if (prevRailSample) {
            mv = appendBoxSegmentLocal(
              metalPos,
              metalUvs,
              metalIdx,
              mv,
              prevRailSample.center.x, prevRailSample.baseY + topRailH, prevRailSample.center.z,
              railCenter.x, baseY + topRailH, railCenter.z,
              norm.x, norm.z,
              0.036,
              0.028
            );
            mv = appendBoxSegmentLocal(
              metalPos,
              metalUvs,
              metalIdx,
              mv,
              prevRailSample.center.x, prevRailSample.baseY + midRailH, prevRailSample.center.z,
              railCenter.x, baseY + midRailH, railCenter.z,
              norm.x, norm.z,
              0.024,
              0.020
            );
          }
          prevRailSample = { center: railCenter, norm: norm.clone(), baseY };
        }
        if (gOpen && bv >= 5) {
          pushParapetCap(bv - 5, false);
        }

        if (barPos.length > 0) {
          const bGeo = new THREE.BufferGeometry();
          bGeo.setAttribute('position', new THREE.Float32BufferAttribute(barPos, 3));
          bGeo.setAttribute('uv', new THREE.Float32BufferAttribute(barUvs, 2));
          bGeo.setIndex(barIdx);
          bGeo.computeVertexNormals();
          const bMesh = new THREE.Mesh(bGeo, concreteMat);
          bMesh.name = side === -1 ? 'FlyoverGuardrail_Left' : 'FlyoverGuardrail_Right';
          bMesh.castShadow = true;
          bMesh.receiveShadow = true;
          group.add(bMesh);
        }
        if (metalPos.length > 0) {
          const rGeo = new THREE.BufferGeometry();
          rGeo.setAttribute('position', new THREE.Float32BufferAttribute(metalPos, 3));
          rGeo.setAttribute('uv', new THREE.Float32BufferAttribute(metalUvs, 2));
          rGeo.setIndex(metalIdx);
          rGeo.computeVertexNormals();
          const rMesh = new THREE.Mesh(rGeo, railMetalMat);
          rMesh.name = side === -1 ? 'FlyoverGuardrailSteel_Left' : 'FlyoverGuardrailSteel_Right';
          rMesh.castShadow = true;
          group.add(rMesh);
        }
      }

      // Helper for exact terrain-grounded footing Y (never centerline rawGroundY)
      const getTerrainFootY = (wx: number, wz: number): number =>
        (terrain ? terrain.getHeightAt(wx, wz) : 0) - 0.65;

      const isLowerRoadBlocked = (wx: number, wz: number, rad: number, elevVal: number): boolean =>
        RoadGeometryBuilder.checkPierFootprintOnLowerRoad(
          roadManager,
          graph,
          wx,
          wz,
          rad,
          elevVal,
          edge.id
        );

      const flyoverPiers: Array<{ x: number; z: number; radius: number; isStraddleBent: boolean }> = [];
      const minValidPierDist = Math.max(4.0, swTrimStart + 2.0);
      const maxValidPierDist = totalArcLen - Math.max(4.0, endSwRadius > 0 ? endSwRadius + 2.0 : 4.0);

      // Helper to resolve a clear Straddle-Bent Portal span (leftSpan, rightSpan) along deck normal & ±4m station shift
      const findClearPortalStation = (
        baseDist: number,
        legRadius: number,
        minSpan: number,
        allowStationShift: boolean
      ): {
        dist: number;
        samp: ReturnType<typeof sampleAtDistance>;
        elevAt: number;
        deckBotY: number;
        leftSpan: number;
        rightSpan: number;
      } | null => {
        const shifts = allowStationShift ? [0, 2.0, -2.0, 4.0, -4.0, 6.0, -6.0, 8.0, -8.0, 10.0, -10.0] : [0];
        for (const shift of shifts) {
          const candDist = baseDist + shift;
          if (candDist < minValidPierDist || candDist > maxValidPierDist) continue;
          const s = sampleAtDistance(candDist);
          const u = candDist / totalArcLen;
          const smoothU = u * u * (3 - 2 * u);
          const elevAt = startElevOffset + (endElevOffset - startElevOffset) * smoothU;
          const idxNear = Math.min(segments, Math.max(0, Math.round(u * segments)));
          const localClearance = Math.max(elevAt, s.gy - rawGroundY[idxNear]);
          if (localClearance < 1.55) continue;
          const deckDepth = THREE.MathUtils.clamp(localClearance * 0.32, 0.42, 0.95);
          const deckBotY = s.gy - deckDepth;

          // First try symmetric expansion up to 28m
          for (let span = minSpan; span <= 28.0; span += 1.0) {
            const xL = s.pt.x - s.norm.x * span;
            const zL = s.pt.z - s.norm.z * span;
            const xR = s.pt.x + s.norm.x * span;
            const zR = s.pt.z + s.norm.z * span;
            if (
              !isLowerRoadBlocked(xL, zL, legRadius + 0.55, elevAt) &&
              !isLowerRoadBlocked(xR, zR, legRadius + 0.55, elevAt)
            ) {
              return { dist: candDist, samp: s, elevAt, deckBotY, leftSpan: span, rightSpan: span };
            }
          }
          // Fallback: independent left & right span expansion up to 28m
          let foundL = -1;
          let foundR = -1;
          for (let span = minSpan; span <= 28.0; span += 1.0) {
            if (foundL < 0) {
              const xL = s.pt.x - s.norm.x * span;
              const zL = s.pt.z - s.norm.z * span;
              if (!isLowerRoadBlocked(xL, zL, legRadius + 0.55, elevAt)) foundL = span;
            }
            if (foundR < 0) {
              const xR = s.pt.x + s.norm.x * span;
              const zR = s.pt.z + s.norm.z * span;
              if (!isLowerRoadBlocked(xR, zR, legRadius + 0.55, elevAt)) foundR = span;
            }
            if (foundL > 0 && foundR > 0) {
              return { dist: candDist, samp: s, elevAt, deckBotY, leftSpan: foundL, rightSpan: foundR };
            }
          }
        }
        return null;
      };

      // 5e-4. Auto Cable-Stayed Superstructure (> 70m Continuous Elevated Span or Degree-2 Elevated Chain)
      let bestSpanStartIdx = -1;
      let bestSpanEndIdx = -1;
      let singleEdgeElevSpanM = 0;
      let runS = -1;
      for (let i = 0; i <= segments; i++) {
        const u = distances[i] / totalArcLen;
        const smoothU = u * u * (3 - 2 * u);
        const elevAt = startElevOffset + (endElevOffset - startElevOffset) * smoothU;
        const clearance = roadBaseY[i] - rawGroundY[i];
        const isHigh = i < segments ? (clearance >= 2.5 || elevAt >= 3.0) : false;
        if (isHigh && runS < 0) {
          runS = i;
        } else if ((!isHigh || i === segments) && runS >= 0) {
          const runE = Math.min(segments, i);
          const len = Math.max(0, (distances[runE] ?? 0) - (distances[runS] ?? 0));
          if (len > singleEdgeElevSpanM) {
            singleEdgeElevSpanM = len;
            bestSpanStartIdx = runS;
            bestSpanEndIdx = runE;
          }
          runS = -1;
        }
      }

      const chainInfo = RoadGeometryBuilder.collectConnectedElevatedChain(edge, graph);
      const isMultiEdgeChain = chainInfo.edges.length > 1 && chainInfo.totalLength > 70.0;
      const shouldHostCableStayed = isMultiEdgeChain
        ? chainInfo.hostEdgeId === edge.id
        : singleEdgeElevSpanM > 70.0;

      const pylonHostDistsOnThisEdge: number[] = [];
      let cableCount = 0;
      let pylonCount = 0;

      if (shouldHostCableStayed) {
        const lsMats = this.getLongSpanBridgeMaterials();
        const beaconMat = RoadPropPlacer.getPylonBeaconMaterial();
        const spanLen = isMultiEdgeChain ? chainInfo.totalLength : singleEdgeElevSpanM;
        const singleSpanStartD = bestSpanStartIdx >= 0 ? distances[bestSpanStartIdx] : 0;
        const singleSpanEndD = bestSpanEndIdx >= 0 ? distances[bestSpanEndIdx] : totalArcLen;

        const sampleCableSpan = (
          uNorm: number
        ): {
          pt: THREE.Vector3;
          norm: THREE.Vector3;
          tan: THREE.Vector3;
          deckY: number;
          elevAt: number;
          onCurrentEdge: boolean;
          localDistOnCurrentEdge: number;
        } => {
          const cu = THREE.MathUtils.clamp(uNorm, 0, 1);
          if (!isMultiEdgeChain) {
            const dTarget = THREE.MathUtils.lerp(singleSpanStartD, singleSpanEndD, cu);
            const s = sampleAtDistance(dTarget);
            const uEdge = dTarget / totalArcLen;
            const smoothU = uEdge * uEdge * (3 - 2 * uEdge);
            return {
              pt: s.pt,
              norm: s.norm,
              tan: s.tan,
              deckY: s.gy,
              elevAt: startElevOffset + (endElevOffset - startElevOffset) * smoothU,
              onCurrentEdge: true,
              localDistOnCurrentEdge: dTarget,
            };
          }

          const targetChainDist = cu * chainInfo.totalLength;
          let acc = 0;
          for (let ci = 0; ci < chainInfo.edges.length; ci++) {
            const item = chainInfo.edges[ci];
            const eLen = Math.max(0.1, item.edge.length || 1);
            if (targetChainDist <= acc + eLen || ci === chainInfo.edges.length - 1) {
              const localFrac = THREE.MathUtils.clamp((targetChainDist - acc) / eLen, 0, 1);
              const tEdge = item.reversed ? 1.0 - localFrac : localFrac;
              const pt = graph.sampleBezier(item.edge.controlPoints, tEdge);
              const tA = THREE.MathUtils.clamp(tEdge - 0.005, 0, 1);
              const tB = THREE.MathUtils.clamp(tEdge + 0.005, 0, 1);
              const pA = graph.sampleBezier(item.edge.controlPoints, tA);
              const pB = graph.sampleBezier(item.edge.controlPoints, tB);
              const tan = new THREE.Vector3().subVectors(pB, pA);
              tan.y = 0;
              if (item.reversed) tan.negate();
              if (tan.lengthSq() < 1e-6) tan.set(0, 0, 1);
              else tan.normalize();
              const norm = new THREE.Vector3(-tan.z, 0, tan.x).normalize();
              const deckY = RoadGeometryBuilder.sampleEdgeElevationY(item.edge, graph, tEdge, terrain);
              const elevAt = graph.getEdgeElevationOffsetAt(item.edge, tEdge);
              return {
                pt,
                norm,
                tan,
                deckY,
                elevAt,
                onCurrentEdge: item.edge.id === edge.id,
                localDistOnCurrentEdge: tEdge * totalArcLen,
              };
            }
            acc += eLen;
          }
          const fallback = sampleAtDistance(totalArcLen * 0.5);
          return {
            pt: fallback.pt,
            norm: fallback.norm,
            tan: fallback.tan,
            deckY: fallback.gy,
            elevAt: edge.elevationOffset ?? 6.5,
            onCurrentEdge: true,
            localDistOnCurrentEdge: totalArcLen * 0.5,
          };
        };

        const isCenterOverLowerJunction = (wx: number, wz: number, curElev: number): boolean => {
          for (const n of graph.nodes.values()) {
            const nElev = n.elevationOffset ?? 0;
            if (nElev >= curElev - 2.5) continue;
            if (!graph.isJunctionNode(n.id) && !n.isRoundabout) continue;
            let jR = 6.0;
            if (n.isRoundabout && n.connectedEdgeIds.length >= 3) {
              jR = IntersectionBuilder.getRoundaboutMetrics(n, graph).outerSidewalkRadius;
            } else {
              for (const eid of n.connectedEdgeIds) {
                const e = graph.edges.get(eid);
                if (!e) continue;
                const p = { ...ROAD_PROFILES[e.type], ...e.customProfile };
                jR = Math.max(jR, ((p.width || 8) * 0.5 + (p.sidewalkWidth || 0)) * 1.25);
              }
            }
            if (Math.hypot(wx - n.position.x, wz - n.position.z) <= jR + 2.5) {
              return true;
            }
          }
          return false;
        };

        const towerOffset = viaductHalfW + 0.45;
        const baseLegRadius = 0.78;
        const resolvePylonBaseAtU = (uTower: number) => {
          const samp = sampleCableSpan(uTower);
          if (isCenterOverLowerJunction(samp.pt.x, samp.pt.z, samp.elevAt)) {
            return null;
          }
          const xL = samp.pt.x - samp.norm.x * towerOffset;
          const zL = samp.pt.z - samp.norm.z * towerOffset;
          const xR = samp.pt.x + samp.norm.x * towerOffset;
          const zR = samp.pt.z + samp.norm.z * towerOffset;
          const hitsL = isLowerRoadBlocked(xL, zL, baseLegRadius + 0.5, samp.elevAt);
          const hitsR = isLowerRoadBlocked(xR, zR, baseLegRadius + 0.5, samp.elevAt);
          if (!hitsL && !hitsR) {
            return { uTower, samp, needsStraddle: false, leftSpan: towerOffset, rightSpan: towerOffset };
          }
          // Try expanding straddle portal base perpendicular to the deck (handles parallel lower roads directly beneath deck)
          const minS = Math.max(towerOffset + 1.2, 8.0);
          for (let sp = minS; sp <= 28.0; sp += 1.0) {
            const sxL = samp.pt.x - samp.norm.x * sp;
            const szL = samp.pt.z - samp.norm.z * sp;
            const sxR = samp.pt.x + samp.norm.x * sp;
            const szR = samp.pt.z + samp.norm.z * sp;
            if (
              !isLowerRoadBlocked(sxL, szL, baseLegRadius + 0.55, samp.elevAt) &&
              !isLowerRoadBlocked(sxR, szR, baseLegRadius + 0.55, samp.elevAt)
            ) {
              return { uTower, samp, needsStraddle: true, leftSpan: sp, rightSpan: sp };
            }
          }
          return null;
        };

        const candidateTowerSets: number[][] =
          spanLen <= 115.0
            ? [[0.5], [0.35], [0.65], [0.28, 0.72], [0.25, 0.75]]
            : [[0.28, 0.72], [0.25, 0.75], [0.22, 0.78]];

        let resolvedTowers: Array<NonNullable<ReturnType<typeof resolvePylonBaseAtU>>> = [];
        for (const uList of candidateTowerSets) {
          const attempt: Array<NonNullable<ReturnType<typeof resolvePylonBaseAtU>>> = [];
          let allOk = true;
          for (const uT of uList) {
            const res = resolvePylonBaseAtU(uT);
            if (!res) {
              allOk = false;
              break;
            }
            attempt.push(res);
          }
          if (allOk && attempt.length > 0) {
            resolvedTowers = attempt;
            break;
          }
        }
        // Final fallback if extreme intersection geometry blocked every candidate
        if (resolvedTowers.length === 0) {
          const fallbackUs = spanLen <= 115.0 ? [0.25, 0.75] : [0.28, 0.72];
          resolvedTowers = fallbackUs.map((uT) => {
            const samp = sampleCableSpan(uT);
            return { uTower: uT, samp, needsStraddle: true, leftSpan: 24.0, rightSpan: 24.0 };
          });
        }

        const csGroup = new THREE.Group();
        csGroup.name = 'FlyoverCableStayedGroup';
        const pylonH = THREE.MathUtils.clamp(spanLen * 0.28, 18.0, 32.0);
        const cableOffsets =
          resolvedTowers.length === 1
            ? [-0.34, -0.26, -0.18, -0.11, 0.11, 0.18, 0.26, 0.34]
            : [-0.22, -0.16, -0.10, -0.05, 0.05, 0.10, 0.16, 0.22];

        for (let ti = 0; ti < resolvedTowers.length; ti++) {
          const tw = resolvedTowers[ti];
          const sampT = tw.samp;
          if (sampT.onCurrentEdge) {
            pylonHostDistsOnThisEdge.push(sampT.localDistOnCurrentEdge);
          }

          const deckY = sampT.deckY;
          const pLeftDeck = sampT.pt.clone().addScaledVector(sampT.norm, -towerOffset);
          const pRightDeck = sampT.pt.clone().addScaledVector(sampT.norm, towerOffset);
          const crossSpan = pLeftDeck.distanceTo(pRightDeck);
          const yawAngle = Math.atan2(-(pRightDeck.z - pLeftDeck.z), pRightDeck.x - pLeftDeck.x);
          const towerYaw = Math.atan2(sampT.norm.x, sampT.norm.z);

          // A-frame inward lean at pylon crown for crisp architectural silhouette
          const topCrownOffset = Math.max(2.2, towerOffset * 0.76);
          const pLeftCrown = sampT.pt.clone().addScaledVector(sampT.norm, -topCrownOffset);
          const pRightCrown = sampT.pt.clone().addScaledVector(sampT.norm, topCrownOffset);

          // Supporting substructure under deck: Straddle-Bent Portal Base or direct grounded pylon legs
          const deckThickness = 0.85;
          if (tw.needsStraddle) {
            const pBaseGroup = new THREE.Group();
            pBaseGroup.name = `FlyoverPylonStraddleBase_${ti}`;
            const xBL = sampT.pt.x - sampT.norm.x * tw.leftSpan;
            const zBL = sampT.pt.z - sampT.norm.z * tw.leftSpan;
            const xBR = sampT.pt.x + sampT.norm.x * tw.rightSpan;
            const zBR = sampT.pt.z + sampT.norm.z * tw.rightSpan;
            const beamH = 1.25;
            const beamLen = tw.leftSpan + tw.rightSpan + baseLegRadius * 2.4;
            const beamShift = (tw.rightSpan - tw.leftSpan) * 0.5;
            const pBeam = new THREE.Mesh(new THREE.BoxGeometry(1.65, beamH, beamLen), concreteMat);
            pBeam.name = `FlyoverPylonStraddleBeam_${ti}`;
            pBeam.position.set(
              sampT.pt.x + sampT.norm.x * beamShift,
              deckY - deckThickness - beamH * 0.5,
              sampT.pt.z + sampT.norm.z * beamShift
            );
            pBeam.rotation.y = towerYaw;
            pBeam.castShadow = true;
            pBeam.receiveShadow = true;
            pBaseGroup.add(pBeam);

            for (const [lx, lz, sTag] of [
              [xBL, zBL, 'L'],
              [xBR, zBR, 'R'],
            ] as const) {
              const fy = getTerrainFootY(lx, lz);
              const lH = Math.max(1.0, deckY - deckThickness - beamH * 0.25 - fy);
              const lMesh = new THREE.Mesh(
                new THREE.CylinderGeometry(baseLegRadius, baseLegRadius * 1.18, lH, 10),
                concreteMat
              );
              lMesh.name = `FlyoverPylonStraddleLeg_${ti}_${sTag}`;
              lMesh.position.set(lx, fy + lH * 0.5, lz);
              lMesh.castShadow = true;
              lMesh.receiveShadow = true;
              pBaseGroup.add(lMesh);
              flyoverPiers.push({ x: lx, z: lz, radius: baseLegRadius, isStraddleBent: true });
            }
            csGroup.add(pBaseGroup);
          } else {
            for (const [lx, lz, sTag] of [
              [pLeftDeck.x, pLeftDeck.z, 'L'],
              [pRightDeck.x, pRightDeck.z, 'R'],
            ] as const) {
              const fy = getTerrainFootY(lx, lz);
              const lH = Math.max(1.0, deckY - deckThickness * 0.5 - fy);
              const lMesh = new THREE.Mesh(
                new THREE.CylinderGeometry(baseLegRadius, baseLegRadius * 1.18, lH, 10),
                concreteMat
              );
              lMesh.name = `FlyoverPylonFoundationLeg_${ti}_${sTag}`;
              lMesh.position.set(lx, fy + lH * 0.5, lz);
              lMesh.castShadow = true;
              lMesh.receiveShadow = true;
              csGroup.add(lMesh);
              flyoverPiers.push({ x: lx, z: lz, radius: baseLegRadius, isStraddleBent: false });
            }
          }

          // Upper A-frame / H-frame concrete pylon tower columns + architectural crossbeams + night peak beacons
          const legSpecs: Array<{
            base: THREE.Vector3;
            crown: THREE.Vector3;
            tag: 'L' | 'R';
            bIdx: number;
          }> = [
            { base: pLeftDeck, crown: pLeftCrown, tag: 'L', bIdx: 0 },
            { base: pRightDeck, crown: pRightCrown, tag: 'R', bIdx: 1 },
          ];
          for (const spec of legSpecs) {
            const pBot = new THREE.Vector3(spec.base.x, deckY - 0.5, spec.base.z);
            const pTop = new THREE.Vector3(spec.crown.x, deckY + pylonH, spec.crown.z);
            const colLen = pBot.distanceTo(pTop);
            const towerMesh = new THREE.Mesh(new THREE.BoxGeometry(1.15, colLen, 1.45), concreteMat);
            towerMesh.name = `FlyoverPylonTower_${ti}_${spec.tag}`;
            towerMesh.position.copy(pBot).add(pTop).multiplyScalar(0.5);
            const upDir = new THREE.Vector3().subVectors(pTop, pBot).normalize();
            const qTilt = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), upDir);
            const qYaw = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), yawAngle);
            towerMesh.quaternion.multiplyQuaternions(qTilt, qYaw);
            towerMesh.castShadow = true;
            towerMesh.receiveShadow = true;
            csGroup.add(towerMesh);

            // Nusantara Navy architectural steel crown collar
            const crownCollar = new THREE.Mesh(new THREE.BoxGeometry(1.28, 1.6, 1.58), lsMats.pylonAccent);
            crownCollar.name = `FlyoverPylonCap_${ti}_${spec.tag}`;
            crownCollar.position.set(spec.crown.x, deckY + pylonH - 0.6, spec.crown.z);
            crownCollar.rotation.y = yawAngle;
            csGroup.add(crownCollar);

            // Night Aviation Peak Light (Crimson-Pink/Amber #fc8296 driven by RoadPropPlacer.setNightGlow)
            const beacon = new THREE.Mesh(new THREE.SphereGeometry(0.38, 10, 8), beaconMat);
            beacon.name = `FlyoverPylonBeacon_${ti}_${spec.bIdx}`;
            beacon.position.set(spec.crown.x, deckY + pylonH + 0.55, spec.crown.z);
            beacon.userData.skipBatching = true;
            beacon.userData.isFlyoverBeacon = true;
            csGroup.add(beacon);
          }

          // Upper & mid transverse cross-struts spanning the A-frame tower
          for (const [cbIdx, yFrac] of [
            [0, 0.58],
            [1, 0.88],
          ] as const) {
            const beamWidth = THREE.MathUtils.lerp(crossSpan, topCrownOffset * 2.0, yFrac) + 0.5;
            const crossBeam = new THREE.Mesh(new THREE.BoxGeometry(beamWidth, 0.95, 0.95), lsMats.archRib);
            crossBeam.name = `FlyoverPylonCrossbeam_${ti}_${cbIdx}`;
            crossBeam.position.set(sampT.pt.x, deckY + pylonH * yFrac, sampT.pt.z);
            crossBeam.rotation.y = yawAngle;
            crossBeam.castShadow = true;
            csGroup.add(crossBeam);
          }

          // Symmetric Steel Stay Cables fanning from upper pylon anchor heads to left & right parapet deck anchorages
          for (let ci = 0; ci < cableOffsets.length; ci++) {
            const uAnchor = THREE.MathUtils.clamp(tw.uTower + cableOffsets[ci], 0.03, 0.97);
            if (Math.abs(uAnchor - tw.uTower) < 0.025) continue;
            const sampA = sampleCableSpan(uAnchor);
            const anchorDeckY = sampA.deckY + 0.55;
            const topFrac = 0.91 - (ci % 4) * 0.055;

            for (const side of [-1, 1] as const) {
              const crownHeadX = THREE.MathUtils.lerp(
                side === -1 ? pLeftDeck.x : pRightDeck.x,
                side === -1 ? pLeftCrown.x : pRightCrown.x,
                topFrac
              );
              const crownHeadZ = THREE.MathUtils.lerp(
                side === -1 ? pLeftDeck.z : pRightDeck.z,
                side === -1 ? pLeftCrown.z : pRightCrown.z,
                topFrac
              );
              const topPt = new THREE.Vector3(crownHeadX, deckY + pylonH * topFrac, crownHeadZ);
              const botPt = sampA.pt.clone().addScaledVector(sampA.norm, side * (viaductHalfW - 0.12));
              botPt.y = anchorDeckY;
              const cLen = topPt.distanceTo(botPt);
              if (cLen < 1.5) continue;

              const cGeo = new THREE.CylinderGeometry(0.06, 0.06, cLen, 6);
              const cMesh = new THREE.Mesh(cGeo, lsMats.cable);
              cMesh.name = `FlyoverStayCable_${ti}_${ci}_${side === -1 ? 'L' : 'R'}`;
              cMesh.position.copy(topPt).add(botPt).multiplyScalar(0.5);
              const cDir = new THREE.Vector3().subVectors(botPt, topPt).normalize();
              cMesh.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), cDir);
              cMesh.castShadow = true;
              csGroup.add(cMesh);
              cableCount++;
            }
          }
          pylonCount++;
        }

        group.add(csGroup);
        group.userData.hasCableStayed = true;
        group.userData.cableStayedSpanM = Math.round(spanLen);
        group.userData.cableStayedPylonCount = pylonCount;
        group.userData.cableStayedCableCount = cableCount;
      } else {
        group.userData.hasCableStayed = false;
      }

      // 5e-3. Concrete Viaduct Support Piers (Terrain-Grounded Hammerhead Piers + Automatic Straddle-Bent Portal Piers)
      const pierSpacingM = 16.0;
      let lastPierDist = -pierSpacingM * 0.5;
      let flyPierIdx = 0;
      for (let i = 1; i < segments; i++) {
        const d = distances[i];
        const clearance = roadBaseY[i] - rawGroundY[i];
        if (clearance < 1.55) continue;
        if (d < minValidPierDist || d > maxValidPierDist) continue;
        if (d - lastPierDist < pierSpacingM && i !== Math.floor(segments / 2)) continue;
        if (d - lastPierDist < 8.0) continue;
        if (pylonHostDistsOnThisEdge.some((pd) => Math.abs(d - pd) < 6.0)) continue;

        lastPierDist = d;
        const pt = points[i];
        const norm = normals[i];
        const u = d / totalArcLen;
        const smoothU = u * u * (3 - 2 * u);
        const currentElevAt = startElevOffset + (endElevOffset - startElevOffset) * smoothU;
        const deckDepth = THREE.MathUtils.clamp(clearance * 0.32, 0.42, 0.95);
        const deckBotY = roadBaseY[i] - deckDepth;
        const yawAngle = Math.atan2(norm.x, norm.z);

        const colOffsets = viaductHalfW >= 8.0 ? [-viaductHalfW * 0.42, viaductHalfW * 0.42] : [0];
        const colRadius = viaductHalfW >= 8.0 ? 0.62 : Math.min(0.85, Math.max(0.48, viaductHalfW * 0.14));

        const hitsLowerRoad = colOffsets.some((colOff) => {
          const cx = pt.x + norm.x * colOff;
          const cz = pt.z + norm.z * colOff;
          return isLowerRoadBlocked(cx, cz, colRadius, currentElevAt);
        });

        if (!hitsLowerRoad) {
          // Standard Hammerhead Pier Cap + Terrain-Grounded Columns
          const capH = 0.65;
          const capWidth = Math.max(2.6, viaductHalfW * 1.56);
          const capMesh = new THREE.Mesh(new THREE.BoxGeometry(1.15, capH, capWidth), concreteMat);
          capMesh.name = `FlyoverPierCap_${flyPierIdx}`;
          capMesh.position.set(pt.x, deckBotY - capH * 0.5, pt.z);
          capMesh.rotation.y = yawAngle;
          capMesh.castShadow = true;
          capMesh.receiveShadow = true;
          group.add(capMesh);

          for (const colOff of colOffsets) {
            const colPos = pt.clone().addScaledVector(norm, colOff);
            const footY = getTerrainFootY(colPos.x, colPos.z);
            const shaftH = Math.max(0.8, deckBotY - capH - footY);
            const pierMesh = new THREE.Mesh(
              new THREE.CylinderGeometry(colRadius, colRadius * 1.15, shaftH, 8),
              concreteMat
            );
            pierMesh.name = `FlyoverPier_${flyPierIdx++}`;
            pierMesh.position.set(colPos.x, footY + shaftH * 0.5, colPos.z);
            pierMesh.castShadow = true;
            pierMesh.receiveShadow = true;
            group.add(pierMesh);
            flyoverPiers.push({ x: colPos.x, z: colPos.z, radius: colRadius, isStraddleBent: false });
          }
        } else {
          // Automatic Straddle-Bent Portal Pier clearing the lower roadway completely
          const legRadius = Math.min(0.82, Math.max(0.52, viaductHalfW * 0.13));
          const minPortalSpan = Math.max(viaductHalfW + 1.2, 6.5);
          const resolved = findClearPortalStation(d, legRadius, minPortalSpan, true);
          if (!resolved) {
            // Span crosses an orthogonal wide arterial where no leg within ±10m/28m clears lower asphalt;
            // bridge cleanly from adjacent clear piers rather than placing a pier in lower asphalt.
            continue;
          }

          const sPt = resolved.samp.pt;
          const sNorm = resolved.samp.norm;
          const sDeckBotY = resolved.deckBotY;
          const lSpan = resolved.leftSpan;
          const rSpan = resolved.rightSpan;
          const sYaw = Math.atan2(sNorm.x, sNorm.z);

          const xL = sPt.x - sNorm.x * lSpan;
          const zL = sPt.z - sNorm.z * lSpan;
          const xR = sPt.x + sNorm.x * rSpan;
          const zR = sPt.z + sNorm.z * rSpan;

          const straddleGroup = new THREE.Group();
          straddleGroup.name = `FlyoverStraddleBent_${flyPierIdx}`;

          const spanLenTotal = lSpan + rSpan + legRadius * 2.2;
          const beamH = Math.max(0.85, Math.min(1.35, spanLenTotal * 0.045));
          const beamCenterShift = (rSpan - lSpan) * 0.5;
          const beamMesh = new THREE.Mesh(
            new THREE.BoxGeometry(1.30, beamH, spanLenTotal),
            concreteMat
          );
          beamMesh.name = `FlyoverStraddleBeam_${flyPierIdx}`;
          beamMesh.position.set(
            sPt.x + sNorm.x * beamCenterShift,
            sDeckBotY - beamH * 0.5,
            sPt.z + sNorm.z * beamCenterShift
          );
          beamMesh.rotation.y = sYaw;
          beamMesh.castShadow = true;
          beamMesh.receiveShadow = true;
          straddleGroup.add(beamMesh);

          const footYL = getTerrainFootY(xL, zL);
          const legHL = Math.max(0.8, sDeckBotY - beamH * 0.25 - footYL);
          const legMeshL = new THREE.Mesh(
            new THREE.CylinderGeometry(legRadius, legRadius * 1.15, legHL, 10),
            concreteMat
          );
          legMeshL.name = `FlyoverStraddleLeg_${flyPierIdx}_L`;
          legMeshL.position.set(xL, footYL + legHL * 0.5, zL);
          legMeshL.castShadow = true;
          legMeshL.receiveShadow = true;
          straddleGroup.add(legMeshL);

          const footYR = getTerrainFootY(xR, zR);
          const legHR = Math.max(0.8, sDeckBotY - beamH * 0.25 - footYR);
          const legMeshR = new THREE.Mesh(
            new THREE.CylinderGeometry(legRadius, legRadius * 1.15, legHR, 10),
            concreteMat
          );
          legMeshR.name = `FlyoverStraddleLeg_${flyPierIdx}_R`;
          legMeshR.position.set(xR, footYR + legHR * 0.5, zR);
          legMeshR.castShadow = true;
          legMeshR.receiveShadow = true;
          straddleGroup.add(legMeshR);

          group.add(straddleGroup);
          flyoverPiers.push({ x: xL, z: zL, radius: legRadius, isStraddleBent: true });
          flyoverPiers.push({ x: xR, z: zR, radius: legRadius, isStraddleBent: true });
          flyPierIdx++;
        }
      }
      group.userData.flyoverPierCount = flyPierIdx;
      group.userData.flyoverPiers = flyoverPiers;
    }

    // Subsurface Drainage Group (Clean lightweight group with 0 heavy polygons)
    const subsurfaceGroup = new THREE.Group();
    subsurfaceGroup.name = 'SubsurfaceDrainage';
    subsurfaceGroup.visible = false;
    group.add(subsurfaceGroup);

    group.userData.roadElevationProfile = {
      distances: [...distances],
      roadBaseY: [...roadBaseY],
      totalArcLen,
      curbStep,
      asphaltHalfWidth: halfWidth,
      corridorHalfWidth: halfWidth + (profile.sidewalkWidth || 0),
    };

    // Tahap 2 (T2.5): Freeze static matrices for road ribbon, curbs, markings, and static props
    freezeStaticHierarchy(group);

    return group;
  }

  public static buildBridgeSuperstructureViaWasm(
    samples: ReadonlyArray<{
      x: number;
      y: number;
      z: number;
      nx: number;
      nz: number;
      dist: number;
      isBridge: boolean;
    }>,
    halfTotalWidth: number,
    deckThick: number = 0.25,
    girderDepth: number = 0.85,
    pierSpacingM: number = 22.0,
    useTerrain: boolean = true
  ): { geometry: THREE.BufferGeometry; pierCount: number } | null {
    const inst = WasmCoreBridge.getShared();
    if (!inst || typeof inst.exports.bridge_mesh_build !== 'function' || samples.length < 2) {
      return null;
    }
    const ex = inst.exports;
    const count = Math.min(256, samples.length);
    const sx = inst.f32View(ex.bridge_mesh_sample_x_ptr(), count);
    const sy = inst.f32View(ex.bridge_mesh_sample_y_ptr(), count);
    const sz = inst.f32View(ex.bridge_mesh_sample_z_ptr(), count);
    const snx = inst.f32View(ex.bridge_mesh_sample_nx_ptr(), count);
    const snz = inst.f32View(ex.bridge_mesh_sample_nz_ptr(), count);
    const sd = inst.f32View(ex.bridge_mesh_sample_dist_ptr(), count);
    const sf = inst.u8View(ex.bridge_mesh_sample_flag_ptr(), count);

    for (let i = 0; i < count; i++) {
      const s = samples[i];
      sx[i] = s.x;
      sy[i] = s.y;
      sz[i] = s.z;
      snx[i] = s.nx;
      snz[i] = s.nz;
      sd[i] = s.dist;
      sf[i] = s.isBridge ? 1 : 0;
    }

    const totalIdx = ex.bridge_mesh_build(
      count,
      halfTotalWidth,
      deckThick,
      girderDepth,
      pierSpacingM,
      useTerrain ? 1 : 0
    );
    const vCount = ex.bridge_mesh_vert_count();
    if (totalIdx <= 0 || vCount <= 0) {
      return null;
    }

    const pos = new Float32Array(inst.f32View(ex.bridge_mesh_positions_ptr(), vCount * 3));
    const norm = new Float32Array(inst.f32View(ex.bridge_mesh_normals_ptr(), vCount * 3));
    const uv = new Float32Array(inst.f32View(ex.bridge_mesh_uvs_ptr(), vCount * 2));
    const col = new Float32Array(inst.f32View(ex.bridge_mesh_colors_ptr(), vCount * 3));
    const idx = new Uint32Array(inst.u32View(ex.bridge_mesh_indices_ptr(), totalIdx));

    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    geometry.setAttribute('normal', new THREE.BufferAttribute(norm, 3));
    geometry.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
    geometry.setAttribute('color', new THREE.BufferAttribute(col, 3));
    geometry.setIndex(new THREE.BufferAttribute(idx, 1));
    for (let r = 0; r < 3; r++) {
      const start = ex.bridge_mesh_range_start(r);
      const rCount = ex.bridge_mesh_range_count(r);
      if (rCount > 0) geometry.addGroup(start, rCount, r);
    }
    geometry.computeBoundingSphere();
    return { geometry, pierCount: ex.bridge_mesh_pier_count() };
  }
}
