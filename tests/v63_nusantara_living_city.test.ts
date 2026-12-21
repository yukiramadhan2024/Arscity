import { describe, it, expect } from 'vitest';
import * as THREE from 'three';
import {
  ProceduralVehicleBuilder,
  VEHICLE_ARCHETYPE_SPECS,
  isScooterArchetype,
  type VehicleArchetype,
} from '../src/simulation/ProceduralVehicleBuilder';
import { DrivableVehiclePhysics } from '../src/simulation/DrivableVehicleController';
import { AmbientTrafficSystem } from '../src/simulation/AmbientTrafficSystem';
import { RoadGraph } from '../src/roads/RoadGraph';
import { LotManager } from '../src/zones/LotManager';
import { BuildingManager } from '../src/buildings/BuildingManager';
import { ProceduralAudio } from '../src/audio/ProceduralAudio';

function assertGeometryFinite(geo: THREE.BufferGeometry): void {
  const pos = geo.attributes.position;
  expect(pos).toBeDefined();
  expect(pos.count).toBeGreaterThan(0);
  for (let i = 0; i < pos.count; i++) {
    expect(Number.isFinite(pos.getX(i))).toBe(true);
    expect(Number.isFinite(pos.getY(i))).toBe(true);
    expect(Number.isFinite(pos.getZ(i))).toBe(true);
  }
}

function buildTestRoadGraph(): RoadGraph {
  const graph = new RoadGraph();
  const a = graph.getOrCreateNode(new THREE.Vector3(-40, 0, 0));
  const b = graph.getOrCreateNode(new THREE.Vector3(40, 0, 0));
  graph.addEdge(a.id, b.id, 'arterial');
  return graph;
}

describe('Arscity v6.3 Gate 3 — Nusantara Scooters, Parked Vehicles & Biome Soundscape', () => {
  it('builds compact_scooter and maxi_scooter with grounded tires, finite helmeted rider, and non-white rims', () => {
    const scooters: VehicleArchetype[] = ['compact_scooter', 'maxi_scooter'];
    for (const kind of scooters) {
      expect(isScooterArchetype(kind)).toBe(true);
      const bundle = ProceduralVehicleBuilder.getArchetype(kind);
      const spec = VEHICLE_ARCHETYPE_SPECS[kind];

      assertGeometryFinite(bundle.bodyGeo);
      assertGeometryFinite(bundle.glassGeo);
      assertGeometryFinite(bundle.trimWheelGeo);
      assertGeometryFinite(bundle.rimGeo);
      assertGeometryFinite(bundle.lightsGeo);
      assertGeometryFinite(bundle.shadowGeo);
      expect(bundle.riderGeo).toBeDefined();
      assertGeometryFinite(bundle.riderGeo!);

      bundle.trimWheelGeo.computeBoundingBox();
      bundle.riderGeo!.computeBoundingBox();
      expect(bundle.trimWheelGeo.boundingBox!.min.y).toBeGreaterThanOrEqual(-0.03);
      expect(bundle.trimWheelGeo.boundingBox!.min.y).toBeLessThanOrEqual(0.03);
      expect(bundle.riderGeo!.boundingBox!.max.y).toBeGreaterThan(1.4);

      const measuredLen = bundle.bodyGeo.boundingBox!.max.z - bundle.bodyGeo.boundingBox!.min.z;
      expect(measuredLen).toBeGreaterThan(spec.length * 0.7);
      expect(measuredLen).toBeLessThan(spec.length * 1.2);

      const rimCol = bundle.rimGeo.attributes.color;
      expect(rimCol).toBeDefined();
      for (let i = 0; i < rimCol.count; i++) {
        const isPureWhite = rimCol.getX(i) > 0.98 && rimCol.getY(i) > 0.98 && rimCol.getZ(i) > 0.98;
        expect(isPureWhite).toBe(false);
      }
    }
    expect(isScooterArchetype('mpv')).toBe(false);
  });

  it('biases scooters toward the left curb, leans up to +/-14 deg on turns, and allows hijacking with F', () => {
    const scene = new THREE.Scene();
    const graph = buildTestRoadGraph();
    const traffic = new AmbientTrafficSystem(scene, graph, null, 24);
    traffic.setDensity('high');
    traffic.rebuildAgents();

    const edge = Array.from(graph.edges.values())[0];
    const carLane = (traffic as any).computeLaneOffsetForEdge(edge, 'mpv');
    const scooterLane = (traffic as any).computeLaneOffsetForEdge(edge, 'compact_scooter');
    expect(scooterLane).toBeGreaterThan(carLane);

    // Step physics for a player-driven scooter making a right turn
    const physics = new DrivableVehiclePhysics();
    physics.mount({
      kind: 'compact_scooter',
      colorHex: 0x8da9c4,
      position: new THREE.Vector3(0, 0, 0),
      headingYaw: 0,
    });
    const env = {
      sampleGroundY: () => 0,
      canMoveTo: () => true,
    };
    for (let i = 0; i < 40; i++) {
      physics.step(1 / 60, { throttle: 1, brakeReverse: 0, steer: 1, boost: false, handbrake: false }, env);
    }
    expect(Math.abs(physics.suspensionRoll)).toBeGreaterThan(0.05);
    expect(Math.abs(physics.suspensionRoll)).toBeLessThanOrEqual(THREE.MathUtils.degToRad(14.5));

    // Verify AI scooter cornering lean clamp in cul-de-sac turn
    const scooterAgent = {
      id: 999,
      kind: 'compact_scooter' as VehicleArchetype,
      edgeId: edge.id,
      t: 0.5,
      direction: 1 as const,
      maxSpeed: 9,
      currentSpeed: 5,
      laneOffset: scooterLane,
      position: new THREE.Vector3(),
      headingYaw: 0,
      prevHeadingYaw: 0,
      pitch: 0,
      leanAngle: 0,
      orientation: new THREE.Quaternion(),
      isBraking: false,
      stuckTimer: 0,
      lockedNodeId: null,
      turningInCulDeSac: true,
      turnCenter: new THREE.Vector3(),
      turnStartAngle: 0,
      turnProgress: 0.3,
      turnRadius: 3.0,
      color: new THREE.Color(0x8da9c4),
    };
    for (let i = 0; i < 8; i++) {
      (traffic as any).applyAxleAlignedPose(scooterAgent, 10, 0, 0.8, 0.6, 0);
    }
    expect(Math.abs(scooterAgent.leanAngle)).toBeGreaterThan(0.08);
    expect(Math.abs(scooterAgent.leanAngle)).toBeLessThanOrEqual(THREE.MathUtils.degToRad(14.5));

    // Push scooter agent directly into the unified agents array so hijack check is deterministic
    traffic.agents.push(scooterAgent);
    const candidate = traffic.findNearestEnterableVehicle(scooterAgent.position, 5.0);
    expect(candidate).not.toBeNull();
    expect(isScooterArchetype(candidate!.kind)).toBe(true);
    const snapped = traffic.hijackVehicle(candidate!.source, candidate!.id);
    expect(snapped).not.toBeNull();
    expect(snapped!.kind).toBe(candidate!.kind);

    traffic.dispose();
  });

  it('spawns GPU-instanced parked cars & scooters in parking_lot and carport lots, separate from exited parkedVehicles, and allows boarding with F', () => {
    const scene = new THREE.Scene();
    const bldMgr = new BuildingManager(scene);
    const lotMgr = new LotManager(scene, bldMgr);
    const traffic = new AmbientTrafficSystem(scene, null, null, 24);

    // 1. Public parking lot polygon
    lotMgr.createPolygonLot(
      [
        { x: -12, y: -10 },
        { x: 12, y: -10 },
        { x: 12, y: 10 },
        { x: -12, y: 10 },
      ],
      'parking_lot'
    );

    // 2. Residential lot with generous carport policy
    const resLot = lotMgr.createLot(new THREE.Vector3(30, 0, 0), 14, 18, 'residential');
    resLot.userData = { ...(resLot.userData ?? {}), parkingPolicy: 'generous' };

    const slots = lotMgr.collectParkedVehicleSlots();
    expect(slots.length).toBeGreaterThanOrEqual(3);
    expect(slots.some((s) => isScooterArchetype(s.kind))).toBe(true);
    expect(slots.some((s) => !isScooterArchetype(s.kind))).toBe(true);

    traffic.syncLotParkedVehicles(slots);
    expect(traffic.lotParkedVehicles.length).toBe(slots.length);
    // Player-exited parkedVehicles pool remains untouched
    expect(traffic.parkedVehicles.length).toBe(0);

    const target = traffic.lotParkedVehicles[0];
    const cand = traffic.findNearestEnterableVehicle(target.position, 5.0);
    expect(cand).not.toBeNull();
    expect(cand!.source).toBe('parked');
    expect(cand!.id).toBe(target.id);

    const boarded = traffic.hijackVehicle('parked', target.id);
    expect(boarded).not.toBeNull();
    expect(boarded!.kind).toBe(target.kind);
    expect(traffic.lotParkedVehicles.length).toBe(slots.length - 1);

    traffic.dispose();
  });

  it('scales procedural biome soundscape layers (engine pitch, surf, highland wind, rain) and obeys global mute', () => {
    const audio = new ProceduralAudio();
    audio.setMuted(false);

    const carIdle = audio.updateBiomeSoundscape({
      cameraY: 2,
      geographyPreset: 'mainland',
      atmospherePreset: 'tropical_sunny',
      wetnessFactor: 0,
      isDriving: true,
      vehicleSpeedMs: 0,
      isScooter: false,
    });
    const carFast = audio.updateBiomeSoundscape({
      cameraY: 2,
      geographyPreset: 'mainland',
      atmospherePreset: 'tropical_sunny',
      wetnessFactor: 0,
      isDriving: true,
      vehicleSpeedMs: 22,
      isScooter: false,
    });
    const scooterFast = audio.updateBiomeSoundscape({
      cameraY: 2,
      geographyPreset: 'mainland',
      atmospherePreset: 'tropical_sunny',
      wetnessFactor: 0,
      isDriving: true,
      vehicleSpeedMs: 22,
      isScooter: true,
    });
    expect(carFast.engineFreqHz).toBeGreaterThan(carIdle.engineFreqHz);
    expect(scooterFast.engineFreqHz).toBeGreaterThan(carFast.engineFreqHz);
    expect(carFast.surfGain).toBe(0);
    expect(carFast.windGain).toBe(0);
    expect(carFast.rainGain).toBe(0);

    const coastRain = audio.updateBiomeSoundscape({
      cameraY: 4,
      geographyPreset: 'coastal_beach',
      atmospherePreset: 'coastal_breeze',
      wetnessFactor: 0.85,
      isDriving: false,
      vehicleSpeedMs: 0,
      isScooter: false,
      distanceToWaterM: 10,
    });
    expect(coastRain.engineGain).toBe(0);
    expect(coastRain.surfGain).toBeGreaterThan(0);
    expect(coastRain.rainGain).toBeGreaterThan(0);

    const highland = audio.updateBiomeSoundscape({
      cameraY: 28,
      geographyPreset: 'mountain_valley',
      atmospherePreset: 'highland_mist',
      wetnessFactor: 0.0,
      isDriving: false,
      vehicleSpeedMs: 0,
      isScooter: false,
    });
    expect(highland.windGain).toBeGreaterThan(0);
    expect(highland.rainGain).toBe(0);

    // Global mute must immediately silence every layer
    audio.setMuted(true);
    const mutedState = audio.getSoundscapeState();
    expect(mutedState.muted).toBe(true);
    expect(mutedState.engineGain).toBe(0);
    expect(mutedState.surfGain).toBe(0);
    expect(mutedState.windGain).toBe(0);
    expect(mutedState.rainGain).toBe(0);
  });
});
