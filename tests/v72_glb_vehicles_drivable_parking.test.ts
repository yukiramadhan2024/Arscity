import { describe, it, expect, afterEach } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import * as THREE from 'three';
import { blenderAssetManager } from '../src/assets/BlenderAssetManager';
import { applySelectiveVehiclePaintTint } from '../src/assets/VehiclePaintTintShader';
import { AmbientTrafficSystem } from '../src/simulation/AmbientTrafficSystem';
import { createStandaloneVehicleVisual } from '../src/simulation/DrivableVehicleController';
import { VEHICLE_ARCHETYPE_SPECS, VEHICLE_PAINT_PALETTE } from '../src/simulation/ProceduralVehicleBuilder';
import { LotManager } from '../src/zones/LotManager';
import { BuildingManager } from '../src/buildings/BuildingManager';
import { RoadGraph } from '../src/roads/RoadGraph';

const ROOT = process.cwd();
const VEHICLE_KEYS = ['hatchback', 'mpv', 'sedan', 'shuttle', 'compact_scooter', 'maxi_scooter'] as const;

afterEach(async () => {
  await blenderAssetManager.resetSlotToProcedural('vehicles', 'sedan');
  await blenderAssetManager.resetSlotToProcedural('vehicles', 'compact_scooter');
});

describe('Arscity v7.2 — CC0 GLB Vehicles, 100% Drivable Parking Lots, & Zero-Clipping Traffic', () => {
  it('bundles all 6 valid CC0-1.0 Draco .glb vehicle models under budget with manifest calibration & license', () => {
    const manifestPath = path.join(ROOT, 'public/models/manifest.json');
    const licensePath = path.join(ROOT, 'public/models/vehicles/LICENSE_CC0.txt');
    expect(fs.existsSync(manifestPath)).toBe(true);
    expect(fs.existsSync(licensePath)).toBe(true);
    expect(fs.readFileSync(licensePath, 'utf8')).toContain('CC0');

    const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
    for (const key of VEHICLE_KEYS) {
      const entry = manifest.categories.vehicles[key];
      expect(entry).toBeDefined();
      expect(entry.path).toBe(`/models/vehicles/${key}.glb`);
      expect([0, 90, 180, 270]).toContain(entry.calibration?.yawDeg);

      const filePath = path.join(ROOT, 'public/models/vehicles', `${key}.glb`);
      expect(fs.existsSync(filePath), `Missing ${key}.glb`).toBe(true);
      const buf = fs.readFileSync(filePath);
      expect(buf.length).toBeGreaterThan(10_000);
      expect(buf.length).toBeLessThan(3 * 1024 * 1024);
      expect(buf.readUInt32LE(0)).toBe(0x46546c67); // glTF magic
      expect(buf.readUInt32LE(4)).toBe(2);          // glTF v2
    }
  });

  it('applies selective automotive paint tinting consistently across instanced traffic, parked lots, and driven cars', async () => {
    const dummyMat = new THREE.MeshStandardMaterial({ color: 0xf1f5f9, roughness: 0.35, metalness: 0.15 });
    const instHandle = applySelectiveVehiclePaintTint(dummyMat, { mode: 'instanced', strength: 0.9 });
    expect(dummyMat.userData.hasSelectiveVehicleTint).toBe(true);
    expect(instHandle.setColorHex).toBeUndefined();

    const uniMat = new THREE.MeshPhysicalMaterial({ color: 0xf1f5f9, roughness: 0.35, metalness: 0.15 });
    const uniHandle = applySelectiveVehiclePaintTint(uniMat, { mode: 'uniform', colorHex: 0x23395b, strength: 0.9 });
    expect(uniMat.userData.hasSelectiveVehicleTint).toBe(true);
    expect(typeof uniHandle.setColorHex).toBe('function');
    uniHandle.setColorHex?.(0x7c414b);
    dummyMat.dispose();
    uniMat.dispose();

    // Register synthetic sedan & scooter overrides and verify material isolation + instanceColor buffers + scooter rider rules
    const makeMockCar = (name: string) => {
      const grp = new THREE.Group();
      const bodyMat = new THREE.MeshStandardMaterial({ name: 'BodyPaint', color: 0xf1f5f9, roughness: 0.32, metalness: 0.15 });
      const body = new THREE.Mesh(new THREE.BoxGeometry(1.7, 1.3, 4.4), bodyMat);
      body.name = name;
      grp.add(body);
      return { grp, bodyMat };
    };

    const mockSedan = makeMockCar('SedanShell');
    blenderAssetManager.registerSyntheticOverrideForTest('vehicles', 'sedan', mockSedan.grp, {
      fileName: 'mock_sedan.glb',
      calibration: { yawDeg: 0, scaleMultiplier: 1.0, autoFit: true },
    });
    const mockScooter = makeMockCar('ScooterShell');
    blenderAssetManager.registerSyntheticOverrideForTest('vehicles', 'compact_scooter', mockScooter.grp, {
      fileName: 'mock_scooter.glb',
      calibration: { yawDeg: 0, scaleMultiplier: 1.0, autoFit: true },
    });

    const scene = new THREE.Scene();
    const graph = new RoadGraph();
    const n1 = graph.getOrCreateNode(new THREE.Vector3(-40, 0, 0));
    const n2 = graph.getOrCreateNode(new THREE.Vector3(40, 0, 0));
    graph.addEdge(n1.id, n2.id, 'arterial');
    const traffic = new AmbientTrafficSystem(scene, graph, null, 24);
    const applied = await traffic.tryApplyBlenderVehicleOverrides();
    expect(applied).toBeGreaterThanOrEqual(2);

    // Custom traffic & lot meshes are marked tintable
    const sedanTrafficParts = traffic.customArchetypeMeshes.sedan;
    expect(sedanTrafficParts).toBeDefined();
    expect(sedanTrafficParts![0].isPaintTintable).toBe(true);

    // Sync two different parked sedans and verify instanceColor buffer is populated & distinct
    traffic.syncLotParkedVehicles([
      { lotId: 'L1', slotKey: 'L1:0', kind: 'sedan', colorHex: VEHICLE_PAINT_PALETTE[0], position: new THREE.Vector3(0, 0, 0), headingYaw: 0 },
      { lotId: 'L1', slotKey: 'L1:1', kind: 'sedan', colorHex: VEHICLE_PAINT_PALETTE[3], position: new THREE.Vector3(5, 0, 0), headingYaw: 0 },
    ]);
    const lotMesh = traffic.customLotParkedMeshes.sedan![0].mesh;
    expect(lotMesh.count).toBe(2);
    expect(lotMesh.instanceColor).not.toBeNull();
    const c0 = new THREE.Color();
    const c1 = new THREE.Color();
    lotMesh.getColorAt(0, c0);
    lotMesh.getColorAt(1, c1);
    expect(c0.getHex()).not.toBe(c1.getHex());

    // Driven vehicle visual clones materials cleanly (does NOT mutate cached GLTF material)
    const driven = createStandaloneVehicleVisual('sedan', 0x7c414b);
    expect(mockSedan.bodyMat.userData?.hasSelectiveVehicleTint).toBeUndefined();
    driven.dispose();

    // Scooter rider: present when driven, absent when parked!
    const drivenScooter = createStandaloneVehicleVisual('compact_scooter', 0x8da9c4, { includeRider: true });
    expect(drivenScooter.root.getObjectByName('VehicleRider')).toBeDefined();
    drivenScooter.dispose();

    const parkedScooter = traffic.parkVehicle({
      kind: 'compact_scooter',
      colorHex: 0x8da9c4,
      position: new THREE.Vector3(12, 0, 10),
      headingYaw: 0,
    });
    expect(parkedScooter.visual.root.getObjectByName('VehicleRider')).toBeUndefined();

    traffic.dispose();
  });

  it('replaces all static ParkedCarSilhouette bricks with wheel stops, auto-hides badges in FP, and supports >128 drivable lot stalls', () => {
    const scene = new THREE.Scene();
    const bm = new BuildingManager(scene);
    const lm = new LotManager(scene, bm);

    const makeParkingLot = (ox: number, oz: number) =>
      lm.createPolygonLot(
        [
          { x: ox - 30, y: oz - 26 },
          { x: ox + 30, y: oz - 26 },
          { x: ox + 30, y: oz + 26 },
          { x: ox - 30, y: oz + 26 },
        ],
        'parking_lot'
      );

    const lotA = makeParkingLot(0, 0);
    const lotB = makeParkingLot(90, 0);
    const lotC = makeParkingLot(180, 0);
    expect(lotA.parkingCapacity).toBeGreaterThanOrEqual(90);

    const lotGroupA = lm.masterGroup.getObjectByName(`Lot_${lotA.id}`)!;
    let staticBricks = 0;
    lotGroupA.traverse((obj) => {
      if (obj.name === 'ParkedCarSilhouette') staticBricks++;
    });
    expect(staticBricks).toBe(0);
    expect(lotGroupA.getObjectByName('ParkingWheelStops')).toBeDefined();

    // Auto-hide ParkingInfoBadge in First-Person mode
    const badge = lotGroupA.getObjectByName('ParkingInfoBadge')!;
    expect(badge.visible).toBe(true);
    lm.setFirstPersonMode(true);
    expect(badge.visible).toBe(false);
    lm.setFirstPersonMode(false);
    expect(badge.visible).toBe(true);

    // Capacity >= 512 and > 128 real drivable parked vehicles across 3 huge lots
    expect(AmbientTrafficSystem.MAX_LOT_PARKED_VEHICLES).toBeGreaterThanOrEqual(512);
    const slots = lm.collectParkedVehicleSlots();
    expect(slots.length).toBeGreaterThan(128);
    expect(lotB.parkingCapacity).toBeGreaterThan(0);
    expect(lotC.parkingCapacity).toBeGreaterThan(0);

    const traffic = new AmbientTrafficSystem(scene, null, null, 16);
    traffic.syncLotParkedVehicles(slots);
    const initialCount = traffic.lotParkedVehicles.length;
    expect(initialCount).toBeGreaterThan(128);

    // Take one parked car via [F] and ensure stall stays empty after re-sync until clearAll()
    const target = traffic.lotParkedVehicles[5];
    const found = traffic.findNearestEnterableVehicle(target.position, 2.0);
    expect(found).not.toBeNull();
    expect(found!.source).toBe('parked');
    expect(found!.id).toBe(target.id);

    const hijacked = traffic.hijackVehicle('parked', target.id);
    expect(hijacked).not.toBeNull();
    expect(traffic.lotParkedVehicles.length).toBe(initialCount - 1);

    traffic.syncLotParkedVehicles(slots);
    expect(traffic.lotParkedVehicles.length).toBe(initialCount - 1);

    traffic.clearAll();
    traffic.syncLotParkedVehicles(slots);
    expect(traffic.lotParkedVehicles.length).toBe(initialCount);

    traffic.dispose();
  });

  it('separates curb scooter sub-lanes on wide arterials and resolves forced car-scooter bumper overlaps', () => {
    const scene = new THREE.Scene();
    const graph = new RoadGraph();
    const n1 = graph.getOrCreateNode(new THREE.Vector3(-60, 0, 0));
    const n2 = graph.getOrCreateNode(new THREE.Vector3(60, 0, 0));
    const arterial = graph.addEdge(n1.id, n2.id, 'arterial')!;
    expect(arterial).toBeTruthy();
    const traffic = new AmbientTrafficSystem(scene, graph, null, 24);

    // Wide arterial separates scooter curb sub-lane clearly from car lane
    const carLane = traffic.computeLaneOffsetForEdge(arterial, 'sedan');
    const scooterLane = traffic.computeLaneOffsetForEdge(arterial, 'compact_scooter');
    expect(scooterLane - carLane).toBeGreaterThanOrEqual(1.35);

    // Force a simulated WASM car and TS scooter onto the exact same bumper point and verify 2-way resolver separates them
    const carPos = new THREE.Vector3(0, 0.06, -carLane);
    traffic.agents = [
      {
        id: 1,
        kind: 'sedan',
        edgeId: arterial.id,
        t: 0.5,
        direction: 1,
        maxSpeed: 10,
        currentSpeed: 0,
        laneOffset: carLane,
        position: carPos.clone(),
        headingYaw: Math.PI / 2,
        prevHeadingYaw: Math.PI / 2,
        pitch: 0,
        leanAngle: 0,
        orientation: new THREE.Quaternion(),
        isBraking: true,
        stuckTimer: 0,
        lockedNodeId: null,
        turningInCulDeSac: false,
        turnCenter: new THREE.Vector3(),
        turnStartAngle: 0,
        turnProgress: 0,
        turnRadius: 3,
        color: new THREE.Color(0xe8ecef),
      },
    ];
    traffic.scooterAgents = [
      {
        id: 50001,
        kind: 'compact_scooter',
        edgeId: arterial.id,
        t: 0.5,
        direction: 1,
        maxSpeed: 9.2,
        currentSpeed: 6.0,
        laneOffset: carLane, // intentionally forced into car lane bumper!
        position: carPos.clone(),
        headingYaw: Math.PI / 2,
        prevHeadingYaw: Math.PI / 2,
        pitch: 0,
        leanAngle: 0,
        orientation: new THREE.Quaternion(),
        isBraking: false,
        stuckTimer: 0,
        lockedNodeId: null,
        turningInCulDeSac: false,
        turnCenter: new THREE.Vector3(),
        turnStartAngle: 0,
        turnProgress: 0,
        turnRadius: 2.5,
        color: new THREE.Color(0x8da9c4),
      },
    ];

    const resolved = traffic.resolveScooterVsCarOverlaps();
    expect(resolved).toBe(1);

    const s = traffic.scooterAgents[0];
    const c = traffic.agents[0];
    const specS = VEHICLE_ARCHETYPE_SPECS[s.kind];
    const specC = VEHICLE_ARCHETYPE_SPECS[c.kind];
    const dx = s.position.x - c.position.x;
    const dz = s.position.z - c.position.z;
    const longProj = Math.abs(dx * Math.sin(c.headingYaw) + dz * Math.cos(c.headingYaw));
    const latProj = Math.abs(dx * Math.cos(c.headingYaw) - dz * Math.sin(c.headingYaw));
    const separated =
      longProj >= specC.length * 0.5 + specS.length * 0.5 + 0.7 ||
      latProj >= specC.width * 0.5 + specS.width * 0.5 + 0.3;
    expect(separated).toBe(true);

    traffic.dispose();
  });
});
