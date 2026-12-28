import * as THREE from 'three';
import { GridSystem } from '../../world/GridSystem';
import { SpatialHashGrid, BBox2D } from './SpatialHashGrid';
import type { Terrain } from '../../world/Terrain';

const _scratchBoundBox = new THREE.Box3();

interface CachedBoundingSphereEntry {
  sphere: THREE.Sphere;
  matrixElements: number[];
  childCount: number;
}

/**
 * Returns a cached world-space bounding sphere for an Object3D,
 * automatically invalidating when world transform or child count changes
 * (or computing fresh for dynamic/animated/gizmo objects).
 */
export function getCachedWorldBoundingSphere(obj: THREE.Object3D): THREE.Sphere {
  const isCacheable = !obj.userData?.isDynamic && !obj.userData?.isAnimated && !obj.userData?.isGizmo;
  if (obj.matrixAutoUpdate) {
    obj.updateMatrix();
  }
  if (obj.parent) {
    obj.matrixWorld.multiplyMatrices(obj.parent.matrixWorld, obj.matrix);
  } else {
    obj.matrixWorld.copy(obj.matrix);
  }

  const cached = obj.userData?._cachedBoundingSphere as CachedBoundingSphereEntry | undefined;
  const elems = obj.matrixWorld.elements;

  if (isCacheable && cached && cached.childCount === obj.children.length) {
    let sameMatrix = true;
    const prev = cached.matrixElements;
    for (let i = 0; i < 16; i++) {
      if (prev[i] !== elems[i]) {
        sameMatrix = false;
        break;
      }
    }
    if (sameMatrix) {
      return cached.sphere;
    }
  }

  obj.updateMatrixWorld(true);
  _scratchBoundBox.setFromObject(obj);
  const sphere = cached ? cached.sphere : new THREE.Sphere();
  if (_scratchBoundBox.isEmpty()) {
    sphere.center.set(0, 0, 0);
    sphere.radius = -1;
  } else {
    _scratchBoundBox.getBoundingSphere(sphere);
  }

  if (isCacheable) {
    const matrixElements = cached ? cached.matrixElements : new Array<number>(16);
    for (let i = 0; i < 16; i++) {
      matrixElements[i] = elems[i];
    }
    if (!obj.userData) obj.userData = {};
    obj.userData._cachedBoundingSphere = {
      sphere,
      matrixElements,
      childCount: obj.children.length,
    } satisfies CachedBoundingSphereEntry;
  }

  return sphere;
}

/**
 * Fast broadphase ray vs cached bounding sphere test before triangle-level raycast.
 */
export function doesRayIntersectCachedSphere(ray: THREE.Ray, obj: THREE.Object3D): boolean {
  if (!obj.visible) return false;
  const sphere = getCachedWorldBoundingSphere(obj);
  if (sphere.radius < 0 || !Number.isFinite(sphere.radius)) return false;
  return ray.intersectsSphere(sphere);
}

/**
 * Tahap 2 (T2.4): Checks whether an Object3D and all its ancestors up to root scene have visible === true.
 * Three.js raycasting does NOT check parent/ancestor visibility when traversing child hierarchies.
 */
export function isObjectHierarchyVisible(obj: THREE.Object3D | null): boolean {
  let curr: THREE.Object3D | null = obj;
  while (curr) {
    if (!curr.visible) return false;
    curr = curr.parent;
  }
  return true;
}

export class RaycastManager {
  public static isObjectHierarchyVisible = isObjectHierarchyVisible;
  public static getCachedWorldBoundingSphere = getCachedWorldBoundingSphere;
  public static doesRayIntersectCachedSphere = doesRayIntersectCachedSphere;
  private raycaster: THREE.Raycaster;
  private mouse: THREE.Vector2;
  private groundPlane: THREE.Plane;
  private domElement: HTMLElement;
  private camera: THREE.Camera;
  private gridSystem: GridSystem;
  private terrain: Terrain | null = null;

  public groundPoint: THREE.Vector3 = new THREE.Vector3();
  public snappedPoint: THREE.Vector3 = new THREE.Vector3();
  public isHoveringGround: boolean = false;

  // Visual cursor marker on the ground
  public cursorMarker: THREE.Mesh;
  private cursorVisibleEnabled: boolean = true;

  public setCursorVisible(enabled: boolean): void {
    this.cursorVisibleEnabled = enabled;
    if (!enabled) {
      this.cursorMarker.visible = false;
    }
  }

  // 2D Spatial Hash Grid to accelerate entity raycasting from O(N) to O(1)
  public spatialGrid: SpatialHashGrid<THREE.Object3D> = new SpatialHashGrid<THREE.Object3D>(20);
  private spatialEntityRefs: Map<string, { obj: THREE.Object3D; parent: THREE.Object3D | null }> = new Map();
  private registeredSpatialEntities: WeakSet<THREE.Object3D> = new WeakSet();
  private registeredSpatialParents: WeakSet<THREE.Object3D> = new WeakSet();
  private readonly _spatialParentCounts: Map<THREE.Object3D, number> = new Map();

  private static readonly CONTAINER_GROUP_NAMES = new Set([
    'BuildingsMasterGroup',
    'ArcadeCanopiesMasterGroup',
    'RoadsMasterGroup',
    'LotsMasterGroup',
    'LandscapeMasterGroup',
    'RiverManager_Master',
  ]);

  constructor(domElement: HTMLElement, camera: THREE.Camera, gridSystem: GridSystem, scene: THREE.Scene) {
    this.domElement = domElement;
    this.camera = camera;
    this.gridSystem = gridSystem;
    this.raycaster = new THREE.Raycaster();
    this.mouse = new THREE.Vector2(-999, -999);
    this.groundPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);

    // Crisp Crimson Pink halo ring on the terrain
    const ringGeom = new THREE.RingGeometry(0.3, 0.45, 32);
    ringGeom.rotateX(-Math.PI / 2);
    const ringMat = new THREE.MeshBasicMaterial({
      color: 0xfd6e8e,
      transparent: true,
      opacity: 0.72,
      side: THREE.DoubleSide,
      depthWrite: false
    });
    this.cursorMarker = new THREE.Mesh(ringGeom, ringMat);
    this.cursorMarker.position.set(0, 0.05, 0);
    this.cursorMarker.visible = false;
    this.cursorMarker.name = 'CursorMarker';
    scene.add(this.cursorMarker);

    this.domElement.addEventListener('mousemove', this.onMouseMove);
    this.domElement.addEventListener('mouseleave', this.onMouseLeave);
  }

  public setCamera(camera: THREE.Camera): void {
    this.camera = camera;
  }

  public getCurrentRay(): THREE.Ray {
    return this.raycaster.ray;
  }

  public setTerrain(terrain: Terrain | null): void {
    this.terrain = terrain;
  }

  private intersectTerrainHeightfield(ray: THREE.Ray, out: THREE.Vector3): boolean {
    if (!this.terrain || ray.direction.y > 0.25) return false;

    const halfSize = (this.terrain.size || 2000) * 0.5;
    const minY = -20;
    const maxY = 85;
    const maxRayDist = Math.max(1800, (this.terrain.size || 2000) * 1.8);

    let tStart = 0;
    let tEnd = maxRayDist;

    if (ray.direction.y < -1e-4) {
      tStart = Math.max(0, (maxY - ray.origin.y) / ray.direction.y);
      tEnd = Math.min(maxRayDist, (minY - ray.origin.y) / ray.direction.y);
    } else {
      if (ray.origin.y > maxY) return false;
      tStart = 0;
      const tMaxUp = ray.direction.y > 1e-4 ? (maxY - ray.origin.y) / ray.direction.y : 600;
      tEnd = Math.min(maxRayDist, Math.max(0, tMaxUp));
    }

    const clipAxis = (origin: number, dir: number, minB: number, maxB: number): boolean => {
      if (Math.abs(dir) < 1e-8) {
        return origin >= minB && origin <= maxB;
      }
      let t0 = (minB - origin) / dir;
      let t1 = (maxB - origin) / dir;
      if (t0 > t1) {
        const tmp = t0;
        t0 = t1;
        t1 = tmp;
      }
      tStart = Math.max(tStart, t0);
      tEnd = Math.min(tEnd, t1);
      return tEnd >= tStart;
    };

    if (!clipAxis(ray.origin.x, ray.direction.x, -halfSize, halfSize)) return false;
    if (!clipAxis(ray.origin.z, ray.direction.z, -halfSize, halfSize)) return false;
    if (tEnd <= tStart + 1e-4) return false;

    const steps = 72;
    const span = tEnd - tStart;
    let prevT = tStart;
    const startX = ray.origin.x + ray.direction.x * prevT;
    const startY = ray.origin.y + ray.direction.y * prevT;
    const startZ = ray.origin.z + ray.direction.z * prevT;
    const startH = this.terrain.getHeightAt(startX, startZ);
    let prevDiff = startY - startH;
    if (prevDiff <= 0) {
      out.set(startX, startH, startZ);
      return true;
    }

    for (let i = 1; i <= steps; i++) {
      const t = tStart + (i / steps) * span;
      const x = ray.origin.x + ray.direction.x * t;
      const y = ray.origin.y + ray.direction.y * t;
      const z = ray.origin.z + ray.direction.z * t;
      const h = this.terrain.getHeightAt(x, z);
      const diff = y - h;
      if (diff <= 0 && prevDiff > 0) {
        let lo = prevT;
        let hi = t;
        for (let b = 0; b < 8; b++) {
          const mid = 0.5 * (lo + hi);
          const mx = ray.origin.x + ray.direction.x * mid;
          const my = ray.origin.y + ray.direction.y * mid;
          const mz = ray.origin.z + ray.direction.z * mid;
          const mh = this.terrain.getHeightAt(mx, mz);
          if (my - mh <= 0) {
            hi = mid;
          } else {
            lo = mid;
          }
        }
        const tHit = 0.5 * (lo + hi);
        const hx = ray.origin.x + ray.direction.x * tHit;
        const hz = ray.origin.z + ray.direction.z * tHit;
        if (Math.abs(hx) > halfSize || Math.abs(hz) > halfSize) return false;
        out.set(hx, this.terrain.getHeightAt(hx, hz), hz);
        return true;
      }
      prevT = t;
      prevDiff = diff;
    }

    return false;
  }

  public pointerGeneration: number = 0;
  private rafPending: boolean = false;
  private pendingClientX: number = 0;
  private pendingClientY: number = 0;

  private onMouseMove = (e: MouseEvent): void => {
    this.pendingClientX = e.clientX;
    this.pendingClientY = e.clientY;
    if (!this.rafPending) {
      this.rafPending = true;
      requestAnimationFrame(() => {
        if (!this.domElement) {
          this.rafPending = false;
          return;
        }
        const rect = this.domElement.getBoundingClientRect();
        if (rect.width <= 0 || rect.height <= 0) {
          this.rafPending = false;
          return;
        }
        this.mouse.x = ((this.pendingClientX - rect.left) / rect.width) * 2 - 1;
        this.mouse.y = -((this.pendingClientY - rect.top) / rect.height) * 2 + 1;
        this.pointerGeneration++;
        this.update();
        this.rafPending = false;
      });
    }
  };

  private onMouseLeave = (): void => {
    this.mouse.set(-999, -999);
    this.pointerGeneration++;
    this.isHoveringGround = false;
    this.cursorMarker.visible = false;
  };

  public updateMousePosition(clientX: number, clientY: number): void {
    const rect = this.domElement.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;
    this.mouse.x = ((clientX - rect.left) / rect.width) * 2 - 1;
    this.mouse.y = -((clientY - rect.top) / rect.height) * 2 + 1;
    this.pointerGeneration++;
    this.update();
  }

  public update(): void {
    if (!this.cursorVisibleEnabled) {
      this.isHoveringGround = false;
      this.cursorMarker.visible = false;
      return;
    }
    if (!this.camera || this.mouse.x < -1 || this.mouse.x > 1 || this.mouse.y < -1 || this.mouse.y > 1) {
      this.isHoveringGround = false;
      this.cursorMarker.visible = false;
      return;
    }

    this.raycaster.setFromCamera(this.mouse, this.camera);
    const hitTerrain = this.terrain
      ? this.intersectTerrainHeightfield(this.raycaster.ray, this.groundPoint)
      : false;
    const hit = hitTerrain
      ? this.groundPoint
      : this.raycaster.ray.intersectPlane(this.groundPlane, this.groundPoint);

    if (hit) {
      this.isHoveringGround = true;
      this.snappedPoint = this.gridSystem.snapVector(this.groundPoint);
      this.snappedPoint.y = 0;
      const markerY = this.terrain
        ? this.terrain.getHeightAt(this.snappedPoint.x, this.snappedPoint.z)
        : 0;
      this.cursorMarker.position.set(this.snappedPoint.x, markerY + 0.08, this.snappedPoint.z);
      this.cursorMarker.visible = this.cursorVisibleEnabled;
    } else {
      this.isHoveringGround = false;
      this.cursorMarker.visible = false;
    }
  }

  private trackSpatialEntity(id: string, obj: THREE.Object3D): void {
    this.untrackSpatialEntity(id);
    const parent = obj.parent;
    this.registeredSpatialEntities.add(obj);
    if (parent) {
      this._spatialParentCounts.set(parent, (this._spatialParentCounts.get(parent) ?? 0) + 1);
      this.registeredSpatialParents.add(parent);
    }
    this.spatialEntityRefs.set(id, { obj, parent });
  }

  private untrackSpatialEntity(id: string): void {
    const prev = this.spatialEntityRefs.get(id);
    if (!prev) return;
    this.registeredSpatialEntities.delete(prev.obj);
    const parent = prev.parent ?? prev.obj.parent;
    if (parent) {
      const nextCount = (this._spatialParentCounts.get(parent) ?? 1) - 1;
      if (nextCount <= 0) {
        this._spatialParentCounts.delete(parent);
        this.registeredSpatialParents.delete(parent);
      } else {
        this._spatialParentCounts.set(parent, nextCount);
      }
    }
    this.spatialEntityRefs.delete(id);
  }

  public registerSpatialObject(id: string, aabb: BBox2D, obj: THREE.Object3D): void {
    this.trackSpatialEntity(id, obj);
    this.spatialGrid.insert(id, aabb, obj);
  }

  public unregisterSpatialObject(id: string): void {
    this.untrackSpatialEntity(id);
    this.spatialGrid.remove(id);
  }

  public updateSpatialObject(id: string, aabb: BBox2D, obj: THREE.Object3D): void {
    this.trackSpatialEntity(id, obj);
    this.spatialGrid.update(id, aabb, obj);
  }

  public clearSpatialGrid(): void {
    this.spatialGrid.clear();
    this.spatialEntityRefs.clear();
    this._spatialParentCounts.clear();
    this.registeredSpatialEntities = new WeakSet();
    this.registeredSpatialParents = new WeakSet();
  }

  public raycastObjects(objects: THREE.Object3D[]): THREE.Intersection[] {
    if (!this.camera || objects.length === 0) return [];
    this.raycaster.setFromCamera(this.mouse, this.camera);
    const ray = this.raycaster.ray;

    const finalTargets: THREE.Object3D[] = [];
    const finalTargetSet = new Set<THREE.Object3D>();
    const pushUniqueTarget = (target: THREE.Object3D): void => {
      if (!finalTargetSet.has(target)) {
        finalTargetSet.add(target);
        finalTargets.push(target);
      }
    };

    const spatialTargets: THREE.Object3D[] = [];
    const unmanagedInputs: THREE.Object3D[] = [];

    for (let i = 0; i < objects.length; i++) {
      const obj = objects[i];
      if (!obj || !obj.visible) continue;
      if (this.registeredSpatialEntities.has(obj) || this.registeredSpatialParents.has(obj)) {
        spatialTargets.push(obj);
      } else {
        unmanagedInputs.push(obj);
      }
    }

    // Spatial-managed targets: strictly use spatial grid + cached sphere broadphase (no brute-force fallback)
    if (spatialTargets.length > 0 && this.spatialGrid.getItemCount() > 0) {
      const groundHint = this.isHoveringGround ? this.groundPoint : undefined;
      const candidates = this.spatialGrid.queryRay(ray, groundHint);
      if (candidates.length > 0) {
        const candidateSet = new Set(candidates);
        for (let i = 0; i < spatialTargets.length; i++) {
          const obj = spatialTargets[i];
          if (candidateSet.has(obj)) {
            if (doesRayIntersectCachedSphere(ray, obj)) {
              const ext = obj.getObjectByName('ExteriorShell');
              pushUniqueTarget(ext && ext.visible ? ext : obj);
            }
          } else if (obj.children && obj.children.length > 0) {
            for (let c = 0; c < obj.children.length; c++) {
              const child = obj.children[c];
              if (
                (candidateSet.has(child) || ((child as any).isBatchedMesh && child.visible)) &&
                doesRayIntersectCachedSphere(ray, child)
              ) {
                const ext = child.getObjectByName('ExteriorShell');
                pushUniqueTarget(ext && ext.visible ? ext : child);
              }
            }
          }
        }
      }
    }

    // Unmanaged targets (roads, lots, landscape, rivers, or direct standalone objects): unpack master containers + cached sphere broadphase
    for (let i = 0; i < unmanagedInputs.length; i++) {
      const obj = unmanagedInputs[i];
      if (RaycastManager.CONTAINER_GROUP_NAMES.has(obj.name) && obj.children.length > 0) {
        for (let c = 0; c < obj.children.length; c++) {
          const child = obj.children[c];
          if (doesRayIntersectCachedSphere(ray, child)) {
            const ext = child.getObjectByName('ExteriorShell');
            pushUniqueTarget(ext && ext.visible ? ext : child);
          }
        }
      } else if (doesRayIntersectCachedSphere(ray, obj)) {
        const ext = obj.getObjectByName('ExteriorShell');
        pushUniqueTarget(ext && ext.visible ? ext : obj);
      }
    }

    if (finalTargets.length === 0) return [];
    const hits = this.raycaster.intersectObjects(finalTargets, true);
    return hits.filter((h) => isObjectHierarchyVisible(h.object));
  }

  public dispose(): void {
    this.domElement.removeEventListener('mousemove', this.onMouseMove);
    this.domElement.removeEventListener('mouseleave', this.onMouseLeave);
    this.clearSpatialGrid();
    this.cursorMarker.geometry.dispose();
    (this.cursorMarker.material as THREE.Material).dispose();
  }
}
