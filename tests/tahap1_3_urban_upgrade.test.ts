import { describe, it, expect, beforeEach } from 'vitest';
import * as THREE from 'three';
import { MaterialLibrary } from '../src/materials/MaterialLibrary';
import { AestheticLandscapeBuilder } from '../src/world/AestheticLandscapeBuilder';
import { LandscapeManager, LandscapeItem, LandscapeType } from '../src/world/LandscapeManager';
import { Terrain } from '../src/world/Terrain';
import { RoadManager } from '../src/roads/RoadManager';
import { RoadPropPlacer } from '../src/roads/RoadPropPlacer';
import { LightingSystem } from '../src/core/engine/LightingSystem';
import { BuildingManager } from '../src/buildings/BuildingManager';
import { LotManager } from '../src/zones/LotManager';
import { AutoZoningService } from '../src/zones/AutoZoningService';
import { CommandManager } from '../src/core/commands/CommandManager';
import { AddBuildingCommand } from '../src/core/commands/CityCommands';
import { PolygonMath } from '../src/core/math/PolygonMath';
import { CitySerializer } from '../src/io/CitySerializer';
import { createMalioboroMapData } from '../src/world/MalioboroPreset';
import { TectonicComponents } from '../src/buildings/TectonicComponents';
import { ZoneTool } from '../src/tools/ZoneTool';
import {
  DistrictTopology,
  LotDensityMode,
  ParkingPolicyMode,
} from '../src/zones/ZoneTypes';

describe('Arscity Urban Upgrade: Tahap 1 (Pohon), Tahap 2 (Lampu & Malam), & Tahap 3 (Parametric District)', () => {
  let scene: THREE.Scene;
  let matLib: MaterialLibrary;

  beforeEach(() => {
    scene = new THREE.Scene();
    matLib = MaterialLibrary.getInstance();
    matLib.reset();
    matLib.setNightGlow(0);
  });

  // =========================================================================
  // TAHAP 1: Pohon Y=0, Zero geometry.center(), & resnapAllPropsToTerrain
  // =========================================================================
  describe('Tahap 1: Tree Root Local Y = 0 & Post-Grading Elevation Sync', () => {
    const ALL_TREE_AND_FLORA_TYPES: LandscapeType[] = [
      'tree_tabebuya',
      'tree_tabebuia',
      'tree_tabebuya_pink',
      'tree_tabebuya_gold',
      'tree_flamboyan',
      'tree_frangipani',
      'tree_banyan',
      'tree_banyan_kurung',
      'tree_asam_jawa',
      'tree_rain',
      'tree_palm',
      'tree_pine',
      'bush_tropical',
      'flora_bougainvillea_arch',
      'flora_yellow_bamboo',
      'flora_lotus_water',
    ];

    it('seluruh geometri pohon & flora AestheticLandscapeBuilder memiliki boundingBox.min.y >= -0.02 dan bebas dari sunken canopy', () => {
      for (const type of ALL_TREE_AND_FLORA_TYPES) {
        const item: LandscapeItem = {
          id: `check_${type}`,
          type,
          position: new THREE.Vector3(0, 0, 0),
          rotationY: 0,
        };
        const group = AestheticLandscapeBuilder.buildMesh(item, matLib);
        const box = new THREE.Box3().setFromObject(group);

        expect(box.isEmpty()).toBe(false);
        expect(box.min.y).toBeGreaterThanOrEqual(-0.02);

        // Tall tree species must keep canopy/crown well above root base
        if (type.startsWith('tree_')) {
          expect(box.max.y).toBeGreaterThanOrEqual(2.4);
        }
      }
    });

    it('shade_tree, tree, dan shrub di LandscapeManager serta pohon pinggir jalan di RoadPropPlacer memiliki min.y >= -0.02', () => {
      const lm = new LandscapeManager(scene);
      for (const type of ['shade_tree', 'tree', 'shrub'] as LandscapeType[]) {
        const item = lm.createItem(type, new THREE.Vector3(0, 0, 0));
        const grp = lm.getItemMesh(item.id)!;
        const box = new THREE.Box3().setFromObject(grp);
        expect(box.min.y).toBeGreaterThanOrEqual(-0.02);
      }

      const roadTree = RoadPropPlacer.createShadeTree(new THREE.Vector3(0, 0, 0), 1.0);
      const roadTreeBox = new THREE.Box3().setFromObject(roadTree);
      expect(roadTreeBox.min.y).toBeGreaterThanOrEqual(-0.02);
      expect(roadTreeBox.max.y).toBeGreaterThan(4.5);

      lm.dispose();
    });

    it('resnapAllPropsToTerrain mengangkat pohon sesuai kontur terrain terbaru & mendorong pohon yang menabrak aspal ke trotoar (halfRoadWidth + 1.2m)', () => {
      const terrain = new Terrain(scene, 400, 64);
      const roadManager = new RoadManager(scene);
      roadManager.terrain = terrain;
      const lm = new LandscapeManager(scene);
      roadManager.setDependencies(lm);

      // 1. Build East-West collector road along z = 0 (width: 16m -> halfRoadWidth = 8.0m, curbHeight = 0.2m)
      const road = roadManager.addRoad(new THREE.Vector3(-80, 0, 0), new THREE.Vector3(80, 0, 0), 'collector');
      expect(road).toBeDefined();

      // 2. Sculpt a hill at (40, 40) after landscape items were initially placed at Y = 0
      const treeOnHill = lm.addItem(
        {
          id: 'hill_tree_1',
          type: 'tree_tabebuya_pink',
          position: new THREE.Vector3(40, 0, 40),
          radius: 3.0,
        },
        { skipAnimation: true }
      );
      // 3. Place a tree illegally directly on road asphalt (dist = 2.0 < halfRoadWidth 8.0 - 0.3)
      const treeOnAsphalt = lm.addItem(
        {
          id: 'asphalt_tree_1',
          type: 'tree_asam_jawa',
          position: new THREE.Vector3(0, 0, 2.0),
          radius: 3.4,
        },
        { skipAnimation: true }
      );

      // Elevate hill at (40, 40) to ~4.5m height
      terrain.modifyElevation(40, 40, 18, 4.5, 'raise');
      const expectedHillY = terrain.getHeightAt(40, 40);
      expect(expectedHillY).toBeGreaterThan(1.5);

      const syncStats = lm.resnapAllPropsToTerrain(terrain, roadManager);
      expect(syncStats.resnappedCount).toBeGreaterThanOrEqual(2);
      expect(syncStats.relocatedCount).toBeGreaterThanOrEqual(1);

      // Hill tree synced to exact elevated ground
      expect(treeOnHill.position.y).toBeCloseTo(expectedHillY, 3);
      expect(lm.getItemMesh('hill_tree_1')!.position.y).toBeCloseTo(expectedHillY, 3);

      // Asphalt tree evicted outward onto sidewalk verge: halfRoadWidth (8.0) + 1.2 = 9.2m at sidewalk height
      expect(Math.abs(treeOnAsphalt.position.z)).toBeCloseTo(9.2, 1);
      const roadY = terrain.getHeightAt(0, 0);
      expect(treeOnAsphalt.position.y).toBeGreaterThanOrEqual(roadY + 0.19);

      lm.dispose();
      roadManager.dispose();
    });

    it('CitySerializer.deserialize otomatis mensinkronkan seluruh pohon Malioboro ke elevasi terrain saat hill grading aktif', () => {
      const terrain = new Terrain(scene, 600, 64);
      terrain.generateHillsWithHeight(8);
      const roadManager = new RoadManager(scene);
      roadManager.terrain = terrain;
      const buildingManager = new BuildingManager(scene);
      const lotManager = new LotManager(scene, buildingManager);
      lotManager.terrain = terrain;
      lotManager.roadManager = roadManager;
      const lm = new LandscapeManager(scene);
      roadManager.setDependencies(lm, lotManager, buildingManager);

      const mockEngine: any = {
        scene,
        terrain,
        roadManager,
        buildingManager,
        lotManager,
        landscapeManager: lm,
        riverManager: null,
        setTimeOfDay: () => {},
        setWeather: () => {},
      };

      const malioboro = createMalioboroMapData();
      const res = CitySerializer.deserialize(mockEngine, malioboro);
      expect(res.success).toBe(true);

      // Check Malioboro trees match terrain/sidewalk elevation instead of buried at Y=0
      for (const item of lm.items.values()) {
        if (item.type.startsWith('tree_') || item.type === 'shade_tree') {
          const groundY = terrain.getHeightAt(item.position.x, item.position.z);
          expect(item.position.y).toBeGreaterThanOrEqual(groundY - 0.05);
          expect(roadManager.isPointOnRoadAsphalt(item.position.x, item.position.z, 0.0)).toBe(false);
        }
      }

      lm.dispose();
      buildingManager.dispose();
      lotManager.dispose();
      roadManager.dispose();
    });
  });

  // =========================================================================
  // TAHAP 2: Zero ConeGeometry, Pooled 16 PointLights, Realistic Windows
  // =========================================================================
  describe('Tahap 2: Realistic Streetlights, 16-PointLight Pool & Night Window Palette', () => {
    it('RoadPropPlacer tidak membuat mesh ConeGeometry lampu jalan dan memakai lensa LED datar + halo 0.55m', () => {
      const roadManager = new RoadManager(scene);
      roadManager.addRoad(new THREE.Vector3(-40, 0, 0), new THREE.Vector3(40, 0, 0), 'collector');

      let coneMeshCount = 0;
      let haloCount = 0;
      let bulbCount = 0;
      let poolCount = 0;

      roadManager.masterGroup.traverse((obj) => {
        if (obj.name === 'StreetLightGlowCones') coneMeshCount++;
        if (obj.name === 'StreetLightHalos') haloCount++;
        if (obj.name === 'StreetLightBulbs' || obj.name === 'StreetLightBulb') bulbCount++;
        if (obj.name === 'StreetLightGroundPools') poolCount++;
        if ((obj as THREE.Mesh).isMesh) {
          const geoType = (obj as THREE.Mesh).geometry?.type;
          expect(geoType).not.toBe('ConeGeometry');
        }
      });

      expect(coneMeshCount).toBe(0);
      expect(haloCount).toBeGreaterThan(0);
      expect(bulbCount).toBeGreaterThan(0);
      expect(poolCount).toBeGreaterThan(0);

      roadManager.dispose();
    });

    it('LightingSystem mengelola pool 16 PointLight nyata (0xFFD699, 2.4, 22, 1.6, castShadow=false) aktif saat malam di sekitar kamera & padam saat siang', () => {
      const lighting = new LightingSystem(scene);
      const roadManager = new RoadManager(scene);
      lighting.setRoadManager(roadManager);

      // Build long collector avenue generating > 16 streetlights
      roadManager.addRoad(new THREE.Vector3(-180, 0, 0), new THREE.Vector3(180, 0, 0), 'arterial');

      expect(lighting.streetPointLights.length).toBe(16);
      for (const pl of lighting.streetPointLights) {
        expect(pl.castShadow).toBe(false);
        expect(pl.color.getHex()).toBe(0xffd699);
        expect(pl.distance).toBe(22.0);
        expect(pl.decay).toBe(1.6);
      }

      // Daytime clear -> all 16 point lights off
      lighting.setTime(12.0);
      lighting.setWeatherOvercast(false);
      lighting.updateStreetPointLights(new THREE.Vector3(0, 5, 0), roadManager, true);
      for (const pl of lighting.streetPointLights) {
        expect(pl.visible).toBe(false);
        expect(pl.intensity).toBe(0);
      }

      // Nighttime (21:00 WIB) -> all 16 pooled PointLights attach near camera position
      lighting.setTime(21.0);
      const camPos = new THREE.Vector3(60, 4, 8);
      const attached = lighting.updateStreetPointLights(camPos, roadManager, true);
      expect(attached).toBe(16);

      for (const pl of lighting.streetPointLights) {
        expect(pl.visible).toBe(true);
        expect(pl.intensity).toBeCloseTo(2.4, 2);
        // Should sit around luminaire height (~poleTopY - 0.2m = 5.04m) near camera X=60
        expect(pl.position.y).toBeGreaterThan(4.5);
        expect(Math.abs(pl.position.x - camPos.x)).toBeLessThan(130);
      }

      // Overcast daytime -> PointLights switch back on
      lighting.setTime(12.0);
      lighting.setWeatherOvercast(true);
      const overcastAttached = lighting.updateStreetPointLights(camPos, roadManager, true);
      expect(overcastAttached).toBe(16);
      expect(lighting.streetPointLights[0].visible).toBe(true);
      expect(lighting.streetPointLights[0].intensity).toBeGreaterThan(2.0);

      lighting.dispose();
      expect(lighting.streetPointLights.length).toBe(0);
      roadManager.dispose();
    });

    it('MaterialLibrary memancarkan cahaya hanya pada kaca (50% #FFD28E@0.65, 25% #FFE8B8@0.45, 25% gelap), sedangkan kusen/kolom/dinding memiliki emissive = 0', () => {
      matLib.setNightGlow(1.0);

      const glassLit = matLib.getMaterial('glass_lit') as THREE.MeshPhysicalMaterial;
      const glassSoft = matLib.getMaterial('glass_lit_soft') as THREE.MeshPhysicalMaterial;
      const glassDark = matLib.getMaterial('glass_dark') as THREE.MeshPhysicalMaterial;

      expect(glassLit.emissive.getHex()).toBe(0xffd28e);
      expect(glassLit.emissiveIntensity).toBeCloseTo(0.65, 2);
      expect(glassSoft.emissive.getHex()).toBe(0xffe8b8);
      expect(glassSoft.emissiveIntensity).toBeCloseTo(0.45, 2);
      expect(glassDark.emissive.getHex()).toBe(0x000000);
      expect(glassDark.emissiveIntensity).toBe(0);

      // Structural frames, mullions, columns, concrete & plaster walls must stay strictly non-emissive
      for (const key of ['frame', 'dark_aluminum', 'mullion', 'concrete', 'concrete_board', 'plaster', 'floor_belt', 'stone_plinth']) {
        const m = matLib.getMaterial(key) as THREE.MeshStandardMaterial;
        expect(m.emissive.getHex()).toBe(0x000000);
        expect(m.emissiveIntensity).toBe(0);
      }

      // TectonicComponents mullion wall & canopy must leave mullion frames non-emissive
      const wall = TectonicComponents.buildMullionCurtainWall(12, 3.2, 4, 2, 0.14);
      wall.traverse((child) => {
        if ((child as THREE.Mesh).isMesh && !child.userData.isWindowGlass) {
          const mat = (child as THREE.Mesh).material as THREE.MeshStandardMaterial;
          expect(mat.emissive.getHex()).toBe(0x000000);
          expect(mat.emissiveIntensity).toBe(0);
        }
      });
    });
  });

  // =========================================================================
  // TAHAP 3: Parametric District & Subdivision Engine (Dept. of Planning)
  // =========================================================================
  describe('Tahap 3: Parametric District & Subdivision Zoning Combinations', () => {
    const createTestEngine = () => {
      const terrain = new Terrain(scene, 600, 64);
      const roadManager = new RoadManager(scene);
      roadManager.terrain = terrain;
      const buildingManager = new BuildingManager(scene);
      buildingManager.terrain = terrain;
      buildingManager.roadManager = roadManager;
      const lotManager = new LotManager(scene, buildingManager);
      lotManager.terrain = terrain;
      lotManager.roadManager = roadManager;
      const lm = new LandscapeManager(scene);
      const commandManager = new CommandManager();
      roadManager.setDependencies(lm, lotManager, buildingManager);

      const engine: any = {
        scene,
        terrain,
        roadManager,
        buildingManager,
        lotManager,
        landscapeManager: lm,
        commandManager,
      };
      return { engine, terrain, roadManager, buildingManager, lotManager, lm };
    };

    const districtPoly = [
      { x: -60, y: -50 },
      { x: 60, y: -50 },
      { x: 60, y: 50 },
      { x: -60, y: 50 },
    ];

    it('berhasil membagi blok untuk pola jalan curvy, cul_de_sac, dan superblock dengan pagar & rumput kontur', () => {
      const topologies: DistrictTopology[] = ['curvy', 'cul_de_sac', 'superblock'];

      for (const topo of topologies) {
        const { engine, roadManager, buildingManager, lotManager, lm } = createTestEngine();

        const res = AutoZoningService.subdivideAndDevelopDistrict(
          engine,
          districtPoly,
          'residential',
          {
            topology: topo,
            lotDensity: 'roomy',
            parkingPolicy: 'standard',
            blockSize: 'auto',
          },
          { skipAnimation: true }
        );

        expect(res.createdRoads.length).toBeGreaterThan(0);
        expect(res.createdLots.length).toBeGreaterThan(0);
        expect(res.createdBuildings.length).toBeGreaterThan(0);
        expect(res.createdLandscape.length).toBeGreaterThan(0);

        // Verify parcels include neat perimeter fences + thin grass turf meshes
        let hasFenceMesh = false;
        let hasGrassTurf = false;
        for (const lot of res.createdLots) {
          if (lot.zone === 'parking_lot') continue;
          const lotGrp = (lotManager as any).lotMeshGroups.get(lot.id) as THREE.Group;
          expect(lotGrp).toBeDefined();
          lotGrp.traverse((c) => {
            if (c.name === 'LotPerimeterFence') hasFenceMesh = true;
            if (c.name === 'LotGrassYardTurf') hasGrassTurf = true;
          });
        }
        expect(hasFenceMesh).toBe(true);
        expect(hasGrassTurf).toBe(true);

        // Superblock must create pedestrian park paths + central park trees/gazebo
        if (topo === 'superblock') {
          expect(res.createdRoads.some((r) => r.type === 'pedestrian')).toBe(true);
          expect(res.createdLandscape.some((l) => l.type === 'pavilion_garden_gazebo')).toBe(true);
        }

        // Verify curvy edges actually curve (control points offset)
        if (topo === 'curvy') {
          const hasBezierCurve = res.createdRoads.some((r) => r.controlPoints.length >= 4);
          expect(hasBezierCurve).toBe(true);
        }

        lm.dispose();
        buildingManager.dispose();
        lotManager.dispose();
        roadManager.dispose();
      }
    });

    it('menghormati kepadatan kavling compact (7-9m), roomy (12-15m), dan spacious (18-24m)', () => {
      const expectations: Array<{ density: LotDensityMode; minW: number; maxW: number }> = [
        { density: 'compact', minW: 7, maxW: 9 },
        { density: 'roomy', minW: 12, maxW: 15 },
        { density: 'spacious', minW: 18, maxW: 24 },
      ];

      let prevCount = Infinity;
      for (const spec of expectations) {
        const { engine, roadManager, buildingManager, lotManager, lm } = createTestEngine();

        const res = AutoZoningService.subdivideAndDevelopDistrict(
          engine,
          districtPoly,
          'residential',
          {
            topology: 'grid',
            lotDensity: spec.density,
            parkingPolicy: 'standard',
            blockSize: 'auto',
          },
          { skipAnimation: true }
        );

        expect(res.createdLots.length).toBeGreaterThan(0);
        for (const lot of res.createdLots) {
          expect(lot.width).toBeGreaterThanOrEqual(spec.minW);
          expect(lot.width).toBeLessThanOrEqual(spec.maxW);
        }
        // Coarser densities should yield strictly fewer lots than denser tiers over identical area
        expect(res.createdLots.length).toBeLessThanOrEqual(prevCount);
        prevCount = res.createdLots.length;

        lm.dispose();
        buildingManager.dispose();
        lotManager.dispose();
        roadManager.dispose();
      }
    });

    it('menghormati kebijakan parkir none (taman murni + pohon), standard (carport), dan generous (kantong parkir bersama)', () => {
      const policies: ParkingPolicyMode[] = ['none', 'standard', 'generous'];
      const results: Record<ParkingPolicyMode, ReturnType<typeof AutoZoningService.subdivideAndDevelopDistrict>> = {} as any;

      for (const policy of policies) {
        const { engine, roadManager, buildingManager, lotManager, lm } = createTestEngine();

        const res = AutoZoningService.subdivideAndDevelopDistrict(
          engine,
          districtPoly,
          'residential',
          {
            topology: 'grid',
            lotDensity: 'roomy',
            parkingPolicy: policy,
            blockSize: 'small',
          },
          { skipAnimation: true }
        );
        results[policy] = res;

        if (policy === 'none') {
          expect(res.createdLots.every((l) => l.zone !== 'parking_lot')).toBe(true);
          expect(res.createdBuildings.every((b) => b.userData?.parkingPolicy === 'none')).toBe(true);
        } else if (policy === 'standard') {
          expect(res.createdLots.every((l) => l.zone !== 'parking_lot')).toBe(true);
          expect(res.createdBuildings.every((b) => b.userData?.parkingPolicy === 'standard')).toBe(true);
        } else if (policy === 'generous') {
          // Generous policy reserves shared striped parking_lot pockets within the blocks
          expect(res.createdLots.some((l) => l.zone === 'parking_lot')).toBe(true);
        }

        lm.dispose();
        buildingManager.dispose();
        lotManager.dispose();
        roadManager.dispose();
      }

      // 'none' policy plants extra green front yard trees compared to standard over equivalent building count
      expect(results.none.createdLandscape.length).toBeGreaterThan(results.standard.createdLandscape.length);
    });

    it('menangani polygon kecil/degenerasi secara aman tanpa crash', () => {
      const { engine, roadManager, buildingManager, lotManager, lm } = createTestEngine();

      const emptyRes = AutoZoningService.subdivideAndDevelopDistrict(engine, [], 'residential');
      expect(emptyRes.createdLots.length).toBe(0);

      const tinyRes = AutoZoningService.subdivideAndDevelopDistrict(
        engine,
        [{ x: 0, y: 0 }, { x: 2, y: 0 }, { x: 0, y: 2 }],
        'residential'
      );
      expect(tinyRes.createdLots.length).toBe(0);

      lm.dispose();
      buildingManager.dispose();
      lotManager.dispose();
      roadManager.dispose();
    });

    it('ZoneTool mendukung mode gambar rectangle, corners, dan freehand serta ukuran blok (small/auto/large)', () => {
      const { engine, terrain, roadManager, buildingManager, lotManager, lm } = createTestEngine();
      // Raise terrain to verify buildings/trees inside subdivided hillside district snap to hill surface
      terrain.generateHillsWithHeight(6);

      const mockRaycaster: any = {
        isHoveringGround: true,
        snappedPoint: new THREE.Vector3(0, 0, 0),
        raycastObjects: () => [],
      };
      const zoneTool = new ZoneTool(lotManager, mockRaycaster, scene, engine);
      zoneTool.setZoneType('residential');
      zoneTool.setDistrictOptions({
        topology: 'grid',
        lotDensity: 'roomy',
        parkingPolicy: 'standard',
        blockSize: 'small',
        drawMode: 'rectangle',
      });

      // 1. Rectangle drag outline
      zoneTool.handlePointerDown(new THREE.Vector3(-45, 0, -45));
      zoneTool.handlePointerUp(new THREE.Vector3(45, 0, 45));
      expect(lotManager.lots.size).toBeGreaterThan(0);
      expect(roadManager.graph.edges.size).toBeGreaterThan(0);

      // Verify elevated hillside parcels keep buildings & trees grounded on terrain (not buried at Y=0)
      for (const tree of lm.items.values()) {
        if (tree.type === 'shade_tree' || tree.type.startsWith('tree_')) {
          const gy = terrain.getHeightAt(tree.position.x, tree.position.z);
          expect(tree.position.y).toBeCloseTo(gy, 1);
        }
      }

      // 2. Corners polygon mode
      const lotsAfterRect = lotManager.lots.size;
      zoneTool.setDrawMode('corners');
      zoneTool.setTopology('curvy');
      zoneTool.handleClick(new THREE.Vector3(80, 0, -35));
      zoneTool.handleClick(new THREE.Vector3(160, 0, -35));
      zoneTool.handleClick(new THREE.Vector3(160, 0, 35));
      zoneTool.handleClick(new THREE.Vector3(80, 0, 35));
      expect(zoneTool.finishPolygon()).toBe(true);
      expect(lotManager.lots.size).toBeGreaterThan(lotsAfterRect);

      // 3. Freehand draw sweep mode
      const lotsAfterCorners = lotManager.lots.size;
      zoneTool.setDrawMode('freehand');
      zoneTool.setTopology('superblock');
      zoneTool.setBlockSize('large');
      zoneTool.handlePointerDown(new THREE.Vector3(-150, 0, -45));
      for (const [fx, fz] of [
        [-115, -48],
        [-80, -42],
        [-78, 10],
        [-85, 48],
        [-125, 45],
        [-155, 10],
      ]) {
        mockRaycaster.snappedPoint.set(fx, 0, fz);
        zoneTool.update();
      }
      zoneTool.handlePointerUp(new THREE.Vector3(-150, 0, -45));
      expect(lotManager.lots.size).toBeGreaterThan(lotsAfterCorners);

      zoneTool.dispose();
      lm.dispose();
      buildingManager.dispose();
      lotManager.dispose();
      roadManager.dispose();
    });
  });

  // =========================================================================
  // REGRESSION AUDIT SUITE: Deep Functional & Spatial Edge-Case Invariants
  // =========================================================================
  describe('Regression Audit: Recessed Roadbed Sidewalk Sync, Fences in Select Mode, Polygon Clipping, Serialization & Full District Undo', () => {
    it('resnapAllPropsToTerrain menyelaraskan pohon di atas elevasi permukaan trotoar (bukan parit roadbed -0.36m) & mendorong keluar persimpangan', () => {
      const terrain = new Terrain(scene, 400, 64);
      terrain.generateHillsWithHeight(4);
      const roadManager = new RoadManager(scene);
      roadManager.terrain = terrain;
      const buildingManager = new BuildingManager(scene);
      const lotManager = new LotManager(scene, buildingManager);
      const lm = new LandscapeManager(scene);
      roadManager.setDependencies(lm, lotManager, buildingManager);

      // Build an arterial/collector intersection on hilly terrain (grades -0.36m recessed subgrade bed)
      roadManager.addRoad(new THREE.Vector3(-80, 0, 0), new THREE.Vector3(80, 0, 0), 'collector', undefined, { skipAnimation: true });
      roadManager.addRoad(new THREE.Vector3(0, 0, -80), new THREE.Vector3(0, 0, 80), 'collector', undefined, { skipAnimation: true });

      const surfaceAtSidewalk = roadManager.getRoadSurfaceInfoAt(35, 9.2);
      expect(surfaceAtSidewalk).not.toBeNull();
      const rawRecessedY = terrain.getHeightAt(35, 9.2);
      // Verify terrain subgrade trench is indeed recessed below built sidewalk Y
      expect(surfaceAtSidewalk!.sidewalkY).toBeGreaterThan(rawRecessedY + 0.15);

      // Add a tree stuck inside road asphalt & another stuck right in the 4-way junction center
      const asphaltTree = lm.addItem(
        { id: 't_asphalt', type: 'tree_tabebuia', position: new THREE.Vector3(35, 0, 1.0), radius: 2.8 },
        { skipAnimation: true }
      );
      const junctionTree = lm.addItem(
        { id: 't_junction', type: 'tree_rain', position: new THREE.Vector3(0.5, 0, 0.5), radius: 3.5 },
        { skipAnimation: true }
      );

      lm.resnapAllPropsToTerrain(terrain, roadManager);

      // Relocated asphalt tree must stand outside asphalt AND sit at sidewalk surface elevation (never -0.36m recessed)
      const movedSample = roadManager.getRoadSurfaceInfoAt(asphaltTree.position.x, asphaltTree.position.z);
      expect(movedSample).not.toBeNull();
      expect(movedSample!.sample.distance).toBeGreaterThan(movedSample!.sample.asphaltHalfWidth - 0.1);
      expect(asphaltTree.position.y).toBeGreaterThanOrEqual(movedSample!.sidewalkY - 0.02);

      // Junction tree must be pushed completely clear of the intersection asphalt circle
      expect(Math.hypot(junctionTree.position.x, junctionTree.position.z)).toBeGreaterThan(10.0);
      expect(roadManager.isPointOnRoadAsphalt(junctionTree.position.x, junctionTree.position.z, 0.0)).toBe(false);

      // shade_tree in LandscapeManager must keep trunk root at 0 and canopy bottom >= 2.4m
      const shadeTree = lm.addItem(
        { id: 't_shade_clear', type: 'shade_tree', position: new THREE.Vector3(80, 0, 80), radius: 2.5 },
        { skipAnimation: true }
      );
      const shadeGrp = lm.getItemGroup(shadeTree.id)!;
      const trunkBox = new THREE.Box3().setFromObject(shadeGrp.children[0]);
      const canopyBox = new THREE.Box3().setFromObject(shadeGrp.children[1]);
      expect(trunkBox.min.y).toBeGreaterThanOrEqual(-0.02);
      expect(canopyBox.min.y).toBeGreaterThanOrEqual(2.35);

      lm.dispose();
      buildingManager.dispose();
      lotManager.dispose();
      roadManager.dispose();
    });

    it('AddBuildingCommand otomatis mensinkronkan ulang elevasi pohon sekitar setelah perataan tapak gedung (execute & undo)', () => {
      const terrain = new Terrain(scene, 400, 64);
      terrain.generateHillsWithHeight(5);
      const roadManager = new RoadManager(scene);
      roadManager.terrain = terrain;
      const buildingManager = new BuildingManager(scene);
      buildingManager.terrain = terrain;
      buildingManager.roadManager = roadManager;
      const lotManager = new LotManager(scene, buildingManager);
      lotManager.terrain = terrain;
      const lm = new LandscapeManager(scene);
      const engine: any = { scene, terrain, roadManager, buildingManager, lotManager, landscapeManager: lm };

      const nearTree = lm.addItem(
        { id: 't_pad_neighbor', type: 'tree_palm', position: new THREE.Vector3(12, terrain.getHeightAt(12, 8), 8), radius: 2.5 },
        { skipAnimation: true }
      );
      const cmd = new AddBuildingCommand(
        engine,
        {
          id: 'bld_pad_sync',
          presetKey: 'house_1fl',
          name: 'Rumah Pad Sync',
          category: 'residential',
          position: new THREE.Vector3(10, terrain.getHeightAt(10, 0), 0),
          rotationY: 0,
          width: 8,
          length: 10,
          floorCount: 1,
          floorHeight: 3.2,
          roofType: 'hip',
          roofOverhang: 1.0,
          wallMaterial: 'plaster',
          wallColor: '#ffffff',
          roofMaterial: 'clay_tile',
        },
        { skipAnimation: true }
      );

      cmd.execute();
      expect(nearTree.position.y).toBeCloseTo(terrain.getHeightAt(12, 8), 2);
      cmd.undo();
      expect(nearTree.position.y).toBeCloseTo(terrain.getHeightAt(12, 8), 2);

      lm.dispose();
      buildingManager.dispose();
      lotManager.dispose();
      roadManager.dispose();
    });

    it('LotManager tetap menampilkan pagar & halaman rumput saat mode select, sambil menyembunyikan overlay zona & menjaga round-trip CitySerializer', () => {
      const terrain = new Terrain(scene, 500, 64);
      const roadManager = new RoadManager(scene);
      roadManager.terrain = terrain;
      const buildingManager = new BuildingManager(scene);
      buildingManager.terrain = terrain;
      buildingManager.roadManager = roadManager;
      const lotManager = new LotManager(scene, buildingManager);
      lotManager.terrain = terrain;
      lotManager.roadManager = roadManager;
      const lm = new LandscapeManager(scene);
      const commandManager = new CommandManager();
      roadManager.setDependencies(lm, lotManager, buildingManager);

      const engine: any = {
        scene,
        terrain,
        roadManager,
        buildingManager,
        lotManager,
        landscapeManager: lm,
        commandManager,
        riverManager: null,
        lightingSystem: { currentHour: 12, currentDayOfYear: 172 },
        weatherSystem: { currentWeather: 'clear' },
        setTimeOfDay: () => {},
        setWeather: () => {},
      };

      const res = AutoZoningService.subdivideAndDevelopDistrict(
        engine,
        [
          { x: -55, y: -45 },
          { x: 55, y: -45 },
          { x: 55, y: 45 },
          { x: -55, y: 45 },
        ],
        'residential',
        { topology: 'grid', lotDensity: 'roomy', parkingPolicy: 'none', blockSize: 'auto' },
        { skipAnimation: true }
      );
      expect(res.createdLots.length).toBeGreaterThan(0);

      // Simulate switching back to default 'select' camera mode (overlays OFF)
      lotManager.updateVisibility('select', false);

      let visibleFenceCount = 0;
      let visibleGrassCount = 0;
      let visibleOverlayCount = 0;
      for (const lot of res.createdLots) {
        const grp = lotManager.masterGroup.getObjectByName(`Lot_${lot.id}`);
        expect(grp?.visible).toBe(true);
        const fence = grp?.getObjectByName('LotPerimeterFence');
        const grass = grp?.getObjectByName('LotGrassYardTurf');
        const overlay = grp?.getObjectByName('LotZoneOverlaySurface');
        if (fence?.visible) visibleFenceCount++;
        if (grass?.visible) visibleGrassCount++;
        if (overlay?.visible) visibleOverlayCount++;
      }
      expect(visibleFenceCount).toBe(res.createdLots.length);
      expect(visibleGrassCount).toBe(res.createdLots.length);
      expect(visibleOverlayCount).toBe(0);

      // Save & reload through CitySerializer: fences, yard turf, rotated polygons & parkingPolicy='none' must survive!
      const saved = CitySerializer.serialize(engine, 'Distrik Uji');
      lotManager.clearAll();
      buildingManager.clearAll();
      lm.clearAll();
      roadManager.clearAll();

      const reloadRes = CitySerializer.deserialize(engine, saved);
      expect(reloadRes.success).toBe(true);
      expect(lotManager.lots.size).toBe(res.createdLots.length);

      let reloadedFences = 0;
      for (const lot of lotManager.lots.values()) {
        expect(lot.userData?.subdividedParcel).toBe(true);
        expect(lot.userData?.hasPerimeterFence).toBe(true);
        expect(lot.polygon?.length).toBe(4);
        const grp = lotManager.masterGroup.getObjectByName(`Lot_${lot.id}`);
        if (grp?.getObjectByName('LotPerimeterFence')) reloadedFences++;
      }
      expect(reloadedFences).toBe(res.createdLots.length);
      for (const b of buildingManager.buildings.values()) {
        expect(b.userData?.parkingPolicy).toBe('none');
      }

      lm.dispose();
      buildingManager.dispose();
      lotManager.dispose();
      roadManager.dispose();
    });

    it('memotong jaringan jalan internal tetap berada di dalam poligon cekung (huruf L) & mendukung Undo/Redo penuh tanpa sisa jalan atau kavling', () => {
      // L-shaped concave polygon (missing upper-right quadrant x in [10..70], z in [-70..-10])
      const lShapePoly = [
        { x: -70, y: -70 },
        { x: 10, y: -70 },
        { x: 10, y: -10 },
        { x: 70, y: -10 },
        { x: 70, y: 70 },
        { x: -70, y: 70 },
      ];

      for (const topo of ['grid', 'curvy', 'cul_de_sac', 'superblock'] as DistrictTopology[]) {
        const terrain = new Terrain(scene, 500, 64);
        const roadManager = new RoadManager(scene);
        roadManager.terrain = terrain;
        const buildingManager = new BuildingManager(scene);
        buildingManager.terrain = terrain;
        buildingManager.roadManager = roadManager;
        const lotManager = new LotManager(scene, buildingManager);
        lotManager.terrain = terrain;
        lotManager.roadManager = roadManager;
        const lm = new LandscapeManager(scene);
        const commandManager = new CommandManager();
        roadManager.setDependencies(lm, lotManager, buildingManager);
        const engine: any = { scene, terrain, roadManager, buildingManager, lotManager, landscapeManager: lm, commandManager };

        const res = AutoZoningService.subdivideAndDevelopDistrict(
          engine,
          lShapePoly,
          'residential',
          { topology: topo, lotDensity: 'roomy', parkingPolicy: 'standard', blockSize: 'auto' },
          { skipAnimation: true }
        );
        expect(res.createdLots.length).toBeGreaterThan(0);

        // No road midpoint may cut across the missing concave upper-right quadrant (x > 12 && z < -12)
        for (const edge of roadManager.graph.edges.values()) {
          const mid = roadManager.graph.sampleBezier(edge.controlPoints, 0.5);
          const inMissingNotch = mid.x > 13 && mid.z < -13;
          expect(inMissingNotch).toBe(false);
          expect(PolygonMath.isPointInPolygon({ x: mid.x, y: mid.z }, lShapePoly)).toBe(true);
        }

        // Full Undo (Ctrl+Z) must cleanly remove roads, fenced lots, buildings, AND trees
        expect(commandManager.canUndo()).toBe(true);
        commandManager.undo();
        expect(lotManager.lots.size).toBe(0);
        expect(roadManager.graph.edges.size).toBe(0);
        expect(buildingManager.buildings.size).toBe(0);
        expect(lm.items.size).toBe(0);

        // Redo (Ctrl+Y) must restore the complete subdivided district cleanly
        expect(commandManager.canRedo()).toBe(true);
        commandManager.redo();
        expect(lotManager.lots.size).toBe(res.createdLots.length);
        expect(roadManager.graph.edges.size).toBeGreaterThan(0);
        expect(buildingManager.buildings.size).toBe(res.createdBuildings.length);
        expect(lm.items.size).toBe(res.createdLandscape.length);

        lm.dispose();
        buildingManager.dispose();
        lotManager.dispose();
        roadManager.dispose();
      }
    });
  });
});
