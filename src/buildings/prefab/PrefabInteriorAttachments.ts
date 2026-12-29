import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { BuildingInstance, BuildingSubPartDimensions, BuildingSubPartType } from '../PrefabTypes';
import type { BuildingCatalogItem } from '../BuildingCatalogRegistry';
import { MaterialLibrary } from '../../materials/MaterialLibrary';
import { InteriorMeshBuilder } from '../InteriorMeshBuilder';
import { TectonicComponents } from '../TectonicComponents';
import { FacadeMeshBuilder } from '../builders/FacadeMeshBuilder';
import { LotContextBuilder } from '../builders/LotContextBuilder';
import {
  FirstPersonFurnitureBuilder,
  FIRST_PERSON_FURNITURE_CATALOG,
  FIRST_PERSON_MATERIAL_PALETTE
} from '../FirstPersonFurnitureCatalog';
import { InteriorInteractiveSystem } from '../InteriorInteractiveSystem';
import type { RoadManager } from '../../roads/RoadManager';
import {
  CachedBuildingMeta,
  InteriorEnvelope,
  buildFoundationSkirt,
  getEffectiveSubParts,
  getPrefabMaterial
} from './PrefabShared';

let sharedDoorGlassMat: THREE.MeshPhysicalMaterial | null = null;

export function getSharedDoorGlassMat(): THREE.MeshPhysicalMaterial {
  if (!sharedDoorGlassMat) {
    sharedDoorGlassMat = new THREE.MeshPhysicalMaterial({
      color: 0xd4ecf8,
      transparent: true,
      opacity: 0.28,
      depthWrite: false,
      roughness: 0.08,
      metalness: 0.10,
      side: THREE.DoubleSide,
    });
    sharedDoorGlassMat.userData = { isSharedMaterial: true };
  }
  return sharedDoorGlassMat;
}

/**
 * Computes single-source-of-truth interior envelope for stairwell hole, 3D stairs,
 * guardrails, and interior room layouts.
 */
export function computeInteriorEnvelope(
  building: BuildingInstance,
  effectiveBuilding: BuildingInstance,
  item?: BuildingCatalogItem
): InteriorEnvelope {
  const pkLower = (building.presetKey || '').toLowerCase();
  const resolvedArchetype = item?.archetype || building.archetype || 'standard';
  const plinthH = building.plinthHeight ?? 0.35;
  let interiorW = effectiveBuilding.width;
  let interiorL = effectiveBuilding.length;
  let interiorCenterX = 0;
  let interiorCenterZ = 0;
  let floorBaseY = plinthH;
  const skipEnclosedInterior = [
    'bridge_girder',
    'flyover_viaduct',
    'telecom_tower',
    'monument_obelisk',
    'substation_power',
    'water_clarifier',
    'stadium_arena',
    'transit_canopy',
    'sacred_temple',
    'pendopo_open'
  ].includes(resolvedArchetype);

  if (pkLower === 'ruko_3fl' || pkLower === 'ruko_2fl') {
    const setback = Math.min(2.4, Math.max(0, interiorL - 4.0));
    interiorL = Math.max(3.0, interiorL - setback);
    interiorCenterZ = -setback * 0.5;
  } else if (pkLower === 'mosque') {
    interiorW = effectiveBuilding.width * 0.82;
    interiorL = effectiveBuilding.length * 0.82;
    floorBaseY = 0.4;
  } else if (pkLower === 'school') {
    interiorW = effectiveBuilding.width * 0.75;
  } else if (pkLower === 'joglo' || pkLower === 'pendopo_joglo') {
    interiorW = Math.max(4.2, effectiveBuilding.width * 0.62);
    interiorL = Math.max(4.0, effectiveBuilding.length * 0.48);
    interiorCenterZ = -effectiveBuilding.length * 0.16;
    floorBaseY = 0.65;
  } else if (pkLower === 'gereja_katedral_menara' || resolvedArchetype === 'cathedral_church') {
    interiorW = effectiveBuilding.width * 0.62;
    interiorL = effectiveBuilding.length * 0.72;
    interiorCenterZ = -effectiveBuilding.length * 0.08;
    floorBaseY = 0.5;
  } else if (resolvedArchetype === 'cafe_container') {
    interiorW = Math.max(3.2, effectiveBuilding.width * 0.55);
    interiorL = effectiveBuilding.length * 0.85;
  } else if (resolvedArchetype === 'cafe_courtyard') {
    interiorW = effectiveBuilding.width;
    interiorL = effectiveBuilding.length * 0.5;
    interiorCenterZ = -effectiveBuilding.length * 0.18;
  } else if (resolvedArchetype === 'mall_open_plaza') {
    const promW = 6.0;
    const wingW = Math.max(3.2, (effectiveBuilding.width - promW) * 0.5);
    interiorW = wingW;
    interiorCenterX = -effectiveBuilding.width * 0.5 + wingW * 0.5;
  } else if (resolvedArchetype === 'klenteng_traditional') {
    interiorW = effectiveBuilding.width * 0.78;
    interiorL = effectiveBuilding.length * 0.72;
    interiorCenterZ = -effectiveBuilding.length * 0.06;
    floorBaseY = 0.55;
  } else if (resolvedArchetype === 'vihara_pagoda') {
    interiorW = effectiveBuilding.width * 0.75;
    interiorL = effectiveBuilding.length * 0.75;
    floorBaseY = 0.6;
  } else if (resolvedArchetype === 'stilted_house') {
    floorBaseY = 2.05;
  }

  return {
    width: interiorW,
    length: interiorL,
    centerX: interiorCenterX,
    centerZ: interiorCenterZ,
    floorBaseY,
    skipEnclosedInterior,
  };
}

/**
 * Builds floor interior room layouts, synchronized 3D continuous stairwell + guardrails,
 * auto-furnished interior sets, and universal aesthetic facade/interior dressing.
 */
export function buildInteriorAndStairwellLayer(
  group: THREE.Group,
  rawInterior: THREE.Group,
  rawDetailProps: THREE.Group,
  building: BuildingInstance,
  effectiveBuilding: BuildingInstance,
  item: BuildingCatalogItem | undefined,
  interiorEnv: InteriorEnvelope,
  sharedStairwellSpec: BuildingInstance['stairwellSpec'],
  isOpenWallStructure: boolean,
  totalFloors: number
): void {
  const { width: interiorW, length: interiorL, centerX: interiorCenterX, centerZ: interiorCenterZ, floorBaseY, skipEnclosedInterior } = interiorEnv;
  const plinthH = building.plinthHeight ?? 0.35;

  if (!skipEnclosedInterior && building.interiorLayouts && building.interiorLayouts.length > 0) {
    const flH = effectiveBuilding.floorHeight || 3.6;
    const archStr = String(item?.archetype || building.archetype || '').toLowerCase();
    const hasCustomSubParts = Boolean(building.subParts && Object.keys(building.subParts).length > 0);
    // Stepped/cantilevered upper modules (cafe_container or custom subParts) keep Floor 1 interior layout to avoid wall coplanarity
    const maxFloorsForLayout = archStr === 'cafe_container' || hasCustomSubParts ? 1 : 3;
    const furnishedFloorCount = Math.min(maxFloorsForLayout, building.interiorLayouts.length, Math.max(1, totalFloors));
    for (let flIdx = 0; flIdx < furnishedFloorCount; flIdx++) {
      const layout = building.interiorLayouts[flIdx];
      if (!layout) continue;
      const interiorGroup = InteriorMeshBuilder.buildFloorInterior(
        layout,
        floorBaseY + flIdx * flH,
        flH,
        building.id,
        building.archetype || building.presetKey || building.category || 'residential',
        building.position,
        building.userData?.floorMaterial,
        building.userData?.floorColor,
        {
          width: interiorW,
          length: interiorL,
          insetPerSide: 0.29,
          centerX: interiorCenterX,
          centerZ: interiorCenterZ
        },
        sharedStairwellSpec,
        building.rotationY || 0
      );
      rawInterior.add(interiorGroup);
    }
  }

  // Build real 3D continuous flight of stairs with 0.95m 3-sided upper-floor guardrails synced to StairwellSpec
  const stairBuilding: BuildingInstance = {
    ...effectiveBuilding,
    width: interiorW,
    length: interiorL,
    subParts: undefined,
    stairwellSpec: sharedStairwellSpec,
  };
  const { stairGroup, stairZones, stairwellSpec } = skipEnclosedInterior
    ? { stairGroup: new THREE.Group(), stairZones: [], stairwellSpec: undefined }
    : InteriorMeshBuilder.buildBuildingStairwell(stairBuilding, floorBaseY);
  rawInterior.add(stairGroup);
  group.userData.stairZones = stairZones;
  group.userData.stairwellSpec = stairwellSpec;
  building.userData = building.userData || {};
  building.userData.stairZones = stairZones;
  building.userData.stairwellSpec = stairwellSpec;
  building.stairZones = stairZones;
  building.stairwellSpec = stairwellSpec;

  if (!skipEnclosedInterior && building.userData?.autoFurnish) {
    const archetype = item?.archetype || 'standard';
    const furnitureSet = TectonicComponents.buildInteriorFurnitureSet(
      archetype,
      Math.max(1.2, interiorW - 0.58),
      Math.max(1.2, interiorL - 0.58),
      effectiveBuilding.floorHeight || 3.6,
      building.interiorVariant || 'variant_a'
    );
    if (interiorCenterX !== 0 || interiorCenterZ !== 0) {
      furnitureSet.position.x += interiorCenterX;
      furnitureSet.position.z += interiorCenterZ;
    }
    rawInterior.add(furnitureSet);
  }

  // Universal Aesthetic Dressing for ALL enclosed buildings (merged per material -> ~0 extra draw calls)
  if (!skipEnclosedInterior && !isOpenWallStructure) {
    FacadeMeshBuilder.buildAestheticFacadeDressing(
      rawDetailProps,
      rawInterior,
      effectiveBuilding,
      effectiveBuilding.width,
      effectiveBuilding.length,
      totalFloors,
      effectiveBuilding.floorHeight || 3.6,
      plinthH,
      interiorEnv,
      sharedStairwellSpec
    );
  }
}

/**
 * Aggregates entranceDoorSpec & real punched window cutout telemetry across rawExterior + any nested shell groups.
 */
export function collectBuildingApertureMeta(rawExterior: THREE.Group): CachedBuildingMeta {
  let aggEntranceDoorSpec = rawExterior.userData.entranceDoorSpec;
  let aggRealWindowCutouts = rawExterior.userData.realWindowCutoutsCount ?? 0;
  const aggUpperFloorWindows: Array<{ floor: number; face: string; width: number; height: number; yCenter: number }> = [
    ...(rawExterior.userData.upperFloorWindowCutouts ?? []),
  ];
  const aggWindowApertures: NonNullable<CachedBuildingMeta['windowApertureSpecs']> = [
    ...(rawExterior.userData.windowApertureSpecs ?? []),
  ];
  rawExterior.updateMatrixWorld(true);
  const _apPos = new THREE.Vector3();
  const _apNorm = new THREE.Vector3();
  const _apQuat = new THREE.Quaternion();
  rawExterior.traverse((node) => {
    if (node === rawExterior) return;
    if (node.parent === rawExterior) {
      if (node.userData?.realWindowCutoutsCount) {
        aggRealWindowCutouts += node.userData.realWindowCutoutsCount;
      }
      if (Array.isArray(node.userData?.upperFloorWindowCutouts)) {
        aggUpperFloorWindows.push(...node.userData.upperFloorWindowCutouts);
      }
      if (!aggEntranceDoorSpec && node.userData?.entranceDoorSpec) {
        const s = node.userData.entranceDoorSpec;
        aggEntranceDoorSpec = {
          ...s,
          x: s.x + node.position.x,
          y: s.y + node.position.y,
          z: s.z + node.position.z,
        };
      }
    }
    if (Array.isArray(node.userData?.windowApertureSpecs)) {
      node.getWorldQuaternion(_apQuat);
      for (const ap of node.userData.windowApertureSpecs) {
        _apPos.set(ap.localPos[0], ap.localPos[1], ap.localPos[2]).applyMatrix4(node.matrixWorld);
        _apNorm.set(ap.outwardNormal[0], ap.outwardNormal[1], ap.outwardNormal[2]).applyQuaternion(_apQuat).normalize();
        aggWindowApertures.push({
          floor: ap.floor,
          face: ap.face,
          localPos: [_apPos.x, _apPos.y, _apPos.z],
          outwardNormal: [_apNorm.x, _apNorm.y, _apNorm.z],
          width: ap.width,
          height: ap.height,
        });
      }
    }
  });

  return {
    entranceDoorSpec: aggEntranceDoorSpec,
    realWindowCutoutsCount: aggRealWindowCutouts,
    upperFloorWindowCutouts: aggUpperFloorWindows,
    windowApertureSpecs: aggWindowApertures,
  };
}

/**
 * Gate 3 Item 15: Mounts REAL, LIVE, UNMERGED hinged DoorPivotGroups on EVERY building instance
 * (both main front entrance door inside the SubQuad DoorOpening AND interior room doors),
 * registered with InteriorInteractiveSystem so they swing smoothly 0 deg -> 88 deg in 0.45s
 * on proximity (< 1.8m) or [E] / click interaction and disable collision when open.
 */
export function attachInteractiveDoors(
  group: THREE.Group,
  building: BuildingInstance,
  meta?: CachedBuildingMeta,
  interiorEnv?: InteriorEnvelope
): void {
  const existing = group.getObjectByName('InteractiveDoorsGroup');
  if (existing) group.remove(existing);

  const buildingId = building.id || group.userData?.buildingId || 'bld_default';
  // Clear stale door registrations for this building before mounting live pivots
  const interactive = InteriorInteractiveSystem.getInstance();
  for (const [dId, d] of Array.from(interactive.doors.entries())) {
    if (d.buildingId === buildingId) {
      interactive.unregisterDoor(dId);
    }
  }

  const doorsGroup = new THREE.Group();
  doorsGroup.name = 'InteractiveDoorsGroup';
  doorsGroup.userData = { isDynamic: true, isAnimated: true, buildingId };

  const woodLeafMat = getPrefabMaterial('wood_slat', '#8b5e3c');
  const frameMat = getPrefabMaterial('frame', '#1e293b');
  void frameMat;
  const handleMat = getPrefabMaterial('metal', '#cbd5e1');
  const glassMat = getSharedDoorGlassMat();

  const createHingedDoorLeaf = (
    doorId: string,
    hingeX: number,
    hingeY: number,
    hingeZ: number,
    leafW: number,
    leafH: number,
    isRightHinge: boolean,
    parentGroup: THREE.Group,
    doorCenterLocal: THREE.Vector3,
    totalOpeningW: number,
    floorIdx: number
  ): THREE.Group => {
    const doorPivot = new THREE.Group();
    doorPivot.name = `DoorPivotGroup_${doorId}`;
    doorPivot.position.set(hingeX, hingeY, hingeZ);
    doorPivot.userData = {
      isInteractiveDoor: true,
      isAnimated: true,
      isDynamic: true,
      isOpen: false,
      currentAngle: 0,
      targetAngle: 0,
      doorId,
      buildingId,
      xrayRole: 'door',
    };

    const dirSign = isRightHinge ? -1 : 1;
    const leafCenterX = dirSign * (leafW * 0.5);
    const leafThick = 0.05;

    // Perimeter architectural teak door stile/rail panel + upper transparent vision window
    const lowerPanelH = Math.min(0.95, leafH * 0.42);
    const upperGlassH = Math.max(0.45, leafH - lowerPanelH - 0.18);
    const stileW = Math.min(0.11, leafW * 0.16);
    const leafUserData = {
      isInteractiveDoor: true,
      isDoor: true,
      isAnimated: true,
      isDynamic: true,
      doorId,
      buildingId,
      xrayRole: 'door',
    };

    // Merge the 4 teak door stile/rail boxes into 1 single DoorLeafMesh geometry (saves 3 draw calls per leaf!)
    const lowerGeo = new THREE.BoxGeometry(leafW, lowerPanelH, leafThick);
    lowerGeo.translate(leafCenterX, lowerPanelH * 0.5, 0);
    const topRailGeo = new THREE.BoxGeometry(leafW, 0.14, leafThick);
    topRailGeo.translate(leafCenterX, leafH - 0.07, 0);
    const innerStileGeo = new THREE.BoxGeometry(stileW, upperGlassH, leafThick);
    innerStileGeo.translate(dirSign * (stileW * 0.5), lowerPanelH + upperGlassH * 0.5, 0);
    const outerStileGeo = new THREE.BoxGeometry(stileW, upperGlassH, leafThick);
    outerStileGeo.translate(dirSign * (leafW - stileW * 0.5), lowerPanelH + upperGlassH * 0.5, 0);
    const mergedWoodGeo = mergeGeometries([lowerGeo, topRailGeo, innerStileGeo, outerStileGeo], false) || lowerGeo;
    lowerGeo.dispose();
    topRailGeo.dispose();
    innerStileGeo.dispose();
    outerStileGeo.dispose();

    const lowerMesh = new THREE.Mesh(mergedWoodGeo, woodLeafMat);
    lowerMesh.name = 'DoorLeafMesh';
    lowerMesh.castShadow = true;
    lowerMesh.userData = { ...leafUserData };
    doorPivot.add(lowerMesh);

    const visionGlass = new THREE.Mesh(
      new THREE.PlaneGeometry(Math.max(0.08, leafW - stileW * 2), upperGlassH),
      glassMat
    );
    visionGlass.position.set(leafCenterX, lowerPanelH + upperGlassH * 0.5, 0);
    visionGlass.userData = { ...leafUserData, isWindowGlass: true };
    doorPivot.add(visionGlass);

    // Merge interior & exterior brushed metal lever handles into 1 single draw call
    const handleX = dirSign * Math.max(0.12, leafW - 0.11);
    const handleY = Math.min(1.06, leafH * 0.46);
    const leverNeg = new THREE.BoxGeometry(0.13, 0.026, 0.044);
    leverNeg.translate(handleX - dirSign * 0.04, handleY, -(leafThick * 0.5 + 0.022));
    const leverPos = new THREE.BoxGeometry(0.13, 0.026, 0.044);
    leverPos.translate(handleX - dirSign * 0.04, handleY, leafThick * 0.5 + 0.022);
    const mergedHandleGeo = mergeGeometries([leverNeg, leverPos], false) || leverPos;
    leverNeg.dispose();
    leverPos.dispose();
    const lever = new THREE.Mesh(mergedHandleGeo, handleMat);
    lever.userData = { ...leafUserData };
    doorPivot.add(lever);

    parentGroup.add(doorPivot);

    interactive.registerDoor({
      id: doorId,
      type: 'swing',
      buildingId,
      floorIndex: floorIdx,
      group: parentGroup,
      leftLeafMesh: doorPivot as any,
      doorCenterLocal,
      worldPosition: new THREE.Vector3(),
      doorWidth: totalOpeningW,
      doorHeight: leafH,
      isOpen: false,
      currentRatio: 0,
      targetRatio: 0,
      swingAngle: THREE.MathUtils.degToRad(88),
      slideDist: leafW * 0.9,
    });

    return doorPivot;
  };

  // 1. Main Entrance Door inside the real front DoorOpening cutout
  const plinthH = interiorEnv?.floorBaseY ?? building.plinthHeight ?? 0.35;
  const ent = meta?.entranceDoorSpec ?? {
    x: 0,
    y: plinthH,
    z: (building.length || 10) * 0.5 - 0.125,
    width: Math.min(2.4, Math.max(1.0, (building.width || 8) * 0.32)),
    height: Math.min((building.floorHeight || 3.4) - 0.3, 2.35),
    wallThickness: 0.25,
  };

  const entInnerW = Math.max(0.84, ent.width - 0.11);
  const entInnerH = Math.max(2.05, Math.min(2.55, ent.height - 0.06));
  const entranceHolder = new THREE.Group();
  entranceHolder.name = 'MainEntranceDoorHolder';
  entranceHolder.position.set(ent.x, ent.y, ent.z);
  doorsGroup.add(entranceHolder);

  if (entInnerW >= 1.65) {
    // Double French / Commercial entrance doors hinged cleanly at left & right jambs
    const singleW = entInnerW * 0.5 - 0.01;
    createHingedDoorLeaf(
      `Door_${buildingId}_Entrance_Left`,
      -entInnerW * 0.5,
      0,
      0,
      singleW,
      entInnerH,
      false,
      entranceHolder,
      new THREE.Vector3(0, entInnerH * 0.5, 0),
      entInnerW,
      0
    );
    createHingedDoorLeaf(
      `Door_${buildingId}_Entrance_Right`,
      entInnerW * 0.5,
      0,
      0,
      singleW,
      entInnerH,
      true,
      entranceHolder,
      new THREE.Vector3(0, entInnerH * 0.5, 0),
      entInnerW,
      0
    );
  } else {
    createHingedDoorLeaf(
      `Door_${buildingId}_Entrance`,
      -entInnerW * 0.5,
      0,
      0,
      entInnerW,
      entInnerH,
      false,
      entranceHolder,
      new THREE.Vector3(0, entInnerH * 0.5, 0),
      entInnerW,
      0
    );
  }

  // 2. Live Interior Room Doors from Floors 1..3 layouts (so internal room doorways on ALL furnished floors swing cleanly!)
  if (interiorEnv && !interiorEnv.skipEnclosedInterior && building.interiorLayouts && building.interiorLayouts.length > 0) {
    const flH = building.floorHeight || 3.6;
    const archStr = String(building.archetype || '').toLowerCase();
    const hasCustomSubParts = Boolean(building.subParts && Object.keys(building.subParts).length > 0);
    const maxDoorFloors = archStr === 'cafe_container' || hasCustomSubParts ? 1 : 3;
    const doorFloorCount = Math.min(maxDoorFloors, building.interiorLayouts.length, Math.max(1, building.floorCount || 1));
    const insetPerSide = 0.29;
    const minXLimit = interiorEnv.centerX - interiorEnv.width * 0.5 + insetPerSide;
    const maxXLimit = interiorEnv.centerX + interiorEnv.width * 0.5 - insetPerSide;
    const minZLimit = interiorEnv.centerZ - interiorEnv.length * 0.5 + insetPerSide;
    const maxZLimit = interiorEnv.centerZ + interiorEnv.length * 0.5 - insetPerSide;
    for (let flIdx = 0; flIdx < doorFloorCount; flIdx++) {
      const layout = building.interiorLayouts[flIdx];
      if (!layout) continue;
      const flBaseY = interiorEnv.floorBaseY + flIdx * flH;
      for (const wall of layout.walls) {
        if (!wall.doorOpening) continue;
        const th = wall.thickness || 0.15;
        const pad = th * 0.5 + 0.02;
        const p1 = new THREE.Vector2(
          THREE.MathUtils.clamp(wall.start.x, minXLimit + pad, maxXLimit - pad),
          THREE.MathUtils.clamp(wall.start.y, minZLimit + pad, maxZLimit - pad)
        );
        const p2 = new THREE.Vector2(
          THREE.MathUtils.clamp(wall.end.x, minXLimit + pad, maxXLimit - pad),
          THREE.MathUtils.clamp(wall.end.y, minZLimit + pad, maxZLimit - pad)
        );
        const dir = new THREE.Vector2().subVectors(p2, p1);
        const len = dir.length();
        if (len < 0.8) continue;
        const angle = Math.atan2(dir.y, dir.x);
        const op = wall.doorOpening;
        const doorW = Math.min(op.width || 0.95, Math.max(0.5, len - 0.16));
        const doorH = Math.min((wall.height || flH) - 0.2, Math.max(2.1, op.height || 2.2));
        const halfDoorClear = Math.min(len * 0.5, doorW * 0.5 + 0.05);
        const doorCenter = THREE.MathUtils.clamp(op.positionRatio * len, halfDoorClear, Math.max(halfDoorClear, len - halfDoorClear));

        const wallDoorHolder = new THREE.Group();
        wallDoorHolder.name = `InteriorDoorHolder_L${flIdx}_${wall.id}`;
        wallDoorHolder.position.set(p1.x, flBaseY, p1.y);
        wallDoorHolder.rotation.y = -angle;
        doorsGroup.add(wallDoorHolder);

        createHingedDoorLeaf(
          `Door_${buildingId}_L${flIdx}_${wall.id}`,
          doorCenter - doorW * 0.5 + 0.02,
          0,
          0,
          Math.max(0.45, doorW - 0.04),
          doorH - 0.02,
          false,
          wallDoorHolder,
          new THREE.Vector3(doorCenter, doorH * 0.5, 0),
          doorW,
          0
        );
      }
    }
  }

  group.add(doorsGroup);
  group.userData.interactiveDoorsGroup = doorsGroup;
}

/**
 * Gate 3 Item 16: Applies per-surface cloned wall paint colors & materials cleanly onto `paintableWall` meshes
 * without mutating shared MaterialLibrary instances or clobbering unpainted surfaces.
 */
export function applyWallPaintToGroup(group: THREE.Group, building: Partial<BuildingInstance>): void {
  const paintedMap: Record<string, string> | undefined = building.userData?.paintedWallSurfaces;
  const paintedMatMap: Record<string, string> | undefined = building.userData?.paintedWallMaterials;
  const hasColors = Boolean(paintedMap && Object.keys(paintedMap).length > 0);
  const hasMats = Boolean(paintedMatMap && Object.keys(paintedMatMap).length > 0);
  if (!hasColors && !hasMats) return;

  const fallbackAllHex = paintedMap?.['__all_walls__'];
  const fallbackAllMat = paintedMatMap?.['__all_walls__'];
  group.traverse((obj) => {
    const mesh = obj as THREE.Mesh;
    if (!mesh.isMesh) return;
    if (!mesh.userData?.paintableWall && mesh.userData?.xrayRole !== 'wall') return;
    const surfId = String(mesh.userData?.wallSurfaceId || '');
    const targetMatId = (surfId && paintedMatMap?.[surfId]) || fallbackAllMat;
    const paletteItem = targetMatId
      ? FIRST_PERSON_MATERIAL_PALETTE.find((m) => m.id === targetMatId)
      : undefined;
    const targetHex = (surfId && paintedMap?.[surfId]) || fallbackAllHex || paletteItem?.color;
    if (!targetHex && !targetMatId) return;

    const applyOnMat = (rawMat: THREE.Material): THREE.Material => {
      if (!rawMat) return rawMat;
      let cloned = rawMat;
      if (!mesh.userData._hasClonedPaintMat) {
        cloned = rawMat.clone();
        cloned.userData = { ...(cloned.userData || {}), isSharedMaterial: false, isPaintedWallClone: true };
      }
      const std = cloned as THREE.MeshStandardMaterial;
      if (std && 'color' in std && std.color && targetHex) {
        std.color.set(targetHex);
        // Disable dark ContactAO vertex tint multiplication so painted hues read crisp & true to swatch
        std.vertexColors = false;
        if ('emissive' in std && std.emissive) {
          std.emissive.set(targetHex);
          std.emissiveIntensity = 0.06;
        }
      }
      if (std && paletteItem) {
        if (typeof std.roughness === 'number') std.roughness = paletteItem.roughness;
        if (typeof std.metalness === 'number') std.metalness = paletteItem.metalness;
      }
      if (targetMatId) {
        cloned.userData = { ...(cloned.userData || {}), paintedMaterialId: targetMatId };
      }
      if (std) std.needsUpdate = true;
      return cloned;
    };

    if (Array.isArray(mesh.material)) {
      mesh.material = mesh.material.map(applyOnMat);
    } else if (mesh.material) {
      mesh.material = applyOnMat(mesh.material);
    }
    mesh.userData._hasClonedPaintMat = true;
    if (targetHex) mesh.userData.paintedColorHex = targetHex;
    if (targetMatId) mesh.userData.paintedMaterialId = targetMatId;
  });
}

/**
 * Attaches an explicit foundation plinth skirt mesh beneath the building.
 * Extends downwards into the terrain so sloped foundations remain sealed down to minCornerY - 0.50m.
 */
export function attachFoundationSkirt(
  group: THREE.Group,
  building: BuildingInstance,
  effSubParts?: Record<BuildingSubPartType, BuildingSubPartDimensions>
): THREE.Mesh {
  const existing = group.getObjectByName('FoundationSkirt') as THREE.Mesh;
  if (existing) {
    if (existing.parent) existing.parent.remove(existing);
    if (existing.geometry) existing.geometry.dispose();
  }
  const existingWingSkirt = group.getObjectByName('SideWingFoundationSkirt') as THREE.Mesh;
  if (existingWingSkirt) {
    if (existingWingSkirt.parent) existingWingSkirt.parent.remove(existingWingSkirt);
    if (existingWingSkirt.geometry) existingWingSkirt.geometry.dispose();
  }
  const existingContactAO = group.getObjectByName('FoundationContactAOSkirt') as THREE.Mesh;
  if (existingContactAO) {
    if (existingContactAO.parent) existingContactAO.parent.remove(existingContactAO);
    if (existingContactAO.geometry) existingContactAO.geometry.dispose();
  }
  const eff = effSubParts || getEffectiveSubParts(building);
  const skirtDepth = building.foundationSkirtDepth ?? 1.5;
  const matName = building.wallMaterial === 'brick' ? 'brick' : 'concrete';
  let skirtW = building.subParts?.podium_base
    ? Math.max(building.width, eff.podium_base.partWidth)
    : building.width;
  let skirtL = building.subParts?.podium_base
    ? Math.max(building.length, eff.podium_base.partDepth)
    : building.length;
  // Prevent FoundationSkirt stone relief outer plane (skirt/2 - 0.08) or core (skirt/2 - 0.12) from sitting coplanar with walls/plinths
  const keepSkirtNonCoplanar = (dim: number, baseRef: number, towerRef: number): number => {
    const avoid = [baseRef * 0.5, towerRef * 0.5, baseRef * 0.5 + 0.20, baseRef * 0.5 + 0.25, towerRef * 0.5 + 0.20];
    let d = dim;
    for (let i = 0; i < 6; i++) {
      const reliefHalf = d * 0.5 - 0.08;
      const coreHalf = d * 0.5 - 0.12;
      if (avoid.some((p) => Math.abs(reliefHalf - p) < 0.06 || Math.abs(coreHalf - p) < 0.06)) {
        d = Math.max(1.2, d - 0.16);
      } else {
        break;
      }
    }
    return d;
  };
  skirtW = keepSkirtNonCoplanar(skirtW, building.width, eff.main_tower.partWidth);
  skirtL = keepSkirtNonCoplanar(skirtL, building.length, eff.main_tower.partDepth);
  const foundationSkirt = buildFoundationSkirt(
    skirtW,
    skirtL,
    skirtDepth,
    matName
  );
  foundationSkirt.name = 'FoundationSkirt';
  foundationSkirt.userData = {
    partType: 'podium_base',
    buildingId: building.id,
    isFoundationSkirt: true
  };
  const exterior = group.getObjectByName('ExteriorShell') as THREE.Group;
  if (exterior) {
    exterior.add(foundationSkirt);
  } else {
    group.add(foundationSkirt);
  }

  // Studio Procedural Contact AO Collar (0.35m bottom foundation-to-ground contact darkening: 20%)
  // Uses a gentle outward-flared frustum collar so faces are strictly non-coplanar with both walls and ground
  const aoW = Math.max(1.2, building.width || skirtW);
  const aoL = Math.max(1.2, building.length || skirtL);
  const aoH = 0.35;
  const hwTop = aoW * 0.5 + 0.03;
  const hlTop = aoL * 0.5 + 0.03;
  const hwBot = aoW * 0.5 + 0.16;
  const hlBot = aoL * 0.5 + 0.16;
  const yBot = 0.015;
  const yTop = yBot + aoH;
  const aoPositions = new Float32Array([
    // +Z Front bevel
    -hwBot, yBot, hlBot,   hwBot, yBot, hlBot,   hwTop, yTop, hlTop,
    -hwBot, yBot, hlBot,   hwTop, yTop, hlTop,  -hwTop, yTop, hlTop,
    // -Z Back bevel
     hwBot, yBot, -hlBot, -hwBot, yBot, -hlBot, -hwTop, yTop, -hlTop,
     hwBot, yBot, -hlBot, -hwTop, yTop, -hlTop,  hwTop, yTop, -hlTop,
    // +X Right bevel
     hwBot, yBot, hlBot,   hwBot, yBot, -hlBot,  hwTop, yTop, -hlTop,
     hwBot, yBot, hlBot,   hwTop, yTop, -hlTop,  hwTop, yTop, hlTop,
    // -X Left bevel
    -hwBot, yBot, -hlBot, -hwBot, yBot, hlBot,  -hwTop, yTop, hlTop,
    -hwBot, yBot, -hlBot, -hwTop, yTop, hlTop,  -hwTop, yTop, -hlTop,
  ]);
  const aoGeo = new THREE.BufferGeometry();
  aoGeo.setAttribute('position', new THREE.BufferAttribute(aoPositions, 3));
  aoGeo.computeVertexNormals();
  MaterialLibrary.applyContactAOVertexColors(aoGeo, { minY: yBot, fadeHeight: aoH, darkening: 0.20 });
  const aoMat = MaterialLibrary.getInstance().getContactAOSkirtMaterial(0.20);
  const contactAOMesh = new THREE.Mesh(aoGeo, aoMat);
  contactAOMesh.name = 'FoundationContactAOSkirt';
  contactAOMesh.castShadow = false;
  contactAOMesh.receiveShadow = true;
  contactAOMesh.renderOrder = 1;
  contactAOMesh.userData = {
    isContactAOSkirt: true,
    contactAOZone: 'foundation_0_35m',
    aoDarkening: 0.20,
    partType: 'podium_base',
    buildingId: building.id,
  };
  const detailProps = group.getObjectByName('DetailPropsGroup') as THREE.Group | undefined;
  if (detailProps) {
    detailProps.add(contactAOMesh);
  } else {
    group.add(contactAOMesh);
  }

  if (eff.side_wing && eff.side_wing.partWidth > 0 && eff.side_wing.partDepth > 0 && (eff.side_wing.offsetX || eff.side_wing.offsetZ)) {
    const wingSkirt = buildFoundationSkirt(
      eff.side_wing.partWidth,
      eff.side_wing.partDepth,
      skirtDepth,
      matName
    );
    wingSkirt.name = 'SideWingFoundationSkirt';
    wingSkirt.position.set(
      eff.side_wing.offsetX ?? 0,
      -skirtDepth / 2 + 0.15,
      eff.side_wing.offsetZ ?? 0
    );
    wingSkirt.userData = {
      partType: 'side_wing',
      buildingId: building.id,
      isFoundationSkirt: true
    };
    if (exterior) {
      exterior.add(wingSkirt);
    } else {
      group.add(wingSkirt);
    }
  }

  return foundationSkirt;
}

/**
 * Adds ground paving access path from main entrance portal to nearest road / sidewalk.
 */
export function attachEntrancePavingPath(
  group: THREE.Group,
  building: BuildingInstance | any,
  options?: { roadManager?: RoadManager }
): void {
  if (group.getObjectByName('EntrancePavingPath')) return;

  // Attach authentic lot ground context (commercial parking lot with striping & wheel stops, residential driveway & fence, public plaza)
  LotContextBuilder.attachLotGroundContext(group, building, {
    showParkedVehicles: false, // Strictly OFF by default
    seed: building.userData?.variantSeed,
    roadManager: options?.roadManager,
  });

  // Provide legacy EntrancePavingPath marker for compatibility
  const halfL = (building.length || 10) * 0.5;
  const pathW = Math.min(3.2, Math.max(1.8, (building.width || 10) * 0.35));
  const pathL = 3.6;
  const pathGeo = new THREE.BoxGeometry(pathW, 0.04, pathL);
  const pathMat = MaterialLibrary.getInstance().getMaterial('paving', { color: '#94a3b8' });
  const pathMesh = new THREE.Mesh(pathGeo, pathMat);
  pathMesh.name = 'EntrancePavingPath';
  pathMesh.position.set(0, 0.02, halfL + pathL * 0.5);
  pathMesh.receiveShadow = true;
  pathMesh.visible = false;
  group.add(pathMesh);
}

/**
 * Dynamically attaches user-placed furniture into the building instance group.
 */
export function attachPlacedFurniture(group: THREE.Group, building: BuildingInstance | any): void {
  const placed = building.userData?.placedFurniture;
  if (!placed || !Array.isArray(placed) || placed.length === 0) return;

  let dynamicGroup = (group.getObjectByName('DynamicFurnitureGroup') || group.userData.dynamicFurnitureGroup) as THREE.Group;
  if (!dynamicGroup) {
    dynamicGroup = new THREE.Group();
    dynamicGroup.name = 'DynamicFurnitureGroup';
    group.add(dynamicGroup);
    group.userData.dynamicFurnitureGroup = dynamicGroup;
  } else if (dynamicGroup.parent !== group) {
    group.add(dynamicGroup);
  }
  dynamicGroup.visible = true;
  dynamicGroup.frustumCulled = false;
  dynamicGroup.matrixAutoUpdate = true;
  dynamicGroup.userData.isDynamic = true;

  const plinthHeight = building.plinthHeight ?? 0.35;

  for (const fur of placed) {
    const existing = dynamicGroup.children.find((c) => c.userData?.furnitureId === fur.id);
    if (existing) {
      dynamicGroup.remove(existing);
    }

    const furMesh = FirstPersonFurnitureBuilder.buildFurniture(fur.type);
    const baseFloorElevation = fur.position[1];
    const accurateY = fur.isGroupLocalY
      ? baseFloorElevation
      : baseFloorElevation + plinthHeight + 0.01;
    furMesh.position.set(fur.position[0], accurateY, fur.position[2]);
    furMesh.rotation.set(0, fur.rotationY || 0, 0);
    furMesh.scale.set(1, 1, 1);
    furMesh.visible = true;
    furMesh.frustumCulled = false;
    furMesh.matrixAutoUpdate = true;
    furMesh.userData = {
      furnitureId: fur.id,
      type: fur.type,
      buildingId: building.id,
      slot: fur.slot || 'floor',
      parentId: fur.parentId,
      floorIndex: Math.max(0, (fur.floorIndex || 1) - 1),
      isDynamic: true
    };
    furMesh.traverse((child) => {
      child.visible = true;
      child.frustumCulled = false;
      child.matrixAutoUpdate = true;
      if ((child as THREE.Mesh).isMesh) {
        const m = child as THREE.Mesh;
        m.castShadow = false;
        m.receiveShadow = true;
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
        m.updateMatrix();
      }
      child.userData = {
        ...child.userData,
        furnitureId: fur.id,
        isFurniture: true,
        isDynamic: true,
        type: fur.type,
        buildingId: building.id,
        isSharedGeometry: true,
        isSharedMaterial: child.userData?.isSharedMaterial ?? true
      };
    });
    dynamicGroup.add(furMesh);
    furMesh.updateMatrix();
    dynamicGroup.updateMatrix();
    group.updateMatrix();
    group.updateMatrixWorld(true);

    // Register interactive seats if applicable using exact Three.js local-to-world transform
    const furItem = FIRST_PERSON_FURNITURE_CATALOG.find((f) => f.id === fur.type);
    if (furItem?.isSeat) {
      const rot = building.rotationY || 0;
      const seatWorldPos = new THREE.Vector3();
      group.localToWorld(seatWorldPos.copy(furMesh.position));

      InteriorInteractiveSystem.getInstance().registerSeat({
        id: `seat_${fur.id}`,
        type: (fur.type.includes('sofa') ? 'sofa' : 'chair') as any,
        buildingId: building.id,
        label: furItem.name,
        worldPosition: seatWorldPos,
        facingAngle: (fur.rotationY || 0) + rot,
        floorIndex: fur.floorIndex || 1
      });
    }
  }
}
