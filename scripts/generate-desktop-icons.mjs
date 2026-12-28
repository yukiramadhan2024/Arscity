import { chromium } from 'playwright-core';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = path.resolve(__dirname, '..');
const BUILD_DIR = path.join(ROOT_DIR, 'build');

function findLocalBrowserExecutable() {
  const candidates = [
    process.env.PLAYWRIGHT_CHROME_PATH,
    'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
    'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
  ].filter(Boolean);
  for (const p of candidates) {
    if (fs.existsSync(p)) return p;
  }
  throw new Error('No local Chrome or Edge binary found to rasterize Arscity desktop icon.');
}

// Official Arscity Matte Pastel Isometric Monogram (ArscityLogo.tsx / DESIGN.md v7.1)
const ARSCITY_ICON_SVG = `<svg xmlns="http://www.w3.org/2000/svg" width="512" height="512" viewBox="0 0 40 40" fill="none">
  <rect x="1.5" y="1.5" width="37" height="37" rx="9" fill="#072D59" stroke="#DBF2FC" stroke-opacity="0.32" stroke-width="1.4"/>
  <path d="M7 34.5V13.5L20 6V24.5L7 34.5Z" fill="#DBF2FC"/>
  <path d="M33 34.5V13.5L20 6V24.5L33 34.5Z" fill="#8ECAE6" fill-opacity="0.90"/>
  <path d="M4.5 23.5L20 14.5L35.5 23.5L20 32.5L4.5 23.5Z" fill="#FD6E8E"/>
  <path d="M15 23.5L20 20.5L25 23.5L20 26.5L15 23.5Z" fill="#072D59"/>
</svg>`;

function packIcoFromPngBuffers(entries) {
  const header = Buffer.alloc(6);
  header.writeUInt16LE(0, 0); // reserved
  header.writeUInt16LE(1, 2); // type = ICO
  header.writeUInt16LE(entries.length, 4);

  const dirBuffers = [];
  let offset = 6 + entries.length * 16;
  for (const { size, png } of entries) {
    const dir = Buffer.alloc(16);
    dir.writeUInt8(size >= 256 ? 0 : size, 0);
    dir.writeUInt8(size >= 256 ? 0 : size, 1);
    dir.writeUInt8(0, 2);
    dir.writeUInt8(0, 3);
    dir.writeUInt16LE(1, 4);
    dir.writeUInt16LE(32, 6);
    dir.writeUInt32LE(png.length, 8);
    dir.writeUInt32LE(offset, 12);
    dirBuffers.push(dir);
    offset += png.length;
  }

  return Buffer.concat([header, ...dirBuffers, ...entries.map((e) => e.png)]);
}

async function main() {
  fs.mkdirSync(BUILD_DIR, { recursive: true });
  const browser = await chromium.launch({
    executablePath: findLocalBrowserExecutable(),
    headless: true,
    args: ['--no-sandbox', '--disable-gpu-sandbox'],
  });

  try {
    const sizes = [16, 32, 48, 64, 128, 256, 512];
    const rendered = [];

    for (const size of sizes) {
      const page = await browser.newPage({
        viewport: { width: size, height: size },
        deviceScaleFactor: 1,
      });
      await page.setContent(
        `<!doctype html><html><body style="margin:0;padding:0;background:transparent;width:${size}px;height:${size}px;overflow:hidden;">${ARSCITY_ICON_SVG.replace(
          'width="512" height="512"',
          `width="${size}" height="${size}"`
        )}</body></html>`
      );
      const png = await page.screenshot({ type: 'png', omitBackground: true });
      rendered.push({ size, png });
      await page.close();
    }

    const png512 = rendered.find((r) => r.size === 512).png;
    fs.writeFileSync(path.join(BUILD_DIR, 'icon.png'), png512);

    const icoEntries = rendered.filter((r) => r.size <= 256);
    const icoBuffer = packIcoFromPngBuffers(icoEntries);
    fs.writeFileSync(path.join(BUILD_DIR, 'icon.ico'), icoBuffer);

    console.log(
      `[generate-desktop-icons] Generated build/icon.png (${png512.length} bytes) and build/icon.ico (${icoBuffer.length} bytes, ${icoEntries.length} sizes)`
    );
  } finally {
    await browser.close();
  }
}

main().catch((err) => {
  console.error('[generate-desktop-icons] Failed:', err);
  process.exit(1);
});
