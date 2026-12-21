import { describe, it, expect, beforeEach } from 'vitest';
import * as THREE from 'three';
import { ProceduralTextureGen } from '../src/materials/ProceduralTextureGen';
import { MaterialLibrary } from '../src/materials/MaterialLibrary';
import { AestheticLandscapeBuilder } from '../src/world/AestheticLandscapeBuilder';
import { RoadPropPlacer } from '../src/roads/RoadPropPlacer';
import { RoadManager } from '../src/roads/RoadManager';
import { Terrain } from '../src/world/Terrain';

describe('Arscity v7.0 Gate 1 — Cohesive Archviz Modern Visuals', () => {
  beforeEach(() => {
    const matLib = MaterialLibrary.getInstance();
    matLib.setWetness(0);
    matLib.setNightGlow(0);
  });

  it('generates cached botanical leaf alpha mask & interior window depth textures cleanly', () => {
    const maskA = ProceduralTextureGen.getLeafClusterAlphaMask(256);
    const maskB = ProceduralTextureGen.getLeafClusterAlphaMask(256);
    expect(maskA).toBe(maskB);
    expect(maskA.colorSpace).toBe(THREE.NoColorSpace);
    expect(maskA.userData?.isLeafClusterAlphaMask).toBe(true);

    const win2700 = ProceduralTextureGen.getInteriorWindowDepthTexture('2700k', 128);
    const win3000 = ProceduralTextureGen.getInteriorWindowDepthTexture('3000k', 128);
    expect(win2700).not.toBe(win3000);
    expect(win2700.colorSpace).toBe(THREE.SRGBColorSpace);
    expect(win2700.userData?.tone).toBe('2700k');
    expect(win3000.userData?.tone).toBe('3000k');
  });

  it('upgrades buildOrganicCanopyCluster with shadowed inner core + botanical alpha-card sprigs and zero NaN', () => {
    const geom = AestheticLandscapeBuilder.buildOrganicCanopyCluster(
      [
        { x: 0, y: 4.0, z: 0, rx: 1.8, ry: 1.1, rz: 1.8 },
        { x: 1.2, y: 3.6, z: 0.5, rx: 1.2, ry: 0.8, rz: 1.2 },
      ],
      2.5
    );
    const pos = geom.attributes.position as THREE.BufferAttribute;
    const uv = geom.attributes.uv as THREE.BufferAttribute;
    const col = geom.attributes.color as THREE.BufferAttribute;
    expect(pos.count).toBeGreaterThan(150);
    expect(uv).toBeDefined();
    expect(col).toBeDefined();
    for (let i = 0; i < pos.count; i++) {
      expect(Number.isFinite(pos.getX(i))).toBe(true);
      expect(Number.isFinite(pos.getY(i))).toBe(true);
      expect(Number.isFinite(pos.getZ(i))).toBe(true);
      expect(Number.isFinite(col.getX(i))).toBe(true);
    }
    geom.dispose();

    const matLib = MaterialLibrary.getInstance();
    const built = AestheticLandscapeBuilder.buildMesh(
      {
        id: 'v70_tree_test',
        type: 'tree_rain',
        position: new THREE.Vector3(0, 0, 0),
        rotationY: 0,
        radius: 3.0,
      },
      matLib
    );
    let alphaMatFound = false;
    built.traverse((obj) => {
      if ((obj as THREE.Mesh).isMesh) {
        const m = (obj as THREE.Mesh).material as THREE.MeshStandardMaterial;
        if (m.userData?.hasAlphaCardFoliage) {
          alphaMatFound = true;
          expect(m.alphaMap).not.toBeNull();
          expect(m.alphaTest).toBeCloseTo(0.45, 2);
          expect(m.side).toBe(THREE.DoubleSide);
          expect(m.flatShading).toBe(false);
          expect(m.roughness).toBeGreaterThanOrEqual(0.88);
          expect(m.metalness).toBe(0);
        }
      }
    });
    expect(alphaMatFound).toBe(true);
  });

  it('darkens asphalt cleanly at night for warm pool contrast, restores 0x8c939c dry-day exact, and adds interior window depth emissiveMap', () => {
    const matLib = MaterialLibrary.getInstance();
    const asphalt = matLib.getMaterial('road_asphalt');
    const glassLit = matLib.getMaterial('glass_lit') as THREE.MeshPhysicalMaterial;

    expect(asphalt.color.getHex()).toBe(0x8c939c);
    const dayLum = asphalt.color.r + asphalt.color.g + asphalt.color.b;

    matLib.setNightGlow(1.0);
    const nightLum = asphalt.color.r + asphalt.color.g + asphalt.color.b;
    expect(nightLum).toBeLessThan(dayLum * 0.65);
    expect(glassLit.emissiveMap).not.toBeNull();
    expect(glassLit.normalMap).toBeNull();
    expect(glassLit.emissive.getHex()).toBe(0xffd28e);
    expect(glassLit.emissiveIntensity).toBeCloseTo(0.65, 2);

    // Restore daytime dry state
    matLib.setNightGlow(0.0);
    matLib.setWetness(0.0);
    expect(asphalt.color.getHex()).toBe(0x8c939c);
    expect(asphalt.roughness).toBeGreaterThanOrEqual(0.88);
    expect(glassLit.emissiveMap).toBeNull();
    expect(glassLit.emissiveIntensity).toBe(0);
  });

  it('configures RoadPropPlacer alpha-card foliage and places SidewalkTerracottaPots & SidewalkStreetBins off asphalt', () => {
    const scene = new THREE.Scene();
    const terrain = new Terrain(scene, 200, 32);
    const roadMgr = new RoadManager(scene);
    roadMgr.terrain = terrain;
    roadMgr.addRoad(new THREE.Vector3(0, 0, -50), new THREE.Vector3(0, 0, 50), 'arterial', undefined, {
      skipAnimation: true,
    });

    const folMat = (RoadPropPlacer as unknown as { treeFoliageMat: THREE.MeshStandardMaterial }).treeFoliageMat;
    expect(folMat.alphaMap).not.toBeNull();
    expect(folMat.alphaTest).toBeCloseTo(0.45, 2);
    expect(folMat.side).toBe(THREE.DoubleSide);
    expect(folMat.flatShading).toBe(false);
    expect(folMat.roughness).toBeGreaterThanOrEqual(0.88);

    const potMesh = roadMgr.propBatcher.getPartMesh('sidewalk_pots', 'SidewalkTerracottaPots');
    const binMesh = roadMgr.propBatcher.getPartMesh('sidewalk_bins', 'SidewalkStreetBins');
    expect(potMesh).not.toBeNull();
    expect(potMesh!.count).toBeGreaterThan(0);
    expect(binMesh).not.toBeNull();
    expect(binMesh!.count).toBeGreaterThan(0);

    const m = new THREE.Matrix4();
    for (let i = 0; i < potMesh!.count; i++) {
      potMesh!.getMatrixAt(i, m);
      expect(roadMgr.isPointOnRoadAsphalt(m.elements[12], m.elements[14], 0.25)).toBe(false);
    }

    roadMgr.clearAll();
    terrain.dispose();
  });
});
