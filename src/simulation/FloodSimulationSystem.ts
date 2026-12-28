import * as THREE from 'three';
import { WasmCoreBridge, WasmCoreInstance } from '../wasm/WasmCoreBridge';
import type { Terrain } from '../world/Terrain';
import type { LotManager } from '../zones/LotManager';
import type { LandscapeManager } from '../world/LandscapeManager';
import type { RiverManager } from '../world/RiverManager';
import type { SubsurfaceUtilityManager } from '../world/SubsurfaceUtilityManager';
import type { BuildingManager } from '../buildings/BuildingManager';
import type { WeatherType } from '../world/WeatherSystem';
import { simulationWorkerBridge } from './SimulationWorkerBridge';

export interface FloodTelemetry {
  gridDim: number;
  maxFloodDepthM: number;
  floodedAreaM2: number;
  totalVolumeM3: number;
  floodedCellCount: number;
  floodedBuildingCount: number;
  drainagePipeReliefPct: number;
  bioswaleCount: number;
  sumurResapanCount: number;
  isActive: boolean;
  riskStatus: 'safe' | 'watch' | 'flood';
}

export interface FloodReflectionEnv {
  timeSec: number;
  skyTopColor?: THREE.Color;
  skyHorizonColor?: THREE.Color;
  sunDirection?: THREE.Vector3;
  nightFactor?: number;
  rainIntensity?: number;
  lampPositions?: ReadonlyArray<THREE.Vector3>;
  qualityLevel?: number; // 0 = low, 1 = medium, 2 = high/ultra
}

const TS_DIM = 32;
const TS_CELLS = TS_DIM * TS_DIM;

/**
 * FloodSimulationSystem
 * Real-time 2D Shallow-Water urban flooding & stormwater runoff simulator.
 * Powered by C++20/WASM FloodSimulationKernel (64x64 zero-copy grid) with pure TS 32x32 fallback.
 */
export class FloodSimulationSystem {
  private scene: THREE.Scene;
  private wasmCore: WasmCoreInstance | null = null;
  public overlayMesh: THREE.Mesh;
  private overlayGeo: THREE.PlaneGeometry;
  private overlayMat: THREE.MeshStandardMaterial;
  private overlayVisible: boolean = true;
  private readonly floodDataArray = new Float32Array(64 * 64 * 4);
  private readonly floodDataTex: THREE.DataTexture;

  private worldSize: number = 400;
  private gridDim: number = 64;
  private hasSubsurfaceDrainage: boolean = false;
  private drainageCorridorCount: number = 0;
  private drainageCapacityMultiplier: number = 1.0;
  private bioswaleCount: number = 0;
  private sumurResapanCount: number = 0;
  private isHiddenFor2D: boolean = false;

  // Physical reflective shallow-water shader uniforms (shared across shader compile)
  public readonly shaderUniforms = {
    uFloodDataTex: { value: null as THREE.DataTexture | null },
    uTime: { value: 0.0 },
    uSkyTopColor: { value: new THREE.Color(0x5da9e9) },
    uSkyHorizonColor: { value: new THREE.Color(0xd3effa) },
    uSunDir: { value: new THREE.Vector3(0.55, 0.72, 0.42).normalize() },
    uNightFactor: { value: 0.0 },
    uRainIntensity: { value: 0.85 },
    uQualityLevel: { value: 2.0 },
    uLampPositions: {
      value: Array.from({ length: 8 }, () => new THREE.Vector3(9999, 0, 9999)),
    },
    uLampCount: { value: 0 },
    uPlanarReflectionTex: { value: null as THREE.Texture | null },
    uPlanarReflectionMatrix: { value: new THREE.Matrix4() },
    uPlanarReflectionStrength: { value: 0.0 },
  };
  private readonly fallbackPlanarTex: THREE.DataTexture = (() => {
    const tex = new THREE.DataTexture(new Uint8Array([0, 0, 0, 255]), 1, 1, THREE.RGBAFormat);
    tex.minFilter = THREE.LinearFilter;
    tex.magFilter = THREE.LinearFilter;
    tex.needsUpdate = true;
    return tex;
  })();

  // TS fallback grid (when WASM not initialized)
  private tsGround = new Float32Array(TS_CELLS);
  private tsDepth = new Float32Array(TS_CELLS);
  private tsNext = new Float32Array(TS_CELLS);
  private tsInfil = new Float32Array(TS_CELLS).fill(0.0025);
  private tsDrain = new Float32Array(TS_CELLS);
  private tsFluxL = new Float32Array(TS_CELLS);
  private tsFluxR = new Float32Array(TS_CELLS);
  private tsFluxT = new Float32Array(TS_CELLS);
  private tsFluxB = new Float32Array(TS_CELLS);

  private lastMaxDepthM: number = 0;
  private lastFloodedAreaM2: number = 0;
  private lastTotalVolumeM3: number = 0;
  private lastFloodedCellCount: number = 0;
  private lastFloodedBuildingCount: number = 0;
  private buildingPositionsCache: Array<{ x: number; z: number }> = [];

  constructor(scene: THREE.Scene, wasmCore?: WasmCoreInstance | null) {
    this.scene = scene;
    this.wasmCore = wasmCore ?? WasmCoreBridge.getShared();

    const segs = 63;
    this.overlayGeo = new THREE.PlaneGeometry(this.worldSize, this.worldSize, segs, segs);
    this.overlayGeo.rotateX(-Math.PI / 2);

    // 64x64 RGBA Float32 GPU DataTexture (R = groundY, G = floodDepth) -> 0 CPU vertex-loop updates!
    this.floodDataTex = new THREE.DataTexture(
      this.floodDataArray,
      64,
      64,
      THREE.RGBAFormat,
      THREE.FloatType
    );
    this.floodDataTex.magFilter = THREE.NearestFilter;
    this.floodDataTex.minFilter = THREE.NearestFilter;
    this.floodDataTex.wrapS = THREE.ClampToEdgeWrapping;
    this.floodDataTex.wrapT = THREE.ClampToEdgeWrapping;
    this.floodDataTex.flipY = false;
    this.floodDataTex.generateMipmaps = false;
    this.shaderUniforms.uFloodDataTex.value = this.floodDataTex;
    this.shaderUniforms.uPlanarReflectionTex.value = this.fallbackPlanarTex;

    this.overlayMat = new THREE.MeshStandardMaterial({
      color: 0x091624,
      roughness: 0.08,
      metalness: 0.12,
      envMapIntensity: 0.0,
      transparent: true,
      opacity: 0.96,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -1.5,
      polygonOffsetUnits: -1.5,
    });
    this.overlayMat.customProgramCacheKey = () => 'arscity_flood_reflective_shallow_v10_0';
    this.overlayMat.onBeforeCompile = (shader) => {
      shader.uniforms.uFloodDataTex = this.shaderUniforms.uFloodDataTex;
      shader.uniforms.uTime = this.shaderUniforms.uTime;
      shader.uniforms.uSkyTopColor = this.shaderUniforms.uSkyTopColor;
      shader.uniforms.uSkyHorizonColor = this.shaderUniforms.uSkyHorizonColor;
      shader.uniforms.uSunDir = this.shaderUniforms.uSunDir;
      shader.uniforms.uNightFactor = this.shaderUniforms.uNightFactor;
      shader.uniforms.uRainIntensity = this.shaderUniforms.uRainIntensity;
      shader.uniforms.uQualityLevel = this.shaderUniforms.uQualityLevel;
      shader.uniforms.uLampPositions = this.shaderUniforms.uLampPositions;
      shader.uniforms.uLampCount = this.shaderUniforms.uLampCount;
      shader.uniforms.uPlanarReflectionTex = this.shaderUniforms.uPlanarReflectionTex;
      shader.uniforms.uPlanarReflectionMatrix = this.shaderUniforms.uPlanarReflectionMatrix;
      shader.uniforms.uPlanarReflectionStrength = this.shaderUniforms.uPlanarReflectionStrength;

      shader.vertexShader = shader.vertexShader
        .replace(
          '#include <common>',
          `#include <common>
uniform sampler2D uFloodDataTex;
uniform float uTime;
uniform mat4 uPlanarReflectionMatrix;
varying float vFloodDepth;
varying float vFloodGround;
varying vec2 vFloodUv;
varying vec3 vFloodWorldPos;
varying vec4 vFloodPlanarClip;`
        )
        .replace(
          '#include <begin_vertex>',
          `#include <begin_vertex>
vec2 floodUv = vec2((uv.x * 63.0 + 0.5) / 64.0, ((1.0 - uv.y) * 63.0 + 0.5) / 64.0);
vec4 floodTexel = texture2D(uFloodDataTex, floodUv);
float fGround = floodTexel.r;
float fDepth = clamp(floodTexel.g, 0.0, 0.45);
vFloodUv = vec2(uv.x, 1.0 - uv.y);
vFloodGround = fGround;
vFloodDepth = fDepth;
float waveLift = sin(position.x * 0.65 + uTime * 2.8) * cos(position.z * 0.62 - uTime * 2.2) * 0.006 * smoothstep(0.025, 0.16, fDepth);
float wetRise = 0.145 + fDepth * 0.48;
transformed.y = (fGround >= -0.25) ? (fGround + wetRise + waveLift) : (fGround - 0.25);
vec4 floodWorldV4 = modelMatrix * vec4(transformed, 1.0);
vFloodWorldPos = floodWorldV4.xyz;
vFloodPlanarClip = uPlanarReflectionMatrix * floodWorldV4;`
        );
      shader.fragmentShader = shader.fragmentShader
        .replace(
          '#include <common>',
          `#include <common>
uniform sampler2D uFloodDataTex;
uniform float uTime;
uniform vec3 uSkyTopColor;
uniform vec3 uSkyHorizonColor;
uniform vec3 uSunDir;
uniform float uNightFactor;
uniform float uRainIntensity;
uniform float uQualityLevel;
uniform vec3 uLampPositions[8];
uniform int uLampCount;
uniform sampler2D uPlanarReflectionTex;
uniform float uPlanarReflectionStrength;
varying float vFloodDepth;
varying float vFloodGround;
varying vec2 vFloodUv;
varying vec3 vFloodWorldPos;
varying vec4 vFloodPlanarClip;

float floodHash21(vec2 p) {
  p = fract(p * vec2(123.34, 456.21));
  p += dot(p, p + 45.32);
  return fract(p.x * p.y);
}

float floodValueNoise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(floodHash21(i + vec2(0.0, 0.0)), floodHash21(i + vec2(1.0, 0.0)), u.x),
    mix(floodHash21(i + vec2(0.0, 1.0)), floodHash21(i + vec2(1.0, 1.0)), u.x),
    u.y
  );
}

// Smooth bilinear lookup across the 64x64 RGBA32F shallow-water texture (works without OES_texture_float_linear)
vec2 sampleFloodBilinear(vec2 uv01) {
  vec2 gc = clamp(uv01, 0.0, 1.0) * 63.0;
  vec2 f = fract(gc);
  vec2 base = floor(gc);
  vec2 i0 = (base + 0.5) / 64.0;
  vec2 i1 = (min(base + 1.0, vec2(63.0)) + 0.5) / 64.0;
  vec2 t00 = texture2D(uFloodDataTex, vec2(i0.x, i0.y)).rg;
  vec2 t10 = texture2D(uFloodDataTex, vec2(i1.x, i0.y)).rg;
  vec2 t01 = texture2D(uFloodDataTex, vec2(i0.x, i1.y)).rg;
  vec2 t11 = texture2D(uFloodDataTex, vec2(i1.x, i1.y)).rg;
  return mix(mix(t00, t10, f.x), mix(t01, t11, f.x), f.y);
}

// Concentric raindrop impact rings (returns xy normal perturbation, z ring crest intensity)
vec3 computeRainRippleInfo(vec2 wp, float t) {
  vec3 res = vec3(0.0);
  if (uRainIntensity < 0.05) return res;
  vec2 cell = floor(wp * 0.58);
  vec2 local = fract(wp * 0.58) - 0.5;
  float h = floodHash21(cell);
  float cycle = fract(t * 0.82 + h);
  float r = length(local);
  float ringRadius = cycle * 0.46;
  float distToRing = r - ringRadius;
  float env = (1.0 - cycle) * exp(-abs(distToRing) * 22.0) * smoothstep(0.48, 0.10, r);
  float wave = sin(distToRing * 48.0) * env;
  res.xy += normalize(local + vec2(0.0001)) * wave * 0.24 * uRainIntensity;
  res.z += abs(wave) * 1.15 * uRainIntensity;

  if (uQualityLevel > 0.5) {
    vec2 cell2 = floor(wp * 1.04 + vec2(7.3, 13.7));
    vec2 local2 = fract(wp * 1.04 + vec2(7.3, 13.7)) - 0.5;
    float h2 = floodHash21(cell2);
    float cycle2 = fract(t * 1.08 + h2);
    float r2 = length(local2);
    float ringR2 = cycle2 * 0.44;
    float d2 = r2 - ringR2;
    float env2 = (1.0 - cycle2) * exp(-abs(d2) * 26.0) * smoothstep(0.46, 0.08, r2);
    float wave2 = sin(d2 * 54.0) * env2;
    res.xy += normalize(local2 + vec2(0.0001)) * wave2 * 0.20 * uRainIntensity;
    res.z += abs(wave2) * 0.92 * uRainIntensity;
  }
  return res;
}`
        )
        .replace(
          '#include <color_fragment>',
          `#include <color_fragment>
vec2 sampledFlood = sampleFloodBilinear(vFloodUv);
float shoreNoise = (floodValueNoise(vFloodWorldPos.xz * 0.22) - 0.5) * 0.042 + (floodValueNoise(vFloodWorldPos.xz * 0.55) - 0.5) * 0.018;
float smoothDepth = clamp(sampledFlood.y + shoreNoise * smoothstep(0.0, 0.12, sampledFlood.y), 0.0, 0.45);
if (smoothDepth < 0.018 || sampledFlood.x < -0.25) discard;
float fRatio = clamp(smoothDepth / 0.36, 0.0, 1.0);
vec3 dayWaterBase = mix(vec3(0.06, 0.17, 0.28), vec3(0.025, 0.09, 0.19), fRatio);
vec3 nightWaterBase = mix(vec3(0.005, 0.011, 0.024), vec3(0.003, 0.007, 0.016), fRatio);
diffuseColor.rgb = mix(dayWaterBase, nightWaterBase, uNightFactor);
vec3 fViewDir = normalize(cameraPosition - vFloodWorldPos);
float fNdotV = max(fViewDir.y, 0.0);
float fFresnelA = clamp(0.10 + 0.90 * pow(1.0 - fNdotV, 3.2), 0.12, 0.94);
float shoreEdgeAlpha = smoothstep(0.018, 0.095, smoothDepth);
diffuseColor.a = shoreEdgeAlpha * mix(0.62, 0.92, max(fRatio * 0.78, fFresnelA));`
        )
        .replace(
          '#include <emissivemap_fragment>',
          `#include <emissivemap_fragment>
vec2 sampledFloodE = sampleFloodBilinear(vFloodUv);
float rfRatio = clamp(sampledFloodE.y / 0.36, 0.0, 1.0);
vec3 viewDirW = normalize(cameraPosition - vFloodWorldPos);
float wx = vFloodWorldPos.x;
float wz = vFloodWorldPos.z;
float cap1 = sin(wx * 2.4 + uTime * 3.1 + sin(wz * 1.6 - uTime * 1.9));
float cap2 = cos(wz * 2.6 - uTime * 2.8 + cos(wx * 1.5 + uTime * 2.2));
vec3 rainInfo = computeRainRippleInfo(vFloodWorldPos.xz, uTime);
vec3 waterN = normalize(vec3(
  cap1 * 0.075 + rainInfo.x,
  1.0,
  cap2 * 0.075 + rainInfo.y
));

// Glossy Schlick Fresnel mirror reflection of sky dome & horizon
float NdotV = max(dot(waterN, viewDirW), 0.0);
float fresnel = clamp(0.08 + 0.92 * pow(1.0 - NdotV, 3.3), 0.10, 0.95);
vec3 reflDir = reflect(-viewDirW, waterN);
float skyElev = clamp(reflDir.y * 1.8, 0.0, 1.0);
vec3 daySkyMirror = mix(
  mix(uSkyHorizonColor, vec3(0.66, 0.84, 0.96), 0.35),
  mix(uSkyTopColor, vec3(0.22, 0.48, 0.74), 0.35),
  pow(skyElev, 0.65)
);
vec3 nightSkyMirror = mix(vec3(0.035, 0.075, 0.16), vec3(0.012, 0.028, 0.075), pow(skyElev, 0.7));
vec3 skyRefl = mix(daySkyMirror, nightSkyMirror, uNightFactor);

// Crisp solar specular highlight during day / golden hour
vec3 sunHalf = normalize(normalize(uSunDir) + viewDirW);
float sunSpec = pow(max(dot(waterN, sunHalf), 0.0), 82.0) * (1.0 - uNightFactor * 0.95);
vec3 sunGlintCol = mix(vec3(1.0, 0.96, 0.88), vec3(1.0, 0.72, 0.42), clamp(1.0 - uSunDir.y * 2.0, 0.0, 1.0));

// Nighttime warm 2700K streetlight & glowing window reflection streaks shimmering on dark rippled water
vec3 nightLampRefl = vec3(0.0);
if (uNightFactor > 0.05) {
  vec3 warmLampCol = vec3(1.0, 0.74, 0.30);
  vec3 amberWindowCol = vec3(1.0, 0.64, 0.22);
  for (int i = 0; i < 8; i++) {
    if (i >= uLampCount) break;
    vec3 toLamp = uLampPositions[i] - vFloodWorldPos;
    float dHoriz = length(toLamp.xz);
    float atten = 1.0 / (1.0 + dHoriz * dHoriz * 0.0022);
    vec3 lDir = normalize(vec3(toLamp.x, max(3.6, toLamp.y), toLamp.z));
    vec3 hVec = normalize(lDir + viewDirW);
    float shimmerRipple = 0.62 + 0.38 * sin(wx * 3.1 + wz * 2.7 + uTime * 3.8 + cap1 * 3.4);
    float specColumn = pow(max(dot(waterN, hVec), 0.0), 26.0) * shimmerRipple;
    float midStreak = pow(max(dot(waterN, hVec), 0.0), 7.5) * (0.72 + 0.28 * cap2);
    nightLampRefl += warmLampCol * (specColumn * 4.2 + midStreak * 0.88) * atten * uNightFactor;
  }
  // Shimmering warm amber window glow ribbons reflected from adjacent storefronts along ripples
  float winShimmer = pow(max(0.0, 0.5 + 0.5 * sin(wx * 1.15 + cap1 * 3.8) * cos(wz * 0.85 + cap2 * 3.8)), 3.2);
  nightLampRefl += amberWindowCol * winShimmer * (0.20 + 0.36 * fresnel) * uNightFactor;
}

// Crisp bright concentric raindrop ring crests (calibrated subtle at night so real-time dark mirror stays rich!)
vec3 ringHighlight = mix(vec3(0.84, 0.94, 1.0), vec3(0.75, 0.68, 0.52), uNightFactor) * clamp(rainInfo.z * mix(0.72, 0.26, uNightFactor), 0.0, mix(0.54, 0.22, uNightFactor));

// Real-Time Planar Mirror Reflection on deep flood puddles (buildings, streetlights, night windows, living clouds)
vec3 planarFloodMirror = vec3(0.0);
float planarBlend = 0.0;
if (uPlanarReflectionStrength > 0.001 && vFloodPlanarClip.w > 0.001) {
  vec2 rawUV = vFloodPlanarClip.xy / vFloodPlanarClip.w;
  vec2 rippleDistort = (waterN.xz) * mix(0.018, 0.007, clamp(length(cameraPosition - vFloodWorldPos) / 80.0, 0.0, 1.0));
  vec2 reflUV = clamp(rawUV + rippleDistort, vec2(0.002), vec2(0.998));
  float edgeMask = smoothstep(0.0, 0.035, rawUV.x) * smoothstep(1.0, 0.965, rawUV.x)
                 * smoothstep(0.0, 0.035, rawUV.y) * smoothstep(1.0, 0.965, rawUV.y);
  planarFloodMirror = texture2D(uPlanarReflectionTex, reflUV).rgb;
  planarBlend = clamp(uPlanarReflectionStrength * edgeMask * mix(0.62, 0.95, fresnel) * smoothstep(0.022, 0.10, sampledFloodE.y), 0.0, 0.95);
}

vec3 envRefl = mix(
  skyRefl * mix(0.22, 0.72, fresnel) * mix(0.88, 1.12, rfRatio) * (1.0 - uNightFactor * 0.72),
  planarFloodMirror * mix(0.92, 0.92, uNightFactor),
  planarBlend
);
totalEmissiveRadiance += envRefl;
totalEmissiveRadiance += sunGlintCol * sunSpec * 0.95;
// When real-time planar mirror is active at night, keep procedural lamp glow very subtle so real dark sky & window mirror pops!
totalEmissiveRadiance += min(nightLampRefl, vec3(0.55)) * mix(1.0, 0.12, planarBlend);
totalEmissiveRadiance += ringHighlight;`
        );
    };

    this.overlayMesh = new THREE.Mesh(this.overlayGeo, this.overlayMat);
    this.overlayMesh.name = 'FloodWaterOverlayMesh';
    this.overlayMesh.visible = false;
    this.overlayMesh.castShadow = false;
    this.overlayMesh.receiveShadow = false;
    this.overlayMesh.renderOrder = 4;
    this.overlayMesh.userData.isNoCollision = true;
    this.overlayMesh.userData.excludeFromGTAO = true;
    this.scene.add(this.overlayMesh);
  }

  public attachWasmCore(core: WasmCoreInstance | null): void {
    this.wasmCore = core;
  }

  private resolveCore(): WasmCoreInstance | null {
    if (this.wasmCore && typeof this.wasmCore.exports.flood_step === 'function') {
      return this.wasmCore;
    }
    const shared = WasmCoreBridge.getShared();
    if (shared && typeof shared.exports.flood_step === 'function') {
      this.wasmCore = shared;
      return shared;
    }
    return null;
  }

  public setOverlayVisible(visible: boolean): void {
    this.overlayVisible = visible;
    if (!visible || this.isHiddenFor2D) {
      this.overlayMesh.visible = false;
    } else if (this.lastFloodedCellCount > 0) {
      this.overlayMesh.visible = true;
    }
  }

  public set2DModeHidden(hidden: boolean): void {
    this.isHiddenFor2D = hidden;
    if (hidden) {
      this.overlayMesh.visible = false;
    } else if (this.overlayVisible && this.lastFloodedCellCount > 0) {
      this.overlayMesh.visible = true;
    }
  }

  public setReflectionEnvironment(env: FloodReflectionEnv): void {
    this.shaderUniforms.uTime.value = env.timeSec;
    if (env.skyTopColor) this.shaderUniforms.uSkyTopColor.value.copy(env.skyTopColor);
    if (env.skyHorizonColor) this.shaderUniforms.uSkyHorizonColor.value.copy(env.skyHorizonColor);
    if (env.sunDirection) this.shaderUniforms.uSunDir.value.copy(env.sunDirection).normalize();
    if (typeof env.nightFactor === 'number') {
      this.shaderUniforms.uNightFactor.value = THREE.MathUtils.clamp(env.nightFactor, 0, 1);
    }
    if (typeof env.rainIntensity === 'number') {
      this.shaderUniforms.uRainIntensity.value = THREE.MathUtils.clamp(env.rainIntensity, 0, 1.25);
    }
    if (typeof env.qualityLevel === 'number') {
      this.shaderUniforms.uQualityLevel.value = env.qualityLevel;
    }
    if (env.lampPositions) {
      const lamps = this.shaderUniforms.uLampPositions.value;
      const count = Math.min(8, env.lampPositions.length);
      this.shaderUniforms.uLampCount.value = count;
      for (let i = 0; i < count; i++) {
        lamps[i].copy(env.lampPositions[i]);
      }
    }
  }

  public setPlanarReflection(
    texture: THREE.Texture | null,
    matrix: THREE.Matrix4,
    strength: number
  ): void {
    this.shaderUniforms.uPlanarReflectionTex.value = texture || this.fallbackPlanarTex;
    this.shaderUniforms.uPlanarReflectionMatrix.value.copy(matrix);
    this.shaderUniforms.uPlanarReflectionStrength.value = THREE.MathUtils.clamp(strength, 0, 1);
  }

  public getAverageFloodSurfaceY(): number {
    let sumY = 0;
    let count = 0;
    let maxY = -Infinity;
    for (let i = 0; i < 64 * 64; i++) {
      const g = this.floodDataArray[i * 4];
      const d = this.floodDataArray[i * 4 + 1];
      if (d > 0.03 && g >= -0.05) {
        const surfY = g + 0.145 + d * 0.48;
        sumY += surfY;
        count++;
        if (surfY > maxY) maxY = surfY;
      }
    }
    if (count > 0) {
      // Blend toward upper flood surface so planar clip sits cleanly above asphalt carriageway (y = +0.10m)
      return Math.max(0.22, (sumY / count) * 0.35 + maxY * 0.65);
    }
    return 0.26;
  }

  /**
   * Injects localized standing flood water (0..0.45m) into the active WASM or TS shallow-water grid.
   * Useful for deterministic heavy-storm depressions and real-time drainage tests.
   */
  public seedFloodPuddle(worldX: number, worldZ: number, radiusM: number = 18.0, depthM: number = 0.28): void {
    const clampedDepth = THREE.MathUtils.clamp(depthM, 0.02, 0.45);
    const core = this.resolveCore();
    const half = this.worldSize * 0.5;
    if (core) {
      const dim = core.exports.flood_grid_dim();
      const depths = core.f32View(core.exports.flood_depths_ptr(), dim * dim);
      const grounds = core.f32View(core.exports.flood_ground_ptr(), dim * dim);
      const invDenom = 1 / Math.max(1, dim - 1);
      let cells = 0;
      let maxD = 0;
      let vol = 0;
      const cellSize = this.worldSize / dim;
      const cellArea = cellSize * cellSize;
      for (let r = 0; r < dim; r++) {
        const wz = -half + r * invDenom * this.worldSize;
        for (let c = 0; c < dim; c++) {
          const wx = -half + c * invDenom * this.worldSize;
          const idx = r * dim + c;
          const d = Math.hypot(wx - worldX, wz - worldZ);
          if (d <= radiusM && grounds[idx] >= -0.25) {
            const falloff = Math.cos((d / Math.max(1, radiusM)) * Math.PI * 0.5);
            const target = clampedDepth * Math.max(0.25, falloff);
            if (target > depths[idx]) depths[idx] = target;
          }
          if (depths[idx] > maxD) maxD = depths[idx];
          vol += depths[idx] * cellArea;
          if (depths[idx] > 0.02 && grounds[idx] >= -0.25) cells++;
        }
      }
      this.lastMaxDepthM = Math.max(this.lastMaxDepthM, maxD);
      this.lastFloodedCellCount = Math.max(this.lastFloodedCellCount, cells);
      this.lastFloodedAreaM2 = Math.max(this.lastFloodedAreaM2, cells * cellArea);
      this.lastTotalVolumeM3 = Math.max(this.lastTotalVolumeM3, vol);
      this.refreshOverlayGeometry(core);
      return;
    }

    const cellSize = this.worldSize / TS_DIM;
    const cellArea = cellSize * cellSize;
    let cells = 0;
    let maxD = 0;
    let vol = 0;
    for (let r = 0; r < TS_DIM; r++) {
      const wz = -half + (r / (TS_DIM - 1)) * this.worldSize;
      for (let c = 0; c < TS_DIM; c++) {
        const wx = -half + (c / (TS_DIM - 1)) * this.worldSize;
        const idx = r * TS_DIM + c;
        const d = Math.hypot(wx - worldX, wz - worldZ);
        if (d <= radiusM && this.tsGround[idx] >= -0.25) {
          const falloff = Math.cos((d / Math.max(1, radiusM)) * Math.PI * 0.5);
          const target = clampedDepth * Math.max(0.25, falloff);
          if (target > this.tsDepth[idx]) this.tsDepth[idx] = target;
        }
        if (this.tsDepth[idx] > maxD) maxD = this.tsDepth[idx];
        vol += this.tsDepth[idx] * cellArea;
        if (this.tsDepth[idx] > 0.02 && this.tsGround[idx] >= -0.25) cells++;
      }
    }
    this.lastMaxDepthM = Math.max(this.lastMaxDepthM, maxD);
    this.lastFloodedCellCount = Math.max(this.lastFloodedCellCount, cells);
    this.lastFloodedAreaM2 = Math.max(this.lastFloodedAreaM2, cells * cellArea);
    this.lastTotalVolumeM3 = Math.max(this.lastTotalVolumeM3, vol);
    this.refreshOverlayGeometry(null);
  }

  public clearWater(): void {
    const core = this.resolveCore();
    if (core) {
      core.exports.flood_clear_water();
    }
    this.tsDepth.fill(0);
    this.tsNext.fill(0);
    this.tsFluxL.fill(0);
    this.tsFluxR.fill(0);
    this.tsFluxT.fill(0);
    this.tsFluxB.fill(0);
    this.lastMaxDepthM = 0;
    this.lastFloodedAreaM2 = 0;
    this.lastTotalVolumeM3 = 0;
    this.lastFloodedCellCount = 0;
    this.lastFloodedBuildingCount = 0;
    this.floodDataArray.fill(0);
    this.floodDataTex.needsUpdate = true;
    this.overlayMesh.visible = false;
  }

  public syncEnvironment(
    terrain?: Terrain | null,
    lotManager?: LotManager | null,
    landscapeManager?: LandscapeManager | null,
    riverManager?: RiverManager | null,
    subsurfaceUtilityManager?: SubsurfaceUtilityManager | null,
    buildingManager?: BuildingManager | null
  ): void {
    const size = terrain?.size ?? 400;
    if (Math.abs(size - this.worldSize) > 0.5) {
      this.worldSize = size;
      this.scene.remove(this.overlayMesh);
      this.overlayGeo.dispose();
      this.overlayGeo = new THREE.PlaneGeometry(this.worldSize, this.worldSize, 63, 63);
      this.overlayGeo.rotateX(-Math.PI / 2);
      this.overlayMesh = new THREE.Mesh(this.overlayGeo, this.overlayMat);
      this.overlayMesh.name = 'FloodWaterOverlayMesh';
      this.overlayMesh.visible = false;
      this.overlayMesh.castShadow = false;
      this.overlayMesh.receiveShadow = false;
      this.overlayMesh.renderOrder = 4;
      this.overlayMesh.userData.isNoCollision = true;
      this.overlayMesh.userData.excludeFromGTAO = true;
      this.scene.add(this.overlayMesh);
    }

    this.buildingPositionsCache = [];
    if (buildingManager) {
      for (const b of buildingManager.buildings.values()) {
        this.buildingPositionsCache.push({ x: b.position.x, z: b.position.z });
      }
    }

    this.bioswaleCount = 0;
    this.sumurResapanCount = 0;
    const landscapeDrainCorridors: Array<{ ax: number; az: number; bx: number; bz: number; radiusM: number; drainRate: number }> = [];
    if (landscapeManager) {
      for (const item of landscapeManager.items.values()) {
        if (item.type === 'bioswale_channel') {
          this.bioswaleCount++;
          const halfLen = Math.max(4.0, (item.length || 12) * 0.5);
          const rot = item.rotationY || 0;
          const dx = Math.sin(rot) * halfLen;
          const dz = Math.cos(rot) * halfLen;
          landscapeDrainCorridors.push({
            ax: item.position.x - dx,
            az: item.position.z - dz,
            bx: item.position.x + dx,
            bz: item.position.z + dz,
            radiusM: 22.0,
            drainRate: 0.046,
          });
        } else if (item.type === 'well') {
          this.sumurResapanCount++;
          landscapeDrainCorridors.push({
            ax: item.position.x - 0.5,
            az: item.position.z,
            bx: item.position.x + 0.5,
            bz: item.position.z,
            radiusM: 18.0,
            drainRate: 0.056,
          });
        } else if (item.type === 'biopore') {
          landscapeDrainCorridors.push({
            ax: item.position.x - 0.3,
            az: item.position.z,
            bx: item.position.x + 0.3,
            bz: item.position.z,
            radiusM: 11.0,
            drainRate: 0.022,
          });
        } else if (item.type === 'retention_pond') {
          landscapeDrainCorridors.push({
            ax: item.position.x - 4.0,
            az: item.position.z,
            bx: item.position.x + 4.0,
            bz: item.position.z,
            radiusM: 24.0,
            drainRate: 0.042,
          });
        }
      }
    }

    const drainCorridors = subsurfaceUtilityManager ? subsurfaceUtilityManager.getDrainageCorridors() : [];
    const allDrainCorridors = [...drainCorridors, ...landscapeDrainCorridors];
    this.drainageCorridorCount = allDrainCorridors.length;
    this.hasSubsurfaceDrainage = allDrainCorridors.length > 0;
    this.drainageCapacityMultiplier =
      (subsurfaceUtilityManager ? subsurfaceUtilityManager.getDrainageCapacityMultiplier() : 1.0) +
      this.bioswaleCount * 0.12 +
      this.sumurResapanCount * 0.15;

    const core = this.resolveCore();
    if (core) {
      const ex = core.exports;
      this.gridDim = ex.flood_grid_dim();
      const prevDepths = new Float32Array(core.f32View(ex.flood_depths_ptr(), this.gridDim * this.gridDim));
      ex.flood_configure(this.worldSize);

      if (terrain) {
        const groundView = core.f32View(ex.flood_ground_ptr(), this.gridDim * this.gridDim);
        const half = this.worldSize * 0.5;
        const invDenom = 1 / Math.max(1, this.gridDim - 1);
        const hasDesignFn = typeof (terrain as any).getDesignSurfaceHeightAt === 'function';
        const terrainSyncedToSameCore = (terrain as any).wasmCore === core && terrain.syncHeightsToWasm?.();
        if (terrainSyncedToSameCore) {
          ex.flood_sync_ground_from_terrain();
          if (hasDesignFn) {
            for (let r = 0; r < this.gridDim; r++) {
              const wz = -half + r * invDenom * this.worldSize;
              for (let c = 0; c < this.gridDim; c++) {
                const idx = r * this.gridDim + c;
                if (groundView[idx] < -0.05) {
                  const wx = -half + c * invDenom * this.worldSize;
                  const designY = (terrain as any).getDesignSurfaceHeightAt(wx, wz);
                  // Preserve sub-asphalt roadbed trenches as floodable street elevation (never flood true river/sea beds!)
                  if (designY >= -0.05) {
                    groundView[idx] = designY;
                  }
                }
              }
            }
          }
        } else {
          for (let r = 0; r < this.gridDim; r++) {
            const wz = -half + r * invDenom * this.worldSize;
            for (let c = 0; c < this.gridDim; c++) {
              const wx = -half + c * invDenom * this.worldSize;
              const rawY = terrain.getHeightAt(wx, wz);
              const designY = hasDesignFn ? (terrain as any).getDesignSurfaceHeightAt(wx, wz) : rawY;
              groundView[r * this.gridDim + c] = designY >= -0.05 ? Math.max(rawY, designY) : rawY;
            }
          }
        }
      }
      ex.flood_reset_hydrology();

      if (lotManager) {
        for (const lot of lotManager.lots.values()) {
          const kdhRatio = (lot.metrics?.kdhPercent ?? 20) / 100.0;
          ex.flood_apply_lot_kdh(
            lot.position.x,
            lot.position.z,
            Math.max(4, (lot.width || 16) * 0.5),
            Math.max(4, (lot.length || 16) * 0.5),
            kdhRatio
          );
        }
      }

      if (landscapeManager) {
        for (const item of landscapeManager.items.values()) {
          if (item.type === 'bioswale_channel') {
            ex.flood_apply_lot_kdh(item.position.x, item.position.z, 14.0, 14.0, 0.95);
          } else if (item.type === 'well') {
            ex.flood_apply_lot_kdh(item.position.x, item.position.z, 12.0, 12.0, 0.92);
          } else if (item.type === 'biopore' || item.type === 'retention_pond') {
            ex.flood_apply_lot_kdh(item.position.x, item.position.z, 10.0, 10.0, 0.85);
          } else if (item.type === 'grass_garden' || item.type === 'tree_banyan_kurung' || item.type.startsWith('tree_')) {
            ex.flood_apply_lot_kdh(item.position.x, item.position.z, 6.0, 6.0, 0.45);
          }
        }
      }

      if (riverManager && (riverManager as any).segments) {
        for (const seg of (riverManager as any).segments.values()) {
          const cps = seg.controlPoints;
          if (!Array.isArray(cps) || cps.length < 2) continue;
          for (let i = 0; i < cps.length - 1; i++) {
            ex.flood_add_drainage_corridor(
              cps[i].x,
              cps[i].z,
              cps[i + 1].x,
              cps[i + 1].z,
              22.0,
              0.015
            );
          }
        }
      }

      for (const c of allDrainCorridors) {
        ex.flood_add_drainage_corridor(c.ax, c.az, c.bx, c.bz, c.radiusM, c.drainRate);
      }

      // Restore previous depth smoothly if dimension matches
      if (prevDepths.length === this.gridDim * this.gridDim) {
        core.f32View(ex.flood_depths_ptr(), prevDepths.length).set(prevDepths);
      }
      return;
    }

    // Pure TS fallback ground + hydrology sync (32x32)
    this.tsInfil.fill(0.0025);
    this.tsDrain.fill(0);
    const half = this.worldSize * 0.5;
    const hasDesignFnTs = Boolean(terrain && typeof (terrain as any).getDesignSurfaceHeightAt === 'function');
    for (let r = 0; r < TS_DIM; r++) {
      const wz = -half + (r / (TS_DIM - 1)) * this.worldSize;
      for (let c = 0; c < TS_DIM; c++) {
        const wx = -half + (c / (TS_DIM - 1)) * this.worldSize;
        const rawY = terrain ? terrain.getHeightAt(wx, wz) : 0;
        const designY = hasDesignFnTs ? (terrain as any).getDesignSurfaceHeightAt(wx, wz) : rawY;
        this.tsGround[r * TS_DIM + c] = designY >= -0.05 ? Math.max(rawY, designY) : rawY;
      }
    }
    if (lotManager) {
      for (const lot of lotManager.lots.values()) {
        const kdhRatio = (lot.metrics?.kdhPercent ?? 20) / 100.0;
        const infil = kdhRatio < 0.15 ? 0.0002 : kdhRatio >= 0.35 ? 0.0095 : 0.0022;
        const hw = Math.max(4, (lot.width || 16) * 0.5);
        const hl = Math.max(4, (lot.length || 16) * 0.5);
        for (let r = 0; r < TS_DIM; r++) {
          const wz = -half + (r / (TS_DIM - 1)) * this.worldSize;
          if (Math.abs(wz - lot.position.z) > hl) continue;
          for (let c = 0; c < TS_DIM; c++) {
            const wx = -half + (c / (TS_DIM - 1)) * this.worldSize;
            if (Math.abs(wx - lot.position.x) <= hw) {
              this.tsInfil[r * TS_DIM + c] = infil;
            }
          }
        }
      }
    }
    for (const c of allDrainCorridors) {
      for (let r = 0; r < TS_DIM; r++) {
        const wz = -half + (r / (TS_DIM - 1)) * this.worldSize;
        for (let col = 0; col < TS_DIM; col++) {
          const wx = -half + (col / (TS_DIM - 1)) * this.worldSize;
          const dx = c.bx - c.ax;
          const dz = c.bz - c.az;
          const l2 = dx * dx + dz * dz;
          const t = l2 > 1e-6 ? Math.max(0, Math.min(1, ((wx - c.ax) * dx + (wz - c.az) * dz) / l2)) : 0;
          const d = Math.hypot(wx - (c.ax + dx * t), wz - (c.az + dz * t));
          if (d <= c.radiusM) {
            this.tsDrain[r * TS_DIM + col] += c.drainRate * (1 - (d / c.radiusM) * 0.4);
          }
        }
      }
    }
    if (landscapeManager) {
      for (const item of landscapeManager.items.values()) {
        if (item.type === 'bioswale_channel' || item.type === 'well' || item.type === 'biopore' || item.type === 'retention_pond') {
          const rad = item.type === 'bioswale_channel' ? 16.0 : item.type === 'well' ? 14.0 : 10.0;
          const bonusInfil = item.type === 'well' ? 0.032 : item.type === 'bioswale_channel' ? 0.028 : 0.015;
          for (let r = 0; r < TS_DIM; r++) {
            const wz = -half + (r / (TS_DIM - 1)) * this.worldSize;
            for (let col = 0; col < TS_DIM; col++) {
              const wx = -half + (col / (TS_DIM - 1)) * this.worldSize;
              const dist = Math.hypot(wx - item.position.x, wz - item.position.z);
              if (dist <= rad) {
                this.tsInfil[r * TS_DIM + col] = Math.max(
                  this.tsInfil[r * TS_DIM + col],
                  bonusInfil * (1 - (dist / rad) * 0.45)
                );
              }
            }
          }
        }
      }
    }
  }

  public getWaterDepthAt(worldX: number, worldZ: number): number {
    const core = this.resolveCore();
    if (core) {
      return core.exports.flood_depth_at(worldX, worldZ);
    }
    const half = this.worldSize * 0.5;
    const nx = Math.max(0, Math.min(1, (worldX + half) / this.worldSize));
    const nz = Math.max(0, Math.min(1, (worldZ + half) / this.worldSize));
    const c = Math.round(nx * (TS_DIM - 1));
    const r = Math.round(nz * (TS_DIM - 1));
    return this.tsDepth[r * TS_DIM + c] || 0;
  }

  public update(
    dtSec: number,
    weatherType: WeatherType,
    wetnessFactor: number,
    forcedRainfallMmHr?: number
  ): void {
    const rainMm =
      typeof forcedRainfallMmHr === 'number'
        ? Math.max(0, forcedRainfallMmHr)
        : weatherType === 'rain'
          ? 78.0 * Math.max(0.35, wetnessFactor)
          : 0.0;

    if (rainMm <= 0.1 && this.lastTotalVolumeM3 <= 0.05) {
      if (this.overlayMesh.visible) this.overlayMesh.visible = false;
      return;
    }

    const core = this.resolveCore();
    const drainMul = this.hasSubsurfaceDrainage
      ? 1.15 * Math.max(1.0, this.drainageCapacityMultiplier)
      : 0.65;

    if (core) {
      const ex = core.exports;
      ex.flood_step(dtSec, rainMm, drainMul);
      this.lastMaxDepthM = ex.flood_out_max_depth();
      this.lastFloodedAreaM2 = ex.flood_out_flooded_area();
      this.lastTotalVolumeM3 = ex.flood_out_volume();
      this.lastFloodedCellCount = ex.flood_out_cell_count();
    } else {
      this.stepTSFallback(dtSec, rainMm, drainMul);
    }

    // Count impacted buildings (> 4cm standing water)
    let impacted = 0;
    for (let i = 0; i < this.buildingPositionsCache.length; i++) {
      const bp = this.buildingPositionsCache[i];
      if (this.getWaterDepthAt(bp.x, bp.z) > 0.04) {
        impacted++;
      }
    }
    this.lastFloodedBuildingCount = impacted;

    this.refreshOverlayGeometry(core);
  }

  private stepTSFallback(dtSec: number, rainMm: number, drainMul: number): void {
    const dt = Math.max(0.001, Math.min(0.10, dtSec));
    const rainAdd = ((rainMm * 0.001) / 3600.0) * dt * 180.0;
    const gFactor = 4.5 * dt;
    const damping = 0.86;
    const cellSize = this.worldSize / TS_DIM;

    for (let i = 0; i < TS_CELLS; i++) {
      const seaDrain = this.tsGround[i] < -0.25 ? 0.025 : 0.0;
      const dryEvap = rainMm <= 0.1 ? 0.015 : 0.0;
      const loss = (this.tsInfil[i] + this.tsDrain[i] * drainMul + seaDrain + dryEvap) * dt;
      this.tsDepth[i] = Math.max(0, this.tsDepth[i] + rainAdd - loss);
    }

    for (let r = 0; r < TS_DIM; r++) {
      for (let c = 0; c < TS_DIM; c++) {
        const idx = r * TS_DIM + c;
        const d = this.tsDepth[idx];
        if (d <= 1e-5) {
          this.tsFluxL[idx] = this.tsFluxR[idx] = this.tsFluxT[idx] = this.tsFluxB[idx] = 0;
          continue;
        }
        const h = this.tsGround[idx] + d;
        let fL = c > 0 ? Math.max(0, this.tsFluxL[idx] * damping + gFactor * (h - (this.tsGround[idx - 1] + this.tsDepth[idx - 1]))) : 0;
        let fR = c < TS_DIM - 1 ? Math.max(0, this.tsFluxR[idx] * damping + gFactor * (h - (this.tsGround[idx + 1] + this.tsDepth[idx + 1]))) : 0;
        let fT = r > 0 ? Math.max(0, this.tsFluxT[idx] * damping + gFactor * (h - (this.tsGround[idx - TS_DIM] + this.tsDepth[idx - TS_DIM]))) : 0;
        let fB = r < TS_DIM - 1 ? Math.max(0, this.tsFluxB[idx] * damping + gFactor * (h - (this.tsGround[idx + TS_DIM] + this.tsDepth[idx + TS_DIM]))) : 0;
        const outSum = fL + fR + fT + fB;
        if (outSum * dt > d && outSum > 1e-8) {
          const k = d / (outSum * dt + 1e-7);
          fL *= k;
          fR *= k;
          fT *= k;
          fB *= k;
        }
        this.tsFluxL[idx] = fL;
        this.tsFluxR[idx] = fR;
        this.tsFluxT[idx] = fT;
        this.tsFluxB[idx] = fB;
      }
    }

    let maxD = 0;
    let totalVol = 0;
    let cells = 0;
    const cellArea = cellSize * cellSize;
    for (let r = 0; r < TS_DIM; r++) {
      for (let c = 0; c < TS_DIM; c++) {
        const idx = r * TS_DIM + c;
        const inL = c > 0 ? this.tsFluxR[idx - 1] : 0;
        const inR = c < TS_DIM - 1 ? this.tsFluxL[idx + 1] : 0;
        const inT = r > 0 ? this.tsFluxB[idx - TS_DIM] : 0;
        const inB = r < TS_DIM - 1 ? this.tsFluxT[idx + TS_DIM] : 0;
        const outSum = this.tsFluxL[idx] + this.tsFluxR[idx] + this.tsFluxT[idx] + this.tsFluxB[idx];
        const nextD = Math.max(0, this.tsDepth[idx] + (inL + inR + inT + inB - outSum) * dt);
        this.tsNext[idx] = nextD;
        if (nextD > maxD) maxD = nextD;
        totalVol += nextD * cellArea;
        if (nextD > 0.03 && this.tsGround[idx] >= -0.25) cells++;
      }
    }
    this.tsDepth.set(this.tsNext);
    this.lastMaxDepthM = maxD;
    this.lastFloodedCellCount = cells;
    this.lastFloodedAreaM2 = cells * cellArea;
    this.lastTotalVolumeM3 = totalVol;
  }

  public getFloodDataTexture(): THREE.DataTexture {
    return this.floodDataTex;
  }

  public async stepAsyncViaWorker(
    dtSec: number,
    rainfallMmHr: number,
    drainageMultiplier: number
  ) {
    return simulationWorkerBridge.evaluateFloodOffThread(
      this.worldSize,
      dtSec,
      rainfallMmHr,
      drainageMultiplier
    );
  }

  private refreshOverlayGeometry(core: WasmCoreInstance | null): void {
    if (!this.overlayVisible || this.isHiddenFor2D || this.lastFloodedCellCount === 0) {
      this.overlayMesh.visible = false;
      return;
    }

    const data = this.floodDataArray;
    if (core) {
      const dim = core.exports.flood_grid_dim();
      const depths = core.f32View(core.exports.flood_depths_ptr(), dim * dim);
      const grounds = core.f32View(core.exports.flood_ground_ptr(), dim * dim);
      const len = Math.min(4096, dim * dim);
      for (let i = 0; i < len; i++) {
        const base = i * 4;
        data[base + 0] = grounds[i];
        data[base + 1] = depths[i];
        data[base + 2] = 0;
        data[base + 3] = 1;
      }
    } else {
      for (let r = 0; r < 64; r++) {
        const sr = Math.min(TS_DIM - 1, Math.floor((r / 63) * (TS_DIM - 1)));
        for (let c = 0; c < 64; c++) {
          const sc = Math.min(TS_DIM - 1, Math.floor((c / 63) * (TS_DIM - 1)));
          const sIdx = sr * TS_DIM + sc;
          const base = (r * 64 + c) * 4;
          data[base + 0] = this.tsGround[sIdx];
          data[base + 1] = this.tsDepth[sIdx];
          data[base + 2] = 0;
          data[base + 3] = 1;
        }
      }
    }

    this.floodDataTex.needsUpdate = true;
    this.overlayMesh.visible = true;
  }

  public getTelemetry(): FloodTelemetry {
    const riskStatus: FloodTelemetry['riskStatus'] =
      this.lastFloodedAreaM2 >= 500 || this.lastMaxDepthM >= 0.22
        ? 'flood'
        : this.lastFloodedAreaM2 >= 80 || this.lastMaxDepthM >= 0.08
          ? 'watch'
          : 'safe';
    return {
      gridDim: this.resolveCore() ? this.gridDim : TS_DIM,
      maxFloodDepthM: Number(this.lastMaxDepthM.toFixed(3)),
      floodedAreaM2: Math.round(this.lastFloodedAreaM2),
      totalVolumeM3: Math.round(this.lastTotalVolumeM3),
      floodedCellCount: this.lastFloodedCellCount,
      floodedBuildingCount: this.lastFloodedBuildingCount,
      drainagePipeReliefPct: this.hasSubsurfaceDrainage
        ? Math.min(96, Math.round((22 + this.drainageCorridorCount * 3 + this.bioswaleCount * 6 + this.sumurResapanCount * 7) * (0.75 + 0.25 * Math.min(3.0, this.drainageCapacityMultiplier))))
        : 0,
      bioswaleCount: this.bioswaleCount,
      sumurResapanCount: this.sumurResapanCount,
      isActive: this.lastFloodedCellCount > 0,
      riskStatus,
    };
  }

  public dispose(): void {
    this.clearWater();
    if (this.overlayMesh.parent) {
      this.overlayMesh.parent.remove(this.overlayMesh);
    }
    this.overlayGeo.dispose();
    this.overlayMat.dispose();
    this.floodDataTex.dispose();
    this.fallbackPlanarTex.dispose();
  }
}
