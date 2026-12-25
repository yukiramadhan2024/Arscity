import * as THREE from 'three';
import { WasmCoreBridge } from '../wasm/WasmCoreBridge';
import { BuildingCatalogRegistry } from '../buildings/BuildingCatalogRegistry';

export interface BuildingThumbnailProvider {
  getCached(id: string): string | null;
  enqueue(ids: string[], priority?: boolean): void;
}

export interface Material3DPackage {
  albedo: THREE.CanvasTexture;
  normal: THREE.CanvasTexture;
  roughness: THREE.CanvasTexture;
  ao: THREE.CanvasTexture;
  height: THREE.CanvasTexture;
  map: THREE.CanvasTexture;
  normalMap: THREE.CanvasTexture;
  roughnessMap: THREE.CanvasTexture;
  bumpMap: THREE.CanvasTexture;
}

/**
 * In-engine procedural 3D PBR texture generator for Arscity v3.0.0
 * Features Sobel gradient height-to-normal, Cavity AO darkening, micro-roughness,
 * and heightfield displacement maps at 1024x1024 resolution.
 * 100% offline-ready, zero external dependencies, CC0-compliant.
 */
export class ProceduralTextureGen {
  private static cache: Map<string, THREE.Texture> = new Map();
  private static packageCache: Map<string, Material3DPackage> = new Map();
  private static thumbnailRenderer: BuildingThumbnailProvider | null = null;

  public static registerThumbnailRenderer(renderer: BuildingThumbnailProvider): void {
    this.thumbnailRenderer = renderer;
  }

  /**
   * Configures a THREE.CanvasTexture with HD mipmaps, repeat wrapping, and 16x anisotropic filtering.
   */
  public static configureHDTexture(tex: THREE.CanvasTexture, isSRGB: boolean = false): THREE.CanvasTexture {
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    tex.generateMipmaps = true;
    tex.minFilter = THREE.LinearMipmapLinearFilter;
    tex.magFilter = THREE.LinearFilter;
    tex.anisotropy = 16;
    tex.colorSpace = isSRGB ? THREE.SRGBColorSpace : THREE.NoColorSpace;
    tex.needsUpdate = true;
    return tex;
  }

  /**
   * Safe mock canvas creator for headless / Node / Vitest environments
   */
  private static createMockCanvas(width: number, height: number): { canvas: HTMLCanvasElement; ctx: CanvasRenderingContext2D } {
    let storedData: Uint8ClampedArray | null = null;
    const mockCanvas: any = {
      width,
      height,
      toDataURL: () => 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg=='
    };
    const mockCtx: any = new Proxy({
      fillStyle: '',
      strokeStyle: '',
      lineWidth: 1,
      font: '',
      textAlign: '',
      textBaseline: '',
      letterSpacing: '',
      getImageData: () => ({
        data: storedData ? new Uint8ClampedArray(storedData) : new Uint8ClampedArray(width * height * 4),
        width,
        height
      }),
      createImageData: (w?: number, h?: number) => ({
        data: new Uint8ClampedArray((w || width) * (h || height) * 4),
        width: w || width,
        height: h || height
      }),
      createLinearGradient: () => ({ addColorStop: () => { } }),
      createRadialGradient: () => ({ addColorStop: () => { } }),
      putImageData: (imgData: { data?: Uint8ClampedArray }) => {
        if (imgData && imgData.data) {
          storedData = imgData.data;
        }
      },
      fillRect: () => { },
      clearRect: () => { },
      beginPath: () => { },
      closePath: () => { },
      moveTo: () => { },
      lineTo: () => { },
      stroke: () => { },
      fill: () => { },
      arc: () => { },
      ellipse: () => { },
      fillText: () => { },
      bezierCurveTo: () => { }
    }, {
      get(target, prop) {
        if (prop in target) return (target as any)[prop];
        return () => { };
      }
    });
    mockCanvas.getContext = () => mockCtx;
    return { canvas: mockCanvas, ctx: mockCtx };
  }

  /**
   * Helper to create canvas of given size with safe headless fallback
   */
  private static createCanvas(width: number, height: number): { canvas: HTMLCanvasElement; ctx: CanvasRenderingContext2D } {
    if (typeof document === 'undefined') {
      return this.createMockCanvas(width, height);
    }
    try {
      const canvas = document.createElement('canvas');
      canvas.width = width;
      canvas.height = height;
      const ctx = canvas.getContext('2d', { willReadFrequently: true });
      if (!ctx) return this.createMockCanvas(width, height);
      return { canvas, ctx };
    } catch {
      return this.createMockCanvas(width, height);
    }
  }

  /**
   * Two-pass periodic 3x3 Gaussian blur on a heightfield array to eliminate micro-step
   * normal aliasing and white specular glitter fireflies on flat faces.
   */
  private static smoothHeightField(
    field: Float32Array,
    width: number,
    height: number,
    passes: number = 2
  ): Float32Array {
    let src = new Float32Array(field);
    let dst = new Float32Array(width * height);
    const isPow2W = (width & (width - 1)) === 0;
    const isPow2H = (height & (height - 1)) === 0;
    const maskW = width - 1;
    const maskH = height - 1;

    for (let pass = 0; pass < passes; pass++) {
      for (let y = 0; y < height; y++) {
        const yPrev = (isPow2H ? ((y - 1) & maskH) : ((y - 1 + height) % height)) * width;
        const yCurr = y * width;
        const yNext = (isPow2H ? ((y + 1) & maskH) : ((y + 1) % height)) * width;

        for (let x = 0; x < width; x++) {
          const xPrev = isPow2W ? ((x - 1) & maskW) : ((x - 1 + width) % width);
          const xNext = isPow2W ? ((x + 1) & maskW) : ((x + 1) % width);

          const sum =
            src[yPrev + xPrev] + 2.0 * src[yPrev + x] + src[yPrev + xNext] +
            2.0 * src[yCurr + xPrev] + 4.0 * src[yCurr + x] + 2.0 * src[yCurr + xNext] +
            src[yNext + xPrev] + 2.0 * src[yNext + x] + src[yNext + xNext];
          dst[yCurr + x] = sum * (1.0 / 16.0);
        }
      }
      const tmp = src;
      src = dst;
      dst = tmp;
    }

    return src;
  }

  /**
   * Converts a heightfield array (0..255 or 0..1) or height canvas (512x512 or 1024x1024)
   * into a Tangent-Space Normal Map using a 3x3 Sobel filter with modular wrapping,
   * and returns the complete cached PBR texture package { map, normalMap, roughnessMap, bumpMap }.
   */
  public static generateNormalMapFromHeight(
    heightInput: Uint8Array | Uint8ClampedArray | Float32Array | number[] | HTMLCanvasElement | string,
    sizeOrStrength: number = 512,
    strengthParam: number = 3.2,
    cacheKeyParam?: string
  ): Material3DPackage {
    if (typeof heightInput === 'string') {
      return this.getMaterialPackage(heightInput, sizeOrStrength >= 64 ? sizeOrStrength : 512);
    }

    let size = 512;
    let strength = strengthParam;
    let hBytes: Float32Array;

    if (
      typeof HTMLCanvasElement !== 'undefined' && heightInput instanceof HTMLCanvasElement ||
      (heightInput && typeof (heightInput as any).getContext === 'function')
    ) {
      const cnv = heightInput as HTMLCanvasElement;
      size = cnv.width || 512;
      strength = sizeOrStrength <= 32 ? sizeOrStrength : strengthParam;
      const ctx = cnv.getContext('2d');
      const imgData = ctx ? ctx.getImageData(0, 0, size, size).data : new Uint8ClampedArray(size * size * 4);
      hBytes = new Float32Array(size * size);
      for (let i = 0; i < size * size; i++) {
        hBytes[i] = imgData[i * 4];
      }
    } else {
      const arr = heightInput as Uint8Array | Uint8ClampedArray | Float32Array | number[];
      const len = arr.length;
      if (sizeOrStrength >= 16 && sizeOrStrength * sizeOrStrength === len) {
        size = sizeOrStrength;
        strength = strengthParam;
      } else if (sizeOrStrength >= 16 && sizeOrStrength * sizeOrStrength * 4 === len) {
        size = sizeOrStrength;
        strength = strengthParam;
      } else {
        const sq = Math.round(Math.sqrt(len));
        if (sq * sq === len) {
          size = sq;
        } else {
          const sq4 = Math.round(Math.sqrt(len / 4));
          size = sq4 > 0 ? sq4 : 512;
        }
        strength = sizeOrStrength <= 32 ? sizeOrStrength : strengthParam;
      }

      hBytes = new Float32Array(size * size);
      const isRGBA = len === size * size * 4;
      let maxVal = 0;
      const sampleCount = Math.min(len, 256);
      for (let i = 0; i < sampleCount; i++) {
        if (arr[i] > maxVal) maxVal = arr[i];
      }
      const scale = maxVal > 0 && maxVal <= 1.0 ? 255.0 : 1.0;

      for (let i = 0; i < size * size; i++) {
        const raw = isRGBA ? arr[i * 4] : (arr[i] ?? 0);
        hBytes[i] = THREE.MathUtils.clamp(raw * scale, 0, 255);
      }
    }

    const cacheKey = cacheKeyParam || `sobel_height_${size}_${strength.toFixed(2)}_${hBytes[0]?.toFixed(1)}_${hBytes[(size * size) >> 1]?.toFixed(1)}`;
    if (this.packageCache.has(cacheKey)) {
      return this.packageCache.get(cacheKey)!;
    }

    const { canvas: albedoCanvas, ctx: albedoCtx } = this.createCanvas(size, size);
    const { canvas: normalCanvas, ctx: normalCtx } = this.createCanvas(size, size);
    const { canvas: roughCanvas, ctx: roughCtx } = this.createCanvas(size, size);
    const { canvas: aoCanvas, ctx: aoCtx } = this.createCanvas(size, size);
    const { canvas: heightCanvas, ctx: heightCtx } = this.createCanvas(size, size);

    const albedoImg = albedoCtx.createImageData(size, size);
    const normalImg = normalCtx.createImageData(size, size);
    const roughImg = roughCtx.createImageData(size, size);
    const aoImg = aoCtx.createImageData(size, size);
    const heightImg = heightCtx.createImageData(size, size);

    const aData = albedoImg.data;
    const nData = normalImg.data;
    const rData = roughImg.data;
    const aoData = aoImg.data;
    const hData = heightImg.data;

    const wasmCore = WasmCoreBridge.getShared();
    const totalPixels = size * size;
    if (wasmCore && totalPixels <= wasmCore.maxPbrDim * wasmCore.maxPbrDim) {
      const ex = wasmCore.exports;
      const hInView = wasmCore.f32View(ex.pbr_height_in_ptr(), totalPixels);
      hInView.set(hBytes);
      ex.pbr_synthesize_maps(size, size, strength, 2, 1);

      const byteLen = totalPixels * 4;
      nData.set(wasmCore.u8View(ex.pbr_normal_rgba_ptr(), byteLen));
      const hView = wasmCore.u8View(ex.pbr_height_rgba_ptr(), byteLen);
      hData.set(hView);
      rData.set(wasmCore.u8View(ex.pbr_rough_rgba_ptr(), byteLen));
      aoData.set(wasmCore.u8View(ex.pbr_ao_rgba_ptr(), byteLen));
      aData.set(hView);
    } else {
      const isPow2 = (size & (size - 1)) === 0;
      const mask = size - 1;
      const smoothedH = this.smoothHeightField(hBytes, size, size, 2);
      const nz = (255.0 * 3.0) / Math.max(0.25, strength);

      for (let y = 0; y < size; y++) {
        const ym1 = (isPow2 ? ((y - 1) & mask) : ((y - 1 + size) % size)) * size;
        const y0 = y * size;
        const yp1 = (isPow2 ? ((y + 1) & mask) : ((y + 1) % size)) * size;

        for (let x = 0; x < size; x++) {
          const xm1 = isPow2 ? ((x - 1) & mask) : ((x - 1 + size) % size);
          const xp1 = isPow2 ? ((x + 1) & mask) : ((x + 1) % size);

          const tl = smoothedH[ym1 + xm1];
          const t = smoothedH[ym1 + x];
          const tr = smoothedH[ym1 + xp1];

          const l = smoothedH[y0 + xm1];
          const c = smoothedH[y0 + x];
          const r = smoothedH[y0 + xp1];

          const bl = smoothedH[yp1 + xm1];
          const b = smoothedH[yp1 + x];
          const br = smoothedH[yp1 + xp1];

          // Sobel 3x3 gradient operator
          const dX = (tr + 2 * r + br) - (tl + 2 * l + bl);
          const dY = (bl + 2 * b + br) - (tl + 2 * t + tr);

          let nx = -dX;
          let ny = -dY;
          let nZ = nz;
          const invLen = 1.0 / (Math.sqrt(nx * nx + ny * ny + nZ * nZ) || 1.0);
          nx *= invLen;
          ny *= invLen;
          nZ *= invLen;

          const pIdx = (y0 + x) * 4;
          nData[pIdx] = Math.round((nx * 0.5 + 0.5) * 255);
          nData[pIdx + 1] = Math.round((ny * 0.5 + 0.5) * 255);
          nData[pIdx + 2] = Math.round((nZ * 0.5 + 0.5) * 255);
          nData[pIdx + 3] = 255;

          const hByte = Math.round(c);
          hData[pIdx] = hByte;
          hData[pIdx + 1] = hByte;
          hData[pIdx + 2] = hByte;
          hData[pIdx + 3] = 255;

          const normH = c / 255.0;
          const roughByte = Math.round(THREE.MathUtils.lerp(0.90, 0.40, normH) * 255);
          rData[pIdx] = roughByte;
          rData[pIdx + 1] = roughByte;
          rData[pIdx + 2] = roughByte;
          rData[pIdx + 3] = 255;

          const aoByte = Math.round(THREE.MathUtils.clamp(0.35 + normH * 0.65, 0.2, 1.0) * 255);
          aoData[pIdx] = aoByte;
          aoData[pIdx + 1] = aoByte;
          aoData[pIdx + 2] = aoByte;
          aoData[pIdx + 3] = 255;

          aData[pIdx] = hByte;
          aData[pIdx + 1] = hByte;
          aData[pIdx + 2] = hByte;
          aData[pIdx + 3] = 255;
        }
      }
    }

    albedoCtx.putImageData(albedoImg, 0, 0);
    normalCtx.putImageData(normalImg, 0, 0);
    roughCtx.putImageData(roughImg, 0, 0);
    aoCtx.putImageData(aoImg, 0, 0);
    heightCtx.putImageData(heightImg, 0, 0);

    const albedoTex = this.configureHDTexture(new THREE.CanvasTexture(albedoCanvas), true);
    const normalTex = this.configureHDTexture(new THREE.CanvasTexture(normalCanvas), false);
    const roughnessTex = this.configureHDTexture(new THREE.CanvasTexture(roughCanvas), false);
    const aoTex = this.configureHDTexture(new THREE.CanvasTexture(aoCanvas), false);
    const heightTex = this.configureHDTexture(new THREE.CanvasTexture(heightCanvas), false);

    const pkg: Material3DPackage = {
      albedo: albedoTex,
      normal: normalTex,
      roughness: roughnessTex,
      ao: aoTex,
      height: heightTex,
      map: albedoTex,
      normalMap: normalTex,
      roughnessMap: roughnessTex,
      bumpMap: heightTex
    };

    if (cacheKeyParam) {
      this.packageCache.set(cacheKey, pkg);
    }
    return pkg;
  }

  /**
   * Tahap 1: Core Mathematical Heightfield & Sobel Normal Map Pipeline
   * Generates synchronized 1024x1024 Albedo, Tangent Normal, Roughness, Cavity AO, and Bump Height maps.
   */
  public static generate3DMaterialMaps(
    name: string,
    heightFn: (u: number, v: number, x: number, y: number) => number,
    colorFn: (u: number, v: number, height: number, x: number, y: number) => [number, number, number],
    width: number = 1024,
    height: number = 1024,
    normalStrength: number = 3.2,
    roughnessFn?: (u: number, v: number, height: number, x: number, y: number) => number
  ): Material3DPackage {
    const cacheKey = `${name}_${width}x${height}_${normalStrength.toFixed(1)}`;
    if (this.packageCache.has(cacheKey)) {
      return this.packageCache.get(cacheKey)!;
    }

    // Step 1: Calculate HeightField Array (0.0 to 1.0)
    const totalPixels = width * height;
    const heightField = new Float32Array(totalPixels);
    for (let y = 0; y < height; y++) {
      const v = y / height;
      const rowOffset = y * width;
      for (let x = 0; x < width; x++) {
        const u = x / width;
        const hVal = THREE.MathUtils.clamp(heightFn(u, v, x, y), 0.0, 1.0);
        heightField[rowOffset + x] = hVal;
      }
    }

    // Prepare HTML5 Canvases for 5 PBR texture channels
    const { canvas: albedoCanvas, ctx: albedoCtx } = this.createCanvas(width, height);
    const { canvas: normalCanvas, ctx: normalCtx } = this.createCanvas(width, height);
    const { canvas: roughCanvas, ctx: roughCtx } = this.createCanvas(width, height);
    const { canvas: aoCanvas, ctx: aoCtx } = this.createCanvas(width, height);
    const { canvas: heightCanvas, ctx: heightCtx } = this.createCanvas(width, height);

    const albedoImg = albedoCtx.createImageData(width, height);
    const normalImg = normalCtx.createImageData(width, height);
    const roughImg = roughCtx.createImageData(width, height);
    const aoImg = aoCtx.createImageData(width, height);
    const heightImg = heightCtx.createImageData(width, height);

    const aData = albedoImg.data;
    const nData = normalImg.data;
    const rData = roughImg.data;
    const aoData = aoImg.data;
    const hData = heightImg.data;

    // Accelerated C++20/WASM SIMD128 path for Gaussian blur + Sobel Normal + Cavity AO + Roughness + Height
    const wasmCore = WasmCoreBridge.getShared();
    if (wasmCore && totalPixels <= wasmCore.maxPbrDim * wasmCore.maxPbrDim) {
      const ex = wasmCore.exports;
      wasmCore.f32View(ex.pbr_height_in_ptr(), totalPixels).set(heightField);
      ex.pbr_synthesize_maps(width, height, normalStrength, 2, 0);

      const byteLen = totalPixels * 4;
      nData.set(wasmCore.u8View(ex.pbr_normal_rgba_ptr(), byteLen));
      hData.set(wasmCore.u8View(ex.pbr_height_rgba_ptr(), byteLen));
      aoData.set(wasmCore.u8View(ex.pbr_ao_rgba_ptr(), byteLen));
      if (!roughnessFn) {
        rData.set(wasmCore.u8View(ex.pbr_rough_rgba_ptr(), byteLen));
      }

      const inv255 = 1.0 / 255.0;
      for (let y = 0; y < height; y++) {
        const v = y / height;
        const yCurr = y * width;
        for (let x = 0; x < width; x++) {
          const u = x / width;
          const rawH = heightField[yCurr + x];
          const pIdx = (yCurr + x) * 4;

          if (roughnessFn) {
            const rByte = Math.round(THREE.MathUtils.clamp(roughnessFn(u, v, rawH, x, y), 0.05, 1.0) * 255);
            rData[pIdx] = rByte;
            rData[pIdx + 1] = rByte;
            rData[pIdx + 2] = rByte;
            rData[pIdx + 3] = 255;
          }

          const aoFactor = aoData[pIdx] * inv255;
          const [baseR, baseG, baseB] = colorFn(u, v, rawH, x, y);
          const cavityMod = 0.30 + 0.70 * aoFactor;
          aData[pIdx] = Math.round(THREE.MathUtils.clamp(baseR * cavityMod, 0, 255));
          aData[pIdx + 1] = Math.round(THREE.MathUtils.clamp(baseG * cavityMod, 0, 255));
          aData[pIdx + 2] = Math.round(THREE.MathUtils.clamp(baseB * cavityMod, 0, 255));
          aData[pIdx + 3] = 255;
        }
      }
    } else {
      // Step 1b: Two-pass 3x3 Gaussian blur eliminates high-frequency step glitter before Sobel
      const smoothedHeight = this.smoothHeightField(heightField, width, height, 2);

      // Step 2: Sobel 3x3 Gradient Filter for Tangent-Space Normal Vector
      // Step 3: Cavity Darkening & Micro-Roughness Mapping
      const isPow2W = (width & (width - 1)) === 0;
      const isPow2H = (height & (height - 1)) === 0;
      const maskW = width - 1;
      const maskH = height - 1;
      const nzBase = (255.0 * 3.0) / Math.max(0.25, normalStrength);

      for (let y = 0; y < height; y++) {
        const v = y / height;
        const yPrev = (isPow2H ? ((y - 1) & maskH) : ((y - 1 + height) % height)) * width;
        const yCurr = y * width;
        const yNext = (isPow2H ? ((y + 1) & maskH) : ((y + 1) % height)) * width;

        for (let x = 0; x < width; x++) {
          const u = x / width;
          const xPrev = isPow2W ? ((x - 1) & maskW) : ((x - 1 + width) % width);
          const xNext = isPow2W ? ((x + 1) & maskW) : ((x + 1) % width);

          // 3x3 Neighborhood on smoothed heightfield for calm, artifact-free tangent normals
          const tl = smoothedHeight[yPrev + xPrev] * 255.0;
          const t = smoothedHeight[yPrev + x] * 255.0;
          const tr = smoothedHeight[yPrev + xNext] * 255.0;

          const l = smoothedHeight[yCurr + xPrev] * 255.0;
          const mc = smoothedHeight[yCurr + x];
          const rawH = heightField[yCurr + x];
          const r = smoothedHeight[yCurr + xNext] * 255.0;

          const bl = smoothedHeight[yNext + xPrev] * 255.0;
          const b = smoothedHeight[yNext + x] * 255.0;
          const br = smoothedHeight[yNext + xNext] * 255.0;

          // Sobel 3x3 horizontal & vertical gradients
          const dX = (tr + 2.0 * r + br) - (tl + 2.0 * l + bl);
          const dY = (bl + 2.0 * b + br) - (tl + 2.0 * t + tr);

          let nx = -dX;
          let ny = -dY;
          let nz = nzBase;
          const invLen = 1.0 / (Math.sqrt(nx * nx + ny * ny + nz * nz) || 1.0);
          nx *= invLen;
          ny *= invLen;
          nz *= invLen;

          const pIdx = (yCurr + x) * 4;

          // Normal map in Tangent Space RGB [0..255]
          nData[pIdx] = Math.round((nx * 0.5 + 0.5) * 255);
          nData[pIdx + 1] = Math.round((ny * 0.5 + 0.5) * 255);
          nData[pIdx + 2] = Math.round((nz * 0.5 + 0.5) * 255);
          nData[pIdx + 3] = 255;

          // Height Map (Grayscale)
          const hByte = Math.round(mc * 255);
          hData[pIdx] = hByte;
          hData[pIdx + 1] = hByte;
          hData[pIdx + 2] = hByte;
          hData[pIdx + 3] = 255;

          // Cavity & Ambient Occlusion (AO):
          const dxNorm = dX / (255.0 * 8.0);
          const dyNorm = dY / (255.0 * 8.0);
          const slopeMag = dxNorm * dxNorm + dyNorm * dyNorm;
          const depthOcclusion = THREE.MathUtils.clamp(mc / 0.40, 0.20, 1.0);
          const creviceOcclusion = THREE.MathUtils.clamp(1.0 - slopeMag * 2.0, 0.35, 1.0);
          const aoFactor = depthOcclusion * creviceOcclusion;

          const aoByte = Math.round(aoFactor * 255);
          aoData[pIdx] = aoByte;
          aoData[pIdx + 1] = aoByte;
          aoData[pIdx + 2] = aoByte;
          aoData[pIdx + 3] = 255;

          // Micro-Roughness:
          const roughFactor = roughnessFn
            ? THREE.MathUtils.clamp(roughnessFn(u, v, rawH, x, y), 0.05, 1.0)
            : THREE.MathUtils.lerp(0.95, 0.42, THREE.MathUtils.smoothstep(mc, 0.2, 0.82));
          const rByte = Math.round(roughFactor * 255);
          rData[pIdx] = rByte;
          rData[pIdx + 1] = rByte;
          rData[pIdx + 2] = rByte;
          rData[pIdx + 3] = 255;

          // Albedo: Base color modulated with Cavity Darkening
          const [baseR, baseG, baseB] = colorFn(u, v, rawH, x, y);
          const cavityMod = 0.30 + 0.70 * aoFactor;
          aData[pIdx] = Math.round(THREE.MathUtils.clamp(baseR * cavityMod, 0, 255));
          aData[pIdx + 1] = Math.round(THREE.MathUtils.clamp(baseG * cavityMod, 0, 255));
          aData[pIdx + 2] = Math.round(THREE.MathUtils.clamp(baseB * cavityMod, 0, 255));
          aData[pIdx + 3] = 255;
        }
      }
    }

    albedoCtx.putImageData(albedoImg, 0, 0);
    normalCtx.putImageData(normalImg, 0, 0);
    roughCtx.putImageData(roughImg, 0, 0);
    aoCtx.putImageData(aoImg, 0, 0);
    heightCtx.putImageData(heightImg, 0, 0);

    const albedoTex = this.configureHDTexture(new THREE.CanvasTexture(albedoCanvas), true);
    const normalTex = this.configureHDTexture(new THREE.CanvasTexture(normalCanvas), false);
    const roughnessTex = this.configureHDTexture(new THREE.CanvasTexture(roughCanvas), false);
    const aoTex = this.configureHDTexture(new THREE.CanvasTexture(aoCanvas), false);
    const heightTex = this.configureHDTexture(new THREE.CanvasTexture(heightCanvas), false);

    const pkg: Material3DPackage = {
      albedo: albedoTex,
      normal: normalTex,
      roughness: roughnessTex,
      ao: aoTex,
      height: heightTex,
      map: albedoTex,
      normalMap: normalTex,
      roughnessMap: roughnessTex,
      bumpMap: heightTex
    };

    this.packageCache.set(cacheKey, pkg);
    return pkg;
  }

  // =========================================================================
  // SPECIFIC 3D MATERIAL PACKAGES
  // =========================================================================

  /**
   * 1. Genteng Terakota Nusantara (terracotta_tiles)
   * Curved S-profile (genteng kodok / mantili) on X axis with stepped overlapping rows on Y axis.
   */
  public static getTerracottaPackage(size: number = 1024): Material3DPackage {
    return this.generate3DMaterialMaps(
      'terracotta_tiles',
      (u, v) => {
        const tilesX = 6;
        const tilesY = 8;
        const row = Math.floor(v * tilesY);
        const uOffset = (row % 2) * 0.5;

        const tu = ((u * tilesX + uOffset) % 1 + 1) % 1;
        const tv = (v * tilesY) % 1;

        // Smooth curved S-profile cross-section without noisy pixel grain
        const sProfile = Math.sin(tu * Math.PI * 2.0 - 0.4) * 0.32 + 0.68;
        const stepOverlap = tv < 0.88
          ? 0.45 + 0.55 * (tv / 0.88)
          : Math.max(0.18, 1.0 - (tv - 0.88) / 0.12 * 0.82);

        return THREE.MathUtils.clamp(sProfile * stepOverlap, 0.12, 1.0);
      },
      (u, v, h) => {
        const tilesY = 8;
        const tv = (v * tilesY) % 1;

        // Calm warm traditional terracotta tones (#b6593b, #96452b)
        const kilnTone = Math.sin(u * Math.PI * 4.0 + v * Math.PI * 2.0) * 8;
        let r = 182 + kilnTone;
        let g = 84 + kilnTone * 0.5;
        let b = 52 + kilnTone * 0.3;

        if (tv > 0.88) {
          r *= 0.65;
          g *= 0.60;
          b *= 0.55;
        } else if (h > 0.85) {
          r = Math.min(240, r * 1.08);
          g = Math.min(230, g * 1.06);
        }

        return [r, g, b];
      },
      size,
      size,
      2.2
    );
  }

  /**
   * 2. Bata Merah Ekspos (exposed_brick)
   * Clean stretcher bond with recessed matte mortar joints and smooth beveled bricks.
   */
  public static getBrickPackage(size: number = 1024): Material3DPackage {
    return this.generate3DMaterialMaps(
      'exposed_brick',
      (u, v) => {
        const rows = 8;
        const cols = 4;
        const row = Math.floor(v * rows);
        const uOffset = (row % 2) * 0.5;

        const bu = ((u * cols + uOffset) % 1 + 1) % 1;
        const bv = (v * rows) % 1;

        const mortarX = 0.055;
        const mortarY = 0.09;

        if (bu < mortarX || bu > 1 - mortarX || bv < mortarY || bv > 1 - mortarY) {
          return 0.12;
        }

        const distToEdge = Math.min(bu - mortarX, 1 - mortarX - bu, bv - mortarY, 1 - mortarY - bv) / 0.08;
        const bevel = THREE.MathUtils.smoothstep(distToEdge, 0, 1);

        return 0.78 + bevel * 0.18;
      },
      (u, v) => {
        const rows = 8;
        const cols = 4;
        const row = Math.floor(v * rows);
        const uOffset = (row % 2) * 0.5;

        const bu = ((u * cols + uOffset) % 1 + 1) % 1;
        const bv = (v * rows) % 1;

        const mortarX = 0.055;
        const mortarY = 0.09;

        if (bu < mortarX || bu > 1 - mortarX || bv < mortarY || bv > 1 - mortarY) {
          return [176, 180, 186];
        }

        const brickSeed = Math.sin(row * 31.7 + Math.floor((u * cols + uOffset)) * 13.3);
        const variation = brickSeed * 12;
        return [
          176 + variation,
          72 + variation * 0.45,
          50 + variation * 0.3
        ];
      },
      size,
      size,
      1.8
    );
  }

  /**
   * 3. Batu Candi Andesit Yogyakarta (stone_candi / stone_plinth)
   * Large architectural ashlar stone blocks (<= 4x4 per canvas) in calm natural grey with matte mortar seams.
   */
  public static getStoneCandiPackage(size: number = 1024): Material3DPackage {
    return this.generate3DMaterialMaps(
      'stone_candi',
      (u, v) => {
        const rows = 4;
        const cols = 4;
        const r = Math.floor(v * rows);
        const uOffset = (r % 2) * 0.5;

        const su = ((u * cols + uOffset) % 1 + 1) % 1;
        const sv = (v * rows) % 1;

        const joint = 0.045;
        if (su < joint || su > 1 - joint || sv < joint || sv > 1 - joint) {
          return 0.08; // Recessed matte mortar joint
        }

        const dist = Math.min(su - joint, 1 - joint - su, sv - joint, 1 - joint - sv) / 0.08;
        const bevel = THREE.MathUtils.smoothstep(dist, 0, 1);

        // Smooth natural architectural stone face (flat calm interior, gentle bevel at seam)
        return THREE.MathUtils.clamp(0.76 + bevel * 0.18, 0.74, 0.96);
      },
      (u, v, h) => {
        if (h < 0.15) {
          return [46, 50, 56]; // Matte dark mortar joint
        }
        const rows = 4;
        const cols = 4;
        const rIdx = Math.floor(v * rows);
        const uOffset = (rIdx % 2) * 0.5;
        const cIdx = Math.floor(u * cols + uOffset) % cols;
        // Subtle per-block natural candi/andesite grey variation, zero crystal speckles
        const blockTone = Math.sin((rIdx + 1) * 11.3 + (cIdx + 1) * 23.7) * 7;
        return [
          THREE.MathUtils.clamp(80 + blockTone, 64, 98),
          THREE.MathUtils.clamp(84 + blockTone, 68, 102),
          THREE.MathUtils.clamp(90 + blockTone, 74, 108)
        ];
      },
      size,
      size,
      1.8
    );
  }

  /**
   * 4. Kayu Jati Arsitektural (teak_wood / wood)
   * Clean smooth teak planks with soft longitudinal waves and calm matte finish.
   */
  public static getTeakWoodPackage(size: number = 1024): Material3DPackage {
    return this.generate3DMaterialMaps(
      'teak_wood',
      (u, v) => {
        const planks = 6;
        const pu = (u * planks) % 1;
        const seamW = 0.03;

        if (pu < seamW || pu > 1 - seamW) {
          return 0.16;
        }

        const dist = Math.min(pu - seamW, 1 - seamW - pu) / 0.08;
        const bevel = THREE.MathUtils.smoothstep(dist, 0, 1);
        const grainWave = Math.sin(v * Math.PI * 6.0 + Math.sin(u * Math.PI * 4.0) * 1.4) * 0.03;

        return THREE.MathUtils.clamp(0.78 + bevel * 0.14 + grainWave, 0.16, 0.96);
      },
      (u, v, h) => {
        if (h < 0.25) {
          return [68, 42, 22];
        }
        const planks = 6;
        const pIdx = Math.floor(u * planks);
        const plankVariation = Math.sin(pIdx * 5.3) * 10;
        const grain = Math.sin(v * Math.PI * 6.0 + Math.sin(u * Math.PI * 4.0) * 1.4) * 10;
        return [
          156 + plankVariation + grain,
          96 + plankVariation * 0.65 + grain * 0.6,
          50 + plankVariation * 0.35 + grain * 0.3
        ];
      },
      size,
      size,
      1.5
    );
  }

  /**
   * 5. Dinding Plester Halus (plaster_wall / concrete)
   * Ultra-clean smooth architectural plaster without high-frequency grain or sparkle noise.
   */
  public static getPlasterPackage(size: number = 512, _baseColor: string = '#ffffff'): Material3DPackage {
    return this.generate3DMaterialMaps(
      'plaster_neutral',
      (u, v) => {
        const gentleWave = Math.sin(u * Math.PI * 4.0) * Math.cos(v * Math.PI * 4.0) * 0.008;
        return 0.88 + gentleWave;
      },
      (u, v) => {
        const softVar = Math.sin(u * Math.PI * 2.0 + v * Math.PI * 2.0) * 2;
        const c = Math.min(255, Math.max(245, 252 + softVar));
        return [c, c, c];
      },
      size,
      size,
      1.0
    );
  }

  /**
   * 6. Aspal Hotmix (road_asphalt)
   * Matte low-contrast asphalt surface without sparkling pixel dots.
   */
  public static getAsphaltPackage(size: number = 1024): Material3DPackage {
    return this.generate3DMaterialMaps(
      'road_asphalt',
      (u, v) => {
        const broad = Math.sin(u * Math.PI * 6.0) * Math.cos(v * Math.PI * 6.0) * 0.02;
        const gentle = Math.sin((u + v) * Math.PI * 10.0) * 0.015;
        return THREE.MathUtils.clamp(0.75 + broad + gentle, 0.65, 0.85);
      },
      (u, v) => {
        const tone = Math.sin(u * Math.PI * 8.0) * Math.cos(v * Math.PI * 8.0) * 6;
        return [234 + tone, 238 + tone, 244 + tone];
      },
      size,
      size,
      1.2
    );
  }

  /**
   * 7. Paving Trotoar (sidewalk_paving)
   * Clean modular paving blocks (4x4) with beveled perimeter seams and calm concrete tones.
   */
  public static getPavingPackage(size: number = 1024): Material3DPackage {
    return this.generate3DMaterialMaps(
      'sidewalk_paving',
      (u, v) => {
        const grid = 4;
        const pu = (u * grid) % 1;
        const pv = (v * grid) % 1;

        const joint = 0.045;
        if (pu < joint || pu > 1 - joint || pv < joint || pv > 1 - joint) {
          return 0.16;
        }

        const dist = Math.min(pu - joint, 1 - joint - pu, pv - joint, 1 - joint - pv) / 0.09;
        const chamfer = THREE.MathUtils.smoothstep(dist, 0, 1);

        return 0.78 + chamfer * 0.16;
      },
      (u, v, h) => {
        if (h < 0.25) {
          return [142, 146, 154];
        }
        const grid = 4;
        const bx = Math.floor(u * grid);
        const by = Math.floor(v * grid);
        const blockTint = Math.sin((bx + 1) * 7.3 + (by + 1) * 13.7) * 8;
        return [230 + blockTint, 234 + blockTint, 238 + blockTint];
      },
      size,
      size,
      1.6
    );
  }

  /**
   * 8. Tactile Paving (tactile_paving)
   * Embossed directional guiding bars (jalur pemandu disabilitas kuning) with 3D raised capsule ridges.
   */
  public static getTactilePavingPackage(size: number = 512): Material3DPackage {
    return this.generate3DMaterialMaps(
      'tactile_paving',
      (u) => {
        const bars = 4;
        const bu = (u * bars) % 1;
        // Center capsule ridge
        const dist = Math.abs(bu - 0.5) / 0.22;
        if (dist < 1.0) {
          // Curved cylindrical ridge
          return 0.25 + 0.72 * Math.sqrt(1.0 - dist * dist);
        }
        return 0.22; // Recessed flat surface
      },
      (u, v, h) => {
        // Vibrant warning yellow (#facc15 / #eab308)
        let r = 234;
        let g = 179;
        let b = 8;

        if (h > 0.8) {
          r = 254;
          g = 240;
          b = 138; // Highlight peak
        } else if (h < 0.3) {
          r = 180;
          g = 130;
          b = 4; // Groove shadow
        }
        return [r, g, b];
      },
      size,
      size,
      3.8
    );
  }

  /**
   * 9. Rumput & Tanah Kontur (terrain_grass)
   * Lush tropical grass without repeating dark reddish blotches.
   */
  public static getGrassPackage(size: number = 1024): Material3DPackage {
    return this.generate3DMaterialMaps(
      'terrain_grass',
      (u, v) => {
        // Broad smooth organic grass undulations without noisy pixel-level specular aliasing
        const clump1 = Math.sin(u * Math.PI * 10.0 + Math.sin(v * Math.PI * 8.0) * 1.1) * 0.05;
        const clump2 = Math.cos(v * Math.PI * 12.0 + Math.cos(u * Math.PI * 6.0) * 1.1) * 0.04;
        return THREE.MathUtils.clamp(0.75 + clump1 + clump2, 0.55, 0.92);
      },
      (u, v, h) => {
        // Natural equatorial tropical grass palette (#3d7c2e to #549a3c)
        const tone = Math.sin(u * Math.PI * 12.0 + v * Math.PI * 14.0) * 10;
        let r = 60 + tone * 0.4;
        let g = 128 + tone * 0.9;
        let b = 46 + tone * 0.3;

        if (h < 0.72) {
          r = Math.max(46, r * 0.92);
          g = Math.max(104, g * 0.92);
          b = Math.max(36, b * 0.92);
        } else if (h > 0.80) {
          r = Math.min(180, r * 1.08);
          g = Math.min(200, g * 1.08);
          b = Math.min(150, b * 1.05);
        }
        return [r, g, b];
      },
      size,
      size,
      1.2
    );
  }

  /**
   * 10. Rooster Angin (roster_breeze_block)
   * Geometric lattice apertures with real recessed voids and raised concrete struts.
   */
  public static getRosterPackage(size: number = 512): Material3DPackage {
    return this.generate3DMaterialMaps(
      'roster_breeze_block',
      (u, v) => {
        const grid = 4;
        const bu = (u * grid) % 1;
        const bv = (v * grid) % 1;

        // Perimeter strut & diamond central core
        const strut = 0.14;
        if (bu < strut || bu > 1 - strut || bv < strut || bv > 1 - strut) {
          return 0.90; // Raised concrete frame
        }

        const dx = Math.abs(bu - 0.5);
        const dy = Math.abs(bv - 0.5);
        if (dx + dy < 0.28) {
          return 0.86; // Diamond cross center
        }

        // Hollow pierced ventilation aperture
        return 0.05;
      },
      (u, v, h) => {
        if (h < 0.15) {
          return [15, 18, 24]; // Dark interior breeze cavity
        }
        return [226, 232, 240]; // Architectural off-white concrete
      },
      size,
      size,
      3.8
    );
  }

  /**
   * 11. Dark Zinc Standing Seam Roof Package
   */
  public static getDarkZincRoofPackage(size: number = 512): Material3DPackage {
    return this.generate3DMaterialMaps(
      'zinc_roof',
      (u) => {
        const seams = 12;
        const su = (u * seams) % 1;
        if (su < 0.06) {
          return 0.95; // Standing rib
        }
        return 0.50; // Flat tray
      },
      (u, v, h) => {
        if (h > 0.8) return [55, 62, 72];
        return [34, 39, 46];
      },
      size,
      size,
      3.0
    );
  }

  /**
   * 12. Board-Formed Concrete Package
   */
  public static getBoardFormedConcretePackage(size: number = 512): Material3DPackage {
    return this.generate3DMaterialMaps(
      'concrete_board',
      (u, v) => {
        const planks = 6;
        const pv = (v * planks) % 1;
        if (pv > 0.95) return 0.25;
        const soft = Math.sin(u * Math.PI * 4.0) * 0.015;
        return 0.78 + soft;
      },
      (u, v, h) => {
        if (h < 0.35) return [64, 69, 78];
        return [142, 151, 164];
      },
      size,
      size,
      1.6
    );
  }

  /**
   * 13. Weathered Corten Steel Package
   * Calm oxidized rust patina without sharp pitting specular fireflies.
   */
  public static getCortenSteelPackage(size: number = 512): Material3DPackage {
    return this.generate3DMaterialMaps(
      'corten_steel',
      (u, v) => {
        const rust1 = Math.sin(u * Math.PI * 6.0 + Math.cos(v * Math.PI * 4.0) * 1.4) * 0.04;
        const rust2 = Math.cos(v * Math.PI * 8.0 + Math.sin(u * Math.PI * 6.0) * 1.2) * 0.03;
        return THREE.MathUtils.clamp(0.75 + rust1 + rust2, 0.55, 0.92);
      },
      (u, v, h) => {
        const variation = Math.sin(u * Math.PI * 6.0 + v * Math.PI * 8.0) * 14;
        let r = 166 + variation;
        let g = 78 + variation * 0.45;
        let b = 34 + variation * 0.2;
        if (h < 0.65) {
          r *= 0.85;
          g *= 0.80;
          b *= 0.78;
        }
        return [r, g, b];
      },
      size,
      size,
      1.6
    );
  }

  /**
   * 14. Terrazzo Stone Package (Malioboro Bollards & Pavement)
   * Smooth matrix with clean tile bevel joints and calm architectural terrazzo aggregates.
   */
  public static getTerrazzoPackage(size: number = 1024): Material3DPackage {
    return this.generate3DMaterialMaps(
      'terrazzo_stone',
      (u, v) => {
        const tiles = 4;
        const tu = (u * tiles) % 1;
        const tv = (v * tiles) % 1;
        const joint = 0.025;
        if (tu < joint || tu > 1 - joint || tv < joint || tv > 1 - joint) {
          return 0.14;
        }
        const dist = Math.min(tu - joint, 1 - joint - tu, tv - joint, 1 - joint - tv) / 0.04;
        const bevel = THREE.MathUtils.smoothstep(dist, 0, 1);
        return 0.78 + bevel * 0.16;
      },
      (u, v, h) => {
        if (h < 0.25) {
          return [102, 108, 116];
        }
        const chip1 = Math.sin(u * Math.PI * 16.0 + Math.cos(v * Math.PI * 14.0) * 1.4);
        const chip2 = Math.cos(u * Math.PI * 20.0 - v * Math.PI * 18.0);
        if (chip1 > 0.82) {
          return [180, 104, 74];
        }
        if (chip2 > 0.84) {
          return [64, 70, 78];
        }
        return [216, 220, 228];
      },
      size,
      size,
      1.4,
      (_u, _v, h) => (h < 0.25 ? 0.92 : 0.48)
    );
  }

  /**
   * 15. Granite & Dark Stone Package
   * Deep charcoal architectural stone without bright crystalline sparkle pixels.
   */
  public static getGranitePackage(size: number = 512): Material3DPackage {
    return this.generate3DMaterialMaps(
      'granite_stone',
      (u, v) => {
        const broad = Math.sin(u * Math.PI * 6.0) * Math.cos(v * Math.PI * 6.0) * 0.015;
        return 0.88 + broad;
      },
      (u, v) => {
        const fleck = Math.cos(u * Math.PI * 12.0 - v * Math.PI * 10.0);
        if (fleck > 0.72) {
          return [52, 58, 68];
        }
        return [32, 36, 44];
      },
      size,
      size,
      1.0
    );
  }

  /**
   * 16. Organic Tree Bark Package
   * Vertical bark ridges without noisy pixel grain.
   */
  public static getBarkPackage(size: number = 512): Material3DPackage {
    return this.generate3DMaterialMaps(
      'tree_bark',
      (u, v) => {
        const furrow = Math.sin(u * Math.PI * 10.0 + Math.sin(v * Math.PI * 4.0) * 1.2) * 0.14;
        return THREE.MathUtils.clamp(0.70 + furrow, 0.35, 0.92);
      },
      (u, v, h) => {
        const variation = Math.sin(u * Math.PI * 6.0 + v * Math.PI * 2.0) * 10;
        let r = 68 + variation;
        let g = 45 + variation * 0.7;
        let b = 28 + variation * 0.4;
        if (h < 0.50) {
          r *= 0.72;
          g *= 0.72;
          b *= 0.72;
        }
        return [r, g, b];
      },
      size,
      size,
      1.8
    );
  }

  /**
   * 17. Roof Gravel / Kerikil Atap Datar Package
   */
  public static getRoofGravelPackage(size: number = 512): Material3DPackage {
    return this.generate3DMaterialMaps(
      'roof_gravel',
      (u, v) => {
        const p1 = Math.sin(u * Math.PI * 14.0) * Math.cos(v * Math.PI * 14.0);
        const p2 = Math.sin((u + v) * Math.PI * 18.0) * 0.5;
        return THREE.MathUtils.clamp(0.72 + (p1 * 0.5 + p2 * 0.3) * 0.08, 0.55, 0.88);
      },
      (u, v, h) => {
        const tint = (Math.sin(u * Math.PI * 10.0 + v * Math.PI * 8.0) + 1) * 0.5;
        const baseR = 122 + tint * 14;
        const baseG = 122 + tint * 12;
        const baseB = 118 + tint * 10;
        if (h < 0.65) {
          return [baseR * 0.75, baseG * 0.75, baseB * 0.75];
        }
        return [baseR, baseG, baseB];
      },
      size,
      size,
      1.2
    );
  }

  /**
   * 18. Roof Membrane / Membran Kedap Air Atap Datar Package
   */
  public static getRoofMembranePackage(size: number = 512): Material3DPackage {
    return this.generate3DMaterialMaps(
      'roof_membrane',
      (_u, v) => {
        const seam = ((v * 2) % 1) < 0.04 ? 0.85 : 0.65;
        return seam;
      },
      (_u, _v, h) => {
        if (h > 0.78) return [52, 54, 58];
        return [40, 42, 46];
      },
      size,
      size,
      1.2
    );
  }

  /**
   * 19. Corrugated Metal / Spandek Roof Package
   */
  public static getSpandekPackage(size: number = 512): Material3DPackage {
    return this.generate3DMaterialMaps(
      'roof_spandek',
      (u) => {
        const su = (u * 8) % 1;
        if (su < 0.3) {
          return 0.90;
        } else if (su < 0.4) {
          return 0.90 - (su - 0.3) * 5.0;
        } else if (su < 0.9) {
          return 0.40;
        } else {
          return 0.40 + (su - 0.9) * 5.0;
        }
      },
      (_u, _v, h) => {
        if (h > 0.78) return [138, 148, 158];
        return [96, 106, 116];
      },
      size,
      size,
      2.0
    );
  }

  /**
   * 20. Metal Roof Tile / Genteng Metal Pasir Package
   */
  public static getMetalTilePackage(size: number = 512): Material3DPackage {
    return this.generate3DMaterialMaps(
      'roof_metal_tile',
      (_u, v) => {
        const sv = (v * 10) % 1;
        const stepped = sv < 0.14 ? 0.90 : 0.55 + (1.0 - sv) * 0.30;
        return THREE.MathUtils.clamp(stepped, 0.45, 0.94);
      },
      (_u, _v, h) => {
        if (h > 0.82) return [68, 73, 80];
        return [46, 49, 54];
      },
      size,
      size,
      1.8
    );
  }

  /**
   * 21. ACP Cladding / Panel Aluminium Komposit Package
   */
  public static getAcpPackage(size: number = 512): Material3DPackage {
    return this.generate3DMaterialMaps(
      'facade_acp',
      (u, v) => {
        const gu = (u * 4) % 1;
        const gv = (v * 2) % 1;
        const isJoint = gu < 0.04 || gv < 0.04;
        return isJoint ? 0.25 : 0.85;
      },
      (_u, _v, h) => {
        if (h < 0.35) return [28, 32, 38];
        return [218, 223, 230];
      },
      size,
      size,
      1.6
    );
  }

  /**
   * 22. Stucco / Plester Kasar Kamprot Package
   */
  public static getStuccoPackage(size: number = 512): Material3DPackage {
    return this.generate3DMaterialMaps(
      'stucco_rough',
      (u, v) => {
        const n1 = Math.sin(u * Math.PI * 10.0 + Math.sin(v * Math.PI * 6.0) * 1.4);
        const n2 = Math.cos(v * Math.PI * 10.0 + Math.cos(u * Math.PI * 6.0) * 1.4);
        return THREE.MathUtils.clamp(0.80 + (n1 + n2) * 0.03, 0.70, 0.90);
      },
      (_u, _v, h) => {
        const tint = 226 + h * 16;
        return [tint, tint * 0.98, tint * 0.96];
      },
      size,
      size,
      1.2
    );
  }

  /**
   * 23. Concrete Curb / Kerb Beton Trotoar Package
   */
  public static getCurbPackage(size: number = 512): Material3DPackage {
    return this.generate3DMaterialMaps(
      'concrete_curb',
      (u, v) => {
        const su = (u * 4) % 1;
        const joint = su < 0.03 ? 0.2 : 0.8;
        const chamfer = v < 0.15 ? 0.5 + v * 2.0 : 0.8;
        return Math.min(joint, chamfer);
      },
      (u, v, h) => {
        if (h < 0.35) return [60, 62, 65];
        return [158, 160, 162];
      },
      size,
      size,
      2.8
    );
  }

  /**
   * 24. Commercial Steel Rolling Door Package (Ruko & Toko)
   */
  public static getRollingDoorPackage(size: number = 512): Material3DPackage {
    return this.generate3DMaterialMaps(
      'rolling_door',
      (u, v) => {
        const slats = 28;
        const sv = (v * slats) % 1;
        const profile = Math.sin(sv * Math.PI) * 0.45;
        const seam = sv < 0.1 ? 0.15 : 0.65 + profile;
        return seam;
      },
      (u, v, h) => {
        if (h < 0.3) return [50, 54, 60]; // Recessed shadow joint
        return [175, 180, 188]; // Galvanized industrial steel
      },
      size,
      size,
      3.8
    );
  }

  /**
   * 25. Commercial Striped Fabric Awning Package
   */
  public static getAwningStripesPackage(size: number = 512): Material3DPackage {
    return this.generate3DMaterialMaps(
      'awning_fabric',
      (u, v) => {
        const folds = 16;
        const fu = (u * folds) % 1;
        const drape = Math.sin(fu * Math.PI) * 0.15;
        return 0.75 + drape;
      },
      (u, v, h) => {
        const stripes = 12;
        const su = (u * stripes) % 1;
        const isStripe = su < 0.5;
        if (isStripe) {
          return [24, 75, 45]; // Classic deep forest green stripe
        }
        return [245, 243, 238]; // Clean warm canvas cream
      },
      size,
      size,
      2.5
    );
  }

  /**
   * 27. High-Efficiency Photovoltaic Solar Panel Package (Solar PV)
   * Monocrystalline silicon cells, silver busbar conductor grids, anti-reflective coating
   */
  public static getSolarPanelPackage(size: number = 512): Material3DPackage {
    return this.generate3DMaterialMaps(
      'solar_panel',
      (u, v) => {
        const cellX = (u * 6) % 1;
        const cellY = (v * 10) % 1;
        const isBorder = cellX < 0.04 || cellX > 0.96 || cellY < 0.03 || cellY > 0.97;
        const isBusbar = Math.abs(cellX - 0.33) < 0.02 || Math.abs(cellX - 0.67) < 0.02;
        if (isBorder) return 0.2;
        if (isBusbar) return 0.95;
        // Fine wafer grid lines
        const fineLine = (cellY * 20) % 1 < 0.08 ? 0.8 : 0.65;
        return fineLine;
      },
      (u, v, h) => {
        const cellX = (u * 6) % 1;
        const cellY = (v * 10) % 1;
        const isBorder = cellX < 0.04 || cellX > 0.96 || cellY < 0.03 || cellY > 0.97;
        const isBusbar = Math.abs(cellX - 0.33) < 0.02 || Math.abs(cellX - 0.67) < 0.02;
        if (isBorder) return [20, 25, 35]; // Dark frame gap
        if (isBusbar) return [210, 220, 230]; // Silver metallic ribbon busbar
        // Monocrystalline deep dark indigo
        return [14, 28, 55];
      },
      size,
      size,
      2.0
    );
  }

  /**
   * 28. Cylindrical Water Tank Ribbed Plastic Package (Toren Air Nusantara)
   * Horizontal annular stiffener ribs characteristic of Indonesian PE water tanks
   */
  public static getTorenRibbedPackage(size: number = 512): Material3DPackage {
    return this.generate3DMaterialMaps(
      'toren_ribbed',
      (u, v) => {
        const ribs = 8;
        const rv = (v * ribs) % 1;
        const ribShape = Math.sin(rv * Math.PI);
        return 0.5 + ribShape * 0.45;
      },
      (u, v, h) => {
        // Neutral greyscale heightfield so material tint or color defines orange/blue/steel
        const val = Math.floor(h * 200 + 40);
        return [val, val, val];
      },
      size,
      size,
      3.0
    );
  }

  /**
   * 29. Sedum Succulent Green Roof Living Mat Package
   * Low-growing drought-tolerant groundcover succulent foliage for tropical eco-roofs
   */
  public static getSedumGreenRoofPackage(size: number = 512): Material3DPackage {
    return this.generate3DMaterialMaps(
      'sedum_green_roof',
      (u, v) => {
        const n1 = Math.sin(u * 32) * Math.cos(v * 32) * 0.25;
        const n2 = Math.sin(u * 64 + 1.2) * Math.sin(v * 64 + 0.8) * 0.15;
        return 0.5 + n1 + n2;
      },
      (u, v, _h) => {
        const patch = (Math.sin(u * 12) + Math.cos(v * 12)) * 0.5;
        if (patch > 0.4) {
          // Russet/terracotta sedum flowering tip
          return [140, 60, 25];
        } else if (patch > -0.2) {
          // Lush olive emerald succulent leaf
          return [45, 95, 30];
        } else {
          // Deep moss green / volcanic soil base
          return [28, 55, 20];
        }
      },
      size,
      size,
      2.5
    );
  }

  /**
   * 30a. Batu Alam & Dinding Batu Berfaset (stone_wall)
   * Irregular Voronoi/ashlar faceted stone blocks with deep mortar joints (height = 0)
   * and protruding stone facets (height = 180..255 -> 0.71..1.0).
   */
  public static getStoneWallPackage(size: number = 1024): Material3DPackage {
    return this.generate3DMaterialMaps(
      'stone_wall',
      (u, v) => {
        const rows = 4;
        const cols = 4;
        const r = Math.floor(v * rows);
        const uOffset = (r % 2) * 0.45;
        const su = ((u * cols + uOffset) % 1 + 1) % 1;
        const sv = (v * rows) % 1;

        const mortar = 0.045;
        if (su < mortar || su > 1 - mortar || sv < mortar || sv > 1 - mortar) {
          return 0.08; // Matte mortar joint
        }

        const dist = Math.min(su - mortar, 1 - mortar - su, sv - mortar, 1 - mortar - sv) / 0.08;
        const bevel = THREE.MathUtils.smoothstep(dist, 0, 1);

        // Large calm architectural stone block face without jagged high-freq facets
        return THREE.MathUtils.clamp(0.76 + bevel * 0.18, 0.74, 0.96);
      },
      (u, v, h) => {
        if (h < 0.15) {
          return [48, 52, 58]; // Matte mortar seam
        }
        const rows = 4;
        const cols = 4;
        const r = Math.floor(v * rows);
        const uOffset = (r % 2) * 0.45;
        const c = Math.floor(u * cols + uOffset) % cols;
        const blockTint = Math.sin((r + 1) * 19.1 + (c + 1) * 31.7) * 8;
        return [
          THREE.MathUtils.clamp(88 + blockTint, 70, 108),
          THREE.MathUtils.clamp(92 + blockTint, 74, 112),
          THREE.MathUtils.clamp(98 + blockTint, 80, 118)
        ];
      },
      size,
      size,
      1.8
    );
  }

  /**
   * 30b. Batu Andesit Bakar & Pahat (andesite)
   */
  public static getAndesitePackage(size: number = 1024): Material3DPackage {
    return this.generate3DMaterialMaps(
      'andesite',
      (u, v) => {
        const rows = 4;
        const cols = 4;
        const r = Math.floor(v * rows);
        const uOffset = (r % 2) * 0.5;
        const su = ((u * cols + uOffset) % 1 + 1) % 1;
        const sv = (v * rows) % 1;
        const mortar = 0.045;
        if (su < mortar || su > 1 - mortar || sv < mortar || sv > 1 - mortar) {
          return 0.08;
        }
        const dist = Math.min(su - mortar, 1 - mortar - su, sv - mortar, 1 - mortar - sv) / 0.07;
        const bevel = THREE.MathUtils.smoothstep(dist, 0, 1);
        return THREE.MathUtils.clamp(0.78 + bevel * 0.16, 0.76, 0.96);
      },
      (u, v, h) => {
        if (h < 0.15) return [44, 48, 54];
        const rows = 4;
        const cols = 4;
        const r = Math.floor(v * rows);
        const uOffset = (r % 2) * 0.5;
        const c = Math.floor(u * cols + uOffset) % cols;
        const tone = Math.sin((r + 1) * 13.7 + (c + 1) * 29.3) * 6;
        return [72 + tone, 76 + tone, 82 + tone];
      },
      size,
      size,
      1.6
    );
  }

  /**
   * 30c. Batu Kali / Cobblestone Voronoi (cobble)
   * Large smooth rounded river stones (4x4 Voronoi) with calm matte mortar joints.
   */
  public static getCobblePackage(size: number = 1024): Material3DPackage {
    return this.generate3DMaterialMaps(
      'cobble',
      (u, v) => {
        const grid = 4;
        const gx = u * grid;
        const gy = v * grid;
        const ix = Math.floor(gx);
        const iy = Math.floor(gy);

        let minDist1 = 10.0;
        let minDist2 = 10.0;

        for (let dy = -1; dy <= 1; dy++) {
          for (let dx = -1; dx <= 1; dx++) {
            const cx = ((ix + dx) % grid + grid) % grid;
            const cy = ((iy + dy) % grid + grid) % grid;
            const h1 = Math.sin(cx * 127.1 + cy * 311.7) * 43758.5453;
            const h2 = Math.sin(cx * 269.5 + cy * 183.3) * 43758.5453;
            const ox = (h1 - Math.floor(h1)) * 0.65 + 0.175;
            const oy = (h2 - Math.floor(h2)) * 0.65 + 0.175;
            const px = ix + dx + ox - gx;
            const py = iy + dy + oy - gy;
            const d = Math.sqrt(px * px + py * py);
            if (d < minDist1) {
              minDist2 = minDist1;
              minDist1 = d;
            } else if (d < minDist2) {
              minDist2 = d;
            }
          }
        }

        const edgeDist = minDist2 - minDist1;
        if (edgeDist < 0.075) {
          return 0.10; // Matte mortar joint between large river stones
        }

        const crown = THREE.MathUtils.smoothstep(edgeDist, 0.075, 0.24) * 0.20;
        return THREE.MathUtils.clamp(0.74 + crown, 0.72, 0.96);
      },
      (u, v, h) => {
        if (h < 0.16) return [52, 54, 58];
        const tone = Math.sin(u * Math.PI * 8.0 + v * Math.PI * 8.0) * 8;
        return [92 + tone, 92 + tone, 90 + tone];
      },
      size,
      size,
      1.8
    );
  }

  /**
   * 30d. Kayu Ulin / Dark Wood (dark_wood)
   * Clean smooth dark ironwood planks without high-frequency pore spikes.
   */
  public static getDarkWoodPackage(size: number = 1024): Material3DPackage {
    return this.generate3DMaterialMaps(
      'dark_wood',
      (u, v) => {
        const planks = 6;
        const pu = (u * planks) % 1;
        const seamW = 0.03;
        if (pu < seamW || pu > 1 - seamW) {
          return 0.14;
        }
        const dist = Math.min(pu - seamW, 1 - seamW - pu) / 0.07;
        const bevel = THREE.MathUtils.smoothstep(dist, 0, 1);
        const grainWave = Math.sin(v * Math.PI * 6.0 + Math.sin(u * Math.PI * 4.0) * 1.2) * 0.025;
        return THREE.MathUtils.clamp(0.76 + bevel * 0.16 + grainWave, 0.14, 0.96);
      },
      (u, v, h) => {
        if (h < 0.25) return [42, 28, 18];
        const planks = 6;
        const pIdx = Math.floor(u * planks);
        const varTone = Math.sin(pIdx * 7.1) * 6;
        const grain = Math.sin(v * Math.PI * 6.0 + Math.sin(u * Math.PI * 4.0) * 1.2) * 8;
        return [
          72 + varTone + grain,
          48 + varTone * 0.7 + grain * 0.6,
          32 + varTone * 0.4 + grain * 0.3
        ];
      },
      size,
      size,
      1.5
    );
  }

  /**
   * 30e. Keramik & Homogenous Tile (tile)
   * Clean beveled tile grout joints with calm satin interior ceramic finish.
   */
  public static getTilePackage(size: number = 1024): Material3DPackage {
    return this.generate3DMaterialMaps(
      'tile',
      (u, v) => {
        const grid = 4;
        const tu = (u * grid) % 1;
        const tv = (v * grid) % 1;
        const joint = 0.022;
        if (tu < joint || tu > 1 - joint || tv < joint || tv > 1 - joint) {
          return 0.12;
        }
        const dist = Math.min(tu - joint, 1 - joint - tu, tv - joint, 1 - joint - tv) / 0.04;
        const bevel = THREE.MathUtils.smoothstep(dist, 0, 1);
        const microVein = Math.sin(u * Math.PI * 4.0 + Math.cos(v * Math.PI * 4.0) * 1.2) * 0.012;
        return 0.80 + bevel * 0.15 + microVein;
      },
      (u, v, h) => {
        if (h < 0.25) {
          return [154, 160, 168];
        }
        const vein = Math.sin(u * Math.PI * 4.0 + Math.sin(v * Math.PI * 4.0) * 1.2) * 5;
        return [236 + vein, 234 + vein, 229 + vein];
      },
      size,
      size,
      1.4,
      (_u, _v, h) => (h < 0.25 ? 0.92 : 0.48)
    );
  }

  /**
   * 30f. Batu Plaza & Granit Bakar (plaza_stone)
   * Large-format architectural granite slabs without high-frequency speckles.
   */
  public static getPlazaStonePackage(size: number = 1024): Material3DPackage {
    return this.generate3DMaterialMaps(
      'plaza_stone',
      (u, v) => {
        const rows = 4;
        const cols = 2;
        const r = Math.floor(v * rows);
        const uOffset = (r % 2) * 0.5;
        const su = ((u * cols + uOffset) % 1 + 1) % 1;
        const sv = (v * rows) % 1;
        const joint = 0.025;
        if (su < joint || su > 1 - joint || sv < joint || sv > 1 - joint) {
          return 0.12;
        }
        const dist = Math.min(su - joint, 1 - joint - su, sv - joint, 1 - joint - sv) / 0.05;
        const bevel = THREE.MathUtils.smoothstep(dist, 0, 1);
        return 0.78 + bevel * 0.16;
      },
      (u, v, h) => {
        if (h < 0.20) return [64, 68, 74];
        const rows = 4;
        const cols = 2;
        const r = Math.floor(v * rows);
        const uOffset = (r % 2) * 0.5;
        const c = Math.floor(u * cols + uOffset) % cols;
        const slabTone = Math.sin((r + 1) * 9.7 + (c + 1) * 17.3) * 5;
        return [164 + slabTone, 166 + slabTone, 168 + slabTone];
      },
      size,
      size,
      1.6
    );
  }

  public static getTerracottaTilePackage(size: number = 1024): Material3DPackage {
    return this.getTerracottaPackage(size);
  }

  public static getConcretePackage(size: number = 1024): Material3DPackage {
    return this.getBoardFormedConcretePackage(size);
  }

  /**
   * 30g. Permukaan Air Sungai & Kolam (water_normal)
   * Tileable 512x512 directional wave + ripple interference heightfield converted via Sobel 3x3 to tangent-space Normal Map.
   */
  public static getWaterNormalPackage(size: number = 512): Material3DPackage {
    return this.generate3DMaterialMaps(
      'water_normal',
      (u, v) => {
        const tau = Math.PI * 2;
        const w1 = Math.sin(u * tau * 4.0 + v * tau * 2.0) * 0.22;
        const w2 = Math.cos(u * tau * 7.0 - v * tau * 5.0) * 0.16;
        const w3 = Math.sin((u + v) * tau * 11.0 + Math.cos(u * tau * 6.0) * 1.2) * 0.11;
        const w4 = Math.cos(u * tau * 16.0 + v * tau * 14.0) * 0.07;
        return THREE.MathUtils.clamp(0.5 + w1 + w2 + w3 + w4, 0.0, 1.0);
      },
      (_u, _v, h) => {
        const c = Math.round(THREE.MathUtils.lerp(12, 68, h));
        return [c, Math.min(255, c + 115), Math.min(255, c + 175)];
      },
      size,
      size,
      3.4,
      (_u, _v, h) => THREE.MathUtils.lerp(0.06, 0.14, h)
    );
  }

  public static getWaterNormalTexture(size: number = 512): THREE.CanvasTexture {
    return this.getWaterNormalPackage(size).normalMap;
  }

  /**
   * 30h. Micro-Normal Map untuk Kaca Jendela & Curtain Wall
   * Subtly distorts environment reflections across large architectural glass panes.
   */
  public static getGlassMicroNormalTexture(size: number = 256): THREE.CanvasTexture {
    const pkg = this.generate3DMaterialMaps(
      'glass_micro_normal',
      (u, v) => {
        const tau = Math.PI * 2;
        const swellX = Math.sin(u * tau * 2.0 + Math.cos(v * tau * 1.0) * 0.5) * 0.12;
        const swellY = Math.cos(v * tau * 2.0 + Math.sin(u * tau * 1.0) * 0.5) * 0.12;
        return THREE.MathUtils.clamp(0.5 + swellX + swellY, 0.0, 1.0);
      },
      () => [219, 234, 254],
      size,
      size,
      1.2,
      () => 0.08
    );
    return pkg.normalMap;
  }

  /**
   * 30i. Generator Environment Map (Sky-Horizon-Ground Dome) Berbasis Fase Waktu Matahari
   * Cached HD 1024x512 Equirectangular reflection map for 'day', 'golden_hour', 'night', and 'overcast'.
   */
  private static envMapCache: Map<string, THREE.CanvasTexture> = new Map();

  public static getEnvMapTexture(
    phase: 'day' | 'golden_hour' | 'night' | 'overcast' = 'day',
    width: number = 1024,
    height: number = 512
  ): THREE.CanvasTexture {
    const cacheKey = `env_dome_${phase}_${width}x${height}`;
    if (this.envMapCache.has(cacheKey)) {
      return this.envMapCache.get(cacheKey)!;
    }

    const { canvas, ctx } = this.createCanvas(width, height);
    const imgData = ctx.createImageData(width, height);
    const data = imgData.data;

    // Color palettes per phase (RGB 0..255)
    const palettes = {
      day: {
        zenith: [186, 230, 253],   // #BAE6FD clear tropical sky
        horizon: [219, 242, 252],  // #DBF2FC Seal Blue horizon
        sun: [255, 252, 235],      // High specular sun disc
        silhouette: [30, 58, 95],  // Soft urban & tree silhouette
        groundTop: [203, 213, 225],// #CBD5E1 warm ground bounce
        groundBot: [148, 163, 184] // #94A3B8
      },
      golden_hour: {
        zenith: [112, 138, 176],   // Balanced dusky steel-blue zenith
        horizon: [236, 178, 132],  // Warm natural sunset peach-amber (zero neon pink)
        sun: [255, 232, 198],      // Golden sunset disc
        silhouette: [23, 37, 68],  // Navy architectural silhouette
        groundTop: [146, 138, 130],
        groundBot: [88, 96, 108]
      },
      night: {
        zenith: [6, 14, 30],       // Deep clear night zenith
        horizon: [14, 28, 52],     // Soft calm midnight horizon
        sun: [110, 135, 168],      // Soft moonlight glow without white glare
        silhouette: [5, 16, 34],   // Dark skyline silhouette
        groundTop: [14, 20, 34],
        groundBot: [6, 12, 24]
      },
      overcast: {
        zenith: [203, 213, 225],   // #CBD5E1
        horizon: [226, 232, 240],  // #E2E8F0
        sun: [241, 245, 249],
        silhouette: [71, 85, 105],
        groundTop: [203, 213, 225],
        groundBot: [148, 163, 184]
      }
    };

    const pal = palettes[phase] || palettes.day;
    const sunU = phase === 'golden_hour' ? 0.72 : 0.28;
    const sunV = phase === 'golden_hour' ? 0.41 : phase === 'night' ? 0.22 : 0.20;

    for (let y = 0; y < height; y++) {
      const v = y / height;
      const rowOffset = y * width;

      for (let x = 0; x < width; x++) {
        const u = x / width;
        let r = 0;
        let g = 0;
        let b = 0;

        if (v <= 0.50) {
          // Upper Hemisphere: Zenith & Sky Dome (v = 0..0.50)
          const skyT = Math.pow(THREE.MathUtils.clamp(v / 0.50, 0, 1), 0.85);
          r = THREE.MathUtils.lerp(pal.zenith[0], pal.horizon[0], skyT);
          g = THREE.MathUtils.lerp(pal.zenith[1], pal.horizon[1], skyT);
          b = THREE.MathUtils.lerp(pal.zenith[2], pal.horizon[2], skyT);

          // Soft tropical cloud bands without HDR sun/moon hotspot discs
          const cloudWave =
            Math.sin(u * Math.PI * 6.0 + Math.cos(v * Math.PI * 8.0) * 0.8) *
            Math.sin(v * Math.PI * 5.0);
          if (cloudWave > 0.15 && v > 0.12 && v < 0.46) {
            const cloudAlpha = (cloudWave - 0.15) * (phase === 'night' ? 0.10 : 0.22);
            r = THREE.MathUtils.lerp(r, pal.horizon[0], cloudAlpha);
            g = THREE.MathUtils.lerp(g, pal.horizon[1], cloudAlpha);
            b = THREE.MathUtils.lerp(b, pal.horizon[2], cloudAlpha);
          }
        } else {
          // Lower Hemisphere: Ground Bounce (v = 0.50..1.0)
          const groundT = THREE.MathUtils.clamp((v - 0.50) / 0.50, 0, 1);
          r = THREE.MathUtils.lerp(pal.groundTop[0], pal.groundBot[0], groundT);
          g = THREE.MathUtils.lerp(pal.groundTop[1], pal.groundBot[1], groundT);
          b = THREE.MathUtils.lerp(pal.groundTop[2], pal.groundBot[2], groundT);
        }

        // Architectural Horizon Belt (y ≈ 0.46..0.54): Soft silhouette of urban buildings & tree canopies
        if (v >= 0.45 && v <= 0.54) {
          const buildingBlock =
            Math.floor(u * 36) % 3 === 0
              ? 0.038
              : Math.floor(u * 52) % 2 === 0
              ? 0.024
              : 0.012;
          const treeCanopy = Math.max(0, Math.sin(u * Math.PI * 44.0) * 0.018);
          const skylineTop = 0.51 - Math.max(buildingBlock, treeCanopy);

          if (v >= skylineTop && v <= 0.525) {
            const edgeSoftness = THREE.MathUtils.smoothstep(v, skylineTop, skylineTop + 0.008);
            const blend = edgeSoftness * 0.65;
            r = THREE.MathUtils.lerp(r, pal.silhouette[0], blend);
            g = THREE.MathUtils.lerp(g, pal.silhouette[1], blend);
            b = THREE.MathUtils.lerp(b, pal.silhouette[2], blend);
          }
        }

        const pIdx = (rowOffset + x) * 4;
        data[pIdx] = Math.round(THREE.MathUtils.clamp(r, 0, 255));
        data[pIdx + 1] = Math.round(THREE.MathUtils.clamp(g, 0, 255));
        data[pIdx + 2] = Math.round(THREE.MathUtils.clamp(b, 0, 255));
        data[pIdx + 3] = 255;
      }
    }

    ctx.putImageData(imgData, 0, 0);

    const tex = new THREE.CanvasTexture(canvas);
    tex.mapping = THREE.EquirectangularReflectionMapping;
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.ClampToEdgeWrapping;
    tex.generateMipmaps = true;
    tex.minFilter = THREE.LinearMipmapLinearFilter;
    tex.magFilter = THREE.LinearFilter;
    tex.userData = { envPhase: phase, isEnvMap: true, width, height };
    tex.needsUpdate = true;

    this.envMapCache.set(cacheKey, tex);
    return tex;
  }

  /**
   * Unified HD PBR Material Package Resolver
   */
  public static getMaterialPackage(type: string, size: number = 512): Material3DPackage {
    const key = type.toLowerCase().trim();
    switch (key) {
      case 'stone_wall':
        return this.getStoneWallPackage(size);
      case 'andesite':
        return this.getAndesitePackage(size);
      case 'cobble':
        return this.getCobblePackage(size);
      case 'stone_candi':
      case 'stone_plinth':
      case 'stone':
      case 'batu_alam':
        return this.getStoneCandiPackage(size);
      case 'brick':
      case 'bata_merah':
      case 'exposed_brick':
        return this.getBrickPackage(size);
      case 'terracotta_tile':
      case 'terracotta_tiles':
      case 'roof_tile':
      case 'clay_tile':
      case 'genteng':
        return this.getTerracottaPackage(size);
      case 'wood':
      case 'wood_slat':
      case 'door_wood':
      case 'teak_wood':
        return this.getTeakWoodPackage(size);
      case 'dark_wood':
        return this.getDarkWoodPackage(size);
      case 'tile':
      case 'ceramic_grid':
      case 'marble_floor':
      case 'polished_concrete':
        return this.getTilePackage(size);
      case 'water':
      case 'water_normal':
      case 'air':
        return this.getWaterNormalPackage(size);
      case 'plaza_stone':
        return this.getPlazaStonePackage(size);
      case 'terrazzo':
      case 'teraso':
        return this.getTerrazzoPackage(size);
      case 'granite':
      case 'keramik_granit':
        return this.getGranitePackage(size);
      case 'asphalt':
      case 'road_asphalt':
      case 'cycle':
      case 'cycle_track':
      case 'alley':
      case 'road_alley':
        return this.getAsphaltPackage(size);
      case 'concrete':
      case 'concrete_board':
        return this.getBoardFormedConcretePackage(size);
      case 'paving':
      case 'sidewalk_paving':
      case 'trotoar':
      case 'sidewalk':
        return this.getPavingPackage(size);
      case 'curb':
        return this.getCurbPackage(size);
      case 'grass':
      case 'lawn':
      case 'terrain_grass':
        return this.getGrassPackage(size);
      case 'plaster':
      case 'wall':
      case 'plester':
        return this.getPlasterPackage(size);
      case 'stucco':
      case 'plester_kasar':
        return this.getStuccoPackage(size);
      default:
        return this.getPlasterPackage(size);
    }
  }

  /**
   * 30. Soft Ambient Contact Shadow Decal Generator
   * Generates a circular Gaussian radial drop-off texture for grounding props and buildings.
   */
  private static contactShadowCache: Map<string, THREE.CanvasTexture> = new Map();

  public static getContactShadowTexture(size: number = 256): THREE.CanvasTexture {
    const cacheKey = `contact_shadow_${size}`;
    if (this.contactShadowCache.has(cacheKey)) {
      return this.contactShadowCache.get(cacheKey)!;
    }

    const { canvas, ctx } = this.createCanvas(size, size);
    const half = size * 0.5;

    const grad = ctx.createRadialGradient(half, half, 0, half, half, half);
    grad.addColorStop(0.0, 'rgba(0, 0, 0, 0.82)');
    grad.addColorStop(0.35, 'rgba(0, 0, 0, 0.65)');
    grad.addColorStop(0.70, 'rgba(0, 0, 0, 0.25)');
    grad.addColorStop(1.0, 'rgba(0, 0, 0, 0.0)');

    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, size, size);

    const tex = new THREE.CanvasTexture(canvas);
    tex.wrapS = THREE.ClampToEdgeWrapping;
    tex.wrapT = THREE.ClampToEdgeWrapping;
    this.contactShadowCache.set(cacheKey, tex);
    return tex;
  }

  /**
   * 30b. Streetlight Warm Radial Light Pool Decal Generator
   * Soft warm 2700K golden-amber radial pool (#FDE68A) for night road & sidewalk illumination.
   */
  private static streetlightPoolCache: Map<string, THREE.CanvasTexture> = new Map();

  public static getStreetlightPoolTexture(size: number = 256): THREE.CanvasTexture {
    const cacheKey = `streetlight_pool_${size}`;
    if (this.streetlightPoolCache.has(cacheKey)) {
      return this.streetlightPoolCache.get(cacheKey)!;
    }

    const { canvas, ctx } = this.createCanvas(size, size);
    const half = size * 0.5;

    if (typeof ctx.createImageData === 'function' && typeof ctx.putImageData === 'function') {
      const imgData = ctx.createImageData(size, size);
      const data = imgData.data;
      for (let y = 0; y < size; y++) {
        for (let x = 0; x < size; x++) {
          const dx = (x + 0.5 - half) / half;
          const dy = (y + 0.5 - half) / half;
          const r = Math.sqrt(dx * dx + dy * dy);
          let alpha = 0;
          if (r < 0.96) {
            // Smooth Gaussian falloff with zero square boundary clipping
            const gaussian = Math.exp(-4.2 * r * r);
            const t = THREE.MathUtils.clamp((0.96 - r) / 0.36, 0, 1);
            const smoothFade = t * t * (3 - 2 * t);
            alpha = gaussian * smoothFade;
          }
          const idx = (y * size + x) * 4;
          data[idx] = 255;
          data[idx + 1] = 230;
          data[idx + 2] = 160;
          data[idx + 3] = Math.round(alpha * 255);
        }
      }
      ctx.putImageData(imgData, 0, 0);
    } else {
      const grad = ctx.createRadialGradient(half, half, 0, half, half, half * 0.94);
      grad.addColorStop(0.0, 'rgba(255, 230, 160, 1.0)');
      grad.addColorStop(0.3, 'rgba(255, 230, 160, 0.55)');
      grad.addColorStop(0.65, 'rgba(255, 230, 160, 0.14)');
      grad.addColorStop(0.92, 'rgba(255, 230, 160, 0.01)');
      grad.addColorStop(1.0, 'rgba(255, 230, 160, 0.0)');
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, size, size);
    }

    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.wrapS = THREE.ClampToEdgeWrapping;
    tex.wrapT = THREE.ClampToEdgeWrapping;
    this.streetlightPoolCache.set(cacheKey, tex);
    return tex;
  }

  private static opticalHaloCache: Map<string, THREE.CanvasTexture> = new Map();

  public static getStreetlightHaloTexture(size: number = 128): THREE.CanvasTexture {
    const cacheKey = `streetlight_halo_${size}`;
    if (this.opticalHaloCache.has(cacheKey)) {
      return this.opticalHaloCache.get(cacheKey)!;
    }

    const { canvas, ctx } = this.createCanvas(size, size);
    const half = size * 0.5;
    if (typeof ctx.createImageData === 'function' && typeof ctx.putImageData === 'function') {
      const imgData = ctx.createImageData(size, size);
      const data = imgData.data;
      for (let y = 0; y < size; y++) {
        for (let x = 0; x < size; x++) {
          const dx = (x + 0.5 - half) / half;
          const dy = (y + 0.5 - half) / half;
          const r = Math.sqrt(dx * dx + dy * dy);
          let alpha = 0;
          if (r < 0.95) {
            const gaussian = Math.exp(-5.5 * r * r);
            const t = THREE.MathUtils.clamp((0.95 - r) / 0.35, 0, 1);
            alpha = gaussian * t * t * (3 - 2 * t);
          }
          const idx = (y * size + x) * 4;
          data[idx] = 255;
          data[idx + 1] = 228;
          data[idx + 2] = 165;
          data[idx + 3] = Math.round(alpha * 255);
        }
      }
      ctx.putImageData(imgData, 0, 0);
    } else {
      const grad = ctx.createRadialGradient(half, half, 0, half, half, half * 0.94);
      grad.addColorStop(0.0, 'rgba(255, 228, 165, 1.0)');
      grad.addColorStop(0.45, 'rgba(255, 228, 165, 0.30)');
      grad.addColorStop(1.0, 'rgba(255, 228, 165, 0.0)');
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, size, size);
    }

    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.wrapS = THREE.ClampToEdgeWrapping;
    tex.wrapT = THREE.ClampToEdgeWrapping;
    this.opticalHaloCache.set(cacheKey, tex);
    return tex;
  }

  private static leafAlphaMaskCache: Map<string, THREE.Texture> = new Map();

  /**
   * Generates a crisp luminance alpha mask (`#FFFFFF` = leaf blade, `#000000` = airy sky gap)
   * for botanical alpha-card tree foliage sprigs (`alphaTest: 0.45`).
   * Pairs with existing 1K CC0 PBR leaf albedo & normal maps so foliage shows both
   * authentic leaf surface texture AND perforated sunlit silhouettes.
   */
  public static getLeafClusterAlphaMask(size: number = 512): THREE.Texture {
    const safeSize = Math.max(64, Math.min(1024, Math.round(size)));
    const cacheKey = `leaf_cluster_alpha_mask_${safeSize}`;
    if (this.leafAlphaMaskCache.has(cacheKey)) {
      return this.leafAlphaMaskCache.get(cacheKey)!;
    }

    if (typeof document === 'undefined') {
      // Headless / Node / Vitest fallback: 8x8 RGBA luminance mask with opaque center & transparent corners
      const dim = 8;
      const buf = new Uint8Array(dim * dim * 4);
      for (let y = 0; y < dim; y++) {
        for (let x = 0; x < dim; x++) {
          const dx = (x + 0.5 - dim * 0.5) / (dim * 0.5);
          const dy = (y + 0.5 - dim * 0.5) / (dim * 0.5);
          const inside = dx * dx + dy * dy < 0.72;
          const v = inside ? 255 : 0;
          const idx = (y * dim + x) * 4;
          buf[idx] = v;
          buf[idx + 1] = v;
          buf[idx + 2] = v;
          buf[idx + 3] = 255;
        }
      }
      const dataTex = new THREE.DataTexture(buf, dim, dim, THREE.RGBAFormat);
      dataTex.colorSpace = THREE.NoColorSpace;
      dataTex.wrapS = THREE.ClampToEdgeWrapping;
      dataTex.wrapT = THREE.ClampToEdgeWrapping;
      dataTex.needsUpdate = true;
      dataTex.userData = { isLeafClusterAlphaMask: true };
      this.leafAlphaMaskCache.set(cacheKey, dataTex);
      return dataTex;
    }

    const { canvas, ctx } = this.createCanvas(safeSize, safeSize);
    ctx.fillStyle = '#000000';
    ctx.fillRect(0, 0, safeSize, safeSize);

    const cx = safeSize * 0.5;
    const cy = safeSize * 0.5;
    const rand = (n: number): number => {
      const s = Math.sin(n * 127.1 + 311.7) * 43758.5453123;
      return s - Math.floor(s);
    };

    const drawLeaf = (lx: number, ly: number, angle: number, len: number, wid: number, shade: number) => {
      ctx.save();
      ctx.translate(lx, ly);
      ctx.rotate(angle);
      const lum = Math.round(THREE.MathUtils.clamp(shade, 0, 255));
      ctx.fillStyle = `rgb(${lum},${lum},${lum})`;
      ctx.beginPath();
      ctx.moveTo(0, -len * 0.5);
      ctx.quadraticCurveTo(wid * 0.85, -len * 0.12, 0, len * 0.5);
      ctx.quadraticCurveTo(-wid * 0.85, -len * 0.12, 0, -len * 0.5);
      ctx.closePath();
      ctx.fill();
      ctx.restore();
    };

    // Draw finely layered botanical tropical leaf sprigs strictly inside [0.08..0.92] safe margin (zero boxy borders)
    const sprigCount = 12;
    for (let s = 0; s < sprigCount; s++) {
      const baseAngle = (s / sprigCount) * Math.PI * 2 + (rand(s * 17 + 1) - 0.5) * 0.28;
      const reach = safeSize * (0.20 + rand(s * 23 + 3) * 0.16);
      const leafCount = 9;
      for (let i = 0; i < leafCount; i++) {
        const f = i / (leafCount - 1);
        const side = i % 2 === 0 ? 1 : -1;
        const dist = reach * (0.20 + f * 0.88);
        const perp = (i === leafCount - 1 ? 0 : side * safeSize * (0.048 * (1 - f * 0.45)));
        const lx = cx + Math.cos(baseAngle) * dist - Math.sin(baseAngle) * perp;
        const ly = cy + Math.sin(baseAngle) * dist + Math.cos(baseAngle) * perp;
        const leafAngle = baseAngle + Math.PI * 0.5 + (i === leafCount - 1 ? 0 : side * (0.58 + rand(s * 31 + i) * 0.26));
        const len = safeSize * (0.095 + rand(s * 41 + i * 7) * 0.055) * (1.0 - f * 0.22);
        const wid = len * (0.44 + rand(s * 53 + i * 3) * 0.14);
        drawLeaf(lx, ly, leafAngle, len, wid, 255);
      }
    }

    // Lush inner leaf cluster fill with delicate airy gaps (never a solid circle or square)
    for (let i = 0; i < 22; i++) {
      const a = (i / 22) * Math.PI * 2 + rand(i * 19) * 0.35;
      const r = safeSize * (0.03 + rand(i * 29) * 0.13);
      drawLeaf(
        cx + Math.cos(a) * r,
        cy + Math.sin(a) * r,
        a + Math.PI * 0.5 + (rand(i * 43) - 0.5) * 0.6,
        safeSize * 0.12,
        safeSize * 0.062,
        255
      );
    }

    // Circular safety vignette fade near borders so zero pixel ever clips straight against quad edges
    ctx.globalCompositeOperation = 'destination-in';
    const edgeMask = ctx.createRadialGradient(cx, cy, safeSize * 0.34, cx, cy, safeSize * 0.47);
    edgeMask.addColorStop(0.0, 'rgba(255,255,255,1)');
    edgeMask.addColorStop(0.82, 'rgba(255,255,255,1)');
    edgeMask.addColorStop(1.0, 'rgba(255,255,255,0)');
    ctx.fillStyle = edgeMask;
    ctx.fillRect(0, 0, safeSize, safeSize);
    ctx.globalCompositeOperation = 'source-over';

    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.NoColorSpace;
    tex.wrapS = THREE.ClampToEdgeWrapping;
    tex.wrapT = THREE.ClampToEdgeWrapping;
    tex.anisotropy = 16;
    tex.generateMipmaps = true;
    tex.minFilter = THREE.LinearMipmapLinearFilter;
    tex.magFilter = THREE.LinearFilter;
    tex.needsUpdate = true;
    tex.userData = { isLeafClusterAlphaMask: true };
    this.leafAlphaMaskCache.set(cacheKey, tex);
    return tex;
  }

  /**
   * Generates a slender lanceolate drooping bamboo leaf-spray alpha mask (zero boxy corners).
   */
  public static getBambooLeafAlphaMask(size: number = 512): THREE.Texture {
    const safeSize = Math.max(64, Math.min(1024, Math.round(size)));
    const cacheKey = `bamboo_leaf_alpha_mask_${safeSize}`;
    if (this.leafAlphaMaskCache.has(cacheKey)) {
      return this.leafAlphaMaskCache.get(cacheKey)!;
    }

    if (typeof document === 'undefined') {
      return this.getLeafClusterAlphaMask(safeSize);
    }

    const { canvas, ctx } = this.createCanvas(safeSize, safeSize);
    ctx.fillStyle = '#000000';
    ctx.fillRect(0, 0, safeSize, safeSize);

    const cx = safeSize * 0.5;
    const cy = safeSize * 0.46;
    const drawLanceLeaf = (x: number, y: number, ang: number, len: number, wid: number) => {
      ctx.save();
      ctx.translate(x, y);
      ctx.rotate(ang);
      ctx.fillStyle = '#ffffff';
      ctx.beginPath();
      ctx.moveTo(0, 0);
      ctx.quadraticCurveTo(wid * 0.55, len * 0.32, 0, len);
      ctx.quadraticCurveTo(-wid * 0.55, len * 0.32, 0, 0);
      ctx.closePath();
      ctx.fill();
      ctx.restore();
    };

    // Fan of slender drooping lanceolate bamboo blades radiating from twig cluster
    const blades: Array<[number, number, number, number, number]> = [
      [0, -0.06, -1.35, 0.34, 0.055],
      [0, -0.04, -0.95, 0.39, 0.060],
      [0, -0.02, -0.58, 0.42, 0.062],
      [0, 0.00, -0.24, 0.43, 0.064],
      [0, 0.00, 0.12, 0.44, 0.064],
      [0, -0.02, 0.48, 0.41, 0.062],
      [0, -0.04, 0.88, 0.38, 0.058],
      [0, -0.06, 1.28, 0.34, 0.055],
      [-0.08, -0.10, -2.05, 0.28, 0.050],
      [0.08, -0.10, 2.00, 0.28, 0.050],
      [-0.04, -0.12, -2.65, 0.24, 0.048],
      [0.04, -0.12, 2.60, 0.24, 0.048],
      [0.0, -0.14, Math.PI, 0.24, 0.050],
    ];
    for (const [ox, oy, ang, len, wid] of blades) {
      drawLanceLeaf(cx + ox * safeSize, cy + oy * safeSize, ang, len * safeSize, wid * safeSize);
    }

    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.NoColorSpace;
    tex.wrapS = THREE.ClampToEdgeWrapping;
    tex.wrapT = THREE.ClampToEdgeWrapping;
    tex.anisotropy = 16;
    tex.generateMipmaps = true;
    tex.minFilter = THREE.LinearMipmapLinearFilter;
    tex.magFilter = THREE.LinearFilter;
    tex.needsUpdate = true;
    tex.userData = { isLeafClusterAlphaMask: true };
    this.leafAlphaMaskCache.set(cacheKey, tex);
    return tex;
  }

  private static interiorWindowDepthCache: Map<string, THREE.Texture> = new Map();

  /**
   * Generates a subtle editorial architectural interior depth emissive map
   * (warm ceiling cove glow, soft sheer curtains on edges, delicate blind rhythm)
   * so night windows feel inhabited rather than flat solid yellow rectangles.
   */
  public static getInteriorWindowDepthTexture(
    tone: '2700k' | '3000k' = '2700k',
    size: number = 256
  ): THREE.Texture {
    const safeSize = Math.max(64, Math.min(512, Math.round(size)));
    const cacheKey = `interior_window_depth_${tone}_${safeSize}`;
    if (this.interiorWindowDepthCache.has(cacheKey)) {
      return this.interiorWindowDepthCache.get(cacheKey)!;
    }

    if (typeof document === 'undefined') {
      const dim = 4;
      const buf = new Uint8Array(dim * dim * 4);
      const r = 255;
      const g = tone === '2700k' ? 214 : 234;
      const b = tone === '2700k' ? 148 : 192;
      for (let i = 0; i < dim * dim; i++) {
        buf[i * 4] = r;
        buf[i * 4 + 1] = g;
        buf[i * 4 + 2] = b;
        buf[i * 4 + 3] = 255;
      }
      const dataTex = new THREE.DataTexture(buf, dim, dim, THREE.RGBAFormat);
      dataTex.colorSpace = THREE.SRGBColorSpace;
      dataTex.wrapS = THREE.RepeatWrapping;
      dataTex.wrapT = THREE.RepeatWrapping;
      dataTex.needsUpdate = true;
      dataTex.userData = { isInteriorWindowDepth: true, tone };
      this.interiorWindowDepthCache.set(cacheKey, dataTex);
      return dataTex;
    }

    const { canvas, ctx } = this.createCanvas(safeSize, safeSize);
    // Vertical warm room gradient: bright ceiling cove -> softer floor shadow
    const bg = ctx.createLinearGradient(0, 0, 0, safeSize);
    if (tone === '2700k') {
      bg.addColorStop(0.0, '#FFF1CC');
      bg.addColorStop(0.28, '#FFD28E');
      bg.addColorStop(0.68, '#B8844A');
      bg.addColorStop(1.0, '#4A3525');
    } else {
      bg.addColorStop(0.0, '#FFF8E4');
      bg.addColorStop(0.32, '#FFE8B8');
      bg.addColorStop(0.72, '#B6A07E');
      bg.addColorStop(1.0, '#47423B');
    }
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, safeSize, safeSize);

    // Subtle interior horizontal blind / shelf depth bands
    ctx.fillStyle = 'rgba(28, 22, 18, 0.16)';
    for (let y = Math.round(safeSize * 0.12); y < safeSize * 0.42; y += Math.round(safeSize * 0.055)) {
      ctx.fillRect(0, y, safeSize, Math.max(2, Math.round(safeSize * 0.014)));
    }

    // Soft sheer curtain drapes framing left & right edges
    const leftGrad = ctx.createLinearGradient(0, 0, safeSize * 0.24, 0);
    leftGrad.addColorStop(0.0, 'rgba(30, 26, 22, 0.56)');
    leftGrad.addColorStop(0.55, 'rgba(38, 32, 26, 0.24)');
    leftGrad.addColorStop(1.0, 'rgba(38, 32, 26, 0.0)');
    ctx.fillStyle = leftGrad;
    ctx.fillRect(0, 0, safeSize * 0.24, safeSize);

    const rightGrad = ctx.createLinearGradient(safeSize, 0, safeSize * 0.76, 0);
    rightGrad.addColorStop(0.0, 'rgba(30, 26, 22, 0.56)');
    rightGrad.addColorStop(0.55, 'rgba(38, 32, 26, 0.24)');
    rightGrad.addColorStop(1.0, 'rgba(38, 32, 26, 0.0)');
    ctx.fillStyle = rightGrad;
    ctx.fillRect(safeSize * 0.76, 0, safeSize * 0.24, safeSize);

    // Subtle vertical curtain pleats
    ctx.fillStyle = 'rgba(20, 16, 14, 0.12)';
    for (const px of [0.05, 0.11, 0.17, 0.83, 0.89, 0.95]) {
      ctx.fillRect(safeSize * px, 0, safeSize * 0.025, safeSize);
    }

    // Subtle soft pendant / ceiling light bloom near upper center
    const lamp = ctx.createRadialGradient(
      safeSize * 0.5,
      safeSize * 0.26,
      safeSize * 0.02,
      safeSize * 0.5,
      safeSize * 0.26,
      safeSize * 0.34
    );
    lamp.addColorStop(0.0, 'rgba(255, 250, 232, 0.45)');
    lamp.addColorStop(1.0, 'rgba(255, 230, 175, 0.0)');
    ctx.fillStyle = lamp;
    ctx.fillRect(0, 0, safeSize, safeSize);

    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    tex.needsUpdate = true;
    tex.userData = { isInteriorWindowDepth: true, tone };
    this.interiorWindowDepthCache.set(cacheKey, tex);
    return tex;
  }

  private static streetlightConeCache: Map<string, THREE.CanvasTexture> = new Map();

  public static getStreetlightConeTexture(width: number = 128, height: number = 256): THREE.CanvasTexture {
    const cacheKey = `streetlight_cone_${width}x${height}`;
    if (this.streetlightConeCache.has(cacheKey)) {
      return this.streetlightConeCache.get(cacheKey)!;
    }

    const { canvas, ctx } = this.createCanvas(width, height);
    ctx.clearRect(0, 0, width, height);

    // ConeGeometry maps v=1 (canvas top y=0) to apex under lantern and v=0 (canvas bottom y=height) to lower skirt.
    // Smoothly peak just beneath the bulb and feather out to zero before reaching the skirt so no hard triangle edge appears.
    const vGrad = ctx.createLinearGradient(0, 0, 0, height);
    vGrad.addColorStop(0.0, 'rgba(255, 224, 153, 0.0)');
    vGrad.addColorStop(0.08, 'rgba(255, 224, 153, 0.85)');
    vGrad.addColorStop(0.28, 'rgba(255, 224, 153, 0.48)');
    vGrad.addColorStop(0.55, 'rgba(255, 224, 153, 0.16)');
    vGrad.addColorStop(0.82, 'rgba(255, 224, 153, 0.03)');
    vGrad.addColorStop(1.0, 'rgba(255, 224, 153, 0.0)');

    ctx.fillStyle = vGrad;
    ctx.fillRect(0, 0, width, height);

    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.ClampToEdgeWrapping;
    this.streetlightConeCache.set(cacheKey, tex);
    return tex;
  }

  /**
   * 26. Storefront Commercial Signage Banner Generator
   * Generates high-contrast Indonesian generic storefront signs with warm architectural signage tones (no neon cyan).
   */
  private static signboardCache: Map<string, THREE.CanvasTexture> = new Map();

  public static getStoreSignboardTexture(indexOrSeed: number = 0, width: number = 1024, height: number = 224): THREE.CanvasTexture {
    const BUSINESS_NAMES = [
      { title: 'TOKO BERKAH', sub: 'Sembako & Kebutuhan Pokok', bgTop: '#231f1d', bgBot: '#171412', text: '#fef3c7', subText: '#fde68a', border: '#d97706' },
      { title: 'WARUNG SEDAP', sub: 'Masakan Khas & Minuman Segar', bgTop: '#6b2410', bgBot: '#4a180a', text: '#fff7ed', subText: '#fed7aa', border: '#ea580c' },
      { title: 'APOTEK SEHAT', sub: 'Resep Dokter & Obat 24 Jam', bgTop: '#1e293b', bgBot: '#0f172a', text: '#fef9c3', subText: '#e2e8f0', border: '#f59e0b' },
      { title: 'KAFE SUDUT', sub: 'Kopi Nusantara & Roti Bakar', bgTop: '#2c221b', bgBot: '#1c1510', text: '#fef08a', subText: '#fed7aa', border: '#b45309' },
      { title: 'BENGKEL MOTOR', sub: 'Servis Injeksi & Sparepart', bgTop: '#1e293b', bgBot: '#111827', text: '#ffedd5', subText: '#cbd5e1', border: '#d97706' },
      { title: 'TOKO ELEKTRONIK', sub: 'Peralatan Listrik & Rumah', bgTop: '#292524', bgBot: '#1c1917', text: '#fef08a', subText: '#e7e5e4', border: '#d97706' },
      { title: 'KANTOR NOTARIS', sub: 'Pejabat Pembuat Akta Tanah', bgTop: '#172554', bgBot: '#0f172a', text: '#fef3c7', subText: '#dbeafe', border: '#d97706' },
      { title: 'LAUNDRY KILAT', sub: 'Cuci Bersih & Setrika Uap', bgTop: '#27272a', bgBot: '#18181b', text: '#fffbeb', subText: '#fde68a', border: '#f59e0b' }
    ];

    const idx = Math.abs(Math.floor(indexOrSeed)) % BUSINESS_NAMES.length;
    const item = BUSINESS_NAMES[idx];
    const cacheKey = `sign_${idx}_${width}x${height}`;

    if (this.signboardCache.has(cacheKey)) {
      return this.signboardCache.get(cacheKey)!;
    }

    const { canvas, ctx } = this.createCanvas(width, height);

    // Rich matte architectural fascia background with subtle vertical depth
    const grad = ctx.createLinearGradient(0, 0, 0, height);
    grad.addColorStop(0, item.bgTop);
    grad.addColorStop(1, item.bgBot);
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, width, height);

    // Crisp architectural perimeter trim frame (scaled to canvas height)
    const padOuter = Math.max(6, Math.round(height * 0.048));
    const padInner = Math.max(12, Math.round(height * 0.095));
    ctx.strokeStyle = item.border;
    ctx.lineWidth = Math.max(4, Math.round(height * 0.036));
    ctx.strokeRect(padOuter, padOuter, width - padOuter * 2, height - padOuter * 2);

    ctx.strokeStyle = 'rgba(255, 255, 255, 0.24)';
    ctx.lineWidth = Math.max(2, Math.round(height * 0.012));
    ctx.strokeRect(padInner, padInner, width - padInner * 2, height - padInner * 2);

    // High-contrast razor-sharp typography (aspect-calibrated so wide fascia signs never stretch letters)
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';

    const titlePx = Math.max(28, Math.round(height * 0.36));
    const subPx = Math.max(14, Math.round(height * 0.145));

    ctx.save();
    ctx.shadowColor = 'rgba(0, 0, 0, 0.55)';
    ctx.shadowBlur = Math.max(2, Math.round(height * 0.025));
    ctx.shadowOffsetY = Math.max(1, Math.round(height * 0.015));

    // Main Title
    ctx.fillStyle = item.text;
    ctx.font = `800 ${titlePx}px "Plus Jakarta Sans", sans-serif`;
    ctx.fillText(item.title, width * 0.5, height * 0.41, width * 0.88);

    // Subtitle
    ctx.fillStyle = item.subText;
    ctx.font = `600 ${subPx}px "Plus Jakarta Sans", sans-serif`;
    ctx.fillText(item.sub, width * 0.5, height * 0.74, width * 0.86);
    ctx.restore();

    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.wrapS = THREE.ClampToEdgeWrapping;
    tex.wrapT = THREE.ClampToEdgeWrapping;
    tex.generateMipmaps = true;
    tex.minFilter = THREE.LinearMipmapLinearFilter;
    tex.magFilter = THREE.LinearFilter;
    tex.anisotropy = 16;
    tex.needsUpdate = true;

    this.signboardCache.set(cacheKey, tex);
    return tex;
  }

  private static impostorFacadeCache: Map<string, THREE.CanvasTexture> = new Map();

  /**
   * Generates a baked architectural facade texture for LOD2 massing shells (> 250m).
   * Encodes realistic horizontal floor spandrels, window openings, sill accents,
   * and subtle glass reflections into a lightweight 512x512 texture.
   */
  public static getBakedFacadeImpostorTexture(
    wallColor: string = '#f1f5f9',
    windowStyle: string = 'punched',
    size: number = 512
  ): THREE.CanvasTexture {
    const cacheKey = `impostor_${wallColor}_${windowStyle}_${size}`;
    if (this.impostorFacadeCache.has(cacheKey)) {
      return this.impostorFacadeCache.get(cacheKey)!;
    }

    const { canvas, ctx } = this.createCanvas(size, size);

    // 1. Base Wall Background
    ctx.fillStyle = wallColor;
    ctx.fillRect(0, 0, size, size);

    // Subtle noise texture overlay
    ctx.fillStyle = 'rgba(0, 0, 0, 0.03)';
    for (let i = 0; i < 2000; i++) {
      const rx = Math.random() * size;
      const ry = Math.random() * size;
      ctx.fillRect(rx, ry, 2, 2);
    }

    // 2. Floor divisions (4 virtual floors)
    const floorCount = 4;
    const floorH = size / floorCount;

    for (let fl = 0; fl < floorCount; fl++) {
      const y0 = fl * floorH;

      // Spandrel floor belt line at floor bottom
      ctx.fillStyle = 'rgba(0, 0, 0, 0.15)';
      ctx.fillRect(0, y0 + floorH - 6, size, 6);

      // Floor plinth/lintel line
      ctx.fillStyle = 'rgba(255, 255, 255, 0.20)';
      ctx.fillRect(0, y0, size, 3);

      if (windowStyle === 'curtain') {
        // Continuous curtain wall glass band
        const glassY = y0 + 12;
        const glassH = floorH - 24;
        const grad = ctx.createLinearGradient(0, glassY, 0, glassY + glassH);
        grad.addColorStop(0, '#1e293b');
        grad.addColorStop(0.5, '#0f172a');
        grad.addColorStop(1, '#334155');
        ctx.fillStyle = grad;
        ctx.fillRect(8, glassY, size - 16, glassH);

        // Vertical mullions
        const mullionCount = 8;
        const mw = (size - 16) / mullionCount;
        ctx.fillStyle = 'rgba(255, 255, 255, 0.25)';
        for (let m = 0; m <= mullionCount; m++) {
          ctx.fillRect(8 + m * mw - 1, glassY, 2, glassH);
        }
      } else {
        // Punched / Ribbon windows: 4 windows per floor
        const winCols = 4;
        const colW = size / winCols;
        const winW = colW * 0.62;
        const winH = floorH * 0.58;
        const winY = y0 + (floorH - winH) * 0.45;

        for (let col = 0; col < winCols; col++) {
          const winX = col * colW + (colW - winW) * 0.5;

          // Window sill shadow
          ctx.fillStyle = 'rgba(0, 0, 0, 0.35)';
          ctx.fillRect(winX - 2, winY + winH, winW + 4, 3);

          // Window frame
          ctx.fillStyle = '#1e293b';
          ctx.fillRect(winX - 2, winY - 2, winW + 4, winH + 4);

          // Glass pane gradient
          const glassGrad = ctx.createLinearGradient(winX, winY, winX, winY + winH);
          glassGrad.addColorStop(0, '#1e293b');
          glassGrad.addColorStop(0.6, '#0f172a');
          glassGrad.addColorStop(1, '#1e293b');
          ctx.fillStyle = glassGrad;
          ctx.fillRect(winX, winY, winW, winH);

          // Subtle diagonal sky reflection
          ctx.fillStyle = 'rgba(219, 234, 254, 0.15)';
          ctx.beginPath();
          ctx.moveTo(winX, winY);
          ctx.lineTo(winX + winW * 0.5, winY);
          ctx.lineTo(winX, winY + winH * 0.8);
          ctx.closePath();
          ctx.fill();

          // Mullion divider
          ctx.fillStyle = 'rgba(255, 255, 255, 0.3)';
          ctx.fillRect(winX + winW * 0.5 - 1, winY, 2, winH);
        }
      }
    }

    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    tex.needsUpdate = true;

    this.impostorFacadeCache.set(cacheKey, tex);
    return tex;
  }

  private static impostorFacadeEmissiveCache: Map<string, THREE.CanvasTexture> = new Map();

  /**
   * Procedural Emissive Map for Baked Facade Impostor.
   * At night, ~40% of windows randomly glow warm incandescent amber/white (#fff1d6),
   * while the rest remain pitch black (#000000).
   */
  public static getBakedFacadeImpostorEmissiveTexture(
    windowStyle: string = 'punched',
    size: number = 512
  ): THREE.CanvasTexture {
    const cacheKey = `impostor_emissive_${windowStyle}_${size}`;
    if (this.impostorFacadeEmissiveCache.has(cacheKey)) {
      return this.impostorFacadeEmissiveCache.get(cacheKey)!;
    }

    const { canvas, ctx } = this.createCanvas(size, size);
    // Base is pitch black
    ctx.fillStyle = '#000000';
    ctx.fillRect(0, 0, size, size);

    const floorCount = 4;
    const floorH = size / floorCount;

    for (let fl = 0; fl < floorCount; fl++) {
      const y0 = fl * floorH;

      if (windowStyle === 'curtain') {
        const glassY = y0 + 12;
        const glassH = floorH - 24;
        const mullionCount = 8;
        const mw = (size - 16) / mullionCount;
        for (let m = 0; m < mullionCount; m++) {
          // ~40% of panels lit
          const isLit = ((fl * 7 + m * 13) % 10) < 4;
          if (isLit) {
            ctx.fillStyle = '#fef08a';
            ctx.fillRect(8 + m * mw + 1, glassY + 2, mw - 2, glassH - 4);
          }
        }
      } else {
        const winCols = 4;
        const colW = size / winCols;
        const winW = colW * 0.62;
        const winH = floorH * 0.58;
        const winY = y0 + (floorH - winH) * 0.45;

        for (let col = 0; col < winCols; col++) {
          const winX = col * colW + (colW - winW) * 0.5;
          // ~45% of punched windows lit
          const isLit = ((fl * 5 + col * 11) % 9) < 4;
          if (isLit) {
            ctx.fillStyle = '#fef08a';
            ctx.fillRect(winX + 2, winY + 2, winW - 4, winH - 4);
          }
        }
      }
    }

    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    tex.needsUpdate = true;

    this.impostorFacadeEmissiveCache.set(cacheKey, tex);
    return tex;
  }

  // =========================================================================
  // BACKWARD-COMPATIBLE TEXTURE GETTERS (Cached CanvasTextures)
  // =========================================================================

  public static getGrassTexture(size: number = 1024): THREE.CanvasTexture {
    return this.getGrassPackage(size).albedo;
  }

  public static getAsphaltTexture(size: number = 1024): THREE.CanvasTexture {
    return this.getAsphaltPackage(size).albedo;
  }

  public static getAsphaltNormalTexture(size: number = 1024): THREE.CanvasTexture {
    return this.getAsphaltPackage(size).normal;
  }

  public static getAsphaltRoughnessTexture(size: number = 1024): THREE.CanvasTexture {
    return this.getAsphaltPackage(size).roughness;
  }

  public static getPavingTexture(size: number = 1024): THREE.CanvasTexture {
    return this.getPavingPackage(size).albedo;
  }

  public static getRoofTileTexture(size: number = 1024): THREE.CanvasTexture {
    return this.getTerracottaPackage(size).albedo;
  }

  public static getBrickTexture(size: number = 1024): THREE.CanvasTexture {
    return this.getBrickPackage(size).albedo;
  }

  public static getWoodTexture(size: number = 1024): THREE.CanvasTexture {
    return this.getTeakWoodPackage(size).albedo;
  }

  public static getPlasterTexture(size: number = 1024, baseColor: string = '#f8fafc'): THREE.CanvasTexture {
    return this.getPlasterPackage(size, baseColor).albedo;
  }

  public static getModernWoodSlatTexture(size: number = 1024): THREE.CanvasTexture {
    return this.getTeakWoodPackage(size).albedo;
  }

  public static getBoardFormedConcreteTexture(size: number = 512): THREE.CanvasTexture {
    return this.getBoardFormedConcretePackage(size).albedo;
  }

  public static getDarkZincRoofTexture(size: number = 512): THREE.CanvasTexture {
    return this.getDarkZincRoofPackage(size).albedo;
  }

  public static getStonePlinthTexture(size: number = 1024): THREE.CanvasTexture {
    return this.getStoneCandiPackage(size).albedo;
  }

  public static getTactilePavingTexture(size: number = 512): THREE.CanvasTexture {
    return this.getTactilePavingPackage(size).albedo;
  }

  /**
   * Tropical Foliage Texture for Architectural Planter Boxes
   */
  public static getFoliageTexture(size: number = 256): THREE.CanvasTexture {
    const key = `foliage_${size}`;
    if (this.cache.has(key)) return this.cache.get(key) as THREE.CanvasTexture;

    const { canvas, ctx } = this.createCanvas(size, size);
    ctx.fillStyle = '#2d4d23';
    ctx.fillRect(0, 0, size, size);

    // Subtle shaded undergrowth mottling
    let seed = 1337;
    const rand = () => {
      seed = (seed * 16807) % 2147483647;
      return (seed - 1) / 2147483646;
    };
    for (let i = 0; i < 65; i++) {
      const cx = rand() * size;
      const cy = rand() * size;
      const r = 10 + rand() * 18;
      ctx.fillStyle = rand() > 0.5 ? 'rgba(22, 46, 18, 0.28)' : 'rgba(72, 112, 46, 0.22)';
      ctx.beginPath();
      ctx.arc(cx, cy, r, 0, Math.PI * 2);
      ctx.fill();
    }

    // 800 fine multi-layered botanical leaves (seamless wrap across tile edges)
    for (let i = 0; i < 800; i++) {
      const cx = rand() * size;
      const cy = rand() * size;
      const rx = 4 + rand() * 5;
      const ry = 2 + rand() * 2.5;
      const angle = rand() * Math.PI;
      const hue = 86 + rand() * 34;
      const sat = 30 + rand() * 24;
      const light = 22 + rand() * 24;
      ctx.fillStyle = `hsl(${hue}, ${sat}%, ${light}%)`;
      for (const ox of [-size, 0, size]) {
        if (cx + ox < -12 || cx + ox > size + 12) continue;
        for (const oy of [-size, 0, size]) {
          if (cy + oy < -12 || cy + oy > size + 12) continue;
          ctx.beginPath();
          ctx.ellipse(cx + ox, cy + oy, rx, ry, angle, 0, Math.PI * 2);
          ctx.fill();
        }
      }
    }

    const texture = new THREE.CanvasTexture(canvas);
    texture.wrapS = THREE.RepeatWrapping;
    texture.wrapT = THREE.RepeatWrapping;
    texture.colorSpace = THREE.SRGBColorSpace;
    this.cache.set(key, texture);
    return texture;
  }

  /**
   * Procedural Clean White Stencil Road Text "MALIOBORO"
   */
  public static getMalioboroRoadMarkingTexture(): THREE.CanvasTexture {
    return this.getRoadSurfaceNameTexture('JL. MALIOBORO');
  }

  private static roadNameCache: Map<string, THREE.CanvasTexture> = new Map();

  /**
   * Procedural Road Surface Stencil Text for Indonesian Street Names
   * (e.g. "JL. MALIOBORO", "JL. MANGKUBUMI", "JL. KALIURANG")
   * Complies with the 2-font rule: strictly uses 'Plus Jakarta Sans'.
   */
  public static getRoadSurfaceNameTexture(name: string): THREE.CanvasTexture {
    const formatted = (name || 'JL. KOTA').toUpperCase().trim();
    const cacheKey = `road_text_${formatted}`;
    if (this.roadNameCache.has(cacheKey)) {
      return this.roadNameCache.get(cacheKey)!;
    }

    const width = Math.max(1024, Math.min(2048, Math.round((formatted.length * 82) / 128) * 128));
    const height = 256;
    const { canvas, ctx } = this.createCanvas(width, height);
    ctx.clearRect(0, 0, width, height);

    // Subtle edge guide lines / road stencil box
    ctx.strokeStyle = 'rgba(248, 250, 252, 0.52)';
    ctx.lineWidth = 7;
    ctx.setLineDash([36, 24]);
    ctx.strokeRect(20, 18, width - 40, height - 36);
    ctx.setLineDash([]);

    // High-DPI Stencil text in Plus Jakarta Sans
    ctx.fillStyle = '#f8fafc';
    ctx.font = '800 94px "Plus Jakarta Sans", sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.letterSpacing = '10px';
    ctx.fillText(formatted, width * 0.5, height * 0.5 + 3, width - 96);

    const texture = new THREE.CanvasTexture(canvas);
    texture.colorSpace = THREE.SRGBColorSpace;
    texture.wrapS = THREE.ClampToEdgeWrapping;
    texture.wrapT = THREE.ClampToEdgeWrapping;
    texture.generateMipmaps = true;
    texture.minFilter = THREE.LinearMipmapLinearFilter;
    texture.magFilter = THREE.LinearFilter;
    texture.anisotropy = 16;
    texture.needsUpdate = true;
    this.roadNameCache.set(cacheKey, texture);
    return texture;
  }

  private static thumbnailDataUrlCache: Map<string, string> = new Map();

  /**
   * Procedural 2D Architectural Atmosphere Thumbnail Generator for Dock Visual Cards
   */
  public static getPresetCardThumbnail(preset: 'joglo' | 'cafe' | 'noodle' | 'garden'): string {
    if (this.thumbnailDataUrlCache.has(preset)) {
      return this.thumbnailDataUrlCache.get(preset)!;
    }

    const { canvas, ctx } = this.createCanvas(280, 160);
    const w = 280;
    const h = 160;

    if (preset === 'joglo') {
      // Golden Hour Twilight Sky
      const skyGrad = ctx.createLinearGradient(0, 0, 0, h);
      skyGrad.addColorStop(0, '#1e1b4b');
      skyGrad.addColorStop(0.4, '#c2410c');
      skyGrad.addColorStop(0.7, '#f59e0b');
      skyGrad.addColorStop(1, '#fde68a');
      ctx.fillStyle = skyGrad;
      ctx.fillRect(0, 0, w, h);

      // Sun glow
      const sunGrad = ctx.createRadialGradient(210, 85, 2, 210, 85, 45);
      sunGrad.addColorStop(0, 'rgba(255, 255, 255, 0.9)');
      sunGrad.addColorStop(0.3, 'rgba(253, 224, 71, 0.6)');
      sunGrad.addColorStop(1, 'rgba(245, 158, 11, 0)');
      ctx.fillStyle = sunGrad;
      ctx.beginPath();
      ctx.arc(210, 85, 45, 0, Math.PI * 2);
      ctx.fill();

      // Stone Courtyard Ground
      ctx.fillStyle = '#1e293b';
      ctx.fillRect(0, 125, w, 35);
      ctx.fillStyle = '#334155';
      ctx.fillRect(40, 120, 200, 6);

      // Joglo Roof Silhouette
      ctx.fillStyle = '#78350f';
      ctx.beginPath();
      // Lower roof tumpang
      ctx.moveTo(35, 95);
      ctx.lineTo(85, 75);
      ctx.lineTo(195, 75);
      ctx.lineTo(245, 95);
      ctx.lineTo(240, 100);
      ctx.lineTo(40, 100);
      ctx.closePath();
      ctx.fill();

      // Upper Brunjung roof
      ctx.fillStyle = '#9a3412';
      ctx.beginPath();
      ctx.moveTo(80, 75);
      ctx.lineTo(125, 38);
      ctx.lineTo(155, 38);
      ctx.lineTo(200, 75);
      ctx.closePath();
      ctx.fill();

      // Ridge cap
      ctx.fillStyle = '#fef08a';
      ctx.fillRect(123, 36, 34, 3);

      // Pillars & Warm Uplight
      ctx.fillStyle = '#451a03';
      const pillars = [65, 105, 175, 215];
      pillars.forEach((px) => {
        ctx.fillRect(px - 3, 100, 6, 22);

        // Warm uplight flare
        const upGrad = ctx.createRadialGradient(px, 122, 1, px, 122, 12);
        upGrad.addColorStop(0, 'rgba(254, 240, 138, 0.9)');
        upGrad.addColorStop(1, 'rgba(254, 240, 138, 0)');
        ctx.fillStyle = upGrad;
        ctx.beginPath();
        ctx.arc(px, 122, 12, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = '#451a03';
      });
    } else if (preset === 'cafe') {
      // Modern Dusk Twilight
      const skyGrad = ctx.createLinearGradient(0, 0, 0, h);
      skyGrad.addColorStop(0, '#090d16');
      skyGrad.addColorStop(0.7, '#1e293b');
      skyGrad.addColorStop(1, '#334155');
      ctx.fillStyle = skyGrad;
      ctx.fillRect(0, 0, w, h);

      // Ground
      ctx.fillStyle = '#0f172a';
      ctx.fillRect(0, 128, w, 32);

      // Warm Interior Glow behind glass
      const glowGrad = ctx.createRadialGradient(140, 95, 5, 140, 95, 70);
      glowGrad.addColorStop(0, 'rgba(254, 240, 138, 0.95)');
      glowGrad.addColorStop(0.5, 'rgba(251, 191, 36, 0.45)');
      glowGrad.addColorStop(1, 'rgba(245, 158, 11, 0)');
      ctx.fillStyle = glowGrad;
      ctx.fillRect(45, 60, 190, 68);

      // Modern Cantilever Black Canopy
      ctx.fillStyle = '#020617';
      ctx.fillRect(35, 52, 210, 10);

      // Vertical Timber Louvers
      ctx.fillStyle = 'rgba(180, 83, 9, 0.85)';
      for (let lx = 50; lx < 95; lx += 6) {
        ctx.fillRect(lx, 62, 3, 66);
      }

      // Barista Counter & Pendant Lamps
      ctx.fillStyle = '#78350f';
      ctx.fillRect(110, 105, 80, 23);

      // Pendant lights
      [125, 150, 175].forEach((lx) => {
        ctx.strokeStyle = '#64748b';
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(lx, 62);
        ctx.lineTo(lx, 78);
        ctx.stroke();

        ctx.fillStyle = '#ffffff';
        ctx.beginPath();
        ctx.arc(lx, 80, 3, 0, Math.PI * 2);
        ctx.fill();
      });

      // Neon Sign "KOPI & RASA"
      ctx.fillStyle = '#38bdf8';
      ctx.font = 'bold 10px Inter, sans-serif';
      ctx.fillText('KOPI & RASA', 115, 48);
    } else if (preset === 'noodle') {
      // Industrial Twilight
      const skyGrad = ctx.createLinearGradient(0, 0, 0, h);
      skyGrad.addColorStop(0, '#09090b');
      skyGrad.addColorStop(0.6, '#18181b');
      skyGrad.addColorStop(1, '#27272a');
      ctx.fillStyle = skyGrad;
      ctx.fillRect(0, 0, w, h);

      // Ground
      ctx.fillStyle = '#09090b';
      ctx.fillRect(0, 132, w, 28);

      // 2-Story Steel Frame Structure
      ctx.fillStyle = '#09090b';
      ctx.fillRect(50, 35, 180, 97);

      // 2-Story Warm Dining Light
      ctx.fillStyle = 'rgba(254, 215, 170, 0.4)';
      ctx.fillRect(60, 42, 100, 38); // Floor 2
      ctx.fillRect(60, 88, 160, 42); // Floor 1

      // Black I-beam Columns & Balcony
      ctx.fillStyle = '#18181b';
      ctx.fillRect(56, 35, 6, 97);
      ctx.fillRect(162, 35, 6, 97);
      ctx.fillRect(224, 35, 6, 97);
      ctx.fillRect(50, 82, 180, 6); // Mid floor slab

      // External Staircase
      ctx.strokeStyle = '#71717a';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(226, 82);
      ctx.lineTo(255, 132);
      ctx.stroke();

      // Balcony Planter Greenery
      ctx.fillStyle = '#22c55e';
      ctx.fillRect(168, 80, 56, 4);
      for (let bx = 170; bx < 220; bx += 8) {
        ctx.beginPath();
        ctx.arc(bx, 78, 4, 0, Math.PI * 2);
        ctx.fill();
      }

      // Signage "MIE NUSANTARA"
      ctx.fillStyle = '#f97316';
      ctx.font = 'bold 11px Inter, sans-serif';
      ctx.fillText('MIE NUSANTARA', 70, 30);
    } else {
      // Garden Landscape
      const skyGrad = ctx.createLinearGradient(0, 0, 0, h);
      skyGrad.addColorStop(0, '#0284c7');
      skyGrad.addColorStop(0.5, '#38bdf8');
      skyGrad.addColorStop(1, '#bae6fd');
      ctx.fillStyle = skyGrad;
      ctx.fillRect(0, 0, w, h);

      // Green Hills & Lawn
      ctx.fillStyle = '#15803d';
      ctx.beginPath();
      ctx.ellipse(80, 155, 160, 45, 0, 0, Math.PI * 2);
      ctx.fill();

      ctx.fillStyle = '#16a34a';
      ctx.beginPath();
      ctx.ellipse(200, 160, 140, 50, 0, 0, Math.PI * 2);
      ctx.fill();

      // Lush Trembesi Tree Trunk & Branches
      ctx.fillStyle = '#452e1e';
      ctx.fillRect(135, 80, 10, 55);
      ctx.beginPath();
      ctx.moveTo(140, 95);
      ctx.lineTo(110, 75);
      ctx.moveTo(140, 90);
      ctx.lineTo(170, 70);
      ctx.strokeStyle = '#452e1e';
      ctx.lineWidth = 4;
      ctx.stroke();

      // Multi-cluster Canopy
      ctx.fillStyle = '#15803d';
      ctx.beginPath();
      ctx.arc(140, 55, 34, 0, Math.PI * 2);
      ctx.arc(110, 62, 26, 0, Math.PI * 2);
      ctx.arc(170, 60, 28, 0, Math.PI * 2);
      ctx.fill();

      // SSS Sunlight Highlight
      ctx.fillStyle = '#84cc16';
      ctx.beginPath();
      ctx.arc(145, 48, 22, 0, Math.PI * 2);
      ctx.fill();

      // Stepping Stones
      ctx.fillStyle = '#94a3b8';
      [70, 105, 145, 185].forEach((sx, i) => {
        ctx.beginPath();
        ctx.ellipse(sx, 142 + (i % 2) * 5, 12, 6, 0, 0, Math.PI * 2);
        ctx.fill();
      });
    }

    const dataUrl = canvas.toDataURL('image/png');
    this.thumbnailDataUrlCache.set(preset, dataUrl);
    return dataUrl;
  }

  /**
   * Real-3D WebGL Building Catalog Thumbnail provider with lightweight wireframe placeholder
   * while offscreen WebGL queue renders PrefabMeshBuilder geometry.
   */
  public static getBuildingThumbnail(id: string, _category: string, _name: string): string {
    const rendered3D = this.thumbnailRenderer?.getCached(id) ?? null;
    if (rendered3D) {
      return rendered3D;
    }

    this.thumbnailRenderer?.enqueue([id]);

    const placeholderKey = `bld_placeholder_${id}`;
    if (this.thumbnailDataUrlCache.has(placeholderKey)) {
      return this.thumbnailDataUrlCache.get(placeholderKey)!;
    }

    const { canvas, ctx } = this.createCanvas(256, 168);
    const w = 256;
    const h = 168;

    const item = BuildingCatalogRegistry.getBuilding(id);
    const floors = item?.defaultFloors || 1;
    const widthM = item?.defaultWidth || 12;
    const depthM = item?.defaultDepth || 14;

    // Soft Seal Blue drafting backdrop while real 3D mesh renders
    const bgGrad = ctx.createLinearGradient(0, 0, 0, h);
    bgGrad.addColorStop(0, '#F0F9FE');
    bgGrad.addColorStop(1, '#DDF2FC');
    ctx.fillStyle = bgGrad;
    ctx.fillRect(0, 0, w, h);

    // Subtle orthogonal blueprint guide lines
    ctx.strokeStyle = 'rgba(7, 45, 89, 0.08)';
    ctx.lineWidth = 1;
    for (let x = 24; x < w; x += 24) {
      ctx.beginPath();
      ctx.moveTo(x, 0);
      ctx.lineTo(x, h);
      ctx.stroke();
    }
    for (let y = 24; y < h; y += 24) {
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(w, y);
      ctx.stroke();
    }

    // Minimal geometric massing wireframe proportioned from actual catalog dimensions
    const cos30 = 0.866;
    const sin30 = 0.5;
    const hw = Math.min(54, Math.max(24, widthM * 2.1));
    const hd = Math.min(46, Math.max(20, depthM * 2.1));
    const hh = Math.min(68, Math.max(22, floors * 14));
    const cx = w * 0.5;
    const cy = h * 0.72;

    const gF = { x: cx, y: cy };
    const gR = { x: cx + hw * cos30, y: cy - hw * sin30 };
    const gB = { x: cx + (hw - hd) * cos30, y: cy - (hw + hd) * sin30 };
    const gL = { x: cx - hd * cos30, y: cy - hd * sin30 };

    const tF = { x: gF.x, y: gF.y - hh };
    const tR = { x: gR.x, y: gR.y - hh };
    const tB = { x: gB.x, y: gB.y - hh };
    const tL = { x: gL.x, y: gL.y - hh };

    ctx.fillStyle = 'rgba(7, 45, 89, 0.06)';
    ctx.strokeStyle = 'rgba(7, 45, 89, 0.28)';
    ctx.lineWidth = 1.4;

    ctx.beginPath();
    ctx.moveTo(gL.x, gL.y);
    ctx.lineTo(gF.x, gF.y);
    ctx.lineTo(gR.x, gR.y);
    ctx.lineTo(tR.x, tR.y);
    ctx.lineTo(tB.x, tB.y);
    ctx.lineTo(tL.x, tL.y);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();

    ctx.beginPath();
    ctx.moveTo(tL.x, tL.y);
    ctx.lineTo(tF.x, tF.y);
    ctx.lineTo(tR.x, tR.y);
    ctx.moveTo(tF.x, tF.y);
    ctx.lineTo(gF.x, gF.y);
    ctx.stroke();

    const dataUrl = canvas.toDataURL('image/png');
    this.thumbnailDataUrlCache.set(placeholderKey, dataUrl);
    return dataUrl;
  }

  public static generateArchitecturalTextureViaWasm(
    matCode: number,
    dim: number = 64,
    wetnessFactor: number = 0.0,
    seed: number = 404
  ): {
    dim: number;
    albedoRgba: Uint8Array;
    roughnessU8: Uint8Array;
    heightU8: Uint8Array;
    minRoughness: number;
    meanRoughness: number;
    maxRoughness: number;
  } | null {
    const inst = WasmCoreBridge.getShared();
    if (!inst || typeof inst.exports.pbr_atlas_generate !== 'function') {
      return null;
    }
    const ex = inst.exports;
    const pixels = ex.pbr_atlas_generate(matCode, dim, wetnessFactor, seed);
    if (pixels <= 0) return null;
    const actualDim = Math.round(Math.sqrt(pixels));
    return {
      dim: actualDim,
      albedoRgba: new Uint8Array(inst.u8View(ex.pbr_atlas_albedo_ptr(), pixels * 4)),
      roughnessU8: new Uint8Array(inst.u8View(ex.pbr_atlas_roughness_ptr(), pixels)),
      heightU8: new Uint8Array(inst.u8View(ex.pbr_atlas_height_ptr(), pixels)),
      minRoughness: ex.pbr_atlas_min_rough(),
      meanRoughness: ex.pbr_atlas_mean_rough(),
      maxRoughness: ex.pbr_atlas_max_rough(),
    };
  }
}

