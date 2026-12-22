import { describe, it, expect, beforeEach } from 'vitest';
import * as THREE from 'three';
import * as fs from 'fs';
import * as path from 'path';
import { Terrain } from '../src/world/Terrain';
import { RoadManager } from '../src/roads/RoadManager';
import { BuildingManager } from '../src/buildings/BuildingManager';
import {
  SubsurfaceUtilityManager,
  getUtilityCapacityColorHex,
  classifyUtilityStatus,
} from '../src/world/SubsurfaceUtilityManager';
import { FloodSimulationSystem } from '../src/simulation/FloodSimulationSystem';
import { CityPulseAdvisor } from '../src/simulation/CityPulseAdvisor';

function buildGridRoads(scene: THREE.Scene, terrain: Terrain): RoadManager {
  const rm = new RoadManager(scene);
  rm.terrain = terrain;
  const n0 = rm.graph.getOrCreateNode(new THREE.Vector3(-80, 0, 0));
  const n1 = rm.graph.getOrCreateNode(new THREE.Vector3(0, 0, 0));
  const n2 = rm.graph.getOrCreateNode(new THREE.Vector3(80, 0, 0));
  const n3 = rm.graph.getOrCreateNode(new THREE.Vector3(0, 0, -80));
  const n4 = rm.graph.getOrCreateNode(new THREE.Vector3(0, 0, 80));
  rm.graph.addEdge(n0.id, n1.id, 'arterial');
  rm.graph.addEdge(n1.id, n2.id, 'arterial');
  rm.graph.addEdge(n3.id, n1.id, 'collector');
  rm.graph.addEdge(n1.id, n4.id, 'collector');
  return rm;
}

describe('Arscity v8.0 Gate 8 — Interactive Subsurface Utilities (Drainage, Water, & Rooftop Solar)', () => {
  let scene: THREE.Scene;
  let terrain: Terrain;

  beforeEach(() => {
    scene = new THREE.Scene();
    terrain = new Terrain(scene, 400, 32);
  });

  it('1. Auto-aligns subsurface pipes under roads with live load-vs-capacity simulation, animated flow pulses, and X-Ray capacity color coding', () => {
    const rm = buildGridRoads(scene, terrain);
    const util = new SubsurfaceUtilityManager(scene);
    util.rebuildFromRoadNetwork(rm, terrain);

    expect(util.pipeCount).toBe(4);
    expect(util.manholeCount).toBeGreaterThanOrEqual(1);
    expect(util.rootGroup.getObjectByName('SubsurfaceStormwaterCulverts')).toBeDefined();
    expect(util.rootGroup.getObjectByName('SubsurfaceWaterPipes')).toBeDefined();
    expect(util.rootGroup.getObjectByName('SubsurfacePowerConduits')).toBeDefined();
    expect(util.rootGroup.getObjectByName('SubsurfaceFlowPulses')).toBeDefined();

    // Hidden by default, revealed in Subsurface X-Ray Mode with animated flow pulses
    expect(util.getXRayVisible()).toBe(false);
    util.setXRayVisible(true);
    expect(util.rootGroup.visible).toBe(true);

    // Dry calm load -> optimal green/seal blue
    util.update(0.1, {
      buildingCount: 6,
      solarBuildingCount: 0,
      rainIntensity: 0.0,
      floodedAreaM2: 0,
      hour: 12.0,
    });
    const calmTel = util.getTelemetry();
    expect(calmTel.drainage.status).toBe('optimal');
    expect(calmTel.flowPulseCount).toBeGreaterThanOrEqual(12);

    // Capture pulse matrix before and after update to verify live flow animation
    const pulseMesh = util.rootGroup.getObjectByName('SubsurfaceFlowPulses') as THREE.InstancedMesh;
    const mBefore = new THREE.Matrix4();
    const mAfter = new THREE.Matrix4();
    pulseMesh.getMatrixAt(0, mBefore);

    // Heavy storm overload -> drainage load spikes & color shifts to overload crimson
    util.update(0.25, {
      buildingCount: 35,
      solarBuildingCount: 0,
      rainIntensity: 1.0,
      floodedAreaM2: 620,
      hour: 19.0,
    });
    pulseMesh.getMatrixAt(0, mAfter);
    const posBefore = new THREE.Vector3().setFromMatrixPosition(mBefore);
    const posAfter = new THREE.Vector3().setFromMatrixPosition(mAfter);
    expect(posBefore.distanceTo(posAfter)).toBeGreaterThan(0.05);

    const stormTel = util.getTelemetry();
    expect(stormTel.drainage.loadPct).toBeGreaterThan(calmTel.drainage.loadPct + 40);
    expect(classifyUtilityStatus(98)).toBe('overloaded');
    expect(getUtilityCapacityColorHex('drainage', 98)).toBe(0xef4444);
    expect(getUtilityCapacityColorHex('drainage', 75)).toBe(0xf59e0b);
    expect(getUtilityCapacityColorHex('water', 45)).toBe(0x38bdf8);

    const culvertMesh = util.rootGroup.getObjectByName('SubsurfaceStormwaterCulverts') as THREE.Mesh;
    const culMat = culvertMesh.material as THREE.MeshStandardMaterial;
    expect(culMat.color.getHex()).toBe(getUtilityCapacityColorHex('drainage', stormTel.drainage.loadPct));

    util.dispose();
    rm.dispose();
  });

  it('2. Upgrade Kapasitas Drainase (Tier 1 -> 3) expands drainage rates and directly accelerates flood recession in FloodSimulationSystem', () => {
    // Build a shallow basin terrain so monsoon rainfall pools reliably around the central corridor
    const basinTerrain = new Terrain(scene, 400, 32);
    const posAttr = basinTerrain.mesh.geometry.attributes.position as THREE.BufferAttribute;
    for (let i = 0; i < posAttr.count; i++) {
      const vx = posAttr.getX(i);
      const vz = posAttr.getZ(i);
      const dist = Math.hypot(vx, vz);
      const y = dist < 55 ? 0.12 : 2.6;
      posAttr.setY(i, y);
      basinTerrain.unifiedHeightmap[i] = y;
    }
    posAttr.needsUpdate = true;

    const rm = buildGridRoads(scene, basinTerrain);

    // Simulation A: Baseline Tier 1 drainage
    const utilT1 = new SubsurfaceUtilityManager(scene);
    utilT1.rebuildFromRoadNetwork(rm, basinTerrain);
    const floodT1 = new FloodSimulationSystem(scene, null);
    floodT1.syncEnvironment(basinTerrain, null, null, null, utilT1, null);

    // Accumulate heavy monsoon floodwater identically in Tier 1 (low-permeability urban basin)
    for (let i = 0; i < 65; i++) {
      floodT1.update(0.1, 'rain', 1.0, 260);
    }
    const peakVolT1 = floodT1.getTelemetry().totalVolumeM3;
    expect(peakVolT1).toBeGreaterThan(200);

    // Recede over 10 clear steps at Tier 1 (mid-recession snapshot while flood is still receding)
    for (let i = 0; i < 10; i++) {
      floodT1.update(0.1, 'clear', 0.0, 0);
    }
    const afterRecedeVolT1 = floodT1.getTelemetry().totalVolumeM3;
    const afterRecedeDepthT1 = floodT1.getTelemetry().maxFloodDepthM;
    expect(afterRecedeVolT1).toBeGreaterThan(50);

    // Simulation B: Upgrade Kapasitas Drainase to Tier 3 (1 -> 2 -> 3)
    const utilT3 = new SubsurfaceUtilityManager(scene);
    utilT3.rebuildFromRoadNetwork(rm, basinTerrain);
    expect(utilT3.upgradeDrainageCapacity(rm, basinTerrain)).toBe(2);
    expect(utilT3.upgradeDrainageCapacity(rm, basinTerrain)).toBe(3);
    expect(utilT3.getDrainageCapacityMultiplier()).toBeGreaterThan(2.5);

    const floodT3 = new FloodSimulationSystem(scene, null);
    floodT3.syncEnvironment(basinTerrain, null, null, null, utilT3, null);
    expect(floodT3.getTelemetry().drainagePipeReliefPct).toBeGreaterThan(
      floodT1.getTelemetry().drainagePipeReliefPct
    );

    // Accumulate same heavy monsoon storm & recede over identical 10 clear steps with Tier 3 drainage
    for (let i = 0; i < 65; i++) {
      floodT3.update(0.1, 'rain', 1.0, 260);
    }
    for (let i = 0; i < 10; i++) {
      floodT3.update(0.1, 'clear', 0.0, 0);
    }
    const afterRecedeVolT3 = floodT3.getTelemetry().totalVolumeM3;
    const afterRecedeDepthT3 = floodT3.getTelemetry().maxFloodDepthM;

    // Upgraded Tier 3 drainage MUST recede flood volume & depth substantially faster than Tier 1
    expect(afterRecedeVolT3).toBeLessThan(afterRecedeVolT1);
    expect(afterRecedeDepthT3).toBeLessThan(afterRecedeDepthT1);

    floodT1.dispose();
    floodT3.dispose();
    utilT1.dispose();
    utilT3.dispose();
    rm.dispose();
    basinTerrain.dispose();
  });

  it('3. Panel Surya Atap toggle cuts district grid load, updates buildings, boosts sustainability score, and surfaces in CityPulseAdvisor & HUD', () => {
    const rm = buildGridRoads(scene, terrain);
    const bm = new BuildingManager(scene);
    for (let i = 0; i < 12; i++) {
      bm.addBuilding(
        {
          id: `solar_bld_${i}`,
          presetKey: 'rumah_modern',
          name: `Rumah ${i}`,
          category: 'residential',
          position: new THREE.Vector3(-50 + (i % 6) * 20, 0, i < 6 ? 25 : -25),
          rotationY: 0,
          width: 10,
          length: 10,
          floorCount: 2,
          floorHeight: 3.2,
          roofType: 'gable',
          roofOverhang: 0.8,
          wallMaterial: 'plaster',
          wallColor: '#f8fafc',
          roofMaterial: 'clay_tile',
        },
        { skipAnimation: true }
      );
    }

    const util = new SubsurfaceUtilityManager(scene);
    util.rebuildFromRoadNetwork(rm, terrain);

    const beforeSolar = util.simulateUtilities({
      buildingCount: bm.buildings.size,
      solarBuildingCount: 0,
      rainIntensity: 0,
      floodedAreaM2: 0,
      hour: 12.5,
    });
    expect(beforeSolar.power.rooftopSolarEnabled).toBe(false);
    expect(beforeSolar.power.gridLoadReductionPct).toBe(0);

    // Toggle Panel Surya Atap ON
    util.setRooftopSolarEnabled(true, bm);
    for (const b of bm.buildings.values()) {
      expect(b.hasSolarPV).toBe(true);
    }

    const afterSolar = util.simulateUtilities({
      buildingCount: bm.buildings.size,
      solarBuildingCount: bm.buildings.size,
      rainIntensity: 0,
      floodedAreaM2: 0,
      hour: 12.5,
    });
    expect(afterSolar.power.rooftopSolarEnabled).toBe(true);
    expect(afterSolar.power.gridLoadReductionPct).toBeGreaterThanOrEqual(25);
    expect(afterSolar.power.netGridLoadKw).toBeLessThan(beforeSolar.power.netGridLoadKw);
    expect(afterSolar.power.loadPct).toBeLessThan(beforeSolar.power.loadPct);
    expect(afterSolar.power.sustainabilityScore).toBeGreaterThan(beforeSolar.power.sustainabilityScore + 15);

    // CityPulseAdvisor surfaces drainage overload, grid load strain, AND positive rooftop solar pulse
    const advisor = new CityPulseAdvisor();
    const drainAlert = advisor.evaluate(
      {
        hour: 16,
        wetnessFactor: 0.1,
        floodedAreaM2: 40,
        floodedBuildingCount: 0,
        buildingCount: 12,
        greenRatioPercent: 25,
        trafficPhaseLabel: 'Sore',
        isRushHour: false,
        drainageLoadPct: 96,
        drainageCapacityTier: 1,
      },
      10
    );
    expect(drainAlert?.id).toBe('drainage_capacity_overload');

    const gridAlert = advisor.evaluate(
      {
        hour: 13,
        wetnessFactor: 0.0,
        floodedAreaM2: 0,
        floodedBuildingCount: 0,
        buildingCount: 12,
        greenRatioPercent: 26,
        trafficPhaseLabel: 'Siang',
        isRushHour: false,
        powerGridLoadPct: 92,
        rooftopSolarEnabled: false,
      },
      70
    );
    expect(gridAlert?.id).toBe('power_grid_high_load');

    const solarPulse = advisor.evaluate(
      {
        hour: 12.5,
        wetnessFactor: 0.0,
        floodedAreaM2: 0,
        floodedBuildingCount: 0,
        buildingCount: 12,
        greenRatioPercent: 26,
        trafficPhaseLabel: 'Siang',
        isRushHour: false,
        powerGridLoadPct: 58,
        rooftopSolarEnabled: true,
        solarGridOffsetPct: afterSolar.power.gridLoadReductionPct,
        sustainabilityScore: afterSolar.power.sustainabilityScore,
      },
      130
    );
    expect(solarPulse?.id).toBe('rooftop_solar_sustainability');
    expect(solarPulse?.severity).toBe('positive');

    // HUD exposes interactive buttons without emojis
    const overlaySrc = fs.readFileSync(
      path.resolve(__dirname, '../src/ui/components/AnalysisOverlay.tsx'),
      'utf-8'
    );
    expect(overlaySrc).toContain('Upgrade Kapasitas Drainase');
    expect(overlaySrc).toContain('Panel Surya Atap');

    util.dispose();
    bm.dispose();
    rm.dispose();
  });
});
