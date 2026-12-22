import { describe, it, expect, beforeEach } from 'vitest';
import * as THREE from 'three';
import * as fs from 'fs';
import * as path from 'path';
import { Terrain } from '../src/world/Terrain';
import { RoadManager } from '../src/roads/RoadManager';
import {
  BuildingManager,
  getZoneNightWindowOccupancy,
  isArchitecturalLandmarkOrPendopo,
} from '../src/buildings/BuildingManager';
import { LightingSystem } from '../src/core/engine/LightingSystem';
import { MaterialLibrary } from '../src/materials/MaterialLibrary';
import { AmbientTrafficSystem } from '../src/simulation/AmbientTrafficSystem';
import { AmbientPedestrianSystem } from '../src/simulation/AmbientPedestrianSystem';
import {
  CityEventManager,
  evaluateCityEventSchedule,
} from '../src/simulation/CityEventManager';
import { WasmCoreBridge } from '../src/wasm/WasmCoreBridge';

function buildMixedArterialCollectorRoad(scene: THREE.Scene, terrain: Terrain): RoadManager {
  const rm = new RoadManager(scene);
  rm.terrain = terrain;
  const n0 = rm.graph.getOrCreateNode(new THREE.Vector3(-120, 0, 0));
  const n1 = rm.graph.getOrCreateNode(new THREE.Vector3(0, 0, 0));
  const n2 = rm.graph.getOrCreateNode(new THREE.Vector3(120, 0, 0));
  rm.graph.addEdge(n0.id, n1.id, 'arterial');
  rm.graph.addEdge(n1.id, n2.id, 'arterial');

  const c0 = rm.graph.getOrCreateNode(new THREE.Vector3(-80, 0, 60));
  const c1 = rm.graph.getOrCreateNode(new THREE.Vector3(80, 0, 60));
  rm.graph.addEdge(c0.id, c1.id, 'collector');
  return rm;
}

describe('Arscity v8.0 Gate 7 — Nightlife, Facade Lighting, & City Events (Car Free Day / Pasar Malam)', () => {
  let scene: THREE.Scene;
  let terrain: Terrain;

  beforeEach(() => {
    scene = new THREE.Scene();
    terrain = new Terrain(scene, 400, 32);
    MaterialLibrary.getInstance().setNightGlow(0);
  });

  it('1. Applies zone-based night window occupancy schedules (offices dim after 21:00, ruko/cafes stay warm until 23:00, residential staggered)', () => {
    // Pure schedule assertions
    const office1930 = getZoneNightWindowOccupancy('commercial', 'office_tower', 'Menara Kantor', 5, 19.5);
    const office2145 = getZoneNightWindowOccupancy('commercial', 'office_tower', 'Menara Kantor', 5, 21.75);
    expect(office1930.zoneClass).toBe('office');
    expect(office1930.litRatio).toBeGreaterThan(0.65);
    expect(office2145.litRatio).toBeLessThan(0.25);

    const ruko2215 = getZoneNightWindowOccupancy('commercial', 'ruko_3fl', 'Ruko Kopi Nusantara', 3, 22.25);
    const ruko2330 = getZoneNightWindowOccupancy('commercial', 'ruko_3fl', 'Ruko Kopi Nusantara', 3, 23.5);
    expect(ruko2215.zoneClass).toBe('ruko_cafe');
    expect(ruko2215.litRatio).toBeGreaterThan(0.75);
    expect(ruko2330.litRatio).toBeLessThan(ruko2215.litRatio);

    const res1930 = getZoneNightWindowOccupancy('residential', 'rumah_modern', 'Rumah Tropis', 2, 19.5);
    const res2130 = getZoneNightWindowOccupancy('residential', 'rumah_modern', 'Rumah Tropis', 2, 21.5);
    const res2315 = getZoneNightWindowOccupancy('residential', 'rumah_modern', 'Rumah Tropis', 2, 23.25);
    const res0200 = getZoneNightWindowOccupancy('residential', 'rumah_modern', 'Rumah Tropis', 2, 2.0);
    const res0500 = getZoneNightWindowOccupancy('residential', 'rumah_modern', 'Rumah Tropis', 2, 5.0);
    expect(res1930.litRatio).toBeGreaterThan(res2130.litRatio);
    expect(res2130.litRatio).toBeGreaterThan(res2315.litRatio);
    expect(res2315.litRatio).toBeGreaterThan(res0200.litRatio);
    expect(res0500.litRatio).toBeGreaterThan(res0200.litRatio);

    // Live 3D BuildingManager window material switching at 21:45 WIB
    const bm = new BuildingManager(scene);
    bm.addBuilding(
      {
        id: 'office_b1',
        presetKey: 'office_midrise',
        name: 'Menara Kantor Pusat',
        category: 'commercial',
        position: new THREE.Vector3(-30, 0, 20),
        rotationY: 0,
        width: 14,
        length: 14,
        floorCount: 5,
        floorHeight: 3.6,
        roofType: 'flat',
        roofOverhang: 0.4,
        wallMaterial: 'concrete',
        wallColor: '#e2e8f0',
        roofMaterial: 'concrete',
      },
      { skipAnimation: true }
    );
    bm.addBuilding(
      {
        id: 'ruko_b1',
        presetKey: 'ruko_3fl',
        name: 'Ruko Kafe Senja',
        category: 'commercial',
        position: new THREE.Vector3(30, 0, 20),
        rotationY: 0,
        width: 12,
        length: 14,
        floorCount: 3,
        floorHeight: 3.5,
        roofType: 'flat',
        roofOverhang: 0.4,
        wallMaterial: 'plaster',
        wallColor: '#f8fafc',
        roofMaterial: 'concrete',
      },
      { skipAnimation: true }
    );

    MaterialLibrary.getInstance().setNightGlow(1.0);
    bm.refreshNightLighting(1.0, 21.75);
    const statsLate = bm.getNightWindowLightingStats();
    expect(statsLate.byZone.office.total).toBeGreaterThan(0);
    expect(statsLate.byZone.ruko_cafe.total).toBeGreaterThan(0);
    const officeLitRatio = statsLate.byZone.office.lit / statsLate.byZone.office.total;
    const rukoLitRatio = statsLate.byZone.ruko_cafe.lit / statsLate.byZone.ruko_cafe.total;
    expect(rukoLitRatio).toBeGreaterThan(officeLitRatio + 0.35);

    bm.dispose();
  });

  it('2. Installs warm 2700K architectural facade uplights on Landmarks & Pendopos at night and turns them off in daylight', () => {
    const bm = new BuildingManager(scene);
    const lighting = new LightingSystem(scene);

    const pendopo = bm.addBuilding(
      {
        id: 'landmark_pendopo_1',
        presetKey: 'pendopo_joglo',
        name: 'Pendopo Agung Nusantara',
        category: 'public',
        position: new THREE.Vector3(0, 0, 25),
        rotationY: 0,
        width: 14,
        length: 14,
        floorCount: 1,
        floorHeight: 4.2,
        roofType: 'joglo',
        roofOverhang: 1.5,
        wallMaterial: 'wood',
        wallColor: '#f8fafc',
        roofMaterial: 'clay_tile',
      },
      { skipAnimation: true }
    );
    const house = bm.addBuilding(
      {
        id: 'res_house_1',
        presetKey: 'rumah_sederhana',
        name: 'Rumah Biasa',
        category: 'residential',
        position: new THREE.Vector3(40, 0, 25),
        rotationY: 0,
        width: 9,
        length: 10,
        floorCount: 1,
        floorHeight: 3.2,
        roofType: 'gable',
        roofOverhang: 0.8,
        wallMaterial: 'plaster',
        wallColor: '#f8fafc',
        roofMaterial: 'clay_tile',
      },
      { skipAnimation: true }
    );

    expect(isArchitecturalLandmarkOrPendopo(pendopo)).toBe(true);
    expect(isArchitecturalLandmarkOrPendopo(house)).toBe(false);

    const uplightRig = bm.masterGroup.getObjectByName(`FacadeUplightRig_${pendopo.id}`)!;
    expect(uplightRig).toBeDefined();
    expect(bm.masterGroup.getObjectByName(`FacadeUplightRig_${house.id}`)).toBeUndefined();

    // Nighttime (20:30): uplights ON with warm 2700K grazing color
    lighting.setTime(20.5);
    bm.refreshNightLighting(lighting.currentNightGlowFactor, 20.5);
    const activePoolLights = lighting.updateFacadeUplights(
      bm.getLandmarkPositions(),
      new THREE.Vector3(0, 20, 60)
    );
    expect(uplightRig.visible).toBe(true);
    expect(bm.getActiveFacadeUplightCount()).toBe(1);
    expect(activePoolLights).toBe(1);
    expect(lighting.facadeUplights[0].visible).toBe(true);
    expect(lighting.facadeUplights[0].intensity).toBeGreaterThan(0.5);

    // Daytime (12:00): uplights completely OFF
    lighting.setTime(12.0);
    bm.refreshNightLighting(lighting.currentNightGlowFactor, 12.0);
    const dayPoolLights = lighting.updateFacadeUplights(
      bm.getLandmarkPositions(),
      new THREE.Vector3(0, 20, 60)
    );
    expect(uplightRig.visible).toBe(false);
    expect(bm.getActiveFacadeUplightCount()).toBe(0);
    expect(dayPoolLights).toBe(0);

    lighting.dispose();
    bm.dispose();
  });

  it('3. Activates Car Free Day (06:00-09:00 auto + manual toggle), freeing main arterial corridor from motor vehicles for pedestrians', () => {
    expect(evaluateCityEventSchedule(7.5, 'auto', 'auto').carFreeDayActive).toBe(true);
    expect(evaluateCityEventSchedule(11.0, 'auto', 'auto').carFreeDayActive).toBe(false);
    expect(evaluateCityEventSchedule(14.0, 'on', 'auto').carFreeDayActive).toBe(true);
    expect(evaluateCityEventSchedule(7.5, 'off', 'auto').carFreeDayActive).toBe(false);

    const rm = buildMixedArterialCollectorRoad(scene, terrain);
    const bm = new BuildingManager(scene);
    const traffic = new AmbientTrafficSystem(scene, rm.graph, terrain, 30);
    const peds = new AmbientPedestrianSystem(scene, rm.graph, bm, terrain);
    const events = new CityEventManager(scene);
    events.bindSubsystems({
      roadManager: rm,
      buildingManager: bm,
      terrain,
      trafficSystem: traffic,
      pedestrianSystem: peds,
    });
    events.rebuildForWorld();

    // Midday (12:00): CFD inactive, arterial has active motor vehicles
    events.updateForHour(12.0);
    expect(events.carFreeDayActive).toBe(false);
    expect(traffic.getArterialVehicleCount()).toBeGreaterThan(0);
    expect(events.cfdGroup.visible).toBe(false);

    // Morning CFD window (07:30): CFD auto-activates -> 0 motor vehicles on arterial corridor!
    events.updateForHour(7.5);
    expect(events.carFreeDayActive).toBe(true);
    expect(events.cfdGroup.visible).toBe(true);
    expect(events.getSnapshot().cfdPropCount).toBeGreaterThan(4);
    expect(traffic.getArterialVehicleCount()).toBe(0);
    expect(traffic.agents.length).toBeGreaterThan(0); // Collector traffic still flows!
    expect(peds.getCityEventCrowdTelemetry().cfdParticipantCount).toBeGreaterThan(0);

    // Manual toggle OFF during 07:30 immediately restores arterial motor traffic
    events.toggleCarFreeDay();
    expect(events.carFreeDayActive).toBe(false);
    expect(traffic.getArterialVehicleCount()).toBeGreaterThan(0);

    events.dispose();
    peds.dispose();
    traffic.dispose();
    bm.dispose();
    rm.dispose();
  });

  it('4. Activates Pasar Malam (18:30-22:30 auto + manual toggle), spawning culinary stalls, warm festoon lights, and boosting plaza NPC crowds', () => {
    expect(evaluateCityEventSchedule(19.5, 'auto', 'auto').pasarMalamActive).toBe(true);
    expect(evaluateCityEventSchedule(15.0, 'auto', 'auto').pasarMalamActive).toBe(false);
    expect(evaluateCityEventSchedule(15.0, 'auto', 'on').pasarMalamActive).toBe(true);
    expect(evaluateCityEventSchedule(20.0, 'auto', 'off').pasarMalamActive).toBe(false);

    const rm = buildMixedArterialCollectorRoad(scene, terrain);
    const bm = new BuildingManager(scene);
    bm.addBuilding(
      {
        id: 'pendopo_alun',
        presetKey: 'pendopo_joglo',
        name: 'Pendopo Alun-Alun',
        category: 'public',
        position: new THREE.Vector3(0, 0, -28),
        rotationY: 0,
        width: 12,
        length: 12,
        floorCount: 1,
        floorHeight: 4.0,
        roofType: 'joglo',
        roofOverhang: 1.2,
        wallMaterial: 'wood',
        wallColor: '#f8fafc',
        roofMaterial: 'clay_tile',
      },
      { skipAnimation: true }
    );

    const peds = new AmbientPedestrianSystem(scene, rm.graph, bm, terrain);
    peds.setDensity('normal');
    const events = new CityEventManager(scene);
    events.bindSubsystems({
      roadManager: rm,
      buildingManager: bm,
      terrain,
      pedestrianSystem: peds,
    });
    events.rebuildForWorld();

    // Afternoon 15:00: Pasar Malam off
    events.updateForHour(15.0);
    expect(events.pasarMalamActive).toBe(false);
    expect(events.pasarMalamGroup.visible).toBe(false);
    const baselinePlazaCount = peds.getCityEventCrowdTelemetry().plazaCount;

    // Evening 20:00: Pasar Malam auto-activates with stalls, warm festoon lights, & boosted plaza crowd
    events.updateForHour(20.0);
    const snap = events.getSnapshot();
    expect(snap.pasarMalamActive).toBe(true);
    expect(events.pasarMalamGroup.visible).toBe(true);
    expect(snap.pasarMalamStallCount).toBeGreaterThanOrEqual(6);
    expect(snap.festoonBulbCount).toBeGreaterThanOrEqual(24);
    expect(events.pasarMalamGroup.getObjectByName('PasarMalamFestoonLights')).toBeDefined();
    expect(events.pasarMalamGroup.getObjectByName('PasarMalamStall_1')).toBeDefined();

    const eveningCrowd = peds.getCityEventCrowdTelemetry();
    expect(eveningCrowd.plazaCount).toBeGreaterThan(baselinePlazaCount);
    expect(eveningCrowd.pasarMalamVisitorCount).toBeGreaterThan(0);

    // Manual toggle ON during afternoon works anytime
    events.updateForHour(14.0);
    expect(events.pasarMalamActive).toBe(false);
    events.togglePasarMalam();
    expect(events.pasarMalamActive).toBe(true);
    expect(events.pasarMalamGroup.visible).toBe(true);

    // Verify HUD quick-toggle wiring in TopHeader.tsx
    const headerSrc = fs.readFileSync(
      path.resolve(__dirname, '../src/ui/components/TopHeader.tsx'),
      'utf-8'
    );
    expect(headerSrc).toContain('Car Free Day');
    expect(headerSrc).toContain('Pasar Malam');
    expect(headerSrc).toContain('toggleCarFreeDay');
    expect(headerSrc).toContain('togglePasarMalam');

    events.dispose();
    peds.dispose();
    bm.dispose();
    rm.dispose();
  });

  it('5. Preserves landmark FacadeUplightRig across rebuilds and works accurately with C++20/WASM Traffic & Pedestrian kernels', async () => {
    await WasmCoreBridge.init();
    const core = WasmCoreBridge.createInstanceSync()!;
    expect(core).not.toBeNull();

    const rm = buildMixedArterialCollectorRoad(scene, terrain);
    const bm = new BuildingManager(scene);
    const pendopo = bm.addBuilding(
      {
        id: 'pendopo_rebuild_test',
        presetKey: 'pendopo_joglo',
        name: 'Pendopo Agung',
        category: 'public',
        position: new THREE.Vector3(0, 0, -28),
        rotationY: 0,
        width: 12,
        length: 12,
        floorCount: 1,
        floorHeight: 4.0,
        roofType: 'joglo',
        roofOverhang: 1.2,
        wallMaterial: 'wood',
        wallColor: '#f8fafc',
        roofMaterial: 'clay_tile',
      },
      { skipAnimation: true }
    );
    expect(bm.masterGroup.getObjectByName(`FacadeUplightRig_${pendopo.id}`)).toBeDefined();
    // Updating/rebuilding the landmark MUST keep its architectural facade uplight rig attached
    bm.updateBuilding({ ...pendopo, width: 16 });
    expect(bm.masterGroup.getObjectByName(`FacadeUplightRig_${pendopo.id}`)).toBeDefined();

    // WASM Traffic + WASM Pedestrians with Car Free Day & Pasar Malam
    const traffic = new AmbientTrafficSystem(scene, rm.graph, terrain, 30);
    traffic.attachWasmCore(core);
    expect(traffic.isUsingWasm()).toBe(true);

    const peds = new AmbientPedestrianSystem(scene, rm.graph, bm, terrain);
    peds.attachWasmCore(core);
    peds.setDensity('normal');
    expect(peds.isUsingWasm()).toBe(true);

    const events = new CityEventManager(scene);
    events.bindSubsystems({
      roadManager: rm,
      buildingManager: bm,
      terrain,
      trafficSystem: traffic,
      pedestrianSystem: peds,
    });
    events.rebuildForWorld();

    // Before CFD (12:00): WASM traffic must accurately report > 0 arterial vehicles (real edgeId mapping!)
    events.updateForHour(12.0);
    expect(traffic.getArterialVehicleCount()).toBeGreaterThan(0);

    // During CFD (07:30): WASM traffic drops arterial vehicles to 0 while collector remains active
    events.updateForHour(7.5);
    expect(traffic.getArterialVehicleCount()).toBe(0);
    expect(traffic.agents.length).toBeGreaterThan(0);

    // During Pasar Malam (20:00): WASM pedestrians spawn real plaza visitors around Pasar Malam stalls
    events.updateForHour(20.0);
    const wasmCrowd = peds.getCityEventCrowdTelemetry();
    expect(wasmCrowd.plazaCount).toBeGreaterThan(0);
    expect(wasmCrowd.pasarMalamVisitorCount).toBeGreaterThan(0);

    events.dispose();
    peds.dispose();
    traffic.dispose();
    bm.dispose();
    rm.dispose();
  });
});
