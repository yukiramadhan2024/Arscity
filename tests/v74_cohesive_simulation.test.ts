import { describe, it, expect, beforeEach } from 'vitest';
import * as THREE from 'three';
import * as fs from 'fs';
import * as path from 'path';
import { Terrain } from '../src/world/Terrain';
import { RoadGraph } from '../src/roads/RoadGraph';
import { RoadManager } from '../src/roads/RoadManager';
import { BuildingManager } from '../src/buildings/BuildingManager';
import { LotManager, getParkingCommuterOccupancy } from '../src/zones/LotManager';
import { LandscapeManager } from '../src/world/LandscapeManager';
import { AmbientTrafficSystem } from '../src/simulation/AmbientTrafficSystem';
import { AmbientPedestrianSystem } from '../src/simulation/AmbientPedestrianSystem';
import { CityPulseAdvisor } from '../src/simulation/CityPulseAdvisor';
import {
  DataOverlayManager,
  DATA_LENS_LIST,
  DATA_LENS_META,
} from '../src/analysis/DataOverlayManager';

describe('Arscity v7.4 Gate 2 — Cohesive Anti-Gimmick Simulation (Parking Gates, Responsive NPCs, CityPulse & 3D Data Lenses)', () => {
  let scene: THREE.Scene;

  beforeEach(() => {
    scene = new THREE.Scene();
  });

  it('1. Installs ParkingGateBarrier at unified parking lots raising smoothly 0 -> 78 deg when AI or player vehicle is < 5.5m', () => {
    const bm = new BuildingManager(scene);
    const lm = new LotManager(scene, bm);

    const parkingLot = lm.createPolygonLot(
      [
        { x: -18, y: -14 },
        { x: 18, y: -14 },
        { x: 18, y: 14 },
        { x: -18, y: 14 },
      ],
      'parking_lot'
    );

    const lotGroup = lm.masterGroup.getObjectByName(`Lot_${parkingLot.id}`);
    expect(lotGroup).toBeDefined();
    expect(lotGroup?.getObjectByName('ParkingGateBarrier')).toBeDefined();
    expect(lotGroup?.getObjectByName('ParkingGateArmPivot')).toBeDefined();

    const barrier = lm.parkingGateBarriers.get(parkingLot.id)!;
    expect(barrier).toBeDefined();
    expect(barrier.currentAngleDeg).toBe(0);
    expect(barrier.isOpen).toBe(false);

    // Vehicle outside 5.5m threshold (at 6.5m) -> barrier stays closed
    lm.updateParkingGates(0.1, [{ x: barrier.position.x + 6.5, z: barrier.position.z }]);
    expect(barrier.targetAngleDeg).toBe(0);
    expect(barrier.currentAngleDeg).toBe(0);

    // AI or player [F] vehicle approaches within 3.2m (< 5.5m) -> barrier raises smoothly toward 78 deg
    for (let i = 0; i < 20; i++) {
      lm.updateParkingGates(0.08, [{ x: barrier.position.x + 3.2, z: barrier.position.z }]);
    }
    expect(barrier.targetAngleDeg).toBe(78);
    expect(barrier.currentAngleDeg).toBeGreaterThan(72);
    expect(barrier.currentAngleDeg).toBeLessThanOrEqual(78);
    expect(barrier.isOpen).toBe(true);
    expect(Math.abs(barrier.pivotGroup.rotation.z)).toBeGreaterThan(1.2);

    // Vehicle leaves -> barrier lowers smoothly back to 0 deg
    for (let i = 0; i < 25; i++) {
      lm.updateParkingGates(0.08, [{ x: barrier.position.x + 20, z: barrier.position.z }]);
    }
    expect(barrier.targetAngleDeg).toBe(0);
    expect(barrier.currentAngleDeg).toBeLessThan(2);
    expect(barrier.isOpen).toBe(false);
  });

  it('2. Fluctuates residential & commercial parking occupancy by commuter hours while keeping 100% of parked vehicles drivable via [F]', () => {
    const night = getParkingCommuterOccupancy(22.0);
    const morning = getParkingCommuterOccupancy(8.0);
    const midday = getParkingCommuterOccupancy(12.5);
    const evening = getParkingCommuterOccupancy(18.0);

    expect(night.phase).toBe('night_home');
    expect(morning.phase).toBe('morning_commute');
    expect(midday.phase).toBe('midday_work');
    expect(evening.phase).toBe('evening_commute');

    // Commuter physics: homes fuller at night, commercial/parking lots fuller at midday
    expect(night.residentialRate).toBeGreaterThan(midday.residentialRate + 0.45);
    expect(midday.parkingLotRate).toBeGreaterThan(night.parkingLotRate + 0.45);
    expect(midday.commercialRate).toBeGreaterThan(night.commercialRate + 0.45);

    const bm = new BuildingManager(scene);
    const lm = new LotManager(scene, bm);
    lm.createPolygonLot(
      [
        { x: -24, y: -20 },
        { x: 24, y: -20 },
        { x: 24, y: 20 },
        { x: -24, y: 20 },
      ],
      'parking_lot'
    );
    for (let i = 0; i < 10; i++) {
      const lot = lm.createLot(new THREE.Vector3(-80 + i * 16, 0, 50), 14, 16, 'residential');
      lot.userData = { ...(lot.userData || {}), parkingPolicy: 'generous' };
    }

    const middaySlots = lm.collectParkedVehicleSlots(12.5);
    const nightSlots = lm.collectParkedVehicleSlots(22.5);

    const middayLotCount = middaySlots.filter((s) => Boolean(s.slotKey?.includes(':stall:'))).length;
    const nightLotCount = nightSlots.filter((s) => Boolean(s.slotKey?.includes(':stall:'))).length;
    expect(middayLotCount).toBeGreaterThan(nightLotCount);

    const middayResCount = middaySlots.filter((s) => Boolean(s.slotKey?.includes(':carport:'))).length;
    const nightResCount = nightSlots.filter((s) => Boolean(s.slotKey?.includes(':carport:'))).length;
    expect(nightResCount).toBeGreaterThan(middayResCount);

    // 100% of parked vehicles remain drivable via [F]
    const traffic = new AmbientTrafficSystem(scene, null, null, 16);
    traffic.syncLotParkedVehicles(middaySlots);
    expect(traffic.lotParkedVehicles.length).toBe(middaySlots.length);
    for (let i = 0; i < Math.min(10, traffic.lotParkedVehicles.length); i++) {
      const p = traffic.lotParkedVehicles[i];
      const enterable = traffic.findNearestEnterableVehicle(p.position, 2.0);
      expect(enterable).not.toBeNull();
      expect(enterable!.source).toBe('parked');
    }
    traffic.dispose();
  });

  it('3. Drives visible 3D NPC lingering (25-35%) in cool KDH >= 30% / shaded / Pendopo zones and brisk shade-seeking in hot arid corridors (>33C, KDH < 15%)', () => {
    const terrain = new Terrain(scene, 400, 32);
    const graph = new RoadGraph();
    const n0 = graph.getOrCreateNode(new THREE.Vector3(-80, 0, 0));
    const n1 = graph.getOrCreateNode(new THREE.Vector3(80, 0, 0));
    graph.addEdge(n0.id, n1.id, 'arterial');

    const bm = new BuildingManager(scene);
    bm.addBuilding({
      id: 'pendopo_plaza_1',
      presetKey: 'pendopo_joglo',
      name: 'Pendopo Alun-Alun',
      category: 'public',
      position: new THREE.Vector3(0, 0, 18),
      rotationY: 0,
      width: 14,
      length: 14,
      floorCount: 1,
      floorHeight: 4.0,
      roofType: 'joglo',
      roofOverhang: 1.5,
      wallMaterial: 'wood',
      wallColor: '#f8fafc',
      roofMaterial: 'clay_tile',
    });

    const peds = new AmbientPedestrianSystem(scene, graph, bm, terrain);
    peds.setDensity('normal');
    peds.setTimeOfDay(12.5);
    expect(peds.agents.length).toBeGreaterThanOrEqual(20);

    // Cool green KDH >= 30% + Pendopo plaza -> 25-35% of NPCs linger in cool zones
    peds.setDistrictMicroclimate(28.5, 36);
    peds.update(0.05);
    const coolStats = peds.getBehaviorTelemetry();
    expect(coolStats.lingeringRatio).toBeGreaterThanOrEqual(0.25);
    expect(coolStats.lingeringRatio).toBeLessThanOrEqual(0.35);
    expect(coolStats.briskHeatCount).toBe(0);

    // Hot arid corridor (> 33C, KDH < 15%) -> NPCs switch to brisk shade-seeking pace
    peds.setDistrictMicroclimate(35.5, 10);
    for (let i = 0; i < 15; i++) {
      peds.update(0.05);
    }
    const hotStats = peds.getBehaviorTelemetry();
    expect(hotStats.briskHeatCount).toBeGreaterThan(0);
    const briskAgent = peds.agents.find((a) => a.isBriskHeatSeeking);
    expect(briskAgent).toBeDefined();
    expect(briskAgent!.currentWalkSpeed).toBeGreaterThan(briskAgent!.baseWalkSpeed * 1.2);

    peds.dispose();
    terrain.dispose();
  });

  it('4. Detects all 4 real urban issues with focusPosition in Simulation mode and suppresses alerts cleanly in Sandbox Bebas mode', () => {
    const advisor = new CityPulseAdvisor();
    const baseInput = {
      hour: 12.5,
      wetnessFactor: 0.0,
      floodedAreaM2: 0,
      floodedBuildingCount: 0,
      buildingCount: 10,
      greenRatioPercent: 22,
      trafficPhaseLabel: 'Siang',
      isRushHour: true,
    };

    // Sandbox Bebas disables notifications completely
    advisor.setGameMode('sandbox');
    expect(
      advisor.evaluate(
        {
          ...baseInput,
          wetnessFactor: 0.9,
          floodedAreaM2: 320,
          floodFocusPos: new THREE.Vector3(12, 0, -18),
        },
        10
      )
    ).toBeNull();

    // Simulasi Tata Ruang enables all 4 issues with focusPosition
    advisor.setGameMode('simulation');

    // Issue 1: Genangan KDH Rendah
    const flood = advisor.evaluate(
      {
        ...baseInput,
        wetnessFactor: 0.9,
        floodedAreaM2: 320,
        floodedBuildingCount: 2,
        floodFocusPos: new THREE.Vector3(12, 0, -18),
      },
      10
    );
    expect(flood?.id).toBe('flood_active');
    expect(flood?.focusPosition?.x).toBe(12);

    // Issue 2: Kemacetan Simpang
    const jam = advisor.evaluate(
      {
        ...baseInput,
        congestedIntersections: 2,
        stoppedVehicleCount: 9,
        congestionFocusPos: new THREE.Vector3(44, 0, 20),
      },
      20
    );
    expect(jam?.id).toBe('intersection_congestion');
    expect(jam?.focusPosition?.x).toBe(44);

    // Issue 3: Pulau Panas Perkotaan
    const heat = advisor.evaluate(
      {
        ...baseInput,
        greenRatioPercent: 10,
        ambientTempC: 35.2,
        heatFocusPos: new THREE.Vector3(-30, 0, 15),
      },
      30
    );
    expect(heat?.id).toBe('midday_heat_corridor');
    expect(heat?.focusPosition?.x).toBe(-30);

    // Issue 4: Parkir Penuh
    const park = advisor.evaluate(
      {
        ...baseInput,
        parkingOccupancyPct: 92,
        parkingFocusPos: new THREE.Vector3(5, 0, -60),
      },
      40
    );
    expect(park?.id).toBe('parking_full');
    expect(park?.focusPosition?.z).toBe(-60);

    // HudLayout wires Fokus Lokasi button and gameMode gate
    const hudSrc = fs.readFileSync(
      path.resolve(__dirname, '../src/ui/components/HudLayout.tsx'),
      'utf-8'
    );
    expect(hudSrc).toContain('Fokus Lokasi');
    expect(hudSrc).toContain("gameMode === 'simulation'");
  });

  it('5. Renders 4 Matte Pastel 3D Data Lenses (opacity 0.48, zero neon) with TopHeader selector and compact 1-row legend', () => {
    expect(DATA_LENS_LIST).toEqual(['none', 'microclimate', 'drainage', 'livability', 'traffic']);

    const terrain = new Terrain(scene, 400, 32);
    const rm = new RoadManager(scene);
    rm.addRoad(new THREE.Vector3(-80, 0, 0), new THREE.Vector3(80, 0, 0), 'arterial');
    const bm = new BuildingManager(scene);
    const lm = new LotManager(scene, bm);
    const land = new LandscapeManager(scene);

    const overlay = new DataOverlayManager(scene);
    expect(overlay.material.opacity).toBeCloseTo(0.48, 3);
    expect(overlay.material).toBeInstanceOf(THREE.MeshBasicMaterial);
    expect(overlay.rootGroup.visible).toBe(false);

    const ctx = {
      terrain,
      roadManager: rm,
      buildingManager: bm,
      lotManager: lm,
      landscapeManager: land,
      hour: 13.0,
    };

    for (const lens of ['microclimate', 'drainage', 'livability', 'traffic'] as const) {
      overlay.setLens(lens, ctx);
      expect(overlay.getActiveLens()).toBe(lens);
      expect(overlay.rootGroup.visible).toBe(true);
      expect(overlay.getStats().cellCount).toBeGreaterThan(0);
      expect(DATA_LENS_META[lens].legend.length).toBe(3);
    }

    overlay.setLens('none');
    expect(overlay.rootGroup.visible).toBe(false);
    expect(overlay.getStats().cellCount).toBe(0);

    const topHeaderSrc = fs.readFileSync(
      path.resolve(__dirname, '../src/ui/components/TopHeader.tsx'),
      'utf-8'
    );
    expect(topHeaderSrc).toContain('Lensa Data 3D');
    expect(topHeaderSrc).toContain('DATA_LENS_LIST');

    const hudSrc = fs.readFileSync(
      path.resolve(__dirname, '../src/ui/components/HudLayout.tsx'),
      'utf-8'
    );
    expect(hudSrc).toContain('Legenda Lensa Data 3D');

    overlay.dispose();
    terrain.dispose();
  });
});
