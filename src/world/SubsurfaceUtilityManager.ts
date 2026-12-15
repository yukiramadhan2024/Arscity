import * as THREE from 'three';
import type { RoadManager } from '../roads/RoadManager';
import type { Terrain } from './Terrain';

export interface DrainageCorridorSegment {
  ax: number;
  az: number;
  bx: number;
  bz: number;
  radiusM: number;
  drainRate: number;
}

/**
 * SubsurfaceUtilityManager
 * Builds 3D underground urban utility networks aligned to every RoadGraph corridor:
 *   - Stormwater drainage culvert pipes + junction inspection manholes (reduces urban flooding)
 *   - Clean water distribution main (PDAM) in matte Seal Blue (#38BDF8)
 *   - Underground power & fiber-optic conduit in matte Crimson Pink (#FC8296)
 * Hidden by default (0 draw calls); revealed automatically in Subsurface X-Ray Mode.
 */
export class SubsurfaceUtilityManager {
  private scene: THREE.Scene;
  public readonly rootGroup: THREE.Group;
  private isXRayVisible: boolean = false;
  private drainageCorridors: DrainageCorridorSegment[] = [];

  private readonly culvertMat: THREE.MeshStandardMaterial;
  private readonly waterPipeMat: THREE.MeshStandardMaterial;
  private readonly powerConduitMat: THREE.MeshStandardMaterial;
  private readonly manholeMat: THREE.MeshStandardMaterial;

  private readonly unitCylinderGeo: THREE.CylinderGeometry;
  private readonly unitManholeGeo: THREE.CylinderGeometry;

  private culvertMesh: THREE.InstancedMesh | null = null;
  private waterPipeMesh: THREE.InstancedMesh | null = null;
  private powerConduitMesh: THREE.InstancedMesh | null = null;
  private manholeMesh: THREE.InstancedMesh | null = null;

  public pipeCount: number = 0;
  public manholeCount: number = 0;

  constructor(scene: THREE.Scene) {
    this.scene = scene;
    this.rootGroup = new THREE.Group();
    this.rootGroup.name = 'SubsurfaceUtilitiesGroup';
    this.rootGroup.visible = false;
    this.scene.add(this.rootGroup);

    this.culvertMat = new THREE.MeshStandardMaterial({
      color: 0x64748b,
      roughness: 0.90,
      metalness: 0.0,
    });
    this.waterPipeMat = new THREE.MeshStandardMaterial({
      color: 0x38bdf8,
      roughness: 0.72,
      metalness: 0.05,
    });
    this.powerConduitMat = new THREE.MeshStandardMaterial({
      color: 0xfc8296,
      roughness: 0.72,
      metalness: 0.05,
    });
    this.manholeMat = new THREE.MeshStandardMaterial({
      color: 0x0a2e5b,
      roughness: 0.88,
      metalness: 0.0,
    });

    // Unit cylinder aligned along +Z axis for fast matrix composition
    this.unitCylinderGeo = new THREE.CylinderGeometry(1, 1, 1, 10, 1);
    this.unitCylinderGeo.rotateX(Math.PI * 0.5);
    this.unitManholeGeo = new THREE.CylinderGeometry(0.65, 0.75, 1.8, 12, 1);
  }

  public setXRayVisible(visible: boolean): void {
    this.isXRayVisible = visible;
    this.rootGroup.visible = visible;
  }

  public getXRayVisible(): boolean {
    return this.isXRayVisible;
  }

  public getDrainageCorridors(): ReadonlyArray<DrainageCorridorSegment> {
    return this.drainageCorridors;
  }

  private clearMeshes(): void {
    const meshes = [this.culvertMesh, this.waterPipeMesh, this.powerConduitMesh, this.manholeMesh];
    for (const m of meshes) {
      if (m) {
        this.rootGroup.remove(m);
        m.dispose();
      }
    }
    this.culvertMesh = null;
    this.waterPipeMesh = null;
    this.powerConduitMesh = null;
    this.manholeMesh = null;
    this.pipeCount = 0;
    this.manholeCount = 0;
  }

  public rebuildFromRoadNetwork(roadManager?: RoadManager | null, terrain?: Terrain | null): void {
    this.clearMeshes();
    this.drainageCorridors = [];
    if (!roadManager || !roadManager.graph) return;

    const edges = Array.from(roadManager.graph.edges.values());
    const nodes = Array.from(roadManager.graph.nodes.values());
    if (edges.length === 0) return;

    const sampleY = (x: number, z: number, fallback: number): number => {
      if (!terrain) return fallback;
      const d =
        typeof (terrain as any).getDesignSurfaceHeightAt === 'function'
          ? (terrain as any).getDesignSurfaceHeightAt(x, z)
          : terrain.getHeightAt(x, z);
      return Number.isFinite(d) ? d : fallback;
    };

    const pipeCount = edges.length;
    const culMesh = new THREE.InstancedMesh(this.unitCylinderGeo, this.culvertMat, pipeCount);
    const watMesh = new THREE.InstancedMesh(this.unitCylinderGeo, this.waterPipeMat, pipeCount);
    const powMesh = new THREE.InstancedMesh(this.unitCylinderGeo, this.powerConduitMat, pipeCount);
    culMesh.name = 'SubsurfaceStormwaterCulverts';
    watMesh.name = 'SubsurfaceWaterPipes';
    powMesh.name = 'SubsurfacePowerConduits';
    culMesh.frustumCulled = false;
    watMesh.frustumCulled = false;
    powMesh.frustumCulled = false;

    const up = new THREE.Vector3(0, 1, 0);
    const dir = new THREE.Vector3();
    const right = new THREE.Vector3();
    const mid = new THREE.Vector3();
    const quat = new THREE.Quaternion();
    const scale = new THREE.Vector3();
    const mat4 = new THREE.Matrix4();

    let builtPipes = 0;
    for (const edge of edges) {
      const nA = roadManager.graph.nodes.get(edge.startNodeId);
      const nB = roadManager.graph.nodes.get(edge.endNodeId);
      if (!nA || !nB) continue;

      const yA = sampleY(nA.position.x, nA.position.z, nA.position.y);
      const yB = sampleY(nB.position.x, nB.position.z, nB.position.y);
      const pA = new THREE.Vector3(nA.position.x, yA, nA.position.z);
      const pB = new THREE.Vector3(nB.position.x, yB, nB.position.z);

      dir.subVectors(pB, pA);
      const segLen = dir.length();
      if (segLen < 1.0) continue;
      dir.divideScalar(segLen);

      right.set(-dir.z, 0, dir.x).normalize();
      quat.setFromUnitVectors(new THREE.Vector3(0, 0, 1), dir);
      mid.addVectors(pA, pB).multiplyScalar(0.5);

      // 1. Stormwater Culvert (center, -1.35m)
      mat4.compose(
        new THREE.Vector3(mid.x, mid.y - 1.35, mid.z),
        quat,
        scale.set(0.36, 0.36, segLen)
      );
      culMesh.setMatrixAt(builtPipes, mat4);

      // 2. Clean Water Main (+0.95m lateral offset, -0.85m)
      mat4.compose(
        new THREE.Vector3(mid.x + right.x * 0.95, mid.y - 0.85, mid.z + right.z * 0.95),
        quat,
        scale.set(0.18, 0.18, segLen)
      );
      watMesh.setMatrixAt(builtPipes, mat4);

      // 3. Electric & Fiber Conduit (-0.95m lateral offset, -0.55m)
      mat4.compose(
        new THREE.Vector3(mid.x - right.x * 0.95, mid.y - 0.55, mid.z - right.z * 0.95),
        quat,
        scale.set(0.12, 0.12, segLen)
      );
      powMesh.setMatrixAt(builtPipes, mat4);

      const isArterial = edge.type === 'arterial' || edge.type === 'collector';
      this.drainageCorridors.push({
        ax: pA.x,
        az: pA.z,
        bx: pB.x,
        bz: pB.z,
        radiusM: isArterial ? 24.0 : 18.0,
        drainRate: isArterial ? 0.011 : 0.0075,
      });

      builtPipes++;
    }

    culMesh.count = builtPipes;
    watMesh.count = builtPipes;
    powMesh.count = builtPipes;
    culMesh.instanceMatrix.needsUpdate = true;
    watMesh.instanceMatrix.needsUpdate = true;
    powMesh.instanceMatrix.needsUpdate = true;
    this.pipeCount = builtPipes;

    this.culvertMesh = culMesh;
    this.waterPipeMesh = watMesh;
    this.powerConduitMesh = powMesh;
    this.rootGroup.add(culMesh, watMesh, powMesh);

    // 4. Manhole Inspection Chambers at Road Nodes
    const junctionNodes = nodes.filter((n) => n.connectedEdgeIds.length >= 2);
    if (junctionNodes.length > 0) {
      const mMesh = new THREE.InstancedMesh(this.unitManholeGeo, this.manholeMat, junctionNodes.length);
      mMesh.name = 'SubsurfaceDrainageManholes';
      mMesh.frustumCulled = false;
      const identQ = new THREE.Quaternion();
      identQ.setFromUnitVectors(up, up);
      for (let i = 0; i < junctionNodes.length; i++) {
        const node = junctionNodes[i];
        const gy = sampleY(node.position.x, node.position.z, node.position.y);
        mat4.compose(
          new THREE.Vector3(node.position.x, gy - 0.95, node.position.z),
          identQ,
          scale.set(1, 1, 1)
        );
        mMesh.setMatrixAt(i, mat4);
      }
      mMesh.instanceMatrix.needsUpdate = true;
      this.manholeMesh = mMesh;
      this.manholeCount = junctionNodes.length;
      this.rootGroup.add(mMesh);
    }

    this.rootGroup.visible = this.isXRayVisible;
  }

  public dispose(): void {
    this.clearMeshes();
    this.unitCylinderGeo.dispose();
    this.unitManholeGeo.dispose();
    this.culvertMat.dispose();
    this.waterPipeMat.dispose();
    this.powerConduitMat.dispose();
    this.manholeMat.dispose();
    if (this.rootGroup.parent) {
      this.rootGroup.parent.remove(this.rootGroup);
    }
  }
}
