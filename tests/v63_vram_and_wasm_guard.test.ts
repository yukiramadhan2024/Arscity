import { describe, it, expect, afterAll, vi } from 'vitest';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { resolve } from 'node:path';
import { MaterialLibrary } from '../src/materials/MaterialLibrary';
import { GRAPHICS_PRESETS } from '../src/core/engine/GraphicsPresets';
import { WasmCoreBridge } from '../src/wasm/WasmCoreBridge';

describe('Arscity v6.3 Gate 1: GPU VRAM Optimization (KTX2 + Adaptive Tiering + Staggered Upload) & WASM ABI Guard', () => {
  afterAll(async () => {
    MaterialLibrary.getInstance().setMaxTextureResolution(2048);
    WasmCoreBridge.resetForTests();
    await WasmCoreBridge.init();
  });

  it('1. Ships offline Basis Universal transcoder files in public/basis/ and wires compress:ktx2 script', () => {
    const jsPath = resolve(process.cwd(), 'public/basis/basis_transcoder.js');
    const wasmPath = resolve(process.cwd(), 'public/basis/basis_transcoder.wasm');
    const scriptPath = resolve(process.cwd(), 'scripts/compress-textures-ktx2.mjs');

    expect(existsSync(jsPath)).toBe(true);
    expect(existsSync(wasmPath)).toBe(true);
    expect(existsSync(scriptPath)).toBe(true);
    expect(statSync(jsPath).size).toBeGreaterThan(10_000);
    expect(statSync(wasmPath).size).toBeGreaterThan(100_000);

    const pkg = JSON.parse(readFileSync(resolve(process.cwd(), 'package.json'), 'utf8')) as {
      scripts: Record<string, string>;
    };
    expect(pkg.scripts['compress:ktx2']).toContain('compress-textures-ktx2.mjs');
  });

  it('2. Configures Adaptive Texture Resolution Tiering (low=512, medium=1024, high/ultra=2048)', () => {
    expect(GRAPHICS_PRESETS.low.maxTextureSize).toBe(512);
    expect(GRAPHICS_PRESETS.medium.maxTextureSize).toBe(1024);
    expect(GRAPHICS_PRESETS.high.maxTextureSize).toBe(2048);
    expect(GRAPHICS_PRESETS.ultra.maxTextureSize).toBe(2048);

    const matLib = MaterialLibrary.getInstance();
    matLib.setMaxTextureResolution(GRAPHICS_PRESETS.low.maxTextureSize);
    expect(matLib.getMaxTextureResolution()).toBe(512);

    matLib.setMaxTextureResolution(GRAPHICS_PRESETS.medium.maxTextureSize);
    expect(matLib.getMaxTextureResolution()).toBe(1024);

    matLib.setMaxTextureResolution(GRAPHICS_PRESETS.ultra.maxTextureSize);
    expect(matLib.getMaxTextureResolution()).toBe(2048);

    // Exercise canvas downsampling when DOM document is available (otherwise safely passes through)
    const fakeImg = { width: 2048, height: 2048 };
    const resizedLow = matLib.downsampleImageIfNeeded(fakeImg, 512);
    const resizedUltra = matLib.downsampleImageIfNeeded(fakeImg, 2048);
    expect(resizedUltra).toBe(fakeImg);
    if (typeof document !== 'undefined') {
      expect((resizedLow as HTMLCanvasElement).width).toBe(512);
      expect((resizedLow as HTMLCanvasElement).height).toBe(512);
    } else {
      expect(resizedLow).toBe(fakeImg);
    }
  });

  it('3. Throttles GPU texture hot-swaps via Staggered Upload Queue (max 2 textures per frame)', () => {
    const matLib = MaterialLibrary.getInstance();
    // Drain anything left over first
    matLib.flushTextureUploadQueue(100);

    const executed: number[] = [];
    for (let i = 0; i < 5; i++) {
      matLib.enqueueTextureUpload(() => executed.push(i));
    }
    expect(matLib.getPendingTextureUploadCount()).toBe(5);

    const frame1 = matLib.flushTextureUploadQueue(2);
    expect(frame1).toBe(2);
    expect(executed).toEqual([0, 1]);
    expect(matLib.getPendingTextureUploadCount()).toBe(3);

    const frame2 = matLib.flushTextureUploadQueue(2);
    expect(frame2).toBe(2);
    expect(executed).toEqual([0, 1, 2, 3]);
    expect(matLib.getPendingTextureUploadCount()).toBe(1);

    const frame3 = matLib.flushTextureUploadQueue(2);
    expect(frame3).toBe(1);
    expect(executed).toEqual([0, 1, 2, 3, 4]);
    expect(matLib.getPendingTextureUploadCount()).toBe(0);
  });

  it('4. Dual-loads KTX2 only when manifest declares valid .ktx2 entries and falls back cleanly to JPG otherwise', () => {
    const matLib = MaterialLibrary.getInstance();
    matLib.registerKtx2Manifest({
      materials: {
        aspal: {
          files: { color: '/assets/textures/aspal/color.jpg' },
          ktx2Files: { color: '/assets/textures/aspal/color.ktx2' },
        },
        beton: {
          files: { color: '/assets/textures/beton/color.jpg' },
        },
      },
    });
    expect(matLib.resolveKtx2Url('/assets/textures/aspal/color.jpg')).toBe('/assets/textures/aspal/color.ktx2');
    expect(matLib.resolveKtx2Url('/assets/textures/beton/color.jpg')).toBeNull();
    // Reset manifest registry so JPG packs remain default
    matLib.registerKtx2Manifest({});
  });

  it('5. Enforces WASM ABI 560 compatibility guard and logs structured warning once on mismatch or failure', async () => {
    WasmCoreBridge.resetForTests();
    const ok = await WasmCoreBridge.init();
    expect(ok).toBe(true);

    const passCheck = WasmCoreBridge.assertWasmAbiCompatibility(560);
    expect(passCheck.compatible).toBe(true);
    expect(passCheck.actualAbi).toBe(560);
    expect(passCheck.fallbackActive).toBe(false);

    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      const failCheck = WasmCoreBridge.assertWasmAbiCompatibility(550);
      expect(failCheck.compatible).toBe(false);
      expect(failCheck.actualAbi).toBe(560);
      expect(failCheck.fallbackActive).toBe(true);
      expect(WasmCoreBridge.isReady()).toBe(false);
      expect(WasmCoreBridge.getShared()).toBeNull();

      // Repeated checks must NOT spam warnings
      WasmCoreBridge.assertWasmAbiCompatibility(560);
      expect(warnSpy).toHaveBeenCalledTimes(1);

      // Invalid binary cleanly falls back without throwing
      WasmCoreBridge.resetForTests();
      const badOk = WasmCoreBridge.initFromBytes(new Uint8Array([0, 1, 2, 3]));
      expect(badOk).toBe(false);
      expect(WasmCoreBridge.isReady()).toBe(false);
    } finally {
      warnSpy.mockRestore();
    }
  });
});
