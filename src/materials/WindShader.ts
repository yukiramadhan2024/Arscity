import * as THREE from 'three';
import { WasmCoreBridge } from '../wasm/WasmCoreBridge';

/**
 * Arscity v11.0 — Procedural Wind Gust + Sun-Backlit Subsurface Shader for Tropical Foliage.
 * Injects GPU-accelerated traveling wind gusts synced to weather/rain/wind strength and
 * view-dependent backlit leaf translucency into Three.js MeshStandardMaterial with 0 extra draw calls.
 */
export const WindShaderUniforms = {
  uTime: { value: 0.0 },
  uWindStrength: { value: 1.0 },
  uGustFactor: { value: 0.18 },
  uSunDirection: { value: new THREE.Vector3(0.78, 0.52, 0.34).normalize() },
  uSunBacklightIntensity: { value: 0.44 },
};

export interface WindShaderUpdateOptions {
  rainIntensity?: number;
  sunDirection?: THREE.Vector3;
  nightFactor?: number;
}

export function updateWindTime(
  deltaTime: number,
  strength: number = 1.0,
  options?: WindShaderUpdateOptions
): void {
  const dt = Math.min(Math.max(deltaTime, 0), 0.15);
  WindShaderUniforms.uTime.value += dt;
  const clampedStr = THREE.MathUtils.clamp(strength, 0.1, 4.0);
  WindShaderUniforms.uWindStrength.value = clampedStr;

  const t = WindShaderUniforms.uTime.value;
  const rainBoost = THREE.MathUtils.clamp(options?.rainIntensity ?? 0, 0, 1);
  // Smooth organic rolling gust envelope amplified by storm/rain & Venturi canyon wind speed
  const rollingWave = 0.5 + 0.5 * Math.sin(t * 0.62) * Math.cos(t * 0.27 + 0.9);
  const gustEnvelope = THREE.MathUtils.clamp(
    (0.14 + rollingWave * 0.36) * Math.min(2.2, clampedStr * 0.72) + rainBoost * 0.42,
    0.05,
    1.5
  );
  WindShaderUniforms.uGustFactor.value = gustEnvelope;

  if (options?.sunDirection && options.sunDirection.lengthSq() > 1e-6) {
    WindShaderUniforms.uSunDirection.value.copy(options.sunDirection).normalize();
  }
  if (options?.nightFactor !== undefined) {
    const night = THREE.MathUtils.clamp(options.nightFactor, 0, 1);
    const sunElev = Math.max(0, WindShaderUniforms.uSunDirection.value.y);
    // Warm backlit translucency peaks softly during golden hour and fades cleanly to 0 at night
    const goldenBoost = 1.0 + (1.0 - Math.min(1.0, sunElev * 1.4)) * 0.28;
    WindShaderUniforms.uSunBacklightIntensity.value =
      THREE.MathUtils.clamp(0.46 * goldenBoost * (1.0 - night) * (1.0 - rainBoost * 0.45), 0, 0.65);
  }
}

export function applyWindShader(material: THREE.Material): void {
  material.userData = { ...(material.userData || {}), hasWindShader: true, hasWindGustV11: true };
  material.customProgramCacheKey = () => 'arscity_wind_gust_v11';
  material.onBeforeCompile = (shader) => {
    shader.uniforms.uTime = WindShaderUniforms.uTime;
    shader.uniforms.uWindStrength = WindShaderUniforms.uWindStrength;
    shader.uniforms.uGustFactor = WindShaderUniforms.uGustFactor;

    shader.vertexShader = `
      uniform float uTime;
      uniform float uWindStrength;
      uniform float uGustFactor;
    ` + shader.vertexShader;

    shader.vertexShader = shader.vertexShader.replace(
      '#include <begin_vertex>',
      `
      #include <begin_vertex>
      // Natural tropical wind sway + traveling gust waves based on world/instance phase
      vec2 windWorldXZ = position.xz;
      #ifdef USE_INSTANCING
        windWorldXZ += vec2(instanceMatrix[3].x, instanceMatrix[3].z);
      #endif
      float instancePhase = windWorldXZ.x * 0.37 + windWorldXZ.y * 0.53;
      float swayHeight = max(0.0, transformed.y - 0.85);
      float swayFactor = swayHeight * 0.11 * uWindStrength;

      float wave1 = sin(uTime * 2.2 + position.x * 0.75 + position.z * 0.55 + instancePhase);
      float wave2 = cos(uTime * 1.55 + position.z * 0.9 + position.y * 0.45 + instancePhase * 1.3);
      float gustFront = sin(uTime * 1.18 - windWorldXZ.x * 0.085 - windWorldXZ.y * 0.065) * 0.5 + 0.5;
      float gustBend = gustFront * gustFront * uGustFactor * 0.44;
      float leafFlutter = sin(uTime * (5.2 + uGustFactor * 2.4) + position.x * 3.1 + position.y * 2.7 + instancePhase) * (0.045 + uGustFactor * 0.025);

      transformed.x += (wave1 * 0.38 + wave2 * 0.18 + gustBend + leafFlutter) * swayFactor;
      transformed.z += (wave2 * 0.34 + wave1 * 0.15 + gustBend * 0.72 + leafFlutter) * swayFactor;
      `
    );
  };
}

/**
 * Procedural Subsurface Scattering (SSS) + Traveling Wind Gust Shader for Multi-Layered Leafy Crowns.
 * Supports alpha-tested botanical leaf cluster cards, InstancedMesh phase variation, dynamic weather
 * wind gusts, and live sun-direction view-dependent backlit leaf translucency.
 */
export function applyFoliageSubsurfaceShader(material: THREE.MeshStandardMaterial): void {
  material.userData = {
    ...(material.userData || {}),
    hasWindShader: true,
    hasWindGustV11: true,
    hasSunBacklitSSS: true,
  };
  material.customProgramCacheKey = () => 'arscity_foliage_sss_gust_v11';
  material.onBeforeCompile = (shader) => {
    shader.uniforms.uTime = WindShaderUniforms.uTime;
    shader.uniforms.uWindStrength = WindShaderUniforms.uWindStrength;
    shader.uniforms.uGustFactor = WindShaderUniforms.uGustFactor;
    shader.uniforms.uSunDirection = WindShaderUniforms.uSunDirection;
    shader.uniforms.uSunBacklightIntensity = WindShaderUniforms.uSunBacklightIntensity;

    shader.vertexShader = `
      uniform float uTime;
      uniform float uWindStrength;
      uniform float uGustFactor;
      varying float vCanopyHeight;
      varying vec3 vFoliageWorldPos;
    ` + shader.vertexShader;

    shader.vertexShader = shader.vertexShader.replace(
      '#include <begin_vertex>',
      `
      #include <begin_vertex>
      vec2 windWorldXZ = position.xz;
      #ifdef USE_INSTANCING
        windWorldXZ += vec2(instanceMatrix[3].x, instanceMatrix[3].z);
      #endif
      float instancePhase = windWorldXZ.x * 0.37 + windWorldXZ.y * 0.53;
      vCanopyHeight = clamp((transformed.y - 1.2) / 6.5, 0.0, 1.0);
      float swayHeight = max(0.0, transformed.y - 0.85);
      float swayFactor = swayHeight * 0.11 * uWindStrength;
      float wave1 = sin(uTime * 2.2 + position.x * 0.75 + position.z * 0.55 + instancePhase);
      float wave2 = cos(uTime * 1.55 + position.z * 0.9 + position.y * 0.45 + instancePhase * 1.3);
      float gustFront = sin(uTime * 1.18 - windWorldXZ.x * 0.085 - windWorldXZ.y * 0.065) * 0.5 + 0.5;
      float gustBend = gustFront * gustFront * uGustFactor * 0.46;
      float leafFlutter = sin(uTime * (5.2 + uGustFactor * 2.6) + position.x * 3.1 + position.y * 2.7 + instancePhase) * (0.045 + uGustFactor * 0.028);
      transformed.x += (wave1 * 0.38 + wave2 * 0.18 + gustBend + leafFlutter) * swayFactor;
      transformed.z += (wave2 * 0.34 + wave1 * 0.15 + gustBend * 0.72 + leafFlutter) * swayFactor;
      `
    );

    shader.vertexShader = shader.vertexShader.replace(
      '#include <worldpos_vertex>',
      `
      #include <worldpos_vertex>
      vec4 folWp = vec4(transformed, 1.0);
      #ifdef USE_INSTANCING
        folWp = instanceMatrix * folWp;
      #endif
      vFoliageWorldPos = (modelMatrix * folWp).xyz;
      `
    );

    shader.fragmentShader = `
      uniform vec3 uSunDirection;
      uniform float uSunBacklightIntensity;
      varying float vCanopyHeight;
      varying vec3 vFoliageWorldPos;
    ` + shader.fragmentShader;

    shader.fragmentShader = shader.fragmentShader.replace(
      '#include <dithering_fragment>',
      `
      #include <dithering_fragment>
      // Soft two-sided SSS leaf transmission + view-dependent sun-backlit crown translucency
      float shootLift = mix(0.84, 1.14, vCanopyHeight);
      gl_FragColor.rgb *= shootLift;
      if (uSunBacklightIntensity > 0.001) {
        vec3 sunDir = normalize(uSunDirection);
        vec3 sunDirView = normalize((viewMatrix * vec4(sunDir, 0.0)).xyz);
        vec3 viewDir = normalize(cameraPosition - vFoliageWorldPos);
        vec3 effNormal = normalize(normal);
        float wrapTrans = max(0.0, dot(-effNormal, sunDirView) * 0.55 + 0.45);
        float forwardScatter = pow(clamp(dot(viewDir, -sunDir), 0.0, 1.0), 3.0);
        float sssTerm = (wrapTrans * 0.55 + forwardScatter * 0.85) * mix(0.45, 1.0, vCanopyHeight);
        vec3 sssWarmChlorophyll = vec3(0.56, 0.78, 0.24);
        gl_FragColor.rgb += sssWarmChlorophyll * (sssTerm * uSunBacklightIntensity * 0.42);
      }
      `
    );
  };
}

export function evaluateWindFieldViaWasm(params: {
  trees: ReadonlyArray<{ x: number; z: number; h: number; species: number }>;
  buildings?: ReadonlyArray<{ cx: number; cz: number; w: number; d: number; h: number }>;
  timeSec: number;
  baseWindMs?: number;
  windDirRad?: number;
  gustMult?: number;
}): { bendX: number[]; bendZ: number[]; meanSpeedMs: number; rustleDb: number } | null {
  const inst = WasmCoreBridge.getShared();
  if (!inst || typeof inst.exports.wind_sway_eval !== 'function') return null;
  const ex = inst.exports;
  ex.wind_sway_reset();
  if (params.buildings) {
    for (let i = 0; i < Math.min(256, params.buildings.length); i++) {
      const b = params.buildings[i];
      ex.wind_sway_add_bld(b.cx, b.cz, b.w, b.d, b.h);
    }
  }
  const n = Math.min(512, params.trees.length);
  for (let i = 0; i < n; i++) {
    const t = params.trees[i];
    ex.wind_sway_add_tree(t.x, t.z, t.h, t.species);
  }
  const count = ex.wind_sway_eval(
    params.timeSec,
    params.baseWindMs ?? 4.2,
    params.windDirRad ?? 0.6,
    params.gustMult ?? 1.0
  );
  return {
    bendX: Array.from(inst.f32View(ex.wind_sway_bend_x_ptr(), count)),
    bendZ: Array.from(inst.f32View(ex.wind_sway_bend_z_ptr(), count)),
    meanSpeedMs: ex.wind_sway_mean_speed(),
    rustleDb: ex.wind_sway_rustle_db(),
  };
}
