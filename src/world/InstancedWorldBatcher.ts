import * as THREE from 'three';
import { WasmCoreBridge } from '../wasm/WasmCoreBridge';

export interface InstancedPartSpec {
  name: string;
  geometry: THREE.BufferGeometry;
  material: THREE.Material;
  castShadow?: boolean;
  receiveShadow?: boolean;
  renderOrder?: number;
  visible?: boolean;
  frustumCulled?: boolean;
}

export interface InstancedBucketStats {
  count: number;
  capacity: number;
  drawCalls: number;
}

export interface InstancedBatcherStats {
  totalInstances: number;
  activeBuckets: number;
  drawCalls: number;
  buckets: Record<string, InstancedBucketStats>;
}

interface InstanceRecord {
  id: string;
  bucketKey: string;
  slotIndex: number;
  matrix: THREE.Matrix4;
  partMatrices?: Record<string, THREE.Matrix4>;
  color?: THREE.Color;
  userData?: Record<string, any>;
}

interface InstancedBucket {
  key: string;
  parts: InstancedPartSpec[];
  meshes: THREE.InstancedMesh[];
  partMap: Map<string, THREE.InstancedMesh>;
  slotIds: string[];
  capacity: number;
  count: number;
  localBounds: THREE.Box3;
}

const _tmpMatrix = new THREE.Matrix4();
const _tmpPos = new THREE.Vector3();
const _tmpQuat = new THREE.Quaternion();
const _tmpScale = new THREE.Vector3(1, 1, 1);
const _tmpEuler = new THREE.Euler(0, 0, 0, 'YXZ');

/**
 * InstancedWorldBatcher (Arscity v5.0)
 *
 * Centralized GPU Instancing manager for repeatable world assets:
 * - Tree species (trunk + canopy <= 2 draw calls per species for hundreds/thousands of trees)
 * - Road streetlights & props (poles, bulbs, halos, ground pools batched across all road edges)
 * - Parcel perimeter fence rails & posts (batched across all fenced lots)
 *
 * Supports O(1) swap-and-pop removal, dynamic power-of-2 capacity growth, live transform/elevation
 * updates (resnapAllPropsToTerrain), raycast hit-to-ID picking, and clean disposal.
 */
export class InstancedWorldBatcher {
  public readonly rootGroup: THREE.Group;
  private readonly parentContainer: THREE.Object3D;
  private readonly buckets: Map<string, InstancedBucket> = new Map();
  private readonly records: Map<string, InstanceRecord> = new Map();

  constructor(parentContainer: THREE.Object3D, groupName: string = 'InstancedWorldBatcherRoot') {
    this.parentContainer = parentContainer;
    this.rootGroup = new THREE.Group();
    this.rootGroup.name = groupName;
    this.rootGroup.userData.isInstancedBatcherRoot = true;
  }

  private syncRootAttachment(): void {
    if (this.records.size > 0) {
      if (this.rootGroup.parent !== this.parentContainer) {
        this.parentContainer.add(this.rootGroup);
      }
    } else if (this.rootGroup.parent) {
      this.rootGroup.parent.remove(this.rootGroup);
    }
  }

  public hasSpecies(bucketKey: string): boolean {
    return this.buckets.has(bucketKey);
  }

  public registerSpecies(
    bucketKey: string,
    parts: InstancedPartSpec[],
    initialCapacity: number = 64
  ): void {
    if (this.buckets.has(bucketKey)) return;
    if (!parts || parts.length === 0) return;

    const capacity = Math.max(8, initialCapacity);
    const meshes: THREE.InstancedMesh[] = [];
    const partMap = new Map<string, THREE.InstancedMesh>();
    const localBounds = new THREE.Box3();

    for (const part of parts) {
      if (!part.geometry.boundingBox) {
        part.geometry.computeBoundingBox();
      }
      if (part.geometry.boundingBox) {
        localBounds.union(part.geometry.boundingBox);
      }

      const instMesh = this.createInstancedMesh(bucketKey, part, capacity);
      meshes.push(instMesh);
      partMap.set(part.name, instMesh);
      this.rootGroup.add(instMesh);
    }

    if (localBounds.isEmpty()) {
      localBounds.set(new THREE.Vector3(-1, 0, -1), new THREE.Vector3(1, 3, 1));
    }

    this.buckets.set(bucketKey, {
      key: bucketKey,
      parts: [...parts],
      meshes,
      partMap,
      slotIds: [],
      capacity,
      count: 0,
      localBounds,
    });
  }

  /**
   * Swaps a registered species bucket's geometries & materials live (e.g. Blender `.glb` override
   * or reset back to procedural) while preserving every existing instance transform in place.
   */
  public replaceSpecies(bucketKey: string, newParts: InstancedPartSpec[]): boolean {
    if (!newParts || newParts.length === 0) return false;
    const existing = this.buckets.get(bucketKey);
    if (!existing) {
      this.registerSpecies(bucketKey, newParts, 64);
      return true;
    }

    // Remove & dispose old InstancedMesh buffers while keeping slotIds and records intact
    for (const oldMesh of existing.meshes) {
      this.rootGroup.remove(oldMesh);
      oldMesh.dispose();
    }

    const capacity = Math.max(8, existing.capacity);
    const meshes: THREE.InstancedMesh[] = [];
    const partMap = new Map<string, THREE.InstancedMesh>();
    const localBounds = new THREE.Box3();

    for (const part of newParts) {
      if (!part.geometry.boundingBox) {
        part.geometry.computeBoundingBox();
      }
      if (part.geometry.boundingBox) {
        localBounds.union(part.geometry.boundingBox);
      }
      const instMesh = this.createInstancedMesh(bucketKey, part, capacity);
      meshes.push(instMesh);
      partMap.set(part.name, instMesh);
      this.rootGroup.add(instMesh);
    }

    if (localBounds.isEmpty()) {
      localBounds.set(new THREE.Vector3(-1, 0, -1), new THREE.Vector3(1, 3, 1));
    }

    existing.parts = [...newParts];
    existing.meshes = meshes;
    existing.partMap = partMap;
    existing.localBounds = localBounds;

    // Re-upload all existing instance transforms onto the new sub-meshes
    for (let slot = 0; slot < existing.slotIds.length; slot++) {
      const rec = this.records.get(existing.slotIds[slot]);
      if (!rec) continue;
      for (const part of newParts) {
        const m = partMap.get(part.name);
        if (!m) continue;
        const mat = rec.partMatrices?.[part.name] ?? rec.matrix;
        m.setMatrixAt(slot, mat);
        if (rec.color) {
          m.setColorAt(slot, rec.color);
        }
      }
    }

    for (const m of meshes) {
      m.count = existing.count;
      m.instanceMatrix.needsUpdate = true;
      if (m.instanceColor) m.instanceColor.needsUpdate = true;
    }

    this.syncRootAttachment();
    this.invalidateRootBounds();
    return true;
  }

  private createInstancedMesh(
    bucketKey: string,
    part: InstancedPartSpec,
    capacity: number
  ): THREE.InstancedMesh {
    const inst = new THREE.InstancedMesh(part.geometry, part.material, capacity);
    inst.name = part.name;
    inst.count = 0;
    inst.castShadow = part.castShadow ?? false;
    inst.receiveShadow = part.receiveShadow ?? true;
    inst.frustumCulled = part.frustumCulled ?? false;
    if (part.renderOrder !== undefined) {
      inst.renderOrder = part.renderOrder;
    }
    if (part.visible !== undefined) {
      inst.visible = part.visible;
    }
    inst.userData = {
      ...(inst.userData || {}),
      isInstancedBatch: true,
      batchBucketKey: bucketKey,
      batchPartName: part.name,
      resolveInstanceId: (instanceId: number) => this.resolveSlotToId(bucketKey, instanceId),
    };
    return inst;
  }

  private growBucket(bucket: InstancedBucket, minCapacity: number): void {
    let nextCapacity = bucket.capacity;
    while (nextCapacity < minCapacity) {
      nextCapacity *= 2;
    }

    const newMeshes: THREE.InstancedMesh[] = [];
    bucket.partMap.clear();

    for (let p = 0; p < bucket.parts.length; p++) {
      const part = bucket.parts[p];
      const oldMesh = bucket.meshes[p];
      const newMesh = this.createInstancedMesh(bucket.key, part, nextCapacity);
      newMesh.visible = oldMesh.visible;
      newMesh.count = bucket.count;

      for (let s = 0; s < bucket.count; s++) {
        oldMesh.getMatrixAt(s, _tmpMatrix);
        newMesh.setMatrixAt(s, _tmpMatrix);
        if (oldMesh.instanceColor) {
          const c = new THREE.Color();
          oldMesh.getColorAt(s, c);
          newMesh.setColorAt(s, c);
        }
      }
      newMesh.instanceMatrix.needsUpdate = true;
      if (newMesh.instanceColor) {
        newMesh.instanceColor.needsUpdate = true;
      }

      this.rootGroup.remove(oldMesh);
      oldMesh.dispose();

      this.rootGroup.add(newMesh);
      newMeshes.push(newMesh);
      bucket.partMap.set(part.name, newMesh);
    }

    bucket.meshes = newMeshes;
    bucket.capacity = nextCapacity;
    this.invalidateRootBounds();
  }

  public upsertInstance(
    id: string,
    bucketKey: string,
    matrix: THREE.Matrix4,
    options?: {
      partMatrices?: Record<string, THREE.Matrix4>;
      color?: THREE.Color;
      userData?: Record<string, any>;
    }
  ): boolean {
    const bucket = this.buckets.get(bucketKey);
    if (!bucket) return false;

    const existing = this.records.get(id);
    if (existing && existing.bucketKey !== bucketKey) {
      this.removeInstance(id);
    }

    const active = this.records.get(id);
    if (active) {
      active.matrix.copy(matrix);
      if (options?.partMatrices) {
        active.partMatrices = {};
        for (const [k, m] of Object.entries(options.partMatrices)) {
          active.partMatrices[k] = m.clone();
        }
      }
      if (options?.color) {
        active.color = options.color.clone();
      }
      if (options?.userData) {
        active.userData = { ...(active.userData || {}), ...options.userData };
      }
      this.writeSlot(bucket, active.slotIndex, active);
      this.invalidateRootBounds();
      return true;
    }

    if (bucket.count >= bucket.capacity) {
      this.growBucket(bucket, bucket.count + 1);
    }

    const slotIndex = bucket.count;
    bucket.count++;
    bucket.slotIds.push(id);

    const clonedPartMatrices: Record<string, THREE.Matrix4> | undefined = options?.partMatrices
      ? Object.fromEntries(Object.entries(options.partMatrices).map(([k, m]) => [k, m.clone()]))
      : undefined;

    const rec: InstanceRecord = {
      id,
      bucketKey,
      slotIndex,
      matrix: matrix.clone(),
      partMatrices: clonedPartMatrices,
      color: options?.color ? options.color.clone() : undefined,
      userData: options?.userData ? { ...options.userData } : undefined,
    };

    this.records.set(id, rec);
    this.writeSlot(bucket, slotIndex, rec);

    for (let p = 0; p < bucket.meshes.length; p++) {
      bucket.meshes[p].count = bucket.count;
    }

    this.syncRootAttachment();
    this.invalidateRootBounds();
    return true;
  }

  private writeSlot(bucket: InstancedBucket, slotIndex: number, rec: InstanceRecord): void {
    for (let p = 0; p < bucket.meshes.length; p++) {
      const mesh = bucket.meshes[p];
      const partName = bucket.parts[p].name;
      const mat = rec.partMatrices?.[partName] ?? rec.matrix;
      mesh.setMatrixAt(slotIndex, mat);
      mesh.instanceMatrix.needsUpdate = true;
      if (rec.color) {
        mesh.setColorAt(slotIndex, rec.color);
        if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
      }
    }
  }

  public updateInstanceMatrix(
    id: string,
    matrix: THREE.Matrix4,
    partMatrices?: Record<string, THREE.Matrix4>
  ): boolean {
    const rec = this.records.get(id);
    if (!rec) return false;
    const bucket = this.buckets.get(rec.bucketKey);
    if (!bucket) return false;

    rec.matrix.copy(matrix);
    if (partMatrices) {
      rec.partMatrices = Object.fromEntries(
        Object.entries(partMatrices).map(([k, m]) => [k, m.clone()])
      );
    }
    this.writeSlot(bucket, rec.slotIndex, rec);
    this.invalidateRootBounds();
    return true;
  }

  public updateInstancePosition(
    id: string,
    position: THREE.Vector3,
    rotationY?: number,
    scale?: number | THREE.Vector3
  ): boolean {
    const rec = this.records.get(id);
    if (!rec) return false;

    rec.matrix.decompose(_tmpPos, _tmpQuat, _tmpScale);
    _tmpPos.copy(position);
    if (rotationY !== undefined) {
      _tmpEuler.set(0, rotationY, 0);
      _tmpQuat.setFromEuler(_tmpEuler);
    }
    if (scale !== undefined) {
      if (typeof scale === 'number') {
        _tmpScale.setScalar(scale);
      } else {
        _tmpScale.copy(scale);
      }
    }
    _tmpMatrix.compose(_tmpPos, _tmpQuat, _tmpScale);
    return this.updateInstanceMatrix(id, _tmpMatrix);
  }

  public removeInstance(id: string): boolean {
    const rec = this.records.get(id);
    if (!rec) return false;

    const bucket = this.buckets.get(rec.bucketKey);
    if (!bucket) {
      this.records.delete(id);
      return false;
    }

    const removeSlot = rec.slotIndex;
    const lastSlot = bucket.count - 1;

    if (removeSlot !== lastSlot && lastSlot >= 0) {
      const movedId = bucket.slotIds[lastSlot];
      const movedRec = this.records.get(movedId);
      if (movedRec) {
        movedRec.slotIndex = removeSlot;
        bucket.slotIds[removeSlot] = movedId;
        this.writeSlot(bucket, removeSlot, movedRec);
      }
    }

    bucket.slotIds.pop();
    bucket.count = Math.max(0, bucket.count - 1);
    for (let p = 0; p < bucket.meshes.length; p++) {
      bucket.meshes[p].count = bucket.count;
      bucket.meshes[p].instanceMatrix.needsUpdate = true;
    }

    this.records.delete(id);
    this.syncRootAttachment();
    this.invalidateRootBounds();
    return true;
  }

  public removeByPrefix(prefix: string): number {
    const matchingIds: string[] = [];
    for (const id of this.records.keys()) {
      if (id.startsWith(prefix)) {
        matchingIds.push(id);
      }
    }
    for (let i = 0; i < matchingIds.length; i++) {
      this.removeInstance(matchingIds[i]);
    }
    return matchingIds.length;
  }

  public removeInstancesInBucketNear2D(bucketKey: string, x: number, z: number, radius: number): string[] {
    const bucket = this.buckets.get(bucketKey);
    if (!bucket || bucket.count === 0) return [];
    const rSq = radius * radius;
    const removedIds: string[] = [];
    const snapshot = [...bucket.slotIds];
    for (let i = 0; i < snapshot.length; i++) {
      const id = snapshot[i];
      const rec = this.records.get(id);
      if (!rec) continue;
      const e = rec.matrix.elements;
      const dx = e[12] - x;
      const dz = e[14] - z;
      if (dx * dx + dz * dz <= rSq) {
        if (this.removeInstance(id)) {
          removedIds.push(id);
        }
      }
    }
    return removedIds;
  }

  public hasInstance(id: string): boolean {
    return this.records.has(id);
  }

  public getInstanceMatrix(id: string, target: THREE.Matrix4 = new THREE.Matrix4()): THREE.Matrix4 | null {
    const rec = this.records.get(id);
    if (!rec) return null;
    return target.copy(rec.matrix);
  }

  public getInstanceUserData(id: string): Record<string, any> | undefined {
    return this.records.get(id)?.userData;
  }

  public getInstanceBoundingBox(id: string, target: THREE.Box3 = new THREE.Box3()): THREE.Box3 | null {
    const rec = this.records.get(id);
    if (!rec) return null;
    const bucket = this.buckets.get(rec.bucketKey);
    if (!bucket) return null;
    target.copy(bucket.localBounds).applyMatrix4(rec.matrix);
    return target;
  }

  public resolveSlotToId(bucketKey: string, slotIndex: number): string | null {
    const bucket = this.buckets.get(bucketKey);
    if (!bucket || slotIndex < 0 || slotIndex >= bucket.count) return null;
    return bucket.slotIds[slotIndex] ?? null;
  }

  public resolveHitToItemId(hit: THREE.Intersection): string | null {
    if (!hit || hit.instanceId === undefined || hit.instanceId === null) return null;
    const obj = hit.object;
    if (!obj?.userData?.isInstancedBatch) return null;
    const bucketKey = obj.userData.batchBucketKey as string | undefined;
    if (!bucketKey) return null;
    return this.resolveSlotToId(bucketKey, hit.instanceId);
  }

  public setBucketVisibility(bucketKey: string, visible: boolean, partName?: string): void {
    const bucket = this.buckets.get(bucketKey);
    if (!bucket) return;
    if (partName) {
      const m = bucket.partMap.get(partName);
      if (m) m.visible = visible;
    } else {
      for (const m of bucket.meshes) {
        m.visible = visible;
      }
    }
  }

  public getPartMesh(bucketKey: string, partName: string): THREE.InstancedMesh | undefined {
    return this.buckets.get(bucketKey)?.partMap.get(partName);
  }

  public getBucketMeshes(bucketKey: string): THREE.InstancedMesh[] {
    return this.buckets.get(bucketKey)?.meshes ?? [];
  }

  /**
   * Composes and frusum-culls an instance batch directly inside C++20/WASM SIMD128,
   * updating the GPU instanceMatrix buffer in a single contiguous Float32Array slice.
   */
  public syncTransformBatchViaWasm(
    bucketKey: string,
    positions: Array<{ x: number; y: number; z: number; yaw: number; scale?: number }>,
    camera: THREE.Camera,
    maxDist: number = 900,
    nearBypassDist: number = 22
  ): number {
    const bucket = this.buckets.get(bucketKey);
    const core = WasmCoreBridge.getShared();
    if (!bucket || !core || typeof core.exports.cull_batch_compose_trs !== 'function') return -1;

    const n = Math.min(positions.length, 4096);
    if (n <= 0) {
      for (const m of bucket.meshes) m.count = 0;
      return 0;
    }
    if (n > bucket.capacity) {
      this.growBucket(bucket, n);
    }

    const ex = core.exports;
    const pX = core.f32View(ex.cull_batch_pos_x_ptr(), n);
    const pY = core.f32View(ex.cull_batch_pos_y_ptr(), n);
    const pZ = core.f32View(ex.cull_batch_pos_z_ptr(), n);
    const pYaw = core.f32View(ex.cull_batch_yaw_ptr(), n);
    const pScale = core.f32View(ex.cull_batch_scale_ptr(), n * 3);
    const pRad = core.f32View(ex.cull_batch_radii_ptr(), n);

    for (let i = 0; i < n; i++) {
      const it = positions[i];
      pX[i] = it.x;
      pY[i] = it.y;
      pZ[i] = it.z;
      pYaw[i] = it.yaw;
      const sc = it.scale ?? 1.0;
      pScale[i * 3 + 0] = sc;
      pScale[i * 3 + 1] = sc;
      pScale[i * 3 + 2] = sc;
      pRad[i] = 4.0 * sc;
    }

    const vp = new THREE.Matrix4().multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
    core.f32View(ex.cull_batch_view_proj_ptr(), 16).set(vp.elements);
    ex.cull_batch_extract_frustum();

    const visCount = ex.cull_batch_compose_trs(
      n,
      camera.position.x,
      camera.position.y,
      camera.position.z,
      maxDist,
      nearBypassDist,
      4.0
    );

    const outMats = core.f32View(ex.cull_batch_out_matrices_ptr(), n * 16);
    const visIndices = core.i32View(ex.cull_batch_out_vis_indices_ptr(), visCount);
    bucket.count = visCount;

    for (const mesh of bucket.meshes) {
      const dst = mesh.instanceMatrix.array as Float32Array;
      for (let i = 0; i < visCount; i++) {
        const srcIdx = visIndices[i];
        dst.set(outMats.subarray(srcIdx * 16, srcIdx * 16 + 16), i * 16);
      }
      mesh.count = visCount;
      mesh.instanceMatrix.needsUpdate = true;
    }
    return visCount;
  }

  public getStats(): InstancedBatcherStats {
    let totalInstances = 0;
    let activeBuckets = 0;
    let drawCalls = 0;
    const buckets: Record<string, InstancedBucketStats> = {};

    for (const [key, bucket] of this.buckets.entries()) {
      const visibleDrawCalls = bucket.count > 0 ? bucket.meshes.filter((m) => m.visible).length : 0;
      buckets[key] = {
        count: bucket.count,
        capacity: bucket.capacity,
        drawCalls: visibleDrawCalls,
      };
      if (bucket.count > 0) {
        activeBuckets++;
        totalInstances += bucket.count;
        drawCalls += visibleDrawCalls;
      }
    }

    return {
      totalInstances,
      activeBuckets,
      drawCalls,
      buckets,
    };
  }

  public clearBucket(bucketKey: string): void {
    const bucket = this.buckets.get(bucketKey);
    if (!bucket) return;
    for (const id of bucket.slotIds) {
      this.records.delete(id);
    }
    bucket.slotIds = [];
    bucket.count = 0;
    for (const m of bucket.meshes) {
      m.count = 0;
      m.instanceMatrix.needsUpdate = true;
    }
    this.invalidateRootBounds();
  }

  public clearAll(): void {
    for (const bucket of this.buckets.values()) {
      bucket.slotIds = [];
      bucket.count = 0;
      for (const m of bucket.meshes) {
        m.count = 0;
        m.instanceMatrix.needsUpdate = true;
      }
    }
    this.records.clear();
    this.syncRootAttachment();
    this.invalidateRootBounds();
  }

  public dispose(): void {
    for (const bucket of this.buckets.values()) {
      for (const m of bucket.meshes) {
        this.rootGroup.remove(m);
        m.dispose();
      }
    }
    this.buckets.clear();
    this.records.clear();
    if (this.rootGroup.parent) {
      this.rootGroup.parent.remove(this.rootGroup);
    }
  }

  private invalidateRootBounds(): void {
    this.rootGroup.userData._cachedBoundingSphere = undefined;
    if (this.parentContainer.userData) {
      this.parentContainer.userData._cachedBoundingSphere = undefined;
    }
  }
}
