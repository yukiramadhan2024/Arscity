import { describe, it, expect, beforeEach } from 'vitest';
import * as THREE from 'three';
import * as fs from 'fs';
import * as path from 'path';
import { Terrain } from '../src/world/Terrain';
import { RoadManager } from '../src/roads/RoadManager';
import { BuildingManager } from '../src/buildings/BuildingManager';
import { TransitWalkabilitySystem } from '../src/simulation/TransitWalkabilitySystem';
import {
  BrtTransitManager,
  BRT_CAR_REDUCTION_RADIUS_M,
  BRT_MAX_CAR_REDUCTION_RATIO,
  BRT_MIN_DWELL_SECONDS,
  BRT_MAX_DWELL_SECONDS,
  computeBrtPrivateCarReduction,
  getLocalBrtCarSuppressionAt,
} from '../src/simulation/BrtTransitManager';
import { AmbientTrafficSystem } from '../src/simulation/AmbientTrafficSystem';
import { AmbientPedestrianSystem } from '../src/simulation/AmbientPedestrianSystem';

function buildCorridorRoadNetwork(scene: THREE.Scene, terrain: Terrain): RoadManager {
  const rm = new RoadManager(scene);
  rm.terrain = terrain;
  // Main 360m arterial corridor along Z = 0
  const n0 = rm.graph.getOrCreateNode(new THREE.Vector3(-180, 0, 0));
  const n1 = rm.graph.getOrCreateNode(new THREE.Vector3(-60, 0, 0));
  const n2 = rm.graph.getOrCreateNode(new THREE.Vector3(60, 0, 0));
  const n3 = rm.graph.getOrCreateNode(new THREE.Vector3(180, 0, 0));
  rm.graph.addEdge(n0.id, n1.id, 'arterial');
  rm.graph.addEdge(n1.id, n2.id, 'arterial');
  rm.graph.addEdge(n2.id, n3.id, 'arterial');

  // Side collector branch along X = 0 to Z = 180
  const n4 = rm.graph.getOrCreateNode(new THREE.Vector3(0, 0, 0));
  const n5 = rm.graph.getOrCreateNode(new THREE.Vector3(0, 0, 180));
  rm.graph.addEdge(n4.id, n5.id, 'collector');
  return rm;
}

describe('Arscity v8.0 Gate 5 — Active Public Transit (BRT Trans-Nusantara: Hybrid Auto + Manual)', () => {
  let scene: THREE.Scene;
  let terrain: Terrain;

  beforeEach(() => {
    scene = new THREE.Scene();
    terrain = new Terrain(scene, 600, 32);
  });

  it('1. Auto-generates BRT corridor & Halte shelters along main arterials and supports hybrid manual Halte placement improving walkability', () => {
    const rm = buildCorridorRoadNetwork(scene, terrain);
    const bm = new BuildingManager(scene);

    // Place residential + commercial buildings along arterial AND an outer cluster near (0, 0, 170)
    bm.addBuilding({
      id: 'res_west',
      presetKey: 'rumah_sederhana',
      name: 'Rumah Barat',
      category: 'residential',
      position: new THREE.Vector3(-140, 0, 22),
      rotationY: 0,
      width: 10,
      length: 10,
      floorCount: 1,
      floorHeight: 3.2,
      roofType: 'gable',
      roofOverhang: 0.8,
      wallMaterial: 'plaster',
      wallColor: '#f8fafc',
      roofMaterial: 'clay_tile',
    });
    bm.addBuilding({
      id: 'com_east',
      presetKey: 'ruko_2fl',
      name: 'Ruko Timur',
      category: 'commercial',
      position: new THREE.Vector3(140, 0, -22),
      rotationY: 0,
      width: 10,
      length: 12,
      floorCount: 2,
      floorHeight: 3.4,
      roofType: 'flat',
      roofOverhang: 0.5,
      wallMaterial: 'concrete',
      wallColor: '#e2e8f0',
      roofMaterial: 'concrete',
    });
    bm.addBuilding({
      id: 'outer_south',
      presetKey: 'rumah_sederhana',
      name: 'Klaster Selatan',
      category: 'residential',
      position: new THREE.Vector3(18, 0, 380),
      rotationY: 0,
      width: 10,
      length: 10,
      floorCount: 1,
      floorHeight: 3.2,
      roofType: 'gable',
      roofOverhang: 0.8,
      wallMaterial: 'plaster',
      wallColor: '#f8fafc',
      roofMaterial: 'clay_tile',
    });

    const transit = new TransitWalkabilitySystem(scene);
    const autoReport = transit.rebuildTransitNetwork(rm, bm, null, terrain);

    expect(autoReport.autoStopCount).toBeGreaterThanOrEqual(2);
    expect(autoReport.manualStopCount).toBe(0);
    expect(autoReport.routeLengthM).toBeGreaterThan(200);
    expect(autoReport.routePoints.length).toBeGreaterThanOrEqual(2);
    expect(transit.sheltersGroup.children.length).toBe(autoReport.stopCount);

    // Outer south building (> 350m from arterial) is uncovered initially
    expect(autoReport.coveredBuildingIds).not.toContain('outer_south');
    const scoreBefore = autoReport.walkabilityScore;

    // Player manually places a Halte BRT near the southern district
    const manualStop = transit.addManualStop(
      new THREE.Vector3(8, 0, 360),
      rm,
      bm,
      null,
      terrain,
      'Halte Selatan Mandiri'
    );
    expect(manualStop.isManual).toBe(true);

    const hybridReport = transit.getReport();
    expect(hybridReport.manualStopCount).toBe(1);
    expect(hybridReport.stopCount).toBe(autoReport.autoStopCount + 1);
    expect(hybridReport.coveredBuildingIds).toContain('outer_south');
    expect(hybridReport.walkabilityScore).toBeGreaterThan(scoreBefore);

    // Serialization roundtrip preserves manual Halte stops
    const serialized = transit.serializeManualStops();
    expect(serialized).toHaveLength(1);
    expect(serialized[0].name).toBe('Halte Selatan Mandiri');

    transit.clearManualStops();
    expect(transit.getManualStops()).toHaveLength(0);
    const restored = transit.deserializeManualStops(serialized, rm, bm, null, terrain);
    expect(restored.manualStopCount).toBe(1);

    transit.dispose();
    bm.dispose();
    rm.dispose();
  });

  it('2. Animates BRT Trans-Nusantara buses with livery, stops 4-5 seconds at Halte stops, and boards/alights NPCs', () => {
    const rm = buildCorridorRoadNetwork(scene, terrain);
    const bm = new BuildingManager(scene);
    const transit = new TransitWalkabilitySystem(scene);
    transit.rebuildTransitNetwork(rm, bm, null, terrain);

    const peds = new AmbientPedestrianSystem(scene, rm.graph, bm, terrain);
    peds.setDensity('normal');

    const brt = new BrtTransitManager(scene);
    const initialSnap = brt.rebuildFromTransitSystem(transit, rm, terrain, null, peds);

    expect(initialSnap.enabled).toBe(true);
    expect(initialSnap.activeBusCount).toBeGreaterThanOrEqual(2);
    expect(transit.getSheltersAlwaysVisible()).toBe(true);
    expect(transit.rootGroup.visible).toBe(true);

    // Every bus has Trans-Nusantara livery overlay and dwell duration strictly within [4.0, 5.0]s
    for (const bus of brt.buses) {
      expect(bus.dwellDurationS).toBeGreaterThanOrEqual(BRT_MIN_DWELL_SECONDS);
      expect(bus.dwellDurationS).toBeLessThanOrEqual(BRT_MAX_DWELL_SECONDS);
      expect(bus.visual.root.getObjectByName('TransNusantaraLiveryOverlay')).toBeDefined();
    }

    // Step simulation so buses cruise, arrive at Halte stops, dwell for 4-5s, board/alight, and depart
    let observedDwelling = false;
    let maxObservedDwellS = 0;
    let observedDepartureAfterDwell = false;
    const busDwelledSet = new Set<string>();

    for (let step = 0; step < 360; step++) {
      brt.update(0.1, 8.0, false);
      for (const bus of brt.buses) {
        if (bus.phase === 'dwelling') {
          observedDwelling = true;
          busDwelledSet.add(bus.id);
          expect(bus.speedMps).toBe(0);
          maxObservedDwellS = Math.max(maxObservedDwellS, bus.dwellTimerS);
        } else if (busDwelledSet.has(bus.id) && (bus.phase === 'departing' || bus.phase === 'cruising')) {
          observedDepartureAfterDwell = true;
        }
      }
    }

    const afterSnap = brt.getSnapshot();
    expect(observedDwelling).toBe(true);
    expect(observedDepartureAfterDwell).toBe(true);
    expect(maxObservedDwellS).toBeGreaterThanOrEqual(BRT_MIN_DWELL_SECONDS - 0.15);
    expect(maxObservedDwellS).toBeLessThanOrEqual(BRT_MAX_DWELL_SECONDS + 0.15);
    expect(afterSnap.totalBoarded).toBeGreaterThan(0);
    expect(afterSnap.totalAlighted).toBeGreaterThan(0);
    expect(peds.brtBoardingPulseCount).toBeGreaterThan(0);

    brt.dispose();
    peds.dispose();
    transit.dispose();
    bm.dispose();
    rm.dispose();
  });

  it('3. Cuts private car density up to 25% within 250m of active Halte stops and restores baseline when BRT is disabled', () => {
    // Pure boundary checks at 249m (inside) vs 251m (outside)
    const singleStop = [{ x: 0, z: 0 }];
    expect(getLocalBrtCarSuppressionAt(249, 0, singleStop, true)).toBe(BRT_MAX_CAR_REDUCTION_RATIO);
    expect(getLocalBrtCarSuppressionAt(BRT_CAR_REDUCTION_RADIUS_M, 0, singleStop, true)).toBe(BRT_MAX_CAR_REDUCTION_RATIO);
    expect(getLocalBrtCarSuppressionAt(251, 0, singleStop, true)).toBe(0);
    expect(getLocalBrtCarSuppressionAt(10, 0, singleStop, false)).toBe(0);

    const fullCov = computeBrtPrivateCarReduction(singleStop, [{ x: 50, z: 0 }, { x: -120, z: 40 }], true);
    expect(fullCov.reductionPct).toBe(25);
    const halfCov = computeBrtPrivateCarReduction(singleStop, [{ x: 50, z: 0 }, { x: 400, z: 0 }], true);
    expect(halfCov.reductionPct).toBe(13); // 0.5 * 25 = 12.5 -> 13%

    // End-to-end integration with AmbientTrafficSystem
    const rm = buildCorridorRoadNetwork(scene, terrain);
    const bm = new BuildingManager(scene);
    const traffic = new AmbientTrafficSystem(scene, rm.graph, terrain, 75);
    traffic.setDensity('high');
    const baselineVehicles = traffic.agents.length;
    expect(baselineVehicles).toBeGreaterThanOrEqual(12);

    const transit = new TransitWalkabilitySystem(scene);
    transit.rebuildTransitNetwork(rm, bm, null, terrain);

    const brt = new BrtTransitManager(scene);
    const snap = brt.rebuildFromTransitSystem(transit, rm, terrain, traffic, null);
    expect(snap.privateCarReductionPct).toBeGreaterThanOrEqual(20);
    expect(snap.privateCarReductionPct).toBeLessThanOrEqual(25);
    const reducedVehicles = traffic.agents.length;
    expect(reducedVehicles).toBeLessThan(baselineVehicles);

    // Disabling BRT restores baseline private car density
    brt.setEnabled(false, transit, rm);
    expect(traffic.getBrtPrivateCarReductionPct()).toBe(0);
    expect(traffic.agents.length).toBeGreaterThanOrEqual(baselineVehicles - 1);

    brt.dispose();
    traffic.dispose();
    transit.dispose();
    bm.dispose();
    rm.dispose();
  });

  it('4. Handles empty road graphs gracefully and exposes clean emoji-free BRT controls in BottomToolbar', () => {
    const rm = new RoadManager(scene);
    rm.terrain = terrain;
    const transit = new TransitWalkabilitySystem(scene);
    const brt = new BrtTransitManager(scene);

    const emptyReport = transit.rebuildTransitNetwork(rm, null, null, terrain);
    expect(emptyReport.stopCount).toBe(0);
    const emptySnap = brt.rebuildFromTransitSystem(transit, rm, terrain, null, null);
    expect(emptySnap.activeBusCount).toBe(0);
    expect(() => brt.update(0.016, 12.0, false)).not.toThrow();

    brt.dispose();
    expect(brt.rootGroup.parent).toBeNull();
    transit.dispose();
    rm.dispose();

    const toolbarSrc = fs.readFileSync(
      path.resolve(__dirname, '../src/ui/components/BottomToolbar.tsx'),
      'utf-8'
    );
    expect(toolbarSrc).toContain('+ Halte BRT');
    expect(toolbarSrc).toContain('brtTransitEnabled');
    expect(toolbarSrc).toContain('isPlacingBrtHalte');
  });

  it('5. Tilts BRT bus nose UP on uphill slopes (-pitch rotation.x) and clears fleet from corridor during Car Free Day', () => {
    // Build uphill ramp rising monotonically along +X so a +X traveling bus climbs uphill
    const hillTerrain = new Terrain(scene, 400, 32);
    const posAttr = hillTerrain.mesh.geometry.attributes.position as THREE.BufferAttribute;
    for (let i = 0; i < posAttr.count; i++) {
      const vx = posAttr.getX(i);
      const y = Math.max(0.4, 2.0 + vx * 0.08);
      posAttr.setY(i, y);
      hillTerrain.unifiedHeightmap[i] = y;
    }
    posAttr.needsUpdate = true;

    const rm = new RoadManager(scene);
    rm.terrain = hillTerrain;
    const n0 = rm.graph.getOrCreateNode(new THREE.Vector3(-120, 0, 0));
    const n1 = rm.graph.getOrCreateNode(new THREE.Vector3(120, 0, 0));
    rm.graph.addEdge(n0.id, n1.id, 'arterial');

    const transit = new TransitWalkabilitySystem(scene);
    transit.rebuildTransitNetwork(rm, null, null, hillTerrain);

    const brt = new BrtTransitManager(scene);
    brt.rebuildFromTransitSystem(transit, rm, hillTerrain, null, null);
    expect(brt.buses.length).toBeGreaterThanOrEqual(1);

    const climbingBus = brt.buses[0];
    climbingBus.direction = 1;
    climbingBus.corridorT = 0.5;
    climbingBus.phase = 'cruising';
    brt.update(0.05, 12.0, false);

    // Climbing uphill (+pitch) MUST apply negative X rotation so +Z nose tilts upward!
    expect(climbingBus.pitch).toBeGreaterThan(0.02);
    expect(climbingBus.visual.root.rotation.x).toBeLessThan(-0.02);
    expect(climbingBus.visual.root.rotation.x).toBeCloseTo(-climbingBus.pitch, 4);

    // Car Free Day clears/hides BRT buses from the arterial corridor and restores when ended
    expect(brt.rootGroup.visible).toBe(true);
    brt.setCarFreeCorridorPaused(true);
    expect(brt.rootGroup.visible).toBe(false);
    brt.setCarFreeCorridorPaused(false);
    expect(brt.rootGroup.visible).toBe(true);

    brt.dispose();
    transit.dispose();
    rm.dispose();
    hillTerrain.dispose();
  });
});
