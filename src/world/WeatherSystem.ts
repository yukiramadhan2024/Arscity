import * as THREE from 'three';
import { MaterialLibrary } from '../materials/MaterialLibrary';
import { RoadPropPlacer } from '../roads/RoadPropPlacer';
import { GraphicsQuality, GRAPHICS_PRESETS } from '../core/engine/GraphicsPresets';

import { proceduralAudio } from '../audio/ProceduralAudio';
import { WasmCoreBridge } from '../wasm/WasmCoreBridge';

export type WeatherType = 'clear' | 'overcast' | 'rain' | 'fog';

export interface RainBuildingOccluder {
  cx: number;
  cz: number;
  halfW: number;
  halfL: number;
  cosNegRot: number;
  sinNegRot: number;
  roofTopY: number;
  baseY: number;
}

export class WeatherSystem {
  public static readonly WETNESS_TRANSITION_DURATION_SEC = 4.0;

  public currentWeather: WeatherType = 'clear';
  private scene: THREE.Scene;
  private rainParticles: THREE.Points | null = null;
  private rainCount: number = 2500;
  private rainGeometry: THREE.BufferGeometry | null = null;
  private rainTexture: THREE.CanvasTexture | null = null;

  // Dynamic PBR surface wetness factor (0.0 = completely dry, 1.0 = saturated rain puddles over 4s ramp)
  public wetnessFactor: number = 0;
  public currentWetness: number = 0;
  public targetWetnessFactor: number = 0;
  private lastPushedWetness: number = -1;
  // Wind sway multiplier driven by active weather (feeds GPU WindShader uniforms)
  public currentWindStrength: number = 0.85;

  public getWindStrength(): number {
    return this.currentWindStrength;
  }

  public getWetnessFactor(): number {
    return this.wetnessFactor;
  }

  constructor(scene: THREE.Scene) {
    this.scene = scene;
    this.setWeather('clear', { immediate: true });
  }

  public setWeather(weather: WeatherType, options?: { immediate?: boolean }): void {
    this.currentWeather = weather;

    const targetWet = weather === 'rain' ? 1.0 : 0.0;
    this.targetWetnessFactor = targetWet;
    this.currentWindStrength =
      weather === 'rain' ? 2.25 : weather === 'overcast' ? 1.35 : weather === 'fog' ? 0.55 : 0.85;

    if (options?.immediate) {
      this.wetnessFactor = targetWet;
      this.currentWetness = targetWet;
      this.lastPushedWetness = targetWet;
      MaterialLibrary.getInstance().setWetness(targetWet);
      RoadPropPlacer.setWetness(targetWet);
    }

    const fogDensity =
      weather === 'rain' ? 0.0018 : weather === 'fog' ? 0.0085 : weather === 'overcast' ? 0.0014 : 0.00058;
    const fallbackColor =
      weather === 'rain' ? 0x6e7b85 : weather === 'fog' ? 0xa0abb5 : weather === 'overcast' ? 0x8a9ba8 : 0xdbeafe;

    if (this.scene.fog instanceof THREE.FogExp2) {
      // Preserve SkyDome-synchronized horizon color; only adapt aerial density for weather
      this.scene.fog.density = fogDensity;
    } else {
      this.scene.fog = new THREE.FogExp2(fallbackColor, fogDensity);
    }

    if (weather === 'rain') {
      this.toggleRain(true);
      proceduralAudio.startRainAmbience(true);
    } else {
      this.toggleRain(false);
      proceduralAudio.stopRainAmbience();
    }
  }

  public setGraphicsQuality(preset: GraphicsQuality): void {
    const newCount = GRAPHICS_PRESETS[preset]?.rainParticleCount || 2500;
    if (newCount !== this.rainCount) {
      this.rainCount = newCount;
      if (this.rainParticles) {
        const wasVisible = this.rainParticles.visible;
        this.disposeRainParticles();
        if (wasVisible) {
          this.toggleRain(true);
        }
      }
    }
  }

  public getRainCount(): number {
    return this.rainCount;
  }

  public getRainMaterial(): THREE.PointsMaterial | null {
    return (this.rainParticles?.material as THREE.PointsMaterial) ?? null;
  }

  public getRainTexture(): THREE.CanvasTexture | null {
    return this.rainTexture;
  }

  /**
   * Procedurally generates a soft-feathered, slightly wind-slanted rain streak
   * sprite texture (32x64) that tapers cleanly to alpha = 0 on all borders so
   * WebGL point sprites render as fine atmospheric rain streaks instead of
   * hard-edged square quads. Returns null safely in headless environments.
   */
  public static createRainStreakTexture(): THREE.CanvasTexture | null {
    if (typeof document === 'undefined') {
      return null;
    }

    const width = 32;
    const height = 64;
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;

    const ctx = canvas.getContext('2d');
    if (!ctx) {
      return null;
    }

    ctx.clearRect(0, 0, width, height);

    // Slightly wind-slanted rain streak (~5 deg on square point sprite) with wide transparent margins
    const topX = width * 0.5 + 1.5;
    const topY = 6;
    const botX = width * 0.5 - 1.5;
    const botY = height - 6;

    // 4 layered soft passes produce a smooth Gaussian cross-section with a crisp luminous core
    // while longitudinal linear gradients taper cleanly to alpha = 0 at both top and bottom tips
    const passes: Array<{ lineWidth: number; peakAlpha: number }> = [
      { lineWidth: 5.2, peakAlpha: 0.14 },
      { lineWidth: 3.6, peakAlpha: 0.30 },
      { lineWidth: 2.2, peakAlpha: 0.58 },
      { lineWidth: 1.15, peakAlpha: 0.96 },
    ];

    ctx.lineCap = 'round';
    for (const pass of passes) {
      const grad = ctx.createLinearGradient(topX, topY, botX, botY);
      grad.addColorStop(0.0, 'rgba(255, 255, 255, 0.0)');
      grad.addColorStop(0.18, `rgba(255, 255, 255, ${(0.35 * pass.peakAlpha).toFixed(3)})`);
      grad.addColorStop(0.55, `rgba(255, 255, 255, ${(0.85 * pass.peakAlpha).toFixed(3)})`);
      grad.addColorStop(0.80, `rgba(255, 255, 255, ${pass.peakAlpha.toFixed(3)})`);
      grad.addColorStop(0.93, `rgba(255, 255, 255, ${(0.42 * pass.peakAlpha).toFixed(3)})`);
      grad.addColorStop(1.0, 'rgba(255, 255, 255, 0.0)');

      ctx.strokeStyle = grad;
      ctx.lineWidth = pass.lineWidth;
      ctx.beginPath();
      ctx.moveTo(topX, topY);
      ctx.lineTo(botX, botY);
      ctx.stroke();
    }

    const texture = new THREE.CanvasTexture(canvas);
    texture.wrapS = THREE.ClampToEdgeWrapping;
    texture.wrapT = THREE.ClampToEdgeWrapping;
    texture.generateMipmaps = false;
    texture.minFilter = THREE.LinearFilter;
    texture.magFilter = THREE.LinearFilter;
    texture.colorSpace = THREE.SRGBColorSpace;
    texture.needsUpdate = true;
    return texture;
  }

  private disposeRainParticles(): void {
    if (this.rainParticles) {
      this.scene.remove(this.rainParticles);
      (this.rainParticles.material as THREE.Material).dispose();
      this.rainParticles = null;
    }
    if (this.rainGeometry) {
      this.rainGeometry.dispose();
      this.rainGeometry = null;
    }
    if (this.rainTexture) {
      this.rainTexture.dispose();
      this.rainTexture = null;
    }
  }

  private toggleRain(enable: boolean): void {
    if (enable) {
      if (!this.rainParticles) {
        this.createRainParticles();
      }
      if (this.rainParticles) {
        this.rainParticles.visible = true;
      }
    } else {
      if (this.rainParticles) {
        this.rainParticles.visible = false;
      }
    }
  }

  private createRainParticles(): void {
    this.disposeRainParticles();

    this.rainGeometry = new THREE.BufferGeometry();
    const positions = new Float32Array(this.rainCount * 3);
    const radius = 100;

    for (let i = 0; i < this.rainCount; i++) {
      positions[i * 3] = (Math.random() - 0.5) * radius * 2;
      positions[i * 3 + 1] = Math.random() * 60;
      positions[i * 3 + 2] = (Math.random() - 0.5) * radius * 2;
    }

    this.rainGeometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));

    this.rainTexture = WeatherSystem.createRainStreakTexture();

    const rainMaterial = new THREE.PointsMaterial({
      color: 0xdbe7f2,
      size: 1.35,
      map: this.rainTexture,
      transparent: true,
      opacity: 0.42,
      alphaTest: 0.015,
      depthWrite: false,
      sizeAttenuation: true,
    });

    this.rainParticles = new THREE.Points(this.rainGeometry, rainMaterial);
    this.rainParticles.visible = this.currentWeather === 'rain';
    this.scene.add(this.rainParticles);
  }

  public update(
    deltaTime: number,
    cameraPosition: THREE.Vector3,
    buildingOccluders?: ReadonlyArray<RainBuildingOccluder>
  ): void {
    const dt = Math.max(0, deltaTime);
    // Smooth 4-second transition for wetnessFactor (0.0 clear -> 1.0 rain in 4.0s, and dries back to 0.0)
    const targetWetness = this.currentWeather === 'rain' ? 1.0 : 0.0;
    this.targetWetnessFactor = targetWetness;
    const maxStep = dt / WeatherSystem.WETNESS_TRANSITION_DURATION_SEC;
    if (this.wetnessFactor < targetWetness) {
      this.wetnessFactor = Math.min(targetWetness, this.wetnessFactor + maxStep);
    } else if (this.wetnessFactor > targetWetness) {
      this.wetnessFactor = Math.max(targetWetness, this.wetnessFactor - maxStep);
    }
    if (this.wetnessFactor < 0.0005 && targetWetness === 0) {
      this.wetnessFactor = 0.0;
    } else if (this.wetnessFactor > 0.9995 && targetWetness === 1.0) {
      this.wetnessFactor = 1.0;
    }
    this.currentWetness = this.wetnessFactor;

    if (Math.abs(this.wetnessFactor - this.lastPushedWetness) > 1e-4 || (this.wetnessFactor === 0 && this.lastPushedWetness !== 0)) {
      this.lastPushedWetness = this.wetnessFactor;
      MaterialLibrary.getInstance().setWetness(this.wetnessFactor);
      RoadPropPlacer.setWetness(this.wetnessFactor);
    }

    if (this.rainParticles) {
      this.rainParticles.visible = this.currentWeather === 'rain';
    }

    if (this.currentWeather === 'rain' && this.rainParticles && this.rainGeometry) {
      const positions = this.rainGeometry.attributes.position.array as Float32Array;
      const wasm = WasmCoreBridge.getShared();
      if (wasm && typeof wasm.exports.atmo_wx_step_rain === 'function' && this.rainCount <= 2048) {
        const ex = wasm.exports;
        const rainView = wasm.f32View(ex.atmo_wx_rain_positions_ptr(), this.rainCount * 3);
        rainView.set(positions.subarray(0, this.rainCount * 3));
        ex.atmo_wx_step_rain(
          this.rainCount,
          deltaTime,
          cameraPosition.x,
          cameraPosition.y,
          cameraPosition.z,
          this.currentWindStrength * 2.5,
          this.currentWindStrength * 1.2,
          100
        );
        positions.set(rainView);
      } else {
        const speed = 65 * deltaTime;
        const boxSize = 100;
        const topResetY = Math.max(50, cameraPosition.y + 35);

        for (let i = 0; i < this.rainCount; i++) {
          positions[i * 3 + 1] -= speed; // Fall downwards

          // Reset if hit ground or out of view
          if (positions[i * 3 + 1] < Math.min(0, cameraPosition.y - 25)) {
            positions[i * 3 + 1] = topResetY + Math.random() * 15;
            positions[i * 3] = cameraPosition.x + (Math.random() - 0.5) * boxSize * 2;
            positions[i * 3 + 2] = cameraPosition.z + (Math.random() - 0.5) * boxSize * 2;
          }
        }
      }

      // Roof & Interior Rain Occlusion: keep ZERO rain streaks inside building volumes
      // while leaving rain 100% visible outside windows and above roofs!
      if (buildingOccluders && buildingOccluders.length > 0) {
        const nearby: RainBuildingOccluder[] = [];
        for (let b = 0; b < buildingOccluders.length; b++) {
          const occ = buildingOccluders[b];
          const dxC = occ.cx - cameraPosition.x;
          const dzC = occ.cz - cameraPosition.z;
          const maxR = Math.max(occ.halfW, occ.halfL) + 115;
          if (dxC * dxC + dzC * dzC <= maxR * maxR) {
            nearby.push(occ);
          }
        }

        if (nearby.length > 0) {
          const eavePad = 0.55;
          for (let i = 0; i < this.rainCount; i++) {
            let rx = positions[i * 3];
            let ry = positions[i * 3 + 1];
            let rz = positions[i * 3 + 2];

            for (let b = 0; b < nearby.length; b++) {
              const occ = nearby[b];
              if (ry > occ.roofTopY + 0.45) continue;
              const dx = rx - occ.cx;
              const dz = rz - occ.cz;
              // World -> local rotation by -rotY in Three.js XZ space:
              // lx = dx * cos(-rotY) + dz * sin(-rotY), lz = -dx * sin(-rotY) + dz * cos(-rotY)
              const lx = dx * occ.cosNegRot + dz * occ.sinNegRot;
              const lz = -dx * occ.sinNegRot + dz * occ.cosNegRot;
              const limW = occ.halfW + eavePad;
              const limL = occ.halfL + eavePad;
              if (Math.abs(lx) <= limW && Math.abs(lz) <= limL) {
                // Eject raindrop cleanly outside the nearest exterior wall so outdoor rain stays lush through windows
                const penX = limW - Math.abs(lx);
                const penZ = limL - Math.abs(lz);
                let outLx = lx;
                let outLz = lz;
                if (penX < penZ) {
                  outLx = (lx >= 0 ? 1 : -1) * (limW + 1.15);
                } else {
                  outLz = (lz >= 0 ? 1 : -1) * (limL + 1.15);
                }
                // Local -> world rotation by +rotY (cos(+r) = cosNegRot, sin(+r) = -sinNegRot)
                rx = occ.cx + outLx * occ.cosNegRot - outLz * occ.sinNegRot;
                rz = occ.cz + outLx * occ.sinNegRot + outLz * occ.cosNegRot;
                // Guard against pushing into an adjacent neighboring building
                let hitsOther = false;
                for (let b2 = 0; b2 < nearby.length; b2++) {
                  if (b2 === b) continue;
                  const o2 = nearby[b2];
                  if (ry > o2.roofTopY + 0.45) continue;
                  const dx2 = rx - o2.cx;
                  const dz2 = rz - o2.cz;
                  const lx2 = dx2 * o2.cosNegRot + dz2 * o2.sinNegRot;
                  const lz2 = -dx2 * o2.sinNegRot + dz2 * o2.cosNegRot;
                  if (Math.abs(lx2) <= o2.halfW + eavePad && Math.abs(lz2) <= o2.halfL + eavePad) {
                    hitsOther = true;
                    break;
                  }
                }
                if (hitsOther) {
                  ry = occ.roofTopY + 8.0 + (i % 7) * 1.5;
                }
                positions[i * 3] = rx;
                positions[i * 3 + 1] = ry;
                positions[i * 3 + 2] = rz;
                break;
              }
            }
          }
        }
      }

      this.rainGeometry.attributes.position.needsUpdate = true;
    }
  }

  public static evaluateAtmosphereViaWasm(
    hourWib: number,
    presetCode: number,
    isRaining: boolean,
    dtSec: number,
    prevWetness: number
  ): {
    sunDir: [number, number, number];
    zenithRgb: [number, number, number];
    horizonRgb: [number, number, number];
    fogRgb: [number, number, number];
    fogDensity: number;
    nightGlowFactor: number;
    wetnessFactor: number;
    asphaltRoughness: number;
    albedoDarkenScale: number;
    windStrength: number;
  } | null {
    const inst = WasmCoreBridge.getShared();
    if (!inst || typeof inst.exports.atmo_wx_eval_state !== 'function') {
      return null;
    }
    const ex = inst.exports;
    ex.atmo_wx_eval_state(hourWib, presetCode, isRaining ? 1 : 0, dtSec, prevWetness);
    const sun = inst.f32View(ex.atmo_wx_sun_dir_ptr(), 3);
    const zen = inst.f32View(ex.atmo_wx_zenith_rgb_ptr(), 3);
    const hor = inst.f32View(ex.atmo_wx_horizon_rgb_ptr(), 3);
    const fog = inst.f32View(ex.atmo_wx_fog_rgb_ptr(), 3);
    return {
      sunDir: [sun[0], sun[1], sun[2]],
      zenithRgb: [zen[0], zen[1], zen[2]],
      horizonRgb: [hor[0], hor[1], hor[2]],
      fogRgb: [fog[0], fog[1], fog[2]],
      fogDensity: ex.atmo_wx_fog_density(),
      nightGlowFactor: ex.atmo_wx_night_glow(),
      wetnessFactor: ex.atmo_wx_wetness(),
      asphaltRoughness: ex.atmo_wx_asphalt_roughness(),
      albedoDarkenScale: ex.atmo_wx_albedo_scale(),
      windStrength: ex.atmo_wx_wind_strength(),
    };
  }

  public dispose(): void {
    this.disposeRainParticles();
  }
}

