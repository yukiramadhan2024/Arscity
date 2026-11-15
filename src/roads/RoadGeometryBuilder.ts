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

export class RoadGeometryBuilder {
  private static asphaltMaterial: THREE.MeshStandardMaterial | null = null;
  private static sidewalkMaterial: THREE.MeshStandardMaterial | null = null;
  private static curbMaterial: THREE.MeshStandardMaterial | null = null;
  private static embankmentMaterial: THREE.MeshStandardMaterial | null = null;
  private static tactileMaterial: THREE.MeshStandardMaterial | null = null;
  private static markingMaterial: THREE.MeshStandardMaterial | null = null;
  private static roadTextMaterial: THREE.MeshStandardMaterial | null = null;
  private static roadTextMaterials: Map<string, THREE.MeshStandardMaterial> = new Map();

  public static getRoadTextMaterial(roadName: string): THREE.MeshStandardMaterial {
    const key = (roadName || 'JL. KOTA').toUpperCase().trim();
    if (this.roadTextMaterials.has(key)) {
      return this.roadTextMaterials.get(key)!;
    }
    const tex = ProceduralTextureGen.getRoadSurfaceNameTexture(key);
    const mat = new THREE.MeshStandardMaterial({
      map: tex,
      color: 0xcbd5e1,
      transparent: true,
      opacity: 0.92,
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
      color: 0x475569
    });
    this.sidewalkMaterial.side = THREE.DoubleSide;
    this.sidewalkMaterial.polygonOffset = true;
    this.sidewalkMaterial.polygonOffsetFactor = -1;
    this.sidewalkMaterial.polygonOffsetUnits = -1;

    this.curbMaterial = MaterialLibrary.getInstance().getMaterial('concrete', {
      roughness: 0.90,
      metalness: 0.0,
      color: 0x64748b
    });
    this.curbMaterial.side = THREE.DoubleSide;

    // Separate retaining wall / talud material (never shared with curbMaterial or sidewalkMaterial)
    this.embankmentMaterial = new THREE.MeshStandardMaterial({
      color: 0x64748b,
      roughness: 0.92,
      metalness: 0.0,
      side: THREE.DoubleSide
    });
    this.embankmentMaterial.userData.isSharedMaterial = true;

    this.tactileMaterial = MaterialLibrary.getInstance().getMaterial('tactile_paving', {
      roughness: 0.88,
      metalness: 0.0
    });
    this.tactileMaterial.side = THREE.DoubleSide;

    this.markingMaterial = RoadMaterialHelper.getWhiteMarkingMaterial();

    const roadTextTex = ProceduralTextureGen.getMalioboroRoadMarkingTexture();
    this.roadTextMaterial = new THREE.MeshStandardMaterial({
      map: roadTextTex,
      color: 0xcbd5e1,
      transparent: true,
      opacity: 0.92,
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
    const points: THREE.Vector3[] = [];
    const tangents: THREE.Vector3[] = [];
    const normals: THREE.Vector3[] = []; // lateral normals (perpendicular to tangent and UP)
    const rawGroundY: number[] = [];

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

    for (let i = 0; i <= segments; i++) {
      const t = i / segments;
      const pt = graph.sampleBezier(edge.controlPoints, t);
      points.push(pt);

      // Approximate tangent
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

      // Lateral normal (perpendicular to road direction)
      const lat = new THREE.Vector3(-tan.z, 0, tan.x).normalize();
      normals.push(lat);

      const gy = getDesignGround(pt.x, pt.z);
      rawGroundY.push(gy);
    }

    if (points.length >= 2) {
      group.userData.startPoint = points[0].clone();
      group.userData.endPoint = points[points.length - 1].clone();
    }

    const distances: number[] = new Array(segments + 1);
    distances[0] = 0;
    for (let i = 1; i <= segments; i++) {
      distances[i] = distances[i - 1] + points[i].distanceTo(points[i - 1]);
    }
    const totalArcLen = Math.max(0.001, distances[segments]);

    // River / valley crossing (groundY < -0.20m): 6.0m smooth Hermite abutment ramp into bridge deck (>= 0.28m)
    const {
      effectiveGroundY,
      isBridgeSample,
      isAbutmentSample,
      hasBridge
    } = RoadGeometryBuilder.computeBridgeAndRampProfile(rawGroundY, distances, 6.0);
    edge.isBridge = hasBridge;
    group.userData.isBridge = hasBridge;

    const halfWidth = profile.width * 0.5;
    const curbStep = Math.max(0.10, (profile.curbHeight || 0.16) - 0.06);

    // Junction & dead-end cul-de-sac trimming radii so sidewalks, curbs, markings, and props never invade junctions/bulbs
    const startNode = graph.nodes.get(edge.startNodeId);
    const endNode = graph.nodes.get(edge.endNodeId);
    const startIsJunction = startNode ? graph.isJunctionNode(startNode.id) : false;
    const endIsJunction = endNode ? graph.isJunctionNode(endNode.id) : false;
    const culClearanceCheck = roadManager
      ? (c: THREE.Vector3, r: number) => roadManager.isAreaClearForCulDeSac(c, r)
      : undefined;
    const startHasCulDeSac = !!startNode && !startIsJunction &&
      IntersectionBuilder.canBuildCulDeSac(startNode, graph, terrain, culClearanceCheck);
    const endHasCulDeSac = !!endNode && !endIsJunction &&
      IntersectionBuilder.canBuildCulDeSac(endNode, graph, terrain, culClearanceCheck);
    const culMetrics = (startHasCulDeSac || endHasCulDeSac)
      ? IntersectionBuilder.getCulDeSacMetrics(edge.type, profile.width, profile.sidewalkWidth)
      : null;

    const startRadius = startIsJunction && startNode
      ? Math.max(...(startNode.connectedEdgeIds.map((id) => {
        const e = graph.edges.get(id);
        return e ? (ROAD_PROFILES[e.type]?.width || profile.width) : profile.width;
      }))) * 0.52
      : 0;

    const endRadius = endIsJunction && endNode
      ? Math.max(...(endNode.connectedEdgeIds.map((id) => {
        const e = graph.edges.get(id);
        return e ? (ROAD_PROFILES[e.type]?.width || profile.width) : profile.width;
      }))) * 0.52
      : 0;

    const startSwRadius = startIsJunction
      ? startRadius
      : (startHasCulDeSac && culMetrics ? Math.min(totalArcLen * 0.42, culMetrics.neckTrimDistance) : 0);
    const endSwRadius = endIsJunction
      ? endRadius
      : (endHasCulDeSac && culMetrics ? Math.min(totalArcLen * 0.42, culMetrics.neckTrimDistance) : 0);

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
    const roadBaseY: number[] = [...rawMinRoadY];
    for (let pass = 0; pass < 3; pass++) {
      const prev = [...roadBaseY];
      for (let i = 1; i < segments; i++) {
        if (isBridgeSample[i]) continue;
        const smoothedY = (prev[i - 1] + prev[i] + prev[i + 1]) / 3;
        roadBaseY[i] = Math.max(smoothedY, rawMinRoadY[i]);
      }
    }

    // 1. Road Carriageway Ribbon (Badan Jalan Utama)
    const roadGeom = new THREE.BufferGeometry();
    const posCount = (segments + 1) * 2;
    const positions = new Float32Array(posCount * 3);
    const uvs = new Float32Array(posCount * 2);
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
      uvs[(baseIdx + 1) * 2] = 1.0;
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
        swMesh.castShadow = true;
        return swMesh;
      };

      // Concrete Curb Bevel (Batu Pembatas Trotoar 3D)
      const createCurbBevelMesh = (sideMultiplier: number): THREE.Mesh | null => {
        const curbPositions: number[] = [];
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

          curbIndices.push(baseV, baseV + 1, baseV + 2);
          curbIndices.push(baseV + 1, baseV + 3, baseV + 2);
          vertIdx += 4;
        }

        if (curbPositions.length === 0) return null;

        const curbGeom = new THREE.BufferGeometry();
        curbGeom.setAttribute('position', new THREE.Float32BufferAttribute(curbPositions, 3));
        curbGeom.setIndex(curbIndices);
        curbGeom.computeVertexNormals();

        const curbMesh = new THREE.Mesh(curbGeom, RoadGeometryBuilder.curbMaterial!);
        curbMesh.castShadow = true;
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
        const tacOffset = sideMultiplier * (halfWidth + swWidth * 0.42);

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

          curbIndices.push(baseV, baseV + 1, baseV + 2);
          curbIndices.push(baseV + 1, baseV + 3, baseV + 2);
          vertIdx += 4;
        }

        if (curbPositions.length > 0) {
          const curbGeom = new THREE.BufferGeometry();
          curbGeom.setAttribute('position', new THREE.Float32BufferAttribute(curbPositions, 3));
          curbGeom.setIndex(curbIndices);
          curbGeom.computeVertexNormals();

          const curbMesh = new THREE.Mesh(curbGeom, RoadGeometryBuilder.curbMaterial!);
          curbMesh.castShadow = true;
          curbMesh.receiveShadow = true;
          group.add(curbMesh);
        }
      });
    }

    // 3c. Roadside Retaining Embankment Skirts on hills/slopes (separate embankmentMaterial, never overlaps curbs)
    if (terrain) {
      const outerEdgeDist = halfWidth + (profile.sidewalkWidth > 0 ? profile.sidewalkWidth : 0.22);
      const topLipH = Math.max(0.15, profile.curbHeight || 0.16) - 0.01;
      [-1, 1].forEach((side) => {
        const embPositions: number[] = [];
        const embIndices: number[] = [];
        let vertIdx = 0;

        for (let i = 0; i < segments; i++) {
          if (isBridgeSample[i] || isBridgeSample[i + 1]) continue;
          const ca = Math.max(distances[i], swTrimStart);
          const cb = Math.min(distances[i + 1], swTrimEnd);
          if (cb - ca <= 1e-4) continue;

          const s0 = sampleAtDistance(ca);
          const s1 = sampleAtDistance(cb);

          const out0 = s0.pt.clone().addScaledVector(s0.norm, side * outerEdgeDist);
          const out1 = s1.pt.clone().addScaledVector(s1.norm, side * outerEdgeDist);
          const gy0 = terrain.getHeightAt(out0.x, out0.z);
          const gy1 = terrain.getHeightAt(out1.x, out1.z);
          const topY0 = s0.gy + curbStep - 0.01;
          const topY1 = s1.gy + curbStep - 0.01;

          const baseV = vertIdx;
          embPositions.push(out0.x, topY0, out0.z);
          embPositions.push(out0.x, Math.min(gy0, s0.gy) - 1.8, out0.z);
          embPositions.push(out1.x, topY1, out1.z);
          embPositions.push(out1.x, Math.min(gy1, s1.gy) - 1.8, out1.z);

          embIndices.push(baseV, baseV + 1, baseV + 2);
          embIndices.push(baseV + 1, baseV + 3, baseV + 2);
          vertIdx += 4;
        }

        if (embPositions.length > 0) {
          const embGeom = new THREE.BufferGeometry();
          embGeom.setAttribute('position', new THREE.Float32BufferAttribute(embPositions, 3));
          embGeom.setIndex(embIndices);
          embGeom.computeVertexNormals();

          const embMesh = new THREE.Mesh(embGeom, RoadGeometryBuilder.embankmentMaterial!);
          embMesh.name = side === -1 ? 'RoadEmbankmentSkirt_Left' : 'RoadEmbankmentSkirt_Right';
          embMesh.receiveShadow = true;
          embMesh.castShadow = true;
          group.add(embMesh);
        }
      });
    }

    // 3d. Boulevard Central Planted Median (Arterial / Median Roads)
    if (hasMedianStrip && medianTrimEnd - medianTrimStart > 2.0) {
      const halfMedian = Math.min(profile.medianWidth, halfWidth * 0.45) * 0.5;
      const medianHeight = Math.max(0.16, profile.curbHeight || 0.16);
      const medTopPositions: number[] = [];
      const medTopIndices: number[] = [];
      const medCurbPositions: number[] = [];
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
        medCurbIndices.push(mCurbV, mCurbV + 2, mCurbV + 1);
        medCurbIndices.push(mCurbV + 1, mCurbV + 2, mCurbV + 3);
        mCurbV += 4;

        // End end-cap facing forward (+tangent)
        medCurbPositions.push(capEndL.x, capEndLy, capEndL.z);
        medCurbPositions.push(capEndL.x, capEndLy + curbStep, capEndL.z);
        medCurbPositions.push(capEndR.x, capEndRy, capEndR.z);
        medCurbPositions.push(capEndR.x, capEndRy + curbStep, capEndR.z);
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
        medTopIndices.push(mTopV, mTopV + 1, mTopV + 2);
        medTopIndices.push(mTopV + 1, mTopV + 3, mTopV + 2);
        mTopV += 4;

        // Left & right median curb walls
        medCurbPositions.push(l0.x, ly0, l0.z);
        medCurbPositions.push(l0.x, ly0 + curbStep, l0.z);
        medCurbPositions.push(l1.x, ly1, l1.z);
        medCurbPositions.push(l1.x, ly1 + curbStep, l1.z);
        medCurbIndices.push(mCurbV, mCurbV + 1, mCurbV + 2);
        medCurbIndices.push(mCurbV + 1, mCurbV + 3, mCurbV + 2);
        mCurbV += 4;

        medCurbPositions.push(r0.x, ry0, r0.z);
        medCurbPositions.push(r0.x, ry0 + curbStep, r0.z);
        medCurbPositions.push(r1.x, ry1, r1.z);
        medCurbPositions.push(r1.x, ry1 + curbStep, r1.z);
        medCurbIndices.push(mCurbV, mCurbV + 2, mCurbV + 1);
        medCurbIndices.push(mCurbV + 1, mCurbV + 2, mCurbV + 3);
        mCurbV += 4;
      }
      flushMedianCaps();

      if (medCurbPositions.length > 0) {
        const medCurbGeom = new THREE.BufferGeometry();
        medCurbGeom.setAttribute('position', new THREE.Float32BufferAttribute(medCurbPositions, 3));
        medCurbGeom.setIndex(medCurbIndices);
        medCurbGeom.computeVertexNormals();
        const medCurbMesh = new THREE.Mesh(medCurbGeom, RoadGeometryBuilder.curbMaterial!);
        medCurbMesh.name = 'BoulevardMedianCurb';
        medCurbMesh.castShadow = true;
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

    // 5. Automatic Bridge Deck, Parapets & Riverbed Piers when crossing rivers/valleys (groundY < -0.20m)
    if (hasBridge) {
      const bridgeDeckGeom = new THREE.BufferGeometry();
      const bridgePositions: number[] = [];
      const bridgeIndices: number[] = [];
      let bVertCount = 0;

      const totalBridgeHalfW = halfWidth + (profile.sidewalkWidth > 0 ? profile.sidewalkWidth : 0.22);
      const concreteMat = this.curbMaterial || MaterialLibrary.getInstance().getMaterial('concrete', {
        roughness: 0.85,
        metalness: 0.05,
        color: 0x94a3b8
      });

      // 5a. 3D Box-Girder Concrete Bridge Deck Slab (top flange underside + side fascia walls + bottom soffit)
      for (let i = 0; i <= segments; i++) {
        if (!isBridgeSample[i] && !(i > 0 && isBridgeSample[i - 1]) && !(i < segments && isBridgeSample[i + 1])) {
          continue;
        }
        const pt = points[i];
        const norm = normals[i];
        const deckTopY = roadBaseY[i];
        const deckBottomY = roadBaseY[i] - 0.48;

        const leftOuter = pt.clone().addScaledVector(norm, -totalBridgeHalfW);
        const rightOuter = pt.clone().addScaledVector(norm, totalBridgeHalfW);

        // 4 vertices per cross-section: [leftTop, rightTop, leftBottom, rightBottom]
        bridgePositions.push(leftOuter.x, deckTopY, leftOuter.z);
        bridgePositions.push(rightOuter.x, deckTopY, rightOuter.z);
        bridgePositions.push(leftOuter.x, deckBottomY, leftOuter.z);
        bridgePositions.push(rightOuter.x, deckBottomY, rightOuter.z);

        if (bVertCount >= 4) {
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
        bVertCount += 4;
      }

      if (bridgePositions.length > 0) {
        bridgeDeckGeom.setAttribute('position', new THREE.Float32BufferAttribute(bridgePositions, 3));
        bridgeDeckGeom.setIndex(bridgeIndices);
        bridgeDeckGeom.computeVertexNormals();
        const bridgeDeckMesh = new THREE.Mesh(bridgeDeckGeom, concreteMat);
        bridgeDeckMesh.name = 'BridgeDeck';
        bridgeDeckMesh.receiveShadow = true;
        bridgeDeckMesh.castShadow = true;
        group.add(bridgeDeckMesh);
      }

      // 5b. Bridge Parapet Railings on both sides of sidewalk
      const railH = 1.02;
      const railThick = 0.16;
      [-1, 1].forEach((side) => {
        const railPositions: number[] = [];
        const railIndices: number[] = [];
        let rVertCount = 0;

        for (let i = 0; i <= segments; i++) {
          if (!isBridgeSample[i] && !(i > 0 && isBridgeSample[i - 1]) && !(i < segments && isBridgeSample[i + 1])) {
            continue;
          }
          const pt = points[i];
          const norm = normals[i];
          const baseRailY = roadBaseY[i] + curbStep;
          const topRailY = baseRailY + railH;
          const railOffset = side * totalBridgeHalfW;

          const innerR = pt.clone().addScaledVector(norm, railOffset - side * railThick);
          const outerR = pt.clone().addScaledVector(norm, railOffset);

          railPositions.push(innerR.x, topRailY, innerR.z);
          railPositions.push(outerR.x, topRailY, outerR.z);
          railPositions.push(innerR.x, baseRailY, innerR.z);
          railPositions.push(outerR.x, baseRailY, outerR.z);

          if (rVertCount >= 4) {
            const v0 = rVertCount - 4;
            const v1 = rVertCount - 3;
            const v2 = rVertCount - 2;
            const v3 = rVertCount - 1;
            const c0 = rVertCount;
            const c1 = rVertCount + 1;
            const c2 = rVertCount + 2;
            const c3 = rVertCount + 3;
            // Top face
            railIndices.push(v0, v1, c0);
            railIndices.push(v1, c1, c0);
            // Outer face
            railIndices.push(v1, v3, c1);
            railIndices.push(v3, c3, c1);
            // Inner face
            railIndices.push(v2, v0, c2);
            railIndices.push(v0, c0, c2);
          }
          rVertCount += 4;
        }

        if (railPositions.length > 0) {
          const railGeom = new THREE.BufferGeometry();
          railGeom.setAttribute('position', new THREE.Float32BufferAttribute(railPositions, 3));
          railGeom.setIndex(railIndices);
          railGeom.computeVertexNormals();
          const railMesh = new THREE.Mesh(railGeom, concreteMat);
          railMesh.name = side === -1 ? 'BridgeParapetRailing_Left' : 'BridgeParapetRailing_Right';
          railMesh.castShadow = true;
          railMesh.receiveShadow = true;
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
    }

    // Subsurface Drainage Group (Clean lightweight group with 0 heavy polygons)
    const subsurfaceGroup = new THREE.Group();
    subsurfaceGroup.name = 'SubsurfaceDrainage';
    subsurfaceGroup.visible = false;
    group.add(subsurfaceGroup);

    // Tahap 2 (T2.5): Freeze static matrices for road ribbon, curbs, markings, and static props
    freezeStaticHierarchy(group);

    return group;
  }
}
