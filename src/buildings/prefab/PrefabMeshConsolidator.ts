import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { BuildingInstance, BuildingSubPartType } from '../PrefabTypes';
import { MaterialLibrary } from '../../materials/MaterialLibrary';
import { RoofMeshBuilder } from '../builders/RoofMeshBuilder';
import { WasmMeshOps } from '../../wasm/WasmMeshOps';
import { WasmCoreBridge } from '../../wasm/WasmCoreBridge';
import { WasmGeometryBridge, ArenaBufferViews } from '../../wasm/WasmGeometryBridge';
import { CachedMeshTemplate, getEffectiveSubParts, getPrefabMaterial } from './PrefabShared';

/**
 * Consolidates all static child meshes sharing the same material (and sub-part type) into unified geometries.
 * Never merges meshes across different BuildingSubPartType buckets so modular sub-parts remain independently selectable.
 */
export function optimizeBuildingGroup(
  group: THREE.Group,
  layer: 'exterior' | 'detail_props' | 'interior' | 'subsurface' | 'lod2_massing' = 'exterior'
): CachedMeshTemplate[] {
  group.updateMatrixWorld(true);
  const rootInv = group.matrixWorld.clone().invert();

  const meshesByBucket = new Map<
    string,
    {
      mat: THREE.Material;
      partType?: BuildingSubPartType;
      xrayRole?: string;
      paintableWall?: boolean;
      wallSurfaceId?: string;
      items: { geo: THREE.BufferGeometry; matrix: THREE.Matrix4 }[];
    }
  >();
  const allMeshes: THREE.Mesh[] = [];

  group.traverse((child) => {
    if ((child as THREE.Mesh).isMesh) {
      // Never merge live animated interactive doors into static geometry!
      let cur: THREE.Object3D | null = child;
      let skip = false;
      while (cur && cur !== group) {
        if (cur.userData?.skipStaticMerge || cur.userData?.isInteractiveDoor) {
          skip = true;
          break;
        }
        cur = cur.parent;
      }
      if (!skip) {
        allMeshes.push(child as THREE.Mesh);
      }
    }
  });

  for (const mesh of allMeshes) {
    mesh.updateMatrixWorld(true);
    const relMatrix = rootInv.clone().multiply(mesh.matrixWorld);
    const mat = mesh.material as THREE.Material;
    let resolvedPart: BuildingSubPartType | undefined = undefined;
    if (layer === 'exterior') {
      let p: THREE.Object3D | null = mesh;
      while (p && p !== group) {
        if (p.userData?.partType) {
          resolvedPart = p.userData.partType as BuildingSubPartType;
          break;
        }
        p = p.parent;
      }
      resolvedPart = resolvedPart || 'main_tower';
    }
    const xrayRole = (mesh.userData?.xrayRole || mesh.userData?.surfaceType || '') as string;
    const isWinFlag = mesh.userData?.isWindowGlass ? '1' : '0';
    const nightVariant = (mesh.userData?.nightGlassVariant || '') as string;
    const isPaintable = Boolean(mesh.userData?.paintableWall || xrayRole === 'wall');
    const rawSurfaceId = String(mesh.userData?.wallSurfaceId || '');
    // Group wall surface IDs cleanly by facade side (front/back/left/right) or interior so draw calls stay tiny while allowing per-wall painting
    let wallSurfaceBucket = '';
    if (isPaintable) {
      if (rawSurfaceId.includes('front')) wallSurfaceBucket = 'ext_wall_front';
      else if (rawSurfaceId.includes('back')) wallSurfaceBucket = 'ext_wall_back';
      else if (rawSurfaceId.includes('left')) wallSurfaceBucket = 'ext_wall_left';
      else if (rawSurfaceId.includes('right')) wallSurfaceBucket = 'ext_wall_right';
      else if (rawSurfaceId.startsWith('interior_wall') || layer === 'interior') wallSurfaceBucket = 'interior_wall';
      else wallSurfaceBucket = `ext_wall_${resolvedPart || 'main'}`;
    }
    const bucketKey = `${resolvedPart || 'none'}::${xrayRole}::${isWinFlag}::${nightVariant}::${wallSurfaceBucket}::${mat.uuid}`;
    if (!meshesByBucket.has(bucketKey)) {
      meshesByBucket.set(bucketKey, {
        mat,
        partType: resolvedPart,
        xrayRole: xrayRole || undefined,
        paintableWall: isPaintable || undefined,
        wallSurfaceId: wallSurfaceBucket || undefined,
        items: [],
      });
    }
    meshesByBucket.get(bucketKey)!.items.push({
      geo: mesh.geometry,
      matrix: relMatrix,
    });
  }

  // Clear raw children from group
  while (group.children.length > 0) {
    group.remove(group.children[0]);
  }

  const templates: CachedMeshTemplate[] = [];

  for (const [bKey, { mat, partType, xrayRole, paintableWall, wallSurfaceId, items }] of meshesByBucket.entries()) {
    const bParts = bKey.split('::');
    const isWindowGlass = bParts[2] === '1' ? true : undefined;
    const rawNightVar = bParts[3];
    const nightGlassVariant =
      rawNightVar === 'glass_lit' || rawNightVar === 'glass_lit_soft' || rawNightVar === 'glass_dark'
        ? rawNightVar
        : undefined;

    if (items.length === 1) {
      const transformedGeo = WasmMeshOps.transformGeometryFast(items[0].geo.clone(), items[0].matrix);
      items[0].geo.dispose();
      if (layer === 'exterior' && !isWindowGlass && !(mat as any).userData?.isContactAOSkirt) {
        MaterialLibrary.applyContactAOVertexColors(transformedGeo, {
          minY: 0.0,
          fadeHeight: 0.35,
          darkening: 0.19,
        });
      }
      templates.push({ geometry: transformedGeo, material: mat, layer, partType, xrayRole, isWindowGlass, nightGlassVariant, paintableWall, wallSurfaceId });
    } else {
      const fastMerged = WasmMeshOps.mergeTransformedGeometriesFast(items);
      if (fastMerged) {
        for (const item of items) {
          item.geo.dispose();
        }
        if (layer === 'exterior' && !isWindowGlass && !(mat as any).userData?.isContactAOSkirt) {
          MaterialLibrary.applyContactAOVertexColors(fastMerged, {
            minY: 0.0,
            fadeHeight: 0.35,
            darkening: 0.19,
          });
        }
        templates.push({ geometry: fastMerged, material: mat, layer, partType, xrayRole, isWindowGlass, nightGlassVariant, paintableWall, wallSurfaceId });
      } else {
        const transformedGeos: THREE.BufferGeometry[] = [];
        for (const item of items) {
          const tGeo = WasmMeshOps.transformGeometryFast(item.geo.clone(), item.matrix);
          transformedGeos.push(tGeo);
        }

        // Ensure consistent indexing across all geometries
        const hasIndexed = transformedGeos.some((g) => g.index !== null);
        const hasNonIndexed = transformedGeos.some((g) => g.index === null);
        if (hasIndexed && hasNonIndexed) {
          for (let i = 0; i < transformedGeos.length; i++) {
            if (transformedGeos[i].index !== null) {
              const nonIndexed = transformedGeos[i].toNonIndexed();
              transformedGeos[i].dispose();
              transformedGeos[i] = nonIndexed;
            }
          }
        }

        // Harmonize attributes (position, normal, uv, color) to guarantee mergeGeometries succeeds
        const anyHasNormal = transformedGeos.some((g) => g.hasAttribute('normal'));
        const anyHasUv = transformedGeos.some((g) => g.hasAttribute('uv'));
        const allHaveUv = transformedGeos.every((g) => g.hasAttribute('uv'));
        const anyHasColor = transformedGeos.some((g) => g.hasAttribute('color'));
        const allHaveColor = transformedGeos.every((g) => g.hasAttribute('color'));

        for (const g of transformedGeos) {
          if (anyHasNormal && !g.hasAttribute('normal')) {
            WasmMeshOps.computeVertexNormalsFast(g);
          }
          if (anyHasUv && !allHaveUv && !g.hasAttribute('uv')) {
            const count = g.attributes.position.count;
            g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(count * 2), 2));
          }
          if (anyHasColor && !allHaveColor && !g.hasAttribute('color')) {
            const count = g.attributes.position.count;
            const colors = new Float32Array(count * 3);
            colors.fill(1.0);
            g.setAttribute('color', new THREE.BufferAttribute(colors, 3));
          }
        }

        const merged = mergeGeometries(transformedGeos, false);
        for (const tg of transformedGeos) {
          tg.dispose();
        }

        if (merged) {
          for (const item of items) {
            item.geo.dispose();
          }
          if (layer === 'exterior' && !isWindowGlass && !(mat as any).userData?.isContactAOSkirt) {
            MaterialLibrary.applyContactAOVertexColors(merged, {
              minY: 0.0,
              fadeHeight: 0.35,
              darkening: 0.19,
            });
          }
          templates.push({ geometry: merged, material: mat, layer, partType, xrayRole, isWindowGlass, nightGlassVariant, paintableWall, wallSurfaceId });
        } else {
          for (const item of items) {
            const fallbackGeo = WasmMeshOps.transformGeometryFast(item.geo.clone(), item.matrix);
            item.geo.dispose();
            templates.push({ geometry: fallbackGeo, material: mat, layer, partType, xrayRole, isWindowGlass, nightGlassVariant, paintableWall, wallSurfaceId });
          }
        }
      }
    }
  }

  return templates;
}

/**
 * Partitions raw exterior meshes into modular sub-parts ('podium_base', 'main_tower', 'side_wing', 'roof_crown')
 * and builds/scales customized sub-part volumes (Miniopolis & CityRT.com style).
 */
export function partitionAndCustomizeSubParts(rawExterior: THREE.Group, building: BuildingInstance): void {
  rawExterior.updateMatrixWorld(true);
  const rootInv = rawExterior.matrixWorld.clone().invert();
  const eff = getEffectiveSubParts(building);
  const plinthH = building.plinthHeight ?? 0.35;
  const flH = building.floorHeight || 3.8;
  const towerFloors = Math.max(1, eff.main_tower.partFloors);
  const roofBaseY = plinthH + towerFloors * flH;

  let podiumCount = 0;
  let sideWingCount = 0;
  let crownCount = 0;

  const bbox = new THREE.Box3();
  const center = new THREE.Vector3();
  const size = new THREE.Vector3();

  const tw = eff.main_tower.partWidth;
  const td = eff.main_tower.partDepth;
  let existingPodMaxX = 0;
  let existingPodMaxZ = 0;
  const rawAbsXPlanes: number[] = [];
  const rawAbsZPlanes: number[] = [];
  const collectSubPartPlanes = Boolean(building.subParts?.podium_base || building.subParts?.side_wing);
  const tmpA = new THREE.Vector3();
  const tmpB = new THREE.Vector3();
  const tmpC = new THREE.Vector3();
  const tmpAB = new THREE.Vector3();
  const tmpAC = new THREE.Vector3();
  const tmpN = new THREE.Vector3();

  const recordPlane = (arr: number[], val: number) => {
    const av = Math.abs(val);
    if (av < 0.05) return;
    for (let i = 0; i < arr.length; i++) {
      if (Math.abs(arr[i] - av) < 0.005) return;
    }
    arr.push(av);
  };

  rawExterior.traverse((child) => {
    if (!(child as THREE.Mesh).isMesh) return;
    const mesh = child as THREE.Mesh;
    if (!mesh.geometry.boundingBox) mesh.geometry.computeBoundingBox();
    bbox.copy(mesh.geometry.boundingBox!);
    const rel = rootInv.clone().multiply(mesh.matrixWorld);
    bbox.applyMatrix4(rel);
    bbox.getCenter(center);
    bbox.getSize(size);

    if (collectSubPartPlanes) {
      const pos = mesh.geometry.getAttribute('position');
      if (pos) {
        const idx = mesh.geometry.getIndex();
        const triCount = idx ? Math.floor(idx.count / 3) : Math.floor(pos.count / 3);
        if (triCount <= 600) {
          for (let t = 0; t < triCount; t++) {
            const i0 = idx ? idx.getX(t * 3) : t * 3;
            const i1 = idx ? idx.getX(t * 3 + 1) : t * 3 + 1;
            const i2 = idx ? idx.getX(t * 3 + 2) : t * 3 + 2;
            tmpA.fromBufferAttribute(pos, i0).applyMatrix4(rel);
            tmpB.fromBufferAttribute(pos, i1).applyMatrix4(rel);
            tmpC.fromBufferAttribute(pos, i2).applyMatrix4(rel);
            tmpAB.subVectors(tmpB, tmpA);
            tmpAC.subVectors(tmpC, tmpA);
            tmpN.crossVectors(tmpAB, tmpAC);
            const area2 = tmpN.length();
            if (area2 < 0.02) continue;
            tmpN.divideScalar(area2);
            if (Math.abs(tmpN.y) > 0.15) continue;
            const minY = Math.min(tmpA.y, tmpB.y, tmpC.y);
            const maxY = Math.max(tmpA.y, tmpB.y, tmpC.y);
            if (maxY - minY < 0.12) continue;
            if (Math.abs(tmpN.x) > 0.85) {
              const spanZ = Math.max(tmpA.z, tmpB.z, tmpC.z) - Math.min(tmpA.z, tmpB.z, tmpC.z);
              if (spanZ >= 0.12) recordPlane(rawAbsXPlanes, tmpA.x);
            } else if (Math.abs(tmpN.z) > 0.85) {
              const spanX = Math.max(tmpA.x, tmpB.x, tmpC.x) - Math.min(tmpA.x, tmpB.x, tmpC.x);
              if (spanX >= 0.12) recordPlane(rawAbsZPlanes, tmpA.z);
            }
          }
        }
      }
    }

    if (mesh.userData?.partType) {
      if (mesh.userData.partType === 'podium_base') {
        podiumCount++;
        existingPodMaxX = Math.max(existingPodMaxX, Math.abs(bbox.min.x), Math.abs(bbox.max.x));
        existingPodMaxZ = Math.max(existingPodMaxZ, Math.abs(bbox.min.z), Math.abs(bbox.max.z));
      }
      if (mesh.userData.partType === 'side_wing') sideWingCount++;
      if (mesh.userData.partType === 'roof_crown') crownCount++;
      return;
    }

    if (bbox.min.y >= roofBaseY - 0.25 || center.y >= roofBaseY + 0.05) {
      mesh.userData.partType = 'roof_crown';
      crownCount++;
    } else if (bbox.max.y <= plinthH + 0.55 || (towerFloors >= 3 && bbox.max.y <= plinthH + flH * 1.15 && size.x > tw * 1.02)) {
      mesh.userData.partType = 'podium_base';
      podiumCount++;
      existingPodMaxX = Math.max(existingPodMaxX, Math.abs(bbox.min.x), Math.abs(bbox.max.x));
      existingPodMaxZ = Math.max(existingPodMaxZ, Math.abs(bbox.min.z), Math.abs(bbox.max.z));
    } else if (Math.abs(center.x) > tw * 0.32 && size.x < tw * 0.65) {
      mesh.userData.partType = 'side_wing';
      sideWingCount++;
    } else {
      mesh.userData.partType = 'main_tower';
    }
  });

  const wallMat = getPrefabMaterial(building.wallMaterial || 'plaster', building.wallColor || '#f8fafc');
  const beltMat = getPrefabMaterial('floor_belt', building.wallColor || '#f8fafc');
  const plinthMat = getPrefabMaterial('stone_plinth', '#475569');
  const glassMat = getPrefabMaterial('glass');
  const frameMat = getPrefabMaterial('dark_metal', '#1e293b');
  const roofMat = getPrefabMaterial(building.roofMaterial || 'clay_tile');

  // Helper: nudge a positive half-extent coordinate so no vertical wall plane sits within < minGap of any forbidden plane
  const nudgeHalfPlane = (val: number, avoid: number[], minGap = 0.06, dir: -1 | 1 = -1, minFloor = 0.35): number => {
    let cur = Math.max(minFloor, val);
    for (let iter = 0; iter < 24; iter++) {
      const hits = avoid.some((p) => p > 0 && Math.abs(cur - p) < minGap);
      if (!hits) break;
      const next = cur + dir * minGap;
      if (next < minFloor) {
        cur = val + minGap * (iter + 1);
        dir = 1;
      } else {
        cur = next;
      }
    }
    return cur;
  };

  const pw = eff.podium_base.partWidth;
  const pd = eff.podium_base.partDepth;
  const pf = Math.max(1, eff.podium_base.partFloors);

  // Track known vertical X / Z half-planes (including inner hollow faces, jambs, reliefs, and FoundationSkirt)
  const skirtRefW = building.subParts?.podium_base ? Math.max(building.width || tw, pw) : (building.width || tw);
  const skirtRefL = building.subParts?.podium_base ? Math.max(building.length || td, pd) : (building.length || td);
  const baseAvoidX = [
    ...rawAbsXPlanes,
    tw * 0.5,
    Math.max(0, tw * 0.5 - 0.25),
    tw * 0.5 + 0.20,
    tw * 0.5 + 0.25,
    skirtRefW * 0.5 - 0.08,
    skirtRefW * 0.5 - 0.12,
    ...(podiumCount > 0 ? [existingPodMaxX, Math.max(0, existingPodMaxX - 0.045)] : [])
  ];
  const baseAvoidZ = [
    ...rawAbsZPlanes,
    td * 0.5,
    Math.max(0, td * 0.5 - 0.25),
    td * 0.5 + 0.20,
    td * 0.5 + 0.25,
    skirtRefL * 0.5 - 0.08,
    skirtRefL * 0.5 - 0.12,
    ...(podiumCount > 0 ? [existingPodMaxZ, Math.max(0, existingPodMaxZ - 0.045)] : [])
  ];

  // Precompute side_wing geometry parameters first so podium_base can avoid side_wing wall & cap planes
  const wingAvoidX: number[] = [];
  const wingAvoidZ: number[] = [];
  let resolvedWingSpec: { wingW: number; wingD: number; wingH: number; wingX: number; sf: number } | null = null;
  if (building.subParts?.side_wing) {
    const sw = eff.side_wing.partWidth;
    const sd = eff.side_wing.partDepth;
    const sf = Math.max(1, eff.side_wing.partFloors);
    const wingW = Math.max(0.8, sw);
    const wingH = sf * flH;

    // Avoid coplanar Z faces with main_tower, hollow inner wall, podium_base, and existing plinths (for both wing & cap)
    const zAvoidForWing = [...baseAvoidZ, pd * 0.5, pd * 0.5 + 0.07];
    let wingD = Math.max(0.8, sd);
    for (let iter = 0; iter < 20; iter++) {
      const halfD = wingD * 0.5;
      const capHalfD = halfD + 0.12;
      const clash = zAvoidForWing.some((p) => p > 0 && (Math.abs(halfD - p) < 0.06 || Math.abs(capHalfD - p) < 0.06));
      if (!clash) break;
      const nextD = wingD - 0.14;
      wingD = nextD >= 0.8 ? nextD : wingD + 0.14;
    }

    // Shift wing contact plane inward into main_tower wall cavity (0.09m embed >= 0.05m) & nudge wingW if outer X clashes
    const xAvoidForOuter = [...baseAvoidX, pw * 0.5, pw * 0.5 + 0.07];
    const contactEmbed = 0.09;
    let adjWingW = wingW;
    for (let iter = 0; iter < 16; iter++) {
      const candOuter = tw * 0.5 + adjWingW - contactEmbed;
      const candCapOuter = candOuter + 0.12;
      const clash = xAvoidForOuter.some(
        (p) => p > 0 && (Math.abs(candOuter - p) < 0.05 || Math.abs(candCapOuter - p) < 0.05)
      );
      if (!clash) break;
      adjWingW += 0.07;
    }
    const wingX = tw * 0.5 + adjWingW * 0.5 - contactEmbed;

    wingAvoidX.push(
      wingX - adjWingW * 0.5,
      wingX + adjWingW * 0.5,
      wingX + adjWingW * 0.5 + 0.12
    );
    wingAvoidZ.push(wingD * 0.5, wingD * 0.5 + 0.12);
    resolvedWingSpec = { wingW: adjWingW, wingD, wingH, wingX, sf };
  }

  const allAvoidX = [...baseAvoidX, ...wingAvoidX];
  const allAvoidZ = [...baseAvoidZ, ...wingAvoidZ];

  // 1. Podium Base customization / guarantee (strictly non-coplanar with main_tower, existing plinth, and side_wing)
  if (building.subParts?.podium_base || podiumCount === 0) {
    const podiumGroup = new THREE.Group();
    podiumGroup.userData.partType = 'podium_base';

    // Structural plinth base: skip duplicating a redundant plinth when the preset already has one covering pw/pd
    const needPlinth =
      podiumCount === 0 ||
      (Boolean(building.subParts?.podium_base) &&
        (pw > existingPodMaxX * 2 + 0.18 || pd > existingPodMaxZ * 2 + 0.18));

    if (needPlinth) {
      const plinthHalfW =
        podiumCount > 0 && pw <= existingPodMaxX * 2 + 0.18
          ? nudgeHalfPlane(Math.min(pw, tw) * 0.5 - 0.22, allAvoidX, 0.06, -1)
          : nudgeHalfPlane(Math.max(pw * 0.5 + 0.08, podiumCount > 0 ? existingPodMaxX + 0.10 : 0), allAvoidX, 0.06, 1);
      const plinthHalfD =
        podiumCount > 0 && pd <= existingPodMaxZ * 2 + 0.18
          ? nudgeHalfPlane(Math.min(pd, td) * 0.5 - 0.22, allAvoidZ, 0.06, -1)
          : nudgeHalfPlane(Math.max(pd * 0.5 + 0.08, podiumCount > 0 ? existingPodMaxZ + 0.10 : 0), allAvoidZ, 0.06, 1);
      const plinthGeo = new THREE.BoxGeometry(plinthHalfW * 2, plinthH, plinthHalfD * 2);
      MaterialLibrary.applyWorldScaleUVs(plinthGeo, 3.0);
      plinthGeo.translate(0, plinthH * 0.5, 0);
      const plinthMesh = new THREE.Mesh(plinthGeo, plinthMat);
      plinthMesh.userData.partType = 'podium_base';
      podiumGroup.add(plinthMesh);
    }

    // Extra podium volume ONLY when podium_base genuinely extends wider/deeper than main_tower,
    // built via stepped bays so walls & floor belts NEVER lie coplanar with outer/inner walls or jambs.
    const extendsX = pw > tw + 0.35;
    const extendsZ = pd > td + 0.35;
    const podH = pf * flH;

    const addPodiumBlockBounds = (
      xMin: number,
      xMax: number,
      zMin: number,
      zMax: number,
      padNegX = 0.07,
      padPosX = 0.07,
      padNegZ = 0.07,
      padPosZ = 0.07
    ) => {
      const bw = xMax - xMin;
      const bd = zMax - zMin;
      if (bw < 0.22 || bd < 0.22) return;
      const cx = (xMin + xMax) * 0.5;
      const cz = (zMin + zMax) * 0.5;
      const bodyGeo = new THREE.BoxGeometry(bw, podH, bd);
      MaterialLibrary.applyWorldScaleUVs(bodyGeo, 3.0);
      bodyGeo.translate(cx, plinthH + podH * 0.5, cz);
      const bodyMesh = new THREE.Mesh(bodyGeo, wallMat);
      bodyMesh.userData.partType = 'podium_base';
      podiumGroup.add(bodyMesh);

      const bxMin = xMin - padNegX;
      const bxMax = xMax + padPosX;
      const bzMin = zMin - padNegZ;
      const bzMax = zMax + padPosZ;
      const beltW = bxMax - bxMin;
      const beltD = bzMax - bzMin;
      if (beltW >= 0.16 && beltD >= 0.16) {
        const beltCx = (bxMin + bxMax) * 0.5;
        const beltCz = (bzMin + bzMax) * 0.5;
        for (let f = 1; f <= pf; f++) {
          const beltGeo = new THREE.BoxGeometry(beltW, 0.20, beltD);
          beltGeo.translate(beltCx, plinthH + f * flH - 0.10, beltCz);
          const beltMesh = new THREE.Mesh(beltGeo, beltMat);
          beltMesh.userData.partType = 'podium_base';
          podiumGroup.add(beltMesh);
        }
      }
    };

    if (building.subParts?.podium_base && (extendsX || extendsZ)) {
      if (extendsX && extendsZ) {
        const podHalfW = nudgeHalfPlane(Math.max(pw * 0.5, tw * 0.5 + 0.20), [...allAvoidX, ...allAvoidX.map((v) => v - 0.07)], 0.06, 1);
        const podHalfD = nudgeHalfPlane(Math.max(pd * 0.5, td * 0.5 + 0.20), [...allAvoidZ, ...allAvoidZ.map((v) => v - 0.07)], 0.06, 1);
        addPodiumBlockBounds(-podHalfW, podHalfW, -podHalfD, podHalfD, 0.07, 0.07, 0.07, 0.07);
      } else if (extendsX) {
        // Twin lateral podium bays embedded safely inside wall cavity & recessed from front/rear facade; belts never protrude inside interior
        const xInner = nudgeHalfPlane(tw * 0.5 - 0.11, [...allAvoidX, ...allAvoidX.map((v) => v - 0.06)], 0.06, -1);
        const xOuter = nudgeHalfPlane(pw * 0.5, [...allAvoidX, ...allAvoidX.map((v) => v - 0.07)], 0.06, 1);
        const bayHalfD = nudgeHalfPlane(Math.max(0.8, Math.min(pd, td) * 0.5 - 0.16), [...allAvoidZ, ...allAvoidZ.map((v) => v - 0.07)], 0.06, -1);
        if (xOuter - xInner >= 0.22) {
          addPodiumBlockBounds(-xOuter, -xInner, -bayHalfD, bayHalfD, 0.07, -0.06, 0.07, 0.07);
          addPodiumBlockBounds(xInner, xOuter, -bayHalfD, bayHalfD, -0.06, 0.07, 0.07, 0.07);
        }
      } else if (extendsZ) {
        // Stepped rear extension (+ optional flanking front piers keeping doorway unobstructed) inset from +/-X walls
        const zInner = nudgeHalfPlane(td * 0.5 - 0.11, [...allAvoidZ, ...allAvoidZ.map((v) => v - 0.06)], 0.06, -1);
        const zOuter = nudgeHalfPlane(pd * 0.5, [...allAvoidZ, ...allAvoidZ.map((v) => v - 0.07)], 0.06, 1);
        const bayHalfW = nudgeHalfPlane(Math.max(0.8, Math.min(pw, tw) * 0.5 - 0.16), [...allAvoidX, ...allAvoidX.map((v) => v - 0.07)], 0.06, -1);
        if (zOuter - zInner >= 0.22) {
          addPodiumBlockBounds(-bayHalfW, bayHalfW, -zOuter, -zInner, 0.07, 0.07, 0.07, -0.06);
          const portalHalfClear = nudgeHalfPlane(
            Math.min(bayHalfW - 0.45, 1.92),
            [...allAvoidX, ...allAvoidX.map((v) => v + 0.07), bayHalfW],
            0.06,
            1
          );
          if (bayHalfW - portalHalfClear >= 0.42) {
            addPodiumBlockBounds(-bayHalfW, -portalHalfClear, zInner, zOuter, 0.07, 0.07, -0.06, 0.07);
            addPodiumBlockBounds(portalHalfClear, bayHalfW, zInner, zOuter, 0.07, 0.07, -0.06, 0.07);
          }
        }
      }
    } else if (building.subParts?.podium_base && pf > 1) {
      const beltHalfW = nudgeHalfPlane(pw * 0.5 + 0.07, allAvoidX, 0.06, 1);
      const beltHalfD = nudgeHalfPlane(pd * 0.5 + 0.07, allAvoidZ, 0.06, 1);
      for (let f = 1; f <= pf; f++) {
        const beltGeo = new THREE.BoxGeometry(beltHalfW * 2, 0.20, beltHalfD * 2);
        beltGeo.translate(0, plinthH + f * flH - 0.10, 0);
        const beltMesh = new THREE.Mesh(beltGeo, beltMat);
        beltMesh.userData.partType = 'podium_base';
        podiumGroup.add(beltMesh);
      }
    }
    if (podiumGroup.children.length > 0) {
      rawExterior.add(podiumGroup);
    }
  }

  // 2. Side Wing annex customization (only generated when explicitly requested via subParts)
  if (resolvedWingSpec) {
    const { wingW, wingD, wingH, wingX, sf } = resolvedWingSpec;

    const wingGroup = new THREE.Group();
    wingGroup.userData.partType = 'side_wing';

    const wingBodyGeo = new THREE.BoxGeometry(wingW, wingH, wingD);
    MaterialLibrary.applyWorldScaleUVs(wingBodyGeo, 3.0);
    wingBodyGeo.translate(wingX, plinthH + wingH * 0.5, 0);
    const wingBody = new THREE.Mesh(wingBodyGeo, wallMat);
    wingBody.userData.partType = 'side_wing';
    wingGroup.add(wingBody);

    // Side-wing front ribbon glazing (offset +0.07m outward for zero z-fighting)
    for (let f = 0; f < sf; f++) {
      const winH = Math.min(1.5, flH * 0.45);
      const winW = Math.max(0.8, wingW * 0.68);
      const winY = plinthH + f * (wingH / sf) + (wingH / sf) * 0.52;
      const winZ = wingD * 0.5 + 0.07;

      const glassGeo = new THREE.BoxGeometry(winW, winH, 0.04);
      glassGeo.translate(wingX, winY, winZ);
      const glassMesh = new THREE.Mesh(glassGeo, glassMat);
      glassMesh.userData.partType = 'side_wing';
      wingGroup.add(glassMesh);

      const sillGeo = new THREE.BoxGeometry(winW + 0.10, 0.06, 0.08);
      sillGeo.translate(wingX, winY - winH * 0.5 - 0.03, winZ + 0.01);
      const sillMesh = new THREE.Mesh(sillGeo, frameMat);
      sillMesh.userData.partType = 'side_wing';
      wingGroup.add(sillMesh);
    }

    // Side-wing roof cap / parapet (inner -X edge stays inside main_tower wall cavity, overhangs +X and +/-Z by +0.12m)
    const capW = wingW + 0.10;
    const capCenterX = wingX + 0.07;
    const capGeo = new THREE.BoxGeometry(capW, 0.22, wingD + 0.24);
    capGeo.translate(capCenterX, plinthH + wingH + 0.11, 0);
    const capMesh = new THREE.Mesh(capGeo, beltMat);
    capMesh.userData.partType = 'side_wing';
    wingGroup.add(capMesh);

    rawExterior.add(wingGroup);
  }

  // 3. Roof Crown customization (never synthesize a detached flat slab over pitched/joglo roofs)
  if (building.subParts?.roof_crown) {
    const rt = (building.roofType || 'flat').toLowerCase();
    const isFlatRoof = rt === 'flat' || rt === 'flat_parapet';
    if (crownCount === 0 && isFlatRoof) {
      const cw = eff.roof_crown.partWidth;
      const cd = eff.roof_crown.partDepth;
      const crownGeo = new THREE.BoxGeometry(cw, 0.28 * Math.max(1, eff.roof_crown.partFloors), cd);
      crownGeo.translate(0, roofBaseY + 0.14 * Math.max(1, eff.roof_crown.partFloors), 0);
      const crownMesh = new THREE.Mesh(crownGeo, roofMat);
      crownMesh.userData.partType = 'roof_crown';
      rawExterior.add(crownMesh);
    } else if (crownCount > 0) {
      const baseCrownW = Math.max(4, eff.main_tower.partWidth + (building.roofOverhang ?? 1.2) * 2);
      const baseCrownD = Math.max(4, eff.main_tower.partDepth + (building.roofOverhang ?? 1.2) * 2);
      const sx = eff.roof_crown.partWidth / baseCrownW;
      const sz = eff.roof_crown.partDepth / baseCrownD;
      const sy = Math.max(0.6, eff.roof_crown.partFloors);

      rawExterior.traverse((child) => {
        if ((child as THREE.Mesh).isMesh && child.userData?.partType === 'roof_crown') {
          const m = child as THREE.Mesh;
          if (!m.geometry.boundingBox) m.geometry.computeBoundingBox();
          const anchorY = m.geometry.boundingBox ? m.geometry.boundingBox.min.y : roofBaseY;
          m.scale.set(m.scale.x * sx, m.scale.y * sy, m.scale.z * sz);
          m.position.y += anchorY * (1 - sy);
        }
      });
    }
  }
}

/**
 * Ultra-low-poly bounding massing shell for LOD2 (> 250m distance).
 * Generates a 12-20 triangle bounding shell with baked facade impostor texture,
 * completely replacing exterior shell, equipment, lot context, and interior.
 */
export function buildLOD2MassingGroup(building: BuildingInstance): THREE.Group {
  const group = new THREE.Group();
  group.name = 'LOD2MassingGroup';
  const w = building.width || 10;
  const l = building.length || 10;
  const floors = Math.max(1, building.floorCount || 1);
  const flH = building.floorHeight || 3.8;
  const plinthH = 0.35;
  const totalH = plinthH + floors * flH;
  const roofType = building.roofType || 'flat';

  const wallColor = building.wallColor || '#f8fafc';
  const impostorMat = MaterialLibrary.getInstance().getMaterial('impostor_facade', { color: wallColor });
  const roofMat = getPrefabMaterial(building.roofMaterial || 'clay_tile');

  // 1. Main Massing Box (12 triangles)
  const boxGeo = new THREE.BoxGeometry(w, totalH, l);
  MaterialLibrary.applyWorldScaleUVs(boxGeo, 4.0);
  boxGeo.translate(0, totalH * 0.5, 0);

  const boxMesh = new THREE.Mesh(boxGeo, [
    impostorMat, // +X
    impostorMat, // -X
    roofMat,     // +Y (Roof deck)
    impostorMat, // -Y (Bottom)
    impostorMat, // +Z
    impostorMat, // -Z
  ]);
  boxMesh.castShadow = true;
  boxMesh.receiveShadow = true;
  group.add(boxMesh);

  // 2. Simplified Roof Cap if pitched (4-8 triangles)
  if (roofType !== 'flat') {
    const roofH = Math.min(6, w * 0.35);
    const capGeo = RoofMeshBuilder.buildSimplifiedRoofCap(w, l, roofH, roofType);
    if (capGeo) {
      MaterialLibrary.applyWorldScaleUVs(capGeo, 3.0);
      capGeo.translate(0, totalH, 0);
      const capMesh = new THREE.Mesh(capGeo, roofMat);
      capMesh.castShadow = true;
      capMesh.receiveShadow = true;
      group.add(capMesh);
    }
  }

  return group;
}

export function instantiateFromTemplates(
  group: THREE.Group,
  templates: CachedMeshTemplate[],
  building?: Partial<BuildingInstance>
): void {
  const exteriorShell = new THREE.Group();
  exteriorShell.name = 'ExteriorShell';

  const effSubParts = getEffectiveSubParts((building as any) || {});
  const subPartGroups: Record<BuildingSubPartType, THREE.Group> = {
    podium_base: new THREE.Group(),
    main_tower: new THREE.Group(),
    side_wing: new THREE.Group(),
    roof_crown: new THREE.Group()
  };
  for (const pt of ['podium_base', 'main_tower', 'side_wing', 'roof_crown'] as BuildingSubPartType[]) {
    const sg = subPartGroups[pt];
    sg.name = `SubPart_${pt}`;
    sg.userData = {
      partType: pt,
      buildingId: building?.id ?? group.userData?.buildingId,
      partWidth: effSubParts[pt].partWidth,
      partDepth: effSubParts[pt].partDepth,
      partFloors: effSubParts[pt].partFloors
    };
    exteriorShell.add(sg);
  }

  const detailPropsGroup = new THREE.Group();
  detailPropsGroup.name = 'DetailPropsGroup';

  const interiorDetails = new THREE.Group();
  interiorDetails.name = 'InteriorDetails';

  const subsurfaceFoundation = new THREE.Group();
  subsurfaceFoundation.name = 'SubsurfaceFoundation';
  subsurfaceFoundation.visible = false; // Hidden underground by default until lens/section cut active

  const dynamicFurnitureGroup = new THREE.Group();
  dynamicFurnitureGroup.name = 'DynamicFurnitureGroup';
  dynamicFurnitureGroup.visible = true;
  dynamicFurnitureGroup.frustumCulled = false;
  dynamicFurnitureGroup.userData.isDynamic = true;

  const lod2MassingGroup = new THREE.Group();
  lod2MassingGroup.name = 'LOD2MassingGroup';
  lod2MassingGroup.visible = false; // Hidden by default, only shown at distance >= 250m

  for (let tIdx = 0; tIdx < templates.length; tIdx++) {
    const it = templates[tIdx];
    const mesh = new THREE.Mesh(it.geometry, it.material);
    const pt: BuildingSubPartType = it.partType || 'main_tower';
    const isPaintableWall = Boolean(it.paintableWall || it.xrayRole === 'wall');
    const wallSurfaceId = isPaintableWall
      ? (it.wallSurfaceId || `${it.layer || 'ext'}_wall_${pt}_${tIdx}`)
      : undefined;
    mesh.userData = {
      isSharedGeometry: true,
      layerType: it.layer || 'exterior',
      buildingId: building?.id ?? group.userData?.buildingId,
      ...(isPaintableWall ? { paintableWall: true, wallSurfaceId } : {}),
      ...(it.isWindowGlass ? { isWindowGlass: true, isNoCollision: true } : {}),
      ...(it.nightGlassVariant ? { nightGlassVariant: it.nightGlassVariant } : {}),
      ...(it.xrayRole ? { xrayRole: it.xrayRole, surfaceType: it.xrayRole === 'wall' || it.xrayRole === 'floor' ? it.xrayRole : undefined } : {}),
      ...(it.layer === 'exterior' || !it.layer
        ? {
            partType: pt,
            partWidth: effSubParts[pt].partWidth,
            partDepth: effSubParts[pt].partDepth,
            partFloors: effSubParts[pt].partFloors
          }
        : {})
    };

    // Tahap 2 (T2.5): Freeze static matrix for consolidated non-animated meshes
    mesh.matrixAutoUpdate = false;
    mesh.updateMatrix();

    if (it.layer === 'interior') {
      mesh.castShadow = false; // Zero shadow map overdraw for indoor furniture
      mesh.receiveShadow = true;
      interiorDetails.add(mesh);
    } else if (it.layer === 'subsurface') {
      mesh.castShadow = false;
      mesh.receiveShadow = false;
      subsurfaceFoundation.add(mesh);
    } else if (it.layer === 'detail_props') {
      mesh.castShadow = false;
      mesh.receiveShadow = true;
      detailPropsGroup.add(mesh);
    } else if (it.layer === 'lod2_massing') {
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      lod2MassingGroup.add(mesh);
    } else {
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      subPartGroups[pt].add(mesh);
    }
  }

  group.add(exteriorShell);
  group.add(detailPropsGroup);
  group.add(interiorDetails);
  group.add(dynamicFurnitureGroup);
  group.add(subsurfaceFoundation);
  group.add(lod2MassingGroup);

  group.userData.exteriorShell = exteriorShell;
  group.userData.subPartGroups = subPartGroups;
  group.userData.detailPropsGroup = detailPropsGroup;
  group.userData.interiorDetails = interiorDetails;
  group.userData.subsurfaceFoundation = subsurfaceFoundation;
  group.userData.dynamicFurnitureGroup = dynamicFurnitureGroup;
  group.userData.lod2MassingGroup = lod2MassingGroup;
  const bW = building?.width || 10;
  const bL = building?.length || 10;
  const bFl = Math.max(1, building?.floorCount || 1);
  const bFlH = building?.floorHeight || 3.2;
  const bPlinth = building?.plinthHeight ?? 0.35;
  group.userData.constructionDimensions = {
    width: bW,
    length: bL,
    floorCount: bFl,
    floorHeight: bFlH,
    plinthHeight: bPlinth,
    totalHeight: bPlinth + bFl * bFlH + 1.8,
  };
}

/**
 * Builds one of the 10 Nusantara & modern multi-part architectural shells (0..9)
 * directly inside C++20/WASM PrefabArchetypeKernel with baked Contact AO.
 */
export function buildArchetypeShellViaWasm(
  archetypeCode: number,
  width: number,
  depth: number,
  floors: number,
  floorH: number,
  materials?: { wall?: THREE.Material; roof?: THREE.Material; accent?: THREE.Material; glass?: THREE.Material }
): THREE.Group | null {
  const core = WasmCoreBridge.getShared();
  if (!core || typeof core.exports.prefab_arch_build !== 'function') return null;
  const ex = core.exports;
  const totalIdx = ex.prefab_arch_build(archetypeCode, width, depth, floors, floorH);
  const vertCount = ex.prefab_arch_vert_count();
  if (totalIdx <= 0 || vertCount <= 0) return null;

  const views: ArenaBufferViews = {
    posPtr: ex.prefab_arch_positions_ptr(),
    normPtr: ex.prefab_arch_normals_ptr(),
    uvPtr: ex.prefab_arch_uvs_ptr(),
    colPtr: ex.prefab_arch_colors_ptr(),
    idxPtr: ex.prefab_arch_indices_ptr(),
    vertCount,
    indexCount: totalIdx,
  };

  const matLib = MaterialLibrary.getInstance();
  const mats: THREE.Material[] = [
    materials?.wall || matLib.getMaterial('plaster', { color: '#f4f1ea' }),
    materials?.roof || matLib.getMaterial('roof_tile', { color: '#9a3412' }),
    materials?.accent || matLib.getMaterial('wood_slat', { color: '#78350f' }),
    materials?.glass || matLib.getMaterial('glass_window', { color: '#93c5fd' }),
  ];

  const group = new THREE.Group();
  group.name = `PrefabArchetypeWasm_${archetypeCode}`;
  for (let r = 0; r < 4; r++) {
    const start = ex.prefab_arch_range_start(r);
    const count = ex.prefab_arch_range_count(r);
    if (count <= 0) continue;
    const geom = WasmGeometryBridge.extractSubRangeGeometry(core, views, start, count, {
      includeColor: r < 3,
      includeUv: true,
    });
    if (geom) {
      const mesh = new THREE.Mesh(geom, mats[r]);
      mesh.castShadow = r < 3;
      mesh.receiveShadow = true;
      group.add(mesh);
    }
  }
  return group.children.length > 0 ? group : null;
}
