import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = path.resolve(__dirname, '..');

const electronExe = path.join(
  ROOT_DIR,
  'node_modules',
  'electron',
  'dist',
  process.platform === 'win32' ? 'electron.exe' : 'electron'
);

if (!fs.existsSync(electronExe)) {
  console.error(`[arscity-desktop] Electron binary not found at ${electronExe}. Run "npm install" first.`);
  process.exit(1);
}

const env = { ...process.env };
delete env.ELECTRON_RUN_AS_NODE;

const child = spawn(electronExe, [path.join(ROOT_DIR, 'electron', 'main.cjs'), ...process.argv.slice(2)], {
  cwd: ROOT_DIR,
  env,
  stdio: 'inherit',
});

child.on('exit', (code) => {
  process.exit(code ?? 0);
});
