import { describe, it, expect, vi } from 'vitest';
import * as THREE from 'three';
import fs from 'node:fs';
import path from 'node:path';
import { RoadGraph } from '../src/roads/RoadGraph';
import { ROAD_PROFILES } from '../src/roads/RoadTypes';
import { AmbientTrafficSystem } from '../src/simulation/AmbientTrafficSystem';
import { AmbientPedestrianSystem } from '../src/simulation/AmbientPedestrianSystem';
import {
  ProceduralVehicleBuilder,
  VEHICLE_ARCHETYPE_SPECS,
  VEHICLE_PAINT_PALETTE,
  VEHICLE_RIM_ALLOY_HEX,
  VehicleArchetype,
} from '../src/simulation/ProceduralVehicleBuilder';
import {
  ProceduralPedestrianBuilder,
  PEDESTRIAN_SHIRT_PALETTE,
  PEDESTRIAN_PANTS_PALETTE,
} from '../src/simulation/ProceduralPedestrianBuilder';
import { BuildingManager } from '../src/buildings/BuildingManager';
import { LandscapeManager } from '../src/world/LandscapeManager';
import { WeatherSystem } from '../src/world/WeatherSystem';
import { MaterialLibrary } from '../src/materials/MaterialLibrary';
import { WindShaderUniforms, updateWindTime } from '../src/materials/WindShader';
import type { Terrain } from '../src/world/Terrain';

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

describe('Arscity v5.1 Traffic AI Anti-Pileup, Studio Vehicles, Articulated NPCs & Asphalt Contrast', () => {
  function buildIntersectingRoadNetwork(): RoadGraph {
    const graph = new RoadGraph();
    // 4-way cross + loop with realistic multi-junction traffic paths
    const center = graph.getOrCreateNode(new THREE.Vector3(0, 0, 0));
    const west = graph.getOrCreateNode(new THREE.Vector3(-90, 0, 0));
    const east = graph.getOrCreateNode(new THREE.Vector3(90, 0, 0));
    const north = graph.getOrCreateNode(new THREE.Vector3(0, 0, -90));
    const south = graph.getOrCreateNode(new THREE.Vector3(0, 0, 90));
    const ne = graph.getOrCreateNode(new THREE.Vector3(90, 0, -90));
    const sw = graph.getOrCreateNode(new THREE.Vector3(-90, 0, 90));

    graph.addEdge(west.id, center.id, 'arterial');
    graph.addEdge(center.id, east.id, 'arterial');
    graph.addEdge(north.id, center.id, 'collector');
    graph.addEdge(center.id, south.id, 'collector');
    graph.addEdge(east.id, ne.id, 'local');
    graph.addEdge(ne.id, north.id, 'local');
    graph.addEdge(west.id, sw.id, 'local');
    graph.addEdge(sw.id, south.id, 'local');
    return graph;
  }

  it('builds all 6 studio vehicle archetypes (4 cars + 2 scooters) with 0 NaN, grounded tires, non-white alloy rims, and contact shadows', () => {
    const archetypes: VehicleArchetype[] = [
      'hatchback',
      'mpv',
      'sedan',
      'shuttle',
      'compact_scooter',
      'maxi_scooter',
    ];
    expect(ProceduralVehicleBuilder.getAllArchetypes()).toEqual(archetypes);
    expect(VEHICLE_PAINT_PALETTE.length).toBe(8);
    expect(VEHICLE_RIM_ALLOY_HEX).toBe(0x7d8a99);

    for (const type of archetypes) {
      const bundle = ProceduralVehicleBuilder.getArchetype(type);
      const spec = VEHICLE_ARCHETYPE_SPECS[type];

      assertGeometryFinite(bundle.bodyGeo);
      assertGeometryFinite(bundle.glassGeo);
      assertGeometryFinite(bundle.trimWheelGeo);
      assertGeometryFinite(bundle.rimGeo);
      assertGeometryFinite(bundle.lightsGeo);
      assertGeometryFinite(bundle.shadowGeo);

      bundle.bodyGeo.computeBoundingBox();
      bundle.trimWheelGeo.computeBoundingBox();
      bundle.shadowGeo.computeBoundingBox();

      const trimBox = bundle.trimWheelGeo.boundingBox!;
      const bodyBox = bundle.bodyGeo.boundingBox!;
      const shadowBox = bundle.shadowGeo.boundingBox!;

      // Tire bottom strictly grounded near Y = 0.0
      expect(trimBox.min.y).toBeGreaterThanOrEqual(-0.03);
      expect(trimBox.min.y).toBeLessThanOrEqual(0.03);

      // Underbody drop-shadow plane sits cleanly at Y = +0.025m
      expect(shadowBox.min.y).toBeCloseTo(0.025, 3);

      // Realistic 1:1 length & height proportions
      const measuredLength = bodyBox.max.z - bodyBox.min.z;
      const measuredHeight = bodyBox.max.y - trimBox.min.y;
      expect(measuredLength).toBeGreaterThan(spec.length * 0.85);
      expect(measuredLength).toBeLessThan(spec.length * 1.15);
      expect(measuredHeight).toBeGreaterThan(spec.height * 0.85);
      expect(measuredHeight).toBeLessThan(spec.height * 1.15);

      // Verify ZERO pure-white (#FFFFFF) vertices on rims (alloy grey #7D8A99 + dark hubcap #2A323D)
      const rimColors = bundle.rimGeo.attributes.color;
      expect(rimColors).toBeDefined();
      for (let i = 0; i < rimColors.count; i++) {
        const r = rimColors.getX(i);
        const g = rimColors.getY(i);
        const b = rimColors.getZ(i);
        expect(r > 0.95 && g > 0.95 && b > 0.95).toBe(false);
      }
    }

    const cone = ProceduralVehicleBuilder.buildHeadlightConeGeometry();
    assertGeometryFinite(cone);
    cone.dispose();
  });

  it('prevents ALL vehicle pile-ups & clipping across 200 simulation steps on a multi-intersection network (min distance >= 3.8m)', () => {
    const scene = new THREE.Scene();
    const graph = buildIntersectingRoadNetwork();
    const traffic = new AmbientTrafficSystem(scene, graph, null);
    traffic.setDensity('high');

    expect(traffic.getActiveCount()).toBeGreaterThanOrEqual(12);
    expect(traffic.getActiveCount()).toBeLessThanOrEqual(AmbientTrafficSystem.MAX_VEHICLES);

    // Verify initial spawn clearance (>= 11.9m across all spawned vehicles)
    for (let i = 0; i < traffic.agents.length; i++) {
      for (let j = i + 1; j < traffic.agents.length; j++) {
        const d = traffic.agents[i].position.distanceTo(traffic.agents[j].position);
        expect(d).toBeGreaterThanOrEqual(11.9);
      }
    }

    // Run 200 continuous simulation frames across intersections, turns, braking & deadlock checks
    let minObservedDist = Infinity;
    let obbOverlaps = 0;
    for (let step = 0; step < 200; step++) {
      traffic.update(0.05);
      for (let i = 0; i < traffic.agents.length; i++) {
        const a = traffic.agents[i];
        const isScooterA = a.kind === 'compact_scooter' || a.kind === 'maxi_scooter';
        const fx = Math.sin(a.headingYaw);
        const fz = Math.cos(a.headingYaw);
        expect(Number.isFinite(a.position.x)).toBe(true);
        expect(Number.isFinite(a.position.y)).toBe(true);
        expect(Number.isFinite(a.position.z)).toBe(true);
        for (let j = i + 1; j < traffic.agents.length; j++) {
          const b = traffic.agents[j];
          const isScooterB = b.kind === 'compact_scooter' || b.kind === 'maxi_scooter';
          const d = a.position.distanceTo(b.position);
          if (!isScooterA && !isScooterB) {
            if (d < minObservedDist) minObservedDist = d;
            expect(d).toBeGreaterThanOrEqual(3.8);
          } else if (isScooterA !== isScooterB) {
            const dx = b.position.x - a.position.x;
            const dz = b.position.z - a.position.z;
            const longProj = Math.abs(dx * fx + dz * fz);
            const latProj = Math.abs(dx * -fz + dz * fx);
            const specA = VEHICLE_ARCHETYPE_SPECS[a.kind];
            const specB = VEHICLE_ARCHETYPE_SPECS[b.kind];
            if (longProj < (specA.length + specB.length) * 0.5 && latProj < (specA.width + specB.width) * 0.5) {
              obbOverlaps++;
            }
          }
        }
      }
    }

    expect(minObservedDist).toBeGreaterThanOrEqual(3.8);
    expect(obbOverlaps).toBe(0);
    traffic.dispose();
  });

  it('places vehicles in Indonesian Left-Hand lanes (U x T) and aligns pitch cleanly on sloped terrain hills', () => {
    const scene = new THREE.Scene();
    const graph = new RoadGraph();
    const n0 = graph.getOrCreateNode(new THREE.Vector3(-80, 0, 0));
    const n1 = graph.getOrCreateNode(new THREE.Vector3(80, 0, 0));
    graph.addEdge(n0.id, n1.id, 'arterial');

    const leftForPosX = AmbientTrafficSystem.computeLeftHandNormal(1, 0);
    expect(leftForPosX.x).toBeCloseTo(0, 5);
    expect(leftForPosX.z).toBeCloseTo(-1, 5);

    const slopedTerrain = {
      getHeightAt: (x: number, _z: number) => 15.0 + x * 0.15,
    } as unknown as Terrain;

    const traffic = new AmbientTrafficSystem(scene, graph, slopedTerrain);
    expect(traffic.getActiveCount()).toBeGreaterThan(0);
    traffic.update(0.05);

    const expectedGradeRad = Math.atan(0.15);
    let checkedUphill = false;
    let checkedDownhill = false;

    for (const agent of traffic.agents) {
      if (agent.direction === 1) {
        expect(agent.position.z).toBeLessThan(-0.5);
        expect(agent.pitch).toBeCloseTo(expectedGradeRad, 2);
        const fwd = new THREE.Vector3(0, 0, 1).applyQuaternion(agent.orientation);
        expect(fwd.y).toBeGreaterThan(0.1);
        checkedUphill = true;
      } else {
        expect(agent.position.z).toBeGreaterThan(0.5);
        expect(agent.pitch).toBeCloseTo(-expectedGradeRad, 2);
        const fwd = new THREE.Vector3(0, 0, 1).applyQuaternion(agent.orientation);
        expect(fwd.y).toBeLessThan(-0.1);
        checkedDownhill = true;
      }
      expect(agent.position.y).toBeCloseTo(15.0 + agent.position.x * 0.15 + 0.06, 2);
    }

    expect(checkedUphill).toBe(true);
    expect(checkedDownhill).toBe(true);
    traffic.dispose();
  });

  it('activates headlights, taillights, and asphalt cones during night (17:40-05:45 WIB) or rain, with daytime contact shadows', () => {
    const scene = new THREE.Scene();
    const graph = buildIntersectingRoadNetwork();
    const traffic = new AmbientTrafficSystem(scene, graph, null);

    traffic.setTimeOfDay(12.0);
    traffic.setWeather('clear');
    traffic.setWetness(0.0);
    expect(traffic.isNightLightsActive).toBe(false);
    expect((traffic.lightsMesh.material as THREE.MeshStandardMaterial).emissiveIntensity).toBe(0);
    expect(traffic.headlightBeamMesh.visible).toBe(false);
    expect(traffic.shadowMesh.visible).toBe(true);
    expect(traffic.shadowMesh.count).toBe(traffic.getActiveCount());

    traffic.setWeather('rain');
    expect(traffic.isNightLightsActive).toBe(true);
    expect((traffic.lightsMesh.material as THREE.MeshStandardMaterial).emissiveIntensity).toBeCloseTo(2.2, 2);
    expect(traffic.headlightBeamMesh.visible).toBe(true);
    expect(traffic.headlightBeamMesh.count).toBe(traffic.getActiveCount());

    traffic.setWeather('clear');
    traffic.setWetness(0.0);
    expect(traffic.isNightLightsActive).toBe(false);

    traffic.setTimeOfDay(18.0);
    expect(traffic.isNightLightsActive).toBe(true);
    expect(traffic.headlightBeamMesh.visible).toBe(true);

    traffic.setTimeOfDay(6.25);
    expect(traffic.isNightLightsActive).toBe(false);

    traffic.dispose();
  });

  it('builds organic articulated 7-part NPCs, keeps 100% strictly on sidewalks (off asphalt), and animates real thigh & knee matrices', () => {
    const geos = ProceduralPedestrianBuilder.getArticulatedGeometries();
    expect(PEDESTRIAN_SHIRT_PALETTE.length).toBe(7);
    expect(PEDESTRIAN_PANTS_PALETTE.length).toBe(3);

    assertGeometryFinite(geos.torsoHeadGeo);
    assertGeometryFinite(geos.upperArmGeo);
    assertGeometryFinite(geos.forearmGeo);
    assertGeometryFinite(geos.armGeo);
    assertGeometryFinite(geos.thighGeo);
    assertGeometryFinite(geos.calfShoeGeo);

    // Calibrated joint geometry spans: hip -> crown (+0.82m), knee -> sole (-0.44m)
    geos.torsoHeadGeo.computeBoundingBox();
    geos.calfShoeGeo.computeBoundingBox();
    expect(geos.torsoHeadGeo.boundingBox!.max.y).toBeCloseTo(0.82, 1);
    expect(geos.calfShoeGeo.boundingBox!.min.y).toBeCloseTo(-0.44, 2);

    const scene = new THREE.Scene();
    const graph = buildIntersectingRoadNetwork();
    const bm = new BuildingManager(scene);

    // Place a Pendopo Joglo and Ruko Nusantara well off the road corridor
    bm.addBuilding(
      {
        id: 'b_joglo_test',
        presetKey: 'rumah_joglo_jawa',
        name: 'Pendopo Joglo',
        category: 'public',
        position: new THREE.Vector3(-42, 0, 38),
        rotationY: 0,
        width: 12,
        length: 12,
        floorCount: 1,
        floorHeight: 3.6,
        wallMaterial: 'wood',
        wallColor: '#EAE2D3',
        roofMaterial: 'clay_tile',
        roofType: 'joglo',
        roofOverhang: 1.5,
      },
      { skipAnimation: true }
    );
    bm.addBuilding(
      {
        id: 'b_ruko_test',
        presetKey: 'ruko_tropis',
        name: 'Ruko Nusantara',
        category: 'commercial',
        position: new THREE.Vector3(42, 0, -38),
        rotationY: 0,
        width: 8,
        length: 12,
        floorCount: 2,
        floorHeight: 3.4,
        wallMaterial: 'plaster',
        wallColor: '#F2EFE9',
        roofMaterial: 'clay_tile',
        roofType: 'gable',
        roofOverhang: 1.2,
      },
      { skipAnimation: true }
    );

    const peds = new AmbientPedestrianSystem(scene, graph, bm, null);
    expect(peds.getActiveCount()).toBeGreaterThanOrEqual(80);
    expect(peds.getActiveCount()).toBeLessThanOrEqual(AmbientPedestrianSystem.MAX_PEDESTRIANS);
    // Dry weather: strictly 7 articulated InstancedMesh draw calls
    expect(peds.getDrawCallCount()).toBe(7);

    // Pick a walking NPC and capture initial leftThighMesh & leftCalfMesh matrices
    const walkingIdx = peds.agents.findIndex((a) => a.currentWalkSpeed > 0.2);
    expect(walkingIdx).toBeGreaterThanOrEqual(0);
    const initialThighMat = new THREE.Matrix4();
    const initialCalfMat = new THREE.Matrix4();
    peds.leftThighMesh.getMatrixAt(walkingIdx, initialThighMat);
    peds.leftCalfMesh.getMatrixAt(walkingIdx, initialCalfMat);

    // Step simulation 45 frames and assert EVERY NPC stays strictly outside asphalt (>= halfRoadWidth + 0.8m) & outside walls
    for (let step = 0; step < 45; step++) {
      peds.update(0.05);
      for (const agent of peds.agents) {
        expect(peds.isPointOnRoadOrIntersection(agent.position.x, agent.position.z)).toBe(false);
        expect(peds.getMinMarginOutsideVehicularAsphalt(agent.position.x, agent.position.z)).toBeGreaterThanOrEqual(
          AmbientPedestrianSystem.MIN_ROAD_EDGE_MARGIN_M - 1e-4
        );
        expect(peds.isPointInsideBuildingWall(agent.position.x, agent.position.z, 0.05)).toBe(false);
      }
    }

    // Verify articulated thigh & calf joint matrices actively rotate across frames (not frozen/stiff)
    const updatedThighMat = new THREE.Matrix4();
    const updatedCalfMat = new THREE.Matrix4();
    peds.leftThighMesh.getMatrixAt(walkingIdx, updatedThighMat);
    peds.leftCalfMesh.getMatrixAt(walkingIdx, updatedCalfMat);

    const initThighQ = new THREE.Quaternion();
    const updThighQ = new THREE.Quaternion();
    const initCalfQ = new THREE.Quaternion();
    const updCalfQ = new THREE.Quaternion();
    const tmpP = new THREE.Vector3();
    const tmpS = new THREE.Vector3();
    initialThighMat.decompose(tmpP, initThighQ, tmpS);
    updatedThighMat.decompose(tmpP, updThighQ, tmpS);
    initialCalfMat.decompose(tmpP, initCalfQ, tmpS);
    updatedCalfMat.decompose(tmpP, updCalfQ, tmpS);

    expect(initThighQ.angleTo(updThighQ)).toBeGreaterThan(0.05);
    expect(initCalfQ.angleTo(updCalfQ)).toBeGreaterThan(0.05);

    // Rain umbrella toggle activates 8th draw call cleanly
    peds.setWetness(0.0);
    expect(peds.umbrellaMesh.visible).toBe(false);
    expect(peds.getDrawCallCount()).toBe(7);

    peds.setWetness(0.8);
    expect(peds.umbrellaMesh.visible).toBe(true);
    expect(peds.umbrellaMesh.count).toBeGreaterThan(0);
    expect(peds.getDrawCallCount()).toBe(8);

    peds.dispose();
    bm.dispose();
  });

  it('calibrates daytime road_asphalt with neutral photographic multiplier #8C939C (matte roughness 0.88) and scales urban density cleanly', () => {
    const matLib = MaterialLibrary.getInstance();
    matLib.setWetness(0);
    const asphalt = matLib.getMaterial('road_asphalt');
    expect(asphalt.color.getHex()).toBe(0x8c939c);
    expect(asphalt.map).not.toBeNull();
    expect(asphalt.roughness).toBeCloseTo(0.88, 2);

    const scene = new THREE.Scene();
    const graph = new RoadGraph();
    for (let i = 0; i < 12; i++) {
      const a = graph.getOrCreateNode(new THREE.Vector3(-120, 0, i * 40));
      const b = graph.getOrCreateNode(new THREE.Vector3(120, 0, i * 40));
      graph.addEdge(a.id, b.id, 'arterial');
    }

    const traffic = new AmbientTrafficSystem(scene, graph, null);
    const peds = new AmbientPedestrianSystem(scene, graph, null, null);

    traffic.setDensity('low');
    peds.setDensity('low');
    const lowVeh = traffic.getActiveCount();
    const lowPed = peds.getActiveCount();

    traffic.setDensity('normal');
    peds.setDensity('normal');
    const normVeh = traffic.getActiveCount();
    const normPed = peds.getActiveCount();

    traffic.setDensity('high');
    peds.setDensity('high');
    const highVeh = traffic.getActiveCount();
    const highPed = peds.getActiveCount();

    expect(lowVeh).toBeLessThan(normVeh);
    expect(normVeh).toBeLessThan(highVeh);
    expect(normVeh).toBeLessThanOrEqual(45);
    expect(highVeh).toBeLessThanOrEqual(75);

    expect(lowPed).toBeLessThan(normPed);
    expect(normPed).toBeLessThan(highPed);
    expect(highPed).toBeLessThanOrEqual(160);

    // Ensure every sidewalk offset satisfies halfRoadWidth + 1.15m minimum on arterial roads
    const arterialHalfW = ROAD_PROFILES.arterial.width * 0.5;
    for (const ped of peds.agents) {
      expect(ped.lateralOffset).toBeGreaterThanOrEqual(arterialHalfW + 1.15 - 1e-4);
    }

    traffic.setEnabled(false);
    peds.setEnabled(false);
    expect(traffic.getActiveCount()).toBe(0);
    expect(traffic.getDrawCallCount()).toBe(0);
    expect(peds.getActiveCount()).toBe(0);
    expect(peds.getDrawCallCount()).toBe(0);

    traffic.dispose();
    peds.dispose();
  });

  it('drives Living Wind Shader dynamically with WeatherSystem strength across rain, coconut palm, and pine canopies', () => {
    const scene = new THREE.Scene();
    const weather = new WeatherSystem(scene);
    const lm = new LandscapeManager(scene);

    lm.addItem(
      { id: 'w_rain', type: 'tree_rain', position: new THREE.Vector3(0, 0, 0), rotationY: 0, radius: 5.5 },
      { skipAnimation: true }
    );
    lm.addItem(
      { id: 'w_coconut', type: 'tree_coconut_palm', position: new THREE.Vector3(12, 0, 0), rotationY: 0, radius: 3.4 },
      { skipAnimation: true }
    );
    lm.addItem(
      { id: 'w_pine', type: 'tree_highland_pine', position: new THREE.Vector3(24, 0, 0), rotationY: 0, radius: 3.2 },
      { skipAnimation: true }
    );

    const canopyMeshes = lm.instancedBatcher.rootGroup.children.filter(
      (obj): obj is THREE.InstancedMesh =>
        (obj as THREE.InstancedMesh).isInstancedMesh === true && obj.name.toLowerCase().includes('canopy')
    );
    expect(canopyMeshes.length).toBeGreaterThanOrEqual(3);
    for (const mesh of canopyMeshes) {
      const mat = mesh.material as THREE.MeshStandardMaterial;
      expect(mat.userData.hasWindShader).toBe(true);
    }

    weather.setWeather('clear');
    const clearStrength = weather.getWindStrength();
    updateWindTime(0.1, clearStrength);
    expect(WindShaderUniforms.uWindStrength.value).toBeCloseTo(clearStrength, 3);

    weather.setWeather('rain');
    const rainStrength = weather.getWindStrength();
    expect(rainStrength).toBeGreaterThan(clearStrength * 2.0);
    updateWindTime(0.25, rainStrength);
    expect(WindShaderUniforms.uWindStrength.value).toBeCloseTo(rainStrength, 3);

    weather.dispose();
    lm.dispose();
  });

  it('supports independent Tanpa Kendaraan (noVehicles) and Tanpa NPC (noNpcs) toggles in SettingsModal, useUIStore, and AmbientTrafficSystem', async () => {
    const { useUIStore } = await import('../src/ui/state/useUIStore');
    const setUrbanLifeConfig = vi.fn();
    useUIStore.setState({
      engine: { setUrbanLifeConfig } as any,
      urbanLifeEnabled: true,
      noVehicles: false,
      noNpcs: false,
      urbanLifeDensity: 'normal',
    });

    // Toggle No Kendaraan independently
    useUIStore.getState().setNoVehicles(true);
    expect(useUIStore.getState().noVehicles).toBe(true);
    expect(useUIStore.getState().noNpcs).toBe(false);
    expect(useUIStore.getState().urbanLifeEnabled).toBe(true);
    expect(setUrbanLifeConfig).toHaveBeenLastCalledWith(true, 'normal', { noVehicles: true, noNpcs: false });

    // Toggle No NPC independently
    useUIStore.getState().setNoNpcs(true);
    expect(useUIStore.getState().noNpcs).toBe(true);
    expect(setUrbanLifeConfig).toHaveBeenLastCalledWith(true, 'normal', { noVehicles: true, noNpcs: true });

    // Restore defaults cleanly
    useUIStore.getState().setNoVehicles(false);
    useUIStore.getState().setNoNpcs(false);
    useUIStore.setState({ engine: null });

    // Verify AmbientTrafficSystem.setEnabled(false) hides moving AND parked vehicles + blocks [F] entry prompt
    const scene = new THREE.Scene();
    const graph = new RoadGraph();
    const a = graph.getOrCreateNode(new THREE.Vector3(-40, 0, 0));
    const b = graph.getOrCreateNode(new THREE.Vector3(40, 0, 0));
    graph.addEdge(a.id, b.id, 'local');
    const traffic = new AmbientTrafficSystem(scene, graph, null);
    traffic.syncLotParkedVehicles([
      {
        lotId: 'lot_test',
        slotKey: 'lot_test_0',
        kind: 'sedan',
        colorHex: 0xe8ecef,
        position: new THREE.Vector3(0, 0, 5),
        headingYaw: 0,
      },
    ]);
    expect(traffic.findNearestEnterableVehicle(new THREE.Vector3(0, 0, 5), 6)).not.toBeNull();
    traffic.setEnabled(false);
    expect(traffic.rootGroup.visible).toBe(false);
    expect(traffic.parkedGroup.visible).toBe(false);
    expect(traffic.lotParkedGroup.visible).toBe(false);
    expect(traffic.lotParkedShadowMesh.visible).toBe(false);
    expect(traffic.findNearestEnterableVehicle(new THREE.Vector3(0, 0, 5), 6)).toBeNull();

    // Sync while disabled must NOT re-show lotParkedGroup
    traffic.syncLotParkedVehicles([
      {
        lotId: 'lot_test',
        slotKey: 'lot_test_0',
        kind: 'sedan',
        colorHex: 0xe8ecef,
        position: new THREE.Vector3(0, 0, 5),
        headingYaw: 0,
      },
    ]);
    expect(traffic.lotParkedGroup.visible).toBe(false);
    expect(traffic.lotParkedShadowMesh.visible).toBe(false);

    // Re-enabling restores all groups cleanly
    traffic.setEnabled(true);
    expect(traffic.rootGroup.visible).toBe(true);
    expect(traffic.parkedGroup.visible).toBe(true);
    expect(traffic.lotParkedGroup.visible).toBe(true);
    expect(traffic.findNearestEnterableVehicle(new THREE.Vector3(0, 0, 5), 6)).not.toBeNull();
    traffic.dispose();

    // Verify SettingsModal contains both toggles with zero Unicode emojis
    const settingsSrc = fs.readFileSync(
      path.resolve(__dirname, '../src/ui/components/SettingsModal.tsx'),
      'utf-8'
    );
    expect(settingsSrc).toContain('Tanpa Kendaraan (No Kendaraan)');
    expect(settingsSrc).toContain('Tanpa NPC (No NPC)');
    expect(/\p{Emoji_Presentation}/u.test(settingsSrc)).toBe(false);
  });
});
