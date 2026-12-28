'use strict';

const fs = require('node:fs');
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
  ];
  if (normalizeFpsCap(fpsCap) === 0) {
    switches.push('disable-frame-rate-limit');
  }
  return switches;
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

module.exports = {
  normalizeFpsCap,
  sanitizeSaveId,
  resolveSafeChildPath,
  computeGpuCommandLineSwitches,
  isBlockedBrowserShortcut,
  listModGlbFilesSync,
};

// Only bootstrap Electron runtime when executed inside Electron main browser process (not plain Node/Vitest/ELECTRON_RUN_AS_NODE)
if (process.versions && process.versions.electron && process.type === 'browser') {
  const { app, BrowserWindow, ipcMain, protocol, shell, Menu } = require('electron');

  // Ensure single desktop preferences file in userData
  const prefsPath = path.join(app.getPath('userData'), 'desktop-prefs.json');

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

  // Register secure app:// protocol BEFORE app.whenReady() so WASM, Workers, WebGL2, WebGPU, IndexedDB,
  // KTX2 (/basis/), Draco (/draco/), and /assets/ resolve cleanly without file:// CORS restrictions.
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
      },
    },
  ]);

  function getArscityFolders() {
    const docsRoot = process.env.ARSCITY_DOCUMENTS_DIR
      ? path.resolve(process.env.ARSCITY_DOCUMENTS_DIR)
      : app.getPath('documents');
    const rootDir = path.join(docsRoot, 'Arscity');
    const savesDir = path.join(rootDir, 'Saves');
    const modsDir = path.join(rootDir, 'Mods');

    for (const dir of [rootDir, savesDir, modsDir]) {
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
            'ARSCITY DESKTOP - FOLDER MOD BLENDER (.GLB)',
            '==========================================',
            'Letakkan file .glb kustom dari Blender ke subfolder kategori yang sesuai:',
            '  vehicles/  (hatchback.glb, mpv.glb, sedan.glb, shuttle.glb, compact_scooter.glb, maxi_scooter.glb)',
            '  npcs/      (pedestrian_casual.glb, pedestrian_office.glb)',
            '  trees/     (tree_rain.glb, tree_tabebuya_pink.glb, tree_coconut_palm.glb, tree_highland_pine.glb)',
            '  props/     (street_lamp.glb, bench.glb, trash_bin.glb)',
            '  furniture/ (sofa_l.glb, sofa_3seater.glb, bed_king.glb, dining_set.glb, desk_office.glb, bar_counter.glb, plant_monstera.glb)',
            '  buildings/ (house_36.glb, house_54.glb, house_2fl.glb, ruko_3fl.glb, cafe_joglo_kopi.glb, office_tower.glb)',
            '',
            'Klik "Muat Ulang Aset GLB" di Pengaturan Kota setelah menambah atau memperbarui file .glb.',
          ].join('\r\n'),
          'utf8'
        );
      } catch {}
    }

    return { rootDir, savesDir, modsDir };
  }

  const DIST_DIR = path.resolve(__dirname, '..', 'dist');
  const ICON_PATH = path.resolve(__dirname, '..', 'build', 'icon.png');
  let mainWindow = null;

  function registerAppProtocol() {
    protocol.handle('app', async (request) => {
      try {
        const url = new URL(request.url);
        let reqPath = decodeURIComponent(url.pathname || '/');
        if (reqPath === '/' || reqPath === '') {
          reqPath = '/index.html';
        }
        const safePath = resolveSafeChildPath(DIST_DIR, reqPath.replace(/^\/+/, ''));
        if (!safePath || !fs.existsSync(safePath) || fs.statSync(safePath).isDirectory()) {
          const fallbackIndex = path.join(DIST_DIR, 'index.html');
          if (reqPath === '/index.html' && fs.existsSync(fallbackIndex)) {
            const body = fs.readFileSync(fallbackIndex);
            return new Response(body, {
              status: 200,
              headers: { 'Content-Type': 'text/html; charset=utf-8' },
            });
          }
          return new Response('Not Found', { status: 404 });
        }
        const ext = path.extname(safePath).toLowerCase();
        const contentType = MIME_TYPES[ext] || 'application/octet-stream';
        const data = fs.readFileSync(safePath);
        return new Response(data, {
          status: 200,
          headers: {
            'Content-Type': contentType,
            'Cache-Control': 'no-cache',
          },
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

    ipcMain.handle('desktop:open-project-folder', async () => {
      const { savesDir } = getArscityFolders();
      const errMsg = await shell.openPath(savesDir);
      return { ok: !errMsg, path: savesDir, error: errMsg || undefined };
    });

    ipcMain.handle('desktop:open-mods-folder', async () => {
      const { modsDir } = getArscityFolders();
      const errMsg = await shell.openPath(modsDir);
      return { ok: !errMsg, path: modsDir, error: errMsg || undefined };
    });

    ipcMain.handle('desktop:list-saves', () => {
      const { savesDir } = getArscityFolders();
      const items = [];
      let entries = [];
      try {
        entries = fs.readdirSync(savesDir, { withFileTypes: true });
      } catch {
        return items;
      }
      for (const entry of entries) {
        if (!entry.isFile() || !entry.name.endsWith('.arscity')) continue;
        if (entry.name.endsWith('.backup.arscity')) continue;
        const fullPath = path.join(savesDir, entry.name);
        try {
          const stat = fs.statSync(fullPath);
          const raw = fs.readFileSync(fullPath, 'utf8');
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

    ipcMain.handle('desktop:save-city', (_evt, payload) => {
      try {
        const { savesDir } = getArscityFolders();
        const safeId = sanitizeSaveId(payload && payload.id);
        const jsonString = String((payload && payload.jsonString) || '');
        if (!jsonString) {
          return { success: false, error: 'Payload simpanan kosong.' };
        }
        const targetPath = resolveSafeChildPath(savesDir, `${safeId}.arscity`);
        const backupPath = resolveSafeChildPath(savesDir, `${safeId}.backup.arscity`);
        const tempPath = resolveSafeChildPath(savesDir, `${safeId}.tmp.arscity`);
        if (!targetPath || !backupPath || !tempPath) {
          return { success: false, error: 'Path simpanan tidak valid.' };
        }
        // Rolling auto-backup before overwriting existing file
        if (fs.existsSync(targetPath)) {
          try {
            fs.copyFileSync(targetPath, backupPath);
          } catch {}
        }
        // Atomic write via temp file + rename so crashes mid-save never corrupt user city files
        fs.writeFileSync(tempPath, jsonString, 'utf8');
        fs.renameSync(tempPath, targetPath);
        return { success: true, filePath: targetPath };
      } catch (err) {
        return {
          success: false,
          error: err && err.message ? err.message : 'Gagal menulis berkas .arscity.',
        };
      }
    });

    ipcMain.handle('desktop:load-city', (_evt, rawId) => {
      try {
        const { savesDir } = getArscityFolders();
        const safeId = sanitizeSaveId(rawId);
        const targetPath = resolveSafeChildPath(savesDir, `${safeId}.arscity`);
        const backupPath = resolveSafeChildPath(savesDir, `${safeId}.backup.arscity`);
        if (targetPath && fs.existsSync(targetPath)) {
          try {
            const data = fs.readFileSync(targetPath, 'utf8');
            JSON.parse(data);
            return { success: true, data, filePath: targetPath };
          } catch {
            // Fall through to rolling auto-backup recovery if primary file is corrupt
          }
        }
        if (backupPath && fs.existsSync(backupPath)) {
          const backupData = fs.readFileSync(backupPath, 'utf8');
          JSON.parse(backupData);
          return {
            success: true,
            data: backupData,
            filePath: backupPath,
            recoveredFromBackup: true,
          };
        }
        return { success: false, error: 'Berkas simpanan tidak ditemukan.' };
      } catch (err) {
        return {
          success: false,
          error: err && err.message ? err.message : 'Gagal membaca berkas .arscity.',
        };
      }
    });

    ipcMain.handle('desktop:delete-city', (_evt, rawId) => {
      try {
        const { savesDir } = getArscityFolders();
        const safeId = sanitizeSaveId(rawId);
        const targetPath = resolveSafeChildPath(savesDir, `${safeId}.arscity`);
        const backupPath = resolveSafeChildPath(savesDir, `${safeId}.backup.arscity`);
        if (targetPath && fs.existsSync(targetPath)) fs.unlinkSync(targetPath);
        if (backupPath && fs.existsSync(backupPath)) fs.unlinkSync(backupPath);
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

    ipcMain.handle('desktop:read-mod-glb', (_evt, relativePath) => {
      try {
        const { modsDir } = getArscityFolders();
        const safePath = resolveSafeChildPath(modsDir, relativePath);
        if (!safePath || !safePath.toLowerCase().endsWith('.glb') || !fs.existsSync(safePath)) {
          return null;
        }
        const buf = fs.readFileSync(safePath);
        return buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength);
      } catch {
        return null;
      }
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

    app.whenReady().then(() => {
      registerAppProtocol();
      registerIpcHandlers();
      const { win } = createMainWindow();

      // Automated smoke test verification hook (exits cleanly with 0 lingering processes)
      if (process.env.ARSCITY_ELECTRON_SMOKE === '1') {
        const smokeErrors = [];
        win.webContents.on('console-message', (_e, level, message) => {
          if (level >= 3) {
            smokeErrors.push(String(message));
          }
        });
        win.webContents.on('did-fail-load', (_e, code, desc, url) => {
          smokeErrors.push(`did-fail-load(${code}): ${desc} [${url}]`);
        });

        const smokeTimeout = setTimeout(() => {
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
                const capRes = await bridge.setFpsCap(144);
                await bridge.setFpsCap(0);
                const rootMounted = Boolean(document.getElementById('root')?.childElementCount > 0);
                return {
                  ok: Boolean(
                    info.isDesktop &&
                    Array.isArray(info.gpuSwitches) &&
                    info.gpuSwitches.includes('force_high_performance_gpu') &&
                    info.gpuSwitches.includes('enable-unsafe-webgpu') &&
                    saveRes1.success &&
                    saveRes2.success &&
                    loadRes.success &&
                    loadRes.data &&
                    loadRes.data.includes('Kota Smoke V2') &&
                    listRes.some((s) => s.id === 'smoke_test_city') &&
                    mods.length >= 1 &&
                    modMagicOk &&
                    capRes.cap === 144 &&
                    rootMounted
                  ),
                  info,
                  paths,
                  saveOk: saveRes1.success && saveRes2.success,
                  loadOk: loadRes.success,
                  modsCount: mods.length,
                  modMagicOk,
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
            console.log('ARSCITY_ELECTRON_SMOKE_RESULT=' + JSON.stringify(finalReport));
            win.destroy();
            app.exit(finalReport.ok && finalReport.nodeIntegrationBlocked ? 0 : 1);
          } catch (err) {
            clearTimeout(smokeTimeout);
            console.error('[arscity-electron-smoke] Error:', err);
            win.destroy();
            app.exit(1);
          }
        });
      }
    });

    app.on('window-all-closed', () => {
      app.quit();
    });
  }
}
