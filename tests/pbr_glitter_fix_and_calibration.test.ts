import { describe, it, expect } from 'vitest';
import * as THREE from 'three';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { MaterialLibrary, applyWorldScaleUVs } from '../src/materials/MaterialLibrary';
import { ProceduralTextureGen } from '../src/materials/ProceduralTextureGen';
import { RoadMaterialHelper } from '../src/roads/RoadMaterialHelper';
import { Terrain } from '../src/world/Terrain';
import { SubQuadWallBuilder } from '../src/buildings/SubQuadWallBuilder';
import { TectonicComponents } from '../src/buildings/TectonicComponents';
import { LightingSystem } from '../src/core/engine/LightingSystem';
import { PostProcessingManager } from '../src/core/engine/PostProcessingManager';

describe('Arscity PBR Glitter Elimination & Physical Calibration (Tahap 1-5)', () => {
  it('1. Calibrates porous/exterior matte materials to roughness [0.80..0.96], metalness=0, soft HDRI fill [0.20..0.45], safe roughnessMap, and relief normalScale [0.55..1.10]', () => {
    const matLib = MaterialLibrary.getInstance();
    matLib.setGlobalEnvMap(ProceduralTextureGen.getEnvMapTexture('day', 256, 128));
    matLib.setNightGlow(0);

    const porousMatteKeys = [
      'plaster',
      'wall',
      'stone_candi',
      'stone_plinth',
      'stone_wall',
      'andesite',
      'cobble',
      'brick',
      'bata_merah',
      'terracotta_tile',
      'roof_tile',
      'wood',
      'wood_slat',
      'door_wood',
      'grass',
      'asphalt',
      'road_asphalt',
      'paving',
      'sidewalk',
      'concrete',
      'plaza_stone',
      'stucco',
      'fabric',
    ];

    for (const key of porousMatteKeys) {
      const mat = matLib.getMaterial(key) as THREE.MeshStandardMaterial;
      expect(mat.roughness, `${key}.roughness >= 0.80`).toBeGreaterThanOrEqual(0.80);
      expect(mat.roughness, `${key}.roughness <= 0.96`).toBeLessThanOrEqual(0.96);
      expect(mat.metalness, `${key}.metalness`).toBe(0);
      expect(mat.envMap, `${key}.envMap`).not.toBeNull();
      expect(mat.envMapIntensity, `${key}.envMapIntensity >= 0.20`).toBeGreaterThanOrEqual(0.20);
      expect(mat.envMapIntensity, `${key}.envMapIntensity <= 0.45`).toBeLessThanOrEqual(0.45);
      expect(mat.roughnessMap, `${key}.roughnessMap`).not.toBeNull();
      expect(mat.bumpMap, `${key}.bumpMap`).toBeNull();
      expect(mat.normalScale.x, `${key}.normalScale.x >= 0.55`).toBeGreaterThanOrEqual(0.55);
      expect(mat.normalScale.x, `${key}.normalScale.x <= 1.10`).toBeLessThanOrEqual(1.10);
      expect(mat.normalScale.y, `${key}.normalScale.y <= 1.10`).toBeLessThanOrEqual(1.10);
    }

    // Verify Terrain & RoadMaterialHelper preview also obey calibrated ArchViz PBR
    const scene = new THREE.Scene();
    const terrain = new Terrain(scene, 200, 16);
    expect(terrain.material.roughness).toBeGreaterThanOrEqual(0.88);
    expect(terrain.material.metalness).toBe(0);
    expect(terrain.material.envMapIntensity).toBeGreaterThanOrEqual(0.20);
    expect(terrain.material.envMapIntensity).toBeLessThanOrEqual(0.40);
    expect(terrain.material.bumpMap).toBeNull();
    expect(terrain.material.normalScale.x).toBeGreaterThanOrEqual(0.55);
    expect(terrain.material.normalScale.x).toBeLessThanOrEqual(1.0);

    const previewMat = RoadMaterialHelper.getPreviewMaterial('collector', true) as THREE.MeshStandardMaterial;
    expect(previewMat.roughness).toBeGreaterThanOrEqual(0.88);
    expect(previewMat.metalness).toBe(0);
    expect(previewMat.envMapIntensity).toBeGreaterThanOrEqual(0.20);
    expect(previewMat.envMapIntensity).toBeLessThanOrEqual(0.40);
    expect(previewMat.bumpMap).toBeNull();
    expect(previewMat.normalScale.x).toBeGreaterThanOrEqual(0.55);
    expect(previewMat.normalScale.x).toBeLessThanOrEqual(1.0);
  });

  it('2. Ensures ZERO materials in MaterialLibrary exceed normalScale 1.15 and glass has zero pebbly normal/bump maps', () => {
    const matLib = MaterialLibrary.getInstance();
    matLib.setNightGlow(0);

    const allKeys = [
      'glass', 'kaca', 'window_glass', 'curtain_wall_glass', 'balcony_glass',
      'storefront_glass', 'glass_lit', 'glass_dark', 'architectural_glass',
      'ultra_glass', 'emerald_dome', 'tile', 'marble', 'marble_floor',
      'terrazzo', 'teraso', 'polished_concrete', 'ceramic_grid', 'wood_floor',
      'dark_wood', 'granite', 'water', 'air', 'plaster', 'wall', 'stone_candi',
      'stone_wall', 'andesite', 'cobble', 'brick', 'terracotta_tile', 'roof_tile',
      'wood', 'wood_slat', 'asphalt', 'paving', 'grass', 'steel', 'aluminum',
      'frame', 'gold_leaf', 'stainless', 'toren_stainless', 'solar_panel',
    ];

    for (const key of allKeys) {
      const mat = matLib.getMaterial(key) as THREE.MeshStandardMaterial;
      if (mat.normalScale) {
        expect(mat.normalScale.x, `${key}.normalScale.x <= 1.15`).toBeLessThanOrEqual(1.15);
        expect(mat.normalScale.y, `${key}.normalScale.y <= 1.15`).toBeLessThanOrEqual(1.15);
      }
    }

    for (const gKey of ['glass', 'kaca', 'window_glass', 'curtain_wall_glass', 'balcony_glass', 'storefront_glass', 'glass_lit', 'glass_dark', 'architectural_glass']) {
      const mat = matLib.getMaterial(gKey) as THREE.MeshPhysicalMaterial;
      expect(mat.normalMap, `${gKey}.normalMap`).toBeNull();
      expect(mat.bumpMap, `${gKey}.bumpMap`).toBeNull();
      expect(mat.roughnessMap, `${gKey}.roughnessMap`).toBeNull();
      expect(mat.roughness, `${gKey}.roughness`).toBeCloseTo(0.12, 2);
      expect(mat.metalness, `${gKey}.metalness`).toBeCloseTo(0.05, 2);
      expect(mat.clearcoat, `${gKey}.clearcoat`).toBe(0);
    }

    for (const coreGlass of [matLib.kacaDekat, matLib.kacaJauh, matLib.kacaJauhOpaque]) {
      expect(coreGlass.normalMap).toBeNull();
      expect(coreGlass.bumpMap).toBeNull();
      expect(coreGlass.roughness).toBeCloseTo(0.12, 2);
      expect(coreGlass.clearcoat).toBe(0);
    }
  });

  it('3. Applies 2-pass Gaussian blur before Sobel filtering, uses calm large stone blocks, and omits sun hotspot glare in EnvMap', () => {
    const size = 64;
    const stepHeight = new Uint8Array(size * size);
    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        stepHeight[y * size + x] = x < size / 2 ? 40 : 220;
      }
    }
    const pkg = ProceduralTextureGen.generateNormalMapFromHeight(stepHeight, size, 2.0, 'gaussian_sobel_test_64');
    const nCtx = (pkg.normalMap.image as HTMLCanvasElement).getContext('2d');
    if (nCtx) {
      const nData = nCtx.getImageData(0, 0, size, size).data;
      const flatIdx = (16 * size + 16) * 4;
      expect(nData[flatIdx]).toBe(128);
      expect(nData[flatIdx + 1]).toBe(128);
      expect(nData[flatIdx + 2]).toBe(255);

      // 2-pass Gaussian blur softens the step transition across multiple columns around x=32
      const preSeamIdx = (16 * size + 30) * 4;
      expect(nData[preSeamIdx]).not.toBe(128);
    }

    const stoneCandi = ProceduralTextureGen.getStoneCandiPackage(512);
    expect(stoneCandi.map).toBeInstanceOf(THREE.CanvasTexture);
    const sCtx = (stoneCandi.map.image as HTMLCanvasElement).getContext('2d');
    if (sCtx) {
      const data = sCtx.getImageData(0, 0, 512, 512).data;
      let maxChannel = 0;
      for (let i = 0; i < data.length; i += 4) {
        maxChannel = Math.max(maxChannel, data[i], data[i + 1], data[i + 2]);
      }
      // Calm natural candi/andesite grey with zero white crystal fireflies
      expect(maxChannel).toBeLessThan(140);
    }

    const envDay = ProceduralTextureGen.getEnvMapTexture('day', 256, 128);
    expect(envDay.userData.isEnvMap).toBe(true);
    const ptSrc = readFileSync(resolve(process.cwd(), 'src/materials/ProceduralTextureGen.ts'), 'utf8');
    expect(ptSrc).toContain('smoothHeightField');
    expect(ptSrc).not.toContain('Specular Sun / Moon highlight disc');
  });

  it('4. Uses 3.0m world-scale UV tiling across building builders and builds neat 3D stone relief courses', () => {
    const boxA = new THREE.BoxGeometry(6, 3, 0.24);
    applyWorldScaleUVs(boxA);
    let maxU = 0;
    for (let i = 0; i < boxA.attributes.uv.count; i++) {
      maxU = Math.max(maxU, Math.abs(boxA.attributes.uv.getX(i)));
    }
    expect(maxU).toBeCloseTo(3.0 / 3.0, 2);

    const boxB = new THREE.BoxGeometry(6, 3, 0.24);
    SubQuadWallBuilder.applyWorldScaleUVs(boxB);
    let maxUB = 0;
    for (let i = 0; i < boxB.attributes.uv.count; i++) {
      maxUB = Math.max(maxUB, Math.abs(boxB.attributes.uv.getX(i)));
    }
    expect(maxUB).toBeCloseTo(3.0 / 3.0, 2);

    const reliefGeo = TectonicComponents.build3DStoneReliefGeometry(4.0, 1.6, 0.24);
    const pos = reliefGeo.attributes.position;
    expect(pos.count).toBeGreaterThan(100);
    let maxAbsZ = 0;
    for (let i = 0; i < pos.count; i++) {
      expect(Number.isFinite(pos.getX(i))).toBe(true);
      expect(Number.isFinite(pos.getY(i))).toBe(true);
      expect(Number.isFinite(pos.getZ(i))).toBe(true);
      maxAbsZ = Math.max(maxAbsZ, Math.abs(pos.getZ(i)));
    }
    const protrusion = maxAbsZ - 0.12;
    expect(protrusion).toBeGreaterThanOrEqual(0.025);
    expect(protrusion).toBeLessThanOrEqual(0.041);
  });

  it('5. Calibrates midday DirectionalLight intensity [1.1..1.35] and keeps UnrealBloomPass threshold=1.35 with calm daytime strength=0.05', () => {
    const scene = new THREE.Scene();
    const lighting = new LightingSystem(scene);
    lighting.setTime(12.0);
    expect(lighting.sunLight.intensity).toBeGreaterThanOrEqual(1.1);
    expect(lighting.sunLight.intensity).toBeLessThanOrEqual(1.35);
    expect(lighting.currentNightGlowFactor).toBe(0);

    lighting.setTime(22.0);
    expect(lighting.currentNightGlowFactor).toBe(1.0);
    lighting.dispose();

    const ppm = new PostProcessingManager();
    const fakeBloomPass = {
      threshold: 0.88,
      strength: 0.22,
      enabled: true,
      dispose: () => {},
    } as any;
    (ppm as any).bloomPass = fakeBloomPass;
    (ppm as any).currentQuality = 'ultra';

    ppm.setNightBloomFactor(0);
    expect(fakeBloomPass.threshold).toBeCloseTo(1.35, 2);
    expect(fakeBloomPass.strength).toBeCloseTo(0.05, 2);
    expect(fakeBloomPass.enabled).toBe(true);

    ppm.setNightBloomFactor(1.0);
    expect(fakeBloomPass.threshold).toBeCloseTo(1.35, 2);
    expect(fakeBloomPass.strength).toBeCloseTo(0.22, 2);
    expect(fakeBloomPass.enabled).toBe(true);

    const ppmSrc = readFileSync(resolve(process.cwd(), 'src/core/engine/PostProcessingManager.ts'), 'utf8');
    expect(ppmSrc).toContain('1.35  // high HDR threshold = 1.35');
    expect(ppmSrc).toContain('0.05, // calm daytime strength = 0.05');
  });
});
