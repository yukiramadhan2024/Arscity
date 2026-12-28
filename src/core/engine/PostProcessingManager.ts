import * as THREE from 'three';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { GTAOPass } from 'three/examples/jsm/postprocessing/GTAOPass.js';
import { SMAAPass } from 'three/examples/jsm/postprocessing/SMAAPass.js';
import { ShaderPass } from 'three/examples/jsm/postprocessing/ShaderPass.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';
import { GRAPHICS_PRESETS, GraphicsQuality } from './GraphicsPresets';

export interface ArchvizAtmosphereUpdateParams {
  camera: THREE.Camera;
  sunDirection: THREE.Vector3;
  sunAltitudeDeg: number;
  hour: number;
  isOvercastOrRain: boolean;
  nightFactor: number;
  horizonColor?: THREE.Color;
  mapSize?: number;
}

export interface ArchvizPostState {
  volumetricSunShaftsEnabled: boolean;
  sunShaftIntensity: number;
  sunScreenPos: [number, number];
  sunFacing: number;
  aerialPerspectiveEnabled: boolean;
  aerialStrength: number;
  filmicGradingEnabled: boolean;
}

/**
 * Unified GPU Archviz Studio Shader (Arscity v10.0 Gate 4):
 * - Outdoor Volumetric Sun Shafts (16-tap radial crepuscular god-rays from live solar screen position,
 *   tastefully strongest during morning/golden-hour, gracefully attenuated at night or overcast/rain)
 * - Physical Aerial Perspective horizon scattering across wide 1200m-2000m skylines
 * - Studio Filmic Color Grading honoring DESIGN.md Matte Pastel aesthetic (zero neon glow)
 */
export const ARCHVIZ_STUDIO_SHADER = {
  uniforms: {
    tDiffuse: { value: null as THREE.Texture | null },
    tDepth: { value: null as THREE.Texture | null },
    uHasDepth: { value: 0.0 },
    uCameraNear: { value: 0.35 },
    uCameraFar: { value: 4000.0 },
    uAspect: { value: 16.0 / 9.0 },
    uSunScreenPos: { value: new THREE.Vector2(0.5, 0.7) },
    uSunShaftIntensity: { value: 0.0 },
    uSunShaftColor: { value: new THREE.Color(0xffdfa8) },
    uSunFacing: { value: 0.0 },
    uAerialTint: { value: new THREE.Color(0xd3effa) },
    uAerialStrength: { value: 0.0 },
    uNightFactor: { value: 0.0 },
    uGradingEnabled: { value: 1.0 },
    uGradingWarmth: { value: 0.035 },
    uGradingContrast: { value: 1.055 },
    uGradingSaturation: { value: 1.03 },
  },
  vertexShader: /* glsl */ `
    varying vec2 vUv;
    void main() {
      vUv = uv;
      gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    }
  `,
  fragmentShader: /* glsl */ `
    uniform sampler2D tDiffuse;
    uniform sampler2D tDepth;
    uniform float uHasDepth;
    uniform float uCameraNear;
    uniform float uCameraFar;
    uniform float uAspect;
    uniform vec2 uSunScreenPos;
    uniform float uSunShaftIntensity;
    uniform vec3 uSunShaftColor;
    uniform float uSunFacing;
    uniform vec3 uAerialTint;
    uniform float uAerialStrength;
    uniform float uNightFactor;
    uniform float uGradingEnabled;
    uniform float uGradingWarmth;
    uniform float uGradingContrast;
    uniform float uGradingSaturation;

    varying vec2 vUv;

    float calcLuma(vec3 c) {
      return dot(c, vec3(0.2126, 0.7152, 0.0722));
    }

    float linearizeDepth(float fragCoordZ, float nearZ, float farZ) {
      float z = fragCoordZ * 2.0 - 1.0;
      return (2.0 * nearZ * farZ) / max(farZ + nearZ - z * (farZ - nearZ), 0.0001);
    }

    float interleavedGradientNoise(vec2 px) {
      return fract(52.9829189 * fract(dot(px, vec2(0.06711056, 0.00583715))));
    }

    void main() {
      vec4 baseTex = texture2D(tDiffuse, vUv);
      vec3 col = baseTex.rgb;

      float centerDepth = uHasDepth > 0.5 ? texture2D(tDepth, vUv).x : 0.5;
      bool isCenterSky = uHasDepth > 0.5 && centerDepth >= 0.9997;

      // 1. Physical Depth-Based Aerial Perspective (distant skylines & mountains only — keeps foreground razor crisp!)
      if (uAerialStrength > 0.001) {
        if (uHasDepth > 0.5) {
          if (!isCenterSky) {
            float viewDistM = linearizeDepth(centerDepth, uCameraNear, uCameraFar);
            float distPastNear = max(viewDistM - 68.0, 0.0);
            float density = mix(0.0012, 0.0022, clamp(uAerialStrength / 0.26, 0.0, 1.0));
            float scatter = (1.0 - exp(-distPastNear * density)) * clamp(uAerialStrength * 1.55, 0.0, 0.36) * (1.0 - uNightFactor * 0.65);
            col = mix(col, uAerialTint, scatter);
          }
        } else {
          float horizonBand = smoothstep(0.32, 0.62, vUv.y) * (1.0 - smoothstep(0.68, 0.96, vUv.y));
          float lumNow = calcLuma(col);
          float aerialMask = horizonBand * smoothstep(0.08, 0.45, lumNow) * uAerialStrength * (1.0 - uNightFactor * 0.65);
          col = mix(col, mix(col, uAerialTint, 0.55), clamp(aerialMask, 0.0, 0.18));
        }
      }

      // 2. Depth-Occluded Outdoor Volumetric Sun Shafts (28-tap jittered radial crepuscular god-rays)
      if (uSunShaftIntensity > 0.002 && uSunFacing > 0.01) {
        vec2 aspectScale = vec2(max(uAspect, 0.5), 1.0);
        vec2 delta = (vUv - uSunScreenPos);
        float radialDist = length(delta * aspectScale);
        const int NUM_SAMPLES = 28;
        vec2 stepUv = delta * (0.86 / float(NUM_SAMPLES));
        float jitter = interleavedGradientNoise(gl_FragCoord.xy);
        vec2 sampleUv = vUv - stepUv * jitter;
        float decay = 1.0;
        float shaftAccum = 0.0;
        float weightSum = 0.0;

        for (int i = 0; i < NUM_SAMPLES; i++) {
          sampleUv -= stepUv;
          if (sampleUv.x < 0.0 || sampleUv.x > 1.0 || sampleUv.y < 0.0 || sampleUv.y > 1.0) {
            decay *= 0.945;
            continue;
          }
          float tapDist = length((sampleUv - uSunScreenPos) * aspectScale);
          float solarKernel = exp(-tapDist * 3.1) + 0.32 * exp(-tapDist * 1.15);

          float aperture = 0.0;
          if (uHasDepth > 0.5) {
            float tapDepth = texture2D(tDepth, sampleUv).x;
            // Pure hardware depth occlusion: only unobstructed sky apertures pass crepuscular light!
            aperture = smoothstep(0.9992, 0.99985, tapDepth);
          } else {
            vec3 sRgb = texture2D(tDiffuse, sampleUv).rgb;
            float lum = calcLuma(sRgb);
            aperture = smoothstep(0.24, 0.72, lum) * smoothstep(0.18, 0.58, sampleUv.y);
          }

          shaftAccum += aperture * solarKernel * decay;
          weightSum += decay;
          decay *= 0.945;
        }

        float normShaft = weightSum > 0.001 ? (shaftAccum / weightSum) : 0.0;
        float coneFalloff = exp(-radialDist * 0.95);
        // Enhance ray visibility over foreground geometry silhouettes without blowing out the sky dome
        float silhouetteLift = isCenterSky ? 0.55 : 1.18;
        float beamEnergy = normShaft * coneFalloff * silhouetteLift * uSunShaftIntensity * uSunFacing * 0.72;
        float mieAureole = exp(-radialDist * 3.4) * uSunShaftIntensity * uSunFacing * (isCenterSky ? 0.22 : 0.10);
        col += uSunShaftColor * clamp(beamEnergy + mieAureole, 0.0, 0.42);
      }

      // 3. Studio Filmic Color Grading (balanced architectural warmth & cool navy shadow discipline)
      if (uGradingEnabled > 0.5) {
        // Gentle midtone contrast around linear 0.18 middle grey (preserves highlights & deep shadow detail)
        vec3 pivot = vec3(0.18);
        col = max(vec3(0.0), pivot * pow(max(col / pivot, vec3(0.0001)), vec3(uGradingContrast)));

        // Subtle Archviz warmth in sunlit highlights + clean cool-navy undertone in shadows (DESIGN.md Matte Pastel)
        float luma = calcLuma(col);
        float hiMask = smoothstep(0.32, 1.25, luma) * (1.0 - uNightFactor * 0.55);
        float shMask = (1.0 - smoothstep(0.04, 0.36, luma)) * (1.0 - uNightFactor * 0.35);
        vec3 warmHighlight = vec3(1.0 + uGradingWarmth, 1.0 + uGradingWarmth * 0.35, 1.0 - uGradingWarmth * 0.55);
        vec3 coolShadow = vec3(0.975, 0.992, 1.028);
        col *= mix(vec3(1.0), warmHighlight, hiMask);
        col *= mix(vec3(1.0), coolShadow, shMask * 0.65);

        // Restrained natural saturation (zero neon oversaturation)
        float lumaPost = calcLuma(col);
        col = mix(vec3(lumaPost), col, uGradingSaturation);
      }

      gl_FragColor = vec4(max(col, vec3(0.0)), baseTex.a);
    }
  `,
};

/**
 * PostProcessingManager - Manages high-fidelity post-processing pipeline for Arscity.
 *
 * Encapsulates:
 * - Scene RenderPass
 * - Ground Truth Ambient Occlusion (GTAOPass) for clean non-blotchy contact shadows
 * - Subtle Architectural Bloom (UnrealBloomPass) for hot solar highlights and night illumination
 * - Outdoor Volumetric Sun Shafts + Aerial Perspective + Studio Filmic Color Grading (ShaderPass)
 * - Anti-Aliasing (SMAAPass) to remove roof edge and window muntin shimmering on High
 * - Tone Mapping & sRGB Output (OutputPass)
 *
 * Implements strict lifecycle and memory disposal when quality switches away or preset changes.
 */
export class PostProcessingManager {
  private composer: EffectComposer | null = null;
  private renderPass: RenderPass | null = null;
  private gtaoPass: GTAOPass | null = null;
  private bloomPass: UnrealBloomPass | null = null;
  private archvizPass: ShaderPass | null = null;
  private nightBloomFactor: number = 0;
  private smaaPass: SMAAPass | null = null;
  private outputPass: OutputPass | null = null;

  private isInitialized: boolean = false;
  private enabled: boolean = false;
  private currentQuality: GraphicsQuality = 'ultra';
  private width: number = 1024;
  private height: number = 768;

  private readonly _tmpSunWorld: THREE.Vector3 = new THREE.Vector3();
  private readonly _tmpSunNdc: THREE.Vector3 = new THREE.Vector3();
  private readonly _tmpCamFwd: THREE.Vector3 = new THREE.Vector3();
  private _fallbackDepthTex: THREE.DataTexture | null = null;
  private lastArchvizState: ArchvizPostState = {
    volumetricSunShaftsEnabled: false,
    sunShaftIntensity: 0,
    sunScreenPos: [0.5, 0.7],
    sunFacing: 0,
    aerialPerspectiveEnabled: false,
    aerialStrength: 0,
    filmicGradingEnabled: false,
  };

  public init(
    renderer: THREE.WebGLRenderer,
    scene: THREE.Scene,
    camera: THREE.Camera,
    width: number,
    height: number,
    quality: GraphicsQuality = 'ultra'
  ): boolean {
    this.dispose();

    try {
      const gl = renderer.getContext();
      if (!gl) {
        return false;
      }

      this.currentQuality = quality;
      this.width = width;
      this.height = height;

      const pixelRatio = renderer.getPixelRatio();
      const targetWidth = Math.floor(width * pixelRatio);
      const targetHeight = Math.floor(height * pixelRatio);

      const renderTarget = new THREE.WebGLRenderTarget(targetWidth, targetHeight, {
        type: THREE.HalfFloatType,
        samples: quality === 'ultra' ? 4 : 2,
      });
      renderTarget.texture.name = 'Arscity_PostProcess_RT';

      this.composer = new EffectComposer(renderer, renderTarget);
      this.composer.setSize(width, height);

      // 2. Base Scene Pass
      this.renderPass = new RenderPass(scene, camera);
      this.composer.addPass(this.renderPass);

      // 3. Clean Non-Blotchy Ground Truth Ambient Occlusion (GTAO) for Archviz contact shadows
      try {
        this.gtaoPass = new GTAOPass(scene, camera, width, height);
        this.gtaoPass.blendIntensity = quality === 'medium' ? 0.42 : 0.72;
        if (this.gtaoPass.gtaoMaterial?.uniforms) {
          this.gtaoPass.gtaoMaterial.uniforms.radius.value = 0.65; // tight clean architectural corner contact AO
          this.gtaoPass.gtaoMaterial.uniforms.distanceExponent.value = 1.25;
          this.gtaoPass.gtaoMaterial.uniforms.thickness.value = 0.85;
          this.gtaoPass.gtaoMaterial.uniforms.scale.value = 1.0;
        }
        const gtaoRef = this.gtaoPass as unknown as {
          scene: THREE.Scene;
          _visibilityCache: Map<THREE.Object3D, boolean>;
          overrideVisibility: () => void;
        };
        gtaoRef.overrideVisibility = function () {
          const sc = this.scene;
          const cache = this._visibilityCache;
          sc.traverse((object: THREE.Object3D) => {
            cache.set(object, object.visible);
            if (!object.visible) return;
            if ((object as THREE.Points).isPoints || (object as THREE.Line).isLine) {
              object.visible = false;
              return;
            }
            if (object.userData?.excludeFromGTAO) {
              object.visible = false;
              return;
            }
            const mesh = object as THREE.Mesh;
            if (mesh.isMesh && mesh.material) {
              const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
              if (mats.length > 0 && mats.every((m) => m && m.transparent && m.depthWrite === false)) {
                object.visible = false;
              }
            }
          });
        };
        this.composer.addPass(this.gtaoPass);
      } catch (aoErr) {
        console.warn('[PostProcessingManager] GTAOPass init fallback:', aoErr);
        this.gtaoPass = null;
      }

      // 4. Calibrated Architectural Bloom (Ultra/High, threshold = 1.35, daytime strength = 0.05)
      try {
        this.bloomPass = new UnrealBloomPass(
          new THREE.Vector2(width, height),
          0.05, // calm daytime strength = 0.05 (no glitter bleed on bright stone/plaster)
          0.35, // subtle radius
          1.35  // high HDR threshold = 1.35
        );
        this.applyNightBloomState();
        this.composer.addPass(this.bloomPass);
      } catch {
        this.bloomPass = null;
      }

      // 5. Outdoor Volumetric Sun Shafts + Aerial Perspective + Studio Filmic Grading Pass (v10.0 Gate 4)
      try {
        if (!this._fallbackDepthTex) {
          this._fallbackDepthTex = new THREE.DataTexture(
            new Uint8Array([255, 255, 255, 255]),
            1,
            1,
            THREE.RGBAFormat
          );
          this._fallbackDepthTex.minFilter = THREE.NearestFilter;
          this._fallbackDepthTex.magFilter = THREE.NearestFilter;
          this._fallbackDepthTex.needsUpdate = true;
        }
        this.archvizPass = new ShaderPass(ARCHVIZ_STUDIO_SHADER);
        const depthTex = (this.gtaoPass as any)?.depthTexture as THREE.Texture | undefined;
        this.archvizPass.uniforms.tDepth.value = depthTex || this._fallbackDepthTex;
        this.archvizPass.uniforms.uHasDepth.value = depthTex ? 1.0 : 0.0;
        this.archvizPass.uniforms.uAspect.value = Math.max(0.5, width / Math.max(1, height));
        if ((camera as THREE.PerspectiveCamera).isPerspectiveCamera) {
          const pc = camera as THREE.PerspectiveCamera;
          this.archvizPass.uniforms.uCameraNear.value = pc.near;
          this.archvizPass.uniforms.uCameraFar.value = pc.far;
        }
        this.applyArchvizPresetFlags(quality);
        this.composer.addPass(this.archvizPass);
      } catch (avErr) {
        console.warn('[PostProcessingManager] Archviz studio pass fallback:', avErr);
        this.archvizPass = null;
      }

      // 6. SMAA Anti-Aliasing on High (2x MSAA); skipped on Ultra where 4x hardware MSAA already renders crisper edges
      try {
        this.smaaPass = new SMAAPass(targetWidth, targetHeight);
        this.smaaPass.enabled = quality === 'high';
        this.composer.addPass(this.smaaPass);
      } catch (smaaErr) {
        console.warn('[PostProcessingManager] SMAAPass init fallback:', smaaErr);
        this.smaaPass = null;
      }

      // 7. Output Color Grading & Tone Mapping Pass
      this.outputPass = new OutputPass();
      this.composer.addPass(this.outputPass);

      this.isInitialized = true;
      this.enabled = true;
      return true;
    } catch (err) {
      console.warn('[PostProcessingManager] Post-processing initialization failed:', err);
      this.dispose();
      return false;
    }
  }

  private applyArchvizPresetFlags(quality: GraphicsQuality): void {
    const preset = GRAPHICS_PRESETS[quality] || GRAPHICS_PRESETS.medium;
    this.lastArchvizState.volumetricSunShaftsEnabled = preset.volumetricSunShafts;
    this.lastArchvizState.aerialPerspectiveEnabled = preset.aerialPerspective;
    this.lastArchvizState.filmicGradingEnabled = preset.filmicGrading;

    if (!this.archvizPass) return;
    const u = this.archvizPass.uniforms;
    u.uGradingEnabled.value = preset.filmicGrading ? 1.0 : 0.0;
    if (!preset.volumetricSunShafts) {
      u.uSunShaftIntensity.value = 0.0;
    }
    if (!preset.aerialPerspective) {
      u.uAerialStrength.value = 0.0;
    }
    this.archvizPass.enabled =
      preset.volumetricSunShafts || preset.aerialPerspective || preset.filmicGrading;
  }

  /**
   * Computes live Outdoor Volumetric Sun Shafts, Aerial Perspective, and Filmic Grading uniforms.
   * Pure math safe to invoke even without an active WebGL composer (directly unit-testable!).
   */
  public updateAtmosphereAndGrading(params: ArchvizAtmosphereUpdateParams): ArchvizPostState {
    const preset = GRAPHICS_PRESETS[this.currentQuality] || GRAPHICS_PRESETS.medium;
    const h = ((params.hour % 24) + 24) % 24;
    const nightFac = THREE.MathUtils.clamp(params.nightFactor, 0, 1);

    // 1. Project sun direction to screen UV and evaluate camera-to-sun alignment
    params.camera.getWorldDirection(this._tmpCamFwd).normalize();
    const sunDot = this._tmpCamFwd.dot(params.sunDirection);
    const sunFacing = THREE.MathUtils.smoothstep(sunDot, -0.05, 0.65);

    this._tmpSunWorld
      .copy(params.camera.position)
      .addScaledVector(params.sunDirection, 1800);
    this._tmpSunNdc.copy(this._tmpSunWorld).project(params.camera);
    const sx = THREE.MathUtils.clamp(this._tmpSunNdc.x * 0.5 + 0.5, -0.35, 1.35);
    const sy = THREE.MathUtils.clamp(this._tmpSunNdc.y * 0.5 + 0.5, -0.25, 1.35);

    // 2. Diurnal shaft envelope: richest at morning (06:00-09:15) & golden hour (15:00-17:55),
    // subtle at midday, strictly 0 at night or overcast/rain!
    let shaftIntensity = 0.0;
    if (preset.volumetricSunShafts && !params.isOvercastOrRain && nightFac < 0.75 && params.sunAltitudeDeg > 2.0) {
      const morningPeak =
        THREE.MathUtils.smoothstep(h, 5.6, 6.4) * (1.0 - THREE.MathUtils.smoothstep(h, 8.6, 10.2));
      const goldenPeak =
        THREE.MathUtils.smoothstep(h, 14.8, 15.8) * (1.0 - THREE.MathUtils.smoothstep(h, 17.55, 18.1));
      const middaySubtle =
        THREE.MathUtils.smoothstep(h, 9.2, 10.5) * (1.0 - THREE.MathUtils.smoothstep(h, 14.2, 15.4)) * 0.28;
      const elevMask = THREE.MathUtils.smoothstep(params.sunAltitudeDeg, 2.0, 7.5);
      const peakWeight = Math.max(morningPeak * 0.85, goldenPeak * 1.0, middaySubtle);
      const qualityScale = this.currentQuality === 'ultra' ? 0.68 : 0.54;
      shaftIntensity = THREE.MathUtils.clamp(peakWeight * elevMask * (1.0 - nightFac) * qualityScale, 0, 0.72);
    }

    // 3. Aerial Perspective strength scales naturally with map size (400m..2000m)
    const mapSize = Math.max(400, params.mapSize ?? 400);
    const mapScale = THREE.MathUtils.clamp((mapSize - 350) / 1400, 0.25, 1.0);
    const aerialStrength = preset.aerialPerspective
      ? THREE.MathUtils.lerp(0.14, 0.26, mapScale) * (params.isOvercastOrRain ? 1.15 : 1.0)
      : 0.0;

    this.lastArchvizState = {
      volumetricSunShaftsEnabled: preset.volumetricSunShafts,
      sunShaftIntensity: Number(shaftIntensity.toFixed(4)),
      sunScreenPos: [Number(sx.toFixed(4)), Number(sy.toFixed(4))],
      sunFacing: Number(sunFacing.toFixed(4)),
      aerialPerspectiveEnabled: preset.aerialPerspective,
      aerialStrength: Number(aerialStrength.toFixed(4)),
      filmicGradingEnabled: preset.filmicGrading,
    };

    if (this.archvizPass) {
      const u = this.archvizPass.uniforms;
      const gtaoDepthTex =
        this.gtaoPass && this.gtaoPass.enabled
          ? ((this.gtaoPass as any).depthTexture as THREE.Texture | undefined)
          : undefined;
      u.tDepth.value = gtaoDepthTex || this._fallbackDepthTex;
      u.uHasDepth.value = gtaoDepthTex ? 1.0 : 0.0;
      u.uAspect.value = Math.max(0.5, this.width / Math.max(1, this.height));
      if ((params.camera as THREE.PerspectiveCamera).isPerspectiveCamera) {
        const pc = params.camera as THREE.PerspectiveCamera;
        u.uCameraNear.value = pc.near;
        u.uCameraFar.value = pc.far;
      }
      u.uSunScreenPos.value.set(sx, sy);
      u.uSunShaftIntensity.value = shaftIntensity;
      u.uSunFacing.value = sunFacing;
      u.uNightFactor.value = nightFac;
      u.uAerialStrength.value = aerialStrength;
      u.uGradingEnabled.value = preset.filmicGrading ? 1.0 : 0.0;

      // Golden-hour amber shafts vs crisp warm-champagne morning shafts
      const isGolden = (h >= 15.0 && h <= 18.2) || (h >= 5.5 && h <= 7.8);
      if (isGolden) {
        u.uSunShaftColor.value.setHex(0xffcb80);
        u.uGradingWarmth.value = 0.055;
      } else {
        u.uSunShaftColor.value.setHex(0xfff1d2);
        u.uGradingWarmth.value = 0.028;
      }
      if (params.horizonColor) {
        u.uAerialTint.value.copy(params.horizonColor);
      }
    }

    return this.lastArchvizState;
  }

  public getArchvizPostState(): ArchvizPostState {
    return { ...this.lastArchvizState };
  }

  public getArchvizPass(): ShaderPass | null {
    return this.archvizPass;
  }

  public update(cameraPosition: THREE.Vector3, cameraTarget: THREE.Vector3): void {
    if (!this.gtaoPass) return;
    const dist = cameraPosition.distanceTo(cameraTarget);
    const alt = cameraPosition.y;

    // Fade out GTAO smoothly when zooming out to high orbit (distance > 65m or altitude > 45m)
    const fadeDist = THREE.MathUtils.clamp(1.0 - (dist - 48) / 82, 0, 1);
    const fadeAlt = THREE.MathUtils.clamp(1.0 - (alt - 38) / 72, 0, 1);
    const fadeFactor = Math.min(fadeDist, fadeAlt);
    const baseIntensity = this.currentQuality === 'medium' ? 0.42 : 0.72;
    this.gtaoPass.blendIntensity = baseIntensity * fadeFactor;
  }

  public getBloomPass(): UnrealBloomPass | null {
    return this.bloomPass;
  }

  /**
   * Calibrates bloom to threshold = 1.35 with ultra-calm 0.05 strength in daylight
   * so matte stone/plaster stays razor clean, rising smoothly to 0.22 at night.
   */
  public setNightBloomFactor(factor: number): void {
    this.nightBloomFactor = THREE.MathUtils.clamp(factor, 0, 1);
    this.applyNightBloomState();
  }

  private applyNightBloomState(): void {
    if (!this.bloomPass) return;
    const qualityAllowed = this.currentQuality === 'high' || this.currentQuality === 'ultra';
    this.bloomPass.threshold = 1.35;
    this.bloomPass.strength = qualityAllowed
      ? THREE.MathUtils.lerp(0.05, 0.22, this.nightBloomFactor)
      : 0.0;
    this.bloomPass.enabled = qualityAllowed;
  }

  public setQuality(quality: GraphicsQuality): void {
    this.currentQuality = quality;
    this.applyArchvizPresetFlags(quality);
    if (quality === 'low') {
      this.setEnabled(false);
      return;
    }
    this.setEnabled(true);
    if (this.gtaoPass) {
      this.gtaoPass.enabled = true;
      this.gtaoPass.blendIntensity = quality === 'medium' ? 0.42 : 0.72;
    }
    if (this.bloomPass) {
      this.applyNightBloomState();
    }
    if (this.smaaPass) {
      this.smaaPass.enabled = quality === 'high';
    }
  }

  public render(): void {
    if (this.enabled && this.composer && this.isInitialized) {
      this.composer.render();
    }
  }

  public setSize(width: number, height: number): void {
    if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) {
      return;
    }
    this.width = width;
    this.height = height;
    if (!this.composer) return;
    this.composer.setSize(width, height);
    if (this.bloomPass) {
      this.bloomPass.resolution.set(width, height);
    }
    if (this.gtaoPass) {
      this.gtaoPass.setSize(width, height);
    }
    if (this.archvizPass) {
      this.archvizPass.uniforms.uAspect.value = Math.max(0.5, width / Math.max(1, height));
    }
    if (this.smaaPass) {
      this.smaaPass.setSize(width, height);
    }
  }

  public setCamera(camera: THREE.Camera): void {
    if (this.renderPass) {
      this.renderPass.camera = camera;
    }
    if (this.gtaoPass) {
      this.gtaoPass.camera = camera;
    }
  }

  public isAvailable(): boolean {
    return this.isInitialized && this.composer !== null;
  }

  public isEnabled(): boolean {
    return this.enabled && this.isAvailable();
  }

  public setEnabled(val: boolean): void {
    this.enabled = val;
  }

  /**
   * Strictly disposes all passes, intermediate render targets, and WebGL textures
   * to guarantee 0 memory leak when downgrading presets.
   */
  public dispose(): void {
    if (this.bloomPass) {
      this.bloomPass.dispose();
      this.bloomPass = null;
    }

    if (this.gtaoPass) {
      this.gtaoPass.dispose();
      this.gtaoPass = null;
    }

    if (this.archvizPass) {
      this.archvizPass.dispose();
      this.archvizPass = null;
    }

    if (this._fallbackDepthTex) {
      this._fallbackDepthTex.dispose();
      this._fallbackDepthTex = null;
    }

    if (this.smaaPass) {
      this.smaaPass.dispose();
      this.smaaPass = null;
    }

    if (this.outputPass) {
      this.outputPass.dispose();
      this.outputPass = null;
    }

    if (this.renderPass) {
      this.renderPass = null;
    }

    if (this.composer) {
      try {
        if (this.composer.renderTarget1) {
          this.composer.renderTarget1.dispose();
        }
        if (this.composer.renderTarget2) {
          this.composer.renderTarget2.dispose();
        }
      } catch {}
      this.composer = null;
    }

    this.isInitialized = false;
    this.enabled = false;
  }
}
