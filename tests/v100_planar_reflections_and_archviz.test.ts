import { describe, it, expect, beforeEach } from 'vitest';
import * as THREE from 'three';
import { PlanarReflectionPass } from '../src/core/engine/PlanarReflectionPass';
import { MaterialLibrary } from '../src/materials/MaterialLibrary';
import { FloodSimulationSystem } from '../src/simulation/FloodSimulationSystem';
import {
  LightingSystem,
  installShadowFrustumFeathering,
  computeTrueSolarDirection,
} from '../src/core/engine/LightingSystem';
import { PostProcessingManager, ARCHVIZ_STUDIO_SHADER } from '../src/core/engine/PostProcessingManager';
import { GRAPHICS_PRESETS } from '../src/core/engine/GraphicsPresets';

describe('Arscity v10.0 Gate 3 & Gate 4 — Planar Water Reflections, Archviz Glass, Dual-Cascade Shadows & Studio Grading', () => {
  let scene: THREE.Scene;

  beforeEach(() => {
    scene = new THREE.Scene();
    MaterialLibrary.getInstance().reset();
  });

  describe('Gate 3: Real-Time Planar Mirror Reflections & Architectural Glass', () => {
    it('enables PlanarReflectionPass half-res LinearFilter RT on High/Ultra and disables cleanly on Low/Medium', () => {
      const pass = new PlanarReflectionPass();

      expect(pass.configure('low', 1280, 720)).toBe(false);
      expect(pass.isEnabled()).toBe(false);
      expect(pass.renderTarget).toBeNull();

      expect(pass.configure('medium', 1280, 720)).toBe(false);
      expect(pass.isEnabled()).toBe(false);

      expect(pass.configure('high', 1280, 720)).toBe(true);
      expect(pass.isEnabled()).toBe(true);
      expect(pass.renderTarget).not.toBeNull();
      expect(pass.renderTarget!.width).toBeLessThanOrEqual(768);
      expect(pass.renderTarget!.texture.minFilter).toBe(THREE.LinearFilter);
      expect(pass.renderTarget!.texture.magFilter).toBe(THREE.LinearFilter);

      expect(pass.configure('ultra', 1920, 1080)).toBe(true);
      expect(pass.renderTarget!.width).toBeLessThanOrEqual(1024);
      expect(pass.renderTarget!.height).toBeLessThanOrEqual(576);

      // Switching back down to low frees renderTarget with 0 leaks
      expect(pass.configure('low', 1920, 1080)).toBe(false);
      expect(pass.renderTarget).toBeNull();
      pass.dispose();
    });

    it('mirrors virtual camera across water plane with positive determinant (det=+1) and rejects underwater camera', () => {
      const pass = new PlanarReflectionPass();
      pass.configure('ultra', 1280, 720);

      const cam = new THREE.PerspectiveCamera(45, 16 / 9, 0.35, 3000);
      cam.position.set(12, 10, 24);
      cam.lookAt(0, 2, 0);
      cam.updateMatrixWorld(true);

      const waterY = 2.0;
      const synced = pass.syncMirroredCamera(cam, waterY);
      expect(synced).toBe(true);

      // Exact vertical mirror across y = waterY: eye'.y = 2*2 - 10 = -6
      expect(pass.virtualCamera.position.x).toBeCloseTo(12, 4);
      expect(pass.virtualCamera.position.y).toBeCloseTo(2 * waterY - 10, 4);
      expect(pass.virtualCamera.position.z).toBeCloseTo(24, 4);

      // Positive determinant preserves FrontSide triangle winding without flipping gl.frontFace
      const det = pass.virtualCamera.matrixWorld.determinant();
      expect(det).toBeCloseTo(1.0, 3);

      // Point on the water plane along the reflection ray projects cleanly into [0..1] UV
      const sampleWaterPt = new THREE.Vector4(0, waterY, 0, 1).applyMatrix4(pass.textureMatrix);
      expect(sampleWaterPt.w).toBeGreaterThan(0);
      const u = sampleWaterPt.x / sampleWaterPt.w;
      const v = sampleWaterPt.y / sampleWaterPt.w;
      expect(Number.isFinite(u)).toBe(true);
      expect(Number.isFinite(v)).toBe(true);

      // Underwater camera cleanly skips mirroring
      cam.position.set(0, waterY - 1.5, 10);
      cam.updateMatrixWorld(true);
      expect(pass.syncMirroredCamera(cam, waterY)).toBe(false);

      pass.dispose();
    });

    it('wires planar reflection uniforms into water & FloodSimulationSystem and upgrades architectural glass Fresnel safely', () => {
      const matLib = MaterialLibrary.getInstance();
      const waterMat = matLib.getMaterial('water');
      expect(waterMat.userData.hasPlanarReflectionWaterV10).toBe(true);

      const dummyTex = new THREE.DataTexture(new Uint8Array([255, 128, 64, 255]), 1, 1);
      const m = new THREE.Matrix4().makeTranslation(1, 2, 3);
      matLib.setPlanarReflection(dummyTex, m, 0.88, 0.9);
      expect(matLib.getPlanarReflectionStrength()).toBeCloseTo(0.88, 3);

      const flood = new FloodSimulationSystem(scene, null);
      flood.setPlanarReflection(dummyTex, m, 0.85);
      expect(flood.shaderUniforms.uPlanarReflectionStrength.value).toBeCloseTo(0.85, 3);
      expect(flood.shaderUniforms.uPlanarReflectionTex.value).toBe(dummyTex);
      expect(flood.getAverageFloodSurfaceY()).toBeGreaterThan(0);

      // Architectural glass upgrade preserves all PBR calibration invariants (0 glitter, 0 neon)
      expect(matLib.kacaDekat.userData.hasArchGlassFresnelV10).toBe(true);
      expect(matLib.kacaDekat.roughness).toBeCloseTo(0.12, 2);
      expect(matLib.kacaDekat.metalness).toBeCloseTo(0.05, 2);
      expect(matLib.kacaDekat.clearcoat).toBe(0);
      expect(matLib.kacaDekat.normalMap).toBeNull();
      expect(matLib.kacaDekat.reflectivity).toBeGreaterThanOrEqual(0.85);

      const curtain = matLib.getMaterial('curtain_wall_glass') as THREE.MeshPhysicalMaterial;
      expect(curtain.userData.hasArchGlassFresnelV10).toBe(true);
      expect(curtain.roughness).toBeCloseTo(0.12, 2);
      expect(curtain.clearcoat).toBe(0);

      flood.dispose();
      dummyTex.dispose();
    });
  });

  describe('Gate 4: Dual-Cascade Soft Shadows, Warm Bounce, Volumetric Sun Shafts & Filmic Grading', () => {
    it('configures texel-snapped Dual-Cascade sun shadows (+-48m near + +-220m far) with exact solar energy conservation & smooth frustum feathering', () => {
      expect(installShadowFrustumFeathering()).toBe(true);
      expect(THREE.ShaderChunk.shadowmap_pars_fragment).toContain('arscityEdgeDist');
      expect(THREE.ShaderChunk.shadowmap_pars_fragment).toContain('getShadowRaw');
      expect(THREE.ShaderChunk.lights_fragment_begin).toContain('arscityDualCascadeBlend');

      const ls = new LightingSystem(scene);
      ls.setGraphicsQuality('ultra');
      ls.setTime(10.5, 172);
      const baseIntensity = ls.sunLight.intensity;
      expect(baseIntensity).toBeGreaterThanOrEqual(1.1);

      // Enable Dual-Cascade runtime on Ultra
      ls.setDualCascadeEnabled(true);
      const target = new THREE.Vector3(123.47, 0, -287.83);
      ls.updateCenter(target);

      const state = ls.getDualCascadeShadowState();
      expect(state.active).toBe(true);
      expect(state.nearRadiusM).toBe(48);
      expect(state.farRadiusM).toBe(220);
      expect(state.nearMapSize).toBe(2048);
      expect(state.farMapSize).toBe(4096);
      expect(ls.sunLight.visible).toBe(false);
      expect(ls.sunNearCascadeLight.visible).toBe(true);
      expect(ls.sunFarCascadeLight.visible).toBe(true);
      expect(ls.sunNearCascadeLight.castShadow).toBe(true);
      expect(ls.sunFarCascadeLight.castShadow).toBe(true);

      // True Dual-Cascade energy conservation: Cascade 0 carries 100% solar irradiance, Cascade 1 carries 0%
      // duplicate unshadowed bleed (both shadow maps blended seamlessly in lights_fragment_begin -> 0% shadow washout!)
      expect(ls.sunNearCascadeLight.intensity).toBeCloseTo(baseIntensity, 4);
      expect(ls.sunFarCascadeLight.intensity).toBe(0);
      expect(ls.sunNearCascadeLight.intensity + ls.sunFarCascadeLight.intensity).toBeCloseTo(baseIntensity, 4);

      // True light-space orthonormal texel snapping for both cascades -> 0 shadow shimmer on ANY diagonal pan
      const lightDir = ls.currentSolarCoords.direction.clone().normalize();
      const refUp = Math.abs(lightDir.y) > 0.96 ? new THREE.Vector3(0, 0, 1) : new THREE.Vector3(0, 1, 0);
      const lightRight = new THREE.Vector3().crossVectors(refUp, lightDir).normalize();
      const lightUp = new THREE.Vector3().crossVectors(lightDir, lightRight).normalize();
      const nearVec = new THREE.Vector3(...state.nearTarget);
      const farVec = new THREE.Vector3(...state.farTarget);
      const nearU = nearVec.dot(lightRight) / state.nearTexelSize;
      const nearV = nearVec.dot(lightUp) / state.nearTexelSize;
      const farU = farVec.dot(lightRight) / state.farTexelSize;
      const farV = farVec.dot(lightUp) / state.farTexelSize;
      expect(Math.abs(nearU - Math.round(nearU))).toBeLessThan(1e-4);
      expect(Math.abs(nearV - Math.round(nearV))).toBeLessThan(1e-4);
      expect(Math.abs(farU - Math.round(farU))).toBeLessThan(1e-4);
      expect(Math.abs(farV - Math.round(farV))).toBeLessThan(1e-4);

      // Downgrading to low disables both cascades cleanly
      ls.setGraphicsQuality('low');
      expect(ls.getDualCascadeShadowState().active).toBe(false);
      expect(ls.sunNearCascadeLight.castShadow).toBe(false);
      expect(ls.sunFarCascadeLight.castShadow).toBe(false);

      // Warm studio bounce hemisphere light during midday & golden hour
      ls.setGraphicsQuality('ultra');
      ls.setTime(16.5, 172);
      expect(ls.hemiLight.groundColor.r).toBeGreaterThan(ls.hemiLight.groundColor.b); // Warm terracotta ground bounce
      expect(ls.hemiLight.intensity).toBeGreaterThanOrEqual(0.8);

      ls.dispose();
    });

    it('drives golden-hour Outdoor Volumetric Sun Shafts, Aerial Perspective & Filmic Grading while zeroing shafts at night/rain', () => {
      expect(GRAPHICS_PRESETS.low.planarReflections).toBe(false);
      expect(GRAPHICS_PRESETS.low.dualCascadeShadows).toBe(false);
      expect(GRAPHICS_PRESETS.low.volumetricSunShafts).toBe(false);
      expect(GRAPHICS_PRESETS.high.planarReflections).toBe(true);
      expect(GRAPHICS_PRESETS.high.dualCascadeShadows).toBe(true);
      expect(GRAPHICS_PRESETS.ultra.volumetricSunShafts).toBe(true);
      expect(GRAPHICS_PRESETS.ultra.filmicGrading).toBe(true);
      expect(ARCHVIZ_STUDIO_SHADER.fragmentShader).toContain('uSunShaftIntensity');
      expect(ARCHVIZ_STUDIO_SHADER.fragmentShader).toContain('uAerialStrength');
      expect(ARCHVIZ_STUDIO_SHADER.fragmentShader).toContain('linearizeDepth');
      expect(ARCHVIZ_STUDIO_SHADER.fragmentShader).toContain('interleavedGradientNoise');

      const ls = new LightingSystem(scene);
      const ppm = new PostProcessingManager();
      ppm.setQuality('ultra');

      ls.setTime(16.65, 172);
      const sunDir = computeTrueSolarDirection(ls.currentSolarCoords);
      const cam = new THREE.PerspectiveCamera(45, 16 / 9, 0.35, 3000);
      cam.position.set(-sunDir.x * 50, 14, -sunDir.z * 50);
      cam.lookAt(sunDir.x * 50, 10, sunDir.z * 50);
      cam.updateMatrixWorld(true);

      const goldenState = ppm.updateAtmosphereAndGrading({
        camera: cam,
        sunDirection: sunDir,
        sunAltitudeDeg: ls.currentSolarCoords.altitudeDegrees,
        hour: 16.65,
        isOvercastOrRain: false,
        nightFactor: 0.0,
        mapSize: 1200,
      });
      expect(goldenState.volumetricSunShaftsEnabled).toBe(true);
      expect(goldenState.sunShaftIntensity).toBeGreaterThan(0.3);
      expect(goldenState.sunFacing).toBeGreaterThan(0.8);
      expect(goldenState.aerialPerspectiveEnabled).toBe(true);
      expect(goldenState.aerialStrength).toBeGreaterThan(0.18);
      expect(goldenState.filmicGradingEnabled).toBe(true);

      // Overcast/rain attenuates outdoor sun shafts cleanly to 0
      const rainState = ppm.updateAtmosphereAndGrading({
        camera: cam,
        sunDirection: sunDir,
        sunAltitudeDeg: ls.currentSolarCoords.altitudeDegrees,
        hour: 16.65,
        isOvercastOrRain: true,
        nightFactor: 0.0,
        mapSize: 1200,
      });
      expect(rainState.sunShaftIntensity).toBe(0);

      // Nighttime attenuates outdoor sun shafts cleanly to 0
      const nightState = ppm.updateAtmosphereAndGrading({
        camera: cam,
        sunDirection: sunDir,
        sunAltitudeDeg: -22,
        hour: 21.5,
        isOvercastOrRain: false,
        nightFactor: 1.0,
        mapSize: 1200,
      });
      expect(nightState.sunShaftIntensity).toBe(0);

      // Low quality disables shafts, aerial, and filmic grading
      ppm.setQuality('low');
      const lowState = ppm.updateAtmosphereAndGrading({
        camera: cam,
        sunDirection: sunDir,
        sunAltitudeDeg: ls.currentSolarCoords.altitudeDegrees,
        hour: 16.65,
        isOvercastOrRain: false,
        nightFactor: 0.0,
        mapSize: 1200,
      });
      expect(lowState.sunShaftIntensity).toBe(0);
      expect(lowState.aerialStrength).toBe(0);
      expect(lowState.filmicGradingEnabled).toBe(false);

      ppm.dispose();
      ls.dispose();
    });
  });
});
