import { describe, it, expect, beforeEach } from 'vitest';
import * as THREE from 'three';
import fs from 'node:fs';
import path from 'node:path';
import { BuildingManager } from '../src/buildings/BuildingManager';
import { PrefabMeshBuilder } from '../src/buildings/PrefabMeshBuilder';
import type { BuildingInstance } from '../src/buildings/PrefabTypes';
import { UpdateBuildingParamCommand } from '../src/core/commands/CityCommands';
import { ConstructionAnimator, constructionAnimator } from '../src/core/ConstructionAnimator';
import { InteriorInteractiveSystem } from '../src/buildings/InteriorInteractiveSystem';
import { CitySerializer } from '../src/io/CitySerializer';
import { RoadManager } from '../src/roads/RoadManager';
import { useUIStore } from '../src/ui/state/useUIStore';

function createSampleBuilding(id: string): BuildingInstance {
  return {
    id,
    presetKey: 'minimalist_type_45',
    name: 'Rumah Tropis Nusantara',
    category: 'residential',
    position: new THREE.Vector3(12, 0, -8),
    rotationY: 0,
    width: 10,
    length: 12,
    floorCount: 2,
    floorHeight: 3.4,
    roofType: 'gable',
    roofOverhang: 0.8,
    wallMaterial: 'plaster',
    wallColor: '#F8FAFC',
    roofMaterial: 'clay_tile',
    hasFrontArcade: false,
  };
}

function createSerializerEngine(scene: THREE.Scene, bm: BuildingManager) {
  return {
    roadManager: new RoadManager(scene),
    buildingManager: bm,
    lotManager: {
      lots: new Map(),
      removeLot: () => {},
      rebuildLotMesh: () => {},
      evaluateAllLots: () => {},
    },
    landscapeManager: {
      items: new Map(),
      removeItem: () => {},
      addItem: () => {},
    },
    lightingSystem: {
      currentHour: 12.0,
      currentDayOfYear: 172,
      setTime: () => {},
    },
    weatherSystem: {
      currentWeather: 'sunny' as const,
      setWeather: () => {},
    },
    terrain: {
      size: 400,
      segments: 32,
      getHeightAt: () => 0,
      getDesignSurfaceHeightAt: () => 0,
      resetFlat: () => {},
      restoreElevations: () => {},
    },
    setTimeOfDay: () => {},
    setWeather: () => {},
    onSelectionChanged: () => {},
  } as any;
}

describe('Arscity v8.5 Gate 5 — Live Facade/Roof Renovation, Staged Construction (2.5s) & Real 1:1 Interior Lighting', () => {
  beforeEach(() => {
    constructionAnimator.clear();
    constructionAnimator.setInstantConstruction(false);
    InteriorInteractiveSystem.getInstance().clearAll();
  });

  it('1. Renovates roofType (Joglo/Limasan/Pelana/Dak Tropis), wallMaterial (Batu Alam/Bata/Kayu), wallColor & canopy in-place with Undo/Redo & CitySerializer persistence', () => {
    const sceneA = new THREE.Scene();
    const bmA = new BuildingManager(sceneA);
    const bld = createSampleBuilding('bld_renov_1');
    bmA.addBuilding(bld, { skipAnimation: true });

    const engA = createSerializerEngine(sceneA, bmA);
    const cmd = new UpdateBuildingParamCommand(
      engA,
      bld.id,
      {
        roofType: bld.roofType,
        wallMaterial: bld.wallMaterial,
        wallColor: bld.wallColor,
        hasFrontArcade: bld.hasFrontArcade,
      },
      {
        roofType: 'joglo',
        wallMaterial: 'stone',
        wallColor: '#FEF3C7',
        hasFrontArcade: true,
      },
      'Renovasi Fasad Batu Alam & Atap Joglo'
    );

    // Execute live renovation in-place without demolishing
    cmd.execute();
    const renovated = bmA.buildings.get(bld.id)!;
    expect(renovated.id).toBe('bld_renov_1');
    expect(renovated.roofType).toBe('joglo');
    expect(renovated.wallMaterial).toBe('stone');
    expect(renovated.wallColor).toBe('#FEF3C7');
    expect(renovated.hasFrontArcade).toBe(true);
    expect(bmA.getBuildingGroup(bld.id)).toBeTruthy();

    // Undo restores exact prior parameters
    cmd.undo();
    expect(bmA.buildings.get(bld.id)!.roofType).toBe('gable');
    expect(bmA.buildings.get(bld.id)!.wallMaterial).toBe('plaster');
    expect(bmA.buildings.get(bld.id)!.wallColor).toBe('#F8FAFC');
    expect(bmA.buildings.get(bld.id)!.hasFrontArcade).toBe(false);

    // Redo reapplies renovated state
    cmd.redo();
    expect(bmA.buildings.get(bld.id)!.roofType).toBe('joglo');
    expect(bmA.buildings.get(bld.id)!.wallMaterial).toBe('stone');
    expect(bmA.buildings.get(bld.id)!.hasFrontArcade).toBe(true);

    // Persist through CitySerializer round-trip
    const saved = CitySerializer.serialize(engA, 'Kota Renovasi Nusantara');
    const sceneB = new THREE.Scene();
    const bmB = new BuildingManager(sceneB);
    const engB = createSerializerEngine(sceneB, bmB);
    const res = CitySerializer.deserialize(engB, saved);
    expect(res.success).toBe(true);

    const restored = bmB.buildings.get('bld_renov_1')!;
    expect(restored.roofType).toBe('joglo');
    expect(restored.wallMaterial).toBe('stone');
    expect(restored.wallColor).toBe('#FEF3C7');
    expect(restored.hasFrontArcade).toBe(true);

    engA.roadManager.dispose();
    engB.roadManager.dispose();
  });

  it('2. Executes 3-phase Staged Construction (2.5s) with scaffolding & dust particles, and honors Instan toggle', () => {
    const scene = new THREE.Scene();
    const bm = new BuildingManager(scene);
    const bld = createSampleBuilding('bld_staged_25');

    let finished = false;
    bm.addBuilding(bld, {
      staged: true,
      onComplete: () => {
        finished = true;
      },
    });
    const grp = bm.getBuildingGroup(bld.id)!;

    expect(ConstructionAnimator.STAGED_CONSTRUCTION_DURATION_S).toBe(2.5);
    expect(constructionAnimator.isAnimating(grp)).toBe(true);

    // Phase 1: Foundation (t = 0.35s / 2.5s = 0.14)
    constructionAnimator.update(0.35);
    expect(constructionAnimator.getStagedPhase(grp)).toBe('foundation');
    expect(constructionAnimator.getActiveImpactPuffCount()).toBeGreaterThan(0);

    // Phase 2: Framing & Scaffolding (t = 1.25s / 2.5s = 0.50)
    constructionAnimator.update(0.90);
    expect(constructionAnimator.getStagedPhase(grp)).toBe('framing_scaffolding');
    expect(grp.getObjectByName('ConstructionScaffolding')?.visible).toBe(true);

    // Phase 3: Finished Facade & Roof (t = 2.05s / 2.5s = 0.82)
    constructionAnimator.update(0.80);
    expect(constructionAnimator.getStagedPhase(grp)).toBe('finished_facade_roof');

    // Complete at t = 2.60s (> 2.5s)
    constructionAnimator.update(0.55);
    expect(finished).toBe(true);
    expect(constructionAnimator.isAnimating(grp)).toBe(false);
    expect(grp.getObjectByName('ConstructionScaffolding')).toBeUndefined();

    // Now test Instan (Tanpa Tahap Konstruksi) toggle via useUIStore
    useUIStore.getState().setInstantConstruction(true);
    expect(constructionAnimator.instantConstruction).toBe(true);

    let instantDone = false;
    const bldInstant = createSampleBuilding('bld_instant_mode');
    bm.addBuilding(bldInstant, {
      staged: true,
      onComplete: () => {
        instantDone = true;
      },
    });
    const instantGrp = bm.getBuildingGroup(bldInstant.id)!;
    expect(instantDone).toBe(true);
    expect(constructionAnimator.isAnimating(instantGrp)).toBe(false);
    expect(instantGrp.getObjectByName('ConstructionScaffolding')).toBeUndefined();

    // Restore store toggle cleanly
    useUIStore.getState().setInstantConstruction(false);
  });

  it('3. Enables MAX_ACTIVE_CEILING_LIGHTS = 3 pooled warm 2700K PointLights (castShadow=false) for current room + 2 nearest rooms synced with [L]', () => {
    const scene = new THREE.Scene();
    const iis = InteriorInteractiveSystem.getInstance();
    iis.setScene(scene);

    expect(InteriorInteractiveSystem.MAX_ACTIVE_CEILING_LIGHTS).toBe(3);
    expect(iis.ceilingLightPool.length).toBe(3);
    for (const light of iis.ceilingLightPool) {
      expect(light.isPointLight).toBe(true);
      expect(light.castShadow).toBe(false);
      expect(light.color.getHex()).toBe(InteriorInteractiveSystem.WARM_CEILING_LIGHT_HEX);
      expect(light.visible).toBe(false);
    }

    // Register 5 rooms inside a building
    const rooms = [
      { id: 'room_far_a', minX: 20, maxX: 26, minZ: 20, maxZ: 26 },
      { id: 'room_current', minX: -2, maxX: 4, minZ: -2, maxZ: 4 },
      { id: 'room_near_1', minX: 4, maxX: 10, minZ: -2, maxZ: 4 },
      { id: 'room_near_2', minX: -2, maxX: 4, minZ: 4, maxZ: 10 },
      { id: 'room_far_b', minX: -26, maxX: -20, minZ: -26, maxZ: -20 },
    ];
    for (const r of rooms) {
      iis.registerFixture({
        id: r.id,
        buildingId: 'bld_lit_1',
        floorIndex: 0,
        roomType: 'living_room',
        bounds: { ...r, floorY: 0.35, height: 3.2 },
        isOccupied: r.id === 'room_current',
        fanSpeed: 0,
      });
    }

    // Player stands inside room_current with [L] light switch ON
    const playerPos = new THREE.Vector3(1.0, 2.0, 1.0);
    iis.ceilingLightMasterEnabled = true;
    iis.activeIndoorBuildingId = 'bld_lit_1';
    iis.update(0.05, playerPos, true, true, 'bld_lit_1');

    expect(iis.getActiveCeilingLightCount()).toBe(3);
    // Light #0 MUST illuminate current room (center x=1, z=1) with highest intensity
    expect(iis.ceilingLightPool[0].position.x).toBeCloseTo(1.0, 1);
    expect(iis.ceilingLightPool[0].position.z).toBeCloseTo(1.0, 1);
    expect(iis.ceilingLightPool[0].intensity).toBeGreaterThan(iis.ceilingLightPool[1].intensity);
    // Lights #1 and #2 illuminate the 2 nearest rooms (NOT room_far_a at 23,23 or room_far_b at -23,-23)
    for (const l of iis.ceilingLightPool) {
      expect(l.visible).toBe(true);
      expect(l.castShadow).toBe(false);
      expect(Math.hypot(l.position.x - 1, l.position.z - 1)).toBeLessThan(12.0);
    }

    // Turning [L] OFF immediately extinguishes all 3 ceiling PointLights
    iis.update(0.05, playerPos, true, false, 'bld_lit_1');
    expect(iis.getActiveCeilingLightCount()).toBe(0);

    // Exiting First-Person mode also guarantees 0 active ceiling PointLights
    iis.update(0.05, playerPos, false, true, 'bld_lit_1');
    expect(iis.getActiveCeilingLightCount()).toBe(0);
  });

  it('4. Exposes [Renovasi] popover options and Instan construction toggle in UI with 0 Unicode emojis', () => {
    const pillSrc = fs.readFileSync(path.resolve('src/ui/components/ContextualObjectPill.tsx'), 'utf8');
    const settingsSrc = fs.readFileSync(path.resolve('src/ui/components/SettingsModal.tsx'), 'utf8');

    expect(pillSrc).toContain('Renovasi');
    expect(pillSrc).toContain('Tipe Atap Nusantara');
    expect(pillSrc).toContain('Joglo');
    expect(pillSrc).toContain('Limasan');
    expect(pillSrc).toContain('Pelana');
    expect(pillSrc).toContain('Dak Tropis');
    expect(pillSrc).toContain('Material Fasad');
    expect(pillSrc).toContain('Batu Alam');
    expect(pillSrc).toContain('Kanopi / Teras Depan');

    expect(settingsSrc).toContain('Instan (Tanpa Tahap Konstruksi)');

    const emojiRegex = /[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/u;
    expect(emojiRegex.test(pillSrc)).toBe(false);
    expect(emojiRegex.test(settingsSrc)).toBe(false);
  });

  it('5. Regression: live [Renovasi] genuinely updates 3D roof geometry (Joglo/Limasan/Pelana/Dak Tropis on house_36 & ruko_3fl), builds/removes front canopy (hasFrontArcade), and notifies UI on Undo', () => {
    const scene = new THREE.Scene();
    const bm = new BuildingManager(scene);
    let selectionNotifies = 0;
    const eng = createSerializerEngine(scene, bm);
    eng.onSelectionChanged = () => {
      selectionNotifies++;
    };

    const house36: BuildingInstance = {
      id: 'house_36_renov',
      presetKey: 'house_36',
      name: 'Rumah Tipe 36',
      category: 'residential',
      position: new THREE.Vector3(0, 0, 0),
      rotationY: 0,
      width: 6,
      length: 6,
      floorCount: 1,
      floorHeight: 3.4,
      roofType: 'flat_parapet',
      roofOverhang: 0.8,
      wallMaterial: 'plaster',
      wallColor: '#F8FAFC',
      roofMaterial: 'clay_tile',
      hasFrontArcade: false,
    };
    bm.addBuilding(house36, { skipAnimation: true });

    const measureRoofMaxY = (obj: THREE.Object3D): number => {
      obj.updateMatrixWorld(true);
      const crown = obj.getObjectByName('SubPart_roof_crown') || obj;
      return new THREE.Box3().setFromObject(crown).max.y;
    };

    const countGroupVertices = (obj: THREE.Object3D): number => {
      let verts = 0;
      obj.traverse((ch) => {
        if ((ch as THREE.Mesh).isMesh) {
          const pos = (ch as THREE.Mesh).geometry?.attributes?.position;
          if (pos) verts += pos.count;
        }
      });
      return verts;
    };

    // A. Cache key must differentiate hasFrontArcade and physically add/remove 3D canopy/teras geometry vertices
    const keyNoCanopy = PrefabMeshBuilder.getCacheKey(house36);
    const vertsNoCanopy = countGroupVertices(bm.getBuildingGroup(house36.id)!);
    const maxYFlat = measureRoofMaxY(bm.getBuildingGroup(house36.id)!);

    const canopyCmd = new UpdateBuildingParamCommand(
      eng,
      house36.id,
      { hasFrontArcade: false },
      { hasFrontArcade: true },
      'Pasang Kanopi/Teras'
    );
    canopyCmd.execute();
    const keyWithCanopy = PrefabMeshBuilder.getCacheKey(house36);
    expect(keyWithCanopy).not.toBe(keyNoCanopy);
    const vertsWithCanopy = countGroupVertices(bm.getBuildingGroup(house36.id)!);
    expect(vertsWithCanopy).toBeGreaterThan(vertsNoCanopy + 100);

    const notifiesBeforeUndo = selectionNotifies;
    canopyCmd.undo();
    expect(selectionNotifies).toBeGreaterThan(notifiesBeforeUndo);
    const vertsAfterUndo = countGroupVertices(bm.getBuildingGroup(house36.id)!);
    expect(vertsAfterUndo).toBe(vertsNoCanopy);

    // B. Renovating house_36 roof from flat_parapet -> limasan -> joglo genuinely changes 3D roof crown height!
    const limasanCmd = new UpdateBuildingParamCommand(
      eng,
      house36.id,
      { roofType: 'flat_parapet' },
      { roofType: 'limasan' }
    );
    limasanCmd.execute();
    const maxYLimasan = measureRoofMaxY(bm.getBuildingGroup(house36.id)!);
    expect(maxYLimasan).toBeGreaterThan(maxYFlat + 0.5);

    const jogloCmd = new UpdateBuildingParamCommand(
      eng,
      house36.id,
      { roofType: 'limasan' },
      { roofType: 'joglo' }
    );
    jogloCmd.execute();
    const maxYJoglo = measureRoofMaxY(bm.getBuildingGroup(house36.id)!);
    expect(maxYJoglo).toBeGreaterThan(maxYLimasan + 0.3);

    // C. Renovating ruko_3fl roof from flat_parapet -> joglo genuinely adds Joglo roof crown instead of staying flat
    const ruko: BuildingInstance = {
      id: 'ruko_3fl_renov',
      presetKey: 'ruko_3fl',
      name: 'Ruko 3 Lantai',
      category: 'commercial',
      position: new THREE.Vector3(20, 0, 0),
      rotationY: 0,
      width: 6,
      length: 12,
      floorCount: 3,
      floorHeight: 3.6,
      roofType: 'flat_parapet',
      roofOverhang: 0.6,
      wallMaterial: 'plaster',
      wallColor: '#F8FAFC',
      roofMaterial: 'clay_tile',
      hasFrontArcade: false,
    };
    bm.addBuilding(ruko, { skipAnimation: true });
    const rukoFlatY = measureRoofMaxY(bm.getBuildingGroup(ruko.id)!);

    const rukoJogloCmd = new UpdateBuildingParamCommand(
      eng,
      ruko.id,
      { roofType: 'flat_parapet', wallMaterial: 'plaster' },
      { roofType: 'joglo', wallMaterial: 'stone' }
    );
    rukoJogloCmd.execute();
    const rukoJogloY = measureRoofMaxY(bm.getBuildingGroup(ruko.id)!);
    expect(rukoJogloY).toBeGreaterThan(rukoFlatY + 1.0);

    eng.roadManager.dispose();
  });
});
