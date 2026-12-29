import * as THREE from 'three';
import { InteriorInteractiveSystem } from '../../../buildings/InteriorInteractiveSystem';
import { proceduralAudio, FootstepMaterial } from '../../../audio/ProceduralAudio';
import { acousticAnalyzer } from '../../../analysis/AcousticAnalyzer';
import { PolygonMath } from '../../math/PolygonMath';
import {
  doesRayIntersectCachedSphere,
  isObjectHierarchyVisible,
} from '../RaycastManager';
import { BuildingInstance, PREFAB_CATALOG } from '../../../buildings/PrefabTypes';
import { LandscapeItem } from '../../../world/LandscapeManager';
import {
  FirstPersonFurnitureBuilder,
  FIRST_PERSON_FURNITURE_CATALOG,
  FIRST_PERSON_EXTERIOR_CATALOG,
  FIRST_PERSON_MATERIAL_PALETTE,
  FurnitureCatalogItem,
  FurnitureSlotType,
  computeRotatedFurnitureHalfExtents,
} from '../../../buildings/FirstPersonFurnitureCatalog';
import {
  PlaceFurnitureCommand,
  RemoveFurnitureCommand,
  MoveFurnitureCommand,
  PaintSurfaceCommand,
  PlacedFurnitureData,
  AddBuildingCommand,
  AddLandscapeItemCommand,
} from '../../commands/CityCommands';
import { showSnackbar } from '../../../ui/state/useSnackbarStore';
import {
  buildingLocalToWorldImpl,
  filterNearbyRayTargetsImpl,
  isPlacedFurnitureObjectImpl,
  worldToBuildingLocalImpl,
} from './FpCollisionHelper';
import type { FirstPersonController, MicroRoomMetrics } from '../FirstPersonController';

const FURNITURE_CATALOG_BY_ID = new Map<string, FurnitureCatalogItem>(
  FIRST_PERSON_FURNITURE_CATALOG.map((it) => [it.id, it])
);

// Zero-alloc per-frame scratchpad instances for center raycast, placement, & telemetry
const _centerNdc = new THREE.Vector2(0, 0);
const _clickNdc = new THREE.Vector2(0, 0);
const _clickRaycaster = new THREE.Raycaster();
const _npcCenterScratch = new THREE.Vector3();
const _toNpcScratch = new THREE.Vector3();
const _hitLocalScratch = new THREE.Vector3();
const _localTargetScratch = new THREE.Vector3();
const _worldTargetScratch = new THREE.Vector3();
const _wallNormalScratch = new THREE.Vector3();
const _wallQuatScratch = new THREE.Quaternion();
const _camDirScratch = new THREE.Vector3();
const _roomLocalPtScratch = new THREE.Vector2();
const _roadQueryPtScratch = new THREE.Vector2();

export function checkFurniturePlacementValidityImpl(
  bld: BuildingInstance,
  localX: number,
  localZ: number,
  furnitureId: string,
  localRotationY: number,
  floorIndex: number,
  ignoreFurnitureId?: string
): { valid: boolean; reason: 'ok' | 'wall' | 'overlap' } {
  const furItem = FURNITURE_CATALOG_BY_ID.get(furnitureId);
  const { effectiveHalfW, effectiveHalfD } = computeRotatedFurnitureHalfExtents(
    furItem?.width ?? 0.8,
    furItem?.depth ?? 0.8,
    localRotationY
  );

  const innerHalfW = (bld.width || 10) * 0.5 - 0.16;
  const innerHalfL = (bld.length || 10) * 0.5 - 0.16;
  if (
    Math.abs(localX) + effectiveHalfW > innerHalfW + 0.015 ||
    Math.abs(localZ) + effectiveHalfD > innerHalfL + 0.015
  ) {
    return { valid: false, reason: 'wall' };
  }

  const existing: PlacedFurnitureData[] = bld.userData?.placedFurniture || [];
  const candMinX = localX - effectiveHalfW;
  const candMaxX = localX + effectiveHalfW;
  const candMinZ = localZ - effectiveHalfD;
  const candMaxZ = localZ + effectiveHalfD;
  const eps = 0.02;

  for (let i = 0; i < existing.length; i++) {
    const f = existing[i];
    if (ignoreFurnitureId && f.id === ignoreFurnitureId) continue;
    if ((f.floorIndex || 1) !== floorIndex) continue;

    const otherItem = FURNITURE_CATALOG_BY_ID.get(f.type);
    const { effectiveHalfW: otherHW, effectiveHalfD: otherHD } = computeRotatedFurnitureHalfExtents(
      otherItem?.width ?? 0.8,
      otherItem?.depth ?? 0.8,
      f.rotationY || 0
    );

    const otherMinX = f.position[0] - otherHW;
    const otherMaxX = f.position[0] + otherHW;
    const otherMinZ = f.position[2] - otherHD;
    const otherMaxZ = f.position[2] + otherHD;

    if (
      candMinX < otherMaxX - eps &&
      candMaxX > otherMinX + eps &&
      candMinZ < otherMaxZ - eps &&
      candMaxZ > otherMinZ + eps
    ) {
      return { valid: false, reason: 'overlap' };
    }
  }

  return { valid: true, reason: 'ok' };
}

export function updateCenterRaycastImpl(fp: FirstPersonController): void {
  if (!fp.isActive) return;

  const internal = fp as any;
  const camera = internal.camera as THREE.PerspectiveCamera;
  const buildingManager = internal.buildingManager;
  const terrain = internal.terrain;

  fp.centerRaycaster.setFromCamera(_centerNdc, camera);
  const isInside = Boolean(fp.insideBuildingId);
  fp.centerRaycaster.near = isInside ? 0.3 : 1.5;
  fp.centerRaycaster.far = isInside ? 8.0 : 40.0;

  fp.reticleActionLabel = null;
  fp.hoveredFurniture = null;
  fp.hoveredDoor = null;
  fp.hoveredLightTarget = null;
  fp.hoveredSurface = null;
  fp.isPlacementValid = false;

  // 0. Interactive Doors (within 3.0m)
  const doorTarget = InteriorInteractiveSystem.getInstance().findTargetDoor(
    fp.centerRaycaster.ray.origin,
    fp.centerRaycaster.ray.direction,
    3.0
  );
  if (doorTarget) {
    const actionText = doorTarget.door.targetRatio >= 0.5 ? 'Tutup Pintu' : 'Buka Pintu';
    fp.hoveredDoor = {
      id: doorTarget.door.id,
      label: actionText,
      isOpen: doorTarget.door.isOpen,
    };
    fp.reticleActionLabel = `[Klik Kiri / E] ${actionText}`;
    if (fp.fpHandsFreeMode) {
      return;
    }
  }

  // 1. Hovered placed furniture / interactive fixtures if inside building
  const selectedFurItem = FURNITURE_CATALOG_BY_ID.get(fp.selectedFurnitureId);
  const isPlacingTabletop =
    !fp.fpHandsFreeMode &&
    fp.activeDockTab === 'furniture' &&
    Boolean(
      selectedFurItem?.allowedSlots?.includes('tabletop') &&
        !selectedFurItem?.allowedSlots?.includes('floor')
    );

  if (isInside && fp.insideBuildingId && buildingManager && !fp.grabbedFurniture && !isPlacingTabletop) {
    const bldGroup = buildingManager.getBuildingGroup(fp.insideBuildingId);
    if (bldGroup) {
      internal._nearbyRayScratch.length = 0;
      for (let i = 0; i < bldGroup.children.length; i++) {
        const child = bldGroup.children[i];
        if (doesRayIntersectCachedSphere(fp.centerRaycaster.ray, child)) {
          internal._nearbyRayScratch.push(child);
        }
      }
      const hits =
        internal._nearbyRayScratch.length > 0
          ? fp.centerRaycaster
              .intersectObjects(internal._nearbyRayScratch, true)
              .filter((h) => isObjectHierarchyVisible(h.object))
          : [];
      for (let hIdx = 0; hIdx < hits.length; hIdx++) {
        const hit = hits[hIdx];
        let cur: THREE.Object3D | null = hit.object;
        while (cur && cur !== bldGroup) {
          if (cur.userData?.furnitureId) {
            const furType = cur.userData.type || '';
            const furItem = FURNITURE_CATALOG_BY_ID.get(furType);
            fp.hoveredFurniture = {
              id: cur.userData.furnitureId,
              type: furType,
              name: furItem?.name || 'Perabot',
              buildingId: fp.insideBuildingId,
            };
            if (fp.fpHandsFreeMode) {
              if ((furItem?.isSeat || fp.nearbySeat) && hit.distance <= 2.8) {
                fp.reticleActionLabel = `[Klik Kiri / F] Duduk di ${fp.hoveredFurniture.name}`;
              } else if (
                furType === 'table_lamp' ||
                furType === 'floor_lamp' ||
                furType === 'wall_sconce'
              ) {
                fp.hoveredLightTarget = {
                  buildingId: fp.insideBuildingId,
                  label: fp.hoveredFurniture.name,
                };
                fp.reticleActionLabel = `[Klik Kiri / L] Lampu 2700K (${fp.hoveredFurniture.name})`;
              } else {
                fp.reticleActionLabel = null;
              }
            } else {
              fp.reticleActionLabel = `[G] Geser  [V] Salin  [X] Hapus ${fp.hoveredFurniture.name}${furItem?.isSeat ? '  [F] Duduk' : ''}`;
            }
            fp.isPlacementValid = false;
            return;
          }
          cur = cur.parent;
        }
      }
    }
  }

  if (fp.fpHandsFreeMode) {
    if (fp.isSeated) {
      fp.reticleActionLabel = fp.nearbyBrtBusLabel ? `[F] Naik Bus ${fp.nearbyBrtBusLabel}` : null;
    } else if (fp.nearbyBrtBusLabel) {
      fp.reticleActionLabel = `[F] Naik Bus ${fp.nearbyBrtBusLabel}`;
    } else if (fp.nearbyVehicle) {
      const srcTag = fp.nearbyVehicle.source === 'parked' ? ' (Parkir)' : '';
      fp.reticleActionLabel = `[Klik Kiri / F] Kendarai ${fp.nearbyVehicle.label}${srcTag}`;
    } else if (fp.nearbySeat) {
      fp.reticleActionLabel = `[E / F / Klik] Duduk di ${fp.nearbySeat.label}`;
    } else if (isInside && fp.insideBuildingId) {
      if (fp.centerRaycaster.ray.direction.y > 0.35) {
        fp.hoveredLightTarget = { buildingId: fp.insideBuildingId, label: 'Lampu Ruangan 2700K' };
        fp.reticleActionLabel = `[Klik Kiri / L] ${fp.isCeilingLightOn ? 'Matikan' : 'Nyalakan'} Lampu 2700K`;
      }
    }
    return;
  }

  if (fp.nearbyVehicle && fp.activeTool === 'pointer') {
    const srcTag = fp.nearbyVehicle.source === 'parked' ? ' (Parkir)' : '';
    fp.reticleActionLabel = `[F] Kendarai ${fp.nearbyVehicle.label}${srcTag}`;
  }

  // 2. Active Tool: Laser Measure
  if (fp.activeTool === 'laser_measure') {
    const targets: THREE.Object3D[] = [];
    if (buildingManager) {
      const nearbyBlds = filterNearbyRayTargetsImpl(
        buildingManager.masterGroup.children,
        camera.position,
        fp.centerRaycaster.far + 1.0,
        internal._nearbyLaserScratch,
        fp.centerRaycaster.ray
      );
      for (let i = 0; i < nearbyBlds.length; i++) {
        targets.push(nearbyBlds[i]);
      }
    }
    if (terrain?.chunkGroup && terrain.chunkGroup.visible && terrain.chunkMeshes?.length > 0) {
      targets.push(terrain.chunkGroup);
    } else if (terrain?.mesh && terrain.mesh.visible) {
      targets.push(terrain.mesh);
    }
    const hits =
      targets.length > 0
        ? fp.centerRaycaster.intersectObjects(targets, true).filter((h) => isObjectHierarchyVisible(h.object))
        : [];
    if (hits.length > 0) {
      const hit = hits[0];
      fp.currentPlacementTarget.copy(hit.point);
      fp.isPlacementValid = true;
      const ptNum = fp.laserPoints.length === 0 ? '1' : '2';
      fp.reticleActionLabel = `[Klik Kiri] Titik ${ptNum} Laser (${hit.distance.toFixed(2)} m)`;
    }
    return;
  }

  // 3. Active Tool: Material Painter
  if (fp.activeTool === 'material_painter') {
    if (buildingManager) {
      fp.centerRaycaster.near = 0.15;
      fp.centerRaycaster.far = 16.0;
      const nearbyBlds = filterNearbyRayTargetsImpl(
        buildingManager.masterGroup.children,
        camera.position,
        fp.centerRaycaster.far + 2.0,
        internal._nearbyTargetsScratch,
        fp.centerRaycaster.ray
      );
      const rawHits =
        nearbyBlds.length > 0
          ? fp.centerRaycaster.intersectObjects(nearbyBlds, true).filter((h) => {
              if (!isObjectHierarchyVisible(h.object)) return false;
              const ud = h.object.userData || {};
              if (
                ud.isWindowGlass ||
                ud.isSeeThroughWindow ||
                ud.isInteractiveDoor ||
                ud.isDoor ||
                ud.isDetailProp ||
                ud.isNoCollision ||
                h.object.name === 'WindowGlass' ||
                isPlacedFurnitureObjectImpl(h.object)
              ) {
                return false;
              }
              return true;
            })
          : [];
      if (rawHits.length > 0) {
        const hit =
          rawHits.find((h) =>
            Boolean(
              h.object.userData?.paintableWall ||
                h.object.userData?.xrayRole === 'wall' ||
                h.object.userData?.surfaceType === 'floor'
            )
          ) || rawHits[0];
        const isFloor =
          hit.object.userData?.surfaceType === 'floor' ||
          hit.object.userData?.xrayRole === 'floor' ||
          (hit.face ? Math.abs(hit.face.normal.y) > 0.65 && !hit.object.userData?.paintableWall : false);
        const surfaceType: 'wall' | 'floor' = isFloor ? 'floor' : 'wall';
        let bldId = fp.insideBuildingId || hit.object.userData?.buildingId || '';
        if (!bldId) {
          let cur: THREE.Object3D | null = hit.object;
          while (cur) {
            if (cur.userData?.buildingId) {
              bldId = cur.userData.buildingId;
              break;
            }
            cur = cur.parent;
          }
        }
        const wallSurfaceId: string | undefined = hit.object.userData?.wallSurfaceId;
        fp.hoveredSurface = { type: surfaceType, buildingId: bldId, point: hit.point, wallSurfaceId };
        fp.isPlacementValid = Boolean(bldId);
        const matItem = FIRST_PERSON_MATERIAL_PALETTE.find((m) => m.id === fp.selectedMaterialId);
        fp.reticleActionLabel = `[Klik Kiri] Cat ${surfaceType === 'wall' ? 'Dinding' : 'Lantai'} (${matItem?.name || ''})`;
      }
    }
    return;
  }

  // 4. Tab 1: Furnitur Interior
  if (fp.activeDockTab === 'furniture') {
    if (!isInside || !fp.insideBuildingId) {
      fp.reticleActionLabel = 'Masuk ke dalam gedung untuk menaruh perabot';
      fp.isPlacementValid = false;
      return;
    }
    const bld = buildingManager?.buildings.get(fp.insideBuildingId);
    const bldGroup = buildingManager?.getBuildingGroup(fp.insideBuildingId);
    if (!bld || !bldGroup) return;

    bldGroup.parent?.updateMatrixWorld(true);
    bldGroup.updateMatrixWorld(true);

    const curFurItem = selectedFurItem;
    const allowedSlots = curFurItem?.allowedSlots || ['floor'];
    const isTabletopOnly = allowedSlots.includes('tabletop') && !allowedSlots.includes('floor');
    const isWallOnly = allowedSlots.includes('wall') && !allowedSlots.includes('floor');
    const plinthH = bld.plinthHeight ?? 0.35;
    const rot = bld.rotationY || 0;

    internal._nearbyRayScratch.length = 0;
    for (let i = 0; i < bldGroup.children.length; i++) {
      const child = bldGroup.children[i];
      if (doesRayIntersectCachedSphere(fp.centerRaycaster.ray, child)) {
        internal._nearbyRayScratch.push(child);
      }
    }
    const hits =
      internal._nearbyRayScratch.length > 0
        ? fp.centerRaycaster
            .intersectObjects(internal._nearbyRayScratch, true)
            .filter((h) => isObjectHierarchyVisible(h.object))
        : [];

    if (hits.length === 0) {
      fp.isPlacementValid = false;
      return;
    }

    if (isTabletopOnly) {
      const furHit = hits.find((h) => isPlacedFurnitureObjectImpl(h.object));
      let validTabletop = false;
      if (furHit && furHit.face && furHit.face.normal.y > 0.6) {
        const parentInfo = fp.getPlacedFurnitureFromObject(furHit.object);
        const parentFur = bld.userData?.placedFurniture?.find(
          (f: PlacedFurnitureData) => f.id === parentInfo?.id
        );
        const parentSpec = parentFur ? FURNITURE_CATALOG_BY_ID.get(parentFur.type) : undefined;

        if (parentFur && parentSpec?.hasTopSurface) {
          const hitLocal = worldToBuildingLocalImpl(bld, bldGroup, furHit.point, _hitLocalScratch);
          const parentRot = parentFur.rotationY || 0;
          const cosP = Math.cos(parentRot);
          const sinP = Math.sin(parentRot);
          const relX = hitLocal.x - parentFur.position[0];
          const relZ = hitLocal.z - parentFur.position[2];

          const tableLocalX = relX * cosP - relZ * sinP;
          const tableLocalZ = relX * sinP + relZ * cosP;

          const snappedX = Math.round(tableLocalX / 0.05) * 0.05;
          const snappedZ = Math.round(tableLocalZ / 0.05) * 0.05;

          const bounds = parentSpec.topSurfaceBounds || {
            width: (parentSpec.width || 1.0) * 0.9,
            depth: (parentSpec.depth || 0.6) * 0.9,
          };
          const itemHalfW = (curFurItem?.width || 0.3) * 0.5;
          const itemHalfD = (curFurItem?.depth || 0.3) * 0.5;
          const maxHalfX = Math.max(0, bounds.width * 0.5 - itemHalfW);
          const maxHalfZ = Math.max(0, bounds.depth * 0.5 - itemHalfD);
          const clampedX = Math.max(-maxHalfX, Math.min(maxHalfX, snappedX));
          const clampedZ = Math.max(-maxHalfZ, Math.min(maxHalfZ, snappedZ));

          const newRelX = clampedX * cosP + clampedZ * sinP;
          const newRelZ = -clampedX * sinP + clampedZ * cosP;
          const finalLocalX = parentFur.position[0] + newRelX;
          const finalLocalZ = parentFur.position[2] + newRelZ;
          const topElevation = parentSpec.topSurfaceHeight ?? parentSpec.height;
          const parentGroupLocalY = parentFur.isGroupLocalY
            ? parentFur.position[1]
            : plinthH + parentFur.position[1];
          const finalGroupLocalY = parentGroupLocalY + topElevation;

          _localTargetScratch.set(finalLocalX, finalGroupLocalY, finalLocalZ);
          buildingLocalToWorldImpl(bld, bldGroup, _localTargetScratch, _worldTargetScratch);

          fp.currentPlacementTarget.copy(_worldTargetScratch);
          fp.pendingFurnitureSlot = 'tabletop';
          fp.pendingParentId = parentFur.id;
          fp.isPlacementValid = true;
          fp.reticleActionLabel = `[Klik Kiri] Taruh ${curFurItem?.name || 'Perabot'} di atas meja  [R] Putar`;
          validTabletop = true;
        }
      }

      if (!validTabletop) {
        fp.isPlacementValid = false;
        fp.pendingFurnitureSlot = 'tabletop';
        fp.pendingParentId = undefined;
        fp.currentPlacementTarget.copy(hits[0].point);
        fp.reticleActionLabel = 'Membutuhkan permukaan meja (tabletop)';
      }
    } else if (isWallOnly) {
      const wallHit = hits.find((h) => {
        if (isPlacedFurnitureObjectImpl(h.object)) return false;
        return h.face && Math.abs(h.face.normal.y) < 0.2;
      });

      let validWall = false;
      if (wallHit && wallHit.face) {
        const floorBaseY = (fp.currentFloor - 1) * (bld.floorHeight || 3.2);
        const heightFromFloor = wallHit.point.y - bld.position.y - plinthH - floorBaseY;

        if (heightFromFloor >= 0.8 && heightFromFloor <= 2.2) {
          _wallNormalScratch
            .copy(wallHit.face.normal)
            .applyQuaternion(wallHit.object.getWorldQuaternion(_wallQuatScratch))
            .normalize();

          fp.currentPlacementTarget.copy(wallHit.point).addScaledVector(_wallNormalScratch, 0.02);
          fp.placementRotation = Math.atan2(_wallNormalScratch.x, _wallNormalScratch.z);
          fp.pendingFurnitureSlot = 'wall';
          fp.pendingParentId = undefined;
          fp.isPlacementValid = true;
          fp.reticleActionLabel = `[Klik Kiri] Pasang ${curFurItem?.name || 'Hiasan'} pada dinding`;
          validWall = true;
        }
      }

      if (!validWall) {
        fp.isPlacementValid = false;
        fp.pendingFurnitureSlot = 'wall';
        fp.pendingParentId = undefined;
        fp.currentPlacementTarget.copy(hits[0].point);
        fp.reticleActionLabel = 'Membutuhkan dinding vertikal (wall) (0,8 m - 2,2 m)';
      }
    } else {
      const firstHit = hits[0];
      const isAimingAtWall = firstHit && firstHit.face && Math.abs(firstHit.face.normal.y) < 0.2;
      const isAimingAtFurniture = firstHit && isPlacedFurnitureObjectImpl(firstHit.object);

      if (isAimingAtWall || isAimingAtFurniture) {
        fp.isPlacementValid = false;
        fp.pendingFurnitureSlot = 'floor';
        fp.pendingParentId = undefined;
        fp.currentPlacementTarget.copy(firstHit.point);
        fp.reticleActionLabel = 'Membutuhkan lantai (floor)';
        return;
      }

      const floorHit = hits.find(
        (h) => h.face && h.face.normal.y > 0.7 && !isPlacedFurnitureObjectImpl(h.object)
      );

      if (floorHit) {
        fp.pendingFurnitureSlot = 'floor';
        fp.pendingParentId = undefined;

        const hitLocal = worldToBuildingLocalImpl(bld, bldGroup, floorHit.point, _hitLocalScratch);
        let localX = hitLocal.x;
        const localY = hitLocal.y;
        let localZ = hitLocal.z;

        const innerHalfW = (bld.width || 10) * 0.5 - 0.18;
        const innerHalfL = (bld.length || 10) * 0.5 - 0.18;

        let snapped = false;
        let autoSnapLocalRot = 0;

        if (Math.abs(localX - innerHalfW) < 0.6) {
          autoSnapLocalRot = -Math.PI * 0.5;
          snapped = true;
        } else if (Math.abs(localX - -innerHalfW) < 0.6) {
          autoSnapLocalRot = Math.PI * 0.5;
          snapped = true;
        } else if (Math.abs(localZ - innerHalfL) < 0.6) {
          autoSnapLocalRot = Math.PI;
          snapped = true;
        } else if (Math.abs(localZ - -innerHalfL) < 0.6) {
          autoSnapLocalRot = 0;
          snapped = true;
        }

        if (snapped && !internal.hasManualPlacementRotation) {
          fp.placementRotation = ((rot + autoSnapLocalRot) % (Math.PI * 2) + Math.PI * 2) % (Math.PI * 2);
        }

        const localRotY = fp.placementRotation - rot;
        const { effectiveHalfW, effectiveHalfD } = computeRotatedFurnitureHalfExtents(
          curFurItem?.width ?? 0.8,
          curFurItem?.depth ?? 0.8,
          localRotY
        );

        if (Math.abs(localX - innerHalfW) < 0.6 && innerHalfW > effectiveHalfW) {
          localX = innerHalfW - effectiveHalfW;
        } else if (Math.abs(localX - -innerHalfW) < 0.6 && innerHalfW > effectiveHalfW) {
          localX = -innerHalfW + effectiveHalfW;
        }

        if (Math.abs(localZ - innerHalfL) < 0.6 && innerHalfL > effectiveHalfD) {
          localZ = innerHalfL - effectiveHalfD;
        } else if (Math.abs(localZ - -innerHalfL) < 0.6 && innerHalfL > effectiveHalfD) {
          localZ = -innerHalfL + effectiveHalfD;
        }

        const isAltHeld = internal.keysDown.has('AltLeft') || internal.keysDown.has('AltRight');
        let chairMagnetActive = false;

        if (curFurItem?.isChair && !isAltHeld && bld.userData?.placedFurniture) {
          let nearestTable: { data: PlacedFurnitureData; spec: FurnitureCatalogItem; dist: number } | null = null;
          for (const other of bld.userData.placedFurniture as PlacedFurnitureData[]) {
            if (fp.grabbedFurniture && other.id === fp.grabbedFurniture.data.id) continue;
            const spec = FURNITURE_CATALOG_BY_ID.get(other.type);
            if (spec?.hasTopSurface) {
              const dist = Math.hypot(other.position[0] - localX, other.position[2] - localZ);
              if (dist < 1.3 && (!nearestTable || dist < nearestTable.dist)) {
                nearestTable = { data: other, spec, dist };
              }
            }
          }

          if (nearestTable) {
            const tableX = nearestTable.data.position[0];
            const tableZ = nearestTable.data.position[2];
            const tableRot = nearestTable.data.rotationY || 0;
            const cosT = Math.cos(tableRot);
            const sinT = Math.sin(tableRot);

            const halfW = (nearestTable.spec.width || 1.2) * 0.5;
            const halfD = (nearestTable.spec.depth || 0.8) * 0.5;

            const relX = localX - tableX;
            const relZ = localZ - tableZ;
            const tableLocalX = relX * cosT - relZ * sinT;
            const tableLocalZ = relX * sinT + relZ * cosT;

            let snappedTableLocalX = tableLocalX;
            let snappedTableLocalZ = tableLocalZ;

            if (Math.abs(tableLocalZ) >= Math.abs(tableLocalX)) {
              const sign = Math.sign(tableLocalZ) || 1;
              snappedTableLocalZ = sign * (halfD + 0.45);
              snappedTableLocalX = Math.max(-halfW * 0.7, Math.min(halfW * 0.7, tableLocalX));
            } else {
              const sign = Math.sign(tableLocalX) || 1;
              snappedTableLocalX = sign * (halfW + 0.45);
              snappedTableLocalZ = Math.max(-halfD * 0.7, Math.min(halfD * 0.7, tableLocalZ));
            }

            localX = tableX + (snappedTableLocalX * cosT + snappedTableLocalZ * sinT);
            localZ = tableZ + (-snappedTableLocalX * sinT + snappedTableLocalZ * cosT);

            const finalFacing = Math.atan2(tableX - localX, tableZ - localZ);
            fp.placementRotation = ((rot + finalFacing) % (Math.PI * 2) + Math.PI * 2) % (Math.PI * 2);
            chairMagnetActive = true;
          }
        }

        _localTargetScratch.set(localX, localY, localZ);
        buildingLocalToWorldImpl(bld, bldGroup, _localTargetScratch, _worldTargetScratch);
        fp.currentPlacementTarget.copy(_worldTargetScratch);

        const validity = fp.checkFurniturePlacementValidity(
          bld,
          localX,
          localZ,
          fp.selectedFurnitureId,
          chairMagnetActive ? fp.placementRotation - rot : localRotY,
          fp.currentFloor,
          fp.grabbedFurniture?.data.id
        );

        if (!validity.valid) {
          fp.isPlacementValid = false;
          fp.reticleActionLabel =
            validity.reason === 'wall'
              ? 'Terlalu dekat dengan dinding ruangan'
              : 'Area terhalang oleh perabot lain';
        } else {
          fp.isPlacementValid = true;
          const name = curFurItem?.name || 'Perabot';
          const magnetHint = chairMagnetActive ? ' (Magnet Meja - Tahan Alt untuk Bebas)' : '';
          if (fp.grabbedFurniture) {
            fp.reticleActionLabel = `[Klik Kiri] Pindahkan ${name}${magnetHint}  [R] Putar  [Esc] Batal`;
          } else {
            fp.reticleActionLabel = `[Klik Kiri] Taruh ${name}${magnetHint}  [R / Scroll] Putar`;
          }
        }
      } else {
        fp.isPlacementValid = false;
        fp.currentPlacementTarget.copy(firstHit.point);
        fp.reticleActionLabel = 'Membutuhkan lantai (floor)';
      }
    }
  } else if (fp.activeDockTab === 'exterior') {
    let hitTerrain = false;
    if (terrain?.mesh) {
      const hits = fp.centerRaycaster.intersectObject(terrain.mesh, false);
      if (hits.length > 0 && hits[0].distance >= 1.5 && hits[0].distance <= 60.0) {
        fp.currentPlacementTarget.copy(hits[0].point);
        hitTerrain = true;
      }
    }

    if (!hitTerrain) {
      camera.getWorldDirection(_camDirScratch);
      const dist = Math.min(Math.max(4.0, fp.exteriorDistance), 35.0);
      const targetX = fp.position.x + _camDirScratch.x * dist;
      const targetZ = fp.position.z + _camDirScratch.z * dist;
      const targetY = terrain ? terrain.getHeightAt(targetX, targetZ) : 0;
      fp.currentPlacementTarget.set(targetX, targetY, targetZ);
    }

    const targetX = fp.currentPlacementTarget.x;
    const targetZ = fp.currentPlacementTarget.z;
    const isOnRoad = fp.engine?.roadManager?.isPointOnRoadAsphalt?.(targetX, targetZ, 1.2) ?? false;
    const extItem = FIRST_PERSON_EXTERIOR_CATALOG.find((e) => e.id === fp.selectedExteriorId);

    if (isOnRoad) {
      fp.isPlacementValid = false;
      fp.reticleActionLabel = `Lokasi terhalang jalan raya (${extItem?.name || ''})`;
    } else {
      fp.isPlacementValid = true;
      fp.reticleActionLabel = `[Klik Kiri] Bangun ${extItem?.name || ''}  [R / Scroll] Putar`;
    }
  }
}

export function updateGhostPreviewImpl(fp: FirstPersonController): void {
  const internal = fp as any;
  if (!fp.isActive || !fp.engine?.scene || fp.isDrawerOpen || fp.isPhotoModeOpen || fp.fpHandsFreeMode) {
    fp.clearGhostPreview();
    return;
  }

  if (fp.activeTool !== 'pointer' || (fp.hoveredFurniture && !fp.grabbedFurniture)) {
    fp.clearGhostPreview();
    return;
  }

  if (fp.activeDockTab === 'furniture' && fp.insideBuildingId) {
    if (
      internal.currentGhostType !== fp.selectedFurnitureId ||
      internal.currentGhostValid !== fp.isPlacementValid
    ) {
      fp.clearGhostPreview();
      fp.ghostGroup = FirstPersonFurnitureBuilder.buildGhostPreview(
        fp.selectedFurnitureId,
        fp.isPlacementValid
      );
      fp.engine.scene.add(fp.ghostGroup);
      internal.currentGhostType = fp.selectedFurnitureId;
      internal.currentGhostValid = fp.isPlacementValid;
    }
    if (fp.ghostGroup) {
      fp.ghostGroup.visible = true;
      fp.ghostGroup.position.copy(fp.currentPlacementTarget);
      fp.ghostGroup.rotation.y = fp.placementRotation;
    }
  } else if (fp.activeDockTab === 'exterior' && !fp.insideBuildingId) {
    if (
      internal.currentGhostType !== fp.selectedExteriorId ||
      internal.currentGhostValid !== fp.isPlacementValid
    ) {
      fp.clearGhostPreview();
      const extItem = FIRST_PERSON_EXTERIOR_CATALOG.find((e) => e.id === fp.selectedExteriorId);
      const group = new THREE.Group();
      const color = fp.isPlacementValid ? 0x007aff : 0xff3b30;

      if (extItem?.category === 'building') {
        const ghostMat = new THREE.MeshBasicMaterial({
          color,
          transparent: true,
          opacity: 0.45,
          wireframe: true,
        });
        ghostMat.userData.isSharedMaterial = false;
        const box = new THREE.Mesh(new THREE.BoxGeometry(10, 6, 12), ghostMat);
        box.userData.isGhostExclusiveGeometry = true;
        box.userData.isGhost = true;
        box.position.y = 3;
        group.add(box);
      } else {
        const sphereMat = new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.45 });
        sphereMat.userData.isSharedMaterial = false;
        const sphere = new THREE.Mesh(new THREE.DodecahedronGeometry(1.8), sphereMat);
        sphere.userData.isGhostExclusiveGeometry = true;
        sphere.userData.isGhost = true;
        sphere.position.y = 3.2;
        group.add(sphere);
        const trunkMat = new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.45 });
        trunkMat.userData.isSharedMaterial = false;
        const trunk = new THREE.Mesh(new THREE.CylinderGeometry(0.25, 0.3, 2.2), trunkMat);
        trunk.userData.isGhostExclusiveGeometry = true;
        trunk.userData.isGhost = true;
        trunk.position.y = 1.1;
        group.add(trunk);
      }
      group.userData.isGhost = true;
      fp.ghostGroup = group;
      fp.engine.scene.add(fp.ghostGroup);
      internal.currentGhostType = fp.selectedExteriorId;
      internal.currentGhostValid = fp.isPlacementValid;
    }
    if (fp.ghostGroup) {
      fp.ghostGroup.visible = true;
      fp.ghostGroup.position.copy(fp.currentPlacementTarget);
      fp.ghostGroup.rotation.y = fp.placementRotation;
    }
  } else {
    fp.clearGhostPreview();
  }
}

export function clearGhostPreviewImpl(fp: FirstPersonController): void {
  const internal = fp as any;
  if (fp.ghostGroup) {
    fp.ghostGroup.traverse((child) => {
      if ((child as THREE.Mesh).isMesh) {
        const m = child as THREE.Mesh;
        if (m.userData?.isGhostExclusiveGeometry && m.geometry) {
          m.geometry.dispose();
        }
        if (Array.isArray(m.material)) {
          for (const mat of m.material) {
            if (mat && !mat.userData?.isSharedMaterial) {
              mat.dispose();
            }
          }
        } else if (m.material && !m.material.userData?.isSharedMaterial) {
          m.material.dispose();
        }
      }
    });
    if (fp.engine?.scene) {
      fp.engine.scene.remove(fp.ghostGroup);
    } else if (fp.ghostGroup.parent) {
      fp.ghostGroup.parent.remove(fp.ghostGroup);
    }
    fp.ghostGroup = null;
    internal.currentGhostType = '';
    internal.currentGhostValid = null;
  }
}

export function createLaserLabelSpriteImpl(
  text: string,
  labelFont: string = '600 22px "Space Mono", monospace'
): THREE.Sprite {
  if (typeof document === 'undefined') {
    const fallback = new THREE.Sprite();
    fallback.userData = { labelText: text };
    return fallback;
  }
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 64;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    ctx.fillStyle = 'rgba(15, 23, 42, 0.92)';
    if (typeof (ctx as any).roundRect === 'function') {
      (ctx as any).roundRect(12, 10, 232, 44, 22);
    } else {
      ctx.rect(12, 10, 232, 44);
    }
    ctx.fill();
    ctx.strokeStyle = 'rgba(56, 189, 248, 0.65)';
    ctx.lineWidth = 2;
    ctx.stroke();

    ctx.fillStyle = '#F8FAFC';
    ctx.font = labelFont;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(text, 128, 32);
  }

  const texture = new THREE.CanvasTexture(canvas);
  const spriteMat = new THREE.SpriteMaterial({ map: texture, depthTest: false });
  const sprite = new THREE.Sprite(spriteMat);
  sprite.scale.set(1.35, 0.34, 1);
  sprite.userData = { labelText: text };
  return sprite;
}

export function clearLaserMeasureImpl(fp: FirstPersonController): void {
  fp.laserPoints = [];
  fp.laserDistanceM = null;
  fp.lastLaserLabelText = '';
  if (fp.laserLineMesh) {
    fp.laserLineMesh.parent?.remove(fp.laserLineMesh);
    fp.laserLineMesh.geometry?.dispose();
    if (Array.isArray(fp.laserLineMesh.material)) {
      fp.laserLineMesh.material.forEach((m) => m.dispose());
    } else {
      fp.laserLineMesh.material?.dispose();
    }
    fp.laserLineMesh = null;
  }
  if (fp.laserLabelSprite) {
    fp.laserLabelSprite.parent?.remove(fp.laserLabelSprite);
    const mat = fp.laserLabelSprite.material as THREE.SpriteMaterial | undefined;
    mat?.map?.dispose();
    mat?.dispose();
    fp.laserLabelSprite = null;
  }
}

export function executePlacementImpl(
  fp: FirstPersonController,
  formatLaserDistanceLabel: (distanceM: number) => string,
  labelFont: string = '600 22px "Space Mono", monospace'
): void {
  if (!fp.engine || fp.fpHandsFreeMode) return;
  const internal = fp as any;
  const buildingManager = internal.buildingManager;

  if (fp.activeTool === 'laser_measure') {
    if (fp.laserPoints.length === 0) {
      fp.laserPoints.push(fp.currentPlacementTarget.clone());
      try {
        proceduralAudio.playClick();
      } catch {}
    } else if (fp.laserPoints.length === 1) {
      fp.laserPoints.push(fp.currentPlacementTarget.clone());
      fp.laserDistanceM = Math.round(fp.laserPoints[0].distanceTo(fp.laserPoints[1]) * 100) / 100;

      if (fp.laserLineMesh) {
        fp.laserLineMesh.parent?.remove(fp.laserLineMesh);
        fp.laserLineMesh.geometry?.dispose();
        (fp.laserLineMesh.material as THREE.Material)?.dispose();
      }
      const geo = new THREE.BufferGeometry().setFromPoints(fp.laserPoints);
      const mat = new THREE.LineBasicMaterial({ color: 0x007aff });
      fp.laserLineMesh = new THREE.Line(geo, mat);
      fp.engine.scene.add(fp.laserLineMesh);

      if (fp.laserLabelSprite) {
        fp.laserLabelSprite.parent?.remove(fp.laserLabelSprite);
        const sm = fp.laserLabelSprite.material as THREE.SpriteMaterial | undefined;
        sm?.map?.dispose();
        sm?.dispose();
      }
      const midPoint = new THREE.Vector3()
        .addVectors(fp.laserPoints[0], fp.laserPoints[1])
        .multiplyScalar(0.5);
      midPoint.y += 0.35;
      const cleanLabel = formatLaserDistanceLabel(fp.laserDistanceM);
      fp.lastLaserLabelText = cleanLabel;
      fp.laserLabelSprite = createLaserLabelSpriteImpl(cleanLabel, labelFont);
      fp.laserLabelSprite.position.copy(midPoint);
      fp.engine.scene.add(fp.laserLabelSprite);

      try {
        proceduralAudio.playPlaceBuilding();
        showSnackbar({
          variant: 'info',
          title: 'Pengukuran Laser',
          detail: `Jarak Terukur: ${cleanLabel}`,
          groupKey: 'fp_laser_measure',
        });
      } catch {}
    } else {
      fp.clearLaserMeasure();
    }
    fp.emitState();
    return;
  }

  if (fp.activeTool === 'material_painter') {
    if (fp.hoveredSurface && fp.hoveredSurface.buildingId) {
      fp.engine.executeCommand(
        new PaintSurfaceCommand(
          fp.engine,
          fp.hoveredSurface.buildingId,
          fp.hoveredSurface.type,
          fp.selectedMaterialId,
          fp.hoveredSurface.wallSurfaceId
        )
      );
    }
    return;
  }

  if (fp.activeDockTab === 'furniture' && fp.isPlacementValid && fp.insideBuildingId) {
    const bld = buildingManager?.buildings.get(fp.insideBuildingId);
    if (!bld) return;

    const bldGrp = buildingManager?.getBuildingGroup?.(bld.id);
    const localPos = worldToBuildingLocalImpl(bld, bldGrp, fp.currentPlacementTarget, _hitLocalScratch);
    const rot = bld.rotationY || 0;
    const furItem = FURNITURE_CATALOG_BY_ID.get(fp.selectedFurnitureId);
    const effectiveSlot: FurnitureSlotType = fp.pendingFurnitureSlot || 'floor';
    const localY = effectiveSlot === 'floor' ? localPos.y + 0.01 : localPos.y;

    const ensurePlacedFurnitureVisible = () => {
      const targetGrp = buildingManager?.getBuildingGroup(bld.id);
      if (!targetGrp) return;
      targetGrp.visible = true;
      targetGrp.matrixAutoUpdate = true;
      const dynGrp = (targetGrp.getObjectByName('DynamicFurnitureGroup') ||
        targetGrp.userData?.dynamicFurnitureGroup) as THREE.Group | undefined;
      if (dynGrp) {
        if (dynGrp.parent !== targetGrp) {
          targetGrp.add(dynGrp);
        }
        dynGrp.visible = true;
        dynGrp.frustumCulled = false;
        dynGrp.matrixAutoUpdate = true;
        dynGrp.traverse((obj) => {
          obj.visible = true;
          obj.frustumCulled = false;
          obj.matrixAutoUpdate = true;
          if ((obj as THREE.Mesh).isMesh) {
            const m = obj as THREE.Mesh;
            if (Array.isArray(m.material)) {
              m.material.forEach((mat) => {
                if (!mat) return;
                mat.transparent = false;
                mat.opacity = 1.0;
                mat.depthWrite = true;
                mat.needsUpdate = true;
              });
            } else if (m.material) {
              m.material.transparent = false;
              m.material.opacity = 1.0;
              m.material.depthWrite = true;
              m.material.needsUpdate = true;
            }
          }
        });
        dynGrp.updateMatrix();
      }
      targetGrp.updateMatrix();
      targetGrp.updateMatrixWorld(true);
    };

    if (fp.grabbedFurniture && fp.grabbedFurniture.buildingId === bld.id) {
      const prevData = fp.grabbedFurniture.data;
      const nextData: PlacedFurnitureData = {
        id: prevData.id,
        type: prevData.type,
        name: prevData.name,
        position: [localPos.x, localY, localPos.z],
        rotationY: fp.placementRotation - rot,
        floorIndex: fp.currentFloor,
        slot: fp.pendingFurnitureSlot || prevData.slot || 'floor',
        parentId: fp.pendingParentId ?? prevData.parentId,
        isGroupLocalY: true,
      };
      fp.grabbedFurniture = null;
      fp.engine.executeCommand(new MoveFurnitureCommand(fp.engine, bld.id, prevData, nextData));
      ensurePlacedFurnitureVisible();
      fp.emitState();
      return;
    }

    const furData: PlacedFurnitureData = {
      id: `fur_${Date.now()}_${Math.floor(Math.random() * 10000)}`,
      type: fp.selectedFurnitureId,
      name: furItem?.name || 'Perabot',
      position: [localPos.x, localY, localPos.z],
      rotationY: fp.placementRotation - rot,
      floorIndex: fp.currentFloor,
      slot: fp.pendingFurnitureSlot || 'floor',
      parentId: fp.pendingParentId,
      isGroupLocalY: true,
    };

    fp.engine.executeCommand(new PlaceFurnitureCommand(fp.engine, bld.id, furData));
    ensurePlacedFurnitureVisible();
  } else if (fp.activeDockTab === 'exterior' && fp.isPlacementValid) {
    const extItem = FIRST_PERSON_EXTERIOR_CATALOG.find((e) => e.id === fp.selectedExteriorId);
    if (extItem?.category === 'building') {
      const newId = `bld_${Date.now()}_${Math.floor(Math.random() * 10000)}`;
      const preset = PREFAB_CATALOG[extItem.presetKey || 'house_36'] || Object.values(PREFAB_CATALOG)[0];
      const instance: BuildingInstance = {
        id: newId,
        presetKey: preset.key,
        name: extItem.name,
        category: (preset.category as any) || 'residential',
        position: fp.currentPlacementTarget.clone(),
        rotationY: fp.placementRotation,
        width: preset.defaultWidth || 10,
        length: preset.defaultLength || 10,
        floorCount: preset.defaultFloorCount || 1,
        floorHeight: preset.floorHeight || 3.2,
        roofType: preset.defaultRoofType || 'gable',
        roofOverhang: preset.defaultRoofOverhang || 0.6,
        wallMaterial: preset.defaultWallMaterial || 'plaster',
        wallColor: preset.defaultWallColor || '#FFFFFF',
        roofMaterial: preset.defaultRoofMaterial || 'clay_tile',
      };
      fp.engine.executeCommand(new AddBuildingCommand(fp.engine, instance));
    } else if (extItem) {
      const item: LandscapeItem = {
        id: `land_${Date.now()}_${Math.floor(Math.random() * 10000)}`,
        type: extItem.id as any,
        position: fp.currentPlacementTarget.clone(),
        rotationY: fp.placementRotation,
        width: 3.0,
        length: 3.0,
        radius: 2.0,
      };
      fp.engine.executeCommand(new AddLandscapeItemCommand(fp.engine, item));
    }
  }
}

export function executeRemoveImpl(fp: FirstPersonController): void {
  if (!fp.engine || !fp.hoveredFurniture || fp.fpHandsFreeMode) return;
  fp.engine.executeCommand(
    new RemoveFurnitureCommand(fp.engine, fp.hoveredFurniture.buildingId, {
      id: fp.hoveredFurniture.id,
      type: fp.hoveredFurniture.type || '',
      name: fp.hoveredFurniture.name,
      position: [0, 0, 0],
      rotationY: 0,
      floorIndex: fp.currentFloor,
    })
  );
  fp.hoveredFurniture = null;
}

export function grabHoveredFurnitureImpl(fp: FirstPersonController): boolean {
  const internal = fp as any;
  const buildingManager = internal.buildingManager;
  if (fp.fpHandsFreeMode) return false;
  if (fp.grabbedFurniture) {
    fp.cancelGrabFurniture();
    fp.emitState();
    return false;
  }

  if (!fp.hoveredFurniture || !buildingManager) return false;
  const bld = buildingManager.buildings.get(fp.hoveredFurniture.buildingId);
  if (!bld || !bld.userData?.placedFurniture) return false;

  const existing = bld.userData.placedFurniture.find(
    (f: PlacedFurnitureData) => f.id === fp.hoveredFurniture!.id
  );
  if (!existing) return false;

  const savedCopy: PlacedFurnitureData = {
    ...existing,
    position: [...existing.position] as [number, number, number],
  };

  if (typeof buildingManager.detachFurniture === 'function') {
    buildingManager.detachFurniture(bld.id, existing.id);
  } else {
    bld.userData.placedFurniture = bld.userData.placedFurniture.filter(
      (f: PlacedFurnitureData) => f.id !== existing.id
    );
  }

  const bldRot = bld.rotationY || 0;
  fp.grabbedFurniture = {
    buildingId: bld.id,
    data: savedCopy,
  };
  fp.activeDockTab = 'furniture';
  fp.activeTool = 'pointer';
  fp.selectedFurnitureId = savedCopy.type;
  fp.placementRotation = ((bldRot + (savedCopy.rotationY || 0)) % (Math.PI * 2) + Math.PI * 2) % (Math.PI * 2);
  internal.hasManualPlacementRotation = true;
  fp.hoveredFurniture = null;
  fp.clearGhostPreview();

  try {
    proceduralAudio.playClick();
  } catch {}
  internal.updateCenterRaycast();
  fp.updateGhostPreview();
  fp.emitState();
  return true;
}

export function cancelGrabFurnitureImpl(fp: FirstPersonController): void {
  if (!fp.grabbedFurniture) return;
  const internal = fp as any;
  const buildingManager = internal.buildingManager;
  const { buildingId, data } = fp.grabbedFurniture;
  fp.grabbedFurniture = null;

  if (buildingManager) {
    const bld = buildingManager.buildings.get(buildingId);
    if (bld) {
      if (!bld.userData) bld.userData = {};
      if (!bld.userData.placedFurniture) bld.userData.placedFurniture = [];
      if (!bld.userData.placedFurniture.some((f: PlacedFurnitureData) => f.id === data.id)) {
        bld.userData.placedFurniture.push(data);
      }
      if (typeof buildingManager.attachFurniture === 'function') {
        buildingManager.attachFurniture(buildingId, data);
      }
    }
  }
  fp.clearGhostPreview();
}

export function cloneHoveredFurnitureImpl(fp: FirstPersonController): boolean {
  const internal = fp as any;
  const buildingManager = internal.buildingManager;
  if (fp.fpHandsFreeMode) return false;
  if (!fp.hoveredFurniture) return false;

  const targetBldId = fp.hoveredFurniture.buildingId;
  const targetFurId = fp.hoveredFurniture.id;
  let targetType = fp.hoveredFurniture.type;
  let targetName = fp.hoveredFurniture.name;
  let localRot = 0;
  let bldRot = 0;

  if (buildingManager) {
    const bld = buildingManager.buildings.get(targetBldId);
    if (bld) {
      bldRot = bld.rotationY || 0;
      const found = bld.userData?.placedFurniture?.find(
        (f: PlacedFurnitureData) => f.id === targetFurId
      );
      if (found) {
        targetType = found.type;
        targetName = found.name;
        localRot = found.rotationY || 0;
      }
    }
  }

  if (!targetType) return false;

  fp.cancelGrabFurniture();
  fp.activeDockTab = 'furniture';
  fp.activeTool = 'pointer';
  fp.selectedFurnitureId = targetType;
  fp.placementRotation = ((bldRot + localRot) % (Math.PI * 2) + Math.PI * 2) % (Math.PI * 2);
  internal.hasManualPlacementRotation = true;
  fp.clearGhostPreview();
  fp.clearLaserMeasure();

  try {
    proceduralAudio.playClick();
    showSnackbar({
      variant: 'info',
      title: 'Perabot Disalin',
      detail: targetName,
      groupKey: 'fp_clone_furniture',
    });
  } catch {}

  fp.emitState();
  return true;
}

export function handleHandsFreePrimaryActionImpl(
  fp: FirstPersonController,
  clickEvent?: MouseEvent
): boolean {
  const internal = fp as any;
  if (fp.isDrivingMode || fp.citizenFollowTripKey) {
    return false;
  }
  if (fp.hoveredDoor) {
    InteriorInteractiveSystem.getInstance().toggleDoor(fp.hoveredDoor.id, fp.position);
    internal.updateCenterRaycast();
    fp.emitState();
    return true;
  }
  if (fp.nearbyVehicle && fp.enterNearestVehicle(7.5)) {
    return true;
  }
  if (fp.isSeated) {
    fp.standUp();
    return true;
  }
  if (fp.nearbySeat) {
    fp.sitDown(fp.nearbySeat);
    return true;
  }
  if (fp.hoveredLightTarget) {
    fp.toggleCeilingLight();
    internal.updateCenterRaycast();
    fp.emitState();
    return true;
  }

  if (!fp.insideBuildingId && fp.engine) {
    _clickNdc.set(0, 0);
    if (clickEvent && !fp.isPointerLocked && internal.domElement) {
      const rect = internal.domElement.getBoundingClientRect();
      if (rect.width > 0 && rect.height > 0) {
        _clickNdc.x = ((clickEvent.clientX - rect.left) / rect.width) * 2 - 1;
        _clickNdc.y = -((clickEvent.clientY - rect.top) / rect.height) * 2 + 1;
      }
    }
    _clickRaycaster.setFromCamera(_clickNdc, internal.camera);

    const pedSys = fp.engine.ambientPedestrianSystem;
    const tripMgr = fp.engine.citizenTripManager;
    if (pedSys?.enabled && tripMgr) {
      if (tripMgr.trips.size === 0) tripMgr.rebuildTrips();
      let bestPedKey: string | null = null;
      let bestScore = Infinity;
      for (let i = 0; i < pedSys.agents.length; i++) {
        const a = pedSys.agents[i];
        _npcCenterScratch.set(a.position.x, a.position.y + 0.95, a.position.z);
        _toNpcScratch.copy(_npcCenterScratch).sub(_clickRaycaster.ray.origin);
        const distAlong = _toNpcScratch.dot(_clickRaycaster.ray.direction);
        if (distAlong <= 0.4 || distAlong > 14.0) continue;
        const perpDist = _clickRaycaster.ray.distanceToPoint(_npcCenterScratch);
        if (perpDist <= 0.95 && distAlong < bestScore) {
          const key = `pedestrian:${a.id}`;
          if (tripMgr.getTrip(key)) {
            bestScore = distAlong;
            bestPedKey = key;
          }
        }
      }
      if (bestPedKey && fp.engine.enterCitizenFollowMode(bestPedKey, 'third_person')) {
        return true;
      }
    }

    const buildingManager = internal.buildingManager;
    if (buildingManager?.masterGroup) {
      _clickRaycaster.far = 26.0;
      const hits = _clickRaycaster.intersectObjects([buildingManager.masterGroup], true);
      for (let i = 0; i < hits.length; i++) {
        const h = hits[i];
        if (h.object.userData?.isNoCollision || h.distance < 1.2) continue;
        let curr: THREE.Object3D | null = h.object;
        let bldId: string | null = null;
        while (curr && curr !== buildingManager.masterGroup) {
          if (curr.userData?.buildingId) {
            bldId = curr.userData.buildingId;
            break;
          }
          curr = curr.parent;
        }
        if (!bldId) {
          const resolved = buildingManager.resolveBuildingGroupFromHit(h);
          if (resolved?.userData?.buildingId) bldId = resolved.userData.buildingId;
        }
        if (bldId && buildingManager.buildings.has(bldId)) {
          fp.openFacingFacadeRenovation(bldId);
          return true;
        }
      }
    }
  }

  return false;
}

export function getCurrentRoomMetricsImpl(
  fp: FirstPersonController,
  forceRefresh: boolean = false
): MicroRoomMetrics | null {
  const internal = fp as any;
  const buildingManager = internal.buildingManager;
  if (!fp.insideBuildingId || !buildingManager) {
    internal.cachedRoomMetrics = null;
    internal.lastRoomMetricsStateKey = '';
    return null;
  }
  const bld = buildingManager.buildings.get(fp.insideBuildingId);
  if (!bld || !bld.interiorLayouts || bld.interiorLayouts.length === 0) {
    internal.cachedRoomMetrics = null;
    return null;
  }

  const iis = InteriorInteractiveSystem.getInstance();
  const doorOpenRatio = iis.getBuildingDoorOpenFactor(bld.id);
  const sunMetrics = fp.engine?.volumetricSunbeamSystem?.getLastMetrics();
  const solarIntensity = fp.engine?.lightingSystem?.currentSolarCoords?.intensity ?? 0.8;
  const isDay = fp.engine?.lightingSystem?.currentSolarCoords?.isDaylight ?? true;
  const sunMatchesRoom = sunMetrics && sunMetrics.buildingId === bld.id && sunMetrics.floor === fp.currentFloor;
  const occlusionFrac = sunMatchesRoom ? sunMetrics.avgOcclusionFactor : 0;
  const directBeamLux = sunMatchesRoom ? sunMetrics.directSolarLuxContribution : 0;

  const now = typeof performance !== 'undefined' ? performance.now() : Date.now();
  const stateKey = `${fp.insideBuildingId}|${fp.currentFloor}|${fp.isCeilingLightOn ? 1 : 0}|${bld.interiorVariant || 'variant_a'}|${Math.round(doorOpenRatio * 10)}|${Math.round(occlusionFrac * 10)}|${Math.round(solarIntensity * 10)}`;
  const movedDistSq = fp.position.distanceToSquared(internal.lastRoomMetricsPos);

  if (
    !forceRefresh &&
    internal.cachedRoomMetrics !== null &&
    stateKey === internal.lastRoomMetricsStateKey &&
    now - internal.lastRoomMetricsEvalTime < 200 &&
    movedDistSq <= 0.64
  ) {
    return internal.cachedRoomMetrics;
  }

  const floorIdx = Math.max(0, Math.min(bld.interiorLayouts.length - 1, fp.currentFloor - 1));
  const layout = bld.interiorLayouts[floorIdx];
  if (!layout || !layout.rooms || layout.rooms.length === 0) return null;

  internal._scratchMoveDir.subVectors(fp.position, bld.position);
  internal._scratchMoveDir.applyAxisAngle(internal._scratchUpDir, -bld.rotationY);
  _roomLocalPtScratch.set(internal._scratchMoveDir.x, internal._scratchMoveDir.z);

  let activeRoom = layout.rooms.find((r: any) => PolygonMath.isPointInPolygon(_roomLocalPtScratch, r.boundary));
  if (!activeRoom) {
    activeRoom = layout.rooms[0];
  }

  const daylightFactor = activeRoom.type === 'living_room' || activeRoom.type === 'terrace' ? 0.024 : 0.015;
  const diffuseSkyLux = isDay
    ? 6800 * Math.max(0.08, solarIntensity) * daylightFactor * (1.0 - occlusionFrac * 0.58)
    : 12;
  const lampLux = fp.isCeilingLightOn ? 260 : 0;
  const rawLux = Math.round(diffuseSkyLux + directBeamLux + lampLux);
  const lux = Math.max(18, Math.min(1200, rawLux));

  let sniLuxStatus: MicroRoomMetrics['sniLuxStatus'] = 'Optimum (SNI)';
  if (lux < 120) sniLuxStatus = 'Kurang Cahaya';
  else if (lux > 550) sniLuxStatus = 'Terlalu Terang';
  else if (lux >= 150 && lux <= 380) sniLuxStatus = 'Optimum (SNI)';
  else sniLuxStatus = 'Cukup';

  let noiseDba = activeRoom.type === 'terrace' ? 56 : 41;
  let treeBufferDba = 0;
  if (fp.engine?.roadManager && fp.engine?.landscapeManager && buildingManager) {
    const rep = acousticAnalyzer.evaluateBuilding(
      bld,
      fp.engine.roadManager,
      fp.engine.landscapeManager,
      buildingManager,
      fp.engine.lotManager
    );
    noiseDba = activeRoom.type === 'terrace' ? rep.receivedNoiseDba : rep.indoorNoiseDba;
    treeBufferDba = rep.treeBufferDba;
  } else if (doorOpenRatio > 0.05) {
    noiseDba = Math.round((noiseDba + doorOpenRatio * 10.5) * 10) / 10;
  }

  const acousticStatusLabel: MicroRoomMetrics['acousticStatusLabel'] =
    noiseDba <= 45 ? 'Tenang' : noiseDba <= 56 ? 'Sedang' : 'Bising';

  const ach = activeRoom.type === 'terrace' ? 12.5 : Number((5.2 + doorOpenRatio * 4.4).toFixed(1));
  const temperatureC = Number((27.6 - treeBufferDba * 0.12 - doorOpenRatio * 0.25 - occlusionFrac * 0.5).toFixed(1));

  const variantKey = bld.interiorVariant || 'variant_a';
  const variantNames: Record<string, string> = {
    variant_a: 'Varian A: Standar Tropis',
    variant_b: 'Varian B: Open-Plan Modern',
    variant_c: 'Varian C: Kompak Efisien',
  };

  const result: MicroRoomMetrics = {
    roomId: activeRoom.id,
    roomName: activeRoom.name,
    floorLabel: `Lantai ${fp.currentFloor}`,
    areaM2: Math.round(activeRoom.areaM2 * 10) / 10,
    lux,
    sniLuxStatus,
    ach,
    temperatureC,
    noiseDba: Math.round(noiseDba * 10) / 10,
    acousticStatusLabel,
    doorOpenRatio: Number(doorOpenRatio.toFixed(2)),
    treeBufferDba: Number(treeBufferDba.toFixed(1)),
    neighborShadowOcclusion: occlusionFrac,
    blockingNeighborName: sunMatchesRoom ? sunMetrics.blockingNeighborName : null,
    activeSunbeamCount: sunMatchesRoom ? sunMetrics.activeShaftCount : 0,
    interiorVariantName: variantNames[variantKey] || 'Varian A: Standar Tropis',
  };

  internal.cachedRoomMetrics = result;
  internal.lastRoomMetricsEvalTime = now;
  internal.lastRoomMetricsPos.copy(fp.position);
  internal.lastRoomMetricsStateKey = stateKey;
  fp.roomMetricsEvalCount++;

  return result;
}

export function getOutdoorComfortTelemetryImpl(fp: FirstPersonController): {
  tempC: number;
  noiseDba: number;
  surface: FootstepMaterial;
  isShaded: boolean;
  weatherLabel: string;
} {
  const internal = fp as any;
  const curWeather = fp.engine?.weatherSystem?.currentWeather ?? 'clear';
  const curHour = fp.engine?.lightingSystem?.currentHour ?? 12;
  const curHourBucket = Math.floor(curHour * 2);
  const weatherOrTimeChanged =
    curWeather !== internal.lastOutdoorWeather || curHourBucket !== internal.lastOutdoorHourBucket;
  internal.outdoorComfortAccumS += 0.05;
  if (internal.outdoorComfortAccumS >= 0.5 || weatherOrTimeChanged) {
    internal.outdoorComfortAccumS = 0;
    internal.lastOutdoorWeather = curWeather;
    internal.lastOutdoorHourBucket = curHourBucket;
    const hour = curHour;
    const weather = curWeather;
    const wetness = fp.engine?.weatherSystem?.wetnessFactor ?? 0;
    const isShaded =
      fp.engine?.ambientPedestrianSystem?.isPointNearShade(fp.position.x, fp.position.z) ?? false;
    const isNight = hour < 6.0 || hour >= 18.5;
    const cloudAttenuation =
      weather === 'rain' ? 0.22 : weather === 'overcast' ? 0.55 : weather === 'fog' ? 0.45 : 1.0;
    const solarWarmth =
      Math.sin(THREE.MathUtils.clamp((hour - 6) / 12, 0, 1) * Math.PI) * 5.2 * cloudAttenuation;
    const baseTemp =
      26.0 +
      solarWarmth -
      (weather === 'rain' ? Math.max(2.6, wetness * 3.4) : wetness * 2.2) -
      (isShaded && weather === 'clear' && !isNight ? 2.4 : 0) -
      (isNight ? 1.8 : 0);

    let weatherLabel: string;
    if (weather === 'rain' || wetness >= 0.35) {
      weatherLabel = 'Hujan';
    } else if (weather === 'fog') {
      weatherLabel = 'Berkabut';
    } else if (weather === 'overcast') {
      weatherLabel = 'Mendung';
    } else if (isNight) {
      weatherLabel = 'Malam Sejuk';
    } else if (isShaded) {
      weatherLabel = 'Teduh';
    } else if (hour < 9.0 || hour >= 16.0) {
      weatherLabel = 'Cerah';
    } else {
      weatherLabel = 'Terik';
    }

    const surface = fp.detectSurfaceMaterial();
    _roadQueryPtScratch.set(fp.position.x, fp.position.z);
    const nearestRoad = fp.engine?.roadManager?.getNearestRoadSample?.(_roadQueryPtScratch);
    const distRoad = nearestRoad?.distance ?? 30;
    const noiseDba = Math.round(
      THREE.MathUtils.clamp(42 + Math.max(0, 18 - distRoad) * 1.4 - (isShaded ? 2 : 0), 38, 72)
    );
    internal.outdoorComfortCache = {
      tempC: Math.round(baseTemp * 10) / 10,
      noiseDba,
      surface,
      isShaded,
      weatherLabel,
    };
  }
  return { ...internal.outdoorComfortCache };
}

export function findNearbyFollowNpcImpl(
  fp: FirstPersonController,
  maxDistM: number = 12.0
): { tripKey: string; citizenName: string; distance: number } | null {
  const tripMgr = fp.engine?.citizenTripManager;
  const pedSys = fp.engine?.ambientPedestrianSystem;
  if (!tripMgr || !pedSys || !pedSys.enabled) return null;
  if (tripMgr.trips.size === 0) tripMgr.rebuildTrips();

  let best: { tripKey: string; citizenName: string; distance: number } | null = null;
  for (let i = 0; i < pedSys.agents.length; i++) {
    const a = pedSys.agents[i];
    const d = Math.hypot(a.position.x - fp.position.x, a.position.z - fp.position.z);
    if (d <= maxDistM && (!best || d < best.distance)) {
      const key = `pedestrian:${a.id}`;
      const trip = tripMgr.getTrip(key);
      if (trip) {
        best = { tripKey: key, citizenName: trip.citizenName, distance: d };
      }
    }
  }
  return best;
}

export function findFacingBuildingForRenovationImpl(
  fp: FirstPersonController,
  maxDistM: number = 28.0
): BuildingInstance | null {
  const buildingManager = (fp as any).buildingManager;
  if (!buildingManager || buildingManager.buildings.size === 0) return null;
  const lookX = Math.sin(fp.yaw);
  const lookZ = Math.cos(fp.yaw);

  let best: BuildingInstance | null = null;
  let bestScore = Infinity;

  for (const b of buildingManager.buildings.values()) {
    const dx = b.position.x - fp.position.x;
    const dz = b.position.z - fp.position.z;
    const dist = Math.hypot(dx, dz);
    const radius = Math.max(b.width || 8, b.length || 8) * 0.55;
    const edgeDist = Math.max(0.5, dist - radius);
    if (edgeDist > maxDistM) continue;
    if (dist < 0.5) continue;

    const dot = (dx * lookX + dz * lookZ) / dist;
    if (dot < 0.42) continue;
    const score = edgeDist / Math.max(0.35, dot);
    if (score < bestScore) {
      bestScore = score;
      best = b;
    }
  }
  return best;
}
