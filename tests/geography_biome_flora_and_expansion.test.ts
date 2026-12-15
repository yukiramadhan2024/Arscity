import { describe, it, expect, beforeEach } from 'vitest';
import * as THREE from 'three';
import { MaterialLibrary } from '../src/materials/MaterialLibrary';
import { AestheticLandscapeBuilder } from '../src/world/AestheticLandscapeBuilder';
import { LandscapeManager, LandscapeItem } from '../src/world/LandscapeManager';
import { Terrain, GeographicPresetMode } from '../src/world/Terrain';
import { GridSystem } from '../src/world/GridSystem';
import { RiverManager } from '../src/world/RiverManager';
import { RoadManager } from '../src/roads/RoadManager';
import { BuildingManager } from '../src/buildings/BuildingManager';
import { LotManager } from '../src/zones/LotManager';
import { LightingSystem, GeographicAtmospherePreset } from '../src/core/engine/LightingSystem';
import { CameraController } from '../src/core/engine/CameraController';
import { CitySerializer } from '../src/io/CitySerializer';
import { TerraformTool } from '../src/tools/TerraformTool';
import { CommandManager } from '../src/core/commands/CommandManager';
import {
  TERRAFORM_BRUSH_MODES,
  GEOGRAPHIC_PRESET_BUTTONS,
  ATMOSPHERE_PRESET_BUTTONS,
  MAP_EXPANSION_SIZES,
} from '../src/ui/components/BottomToolbar';

describe('Geography, Multi-Biome Flora Spawner, Atmosphere Presets & Live Map Expansion (Tahap 1 - 6)', () => {
  let scene: THREE.Scene;
  let matLib: MaterialLibrary;

  beforeEach(() => {
    scene = new THREE.Scene();
    matLib = MaterialLibrary.getInstance();
  });

  describe('Tahap 1: Geometri Pohon Kelapa Pantai & Pohon Pinus Pegunungan (Anti-Mendelep)', () => {
    it('1.1: AestheticLandscapeBuilder membuat mesh tree_coconut_palm dan tree_highland_pine tanpa NaN, tidak tenggelam, dan hanya 2 draw call', () => {
      const palmItem: LandscapeItem = {
        id: 'test_coconut_palm',
        type: 'tree_coconut_palm',
        position: new THREE.Vector3(0, 0, 0),
        rotationY: 0,
      };
      const palmGroup = AestheticLandscapeBuilder.buildMesh(palmItem, matLib);
      expect(palmGroup).toBeInstanceOf(THREE.Group);
      // Total 2 draw calls per tree (1 trunk mesh + 1 canopy frond mesh)
      expect(palmGroup.children.length).toBe(2);

      let palmVertices = 0;
      palmGroup.traverse((obj) => {
        if ((obj as THREE.Mesh).isMesh) {
          const m = obj as THREE.Mesh;
          const mat = m.material as THREE.MeshStandardMaterial;
          expect(mat.roughness).toBeCloseTo(0.88, 2);
          const pos = m.geometry.getAttribute('position');
          expect(pos).toBeDefined();
          palmVertices += pos.count;
          for (let i = 0; i < pos.count; i++) {
            expect(Number.isNaN(pos.getX(i))).toBe(false);
            expect(Number.isNaN(pos.getY(i))).toBe(false);
            expect(Number.isNaN(pos.getZ(i))).toBe(false);
          }
        }
      });
      expect(palmVertices).toBeGreaterThan(40);

      const palmBox = new THREE.Box3().setFromObject(palmGroup);
      // Root base extends to Y = -0.25m below pivot Y = 0.0m, while crown reaches high above ground (> 5.5m)
      expect(palmBox.min.y).toBeCloseTo(-0.25, 2);
      expect(palmBox.max.y).toBeGreaterThan(5.5);

      const palmCanopy = palmGroup.getObjectByName('CoconutPalmCanopy') as THREE.Mesh;
      expect(palmCanopy).toBeDefined();
      const palmCanopyBox = new THREE.Box3().setFromObject(palmCanopy);
      // Canopy fronds are high in the air, never sunken into the ground
      expect(palmCanopyBox.min.y).toBeGreaterThan(3.5);
      // Trunk leans toward +Z local
      expect(palmCanopyBox.max.z).toBeGreaterThan(1.5);

      // Highland Pine check
      const pineItem: LandscapeItem = {
        id: 'test_highland_pine',
        type: 'tree_highland_pine',
        position: new THREE.Vector3(0, 0, 0),
        rotationY: 0,
      };
      const pineGroup = AestheticLandscapeBuilder.buildMesh(pineItem, matLib);
      expect(pineGroup).toBeInstanceOf(THREE.Group);
      expect(pineGroup.children.length).toBe(2);

      let pineVertices = 0;
      pineGroup.traverse((obj) => {
        if ((obj as THREE.Mesh).isMesh) {
          const m = obj as THREE.Mesh;
          const mat = m.material as THREE.MeshStandardMaterial;
          expect(mat.roughness).toBeCloseTo(0.88, 2);
          const pos = m.geometry.getAttribute('position');
          expect(pos).toBeDefined();
          pineVertices += pos.count;
          for (let i = 0; i < pos.count; i++) {
            expect(Number.isNaN(pos.getX(i))).toBe(false);
            expect(Number.isNaN(pos.getY(i))).toBe(false);
            expect(Number.isNaN(pos.getZ(i))).toBe(false);
          }
        }
      });
      expect(pineVertices).toBeGreaterThan(30);

      const pineBox = new THREE.Box3().setFromObject(pineGroup);
      // Root base extends to Y = -0.35m for 30-degree mountain slopes, canopy top at ~8.5m
      expect(pineBox.min.y).toBeCloseTo(-0.35, 2);
      expect(pineBox.max.y).toBeCloseTo(8.5, 1);

      const pineCanopy = pineGroup.getObjectByName('HighlandPineCanopy') as THREE.Mesh;
      expect(pineCanopy).toBeDefined();
      const pineCanopyBox = new THREE.Box3().setFromObject(pineCanopy);
      expect(pineCanopyBox.min.y).toBeCloseTo(1.8, 1);
      expect(pineCanopyBox.max.y).toBeCloseTo(8.5, 1);
    });
  });

  describe('Tahap 2: Mesin Penanaman Vegetasi Bioma Otomatis (Auto-Biome Flora Spawner)', () => {
    it('2.1: populateBiomeFloraInRegion menanam tree_coconut_palm di zona pantai (0.25m - 1.65m) condong ke arah air dan tree_highland_pine di lereng gunung (14.0m - 42.0m)', () => {
      const terrain = new Terrain(scene, 400, 128);
      const landscapeManager = new LandscapeManager(scene);
      const roadManager = new RoadManager(scene);
      const buildingManager = new BuildingManager(scene);

      // Sculpt synthetic multi-biome terrain:
      // - z > 60: sea water (y = -1.5m)
      // - 42 <= z <= 60: coastal sandy beach sloping down toward +Z sea (0.25m <= y <= 1.60m, gradZ < 0 -> leans toward +Z)
      // - -30 <= z < 42: lowland plain (y = 3.5m) with an arterial road along z = 0
      // - z < -30: mountain slope rising from 14.5m to 35.0m (slope ~ 14 deg)
      const pos = terrain.mesh.geometry.attributes.position;
      for (let i = 0; i < pos.count; i++) {
        const vz = pos.getZ(i);
        if (vz > 60) {
          pos.setY(i, -1.5);
        } else if (vz >= 42) {
          // At vz = 60 -> y = 0.25; at vz = 42 -> y = 1.60
          const t = (60 - vz) / 18;
          pos.setY(i, 0.25 + t * 1.35);
        } else if (vz >= -30) {
          pos.setY(i, 3.5);
        } else {
          // Mountain slope: rises 0.25m per meter North (slope = atan(0.25) = 14.03 deg, in [6, 33] deg)
          const distNorth = -30 - vz;
          pos.setY(i, Math.min(40.0, 14.2 + distNorth * 0.25));
        }
      }
      pos.needsUpdate = true;
      terrain.mesh.geometry.computeVertexNormals();
      terrain.updateTerrainBiomeColors();

      // Add a North-South collector road along x = 0 cutting across mountain, lowland, and beach
      roadManager.addRoad(new THREE.Vector3(0, 0, -180), new THREE.Vector3(0, 0, 80), 'collector');

      const result = landscapeManager.populateBiomeFloraInRegion(terrain, roadManager, buildingManager);
      expect(result.coconutPalmsPlanted).toBeGreaterThan(0);
      expect(result.highlandPinesPlanted).toBeGreaterThan(0);

      const items = Array.from(landscapeManager.items.values());
      const palms = items.filter((it) => it.type === 'tree_coconut_palm');
      const pines = items.filter((it) => it.type === 'tree_highland_pine');

      expect(palms.length).toBeGreaterThan(0);
      expect(pines.length).toBeGreaterThan(0);

      // Verify every coconut palm is within beach elevation [0.25m, 1.65m] and leans toward +Z water (rotationY ~ 0)
      for (const palm of palms) {
        const y = terrain.getHeightAt(palm.position.x, palm.position.z);
        expect(y).toBeGreaterThanOrEqual(0.25);
        expect(y).toBeLessThanOrEqual(1.65);
        // Since ground slopes down toward +Z (gradZ < 0, -gradZ > 0), atan2(-gradX, -gradZ) is near 0
        expect(Math.cos(palm.rotationY ?? 0)).toBeGreaterThan(0.7);
      }

      // Verify every highland pine is within mountain elevation (14.0m, 42.0m]
      for (const pine of pines) {
        const y = terrain.getHeightAt(pine.position.x, pine.position.z);
        expect(y).toBeGreaterThan(14.0);
        expect(y).toBeLessThanOrEqual(42.0);
      }

      // Verify Strict Exclusion Mask: ZERO trees planted in water (y < 0.25m) or on the road corridor (x = 0, z in [-180, 80])
      for (const item of items) {
        const y = terrain.getHeightAt(item.position.x, item.position.z);
        expect(y).toBeGreaterThanOrEqual(0.25);
        if (item.position.z >= -180 && item.position.z <= 80) {
          expect(Math.abs(item.position.x)).toBeGreaterThanOrEqual(6.2);
        }
      }
    });
  });

  describe('Tahap 3 & 4: Geografi Multi-Bioma, Danau Berair, & Perluas Peta Live (expandMapBounds)', () => {
    it('3.1: updateTerrainBiomeColors mewarnai vertex dasar laut, pantai pasir, dataran hijau, tebing batu, dan puncak granit', () => {
      const terrain = new Terrain(scene, 400, 64);
      expect(terrain.material.vertexColors).toBe(true);
      expect(terrain.material.roughness).toBeCloseTo(0.92, 2);

      terrain.applyGeographicPresetInGame('mountain_valley', { preserveBuiltAreas: false });
      const colorAttr = terrain.mesh.geometry.getAttribute('color') as THREE.BufferAttribute;
      expect(colorAttr).toBeDefined();
      expect(colorAttr.count).toBe(terrain.mesh.geometry.getAttribute('position').count);

      // Verify caldera_lake preset creates LakeWaterMesh and preserves built areas
      const riverManager = new RiverManager(scene, terrain);
      const bldManager = new BuildingManager(scene);
      bldManager.terrain = terrain;
      bldManager.addBuilding({
        id: 'protected_bld',
        presetKey: 'house_36',
        name: 'Rumah Lindung',
        category: 'residential',
        position: new THREE.Vector3(0, 3.0, 0),
        rotationY: 0,
        width: 10,
        length: 10,
        floorCount: 1,
        floorHeight: 3.2,
        roofType: 'gable',
        roofOverhang: 1.0,
        wallMaterial: 'brick',
        wallColor: '#ffffff',
        roofMaterial: 'clay_tile',
      });

      terrain.applyGeographicPresetInGame('caldera_lake', {
        preserveBuiltAreas: true,
        buildingManager: bldManager,
        riverManager,
      });
      expect(terrain.lakeBasins.length).toBeGreaterThan(0);
      expect(terrain.lakeWaterGroup.getObjectByName('LakeWaterMesh')).toBeDefined();
      expect(terrain.getHeightAt(0, 0)).toBeCloseTo(3.0, 1);
    });

    it('4.1: expandMapBounds memperluas peta (400m -> 600m -> 800m) tanpa mengubah ketinggian titik tengah (0, 0) dan otomatis memicu pengisian bioma pada sabuk baru', () => {
      const terrain = new Terrain(scene, 400, 64);
      const gridSystem = new GridSystem(scene, 400, 1);
      const landscapeManager = new LandscapeManager(scene);
      const roadManager = new RoadManager(scene);
      const buildingManager = new BuildingManager(scene);

      // Set a distinct elevation at center (0, 0) and inner point (40, -40)
      terrain.modifyElevation(0, 0, 35, 4.2, 'raise');
      const centerHeightBefore = terrain.getHeightAt(0, 0);
      const sampleInnerBefore = terrain.getHeightAt(25, -25);
      expect(centerHeightBefore).toBeGreaterThan(3.5);

      const initialFloraCount = landscapeManager.items.size;
      expect(initialFloraCount).toBe(0);

      // Expand map from 400m -> 600m
      const res600 = terrain.expandMapBounds(600, {
        landscapeManager,
        roadManager,
        buildingManager,
      });
      gridSystem.resize(600);

      expect(terrain.size).toBe(600);
      expect(gridSystem.size).toBe(600);
      // Center height at (0, 0) and inner region must remain unchanged
      expect(terrain.getHeightAt(0, 0)).toBeCloseTo(centerHeightBefore, 3);
      expect(res600.preservedCenterHeight).toBeCloseTo(centerHeightBefore, 3);
      expect(terrain.getHeightAt(25, -25)).toBeCloseTo(sampleInnerBefore, 2);

      // Outer belt must automatically be populated with biome flora (coconut palms & highland pines)
      expect(res600.plantedInNewBelt).toBeGreaterThan(0);
      expect(landscapeManager.items.size).toBeGreaterThan(0);

      const hasOuterBeltFlora = Array.from(landscapeManager.items.values()).some(
        (item) => Math.abs(item.position.x) > 200 || Math.abs(item.position.z) > 200
      );
      expect(hasOuterBeltFlora).toBe(true);

      // Expand further from 600m -> 800m
      const res800 = terrain.expandMapBounds(800, {
        landscapeManager,
        roadManager,
        buildingManager,
      });
      expect(terrain.size).toBe(800);
      expect(terrain.getHeightAt(0, 0)).toBeCloseTo(centerHeightBefore, 3);
      expect(res800.plantedInNewBelt).toBeGreaterThan(0);
    });
  });

  describe('Tahap 5: Enam Suasana Atmosfer Baru & Panel Kontrol Tanah dan Air', () => {
    it('5.1: LightingSystem mendukung 6 prasetel suasana geografis termasuk highland_mist dengan THREE.FogExp2 dan monsoon_rain', () => {
      const lighting = new LightingSystem(scene);
      const presets: GeographicAtmospherePreset[] = [
        'tropical_sunny',
        'coastal_breeze',
        'highland_mist',
        'archipelago_sunset',
        'caldera_serenity',
        'monsoon_rain',
      ];

      for (const p of presets) {
        const cfg = lighting.applyAtmospherePreset(p);
        expect(cfg.id).toBe(p);
        expect(lighting.activeAtmospherePreset).toBe(p);
        expect(scene.fog).toBeInstanceOf(THREE.FogExp2);
      }

      lighting.applyAtmospherePreset('highland_mist');
      expect((scene.fog as THREE.FogExp2).density).toBeGreaterThan(0.0015);

      lighting.dispose();
    });

    it('5.2: Sub-Toolbar Tanah dan Air & TerraformTool menyediakan 9 kuas geografi, 6 bentuk geografi, 6 suasana, dan ekspansi peta 400m..1200m', () => {
      expect(TERRAFORM_BRUSH_MODES.map((m) => m.id)).toEqual([
        'mountain_ridge',
        'lake_basin',
        'beach_coast',
        'island_raise',
        'raise',
        'lower',
        'flatten',
        'smooth',
        'river',
      ]);
      expect(GEOGRAPHIC_PRESET_BUTTONS.map((g) => g.id)).toEqual([
        'mainland',
        'coastal_beach',
        'island',
        'archipelago',
        'mountain_valley',
        'caldera_lake',
      ]);
      expect(ATMOSPHERE_PRESET_BUTTONS.map((a) => a.id)).toEqual([
        'tropical_sunny',
        'coastal_breeze',
        'highland_mist',
        'caldera_serenity',
        'archipelago_sunset',
        'monsoon_rain',
      ]);
      expect(MAP_EXPANSION_SIZES).toEqual([400, 600, 800, 1000, 1200]);

      // Test TerraformTool pointerUp auto-biome flora trigger on mountain_ridge brush
      const terrain = new Terrain(scene, 400, 64);
      const landscapeManager = new LandscapeManager(scene);
      const roadManager = new RoadManager(scene);
      const buildingManager = new BuildingManager(scene);
      const commandManager = new CommandManager();

      const mockEngine: any = {
        terrain,
        landscapeManager,
        roadManager,
        buildingManager,
        commandManager,
      };
      const tool = new TerraformTool(mockEngine, { isHoveringGround: true, groundPoint: new THREE.Vector3() } as any, scene);
      tool.setMode('mountain_ridge');
      tool.setRadius(28);
      tool.setStrength(5.0);
      tool.handlePointerDown(new THREE.Vector3(0, 0, 0));
      tool.handlePointerUp();

      expect(terrain.getHeightAt(0, 0)).toBeGreaterThan(14.0);
      expect(landscapeManager.items.size).toBeGreaterThan(0);
      tool.dispose();
    });

    it('5.3: Edge cases — tebing curam (slope > 34 deg), bounds terbalik/kosong, expandMapBounds ukuran lebih kecil, dan roundtrip CitySerializer mapSize', () => {
      const terrain = new Terrain(scene, 400, 64);
      const landscapeManager = new LandscapeManager(scene);

      // 1. Degenerate / inverted bounds returns 0 cleanly
      const emptyRes = landscapeManager.populateBiomeFloraInRegion(terrain, null, null, {
        minX: 50,
        maxX: -50,
        minZ: 50,
        maxZ: -50,
      });
      expect(emptyRes.totalPlanted).toBe(0);

      // 2. Steep cliff > 34 deg (e.g. 42 deg slope: tan(42 deg) ~ 0.90) plants 0 trees
      const pos = terrain.mesh.geometry.attributes.position;
      for (let i = 0; i < pos.count; i++) {
        const vx = pos.getX(i);
        pos.setY(i, 20.0 + vx * 0.95);
      }
      pos.needsUpdate = true;
      terrain.mesh.geometry.computeVertexNormals();

      const cliffRes = landscapeManager.populateBiomeFloraInRegion(terrain, null, null, {
        minX: -10,
        maxX: 10,
        minZ: -20,
        maxZ: 20,
      });
      expect(cliffRes.totalPlanted).toBe(0);

      // 3. expandMapBounds with smaller size (200 < 400) is a safe no-op
      const centerBefore = terrain.getHeightAt(0, 0);
      const noopRes = terrain.expandMapBounds(200);
      expect(noopRes.newSize).toBe(400);
      expect(terrain.size).toBe(400);
      expect(terrain.getHeightAt(0, 0)).toBeCloseTo(centerBefore, 4);

      // 4. CitySerializer roundtrip preserves expanded mapSize (800m), geographicPreset, and lakeBasins
      terrain.expandMapBounds(800);
      terrain.activeGeographicPreset = 'archipelago';
      terrain.addOrUpdateLakeWaterMesh(25, -20, 18, 4.5);
      const gridSystem = new GridSystem(scene, 400, 1);
      const mockEngine: any = {
        terrain,
        gridSystem,
        cameraController: { setWorldBounds: () => {} },
        roadManager: new RoadManager(scene),
        buildingManager: new BuildingManager(scene),
        lotManager: { lots: new Map(), evaluateAllLots: () => {} },
        landscapeManager,
        riverManager: new RiverManager(scene, terrain),
        lightingSystem: { currentHour: 10.5, currentDayOfYear: 172 },
        weatherSystem: { currentWeather: 'clear' },
        setTimeOfDay: () => {},
        setWeather: () => {},
      };

      const saved = CitySerializer.serialize(mockEngine, 'Expanded Archipelago City');
      expect(saved.mapSize).toBe(800);
      expect(saved.terrain?.lakeBasins?.length).toBe(1);

      // Reset terrain back to 400 and deserialize
      terrain.clearLakeBasins();
      terrain.resize(400);
      expect(terrain.size).toBe(400);
      expect(terrain.lakeBasins.length).toBe(0);
      const restored = CitySerializer.deserialize(mockEngine, saved);
      expect(restored.success).toBe(true);
      expect(terrain.size).toBe(800);
      expect(gridSystem.size).toBe(800);
      expect(terrain.activeGeographicPreset).toBe('archipelago');
      expect(terrain.lakeBasins.length).toBe(1);
      expect(terrain.lakeBasins[0].radius).toBeCloseTo(18, 1);
    });

    it('5.4: Regression Guard — daratan rata tanpa air tetap hijau (bukan pasir pantai), tidak membanjiri kelapa, dan mengecualikan kavling terbangun', () => {
      const terrain = new Terrain(scene, 400, 64);
      const landscapeManager = new LandscapeManager(scene);
      const buildingManager = new BuildingManager(scene);
      const lotManager = new LotManager(scene, buildingManager);
      terrain.setDependencies({ lotManager, landscapeManager, buildingManager });

      // 1. Flat mainland (y = 0.30m everywhere, zero sea/lake water) stays green (G > R) and spawns 0 coconut palms
      const pos = terrain.mesh.geometry.attributes.position;
      for (let i = 0; i < pos.count; i++) {
        pos.setY(i, 0.30);
      }
      pos.needsUpdate = true;
      terrain.mesh.geometry.computeVertexNormals();
      terrain.updateTerrainBiomeColors();

      const colAttr = terrain.mesh.geometry.getAttribute('color') as THREE.BufferAttribute;
      expect(colAttr.getY(0)).toBeGreaterThan(colAttr.getX(0)); // Green > Red on dry mainland

      const dryRes = landscapeManager.populateBiomeFloraInRegion(terrain, null, null, {
        minX: -60,
        maxX: 60,
        minZ: -60,
        maxZ: 60,
      });
      expect(dryRes.coconutPalmsPlanted).toBe(0);

      // 2. Zoned lot parcel exclusion on coastal beach
      for (let i = 0; i < pos.count; i++) {
        const vz = pos.getZ(i);
        if (vz > 30) pos.setY(i, -1.2);
        else if (vz >= 12) pos.setY(i, 0.30 + ((30 - vz) / 18) * 1.25);
        else pos.setY(i, 2.5);
      }
      pos.needsUpdate = true;
      terrain.mesh.geometry.computeVertexNormals();
      terrain.updateTerrainBiomeColors();

      lotManager.createLot(new THREE.Vector3(0, 0.8, 20), 24, 18, 'residential');

      const coastRes = landscapeManager.populateBiomeFloraInRegion(terrain, null, null, {
        minX: -60,
        maxX: 60,
        minZ: 10,
        maxZ: 32,
      });
      expect(coastRes.coconutPalmsPlanted).toBeGreaterThan(0);

      for (const item of landscapeManager.items.values()) {
        const insideLot = Math.abs(item.position.x) <= 12 && Math.abs(item.position.z - 20) <= 9;
        expect(insideLot).toBe(false);
      }
    });
  });
});
