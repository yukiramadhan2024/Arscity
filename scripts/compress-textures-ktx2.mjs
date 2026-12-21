#!/usr/bin/env node
/**
 * Arscity v6.3 — Offline KTX2 / Basis Universal Texture Compressor
 *
 * Converts existing 2K/1K CC0 JPG textures in `public/assets/textures/` into
 * GPU-compressed `.ktx2` files:
 *   - Albedo (`color.jpg`): ETC1S (sRGB) for compact VRAM & fast loading
 *   - Data maps (`normal.jpg`, `roughness.jpg`, `ao.jpg`): UASTC + Zstandard (Linear)
 *
 * Preserves all original JPG files untouched as seamless fallback.
 * If `toktx` (Khronos KTX-Software) is not installed on PATH, prints clear
 * installation guidance and exits cleanly with status code 0.
 */

import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

const MANIFEST_PATH = path.resolve(process.cwd(), 'public', 'assets', 'textures', 'manifest.json');

function hasToktx() {
  const probe = spawnSync('toktx', ['--version'], {
    encoding: 'utf8',
    shell: process.platform === 'win32',
  });
  return probe.status === 0;
}

function printInstallGuide() {
  console.log('[compress:ktx2] Perangkat CLI "toktx" (Khronos KTX-Software) tidak ditemukan di PATH.');
  console.log('[compress:ktx2] Build Arscity tetap aman: MaterialLibrary otomatis memakai 26 paket JPG CC0 2K/1K.');
  console.log('');
  console.log('Panduan instalasi opsional untuk mengaktifkan kompresi VRAM KTX2:');
  console.log('  1. Unduh rilis resmi: https://github.com/KhronosGroup/KTX-Software/releases');
  console.log('  2. Windows: jalankan installer KTX-Software lalu pastikan folder bin/ masuk ke PATH.');
  console.log('  3. macOS:   brew install khronosgroup/ktx-software/ktx-software');
  console.log('  4. Linux:   pasang paket .deb/.rpm dari halaman rilis Khronos.');
  console.log('  5. Setelah terpasang, jalankan ulang: npm run compress:ktx2');
}

function main() {
  if (!fs.existsSync(MANIFEST_PATH)) {
    console.error(`[compress:ktx2] Manifest tidak ditemukan: ${MANIFEST_PATH}`);
    process.exit(1);
  }

  if (!hasToktx()) {
    printInstallGuide();
    process.exit(0);
  }

  const raw = fs.readFileSync(MANIFEST_PATH, 'utf8');
  const manifest = JSON.parse(raw);
  const materials = manifest.materials || {};

  let converted = 0;
  let failed = 0;

  for (const [packName, meta] of Object.entries(materials)) {
    const files = meta.files || {};
    const ktx2Files = {};

    for (const [channel, relUrl] of Object.entries(files)) {
      if (typeof relUrl !== 'string' || !relUrl.toLowerCase().endsWith('.jpg')) continue;

      const srcAbs = path.resolve(process.cwd(), 'public', relUrl.replace(/^\//, ''));
      if (!fs.existsSync(srcAbs)) continue;

      const dstRel = relUrl.replace(/\.jpg$/i, '.ktx2');
      const dstAbs = path.resolve(process.cwd(), 'public', dstRel.replace(/^\//, ''));

      const isAlbedo = channel === 'color' || channel === 'albedo';
      const args = isAlbedo
        ? ['--t2', '--genmipmap', '--encode', 'etc1s', '--clevel', '2', '--qlevel', '160', '--assign_oetf', 'srgb', dstAbs, srcAbs]
        : ['--t2', '--genmipmap', '--encode', 'uastc', '--uastc_quality', '2', '--zcmp', '18', '--assign_oetf', 'linear', dstAbs, srcAbs];

      if (channel === 'normal') {
        args.splice(args.length - 2, 0, '--normal_mode');
      }

      const res = spawnSync('toktx', args, {
        encoding: 'utf8',
        shell: process.platform === 'win32',
      });

      if (res.status === 0 && fs.existsSync(dstAbs)) {
        ktx2Files[channel] = dstRel;
        converted++;
      } else {
        failed++;
        console.warn(`[compress:ktx2] Gagal mengonversi ${packName}.${channel}: ${res.stderr || res.stdout || 'unknown error'}`);
      }
    }

    if (Object.keys(ktx2Files).length > 0) {
      meta.ktx2Files = ktx2Files;
    }
  }

  manifest.ktx2GeneratedAt = new Date().toISOString();
  fs.writeFileSync(MANIFEST_PATH, `${JSON.stringify(manifest, null, 2)}\n`, 'utf8');
  console.log(`[compress:ktx2] Selesai: ${converted} berkas KTX2 dibuat, ${failed} gagal. JPG asli dipertahankan.`);
}

main();
