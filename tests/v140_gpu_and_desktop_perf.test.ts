import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import * as THREE from 'three';
import { createRequire } from 'node:module';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { MaterialLibrary } from '../src/materials/MaterialLibrary';
import { PlanarReflectionPass } from '../src/core/engine/PlanarReflectionPass';
import { resolveManualChunk } from '../vite.config';

const requireCjs = createRequire(import.meta.url);
const electronMain = requireCjs(path.resolve(process.cwd(), 'electron/main.cjs'));

const tempDirs: string[] = [];
function makeTempDir(prefix: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

describe('Arscity v14.0 Gate 2 — Off-Main-Thread ImageBitmap PBR, Smart Planar Reflection Culling, Electron V8/Shader Cache & Vite Chunks', () => {
  const originalWindow = (globalThis as any).window;
  const originalDocument = (globalThis as any).document;
  const originalFetch = (globalThis as any).fetch;
  const originalCreateImageBitmap = (globalThis as any).createImageBitmap;
  const originalImage = (globalThis as any).Image;

  beforeEach(() => {
    MaterialLibrary.getInstance().reset();
    MaterialLibrary.getInstance().setMaxTextureResolution(2048);
  });

  afterEach(() => {
    MaterialLibrary.getInstance().reset();
    vi.restoreAllMocks();

    if (originalWindow === undefined) {
      delete (globalThis as any).window;
    } else {
      (globalThis as any).window = originalWindow;
    }
    if (originalDocument === undefined) {
      delete (globalThis as any).document;
    } else {
      (globalThis as any).document = originalDocument;
    }
    if (originalFetch === undefined) {
      delete (globalThis as any).fetch;
    } else {
      (globalThis as any).fetch = originalFetch;
    }
    if (originalCreateImageBitmap === undefined) {
      delete (globalThis as any).createImageBitmap;
    } else {
      (globalThis as any).createImageBitmap = originalCreateImageBitmap;
    }
    if (originalImage === undefined) {
      delete (globalThis as any).Image;
    } else {
      (globalThis as any).Image = originalImage;
    }

    while (tempDirs.length > 0) {
      const dir = tempDirs.pop()!;
      try {
        fs.rmSync(dir, { recursive: true, force: true });
      } catch {}
    }
  });

  describe('1. MaterialLibrary Off-Main-Thread createImageBitmap Decode + bitmap.close() & TextureLoader Fallback', () => {
    it('decodes full 2K PBR textures via fetch -> createImageBitmap without downscaling on high/ultra, calls bitmap.close() after GPU upload, and swaps a valid 128px proxy canvas for secondary WebGL2 contexts without bumping source.version', async () => {
      let bitmapClosedFlag = false;
      const closeSpy = vi.fn(() => {
        bitmapClosedFlag = true;
      });
      const mockBitmap = {
        get width() {
          return bitmapClosedFlag ? 0 : 2048;
        },
        get height() {
          return bitmapClosedFlag ? 0 : 2048;
        },
        close: closeSpy,
      } as unknown as ImageBitmap;

      const drawImageSpy = vi.fn();
      const mockDocument = {
        createElement: vi.fn((tag: string) => {
          if (tag === 'canvas') {
            return {
              width: 0,
              height: 0,
              getContext: () => ({
                fillStyle: '',
                fillRect: vi.fn(),
                imageSmoothingEnabled: false,
                imageSmoothingQuality: 'low',
                drawImage: drawImageSpy,
              }),
            };
          }
          return {};
        }),
      };

      const fetchSpy = vi.fn(async () => ({
        ok: true,
        status: 200,
        blob: async () => new Blob([new Uint8Array([0xff, 0xd8, 0xff])], { type: 'image/jpeg' }),
      }));
      const createBitmapSpy = vi.fn(async (_blob: Blob, _opts?: ImageBitmapOptions) => mockBitmap);

      (globalThis as any).window = {
        requestAnimationFrame: undefined,
        cancelAnimationFrame: undefined,
      };
      (globalThis as any).document = mockDocument;
      (globalThis as any).fetch = fetchSpy;
      (globalThis as any).createImageBitmap = createBitmapSpy;

      const matLib = MaterialLibrary.getInstance();
      matLib.setMaxTextureResolution(2048); // high / ultra: NEVER downscale 2K!
      expect(MaterialLibrary.supportsImageBitmapDecode()).toBe(true);

      const tex = matLib.loadTexture('/assets/textures/bata_merah/color.jpg', true);
      await matLib.preloadAllActiveTextures(null, 500);

      expect(fetchSpy).toHaveBeenCalledWith('/assets/textures/bata_merah/color.jpg');
      expect(createBitmapSpy).toHaveBeenCalledWith(
        expect.anything(),
        expect.objectContaining({
          imageOrientation: 'flipY',
          premultiplyAlpha: 'none',
          colorSpaceConversion: 'none',
        })
      );

      // Full native 2048x2048 fidelity retained, pre-flipped off main thread (flipY=false prevents WebGL warning)
      expect(tex.userData.realLoaded).toBe(true);
      expect(tex.userData.decodedViaImageBitmap).toBe(true);
      expect(tex.userData.imageBitmapWidth).toBe(2048);
      expect(tex.userData.imageBitmapHeight).toBe(2048);
      expect(tex.flipY).toBe(false);
      expect(tex.userData.bitmapClosed).toBe(false);
      expect(closeSpy).not.toHaveBeenCalled();

      const statsBeforeUpload = matLib.getImageBitmapStats();
      expect(statsBeforeUpload.decodedCount).toBeGreaterThanOrEqual(1);
      expect(statsBeforeUpload.activeBitmaps).toBe(1);

      // Simulate primary WebGL2 context (gl_2) uploading full 2048x2048 ImageBitmap and firing texture.onUpdate
      const versionBeforeClose = tex.source.version;
      expect(typeof tex.onUpdate).toBe('function');
      (tex.onUpdate as unknown as (t: THREE.Texture) => void)(tex);

      expect(closeSpy).toHaveBeenCalledTimes(1);
      expect(mockBitmap.width).toBe(0); // Detached 16MB bitmap freed!
      expect(drawImageSpy).toHaveBeenCalledTimes(1);
      expect(tex.userData.bitmapClosed).toBe(true);
      expect(tex.userData.hasSecondaryProxy).toBe(true);
      expect(tex.onUpdate).toBeNull();

      // Secondary WebGL2 contexts (BuildingThumbnailRenderer / CAD studio) see a valid non-detached 128x128 proxy canvas,
      // while primary 3D Engine keeps its full 2048x2048 VRAM texture because source.version did NOT change!
      expect(tex.source.version).toBe(versionBeforeClose);
      expect(tex.source.data).not.toBe(mockBitmap);
      expect((tex.source.data as HTMLCanvasElement).width).toBe(128);
      expect((tex.source.data as HTMLCanvasElement).height).toBe(128);

      const statsAfterUpload = matLib.getImageBitmapStats();
      expect(statsAfterUpload.activeBitmaps).toBe(0);
      expect(statsAfterUpload.closedCount).toBeGreaterThanOrEqual(1);

      // Cloning/syncing Terrain & River textures AFTER bitmap.close() reuses shared GPU texture without bumping source.version
      expect((tex as any).isCanvasTexture).toBeFalsy();
      expect(tex.userData.isSharedTexture).toBe(true);

      const sourceVersionBefore = tex.source.version;
      const riverClone = tex.clone();
      riverClone.repeat.set(6, 6);
      riverClone.needsUpdate = true; // Must NOT bump locked source.version (prevents detached texSubImage2D!)
      expect(riverClone.source).toBe(tex.source);
      expect(riverClone.flipY).toBe(tex.flipY);
      expect(riverClone.anisotropy).toBe(tex.anisotropy);
      expect(riverClone.userData.isSharedTexture).toBe(true);
      expect(riverClone.userData.bitmapClosed).toBe(true);
      expect(tex.source.version).toBe(sourceVersionBefore);

      const terrainClone = tex.clone();
      terrainClone.needsUpdate = true;
      matLib.syncClonedTextureOnLoad(tex, terrainClone);
      expect(terrainClone.source).toBe(tex.source);
      expect(terrainClone.flipY).toBe(tex.flipY);
      expect(terrainClone.anisotropy).toBe(tex.anisotropy);
      expect(terrainClone.userData.isSharedTexture).toBe(true);
      expect(terrainClone.userData.bitmapClosed).toBe(true);
      expect(tex.source.version).toBe(sourceVersionBefore);

      // External scene sweep mistakenly calling tex.dispose() on a live cached bitmap-closed texture must NOT nuke VRAM
      const externalDisposeSpy = vi.fn();
      tex.addEventListener('dispose', externalDisposeSpy);
      tex.dispose();
      expect(externalDisposeSpy).not.toHaveBeenCalled();

      // Changing anisotropy after bitmap.close() must NOT trigger re-upload against closed ImageBitmap
      matLib.setMaxAnisotropy(8);
      expect(tex.source.version).toBe(sourceVersionBefore);

      riverClone.dispose();
      terrainClone.dispose();

      // Explicit MaterialLibrary.dispose() MUST still release the shared texture cleanly
      matLib.dispose();
      expect(externalDisposeSpy).toHaveBeenCalledTimes(1);
    });

    it('closes any unuploaded ImageBitmaps cleanly during MaterialLibrary.dispose() with zero leaks', async () => {
      const closeSpy = vi.fn();
      const mockBitmap = {
        width: 1024,
        height: 1024,
        close: closeSpy,
      } as unknown as ImageBitmap;

      (globalThis as any).window = {};
      (globalThis as any).fetch = vi.fn(async () => ({
        ok: true,
        status: 200,
        blob: async () => new Blob([new Uint8Array([1, 2, 3])]),
      }));
      (globalThis as any).createImageBitmap = vi.fn(async () => mockBitmap);

      const matLib = MaterialLibrary.getInstance();
      matLib.loadTexture('/assets/textures/daun/color.jpg', true);
      await matLib.preloadAllActiveTextures(null, 500);
      expect(matLib.getImageBitmapStats().activeBitmaps).toBe(1);

      matLib.dispose();
      expect(closeSpy).toHaveBeenCalledTimes(1);
      expect(matLib.getImageBitmapStats().activeBitmaps).toBe(0);
    });

    it('falls back seamlessly to THREE.TextureLoader when createImageBitmap is unavailable (e.g. Node/jsdom)', async () => {
      (globalThis as any).window = {};
      (globalThis as any).Image = class MockImage {};
      delete (globalThis as any).createImageBitmap;

      const matLib = MaterialLibrary.getInstance();
      expect(MaterialLibrary.supportsImageBitmapDecode()).toBe(false);

      const fakeLoadedTex = new THREE.Texture({ width: 2048, height: 2048 } as any);
      const loaderSpy = vi
        .spyOn(THREE.TextureLoader.prototype, 'load')
        .mockImplementation((_url, onLoad) => {
          onLoad?.(fakeLoadedTex);
          return fakeLoadedTex;
        });

      const statsBefore = matLib.getImageBitmapStats();
      const tex = matLib.loadTexture('/assets/textures/plester/color.jpg', true);
      await matLib.preloadAllActiveTextures(null, 500);

      expect(loaderSpy).toHaveBeenCalledTimes(1);
      expect(tex.userData.realLoaded).toBe(true);
      expect(tex.userData.decodedViaImageBitmap).toBe(false);
      expect(matLib.getImageBitmapStats().fallbackLoaderCount).toBe(
        statsBefore.fallbackLoaderCount + 1
      );
    });
  });

  describe('2. PlanarReflectionPass Zero-Downgrade Smart Frustum & Range Visibility Culling', () => {
    function createMockRenderer() {
      let renderCalls = 0;
      const renderer = {
        shadowMap: { autoUpdate: true, needsUpdate: false },
        xr: { enabled: false },
        info: {
          autoReset: true,
          render: { calls: 0 },
        },
        getRenderTarget: () => null,
        setRenderTarget: vi.fn(),
        clear: vi.fn(),
        render: vi.fn(() => {
          renderCalls++;
          renderer.info.render.calls += 24;
        }),
      } as unknown as THREE.WebGLRenderer;
      return { renderer, getRenderCalls: () => renderCalls };
    }

    it('renders full-fidelity reflection when water bounds intersect camera frustum and skips when looking away, looking at sky, or out of range', () => {
      const pass = new PlanarReflectionPass();
      expect(pass.configure('ultra', 1920, 1080)).toBe(true);

      const scene = new THREE.Scene();
      const { renderer, getRenderCalls } = createMockRenderer();
      const cam = new THREE.PerspectiveCamera(45, 16 / 9, 0.35, 3000);

      // Localized reflective water surface (e.g. urban river/puddle at z = -40..-20, y = 0)
      const waterBounds = [new THREE.Box3(new THREE.Vector3(-12, -0.1, -40), new THREE.Vector3(12, 0.1, -20))];

      // Case A: Camera looks directly at water surface -> MUST render full-fidelity reflection
      cam.position.set(0, 10, 10);
      cam.lookAt(0, 0, -30);
      cam.updateMatrixWorld(true);

      const renderedA = pass.render({
        renderer,
        scene,
        camera: cam,
        waterLevelY: 0.0,
        hiddenObjects: [],
        waterBounds,
      });
      expect(renderedA).toBe(true);
      expect(getRenderCalls()).toBe(1);
      expect(pass.getActiveStrength()).toBeCloseTo(0.92, 3);
      expect(pass.renderedPasses).toBe(1);
      expect(pass.skippedPasses).toBe(0);
      expect(pass.getDiagnostics().lastSkippedReason).toBeNull();

      // Case B: Camera turns 180 degrees away from water -> MUST skip reflection pass cleanly
      cam.position.set(0, 10, 10);
      cam.lookAt(0, 0, 80);
      cam.updateMatrixWorld(true);

      const renderedB = pass.render({
        renderer,
        scene,
        camera: cam,
        waterLevelY: 0.0,
        hiddenObjects: [],
        waterBounds,
      });
      expect(renderedB).toBe(false);
      expect(getRenderCalls()).toBe(1); // Zero duplicate render calls!
      expect(pass.getActiveStrength()).toBe(0);
      expect(pass.renderedPasses).toBe(1);
      expect(pass.skippedPasses).toBe(1);
      expect(pass.getDiagnostics().lastSkippedReason).toBe('water_outside_frustum');

      // Case C: Camera pitches upward at sky above water -> MUST skip reflection pass
      cam.position.set(0, 10, 10);
      cam.lookAt(0, 90, -10);
      cam.updateMatrixWorld(true);

      const renderedC = pass.render({
        renderer,
        scene,
        camera: cam,
        waterLevelY: 0.0,
        hiddenObjects: [],
        waterBounds,
      });
      expect(renderedC).toBe(false);
      expect(getRenderCalls()).toBe(1);
      expect(pass.skippedPasses).toBe(2);

      // Case D: Water is in frustum direction but beyond maxReflectionDistance -> skips with water_out_of_range
      cam.position.set(0, 10, 260);
      cam.lookAt(0, 0, -30);
      cam.updateMatrixWorld(true);

      const renderedD = pass.render({
        renderer,
        scene,
        camera: cam,
        waterLevelY: 0.0,
        hiddenObjects: [],
        waterBounds,
        maxReflectionDistance: 120,
      });
      expect(renderedD).toBe(false);
      expect(getRenderCalls()).toBe(1);
      expect(pass.skippedPasses).toBe(3);
      expect(pass.getDiagnostics().lastSkippedReason).toBe('water_out_of_range');

      // Case E: Camera returns within range looking at water -> full-fidelity reflection immediately restored
      cam.position.set(0, 10, 10);
      cam.lookAt(0, 0, -30);
      cam.updateMatrixWorld(true);

      const renderedE = pass.render({
        renderer,
        scene,
        camera: cam,
        waterLevelY: 0.0,
        hiddenObjects: [],
        waterBounds,
        maxReflectionDistance: 120,
      });
      expect(renderedE).toBe(true);
      expect(getRenderCalls()).toBe(2);
      expect(pass.getActiveStrength()).toBeCloseTo(0.92, 3);
      expect(pass.renderedPasses).toBe(2);
      expect(pass.skippedPasses).toBe(3);

      const stats = pass.getStats();
      expect(stats.renderedPasses).toBe(2);
      expect(stats.skippedPasses).toBe(3);
      expect(stats.cullRate).toBeCloseTo(3 / 5, 4);

      pass.resetStats();
      expect(pass.renderedPasses).toBe(0);
      expect(pass.skippedPasses).toBe(0);
      pass.dispose();
    });

    it('auto-inspects hiddenObjects water meshes (skipping disabled/off-screen rivers while ignoring GridHelper & buried sea plane)', () => {
      const pass = new PlanarReflectionPass();
      pass.configure('high', 1280, 720);

      const scene = new THREE.Scene();
      const { renderer, getRenderCalls } = createMockRenderer();
      const cam = new THREE.PerspectiveCamera(45, 16 / 9, 0.35, 3000);

      // Localized elevated river at y = 4.0, z = -35
      const riverMesh = new THREE.Mesh(
        new THREE.PlaneGeometry(16, 20).rotateX(-Math.PI / 2),
        new THREE.MeshStandardMaterial()
      );
      riverMesh.name = 'RiverWater';
      riverMesh.position.set(0, 4.0, -35);
      scene.add(riverMesh);

      // Buried default sea plane at y = -0.45 (should be ignored when localized elevated river is active at y = 4.0)
      const buriedOceanPlane = new THREE.Mesh(
        new THREE.PlaneGeometry(1000, 1000).rotateX(-Math.PI / 2),
        new THREE.MeshStandardMaterial()
      );
      buriedOceanPlane.name = 'RiverWaterPlane';
      buriedOceanPlane.position.set(0, -0.45, 0);
      scene.add(buriedOceanPlane);

      const gridHelper = new THREE.GridHelper(200, 20);
      scene.add(gridHelper);

      const hiddenObjects: THREE.Object3D[] = [buriedOceanPlane, riverMesh, gridHelper];

      // Looking at the river -> renders full reflection and restores riverMesh.visible === true
      cam.position.set(0, 14, 5);
      cam.lookAt(0, 4.0, -35);
      cam.updateMatrixWorld(true);
      expect(
        pass.render({
          renderer,
          scene,
          camera: cam,
          waterLevelY: 4.0,
          hiddenObjects,
        })
      ).toBe(true);
      expect(getRenderCalls()).toBe(1);
      expect(riverMesh.visible).toBe(true);

      // Looking away from the elevated river -> skips cleanly (ignores buried sea plane & GridHelper)
      cam.lookAt(0, 4.0, 90);
      cam.updateMatrixWorld(true);
      expect(
        pass.render({
          renderer,
          scene,
          camera: cam,
          waterLevelY: 4.0,
          hiddenObjects,
        })
      ).toBe(false);
      expect(getRenderCalls()).toBe(1);
      expect(pass.skippedPasses).toBe(1);

      // Water disabled (visible=false) -> skips with water_disabled
      riverMesh.visible = false;
      buriedOceanPlane.visible = false;
      cam.lookAt(0, 4.0, -35);
      cam.updateMatrixWorld(true);
      expect(
        pass.render({
          renderer,
          scene,
          camera: cam,
          waterLevelY: 4.0,
          hiddenObjects,
        })
      ).toBe(false);
      expect(pass.getDiagnostics().lastSkippedReason).toBe('water_disabled');

      riverMesh.geometry.dispose();
      (riverMesh.material as THREE.Material).dispose();
      buriedOceanPlane.geometry.dispose();
      (buriedOceanPlane.material as THREE.Material).dispose();
      gridHelper.dispose();
      pass.dispose();
    });
  });

  describe('3. Electron V8 Bytecode Code Cache & Chromium Shader/Disk Cache Configuration', () => {
    it('computes V8 bypassHeatCheck code cache, 512MB disk cache, 64MB GPU shader cache, and strong ETag app:// headers with zero security regression', () => {
      const {
        computeV8AndCacheConfig,
        resolveGpuShaderCachePaths,
        computeAppProtocolResponseHeaders,
        computeGpuCommandLineSwitches,
      } = electronMain;

      const fakeUserData = makeTempDir('arscity-v140-userdata-');
      const cachePaths = resolveGpuShaderCachePaths(fakeUserData);
      expect(cachePaths.diskCacheDir.startsWith(path.resolve(fakeUserData))).toBe(true);
      expect(cachePaths.gpuShaderCacheDir.startsWith(path.resolve(fakeUserData))).toBe(true);
      expect(cachePaths.v8CodeCacheDir.startsWith(path.resolve(fakeUserData))).toBe(true);

      const cfg = computeV8AndCacheConfig(fakeUserData);
      expect(cfg.v8CacheOptions).toBe('bypassHeatCheck');
      expect(cfg.appProtocolCodeCache).toBe(true);
      expect(cfg.spellcheck).toBe(false);
      expect(cfg.diskCacheSizeBytes).toBe(512 * 1024 * 1024);
      expect(cfg.gpuProgramCacheSizeKb).toBe(65536);
      expect(cfg.jsFlags).toContain('--max-old-space-size=4096');

      const switchMap = new Map<string, string>(cfg.valueSwitches);
      expect(switchMap.get('disk-cache-dir')).toBe(cachePaths.diskCacheDir);
      expect(switchMap.get('disk-cache-size')).toBe(String(512 * 1024 * 1024));
      expect(switchMap.get('gpu-disk-cache-dir')).toBe(cachePaths.gpuShaderCacheDir);
      expect(switchMap.get('gpu-program-cache-size-kb')).toBe('65536');
      expect(switchMap.get('js-flags')).toBe('--max-old-space-size=4096');

      // GPU switches preserve existing performance & WebGPU guarantees
      const gpuSwitches: string[] = computeGpuCommandLineSwitches(0);
      expect(gpuSwitches).toContain('enable-gpu-shader-disk-cache');
      expect(gpuSwitches).toContain('force_high_performance_gpu');
      expect(gpuSwitches).toContain('disable-frame-rate-limit');

      // app:// protocol response headers include ETag + Last-Modified + immutable caching for JS/assets
      const jsHeaders = computeAppProtocolResponseHeaders(
        '/assets/chunk-buildings-abc123.js',
        '.js',
        { size: 420000, mtimeMs: 1760000000000 }
      );
      expect(jsHeaders['Content-Type']).toBe('application/javascript; charset=utf-8');
      expect(jsHeaders['Cache-Control']).toContain('immutable');
      expect(jsHeaders.ETag).toBe('W/"420000-1760000000000"');
      expect(jsHeaders['Last-Modified']).toBeTruthy();

      const htmlHeaders = computeAppProtocolResponseHeaders('/index.html', '.html', {
        size: 1200,
        mtimeMs: 1760000000000,
      });
      expect(htmlHeaders['Cache-Control']).toBe('no-cache');

      // Verify zero security regression and zero emojis in electron/main.cjs
      const mainSrc = fs.readFileSync(path.resolve(process.cwd(), 'electron/main.cjs'), 'utf8');
      expect(mainSrc).toContain('contextIsolation: true');
      expect(mainSrc).toContain('sandbox: true');
      expect(mainSrc).toContain('nodeIntegration: false');
      expect(mainSrc).toContain('webSecurity: true');
      expect(mainSrc).toContain('codeCache: v8CacheConfig.appProtocolCodeCache');
      expect(mainSrc).toContain('v8CacheOptions: v8CacheConfig.v8CacheOptions');
      expect(mainSrc).toContain("ipcMain.handle('desktop:quit-app'");
      expect(/[\u{1F300}-\u{1FAFF}]/u.test(mainSrc)).toBe(false);
    });
  });

  describe('4. Vite Domain Chunk Splitting (Replacing Monolithic chunk-urban-engine)', () => {
    it('splits domain modules into 5 clean chunks while keeping vendor/lazy chunks and zero legacy chunk-urban-engine', () => {
      expect(resolveManualChunk('c:/Projects/Arscity/src/world/Terrain.ts')).toBe('chunk-world-terrain');
      expect(resolveManualChunk('C:\\Projects\\Arscity\\src\\world\\RiverManager.ts')).toBe('chunk-world-terrain');
      expect(resolveManualChunk('c:/Projects/Arscity/src/buildings/PrefabMeshBuilder.ts')).toBe('chunk-buildings');
      expect(resolveManualChunk('c:/Projects/Arscity/src/buildings/prefab/RoofBuilder.ts')).toBe('chunk-buildings');
      expect(resolveManualChunk('c:/Projects/Arscity/src/roads/RoadManager.ts')).toBe('chunk-roads-zones');
      expect(resolveManualChunk('c:/Projects/Arscity/src/zones/LotManager.ts')).toBe('chunk-roads-zones');
      expect(resolveManualChunk('c:/Projects/Arscity/src/simulation/AmbientTrafficSystem.ts')).toBe('chunk-simulation');
      expect(resolveManualChunk('c:/Projects/Arscity/src/analysis/SolarAnalyzer.ts')).toBe('chunk-analysis-aesthetics');
      expect(resolveManualChunk('c:/Projects/Arscity/src/aesthetics/AestheticLogicEngine.ts')).toBe('chunk-analysis-aesthetics');

      // Shared leaf foundation layer prevents Rollup circular chunk warnings
      expect(resolveManualChunk('c:/Projects/Arscity/src/materials/MaterialLibrary.ts')).toBe('chunk-core-runtime');
      expect(resolveManualChunk('c:/Projects/Arscity/src/wasm/WasmCoreBridge.ts')).toBe('chunk-core-runtime');

      // Existing vendor & lazy feature chunks preserved
      expect(resolveManualChunk('/node_modules/three/build/three.module.js')).toBe('vendor-three');
      expect(resolveManualChunk('/node_modules/react/index.js')).toBe('vendor-react');
      expect(resolveManualChunk('/node_modules/lucide-react/dist/esm/icons.js')).toBe('vendor-ui');
      expect(resolveManualChunk('/src/education/LessonData.ts')).toBe('chunk-education');
      expect(resolveManualChunk('/src/ui/components/CustomBuildingCreatorModal.tsx')).toBe('chunk-cad-studio');
      expect(resolveManualChunk('/src/io/RealWorldExporter.ts')).toBe('chunk-export-gis');

      // Legacy monolith chunk name completely eliminated from vite.config.ts
      const viteSrc = fs.readFileSync(path.resolve(process.cwd(), 'vite.config.ts'), 'utf8');
      expect(viteSrc).not.toContain('chunk-urban-engine');
    });
  });
});
