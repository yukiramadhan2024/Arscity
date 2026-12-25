import { describe, it, expect, beforeEach, vi } from 'vitest';
import * as THREE from 'three';
import * as fs from 'fs';
import * as path from 'path';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

vi.mock('zustand', async () => {
  const actual = await vi.importActual<typeof import('zustand')>('zustand');
  return {
    ...actual,
    create: (fnOrApi?: any) => {
      if (typeof fnOrApi === 'function') {
        const api = actual.createStore(fnOrApi);
        (api as any).getServerState = api.getState;
        return actual.create(api);
      }
      if (fnOrApi) {
        fnOrApi.getServerState = fnOrApi.getState;
      }
      return actual.create(fnOrApi);
    },
  };
});
import {
  LightingSystem,
  SKY_DOME_FRAGMENT_SHADER,
  SKY_CLOUD_DENSITY_GLSL,
  computeTrueSolarDirection,
  computeLunarPhase,
  computeLunarState,
  computeSunDiscVisibility,
  computeTargetCloudCoverage,
  isPostRainRainbowEligible,
  type CloudDensityMode,
} from '../src/core/engine/LightingSystem';
import { GRAPHICS_PRESETS, type GraphicsQuality } from '../src/core/engine/GraphicsPresets';
import { calculateSolarPosition, SOLAR_SEASONS } from '../src/core/math/SolarPosition';
import { WeatherSystem } from '../src/world/WeatherSystem';
import { useUIStore } from '../src/ui/state/useUIStore';
import { PhotoModeOverlay } from '../src/ui/components/PhotoModeOverlay';

const UNICODE_EMOJI_REGEX = /[\u{1F300}-\u{1FAFF}\u{2600}-\u{26FF}\u{2700}-\u{27BF}]/u;

describe('v8.6 Living Sky Dome — GPU Procedural Clouds, Sun & Moon Discs, Post-Rain Double Rainbow', () => {
  let scene: THREE.Scene;

  beforeEach(() => {
    scene = new THREE.Scene();
  });

  describe('1. SkyDome Shader Architecture & Zero Extra Draw Calls', () => {
    it('embeds GPU clouds, sun/moon discs, lunar phase, and double rainbow inside single SkyDome ShaderMaterial', () => {
      const lighting = new LightingSystem(scene);
      const uniforms = lighting.getSkyDomeUniforms();

      expect(lighting.skyDome).toBeInstanceOf(THREE.Mesh);
      expect(lighting.skyDome.renderOrder).toBe(-1000);
      expect(lighting.skyDome.frustumCulled).toBe(false);
      expect(lighting.sunHelperMesh.visible).toBe(false);

      // Required shader uniforms exist
      const expectedUniforms = [
        'uZenithColor',
        'uMidSkyColor',
        'uHorizonColor',
        'uSunGlowColor',
        'uSunDirection',
        'uCloudTime',
        'uCloudCoverage',
        'uCloudOctaves',
        'uCloudSilverLining',
        'uWindDir',
        'uDayFactor',
        'uGoldenFactor',
        'uNightFactor',
        'uOvercastFactor',
        'uSunDiscVisibility',
        'uMoonDirection',
        'uMoonPhase',
        'uMoonVisibility',
        'uLunarDetail',
        'uRainbowIntensity',
        'uRainbowAxis',
      ];
      for (const key of expectedUniforms) {
        expect(uniforms[key], `missing SkyDome uniform ${key}`).toBeDefined();
      }

      // Fragment shader preserves tone mapping / color space chunks & key optical layers
      expect(SKY_DOME_FRAGMENT_SHADER).toContain('#include <tonemapping_fragment>');
      expect(SKY_DOME_FRAGMENT_SHADER).toContain('#include <colorspace_fragment>');
      expect(SKY_CLOUD_DENSITY_GLSL).toContain('SKY_FBM_ROT');
      expect(SKY_DOME_FRAGMENT_SHADER).toContain('skyRainbowSpectrum');
      expect(SKY_DOME_FRAGMENT_SHADER).toContain('uMoonPhase');
      expect(SKY_DOME_FRAGMENT_SHADER).toContain('uCloudSilverLining');

      // Only 1 SkyDome mesh in scene (0 extra cloud/rainbow/moon meshes)
      const skyMeshes = scene.children.filter((c) => c.name === 'AtmosphericSkyDome');
      expect(skyMeshes.length).toBe(1);

      lighting.dispose();
    });
  });

  describe('2. Graphics Preset Octave & Detail Scaling (low / medium / high / ultra)', () => {
    it('defines exact preset tiers in GRAPHICS_PRESETS and pushes uniforms cleanly including low preset', () => {
      expect(GRAPHICS_PRESETS.low.cloudOctaves).toBe(2);
      expect(GRAPHICS_PRESETS.low.cloudSilverLining).toBe(false);
      expect(GRAPHICS_PRESETS.low.lunarMariaDetail).toBe(false);

      expect(GRAPHICS_PRESETS.medium.cloudOctaves).toBe(3);
      expect(GRAPHICS_PRESETS.medium.cloudSilverLining).toBe(false);
      expect(GRAPHICS_PRESETS.medium.lunarMariaDetail).toBe(false);

      expect(GRAPHICS_PRESETS.high.cloudOctaves).toBe(5);
      expect(GRAPHICS_PRESETS.high.cloudSilverLining).toBe(true);
      expect(GRAPHICS_PRESETS.high.lunarMariaDetail).toBe(true);

      expect(GRAPHICS_PRESETS.ultra.cloudOctaves).toBe(5);
      expect(GRAPHICS_PRESETS.ultra.cloudSilverLining).toBe(true);
      expect(GRAPHICS_PRESETS.ultra.lunarMariaDetail).toBe(true);

      const lighting = new LightingSystem(scene);
      const u = lighting.getSkyDomeUniforms();

      const tiers: GraphicsQuality[] = ['low', 'medium', 'high', 'ultra'];
      for (const tier of tiers) {
        lighting.setGraphicsQuality(tier);
        const cfg = GRAPHICS_PRESETS[tier];
        expect(u.uCloudOctaves.value).toBe(cfg.cloudOctaves);
        expect(u.uCloudSilverLining.value).toBe(cfg.cloudSilverLining ? 1.0 : 0.0);
        expect(u.uLunarDetail.value).toBe(cfg.lunarMariaDetail ? 1.0 : 0.0);
      }

      // Transition ultra -> low still updates uniforms despite early shadow return
      lighting.setGraphicsQuality('ultra');
      expect(u.uCloudOctaves.value).toBe(5);
      lighting.setGraphicsQuality('low');
      expect(u.uCloudOctaves.value).toBe(2);
      expect(u.uCloudSilverLining.value).toBe(0.0);
      expect(u.uLunarDetail.value).toBe(0.0);

      lighting.dispose();
    });
  });

  describe('3. Sun & Moon Astronomical Visibility and Automatic Lunar Phase', () => {
    it('computes accurate Sun visibility (05:30-18:15) and unclamped solar direction', () => {
      const midday = calculateSolarPosition(12.0, 172);
      const midnight = calculateSolarPosition(0.0, 172);

      const sunDay = computeTrueSolarDirection(midday);
      const sunNight = computeTrueSolarDirection(midnight);
      expect(sunDay.y).toBeGreaterThan(0.7);
      expect(sunNight.y).toBeLessThan(-0.7);

      expect(computeSunDiscVisibility(10.5, calculateSolarPosition(10.5, 172))).toBe(1.0);
      expect(computeSunDiscVisibility(16.75, calculateSolarPosition(16.75, 172))).toBe(1.0);
      expect(computeSunDiscVisibility(21.0, calculateSolarPosition(21.0, 172))).toBe(0.0);
      expect(computeSunDiscVisibility(2.0, calculateSolarPosition(2.0, 172))).toBe(0.0);
    });

    it('sweeps automatic lunar phases (new / crescent / quarter / gibbous / full) across dayOfYear and places Moon on opposite nocturnal arc', () => {
      const seenPhases = new Set<string>();
      for (let d = 1; d <= 35; d++) {
        const res = computeLunarPhase(d);
        expect(res.phase).toBeGreaterThanOrEqual(0);
        expect(res.phase).toBeLessThan(1);
        expect(res.illumination).toBeGreaterThanOrEqual(0);
        expect(res.illumination).toBeLessThanOrEqual(1);
        seenPhases.add(res.phaseName);
      }
      expect(seenPhases.has('new')).toBe(true);
      expect(seenPhases.has('crescent')).toBe(true);
      expect(seenPhases.has('quarter')).toBe(true);
      expect(seenPhases.has('gibbous')).toBe(true);
      expect(seenPhases.has('full')).toBe(true);

      // Distinct lunar phases across Arscity solar seasons
      const mar = computeLunarPhase(SOLAR_SEASONS.equinox_mar.dayOfYear);
      const jun = computeLunarPhase(SOLAR_SEASONS.solstice_jun.dayOfYear);
      const dec = computeLunarPhase(SOLAR_SEASONS.solstice_dec.dayOfYear);
      expect(mar.phase).not.toBeCloseTo(jun.phase, 2);
      expect(jun.phase).not.toBeCloseTo(dec.phase, 2);

      // Moon visibility window (18:00-06:00) and opposite nocturnal arc
      const coordsNight = calculateSolarPosition(21.5, 172);
      const trueSunNight = computeTrueSolarDirection(coordsNight);
      const lunarNight = computeLunarState(21.5, 172, coordsNight);
      expect(lunarNight.visibility).toBeGreaterThan(0.95);
      expect(lunarNight.direction.y).toBeGreaterThan(0.5);
      expect(lunarNight.direction.dot(trueSunNight)).toBeLessThan(-0.95);

      const coordsDay = calculateSolarPosition(12.0, 172);
      const lunarDay = computeLunarState(12.0, 172, coordsDay);
      expect(lunarDay.visibility).toBe(0);

      // Verify LightingSystem pushes moon uniforms properly
      const lighting = new LightingSystem(scene);
      const u = lighting.getSkyDomeUniforms();
      lighting.setTime(21.5, 80);
      expect(u.uMoonVisibility.value).toBeGreaterThan(0.9);
      expect(u.uMoonPhase.value).toBeCloseTo(mar.phase, 4);
      expect(u.uSunDiscVisibility.value).toBe(0);

      lighting.setTime(11.0, 172);
      expect(u.uMoonVisibility.value).toBe(0);
      expect(u.uSunDiscVisibility.value).toBe(1.0);
      expect(u.uGoldenFactor.value).toBe(0);
      expect(u.uNightFactor.value).toBe(0);
      expect(u.uDayFactor.value).toBe(1.0);

      // Verify sunrise & golden-hour cloud lighting factors vs night
      lighting.setTime(6.75, 172);
      expect(u.uGoldenFactor.value).toBeGreaterThan(0.85);
      lighting.setTime(16.75, 172);
      expect(u.uGoldenFactor.value).toBeGreaterThan(0.85);
      expect(u.uNightFactor.value).toBe(0);
      lighting.setTime(21.5, 172);
      expect(u.uNightFactor.value).toBe(1.0);
      expect(u.uGoldenFactor.value).toBe(0);
      expect(u.uDayFactor.value).toBe(0);

      lighting.dispose();
    });
  });

  describe('4. Cloud Density Override, Wind Drift, & Star Occlusion Behind Dense Clouds', () => {
    it('supports manual CloudDensityMode overrides vs automatic weather-driven coverage with smooth lerping', () => {
      expect(computeTargetCloudCoverage('clear', 'rain')).toBeLessThan(0.35);
      expect(computeTargetCloudCoverage('cloudy', 'clear')).toBeGreaterThan(0.45);
      expect(computeTargetCloudCoverage('overcast', 'clear')).toBeGreaterThan(0.8);
      expect(computeTargetCloudCoverage('auto', 'clear')).toBeCloseTo(0.36, 2);
      expect(computeTargetCloudCoverage('auto', 'overcast')).toBeGreaterThan(0.7);
      expect(computeTargetCloudCoverage('auto', 'rain')).toBeGreaterThanOrEqual(0.88);

      const lighting = new LightingSystem(scene);
      const u = lighting.getSkyDomeUniforms();

      // Smooth lerp when changing weather in auto mode
      lighting.setWeatherState('clear', true);
      const clearCov = lighting.currentCloudCoverage;
      lighting.setWeatherState('rain', false);
      expect(lighting.targetCloudCoverage).toBeGreaterThan(0.85);
      lighting.updateSky(0.5, 2.25, 0.5);
      expect(lighting.currentCloudCoverage).toBeGreaterThan(clearCov);
      expect(lighting.currentCloudCoverage).toBeLessThan(lighting.targetCloudCoverage);
      for (let i = 0; i < 12; i++) lighting.updateSky(0.5, 2.25, 1.0);
      expect(lighting.currentCloudCoverage).toBeCloseTo(lighting.targetCloudCoverage, 2);

      // Manual override takes priority over weather
      lighting.setCloudDensityMode('clear', true);
      expect(u.uCloudCoverage.value).toBeLessThan(0.3);
      lighting.setCloudDensityMode('overcast', true);
      expect(u.uCloudCoverage.value).toBeGreaterThan(0.85);

      // Wind-driven drift scales with WeatherSystem.getWindStrength()
      const t0 = u.uCloudTime.value as number;
      lighting.updateSky(1.0, 0.85, 0);
      const calmDelta = (u.uCloudTime.value as number) - t0;
      const t1 = u.uCloudTime.value as number;
      lighting.updateSky(1.0, 2.25, 1.0);
      const stormDelta = (u.uCloudTime.value as number) - t1;
      expect(stormDelta).toBeGreaterThan(calmDelta * 1.6);

      lighting.dispose();
    });

    it('preserves full star clarity on clear nights while occluding stars behind dense overcast/rain clouds', () => {
      const lighting = new LightingSystem(scene);
      const starMat = lighting.starPoints!.material as THREE.PointsMaterial;

      // Clear night: exact 0.95 star opacity preserved, GPU shader hook attached
      lighting.setWeatherState('clear', true);
      lighting.setCloudDensityMode('auto', true);
      lighting.setTime(22.0, 172);
      expect(lighting.starPoints!.visible).toBe(true);
      expect(starMat.opacity).toBeCloseTo(0.95, 4);
      expect(typeof starMat.onBeforeCompile).toBe('function');

      // Dense monsoon rain cloud deck: stars sharply occluded so they never shine through opaque clouds
      lighting.setWeatherState('rain', true);
      expect(starMat.opacity).toBeLessThan(0.12);

      // Manual overcast override at night also occludes stars
      lighting.setWeatherState('clear', true);
      lighting.setCloudDensityMode('overcast', true);
      expect(starMat.opacity).toBeLessThan(0.15);

      // 144 FPS smooth lerp convergence test: star opacity MUST occlude continuously even with tiny per-frame dt
      lighting.setCloudDensityMode('auto', true);
      lighting.setWeatherState('clear', true);
      expect(starMat.opacity).toBeCloseTo(0.95, 4);
      lighting.setWeatherState('rain', false);
      for (let i = 0; i < 720; i++) {
        lighting.updateSky(1 / 144, 2.25, 1.0);
      }
      expect(lighting.currentCloudCoverage).toBeGreaterThan(0.88);
      expect(starMat.opacity).toBeLessThan(0.12);

      // And smoothly recovers to full 0.95 clarity at 144 FPS when clearing back up
      lighting.setWeatherState('clear', false);
      for (let i = 0; i < 720; i++) {
        lighting.updateSky(1 / 144, 0.85, 0.0);
      }
      expect(lighting.currentCloudCoverage).toBeLessThan(0.40);
      expect(starMat.opacity).toBeCloseTo(0.95, 4);

      lighting.dispose();
    });

    it('keeps uOvercastFactor consistent between immediate setCloudDensityMode and per-frame updateSky', () => {
      const lighting = new LightingSystem(scene);
      const u = lighting.getSkyDomeUniforms();
      lighting.setWeatherState('clear', true);
      lighting.setCloudDensityMode('cloudy', true);
      const immediateFactor = u.uOvercastFactor.value as number;
      lighting.updateSky(1 / 60, 0.85, 0);
      expect(u.uOvercastFactor.value).toBeCloseTo(immediateFactor, 4);
      lighting.dispose();
    });
  });

  describe('5. Post-Rain Thin Double Rainbow Auto-Trigger (~60s Fade-Out) & Manual Preview', () => {
    it('checks exact 5 deg - 52 deg solar elevation eligibility boundary', () => {
      expect(isPostRainRainbowEligible(4.9)).toBe(false);
      expect(isPostRainRainbowEligible(5.0)).toBe(true);
      expect(isPostRainRainbowEligible(28.0)).toBe(true);
      expect(isPostRainRainbowEligible(52.0)).toBe(true);
      expect(isPostRainRainbowEligible(52.1)).toBe(false);
      expect(isPostRainRainbowEligible(-15.0)).toBe(false);
    });

    it('auto-triggers on rain -> clear at eligible sun elevation, aligns axis with -sunDir, and fades out over ~60s', () => {
      const lighting = new LightingSystem(scene);
      const ws = new WeatherSystem(scene);
      const u = lighting.getSkyDomeUniforms();

      // 15:40 WIB Yogyakarta: low-to-medium afternoon sun (~25-32 deg)
      lighting.setTime(15.65, 172);
      expect(isPostRainRainbowEligible(lighting.currentSolarCoords.altitudeDegrees)).toBe(true);

      ws.setWeather('rain', { immediate: true });
      lighting.setWeatherState('rain', true);
      expect(lighting.postRainRainbowActive).toBe(false);
      expect(u.uRainbowIntensity.value).toBe(0);

      // Transition rain -> clear triggers post-rain rainbow
      ws.setWeather('clear');
      lighting.setWeatherState('clear', false);
      expect(lighting.postRainRainbowActive).toBe(true);

      // Fade-in over ~4.5s
      for (let i = 0; i < 9; i++) {
        ws.update(0.5, new THREE.Vector3());
        lighting.updateSky(0.5, ws.getWindStrength(), ws.getWetnessFactor());
      }
      const peakIntensity = u.uRainbowIntensity.value as number;
      expect(peakIntensity).toBeGreaterThan(0.65);

      // Verify rainbow axis strictly equals anti-solar vector (-trueSunDir)
      const trueSun = computeTrueSolarDirection(lighting.currentSolarCoords);
      const rbAxis = u.uRainbowAxis.value as THREE.Vector3;
      expect(rbAxis.dot(trueSun)).toBeCloseTo(-1.0, 4);

      // Mid fade-out (~35s elapsed): gently fading lower than peak
      for (let i = 0; i < 31; i++) {
        ws.update(1.0, new THREE.Vector3());
        lighting.updateSky(1.0, ws.getWindStrength(), ws.getWetnessFactor());
      }
      const midIntensity = u.uRainbowIntensity.value as number;
      expect(midIntensity).toBeGreaterThan(0.05);
      expect(midIntensity).toBeLessThan(peakIntensity);

      // Full ~60s fade-out complete: decays smoothly back to 0
      for (let i = 0; i < 35; i++) {
        ws.update(1.0, new THREE.Vector3());
        lighting.updateSky(1.0, ws.getWindStrength(), ws.getWetnessFactor());
      }
      expect(lighting.postRainRainbowActive).toBe(false);
      expect(u.uRainbowIntensity.value).toBeLessThan(0.01);

      ws.dispose();
      lighting.dispose();
    });

    it('does NOT auto-trigger post-rain rainbow at night or overhead high noon, and supports manual preview toggle', () => {
      const lighting = new LightingSystem(scene);
      const u = lighting.getSkyDomeUniforms();

      // Night (21:00): sun < 5 deg -> must NOT auto-trigger
      lighting.setTime(21.0, 172);
      lighting.setWeatherState('rain', true);
      lighting.setWeatherState('clear', false);
      expect(lighting.postRainRainbowActive).toBe(false);
      lighting.updateSky(2.0, 0.85, 0.5);
      expect(u.uRainbowIntensity.value).toBe(0);

      // High noon (11:45 WIB, June solstice ~58 deg > 52 deg) -> must NOT auto-trigger
      lighting.setTime(11.75, 172);
      expect(lighting.currentSolarCoords.altitudeDegrees).toBeGreaterThan(52);
      lighting.setWeatherState('rain', true);
      lighting.setWeatherState('clear', false);
      expect(lighting.postRainRainbowActive).toBe(false);

      // Manual Pelangi preview at daytime shows cleanly with safe horizon-visible axis
      lighting.setRainbowPreview(true, true);
      expect(u.uRainbowIntensity.value).toBeGreaterThan(0.85);
      expect((u.uRainbowAxis.value as THREE.Vector3).y).toBeGreaterThanOrEqual(-0.27);

      // Manual Pelangi preview stays safely off at night (0 artifact in night sky)
      lighting.setTime(22.0, 172);
      expect(u.uRainbowIntensity.value).toBe(0);

      // Toggling preview off clears intensity cleanly
      lighting.setTime(16.0, 172);
      lighting.setRainbowPreview(false, true);
      expect(u.uRainbowIntensity.value).toBe(0);

      // Manual Pelangi preview transitions smoothly across medium-to-high sun angles with zero elevation pop
      lighting.setRainbowPreview(true, true);
      lighting.setTime(14.5, 172);
      const yA = (u.uRainbowAxis.value as THREE.Vector3).y;
      lighting.setTime(14.6, 172);
      const yB = (u.uRainbowAxis.value as THREE.Vector3).y;
      expect(Math.abs(yA - yB)).toBeLessThan(0.05);
      expect(yA).toBeGreaterThanOrEqual(-0.265);
      expect(yB).toBeGreaterThanOrEqual(-0.265);

      // applyAtmospherePreset('monsoon_rain') cancels active post-rain rainbow; monsoon_rain -> archipelago_sunset triggers it
      lighting.setRainbowPreview(false, true);
      lighting.setTime(15.65, 172);
      lighting.setWeatherState('rain', true);
      lighting.setWeatherState('clear', false);
      lighting.updateSky(1.5, 0.85, 0.5);
      expect(lighting.postRainRainbowActive).toBe(true);

      lighting.applyAtmospherePreset('monsoon_rain');
      expect(lighting.postRainRainbowActive).toBe(false);
      expect(u.uRainbowIntensity.value).toBe(0);

      lighting.applyAtmospherePreset('archipelago_sunset');
      expect(lighting.postRainRainbowActive).toBe(true);
      lighting.updateSky(2.5, 0.85, 0.5);
      expect(u.uRainbowIntensity.value).toBeGreaterThan(0.35);

      lighting.dispose();
    });
  });

  describe('6. UI Store, TopHeader Weather Popover, PhotoModeOverlay & Zero-Emoji Compliance', () => {
    it('manages cloudDensityMode & rainbowPreview cleanly in useUIStore', () => {
      const modes: CloudDensityMode[] = ['auto', 'clear', 'cloudy', 'overcast'];
      for (const m of modes) {
        useUIStore.getState().setCloudDensityMode(m);
        expect(useUIStore.getState().cloudDensityMode).toBe(m);
      }
      useUIStore.getState().setCloudDensityMode('auto');

      useUIStore.getState().setRainbowPreview(false);
      expect(useUIStore.getState().rainbowPreview).toBe(false);
      useUIStore.getState().toggleRainbowPreview();
      expect(useUIStore.getState().rainbowPreview).toBe(true);
      useUIStore.getState().toggleRainbowPreview();
      expect(useUIStore.getState().rainbowPreview).toBe(false);
    });

    it('renders Kerapatan Awan & Pelangi controls in TopHeader and PhotoModeOverlay with 0 Unicode emojis', () => {
      const topHeaderSrc = fs.readFileSync(
        path.resolve(__dirname, '../src/ui/components/TopHeader.tsx'),
        'utf-8'
      );
      const photoOverlaySrc = fs.readFileSync(
        path.resolve(__dirname, '../src/ui/components/PhotoModeOverlay.tsx'),
        'utf-8'
      );
      const lightingSrc = fs.readFileSync(
        path.resolve(__dirname, '../src/core/engine/LightingSystem.ts'),
        'utf-8'
      );
      const presetsSrc = fs.readFileSync(
        path.resolve(__dirname, '../src/core/engine/GraphicsPresets.ts'),
        'utf-8'
      );
      const storeSrc = fs.readFileSync(
        path.resolve(__dirname, '../src/ui/state/useUIStore.ts'),
        'utf-8'
      );

      // TopHeader weather popover has Kerapatan Awan, Pelangi & arscity-hud-panel high-contrast class
      expect(topHeaderSrc).toContain('Kerapatan Awan');
      expect(topHeaderSrc).toContain('Otomatis');
      expect(topHeaderSrc).toContain('Mendung');
      expect(topHeaderSrc).toContain('Pelangi');
      expect(topHeaderSrc).toContain('Rainbow');
      expect(topHeaderSrc).toContain('Cuaca & Langit');
      expect(topHeaderSrc).toContain('aria-label="Tutup Menu Cuaca"');
      // Verify Weather popover uses arscity-hud-panel so Seal Blue text stays crisp during daytime light theme
      const weatherPopoverIdx = topHeaderSrc.indexOf('Quick 3-Choice Weather Popover');
      expect(weatherPopoverIdx).toBeGreaterThan(-1);
      expect(topHeaderSrc.slice(weatherPopoverIdx, weatherPopoverIdx + 400)).toContain('arscity-hud-panel');

      // PhotoModeOverlay SSR renders Awan options & Pelangi toggle
      useUIStore.setState({ isPhotoMode: true, cloudDensityMode: 'cloudy', rainbowPreview: true });
      const html = renderToStaticMarkup(React.createElement(PhotoModeOverlay));
      expect(html).toContain('Otomatis');
      expect(html).toContain('Cerah');
      expect(html).toContain('Berawan');
      expect(html).toContain('Mendung');
      expect(html).toContain('Pelangi');
      useUIStore.setState({ isPhotoMode: false, cloudDensityMode: 'auto', rainbowPreview: false });

      const weatherSrc = fs.readFileSync(
        path.resolve(__dirname, '../src/world/WeatherSystem.ts'),
        'utf-8'
      );

      // Strictly 0 Unicode emojis across all touched source files
      expect(UNICODE_EMOJI_REGEX.test(topHeaderSrc)).toBe(false);
      expect(UNICODE_EMOJI_REGEX.test(photoOverlaySrc)).toBe(false);
      expect(UNICODE_EMOJI_REGEX.test(lightingSrc)).toBe(false);
      expect(UNICODE_EMOJI_REGEX.test(presetsSrc)).toBe(false);
      expect(UNICODE_EMOJI_REGEX.test(storeSrc)).toBe(false);
      expect(UNICODE_EMOJI_REGEX.test(weatherSrc)).toBe(false);
    });
  });

  describe('7. Monsoon Rain Streak Sprite Texture, Headless Safety & Clean GPU Disposal', () => {
    it('handles headless Node environment safely and configures atmospheric rain PointsMaterial properties', () => {
      const origDocument = (globalThis as any).document;
      try {
        delete (globalThis as any).document;
        expect(WeatherSystem.createRainStreakTexture()).toBeNull();

        const ws = new WeatherSystem(scene);
        ws.setWeather('rain', { immediate: true });

        const mat = ws.getRainMaterial();
        expect(mat).toBeInstanceOf(THREE.PointsMaterial);
        expect(mat!.color.getHex()).toBe(0xdbe7f2);
        expect(mat!.size).toBeCloseTo(1.35, 4);
        expect(mat!.opacity).toBeCloseTo(0.42, 4);
        expect(mat!.transparent).toBe(true);
        expect(mat!.alphaTest).toBeCloseTo(0.015, 4);
        expect(mat!.depthWrite).toBe(false);
        expect(mat!.sizeAttenuation).toBe(true);
        expect(mat!.map).toBeNull();
        expect(ws.getRainTexture()).toBeNull();

        ws.setGraphicsQuality('ultra');
        expect(ws.getRainCount()).toBe(25000);
        expect(ws.getRainMaterial()).toBeInstanceOf(THREE.PointsMaterial);

        ws.dispose();
        ws.dispose(); // idempotent double-dispose
        expect(ws.getRainMaterial()).toBeNull();
      } finally {
        if (origDocument !== undefined) {
          (globalThis as any).document = origDocument;
        }
      }
    });

    it('paints feathered 32x64 rain streak CanvasTexture, binds as map, and disposes cleanly on quality rebuild and dispose()', () => {
      const origDocument = (globalThis as any).document;
      const createdCanvases: Array<{ width: number; height: number }> = [];
      const gradientStops: Array<Array<{ offset: number; color: string }>> = [];
      const gradientLines: Array<{ x0: number; y0: number; x1: number; y1: number }> = [];
      const strokeWidths: number[] = [];

      const createMockCanvas = (withContext: boolean) => {
        const canvas: any = {
          width: 0,
          height: 0,
          getContext: (type: string) => {
            if (!withContext || type !== '2d') return null;
            const ctx: any = {
              lineCap: 'butt',
              lineWidth: 1,
              strokeStyle: '',
              clearRect: vi.fn(),
              beginPath: vi.fn(),
              moveTo: vi.fn(),
              lineTo: vi.fn(),
              stroke: vi.fn(() => {
                strokeWidths.push(ctx.lineWidth);
              }),
              createLinearGradient: vi.fn((x0: number, y0: number, x1: number, y1: number) => {
                gradientLines.push({ x0, y0, x1, y1 });
                const stops: Array<{ offset: number; color: string }> = [];
                gradientStops.push(stops);
                return {
                  addColorStop: vi.fn((offset: number, color: string) => {
                    stops.push({ offset, color });
                  }),
                };
              }),
            };
            return ctx;
          },
        };
        createdCanvases.push(canvas);
        return canvas;
      };

      try {
        // Guard: document present but 2D context unavailable returns null cleanly
        (globalThis as any).document = {
          createElement: vi.fn(() => createMockCanvas(false)),
        };
        expect(WeatherSystem.createRainStreakTexture()).toBeNull();

        // Normal browser DOM path
        createdCanvases.length = 0;
        gradientStops.length = 0;
        gradientLines.length = 0;
        strokeWidths.length = 0;
        (globalThis as any).document = {
          createElement: vi.fn(() => createMockCanvas(true)),
        };

        const ws = new WeatherSystem(scene);
        ws.setWeather('rain', { immediate: true });

        const firstTex = ws.getRainTexture();
        const firstMat = ws.getRainMaterial();
        expect(firstTex).toBeInstanceOf(THREE.CanvasTexture);
        expect(firstMat).toBeInstanceOf(THREE.PointsMaterial);
        expect(firstMat!.map).toBe(firstTex);
        expect(firstTex!.wrapS).toBe(THREE.ClampToEdgeWrapping);
        expect(firstTex!.wrapT).toBe(THREE.ClampToEdgeWrapping);
        expect(firstTex!.generateMipmaps).toBe(false);
        expect(firstTex!.minFilter).toBe(THREE.LinearFilter);

        // 32x64 sprite canvas with slight wind slant and feathered alpha = 0 top/bottom taper
        expect(createdCanvases[0].width).toBe(32);
        expect(createdCanvases[0].height).toBe(64);
        expect(strokeWidths.length).toBeGreaterThanOrEqual(2);
        expect(gradientLines.length).toBeGreaterThanOrEqual(2);
        for (const line of gradientLines) {
          expect(line.x0).not.toBe(line.x1); // wind-slanted streak
          expect(line.y0).toBeGreaterThan(0); // transparent top margin
          expect(line.y1).toBeLessThan(64); // transparent bottom margin
        }
        for (const stops of gradientStops) {
          expect(stops[0].offset).toBe(0.0);
          expect(stops[0].color).toMatch(/,\s*0(\.0)?\)$/);
          const endStop = stops[stops.length - 1];
          expect(endStop.offset).toBe(1.0);
          expect(endStop.color).toMatch(/,\s*0(\.0)?\)$/);
        }

        // setGraphicsQuality() rebuild disposes previous texture & material cleanly
        const firstTexDispose = vi.spyOn(firstTex!, 'dispose');
        const firstMatDispose = vi.spyOn(firstMat!, 'dispose');

        ws.setGraphicsQuality('ultra');
        expect(firstTexDispose).toHaveBeenCalledTimes(1);
        expect(firstMatDispose).toHaveBeenCalledTimes(1);

        const rebuiltTex = ws.getRainTexture();
        const rebuiltMat = ws.getRainMaterial();
        expect(rebuiltTex).toBeInstanceOf(THREE.CanvasTexture);
        expect(rebuiltTex).not.toBe(firstTex);
        expect(rebuiltMat!.map).toBe(rebuiltTex);

        // Switching quality while rain is hidden disposes existing GPU resources without rebuilding
        ws.setWeather('clear', { immediate: true });
        const rebuiltTexDispose = vi.spyOn(rebuiltTex!, 'dispose');
        const rebuiltMatDispose = vi.spyOn(rebuiltMat!, 'dispose');
        ws.setGraphicsQuality('low');
        expect(rebuiltTexDispose).toHaveBeenCalledTimes(1);
        expect(rebuiltMatDispose).toHaveBeenCalledTimes(1);
        expect(ws.getRainTexture()).toBeNull();
        expect(ws.getRainMaterial()).toBeNull();

        // Re-enable rain and verify dispose() cleans up active texture & material idempotently
        ws.setWeather('rain', { immediate: true });
        const finalTex = ws.getRainTexture()!;
        const finalMat = ws.getRainMaterial()!;
        const finalTexDispose = vi.spyOn(finalTex, 'dispose');
        const finalMatDispose = vi.spyOn(finalMat, 'dispose');

        ws.dispose();
        ws.dispose();
        expect(finalTexDispose).toHaveBeenCalledTimes(1);
        expect(finalMatDispose).toHaveBeenCalledTimes(1);
        expect(ws.getRainTexture()).toBeNull();
        expect(ws.getRainMaterial()).toBeNull();
      } finally {
        if (origDocument === undefined) {
          delete (globalThis as any).document;
        } else {
          (globalThis as any).document = origDocument;
        }
      }
    });
  });
});
