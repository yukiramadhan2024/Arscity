import { describe, it, expect, beforeEach } from 'vitest';
import * as THREE from 'three';
import fs from 'node:fs';
import path from 'node:path';
import { ConstructionAnimator, constructionAnimator } from '../src/core/ConstructionAnimator';
import { BuildingManager } from '../src/buildings/BuildingManager';
import { UpdateBuildingParamCommand } from '../src/core/commands/CityCommands';
import { CommandManager } from '../src/core/commands/CommandManager';
import { CitySerializer } from '../src/io/CitySerializer';
import { RoadManager } from '../src/roads/RoadManager';
import {
  FACADE_STYLE_LIST,
  buildStyleRenovationPatch,
  evaluateLiveFacadeScores,
  type FacadeArchitecturalStyleId,
} from '../src/buildings/FacadeRenovationPresets';
import { useUIStore } from '../src/ui/state/useUIStore';
import type { BuildingInstance } from '../src/buildings/PrefabTypes';

function createBuilding(id: string, floors: number): BuildingInstance {
  return {
    id,
    presetKey: 'ruko_nusantara_3fl',
    name: `Gedung ${id}`,
    category: 'commercial',
    position: new THREE.Vector3(10, 0, 10),
    rotationY: 0,
    width: 10,
    length: 12,
    floorCount: floors,
    floorHeight: 3.4,
    roofType: 'flat_parapet',
    roofOverhang: 0.6,
    wallMaterial: 'concrete',
    wallColor: '#94A3B8',
    roofMaterial: 'concrete',
  };
}

describe('Arscity v9.0 Gate 4 — Realistic ~18s Multi-Stage Construction & Live 1:1 Facade Renovation', () => {
  beforeEach(() => {
    constructionAnimator.clear();
    constructionAnimator.setInstantConstruction(false);
    constructionAnimator.setSpeedMultiplier(1);
  });

  it('1. Runs 18s realistic construction with safety fence, scaffolding, helmeted workers, rotating Tower Crane (>= 3 floors only), 1x/5x speed toggle, and Selesaikan Instan teardown', () => {
    expect(ConstructionAnimator.REALISTIC_CONSTRUCTION_DURATION_S).toBe(18.0);
    // Preserve v8.5 backward compatibility constant
    expect(ConstructionAnimator.STAGED_CONSTRUCTION_DURATION_S).toBe(2.5);

    const scene = new THREE.Scene();
    const bm = new BuildingManager(scene);

    // 4-floor building MUST auto-mount yellow rotating Tower Crane!
    const tallBld = createBuilding('tower_4fl', 4);
    bm.addBuilding(tallBld, { staged: true, realistic: true });
    const tallGrp = bm.getBuildingGroup(tallBld.id)!;

    // 1-floor house MUST NOT mount Tower Crane
    const lowBld = createBuilding('house_1fl', 1);
    lowBld.position.set(-20, 0, 10);
    bm.addBuilding(lowBld, { staged: true, realistic: true });
    const lowGrp = bm.getBuildingGroup(lowBld.id)!;

    expect(constructionAnimator.hasTowerCrane(tallGrp)).toBe(true);
    expect(constructionAnimator.hasTowerCrane(lowGrp)).toBe(false);
    expect(tallGrp.getObjectByName('ProjectSafetyFence')).toBeTruthy();
    expect(tallGrp.getObjectByName('ConstructionWorkersGroup')).toBeTruthy();
    expect(tallGrp.getObjectByName('ConstructionTowerCrane')).toBeTruthy();

    // Phase 1 (t = 2.0s / 18s = 11%): Safety fence & foundation visible, perimeter scaffolding NOT yet raised!
    constructionAnimator.update(2.0);
    expect(constructionAnimator.getProgress(tallGrp)!).toBeCloseTo(2 / 18, 2);
    expect(tallGrp.getObjectByName('ProjectSafetyFence')?.visible).toBe(true);
    expect(tallGrp.getObjectByName('PerimeterScaffoldingRig')?.visible).toBe(false);

    // Switch speed to 5x via store -> advances 5x faster!
    useUIStore.getState().setConstructionSpeed(5);
    expect(constructionAnimator.speedMultiplier).toBe(5);
    const jibPivot = tallGrp.getObjectByName('TowerCraneJibPivot')!;
    const yawBefore = jibPivot.rotation.y;

    // 1.4s real time * 5x = 7.0s simulated -> t = 9.0s (50% = Phase 2!)
    constructionAnimator.update(1.4);
    expect(constructionAnimator.getProgress(tallGrp)!).toBeCloseTo(0.5, 2);
    expect(tallGrp.getObjectByName('ConstructionTowerCrane')?.visible).toBe(true);
    expect(tallGrp.getObjectByName('ConstructionScaffolding')?.visible).toBe(true);
    expect(tallGrp.getObjectByName('PerimeterScaffoldingRig')?.visible).toBe(true);
    expect(jibPivot.rotation.y).not.toBeCloseTo(yawBefore, 3);

    // "Selesaikan Instan" completes ALL active constructions & tears down 100% of site props cleanly!
    useUIStore.getState().completeAllConstructions();
    expect(constructionAnimator.isAnimating(tallGrp)).toBe(false);
    expect(constructionAnimator.isAnimating(lowGrp)).toBe(false);
    expect(tallGrp.getObjectByName('ProjectSafetyFence')).toBeUndefined();
    expect(tallGrp.getObjectByName('PerimeterScaffoldingRig')).toBeUndefined();
    expect(tallGrp.getObjectByName('ConstructionTowerCrane')).toBeUndefined();
    expect(tallGrp.getObjectByName('ConstructionWorkersGroup')).toBeUndefined();
    expect(tallGrp.getObjectByName('ConstructionScaffolding')).toBeUndefined();

    // Upgrading an existing building's floorCount (1 -> 4 floors) triggers realistic 18s construction + Tower Crane!
    const upgradeMockEngine = {
      scene,
      buildingManager: bm,
      lotManager: { lots: new Map(), evaluateAllLots: () => {} },
      onSelectionChanged: () => {},
    } as any;
    const upgradeCmd = new UpdateBuildingParamCommand(
      upgradeMockEngine,
      lowBld.id,
      { floorCount: 1 },
      { floorCount: 4 },
      'Upgrade 4 Lantai'
    );
    upgradeCmd.execute();
    const upgradedGrp = bm.getBuildingGroup(lowBld.id)!;
    expect(constructionAnimator.isAnimating(upgradedGrp)).toBe(true);
    expect(constructionAnimator.hasTowerCrane(upgradedGrp)).toBe(true);
    useUIStore.getState().completeAllConstructions();

    useUIStore.getState().setConstructionSpeed(1);
    bm.dispose();
  });

  it('2. Supports Live 1:1 Facade Renovation across all 4 Architectural Styles with real-time Aesthetic/Microclimate score updates, Undo/Redo, and CitySerializer persistence', () => {
    expect(FACADE_STYLE_LIST.map((s) => s.id)).toEqual([
      'tropis_jawa',
      'modern_brutalis',
      'kolonial_heritage',
      'minimalis_japandi',
    ]);

    const sceneA = new THREE.Scene();
    const bmA = new BuildingManager(sceneA);
    const bld = createBuilding('street_ruko', 3);
    bmA.addBuilding(bld, { skipAnimation: true });

    const cmdMgr = new CommandManager();
    const mockEngineA = {
      roadManager: new RoadManager(sceneA),
      buildingManager: bmA,
      lotManager: { lots: new Map(), evaluateAllLots: () => {}, removeLot: () => {}, rebuildLotMesh: () => {} },
      landscapeManager: { items: new Map(), removeItem: () => {}, addItem: () => {} },
      lightingSystem: { currentHour: 12, currentDayOfYear: 172, setTime: () => {} },
      weatherSystem: { currentWeather: 'clear', setWeather: () => {} },
      terrain: { size: 400, segments: 32, getHeightAt: () => 0, getDesignSurfaceHeightAt: () => 0, resetFlat: () => {}, restoreElevations: () => {} },
      setTimeOfDay: () => {},
      setWeather: () => {},
      onSelectionChanged: () => {},
    } as any;

    const initialScores = evaluateLiveFacadeScores(bld);

    // Cycle through all 4 styles via undoable UpdateBuildingParamCommand
    const styleOrder: FacadeArchitecturalStyleId[] = [
      'tropis_jawa',
      'modern_brutalis',
      'kolonial_heritage',
      'minimalis_japandi',
    ];
    for (const styleId of styleOrder) {
      const cur = bmA.buildings.get(bld.id)!;
      const patch = buildStyleRenovationPatch(styleId, cur);
      const prev: Partial<BuildingInstance> = {};
      for (const k of Object.keys(patch) as Array<keyof BuildingInstance>) {
        (prev as any)[k] = (cur as any)[k];
      }
      cmdMgr.execute(new UpdateBuildingParamCommand(mockEngineA, bld.id, prev, patch, `Gaya ${styleId}`));
      expect(bmA.buildings.get(bld.id)!.architecturalStyle).toBe(styleId);
      // Facade-only style renovation MUST apply instantaneously (no 18s scaffolding obstructing 1:1 preview!)
      expect(constructionAnimator.isAnimating(bmA.getBuildingGroup(bld.id)!)).toBe(false);
    }

    // Verify useUIStore historyVersion increments on repeated history updates even when booleans stay true
    const vBefore = useUIStore.getState().historyVersion;
    useUIStore.getState().setHistoryState(true, true);
    useUIStore.getState().setHistoryState(true, true);
    expect(useUIStore.getState().historyVersion).toBe(vBefore + 2);

    const japandiScores = evaluateLiveFacadeScores(bmA.buildings.get(bld.id)!);
    expect(japandiScores.aestheticScore).toBeGreaterThan(initialScores.aestheticScore);
    expect(japandiScores.microclimateScore).toBeGreaterThan(initialScores.microclimateScore);

    // Undo restores previous style (kolonial_heritage)
    cmdMgr.undo();
    expect(bmA.buildings.get(bld.id)!.architecturalStyle).toBe('kolonial_heritage');

    // Redo restores minimalis_japandi
    cmdMgr.redo();
    expect(bmA.buildings.get(bld.id)!.architecturalStyle).toBe('minimalis_japandi');

    // Persist architecturalStyle through CitySerializer round-trip
    const saved = CitySerializer.serialize(mockEngineA, 'Kota Renovasi v9');
    const sceneB = new THREE.Scene();
    const bmB = new BuildingManager(sceneB);
    const mockEngineB = {
      ...mockEngineA,
      roadManager: new RoadManager(sceneB),
      buildingManager: bmB,
    };
    const res = CitySerializer.deserialize(mockEngineB, saved);
    expect(res.success).toBe(true);
    const restored = bmB.buildings.get(bld.id)!;
    expect(restored.architecturalStyle).toBe('minimalis_japandi');
    expect(restored.hasVerticalGarden).toBe(true);

    mockEngineA.roadManager.dispose();
    mockEngineB.roadManager.dispose();
    bmA.dispose();
    bmB.dispose();
  });

  it('3. Enforces DESIGN.md v7.1 zero-Unicode-emoji compliance across all new v9.0 source files', () => {
    const newFiles = [
      'src/simulation/SplashParticlePool.ts',
      'src/simulation/VenturiWindCorridorSystem.ts',
      'src/buildings/VolumetricSunbeamSystem.ts',
      'src/simulation/ChronoUrbanismSystem.ts',
      'src/buildings/FacadeRenovationPresets.ts',
      'src/ui/components/CitizenThoughtCard.tsx',
      'src/ui/components/FacadeRenovationPanel.tsx',
      'src/ui/components/ConstructionControlPill.tsx',
    ];
    const emojiRe = /[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/u;
    for (const rel of newFiles) {
      const content = fs.readFileSync(path.resolve(process.cwd(), rel), 'utf8');
      expect(emojiRe.test(content), `Found forbidden Unicode emoji in ${rel}`).toBe(false);
    }
  });
});
