import { chromium } from 'playwright-core';
import { spawn, execFileSync } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = path.resolve(__dirname, '..');
const OUT_DIR = path.join(ROOT_DIR, '.audit-screenshots');
const DEFAULT_PORT = 5173;

async function findFreePort(startPort = DEFAULT_PORT) {
  const candidates = [startPort, 5179, 5180, 5181, 5182, 5183, 5184, 5185];
  for (const port of candidates) {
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
