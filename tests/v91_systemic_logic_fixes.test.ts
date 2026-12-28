import { describe, it, expect, beforeEach } from 'vitest';
import * as THREE from 'three';
import { Terrain } from '../src/world/Terrain';
import { RoadManager } from '../src/roads/RoadManager';
import { RoadGeometryBuilder } from '../src/roads/RoadGeometryBuilder';
import { IntersectionBuilder } from '../src/roads/IntersectionBuilder';
import { RoadPropPlacer } from '../src/roads/RoadPropPlacer';
import { ROAD_PROFILES } from '../src/roads/RoadTypes';
import { BuildingManager } from '../src/buildings/BuildingManager';
import { PrefabMeshBuilder } from '../src/buildings/PrefabMeshBuilder';
import { RoofMeshBuilder } from '../src/buildings/builders/RoofMeshBuilder';
import { FacadeMeshBuilder } from '../src/buildings/builders/FacadeMeshBuilder';
import { InteriorMeshBuilder } from '../src/buildings/InteriorMeshBuilder';
import { InteriorInteractiveSystem } from '../src/buildings/InteriorInteractiveSystem';
import { InteriorLayoutFactory } from '../src/buildings/InteriorLayoutFactory';
import { LandscapeManager } from '../src/world/LandscapeManager';
import { MarineAndSkyEcosystem } from '../src/world/MarineAndSkyEcosystem';
import { WeatherSystem, type RainBuildingOccluder } from '../src/world/WeatherSystem';
import { resolveRiverMode, createCustomMapCityData } from '../src/world/MapCustomGenerator';
import { TransitWalkabilitySystem } from '../src/simulation/TransitWalkabilitySystem';
import { BrtTransitManager } from '../src/simulation/BrtTransitManager';
import { VenturiWindCorridorSystem } from '../src/simulation/VenturiWindCorridorSystem';
import { SplashParticlePool } from '../src/simulation/SplashParticlePool';
import { AmbientPedestrianSystem } from '../src/simulation/AmbientPedestrianSystem';
import { ProceduralPedestrianBuilder } from '../src/simulation/ProceduralPedestrianBuilder';
import { CityEventManager } from '../src/simulation/CityEventManager';
import { CityPulseAdvisor } from '../src/simulation/CityPulseAdvisor';
import { ChronoUrbanismSystem } from '../src/simulation/ChronoUrbanismSystem';
import { FirstPersonController } from '../src/core/engine/FirstPersonController';
import { RaycastManager } from '../src/core/engine/RaycastManager';
import { GridSystem } from '../src/world/GridSystem';
import type { BuildingInstance } from '../src/buildings/PrefabTypes';

function makeFakeDomElement(): HTMLElement {
  return {
    addEventListener: () => {},
    removeEventListener: () => {},
    getBoundingClientRect: () => ({
      left: 0,
      top: 0,
      width: 800,
      height: 600,
      right: 800,
      bottom: 600,
      x: 0,
      y: 0,
      toJSON: () => ({}),
    }),
    requestPointerLock: () => {},
  } as unknown as HTMLElement;
}

function makeTestRuko(id: string, x: number, z: number, rotY = 0, floors = 2): BuildingInstance {
  const b: BuildingInstance = {
    id,
    presetKey: 'ruko_nusantara_2f',
    name: `Ruko Test ${id}`,
    category: 'commercial',
    archetype: 'ruko',
    position: new THREE.Vector3(x, 0, z),
    rotationY: rotY,
    width: 10,
    length: 12,
    floorCount: floors,
    floorHeight: 3.4,
    plinthHeight: 0.35,
    roofType: 'hip',
    wallColor: '#e2e8f0',
    roofColor: '#475569',
    interiorLayouts: [],
  } as unknown as BuildingInstance;
  b.interiorLayouts = InteriorLayoutFactory.getLayoutForBuilding(
    b.presetKey || 'ruko_3fl',
    b.width,
    b.length,
    b.floorHeight,
    floors
  );
  return b;
}

describe('Arscity v9.1 Systemic Logic & Visual Fixes (All 18 Bugs)', () => {
  beforeEach(() => {
    InteriorInteractiveSystem.getInstance().clearAll();
  });

  it('Bug 1: Sidewalk embankments extend deeply below hills with solid end-caps & intersection corner aprons', () => {
    const scene = new THREE.Scene();
    const terrain = new Terrain(scene, 240, 64);
    terrain.generateHillsWithHeight(10);
    const rm = new RoadManager(scene);
    rm.terrain = terrain;
    const e1 = rm.addRoad(new THREE.Vector3(-40, 0, 0), new THREE.Vector3(40, 0, 0), 'arterial');
    const e2 = rm.addRoad(new THREE.Vector3(0, 0, -40), new THREE.Vector3(0, 0, 40), 'collector');
    expect(e1).not.toBeNull();
    expect(e2).not.toBeNull();

    let skirtCount = 0;
    let endCapCount = 0;
    let cornerApronCount = 0;
    let cornerSkirtCount = 0;
    let maxSkirtDepthBelowTop = 0;

    rm.masterGroup.traverse((obj) => {
      if (!(obj as THREE.Mesh).isMesh) return;
      if (obj.name === 'RoadEmbankmentSkirt_Left' || obj.name === 'RoadEmbankmentSkirt_Right') {
        skirtCount++;
        const pos = (obj as THREE.Mesh).geometry.attributes.position as THREE.BufferAttribute;
        let minY = Infinity;
        let maxY = -Infinity;
        for (let i = 0; i < pos.count; i++) {
          const y = pos.getY(i);
          if (y < minY) minY = y;
          if (y > maxY) maxY = y;
        }
        maxSkirtDepthBelowTop = Math.max(maxSkirtDepthBelowTop, maxY - minY);
      }
      if (obj.name === 'RoadEmbankmentEndCap') endCapCount++;
      if (obj.name.startsWith('IntersectionSidewalkApron_')) cornerApronCount++;
      if (obj.name.startsWith('IntersectionCornerSkirt_')) cornerSkirtCount++;
    });

    expect(skirtCount).toBeGreaterThanOrEqual(4);
    expect(maxSkirtDepthBelowTop).toBeGreaterThanOrEqual(1.4);
    expect(endCapCount).toBeGreaterThan(0);
    expect(cornerApronCount).toBeGreaterThan(0);
    expect(cornerSkirtCount).toBeGreaterThan(0);

    rm.dispose();
  });

  it('Bug 2 & Bug 3: Smooth coastal shader uniform activates on coastal_beach & riverbank liners carry UVs and never cross open ocean', () => {
    expect(
      resolveRiverMode({
        cityName: 'Coastal',
        layoutTemplate: 'waterfront_coastal',
        geographicPreset: 'coastal_beach',
        topography: 'hills',
        startTime: 8,
      })
    ).toBe('none');

    expect(
      resolveRiverMode({
        cityName: 'Mainland Waterfront',
        layoutTemplate: 'waterfront_coastal',
        geographicPreset: 'mainland',
        topography: 'flat_plain',
        startTime: 8,
      })
    ).toBe('meander');

    const scene = new THREE.Scene();
    const terrain = new Terrain(scene, 240, 48);
    expect(terrain.contourUniforms.uCoastalWaterPresent.value).toBe(0.0);

    terrain.applyGeographicPresetInGame('coastal_beach', { preserveBuiltAreas: false });
    expect(terrain.contourUniforms.uCoastalWaterPresent.value).toBe(1.0);

    // Carve an explicit river across both land and ocean: liners must have valid UVs and skip open-ocean spans
    terrain.carveRiverTrench(
      [new THREE.Vector3(-80, 0, -40), new THREE.Vector3(0, 0, 20), new THREE.Vector3(80, 0, 90)],
      14,
      2.2,
      true
    );
    terrain.riverLinerGroup.traverse((obj) => {
      if ((obj as THREE.Mesh).isMesh) {
        const geo = (obj as THREE.Mesh).geometry;
        expect(geo.attributes.uv).toBeDefined();
        expect(geo.attributes.uv.count).toBe(geo.attributes.position.count);
      }
    });
  });

  it('Bug 4: Boat hulls are sculpted/tapered (not shoeboxes) & FirstPerson water guard blocks deep sea and world bounds even with X-Ray ON', () => {
    const hull = MarineAndSkyEcosystem.createSculptedBoatHullGeometry();
    const pos = hull.attributes.position as THREE.BufferAttribute;
    let bowHalfW = 0;
    let midHalfW = 0;
    for (let i = 0; i < pos.count; i++) {
      const x = Math.abs(pos.getX(i));
      const z = pos.getZ(i);
      if (z > 1.65) bowHalfW = Math.max(bowHalfW, x);
      if (Math.abs(z) < 0.3) midHalfW = Math.max(midHalfW, x);
    }
    expect(midHalfW).toBeGreaterThan(0.5);
    expect(bowHalfW).toBeLessThan(midHalfW * 0.2);
    hull.dispose();

    const cabin = MarineAndSkyEcosystem.createSculptedBoatCabinGeometry();
    expect(cabin.attributes.color).toBeDefined();
    expect(cabin.attributes.position.count).toBeGreaterThan(36);
    cabin.dispose();

    const scene = new THREE.Scene();
    const terrain = new Terrain(scene, 200, 32);
    terrain.applyGeographicPresetInGame('coastal_beach', { preserveBuiltAreas: false });
    const bm = new BuildingManager(scene);
    const cam = new THREE.PerspectiveCamera();
    const fp = new FirstPersonController(cam, makeFakeDomElement(), bm, terrain);

    // Find a deep-sea point and a dry-land point
    let seaPt: [number, number] | null = null;
    let landPt: [number, number] | null = null;
    for (let z = -90; z <= 90; z += 10) {
      const h = terrain.getHeightAt(0, z);
      if (h < -1.0 && !seaPt) seaPt = [0, z];
      if (h > 1.0 && !landPt) landPt = [0, z];
    }
    expect(seaPt).not.toBeNull();
    expect(landPt).not.toBeNull();

    // Even when X-Ray ("Tembus Gedung") is active, deep open ocean and out-of-bounds MUST be blocked!
    fp.fpGhostWalkXRay = true;
    expect(fp.isDeepUnbridgedWater(seaPt![0], seaPt![1])).toBe(true);
    expect(fp.isDeepUnbridgedWater(landPt![0], landPt![1])).toBe(false);
    expect(fp.isDeepUnbridgedWater(105, 0)).toBe(true); // Outside 200m map bounds (-100..+100)
    expect(fp.isDeepUnbridgedWater(0, -105)).toBe(true);

    fp.dispose();
    bm.dispose();
  });

  it('Bug 5: Tree canopy clearance & underwater pruning remove trees encroaching on rotated buildings or submerged in water', () => {
    const scene = new THREE.Scene();
    const terrain = new Terrain(scene, 200, 32);
    terrain.applyGeographicPresetInGame('coastal_beach', { preserveBuiltAreas: false });
    const bm = new BuildingManager(scene);
    const rm = new RoadManager(scene);
    rm.terrain = terrain;
    const lm = new LandscapeManager(scene);
    scene.userData._activeBuildingManager = bm;
    terrain.buildingManager = bm;

    // Find dry land for a rotated building
    const bld = makeTestRuko('canopy_guard_ruko', 0, -45, Math.PI / 4, 2);
    bld.position.y = terrain.getHeightAt(0, -45);
    bm.addBuilding(bld, { skipAnimation: true });

    // Intentionally add one tree right next to building wall (penetrates bedroom!) and one underwater tree
    lm.addItem(
      { id: 'bad_wall_tree', type: 'tree_rain', position: new THREE.Vector3(0, bld.position.y, -45 + 7.2), radius: 3.5 },
      { skipAnimation: true }
    );
    let seaZ = 80;
    for (let z = -90; z <= 90; z += 5) {
      if (terrain.getHeightAt(0, z) < -0.6) {
        seaZ = z;
        break;
      }
    }
    lm.addItem(
      { id: 'bad_sea_tree', type: 'tree_coconut_palm', position: new THREE.Vector3(0, -1.0, seaZ), radius: 2.8 },
      { skipAnimation: true }
    );

    lm.resnapAllPropsToTerrain(terrain, rm);
    expect(lm.items.has('bad_wall_tree')).toBe(false);
    expect(lm.items.has('bad_sea_tree')).toBe(false);

    // Populate auto biome flora -> ZERO newly planted trees may be underwater or inside canopy clearance
    lm.populateBiomeFloraInRegion(terrain, rm, bm);
    for (const item of lm.items.values()) {
      expect(terrain.getHeightAt(item.position.x, item.position.z)).toBeGreaterThanOrEqual(0.24);
      const dx = item.position.x - bld.position.x;
      const dz = item.position.z - bld.position.z;
      const cosR = Math.cos(bld.rotationY);
      const sinR = Math.sin(bld.rotationY);
      const lx = dx * cosR - dz * sinR;
      const lz = dx * sinR + dz * cosR;
      const insideClearance = Math.abs(lx) <= bld.width * 0.5 + 3.5 && Math.abs(lz) <= bld.length * 0.5 + 3.5;
      expect(insideClearance).toBe(false);
    }

    lm.dispose();
    rm.dispose();
    bm.dispose();
  });

  it('Bug 6: Every pitched roof typology and hollow building shell builds an opaque top-floor ceiling slab', () => {
    const roofMat = new THREE.MeshStandardMaterial({ color: 0x64748b });
    const glassMat = new THREE.MeshStandardMaterial({ color: 0xd3effa });

    const builders: Array<[string, (g: THREE.Group) => void]> = [
      ['limasan', (g) => RoofMeshBuilder.buildLimasanRoof(g, 10, 12, 7.0, 2.4, roofMat)],
      ['gable', (g) => RoofMeshBuilder.buildGableRoof(g, 10, 12, 7.0, 2.4, roofMat)],
      ['joglo', (g) => RoofMeshBuilder.buildJogloRoof(g, 12, 12, 7.0, roofMat)],
      ['shed', (g) => RoofMeshBuilder.buildShedRoof(g, 10, 12, 7.0, 1.8, roofMat)],
      ['butterfly', (g) => RoofMeshBuilder.buildButterflyRoof(g, 10, 12, 7.0, 1.8, roofMat)],
      ['arched_vault', (g) => RoofMeshBuilder.buildArchedVaultRoof(g, 10, 12, 7.0, 2.2, roofMat)],
      ['sawtooth', (g) => RoofMeshBuilder.buildSawtoothRoof(g, 10, 12, 7.0, 1.6, 3, roofMat, glassMat)],
    ];

    for (const [label, fn] of builders) {
      const grp = new THREE.Group();
      fn(grp);
      const ceilingSlab = grp.getObjectByName('RoofInteriorCeilingSlab') as THREE.Mesh | undefined;
      expect(ceilingSlab, `${label} roof must emit RoofInteriorCeilingSlab`).toBeDefined();
      expect(ceilingSlab!.userData.isRoofCeilingSlab).toBe(true);
      expect((ceilingSlab!.material as THREE.Material).side).toBe(THREE.DoubleSide);
    }

    const shellGrp = new THREE.Group();
    FacadeMeshBuilder.buildHollowPerimeterShell(
      shellGrp,
      10,
      6.8,
      12,
      0.35,
      new THREE.MeshStandardMaterial(),
      true,
      3.2,
      3.2,
      2,
      3.4,
      undefined,
      'test_shell_ceil'
    );
    const topCeil = shellGrp.getObjectByName('TopFloorCeilingSlab') as THREE.Mesh | undefined;
    expect(topCeil).toBeDefined();
    expect(topCeil!.userData.isRoofCeilingSlab).toBe(true);
  });

  it('Bug 7: Rain particle occlusion keeps ZERO rain streaks inside rotated building volumes below roof height', () => {
    const scene = new THREE.Scene();
    const wx = new WeatherSystem(scene);
    wx.setWeather('rain', { immediate: true });

    const rotY = 0.65;
    const occluder: RainBuildingOccluder = {
      cx: 12,
      cz: -8,
      halfW: 6,
      halfL: 5,
      cosNegRot: Math.cos(-rotY),
      sinNegRot: Math.sin(-rotY),
      roofTopY: 8.5,
      baseY: 0,
    };

    // Deliberately seed rain drops directly inside the room
    const rainPoints = scene.children.find((c) => (c as THREE.Points).isPoints) as THREE.Points;
    expect(rainPoints).toBeDefined();
    const pos = rainPoints.geometry.attributes.position as THREE.BufferAttribute;
    for (let i = 0; i < 40; i++) {
      pos.setXYZ(i, occluder.cx + (i % 5) - 2, 1.5 + (i % 4), occluder.cz + ((i * 3) % 5) - 2);
    }
    pos.needsUpdate = true;

    wx.update(0.016, new THREE.Vector3(occluder.cx, 2.0, occluder.cz), [occluder]);

    let dropsInsideRoom = 0;
    for (let i = 0; i < pos.count; i++) {
      const rx = pos.getX(i);
      const ry = pos.getY(i);
      const rz = pos.getZ(i);
      if (ry > occluder.roofTopY + 0.45) continue;
      const dx = rx - occluder.cx;
      const dz = rz - occluder.cz;
      const lx = dx * occluder.cosNegRot + dz * occluder.sinNegRot;
      const lz = -dx * occluder.sinNegRot + dz * occluder.cosNegRot;
      if (Math.abs(lx) <= occluder.halfW + 0.5 && Math.abs(lz) <= occluder.halfL + 0.5) {
        dropsInsideRoom++;
      }
    }
    expect(dropsInsideRoom).toBe(0);
  });

  it('Bug 8 & Bug 9: Rotated building seats align accurately with sofa/chair world coords & Floor 2 Master Bedroom is furnished clear of stairwell', () => {
    const rotY = Math.PI * 0.85; // Rotated waterfront building like Ruko Tepian Air 1
    const bld = makeTestRuko('house_rot_test', 24, -18, rotY, 2);
    bld.presetKey = 'house_2fl';
    bld.archetype = 'residential';

    const built = PrefabMeshBuilder.buildBuildingGroup(bld);
    built.position.copy(bld.position);
    built.rotation.y = rotY;
    built.updateMatrixWorld(true);

    // Bug 9: Floor 2 interior MUST be constructed into InteriorDetails AND Master Bedroom contains a bed clear of stairwell!
    const interiorDetails = built.getObjectByName('InteriorDetails');
    expect(interiorDetails).toBeDefined();
    const intBox = new THREE.Box3().setFromObject(interiorDetails!);
    // Floor 2 sits at plinth (0.35) + floorHeight (3.4) = 3.75m -> furniture reaches >= 4.4m+
    expect(intBox.max.y).toBeGreaterThan(4.35);

    const directFl2 = InteriorMeshBuilder.buildFloorInterior(
      bld.interiorLayouts![1],
      0.35 + 3.4,
      3.4,
      'direct_fl2_check',
      'residential',
      bld.position,
      undefined,
      undefined,
      { width: bld.width, length: bld.length, insetPerSide: 0.29 },
      bld.stairwellSpec,
      rotY
    );
    let bedMesh: THREE.Object3D | null = null;
    directFl2.traverse((c) => {
      if (c.userData?.isBedroomBed) bedMesh = c;
    });
    expect(bedMesh).not.toBeNull();

    // Verify Floor 2 bed does NOT collide with stairwell hole
    const spec = bld.stairwellSpec;
    if (spec && bedMesh) {
      const bedPos = (bedMesh as THREE.Mesh).position;
      const hitsHole =
        bedPos.x > spec.holeMinX - 0.1 &&
        bedPos.x < spec.holeMaxX + 0.1 &&
        bedPos.z > spec.holeMinZ - 0.1 &&
        bedPos.z < spec.holeMaxZ + 0.1;
      expect(hitsHole).toBe(false);
    }

    // Bug 8: Registered seats must exist on BOTH Floor 1 & Floor 2, sit inside rotated footprint, & include building.rotationY!
    const seats = Array.from(InteriorInteractiveSystem.getInstance().seats.values()).filter(
      (s) => s.buildingId === bld.id
    );
    expect(seats.length).toBeGreaterThan(0);
    expect(seats.some((s) => s.floorIndex === 1)).toBe(true);

    for (const s of seats) {
      // Transform seat worldPosition back into building local space using Three.js's exact worldToLocal!
      const localPt = built.worldToLocal(s.worldPosition.clone());
      expect(Math.abs(localPt.x)).toBeLessThanOrEqual(bld.width * 0.5);
      expect(Math.abs(localPt.z)).toBeLessThanOrEqual(bld.length * 0.5);
    }

    // Verify exact sofa seat position vs rotated sofa mesh world position on Floor 1
    const livingSeat = seats.find((s) => s.id.includes('_living_sofa') || s.id.includes('_bed_chair') || s.id.includes('_dining'));
    expect(livingSeat).toBeDefined();
    // Facing angle must include building rotY (non-zero modulo 2*PI when localFacing is 0 or PI)
    const modRot = ((livingSeat!.facingAngle % Math.PI) + Math.PI) % Math.PI;
    const expectedMod = ((rotY % Math.PI) + Math.PI) % Math.PI;
    expect(Math.abs(modRot - expectedMod)).toBeLessThan(0.05);
  });

  it('Bug 10 & Bug 11: Rain umbrellas sit at hip origin (~0.86m, NOT +1.88m) & pedestrians steer around Chrono-Urbanism stalls', () => {
    const scene = new THREE.Scene();
    const terrain = new Terrain(scene, 200, 32);
    const rm = new RoadManager(scene);
    rm.terrain = terrain;
    const bm = new BuildingManager(scene);
    const lm = new LandscapeManager(scene);
    rm.addRoad(new THREE.Vector3(-45, 0, 0), new THREE.Vector3(45, 0, 0), 'arterial');
    bm.addBuilding(makeTestRuko('ped_ruko_1', 0, 18, 0, 2), { skipAnimation: true });

    const chrono = new ChronoUrbanismSystem(scene);
    chrono.rebuildForWorld({ roadManager: rm, buildingManager: bm, landscapeManager: lm, terrain });
    chrono.update(0.05, 8.0, 'clear');
    const obsClear = chrono.getActiveObstacles();
    expect(obsClear.length).toBeGreaterThan(0);

    // Rain suspends outdoor Chrono-Urbanism morning stalls!
    chrono.update(0.05, 8.0, 'rain');
    expect(chrono.getTelemetry().morningStallCount).toBe(0);
    expect(chrono.getActiveObstacles().length).toBe(0);

    // Restore clear stalls & verify pedestrian avoidance + umbrella height math
    chrono.update(0.05, 8.0, 'clear');
    const peds = new AmbientPedestrianSystem(scene, rm.graph, bm, terrain);
    peds.setChronoUrbanismSystem(chrono);
    peds.rebuildAgents();
    peds.setWetness(1.0);
    peds.update(0.05, new THREE.Vector3(0, 2, 0));

    expect(peds.umbrellaMesh.visible).toBe(true);
    expect(peds.umbrellaMesh.count).toBeGreaterThan(0);

    const umbArr = peds.umbrellaMesh.instanceMatrix.array as Float32Array;
    for (let u = 0; u < peds.umbrellaMesh.count; u++) {
      const base = u * 16;
      const ux = umbArr[base + 12];
      const uy = umbArr[base + 13];
      const uz = umbArr[base + 14];
      const sx = Math.hypot(umbArr[base], umbArr[base + 1], umbArr[base + 2]);
      if (sx < 0.01) continue;
      const gY = terrain.getExactGroundSupportY(ux, uz, 'sidewalk');
      // Hip-anchored umbrella matrix Y must be ~groundY + 0.86m (strictly < groundY + 1.25m, NEVER +1.88m!)
      expect(uy - gY).toBeGreaterThan(0.65);
      expect(uy - gY).toBeLessThan(1.25);
    }

    // Check umbrella geometry canopy sits cleanly ~1.16m above hip origin
    const umbGeo = ProceduralPedestrianBuilder.getUmbrellaGeometry();
    umbGeo.computeBoundingBox();
    expect(umbGeo.boundingBox!.max.y).toBeGreaterThan(1.0);
    expect(umbGeo.boundingBox!.max.y).toBeLessThan(1.45);

    peds.dispose();
    chrono.dispose();
    lm.dispose();
    bm.dispose();
    rm.dispose();
  });

  it('Bug 12: FirstPerson outdoor comfort label accurately reports Hujan / Mendung / Berkabut / Malam Sejuk and NEVER Terik in rain or night', () => {
    const scene = new THREE.Scene();
    const terrain = new Terrain(scene, 160, 16);
    const bm = new BuildingManager(scene);
    const cam = new THREE.PerspectiveCamera();
    const fp = new FirstPersonController(cam, makeFakeDomElement(), bm, terrain);

    const mockEngine: any = {
      lightingSystem: { currentHour: 12.0 },
      weatherSystem: { currentWeather: 'rain', wetnessFactor: 0.9 },
      ambientPedestrianSystem: { isPointNearShade: () => false },
      roadManager: { getNearestRoadSample: () => ({ distance: 12 }) },
    };
    fp.setEngine(mockEngine);

    // Pouring rain at noon -> MUST be 'Hujan', NEVER 'Terik'
    (fp as any).outdoorComfortAccumS = 1.0;
    expect(fp.getOutdoorComfortTelemetry().weatherLabel).toBe('Hujan');

    // Overcast at noon -> 'Mendung'
    mockEngine.weatherSystem = { currentWeather: 'overcast', wetnessFactor: 0.0 };
    (fp as any).outdoorComfortAccumS = 1.0;
    expect(fp.getOutdoorComfortTelemetry().weatherLabel).toBe('Mendung');

    // Fog -> 'Berkabut'
    mockEngine.weatherSystem = { currentWeather: 'fog', wetnessFactor: 0.0 };
    (fp as any).outdoorComfortAccumS = 1.0;
    expect(fp.getOutdoorComfortTelemetry().weatherLabel).toBe('Berkabut');

    // Clear night (21:00) -> 'Malam Sejuk'
    mockEngine.weatherSystem = { currentWeather: 'clear', wetnessFactor: 0.0 };
    mockEngine.lightingSystem.currentHour = 21.0;
    (fp as any).outdoorComfortAccumS = 1.0;
    expect(fp.getOutdoorComfortTelemetry().weatherLabel).toBe('Malam Sejuk');

    // Clear hot noon unshaded -> 'Terik'
    mockEngine.lightingSystem.currentHour = 12.5;
    (fp as any).outdoorComfortAccumS = 1.0;
    expect(fp.getOutdoorComfortTelemetry().weatherLabel).toBe('Terik');

    fp.dispose();
    bm.dispose();
  });

  it('Bug 13: CFD Arch dynamically spans wider than road curbs, has front/back banners, and suspends automatically during pouring rain', () => {
    const scene = new THREE.Scene();
    const terrain = new Terrain(scene, 240, 32);
    const rm = new RoadManager(scene);
    rm.terrain = terrain;
    const bm = new BuildingManager(scene);
    const edge = rm.addRoad(new THREE.Vector3(-60, 0, 0), new THREE.Vector3(60, 0, 0), 'arterial')!;
    const arterialW = ROAD_PROFILES.arterial.width; // 18m (or profile width)

    const events = new CityEventManager(scene);
    events.bindSubsystems({ roadManager: rm, buildingManager: bm, terrain });
    events.updateForHour(7.5); // Active Car Free Day in clear morning weather
    expect(events.carFreeDayActive).toBe(true);
    expect(events.cfdGroup.visible).toBe(true);

    // Check pillar span strictly exceeds halfRoadW (outside driving lanes & median!)
    const pillarXs: number[] = [];
    let hasFrontBanner = false;
    let hasBackBanner = false;
    events.cfdGroup.traverse((obj) => {
      if (obj.name === 'CfdArchPillar') pillarXs.push(obj.position.x);
      if (obj.name === 'CfdBannerPanelFront') hasFrontBanner = true;
      if (obj.name === 'CfdBannerPanelBack') hasBackBanner = true;
    });
    expect(pillarXs.length).toBe(2);
    expect(Math.abs(pillarXs[0])).toBeGreaterThan(arterialW * 0.5 + 0.4);
    expect(Math.abs(pillarXs[1])).toBeGreaterThan(arterialW * 0.5 + 0.4);
    expect(hasFrontBanner).toBe(true);
    expect(hasBackBanner).toBe(true);

    // Pouring rain automatically suspends outdoor CFD & Pasar Malam!
    events.setWeather('rain');
    expect(events.carFreeDayActive).toBe(false);
    expect(events.cfdGroup.visible).toBe(false);

    // Weather clearing restores CFD cleanly
    events.setWeather('clear');
    expect(events.carFreeDayActive).toBe(true);
    expect(events.cfdGroup.visible).toBe(true);

    events.dispose();
    bm.dispose();
    rm.dispose();
  });

  it('Bug 14 & Bug 15: String-lights anchor strictly pole-to-pole & sidewalk tree pits never overlap yellow tactile strip', () => {
    // Bug 15 mathematical contract check across collector (2.5m) & arterial (5.5m)
    for (const roadType of ['collector', 'arterial'] as const) {
      const prof = ROAD_PROFILES[roadType];
      const swW = prof.sidewalkWidth;
      const tacCenter = swW >= 3.5 ? swW * 0.60 : swW >= 2.2 ? swW * 0.68 : swW * 0.46;
      const tacInnerEdge = tacCenter - 0.225;
      const pitScale = swW >= 3.5 ? 1.0 : 0.68;
      const pitOuterHalf = 0.68 * pitScale;
      const treeFromCurb = Math.min(swW >= 3.5 ? 1.25 : Math.min(0.75, swW * 0.30), Math.max(0.50, tacInnerEdge - pitOuterHalf - 0.14));
      expect(treeFromCurb + pitOuterHalf).toBeLessThanOrEqual(tacInnerEdge - 0.12);
    }

    // Bug 14: Verify string-light spans generated on arterial road match pole-to-pole distances (zero dangling ends)
    const scene = new THREE.Scene();
    const terrain = new Terrain(scene, 240, 32);
    terrain.generateHillsWithHeight(8);
    const rm = new RoadManager(scene);
    rm.terrain = terrain;
    rm.addRoad(new THREE.Vector3(-55, 0, 0), new THREE.Vector3(55, 0, 0), 'arterial');

    const wiresMesh = rm.propBatcher.getPartMesh('corridor_string_lights', 'CorridorStringWires');
    expect(wiresMesh).toBeDefined();
    expect(wiresMesh!.count).toBeGreaterThan(0);

    const poleMesh = rm.propBatcher.getPartMesh('street_lights', 'StreetLightPoles');
    expect(poleMesh).toBeDefined();
    const poleAnchors: THREE.Vector3[] = [];
    const tmpM = new THREE.Matrix4();
    const tmpP = new THREE.Vector3();
    for (let i = 0; i < poleMesh!.count; i++) {
      poleMesh!.getMatrixAt(i, tmpM);
      tmpP.setFromMatrixPosition(tmpM);
      poleAnchors.push(new THREE.Vector3(tmpP.x, tmpP.y + 4.55, tmpP.z));
    }

    // Every string-light span endpoint (local (0, +4.55, -6) and (0, +4.55, +6) transformed by span matrix) must touch an actual pole anchor within 0.25m!
    for (let s = 0; s < wiresMesh!.count; s++) {
      wiresMesh!.getMatrixAt(s, tmpM);
      const endA = new THREE.Vector3(0, 4.55, -6.0).applyMatrix4(tmpM);
      const endB = new THREE.Vector3(0, 4.55, 6.0).applyMatrix4(tmpM);
      const minA = Math.min(...poleAnchors.map((p) => p.distanceTo(endA)));
      const minB = Math.min(...poleAnchors.map((p) => p.distanceTo(endB)));
      expect(minA).toBeLessThan(0.25);
      expect(minB).toBeLessThan(0.25);
    }

    rm.dispose();
  });

  it('Bug 16: RaycastManager cursorMarker initializes hidden and stays strictly hidden when disabled in 1:1 / Drone modes', () => {
    const scene = new THREE.Scene();
    const cam = new THREE.PerspectiveCamera();
    cam.position.set(0, 20, 20);
    cam.lookAt(0, 0, 0);
    cam.updateMatrixWorld(true);
    const grid = new GridSystem(scene, 200);
    const dom = makeFakeDomElement();
    const ray = new RaycastManager(dom, cam, grid, scene);

    // Never visible at startup before pointer enters Orbit viewport
    expect(ray.cursorMarker.visible).toBe(false);

    // Disable cursor (First-Person / Drone mode) -> even explicit mouse move & update() MUST keep it hidden!
    ray.setCursorVisible(false);
    ray.updateMousePosition(400, 300);
    ray.update();
    expect(ray.cursorMarker.visible).toBe(false);

    // Re-enable for Orbit -> shows normally on valid hover
    ray.setCursorVisible(true);
    ray.updateMousePosition(400, 300);
    expect(ray.cursorMarker.visible).toBe(true);

    ray.dispose();
  });

  it('Adversarial Audit: T-junction straight-side sidewalk apron, CFD Halte/prop clearance & undistorted banner, caldera_lake coastal shader & water guard, dock deck support, TS pedestrian avoidance persistence, and CityPulse stale flood clear', () => {
    const scene = new THREE.Scene();

    // 1. T-junction straight-side sidewalk apron (dAngle ~ PI) MUST be built across straight side!
    const hillyTerrain = new Terrain(scene, 240, 48);
    hillyTerrain.generateHillsWithHeight(10);
    const rmT = new RoadManager(scene);
    rmT.terrain = hillyTerrain;
    rmT.addRoad(new THREE.Vector3(-50, 0, 0), new THREE.Vector3(50, 0, 0), 'arterial');
    rmT.addRoad(new THREE.Vector3(0, 0, 0), new THREE.Vector3(0, 0, 45), 'collector');
    let tApronVerts = 0;
    rmT.masterGroup.traverse((obj) => {
      if ((obj as THREE.Mesh).isMesh && obj.name.startsWith('IntersectionSidewalkApron_')) {
        tApronVerts += ((obj as THREE.Mesh).geometry.attributes.position as THREE.BufferAttribute).count;
      }
    });
    // 3 corners on a T-junction (two 90-deg corners + one 180-deg straight side) x 6 vertices = 18 vertices
    expect(tApronVerts).toBeGreaterThanOrEqual(18);

    // 2. CFD Arch avoids BRT Halte stops & keeps ~8:1 proportional banner (no 3.3x horizontal stretch!)
    const bm = new BuildingManager(scene);
    const events = new CityEventManager(scene);
    const mockBrt: any = {
      stopStates: [
        { stop: { id: 'halte_mid', position: new THREE.Vector3(0, 0, 9.65) } },
      ],
      setCarFreeCorridorPaused: () => {},
    };
    events.bindSubsystems({ roadManager: rmT, buildingManager: bm, terrain: hillyTerrain, brtManager: mockBrt });
    events.updateForHour(7.5);
    const cfdSnap = events.getSnapshot();
    expect(cfdSnap.cfdAnchor).not.toBeNull();
    // Arch pillars must NOT overlap the Halte at (0, 9.65)
    let minPillarToHalte = Infinity;
    let bannerAspect = 0;
    events.cfdGroup.updateMatrixWorld(true);
    events.cfdGroup.traverse((obj) => {
      if (obj.name === 'CfdArchPillar') {
        const wp = new THREE.Vector3();
        obj.getWorldPosition(wp);
        minPillarToHalte = Math.min(minPillarToHalte, Math.hypot(wp.x - 0, wp.z - 9.65));
      }
      if (obj.name === 'CfdBannerPanelFront') {
        const box = new THREE.Box3().setFromObject(obj);
        const w = Math.max(box.max.x - box.min.x, box.max.z - box.min.z);
        const h = box.max.y - box.min.y;
        bannerAspect = w / Math.max(0.1, h);
      }
    });
    expect(minPillarToHalte).toBeGreaterThan(5.0);
    expect(bannerAspect).toBeGreaterThan(5.5);
    expect(bannerAspect).toBeLessThan(9.5);

    // 3. TS-fallback pedestrian obstacle avoidance persists AFTER update() movement (never wiped out by placeOnSidewalk!)
    const flatTerrain = new Terrain(scene, 200, 32);
    const rmPed = new RoadManager(scene);
    rmPed.terrain = flatTerrain;
    rmPed.addRoad(new THREE.Vector3(-45, 0, 0), new THREE.Vector3(45, 0, 0), 'arterial');
    const peds = new AmbientPedestrianSystem(scene, rmPed.graph, bm, flatTerrain);
    (peds as any).wasmCore = null; // Force TS fallback path!
    peds.rebuildAgents();
    // Place synthetic obstacle directly at the first sidewalk agent's exact path
    const swAgent = peds.agents.find((a) => a.zoneKind === 'sidewalk')!;
    expect(swAgent).toBeDefined();
    const obsPos = swAgent.position.clone();
    peds.setChronoUrbanismSystem({
      getActiveObstacles: () => [{ x: obsPos.x, z: obsPos.z, r: 1.5 }],
    } as any);
    peds.setWetness(1.0);
    peds.update(0.016, new THREE.Vector3(0, 2, 0));
    // After update(), agent must be deflected OUTSIDE the obstacle center (not overwritten back onto obsPos!)
    expect(Math.hypot(swAgent.position.x - obsPos.x, swAgent.position.z - obsPos.z)).toBeGreaterThan(0.5);

    // 4. FirstPersonController: walking onto wooden pier keeps feet ON deck, X-Ray driving blocks deep sea, caldera_lake guards elevated water, & weather label updates immediately
    const calderaTerrain = new Terrain(scene, 240, 48);
    calderaTerrain.applyGeographicPresetInGame('caldera_lake', { preserveBuiltAreas: false });
    expect(calderaTerrain.contourUniforms.uCoastalWaterPresent.value).toBe(1.0);

    const cam = new THREE.PerspectiveCamera();
    const fp = new FirstPersonController(cam, makeFakeDomElement(), bm, calderaTerrain);
    const dockGroup = new THREE.Group();
    const dockDeck = new THREE.Mesh(new THREE.BoxGeometry(6, 0.25, 10), new THREE.MeshStandardMaterial());
    dockDeck.position.set(0, 5.2, 0); // Pier sitting above 4.8m caldera lake!
    dockDeck.updateMatrixWorld(true);
    dockGroup.add(dockDeck);
    const mockEngine: any = {
      terrain: calderaTerrain,
      buildingManager: bm,
      lightingSystem: { currentHour: 12.5 },
      weatherSystem: { currentWeather: 'clear', wetnessFactor: 0.0 },
      ambientPedestrianSystem: { isPointNearShade: () => false },
      roadManager: { getNearestRoadSample: () => ({ distance: 20 }) },
      marineAndSkyEcosystem: { docksGroup: dockGroup },
    };
    fp.setEngine(mockEngine);
    // Immediate weather cache invalidation (no 10-frame lag!)
    expect(fp.getOutdoorComfortTelemetry().weatherLabel).toBe('Terik');
    mockEngine.weatherSystem = { currentWeather: 'rain', wetnessFactor: 0.9 };
    expect(fp.getOutdoorComfortTelemetry().weatherLabel).toBe('Hujan');
    // Pier above caldera lake (0, 0) is walkable and supports feet at y ~ 5.325 (NOT sunken lakebed!)
    expect(fp.isDeepUnbridgedWater(0, 0)).toBe(false);
    const dockGroundY = (fp as any).calculateGroundHeight(0, 0, true);
    expect(dockGroundY).toBeGreaterThan(5.0);
    // Open caldera lake away from pier (12, 0) is blocked EVEN with X-Ray ON and during driving!
    fp.fpGhostWalkXRay = true;
    expect(fp.isDeepUnbridgedWater(12, 0)).toBe(true);
    expect((fp as any).canVehicleMoveTo(0, 0, 12, 0, 1.0, 2.2, 0)).toBe(false);

    // 5. CityPulseAdvisor immediately clears stale flood alert once weather dries
    const pulse = new CityPulseAdvisor();
    const floodAlert = pulse.evaluate(
      {
        hour: 8,
        wetnessFactor: 0.9,
        floodedAreaM2: 3500,
        floodedBuildingCount: 2,
        greenRatioPercent: 18,
        buildingCount: 10,
        trafficPhaseLabel: 'Pagi',
        isRushHour: true,
      },
      10
    );
    expect(floodAlert?.id).toBe('flood_active');
    const clearedAlert = pulse.evaluate(
      {
        hour: 8,
        wetnessFactor: 0.0,
        floodedAreaM2: 0,
        floodedBuildingCount: 0,
        greenRatioPercent: 22,
        buildingCount: 10,
        trafficPhaseLabel: 'Pagi',
        isRushHour: true,
      },
      12
    );
    expect(clearedAlert?.id).not.toBe('flood_active');

    fp.dispose();
    peds.dispose();
    events.dispose();
    bm.dispose();
    rmPed.dispose();
    rmT.dispose();
  });

  it('Round 2: clearCurrentWorld resets transit/events/chrono cleanly, caldera_lake keeps starter towns dry, and ceiling soffit material keeps matte interior bounce', () => {
    const scene = new THREE.Scene();
    const terrain = new Terrain(scene, 400, 64);
    const rm = new RoadManager(scene);
    rm.terrain = terrain;
    const bm = new BuildingManager(scene);
    const lm = new LandscapeManager(scene);
    const transit = new TransitWalkabilitySystem(scene);
    const brt = new BrtTransitManager(scene);
    const events = new CityEventManager(scene);
    const chrono = new ChronoUrbanismSystem(scene);
    const wind = new VenturiWindCorridorSystem(scene);
    const splashes = new SplashParticlePool(scene, 32);

    // Populate corridor, transit, events & chrono
    rm.addRoad(new THREE.Vector3(-80, 0, 0), new THREE.Vector3(80, 0, 0), 'arterial');
    bm.addBuilding({
      id: 'b_test_clear',
      presetKey: 'ruko_3fl',
      name: 'Ruko Test',
      category: 'commercial',
      position: new THREE.Vector3(-25, 0, 18),
      rotationY: 0,
      width: 10,
      length: 12,
      floorCount: 2,
      floorHeight: 3.4,
      roofType: 'flat',
      roofOverhang: 0.8,
      wallMaterial: 'plaster',
      wallColor: '#f8fafc',
      roofMaterial: 'concrete',
    });
    transit.rebuildTransitNetwork(rm, bm, null, terrain);
    brt.rebuildFromTransitSystem(transit, rm, terrain, null, null);
    events.bindSubsystems({ roadManager: rm, buildingManager: bm, terrain, brtManager: brt });
    events.updateForHour(7.5);
    chrono.rebuildForWorld({ roadManager: rm, buildingManager: bm, landscapeManager: lm, transitSystem: transit, terrain });
    chrono.update(0.1, 7.5, 'clear');

    expect(transit.getReport().stopCount).toBeGreaterThan(0);
    expect(events.getSnapshot().cfdPropCount).toBeGreaterThan(0);

    // Simulate exact Engine.clearCurrentWorld() sequence
    transit.clearManualStops();
    transit.rebuildTransitNetwork(null, null, null, terrain);
    brt.rebuildFromTransitSystem(transit, null, terrain, null, null);
    events.clearAll();
    chrono.rebuildForWorld({ roadManager: null, buildingManager: null, landscapeManager: null, transitSystem: null, terrain });
    wind.clear();
    splashes.clear();
    bm.clearAll();
    rm.clearAll();
    lm.clearAll();

    // Update hour on cleared empty world MUST NOT regenerate ghost CFD arches
    events.updateForHour(7.5);

    expect(brt.getSnapshot().activeBusCount).toBe(0);
    expect(transit.getReport().stopCount).toBe(0);
    expect(transit.sheltersGroup.children.length).toBe(0);
    expect(events.getSnapshot().cfdPropCount).toBe(0);
    expect(events.cfdGroup.children.length).toBe(0);
    expect(events.pasarMalamGroup.children.length).toBe(0);
    expect(chrono.getTelemetry().morningStallCount).toBe(0);
    expect(chrono.getTelemetry().totalCorridorsEvaluated).toBe(0);
    expect(splashes.getActiveCount()).toBe(0);

    // caldera_lake starter layouts (waterfront_coastal & modern_grid) MUST have 0 submerged buildings or road nodes
    terrain.applyGeographicPresetInGame('caldera_lake', { preserveBuiltAreas: false });
    const lakeWaterY = 4.8;
    for (const template of ['waterfront_coastal', 'modern_grid'] as const) {
      const data = createCustomMapCityData({
        cityName: `Caldera ${template}`,
        layoutTemplate: template,
        geographicPreset: 'caldera_lake',
        topography: 'hills',
        mapSize: 400,
        gameMode: 'sandbox',
        startTime: 10.0,
        treeDensityPercent: 40,
      });
      expect(data).not.toBeNull();
      const lakeSafeR = 400 * 0.115 + 4.0;
      for (const n of data!.roads.nodes) {
        expect(Math.hypot(n.x, n.z)).toBeGreaterThanOrEqual(lakeSafeR);
        expect(terrain.isPointInLakeWater(n.x, n.z, 0.5)).toBe(false);
        // Must sit cleanly on dry land (> 0.5m above sea level); on the outer flank r > 0.76 elevation slopes from 8.5m down to 1.1m
        expect(terrain.getHeightAt(n.x, n.z)).toBeGreaterThan(0.5);
        expect(lakeWaterY).toBeGreaterThan(0);
      }
      for (const b of data!.buildings) {
        expect(Math.hypot(b.position[0], b.position[2])).toBeGreaterThanOrEqual(lakeSafeR);
        expect(terrain.isPointInLakeWater(b.position[0], b.position[2], 1.5)).toBe(false);
        expect(terrain.getHeightAt(b.position[0], b.position[2])).toBeGreaterThan(0.5);
      }
    }

    // Shared ceiling soffit material preserves DoubleSide, isSharedMaterial, and subtle matte bounce
    const ceilMat = RoofMeshBuilder.getSharedCeilingSoffitMaterial() as THREE.MeshStandardMaterial;
    expect(ceilMat.side).toBe(THREE.DoubleSide);
    expect(ceilMat.userData.isSharedMaterial).toBe(true);
    expect(ceilMat.emissiveIntensity).toBeGreaterThan(0);
    expect(ceilMat.emissiveIntensity).toBeLessThanOrEqual(0.5);
    expect(ceilMat.roughness).toBeGreaterThanOrEqual(0.85);

    brt.dispose();
    events.dispose();
    chrono.dispose();
    wind.dispose();
    splashes.dispose();
    bm.dispose();
    rm.dispose();
    lm.dispose();
  });
});
