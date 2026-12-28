import { spawn, execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = path.resolve(__dirname, '..');

function resolveElectronBinary() {
  const packagedExe = path.join(ROOT_DIR, 'dist-desktop', 'win-unpacked', 'Arscity.exe');
  if (process.argv.includes('--packaged') && fs.existsSync(packagedExe)) {
    return { exe: packagedExe, args: [] };
  }
  const localElectron = path.join(
    ROOT_DIR,
    'node_modules',
    'electron',
    'dist',
    process.platform === 'win32' ? 'electron.exe' : 'electron'
  );
  if (!fs.existsSync(localElectron)) {
    throw new Error(`Electron binary not found at ${localElectron}`);
  }
  return { exe: localElectron, args: [path.join(ROOT_DIR, 'electron', 'main.cjs')] };
}

function killTree(pid) {
  if (!pid) return;
  try {
    if (process.platform === 'win32') {
      execFileSync('taskkill', ['/PID', String(pid), '/T', '/F'], { stdio: 'ignore' });
    } else {
      process.kill(pid, 'SIGKILL');
    }
  } catch {}
}

async function main() {
  const distIndex = path.join(ROOT_DIR, 'dist', 'index.html');
  if (!fs.existsSync(distIndex)) {
    throw new Error('dist/index.html missing. Run `npm run build` before Electron smoke test.');
  }

  const tmpDocs = fs.mkdtempSync(path.join(os.tmpdir(), 'arscity-electron-smoke-'));
  const { exe, args } = resolveElectronBinary();
  console.log(`[electron-smoke] Launching ${path.relative(ROOT_DIR, exe)} (isolated docs: ${tmpDocs})`);

  let stdout = '';
  let stderr = '';
  const childEnv = {
    ...process.env,
    ARSCITY_ELECTRON_SMOKE: '1',
    ARSCITY_DOCUMENTS_DIR: tmpDocs,
  };
  delete childEnv.ELECTRON_RUN_AS_NODE;

  const proc = spawn(exe, args, {
    cwd: ROOT_DIR,
    env: childEnv,
    stdio: ['ignore', 'pipe', 'pipe'],
  });

  proc.stdout.on('data', (d) => {
    stdout += d.toString();
  });
  proc.stderr.on('data', (d) => {
    stderr += d.toString();
  });

  const exitCode = await new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      killTree(proc.pid);
      reject(new Error('Electron smoke test timed out after 30s'));
    }, 30000);
    proc.once('exit', (code) => {
      clearTimeout(timer);
      resolve(code ?? 1);
    });
    proc.once('error', (err) => {
      clearTimeout(timer);
      reject(err);
    });
  });

  // Clean up temporary isolated Documents directory
  try {
    fs.rmSync(tmpDocs, { recursive: true, force: true });
  } catch {}

  const match = stdout.match(/ARSCITY_ELECTRON_SMOKE_RESULT=(\{.*\})/);
  if (!match) {
    console.error('[electron-smoke] Missing ARSCITY_ELECTRON_SMOKE_RESULT in stdout.');
    if (stdout) console.error('STDOUT:', stdout.slice(-2000));
    if (stderr) console.error('STDERR:', stderr.slice(-2000));
    process.exit(1);
  }

  const result = JSON.parse(match[1]);
  console.log('[electron-smoke] Result:', JSON.stringify(result, null, 2));

  if (
    exitCode !== 0 ||
    !result.ok ||
    !result.nodeIntegrationBlocked ||
    !result.backupExists ||
    !result.backupRecoveryOk ||
    !result.modMagicOk ||
    !result.rootMounted ||
    (Array.isArray(result.rendererErrors) && result.rendererErrors.length > 0)
  ) {
    console.error(`[electron-smoke] FAILED (exitCode=${exitCode})`);
    process.exit(1);
  }

  console.log('[electron-smoke] PASS — preload IPC, GPU switches, atomic saves + backup recovery, Mods .glb read, React boot (0 console errors), contextIsolation & clean exit verified.');
}

main().catch((err) => {
  console.error('[electron-smoke] FATAL:', err);
  process.exit(1);
});
