import { describe, it, expect } from 'vitest';
import * as THREE from 'three';
import fs from 'node:fs';
import path from 'node:path';
import { RoadManager } from '../src/roads/RoadManager';
import { AmbientTrafficSystem } from '../src/simulation/AmbientTrafficSystem';
import { AmbientCyclistSystem } from '../src/simulation/AmbientCyclistSystem';
import { AmbientPedestrianSystem } from '../src/simulation/AmbientPedestrianSystem';
import { RailTransitSystem } from '../src/simulation/RailTransitSystem';
import {
  CitizenTripManager,
  computeJobsHousingBalance,
} from '../src/simulation/CitizenTripManager';
import { CityPulseAdvisor } from '../src/simulation/CityPulseAdvisor';
import type { BuildingInstance } from '../src/buildings/PrefabTypes';

function makeBuilding(
  id: string,
  name: string,
  presetKey: string,
  category: 'residential' | 'commercial' | 'public',
  pos: THREE.Vector3,
  floors: number = 2
): BuildingInstance {
  return {
    id,
    name,
    presetKey,
    category,
    position: pos.clone(),
    rotationY: 0,
    width: 10,
    length: 12,
    floorCount: floors,
    floorHeight: 3.4,
    roofType: 'hip',
    roofOverhang: 1.0,
    wallMaterial: 'plaster',
    wallColor: '#F8FAFC',
    roofMaterial: 'clay_tile',
  } as BuildingInstance;
}

describe('Arscity v8.5 Gate 3 — Real Origin-Destination Citizens & Vehicles, Click-to-Follow & Jobs/Housing Balance', () => {
  it('1. Binds active vehicles, cyclists, and pedestrians to real Home Origin -> Destination profiles adapting by time of day', () => {
    const scene = new THREE.Scene();
    const roadManager = new RoadManager(scene);
    roadManager.addRoad(new THREE.Vector3(-50, 0, 0), new THREE.Vector3(50, 0, 0), 'collector', undefined, { skipAnimation: true });
    roadManager.addRoad(new THREE.Vector3(-50, 0, 18), new THREE.Vector3(50, 0, 18), 'cycle', undefined, { skipAnimation: true });

    const bldMap = new Map<string, BuildingInstance>([
      ['b_home', makeBuilding('b_home', 'Rumah Joglo Asri', 'joglo', 'residential', new THREE.Vector3(-32, 0, -14), 2)],
      ['b_office', makeBuilding('b_office', 'Menara Kantor Nusantara', 'kantor_modern', 'commercial', new THREE.Vector3(34, 0, -14), 4)],
      ['b_ruko', makeBuilding('b_ruko', 'Ruko Kopi Malioboro', 'ruko_nusantara', 'commercial', new THREE.Vector3(8, 0, -14), 2)],
    ]);
    const mockBuildingMgr = { buildings: bldMap } as any;

    const traffic = new AmbientTrafficSystem(scene, roadManager.graph, null, 16);
    const cyclists = new AmbientCyclistSystem(scene, roadManager.graph, null, 16);
    const peds = new AmbientPedestrianSystem(scene, roadManager.graph, mockBuildingMgr, null);
    const rail = new RailTransitSystem(scene, null, roadManager);
    rail.addTrack(new THREE.Vector3(-50, 0, 32), new THREE.Vector3(50, 0, 32), 'lrt_elevated');
    rail.addStationAtPosition(new THREE.Vector3(0, 0, 32), 'Stasiun LRT Sentral');

    traffic.rebuildAgents();
    cyclists.rebuildAgents();
    peds.rebuildAgents();

    const tripMgr = new CitizenTripManager(scene);
    tripMgr.bindSubsystems({
      buildingManager: mockBuildingMgr,
      roadManager,
      trafficSystem: traffic,
      cyclistSystem: cyclists,
      pedestrianSystem: peds,
      railSystem: rail,
    });

    // Morning commute (08:00): Home -> Destination (Office / Ruko / LRT Station)
    tripMgr.setTimeOfDay(8.0);
    tripMgr.rebuildTrips();
    expect(tripMgr.trips.size).toBeGreaterThan(0);

    const vehicleTrip = Array.from(tripMgr.trips.values()).find((t) => t.agentType === 'vehicle')!;
    const cyclistTrip = Array.from(tripMgr.trips.values()).find((t) => t.agentType === 'cyclist')!;
    const pedTrip = Array.from(tripMgr.trips.values()).find((t) => t.agentType === 'pedestrian')!;

    expect(vehicleTrip).toBeTruthy();
    expect(['Mobil', 'Skuter', 'BRT']).toContain(vehicleTrip.mode);
    expect(vehicleTrip.originLabel).toBe('Rumah Joglo Asri');
    expect(vehicleTrip.purpose).toContain('Komuter Pagi');
    expect(vehicleTrip.routePoints.length).toBeGreaterThanOrEqual(10);

    expect(cyclistTrip).toBeTruthy();
    expect(cyclistTrip.mode).toBe('Sepeda');

    expect(pedTrip).toBeTruthy();
    expect(['Jalan Kaki', 'BRT', 'LRT']).toContain(pedTrip.mode);

    // Evening return (17:30): Reverses Origin -> Destination back to Home
    tripMgr.setTimeOfDay(17.5);
    const eveningVehicleTrip = tripMgr.getTrip(vehicleTrip.tripKey)!;
    expect(eveningVehicleTrip.destinationLabel).toBe('Rumah Joglo Asri');
    expect(eveningVehicleTrip.purpose).toContain('Pulang');

    tripMgr.dispose();
    rail.dispose();
    peds.dispose();
    cyclists.dispose();
    traffic.dispose();
    roadManager.dispose();
  });

  it('2. Picks clicked vehicle/pedestrian via ray, highlights 3D Origin->Destination route line, and tracks live position until Esc detach', () => {
    const scene = new THREE.Scene();
    const roadManager = new RoadManager(scene);
    roadManager.addRoad(new THREE.Vector3(-45, 0, 0), new THREE.Vector3(45, 0, 0), 'collector', undefined, { skipAnimation: true });

    const traffic = new AmbientTrafficSystem(scene, roadManager.graph, null, 12);
    traffic.rebuildAgents();
    expect(traffic.agents.length).toBeGreaterThan(0);

    const tripMgr = new CitizenTripManager(scene);
    tripMgr.bindSubsystems({ roadManager, trafficSystem: traffic });
    tripMgr.rebuildTrips();

    const targetVehicle = traffic.agents[0];
    const clickRay = new THREE.Ray(
      new THREE.Vector3(targetVehicle.position.x, targetVehicle.position.y + 15, targetVehicle.position.z),
      new THREE.Vector3(0, -1, 0)
    );

    const picked = tripMgr.pickNearestAgentToRay(clickRay, 3.2);
    expect(picked).toBeTruthy();
    expect(picked!.tripKey).toBe(`vehicle:${targetVehicle.id}`);

    // Select & verify 3D route highlight line becomes visible
    tripMgr.selectTrip(picked!.tripKey);
    expect(tripMgr.routeHighlightGroup.visible).toBe(true);
    expect(tripMgr.routeHighlightGroup.getObjectByName(`CitizenTripRouteLine_${picked!.tripKey}`)).toBeTruthy();

    // Activate [Ikuti Perjalanan] follow camera & confirm live tracking updates as vehicle drives
    expect(tripMgr.setFollowingTrip(true)).toBe(true);
    expect(tripMgr.followingTripKey).toBe(picked!.tripKey);

    const posBefore = tripMgr.getLiveAgentPosition(picked!.tripKey)!;
    for (let i = 0; i < 20; i++) traffic.update(0.05);
    const posAfter = tripMgr.getLiveAgentPosition(picked!.tripKey)!;
    expect(posAfter.distanceTo(posBefore)).toBeGreaterThan(0.5);

    // Esc detach clears follow without losing selection, and clearSelection hides 3D route line
    tripMgr.stopFollowing();
    expect(tripMgr.followingTripKey).toBeNull();
    tripMgr.clearSelection();
    expect(tripMgr.routeHighlightGroup.visible).toBe(false);

    tripMgr.dispose();
    traffic.dispose();
    roadManager.dispose();
  });

  it('3. Computes real Jobs vs Housing balance, modulates AmbientTrafficSystem commuter volume, and surfaces in CityPulseAdvisor', () => {
    // Empty city
    const emptyBal = computeJobsHousingBalance([]);
    expect(emptyBal.status).toBe('belum_terbentuk');
    expect(emptyBal.commuterTrafficMultiplier).toBe(1.0);

    // Dormitory residential-only city -> Defisit Lapangan Kerja & surging commuter multiplier
    const housingOnly = [
      makeBuilding('h1', 'Rumah 1', 'rumah_minimalis', 'residential', new THREE.Vector3(0, 0, 0), 2),
      makeBuilding('h2', 'Apartemen Hijau', 'apartemen_hijau', 'residential', new THREE.Vector3(20, 0, 0), 6),
      makeBuilding('h3', 'Rusun Nusantara', 'rusun', 'residential', new THREE.Vector3(40, 0, 0), 5),
    ];
    const deficitJobs = computeJobsHousingBalance(housingOnly);
    expect(deficitJobs.status).toBe('kurang_kerja');
    expect(deficitJobs.balanceScore).toBeLessThan(70);
    expect(deficitJobs.commuterTrafficMultiplier).toBeGreaterThan(1.2);

    // Balanced city -> Seimbang & lower calm commuter multiplier
    const balancedCity = [
      makeBuilding('h1', 'Apartemen Hijau', 'apartemen_hijau', 'residential', new THREE.Vector3(0, 0, 0), 6),
      makeBuilding('j1', 'Kantor Kreatif', 'kantor_modern', 'commercial', new THREE.Vector3(30, 0, 0), 4),
    ];
    const balanced = computeJobsHousingBalance(balancedCity);
    expect(balanced.status).toBe('seimbang');
    expect(balanced.balanceScore).toBeGreaterThanOrEqual(82);
    expect(balanced.commuterTrafficMultiplier).toBeLessThan(deficitJobs.commuterTrafficMultiplier);

    // Verify AmbientTrafficSystem genuinely modulates commuter traffic volume from balance multiplier
    const scene = new THREE.Scene();
    const rm = new RoadManager(scene);
    rm.addRoad(new THREE.Vector3(-90, 0, 0), new THREE.Vector3(90, 0, 0), 'arterial', undefined, { skipAnimation: true });
    rm.addRoad(new THREE.Vector3(-90, 0, 30), new THREE.Vector3(90, 0, 30), 'arterial', undefined, { skipAnimation: true });

    const traffic = new AmbientTrafficSystem(scene, rm.graph, null, 40);
    traffic.setJobsHousingCommuterMultiplier(balanced.commuterTrafficMultiplier, true);
    const calmCount = traffic.agents.length;

    traffic.setJobsHousingCommuterMultiplier(deficitJobs.commuterTrafficMultiplier, true);
    const surgeCount = traffic.agents.length;
    expect(surgeCount).toBeGreaterThan(calmCount);

    // Verify CityPulseAdvisor surfaces real Jobs/Housing imbalance alert
    const advisor = new CityPulseAdvisor();
    const alert = advisor.evaluate(
      {
        hour: 10.0,
        wetnessFactor: 0,
        floodedAreaM2: 0,
        floodedBuildingCount: 0,
        buildingCount: 4,
        greenRatioPercent: 25,
        trafficPhaseLabel: 'Siang Plaza',
        isRushHour: false,
        jobsHousingBalanceScore: deficitJobs.balanceScore,
        jobsHousingStatus: deficitJobs.status,
        jobsToHousingRatio: deficitJobs.jobsToHousingRatio,
        housingUnits: deficitJobs.housingUnits,
        jobsCount: deficitJobs.jobsCount,
      },
      60
    );
    expect(alert).toBeTruthy();
    expect(alert!.id).toBe('jobs_housing_imbalance');
    expect(alert!.title).toContain('Defisit Lapangan Kerja');

    traffic.dispose();
    rm.dispose();
  });

  it('4. Renders CitizenTripPill Dark Navy Glass capsule & AnalysisOverlay Jobs/Housing balance card with 0 Unicode emojis', () => {
    const pillSrc = fs.readFileSync(path.resolve('src/ui/components/CitizenTripPill.tsx'), 'utf8');
    const analysisSrc = fs.readFileSync(path.resolve('src/ui/components/AnalysisOverlay.tsx'), 'utf8');
    const hudSrc = fs.readFileSync(path.resolve('src/ui/components/HudLayout.tsx'), 'utf8');

    expect(pillSrc).toContain('arscity-hud-panel');
    expect(pillSrc).toContain('Ikuti Perjalanan');
    expect(analysisSrc).toContain('Hunian vs Lapangan Kerja');
    expect(hudSrc).toContain('CitizenTripPill');

    const emojiRegex = /[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/u;
    expect(emojiRegex.test(pillSrc)).toBe(false);
    expect(emojiRegex.test(analysisSrc)).toBe(false);
  });

  it('5. Regression: lazily rebuilds stale trips when clicking newly spawned cyclists, ignores inactive night cyclists, and genuinely rebuilds traffic volume on Jobs/Housing imbalance', () => {
    const scene = new THREE.Scene();
    const rm = new RoadManager(scene);
    rm.addRoad(new THREE.Vector3(-80, 0, 0), new THREE.Vector3(80, 0, 0), 'arterial', undefined, { skipAnimation: true });
    rm.addRoad(new THREE.Vector3(-80, 0, 20), new THREE.Vector3(80, 0, 20), 'arterial', undefined, { skipAnimation: true });

    const traffic = new AmbientTrafficSystem(scene, rm.graph, null, 60);
    traffic.rebuildAgents();
    const cyclists = new AmbientCyclistSystem(scene, rm.graph, null, 32);

    const blds = new Map<string, any>();
    // Start balanced (1 house + 1 small office)
    blds.set('h1', { id: 'h1', name: 'Rumah 1', presetKey: 'house_36', category: 'residential', position: new THREE.Vector3(-10, 0, -10), width: 8, length: 10, floorCount: 2 });
    blds.set('o1', { id: 'o1', name: 'Kafe 1', presetKey: 'kafe_nusantara', category: 'commercial', position: new THREE.Vector3(10, 0, -10), width: 6, length: 6, floorCount: 1 });

    const tripMgr = new CitizenTripManager(scene);
    tripMgr.bindSubsystems({
      buildingManager: { buildings: blds } as any,
      roadManager: rm,
      trafficSystem: traffic,
      cyclistSystem: cyclists,
    });
    const balReport = tripMgr.rebuildTrips();
    const balancedTrafficCount = traffic.agents.length;
    expect(balReport.commuterTrafficMultiplier).toBeLessThan(1.1);

    // Add 6 big office towers -> severe housing deficit -> rebuildTrips() must genuinely raise live vehicle count!
    for (let i = 0; i < 6; i++) {
      blds.set(`office_${i}`, {
        id: `office_${i}`,
        name: `Menara Kantor ${i}`,
        presetKey: 'office_tower',
        category: 'commercial',
        position: new THREE.Vector3(20 + i * 12, 0, -15),
        width: 14,
        length: 14,
        floorCount: 6,
      });
    }
    const imbReport = tripMgr.rebuildTrips();
    expect(imbReport.status).toBe('kurang_hunian');
    expect(traffic.agents.length).toBeGreaterThan(balancedTrafficCount);

    // Now add a cycle road AFTER trips were already built (stale trips map!)
    rm.addRoad(new THREE.Vector3(-80, 0, -25), new THREE.Vector3(80, 0, -25), 'cycle', undefined, { skipAnimation: true });
    cyclists.setTimeOfDay(2.0); // Late night: only a small subset of cyclists active
    cyclists.rebuildAgents();
    const activeAtNight = cyclists.getActiveCount();
    expect(cyclists.agents.length).toBeGreaterThan(activeAtNight);

    // Clicking an ACTIVE newly spawned cyclist lazily populates its trip (never returns null!)
    const activeCyc = cyclists.agents[0];
    const hitActive = tripMgr.pickNearestAgentToRay(
      new THREE.Ray(new THREE.Vector3(activeCyc.position.x, 20, activeCyc.position.z), new THREE.Vector3(0, -1, 0)),
      3.0
    );
    expect(hitActive).toBeTruthy();
    expect(hitActive!.agentType).toBe('cyclist');

    // Clicking an INACTIVE (invisible) night cyclist must NOT select it!
    const inactiveCyc = cyclists.agents[cyclists.agents.length - 1];
    // Move inactive cyclist well away from active cyclists & roads
    inactiveCyc.position.set(140, 0, 140);
    const hitInactive = tripMgr.pickNearestAgentToRay(
      new THREE.Ray(new THREE.Vector3(140, 20, 140), new THREE.Vector3(0, -1, 0)),
      2.5
    );
    expect(hitInactive).toBeNull();

    tripMgr.dispose();
    cyclists.dispose();
    traffic.dispose();
    rm.dispose();
  });
});
