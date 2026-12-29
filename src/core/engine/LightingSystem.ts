import * as THREE from 'three';
import { RGBELoader } from 'three/examples/jsm/loaders/RGBELoader.js';
import { calculateSolarPosition, SolarCoordinates } from '../math/SolarPosition';
import { GRAPHICS_PRESETS, GraphicsQuality } from './GraphicsPresets';
import type { WeatherType } from '../../world/WeatherSystem';
import { MaterialLibrary } from '../../materials/MaterialLibrary';
import { ProceduralTextureGen } from '../../materials/ProceduralTextureGen';
import { RoadPropPlacer } from '../../roads/RoadPropPlacer';
import { LandscapeManager } from '../../world/LandscapeManager';
import { WasmCoreBridge } from '../../wasm/WasmCoreBridge';

export type EnvMapPhase = 'day' | 'golden_hour' | 'night' | 'overcast';
export type CloudDensityMode = 'auto' | 'clear' | 'cloudy' | 'overcast';
export type LunarPhaseName = 'new' | 'crescent' | 'quarter' | 'gibbous' | 'full';

export interface LunarState {
  direction: THREE.Vector3;
  phase: number;        // 0.0 = New, 0.25 = First Quarter, 0.5 = Full, 0.75 = Last Quarter
  illumination: number; // 0.0..1.0 lit fraction of lunar disc
  phaseName: LunarPhaseName;
  visibility: number;   // 0.0..1.0 smooth nocturnal visibility (18:00 - 06:00)
}

export const SYNODIC_MONTH_DAYS = 29.53058867;
export const LUNAR_NEW_MOON_ANCHOR_DAY = 13.0;
export const POST_RAIN_RAINBOW_MIN_ELEV_DEG = 5.0;
export const POST_RAIN_RAINBOW_MAX_ELEV_DEG = 52.0;

/**
 * Computes true unclamped 3D solar direction vector from astronomical altitude & azimuth.
 * Unlike SolarCoordinates.direction (which clamps Y >= 0.01 for directional shadow safety),
 * this preserves negative Y at night so sun discs set cleanly below the horizon and
 * the Moon arcs accurately along the opposite nocturnal path.
 */
export function computeTrueSolarDirection(coords: SolarCoordinates): THREE.Vector3 {
  const cosAlt = Math.cos(coords.altitude);
  return new THREE.Vector3(
    Math.sin(coords.azimuth) * cosAlt,
    Math.sin(coords.altitude),
    -Math.cos(coords.azimuth) * cosAlt
  ).normalize();
}

/**
 * Computes automatic lunar phase [0, 1) and illumination fraction [0, 1] from dayOfYear.
 * - dayOfYear = 172 (June solstice default): Waxing Gibbous (~87% illuminated, crisp terminator + maria)
 * - dayOfYear = 80 (March equinox): First Quarter (~56% illuminated)
 * - dayOfYear = 355 (December solstice): Waning Gibbous (~94% illuminated)
 */
export function computeLunarPhase(dayOfYear: number): {
  phase: number;
  illumination: number;
  phaseName: LunarPhaseName;
} {
  const raw = (dayOfYear - LUNAR_NEW_MOON_ANCHOR_DAY) / SYNODIC_MONTH_DAYS;
  const phase = ((raw % 1) + 1) % 1;
  const illumination = 0.5 - 0.5 * Math.cos(phase * Math.PI * 2);

  let phaseName: LunarPhaseName;
  if (illumination < 0.06) {
    phaseName = 'new';
  } else if (illumination < 0.42) {
    phaseName = 'crescent';
  } else if (illumination < 0.58) {
    phaseName = 'quarter';
  } else if (illumination < 0.94) {
    phaseName = 'gibbous';
  } else {
    phaseName = 'full';
  }
  return { phase, illumination, phaseName };
}

/**
 * Computes full nocturnal Moon state (opposite nocturnal arc, automatic lunar phase, 18:00-06:00 visibility).
 */
export function computeLunarState(
  hour: number,
  dayOfYear: number,
  coords: SolarCoordinates
): LunarState {
  const h = ((hour % 24) + 24) % 24;
  const trueSun = computeTrueSolarDirection(coords);
  // Opposite nocturnal arc with a subtle 5-deg ecliptic inclination so moon sweeps gracefully overhead
  const direction = new THREE.Vector3(
    -trueSun.x,
    -trueSun.y,
    -trueSun.z + 0.08
  ).normalize();

  // Moon visible smoothly between 18:00 and 06:00 (with soft 15-min twilight crossfade)
  let timeVis = 0.0;
  if (h >= 18.25 || h <= 5.75) {
    timeVis = 1.0;
  } else if (h > 17.75 && h < 18.25) {
    timeVis = THREE.MathUtils.smoothstep(h, 17.75, 18.25);
  } else if (h > 5.75 && h < 6.25) {
    timeVis = 1.0 - THREE.MathUtils.smoothstep(h, 5.75, 6.25);
  }

  const elevDeg = THREE.MathUtils.radToDeg(Math.asin(THREE.MathUtils.clamp(direction.y, -1, 1)));
  const horizonVis = THREE.MathUtils.smoothstep(elevDeg, -2.0, 2.5);
  const visibility = THREE.MathUtils.clamp(timeVis * horizonVis, 0, 1);

  const { phase, illumination, phaseName } = computeLunarPhase(dayOfYear);
  return {
    direction,
    phase,
    illumination,
    phaseName,
    visibility,
  };
}

/**
 * Computes solar disc visibility window (05:30 - 18:15 WIB) attenuated smoothly near horizon.
 */
export function computeSunDiscVisibility(hour: number, coords: SolarCoordinates): number {
  const h = ((hour % 24) + 24) % 24;
  let timeVis = 0.0;
  if (h >= 5.65 && h <= 17.95) {
    timeVis = 1.0;
  } else if (h >= 5.35 && h < 5.65) {
    timeVis = THREE.MathUtils.smoothstep(h, 5.35, 5.65);
  } else if (h > 17.95 && h <= 18.25) {
    timeVis = 1.0 - THREE.MathUtils.smoothstep(h, 17.95, 18.25);
  }
  const horizonVis = THREE.MathUtils.smoothstep(coords.altitudeDegrees, -1.5, 2.0);
  return THREE.MathUtils.clamp(timeVis * horizonVis, 0, 1);
}

/**
 * Maps manual CloudDensityMode ('auto' | 'clear' | 'cloudy' | 'overcast') and active weather
 * to target GPU cloud coverage [0..1].
 */
export function computeTargetCloudCoverage(
  mode: CloudDensityMode,
  weather: WeatherType
): number {
  if (mode === 'clear') return 0.24;
  if (mode === 'cloudy') return 0.56;
  if (mode === 'overcast') return 0.88;
  // Automatic weather-driven coverage
  switch (weather) {
    case 'rain':
      return 0.90;
    case 'overcast':
      return 0.74;
    case 'fog':
      return 0.62;
    case 'clear':
    default:
      return 0.36;
  }
}

/**
 * Checks physical solar elevation eligibility (5 deg - 52 deg) for post-rain double rainbow.
 */
export function isPostRainRainbowEligible(sunAltitudeDeg: number): boolean {
  return (
    Number.isFinite(sunAltitudeDeg) &&
    sunAltitudeDeg >= POST_RAIN_RAINBOW_MIN_ELEV_DEG &&
    sunAltitudeDeg <= POST_RAIN_RAINBOW_MAX_ELEV_DEG
  );
}

export type GeographicAtmospherePreset =
  | 'tropical_sunny'
  | 'coastal_breeze'
  | 'highland_mist'
  | 'archipelago_sunset'
  | 'caldera_serenity'
  | 'monsoon_rain';

export interface GeographicAtmosphereConfig {
  id: GeographicAtmospherePreset;
  label: string;
  hour: number;
  isRain: boolean;
  zenithColor: number;
  midSkyColor: number;
  horizonColor: number;
  sunGlowColor: number;
  sunGlowStrength: number;
  sunColor: number;
  sunIntensity: number;
  hemiSkyColor: number;
  hemiGroundColor: number;
  hemiIntensity: number;
  ambientColor: number;
  ambientIntensity: number;
  fogColor: number;
  fogDensity: number;
}

export const GEOGRAPHIC_ATMOSPHERE_PRESETS: Record<GeographicAtmospherePreset, GeographicAtmosphereConfig> = {
  tropical_sunny: {
    id: 'tropical_sunny',
    label: 'Khatulistiwa Cerah',
    hour: 10.5,
    isRain: false,
    zenithColor: 0x0a2e5b,
    midSkyColor: 0x60a5fa,
    horizonColor: 0xd3effa,
    sunGlowColor: 0xfff7ed,
    sunGlowStrength: 0.25,
    sunColor: 0xfffaec,
    sunIntensity: 1.26,
    hemiSkyColor: 0xd3effa,
    hemiGroundColor: 0x6c806a,
    hemiIntensity: 1.12,
    ambientColor: 0x7a7772,
    ambientIntensity: 0.38,
    fogColor: 0xd3effa,
    fogDensity: 0.00048,
  },
  coastal_breeze: {
    id: 'coastal_breeze',
    label: 'Pesisir Pantai Toska',
    hour: 9.5,
    isRain: false,
    zenithColor: 0x0284c7,
    midSkyColor: 0x7dd3fc,
    horizonColor: 0xd3effa,
    sunGlowColor: 0xfde68a,
    sunGlowStrength: 0.42,
    sunColor: 0xfff5d6,
    sunIntensity: 1.22,
    hemiSkyColor: 0xd3effa,
    hemiGroundColor: 0xead6b8,
    hemiIntensity: 1.08,
    ambientColor: 0x57534e,
    ambientIntensity: 0.38,
    fogColor: 0xd3effa,
    fogDensity: 0.00055,
  },
  highland_mist: {
    id: 'highland_mist',
    label: 'Kabut Pegunungan Sejuk',
    hour: 7.75,
    isRain: false,
    zenithColor: 0x334155,
    midSkyColor: 0x94a3b8,
    horizonColor: 0xd3effa,
    sunGlowColor: 0xe2e8f0,
    sunGlowStrength: 0.30,
    sunColor: 0xf8fafc,
    sunIntensity: 1.04,
    hemiSkyColor: 0xcbd5e1,
    hemiGroundColor: 0x2d5a40,
    hemiIntensity: 0.96,
    ambientColor: 0x475569,
    ambientIntensity: 0.40,
    fogColor: 0xd3effa,
    fogDensity: 0.0021,
  },
  archipelago_sunset: {
    id: 'archipelago_sunset',
    label: 'Senja Kepulauan',
    hour: 16.8,
    isRain: false,
    zenithColor: 0x0a2e5b,
    midSkyColor: 0x475569,
    horizonColor: 0xe5a47d,
    sunGlowColor: 0xfdba74,
    sunGlowStrength: 0.85,
    sunColor: 0xf5a265,
    sunIntensity: 1.18,
    hemiSkyColor: 0x94a3b8,
    hemiGroundColor: 0x334155,
    hemiIntensity: 0.78,
    ambientColor: 0x4f4844,
    ambientIntensity: 0.34,
    fogColor: 0xe5a47d,
    fogDensity: 0.00068,
  },
  caldera_serenity: {
    id: 'caldera_serenity',
    label: 'Danau Asri',
    hour: 8.4,
    isRain: false,
    zenithColor: 0x0a2e5b,
    midSkyColor: 0x7dd3fc,
    horizonColor: 0xd3effa,
    sunGlowColor: 0xfef3c7,
    sunGlowStrength: 0.35,
    sunColor: 0xfff8e7,
    sunIntensity: 1.16,
    hemiSkyColor: 0xd3effa,
    hemiGroundColor: 0x3a6b4e,
    hemiIntensity: 1.02,
    ambientColor: 0x52525b,
    ambientIntensity: 0.37,
    fogColor: 0xd3effa,
    fogDensity: 0.00092,
  },
  monsoon_rain: {
    id: 'monsoon_rain',
    label: 'Hujan Monsun',
    hour: 14.5,
    isRain: true,
    zenithColor: 0x1e293b,
    midSkyColor: 0x475569,
    horizonColor: 0x94a3b8,
    sunGlowColor: 0x94a3b8,
    sunGlowStrength: 0.08,
    sunColor: 0xcbd5e1,
    sunIntensity: 0.78,
    hemiSkyColor: 0x94a3b8,
    hemiGroundColor: 0x334155,
    hemiIntensity: 0.72,
    ambientColor: 0x334155,
    ambientIntensity: 0.35,
    fogColor: 0x94a3b8,
    fogDensity: 0.00155,
  },
};

export interface SkyDomePalette {
  zenithColor: THREE.Color;
  midSkyColor: THREE.Color;
  horizonColor: THREE.Color;
  sunGlowColor: THREE.Color;
  sunGlowStrength: number;
  horizonBandDeg: number;
  sunGlowMaxElevDeg: number;
}

const SKY_DOME_VERTEX_SHADER = `
  varying vec3 vLocalDir;
  void main() {
    vLocalDir = normalize(position);
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

export const SKY_CLOUD_DENSITY_GLSL = `
  const mat2 SKY_FBM_ROT = mat2(0.80, -0.60, 0.60, 0.80);

  float skyHash21(vec2 p) {
    p = fract(p * vec2(123.34, 456.21));
    p += dot(p, p + 45.32);
    return fract(p.x * p.y);
  }

  float skyValueNoise(vec2 p) {
    vec2 i = floor(p);
    vec2 f = fract(p);
    vec2 u = f * f * f * (f * (f * 6.0 - 15.0) + 10.0);
    float a = skyHash21(i);
    float b = skyHash21(i + vec2(1.0, 0.0));
    float c = skyHash21(i + vec2(0.0, 1.0));
    float d = skyHash21(i + vec2(1.0, 1.0));
    return mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
  }

  float skyFbmCloud(vec2 p, float octaves) {
    float val = 0.0;
    float amp = 0.52;
    float ampSum = 0.0;
    float freq = 1.0;
    for (int i = 0; i < 5; i++) {
      if (float(i) >= octaves - 0.25) break;
      val += amp * skyValueNoise(p * freq);
      ampSum += amp;
      p = SKY_FBM_ROT * p + vec2(1.73, 9.21);
      freq *= 2.03;
      amp *= 0.50;
    }
    return ampSum > 0.0 ? val / ampSum : 0.0;
  }

  vec2 skyProjectCloudUV(vec3 dir) {
    float yCurved = max(dir.y, 0.0) + 0.16;
    return dir.xz / (yCurved + 0.05 * dir.y * dir.y);
  }

  // Returns vec4(cloudAlpha, baseShape, billowDetail, rawDensity)
  vec4 sampleSkyCloudField(vec3 dir, float cloudTime, float coverage, float octaves, vec2 windDir) {
    if (dir.y <= 0.005 || coverage <= 0.005) {
      return vec4(0.0);
    }
    vec2 uv = skyProjectCloudUV(dir);
    vec2 drift = windDir * (cloudTime * 0.022);

    // Sculpted tropical cumulus macro clusters + gentle domain-warped cauliflower billows
    float baseN = skyFbmCloud(uv * 1.32 + drift, octaves);
    float detailOct = max(octaves - 1.0, 2.0);
    vec2 warp = vec2(baseN - 0.5, skyValueNoise(uv * 0.92 - drift * 0.35) - 0.5) * 0.44;
    float detailN = skyFbmCloud(uv * 2.95 + drift * 1.35 + warp, min(detailOct, octaves));
    float billowRidge = 1.0 - abs(detailN * 2.0 - 1.0);

    // Crisp cauliflower edge erosion on high/ultra presets (5 octaves)
    float microErode = octaves > 3.5
      ? (skyValueNoise(uv * 6.8 + drift * 1.85) - 0.5) * 0.13
      : 0.0;

    float raw = baseN * 0.62 + detailN * 0.24 + billowRidge * 0.14 + microErode;
    float cov = clamp(coverage, 0.0, 1.0);
    float lowT = mix(0.66, 0.16, cov);
    float highT = lowT + mix(0.14, 0.23, cov);
    float shape = smoothstep(lowT, highT, raw);
    shape = pow(shape, mix(1.04, 0.74, cov));

    // Smooth horizon fade blending seamlessly into distant FogExp2 across 2000m maps
    float horizonFade = smoothstep(0.012, 0.20, dir.y);
    float maxOpacity = mix(0.92, 0.99, cov);
    float alpha = clamp(shape * horizonFade * maxOpacity, 0.0, 0.99);
    return vec4(alpha, baseN, billowRidge, raw);
  }
`;

export const SKY_DOME_FRAGMENT_SHADER = `
  uniform vec3 uZenithColor;
  uniform vec3 uMidSkyColor;
  uniform vec3 uHorizonColor;
  uniform vec3 uSunGlowColor;
  uniform vec3 uSunDirection;
  uniform float uSunGlowStrength;
  uniform float uHorizonBandDeg;
  uniform float uSunGlowMaxElevDeg;

  // Living Sky Dome uniforms (GPU Clouds, Sun/Moon Discs, Post-Rain Double Rainbow)
  uniform float uCloudTime;
  uniform float uCloudCoverage;
  uniform float uCloudOctaves;
  uniform float uCloudSilverLining;
  uniform vec2 uWindDir;
  uniform float uDayFactor;
  uniform float uGoldenFactor;
  uniform float uNightFactor;
  uniform float uOvercastFactor;

  uniform float uSunDiscVisibility;
  uniform vec3 uMoonDirection;
  uniform float uMoonPhase;
  uniform float uMoonVisibility;
  uniform float uLunarDetail;

  uniform float uRainbowIntensity;
  uniform vec3 uRainbowAxis;

  varying vec3 vLocalDir;

  ${SKY_CLOUD_DENSITY_GLSL}

  vec3 skyRainbowSpectrum(float t) {
    // Physical perceptual visible spectrum: t=0 violet -> blue -> cyan -> green -> yellow -> orange -> t=1 red
    float r = smoothstep(0.50, 0.80, t) + 0.36 * (1.0 - smoothstep(0.0, 0.24, t));
    float g = smoothstep(0.20, 0.50, t) * (1.0 - smoothstep(0.74, 0.96, t)) * 0.92;
    float b = (1.0 - smoothstep(0.32, 0.58, t)) * 0.95;
    return clamp(vec3(r, g, b), 0.0, 1.0);
  }

  void main() {
    vec3 dir = normalize(vLocalDir);
    float elevDeg = degrees(asin(clamp(dir.y, -1.0, 1.0)));

    float bandDeg = max(uHorizonBandDeg, 5.0);
    float posElev = max(elevDeg, 0.0);

    // Lower zone: horizon -> midSky strictly within [0..bandDeg]
    float tLow = smoothstep(0.0, bandDeg, posElev);
    vec3 skyColor = mix(uHorizonColor, uMidSkyColor, tLow);

    // Upper zone: midSky -> zenith across upper dome
    float tHigh = smoothstep(bandDeg * 0.7, 62.0, posElev);
    skyColor = mix(skyColor, uZenithColor, tHigh);

    // Below horizon: subtle darkening toward nadir so horizon meets fog cleanly
    if (elevDeg < 0.0) {
      float tBelow = clamp(-elevDeg / 35.0, 0.0, 1.0);
      skyColor = mix(uHorizonColor, uHorizonColor * 0.45, tBelow);
    }

    // Single procedural cloud sample reused for solar transmittance, cloud shading & rainbow contrast
    vec4 cSample = vec4(0.0);
    if (dir.y > 0.005 && uCloudCoverage > 0.005) {
      cSample = sampleSkyCloudField(dir, uCloudTime, uCloudCoverage, uCloudOctaves, uWindDir);
    }
    float cloudAlpha = cSample.x;

    vec3 sunDir = normalize(uSunDirection);
    float sunDot = max(dot(dir, sunDir), 0.0);
    // Thick overcast / monsoon cloud decks strongly attenuate direct solar glare & disc
    float cloudSunAtten = 1.0 - smoothstep(0.54, 0.85, uCloudCoverage) * 0.97;

    // Directional solar / horizon glow constrained to low elevation
    if (uSunGlowStrength > 0.001) {
      float elevMask = 1.0 - smoothstep(0.0, max(uSunGlowMaxElevDeg, 5.0), posElev);
      float belowMask = smoothstep(-10.0, 0.0, elevDeg);
      float horizonGlow = pow(sunDot, 4.0) * elevMask * belowMask * uSunGlowStrength * cloudSunAtten;
      float discGlow = pow(sunDot, 72.0) * smoothstep(-4.0, 4.0, elevDeg) * (uSunGlowStrength * 0.62) * cloudSunAtten;
      float glowWeight = clamp(horizonGlow + discGlow, 0.0, 0.92);
      skyColor = mix(skyColor, uSunGlowColor, glowWeight);
    }

    // Layer 1: Crisp Solar Disc + Soft Mie Scattering Halo (05:30 - 18:15)
    if (uSunDiscVisibility > 0.001 && elevDeg > -2.5) {
      float sunAngle = acos(clamp(dot(dir, sunDir), -1.0, 1.0));
      float horizonClip = smoothstep(-0.6, 0.8, elevDeg);
      float localSunTrans = pow(1.0 - cloudAlpha, 2.2);
      float sunVis = uSunDiscVisibility * horizonClip * cloudSunAtten;

      // Focused Mie scattering aureole & crisp inner solar corona (pure sunlit white at midday, warm gold at sunset)
      float mieHalo = pow(sunDot, 32.0) * 0.20 + pow(sunDot, 190.0) * 0.95;
      vec3 sunCoreColor = mix(vec3(1.0, 0.992, 0.96), vec3(1.0, 0.74, 0.36), uGoldenFactor);
      vec3 mieColor = mix(vec3(1.0, 0.992, 0.975), vec3(1.0, 0.68, 0.34), uGoldenFactor);
      skyColor += mieColor * mieHalo * sunVis * (0.28 + 0.72 * localSunTrans);

      // Crisp solar disc with limb darkening and HDR radiance that stays luminous through ACES tonemapping
      // Local cloud transmittance prevents HDR leakage through thick opaque cloud cores
      float discRadius = 0.023;
      float discEdge = 1.0 - smoothstep(discRadius * 0.76, discRadius, sunAngle);
      float limb = sqrt(clamp(1.0 - pow(sunAngle / discRadius, 2.0), 0.0, 1.0));
      float sunDiscMask = discEdge * sunVis * localSunTrans;
      vec3 discRgb = mix(sunCoreColor * 2.20, vec3(1.0, 0.995, 0.96) * 4.60, limb);
      skyColor = mix(skyColor, discRgb, clamp(sunDiscMask, 0.0, 1.0));
    }

    // Layer 2: Procedural Cratered Lunar Maria Moon Disc + Automatic Lunar Phase (18:00 - 06:00)
    vec3 moonDir = normalize(uMoonDirection);
    float moonDot = clamp(dot(dir, moonDir), -1.0, 1.0);
    if (uMoonVisibility > 0.001 && elevDeg > -2.5) {
      float moonAngle = acos(moonDot);
      float moonRadius = 0.032;
      float moonHorizonClip = smoothstep(-0.8, 1.4, elevDeg);
      float moonLitFrac = 0.5 - 0.5 * cos(uMoonPhase * 6.2831853);
      float moonCloudAtten = 1.0 - smoothstep(0.60, 0.92, uCloudCoverage) * 0.88;

      // Preserve pre-halo deep night sky so unlit lunar earthshine never turns into a bright flat grey circle
      vec3 preHaloSky = skyColor;

      // Focused nocturnal moonlight halo scaled accurately by illuminated phase fraction
      float haloStrength = (0.04 + 0.96 * moonLitFrac) * uMoonVisibility * moonHorizonClip * moonCloudAtten;
      float moonHalo = pow(max(moonDot, 0.0), 160.0) * 0.24 + pow(max(moonDot, 0.0), 40.0) * 0.045;
      skyColor += vec3(0.64, 0.79, 0.98) * moonHalo * haloStrength;

      if (moonAngle < moonRadius * 1.08) {
        vec3 refUp = abs(moonDir.y) > 0.96 ? vec3(0.0, 0.0, 1.0) : vec3(0.0, 1.0, 0.0);
        vec3 mRight = normalize(cross(refUp, moonDir));
        vec3 mUp = normalize(cross(moonDir, mRight));
        vec3 dOff = dir - moonDir * moonDot;
        vec2 mUV = vec2(dot(dOff, mRight), dot(dOff, mUp)) / moonRadius;
        float r2 = dot(mUV, mUV);
        float r = sqrt(r2);
        float moonMask = (1.0 - smoothstep(0.92, 1.0, r)) * uMoonVisibility * moonHorizonClip;

        if (moonMask > 0.001) {
          float mz = sqrt(max(0.0, 1.0 - min(r2, 1.0)));
          vec3 mNorm = normalize(vec3(mUV.x, mUV.y, mz));

          // 3D spherical lunar phase lighting (0=New, 0.25=First Quarter, 0.5=Full, 0.75=Last Quarter)
          float pAng = uMoonPhase * 6.2831853;
          vec3 pLight = normalize(vec3(sin(pAng), 0.14 * sin(pAng), -cos(pAng)));
          float ndl = dot(mNorm, pLight);
          float sunlit = smoothstep(-0.06, 0.14, ndl) * mix(0.66, 1.0, pow(max(ndl, 0.0), 0.42));

          // Procedural lunar maria & micro-craters
          float maria = 0.0;
          float craterMod = 1.0;
          if (uLunarDetail > 0.5) {
            float m1 = skyFbmCloud(mUV * 2.4 + vec2(1.4, -0.8), 4.0);
            float m2 = skyValueNoise(mUV * 5.4 + vec2(-2.1, 3.3));
            maria = smoothstep(0.43, 0.65, m1 * 0.78 + m2 * 0.22);

            vec2 cGrid = mUV * 7.6;
            vec2 cId = floor(cGrid);
            vec2 cF = fract(cGrid) - 0.5;
            vec2 cOff = vec2(skyHash21(cId), skyHash21(cId + 19.7)) * 0.48 - 0.24;
            float cDist = length(cF - cOff);
            float cRim = smoothstep(0.30, 0.21, cDist) - smoothstep(0.21, 0.12, cDist);
            float cBowl = 1.0 - smoothstep(0.18, 0.05, cDist) * 0.24;
            craterMod = cBowl + cRim * 0.20;
          } else {
            float mSimple = skyValueNoise(mUV * 2.6 + vec2(1.4, -0.8));
            maria = smoothstep(0.46, 0.68, mSimple) * 0.72;
          }

          vec3 highlandCol = vec3(0.95, 0.97, 1.0);
          vec3 mariaCol = vec3(0.42, 0.48, 0.57);
          vec3 moonAlbedo = mix(highlandCol, mariaCol, maria) * craterMod;
          // Authentic subtle dark earthshine blended from pre-halo night sky
          vec3 earthshine = preHaloSky * 0.88 + vec3(0.007, 0.013, 0.026) * (1.0 - maria * 0.40);
          vec3 moonRgb = mix(earthshine, moonAlbedo * 1.32, sunlit);
          skyColor = mix(skyColor, moonRgb, clamp(moonMask, 0.0, 1.0));
        }
      }
    }

    // Layer 3: GPU Procedural Realistic-Soft Tropical Cumulus Clouds (Multi-Octave FBM)
    if (cloudAlpha > 0.001) {
      float baseShape = cSample.y;
      float billowHeight = cSample.z;
      float rawDensity = cSample.w;

      // Consistent 1-tap directional self-shadowing on the exact same macro cloud field (baseShape)
      vec2 cUV = skyProjectCloudUV(dir);
      vec2 cDrift = uWindDir * (uCloudTime * 0.022);
      vec3 lightRefDir = mix(sunDir, moonDir, uNightFactor);
      vec2 lightStep = lightRefDir.xz * 0.16;
      float occSample = skyFbmCloud((cUV + lightStep) * 1.32 + cDrift, min(uCloudOctaves, 3.0));
      float dirDiff = (baseShape - occSample) * 3.1;
      float thicknessLift = (rawDensity - 0.45) * 0.65 + (billowHeight - 0.5) * 0.38;
      float selfLit = clamp(0.52 + dirDiff + thicknessLift, 0.0, 1.0);

      float stormWeight = clamp(max(uOvercastFactor, smoothstep(0.64, 0.88, uCloudCoverage)), 0.0, 1.0);

      // Daytime bright silver-white cumulus with crisp cool sky-blue underside shadow
      vec3 dayTop = vec3(1.04, 1.04, 1.06);
      vec3 dayBase = mix(uMidSkyColor, vec3(0.50, 0.64, 0.80), 0.60);
      vec3 dayCloud = mix(dayBase, dayTop, pow(selfLit, 0.82));

      // Sunrise & Golden-Hour warm golden-orange / soft coral-pink underside glow
      float sunAlign = pow(sunDot, 2.0);
      vec3 goldenGlow = mix(vec3(1.04, 0.72, 0.40), vec3(1.0, 0.52, 0.56), 1.0 - sunAlign * 0.68);
      vec3 goldenShadow = vec3(0.26, 0.32, 0.48);
      float goldenLit = clamp(selfLit * 0.78 + sunAlign * 0.40, 0.0, 1.0);
      vec3 goldenCloud = mix(goldenShadow, goldenGlow, goldenLit);

      // Thickening monsoon / overcast atmospheric grey storm deck with dramatic billow contrast
      vec3 stormTop = vec3(0.58, 0.63, 0.70);
      vec3 stormBase = vec3(0.22, 0.27, 0.34);
      vec3 stormCloud = mix(stormBase, stormTop, selfLit * 0.88);

      // Soft dark-navy nighttime cloud silhouettes + crisp silver moonlight rim
      vec3 nightBase = vec3(0.026, 0.052, 0.108);
      vec3 nightTop = vec3(0.056, 0.098, 0.175);
      vec3 nightCloud = mix(nightBase, nightTop, selfLit);
      float nightRimEdge = cloudAlpha * (1.0 - cloudAlpha) * 4.0;
      float moonRim = (pow(max(moonDot, 0.0), 22.0) * 0.46 + pow(max(moonDot, 0.0), 76.0) * 0.84) * (0.12 + nightRimEdge * 0.88) * uMoonVisibility;
      nightCloud += vec3(0.62, 0.78, 0.98) * moonRim * 0.56;

      // Blend across daytime -> golden hour -> storm -> night
      vec3 cloudColor = mix(dayCloud, goldenCloud, uGoldenFactor);
      cloudColor = mix(cloudColor, stormCloud, stormWeight * (1.0 - uNightFactor * 0.85));
      cloudColor = mix(cloudColor, nightCloud, uNightFactor);

      // Silver-lining forward scattering along thin cumulus rims (high / ultra presets)
      if (uCloudSilverLining > 0.5 && uNightFactor < 0.85) {
        float rimMask = cloudAlpha * (1.0 - cloudAlpha) * 4.2;
        float hgScatter = pow(sunDot, 10.0) * 0.46 + pow(sunDot, 44.0) * 1.10;
        vec3 silverTint = mix(vec3(1.05, 1.03, 0.99), vec3(1.08, 0.78, 0.46), uGoldenFactor);
        cloudColor += silverTint * rimMask * hgScatter * (1.0 - stormWeight * 0.82) * (1.0 - uNightFactor);
      }

      // Aerial perspective haze blends distant low-angle clouds cleanly into horizon FogExp2
      float aerialFade = 1.0 - smoothstep(0.02, 0.28, dir.y);
      cloudColor = mix(cloudColor, uHorizonColor, aerialFade * 0.68);

      skyColor = mix(skyColor, cloudColor, cloudAlpha);
    }

    // Layer 4: Physical Thin Double Rainbow Arc (Dominant Primary ~42 deg + Faint Secondary ~51 deg)
    if (uRainbowIntensity > 0.001 && dir.y > 0.004) {
      vec3 antiSolar = normalize(uRainbowAxis);
      float rbCos = clamp(dot(dir, antiSolar), -1.0, 1.0);
      float rbAngleDeg = degrees(acos(rbCos));
      float rbHorizonFade = smoothstep(0.005, 0.09, dir.y);

      // Subtle Alexander's dark band between primary (43.1 deg) and secondary (49.9 deg)
      float darkBand = smoothstep(43.1, 44.8, rbAngleDeg) * (1.0 - smoothstep(48.4, 50.0, rbAngleDeg));
      skyColor *= 1.0 - darkBand * 0.055 * uRainbowIntensity * rbHorizonFade;

      // Thin dominant primary arc (~42.0 deg: violet inner 40.9 deg -> red outer 43.05 deg)
      float tPrimary = (rbAngleDeg - 40.9) / 2.15;
      if (tPrimary > 0.0 && tPrimary < 1.0) {
        float env1 = pow(sin(tPrimary * 3.14159265), 1.40);
        vec3 spec1 = skyRainbowSpectrum(tPrimary);
        float pStrength = env1 * uRainbowIntensity * rbHorizonFade * (0.86 + 0.24 * cloudAlpha);
        // Gentle chromatic blend + radiance lift keeps primary vivid even over bright sunlit post-rain clouds
        skyColor = mix(skyColor, max(skyColor, spec1 * 1.15), clamp(pStrength * 0.34, 0.0, 0.55));
        skyColor += spec1 * pStrength * 0.30;
      }

      // Delicate faint secondary arc (~51.2 deg: reversed order, red inner 49.9 deg -> violet outer 52.55 deg)
      float tSecondary = (52.55 - rbAngleDeg) / 2.65;
      if (tSecondary > 0.0 && tSecondary < 1.0) {
        float env2 = pow(sin(tSecondary * 3.14159265), 1.65);
        vec3 spec2 = skyRainbowSpectrum(tSecondary);
        float sStrength = env2 * uRainbowIntensity * rbHorizonFade * 0.072;
        skyColor += spec2 * sStrength;
      }
    }

    gl_FragColor = vec4(skyColor, 1.0);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }
`;

export function computeSkyDomePalette(hour: number, isOvercast: boolean = false): SkyDomePalette {
  const h = ((hour % 24) + 24) % 24;

  const P_MORNING: SkyDomePalette = {
    zenithColor: new THREE.Color(0x3b82f6),
    midSkyColor: new THREE.Color(0x93c5fd),
    horizonColor: new THREE.Color(0xfde68a),
    sunGlowColor: new THREE.Color(0xfed7aa),
    sunGlowStrength: 0.75,
    horizonBandDeg: 34.0,
    sunGlowMaxElevDeg: 40.0
  };

  const P_NOON: SkyDomePalette = {
    zenithColor: new THREE.Color(0x2563eb),
    midSkyColor: new THREE.Color(0x60a5fa),
    horizonColor: new THREE.Color(0xdbeafe),
    sunGlowColor: new THREE.Color(0xeff6ff),
    sunGlowStrength: 0.22,
    horizonBandDeg: 22.0,
    sunGlowMaxElevDeg: 45.0
  };

  const P_SENJA_EARLY: SkyDomePalette = {
    zenithColor: new THREE.Color(0x1e3a8a),
    midSkyColor: new THREE.Color(0x475569),
    horizonColor: new THREE.Color(0xf97316),
    sunGlowColor: new THREE.Color(0xfda4af),
    sunGlowStrength: 0.85,
    horizonBandDeg: 25.0,
    sunGlowMaxElevDeg: 25.0
  };

  const P_SENJA_LATE: SkyDomePalette = {
    zenithColor: new THREE.Color(0x334155),
    midSkyColor: new THREE.Color(0x475569),
    horizonColor: new THREE.Color(0xd4947a),
    sunGlowColor: new THREE.Color(0xf97316),
    sunGlowStrength: 0.80,
    horizonBandDeg: 23.0,
    sunGlowMaxElevDeg: 24.0
  };

  const P_NIGHT: SkyDomePalette = {
    zenithColor: new THREE.Color(0x06101e),
    midSkyColor: new THREE.Color(0x0a192f),
    horizonColor: new THREE.Color(0x112240),
    sunGlowColor: new THREE.Color(0x112240),
    sunGlowStrength: 0.0,
    horizonBandDeg: 30.0,
    sunGlowMaxElevDeg: 22.0
  };

  const lerpPalette = (a: SkyDomePalette, b: SkyDomePalette, t: number): SkyDomePalette => ({
    zenithColor: a.zenithColor.clone().lerp(b.zenithColor, t),
    midSkyColor: a.midSkyColor.clone().lerp(b.midSkyColor, t),
    horizonColor: a.horizonColor.clone().lerp(b.horizonColor, t),
    sunGlowColor: a.sunGlowColor.clone().lerp(b.sunGlowColor, t),
    sunGlowStrength: THREE.MathUtils.lerp(a.sunGlowStrength, b.sunGlowStrength, t),
    horizonBandDeg: THREE.MathUtils.lerp(a.horizonBandDeg, b.horizonBandDeg, t),
    sunGlowMaxElevDeg: THREE.MathUtils.lerp(a.sunGlowMaxElevDeg, b.sunGlowMaxElevDeg, t)
  });

  const clonePalette = (p: SkyDomePalette): SkyDomePalette => ({
    zenithColor: p.zenithColor.clone(),
    midSkyColor: p.midSkyColor.clone(),
    horizonColor: p.horizonColor.clone(),
    sunGlowColor: p.sunGlowColor.clone(),
    sunGlowStrength: p.sunGlowStrength,
    horizonBandDeg: p.horizonBandDeg,
    sunGlowMaxElevDeg: p.sunGlowMaxElevDeg
  });

  let result: SkyDomePalette;
  if (h >= 5.0 && h < 5.5) {
    result = lerpPalette(P_NIGHT, P_MORNING, (h - 5.0) / 0.5);
  } else if (h >= 5.5 && h <= 8.15) {
    result = clonePalette(P_MORNING);
  } else if (h > 8.15 && h < 8.65) {
    result = lerpPalette(P_MORNING, P_NOON, (h - 8.15) / 0.5);
  } else if (h >= 8.65 && h <= 15.15) {
    result = clonePalette(P_NOON);
  } else if (h > 15.15 && h < 15.65) {
    result = lerpPalette(P_NOON, P_SENJA_EARLY, (h - 15.15) / 0.5);
  } else if (h >= 15.65 && h <= 17.75) {
    const senjaMix = THREE.MathUtils.clamp((h - 16.5) / 1.25, 0, 1);
    result = lerpPalette(P_SENJA_EARLY, P_SENJA_LATE, senjaMix);
  } else if (h > 17.75 && h < 18.25) {
    result = lerpPalette(P_SENJA_LATE, P_NIGHT, (h - 17.75) / 0.5);
  } else {
    result = clonePalette(P_NIGHT);
  }

  if (isOvercast) {
    const overcastTarget = h >= 18.0 || h < 5.5 ? P_NIGHT : {
      zenithColor: new THREE.Color(0x334155),
      midSkyColor: new THREE.Color(0x64748b),
      horizonColor: new THREE.Color(0x94a3b8),
      sunGlowColor: new THREE.Color(0x94a3b8),
      sunGlowStrength: 0.08,
      horizonBandDeg: 35.0,
      sunGlowMaxElevDeg: 30.0
    };
    result = lerpPalette(result, overcastTarget, 0.72);
  }

  return result;
}

export class ProceduralEnvMapGenerator {
  public static getEnvMap(phase: EnvMapPhase = 'day', width: number = 1024, height: number = 512): THREE.CanvasTexture {
    return ProceduralTextureGen.getEnvMapTexture(phase, width, height);
  }
}

let _shadowFrustumFeatheringInstalled = false;

/**
 * Installs smooth shadow frustum edge feathering AND true Dual-Cascade shadow blending
 * once into Three.js's global `shadowmap_pars_fragment` and `lights_fragment_begin` chunks:
 * - Inside Cascade 0 (±48m): 100% pure 2048px near-cascade shadow (zero blurry far-cascade bleed!)
 * - 41m..48m border: seamless crossfade from Cascade 0 to Cascade 1 (zero bright ring!)
 * - 48m..220m far field: 100% full-contrast Cascade 1 shadow (zero 42% unshadowed washout!)
 * - Outer 12% of Cascade 1: smooth feathering into distance (zero hard square border!)
 */
export function installShadowFrustumFeathering(): boolean {
  if (_shadowFrustumFeatheringInstalled) return true;
  const shadowChunk = THREE.ShaderChunk.shadowmap_pars_fragment;
  if (!shadowChunk) return false;

  if (!shadowChunk.includes('arscityEdgeDist')) {
    const fnStart = shadowChunk.indexOf('float getShadow(');
    const anchor = 'return shadow;\n\t}';
    const anchorIdx = fnStart >= 0 ? shadowChunk.indexOf(anchor, fnStart) : -1;
    if (fnStart === -1 || anchorIdx === -1) return false;

    const origGetShadow = shadowChunk.slice(fnStart, anchorIdx + anchor.length);
    const rawGetShadow = origGetShadow.replace('float getShadow(', 'float getShadowRaw(');
    const featheredGetShadow = `
	float getShadow( sampler2D shadowMap, vec2 shadowMapSize, float shadowBias, float shadowRadius, vec4 shadowCoord ) {
		float shadow = getShadowRaw( shadowMap, shadowMapSize, shadowBias, shadowRadius, shadowCoord );
		vec3 sc = shadowCoord.xyz / shadowCoord.w;
		bool frustumTest = sc.x >= 0.0 && sc.x <= 1.0 && sc.y >= 0.0 && sc.y <= 1.0 && ( sc.z + shadowBias ) <= 1.0;
		if ( frustumTest ) {
			float arscityEdgeDist = min( min( sc.x, 1.0 - sc.x ), min( sc.y, 1.0 - sc.y ) );
			shadow = mix( 1.0, shadow, smoothstep( 0.0, 0.12, arscityEdgeDist ) );
		}
		return shadow;
	}`;
    THREE.ShaderChunk.shadowmap_pars_fragment =
      shadowChunk.slice(0, fnStart) +
      rawGetShadow +
      featheredGetShadow +
      shadowChunk.slice(anchorIdx + anchor.length);
  }

  const lightsChunk = THREE.ShaderChunk.lights_fragment_begin;
  if (lightsChunk && !lightsChunk.includes('arscityDualCascadeBlend')) {
    const dirAnchor = `		#if defined( USE_SHADOWMAP ) && ( UNROLLED_LOOP_INDEX < NUM_DIR_LIGHT_SHADOWS )
		directionalLightShadow = directionalLightShadows[ i ];
		directLight.color *= ( directLight.visible && receiveShadow ) ? getShadow( directionalShadowMap[ i ], directionalLightShadow.shadowMapSize, directionalLightShadow.shadowBias, directionalLightShadow.shadowRadius, vDirectionalShadowCoord[ i ] ) : 1.0;
		#endif`;
    if (lightsChunk.includes(dirAnchor)) {
      THREE.ShaderChunk.lights_fragment_begin = lightsChunk.replace(
        dirAnchor,
        `		#if defined( USE_SHADOWMAP ) && ( UNROLLED_LOOP_INDEX < NUM_DIR_LIGHT_SHADOWS )
		#if ( NUM_DIR_LIGHT_SHADOWS == 2 ) && ( UNROLLED_LOOP_INDEX == 0 )
		{
			// arscityDualCascadeBlend: 100% crisp near cascade inside +-48m, 100% full-contrast far cascade out to +-220m
			if ( directLight.visible && receiveShadow ) {
				vec3 c0Coord = vDirectionalShadowCoord[ 0 ].xyz / vDirectionalShadowCoord[ 0 ].w;
				bool c0In = c0Coord.x >= 0.0 && c0Coord.x <= 1.0 && c0Coord.y >= 0.0 && c0Coord.y <= 1.0 && c0Coord.z <= 1.0;
				float c0Edge = min( min( c0Coord.x, 1.0 - c0Coord.x ), min( c0Coord.y, 1.0 - c0Coord.y ) );
				float c0Weight = c0In ? smoothstep( 0.0, 0.14, c0Edge ) : 0.0;
				float c0Shadow = c0Weight > 0.001
					? getShadowRaw( directionalShadowMap[ 0 ], directionalLightShadows[ 0 ].shadowMapSize, directionalLightShadows[ 0 ].shadowBias, directionalLightShadows[ 0 ].shadowRadius, vDirectionalShadowCoord[ 0 ] )
					: 1.0;
				float c1Shadow = c0Weight < 0.999
					? getShadow( directionalShadowMap[ 1 ], directionalLightShadows[ 1 ].shadowMapSize, directionalLightShadows[ 1 ].shadowBias, directionalLightShadows[ 1 ].shadowRadius, vDirectionalShadowCoord[ 1 ] )
					: 1.0;
				directLight.color *= mix( c1Shadow, c0Shadow, c0Weight );
			}
		}
		#elif ( NUM_DIR_LIGHT_SHADOWS == 2 ) && ( UNROLLED_LOOP_INDEX == 1 )
		// Cascade 1 shadow map is already blended into Cascade 0 solar irradiance above (0 redundant taps)
		#else
		directionalLightShadow = directionalLightShadows[ i ];
		directLight.color *= ( directLight.visible && receiveShadow ) ? getShadow( directionalShadowMap[ i ], directionalLightShadow.shadowMapSize, directionalLightShadow.shadowBias, directionalLightShadow.shadowRadius, vDirectionalShadowCoord[ i ] ) : 1.0;
		#endif
		#endif`
      );
    }
  }

  _shadowFrustumFeatheringInstalled = true;
  return true;
}

export class LightingSystem {
  public sunLight: THREE.DirectionalLight;
  public sunNearCascadeLight: THREE.DirectionalLight;
  public sunFarCascadeLight: THREE.DirectionalLight;
  public moonLight: THREE.DirectionalLight;
  public ambientLight: THREE.AmbientLight;
  public hemiLight: THREE.HemisphereLight;
  public dualCascadeEnabled: boolean = false;
  public lastNearCascadeTexelSize: number = (48 * 2) / 2048;
  public lastFarCascadeTexelSize: number = (220 * 2) / 2048;
  public lastNearCascadeTarget: THREE.Vector3 = new THREE.Vector3(0, 0, 0);
  public lastFarCascadeTarget: THREE.Vector3 = new THREE.Vector3(0, 0, 0);
  private currentMapSize: number = 400;
  public currentNightGlowFactor: number = 0;
  public currentStreetlightGlowFactor: number = 0;
  public sunHelperMesh: THREE.Mesh;
  public skyDome: THREE.Mesh;

  private scene: THREE.Scene;
  private skyDomeMaterial: THREE.ShaderMaterial;
  private readonly moonDirection: THREE.Vector3 = new THREE.Vector3(-0.38, 0.72, 0.58).normalize();
  public currentSolarCoords: SolarCoordinates;
  public currentLunarState: LunarState;
  public currentHour: number = 16.25; // 16:15 WIB Golden Hour default
  public currentDayOfYear: number = 172;
  public currentEnvPhase: EnvMapPhase = 'golden_hour';
  public currentGraphicsQuality: GraphicsQuality = 'high';
  public currentWeatherType: WeatherType = 'clear';
  public cloudDensityMode: CloudDensityMode = 'auto';
  public currentCloudCoverage: number = 0.36;
  public targetCloudCoverage: number = 0.36;
  public cloudTime: number = 0;
  public rainbowPreviewEnabled: boolean = false;
  public postRainRainbowActive: boolean = false;
  public postRainRainbowElapsedSec: number = 0;
  public currentRainbowIntensity: number = 0;
  public static readonly POST_RAIN_RAINBOW_DURATION_SEC = 60.0;
  private isWeatherOvercast: boolean = false;
  private pmremGenerator: THREE.PMREMGenerator | null = null;
  private envMapRenderTarget: THREE.WebGLRenderTarget | null = null;
  private pmremPhaseTargets: Map<EnvMapPhase, THREE.WebGLRenderTarget> = new Map();
  public renderer: THREE.WebGLRenderer | null = null;
  public lastShadowCenter: THREE.Vector3 = new THREE.Vector3(0, 0, 0);
  public isShadowDirty: boolean = true;
  public starPoints: THREE.Points | null = null;

  public static readonly STREET_POINT_LIGHT_COUNT = 16;
  public static readonly FACADE_UPLIGHT_POOL_COUNT = 4;
  public static readonly FP_SHADOW_FRUSTUM_RADIUS = 110;
  public static readonly ORBIT_SHADOW_FRUSTUM_RADIUS = 180;
  public static readonly MAX_SHADOW_FRUSTUM_RADIUS = 215;
  public static readonly NEAR_CASCADE_FRUSTUM_RADIUS = 48;
  public static readonly FAR_CASCADE_FRUSTUM_RADIUS = 220;

  public streetPointLights: THREE.PointLight[] = [];
  public facadeUplights: THREE.PointLight[] = [];
  public shadowCameraMode: 'orbit' | 'first_person' | 'cinematic_drone' | '2d' = 'orbit';
  public lastSnappedShadowTarget: THREE.Vector3 = new THREE.Vector3(0, 0, 0);
  public lastTexelSize: number = 180 / 2048;
  private cameraAnchoredShadowEnabled: boolean = false;
  private attachedRoadManager: { masterGroup?: THREE.Group } | null = null;
  private lastPointLightUpdateMs: number = -1;
  private lastPointLightCamPos: THREE.Vector3 = new THREE.Vector3();
  private streetPointLightsAllOff: boolean = true;
  private readonly _tmpInstMat: THREE.Matrix4 = new THREE.Matrix4();
  private readonly _tmpWorldMat: THREE.Matrix4 = new THREE.Matrix4();
  private readonly _tmpBulbPos: THREE.Vector3 = new THREE.Vector3();
  private readonly _tmpLightRefUp: THREE.Vector3 = new THREE.Vector3();
  private readonly _tmpLightRight: THREE.Vector3 = new THREE.Vector3();
  private readonly _tmpLightUp: THREE.Vector3 = new THREE.Vector3();

  constructor(scene: THREE.Scene) {
    this.scene = scene;
    installShadowFrustumFeathering();

    // Ambient light for base illumination
    this.ambientLight = new THREE.AmbientLight(0xfff5ea, 0.45);
    scene.add(this.ambientLight);

    // Archviz Studio Global Bounce: Sky soft cerulean (#AAD4F5) to warm limestone/terracotta ground bounce (#9B8C76)
    this.hemiLight = new THREE.HemisphereLight(0xaad4f5, 0x9b8c76, 1.18);
    this.hemiLight.position.set(0, 50, 0);
    scene.add(this.hemiLight);

    // Sun directional light: calibrated physical solar intensity
    this.sunLight = new THREE.DirectionalLight(0xfff1d6, 1.20);
    this.sunLight.castShadow = true;

    // High-efficiency shadow configuration (2048x2048 default; Ultra preset upgrades to 4096x4096)
    this.sunLight.shadow.mapSize.width = 2048;
    this.sunLight.shadow.mapSize.height = 2048;
    this.sunLight.shadow.camera.near = 1;
    this.sunLight.shadow.camera.far = 400;

    // Shadow coverage frustum around focal point (±90m default, ±150m on Ultra)
    const shadowD = 90;
    this.sunLight.shadow.camera.left = -shadowD;
    this.sunLight.shadow.camera.right = shadowD;
    this.sunLight.shadow.camera.top = shadowD;
    this.sunLight.shadow.camera.bottom = -shadowD;
    this.sunLight.shadow.bias = -0.0002;
    this.sunLight.shadow.normalBias = 0.015;

    scene.add(this.sunLight);
    scene.add(this.sunLight.target);

    // Arscity v10.0 Gate 4: Dual-Cascade Sun Shadows (Cascade 0 Near +-48m + Cascade 1 Far +-220m)
    // Activated cleanly on High/Ultra via setDualCascadeEnabled(true) with exact 0.42 / 0.58 solar energy conservation
    this.sunNearCascadeLight = new THREE.DirectionalLight(0xfff1d6, 0.0);
    this.sunNearCascadeLight.name = 'SunShadowCascade0_Near48m';
    this.sunNearCascadeLight.visible = false;
    this.sunNearCascadeLight.castShadow = false;
    this.sunNearCascadeLight.shadow.mapSize.width = 2048;
    this.sunNearCascadeLight.shadow.mapSize.height = 2048;
    this.sunNearCascadeLight.shadow.camera.near = 1;
    this.sunNearCascadeLight.shadow.camera.far = 420;
    const nearR = LightingSystem.NEAR_CASCADE_FRUSTUM_RADIUS;
    this.sunNearCascadeLight.shadow.camera.left = -nearR;
    this.sunNearCascadeLight.shadow.camera.right = nearR;
    this.sunNearCascadeLight.shadow.camera.top = nearR;
    this.sunNearCascadeLight.shadow.camera.bottom = -nearR;
    this.sunNearCascadeLight.shadow.bias = -0.00008;
    this.sunNearCascadeLight.shadow.normalBias = 0.014;
    this.sunNearCascadeLight.shadow.camera.updateProjectionMatrix();
    scene.add(this.sunNearCascadeLight);
    scene.add(this.sunNearCascadeLight.target);

    this.sunFarCascadeLight = new THREE.DirectionalLight(0xfff1d6, 0.0);
    this.sunFarCascadeLight.name = 'SunShadowCascade1_Far220m';
    this.sunFarCascadeLight.visible = false;
    this.sunFarCascadeLight.castShadow = false;
    this.sunFarCascadeLight.shadow.mapSize.width = 2048;
    this.sunFarCascadeLight.shadow.mapSize.height = 2048;
    this.sunFarCascadeLight.shadow.camera.near = 1;
    this.sunFarCascadeLight.shadow.camera.far = 760;
    const farR = LightingSystem.FAR_CASCADE_FRUSTUM_RADIUS;
    this.sunFarCascadeLight.shadow.camera.left = -farR;
    this.sunFarCascadeLight.shadow.camera.right = farR;
    this.sunFarCascadeLight.shadow.camera.top = farR;
    this.sunFarCascadeLight.shadow.camera.bottom = -farR;
    this.sunFarCascadeLight.shadow.bias = -0.00018;
    this.sunFarCascadeLight.shadow.normalBias = 0.032;
    this.sunFarCascadeLight.shadow.camera.updateProjectionMatrix();
    scene.add(this.sunFarCascadeLight);
    scene.add(this.sunFarCascadeLight.target);

    // Night Moonlight: soft silver-blue directional lighting (#93C5FD, intensity 0.28 - 0.35 at night)
    this.moonLight = new THREE.DirectionalLight(0x93c5fd, 0.0);
    this.moonLight.castShadow = false;
    this.moonLight.position.copy(this.moonDirection).multiplyScalar(220);
    this.moonLight.visible = false;
    scene.add(this.moonLight);
    scene.add(this.moonLight.target);

    // Atmospheric Sky Dome Shader (radius 2600m, BackSide, depthWrite false, renderOrder -1000)
    const skyGeom = new THREE.SphereGeometry(2600, 48, 32);
    const defaultPreset = GRAPHICS_PRESETS.high;
    this.skyDomeMaterial = new THREE.ShaderMaterial({
      vertexShader: SKY_DOME_VERTEX_SHADER,
      fragmentShader: SKY_DOME_FRAGMENT_SHADER,
      uniforms: {
        uZenithColor: { value: new THREE.Color(0x1e3a8a) },
        uMidSkyColor: { value: new THREE.Color(0x475569) },
        uHorizonColor: { value: new THREE.Color(0xf97316) },
        uSunGlowColor: { value: new THREE.Color(0xfda4af) },
        uSunDirection: { value: new THREE.Vector3(-0.85, 0.2, 0.45).normalize() },
        uSunGlowStrength: { value: 0.85 },
        uHorizonBandDeg: { value: 25.0 },
        uSunGlowMaxElevDeg: { value: 25.0 },
        // Living Sky Dome GPU uniforms (0 extra draw calls)
        uCloudTime: { value: 0.0 },
        uCloudCoverage: { value: this.currentCloudCoverage },
        uCloudOctaves: { value: defaultPreset.cloudOctaves },
        uCloudSilverLining: { value: defaultPreset.cloudSilverLining ? 1.0 : 0.0 },
        uWindDir: { value: new THREE.Vector2(0.86, 0.51).normalize() },
        uDayFactor: { value: 0.0 },
        uGoldenFactor: { value: 1.0 },
        uNightFactor: { value: 0.0 },
        uOvercastFactor: { value: 0.0 },
        uSunDiscVisibility: { value: 1.0 },
        uMoonDirection: { value: this.moonDirection.clone() },
        uMoonPhase: { value: computeLunarPhase(this.currentDayOfYear).phase },
        uMoonVisibility: { value: 0.0 },
        uLunarDetail: { value: defaultPreset.lunarMariaDetail ? 1.0 : 0.0 },
        uRainbowIntensity: { value: 0.0 },
        uRainbowAxis: { value: new THREE.Vector3(0.85, -0.2, -0.45).normalize() }
      },
      side: THREE.BackSide,
      depthWrite: false,
      depthTest: false,
      transparent: false,
      fog: false
    });
    this.skyDome = new THREE.Mesh(skyGeom, this.skyDomeMaterial);
    this.skyDome.name = 'AtmosphericSkyDome';
    this.skyDome.renderOrder = -1000;
    this.skyDome.frustumCulled = false;
    this.skyDome.userData.excludeFromGTAO = true;
    scene.add(this.skyDome);

    // Legacy sun helper mesh kept hidden because crisp solar disc now renders in GPU SkyDome at infinity
    const sunGeom = new THREE.SphereGeometry(4.5, 24, 24);
    const sunMat = new THREE.MeshBasicMaterial({ color: 0xfffae0 });
    this.sunHelperMesh = new THREE.Mesh(sunGeom, sunMat);
    this.sunHelperMesh.visible = false;
    scene.add(this.sunHelperMesh);

    // Atmospheric distant aerial perspective fog - blends seamlessly into sky horizon
    this.scene.fog = new THREE.FogExp2(0x7fb8f5, 0.00075);

    // Star dome for Obsidian Night sky (elevations > 12 deg, depthTest true so buildings/trees never leak)
    const starCount = 800;
    const starGeom = new THREE.BufferGeometry();
    const starPos = new Float32Array(starCount * 3);
    const cameraFar = 4000;
    const r = cameraFar > 4500 ? 4000 : 0.9 * cameraFar;
    const minElevationSin = Math.sin(THREE.MathUtils.degToRad(12.5));
    for (let i = 0; i < starCount; i++) {
      const theta = Math.random() * Math.PI * 2;
      const cosPhi = minElevationSin + Math.random() * (0.985 - minElevationSin);
      const phi = Math.acos(cosPhi);
      starPos[i * 3] = r * Math.sin(phi) * Math.cos(theta);
      starPos[i * 3 + 1] = r * Math.cos(phi);
      starPos[i * 3 + 2] = r * Math.sin(phi) * Math.sin(theta);
    }
    starGeom.setAttribute('position', new THREE.BufferAttribute(starPos, 3));
    const starMat = new THREE.PointsMaterial({
      color: 0xffffff,
      size: 2.2,
      sizeAttenuation: false,
      transparent: true,
      opacity: 0.0,
      depthWrite: false,
      depthTest: true,
      fog: false
    });
    // Share live SkyDome cloud & moon uniforms so stars are naturally occluded behind clouds and the Moon disc
    const sharedSkyUniforms = this.skyDomeMaterial.uniforms;
    starMat.onBeforeCompile = (shader) => {
      shader.uniforms.uCloudTime = sharedSkyUniforms.uCloudTime;
      shader.uniforms.uCloudCoverage = sharedSkyUniforms.uCloudCoverage;
      shader.uniforms.uCloudOctaves = sharedSkyUniforms.uCloudOctaves;
      shader.uniforms.uWindDir = sharedSkyUniforms.uWindDir;
      shader.uniforms.uMoonDirection = sharedSkyUniforms.uMoonDirection;
      shader.uniforms.uMoonVisibility = sharedSkyUniforms.uMoonVisibility;

      shader.vertexShader = shader.vertexShader
        .replace(
          '#include <common>',
          '#include <common>\nvarying vec3 vStarLocalDir;'
        )
        .replace(
          '#include <begin_vertex>',
          '#include <begin_vertex>\nvStarLocalDir = normalize(position);'
        );

      shader.fragmentShader = shader.fragmentShader
        .replace(
          '#include <common>',
          `#include <common>
          varying vec3 vStarLocalDir;
          uniform float uCloudTime;
          uniform float uCloudCoverage;
          uniform float uCloudOctaves;
          uniform vec2 uWindDir;
          uniform vec3 uMoonDirection;
          uniform float uMoonVisibility;
          ${SKY_CLOUD_DENSITY_GLSL}`
        )
        .replace(
          'vec4 diffuseColor = vec4( diffuse, opacity );',
          `vec4 diffuseColor = vec4( diffuse, opacity );
          {
            vec2 pc = gl_PointCoord - vec2(0.5);
            float dotSoft = 1.0 - smoothstep(0.18, 0.5, length(pc));
            vec3 sDir = normalize(vStarLocalDir);
            vec4 cSamp = sampleSkyCloudField(sDir, uCloudTime, uCloudCoverage, uCloudOctaves, uWindDir);
            float starCloudVis = clamp(1.0 - cSamp.x * 1.45, 0.0, 1.0);
            if (uMoonVisibility > 0.01) {
              float mDot = clamp(dot(sDir, normalize(uMoonDirection)), -1.0, 1.0);
              float mAng = acos(mDot);
              starCloudVis *= smoothstep(0.032, 0.038, mAng);
            }
            diffuseColor.a *= dotSoft * starCloudVis;
          }`
        );
    };
    starMat.customProgramCacheKey = () => 'arscity_star_cloud_occluded_v1';
    this.starPoints = new THREE.Points(starGeom, starMat);
    this.starPoints.frustumCulled = false;
    this.starPoints.renderOrder = -1000;
    scene.add(this.starPoints);

    // 16-instance Pooled Real Streetlight PointLights (144 FPS safe, castShadow = false)
    for (let i = 0; i < LightingSystem.STREET_POINT_LIGHT_COUNT; i++) {
      const ptLight = new THREE.PointLight(0xffd699, 0.0, 22.0, 1.6);
      ptLight.castShadow = false;
      ptLight.visible = false;
      ptLight.name = `StreetPointLightPool_${i}`;
      scene.add(ptLight);
      this.streetPointLights.push(ptLight);
    }

    // 4-instance Pooled Architectural Facade Uplights for Landmarks & Pendopos (2700K warm graze, castShadow = false)
    for (let i = 0; i < LightingSystem.FACADE_UPLIGHT_POOL_COUNT; i++) {
      const fl = new THREE.PointLight(0xffce8a, 0.0, 26.0, 1.5);
      fl.castShadow = false;
      fl.visible = false;
      fl.name = `LandmarkFacadeUplightPool_${i}`;
      scene.add(fl);
      this.facadeUplights.push(fl);
    }

    // Initial update for 16:15 WIB (16.25)
    this.currentSolarCoords = calculateSolarPosition(16.25, this.currentDayOfYear);
    this.currentLunarState = computeLunarState(16.25, this.currentDayOfYear, this.currentSolarCoords);
    this.syncEnvironmentPhase(16.25, true);
    this.setTime(16.25);
  }

  public getSkyDomeUniforms(): Record<string, THREE.IUniform> {
    return this.skyDomeMaterial.uniforms;
  }

  /**
   * Sets manual cloud density override ('auto' | 'clear' | 'cloudy' | 'overcast').
   */
  public setCloudDensityMode(mode: CloudDensityMode, immediate: boolean = false): void {
    this.cloudDensityMode = mode;
    this.targetCloudCoverage = computeTargetCloudCoverage(mode, this.currentWeatherType);
    if (immediate) {
      this.currentCloudCoverage = this.targetCloudCoverage;
      this.skyDomeMaterial.uniforms.uCloudCoverage.value = this.currentCloudCoverage;
      this.skyDomeMaterial.uniforms.uOvercastFactor.value = THREE.MathUtils.clamp(
        Math.max(
          this.isWeatherOvercast ? 1.0 : 0.0,
          THREE.MathUtils.smoothstep(this.currentCloudCoverage, 0.66, 0.88)
        ),
        0,
        1
      );
      this.updateNightGlowOutputs(this.currentHour);
    }
  }

  /**
   * Toggles manual double-rainbow preview from HUD / Photo Mode.
   */
  public setRainbowPreview(enabled: boolean, immediate: boolean = false): void {
    this.rainbowPreviewEnabled = Boolean(enabled);
    if (immediate) {
      const canShow = this.rainbowPreviewEnabled && this.currentSolarCoords.altitudeDegrees > 1.0;
      this.currentRainbowIntensity = canShow ? 0.95 : (this.postRainRainbowActive ? this.currentRainbowIntensity : 0.0);
      this.syncRainbowUniforms();
    }
  }

  /**
   * Transitions weather state and auto-triggers the post-rain thin double rainbow when
   * weather shifts from 'rain' -> 'clear' while the sun is at low-to-medium elevation (5 deg - 52 deg).
   */
  public setWeatherState(weather: WeatherType, immediate: boolean = false): void {
    const prevWeather = this.currentWeatherType;
    this.currentWeatherType = weather;

    if (prevWeather === 'rain' && weather === 'clear') {
      if (isPostRainRainbowEligible(this.currentSolarCoords.altitudeDegrees)) {
        this.postRainRainbowActive = true;
        this.postRainRainbowElapsedSec = 0;
        if (immediate) {
          this.currentRainbowIntensity = 0.92;
        }
      } else {
        this.postRainRainbowActive = false;
      }
    } else if (weather === 'rain' || weather === 'overcast' || weather === 'fog') {
      this.postRainRainbowActive = false;
      if (immediate && !this.rainbowPreviewEnabled) {
        this.currentRainbowIntensity = 0.0;
      }
    }

    this.targetCloudCoverage = computeTargetCloudCoverage(this.cloudDensityMode, weather);
    if (immediate) {
      this.currentCloudCoverage = this.targetCloudCoverage;
      this.skyDomeMaterial.uniforms.uCloudCoverage.value = this.currentCloudCoverage;
    }

    const isOvercast = weather === 'rain' || weather === 'overcast';
    this.isWeatherOvercast = isOvercast;
    this.updateSkyDomeUniforms(this.currentHour, this.currentSolarCoords);
    this.syncAerialFogWithSkyDome();
    this.updateNightGlowOutputs(this.currentHour);
    this.syncEnvironmentPhase(this.currentHour, true);
    this.syncRainbowUniforms();
  }

  private syncRainbowUniforms(): void {
    const uniforms = this.skyDomeMaterial.uniforms;
    const isDaylightForRainbow = this.currentSolarCoords.altitudeDegrees > 1.0;
    uniforms.uRainbowIntensity.value = isDaylightForRainbow
      ? THREE.MathUtils.clamp(this.currentRainbowIntensity, 0, 1)
      : 0.0;

    const trueSun = computeTrueSolarDirection(this.currentSolarCoords);
    const axis = trueSun.clone().negate();
    // In manual preview at medium-to-high sun angles, smoothly clamp normalized elevation to >= -0.26
    // (preserving exact anti-solar azimuth with zero sudden pop when dragging the time slider) so the
    // 42 deg primary arc remains gracefully visible above the skyline across all daylight hours.
    if (this.rainbowPreviewEnabled && axis.y < -0.26) {
      const targetY = -0.26;
      const targetHoriz = Math.sqrt(1 - targetY * targetY);
      const horizLen = Math.hypot(axis.x, axis.z);
      if (horizLen > 1e-4) {
        axis.x = (axis.x / horizLen) * targetHoriz;
        axis.z = (axis.z / horizLen) * targetHoriz;
      } else {
        axis.x = targetHoriz;
        axis.z = 0;
      }
      axis.y = targetY;
    }
    uniforms.uRainbowAxis.value.copy(axis);
  }

  /**
   * Per-frame Living Sky Dome update: advances wind-driven cloud drift, smoothly lerps cloud coverage,
   * drives post-rain double rainbow fade-in & ~60s fade-out coupled with wetnessFactor, and updates
   * cloud-occluded star opacity. 0 allocations, 0 extra draw calls.
   */
  public updateSky(deltaTime: number, windStrength: number = 0.85, wetnessFactor: number = 0): void {
    const dt = Math.max(0, Math.min(deltaTime, 5.0));
    if (dt <= 0) return;

    const uniforms = this.skyDomeMaterial.uniforms;

    // 1. Wind-driven procedural cloud drift
    const safeWind = Math.max(0.15, Number.isFinite(windStrength) ? windStrength : 0.85);
    this.cloudTime += dt * (0.45 + safeWind * 0.65);
    uniforms.uCloudTime.value = this.cloudTime;

    // 2. Smooth cloud coverage transition (clear <-> cloudy <-> overcast/rain)
    const prevCov = this.currentCloudCoverage;
    const covAlpha = 1.0 - Math.exp(-dt * 1.45);
    this.currentCloudCoverage = THREE.MathUtils.lerp(
      this.currentCloudCoverage,
      this.targetCloudCoverage,
      covAlpha
    );
    if (Math.abs(this.currentCloudCoverage - this.targetCloudCoverage) < 0.001) {
      this.currentCloudCoverage = this.targetCloudCoverage;
    }
    uniforms.uCloudCoverage.value = this.currentCloudCoverage;
    uniforms.uOvercastFactor.value = THREE.MathUtils.clamp(
      Math.max(
        this.isWeatherOvercast ? 1.0 : 0.0,
        THREE.MathUtils.smoothstep(this.currentCloudCoverage, 0.66, 0.88)
      ),
      0,
      1
    );

    // Refresh star opacity continuously across all framerates (including 144 FPS where per-frame delta < 0.002)
    if (this.currentNightGlowFactor > 0.01 && Math.abs(this.currentCloudCoverage - prevCov) > 1e-6) {
      this.updateStarOcclusionOpacity();
    }

    // 3. Post-rain auto-triggered double rainbow (~60s fade-out) & manual UI preview
    let targetRainbow = 0.0;
    const sunElevDeg = this.currentSolarCoords.altitudeDegrees;
    if (this.rainbowPreviewEnabled) {
      targetRainbow = sunElevDeg > 1.0 ? 0.95 : 0.0;
    } else if (this.postRainRainbowActive) {
      this.postRainRainbowElapsedSec += dt;
      const totalDur = LightingSystem.POST_RAIN_RAINBOW_DURATION_SEC;
      if (this.postRainRainbowElapsedSec >= totalDur) {
        this.postRainRainbowActive = false;
        targetRainbow = 0.0;
      } else {
        const fadeIn = THREE.MathUtils.smoothstep(this.postRainRainbowElapsedSec, 0.0, 3.5);
        const dryT = THREE.MathUtils.clamp(
          (this.postRainRainbowElapsedSec - 8.0) / (totalDur - 8.0),
          0.0,
          1.0
        );
        const fadeOut = 1.0 - dryT * dryT * (3.0 - 2.0 * dryT);
        const wetWeight = 0.84 + 0.16 * THREE.MathUtils.clamp(wetnessFactor, 0.0, 1.0);
        const elevEnv =
          THREE.MathUtils.smoothstep(sunElevDeg, 3.5, 6.5) *
          (1.0 - THREE.MathUtils.smoothstep(sunElevDeg, 49.5, 53.5));
        targetRainbow = THREE.MathUtils.clamp(fadeIn * fadeOut * wetWeight * elevEnv, 0.0, 1.0);
      }
    }

    const rbRate = this.rainbowPreviewEnabled ? 3.5 : 1.6;
    const rbAlpha = 1.0 - Math.exp(-dt * rbRate);
    this.currentRainbowIntensity = THREE.MathUtils.lerp(
      this.currentRainbowIntensity,
      targetRainbow,
      rbAlpha
    );
    if (targetRainbow === 0.0 && this.currentRainbowIntensity < 0.001) {
      this.currentRainbowIntensity = 0.0;
    }
    this.syncRainbowUniforms();
  }

  /**
   * Resolves the solar environment phase ('day' | 'golden_hour' | 'night' | 'overcast') from hour and weather.
   */
  public resolveEnvPhase(hour: number = this.currentHour): EnvMapPhase {
    if (this.isWeatherOvercast) return 'overcast';
    const h = ((hour % 24) + 24) % 24;
    if (h >= 18.0 || h < 5.5) return 'night';
    if ((h >= 5.5 && h < 7.5) || (h >= 15.5 && h < 18.0)) return 'golden_hour';
    return 'day';
  }

  /**
   * Returns the cached environment reflection texture for a given phase.
   */
  public getEnvMapForPhase(phase: EnvMapPhase = this.currentEnvPhase): THREE.Texture {
    const pmremTarget = this.pmremPhaseTargets.get(phase);
    if (pmremTarget && pmremTarget.texture) {
      return pmremTarget.texture;
    }
    return ProceduralTextureGen.getEnvMapTexture(phase, 1024, 512);
  }

  /**
   * Synchronizes scene.environment and MaterialLibrary globalEnvMap ONLY when the solar phase changes.
   * Never invokes PMREM generation per-frame to guarantee 60-144 FPS.
   */
  public syncEnvironmentPhase(hour: number = this.currentHour, force: boolean = false): THREE.Texture {
    const targetPhase = this.resolveEnvPhase(hour);
    const activeEnvMap = this.getEnvMapForPhase(targetPhase);
    if (force || targetPhase !== this.currentEnvPhase || this.scene.environment !== activeEnvMap) {
      this.currentEnvPhase = targetPhase;
      this.scene.environment = activeEnvMap;
      MaterialLibrary.getInstance().setGlobalEnvMap(activeEnvMap);
    }
    return activeEnvMap;
  }

  public setWeatherOvercast(isOvercast: boolean): void {
    if (this.isWeatherOvercast === isOvercast) {
      this.syncAerialFogWithSkyDome();
      return;
    }
    this.isWeatherOvercast = isOvercast;
    if (this.cloudDensityMode === 'auto') {
      this.targetCloudCoverage = isOvercast
        ? Math.max(0.84, computeTargetCloudCoverage('auto', this.currentWeatherType))
        : computeTargetCloudCoverage('auto', 'clear');
      this.currentCloudCoverage = this.targetCloudCoverage;
      this.skyDomeMaterial.uniforms.uCloudCoverage.value = this.currentCloudCoverage;
    }
    this.updateSkyDomeUniforms(this.currentHour, this.currentSolarCoords);
    this.syncAerialFogWithSkyDome();
    this.updateNightGlowOutputs(this.currentHour);
    this.syncEnvironmentPhase(this.currentHour, true);
  }

  public getSkyPaletteForHour(hour: number = this.currentHour): SkyDomePalette {
    return computeSkyDomePalette(hour, this.isWeatherOvercast);
  }

  /**
   * Synchronizes THREE.FogExp2 color in real time with SkyDome's active uHorizonColor
   * so distant mountains and 1200m map horizons fade naturally with atmospheric aerial perspective.
   */
  public syncAerialFogWithSkyDome(densityOverride?: number): THREE.Color {
    const horizonColor = (this.skyDomeMaterial?.uniforms?.uHorizonColor?.value as THREE.Color | undefined)
      ?? this.getSkyPaletteForHour(this.currentHour).horizonColor;
    if (this.scene.fog instanceof THREE.FogExp2) {
      this.scene.fog.color.copy(horizonColor);
      if (densityOverride !== undefined) {
        this.scene.fog.density = densityOverride;
      }
    } else {
      this.scene.fog = new THREE.FogExp2(horizonColor.getHex(), densityOverride ?? 0.00065);
    }
    return horizonColor.clone();
  }

  private updateSkyDomeUniforms(hour: number, coords: SolarCoordinates): void {
    const palette = this.getSkyPaletteForHour(hour);
    const uniforms = this.skyDomeMaterial.uniforms;
    uniforms.uZenithColor.value.copy(palette.zenithColor);
    uniforms.uMidSkyColor.value.copy(palette.midSkyColor);
    uniforms.uHorizonColor.value.copy(palette.horizonColor);
    uniforms.uSunGlowColor.value.copy(palette.sunGlowColor);
    uniforms.uSunGlowStrength.value = palette.sunGlowStrength;
    uniforms.uHorizonBandDeg.value = palette.horizonBandDeg;
    uniforms.uSunGlowMaxElevDeg.value = palette.sunGlowMaxElevDeg;

    // True unclamped solar direction for physically accurate sun disc, silver-lining & rainbow axis
    const trueSunDir = computeTrueSolarDirection(coords);
    uniforms.uSunDirection.value.copy(trueSunDir);
    uniforms.uSunDiscVisibility.value = computeSunDiscVisibility(hour, coords);

    // Opposite nocturnal Moon arc & automatic lunar phase driven by dayOfYear
    const lunar = computeLunarState(hour, this.currentDayOfYear, coords);
    this.currentLunarState = lunar;
    uniforms.uMoonDirection.value.copy(lunar.direction);
    uniforms.uMoonPhase.value = lunar.phase;
    uniforms.uMoonVisibility.value = lunar.visibility;
    // Keep directional moonlight aligned with nocturnal arc (clamped >= 0.25 Y so shadows/fill stay clean)
    this.moonDirection.set(lunar.direction.x, Math.max(0.25, lunar.direction.y), lunar.direction.z).normalize();

    // Time-of-day cloud lighting blend factors (day / golden-hour / night / overcast)
    const h = ((hour % 24) + 24) % 24;
    let nightFactor = 0.0;
    if (h >= 18.4 || h <= 5.0) {
      nightFactor = 1.0;
    } else if (h > 5.0 && h < 5.9) {
      nightFactor = 1.0 - THREE.MathUtils.smoothstep(h, 5.0, 5.9);
    } else if (h > 17.6 && h < 18.4) {
      nightFactor = THREE.MathUtils.smoothstep(h, 17.6, 18.4);
    }

    const sunriseGolden =
      THREE.MathUtils.smoothstep(h, 5.2, 6.2) * (1.0 - THREE.MathUtils.smoothstep(h, 7.4, 8.6));
    const sunsetGolden =
      THREE.MathUtils.smoothstep(h, 15.2, 16.2) * (1.0 - THREE.MathUtils.smoothstep(h, 17.7, 18.4));
    const goldenFactor = THREE.MathUtils.clamp(Math.max(sunriseGolden, sunsetGolden), 0.0, 1.0);
    const dayFactor = THREE.MathUtils.clamp(1.0 - nightFactor - goldenFactor * 0.7, 0.0, 1.0);

    uniforms.uDayFactor.value = dayFactor;
    uniforms.uGoldenFactor.value = goldenFactor;
    uniforms.uNightFactor.value = nightFactor;
    uniforms.uOvercastFactor.value = THREE.MathUtils.clamp(
      Math.max(
        this.isWeatherOvercast ? 1.0 : 0.0,
        THREE.MathUtils.smoothstep(this.currentCloudCoverage, 0.66, 0.88)
      ),
      0,
      1
    );
    uniforms.uCloudCoverage.value = this.currentCloudCoverage;

    this.syncRainbowUniforms();

    // Keep fallback scene.background aligned with atmospheric horizon color
    this.scene.background = palette.horizonColor.clone();
    MaterialLibrary.getInstance().setArchitecturalGlassSkyTint(
      palette.midSkyColor,
      palette.horizonColor,
      nightFactor
    );
  }

  private updateStarOcclusionOpacity(): void {
    if (!this.starPoints) return;
    const baseOpacity = THREE.MathUtils.clamp((this.currentNightGlowFactor - 0.35) / 0.65, 0, 0.95);
    // Clear skies (coverage <= 0.55) keep exact 0.95 opacity; overcast/monsoon decks sharply occlude stars
    const denseCloudMask = THREE.MathUtils.smoothstep(this.currentCloudCoverage, 0.55, 0.92);
    const finalOpacity = baseOpacity * (1.0 - denseCloudMask * 0.96);
    (this.starPoints.material as THREE.PointsMaterial).opacity = finalOpacity;
    this.starPoints.visible = finalOpacity > 0.01;
  }

  private updateNightGlowOutputs(hour: number): void {
    const h = ((hour % 24) + 24) % 24;

    // Astro night glow factor (stars & smooth twilight transition 17:30-18:30 / 05:00-06:00)
    let nightGlowFactor = 0;
    if (h >= 18.5 || h <= 5.0) {
      nightGlowFactor = 1.0;
    } else if (h > 5.0 && h < 6.0) {
      nightGlowFactor = THREE.MathUtils.clamp(1.0 - (h - 5.0) / 1.0, 0, 1);
    } else if (h >= 6.0 && h <= 17.5) {
      nightGlowFactor = 0.0;
    } else if (h > 17.5 && h < 18.5) {
      nightGlowFactor = THREE.MathUtils.clamp((h - 17.5) / 1.0, 0, 1);
    }

    // Streetlight & interior dusk-to-dawn schedule: 17:40 (17.667) to 05:45 (5.75) WIB or dark overcast
    // Plus gentle Golden-Hour early dusk warm-up (17:05 - 17:40 WIB) so 17:15 Senja glows warmly
    const isStreetlightHours = h >= 17 + 40 / 60 - 1e-4 || h <= 5 + 45 / 60 + 1e-4;
    const isGoldenDuskRamp = h >= 17.08 && h < 17 + 40 / 60 - 1e-4;
    let streetlightGlow = 0;
    if (this.isWeatherOvercast) {
      streetlightGlow = Math.max(nightGlowFactor, 0.9);
    } else if (isStreetlightHours) {
      streetlightGlow = Math.max(nightGlowFactor, 0.75);
    } else if (isGoldenDuskRamp) {
      const rampT = THREE.MathUtils.clamp((h - 17.08) / (17 + 40 / 60 - 17.08), 0, 1);
      streetlightGlow = THREE.MathUtils.lerp(0.38, 0.74, rampT);
    }

    this.currentNightGlowFactor = nightGlowFactor;
    this.currentStreetlightGlowFactor = streetlightGlow;
    this.updateStarOcclusionOpacity();
    MaterialLibrary.getInstance().setNightGlow(
      Math.max(nightGlowFactor, isStreetlightHours || isGoldenDuskRamp || this.isWeatherOvercast ? streetlightGlow : 0)
    );
    RoadPropPlacer.setNightGlow(streetlightGlow);
    LandscapeManager.setNightGlow(streetlightGlow);

    if (streetlightGlow <= 0.01) {
      for (const pl of this.streetPointLights) {
        pl.intensity = 0;
        pl.visible = false;
      }
    } else if (this.attachedRoadManager) {
      this.updateStreetPointLights(this.lastPointLightCamPos, this.attachedRoadManager, true);
    }
  }

  public setRoadManager(roadManager: { masterGroup?: THREE.Group } | null): void {
    this.attachedRoadManager = roadManager;
  }

  /**
   * Attaches the 16 pooled real THREE.PointLight(0xFFD699, 2.4, 22.0, 1.6) lights to the
   * 16 nearest streetlight bulb positions (y = poleTopY - 0.2m) from camera at night/overcast.
   * Throttled every 120ms for rock-solid 144 FPS performance.
   */
  public updateStreetPointLights(
    cameraPos: THREE.Vector3,
    roadManager?: { masterGroup?: THREE.Group } | null,
    force: boolean = false
  ): number {
    if (roadManager !== undefined) {
      this.attachedRoadManager = roadManager;
    }

    const glow = this.currentStreetlightGlowFactor;
    if (glow <= 0.01) {
      if (this.streetPointLightsAllOff && !force) {
        return 0;
      }
      for (const pl of this.streetPointLights) {
        pl.intensity = 0;
        pl.visible = false;
      }
      this.streetPointLightsAllOff = true;
      return 0;
    }

    const activeRoadMgr = roadManager ?? this.attachedRoadManager;
    const masterGroup = activeRoadMgr?.masterGroup;
    if (!masterGroup) {
      if (!this.streetPointLightsAllOff || force) {
        for (const pl of this.streetPointLights) {
          pl.intensity = 0;
          pl.visible = false;
        }
        this.streetPointLightsAllOff = true;
      }
      return 0;
    }

    const now = typeof performance !== 'undefined' ? performance.now() : Date.now();
    const camMovedSq = cameraPos.distanceToSquared(this.lastPointLightCamPos);
    if (
      !force &&
      !this.streetPointLightsAllOff &&
      this.lastPointLightUpdateMs >= 0 &&
      now - this.lastPointLightUpdateMs < 120 &&
      camMovedSq < 4.0
    ) {
      let activeCount = 0;
      for (const pl of this.streetPointLights) {
        if (pl.visible && pl.intensity > 0.01) activeCount++;
      }
      return activeCount;
    }
    this.streetPointLightsAllOff = false;
    this.lastPointLightCamPos.copy(cameraPos);
    this.lastPointLightUpdateMs = now;

    masterGroup.updateMatrixWorld(true);
    const bulbOffset = RoadPropPlacer.BULB_LOCAL_OFFSET;
    const candidates: Array<{ x: number; y: number; z: number; distSq: number }> = [];

    masterGroup.traverse((obj) => {
      if (obj.name === 'StreetLightPoles' && (obj as THREE.InstancedMesh).isInstancedMesh) {
        const inst = obj as THREE.InstancedMesh;
        for (let i = 0; i < inst.count; i++) {
          inst.getMatrixAt(i, this._tmpInstMat);
          this._tmpWorldMat.multiplyMatrices(inst.matrixWorld, this._tmpInstMat);
          this._tmpBulbPos.copy(bulbOffset).applyMatrix4(this._tmpWorldMat);
          const dx = this._tmpBulbPos.x - cameraPos.x;
          const dy = this._tmpBulbPos.y - cameraPos.y;
          const dz = this._tmpBulbPos.z - cameraPos.z;
          candidates.push({
            x: this._tmpBulbPos.x,
            y: this._tmpBulbPos.y,
            z: this._tmpBulbPos.z,
            distSq: dx * dx + dy * dy + dz * dz,
          });
        }
      } else if (obj.name === 'StreetLightBulb' && (obj as THREE.Mesh).isMesh && !(obj as THREE.InstancedMesh).isInstancedMesh) {
        this._tmpBulbPos.copy(bulbOffset).applyMatrix4(obj.matrixWorld);
        const dx = this._tmpBulbPos.x - cameraPos.x;
        const dy = this._tmpBulbPos.y - cameraPos.y;
        const dz = this._tmpBulbPos.z - cameraPos.z;
        candidates.push({
          x: this._tmpBulbPos.x,
          y: this._tmpBulbPos.y,
          z: this._tmpBulbPos.z,
          distSq: dx * dx + dy * dy + dz * dz,
        });
      }
    });

    if (candidates.length > LightingSystem.STREET_POINT_LIGHT_COUNT) {
      candidates.sort((a, b) => a.distSq - b.distSq);
    }

    const activeIntensity = 2.4 * THREE.MathUtils.clamp(glow, 0, 1);
    const count = Math.min(LightingSystem.STREET_POINT_LIGHT_COUNT, candidates.length);
    for (let i = 0; i < this.streetPointLights.length; i++) {
      const pl = this.streetPointLights[i];
      if (i < count) {
        const c = candidates[i];
        pl.position.set(c.x, c.y, c.z);
        pl.color.setHex(0xffd699);
        pl.distance = 22.0;
        pl.decay = 1.6;
        pl.castShadow = false;
        pl.intensity = activeIntensity;
        pl.visible = activeIntensity > 0.01;
      } else {
        pl.intensity = 0;
        pl.visible = false;
      }
    }
    return count;
  }

  /**
   * Initializes Dynamic PMREM Environment Map from cached procedural physical sky-horizon-ground domes.
   * Ensures all PBR metals, interior marble/tile floors, river water, and architectural glass reflect realistic sky.
   */
  public initEnvironment(renderer: THREE.WebGLRenderer): void {
    if (typeof document === 'undefined') return;

    try {
      this.pmremGenerator = new THREE.PMREMGenerator(renderer);
      this.pmremGenerator.compileEquirectangularShader();

      const phases: EnvMapPhase[] = ['day', 'golden_hour', 'night', 'overcast'];
      for (const phase of phases) {
        const equirectTex = ProceduralTextureGen.getEnvMapTexture(phase, 1024, 512);
        const target = this.pmremGenerator.fromEquirectangular(equirectTex);
        if (target && target.texture) {
          target.texture.userData = { envPhase: phase, isEnvMap: true };
          const oldTarget = this.pmremPhaseTargets.get(phase);
          if (oldTarget) oldTarget.dispose();
          this.pmremPhaseTargets.set(phase, target);
        }
      }

      this.syncEnvironmentPhase(this.currentHour, true);

      // Optional: stream authentic Poly Haven 1K CC0 pure sky HDRI for day phase if available
      try {
        const rgbeLoader = new RGBELoader();
        rgbeLoader.load(
          '/assets/textures/sky/autumn_field_puresky_1k.hdr',
          (hdrTexture) => {
            if (!this.pmremGenerator) return;
            hdrTexture.mapping = THREE.EquirectangularReflectionMapping;
            const hdrTarget = this.pmremGenerator.fromEquirectangular(hdrTexture);
            if (hdrTarget && hdrTarget.texture) {
              hdrTarget.texture.userData = { envPhase: 'day', isEnvMap: true };
              const prevDay = this.pmremPhaseTargets.get('day');
              if (prevDay) prevDay.dispose();
              this.pmremPhaseTargets.set('day', hdrTarget);
              if (this.currentEnvPhase === 'day') {
                this.syncEnvironmentPhase(this.currentHour, true);
              }
            }
            hdrTexture.dispose();
          },
          undefined,
          () => {
            // Procedural 1024x512 environment domes remain active
          }
        );
      } catch {
        // Procedural fallback environment remains safely active
      }
    } catch (err) {
      console.warn('[LightingSystem] PMREM Environment initialization error:', err);
      this.syncEnvironmentPhase(this.currentHour, true);
    }
  }

  public setRenderer(renderer: THREE.WebGLRenderer): void {
    this.renderer = renderer;
  }

  public markShadowsDirty(): void {
    this.isShadowDirty = true;
    this.sunLight.shadow.needsUpdate = true;
    if (this.sunNearCascadeLight) this.sunNearCascadeLight.shadow.needsUpdate = true;
    if (this.sunFarCascadeLight) this.sunFarCascadeLight.shadow.needsUpdate = true;
    if (this.renderer) {
      this.renderer.shadowMap.needsUpdate = true;
    }
  }

  public isDualCascadeActive(): boolean {
    const presetCfg = GRAPHICS_PRESETS[this.currentGraphicsQuality] || GRAPHICS_PRESETS.medium;
    return (
      this.dualCascadeEnabled &&
      presetCfg.dualCascadeShadows &&
      this.sunLight.intensity > 0.08
    );
  }

  public setDualCascadeEnabled(enabled: boolean): void {
    this.dualCascadeEnabled = Boolean(enabled);
    this.syncDualCascadeLights(this.lastShadowCenter);
    this.markShadowsDirty();
  }

  public getDualCascadeShadowState(): {
    enabled: boolean;
    active: boolean;
    nearRadiusM: number;
    farRadiusM: number;
    nearMapSize: number;
    farMapSize: number;
    nearTexelSize: number;
    farTexelSize: number;
    nearTarget: [number, number, number];
    farTarget: [number, number, number];
  } {
    const active = this.isDualCascadeActive();
    return {
      enabled: this.dualCascadeEnabled,
      active,
      nearRadiusM: LightingSystem.NEAR_CASCADE_FRUSTUM_RADIUS,
      farRadiusM: LightingSystem.FAR_CASCADE_FRUSTUM_RADIUS,
      nearMapSize: this.sunNearCascadeLight.shadow.mapSize.width,
      farMapSize: this.sunFarCascadeLight.shadow.mapSize.width,
      nearTexelSize: this.lastNearCascadeTexelSize,
      farTexelSize: this.lastFarCascadeTexelSize,
      nearTarget: [
        this.lastNearCascadeTarget.x,
        this.lastNearCascadeTarget.y,
        this.lastNearCascadeTarget.z,
      ],
      farTarget: [
        this.lastFarCascadeTarget.x,
        this.lastFarCascadeTarget.y,
        this.lastFarCascadeTarget.z,
      ],
    };
  }

  private syncDualCascadeLights(targetCenter: THREE.Vector3): void {
    const presetCfg = GRAPHICS_PRESETS[this.currentGraphicsQuality] || GRAPHICS_PRESETS.medium;
    const baseIntensity = this.sunLight.intensity;
    const wantDual =
      this.dualCascadeEnabled &&
      presetCfg.dualCascadeShadows &&
      baseIntensity > 0.08;

    const coords = this.currentSolarCoords;
    const nearR = LightingSystem.NEAR_CASCADE_FRUSTUM_RADIUS;
    const farR = LightingSystem.FAR_CASCADE_FRUSTUM_RADIUS;
    const nearMapSize = 2048;
    const farMapSize = this.currentGraphicsQuality === 'ultra' ? 4096 : 2048;

    if (
      this.sunFarCascadeLight.shadow.mapSize.width !== farMapSize ||
      this.sunFarCascadeLight.shadow.mapSize.height !== farMapSize
    ) {
      this.sunFarCascadeLight.shadow.mapSize.width = farMapSize;
      this.sunFarCascadeLight.shadow.mapSize.height = farMapSize;
      if (this.sunFarCascadeLight.shadow.map) {
        this.sunFarCascadeLight.shadow.map.dispose();
        this.sunFarCascadeLight.shadow.map = null as any;
      }
    }

    // True light-space orthonormal texel snapping for both Cascade 0 (±48m) and Cascade 1 (±220m)
    // Snapping along (lightRight, lightUp) eliminates directional shadow edge shimmer during ANY diagonal camera pan!
    const nearTexel = (nearR * 2) / nearMapSize;
    const farTexel = (farR * 2) / farMapSize;
    this.lastNearCascadeTexelSize = nearTexel;
    this.lastFarCascadeTexelSize = farTexel;

    const lightDir = coords.direction;
    if (Math.abs(lightDir.y) > 0.96) {
      this._tmpLightRefUp.set(0, 0, 1);
    } else {
      this._tmpLightRefUp.set(0, 1, 0);
    }
    this._tmpLightRight.crossVectors(this._tmpLightRefUp, lightDir).normalize();
    this._tmpLightUp.crossVectors(lightDir, this._tmpLightRight).normalize();

    const snapInLightSpace = (center: THREE.Vector3, texel: number, out: THREE.Vector3) => {
      const u = center.dot(this._tmpLightRight);
      const v = center.dot(this._tmpLightUp);
      const d = center.dot(lightDir);
      const su = Math.round(u / texel) * texel;
      const sv = Math.round(v / texel) * texel;
      out
        .set(0, 0, 0)
        .addScaledVector(this._tmpLightRight, su)
        .addScaledVector(this._tmpLightUp, sv)
        .addScaledVector(lightDir, d);
    };

    snapInLightSpace(targetCenter, nearTexel, this.lastNearCascadeTarget);
    snapInLightSpace(targetCenter, farTexel, this.lastFarCascadeTarget);

    const nearDist = 200;
    this.sunNearCascadeLight.position.set(
      this.lastNearCascadeTarget.x + lightDir.x * nearDist,
      Math.max(2, this.lastNearCascadeTarget.y + lightDir.y * nearDist),
      this.lastNearCascadeTarget.z + lightDir.z * nearDist
    );
    this.sunNearCascadeLight.target.position.copy(this.lastNearCascadeTarget);
    this.sunNearCascadeLight.target.updateMatrixWorld();

    const farDist = 340;
    this.sunFarCascadeLight.position.set(
      this.lastFarCascadeTarget.x + lightDir.x * farDist,
      Math.max(2, this.lastFarCascadeTarget.y + lightDir.y * farDist),
      this.lastFarCascadeTarget.z + lightDir.z * farDist
    );
    this.sunFarCascadeLight.target.position.copy(this.lastFarCascadeTarget);
    this.sunFarCascadeLight.target.updateMatrixWorld();

    if (wantDual) {
      // True Dual-Cascade Shadow Blending: Cascade 0 carries 100% solar irradiance while lights_fragment_begin
      // seamlessly blends Cascade 0 (±48m razor sharp) -> Cascade 1 (±220m full contrast) with 0% shadow washout!
      this.sunLight.visible = false;
      this.sunLight.castShadow = false;

      this.sunNearCascadeLight.color.copy(this.sunLight.color);
      this.sunNearCascadeLight.intensity = baseIntensity;
      this.sunNearCascadeLight.visible = true;
      this.sunNearCascadeLight.castShadow = true;

      this.sunFarCascadeLight.color.copy(this.sunLight.color);
      this.sunFarCascadeLight.intensity = 0.0;
      this.sunFarCascadeLight.visible = true;
      this.sunFarCascadeLight.castShadow = true;
    } else {
      this.sunLight.visible = true;
      this.sunLight.castShadow = this.currentGraphicsQuality !== 'low' && baseIntensity > 0.08;

      this.sunNearCascadeLight.visible = false;
      this.sunNearCascadeLight.castShadow = false;
      this.sunNearCascadeLight.intensity = 0;

      this.sunFarCascadeLight.visible = false;
      this.sunFarCascadeLight.castShadow = false;
      this.sunFarCascadeLight.intensity = 0;
    }
  }

  public setTime(
    hour: number,
    dayOfYear: number = 172,
    targetCenter: THREE.Vector3 = new THREE.Vector3(0, 0, 0),
    skipShadowDirty: boolean = false
  ): void {
    this.currentHour = hour;
    this.currentDayOfYear = dayOfYear;
    const coords = calculateSolarPosition(hour, dayOfYear);
    this.currentSolarCoords = coords;

    const sunDistance = 220;
    const sunX = targetCenter.x + coords.direction.x * sunDistance;
    const sunY = Math.max(2, targetCenter.y + coords.direction.y * sunDistance);
    const sunZ = targetCenter.z + coords.direction.z * sunDistance;

    this.sunLight.position.set(sunX, sunY, sunZ);
    this.sunLight.target.position.copy(targetCenter);
    this.sunLight.target.updateMatrixWorld();

    this.sunHelperMesh.position.set(sunX, sunY, sunZ);
    this.sunHelperMesh.visible = false;

    // 4 Yogyakarta Atmospheric Sky & Lighting Phases
    const h = ((hour % 24) + 24) % 24;

    const C_NIGHT = {
      sun: new THREE.Color(0x93c5fd),
      sunIntensity: 0.0,
      moonIntensity: 0.28,
      ambient: new THREE.Color(0x1e293b),
      ambientIntensity: 0.07,
      hemiSky: new THREE.Color(0x36527a),    // Crisp deep-blue night sky fill keeping warm streetlight pools vivid
      hemiGround: new THREE.Color(0x162030), // Deep charcoal urban ground bounce
      hemiIntensity: 0.16,
      fog: new THREE.Color(0x112240),
      fogDensity: 0.00075
    };

    const C_DAWN = {
      sun: new THREE.Color(0xffd5b3), // Gentle warm sunrise gold
      sunIntensity: 1.12,
      moonIntensity: 0.0,
      ambient: new THREE.Color(0x7d746b), // Warm neutral ambient fill lifting shadow sides
      ambientIntensity: 0.36,
      hemiSky: new THREE.Color(0xaad2fa), // Soft morning blue sky bounce
      hemiGround: new THREE.Color(0x9c826b), // Warm morning travertine/terracotta ground-to-soffit bounce
      hemiIntensity: 0.88,
      fog: new THREE.Color(0xf3e4c3),
      fogDensity: 0.00068
    };

    const C_MIDDAY = {
      sun: new THREE.Color(0xfffaec), // Balanced natural sunlight
      sunIntensity: 1.25,             // Calibrated natural tropical sun (1.1 - 1.35)
      moonIntensity: 0.0,
      ambient: new THREE.Color(0x847e77), // Balanced ambient fill preventing crushed dark facades/NPCs
      ambientIntensity: 0.38,
      hemiSky: new THREE.Color(0xaad4f5), // Natural daylight sky bounce
      hemiGround: new THREE.Color(0x9b8c76), // Warm sunlit sandstone/terrace studio bounce for overhangs & soffits
      hemiIntensity: 1.18,
      fog: new THREE.Color(0xdbeafe),
      fogDensity: 0.00056
    };

    const C_SENJA = {
      sun: new THREE.Color(0xf5a265), // Warm low-angle golden sun
      sunIntensity: 1.20,             // Balanced golden hour contrast
      moonIntensity: 0.0,
      ambient: new THREE.Color(0x786c63), // Soft dusk ambient
      ambientIntensity: 0.33,
      hemiSky: new THREE.Color(0x94a3b8), // Dusk slate-blue sky bounce (keeps upper roofs cool-balanced)
      hemiGround: new THREE.Color(0xa87c5d), // Rich warm terracotta golden-hour bounce under eaves & colonnades
      hemiIntensity: 0.86,
      fog: new THREE.Color(0x9d7a72),
      fogDensity: 0.00062
    };

    let curSun = new THREE.Color();
    let curSunIntensity = 1.25;
    let curMoonIntensity = 0.0;
    let curAmbient = new THREE.Color();
    let curAmbientIntensity = 0.45;
    let curHemiSky = new THREE.Color();
    let curHemiGround = new THREE.Color();
    let curHemiIntensity = 1.0;
    let curFog = new THREE.Color();
    let curFogDensity = 0.00075;

    if (h >= 5.0 && h < 5.5) {
      const t = (h - 5.0) / 0.5;
      curSun.lerpColors(C_NIGHT.sun, C_DAWN.sun, t);
      curSunIntensity = THREE.MathUtils.lerp(C_NIGHT.sunIntensity, C_DAWN.sunIntensity, t);
      curMoonIntensity = THREE.MathUtils.lerp(C_NIGHT.moonIntensity, C_DAWN.moonIntensity, t);
      curAmbient.lerpColors(C_NIGHT.ambient, C_DAWN.ambient, t);
      curAmbientIntensity = THREE.MathUtils.lerp(C_NIGHT.ambientIntensity, C_DAWN.ambientIntensity, t);
      curHemiSky.lerpColors(C_NIGHT.hemiSky, C_DAWN.hemiSky, t);
      curHemiGround.lerpColors(C_NIGHT.hemiGround, C_DAWN.hemiGround, t);
      curHemiIntensity = THREE.MathUtils.lerp(C_NIGHT.hemiIntensity, C_DAWN.hemiIntensity, t);
      curFog.lerpColors(C_NIGHT.fog, C_DAWN.fog, t);
      curFogDensity = THREE.MathUtils.lerp(C_NIGHT.fogDensity, C_DAWN.fogDensity, t);
    } else if (h >= 5.5 && h <= 8.15) {
      curSun.copy(C_DAWN.sun);
      curSunIntensity = C_DAWN.sunIntensity;
      curMoonIntensity = C_DAWN.moonIntensity;
      curAmbient.copy(C_DAWN.ambient);
      curAmbientIntensity = C_DAWN.ambientIntensity;
      curHemiSky.copy(C_DAWN.hemiSky);
      curHemiGround.copy(C_DAWN.hemiGround);
      curHemiIntensity = C_DAWN.hemiIntensity;
      curFog.copy(C_DAWN.fog);
      curFogDensity = C_DAWN.fogDensity;
    } else if (h > 8.15 && h < 8.65) {
      const t = (h - 8.15) / 0.5;
      curSun.lerpColors(C_DAWN.sun, C_MIDDAY.sun, t);
      curSunIntensity = THREE.MathUtils.lerp(C_DAWN.sunIntensity, C_MIDDAY.sunIntensity, t);
      curMoonIntensity = THREE.MathUtils.lerp(C_DAWN.moonIntensity, C_MIDDAY.moonIntensity, t);
      curAmbient.lerpColors(C_DAWN.ambient, C_MIDDAY.ambient, t);
      curAmbientIntensity = THREE.MathUtils.lerp(C_DAWN.ambientIntensity, C_MIDDAY.ambientIntensity, t);
      curHemiSky.lerpColors(C_DAWN.hemiSky, C_MIDDAY.hemiSky, t);
      curHemiGround.lerpColors(C_DAWN.hemiGround, C_MIDDAY.hemiGround, t);
      curHemiIntensity = THREE.MathUtils.lerp(C_DAWN.hemiIntensity, C_MIDDAY.hemiIntensity, t);
      curFog.lerpColors(C_DAWN.fog, C_MIDDAY.fog, t);
      curFogDensity = THREE.MathUtils.lerp(C_DAWN.fogDensity, C_MIDDAY.fogDensity, t);
    } else if (h >= 8.65 && h <= 15.15) {
      curSun.copy(C_MIDDAY.sun);
      curSunIntensity = C_MIDDAY.sunIntensity;
      curMoonIntensity = C_MIDDAY.moonIntensity;
      curAmbient.copy(C_MIDDAY.ambient);
      curAmbientIntensity = C_MIDDAY.ambientIntensity;
      curHemiSky.copy(C_MIDDAY.hemiSky);
      curHemiGround.copy(C_MIDDAY.hemiGround);
      curHemiIntensity = C_MIDDAY.hemiIntensity;
      curFog.copy(C_MIDDAY.fog);
      curFogDensity = C_MIDDAY.fogDensity;
    } else if (h > 15.15 && h < 15.65) {
      const t = (h - 15.15) / 0.5;
      curSun.lerpColors(C_MIDDAY.sun, C_SENJA.sun, t);
      curSunIntensity = THREE.MathUtils.lerp(C_MIDDAY.sunIntensity, C_SENJA.sunIntensity, t);
      curMoonIntensity = THREE.MathUtils.lerp(C_MIDDAY.moonIntensity, C_SENJA.moonIntensity, t);
      curAmbient.lerpColors(C_MIDDAY.ambient, C_SENJA.ambient, t);
      curAmbientIntensity = THREE.MathUtils.lerp(C_MIDDAY.ambientIntensity, C_SENJA.ambientIntensity, t);
      curHemiSky.lerpColors(C_MIDDAY.hemiSky, C_SENJA.hemiSky, t);
      curHemiGround.lerpColors(C_MIDDAY.hemiGround, C_SENJA.hemiGround, t);
      curHemiIntensity = THREE.MathUtils.lerp(C_MIDDAY.hemiIntensity, C_SENJA.hemiIntensity, t);
      curFog.lerpColors(C_MIDDAY.fog, C_SENJA.fog, t);
      curFogDensity = THREE.MathUtils.lerp(C_MIDDAY.fogDensity, C_SENJA.fogDensity, t);
    } else if (h >= 15.65 && h <= 17.75) {
      curSun.copy(C_SENJA.sun);
      curSunIntensity = C_SENJA.sunIntensity;
      curMoonIntensity = C_SENJA.moonIntensity;
      curAmbient.copy(C_SENJA.ambient);
      curAmbientIntensity = C_SENJA.ambientIntensity;
      curHemiSky.copy(C_SENJA.hemiSky);
      curHemiGround.copy(C_SENJA.hemiGround);
      curHemiIntensity = C_SENJA.hemiIntensity;
      curFog.copy(C_SENJA.fog);
      curFogDensity = C_SENJA.fogDensity;
    } else if (h > 17.75 && h < 18.25) {
      const t = (h - 17.75) / 0.5;
      curSun.lerpColors(C_SENJA.sun, C_NIGHT.sun, t);
      curSunIntensity = THREE.MathUtils.lerp(C_SENJA.sunIntensity, C_NIGHT.sunIntensity, t);
      curMoonIntensity = THREE.MathUtils.lerp(C_SENJA.moonIntensity, C_NIGHT.moonIntensity, t);
      curAmbient.lerpColors(C_SENJA.ambient, C_NIGHT.ambient, t);
      curAmbientIntensity = THREE.MathUtils.lerp(C_SENJA.ambientIntensity, C_NIGHT.ambientIntensity, t);
      curHemiSky.lerpColors(C_SENJA.hemiSky, C_NIGHT.hemiSky, t);
      curHemiGround.lerpColors(C_SENJA.hemiGround, C_NIGHT.hemiGround, t);
      curHemiIntensity = THREE.MathUtils.lerp(C_SENJA.hemiIntensity, C_NIGHT.hemiIntensity, t);
      curFog.lerpColors(C_SENJA.fog, C_NIGHT.fog, t);
      curFogDensity = THREE.MathUtils.lerp(C_SENJA.fogDensity, C_NIGHT.fogDensity, t);
    } else {
      // Night (18:15 - 05:00)
      curSun.copy(C_NIGHT.sun);
      curSunIntensity = C_NIGHT.sunIntensity;
      curMoonIntensity = C_NIGHT.moonIntensity;
      curAmbient.copy(C_NIGHT.ambient);
      curAmbientIntensity = C_NIGHT.ambientIntensity;
      curHemiSky.copy(C_NIGHT.hemiSky);
      curHemiGround.copy(C_NIGHT.hemiGround);
      curHemiIntensity = C_NIGHT.hemiIntensity;
      curFog.copy(C_NIGHT.fog);
      curFogDensity = C_NIGHT.fogDensity;
    }

    this.updateSkyDomeUniforms(hour, coords);

    this.sunLight.color.copy(curSun);
    this.sunLight.intensity = curSunIntensity;
    this.sunLight.castShadow = curSunIntensity > 0.08;
    this.syncDualCascadeLights(targetCenter);

    this.moonLight.color.setHex(0x93c5fd);
    this.moonLight.intensity = curMoonIntensity;
    this.moonLight.visible = curMoonIntensity > 0.01;
    this.moonLight.position.copy(targetCenter).addScaledVector(this.moonDirection, 220);
    this.moonLight.target.position.copy(targetCenter);
    this.moonLight.target.updateMatrixWorld();

    this.ambientLight.color.copy(curAmbient);
    this.ambientLight.intensity = curAmbientIntensity;
    this.hemiLight.color.copy(curHemiSky);
    this.hemiLight.groundColor.copy(curHemiGround);
    this.hemiLight.intensity = curHemiIntensity;

    // Calibrate aerial perspective fog density subtly for wide 1200m-2000m maps
    const wideScale = THREE.MathUtils.clamp((this.currentMapSize - 400) / 1600, 0, 1);
    const calibratedFogDensity = curFogDensity * THREE.MathUtils.lerp(1.0, 0.72, wideScale);
    this.syncAerialFogWithSkyDome(calibratedFogDensity);

    this.updateNightGlowOutputs(hour);
    MaterialLibrary.getInstance().setSunDirection(coords.direction);
    this.syncEnvironmentPhase(h, false);

    if (!skipShadowDirty) {
      this.markShadowsDirty();
    }
  }

  /**
   * Updates star dome position to follow camera every frame (T1.2).
   * Guarantees stars remain at infinite celestial distance and never intersect terrain.
   */
  public updateStarDome(camera: THREE.Camera): void {
    if (this.skyDome) {
      this.skyDome.position.copy(camera.position);
    }
    if (!this.starPoints) return;
    this.starPoints.position.copy(camera.position);
  }

  /**
   * Configures camera-anchored directional shadow frustum for large scalable maps (400m - 2000m):
   * - First-Person mode: +-110m tight frustum around player
   * - Orbit / Drone / 2D mode: +-180m frustum around camera target
   * - Always capped strictly below 220m (<= 215m) even on 2000m metropolitan maps so shadow texel
   *   density never degrades across giant worlds.
   */
  public setCameraAnchoredShadowMode(
    mode: 'orbit' | 'first_person' | 'cinematic_drone' | '2d',
    _mapSize: number = 400
  ): number {
    this.shadowCameraMode = mode;
    this.cameraAnchoredShadowEnabled = true;
    const rawRadius =
      mode === 'first_person'
        ? LightingSystem.FP_SHADOW_FRUSTUM_RADIUS
        : LightingSystem.ORBIT_SHADOW_FRUSTUM_RADIUS;
    const clampedRadius = Math.min(LightingSystem.MAX_SHADOW_FRUSTUM_RADIUS, rawRadius);

    const cam = this.sunLight.shadow.camera;
    const changed =
      Math.abs(cam.right - clampedRadius) > 0.01 ||
      Math.abs(cam.left + clampedRadius) > 0.01;
    if (changed) {
      cam.left = -clampedRadius;
      cam.right = clampedRadius;
      cam.top = clampedRadius;
      cam.bottom = -clampedRadius;
      cam.far = Math.max(520, clampedRadius * 3.2);
      cam.updateProjectionMatrix();
      this.markShadowsDirty();
    }
    return clampedRadius;
  }

  /**
   * Updates camera-anchored directional shadow frustum & texel-snapped anchor center per frame.
   */
  public updateCameraAnchoredShadow(
    targetCenter: THREE.Vector3,
    mode: 'orbit' | 'first_person' | 'cinematic_drone' | '2d',
    mapSize: number = 400,
    skipShadowDirty: boolean = false
  ): void {
    this.currentMapSize = Math.max(400, mapSize);
    if (!this.cameraAnchoredShadowEnabled || this.shadowCameraMode !== mode) {
      this.setCameraAnchoredShadowMode(mode, mapSize);
    }
    // In orthographic 2D plan mode, avoid thrashing 4K shadow map re-renders on small pans (< 18m)
    if (mode === '2d' && !this.isShadowDirty) {
      if (this.lastShadowCenter.distanceToSquared(targetCenter) <= 324.0) {
        return;
      }
    }
    this.updateCenter(targetCenter, skipShadowDirty);
  }

  public updateCenter(targetCenter: THREE.Vector3, skipShadowDirty: boolean = false): void {
    const distSq = this.lastShadowCenter.distanceToSquared(targetCenter);
    if (distSq > 4.0) { // >= 2.0m movement threshold eliminates 4K shadow thrashing on 1m camera jitter
      this.lastShadowCenter.copy(targetCenter);
      const sunDistance = 260;
      const coords = this.currentSolarCoords;

      // Shadow camera texel snapping:
      // Snapping target to exact shadow-map world texel increments eliminates crawling shadow shimmer
      const mapSize = this.sunLight.shadow.mapSize.width || 2048;
      const frustumSpan = (this.sunLight.shadow.camera.right - this.sunLight.shadow.camera.left) || 180;
      const texelSize = Math.max(0.01, frustumSpan / mapSize);
      const snappedX = Math.round(targetCenter.x / texelSize) * texelSize;
      const snappedZ = Math.round(targetCenter.z / texelSize) * texelSize;
      const snappedTarget = new THREE.Vector3(snappedX, targetCenter.y, snappedZ);
      this.lastTexelSize = texelSize;
      this.lastSnappedShadowTarget.copy(snappedTarget);

      const sunX = snappedTarget.x + coords.direction.x * sunDistance;
      const sunY = Math.max(2, snappedTarget.y + coords.direction.y * sunDistance);
      const sunZ = snappedTarget.z + coords.direction.z * sunDistance;

      this.sunLight.position.set(sunX, sunY, sunZ);
      this.sunLight.target.position.copy(snappedTarget);
      this.sunLight.target.updateMatrixWorld();
      this.syncDualCascadeLights(targetCenter);

      this.moonLight.position.copy(snappedTarget).addScaledVector(this.moonDirection, 220);
      this.moonLight.target.position.copy(snappedTarget);
      this.moonLight.target.updateMatrixWorld();

      this.sunHelperMesh.position.set(sunX, sunY, sunZ);
      if (!skipShadowDirty) {
        this.markShadowsDirty();
      }
    }
  }

  public setGraphicsQuality(preset: GraphicsQuality): void {
    this.currentGraphicsQuality = preset;
    const presetCfg = GRAPHICS_PRESETS[preset] || GRAPHICS_PRESETS.medium;
    const skyUniforms = this.skyDomeMaterial.uniforms;
    skyUniforms.uCloudOctaves.value = presetCfg.cloudOctaves;
    skyUniforms.uCloudSilverLining.value = presetCfg.cloudSilverLining ? 1.0 : 0.0;
    skyUniforms.uLunarDetail.value = presetCfg.lunarMariaDetail ? 1.0 : 0.0;

    if (preset === 'low') {
      this.sunLight.castShadow = false;
      this.sunNearCascadeLight.castShadow = false;
      this.sunNearCascadeLight.visible = false;
      this.sunFarCascadeLight.castShadow = false;
      this.sunFarCascadeLight.visible = false;
      if (this.sunLight.shadow.map) {
        this.sunLight.shadow.map.dispose();
        this.sunLight.shadow.map = null as any;
      }
      if (this.sunNearCascadeLight.shadow.map) {
        this.sunNearCascadeLight.shadow.map.dispose();
        this.sunNearCascadeLight.shadow.map = null as any;
      }
      if (this.sunFarCascadeLight.shadow.map) {
        this.sunFarCascadeLight.shadow.map.dispose();
        this.sunFarCascadeLight.shadow.map = null as any;
      }
      return;
    }

    this.sunLight.castShadow = true;
    let mapSize = 1024;
    let shadowD = 85;

    if (preset === 'ultra') {
      mapSize = 4096;
      shadowD = 150;
      this.sunLight.shadow.bias = -0.0001;
      this.sunLight.shadow.normalBias = 0.02;
    } else if (preset === 'high') {
      mapSize = 2048;
      shadowD = 90;
      this.sunLight.shadow.bias = -0.0002;
      this.sunLight.shadow.normalBias = 0.025;
    } else {
      mapSize = 1024;
      shadowD = 85;
      this.sunLight.shadow.bias = -0.0004;
      this.sunLight.shadow.normalBias = 0.035;
    }

    this.sunLight.shadow.mapSize.width = mapSize;
    this.sunLight.shadow.mapSize.height = mapSize;
    this.sunLight.shadow.camera.left = -shadowD;
    this.sunLight.shadow.camera.right = shadowD;
    this.sunLight.shadow.camera.top = shadowD;
    this.sunLight.shadow.camera.bottom = -shadowD;
    this.sunLight.shadow.camera.updateProjectionMatrix();

    if (this.sunLight.shadow.map) {
      this.sunLight.shadow.map.dispose();
      this.sunLight.shadow.map = null as any;
    }
    this.sunLight.shadow.needsUpdate = true;
    this.syncDualCascadeLights(this.lastShadowCenter);
  }

  public setShadowsEnabled(enabled: boolean): void {
    if (this.isDualCascadeActive()) {
      this.sunNearCascadeLight.castShadow = enabled;
      this.sunFarCascadeLight.castShadow = enabled;
      this.sunLight.castShadow = false;
    } else {
      this.sunLight.castShadow = enabled;
    }
  }

  public activeAtmospherePreset: GeographicAtmospherePreset = 'tropical_sunny';

  /**
   * Applies one of the 6 Geographic Atmosphere Presets live in-game (Tahap 5.1):
   * 'tropical_sunny', 'coastal_breeze', 'highland_mist', 'archipelago_sunset',
   * 'caldera_serenity', or 'monsoon_rain'.
   */
  public applyAtmospherePreset(
    preset: GeographicAtmospherePreset,
    targetCenter: THREE.Vector3 = this.lastShadowCenter
  ): GeographicAtmosphereConfig {
    const cfg = GEOGRAPHIC_ATMOSPHERE_PRESETS[preset] || GEOGRAPHIC_ATMOSPHERE_PRESETS.tropical_sunny;
    const prevWeather = this.currentWeatherType;
    const nextWeather: WeatherType = cfg.isRain ? 'rain' : (preset === 'highland_mist' ? 'fog' : 'clear');
    this.activeAtmospherePreset = cfg.id;
    this.isWeatherOvercast = cfg.isRain;
    this.currentWeatherType = nextWeather;
    if (this.cloudDensityMode === 'auto') {
      this.targetCloudCoverage =
        preset === 'monsoon_rain'
          ? 0.90
          : preset === 'highland_mist'
          ? 0.62
          : preset === 'archipelago_sunset'
          ? 0.48
          : 0.36;
      this.currentCloudCoverage = this.targetCloudCoverage;
    }
    this.setTime(cfg.hour, this.currentDayOfYear, targetCenter, false);

    // Keep post-rain double rainbow lifecycle consistent across atmosphere preset switches
    if (nextWeather === 'rain' || nextWeather === 'fog') {
      this.postRainRainbowActive = false;
      if (!this.rainbowPreviewEnabled) {
        this.currentRainbowIntensity = 0.0;
      }
    } else if (prevWeather === 'rain' && nextWeather === 'clear') {
      if (isPostRainRainbowEligible(this.currentSolarCoords.altitudeDegrees)) {
        this.postRainRainbowActive = true;
        this.postRainRainbowElapsedSec = 0;
      } else {
        this.postRainRainbowActive = false;
      }
    }
    this.syncRainbowUniforms();

    // Override sky dome uniforms, light colors, and THREE.FogExp2 with preset atmosphere calibration
    const uniforms = this.skyDomeMaterial.uniforms;
    uniforms.uZenithColor.value.setHex(cfg.zenithColor);
    uniforms.uMidSkyColor.value.setHex(cfg.midSkyColor);
    uniforms.uHorizonColor.value.setHex(cfg.horizonColor);
    uniforms.uSunGlowColor.value.setHex(cfg.sunGlowColor);
    uniforms.uSunGlowStrength.value = cfg.sunGlowStrength;

    this.scene.background = new THREE.Color(cfg.horizonColor);
    this.sunLight.color.setHex(cfg.sunColor);
    this.sunLight.intensity = cfg.sunIntensity;
    this.syncDualCascadeLights(targetCenter);
    this.hemiLight.color.setHex(cfg.hemiSkyColor);
    this.hemiLight.groundColor.setHex(cfg.hemiGroundColor);
    this.hemiLight.intensity = cfg.hemiIntensity;
    this.ambientLight.color.setHex(cfg.ambientColor);
    this.ambientLight.intensity = cfg.ambientIntensity;

    this.syncAerialFogWithSkyDome(cfg.fogDensity);

    this.markShadowsDirty();
    return cfg;
  }

  /**
   * Positions up to 4 warm 2700K architectural facade uplights on the nearest Landmarks & Pendopos
   * during night hours (17:45 - 05:45), completely disabled during daylight.
   */
  public updateFacadeUplights(
    landmarks: ReadonlyArray<{ id: string; position: THREE.Vector3; height: number }>,
    cameraPos: THREE.Vector3
  ): number {
    const glow = this.currentNightGlowFactor;
    if (glow <= 0.02 || landmarks.length === 0) {
      for (const fl of this.facadeUplights) {
        fl.intensity = 0;
        fl.visible = false;
      }
      return 0;
    }

    const sorted = landmarks
      .map((lm) => ({
        lm,
        distSq:
          (lm.position.x - cameraPos.x) ** 2 + (lm.position.z - cameraPos.z) ** 2,
      }))
      .sort((a, b) => a.distSq - b.distSq);

    let activeCount = 0;
    for (let i = 0; i < this.facadeUplights.length; i++) {
      const fl = this.facadeUplights[i];
      if (i < sorted.length && sorted[i].distSq <= 260 * 260) {
        const lm = sorted[i].lm;
        fl.position.set(lm.position.x, lm.position.y + Math.min(4.2, lm.height * 0.45), lm.position.z + 2.5);
        fl.intensity = Number((glow * 2.2).toFixed(2));
        fl.visible = true;
        activeCount++;
      } else {
        fl.intensity = 0;
        fl.visible = false;
      }
    }
    return activeCount;
  }

  public dispose(): void {
    this.scene.remove(this.sunLight);
    this.scene.remove(this.sunLight.target);
    this.scene.remove(this.sunNearCascadeLight);
    this.scene.remove(this.sunNearCascadeLight.target);
    this.scene.remove(this.sunFarCascadeLight);
    this.scene.remove(this.sunFarCascadeLight.target);
    this.scene.remove(this.moonLight);
    this.scene.remove(this.moonLight.target);
    this.scene.remove(this.sunHelperMesh);
    this.scene.remove(this.ambientLight);
    this.scene.remove(this.hemiLight);
    if (this.skyDome) {
      this.scene.remove(this.skyDome);
      this.skyDome.geometry.dispose();
      this.skyDomeMaterial.dispose();
    }

    if (this.sunLight.shadow.map) {
      this.sunLight.shadow.map.dispose();
    }
    if (this.sunNearCascadeLight.shadow.map) {
      this.sunNearCascadeLight.shadow.map.dispose();
    }
    if (this.sunFarCascadeLight.shadow.map) {
      this.sunFarCascadeLight.shadow.map.dispose();
    }
    if (this.envMapRenderTarget) {
      this.envMapRenderTarget.dispose();
      this.envMapRenderTarget = null;
    }
    for (const target of this.pmremPhaseTargets.values()) {
      target.dispose();
    }
    this.pmremPhaseTargets.clear();
    if (this.pmremGenerator) {
      this.pmremGenerator.dispose();
      this.pmremGenerator = null;
    }
    this.sunHelperMesh.geometry.dispose();
    (this.sunHelperMesh.material as THREE.Material).dispose();

    if (this.starPoints) {
      this.scene.remove(this.starPoints);
      this.starPoints.geometry.dispose();
      (this.starPoints.material as THREE.Material).dispose();
      this.starPoints = null;
    }

    for (const pl of this.streetPointLights) {
      this.scene.remove(pl);
    }
    this.streetPointLights = [];
    for (const fl of this.facadeUplights) {
      this.scene.remove(fl);
    }
    this.facadeUplights = [];
    this.attachedRoadManager = null;
  }

  public static evaluateSkyLightingViaWasm(
    hourWib: number,
    isFoggyOrRainy: boolean = false,
    exposureBiasEv: number = 0.0,
    starCount: number = 128
  ): {
    zenithRgb: [number, number, number];
    horizonRgb: [number, number, number];
    sunIntensity: number;
    hemiIntensity: number;
    starVisibility: number;
    windowGlowFactor: number;
    starsYMin: number;
  } | null {
    const inst = WasmCoreBridge.getShared();
    if (!inst || typeof inst.exports.sky_light_eval !== 'function') {
      return null;
    }
    const ex = inst.exports;
    ex.sky_light_eval(hourWib, isFoggyOrRainy ? 1 : 0, exposureBiasEv);
    const zen = inst.f32View(ex.sky_light_zenith_ptr(), 3);
    const hor = inst.f32View(ex.sky_light_horizon_ptr(), 3);
    const sc = ex.sky_light_build_stars(starCount, 1200, 42);
    const sy = inst.f32View(ex.sky_light_star_y_ptr(), sc);
    let minY = 1e9;
    for (let i = 0; i < sc; i++) {
      if (sy[i] < minY) minY = sy[i];
    }
    return {
      zenithRgb: [zen[0], zen[1], zen[2]],
      horizonRgb: [hor[0], hor[1], hor[2]],
      sunIntensity: ex.sky_light_sun_intensity(),
      hemiIntensity: ex.sky_light_hemi_intensity(),
      starVisibility: ex.sky_light_star_vis(),
      windowGlowFactor: ex.sky_light_window_glow(),
      starsYMin: sc > 0 ? minY : 0,
    };
  }
}
