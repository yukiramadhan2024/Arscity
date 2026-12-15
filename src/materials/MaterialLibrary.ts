import * as THREE from 'three';
import { KTX2Loader } from 'three/examples/jsm/loaders/KTX2Loader.js';
import { ProceduralTextureGen } from './ProceduralTextureGen';
import { applyWindShader } from './WindShader';
import { WasmCoreBridge } from '../wasm/WasmCoreBridge';

export interface MaterialOptions {
  color?: string | number;
  roughness?: number;
  metalness?: number;
  transparent?: boolean;
  opacity?: number;
  uvScale?: [number, number];
}

export interface TexturePackage {
  color?: THREE.Texture;
  normal?: THREE.Texture;
  roughness?: THREE.Texture;
  ao?: THREE.Texture;
}

/**
 * MaterialLibrary - Centralized PBR Material & Texture Manager for Arscity.
 *
 * Implements Milestone V2:
 * - Loads authentic CC0 1K/2K PBR textures from public/assets/textures
 * - Sets sRGB colorSpace for albedo, Linear for normal/roughness/AO
 * - Configures mipmaps, anisotropic filtering, and seamless RepeatWrapping
 * - KTX2 / Basis Universal transcoding integration with WebAssembly worker
 * - Real-world metric UV scaling (PHYSICAL_UV_SCALES)
 * - Triplanar / world-scale UV projection & baked vertex AO helpers
 * - Real-time Weathering Shader Overlay (ground splash grime, rain streaking)
 * - Caches material instances to prevent duplicate allocations per building
 * - Seamless fallback to ProceduralTextureGen if asset load fails
 */
export class MaterialLibrary {
  private static instance: MaterialLibrary;
  private textureLoader: THREE.TextureLoader = new THREE.TextureLoader();
  private ktx2Loader: KTX2Loader | null = null;
  private textureCache: Map<string, THREE.Texture> = new Map();
  private materialCache: Map<string, THREE.MeshStandardMaterial> = new Map();
  private basicMaterialCache: Map<string, THREE.MeshBasicMaterial> = new Map();
  private fallbackMaterials: Set<string> = new Set();
  private realTexturesLoadedCount: number = 0;
  private totalTexturesAttempted: number = 0;
  private maxAnisotropy: number = 16;
  private weatheringIntensity: number = 0.85;
  private sunDirection: THREE.Vector3 = new THREE.Vector3(-0.85, 0.46, 0.22).normalize();
  private readonly wetPuddleUniforms = {
    uWetnessFactor: { value: 0.0 },
    uNightStreetlightBoost: { value: 0.0 },
  };

  public static readonly PHYSICAL_UV_SCALES: Record<string, number> = {
    asphalt: 4.0,
    road_asphalt: 4.0,
    alley: 3.0,
    cycle: 3.0,
    concrete: 3.0,
    concrete_board: 3.0,
    brick: 2.0,
    bata_merah: 2.0,
    plaster: 3.0,
    plester: 3.0,
    stucco: 3.0,
    plester_kasar: 3.0,
    roof_tile: 2.0,
    genteng: 2.0,
    genteng_metal: 2.0,
    spandek: 2.5,
    roof_gravel: 2.0,
    kerikil_atap: 2.0,
    roof_membrane: 3.0,
    membran_atap: 3.0,
    acp: 2.4,
    panel_metal: 2.4,
    keramik_granit: 2.0,
    wood: 2.5,
    paving: 2.0,
    trotoar: 2.0,
    solar_panel: 1.5,
    green_roof: 2.0,
    sedum_roof: 2.0,
    toren_ribbed: 1.0,
    curb: 1.0,
    impostor_facade: 4.0,
    tactile_paving: 1.0,
    stone_candi: 3.0,
    stone_plinth: 3.0,
    metal: 2.0,
    soil: 4.0,
    grass: 4.0,
    sand_beach: 4.0,
    rock_cliff: 3.0,
    highland_granite: 3.0,
    lake_water: 4.0,
  };

  public getPhysicalScale(type: string): number {
    return MaterialLibrary.PHYSICAL_UV_SCALES[type] ?? 2.0;
  }

  /**
   * Initializes KTX2Loader with WebAssembly transcoder path
   */
  public initKTX2(renderer: THREE.WebGLRenderer): void {
    if (typeof window === 'undefined') return;
    if (!this.ktx2Loader) {
      try {
        this.ktx2Loader = new KTX2Loader();
        this.ktx2Loader.setTranscoderPath('/basis/');
        if (renderer && renderer.capabilities) {
          this.ktx2Loader.detectSupport(renderer);
        }
      } catch (e) {
        console.warn('[MaterialLibrary] KTX2Loader initialization warning:', e);
      }
    }
  }

  /**
   * Sets weathering shader intensity across all materials (0.0 = clean, 1.0 = weathered)
   */
  public setWeatheringIntensity(intensity: number): void {
    this.weatheringIntensity = THREE.MathUtils.clamp(intensity, 0, 1);
    for (const mat of this.materialCache.values()) {
      if (mat.userData.parallaxUniforms?.uWeatheringIntensity) {
        mat.userData.parallaxUniforms.uWeatheringIntensity.value = this.weatheringIntensity;
      }
    }
  }

  public getWeatheringIntensity(): number {
    return this.weatheringIntensity;
  }

  /**
   * Automatically calculates and applies world-scale UV coordinates in meters across a geometry.
   * Prevents texture stretching and texture repetition distortions (1 repeat = metersPerRepeat).
   */
  public static applyWorldScaleUVs(geom: THREE.BufferGeometry, metersPerRepeat: number = 3.0): void {
    if (!geom || !geom.attributes || !geom.attributes.position) return;
    const pos = geom.attributes.position;
    if (pos.count === 0) return;

    if (!geom.attributes.normal) {
      geom.computeVertexNormals();
    }
    const norm = geom.attributes.normal;

    let uv = geom.attributes.uv as THREE.BufferAttribute | undefined;
    if (!uv || uv.count !== pos.count) {
      uv = new THREE.BufferAttribute(new Float32Array(pos.count * 2), 2);
      geom.setAttribute('uv', uv);
    }

    const scale = Math.max(0.1, metersPerRepeat);
    const count = pos.count;

    for (let i = 0; i < count; i++) {
      const x = pos.getX(i);
      const y = pos.getY(i);
      const z = pos.getZ(i);

      let nx = 0, ny = 1, nz = 0;
      if (norm) {
        nx = Math.abs(norm.getX(i));
        ny = Math.abs(norm.getY(i));
        nz = Math.abs(norm.getZ(i));
      }

      if (ny >= nx && ny >= nz) {
        uv.setXY(i, x / scale, z / scale);
      } else if (nx >= ny && nx >= nz) {
        uv.setXY(i, z / scale, y / scale);
      } else {
        uv.setXY(i, x / scale, y / scale);
      }
    }
    uv.needsUpdate = true;
  }

  /**
   * Bakes soft contact ambient occlusion into vertex colors (`geom.attributes.color`).
   * Gives natural contact shadows at foundation line, inner crevices, and under canopies.
   */
  public static applyBakedVertexAO(
    geom: THREE.BufferGeometry,
    options: {
      minY?: number;
      fadeHeight?: number;
      baseOcclusion?: number;
    } = {}
  ): void {
    const pos = geom.attributes.position;
    if (!pos) return;
    const count = pos.count;

    geom.computeBoundingBox();
    const bbox = geom.boundingBox;
    const minY = options.minY ?? (bbox ? bbox.min.y : 0);
    const fadeH = options.fadeHeight ?? 1.2;
    const baseAO = options.baseOcclusion ?? 0.65;

    let colorAttr = geom.attributes.color as THREE.BufferAttribute;
    if (!colorAttr || colorAttr.count !== count) {
      const colors = new Float32Array(count * 3);
      colors.fill(1.0);
      colorAttr = new THREE.BufferAttribute(colors, 3);
      geom.setAttribute('color', colorAttr);
    }

    for (let i = 0; i < count; i++) {
      const y = pos.getY(i);
      const heightAboveBase = Math.max(0, y - minY);
      const groundFactor = THREE.MathUtils.clamp(heightAboveBase / fadeH, 0, 1);
      const ao = THREE.MathUtils.lerp(baseAO, 1.0, groundFactor * groundFactor);

      const r = colorAttr.getX(i) * ao;
      const g = colorAttr.getY(i) * ao;
      const b = colorAttr.getZ(i) * ao;
      colorAttr.setXYZ(i, r, g, b);
    }
    colorAttr.needsUpdate = true;
  }

  /**
   * Bakes studio-grade Procedural Contact Ambient Occlusion (15% - 22% darkening) into vertex colors
   * across the bottom 0.35m foundation-to-ground contact band, under roof overhangs, or window recesses.
   */
  public static applyContactAOVertexColors(
    geom: THREE.BufferGeometry,
    options: {
      minY?: number;
      fadeHeight?: number;
      darkening?: number;
      topShadowY?: number;
      topFadeHeight?: number;
    } = {}
  ): THREE.BufferGeometry {
    const pos = geom.attributes.position;
    if (!pos || pos.count === 0) return geom;

    if (!geom.boundingBox) geom.computeBoundingBox();
    const bbox = geom.boundingBox;
    const minY = options.minY ?? (bbox ? bbox.min.y : 0);
    const fadeH = Math.max(0.05, options.fadeHeight ?? 0.35);
    const darkening = THREE.MathUtils.clamp(options.darkening ?? 0.19, 0.15, 0.22);
    const baseAO = 1.0 - darkening;

    const count = pos.count;
    let colorAttr = geom.attributes.color as THREE.BufferAttribute | undefined;
    if (!colorAttr || colorAttr.count !== count) {
      const colors = new Float32Array(count * 3);
      colors.fill(1.0);
      colorAttr = new THREE.BufferAttribute(colors, 3);
      geom.setAttribute('color', colorAttr);
    }

    const hasTopBand = options.topShadowY !== undefined;
    const topY = options.topShadowY ?? 0;
    const topFadeH = Math.max(0.05, options.topFadeHeight ?? 0.35);

    const posArr = pos.array instanceof Float32Array ? pos.array : null;
    const colArr = colorAttr.array instanceof Float32Array ? colorAttr.array : null;
    const core = count >= 512 ? WasmCoreBridge.getShared() : null;

    if (
      core &&
      posArr &&
      colArr &&
      typeof core.exports.mesh_apply_contact_ao === 'function'
    ) {
      const ex = core.exports;
      const maxVerts = ex.mesh_max_verts();
      const baseAOVal = 1.0 - darkening;
      for (let offset = 0; offset < count; offset += maxVerts) {
        const chunkCount = Math.min(maxVerts, count - offset);
        const startF32 = offset * 3;
        const f32Len = chunkCount * 3;
        const wPos = core.f32View(ex.mesh_positions_ptr(), f32Len);
        const wCol = core.f32View(ex.mesh_colors_ptr(), f32Len);
        wPos.set(posArr.subarray(startF32, startF32 + f32Len));
        wCol.set(colArr.subarray(startF32, startF32 + f32Len));
        ex.mesh_apply_contact_ao(
          chunkCount,
          minY,
          fadeH,
          baseAOVal,
          hasTopBand ? 1 : 0,
          topY,
          topFadeH
        );
        colArr.set(core.f32View(ex.mesh_colors_ptr(), f32Len), startF32);
      }
      colorAttr.needsUpdate = true;
      geom.userData = { ...(geom.userData || {}), hasContactAO: true, contactAODarkening: darkening };
      return geom;
    }

    if (posArr && colArr) {
      const invFadeH = 1.0 / fadeH;
      const invTopFadeH = 1.0 / topFadeH;
      const oneMinusBase = 1.0 - baseAO;
      for (let i = 0; i < count; i++) {
        const cBase = i * 3;
        const y = posArr[cBase + 1];
        const distBottom = y > minY ? y - minY : 0;
        const tBottom = distBottom * invFadeH < 1.0 ? distBottom * invFadeH : 1.0;
        const smoothBottom = tBottom * tBottom * (3 - 2 * tBottom);
        let ao = baseAO + oneMinusBase * smoothBottom;

        if (hasTopBand && y <= topY + 0.02) {
          const distTop = topY > y ? topY - y : 0;
          const tTop = distTop * invTopFadeH < 1.0 ? distTop * invTopFadeH : 1.0;
          const smoothTop = tTop * tTop * (3 - 2 * tTop);
          const topAO = baseAO + oneMinusBase * smoothTop;
          if (topAO < ao) ao = topAO;
        }

        colArr[cBase] *= ao;
        colArr[cBase + 1] *= ao;
        colArr[cBase + 2] *= ao;
      }
      colorAttr.needsUpdate = true;
      geom.userData = { ...(geom.userData || {}), hasContactAO: true, contactAODarkening: darkening };
      return geom;
    }

    for (let i = 0; i < count; i++) {
      const y = pos.getY(i);
      const distBottom = Math.max(0, y - minY);
      const tBottom = THREE.MathUtils.clamp(distBottom / fadeH, 0, 1);
      // Smoothstep easing so contact shadow hugs the 0.35m foundation contact tightly
      const smoothBottom = tBottom * tBottom * (3 - 2 * tBottom);
      let ao = THREE.MathUtils.lerp(baseAO, 1.0, smoothBottom);

      if (hasTopBand && y <= topY + 0.02) {
        const distTop = Math.max(0, topY - y);
        const tTop = THREE.MathUtils.clamp(distTop / topFadeH, 0, 1);
        const smoothTop = tTop * tTop * (3 - 2 * tTop);
        ao = Math.min(ao, THREE.MathUtils.lerp(baseAO, 1.0, smoothTop));
      }

      colorAttr.setXYZ(
        i,
        colorAttr.getX(i) * ao,
        colorAttr.getY(i) * ao,
        colorAttr.getZ(i) * ao
      );
    }
    colorAttr.needsUpdate = true;
    geom.userData = { ...(geom.userData || {}), hasContactAO: true, contactAODarkening: darkening };
    return geom;
  }

  /**
   * Returns a pooled subtle Contact AO shadow skirt material (15% - 22% darkening, zero z-fighting, zero glow)
   * used at 0.35m foundation-ground lines, beneath roof overhangs, and inside recessed window reveals.
   */
  public getContactAOSkirtMaterial(darkening: number = 0.19): THREE.MeshStandardMaterial {
    const safeDarkening = THREE.MathUtils.clamp(darkening, 0.15, 0.22);
    const key = `contact_ao_skirt_${safeDarkening.toFixed(2)}`;
    return this.getPooledStandardMaterial(key, () => {
      const mat = new THREE.MeshStandardMaterial({
        color: 0x0a192f,
        roughness: 0.96,
        metalness: 0.0,
        envMap: null,
        envMapIntensity: 0.0,
        emissive: new THREE.Color(0x000000),
        emissiveIntensity: 0.0,
        transparent: true,
        opacity: safeDarkening,
        depthWrite: false,
        side: THREE.DoubleSide,
        polygonOffset: true,
        polygonOffsetFactor: -2,
        polygonOffsetUnits: -2,
      });
      mat.userData.isPorousMatte = true;
      mat.userData.allowEnvMap = false;
      mat.userData.isContactAOSkirt = true;
      mat.userData.aoDarkening = safeDarkening;
      return mat;
    });
  }

  /**
   * Injects smooth low-frequency analytical organic rain puddle patches into wettable ground materials
   * (asphalt, plaza stone, paving) with ZERO high-frequency pixel noise (0 specular fireflies).
   * Completely inactive when uWetnessFactor === 0.
   */
  private injectSmoothOrganicWetnessShader(mat: THREE.MeshStandardMaterial): THREE.MeshStandardMaterial {
    if (mat.userData.hasOrganicWetPuddleShader) return mat;
    mat.userData.hasOrganicWetPuddleShader = true;
    mat.userData.wetPuddleUniforms = this.wetPuddleUniforms;
    const prevOnBeforeCompile = mat.onBeforeCompile;
    mat.customProgramCacheKey = () => 'arscity_smooth_wet_puddle_v5';
    mat.onBeforeCompile = (shader, renderer) => {
      if (prevOnBeforeCompile) {
        prevOnBeforeCompile(shader, renderer);
      }
      shader.uniforms.uWetnessFactor = this.wetPuddleUniforms.uWetnessFactor;
      shader.uniforms.uNightStreetlightBoost = this.wetPuddleUniforms.uNightStreetlightBoost;

      shader.vertexShader = shader.vertexShader.replace(
        '#include <common>',
        `#include <common>
        varying vec3 vWetWorldPos;
        `
      );
      shader.vertexShader = shader.vertexShader.replace(
        '#include <worldpos_vertex>',
        `#include <worldpos_vertex>
        vWetWorldPos = (modelMatrix * vec4(transformed, 1.0)).xyz;
        `
      );

      shader.fragmentShader = shader.fragmentShader.replace(
        '#include <common>',
        `#include <common>
        varying vec3 vWetWorldPos;
        uniform float uWetnessFactor;
        uniform float uNightStreetlightBoost;

        float smoothOrganicPuddleMask(vec2 wp) {
          // Pure low-frequency organic trigonometric basins (wavelength 7m - 14m, zero high-frequency glitter)
          float w1 = sin(wp.x * 0.42 + cos(wp.y * 0.36) * 1.15);
          float w2 = cos(wp.y * 0.48 - sin(wp.x * 0.31) * 1.10);
          float w3 = sin((wp.x + wp.y) * 0.27);
          float field = (w1 * 0.45 + w2 * 0.35 + w3 * 0.20) * 0.5 + 0.5;
          return smoothstep(0.42, 0.78, field);
        }
        `
      );

      shader.fragmentShader = shader.fragmentShader.replace(
        '#include <color_fragment>',
        `#include <color_fragment>
        if (uWetnessFactor > 0.001) {
          float pMask = smoothOrganicPuddleMask(vWetWorldPos.xz);
          // Organic wet patches subtly deepen stone/asphalt absorption without pixel noise
          diffuseColor.rgb *= (1.0 - pMask * 0.12 * uWetnessFactor);
        }
        `
      );

      shader.fragmentShader = shader.fragmentShader.replace(
        '#include <roughnessmap_fragment>',
        `#include <roughnessmap_fragment>
        if (uWetnessFactor > 0.001) {
          float pMask = smoothOrganicPuddleMask(vWetWorldPos.xz);
          float puddleRough = mix(roughnessFactor, max(0.16, roughnessFactor * 0.58), pMask * uWetnessFactor);
          roughnessFactor = puddleRough;
        }
        `
      );

      shader.fragmentShader = shader.fragmentShader.replace(
        '#include <dithering_fragment>',
        `#include <dithering_fragment>
        if (uNightStreetlightBoost > 0.001) {
          float pMask = smoothOrganicPuddleMask(vWetWorldPos.xz);
          // Subtle warm golden streetlight bounce shimmer along wet night asphalt puddles
          gl_FragColor.rgb += vec3(0.06, 0.045, 0.022) * pMask * uNightStreetlightBoost;
        }
        `
      );
    };
    return mat;
  }

  // Shared Singleton Glass Materials for 3-Zone Spatial LOD (Tahap 2 & Tahap 6)
  public readonly kacaDekat: THREE.MeshPhysicalMaterial;
  public readonly kacaJauh: THREE.MeshPhysicalMaterial;
  public readonly kacaJauhOpaque: THREE.MeshPhysicalMaterial;
  private globalEnvMap: THREE.Texture | null = null;

  private constructor() {
    this.globalEnvMap = ProceduralTextureGen.getEnvMapTexture('day', 256, 128);

    this.kacaDekat = new THREE.MeshPhysicalMaterial({
      name: 'kacaDekat',
      color: new THREE.Color(0xdbeafe),
      transparent: true,
      opacity: 0.34,
      roughness: 0.12,
      metalness: 0.05,
      transmission: 0.58,
      ior: 1.52,
      reflectivity: 0.55,
      clearcoat: 0.0,
      envMap: this.globalEnvMap,
      envMapIntensity: 0.35,
      normalMap: null,
      bumpMap: null,
      roughnessMap: null,
      normalScale: new THREE.Vector2(0, 0),
      emissive: new THREE.Color(0x000000),
      emissiveIntensity: 0,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -2,
      polygonOffsetUnits: -2,
    });
    this.kacaDekat.userData.isSharedMaterial = true;
    this.kacaDekat.userData.allowEnvMap = true;

    this.kacaJauh = new THREE.MeshPhysicalMaterial({
      name: 'kacaJauh',
      color: new THREE.Color(0x94a3b8),
      transparent: true,
      opacity: 0.88,
      roughness: 0.12,
      metalness: 0.05,
      transmission: 0.10,
      ior: 1.52,
      reflectivity: 0.55,
      clearcoat: 0.0,
      envMap: this.globalEnvMap,
      envMapIntensity: 0.35,
      normalMap: null,
      bumpMap: null,
      roughnessMap: null,
      normalScale: new THREE.Vector2(0, 0),
      emissive: new THREE.Color(0x000000),
      emissiveIntensity: 0,
      depthWrite: true,
      polygonOffset: true,
      polygonOffsetFactor: -2,
      polygonOffsetUnits: -2,
    });
    this.kacaJauh.userData.isSharedMaterial = true;
    this.kacaJauh.userData.allowEnvMap = true;

    // Distant First-Person (> 110m) solid opaque glass to prevent depth-sorting flicker & transparent overdraw
    this.kacaJauhOpaque = new THREE.MeshPhysicalMaterial({
      name: 'kacaJauhOpaque',
      color: new THREE.Color(0x475569),
      transparent: false,
      opacity: 1.0,
      roughness: 0.12,
      metalness: 0.05,
      reflectivity: 0.55,
      clearcoat: 0.0,
      envMap: this.globalEnvMap,
      envMapIntensity: 0.35,
      normalMap: null,
      bumpMap: null,
      roughnessMap: null,
      normalScale: new THREE.Vector2(0, 0),
      emissive: new THREE.Color(0x000000),
      emissiveIntensity: 0,
      depthWrite: true,
      polygonOffset: true,
      polygonOffsetFactor: -2,
      polygonOffsetUnits: -2,
    });
    this.kacaJauhOpaque.userData.isSharedMaterial = true;
    this.kacaJauhOpaque.userData.allowEnvMap = true;
  }

  public setGlobalEnvMap(envMap: THREE.Texture | null): void {
    const activeEnv = envMap ?? ProceduralTextureGen.getEnvMapTexture('day', 1024, 512);
    if (this.globalEnvMap === activeEnv) return;
    this.globalEnvMap = activeEnv;

    this.kacaDekat.envMap = activeEnv;
    this.kacaDekat.needsUpdate = true;
    this.kacaJauh.envMap = activeEnv;
    this.kacaJauh.needsUpdate = true;
    this.kacaJauhOpaque.envMap = activeEnv;
    this.kacaJauhOpaque.needsUpdate = true;

    for (const mat of this.materialCache.values()) {
      if (mat.userData.isPorousMatte || mat.userData.allowEnvMap !== true) {
        mat.envMap = null;
        if (mat.userData.isPorousMatte) {
          mat.envMapIntensity = 0.0;
        }
      } else {
        mat.envMap = activeEnv;
      }
      mat.needsUpdate = true;
    }
  }

  public getGlobalEnvMap(): THREE.Texture | null {
    if (!this.globalEnvMap) {
      this.globalEnvMap = ProceduralTextureGen.getEnvMapTexture('day', 1024, 512);
    }
    return this.globalEnvMap;
  }

  public static setGlobalEnvMap(envMap: THREE.Texture | null): void {
    MaterialLibrary.getInstance().setGlobalEnvMap(envMap);
  }

  public static getGlobalEnvMap(): THREE.Texture | null {
    return MaterialLibrary.getInstance().getGlobalEnvMap();
  }

  public static getKacaDekat(): THREE.MeshPhysicalMaterial {
    return MaterialLibrary.getInstance().kacaDekat;
  }

  public static getKacaJauh(): THREE.MeshPhysicalMaterial {
    return MaterialLibrary.getInstance().kacaJauh;
  }

  public static getKacaJauhOpaque(): THREE.MeshPhysicalMaterial {
    return MaterialLibrary.getInstance().kacaJauhOpaque;
  }

  public static getInstance(): MaterialLibrary {
    if (!MaterialLibrary.instance) {
      MaterialLibrary.instance = new MaterialLibrary();
    }
    return MaterialLibrary.instance;
  }

  public setMaxAnisotropy(anisotropy: number): void {
    this.maxAnisotropy = Math.max(1, anisotropy);
    for (const tex of this.textureCache.values()) {
      tex.anisotropy = this.maxAnisotropy;
      if (tex.image) {
        tex.needsUpdate = true;
      }
    }
  }

  public setSunDirection(dir: THREE.Vector3): void {
    this.sunDirection.copy(dir).normalize();
    for (const mat of this.materialCache.values()) {
      if (mat.userData.parallaxUniforms?.uSunDirection) {
        mat.userData.parallaxUniforms.uSunDirection.value.copy(this.sunDirection);
      }
    }
  }

  public getSunDirection(): THREE.Vector3 {
    return this.sunDirection.clone();
  }

  /**
   * Tahap 2: Custom GLSL Parallax Relief Mapping & Solar Micro-Self-Shadowing
   * Injects 4-step steep ray-marching against bumpMap heightfield and real-time self-shadowing
   * following Yogyakarta sun trajectory (06:00 - 18:00 WIB).
   */
  /**
   * Tahap 2 & Lapis 2: Distance-Clamped Parallax Relief Mapping & Solar Micro-Self-Shadowing
   * Injects 4-step steep ray-marching against bumpMap heightfield and real-time self-shadowing
   * with distance clamping:
   * - camDist > 45.0m: early exit bypasses raymarching completely (uses standard UVs).
   * - 15.0m < camDist <= 45.0m: smoothly interpolates depth scale to 0.
   * - camDist <= 15.0m: full steep parallax depth relief.
   */
  public injectParallaxReliefShader(material: THREE.MeshStandardMaterial, depthScale: number = 0.05): void {
    material.userData.parallaxScale = depthScale;
    material.userData.sunDirection = this.sunDirection;

    if (material.bumpMap) {
      material.bumpScale = depthScale;
    }

    material.onBeforeCompile = (shader) => {
      shader.uniforms.uParallaxScale = { value: depthScale };
      shader.uniforms.uSunDirection = { value: this.sunDirection };
      shader.uniforms.uWeatheringIntensity = { value: this.weatheringIntensity };
      shader.uniforms.uWetness = { value: this.wetnessFactor };
      material.userData.parallaxUniforms = shader.uniforms;

      shader.vertexShader = shader.vertexShader.replace(
        '#include <common>',
        `#include <common>
        varying vec3 vCustomWorldPos;
        varying vec3 vCustomWorldNormal;
        `
      );

      shader.vertexShader = shader.vertexShader.replace(
        '#include <worldpos_vertex>',
        `#include <worldpos_vertex>
        vCustomWorldPos = (modelMatrix * vec4(transformed, 1.0)).xyz;
        vCustomWorldNormal = normalize(mat3(modelMatrix) * normal);
        `
      );

      shader.fragmentShader = shader.fragmentShader.replace(
        '#include <uv_pars_fragment>',
        `#include <uv_pars_fragment>
        varying vec3 vCustomWorldPos;
        varying vec3 vCustomWorldNormal;
        uniform float uParallaxScale;
        uniform vec3 uSunDirection;
        uniform float uWeatheringIntensity;
        uniform float uWetness;
        `
      );

      shader.fragmentShader = shader.fragmentShader.replace(
        '#include <bumpmap_pars_fragment>',
        `#include <bumpmap_pars_fragment>
        vec2 getDistanceClampedParallaxUv(vec2 uv, vec3 viewPos, float scale, sampler2D heightMap) {
          float camDist = length(viewPos);
          if (camDist > 45.0) return uv;
          float distFactor = 1.0 - smoothstep(15.0, 45.0, camDist);
          float effectiveScale = scale * distFactor;
          if (effectiveScale <= 0.0005) return uv;

          vec3 viewDir = normalize(-viewPos);
          float numLayers = 4.0;
          float layerDepth = 1.0 / numLayers;
          float currentLayerDepth = 0.0;
          vec2 deltaUv = viewDir.xy * effectiveScale / numLayers;
          vec2 currentUv = uv;
          float currentHeight = 1.0 - texture2D(heightMap, currentUv).r;

          for (int i = 0; i < 4; i++) {
            if (currentLayerDepth >= currentHeight) break;
            currentUv -= deltaUv;
            currentHeight = 1.0 - texture2D(heightMap, currentUv).r;
            currentLayerDepth += layerDepth;
          }
          return currentUv;
        }
        `
      );

      shader.fragmentShader = shader.fragmentShader.replace(
        '#include <color_fragment>',
        `#include <color_fragment>
        if (uWeatheringIntensity > 0.001) {
          // 1. Foundation Ground Splash & Grime Gradient (bottom of walls)
          float groundY = vCustomWorldPos.y;
          float grimeSplash = (1.0 - smoothstep(0.05, 1.25, groundY)) * 0.42 * uWeatheringIntensity;
          vec3 grimeSoilColor = vec3(0.55, 0.50, 0.45);
          diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb * grimeSoilColor, grimeSplash);

          // 2. Weathering Rain Streaking Runoff on vertical facades
          if (abs(vCustomWorldNormal.y) < 0.6) {
            float streakFreq = sin(vCustomWorldPos.x * 7.5 + sin(vCustomWorldPos.z * 5.0) * 2.0);
            float streakNoise = fract(sin(dot(floor(vCustomWorldPos.xz * 6.0), vec2(12.9898, 78.233))) * 43758.5453);
            float rainStreak = smoothstep(0.68, 0.98, streakFreq * 0.5 + 0.5) * streakNoise * 0.22 * uWeatheringIntensity;
            diffuseColor.rgb *= (1.0 - rainStreak);
          }
        }
        `
      );
    };
  }

  public isUsingFallback(): boolean {
    return this.fallbackMaterials.size > 0 && this.realTexturesLoadedCount === 0;
  }

  public getLoadedTextureCount(): number {
    return this.realTexturesLoadedCount;
  }

  public getStatusText(): string {
    if (this.realTexturesLoadedCount > 0) {
      return `Tekstur CC0 PBR (${this.realTexturesLoadedCount} peta termuat)`;
    }
    return 'Tekstur Sementara (Prosedural Fallback)';
  }

  private static cachedDummyTexture: THREE.Texture | null = null;

  private createDummyTexture(): THREE.Texture {
    if (MaterialLibrary.cachedDummyTexture) {
      return MaterialLibrary.cachedDummyTexture;
    }
    if (typeof document !== 'undefined') {
      const canvas = document.createElement('canvas');
      canvas.width = 2;
      canvas.height = 2;
      const ctx = canvas.getContext('2d');
      if (ctx) {
        ctx.fillStyle = '#808080';
        ctx.fillRect(0, 0, 2, 2);
      }
      const tex = new THREE.CanvasTexture(canvas);
      tex.needsUpdate = false;
      MaterialLibrary.cachedDummyTexture = tex;
      return tex;
    }
    const tex = new THREE.Texture();
    MaterialLibrary.cachedDummyTexture = tex;
    return tex;
  }

  /**
   * Safe asynchronous texture loader with sRGB / linear handling
   */
  public loadTexture(url: string, isColor: boolean = true, fallbackGen?: () => THREE.Texture): THREE.Texture {
    if (this.textureCache.has(url)) {
      return this.textureCache.get(url)!;
    }

    this.totalTexturesAttempted++;

    // Immediately generate fallback texture with valid image data so WebGLRenderer never complains
    let initialTex: THREE.Texture;
    if (fallbackGen) {
      try {
        initialTex = fallbackGen();
      } catch {
        initialTex = this.createDummyTexture();
      }
    } else {
      initialTex = this.createDummyTexture();
    }

    initialTex.wrapS = THREE.RepeatWrapping;
    initialTex.wrapT = THREE.RepeatWrapping;
    initialTex.repeat.set(1, 1);
    if (isColor) {
      initialTex.colorSpace = THREE.SRGBColorSpace;
    }
    this.textureCache.set(url, initialTex);

    // Stream real CC0 image
    if (typeof window !== 'undefined' && typeof Image !== 'undefined') {
      const applyLoaded = (loadedTex: THREE.Texture) => {
        loadedTex.wrapS = THREE.RepeatWrapping;
        loadedTex.wrapT = THREE.RepeatWrapping;
        loadedTex.repeat.set(1, 1);
        loadedTex.generateMipmaps = true;
        loadedTex.minFilter = THREE.LinearMipmapLinearFilter;
        loadedTex.magFilter = THREE.LinearFilter;
        loadedTex.anisotropy = this.maxAnisotropy;
        loadedTex.colorSpace = isColor ? THREE.SRGBColorSpace : THREE.NoColorSpace;

        initialTex.image = loadedTex.image;
        initialTex.colorSpace = loadedTex.colorSpace;
        initialTex.repeat.set(1, 1);
        initialTex.generateMipmaps = true;
        initialTex.minFilter = loadedTex.minFilter;
        initialTex.magFilter = loadedTex.magFilter;
        initialTex.anisotropy = loadedTex.anisotropy;
        initialTex.needsUpdate = true;

        this.realTexturesLoadedCount++;
      };

      const tryStandard = () => {
        this.textureLoader.load(
          url,
          applyLoaded,
          undefined,
          (err) => {
            console.warn(`[MaterialLibrary] Failed to load real texture at "${url}", using procedural fallback.`, err);
            this.fallbackMaterials.add(url);
          }
        );
      };

      if (this.ktx2Loader && url.endsWith('.ktx2')) {
        this.ktx2Loader.load(url, applyLoaded, undefined, tryStandard);
      } else {
        tryStandard();
      }
    }

    return initialTex;
  }

  /**
   * Static convenience helper to get or create a cached material
   */
  public static get(type: string, options: MaterialOptions = {}): THREE.MeshStandardMaterial {
    return MaterialLibrary.getInstance().getMaterial(type, options);
  }

  /**
   * Instance alias for getMaterial
   */
  public get(type: string, options: MaterialOptions = {}): THREE.MeshStandardMaterial {
    return this.getMaterial(type, options);
  }

  /**
   * Get or create a cached PBR material for the given type and styling
   */
  public getMaterial(type: string, options: MaterialOptions = {}): THREE.MeshStandardMaterial {
    const colorKey = options.color !== undefined ? String(options.color) : 'def';
    const roughKey = options.roughness !== undefined ? options.roughness.toFixed(2) : 'def';
    const metalKey = options.metalness !== undefined ? options.metalness.toFixed(2) : 'def';
    const opacKey = options.opacity !== undefined ? options.opacity.toFixed(2) : '1';
    const cacheKey = `${type}_${colorKey}_${roughKey}_${metalKey}_${opacKey}`;

    if (this.materialCache.has(cacheKey)) {
      return this.materialCache.get(cacheKey)!;
    }

    const mat = this.buildMaterial(type, options);
    if (!mat.normalMap) {
      mat.normalScale?.set(0, 0);
    } else if (mat.normalScale) {
      mat.normalScale.set(
        Math.min(0.40, mat.normalScale.x),
        Math.min(0.40, mat.normalScale.y)
      );
    }
    if (mat.userData.isPorousMatte || mat.userData.allowEnvMap !== true || mat.envMapIntensity === 0) {
      mat.envMap = null;
      if (mat.userData.isPorousMatte) {
        mat.envMapIntensity = 0.0;
      }
    } else if (!mat.envMap && this.globalEnvMap) {
      mat.envMap = this.globalEnvMap;
    }
    if (!mat.name) {
      mat.name = type;
    }
    mat.userData.isSharedMaterial = true;
    this.materialCache.set(cacheKey, mat);
    if (this.wetnessFactor > 0) {
      this.setWetness(this.wetnessFactor);
    }
    return mat;
  }

  private configurePorousMatte(
    mat: THREE.MeshStandardMaterial,
    roughnessVal: number = 0.92,
    normalScaleVal: number = 0.35
  ): THREE.MeshStandardMaterial {
    const safeRough = THREE.MathUtils.clamp(roughnessVal, 0.88, 0.96);
    const safeNormal = THREE.MathUtils.clamp(normalScaleVal, 0.25, 0.40);
    mat.roughness = safeRough;
    mat.metalness = 0.0;
    mat.envMap = null;
    mat.envMapIntensity = 0.0;
    mat.roughnessMap = null;
    mat.bumpMap = null;
    mat.bumpScale = 0.0;
    mat.normalScale = new THREE.Vector2(safeNormal, safeNormal);
    mat.emissive.setHex(0x000000);
    mat.emissiveIntensity = 0.0;
    mat.map?.repeat.set(1, 1);
    mat.normalMap?.repeat.set(1, 1);
    mat.aoMap?.repeat.set(1, 1);
    mat.userData.isPorousMatte = true;
    mat.userData.allowEnvMap = false;
    mat.userData.baseRoughness = safeRough;
    mat.userData.baseMetalness = 0.0;
    mat.userData.baseEnvMapIntensity = 0.0;
    return mat;
  }

  private configureInteriorFloor(mat: THREE.MeshStandardMaterial): THREE.MeshStandardMaterial {
    mat.roughness = 0.50;
    mat.metalness = 0.0;
    mat.roughnessMap = null;
    mat.bumpMap = null;
    mat.bumpScale = 0.0;
    mat.envMap = this.globalEnvMap;
    mat.envMapIntensity = 0.15;
    mat.normalScale = new THREE.Vector2(0.15, 0.15);
    mat.map?.repeat.set(1, 1);
    mat.normalMap?.repeat.set(1, 1);
    mat.aoMap?.repeat.set(1, 1);
    mat.userData.isPorousMatte = false;
    mat.userData.allowEnvMap = true;
    mat.userData.baseRoughness = 0.50;
    mat.userData.baseMetalness = 0.0;
    mat.userData.baseEnvMapIntensity = 0.15;
    return mat;
  }

  /**
   * Generic pooled MeshStandardMaterial accessor keyed by deterministic string key.
   * Ensures custom sub-assemblies never allocate duplicate shader states across buildings.
   */
  public getPooledStandardMaterial(
    key: string,
    factory: () => THREE.MeshStandardMaterial
  ): THREE.MeshStandardMaterial {
    const existing = this.materialCache.get(key);
    if (existing) return existing;
    const mat = factory();
    mat.userData.isSharedMaterial = true;
    this.materialCache.set(key, mat);
    return mat;
  }

  /**
   * Generic pooled MeshBasicMaterial accessor keyed by deterministic string key.
   */
  public getPooledBasicMaterial(
    key: string,
    factory: () => THREE.MeshBasicMaterial
  ): THREE.MeshBasicMaterial {
    const existing = this.basicMaterialCache.get(key);
    if (existing) return existing;
    const mat = factory();
    mat.userData.isSharedMaterial = true;
    this.basicMaterialCache.set(key, mat);
    return mat;
  }

  private buildMaterial(type: string, options: MaterialOptions): THREE.MeshStandardMaterial {
    switch (type) {
      // 1. Aspal Hotmix Jalan Realistis (abu-abu aspal siang natural #38414D, matte 0.90)
      case 'asphalt':
      case 'road_asphalt': {
        const pkg = ProceduralTextureGen.getAsphaltPackage(512);
        const mat = new THREE.MeshStandardMaterial({
          map: pkg.albedo,
          normalMap: pkg.normal,
          aoMap: pkg.ao,
          aoMapIntensity: 0.75,
          color: options.color !== undefined ? new THREE.Color(options.color) : new THREE.Color(0x38414d),
          side: THREE.DoubleSide,
          polygonOffset: true,
          polygonOffsetFactor: -1,
          polygonOffsetUnits: -1,
        });
        const defaultRough = 0.90;
        return this.injectSmoothOrganicWetnessShader(
          this.configurePorousMatte(mat, options.roughness ?? defaultRough, 0.30)
        );
      }

      // 1b. Jalur Sepeda Khusus (Green Hotmix Asphalt)
      case 'cycle':
      case 'cycle_track': {
        const pkg = ProceduralTextureGen.getAsphaltPackage(512);
        const mat = new THREE.MeshStandardMaterial({
          map: pkg.albedo,
          normalMap: pkg.normal,
          aoMap: pkg.ao,
          aoMapIntensity: 0.85,
          color: options.color !== undefined ? new THREE.Color(options.color) : new THREE.Color(0x166534), // Forest green asphalt
          side: THREE.DoubleSide,
          polygonOffset: true,
          polygonOffsetFactor: -1,
          polygonOffsetUnits: -1,
        });
        return this.injectSmoothOrganicWetnessShader(
          this.configurePorousMatte(mat, options.roughness ?? 0.91, 0.30)
        );
      }

      // 1c. Aspal Gang Lingkungan (Darker compact asphalt/communal paving)
      case 'alley':
      case 'road_alley':
      case 'asphalt_alley': {
        const pkg = ProceduralTextureGen.getAsphaltPackage(512);
        const mat = new THREE.MeshStandardMaterial({
          map: pkg.albedo,
          normalMap: pkg.normal,
          aoMap: pkg.ao,
          aoMapIntensity: 0.88,
          color: options.color !== undefined ? new THREE.Color(options.color) : new THREE.Color(0x252628),
          side: THREE.DoubleSide,
          polygonOffset: true,
          polygonOffsetFactor: -1,
          polygonOffsetUnits: -1,
        });
        return this.injectSmoothOrganicWetnessShader(
          this.configurePorousMatte(mat, options.roughness ?? 0.93, 0.30)
        );
      }

      // 2. Beton Struktural & Papan Bekisting
      case 'concrete':
      case 'concrete_board':
      case 'concrete_slab': {
        const pkg = ProceduralTextureGen.getBoardFormedConcretePackage(512);
        const mat = new THREE.MeshStandardMaterial({
          map: pkg.albedo,
          normalMap: pkg.normal,
          aoMap: pkg.ao,
          aoMapIntensity: 0.85,
          color: options.color !== undefined ? new THREE.Color(options.color) : 0xffffff,
        });
        return this.configurePorousMatte(mat, options.roughness ?? 0.90, 0.32);
      }

      // 3. Bata Merah Ekspos
      case 'brick':
      case 'bata_merah': {
        const pkg = ProceduralTextureGen.getBrickPackage(512);
        const mat = new THREE.MeshStandardMaterial({
          map: pkg.albedo,
          normalMap: pkg.normal,
          aoMap: pkg.ao,
          aoMapIntensity: 0.90,
          color: options.color !== undefined ? new THREE.Color(options.color) : 0xffffff,
        });
        return this.configurePorousMatte(mat, options.roughness ?? 0.92, 0.38);
      }

      // 4. Plester Dinding Halus & Tali Air
      case 'impostor_facade': {
        const wallHex =
          typeof options.color === 'string'
            ? options.color
            : typeof options.color === 'number'
            ? `#${options.color.toString(16).padStart(6, '0')}`
            : '#f8fafc';
        const tex = ProceduralTextureGen.getBakedFacadeImpostorTexture(wallHex, 'punched', 512);
        const emissiveTex = ProceduralTextureGen.getBakedFacadeImpostorEmissiveTexture('punched', 512);
        const mat = new THREE.MeshStandardMaterial({
          map: tex,
          emissive: new THREE.Color(0x000000),
          emissiveMap: emissiveTex,
          emissiveIntensity: 0,
        });
        return this.configurePorousMatte(mat, 0.90, 0.25);
      }

      case 'plaster':
      case 'plester':
      case 'wall': {
        const pkg = ProceduralTextureGen.getPlasterPackage(512);
        const mat = new THREE.MeshStandardMaterial({
          map: pkg.albedo,
          normalMap: pkg.normal,
          aoMap: pkg.ao,
          aoMapIntensity: 0.80,
          color: options.color !== undefined ? new THREE.Color(options.color) : 0xf8fafc,
        });
        return this.configurePorousMatte(mat, options.roughness ?? 0.92, 0.28);
      }

      // 5. Genteng Tanah Liat Nusantara
      case 'roof_tile':
      case 'clay_tile':
      case 'genteng':
      case 'terracotta_tile':
      case 'terracotta_tiles': {
        const pkg = ProceduralTextureGen.getTerracottaPackage(512);
        const mat = new THREE.MeshStandardMaterial({
          map: pkg.map,
          normalMap: pkg.normalMap,
          aoMap: pkg.ao,
          aoMapIntensity: 0.95,
          color: options.color !== undefined ? new THREE.Color(options.color) : 0xffffff,
          transparent: false,
          opacity: 1.0,
          depthWrite: true,
        });
        return this.configurePorousMatte(mat, options.roughness ?? 0.90, 0.36);
      }

      // 6a. Lantai Parket Kayu Dalam Ruangan (Subtle interior reflection)
      case 'wood_floor': {
        const pkg = ProceduralTextureGen.getTeakWoodPackage(512);
        const mat = new THREE.MeshStandardMaterial({
          map: pkg.map,
          normalMap: pkg.normalMap,
          aoMap: pkg.ao,
          aoMapIntensity: 0.85,
          color: options.color !== undefined ? new THREE.Color(options.color) : 0xffffff,
          transparent: false,
          opacity: 1.0,
          depthWrite: true,
        });
        return this.configureInteriorFloor(mat);
      }

      // 6b. Kayu Jati Struktural / Fasad / Plafon Atap Eksterior (100% Matte Doff)
      case 'wood':
      case 'wood_slat':
      case 'door_wood': {
        const pkg = ProceduralTextureGen.getTeakWoodPackage(512);
        const mat = new THREE.MeshStandardMaterial({
          map: pkg.map,
          normalMap: pkg.normalMap,
          aoMap: pkg.ao,
          aoMapIntensity: 0.85,
          color: options.color !== undefined ? new THREE.Color(options.color) : 0xffffff,
          transparent: false,
          opacity: 1.0,
          depthWrite: true,
        });
        return this.configurePorousMatte(mat, options.roughness ?? 0.90, 0.30);
      }

      // 7. Rumput Taman Tropis
      case 'grass':
      case 'lawn': {
        const pkg = ProceduralTextureGen.getGrassPackage(512);
        const mat = new THREE.MeshStandardMaterial({
          map: pkg.map,
          normalMap: pkg.normalMap,
          aoMap: pkg.ao,
          aoMapIntensity: 0.80,
          color: options.color !== undefined ? new THREE.Color(options.color) : 0xffffff,
        });
        return this.configurePorousMatte(mat, options.roughness ?? 0.92, 0.28);
      }

      // 7b. Pasir Pantai Keemasan, Tebing Cadas Pegunungan, Granit Puncak, & Air Danau
      case 'sand_beach':
      case 'beach_sand': {
        const pkg = ProceduralTextureGen.getGrassPackage(512);
        const mat = new THREE.MeshStandardMaterial({
          normalMap: pkg.normalMap,
          color: options.color !== undefined ? new THREE.Color(options.color) : new THREE.Color(0xead6b8),
        });
        return this.configurePorousMatte(mat, options.roughness ?? 0.90, 0.25);
      }

      case 'rock_cliff':
      case 'cliff_stone': {
        const pkg = ProceduralTextureGen.getStoneCandiPackage(512);
        const mat = new THREE.MeshStandardMaterial({
          normalMap: pkg.normalMap,
          color: options.color !== undefined ? new THREE.Color(options.color) : new THREE.Color(0x64748b),
        });
        return this.configurePorousMatte(mat, options.roughness ?? 0.92, 0.34);
      }

      case 'highland_granite':
      case 'peak_granite': {
        const pkg = ProceduralTextureGen.getStoneCandiPackage(512);
        const mat = new THREE.MeshStandardMaterial({
          normalMap: pkg.normalMap,
          color: options.color !== undefined ? new THREE.Color(options.color) : new THREE.Color(0x94a3b8),
        });
        return this.configurePorousMatte(mat, options.roughness ?? 0.90, 0.30);
      }

      case 'lake_water': {
        const baseWater = this.getMaterial('water').clone();
        baseWater.color.set(options.color !== undefined ? options.color : 0x0ea5e9);
        baseWater.roughness = options.roughness ?? 0.14;
        baseWater.metalness = options.metalness ?? 0.08;
        baseWater.transparent = true;
        baseWater.opacity = options.opacity ?? 0.86;
        return baseWater;
      }

      // 8. Paving Block Trotoar & Pedestrian
      case 'paving':
      case 'paving_block':
      case 'sidewalk_paving': {
        const pkg = ProceduralTextureGen.getPavingPackage(512);
        const mat = new THREE.MeshStandardMaterial({
          map: pkg.map,
          normalMap: pkg.normalMap,
          aoMap: pkg.ao,
          aoMapIntensity: 0.85,
          color: options.color !== undefined ? new THREE.Color(options.color) : new THREE.Color(0x475569),
          side: THREE.DoubleSide,
          polygonOffset: true,
          polygonOffsetFactor: -1,
          polygonOffsetUnits: -1,
        });
        return this.injectSmoothOrganicWetnessShader(
          this.configurePorousMatte(mat, options.roughness ?? 0.90, 0.34)
        );
      }

      // 9. Plat Trotoar Beton
      case 'trotoar':
      case 'sidewalk':
      case 'sidewalk_curb': {
        const pkg = ProceduralTextureGen.getPavingPackage(512);
        const mat = new THREE.MeshStandardMaterial({
          map: pkg.map,
          normalMap: pkg.normalMap,
          aoMap: pkg.ao,
          aoMapIntensity: 0.85,
          color: options.color !== undefined ? new THREE.Color(options.color) : new THREE.Color(0x475569),
        });
        return this.injectSmoothOrganicWetnessShader(
          this.configurePorousMatte(mat, options.roughness ?? 0.90, 0.34)
        );
      }

      // Tactile Paving Block (Jalur Pemandu Disabilitas Kuning)
      case 'tactile_paving':
      case 'tactile': {
        const pkg = ProceduralTextureGen.getTactilePavingPackage(512);
        const mat = new THREE.MeshStandardMaterial({
          map: pkg.map,
          normalMap: pkg.normalMap,
          aoMap: pkg.ao,
          aoMapIntensity: 0.85,
        });
        return this.configurePorousMatte(mat, 0.88, 0.38);
      }

      // 10. Tanah Subur / Resapan
      case 'soil':
      case 'tanah':
      case 'ground': {
        const fallbackPkg = ProceduralTextureGen.getGrassPackage(512);
        const colorTex = this.loadTexture('/assets/textures/tanah/color.jpg', true, () => fallbackPkg.map);
        const normalTex = this.loadTexture('/assets/textures/tanah/normal.jpg', false, () => fallbackPkg.normalMap);
        const mat = new THREE.MeshStandardMaterial({
          map: colorTex,
          normalMap: normalTex ?? fallbackPkg.normalMap,
        });
        return this.configurePorousMatte(mat, options.roughness ?? 0.96, 0.30);
      }

      // 11a. Batu Alam & Dinding Batu Berfaset (Voronoi / Ashlar Relief)
      case 'stone_wall': {
        const pkg = ProceduralTextureGen.getStoneWallPackage(512);
        const mat = new THREE.MeshStandardMaterial({
          map: pkg.map,
          normalMap: pkg.normalMap,
          aoMap: pkg.ao,
          aoMapIntensity: 0.90,
          color: options.color !== undefined ? new THREE.Color(options.color) : 0xffffff,
          transparent: false,
          opacity: 1.0,
          depthWrite: true,
        });
        return this.configurePorousMatte(mat, options.roughness ?? 0.94, 0.38);
      }

      // 11b. Batu Andesit Pahat & Bakar
      case 'andesite': {
        const pkg = ProceduralTextureGen.getAndesitePackage(512);
        const mat = new THREE.MeshStandardMaterial({
          map: pkg.map,
          normalMap: pkg.normalMap,
          aoMap: pkg.ao,
          aoMapIntensity: 0.90,
          color: options.color !== undefined ? new THREE.Color(options.color) : 0xffffff,
          transparent: false,
          opacity: 1.0,
          depthWrite: true,
        });
        return this.configurePorousMatte(mat, options.roughness ?? 0.93, 0.36);
      }

      // 11c. Batu Kali / Cobblestone Pondasi
      case 'cobble': {
        const pkg = ProceduralTextureGen.getCobblePackage(512);
        const mat = new THREE.MeshStandardMaterial({
          map: pkg.map,
          normalMap: pkg.normalMap,
          aoMap: pkg.ao,
          aoMapIntensity: 0.92,
          color: options.color !== undefined ? new THREE.Color(options.color) : 0xffffff,
          transparent: false,
          opacity: 1.0,
          depthWrite: true,
        });
        return this.configurePorousMatte(mat, options.roughness ?? 0.94, 0.38);
      }

      // 11. Batu Alam & Batu Candi Andesit Yogyakarta
      case 'stone_candi':
      case 'stone_plinth':
      case 'stone':
      case 'batu_alam': {
        const pkg = ProceduralTextureGen.getStoneCandiPackage(512);
        const mat = new THREE.MeshStandardMaterial({
          map: pkg.map,
          normalMap: pkg.normalMap,
          aoMap: pkg.ao,
          aoMapIntensity: 0.90,
          transparent: false,
          opacity: 1.0,
          depthWrite: true,
        });
        return this.configurePorousMatte(mat, options.roughness ?? 0.95, 0.38);
      }

      // Rooster Angin / Breeze Block
      case 'roster':
      case 'breeze_block':
      case 'roster_breeze_block': {
        const pkg = ProceduralTextureGen.getRosterPackage(512);
        const mat = new THREE.MeshStandardMaterial({
          map: pkg.albedo,
          normalMap: pkg.normal,
          aoMap: pkg.ao,
          aoMapIntensity: 0.90,
        });
        return this.configurePorousMatte(mat, 0.91, 0.38);
      }

      // 12. Metal Lembaran / Seng Gelap
      case 'metal':
      case 'zinc_roof':
      case 'dark_zinc':
      case 'dark_metal': {
        const pkg = ProceduralTextureGen.getDarkZincRoofPackage(512);
        const mat = new THREE.MeshStandardMaterial({
          map: pkg.albedo,
          normalMap: pkg.normal,
          roughnessMap: null,
          bumpMap: null,
          aoMap: pkg.ao,
          aoMapIntensity: 0.80,
          normalScale: new THREE.Vector2(0.30, 0.30),
          color: options.color !== undefined ? new THREE.Color(options.color) : 0x383d45,
          emissive: new THREE.Color(0x000000),
          emissiveIntensity: 0.0,
          roughness: options.roughness ?? 0.48,
          metalness: options.metalness ?? 0.55,
          envMap: this.globalEnvMap,
          envMapIntensity: 0.25,
        });
        mat.userData.allowEnvMap = true;
        return mat;
      }

      // 13. Air Genangan / Sungai / Kolam Resapan
      case 'water':
      case 'air': {
        const waterPkg = ProceduralTextureGen.getWaterNormalPackage(512);
        const normalTex = waterPkg.normalMap;
        normalTex.repeat.set(4, 4);

        const mat = new THREE.MeshStandardMaterial({
          normalMap: normalTex,
          normalScale: new THREE.Vector2(0.22, 0.22),
          bumpMap: null,
          roughnessMap: null,
          color: options.color !== undefined ? new THREE.Color(options.color) : new THREE.Color(0x0284c7),
          roughness: 0.20,
          metalness: 0.05,
          envMap: this.globalEnvMap,
          envMapIntensity: 0.42,
          transparent: true,
          opacity: options.opacity ?? 0.82,
        });
        mat.userData.allowEnvMap = true;
        return mat;
      }

      case 'kacaDekat':
        return this.kacaDekat as any;

      case 'kacaJauh':
        return this.kacaJauh as any;

      case 'kacaJauhOpaque':
        return this.kacaJauhOpaque as any;

      // Architectural PBR Glass (Clean Optically Flat Sky Glass)
      case 'glass':
      case 'window_glass':
      case 'curtain_wall_glass':
      case 'balcony_glass':
      case 'glass_balustrade':
      case 'storefront_glass':
      case 'glass_facade':
      case 'kaca':
      case 'glass_lit':
      case 'glass_lit_soft':
      case 'architectural_glass': {
        const isNight = this.nightGlowFactor > 0.01;
        const isBalconyGlass = type === 'balcony_glass' || type === 'glass_balustrade';
        const isSoft3000K = type === 'glass_lit_soft';
        const isPrimary2700K = type === 'glass_lit';
        const nightEmissiveHex = isBalconyGlass ? 0x000000 : isPrimary2700K ? 0xffd28e : 0xffe8b8;
        const nightMaxIntensity = isBalconyGlass ? 0 : isPrimary2700K ? 0.65 : isSoft3000K ? 0.45 : 0.45;
        const nightOpacity = isBalconyGlass ? 0.42 : isSoft3000K ? 0.82 : 0.88;
        const mat = new THREE.MeshPhysicalMaterial({
          name: type,
          color: options.color !== undefined ? new THREE.Color(options.color) : new THREE.Color(0xdbeafe),
          roughness: 0.12,
          metalness: 0.05,
          transparent: options.transparent ?? true,
          opacity: options.opacity ?? (isNight ? THREE.MathUtils.lerp(0.45, nightOpacity, this.nightGlowFactor) : 0.45),
          transmission: options.transparent === false ? 0 : 0.58,
          ior: 1.52,
          reflectivity: 0.55,
          clearcoat: 0.0,
          envMap: this.globalEnvMap,
          envMapIntensity: isNight ? THREE.MathUtils.lerp(0.35, 0.18, this.nightGlowFactor) : 0.35,
          normalMap: null,
          bumpMap: null,
          roughnessMap: null,
          normalScale: new THREE.Vector2(0, 0),
          emissive: new THREE.Color(isNight && !isBalconyGlass ? nightEmissiveHex : 0x000000),
          emissiveIntensity: isNight ? this.nightGlowFactor * nightMaxIntensity : 0,
          depthWrite: options.transparent === false,
          polygonOffset: true,
          polygonOffsetFactor: -2,
          polygonOffsetUnits: -2,
        });
        mat.userData.allowEnvMap = true;
        return mat;
      }

      // Ultra-clear curtain/skylight architectural glazing (pooled, no per-building material alloc)
      case 'ultra_glass':
      case 'emerald_dome': {
        const defaultTint = type === 'emerald_dome' ? 0xa7f3d0 : 0xdbeafe;
        const isNight = this.nightGlowFactor > 0.01;
        const mat = new THREE.MeshPhysicalMaterial({
          name: type,
          color: options.color !== undefined ? new THREE.Color(options.color) : new THREE.Color(defaultTint),
          roughness: 0.12,
          metalness: 0.05,
          transparent: true,
          opacity: options.opacity ?? 0.42,
          transmission: 0.55,
          ior: 1.52,
          reflectivity: 0.55,
          clearcoat: 0.0,
          envMap: this.globalEnvMap,
          envMapIntensity: isNight ? THREE.MathUtils.lerp(0.35, 0.18, this.nightGlowFactor) : 0.35,
          normalMap: null,
          bumpMap: null,
          roughnessMap: null,
          normalScale: new THREE.Vector2(0, 0),
          emissive: new THREE.Color(0x000000),
          emissiveIntensity: 0,
          depthWrite: false,
          polygonOffset: true,
          polygonOffsetFactor: -2,
          polygonOffsetUnits: -2,
        });
        mat.userData.allowEnvMap = true;
        return mat;
      }

      // Unlit Night Window Pane (Dim / Sleeping Interior)
      case 'glass_dark': {
        const isNight = this.nightGlowFactor > 0.01;
        const mat = new THREE.MeshPhysicalMaterial({
          name: 'glass_dark',
          color: options.color !== undefined ? new THREE.Color(options.color) : new THREE.Color(0x0f172a),
          roughness: 0.12,
          metalness: 0.05,
          transparent: true,
          opacity: options.opacity ?? (isNight ? THREE.MathUtils.lerp(0.50, 0.88, this.nightGlowFactor) : 0.50),
          transmission: 0.25,
          ior: 1.52,
          reflectivity: 0.55,
          clearcoat: 0.0,
          envMap: this.globalEnvMap,
          envMapIntensity: isNight ? THREE.MathUtils.lerp(0.35, 0.14, this.nightGlowFactor) : 0.35,
          normalMap: null,
          bumpMap: null,
          roughnessMap: null,
          normalScale: new THREE.Vector2(0, 0),
          emissive: new THREE.Color(0x000000),
          emissiveIntensity: 0,
          depthWrite: false,
          polygonOffset: true,
          polygonOffsetFactor: -2,
          polygonOffsetUnits: -2,
        });
        mat.userData.allowEnvMap = true;
        return mat;
      }

      // Warm Architectural Lighting Apertures, Street Lamps & Entrance Canopy Lights (2700K)
      case 'lamp_glow':
      case 'warm_light':
      case 'warm_led':
      case 'warm_uplight': {
        const glow = this.nightGlowFactor;
        const isNight = glow > 0.01;
        return new THREE.MeshStandardMaterial({
          color: options.color !== undefined ? new THREE.Color(options.color) : new THREE.Color(isNight ? 0xfff3d1 : 0x94a3b8),
          roughness: 0.2,
          metalness: 0.1,
          emissive: new THREE.Color(isNight ? 0xffd28e : 0x000000),
          emissiveIntensity: isNight ? (type === 'warm_uplight' ? glow * 0.75 : glow * 1.15) : 0,
          transparent: type === 'warm_uplight',
          opacity: type === 'warm_uplight' ? 0.90 : 1.0,
          polygonOffset: true,
          polygonOffsetFactor: -2,
          polygonOffsetUnits: -2,
        });
      }

      case 'indicator_led':
      case 'infiltration_glow': {
        const emissiveHex = type === 'infiltration_glow' ? 0x0ea5e9 : 0xfbbf24;
        return new THREE.MeshStandardMaterial({
          color: options.color !== undefined ? new THREE.Color(options.color) : new THREE.Color(emissiveHex),
          roughness: 0.2,
          metalness: 0.1,
          emissive: new THREE.Color(emissiveHex),
          emissiveIntensity: type === 'infiltration_glow' ? 0.75 : 0.8,
          transparent: type === 'infiltration_glow',
          opacity: options.opacity ?? (type === 'infiltration_glow' ? 0.7 : 1.0),
        });
      }

      // Window / Door Frame & Mullions (Satin Powder-Coated Dark Architectural Aluminum, strictly non-emissive)
      case 'frame':
      case 'dark_aluminum':
      case 'mullion': {
        return new THREE.MeshStandardMaterial({
          color: options.color !== undefined ? new THREE.Color(options.color) : 0x1e293b,
          roughness: 0.48,
          metalness: 0.55,
          envMapIntensity: 0.12,
          emissive: new THREE.Color(0x000000),
          emissiveIntensity: 0,
          normalScale: new THREE.Vector2(0, 0),
          polygonOffset: true,
          polygonOffsetFactor: -1,
          polygonOffsetUnits: -1,
        });
      }

      // Floor Belt / Fascia Band (strictly non-emissive)
      case 'floor_belt': {
        const mat = new THREE.MeshStandardMaterial({
          color: options.color !== undefined ? new THREE.Color(options.color) : 0xe2e8f0,
          emissive: new THREE.Color(0x000000),
          emissiveIntensity: 0,
          polygonOffset: true,
          polygonOffsetFactor: -2,
          polygonOffsetUnits: -2,
        });
        return this.configurePorousMatte(mat, 0.90, 0.28);
      }

      // Road Lane & Crosswalk Markings (polygonOffset enabled to eliminate road surface z-fighting)
      case 'road_marking':
      case 'marking': {
        const mat = new THREE.MeshStandardMaterial({
          color: options.color !== undefined ? new THREE.Color(options.color) : 0xf8fafc,
          polygonOffset: true,
          polygonOffsetFactor: -2,
          polygonOffsetUnits: -2,
        });
        return this.configurePorousMatte(mat, 0.90, 0.25);
      }

      // Pooled ceramic grid tiles for CAD & interior slabs (cached per color)
      case 'ceramic_grid': {
        const hex = typeof options.color === 'string' ? options.color : '#f1f5f9';
        const texKey = `ceramic_grid_${hex}`;
        let tex = this.textureCache.get(texKey);
        if (!tex && typeof document !== 'undefined') {
          const canvas = document.createElement('canvas');
          canvas.width = 256;
          canvas.height = 256;
          const ctx = canvas.getContext('2d');
          if (ctx) {
            ctx.fillStyle = hex;
            ctx.fillRect(0, 0, 256, 256);
            ctx.strokeStyle = 'rgba(0,0,0,0.08)';
            ctx.lineWidth = 2;
            for (let x = 0; x <= 256; x += 64) {
              ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, 256); ctx.stroke();
            }
            for (let y = 0; y <= 256; y += 64) {
              ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(256, y); ctx.stroke();
            }
          }
          const cTex = ProceduralTextureGen.configureHDTexture(new THREE.CanvasTexture(canvas), true);
          tex = cTex;
          this.textureCache.set(texKey, cTex);
        }
        const tilePkg = ProceduralTextureGen.getTilePackage(512);
        const mat = new THREE.MeshStandardMaterial({
          map: tex ?? tilePkg.map,
          normalMap: tilePkg.normalMap,
          color: 0xffffff,
          transparent: false,
          opacity: 1.0,
          depthWrite: true,
        });
        return this.configureInteriorFloor(mat);
      }

      // 22. Rolling Door Ruko (Commercial Steel Rolling Door)
      case 'rolling_door':
      case 'shutter_door': {
        const pkg = ProceduralTextureGen.getRollingDoorPackage(512);
        const mat = new THREE.MeshStandardMaterial({
          map: pkg.albedo,
          normalMap: pkg.normal,
          roughnessMap: null,
          bumpMap: null,
          normalScale: new THREE.Vector2(0.35, 0.35),
          color: options.color !== undefined ? new THREE.Color(options.color) : 0xffffff,
          roughness: options.roughness ?? 0.48,
          metalness: options.metalness ?? 0.55,
          envMap: this.globalEnvMap,
          envMapIntensity: 0.20,
          polygonOffset: true,
          polygonOffsetFactor: -1,
          polygonOffsetUnits: -1,
        });
        mat.userData.allowEnvMap = true;
        return mat;
      }

      // 23. Awning Fabric (Commercial Canopy Canvas)
      case 'awning':
      case 'awning_fabric': {
        const pkg = ProceduralTextureGen.getAwningStripesPackage(512);
        const mat = new THREE.MeshStandardMaterial({
          map: pkg.albedo,
          normalMap: pkg.normal,
          side: THREE.DoubleSide,
        });
        return this.configurePorousMatte(mat, options.roughness ?? 0.94, 0.28);
      }

      // 24. Papan Nama Toko (Storefront Commercial Signage - warm backlit, never cyan neon)
      case 'storefront_sign':
      case 'store_sign': {
        const numericSeed = typeof options.color === 'number'
          ? options.color
          : typeof options.color === 'string'
          ? Array.from(options.color).reduce((acc, ch) => acc + ch.charCodeAt(0), 0)
          : 0;
        const tex = ProceduralTextureGen.getStoreSignboardTexture(numericSeed);
        const isNight = this.nightGlowFactor > 0.01;
        return new THREE.MeshStandardMaterial({
          map: tex,
          roughness: 0.48,
          metalness: 0.04,
          emissive: new THREE.Color(0xffe4b5),
          emissiveMap: tex,
          emissiveIntensity: isNight ? 0.10 + this.nightGlowFactor * 0.95 : 0.0,
          polygonOffset: true,
          polygonOffsetFactor: -2,
          polygonOffsetUnits: -2,
        });
      }

      // Foliage (Leaves & Plants, pooled across all urban trees & shrubs)
      case 'foliage':
      case 'foliage_canopy':
      case 'shrub_foliage': {
        const tex = ProceduralTextureGen.getFoliageTexture(256);
        const mat = new THREE.MeshStandardMaterial({
          map: tex,
          color: options.color !== undefined ? new THREE.Color(options.color) : 0x22c55e,
        });
        this.configurePorousMatte(mat, options.roughness ?? 0.90, 0.25);
        applyWindShader(mat);
        return mat;
      }

      // Weathered Corten Steel (Wayang Gunungan & Modern Public Art)
      case 'corten_steel':
      case 'corten': {
        const pkg = ProceduralTextureGen.getCortenSteelPackage(512);
        const mat = new THREE.MeshStandardMaterial({
          map: pkg.albedo,
          normalMap: pkg.normal,
          roughnessMap: null,
          bumpMap: null,
          aoMap: pkg.ao,
          aoMapIntensity: 0.85,
          normalScale: new THREE.Vector2(0.32, 0.32),
          color: options.color !== undefined ? new THREE.Color(options.color) : 0xffffff,
          roughness: options.roughness ?? 0.78,
          metalness: options.metalness ?? 0.35,
          envMap: this.globalEnvMap,
          envMapIntensity: 0.15,
        });
        mat.userData.allowEnvMap = true;
        return mat;
      }

      // Terrazzo Matrix (Malioboro Bollards, Planters, Urban Furniture, Interior Floors)
      case 'terrazzo':
      case 'teraso':
      case 'stone_terrazzo': {
        const pkg = ProceduralTextureGen.getTerrazzoPackage(512);
        const mat = new THREE.MeshStandardMaterial({
          map: pkg.albedo,
          normalMap: pkg.normal,
          aoMap: pkg.ao,
          aoMapIntensity: 0.75,
          color: options.color !== undefined ? new THREE.Color(options.color) : 0xffffff,
        });
        return this.configureInteriorFloor(mat);
      }

      // Polished Black Granite & Nero Assoluto (Sculpture Plinths & Fountains)
      case 'granite':
      case 'black_granite':
      case 'black_marble': {
        const pkg = ProceduralTextureGen.getGranitePackage(512);
        const mat = new THREE.MeshStandardMaterial({
          map: pkg.albedo,
          normalMap: pkg.normal,
          aoMap: pkg.ao,
          aoMapIntensity: 0.80,
          color: options.color !== undefined ? new THREE.Color(options.color) : 0xffffff,
        });
        return this.configureInteriorFloor(mat);
      }

      // Organic Tree Bark
      case 'bark':
      case 'tree_bark': {
        const pkg = ProceduralTextureGen.getBarkPackage(512);
        const mat = new THREE.MeshStandardMaterial({
          map: pkg.albedo,
          normalMap: pkg.normal,
          aoMap: pkg.ao,
          aoMapIntensity: 0.90,
          color: options.color !== undefined ? new THREE.Color(options.color) : 0xffffff,
        });
        return this.configurePorousMatte(mat, options.roughness ?? 0.94, 0.38);
      }

      // Gold Leaf & Brass (Tugu Jogja Pinnacle & Clock Tower Accents)
      case 'gold_leaf':
      case 'gold':
      case 'brass': {
        return new THREE.MeshStandardMaterial({
          color: options.color !== undefined ? new THREE.Color(options.color) : 0xf59e0b,
          roughness: options.roughness ?? 0.22,
          metalness: options.metalness ?? 0.88,
        });
      }

      // Polished Chrome & Kinetic Steel
      case 'kinetic_metal':
      case 'chrome':
      case 'polished_steel': {
        return new THREE.MeshStandardMaterial({
          color: options.color !== undefined ? new THREE.Color(options.color) : 0xe2e8f0,
          roughness: options.roughness ?? 0.15,
          metalness: options.metalness ?? 0.92,
        });
      }

      // 14. Kerikil Atap Datar (Flat Roof Gravel)
      case 'roof_gravel':
      case 'kerikil_atap':
      case 'gravel': {
        const colorTex = this.loadTexture('/assets/textures/kerikil_atap/color.jpg', true, () => ProceduralTextureGen.getRoofGravelPackage(512).albedo);
        const normalTex = this.loadTexture('/assets/textures/kerikil_atap/normal.jpg', false, () => ProceduralTextureGen.getRoofGravelPackage(512).normal);

        const mat = new THREE.MeshStandardMaterial({
          map: colorTex,
          normalMap: normalTex,
          color: options.color !== undefined ? new THREE.Color(options.color) : 0xffffff,
        });
        return this.configurePorousMatte(mat, options.roughness ?? 0.94, 0.35);
      }

      // 15. Membran Kedap Air Atap Datar (Waterproof Roof Membrane)
      case 'roof_membrane':
      case 'membran_atap':
      case 'membrane': {
        const colorTex = this.loadTexture('/assets/textures/membran_atap/color.jpg', true, () => ProceduralTextureGen.getRoofMembranePackage(512).albedo);
        const normalTex = this.loadTexture('/assets/textures/membran_atap/normal.jpg', false, () => ProceduralTextureGen.getRoofMembranePackage(512).normal);

        const mat = new THREE.MeshStandardMaterial({
          map: colorTex,
          normalMap: normalTex,
          color: options.color !== undefined ? new THREE.Color(options.color) : 0xffffff,
        });
        return this.configurePorousMatte(mat, options.roughness ?? 0.89, 0.28);
      }

      // 16. Atap Spandek Baja Bergelombang (Corrugated Metal Roof)
      case 'spandek':
      case 'corrugated_metal':
      case 'spandek_roof': {
        const colorTex = this.loadTexture('/assets/textures/spandek/color.jpg', true, () => ProceduralTextureGen.getSpandekPackage(512).albedo);
        const normalTex = this.loadTexture('/assets/textures/spandek/normal.jpg', false, () => ProceduralTextureGen.getSpandekPackage(512).normal);

        const mat = new THREE.MeshStandardMaterial({
          map: colorTex,
          normalMap: normalTex,
          roughnessMap: null,
          bumpMap: null,
          normalScale: new THREE.Vector2(0.35, 0.35),
          color: options.color !== undefined ? new THREE.Color(options.color) : 0xffffff,
          roughness: options.roughness ?? 0.45,
          metalness: options.metalness ?? 0.55,
          envMap: this.globalEnvMap,
          envMapIntensity: 0.20,
        });
        mat.userData.allowEnvMap = true;
        return mat;
      }

      // 17. Genteng Metal Pasir Modern (Metal Roofing Tiles)
      case 'genteng_metal':
      case 'metal_tile':
      case 'metal_roof_tile': {
        const colorTex = this.loadTexture('/assets/textures/genteng_metal/color.jpg', true, () => ProceduralTextureGen.getMetalTilePackage(512).albedo);
        const normalTex = this.loadTexture('/assets/textures/genteng_metal/normal.jpg', false, () => ProceduralTextureGen.getMetalTilePackage(512).normal);

        const mat = new THREE.MeshStandardMaterial({
          map: colorTex,
          normalMap: normalTex,
          roughnessMap: null,
          bumpMap: null,
          normalScale: new THREE.Vector2(0.32, 0.32),
          color: options.color !== undefined ? new THREE.Color(options.color) : 0xffffff,
          roughness: options.roughness ?? 0.78,
          metalness: options.metalness ?? 0.25,
          envMap: this.globalEnvMap,
          envMapIntensity: 0.10,
        });
        mat.userData.allowEnvMap = true;
        return mat;
      }

      // 18. Panel Aluminium Komposit (ACP Cladding)
      case 'acp':
      case 'panel_metal':
      case 'acp_cladding': {
        const colorTex = this.loadTexture('/assets/textures/acp/color.jpg', true, () => ProceduralTextureGen.getAcpPackage(512).albedo);
        const normalTex = this.loadTexture('/assets/textures/acp/normal.jpg', false, () => ProceduralTextureGen.getAcpPackage(512).normal);

        const mat = new THREE.MeshStandardMaterial({
          map: colorTex,
          normalMap: normalTex,
          roughnessMap: null,
          bumpMap: null,
          normalScale: new THREE.Vector2(0.28, 0.28),
          color: options.color !== undefined ? new THREE.Color(options.color) : 0xffffff,
          emissive: new THREE.Color(0x000000),
          emissiveIntensity: 0.0,
          roughness: options.roughness ?? 0.42,
          metalness: options.metalness ?? 0.45,
          envMap: this.globalEnvMap,
          envMapIntensity: 0.22,
        });
        mat.userData.allowEnvMap = true;
        return mat;
      }

      // 19. Keramik & Granit Dinding (Wall Ceramic/Granite Tiles)
      case 'keramik_granit':
      case 'wall_tiles':
      case 'granite_wall': {
        const colorTex = this.loadTexture('/assets/textures/keramik_granit/color.jpg', true, () => ProceduralTextureGen.getGranitePackage(512).albedo);
        const normalTex = this.loadTexture('/assets/textures/keramik_granit/normal.jpg', false, () => ProceduralTextureGen.getGranitePackage(512).normal);

        const mat = new THREE.MeshStandardMaterial({
          map: colorTex,
          normalMap: normalTex,
          color: options.color !== undefined ? new THREE.Color(options.color) : 0xffffff,
        });
        return this.configureInteriorFloor(mat);
      }

      // 20. Plester Dinding Kasar & Stucco (Textured Exterior Plaster)
      case 'plester_kasar':
      case 'stucco':
      case 'stucco_rough': {
        const colorTex = this.loadTexture('/assets/textures/plester_kasar/color.jpg', true, () => ProceduralTextureGen.getStuccoPackage(512).albedo);
        const normalTex = this.loadTexture('/assets/textures/plester_kasar/normal.jpg', false, () => ProceduralTextureGen.getStuccoPackage(512).normal);

        const mat = new THREE.MeshStandardMaterial({
          map: colorTex,
          normalMap: normalTex,
          color: options.color !== undefined ? new THREE.Color(options.color) : 0xf1f5f9,
        });
        return this.configurePorousMatte(mat, options.roughness ?? 0.92, 0.32);
      }

      // 21. Kerb Beton Trotoar (Concrete Curb)
      case 'curb':
      case 'kerb':
      case 'concrete_curb': {
        const colorTex = this.loadTexture('/assets/textures/trotoar/color.jpg', true, () => ProceduralTextureGen.getCurbPackage(512).albedo);
        const normalTex = this.loadTexture('/assets/textures/trotoar/normal.jpg', false, () => ProceduralTextureGen.getCurbPackage(512).normal);

        const mat = new THREE.MeshStandardMaterial({
          map: colorTex,
          normalMap: normalTex,
          color: options.color !== undefined ? new THREE.Color(options.color) : 0x9e9e9e,
        });
        return this.configurePorousMatte(mat, options.roughness ?? 0.90, 0.30);
      }

      // 22. Photovoltaic Solar Panel (Monocrystalline Silicon)
      case 'solar_panel':
      case 'solar_cell':
      case 'solar_pv': {
        const pkg = ProceduralTextureGen.getSolarPanelPackage(512);
        const mat = new THREE.MeshStandardMaterial({
          map: pkg.albedo,
          normalMap: pkg.normal,
          roughnessMap: null,
          bumpMap: null,
          normalScale: new THREE.Vector2(0.25, 0.25),
          color: options.color !== undefined ? new THREE.Color(options.color) : 0xffffff,
          roughness: options.roughness ?? 0.18,
          metalness: options.metalness ?? 0.75,
          envMap: this.globalEnvMap,
          envMapIntensity: 0.30,
        });
        mat.userData.allowEnvMap = true;
        return mat;
      }

      // 23. Tangki Air Toren Nusantara (Orange PE Tank)
      case 'toren_orange':
      case 'toren_air': {
        const pkg = ProceduralTextureGen.getTorenRibbedPackage(512);
        return new THREE.MeshStandardMaterial({
          bumpMap: null,
          roughnessMap: null,
          normalMap: pkg.normal,
          normalScale: new THREE.Vector2(0.32, 0.32),
          color: options.color !== undefined ? new THREE.Color(options.color) : 0xea580c,
          roughness: options.roughness ?? 0.35,
          metalness: options.metalness ?? 0.04,
        });
      }

      // 24. Tangki Air Toren Biru (Blue PE Tank)
      case 'toren_blue': {
        const pkg = ProceduralTextureGen.getTorenRibbedPackage(512);
        return new THREE.MeshStandardMaterial({
          bumpMap: null,
          roughnessMap: null,
          normalMap: pkg.normal,
          normalScale: new THREE.Vector2(0.32, 0.32),
          color: options.color !== undefined ? new THREE.Color(options.color) : 0x0284c7,
          roughness: options.roughness ?? 0.35,
          metalness: options.metalness ?? 0.04,
        });
      }

      // 25. Tangki Air Toren Stainless Steel
      case 'toren_stainless': {
        const pkg = ProceduralTextureGen.getTorenRibbedPackage(512);
        const mat = new THREE.MeshStandardMaterial({
          bumpMap: null,
          roughnessMap: null,
          normalMap: pkg.normal,
          normalScale: new THREE.Vector2(0.28, 0.28),
          color: options.color !== undefined ? new THREE.Color(options.color) : 0xe2e8f0,
          roughness: options.roughness ?? 0.18,
          metalness: options.metalness ?? 0.92,
          envMap: this.globalEnvMap,
          envMapIntensity: 0.30,
        });
        mat.userData.allowEnvMap = true;
        return mat;
      }

      // 26. Atap Hijau Sedum (Living Green Roof)
      case 'green_roof':
      case 'sedum_roof': {
        const pkg = ProceduralTextureGen.getSedumGreenRoofPackage(512);
        const mat = new THREE.MeshStandardMaterial({
          map: pkg.albedo,
          normalMap: pkg.normal,
          color: options.color !== undefined ? new THREE.Color(options.color) : 0xffffff,
        });
        return this.configurePorousMatte(mat, options.roughness ?? 0.92, 0.32);
      }

      // 27. Baja Galvanis Struktur Peralatan Atap (Galvanized Steel Frame)
      case 'galvanized_steel':
      case 'steel_frame': {
        return new THREE.MeshStandardMaterial({
          color: options.color !== undefined ? new THREE.Color(options.color) : 0x94a3b8,
          roughness: options.roughness ?? 0.38,
          metalness: options.metalness ?? 0.78,
        });
      }

      // 28. Unit HVAC / Chiller Komersial
      case 'hvac_unit':
      case 'hvac_chiller':
      case 'chiller': {
        return new THREE.MeshStandardMaterial({
          color: options.color !== undefined ? new THREE.Color(options.color) : 0x64748b,
          roughness: options.roughness ?? 0.42,
          metalness: options.metalness ?? 0.45,
        });
      }

      // 29. Contact Shadow Blob Decal
      case 'contact_shadow': {
        const tex = ProceduralTextureGen.getContactShadowTexture(256);
        const mat = new THREE.MeshStandardMaterial({
          map: tex,
          transparent: true,
          opacity: options.opacity ?? 0.65,
          depthWrite: false,
          polygonOffset: true,
          polygonOffsetFactor: -1,
          polygonOffsetUnits: -1,
        });
        return this.configurePorousMatte(mat, 0.96, 0.25);
      }

      // 30. Marka Parkir & Jalan (Road/Parking Striping)
      case 'marking_white': {
        const mat = new THREE.MeshStandardMaterial({
          color: options.color !== undefined ? new THREE.Color(options.color) : 0xf8fafc,
          polygonOffset: true,
          polygonOffsetFactor: -1,
          polygonOffsetUnits: -1,
        });
        return this.configurePorousMatte(mat, 0.90, 0.25);
      }

      case 'marking_yellow': {
        const mat = new THREE.MeshStandardMaterial({
          color: options.color !== undefined ? new THREE.Color(options.color) : 0xfacc15,
          polygonOffset: true,
          polygonOffsetFactor: -1,
          polygonOffsetUnits: -1,
        });
        return this.configurePorousMatte(mat, 0.90, 0.25);
      }

      // 31. Material Internal Furnitur & Plaza First-Person (Dark Wood, Fabric, Ceramic Tile, Plaza Stone)
      case 'dark_wood': {
        const pkg = ProceduralTextureGen.getDarkWoodPackage(512);
        const mat = new THREE.MeshStandardMaterial({
          map: pkg.map,
          normalMap: pkg.normalMap,
          color: options.color !== undefined ? new THREE.Color(options.color) : 0x5c341a,
          transparent: false,
          opacity: 1.0,
          depthWrite: true,
        });
        return this.configureInteriorFloor(mat);
      }

      case 'fabric': {
        const pkg = ProceduralTextureGen.getAwningStripesPackage(512);
        const mat = new THREE.MeshStandardMaterial({
          normalMap: pkg.normalMap,
          color: options.color !== undefined ? new THREE.Color(options.color) : 0x94a3b8,
          transparent: false,
          opacity: 1.0,
          depthWrite: true,
        });
        return this.configurePorousMatte(mat, options.roughness ?? 0.95, 0.25);
      }

      case 'tile':
      case 'marble_floor':
      case 'marble':
      case 'polished_concrete': {
        const pkg = ProceduralTextureGen.getTilePackage(512);
        const mat = new THREE.MeshStandardMaterial({
          map: pkg.map,
          normalMap: pkg.normalMap,
          color: options.color !== undefined ? new THREE.Color(options.color) : 0xffffff,
          transparent: false,
          opacity: 1.0,
          depthWrite: true,
        });
        return this.configureInteriorFloor(mat);
      }

      case 'plaza_stone': {
        const pkg = ProceduralTextureGen.getPlazaStonePackage(512);
        const mat = new THREE.MeshStandardMaterial({
          map: pkg.map,
          normalMap: pkg.normalMap,
          aoMap: pkg.ao,
          aoMapIntensity: 0.88,
          color: options.color !== undefined ? new THREE.Color(options.color) : 0xffffff,
          transparent: false,
          opacity: 1.0,
          depthWrite: true,
        });
        return this.injectSmoothOrganicWetnessShader(
          this.configurePorousMatte(mat, options.roughness ?? 0.90, 0.35)
        );
      }

      default: {
        const pkg = ProceduralTextureGen.getPlasterPackage(512);
        const mat = new THREE.MeshStandardMaterial({
          map: pkg.map,
          normalMap: pkg.normalMap,
          color: options.color !== undefined ? new THREE.Color(options.color) : 0x94a3b8,
        });
        return this.configurePorousMatte(mat, options.roughness ?? 0.90, 0.28);
      }
    }
  }

  /**
   * Preload all key textures on startup
   */
  public preloadTextures(): void {
    const keyMaterials = [
      'asphalt',
      'concrete',
      'brick',
      'plaster',
      'plester_kasar',
      'roof_tile',
      'genteng_metal',
      'spandek',
      'roof_gravel',
      'roof_membrane',
      'acp',
      'keramik_granit',
      'curb',
      'wood',
      'grass',
      'paving',
      'trotoar',
      'soil',
      'stone_plinth',
      'metal',
      'water',
    ];
    for (const key of keyMaterials) {
      this.getMaterial(key);
    }
  }

  /**
   * Dynamically applies rain wetness to outdoor PBR materials (Asphalt, Concrete, Roof Tile, Paving, Trotoar).
   * Interpolates roughness down (glossy reflection) and darkens base color.
   */
  private wetnessFactor: number = 0;

  public getWetness(): number {
    return this.wetnessFactor;
  }

  public setWetness(factor: number): void {
    const clamped = THREE.MathUtils.clamp(factor, 0, 1);
    this.wetnessFactor = clamped;
    this.wetPuddleUniforms.uWetnessFactor.value = clamped;
    this.wetPuddleUniforms.uNightStreetlightBoost.value = clamped * this.nightGlowFactor;

    const outdoorKeys = [
      'asphalt',
      'road_asphalt',
      'road_alley',
      'alley',
      'cycle',
      'cycle_track',
      'plaza_stone',
      'paving',
      'paving_block',
      'sidewalk_paving',
      'trotoar',
      'sidewalk',
      'concrete',
      'roof_tile',
      'stone_plinth',
      'stone_candi',
      'andesite',
      'roof_gravel',
      'curb',
    ];
    for (const [key, mat] of this.materialCache.entries()) {
      if (mat.userData.parallaxUniforms?.uWetness) {
        mat.userData.parallaxUniforms.uWetness.value = clamped;
      }

      const isOutdoor = outdoorKeys.some((k) => key.startsWith(k));
      if (!isOutdoor) continue;

      if (mat.userData.baseRoughness === undefined) {
        mat.userData.baseRoughness = mat.roughness;
      }
      if (mat.userData.baseMetalness === undefined) {
        mat.userData.baseMetalness = mat.metalness;
      }
      if (mat.userData.baseEnvMapIntensity === undefined) {
        mat.userData.baseEnvMapIntensity = mat.envMapIntensity ?? 0.0;
      }
      if (!mat.userData.baseColor) {
        mat.userData.baseColor = mat.color.clone();
      }

      const baseRough = Math.max(0.88, mat.userData.baseRoughness ?? 0.92);
      const isAsphaltOrPlaza =
        key.startsWith('road_asphalt') ||
        key.startsWith('asphalt') ||
        key.startsWith('road_alley') ||
        key.startsWith('alley') ||
        key.startsWith('cycle') ||
        key.startsWith('plaza_stone') ||
        key.startsWith('sidewalk_paving') ||
        key.startsWith('paving') ||
        key.startsWith('trotoar') ||
        key.startsWith('sidewalk');

      if (clamped <= 0.0005) {
        // Strictly restore porous matte calibration when clear (roughness >= 0.88, metalness = 0, envMap = null)
        mat.roughness = baseRough;
        mat.metalness = 0.0;
        mat.envMap = null;
        mat.envMapIntensity = 0.0;
        mat.roughnessMap = null;
        mat.color.copy(mat.userData.baseColor);
      } else if (isAsphaltOrPlaza) {
        // Smooth organic rain-wetness transition: 0.92 -> 0.28, dielectric water film (metalness = 0, 0 fireflies)
        mat.roughness = THREE.MathUtils.lerp(baseRough, 0.28, clamped);
        mat.metalness = 0.0;
        mat.envMap = this.globalEnvMap;
        // Enhance wet night streetlight reflections while remaining calm and glitter-free in daytime rain
        const targetEnvIntensity = 0.58 + this.nightGlowFactor * 0.35;
        mat.envMapIntensity = THREE.MathUtils.lerp(0.0, targetEnvIntensity, clamped);
        const darken = 1.0 - clamped * 0.22;
        mat.color.copy(mat.userData.baseColor).multiplyScalar(darken);
      } else {
        const targetRoughness = Math.max(0.32, baseRough * 0.52);
        mat.roughness = THREE.MathUtils.lerp(baseRough, targetRoughness, clamped);
        mat.metalness = 0.0;
        mat.envMap = null;
        mat.envMapIntensity = 0.0;
        const darken = 1.0 - clamped * 0.16;
        mat.color.copy(mat.userData.baseColor).multiplyScalar(darken);
      }

      mat.needsUpdate = true;
    }
  }

  /**
   * Dedicated Architectural Maquette Matte Materials for SimCity Data Lens Overrides.
   */
  public maquetteMaterials = {
    neutral: new THREE.MeshStandardMaterial({
      color: 0xf3f2ee,
      roughness: 0.92,
      metalness: 0.05
    }),
    good: new THREE.MeshStandardMaterial({
      color: 0x34c759,
      roughness: 0.75,
      metalness: 0.05
    }),
    warn: new THREE.MeshStandardMaterial({
      color: 0xff9500,
      roughness: 0.75,
      metalness: 0.05
    }),
    bad: new THREE.MeshStandardMaterial({
      color: 0xff3b30,
      roughness: 0.75,
      metalness: 0.05
    }),
    terrain: new THREE.MeshStandardMaterial({
      color: 0xfaf9f6,
      roughness: 0.95,
      metalness: 0.02
    }),
    road: new THREE.MeshStandardMaterial({
      color: 0xe2e8f0,
      roughness: 0.88,
      metalness: 0.05
    })
  };

  /**
   * Sets night window illumination glow for building glass.
   * During twilight/night (17:45 - 05:30 WIB), warms window panes to 2700K incandescent amber.
   */
  private nightGlowFactor: number = 0;

  public getNightGlowFactor(): number {
    return this.nightGlowFactor;
  }

  public setNightGlow(factor: number): void {
    const clamped = THREE.MathUtils.clamp(factor, 0, 1);
    if (Math.abs(this.nightGlowFactor - clamped) < 0.001) return;
    this.nightGlowFactor = clamped;
    this.wetPuddleUniforms.uNightStreetlightBoost.value = this.wetnessFactor * clamped;

    const glassNightEnvIntensity = THREE.MathUtils.lerp(0.35, 0.18, clamped);
    this.kacaDekat.envMapIntensity = glassNightEnvIntensity;
    this.kacaJauh.envMapIntensity = glassNightEnvIntensity;
    this.kacaJauhOpaque.envMapIntensity = glassNightEnvIntensity;

    for (const [key, mat] of this.materialCache.entries()) {
      const isArchitecturalRailingGlass =
        key.startsWith('balcony_glass') ||
        key.startsWith('ultra_glass') ||
        key.startsWith('glass_balustrade');
      const isGlassKey =
        key.startsWith('glass') ||
        key.startsWith('window_glass') ||
        key.startsWith('curtain_wall_glass') ||
        key.startsWith('balcony_glass') ||
        key.startsWith('storefront_glass') ||
        key.startsWith('kaca') ||
        key.startsWith('architectural_glass') ||
        key.startsWith('ultra_glass');

      // 1. Windows & Glass (Tahap 2: 50% 2700K #FFD28E @ 0.65, 25% 3000K #FFE8B8 @ 0.45, 25% unlit dark #0f172a @ 0.0)
      if (isArchitecturalRailingGlass) {
        mat.envMapIntensity = glassNightEnvIntensity;
        if ('emissive' in mat) {
          (mat as any).emissive.setHex(0x000000);
          (mat as any).emissiveIntensity = 0;
        }
      } else if (key.startsWith('glass_dark')) {
        mat.envMapIntensity = glassNightEnvIntensity;
        if ('emissive' in mat) {
          (mat as any).emissive.setHex(0x000000);
          (mat as any).emissiveIntensity = 0;
          mat.opacity = clamped > 0 ? THREE.MathUtils.lerp(0.50, 0.88, clamped) : 0.50;
        }
      } else if (key.startsWith('glass_lit_soft')) {
        mat.envMapIntensity = glassNightEnvIntensity;
        if ('emissive' in mat) {
          if (clamped > 0) {
            (mat as any).emissive.setHex(0xffe8b8);
            (mat as any).emissiveIntensity = clamped * 0.45;
            mat.opacity = THREE.MathUtils.lerp(0.45, 0.84, clamped);
          } else {
            (mat as any).emissive.setHex(0x000000);
            (mat as any).emissiveIntensity = 0;
            mat.opacity = 0.45;
          }
        }
      } else if (key.startsWith('glass_lit')) {
        mat.envMapIntensity = glassNightEnvIntensity;
        if ('emissive' in mat) {
          if (clamped > 0) {
            (mat as any).emissive.setHex(0xffd28e);
            (mat as any).emissiveIntensity = clamped * 0.65;
            mat.opacity = THREE.MathUtils.lerp(0.45, 0.88, clamped);
          } else {
            (mat as any).emissive.setHex(0x000000);
            (mat as any).emissiveIntensity = 0;
            mat.opacity = 0.45;
          }
        }
      } else if (isGlassKey) {
        // Fallback architectural/storefront glass uses Soft Warm White 3000K (#FFE8B8 @ 0.45) at night
        mat.envMapIntensity = glassNightEnvIntensity;
        if ('emissive' in mat) {
          if (clamped > 0) {
            (mat as any).emissive.setHex(0xffe8b8);
            (mat as any).emissiveIntensity = clamped * 0.45;
            mat.opacity = THREE.MathUtils.lerp(0.45, 0.84, clamped);
          } else {
            (mat as any).emissive.setHex(0x000000);
            (mat as any).emissiveIntensity = 0;
            mat.opacity = 0.45;
          }
        }
      }

      // 1b. Non-emissive structural lock (window frames, mullions, concrete columns & exterior walls)
      if (
        key.startsWith('frame') ||
        key.startsWith('dark_aluminum') ||
        key.startsWith('mullion') ||
        key.startsWith('concrete') ||
        key.startsWith('plaster') ||
        key.startsWith('plester') ||
        key.startsWith('floor_belt') ||
        key.startsWith('stone') ||
        key.startsWith('brick') ||
        key.startsWith('wood') ||
        key.startsWith('acp')
      ) {
        if ('emissive' in mat) {
          (mat as any).emissive.setHex(0x000000);
          (mat as any).emissiveIntensity = 0;
        }
      }

      // 2. Commercial Storefront Signboards (warm illuminated fascia, no neon cyan)
      if (key.startsWith('storefront_sign') || key.startsWith('store_sign')) {
        if ('emissive' in mat) {
          (mat as any).emissive.setHex(0xfff0c2);
          (mat as any).emissiveIntensity = clamped > 0.01 ? 0.10 + clamped * 0.95 : 0.0;
        }
      }

      // 3. Architectural Exterior Lights, Arcade Plafon / Veranda Glow & Wall Sconces
      if (
        key.startsWith('warm_light') ||
        key.startsWith('warm_led') ||
        key.startsWith('warm_uplight') ||
        key.startsWith('lamp_glow')
      ) {
        if ('emissive' in mat) {
          if (clamped > 0) {
            (mat as any).emissive.setHex(key.startsWith('lamp_glow') ? 0xffcc66 : 0xffd28e);
            (mat as any).emissiveIntensity = clamped * (key.startsWith('lamp_glow') ? 3.2 : 1.15);
          } else {
            (mat as any).emissive.setHex(0x000000);
            (mat as any).emissiveIntensity = 0;
          }
        }
      }

      // 4. Asphalt Carriageway - Strictly matte in dry daytime; preserve wet rain roughness when wet
      if (key.startsWith('asphalt') || key.startsWith('road')) {
        if ('roughness' in mat && 'metalness' in mat) {
          const baseRough = (mat as any).userData?.baseRoughness ?? 0.92;
          if (this.wetnessFactor > 0.001) {
            (mat as any).roughness = THREE.MathUtils.lerp(baseRough, 0.28, this.wetnessFactor);
            (mat as any).metalness = 0.0;
            (mat as any).envMap = this.globalEnvMap;
            (mat as any).envMapIntensity = THREE.MathUtils.lerp(0.0, 0.58 + clamped * 0.35, this.wetnessFactor);
          } else if (clamped > 0.01) {
            (mat as any).roughness = THREE.MathUtils.lerp(baseRough, 0.72, clamped * 0.5);
            (mat as any).metalness = 0.0;
          } else {
            (mat as any).roughness = baseRough;
            (mat as any).metalness = 0.0;
            if ('envMap' in mat) (mat as any).envMap = null;
            if ('envMapIntensity' in mat) (mat as any).envMapIntensity = 0.0;
          }
        }
      }

      // 5. Impostor Facade (LOD2 Buildings at Night)
      if (key.startsWith('impostor_facade')) {
        if ('emissive' in mat) {
          if (clamped > 0) {
            (mat as any).emissive.setHex(0xffffff);
            (mat as any).emissiveIntensity = clamped * 1.5;
          } else {
            (mat as any).emissive.setHex(0x000000);
            (mat as any).emissiveIntensity = 0;
          }
        }
      }
    }
  }

  public reset(): void {
    this.dispose();
  }

  /**
   * Clean up all cached materials and textures
   */
  public dispose(): void {
    for (const mat of this.materialCache.values()) {
      mat.dispose();
    }
    this.materialCache.clear();

    for (const mat of this.basicMaterialCache.values()) {
      mat.dispose();
    }
    this.basicMaterialCache.clear();

    for (const tex of this.textureCache.values()) {
      tex.dispose();
    }
    this.textureCache.clear();
  }
}

export function applyWorldScaleUVs(geometry: THREE.BufferGeometry, metersPerRepeat: number = 3.0): void {
  MaterialLibrary.applyWorldScaleUVs(geometry, metersPerRepeat);
}
