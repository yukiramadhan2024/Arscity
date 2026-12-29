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
  private textureSourceListeners: Map<THREE.Texture, Set<(loadedSource: THREE.Source) => void>> = new Map();
  private externalEnvMapMaterials: Set<THREE.MeshStandardMaterial> = new Set();
  private fallbackMaterials: Set<string> = new Set();
  private realTexturesLoadedCount: number = 0;
  private totalTexturesAttempted: number = 0;
  private maxAnisotropy: number = 16;
  private maxTextureResolution: number = 2048;
  private ktx2ManifestMap: Map<string, string> = new Map();
  private ktx2ManifestLoaded: boolean = false;
  private pendingGpuUploads: Array<() => void> = [];
  private inflightTexturePromises: Set<Promise<void>> = new Set();
  private staggeredFallbackRaf: number | null = null;
  private imageBitmapsDecodedCount: number = 0;
  private imageBitmapsClosedCount: number = 0;
  private fallbackTextureLoaderCount: number = 0;
  private activeImageBitmaps: Set<ImageBitmap> = new Set();
  private decodeGeneration: number = 0;
  private isInternalDispose: boolean = false;
  private primaryRenderer: THREE.WebGLRenderer | null = null;
  private isUploadingToPrimary: boolean = false;
  private static readonly SECONDARY_PROXY_MAX_PX = 128;
  public static readonly MAX_TEXTURE_UPLOADS_PER_FRAME = 2;
  private weatheringIntensity: number = 0.85;
  private sunDirection: THREE.Vector3 = new THREE.Vector3(-0.85, 0.46, 0.22).normalize();
  private readonly wetPuddleUniforms = {
    uWetnessFactor: { value: 0.0 },
    uNightStreetlightBoost: { value: 0.0 },
    uRainTime: { value: 0.0 },
    uMicroPuddleRoughMin: { value: 0.08 },
    uMicroPuddleRoughMax: { value: 0.15 },
  };
  private readonly waterUniforms = {
    uWaterTime: { value: 0.0 },
    uPlanarReflectionTex: { value: null as THREE.Texture | null },
    uPlanarReflectionMatrix: { value: new THREE.Matrix4() },
    uPlanarReflectionStrength: { value: 0.0 },
    uPlanarNightFactor: { value: 0.0 },
  };
  private readonly glassArchUniforms = {
    uGlassNightFactor: { value: 0.0 },
    uGlassSkyTint: { value: new THREE.Color(0xcce6fa) },
    uGlassHorizonTint: { value: new THREE.Color(0xedf6fc) },
  };
  private readonly fallbackPlanarTex: THREE.DataTexture = (() => {
    const tex = new THREE.DataTexture(new Uint8Array([0, 0, 0, 255]), 1, 1, THREE.RGBAFormat);
    tex.minFilter = THREE.LinearFilter;
    tex.magFilter = THREE.LinearFilter;
    tex.needsUpdate = true;
    return tex;
  })();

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
    pasir: 4.0,
    rock_cliff: 5.0,
    tebing_batu: 5.0,
    highland_granite: 4.0,
    bark: 1.5,
    kulit_kayu: 1.5,
    foliage: 1.2,
    daun: 1.2,
    fabric: 1.0,
    kain_interior: 1.0,
    lake_water: 4.0,
  };

  public getPhysicalScale(type: string): number {
    return MaterialLibrary.PHYSICAL_UV_SCALES[type] ?? 2.0;
  }

  /**
   * Initializes KTX2Loader with local offline Basis Universal transcoder path (`/basis/`).
   */
  public initKTX2(renderer: THREE.WebGLRenderer): void {
    if (renderer) {
      this.primaryRenderer = renderer;
    }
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
    if (!this.ktx2ManifestLoaded && typeof fetch === 'function') {
      this.ktx2ManifestLoaded = true;
      fetch('/assets/textures/manifest.json')
        .then((res) => (res.ok ? res.json() : null))
        .then((manifest) => {
          if (manifest) this.registerKtx2Manifest(manifest);
        })
        .catch(() => {
          // Safe silent fallback to JPG packs
        });
    }
  }

  public isKtx2Ready(): boolean {
    return this.ktx2Loader !== null;
  }

  public registerKtx2Manifest(manifest: {
    materials?: Record<string, { files?: Record<string, string>; ktx2Files?: Record<string, string> }>;
  }): void {
    this.ktx2ManifestMap.clear();
    const materials = manifest?.materials;
    if (!materials) return;
    for (const meta of Object.values(materials)) {
      const files = meta?.files;
      const ktx2Files = meta?.ktx2Files;
      if (!files || !ktx2Files) continue;
      for (const [channel, jpgUrl] of Object.entries(files)) {
        const ktx2Url = ktx2Files[channel];
        if (typeof jpgUrl === 'string' && typeof ktx2Url === 'string' && ktx2Url.endsWith('.ktx2')) {
          this.ktx2ManifestMap.set(jpgUrl, ktx2Url);
        }
      }
    }
  }

  public resolveKtx2Url(jpgUrl: string): string | null {
    return this.ktx2ManifestMap.get(jpgUrl) ?? null;
  }

  public setMaxTextureResolution(maxPx: number): void {
    this.maxTextureResolution = Math.max(256, Math.min(2048, Math.round(maxPx)));
  }

  public getMaxTextureResolution(): number {
    return this.maxTextureResolution;
  }

  /**
   * Adaptive Texture Resolution Tiering:
   * Downscales oversized JPG images (e.g., 2048px -> 512px on `low`, 1024px on `medium`)
   * before GPU upload to keep VRAM under budget on integrated GPUs.
   */
  public downsampleImageIfNeeded<T extends { width?: number; height?: number }>(
    image: T,
    maxPx: number = this.maxTextureResolution
  ): T | HTMLCanvasElement {
    const safeMax = Math.max(256, Math.min(2048, Math.round(maxPx)));
    const w = Number(image?.width ?? 0);
    const h = Number(image?.height ?? 0);
    if (!image || safeMax >= 2048 || w <= 0 || h <= 0 || (w <= safeMax && h <= safeMax)) {
      return image;
    }
    if (typeof document === 'undefined') {
      return image;
    }
    const scale = safeMax / Math.max(w, h);
    const dstW = Math.max(1, Math.round(w * scale));
    const dstH = Math.max(1, Math.round(h * scale));
    const canvas = document.createElement('canvas');
    canvas.width = dstW;
    canvas.height = dstH;
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      return image;
    }
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    try {
      ctx.drawImage(image as unknown as CanvasImageSource, 0, 0, dstW, dstH);
      return canvas;
    } catch {
      return image;
    }
  }

  public enqueueTextureUpload(task: () => void): void {
    this.pendingGpuUploads.push(task);
    if (
      typeof window !== 'undefined' &&
      typeof window.requestAnimationFrame === 'function' &&
      this.staggeredFallbackRaf === null
    ) {
      this.staggeredFallbackRaf = window.requestAnimationFrame(() => {
        this.staggeredFallbackRaf = null;
        this.flushTextureUploadQueue(MaterialLibrary.MAX_TEXTURE_UPLOADS_PER_FRAME);
      });
    }
  }

  public flushTextureUploadQueue(
    maxPerFrame: number = MaterialLibrary.MAX_TEXTURE_UPLOADS_PER_FRAME
  ): number {
    const limit = Math.max(1, Math.floor(maxPerFrame));
    let processed = 0;
    while (processed < limit && this.pendingGpuUploads.length > 0) {
      const task = this.pendingGpuUploads.shift()!;
      try {
        task();
      } catch {
        // Isolate individual upload errors so remaining textures proceed
      }
      processed++;
    }
    if (
      this.pendingGpuUploads.length > 0 &&
      typeof window !== 'undefined' &&
      typeof window.requestAnimationFrame === 'function' &&
      this.staggeredFallbackRaf === null
    ) {
      this.staggeredFallbackRaf = window.requestAnimationFrame(() => {
        this.staggeredFallbackRaf = null;
        this.flushTextureUploadQueue(MaterialLibrary.MAX_TEXTURE_UPLOADS_PER_FRAME);
      });
    }
    return processed;
  }

  public getPendingTextureUploadCount(): number {
    return this.pendingGpuUploads.length;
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

  public updateWaterTime(deltaTime: number): void {
    const dt = Math.min(Math.max(deltaTime, 0), 0.1);
    this.waterUniforms.uWaterTime.value += dt;
    this.wetPuddleUniforms.uRainTime.value += dt;
  }

  public getWetPuddleUniforms(): {
    uWetnessFactor: { value: number };
    uNightStreetlightBoost: { value: number };
    uRainTime: { value: number };
    uMicroPuddleRoughMin: { value: number };
    uMicroPuddleRoughMax: { value: number };
  } {
    return this.wetPuddleUniforms;
  }

  /**
   * Binds real-time PlanarReflectionPass output texture & projection matrix to all
   * ocean, caldera-lake, and river water materials (zero shader recompiles).
   */
  public setPlanarReflection(
    texture: THREE.Texture | null,
    matrix: THREE.Matrix4,
    strength: number,
    nightFactor: number = this.nightGlowFactor
  ): void {
    this.waterUniforms.uPlanarReflectionTex.value = texture || this.fallbackPlanarTex;
    this.waterUniforms.uPlanarReflectionMatrix.value.copy(matrix);
    this.waterUniforms.uPlanarReflectionStrength.value = THREE.MathUtils.clamp(strength, 0, 1);
    this.waterUniforms.uPlanarNightFactor.value = THREE.MathUtils.clamp(nightFactor, 0, 1);
  }

  public getPlanarReflectionStrength(): number {
    return this.waterUniforms.uPlanarReflectionStrength.value;
  }

  /**
   * Attaches the v10.0 real-time Planar Mirror Water shader to any MeshStandardMaterial
   * (ocean, caldera lake, river, reflecting pool) and overrides `.clone()` so cloned
   * water materials in Terrain / RiverManager automatically preserve planar reflections.
   */
  public applyPlanarWaterShader(mat: THREE.MeshStandardMaterial): THREE.MeshStandardMaterial {
    mat.userData = { ...(mat.userData || {}), hasPlanarReflectionWaterV10: true };
    mat.customProgramCacheKey = () => 'arscity_archviz_water_planar_v10';
    mat.onBeforeCompile = (shader) => {
      shader.uniforms.uWaterTime = this.waterUniforms.uWaterTime;
      shader.uniforms.uPlanarReflectionTex = this.waterUniforms.uPlanarReflectionTex;
      shader.uniforms.uPlanarReflectionMatrix = this.waterUniforms.uPlanarReflectionMatrix;
      shader.uniforms.uPlanarReflectionStrength = this.waterUniforms.uPlanarReflectionStrength;
      shader.uniforms.uPlanarNightFactor = this.waterUniforms.uPlanarNightFactor;

      shader.vertexShader = shader.vertexShader.replace(
        '#include <common>',
        `#include <common>
        uniform mat4 uPlanarReflectionMatrix;
        varying vec3 vWaterWorldPos;
        varying vec4 vPlanarClip;`
      );
      shader.vertexShader = shader.vertexShader.replace(
        '#include <worldpos_vertex>',
        `#include <worldpos_vertex>
        vec4 waterWorldV4 = modelMatrix * vec4(transformed, 1.0);
        vWaterWorldPos = waterWorldV4.xyz;
        vPlanarClip = uPlanarReflectionMatrix * waterWorldV4;`
      );
      shader.fragmentShader = shader.fragmentShader.replace(
        '#include <common>',
        `#include <common>
        varying vec3 vWaterWorldPos;
        varying vec4 vPlanarClip;
        uniform float uWaterTime;
        uniform sampler2D uPlanarReflectionTex;
        uniform float uPlanarReflectionStrength;
        uniform float uPlanarNightFactor;`
      );
      shader.fragmentShader = shader.fragmentShader.replace(
        '#include <normal_fragment_maps>',
        `vec2 vWaterWavePerturb = vec2(0.0);
        #ifdef USE_NORMALMAP_OBJECTSPACE
          normal = texture2D( normalMap, vNormalMapUv ).xyz * 2.0 - 1.0;
          #ifdef FLIP_SIDED
            normal = - normal;
          #endif
          #ifdef DOUBLE_SIDED
            normal = normal * faceDirection;
          #endif
          normal = normalize( normalMatrix * normal );
        #elif defined( USE_NORMALMAP_TANGENTSPACE )
          vec2 wUv1 = vWaterWorldPos.xz * 0.11 + vec2(uWaterTime * 0.032, uWaterTime * 0.018);
          vec2 wUv2 = vWaterWorldPos.xz * 0.045 - vec2(uWaterTime * 0.015, uWaterTime * 0.026);
          vec3 nA = texture2D( normalMap, wUv1 ).xyz * 2.0 - 1.0;
          vec3 nB = texture2D( normalMap, wUv2 ).xyz * 2.0 - 1.0;
          vWaterWavePerturb = (nA.xy * 0.55 + nB.xy * 0.45) * normalScale;
          vec3 mapN = normalize(vec3(nA.xy * 0.55 + nB.xy * 0.45, max(0.2, (nA.z + nB.z) * 0.5)));
          mapN.xy *= normalScale;
          normal = normalize( tbn * mapN );
        #endif`
      );
      shader.fragmentShader = shader.fragmentShader.replace(
        '#include <opaque_fragment>',
        `if (uPlanarReflectionStrength > 0.001 && vPlanarClip.w > 0.001) {
          vec3 wToCam = cameraPosition - vWaterWorldPos;
          float wDist = length(wToCam);
          vec3 wViewDir = wToCam / max(wDist, 0.0001);
          float distAtten = clamp(wDist / 90.0, 0.0, 1.0);
          vec2 distortUV = vWaterWavePerturb * mix(0.018, 0.006, distAtten);
          vec2 rawReflUV = vPlanarClip.xy / vPlanarClip.w;
          vec2 reflUV = clamp(rawReflUV + distortUV, vec2(0.002), vec2(0.998));
          vec3 planarRgb = texture2D(uPlanarReflectionTex, reflUV).rgb;
          vec3 wNormal = normalize(vec3(vWaterWavePerturb.x * 0.22, 1.0, vWaterWavePerturb.y * 0.22));
          float wNdotV = max(dot(wNormal, wViewDir), 0.0);
          float schlickFresnel = clamp(0.26 + 0.74 * pow(1.0 - wNdotV, 2.4), 0.26, 0.96);
          float edgeFade = smoothstep(0.0, 0.03, rawReflUV.x) * smoothstep(1.0, 0.97, rawReflUV.x)
                         * smoothstep(0.0, 0.03, rawReflUV.y) * smoothstep(1.0, 0.97, rawReflUV.y);
          float reflWeight = clamp(schlickFresnel * uPlanarReflectionStrength * edgeFade * mix(0.88, 0.96, uPlanarNightFactor), 0.0, 0.94);
          vec3 deepTint = mix(vec3(0.04, 0.17, 0.24), vec3(0.01, 0.024, 0.056), uPlanarNightFactor);
          vec3 baseWaterCol = mix(deepTint, outgoingLight, 0.55);
          outgoingLight = mix(baseWaterCol, planarRgb * mix(0.96, 1.15, uPlanarNightFactor), reflWeight);
          diffuseColor.a = clamp(mix(diffuseColor.a, 0.98, reflWeight * 0.80), 0.80, 0.99);
        }
        #include <opaque_fragment>`
      );
    };
    const self = this;
    mat.clone = function clonePlanarWater(): any {
      const cloned = THREE.MeshStandardMaterial.prototype.clone.call(this) as THREE.MeshStandardMaterial;
      return self.applyPlanarWaterShader(cloned);
    };
    return mat;
  }

  /**
   * Updates atmospheric reflection tint for architectural glazing (daylight blue, golden-hour amber, night slate).
   */
  public setArchitecturalGlassSkyTint(skyColor: THREE.Color, horizonColor: THREE.Color, nightFactor: number): void {
    this.glassArchUniforms.uGlassSkyTint.value.copy(skyColor);
    this.glassArchUniforms.uGlassHorizonTint.value.copy(horizonColor);
    this.glassArchUniforms.uGlassNightFactor.value = THREE.MathUtils.clamp(nightFactor, 0, 1);
  }

  /**
   * Enhances architectural glass (`kacaDekat`, `kacaJauh`, `curtain_wall_glass`, `glass_facade`)
   * with calibrated Schlick Fresnel depth & subtle sky-horizon reflection sheen (zero neon glow,
   * zero pebbly normal maps, preserving roughness=0.12 / metalness=0.05 / clearcoat=0).
   */
  private applyArchitecturalGlassFresnel(mat: THREE.MeshPhysicalMaterial, cacheTag: string = 'std'): void {
    if (mat.userData?.hasArchGlassFresnelV10) return;
    mat.userData.hasArchGlassFresnelV10 = true;
    mat.customProgramCacheKey = () => `arscity_archviz_glass_fresnel_v10_${cacheTag}`;
    mat.onBeforeCompile = (shader) => {
      shader.uniforms.uGlassNightFactor = this.glassArchUniforms.uGlassNightFactor;
      shader.uniforms.uGlassSkyTint = this.glassArchUniforms.uGlassSkyTint;
      shader.uniforms.uGlassHorizonTint = this.glassArchUniforms.uGlassHorizonTint;

      shader.fragmentShader = shader.fragmentShader
        .replace(
          '#include <common>',
          `#include <common>
          uniform float uGlassNightFactor;
          uniform vec3 uGlassSkyTint;
          uniform vec3 uGlassHorizonTint;`
        )
        .replace(
          '#include <opaque_fragment>',
          `{
            vec3 gN = normalize(normal);
            vec3 gV = normalize(vViewPosition);
            float gNdotV = clamp(abs(dot(gN, gV)), 0.0, 1.0);
            float gFresnel = pow(1.0 - gNdotV, 3.4);
            // Architectural dark interior depth straight-on + crisp sky-horizon Fresnel sheen at oblique angles
            vec3 depthTint = mix(vec3(0.08, 0.14, 0.22), vec3(0.03, 0.06, 0.11), uGlassNightFactor);
            vec3 reflSky = mix(uGlassHorizonTint, uGlassSkyTint, 0.55) * mix(0.68, 0.22, uGlassNightFactor);
            outgoingLight = mix(outgoingLight * mix(0.84, 1.0, gFresnel) + depthTint * (1.0 - gFresnel) * 0.14, outgoingLight + reflSky * 0.42, gFresnel * (1.0 - uGlassNightFactor * 0.55));
            diffuseColor.a = clamp(diffuseColor.a + gFresnel * mix(0.32, 0.12, uGlassNightFactor), diffuseColor.a, 0.94);
          }
          #include <opaque_fragment>`
        );
    };
  }

  /**
   * Injects unified Photorealistic ArchViz PBR surface enhancements:
   * - Anti-tiling world-space macro variation (destroys visible square repeat grids on wide facades & roads)
   * - Safe calibrated dry roughnessMap floor (real micro-grain without white specular glitter)
   * - Optional smooth low-frequency analytical organic rain puddles for ground/road materials
   */
  private applyRealLifeSurfaceShader(
    mat: THREE.MeshStandardMaterial,
    options: {
      wettable?: boolean;
      antiTiling?: boolean;
      minDryRoughness?: number;
      groundWeathering?: boolean;
    } = {}
  ): THREE.MeshStandardMaterial {
    const wettable = options.wettable === true;
    const antiTiling = options.antiTiling !== false;
    const groundWeathering = options.groundWeathering === true;
    const minDryRough = THREE.MathUtils.clamp(options.minDryRoughness ?? 0.72, 0.35, 0.92);

    if (mat.userData.hasRealLifeSurfaceShader) return mat;
    mat.userData.hasRealLifeSurfaceShader = true;
    if (wettable) {
      mat.userData.hasOrganicWetPuddleShader = true;
      mat.userData.wetPuddleUniforms = this.wetPuddleUniforms;
    }
    const prevOnBeforeCompile = mat.onBeforeCompile;
    mat.customProgramCacheKey = () =>
      `arscity_archviz_pbr_v11_${wettable ? 'w' : 'd'}_${antiTiling ? 't' : 'n'}_${groundWeathering ? 'g' : '0'}_${minDryRough.toFixed(2)}`;

    mat.onBeforeCompile = (shader, renderer) => {
      if (prevOnBeforeCompile) {
        prevOnBeforeCompile(shader, renderer);
      }
      shader.uniforms.uWetnessFactor = this.wetPuddleUniforms.uWetnessFactor;
      shader.uniforms.uNightStreetlightBoost = this.wetPuddleUniforms.uNightStreetlightBoost;
      shader.uniforms.uRainTime = this.wetPuddleUniforms.uRainTime;
      shader.uniforms.uMicroPuddleRoughMin = this.wetPuddleUniforms.uMicroPuddleRoughMin;
      shader.uniforms.uMicroPuddleRoughMax = this.wetPuddleUniforms.uMicroPuddleRoughMax;

      shader.vertexShader = shader.vertexShader.replace(
        '#include <common>',
        `#include <common>
        varying vec3 vRealWorldPos;
        `
      );
      shader.vertexShader = shader.vertexShader.replace(
        '#include <worldpos_vertex>',
        `#include <worldpos_vertex>
        vec4 arscityWp = vec4(transformed, 1.0);
        #ifdef USE_INSTANCING
          arscityWp = instanceMatrix * arscityWp;
        #endif
        vRealWorldPos = (modelMatrix * arscityWp).xyz;
        `
      );

      shader.fragmentShader = shader.fragmentShader.replace(
        '#include <common>',
        `#include <common>
        varying vec3 vRealWorldPos;
        uniform float uWetnessFactor;
        uniform float uNightStreetlightBoost;
        uniform float uRainTime;
        uniform float uMicroPuddleRoughMin;
        uniform float uMicroPuddleRoughMax;

        float arscityHash21(vec2 p) {
          p = fract(p * vec2(123.34, 456.21));
          p += dot(p, p + 45.32);
          return fract(p.x * p.y);
        }

        float arscityValueNoise2D(vec2 p) {
          vec2 i = floor(p);
          vec2 f = fract(p);
          vec2 u = f * f * (3.0 - 2.0 * f);
          float a = arscityHash21(i);
          float b = arscityHash21(i + vec2(1.0, 0.0));
          float c = arscityHash21(i + vec2(0.0, 1.0));
          float d = arscityHash21(i + vec2(1.0, 1.0));
          return mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
        }

        float arscityMacroAntiTile(vec2 wp) {
          float a = sin(wp.x * 0.21 + wp.y * 0.14);
          float b = cos(wp.x * 0.08 - wp.y * 0.19);
          float c = sin((wp.x - wp.y) * 0.37);
          float mixVal = (a * 0.45 + b * 0.35 + c * 0.20) * 0.5 + 0.5;
          return mix(0.91, 1.07, mixVal);
        }

        // Arscity v11.0 AAA Procedural 2-Octave Micro-Puddle & Rain-Sheen Mask
        // Returns x = broad damp rain-sheen film, y = glossy micro-puddle core (0..1)
        vec2 arscityMicroPuddleMask(vec2 wp) {
          float macroN = arscityValueNoise2D(wp * 0.14) * 0.62 + arscityValueNoise2D(wp * 0.33 + vec2(7.3, -4.1)) * 0.38;
          float microN = arscityValueNoise2D(wp * 0.85 + vec2(-3.7, 9.2)) * 0.65 + arscityValueNoise2D(wp * 2.15) * 0.35;
          float combined = macroN * 0.66 + microN * 0.34;
          float broadSheen = smoothstep(0.32, 0.68, combined);
          float puddleCore = smoothstep(0.50, 0.78, combined);
          return vec2(broadSheen, puddleCore);
        }
        `
      );

      const colorPatch = [
        '#include <color_fragment>',
        antiTiling
          ? `float macroVar = arscityMacroAntiTile(vRealWorldPos.xz + vec2(vRealWorldPos.y * 0.37, vRealWorldPos.y * 0.19));
             diffuseColor.rgb *= macroVar;`
          : '',
        groundWeathering
          ? `float splashAO = smoothstep(0.0, 0.65, abs(vRealWorldPos.y));
             diffuseColor.rgb *= mix(0.89, 1.0, splashAO);`
          : '',
        wettable
          ? `if (uWetnessFactor > 0.001) {
               vec2 pMask = arscityMicroPuddleMask(vRealWorldPos.xz);
               // Porous asphalt darkens subtly in damp sheen and deepest inside pooled micro-puddles
               float wetDarken = 1.0 - (pMask.x * 0.10 + pMask.y * 0.16) * uWetnessFactor;
               diffuseColor.rgb *= wetDarken;
             }`
          : '',
      ]
        .filter(Boolean)
        .join('\n');

      shader.fragmentShader = shader.fragmentShader.replace('#include <color_fragment>', colorPatch);

      const roughPatch = [
        '#include <roughnessmap_fragment>',
        `float minCalibratedRough = mix(${minDryRough.toFixed(2)}, uMicroPuddleRoughMin, uWetnessFactor);
         roughnessFactor = clamp(roughnessFactor, minCalibratedRough, 0.98);`,
        wettable
          ? `if (uWetnessFactor > 0.001) {
               vec2 pMask = arscityMicroPuddleMask(vRealWorldPos.xz);
               // Micro-puddle patches drop roughness smoothly into 0.08..0.15 mirror-sheen band
               float puddleRough = mix(uMicroPuddleRoughMax, uMicroPuddleRoughMin, pMask.y);
               float dampFilmRough = mix(roughnessFactor, max(0.22, roughnessFactor * 0.42), pMask.x * uWetnessFactor);
               roughnessFactor = mix(dampFilmRough, puddleRough, pMask.y * uWetnessFactor);
             }`
          : '',
      ]
        .filter(Boolean)
        .join('\n');

      shader.fragmentShader = shader.fragmentShader.replace('#include <roughnessmap_fragment>', roughPatch);

      if (wettable) {
        shader.fragmentShader = shader.fragmentShader.replace(
          '#include <dithering_fragment>',
          `#include <dithering_fragment>
          if (uWetnessFactor > 0.001) {
            vec2 pMask = arscityMicroPuddleMask(vRealWorldPos.xz);
            vec3 viewVec = normalize(cameraPosition - vRealWorldPos);
            float grazing = pow(1.0 - clamp(abs(viewVec.y), 0.0, 1.0), 3.0);
            float rainRipple = 0.92 + 0.08 * sin(vRealWorldPos.x * 6.5 + uRainTime * 5.0) * cos(vRealWorldPos.z * 6.5 - uRainTime * 4.2);
            // Subtle cool sky rain-sheen at grazing angle during wet daytime & rich amber streetlight reflection at night
            vec3 skySheen = vec3(0.032, 0.045, 0.062) * grazing * pMask.y * uWetnessFactor * (1.0 - 0.65 * uNightStreetlightBoost);
            vec3 nightReflect = vec3(0.11, 0.078, 0.038) * (0.35 + 0.65 * grazing) * pMask.y * rainRipple * uNightStreetlightBoost;
            gl_FragColor.rgb += skySheen + nightReflect;
          }
          `
        );
      }
    };
    return mat;
  }

  private injectSmoothOrganicWetnessShader(mat: THREE.MeshStandardMaterial): THREE.MeshStandardMaterial {
    return this.applyRealLifeSurfaceShader(mat, {
      wettable: true,
      antiTiling: true,
      minDryRoughness: 0.72,
      groundWeathering: false,
    });
  }

  // Shared Singleton Glass Materials for 3-Zone Spatial LOD (Tahap 2 & Tahap 6)
  public readonly kacaDekat: THREE.MeshPhysicalMaterial;
  public readonly kacaJauh: THREE.MeshPhysicalMaterial;
  public readonly kacaJauhOpaque: THREE.MeshPhysicalMaterial;
  private globalEnvMap: THREE.Texture | null = null;

  private constructor() {
    this.globalEnvMap = ProceduralTextureGen.getEnvMapTexture('day', 256, 128);
    this.waterUniforms.uPlanarReflectionTex.value = this.fallbackPlanarTex;

    this.kacaDekat = new THREE.MeshPhysicalMaterial({
      name: 'kacaDekat',
      color: new THREE.Color(0xcde2f7),
      transparent: true,
      opacity: 0.34,
      roughness: 0.12,
      metalness: 0.05,
      transmission: 0,
      ior: 1.52,
      reflectivity: 0.88,
      clearcoat: 0.0,
      envMap: this.globalEnvMap,
      envMapIntensity: 0.78,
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
    this.applyArchitecturalGlassFresnel(this.kacaDekat, 'dekat');

    this.kacaJauh = new THREE.MeshPhysicalMaterial({
      name: 'kacaJauh',
      color: new THREE.Color(0x7d97b2),
      transparent: true,
      opacity: 0.88,
      roughness: 0.12,
      metalness: 0.05,
      transmission: 0,
      ior: 1.52,
      reflectivity: 0.86,
      clearcoat: 0.0,
      envMap: this.globalEnvMap,
      envMapIntensity: 0.86,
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
    this.applyArchitecturalGlassFresnel(this.kacaJauh, 'jauh');

    // Distant First-Person (> 110m) solid opaque glass to prevent depth-sorting flicker & transparent overdraw
    this.kacaJauhOpaque = new THREE.MeshPhysicalMaterial({
      name: 'kacaJauhOpaque',
      color: new THREE.Color(0x475569),
      transparent: false,
      opacity: 1.0,
      roughness: 0.12,
      metalness: 0.05,
      reflectivity: 0.82,
      clearcoat: 0.0,
      envMap: this.globalEnvMap,
      envMapIntensity: 0.82,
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

    const assignEnv = (mat: THREE.Material & { envMap?: THREE.Texture | null }, nextEnv: THREE.Texture | null) => {
      const prevEnv = mat.envMap ?? null;
      if (prevEnv === nextEnv) return;
      mat.envMap = nextEnv;
      // Only recompile shader program when envMap presence or mapping type actually changes
      // (swapping day/sunset/night PMREM cubemaps updates the sampler uniform without invalidating 2D/3D programs!)
      if ((prevEnv === null) !== (nextEnv === null) || (prevEnv && nextEnv && prevEnv.mapping !== nextEnv.mapping)) {
        mat.needsUpdate = true;
      }
    };

    assignEnv(this.kacaDekat, activeEnv);
    assignEnv(this.kacaJauh, activeEnv);
    assignEnv(this.kacaJauhOpaque, activeEnv);

    for (const mat of this.materialCache.values()) {
      if (mat.userData.allowEnvMap === true || mat.userData.isPorousMatte === true) {
        assignEnv(mat, activeEnv);
        if (mat.userData.baseEnvMapIntensity !== undefined) {
          mat.envMapIntensity = mat.userData.baseEnvMapIntensity;
        }
      } else {
        assignEnv(mat, null);
      }
    }

    for (const mat of this.externalEnvMapMaterials) {
      assignEnv(mat, activeEnv);
    }
  }

  public registerExternalEnvMapMaterial(mat: THREE.MeshStandardMaterial | null | undefined): void {
    if (!mat) return;
    this.externalEnvMapMaterials.add(mat);
    const activeEnv = this.getGlobalEnvMap();
    const prevEnv = mat.envMap ?? null;
    if (prevEnv !== activeEnv) {
      mat.envMap = activeEnv;
      if ((prevEnv === null) !== (activeEnv === null) || (prevEnv && activeEnv && prevEnv.mapping !== activeEnv.mapping)) {
        mat.needsUpdate = true;
      }
    }
  }

  public unregisterExternalEnvMapMaterial(mat: THREE.MeshStandardMaterial | null | undefined): void {
    if (!mat) return;
    this.externalEnvMapMaterials.delete(mat);
  }

  public syncClonedTextureOnLoad(
    baseTex: THREE.Texture | null | undefined,
    clonedTex: THREE.Texture | null | undefined
  ): void {
    if (!baseTex || !clonedTex) return;

    const syncCloneProps = (srcTex: THREE.Texture, dstTex: THREE.Texture, loadedSource: THREE.Source) => {
      dstTex.dispose();
      dstTex.source = loadedSource;
      dstTex.flipY = srcTex.flipY;
      dstTex.premultiplyAlpha = srcTex.premultiplyAlpha;
      dstTex.anisotropy = srcTex.anisotropy;
      dstTex.colorSpace = srcTex.colorSpace;
      dstTex.generateMipmaps = srcTex.generateMipmaps;
      dstTex.minFilter = srcTex.minFilter;
      dstTex.magFilter = srcTex.magFilter;
      dstTex.wrapS = srcTex.wrapS;
      dstTex.wrapT = srcTex.wrapT;
      if (srcTex.userData?.bitmapClosed) {
        // Source bitmap was already uploaded to GPU VRAM and closed; ensure source.needsUpdate is locked,
        // restore uploaded source version if needed, and reuse the shared WebGLTexture without re-uploading.
        MaterialLibrary.lockClosedBitmapSource(srcTex.source);
        if (typeof srcTex.userData.uploadedSourceVersion === 'number') {
          srcTex.source.version = srcTex.userData.uploadedSourceVersion;
        }
        dstTex.userData = {
          ...(dstTex.userData || {}),
          isSharedTexture: true,
          sourceUrl: srcTex.userData?.sourceUrl,
          realLoaded: true,
          bitmapClosed: true,
          decodedViaImageBitmap: Boolean(srcTex.userData?.decodedViaImageBitmap),
          uploadedSourceVersion: srcTex.userData.uploadedSourceVersion,
        };
        MaterialLibrary.setTextureOnUpdate(dstTex, null);
        dstTex.version++;
      } else {
        dstTex.userData = {
          ...(dstTex.userData || {}),
          isSharedTexture: true,
          sourceUrl: srcTex.userData?.sourceUrl,
          realLoaded: Boolean(srcTex.userData?.realLoaded),
          bitmapClosed: false,
          decodedViaImageBitmap: Boolean(srcTex.userData?.decodedViaImageBitmap),
        };
        const existingOnUpdate = MaterialLibrary.getTextureOnUpdate(srcTex);
        if (existingOnUpdate) {
          MaterialLibrary.setTextureOnUpdate(dstTex, existingOnUpdate);
        }
        dstTex.needsUpdate = true;
      }
    };

    if (baseTex.userData?.realLoaded) {
      syncCloneProps(baseTex, clonedTex, baseTex.source);
      return;
    }
    let set = this.textureSourceListeners.get(baseTex);
    if (!set) {
      set = new Set();
      this.textureSourceListeners.set(baseTex, set);
    }
    set.add((loadedSource) => {
      syncCloneProps(baseTex, clonedTex, loadedSource);
    });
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
      // Never bump source.version or change WebGL texture cache key after an ImageBitmap was already uploaded & closed
      if (tex.userData?.bitmapClosed) {
        continue;
      }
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
      const tex = new THREE.Texture(canvas);
      tex.needsUpdate = false;
      tex.userData = { isSharedTexture: true };
      MaterialLibrary.cachedDummyTexture = tex;
      return tex;
    }
    const tex = new THREE.Texture();
    tex.userData = { isSharedTexture: true };
    MaterialLibrary.cachedDummyTexture = tex;
    return tex;
  }

  private createInstantPlaceholderTexture(url: string, isColor: boolean, isAO?: boolean): THREE.Texture {
    // 2x2 solid calibrated placeholder (< 0.01ms vs expensive 512x512 Gaussian+Sobel procedural synth)
    let fillHex = '#c8c8c8';
    if (!isColor) {
      if (isAO || url.includes('/ao')) {
        fillHex = '#ffffff';
      } else if (url.includes('/normal')) {
        fillHex = '#8080ff'; // Flat tangent-space normal (0, 0, 1)
      } else {
        fillHex = '#d4d4d4'; // Neutral high-roughness ~0.83 linear placeholder
      }
    } else if (url.includes('asphalt') || url.includes('aspal')) {
      fillHex = '#3c4046';
    } else if (url.includes('grass') || url.includes('rumput') || url.includes('foliage') || url.includes('daun')) {
      fillHex = '#5f8a48';
    } else if (url.includes('brick') || url.includes('bata') || url.includes('genteng') || url.includes('roof_tile')) {
      fillHex = '#9e503a';
    } else if (url.includes('wood') || url.includes('kayu') || url.includes('bark')) {
      fillHex = '#8a6240';
    } else if (url.includes('soil') || url.includes('tanah')) {
      fillHex = '#7c6248';
    } else if (url.includes('concrete') || url.includes('beton') || url.includes('paving') || url.includes('stone')) {
      fillHex = '#a6adb5';
    } else {
      fillHex = '#e6e4de';
    }

    if (typeof document !== 'undefined') {
      const canvas = document.createElement('canvas');
      canvas.width = 2;
      canvas.height = 2;
      const ctx = canvas.getContext('2d');
      if (ctx) {
        ctx.fillStyle = fillHex;
        ctx.fillRect(0, 0, 2, 2);
      }
      // Use THREE.Texture (NOT THREE.CanvasTexture) so scene disposal sweeps never misclassify shared PBR maps as disposable canvas labels
      const tex = new THREE.Texture(canvas);
      tex.needsUpdate = true;
      tex.userData = { isInstantPlaceholder: true, isSharedTexture: true };
      return tex;
    }
    const tex = new THREE.Texture();
    tex.userData = { isInstantPlaceholder: true, isSharedTexture: true };
    return tex;
  }

  public static supportsImageBitmapDecode(): boolean {
    return (
      typeof window !== 'undefined' &&
      typeof fetch === 'function' &&
      typeof createImageBitmap === 'function'
    );
  }

  public getImageBitmapStats(): {
    supported: boolean;
    decodedCount: number;
    closedCount: number;
    activeBitmaps: number;
    fallbackLoaderCount: number;
  } {
    return {
      supported: MaterialLibrary.supportsImageBitmapDecode(),
      decodedCount: this.imageBitmapsDecodedCount,
      closedCount: this.imageBitmapsClosedCount,
      activeBitmaps: this.activeImageBitmaps.size,
      fallbackLoaderCount: this.fallbackTextureLoaderCount,
    };
  }

  private static setTextureOnUpdate(
    tex: THREE.Texture,
    fn: ((uploadedTex?: THREE.Texture) => void) | null
  ): void {
    (tex as unknown as { onUpdate: ((uploadedTex?: THREE.Texture) => void) | null }).onUpdate = fn;
  }

  private static getTextureOnUpdate(
    tex: THREE.Texture
  ): ((uploadedTex?: THREE.Texture) => void) | null {
    return (tex as unknown as { onUpdate: ((uploadedTex?: THREE.Texture) => void) | null }).onUpdate ?? null;
  }

  private static lockClosedBitmapSource(source: THREE.Source | null | undefined): void {
    if (!source) return;
    const tagged = source as unknown as { __arscityBitmapClosedLocked?: boolean };
    if (tagged.__arscityBitmapClosedLocked) return;
    tagged.__arscityBitmapClosedLocked = true;
    Object.defineProperty(source, 'needsUpdate', {
      configurable: true,
      set(_value: boolean) {
        // No-op: decoded ImageBitmap was already uploaded to GPU VRAM and closed;
        // prevent tex.clone() / cloned.needsUpdate = true from bumping source.version
        // and triggering WebGL texSubImage2D on a detached ImageBitmap.
      },
    });
  }

  private disposeTextureInternal(tex: THREE.Texture): void {
    const prev = this.isInternalDispose;
    this.isInternalDispose = true;
    try {
      THREE.Texture.prototype.dispose.call(tex);
    } finally {
      this.isInternalDispose = prev;
    }
  }

  private attachManagedTextureGuards(tex: THREE.Texture, url: string): void {
    const self = this;

    tex.dispose = function guardedSharedTextureDispose(): void {
      // Never allow external scene/map disposal sweeps to delete a shared MaterialLibrary
      // texture's WebGLTexture from VRAM while its ImageBitmap has already been closed.
      if (
        !self.isInternalDispose &&
        self.textureCache.get(url) === tex &&
        tex.userData?.bitmapClosed
      ) {
        return;
      }
      THREE.Texture.prototype.dispose.call(this);
    };

    tex.clone = function managedSharedTextureClone(): any {
      const wasBitmapClosed = Boolean(this.userData?.bitmapClosed);
      const uploadedVer = this.userData?.uploadedSourceVersion;
      if (wasBitmapClosed) {
        MaterialLibrary.lockClosedBitmapSource(this.source);
      }
      const cloned = THREE.Texture.prototype.clone.call(this);
      if (wasBitmapClosed && typeof uploadedVer === 'number') {
        this.source.version = uploadedVer;
      }
      cloned.flipY = this.flipY;
      cloned.premultiplyAlpha = this.premultiplyAlpha;
      cloned.anisotropy = this.anisotropy;
      cloned.colorSpace = this.colorSpace;
      cloned.generateMipmaps = this.generateMipmaps;
      cloned.minFilter = this.minFilter;
      cloned.magFilter = this.magFilter;
      cloned.wrapS = this.wrapS;
      cloned.wrapT = this.wrapT;
      cloned.userData = {
        ...(cloned.userData || {}),
        isSharedTexture: true,
        sourceUrl: url,
        realLoaded: Boolean(this.userData?.realLoaded),
        bitmapClosed: wasBitmapClosed,
        decodedViaImageBitmap: Boolean(this.userData?.decodedViaImageBitmap),
        uploadedSourceVersion: uploadedVer,
      };
      if (wasBitmapClosed) {
        MaterialLibrary.setTextureOnUpdate(cloned, null);
      } else if (!this.userData?.realLoaded) {
        self.syncClonedTextureOnLoad(this, cloned);
      } else {
        const existingOnUpdate = MaterialLibrary.getTextureOnUpdate(this);
        if (existingOnUpdate) {
          MaterialLibrary.setTextureOnUpdate(cloned, existingOnUpdate);
        }
      }
      return cloned;
    };
  }

  private createSecondaryContextProxyCanvas(bitmap: ImageBitmap): HTMLCanvasElement | null {
    if (typeof document === 'undefined') return null;
    const w = Number(bitmap?.width ?? 0);
    const h = Number(bitmap?.height ?? 0);
    if (w <= 0 || h <= 0) return null;

    const maxPx = MaterialLibrary.SECONDARY_PROXY_MAX_PX;
    const scale = Math.max(w, h) > maxPx ? maxPx / Math.max(w, h) : 1;
    const dstW = Math.max(1, Math.round(w * scale));
    const dstH = Math.max(1, Math.round(h * scale));
    const canvas = document.createElement('canvas');
    canvas.width = dstW;
    canvas.height = dstH;
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;

    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    try {
      // Preserves exact preFlipped orientation matching tex.flipY = false for secondary WebGL2 contexts
      ctx.drawImage(bitmap as unknown as CanvasImageSource, 0, 0, dstW, dstH);
    } catch {
      ctx.fillStyle = '#808080';
      ctx.fillRect(0, 0, dstW, dstH);
    }
    return canvas;
  }

  private releaseUploadedBitmap(tex: THREE.Texture | null, bitmap: ImageBitmap | null): void {
    if (!bitmap || !this.activeImageBitmaps.has(bitmap)) {
      if (tex) {
        MaterialLibrary.lockClosedBitmapSource(tex.source);
        tex.userData = {
          ...(tex.userData || {}),
          isSharedTexture: true,
          bitmapClosed: true,
          uploadedSourceVersion: tex.userData?.uploadedSourceVersion ?? tex.source.version,
        };
        MaterialLibrary.setTextureOnUpdate(tex, null);
      }
      return;
    }

    // If a secondary WebGL2 context (e.g. BuildingThumbnailRenderer) uploaded this texture first,
    // ensure the primary 3D Engine renderer uploads the full 2K ImageBitmap BEFORE we close it.
    if (
      tex &&
      this.primaryRenderer &&
      typeof this.primaryRenderer.initTexture === 'function' &&
      !this.isUploadingToPrimary &&
      !tex.userData?.uploadedToPrimary
    ) {
      tex.userData = { ...(tex.userData || {}), uploadedToPrimary: true };
      this.isUploadingToPrimary = true;
      try {
        this.primaryRenderer.initTexture(tex);
      } catch {
        // Safe ignore in headless / mock contexts
      } finally {
        this.isUploadingToPrimary = false;
      }
    }

    // Build a lightweight 128x128 proxy canvas (~64 KB vs 16 MB = 99.6% RAM freed) BEFORE closing bitmap
    // so secondary WebGL2 contexts (BuildingThumbnailRenderer, CAD studio preview) upload valid pixels
    // with 0 detached-buffer WebGL errors while primary 3D VRAM retains full 2048x2048 resolution.
    const proxyCanvas = tex ? this.createSecondaryContextProxyCanvas(bitmap) : null;

    this.activeImageBitmaps.delete(bitmap);
    try {
      if (typeof bitmap.close === 'function') {
        bitmap.close();
      }
    } catch {
      // Ignore already-closed bitmap errors
    }
    this.imageBitmapsClosedCount++;
    if (tex) {
      if (proxyCanvas && tex.source) {
        // Swap source.data directly WITHOUT bumping source.version so primary 3D WebGL2 never re-uploads
        tex.source.data = proxyCanvas;
      }
      MaterialLibrary.lockClosedBitmapSource(tex.source);
      tex.userData = {
        ...(tex.userData || {}),
        isSharedTexture: true,
        bitmapClosed: true,
        hasSecondaryProxy: Boolean(proxyCanvas),
        uploadedSourceVersion: tex.source.version,
      };
      MaterialLibrary.setTextureOnUpdate(tex, null);
    }
  }

  private async decodeUrlToImageBitmap(
    url: string
  ): Promise<{ bitmap: ImageBitmap; preFlipped: boolean }> {
    const response = await fetch(url);
    if (!response || !response.ok) {
      throw new Error(`HTTP ${response ? response.status : 'ERR'} fetching ${url}`);
    }
    const blob = await response.blob();
    try {
      // Decode off the main thread at full native 2K/1K resolution with vertical flip already baked in
      const bitmap = await createImageBitmap(blob, {
        imageOrientation: 'flipY',
        premultiplyAlpha: 'none',
        colorSpaceConversion: 'none',
      });
      return { bitmap, preFlipped: true };
    } catch {
      // Fallback for runtimes/mocks that accept createImageBitmap(blob) without options
      const bitmap = await createImageBitmap(blob);
      return { bitmap, preFlipped: false };
    }
  }

  /**
   * Eagerly waits for all in-flight CC0 PBR texture fetches (up to timeoutMs), flushes
   * the entire GPU upload queue, and initializes textures on WebGLRenderer so zero
   * textures pop-in or stall during gameplay.
   */
  public async preloadAllActiveTextures(
    renderer?: THREE.WebGLRenderer | null,
    timeoutMs: number = 1800,
    onProgress?: (loaded: number, total: number) => void
  ): Promise<{ total: number; loaded: number }> {
    const inflight = Array.from(this.inflightTexturePromises);
    const total = Math.max(inflight.length, this.textureCache.size);
    let settled = 0;

    if (inflight.length > 0) {
      let raceDone = false;
      const tracked = inflight.map((p) =>
        p.finally(() => {
          settled++;
          if (!raceDone) {
            onProgress?.(settled, inflight.length);
          }
        })
      );
      await Promise.race([
        Promise.allSettled(tracked),
        new Promise<void>((resolve) => setTimeout(resolve, Math.max(50, timeoutMs))),
      ]);
      raceDone = true;
    }

    // Flush EVERY queued texture source swap immediately during preload (instead of 2/frame)
    while (this.pendingGpuUploads.length > 0) {
      this.flushTextureUploadQueue(64);
    }

    // Pre-upload every cached texture to GPU VRAM during preload screen (triggers onUpdate -> bitmap.close())
    if (renderer && typeof renderer.initTexture === 'function') {
      this.primaryRenderer = renderer;
      this.isUploadingToPrimary = true;
      try {
        for (const tex of this.textureCache.values()) {
          if (tex && tex.image && !tex.userData?.bitmapClosed) {
            try {
              tex.userData = { ...(tex.userData || {}), uploadedToPrimary: true };
              renderer.initTexture(tex);
            } catch {
              // Safe ignore in headless / mock contexts
            }
          }
        }
      } finally {
        this.isUploadingToPrimary = false;
      }
    }

    return { total, loaded: this.realTexturesLoadedCount };
  }

  /**
   * Safe asynchronous texture loader with sRGB / linear handling.
   * Uses off-main-thread `fetch` -> `createImageBitmap` decoding + `bitmap.close()` right after
   * GPU upload to eliminate main-thread decode stalls and slash transient RAM spikes while
   * keeping 100% full 2K PBR texture fidelity on high/ultra presets.
   * Falls back seamlessly to `THREE.TextureLoader` when `createImageBitmap` is unavailable.
   */
  public loadTexture(
    url: string,
    isColor: boolean = true,
    fallbackGen?: () => THREE.Texture,
    options?: { isAO?: boolean }
  ): THREE.Texture {
    if (this.textureCache.has(url)) {
      return this.textureCache.get(url)!;
    }

    this.totalTexturesAttempted++;

    const useImageBitmap = MaterialLibrary.supportsImageBitmapDecode();
    const canStreamRealAsset =
      typeof window !== 'undefined' && (useImageBitmap || typeof Image !== 'undefined');

    let initialTex: THREE.Texture;
    if (canStreamRealAsset) {
      initialTex = this.createInstantPlaceholderTexture(url, isColor, options?.isAO);
    } else if (fallbackGen) {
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
    initialTex.anisotropy = this.maxAnisotropy;
    initialTex.generateMipmaps = true;
    initialTex.minFilter = THREE.LinearMipmapLinearFilter;
    initialTex.magFilter = THREE.LinearFilter;
    initialTex.colorSpace = isColor ? THREE.SRGBColorSpace : THREE.NoColorSpace;
    if (options?.isAO) {
      initialTex.channel = 0;
    }
    initialTex.userData = { ...(initialTex.userData || {}), sourceUrl: url, isSharedTexture: true };
    this.attachManagedTextureGuards(initialTex, url);
    this.textureCache.set(url, initialTex);

    // Stream real CC0 photo asset (KTX2 dual-loader if manifest provides .ktx2, else off-main-thread ImageBitmap or TextureLoader)
    if (canStreamRealAsset) {
      const loadGen = this.decodeGeneration;
      let resolveLoad!: () => void;
      const loadPromise = new Promise<void>((res) => {
        resolveLoad = res;
      });
      this.inflightTexturePromises.add(loadPromise);
      let trackingFinished = false;
      const finishTracking = () => {
        if (trackingFinished) return;
        trackingFinished = true;
        this.inflightTexturePromises.delete(loadPromise);
        resolveLoad();
      };

      const applyLoaded = (loadedTex: THREE.Texture, usedKtx2: boolean = false) => {
        if (loadGen !== this.decodeGeneration) {
          finishTracking();
          return;
        }
        this.enqueueTextureUpload(() => {
          if (loadGen !== this.decodeGeneration) return;
          // Adaptive resolution tiering for non-compressed JPG images on low/medium presets (never downscales on high/ultra!)
          if (!usedKtx2 && loadedTex.image) {
            const resized = this.downsampleImageIfNeeded(loadedTex.image, this.maxTextureResolution);
            if (resized !== loadedTex.image) {
              loadedTex.source = new THREE.Source(resized);
            }
          }

          // Dispose stale immutable WebGL2 texStorage2D GPU allocation and adopt the new loaded Image source
          this.disposeTextureInternal(initialTex);
          initialTex.source = loadedTex.source;
          initialTex.flipY = loadedTex.flipY;
          initialTex.premultiplyAlpha = loadedTex.premultiplyAlpha;
          initialTex.wrapS = THREE.RepeatWrapping;
          initialTex.wrapT = THREE.RepeatWrapping;
          initialTex.generateMipmaps = !usedKtx2;
          initialTex.minFilter = THREE.LinearMipmapLinearFilter;
          initialTex.magFilter = THREE.LinearFilter;
          initialTex.anisotropy = this.maxAnisotropy;
          initialTex.colorSpace = isColor ? THREE.SRGBColorSpace : THREE.NoColorSpace;
          if (options?.isAO) {
            initialTex.channel = 0;
          }
          initialTex.userData = {
            ...(initialTex.userData || {}),
            isSharedTexture: true,
            sourceUrl: url,
            realLoaded: true,
            isInstantPlaceholder: false,
            ktx2: usedKtx2,
            decodedViaImageBitmap: false,
            bitmapClosed: false,
          };
          initialTex.needsUpdate = true;

          const listeners = this.textureSourceListeners.get(initialTex);
          if (listeners) {
            for (const cb of listeners) {
              cb(loadedTex.source);
            }
            this.textureSourceListeners.delete(initialTex);
          }

          this.realTexturesLoadedCount++;
        });
        finishTracking();
      };

      const applyLoadedBitmap = (bitmap: ImageBitmap, preFlipped: boolean) => {
        if (loadGen !== this.decodeGeneration) {
          try {
            if (typeof bitmap.close === 'function') bitmap.close();
          } catch {}
          this.imageBitmapsClosedCount++;
          finishTracking();
          return;
        }
        this.imageBitmapsDecodedCount++;
        this.activeImageBitmaps.add(bitmap);

        this.enqueueTextureUpload(() => {
          if (loadGen !== this.decodeGeneration) {
            this.releaseUploadedBitmap(null, bitmap);
            return;
          }

          let finalImage: ImageBitmap | HTMLCanvasElement = bitmap;
          let liveBitmapForGpuCleanup: ImageBitmap | null = bitmap;

          // Keep 100% native full 2K fidelity on high/ultra (maxTextureResolution >= 2048).
          // Only downscale on low (512) / medium (1024), closing the oversized source bitmap immediately after copy.
          if (this.maxTextureResolution < 2048) {
            const resized = this.downsampleImageIfNeeded(bitmap, this.maxTextureResolution);
            if (resized !== bitmap) {
              finalImage = resized as HTMLCanvasElement;
              this.releaseUploadedBitmap(null, bitmap);
              liveBitmapForGpuCleanup = null;
            }
          }

          const newSource = new THREE.Source(finalImage);
          // Dispose stale 2x2 placeholder GPU allocation BEFORE adopting new source & attaching bitmap disposal hook
          this.disposeTextureInternal(initialTex);
          initialTex.source = newSource;
          initialTex.flipY = !preFlipped;
          initialTex.premultiplyAlpha = false;
          initialTex.wrapS = THREE.RepeatWrapping;
          initialTex.wrapT = THREE.RepeatWrapping;
          initialTex.generateMipmaps = true;
          initialTex.minFilter = THREE.LinearMipmapLinearFilter;
          initialTex.magFilter = THREE.LinearFilter;
          initialTex.anisotropy = this.maxAnisotropy;
          initialTex.colorSpace = isColor ? THREE.SRGBColorSpace : THREE.NoColorSpace;
          if (options?.isAO) {
            initialTex.channel = 0;
          }
          initialTex.userData = {
            ...(initialTex.userData || {}),
            isSharedTexture: true,
            sourceUrl: url,
            realLoaded: true,
            isInstantPlaceholder: false,
            ktx2: false,
            decodedViaImageBitmap: true,
            bitmapClosed: liveBitmapForGpuCleanup === null,
            imageBitmapWidth: (finalImage as { width?: number }).width ?? 0,
            imageBitmapHeight: (finalImage as { height?: number }).height ?? 0,
          };

          if (liveBitmapForGpuCleanup) {
            const bmp = liveBitmapForGpuCleanup;
            const handleUploaded = (uploadedTex?: THREE.Texture) => {
              this.releaseUploadedBitmap(initialTex, bmp);
              if (uploadedTex && uploadedTex !== initialTex) {
                uploadedTex.userData = {
                  ...(uploadedTex.userData || {}),
                  bitmapClosed: true,
                  uploadedSourceVersion: initialTex.userData.uploadedSourceVersion,
                };
                MaterialLibrary.setTextureOnUpdate(uploadedTex, null);
              }
            };
            MaterialLibrary.setTextureOnUpdate(initialTex, handleUploaded);

            const onManualDispose = () => {
              initialTex.removeEventListener('dispose', onManualDispose);
              this.releaseUploadedBitmap(initialTex, bmp);
            };
            initialTex.addEventListener('dispose', onManualDispose);
          } else {
            MaterialLibrary.setTextureOnUpdate(initialTex, null);
          }

          initialTex.needsUpdate = true;

          const listeners = this.textureSourceListeners.get(initialTex);
          if (listeners) {
            for (const cb of listeners) {
              cb(newSource);
            }
            this.textureSourceListeners.delete(initialTex);
          }

          this.realTexturesLoadedCount++;
        });
        finishTracking();
      };

      const applyProceduralFallback = (err: unknown) => {
        if (loadGen !== this.decodeGeneration) {
          finishTracking();
          return;
        }
        console.warn(`[MaterialLibrary] Failed to load real texture at "${url}", using procedural fallback.`, err);
        this.fallbackMaterials.add(url);
        if (fallbackGen) {
          this.enqueueTextureUpload(() => {
            if (loadGen !== this.decodeGeneration) return;
            try {
              const fbTex = fallbackGen();
              if (fbTex && fbTex.source) {
                this.disposeTextureInternal(initialTex);
                initialTex.source = fbTex.source;
                initialTex.flipY = fbTex.flipY;
                initialTex.userData = {
                  ...(initialTex.userData || {}),
                  isSharedTexture: true,
                  sourceUrl: url,
                  isInstantPlaceholder: false,
                  isProceduralFallback: true,
                };
                initialTex.needsUpdate = true;
                const listeners = this.textureSourceListeners.get(initialTex);
                if (listeners) {
                  for (const cb of listeners) cb(fbTex.source);
                  this.textureSourceListeners.delete(initialTex);
                }
              }
            } catch {
              // Retain 2x2 solid placeholder safely
            }
          });
        }
        finishTracking();
      };

      const tryTextureLoader = () => {
        if (typeof Image === 'undefined') {
          applyProceduralFallback(new Error('Image API unavailable for TextureLoader fallback'));
          return;
        }
        this.fallbackTextureLoaderCount++;
        this.textureLoader.load(
          url,
          (tex) => applyLoaded(tex, false),
          undefined,
          applyProceduralFallback
        );
      };

      const tryStandard = () => {
        if (useImageBitmap) {
          this.decodeUrlToImageBitmap(url)
            .then(({ bitmap, preFlipped }) => applyLoadedBitmap(bitmap, preFlipped))
            .catch((err) => {
              if (typeof Image !== 'undefined') {
                tryTextureLoader();
              } else {
                applyProceduralFallback(err);
              }
            });
        } else {
          tryTextureLoader();
        }
      };

      const ktx2Url = url.endsWith('.ktx2') ? url : this.resolveKtx2Url(url);
      if (this.ktx2Loader && ktx2Url) {
        this.ktx2Loader.load(
          ktx2Url,
          (tex) => applyLoaded(tex, true),
          undefined,
          tryStandard
        );
      } else {
        tryStandard();
      }
    }

    return initialTex;
  }

  public loadRealPbrSet(
    packName: string,
    hasAo: boolean,
    fallbackPkgFactory: () => {
      albedo?: THREE.Texture;
      map?: THREE.Texture;
      normal?: THREE.Texture;
      normalMap?: THREE.Texture;
      roughness?: THREE.Texture;
      roughnessMap?: THREE.Texture;
      ao?: THREE.Texture;
    }
  ): {
    map: THREE.Texture;
    normalMap: THREE.Texture;
    roughnessMap: THREE.Texture;
    aoMap?: THREE.Texture;
  } {
    let cachedFallback: ReturnType<typeof fallbackPkgFactory> | null = null;
    const getFb = () => {
      if (!cachedFallback) cachedFallback = fallbackPkgFactory();
      return cachedFallback;
    };
    const map = this.loadTexture(
      `/assets/textures/${packName}/color.jpg`,
      true,
      () => getFb().albedo ?? getFb().map!
    );
    const normalMap = this.loadTexture(
      `/assets/textures/${packName}/normal.jpg`,
      false,
      () => getFb().normal ?? getFb().normalMap!
    );
    const roughnessMap = this.loadTexture(
      `/assets/textures/${packName}/roughness.jpg`,
      false,
      () => getFb().roughness ?? getFb().roughnessMap!
    );
    const aoMap = hasAo
      ? this.loadTexture(
          `/assets/textures/${packName}/ao.jpg`,
          false,
          () => getFb().ao ?? this.createDummyTexture(),
          { isAO: true }
        )
      : undefined;
    return { map, normalMap, roughnessMap, aoMap };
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
        Math.min(1.15, mat.normalScale.x),
        Math.min(1.15, mat.normalScale.y)
      );
    }
    if (mat.userData.allowEnvMap !== true && !mat.userData.isPorousMatte) {
      mat.envMap = null;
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
    roughnessVal: number = 0.90,
    normalScaleVal: number = 0.78,
    envIntensityVal: number = 0.32
  ): THREE.MeshStandardMaterial {
    const safeRough = THREE.MathUtils.clamp(roughnessVal, 0.80, 0.96);
    const safeNormal = THREE.MathUtils.clamp(normalScaleVal, 0.65, 1.05);
    const safeEnv = THREE.MathUtils.clamp(envIntensityVal, 0.25, 0.42);
    mat.roughness = safeRough;
    mat.metalness = 0.0;
    mat.envMap = this.globalEnvMap;
    mat.envMapIntensity = safeEnv;
    mat.bumpMap = null;
    mat.bumpScale = 0.0;
    if (mat.aoMap) {
      mat.aoMap.channel = 0;
      mat.aoMapIntensity = Math.max(mat.aoMapIntensity || 0.9, 0.85);
    }
    mat.normalScale = new THREE.Vector2(safeNormal, safeNormal);
    mat.emissive.setHex(0x000000);
    mat.emissiveIntensity = 0.0;
    mat.map?.repeat.set(1, 1);
    mat.normalMap?.repeat.set(1, 1);
    mat.roughnessMap?.repeat.set(1, 1);
    mat.aoMap?.repeat.set(1, 1);
    mat.userData.isPorousMatte = true;
    mat.userData.allowEnvMap = true;
    mat.userData.baseRoughness = safeRough;
    mat.userData.baseMetalness = 0.0;
    mat.userData.baseEnvMapIntensity = safeEnv;
    return mat;
  }

  private configureInteriorFloor(mat: THREE.MeshStandardMaterial): THREE.MeshStandardMaterial {
    mat.roughness = 0.52;
    mat.metalness = 0.0;
    mat.bumpMap = null;
    mat.bumpScale = 0.0;
    if (mat.aoMap) {
      mat.aoMap.channel = 0;
      mat.aoMapIntensity = Math.max(mat.aoMapIntensity || 0.85, 0.75);
    }
    mat.envMap = this.globalEnvMap;
    mat.envMapIntensity = 0.35;
    mat.normalScale = new THREE.Vector2(0.35, 0.35);
    mat.map?.repeat.set(1, 1);
    mat.normalMap?.repeat.set(1, 1);
    mat.roughnessMap?.repeat.set(1, 1);
    mat.aoMap?.repeat.set(1, 1);
    mat.userData.isPorousMatte = false;
    mat.userData.allowEnvMap = true;
    mat.userData.baseRoughness = 0.52;
    mat.userData.baseMetalness = 0.0;
    mat.userData.baseEnvMapIntensity = 0.35;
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
      // 1. Aspal Hotmix Jalan Realistis 2K PBR (abu-abu agregat alami + anti-tiling + safe roughnessMap)
      case 'asphalt':
      case 'road_asphalt': {
        const pbr = this.loadRealPbrSet('aspal', false, () => ProceduralTextureGen.getAsphaltPackage(512));
        const mat = new THREE.MeshStandardMaterial({
          map: pbr.map,
          normalMap: pbr.normalMap,
          roughnessMap: pbr.roughnessMap,
          color: options.color !== undefined ? new THREE.Color(options.color) : new THREE.Color(0x8c939c),
          side: THREE.DoubleSide,
          polygonOffset: true,
          polygonOffsetFactor: -1,
          polygonOffsetUnits: -1,
        });
        const defaultRough = 0.88;
        return this.injectSmoothOrganicWetnessShader(
          this.configurePorousMatte(mat, options.roughness ?? defaultRough, 0.78, 0.22)
        );
      }

      // 1b. Jalur Sepeda Khusus (Green Hotmix Asphalt)
      case 'cycle':
      case 'cycle_track': {
        const pbr = this.loadRealPbrSet('aspal', false, () => ProceduralTextureGen.getAsphaltPackage(512));
        const mat = new THREE.MeshStandardMaterial({
          map: pbr.map,
          normalMap: pbr.normalMap,
          roughnessMap: pbr.roughnessMap,
          color: options.color !== undefined ? new THREE.Color(options.color) : new THREE.Color(0x2e6f40),
          side: THREE.DoubleSide,
          polygonOffset: true,
          polygonOffsetFactor: -1,
          polygonOffsetUnits: -1,
        });
        return this.injectSmoothOrganicWetnessShader(
          this.configurePorousMatte(mat, options.roughness ?? 0.90, 0.75, 0.30)
        );
      }

      // 1c. Aspal Gang Lingkungan (Compact Aggregate Alley Asphalt)
      case 'alley':
      case 'road_alley':
      case 'asphalt_alley': {
        const pbr = this.loadRealPbrSet('aspal', false, () => ProceduralTextureGen.getAsphaltPackage(512));
        const mat = new THREE.MeshStandardMaterial({
          map: pbr.map,
          normalMap: pbr.normalMap,
          roughnessMap: pbr.roughnessMap,
          color: options.color !== undefined ? new THREE.Color(options.color) : new THREE.Color(0xa3acb5),
          side: THREE.DoubleSide,
          polygonOffset: true,
          polygonOffsetFactor: -1,
          polygonOffsetUnits: -1,
        });
        return this.injectSmoothOrganicWetnessShader(
          this.configurePorousMatte(mat, options.roughness ?? 0.90, 0.78, 0.30)
        );
      }

      // 2. Beton Struktural & Papan Bekisting 2K PBR
      case 'concrete':
      case 'concrete_board':
      case 'concrete_slab': {
        const pbr = this.loadRealPbrSet('beton', false, () => ProceduralTextureGen.getBoardFormedConcretePackage(512));
        const mat = new THREE.MeshStandardMaterial({
          map: pbr.map,
          normalMap: pbr.normalMap,
          roughnessMap: pbr.roughnessMap,
          color: options.color !== undefined ? new THREE.Color(options.color) : 0xe6e4df,
        });
        return this.applyRealLifeSurfaceShader(
          this.configurePorousMatte(mat, options.roughness ?? 0.88, 0.75, 0.32),
          { antiTiling: true, groundWeathering: true, minDryRoughness: 0.72 }
        );
      }

      // 3. Bata Merah Ekspos 2K PBR
      case 'brick':
      case 'bata_merah': {
        const pbr = this.loadRealPbrSet('bata_merah', true, () => ProceduralTextureGen.getBrickPackage(512));
        const mat = new THREE.MeshStandardMaterial({
          map: pbr.map,
          normalMap: pbr.normalMap,
          roughnessMap: pbr.roughnessMap,
          aoMap: pbr.aoMap,
          aoMapIntensity: 0.95,
          color: options.color !== undefined ? new THREE.Color(options.color) : 0xf2ece6,
        });
        return this.applyRealLifeSurfaceShader(
          this.configurePorousMatte(mat, options.roughness ?? 0.90, 0.92, 0.30),
          { antiTiling: true, groundWeathering: true, minDryRoughness: 0.74 }
        );
      }

      // 4. Plester Dinding Halus 2K PBR & Warm Ivory Tropical Stucco
      case 'impostor_facade': {
        const wallHex =
          typeof options.color === 'string'
            ? options.color
            : typeof options.color === 'number'
            ? `#${options.color.toString(16).padStart(6, '0')}`
            : '#f0ede6';
        const tex = ProceduralTextureGen.getBakedFacadeImpostorTexture(wallHex, 'punched', 512);
        const emissiveTex = ProceduralTextureGen.getBakedFacadeImpostorEmissiveTexture('punched', 512);
        const pkg = ProceduralTextureGen.getPlasterPackage(512);
        const mat = new THREE.MeshStandardMaterial({
          map: tex,
          normalMap: pkg.normal,
          roughnessMap: pkg.roughness,
          emissive: new THREE.Color(0x000000),
          emissiveMap: emissiveTex,
          emissiveIntensity: 0,
        });
        return this.configurePorousMatte(mat, 0.90, 0.65, 0.30);
      }

      case 'plaster':
      case 'plester':
      case 'wall': {
        const pbr = this.loadRealPbrSet('plester', false, () => ProceduralTextureGen.getPlasterPackage(512));
        const mat = new THREE.MeshStandardMaterial({
          map: pbr.map,
          normalMap: pbr.normalMap,
          roughnessMap: pbr.roughnessMap,
          color: options.color !== undefined ? new THREE.Color(options.color) : 0xf0ede6,
        });
        return this.applyRealLifeSurfaceShader(
          this.configurePorousMatte(mat, options.roughness ?? 0.90, 0.68, 0.32),
          { antiTiling: true, groundWeathering: true, minDryRoughness: 0.75 }
        );
      }

      // 5. Genteng Tanah Liat Nusantara 2K PBR
      case 'roof_tile':
      case 'clay_tile':
      case 'genteng':
      case 'terracotta_tile':
      case 'terracotta_tiles': {
        const pbr = this.loadRealPbrSet('genteng', false, () => ProceduralTextureGen.getTerracottaPackage(512));
        const mat = new THREE.MeshStandardMaterial({
          map: pbr.map,
          normalMap: pbr.normalMap,
          roughnessMap: pbr.roughnessMap,
          color: options.color !== undefined ? new THREE.Color(options.color) : 0xe8ddd4,
          transparent: false,
          opacity: 1.0,
          depthWrite: true,
        });
        return this.applyRealLifeSurfaceShader(
          this.configurePorousMatte(mat, options.roughness ?? 0.88, 0.95, 0.34),
          { antiTiling: true, groundWeathering: false, minDryRoughness: 0.68 }
        );
      }

      // 6a. Lantai Parket Kayu Dalam Ruangan 2K PBR (Warm satin finish)
      case 'wood_floor': {
        const pbr = this.loadRealPbrSet('kayu', false, () => ProceduralTextureGen.getTeakWoodPackage(512));
        const mat = new THREE.MeshStandardMaterial({
          map: pbr.map,
          normalMap: pbr.normalMap,
          roughnessMap: pbr.roughnessMap,
          color: options.color !== undefined ? new THREE.Color(options.color) : 0xffffff,
          transparent: false,
          opacity: 1.0,
          depthWrite: true,
        });
        return this.configureInteriorFloor(mat);
      }

      // 6b. Kayu Jati Struktural / Fasad / Plafon Atap Eksterior 2K PBR
      case 'wood':
      case 'wood_slat':
      case 'door_wood': {
        const pbr = this.loadRealPbrSet('kayu', false, () => ProceduralTextureGen.getTeakWoodPackage(512));
        const mat = new THREE.MeshStandardMaterial({
          map: pbr.map,
          normalMap: pbr.normalMap,
          roughnessMap: pbr.roughnessMap,
          color: options.color !== undefined ? new THREE.Color(options.color) : 0xf2ebe1,
          transparent: false,
          opacity: 1.0,
          depthWrite: true,
        });
        return this.applyRealLifeSurfaceShader(
          this.configurePorousMatte(mat, options.roughness ?? 0.88, 0.78, 0.32),
          { antiTiling: true, groundWeathering: false, minDryRoughness: 0.68 }
        );
      }

      // 7. Rumput Taman Tropis 2K PBR
      case 'grass':
      case 'lawn': {
        const pbr = this.loadRealPbrSet('rumput', true, () => ProceduralTextureGen.getGrassPackage(512));
        const mat = new THREE.MeshStandardMaterial({
          map: pbr.map,
          normalMap: pbr.normalMap,
          roughnessMap: pbr.roughnessMap,
          aoMap: pbr.aoMap,
          aoMapIntensity: 0.9,
          color: options.color !== undefined ? new THREE.Color(options.color) : 0xdce4d5,
        });
        return this.applyRealLifeSurfaceShader(
          this.configurePorousMatte(mat, options.roughness ?? 0.92, 0.75, 0.30),
          { antiTiling: true, groundWeathering: false, minDryRoughness: 0.78 }
        );
      }

      // 7b. Pasir Pantai Keemasan 2K PBR, Tebing Cadas Pegunungan 2K PBR, Granit Puncak, & Air Danau
      case 'sand_beach':
      case 'beach_sand':
      case 'pasir': {
        const pbr = this.loadRealPbrSet('pasir', true, () => ProceduralTextureGen.getGrassPackage(512));
        const mat = new THREE.MeshStandardMaterial({
          map: pbr.map,
          normalMap: pbr.normalMap,
          roughnessMap: pbr.roughnessMap,
          aoMap: pbr.aoMap,
          aoMapIntensity: 0.85,
          color: options.color !== undefined ? new THREE.Color(options.color) : new THREE.Color(0xf0e8da),
        });
        return this.applyRealLifeSurfaceShader(
          this.configurePorousMatte(mat, options.roughness ?? 0.90, 0.72, 0.30),
          { antiTiling: true, minDryRoughness: 0.76 }
        );
      }

      case 'rock_cliff':
      case 'cliff_stone':
      case 'tebing_batu': {
        const pbr = this.loadRealPbrSet('tebing_batu', true, () => ProceduralTextureGen.getStoneCandiPackage(512));
        const mat = new THREE.MeshStandardMaterial({
          map: pbr.map,
          normalMap: pbr.normalMap,
          roughnessMap: pbr.roughnessMap,
          aoMap: pbr.aoMap,
          aoMapIntensity: 0.95,
          color: options.color !== undefined ? new THREE.Color(options.color) : new THREE.Color(0xcbd5e1),
        });
        return this.applyRealLifeSurfaceShader(
          this.configurePorousMatte(mat, options.roughness ?? 0.92, 0.98, 0.30),
          { antiTiling: true, minDryRoughness: 0.76 }
        );
      }

      case 'highland_granite':
      case 'peak_granite': {
        const pbr = this.loadRealPbrSet('tebing_batu', true, () => ProceduralTextureGen.getStoneCandiPackage(512));
        const mat = new THREE.MeshStandardMaterial({
          map: pbr.map,
          normalMap: pbr.normalMap,
          roughnessMap: pbr.roughnessMap,
          aoMap: pbr.aoMap,
          aoMapIntensity: 0.90,
          color: options.color !== undefined ? new THREE.Color(options.color) : new THREE.Color(0xe2e8f0),
        });
        return this.applyRealLifeSurfaceShader(
          this.configurePorousMatte(mat, options.roughness ?? 0.90, 0.90, 0.32),
          { antiTiling: true, minDryRoughness: 0.74 }
        );
      }

      case 'lake_water': {
        const baseWater = this.getMaterial('water').clone();
        baseWater.color.set(options.color !== undefined ? options.color : 0x165b6e);
        baseWater.roughness = options.roughness ?? 0.10;
        baseWater.metalness = options.metalness ?? 0.06;
        baseWater.transparent = true;
        baseWater.opacity = options.opacity ?? 0.88;
        return this.applyPlanarWaterShader(baseWater);
      }

      // 8. Paving Block Trotoar & Pedestrian 2K PBR
      case 'paving':
      case 'paving_block':
      case 'sidewalk_paving': {
        const pbr = this.loadRealPbrSet('paving', true, () => ProceduralTextureGen.getPavingPackage(512));
        const mat = new THREE.MeshStandardMaterial({
          map: pbr.map,
          normalMap: pbr.normalMap,
          roughnessMap: pbr.roughnessMap,
          aoMap: pbr.aoMap,
          aoMapIntensity: 0.92,
          color: options.color !== undefined ? new THREE.Color(options.color) : new THREE.Color(0xd8dce0),
          side: THREE.DoubleSide,
          polygonOffset: true,
          polygonOffsetFactor: -1,
          polygonOffsetUnits: -1,
        });
        return this.injectSmoothOrganicWetnessShader(
          this.configurePorousMatte(mat, options.roughness ?? 0.89, 0.88, 0.32)
        );
      }

      // 9. Plat Trotoar Beton 2K PBR
      case 'trotoar':
      case 'sidewalk':
      case 'sidewalk_curb': {
        const pbr = this.loadRealPbrSet('trotoar', true, () => ProceduralTextureGen.getPavingPackage(512));
        const mat = new THREE.MeshStandardMaterial({
          map: pbr.map,
          normalMap: pbr.normalMap,
          roughnessMap: pbr.roughnessMap,
          aoMap: pbr.aoMap,
          aoMapIntensity: 0.90,
          color: options.color !== undefined ? new THREE.Color(options.color) : new THREE.Color(0xdce0e4),
        });
        return this.injectSmoothOrganicWetnessShader(
          this.configurePorousMatte(mat, options.roughness ?? 0.89, 0.82, 0.32)
        );
      }

      // Tactile Paving Block (Jalur Pemandu Disabilitas Kuning)
      case 'tactile_paving':
      case 'tactile': {
        const pkg = ProceduralTextureGen.getTactilePavingPackage(512);
        const mat = new THREE.MeshStandardMaterial({
          map: pkg.map,
          normalMap: pkg.normalMap,
          roughnessMap: pkg.roughnessMap,
          aoMap: pkg.ao,
          aoMapIntensity: 0.88,
        });
        return this.configurePorousMatte(mat, 0.88, 0.78, 0.28);
      }

      // 10. Tanah Subur / Resapan 2K PBR
      case 'soil':
      case 'tanah':
      case 'ground': {
        const pbr = this.loadRealPbrSet('tanah', false, () => ProceduralTextureGen.getGrassPackage(512));
        const mat = new THREE.MeshStandardMaterial({
          map: pbr.map,
          normalMap: pbr.normalMap,
          roughnessMap: pbr.roughnessMap,
        });
        return this.applyRealLifeSurfaceShader(
          this.configurePorousMatte(mat, options.roughness ?? 0.94, 0.76, 0.28),
          { antiTiling: true, minDryRoughness: 0.78 }
        );
      }

      // 11a. Batu Alam & Dinding Batu Berfaset 2K PBR
      case 'stone_wall': {
        const pbr = this.loadRealPbrSet('batu_alam', true, () => ProceduralTextureGen.getStoneWallPackage(512));
        const mat = new THREE.MeshStandardMaterial({
          map: pbr.map,
          normalMap: pbr.normalMap,
          roughnessMap: pbr.roughnessMap,
          aoMap: pbr.aoMap,
          aoMapIntensity: 0.95,
          color: options.color !== undefined ? new THREE.Color(options.color) : 0xe5e7eb,
          transparent: false,
          opacity: 1.0,
          depthWrite: true,
        });
        return this.applyRealLifeSurfaceShader(
          this.configurePorousMatte(mat, options.roughness ?? 0.92, 0.95, 0.32),
          { antiTiling: true, groundWeathering: true, minDryRoughness: 0.74 }
        );
      }

      // 11b. Batu Andesit Pahat & Bakar 2K PBR
      case 'andesite': {
        const pbr = this.loadRealPbrSet('batu_alam', true, () => ProceduralTextureGen.getAndesitePackage(512));
        const mat = new THREE.MeshStandardMaterial({
          map: pbr.map,
          normalMap: pbr.normalMap,
          roughnessMap: pbr.roughnessMap,
          aoMap: pbr.aoMap,
          aoMapIntensity: 0.42,
          color: options.color !== undefined ? new THREE.Color(options.color) : 0xc8ced6,
          transparent: false,
          opacity: 1.0,
          depthWrite: true,
        });
        const configured = this.configurePorousMatte(mat, options.roughness ?? 0.92, 0.58, 0.28);
        configured.aoMapIntensity = 0.42;
        return this.applyRealLifeSurfaceShader(configured, {
          antiTiling: true,
          groundWeathering: false,
          minDryRoughness: 0.76,
        });
      }

      // 11c. Batu Kali / Cobblestone Pondasi 2K PBR
      case 'cobble': {
        const pbr = this.loadRealPbrSet('batu_alam', true, () => ProceduralTextureGen.getCobblePackage(512));
        const mat = new THREE.MeshStandardMaterial({
          map: pbr.map,
          normalMap: pbr.normalMap,
          roughnessMap: pbr.roughnessMap,
          aoMap: pbr.aoMap,
          aoMapIntensity: 0.55,
          color: options.color !== undefined ? new THREE.Color(options.color) : 0xd6d3d1,
          transparent: false,
          opacity: 1.0,
          depthWrite: true,
        });
        const configured = this.configurePorousMatte(mat, options.roughness ?? 0.93, 0.70, 0.28);
        configured.aoMapIntensity = 0.55;
        return this.applyRealLifeSurfaceShader(configured, {
          antiTiling: true,
          groundWeathering: true,
          minDryRoughness: 0.75,
        });
      }

      // 11. Batu Alam & Batu Candi Andesit Yogyakarta 2K PBR (calibrated architectural cut-stone relief without harsh boulder streaks)
      case 'stone_candi':
      case 'stone_plinth':
      case 'stone':
      case 'batu_alam': {
        const pbr = this.loadRealPbrSet('batu_alam', true, () => ProceduralTextureGen.getStoneCandiPackage(512));
        const mat = new THREE.MeshStandardMaterial({
          map: pbr.map,
          normalMap: pbr.normalMap,
          roughnessMap: pbr.roughnessMap,
          aoMap: pbr.aoMap,
          aoMapIntensity: 0.38,
          color: options.color !== undefined ? new THREE.Color(options.color) : 0xcdd2da,
          transparent: false,
          opacity: 1.0,
          depthWrite: true,
        });
        const configured = this.configurePorousMatte(mat, options.roughness ?? 0.93, 0.56, 0.28);
        configured.aoMapIntensity = 0.38;
        return this.applyRealLifeSurfaceShader(configured, {
          antiTiling: true,
          groundWeathering: false,
          minDryRoughness: 0.76,
        });
      }

      // Rooster Angin / Breeze Block
      case 'roster':
      case 'breeze_block':
      case 'roster_breeze_block': {
        const pkg = ProceduralTextureGen.getRosterPackage(512);
        const mat = new THREE.MeshStandardMaterial({
          map: pkg.albedo,
          normalMap: pkg.normal,
          roughnessMap: pkg.roughness,
          aoMap: pkg.ao,
          aoMapIntensity: 0.92,
        });
        return this.configurePorousMatte(mat, 0.90, 0.85, 0.30);
      }

      // 12. Metal Lembaran / Seng Gelap 1K PBR
      case 'metal':
      case 'zinc_roof':
      case 'dark_zinc':
      case 'dark_metal': {
        const pbr = this.loadRealPbrSet('metal', false, () => ProceduralTextureGen.getDarkZincRoofPackage(512));
        const mat = new THREE.MeshStandardMaterial({
          map: pbr.map,
          normalMap: pbr.normalMap,
          roughnessMap: pbr.roughnessMap,
          bumpMap: null,
          normalScale: new THREE.Vector2(0.55, 0.55),
          color: options.color !== undefined ? new THREE.Color(options.color) : 0x525864,
          emissive: new THREE.Color(0x000000),
          emissiveIntensity: 0.0,
          roughness: options.roughness ?? 0.44,
          metalness: options.metalness ?? 0.62,
          envMap: this.globalEnvMap,
          envMapIntensity: 0.55,
        });
        mat.userData.allowEnvMap = true;
        mat.userData.baseRoughness = mat.roughness;
        mat.userData.baseMetalness = mat.metalness;
        mat.userData.baseEnvMapIntensity = mat.envMapIntensity;
        return mat;
      }

      // 13. Air Genangan / Sungai / Laut (Animated Dual-Layer Fresnel + Real-Time Planar Mirror Reflection Water)
      case 'water':
      case 'air': {
        const fallbackNormal = ProceduralTextureGen.getWaterNormalPackage(512).normalMap;
        const normalTex = this.loadTexture('/assets/textures/air/normal.jpg', false, () => fallbackNormal);
        normalTex.repeat.set(4, 4);

        const mat = new THREE.MeshStandardMaterial({
          normalMap: normalTex,
          normalScale: new THREE.Vector2(0.28, 0.28),
          bumpMap: null,
          roughnessMap: null,
          color: options.color !== undefined ? new THREE.Color(options.color) : new THREE.Color(0x165b6e),
          roughness: 0.10,
          metalness: 0.06,
          envMap: this.globalEnvMap,
          envMapIntensity: 0.88,
          transparent: true,
          opacity: options.opacity ?? 0.88,
        });
        mat.userData.allowEnvMap = true;
        mat.userData.baseEnvMapIntensity = 0.88;
        return this.applyPlanarWaterShader(mat);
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
          opacity: options.opacity ?? (isNight ? THREE.MathUtils.lerp(0.24, nightOpacity, this.nightGlowFactor) : 0.24),
          transmission: 0,
          ior: 1.52,
          reflectivity: 0.86,
          clearcoat: 0.0,
          side: THREE.DoubleSide,
          envMap: this.globalEnvMap,
          envMapIntensity: isNight ? THREE.MathUtils.lerp(0.62, 0.24, this.nightGlowFactor) : 0.62,
          normalMap: null,
          bumpMap: null,
          roughnessMap: null,
          normalScale: new THREE.Vector2(0, 0),
          emissive: new THREE.Color(isNight && !isBalconyGlass ? nightEmissiveHex : 0x000000),
          emissiveMap:
            isNight && !isBalconyGlass
              ? ProceduralTextureGen.getInteriorWindowDepthTexture(isPrimary2700K ? '2700k' : '3000k', 256)
              : null,
          emissiveIntensity: isNight ? this.nightGlowFactor * nightMaxIntensity : 0,
          depthWrite: options.transparent === false,
          polygonOffset: true,
          polygonOffsetFactor: -2,
          polygonOffsetUnits: -2,
        });
        mat.userData.allowEnvMap = true;
        if (type === 'curtain_wall_glass' || type === 'glass_facade' || type === 'architectural_glass' || type === 'storefront_glass') {
          this.applyArchitecturalGlassFresnel(mat, 'curtain');
        }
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
          transmission: 0,
          ior: 1.52,
          reflectivity: 0.86,
          clearcoat: 0.0,
          envMap: this.globalEnvMap,
          envMapIntensity: isNight ? THREE.MathUtils.lerp(0.76, 0.26, this.nightGlowFactor) : 0.76,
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
        this.applyArchitecturalGlassFresnel(mat, 'ultra');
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
          opacity: options.opacity ?? (isNight ? THREE.MathUtils.lerp(0.26, 0.88, this.nightGlowFactor) : 0.26),
          transmission: 0,
          ior: 1.52,
          reflectivity: 0.65,
          clearcoat: 0.0,
          side: THREE.DoubleSide,
          envMap: this.globalEnvMap,
          envMapIntensity: isNight ? THREE.MathUtils.lerp(0.58, 0.20, this.nightGlowFactor) : 0.58,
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
        const pbr = this.loadRealPbrSet('beton', false, () => ProceduralTextureGen.getBoardFormedConcretePackage(512));
        const mat = new THREE.MeshStandardMaterial({
          map: pbr.map,
          normalMap: pbr.normalMap,
          roughnessMap: pbr.roughnessMap,
          color: options.color !== undefined ? new THREE.Color(options.color) : 0xe2e4e8,
          emissive: new THREE.Color(0x000000),
          emissiveIntensity: 0,
          polygonOffset: true,
          polygonOffsetFactor: -2,
          polygonOffsetUnits: -2,
        });
        return this.configurePorousMatte(mat, 0.90, 0.68, 0.30);
      }

      // Road Lane & Crosswalk Markings (thermoplastic painted asphalt grain, polygonOffset)
      case 'road_marking':
      case 'marking': {
        const pkg = ProceduralTextureGen.getAsphaltPackage(512);
        const mat = new THREE.MeshStandardMaterial({
          normalMap: pkg.normal,
          roughnessMap: pkg.roughness,
          color: options.color !== undefined ? new THREE.Color(options.color) : 0xe5e7eb,
          polygonOffset: true,
          polygonOffsetFactor: -2,
          polygonOffsetUnits: -2,
        });
        return this.configurePorousMatte(mat, 0.86, 0.65, 0.26);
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
        const pbrTile = this.loadRealPbrSet('keramik_granit', true, () => tilePkg);
        const mat = new THREE.MeshStandardMaterial({
          map: tex ?? tilePkg.map,
          normalMap: pbrTile.normalMap,
          roughnessMap: pbrTile.roughnessMap,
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
        const fabricPbr = this.loadRealPbrSet('kain_interior', true, () => pkg);
        const mat = new THREE.MeshStandardMaterial({
          map: pkg.albedo,
          normalMap: fabricPbr.normalMap,
          roughnessMap: fabricPbr.roughnessMap,
          side: THREE.DoubleSide,
        });
        return this.configurePorousMatte(mat, options.roughness ?? 0.94, 0.70, 0.28);
      }

      // 24. Papan Nama Toko (Storefront Commercial Signage - crisp non-glare satin fascia, warm night backlight)
      case 'storefront_sign':
      case 'store_sign': {
        const numericSeed = typeof options.color === 'number'
          ? options.color
          : typeof options.color === 'string'
          ? Array.from(options.color).reduce((acc, ch) => acc + ch.charCodeAt(0), 0)
          : 0;
        const tex = ProceduralTextureGen.getStoreSignboardTexture(numericSeed);
        tex.anisotropy = Math.max(tex.anisotropy || 1, this.maxAnisotropy, 16);
        const isNight = this.nightGlowFactor > 0.01;
        return new THREE.MeshStandardMaterial({
          map: tex,
          roughness: 0.72,
          metalness: 0.04,
          envMapIntensity: 0.08,
          emissive: new THREE.Color(0xffe8c2),
          emissiveMap: tex,
          emissiveIntensity: isNight ? 0.12 + this.nightGlowFactor * 0.78 : 0.0,
          polygonOffset: true,
          polygonOffsetFactor: -2,
          polygonOffsetUnits: -2,
        });
      }

      // Foliage 1K PBR (Real leafy tropical texture, wind shader, calm organic shading)
      case 'foliage':
      case 'foliage_canopy':
      case 'shrub_foliage':
      case 'daun': {
        const pbr = this.loadRealPbrSet('daun', false, () => ({
          albedo: ProceduralTextureGen.getFoliageTexture(256),
          normal: ProceduralTextureGen.getGrassPackage(256).normal,
          roughness: ProceduralTextureGen.getGrassPackage(256).roughness,
        }));
        const mat = new THREE.MeshStandardMaterial({
          map: pbr.map,
          normalMap: pbr.normalMap,
          roughnessMap: pbr.roughnessMap,
          color: options.color !== undefined ? new THREE.Color(options.color) : 0x6f8b5e,
        });
        this.configurePorousMatte(mat, options.roughness ?? 0.88, 0.72, 0.30);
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
          roughnessMap: pkg.roughness,
          aoMap: pkg.ao,
          aoMapIntensity: 0.80,
          color: options.color !== undefined ? new THREE.Color(options.color) : 0xffffff,
        });
        return this.configureInteriorFloor(mat);
      }

      // Polished Black Granite & Nero Assoluto (Sculpture Plinths & Fountains)
      case 'granite':
      case 'black_granite':
      case 'black_marble': {
        const pkg = ProceduralTextureGen.getGranitePackage(512);
        const pbr = this.loadRealPbrSet('keramik_granit', true, () => pkg);
        const mat = new THREE.MeshStandardMaterial({
          map: pbr.map,
          normalMap: pbr.normalMap,
          roughnessMap: pbr.roughnessMap,
          aoMap: pbr.aoMap,
          aoMapIntensity: 0.85,
          color: options.color !== undefined ? new THREE.Color(options.color) : 0x475569,
        });
        return this.configureInteriorFloor(mat);
      }

      // Organic Tree Bark 1K PBR
      case 'bark':
      case 'tree_bark':
      case 'kulit_kayu': {
        const pbr = this.loadRealPbrSet('kulit_kayu', true, () => ProceduralTextureGen.getBarkPackage(512));
        const mat = new THREE.MeshStandardMaterial({
          map: pbr.map,
          normalMap: pbr.normalMap,
          roughnessMap: pbr.roughnessMap,
          aoMap: pbr.aoMap,
          aoMapIntensity: 0.92,
          color: options.color !== undefined ? new THREE.Color(options.color) : 0xe5dcd2,
        });
        return this.configurePorousMatte(mat, options.roughness ?? 0.94, 0.90, 0.28);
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

      // 14. Kerikil Atap Datar (Flat Roof Gravel 1K PBR)
      case 'roof_gravel':
      case 'kerikil_atap':
      case 'gravel': {
        const pbr = this.loadRealPbrSet('kerikil_atap', true, () => ProceduralTextureGen.getRoofGravelPackage(512));
        const mat = new THREE.MeshStandardMaterial({
          map: pbr.map,
          normalMap: pbr.normalMap,
          roughnessMap: pbr.roughnessMap,
          aoMap: pbr.aoMap,
          aoMapIntensity: 0.92,
          color: options.color !== undefined ? new THREE.Color(options.color) : 0xffffff,
        });
        return this.configurePorousMatte(mat, options.roughness ?? 0.94, 0.88, 0.30);
      }

      // 15. Membran Kedap Air Atap Datar (Waterproof Roof Membrane 1K PBR)
      case 'roof_membrane':
      case 'membran_atap':
      case 'membrane': {
        const pbr = this.loadRealPbrSet('membran_atap', false, () => ProceduralTextureGen.getRoofMembranePackage(512));
        const mat = new THREE.MeshStandardMaterial({
          map: pbr.map,
          normalMap: pbr.normalMap,
          roughnessMap: pbr.roughnessMap,
          color: options.color !== undefined ? new THREE.Color(options.color) : 0xffffff,
        });
        return this.configurePorousMatte(mat, options.roughness ?? 0.89, 0.70, 0.30);
      }

      // 16. Atap Spandek Baja Bergelombang (Corrugated Metal Roof 1K PBR)
      case 'spandek':
      case 'corrugated_metal':
      case 'spandek_roof': {
        const pbr = this.loadRealPbrSet('spandek', true, () => ProceduralTextureGen.getSpandekPackage(512));
        const mat = new THREE.MeshStandardMaterial({
          map: pbr.map,
          normalMap: pbr.normalMap,
          roughnessMap: pbr.roughnessMap,
          aoMap: pbr.aoMap,
          aoMapIntensity: 0.85,
          bumpMap: null,
          normalScale: new THREE.Vector2(0.75, 0.75),
          color: options.color !== undefined ? new THREE.Color(options.color) : 0xffffff,
          roughness: options.roughness ?? 0.44,
          metalness: options.metalness ?? 0.58,
          envMap: this.globalEnvMap,
          envMapIntensity: 0.45,
        });
        mat.userData.allowEnvMap = true;
        return mat;
      }

      // 17. Genteng Metal Pasir Modern (Metal Roofing Tiles 1K PBR)
      case 'genteng_metal':
      case 'metal_tile':
      case 'metal_roof_tile': {
        const pbr = this.loadRealPbrSet('genteng_metal', true, () => ProceduralTextureGen.getMetalTilePackage(512));
        const mat = new THREE.MeshStandardMaterial({
          map: pbr.map,
          normalMap: pbr.normalMap,
          roughnessMap: pbr.roughnessMap,
          aoMap: pbr.aoMap,
          aoMapIntensity: 0.90,
          bumpMap: null,
          normalScale: new THREE.Vector2(0.82, 0.82),
          color: options.color !== undefined ? new THREE.Color(options.color) : 0xffffff,
          roughness: options.roughness ?? 0.78,
          metalness: options.metalness ?? 0.25,
          envMap: this.globalEnvMap,
          envMapIntensity: 0.28,
        });
        mat.userData.allowEnvMap = true;
        return mat;
      }

      // 18. Panel Aluminium Komposit (ACP Cladding 1K PBR)
      case 'acp':
      case 'panel_metal':
      case 'acp_cladding': {
        const pbr = this.loadRealPbrSet('acp', false, () => ProceduralTextureGen.getAcpPackage(512));
        const mat = new THREE.MeshStandardMaterial({
          map: pbr.map,
          normalMap: pbr.normalMap,
          roughnessMap: pbr.roughnessMap,
          bumpMap: null,
          normalScale: new THREE.Vector2(0.55, 0.55),
          color: options.color !== undefined ? new THREE.Color(options.color) : 0xffffff,
          emissive: new THREE.Color(0x000000),
          emissiveIntensity: 0.0,
          roughness: options.roughness ?? 0.42,
          metalness: options.metalness ?? 0.45,
          envMap: this.globalEnvMap,
          envMapIntensity: 0.42,
        });
        mat.userData.allowEnvMap = true;
        return mat;
      }

      // 19. Keramik & Granit Dinding (Wall Ceramic/Granite Tiles 1K PBR)
      case 'keramik_granit':
      case 'wall_tiles':
      case 'granite_wall': {
        const pbr = this.loadRealPbrSet('keramik_granit', true, () => ProceduralTextureGen.getGranitePackage(512));
        const mat = new THREE.MeshStandardMaterial({
          map: pbr.map,
          normalMap: pbr.normalMap,
          roughnessMap: pbr.roughnessMap,
          aoMap: pbr.aoMap,
          aoMapIntensity: 0.85,
          color: options.color !== undefined ? new THREE.Color(options.color) : 0xffffff,
        });
        return this.configureInteriorFloor(mat);
      }

      // 20. Plester Dinding Kasar & Stucco (Textured Exterior Plaster 1K PBR)
      case 'plester_kasar':
      case 'stucco':
      case 'stucco_rough': {
        const pbr = this.loadRealPbrSet('plester_kasar', false, () => ProceduralTextureGen.getStuccoPackage(512));
        const mat = new THREE.MeshStandardMaterial({
          map: pbr.map,
          normalMap: pbr.normalMap,
          roughnessMap: pbr.roughnessMap,
          color: options.color !== undefined ? new THREE.Color(options.color) : 0xede9e1,
        });
        return this.applyRealLifeSurfaceShader(
          this.configurePorousMatte(mat, options.roughness ?? 0.92, 0.80, 0.30),
          { antiTiling: true, groundWeathering: true, minDryRoughness: 0.76 }
        );
      }

      // 21. Kerb Beton Trotoar (Concrete Curb 2K PBR)
      case 'curb':
      case 'kerb':
      case 'concrete_curb': {
        const pbr = this.loadRealPbrSet('trotoar', true, () => ProceduralTextureGen.getCurbPackage(512));
        const mat = new THREE.MeshStandardMaterial({
          map: pbr.map,
          normalMap: pbr.normalMap,
          roughnessMap: pbr.roughnessMap,
          aoMap: pbr.aoMap,
          aoMapIntensity: 0.88,
          color: options.color !== undefined ? new THREE.Color(options.color) : 0xcbd5e1,
        });
        return this.configurePorousMatte(mat, options.roughness ?? 0.90, 0.78, 0.30);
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
          roughnessMap: pkg.roughness,
          color: options.color !== undefined ? new THREE.Color(options.color) : 0xffffff,
        });
        return this.configurePorousMatte(mat, options.roughness ?? 0.92, 0.72, 0.28);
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
        const pkg = ProceduralTextureGen.getAsphaltPackage(512);
        const mat = new THREE.MeshStandardMaterial({
          normalMap: pkg.normal,
          roughnessMap: pkg.roughness,
          color: options.color !== undefined ? new THREE.Color(options.color) : 0xe5e7eb,
          polygonOffset: true,
          polygonOffsetFactor: -1,
          polygonOffsetUnits: -1,
        });
        return this.configurePorousMatte(mat, 0.86, 0.65, 0.26);
      }

      case 'marking_yellow': {
        const pkg = ProceduralTextureGen.getAsphaltPackage(512);
        const mat = new THREE.MeshStandardMaterial({
          normalMap: pkg.normal,
          roughnessMap: pkg.roughness,
          color: options.color !== undefined ? new THREE.Color(options.color) : 0xd99b26,
          polygonOffset: true,
          polygonOffsetFactor: -1,
          polygonOffsetUnits: -1,
        });
        return this.configurePorousMatte(mat, 0.86, 0.65, 0.26);
      }

      // 31. Material Internal Furnitur & Plaza First-Person (Dark Wood, Fabric, Ceramic Tile, Plaza Stone)
      case 'dark_wood': {
        const pbr = this.loadRealPbrSet('kayu', false, () => ProceduralTextureGen.getDarkWoodPackage(512));
        const mat = new THREE.MeshStandardMaterial({
          map: pbr.map,
          normalMap: pbr.normalMap,
          roughnessMap: pbr.roughnessMap,
          color: options.color !== undefined ? new THREE.Color(options.color) : 0x7a5136,
          transparent: false,
          opacity: 1.0,
          depthWrite: true,
        });
        return this.configureInteriorFloor(mat);
      }

      case 'fabric':
      case 'kain_interior':
      case 'sofa_fabric':
      case 'linen': {
        const pbr = this.loadRealPbrSet('kain_interior', true, () => ProceduralTextureGen.getAwningStripesPackage(512));
        const mat = new THREE.MeshStandardMaterial({
          map: pbr.map,
          normalMap: pbr.normalMap,
          roughnessMap: pbr.roughnessMap,
          aoMap: pbr.aoMap,
          aoMapIntensity: 0.85,
          color: options.color !== undefined ? new THREE.Color(options.color) : 0xd4d0c8,
          transparent: false,
          opacity: 1.0,
          depthWrite: true,
        });
        return this.configurePorousMatte(mat, options.roughness ?? 0.92, 0.72, 0.28);
      }

      case 'tile':
      case 'marble_floor':
      case 'marble':
      case 'polished_concrete': {
        const pbr = this.loadRealPbrSet('keramik_granit', true, () => ProceduralTextureGen.getTilePackage(512));
        const mat = new THREE.MeshStandardMaterial({
          map: pbr.map,
          normalMap: pbr.normalMap,
          roughnessMap: pbr.roughnessMap,
          aoMap: pbr.aoMap,
          aoMapIntensity: 0.85,
          color: options.color !== undefined ? new THREE.Color(options.color) : 0xf2f0ec,
          transparent: false,
          opacity: 1.0,
          depthWrite: true,
        });
        return this.configureInteriorFloor(mat);
      }

      case 'plaza_stone': {
        const pbr = this.loadRealPbrSet('trotoar', true, () => ProceduralTextureGen.getPlazaStonePackage(512));
        const mat = new THREE.MeshStandardMaterial({
          map: pbr.map,
          normalMap: pbr.normalMap,
          roughnessMap: pbr.roughnessMap,
          aoMap: pbr.aoMap,
          aoMapIntensity: 0.92,
          color: options.color !== undefined ? new THREE.Color(options.color) : 0xe5e3de,
          transparent: false,
          opacity: 1.0,
          depthWrite: true,
        });
        return this.injectSmoothOrganicWetnessShader(
          this.configurePorousMatte(mat, options.roughness ?? 0.89, 0.82, 0.32)
        );
      }

      default: {
        const pbr = this.loadRealPbrSet('plester', false, () => ProceduralTextureGen.getPlasterPackage(512));
        const mat = new THREE.MeshStandardMaterial({
          map: pbr.map,
          normalMap: pbr.normalMap,
          roughnessMap: pbr.roughnessMap,
          color: options.color !== undefined ? new THREE.Color(options.color) : 0xcbd5e1,
        });
        return this.configurePorousMatte(mat, options.roughness ?? 0.90, 0.68, 0.30);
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
      'sand_beach',
      'rock_cliff',
      'stone_plinth',
      'bark',
      'foliage',
      'fabric',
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

  private applyRoadSurfaceColorState(key: string, mat: THREE.MeshStandardMaterial): void {
    if (!mat.userData.baseColor) {
      mat.userData.baseColor = mat.color.clone();
    }
    const wet = THREE.MathUtils.clamp(this.wetnessFactor, 0, 1);
    const night = THREE.MathUtils.clamp(this.nightGlowFactor, 0, 1);
    const isAsphalt =
      key.startsWith('road_asphalt') ||
      key.startsWith('asphalt') ||
      key.startsWith('road_alley') ||
      key.startsWith('alley');

    if (wet <= 0.0005 && night <= 0.0005) {
      // Exact dry-daytime restoration (preserves road_asphalt === 0x8c939c contract)
      mat.color.copy(mat.userData.baseColor);
      return;
    }

    const wetDarken = 1.0 - wet * 0.22;
    const nightDarken = isAsphalt ? THREE.MathUtils.lerp(1.0, 0.56, night) : 1.0;
    mat.color.copy(mat.userData.baseColor).multiplyScalar(wetDarken * nightDarken);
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

      const prevHasEnvMap = mat.envMap !== null;

      if (clamped <= 0.0005) {
        // Restore calibrated ArchViz porous matte properties when dry (keep real roughnessMap & soft HDRI skylight)
        mat.roughness = baseRough;
        mat.metalness = 0.0;
        mat.envMap = mat.userData.allowEnvMap !== false ? this.globalEnvMap : null;
        const baseEnv = mat.userData.baseEnvMapIntensity ?? 0.32;
        mat.envMapIntensity =
          isAsphaltOrPlaza && this.nightGlowFactor > 0.01
            ? THREE.MathUtils.lerp(baseEnv, 0.12, this.nightGlowFactor)
            : baseEnv;
        this.applyRoadSurfaceColorState(key, mat);
      } else if (isAsphaltOrPlaza) {
        // Smooth organic rain-wetness transition: 0.89 -> 0.28, dielectric water film (metalness = 0, 0 fireflies)
        mat.roughness = THREE.MathUtils.lerp(baseRough, 0.28, clamped);
        mat.metalness = 0.0;
        mat.envMap = this.globalEnvMap;
        // Keep wet night asphalt rich & dark (avoid bright daytime RoomEnvironment lightbox glare at night!)
        const targetEnvIntensity = THREE.MathUtils.lerp(0.62, 0.14, this.nightGlowFactor);
        mat.envMapIntensity = THREE.MathUtils.lerp(mat.userData.baseEnvMapIntensity ?? 0.32, targetEnvIntensity, clamped);
        this.applyRoadSurfaceColorState(key, mat);
      } else {
        const targetRoughness = Math.max(0.32, baseRough * 0.52);
        mat.roughness = THREE.MathUtils.lerp(baseRough, targetRoughness, clamped);
        mat.metalness = 0.0;
        mat.envMap = mat.userData.allowEnvMap !== false ? this.globalEnvMap : null;
        mat.envMapIntensity = mat.userData.baseEnvMapIntensity ?? 0.30;
        const darken = 1.0 - clamped * 0.16;
        mat.color.copy(mat.userData.baseColor).multiplyScalar(darken);
      }

      // Only recompile shader if envMap presence boolean actually changed (prevents 26-shader stall on 2D Denah!)
      if (prevHasEnvMap !== (mat.envMap !== null)) {
        mat.needsUpdate = true;
      }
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

    const glassNightEnvIntensity = THREE.MathUtils.lerp(0.62, 0.24, clamped);
    this.glassArchUniforms.uGlassNightFactor.value = clamped;
    this.waterUniforms.uPlanarNightFactor.value = clamped;
    this.kacaDekat.envMapIntensity = THREE.MathUtils.lerp(0.72, 0.28, clamped);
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
          mat.opacity = clamped > 0 ? THREE.MathUtils.lerp(0.26, 0.88, clamped) : 0.26;
        }
      } else if (key.startsWith('glass_lit_soft')) {
        mat.envMapIntensity = glassNightEnvIntensity;
        if ('emissive' in mat) {
          const prevHasEmissiveMap = Boolean((mat as any).emissiveMap);
          if (clamped > 0) {
            (mat as any).emissive.setHex(0xffe8b8);
            (mat as any).emissiveMap = ProceduralTextureGen.getInteriorWindowDepthTexture('3000k', 256);
            (mat as any).emissiveIntensity = clamped * 0.45;
            mat.opacity = THREE.MathUtils.lerp(0.24, 0.84, clamped);
          } else {
            (mat as any).emissive.setHex(0x000000);
            (mat as any).emissiveMap = null;
            (mat as any).emissiveIntensity = 0;
            mat.opacity = 0.24;
          }
          if (prevHasEmissiveMap !== Boolean((mat as any).emissiveMap)) {
            mat.needsUpdate = true;
          }
        }
      } else if (key.startsWith('glass_lit')) {
        mat.envMapIntensity = glassNightEnvIntensity;
        if ('emissive' in mat) {
          const prevHasEmissiveMap = Boolean((mat as any).emissiveMap);
          if (clamped > 0) {
            (mat as any).emissive.setHex(0xffd28e);
            (mat as any).emissiveMap = ProceduralTextureGen.getInteriorWindowDepthTexture('2700k', 256);
            (mat as any).emissiveIntensity = clamped * 0.65;
            mat.opacity = THREE.MathUtils.lerp(0.24, 0.88, clamped);
          } else {
            (mat as any).emissive.setHex(0x000000);
            (mat as any).emissiveMap = null;
            (mat as any).emissiveIntensity = 0;
            mat.opacity = 0.24;
          }
          if (prevHasEmissiveMap !== Boolean((mat as any).emissiveMap)) {
            mat.needsUpdate = true;
          }
        }
      } else if (isGlassKey) {
        // Fallback architectural/storefront glass uses Soft Warm White 3000K (#FFE8B8 @ 0.45) at night
        mat.envMapIntensity = glassNightEnvIntensity;
        if ('emissive' in mat) {
          const prevHasEmissiveMap = Boolean((mat as any).emissiveMap);
          if (clamped > 0) {
            (mat as any).emissive.setHex(0xffe8b8);
            (mat as any).emissiveMap = ProceduralTextureGen.getInteriorWindowDepthTexture('3000k', 256);
            (mat as any).emissiveIntensity = clamped * 0.45;
            mat.opacity = THREE.MathUtils.lerp(0.45, 0.84, clamped);
          } else {
            (mat as any).emissive.setHex(0x000000);
            (mat as any).emissiveMap = null;
            (mat as any).emissiveIntensity = 0;
            mat.opacity = 0.45;
          }
          if (prevHasEmissiveMap !== Boolean((mat as any).emissiveMap)) {
            mat.needsUpdate = true;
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

      // 4. Asphalt Carriageway - Calibrated dry matte with rich dark charcoal night contrast; wet rain reflection when wet
      if (key.startsWith('asphalt') || key.startsWith('road')) {
        if ('roughness' in mat && 'metalness' in mat) {
          const baseRough = (mat as any).userData?.baseRoughness ?? 0.88;
          const baseEnv = (mat as any).userData?.baseEnvMapIntensity ?? 0.32;
          if (this.wetnessFactor > 0.001) {
            (mat as any).roughness = THREE.MathUtils.lerp(baseRough, 0.28, this.wetnessFactor);
            (mat as any).metalness = 0.0;
            (mat as any).envMap = this.globalEnvMap;
            (mat as any).envMapIntensity = THREE.MathUtils.lerp(baseEnv, 0.64 + clamped * 0.36, this.wetnessFactor);
          } else if (clamped > 0.01) {
            (mat as any).roughness = THREE.MathUtils.lerp(baseRough, 0.78, clamped * 0.45);
            (mat as any).metalness = 0.0;
            if ('envMap' in mat) (mat as any).envMap = this.globalEnvMap;
            if ('envMapIntensity' in mat) (mat as any).envMapIntensity = THREE.MathUtils.lerp(baseEnv, 0.12, clamped);
          } else {
            (mat as any).roughness = baseRough;
            (mat as any).metalness = 0.0;
            if ('envMap' in mat) (mat as any).envMap = this.globalEnvMap;
            if ('envMapIntensity' in mat) (mat as any).envMapIntensity = baseEnv;
          }
          this.applyRoadSurfaceColorState(key, mat);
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
   * Clean up all cached materials, textures, pending upload tasks, and unclosed ImageBitmaps
   */
  public dispose(): void {
    this.decodeGeneration++;
    if (
      this.staggeredFallbackRaf !== null &&
      typeof window !== 'undefined' &&
      typeof window.cancelAnimationFrame === 'function'
    ) {
      window.cancelAnimationFrame(this.staggeredFallbackRaf);
    }
    this.staggeredFallbackRaf = null;
    this.pendingGpuUploads.length = 0;
    this.textureSourceListeners.clear();

    for (const bitmap of Array.from(this.activeImageBitmaps)) {
      this.releaseUploadedBitmap(null, bitmap);
    }
    this.activeImageBitmaps.clear();

    for (const mat of this.materialCache.values()) {
      mat.dispose();
    }
    this.materialCache.clear();

    for (const mat of this.basicMaterialCache.values()) {
      mat.dispose();
    }
    this.basicMaterialCache.clear();

    for (const tex of this.textureCache.values()) {
      this.disposeTextureInternal(tex);
    }
    this.textureCache.clear();
  }
}

export function applyWorldScaleUVs(geometry: THREE.BufferGeometry, metersPerRepeat: number = 3.0): void {
  MaterialLibrary.applyWorldScaleUVs(geometry, metersPerRepeat);
}
