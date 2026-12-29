import * as THREE from 'three';
import { PolygonMath } from '../../math/PolygonMath';
import {
  doesRayIntersectCachedSphere,
  getCachedWorldBoundingSphere,
} from '../RaycastManager';
import { BuildingInstance } from '../../../buildings/PrefabTypes';
import {
  FIRST_PERSON_FURNITURE_CATALOG,
  FurnitureCatalogItem,
  computeRotatedFurnitureHalfExtents,
} from '../../../buildings/FirstPersonFurnitureCatalog';
import { PlacedFurnitureData } from '../../commands/CityCommands';
import { WasmCoreInstance } from '../../../wasm/WasmCoreBridge';
import { WasmPhase3Batch, WasmFurnitureColliderInput } from '../../../wasm/WasmPhase3Batch';
import { FootstepMaterial } from '../../../audio/ProceduralAudio';
import type { FirstPersonController } from '../FirstPersonController';

const FURNITURE_CATALOG_BY_ID = new Map<string, FurnitureCatalogItem>(
  FIRST_PERSON_FURNITURE_CATALOG.map((it) => [it.id, it])
);

const RAY_CONTAINER_NAMES = new Set([
  'BuildingsMasterGroup',
  'ArcadeCanopiesMasterGroup',
  'RoadsMasterGroup',
  'LotsMasterGroup',
  'LandscapeMasterGroup',
  'RiverManager_Master',
]);

const _polyQueryPt = { x: 0, y: 0 };

export function filterNearbyRayTargetsImpl(
  targets: THREE.Object3D | THREE.Object3D[] | undefined,
  origin: THREE.Vector3,
  maxDistXZ: number,
  out: THREE.Object3D[],
  ray?: THREE.Ray,
  forceMatrixUpdate: boolean = false
): THREE.Object3D[] {
  out.length = 0;
  if (!targets) return out;

  const candidates = Array.isArray(targets) ? targets : [targets];
  for (let i = 0; i < candidates.length; i++) {
    const target = candidates[i];
    if (!target || !target.visible) continue;

    if (RAY_CONTAINER_NAMES.has(target.name) && target.children.length > 0) {
      if (target.matrixAutoUpdate) target.updateMatrix();
      if (target.parent) {
        target.matrixWorld.multiplyMatrices(target.parent.matrixWorld, target.matrix);
      } else {
        target.matrixWorld.copy(target.matrix);
      }
      const children = target.children;
      for (let c = 0; c < children.length; c++) {
        const child = children[c];
        if (!child.visible) continue;
        const sphere = getCachedWorldBoundingSphere(child);
        if (sphere.radius < 0 || !Number.isFinite(sphere.radius)) continue;
        const dx = sphere.center.x - origin.x;
        const dz = sphere.center.z - origin.z;
        const limit = maxDistXZ + sphere.radius;
        if (dx * dx + dz * dz > limit * limit) continue;
        if (ray && !ray.intersectsSphere(sphere)) continue;
        if (forceMatrixUpdate) child.updateMatrixWorld(true);
        out.push(child);
      }
    } else {
      const sphere = getCachedWorldBoundingSphere(target);
      if (sphere.radius < 0 || !Number.isFinite(sphere.radius)) continue;
      const dx = sphere.center.x - origin.x;
      const dz = sphere.center.z - origin.z;
      const limit = maxDistXZ + sphere.radius;
      if (dx * dx + dz * dz > limit * limit) continue;
      if (ray && !ray.intersectsSphere(sphere)) continue;
      if (forceMatrixUpdate) target.updateMatrixWorld(true);
      out.push(target);
    }
  }
  return out;
}

export function worldToBuildingLocalImpl(
  bld: BuildingInstance,
  bldGroup: THREE.Object3D | undefined | null,
  worldPoint: THREE.Vector3,
  out: THREE.Vector3 = new THREE.Vector3()
): THREE.Vector3 {
  if (bldGroup) {
    const needsRigidNormalize =
      Math.abs(bldGroup.scale.x - 1) > 1e-4 ||
      Math.abs(bldGroup.scale.y - 1) > 1e-4 ||
      Math.abs(bldGroup.scale.z - 1) > 1e-4;
    if (needsRigidNormalize) {
      const sx = bldGroup.scale.x;
      const sy = bldGroup.scale.y;
      const sz = bldGroup.scale.z;
      bldGroup.scale.set(1, 1, 1);
      bldGroup.parent?.updateMatrixWorld(true);
      bldGroup.updateMatrixWorld(true);
      out.copy(worldPoint);
      bldGroup.worldToLocal(out);
      bldGroup.scale.set(sx, sy, sz);
      bldGroup.updateMatrixWorld(true);
      return out;
    }
    bldGroup.parent?.updateMatrixWorld(true);
    bldGroup.updateMatrixWorld(true);
    out.copy(worldPoint);
    return bldGroup.worldToLocal(out);
  }
  const dx = worldPoint.x - bld.position.x;
  const dy = worldPoint.y - bld.position.y;
  const dz = worldPoint.z - bld.position.z;
  const rot = bld.rotationY || 0;
  const cos = Math.cos(rot);
  const sin = Math.sin(rot);
  return out.set(dx * cos - dz * sin, dy, dx * sin + dz * cos);
}

export function buildingLocalToWorldImpl(
  bld: BuildingInstance,
  bldGroup: THREE.Object3D | undefined | null,
  localPoint: THREE.Vector3,
  out: THREE.Vector3 = new THREE.Vector3()
): THREE.Vector3 {
  if (bldGroup) {
    const needsRigidNormalize =
      Math.abs(bldGroup.scale.x - 1) > 1e-4 ||
      Math.abs(bldGroup.scale.y - 1) > 1e-4 ||
      Math.abs(bldGroup.scale.z - 1) > 1e-4;
    if (needsRigidNormalize) {
      const sx = bldGroup.scale.x;
      const sy = bldGroup.scale.y;
      const sz = bldGroup.scale.z;
      bldGroup.scale.set(1, 1, 1);
      bldGroup.parent?.updateMatrixWorld(true);
      bldGroup.updateMatrixWorld(true);
      out.copy(localPoint);
      bldGroup.localToWorld(out);
      bldGroup.scale.set(sx, sy, sz);
      bldGroup.updateMatrixWorld(true);
      return out;
    }
    bldGroup.parent?.updateMatrixWorld(true);
    bldGroup.updateMatrixWorld(true);
    out.copy(localPoint);
    return bldGroup.localToWorld(out);
  }
  const rot = bld.rotationY || 0;
  const cos = Math.cos(rot);
  const sin = Math.sin(rot);
  return out.set(
    bld.position.x + (localPoint.x * cos + localPoint.z * sin),
    bld.position.y + localPoint.y,
    bld.position.z + (-localPoint.x * sin + localPoint.z * cos)
  );
}

export function isPlacedFurnitureObjectImpl(obj: THREE.Object3D | null): boolean {
  let cur: THREE.Object3D | null = obj;
  while (cur) {
    if (
      cur.userData?.furnitureId ||
      cur.userData?.isFurniture ||
      cur.name === 'DynamicFurnitureGroup' ||
      (typeof cur.name === 'string' && cur.name.startsWith('Furniture_'))
    ) {
      return true;
    }
    cur = cur.parent;
  }
  return false;
}

export function isPositionInsideInnerWallsImpl(
  bld: BuildingInstance,
  x: number,
  z: number
): boolean {
  const dx = x - bld.position.x;
  const dz = z - bld.position.z;
  const rot = bld.rotationY || 0;
  const cos = Math.cos(rot);
  const sin = Math.sin(rot);
  const localX = dx * cos - dz * sin;
  const localZ = dx * sin + dz * cos;

  const wallInset = 0.12;
  const effMainW = bld.subParts?.main_tower?.partWidth ?? bld.width ?? 10;
  const effMainL = bld.subParts?.main_tower?.partDepth ?? bld.length ?? 10;
  const hw = effMainW * 0.5 - wallInset;
  const hl = effMainL * 0.5 - wallInset;

  if (hw <= 0 || hl <= 0) return false;

  if (bld.footprintPolygon && bld.footprintPolygon.length >= 3) {
    _polyQueryPt.x = localX;
    _polyQueryPt.y = localZ;
    if (PolygonMath.isPointInPolygon(_polyQueryPt, bld.footprintPolygon)) {
      return true;
    }
  }

  if (Math.abs(localX) <= hw && Math.abs(localZ) <= hl) {
    return true;
  }

  if (bld.subParts?.side_wing) {
    const wingW = bld.subParts.side_wing.partWidth;
    const wingD = bld.subParts.side_wing.partDepth;
    const wingCenterX = hw + wingW * 0.5;
    const wingHalfW = Math.max(0.1, wingW * 0.5 - wallInset);
    const wingHalfL = Math.max(0.1, wingD * 0.5 - wallInset);
    if (
      Math.abs(localX - wingCenterX) <= wingHalfW &&
      Math.abs(localZ) <= wingHalfL
    ) {
      return true;
    }
  }

  return false;
}

export function syncFurnitureCollidersToWasmImpl(
  fp: FirstPersonController,
  bld: BuildingInstance,
  plinth: number,
  core: WasmCoreInstance
): void {
  const internal = fp as any;
  const placed = (bld.userData?.placedFurniture || []) as PlacedFurnitureData[];
  const len = placed.length;
  let hA = 2166136261;
  let hB = 0;
  for (let i = 0; i < len; i++) {
    const f = placed[i];
    const px = f.position[0];
    const py = f.position[1] || 0;
    const pz = f.position[2];
    const rot = f.rotationY || 0;
    const fl = f.floorIndex || 1;
    const loc = f.isGroupLocalY ? 1 : 0;
    const t0 = f.type.charCodeAt(0) || 0;
    const idLen = f.id.length;
    const idLast = idLen > 0 ? f.id.charCodeAt(idLen - 1) : 0;
    hA = (hA * 33 + fl * 97 + loc * 13 + t0 * 7 + idLen * 29 + idLast) | 0;
    hB += (px * 13.37 + py * 7.91 + pz * 19.73 + rot * 31.11) * (i + 1);
  }

  if (
    bld.id === internal._wasmSyncedBldId &&
    plinth === internal._wasmSyncedPlinth &&
    len === internal._wasmSyncedLen &&
    hA === internal._wasmSyncedHashA &&
    hB === internal._wasmSyncedHashB
  ) {
    return;
  }

  internal._wasmFurnitureIdMap.clear();
  const colliders: WasmFurnitureColliderInput[] = new Array(len);
  for (let i = 0; i < len; i++) {
    const fur = placed[i];
    const itemId = i + 1;
    internal._wasmFurnitureIdMap.set(fur.id, itemId);
    const furItem = FURNITURE_CATALOG_BY_ID.get(fur.type);
    const furBaseY = fur.isGroupLocalY ? fur.position[1] - plinth : fur.position[1] || 0;
    colliders[i] = {
      itemId,
      floorIndex: fur.floorIndex || 1,
      localX: fur.position[0],
      localZ: fur.position[2],
      baseY: furBaseY,
      height: furItem?.height ?? 0.85,
      width: furItem?.width ?? 0.8,
      depth: furItem?.depth ?? 0.8,
      rotationY: fur.rotationY || 0,
    };
  }
  WasmPhase3Batch.syncFurnitureCollidersWasm(colliders, 4.0, core);
  internal._wasmSyncedBldId = bld.id;
  internal._wasmSyncedPlinth = plinth;
  internal._wasmSyncedLen = len;
  internal._wasmSyncedHashA = hA;
  internal._wasmSyncedHashB = hB;
}

export function testFurnitureCollision2DImpl(
  fp: FirstPersonController,
  dx: number,
  dz: number,
  playerRadius: number = 0.20
): boolean {
  const internal = fp as any;
  const buildingManager = internal.buildingManager;
  if (!buildingManager) return true;

  const nextX = fp.position.x + dx;
  const nextZ = fp.position.z + dz;

  let bld: BuildingInstance | undefined;
  if (fp.insideBuildingId) {
    bld = buildingManager.buildings.get(fp.insideBuildingId);
  }
  if (!bld && typeof buildingManager.getBuildingAtPosition === 'function') {
    bld = buildingManager.getBuildingAtPosition(nextX, nextZ) ?? undefined;
  }
  if (!bld || !bld.userData?.placedFurniture || bld.userData.placedFurniture.length === 0) {
    return true;
  }

  const rot = bld.rotationY || 0;
  const cosR = Math.cos(rot);
  const sinR = Math.sin(rot);

  const curDx = fp.position.x - bld.position.x;
  const curDz = fp.position.z - bld.position.z;
  const curLocalX = curDx * cosR - curDz * sinR;
  const curLocalZ = curDx * sinR + curDz * cosR;

  const nextDx = nextX - bld.position.x;
  const nextDz = nextZ - bld.position.z;
  const nextLocalX = nextDx * cosR - nextDz * sinR;
  const nextLocalZ = nextDx * sinR + nextDz * cosR;

  const plinth = bld.plinthHeight ?? 0.35;
  const playerFeetLocalY = fp.position.y - fp.eyeHeight - (bld.position.y + plinth);

  const core = internal.resolveWasmCore() as WasmCoreInstance | null;
  if (core && typeof core.exports.phys_test_furniture_move_local === 'function') {
    syncFurnitureCollidersToWasmImpl(fp, bld, plinth, core);
    const ignoredId = fp.grabbedFurniture
      ? (internal._wasmFurnitureIdMap.get(fp.grabbedFurniture.data.id) ?? -1)
      : -1;
    return (
      core.exports.phys_test_furniture_move_local(
        curLocalX,
        curLocalZ,
        nextLocalX,
        nextLocalZ,
        playerFeetLocalY,
        fp.currentFloor,
        ignoredId,
        playerRadius
      ) === 1
    );
  }

  for (const fur of bld.userData.placedFurniture as PlacedFurnitureData[]) {
    if (fp.grabbedFurniture && fur.id === fp.grabbedFurniture.data.id) continue;
    if ((fur.floorIndex || 1) !== fp.currentFloor) continue;

    const furItem = FURNITURE_CATALOG_BY_ID.get(fur.type);
    const furHeight = furItem?.height ?? 0.85;
    if (furHeight <= 0.4) continue;

    const furBaseY = fur.isGroupLocalY ? fur.position[1] - plinth : fur.position[1] || 0;
    if (playerFeetLocalY >= furBaseY + furHeight - 0.05) continue;

    const { effectiveHalfW, effectiveHalfD } = computeRotatedFurnitureHalfExtents(
      furItem?.width ?? 0.8,
      furItem?.depth ?? 0.8,
      fur.rotationY || 0
    );

    const padW = effectiveHalfW + playerRadius;
    const padD = effectiveHalfD + playerRadius;

    const relNextX = Math.abs(nextLocalX - fur.position[0]);
    const relNextZ = Math.abs(nextLocalZ - fur.position[2]);

    if (relNextX < padW && relNextZ < padD) {
      const relCurX = Math.abs(curLocalX - fur.position[0]);
      const relCurZ = Math.abs(curLocalZ - fur.position[2]);

      if (relCurX < padW && relCurZ < padD) {
        const curNormDist = Math.hypot(relCurX / padW, relCurZ / padD);
        const nextNormDist = Math.hypot(relNextX / padW, relNextZ / padD);
        if (nextNormDist < curNormDist) {
          return false;
        }
      } else {
        return false;
      }
    }
  }

  return true;
}

export function testWallCollisionImpl(
  fp: FirstPersonController,
  dx: number,
  dz: number
): boolean {
  if (fp.fpGhostWalkXRay) return true;
  const moveLen = Math.hypot(dx, dz);
  if (moveLen < 0.0001) return true;

  const internal = fp as any;
  const playerRadius = 0.20;

  if (!fp.testFurnitureCollision2D(dx, dz, playerRadius)) {
    return false;
  }

  internal._scratchMoveDir.set(dx, 0, dz).normalize();
  internal._scratchOriginLow.set(fp.position.x, fp.position.y - 1.15, fp.position.z);
  internal._scratchOriginWaist.set(fp.position.x, fp.position.y - 0.75, fp.position.z);
  internal._scratchOriginChest.set(fp.position.x, fp.position.y - 0.35, fp.position.z);

  const buildingManager = internal.buildingManager;
  if (!buildingManager || buildingManager.masterGroup.children.length === 0) {
    return true;
  }

  const nearby = filterNearbyRayTargetsImpl(
    buildingManager.masterGroup.children,
    fp.position,
    Math.max(1.0, moveLen + playerRadius + 0.5),
    internal._nearbyTargetsScratch
  );
  if (nearby.length === 0) {
    return true;
  }

  const origins = [
    internal._scratchOriginLow,
    internal._scratchOriginWaist,
    internal._scratchOriginChest,
  ];
  for (let oIdx = 0; oIdx < origins.length; oIdx++) {
    const origin = origins[oIdx];
    internal.horizontalRaycaster.set(origin, internal._scratchMoveDir);
    internal.horizontalRaycaster.far = Math.max(0.35, moveLen + playerRadius);

    internal._nearbyRayScratch.length = 0;
    for (let i = 0; i < nearby.length; i++) {
      if (doesRayIntersectCachedSphere(internal.horizontalRaycaster.ray, nearby[i])) {
        internal._nearbyRayScratch.push(nearby[i]);
      }
    }
    if (internal._nearbyRayScratch.length === 0) continue;

    const hits = internal.horizontalRaycaster.intersectObjects(internal._nearbyRayScratch, true);

    for (let hIdx = 0; hIdx < hits.length; hIdx++) {
      const hit = hits[hIdx];
      const nameLower = hit.object.name ? hit.object.name.toLowerCase() : '';
      if (
        hit.object.userData?.isDoor ||
        hit.object.userData?.isWalkThroughPortal ||
        hit.object.userData?.isNoCollision ||
        hit.object.userData?.isStairStep ||
        hit.object.userData?.isStairStringer ||
        hit.object.userData?.isStairRailing ||
        hit.object.userData?.xrayRole === 'stair' ||
        isPlacedFurnitureObjectImpl(hit.object) ||
        nameLower.includes('door') ||
        nameLower.includes('portal') ||
        nameLower.includes('silhouette')
      ) {
        continue;
      }

      const hitBld = internal.getBuildingFromObject(hit.object);
      const isOpenWallBld =
        hitBld &&
        (hitBld.presetKey?.includes('pendopo') ||
          hitBld.presetKey?.includes('gazebo') ||
          hitBld.userData?.isOpenWallStructure ||
          hitBld.userData?.isOpenWall);

      if (isOpenWallBld) {
        const isSupportColumn =
          hit.object.userData?.isColumn ||
          hit.object.userData?.isPillar ||
          nameLower.includes('col') ||
          nameLower.includes('pillar') ||
          nameLower.includes('soko') ||
          nameLower.includes('umpak');

        if (!isSupportColumn) {
          continue;
        }
      }

      if (hit.distance < playerRadius) {
        if (hit.face) {
          internal._scratchWorldNormal
            .copy(hit.face.normal)
            .applyQuaternion(hit.object.getWorldQuaternion(internal._scratchWorldQuat));
          if (internal._scratchMoveDir.dot(internal._scratchWorldNormal) < -0.15) {
            return false;
          }
        } else {
          return false;
        }
      }
    }
  }

  return true;
}

export function sampleGroundHeightImpl(
  fp: FirstPersonController,
  x: number,
  z: number,
  isSpawning: boolean = false,
  probeOnly: boolean = false
): { y: number; onStairs: boolean } {
  const internal = fp as any;
  if (!probeOnly) {
    internal.isOnStairs = false;
  }

  const buildingManager = internal.buildingManager;
  const terrain = internal.terrain;

  const bld = buildingManager?.getBuildingAtPosition?.(x, z);
  const isStrictlyInside = bld ? fp.isPositionInsideInnerWalls(bld, x, z) : false;

  let isAtPlinth = false;
  let plinthTargetY = 0;
  if (bld) {
    const dx = x - bld.position.x;
    const dz = z - bld.position.z;
    const rot = bld.rotationY || 0;
    const cos = Math.cos(rot);
    const sin = Math.sin(rot);
    const localX = dx * cos - dz * sin;
    const localZ = dx * sin + dz * cos;
    const hw = (bld.width || 10) * 0.5 + 0.25;
    const hl = (bld.length || 10) * 0.5 + 0.25;
    if (Math.abs(localX) <= hw && Math.abs(localZ) <= hl) {
      isAtPlinth = true;
      plinthTargetY = bld.position.y + (bld.plinthHeight ?? 0.35);
    }
  }

  if (bld && isStrictlyInside) {
    const totalFloors = Math.max(1, bld.floorCount || (bld.floors ? bld.floors.length : 1));
    const flH = bld.floorHeight || 3.2;
    const plinth = bld.plinthHeight ?? 0.35;

    let effActiveFlight =
      internal.activeStairBuildingId === bld.id ? internal.activeStairFlightIndex : null;
    let effTargetFloor = Math.max(1, Math.min(totalFloors, fp.targetFloor));

    if (!probeOnly) {
      fp.insideBuildingId = bld.id;
      fp.insideBuildingName = bld.name;
      fp.totalFloors = totalFloors;
      if (internal.activeStairBuildingId !== bld.id) {
        internal.activeStairFlightIndex = null;
        internal.activeStairBuildingId = bld.id;
        effActiveFlight = null;
      }
    }

    const stairZones: any[] = bld.userData?.stairZones || (bld as any).stairZones || [];
    if (stairZones.length > 0) {
      const dx = x - bld.position.x;
      const dz = z - bld.position.z;
      const rot = bld.rotationY || 0;
      const cos = Math.cos(rot);
      const sin = Math.sin(rot);
      const localX = dx * cos - dz * sin;
      const localZ = dx * sin + dz * cos;

      const refZone = stairZones[0] as any;
      const spec = bld.stairwellSpec || bld.userData?.stairwellSpec || refZone?.stairwellSpec;
      const effW = bld.subParts?.main_tower?.partWidth ?? bld.width ?? 12;
      const coreX = spec?.x ?? refZone?.coreX ?? -Math.max(1.2, Math.min(effW * 0.35, effW * 0.22));
      const runLength = spec?.runLength ?? refZone?.runLength ?? 3.2;
      const flightW = spec?.width ?? 1.35;
      const fMinX = spec?.holeMinX ?? refZone?.localFlightMinX ?? coreX - flightW * 0.55;
      const fMaxX = spec?.holeMaxX ?? refZone?.localFlightMaxX ?? coreX + flightW * 0.55;
      const zEnd = spec ? spec.holeMaxZ - 0.02 : (refZone?.coreZ ?? 0) + runLength * 0.5;
      const zStart = spec ? zEnd - runLength : (refZone?.coreZ ?? 0) - runLength * 0.5;
      const fMinZ = (spec?.holeMinZ ?? zStart) - 0.35;
      const fMaxZ = (spec?.holeMaxZ ?? zEnd) + 0.35;

      const inStairFootprint =
        localX >= fMinX && localX <= fMaxX && localZ >= fMinZ && localZ <= fMaxZ;

      if (inStairFootprint) {
        const spanZ = Math.max(0.25, zEnd - zStart);
        const t = Math.max(0.0, Math.min(1.0, (localZ - zStart) / spanZ));

        let currentZone: any = null;
        if (effActiveFlight !== null) {
          currentZone = stairZones.find((sz: any) => sz.floorIndex === effActiveFlight) ?? null;
        } else {
          const upZone = stairZones.find((sz: any) => sz.floorIndex === effTargetFloor - 1);
          const downZone = stairZones.find((sz: any) => sz.floorIndex === effTargetFloor - 2);

          if (downZone && t >= 0.65) {
            currentZone = downZone;
          } else if (upZone) {
            currentZone = upZone;
          } else if (downZone && isSpawning) {
            currentZone = downZone;
          }
          if (currentZone && !probeOnly) {
            internal.activeStairFlightIndex = currentZone.floorIndex;
          }
        }

        if (currentZone) {
          const stairElevation = bld.position.y + currentZone.baseFloorY + t * currentZone.floorHeight;

          if (!probeOnly) {
            internal.isOnStairs = true;
            if (t >= 0.96) {
              fp.targetFloor = Math.min(totalFloors, currentZone.floorIndex + 2);
              fp.currentFloor = fp.targetFloor;
            } else if (t <= 0.04) {
              fp.targetFloor = Math.max(1, currentZone.floorIndex + 1);
              fp.currentFloor = fp.targetFloor;
            }
          }

          return { y: stairElevation, onStairs: true };
        }
      } else if (effActiveFlight !== null) {
        const exitedFloor =
          localZ >= (zStart + zEnd) * 0.5
            ? Math.min(totalFloors, effActiveFlight + 2)
            : Math.max(1, effActiveFlight + 1);
        effTargetFloor = exitedFloor;
        if (!probeOnly) {
          fp.targetFloor = exitedFloor;
          internal.activeStairFlightIndex = null;
        }
      }
    } else if (!probeOnly) {
      internal.activeStairFlightIndex = null;
    }

    const targetY = bld.position.y + plinth + (effTargetFloor - 1) * flH;
    if (!probeOnly) {
      fp.currentFloor = effTargetFloor;
    }
    return { y: targetY, onStairs: false };
  }

  if (!probeOnly) {
    fp.insideBuildingId = null;
    fp.insideBuildingName = null;
    fp.currentFloor = 1;
    fp.targetFloor = 1;
    fp.totalFloors = 1;
    internal.activeStairFlightIndex = null;
    internal.activeStairBuildingId = null;
  }

  let highestFloorY = -Infinity;
  const terrainY = terrain ? terrain.getHeightAt(x, z) : 0;

  const currentFeetY = fp.position.y - fp.eyeHeight;
  const rayCastStartY = isSpawning
    ? Math.max(50.0, fp.position.y + 10.0)
    : Math.max(currentFeetY + 0.55, terrainY + 0.55);

  internal._scratchRayOrigin.set(x, rayCastStartY, z);
  internal.downRaycaster.set(internal._scratchRayOrigin, internal._scratchDownDir);
  internal.downRaycaster.far = isSpawning ? 100.0 : Math.max(5.0, rayCastStartY - terrainY + 1.0);

  if (buildingManager?.masterGroup && buildingManager.masterGroup.children.length > 0) {
    const nearby = filterNearbyRayTargetsImpl(
      buildingManager.masterGroup.children,
      internal._scratchRayOrigin,
      1.0,
      internal._nearbyTargetsScratch,
      internal.downRaycaster.ray,
      true
    );
    if (nearby.length > 0) {
      const hits = internal.downRaycaster.intersectObjects(nearby, true);
      for (let i = 0; i < hits.length; i++) {
        const hit = hits[i];
        if (
          isPlacedFurnitureObjectImpl(hit.object) ||
          hit.object.userData?.isDoor ||
          hit.object.userData?.isWalkThroughPortal
        ) {
          continue;
        }

        if (hit.face) {
          internal._scratchWorldNormal
            .copy(hit.face.normal)
            .applyQuaternion(hit.object.getWorldQuaternion(internal._scratchWorldQuat));
          if (internal._scratchWorldNormal.y > 0.6) {
            if (isSpawning || hit.point.y <= currentFeetY + 0.55) {
              if (hit.point.y > highestFloorY) {
                highestFloorY = hit.point.y;
              }
            }
          }
        }
      }
    }
  }

  const roadMaster =
    (fp.engine as any)?.roadManager?.masterGroup ??
    (buildingManager as any)?.roadManager?.masterGroup;
  if (roadMaster && roadMaster.children && roadMaster.children.length > 0) {
    const isUnderWaterBed = !isSpawning && currentFeetY < -0.15;
    const roadRayStartY = isSpawning
      ? Math.max(rayCastStartY, terrainY + 6.0, 20.0)
      : Math.max(rayCastStartY, currentFeetY + (isUnderWaterBed ? 2.4 : 0.85));
    internal._scratchRayOrigin.set(x, roadRayStartY, z);
    internal.downRaycaster.set(internal._scratchRayOrigin, internal._scratchDownDir);
    internal.downRaycaster.far = isSpawning
      ? Math.max(25.0, roadRayStartY - terrainY + 5.0)
      : Math.max(5.0, roadRayStartY - terrainY + 2.0);

    const nearbyRoads = filterNearbyRayTargetsImpl(
      roadMaster.children,
      internal._scratchRayOrigin,
      1.0,
      internal._nearbyTargetsScratch,
      internal.downRaycaster.ray,
      true
    );
    if (nearbyRoads.length > 0) {
      const roadHits = internal.downRaycaster.intersectObjects(nearbyRoads, true);
      for (let i = 0; i < roadHits.length; i++) {
        const hit = roadHits[i];
        const obj = hit.object;
        if ((obj as THREE.InstancedMesh).isInstancedMesh) continue;
        if (obj.userData?.isApillPole || obj.userData?.isNoCollision) continue;
        const objName = obj.name || '';
        if (
          objName.startsWith('RoadProps') ||
          objName.startsWith('Apill') ||
          objName.startsWith('BridgeParapet') ||
          objName.startsWith('BridgePier') ||
          objName.startsWith('BridgeArch') ||
          objName.startsWith('BridgePylon') ||
          objName.startsWith('BridgeCable') ||
          objName.startsWith('BridgeRailing') ||
          objName.startsWith('FlyoverRail') ||
          objName.includes('Tree') ||
          objName.includes('Canopy') ||
          objName.includes('Island') ||
          objName.includes('Skirt') ||
          objName === 'SubsurfaceDrainage' ||
          objName === 'BoulevardMedianCurb'
        ) {
          continue;
        }
        if (hit.face) {
          internal._scratchWorldNormal
            .copy(hit.face.normal)
            .applyQuaternion(obj.getWorldQuaternion(internal._scratchWorldQuat));
          if (internal._scratchWorldNormal.y > 0.6) {
            const allowRiverBridgeRescue =
              isUnderWaterBed && hit.point.y <= 1.5 && hit.point.y - currentFeetY <= 2.4;
            const underDeckRescue =
              !fp.insideBuildingId &&
              currentFeetY < hit.point.y - 0.15 &&
              (hit.point.y - currentFeetY <= 0.85 || allowRiverBridgeRescue);
            if (isSpawning || hit.point.y <= currentFeetY + 0.55 || underDeckRescue) {
              if (hit.point.y > highestFloorY) {
                highestFloorY = hit.point.y;
              }
            }
          }
        }
      }
    }
  }

  const docksGroup = (fp.engine as any)?.marineAndSkyEcosystem?.docksGroup;
  if (docksGroup && docksGroup.children && docksGroup.children.length > 0) {
    const dockRayStartY = Math.max(rayCastStartY, terrainY + 6.0, 12.0);
    internal._scratchRayOrigin.set(x, dockRayStartY, z);
    internal.downRaycaster.set(internal._scratchRayOrigin, internal._scratchDownDir);
    internal.downRaycaster.far = Math.max(20.0, dockRayStartY - terrainY + 5.0);
    const dockHits = internal.downRaycaster.intersectObjects(docksGroup.children, true);
    for (let i = 0; i < dockHits.length; i++) {
      const hit = dockHits[i];
      if (hit.face) {
        internal._scratchWorldNormal
          .copy(hit.face.normal)
          .applyQuaternion(hit.object.getWorldQuaternion(internal._scratchWorldQuat));
        if (internal._scratchWorldNormal.y > 0.6) {
          const underDockRescue = !fp.insideBuildingId && currentFeetY < hit.point.y - 0.10;
          if (isSpawning || hit.point.y <= currentFeetY + 0.65 || underDockRescue) {
            if (hit.point.y > highestFloorY) {
              highestFloorY = hit.point.y;
            }
          }
        }
      }
    }
  }

  if (isAtPlinth) {
    if (isSpawning || plinthTargetY <= currentFeetY + 0.55) {
      if (plinthTargetY > highestFloorY) {
        highestFloorY = plinthTargetY;
      }
    }
  }

  return { y: Math.max(terrainY, highestFloorY), onStairs: false };
}

export function isDeepUnbridgedWaterImpl(
  fp: FirstPersonController,
  wx: number,
  wz: number
): boolean {
  const internal = fp as any;
  const terrain = internal.terrain;
  const buildingManager = internal.buildingManager;
  if (!terrain || fp.insideBuildingId) return false;

  const worldHalf = ((terrain as any).size ?? 400) * 0.5;
  if (Math.abs(wx) > worldHalf - 2.0 || Math.abs(wz) > worldHalf - 2.0) {
    return true;
  }

  const terrainY = terrain.getHeightAt(wx, wz);
  let inLakeBasin = false;
  let lakeSurfaceY = -0.45;
  const lakeBasins: Array<{ x: number; z: number; radius: number; waterLevelY: number }> | undefined =
    (terrain as any).lakeBasins;
  if (lakeBasins && lakeBasins.length > 0) {
    for (let i = 0; i < lakeBasins.length; i++) {
      const lake = lakeBasins[i];
      const r = lake.radius + 0.2;
      const dx = wx - lake.x;
      const dz = wz - lake.z;
      if (dx * dx + dz * dz <= r * r && terrainY < lake.waterLevelY - 0.10) {
        inLakeBasin = true;
        lakeSurfaceY = Math.max(lakeSurfaceY, lake.waterLevelY);
      }
    }
  } else if (
    typeof (terrain as any).isPointInLakeWater === 'function' &&
    (terrain as any).isPointInLakeWater(wx, wz, 0.2)
  ) {
    inLakeBasin = true;
    lakeSurfaceY = Math.max(0.0, terrainY + 0.5);
  }

  const riverMgr = (fp.engine as any)?.riverManager ?? (terrain as any)?.riverManager;
  const inRiverChannel =
    riverMgr && typeof riverMgr.isPointInRiver === 'function' && riverMgr.isPointInRiver(wx, wz);

  if (terrainY >= -0.15 && !inLakeBasin && !inRiverChannel) return false;

  const minWalkableSurfaceY = inLakeBasin ? lakeSurfaceY - 0.12 : -0.10;
  const rayStartY = Math.max(terrainY + 12.0, lakeSurfaceY + 12.0, 24.0);
  internal._scratchRayOrigin.set(wx, rayStartY, wz);
  internal.downRaycaster.set(internal._scratchRayOrigin, internal._scratchDownDir);
  internal.downRaycaster.far = Math.max(36.0, rayStartY - terrainY + 8.0);

  const roadMaster =
    (fp.engine as any)?.roadManager?.masterGroup ??
    (buildingManager as any)?.roadManager?.masterGroup;
  if (roadMaster && roadMaster.children && roadMaster.children.length > 0) {
    const nearbyRoads = filterNearbyRayTargetsImpl(
      roadMaster.children,
      internal._scratchRayOrigin,
      1.0,
      internal._nearbyTargetsScratch,
      internal.downRaycaster.ray,
      true
    );
    if (nearbyRoads.length > 0) {
      const roadHits = internal.downRaycaster.intersectObjects(nearbyRoads, true);
      for (let i = 0; i < roadHits.length; i++) {
        const hit = roadHits[i];
        const objName = hit.object.name || '';
        if (
          (hit.object as THREE.InstancedMesh).isInstancedMesh ||
          objName.startsWith('RoadProps') ||
          objName.startsWith('BridgeParapet') ||
          objName.startsWith('BridgePier') ||
          objName.includes('Skirt')
        ) {
          continue;
        }
        if (hit.point.y >= minWalkableSurfaceY) return false;
      }
    }
  }

  const docksGroup = (fp.engine as any)?.marineAndSkyEcosystem?.docksGroup;
  if (docksGroup && docksGroup.children && docksGroup.children.length > 0) {
    const dockHits = internal.downRaycaster.intersectObjects(docksGroup.children, true);
    for (let i = 0; i < dockHits.length; i++) {
      if (dockHits[i].point.y >= minWalkableSurfaceY) return false;
    }
  }

  if (buildingManager?.masterGroup && buildingManager.masterGroup.children.length > 0) {
    const nearbyBlds = filterNearbyRayTargetsImpl(
      buildingManager.masterGroup.children,
      internal._scratchRayOrigin,
      1.0,
      internal._nearbyTargetsScratch,
      internal.downRaycaster.ray,
      true
    );
    if (nearbyBlds.length > 0) {
      const bldHits = internal.downRaycaster.intersectObjects(nearbyBlds, true);
      for (let i = 0; i < bldHits.length; i++) {
        if (bldHits[i].point.y >= minWalkableSurfaceY) return false;
      }
    }
  }

  return true;
}

export function checkIfUnderRoofImpl(fp: FirstPersonController, pos: THREE.Vector3): boolean {
  if (fp.insideBuildingId) return true;
  const internal = fp as any;
  const buildingManager = internal.buildingManager;
  if (!buildingManager || !buildingManager.masterGroup || buildingManager.masterGroup.children.length === 0) {
    return false;
  }

  internal.upRaycaster.set(pos, internal._scratchUpDir);
  internal.upRaycaster.far = 6.0;
  const nearby = filterNearbyRayTargetsImpl(
    buildingManager.masterGroup.children,
    pos,
    1.0,
    internal._nearbyTargetsScratch,
    internal.upRaycaster.ray,
    true
  );
  if (nearby.length === 0) return false;
  const hits = internal.upRaycaster.intersectObjects(nearby, true);
  return hits.some((h: THREE.Intersection) => !isPlacedFurnitureObjectImpl(h.object) && h.distance <= 6.0);
}

export function checkHeadroomAboveImpl(
  fp: FirstPersonController,
  x: number,
  groundY: number,
  z: number,
  minHeadroom: number = 1.7
): boolean {
  const internal = fp as any;
  const buildingManager = internal.buildingManager;
  const bld = buildingManager?.getBuildingAtPosition?.(x, z);
  if (bld) {
    const flH = bld.floorHeight || 3.2;
    const plinth = bld.plinthHeight ?? 0.35;
    const totalFloors = Math.max(1, bld.floorCount || (bld.floors ? bld.floors.length : 1));
    const effFloor =
      internal.isOnStairs &&
      internal.activeStairFlightIndex !== null &&
      internal.activeStairBuildingId === bld.id
        ? Math.min(totalFloors, internal.activeStairFlightIndex + 2)
        : Math.max(1, fp.currentFloor);
    const ceilingY = bld.position.y + plinth + effFloor * flH;
    if (ceilingY - groundY < minHeadroom) {
      return false;
    }
  }

  if (buildingManager && buildingManager.masterGroup && buildingManager.masterGroup.children.length > 0) {
    internal._scratchRayOrigin.set(x, groundY + 0.05, z);
    internal.upRaycaster.set(internal._scratchRayOrigin, internal._scratchUpDir);
    internal.upRaycaster.far = minHeadroom;
    const nearby = filterNearbyRayTargetsImpl(
      buildingManager.masterGroup.children,
      internal._scratchRayOrigin,
      1.0,
      internal._nearbyTargetsScratch,
      internal.upRaycaster.ray,
      true
    );
    if (nearby.length > 0) {
      const hits = internal.upRaycaster.intersectObjects(nearby, true);
      for (let i = 0; i < hits.length; i++) {
        const hit = hits[i];
        const ud = hit.object.userData || {};
        if (
          isPlacedFurnitureObjectImpl(hit.object) ||
          ud.isNoCollision ||
          ud.isWindowGlass ||
          ud.isDoor ||
          ud.isInteractiveDoor ||
          ud.isStairStep ||
          ud.isStairStringer ||
          ud.isStairRailing ||
          ud.xrayRole === 'stair'
        ) {
          continue;
        }
        if (hit.distance < minHeadroom - 0.05) {
          return false;
        }
      }
    }
  }
  return true;
}

export function isSurfaceFurnitureImpl(
  fp: FirstPersonController,
  x: number,
  groundY: number,
  z: number
): boolean {
  const internal = fp as any;
  const buildingManager = internal.buildingManager;
  if (!buildingManager || !buildingManager.masterGroup || buildingManager.masterGroup.children.length === 0) {
    return false;
  }
  internal._scratchRayOrigin.set(x, groundY + 1.0, z);
  internal.downRaycaster.set(internal._scratchRayOrigin, internal._scratchDownDir);
  internal.downRaycaster.far = 1.5;
  const nearby = filterNearbyRayTargetsImpl(
    buildingManager.masterGroup.children,
    internal._scratchRayOrigin,
    1.0,
    internal._nearbyTargetsScratch,
    internal.downRaycaster.ray,
    true
  );
  if (nearby.length === 0) return false;
  const hits = internal.downRaycaster.intersectObjects(nearby, true);
  for (let i = 0; i < hits.length; i++) {
    if (isPlacedFurnitureObjectImpl(hits[i].object)) {
      return true;
    }
  }
  return false;
}

export function evaluatePredictiveStepUpImpl(
  fp: FirstPersonController,
  dx: number,
  dz: number
): {
  canStep: boolean;
  aheadGroundY: number;
  deltaY: number;
  blocked: boolean;
  reason?: 'ok' | 'wall' | 'headroom' | 'furniture' | 'flat';
} {
  const moveLen = Math.hypot(dx, dz);
  if (moveLen < 0.0001) {
    return {
      canStep: false,
      aheadGroundY: fp.position.y - fp.eyeHeight,
      deltaY: 0,
      blocked: false,
      reason: 'flat',
    };
  }

  const dirX = dx / moveLen;
  const dirZ = dz / moveLen;
  const probeDist = Math.max(0.25, Math.min(0.45, moveLen * 2.0));
  const probeX = fp.position.x + dirX * probeDist;
  const probeZ = fp.position.z + dirZ * probeDist;

  const currentSample = sampleGroundHeightImpl(fp, fp.position.x, fp.position.z, false, true);
  const aheadSample = sampleGroundHeightImpl(fp, probeX, probeZ, false, true);
  const currentGroundY = currentSample.y;
  const aheadGroundY = aheadSample.y;
  const deltaY = aheadGroundY - currentGroundY;

  if (fp.fpGhostWalkXRay) {
    return {
      canStep: deltaY >= 0.05 && deltaY <= 0.42,
      aheadGroundY,
      deltaY,
      blocked: false,
      reason: 'ok',
    };
  }

  if (currentSample.onStairs || aheadSample.onStairs) {
    if (deltaY > 1.25) {
      return { canStep: false, aheadGroundY, deltaY, blocked: true, reason: 'wall' };
    }
    return {
      canStep: deltaY >= 0.05,
      aheadGroundY,
      deltaY,
      blocked: false,
      reason: deltaY >= 0.05 ? 'ok' : 'flat',
    };
  }

  if (deltaY > 0.42) {
    return { canStep: false, aheadGroundY, deltaY, blocked: true, reason: 'wall' };
  }

  if (deltaY >= 0.05 && deltaY <= 0.42) {
    const hasHeadroom = fp.checkHeadroomAbove(probeX, aheadGroundY, probeZ, 1.7);
    if (!hasHeadroom) {
      return { canStep: false, aheadGroundY, deltaY, blocked: true, reason: 'headroom' };
    }
    if (fp.isSurfaceFurniture(probeX, aheadGroundY, probeZ)) {
      return { canStep: false, aheadGroundY, deltaY, blocked: true, reason: 'furniture' };
    }
    return { canStep: true, aheadGroundY, deltaY, blocked: false, reason: 'ok' };
  }

  return { canStep: false, aheadGroundY, deltaY, blocked: false, reason: 'flat' };
}

export function classifySurfaceFromObjectImpl(obj: THREE.Object3D): FootstepMaterial | null {
  const tag = (obj.userData?.surfaceType || obj.userData?.materialType || obj.name || '').toLowerCase();
  const mat = (obj as THREE.Mesh).material;
  const matName = (Array.isArray(mat) ? mat.map((m) => m.name).join(' ') : mat?.name || '').toLowerCase();
  const str = `${tag} ${matName}`;

  if (str.includes('wood') || str.includes('kayu') || str.includes('parket') || str.includes('deck')) return 'wood';
  if (str.includes('ceramic') || str.includes('keramik') || str.includes('marble') || str.includes('marmer') || str.includes('tile') || str.includes('granit')) return 'ceramic';
  if (str.includes('paving') || str.includes('concrete') || str.includes('beton') || str.includes('trotoar') || str.includes('sidewalk') || str.includes('plinth')) return 'paving';
  if (str.includes('asphalt') || str.includes('aspal') || str.includes('road') || str.includes('street')) return 'asphalt';
  if (str.includes('grass') || str.includes('rumput') || str.includes('lawn') || str.includes('taman')) return 'grass';
  if (str.includes('dirt') || str.includes('tanah') || str.includes('soil') || str.includes('gravel') || str.includes('pasir')) return 'dirt';
  return null;
}

export function detectSurfaceMaterialImpl(fp: FirstPersonController): FootstepMaterial {
  const internal = fp as any;
  const buildingManager = internal.buildingManager;
  const terrain = internal.terrain;

  if (fp.insideBuildingId && buildingManager) {
    const bld = buildingManager.buildings.get(fp.insideBuildingId);
    if (bld) {
      const floorIdx = Math.max(0, fp.currentFloor - 1);
      const layout = bld.interiorLayouts?.[floorIdx];
      if (layout?.rooms) {
        const dx = fp.position.x - bld.position.x;
        const dz = fp.position.z - bld.position.z;
        const rot = bld.rotationY || 0;
        _polyQueryPt.x = Math.cos(rot) * dx - Math.sin(rot) * dz;
        _polyQueryPt.y = Math.sin(rot) * dx + Math.cos(rot) * dz;
        const room = layout.rooms.find((r: any) => PolygonMath.isPointInPolygon(_polyQueryPt, r.boundary));
        if (room) {
          if (
            (room as any).floorMaterial === 'wood' ||
            room.name.toLowerCase().includes('teras') ||
            (room.type as string) === 'terrace'
          ) {
            return 'wood';
          }
        }
      }
      return 'ceramic';
    }
  }

  internal._scratchRayOrigin.set(fp.position.x, fp.position.y, fp.position.z);
  internal.downRaycaster.set(internal._scratchRayOrigin, internal._scratchDownDir);
  internal.downRaycaster.far = 2.5;

  if (buildingManager?.masterGroup && buildingManager.masterGroup.children.length > 0) {
    const nearbyBlds = filterNearbyRayTargetsImpl(
      buildingManager.masterGroup.children,
      internal._scratchRayOrigin,
      1.0,
      internal._nearbyTargetsScratch,
      internal.downRaycaster.ray
    );
    if (nearbyBlds.length > 0) {
      const hits = internal.downRaycaster.intersectObjects(nearbyBlds, true);
      for (let i = 0; i < hits.length; i++) {
        if (isPlacedFurnitureObjectImpl(hits[i].object)) continue;
        const mat = classifySurfaceFromObjectImpl(hits[i].object);
        if (mat) return mat;
      }
    }
  }

  if (fp.engine?.roadManager?.masterGroup && fp.engine.roadManager.masterGroup.children.length > 0) {
    const nearbyRoads = filterNearbyRayTargetsImpl(
      fp.engine.roadManager.masterGroup.children,
      internal._scratchRayOrigin,
      1.0,
      internal._nearbyTargetsScratch,
      internal.downRaycaster.ray
    );
    if (nearbyRoads.length > 0) {
      const roadHits = internal.downRaycaster.intersectObjects(nearbyRoads, true);
      for (let i = 0; i < roadHits.length; i++) {
        const name = (roadHits[i].object.name || '').toLowerCase();
        if (name.includes('sidewalk') || name.includes('trotoar') || name.includes('curb') || name.includes('paving')) {
          return 'paving';
        }
        return 'asphalt';
      }
    }
  }

  if (terrain) {
    const h = terrain.getHeightAt(fp.position.x, fp.position.z);
    if (h < -0.2) return 'dirt';
    return 'grass';
  }

  return 'paving';
}

export function findSafeFloorClearancePointImpl(
  fp: FirstPersonController,
  bld: BuildingInstance,
  floorNum: number
): THREE.Vector3 {
  const rot = bld.rotationY || 0;
  const cosR = Math.cos(rot);
  const sinR = Math.sin(rot);
  const flH = bld.floorHeight || 3.2;
  const plinth = bld.plinthHeight ?? 0.35;
  const groundY = bld.position.y + plinth + (floorNum - 1) * flH;

  const curDx = fp.position.x - bld.position.x;
  const curDz = fp.position.z - bld.position.z;
  const curLocalX = cosR * curDx - sinR * curDz;
  const curLocalZ = sinR * curDx + cosR * curDz;

  const innerHalfW = (bld.width || 10) * 0.5 - 0.25;
  const innerHalfL = (bld.length || 10) * 0.5 - 0.25;
  const isInsideWalls = Math.abs(curLocalX) <= innerHalfW && Math.abs(curLocalZ) <= innerHalfL;

  const placed: PlacedFurnitureData[] = bld.userData?.placedFurniture || [];
  const collidesWithFurniture = placed.some((fur) => {
    if ((fur.floorIndex || 1) !== floorNum) return false;
    const furItem = FURNITURE_CATALOG_BY_ID.get(fur.type);
    const furHW = (furItem?.width ?? 0.8) * 0.5 + 0.25;
    const furHD = (furItem?.depth ?? 0.8) * 0.5 + 0.25;
    return Math.abs(curLocalX - fur.position[0]) < furHW && Math.abs(curLocalZ - fur.position[2]) < furHD;
  });

  if (isInsideWalls && !collidesWithFurniture) {
    return new THREE.Vector3(fp.position.x, groundY + fp.eyeHeight, fp.position.z);
  }

  const landingX = -Math.max(1.2, (bld.width || 12) * 0.22) - 0.68;
  const landingZ = 1.8;
  const landingCollides = placed.some((fur) => {
    if ((fur.floorIndex || 1) !== floorNum) return false;
    const furItem = FURNITURE_CATALOG_BY_ID.get(fur.type);
    const furHW = (furItem?.width ?? 0.8) * 0.5 + 0.25;
    const furHD = (furItem?.depth ?? 0.8) * 0.5 + 0.25;
    return Math.abs(landingX - fur.position[0]) < furHW && Math.abs(landingZ - fur.position[2]) < furHD;
  });

  if (!landingCollides && Math.abs(landingX) <= innerHalfW && Math.abs(landingZ) <= innerHalfL) {
    const worldX = bld.position.x + (cosR * landingX + sinR * landingZ);
    const worldZ = bld.position.z + (-sinR * landingX + cosR * landingZ);
    return new THREE.Vector3(worldX, groundY + fp.eyeHeight, worldZ);
  }

  return new THREE.Vector3(bld.position.x, groundY + fp.eyeHeight, bld.position.z);
}
