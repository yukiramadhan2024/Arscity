import { chromium } from 'playwright-core';
import { spawn, execFileSync } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = path.resolve(__dirname, '..');
const OUT_DIR = path.join(ROOT_DIR, '.audit-screenshots');
const DEFAULT_PORT = 5179;

async function findFreePort(startPort = DEFAULT_PORT) {
  // Never touch pre-existing port 5173 — always allocate an ephemeral free port >= 5179
  const candidates = [startPort, 5180, 5181, 5182, 5183, 5184, 5185, 5186, 5187, 5188, 5189];
  for (const port of candidates) {
    if (port === 5173) continue;
    // Reject any port already serving HTTP on localhost (IPv4 or IPv6 ::1)
    let httpAlive = false;
    try {
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), 250);
      const res = await fetch(`http://localhost:${port}`, { signal: ctrl.signal });
      clearTimeout(timer);
      if (res.ok || res.status < 500) httpAlive = true;
    } catch {}
    if (httpAlive) continue;

    const ok = await new Promise((resolve) => {
      const srv = net.createServer();
      srv.once('error', () => resolve(false));
      srv.once('listening', () => srv.close(() => resolve(true)));
      srv.listen(port);
    });
    if (ok) return port;
  }
  throw new Error('No free local port found for temporary Vite audit server.');
}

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

async function runGateSky(page, report) {
  console.log('\n--- Running GATE SKY (Living Sky Dome) Visual Audit ---');
  await page.evaluate(async () => {
    await window.__arscityDebug.loadMap('malioboro');
    window.__arscityDebug.clearSelection();
    window.__arscityDebug.setTrafficEnabled(false);
    window.__arscityDebug.setGraphicsQuality('ultra');
    window.__arscityDebug.setRainbowPreview(false, true);
    window.__arscityDebug.setCloudDensityMode('auto', true);
    window.__arscityDebug.setWeather('clear', true);
  });
  await waitFrames(page, 14);

  // Interactive UI verification in Orbit mode before sky shots (1280x720 daytime light theme)
  await page.evaluate(() => {
    window.__arscityDebug.setTimeOfDay(15.5, 172);
    window.__arscityDebug.setWeather('clear', true);
    window.__arscityDebug.setCloudDensityMode('auto', true);
    window.__arscityDebug.setRainbowPreview(false, true);
  });
  await waitFrames(page, 8);
  const weatherBtn = page.locator('button[aria-label^="Cuaca:"]');
  await weatherBtn.first().click();
  await waitFrames(page, 8);
  await snap(page, 'sky_07_ui_weather_popover.png');
  await page.locator('[aria-label="Kerapatan Awan"] button', { hasText: 'Berawan' }).click();
  await page.locator('button[aria-label="Pratinjau Pelangi Ganda"]').click();
  await waitFrames(page, 6);
  const uiAfterWeatherPopover = await page.evaluate(() => window.__arscityDebug.getSkyAuditState());
  await page.locator('button[aria-label="Tutup Menu Cuaca"]').click();
  await waitFrames(page, 6);

  await page.keyboard.press('p');
  await waitFrames(page, 8);
  await snap(page, 'sky_08_ui_photo_mode.png');
  await page.locator('[aria-label="Kerapatan Awan Studio Foto"] button', { hasText: 'Otomatis' }).click();
  await page.locator('button[aria-label="Pratinjau Pelangi Studio Foto"]').click();
  await waitFrames(page, 6);
  const uiAfterPhotoMode = await page.evaluate(() => window.__arscityDebug.getSkyAuditState());
  await page.locator('button[aria-label="Keluar dari Mode Foto"]').click();
  await waitFrames(page, 8);

  // Helper inside page: unobstructed rooftop-terrace vantage looking across Malioboro skyline & Living Sky Dome
  const aimSkyShot = async (dir, pitchDegOverride = null, elevOffsetM = 9.5) => {
    await page.evaluate(
      ({ d, pDeg, yOff }) => {
        const eng = window.__arscityDebug.getEngine();
        const yaw = Math.atan2(d[0], d[2]);
        const horiz = Math.max(0.001, Math.hypot(d[0], d[2]));
        const natPitch = Math.atan2(d[1], horiz);
        const pitch = pDeg !== null ? (pDeg * Math.PI) / 180 : Math.max(0.18, Math.min(0.68, natPitch - 0.14));
        const baseY = eng.terrain.getExactGroundSupportY(0.0, 96.0, 'sidewalk');
        // Open boulevard terrace away from parked MPV cars so zero vehicle prompts obstruct the sky
        window.__arscityDebug.teleportFP(0.0, baseY + yOff, 96.0, yaw, pitch, { handsFree: true });
      },
      { d: dir, pDeg: pitchDegOverride, yOff: elevOffsetM }
    );
  };

  // Sky 1: Midday Clouds + Radiant Sun Disc & Mie Halo (09:00 WIB)
  const sky1State = await page.evaluate(() => {
    window.__arscityDebug.setRainbowPreview(false, true);
    window.__arscityDebug.setWeather('clear', true);
    window.__arscityDebug.setCloudDensityMode('auto', true);
    window.__arscityDebug.setTimeOfDay(9.0, 172);
    return window.__arscityDebug.stepSky(2.5, 4);
  });
  await aimSkyShot(sky1State.sunDirection, 30, 9.5);
  await snap(page, 'sky_01_midday_clouds_sun.png');

  // Sky 2: Golden-Hour Sunset Clouds + Visible Low Setting Sun above Malioboro Skyline (16:35 WIB, sun ~12 deg)
  const sky2State = await page.evaluate(() => {
    window.__arscityDebug.setWeather('clear', true);
    window.__arscityDebug.setCloudDensityMode('cloudy', true);
    window.__arscityDebug.setTimeOfDay(16.58, 172);
    return window.__arscityDebug.stepSky(2.0, 3);
  });
  await aimSkyShot(sky2State.sunDirection, 14, 11.5);
  await snap(page, 'sky_02_sunset_golden_clouds.png');

  // Sky 3: Night Gibbous Moon (lunar maria & craters) + Stars + Dark-Blue Silver-Rimmed Clouds (20:15 WIB)
  const sky3State = await page.evaluate(() => {
    window.__arscityDebug.setWeather('clear', true);
    window.__arscityDebug.setCloudDensityMode('auto', true);
    window.__arscityDebug.setTimeOfDay(20.25, 172);
    return window.__arscityDebug.stepSky(1.0, 3);
  });
  await aimSkyShot(sky3State.moonDirection, 28, 9.5);
  await snap(page, 'sky_03_night_moon_stars.png');

  // Sky 4: Post-Rain Auto-Triggered Thin Double Rainbow (15:35 WIB, rain -> clear, dominant primary ~42 deg + faint secondary ~51 deg)
  const sky4State = await page.evaluate(() => {
    window.__arscityDebug.setCloudDensityMode('auto', true);
    window.__arscityDebug.setTimeOfDay(15.58, 172);
    window.__arscityDebug.setWeather('rain', true);
    window.__arscityDebug.stepSky(0.5, 2);
    window.__arscityDebug.setWeather('clear', false);
    return window.__arscityDebug.stepSky(0.5, 9);
  });
  await aimSkyShot(sky4State.rainbowAxis, 22, 9.5);
  await snap(page, 'sky_04_post_rain_rainbow.png');

  // Sky 5: Monsoon Rain Overcast Storm Deck (14:30 WIB, thick continuous storm clouds hiding sun)
  const sky5State = await page.evaluate(() => {
    window.__arscityDebug.setRainbowPreview(false, true);
    window.__arscityDebug.setCloudDensityMode('auto', true);
    window.__arscityDebug.setTimeOfDay(14.5, 172);
    window.__arscityDebug.setWeather('rain', true);
    return window.__arscityDebug.stepSky(1.0, 3);
  });
  await aimSkyShot(sky5State.sunDirection, 22, 9.5);
  await snap(page, 'sky_05_overcast_monsoon.png');

  // Sky 6: Crescent Moon (dayOfYear=17) verifying authentic dark earthshine & illumination-scaled halo
  const sky6State = await page.evaluate(() => {
    window.__arscityDebug.setTimeOfDay(20.5, 17);
    window.__arscityDebug.setWeather('clear', true);
    window.__arscityDebug.setCloudDensityMode('clear', true);
    return window.__arscityDebug.stepSky(1.0, 2);
  });
  await aimSkyShot(sky6State.moonDirection, 32, 9.5);
  await snap(page, 'sky_06_lunar_crescent_earthshine.png');

  // Return to clean Orbit mode
  await page.evaluate(() => {
    window.__arscityDebug.setTrafficEnabled(true);
    window.__arscityDebug.setWeather('clear', true);
    window.__arscityDebug.setCloudDensityMode('auto', true);
    window.__arscityDebug.setRainbowPreview(false, true);
    window.__arscityDebug.setCameraMode('orbit');
  });

  report.gateSky = {
    uiAfterWeatherPopover: {
      cloudDensityMode: uiAfterWeatherPopover.cloudDensityMode,
      rainbowPreviewEnabled: uiAfterWeatherPopover.rainbowPreviewEnabled,
    },
    uiAfterPhotoMode: {
      cloudDensityMode: uiAfterPhotoMode.cloudDensityMode,
      rainbowPreviewEnabled: uiAfterPhotoMode.rainbowPreviewEnabled,
    },
    midday: sky1State,
    sunset: sky2State,
    night: sky3State,
    postRainRainbow: sky4State,
    monsoonOvercast: sky5State,
    crescentMoon: sky6State,
  };
  console.log('[visual-audit] Gate SKY Audit State:', JSON.stringify(report.gateSky, null, 2));
}

async function runGateV87(page, report) {
  console.log('\n--- Running GATE v87 (/boost) Visual & Performance Audit ---');

  // 1. Capture Dark Navy Archviz Glass 5-Stage WorldPreloadOverlay
  await page.evaluate(() => {
    const store = window.__ARSCITY_UI_STORE__.getState();
    store.setWorldPreloadState({
      active: true,
      stage: 4,
      progress: 86,
      label: 'Kompilasi Shader 3D & 2D',
      detail: 'Mengompilasi program shader WebGL & varian potongan denah...',
    });
  });
  await snap(page, 'v87_01_preload_overlay.png');
  await page.evaluate(() => {
    window.__ARSCITY_UI_STORE__.getState().setWorldPreloadState({ active: false });
  });

  // Load Malioboro with full 5-stage preload & warmup
  await page.evaluate(async () => {
    await window.__arscityDebug.loadMap('malioboro');
    window.__arscityDebug.clearSelection();
    window.__arscityDebug.setTimeOfDay(10.5);
  });
  await waitFrames(page, 18);

  // 2. Measure 2D Denah switch latency & capture 2D Plan screenshot
  const latency2D = await page.evaluate(() => {
    window.__arscityDebug.setOrbitCamera([42, 30, 48], [0, 1.5, 0]);
    const res = window.__arscityDebug.measure2DSwitchLatency();
    // Enter 2D again so we can screenshot the crisp 2D Denah view
    window.__arscityDebug.setCameraMode('2d');
    return res;
  });
  await waitFrames(page, 10);
  await snap(page, 'v87_02_2d_plan_instant.png');
  await page.evaluate(() => {
    window.__arscityDebug.setCameraMode('orbit');
  });
  await waitFrames(page, 8);

  const telemetry = await page.evaluate(() => window.__arscityDebug.getV87AuditTelemetry());
  const worldStats = await page.evaluate(() => window.__arscityDebug.getWorldAuditStats());

  // 3. Close-up of Redesigned Handsome Male, Pretty Female & Hijab NPCs (verify faces, layered hair, 0 temple clipping!)
  await page.evaluate(() => {
    window.__arscityDebug.setTrafficEnabled(false);
    window.__arscityDebug.setTimeOfDay(11.0);
    // Stage 3 NPCs right in sunlit open plaza facing +Z toward camera
    const staged = window.__arscityDebug.stageNpcShowcase([18, 0, 12], 0);
    const mid = staged.positions[1] || [18, 0, 12];
    window.__arscityDebug.setOrbitCamera([mid[0], mid[1] + 1.48, mid[2] + 2.35], [mid[0], mid[1] + 1.38, mid[2]]);
  });
  await waitFrames(page, 10);
  await snap(page, 'v87_03_npc_closeup_male_female_hijab.png');

  // 4. Third-Person View ([V]) walking + Customizable Player Avatar + Avatar Panel
  await page.evaluate(() => {
    window.__arscityDebug.teleportFP(16, 0, 18, 0.35, -0.08, { handsFree: true });
    const fp = window.__arscityDebug.getEngine().firstPersonController;
    fp.releasePointerLock();
    fp.isPointerLocked = false;
    window.__arscityDebug.setAvatarConfig({
      gender: 'female',
      hairStyle: 'long_wave',
      skinToneIndex: 1,
      hairColorIndex: 1,
      topColorHex: '#E8839B',
      bottomColorHex: '#1D3354',
    });
    window.__arscityDebug.setPerspectiveMode('third_person');
  });
  await waitFrames(page, 10);
  // Open Avatar Customizer popover to verify UI + live avatar together
  await page.evaluate(() => {
    const btn = document.querySelector('[data-testid="fp-avatar-customizer-btn"]');
    if (btn) btn.click();
  });
  await waitFrames(page, 6);
  await snap(page, 'v87_04_third_person_walk_and_avatar.png');
  // Close popover
  await page.evaluate(() => {
    const btn = document.querySelector('[data-testid="fp-avatar-customizer-btn"]');
    if (btn) btn.click();
  });
  await waitFrames(page, 4);

  // 5. Redesigned Halte Bus Shelter (Tempered Glass, Route Map, Wood-Steel Bench) + Player Sitting in 3rd Person alongside Seated NPCs
  const halteSitInfo = await page.evaluate(() => {
    window.__arscityDebug.setAvatarConfig({
      gender: 'male',
      hairStyle: 'comma',
      skinToneIndex: 1,
      hairColorIndex: 0,
      topColorHex: '#2D5A88',
      bottomColorHex: '#1D3354',
    });
    const info = window.__arscityDebug.sitOnHalte(0, 1);
    if (info) {
      const fp = window.__arscityDebug.getEngine().firstPersonController;
      // Orbit 3rd-person camera cleanly to front-oblique street view facing the seated player, seated NPC, teak bench & HD route map!
      fp.seatYawTarget = null;
      fp.isPointerLocked = true;
      fp.yaw = info.yaw + Math.PI - 0.52;
      fp.pitch = -0.08;
      fp.thirdPersonDistanceM = 3.8;
      fp.update(0.016);
    }
    return info;
  });
  await waitFrames(page, 10);
  await snap(page, 'v87_05_halte_shelter_and_seating.png');

  // 6. Third-Person Driving (Scooter with visible stylized avatar riding!)
  await page.evaluate(() => {
    const fp = window.__arscityDebug.getEngine().firstPersonController;
    fp.thirdPersonDistanceM = 3.4;
    window.__arscityDebug.mountVehicle('compact_scooter', [0, 0, -24], 0, 0x2d5a88);
    window.__arscityDebug.stepDriving({ throttle: 0.55 }, 16, 0.016);
  });
  await waitFrames(page, 8);
  await snap(page, 'v87_06_third_person_driving.png');

  // 7. Enriched Buildings (Side-wall teak slats, striped awnings, window planters, sheer curtains & window-visible interior) + Flowering Bougainvillea Median & Streetscape
  await page.evaluate(() => {
    window.__arscityDebug.exitVehicle();
    window.__arscityDebug.setCameraMode('orbit');
    window.__arscityDebug.setTrafficEnabled(true);
    window.__arscityDebug.setTimeOfDay(15.75);
    window.__arscityDebug.setOrbitCamera([22, 9.5, 30], [0, 4.2, 4]);
  });
  await waitFrames(page, 12);
  await snap(page, 'v87_07_enriched_buildings_and_median.png');

  // 8. Street-level close-up on building side-wall slats, striped awning, window planters & curtains (clear of poles & trees)
  await page.evaluate(() => {
    window.__arscityDebug.setTimeOfDay(11.0);
    window.__arscityDebug.setOrbitCamera([4.5, 4.4, 24.5], [-16.0, 4.2, 22.0]);
  });
  await waitFrames(page, 10);
  await snap(page, 'v87_08_building_facade_and_windows_closeup.png');

  // 9. Nighttime visual verification (20.5 WIB): glowing median bollards, facade wall sconces, Halte LED cove & string-lights
  await page.evaluate(() => {
    window.__arscityDebug.setTimeOfDay(20.5);
    window.__arscityDebug.setOrbitCamera([18, 7.5, 24], [-4, 2.8, 6]);
  });
  await waitFrames(page, 10);
  await snap(page, 'v87_09_nighttime_sconces_bollards_halte.png');

  // 10. Live BRT Trans-Nusantara Bus Boarding ([F]), 3rd-Person Chase Ride ([V]), Safe Disembark & Indoor 3P Wall Collision
  const brtAndIndoor = await page.evaluate(() => {
    window.__arscityDebug.setTimeOfDay(11.0);
    const eng = window.__arscityDebug.getEngine();
    const fp = eng.firstPersonController;
    const brt = eng.brtTransitManager;
    const bus = brt?.buses?.[0];
    let brtResult = null;
    if (bus) {
      bus.phase = 'dwelling';
      bus.speedMps = 0;
      window.__arscityDebug.teleportFP(bus.position.x + 3.0, bus.position.y + 1.65, bus.position.z, 0, 0, { handsFree: true });
      fp.update(0.016);
      const boarded = fp.boardNearestBrtBus(11.5);
      fp.setPerspectiveMode('third_person');
      fp.update(0.016);
      brtResult = { boarded, isRiding: fp.isRidingBrtBus, busLabel: fp.activeBrtBusLabel };
    }
    return { brtResult };
  });
  await waitFrames(page, 8);
  await snap(page, 'v87_10_brt_bus_third_person_ride.png');

  const indoorWallCheck = await page.evaluate(() => {
    const eng = window.__arscityDebug.getEngine();
    const fp = eng.firstPersonController;
    const exitedBus = fp.exitBrtBus();
    const disembarkPos = fp.position.toArray();
    const enterInfo = window.__arscityDebug.enterBuildingFloor({ minFloors: 2 }, 1, 'door');
    fp.setPerspectiveMode('third_person');
    fp.thirdPersonDistanceM = 3.4;
    fp.update(0.016);
    const out = new window.__ARSCITY_THREE__.Vector3();
    // Face away from the close front/side wall so spring-arm hits the room envelope strictly inside!
    const probe = fp.computeThirdPersonCameraPos(fp.position.clone(), fp.yaw + Math.PI, 0, out);
    window.__arscityDebug.setCameraMode('orbit');
    return { exitedBus, disembarkPos, enterInfo, insideBuildingId: fp.insideBuildingId, probe };
  });

  report.gateV87 = {
    latency2D,
    telemetry,
    halteSitInfo,
    brtAndIndoor,
    indoorWallCheck,
    buildingCount: worldStats.buildingCount,
    halteCount: worldStats.halteCount,
    halteAsphaltOverlaps: worldStats.halteAsphaltOverlaps,
  };
  console.log('[visual-audit] Gate v87 Telemetry:', JSON.stringify(report.gateV87, null, 2));
}

async function runGateV90(page, report) {
  console.log('\n--- Running GATE v90 (Living Architecture Breakthrough — Pillars 1-4) Visual Audit ---');
  await page.evaluate(async () => {
    await window.__arscityDebug.loadMap('malioboro');
    window.__arscityDebug.clearSelection();
    window.__arscityDebug.setGraphicsQuality('ultra');
  });
  await waitFrames(page, 18);

  // Measure 2D instant transition first to prove v8.7 performance preservation (< 50ms, 0 shader compiles)
  const latency2D = await page.evaluate(() => window.__arscityDebug.measure2DSwitchLatency());
  await waitFrames(page, 6);

  // --- PILLAR 1: Reflective 3D Flood Physics (Day + Night), Tire Splashes, Bioswale/Sumur Resapan Drainage, Venturi Wind ---
  // 1. Daytime reflective flood puddle + vehicle driving through puddle throwing 3D tire splashes + rain umbrellas
  const floodDayStats = await page.evaluate(() => {
    const eng = window.__arscityDebug.getEngine();
    window.__arscityDebug.setTimeOfDay(10.5);
    window.__arscityDebug.setWeather('rain', true);
    eng.floodSimulationSystem.syncEnvironment(
      eng.terrain,
      eng.lotManager,
      eng.landscapeManager,
      eng.riverManager,
      eng.subsurfaceUtilityManager,
      eng.buildingManager
    );
    eng.floodSimulationSystem.seedFloodPuddle(5.0, -56.0, 26.0, 0.32);
    eng.floodSimulationSystem.update(0.05, 'rain', 1.0, 95);
    // Mount sedan driving through the flooded zone so tire rooster-tail splashes burst visibly
    const y = eng.terrain.getExactGroundSupportY(5.0, -64.0, 'asphalt');
    window.__arscityDebug.mountVehicle('sedan', [5.0, y, -64.0], 0, 0x23395b);
    window.__arscityDebug.stepDriving({ throttle: 1, boost: false, steer: 0 }, 22, 0.03);
    const vPos = eng.firstPersonController.activeVehiclePhysics.position;
    eng.splashParticlePool.emitVehicleSplash(vPos.x, vPos.y, vPos.z, 0, 15.0, 0.30, 0.9, 1.85);
    eng.splashParticlePool.emitVehicleSplash(vPos.x, vPos.y, vPos.z - 0.8, 0, 14.0, 0.28, 0.9, 1.85);
    eng.splashParticlePool.update(0.05, 0.0);
    window.__arscityDebug.setOrbitCamera([vPos.x - 10.5, vPos.y + 4.8, vPos.z + 11.5], [vPos.x, vPos.y + 0.6, vPos.z]);
    return {
      depthAtCar: eng.floodSimulationSystem.getWaterDepthAt(vPos.x, vPos.z),
      splashActive: eng.splashParticlePool.getActiveCount(),
      floodTel: eng.floodSimulationSystem.getTelemetry(),
    };
  });
  await snap(page, 'v90_01_flood_day_reflective_splash.png');

  // 2. Nighttime reflective flood puddle with warm 2700K streetlight & window glow reflections
  await page.evaluate(() => {
    const eng = window.__arscityDebug.getEngine();
    window.__arscityDebug.exitVehicle();
    window.__arscityDebug.setTimeOfDay(20.25);
    window.__arscityDebug.setWeather('rain', true);
    eng.floodSimulationSystem.seedFloodPuddle(3.5, -24.0, 28.0, 0.34);
    eng.floodSimulationSystem.update(0.05, 'rain', 1.0, 90);
    // Unobstructed center-boulevard low angle showing warm golden streetlamp & window reflections shimmering on puddle
    window.__arscityDebug.setOrbitCamera([5.5, 4.6, -4.5], [3.5, 0.5, -28.0]);
  });
  await waitFrames(page, 10);
  await snap(page, 'v90_02_flood_night_lamp_reflections.png');

  // 3. Place Taman Resapan (Bioswale) & Sumur Resapan -> watch puddle visibly drain in real time!
  const drainageStats = await page.evaluate(() => {
    const eng = window.__arscityDebug.getEngine();
    const THREE = window.__ARSCITY_THREE__;
    window.__arscityDebug.setTimeOfDay(11.0);
    window.__arscityDebug.setWeather('clear', true);
    const depthBefore = eng.floodSimulationSystem.getWaterDepthAt(3.5, -24.0);
    // Place Taman Resapan (Bioswale) & Sumur Resapan cleanly on open paved sidewalk promenade south of Halte (0 overlap!)
    const yBio = eng.terrain.getExactGroundSupportY(16.6, -42.0, 'sidewalk');
    const yWell = eng.terrain.getExactGroundSupportY(14.6, -34.0, 'sidewalk');
    eng.landscapeManager.addItem(
      {
        id: 'audit_bioswale_1',
        type: 'bioswale_channel',
        position: new THREE.Vector3(16.6, yBio, -42.0),
        width: 3.0,
        length: 9.0,
      },
      { skipAnimation: true }
    );
    eng.landscapeManager.addItem(
      {
        id: 'audit_sumur_1',
        type: 'well',
        position: new THREE.Vector3(14.6, yWell, -34.0),
        radius: 0.95,
      },
      { skipAnimation: true }
    );
    eng.floodSimulationSystem.syncEnvironment(
      eng.terrain,
      eng.lotManager,
      eng.landscapeManager,
      eng.riverManager,
      eng.subsurfaceUtilityManager,
      eng.buildingManager
    );
    for (let i = 0; i < 45; i++) {
      eng.floodSimulationSystem.update(0.1, 'clear', 0, 0);
    }
    const depthAfter = eng.floodSimulationSystem.getWaterDepthAt(3.5, -24.0);
    window.__arscityDebug.setOrbitCamera([5.5, 5.4, -27.5], [15.5, 0.4, -39.5]);
    return {
      depthBefore: Number(depthBefore.toFixed(3)),
      depthAfter: Number(depthAfter.toFixed(3)),
      telemetry: eng.floodSimulationSystem.getTelemetry(),
    };
  });
  await waitFrames(page, 8);
  await snap(page, 'v90_03_flood_drained_bioswale_sumur.png');

  // 4. 3D Venturi Wind Corridors (soft streamlines + drifting leaves between tall buildings)
  const venturiStats = await page.evaluate(() => {
    const eng = window.__arscityDebug.getEngine();
    eng.floodSimulationSystem.clearWater();
    window.__arscityDebug.clearSelection();
    window.__arscityDebug.setTimeOfDay(15.5);
    window.__arscityDebug.setWeather('clear', true);
    eng.venturiWindCorridorSystem.rebuildCorridors(eng.buildingManager, eng.terrain);
    const corridors = eng.venturiWindCorridorSystem.getCorridors();
    if (corridors.length > 0) {
      const c = corridors.find((it) => it.gapWidthM >= 3.2) || corridors[0];
      const camX = c.center.x - c.axisDir.x * 10.5;
      const camZ = c.center.z - c.axisDir.z * 10.5;
      window.__arscityDebug.setOrbitCamera([camX, c.center.y + 3.4, camZ], [c.center.x, c.center.y + 2.6, c.center.z]);
      for (let i = 0; i < 12; i++) {
        eng.venturiWindCorridorSystem.update(0.05, 1.8, eng.cameraController.camera.position);
      }
    }
    return eng.venturiWindCorridorSystem.getTelemetry();
  });
  await waitFrames(page, 8);
  await snap(page, 'v90_04_venturi_wind_corridors.png');

  // --- PILLAR 2: Volumetric Indoor Sunbeams + Neighbor Shadow Occlusion + Live Lux & dBA HUD ---
  // 5. Unblocked morning indoor sunbeams pouring through windows + top-left Lux & dBA diagnostics
  const sunbeamUnblocked = await page.evaluate(() => {
    const eng = window.__arscityDebug.getEngine();
    window.__arscityDebug.setTimeOfDay(8.5, 172);
    window.__arscityDebug.setWeather('clear', true);
    const entered = window.__arscityDebug.enterBuildingFloor({ minFloors: 2 }, 2, 'window');
    if (entered) {
      const fp = eng.firstPersonController;
      const bld = eng.buildingManager.buildings.get(entered.buildingId);
      fp.isCeilingLightOn = false;
      fp.setPerspectiveMode('first_person');
      // Stand in clear Floor-2 room corner facing diagonally toward the sunlit East/North windows (0 staircase blocking lens!)
      const sunDir = eng.lightingSystem.currentSolarCoords.direction;
      if (bld) {
        const fl2Y = bld.position.y + (bld.plinthHeight ?? 0.35) + (bld.floorHeight || 3.4) + 1.65;
        fp.position.set(bld.position.x - 2.6, fl2Y, bld.position.z + 2.4);
      }
      fp.yaw = Math.atan2(sunDir.x, sunDir.z);
      fp.pitch = -0.10;
      fp.invalidateRoomMetricsCache();
      fp.update(0.016);
      eng.volumetricSunbeamSystem.update({
        dtSec: 0.05,
        insideBuildingId: entered.buildingId,
        currentFloor: 2,
        buildingManager: eng.buildingManager,
        solarCoords: eng.lightingSystem.currentSolarCoords,
        weather: 'clear',
      });
      fp.invalidateRoomMetricsCache();
      fp.emitState();
    }
    return {
      entered,
      sunbeams: eng.volumetricSunbeamSystem.getLastMetrics(),
      roomMetrics: eng.firstPersonController.getCurrentRoomMetrics(true),
    };
  });
  await waitFrames(page, 10);
  await snap(page, 'v90_05_indoor_sunbeams_unblocked_lux_dba.png');

  // 6. Place tall 10-floor neighbor tower directly blocking the morning sun -> sunbeams extinguish & Lux drops!
  const sunbeamBlocked = await page.evaluate(() => {
    const eng = window.__arscityDebug.getEngine();
    const THREE = window.__ARSCITY_THREE__;
    const fp = eng.firstPersonController;
    const hostId = fp.getInsideBuildingId();
    const hostBld = hostId ? eng.buildingManager.buildings.get(hostId) : null;
    if (hostBld) {
      const sunDir = eng.lightingSystem.currentSolarCoords.direction;
      const horiz = new THREE.Vector3(sunDir.x, 0, sunDir.z).normalize();
      const bx = hostBld.position.x + horiz.x * 19.5;
      const bz = hostBld.position.z + horiz.z * 19.5;
      const by = eng.terrain.getHeightAt(bx, bz);
      eng.buildingManager.addBuilding(
        {
          id: 'audit_shadow_blocker_tower',
          presetKey: 'office_tower_modern',
          name: 'Menara Penghalang Surya',
          category: 'commercial',
          position: new THREE.Vector3(bx, by, bz),
          rotationY: 0,
          width: 14,
          length: 14,
          floorCount: 10,
          floorHeight: 3.6,
          roofType: 'flat_parapet',
          roofOverhang: 0.6,
          wallMaterial: 'concrete',
          wallColor: '#64748B',
          roofMaterial: 'concrete',
        },
        { skipAnimation: true }
      );
      eng.volumetricSunbeamSystem.update({
        dtSec: 0.05,
        insideBuildingId: hostBld.id,
        currentFloor: 2,
        buildingManager: eng.buildingManager,
        solarCoords: eng.lightingSystem.currentSolarCoords,
        weather: 'clear',
      });
      fp.invalidateRoomMetricsCache();
      fp.emitState();
    }
    const res = {
      sunbeams: eng.volumetricSunbeamSystem.getLastMetrics(),
      roomMetrics: fp.getCurrentRoomMetrics(true),
    };
    return res;
  });
  await waitFrames(page, 10);
  await snap(page, 'v90_06_indoor_sunbeams_blocked_by_neighbor.png');

  // Remove temporary blocker tower & return to Orbit
  await page.evaluate(() => {
    const eng = window.__arscityDebug.getEngine();
    eng.buildingManager.removeBuilding('audit_shadow_blocker_tower');
    window.__arscityDebug.setCameraMode('orbit');
  });
  await waitFrames(page, 6);

  // --- PILLAR 3: 3-Phase Chrono-Urbanism (Morning, Midday, Evening Angkringan) + "Jalani Hari Warga" ---
  // Focus camera on a wide qualified Malioboro sidewalk corridor
  const chronoAnchor = await page.evaluate(() => {
    const eng = window.__arscityDebug.getEngine();
    eng.chronoUrbanismSystem.rebuildForWorld({
      roadManager: eng.roadManager,
      buildingManager: eng.buildingManager,
      landscapeManager: eng.landscapeManager,
      transitSystem: eng.transitWalkabilitySystem,
      terrain: eng.terrain,
    });
    const corr =
      eng.chronoUrbanismSystem.getCorridors().find((c) => c.qualifiesForAngkringan && c.qualifiesForMorningMarket) ||
      eng.chronoUrbanismSystem.getCorridors()[0];
    return corr ? { x: corr.position.x, y: corr.position.y, z: corr.position.z, yaw: corr.yaw } : { x: 10, y: 0.3, z: 10, yaw: 0 };
  });

  // 7. Chrono Phase 1: Morning Market (07:30 WIB)
  const chronoMorning = await page.evaluate((a) => {
    const eng = window.__arscityDebug.getEngine();
    window.__arscityDebug.setTimeOfDay(7.5);
    window.__arscityDebug.setWeather('clear', true);
    eng.chronoUrbanismSystem.update(0.05, 7.5, 'clear');
    const fx = Math.sin(a.yaw);
    const fz = Math.cos(a.yaw);
    const rx = Math.cos(a.yaw);
    const rz = -Math.sin(a.yaw);
    window.__arscityDebug.setOrbitCamera(
      [a.x + fx * 6.5 + rx * 6.5, a.y + 4.0, a.z + fz * 6.5 + rz * 6.5],
      [a.x, a.y + 1.1, a.z]
    );
    return eng.chronoUrbanismSystem.getTelemetry();
  }, chronoAnchor);
  await waitFrames(page, 8);
  await snap(page, 'v90_07_chrono_morning_market.png');

  // 8. Chrono Phase 2: Midday Shaded Cafe Terrace (12:30 WIB)
  const chronoMidday = await page.evaluate((a) => {
    const eng = window.__arscityDebug.getEngine();
    window.__arscityDebug.setTimeOfDay(12.5);
    eng.chronoUrbanismSystem.update(0.05, 12.5, 'clear');
    const fx = Math.sin(a.yaw);
    const fz = Math.cos(a.yaw);
    const rx = Math.cos(a.yaw);
    const rz = -Math.sin(a.yaw);
    window.__arscityDebug.setOrbitCamera(
      [a.x + fx * 6.8 + rx * 6.8, a.y + 4.2, a.z + fz * 6.8 + rz * 6.8],
      [a.x, a.y + 1.1, a.z]
    );
    return eng.chronoUrbanismSystem.getTelemetry();
  }, chronoAnchor);
  await waitFrames(page, 8);
  await snap(page, 'v90_08_chrono_midday_terrace.png');

  // 9. Chrono Phase 3: Evening Angkringan, Lesehan, Glowing Warm Lanterns & Grill Smoke (19:45 WIB)
  const chronoEvening = await page.evaluate((a) => {
    const eng = window.__arscityDebug.getEngine();
    window.__arscityDebug.setTimeOfDay(19.75);
    for (let i = 0; i < 8; i++) eng.chronoUrbanismSystem.update(0.05, 19.75, 'clear');
    const fx = Math.sin(a.yaw);
    const fz = Math.cos(a.yaw);
    const rx = Math.cos(a.yaw);
    const rz = -Math.sin(a.yaw);
    window.__arscityDebug.setOrbitCamera(
      [a.x + fx * 6.5 + rx * 6.5, a.y + 3.6, a.z + fz * 6.5 + rz * 6.5],
      [a.x, a.y + 1.0, a.z]
    );
    return eng.chronoUrbanismSystem.getTelemetry();
  }, chronoAnchor);
  await waitFrames(page, 8);
  await snap(page, 'v90_09_chrono_evening_angkringan.png');

  // 10. Mode "Jalani Hari Warga" (1:1 Citizen Follow Mode + Kartu Pikiran Warga)
  const citizenFollowStats = await page.evaluate(() => {
    const eng = window.__arscityDebug.getEngine();
    window.__arscityDebug.setTimeOfDay(19.5);
    eng.citizenTripManager.rebuildTrips();
    const ped = eng.ambientPedestrianSystem.agents[0];
    if (!ped) return null;
    const key = `pedestrian:${ped.id}`;
    const ok = eng.enterCitizenFollowMode(key, 'third_person');
    eng.firstPersonController.update(0.016);
    return {
      entered: ok,
      tripKey: key,
      perspective: eng.firstPersonController.citizenFollowPerspective,
    };
  });
  await waitFrames(page, 14);
  await snap(page, 'v90_10_jalani_hari_warga_thought_card.png');

  // Test [V] 3P <-> 1P toggle + instant 1x REAL keyboard [Esc] exit back to normal camera!
  await page.keyboard.press('KeyV');
  await waitFrames(page, 4);
  const perspAfterV = await page.evaluate(() => window.__arscityDebug.getEngine().firstPersonController.citizenFollowPerspective);
  await page.keyboard.press('Escape');
  await waitFrames(page, 8);
  const citizenEscExit = await page.evaluate((pAfterV) => {
    const eng = window.__arscityDebug.getEngine();
    return {
      perspectiveAfterV: pAfterV,
      cameraModeAfterEsc: eng.currentCameraMode,
      followKeyAfterEsc: eng.firstPersonController.citizenFollowTripKey,
      selectedTripAfterEsc: eng.citizenTripManager.selectedTripKey,
    };
  }, perspAfterV);
  await waitFrames(page, 4);

  // --- PILLAR 4: Realistic ~18s Multi-Stage Construction (Fence, Scaffolding, Workers, Tower Crane) & Live 1:1 Facade Renovation ---
  // 11. Active ~18s multi-stage construction on a 4-floor building at ~48% progress + Sandbox 1x/5x HUD Pill
  const constructionStats = await page.evaluate(() => {
    const eng = window.__arscityDebug.getEngine();
    const THREE = window.__ARSCITY_THREE__;
    window.__arscityDebug.setTimeOfDay(10.5);
    window.__arscityDebug.setWeather('clear', true);
    eng.constructionAnimator.setInstantConstruction(false);
    eng.constructionAnimator.setSpeedMultiplier(1);
    const cx = 36.0;
    const cz = -26.0;
    const cy = eng.terrain.getHeightAt(cx, cz);
    eng.buildingManager.addBuilding(
      {
        id: 'audit_v90_construction_tower',
        presetKey: 'office_tower_modern',
        name: 'Menara Konstruksi v9',
        category: 'commercial',
        position: new THREE.Vector3(cx, cy, cz),
        rotationY: 0,
        width: 12,
        length: 12,
        floorCount: 4,
        floorHeight: 3.5,
        roofType: 'flat_parapet',
        roofOverhang: 0.6,
        wallMaterial: 'concrete',
        wallColor: '#E2E8F0',
        roofMaterial: 'concrete',
      },
      { staged: true, realistic: true }
    );
    // Advance smoothly to ~8.5s / 18s (47% = peak Phase 2: fence + scaffolding + workers + rotating yellow Tower Crane!)
    for (let i = 0; i < 85; i++) {
      eng.constructionAnimator.update(0.1);
    }
    const grp = eng.buildingManager.getBuildingGroup('audit_v90_construction_tower');
    window.__arscityDebug.setOrbitCamera([cx + 34, cy + 20, cz + 36], [cx + 4, cy + 10.5, cz]);
    return {
      hasTowerCrane: eng.constructionAnimator.hasTowerCrane(grp),
      progress: eng.constructionAnimator.getProgress(grp),
      summary: eng.constructionAnimator.getActiveBuildingConstructionSummary(),
    };
  });
  await waitFrames(page, 10);
  await snap(page, 'v90_11_construction_site_tower_crane.png');

  // Finish construction via Selesaikan Instan cleanly
  await page.evaluate(() => {
    const eng = window.__arscityDebug.getEngine();
    eng.constructionAnimator.completeAllActiveConstructions();
    eng.buildingManager.removeBuilding('audit_v90_construction_tower');
  });
  await waitFrames(page, 6);

  // 12 & 13. Live 1:1 Street-Level Facade Renovation ([B]) BEFORE vs AFTER Architectural Style Swap
  const facadeBefore = await page.evaluate(() => {
    const eng = window.__arscityDebug.getEngine();
    window.__arscityDebug.setTimeOfDay(11.0);
    // Pick a prominent 2-3 floor streetfront building on Malioboro
    const targetBld =
      Array.from(eng.buildingManager.buildings.values()).find(
        (b) => (b.floorCount || 1) >= 2 && (b.floorCount || 1) <= 3 && Math.abs(b.position.x) < 35
      ) || Array.from(eng.buildingManager.buildings.values())[0];
    if (!targetBld) return null;

    const rot = targetBld.rotationY || 0;
    const dist = Math.max(targetBld.width || 10, targetBld.length || 10) * 0.5 + 11.5;
    const fx = Math.sin(rot);
    const fz = Math.cos(rot);
    const px = targetBld.position.x + fx * dist;
    const pz = targetBld.position.z + fz * dist;
    const py = eng.terrain.getHeightAt(px, pz) + 1.65;
    const yawToBld = Math.atan2(targetBld.position.x - px, targetBld.position.z - pz);

    window.__arscityDebug.teleportFP(px, py, pz, yawToBld, 0.08, { handsFree: true });
    eng.firstPersonController.setPerspectiveMode('first_person');
    eng.firstPersonController.openFacingFacadeRenovation(targetBld.id);
    return {
      buildingId: targetBld.id,
      name: targetBld.name,
      roofBefore: targetBld.roofType,
      wallColorBefore: targetBld.wallColor,
      wallMaterialBefore: targetBld.wallMaterial,
    };
  });
  await waitFrames(page, 12);
  await snap(page, 'v90_12_facade_renovation_before.png');

  // Click "Tropis Jawa" style button directly in the live side-docked Facade Renovation panel!
  await page.evaluate(() => {
    const btn = document.querySelector('[data-testid="facade-style-tropis_jawa"]');
    if (btn) btn.click();
  });
  await waitFrames(page, 14);
  const facadeAfter = await page.evaluate((id) => {
    const eng = window.__arscityDebug.getEngine();
    const b = id ? eng.buildingManager.buildings.get(id) : null;
    return b
      ? {
          architecturalStyle: b.architecturalStyle,
          roofAfter: b.roofType,
          wallColorAfter: b.wallColor,
          wallMaterialAfter: b.wallMaterial,
          hasSunLouvers: b.hasSunLouvers,
        }
      : null;
  }, facadeBefore?.buildingId);
  await snap(page, 'v90_13_facade_renovation_after.png');

  // Verify live Undo & Redo buttons in FacadeRenovationPanel work end-to-end in browser!
  await page.evaluate(() => {
    const undoBtn = document.querySelector('[data-testid="facade-undo-btn"]');
    if (undoBtn) undoBtn.click();
  });
  await waitFrames(page, 6);
  const roofAfterUndo = await page.evaluate((id) => {
    const b = id ? window.__arscityDebug.getEngine().buildingManager.buildings.get(id) : null;
    return b ? { roofType: b.roofType, architecturalStyle: b.architecturalStyle ?? null } : null;
  }, facadeBefore?.buildingId);
  await page.evaluate(() => {
    const redoBtn = document.querySelector('[data-testid="facade-redo-btn"]');
    if (redoBtn) redoBtn.click();
  });
  await waitFrames(page, 6);
  const roofAfterRedo = await page.evaluate((id) => {
    const b = id ? window.__arscityDebug.getEngine().buildingManager.buildings.get(id) : null;
    return b ? { roofType: b.roofType, architecturalStyle: b.architecturalStyle ?? null } : null;
  }, facadeBefore?.buildingId);
  if (facadeAfter) {
    facadeAfter.undoRedoVerified = { roofAfterUndo, roofAfterRedo };
  }

  report.gateV90 = {
    latency2D,
    floodDayStats,
    drainageStats,
    venturiStats,
    sunbeamUnblocked,
    sunbeamBlocked,
    chronoMorning,
    chronoMidday,
    chronoEvening,
    citizenFollowStats,
    citizenEscExit,
    constructionStats,
    facadeBefore,
    facadeAfter,
  };
  console.log('[visual-audit] Gate v90 Telemetry:', JSON.stringify(report.gateV90, null, 2));
}

async function main() {
  fs.mkdirSync(OUT_DIR, { recursive: true });
  const executablePath = findLocalBrowserExecutable();
  const port = await findFreePort(DEFAULT_PORT);
  const baseUrl = `http://localhost:${port}`;
  console.log(`[visual-audit] Using browser: ${executablePath}`);
  console.log(`[visual-audit] Gate target: ${SELECTED_GATE}`);
  console.log(`[visual-audit] Temporary Vite server port: ${port}`);

  const viteCmd = process.platform === 'win32' ? 'npx.cmd' : 'npx';
  const viteProc = spawn(viteCmd, ['vite', '--port', String(port), '--strictPort'], {
    cwd: ROOT_DIR,
    stdio: ['ignore', 'pipe', 'pipe'],
    shell: process.platform === 'win32',
  });

  let browser = null;
  const consoleErrors = [];
  const pageErrors = [];
  const report = {};

  try {
    await waitForHttp(baseUrl, 25000);
    console.log(`[visual-audit] Vite server ready at ${baseUrl}`);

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
      pageErrors.push(err?.stack || String(err));
    });

    await page.goto(baseUrl, { waitUntil: 'domcontentloaded', timeout: 30000 });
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
    if (SELECTED_GATE === 'sky' || SELECTED_GATE === 'all') {
      await runGateSky(page, report);
    }
    if (SELECTED_GATE === 'v87' || SELECTED_GATE === 'all') {
      await runGateV87(page, report);
    }
    if (SELECTED_GATE === 'v90' || SELECTED_GATE === 'all') {
      await runGateV90(page, report);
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
