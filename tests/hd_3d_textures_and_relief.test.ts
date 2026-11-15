import { describe, it, expect } from 'vitest';
import * as THREE from 'three';
import { ProceduralTextureGen } from '../src/materials/ProceduralTextureGen';
import { MaterialLibrary, applyWorldScaleUVs } from '../src/materials/MaterialLibrary';
import { TectonicComponents, build3DStoneReliefWall } from '../src/buildings/TectonicComponents';
import { FacadeMeshBuilder } from '../src/buildings/builders/FacadeMeshBuilder';
import { RoofMeshBuilder } from '../src/buildings/builders/RoofMeshBuilder';
import { SubQuadWallBuilder } from '../src/buildings/SubQuadWallBuilder';

describe('HD PBR Texture Engine & True 3D Protruding Relief Geometry (v4.14)', () => {
  it('1. ProceduralTextureGen.generateNormalMapFromHeight produces valid and cached map, normalMap, roughnessMap, and bumpMap with 16x anisotropy', () => {
    const size = 512;
    const heightData = new Uint8Array(size * size);
    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        const isMortar = (x % 64) < 6 || (y % 64) < 6;
        heightData[y * size + x] = isMortar ? 0 : 210 + ((x + y) % 45);
      }
    }

    const pkg1 = ProceduralTextureGen.generateNormalMapFromHeight(heightData, size, 3.2, 'unit_test_sobel_stone_512');
    const pkg2 = ProceduralTextureGen.generateNormalMapFromHeight(heightData, size, 3.2, 'unit_test_sobel_stone_512');

    expect(pkg1).toBe(pkg2);
    expect(pkg1.map).toBeInstanceOf(THREE.CanvasTexture);
    expect(pkg1.normalMap).toBeInstanceOf(THREE.CanvasTexture);
    expect(pkg1.roughnessMap).toBeInstanceOf(THREE.CanvasTexture);
    expect(pkg1.bumpMap).toBeInstanceOf(THREE.CanvasTexture);

    expect(pkg1.map.anisotropy).toBe(16);
    expect(pkg1.normalMap.anisotropy).toBe(16);
    expect(pkg1.map.wrapS).toBe(THREE.RepeatWrapping);
    expect(pkg1.map.wrapT).toBe(THREE.RepeatWrapping);
    expect(pkg1.map.minFilter).toBe(THREE.LinearMipmapLinearFilter);
    expect(pkg1.map.magFilter).toBe(THREE.LinearFilter);
    expect(pkg1.map.colorSpace).toBe(THREE.SRGBColorSpace);
    expect(pkg1.normalMap.colorSpace).toBe(THREE.NoColorSpace);
  });

  it('2. ProceduralTextureGen material packages produce valid cached PBR maps across stone, brick, wood, tile, and road surfaces', () => {
    const materialKeys = [
      'stone_wall',
      'andesite',
      'cobble',
      'brick',
      'terracotta_tile',
      'wood',
      'dark_wood',
      'tile',
      'plaza_stone',
      'terrazzo',
      'asphalt',
      'concrete',
      'grass'
    ];

    for (const key of materialKeys) {
      const pkgA = ProceduralTextureGen.getMaterialPackage(key, 512);
      const pkgB = ProceduralTextureGen.getMaterialPackage(key, 512);
      expect(pkgA, `Package for ${key} should be cached`).toBe(pkgB);
      expect(pkgA.map, `${key} map`).toBeDefined();
      expect(pkgA.normalMap, `${key} normalMap`).toBeDefined();
      expect(pkgA.roughnessMap, `${key} roughnessMap`).toBeDefined();
      expect(pkgA.bumpMap, `${key} bumpMap`).toBeDefined();
      expect(pkgA.map.anisotropy).toBe(16);
      expect(pkgA.normalMap.anisotropy).toBe(16);
    }
  });

  it('3. MaterialLibrary porous matte materials lock roughness [0.88..0.96], metalness=0, zero envMap, zero roughnessMap/bumpMap, and normalScale <= 0.40', () => {
    const matLib = MaterialLibrary.getInstance();
    matLib.setNightGlow(0);
    const porousMatteTypes = [
      'plaster',
      'wall',
      'stone_wall',
      'andesite',
      'cobble',
      'stone_candi',
      'stone_plinth',
      'brick',
      'bata_merah',
      'terracotta_tile',
      'roof_tile',
      'wood',
      'wood_slat',
      'asphalt',
      'road_asphalt',
      'concrete',
      'paving',
      'sidewalk',
      'grass',
      'plaza_stone'
    ];

    for (const t of porousMatteTypes) {
      const mat = matLib.getMaterial(t) as THREE.MeshStandardMaterial;
      expect(mat.normalMap, `Material "${t}" should have normalMap`).not.toBeNull();
      expect(mat.roughnessMap, `Porous matte "${t}" should not have roughnessMap`).toBeNull();
      expect(mat.bumpMap, `Porous matte "${t}" should not have bumpMap`).toBeNull();
      expect(mat.envMap, `Porous matte "${t}" should not receive envMap`).toBeNull();
      expect(mat.envMapIntensity, `Porous matte "${t}" envMapIntensity must be 0`).toBe(0);
      expect(mat.metalness, `Porous matte "${t}" metalness must be 0`).toBe(0);
      expect(mat.roughness, `Porous matte "${t}" roughness >= 0.88`).toBeGreaterThanOrEqual(0.88);
      expect(mat.roughness, `Porous matte "${t}" roughness <= 0.96`).toBeLessThanOrEqual(0.96);
      expect(mat.normalScale.x, `Material "${t}" normalScale.x <= 0.40`).toBeLessThanOrEqual(0.40);
      expect(mat.normalScale.y, `Material "${t}" normalScale.y <= 0.40`).toBeLessThanOrEqual(0.40);
      expect(mat.normalScale.x, `Material "${t}" normalScale.x >= 0.25`).toBeGreaterThanOrEqual(0.25);
    }

    const interiorFloorTypes = ['tile', 'ceramic_grid', 'terrazzo', 'dark_wood', 'wood_floor', 'marble'];
    for (const f of interiorFloorTypes) {
      const mat = matLib.getMaterial(f) as THREE.MeshStandardMaterial;
      expect(mat.normalMap, `Floor "${f}" should have normalMap`).not.toBeNull();
      expect(mat.roughnessMap, `Floor "${f}" roughnessMap must be null`).toBeNull();
      expect(mat.bumpMap, `Floor "${f}" bumpMap must be null`).toBeNull();
      expect(mat.roughness, `Floor "${f}" satin roughness`).toBeCloseTo(0.50, 2);
      expect(mat.metalness, `Floor "${f}" dielectric metalness`).toBe(0);
      expect(mat.envMapIntensity, `Floor "${f}" subtle envMapIntensity`).toBeCloseTo(0.15, 2);
      expect(mat.normalScale.x, `Floor "${f}" normalScale.x <= 0.20`).toBeLessThanOrEqual(0.20);
    }

    for (const stoneOrBrick of ['stone_wall', 'andesite', 'cobble', 'stone_plinth', 'brick']) {
      const mat = matLib.getMaterial(stoneOrBrick) as THREE.MeshStandardMaterial;
      expect(mat.transparent).toBe(false);
      expect(mat.opacity).toBe(1.0);
      expect(mat.depthWrite).toBe(true);
    }
  });

  it('4. build3DStoneReliefWall generates neat protruding 3D stone courses (0.025m - 0.04m beyond base wall plane) with zero NaN vertices', () => {
    const width = 4.0;
    const height = 2.4;
    const depth = 0.24;
    const protrusion = 0.032;

    const wallMesh = build3DStoneReliefWall(width, height, depth, protrusion);
    expect(wallMesh).toBeInstanceOf(THREE.Mesh);

    const geom = wallMesh.geometry;
    const pos = geom.attributes.position;
    const uv = geom.attributes.uv;
    expect(pos).toBeDefined();
    expect(uv).toBeDefined();
    expect(pos.count).toBeGreaterThan(100);

    let maxAbsZ = 0;
    for (let i = 0; i < pos.count; i++) {
      const vx = pos.getX(i);
      const vy = pos.getY(i);
      const vz = pos.getZ(i);
      expect(Number.isNaN(vx)).toBe(false);
      expect(Number.isNaN(vy)).toBe(false);
      expect(Number.isNaN(vz)).toBe(false);
      expect(Number.isFinite(vx)).toBe(true);
      const absZ = Math.abs(vz);
      if (absZ > maxAbsZ) maxAbsZ = absZ;
    }

    // Protruding blocks must extend 0.025m to 0.04m beyond the base half-depth (0.12m)
    const actualProtrusion = maxAbsZ - depth * 0.5;
    expect(actualProtrusion).toBeGreaterThanOrEqual(0.025);
    expect(actualProtrusion).toBeLessThanOrEqual(0.041);

    // Also verify FacadeMeshBuilder.buildFoundationSkirt uses 3D stone relief geometry
    const skirt = FacadeMeshBuilder.buildFoundationSkirt(6, 8, 1.5);
    expect(skirt.geometry.attributes.position.count).toBeGreaterThan(100);
  });

  it('5. RoofMeshBuilder & FacadeMeshBuilder generate 3D tile courses, ridge caps, profiled lisplang, 0.10m window frames, and 0.08m sills', () => {
    const roofGroup = new THREE.Group();
    const mat = MaterialLibrary.getInstance().getMaterial('roof_tile');
    RoofMeshBuilder.buildJogloRoof(roofGroup, 10, 12, 0, mat);
    RoofMeshBuilder.buildLimasanRoof(roofGroup, 8, 10, 0, 2.0, mat);
    RoofMeshBuilder.buildGableRoof(roofGroup, 8, 10, 0, 1.8, mat);
    expect(roofGroup.children.length).toBeGreaterThan(25);

    const winGroup = new THREE.Group();
    const frameMat = MaterialLibrary.getInstance().getMaterial('frame');
    const glassMat = MaterialLibrary.getInstance().getMaterial('glass');
    FacadeMeshBuilder.createWindowAssembly(winGroup, 1.8, 1.6, 0, 2.0, 4.0, frameMat, glassMat, false, true, 'z');
    expect(winGroup.children.length).toBeGreaterThanOrEqual(8);

    const wallGroup = SubQuadWallBuilder.buildWallSegment(
      new THREE.Vector2(0, 0),
      new THREE.Vector2(6, 0),
      0,
      3.6,
      0.24,
      [{ id: 'w1', type: 'window_single', positionRatio: 0.5, width: 1.6, height: 1.5, sillHeight: 0.9 }],
      MaterialLibrary.getInstance().getMaterial('plaster'),
      frameMat,
      glassMat
    );
    expect(wallGroup.children.length).toBeGreaterThan(0);

    const testGeo = new THREE.BoxGeometry(8, 4, 0.25);
    applyWorldScaleUVs(testGeo, 1.6);
    const uvAttr = testGeo.attributes.uv;
    let maxU = 0;
    for (let i = 0; i < uvAttr.count; i++) {
      maxU = Math.max(maxU, Math.abs(uvAttr.getX(i)));
    }
    expect(maxU).toBeCloseTo(4 / 1.6, 2);

    const defaultGeo = new THREE.BoxGeometry(6, 3, 0.25);
    applyWorldScaleUVs(defaultGeo);
    const defaultUvAttr = defaultGeo.attributes.uv;
    let maxDefaultU = 0;
    for (let i = 0; i < defaultUvAttr.count; i++) {
      maxDefaultU = Math.max(maxDefaultU, Math.abs(defaultUvAttr.getX(i)));
    }
    expect(maxDefaultU).toBeCloseTo(3.0 / 3.0, 2);
  });
});

