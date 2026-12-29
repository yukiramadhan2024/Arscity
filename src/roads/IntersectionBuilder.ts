import * as THREE from 'three';
import earcut from 'earcut';
import { RoadGraph } from './RoadGraph';
import { RoadNode, ROAD_PROFILES, RoadType } from './RoadTypes';
import { RoadMaterialHelper } from './RoadMaterialHelper';
import { MaterialLibrary } from '../materials/MaterialLibrary';
import type { Terrain } from '../world/Terrain';
import { WasmCoreBridge } from '../wasm/WasmCoreBridge';
import { WasmGeometryBridge } from '../wasm/WasmGeometryBridge';
import {
  computeApillCornerMetrics,
  createApillPoleAssembly,
  isEligibleApillIntersection,
  type ApillBulbMaterialSet,
} from '../simulation/TrafficSignalSystem';

export interface CulDeSacMetrics {
  asphaltRadius: number;
  outerRadius: number;
  islandRadius: number;
  neckTrimDistance: number;
  sidewalkWidth: number;
}

export interface RoundaboutMetrics {
  islandRadius: number;
  outerAsphaltRadius: number;
  outerSidewalkRadius: number;
  circulationRadius: number;
  neckTrimDistance: number;
}

export class IntersectionBuilder {
  private static embankmentMaterial: THREE.MeshStandardMaterial | null = null;
  private static culDeSacCurbMaterial: THREE.MeshStandardMaterial | null = null;
  private static culDeSacSidewalkMaterial: THREE.MeshStandardMaterial | null = null;
  private static culDeSacGrassMaterial: THREE.MeshStandardMaterial | null = null;
  private static culDeSacTrunkMaterial: THREE.MeshStandardMaterial | null = null;
  private static culDeSacFoliageMaterial: THREE.MeshStandardMaterial | null = null;
  private static roundaboutPlinthMaterial: THREE.MeshStandardMaterial | null = null;
  private static roundaboutFlowerMaterial: THREE.MeshStandardMaterial | null = null;

  private static getEmbankmentMaterial(): THREE.MeshStandardMaterial {
    if (!this.embankmentMaterial) {
      this.embankmentMaterial = MaterialLibrary.getInstance().getPooledStandardMaterial(
        'road_embankment_shared_v10',
        () => {
          const m = new THREE.MeshStandardMaterial({
            color: 0x64748b,
            roughness: 0.92,
            metalness: 0.0,
            side: THREE.DoubleSide,
          });
          m.userData.isSharedMaterial = true;
          return m;
        }
      );
      this.embankmentMaterial.userData.isSharedMaterial = true;
    }
    return this.embankmentMaterial;
  }

  private static getCulDeSacMaterials() {
    if (!this.culDeSacCurbMaterial) {
      this.culDeSacCurbMaterial = MaterialLibrary.getInstance().getPooledStandardMaterial(
        'road_curb_shared_v10',
        () => {
          const m = new THREE.MeshStandardMaterial({
            color: 0x94a3b8,
            roughness: 0.90,
            metalness: 0.0,
            side: THREE.DoubleSide,
          });
          m.userData.isSharedMaterial = true;
          return m;
        }
      );
      this.culDeSacCurbMaterial.userData.isSharedMaterial = true;
    }
    if (!this.culDeSacSidewalkMaterial) {
      this.culDeSacSidewalkMaterial = MaterialLibrary.getInstance().getMaterial('paving', {
        roughness: 0.90,
        metalness: 0.0,
        color: 0xd8d5ce,
      });
      this.culDeSacSidewalkMaterial.side = THREE.DoubleSide;
      this.culDeSacSidewalkMaterial.polygonOffset = true;
      this.culDeSacSidewalkMaterial.polygonOffsetFactor = -1;
      this.culDeSacSidewalkMaterial.polygonOffsetUnits = -1;
      this.culDeSacSidewalkMaterial.userData.isSharedMaterial = true;
    }
    if (!this.culDeSacGrassMaterial) {
      this.culDeSacGrassMaterial = MaterialLibrary.getInstance().getMaterial('boulevard_median_grass', {
        roughness: 0.92,
        metalness: 0.0,
        color: 0x5aa449,
      });
      this.culDeSacGrassMaterial.side = THREE.DoubleSide;
      this.culDeSacGrassMaterial.userData.isSharedMaterial = true;
    }
    if (!this.culDeSacTrunkMaterial) {
      this.culDeSacTrunkMaterial = new THREE.MeshStandardMaterial({
        color: 0x6b4c35,
        roughness: 0.9,
        metalness: 0.02,
      });
      this.culDeSacTrunkMaterial.userData.isSharedMaterial = true;
    }
    if (!this.culDeSacFoliageMaterial) {
      this.culDeSacFoliageMaterial = new THREE.MeshStandardMaterial({
        color: 0x3b6e3c,
        roughness: 0.92,
        metalness: 0.0,
      });
      this.culDeSacFoliageMaterial.userData.isSharedMaterial = true;
    }
    return {
      curb: this.culDeSacCurbMaterial,
      sidewalk: this.culDeSacSidewalkMaterial,
      grass: this.culDeSacGrassMaterial,
      trunk: this.culDeSacTrunkMaterial,
      foliage: this.culDeSacFoliageMaterial,
    };
  }

  public static getCulDeSacMetrics(
    edgeType: RoadType,
    roadWidth: number,
    sidewalkWidth: number,
    targetOuterRadius?: number
  ): CulDeSacMetrics {
    const effectiveSw = sidewalkWidth > 0 ? sidewalkWidth : 0.35;
    let asphaltRadius = edgeType === 'alley'
      ? Math.max(roadWidth * 1.15, 5.2)
      : Math.max(roadWidth * 0.85, 7.5);
    let outerRadius = asphaltRadius + effectiveSw;
    let islandRadius = edgeType === 'alley' ? 1.5 : 2.5;
    if (typeof targetOuterRadius === 'number' && Number.isFinite(targetOuterRadius) && targetOuterRadius > 3.5) {
      outerRadius = targetOuterRadius;
      asphaltRadius = Math.max(roadWidth * 0.5 + 0.8, outerRadius - effectiveSw);
      islandRadius = Math.max(1.2, Math.min(2.1, asphaltRadius * 0.32));
    }
    const halfW = roadWidth * 0.5;
    const neckTrimDistance = Math.sqrt(Math.max(0, asphaltRadius * asphaltRadius - halfW * halfW));
    return {
      asphaltRadius,
      outerRadius,
      islandRadius,
      neckTrimDistance,
      sidewalkWidth: effectiveSw,
    };
  }

  public static canBuildCulDeSac(
    node: RoadNode,
    graph: RoadGraph,
    terrain?: Terrain,
    isAreaClear?: (center: THREE.Vector3, radius: number) => boolean
  ): boolean {
    if (!node || node.connectedEdgeIds.length !== 1) return false;
    if (node.disableCulDeSac) return false;
    const edge = graph.edges.get(node.connectedEdgeIds[0]);
    if (!edge || (edge.type !== 'local' && edge.type !== 'alley')) return false;
    if (edge.disableCulDeSac && typeof node.culDeSacOuterRadius !== 'number') return false;
    if (edge.length < 6.0) return false;

    const profile = { ...ROAD_PROFILES[edge.type], ...edge.customProfile };
    const targetOuter = node.culDeSacOuterRadius ?? edge.culDeSacOuterRadius;
    const metrics = this.getCulDeSacMetrics(edge.type, profile.width, profile.sidewalkWidth, targetOuter);

    if (terrain) {
      const sampleSurface = (wx: number, wz: number): number =>
        typeof (terrain as any).getDesignSurfaceHeightAt === 'function'
          ? (terrain as any).getDesignSurfaceHeightAt(wx, wz)
          : terrain.getHeightAt(wx, wz);

      const centerY = sampleSurface(node.position.x, node.position.z);
      if (centerY < -0.20) return false;
      for (const a of [0, Math.PI * 0.5, Math.PI, Math.PI * 1.5]) {
        const sx = node.position.x + Math.cos(a) * metrics.asphaltRadius * 0.7;
        const sz = node.position.z + Math.sin(a) * metrics.asphaltRadius * 0.7;
        if (sampleSurface(sx, sz) < -0.20) return false;
      }
    }

    if (isAreaClear && !isAreaClear(node.position, metrics.outerRadius)) {
      return false;
    }

    return true;
  }

  private static enforceUpwardWinding(points: THREE.Vector3[], indices: number[]): void {
    for (let i = 0; i < indices.length; i += 3) {
      const i0 = indices[i];
      const i1 = indices[i + 1];
      const i2 = indices[i + 2];

      const x0 = points[i0].x;
      const z0 = points[i0].z;
      const x1 = points[i1].x;
      const z1 = points[i1].z;
      const x2 = points[i2].x;
      const z2 = points[i2].z;

      const ny = (z1 - z0) * (x2 - x0) - (x1 - x0) * (z2 - z0);
      if (ny < 0) {
        indices[i + 1] = i2;
        indices[i + 2] = i1;
      }
    }
  }

  /**
   * Builds a residential dead-end cul-de-sac turnaround bulb with perimeter sidewalk/curb
   * and a central curbed planter island with a shade tree.
   */
  /**
   * Computes canonical intersection asphalt elevation across all meeting road branches
   * using 5-point cross-sections plus a +0.10m vertical safety clearance above terrain.
   */
  public static getRoundaboutMetrics(node: RoadNode, graph: RoadGraph): RoundaboutMetrics {
    let maxW = 9.0;
    for (const edgeId of node.connectedEdgeIds) {
      const e = graph.edges.get(edgeId);
      if (!e) continue;
      const prof = { ...ROAD_PROFILES[e.type], ...e.customProfile };
      if ((prof.width || 8.0) > maxW) maxW = prof.width || 8.0;
    }
    const defaultOuter = Math.max(10.5, maxW * 0.88);
    const outerAsphaltRadius =
      typeof node.roundaboutRadius === 'number' && Number.isFinite(node.roundaboutRadius) && node.roundaboutRadius >= 8.0
        ? node.roundaboutRadius
        : defaultOuter;
    const islandRadius = Math.max(4.0, Math.min(outerAsphaltRadius - 4.8, outerAsphaltRadius * 0.46));
    const outerSidewalkRadius = outerAsphaltRadius + 1.8;
    const circulationRadius = (islandRadius + outerAsphaltRadius) * 0.5;
    return {
      islandRadius,
      outerAsphaltRadius,
      outerSidewalkRadius,
      circulationRadius,
      neckTrimDistance: outerAsphaltRadius,
    };
  }

  public static getJunctionAsphaltY(
    node: RoadNode,
    graph: RoadGraph,
    terrain?: Terrain,
    extraPoints?: THREE.Vector3[]
  ): number {
    const elevOffset = node.elevationOffset ?? 0;
    if (!terrain) {
      return (node.position?.y || 0) + elevOffset + 0.10;
    }

    const sampleMaxGround = (wx: number, wz: number): number => {
      const physY = terrain.getHeightAt(wx, wz);
      const designY =
        typeof (terrain as any).getDesignSurfaceHeightAt === 'function'
          ? (terrain as any).getDesignSurfaceHeightAt(wx, wz)
          : physY;
      return Math.max(designY, physY);
    };

    let maxGroundY = sampleMaxGround(node.position.x, node.position.z);

    let maxW = 8.0;
    const branches: Array<{ dir: THREE.Vector3; halfW: number }> = [];
    for (const edgeId of node.connectedEdgeIds) {
      const edge = graph.edges.get(edgeId);
      if (!edge) continue;
      const profile = { ...ROAD_PROFILES[edge.type], ...edge.customProfile };
      const w = profile.width || 8.0;
      if (w > maxW) maxW = w;
      const dir = graph.getEdgeIncidentTangent(edge, node.id);
      branches.push({ dir, halfW: w * 0.5 });
    }

    const radius = maxW * 0.52;
    for (const branch of branches) {
      const right = new THREE.Vector3(-branch.dir.z, 0, branch.dir.x).normalize();
      const offsets = [-branch.halfW, -0.5 * branch.halfW, 0, 0.5 * branch.halfW, branch.halfW];
      for (const along of [0, radius]) {
        for (const lat of offsets) {
          const wx = node.position.x + branch.dir.x * along + right.x * lat;
          const wz = node.position.z + branch.dir.z * along + right.z * lat;
          const h = sampleMaxGround(wx, wz);
          if (h > maxGroundY) maxGroundY = h;
        }
      }
    }

    if (extraPoints) {
      for (const pt of extraPoints) {
        const h = sampleMaxGround(pt.x, pt.z);
        if (h > maxGroundY) maxGroundY = h;
      }
    }

    return maxGroundY + elevOffset + 0.10;
  }

  public static buildCulDeSacMesh(
    node: RoadNode,
    graph: RoadGraph,
    terrain?: Terrain,
    isAreaClear?: (center: THREE.Vector3, radius: number) => boolean
  ): THREE.Mesh | null {
    if (!this.canBuildCulDeSac(node, graph, terrain, isAreaClear)) return null;

    const edge = graph.edges.get(node.connectedEdgeIds[0])!;
    const profile = { ...ROAD_PROFILES[edge.type], ...edge.customProfile };
    const targetOuter = node.culDeSacOuterRadius ?? edge.culDeSacOuterRadius;
    const metrics = this.getCulDeSacMetrics(edge.type, profile.width, profile.sidewalkWidth, targetOuter);
    const sampleMaxGround = (x: number, z: number): number => {
      if (!terrain) return node.position.y;
      const phys = terrain.getHeightAt(x, z);
      const design =
        typeof (terrain as any).getDesignSurfaceHeightAt === 'function'
          ? (terrain as any).getDesignSurfaceHeightAt(x, z)
          : phys;
      return Math.max(design, phys);
    };

    const cx = node.position.x;
    const cz = node.position.z;
    const radialSegments = 32;

    // 1. Circular Asphalt Annulus around central island
    const innerAsphaltR = Math.max(0.5, metrics.islandRadius - 0.15);
    const midAsphaltR = (innerAsphaltR + metrics.asphaltRadius) * 0.5;
    const ringsR = [innerAsphaltR, midAsphaltR, metrics.asphaltRadius];
    const ringPts: THREE.Vector3[] = [];
    for (const r of ringsR) {
      for (let s = 0; s < radialSegments; s++) {
        const a = (s / radialSegments) * Math.PI * 2;
        ringPts.push(new THREE.Vector3(cx + Math.cos(a) * r, 0, cz + Math.sin(a) * r));
      }
    }

    let culGroundMax = sampleMaxGround(cx, cz);
    for (const pt of ringPts) {
      const h = sampleMaxGround(pt.x, pt.z);
      if (h > culGroundMax) culGroundMax = h;
    }
    const culAsphaltY = culGroundMax + 0.10;

    const asphaltIndices: number[] = [];
    for (let ringIdx = 0; ringIdx < ringsR.length - 1; ringIdx++) {
      const rA = ringIdx * radialSegments;
      const rB = (ringIdx + 1) * radialSegments;
      for (let s = 0; s < radialSegments; s++) {
        const nextS = (s + 1) % radialSegments;
        asphaltIndices.push(rA + s, rB + s, rB + nextS);
        asphaltIndices.push(rA + s, rB + nextS, rA + nextS);
      }
    }
    this.enforceUpwardWinding(ringPts, asphaltIndices);

    const asphaltPositions = new Float32Array(ringPts.length * 3);
    const asphaltUvs = new Float32Array(ringPts.length * 2);
    for (let i = 0; i < ringPts.length; i++) {
      const pt = ringPts[i];
      asphaltPositions[i * 3] = pt.x;
      asphaltPositions[i * 3 + 1] = culAsphaltY;
      asphaltPositions[i * 3 + 2] = pt.z;
      asphaltUvs[i * 2] = pt.x / 4.0;
      asphaltUvs[i * 2 + 1] = pt.z / 4.0;
    }

    const asphaltGeom = new THREE.BufferGeometry();
    asphaltGeom.setAttribute('position', new THREE.BufferAttribute(asphaltPositions, 3));
    asphaltGeom.setAttribute('uv', new THREE.BufferAttribute(asphaltUvs, 2));
    asphaltGeom.setIndex(asphaltIndices);
    asphaltGeom.computeVertexNormals();
    asphaltGeom.computeTangents();

    const asphaltMat = RoadMaterialHelper.getIntersectionMaterial(node, graph);
    asphaltMat.side = THREE.DoubleSide;
    asphaltMat.depthWrite = true;
    asphaltMat.polygonOffset = true;
    asphaltMat.polygonOffsetFactor = -1;
    asphaltMat.polygonOffsetUnits = -1;

    const mesh = new THREE.Mesh(asphaltGeom, asphaltMat);
    mesh.receiveShadow = true;
    mesh.name = `CulDeSac_${node.id}`;
    mesh.userData = { nodeId: node.id, type: 'cul_de_sac' };

    const mats = this.getCulDeSacMaterials();
    const freezeMesh = (m: THREE.Mesh) => {
      m.matrixAutoUpdate = false;
      m.updateMatrix();
      m.updateMatrixWorld(true);
    };

    // 2. Outer Sidewalk & Curb Wrap (leaving throat clear along incoming road tangent)
    const dir = graph.getEdgeIncidentTangent(edge, node.id);
    const dirLen = Math.hypot(dir.x, dir.z) || 1;
    const dx = dir.x / dirLen;
    const dz = dir.z / dirLen;
    const rx = -dz;
    const rz = dx;
    const incomingAngle = Math.atan2(dz, dx);
    const halfW = profile.width * 0.5;
    const halfOpenAngle = Math.asin(Math.min(0.95, halfW / metrics.asphaltRadius));
    const startAngle = incomingAngle + halfOpenAngle;
    const endAngle = incomingAngle + Math.PI * 2 - halfOpenAngle;
    const arcSpan = endAngle - startAngle;
    const outerHalfW = halfW + (profile.sidewalkWidth > 0 ? profile.sidewalkWidth : metrics.sidewalkWidth);
    const canSeparateOuterArc = outerHalfW < metrics.outerRadius - 0.01;
    const outerHalfAngle = canSeparateOuterArc
      ? Math.asin(Math.min(0.95, outerHalfW / metrics.outerRadius))
      : halfOpenAngle;
    const outStartAngle = incomingAngle + outerHalfAngle;
    const outEndAngle = incomingAngle + Math.PI * 2 - outerHalfAngle;
    const outArcSpan = outEndAngle - outStartAngle;
    const arcSegs = 28;
    const swHeight = edge.type === 'local' ? Math.max(0.16, profile.curbHeight || 0.16) : 0.14;
    const swStep = Math.max(0.10, swHeight - 0.06);

    if (arcSpan > 0.2) {
      const swPts: THREE.Vector3[] = [];
      const swIndices: number[] = [];
      const curbLipPositions: number[] = [];
      const curbLipIndices: number[] = [];
      const skirtPositions: number[] = [];
      const skirtIndices: number[] = [];

      for (let s = 0; s <= arcSegs; s++) {
        const frac = s / arcSegs;
        const aIn = startAngle + frac * arcSpan;
        const aOut = outStartAngle + frac * outArcSpan;
        swPts.push(new THREE.Vector3(cx + Math.cos(aIn) * metrics.asphaltRadius, 0, cz + Math.sin(aIn) * metrics.asphaltRadius));
        swPts.push(new THREE.Vector3(cx + Math.cos(aOut) * metrics.outerRadius, 0, cz + Math.sin(aOut) * metrics.outerRadius));
      }
      const neckDist = metrics.neckTrimDistance;
      const roadOutPlusIdx = swPts.length;
      const roadOutPlus = new THREE.Vector3(
        cx + dx * neckDist + rx * outerHalfW,
        0,
        cz + dz * neckDist + rz * outerHalfW
      );
      swPts.push(roadOutPlus);
      const roadOutMinusIdx = swPts.length;
      const roadOutMinus = new THREE.Vector3(
        cx + dx * neckDist - rx * outerHalfW,
        0,
        cz + dz * neckDist - rz * outerHalfW
      );
      swPts.push(roadOutMinus);

      for (let s = 0; s < arcSegs; s++) {
        const b = s * 2;
        swIndices.push(b, b + 1, b + 3);
        swIndices.push(b, b + 3, b + 2);
      }
      // Seal triangular throat transitions between straight road sidewalk end and circular bulb outer arc
      if (canSeparateOuterArc) {
        swIndices.push(0, roadOutPlusIdx, 1);
        const lastInIdx = arcSegs * 2;
        swIndices.push(lastInIdx, lastInIdx + 1, roadOutMinusIdx);
      }
      this.enforceUpwardWinding(swPts, swIndices);

      const swPosArr = new Float32Array(swPts.length * 3);
      const swUvArr = new Float32Array(swPts.length * 2);
      for (let i = 0; i < swPts.length; i++) {
        const pt = swPts[i];
        swPosArr[i * 3] = pt.x;
        swPosArr[i * 3 + 1] = culAsphaltY + swStep;
        swPosArr[i * 3 + 2] = pt.z;
        swUvArr[i * 2] = pt.x * 0.25;
        swUvArr[i * 2 + 1] = pt.z * 0.25;
      }

      const swGeom = new THREE.BufferGeometry();
      swGeom.setAttribute('position', new THREE.BufferAttribute(swPosArr, 3));
      swGeom.setAttribute('uv', new THREE.BufferAttribute(swUvArr, 2));
      swGeom.setIndex(swIndices);
      swGeom.computeVertexNormals();
      const swMesh = new THREE.Mesh(
        swGeom,
        edge.type === 'local' ? mats.sidewalk : mats.curb
      );
      swMesh.name = `CulDeSacSidewalk_${node.id}`;
      swMesh.receiveShadow = true;
      swMesh.castShadow = true;
      freezeMesh(swMesh);
      mesh.add(swMesh);

      // Inner curb lip facing turnaround asphalt
      for (let s = 0; s < arcSegs; s++) {
        const in0 = swPts[s * 2];
        const in1 = swPts[(s + 1) * 2];

        const cBase = curbLipPositions.length / 3;
        curbLipPositions.push(in0.x, culAsphaltY, in0.z);
        curbLipPositions.push(in0.x, culAsphaltY + swStep, in0.z);
        curbLipPositions.push(in1.x, culAsphaltY, in1.z);
        curbLipPositions.push(in1.x, culAsphaltY + swStep, in1.z);
        curbLipIndices.push(cBase, cBase + 1, cBase + 2);
        curbLipIndices.push(cBase + 1, cBase + 3, cBase + 2);
      }

      // Outer terrain retaining skirt including throat flares
      if (terrain) {
        const outerLoop: THREE.Vector3[] = canSeparateOuterArc ? [roadOutPlus] : [];
        for (let s = 0; s <= arcSegs; s++) {
          outerLoop.push(swPts[s * 2 + 1]);
        }
        if (canSeparateOuterArc) {
          outerLoop.push(roadOutMinus);
        }
        for (let s = 0; s < outerLoop.length - 1; s++) {
          const out0 = outerLoop[s];
          const out1 = outerLoop[s + 1];
          const yOut0 = Math.min(terrain.getHeightAt(out0.x, out0.z), culAsphaltY);
          const yOut1 = Math.min(terrain.getHeightAt(out1.x, out1.z), culAsphaltY);
          const kBase = skirtPositions.length / 3;
          skirtPositions.push(out0.x, culAsphaltY + swStep - 0.01, out0.z);
          skirtPositions.push(out0.x, yOut0 - 1.8, out0.z);
          skirtPositions.push(out1.x, culAsphaltY + swStep - 0.01, out1.z);
          skirtPositions.push(out1.x, yOut1 - 1.8, out1.z);
          skirtIndices.push(kBase, kBase + 1, kBase + 2);
          skirtIndices.push(kBase + 1, kBase + 3, kBase + 2);
        }
      }

      if (curbLipPositions.length > 0) {
        const curbUvs = new Float32Array((curbLipPositions.length / 3) * 2);
        for (let i = 0; i < curbLipPositions.length; i += 3) {
          const vi = i / 3;
          curbUvs[vi * 2] = (curbLipPositions[i] + curbLipPositions[i + 2]) * 0.25;
          curbUvs[vi * 2 + 1] = curbLipPositions[i + 1];
        }
        const curbGeom = new THREE.BufferGeometry();
        curbGeom.setAttribute('position', new THREE.Float32BufferAttribute(curbLipPositions, 3));
        curbGeom.setAttribute('uv', new THREE.BufferAttribute(curbUvs, 2));
        curbGeom.setIndex(curbLipIndices);
        curbGeom.computeVertexNormals();
        const curbMesh = new THREE.Mesh(curbGeom, mats.curb);
        curbMesh.name = `CulDeSacCurb_${node.id}`;
        curbMesh.receiveShadow = true;
        freezeMesh(curbMesh);
        mesh.add(curbMesh);
      }

      if (skirtPositions.length > 0) {
        const skirtUvs = new Float32Array((skirtPositions.length / 3) * 2);
        for (let i = 0; i < skirtPositions.length; i += 3) {
          const vi = i / 3;
          skirtUvs[vi * 2] = (skirtPositions[i] + skirtPositions[i + 2]) * 0.25;
          skirtUvs[vi * 2 + 1] = skirtPositions[i + 1];
        }
        const skirtGeom = new THREE.BufferGeometry();
        skirtGeom.setAttribute('position', new THREE.Float32BufferAttribute(skirtPositions, 3));
        skirtGeom.setAttribute('uv', new THREE.BufferAttribute(skirtUvs, 2));
        skirtGeom.setIndex(skirtIndices);
        skirtGeom.computeVertexNormals();
        const skirtMesh = new THREE.Mesh(skirtGeom, this.getEmbankmentMaterial());
        skirtMesh.name = `CulDeSacSkirt_${node.id}`;
        skirtMesh.receiveShadow = true;
        skirtMesh.castShadow = true;
        freezeMesh(skirtMesh);
        mesh.add(skirtMesh);
      }
    }

    // 3. Central Planter Island (curb border + grass turf mound + central shade tree)
    const centerY = culAsphaltY - 0.06;
    const islandCurbH = 0.24;
    const islandSegs = 24;
    const islandInnerR = Math.max(0.5, metrics.islandRadius - 0.22);

    const islandRingGeom = new THREE.RingGeometry(islandInnerR, metrics.islandRadius, islandSegs);
    islandRingGeom.rotateX(-Math.PI / 2);
    const islandRingMesh = new THREE.Mesh(islandRingGeom, mats.curb);
    islandRingMesh.position.set(cx, centerY + islandCurbH, cz);
    islandRingMesh.name = `CulDeSacIslandCurbTop_${node.id}`;
    islandRingMesh.receiveShadow = true;
    freezeMesh(islandRingMesh);
    mesh.add(islandRingMesh);

    const islandWallGeom = new THREE.CylinderGeometry(
      metrics.islandRadius,
      metrics.islandRadius,
      islandCurbH - 0.05,
      islandSegs,
      1,
      true
    );
    const islandWallMesh = new THREE.Mesh(islandWallGeom, mats.curb);
    islandWallMesh.position.set(cx, centerY + (islandCurbH + 0.05) * 0.5, cz);
    islandWallMesh.name = `CulDeSacIslandCurbWall_${node.id}`;
    islandWallMesh.receiveShadow = true;
    islandWallMesh.castShadow = true;
    freezeMesh(islandWallMesh);
    mesh.add(islandWallMesh);

    const grassGeom = new THREE.CylinderGeometry(
      islandInnerR * 0.85,
      islandInnerR + 0.03,
      0.08,
      islandSegs
    );
    const grassMesh = new THREE.Mesh(grassGeom, mats.grass);
    grassMesh.position.set(cx, centerY + islandCurbH + 0.02, cz);
    grassMesh.name = `CulDeSacIslandGrass_${node.id}`;
    grassMesh.receiveShadow = true;
    freezeMesh(grassMesh);
    mesh.add(grassMesh);

    // Central Shade Tree on island (grounded botanical crown & branching trunk — never a floating bright-green sphere)
    const treeScale = edge.type === 'alley' ? 0.72 : 0.95;
    const trunkH = 1.65 * treeScale;
    const trunkGeom = new THREE.CylinderGeometry(0.14 * treeScale, 0.24 * treeScale, trunkH + 0.2, 8);
    const trunkMesh = new THREE.Mesh(trunkGeom, mats.trunk);
    trunkMesh.position.set(cx, centerY + islandCurbH + trunkH * 0.5 - 0.05, cz);
    trunkMesh.name = `CulDeSacIslandTreeTrunk_${node.id}`;
    trunkMesh.castShadow = true;
    trunkMesh.receiveShadow = true;
    freezeMesh(trunkMesh);
    mesh.add(trunkMesh);

    // Connecting structural boughs anchoring foliage crown firmly to the trunk
    const boughSpecs: Array<[number, number, number]> = [
      [0.36, 0.48, 0.22],
      [-0.38, -0.45, -0.24],
    ];
    boughSpecs.forEach(([tiltZ, tiltX, az], bIdx) => {
      const bLen = 1.05 * treeScale;
      const bGeo = new THREE.CylinderGeometry(0.06 * treeScale, 0.11 * treeScale, bLen, 6);
      bGeo.translate(0, bLen * 0.5, 0);
      bGeo.rotateZ(tiltZ);
      bGeo.rotateX(tiltX);
      bGeo.rotateY(az);
      const bMesh = new THREE.Mesh(bGeo, mats.trunk);
      bMesh.position.set(cx, centerY + islandCurbH + trunkH * 0.78, cz);
      bMesh.name = `CulDeSacIslandTreeBranch_${node.id}_${bIdx}`;
      bMesh.castShadow = true;
      freezeMesh(bMesh);
      mesh.add(bMesh);
    });

    const canopyOffsets: Array<[number, number, number, number, number]> = [
      [0, trunkH + 0.62 * treeScale, 0, 1.36 * treeScale, 0.72],
      [-0.64 * treeScale, trunkH + 0.34 * treeScale, 0.36 * treeScale, 0.96 * treeScale, 0.70],
      [0.60 * treeScale, trunkH + 0.38 * treeScale, -0.34 * treeScale, 0.98 * treeScale, 0.70],
      [0.12 * treeScale, trunkH + 0.30 * treeScale, 0.58 * treeScale, 0.84 * treeScale, 0.68],
    ];
    canopyOffsets.forEach(([ox, oy, oz, rad, ySquash], idx) => {
      const foliageGeom = new THREE.DodecahedronGeometry(rad, 1);
      foliageGeom.scale(1.0, ySquash, 1.0);
      const foliageMesh = new THREE.Mesh(foliageGeom, mats.foliage);
      foliageMesh.position.set(cx + ox, centerY + islandCurbH + oy, cz + oz);
      foliageMesh.name = `CulDeSacIslandTreeCanopy_${node.id}_${idx}`;
      foliageMesh.castShadow = true;
      foliageMesh.receiveShadow = true;
      freezeMesh(foliageMesh);
      mesh.add(foliageMesh);
    });

    freezeMesh(mesh);
    return mesh;
  }

  /**
   * Builds a landscaped circular Nusantara Roundabout (Bundaran) with circular asphalt carriageway,
   * dashed lane markings, curbed central planter island, ornamental flowerbed, and Nusantara shade tree.
   * Automatically excludes APILL red-light poles so traffic circulates smoothly.
   */
  public static buildRoundaboutMesh(
    node: RoadNode,
    graph: RoadGraph,
    terrain?: Terrain
  ): THREE.Mesh | null {
    if (!node || node.connectedEdgeIds.length < 3) return null;

    const metrics = this.getRoundaboutMetrics(node, graph);
    const cx = node.position.x;
    const cz = node.position.z;
    const radialSegments = 40;

    const ringPts: THREE.Vector3[] = [];
    const innerR = Math.max(2.0, metrics.islandRadius - 0.15);
    const midR = metrics.circulationRadius;
    const outerR = metrics.outerAsphaltRadius;
    const ringsR = [innerR, midR, outerR];

    for (const r of ringsR) {
      for (let s = 0; s < radialSegments; s++) {
        const a = (s / radialSegments) * Math.PI * 2;
        ringPts.push(new THREE.Vector3(cx + Math.cos(a) * r, 0, cz + Math.sin(a) * r));
      }
    }

    const asphaltY = this.getJunctionAsphaltY(node, graph, terrain, ringPts);
    const elevOffset = node.elevationOffset ?? 0;

    const indices: number[] = [];
    for (let ringIdx = 0; ringIdx < ringsR.length - 1; ringIdx++) {
      const rA = ringIdx * radialSegments;
      const rB = (ringIdx + 1) * radialSegments;
      for (let s = 0; s < radialSegments; s++) {
        const nextS = (s + 1) % radialSegments;
        indices.push(rA + s, rB + s, rB + nextS);
        indices.push(rA + s, rB + nextS, rA + nextS);
      }
    }
    this.enforceUpwardWinding(ringPts, indices);

    const positions = new Float32Array(ringPts.length * 3);
    const uvs = new Float32Array(ringPts.length * 2);
    for (let i = 0; i < ringPts.length; i++) {
      const pt = ringPts[i];
      positions[i * 3] = pt.x;
      positions[i * 3 + 1] = asphaltY;
      positions[i * 3 + 2] = pt.z;
      uvs[i * 2] = pt.x / 4.0;
      uvs[i * 2 + 1] = pt.z / 4.0;
    }

    const asphaltGeom = new THREE.BufferGeometry();
    asphaltGeom.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    asphaltGeom.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
    asphaltGeom.setIndex(indices);
    asphaltGeom.computeVertexNormals();
    asphaltGeom.computeTangents();

    const asphaltMat = RoadMaterialHelper.getIntersectionMaterial(node, graph);
    asphaltMat.side = THREE.DoubleSide;
    asphaltMat.depthWrite = true;
    asphaltMat.polygonOffset = true;
    asphaltMat.polygonOffsetFactor = -1;
    asphaltMat.polygonOffsetUnits = -1;

    const mesh = new THREE.Mesh(asphaltGeom, asphaltMat);
    mesh.receiveShadow = true;
    mesh.name = `Roundabout_${node.id}`;
    mesh.userData = {
      nodeId: node.id,
      type: 'roundabout',
      isRoundabout: true,
      islandRadius: metrics.islandRadius,
      outerAsphaltRadius: metrics.outerAsphaltRadius,
      circulationRadius: metrics.circulationRadius,
    };

    const mats = this.getCulDeSacMaterials();
    const freezeMesh = (m: THREE.Object3D) => {
      m.matrixAutoUpdate = false;
      m.updateMatrix();
      m.updateMatrixWorld(true);
    };

    // 1. Dashed circular lane markings around roundabout carriageway
    const dashCount = 24;
    const dashPositions: number[] = [];
    const dashIndices: number[] = [];
    const dashHalfW = 0.09;
    let dVert = 0;
    for (let d = 0; d < dashCount; d++) {
      const a0 = (d / dashCount) * Math.PI * 2;
      const a1 = ((d + 0.55) / dashCount) * Math.PI * 2;
      const rIn = midR - dashHalfW;
      const rOut = midR + dashHalfW;
      const yMark = asphaltY + 0.025;
      dashPositions.push(
        cx + Math.cos(a0) * rIn, yMark, cz + Math.sin(a0) * rIn,
        cx + Math.cos(a0) * rOut, yMark, cz + Math.sin(a0) * rOut,
        cx + Math.cos(a1) * rIn, yMark, cz + Math.sin(a1) * rIn,
        cx + Math.cos(a1) * rOut, yMark, cz + Math.sin(a1) * rOut
      );
      dashIndices.push(dVert, dVert + 1, dVert + 2, dVert + 1, dVert + 3, dVert + 2);
      dVert += 4;
    }
    const dashGeom = new THREE.BufferGeometry();
    dashGeom.setAttribute('position', new THREE.Float32BufferAttribute(dashPositions, 3));
    dashGeom.setIndex(dashIndices);
    dashGeom.computeVertexNormals();
    const dashMesh = new THREE.Mesh(dashGeom, RoadMaterialHelper.getWhiteMarkingMaterial());
    dashMesh.name = `RoundaboutLaneMarkings_${node.id}`;
    freezeMesh(dashMesh);
    mesh.add(dashMesh);

    // 2. Landscaped Central Island (Concrete Curb + Lush Turf + Pastel Flower Ring + Nusantara Shade Tree)
    const islandGroup = new THREE.Group();
    islandGroup.name = `RoundaboutCenterIsland_${node.id}`;
    const islandCurbH = 0.28;
    const islandSegs = 32;
    const curbInnerR = Math.max(1.2, metrics.islandRadius - 0.35);

    const curbTopGeo = new THREE.RingGeometry(curbInnerR, metrics.islandRadius, islandSegs);
    curbTopGeo.rotateX(-Math.PI / 2);
    const curbTop = new THREE.Mesh(curbTopGeo, mats.curb);
    curbTop.position.set(cx, asphaltY + islandCurbH, cz);
    curbTop.receiveShadow = true;
    islandGroup.add(curbTop);

    const curbWallGeo = new THREE.CylinderGeometry(
      metrics.islandRadius,
      metrics.islandRadius + 0.06,
      islandCurbH,
      islandSegs,
      1,
      true
    );
    const curbWall = new THREE.Mesh(curbWallGeo, mats.curb);
    curbWall.position.set(cx, asphaltY + islandCurbH * 0.5, cz);
    curbWall.castShadow = true;
    curbWall.receiveShadow = true;
    islandGroup.add(curbWall);

    const grassGeo = new THREE.CylinderGeometry(curbInnerR * 0.92, curbInnerR + 0.04, 0.16, islandSegs);
    const grassMesh = new THREE.Mesh(grassGeo, mats.grass);
    grassMesh.position.set(cx, asphaltY + islandCurbH + 0.05, cz);
    grassMesh.receiveShadow = true;
    islandGroup.add(grassMesh);

    // Nusantara decorative stone plinth + Seal Blue & Crimson Pink landscape planter ring
    const plinthR = Math.max(1.1, curbInnerR * 0.42);
    const plinthGeo = new THREE.CylinderGeometry(plinthR * 0.85, plinthR, 0.42, 16);
    if (!this.roundaboutPlinthMaterial) {
      this.roundaboutPlinthMaterial = new THREE.MeshStandardMaterial({
        color: 0xd3effa,
        roughness: 0.72,
        metalness: 0.04,
      });
      this.roundaboutPlinthMaterial.userData.isSharedMaterial = true;
    }
    const plinthMesh = new THREE.Mesh(plinthGeo, this.roundaboutPlinthMaterial);
    plinthMesh.position.set(cx, asphaltY + islandCurbH + 0.28, cz);
    plinthMesh.castShadow = true;
    plinthMesh.receiveShadow = true;
    islandGroup.add(plinthMesh);

    // Ornamental tropical shrub accents around plinth (Crimson Pink bougainvillea clusters)
    if (!this.roundaboutFlowerMaterial) {
      this.roundaboutFlowerMaterial = new THREE.MeshStandardMaterial({
        color: 0xfc8296,
        roughness: 0.82,
        metalness: 0.0,
      });
      this.roundaboutFlowerMaterial.userData.isSharedMaterial = true;
    }
    const bushRingR = Math.max(1.5, curbInnerR * 0.68);
    for (let b = 0; b < 6; b++) {
      const ang = (b / 6) * Math.PI * 2;
      const bush = new THREE.Mesh(new THREE.IcosahedronGeometry(0.45, 1), this.roundaboutFlowerMaterial);
      bush.position.set(
        cx + Math.cos(ang) * bushRingR,
        asphaltY + islandCurbH + 0.34,
        cz + Math.sin(ang) * bushRingR
      );
      bush.scale.set(1.15, 0.72, 1.15);
      bush.castShadow = true;
      islandGroup.add(bush);
    }

    // Central Nusantara Shade Tree (Beringin Kurung / Tabebuya silhouette)
    const trunkH = 2.8;
    const trunkMesh = new THREE.Mesh(new THREE.CylinderGeometry(0.18, 0.28, trunkH, 8), mats.trunk);
    trunkMesh.position.set(cx, asphaltY + islandCurbH + 0.45 + trunkH * 0.5, cz);
    trunkMesh.castShadow = true;
    islandGroup.add(trunkMesh);

    const canopySpecs: Array<[number, number, number, number]> = [
      [0, trunkH + 1.35, 0, 1.85],
      [-0.95, trunkH + 0.85, 0.55, 1.25],
      [0.92, trunkH + 0.90, -0.52, 1.30],
      [0.15, trunkH + 0.95, -0.95, 1.15],
    ];
    for (const [ox, oy, oz, r] of canopySpecs) {
      const canopy = new THREE.Mesh(new THREE.IcosahedronGeometry(r, 1), mats.foliage);
      canopy.position.set(cx + ox, asphaltY + islandCurbH + 0.45 + oy, cz + oz);
      canopy.castShadow = true;
      canopy.receiveShadow = true;
      islandGroup.add(canopy);
    }

    islandGroup.traverse(freezeMesh);
    mesh.add(islandGroup);

    // 3. Elevated Viaduct Support Pier if elevated, or retaining embankment skirt on ground slopes
    if (elevOffset >= 2.5) {
      const slabH = 0.65;
      const slabGeo = new THREE.CylinderGeometry(outerR + 0.25, outerR - 0.15, slabH, 32);
      const slabMesh = new THREE.Mesh(slabGeo, mats.curb);
      slabMesh.name = `RoundaboutViaductSlab_${node.id}`;
      slabMesh.position.set(cx, asphaltY - slabH * 0.5 - 0.02, cz);
      slabMesh.castShadow = true;
      slabMesh.receiveShadow = true;
      freezeMesh(slabMesh);
      mesh.add(slabMesh);

      this.attachElevatedJunctionPierOrStraddle(
        mesh,
        node,
        graph,
        terrain,
        asphaltY - slabH,
        outerR + 1.5,
        1.4,
        'RoundaboutViaductPier',
        [],
        mats.curb
      );
    } else if (terrain) {
      const skirtPositions: number[] = [];
      const skirtIndices: number[] = [];
      for (let s = 0; s < radialSegments; s++) {
        const nextS = (s + 1) % radialSegments;
        const p0 = ringPts[2 * radialSegments + s];
        const p1 = ringPts[2 * radialSegments + nextS];
        const gy0 = terrain.getHeightAt(p0.x, p0.z);
        const gy1 = terrain.getHeightAt(p1.x, p1.z);
        const base = skirtPositions.length / 3;
        skirtPositions.push(p0.x, asphaltY - 0.005, p0.z);
        skirtPositions.push(p0.x, Math.min(gy0, asphaltY) - 1.6, p0.z);
        skirtPositions.push(p1.x, asphaltY - 0.005, p1.z);
        skirtPositions.push(p1.x, Math.min(gy1, asphaltY) - 1.6, p1.z);
        skirtIndices.push(base, base + 1, base + 2, base + 1, base + 3, base + 2);
      }
      const skirtGeom = new THREE.BufferGeometry();
      skirtGeom.setAttribute('position', new THREE.Float32BufferAttribute(skirtPositions, 3));
      skirtGeom.setIndex(skirtIndices);
      skirtGeom.computeVertexNormals();
      const skirtMesh = new THREE.Mesh(skirtGeom, this.getEmbankmentMaterial());
      skirtMesh.name = `RoundaboutSkirt_${node.id}`;
      skirtMesh.receiveShadow = true;
      freezeMesh(skirtMesh);
      mesh.add(skirtMesh);
    }

    freezeMesh(mesh);
    return mesh;
  }

  public static buildIntersectionMesh(node: RoadNode, graph: RoadGraph, terrain?: Terrain): THREE.Mesh | null {
    if (node.connectedEdgeIds.length < 2 || !graph.isJunctionNode(node.id)) return null;

    // 1-Click Landscaped Roundabout replaces standard signalized intersection geometry
    if (node.isRoundabout && node.connectedEdgeIds.length >= 3) {
      return this.buildRoundaboutMesh(node, graph, terrain);
    }

    // Collect connected edges and their true incident tangent directions from node
    const edgeData: { edgeId: string; dir: THREE.Vector3; width: number; angle: number; type: RoadType }[] = [];

    for (const edgeId of node.connectedEdgeIds) {
      const edge = graph.edges.get(edgeId);
      if (!edge) continue;

      const profile = { ...ROAD_PROFILES[edge.type], ...edge.customProfile };
      const otherNodeId = edge.startNodeId === node.id ? edge.endNodeId : edge.startNodeId;
      const otherNode = graph.nodes.get(otherNodeId);
      if (!otherNode) continue;

      // Incident tangent pointing AWAY from node along the Bezier curve/line
      const dir = graph.getEdgeIncidentTangent(edge, node.id);
      const angle = Math.atan2(dir.z, dir.x);
      edgeData.push({ edgeId, dir, width: profile.width, angle, type: edge.type });
    }

    if (edgeData.length < 2) return null;

    // Sort edges counter-clockwise by angle
    edgeData.sort((a, b) => a.angle - b.angle);

    const maxW = Math.max(...edgeData.map((e) => e.width));
    const radius = maxW * 0.52;

    let meshPoints: THREE.Vector3[] = [];
    let ringPoints: THREE.Vector3[] = [];
    let geometry: THREE.BufferGeometry | null = null;
    let intersectionAsphaltY = 0;

    const core = WasmCoreBridge.getShared();
    let builtViaWasm = false;
    if (core && typeof core.exports.junc_build_deck === 'function' && edgeData.length <= 16) {
      const ex = core.exports;
      ex.junc_reset_arms();
      for (const ed of edgeData) {
        ex.junc_add_arm(ed.dir.x, ed.dir.z, ed.width, ed.angle);
      }
      const idxCount = ex.junc_build_deck(node.position.x, node.position.z, 0.0);
      const vertCount = ex.junc_vert_count();
      if (idxCount > 0 && vertCount >= 3) {
        const posArr = core.f32View(ex.junc_positions_ptr(), vertCount * 3);
        for (let i = 0; i < vertCount; i++) {
          meshPoints.push(new THREE.Vector3(posArr[i * 3], 0, posArr[i * 3 + 2]));
        }
        // Star-shaped layout stores [hub, midRing(n), outerRing(n)], Ear-clip stores [outerRing(n)]
        if (vertCount > 5 && (vertCount - 1) % 2 === 0 && Math.hypot(meshPoints[0].x - node.position.x, meshPoints[0].z - node.position.z) < 1e-3) {
          const halfN = (vertCount - 1) / 2;
          ringPoints = meshPoints.slice(1 + halfN);
        } else {
          ringPoints = meshPoints;
        }
        intersectionAsphaltY = this.getJunctionAsphaltY(node, graph, terrain, meshPoints);
        ex.junc_set_deck_y(intersectionAsphaltY);
        geometry = WasmGeometryBridge.extractIndexedGeometry(core, {
          posPtr: ex.junc_positions_ptr(),
          normPtr: ex.junc_normals_ptr(),
          uvPtr: ex.junc_uvs_ptr(),
          colPtr: null,
          idxPtr: ex.junc_indices_ptr(),
          vertCount,
          indexCount: idxCount,
        }, { includeUv: true });
        geometry.computeTangents();
        builtViaWasm = true;
      }
    }

    if (!builtViaWasm) {
    // Build boundary polygon vertices around the intersection with smooth inner fillets and outer corner arcs
    const polyPoints: THREE.Vector3[] = [];

    for (let i = 0; i < edgeData.length; i++) {
      const curr = edgeData[i];
      const next = edgeData[(i + 1) % edgeData.length];

      // Perpendicular lateral vector for curr edge (pointing to right)
      const right = new THREE.Vector3(-curr.dir.z, 0, curr.dir.x).normalize();
      const halfW = curr.width * 0.5;

      // Corner start: Right side of current edge at intersection boundary
      const p1 = node.position.clone().addScaledVector(curr.dir, radius).addScaledVector(right, halfW);

      // Perpendicular lateral vector for next edge (pointing to left)
      const nextLeft = new THREE.Vector3(next.dir.z, 0, -next.dir.x).normalize();
      const nextHalfW = next.width * 0.5;

      // Corner end: Left side of next edge at intersection boundary
      const p2 = node.position.clone().addScaledVector(next.dir, radius).addScaledVector(nextLeft, nextHalfW);

      let dAngle = next.angle - curr.angle;
      if (dAngle < 0) dAngle += Math.PI * 2;

      polyPoints.push(p1);

      // Inner corner fillet (< 155 deg, e.g. ~90 deg perempatan / pertigaan corner)
      if (dAngle > 0.35 && dAngle < 2.7) {
        const cx = node.position.x;
        const cz = node.position.z;
        const crossXZ = (a: THREE.Vector3, b: THREE.Vector3): number =>
          (a.z - cz) * (b.x - cx) - (a.x - cx) * (b.z - cz);
        const chordCross = crossXZ(p1, p2);

        if (chordCross < -1e-3) {
          let cornerTarget = node.position.clone()
            .addScaledVector(right, halfW * 0.95)
            .addScaledVector(nextLeft, nextHalfW * 0.95);

          // Clamp cornerTarget inside the [p1, p2] angular sector on skewed/asymmetric junctions
          if (crossXZ(p1, cornerTarget) >= -1e-3 || crossXZ(cornerTarget, p2) >= -1e-3) {
            cornerTarget = new THREE.Vector3(
              cx + ((p1.x - cx) + (p2.x - cx)) * 0.44,
              0,
              cz + ((p1.z - cz) + (p2.z - cz)) * 0.44
            );
          }

          const evalFillet = (tF: number): THREE.Vector3 => {
            const u = 1 - tF;
            return new THREE.Vector3(
              u * u * p1.x + 2 * u * tF * cornerTarget.x + tF * tF * p2.x,
              0,
              u * u * p1.z + 2 * u * tF * cornerTarget.z + tF * tF * p2.z
            );
          };

          const b1 = evalFillet(0.35);
          const b2 = evalFillet(0.65);
          if (crossXZ(p1, b1) < -1e-4 && crossXZ(b1, b2) < -1e-4 && crossXZ(b2, p2) < -1e-4) {
            polyPoints.push(b1);
            polyPoints.push(b2);
          }
        }
      } else if (dAngle > Math.PI + 0.05 && dAngle < Math.PI * 2 - 0.35) {
        // Outer corner arc on 2-edge bends / obtuse junctions so outside shoulder never notches inward
        const midAngle = curr.angle + dAngle * 0.5;
        const bisector = new THREE.Vector3(Math.cos(midAngle), 0, Math.sin(midAngle));
        const halfReflex = (Math.PI * 2 - dAngle) * 0.5;
        const outerDist = Math.min(
          radius * 1.18,
          Math.max(halfW, nextHalfW) / Math.max(0.45, Math.sin(halfReflex))
        );
        const outerTarget = node.position.clone().addScaledVector(bisector, outerDist * 1.35);

        for (const tArc of [0.25, 0.5, 0.75]) {
          const u = 1 - tArc;
          const arcPt = new THREE.Vector3(
            u * u * p1.x + 2 * u * tArc * outerTarget.x + tArc * tArc * p2.x,
            0,
            u * u * p1.z + 2 * u * tArc * outerTarget.z + tArc * tArc * p2.z
          );
          polyPoints.push(arcPt);
        }
      }

      polyPoints.push(p2);
    }

    // Deduplicate coincident sequential boundary vertices so degenerate zero-area triangles cannot occur
    ringPoints = [];
    for (const p of polyPoints) {
      if (ringPoints.length === 0 || p.distanceToSquared(ringPoints[ringPoints.length - 1]) > 1e-4) {
        ringPoints.push(p);
      }
    }
    if (ringPoints.length > 2 && ringPoints[0].distanceToSquared(ringPoints[ringPoints.length - 1]) <= 1e-4) {
      ringPoints.pop();
    }
    if (ringPoints.length < 3) return null;

    // Check if outer boundary is cleanly star-shaped around center hub so we can subdivide radially
    const centerPt = new THREE.Vector3(node.position.x, 0, node.position.z);
    let starSign = 0;
    let isStarShaped = true;
    const nRingLocal = ringPoints.length;
    for (let k = 0; k < nRingLocal; k++) {
      const a = ringPoints[k];
      const b = ringPoints[(k + 1) % nRingLocal];
      const crossY = (a.z - centerPt.z) * (b.x - centerPt.x) - (a.x - centerPt.x) * (b.z - centerPt.z);
      if (Math.abs(crossY) < 1e-4) {
        isStarShaped = false;
        break;
      }
      const sgn = crossY > 0 ? 1 : -1;
      if (starSign === 0) starSign = sgn;
      else if (starSign !== sgn) {
        isStarShaped = false;
        break;
      }
    }

    meshPoints = [];
    let indices: number[] = [];

    if (isStarShaped) {
      meshPoints.push(centerPt);
      for (let k = 0; k < nRingLocal; k++) {
        meshPoints.push(new THREE.Vector3().lerpVectors(centerPt, ringPoints[k], 0.52));
      }
      for (let k = 0; k < nRingLocal; k++) {
        meshPoints.push(ringPoints[k]);
      }

      for (let k = 0; k < nRingLocal; k++) {
        const nextK = (k + 1) % nRingLocal;
        const m0 = 1 + k;
        const m1 = 1 + nextK;
        const o0 = 1 + nRingLocal + k;
        const o1 = 1 + nRingLocal + nextK;

        indices.push(0, m0, m1);
        indices.push(m0, o0, o1);
        indices.push(m0, o1, m1);
      }
    } else {
      meshPoints = ringPoints;
      const flatCoords: number[] = [];
      for (const p of meshPoints) {
        flatCoords.push(p.x, p.z);
      }
      indices = earcut(flatCoords);
      if (!indices || indices.length === 0) return null;
    }

    // Ensure every triangle faces upward (+Y normal)
    for (let i = 0; i < indices.length; i += 3) {
      const i0 = indices[i];
      const i1 = indices[i + 1];
      const i2 = indices[i + 2];

      const x0 = meshPoints[i0].x;
      const z0 = meshPoints[i0].z;
      const x1 = meshPoints[i1].x;
      const z1 = meshPoints[i1].z;
      const x2 = meshPoints[i2].x;
      const z2 = meshPoints[i2].z;

      const ny = (z1 - z0) * (x2 - x0) - (x1 - x0) * (z2 - z0);
      if (ny < 0) {
        indices[i + 1] = i2;
        indices[i + 2] = i1;
      }
    }

    intersectionAsphaltY = this.getJunctionAsphaltY(node, graph, terrain, meshPoints);

    const positions = new Float32Array(meshPoints.length * 3);
    const uvs = new Float32Array(meshPoints.length * 2);

    for (let i = 0; i < meshPoints.length; i++) {
      const pt = meshPoints[i];
      positions[i * 3] = pt.x;
      positions[i * 3 + 1] = intersectionAsphaltY;
      positions[i * 3 + 2] = pt.z;

      uvs[i * 2] = pt.x / 4.0;
      uvs[i * 2 + 1] = pt.z / 4.0;
    }

    geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    geometry.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
    geometry.setIndex(indices);
    geometry.computeVertexNormals();
    geometry.computeTangents();
    }

    if (!geometry) return null;

    const nRing = ringPoints.length;

    const mat = RoadMaterialHelper.getIntersectionMaterial(node, graph);
    mat.side = THREE.DoubleSide;
    mat.depthWrite = true;
    mat.polygonOffset = true;
    mat.polygonOffsetFactor = -1;
    mat.polygonOffsetUnits = -1;

    const mesh = new THREE.Mesh(geometry, mat);
    mesh.receiveShadow = true;
    mesh.name = `Intersection_${node.id}`;
    mesh.userData = { nodeId: node.id, type: 'intersection' };

    const nodeElevOffset = node.elevationOffset ?? 0;

    // Elevated flyover junction: viaduct soffit + straddle-bent / clear pier instead of ground retaining skirt
    if (nodeElevOffset >= 2.5) {
      const mats = this.getCulDeSacMaterials();
      const slabH = 0.65;
      const slabGeo = new THREE.CylinderGeometry(radius * 1.05, radius * 0.92, slabH, 20);
      const slabMesh = new THREE.Mesh(slabGeo, mats.curb);
      slabMesh.name = `FlyoverIntersectionSlab_${node.id}`;
      slabMesh.position.set(node.position.x, intersectionAsphaltY - slabH * 0.5 - 0.02, node.position.z);
      slabMesh.castShadow = true;
      slabMesh.receiveShadow = true;
      slabMesh.matrixAutoUpdate = false;
      slabMesh.updateMatrix();
      slabMesh.updateMatrixWorld(true);
      mesh.add(slabMesh);

      const candidateNormals = edgeData.map((ed) => ({ x: -ed.dir.z, z: ed.dir.x }));
      this.attachElevatedJunctionPierOrStraddle(
        mesh,
        node,
        graph,
        terrain,
        intersectionAsphaltY - slabH,
        radius + 1.5,
        0.95,
        'FlyoverIntersectionPier',
        candidateNormals,
        mats.curb
      );
    } else if (terrain) {
      const skirtPositions: number[] = [];
      const skirtIndices: number[] = [];
      for (let k = 0; k < nRing; k++) {
        const p0 = ringPoints[k];
        const p1 = ringPoints[(k + 1) % nRing];
        const gy0 = terrain.getHeightAt(p0.x, p0.z);
        const gy1 = terrain.getHeightAt(p1.x, p1.z);
        if (gy0 < -0.20 && gy1 < -0.20 && intersectionAsphaltY < 0.10) continue;

        const base = (skirtPositions.length / 3);
        skirtPositions.push(p0.x, intersectionAsphaltY - 0.005, p0.z);
        skirtPositions.push(p0.x, Math.min(gy0, intersectionAsphaltY) - 2.2, p0.z);
        skirtPositions.push(p1.x, intersectionAsphaltY - 0.005, p1.z);
        skirtPositions.push(p1.x, Math.min(gy1, intersectionAsphaltY) - 2.2, p1.z);

        skirtIndices.push(base, base + 1, base + 2);
        skirtIndices.push(base + 1, base + 3, base + 2);
      }

      if (skirtPositions.length > 0) {
        const skirtUvs = new Float32Array((skirtPositions.length / 3) * 2);
        for (let i = 0; i < skirtPositions.length; i += 3) {
          const vi = i / 3;
          skirtUvs[vi * 2] = (skirtPositions[i] + skirtPositions[i + 2]) * 0.25;
          skirtUvs[vi * 2 + 1] = skirtPositions[i + 1];
        }
        const skirtGeom = new THREE.BufferGeometry();
        skirtGeom.setAttribute('position', new THREE.Float32BufferAttribute(skirtPositions, 3));
        skirtGeom.setAttribute('uv', new THREE.BufferAttribute(skirtUvs, 2));
        skirtGeom.setIndex(skirtIndices);
        skirtGeom.computeVertexNormals();
        const skirtMesh = new THREE.Mesh(skirtGeom, this.getEmbankmentMaterial());
        skirtMesh.name = `IntersectionSkirt_${node.id}`;
        skirtMesh.castShadow = true;
        skirtMesh.receiveShadow = true;
        skirtMesh.matrixAutoUpdate = false;
        skirtMesh.updateMatrix();
        skirtMesh.updateMatrixWorld(true);
        mesh.add(skirtMesh);
      }

      // Corner Sidewalk Aprons & Outer Retaining Skirts closing intersection sidewalk corners on hilly slopes
      const cornerApronPositions: number[] = [];
      const cornerApronUvs: number[] = [];
      const cornerApronIndices: number[] = [];
      const cornerSkirtPositions: number[] = [];
      const cornerSkirtUvs: number[] = [];
      const cornerSkirtIndices: number[] = [];
      let apV = 0;
      let skV = 0;

      for (let i = 0; i < edgeData.length; i++) {
        const curr = edgeData[i];
        const next = edgeData[(i + 1) % edgeData.length];
        let dAngle = next.angle - curr.angle;
        if (dAngle < 0) dAngle += Math.PI * 2;
        if (dAngle <= 0.35 || dAngle >= 3.55) continue;

        const currEdge = graph.edges.get(curr.edgeId);
        const nextEdge = graph.edges.get(next.edgeId);
        const currProf = currEdge ? { ...ROAD_PROFILES[currEdge.type], ...currEdge.customProfile } : ROAD_PROFILES[curr.type];
        const nextProf = nextEdge ? { ...ROAD_PROFILES[nextEdge.type], ...nextEdge.customProfile } : ROAD_PROFILES[next.type];
        const sw1 = currProf.sidewalkWidth || 0;
        const sw2 = nextProf.sidewalkWidth || 0;
        if (sw1 <= 0 && sw2 <= 0) continue;

        const right = new THREE.Vector3(-curr.dir.z, 0, curr.dir.x).normalize();
        const nextLeft = new THREE.Vector3(next.dir.z, 0, -next.dir.x).normalize();
        const hw1 = curr.width * 0.5;
        const hw2 = next.width * 0.5;
        const curbStep = Math.max(0.10, Math.max(currProf.curbHeight || 0.16, nextProf.curbHeight || 0.16) - 0.06);
        const apronY = intersectionAsphaltY + curbStep;

        const in1 = node.position.clone().addScaledVector(curr.dir, radius).addScaledVector(right, hw1);
        const out1 = node.position.clone().addScaledVector(curr.dir, radius).addScaledVector(right, hw1 + sw1);
        const in2 = node.position.clone().addScaledVector(next.dir, radius).addScaledVector(nextLeft, hw2);
        const out2 = node.position.clone().addScaledVector(next.dir, radius).addScaledVector(nextLeft, hw2 + sw2);

        // Straight-through side of a T-junction (dAngle ~ PI, 2.7..3.55 rad): bridge directly in a straight sidewalk band!
        const isStraightSide = dAngle >= 2.7;
        const midCorner = isStraightSide
          ? new THREE.Vector3((out1.x + out2.x) * 0.5, 0, (out1.z + out2.z) * 0.5)
          : node.position
              .clone()
              .addScaledVector(right, hw1 + sw1 * 0.72)
              .addScaledVector(nextLeft, hw2 + sw2 * 0.72);
        const innerCorner = isStraightSide
          ? new THREE.Vector3((in1.x + in2.x) * 0.5, 0, (in1.z + in2.z) * 0.5)
          : node.position
              .clone()
              .addScaledVector(right, hw1 * 0.95)
              .addScaledVector(nextLeft, hw2 * 0.95);
        const fMid = isStraightSide
          ? innerCorner
          : new THREE.Vector3(
              0.25 * in1.x + 0.5 * innerCorner.x + 0.25 * in2.x,
              0,
              0.25 * in1.z + 0.5 * innerCorner.z + 0.25 * in2.z
            );

        const poly = [in1, out1, midCorner, out2, in2, fMid];
        const baseIdx = apV;
        for (const p of poly) {
          cornerApronPositions.push(p.x, apronY, p.z);
          cornerApronUvs.push(p.x / 1.5, p.z / 1.5);
          apV++;
        }
        const tris: Array<[number, number, number]> = [
          [0, 1, 2],
          [0, 2, 5],
          [5, 2, 3],
          [5, 3, 4],
        ];
        for (const [a, b, c] of tris) {
          const pA = poly[a];
          const pB = poly[b];
          const pC = poly[c];
          const ny = (pB.z - pA.z) * (pC.x - pA.x) - (pB.x - pA.x) * (pC.z - pA.z);
          if (ny >= 0) {
            cornerApronIndices.push(baseIdx + a, baseIdx + b, baseIdx + c);
          } else {
            cornerApronIndices.push(baseIdx + a, baseIdx + c, baseIdx + b);
          }
        }

        const skirtEdges: Array<[THREE.Vector3, THREE.Vector3, number]> = [
          [out1, midCorner, 2.0],
          [midCorner, out2, 2.0],
          [in1, fMid, 0.35],
          [fMid, in2, 0.35],
        ];
        for (const [e0, e1, drop] of skirtEdges) {
          const g0 = terrain.getHeightAt(e0.x, e0.z);
          const g1 = terrain.getHeightAt(e1.x, e1.z);
          const b0 = Math.min(g0, intersectionAsphaltY) - drop;
          const b1 = Math.min(g1, intersectionAsphaltY) - drop;
          const sBase = skV;
          cornerSkirtPositions.push(e0.x, apronY, e0.z, e0.x, b0, e0.z, e1.x, apronY, e1.z, e1.x, b1, e1.z);
          cornerSkirtUvs.push(0, 0, 0, Math.max(0.2, apronY - b0), 1, 0, 1, Math.max(0.2, apronY - b1));
          cornerSkirtIndices.push(sBase, sBase + 1, sBase + 2, sBase + 1, sBase + 3, sBase + 2);
          skV += 4;
        }
      }

      if (cornerApronPositions.length > 0) {
        const apronGeom = new THREE.BufferGeometry();
        apronGeom.setAttribute('position', new THREE.Float32BufferAttribute(cornerApronPositions, 3));
        apronGeom.setAttribute('uv', new THREE.Float32BufferAttribute(cornerApronUvs, 2));
        apronGeom.setIndex(cornerApronIndices);
        apronGeom.computeVertexNormals();
        const mats = this.getCulDeSacMaterials();
        const apronMesh = new THREE.Mesh(apronGeom, mats.curb);
        apronMesh.name = `IntersectionSidewalkApron_${node.id}`;
        apronMesh.receiveShadow = true;
        apronMesh.matrixAutoUpdate = false;
        apronMesh.updateMatrix();
        apronMesh.updateMatrixWorld(true);
        mesh.add(apronMesh);
      }

      if (cornerSkirtPositions.length > 0) {
        const cSkirtGeom = new THREE.BufferGeometry();
        cSkirtGeom.setAttribute('position', new THREE.Float32BufferAttribute(cornerSkirtPositions, 3));
        cSkirtGeom.setAttribute('uv', new THREE.Float32BufferAttribute(cornerSkirtUvs, 2));
        cSkirtGeom.setIndex(cornerSkirtIndices);
        cSkirtGeom.computeVertexNormals();
        const cSkirtMesh = new THREE.Mesh(cSkirtGeom, this.getEmbankmentMaterial());
        cSkirtMesh.name = `IntersectionCornerSkirt_${node.id}`;
        cSkirtMesh.receiveShadow = true;
        cSkirtMesh.matrixAutoUpdate = false;
        cSkirtMesh.updateMatrix();
        cSkirtMesh.updateMatrixWorld(true);
        mesh.add(cSkirtMesh);
      }
    }

    // Add crisp white zebra crosswalk markings on multi-way ground vehicular intersections (>= 3 branches)
    // Elevated junctions skip zebra crosswalks & ground APILL signals
    if (edgeData.length >= 3 && nodeElevOffset < 2.5) {
      this.addZebraCrosswalks(mesh, node, edgeData, radius, terrain, intersectionAsphaltY);
      // Automatic 3-color APILL traffic-light poles at arterial/collector 3-way & 4-way intersections
      if (isEligibleApillIntersection(node, graph)) {
        this.addApillTrafficLightPoles(mesh, node, graph, edgeData, radius, terrain, intersectionAsphaltY);
      }
    }

    // Freeze static matrix for road intersections
    mesh.matrixAutoUpdate = false;
    mesh.updateMatrix();
    mesh.updateMatrixWorld(true);

    return mesh;
  }

  public static isPierFootprintOnLowerRoad(
    graph: RoadGraph,
    x: number,
    z: number,
    radius: number,
    currentElevAt: number,
    excludeEdgeId?: string
  ): boolean {
    for (const n of graph.nodes.values()) {
      const nElev = n.elevationOffset ?? 0;
      if (nElev >= currentElevAt - 2.5) continue;
      if (!graph.isJunctionNode(n.id) && !n.isRoundabout) continue;
      let lowerCorridorHalfW = 4.0;
      if (n.isRoundabout && n.connectedEdgeIds.length >= 3) {
        const rb = this.getRoundaboutMetrics(n, graph);
        lowerCorridorHalfW = rb.outerSidewalkRadius;
      } else {
        let maxCorridor = 4.0;
        for (const eid of n.connectedEdgeIds) {
          const e = graph.edges.get(eid);
          if (!e) continue;
          const p = { ...ROAD_PROFILES[e.type], ...e.customProfile };
          maxCorridor = Math.max(maxCorridor, (p.width || 8.0) * 0.5 + (p.sidewalkWidth || 0));
        }
        lowerCorridorHalfW = maxCorridor * 1.25;
      }
      if (Math.hypot(x - n.position.x, z - n.position.z) <= lowerCorridorHalfW + radius + 0.65) {
        return true;
      }
    }

    for (const edge of graph.edges.values()) {
      if (excludeEdgeId && edge.id === excludeEdgeId) continue;
      if (!edge.controlPoints || edge.controlPoints.length < 2) continue;
      const p = { ...ROAD_PROFILES[edge.type], ...edge.customProfile };
      const lowerCorridorHalfW = (p.width || 8.0) * 0.5 + (p.sidewalkWidth || 0);
      const steps = Math.max(12, Math.min(60, Math.ceil((edge.length || 10) * 1.5)));
      let pA = graph.sampleBezier(edge.controlPoints, 0);
      for (let s = 1; s <= steps; s++) {
        const pB = graph.sampleBezier(edge.controlPoints, s / steps);
        const dx = pB.x - pA.x;
        const dz = pB.z - pA.z;
        const lenSq = dx * dx + dz * dz;
        if (lenSq > 1e-6) {
          const u = THREE.MathUtils.clamp(((x - pA.x) * dx + (z - pA.z) * dz) / lenSq, 0, 1);
          const globalT = (s - 1 + u) / steps;
          const edgeElevAt = graph.getEdgeElevationOffsetAt(edge, globalT);
          if (edgeElevAt < currentElevAt - 2.5) {
            const dist = Math.hypot(x - (pA.x + u * dx), z - (pA.z + u * dz));
            if (dist <= lowerCorridorHalfW + radius + 0.65) {
              return true;
            }
          }
        }
        pA = pB;
      }
    }
    return false;
  }

  private static attachElevatedJunctionPierOrStraddle(
    parentMesh: THREE.Mesh,
    node: RoadNode,
    graph: RoadGraph,
    terrain: Terrain | undefined,
    slabBottomY: number,
    minHalfSpan: number,
    pierRadius: number,
    pierNamePrefix: string,
    candidateDirs: Array<{ x: number; z: number }>,
    mat: THREE.Material
  ): void {
    const cx = node.position.x;
    const cz = node.position.z;
    const nodeElevOffset = node.elevationOffset ?? 0;
    const getGroundAt = (wx: number, wz: number): number => (terrain ? terrain.getHeightAt(wx, wz) : 0);
    const freezeObj = (o: THREE.Object3D) => {
      o.matrixAutoUpdate = false;
      o.updateMatrix();
      o.updateMatrixWorld(true);
    };

    const hitsLower = this.isPierFootprintOnLowerRoad(graph, cx, cz, pierRadius, nodeElevOffset);
    if (!hitsLower) {
      const footY = getGroundAt(cx, cz) - 0.5;
      const pierH = Math.max(1.0, slabBottomY - footY);
      const pierGeo = new THREE.CylinderGeometry(pierRadius, pierRadius * 1.22, pierH, 14);
      const pierMesh = new THREE.Mesh(pierGeo, mat);
      pierMesh.name = `${pierNamePrefix}_${node.id}`;
      pierMesh.position.set(cx, footY + pierH * 0.5, cz);
      pierMesh.castShadow = true;
      pierMesh.receiveShadow = true;
      freezeObj(pierMesh);
      parentMesh.add(pierMesh);
      parentMesh.userData.flyoverPiers = [
        { x: cx, z: cz, radius: pierRadius, isStraddleBent: false },
      ];
      return;
    }

    const legRadius = Math.max(0.65, pierRadius * 0.82);
    const axes: Array<{ x: number; z: number }> = [...candidateDirs];
    for (let deg = 0; deg < 180; deg += 15) {
      const rad = (deg * Math.PI) / 180;
      axes.push({ x: Math.cos(rad), z: Math.sin(rad) });
    }

    let bestCx = cx;
    let bestCz = cz;
    let bestAxis = axes[0];
    let bestLeftSpan = Math.min(28.0, Math.max(minHalfSpan, 9.0));
    let bestRightSpan = bestLeftSpan;
    let foundClear = false;
    const startSpan = Math.max(minHalfSpan, 7.5);
    const maxCenterOff = Math.min(4.5, Math.max(2.0, minHalfSpan * 0.42));
    const centerOffsets: Array<[number, number]> = [
      [0, 0],
      [0, -maxCenterOff],
      [0, maxCenterOff],
      [-maxCenterOff, 0],
      [maxCenterOff, 0],
    ];

    for (const [ox, oz] of centerOffsets) {
      if (foundClear) break;
      const tcx = cx + ox;
      const tcz = cz + oz;
      for (let span = startSpan; span <= 28.0 && !foundClear; span += 1.0) {
        for (const ax of axes) {
          const len = Math.hypot(ax.x, ax.z) || 1;
          const nx = ax.x / len;
          const nz = ax.z / len;
          const xL = tcx - nx * span;
          const zL = tcz - nz * span;
          const xR = tcx + nx * span;
          const zR = tcz + nz * span;
          if (
            !this.isPierFootprintOnLowerRoad(graph, xL, zL, legRadius + 0.55, nodeElevOffset) &&
            !this.isPierFootprintOnLowerRoad(graph, xR, zR, legRadius + 0.55, nodeElevOffset)
          ) {
            bestCx = tcx;
            bestCz = tcz;
            bestAxis = { x: nx, z: nz };
            bestLeftSpan = span;
            bestRightSpan = span;
            foundClear = true;
            break;
          }
        }
      }
    }

    if (!foundClear) {
      for (const [ox, oz] of centerOffsets) {
        if (foundClear) break;
        const tcx = cx + ox;
        const tcz = cz + oz;
        for (const ax of axes) {
          const len = Math.hypot(ax.x, ax.z) || 1;
          const nx = ax.x / len;
          const nz = ax.z / len;
          let foundL = -1;
          let foundR = -1;
          for (let span = startSpan; span <= 28.0; span += 1.0) {
            if (foundL < 0 && !this.isPierFootprintOnLowerRoad(graph, tcx - nx * span, tcz - nz * span, legRadius + 0.55, nodeElevOffset)) {
              foundL = span;
            }
            if (foundR < 0 && !this.isPierFootprintOnLowerRoad(graph, tcx + nx * span, tcz + nz * span, legRadius + 0.55, nodeElevOffset)) {
              foundR = span;
            }
            if (foundL > 0 && foundR > 0) {
              bestCx = tcx;
              bestCz = tcz;
              bestAxis = { x: nx, z: nz };
              bestLeftSpan = foundL;
              bestRightSpan = foundR;
              foundClear = true;
              break;
            }
          }
          if (foundClear) break;
        }
      }
    }

    const xL = bestCx - bestAxis.x * bestLeftSpan;
    const zL = bestCz - bestAxis.z * bestLeftSpan;
    const xR = bestCx + bestAxis.x * bestRightSpan;
    const zR = bestCz + bestAxis.z * bestRightSpan;

    const straddleGroup = new THREE.Group();
    straddleGroup.name = `FlyoverIntersectionStraddleBent_${node.id}`;

    const beamH = 1.05;
    const beamSpan = bestLeftSpan + bestRightSpan + legRadius * 2.4;
    const beamShift = (bestRightSpan - bestLeftSpan) * 0.5;
    const beamMesh = new THREE.Mesh(new THREE.BoxGeometry(1.35, beamH, beamSpan), mat);
    beamMesh.name = `FlyoverIntersectionStraddleBeam_${node.id}`;
    beamMesh.position.set(bestCx + bestAxis.x * beamShift, slabBottomY - beamH * 0.5 + 0.05, bestCz + bestAxis.z * beamShift);
    beamMesh.rotation.y = Math.atan2(bestAxis.x, bestAxis.z);
    beamMesh.castShadow = true;
    beamMesh.receiveShadow = true;
    freezeObj(beamMesh);
    straddleGroup.add(beamMesh);

    const buildLeg = (lx: number, lz: number, suffix: 'L' | 'R') => {
      const footY = getGroundAt(lx, lz) - 0.5;
      const legH = Math.max(0.8, slabBottomY - beamH * 0.3 - footY);
      const legMesh = new THREE.Mesh(
        new THREE.CylinderGeometry(legRadius, legRadius * 1.18, legH, 10),
        mat
      );
      legMesh.name = `${pierNamePrefix}_${node.id}_${suffix}`;
      legMesh.position.set(lx, footY + legH * 0.5, lz);
      legMesh.castShadow = true;
      legMesh.receiveShadow = true;
      freezeObj(legMesh);
      straddleGroup.add(legMesh);
    };
    buildLeg(xL, zL, 'L');
    buildLeg(xR, zR, 'R');

    freezeObj(straddleGroup);
    parentMesh.add(straddleGroup);
    parentMesh.userData.flyoverPiers = [
      { x: xL, z: zL, radius: legRadius, isStraddleBent: true },
      { x: xR, z: zR, radius: legRadius, isStraddleBent: true },
    ];
  }

  /**
   * Generates realistic zebra crossing stripes across intersecting road branches.
   */
  private static addZebraCrosswalks(
    parentMesh: THREE.Mesh,
    node: RoadNode,
    edgeData: { edgeId: string; dir: THREE.Vector3; width: number; type: RoadType }[],
    radius: number,
    terrain?: Terrain,
    intersectionAsphaltY?: number
  ): void {
    if ((node.elevationOffset ?? 0) >= 2.5) return;
    const zebraPositions: number[] = [];
    const zebraIndices: number[] = [];
    let vertIdx = 0;
    const baseZebraY =
      (intersectionAsphaltY !== undefined
        ? intersectionAsphaltY
        : this.getJunctionAsphaltY(node, new RoadGraph(), terrain)) + 0.025;

    for (const edge of edgeData) {
      if (edge.type === 'pedestrian' || edge.type === 'cycle' || edge.type === 'alley') continue;
      if (edge.width < 5.0) continue;

      const right = new THREE.Vector3(-edge.dir.z, 0, edge.dir.x).normalize();
      const crosswalkCenterDist = radius * 0.80;
      const crosswalkLen = 2.0; // 2m long along road direction
      const stripeW = 0.42; // 42cm wide stripe
      const gapW = 0.38; // 38cm gap
      const cycleW = stripeW + gapW;

      const halfAsphalt = edge.width * 0.5 - 0.7; // Avoid curbs
      const startOffset = -halfAsphalt + 0.3;
      const endOffset = halfAsphalt - 0.3;
      const usableSpan = endOffset - startOffset;
      const numStripes = Math.floor(usableSpan / cycleW);

      for (let s = 0; s < numStripes; s++) {
        const lateralDist = startOffset + s * cycleW;
        const cNear = node.position.clone()
          .addScaledVector(edge.dir, crosswalkCenterDist - crosswalkLen * 0.5)
          .addScaledVector(right, lateralDist);
        const cFar = node.position.clone()
          .addScaledVector(edge.dir, crosswalkCenterDist + crosswalkLen * 0.5)
          .addScaledVector(right, lateralDist);

        const pL0 = cNear.clone().addScaledVector(right, -stripeW * 0.5);
        const pR0 = cNear.clone().addScaledVector(right, stripeW * 0.5);
        const pL1 = cFar.clone().addScaledVector(right, -stripeW * 0.5);
        const pR1 = cFar.clone().addScaledVector(right, stripeW * 0.5);

        const yL0 = baseZebraY;
        const yR0 = baseZebraY;
        const yL1 = baseZebraY;
        const yR1 = baseZebraY;

        const base = vertIdx;
        zebraPositions.push(pL0.x, yL0, pL0.z);
        zebraPositions.push(pR0.x, yR0, pR0.z);
        zebraPositions.push(pL1.x, yL1, pL1.z);
        zebraPositions.push(pR1.x, yR1, pR1.z);

        zebraIndices.push(base, base + 1, base + 2);
        zebraIndices.push(base + 1, base + 3, base + 2);
        vertIdx += 4;
      }
    }

    if (zebraPositions.length > 0) {
      const geom = new THREE.BufferGeometry();
      geom.setAttribute('position', new THREE.Float32BufferAttribute(zebraPositions, 3));
      geom.setIndex(zebraIndices);
      geom.computeVertexNormals();

      const mat = RoadMaterialHelper.getWhiteMarkingMaterial();

      const zebraMesh = new THREE.Mesh(geom, mat);
      zebraMesh.name = `ZebraCrosswalk_${node.id}`;
      zebraMesh.matrixAutoUpdate = false;
      zebraMesh.updateMatrix();
      zebraMesh.updateMatrixWorld(true);

      parentMesh.add(zebraMesh);
    }
  }

  /**
   * Places automatic single-head 3-color Nusantara APILL traffic-light poles STRICTLY on the
   * outer sidewalk corners of arterial/collector 3-way and 4-way intersections (behind the stop
   * line and completely clear of zebra crosswalks and carriageway asphalt), with frozen static
   * matrices and shared live bulb materials bound automatically by TrafficSignalSystem.
   */
  private static addApillTrafficLightPoles(
    parentMesh: THREE.Mesh,
    node: RoadNode,
    graph: RoadGraph,
    edgeData: { edgeId: string; dir: THREE.Vector3; width: number; type: RoadType }[],
    _radius: number,
    terrain?: Terrain,
    intersectionAsphaltY?: number
  ): void {
    const rigGroup = new THREE.Group();
    rigGroup.name = `ApillSignalRig_${node.id}`;

    const metrics = computeApillCornerMetrics(node, graph);
    const {
      cornerX,
      cornerZ,
      sidewalkStep,
      armLengthEW,
      armLengthNS,
      hasEast,
      hasWest,
      hasNorth,
      hasSouth,
    } = metrics;
    const baseAsphaltY = intersectionAsphaltY ?? node.position.y + 0.10;

    const sampleSidewalkCornerY = (wx: number, wz: number): number => {
      if (terrain && typeof terrain.getExactGroundSupportY === 'function') {
        return Math.max(baseAsphaltY + sidewalkStep, terrain.getExactGroundSupportY(wx, wz, 'sidewalk'));
      }
      if (terrain) {
        const y = terrain.getHeightAt(wx, wz);
        if (Number.isFinite(y)) return Math.max(baseAsphaltY, y) + sidewalkStep;
      }
      return baseAsphaltY + sidewalkStep;
    };

    // Place each corner pole strictly on the outer sidewalk of an ACTUAL approaching road branch
    // so every cantilever arm overhangs a real lane and faces oncoming LHT vehicles!
    const useWestAsPrimaryEW = hasWest && !hasEast;
    const ewPrimaryPos = useWestAsPrimaryEW
      ? new THREE.Vector3(
          node.position.x - cornerX,
          sampleSidewalkCornerY(node.position.x - cornerX, node.position.z - cornerZ),
          node.position.z - cornerZ
        )
      : new THREE.Vector3(
          node.position.x + cornerX,
          sampleSidewalkCornerY(node.position.x + cornerX, node.position.z + cornerZ),
          node.position.z + cornerZ
        );
    const ewPrimaryYaw = useWestAsPrimaryEW ? -Math.PI * 0.5 : Math.PI * 0.5;

    const useNorthAsPrimaryNS = hasNorth && !hasSouth;
    const nsPrimaryPos = useNorthAsPrimaryNS
      ? new THREE.Vector3(
          node.position.x + cornerX,
          sampleSidewalkCornerY(node.position.x + cornerX, node.position.z - cornerZ),
          node.position.z - cornerZ
        )
      : new THREE.Vector3(
          node.position.x - cornerX,
          sampleSidewalkCornerY(node.position.x - cornerX, node.position.z + cornerZ),
          node.position.z + cornerZ
        );
    const nsPrimaryYaw = useNorthAsPrimaryNS ? Math.PI : 0;

    const ewPole = createApillPoleAssembly(
      `ApillPole_EW_${node.id}`,
      ewPrimaryPos,
      ewPrimaryYaw,
      'ew',
      true,
      undefined,
      { armLength: armLengthEW }
    );
    const nsPole = createApillPoleAssembly(
      `ApillPole_NS_${node.id}`,
      nsPrimaryPos,
      nsPrimaryYaw,
      'ns',
      true,
      undefined,
      { armLength: armLengthNS }
    );
    rigGroup.add(ewPole.group, nsPole.group);

    // Opposite EW approach (present on 4-way or E+W T-junctions)
    if ((hasEast && hasWest) || edgeData.length >= 4) {
      const ewPos2 = useWestAsPrimaryEW
        ? new THREE.Vector3(
            node.position.x + cornerX,
            sampleSidewalkCornerY(node.position.x + cornerX, node.position.z + cornerZ),
            node.position.z + cornerZ
          )
        : new THREE.Vector3(
            node.position.x - cornerX,
            sampleSidewalkCornerY(node.position.x - cornerX, node.position.z - cornerZ),
            node.position.z - cornerZ
          );
      const ewPole2 = createApillPoleAssembly(
        `ApillPole_EW2_${node.id}`,
        ewPos2,
        useWestAsPrimaryEW ? Math.PI * 0.5 : -Math.PI * 0.5,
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
      rigGroup.add(ewPole2.group);
    }

    // Opposite NS approach (present on 4-way or N+S T-junctions like Malioboro)
    if ((hasNorth && hasSouth) || edgeData.length >= 4) {
      const nsPos2 = useNorthAsPrimaryNS
        ? new THREE.Vector3(
            node.position.x - cornerX,
            sampleSidewalkCornerY(node.position.x - cornerX, node.position.z + cornerZ),
            node.position.z + cornerZ
          )
        : new THREE.Vector3(
            node.position.x + cornerX,
            sampleSidewalkCornerY(node.position.x + cornerX, node.position.z - cornerZ),
            node.position.z - cornerZ
          );
      const nsPole2 = createApillPoleAssembly(
        `ApillPole_NS2_${node.id}`,
        nsPos2,
        useNorthAsPrimaryNS ? 0 : Math.PI,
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
      rigGroup.add(nsPole2.group);
    }

    const bulbSet: ApillBulbMaterialSet = {
      ewRed: ewPole.redMat,
      ewYellow: ewPole.yellowMat,
      ewGreen: ewPole.greenMat,
      nsRed: nsPole.redMat,
      nsYellow: nsPole.yellowMat,
      nsGreen: nsPole.greenMat,
      pedEwWalk: ewPole.pedWalkMat,
      pedNsWalk: nsPole.pedWalkMat,
    };

    rigGroup.userData = {
      nodeId: node.id,
      type: 'apill_signal_rig',
      degree: edgeData.length,
      cornerX,
      cornerZ,
      bulbSet,
    };
    rigGroup.matrixAutoUpdate = false;
    rigGroup.updateMatrix();
    rigGroup.updateMatrixWorld(true);
    parentMesh.add(rigGroup);
  }
}
