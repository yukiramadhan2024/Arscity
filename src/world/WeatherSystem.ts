import * as THREE from 'three';
import { MaterialLibrary } from '../materials/MaterialLibrary';
import { RoadPropPlacer } from '../roads/RoadPropPlacer';
import { GraphicsQuality, GRAPHICS_PRESETS } from '../core/engine/GraphicsPresets';

import { proceduralAudio } from '../audio/ProceduralAudio';

export type WeatherType = 'clear' | 'overcast' | 'rain' | 'fog';

export class WeatherSystem {
  public static readonly WETNESS_TRANSITION_DURATION_SEC = 4.0;

  public currentWeather: WeatherType = 'clear';
  private scene: THREE.Scene;
  private rainParticles: THREE.Points | null = null;
  private rainCount: number = 2500;
  private rainGeometry: THREE.BufferGeometry | null = null;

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
        this.scene.remove(this.rainParticles);
        this.rainGeometry?.dispose();
        (this.rainParticles.material as THREE.Material).dispose();
        this.rainParticles = null;
        this.rainGeometry = null;
        if (wasVisible) {
          this.toggleRain(true);
        }
      }
    }
  }

  public getRainCount(): number {
    return this.rainCount;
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
    this.rainGeometry = new THREE.BufferGeometry();
    const positions = new Float32Array(this.rainCount * 3);
    const radius = 100;

    for (let i = 0; i < this.rainCount; i++) {
      positions[i * 3] = (Math.random() - 0.5) * radius * 2;
      positions[i * 3 + 1] = Math.random() * 60;
      positions[i * 3 + 2] = (Math.random() - 0.5) * radius * 2;
    }

    this.rainGeometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));

    const rainMaterial = new THREE.PointsMaterial({
      color: 0x90c2e7,
      size: 0.6,
      transparent: true,
      opacity: 0.7,
      depthWrite: false
    });

    this.rainParticles = new THREE.Points(this.rainGeometry, rainMaterial);
    this.rainParticles.visible = this.currentWeather === 'rain';
    this.scene.add(this.rainParticles);
  }

  public update(deltaTime: number, cameraPosition: THREE.Vector3): void {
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
      const speed = 65 * deltaTime;
      const boxSize = 100;

      for (let i = 0; i < this.rainCount; i++) {
        positions[i * 3 + 1] -= speed; // Fall downwards

        // Reset if hit ground or out of view
        if (positions[i * 3 + 1] < 0) {
          positions[i * 3 + 1] = 50 + Math.random() * 15;
          positions[i * 3] = cameraPosition.x + (Math.random() - 0.5) * boxSize * 2;
          positions[i * 3 + 2] = cameraPosition.z + (Math.random() - 0.5) * boxSize * 2;
        }
      }
      this.rainGeometry.attributes.position.needsUpdate = true;
    }
  }

  public dispose(): void {
    if (this.rainParticles) {
      this.scene.remove(this.rainParticles);
      this.rainGeometry?.dispose();
      (this.rainParticles.material as THREE.Material).dispose();
    }
  }
}

