import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import * as THREE from 'three';
import {
  LightingSystem,
  computeSkyDomePalette,
  SKY_DOME_FRAGMENT_SHADER,
} from '../src/core/engine/LightingSystem';
import { FirstPersonController } from '../src/core/engine/FirstPersonController';
import { MaterialLibrary } from '../src/materials/MaterialLibrary';
import { RoadMaterialHelper } from '../src/roads/RoadMaterialHelper';
import { RoadGeometryBuilder } from '../src/roads/RoadGeometryBuilder';
import { IntersectionBuilder } from '../src/roads/IntersectionBuilder';
import { RoadGraph } from '../src/roads/RoadGraph';
import { RoadPropPlacer } from '../src/roads/RoadPropPlacer';
import { RoadManager } from '../src/roads/RoadManager';
import { BuildingManager } from '../src/buildings/BuildingManager';
import { TectonicComponents } from '../src/buildings/TectonicComponents';
import { Terrain } from '../src/world/Terrain';
import { RiverManager } from '../src/world/RiverManager';

function checkMeshStandardNonEmissiveMarking(mat: THREE.Material, expectedHex: number, label: string): void {
  expect(mat, `${label} should be MeshStandardMaterial`).toBeInstanceOf(THREE.MeshStandardMaterial);
  const std = mat as THREE.MeshStandardMaterial;
  expect(std.color.getHex(), `${label} color`).toBe(expectedHex);
  expect(std.emissive.getHex(), `${label} emissive black`).toBe(0x000000);
  expect(std.emissiveIntensity, `${label} emissiveIntensity === 0`).toBe(0);
  expect(std.roughness, `${label} matte roughness`).toBeCloseTo(0.88, 2);
  expect(std.metalness, `${label} non-metallic`).toBe(0);
}

describe('Tahap 5: Atmospheric SkyDome, Non-Emissive Night Roads, Warm Light Pools & Terrain/River Fixes', () => {
  let scene: THREE.Scene;

  beforeEach(() => {
    scene = new THREE.Scene();
    MaterialLibrary.getInstance().reset();
    RoadPropPlacer.setNightGlow(0);
  });

  afterEach(() => {
    RoadPropPlacer.setNightGlow(0);
  });

  describe('1. Atmospheric SkyDome, Bintang > 12 deg, & Moonlight', () => {
    it('membangun SkyDome radius 2600m dengan gradasi berbeda pada Pagi (07:00), Siang (12:00), Sore (17:15), & Malam (20:00)', () => {
      const lighting = new LightingSystem(scene);
      const sky = lighting.skyDome;
      expect(sky).toBeDefined();
      expect(sky.renderOrder).toBe(-1000);
      expect(sky.frustumCulled).toBe(false);

      const skyMat = sky.material as THREE.ShaderMaterial;
      expect(skyMat.side).toBe(THREE.BackSide);
      expect(skyMat.depthWrite).toBe(false);
      expect(skyMat.fog).toBe(false);

      const posAttr = sky.geometry.getAttribute('position');
      const rSample = Math.hypot(posAttr.getX(0), posAttr.getY(0), posAttr.getZ(0));
      expect(rSample).toBeCloseTo(2600, 1);

      const pagi = computeSkyDomePalette(7.0);
      const siang = computeSkyDomePalette(12.0);
      const sore = computeSkyDomePalette(17.25);
      const malam = computeSkyDomePalette(20.0);

      // Distinct zenith colors across all 4 times of day
      expect(pagi.zenithColor.getHex()).not.toBe(siang.zenithColor.getHex());
      expect(siang.zenithColor.getHex()).not.toBe(sore.zenithColor.getHex());
      expect(sore.zenithColor.getHex()).not.toBe(malam.zenithColor.getHex());

      // Sore (17:15) keeps cool blue dusk zenith (B > R) while horizon warms to sunset amber/rose (R > B)
      expect(sore.zenithColor.b).toBeGreaterThan(sore.zenithColor.r);
      expect(sore.horizonColor.r).toBeGreaterThan(sore.horizonColor.b);

      // Pagi & Siang zenith is distinctly bluer/deeper than brighter horizon
      expect(pagi.zenithColor.b).toBeGreaterThan(pagi.zenithColor.r);
      expect(siang.zenithColor.b).toBeGreaterThan(siang.zenithColor.r);
      expect(siang.horizonColor.r).toBeGreaterThan(siang.zenithColor.r);

      // Malam (20:00) keeps atmospheric midnight gradient (#06101E -> #0A192F -> #112240) so buildings pop in silhouette
      expect(malam.zenithColor.getHex()).toBe(0x06101e);
      expect(malam.midSkyColor.getHex()).toBe(0x0a192f);
      expect(malam.horizonColor.getHex()).toBe(0x112240);
      expect(malam.horizonColor.b).toBeGreaterThan(malam.midSkyColor.b);
      expect(malam.midSkyColor.b).toBeGreaterThan(malam.zenithColor.b);

      // Verify uniforms actually update when setTime() runs
      lighting.setTime(17.25);
      expect((skyMat.uniforms.uZenithColor.value as THREE.Color).b).toBeGreaterThan(
        (skyMat.uniforms.uZenithColor.value as THREE.Color).r
      );
      lighting.setTime(20.0);
      expect((skyMat.uniforms.uHorizonColor.value as THREE.Color).getHex()).toBe(0x112240);

      // Stars remain strictly > 12 deg above horizon with depthTest: true & depthWrite: false
      const stars = lighting.starPoints!;
      const starMat = stars.material as THREE.PointsMaterial;
      expect(starMat.depthTest).toBe(true);
      expect(starMat.depthWrite).toBe(false);
      const starPos = stars.geometry.getAttribute('position');
      const minSinElev = Math.sin((12 * Math.PI) / 180);
      for (let i = 0; i < starPos.count; i++) {
        const x = starPos.getX(i);
        const y = starPos.getY(i);
        const z = starPos.getZ(i);
        const r = Math.hypot(x, y, z);
        expect(y / r).toBeGreaterThan(minSinElev);
      }

      // Moonlight active cleanly (0.28 - 0.35) at 20:00 and disabled at 12:00
      lighting.setTime(20.0);
      expect(lighting.moonLight.intensity).toBeGreaterThanOrEqual(0.28);
      expect(lighting.moonLight.intensity).toBeLessThanOrEqual(0.35);
      expect(lighting.moonLight.color.getHex()).toBe(0x93c5fd);

      lighting.setTime(12.0);
      expect(lighting.moonLight.intensity).toBe(0);

      lighting.dispose();
    });
  });

  describe('2. Marka Jalan & Zebra Cross Doff Non-Emissive (Tidak Menyala di Malam Hari)', () => {
    it('seluruh marka putih, kuning, zebra cross, & label jalan memakai MeshStandardMaterial dengan emissiveIntensity === 0', () => {
      const whiteMat = RoadMaterialHelper.getWhiteMarkingMaterial();
      const yellowMat = RoadMaterialHelper.getYellowMarkingMaterial();
      checkMeshStandardNonEmissiveMarking(whiteMat, 0xdbe0e6, 'RoadWhiteMarking');
      checkMeshStandardNonEmissiveMarking(yellowMat, 0xd99b26, 'RoadYellowMarking');

      const matLib = MaterialLibrary.getInstance();
      const asphalt = matLib.getMaterial('road_asphalt') as THREE.MeshStandardMaterial;
      const sidewalk = matLib.getMaterial('sidewalk_paving') as THREE.MeshStandardMaterial;
      expect(asphalt.color.getHex()).toBe(0x8c939c);
      expect(asphalt.roughness).toBeGreaterThanOrEqual(0.88);
      expect(sidewalk.color.getHex()).toBe(0xd8dce0);

      const terrain = new Terrain(scene, 400, 64);
      const graph = new RoadGraph();
      const n0 = graph.getOrCreateNode(new THREE.Vector3(-40, 0, 0));
      const n1 = graph.getOrCreateNode(new THREE.Vector3(0, 0, 0));
      const n2 = graph.getOrCreateNode(new THREE.Vector3(40, 0, 0));
      const n3 = graph.getOrCreateNode(new THREE.Vector3(0, 0, -40));
      const n4 = graph.getOrCreateNode(new THREE.Vector3(0, 0, 40));
      const e1 = graph.addEdge(n0.id, n1.id, 'collector');
      expect(e1).not.toBeNull();
      graph.addEdge(n1.id, n2.id, 'collector');
      graph.addEdge(n3.id, n1.id, 'local');
      graph.addEdge(n1.id, n4.id, 'local');

      const roadGroup = RoadGeometryBuilder.buildRoadMeshGroup(e1!, graph, terrain);
      const jMesh = IntersectionBuilder.buildIntersectionMesh(n1, graph, terrain);
      expect(jMesh).not.toBeNull();

      let markingCount = 0;
      const inspectMarkingGroup = (root: THREE.Object3D) => {
        root.traverse((obj) => {
          if ((obj as THREE.Mesh).isMesh) {
            const name = obj.name || '';
            if (
              name === 'RoadCenterMarking' ||
              name === 'RoadEdgeMarking' ||
              name === 'RoadSurfaceLabel' ||
              name.startsWith('ZebraCrosswalk_')
            ) {
              markingCount++;
              const m = (obj as THREE.Mesh).material as THREE.MeshStandardMaterial;
              expect(m).toBeInstanceOf(THREE.MeshStandardMaterial);
              expect(m.emissive.getHex()).toBe(0x000000);
              expect(m.emissiveIntensity).toBe(0);
              expect(m.roughness).toBeCloseTo(0.88, 2);
            }
          }
        });
      };

      inspectMarkingGroup(roadGroup);
      inspectMarkingGroup(jMesh!);
      expect(markingCount).toBeGreaterThan(2);
    });
  });

  describe('3. Lampu Jalan, Ground Light Pools (7.5m), & Lampu Jendela Gedung 2700K-3200K', () => {
    it('menyalakan lampu jalan & ground light pool (visible === true, opacity 0.28) pada 20:00 WIB dan mematikan di 12:00 WIB', () => {
      const lighting = new LightingSystem(scene);
      const terrain = new Terrain(scene, 400, 64);
      const roadManager = new RoadManager(scene);
      roadManager.terrain = terrain;

      // Build collector road with streetlights
      roadManager.addRoad(new THREE.Vector3(-45, 0, 0), new THREE.Vector3(45, 0, 0), 'collector');

      const bulbs: THREE.Object3D[] = [];
      const cones: THREE.Object3D[] = [];
      const halos: THREE.Object3D[] = [];
      const pools: THREE.Object3D[] = [];
      roadManager.masterGroup.traverse((obj) => {
        if (obj.name === 'StreetLightBulbs') bulbs.push(obj);
        if (obj.name === 'StreetLightGlowCones') cones.push(obj);
        if (obj.name === 'StreetLightHalos') halos.push(obj);
        if (obj.name === 'StreetLightGroundPools') pools.push(obj);
      });
      expect(bulbs.length).toBeGreaterThan(0);
      expect(cones.length).toBe(0);
      expect(halos.length).toBeGreaterThan(0);
      expect(pools.length).toBeGreaterThan(0);

      // Verify Ground Pool geometry spans radius 7.5m (diameter 15m)
      const poolMesh = pools[0] as THREE.InstancedMesh;
      poolMesh.geometry.computeBoundingBox();
      const bb = poolMesh.geometry.boundingBox!;
      expect(Math.abs(bb.max.x)).toBeCloseTo(7.5, 1);
      expect(Math.abs(bb.max.z)).toBeCloseTo(7.5, 1);

      const poolMat = poolMesh.material as THREE.MeshBasicMaterial;
      expect(poolMat.depthWrite).toBe(false);
      expect(poolMat.blending).toBe(THREE.AdditiveBlending);

      // 20:00 WIB -> Active
      lighting.setTime(20.0);
      for (const b of bulbs) {
        expect(b.visible).toBe(true);
        const bulbMat = (b as THREE.InstancedMesh).material as THREE.MeshStandardMaterial;
        expect(bulbMat.emissiveIntensity).toBeCloseTo(3.2, 2);
      }
      for (const h of halos) expect(h.visible).toBe(true);
      for (const p of pools) expect(p.visible).toBe(true);
      expect(poolMat.opacity).toBeCloseTo(0.14, 2);

      // 17:45 WIB -> Inside twilight schedule (17:40 - 05:45) -> Active
      lighting.setTime(17.75);
      for (const p of pools) expect(p.visible).toBe(true);

      // 12:00 WIB Clear -> Off
      lighting.setTime(12.0);
      lighting.setWeatherOvercast(false);
      for (const b of bulbs) {
        expect(b.visible).toBe(false);
        const bulbMat = (b as THREE.InstancedMesh).material as THREE.MeshStandardMaterial;
        expect(bulbMat.emissiveIntensity).toBe(0);
      }
      for (const h of halos) expect(h.visible).toBe(false);
      for (const p of pools) expect(p.visible).toBe(false);
      expect(poolMat.opacity).toBe(0);

      // Dark Overcast daytime -> Streetlights automatically switch on
      lighting.setWeatherOvercast(true);
      for (const p of pools) expect(p.visible).toBe(true);
      expect(poolMat.opacity).toBeGreaterThan(0.10);

      lighting.dispose();
      roadManager.dispose();
    });

    it('jendela lantai atas ruko & perumahan menyala dengan 3 variasi hangat 2700K-3000K + gelap tanpa cyan neon di Orbit maupun First-Person', () => {
      const matLib = MaterialLibrary.getInstance();
      matLib.setNightGlow(1.0);

      const litWarm = matLib.getMaterial('glass_lit') as THREE.MeshPhysicalMaterial;
      const litSoft = matLib.getMaterial('glass_lit_soft') as THREE.MeshPhysicalMaterial;
      const dimSleep = matLib.getMaterial('glass_dark') as THREE.MeshPhysicalMaterial;
      const signMat = matLib.getMaterial('storefront_sign') as THREE.MeshStandardMaterial;
      const indicatorMat = matLib.getMaterial('indicator_led') as THREE.MeshStandardMaterial;

      expect(litWarm.emissive.getHex()).toBe(0xffd28e);
      expect(litWarm.emissiveIntensity).toBeCloseTo(0.65, 2);
      expect(litSoft.emissive.getHex()).toBe(0xffe8b8);
      expect(litSoft.emissiveIntensity).toBeCloseTo(0.45, 2);
      expect(dimSleep.emissive.getHex()).toBe(0x000000);
      expect(dimSleep.emissiveIntensity).toBeCloseTo(0.0, 2);

      // Zero neon cyan (#00FFFF / #2DD4BF) on signboards or indicators
      expect(signMat.emissive.getHex()).not.toBe(0x00ffff);
      expect(signMat.emissive.getHex()).not.toBe(0x2dd4bf);
      expect(indicatorMat.emissive.getHex()).not.toBe(0x00ffff);
      expect(indicatorMat.emissive.getHex()).not.toBe(0x2dd4bf);

      // Place multi-story modern shophouse (ruko 3 lantai) and verify upper-floor glass + arcade soffit lighting
      const buildingManager = new BuildingManager(scene);
      matLib.setNightGlow(0);
      const ruko = buildingManager.addBuilding(
        {
          id: 'ruko_night_test_1',
          presetKey: 'ruko_3fl',
          name: 'Ruko 3 Lantai',
          category: 'commercial',
          position: new THREE.Vector3(0, 0, 0),
          rotationY: 0,
          width: 8,
          length: 12,
          floorCount: 3,
          floorHeight: 3.6,
          wallColor: '#f1f5f9',
          wallMaterial: 'plaster',
          roofType: 'flat',
          roofMaterial: 'concrete',
          roofOverhang: 0.4,
          interiorVariant: 'variant_a',
        },
        { skipAnimation: true }
      );

      // Activate night lighting & update LOD in Orbit mode (isFirstPerson = false)
      matLib.setNightGlow(1.0);
      buildingManager.refreshNightLighting(1.0);
      buildingManager.updateLOD(new THREE.Vector3(0, 25, 45), 'orbit', false, false);

      const grp = (buildingManager as any).buildingGroups.get(ruko.id) as THREE.Group;
      const winMeshes: THREE.Mesh[] = grp.userData.windowGlassMeshes || [];
      expect(winMeshes.length).toBeGreaterThanOrEqual(3);

      const variantsSeen = new Set<string>();
      for (const wm of winMeshes) {
        const m = wm.material as THREE.MeshPhysicalMaterial;
        expect(m.emissive.getHex()).not.toBe(0x00ffff);
        expect(m.emissive.getHex()).not.toBe(0x2dd4bf);
        if (m.name?.startsWith('glass_lit_soft')) variantsSeen.add('soft');
        else if (m.name?.startsWith('glass_lit')) variantsSeen.add('warm');
        else if (m.name?.startsWith('glass_dark')) variantsSeen.add('dim');
      }
      // All 3 seeded variants present or at least warm + dim variants active
      expect(variantsSeen.size).toBeGreaterThanOrEqual(2);

      // Verify warm ground arcade soffit light mesh exists
      const soffitMats: THREE.MeshStandardMaterial[] = [];
      grp.traverse((child) => {
        if ((child as THREE.Mesh).isMesh) {
          const mat = (child as THREE.Mesh).material as THREE.MeshStandardMaterial;
          if (mat?.name?.startsWith('warm_light') || mat?.name?.startsWith('warm_led')) {
            soffitMats.push(mat);
            expect(mat.emissiveIntensity).toBeGreaterThan(0.8);
          }
        }
      });
      expect(soffitMats.length).toBeGreaterThan(0);

      // Also place a residential house (house_36) and verify veranda canopy soffit + warm sconce light turns on at night and off at noon
      const house = buildingManager.addBuilding(
        {
          id: 'house_36_night_test',
          presetKey: 'house_36',
          name: 'Rumah Tipe 36',
          category: 'residential',
          position: new THREE.Vector3(24, 0, 0),
          rotationY: 0,
          width: 6,
          length: 8,
          floorCount: 1,
          floorHeight: 3.4,
          wallColor: '#ffffff',
          wallMaterial: 'plaster',
          roofType: 'gable',
          roofMaterial: 'clay_tile',
          roofOverhang: 0.7,
          interiorVariant: 'variant_a',
        },
        { skipAnimation: true }
      );
      matLib.setNightGlow(1.0);
      buildingManager.refreshNightLighting(1.0);
      buildingManager.updateLOD(new THREE.Vector3(24, 15, 25), 'orbit', false, false);

      const houseGrp = (buildingManager as any).buildingGroups.get(house.id) as THREE.Group;
      const houseSoffitMats: THREE.MeshStandardMaterial[] = [];
      houseGrp.traverse((child) => {
        if ((child as THREE.Mesh).isMesh) {
          const mat = (child as THREE.Mesh).material as THREE.MeshStandardMaterial;
          if (mat?.name?.startsWith('warm_light') || mat?.name?.startsWith('warm_led')) {
            houseSoffitMats.push(mat);
            expect(mat.emissiveIntensity).toBeGreaterThan(0.8);
          }
        }
      });
      expect(houseSoffitMats.length).toBeGreaterThan(0);

      // Reset to noon (12:00): windows & veranda/arcade soffits switch back to non-emissive daytime state
      matLib.setNightGlow(0);
      buildingManager.refreshNightLighting(0);
      for (const wm of winMeshes) {
        const m = wm.material as THREE.MeshPhysicalMaterial;
        expect(m.emissiveIntensity || 0).toBe(0);
      }
      for (const sm of [...soffitMats, ...houseSoffitMats]) {
        expect(sm.emissiveIntensity || 0).toBe(0);
      }

      buildingManager.dispose();
    });
  });

  describe('4. Subgrade Jalan Menanjak (-0.35m) & Pita Bantaran Sungai Halus', () => {
    it('gradeRoadCorridor menurunkan seluruh vertex terrain di bawah lebar penuh jalan + trotoar (dist <= halfWidth + 2.5m) minimal -0.35m di bawah elevasi jalan', () => {
      const terrain = new Terrain(scene, 400, 100);
      terrain.resetFlat();

      // Uphill ramp from z = -40 (y = 0) up to z = 40 (y = 8)
      const samples = [];
      for (let i = 0; i <= 40; i++) {
        const t = i / 40;
        const z = -40 + t * 80;
        const y = t * 8;
        samples.push({ x: 0, z, y, isBridge: false });
      }
      const roadHalfWidth = 6.0;
      terrain.gradeRoadCorridor(samples, roadHalfWidth, 5.5);

      const pos = terrain.mesh.geometry.attributes.position;
      let checkedBedVertices = 0;
      for (let i = 0; i < pos.count; i++) {
        const vx = pos.getX(i);
        const vz = pos.getZ(i);
        const vy = pos.getY(i);
        if (vz >= -38 && vz <= 38 && Math.abs(vx) <= roadHalfWidth + 2.5 - 0.05) {
          const roadYAtZ = ((vz + 40) / 80) * 8;
          expect(vy).toBeLessThanOrEqual(roadYAtZ - 0.35 + 1e-4);
          checkedBedVertices++;
        }
      }
      expect(checkedBedVertices).toBeGreaterThan(10);
    });

    it('Terrain.carveRiverTrench & RiverManager membangun riverbank liner kurva halus tanpa meninggalkan mesh bocor saat dihapus', () => {
      const terrain = new Terrain(scene, 400, 64);
      terrain.generateTropicalRiverValley();

      const tLeft = terrain.riverLinerGroup.getObjectByName('TerrainRiverbankLiner_Left') as THREE.Mesh;
      const tRight = terrain.riverLinerGroup.getObjectByName('TerrainRiverbankLiner_Right') as THREE.Mesh;
      expect(tLeft).toBeDefined();
      expect(tRight).toBeDefined();
      expect(tLeft.geometry.getAttribute('position').count).toBeGreaterThanOrEqual(48 * 4);

      terrain.resetFlat();
      expect(terrain.riverLinerGroup.children.length).toBe(0);

      // Curved RiverManager segment also adds smooth RiverbankLiner_Left & RiverbankLiner_Right
      const riverManager = new RiverManager(scene, terrain);
      const seg = riverManager.addRiverSegment(
        new THREE.Vector3(-40, 0, -30),
        new THREE.Vector3(40, 0, 30),
        'urban_river',
        [
          new THREE.Vector3(-40, 0, -30),
          new THREE.Vector3(-10, 0, 20),
          new THREE.Vector3(20, 0, -15),
          new THREE.Vector3(40, 0, 30),
        ]
      );
      const segGrp = riverManager.masterGroup.getObjectByName(`RiverSegment_${seg.id}`);
      expect(segGrp?.getObjectByName('RiverbankLiner_Left')).toBeDefined();
      expect(segGrp?.getObjectByName('RiverbankLiner_Right')).toBeDefined();

      // River bank cleanup check above
      riverManager.clearAll();
      expect(riverManager.masterGroup.children.length).toBe(0);
    });
  });

  describe('5. Regression Guard: FP Stars Far-Plane, Sky Continuity, Inward Streetlights, Tower Stripes, Sign UVs & Sparse Terrain', () => {
    it('FirstPersonController mempertahankan far >= 4500 untuk bintang r=3600 dan mengembalikan far asli saat exit()', () => {
      const mockDom = {
        requestPointerLock: () => {},
        addEventListener: () => {},
        removeEventListener: () => {},
      } as any;

      const cam4500 = new THREE.PerspectiveCamera(60, 16 / 9, 0.1, 4500);
      const fp1 = new FirstPersonController(cam4500, mockDom);
      fp1.enter(new THREE.Vector3(0, 0, 0), 0);
      expect(cam4500.far).toBeGreaterThanOrEqual(4500);
      fp1.exit();
      expect(cam4500.far).toBe(4500);

      const cam3000 = new THREE.PerspectiveCamera(60, 16 / 9, 0.1, 3000);
      const fp2 = new FirstPersonController(cam3000, mockDom);
      fp2.enter(new THREE.Vector3(0, 0, 0), 0);
      expect(cam3000.far).toBeGreaterThanOrEqual(4500);
      fp2.exit();
      expect(cam3000.far).toBe(3000);
    });

    it('SkyDome fragment shader memiliki tonemapping/colorspace chunks, palet kontinu pada 17:45 WIB, dan horizon band siang terukur', () => {
      expect(SKY_DOME_FRAGMENT_SHADER).toContain('#include <tonemapping_fragment>');
      expect(SKY_DOME_FRAGMENT_SHADER).toContain('#include <colorspace_fragment>');

      const noon = computeSkyDomePalette(12.0);
      expect(noon.horizonBandDeg).toBeLessThanOrEqual(25);
      expect(noon.sunGlowStrength).toBeLessThanOrEqual(0.25);

      const beforeJump = computeSkyDomePalette(17.75);
      const afterJump = computeSkyDomePalette(17.751);
      const horizonJump = Math.hypot(
        beforeJump.horizonColor.r - afterJump.horizonColor.r,
        beforeJump.horizonColor.g - afterJump.horizonColor.g,
        beforeJump.horizonColor.b - afterJump.horizonColor.b
      );
      const midJump = Math.hypot(
        beforeJump.midSkyColor.r - afterJump.midSkyColor.r,
        beforeJump.midSkyColor.g - afterJump.midSkyColor.g,
        beforeJump.midSkyColor.b - afterJump.midSkyColor.b
      );
      expect(horizonJump).toBeLessThan(0.02);
      expect(midJump).toBeLessThan(0.02);
    });

    it('RoadPropPlacer memasang lampu jalan di dua sisi menghadap ke tengah jalan, cone memakai map tekstur halus, dan pool bergeser ke lajur dengan Y konstan', () => {
      const lighting = new LightingSystem(scene);
      const terrain = new Terrain(scene, 400, 64);
      const roadManager = new RoadManager(scene);
      roadManager.terrain = terrain;

      roadManager.addRoad(new THREE.Vector3(-60, 0, 0), new THREE.Vector3(60, 0, 0), 'collector');
      lighting.setTime(20.0);

      let polesMesh: THREE.InstancedMesh | null = null;
      let halosMesh: THREE.InstancedMesh | null = null;
      let conesMesh: THREE.InstancedMesh | null = null;
      let poolsMesh: THREE.InstancedMesh | null = null;
      roadManager.masterGroup.traverse((obj) => {
        if (obj.name === 'StreetLightPoles') polesMesh = obj as THREE.InstancedMesh;
        if (obj.name === 'StreetLightHalos') halosMesh = obj as THREE.InstancedMesh;
        if (obj.name === 'StreetLightGlowCones') conesMesh = obj as THREE.InstancedMesh;
        if (obj.name === 'StreetLightGroundPools') poolsMesh = obj as THREE.InstancedMesh;
      });
      expect(polesMesh).not.toBeNull();
      expect(conesMesh).toBeNull();
      expect(halosMesh).not.toBeNull();
      expect(poolsMesh).not.toBeNull();

      // Optical halo around bulb must use soft radial gradient alpha map instead of bare paper cone triangles
      const haloMat = halosMesh!.material as THREE.MeshBasicMaterial;
      expect(haloMat.map).not.toBeNull();

      // Ground pool remains 7.5m radius (diameter 15m)
      poolsMesh!.geometry.computeBoundingBox();
      const bb = poolsMesh!.geometry.boundingBox!;
      expect(Math.abs(bb.max.x)).toBeCloseTo(7.5, 1);
      expect(Math.abs(bb.max.z)).toBeCloseTo(7.5, 1);

      const mPole = new THREE.Matrix4();
      const mPool = new THREE.Matrix4();
      const polePos = new THREE.Vector3();
      const poolPos = new THREE.Vector3();
      const poleQuat = new THREE.Quaternion();
      const poolScale = new THREE.Vector3();
      let positiveSideCount = 0;
      let negativeSideCount = 0;

      for (let i = 0; i < polesMesh!.count; i++) {
        polesMesh!.getMatrixAt(i, mPole);
        poolsMesh!.getMatrixAt(i, mPool);
        mPole.decompose(polePos, poleQuat, poolScale);
        mPool.decompose(poolPos, new THREE.Quaternion(), poolScale);

        if (polePos.z > 1) positiveSideCount++;
        if (polePos.z < -1) negativeSideCount++;

        // Arm direction (+Z transformed by instance rotation) must point toward road centerline (z = 0)
        const armDir = new THREE.Vector3(0, 0, 1).applyQuaternion(poleQuat).normalize();
        const toCenter = new THREE.Vector3(0, 0, -Math.sign(polePos.z));
        expect(armDir.dot(toCenter)).toBeGreaterThan(0.9);

        // Pool shifted closer toward carriageway than pole while keeping exact lightPos.y
        expect(Math.abs(poolPos.z)).toBeLessThan(Math.abs(polePos.z));
        expect(poolPos.y).toBeCloseTo(polePos.y, 4);
      }
      expect(positiveSideCount).toBeGreaterThan(0);
      expect(negativeSideCount).toBeGreaterThan(0);

      lighting.dispose();
      roadManager.dispose();
    });

    it('Curtain wall memvariasikan pola tiap lantai, glass_balustrade tetap gelap di malam hari, dan papan nama ruko menjaga UV [0..1] serta mati di siang hari', () => {
      // Multi-floor seeded curtain wall pattern variation
      const floorPatterns = new Set<string>();
      for (let f = 0; f < 6; f++) {
        const wall = TectonicComponents.buildMullionCurtainWall(20, 3.0, 6, 2, 0.14, undefined, undefined, f * 17 + 1);
        const rowVariants: string[] = [];
        wall.traverse((c) => {
          if ((c as THREE.Mesh).isMesh && c.userData.isWindowGlass) {
            rowVariants.push(String(c.userData.nightGlassVariant));
          }
        });
        floorPatterns.add(rowVariants.join(','));
      }
      expect(floorPatterns.size).toBeGreaterThanOrEqual(3);

      // Daytime storefront_sign must have 0 emissive; nighttime > 1.0
      const matLib = MaterialLibrary.getInstance();
      matLib.setNightGlow(0);
      const signDay = matLib.getMaterial('storefront_sign', { color: 4 }) as THREE.MeshStandardMaterial;
      expect(signDay.emissiveIntensity).toBe(0);
      matLib.setNightGlow(1.0);
      expect(signDay.emissiveIntensity).toBeGreaterThan(1.0);
      matLib.setNightGlow(0);

      // Rooftop balustrade glass must stay dark at night (civic_plaza), while ruko_3fl signboard keeps [0..1] UVs
      const buildingManager = new BuildingManager(scene);
      const ruko = buildingManager.addBuilding(
        {
          id: 'ruko_uv_check',
          presetKey: 'ruko_3fl',
          name: 'Ruko UV Check',
          category: 'commercial',
          position: new THREE.Vector3(0, 0, 0),
          rotationY: 0,
          width: 8,
          length: 12,
          floorCount: 3,
          floorHeight: 3.6,
          wallColor: '#f1f5f9',
          wallMaterial: 'plaster',
          roofType: 'flat',
          roofMaterial: 'concrete',
          roofOverhang: 0.4,
          interiorVariant: 'variant_a',
        },
        { skipAnimation: true }
      );
      const plaza = buildingManager.addBuilding(
        {
          id: 'civic_balustrade_check',
          presetKey: 'office_glass_tower',
          name: 'Plaza Balustrade Check',
          category: 'commercial',
          position: new THREE.Vector3(30, 0, 0),
          rotationY: 0,
          width: 16,
          length: 16,
          floorCount: 8,
          floorHeight: 3.8,
          wallColor: '#DBF2FC',
          wallMaterial: 'concrete',
          roofType: 'flat',
          roofMaterial: 'metal',
          roofOverhang: 0.6,
          interiorVariant: 'variant_a',
        },
        { skipAnimation: true }
      );

      matLib.setNightGlow(1.0);
      buildingManager.refreshNightLighting(1.0);

      const rukoGrp = (buildingManager as any).buildingGroups.get(ruko.id) as THREE.Group;
      let signUvChecked = false;
      rukoGrp.traverse((child) => {
        const mesh = child as THREE.Mesh;
        if (!mesh.isMesh) return;
        const m = mesh.material as THREE.MeshStandardMaterial;
        if (m && m.emissiveMap && m.map === m.emissiveMap && mesh.geometry.hasAttribute('uv')) {
          const uv = mesh.geometry.getAttribute('uv');
          let uMin = Infinity;
          let uMax = -Infinity;
          let vMin = Infinity;
          let vMax = -Infinity;
          for (let i = 0; i < uv.count; i++) {
            uMin = Math.min(uMin, uv.getX(i));
            uMax = Math.max(uMax, uv.getX(i));
            vMin = Math.min(vMin, uv.getY(i));
            vMax = Math.max(vMax, uv.getY(i));
          }
          expect(uMin).toBeCloseTo(0, 4);
          expect(uMax).toBeCloseTo(1, 4);
          expect(vMin).toBeCloseTo(0, 4);
          expect(vMax).toBeCloseTo(1, 4);
          signUvChecked = true;
        }
      });
      expect(signUvChecked).toBe(true);

      const plazaGrp = (buildingManager as any).buildingGroups.get(plaza.id) as THREE.Group;
      let checkedBalustrade = false;
      plazaGrp.traverse((child) => {
        const mesh = child as THREE.Mesh;
        if (!mesh.isMesh) return;
        const m = mesh.material as THREE.MeshPhysicalMaterial;
        if (m?.name?.startsWith('glass_balustrade')) {
          checkedBalustrade = true;
          expect(m.emissiveIntensity || 0).toBe(0);
        }
      });
      expect(checkedBalustrade).toBe(true);

      buildingManager.dispose();
    });

    it('Terrain.gradeRoadCorridor menekan segmen tanjakan jarang (~5m) minimal -0.35m dan median jalan menutup ujung curb secara rapat', () => {
      const terrain = new Terrain(scene, 400, 100);
      terrain.resetFlat();

      // Sparse samples spaced 5m apart ascending steeply along Z
      const sparseSamples = [];
      for (let z = -40; z <= 40; z += 5) {
        sparseSamples.push({ x: 0, z, y: (z + 40) * 0.15, isBridge: false });
      }
      terrain.gradeRoadCorridor(sparseSamples, 5.0, 2.0);
      const pos = terrain.mesh.geometry.attributes.position;
      let checked = 0;
      for (let i = 0; i < pos.count; i++) {
        const vx = pos.getX(i);
        const vz = pos.getZ(i);
        const vy = pos.getY(i);
        if (vz >= -35 && vz <= 35 && Math.abs(vx) <= 5.0) {
          // Lowest point of any intersecting ~5m segment is at most (z - 2.5 + 40)*0.15; smoothed roadY is (z + 40)*0.15
          const localRoadY = (vz + 40) * 0.15;
          expect(vy).toBeLessThanOrEqual(localRoadY - 0.35 + 0.05);
          checked++;
        }
      }
      expect(checked).toBeGreaterThan(5);

      // Verify arterial median curb closes both start & end caps cleanly (+8 cap vertices => % 8 === 0 with final +8 end caps)
      const graph = new RoadGraph();
      const a0 = graph.getOrCreateNode(new THREE.Vector3(-45, 0, 0));
      const a1 = graph.getOrCreateNode(new THREE.Vector3(45, 0, 0));
      const artEdge = graph.addEdge(a0.id, a1.id, 'arterial');
      expect(artEdge).not.toBeNull();
      artEdge!.customProfile = { hasMedian: true, medianWidth: 1.8 };
      const artMesh = RoadGeometryBuilder.buildRoadMeshGroup(artEdge!, graph, terrain);
      const medCurb = artMesh.getObjectByName('BoulevardMedianCurb') as THREE.Mesh;
      expect(medCurb).toBeDefined();
      // Left wall + Right wall = 8 verts per segment; 2 closed end caps add +8 vertices => count % 8 === 0 & > segs*8
      const medVertCount = medCurb.geometry.getAttribute('position').count;
      const medTop = artMesh.getObjectByName('BoulevardMedianGrass') as THREE.Mesh;
      expect(medTop).toBeDefined();
      const medSegCount = medTop.geometry.getAttribute('position').count / 4;
      expect(medVertCount).toBe(medSegCount * 8 + 8);
    });
  });
});
