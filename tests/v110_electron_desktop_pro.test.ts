import { describe, it, expect, afterEach } from 'vitest';
import { createRequire } from 'node:module';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { BlenderAssetManager } from '../src/assets/BlenderAssetManager';
import type { DesktopModsChangedPayload } from '../src/core/desktop/DesktopBridge';

const requireCjs = createRequire(import.meta.url);
const electronMain = requireCjs(path.resolve(process.cwd(), 'electron/main.cjs'));

const tempDirs: string[] = [];
function makeTempDir(prefix: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const d = tempDirs.pop()!;
    try {
      fs.rmSync(d, { recursive: true, force: true });
    } catch {}
  }
  if (typeof window !== 'undefined' && 'arscityDesktop' in window) {
    delete (window as any).arscityDesktop;
  }
  if ((globalThis as any).__v110SyntheticWindow) {
    delete (globalThis as any).window;
    delete (globalThis as any).__v110SyntheticWindow;
  }
});

describe('Arscity v11.0 Gate 3 — Native Desktop Electron Pro (Async app://, GPU Cache, Mods Hot-Reload, 4K PNG, Async Autosave)', () => {
  it('1. Configures async app:// protocol with smart immutable caching & no-cache HTML, plus strict sandbox/contextIsolation security', () => {
    const { getAppProtocolCacheControl } = electronMain;

    // HTML & manifest stay no-cache
    expect(getAppProtocolCacheControl('/', '.html')).toBe('no-cache');
    expect(getAppProtocolCacheControl('/index.html', '.html')).toBe('no-cache');
    expect(getAppProtocolCacheControl('/models/manifest.json', '.json')).toBe('no-cache');

    // Static immutable PBR textures, WASM, Draco/Basis, and GLB assets use immutable cache headers
    expect(getAppProtocolCacheControl('/assets/textures/brick.jpg', '.jpg')).toContain('immutable');
    expect(getAppProtocolCacheControl('/draco/draco_decoder.wasm', '.wasm')).toContain('immutable');
    expect(getAppProtocolCacheControl('/basis/basis_transcoder.wasm', '.wasm')).toContain('immutable');
    expect(getAppProtocolCacheControl('/models/props/tugu_nusantara.glb', '.glb')).toContain('immutable');
    expect(getAppProtocolCacheControl('/assets/index-abc123.js', '.js')).toContain('immutable');

    // Inspect electron/main.cjs & preload.cjs security & async protocol invariants
    const mainSrc = fs.readFileSync(path.resolve(process.cwd(), 'electron/main.cjs'), 'utf8');
    const preloadSrc = fs.readFileSync(path.resolve(process.cwd(), 'electron/preload.cjs'), 'utf8');

    const protoBlockStart = mainSrc.indexOf('function registerAppProtocol()');
    const protoBlockEnd = mainSrc.indexOf('function createMainWindow()');
    const protoBlock = mainSrc.slice(protoBlockStart, protoBlockEnd);
    expect(protoBlock).toContain('await fsp.readFile');
    expect(protoBlock).toContain('await fsp.stat');
    expect(protoBlock).not.toContain('fs.readFileSync');

    expect(mainSrc).toContain('contextIsolation: true');
    expect(mainSrc).toContain('nodeIntegration: false');
    expect(mainSrc).toContain('sandbox: true');

    // Preload exposes v11.0 Pro IPC methods cleanly
    expect(preloadSrc).toContain('onModsChanged');
    expect(preloadSrc).toContain('saveScreenshot');
    expect(preloadSrc).toContain('openSavesFolder');
    expect(preloadSrc).toContain('openModsFolder');
    expect(preloadSrc).toContain('openScreenshotsFolder');

    // Zero Electron 45 deprecated positional console-message listener signatures
    expect(mainSrc).not.toMatch(/on\(\s*['"]console-message['"]\s*,\s*\([^)]*,/);

    // Zero Unicode emojis in electron/ files
    expect(/[\u{1F300}-\u{1FAFF}]/u.test(mainSrc)).toBe(false);
    expect(/[\u{1F300}-\u{1FAFF}]/u.test(preloadSrc)).toBe(false);
  });

  it('2. Configures persistent GPU shader & disk cache directories under userData with GPU disk cache switch', () => {
    const { resolveGpuShaderCachePaths, computeGpuCommandLineSwitches } = electronMain;
    const fakeUserData = makeTempDir('arscity-userdata-');
    const paths = resolveGpuShaderCachePaths(fakeUserData);
    expect(paths.diskCacheDir.startsWith(path.resolve(fakeUserData))).toBe(true);
    expect(paths.gpuShaderCacheDir.startsWith(path.resolve(fakeUserData))).toBe(true);
    expect(paths.gpuShaderCacheDir).toContain('ShaderCache');

    const switches = computeGpuCommandLineSwitches(144);
    expect(switches).toContain('enable-gpu-shader-disk-cache');
    expect(switches).toContain('force_high_performance_gpu');
  });

  it('3. Watches Mods/*.glb with debounced fs.watch, cleans up handles on close, and auto-reloads via BlenderAssetManager', async () => {
    const { createModsFolderWatcher } = electronMain;
    const modsDir = makeTempDir('arscity-mods-watch-');
    fs.mkdirSync(path.join(modsDir, 'props'), { recursive: true });

    let receivedPayload: DesktopModsChangedPayload | null = null;
    let triggerCount = 0;

    const watcher = createModsFolderWatcher(
      modsDir,
      (payload: DesktopModsChangedPayload) => {
        triggerCount++;
        receivedPayload = payload;
      },
      80
    );
    expect(watcher.watcherCount).toBeGreaterThanOrEqual(1);

    // Non-GLB file should not fire hot-reload
    fs.writeFileSync(path.join(modsDir, 'notes.txt'), 'ignore me', 'utf8');
    await new Promise((r) => setTimeout(r, 150));
    expect(triggerCount).toBe(0);

    // Dropping a real .glb file inside props/ triggers debounced hot-reload
    const glbBytes = Buffer.from([0x67, 0x6c, 0x54, 0x46, 0x02, 0x00, 0x00, 0x00]);
    fs.writeFileSync(path.join(modsDir, 'props', 'tugu_nusantara.glb'), glbBytes);
    await new Promise((r) => setTimeout(r, 260));

    watcher.close();
    expect(watcher.watcherCount).toBe(0);
    expect(triggerCount).toBeGreaterThanOrEqual(1);
    expect(receivedPayload).not.toBeNull();
    expect(receivedPayload!.mods.some((m) => m.key === 'tugu_nusantara')).toBe(true);

    // Verify BlenderAssetManager subscribes and reacts to desktop:mods-changed IPC events
    let capturedListener: ((p: DesktopModsChangedPayload) => void) | null = null;
    if (typeof window === 'undefined') {
      (globalThis as any).window = {};
      (globalThis as any).__v110SyntheticWindow = true;
    }
    (window as any).arscityDesktop = {
      isDesktop: true,
      onModsChanged: (cb: (p: DesktopModsChangedPayload) => void) => {
        capturedListener = cb;
        return () => {
          capturedListener = null;
        };
      },
    };

    const mgr = new BlenderAssetManager();
    let callbackHit = false;
    const unsub = mgr.subscribeDesktopModsHotReload(() => {
      callbackHit = true;
    });
    expect(mgr.isAutoHotReloadActive()).toBe(true);
    expect(capturedListener).not.toBeNull();

    capturedListener!({
      mods: [],
      changedFile: 'props/tugu_nusantara.glb',
      timestamp: Date.now(),
    });
    expect(callbackHit).toBe(true);
    expect(mgr.getLastHotReloadTimestamp()).toBeGreaterThan(0);

    unsub();
    expect(capturedListener).toBeNull();
    mgr.dispose();
  });

  it('4. Saves valid PNG screenshots natively to Pictures/Arscity/Arscity_YYYYMMDD_HHMMSS.png and rejects corrupt payloads', async () => {
    const { formatArscityScreenshotFilename, savePngDataUrlToDiskAsync } = electronMain;

    const sampleDate = new Date(2026, 6, 15, 9, 4, 7);
    expect(formatArscityScreenshotFilename(sampleDate)).toBe('Arscity_20260715_090407.png');

    const picsDir = makeTempDir('arscity-pics-');
    const tinyPngDataUrl =
      'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';

    const res1 = await savePngDataUrlToDiskAsync(picsDir, tinyPngDataUrl, { date: sampleDate });
    expect(res1.success).toBe(true);
    expect(res1.fileName).toBe('Arscity_20260715_090407.png');
    expect(fs.existsSync(res1.filePath)).toBe(true);
    const written = fs.readFileSync(res1.filePath);
    expect(written[0]).toBe(0x89);
    expect(written[1]).toBe(0x50); // P
    expect(written[2]).toBe(0x4e); // N
    expect(written[3]).toBe(0x47); // G

    // Second & third screenshots within the exact same second preserve _HHMMSS timestamp and append _1, _2 cleanly
    const res2 = await savePngDataUrlToDiskAsync(picsDir, tinyPngDataUrl, { date: sampleDate });
    expect(res2.success).toBe(true);
    expect(res2.fileName).toBe('Arscity_20260715_090407_1.png');
    expect(fs.existsSync(res2.filePath)).toBe(true);

    const res3 = await savePngDataUrlToDiskAsync(picsDir, tinyPngDataUrl, { date: sampleDate });
    expect(res3.success).toBe(true);
    expect(res3.fileName).toBe('Arscity_20260715_090407_2.png');
    expect(fs.existsSync(res3.filePath)).toBe(true);

    // Invalid / non-PNG data rejected safely and leaves no orphan .tmp files
    const bad = await savePngDataUrlToDiskAsync(picsDir, 'data:image/png;base64,not_a_png');
    expect(bad.success).toBe(false);
    const empty = await savePngDataUrlToDiskAsync(picsDir, '');
    expect(empty.success).toBe(false);
    expect(fs.readdirSync(picsDir).some((f) => f.endsWith('.tmp'))).toBe(false);
  });

  it('5. Executes non-blocking async atomic city saves with rolling .backup.arscity and safe concurrent queueing', async () => {
    const { atomicSaveCityFileAsync } = electronMain;
    const savesDir = makeTempDir('arscity-saves-');

    const v1 = JSON.stringify({ version: '2.0.0', cityTitle: 'Kota V1', buildings: [] });
    const v2 = JSON.stringify({ version: '2.0.0', cityTitle: 'Kota V2', buildings: [{ id: 'b1' }] });
    const v3 = JSON.stringify({ version: '2.0.0', cityTitle: 'Kota V3', buildings: [{ id: 'b1' }, { id: 'b2' }] });

    // Fire 3 overlapping async autosaves concurrently -> per-saveId queue preserves strict order & atomic rename
    const [r1, r2, r3] = await Promise.all([
      atomicSaveCityFileAsync(savesDir, 'kota_besar_2000m', v1),
      atomicSaveCityFileAsync(savesDir, 'kota_besar_2000m', v2),
      atomicSaveCityFileAsync(savesDir, 'kota_besar_2000m', v3),
    ]);
    expect(r1.success).toBe(true);
    expect(r2.success).toBe(true);
    expect(r3.success).toBe(true);

    const primaryContent = fs.readFileSync(path.join(savesDir, 'kota_besar_2000m.arscity'), 'utf8');
    const backupContent = fs.readFileSync(path.join(savesDir, 'kota_besar_2000m.backup.arscity'), 'utf8');
    expect(JSON.parse(primaryContent).cityTitle).toBe('Kota V3');
    expect(JSON.parse(backupContent).cityTitle).toBe('Kota V2');

    // No orphaned .tmp.arscity files left behind
    const files = fs.readdirSync(savesDir);
    expect(files.some((f) => f.includes('.tmp.arscity'))).toBe(false);

    // Empty payload rejected safely
    const emptyRes = await atomicSaveCityFileAsync(savesDir, 'kota_besar_2000m', '');
    expect(emptyRes.success).toBe(false);
  });
});
