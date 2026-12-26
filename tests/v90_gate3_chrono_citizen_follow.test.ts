import { describe, it, expect } from 'vitest';
import * as THREE from 'three';
import {
  ChronoUrbanismSystem,
  evaluateChronoUrbanismPhase,
  ANGKRINGAN_MIN_SIDEWALK_M,
  ANGKRINGAN_MIN_WALKABILITY,
} from '../src/simulation/ChronoUrbanismSystem';
import { CitizenTripManager } from '../src/simulation/CitizenTripManager';
import { RoadManager } from '../src/roads/RoadManager';
import { BuildingManager } from '../src/buildings/BuildingManager';
import { LandscapeManager } from '../src/world/LandscapeManager';
import { AmbientPedestrianSystem } from '../src/simulation/AmbientPedestrianSystem';
import { FloodSimulationSystem } from '../src/simulation/FloodSimulationSystem';
import { Terrain } from '../src/world/Terrain';
import type { BuildingInstance } from '../src/buildings/PrefabTypes';

function makeRuko(id: string, x: number, z: number): BuildingInstance {
  return {
    id,
    presetKey: 'ruko_nusantara_3fl',
    name: `Ruko ${id}`,
    category: 'commercial',
    position: new THREE.Vector3(x, 0, z),
    rotationY: 0,
    width: 8,
    length: 10,
    floorCount: 3,
    floorHeight: 3.4,
    roofType: 'limasan',
    roofOverhang: 1.2,
    wallMaterial: 'plaster',
    wallColor: '#F8FAFC',
    roofMaterial: 'clay_tile',
    hasFrontArcade: true,
  };
}

describe('Arscity v9.0 Gate 3 — 3-Phase Chrono-Urbanism & "Jalani Hari Warga" Citizen Thought Evaluation', () => {
  it('1. Evaluates 3 distinct Chrono-Urbanism phases and strictly restricts Evening Angkringan/Lesehan ONLY to wide walkable sidewalks (never narrow alleys)', () => {
    expect(evaluateChronoUrbanismPhase(7.5)).toBe('morning_market');
    expect(evaluateChronoUrbanismPhase(12.5)).toBe('midday_terrace');
    expect(evaluateChronoUrbanismPhase(19.5)).toBe('evening_angkringan');
    expect(evaluateChronoUrbanismPhase(2.0)).toBe('off_peak');

    const scene = new THREE.Scene();
    const terrain = new Terrain(scene, 240);
    const rm = new RoadManager(scene);
    const bm = new BuildingManager(scene);
    const lm = new LandscapeManager(scene);

    // Wide arterial corridor (asphalt +-13m + 5.5m sidewalk to 18.5m) WITH ruko forecourts & shade trees -> MUST qualify for Morning/Midday/Evening Angkringan
    rm.addRoad(new THREE.Vector3(-45, 0, 0), new THREE.Vector3(45, 0, 0), 'arterial');
    bm.addBuilding(makeRuko('ruko_west', -16, 24.5), { skipAnimation: true });
    bm.addBuilding(makeRuko('ruko_east', 16, 24.5), { skipAnimation: true });
    for (let i = -2; i <= 2; i++) {
      lm.addItem(
        { id: `shade_t_${i}`, type: 'tree_asam_jawa', position: new THREE.Vector3(i * 12, 0, 17), radius: 3.2 },
        { skipAnimation: true }
      );
    }

    // Separate bare narrow alley (4m road, narrow <1.2m sidewalk, no shade/ruko) -> MUST NOT spawn Angkringan!
    rm.addRoad(new THREE.Vector3(-30, 0, -70), new THREE.Vector3(30, 0, -70), 'alley');

    const chrono = new ChronoUrbanismSystem(scene);
    const corridors = chrono.rebuildForWorld({
      roadManager: rm,
      buildingManager: bm,
      landscapeManager: lm,
      terrain,
    });

    const qualified = corridors.filter((c) => c.qualifiesForAngkringan);
    const alleyCorridors = corridors.filter((c) => c.roadType === 'alley');

    expect(qualified.length).toBeGreaterThan(0);
    for (const q of qualified) {
      expect(q.sidewalkWidthM).toBeGreaterThanOrEqual(ANGKRINGAN_MIN_SIDEWALK_M);
      expect(q.walkabilityScore).toBeGreaterThanOrEqual(ANGKRINGAN_MIN_WALKABILITY);
      // Confirm zero tree-trunk clipping on any qualified sidewalk bay!
      for (const tree of lm.items.values()) {
        expect(Math.hypot(q.position.x - tree.position.x, q.position.z - tree.position.z)).toBeGreaterThanOrEqual(2.2);
      }
    }
    // Every narrow alley corridor MUST be strictly rejected for Angkringan!
    for (const a of alleyCorridors) {
      expect(a.qualifiesForAngkringan).toBe(false);
    }

    // Phase 1: Morning (07:30 WIB) -> breakfast stalls visible, midday & evening hidden
    chrono.update(0.05, 7.5, 'clear');
    const tMorning = chrono.getTelemetry();
    expect(tMorning.activePhase).toBe('morning_market');
    expect(tMorning.morningStallCount).toBeGreaterThan(0);
    expect(tMorning.middayParasolCount).toBe(0);
    expect(tMorning.eveningAngkringanCount).toBe(0);

    // Phase 2: Midday (12:30 WIB) -> shaded cafe parasols & terraces visible
    chrono.update(0.05, 12.5, 'clear');
    const tMidday = chrono.getTelemetry();
    expect(tMidday.activePhase).toBe('midday_terrace');
    expect(tMidday.middayParasolCount).toBeGreaterThan(0);
    expect(tMidday.eveningAngkringanCount).toBe(0);

    // Phase 3: Evening (19:45 WIB) -> Angkringan carts, lesehan mats, warm lanterns & animated grill smoke wisps!
    chrono.update(0.05, 19.75, 'clear');
    const tEvening = chrono.getTelemetry();
    expect(tEvening.activePhase).toBe('evening_angkringan');
    expect(tEvening.eveningAngkringanCount).toBeGreaterThan(0);
    expect(tEvening.eveningLesehanCount).toBeGreaterThan(0);
    expect(tEvening.eveningLanternCount).toBeGreaterThanOrEqual(5);
    expect(tEvening.grillSmokeWispCount).toBeGreaterThan(0);

    // 2D mode hides Chrono-Urbanism props cleanly
    chrono.set2DModeHidden(true);
    expect(chrono.rootGroup.visible).toBe(false);

    chrono.dispose();
    lm.dispose();
    bm.dispose();
    rm.dispose();
  });

  it('2. "Jalani Hari Warga" Citizen Thought Card computes real measured shade, flood wetness, acoustic dBA, and Chrono-Urbanism perceptions around the NPC', () => {
    const scene = new THREE.Scene();
    const terrain = new Terrain(scene, 240);
    const rm = new RoadManager(scene);
    const bm = new BuildingManager(scene);
    const lm = new LandscapeManager(scene);
    const flood = new FloodSimulationSystem(scene, null);
    const chrono = new ChronoUrbanismSystem(scene);

    rm.addRoad(new THREE.Vector3(-40, 0, 0), new THREE.Vector3(40, 0, 0), 'arterial');
    bm.addBuilding(makeRuko('ruko_1', 0, 18), { skipAnimation: true });
    for (let i = -2; i <= 2; i++) {
      lm.addItem(
        { id: `t_${i}`, type: 'tree_asam_jawa', position: new THREE.Vector3(i * 10, 0, 12), radius: 3.4 },
        { skipAnimation: true }
      );
    }

    const peds = new AmbientPedestrianSystem(scene, rm.graph, bm, terrain);
    peds.rebuildAgents();
    expect(peds.agents.length).toBeGreaterThan(0);

    chrono.rebuildForWorld({ roadManager: rm, buildingManager: bm, landscapeManager: lm, terrain });
    chrono.update(0.05, 19.5, 'clear');

    const trips = new CitizenTripManager(scene);
    trips.bindSubsystems({
      buildingManager: bm,
      roadManager: rm,
      terrain,
      pedestrianSystem: peds,
    });
    trips.setTimeOfDay(19.5);
    trips.rebuildTrips();

    const firstPed = peds.agents[0];
    const tripKey = `pedestrian:${firstPed.id}`;
    expect(trips.getTrip(tripKey)).not.toBeNull();

    // Inject real 16cm puddle right under the followed citizen -> Kartu Pikiran Warga MUST report flood wetness!
    flood.syncEnvironment(terrain, null, lm, null, null, bm);
    flood.seedFloodPuddle(firstPed.position.x, firstPed.position.z, 18, 0.18);

    const thoughtSnap = trips.evaluateCitizenThoughts(tripKey, {
      floodSimulationSystem: flood,
      roadManager: rm,
      landscapeManager: lm,
      buildingManager: bm,
      chronoUrbanismSystem: chrono,
      hour: 19.5,
      wetness: 0.75,
    });

    expect(thoughtSnap).not.toBeNull();
    expect(thoughtSnap!.floodDepthCm).toBeGreaterThanOrEqual(10);
    expect(thoughtSnap!.noiseDba).toBeGreaterThan(35);
    expect(thoughtSnap!.thoughts.some((t) => t.category === 'flood')).toBe(true);
    expect(thoughtSnap!.thoughts.length).toBeGreaterThanOrEqual(2);

    // Route highlight can be hidden cleanly during 1:1 Citizen Follow
    trips.selectTrip(tripKey);
    trips.setRouteHighlightVisible(false);
    expect(trips.routeHighlightGroup.visible).toBe(false);
    trips.setRouteHighlightVisible(true);

    trips.dispose();
    peds.dispose();
    flood.dispose();
    chrono.dispose();
    lm.dispose();
    bm.dispose();
    rm.dispose();
  });
});
