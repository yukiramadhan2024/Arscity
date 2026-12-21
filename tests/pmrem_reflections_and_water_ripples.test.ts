import { describe, it, expect, beforeEach } from 'vitest';
import * as THREE from 'three';
import { ProceduralTextureGen } from '../src/materials/ProceduralTextureGen';
import { MaterialLibrary } from '../src/materials/MaterialLibrary';
import { LightingSystem, ProceduralEnvMapGenerator } from '../src/core/engine/LightingSystem';
import { RiverManager } from '../src/world/RiverManager';

describe('PMREM Environment Reflections & 3D Water Ripples (Tahap 1 - 5)', () => {
  beforeEach(() => {
    MaterialLibrary.getInstance().setNightGlow(0);
    MaterialLibrary.getInstance().setGlobalEnvMap(ProceduralTextureGen.getEnvMapTexture('day', 1024, 512));
  });

  it('1. Generates cached 1024x512 Equirectangular environment maps for day, golden_hour, night, and overcast & syncs LightingSystem phase', () => {
    const phases = ['day', 'golden_hour', 'night', 'overcast'] as const;
    for (const phase of phases) {
      const envTex = ProceduralEnvMapGenerator.getEnvMap(phase, 1024, 512);
      expect(envTex).toBeDefined();
      expect(envTex).not.toBeNull();
      expect(envTex.mapping).toBe(THREE.EquirectangularReflectionMapping);
      expect(envTex.colorSpace).toBe(THREE.SRGBColorSpace);
      expect(envTex.userData.envPhase).toBe(phase);
    }

    const scene = new THREE.Scene();
    const lighting = new LightingSystem(scene);
    expect(scene.environment).not.toBeNull();
    expect(MaterialLibrary.getInstance().getGlobalEnvMap()).not.toBeNull();

    // Noon -> day phase
    lighting.setTime(12.0);
    expect(lighting.currentEnvPhase).toBe('day');
    expect(scene.environment).toBe(lighting.getEnvMapForPhase('day'));

    // Sunset -> golden_hour phase
    lighting.setTime(17.0);
    expect(lighting.currentEnvPhase).toBe('golden_hour');
    expect(scene.environment).toBe(lighting.getEnvMapForPhase('golden_hour'));

    // Night -> night phase
    lighting.setTime(21.0);
    expect(lighting.currentEnvPhase).toBe('night');
    expect(scene.environment).toBe(lighting.getEnvMapForPhase('night'));

    // Overcast weather override -> overcast phase
    lighting.setWeatherOvercast(true);
    expect(lighting.currentEnvPhase).toBe('overcast');
    expect(scene.environment).toBe(lighting.getEnvMapForPhase('overcast'));

    lighting.dispose();
  });

  it('2. Attaches active envMap, smooth flat glazing (zero normalMap/bumpMap distortion), and day/night envMapIntensity to architectural glass', () => {
    const matLib = MaterialLibrary.getInstance();
    matLib.setNightGlow(0);

    const glassKeys = ['glass', 'window_glass', 'curtain_wall_glass', 'balcony_glass', 'storefront_glass', 'glass_lit'];
    for (const key of glassKeys) {
      const mat = matLib.getMaterial(key);
      expect(mat.envMap).not.toBeNull();
      expect(mat.envMapIntensity).toBeCloseTo(0.62, 2);
      expect(mat.envMapIntensity).toBeGreaterThanOrEqual(0.55);
      expect(mat.roughness).toBeCloseTo(0.12, 2);
      expect(mat.roughness).toBeLessThanOrEqual(0.30);
      expect(mat.metalness).toBeCloseTo(0.05, 2);
      expect(mat.normalMap).toBeNull();
      expect(mat.bumpMap).toBeNull();
      expect(mat.roughnessMap).toBeNull();
    }

    // Night mode (18:00 - 05:30 WIB): lower sky reflection to 0.24 and activate soft warm interior glow
    matLib.setNightGlow(1.0);
    const nightGlass = matLib.getMaterial('glass');
    expect(nightGlass.envMapIntensity).toBeCloseTo(0.24, 2);
    expect(nightGlass.emissiveIntensity).toBeCloseTo(0.45, 2);
    const nightGlassLit = matLib.getMaterial('glass_lit');
    expect(nightGlassLit.emissiveIntensity).toBeCloseTo(0.65, 2);
    matLib.setNightGlow(0);
  });

  it('3. Configures calm satin reflections on interior floors (roughness 0.52, envMapIntensity 0.35) while keeping exterior wood matte', () => {
    const matLib = MaterialLibrary.getInstance();
    const interiorFloorKeys = ['tile', 'marble_floor', 'marble', 'terrazzo', 'polished_concrete', 'ceramic_grid', 'wood_floor', 'dark_wood'];

    for (const key of interiorFloorKeys) {
      const mat = matLib.getMaterial(key);
      expect(mat.envMap).not.toBeNull();
      expect(mat.envMapIntensity).toBeCloseTo(0.35, 2);
      expect(mat.roughness).toBeCloseTo(0.52, 2);
      expect(mat.metalness).toBe(0);
      expect(mat.bumpMap).toBeNull();
      expect(mat.normalScale.x).toBeLessThanOrEqual(0.40);
    }

    const exteriorWoodKeys = ['wood', 'wood_slat'];
    for (const key of exteriorWoodKeys) {
      const mat = matLib.getMaterial(key);
      expect(mat.envMap).not.toBeNull();
      expect(mat.envMapIntensity).toBeGreaterThanOrEqual(0.20);
      expect(mat.envMapIntensity).toBeLessThanOrEqual(0.42);
      expect(mat.roughness).toBeGreaterThanOrEqual(0.84);
      expect(mat.metalness).toBe(0);
    }
  });

  it('4. Keeps matte walls (plaster, wall) and porous exterior materials in soft sky fill [0.20..0.45] and high roughness (>= 0.80)', () => {
    const matLib = MaterialLibrary.getInstance();
    const matteKeys = ['plaster', 'wall', 'fabric', 'asphalt', 'roof_tile', 'stone_candi', 'brick'];

    for (const key of matteKeys) {
      const mat = matLib.getMaterial(key);
      expect(mat.envMap).not.toBeNull();
      expect(mat.envMapIntensity).toBeGreaterThanOrEqual(0.20);
      expect(mat.envMapIntensity).toBeLessThan(0.50);
      expect(mat.metalness).toBe(0);
      expect(mat.roughness).toBeGreaterThanOrEqual(0.80);
    }
  });

  it('5. Configures HD water wave normalMap, sky reflection (0.88), roughness 0.10, and animates normalMap.offset in RiverManager.updateWaterAnimation(dt)', () => {
    const matLib = MaterialLibrary.getInstance();
    const waterMat = matLib.getMaterial('water');

    expect(waterMat.envMap).not.toBeNull();
    expect(waterMat.envMapIntensity).toBeCloseTo(0.88, 2);
    expect(waterMat.roughness).toBeCloseTo(0.10, 2);
    expect(waterMat.metalness).toBeCloseTo(0.06, 2);
    expect(waterMat.normalMap).not.toBeNull();
    expect(waterMat.normalScale.x).toBeCloseTo(0.28, 2);
    expect(waterMat.normalScale.y).toBeCloseTo(0.28, 2);

    const scene = new THREE.Scene();
    const mockTerrain: any = {
      getHeightAt: () => 0,
      modifyElevation: () => {},
      carveRiverChannel: () => ({ indices: [], oldHeights: [] }),
      restoreElevations: () => {}
    };
    const riverManager = new RiverManager(scene, mockTerrain);
    riverManager.addRiverSegment(
      new THREE.Vector3(0, 0, -20),
      new THREE.Vector3(0, 0, 20),
      'urban_river'
    );

    expect(riverManager.waterMaterials.length).toBeGreaterThan(0);
    const segWaterMat = riverManager.waterMaterials[0];
    expect(segWaterMat.envMap).not.toBeNull();
    expect(segWaterMat.envMapIntensity).toBeCloseTo(0.88, 2);
    expect(segWaterMat.roughness).toBeCloseTo(0.10, 2);
    expect(segWaterMat.normalScale.x).toBeCloseTo(0.28, 2);
    expect(segWaterMat.normalMap).not.toBeNull();

    const startOffsetX = segWaterMat.normalMap!.offset.x;
    const startOffsetY = segWaterMat.normalMap!.offset.y;

    riverManager.updateWaterAnimation(0.5);

    expect(segWaterMat.normalMap!.offset.y).toBeGreaterThan(startOffsetY);
    expect(segWaterMat.normalMap!.offset.x).not.toBe(startOffsetX);

    riverManager.dispose();
  });
});
