'use strict';

const fs = require('node:fs');
const fsp = fs.promises;
const path = require('node:path');
const { pathToFileURL } = require('node:url');

const VALID_FPS_CAPS = new Set([0, 60, 120, 144]);
const VALID_MOD_CATEGORIES = new Set([
  'vehicles',
  'npcs',
  'trees',
  'props',
  'furniture',
  'buildings',
]);

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.cjs': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.wasm': 'application/wasm',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.hdr': 'application/octet-stream',
  '.ktx2': 'application/octet-stream',
  '.glb': 'model/gltf-binary',
  '.gltf': 'model/gltf+json',
  '.woff2': 'font/woff2',
  '.woff': 'font/woff',
  '.txt': 'text/plain; charset=utf-8',
};

const IMMUTABLE_ASSET_EXTS = new Set([
  '.wasm',
  '.ktx2',
  '.glb',
  '.hdr',
  '.jpg',
  '.jpeg',
  '.png',
  '.webp',
  '.woff2',
  '.woff',
  '.ico',
]);

function normalizeFpsCap(value) {
  const n = Number(value);
  return VALID_FPS_CAPS.has(n) ? n : 0;
}

function sanitizeSaveId(rawId) {
  const cleaned = String(rawId || 'kota_arscity')
    .trim()
    .replace(/[^a-zA-Z0-9._-]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 96);
  return cleaned.length > 0 ? cleaned : 'kota_arscity';
}

function resolveSafeChildPath(baseDir, relativePath) {
  const normalizedBase = path.resolve(baseDir);
  const candidate = path.resolve(normalizedBase, String(relativePath || ''));
  const rel = path.relative(normalizedBase, candidate);
  if (rel.startsWith('..') || path.isAbsolute(rel)) {
    return null;
  }
  return candidate;
}

function computeGpuCommandLineSwitches(fpsCap) {
  const switches = [
    'force_high_performance_gpu',
    'ignore-gpu-blocklist',
    'enable-gpu-rasterization',
    'enable-unsafe-webgpu',
    'enable-gpu-shader-disk-cache',
  ];
  if (normalizeFpsCap(fpsCap) === 0) {
    switches.push('disable-frame-rate-limit');
  }
  return switches;
}

/**
 * Resolves persistent Chromium disk, GPU shader, & V8 bytecode code cache paths under Electron userData
 * so repeat launches reuse compiled WebGL/ANGLE shader binaries & V8 bytecode with minimal stutter.
 */
function resolveGpuShaderCachePaths(userDataDir) {
  const base = path.resolve(String(userDataDir || '.'));
  return {
    diskCacheDir: path.join(base, 'GPUCache', 'DiskCache'),
    gpuShaderCacheDir: path.join(base, 'GPUCache', 'ShaderCache'),
    v8CodeCacheDir: path.join(base, 'GPUCache', 'CodeCache'),
  };
}

const DEFAULT_DISK_CACHE_SIZE_BYTES = 512 * 1024 * 1024; // 512 MB cap for 2K PBR, WASM, & V8 bytecode cache
const DEFAULT_GPU_PROGRAM_CACHE_SIZE_KB = 65536; // 64 MB compiled GPU shader cache (3D + Planar + 2D variants)
const DEFAULT_V8_JS_FLAGS = '--max-old-space-size=4096';

/**
 * Computes Electron V8 bytecode code caching + Chromium shader & HTTP disk cache configuration
 * cleanly for both runtime startup and automated verification tests.
 */
function computeV8AndCacheConfig(userDataDir) {
  const paths = resolveGpuShaderCachePaths(userDataDir);
  return {
    v8CacheOptions: 'bypassHeatCheck',
    appProtocolCodeCache: true,
    spellcheck: false,
    diskCacheDir: paths.diskCacheDir,
    gpuShaderCacheDir: paths.gpuShaderCacheDir,
    v8CodeCacheDir: paths.v8CodeCacheDir,
    diskCacheSizeBytes: DEFAULT_DISK_CACHE_SIZE_BYTES,
    gpuProgramCacheSizeKb: DEFAULT_GPU_PROGRAM_CACHE_SIZE_KB,
    jsFlags: DEFAULT_V8_JS_FLAGS,
    valueSwitches: [
      ['disk-cache-dir', paths.diskCacheDir],
      ['disk-cache-size', String(DEFAULT_DISK_CACHE_SIZE_BYTES)],
      ['gpu-disk-cache-dir', paths.gpuShaderCacheDir],
      ['gpu-program-cache-size-kb', String(DEFAULT_GPU_PROGRAM_CACHE_SIZE_KB)],
      ['js-flags', DEFAULT_V8_JS_FLAGS],
    ],
  };
}

/**
 * Computes HTTP response headers for the async `app://` protocol including strong cache validation
 * (`ETag` + `Last-Modified`) so Chromium's V8 GeneratedCodeCache hits reliably on warm restarts.
 */
function computeAppProtocolResponseHeaders(reqPath, ext, stat) {
  const normalizedExt = String(ext || path.extname(String(reqPath || ''))).toLowerCase();
  const contentType = MIME_TYPES[normalizedExt] || 'application/octet-stream';
  const cacheControl = getAppProtocolCacheControl(reqPath, normalizedExt);
  const headers = {
    'Content-Type': contentType,
    'Cache-Control': cacheControl,
  };
  if (stat && Number.isFinite(stat.size) && Number.isFinite(stat.mtimeMs)) {
    headers.ETag = `W/"${stat.size}-${Math.floor(stat.mtimeMs)}"`;
    headers['Last-Modified'] = new Date(stat.mtimeMs).toUTCString();
  }
  return headers;
}

/**
 * Computes smart Cache-Control headers for the async `app://` custom protocol.
 * Keeps `no-cache` for index.html & manifests while caching immutable PBR textures,
 * WASM, Draco/Basis decoders, fonts, and bundled GLB assets aggressively offline.
 */
function getAppProtocolCacheControl(reqPath, ext) {
  const normalizedPath = String(reqPath || '').toLowerCase();
  const normalizedExt = String(ext || path.extname(normalizedPath)).toLowerCase();

  if (
    normalizedExt === '.html' ||
    normalizedPath === '/' ||
    normalizedPath.endsWith('/index.html') ||
    normalizedPath.endsWith('manifest.json')
  ) {
    return 'no-cache';
  }

  if (
    IMMUTABLE_ASSET_EXTS.has(normalizedExt) ||
    normalizedPath.startsWith('/assets/') ||
    normalizedPath.startsWith('/draco/') ||
    normalizedPath.startsWith('/basis/') ||
    normalizedPath.startsWith('/models/') ||
    normalizedPath.startsWith('/wasm/') ||
    normalizedPath.startsWith('/fonts/')
  ) {
    return 'public, max-age=31536000, immutable';
  }

  return 'public, max-age=3600';
}

/**
 * Determines whether a Chromium browser shortcut should be intercepted and blocked
 * inside Arscity Desktop so the window behaves strictly like a dedicated PC game.
 * Note: Escape is NEVER blocked here and NEVER exits fullscreen.
 */
function isBlockedBrowserShortcut(input) {
  if (!input || input.type !== 'keyDown') return false;
  const key = String(input.key || '').toLowerCase();
  const code = String(input.code || '').toLowerCase();
  const ctrlOrMeta = Boolean(input.control || input.meta);
  const alt = Boolean(input.alt);

  // Block Ctrl/Cmd + W, T, N, R (close tab, new tab, new window, reload)
  if (ctrlOrMeta && (key === 'w' || key === 't' || key === 'n' || key === 'r')) {
    return true;
  }
  // Block F5 reload
  if (key === 'f5' || code === 'f5') {
    return true;
  }
  // Block Alt+Left / Alt+Right browser history navigation
  if (alt && (key === 'arrowleft' || key === 'arrowright' || code === 'arrowleft' || code === 'arrowright')) {
    return true;
  }
  return false;
}

function listModGlbFilesSync(modsDir) {
  const results = [];
  if (!fs.existsSync(modsDir)) return results;

  const scanDir = (dir, categoryHint) => {
    let entries = [];
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      const fullPath = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        const lower = entry.name.toLowerCase();
        if (!categoryHint && VALID_MOD_CATEGORIES.has(lower)) {
          scanDir(fullPath, lower);
        }
      } else if (entry.isFile() && entry.name.toLowerCase().endsWith('.glb')) {
        let stat;
        try {
          stat = fs.statSync(fullPath);
        } catch {
          continue;
        }
        const relPath = path.relative(modsDir, fullPath).replace(/\\/g, '/');
        const baseName = entry.name.slice(0, -4);
        results.push({
          category: categoryHint || 'auto',
          key: baseName,
          fileName: entry.name,
          relativePath: relPath,
          sizeBytes: stat.size,
          updatedAt: stat.mtimeMs,
        });
      }
    }
  };

  scanDir(modsDir, null);
  results.sort((a, b) => a.relativePath.localeCompare(b.relativePath));
  return results;
}

/**
 * Debounced fs.watch watcher for `Documents\Arscity\Mods\*.glb` auto hot-reload.
 * Cleans up timers and file handles safely via `.close()`.
 */
function createModsFolderWatcher(modsDir, onModsChanged, debounceMs = 350) {
  const watchers = [];
  let debounceTimer = null;
  let closed = false;
  let lastChangedFile = '';

  const scheduleEmit = (changedFile) => {
    if (closed) return;
    if (changedFile) {
      lastChangedFile = String(changedFile).replace(/\\/g, '/');
    }
    if (debounceTimer) clearTimeout(debounceTimer);
    debounceTimer = setTimeout(() => {
      debounceTimer = null;
      if (closed) return;
      try {
        const mods = listModGlbFilesSync(modsDir);
        onModsChanged({
          mods,
          changedFile: lastChangedFile || undefined,
          timestamp: Date.now(),
        });
      } catch {}
    }, Math.max(50, Number(debounceMs) || 350));
  };

  const attachDirWatch = (dirPath, opts, prefix) => {
    try {
      const w = fs.watch(dirPath, opts, (_eventType, filename) => {
        if (closed) return;
        const nameStr = filename ? String(filename) : '';
        if (!nameStr || nameStr.toLowerCase().endsWith('.glb')) {
          scheduleEmit(prefix ? `${prefix}/${nameStr}` : nameStr);
        }
      });
      w.on('error', () => {});
      watchers.push(w);
      return true;
    } catch {
      return false;
    }
  };

  if (fs.existsSync(modsDir)) {
    const recursiveOk = attachDirWatch(modsDir, { recursive: true }, '');
    if (!recursiveOk) {
      attachDirWatch(modsDir, {}, '');
      for (const cat of VALID_MOD_CATEGORIES) {
        const sub = path.join(modsDir, cat);
        if (fs.existsSync(sub)) {
          attachDirWatch(sub, {}, cat);
        }
      }
    }
  }

  return {
    get watcherCount() {
      return watchers.length;
    },
    close() {
      if (closed) return;
      closed = true;
      if (debounceTimer) {
        clearTimeout(debounceTimer);
        debounceTimer = null;
      }
      for (const w of watchers) {
        try {
          w.close();
        } catch {}
      }
      watchers.length = 0;
    },
  };
}

/**
 * Formats a clean native Windows screenshot filename: `Arscity_YYYYMMDD_HHMMSS.png`.
 */
function formatArscityScreenshotFilename(date = new Date(), prefix = 'Arscity') {
  const safePrefix = String(prefix || 'Arscity')
    .trim()
    .replace(/[^a-zA-Z0-9_-]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 32) || 'Arscity';
  const pad2 = (n) => String(n).padStart(2, '0');
  const yyyy = date.getFullYear();
  const mm = pad2(date.getMonth() + 1);
  const dd = pad2(date.getDate());
  const hh = pad2(date.getHours());
  const mi = pad2(date.getMinutes());
  const ss = pad2(date.getSeconds());
  return `${safePrefix}_${yyyy}${mm}${dd}_${hh}${mi}${ss}.png`;
}

const MAX_SCREENSHOT_DATA_URL_LEN = 64 * 1024 * 1024;

/**
 * Retries fs.promises.rename briefly on transient Windows NTFS locks (EPERM / EBUSY / EACCES).
 */
async function renameWithRetryAsync(tempPath, targetPath, maxAttempts = 4) {
  let lastErr = null;
  for (let attempt = 0; attempt < maxAttempts; attempt++) {
    try {
      await fsp.rename(tempPath, targetPath);
      return;
    } catch (err) {
      lastErr = err;
      const code = err && err.code;
      if ((code === 'EPERM' || code === 'EBUSY' || code === 'EACCES') && attempt < maxAttempts - 1) {
        await new Promise((r) => setTimeout(r, 35 * (attempt + 1)));
        continue;
      }
      throw err;
    }
  }
  if (lastErr) throw lastErr;
}

/**
 * Decodes a PNG data URL (or raw base64 PNG) and writes it atomically into `picturesDir`.
 */
async function savePngDataUrlToDiskAsync(picturesDir, dataUrl, options = {}) {
  let tempPath = null;
  try {
    const raw = String(dataUrl || '').trim();
    if (!raw) {
      return { success: false, error: 'Data gambar PNG kosong.' };
    }
    if (raw.length > MAX_SCREENSHOT_DATA_URL_LEN) {
      return { success: false, error: 'Ukuran payload PNG melebihi batas aman (64 MB).' };
    }
    const base64Body = raw.startsWith('data:image/png;base64,')
      ? raw.slice('data:image/png;base64,'.length)
      : raw.replace(/^data:image\/[a-zA-Z0-9.+-]+;base64,/, '');
    const buffer = Buffer.from(base64Body, 'base64');
    // Validate authentic PNG signature bytes (89 50 4E 47 0D 0A 1A 0A)
    if (
      buffer.length < 24 ||
      buffer[0] !== 0x89 ||
      buffer[1] !== 0x50 ||
      buffer[2] !== 0x4e ||
      buffer[3] !== 0x47
    ) {
      return { success: false, error: 'Format gambar bukan PNG valid.' };
    }

    await fsp.mkdir(picturesDir, { recursive: true });
    const baseFileName = formatArscityScreenshotFilename(
      options.date instanceof Date ? options.date : new Date(),
      options.prefix || 'Arscity'
    );
    const baseStem = baseFileName.replace(/\.png$/i, '');
    let fileName = baseFileName;
    let targetPath = resolveSafeChildPath(picturesDir, fileName);
    if (!targetPath) {
      return { success: false, error: 'Path simpan foto tidak valid.' };
    }

    // Preserve exact YYYYMMDD_HHMMSS stem and append _1, _2... when multiple captures hit the same second
    let suffix = 1;
    while (fs.existsSync(targetPath) && suffix < 100) {
      fileName = `${baseStem}_${suffix}.png`;
      targetPath = resolveSafeChildPath(picturesDir, fileName);
      if (!targetPath) {
        return { success: false, error: 'Path simpan foto tidak valid.' };
      }
      suffix++;
    }

    tempPath = `${targetPath}.${process.pid}.${Date.now()}.tmp`;
    await fsp.writeFile(tempPath, buffer);
    await renameWithRetryAsync(tempPath, targetPath);
    tempPath = null;

    return {
      success: true,
      filePath: targetPath,
      fileName,
      folderPath: picturesDir,
      sizeBytes: buffer.length,
    };
  } catch (err) {
    if (tempPath) {
      await fsp.unlink(tempPath).catch(() => {});
    }
    return {
      success: false,
      error: err && err.message ? err.message : 'Gagal menyimpan tangkapan layar PNG.',
    };
  }
}

// Per-saveId async serialization queue so overlapping autosaves never race on temp files
const activeSaveQueues = new Map();

/**
 * Non-blocking async atomic city save (`fs.promises.writeFile` temp -> `fs.promises.rename`)
 * with rolling `.backup.arscity` safety for large 2000m cities without main-thread frame hitching.
 */
function atomicSaveCityFileAsync(savesDir, rawId, jsonString) {
  const safeId = sanitizeSaveId(rawId);
  const queueKey = `${path.resolve(savesDir)}::${safeId}`;
  const prev = activeSaveQueues.get(queueKey) || Promise.resolve();

  const task = prev
    .catch(() => {})
    .then(async () => {
      let tempPath = null;
      try {
        const body = String(jsonString || '');
        if (!body) {
          return { success: false, error: 'Payload simpanan kosong.' };
        }
        await fsp.mkdir(savesDir, { recursive: true });
        const targetPath = resolveSafeChildPath(savesDir, `${safeId}.arscity`);
        const backupPath = resolveSafeChildPath(savesDir, `${safeId}.backup.arscity`);
        const tempName = `${safeId}.${process.pid}.${Date.now()}.${Math.floor(Math.random() * 1e6)}.tmp.arscity`;
        tempPath = resolveSafeChildPath(savesDir, tempName);
        if (!targetPath || !backupPath || !tempPath) {
          tempPath = null;
          return { success: false, error: 'Path simpanan tidak valid.' };
        }

        // Rolling auto-backup before overwriting existing file
        try {
          await fsp.access(targetPath, fs.constants.F_OK);
          await fsp.copyFile(targetPath, backupPath);
        } catch {
          // Primary file does not exist yet
        }

        // Async atomic write via unique temp file -> resilient Windows rename
        await fsp.writeFile(tempPath, body, 'utf8');
        await renameWithRetryAsync(tempPath, targetPath);
        tempPath = null;
        return { success: true, filePath: targetPath };
      } catch (err) {
        if (tempPath) {
          await fsp.unlink(tempPath).catch(() => {});
        }
        return {
          success: false,
          error: err && err.message ? err.message : 'Gagal menulis berkas .arscity.',
        };
      }
    });

  const tracked = task.finally(() => {
    if (activeSaveQueues.get(queueKey) === tracked) {
      activeSaveQueues.delete(queueKey);
    }
  });
  activeSaveQueues.set(queueKey, tracked);
  return tracked;
}

module.exports = {
  normalizeFpsCap,
  sanitizeSaveId,
  resolveSafeChildPath,
  computeGpuCommandLineSwitches,
  resolveGpuShaderCachePaths,
  computeV8AndCacheConfig,
  getAppProtocolCacheControl,
  computeAppProtocolResponseHeaders,
  isBlockedBrowserShortcut,
  listModGlbFilesSync,
  createModsFolderWatcher,
  formatArscityScreenshotFilename,
  savePngDataUrlToDiskAsync,
  atomicSaveCityFileAsync,
};

// Only bootstrap Electron runtime when executed inside Electron main browser process (not plain Node/Vitest/ELECTRON_RUN_AS_NODE)
if (process.versions && process.versions.electron && process.type === 'browser') {
  const { app, BrowserWindow, ipcMain, protocol, shell, Menu } = require('electron');

  // Persistent GPU Shader, Disk, & V8 Bytecode Cache under userData to slash warm startup & shader compile stutter
  const userDataDir = app.getPath('userData');
  const v8CacheConfig = computeV8AndCacheConfig(userDataDir);
  const { diskCacheDir, gpuShaderCacheDir, v8CodeCacheDir } = v8CacheConfig;
  try {
    fs.mkdirSync(diskCacheDir, { recursive: true });
    fs.mkdirSync(gpuShaderCacheDir, { recursive: true });
    fs.mkdirSync(v8CodeCacheDir, { recursive: true });
  } catch {}
  for (const [switchName, switchVal] of v8CacheConfig.valueSwitches) {
    app.commandLine.appendSwitch(switchName, switchVal);
  }

  // Ensure single desktop preferences file in userData
  const prefsPath = path.join(userDataDir, 'desktop-prefs.json');

  function readDesktopPrefs() {
    try {
      if (fs.existsSync(prefsPath)) {
        const parsed = JSON.parse(fs.readFileSync(prefsPath, 'utf8'));
        return {
          fpsCap: normalizeFpsCap(parsed.fpsCap),
          borderlessFullscreen: Boolean(parsed.borderlessFullscreen),
        };
      }
    } catch {}
    return { fpsCap: 0, borderlessFullscreen: false };
  }

  function writeDesktopPrefs(nextPrefs) {
    try {
      fs.mkdirSync(path.dirname(prefsPath), { recursive: true });
      fs.writeFileSync(prefsPath, JSON.stringify(nextPrefs, null, 2), 'utf8');
    } catch {}
  }

  let desktopPrefs = readDesktopPrefs();
  const appliedGpuSwitches = computeGpuCommandLineSwitches(desktopPrefs.fpsCap);
  for (const sw of appliedGpuSwitches) {
    app.commandLine.appendSwitch(sw);
  }

  // Register secure app:// protocol BEFORE app.whenReady() with V8 bytecode codeCache enabled so WASM,
  // Workers, WebGL2, WebGPU, IndexedDB, KTX2 (/basis/), Draco (/draco/), and /assets/ load with zero CORS issues.
  protocol.registerSchemesAsPrivileged([
    {
      scheme: 'app',
      privileges: {
        standard: true,
        secure: true,
        supportFetchAPI: true,
        corsEnabled: true,
        stream: true,
        allowServiceWorkers: true,
        codeCache: v8CacheConfig.appProtocolCodeCache,
      },
    },
  ]);

  function getArscityFolders() {
    const docsRoot = process.env.ARSCITY_DOCUMENTS_DIR
      ? path.resolve(process.env.ARSCITY_DOCUMENTS_DIR)
      : app.getPath('documents');
    const picsRoot = process.env.ARSCITY_PICTURES_DIR
      ? path.resolve(process.env.ARSCITY_PICTURES_DIR)
      : process.env.ARSCITY_DOCUMENTS_DIR
        ? path.join(path.resolve(process.env.ARSCITY_DOCUMENTS_DIR), 'Pictures')
        : app.getPath('pictures');
    const rootDir = path.join(docsRoot, 'Arscity');
    const savesDir = path.join(rootDir, 'Saves');
    const modsDir = path.join(rootDir, 'Mods');
    const picturesDir = path.join(picsRoot, 'Arscity');

    for (const dir of [rootDir, savesDir, modsDir, picturesDir]) {
      try {
        fs.mkdirSync(dir, { recursive: true });
      } catch {}
    }

    // Create category subdirectories & readme inside Mods/ for effortless Blender drop-in
    for (const cat of VALID_MOD_CATEGORIES) {
      try {
        fs.mkdirSync(path.join(modsDir, cat), { recursive: true });
      } catch {}
    }
    const modsReadme = path.join(modsDir, 'README.txt');
    if (!fs.existsSync(modsReadme)) {
      try {
        fs.writeFileSync(
          modsReadme,
          [
            'ARSCITY DESKTOP v11.0 - FOLDER MOD BLENDER (.GLB) AUTO HOT-RELOAD',
            '==================================================================',
            'Letakkan file .glb kustom dari Blender ke subfolder kategori yang sesuai:',
            '  vehicles/  (hatchback.glb, mpv.glb, sedan.glb, shuttle.glb, compact_scooter.glb, maxi_scooter.glb)',
            '  npcs/      (pedestrian_casual.glb, pedestrian_office.glb)',
            '  trees/     (tree_rain.glb, tree_tabebuya_pink.glb, tree_coconut_palm.glb, tree_highland_pine.glb)',
            '  props/     (tugu_nusantara.glb, gapura_nusantara.glb, kios_angkringan.glb, ornate_street_lamp.glb, street_lamp.glb, bench.glb, trash_bin.glb)',
            '  furniture/ (sofa_l.glb, sofa_3seater.glb, bed_king.glb, dining_set.glb, desk_office.glb, bar_counter.glb, plant_monstera.glb)',
            '  buildings/ (house_36.glb, house_54.glb, house_2fl.glb, ruko_3fl.glb, cafe_joglo_kopi.glb, office_tower.glb)',
            '',
            'Auto Hot-Reload AKTIF: Arscity Desktop otomatis memuat ulang file .glb yang baru ditambahkan atau disimpan!',
          ].join('\r\n'),
          'utf8'
        );
      } catch {}
    }

    return { rootDir, savesDir, modsDir, picturesDir, gpuShaderCacheDir };
  }

  const DIST_DIR = path.resolve(__dirname, '..', 'dist');
  const ICON_PATH = path.resolve(__dirname, '..', 'build', 'icon.png');
  let mainWindow = null;
  let activeModsWatcher = null;

  function stopModsWatcher() {
    if (activeModsWatcher) {
      activeModsWatcher.close();
      activeModsWatcher = null;
    }
  }

  function startModsWatcher(modsDir) {
    stopModsWatcher();
    activeModsWatcher = createModsFolderWatcher(
      modsDir,
      (payload) => {
        if (mainWindow && !mainWindow.isDestroyed() && mainWindow.webContents) {
          mainWindow.webContents.send('desktop:mods-changed', payload);
        }
      },
      350
    );
  }

  function registerAppProtocol() {
    protocol.handle('app', async (request) => {
      try {
        const url = new URL(request.url);
        let reqPath = decodeURIComponent(url.pathname || '/');
        if (reqPath === '/' || reqPath === '') {
          reqPath = '/index.html';
        }
        const safePath = resolveSafeChildPath(DIST_DIR, reqPath.replace(/^\/+/, ''));
        if (!safePath) {
          return new Response('Forbidden', { status: 403 });
        }

        let stat = null;
        try {
          stat = await fsp.stat(safePath);
        } catch {
          stat = null;
        }

        if (!stat || stat.isDirectory()) {
          const fallbackIndex = path.join(DIST_DIR, 'index.html');
          if (reqPath === '/index.html') {
            try {
              const body = await fsp.readFile(fallbackIndex);
              return new Response(body, {
                status: 200,
                headers: {
                  'Content-Type': 'text/html; charset=utf-8',
                  'Cache-Control': 'no-cache',
                },
              });
            } catch {
              return new Response('Not Found', { status: 404 });
            }
          }
          return new Response('Not Found', { status: 404 });
        }

        const ext = path.extname(safePath).toLowerCase();
        const headers = computeAppProtocolResponseHeaders(reqPath, ext, stat);
        const data = await fsp.readFile(safePath);
        return new Response(data, {
          status: 200,
          headers,
        });
      } catch (err) {
        return new Response(String(err && err.message ? err.message : 'Protocol Error'), {
          status: 500,
        });
      }
    });
  }

  function createMainWindow() {
    const folders = getArscityFolders();
    const isSmokeTest = process.env.ARSCITY_ELECTRON_SMOKE === '1';

    Menu.setApplicationMenu(null);

    const win = new BrowserWindow({
      width: 1440,
      height: 900,
      minWidth: 1024,
      minHeight: 640,
      title: 'Arscity - Sandbox Arsitektur & Tata Kota Tropis',
      icon: fs.existsSync(ICON_PATH) ? ICON_PATH : undefined,
      backgroundColor: '#07162E',
      autoHideMenuBar: true,
      fullscreenable: true,
      fullscreen: !isSmokeTest && Boolean(desktopPrefs.borderlessFullscreen),
      show: !isSmokeTest,
      webPreferences: {
        preload: path.join(__dirname, 'preload.cjs'),
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
        webSecurity: true,
        backgroundThrottling: false,
        v8CacheOptions: v8CacheConfig.v8CacheOptions,
        spellcheck: v8CacheConfig.spellcheck,
        devTools: Boolean(process.env.ELECTRON_DEV_URL || process.env.ARSCITY_DEVTOOLS === '1'),
      },
    });

    win.setMenuBarVisibility(false);

    win.webContents.on('before-input-event', (event, input) => {
      if (input.type !== 'keyDown') return;

      // F11: True PC Game Borderless Fullscreen toggle (ignore OS key-repeat so holding F11 never flickers)
      if (input.key === 'F11' || input.code === 'F11') {
        event.preventDefault();
        if (input.isAutoRepeat) return;
        const nextFs = !win.isFullScreen();
        win.setFullScreen(nextFs);
        desktopPrefs = { ...desktopPrefs, borderlessFullscreen: nextFs };
        writeDesktopPrefs(desktopPrefs);
        return;
      }

      // Block browser shortcuts (Ctrl+W, Ctrl+T, Ctrl+N, Ctrl+R, F5, Alt+Left/Right)
      if (isBlockedBrowserShortcut(input)) {
        event.preventDefault();
        return;
      }

      // Escape MUST stay strictly inside the game (never exits borderless fullscreen)
    });

    win.on('enter-full-screen', () => {
      win.webContents.send('desktop:fullscreen-changed', true);
    });
    win.on('leave-full-screen', () => {
      win.webContents.send('desktop:fullscreen-changed', false);
    });
    win.on('closed', () => {
      stopModsWatcher();
      mainWindow = null;
    });

    // Prevent external popups from hijacking the game window
    win.webContents.setWindowOpenHandler(({ url }) => {
      if (/^https?:\/\//i.test(url)) {
        shell.openExternal(url).catch(() => {});
      }
      return { action: 'deny' };
    });

    const devUrl = process.env.ELECTRON_DEV_URL;
    if (devUrl) {
      win.loadURL(devUrl);
    } else if (fs.existsSync(path.join(DIST_DIR, 'index.html'))) {
      win.loadURL('app://arscity/index.html');
    } else {
      const fallbackUrl = pathToFileURL(path.join(DIST_DIR, 'index.html')).href;
      win.loadURL(fallbackUrl);
    }

    mainWindow = win;
    startModsWatcher(folders.modsDir);
    return { win, folders };
  }

  function registerIpcHandlers() {
    ipcMain.handle('desktop:get-info', () => {
      const folders = getArscityFolders();
      return {
        isDesktop: true,
        platform: process.platform,
        arch: process.arch,
        appVersion: app.getVersion(),
        electronVersion: process.versions.electron,
        gpuSwitches: appliedGpuSwitches,
        gpuShaderCacheDir,
        v8CacheOptions: v8CacheConfig.v8CacheOptions,
        appProtocolCodeCache: v8CacheConfig.appProtocolCodeCache,
        diskCacheSizeBytes: v8CacheConfig.diskCacheSizeBytes,
        gpuProgramCacheSizeKb: v8CacheConfig.gpuProgramCacheSizeKb,
        modsHotReloadActive: Boolean(activeModsWatcher),
        fpsCap: desktopPrefs.fpsCap,
        isFullscreen: mainWindow ? mainWindow.isFullScreen() : false,
        paths: folders,
      };
    });

    ipcMain.handle('desktop:get-fullscreen', () => {
      return mainWindow ? mainWindow.isFullScreen() : false;
    });

    ipcMain.handle('desktop:set-fullscreen', (_evt, enabled) => {
      const next = Boolean(enabled);
      if (mainWindow) {
        mainWindow.setFullScreen(next);
      }
      desktopPrefs = { ...desktopPrefs, borderlessFullscreen: next };
      writeDesktopPrefs(desktopPrefs);
      return mainWindow ? mainWindow.isFullScreen() : next;
    });

    ipcMain.handle('desktop:toggle-fullscreen', () => {
      const next = mainWindow ? !mainWindow.isFullScreen() : !desktopPrefs.borderlessFullscreen;
      if (mainWindow) {
        mainWindow.setFullScreen(next);
      }
      desktopPrefs = { ...desktopPrefs, borderlessFullscreen: next };
      writeDesktopPrefs(desktopPrefs);
      return mainWindow ? mainWindow.isFullScreen() : next;
    });

    ipcMain.handle('desktop:get-fps-cap', () => {
      return desktopPrefs.fpsCap;
    });

    ipcMain.handle('desktop:set-fps-cap', (_evt, rawCap) => {
      const cap = normalizeFpsCap(rawCap);
      const hadUnlimitedSwitch = appliedGpuSwitches.includes('disable-frame-rate-limit');
      desktopPrefs = { ...desktopPrefs, fpsCap: cap };
      writeDesktopPrefs(desktopPrefs);
      return {
        cap,
        restartRequiredForUnlimited: cap === 0 && !hadUnlimitedSwitch,
      };
    });

    ipcMain.handle('desktop:get-paths', () => {
      return getArscityFolders();
    });

    const openSavesHandler = async () => {
      const { savesDir } = getArscityFolders();
      const errMsg = await shell.openPath(savesDir);
      return { ok: !errMsg, path: savesDir, error: errMsg || undefined };
    };
    ipcMain.handle('desktop:open-project-folder', openSavesHandler);
    ipcMain.handle('desktop:open-saves-folder', openSavesHandler);

    ipcMain.handle('desktop:open-mods-folder', async () => {
      const { modsDir } = getArscityFolders();
      const errMsg = await shell.openPath(modsDir);
      return { ok: !errMsg, path: modsDir, error: errMsg || undefined };
    });

    ipcMain.handle('desktop:open-screenshots-folder', async () => {
      const { picturesDir } = getArscityFolders();
      const errMsg = await shell.openPath(picturesDir);
      return { ok: !errMsg, path: picturesDir, error: errMsg || undefined };
    });

    ipcMain.handle('desktop:save-screenshot', async (_evt, payload) => {
      const { picturesDir } = getArscityFolders();
      const dataUrl = payload && typeof payload === 'object' ? payload.dataUrl : payload;
      const prefix = payload && typeof payload === 'object' ? payload.prefix : 'Arscity';
      const openInExplorer = Boolean(payload && typeof payload === 'object' && payload.openInExplorer);
      const res = await savePngDataUrlToDiskAsync(picturesDir, dataUrl, { prefix });
      if (res.success && openInExplorer && res.filePath) {
        try {
          shell.showItemInFolder(res.filePath);
        } catch {}
      }
      return res;
    });

    ipcMain.handle('desktop:list-saves', async () => {
      const { savesDir } = getArscityFolders();
      const items = [];
      let entries = [];
      try {
        entries = await fsp.readdir(savesDir, { withFileTypes: true });
      } catch {
        return items;
      }
      for (const entry of entries) {
        if (!entry.isFile() || !entry.name.endsWith('.arscity')) continue;
        if (entry.name.endsWith('.backup.arscity') || entry.name.endsWith('.tmp.arscity')) continue;
        const fullPath = path.join(savesDir, entry.name);
        try {
          const [stat, raw] = await Promise.all([
            fsp.stat(fullPath),
            fsp.readFile(fullPath, 'utf8'),
          ]);
          const parsed = JSON.parse(raw);
          const id = entry.name.slice(0, -'.arscity'.length);
          items.push({
            id,
            name: parsed.cityTitle || id,
            filePath: fullPath,
            updatedAt: parsed.timestamp || stat.mtimeMs,
            buildingCount:
              (Array.isArray(parsed.buildings) ? parsed.buildings.length : 0) +
              (Array.isArray(parsed.customBuildings) ? parsed.customBuildings.length : 0),
            roadCount: Array.isArray(parsed.roads?.edges) ? parsed.roads.edges.length : 0,
            lotCount: Array.isArray(parsed.lots) ? parsed.lots.length : 0,
            sizeBytes: stat.size,
          });
        } catch {}
      }
      items.sort((a, b) => b.updatedAt - a.updatedAt);
      return items;
    });

    ipcMain.handle('desktop:save-city', async (_evt, payload) => {
      const { savesDir } = getArscityFolders();
      return atomicSaveCityFileAsync(
        savesDir,
        payload && payload.id,
        payload && payload.jsonString
      );
    });

    ipcMain.handle('desktop:load-city', async (_evt, rawId) => {
      try {
        const { savesDir } = getArscityFolders();
        const safeId = sanitizeSaveId(rawId);
        const targetPath = resolveSafeChildPath(savesDir, `${safeId}.arscity`);
        const backupPath = resolveSafeChildPath(savesDir, `${safeId}.backup.arscity`);
        if (targetPath) {
          try {
            const data = await fsp.readFile(targetPath, 'utf8');
            JSON.parse(data);
            return { success: true, data, filePath: targetPath };
          } catch {
            // Fall through to rolling auto-backup recovery if primary file is missing or corrupt
          }
        }
        if (backupPath) {
          try {
            const backupData = await fsp.readFile(backupPath, 'utf8');
            JSON.parse(backupData);
            return {
              success: true,
              data: backupData,
              filePath: backupPath,
              recoveredFromBackup: true,
            };
          } catch {}
        }
        return { success: false, error: 'Berkas simpanan tidak ditemukan.' };
      } catch (err) {
        return {
          success: false,
          error: err && err.message ? err.message : 'Gagal membaca berkas .arscity.',
        };
      }
    });

    ipcMain.handle('desktop:delete-city', async (_evt, rawId) => {
      try {
        const { savesDir } = getArscityFolders();
        const safeId = sanitizeSaveId(rawId);
        const targetPath = resolveSafeChildPath(savesDir, `${safeId}.arscity`);
        const backupPath = resolveSafeChildPath(savesDir, `${safeId}.backup.arscity`);
        if (targetPath) {
          await fsp.unlink(targetPath).catch(() => {});
        }
        if (backupPath) {
          await fsp.unlink(backupPath).catch(() => {});
        }
        return { success: true };
      } catch (err) {
        return {
          success: false,
          error: err && err.message ? err.message : 'Gagal menghapus berkas .arscity.',
        };
      }
    });

    ipcMain.handle('desktop:list-mod-glbs', () => {
      const { modsDir } = getArscityFolders();
      return listModGlbFilesSync(modsDir);
    });

    ipcMain.handle('desktop:read-mod-glb', async (_evt, relativePath) => {
      try {
        const { modsDir } = getArscityFolders();
        const safePath = resolveSafeChildPath(modsDir, relativePath);
        if (!safePath || !safePath.toLowerCase().endsWith('.glb')) {
          return null;
        }
        const buf = await fsp.readFile(safePath);
        return buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength);
      } catch {
        return null;
      }
    });

    ipcMain.handle('desktop:quit-app', () => {
      stopModsWatcher();
      setImmediate(() => {
        app.quit();
      });
      return { ok: true };
    });
  }

  const gotSingleInstanceLock = app.requestSingleInstanceLock();
  if (!gotSingleInstanceLock && process.env.ARSCITY_ELECTRON_SMOKE !== '1') {
    app.quit();
  } else {
    app.on('second-instance', () => {
      if (mainWindow) {
        if (mainWindow.isMinimized()) mainWindow.restore();
        mainWindow.focus();
      }
    });

    app.on('before-quit', () => {
      stopModsWatcher();
    });

    app.whenReady().then(() => {
      registerAppProtocol();
      registerIpcHandlers();
      const { win } = createMainWindow();

      // Automated smoke test verification hook (exits cleanly with 0 lingering processes)
      if (process.env.ARSCITY_ELECTRON_SMOKE === '1') {
        const smokeErrors = [];
        win.webContents.on('console-message', (details) => {
          const level = details && details.level;
          const isError = level === 'error' || (typeof level === 'number' && level >= 3);
          if (isError) {
            smokeErrors.push(String((details && details.message) || 'Renderer console error'));
          }
        });
        win.webContents.on('did-fail-load', (_e, code, desc, url) => {
          smokeErrors.push(`did-fail-load(${code}): ${desc} [${url}]`);
        });

        const smokeTimeout = setTimeout(() => {
          stopModsWatcher();
          console.error('[arscity-electron-smoke] Timed out waiting for smoke check.');
          app.exit(1);
        }, 25000);

        win.webContents.once('did-finish-load', async () => {
          try {
            // Seed a synthetic mod .glb inside isolated temp Mods/vehicles/ to verify real binary IPC roundtrip
            const { savesDir, modsDir } = getArscityFolders();
            const modSamplePath = path.join(modsDir, 'vehicles', 'hatchback.glb');
            const sampleGlbHeader = Buffer.from([0x67, 0x6c, 0x54, 0x46, 0x02, 0x00, 0x00, 0x00]);
            fs.writeFileSync(modSamplePath, sampleGlbHeader);

            // Allow React root mount to settle
            await new Promise((r) => setTimeout(r, 800));

            const smokeReport = await win.webContents.executeJavaScript(`
              (async () => {
                const bridge = window.arscityDesktop;
                if (!bridge || !bridge.isDesktop) {
                  return { ok: false, reason: 'window.arscityDesktop missing' };
                }
                const info = await bridge.getInfo();
                const paths = await bridge.getPaths();
                const payloadV1 = JSON.stringify({
                  version: '2.0.0',
                  cityTitle: 'Kota Smoke V1',
                  timestamp: Date.now() - 1000,
                  buildings: [],
                  roads: { nodes: [], edges: [] },
                  lots: []
                });
                const payloadV2 = JSON.stringify({
                  version: '2.0.0',
                  cityTitle: 'Kota Smoke V2',
                  timestamp: Date.now(),
                  buildings: [],
                  roads: { nodes: [], edges: [] },
                  lots: []
                });
                const saveRes1 = await bridge.saveNativeCity('smoke_test_city', 'Kota Smoke V1', payloadV1);
                const saveRes2 = await bridge.saveNativeCity('smoke_test_city', 'Kota Smoke V2', payloadV2);
                const loadRes = await bridge.loadNativeCity('smoke_test_city');
                const listRes = await bridge.listNativeSaves();
                const mods = await bridge.listModGlbs();
                const modBytes = mods.length > 0 ? await bridge.readModGlb(mods[0].relativePath) : null;
                const modMagicOk = Boolean(
                  modBytes &&
                  modBytes.byteLength === 8 &&
                  new Uint8Array(modBytes)[0] === 0x67 &&
                  new Uint8Array(modBytes)[3] === 0x46
                );
                // Verify native 1x1 PNG screenshot save to isolated Pictures/Arscity/
                const tinyPng = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
                const shotRes = await bridge.saveScreenshot(tinyPng, { prefix: 'Arscity', openInExplorer: false });
                const capRes = await bridge.setFpsCap(144);
                await bridge.setFpsCap(0);
                const rootMounted = Boolean(document.getElementById('root')?.childElementCount > 0);
                return {
                  ok: Boolean(
                    info.isDesktop &&
                    Array.isArray(info.gpuSwitches) &&
                    info.gpuSwitches.includes('force_high_performance_gpu') &&
                    info.gpuSwitches.includes('enable-unsafe-webgpu') &&
                    info.gpuSwitches.includes('enable-gpu-shader-disk-cache') &&
                    Boolean(info.gpuShaderCacheDir) &&
                    saveRes1.success &&
                    saveRes2.success &&
                    loadRes.success &&
                    loadRes.data &&
                    loadRes.data.includes('Kota Smoke V2') &&
                    listRes.some((s) => s.id === 'smoke_test_city') &&
                    mods.length >= 1 &&
                    modMagicOk &&
                    shotRes && shotRes.success && String(shotRes.fileName || '').startsWith('Arscity_') &&
                    typeof bridge.onModsChanged === 'function' &&
                    typeof bridge.openSavesFolder === 'function' &&
                    typeof bridge.quitApp === 'function' &&
                    capRes.cap === 144 &&
                    rootMounted
                  ),
                  info,
                  paths,
                  saveOk: saveRes1.success && saveRes2.success,
                  loadOk: loadRes.success,
                  modsCount: mods.length,
                  modMagicOk,
                  screenshotSaved: Boolean(shotRes && shotRes.success),
                  screenshotFile: shotRes && shotRes.fileName,
                  rootMounted,
                  fpsCapSet: capRes.cap,
                  nodeIntegrationBlocked: typeof window.require === 'undefined' && typeof window.process === 'undefined',
                };
              })();
            `);

            // Verify rolling .backup.arscity was created and recovers cleanly if primary file is corrupted
            const primaryFile = path.join(savesDir, 'smoke_test_city.arscity');
            const backupFile = path.join(savesDir, 'smoke_test_city.backup.arscity');
            const backupExists = fs.existsSync(backupFile);
            let backupRecoveryOk = false;
            if (backupExists) {
              fs.writeFileSync(primaryFile, '{corrupt_json_simulation', 'utf8');
              const recRes = await win.webContents.executeJavaScript(`
                window.arscityDesktop.loadNativeCity('smoke_test_city')
              `);
              backupRecoveryOk = Boolean(
                recRes && recRes.success && recRes.recoveredFromBackup && String(recRes.data || '').includes('Kota Smoke V1')
              );
            }
            await win.webContents.executeJavaScript(`
              window.arscityDesktop.deleteNativeCity('smoke_test_city')
            `);

            const finalReport = {
              ...smokeReport,
              backupExists,
              backupRecoveryOk,
              rendererErrors: smokeErrors,
              ok: Boolean(smokeReport && smokeReport.ok && backupExists && backupRecoveryOk && smokeErrors.length === 0),
            };
            clearTimeout(smokeTimeout);
            stopModsWatcher();
            console.log('ARSCITY_ELECTRON_SMOKE_RESULT=' + JSON.stringify(finalReport));
            win.destroy();
            app.exit(finalReport.ok && finalReport.nodeIntegrationBlocked ? 0 : 1);
          } catch (err) {
            clearTimeout(smokeTimeout);
            stopModsWatcher();
            console.error('[arscity-electron-smoke] Error:', err);
            win.destroy();
            app.exit(1);
          }
        });
      }
    });

    app.on('window-all-closed', () => {
      stopModsWatcher();
      app.quit();
    });
  }
}
