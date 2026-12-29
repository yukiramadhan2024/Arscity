import * as THREE from 'three';
import { BuildingInstance, BuildingSubPartDimensions, BuildingSubPartType } from '../PrefabTypes';
import { MaterialLibrary } from '../../materials/MaterialLibrary';
import { TectonicComponents } from '../TectonicComponents';
import { FacadeMeshBuilder } from '../builders/FacadeMeshBuilder';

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

export interface CachedBuildingMeta {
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

export interface InteriorEnvelope {
  width: number;
  length: number;
  centerX: number;
  centerZ: number;
  floorBaseY: number;
  skipEnclosedInterior: boolean;
}

let activeBuildTopCeilY: number | undefined = undefined;

export function getActiveBuildTopCeilY(): number | undefined {
  return activeBuildTopCeilY;
}

export function setActiveBuildTopCeilY(y: number | undefined): void {
  activeBuildTopCeilY = y;
}

export function getEffectiveSubParts(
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

export function getCacheKey(bld: BuildingInstance): string {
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
export function getPrefabMaterial(type: string, color?: string): THREE.Material {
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

export function markSubPart(target: THREE.Object3D, partType: BuildingSubPartType): void {
  target.userData.partType = partType;
  target.traverse((child) => {
    if ((child as THREE.Mesh).isMesh || child.userData) {
      child.userData.partType = partType;
    }
  });
}

/**
 * Builds an automatic foundation skirt (talud batu candi / beton) beneath the building.
 */
export function buildFoundationSkirt(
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
export function buildHollowPerimeterShell(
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
    activeBuildTopCeilY
  );
  const defaultPart: BuildingSubPartType = group.userData?.partType || 'main_tower';
  for (let i = startIdx; i < group.children.length; i++) {
    markSubPart(group.children[i], defaultPart);
  }
}

/**
 * Complete Window Assembly with crisp slim frame, glass, and optional louvers
 */
export function createWindowAssembly(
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
export function createPlanterBox(
  group: THREE.Group,
  w: number,
  h: number,
  depth: number,
  posX: number,
  posY: number,
  posZ: number
): void {
  const concreteMat = getPrefabMaterial('concrete_board', '#64748b');
  const foliageMat = getPrefabMaterial('foliage');

  // Concrete trough container
  addBox(group, w, h, depth, posX, posY, posZ, concreteMat);

  // Lush organic tropical foliage bush scaled cleanly to planter trough width & depth
  const baseRadius = Math.max(0.22, w * 0.22);
  const plantGeom = new THREE.DodecahedronGeometry(baseRadius, 1);
  plantGeom.scale((w * 0.48) / baseRadius, 0.55, (depth * 0.55) / baseRadius);
  const plantMesh = new THREE.Mesh(plantGeom, foliageMat);
  plantMesh.position.set(posX, posY + h * 0.5 + 0.15, posZ);
  plantMesh.castShadow = true;
  group.add(plantMesh);
}

export function addStoneReliefBox(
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

export function addBox(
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

export function addCylinder(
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
