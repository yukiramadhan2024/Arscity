import { describe, it, expect, beforeAll, afterEach } from 'vitest';
import * as THREE from 'three';
import { WasmCoreBridge } from '../src/wasm/WasmCoreBridge';
import { Terrain } from '../src/world/Terrain';
import { RoadManager } from '../src/roads/RoadManager';
import { BuildingManager } from '../src/buildings/BuildingManager';
import { BuildingInstance } from '../src/buildings/PrefabTypes';
import { LotManager } from '../src/zones/LotManager';
import { LandscapeManager } from '../src/world/LandscapeManager';
import { RiverManager } from '../src/world/RiverManager';
import { SubsurfaceUtilityManager } from '../src/world/SubsurfaceUtilityManager';
import { FloodSimulationSystem } from '../src/simulation/FloodSimulationSystem';
import { AmbientTrafficSystem } from '../src/simulation/AmbientTrafficSystem';
import { AmbientPedestrianSystem } from '../src/simulation/AmbientPedestrianSystem';
import { TransitWalkabilitySystem } from '../src/simulation/TransitWalkabilitySystem';
import { StudioChallengeManager } from '../src/simulation/StudioChallengeManager';
import { MaquetteModeController } from '../src/core/engine/MaquetteModeController';
import { InteriorInteractiveSystem } from '../src/buildings/InteriorInteractiveSystem';
import { SpatialAudioSystem } from '../src/audio/SpatialAudioSystem';
import { ThermalVentilationAnalyzer } from '../src/analysis/ThermalVentilationAnalyzer';
import { GeoJSONImporter, REAL_WORLD_INDONESIA_DISTRICTS } from '../src/io/GeoJSONImporter';
import { RealWorldExporter } from '../src/io/RealWorldExporter';
import { ApplyGeographicPresetCommand } from '../src/core/commands/TerraformCommands';

function makeBuilding(
  id: string,
  x: number,
  z: number,
  category: 'residential' | 'commercial' | 'public' = 'residential',
  presetKey: string = 'house_54'
): BuildingInstance {
  return {
    id,
    presetKey,
    name: `Bangunan ${id}`,
    category,
    position: new THREE.Vector3(x, 0, z),
    rotationY: 0,
    width: 8,
    length: 10,
    floorCount: 2,
    floorHeight: 3.2,
    roofType: 'hip',
    roofOverhang: 1.2,
    wallMaterial: 'plaster',
    wallColor: '#F8FAFC',
    roofMaterial: 'clay_tile',
  };
}

function buildTestWorld() {
  const scene = new THREE.Scene();
  const terrain = new Terrain(scene, 400, 64);
  const roadManager = new RoadManager(scene);
  roadManager.terrain = terrain;
  const buildingManager = new BuildingManager(scene);
  buildingManager.terrain = terrain;
  const lotManager = new LotManager(scene, buildingManager, roadManager);
  lotManager.terrain = terrain;
  const landscapeManager = new LandscapeManager(scene);
  const riverManager = new RiverManager(scene, terrain);
  const subsurfaceUtilityManager = new SubsurfaceUtilityManager(scene);
  const floodSimulationSystem = new FloodSimulationSystem(scene);
  const transitWalkabilitySystem = new TransitWalkabilitySystem(scene);
  const ventilationAnalyzer = new ThermalVentilationAnalyzer(buildingManager, landscapeManager, scene, lotManager);
  const studioChallengeManager = new StudioChallengeManager();

  // Crossroad + loop network
  roadManager.addRoad(new THREE.Vector3(-80, 0, 0), new THREE.Vector3(0, 0, 0), 'collector');
  roadManager.addRoad(new THREE.Vector3(0, 0, 0), new THREE.Vector3(80, 0, 0), 'collector');
  roadManager.addRoad(new THREE.Vector3(0, 0, -80), new THREE.Vector3(0, 0, 0), 'local');
  roadManager.addRoad(new THREE.Vector3(0, 0, 0), new THREE.Vector3(0, 0, 80), 'local');

  buildingManager.addBuilding(makeBuilding('res_1', -40, 20, 'residential', 'house_54'), { skipAnimation: true });
  buildingManager.addBuilding(makeBuilding('res_2', -40, -20, 'residential', 'house_36'), { skipAnimation: true });
  buildingManager.addBuilding(makeBuilding('com_1', 45, 20, 'commercial', 'ruko_3fl'), { skipAnimation: true });
  buildingManager.addBuilding(makeBuilding('pub_1', 45, -20, 'public', 'school'), { skipAnimation: true });

  const mockEngine = {
    scene,
    terrain,
    roadManager,
    buildingManager,
    lotManager,
    landscapeManager,
    riverManager,
    subsurfaceUtilityManager,
    floodSimulationSystem,
    transitWalkabilitySystem,
    ventilationAnalyzer,
    studioChallengeManager,
    lightingSystem: { currentHour: 12.0, currentDayOfYear: 172 },
    weatherSystem: { currentWeather: 'clear' },
    sectionCutManager: { slicePlane: new THREE.Plane(new THREE.Vector3(0, 0, 1), 0) },
    applyGeographicPresetInGame(mode: any) {
      terrain.applyGeographicPresetInGame(mode);
    },
  } as any;

  return {
    scene,
    terrain,
    roadManager,
    buildingManager,
    lotManager,
    landscapeManager,
    riverManager,
    subsurfaceUtilityManager,
    floodSimulationSystem,
    transitWalkabilitySystem,
    ventilationAnalyzer,
    studioChallengeManager,
    mockEngine,
  };
}

function disposeWorld(w: ReturnType<typeof buildTestWorld> | null) {
  if (!w) return;
  try { w.floodSimulationSystem.dispose(); } catch {}
  try { w.transitWalkabilitySystem.dispose(); } catch {}
  try { w.subsurfaceUtilityManager.dispose(); } catch {}
  try { w.riverManager.dispose(); } catch {}
  try { w.lotManager.dispose?.(); } catch {}
  try { w.buildingManager.dispose?.(); } catch {}
  try { w.roadManager.dispose?.(); } catch {}
  try { w.terrain.dispose?.(); } catch {}
  w.scene.clear();
}

describe('Arscity v6.0 Complete All-In-One Expansion (4 Pillars)', () => {
  let activeWorld: ReturnType<typeof buildTestWorld> | null = null;

  const createTrackedWorld = () => {
    activeWorld = buildTestWorld();
    return activeWorld;
  };

  afterEach(() => {
    disposeWorld(activeWorld);
    activeWorld = null;
  });

  beforeAll(async () => {
    const ok = await WasmCoreBridge.init();
    expect(ok).toBe(true);
  });

  it('1. Pillar 1A: FloodSimulationSystem (C++20/WASM & TS) pools in valleys, lowers with subsurface drainage, dries cleanly, 0 NaN', () => {
    const w = createTrackedWorld();
    const pos = w.terrain.mesh.geometry.attributes.position as THREE.BufferAttribute;
    for (let i = 0; i < pos.count; i++) {
      const dist = Math.hypot(pos.getX(i), pos.getZ(i));
      pos.setY(i, dist < 35 ? 0.1 : 2.2);
    }
    pos.needsUpdate = true;

    w.floodSimulationSystem.attachWasmCore(WasmCoreBridge.getShared()!);
    w.floodSimulationSystem.syncEnvironment(
      w.terrain,
      w.lotManager,
      w.landscapeManager,
      w.riverManager,
      null,
      w.buildingManager
    );
    for (let s = 0; s < 55; s++) {
      w.floodSimulationSystem.update(0.1, 'rain', 1.0, 120);
    }
    const peakTel = w.floodSimulationSystem.getTelemetry();
    expect(peakTel.maxFloodDepthM).toBeGreaterThan(0.05);
    expect(peakTel.floodedAreaM2).toBeGreaterThan(0);
    expect(Number.isNaN(peakTel.maxFloodDepthM)).toBe(false);
    expect(w.floodSimulationSystem.overlayMesh.visible).toBe(true);

    // Enable subsurface storm drainage -> lowers standing flood volume
    w.subsurfaceUtilityManager.rebuildFromRoadNetwork(w.roadManager, w.terrain);
    w.floodSimulationSystem.syncEnvironment(
      w.terrain,
      w.lotManager,
      w.landscapeManager,
      w.riverManager,
      w.subsurfaceUtilityManager,
      w.buildingManager
    );
    for (let s = 0; s < 40; s++) {
      w.floodSimulationSystem.update(0.1, 'clear', 0.0, 0);
    }
    const dryTel = w.floodSimulationSystem.getTelemetry();
    expect(dryTel.totalVolumeM3).toBeLessThan(peakTel.totalVolumeM3);
    expect(dryTel.drainagePipeReliefPct).toBeGreaterThan(0);

    w.floodSimulationSystem.clearWater();
    expect(w.floodSimulationSystem.overlayMesh.visible).toBe(false);
  });

  it('2. Pillar 1B: Traffic signals cycle on degree>=3 junctions & TransitWalkabilitySystem builds BRT corridor + 15-min score', () => {
    const w = createTrackedWorld();
    const traffic = new AmbientTrafficSystem(w.scene, w.roadManager.graph, w.terrain);
    const peds = new AmbientPedestrianSystem(w.scene, w.roadManager.graph, w.buildingManager, w.terrain);
    const core = WasmCoreBridge.getShared()!;
    traffic.attachWasmCore(core);
    peds.attachWasmCore(core);
    traffic.setTimeOfDay(8.0);
    peds.setTimeOfDay(13.5);
    traffic.rebuildAgents();
    peds.rebuildAgents();

    expect(traffic.getSignalPoleCount()).toBeGreaterThan(0);
    for (let f = 0; f < 40; f++) {
      traffic.update(0.05);
      peds.setSignalClock(traffic.getSignalClock());
      peds.update(0.05);
    }

    // Verify 0 vehicle pile-ups
    for (let i = 0; i < traffic.agents.length; i++) {
      for (let j = i + 1; j < traffic.agents.length; j++) {
        expect(traffic.agents[i].position.distanceTo(traffic.agents[j].position)).toBeGreaterThanOrEqual(3.8);
      }
    }

    const transitReport = w.transitWalkabilitySystem.rebuildTransitNetwork(
      w.roadManager,
      w.buildingManager,
      w.lotManager,
      w.terrain
    );
    expect(transitReport.stopCount).toBeGreaterThanOrEqual(2);
    expect(transitReport.routeLengthM).toBeGreaterThan(50);
    expect(transitReport.walkabilityScore).toBeGreaterThanOrEqual(0);
    expect(transitReport.walkabilityScore).toBeLessThanOrEqual(100);
    expect(transitReport.transitCoveragePct).toBe(100);

    traffic.dispose();
    peds.dispose();
  });

  it('3. Pillar 1C: StudioChallengeManager evaluates 4 design briefs & compares Before/After KPI snapshots', () => {
    const w = createTrackedWorld();
    const evals = w.studioChallengeManager.evaluateAllChallenges(w.mockEngine);
    expect(evals.length).toBe(4);
    for (const ev of evals) {
      expect(ev.criteria.length).toBeGreaterThanOrEqual(3);
    }

    const before = w.studioChallengeManager.captureSnapshot(w.mockEngine, 'before', 'Kondisi Awal');
    w.transitWalkabilitySystem.rebuildTransitNetwork(
      w.roadManager,
      w.buildingManager,
      w.lotManager,
      w.terrain
    );
    const after = w.studioChallengeManager.captureSnapshot(w.mockEngine, 'after', 'Sesudah BRT');
    const deltas = w.studioChallengeManager.compareSnapshots(before, after);
    const walkDelta = deltas.find((d) => d.key === 'walkabilityScore')!;
    expect(walkDelta.afterVal).toBeGreaterThan(walkDelta.beforeVal);
    expect(walkDelta.delta).toBe(walkDelta.afterVal - walkDelta.beforeVal);
  });

  it('4. Pillar 2A: MaquetteModeController applies Clay White & Balsa Wood and restores 100% original materials losslessly', () => {
    const w = createTrackedWorld();
    const maq = new MaquetteModeController(w.scene);
    const sampleMat = new THREE.MeshStandardMaterial({ color: 0x336699, roughness: 0.7 });
    const sampleMesh = new THREE.Mesh(new THREE.BoxGeometry(4, 4, 4), sampleMat);
    sampleMesh.name = 'TestArchitecturalBlock';
    w.scene.add(sampleMesh);

    maq.setMode('clay_white');
    expect(maq.getMode()).toBe('clay_white');
    expect((sampleMesh.material as THREE.MeshStandardMaterial).color.getHex()).toBe(0xf2f4f7);

    maq.setMode('balsa_wood');
    expect(maq.getMode()).toBe('balsa_wood');
    expect((sampleMesh.material as THREE.MeshStandardMaterial).color.getHex()).toBe(0xdfc8a2);

    maq.setMode('normal');
    expect(maq.getMode()).toBe('normal');
    expect(sampleMesh.material).toBe(sampleMat);
    maq.dispose();
  });

  it('5. Pillar 2B: SubsurfaceUtilityManager builds culverts/water/power conduits hidden by default and visible in X-Ray', () => {
    const w = createTrackedWorld();
    w.subsurfaceUtilityManager.rebuildFromRoadNetwork(w.roadManager, w.terrain);
    expect(w.subsurfaceUtilityManager.rootGroup.visible).toBe(false);
    expect(w.subsurfaceUtilityManager.pipeCount).toBe(4);
    expect(w.subsurfaceUtilityManager.getDrainageCorridors().length).toBe(4);

    w.subsurfaceUtilityManager.setXRayVisible(true);
    expect(w.subsurfaceUtilityManager.rootGroup.visible).toBe(true);
    expect(w.subsurfaceUtilityManager.getXRayVisible()).toBe(true);
  });

  it('6. Pillar 2C: InteriorInteractiveSystem enforces MAX_ACTIVE_CEILING_LIGHTS=3 (v8.5), toggles lights/windows, & SpatialAudio distinguishes spandek vs genteng', () => {
    expect(InteriorInteractiveSystem.MAX_ACTIVE_CEILING_LIGHTS).toBe(3);
    const inter = InteriorInteractiveSystem.getInstance();
    const w = createTrackedWorld();
    const lightMat = new THREE.MeshStandardMaterial({ color: 0xffffff, emissive: 0x000000, emissiveIntensity: 0 });
    const lightMesh = new THREE.Mesh(new THREE.BoxGeometry(0.4, 0.1, 0.4), lightMat);
    inter.fixtures.set('fix_test_1', {
      id: 'fix_test_1',
      buildingId: 'res_1',
      floorIndex: 0,
      roomType: 'living_room',
      lightMesh,
      bounds: { minX: -5, maxX: 5, minZ: -5, maxZ: 5, floorY: 0, height: 3 },
      isOccupied: true,
      fanSpeed: 1,
    });

    expect(inter.toggleBuildingLights('res_1')).toBe(true);
    expect(lightMat.emissiveIntensity).toBeCloseTo(0.9, 2);

    const beforeTemp = w.ventilationAnalyzer.analyzeBuilding('res_1')!.indoorEstimatedTempC;
    expect(inter.toggleBuildingWindows('res_1')).toBe(1.0);
    expect(inter.getBuildingVentilationFactor('res_1')).toBeGreaterThanOrEqual(0.6);
    const afterTemp = w.ventilationAnalyzer.analyzeBuilding('res_1')!.indoorEstimatedTempC;
    expect(afterTemp).toBeLessThan(beforeTemp);

    const audio = SpatialAudioSystem.getInstance();
    const spandekProf = audio.getRainRoofAcousticProfile('rain', true, 'spandek');
    const clayProf = audio.getRainRoofAcousticProfile('rain', true, 'clay_tile');
    expect(spandekProf.targetCutoffHz).toBeGreaterThan(clayProf.targetCutoffHz);
  });

  it('7. Pillar 3A: GeoJSONImporter converts OSM Overpass JSON & imports 1-click Indonesia districts cleanly offline', async () => {
    const w = createTrackedWorld();
    const overpassSample = {
      elements: [
        { type: 'node', id: 1, lon: 110.365, lat: -7.794 },
        { type: 'node', id: 2, lon: 110.366, lat: -7.794 },
        { type: 'node', id: 3, lon: 110.366, lat: -7.793 },
        { type: 'node', id: 4, lon: 110.365, lat: -7.793 },
        { type: 'way', id: 10, nodes: [1, 2], tags: { highway: 'secondary', name: 'Jl. Uji' } },
        { type: 'way', id: 11, nodes: [1, 2, 3, 4], tags: { building: 'commercial', name: 'Toko Uji', 'building:levels': '3' } },
      ],
    };
    const converted = GeoJSONImporter.convertOverpassJsonToGeoJSON(overpassSample);
    expect(converted.features.length).toBe(2);

    expect(REAL_WORLD_INDONESIA_DISTRICTS.length).toBe(4);
    const res = await GeoJSONImporter.importRealWorldDistrict(w.mockEngine, 'braga_bandung', {
      tryLiveOverpass: false,
    });
    expect(res.source).toBe('preset');
    expect(res.importedRoads).toBeGreaterThanOrEqual(3);
    expect(res.importedBuildings).toBeGreaterThanOrEqual(3);
  });

  it('8. Pillar 3B: RealWorldExporter generates Section Cut 2D DXF, Studio Report HTML (0 emoji), & round-trips shareable city code', () => {
    const w = createTrackedWorld();
    const sectionDxf = RealWorldExporter.exportSectionCutToDXF(w.mockEngine, 'z', 20);
    expect(sectionDxf).toContain('SECTION_GROUND');
    expect(sectionDxf).toContain('SECTION_WALLS');
    expect(sectionDxf).toContain('SECTION_SLABS');
    expect(sectionDxf).toContain('SECTION_ROOF');

    const html = RealWorldExporter.generateArchitecturalStudioReportHTML(w.mockEngine, {
      title: 'Laporan Uji Studio Arscity',
    });
    expect(html).toContain('SKOR KOTA:');
    expect(html).toContain('Evaluasi Kepatuhan Kavling');
    for (const ch of html) {
      const cp = ch.codePointAt(0) || 0;
      expect(cp).toBeLessThan(0x1f300);
    }

    const code = RealWorldExporter.encodeShareableCityCode({
      terrain: w.terrain,
      roadManager: w.roadManager,
      buildingManager: w.buildingManager,
      lotManager: w.lotManager,
      landscapeManager: w.landscapeManager,
      riverManager: w.riverManager,
      lightingSystem: { currentHour: 15.5, currentDayOfYear: 172 },
      weatherSystem: { currentWeather: 'clear' },
    } as any);
    expect(code.startsWith('ARSCITY1:')).toBe(true);
    const decoded = RealWorldExporter.decodeShareableCityCode(code);
    expect(decoded).not.toBeNull();
    expect(decoded!.buildings.length).toBe(4);
  });

  it('9. Pillar 4: ApplyGeographicPresetCommand supports exact Undo/Redo restoration of terrain heightfield', () => {
    const w = createTrackedWorld();
    const pos = w.terrain.mesh.geometry.attributes.position as THREE.BufferAttribute;
    const beforeY: number[] = [];
    for (let i = 0; i < pos.count; i++) beforeY.push(pos.getY(i));

    const cmd = new ApplyGeographicPresetCommand(w.mockEngine, 'mountain_valley');
    expect(cmd.execute()).toBe(true);
    expect(w.terrain.activeGeographicPreset).toBe('mountain_valley');

    expect(cmd.undo()).toBe(true);
    expect(w.terrain.activeGeographicPreset).toBe('mainland');
    for (let i = 0; i < pos.count; i++) {
      expect(pos.getY(i)).toBeCloseTo(beforeY[i], 4);
    }
  });
});
