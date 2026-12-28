import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { BuildingInstance, BuildingSubPartDimensions, BuildingSubPartType, RoofType } from './PrefabTypes';
import { MaterialLibrary } from '../materials/MaterialLibrary';
import { freezeStaticHierarchy } from '../core/engine/MatrixOptimizer';
import { InteriorLayoutFactory } from './InteriorLayoutFactory';
import { InteriorMeshBuilder } from './InteriorMeshBuilder';
import { BuildingCatalogRegistry, BuildingCatalogItem } from './BuildingCatalogRegistry';
import { TectonicComponents } from './TectonicComponents';
import { RoofMeshBuilder } from './builders/RoofMeshBuilder';
import { FacadeMeshBuilder } from './builders/FacadeMeshBuilder';
import { RoofEquipmentBuilder } from './builders/RoofEquipmentBuilder';
import { LotContextBuilder } from './builders/LotContextBuilder';
import { BuildingVariantGenerator } from './BuildingVariantGenerator';
import { FirstPersonFurnitureBuilder, FIRST_PERSON_FURNITURE_CATALOG, FIRST_PERSON_MATERIAL_PALETTE } from './FirstPersonFurnitureCatalog';
import { InteriorInteractiveSystem } from './InteriorInteractiveSystem';
import { WasmMeshOps } from '../wasm/WasmMeshOps';
import { WasmCoreBridge } from '../wasm/WasmCoreBridge';
import { WasmGeometryBridge, ArenaBufferViews } from '../wasm/WasmGeometryBridge';
import type { RoadManager } from '../roads/RoadManager';

export interface CachedMeshTemplate {
  geometry: THREE.BufferGeometry;
  material: THREE.Material;
  layer?: 'exterior' | 'detail_props' | 'interior' | 'subsurface' | 'lod2_massing';
  partType?: BuildingSubPartType;
  xrayRole?: string;
  isWindowGlass?: boolean;
  nightGlassVariant?: 'glass_lit' | 'glass_lit_soft' | 'glass_dark';
  paintableWall?: boolean;
  wallSurfaceId?: string;
}

interface CachedBuildingMeta {
  entranceDoorSpec?: { x: number; y: number; z: number; width: number; height: number; wallThickness: number };
  realWindowCutoutsCount: number;
  upperFloorWindowCutouts: Array<{ floor: number; face: string; width: number; height: number; yCenter: number }>;
  windowApertureSpecs?: Array<{
    floor: number;
    face: 'front' | 'back' | 'left' | 'right';
    localPos: [number, number, number];
    outwardNormal: [number, number, number];
    width: number;
    height: number;
  }>;
}

/**
 * High-End Modern Architectural Mesh Builder for Arscity
 * Crafts articulated volumetric massing, PBR textured surfaces,
 * cantilevered volumes, glass railings, sun louvers, and tropical planters.
 *
 * Milestone T3:
 * - Geometry consolidation per material via mergeGeometries
 * - Geometry caching per preset and architectural parameters
 * - Drastically reduces draw calls and GPU memory overhead
 */
export class PrefabMeshBuilder {
  private static materialsCache: Map<string, THREE.Material> = new Map();
  private static geometryCache: Map<string, CachedMeshTemplate[]> = new Map();
  private static geometryMetaCache: Map<string, CachedBuildingMeta> = new Map();

  public static clearCache(): void {
    for (const templates of this.geometryCache.values()) {
      for (const t of templates) {
        t.geometry.dispose();
      }
    }
    this.geometryCache.clear();
    this.geometryMetaCache.clear();
  }

  public static getEffectiveSubParts(
    bld: Partial<BuildingInstance> & { width?: number; length?: number; floorCount?: number }
  ): Record<BuildingSubPartType, BuildingSubPartDimensions> {
    const w = Math.max(4, bld.width || 10);
    const l = Math.max(4, bld.length || 10);
    const fl = Math.max(1, bld.floorCount || 1);
    const overhang = bld.roofOverhang ?? 1.2;
    const custom = bld.subParts || {};

    return {
      main_tower: custom.main_tower
        ? { ...custom.main_tower }
        : { partWidth: w, partDepth: l, partFloors: fl },
      podium_base: custom.podium_base
        ? { ...custom.podium_base }
        : {
            partWidth: Number((w * 1.08).toFixed(2)),
            partDepth: Number((l * 1.08).toFixed(2)),
            partFloors: fl >= 4 ? 2 : 1
          },
      side_wing: custom.side_wing
        ? { ...custom.side_wing }
        : {
            partWidth: Number(Math.max(3.6, w * 0.42).toFixed(2)),
            partDepth: Number(Math.max(4.4, l * 0.72).toFixed(2)),
            partFloors: Math.max(1, fl > 1 ? fl - 1 : 1)
          },
      roof_crown: custom.roof_crown
        ? { ...custom.roof_crown }
        : {
            partWidth: Number((w + overhang * 2).toFixed(2)),
            partDepth: Number((l + overhang * 2).toFixed(2)),
            partFloors: 1
          }
    };
  }

  public static getCacheKey(bld: BuildingInstance): string {
    const sp = bld.subParts
      ? (['main_tower', 'podium_base', 'side_wing', 'roof_crown'] as BuildingSubPartType[])
          .map((k) => {
            const d = bld.subParts?.[k];
            return d ? `${k}:${d.partWidth.toFixed(2)}x${d.partDepth.toFixed(2)}x${d.partFloors}` : '';
          })
          .filter(Boolean)
          .join('|')
      : '';
    return [
      bld.presetKey || 'custom',
      (bld.width || 0).toFixed(2),
      (bld.length || 0).toFixed(2),
      (bld.floorHeight || 3.2).toFixed(2),
      bld.floorCount || 1,
      bld.roofType || 'hip',
      bld.roofMaterial || '',
      bld.roofColor || bld.userData?.roofColor || '',
      bld.wallMaterial || 'plaster',
      bld.wallColor || '',
      bld.hasFrontArcade ? 'arcade1' : 'arcade0',
      sp,
      (bld.apronDepth || 0).toFixed(2),
      (bld.foundationSkirtDepth || 0).toFixed(2)
    ].join('_');
  }

  /**
   * Centralized PBR Material Generator with Rich Architectural Textures
   */
  public static getMaterial(type: string, color?: string): THREE.Material {
    const resolvedType = type === 'stone' ? 'stone_candi' : type;
    const mat = MaterialLibrary.getInstance().getMaterial(resolvedType, { color });
    if (
      resolvedType === 'frame' ||
      resolvedType === 'dark_aluminum' ||
      resolvedType === 'mullion' ||
      resolvedType === 'concrete' ||
      resolvedType === 'concrete_board' ||
      resolvedType === 'plaster' ||
      resolvedType === 'stone_candi' ||
      resolvedType === 'floor_belt'
    ) {
      if ('emissive' in mat && (mat as THREE.MeshStandardMaterial).emissive) {
        (mat as THREE.MeshStandardMaterial).emissive.setHex(0x000000);
        (mat as THREE.MeshStandardMaterial).emissiveIntensity = 0.0;
      }
    }
    return mat;
  }

  /**
   * Consolidates all static child meshes sharing the same material (and sub-part type) into unified geometries.
   * Never merges meshes across different BuildingSubPartType buckets so modular sub-parts remain independently selectable.
   */
  public static optimizeBuildingGroup(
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
  public static partitionAndCustomizeSubParts(rawExterior: THREE.Group, building: BuildingInstance): void {
    rawExterior.updateMatrixWorld(true);
    const rootInv = rawExterior.matrixWorld.clone().invert();
    const eff = this.getEffectiveSubParts(building);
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

    const wallMat = this.getMaterial(building.wallMaterial || 'plaster', building.wallColor || '#f8fafc');
    const beltMat = this.getMaterial('floor_belt', building.wallColor || '#f8fafc');
    const plinthMat = this.getMaterial('stone_plinth', '#475569');
    const glassMat = this.getMaterial('glass');
    const frameMat = this.getMaterial('dark_metal', '#1e293b');
    const roofMat = this.getMaterial(building.roofMaterial || 'clay_tile');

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
          // Stepped rear extension (+ optional flanking front piers keeping doorway unobstructed) inset from ±X walls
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

      // Side-wing roof cap / parapet (inner -X edge stays inside main_tower wall cavity, overhangs +X and ±Z by +0.12m)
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
   * Master Entrypoint: Dispatches to specialized architectural builders
   */
  public static buildBuildingGroup(
    building: BuildingInstance,
    options?: { roadManager?: RoadManager }
  ): THREE.Group {
    const cacheKey = this.getCacheKey(building);
    const group = new THREE.Group();
    group.name = `Building_${building.id}`;
    group.position.copy(building.position);
    group.rotation.y = building.rotationY;
    const itemPre = BuildingCatalogRegistry.getBuilding(building.presetKey);
    const pkLower = (building.presetKey || '').toLowerCase();
    const isOpenWallStructure = Boolean(
      pkLower === 'joglo' ||
      pkLower === 'pendopo_open' ||
      pkLower === 'community_hall' ||
      pkLower === 'gazebo' ||
      pkLower.includes('pendopo') ||
      pkLower.includes('gazebo') ||
      itemPre?.archetype === 'pendopo_open' ||
      building.userData?.isOpenWallStructure ||
      building.userData?.isOpenWall
    );
    group.userData = {
      buildingId: building.id,
      type: 'building',
      ...(isOpenWallStructure ? { isOpenWallStructure: true } : {})
    };

    // Generate interior architectural room layouts (invalidate & rebuild whenever footprint/height/sub-parts/floors change)
    const effSubParts = this.getEffectiveSubParts(building);
    const item = BuildingCatalogRegistry.getBuilding(building.presetKey) ?? itemPre;
    const safeFloorHeight =
      typeof building.floorHeight === 'number' && Number.isFinite(building.floorHeight) && building.floorHeight > 0
        ? building.floorHeight
        : (item?.floorHeight || 3.5);
    const effectiveBuilding: BuildingInstance = {
      ...building,
      floorHeight: safeFloorHeight,
      ...(building.subParts?.main_tower
        ? {
            width: effSubParts.main_tower.partWidth,
            length: effSubParts.main_tower.partDepth,
            floorCount: effSubParts.main_tower.partFloors
          }
        : {})
    };
    const currentFloors = Math.max(1, effectiveBuilding.floorCount || 1);
    const dimsKey = `${effectiveBuilding.presetKey}_${(effectiveBuilding.width || 0).toFixed(2)}_${(effectiveBuilding.length || 0).toFixed(2)}_${safeFloorHeight.toFixed(2)}_${currentFloors}`;
    const existingDimsKey = (building.interiorLayouts?.[0] as any)?._dimsKey;
    if (!building.interiorLayouts || building.interiorLayouts.length !== currentFloors || existingDimsKey !== dimsKey) {
      building.interiorLayouts = InteriorLayoutFactory.getLayoutForBuilding(
        effectiveBuilding.presetKey,
        effectiveBuilding.width,
        effectiveBuilding.length,
        safeFloorHeight,
        currentFloors
      );
      if (building.interiorLayouts.length > 0) {
        (building.interiorLayouts[0] as any)._dimsKey = dimsKey;
      }
    }
    effectiveBuilding.interiorLayouts = building.interiorLayouts;

    // Compute single-source-of-truth interior envelope & StairwellSpec BEFORE exterior/interior construction
    // so the 4-sub-slab stairwell hole, 3D stairs, 3-sided guardrails, and FirstPersonController colliders share 0.000m precision!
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

    const interiorEnv = {
      width: interiorW,
      length: interiorL,
      centerX: interiorCenterX,
      centerZ: interiorCenterZ,
      floorBaseY,
      skipEnclosedInterior,
    };

    const sharedStairwellSpec = skipEnclosedInterior
      ? undefined
      : InteriorMeshBuilder.computeStairwellSpec(
          {
            ...effectiveBuilding,
            width: interiorW,
            length: interiorL,
            subParts: undefined,
          },
          floorBaseY,
          interiorCenterX,
          interiorCenterZ
        );
    if (sharedStairwellSpec) {
      effectiveBuilding.stairwellSpec = sharedStairwellSpec;
      building.stairwellSpec = sharedStairwellSpec;
    }

    if (this.geometryCache.has(cacheKey)) {
      const templates = this.geometryCache.get(cacheKey)!;
      const cachedMeta = this.geometryMetaCache.get(cacheKey);
      this.instantiateFromTemplates(group, templates, building);
      const cachedStairZones = skipEnclosedInterior
        ? []
        : InteriorMeshBuilder.computeStairZones(
            {
              ...effectiveBuilding,
              width: interiorW,
              length: interiorL,
              subParts: undefined,
              stairwellSpec: sharedStairwellSpec,
            },
            floorBaseY
          );
      group.userData.stairZones = cachedStairZones;
      group.userData.stairwellSpec = sharedStairwellSpec;
      group.userData.upperFloorWindowCutouts = cachedMeta?.upperFloorWindowCutouts ?? [];
      group.userData.realWindowCutoutsCount = cachedMeta?.realWindowCutoutsCount ?? 0;
      group.userData.windowApertureSpecs = cachedMeta?.windowApertureSpecs ?? [];
      building.userData = building.userData || {};
      building.userData.stairZones = cachedStairZones;
      building.userData.stairwellSpec = sharedStairwellSpec;
      building.userData.upperFloorWindowCutouts = cachedMeta?.upperFloorWindowCutouts ?? [];
      building.userData.windowApertureSpecs = cachedMeta?.windowApertureSpecs ?? [];
      building.stairZones = cachedStairZones;
      this.attachInteractiveDoors(group, effectiveBuilding, cachedMeta, interiorEnv);
      this.attachPlacedFurniture(group, building);
      this.attachEntrancePavingPath(group, building, options);
      this.attachFoundationSkirt(group, building, effSubParts);
      this.applyWallPaintToGroup(group, building);
      this.freezeStaticBuildingMeshes(group);
      return group;
    }

    // 1. Build raw exterior shell & detail props (respecting main_tower sub-part overrides if set)
    const rawExterior = new THREE.Group();
    rawExterior.userData._activeStairwellSpec = sharedStairwellSpec;
    rawExterior.userData._activeBuildingId = building.id;
    this.currentBuildTopCeilY =
      floorBaseY + Math.max(1, effectiveBuilding.floorCount || 1) * (effectiveBuilding.floorHeight || 3.6);
    const rawDetailProps = new THREE.Group();

    switch (effectiveBuilding.presetKey) {
      case 'skyscraper_office_tower':
        this.buildSkyscraperOfficeTower(rawExterior, effectiveBuilding);
        break;
      case 'skyscraper_green_apartment':
        this.buildSkyscraperGreenApartment(rawExterior, effectiveBuilding);
        break;
      case 'skyscraper_grand_hotel':
        this.buildSkyscraperGrandHotel(rawExterior, effectiveBuilding);
        break;
      case 'skyscraper_mixed_use':
        this.buildSkyscraperMixedUse(rawExterior, effectiveBuilding);
        break;
      case 'house_36':
        this.buildModernHouse36(rawExterior, effectiveBuilding);
        break;
      case 'house_54':
      case 'tropis_villa':
        this.buildModernHouse54(rawExterior, effectiveBuilding);
        break;
      case 'house_2fl':
      case 'modern_villa':
      case 'villa_2fl':
        this.buildModernVilla2Story(rawExterior, effectiveBuilding);
        break;
      case 'joglo':
      case 'pendopo_joglo':
        this.buildNeoVernacularJoglo(rawExterior, effectiveBuilding);
        break;
      case 'cafe_minimalis_kaca':
      case 'cafe_kopi_rasa':
      case 'tropical_cafe':
        this.buildTropicalCafeKopiRasa(rawExterior, effectiveBuilding);
        break;
      case 'resto_mie_gacoan':
      case 'resto_mie_nusantara':
      case 'mie_nusantara':
        this.buildMieNusantaraRestaurant(rawExterior, effectiveBuilding);
        break;
      case 'ruko_3fl':
      case 'ruko_2fl':
        this.buildModernShophouse(rawExterior, effectiveBuilding);
        break;
      case 'minimarket':
        this.buildModernRetail(rawExterior, effectiveBuilding);
        break;
      case 'office_tower':
      case 'office_glass_tower':
      case 'office_4fl':
        this.buildModernOfficeTower(rawExterior, effectiveBuilding);
        break;
      case 'apartment':
        this.buildModernApartment(rawExterior, effectiveBuilding);
        break;
      case 'mosque':
        this.buildModernMosque(rawExterior, effectiveBuilding);
        break;
      case 'school':
        this.buildModernSchool(rawExterior, effectiveBuilding);
        break;
      case 'puskesmas':
        this.buildModernPuskesmas(rawExterior, effectiveBuilding);
        break;
      case 'community_hall':
      case 'modern_civic_hall':
        this.buildModernCommunityHall(rawExterior, effectiveBuilding);
        break;
      default:
        this.buildByArchetype(rawExterior, effectiveBuilding, item);
        break;
    }

    // 1a. Live Facade/Teras Renovation Canopy (Arscity v8.5 Gate 5: Kanopi / Teras Depan)
    if (effectiveBuilding.hasFrontArcade) {
      const canopyW = Math.max(3.0, effectiveBuilding.width * 0.88);
      const canopyDepth = 2.4;
      const canopyPlinthH = effectiveBuilding.plinthHeight ?? 0.35;
      const canopyFlH = effectiveBuilding.floorHeight || 3.4;
      const canopyY = canopyPlinthH + Math.min(3.25, canopyFlH * 0.86);
      const frontZ = effectiveBuilding.length * 0.5;

      const terasGroup = new THREE.Group();
      terasGroup.name = 'RenovationFrontCanopy';

      const canopySlab = TectonicComponents.buildCantileverCanopyWithSoffit(canopyW, canopyDepth, 0.22);
      canopySlab.position.set(0, canopyY, frontZ + canopyDepth * 0.5);
      terasGroup.add(canopySlab);

      // Front terrace paving deck & twin outer support columns (clear of central doorway)
      const deckMat = this.getMaterial('stone_plinth');
      const colMat = this.getMaterial('frame');
      const deckMesh = new THREE.Mesh(
        new THREE.BoxGeometry(canopyW + 0.3, Math.max(0.18, canopyPlinthH * 0.85), canopyDepth + 0.25),
        deckMat
      );
      deckMesh.name = 'RenovationTerasDeck';
      deckMesh.position.set(0, Math.max(0.09, canopyPlinthH * 0.425), frontZ + canopyDepth * 0.5 + 0.12);
      deckMesh.receiveShadow = true;
      terasGroup.add(deckMesh);

      const colH = Math.max(1.8, canopyY - canopyPlinthH);
      const colSpanX = Math.max(1.3, canopyW * 0.46);
      for (const side of [-1, 1] as const) {
        const col = new THREE.Mesh(new THREE.CylinderGeometry(0.09, 0.10, colH, 10), colMat);
        col.name = side === -1 ? 'RenovationCanopyPost_Left' : 'RenovationCanopyPost_Right';
        col.position.set(side * colSpanX, canopyPlinthH + colH * 0.5, frontZ + canopyDepth - 0.18);
        col.castShadow = true;
        terasGroup.add(col);
      }

      rawExterior.add(terasGroup);
    }
    this.currentBuildTopCeilY = undefined;

    // 1b. Scatter realistic architectural rooftop equipment into rawDetailProps (flat roofs only)
    const totalFloors = Math.max(1, effectiveBuilding.floorCount || 1);
    const flHeight = effectiveBuilding.floorHeight || 3.8;
    const roofBaseElev = 0.35 + totalFloors * flHeight;
    const resolvedRoofType = effectiveBuilding.roofType || item?.defaultRoofType || item?.roofStyle || 'flat';
    const isFlatRoof = resolvedRoofType === 'flat' || resolvedRoofType === 'flat_parapet';
    const rooftopEquipY = isFlatRoof ? roofBaseElev + 0.262 : roofBaseElev;
    RoofEquipmentBuilder.scatterRooftopEquipment(
      rawDetailProps,
      effectiveBuilding,
      effectiveBuilding.width,
      effectiveBuilding.length,
      rooftopEquipY,
      resolvedRoofType
    );

    // Foundation skirt is attached post-template instantiation via attachFoundationSkirt()

    // Extract any facade micro-devices from rawExterior into rawDetailProps
    const detailMeshes: THREE.Object3D[] = [];
    rawExterior.traverse((child) => {
      if (child.userData?.isDetailProp) {
        detailMeshes.push(child);
      }
    });
    for (const d of detailMeshes) {
      if (d.parent) d.parent.remove(d);
      rawDetailProps.add(d);
    }

    // Partition rawExterior into modular sub-parts (podium_base, main_tower, side_wing, roof_crown)
    this.partitionAndCustomizeSubParts(rawExterior, building);

    // 2. Build raw interior details (Floors 1..3 full room layouts + synchronized StairwellSpec across ALL floors)
    const rawInterior = new THREE.Group();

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

    // Universal Aesthetic Dressing for ALL enclosed buildings (merged per material -> ~0 extra draw calls):
    // side-wall teak wood slats, floor cornice trims, commercial striped awnings, window planters,
    // outdoor AC units + piping, warm entrance wall sconces, & window-visible pendant lamps + furnishings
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

    // Aggregate entranceDoorSpec & real punched window cutout telemetry across rawExterior + any nested shell groups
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

    const builtMeta: CachedBuildingMeta = {
      entranceDoorSpec: aggEntranceDoorSpec,
      realWindowCutoutsCount: aggRealWindowCutouts,
      upperFloorWindowCutouts: aggUpperFloorWindows,
      windowApertureSpecs: aggWindowApertures,
    };
    group.userData.realWindowCutoutsCount = builtMeta.realWindowCutoutsCount;
    group.userData.upperFloorWindowCutouts = builtMeta.upperFloorWindowCutouts;
    group.userData.windowApertureSpecs = builtMeta.windowApertureSpecs;
    building.userData.upperFloorWindowCutouts = builtMeta.upperFloorWindowCutouts;
    building.userData.windowApertureSpecs = builtMeta.windowApertureSpecs;

    // 3. Subsurface foundation group: 0 polygons underground, 0 GPU draw calls
    const rawSubsurface = new THREE.Group();

    // 4. Build raw LOD2 massing shell (12-20 triangles)
    const rawLOD2 = this.buildLOD2MassingGroup(building);

    // Consolidate geometries per layer (interactive doors marked skipStaticMerge are preserved & mounted live below)
    const extTemplates = this.optimizeBuildingGroup(rawExterior, 'exterior');
    const detailTemplates = this.optimizeBuildingGroup(rawDetailProps, 'detail_props');
    const intTemplates = this.optimizeBuildingGroup(rawInterior, 'interior');
    const subTemplates = this.optimizeBuildingGroup(rawSubsurface, 'subsurface');
    const lod2Templates = this.optimizeBuildingGroup(rawLOD2, 'lod2_massing');
    const allTemplates = [
      ...extTemplates,
      ...detailTemplates,
      ...intTemplates,
      ...subTemplates,
      ...lod2Templates
    ];
    this.geometryCache.set(cacheKey, allTemplates);
    this.geometryMetaCache.set(cacheKey, builtMeta);

    this.instantiateFromTemplates(group, allTemplates, building);
    this.attachInteractiveDoors(group, effectiveBuilding, builtMeta, interiorEnv);
    this.attachPlacedFurniture(group, building);
    this.attachEntrancePavingPath(group, building, options);
    this.attachFoundationSkirt(group, effectiveBuilding, effSubParts);
    this.applyWallPaintToGroup(group, building);
    this.freezeStaticBuildingMeshes(group);
    return group;
  }

  /**
   * Ultra-low-poly bounding massing shell for LOD2 (> 250m distance).
   * Generates a 12-20 triangle bounding shell with baked facade impostor texture,
   * completely replacing exterior shell, equipment, lot context, and interior.
   */
  public static buildLOD2MassingGroup(building: BuildingInstance): THREE.Group {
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
    const roofMat = this.getMaterial(building.roofMaterial || 'clay_tile');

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

  /**
   * Tahap 2 (T2.5): Freezes static meshes in building hierarchy to prevent per-frame CPU matrix recomputation.
   * Keeps animated objects (doors, fans, dynamic furniture, ghost previews) dynamic.
   */
  public static freezeStaticBuildingMeshes(group: THREE.Group): void {
    freezeStaticHierarchy(group);
  }

  public static instantiateFromTemplates(
    group: THREE.Group,
    templates: CachedMeshTemplate[],
    building?: Partial<BuildingInstance>
  ): void {
    const exteriorShell = new THREE.Group();
    exteriorShell.name = 'ExteriorShell';

    const effSubParts = this.getEffectiveSubParts((building as any) || {});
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
   * Gate 3 Item 15: Mounts REAL, LIVE, UNMERGED hinged DoorPivotGroups on EVERY building instance
   * (both main front entrance door inside the SubQuad DoorOpening AND interior room doors),
   * registered with InteriorInteractiveSystem so they swing smoothly 0 deg -> 88 deg in 0.45s
   * on proximity (< 1.8m) or [E] / click interaction and disable collision when open.
   */
  private static sharedDoorGlassMat: THREE.MeshPhysicalMaterial | null = null;

  private static getSharedDoorGlassMat(): THREE.MeshPhysicalMaterial {
    if (!this.sharedDoorGlassMat) {
      this.sharedDoorGlassMat = new THREE.MeshPhysicalMaterial({
        color: 0xd4ecf8,
        transparent: true,
        opacity: 0.28,
        depthWrite: false,
        roughness: 0.08,
        metalness: 0.10,
        side: THREE.DoubleSide,
      });
      this.sharedDoorGlassMat.userData = { isSharedMaterial: true };
    }
    return this.sharedDoorGlassMat;
  }

  public static attachInteractiveDoors(
    group: THREE.Group,
    building: BuildingInstance,
    meta?: CachedBuildingMeta,
    interiorEnv?: { width: number; length: number; centerX: number; centerZ: number; floorBaseY: number; skipEnclosedInterior: boolean }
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

    const woodLeafMat = this.getMaterial('wood_slat', '#8b5e3c');
    const frameMat = this.getMaterial('frame', '#1e293b');
    const handleMat = this.getMaterial('metal', '#cbd5e1');
    const glassMat = this.getSharedDoorGlassMat();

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
  public static applyWallPaintToGroup(group: THREE.Group, building: Partial<BuildingInstance>): void {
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
   * Dynamically attaches user-placed furniture into the building instance group.
   * This is separated from geometry caching and geometry merging so that placed
   * furniture is always rendered immediately, retains its individual userData/materials,
   * supports raycast hovering and deletion, and registers interactive seats.
   */
  /**
   * Attaches an explicit foundation plinth skirt mesh beneath the building.
   * Extends downwards into the terrain so sloped foundations remain sealed down to minCornerY - 0.50m.
   */
  public static attachFoundationSkirt(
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
    const eff = effSubParts || this.getEffectiveSubParts(building);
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
    const foundationSkirt = this.buildFoundationSkirt(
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
      const wingSkirt = this.buildFoundationSkirt(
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
  public static attachEntrancePavingPath(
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

  public static attachPlacedFurniture(group: THREE.Group, building: BuildingInstance | any): void {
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


  /**
   * Builds an automatic foundation skirt (talud batu candi / beton) beneath the building.
   * Extends downwards from the building plinth into the terrain so that even on sloped ground,
   * the building remains firmly grounded without any floating gap.
   */
  public static buildFoundationSkirt(
    width: number,
    length: number,
    depth: number = 1.5,
    materialName: string = 'concrete'
  ): THREE.Mesh {
    return FacadeMeshBuilder.buildFoundationSkirt(width, length, depth, materialName);
  }

  /**
   * Constructs a real hollow architectural perimeter shell (0.25m thickness)
   * with open walk-through portal so cameras (Drone View & Walk Mode) can enter
   * and intermediate floor slabs with stair/atrium void cutouts.
   */
  private static currentBuildTopCeilY: number | undefined = undefined;

  public static buildHollowPerimeterShell(
    group: THREE.Group,
    w: number,
    totalH: number,
    l: number,
    baseY: number,
    wallMat: THREE.Material,
    openPortalFront: boolean = true,
    portalW: number = 3.6,
    portalH: number = 3.6,
    floors: number = 1,
    flH: number = 4.2
  ): void {
    const startIdx = group.children.length;
    FacadeMeshBuilder.buildHollowPerimeterShell(
      group,
      w,
      totalH,
      l,
      baseY,
      wallMat,
      openPortalFront,
      portalW,
      portalH,
      floors,
      flH,
      group.userData?._activeStairwellSpec,
      group.userData?._activeBuildingId,
      this.currentBuildTopCeilY
    );
    const defaultPart: BuildingSubPartType = group.userData?.partType || 'main_tower';
    for (let i = startIdx; i < group.children.length; i++) {
      this.markSubPart(group.children[i], defaultPart);
    }
  }

  // ==========================================================================
  // 1. RUMAH TIPE 36 (Modern Minimalist Tropical House)
  // Open front doorway centered under canopy, flanking windows/louvers, 4-sided windows
  // ==========================================================================
  private static buildModernHouse36(group: THREE.Group, bld: BuildingInstance): void {
    const w = bld.width;
    const l = bld.length;
    const h = bld.floorHeight;

    const wallMat = this.getMaterial(bld.wallMaterial || 'plaster', bld.wallColor || '#f8fafc');
    const plinthMat = this.getMaterial('stone_plinth');
    const frameMat = this.getMaterial('frame');
    const glassMat = this.getMaterial('glass');
    const concreteMat = this.getMaterial('concrete_board');
    const resolvedRoofColor = bld.roofColor || bld.userData?.roofColor;
    const roofMat =
      bld.roofMaterial === 'clay_tile'
        ? this.getMaterial('roof_tile', resolvedRoofColor)
        : this.getMaterial(bld.roofMaterial || 'zinc_roof', resolvedRoofColor);

    const plinthH = 0.4;
    const portalW = Math.min(2.8, Math.max(2.0, w - 2.6));

    // 1. Andesite 3D Stone Relief Base (0.4m plinth) & Front Stone Accent Pillars (clear of doorway jamb & flank window frames)
    this.addStoneReliefBox(group, w + 0.4, plinthH, l + 0.4, 0, plinthH * 0.5, 0, plinthMat, 0.045);
    this.addStoneReliefBox(group, 0.34, h, 0.32, -portalW * 0.5 - 0.25, plinthH + h * 0.5, l * 0.5 + 0.06, plinthMat, 0.04);
    this.addStoneReliefBox(group, 0.34, h, 0.32, portalW * 0.5 + 0.25, plinthH + h * 0.5, l * 0.5 + 0.06, plinthMat, 0.04);

    // 2. Hollow Walkable Shell with 2.8m Open Entrance Portal
    this.buildHollowPerimeterShell(group, w, h, l, plinthH, wallMat, true, portalW, 3.4, 1, h);

    // 3. Cantilevered Entrance Porch Canopy centered cleanly over entrance portal
    const canopy = TectonicComponents.buildCantileverCanopyWithSoffit(portalW + 0.6, 2.0, 0.18);
    canopy.position.set(0, plinthH + 3.05, l * 0.5 + 1.0);
    group.add(canopy);

    // Flanking geometry strictly outside [-portalW * 0.5, +portalW * 0.5]
    const flankSpan = Math.max(0.8, (w - portalW) * 0.5 - 0.3);
    const flankCenter = portalW * 0.5 + flankSpan * 0.5 + 0.15;

    if (flankSpan >= 1.0) {
      const winW = Math.min(2.2, flankSpan - 0.15);
      // Integrated Planter Box tucked under left front punched window
      this.createPlanterBox(group, Math.min(2.0, winW), 0.5, 0.55, -flankCenter, plinthH + 0.25, l * 0.5 + 0.45);
    }

    // 6. Real punched SubQuad see-through windows are constructed across all 4 walls by buildHollowPerimeterShell!

    // 7. Roof following bld.roofType (Joglo / Limasan / Pelana / Dak Tropis)
    const rw = w + 1.4;
    const rl = l + 1.4;
    const roofY = plinthH + h;
    const roofGroup = new THREE.Group();
    if (bld.roofType === 'joglo') {
      RoofMeshBuilder.buildJogloRoof(roofGroup, rw, rl, roofY, roofMat);
    } else if (bld.roofType === 'hip' || bld.roofType === 'limasan') {
      this.buildModernHipRoof(roofGroup, rw, rl, roofY, 1.6, roofMat);
    } else if (bld.roofType === 'flat' || bld.roofType === 'flat_parapet') {
      this.buildModernFlatRoofWithOverhang(roofGroup, rw, rl, roofY, frameMat, concreteMat);
    } else {
      this.buildModernGableRoof(roofGroup, rw, rl, roofY, 1.5, roofMat);
    }
    this.markSubPart(roofGroup, 'roof_crown');
    group.add(roofGroup);

    // 8. Facade Equipment & Indonesian Elements (placed safely on flanks)
    FacadeMeshBuilder.buildSplitACOutdoor(group, w * 0.5, plinthH + 1.1, 0, 1);
    FacadeMeshBuilder.buildDownspoutPipe(group, -w * 0.5 - 0.05, plinthH, plinthH + h, l * 0.5, 1);
    FacadeMeshBuilder.buildElectricMeterPLN(group, flankCenter, plinthH + 1.5, l * 0.5, 1);
    FacadeMeshBuilder.buildExteriorWallSconce(group, -portalW * 0.5 - 0.2, plinthH + 2.45, l * 0.5, 1);
    FacadeMeshBuilder.buildExteriorWallSconce(group, portalW * 0.5 + 0.2, plinthH + 2.45, l * 0.5, 1);
  }

  // ==========================================================================
  // 2. RUMAH TIPE 54 (Modern Tropical Villa 1-Floor)
  // Unobstructed center entrance, flanking glass bays & louvers, side/rear fenestration
  // ==========================================================================
  private static buildModernHouse54(group: THREE.Group, bld: BuildingInstance): void {
    const w = bld.width;
    const l = bld.length;
    const h = bld.floorHeight;

    const wallMat = this.getMaterial(bld.wallMaterial || 'plaster', bld.wallColor || '#ffffff');
    const plinthMat = this.getMaterial('stone_plinth');
    const frameMat = this.getMaterial('frame');
    const glassMat = this.getMaterial('glass');
    const concreteMat = this.getMaterial('concrete_board');
    const resolvedRoofColor54 = bld.roofColor || bld.userData?.roofColor;
    const roofMat =
      bld.roofMaterial === 'clay_tile'
        ? this.getMaterial('roof_tile', resolvedRoofColor54)
        : this.getMaterial(bld.roofMaterial || 'zinc_roof', resolvedRoofColor54);

    const plinthH = 0.4;
    const portalW = Math.min(3.0, Math.max(2.2, w - 3.0));
    this.addStoneReliefBox(group, w + 0.5, plinthH, l + 0.5, 0, plinthH * 0.5, 0, plinthMat, 0.045);
    this.addStoneReliefBox(group, 0.44, h, 0.36, -portalW * 0.5 - 0.32, plinthH + h * 0.5, l * 0.5 + 0.06, plinthMat, 0.04);
    this.addStoneReliefBox(group, 0.44, h, 0.36, portalW * 0.5 + 0.32, plinthH + h * 0.5, l * 0.5 + 0.06, plinthMat, 0.04);

    // 1. Hollow Walkable Shell with 3.0m Open Entrance Portal
    this.buildHollowPerimeterShell(group, w, h, l, plinthH, wallMat, true, portalW, 3.6, 1, h);

    // 2. Centered Lanai Canopy over entrance doorway
    const lanaiCanopy = TectonicComponents.buildCantileverCanopyWithSoffit(Math.min(w * 0.55, portalW + 1.2), 2.3, 0.2);
    lanaiCanopy.position.set(0, plinthH + h * 0.85, l * 0.5 + 1.15);
    group.add(lanaiCanopy);

    // Flanking windows & louver strictly outside entrance portal
    const flankSpan = Math.max(0.9, (w - portalW) * 0.5 - 0.35);
    const flankCenter = portalW * 0.5 + flankSpan * 0.5 + 0.18;

    if (flankSpan >= 1.1) {
      const bayW = Math.min(2.4, flankSpan - 0.15);
      // Tropical planters tucked cleanly beneath front punched windows
      this.createPlanterBox(group, Math.min(2.1, bayW), 0.5, 0.55, -flankCenter, plinthH + 0.25, l * 0.5 + 0.48);
      this.createPlanterBox(group, Math.min(2.0, bayW), 0.5, 0.55, flankCenter, plinthH + 0.25, l * 0.5 + 0.48);
    }

    // 3. Real punched SubQuad see-through windows are already constructed on all 4 facades by buildHollowPerimeterShell!

    // 4. Respect configured roofType (default: Hip Roof with wide tropical eaves)
    const rw = w + 1.8;
    const rl = l + 1.8;
    const roofY = plinthH + h;
    const roofGroup = new THREE.Group();
    if (bld.roofType === 'gable') {
      this.buildModernGableRoof(roofGroup, rw, rl, roofY, 1.7, roofMat);
    } else if (bld.roofType === 'joglo') {
      RoofMeshBuilder.buildJogloRoof(roofGroup, rw, rl, roofY, roofMat);
    } else if (bld.roofType === 'flat' || bld.roofType === 'flat_parapet') {
      this.buildModernFlatRoofWithOverhang(roofGroup, rw, rl, roofY, frameMat, concreteMat);
    } else {
      this.buildModernHipRoof(roofGroup, rw, rl, roofY, 1.8, roofMat);
    }
    this.markSubPart(roofGroup, 'roof_crown');
    group.add(roofGroup);
  }

  // ==========================================================================
  // 3. RUMAH TROPIS 2 LANTAI (Luxury Modern Tropical Villa)
  // Unobstructed ground entry, upper cantilevered glass balcony, 4-sided fenestration
  // ==========================================================================
  private static buildModernVilla2Story(group: THREE.Group, bld: BuildingInstance): void {
    const w = bld.width;
    const l = bld.length;
    const flH = bld.floorHeight;
    const floors = Math.max(2, bld.floorCount || 2);
    const totalH = flH * floors;

    const wallMat = this.getMaterial(bld.wallMaterial || 'plaster', bld.wallColor || '#f8fafc');
    const plinthMat = this.getMaterial('stone_plinth');
    const concreteMat = this.getMaterial('concrete_board');
    const resolvedRoofColor2fl = bld.roofColor || bld.userData?.roofColor;
    const roofMat =
      bld.roofMaterial === 'clay_tile'
        ? this.getMaterial('roof_tile', resolvedRoofColor2fl)
        : this.getMaterial(bld.roofMaterial || 'zinc_roof', resolvedRoofColor2fl);
    const frameMat = this.getMaterial('frame');
    const glassMat = this.getMaterial('glass');

    const plinthH = 0.4;
    const portalW = Math.min(3.2, Math.max(2.4, w - 3.6));
    this.addStoneReliefBox(group, w + 0.6, plinthH, l + 0.6, 0, plinthH * 0.5, 0, plinthMat, 0.05);
    this.addStoneReliefBox(group, 0.46, flH, 0.38, -portalW * 0.5 - 0.34, plinthH + flH * 0.5, l * 0.5 + 0.06, plinthMat, 0.045);
    this.addStoneReliefBox(group, 0.46, flH, 0.38, portalW * 0.5 + 0.34, plinthH + flH * 0.5, l * 0.5 + 0.06, plinthMat, 0.045);

    // 1. Hollow Multi-Level Shell with 3.2m Open Entrance Portal
    this.buildHollowPerimeterShell(group, w, totalH, l, plinthH, wallMat, true, portalW, 3.6, floors, flH);

    // 2. Floor 1 Cantilever Canopy centered cleanly over doorway
    const canopy = TectonicComponents.buildCantileverCanopyWithSoffit(portalW + 1.0, 2.2, 0.18);
    canopy.position.set(0, plinthH + 3.2, l * 0.5 + 1.1);
    group.add(canopy);

    // Floor 1 flanking living/study windows clear of [-portalW*0.5, +portalW*0.5]
    const flankSpan = Math.max(1.0, (w - portalW) * 0.5 - 0.35);
    const flankCenter = portalW * 0.5 + flankSpan * 0.5 + 0.18;
    if (flankSpan >= 1.2) {
      const f1WinW = Math.min(2.6, flankSpan - 0.15);
      this.createPlanterBox(group, Math.min(2.2, f1WinW), 0.45, 0.55, -flankCenter, plinthH + 0.225, l * 0.5 + 0.48);
    }

    // Upper Floors: Glass Balcony + Real punched SubQuad see-through windows constructed on ALL floors by buildHollowPerimeterShell!
    const balcony = TectonicComponents.buildGlassBalconyWithPlanter(w * 0.46, 1.7);
    balcony.position.set(w * 0.22, plinthH + flH, l * 0.5 + 0.85);
    group.add(balcony);

    // Roof honoring bld.roofType (Flat, Hip/Limasan, Gable, or Joglo)
    const roofY = plinthH + totalH;
    const rw = w + 1.8;
    const rl = l + 1.8;
    const roofGroup = new THREE.Group();
    if (bld.roofType === 'hip' || bld.roofType === 'limasan') {
      this.buildModernHipRoof(roofGroup, rw, rl, roofY, 2.0, roofMat);
    } else if (bld.roofType === 'gable') {
      this.buildModernGableRoof(roofGroup, rw, rl, roofY, 1.9, roofMat);
    } else if (bld.roofType === 'joglo') {
      RoofMeshBuilder.buildJogloRoof(roofGroup, rw, rl, roofY, roofMat);
    } else {
      this.buildModernFlatRoofWithOverhang(roofGroup, rw, rl, roofY, roofMat, concreteMat);
    }
    this.markSubPart(roofGroup, 'roof_crown');
    group.add(roofGroup);
  }


  // ==========================================================================
  // 4. JOGLO (Masterpiece Contemporary Neo-Vernacular Joglo Yogyakarta)
  // Stepped Andesite plinth, Soko Guru & Soko Rowo inside true Emper eave,
  // walkable Omah Jero with framed teak entry & timber-framed side/rear windows.
  // ==========================================================================
  private static buildNeoVernacularJoglo(group: THREE.Group, bld: BuildingInstance): void {
    const w = bld.width;
    const l = bld.length;
    const h = bld.floorHeight || 4.8;
    const floors = Math.max(1, bld.floorCount || 1);

    const teakMat = this.getMaterial('wood_slat', '#DEC09A');
    const useJapandiLimestoneWall = !bld.wallColor || bld.wallColor.toLowerCase() === '#78350f';
    const wallMat = this.getMaterial(
      useJapandiLimestoneWall ? 'plaster' : (bld.wallMaterial || 'plaster'),
      useJapandiLimestoneWall ? '#EFECE4' : bld.wallColor
    );
    const plinthMat = this.getMaterial('stone_plinth');
    const resolvedRoofColorJoglo = bld.roofColor || bld.userData?.roofColor;
    const roofTileMat = this.getMaterial(bld.roofMaterial || 'roof_tile', resolvedRoofColorJoglo);
    const frameMat = this.getMaterial('frame');
    const glassMat = this.getMaterial('glass_dark');

    // Polished Natural Stone Plinth (Multi-tier Stepped Elevation with 3D Stone Relief)
    this.addStoneReliefBox(group, w + 1.2, 0.2, l + 1.2, 0, 0.1, 0, plinthMat, 0.045);
    this.addStoneReliefBox(group, w + 0.6, 0.2, l + 0.6, 0, 0.3, 0, plinthMat, 0.045);
    const plinthH = 0.4;

    // Wide 4-Step Polished Stone Stairs leading from ground to front veranda
    const stairsW = Math.min(w * 0.45, 5.6);
    const stairs = TectonicComponents.buildStoneStairs(stairsW, 4, 0.10, 0.35);
    stairs.position.set(0, 0, l * 0.5 + 0.6 + 0.65);
    group.add(stairs);

    // Front Yard Monument ONLY for standalone public/heritage Joglos (keeps residential streets uncluttered)
    const isPublicJoglo =
      bld.category === 'public' ||
      bld.category === 'ibadah_budaya' ||
      bld.id.includes('kepatihan') ||
      bld.id.includes('landmark') ||
      (bld.name || '').toLowerCase().includes('pendopo');
    if (isPublicJoglo && w >= 12) {
      const monument = TectonicComponents.buildJogloMonument();
      monument.scale.setScalar(0.72);
      monument.position.set(-w * 0.36, 0, l * 0.5 + 2.6);
      monument.rotation.y = Math.PI * 0.06;
      group.add(monument);
    }

    // Proportional pavilion eave height (handles 1-3 story variants coherently without floating slab mismatch)
    const pavilionFloors = Math.min(3, floors);
    const eaveH = pavilionFloors === 1 ? h * 0.85 : Math.min(h * pavilionFloors * 0.80, h * 2.1);

    // Walkable Omah Jero (Inner Dalem Sanctuary in rear portion, leaving breezy open Pendopo veranda in front)
    const innerW = Math.max(4.2, w * 0.62);
    const innerL = Math.max(4.0, l * 0.48);
    const omahH = Math.min(eaveH - 0.15, h * 0.92);
    const omahCenterZ = -l * 0.16;

    const omahGroup = new THREE.Group();
    const doorW = Math.min(2.6, Math.max(1.8, innerW * 0.32));
    this.buildHollowPerimeterShell(omahGroup, innerW, omahH, innerL, plinthH, wallMat, true, doorW, Math.min(2.9, omahH - 0.25), 1, omahH);

    // Carved teak flanking windows on Omah Jero front, sides & back
    const omahFlank = Math.max(0.8, (innerW - doorW) * 0.5 - 0.25);
    if (omahFlank >= 1.0) {
      const fWinW = Math.min(1.6, omahFlank - 0.15);
      const fCenter = doorW * 0.5 + omahFlank * 0.5 + 0.12;
      this.createWindowAssembly(omahGroup, fWinW, 1.5, -fCenter, plinthH + 1.65, innerL * 0.5 + 0.02, frameMat, glassMat, false);
      this.createWindowAssembly(omahGroup, fWinW, 1.5, fCenter, plinthH + 1.65, innerL * 0.5 + 0.02, frameMat, glassMat, false);
    }
    const sideOmahWinW = Math.min(1.6, innerL * 0.36);
    this.createWindowAssembly(omahGroup, sideOmahWinW, 1.5, -innerW * 0.5 - 0.01, plinthH + 1.65, 0, frameMat, glassMat, false, false, 'x');
    this.createWindowAssembly(omahGroup, sideOmahWinW, 1.5, innerW * 0.5 + 0.01, plinthH + 1.65, 0, frameMat, glassMat, false, false, 'x');
    this.createWindowAssembly(omahGroup, Math.min(1.8, innerW * 0.3), 1.5, -innerW * 0.24, plinthH + 1.65, -innerL * 0.5 - 0.01, frameMat, glassMat, false, false, 'z');
    this.createWindowAssembly(omahGroup, Math.min(1.8, innerW * 0.3), 1.5, innerW * 0.24, plinthH + 1.65, -innerL * 0.5 - 0.01, frameMat, glassMat, false, false, 'z');

    omahGroup.position.set(0, 0, omahCenterZ);
    group.add(omahGroup);

    // Soko Guru Central Master Columns with Authentic Stepped Umpak (reaching inside Brunjung roof well)
    const sgOffsetW = w * 0.20;
    const sgOffsetL = l * 0.20;
    const sgCoords = [
      [-sgOffsetW, -sgOffsetL],
      [sgOffsetW, -sgOffsetL],
      [-sgOffsetW, sgOffsetL],
      [sgOffsetW, sgOffsetL]
    ];
    const sgColH = Math.max(2.0, eaveH - 0.30 + 0.75);
    for (const [cx, cz] of sgCoords) {
      this.addStoneReliefBox(group, 0.64, 0.16, 0.64, cx, plinthH + 0.08, cz, plinthMat, 0.04);
      this.addStoneReliefBox(group, 0.46, 0.14, 0.46, cx, plinthH + 0.23, cz, plinthMat, 0.035);
      this.addCylinder(group, 0.16, 0.16, sgColH, cx, plinthH + 0.30 + sgColH * 0.5, cz, teakMat);
      const uplight = TectonicComponents.buildColumnUplightGlow(0.24);
      uplight.position.set(cx, plinthH + 0.31, cz);
      group.add(uplight);
    }

    // Perimeter Colonnade (Soko Rowo) safely inset at +-0.43w, +-0.43l inside roof eave perimeter
    const periColH = Math.max(1.8, eaveH - 0.12);
    const pw = w * 0.43;
    const pl = l * 0.43;
    const periCoords = [
      [-pw, -pl], [0, -pl], [pw, -pl],
      [-pw, pl], [0, pl], [pw, pl],
      [-pw, 0], [pw, 0]
    ];
    for (const [cx, cz] of periCoords) {
      this.addStoneReliefBox(group, 0.38, 0.16, 0.38, cx, plinthH + 0.08, cz, plinthMat, 0.035);
      this.addCylinder(group, 0.12, 0.12, periColH, cx, plinthH + 0.16 + periColH * 0.5, cz, teakMat);
      const periUplight = TectonicComponents.buildColumnUplightGlow(0.18);
      periUplight.position.set(cx, plinthH + 0.17, cz);
      group.add(periUplight);
    }

    // Perimeter tie-beams (blandar) linking Soko Rowo tops right under the roof eave
    const beamY = plinthH + eaveH - 0.08;
    this.addBox(group, pw * 2 + 0.24, 0.18, 0.18, 0, beamY, pl, teakMat);
    this.addBox(group, pw * 2 + 0.24, 0.18, 0.18, 0, beamY, -pl, teakMat);
    this.addBox(group, 0.18, 0.18, pl * 2 + 0.24, -pw, beamY, 0, teakMat);
    this.addBox(group, 0.18, 0.18, pl * 2 + 0.24, pw, beamY, 0, teakMat);

    // True Tiered Rectangular Joglo Roof seated directly on perimeter colonnade tie-beams
    const roofBaseY = plinthH + eaveH;
    const rw = w + 2.4;
    const rl = l + 2.4;
    const jogloRoofGroup = new THREE.Group();
    RoofMeshBuilder.buildJogloRoof(jogloRoofGroup, rw, rl, roofBaseY, roofTileMat);
    this.markSubPart(jogloRoofGroup, 'roof_crown');
    group.add(jogloRoofGroup);

    // Nusantara Podium-Tower: When floors > 3, add multi-story rear wing clearly above & behind Joglo
    if (floors > 3) {
      const towerFloors = floors - 2;
      const towerW = w * 0.72;
      const towerL = l * 0.68;
      const towerH = h * towerFloors;
      const towerBaseY = roofBaseY + 1.8;
      const concreteMat = this.getMaterial('concrete');

      this.buildHollowPerimeterShell(group, towerW, towerH, towerL, towerBaseY, concreteMat, false, 3.0, 3.0, towerFloors, h);

      for (let tf = 0; tf < towerFloors; tf++) {
        const tfY = towerBaseY + tf * h;
        const curtain = TectonicComponents.buildMullionCurtainWall(towerW * 0.8, h * 0.7, 4, 2, 0.14, undefined, undefined, tf * 17 + 1);
        curtain.position.set(0, tfY, towerL * 0.5 + 0.04);
        group.add(curtain);
      }

      const crownY = towerBaseY + towerH;
      const crownGroup = new THREE.Group();
      RoofMeshBuilder.buildJogloRoof(crownGroup, towerW + 1.2, towerL + 1.2, crownY, roofTileMat);
      this.markSubPart(crownGroup, 'roof_crown');
      group.add(crownGroup);
    }
  }

  // ==========================================================================
  // TROPICAL CAFE "KOPI & RASA" (Modern 1-Storey Cantilever Cafe)
  // Thin black steel fascia, dense vertical teak louvers, crystal clear glass
  // facade, illuminated 3D canopy sign "KOPI & RASA", barista coffee bar,
  // and warm 2700K pendant ceiling illumination.
  // ==========================================================================
  private static buildTropicalCafeKopiRasa(group: THREE.Group, bld: BuildingInstance): void {
    const w = bld.width;
    const l = bld.length;
    const h = bld.floorHeight || 4.8;

    const blackSteelMat = this.getMaterial('dark_aluminum');
    const teakMat = this.getMaterial('wood_slat');
    const plinthMat = this.getMaterial('stone_plinth');
    const floorWoodMat = this.getMaterial('wood', '#b45309');

    // Crystal Clear High-Transmission Glass (opacity 0.22, roughness 0.05, metalness 0.9) - Pooled
    const ultraGlassMat = MaterialLibrary.getInstance().getPooledStandardMaterial(
      'prefab_ultra_glass_022',
      () =>
        new THREE.MeshStandardMaterial({
          color: 0xe0f2fe,
          transparent: true,
          opacity: 0.22,
          roughness: 0.05,
          metalness: 0.9,
          polygonOffset: true,
          polygonOffsetFactor: -1,
          polygonOffsetUnits: -1
        })
    );

    const plinthH = 0.35;
    this.addBox(group, w + 0.6, plinthH, l + 0.6, 0, plinthH * 0.5, 0, plinthMat);
    // Polished Teak Interior Flooring (inset >= 0.18m per side -> >= 0.36m narrower)
    this.addBox(group, Math.max(0.5, w - 0.36), 0.04, Math.max(0.5, l - 0.36), 0, plinthH + 0.02, 0, floorWoodMat);

    // Rear Solid Wall with wood cladding
    this.addBox(group, w, h, 0.25, 0, plinthH + h * 0.5, -l * 0.5 + 0.125, teakMat);

    // Left & Right Side Walls wrapped in dense vertical teak timber louvers
    const sideLouverL = TectonicComponents.buildTimberLouverScreen(l - 0.6, h, 24, 0, true);
    sideLouverL.rotation.y = Math.PI * 0.5;
    sideLouverL.position.set(-w * 0.5 + 0.1, plinthH, 0);
    group.add(sideLouverL);

    const sideLouverR = TectonicComponents.buildTimberLouverScreen(l - 0.6, h, 24, 0, true);
    sideLouverR.rotation.y = -Math.PI * 0.5;
    sideLouverR.position.set(w * 0.5 - 0.1, plinthH, 0);
    group.add(sideLouverR);

    // Front Facade: High Crystal Clear Panoramic Glass flanking an unobstructed central entrance doorway
    const cafePortalW = Math.min(2.8, Math.max(2.0, w * 0.22));
    group.userData.entranceDoorSpec = {
      x: 0,
      y: plinthH,
      z: l * 0.5 - 0.125,
      width: cafePortalW,
      height: Math.min(h - 0.35, 2.55),
      wallThickness: 0.25,
    };
    const cafeSideW = Math.max(1.0, (w - 0.2 - cafePortalW) * 0.5);
    const cafeSideOff = cafePortalW * 0.5 + cafeSideW * 0.5 + 0.06;
    for (const side of [-1, 1] as const) {
      const fm = TectonicComponents.buildMullionCurtainWall(cafeSideW, h, 2, 2, 0.12, blackSteelMat, ultraGlassMat);
      fm.position.set(side * cafeSideOff, plinthH, l * 0.5);
      group.add(fm);
    }

    // Modern Cantilever Flat Roof with thin black steel fascia
    const roofOverhang = 2.0;
    const rw = w + 1.2;
    const rl = l + roofOverhang;
    const roofY = plinthH + h;
    const canopyMesh = new THREE.Mesh(new THREE.BoxGeometry(rw, 0.18, rl), blackSteelMat);
    canopyMesh.position.set(0, roofY + 0.09, roofOverhang * 0.4);
    canopyMesh.castShadow = true;
    group.add(canopyMesh);

    // Cantilever Canopy Underside Teak Soffit
    const soffit = new THREE.Mesh(new THREE.BoxGeometry(rw - 0.1, 0.03, rl - 0.1), teakMat);
    soffit.position.set(0, roofY - 0.015, roofOverhang * 0.4);
    group.add(soffit);

    // Illuminated 3D Signage on Front Canopy: "KOPI & RASA"
    const cafeSign = TectonicComponents.buildIlluminatedSign('KOPI & RASA', 'ARTISANAL TROPICAL ROASTERY', Math.min(rw * 0.5, 4.2), 0.75, 0.12);
    cafeSign.position.set(0, roofY + 0.42, l * 0.5 + roofOverhang * 0.85);
    group.add(cafeSign);

    // --- FULL INTERIOR VISIBLE FROM OUTSIDE ---
    // Central Barista Coffee Bar Counter
    const barW = Math.min(w * 0.45, 4.6);
    const barCounter = new THREE.Mesh(new THREE.BoxGeometry(barW, 1.05, 1.4), this.getMaterial('wood_slat', '#451a03'));
    barCounter.position.set(0, plinthH + 0.525, 0);
    barCounter.castShadow = true;
    group.add(barCounter);

    // Espresso Machine & Coffee Grinder
    const espressoMat = this.getMaterial('metal', '#cbd5e1');
    const espresso = new THREE.Mesh(new THREE.BoxGeometry(0.85, 0.5, 0.5), espressoMat);
    espresso.position.set(-barW * 0.25, plinthH + 1.3, 0);
    group.add(espresso);

    // Glass Pastry Case
    const pastryCase = new THREE.Mesh(new THREE.BoxGeometry(1.2, 0.45, 0.55), ultraGlassMat);
    pastryCase.position.set(barW * 0.22, plinthH + 1.28, 0);
    group.add(pastryCase);

    // Bar Stools
    for (let s = -barW * 0.35; s <= barW * 0.35; s += 0.7) {
      const stool = new THREE.Mesh(new THREE.CylinderGeometry(0.18, 0.2, 0.72, 12), blackSteelMat);
      stool.position.set(s, plinthH + 0.36, 1.1);
      group.add(stool);
    }

    // Cafe Tables and Chairs (Grid layout)
    const tablePositions = [
      [-w * 0.28, -l * 0.22],
      [-w * 0.28, l * 0.22],
      [w * 0.28, -l * 0.22],
      [w * 0.28, l * 0.22]
    ];
    for (const [tx, tz] of tablePositions) {
      const table = new THREE.Mesh(new THREE.CylinderGeometry(0.55, 0.55, 0.75, 16), teakMat);
      table.position.set(tx, plinthH + 0.375, tz);
      table.castShadow = false;
      group.add(table);

      // 4 Chairs per table
      for (let a = 0; a < 4; a++) {
        const ang = (a / 4) * Math.PI * 2;
        const chair = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.78, 0.42), blackSteelMat);
        chair.position.set(tx + Math.cos(ang) * 0.78, plinthH + 0.39, tz + Math.sin(ang) * 0.78);
        group.add(chair);
      }
    }

    // Warm 2700K Pendant Ceiling Lamps Grid (Pooled)
    const warmBulbMat = this.getMaterial('warm_light');
    for (let px = -w * 0.3; px <= w * 0.3; px += w * 0.3) {
      for (let pz = -l * 0.3; pz <= l * 0.3; pz += l * 0.3) {
        // Pendant shade
        const shade = new THREE.Mesh(new THREE.ConeGeometry(0.25, 0.22, 12), blackSteelMat);
        shade.position.set(px, roofY - 0.4, pz);
        group.add(shade);

        // Glowing bulb
        const bulb = new THREE.Mesh(new THREE.SphereGeometry(0.08, 8, 8), warmBulbMat);
        bulb.position.set(px, roofY - 0.45, pz);
        group.add(bulb);
      }
    }
  }

  // ==========================================================================
  // INDUSTRIAL NOODLE RESTAURANT "MIE NUSANTARA" (Modern 2-Storey Industrial)
  // Exposed black steel I-beam frame, vertical louvers + 2-floor full glass,
  // external steel staircase to 2nd floor balcony with glass railing,
  // rooftop & edge planter boxes with cascading greenery, signage "MIE NUSANTARA"
  // + subtext "BOWLS • NOODLES • CULTURE", and fully illuminated dining halls.
  // ==========================================================================
  private static buildMieNusantaraRestaurant(group: THREE.Group, bld: BuildingInstance): void {
    const w = bld.width;
    const l = bld.length;
    const flH = bld.floorHeight || 4.5;
    const totalH = flH * 2;

    const darkIBeamMat = this.getMaterial('dark_aluminum');
    const teakMat = this.getMaterial('wood_slat');
    const plinthMat = this.getMaterial('stone_plinth');
    const concreteMat = this.getMaterial('concrete', '#94a3b8');
    const floorWoodMat = this.getMaterial('wood', '#78350f');

    const ultraGlassMat = MaterialLibrary.getInstance().getPooledStandardMaterial(
      'prefab_ultra_glass_024',
      () =>
        new THREE.MeshStandardMaterial({
          color: 0xe0f2fe,
          transparent: true,
          opacity: 0.24,
          roughness: 0.08,
          metalness: 0.85,
          polygonOffset: true,
          polygonOffsetFactor: -1,
          polygonOffsetUnits: -1
        })
    );

    const plinthH = 0.35;
    this.addBox(group, w + 0.6, plinthH, l + 0.6, 0, plinthH * 0.5, 0, plinthMat);
    // Floor 1 structural subfloor slab (inset >= 0.36m from exterior perimeter to eliminate z-fighting)
    this.addBox(group, Math.max(0.5, w - 0.36), 0.05, Math.max(0.5, l - 0.36), 0, plinthH - 0.025, 0, concreteMat);
    // Floor 2 structural slab (inset >= 0.36m inside I-beam frame)
    this.addBox(group, Math.max(0.5, w - 0.36), 0.22, Math.max(0.5, l - 0.36), 0, plinthH + flH, 0, concreteMat);

    // 1. Structural Black Steel I-Beam Colonnade Frame (Floor 1 to Roof; keep front entrance center clear!)
    const colSize = 0.28;
    const colsX = [-w * 0.5 + colSize * 0.5, 0, w * 0.5 - colSize * 0.5];
    const colsZ = [-l * 0.5 + colSize * 0.5, 0, l * 0.5 - colSize * 0.5];
    for (const cx of colsX) {
      for (const cz of colsZ) {
        // Leave front entrance portal at (x=0, z=+l/2) 100% unobstructed on Floor 1
        if (Math.abs(cx) < 0.01 && cz > 0) continue;
        const col = new THREE.Mesh(new THREE.BoxGeometry(colSize, totalH, colSize), darkIBeamMat);
        col.position.set(cx, plinthH + totalH * 0.5, cz);
        col.castShadow = true;
        group.add(col);
      }
    }

    // 2. Horizontal Perimeter I-Beams (Floor 1 eave, Floor 2 balcony, Roof)
    const beamY1 = plinthH + flH;
    const beamY2 = plinthH + totalH;
    this.addBox(group, w + 0.2, 0.25, 0.25, 0, beamY1, l * 0.5, darkIBeamMat);
    this.addBox(group, w + 0.2, 0.25, 0.25, 0, beamY2, l * 0.5, darkIBeamMat);
    this.addBox(group, 0.25, 0.25, l + 0.2, -w * 0.5, beamY1, 0, darkIBeamMat);
    this.addBox(group, 0.25, 0.25, l + 0.2, w * 0.5, beamY1, 0, darkIBeamMat);

    // 3. Two-Storey Full-Height Panoramic Glass on Front (Floor 1 splits cleanly around central entrance doorway!)
    const entPortalW = Math.min(3.0, Math.max(2.0, w * 0.22));
    group.userData.entranceDoorSpec = {
      x: 0,
      y: plinthH,
      z: l * 0.5 - 0.125,
      width: entPortalW,
      height: Math.min(flH - 0.35, 2.55),
      wallThickness: 0.25,
    };
    const flankW = Math.max(1.2, (w * 0.92 - entPortalW) * 0.5);
    const flankOffsetX = entPortalW * 0.5 + flankW * 0.5 + 0.08;
    const glassFl1L = TectonicComponents.buildMullionCurtainWall(flankW, flH * 0.9, 2, 2, 0.12, darkIBeamMat, ultraGlassMat);
    glassFl1L.position.set(-flankOffsetX, plinthH, l * 0.5 + 0.02);
    group.add(glassFl1L);

    const glassFl1R = TectonicComponents.buildMullionCurtainWall(flankW, flH * 0.9, 2, 2, 0.12, darkIBeamMat, ultraGlassMat);
    glassFl1R.position.set(flankOffsetX, plinthH, l * 0.5 + 0.02);
    group.add(glassFl1R);

    const glassFl2 = TectonicComponents.buildMullionCurtainWall(w * 0.75, flH * 0.9, 5, 2, 0.12, darkIBeamMat, ultraGlassMat);
    glassFl2.position.set(-w * 0.1, plinthH + flH, l * 0.5 + 0.02);
    group.add(glassFl2);

    // 4. Vertical Teak Louver Sun-Shading Screen on Side Facades (proud outside -w*0.5 face)
    const louverSide = TectonicComponents.buildTimberLouverScreen(l * 0.8, totalH * 0.9, 20, 0, true);
    louverSide.rotation.y = Math.PI * 0.5;
    louverSide.position.set(-w * 0.5 - 0.06, plinthH, 0);
    group.add(louverSide);

    // 5. Floor 2 Balcony with Glass Railing & Black Handrail
    const balcW = w * 0.85;
    const balcD = 1.8;
    const balcony = TectonicComponents.buildGlassBalconyWithPlanter(balcW, balcD);
    balcony.position.set(-w * 0.06, plinthH + flH, l * 0.5 + balcD * 0.5);
    group.add(balcony);

    // 6. External Semi-Open Black Steel Staircase (Rising from Ground to Floor 2 Balcony)
    const stairH = flH;
    const stairRun = 4.8;
    const stairs = TectonicComponents.buildExternalSteelStaircase(stairH, 1.3, stairRun);
    stairs.position.set(w * 0.5 + 0.7, plinthH, l * 0.5 - stairRun * 0.5);
    group.add(stairs);

    // 7. Rooftop & Balcony Edge Planter Boxes with Lush Cascading Greenery (inset cleanly inside roof parapet so never coplanar with edge I-beams)
    const roofPlanterFront = TectonicComponents.buildRooftopPlanterBox(w * 0.85, 0.52, 0.55);
    roofPlanterFront.position.set(0, plinthH + totalH + 0.08, l * 0.5 - 0.32);
    group.add(roofPlanterFront);

    const roofPlanterSide = TectonicComponents.buildRooftopPlanterBox(l * 0.7, 0.52, 0.55);
    roofPlanterSide.rotation.y = Math.PI * 0.5;
    roofPlanterSide.position.set(w * 0.5 - 0.32, plinthH + totalH + 0.08, 0);
    group.add(roofPlanterSide);

    // 8. Architectural Signage on Upper Right Facade: "MIE NUSANTARA" + "BOWLS • NOODLES • CULTURE"
    const noodleSign = TectonicComponents.buildIlluminatedSign(
      'MIE NUSANTARA',
      'BOWLS • NOODLES • CULTURE',
      Math.min(w * 0.55, 4.4),
      1.1,
      0.14
    );
    noodleSign.position.set(w * 0.22, plinthH + totalH - 0.75, l * 0.5 + 0.12);
    group.add(noodleSign);

    // 9. Dining Halls Floor 1 and 2 filled with communal teak tables and warm lighting
    const diningMat = this.getMaterial('wood');
    const benchMat = this.getMaterial('dark_aluminum');

    // Communal Dining Tables on Floor 1
    for (let r = 0; r < 2; r++) {
      const tz = -l * 0.2 + r * 2.8;
      const tbl = new THREE.Mesh(new THREE.BoxGeometry(w * 0.55, 0.75, 1.0), diningMat);
      tbl.position.set(-w * 0.1, plinthH + 0.375, tz);
      tbl.castShadow = false;
      group.add(tbl);

      const b1 = new THREE.Mesh(new THREE.BoxGeometry(w * 0.55, 0.45, 0.32), benchMat);
      b1.position.set(-w * 0.1, plinthH + 0.225, tz - 0.75);
      group.add(b1);
      const b2 = new THREE.Mesh(new THREE.BoxGeometry(w * 0.55, 0.45, 0.32), benchMat);
      b2.position.set(-w * 0.1, plinthH + 0.225, tz + 0.75);
      group.add(b2);
    }

    // Communal Dining Tables on Floor 2
    for (let r = 0; r < 2; r++) {
      const tz = -l * 0.2 + r * 2.8;
      const tbl = new THREE.Mesh(new THREE.BoxGeometry(w * 0.55, 0.75, 1.0), diningMat);
      tbl.position.set(-w * 0.1, plinthH + flH + 0.375, tz);
      tbl.castShadow = false;
      group.add(tbl);

      const b1 = new THREE.Mesh(new THREE.BoxGeometry(w * 0.55, 0.45, 0.32), benchMat);
      b1.position.set(-w * 0.1, plinthH + flH + 0.225, tz - 0.75);
      group.add(b1);
      const b2 = new THREE.Mesh(new THREE.BoxGeometry(w * 0.55, 0.45, 0.32), benchMat);
      b2.position.set(-w * 0.1, plinthH + flH + 0.225, tz + 0.75);
      group.add(b2);
    }

    // Warm 2700K Ceiling Illumination Grids on both floors (Pooled)
    const warmBulbMat = this.getMaterial('warm_light');
    for (let f = 0; f < 2; f++) {
      const ceilY = plinthH + (f + 1) * flH - 0.15;
      for (let px = -w * 0.3; px <= w * 0.2; px += w * 0.25) {
        for (let pz = -l * 0.3; pz <= l * 0.3; pz += l * 0.3) {
          const lightBar = new THREE.Mesh(new THREE.BoxGeometry(0.8, 0.04, 0.12), warmBulbMat);
          lightBar.position.set(px, ceilY, pz);
          group.add(lightBar);
        }
      }
    }

    // Modern Flat Roof with Parapet
    this.buildModernFlatRoofWithOverhang(group, w + 0.8, l + 0.8, plinthH + totalH, darkIBeamMat, concreteMat);
  }

  // ==========================================================================
  // 5. RUKO MODERN 3 LANTAI (Contemporary Urban Shophouse Malioboro Arcade)
  // Ground-floor pedestrian arcade setback (kaki lima), front support colonnade,
  // upper cantilevered volume with sun-shading louvers, and residential balcony
  // ==========================================================================
  private static buildModernShophouse(group: THREE.Group, bld: BuildingInstance): void {
    const w = bld.width;
    const l = bld.length;
    const flH = bld.floorHeight || 4.2;
    const flCount = bld.floorCount || 3;
    const totalH = flH * flCount;
    const arcadeSetback = 2.4; // 2.4m covered walkway arcade (kaki lima)

    const plasterMat = this.getMaterial(bld.wallMaterial || 'plaster', bld.wallColor || '#f1f5f9');
    const concreteMat = this.getMaterial('concrete_board');
    const woodMat = this.getMaterial('wood_slat');
    const plinthMat = this.getMaterial('stone_plinth');
    const frameMat = this.getMaterial('frame');

    // 1. Plinth & Ground Floor Arcade Slab with 3D Stone Relief
    const plinthH = 0.35;
    this.addStoneReliefBox(group, w + 0.4, plinthH, l + 0.4, 0, plinthH * 0.5, 0, plinthMat, 0.045);
    // Arcade walkway floor slab (Walkway paving under arcade, inset strictly inside side walls)
    this.addBox(group, Math.max(0.5, w - 0.52), 0.05, arcadeSetback, 0, plinthH + 0.025, l * 0.5 - arcadeSetback * 0.5, concreteMat);

    // Pedestrian Sidewalk Apron (starts cleanly clear of front plinth/reliefs, distinct Y height from FoundationSkirt)
    const apronL = 4.0;
    const apronZ = l * 0.5 + apronL * 0.5 + 0.26;
    this.addBox(group, w + 0.4, 0.12, apronL, 0, 0.06, apronZ, concreteMat);
    // Tactile yellow guiding tile strip protruding +0.045m proud of 0.12m apron
    this.addBox(group, 0.45, 0.06, apronL, 0, 0.135, apronZ, this.getMaterial('plaster', '#f59e0b'));

    // 2. Hollow Walkable Shell for the 3-story Shophouse with 3.6m wide Open Entrance Portal
    this.buildHollowPerimeterShell(group, w, totalH, l, plinthH, plasterMat, true, 3.6, 3.8, flCount, flH);

    // 3. Ground-Floor Arcade Colonnade (Kolom Batu Alam Penyangga Kaki Lima - strictly clear of central entrance portal!)
    const colD = 0.30;
    const colW = 0.42;
    const colZ = l * 0.5 + 0.05; // core spans [l*0.5 - 0.10, l*0.5 + 0.20], stone reliefs reach +0.24
    const colH = Math.max(2.45, flH - 0.92); // stops cleanly underneath signage fascia band
    this.addStoneReliefBox(group, colW, colH, colD, -w * 0.42, plinthH + colH * 0.5, colZ, plinthMat, 0.036);
    this.addStoneReliefBox(group, colW, colH, colD, w * 0.42, plinthH + colH * 0.5, colZ, plinthMat, 0.036);
    if (w >= 11) {
      const flankColX = Math.min(w * 0.28, Math.max(2.25, w * 0.24));
      this.addStoneReliefBox(group, colW, colH, colD, -flankColX, plinthH + colH * 0.5, colZ, plinthMat, 0.036);
      this.addStoneReliefBox(group, colW, colH, colD, flankColX, plinthH + colH * 0.5, colZ, plinthMat, 0.036);
    }

    // 4. Commercial Mullion Glass Storefront flanking the central arcade entry aisle (leaves walk-through passage clear!)
    const entryAisleW = Math.min(3.6, Math.max(1.8, w * 0.42));
    const vitrineW = Math.max(0.6, (w * 0.88 - entryAisleW) * 0.5);
    if (vitrineW >= 0.8) {
      const vitrineX = entryAisleW * 0.5 + vitrineW * 0.5;
      const storefrontL = TectonicComponents.buildMullionCurtainWall(vitrineW, flH * 0.76, 2, 2, 0.1);
      storefrontL.position.set(-vitrineX, plinthH + flH * 0.08, l * 0.5 - arcadeSetback);
      group.add(storefrontL);
      const storefrontR = TectonicComponents.buildMullionCurtainWall(vitrineW, flH * 0.76, 2, 2, 0.1);
      storefrontR.position.set(vitrineX, plinthH + flH * 0.08, l * 0.5 - arcadeSetback);
      group.add(storefrontR);
    }

    // Commercial Signage Fascia Band above arcade entrance (mounted >= 32mm proud of fascia frame to prevent far-distance Z-fighting & 100% unobstructed)
    const signY = plinthH + flH - 0.48;
    const signW = Math.max(2.4, w * 0.84);
    const signH = 0.76;
    this.addBox(group, w + 0.16, 0.88, 0.46, 0, signY, l * 0.5 + 0.23, frameMat);
    const signMat = this.getMaterial('storefront_sign', String(bld.id || 0));
    const signGeom = new THREE.PlaneGeometry(signW, signH);
    const signMesh = new THREE.Mesh(signGeom, signMat);
    signMesh.position.set(0, signY, l * 0.5 + 0.495);
    signMesh.castShadow = false;
    signMesh.receiveShadow = true;
    group.add(signMesh);
    FacadeMeshBuilder.buildDownspoutPipe(group, -w * 0.5 - 0.05, plinthH, plinthH + totalH, l * 0.5, 1);
    FacadeMeshBuilder.buildSplitACOutdoor(group, w * 0.38, plinthH + flH + 1.2, l * 0.5 + 0.05, 1);
    FacadeMeshBuilder.buildElectricMeterPLN(group, -w * 0.42, plinthH + 1.5, l * 0.5 - arcadeSetback + 0.05, 1);
    FacadeMeshBuilder.buildExteriorWallSconce(group, -w * 0.42, plinthH + colH * 0.52, colZ + colD * 0.5 + 0.05, 1);
    FacadeMeshBuilder.buildExteriorWallSconce(group, w * 0.42, plinthH + colH * 0.52, colZ + colD * 0.5 + 0.05, 1);

    // 4b. Warm evening soffit ceiling light strip under ground-floor arcade walkway (plafon selasar ruko)
    const arcadeSoffitMat = this.getMaterial('warm_light', '#ffd28e');
    this.addBox(
      group,
      Math.max(1.2, w * 0.72),
      0.03,
      Math.min(1.1, arcadeSetback * 0.45),
      0,
      plinthH + flH - 0.04,
      l * 0.5 - arcadeSetback * 0.45,
      arcadeSoffitMat
    );

    // 5. Floor 2+: Real punched SubQuad see-through windows are already constructed by buildHollowPerimeterShell across all floors!
    // Add clean architectural tropical timber louver accent strictly on the center pier (x = 0) between the two Floor 2 windows
    if (flCount >= 2 && w >= 6.0) {
      const centerPierW = Math.min(0.85, Math.max(0.45, w * 0.11));
      const centerLouver = TectonicComponents.buildTimberLouverScreen(centerPierW, flH * 0.62, 5, 22);
      centerLouver.position.set(0, plinthH + flH + flH * 0.18, l * 0.5 + 0.24);
      group.add(centerLouver);
    }

    // 6. Top Upper Floor: Flush Juliet Glass Balcony on Floor 2 (0.38m depth so it never overhangs ground-floor signage) or Full Balcony on Floor 3+
    const topBalconyFloor = Math.max(1, flCount - 1);
    const balcDepth = topBalconyFloor <= 1 ? 0.38 : 1.15;
    const balcony = TectonicComponents.buildGlassBalconyWithPlanter(w * 0.84, balcDepth);
    balcony.position.set(0, plinthH + flH * topBalconyFloor + 0.02, l * 0.5);
    group.add(balcony);

    // Top Floor Overhead Sun-Shading Louver Pergola (cantilevered proud of front facade)
    const pergolaY = plinthH + totalH - 0.15;
    for (let pz = 0.16; pz <= 0.86; pz += 0.32) {
      this.addBox(group, w * 0.8, 0.08, 0.12, 0, pergolaY, l * 0.5 + pz, woodMat);
    }

    // Roof respecting live Renovation roofType (default: Modern Parapet Roof with Crisp Coping)
    const shophouseRoofGroup = new THREE.Group();
    const shophouseRoofY = plinthH + totalH;
    const shophouseRoofMat = this.getMaterial(
      bld.roofMaterial === 'clay_tile' ? 'roof_tile' : bld.roofMaterial || 'roof_tile',
      bld.roofColor || bld.userData?.roofColor
    );
    if (bld.roofType === 'joglo') {
      RoofMeshBuilder.buildJogloRoof(shophouseRoofGroup, w + 1.4, l + 1.4, shophouseRoofY, shophouseRoofMat);
    } else if (bld.roofType === 'limasan' || bld.roofType === 'hip') {
      this.buildModernHipRoof(shophouseRoofGroup, w + 1.4, l + 1.4, shophouseRoofY, 1.8, shophouseRoofMat);
    } else if (bld.roofType === 'gable') {
      this.buildModernGableRoof(shophouseRoofGroup, w + 1.4, l + 1.4, shophouseRoofY, 1.8, shophouseRoofMat);
    } else {
      this.buildModernFlatRoofWithOverhang(shophouseRoofGroup, w + 0.4, l + 0.4, shophouseRoofY, frameMat, concreteMat);
    }
    this.markSubPart(shophouseRoofGroup, 'roof_crown');
    group.add(shophouseRoofGroup);

    // Rooftop AC Condenser unit and Solar PV frame (flat parapet roofs only)
    const roofY = plinthH + totalH;
    if (!bld.roofType || bld.roofType === 'flat' || bld.roofType === 'flat_parapet') {
      this.addBox(group, 1.2, 0.8, 0.6, -w * 0.25, roofY + 0.4, -l * 0.2, frameMat);
      this.addBox(group, 2.4, 0.08, 1.6, w * 0.15, roofY + 0.45, -l * 0.15, this.getMaterial('plaster', '#0284c7'));
    }
  }

  // ==========================================================================
  // 6. MINIMARKET LINGKUNGAN (Modern Architectural Retail Store)
  // Full-width glass curtain wall, dark composite fascia, illuminated canopy
  // ==========================================================================
  private static buildModernRetail(group: THREE.Group, bld: BuildingInstance): void {
    const w = bld.width;
    const l = bld.length;
    const h = bld.floorHeight || 4.8;
    const plinthH = 0.35;

    const plasterMat = this.getMaterial(bld.wallMaterial || 'plaster', bld.wallColor || '#e2e8f0');
    const frameMat = this.getMaterial('frame');
    const woodMat = this.getMaterial('wood_slat');
    const concreteMat = this.getMaterial('concrete_board');

    // Base Plinth
    this.addBox(group, w + 0.5, plinthH, l + 0.5, 0, plinthH * 0.5, 0, concreteMat);

    // Hollow Walkable Shell with 4.0m Open Entrance Portal
    this.buildHollowPerimeterShell(group, w, h, l, plinthH, plasterMat, true, 4.0, 4.0, 1, h);

    // Flanking Storefront Curtain Wall Glass (kept strictly outside the 4.0m open entrance portal)
    const retailFlankW = Math.max(0.8, (w * 0.92 - 4.2) * 0.5);
    if (retailFlankW >= 0.85) {
      for (const side of [-1, 1] as const) {
        const cw = TectonicComponents.buildMullionCurtainWall(retailFlankW, h * 0.75, 2, 2, 0.1);
        cw.position.set(side * (2.1 + retailFlankW * 0.5), plinthH + h * 0.12, l * 0.5 + 0.02);
        group.add(cw);
      }
    }

    // Modern Architectural Fascia Band (Anthracite with warm teak accent stripe)
    this.addBox(group, w + 0.8, 1.1, 0.4, 0, plinthH + h + 0.2, l * 0.5 + 0.2, frameMat);
    this.addBox(group, w + 0.85, 0.22, 0.42, 0, plinthH + h - 0.25, l * 0.5 + 0.21, woodMat);

    // Cantilevered Glass Entry Canopy with Warm Wood Soffit
    const canopy = TectonicComponents.buildCantileverCanopyWithSoffit(4.8, 2.5, 0.2);
    canopy.position.set(0, plinthH + 3.4, l * 0.5 + 1.25);
    group.add(canopy);

    // Modern Signage Totem in front
    const totem = TectonicComponents.buildModernSignageTotem('MINIMARKET', Math.min(2.0, w * 0.4), 4.5);
    totem.position.set(w * 0.42, 0, l * 0.5 + 3.2);
    group.add(totem);

    // Roof respecting live Renovation roofType (default: parapet flat roof)
    const retailRoofGroup = new THREE.Group();
    const retailRoofY = plinthH + h + 0.6;
    const retailRoofMat = this.getMaterial(
      bld.roofMaterial === 'clay_tile' ? 'roof_tile' : bld.roofMaterial || 'roof_tile',
      bld.roofColor || bld.userData?.roofColor
    );
    if (bld.roofType === 'joglo') {
      RoofMeshBuilder.buildJogloRoof(retailRoofGroup, w + 1.4, l + 1.4, retailRoofY, retailRoofMat);
    } else if (bld.roofType === 'limasan' || bld.roofType === 'hip') {
      this.buildModernHipRoof(retailRoofGroup, w + 1.4, l + 1.4, retailRoofY, 1.7, retailRoofMat);
    } else if (bld.roofType === 'gable') {
      this.buildModernGableRoof(retailRoofGroup, w + 1.4, l + 1.4, retailRoofY, 1.6, retailRoofMat);
    } else {
      this.buildModernFlatRoofWithOverhang(retailRoofGroup, w + 0.4, l + 0.4, retailRoofY, frameMat, concreteMat);
    }
    this.markSubPart(retailRoofGroup, 'roof_crown');
    group.add(retailRoofGroup);
  }

  // ==========================================================================
  // 7. GEDUNG KANTOR MODERN (High-End Architectural Glass & Steel Tower)
  // Horizontal ribbon curtain walls, composite spandrels, rooftop terrace pergola
  // ==========================================================================
  private static buildModernOfficeTower(group: THREE.Group, bld: BuildingInstance): void {
    const w = bld.width;
    const l = bld.length;
    const flH = bld.floorHeight || 4.8;
    const flCount = bld.floorCount || 5;
    const totalH = flH * flCount;
    const plinthH = 0.4;

    const concreteMat = this.getMaterial('concrete_board');
    const frameMat = this.getMaterial('frame');
    const glassRailMat = this.getMaterial('glass_balustrade');

    this.addBox(group, w + 0.8, plinthH, l + 0.8, 0, plinthH * 0.5, 0, concreteMat);

    // Hollow Walkable Shell with 4.5m wide Double-Height Open Entrance Portal
    this.buildHollowPerimeterShell(group, w, totalH, l, plinthH, concreteMat, true, 4.5, 4.5, flCount, flH);

    // Core Solid Shaft (Elevator & service spine at rear)
    this.addBox(group, w * 0.35, totalH, l * 0.25, 0, plinthH + totalH * 0.5, -l * 0.32, concreteMat);

    // Full Mullion Curtain Wall ribbons per floor on front and back (Floor 0 splits cleanly around the 4.5m lobby portal)
    for (let f = 0; f < flCount; f++) {
      const flY = plinthH + f * flH;
      const winH = flH * 0.72;

      if (f === 0) {
        const lobbyFlankW = Math.max(0.9, (w * 0.92 - 4.7) * 0.5);
        if (lobbyFlankW >= 0.95) {
          for (const side of [-1, 1] as const) {
            const fw = TectonicComponents.buildMullionCurtainWall(lobbyFlankW, winH, 2, 2, 0.08, undefined, undefined, f * 17 + (side > 0 ? 3 : 1));
            fw.position.set(side * (2.35 + lobbyFlankW * 0.5), flY + flH * 0.15, l * 0.5 + 0.02);
            group.add(fw);
          }
        }
      } else {
        const frontWall = TectonicComponents.buildMullionCurtainWall(w * 0.88, winH, 4, 2, 0.08, undefined, undefined, f * 17 + 1);
        frontWall.position.set(0, flY + flH * 0.15, l * 0.5 + 0.02);
        group.add(frontWall);
      }

      const backWall = TectonicComponents.buildMullionCurtainWall(w * 0.88, winH, 4, 2, 0.08, undefined, undefined, f * 17 + 7);
      backWall.position.set(0, flY + flH * 0.15, -l * 0.5 - 0.02);
      backWall.rotation.y = Math.PI;
      group.add(backWall);

      // Facade Fin accent
      const fin = TectonicComponents.buildFacadeFin(0.12, flH * 0.9, 0.6);
      fin.position.set(-w * 0.45, flY + flH * 0.5, l * 0.5 + 0.3);
      group.add(fin);
    }

    // Double-Height Grand Entrance Canopy with Warm Wood Soffit
    const canopyW = w * 0.6;
    const canopy = TectonicComponents.buildCantileverCanopyWithSoffit(canopyW, 3.4, 0.25);
    canopy.position.set(0, plinthH + 4.2, l * 0.5 + 1.7);
    group.add(canopy);

    // Rooftop Executive Terrace with Metal Pergola & Planters (0.06m proud drip edge clears wall faces)
    const roofBaseY = plinthH + totalH;
    this.addBox(group, w + 0.12, 0.35, l + 0.12, 0, roofBaseY + 0.175, 0, concreteMat);
    // Perimeter glass parapet
    this.addBox(group, w, 1.1, 0.04, 0, roofBaseY + 0.9, l * 0.5 - 0.05, glassRailMat);
    this.addBox(group, w, 1.1, 0.04, 0, roofBaseY + 0.9, -l * 0.5 + 0.05, glassRailMat);

    // Architectural Pergola on roof
    for (let p = -w * 0.3; p <= w * 0.3; p += 1.4) {
      this.addBox(group, 0.12, 0.18, l * 0.55, p, roofBaseY + 2.6, 0, frameMat);
    }
  }

  // ==========================================================================
  // SKYSCRAPERS (Up to 18 Floors High-Rise Architecture)
  // ==========================================================================

  /**
   * 1. Menara Perkantoran Kaca Nusantara (18 Lantai)
   * Podium lobi 3 lantai + menara curtain wall kaca ber-sirip peneduh matahari + mahkota atap & helipad
   */
  private static buildSkyscraperOfficeTower(group: THREE.Group, bld: BuildingInstance): void {
    const w = bld.width;
    const l = bld.length;
    const flH = bld.floorHeight || 3.8;
    const floors = Math.max(3, bld.floorCount || 18);

    const darkMat = this.getMaterial('concrete', '#0f172a');
    const concreteMat = this.getMaterial('concrete', '#334155');
    const frameMat = this.getMaterial('frame');
    const plinthMat = this.getMaterial('stone_plinth');
    const goldMat = this.getMaterial('brand_gold');
    const whiteMat = this.getMaterial('plaster', '#f8fafc');

    const plinthH = 0.4;
    this.addBox(group, w + 0.8, plinthH, l + 0.8, 0, plinthH * 0.5, 0, plinthMat);

    // 1. Grand 3-Floor Podium Lobby with 5.0m Open Portal
    const podiumFloors = Math.min(3, Math.max(1, Math.floor(floors * 0.2)));
    const podiumH = flH * podiumFloors;
    this.buildHollowPerimeterShell(group, w, podiumH, l, plinthH, darkMat, true, 5.0, 4.5, podiumFloors, flH);

    // Grand Entrance Cantilever Canopy with Soffit
    const canopy = TectonicComponents.buildCantileverCanopyWithSoffit(w * 0.6, 3.8, 0.3);
    canopy.position.set(0, plinthH + 4.2, l * 0.5 + 1.9);
    group.add(canopy);

    // 2. Tower Body with 0.8m Setback and Curtain Wall
    const towerFloors = floors - podiumFloors;
    if (towerFloors > 0) {
      const setback = 0.8;
      const towerW = Math.max(8, w - setback * 2);
      const towerL = Math.max(8, l - setback * 2);
      const towerH = flH * towerFloors;
      const towerBaseY = plinthH + podiumH;

      this.buildHollowPerimeterShell(group, towerW, towerH, towerL, towerBaseY, concreteMat, false, 3.0, 3.0, towerFloors, flH);

      // Ribbon Curtain Walls & Sun Louvers on facades
      for (let tf = 0; tf < towerFloors; tf++) {
        const tfY = towerBaseY + tf * flH;
        const curtainFront = TectonicComponents.buildMullionCurtainWall(towerW * 0.85, flH * 0.75, 6, 2, 0.14, undefined, undefined, tf * 17 + 1);
        curtainFront.position.set(0, tfY, towerL * 0.5 + 0.04);
        group.add(curtainFront);

        const curtainRear = TectonicComponents.buildMullionCurtainWall(towerW * 0.85, flH * 0.75, 6, 2, 0.14, undefined, undefined, tf * 17 + 7);
        curtainRear.position.set(0, tfY, -towerL * 0.5 - 0.04);
        curtainRear.rotation.y = Math.PI;
        group.add(curtainRear);

        // Vertical Sun Shading Fins (every 2 floors)
        if (tf % 2 === 0) {
          const finCount = 5;
          const finSpacing = towerW / (finCount + 1);
          for (let f = 1; f <= finCount; f++) {
            const fx = -towerW * 0.5 + f * finSpacing;
            this.addBox(group, 0.08, flH * 0.85, 0.45, fx, tfY + flH * 0.425, towerL * 0.5 + 0.27, goldMat);
            this.addBox(group, 0.08, flH * 0.85, 0.45, fx, tfY + flH * 0.425, -towerL * 0.5 - 0.27, goldMat);
          }
        }
      }

      // 3. Roof Crown Penthouse & Helipad
      const roofY = towerBaseY + towerH;
      this.buildModernFlatRoofWithOverhang(group, towerW + 0.6, towerL + 0.6, roofY, frameMat, darkMat);

      // Elevator Penthouse Core
      const pentW = towerW * 0.35;
      const pentL = towerL * 0.35;
      const pentH = 3.6;
      this.addBox(group, pentW, pentH, pentL, 0, roofY + pentH * 0.5, 0, darkMat);

      // Helipad Landing Platform
      const heliSize = Math.min(towerW * 0.6, 14.0);
      const heliBase = new THREE.Mesh(new THREE.CylinderGeometry(heliSize * 0.5, heliSize * 0.5, 0.25, 32), concreteMat);
      heliBase.position.set(0, roofY + 0.15, 0);
      group.add(heliBase);

      // Helipad Ring & "H" Marking
      const heliRing = new THREE.Mesh(new THREE.RingGeometry(heliSize * 0.42, heliSize * 0.46, 32), whiteMat);
      heliRing.rotation.x = -Math.PI * 0.5;
      heliRing.position.set(0, roofY + 0.29, 0);
      group.add(heliRing);

      this.addBox(group, 0.4, 0.02, 3.2, -1.2, roofY + 0.29, 0, whiteMat);
      this.addBox(group, 0.4, 0.02, 3.2, 1.2, roofY + 0.29, 0, whiteMat);
      this.addBox(group, 2.0, 0.02, 0.4, 0, roofY + 0.29, 0, whiteMat);

      // Perimeter safety beacons
      const beaconMat = this.getMaterial('warm_light');
      for (let b = 0; b < 8; b++) {
        const ang = (b / 8) * Math.PI * 2;
        const bx = Math.cos(ang) * (heliSize * 0.46);
        const bz = Math.sin(ang) * (heliSize * 0.46);
        this.addBox(group, 0.15, 0.25, 0.15, bx, roofY + 0.35, bz, beaconMat);
      }
    }
  }

  /**
   * 2. Apartemen Menara Hijau Tropis (18 Lantai)
   * Menara hunian vertikal dengan balkon tanaman gantung dan sky terrace hijau di setiap kelipatan 3 lantai
   */
  private static buildSkyscraperGreenApartment(group: THREE.Group, bld: BuildingInstance): void {
    const w = bld.width;
    const l = bld.length;
    const flH = bld.floorHeight || 3.4;
    const floors = Math.max(3, bld.floorCount || 16);

    const whiteMat = this.getMaterial('plaster', '#f8fafc');
    const woodMat = this.getMaterial('wood_slat', '#78350f');
    const frameMat = this.getMaterial('frame');
    const plinthMat = this.getMaterial('stone_plinth');
    const foliageMat = this.getMaterial('foliage');

    const plinthH = 0.4;
    this.addBox(group, w + 0.8, plinthH, l + 0.8, 0, plinthH * 0.5, 0, plinthMat);

    // 2-Floor Podium with Open Portal
    const podiumFloors = 2;
    const podiumH = flH * podiumFloors;
    this.buildHollowPerimeterShell(group, w, podiumH, l, plinthH, whiteMat, true, 4.2, 4.0, podiumFloors, flH);

    const canopy = TectonicComponents.buildCantileverCanopyWithSoffit(w * 0.5, 3.0, 0.25);
    canopy.position.set(0, plinthH + 3.8, l * 0.5 + 1.5);
    group.add(canopy);

    // Residential Tower
    const towerFloors = floors - podiumFloors;
    if (towerFloors > 0) {
      const setback = 0.8;
      const towerW = Math.max(8, w - setback * 2);
      const towerL = Math.max(8, l - setback * 2);
      const towerH = flH * towerFloors;
      const towerBaseY = plinthH + podiumH;

      this.buildHollowPerimeterShell(group, towerW, towerH, towerL, towerBaseY, whiteMat, false, 3.0, 3.0, towerFloors, flH);

      for (let tf = 0; tf < towerFloors; tf++) {
        const tfY = towerBaseY + tf * flH;
        const isSkyTerrace = (tf + 1) % 3 === 0;
        const balcDepth = isSkyTerrace ? 2.4 : 1.4;
        const balcW = towerW * 0.75;

        const balc = TectonicComponents.buildGlassBalconyWithPlanter(balcW, balcDepth);
        balc.position.set(0, tfY, towerL * 0.5 + balcDepth * 0.5);
        group.add(balc);

        if (isSkyTerrace) {
          const planterBox = new THREE.Mesh(new THREE.BoxGeometry(balcW * 0.9, 0.6, 0.6), woodMat);
          planterBox.position.set(0, tfY + 0.3, towerL * 0.5 + balcDepth * 0.8);
          group.add(planterBox);

          const shrub = new THREE.Mesh(new THREE.BoxGeometry(balcW * 0.85, 0.7, 0.5), foliageMat);
          shrub.position.set(0, tfY + 0.8, towerL * 0.5 + balcDepth * 0.8);
          group.add(shrub);
        }
      }

      // Rooftop Penthouse & Garden Terrace
      const roofY = towerBaseY + towerH;
      this.buildModernFlatRoofWithOverhang(group, towerW + 0.6, towerL + 0.6, roofY, frameMat, whiteMat);

      const coreW = towerW * 0.35;
      const coreL = towerL * 0.35;
      this.addBox(group, coreW, 3.2, coreL, 0, roofY + 1.6, 0, whiteMat);

      const pergola = TectonicComponents.buildTimberLouverScreen(towerW * 0.4, 2.8, 6, 0.15);
      pergola.position.set(towerW * 0.25, roofY, 0);
      group.add(pergola);
    }
  }

  /**
   * 3. Menara Hotel & Konvensi Bintang 5 (18 Lantai)
   * Podium drop-off pendopo modern dengan menara kamar panorama dan fasilitas konvensi internasional
   */
  private static buildSkyscraperGrandHotel(group: THREE.Group, bld: BuildingInstance): void {
    const w = bld.width;
    const l = bld.length;
    const flH = bld.floorHeight || 3.6;
    const floors = Math.max(3, bld.floorCount || 15);

    const ivoryMat = this.getMaterial('plaster', '#ffffff');
    const darkWoodMat = this.getMaterial('wood_slat', '#451a03');
    const frameMat = this.getMaterial('frame');
    const plinthMat = this.getMaterial('stone_plinth');
    const waterMat = this.getMaterial('water');
    const goldMat = this.getMaterial('brand_gold');

    const plinthH = 0.4;
    this.addBox(group, w + 0.8, plinthH, l + 0.8, 0, plinthH * 0.5, 0, plinthMat);

    // Grand Modern Pendopo Drop-off Podium
    const podiumFloors = 2;
    const podiumH = flH * podiumFloors;
    this.buildHollowPerimeterShell(group, w, podiumH, l, plinthH, ivoryMat, true, 5.5, 4.5, podiumFloors, flH);

    const canopy = TectonicComponents.buildCantileverCanopyWithSoffit(w * 0.65, 4.5, 0.35);
    canopy.position.set(0, plinthH + 4.5, l * 0.5 + 2.2);
    group.add(canopy);

    for (let c = -1; c <= 1; c += 2) {
      this.addBox(group, 0.5, 0.2, 0.5, c * (w * 0.25), plinthH + 0.1, l * 0.5 + 4.0, plinthMat);
      this.addCylinder(group, 0.2, 0.2, 4.2, c * (w * 0.25), plinthH + 2.3, l * 0.5 + 4.0, darkWoodMat);
    }

    // Panoramic Tower
    const towerFloors = floors - podiumFloors;
    if (towerFloors > 0) {
      const setback = 0.8;
      const towerW = Math.max(8, w - setback * 2);
      const towerL = Math.max(8, l - setback * 2);
      const towerH = flH * towerFloors;
      const towerBaseY = plinthH + podiumH;

      this.buildHollowPerimeterShell(group, towerW, towerH, towerL, towerBaseY, ivoryMat, false, 3.0, 3.0, towerFloors, flH);

      for (let tf = 0; tf < towerFloors; tf++) {
        const tfY = towerBaseY + tf * flH;
        const balcFront = TectonicComponents.buildGlassBalconyWithPlanter(towerW * 0.8, 1.2);
        balcFront.position.set(0, tfY, towerL * 0.5 + 0.6);
        group.add(balcFront);

        const balcRear = TectonicComponents.buildGlassBalconyWithPlanter(towerW * 0.8, 1.2);
        balcRear.position.set(0, tfY, -towerL * 0.5 - 0.6);
        balcRear.rotation.y = Math.PI;
        group.add(balcRear);
      }

      // Rooftop Crown with Infinity Pool Lounge
      const roofY = towerBaseY + towerH;
      this.buildModernFlatRoofWithOverhang(group, towerW + 0.8, towerL + 0.8, roofY, frameMat, ivoryMat);

      const poolW = towerW * 0.45;
      const poolL = towerL * 0.35;
      this.addBox(group, poolW, 0.5, poolL, -towerW * 0.2, roofY + 0.25, 0, plinthMat);
      const poolWater = new THREE.Mesh(new THREE.BoxGeometry(poolW - 0.2, 0.05, poolL - 0.2), waterMat);
      poolWater.position.set(-towerW * 0.2, roofY + 0.48, 0);
      group.add(poolWater);

      const pentW = towerW * 0.3;
      const pentL = towerL * 0.3;
      this.addBox(group, pentW, 3.4, pentL, towerW * 0.25, roofY + 1.7, 0, ivoryMat);
      this.addBox(group, towerW * 0.85, 0.15, towerL * 0.85, 0, roofY + 3.4, 0, goldMat);
    }
  }

  /**
   * 4. Menara Terpadu Ritel & Kantor (18 Lantai)
   * Lantai 1-4 atrium mall perbelanjaan terpadu dan lantai 5-18 menara perkantoran modern
   */
  private static buildSkyscraperMixedUse(group: THREE.Group, bld: BuildingInstance): void {
    const w = bld.width;
    const l = bld.length;
    const flH = bld.floorHeight || 4.0;
    const floors = Math.max(4, bld.floorCount || 18);

    const darkMat = this.getMaterial('concrete', '#0f172a');
    const lightMat = this.getMaterial('concrete', '#e2e8f0');
    const frameMat = this.getMaterial('frame');
    const plinthMat = this.getMaterial('stone_plinth');

    const plinthH = 0.4;
    this.addBox(group, w + 0.8, plinthH, l + 0.8, 0, plinthH * 0.5, 0, plinthMat);

    // Floors 1-4: Grand Mall Atrium Podium with Retail Vitrines
    const podiumFloors = Math.min(4, Math.max(2, Math.floor(floors * 0.25)));
    const podiumH = flH * podiumFloors;
    this.buildHollowPerimeterShell(group, w, podiumH, l, plinthH, darkMat, true, 6.0, 4.8, podiumFloors, flH);

    const canopy = TectonicComponents.buildCantileverCanopyWithSoffit(w * 0.65, 4.0, 0.35);
    canopy.position.set(0, plinthH + 4.8, l * 0.5 + 2.0);
    group.add(canopy);

    for (let pf = 1; pf < podiumFloors; pf++) {
      const pfY = plinthH + pf * flH;
      const vitrine = TectonicComponents.buildMullionCurtainWall(w * 0.8, flH * 0.8, 8, 2, 0.14, undefined, undefined, pf * 17 + 3);
      vitrine.position.set(0, pfY, l * 0.5 + 0.05);
      group.add(vitrine);
    }

    // Floors 5-18: Sleek Commercial Office Tower
    const towerFloors = floors - podiumFloors;
    if (towerFloors > 0) {
      const setback = 1.0;
      const towerW = Math.max(8, w - setback * 2);
      const towerL = Math.max(8, l - setback * 2);
      const towerH = flH * towerFloors;
      const towerBaseY = plinthH + podiumH;

      this.buildHollowPerimeterShell(group, towerW, towerH, towerL, towerBaseY, lightMat, false, 3.0, 3.0, towerFloors, flH);

      for (let tf = 0; tf < towerFloors; tf++) {
        const tfY = towerBaseY + tf * flH;
        const curtain = TectonicComponents.buildMullionCurtainWall(towerW * 0.85, flH * 0.72, 6, 2, 0.14, undefined, undefined, tf * 17 + 1);
        curtain.position.set(0, tfY, towerL * 0.5 + 0.05);
        group.add(curtain);

        const curtainRear = TectonicComponents.buildMullionCurtainWall(towerW * 0.85, flH * 0.72, 6, 2, 0.14, undefined, undefined, tf * 17 + 7);
        curtainRear.position.set(0, tfY, -towerL * 0.5 - 0.05);
        curtainRear.rotation.y = Math.PI;
        group.add(curtainRear);
      }

      const roofY = towerBaseY + towerH;
      this.buildModernFlatRoofWithOverhang(group, towerW + 0.8, towerL + 0.8, roofY, frameMat, darkMat);

      const coreW = towerW * 0.35;
      const coreL = towerL * 0.35;
      this.addBox(group, coreW, 3.8, coreL, 0, roofY + 1.9, 0, darkMat);
      this.addBox(group, towerW * 0.9, 0.2, towerL * 0.9, 0, roofY + 3.8, 0, frameMat);
    }
  }

  // ==========================================================================
  // 8. APARTEMEN MENENGAH (Modern Urban Vertical Residence)
  // Articulated modular facade, individual recessed balconies, timber accents
  // ==========================================================================
  private static buildModernApartment(group: THREE.Group, bld: BuildingInstance): void {
    const w = bld.width;
    const l = bld.length;
    const flH = bld.floorHeight || 4.2;
    const flCount = bld.floorCount || 4;
    const totalH = flH * flCount;
    const plinthH = 0.35;

    const plasterMat = this.getMaterial('plaster', '#f8fafc');
    const concreteMat = this.getMaterial('concrete_board');
    const frameMat = this.getMaterial('frame');

    this.addBox(group, w + 0.6, plinthH, l + 0.6, 0, plinthH * 0.5, 0, concreteMat);

    // Hollow Walkable Shell with 4.0m Open Entrance Portal
    this.buildHollowPerimeterShell(group, w, totalH, l, plinthH, plasterMat, true, 4.0, 3.8, flCount, flH);

    // Balconies with Planters on every upper floor for multiple residential units
    const bays = 3;
    const baySpacing = w / bays;

    for (let f = 1; f < flCount; f++) {
      const flY = plinthH + f * flH;

      for (let b = 0; b < bays; b++) {
        const bayX = -w * 0.5 + baySpacing * (b + 0.5);
        const balcony = TectonicComponents.buildGlassBalconyWithPlanter(baySpacing * 0.8, 1.5);
        balcony.position.set(bayX, flY, l * 0.5 + 0.75);
        group.add(balcony);
      }
    }

    // Ground Floor Entrance Portico Canopy
    const canopy = TectonicComponents.buildCantileverCanopyWithSoffit(4.5, 2.5, 0.2);
    canopy.position.set(0, plinthH + 3.4, l * 0.5 + 1.25);
    group.add(canopy);

    this.buildModernFlatRoofWithOverhang(group, w + 0.6, l + 0.6, plinthH + totalH, frameMat, concreteMat);
  }

  // ==========================================================================
  // 9. MASJID TROPIS (Contemporary Tropical Mosque)
  // Perforated breeze-block screens, colonnade, ribbed emerald & brass dome
  // ==========================================================================
  private static buildModernMosque(group: THREE.Group, bld: BuildingInstance): void {
    const w = bld.width;
    const l = bld.length;
    const h = bld.floorHeight || 5.5;
    const plinthH = 0.4;

    const plasterMat = this.getMaterial('plaster', '#ffffff');
    const plinthMat = this.getMaterial('stone_plinth');

    this.addBox(group, w + 1.4, plinthH, l + 1.4, 0, plinthH * 0.5, 0, plinthMat);

    // Main Prayer Hall: Hollow Walkable Shell with 4.5m Grand Open Entrance Portal
    const hallW = w * 0.82;
    const hallL = l * 0.82;
    this.buildHollowPerimeterShell(group, hallW, h, hallL, plinthH, plasterMat, true, 4.5, 4.2, 1, h);

    // Perimeter Shade Colonnade (slender square columns with architrave)
    const colSpacing = 3.5;
    const halfW = w * 0.48;
    const halfL = l * 0.48;
    for (let x = -halfW; x <= halfW; x += colSpacing) {
      this.addCylinder(group, 0.16, 0.16, h, x, plinthH + h * 0.5, halfL, plasterMat);
      this.addCylinder(group, 0.16, 0.16, h, x, plinthH + h * 0.5, -halfL, plasterMat);
    }

    // Deep shade roof overhang above colonnade with warm wood soffit
    this.addBox(group, w + 0.8, 0.3, l + 0.8, 0, plinthH + h + 0.15, 0, plasterMat);

    // Perforated breeze-block / roster walls on sides for sacred daylight filtration (proud of ±hallW * 0.5)
    const rosterLeft = TectonicComponents.buildPerforatedRosterWall(hallL * 0.6, h * 0.65);
    rosterLeft.rotation.y = Math.PI * 0.5;
    rosterLeft.position.set(-hallW * 0.5 - 0.18, plinthH + h * 0.18, 0);
    group.add(rosterLeft);

    const rosterRight = TectonicComponents.buildPerforatedRosterWall(hallL * 0.6, h * 0.65);
    rosterRight.rotation.y = -Math.PI * 0.5;
    rosterRight.position.set(hallW * 0.5 + 0.18, plinthH + h * 0.18, 0);
    group.add(rosterRight);

    // Grand Entrance Canopy
    const canopy = TectonicComponents.buildCantileverCanopyWithSoffit(5.2, 2.8, 0.25);
    canopy.position.set(0, plinthH + 4.2, hallL * 0.5 + 1.4);
    group.add(canopy);

    // Soaring Modern Emerald & Brass Ribbed Dome (Pooled)
    const domeR = Math.min(w, l) * 0.35;
    const domeMat = MaterialLibrary.getInstance().getPooledStandardMaterial(
      'prefab_mosque_emerald_dome',
      () =>
        new THREE.MeshStandardMaterial({
          color: 0x059669, // Emerald green
          roughness: 0.25,
          metalness: 0.55
        })
    );
    const domeGeom = new THREE.SphereGeometry(domeR, 32, 24, 0, Math.PI * 2, 0, Math.PI * 0.5);
    domeGeom.translate(0, plinthH + h + 0.3, 0);
    const domeMesh = new THREE.Mesh(domeGeom, domeMat);
    domeMesh.castShadow = true;
    group.add(domeMesh);

    // Crescent Brass Finial
    this.addCylinder(group, 0.06, 0.06, 1.8, 0, plinthH + h + 0.3 + domeR + 0.9, 0, this.getMaterial('plaster', '#fbbf24'));
  }

  // ==========================================================================
  // 10. SEKOLAH DASAR (Modern Tropical Campus)
  // Single-loaded open breezeway corridors, sun louvers, cheerful architectural accents
  // ==========================================================================
  private static buildModernSchool(group: THREE.Group, bld: BuildingInstance): void {
    const w = bld.width;
    const l = bld.length;
    const flH = bld.floorHeight || 4.2;
    const totalH = flH * 2;
    const plinthH = 0.35;

    const plasterMat = this.getMaterial('plaster', '#ffffff');
    const concreteMat = this.getMaterial('concrete_board');
    const zincRoofMat = this.getMaterial('zinc_roof');
    const frameMat = this.getMaterial('frame');

    this.addBox(group, w + 0.6, plinthH, l + 0.6, 0, plinthH * 0.5, 0, concreteMat);

    // Classroom Wings: Hollow Walkable Shell with Open Portal
    this.buildHollowPerimeterShell(group, w * 0.75, totalH, l, plinthH, plasterMat, true, 3.6, 3.6, 2, flH);

    // Open Breezeway Corridors with Slender Pillars
    const colSpacing = 4.0;
    for (let z = -l * 0.45; z <= l * 0.45; z += colSpacing) {
      this.addCylinder(group, 0.14, 0.14, totalH, w * 0.42, plinthH + totalH * 0.5, z, frameMat);
    }
    // Floor 2 open corridor slab (inset in length so it doesn't sit coplanar at ±l/2)
    this.addBox(group, w * 0.35, 0.25, Math.max(0.5, l - 0.36), w * 0.32, plinthH + flH + 0.125, 0, concreteMat);
    this.addBox(group, 0.05, 1.1, l, w * 0.45, plinthH + flH + 0.75, 0, frameMat);

    // Sun Louvers on Classrooms (projected outward on -X facade)
    const louverScreen = TectonicComponents.buildTimberLouverScreen(l * 0.7, flH * 0.6, 12, 30);
    louverScreen.rotation.y = -Math.PI * 0.5;
    louverScreen.position.set(-w * 0.375 - 0.02, plinthH + flH + flH * 0.2, 0);
    group.add(louverScreen);

    // Wide Overhanging Eaves Roof
    const rw = w + 1.8;
    const rl = l + 1.8;
    this.buildModernGableRoof(group, rw, rl, plinthH + totalH, 1.8, zincRoofMat);
  }

  // ==========================================================================
  // 11. PUSKESMAS (Modern Healthcare Center)
  // Emergency drop-off portico, clean hygienic white & sage massing, ribbon windows
  // ==========================================================================
  private static buildModernPuskesmas(group: THREE.Group, bld: BuildingInstance): void {
    const w = bld.width;
    const l = bld.length;
    const flH = bld.floorHeight || 4.5;
    const totalH = flH * 2;
    const plinthH = 0.35;

    const whiteMat = this.getMaterial('plaster', '#ffffff');
    const sageMat = this.getMaterial('plaster', '#d1fae5'); // Calm hygienic sage green
    const concreteMat = this.getMaterial('concrete_board');
    const frameMat = this.getMaterial('frame');

    this.addBox(group, w + 0.6, plinthH, l + 0.6, 0, plinthH * 0.5, 0, concreteMat);

    // Main Medical Clinic: Hollow Walkable Shell with 4.0m Open Entrance Portal
    this.buildHollowPerimeterShell(group, w, totalH, l, plinthH, whiteMat, true, 4.0, 4.0, 2, flH);

    // Sage Green Accent Block
    this.addBox(group, w * 0.45, totalH * 0.95, 0.25, -w * 0.25, plinthH + totalH * 0.475, l * 0.5 + 0.1, sageMat);

    // Covered Ambulance / Drop-Off Portico with Warm Wood Soffit & LED Lighting
    const canopy = TectonicComponents.buildCantileverCanopyWithSoffit(5.5, 3.8, 0.25);
    canopy.position.set(w * 0.15, plinthH + 3.8, l * 0.5 + 1.9);
    group.add(canopy);

    // Column support for portico
    this.addCylinder(group, 0.14, 0.14, 3.8, w * 0.15 + 2.4, plinthH + 1.9, l * 0.5 + 3.6, frameMat);
    this.addCylinder(group, 0.14, 0.14, 3.8, w * 0.15 - 2.4, plinthH + 1.9, l * 0.5 + 3.6, frameMat);

    // Ribbon Curtain Wall
    const ribbonWall = TectonicComponents.buildMullionCurtainWall(w * 0.75, flH * 0.6, 4, 1, 0.08);
    ribbonWall.position.set(0, plinthH + flH + flH * 0.2, l * 0.5 + 0.02);
    group.add(ribbonWall);

    this.buildModernFlatRoofWithOverhang(group, w + 0.6, l + 0.6, plinthH + totalH, frameMat, concreteMat);
  }

  // ==========================================================================
  // 12. BALAI WARGA (Modern Open Pavilion / Pendopo)
  // Lofty open-air design, timber structural trusses, stone plinth
  // ==========================================================================
  private static buildModernCommunityHall(group: THREE.Group, bld: BuildingInstance): void {
    const w = bld.width;
    const l = bld.length;
    const h = bld.floorHeight;

    const teakMat = this.getMaterial('wood_slat');
    const plinthMat = this.getMaterial('stone_plinth');
    const roofMat = this.getMaterial('zinc_roof');

    // Raised Stone Plinth with perimeter steps
    this.addBox(group, w + 1.4, 0.4, l + 1.4, 0, 0.2, 0, plinthMat);

    // Open Perimeter Columns
    const spacingW = w * 0.45;
    const spacingL = l * 0.45;
    const colCoords = [
      [-spacingW, -spacingL], [0, -spacingL], [spacingW, -spacingL],
      [-spacingW, spacingL], [0, spacingL], [spacingW, spacingL],
      [-spacingW, 0], [spacingW, 0]
    ];
    for (const [cx, cz] of colCoords) {
      this.addCylinder(group, 0.16, 0.16, h, cx, 0.4 + h * 0.5, cz, teakMat);
    }

    // Exposed Wooden Structural Trusses under roof
    for (let z = -l * 0.35; z <= l * 0.35; z += 3.0) {
      this.addBox(group, w * 0.85, 0.18, 0.12, 0, 0.4 + h - 0.1, z, teakMat);
    }

    // Lofty Modern Tropical Hip Roof
    const rw = w + 2.2;
    const rl = l + 2.2;
    this.buildModernHipRoof(group, rw, rl, 0.4 + h, 2.2, roofMat);
  }

  // ==========================================================================
  // 13. GENERIC FALLBACK (High-End Modern Articulated Building)
  // ==========================================================================
  private static buildGenericModernBuilding(group: THREE.Group, bld: BuildingInstance): void {
    const w = bld.width;
    const l = bld.length;
    const flH = bld.floorHeight || 4.2;
    const flCount = Math.max(1, bld.floorCount || 1);
    const totalH = flH * flCount;
    const plinthH = 0.35;

    const wallMat = this.getMaterial(bld.wallMaterial || 'plaster', bld.wallColor || '#f8fafc');
    const concreteMat = this.getMaterial('concrete_board');
    const plinthMat = this.getMaterial('stone_plinth');
    const frameMat = this.getMaterial('frame');
    const glassMat = this.getMaterial('glass');
    const resolvedRoofColorGeneric = bld.roofColor || bld.userData?.roofColor;
    const roofMat = this.getMaterial(
      bld.roofMaterial === 'clay_tile' ? 'roof_tile' : bld.roofMaterial || 'clay_tile',
      resolvedRoofColorGeneric
    );

    this.addBox(group, w + 0.4, plinthH, l + 0.4, 0, plinthH * 0.5, 0, plinthMat);

    // Hollow Walkable Shell with Open Entrance Portal
    const portalW = Math.min(3.2, Math.max(2.2, w - 2.8));
    this.buildHollowPerimeterShell(group, w, totalH, l, plinthH, wallMat, true, portalW, 3.6, flCount, flH);

    // Modern Entrance Canopy
    const canopy = TectonicComponents.buildCantileverCanopyWithSoffit(portalW + 0.8, 2.2, 0.18);
    canopy.position.set(0, plinthH + 3.2, l * 0.5 + 1.1);
    group.add(canopy);

    // Multi-face fenestration (flanking doorway on floor 0, full front/side/rear on upper floors)
    const flankSpan = Math.max(0.8, (w - portalW) * 0.5 - 0.3);
    const flankCenter = portalW * 0.5 + flankSpan * 0.5 + 0.15;
    const sideWinW = Math.min(2.0, Math.max(1.1, l * 0.18));
    const backWinW = Math.min(2.2, Math.max(1.2, w * 0.24));

    for (let f = 0; f < flCount; f++) {
      const fy = plinthH + f * flH + flH * 0.52;
      if (f === 0 && flankSpan >= 1.1) {
        const winW = Math.min(2.0, flankSpan - 0.15);
        this.createWindowAssembly(group, winW, flH * 0.48, -flankCenter, fy, l * 0.5 + 0.02, frameMat, glassMat, false);
        this.createWindowAssembly(group, winW, flH * 0.48, flankCenter, fy, l * 0.5 + 0.02, frameMat, glassMat, false);
      } else if (f > 0) {
        this.createWindowAssembly(group, w * 0.65, flH * 0.5, 0, fy, l * 0.5 + 0.02, frameMat, glassMat, false);
      }
      this.createWindowAssembly(group, sideWinW, flH * 0.48, -w * 0.5 - 0.01, fy, -l * 0.22, frameMat, glassMat, false, false, 'x');
      this.createWindowAssembly(group, sideWinW, flH * 0.48, -w * 0.5 - 0.01, fy, l * 0.22, frameMat, glassMat, false, false, 'x');
      this.createWindowAssembly(group, sideWinW, flH * 0.48, w * 0.5 + 0.01, fy, -l * 0.22, frameMat, glassMat, false, false, 'x');
      this.createWindowAssembly(group, sideWinW, flH * 0.48, w * 0.5 + 0.01, fy, l * 0.22, frameMat, glassMat, false, false, 'x');
      this.createWindowAssembly(group, backWinW, flH * 0.48, -w * 0.25, fy, -l * 0.5 - 0.01, frameMat, glassMat, false, false, 'z');
      this.createWindowAssembly(group, backWinW, flH * 0.48, w * 0.25, fy, -l * 0.5 - 0.01, frameMat, glassMat, false, false, 'z');
    }

    const roofGroup = new THREE.Group();
    const rw = w + 1.4;
    const rl = l + 1.4;
    const roofY = plinthH + totalH;
    if (bld.roofType === 'joglo') {
      RoofMeshBuilder.buildJogloRoof(roofGroup, rw, rl, roofY, roofMat);
    } else if (bld.roofType === 'hip' || bld.roofType === 'limasan') {
      this.buildModernHipRoof(roofGroup, rw, rl, roofY, 1.8, roofMat);
    } else if (bld.roofType === 'gable') {
      this.buildModernGableRoof(roofGroup, rw, rl, roofY, 1.8, roofMat);
    } else {
      this.buildModernFlatRoofWithOverhang(roofGroup, w + 0.6, l + 0.6, roofY, frameMat, concreteMat);
    }
    this.markSubPart(roofGroup, 'roof_crown');
    group.add(roofGroup);
  }

  // ==========================================================================
  // REUSABLE ARCHITECTURAL DETAILING HELPERS
  // ==========================================================================

  private static markSubPart(target: THREE.Object3D, partType: BuildingSubPartType): void {
    target.userData.partType = partType;
    target.traverse((child) => {
      if ((child as THREE.Mesh).isMesh || child.userData) {
        child.userData.partType = partType;
      }
    });
  }

  /**
   * Complete Window Assembly with crisp slim frame, glass, and optional louvers
   */
  private static createWindowAssembly(
    group: THREE.Group,
    w: number,
    h: number,
    posX: number,
    posY: number,
    posZ: number,
    frameMat: THREE.Material,
    glassMat: THREE.Material,
    isFloorToCeiling: boolean = false,
    hasLouvers: boolean = false,
    facing: 'auto' | 'x' | 'z' = 'auto'
  ): void {
    FacadeMeshBuilder.createWindowAssembly(group, w, h, posX, posY, posZ, frameMat, glassMat, isFloorToCeiling, hasLouvers, facing);
  }

  /**
   * Integrated Concrete Planter Box with Lush Tropical Greenery
   */
  private static createPlanterBox(
    group: THREE.Group,
    w: number,
    h: number,
    depth: number,
    posX: number,
    posY: number,
    posZ: number
  ): void {
    const concreteMat = this.getMaterial('concrete_board', '#64748b');
    const foliageMat = this.getMaterial('foliage');

    // Concrete trough container
    this.addBox(group, w, h, depth, posX, posY, posZ, concreteMat);

    // Lush organic tropical foliage bush scaled cleanly to planter trough width & depth
    const baseRadius = Math.max(0.22, w * 0.22);
    const plantGeom = new THREE.DodecahedronGeometry(baseRadius, 1);
    plantGeom.scale((w * 0.48) / baseRadius, 0.55, (depth * 0.55) / baseRadius);
    const plantMesh = new THREE.Mesh(plantGeom, foliageMat);
    plantMesh.position.set(posX, posY + h * 0.5 + 0.15, posZ);
    plantMesh.castShadow = true;
    group.add(plantMesh);
  }

  /**
   * Modern Clean Flat Roof with Deep Cantilevered Overhang & Fascia Band
   */
  private static buildModernFlatRoofWithOverhang(
    group: THREE.Group,
    rw: number,
    rl: number,
    baseY: number,
    fasciaMat: THREE.Material,
    slabMat: THREE.Material
  ): void {
    RoofMeshBuilder.buildFlatRoofWithOverhang(group, rw, rl, baseY, fasciaMat, slabMat);
  }

  /**
   * Modern Crisp Gable Roof (Pelana) with 3D Ridge Caps, Fascia Boards & World-Scale UVs
   */
  private static buildModernGableRoof(
    group: THREE.Group,
    rw: number,
    rl: number,
    baseY: number,
    roofH: number,
    roofMat: THREE.Material,
    skipCeilingSoffit: boolean = false
  ): void {
    RoofMeshBuilder.buildGableRoof(group, rw, rl, baseY, roofH, roofMat, undefined, skipCeilingSoffit);
  }

  /**
   * Modern Tropical Hip Roof (Limasan) with 3D Ridge Caps, Hip Caps, Fascia Boards & World-Scale UVs
   */
  private static buildModernHipRoof(
    group: THREE.Group,
    rw: number,
    rl: number,
    baseY: number,
    roofH: number,
    roofMat: THREE.Material,
    skipCeilingSoffit: boolean = false
  ): void {
    RoofMeshBuilder.buildLimasanRoof(group, rw, rl, baseY, roofH, roofMat, undefined, skipCeilingSoffit);
  }

  // ==========================================================================
  // PARAMETRIC ARCHETYPE DISPATCHER & COMPOSERS
  // ==========================================================================
  private static buildByArchetype(
    group: THREE.Group,
    bld: BuildingInstance,
    item?: BuildingCatalogItem
  ): void {
    const archetype = item?.archetype || 'standard';

    switch (archetype) {
      case 'gacoan_industrial_hall':
        this.buildGacoanIndustrialHall(group, bld, item);
        break;
      case 'burger_drivethru':
        this.buildBurgerDriveThru(group, bld, item);
        break;
      case 'cafe_glasshouse':
        this.buildCafeGlasshouse(group, bld, item);
        break;
      case 'cafe_rooftop':
        this.buildCafeRooftop(group, bld, item);
        break;
      case 'cafe_container':
        this.buildCafeContainer(group, bld, item);
        break;
      case 'cafe_courtyard':
        this.buildCafeCourtyard(group, bld, item);
        break;
      case 'mall_atrium':
        this.buildMallAtrium(group, bld, item);
        break;
      case 'mall_open_plaza':
        this.buildMallOpenPlaza(group, bld, item);
        break;
      case 'courtyard_block':
        this.buildCourtyardBlock(group, bld, item);
        break;
      case 'podium_tower':
        this.buildPodiumTower(group, bld, item);
        break;
      case 'arcade_shophouse':
        this.buildArcadeShophouse(group, bld, item);
        break;
      case 'pendopo_open':
        this.buildPendopoOpen(group, bld, item);
        break;
      case 'stilted_house':
        this.buildStiltedHouse(group, bld, item);
        break;
      case 'transit_canopy':
        this.buildTransitCanopy(group, bld, item);
        break;
      case 'telecom_tower':
        this.buildTelecomTower(group, bld, item);
        break;
      case 'monument_obelisk':
        this.buildMonumentObelisk(group, bld, item);
        break;
      case 'stadium_arena':
        this.buildStadiumArena(group, bld, item);
        break;
      case 'bridge_girder':
        this.buildBridgeGirder(group, bld, item);
        break;
      case 'flyover_viaduct':
        this.buildFlyoverViaduct(group, bld, item);
        break;
      case 'substation_power':
        this.buildSubstationPower(group, bld, item);
        break;
      case 'water_clarifier':
        this.buildWaterClarifier(group, bld, item);
        break;
      case 'sacred_temple':
        this.buildSacredTemple(group, bld, item);
        break;
      case 'cathedral_church':
        this.buildCathedralChurch(group, bld, item);
        break;
      case 'vihara_pagoda':
        this.buildViharaPagoda(group, bld, item);
        break;
      case 'klenteng_traditional':
        this.buildKlentengTraditional(group, bld, item);
        break;
      case 'standard':
      default:
        this.buildParametricStandardBuilding(group, bld, item);
        break;
    }
  }

  // 1. GACOAN INDUSTRIAL HALL (Double-Volume Exposed Steel Hall, Asymmetric Roof, Facade Fins)
  private static buildGacoanIndustrialHall(
    group: THREE.Group,
    bld: BuildingInstance,
    item?: BuildingCatalogItem
  ): void {
    const w = bld.width;
    const l = bld.length;
    const h = bld.floorHeight || 5.5;

    const frameMat = this.getMaterial('frame');
    const plinthMat = this.getMaterial('stone_plinth');
    const roofMat = this.getMaterial('zinc_roof');
    const yellowMat = this.getMaterial('plaster', '#eab308');
    const redMat = this.getMaterial('plaster', '#ef4444');
    const darkWallMat = this.getMaterial('plaster', '#1e293b');
    const woodMat = this.getMaterial('wood');

    // 1. Raised Stone Plinth Base
    const plinthH = 0.35;
    this.addBox(group, w + 0.6, plinthH, l + 0.6, 0, plinthH * 0.5, 0, plinthMat);

    // 2. Perimeter Structural Steel Columns (Double-height industrial frame)
    const colSize = 0.28;
    const colCountX = Math.max(4, Math.round(w / 4));
    const colCountZ = Math.max(4, Math.round(l / 4));
    const stepX = (w - colSize) / (colCountX - 1);
    const stepZ = (l - colSize) / (colCountZ - 1);

    for (let ix = 0; ix < colCountX; ix++) {
      const cx = -w * 0.5 + colSize * 0.5 + ix * stepX;
      this.addBox(group, colSize, h, colSize, cx, plinthH + h * 0.5, -l * 0.5 + colSize * 0.5, frameMat);
      this.addBox(group, colSize, h, colSize, cx, plinthH + h * 0.5, l * 0.5 - colSize * 0.5, frameMat);
    }
    for (let iz = 1; iz < colCountZ - 1; iz++) {
      const cz = -l * 0.5 + colSize * 0.5 + iz * stepZ;
      this.addBox(group, colSize, h, colSize, -w * 0.5 + colSize * 0.5, plinthH + h * 0.5, cz, frameMat);
      this.addBox(group, colSize, h, colSize, w * 0.5 - colSize * 0.5, plinthH + h * 0.5, cz, frameMat);
    }

    // 3. Lower 1.2m Masonry Half-Wall inset cleanly inside columns with wide open 4.5m portal in front
    const wallH = 1.2;
    const portalW = 4.5;
    const halfT = 0.2;
    const insetSpan = Math.max(0.5, w - colSize * 2);
    const sideWallW = Math.max(0.4, (insetSpan - portalW) * 0.5);
    this.addBox(group, sideWallW, wallH, halfT, -insetSpan * 0.5 + sideWallW * 0.5, plinthH + wallH * 0.5, l * 0.5 - halfT * 0.5 - 0.04, darkWallMat);
    this.addBox(group, sideWallW, wallH, halfT, insetSpan * 0.5 - sideWallW * 0.5, plinthH + wallH * 0.5, l * 0.5 - halfT * 0.5 - 0.04, darkWallMat);
    this.addBox(group, insetSpan, wallH, halfT, 0, plinthH + wallH * 0.5, -l * 0.5 + halfT * 0.5 + 0.04, darkWallMat);
    this.addBox(group, halfT, wallH, Math.max(0.5, l - colSize * 2), -w * 0.5 + halfT * 0.5 + 0.04, plinthH + wallH * 0.5, 0, darkWallMat);
    this.addBox(group, halfT, wallH, Math.max(0.5, l - colSize * 2), w * 0.5 - halfT * 0.5 - 0.04, plinthH + wallH * 0.5, 0, darkWallMat);

    // 4. Bold Yellow & Red Accent Fascia Ribbon (>= +0.05m proud outside columns & wall perimeter)
    const fasciaY = plinthH + h - 0.4;
    this.addBox(group, w + 0.6, 0.45, 0.2, 0, fasciaY, l * 0.5 + 0.14, yellowMat);
    this.addBox(group, w + 0.6, 0.45, 0.2, 0, fasciaY, -l * 0.5 - 0.14, yellowMat);
    this.addBox(group, 0.2, 0.45, l + 0.6, -w * 0.5 - 0.14, fasciaY, 0, yellowMat);
    this.addBox(group, 0.2, 0.45, l + 0.6, w * 0.5 + 0.14, fasciaY, 0, yellowMat);
    this.addBox(group, w + 0.62, 0.16, 0.22, 0, fasciaY - 0.26, l * 0.5 + 0.18, redMat);

    // 5. Dynamic Architectural Facade Fins (Gold & Red angled fins)
    const fin1 = TectonicComponents.buildFacadeFin(h * 0.85, 1.0, 0.08, 15, '#eab308');
    fin1.position.set(-w * 0.46, plinthH + 0.2, l * 0.5 + 0.1);
    group.add(fin1);
    const fin2 = TectonicComponents.buildFacadeFin(h * 0.85, 1.0, 0.08, -15, '#ef4444');
    fin2.position.set(w * 0.46, plinthH + 0.2, l * 0.5 + 0.1);
    group.add(fin2);

    // 6. Monolithic Architectural Signage Totem
    const totem = TectonicComponents.buildModernSignageTotem('MIE GACOAN', 5.5, 2.0, '#eab308');
    totem.position.set(-w * 0.5 - 2.8, 0, l * 0.5 + 2.0);
    group.add(totem);

    // 7. Courier / Driver Pickup Canopy with Wood Soffit on Side
    const pickupCanopy = TectonicComponents.buildCantileverCanopyWithSoffit(3.4, 4.5, 0.2);
    pickupCanopy.position.set(-w * 0.5 - 1.7, plinthH + 3.4, 0);
    group.add(pickupCanopy);

    // 8. Outdoor Umbrella Dining Area on Front Terrace
    const tableCount = Math.min(5, Math.max(3, Math.floor(w / 4)));
    const tableSpacing = (w - 2.0) / tableCount;
    for (let t = 0; t < tableCount; t++) {
      const tx = -w * 0.5 + 1.5 + t * tableSpacing;
      const tz = l * 0.5 + 2.2;
      this.addCylinder(group, 0.04, 0.04, 0.8, tx, plinthH + 0.4, tz, frameMat);
      this.addCylinder(group, 0.65, 0.65, 0.05, tx, plinthH + 0.8, tz, woodMat);
      this.addCylinder(group, 0.03, 0.03, 2.4, tx, plinthH + 1.2, tz, frameMat);
      const umbrellaColor = t % 2 === 0 ? yellowMat : redMat;
      this.addCylinder(group, 0.05, 1.35, 0.35, tx, plinthH + 2.3, tz, umbrellaColor);
    }

    // 9. Broad Asymmetric Shed Roof (Overhang 2.0m)
    const rw = w + 2.8;
    const rl = l + 2.8;
    this.buildShedRoof(group, rw, rl, plinthH + h, 2.0, roofMat);
  }

  // 2. BURGER DRIVE-THRU (Mid-Century Modern Diner, Sweeping Canopy, Glass Curtain Wall)
  private static buildBurgerDriveThru(
    group: THREE.Group,
    bld: BuildingInstance,
    item?: BuildingCatalogItem
  ): void {
    const w = bld.width;
    const l = bld.length;
    const h = bld.floorHeight || 5.0;

    const plasterMat = this.getMaterial('plaster', '#f8fafc');
    const frameMat = this.getMaterial('frame');
    const glassMat = this.getMaterial('glass');
    const asphaltMat = this.getMaterial('asphalt');
    const plinthMat = this.getMaterial('stone_plinth');

    const plinthH = 0.25;
    this.addBox(group, w + 0.6, plinthH, l + 0.6, 0, plinthH * 0.5, 0, plinthMat);

    // 1. Drive-Thru Asphalt Lane looping along right side (+X) and rear (-Z)
    const laneW = 3.8;
    this.addBox(group, laneW, 0.03, l + 5.0, w * 0.5 + laneW * 0.55, 0.015, 0, asphaltMat);
    this.addBox(group, w + laneW * 1.5, 0.03, laneW, 0, 0.015, -l * 0.5 - laneW * 0.5, asphaltMat);

    // 2. Hollow Walkable Shell with 3.6m Open Walk-Through Entrance Portal
    this.buildHollowPerimeterShell(group, w, h, l, plinthH, plasterMat, true, 3.6, 3.6, 1, h);

    // 3. Sweeping Cantilever Canopy with Warm Wood Soffit & LED Glow Strip
    const dinerCanopy = TectonicComponents.buildCantileverCanopyWithSoffit(w * 0.75, 3.2, 0.22);
    dinerCanopy.position.set(0, plinthH + h * 0.88, l * 0.5 + 1.6);
    group.add(dinerCanopy);

    // 4. Floor-to-Ceiling Panoramic Mullion Glass Curtain Walls flanking the 3.6m open entrance portal
    const burgerFlankW = Math.max(1.0, (w * 0.92 - 3.9) * 0.5);
    if (burgerFlankW >= 1.0) {
      for (const side of [-1, 1] as const) {
        const curtainWall = TectonicComponents.buildMullionCurtainWall(burgerFlankW, h * 0.65, 2, 2);
        curtainWall.position.set(side * (1.95 + burgerFlankW * 0.5), plinthH, l * 0.5 + 0.02);
        group.add(curtainWall);
      }
    }

    // 5. Drive-Thru Service Window (+X wall)
    const winY = plinthH + 1.3;
    this.createWindowAssembly(group, 2.0, 1.5, w * 0.5 + 0.02, winY, 0, frameMat, glassMat, false, false);

    // 6. Cantilevered Service Canopy over Drive-Thru Window
    const serviceCanopy = TectonicComponents.buildCantileverCanopyWithSoffit(3.6, 2.2, 0.18);
    serviceCanopy.position.set(w * 0.5 + 1.1, plinthH + 3.0, 0);
    group.add(serviceCanopy);

    // 7. Architectural Drive-Thru Signage Totem
    const driveThruTotem = TectonicComponents.buildModernSignageTotem('BURGER DRIVE THRU', 4.5, 1.8, '#f97316');
    driveThruTotem.position.set(w * 0.5 + laneW + 0.6, 0, -l * 0.2);
    group.add(driveThruTotem);

    // 8. Flanking Tropical Planter Boxes strictly outside the 3.6m open entrance portal
    const burgerPlanterW = Math.max(1.2, (w * 0.90 - 4.0) * 0.5);
    if (burgerPlanterW >= 1.2) {
      this.createPlanterBox(group, burgerPlanterW, 0.55, 0.65, -(2.05 + burgerPlanterW * 0.5), plinthH + 0.28, l * 0.5 + 0.6);
      this.createPlanterBox(group, burgerPlanterW, 0.55, 0.65, 2.05 + burgerPlanterW * 0.5, plinthH + 0.28, l * 0.5 + 0.6);
    }

    // 9. Modern Parapet Roof
    this.buildModernFlatRoofWithOverhang(group, w + 0.8, l + 0.8, plinthH + h, frameMat, this.getMaterial('concrete_board'));
  }

  // 3. CAFE GLASSHOUSE (Black Mullion Curtain Walls, Timber Screens, Hollow Shell)
  private static buildCafeGlasshouse(
    group: THREE.Group,
    bld: BuildingInstance,
    item?: BuildingCatalogItem
  ): void {
    const w = bld.width;
    const l = bld.length;
    const floors = Math.max(1, bld.floorCount || 1);
    const flH = bld.floorHeight || 4.8;
    const h = flH * floors;

    const frameMat = this.getMaterial('frame');
    const plinthMat = this.getMaterial('stone_plinth');
    const roofMat = this.getMaterial('metal');

    const plinthH = 0.35;
    this.addBox(group, w + 0.6, plinthH, l + 0.6, 0, plinthH * 0.5, 0, plinthMat);

    // 1. Hollow Perimeter Shell honoring full floorCount with 3.2m Open Entrance Portal & real Floor 2+ see-through windows
    this.buildHollowPerimeterShell(group, w, h, l, plinthH, frameMat, true, 3.2, Math.min(3.8, flH * 0.85), floors, flH);

    // 2. 3D Mullion Curtain Walls on Front (ground-floor flanking the 3.2m portal cleanly!) & Side Facades
    const cafeFlankW = Math.max(1.0, (w * 0.92 - 3.5) * 0.5);
    if (cafeFlankW >= 1.0) {
      const frontCurtainL = TectonicComponents.buildMullionCurtainWall(cafeFlankW, Math.min(h, flH) * 0.85, 2, 2);
      frontCurtainL.position.set(-(1.75 + cafeFlankW * 0.5), plinthH, l * 0.5 + 0.05);
      group.add(frontCurtainL);
    }
    if (floors >= 2) {
      const upperCurtain = TectonicComponents.buildMullionCurtainWall(w * 0.72, (h - flH) * 0.85, 4, 2);
      upperCurtain.position.set(0, plinthH + flH, l * 0.5 + 0.05);
      group.add(upperCurtain);
    }

    const sideCurtain = TectonicComponents.buildMullionCurtainWall(l * 0.7, h * 0.85, 5, 3);
    sideCurtain.rotation.y = Math.PI * 0.5;
    sideCurtain.position.set(w * 0.5 + 0.05, plinthH, 0);
    group.add(sideCurtain);

    // 3. Timber Louver Screens for Sun Shading
    const louver = TectonicComponents.buildTimberLouverScreen(w * 0.35, h * 0.75, 8, 20);
    louver.position.set(w * 0.28, plinthH + h * 0.1, l * 0.5 + 0.1);
    group.add(louver);

    // 4. Cantilevered Entry Canopy with Warm Soffit
    const canopy = TectonicComponents.buildCantileverCanopyWithSoffit(3.4, 2.0, 0.18);
    canopy.position.set(0, plinthH + 3.6, l * 0.5 + 1.0);
    group.add(canopy);

    // 5. Tropical Planters
    this.createPlanterBox(group, w * 0.35, 0.55, 0.65, -w * 0.28, plinthH + 0.28, l * 0.5 + 0.5);
    this.createPlanterBox(group, w * 0.35, 0.55, 0.65, w * 0.28, plinthH + 0.28, l * 0.5 + 0.5);

    // 6. High-Pitched Modern Gable Roof
    const rw = w + 1.4;
    const rl = l + 1.4;
    this.buildModernGableRoof(group, rw, rl, plinthH + h, 2.0, roofMat);
  }

  // 4. CAFE ROOFTOP (Multi-Level Mezzanine, Pergola Terrace, Glass Balcony with Planters)
  private static buildCafeRooftop(
    group: THREE.Group,
    bld: BuildingInstance,
    item?: BuildingCatalogItem
  ): void {
    const w = bld.width;
    const l = bld.length;
    const h = bld.floorHeight || 5.0;
    const totalH = h * 2;

    const plasterMat = this.getMaterial('plaster', '#f1f5f9');
    const woodMat = this.getMaterial('wood_slat');
    const frameMat = this.getMaterial('frame');
    const plinthMat = this.getMaterial('stone_plinth');

    const plinthH = 0.35;
    this.addBox(group, w + 0.6, plinthH, l + 0.6, 0, plinthH * 0.5, 0, plinthMat);

    // 1. Hollow Multi-Level Shell with 3.4m Open Entrance Portal
    this.buildHollowPerimeterShell(group, w, totalH, l, plinthH, plasterMat, true, 3.4, 3.8, 2, h);

    // 2. Flanking Front Curtain Walls strictly outside the 3.4m open entrance portal
    const rooftopFlankW = Math.max(0.9, (w * 0.90 - 3.7) * 0.5);
    if (rooftopFlankW >= 0.95) {
      for (const side of [-1, 1] as const) {
        const curtain = TectonicComponents.buildMullionCurtainWall(rooftopFlankW, h * 0.75, 2, 2);
        curtain.position.set(side * (1.85 + rooftopFlankW * 0.5), plinthH, l * 0.5 + 0.02);
        group.add(curtain);
      }
    }

    // 3. Rooftop Glass Balcony with Hanging Planter
    const balcony = TectonicComponents.buildGlassBalconyWithPlanter(w * 0.85, 2.0);
    balcony.position.set(0, plinthH + h, l * 0.5 + 1.0);
    group.add(balcony);

    // 4. Teak Timber Rooftop Pergola
    const pergW = w * 0.75;
    const pergL = l * 0.45;
    const pergH = 3.0;
    const pergY = plinthH + h;
    const pergZ = l * 0.2;
    this.addBox(group, 0.15, pergH, 0.15, -pergW * 0.5, pergY + pergH * 0.5, pergZ - pergL * 0.5, woodMat);
    this.addBox(group, 0.15, pergH, 0.15, pergW * 0.5, pergY + pergH * 0.5, pergZ - pergL * 0.5, woodMat);
    this.addBox(group, 0.15, pergH, 0.15, -pergW * 0.5, pergY + pergH * 0.5, pergZ + pergL * 0.5, woodMat);
    this.addBox(group, 0.15, pergH, 0.15, pergW * 0.5, pergY + pergH * 0.5, pergZ + pergL * 0.5, woodMat);
    for (let r = 0; r < 6; r++) {
      const rz = pergZ - pergL * 0.5 + (r / 5) * pergL;
      this.addBox(group, pergW + 0.5, 0.18, 0.08, 0, pergY + pergH + 0.09, rz, woodMat);
    }

    this.buildModernFlatRoofWithOverhang(group, w + 0.8, l * 0.55 + 0.8, plinthH + totalH, frameMat, this.getMaterial('concrete_board'));
  }

  // 5. CAFE CONTAINER (Articulated Industrial Steel Modules, Open Portals, Louvers)
  private static buildCafeContainer(
    group: THREE.Group,
    bld: BuildingInstance,
    item?: BuildingCatalogItem
  ): void {
    const w = bld.width;
    const l = bld.length;
    const flH = bld.floorHeight || 4.5;

    const cyanMat = this.getMaterial('plaster', '#0284c7');
    const darkMat = this.getMaterial('frame');
    const plinthMat = this.getMaterial('stone_plinth');

    const padSize = 0.8;
    this.addBox(group, padSize, 0.35, padSize, -w * 0.35, 0.175, -l * 0.35, plinthMat);
    this.addBox(group, padSize, 0.35, padSize, w * 0.35, 0.175, -l * 0.35, plinthMat);
    this.addBox(group, padSize, 0.35, padSize, -w * 0.35, 0.175, l * 0.35, plinthMat);
    this.addBox(group, padSize, 0.35, padSize, w * 0.35, 0.175, l * 0.35, plinthMat);

    // Ground Container (Hollow shell with open portal)
    const cW = Math.max(3.2, w * 0.55);
    const cL = l * 0.85;
    this.buildHollowPerimeterShell(group, cW, flH, cL, 0.35, cyanMat, true, 2.8, 3.2, 1, flH);

    // Upper Container (Shifted left -X, cantilevered forward)
    const c2X = -w * 0.15;
    const c2Y = 0.35 + flH;
    const c2Z = l * 0.08;
    const upperContainerGroup = new THREE.Group();
    this.buildHollowPerimeterShell(upperContainerGroup, cW, flH, cL, c2Y, darkMat, true, 2.8, 3.2, 1, flH);
    upperContainerGroup.position.set(c2X, 0, c2Z);
    group.add(upperContainerGroup);

    // Timber Louver Screen on Upper Container
    const louver = TectonicComponents.buildTimberLouverScreen(cW * 0.7, flH * 0.7, 8, 20);
    louver.position.set(c2X, c2Y + flH * 0.15, c2Z + cL * 0.5 + 0.05);
    group.add(louver);

    // Exterior Industrial Steel Stairway
    const stairX = -w * 0.45;
    const stairSteps = 12;
    for (let s = 0; s < stairSteps; s++) {
      const sy = 0.35 + (s / stairSteps) * flH;
      const sz = -cL * 0.4 + (s / stairSteps) * cL * 0.8;
      this.addBox(group, 0.9, 0.06, 0.32, stairX, sy, sz, darkMat);
    }
  }

  // 6. CAFE COURTYARD (Reflecting Pool, Breeze Blocks, Open Colonnade Verandah)
  private static buildCafeCourtyard(
    group: THREE.Group,
    bld: BuildingInstance,
    item?: BuildingCatalogItem
  ): void {
    const w = bld.width;
    const l = bld.length;
    const h = bld.floorHeight || 5.0;

    const woodMat = this.getMaterial('wood');
    const plinthMat = this.getMaterial('stone_plinth');
    const waterMat = this.getMaterial('water');
    const roofMat = this.getMaterial('clay_tile');

    const plinthH = 0.35;
    this.addBox(group, w + 0.6, plinthH, l + 0.6, 0, plinthH * 0.5, 0, plinthMat);

    // 1. Hollow Pavilion Shell in rear half of courtyard with 3.2m Open Entrance Portal
    const pavilionZ = -l * 0.18;
    const pavilionGroup = new THREE.Group();
    this.buildHollowPerimeterShell(pavilionGroup, w, h, l * 0.5, plinthH, woodMat, true, 3.2, 3.6, 1, h);
    this.buildModernHipRoof(pavilionGroup, w + 1.8, l * 0.5 + 1.8, plinthH + h, 2.0, roofMat);
    pavilionGroup.position.set(0, 0, pavilionZ);
    group.add(pavilionGroup);

    // 2. Perforated Roster Breeze-Block Screen along courtyard edge (proud of front pavilion wall at z = +l * 0.07)
    const roster = TectonicComponents.buildPerforatedRosterWall(w * 0.5, h * 0.8);
    roster.position.set(-w * 0.22, plinthH + 0.2, l * 0.12);
    group.add(roster);

    // 3. Central Reflecting Water Pond in Front Courtyard
    const pondW = w * 0.4;
    const pondL = l * 0.32;
    const pondZ = l * 0.28;
    this.addBox(group, pondW, 0.08, pondL, w * 0.2, plinthH + 0.06, pondZ, waterMat);
    this.addBox(group, pondW + 0.3, 0.10, pondL + 0.3, w * 0.2, plinthH + 0.04, pondZ, plinthMat);
  }

  // 7. MALL ATRIUM (Multi-Level Central Void Atrium, Space-Frame Skylight Vault, Escalators, Grand 6m Portal)
  private static buildMallAtrium(
    group: THREE.Group,
    bld: BuildingInstance,
    item?: BuildingCatalogItem
  ): void {
    const w = bld.width;
    const l = bld.length;
    const flH = bld.floorHeight || 5.8;
    const floors = Math.max(3, bld.floorCount || 4);
    const totalH = flH * floors;

    const concreteMat = this.getMaterial('concrete_board');
    const frameMat = this.getMaterial('frame');
    const glassMat = this.getMaterial('glass');
    const plinthMat = this.getMaterial('stone_plinth');

    const plinthH = 0.4;
    this.addBox(group, w + 0.8, plinthH, l + 0.8, 0, plinthH * 0.5, 0, plinthMat);

    // 1. Grand Hollow Multi-Floor Shell with 6.0m Wide Open Portal (4.5m High)
    this.buildHollowPerimeterShell(group, w, totalH, l, plinthH, concreteMat, true, 6.0, 4.5, floors, flH);

    // 2. Grand Entrance Drop-Off Vehicular Canopy with Warm Wood Soffit
    const dropW = w * 0.45;
    const dropL = 5.5;
    const dropCanopy = TectonicComponents.buildCantileverCanopyWithSoffit(dropW, dropL, 0.32);
    dropCanopy.position.set(0, plinthH + 4.8, l * 0.5 + dropL * 0.5);
    group.add(dropCanopy);

    // Drop-off portico structural columns
    this.addCylinder(group, 0.22, 0.22, 4.8, -dropW * 0.42, plinthH + 2.4, l * 0.5 + dropL * 0.85, frameMat);
    this.addCylinder(group, 0.22, 0.22, 4.8, dropW * 0.42, plinthH + 2.4, l * 0.5 + dropL * 0.85, frameMat);

    // 3. Multi-Storey 3D Mullion Glass Curtain Walls on Facade (Floor 0 splits cleanly around the 6.0m Grand Open Portal!)
    for (let f = 0; f < floors; f++) {
      const fy = plinthH + f * flH;
      if (f === 0) {
        const mallFlankW = Math.max(1.2, (w * 0.88 - 6.4) * 0.5);
        if (mallFlankW >= 1.2) {
          for (const side of [-1, 1] as const) {
            const flankCurtain = TectonicComponents.buildMullionCurtainWall(mallFlankW, flH * 0.75, 3, 2, 0.14, undefined, undefined, f * 17 + (side > 0 ? 5 : 1));
            flankCurtain.position.set(side * (3.2 + mallFlankW * 0.5), fy, l * 0.5 + 0.05);
            group.add(flankCurtain);
          }
        }
      } else {
        const curtain = TectonicComponents.buildMullionCurtainWall(w * 0.8, flH * 0.75, 8, 3, 0.14, undefined, undefined, f * 17 + 1);
        curtain.position.set(0, fy, l * 0.5 + 0.05);
        group.add(curtain);
      }
    }

    // 4. Central Multi-Level Void Atrium with Space-Frame Skylight Vault & Crossed Escalators
    const skyW = w * 0.42;
    const skyL = l * 0.42;
    const skylight = TectonicComponents.buildAtriumSkylightVault(skyW, skyL, 3.6);
    skylight.position.set(0, plinthH + totalH, 0);
    group.add(skylight);

    // Atrium skybridges & crossed escalators on intermediate floors
    for (let f = 1; f < floors; f++) {
      const by = plinthH + f * flH;
      // Skybridge crossing the atrium void
      this.addBox(group, skyW, 0.28, 2.6, 0, by + 0.14, 0, frameMat);
      this.addBox(group, skyW, 0.9, 0.04, 0, by + 0.72, 1.3, glassMat);
      this.addBox(group, skyW, 0.9, 0.04, 0, by + 0.72, -1.3, glassMat);

      // Escalator inclined trusses crossing the void
      const dir = f % 2 === 0 ? 1 : -1;
      const escGeom = new THREE.BoxGeometry(1.4, 0.25, skyL * 0.75);
      escGeom.rotateX(dir * 0.45);
      escGeom.translate(dir * 2.2, by - flH * 0.5, 0);
      const escMesh = new THREE.Mesh(escGeom, frameMat);
      group.add(escMesh);
    }

    // 5. Modern Flat Roof with Parapet & Coping
    this.buildModernFlatRoofWithOverhang(group, w + 1.2, l + 1.2, plinthH + totalH, frameMat, concreteMat);
  }

  // 8. MALL OPEN PLAZA (Split Retail Wings, Central Promenade, Double Skybridges, Green Planters)
  private static buildMallOpenPlaza(
    group: THREE.Group,
    bld: BuildingInstance,
    item?: BuildingCatalogItem
  ): void {
    const w = bld.width;
    const l = bld.length;
    const flH = bld.floorHeight || 5.4;
    const floors = Math.max(2, bld.floorCount || 3);
    const totalH = flH * floors;

    const concreteMat = this.getMaterial('concrete_board');
    const frameMat = this.getMaterial('frame');
    const glassMat = this.getMaterial('glass');
    const plinthMat = this.getMaterial('stone_plinth');

    const plinthH = 0.35;
    this.addBox(group, w + 0.8, plinthH, l + 0.8, 0, plinthH * 0.5, 0, plinthMat);

    // Promenade width
    const promW = 6.0;
    const wingW = (w - promW) * 0.5;

    // West Wing (Hollow Shell with 3.6m open portal)
    const westWingGroup = new THREE.Group();
    this.buildHollowPerimeterShell(westWingGroup, wingW, totalH, l, plinthH, concreteMat, true, 3.6, 4.0, floors, flH);
    westWingGroup.position.set(-w * 0.5 + wingW * 0.5, 0, 0);
    group.add(westWingGroup);

    // East Wing (Hollow Shell with 3.6m open portal)
    const eastWingGroup = new THREE.Group();
    this.buildHollowPerimeterShell(eastWingGroup, wingW, totalH, l, plinthH, concreteMat, true, 3.6, 4.0, floors, flH);
    eastWingGroup.position.set(w * 0.5 - wingW * 0.5, 0, 0);
    group.add(eastWingGroup);

    // Central Pedestrian Promenade Paving
    this.addBox(group, promW, 0.05, l, 0, plinthH + 0.025, 0, this.getMaterial('paving'));

    // Skybridges crossing the promenade
    for (let f = 1; f < floors; f++) {
      const bridgeY = plinthH + f * flH;
      this.addBox(group, promW + 0.4, 0.3, 3.6, 0, bridgeY + 0.15, 0, frameMat);
      this.addBox(group, promW + 0.4, 0.9, 0.04, 0, bridgeY + 0.75, 1.8, glassMat);
      this.addBox(group, promW + 0.4, 0.9, 0.04, 0, bridgeY + 0.75, -1.8, glassMat);
    }

    // Glass Balconies with Sky Planters on each floor
    for (let f = 1; f < floors; f++) {
      const balcY = plinthH + f * flH;
      const balc1 = TectonicComponents.buildGlassBalconyWithPlanter(wingW * 0.6, 1.8);
      balc1.position.set(-w * 0.5 + wingW * 0.5, balcY, l * 0.5 + 0.9);
      group.add(balc1);

      const balc2 = TectonicComponents.buildGlassBalconyWithPlanter(wingW * 0.6, 1.8);
      balc2.position.set(w * 0.5 - wingW * 0.5, balcY, l * 0.5 + 0.9);
      group.add(balc2);
    }

    this.buildModernFlatRoofWithOverhang(group, w + 0.8, l + 0.8, plinthH + totalH, frameMat, concreteMat);
  }

  // 9. COURTYARD BLOCK (Residential/Kos Courtyard, Hollow Perimeter, Planter Balconies)
  private static buildCourtyardBlock(
    group: THREE.Group,
    bld: BuildingInstance,
    item?: BuildingCatalogItem
  ): void {
    const w = bld.width;
    const l = bld.length;
    const flH = bld.floorHeight || 4.2;
    const floors = Math.max(2, bld.floorCount || 3);
    const totalH = flH * floors;

    const plasterMat = this.getMaterial(bld.wallMaterial, bld.wallColor);
    const plinthMat = this.getMaterial('stone_plinth');
    const resolvedRoofColorCb = bld.roofColor || bld.userData?.roofColor;
    const roofMat = this.getMaterial('clay_tile', resolvedRoofColorCb);

    const plinthH = 0.35;
    this.addBox(group, w + 0.6, plinthH, l + 0.6, 0, plinthH * 0.5, 0, plinthMat);

    // Hollow Perimeter Shell with 3.4m Open Portal into Inner Courtyard
    this.buildHollowPerimeterShell(group, w, totalH, l, plinthH, plasterMat, true, 3.4, 3.8, floors, flH);

    // Glass Balconies with Sky Planters on each floor
    for (let f = 1; f < floors; f++) {
      const fy = plinthH + f * flH;
      const balc = TectonicComponents.buildGlassBalconyWithPlanter(w * 0.45, 1.8);
      balc.position.set(0, fy, l * 0.5 + 0.9);
      group.add(balc);
    }

    // Timber Louver Screen for courtyard privacy
    const louver = TectonicComponents.buildTimberLouverScreen(w * 0.4, totalH * 0.8, 12, 25);
    louver.position.set(-w * 0.25, plinthH + totalH * 0.1, l * 0.5 + 0.05);
    group.add(louver);

    this.buildModernHipRoof(group, w + 1.4, l + 1.4, plinthH + totalH, 2.2, roofMat);
  }

  // 10. PODIUM TOWER (Grand Canopy, Articulated Glass Tower, Hollow Podiums)
  private static buildPodiumTower(
    group: THREE.Group,
    bld: BuildingInstance,
    item?: BuildingCatalogItem
  ): void {
    const w = bld.width;
    const l = bld.length;
    const flH = bld.floorHeight || 4.8;
    const floors = Math.max(3, bld.floorCount || 4);

    const concreteMat = this.getMaterial('concrete');
    const frameMat = this.getMaterial('frame');
    const plinthMat = this.getMaterial('stone_plinth');

    const plinthH = 0.4;
    this.addBox(group, w + 0.6, plinthH, l + 0.6, 0, plinthH * 0.5, 0, plinthMat);

    const podiumFloors = Math.min(2, Math.max(1, Math.floor(floors / 2)));
    const podiumH = flH * podiumFloors;

    // Hollow Podium Base with Grand 4.5m Open Portal
    this.buildHollowPerimeterShell(group, w, podiumH, l, plinthH, concreteMat, true, 4.5, 4.2, podiumFloors, flH);

    // Grand Entrance Cantilever Canopy with Warm Soffit
    const canopy = TectonicComponents.buildCantileverCanopyWithSoffit(w * 0.55, 3.2, 0.25);
    canopy.position.set(0, plinthH + 4.0, l * 0.5 + 1.6);
    group.add(canopy);

    const towerFloors = floors - podiumFloors;
    if (towerFloors > 0) {
      const towerW = w * 0.75;
      const towerL = l * 0.75;
      const towerH = flH * towerFloors;
      const towerBaseY = plinthH + podiumH;

      // Hollow Upper Tower Shell
      this.buildHollowPerimeterShell(group, towerW, towerH, towerL, towerBaseY, concreteMat, false, 3.0, 3.0, towerFloors, flH);

      // Ribbon Curtain Wall Panels on Tower Facades
      for (let tf = 0; tf < towerFloors; tf++) {
        const tfY = towerBaseY + tf * flH;
        const curtain = TectonicComponents.buildMullionCurtainWall(towerW * 0.8, flH * 0.7, 6, 2, 0.14, undefined, undefined, tf * 17 + 1);
        curtain.position.set(0, tfY, towerL * 0.5 + 0.05);
        group.add(curtain);
      }

      this.buildModernFlatRoofWithOverhang(group, towerW + 0.8, towerL + 0.8, towerBaseY + towerH, frameMat, concreteMat);
    } else {
      this.buildModernFlatRoofWithOverhang(group, w + 0.8, l + 0.8, plinthH + podiumH, frameMat, concreteMat);
    }
  }

  // 11. ARCADE SHOPHOUSE (Pedestrian Arcade Colonnade, Open Storefront, Upper Balconies)
  private static buildArcadeShophouse(
    group: THREE.Group,
    bld: BuildingInstance,
    item?: BuildingCatalogItem
  ): void {
    const w = bld.width;
    const l = bld.length;
    const flH = bld.floorHeight || 4.5;
    const floors = Math.max(2, bld.floorCount || 2);
    const totalH = flH * floors;

    const plasterMat = this.getMaterial(bld.wallMaterial, bld.wallColor);
    const frameMat = this.getMaterial('frame');
    const plinthMat = this.getMaterial('stone_plinth');

    const plinthH = 0.35;
    this.addBox(group, w + 0.6, plinthH, l + 0.6, 0, plinthH * 0.5, 0, plinthMat);

    // Hollow Multi-Floor Shell with 3.8m Open Storefront Portal
    this.buildHollowPerimeterShell(group, w, totalH, l, plinthH, plasterMat, true, 3.8, 3.8, floors, flH);

    // Front Arcade Colonnade (Covered walkway columns)
    const colSize = 0.28;
    const colCount = Math.max(2, Math.round(w / 3.5));
    const stepX = (w - colSize) / (colCount - 1);
    for (let c = 0; c < colCount; c++) {
      const cx = -w * 0.5 + colSize * 0.5 + c * stepX;
      this.addBox(group, colSize, flH, colSize, cx, plinthH + flH * 0.5, l * 0.5 + 1.2, frameMat);
    }

    // Arcade Overhang Canopy with Warm Wood Soffit + Ground Arcade Ceiling Glow
    const arcadeCanopy = TectonicComponents.buildCantileverCanopyWithSoffit(w, 1.8, 0.22);
    arcadeCanopy.position.set(0, plinthH + flH, l * 0.5 + 0.9);
    group.add(arcadeCanopy);

    const upperGlassMat = this.getMaterial('glass');
    const upperWinH = Math.min(2.1, flH * 0.50);
    const frontWinW = Math.min(2.0, Math.max(1.0, w * 0.28));
    const sideWinW = Math.min(1.6, Math.max(0.9, l * 0.22));
    const backWinW = Math.min(1.8, Math.max(0.9, w * 0.26));

    // Upper Floor Glazed Windows & Balconies with Planters
    for (let f = 1; f < floors; f++) {
      const fy = plinthH + f * flH;
      const winY = fy + flH * 0.48;
      if (w >= 5.2) {
        this.createWindowAssembly(group, frontWinW, upperWinH, -w * 0.23, winY, l * 0.5 + 0.02, frameMat, upperGlassMat, false);
        this.createWindowAssembly(group, frontWinW, upperWinH, w * 0.23, winY, l * 0.5 + 0.02, frameMat, upperGlassMat, false);
      } else {
        this.createWindowAssembly(group, frontWinW, upperWinH, 0, winY, l * 0.5 + 0.02, frameMat, upperGlassMat, false);
      }
      this.createWindowAssembly(group, sideWinW, upperWinH, -w * 0.5 - 0.01, winY, -l * 0.22, frameMat, upperGlassMat, false, false, 'x');
      this.createWindowAssembly(group, sideWinW, upperWinH, -w * 0.5 - 0.01, winY, l * 0.22, frameMat, upperGlassMat, false, false, 'x');
      this.createWindowAssembly(group, sideWinW, upperWinH, w * 0.5 + 0.01, winY, -l * 0.22, frameMat, upperGlassMat, false, false, 'x');
      this.createWindowAssembly(group, sideWinW, upperWinH, w * 0.5 + 0.01, winY, l * 0.22, frameMat, upperGlassMat, false, false, 'x');
      this.createWindowAssembly(group, backWinW, upperWinH, -w * 0.24, winY, -l * 0.5 - 0.01, frameMat, upperGlassMat, false, false, 'z');
      this.createWindowAssembly(group, backWinW, upperWinH, w * 0.24, winY, -l * 0.5 - 0.01, frameMat, upperGlassMat, false, false, 'z');

      const balc = TectonicComponents.buildGlassBalconyWithPlanter(w * 0.7, 1.6);
      balc.position.set(0, fy, l * 0.5 + 0.8);
      group.add(balc);
    }

    this.buildModernFlatRoofWithOverhang(group, w + 0.6, l + 0.6, plinthH + totalH, frameMat, plasterMat);
  }

  // 12. PENDOPO OPEN (Saka Guru Pillars, Stepped Umpak Stones, Open Verandah)
  private static buildPendopoOpen(
    group: THREE.Group,
    bld: BuildingInstance,
    item?: BuildingCatalogItem
  ): void {
    const w = bld.width;
    const l = bld.length;
    const h = bld.floorHeight || 5.5;

    const woodMat = this.getMaterial('wood');
    const plinthMat = this.getMaterial('stone_plinth');
    const roofMat = this.getMaterial('clay_tile', bld.roofColor || bld.userData?.roofColor);

    const plinthH = 0.5;
    this.addBox(group, w + 0.8, plinthH, l + 0.8, 0, plinthH * 0.5, 0, plinthMat);

    // Central Soko Guru Master Pillars with Stepped Umpak Stones
    const sgW = w * 0.38;
    const sgL = l * 0.38;
    const sgColSize = 0.32;
    const umpakSize = 0.52;
    const umpakH = 0.35;

    const corners = [
      [-sgW * 0.5, -sgL * 0.5],
      [sgW * 0.5, -sgL * 0.5],
      [-sgW * 0.5, sgL * 0.5],
      [sgW * 0.5, sgL * 0.5]
    ];

    for (const [cx, cz] of corners) {
      this.addBox(group, umpakSize, umpakH, umpakSize, cx, plinthH + umpakH * 0.5, cz, plinthMat);
      this.addBox(group, sgColSize, h - umpakH, sgColSize, cx, plinthH + umpakH + (h - umpakH) * 0.5, cz, woodMat);
    }

    // Perimeter Colonnade inset inside eave perimeter
    const perimSize = 0.2;
    const colsX = Math.max(3, Math.round(w / 3.5));
    const colsZ = Math.max(3, Math.round(l / 3.5));
    const colBoundW = w * 0.92;
    const colBoundL = l * 0.92;
    const stepX = (colBoundW - perimSize) / (colsX - 1);
    const stepZ = (colBoundL - perimSize) / (colsZ - 1);

    for (let ix = 0; ix < colsX; ix++) {
      const px = -colBoundW * 0.5 + perimSize * 0.5 + ix * stepX;
      this.addBox(group, perimSize, h * 0.85, perimSize, px, plinthH + (h * 0.85) * 0.5, -colBoundL * 0.5 + perimSize * 0.5, woodMat);
      this.addBox(group, perimSize, h * 0.85, perimSize, px, plinthH + (h * 0.85) * 0.5, colBoundL * 0.5 - perimSize * 0.5, woodMat);
    }
    for (let iz = 1; iz < colsZ - 1; iz++) {
      const pz = -colBoundL * 0.5 + perimSize * 0.5 + iz * stepZ;
      this.addBox(group, perimSize, h * 0.85, perimSize, -colBoundW * 0.5 + perimSize * 0.5, plinthH + (h * 0.85) * 0.5, pz, woodMat);
      this.addBox(group, perimSize, h * 0.85, perimSize, colBoundW * 0.5 - perimSize * 0.5, plinthH + (h * 0.85) * 0.5, pz, woodMat);
    }

    const rw = w + 2.4;
    const rl = l + 2.4;
    const roofY = plinthH + h * 0.85;
    const roofStyle = bld.roofType || item?.roofStyle || 'hip';
    const pendopoRoofGroup = new THREE.Group();
    if (roofStyle === 'joglo') {
      RoofMeshBuilder.buildJogloRoof(pendopoRoofGroup, rw, rl, roofY, roofMat);
    } else if (roofStyle === 'gable') {
      this.buildModernGableRoof(pendopoRoofGroup, rw, rl, roofY, 2.2, roofMat);
    } else if (roofStyle === 'arched_vault') {
      this.buildArchedVaultRoof(pendopoRoofGroup, rw, rl, roofY, 2.4, roofMat);
    } else {
      this.buildModernHipRoof(pendopoRoofGroup, rw, rl, roofY, 2.4, roofMat);
    }
    this.markSubPart(pendopoRoofGroup, 'roof_crown');
    group.add(pendopoRoofGroup);
  }

  // 13. STILTED HOUSE (Tropical Timber Stilt House with Elevated Porch)
  private static buildStiltedHouse(
    group: THREE.Group,
    bld: BuildingInstance,
    item?: BuildingCatalogItem
  ): void {
    const w = bld.width;
    const l = bld.length;
    const h = bld.floorHeight || 4.2;

    const woodMat = this.getMaterial('wood');
    const darkWoodMat = this.getMaterial('wood_slat');
    const roofMat = this.getMaterial('clay_tile', bld.roofColor || bld.userData?.roofColor);
    const plinthMat = this.getMaterial('stone_plinth');

    const stiltH = 1.8;
    const stiltSize = 0.25;
    const colsX = Math.max(3, Math.round(w / 3));
    const colsZ = Math.max(3, Math.round(l / 3));
    const stepX = (w - stiltSize) / (colsX - 1);
    const stepZ = (l - stiltSize) / (colsZ - 1);

    for (let ix = 0; ix < colsX; ix++) {
      for (let iz = 0; iz < colsZ; iz++) {
        const sx = -w * 0.5 + stiltSize * 0.5 + ix * stepX;
        const sz = -l * 0.5 + stiltSize * 0.5 + iz * stepZ;
        this.addBox(group, 0.45, 0.25, 0.45, sx, 0.125, sz, plinthMat);
        this.addBox(group, stiltSize, stiltH - 0.25, stiltSize, sx, 0.25 + (stiltH - 0.25) * 0.5, sz, woodMat);
      }
    }

    const floorY = stiltH;
    this.addBox(group, w + 0.3, 0.25, l + 0.3, 0, floorY + 0.125, 0, woodMat);

    // Hollow shell on stilts with 2.8m open entrance portal
    this.buildHollowPerimeterShell(group, w, h, l, floorY + 0.25, darkWoodMat, true, 2.8, 3.2, 1, h);

    // Access stairs
    const stairSteps = 10;
    for (let s = 0; s < stairSteps; s++) {
      const sy = (s / stairSteps) * stiltH;
      const sz = l * 0.5 + 0.2 + (s / stairSteps) * 2.0;
      this.addBox(group, 1.2, 0.12, 0.35, w * 0.3, sy + 0.06, sz, woodMat);
    }

    const rw = w + 1.8;
    const rl = l + 1.8;
    this.buildModernGableRoof(group, rw, rl, floorY + 0.25 + h, 2.2, roofMat);
  }

  // 14. TRANSIT CANOPY (Glass Vaulted Sheltered Transit Platform)
  private static buildTransitCanopy(
    group: THREE.Group,
    bld: BuildingInstance,
    item?: BuildingCatalogItem
  ): void {
    const w = bld.width;
    const l = bld.length;
    const h = bld.floorHeight || 4.5;

    const frameMat = this.getMaterial('frame');
    const glassMat = this.getMaterial('glass');
    const plinthMat = this.getMaterial('stone_plinth');
    const yellowMat = this.getMaterial('plaster', '#eab308');
    const woodMat = this.getMaterial('wood');

    const platH = 0.45;
    this.addBox(group, w, platH, l, 0, platH * 0.5, 0, plinthMat);
    this.addBox(group, 0.5, 0.03, l, w * 0.5 - 0.25, platH + 0.015, 0, yellowMat);

    const pylonCount = Math.max(2, Math.round(l / 4.5));
    const stepZ = (l - 2.5) / (pylonCount - 1);
    for (let p = 0; p < pylonCount; p++) {
      const pz = -l * 0.5 + 1.25 + p * stepZ;
      this.addBox(group, 0.25, h, 0.25, -w * 0.2, platH + h * 0.5, pz, frameMat);
      this.addBox(group, w * 0.95, 0.18, 0.25, 0, platH + h, pz, frameMat);
    }

    // Glass Roof Vault
    const rw = w + 1.2;
    const rl = l + 0.8;
    this.addBox(group, rw, 0.1, rl, 0, platH + h + 0.05, 0, glassMat);
    this.addBox(group, rw + 0.1, 0.14, 0.12, 0, platH + h + 0.05, rl * 0.5, frameMat);
    this.addBox(group, rw + 0.1, 0.14, 0.12, 0, platH + h + 0.05, -rl * 0.5, frameMat);

    // Platform benches & timetable display
    this.addBox(group, 0.6, 0.48, l * 0.4, -w * 0.2, platH + 0.24, 0, woodMat);
    this.addBox(group, 0.12, 2.0, 1.0, -w * 0.35, platH + 1.0, -l * 0.35, frameMat);
  }

  // 15. PARAMETRIC STANDARD BUILDING (Enterable Hollow Shell, Modern Cantilever Canopy, Balconies)
  private static buildParametricStandardBuilding(
    group: THREE.Group,
    bld: BuildingInstance,
    item?: BuildingCatalogItem
  ): void {
    const w = bld.width;
    const l = bld.length;
    const flH = bld.floorHeight || 4.2;
    const floors = Math.max(1, bld.floorCount || 1);
    const totalH = flH * floors;

    const plasterMat = this.getMaterial(bld.wallMaterial || item?.defaultWallMaterial || 'plaster', bld.wallColor || item?.defaultWallColor);
    const concreteMat = this.getMaterial('concrete_board');
    const plinthMat = this.getMaterial('stone_plinth');
    const frameMat = this.getMaterial('frame');
    const glassMat = this.getMaterial('glass');
    const resolvedRoofMatKey =
      bld.roofMaterial === 'clay_tile'
        ? 'roof_tile'
        : bld.roofMaterial || item?.defaultRoofMaterial || 'metal';
    const roofMat = this.getMaterial(resolvedRoofMatKey, bld.roofColor || bld.userData?.roofColor);

    const plinthH = 0.35;
    this.addBox(group, w + 0.5, plinthH, l + 0.5, 0, plinthH * 0.5, 0, plinthMat);

    if (floors >= 6) {
      // High-Rise Articulation: Podium (fl 1-2) + Tower with setback (fl 3..N) + Penthouse Crown
      const podiumFloors = 2;
      const podiumH = flH * podiumFloors;
      this.buildHollowPerimeterShell(group, w, podiumH, l, plinthH, plasterMat, true, 4.5, 4.0, podiumFloors, flH);

      const canopy = TectonicComponents.buildCantileverCanopyWithSoffit(Math.min(w * 0.6, 5.0), 2.8, 0.22);
      canopy.position.set(0, plinthH + 3.8, l * 0.5 + 1.4);
      group.add(canopy);

      const towerFloors = floors - podiumFloors;
      const setback = 0.8;
      const towerW = Math.max(6, w - setback * 2);
      const towerL = Math.max(6, l - setback * 2);
      const towerH = flH * towerFloors;
      const towerBaseY = plinthH + podiumH;

      this.buildHollowPerimeterShell(group, towerW, towerH, towerL, towerBaseY, plasterMat, false, 3.0, 3.0, towerFloors, flH);

      for (let tf = 0; tf < towerFloors; tf++) {
        const tfY = towerBaseY + tf * flH;
        const curtain = TectonicComponents.buildMullionCurtainWall(towerW * 0.8, flH * 0.65, 4, 2, 0.14, undefined, undefined, tf * 17 + 1);
        curtain.position.set(0, tfY, towerL * 0.5 + 0.04);
        group.add(curtain);

        const balc = TectonicComponents.buildGlassBalconyWithPlanter(towerW * 0.6, 1.2);
        balc.position.set(0, tfY, towerL * 0.5 + 0.6);
        group.add(balc);
      }

      // Roof Penthouse Core & Crown
      const roofY = towerBaseY + towerH;
      this.buildModernFlatRoofWithOverhang(group, towerW + 0.6, towerL + 0.6, roofY, frameMat, concreteMat);

      const pentW = Math.min(towerW * 0.4, 5.0);
      const pentL = Math.min(towerL * 0.4, 5.0);
      this.addBox(group, pentW, 3.2, pentL, 0, roofY + 1.6, 0, concreteMat);
      this.addBox(group, towerW * 0.85, 0.2, towerL * 0.85, 0, roofY + 3.2, 0, frameMat);
      return;
    }

    // 1. Hollow Walkable Shell with Open Entrance Portal
    const portalW = Math.min(3.4, Math.max(2.4, w - 3.0));
    this.buildHollowPerimeterShell(group, w, totalH, l, plinthH, plasterMat, true, portalW, 3.6, floors, flH);

    // 2. Cantilevered Entrance Canopy with Warm Wood Soffit centered over portal
    const canopy = TectonicComponents.buildCantileverCanopyWithSoffit(Math.min(w * 0.6, portalW + 1.0), 2.2, 0.18);
    canopy.position.set(0, plinthH + 3.4, l * 0.5 + 1.1);
    group.add(canopy);

    // 3. Modern Window Assemblies on front (flanking doorway on floor 0), side (+-X), and rear (-Z) walls
    const flankSpan = Math.max(0.8, (w - portalW) * 0.5 - 0.3);
    const flankCenter = portalW * 0.5 + flankSpan * 0.5 + 0.15;
    const sideWinW = Math.min(2.2, Math.max(1.2, l * 0.18));
    const backWinW = Math.min(2.4, Math.max(1.3, w * 0.24));

    for (let f = 0; f < floors; f++) {
      const fy = plinthH + f * flH + flH * 0.52;
      if (f === 0) {
        if (flankSpan >= 1.1) {
          const fw = Math.min(2.4, flankSpan - 0.15);
          this.createWindowAssembly(group, fw, flH * 0.48, -flankCenter, fy, l * 0.5 + 0.02, frameMat, glassMat, false);
          this.createWindowAssembly(group, fw, flH * 0.48, flankCenter, fy, l * 0.5 + 0.02, frameMat, glassMat, false);
        }
      } else {
        this.createWindowAssembly(group, w * 0.65, flH * 0.52, 0, fy, l * 0.5 + 0.02, frameMat, glassMat, false);
      }

      this.createWindowAssembly(group, sideWinW, flH * 0.48, -w * 0.5 - 0.01, fy, -l * 0.24, frameMat, glassMat, false, false, 'x');
      this.createWindowAssembly(group, sideWinW, flH * 0.48, -w * 0.5 - 0.01, fy, l * 0.24, frameMat, glassMat, false, false, 'x');
      this.createWindowAssembly(group, sideWinW, flH * 0.48, w * 0.5 + 0.01, fy, -l * 0.24, frameMat, glassMat, false, false, 'x');
      this.createWindowAssembly(group, sideWinW, flH * 0.48, w * 0.5 + 0.01, fy, l * 0.24, frameMat, glassMat, false, false, 'x');
      this.createWindowAssembly(group, backWinW, flH * 0.48, -w * 0.25, fy, -l * 0.5 - 0.01, frameMat, glassMat, false, false, 'z');
      this.createWindowAssembly(group, backWinW, flH * 0.48, w * 0.25, fy, -l * 0.5 - 0.01, frameMat, glassMat, false, false, 'z');
    }

    // 4. Cantilevered Glass Balconies with Hanging Planters on upper floors
    for (let f = 1; f < floors; f++) {
      const fy = plinthH + f * flH;
      const balcony = TectonicComponents.buildGlassBalconyWithPlanter(Math.min(w * 0.5, 4.0), 1.6);
      balcony.position.set(0, fy, l * 0.5 + 0.8);
      group.add(balcony);
    }

    const roofStyle = bld.roofType || item?.roofStyle || item?.defaultRoofType || 'flat_parapet';
    const overhang = bld.roofOverhang || item?.defaultOverhang || 1.2;
    const rw = w + overhang * 2;
    const rl = l + overhang * 2;
    const roofBaseY = plinthH + totalH;
    const roofGroup = new THREE.Group();

    switch (roofStyle) {
      case 'sawtooth':
        this.buildSawtoothRoof(roofGroup, rw, rl, roofBaseY, 1.8, 3, roofMat, glassMat);
        break;
      case 'arched_vault':
        this.buildArchedVaultRoof(roofGroup, rw, rl, roofBaseY, 2.2, roofMat);
        break;
      case 'shed_industrial':
        this.buildShedRoof(roofGroup, rw, rl, roofBaseY, 1.6, roofMat);
        break;
      case 'butterfly':
        this.buildButterflyRoof(roofGroup, rw, rl, roofBaseY, 1.4, roofMat);
        break;
      case 'gable':
        this.buildModernGableRoof(roofGroup, rw, rl, roofBaseY, 1.8, roofMat);
        break;
      case 'joglo':
        RoofMeshBuilder.buildJogloRoof(roofGroup, rw, rl, roofBaseY, roofMat);
        break;
      case 'hip':
      case 'limasan':
        this.buildModernHipRoof(roofGroup, rw, rl, roofBaseY, 2.0, roofMat);
        break;
      case 'flat':
      case 'flat_parapet':
      default:
        this.buildModernFlatRoofWithOverhang(roofGroup, rw, rl, roofBaseY, frameMat, concreteMat);
        break;
    }
    this.markSubPart(roofGroup, 'roof_crown');
    group.add(roofGroup);
  }

  // 15. TELECOM TOWER (High-rise Steel Lattice Mast, Multiple Antenna Galleries, Equipment Shelter)
  private static buildTelecomTower(
    group: THREE.Group,
    bld: BuildingInstance,
    item?: BuildingCatalogItem
  ): void {
    const w = bld.width;
    const l = bld.length;
    const totalH = Math.max(bld.floorHeight || 24, 20);

    const steelMat = this.getMaterial('frame');
    const redMat = this.getMaterial('plaster', '#dc2626');
    const whiteMat = this.getMaterial('plaster', '#f8fafc');
    const concreteMat = this.getMaterial('concrete');
    const plinthMat = this.getMaterial('stone_plinth');

    // 1. Concrete ground pad
    const plinthH = 0.5;
    this.addBox(group, w, plinthH, l, 0, plinthH * 0.5, 0, plinthMat);

    // 2. Equipment shelter cabin
    const shelterW = Math.min(w * 0.45, 4.5);
    const shelterL = Math.min(l * 0.45, 4.5);
    const shelterH = 3.2;
    this.addBox(group, shelterW, shelterH, shelterL, -w * 0.22, plinthH + shelterH * 0.5, -l * 0.22, concreteMat);

    // 3. Four corner lattice legs tapering from bottom to top
    const baseSpan = Math.min(w, l) * 0.35;
    const topSpan = baseSpan * 0.3;
    const legThick = 0.25;
    const tiers = 6;
    const tierH = totalH / tiers;

    for (let t = 0; t < tiers; t++) {
      const y0 = plinthH + t * tierH;
      const y1 = plinthH + (t + 1) * tierH;
      const r0 = baseSpan - (t / tiers) * (baseSpan - topSpan);
      const r1 = baseSpan - ((t + 1) / tiers) * (baseSpan - topSpan);
      const tierMat = t % 2 === 0 ? redMat : whiteMat;

      // 4 Corner vertical posts
      const corners = [
        [-1, -1],
        [1, -1],
        [1, 1],
        [-1, 1]
      ];
      for (const [cx, cz] of corners) {
        const xAvg = (cx * (r0 + r1)) * 0.5;
        const zAvg = (cz * (r0 + r1)) * 0.5;
        this.addBox(group, legThick, tierH, legThick, xAvg, (y0 + y1) * 0.5, zAvg, tierMat);
      }

      // Horizontal perimeter belt beams
      this.addBox(group, r1 * 2, 0.15, 0.15, 0, y1, -r1, steelMat);
      this.addBox(group, r1 * 2, 0.15, 0.15, 0, y1, r1, steelMat);
      this.addBox(group, 0.15, 0.15, r1 * 2, -r1, y1, 0, steelMat);
      this.addBox(group, 0.15, 0.15, r1 * 2, r1, y1, 0, steelMat);

      // Diagonal cross-bracing
      this.addBox(group, r1 * 2.2, 0.1, 0.1, 0, (y0 + y1) * 0.5, -r0, steelMat, 0, 0, 0.55);
      this.addBox(group, r1 * 2.2, 0.1, 0.1, 0, (y0 + y1) * 0.5, r0, steelMat, 0, 0, -0.55);
    }

    // 4. Upper platform & antenna gallery
    const platY = plinthH + totalH * 0.82;
    this.addBox(group, topSpan * 3.0, 0.2, topSpan * 3.0, 0, platY, 0, steelMat);
    this.addBox(group, topSpan * 3.0, 1.1, 0.08, 0, platY + 0.6, -topSpan * 1.5, steelMat);
    this.addBox(group, topSpan * 3.0, 1.1, 0.08, 0, platY + 0.6, topSpan * 1.5, steelMat);

    // 5. Directional sector panel antennas (white rectangles)
    for (const [ax, az] of [[0, -topSpan * 1.55], [0, topSpan * 1.55], [-topSpan * 1.55, 0], [topSpan * 1.55, 0]]) {
      this.addBox(group, 0.4, 2.2, 0.2, ax, platY + 1.2, az, whiteMat);
    }

    // 6. Microwave dish antennas (circular cylinders)
    this.addCylinder(group, 0.7, 0.7, 0.35, -topSpan * 1.3, platY + 2.0, 0, whiteMat);
    this.addCylinder(group, 0.6, 0.6, 0.35, topSpan * 1.3, platY + 1.2, 0, whiteMat);

    // 7. Lightning arrestor mast at apex
    const mastH = 4.5;
    const mastY = plinthH + totalH;
    this.addCylinder(group, 0.08, 0.12, mastH, 0, mastY + mastH * 0.5, 0, steelMat);
    this.addBox(group, 0.35, 0.35, 0.35, 0, mastY + mastH - 0.2, 0, redMat);
  }

  // 16. MONUMENT OBELISK (Stepped Terraced Base, Central Tapering Shaft, Golden Pinnacle)
  private static buildMonumentObelisk(
    group: THREE.Group,
    bld: BuildingInstance,
    item?: BuildingCatalogItem
  ): void {
    const w = bld.width;
    const l = bld.length;
    const totalH = Math.max(bld.floorHeight || 18, 14);

    const stoneMat = this.getMaterial('stone');
    const plinthMat = this.getMaterial('stone_plinth');
    const goldMat = this.getMaterial('plaster', '#eab308');
    const waterMat = this.getMaterial('concrete', '#0284c7');
    const accentMat = this.getMaterial('plaster', '#0f172a');

    // 1. Broad stepped circular fountain basin
    const baseRadius = Math.min(w, l) * 0.45;
    this.addCylinder(group, baseRadius, baseRadius + 0.5, 0.4, 0, 0.2, 0, plinthMat);
    this.addCylinder(group, baseRadius - 0.4, baseRadius - 0.4, 0.25, 0, 0.35, 0, waterMat);

    // 2. Multi-tiered octagonal pedestal
    this.addBox(group, w * 0.55, 0.6, l * 0.55, 0, 0.7, 0, stoneMat);
    this.addBox(group, w * 0.42, 0.8, l * 0.42, 0, 1.4, 0, accentMat);
    this.addBox(group, w * 0.32, 1.2, l * 0.32, 0, 2.4, 0, stoneMat);

    // 3. Central tapering obelisk shaft
    const shaftBaseY = 3.0;
    const shaftH = totalH - 5.5;
    const shaftW0 = Math.min(w, l) * 0.18;
    const shaftW1 = shaftW0 * 0.55;

    const segs = 5;
    const segH = shaftH / segs;
    for (let s = 0; s < segs; s++) {
      const sw = shaftW0 - (s / segs) * (shaftW0 - shaftW1);
      const sy = shaftBaseY + s * segH + segH * 0.5;
      this.addBox(group, sw, segH, sw, 0, sy, 0, stoneMat);
      if (s > 0) {
        this.addBox(group, sw + 0.1, 0.15, sw + 0.1, 0, shaftBaseY + s * segH, 0, accentMat);
      }
    }

    // 4. Pyramidion / Golden flame pinnacle
    const apexBaseY = shaftBaseY + shaftH;
    this.addBox(group, shaftW1 * 1.2, 0.3, shaftW1 * 1.2, 0, apexBaseY + 0.15, 0, accentMat);
    this.addCylinder(group, 0.05, shaftW1 * 0.6, 2.5, 0, apexBaseY + 1.55, 0, goldMat);
    this.addBox(group, 0.5, 0.5, 0.5, 0, apexBaseY + 2.8, 0, goldMat);
  }

  // 17. STADIUM ARENA (Tiered Seating Bowl, Green Pitch, Aerodynamic Roofs, Floodlight Pylons)
  private static buildStadiumArena(
    group: THREE.Group,
    bld: BuildingInstance,
    item?: BuildingCatalogItem
  ): void {
    const w = bld.width;
    const l = bld.length;
    const totalH = Math.max((bld.floorCount || 3) * (bld.floorHeight || 4.5), 14);

    const concreteMat = this.getMaterial('concrete');
    const plinthMat = this.getMaterial('stone_plinth');
    const frameMat = this.getMaterial('frame');
    const roofMat = this.getMaterial('zinc_roof');
    const grassMat = this.getMaterial('concrete', '#15803d');
    const trackMat = this.getMaterial('plaster', '#b91c1c');

    // 1. Base podium
    const plinthH = 0.5;
    this.addBox(group, w + 1.0, plinthH, l + 1.0, 0, plinthH * 0.5, 0, plinthMat);

    // 2. Interior sports field: Running track and central green pitch
    const fieldW = w * 0.65;
    const fieldL = l * 0.70;
    this.addBox(group, fieldW + 3.0, 0.08, fieldL + 3.0, 0, plinthH + 0.04, 0, trackMat);
    this.addBox(group, fieldW, 0.1, fieldL, 0, plinthH + 0.06, 0, grassMat);

    // 3. Tiered Grandstand seating bowl surrounding the pitch
    const tiers = 4;
    const stepH = (totalH * 0.5) / tiers;
    for (let t = 0; t < tiers; t++) {
      const stepY = plinthH + (t + 1) * stepH;
      const ringW = fieldW + 3.0 + (t + 1) * 2.2;
      const ringL = fieldL + 3.0 + (t + 1) * 2.2;
      this.addBox(group, ringW, stepH, 2.0, 0, stepY - stepH * 0.5, -ringL * 0.5, concreteMat);
      this.addBox(group, ringW, stepH, 2.0, 0, stepY - stepH * 0.5, ringL * 0.5, concreteMat);
      this.addBox(group, 2.0, stepH, ringL, -ringW * 0.5, stepY - stepH * 0.5, 0, concreteMat);
      this.addBox(group, 2.0, stepH, ringL, ringW * 0.5, stepY - stepH * 0.5, 0, concreteMat);
    }

    // 4. Exterior facade perimeter ring with expressed structural colonnade
    const extW = w * 0.98;
    const extL = l * 0.98;
    this.addBox(group, extW, totalH * 0.65, 1.2, 0, plinthH + totalH * 0.325, -extL * 0.5, concreteMat);
    this.addBox(group, extW, totalH * 0.65, 1.2, 0, plinthH + totalH * 0.325, extL * 0.5, concreteMat);
    this.addBox(group, 1.2, totalH * 0.65, extL, -extW * 0.5, plinthH + totalH * 0.325, 0, concreteMat);
    this.addBox(group, 1.2, totalH * 0.65, extL, extW * 0.5, plinthH + totalH * 0.325, 0, concreteMat);

    // 5. Cantilevered aerodynamic stadium roof canopies (East & West)
    const canopyW = w * 0.28;
    const canopyL = l * 0.92;
    const canopyY = plinthH + totalH * 0.85;
    this.addBox(group, canopyW, 0.3, canopyL, -w * 0.32, canopyY, 0, roofMat, 0, 0, -0.15);
    this.addBox(group, canopyW, 0.3, canopyL, w * 0.32, canopyY, 0, roofMat, 0, 0, 0.15);

    // 6. Four corner floodlight towers
    const lightH = totalH * 1.35;
    for (const [lx, lz] of [[-w * 0.46, -l * 0.46], [w * 0.46, -l * 0.46], [-w * 0.46, l * 0.46], [w * 0.46, l * 0.46]]) {
      this.addCylinder(group, 0.3, 0.55, lightH, lx, lightH * 0.5, lz, frameMat);
      this.addBox(group, 2.4, 1.6, 0.6, lx, lightH, lz, frameMat);
      this.addBox(group, 2.2, 1.4, 0.1, lx, lightH, lz + 0.3, this.getMaterial('warm_light'));
    }
  }

  // 18. BRIDGE GIRDER (Massive Abutments, Concrete Piers, Steel Girders, Asphalt Deck, Railings)
  private static buildBridgeGirder(
    group: THREE.Group,
    bld: BuildingInstance,
    item?: BuildingCatalogItem
  ): void {
    const w = bld.width;
    const l = bld.length;
    const h = Math.max(bld.floorHeight || 5.2, 4.5);

    const concreteMat = this.getMaterial('concrete');
    const steelMat = this.getMaterial('dark_ibeam');
    const roadMat = this.getMaterial('concrete', '#1e293b');
    const lineMat = this.getMaterial('plaster', '#f8fafc');

    // 1. Concrete abutments at both longitudinal ends
    const abutmentW = w * 0.95;
    const abutmentL = 3.5;
    this.addBox(group, abutmentW, h, abutmentL, 0, h * 0.5, -l * 0.5 + abutmentL * 0.5, concreteMat);
    this.addBox(group, abutmentW, h, abutmentL, 0, h * 0.5, l * 0.5 - abutmentL * 0.5, concreteMat);

    // 2. Central pier pillars
    const pierH = h * 0.75;
    this.addCylinder(group, 0.8, 1.1, pierH, -w * 0.25, pierH * 0.5, 0, concreteMat);
    this.addCylinder(group, 0.8, 1.1, pierH, w * 0.25, pierH * 0.5, 0, concreteMat);
    this.addBox(group, w * 0.75, 0.6, 2.0, 0, pierH + 0.3, 0, concreteMat);

    // 3. Steel I-Beam longitudinal girders spanning underneath the deck
    const girderSpan = l - 1.0;
    const girderY = h - 0.5;
    for (const gx of [-w * 0.35, -w * 0.12, w * 0.12, w * 0.35]) {
      this.addBox(group, 0.35, 0.7, girderSpan, gx, girderY, 0, steelMat);
    }

    // 4. Bridge deck slab and asphalt roadway surface
    this.addBox(group, w, 0.35, l, 0, h + 0.175, 0, concreteMat);
    this.addBox(group, w * 0.75, 0.04, l, 0, h + 0.37, 0, roadMat);
    this.addBox(group, 0.18, 0.05, l * 0.9, 0, h + 0.38, 0, lineMat);

    // 5. Parapet crash barriers and pedestrian walkways on both sides
    const walkW = (w - w * 0.75) * 0.5;
    this.addBox(group, walkW, 0.15, l, -w * 0.5 + walkW * 0.5, h + 0.42, 0, concreteMat);
    this.addBox(group, walkW, 0.15, l, w * 0.5 - walkW * 0.5, h + 0.42, 0, concreteMat);

    this.addBox(group, 0.12, 1.0, l, -w * 0.5 + 0.06, h + 0.9, 0, steelMat);
    this.addBox(group, 0.12, 1.0, l, w * 0.5 - 0.06, h + 0.9, 0, steelMat);
  }

  // 19. FLYOVER VIADUCT (Hammerhead Piers, Box Girder Superstructure, Asphalt Roadway)
  private static buildFlyoverViaduct(
    group: THREE.Group,
    bld: BuildingInstance,
    item?: BuildingCatalogItem
  ): void {
    const w = bld.width;
    const l = bld.length;
    const h = Math.max((bld.floorCount || 2) * (bld.floorHeight || 4.5), 8.0);

    const concreteMat = this.getMaterial('concrete');
    const roadMat = this.getMaterial('concrete', '#1e293b');
    const barrierMat = this.getMaterial('concrete', '#64748b');
    const lineMat = this.getMaterial('plaster', '#eab308');

    // 1. Massive cylindrical hammerhead concrete piers rising from ground
    const pierH = h - 1.2;
    const pierZOffsets = [-l * 0.32, 0, l * 0.32];
    for (const pz of pierZOffsets) {
      this.addCylinder(group, 0.9, 1.1, pierH, 0, pierH * 0.5, pz, concreteMat);
      this.addBox(group, w * 0.75, 1.2, 2.4, 0, pierH + 0.6, pz, concreteMat);
    }

    // 2. Precast segmental concrete box girder superstructure
    const girderH = 1.6;
    const girderY = h + girderH * 0.5;
    this.addBox(group, w * 0.72, girderH, l, 0, girderY, 0, concreteMat);

    // 3. Cantilevered deck slab and asphalt pavement
    this.addBox(group, w, 0.35, l, 0, h + girderH + 0.175, 0, concreteMat);
    this.addBox(group, w * 0.92, 0.05, l, 0, h + girderH + 0.375, 0, roadMat);

    // Center median barrier
    this.addBox(group, 0.45, 0.75, l, 0, h + girderH + 0.75, 0, barrierMat);
    this.addBox(group, 0.15, 0.06, l * 0.9, -w * 0.22, h + girderH + 0.38, 0, lineMat);
    this.addBox(group, 0.15, 0.06, l * 0.9, w * 0.22, h + girderH + 0.38, 0, lineMat);

    // 4. Outer crash barrier parapets
    this.addBox(group, 0.25, 0.9, l, -w * 0.5 + 0.125, h + girderH + 0.8, 0, barrierMat);
    this.addBox(group, 0.25, 0.9, l, w * 0.5 - 0.125, h + girderH + 0.8, 0, barrierMat);
  }

  // 20. SUBSTATION POWER (Transformer Bays, Radiator Fins, Bushings, Control House, Solar/Bio Unit)
  private static buildSubstationPower(
    group: THREE.Group,
    bld: BuildingInstance,
    item?: BuildingCatalogItem
  ): void {
    const w = bld.width;
    const l = bld.length;
    const h = Math.max(bld.floorHeight || 4.5, 4.0);

    const concreteMat = this.getMaterial('concrete');
    const steelMat = this.getMaterial('frame');
    const metalMat = this.getMaterial('metal_panel');
    const ceramicMat = this.getMaterial('plaster', '#9a3412');
    const plinthMat = this.getMaterial('stone_plinth');
    const solarMat = this.getMaterial('glass', '#0f172a');

    // 1. Crushed gravel / concrete ground pad
    const plinthH = 0.4;
    this.addBox(group, w, plinthH, l, 0, plinthH * 0.5, 0, plinthMat);

    // 2. Relay & Control Building on one quadrant
    const ctrlW = w * 0.38;
    const ctrlL = l * 0.42;
    const ctrlH = h;
    this.addBox(group, ctrlW, ctrlH, ctrlL, -w * 0.26, plinthH + ctrlH * 0.5, -l * 0.24, concreteMat);
    this.addBox(group, ctrlW * 0.5, 2.2, 0.1, -w * 0.26, plinthH + 1.1, -l * 0.24 + ctrlL * 0.5 + 0.05, steelMat);

    // 3. Two large step-down power transformers
    const transW = 3.6;
    const transL = 3.2;
    const transH = 2.8;
    for (const tx of [w * 0.12, w * 0.35]) {
      const ty = plinthH + transH * 0.5;
      this.addBox(group, transW, transH, transL, tx, ty, -l * 0.15, metalMat);
      this.addBox(group, transW + 0.4, transH * 0.75, 0.3, tx, ty, -l * 0.15 + transL * 0.5 + 0.15, steelMat);
      this.addBox(group, transW + 0.4, transH * 0.75, 0.3, tx, ty, -l * 0.15 - transL * 0.5 - 0.15, steelMat);
      for (const bx of [-1.0, 0, 1.0]) {
        this.addCylinder(group, 0.12, 0.18, 1.4, tx + bx, plinthH + transH + 0.7, -l * 0.15, ceramicMat);
      }
    }

    // 4. Overhead steel lattice gantry frames
    const gantryH = h * 1.5;
    this.addCylinder(group, 0.15, 0.2, gantryH, w * 0.05, gantryH * 0.5, l * 0.25, steelMat);
    this.addCylinder(group, 0.15, 0.2, gantryH, w * 0.42, gantryH * 0.5, l * 0.25, steelMat);
    this.addBox(group, w * 0.45, 0.3, 0.3, w * 0.235, gantryH, l * 0.25, steelMat);

    // 5. Ground solar PV array / bio converter unit
    const pvW = w * 0.45;
    const pvL = l * 0.35;
    this.addBox(group, pvW, 0.15, pvL, -w * 0.22, plinthH + 1.2, l * 0.25, solarMat, -0.25, 0, 0);
  }

  // 21. WATER CLARIFIER (Circular Clarifier Tanks, Scraper Bridges, Filtration House)
  private static buildWaterClarifier(
    group: THREE.Group,
    bld: BuildingInstance,
    item?: BuildingCatalogItem
  ): void {
    const w = bld.width;
    const l = bld.length;
    const h = Math.max(bld.floorHeight || 4.8, 4.0);

    const concreteMat = this.getMaterial('concrete');
    const plinthMat = this.getMaterial('stone_plinth');
    const waterMat = this.getMaterial('concrete', '#0284c7');
    const steelMat = this.getMaterial('frame');

    // 1. Concrete facility slab
    const plinthH = 0.4;
    this.addBox(group, w, plinthH, l, 0, plinthH * 0.5, 0, plinthMat);

    // 2. Two circular sedimentation clarifier tanks
    const tankRadius = Math.min(w * 0.32, l * 0.36);
    const tankWallH = 2.4;
    const tankY = plinthH + tankWallH * 0.5;
    const tankOffsets = [-w * 0.22, w * 0.22];

    for (const tx of tankOffsets) {
      this.addCylinder(group, tankRadius, tankRadius, tankWallH, tx, tankY, -l * 0.08, concreteMat);
      this.addCylinder(group, tankRadius - 0.35, tankRadius - 0.35, 0.1, tx, tankY + tankWallH * 0.35, -l * 0.08, waterMat);
      this.addCylinder(group, 0.6, 0.6, tankWallH + 0.6, tx, tankY + 0.3, -l * 0.08, steelMat);
      this.addBox(group, tankRadius * 2.1, 0.3, 0.45, tx, plinthH + tankWallH + 0.2, -l * 0.08, steelMat);
    }

    // 3. Chemical filtration & pump control house
    const houseW = w * 0.65;
    const houseL = l * 0.28;
    const houseH = h;
    const houseZ = l * 0.32;
    this.addBox(group, houseW, houseH, houseL, 0, plinthH + houseH * 0.5, houseZ, concreteMat);

    this.addBox(group, w * 0.5, 0.25, 0.6, 0, plinthH + tankWallH, -l * 0.08, steelMat);
  }

  // 22. SACRED TEMPLE (Candi Bentar Gateway, Multi-Tiered Meru Roofs, Padmasana Shrines)
  private static buildSacredTemple(
    group: THREE.Group,
    bld: BuildingInstance,
    item?: BuildingCatalogItem
  ): void {
    const w = bld.width;
    const l = bld.length;
    const totalH = Math.max(bld.floorHeight || 6.8, 5.0);

    const brickMat = this.getMaterial('brick', '#b45309');
    const stoneMat = this.getMaterial('stone_plinth');
    const teakMat = this.getMaterial('carved_teak');
    const roofMat = this.getMaterial('wood_shingle');
    const goldMat = this.getMaterial('plaster', '#eab308');

    // 1. Terraced stone plinth
    const plinthH = 0.6;
    this.addBox(group, w, plinthH, l, 0, plinthH * 0.5, 0, stoneMat);

    // 2. Candi Bentar (Split Gateway) at front entrance
    const gateW = 2.0;
    const gateH = totalH * 0.85;
    const gateZ = l * 0.5 - 1.2;
    const gap = 2.2;
    this.addBox(group, gateW, gateH * 0.6, 1.4, -gap * 0.5 - gateW * 0.5, plinthH + gateH * 0.3, gateZ, brickMat);
    this.addBox(group, gateW * 0.75, gateH * 0.4, 1.2, -gap * 0.5 - gateW * 0.5, plinthH + gateH * 0.8, gateZ, brickMat);
    this.addBox(group, gateW, gateH * 0.6, 1.4, gap * 0.5 + gateW * 0.5, plinthH + gateH * 0.3, gateZ, brickMat);
    this.addBox(group, gateW * 0.75, gateH * 0.4, 1.2, gap * 0.5 + gateW * 0.5, plinthH + gateH * 0.8, gateZ, brickMat);

    // 3. Multi-tiered Meru shrine tower at rear courtyard
    const meruBaseW = Math.min(w * 0.35, 5.0);
    const meruBaseL = Math.min(l * 0.35, 5.0);
    const meruBaseZ = -l * 0.22;
    this.addBox(group, meruBaseW, 2.0, meruBaseL, 0, plinthH + 1.0, meruBaseZ, teakMat);

    const tiers = 5;
    const meruRoofH = totalH - 2.0;
    const stepH = meruRoofH / tiers;
    for (let t = 0; t < tiers; t++) {
      const tw = meruBaseW * (1.3 - (t / tiers) * 0.8);
      const tl = meruBaseL * (1.3 - (t / tiers) * 0.8);
      const ty = plinthH + 2.0 + t * stepH;
      this.addBox(group, tw, stepH * 0.75, tl, 0, ty + stepH * 0.375, meruBaseZ, roofMat);
    }
    this.addCylinder(group, 0.05, 0.2, 0.8, 0, plinthH + 2.0 + meruRoofH + 0.4, meruBaseZ, goldMat);

    // 4. Padmasana stone shrines on sides
    for (const sx of [-w * 0.28, w * 0.28]) {
      this.addBox(group, 1.4, 2.5, 1.4, sx, plinthH + 1.25, -l * 0.15, stoneMat);
      this.addBox(group, 1.1, 0.8, 1.1, sx, plinthH + 2.9, -l * 0.15, goldMat);
    }
  }

  // 23. CATHEDRAL CHURCH (High Gothic Nave, Tall Bell Tower, Lancet Windows, Cross Apex)
  private static buildCathedralChurch(
    group: THREE.Group,
    bld: BuildingInstance,
    item?: BuildingCatalogItem
  ): void {
    const w = bld.width;
    const l = bld.length;
    const naveH = Math.max(bld.floorHeight || 7.5, 6.0);

    const stoneMat = this.getMaterial('stone');
    const plinthMat = this.getMaterial('stone_plinth');
    const slateMat = this.getMaterial('slate_tile');
    const glassMat = this.getMaterial('glass', '#0284c7');
    const frameMat = this.getMaterial('frame');

    // 1. Stone plinth
    const plinthH = 0.5;
    this.addBox(group, w + 0.6, plinthH, l + 0.6, 0, plinthH * 0.5, 0, plinthMat);

    // 2. Main nave hall
    const naveW = w * 0.62;
    const naveL = l * 0.72;
    const naveZ = -l * 0.08;
    const naveGroup = new THREE.Group();
    const naveFloors = Math.max(2, bld.floorCount || 2);
    this.buildHollowPerimeterShell(naveGroup, naveW, naveH, naveL, plinthH, stoneMat, true, 3.0, 3.2, naveFloors, naveH / naveFloors);
    // Cathedral nave vaulted roof sits at naveH while multi-story stairwell climbs above; leave soffit open for gothic vault headroom
    this.buildModernGableRoof(naveGroup, naveW + 1.2, naveL + 1.0, plinthH + naveH, 3.2, slateMat, true);
    naveGroup.position.set(0, 0, naveZ);
    group.add(naveGroup);

    // Buttresses along side walls & proud stained-glass lancet windows
    const bays = 4;
    const bayStep = naveL / bays;
    for (let b = 0; b <= bays; b++) {
      const bz = naveZ - naveL * 0.5 + b * bayStep;
      this.addBox(group, 0.6, naveH * 0.9, 0.6, -naveW * 0.5 - 0.3, plinthH + naveH * 0.45, bz, stoneMat);
      this.addBox(group, 0.6, naveH * 0.9, 0.6, naveW * 0.5 + 0.3, plinthH + naveH * 0.45, bz, stoneMat);
      if (b < bays) {
        const winZ = bz + bayStep * 0.5;
        this.addBox(group, 0.08, naveH * 0.5, 1.2, -naveW * 0.5 - 0.05, plinthH + naveH * 0.5, winZ, glassMat);
        this.addBox(group, 0.08, naveH * 0.5, 1.2, naveW * 0.5 + 0.05, plinthH + naveH * 0.5, winZ, glassMat);
      }
    }

    // 3. Tall bell tower & spire at front facade
    const towerW = Math.min(w * 0.32, 6.0);
    const towerL = Math.min(l * 0.25, 6.0);
    const towerH = naveH * 1.85;
    const towerZ = l * 0.5 - towerL * 0.5;
    this.addBox(group, towerW, towerH, towerL, 0, plinthH + towerH * 0.5, towerZ, stoneMat);

    const spireH = 5.5;
    const spireBaseY = plinthH + towerH;
    this.addCylinder(group, 0.1, towerW * 0.55, spireH, 0, spireBaseY + spireH * 0.5, towerZ, slateMat);

    const crossY = spireBaseY + spireH + 0.6;
    this.addBox(group, 0.12, 1.4, 0.12, 0, crossY, towerZ, frameMat);
    this.addBox(group, 0.8, 0.12, 0.12, 0, crossY + 0.2, towerZ, frameMat);
  }

  // 24. VIHARA PAGODA (Multi-tier Pagoda, Sweeping Flared Roofs, Crimson Columns, Stupa)
  private static buildViharaPagoda(
    group: THREE.Group,
    bld: BuildingInstance,
    item?: BuildingCatalogItem
  ): void {
    const w = bld.width;
    const l = bld.length;
    const totalH = Math.max((bld.floorCount || 2) * (bld.floorHeight || 5.5), 9.0);

    const stoneMat = this.getMaterial('stone_plinth');
    const yellowMat = this.getMaterial('plaster', '#fef08a');
    const redMat = this.getMaterial('plaster', '#b91c1c');
    const roofMat = this.getMaterial('clay_tile');
    const goldMat = this.getMaterial('plaster', '#eab308');

    // 1. Stepped lotus plinth
    const plinthH = 0.6;
    this.addBox(group, w, plinthH, l, 0, plinthH * 0.5, 0, stoneMat);

    // 2. Multi-tier Pagoda (3 tiers receding upwards)
    const tiers = 3;
    const tierH = totalH / tiers;
    for (let t = 0; t < tiers; t++) {
      const scale = 1.0 - t * 0.22;
      const tw = w * 0.75 * scale;
      const tl = l * 0.75 * scale;
      const ty = plinthH + t * tierH;

      const tierGroup = new THREE.Group();
      this.buildHollowPerimeterShell(tierGroup, tw, tierH * 0.65, tl, ty, yellowMat, t === 0, Math.min(2.6, tw * 0.35), Math.min(2.5, tierH * 0.58), 1, tierH * 0.65);
      group.add(tierGroup);

      for (const [cx, cz] of [[-tw * 0.5, -tl * 0.5], [tw * 0.5, -tl * 0.5], [-tw * 0.5, tl * 0.5], [tw * 0.5, tl * 0.5]]) {
        this.addCylinder(group, 0.18, 0.22, tierH * 0.7, cx, ty + tierH * 0.35, cz, redMat);
      }

      const rw = tw + 1.8;
      const rl = tl + 1.8;
      // Only seal the topmost pagoda tier roof; intermediate pagoda eaves stay open for internal stairwell headroom!
      this.buildModernHipRoof(group, rw, rl, ty + tierH * 0.65, 1.4, roofMat, t < tiers - 1);
    }

    // 3. Ornate gold stupa pinnacle at top apex
    const apexY = plinthH + totalH + 0.8;
    this.addCylinder(group, 0.08, 0.45, 2.0, 0, apexY + 1.0, 0, goldMat);
    this.addBox(group, 0.4, 0.4, 0.4, 0, apexY + 2.2, 0, goldMat);
  }

  // 25. KLENTENG TRADITIONAL (Swallowtail Yanwei Roofs, Dragon Ridges, Red Colonnade, Lanterns)
  private static buildKlentengTraditional(
    group: THREE.Group,
    bld: BuildingInstance,
    item?: BuildingCatalogItem
  ): void {
    const w = bld.width;
    const l = bld.length;
    const h = Math.max(bld.floorHeight || 5.8, 5.0);

    const plinthMat = this.getMaterial('stone_plinth');
    const redMat = this.getMaterial('plaster', '#b91c1c');
    const goldMat = this.getMaterial('plaster', '#eab308');
    const roofMat = this.getMaterial('clay_tile');

    // 1. Terraced stone plinth with dragon-carved entrance steps
    const plinthH = 0.55;
    this.addBox(group, w, plinthH, l, 0, plinthH * 0.5, 0, plinthMat);

    // 2. Main prayer hall
    const hallW = w * 0.78;
    const hallL = l * 0.72;
    const hallZ = -l * 0.06;
    const hallGroup = new THREE.Group();
    const hallFloors = Math.max(1, bld.floorCount || 1);
    this.buildHollowPerimeterShell(hallGroup, hallW, h, hallL, plinthH, redMat, true, 2.8, 3.2, hallFloors, h / hallFloors);
    const rw = hallW + 2.4;
    const rl = hallL + 2.2;
    this.buildModernHipRoof(hallGroup, rw, rl, plinthH + h, 2.2, roofMat);
    hallGroup.position.set(0, 0, hallZ);
    group.add(hallGroup);

    // 3. Colonnaded front porch supported by vibrant red columns
    const porchZ = l * 0.5 - 1.2;
    for (const px of [-hallW * 0.4, -hallW * 0.14, hallW * 0.14, hallW * 0.4]) {
      this.addCylinder(group, 0.35, 0.42, 0.4, px, plinthH + 0.2, porchZ, plinthMat);
      this.addCylinder(group, 0.22, 0.25, h - 0.4, px, plinthH + 0.4 + (h - 0.4) * 0.5, porchZ, redMat);
      this.addBox(group, 0.6, 0.25, 0.6, px, plinthH + h - 0.12, porchZ, goldMat);
    }

    // Upturned sweeping ridge crest with twin dragon ornaments
    const ridgeY = plinthH + h + 2.2;
    this.addBox(group, rw * 0.7, 0.35, 0.3, 0, ridgeY, hallZ, goldMat);
    this.addBox(group, 0.35, 0.8, 0.3, -rw * 0.35, ridgeY + 0.35, hallZ, goldMat, 0, 0, 0.4);
    this.addBox(group, 0.35, 0.8, 0.3, rw * 0.35, ridgeY + 0.35, hallZ, goldMat, 0, 0, -0.4);
    this.addCylinder(group, 0.25, 0.25, 0.5, 0, ridgeY + 0.45, hallZ, redMat);

    // 5. Hanging red lanterns at front veranda
    for (const lx of [-hallW * 0.27, hallW * 0.27]) {
      this.addCylinder(group, 0.3, 0.25, 0.6, lx, plinthH + h - 0.8, porchZ, redMat);
      this.addBox(group, 0.1, 0.2, 0.1, lx, plinthH + h - 1.2, porchZ, goldMat);
    }
  }

  // Roof Builders (Modularized to RoofMeshBuilder)
  private static buildShedRoof(
    group: THREE.Group,
    rw: number,
    rl: number,
    baseY: number,
    roofH: number,
    roofMat: THREE.Material
  ): void {
    RoofMeshBuilder.buildShedRoof(group, rw, rl, baseY, roofH, roofMat);
  }

  private static buildSawtoothRoof(
    group: THREE.Group,
    rw: number,
    rl: number,
    baseY: number,
    roofH: number,
    teethCount: number = 3,
    roofMat: THREE.Material,
    glassMat: THREE.Material
  ): void {
    RoofMeshBuilder.buildSawtoothRoof(group, rw, rl, baseY, roofH, teethCount, roofMat, glassMat);
  }

  private static buildArchedVaultRoof(
    group: THREE.Group,
    rw: number,
    rl: number,
    baseY: number,
    vaultH: number,
    roofMat: THREE.Material
  ): void {
    RoofMeshBuilder.buildArchedVaultRoof(group, rw, rl, baseY, vaultH, roofMat);
  }

  private static buildButterflyRoof(
    group: THREE.Group,
    rw: number,
    rl: number,
    baseY: number,
    roofH: number,
    roofMat: THREE.Material
  ): void {
    RoofMeshBuilder.buildButterflyRoof(group, rw, rl, baseY, roofH, roofMat);
  }

  // Primitive helpers
  private static addStoneReliefBox(
    group: THREE.Group,
    w: number,
    h: number,
    d: number,
    x: number,
    y: number,
    z: number,
    mat: THREE.Material,
    protrusion: number = 0.032
  ): THREE.Mesh {
    const geom = TectonicComponents.build3DStoneReliefGeometry(w, h, d, protrusion);
    geom.translate(x, y, z);
    MaterialLibrary.applyWorldScaleUVs(geom, 1.35);
    const mesh = new THREE.Mesh(geom, mat);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    group.add(mesh);
    return mesh;
  }

  private static addBox(
    group: THREE.Group,
    w: number,
    h: number,
    d: number,
    x: number,
    y: number,
    z: number,
    mat: THREE.Material,
    rotX: number = 0,
    rotY: number = 0,
    rotZ: number = 0
  ): THREE.Mesh {
    const geom = new THREE.BoxGeometry(w, h, d);

    if (rotX || rotY || rotZ) {
      geom.rotateX(rotX);
      geom.rotateY(rotY);
      geom.rotateZ(rotZ);
    }
    geom.translate(x, y, z);
    MaterialLibrary.applyWorldScaleUVs(geom, 3.0);
    const mesh = new THREE.Mesh(geom, mat);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    group.add(mesh);
    return mesh;
  }

  private static addCylinder(
    group: THREE.Group,
    rt: number,
    rb: number,
    h: number,
    x: number,
    y: number,
    z: number,
    mat: THREE.Material
  ): THREE.Mesh {
    const geom = new THREE.CylinderGeometry(rt, rb, h, 16);
    geom.translate(x, y, z);
    const mesh = new THREE.Mesh(geom, mat);
    mesh.userData = { ...mesh.userData, xrayRole: 'column' };
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    group.add(mesh);
    return mesh;
  }

  /**
   * Builds one of the 10 Nusantara & modern multi-part architectural shells (0..9)
   * directly inside C++20/WASM PrefabArchetypeKernel with baked Contact AO.
   */
  public static buildArchetypeShellViaWasm(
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
}
