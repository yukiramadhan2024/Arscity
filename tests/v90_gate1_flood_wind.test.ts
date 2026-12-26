import { describe, it, expect, beforeEach } from 'vitest';
import * as THREE from 'three';
import { FloodSimulationSystem } from '../src/simulation/FloodSimulationSystem';
import { SplashParticlePool } from '../src/simulation/SplashParticlePool';
import { VenturiWindCorridorSystem } from '../src/simulation/VenturiWindCorridorSystem';
import { LandscapeManager } from '../src/world/LandscapeManager';
import { BuildingManager } from '../src/buildings/BuildingManager';
import { Terrain } from '../src/world/Terrain';
import { DrivableVehiclePhysics } from '../src/simulation/DrivableVehicleController';
import { AmbientPedestrianSystem } from '../src/simulation/AmbientPedestrianSystem';
import { RoadManager } from '../src/roads/RoadManager';
import { AddLandscapeCommand } from '../src/core/commands/CityCommands';
import { CitySerializer } from '../src/io/CitySerializer';
import { proceduralAudio } from '../src/audio/ProceduralAudio';
import { LANDSCAPE_CATALOG } from '../src/ui/components/LandscapeSubToolbar';
import type { BuildingInstance } from '../src/buildings/PrefabTypes';

function makeTallBuilding(id: string, x: number, z: number, floors = 4): BuildingInstance {
  return {
    id,
    presetKey: 'office_tower_modern',
    name: `Menara ${id}`,
    category: 'commercial',
    position: new THREE.Vector3(x, 0, z),
    rotationY: 0,
    width: 10,
    length: 12,
    floorCount: floors,
    floorHeight: 3.5,
    roofType: 'flat_parapet',
    roofOverhang: 0.6,
    wallMaterial: 'concrete',
    wallColor: '#E2E8F0',
    roofMaterial: 'concrete',
  };
}

describe('Arscity v9.0 Gate 1 — Reflective 3D Flood Physics, Bioswales, Splashes & Venturi Wind Corridors', () => {
  beforeEach(() => {
    proceduralAudio.setMuted(true);
  });

  it('1. Reflective shallow-water shader updates day/night lamp uniforms and drains real puddles faster when Bioswale & Sumur Resapan are placed (with Undo & CitySerializer persistence)', () => {
    const scene = new THREE.Scene();
    const terrain = new Terrain(scene, 200);
    const landscape = new LandscapeManager(scene);
    const flood = new FloodSimulationSystem(scene, null);

    // Day + Night streetlight reflection uniforms
    flood.setReflectionEnvironment({
      timeSec: 3.25,
      skyTopColor: new THREE.Color(0x0b1d3a),
      skyHorizonColor: new THREE.Color(0x1e3a5f),
      sunDirection: new THREE.Vector3(0.4, 0.7, 0.3).normalize(),
      nightFactor: 0.92,
      rainIntensity: 0.9,
      lampPositions: [new THREE.Vector3(5, 5, 5), new THREE.Vector3(-12, 5, 4)],
      qualityLevel: 2,
    });
    expect(flood.shaderUniforms.uNightFactor.value).toBeCloseTo(0.92, 2);
    expect(flood.shaderUniforms.uLampCount.value).toBe(2);
    expect(flood.shaderUniforms.uRainIntensity.value).toBeCloseTo(0.9, 2);

    // Seed a real 30cm puddle at origin (no drainage assets yet)
    flood.syncEnvironment(terrain, null, landscape, null, null, null);
    flood.seedFloodPuddle(0, 0, 22, 0.30);
    const initialDepth = flood.getWaterDepthAt(0, 0);
    expect(initialDepth).toBeGreaterThanOrEqual(0.24);
    expect(flood.overlayMesh.visible).toBe(true);
    expect(flood.overlayMesh.userData.excludeFromGTAO).toBe(true);

    // Baseline drain without bioswale/well
    const floodControl = new FloodSimulationSystem(scene, null);
    floodControl.syncEnvironment(terrain, null, null, null, null, null);
    floodControl.seedFloodPuddle(0, 0, 22, 0.30);

    // Place "Taman Resapan (Bioswale)" & "Sumur Resapan" via undoable AddLandscapeCommand
    const mockEngine = {
      terrain,
      landscapeManager: landscape,
      lotManager: { lots: new Map(), evaluateAllLots: () => {}, removeLot: () => {}, rebuildLotMesh: () => {} },
      riverManager: null,
      subsurfaceUtilityManager: null,
      buildingManager: new BuildingManager(scene),
      roadManager: new RoadManager(scene),
      lightingSystem: { currentHour: 12, currentDayOfYear: 172, setTime: () => {} },
      weatherSystem: { currentWeather: 'clear', setWeather: () => {} },
      floodSimulationSystem: flood,
      scene,
      setTimeOfDay: () => {},
      setWeather: () => {},
      onSelectionChanged: () => {},
    } as any;

    const bioswaleItem = {
      id: 'bio_v90_1',
      type: 'bioswale_channel' as const,
      position: new THREE.Vector3(0, 0, 0),
      width: 3.4,
      length: 12.0,
    };
    const wellItem = {
      id: 'well_v90_1',
      type: 'well' as const,
      position: new THREE.Vector3(3, 0, 2),
      radius: 0.95,
    };

    const cmdBio = new AddLandscapeCommand(mockEngine, bioswaleItem, { skipAnimation: true });
    const cmdWell = new AddLandscapeCommand(mockEngine, wellItem, { skipAnimation: true });
    cmdBio.execute();
    cmdWell.execute();

    const telBeforeStep = flood.getTelemetry();
    expect(telBeforeStep.bioswaleCount).toBe(1);
    expect(telBeforeStep.sumurResapanCount).toBe(1);

    // Step both simulations during active storm rain -> bioswale + sumur resapan drains puddle visibly lower than unmitigated control!
    for (let i = 0; i < 12; i++) {
      flood.update(0.1, 'rain', 1.0, 90);
      floodControl.update(0.1, 'rain', 1.0, 90);
    }
    const drainedDepth = flood.getWaterDepthAt(0, 0);
    const controlDepth = floodControl.getWaterDepthAt(0, 0);
    expect(controlDepth).toBeGreaterThan(0.05);
    expect(drainedDepth).toBeLessThan(controlDepth * 0.75);
    expect(drainedDepth).toBeLessThan(initialDepth);

    // Verify toolbar catalog exposes both named urban solutions
    const bioCat = LANDSCAPE_CATALOG.find((c) => c.type === 'bioswale_channel');
    const wellCat = LANDSCAPE_CATALOG.find((c) => c.type === 'well');
    expect(bioCat?.label).toContain('Bioswale');
    expect(wellCat?.label).toContain('Sumur Resapan');

    // Verify CitySerializer persists bioswale + sumur resapan round-trip
    const saved = CitySerializer.serialize(mockEngine, 'Kota Resapan');
    expect(saved.landscape?.some((it) => it.type === 'bioswale_channel')).toBe(true);
    expect(saved.landscape?.some((it) => it.type === 'well')).toBe(true);

    // Verify Undo removes drainage assets and updates flood telemetry
    cmdWell.undo();
    cmdBio.undo();
    expect(flood.getTelemetry().bioswaleCount).toBe(0);
    expect(flood.getTelemetry().sumurResapanCount).toBe(0);

    // 2D mode hides 3D flood overlay cleanly
    flood.set2DModeHidden(true);
    expect(flood.overlayMesh.visible).toBe(false);

    mockEngine.roadManager.dispose();
    flood.dispose();
    floodControl.dispose();
    landscape.dispose();
  });

  it('2. SplashParticlePool emits 3D vehicle & footstep splash bursts, triggers splash audio, hydroplanes vehicles, and makes NPCs open umbrellas & avoid deep puddles', () => {
    const scene = new THREE.Scene();
    const splashes = new SplashParticlePool(scene, 120);
    expect(splashes.mesh.userData.excludeFromGTAO).toBe(true);

    const emittedCar = splashes.emitVehicleSplash(0, 0, 0, 0, 12.0, 0.25, 0.9, 1.8);
    expect(emittedCar).toBeGreaterThanOrEqual(8);
    // Verify symmetrical 4-wheel emission (front-left, front-right, rear-left, rear-right)
    splashes.update(0.001, 0.0);
    const matTmp = new THREE.Matrix4();
    const posTmp = new THREE.Vector3();
    let hasFL = false, hasFR = false, hasRL = false, hasRR = false;
    for (let i = 0; i < splashes.getActiveCount(); i++) {
      splashes.mesh.getMatrixAt(i, matTmp);
      posTmp.setFromMatrixPosition(matTmp);
      if (posTmp.x < 0 && posTmp.z > 0) hasFL = true;
      if (posTmp.x > 0 && posTmp.z > 0) hasFR = true;
      if (posTmp.x < 0 && posTmp.z < 0) hasRL = true;
      if (posTmp.x > 0 && posTmp.z < 0) hasRR = true;
    }
    expect(hasFL && hasFR && hasRL && hasRR).toBe(true);
    const emittedFoot = splashes.emitFootstepSplash(4, 0, 4, 0.18, 3.2);
    expect(emittedFoot).toBeGreaterThanOrEqual(4);

    splashes.update(0.05, 0.2);
    expect(splashes.getActiveCount()).toBeGreaterThanOrEqual(10);
    expect(splashes.mesh.visible).toBe(true);

    // Particles decay cleanly to 0 after life expires
    for (let i = 0; i < 20; i++) splashes.update(0.05, 0);
    expect(splashes.getActiveCount()).toBe(0);
    expect(splashes.mesh.visible).toBe(false);

    // Procedural splash audio trigger count increments safely even headless
    const prevSplashCount = proceduralAudio.waterSplashTriggerCount;
    const triggered = proceduralAudio.playWaterSplash(0.8, 'tire');
    expect(triggered).toBe(true);
    expect(proceduralAudio.waterSplashTriggerCount).toBe(prevSplashCount + 1);

    // Vehicle hydroplaning drag slows speed in 0.28m floodwater vs dry asphalt
    const dryCar = new DrivableVehiclePhysics();
    const wetCar = new DrivableVehiclePhysics();
    dryCar.mount({ kind: 'sedan', position: new THREE.Vector3(0, 0, 0), headingYaw: 0, colorHex: 0x23395b });
    wetCar.mount({ kind: 'sedan', position: new THREE.Vector3(0, 0, 0), headingYaw: 0, colorHex: 0x23395b });
    dryCar.forwardSpeed = 16.0;
    wetCar.forwardSpeed = 16.0;
    for (let i = 0; i < 12; i++) {
      dryCar.step(0.05, { throttle: 0.4, brakeReverse: 0, steer: 0.2, boost: false, handbrake: false }, {
        sampleGroundY: () => 0,
        canMoveTo: () => true,
        sampleFloodDepth: () => 0,
      });
      wetCar.step(0.05, { throttle: 0.4, brakeReverse: 0, steer: 0.2, boost: false, handbrake: false }, {
        sampleGroundY: () => 0,
        canMoveTo: () => true,
        sampleFloodDepth: () => 0.28,
      });
    }
    expect(wetCar.forwardSpeed).toBeLessThan(dryCar.forwardSpeed - 0.5);

    // Pedestrians open umbrellas in rain & avoid deep puddles onto higher sidewalks
    const rm = new RoadManager(scene);
    rm.addRoad(new THREE.Vector3(-40, 0, 0), new THREE.Vector3(40, 0, 0), 'arterial');
    const peds = new AmbientPedestrianSystem(scene, rm.graph, null, null);
    peds.rebuildAgents();
    peds.setWetness(0.85);
    peds.setFloodDepthSampler(() => 0.22);
    peds.update(0.05);
    expect(peds.isRainUmbrellaActive).toBe(true);
    expect(peds.puddleAvoidingCount).toBeGreaterThan(0);
    expect(peds.agents.some((a) => a.isAvoidingPuddle && (a.puddleAvoidanceOffset || 0) > 0.3)).toBe(true);

    peds.dispose();
    rm.dispose();
    splashes.dispose();
  });

  it('3. VenturiWindCorridorSystem detects tall-building canyons, renders streamlines & drifting leaves, and couples Venturi boost into WindShader strength', () => {
    const scene = new THREE.Scene();
    const bm = new BuildingManager(scene);
    const terrain = new Terrain(scene, 200);
    bm.addBuilding(makeTallBuilding('tower_a', -10, 0, 5), { skipAnimation: true });
    bm.addBuilding(makeTallBuilding('tower_b', 10, 0, 5), { skipAnimation: true });

    const venturi = new VenturiWindCorridorSystem(scene);
    expect(venturi.rootGroup.userData.excludeFromGTAO).toBe(true);
    const corridors = venturi.rebuildCorridors(bm, terrain);
    expect(corridors.length).toBeGreaterThanOrEqual(1);
    expect(corridors[0].venturiMultiplier).toBeGreaterThan(1.3);
    // True wall-to-wall gap between x=-10 (halfW=5) and x=+10 (halfW=5) is exactly 10.0m (never overestimated!)
    expect(corridors[0].gapWidthM).toBeCloseTo(10.0, 1);

    // Wind accelerates inside the canyon (0, 0) compared to open field (90, 90)
    const canyonWind = venturi.getWindSpeedAt(0, 0, 3.5);
    const openWind = venturi.getWindSpeedAt(90, 90, 3.5);
    expect(canyonWind).toBeGreaterThan(openWind);

    // Coupled WindShader strength increases near canyon
    const baseStr = 1.0;
    const coupledInCanyon = venturi.getCoupledWindShaderStrength(baseStr, new THREE.Vector3(0, 2, 0));
    expect(coupledInCanyon).toBeGreaterThan(baseStr);

    // Animate streamlines & drifting leaves and confirm ZERO building wall clipping (strictly inside -5..+5m open gap)
    venturi.update(0.05, 1.4, new THREE.Vector3(0, 2, 12));
    const tel = venturi.getTelemetry();
    expect(tel.activeStreamlines).toBeGreaterThan(0);
    expect(tel.activeDriftingLeaves).toBeGreaterThan(0);
    venturi.rootGroup.traverse((obj) => {
      if (obj.name.startsWith('VenturiStreamline_')) {
        expect(Math.abs(obj.position.x)).toBeLessThan(4.65);
        expect(obj.userData.excludeFromGTAO).toBe(true);
      }
    });

    // Hiding in 2D suppresses streamlines & leaves cleanly
    venturi.set2DModeHidden(true);
    expect(venturi.rootGroup.visible).toBe(false);
    expect(venturi.getTelemetry().activeStreamlines).toBe(0);

    venturi.dispose();
    bm.dispose();
  });
});
