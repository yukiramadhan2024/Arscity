import { describe, it, expect } from 'vitest';
import * as THREE from 'three';
import fs from 'node:fs';
import path from 'node:path';
import { RoadManager } from '../src/roads/RoadManager';
import {
  RailTransitSystem,
  KRL_SURFACE_ELEVATION_M,
  LRT_ELEVATED_ELEVATION_M,
  RAIL_STATION_DWELL_SECONDS,
  LEVEL_CROSSING_MAX_ANGLE_DEG,
} from '../src/simulation/RailTransitSystem';
import { RailTool } from '../src/tools/RailTool';
import { AmbientTrafficSystem } from '../src/simulation/AmbientTrafficSystem';
import { CitySerializer } from '../src/io/CitySerializer';

function createMockEngineWithRail(roadManager: RoadManager, railTransitSystem: RailTransitSystem) {
  return {
    roadManager,
    railTransitSystem,
    buildingManager: {
      buildings: new Map(),
      removeBuilding: () => {},
      addBuilding: () => {},
    },
    lotManager: {
      lots: new Map(),
      removeLot: () => {},
      rebuildLotMesh: () => {},
      evaluateAllLots: () => {},
    },
    landscapeManager: {
      items: new Map(),
      removeItem: () => {},
      addItem: () => {},
    },
    lightingSystem: {
      currentHour: 10.0,
      currentDayOfYear: 172,
      setTime: () => {},
    },
    weatherSystem: {
      currentWeather: 'sunny' as const,
      setWeather: () => {},
    },
    terrain: {
      size: 400,
      segments: 32,
      getHeightAt: () => 0,
      getDesignSurfaceHeightAt: () => 0,
      resetFlat: () => {},
      restoreElevations: () => {},
    },
    setTimeOfDay: () => {},
    setWeather: () => {},
    onSelectionChanged: () => {},
  } as any;
}

describe('Arscity v8.5 Gate 2 — Active Urban Rail (Surface KRL 0m, Elevated LRT +7m, Stations, Level Crossings & [F] Ride)', () => {
  it('1. Supports dual-mode Surface KRL (0m) and Elevated LRT (+7m) via RailTool stepping with accurate 3D viaduct & ballast meshes', () => {
    const scene = new THREE.Scene();
    const roadManager = new RoadManager(scene);
    const rail = new RailTransitSystem(scene, null, roadManager);
    const mockRaycast = { snappedPoint: new THREE.Vector3(), isHoveringGround: true } as any;
    const tool = new RailTool(rail, mockRaycast, scene);

    expect(tool.railMode).toBe('krl_surface');
    expect(tool.getElevationM()).toBe(KRL_SURFACE_ELEVATION_M);
    expect(tool.stepElevation(1)).toBe('lrt_elevated');
    expect(tool.getElevationM()).toBe(LRT_ELEVATED_ELEVATION_M);
    expect(tool.stepElevation(-1)).toBe('krl_surface');

    const krl = rail.addTrack(
      new THREE.Vector3(-60, 0, 0),
      new THREE.Vector3(60, 0, 0),
      'krl_surface'
    )!;
    expect(krl.elevationM).toBe(0);
    expect(krl.meshGroup.getObjectByName('KrlBallastBed')).toBeTruthy();
    expect(krl.meshGroup.getObjectByName('KrlSleepers')).toBeTruthy();
    expect(krl.meshGroup.getObjectByName('RailSteel_Left')).toBeTruthy();

    const lrt = rail.addTrack(
      new THREE.Vector3(-60, 0, 28),
      new THREE.Vector3(60, 0, 28),
      'lrt_elevated'
    )!;
    expect(lrt.elevationM).toBe(7);
    expect(lrt.meshGroup.getObjectByName('LrtViaductBoxGirder')).toBeTruthy();
    expect(lrt.meshGroup.getObjectByName('LrtAcousticParapet_Left')).toBeTruthy();
    expect(lrt.meshGroup.getObjectByName('LrtViaductPier_0')).toBeTruthy();
    expect(rail.getTrackSurfaceY(lrt, 0.5)).toBeCloseTo(7.0, 1);

    tool.dispose();
    rail.dispose();
    roadManager.dispose();
  });

  it('2. Places arched-roof Nusantara Stations on both KRL 0m and LRT +7m tracks and dwells articulated 3-car trains for 5.0 seconds', () => {
    const scene = new THREE.Scene();
    const roadManager = new RoadManager(scene);
    const rail = new RailTransitSystem(scene, null, roadManager);

    const lrtTrack = rail.addTrack(
      new THREE.Vector3(-75, 0, 0),
      new THREE.Vector3(75, 0, 0),
      'lrt_elevated'
    )!;
    const station = rail.addStationAtPosition(new THREE.Vector3(10, 0, 0), 'Stasiun Malioboro LRT')!;

    expect(station).toBeTruthy();
    expect(station.mode).toBe('lrt_elevated');
    expect(station.elevationM).toBe(7);
    expect(station.meshGroup.getObjectByName('NusantaraArchedCanopy')).toBeTruthy();
    expect(station.meshGroup.getObjectByName('StationArchRib_0')).toBeTruthy();
    expect(station.meshGroup.getObjectByName('LrtEscalatorCore_Left')).toBeTruthy();

    // Verify 3-car articulated trainset spawned & approaches/dwells for 5.0s at station
    expect(rail.trains.length).toBe(1);
    const train = rail.trains[0];
    expect(train.carGroups.length).toBe(3);

    // Position train 10m ahead of station and step until it arrives and completes 5.0s dwell
    const stDist = station.t * lrtTrack.length;
    train.distanceM = Math.max(12, stDist - 12);
    train.direction = 1;
    train.speedMps = 8.0;

    let enteredDwell = false;
    let exitedDwell = false;
    let dwellTicks = 0;

    for (let step = 0; step < 300; step++) {
      rail.update(0.05);
      if (train.phase === 'dwelling') {
        enteredDwell = true;
        dwellTicks++;
        expect(train.speedMps).toBe(0);
        expect(train.dwellDurationS).toBe(RAIL_STATION_DWELL_SECONDS);
      } else if (enteredDwell) {
        exitedDwell = true;
        break;
      }
    }

    expect(enteredDwell).toBe(true);
    expect(exitedDwell).toBe(true);
    expect(dwellTicks * 0.05).toBeGreaterThanOrEqual(4.8);
    expect(rail.totalBoarded).toBeGreaterThan(0);
    expect(rail.totalAlighted).toBeGreaterThan(0);

    rail.dispose();
    roadManager.dispose();
  });

  it('3. Automatically installs animated Level-Crossing Gates where Surface KRL (0m) crosses 0m road, lowers 0->85 deg, and halts road traffic', () => {
    const scene = new THREE.Scene();
    const roadManager = new RoadManager(scene);

    // Ground road N-S at X=0, plus elevated +6m flyover N-S at X=35
    roadManager.addRoad(new THREE.Vector3(0, 0, -55), new THREE.Vector3(0, 0, 55), 'collector', undefined, {
      skipAnimation: true,
      elevationOffset: 0,
    });
    roadManager.addRoad(new THREE.Vector3(35, 0, -55), new THREE.Vector3(35, 0, 55), 'collector', undefined, {
      skipAnimation: true,
      elevationOffset: 6,
    });

    const rail = new RailTransitSystem(scene, null, roadManager);

    // Elevated LRT (+7m) crossing the 0m road must NOT create any level crossing
    rail.addTrack(new THREE.Vector3(-60, 0, -25), new THREE.Vector3(60, 0, -25), 'lrt_elevated');
    expect(rail.levelCrossings.size).toBe(0);

    // Surface KRL (0m) crossing both X=0 (ground road) and X=35 (+6m flyover) creates EXACTLY 1 gate at X=0!
    rail.addTrack(new THREE.Vector3(-70, 0, 0), new THREE.Vector3(70, 0, 0), 'krl_surface');
    expect(rail.levelCrossings.size).toBe(1);

    const gate = Array.from(rail.levelCrossings.values())[0];
    expect(Math.abs(gate.position.x)).toBeLessThan(2.0);
    expect(gate.gateAngleDeg).toBe(0);

    // Move KRL train close to X=0 crossing and step so gate lowers smoothly to 85 deg and lights flash
    const krlTrain = rail.trains.find((t) => t.mode === 'krl_surface')!;
    krlTrain.distanceM = 58.0; // Approaching X=0 (track length 140m -> center at 70m)
    krlTrain.direction = 1;

    for (let i = 0; i < 40; i++) {
      rail.update(0.05);
    }

    expect(gate.isActive).toBe(true);
    expect(gate.gateAngleDeg).toBeCloseTo(LEVEL_CROSSING_MAX_ANGLE_DEG, 0);
    expect(Math.max(gate.redLampMatA.emissiveIntensity, gate.redLampMatB.emissiveIntensity)).toBeGreaterThan(1.0);

    // Approaching ground vehicle heading +Z toward crossing (0,0) from (0, -8) MUST be halted!
    expect(rail.isVehicleBlockedByLevelCrossing(0, -8.0, 0, 1)).toBe(true);
    // Vehicle moving away from crossing is NOT blocked
    expect(rail.isVehicleBlockedByLevelCrossing(0, -8.0, 0, -1)).toBe(false);

    // Wire into AmbientTrafficSystem and verify respecting noVehicles / setEnabled(false) raises gate
    const traffic = new AmbientTrafficSystem(scene, roadManager.graph, null, 12);
    traffic.setLevelCrossingQuery(
      (x, z, dx, dz) => rail.isVehicleBlockedByLevelCrossing(x, z, dx, dz),
      () => rail.levelCrossings.size > 0
    );
    traffic.rebuildAgents();
    expect(traffic.isUsingWasm()).toBe(false); // Uses full TS crossing yield when gates exist

    rail.setEnabled(false);
    expect(rail.trainsGroup.visible).toBe(false);
    expect(gate.gateAngleDeg).toBe(0);
    expect(rail.isVehicleBlockedByLevelCrossing(0, -8.0, 0, 1)).toBe(false);

    traffic.dispose();
    rail.dispose();
    roadManager.dispose();
  });

  it('4. Supports [F] boarding proximity detection, cabin/chase follow poses, and safe disembark onto station platform', () => {
    const scene = new THREE.Scene();
    const roadManager = new RoadManager(scene);
    const rail = new RailTransitSystem(scene, null, roadManager);

    rail.addTrack(new THREE.Vector3(-60, 0, 0), new THREE.Vector3(60, 0, 0), 'krl_surface');
    const station = rail.addStationAtPosition(new THREE.Vector3(0, 0, 0), 'Stasiun Tugu')!;
    const train = rail.trains[0];

    const nearFromStation = rail.findNearestBoardableTrain(new THREE.Vector3(3, 0, 2), 20.0);
    expect(nearFromStation).toBeTruthy();
    expect(nearFromStation!.train.id).toBe(train.id);
    expect(nearFromStation!.station?.id).toBe(station.id);

    const cabinPose = rail.getTrainCameraPose(train.id, 'cabin');
    expect(cabinPose).toBeTruthy();
    expect(cabinPose!.position.y).toBeGreaterThan(2.0);
    expect(cabinPose!.trainName).toContain('KRL');

    // Disembark while dwelling at station places player directly onto station platform
    train.activeStationId = station.id;
    const disembark = rail.getSafeDisembarkPosition(train.id);
    expect(Math.hypot(disembark.x - station.position.x, disembark.z - station.position.z)).toBeLessThan(4.5);

    rail.dispose();
    roadManager.dispose();
  });

  it('5. Persists KRL/LRT rail tracks and Nusantara stations cleanly through CitySerializer round-trip', () => {
    const sceneA = new THREE.Scene();
    const rmA = new RoadManager(sceneA);
    rmA.addRoad(new THREE.Vector3(0, 0, -50), new THREE.Vector3(0, 0, 50), 'local', undefined, { skipAnimation: true });

    const railA = new RailTransitSystem(sceneA, null, rmA);
    railA.addTrack(new THREE.Vector3(-55, 0, 0), new THREE.Vector3(55, 0, 0), 'krl_surface');
    railA.addTrack(new THREE.Vector3(-55, 0, 24), new THREE.Vector3(55, 0, 24), 'lrt_elevated');
    railA.addStationAtPosition(new THREE.Vector3(18, 0, 24), 'Stasiun Sudirman LRT');

    const engA = createMockEngineWithRail(rmA, railA);
    const saved = CitySerializer.serialize(engA, 'Kota Rel Nusantara');
    expect(saved.rail?.tracks.length).toBe(2);
    expect(saved.rail?.stations.length).toBe(1);

    const sceneB = new THREE.Scene();
    const rmB = new RoadManager(sceneB);
    const railB = new RailTransitSystem(sceneB, null, rmB);
    const engB = createMockEngineWithRail(rmB, railB);

    const res = CitySerializer.deserialize(engB, saved);
    expect(res.success).toBe(true);
    expect(railB.tracks.size).toBe(2);
    expect(railB.stations.size).toBe(1);
    expect(railB.levelCrossings.size).toBe(1);
    expect(railB.trains.length).toBe(2);

    railA.dispose();
    railB.dispose();
    rmA.dispose();
    rmB.dispose();
  });

  it('6. Exposes Rail KRL/LRT, + Stasiun, and Naik / Ikuti Kereta controls in UI with 0 Unicode emojis', () => {
    const toolbarSrc = fs.readFileSync(path.resolve('src/ui/components/BottomToolbar.tsx'), 'utf8');
    const fpHudSrc = fs.readFileSync(path.resolve('src/ui/components/FirstPersonHUD.tsx'), 'utf8');

    expect(toolbarSrc).toContain('Rel KRL/LRT');
    expect(toolbarSrc).toContain('LRT +7m');
    expect(toolbarSrc).toContain('+ Stasiun');
    expect(toolbarSrc).toContain('Naik / Ikuti Kereta');
    expect(fpHudSrc).toContain('Naik / Ikuti Kereta');

    const emojiRegex = /[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/u;
    expect(emojiRegex.test(toolbarSrc)).toBe(false);
    expect(emojiRegex.test(fpHudSrc)).toBe(false);
  });

  it('7. Regression: chains reversed-orientation tracks into one corridor, avoids ID collision after deserialize, keeps cabin camera clear of front nose, and halts hillside ground traffic at level crossings', () => {
    const scene = new THREE.Scene();
    const hillsideTerrain = {
      getHeightAt: () => 6.0,
      getDesignSurfaceHeightAt: () => 6.0,
    } as any;
    const rm = new RoadManager(scene);
    rm.terrain = hillsideTerrain;
    rm.addRoad(new THREE.Vector3(0, 0, -50), new THREE.Vector3(0, 0, 50), 'collector', undefined, { skipAnimation: true });

    const rail = new RailTransitSystem(scene, hillsideTerrain, rm);
    // Draw track 1 (0 -> +50) and track 2 starting from SAME origin (0 -> -50) — reversed orientation!
    rail.addTrack(new THREE.Vector3(0, 0, 0), new THREE.Vector3(50, 0, 0), 'krl_surface');
    rail.addTrack(new THREE.Vector3(0, 0, 0), new THREE.Vector3(-50, 0, 0), 'krl_surface');

    // Must chain into ONE continuous ~100m corridor with 1 train (not 2 split corridors)
    expect(rail.trains.length).toBe(1);
    expect(rail.trains[0].corridorTrackIds.length).toBe(2);
    expect(rail.trains[0].totalLengthM).toBeGreaterThan(95);

    // Cabin camera sits cleanly ahead of lead car nose (> 4.95m forward of lead car center)
    const train = rail.trains[0];
    const pose = rail.getTrainCameraPose(train.id, 'cabin')!;
    const leadPos = train.carPositions[0];
    const fwdDist = Math.hypot(pose.position.x - leadPos.x, pose.position.z - leadPos.z);
    expect(fwdDist).toBeGreaterThan(4.95);

    // Hillside ground road (world Y = 6.1m, elevationOffset = 0m) MUST still halt for lowered Surface KRL gate!
    const gate = Array.from(rail.levelCrossings.values())[0];
    expect(gate).toBeTruthy();
    gate.isActive = true;
    gate.gateAngleDeg = 85;

    const traffic = new AmbientTrafficSystem(scene, rm.graph, hillsideTerrain, 12);
    traffic.setLevelCrossingQuery(
      (x, z, dx, dz) => rail.isVehicleBlockedByLevelCrossing(x, z, dx, dz),
      () => rail.levelCrossings.size > 0
    );
    traffic.rebuildAgents();
    const car = traffic.agents[0];
    car.t = 0.42; // Approaching z=0 from z=-50 (world Y ~6.1m!)
    car.direction = 1;
    car.currentSpeed = 10.0;
    car.position.set(0, 6.1, -7.0);
    car.headingYaw = 0; // Facing +Z toward crossing at (0, 0)
    traffic.update(0.05);
    expect(traffic.yieldingSignalCount).toBeGreaterThan(0);

    // Deserialize and verify subsequent addTrack/addStation NEVER collide with loaded IDs
    const serialized = rail.serialize();
    const rail2 = new RailTransitSystem(scene, hillsideTerrain, rm);
    rail2.deserialize(serialized, rm);
    expect(rail2.tracks.size).toBe(2);
    const addedAfterLoad = rail2.addTrack(new THREE.Vector3(-40, 0, 30), new THREE.Vector3(40, 0, 30), 'lrt_elevated');
    expect(addedAfterLoad).toBeTruthy();
    expect(rail2.tracks.size).toBe(3);

    traffic.dispose();
    rail.dispose();
    rail2.dispose();
    rm.dispose();
  });
});
