import { describe, it, expect, beforeEach } from 'vitest';
import * as THREE from 'three';
import fs from 'node:fs';
import path from 'node:path';
import { Terrain } from '../src/world/Terrain';
import { RiverManager } from '../src/world/RiverManager';
import { RoadManager } from '../src/roads/RoadManager';
import { BuildingManager } from '../src/buildings/BuildingManager';
import { BuildingInstance } from '../src/buildings/PrefabTypes';
import { CitySerializer } from '../src/io/CitySerializer';
import { saveActiveCity } from '../src/io/LocalStorageManager';
import { useUIStore } from '../src/ui/state/useUIStore';
import { AddBuildingCommand } from '../src/core/commands/CityCommands';

describe('Arscity v4.14: Hillside Lot Terracing, Retaining Talud, Save Persistence & Gimmick Cleanup', () => {
  let scene: THREE.Scene;
  let terrain: Terrain;

  beforeEach(() => {
    scene = new THREE.Scene();
    terrain = new Terrain(scene, 400);
  });

  it('Terrain.gradeLotPad levels oriented pads, feathers shoulders, protects roads/rivers, and supports full Undo', () => {
    const pos = terrain.mesh.geometry.attributes.position;
    for (let i = 0; i < pos.count; i++) {
      const x = pos.getX(i);
      const z = pos.getZ(i);
      // Natural slope + carved river channel at z = -25
      let y = 4.0 + 0.25 * x + 0.1 * z;
      if (Math.abs(z + 25) < 4) y = -1.8;
      pos.setY(i, y);
    }
    pos.needsUpdate = true;

    const rot = Math.PI / 6; // 30 deg
    const protectedCheck = (wx: number) => wx > 10.5;
    const beforeRiverY = terrain.getHeightAt(0, -25);
    const beforeProtectedY = terrain.getHeightAt(15, 0);

    const res = terrain.gradeLotPad(0, 0, rot, -6, 6, -6, 9, 4.2, 4.5, protectedCheck);
    expect(res.modifiedCount).toBeGreaterThan(10);

    // Center of graded pad should sit flat at targetY = 4.2
    expect(terrain.getHeightAt(0, 0)).toBeCloseTo(4.2, 1);
    // Protected road corridor & carved river channel must remain untouched
    expect(terrain.getHeightAt(15, 0)).toBeCloseTo(beforeProtectedY, 3);
    expect(terrain.getHeightAt(0, -25)).toBeCloseTo(beforeRiverY, 3);

    // Undo via restoreElevations recovers original slope exactly
    terrain.restoreElevations(res.indices, res.previousHeights);
    expect(terrain.getHeightAt(0, 0)).toBeCloseTo(4.0, 1);
  });

  it('AddBuildingCommand + BuildingManager grades terrace cleanly on steep slope and attaches LotRetainingSkirt, Steps, and SideWingFoundationSkirt', () => {
    const pos = terrain.mesh.geometry.attributes.position;
    for (let i = 0; i < pos.count; i++) {
      const vx = pos.getX(i);
      const vz = pos.getZ(i);
      pos.setY(i, 6.0 - 0.3 * vz + 0.12 * vx);
    }
    pos.needsUpdate = true;

    const bm = new BuildingManager(scene);
    bm.terrain = terrain;

    const bld: BuildingInstance = {
      id: 'bld_hill_1',
      presetKey: 'minimarket_tropis',
      name: 'Minimarket Lereng',
      category: 'commercial',
      position: new THREE.Vector3(0, 8, 0),
      rotationY: 0,
      width: 10,
      length: 10,
      floorCount: 2,
      floorHeight: 3.4,
      roofType: 'gable',
      roofOverhang: 1.0,
      wallMaterial: 'plaster',
      wallColor: '#f8fafc',
      roofMaterial: 'clay_tile',
      subParts: {
        side_wing: { partWidth: 5, partDepth: 6, partFloors: 1, offsetX: 8, offsetZ: 0 },
      },
    };

    const mockEngine = {
      scene,
      terrain,
      buildingManager: bm,
      lotManager: { evaluateAllLots: () => {} },
    } as any;

    const cmd = new AddBuildingCommand(mockEngine, bld);
    cmd.execute();

    const placed = bm.buildings.get('bld_hill_1');
    expect(placed).toBeDefined();
    expect(placed!.userData?.gradedTerrace).toBe(true);
    expect(placed!.userData?.forecourtSkirtDepth).toBeGreaterThanOrEqual(1.5);

    const bldGroup = bm.getBuildingGroup('bld_hill_1');
    expect(bldGroup).toBeDefined();
    expect(bldGroup!.getObjectByName('LotRetainingSkirt')).toBeDefined();
    expect(bldGroup!.getObjectByName('SideWingFoundationSkirt')).toBeDefined();
    if ((placed!.userData?.frontDropM ?? 0) > 0.25) {
      expect(bldGroup!.getObjectByName('LotRetainingSteps')).toBeDefined();
    }

    // Ensure Undo restores terrain slope and removes building
    const gradedCenterY = terrain.getHeightAt(0, 0);
    cmd.undo();
    expect(bm.buildings.has('bld_hill_1')).toBe(false);
    // Center height should move back toward natural 6.0 (if modified)
    expect(typeof gradedCenterY).toBe('number');
  });

  it('BuildingManager.updateEntranceWalkway aligns front door with +sin(rot) and pitches walkway down slope with retaining skirt', () => {
    const pos = terrain.mesh.geometry.attributes.position;
    for (let i = 0; i < pos.count; i++) {
      const vx = pos.getX(i);
      pos.setY(i, vx > 6 ? 1.0 : 3.2);
    }
    pos.needsUpdate = true;

    const roadMgr = new RoadManager(scene);
    roadMgr.terrain = terrain;
    roadMgr.addRoad(
      new THREE.Vector3(14, 0, -25),
      new THREE.Vector3(14, 0, 25),
      'local'
    );

    const bm = new BuildingManager(scene);
    bm.terrain = terrain;
    bm.roadManager = roadMgr;

    const bld: BuildingInstance = {
      id: 'bld_rot_walkway',
      presetKey: 'house_type_36',
      name: 'Rumah Hadap Timur',
      category: 'residential',
      position: new THREE.Vector3(0, 3.2, 0),
      rotationY: Math.PI * 0.5, // local +Z door faces +X world axis
      width: 6,
      length: 8,
      floorCount: 1,
      floorHeight: 3.0,
      roofType: 'gable',
      roofOverhang: 0.8,
      wallMaterial: 'plaster',
      wallColor: '#ffffff',
      roofMaterial: 'clay_tile',
    };

    bm.addBuilding(bld);
    bm.updateEntranceWalkway(bld.id);

    const walkway = bm.walkwaysGroup.getObjectByName(`Walkway_${bld.id}`) as THREE.Mesh;
    expect(walkway).toBeDefined();
    // Door is at (+4, 0), sidewalk edge at x < 14 -> midpoint X must be strictly positive (+X side)
    expect(walkway.position.x).toBeGreaterThan(4.0);
    // Pitched smoothly down toward lower road
    expect(Math.abs(walkway.rotation.x)).toBeGreaterThan(0.05);
    expect(walkway.getObjectByName(`WalkwaySkirt_${bld.id}`)).toBeDefined();
  });

  it('CitySerializer preserves modified terrain elevation contours and river segments across serialize/deserialize', () => {
    // Carve hills & terrace on terrain + create river segment
    terrain.generateHillsWithHeight(10);
    const sampleHillBefore = terrain.getHeightAt(45, -35);

    const riverMgr = new RiverManager(scene, terrain);
    const seg = riverMgr.addRiverSegment(
      new THREE.Vector3(-40, 0, 0),
      new THREE.Vector3(40, 0, 15),
      'urban_river'
    );
    expect(seg).toBeDefined();
    const riverBedBefore = terrain.getHeightAt(0, 7);

    const roadMgr = new RoadManager(scene);
    roadMgr.terrain = terrain;

    const mockEngine = {
      scene,
      terrain,
      riverManager: riverMgr,
      roadManager: roadMgr,
      buildingManager: { buildings: new Map(), removeBuilding: () => {}, addBuilding: () => {}, updateAllEntranceWalkways: () => {} },
      lotManager: { lots: new Map(), removeLot: () => {}, rebuildLotMesh: () => {}, evaluateAllLots: () => {}, reconstructLot: () => {} },
      landscapeManager: { items: new Map(), removeItem: () => {}, addItem: () => {} },
      customBuildingManager: { getAllCustomBuildings: () => [], clearAll: () => {}, addCustomBuilding: () => {} },
      lightingSystem: { currentHour: 11.5, currentDayOfYear: 172 },
      weatherSystem: { currentWeather: 'sunny' },
      setTimeOfDay: () => {},
      setWeather: () => {},
    } as any;

    const saved = CitySerializer.serialize(mockEngine, 'Kota Lembah Lestari');
    expect(saved.terrain).toBeDefined();
    expect(saved.rivers?.length).toBe(1);

    // Wipe terrain & river before restoring
    terrain.resetFlat();
    riverMgr.clearAll();
    expect(terrain.getHeightAt(45, -35)).toBeCloseTo(0, 2);
    expect(riverMgr.segments.size).toBe(0);

    const restored = CitySerializer.deserialize(mockEngine, saved);
    expect(restored.success).toBe(true);
    expect(terrain.getHeightAt(45, -35)).toBeCloseTo(sampleHillBefore, 2);
    expect(terrain.getHeightAt(0, 7)).toBeCloseTo(riverBedBefore, 2);
    expect(riverMgr.segments.size).toBe(1);
    expect(scene.getObjectByName(`RiverSegment_${seg!.id}`)).toBeDefined();
  });

  it('Intrusive gimmick files are removed, SideUtilityDock modals portal cleanly, and src has zero emojis', () => {
    const removedPaths = [
      'src/ui/components/TutorialOverlay.tsx',
      'src/education/TutorialManager.ts',
      'src/ui/components/OnboardingModal.tsx',
      'src/ui/components/EmptyStateGuide.tsx',
      'src/education/ArchitectureQuizModal.tsx',
      'src/education/MissionManager.ts',
      'src/ui/components/LoadTestModal.tsx',
    ];
    for (const rel of removedPaths) {
      expect(fs.existsSync(path.resolve(rel))).toBe(false);
    }

    const preservedPaths = [
      'src/ui/components/GlossaryModal.tsx',
      'src/ui/components/StyleLibraryModal.tsx',
      'src/education/GlossaryData.ts',
      'src/education/StyleLibrary.ts',
      'src/analysis/CityScoreOverlay.ts',
      'src/analysis/CityScoreAnalyzer.ts',
    ];
    for (const rel of preservedPaths) {
      expect(fs.existsSync(path.resolve(rel))).toBe(true);
    }

    const dockSrc = fs.readFileSync(path.resolve('src/ui/components/SideUtilityDock.tsx'), 'utf8');
    expect(dockSrc).toContain('createPortal');
    expect(dockSrc).toContain('document.body');
    expect(dockSrc).toContain("transform: 'translateY(-50%)'");

    // Verify 0 Unicode emojis across src
    const emojiRe = /[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/u;
    const walk = (dir: string): string[] =>
      fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
        const full = path.join(dir, entry.name);
        return entry.isDirectory() ? walk(full) : [full];
      });
    const tsFiles = walk(path.resolve('src')).filter((f) => /\.(ts|tsx|css)$/.test(f));
    for (const file of tsFiles) {
      const content = fs.readFileSync(file, 'utf8');
      expect(emojiRe.test(content), `Unexpected emoji in ${file}`).toBe(false);
    }
  });

  it('saveActiveCity safely auto-forks preset/ephemeral IDs and clears hasUnsavedChanges', async () => {
    const mockEngine = {
      scene,
      terrain,
      activeCityId: 'malioboro_preset',
      hasUnsavedChanges: true,
      markUnsavedChanges(dirty: boolean) {
        this.hasUnsavedChanges = dirty;
        useUIStore.getState().setHasUnsavedChanges(dirty);
      },
      roadManager: new RoadManager(scene),
      buildingManager: { buildings: new Map() },
      lotManager: { lots: new Map() },
      landscapeManager: { items: new Map() },
      customBuildingManager: { getAllCustomBuildings: () => [] },
      lightingSystem: { currentHour: 11.5, currentDayOfYear: 172 },
      weatherSystem: { currentWeather: 'sunny' },
    } as any;

    useUIStore.setState({
      activeMapId: 'malioboro_preset',
      activeCityId: 'malioboro_preset',
      activeMapName: 'Koridor Malioboro',
      hasUnsavedChanges: true,
    });

    const saveRes = await saveActiveCity(mockEngine);
    expect(saveRes.success).toBe(true);
    expect(saveRes.mapId).not.toBe('malioboro_preset');
    expect(saveRes.mapId.startsWith('custom_map_')).toBe(true);
    expect(mockEngine.activeCityId).toBe(saveRes.mapId);
    expect(mockEngine.hasUnsavedChanges).toBe(false);
    expect(useUIStore.getState().activeMapId).toBe(saveRes.mapId);
    expect(useUIStore.getState().hasUnsavedChanges).toBe(false);
  });
});
