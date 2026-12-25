import { chromium } from 'playwright-core';
import { spawn, execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = path.resolve(__dirname, '..');
const OUT_DIR = path.join(ROOT_DIR, '.audit-screenshots');
const PORT = 5173;
const BASE_URL = `http://localhost:${PORT}`;

const gateArg = process.argv.find((a) => a.startsWith('--gate='));
const SELECTED_GATE = gateArg ? gateArg.split('=')[1] : 'all';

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
  throw new Error('No local Chrome or Edge binary found. Set PLAYWRIGHT_CHROME_PATH.');
}

async function waitForHttp(url, timeoutMs = 25000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      const res = await fetch(url);
      if (res.ok) return true;
    } catch {}
    await new Promise((r) => setTimeout(r, 350));
  }
  throw new Error(`Timed out waiting for Vite server at ${url}`);
}

function killProcessTree(proc) {
  if (!proc || !proc.pid) return;
  try {
    if (process.platform === 'win32') {
      execFileSync('taskkill', ['/PID', String(proc.pid), '/T', '/F'], {
        stdio: 'ignore',
      });
    } else {
      proc.kill('SIGTERM');
    }
  } catch {}
}

async function waitFrames(page, frames = 6) {
  await page.evaluate(
    (n) =>
      new Promise((resolve) => {
        let count = 0;
        const tick = () => {
          count++;
          if (count >= n) resolve();
          else requestAnimationFrame(tick);
        };
        requestAnimationFrame(tick);
      }),
    frames
  );
}

async function snap(page, filename) {
  await waitFrames(page, 6);
  const fullPath = path.join(OUT_DIR, filename);
  await page.screenshot({ path: fullPath, type: 'png' });
  console.log(`[visual-audit] Saved ${path.relative(ROOT_DIR, fullPath)}`);
  return fullPath;
}

async function runGate1(page, report) {
  console.log('\n--- Running GATE 1 Visual Audit ---');
  await page.evaluate(async () => {
    await window.__arscityDebug.loadMap('malioboro');
    window.__arscityDebug.clearSelection();
    window.__arscityDebug.setTimeOfDay(10.5);
  });
  await waitFrames(page, 18);

  const stats = await page.evaluate(() => window.__arscityDebug.getWorldAuditStats());
  report.gate1 = { stats };
  console.log('[visual-audit] Gate 1 World Stats:', JSON.stringify({
    halteCount: stats.halteCount,
    halteAsphaltOverlaps: stats.halteAsphaltOverlaps,
    signalJunctionCount: stats.signalJunctionCount,
    signalPolesOnAsphalt: stats.signalPolesOnAsphalt,
    signalMultiLitAxes: stats.signalMultiLitAxes,
    signalDoubleHeadPoles: stats.signalDoubleHeadPoles,
    trafficCount: stats.trafficCount,
    trafficMaxGroundDeltaM: stats.trafficMaxGroundDeltaM,
    trafficMedianOverlaps: stats.trafficMedianOverlaps,
    parkedVehicleCount: stats.parkedVehicleCount,
    parkedBuildingIntersections: stats.parkedBuildingIntersections,
    pedestrianCount: stats.pedestrianCount,
    pedestrianMaxGroundDeltaM: stats.pedestrianMaxGroundDeltaM,
  }, null, 2));

  // 1a. Street overview
  await page.evaluate(() => {
    window.__arscityDebug.setOrbitCamera([36, 22, 42], [0, 1.5, 0]);
  });
  await snap(page, 'g1_01_street_overview.png');

  // 1b. Halte BRT close-up
  if (stats.haltes.length > 0) {
    const h = stats.haltes[0];
    await page.evaluate((halte) => {
      const fwdX = Math.sin(halte.yaw);
      const fwdZ = Math.cos(halte.yaw);
      const sideX = Math.cos(halte.yaw);
      const sideZ = -Math.sin(halte.yaw);
      window.__arscityDebug.setOrbitCamera(
        [halte.x + fwdX * 12 + sideX * 9, halte.y + 4.8, halte.z + fwdZ * 12 + sideZ * 9],
        [halte.x, halte.y + 1.4, halte.z]
      );
    }, h);
    await snap(page, 'g1_02_halte_closeup.png');
  }

  // 1c. APILL Traffic Light close-up (force EW_GREEN so EW is Green & NS is Red — verify 1 color per axis & 0 on zebra!)
  if (stats.signalIntersections.length > 0) {
    const j = stats.signalIntersections[0];
    await page.evaluate((jx) => {
      window.__arscityDebug.setSignalPhaseOverride(0); // EW_GREEN, NS_RED
      window.__arscityDebug.setOrbitCamera([jx.x - 24, 9.5, jx.z + 28], [jx.x, 3.2, jx.z]);
    }, j);
    await snap(page, 'g1_03_traffic_light_closeup.png');
    await page.evaluate(() => window.__arscityDebug.setSignalPhaseOverride(null));
  }

  // 1d. Ground contact low-angle close-up of AI traffic & pedestrians
  await page.evaluate(() => {
    const eng = window.__arscityDebug.getEngine();
    const firstCar = eng.ambientTrafficSystem.agents[0];
    if (firstCar) {
      const cx = firstCar.position.x;
      const cy = firstCar.position.y;
      const cz = firstCar.position.z;
      window.__arscityDebug.setOrbitCamera([cx + 7.5, cy + 1.65, cz + 7.5], [cx, cy + 0.85, cz]);
    } else {
      window.__arscityDebug.setOrbitCamera([18, 2.2, 20], [0, 0.8, 0]);
    }
  });
  await snap(page, 'g1_07_ground_contact_closeup.png');

  // 1e. Scooter turning LEFT (W+A) staying 100% on wide dark arterial asphalt (x: 3.0 -> ~8.5 inside [1.25, 13.0])
  const leftTurn = await page.evaluate(() => {
    window.__arscityDebug.setTrafficEnabled(false);
    const eng = window.__arscityDebug.getEngine();
    const y = eng.terrain.getExactGroundSupportY(3.0, -66, 'asphalt');
    const start = window.__arscityDebug.mountVehicle('compact_scooter', [3.0, y, -66], 0, 0x8da9c4);
    window.__arscityDebug.stepDriving({ throttle: 1, steer: 0 }, 18, 0.03);
    const afterLeft = window.__arscityDebug.stepDriving({ throttle: 1, steer: 1 }, 13, 0.03);
    return { startYaw: start.headingYaw, ...afterLeft };
  });
  report.gate1.scooterLeftTurn = leftTurn;
  await snap(page, 'g1_04_scooter_turn_left.png');

  // 1f. Scooter turning RIGHT (W+D) staying 100% on wide dark arterial asphalt (x: 10.5 -> ~5.0 inside [1.25, 13.0])
  const rightTurn = await page.evaluate(() => {
    const eng = window.__arscityDebug.getEngine();
    const y = eng.terrain.getExactGroundSupportY(10.5, -66, 'asphalt');
    const start = window.__arscityDebug.mountVehicle('compact_scooter', [10.5, y, -66], 0, 0x8da9c4);
    window.__arscityDebug.stepDriving({ throttle: 1, steer: 0 }, 18, 0.03);
    const afterRight = window.__arscityDebug.stepDriving({ throttle: 1, steer: -1 }, 13, 0.03);
    return { startYaw: start.headingYaw, ...afterRight };
  });
  report.gate1.scooterRightTurn = rightTurn;
  await snap(page, 'g1_05_scooter_turn_right.png');

  // 1g. Car handbrake drift (W + A + Space > 18 km/h) staying 100% on dark asphalt -> bold skidmarks + tire smoke + slip angle
  const driftState = await page.evaluate(() => {
    const eng = window.__arscityDebug.getEngine();
    const y = eng.terrain.getExactGroundSupportY(3.2, -74, 'asphalt');
    window.__arscityDebug.mountVehicle('sedan', [3.2, y, -74], 0, 0x7c414b);
    window.__arscityDebug.stepDriving({ throttle: 1, boost: true, steer: 0 }, 28, 0.03);
    const drifting = window.__arscityDebug.stepDriving({ throttle: 1, steer: 1, handbrake: true }, 18, 0.03);
    return drifting;
  });
  report.gate1.carDrift = driftState;
  await snap(page, 'g1_06_car_drift.png');

  await page.evaluate(() => {
    window.__arscityDebug.exitVehicle();
    window.__arscityDebug.setTrafficEnabled(true);
    window.__arscityDebug.setCameraMode('orbit');
  });
}

async function runGate2(page, report) {
  console.log('\n--- Running GATE 2 Visual Audit ---');
  await page.evaluate(async () => {
    await window.__arscityDebug.loadMap('malioboro');
    window.__arscityDebug.clearSelection();
    window.__arscityDebug.setTimeOfDay(10.5);
  });
  await waitFrames(page, 16);

  // 2a. 3m Close-up of Multi-Material Hard-Surface PBR Sedan + Hatchback cleanly on dark asphalt (strictly outside green center median!)
  await page.evaluate(() => {
    const eng = window.__arscityDebug.getEngine();
    window.__arscityDebug.exitVehicle();
    const y = eng.terrain.getExactGroundSupportY(8.2, -48.5, 'asphalt');
    eng.ambientTrafficSystem.parkVehicle({
      kind: 'sedan',
      colorHex: 0x23395b,
      position: new window.__ARSCITY_THREE__.Vector3(7.0, y, -48.0),
      headingYaw: 0.45,
      pitch: 0,
    });
    eng.ambientTrafficSystem.parkVehicle({
      kind: 'hatchback',
      colorHex: 0x7c414b,
      position: new window.__ARSCITY_THREE__.Vector3(10.4, y, -48.9),
      headingYaw: -0.35,
      pitch: 0,
    });
    window.__arscityDebug.setOrbitCamera([9.9, y + 1.35, -43.5], [8.4, y + 0.72, -48.3]);
  });
  await snap(page, 'g2_01_car_closeup_3m.png');

  // 2b. 3m Close-up of Multi-Material PBR Scooter cleanly on dark asphalt
  await page.evaluate(() => {
    const eng = window.__arscityDebug.getEngine();
    const y = eng.terrain.getExactGroundSupportY(8.8, -35.0, 'asphalt');
    eng.ambientTrafficSystem.parkVehicle({
      kind: 'maxi_scooter',
      colorHex: 0x7c414b,
      position: new window.__ARSCITY_THREE__.Vector3(8.8, y, -35.0),
      headingYaw: 0.55,
      pitch: 0,
    });
    window.__arscityDebug.setOrbitCamera([10.9, y + 1.15, -32.7], [8.8, y + 0.65, -35.0]);
  });
  await snap(page, 'g2_02_scooter_closeup_3m.png');

  // 2c. Close-up of Bamboo Clump (flora_yellow_bamboo) & Tropical Shade Tree (tree_rain)
  await page.evaluate(() => {
    window.__arscityDebug.placeFloraNearOrigin('flora_yellow_bamboo', -26, 24);
    window.__arscityDebug.placeFloraNearOrigin('tree_rain', -20, 24);
    const eng = window.__arscityDebug.getEngine();
    const y = eng.terrain.getHeightAt(-23, 24);
    window.__arscityDebug.setOrbitCamera([-23.5, y + 3.1, 32.5], [-23.2, y + 2.8, 24]);
  });
  await snap(page, 'g2_03_bamboo_and_trees.png');

  // 2d. Orbit HUD uniformity
  await page.evaluate(() => {
    window.__arscityDebug.setOrbitCamera([42, 28, 48], [0, 2, 0]);
  });
  await snap(page, 'g2_04_ui_orbit_hud.png');

  // 2e. First-Person Hands-Free HUD
  await page.evaluate(() => {
    const eng = window.__arscityDebug.getEngine();
    const y = eng.terrain.getExactGroundSupportY(14, 10, 'sidewalk');
    window.__arscityDebug.teleportFP(14, y + 1.65, 10, -0.4, -0.05, { handsFree: true });
  });
  await snap(page, 'g2_05_ui_fp_handsfree.png');

  // 2f. First-Person Tata Perabot HUD (verify single bottom dock, zero top duplicate bar, Putar Kiri/Kanan buttons)
  await page.evaluate(() => {
    window.__arscityDebug.setHandsFree(false);
  });
  await snap(page, 'g2_06_ui_fp_builder.png');

  const uiAudit = await page.evaluate(() => {
    const buttons = Array.from(document.querySelectorAll('button'));
    const pureWhiteBtns = buttons
      .filter((b) => {
        const bg = getComputedStyle(b).backgroundColor;
        const rect = b.getBoundingClientRect();
        return rect.width > 0 && rect.height > 0 && (bg === 'rgb(255, 255, 255)' || bg === '#ffffff');
      })
      .map((b) => b.textContent?.trim() || b.title || 'unnamed');
    const handsFreeBtnCount = buttons.filter((b) => {
      const rect = b.getBoundingClientRect();
      return rect.width > 0 && /hands-free/i.test(b.textContent || '');
    }).length;
    return { pureWhiteBtns, handsFreeBtnCount };
  });
  report.gate2 = uiAudit;
  console.log('[visual-audit] Gate 2 UI Audit:', JSON.stringify(uiAudit));
}

async function runGate3(page, report) {
  console.log('\n--- Running GATE 3 Visual Audit ---');
  await page.evaluate(async () => {
    await window.__arscityDebug.loadMap('malioboro');
    window.__arscityDebug.setTimeOfDay(11.0);
  });
  await waitFrames(page, 16);

  // 3a. Floor 1 interior facing stairs (clean Hands-Free view without furniture placement ghost)
  const fl1 = await page.evaluate(() => {
    window.__arscityDebug.setHandsFree(true);
    return window.__arscityDebug.enterBuildingFloor({ minFloors: 2 }, 1, 'stairs');
  });
  report.gate3 = { fl1 };
  await snap(page, 'g3_01_interior_fl1_stairs.png');

  // 3b. Floor 2 interior looking at stairwell opening + see-through windows to outside
  await page.evaluate(() => {
    window.__arscityDebug.enterBuildingFloor({ minFloors: 2 }, 2, 'stairs');
  });
  await snap(page, 'g3_02a_interior_fl2_stairwell.png');

  await page.evaluate(() => {
    window.__arscityDebug.enterBuildingFloor({ minFloors: 2 }, 2, 'window');
  });
  await snap(page, 'g3_02b_interior_fl2_windows.png');

  // 3c. Interactive door swung open (real wall cutout, zero solid wall behind door!)
  const doorRes = await page.evaluate(() => {
    window.__arscityDebug.enterBuildingFloor({ minFloors: 2 }, 1, 'door');
    return window.__arscityDebug.openNearestDoor();
  });
  report.gate3.doorRes = doorRes;
  await snap(page, 'g3_03_interactive_door_open.png');

  // 3d. Wall painter BEFORE & AFTER
  await page.evaluate(() => {
    window.__arscityDebug.enterBuildingFloor({ minFloors: 2 }, 1, 'wall');
    window.__arscityDebug.selectMaterialPainter('paint_blue');
  });
  await snap(page, 'g3_04_wall_paint_before.png');

  const painted = await page.evaluate(() => {
    return window.__arscityDebug.paintAtCenter();
  });
  report.gate3.painted = painted;
  await snap(page, 'g3_05_wall_paint_after.png');
}

async function main() {
  fs.mkdirSync(OUT_DIR, { recursive: true });
  const executablePath = findLocalBrowserExecutable();
  console.log(`[visual-audit] Using browser: ${executablePath}`);
  console.log(`[visual-audit] Gate target: ${SELECTED_GATE}`);

  const viteCmd = process.platform === 'win32' ? 'npx.cmd' : 'npx';
  const viteProc = spawn(viteCmd, ['vite', '--port', String(PORT), '--strictPort'], {
    cwd: ROOT_DIR,
    stdio: ['ignore', 'pipe', 'pipe'],
    shell: process.platform === 'win32',
  });

  let browser = null;
  const consoleErrors = [];
  const pageErrors = [];
  const report = {};

  try {
    await waitForHttp(BASE_URL, 25000);
    console.log(`[visual-audit] Vite server ready at ${BASE_URL}`);

    browser = await chromium.launch({
      executablePath,
      headless: true,
      args: [
        '--use-gl=angle',
        '--enable-webgl',
        '--ignore-gpu-blocklist',
        '--no-sandbox',
        '--disable-dev-shm-usage',
      ],
    });

    const context = await browser.newContext({
      viewport: { width: 1280, height: 720 },
      deviceScaleFactor: 1,
    });
    const page = await context.newPage();

    page.on('console', (msg) => {
      if (msg.type() === 'error') {
        consoleErrors.push(msg.text());
      }
    });
    page.on('pageerror', (err) => {
      pageErrors.push(String(err));
    });

    await page.goto(BASE_URL, { waitUntil: 'domcontentloaded', timeout: 30000 });
    await page.waitForFunction(() => Boolean(window.__arscityDebug), { timeout: 25000 });
    await waitFrames(page, 10);

    if (SELECTED_GATE === '1' || SELECTED_GATE === 'all') {
      await runGate1(page, report);
    }
    if (SELECTED_GATE === '2' || SELECTED_GATE === 'all') {
      await runGate2(page, report);
    }
    if (SELECTED_GATE === '3' || SELECTED_GATE === 'all') {
      await runGate3(page, report);
    }

    report.consoleErrors = consoleErrors;
    report.pageErrors = pageErrors;
    fs.writeFileSync(
      path.join(OUT_DIR, `audit-report-${SELECTED_GATE}.json`),
      JSON.stringify(report, null, 2)
    );
    console.log(`\n[visual-audit] Complete! Console errors: ${consoleErrors.length}, Page errors: ${pageErrors.length}`);
    if (consoleErrors.length > 0) console.log('Console errors:', consoleErrors.slice(0, 10));
    if (pageErrors.length > 0) console.log('Page errors:', pageErrors.slice(0, 10));
  } finally {
    if (browser) {
      await browser.close().catch(() => {});
    }
    killProcessTree(viteProc);
    console.log('[visual-audit] Cleaned up browser and Vite server process tree.');
  }
}

main().catch((err) => {
  console.error('[visual-audit] FATAL:', err);
  process.exit(1);
});
