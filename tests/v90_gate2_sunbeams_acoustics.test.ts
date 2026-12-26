import { describe, it, expect, beforeEach } from 'vitest';
import * as THREE from 'three';
import {
  VolumetricSunbeamSystem,
  evaluateWindowNeighborOcclusion,
  intersectRayBuildingOBB,
} from '../src/buildings/VolumetricSunbeamSystem';
import { BuildingManager } from '../src/buildings/BuildingManager';
import { calculateSolarPosition } from '../src/core/math/SolarPosition';
import { SpatialAudioSystem } from '../src/audio/SpatialAudioSystem';
import { AcousticAnalyzer } from '../src/analysis/AcousticAnalyzer';
import { InteriorInteractiveSystem } from '../src/buildings/InteriorInteractiveSystem';
import { RoadManager } from '../src/roads/RoadManager';
import { LandscapeManager } from '../src/world/LandscapeManager';
import type { BuildingInstance } from '../src/buildings/PrefabTypes';

function createBuilding(
  id: string,
  x: number,
  z: number,
  floors: number = 2,
  w: number = 10,
  l: number = 10
): BuildingInstance {
  return {
    id,
    presetKey: 'minimalist_type_45',
    name: `Bangunan ${id}`,
    category: 'residential',
    position: new THREE.Vector3(x, 0, z),
    rotationY: 0,
    width: w,
    length: l,
    floorCount: floors,
    floorHeight: 3.4,
    roofType: 'gable',
    roofOverhang: 0.8,
    wallMaterial: 'plaster',
    wallColor: '#F8FAFC',
    roofMaterial: 'clay_tile',
  };
}

describe('Arscity v9.0 Gate 2 — Volumetric Indoor Sunbeams, Neighbor Shadow Occlusion & 1:1 Room Acoustics', () => {
  beforeEach(() => {
    InteriorInteractiveSystem.getInstance().clearAll();
  });

  it('1. Generates active volumetric indoor sunbeams & dust motes across Floors 1-3 aligned to Yogyakarta SolarPosition, and extinguishes/dims them when a tall neighbor blocks the sun', () => {
    const scene = new THREE.Scene();
    const bm = new BuildingManager(scene);
    const host = createBuilding('host_house', 0, 0, 3, 10, 10);
    bm.addBuilding(host, { skipAnimation: true });
    // Second identical building verifies PrefabMeshBuilder cache-hit ALSO propagates real windowApertureSpecs!
    const hostCached = createBuilding('host_house_cached', 40, 40, 3, 10, 10);
    bm.addBuilding(hostCached, { skipAnimation: true });

    const hostGrp = bm.getBuildingGroup(host.id)!;
    const cachedGrp = bm.getBuildingGroup(hostCached.id)!;
    expect(Array.isArray(hostGrp.userData.windowApertureSpecs)).toBe(true);
    expect(hostGrp.userData.windowApertureSpecs.length).toBeGreaterThan(0);
    expect(Array.isArray(cachedGrp.userData.windowApertureSpecs)).toBe(true);
    expect(cachedGrp.userData.windowApertureSpecs.length).toBe(hostGrp.userData.windowApertureSpecs.length);

    const sunbeams = new VolumetricSunbeamSystem(scene);
    expect(sunbeams.rootGroup.userData.excludeFromGTAO).toBe(true);
    sunbeams.rootGroup.traverse((obj) => {
      if (obj.name.startsWith('IndoorSunbeamShaft_')) {
        expect(obj.userData.excludeFromGTAO).toBe(true);
        expect(((obj as THREE.Mesh).material as THREE.MeshBasicMaterial).fog).toBe(false);
      }
    });
    // Morning Yogyakarta sun (08:30 WIB, shining strongly from East-Northeast!)
    const morningSolar = calculateSolarPosition(8.5, 172);
    expect(morningSolar.isDaylight).toBe(true);
    expect(morningSolar.altitudeDegrees).toBeGreaterThan(20);

    // Floors 1, 2, 3 all produce sunlit shafts without neighbors
    const mFloor1Unblocked = sunbeams.update({
      dtSec: 0.05,
      insideBuildingId: host.id,
      currentFloor: 1,
      buildingManager: bm,
      solarCoords: morningSolar,
      weather: 'clear',
    });
    expect(mFloor1Unblocked.activeShaftCount).toBeGreaterThan(0);
    expect(mFloor1Unblocked.unoccludedShaftCount).toBeGreaterThan(0);
    expect(mFloor1Unblocked.avgOcclusionFactor).toBe(0);
    expect(mFloor1Unblocked.directSolarLuxContribution).toBeGreaterThan(80);
    expect(sunbeams.rootGroup.visible).toBe(true);

    const mFloor2 = sunbeams.update({
      dtSec: 0.05,
      insideBuildingId: host.id,
      currentFloor: 2,
      buildingManager: bm,
      solarCoords: morningSolar,
      weather: 'clear',
    });
    expect(mFloor2.activeShaftCount).toBeGreaterThan(0);

    const mFloor3 = sunbeams.update({
      dtSec: 0.05,
      insideBuildingId: host.id,
      currentFloor: 3,
      buildingManager: bm,
      solarCoords: morningSolar,
      weather: 'clear',
    });
    expect(mFloor3.activeShaftCount).toBeGreaterThan(0);

    // Now build a wide tall 10-floor neighbor tower directly along the sun vector blocking sunlit facades!
    const sunHoriz = new THREE.Vector3(morningSolar.direction.x, 0, morningSolar.direction.z).normalize();
    const towerPos = sunHoriz.clone().multiplyScalar(11.0);
    const blockerTower = createBuilding('blocker_tower', towerPos.x, towerPos.z, 10, 24, 24);
    blockerTower.name = 'Menara Penghalang Timur';
    bm.addBuilding(blockerTower, { skipAnimation: true });

    // Analytical OBB raycast must hit the blocker tower
    const hitDist = intersectRayBuildingOBB(new THREE.Vector3(0, 2.2, 0), morningSolar.direction, blockerTower);
    expect(hitDist).not.toBeNull();

    const mFloor1Blocked = sunbeams.update({
      dtSec: 0.05,
      insideBuildingId: host.id,
      currentFloor: 1,
      buildingManager: bm,
      solarCoords: morningSolar,
      weather: 'clear',
    });

    // Tall neighbor tower literally extinguishes/dims sunbeams and reduces direct indoor Lux!
    expect(mFloor1Blocked.avgOcclusionFactor).toBeGreaterThan(0.5);
    expect(mFloor1Blocked.blockedByNeighborCount).toBeGreaterThan(0);
    expect(mFloor1Blocked.blockingNeighborName).toBe('Menara Penghalang Timur');
    expect(mFloor1Blocked.directSolarLuxContribution).toBeLessThan(mFloor1Unblocked.directSolarLuxContribution * 0.5);

    // Nighttime (21:00 WIB) extinguishes all sunbeams cleanly
    const nightSolar = calculateSolarPosition(21.0, 172);
    const mNight = sunbeams.update({
      dtSec: 0.05,
      insideBuildingId: host.id,
      currentFloor: 1,
      buildingManager: bm,
      solarCoords: nightSolar,
      weather: 'clear',
    });
    expect(mNight.activeShaftCount).toBe(0);
    expect(sunbeams.rootGroup.visible).toBe(false);

    sunbeams.dispose();
    bm.dispose();
  });

  it('2. Couples 1:1 door open/closed state and roadside tree density to BOTH SpatialAudio lowpass/gain and numerical AcousticAnalyzer dBA', () => {
    const scene = new THREE.Scene();
    const rm = new RoadManager(scene);
    const bm = new BuildingManager(scene);
    const lm = new LandscapeManager(scene);
    const analyzer = AcousticAnalyzer.getInstance();
    const audio = SpatialAudioSystem.getInstance();
    const iis = InteriorInteractiveSystem.getInstance();

    // Busy 20m arterial road adjacent to building
    rm.addRoad(new THREE.Vector3(-40, 0, 12), new THREE.Vector3(40, 0, 12), 'arterial');
    const bld = createBuilding('acoustic_house', 0, 0, 2, 10, 10);
    bm.addBuilding(bld, { skipAnimation: true });

    // Register an interactive entrance door
    const doorMesh = new THREE.Mesh(new THREE.BoxGeometry(1, 2.2, 0.1), new THREE.MeshBasicMaterial());
    const doorGroup = new THREE.Group();
    doorGroup.add(doorMesh);
    iis.registerDoor({
      id: 'door_front_1',
      type: 'swing',
      buildingId: bld.id,
      floorIndex: 0,
      group: doorGroup,
      leftLeafMesh: doorMesh,
      doorCenterLocal: new THREE.Vector3(0, 1.1, 0),
      worldPosition: new THREE.Vector3(0, 1.1, 5),
      doorWidth: 1.0,
      doorHeight: 2.2,
      isOpen: false,
      currentRatio: 0.0,
      targetRatio: 0.0,
      swingAngle: Math.PI / 2,
      slideDist: 0,
    });

    // Step with door CLOSED (ratio = 0)
    iis.update(0.05, new THREE.Vector3(0, 1.65, -2), true, false, bld.id, true);
    const closedReport = analyzer.evaluateBuilding(bld, rm, lm, bm);
    const closedProfile = audio.computeLiveAcousticProfile({
      weather: 'clear',
      isUnderRoof: true,
      roofMaterial: 'clay_tile',
      doorOpenFactor: 0.0,
      treeBufferDba: closedReport.treeBufferDba,
    });

    // Open door physically (ratio = 1.0)
    iis.toggleDoor('door_front_1', new THREE.Vector3(0, 1.65, 3.5));
    for (let i = 0; i < 40; i++) {
      iis.update(0.05, new THREE.Vector3(0, 1.65, 3.5), true, false, bld.id, true);
    }
    const openDoorFactor = iis.getBuildingDoorOpenFactor(bld.id);
    expect(openDoorFactor).toBeGreaterThan(0.8);

    const openReport = analyzer.evaluateBuilding(bld, rm, lm, bm);
    const openProfile = audio.computeLiveAcousticProfile({
      weather: 'clear',
      isUnderRoof: true,
      roofMaterial: 'clay_tile',
      doorOpenFactor: openDoorFactor,
      treeBufferDba: openReport.treeBufferDba,
    });

    // Closing door noticeably muffles outside audio (much lower lowpass cutoff & gain) and lowers indoor dBA!
    expect(closedProfile.targetCutoffHz).toBeLessThan(700);
    expect(openProfile.targetCutoffHz).toBeGreaterThan(4000);
    expect(closedProfile.exteriorGainMultiplier).toBeLessThan(openProfile.exteriorGainMultiplier * 0.4);
    expect(closedReport.indoorNoiseDba).toBeLessThan(openReport.indoorNoiseDba - 6.0);

    // Planting a dense roadside tree belt measurably lowers BOTH numerical dBA and acoustic gain!
    for (let i = 0; i < 4; i++) {
      lm.addItem(
        {
          id: `road_tree_${i}`,
          type: 'tree_asam_jawa',
          position: new THREE.Vector3(-9 + i * 6, 0, 7.5),
          radius: 3.4,
        },
        { skipAnimation: true }
      );
    }
    const bufferedReport = analyzer.evaluateBuilding(bld, rm, lm, bm);
    const bufferedProfile = audio.computeLiveAcousticProfile({
      weather: 'clear',
      isUnderRoof: true,
      roofMaterial: 'clay_tile',
      doorOpenFactor: openDoorFactor,
      treeBufferDba: bufferedReport.treeBufferDba,
    });

    expect(bufferedReport.treeBufferDba).toBeGreaterThanOrEqual(6.0);
    expect(bufferedReport.receivedNoiseDba).toBeLessThan(openReport.receivedNoiseDba - 4.0);
    expect(bufferedProfile.exteriorGainMultiplier).toBeLessThan(openProfile.exteriorGainMultiplier * 0.65);

    // Direct window occlusion utility edge case: night sun (y <= 0) returns full occlusion safely
    const nightOcc = evaluateWindowNeighborOcclusion(
      new THREE.Vector3(0, 2, 0),
      1.6,
      new THREE.Vector3(0, -0.4, 0.9),
      bld.id,
      bm.buildings.values()
    );
    expect(nightOcc.occlusionFactor).toBe(1.0);

    lm.dispose();
    bm.dispose();
    rm.dispose();
  });
});
