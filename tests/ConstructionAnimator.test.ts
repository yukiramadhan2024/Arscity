import { describe, it, expect, beforeEach, vi } from 'vitest';
import * as THREE from 'three';
import { ConstructionAnimator, constructionAnimator } from '../src/core/ConstructionAnimator';
import { BuildingManager } from '../src/buildings/BuildingManager';
import { RoadManager } from '../src/roads/RoadManager';
import { LandscapeManager } from '../src/world/LandscapeManager';
import { CitySerializer } from '../src/io/CitySerializer';
import { PlaceFurnitureCommand, DuplicateDistrictCommand } from '../src/core/commands/CityCommands';
import { BuildingInstance } from '../src/buildings/PrefabTypes';
import { proceduralAudio } from '../src/audio/ProceduralAudio';

describe('ConstructionAnimator & 4-Phase Architectural Choreography (Tahap 1-5)', () => {
  let scene: THREE.Scene;
  let animator: ConstructionAnimator;

  beforeEach(() => {
    scene = new THREE.Scene();
    animator = new ConstructionAnimator();
    constructionAnimator.clear();
  });

  it('1. animateBuildingConstruction executes 4-phase choreography (0 -> 1.0), cleans up scaffolding & dust ring, restores scale (1,1,1) & clippingPlanes=null, and invokes onComplete', () => {
    const buildingManager = new BuildingManager(scene);
    const bld: BuildingInstance = {
      id: 'bld_choreo_1',
      presetKey: 'joglo_heritage',
      name: 'Pendopo Joglo',
      category: 'public',
      position: new THREE.Vector3(10, 0, 15),
      rotationY: 0,
      width: 12,
      length: 14,
      floorCount: 3,
      floorHeight: 3.4,
      roofType: 'joglo',
      roofOverhang: 0.8,
      wallMaterial: 'wood',
      wallColor: '#F8FAFC',
      roofMaterial: 'clay_tile',
    };

    let completed = false;
    buildingManager.addBuilding(bld, {
      duration: 1.1,
      onComplete: () => {
        completed = true;
      },
    });

    const buildingGroup = buildingManager.getBuildingGroup(bld.id)!;
    expect(buildingGroup).toBeDefined();
    expect(constructionAnimator.isAnimating(buildingGroup)).toBe(true);
    expect(constructionAnimator.getProgress(buildingGroup)).toBe(0);

    // Temporary CAD scaffolding and pastel dust ring must be attached during animation
    const scaffoldingDuring = buildingGroup.getObjectByName('ConstructionScaffolding');
    const dustRingDuring = buildingGroup.getObjectByName('ConstructionDustRing');
    expect(scaffoldingDuring).toBeDefined();
    expect(dustRingDuring).toBeDefined();

    // Advance into Phase 1 & Phase 2 (t = 0.33s, progress ~ 0.30)
    constructionAnimator.update(0.33);
    const progPhase2 = constructionAnimator.getProgress(buildingGroup)!;
    expect(progPhase2).toBeGreaterThan(0.25);
    expect(progPhase2).toBeLessThan(0.5);

    // Verify vertical clipping plane is active on structural body during Phase 2
    const structureGroup = buildingGroup.getObjectByName('SubPart_main_tower');
    expect(structureGroup).toBeDefined();
    let hasActiveClippingPlane = false;
    structureGroup!.traverse((child) => {
      if ((child as THREE.Mesh).isMesh) {
        const mat = (child as THREE.Mesh).material as THREE.Material;
        if (mat.clippingPlanes && mat.clippingPlanes.length > 0) {
          hasActiveClippingPlane = true;
        }
      }
    });
    expect(hasActiveClippingPlane).toBe(true);

    // Advance into Phase 3 (Roof Drop-Lock, t = 0.80s, progress ~ 0.72)
    constructionAnimator.update(0.47);
    const progPhase3 = constructionAnimator.getProgress(buildingGroup)!;
    expect(progPhase3).toBeGreaterThan(0.65);
    expect(progPhase3).toBeLessThan(0.95);
    const roofGroup = buildingGroup.getObjectByName('SubPart_roof_crown');
    expect(roofGroup).toBeDefined();
    expect(roofGroup!.visible).toBe(true);
    expect(roofGroup!.position.y).toBeGreaterThan(0);

    // Advance past completion (total > 1.10s)
    constructionAnimator.update(0.40);
    expect(completed).toBe(true);
    expect(constructionAnimator.isAnimating(buildingGroup)).toBe(false);

    // Scaffolding and dust ring must be detached and returned to pool
    expect(buildingGroup.getObjectByName('ConstructionScaffolding')).toBeUndefined();
    expect(buildingGroup.getObjectByName('ConstructionDustRing')).toBeUndefined();
    expect(constructionAnimator.getPoolSizes().scaffoldingPoolSize).toBeGreaterThanOrEqual(1);
    expect(constructionAnimator.getPoolSizes().dustPoolSize).toBeGreaterThanOrEqual(1);

    // Scale and position of all sub-parts must be restored to exact final values
    expect(buildingGroup.scale.x).toBeCloseTo(1, 5);
    expect(buildingGroup.scale.y).toBeCloseTo(1, 5);
    expect(buildingGroup.scale.z).toBeCloseTo(1, 5);
    expect(roofGroup!.position.y).toBeCloseTo(0, 5);
    expect(roofGroup!.scale.x).toBeCloseTo(1, 5);
    expect(roofGroup!.scale.y).toBeCloseTo(1, 5);
    expect(roofGroup!.scale.z).toBeCloseTo(1, 5);

    // Clipping planes must be cleared (null) on all child materials
    buildingGroup.traverse((child) => {
      if ((child as THREE.Mesh).isMesh) {
        const mat = (child as THREE.Mesh).material;
        if (Array.isArray(mat)) {
          mat.forEach((m) => expect(m.clippingPlanes).toBeNull());
        } else if (mat) {
          expect(mat.clippingPlanes).toBeNull();
        }
      }
    });
  });

  it('2. Matrix freezing (matrixAutoUpdate = false) is ONLY active after animation finishes, not while running', () => {
    const buildingManager = new BuildingManager(scene);
    const bld: BuildingInstance = {
      id: 'bld_matrix_lifecycle',
      presetKey: 'minimalist_type_45',
      name: 'Rumah Minimalis 45',
      category: 'residential',
      position: new THREE.Vector3(0, 0, 0),
      rotationY: 0,
      width: 8,
      length: 12,
      floorCount: 2,
      floorHeight: 3.2,
      roofType: 'gable',
      roofOverhang: 0.6,
      wallMaterial: 'plaster',
      wallColor: '#F8FAFC',
      roofMaterial: 'clay_tile',
    };

    buildingManager.addBuilding(bld, { duration: 1.0 });
    const buildingGroup = buildingManager.getBuildingGroup(bld.id)!;

    // Immediately upon entering ConstructionAnimator and during update(dt), matrixAutoUpdate MUST be true
    expect(buildingGroup.matrixAutoUpdate).toBe(true);
    constructionAnimator.update(0.25);
    expect(buildingGroup.matrixAutoUpdate).toBe(true);

    const roofSub = buildingGroup.getObjectByName('SubPart_roof_crown')!;
    const plinthSub = buildingGroup.getObjectByName('SubPart_podium_base')!;
    expect(roofSub.matrixAutoUpdate).toBe(true);
    expect(plinthSub.matrixAutoUpdate).toBe(true);

    //Mid-animation check (progress = 0.60)
    constructionAnimator.update(0.35);
    expect(constructionAnimator.isAnimating(buildingGroup)).toBe(true);
    expect(buildingGroup.matrixAutoUpdate).toBe(true);

    // Finish animation (progress >= 1.0)
    constructionAnimator.update(0.50);
    expect(constructionAnimator.isAnimating(buildingGroup)).toBe(false);

    // Now static hierarchy must be frozen (matrixAutoUpdate = false) for 144 FPS CPU savings
    expect(buildingGroup.matrixAutoUpdate).toBe(false);
    const exterior = buildingGroup.getObjectByName('ExteriorShell')!;
    exterior.traverse((child) => {
      if ((child as THREE.Mesh).isMesh && !child.userData?.isAnimated) {
        expect(child.matrixAutoUpdate).toBe(false);
      }
    });
  });

  it('3. CitySerializer.deserialize loads buildings instantaneously with { skipAnimation: true } and leaves zero construction scaffolding', () => {
    const mockEngine: any = {
      scene,
      terrain: {
        size: 256,
        segments: 64,
        getHeightAt: () => 0,
        resetFlat: vi.fn(),
        restoreElevations: vi.fn(),
      },
      roadManager: new RoadManager(scene),
      lotManager: {
        lots: new Map(),
        removeLot: vi.fn(),
        rebuildLotMesh: vi.fn(),
        evaluateAllLots: vi.fn(),
      },
      buildingManager: new BuildingManager(scene),
      landscapeManager: new LandscapeManager(scene),
      setTimeOfDay: vi.fn(),
      setWeather: vi.fn(),
    };

    const saveData = {
      version: '1.0.0',
      timestamp: new Date().toISOString(),
      cityTitle: 'Kota Uji Arscity',
      environment: {
        timeOfDay: 10.5,
        dayOfYear: 120,
        weather: 'cerah',
      },
      roads: {
        nodes: [],
        edges: [],
      },
      lots: [],
      buildings: [
        {
          id: 'bld_saved_1',
          presetKey: 'ruko_3_floor',
          name: 'Ruko Komersial',
          category: 'commercial',
          position: [20, 0, -10],
          rotationY: 0,
          width: 6,
          length: 15,
          floorCount: 3,
          floorHeight: 3.5,
          roofType: 'flat',
          roofOverhang: 0.4,
          wallMaterial: 'concrete',
          wallColor: '#F8FAFC',
          roofMaterial: 'concrete_flat',
        },
      ],
      landscape: [
        {
          id: 'land_saved_1',
          type: 'tree_tabebuya_pink',
          position: [12, 0, 8],
          radius: 3.0,
          rotationY: 0,
        },
      ],
    };

    const res = CitySerializer.deserialize(mockEngine, saveData);
    expect(res.success).toBe(true);

    // Zero active construction animations after deserializing saved city
    expect(constructionAnimator.activeCount).toBe(0);

    const bldGroup = mockEngine.buildingManager.getBuildingGroup('bld_saved_1')!;
    expect(bldGroup).toBeDefined();
    expect(bldGroup.getObjectByName('ConstructionScaffolding')).toBeUndefined();
    expect(bldGroup.getObjectByName('ConstructionDustRing')).toBeUndefined();
    expect(bldGroup.scale.y).toBeCloseTo(1.0, 5);
    expect(bldGroup.matrixAutoUpdate).toBe(false);
  });

  it('4. animateFurnitureDrop keeps all furniture materials 100% opaque (transparent === false) from t=0 and lands on exact target floor coordinate', () => {
    const buildingManager = new BuildingManager(scene);
    const bld: BuildingInstance = {
      id: 'bld_fp_fur',
      presetKey: 'house_36',
      name: 'Rumah Tipe 36',
      category: 'residential',
      position: new THREE.Vector3(0, 0, 0),
      rotationY: 0,
      width: 10,
      length: 10,
      floorCount: 1,
      floorHeight: 3.2,
      roofType: 'gable',
      roofOverhang: 0.6,
      wallMaterial: 'plaster',
      wallColor: '#FFFFFF',
      roofMaterial: 'clay_tile',
    };
    buildingManager.addBuilding(bld, { skipAnimation: true });

    const mockEngine: any = {
      buildingManager,
      lotManager: { evaluateAllLots: vi.fn() },
    };

    const targetFloorY = 0.36;
    const cmd = new PlaceFurnitureCommand(mockEngine, bld.id, {
      id: 'fur_sofa_test',
      type: 'sofa_l',
      name: 'Sofa L-Shape',
      position: [1.5, targetFloorY, -2.0],
      rotationY: Math.PI / 2,
      floorIndex: 1,
      slot: 'floor',
      isGroupLocalY: true,
    });
    cmd.execute();

    const bldGroup = buildingManager.getBuildingGroup(bld.id)!;
    const dynFurGroup = bldGroup.getObjectByName('DynamicFurnitureGroup')!;
    const furMesh = dynFurGroup.getObjectByName('PlacedFurniture_fur_sofa_test') as THREE.Group;
    expect(furMesh).toBeDefined();
    expect(constructionAnimator.isAnimating(furMesh)).toBe(true);

    // At t=0: furniture starts elevated at targetY + 0.22m and all materials are 100% opaque
    expect(furMesh.position.y).toBeCloseTo(targetFloorY + 0.22, 3);
    furMesh.traverse((child) => {
      if ((child as THREE.Mesh).isMesh) {
        const mat = (child as THREE.Mesh).material as THREE.Material;
        expect(mat.transparent).toBe(false);
        expect(mat.opacity).toBe(1.0);
      }
    });

    // Mid-drop at t = 0.15s: still 100% opaque
    constructionAnimator.update(0.15);
    furMesh.traverse((child) => {
      if ((child as THREE.Mesh).isMesh) {
        const mat = (child as THREE.Mesh).material as THREE.Material;
        expect(mat.transparent).toBe(false);
        expect(mat.opacity).toBe(1.0);
      }
    });

    // Finish drop at t = 0.40s (> 0.35s duration): lands on exact target coordinates
    constructionAnimator.update(0.25);
    expect(constructionAnimator.isAnimating(furMesh)).toBe(false);
    expect(furMesh.position.x).toBeCloseTo(1.5, 5);
    expect(furMesh.position.y).toBeCloseTo(targetFloorY, 5);
    expect(furMesh.position.z).toBeCloseTo(-2.0, 5);
    expect(furMesh.scale.x).toBeCloseTo(1.0, 5);
    expect(furMesh.scale.y).toBeCloseTo(1.0, 5);
    expect(furMesh.scale.z).toBeCloseTo(1.0, 5);
  });

  it('5. Domino wave stagger (delay: index * 0.06s) sequences district duplication & road/landscape animations cleanly', () => {
    const buildingManager = new BuildingManager(scene);
    const b1: BuildingInstance = {
      id: 'b_orig_1',
      presetKey: 'house_36',
      name: 'Rumah 1',
      category: 'residential',
      position: new THREE.Vector3(0, 0, 0),
      rotationY: 0,
      width: 6,
      length: 10,
      floorCount: 1,
      floorHeight: 3.2,
      roofType: 'gable',
      roofOverhang: 0.5,
      wallMaterial: 'plaster',
      wallColor: '#F8FAFC',
      roofMaterial: 'clay_tile',
    };
    const b2: BuildingInstance = {
      ...b1,
      id: 'b_orig_2',
      name: 'Rumah 2',
      position: new THREE.Vector3(8, 0, 0),
    };
    buildingManager.addBuilding(b1, { skipAnimation: true });
    buildingManager.addBuilding(b2, { skipAnimation: true });

    const mockEngine: any = {
      buildingManager,
      lotManager: { evaluateAllLots: vi.fn() },
      terrain: { getHeightAt: () => 0, restoreElevations: vi.fn() },
    };

    const dupCmd = new DuplicateDistrictCommand(
      mockEngine,
      ['b_orig_1', 'b_orig_2'],
      new THREE.Vector3(0, 0, 16)
    );
    dupCmd.execute();

    const [dupId1, dupId2] = dupCmd.duplicatedBuildingIds;
    const grp1 = buildingManager.getBuildingGroup(dupId1)!;
    const grp2 = buildingManager.getBuildingGroup(dupId2)!;

    // Advance 0.03s: first building is already progressing (> 0), second building is still waiting on its 0.06s delay (progress === 0)
    constructionAnimator.update(0.03);
    expect(constructionAnimator.getProgress(grp1)).toBeGreaterThan(0);
    expect(constructionAnimator.getProgress(grp2)).toBe(0);

    // Advance 1.2s: both finish
    constructionAnimator.update(1.2);
    expect(constructionAnimator.isAnimating(grp1)).toBe(false);
    expect(constructionAnimator.isAnimating(grp2)).toBe(false);

    // Verify road and landscape animations also complete cleanly
    const roadManager = new RoadManager(scene);
    const edge = roadManager.addRoad(
      new THREE.Vector3(0, 0, 0),
      new THREE.Vector3(25, 0, 0),
      'collector'
    )!;
    const roadGroup = roadManager.getEdgeGroup(edge.id)!;
    expect(constructionAnimator.isAnimating(roadGroup)).toBe(true);

    const landscapeManager = new LandscapeManager(scene);
    const treeItem = landscapeManager.createItem('tree_tabebuya_pink', new THREE.Vector3(5, 0, 5));
    const treeGroup = landscapeManager.getItemGroup(treeItem.id)!;
    expect(constructionAnimator.isAnimating(treeGroup)).toBe(true);

    constructionAnimator.update(0.70);
    expect(constructionAnimator.isAnimating(roadGroup)).toBe(false);
    expect(constructionAnimator.isAnimating(treeGroup)).toBe(false);
    expect(roadGroup.position.y).toBeCloseTo(0, 5);
    expect(treeGroup.scale.x).toBeCloseTo(1, 5);
    expect(treeGroup.matrixAutoUpdate).toBe(false);
  });

  it('6. ProceduralAudio.playConstructionSequence synthesizes 95 Hz foundation thud, pentatonic floor arpeggio, and 0.75s roof lock chord', () => {
    const oscFreqs: number[] = [];
    const mockCtx: any = {
      currentTime: 10.0,
      state: 'running',
      createOscillator: vi.fn(() => {
        const osc: any = {
          type: 'sine',
          frequency: {
            setValueAtTime: vi.fn((hz: number) => oscFreqs.push(Math.round(hz))),
            exponentialRampToValueAtTime: vi.fn(),
          },
          connect: vi.fn(),
          start: vi.fn(),
          stop: vi.fn(),
        };
        return osc;
      }),
      createGain: vi.fn(() => ({
        gain: {
          setValueAtTime: vi.fn(),
          linearRampToValueAtTime: vi.fn(),
          exponentialRampToValueAtTime: vi.fn(),
        },
        connect: vi.fn(),
      })),
    };

    const prevCtx = (proceduralAudio as any).ctx;
    const prevEnabled = proceduralAudio.enabled;
    try {
      (proceduralAudio as any).ctx = mockCtx;
      proceduralAudio.enabled = true;

      proceduralAudio.playConstructionSequence(4, 'residential');

      // 95 Hz bass thud at t=0 + 4 pentatonic notes (262, 294, 330, 392) + tectonic lock click + chord
      expect(oscFreqs).toContain(95);
      expect(oscFreqs).toContain(262); // C4
      expect(oscFreqs).toContain(294); // D4
      expect(oscFreqs).toContain(330); // E4
      expect(oscFreqs).toContain(392); // G4
    } finally {
      (proceduralAudio as any).ctx = prevCtx;
      proceduralAudio.enabled = prevEnabled;
    }
  });

  it('7. Isolates per-mesh clipping planes so shared MaterialLibrary / RoadGeometryBuilder materials never clip existing buildings, roof crowns, or concurrent animations', () => {
    const buildingManager = new BuildingManager(scene);

    // 1. Place an existing completed building using plaster / clay_tile
    const existingBld: BuildingInstance = {
      id: 'bld_existing_static',
      presetKey: 'minimalist_type_45',
      name: 'Rumah Statis',
      category: 'residential',
      position: new THREE.Vector3(-20, 0, 0),
      rotationY: 0,
      width: 8,
      length: 12,
      floorCount: 2,
      floorHeight: 3.2,
      roofType: 'gable',
      roofOverhang: 0.6,
      wallMaterial: 'plaster',
      wallColor: '#F8FAFC',
      roofMaterial: 'clay_tile',
    };
    buildingManager.addBuilding(existingBld, { skipAnimation: true });
    const existingGrp = buildingManager.getBuildingGroup(existingBld.id)!;

    // 2. Place two staggered new buildings sharing the exact same wall/frame/glass materials
    const newBld1: BuildingInstance = {
      ...existingBld,
      id: 'bld_concurrent_1',
      position: new THREE.Vector3(0, 0, 0),
    };
    const newBld2: BuildingInstance = {
      ...existingBld,
      id: 'bld_concurrent_2',
      position: new THREE.Vector3(20, 10, 0), // Higher Y to verify independent clipPlane.constant
    };

    buildingManager.addBuilding(newBld1, { duration: 1.0, delay: 0 });
    buildingManager.addBuilding(newBld2, { duration: 1.0, delay: 0.2 });

    const newGrp1 = buildingManager.getBuildingGroup(newBld1.id)!;
    const newGrp2 = buildingManager.getBuildingGroup(newBld2.id)!;

    // Step to t = 0.45s: both newGrp1 (progress=0.45) and newGrp2 (progress=0.25) are in Phase 2
    constructionAnimator.update(0.45);

    // Existing static building MUST have zero clippingPlanes on all its meshes
    existingGrp.traverse((child) => {
      if ((child as THREE.Mesh).isMesh) {
        const mats = Array.isArray((child as THREE.Mesh).material)
          ? ((child as THREE.Mesh).material as THREE.Material[])
          : [(child as THREE.Mesh).material as THREE.Material];
        for (const mat of mats) {
          if (mat) expect(mat.clippingPlanes).toBeNull();
        }
      }
    });

    // Roof crown and podium base of animating building MUST NOT be clipped by the wall's clipping plane
    const roofCrown1 = newGrp1.getObjectByName('SubPart_roof_crown')!;
    roofCrown1.traverse((child) => {
      if ((child as THREE.Mesh).isMesh) {
        const mats = Array.isArray((child as THREE.Mesh).material)
          ? ((child as THREE.Mesh).material as THREE.Material[])
          : [(child as THREE.Mesh).material as THREE.Material];
        for (const mat of mats) {
          if (mat) expect(mat.clippingPlanes).toBeNull();
        }
      }
    });

    // Concurrent buildings 1 and 2 must have distinct clipping plane constants matching their own elevation/progress
    let clipConst1: number | null = null;
    let clipConst2: number | null = null;
    newGrp1.getObjectByName('SubPart_main_tower')!.traverse((child) => {
      if ((child as THREE.Mesh).isMesh) {
        const mats = Array.isArray((child as THREE.Mesh).material)
          ? ((child as THREE.Mesh).material as THREE.Material[])
          : [(child as THREE.Mesh).material as THREE.Material];
        for (const mat of mats) {
          if (mat?.clippingPlanes && mat.clippingPlanes.length > 0) {
            clipConst1 = mat.clippingPlanes[0].constant;
          }
        }
      }
    });
    newGrp2.getObjectByName('SubPart_main_tower')!.traverse((child) => {
      if ((child as THREE.Mesh).isMesh) {
        const mats = Array.isArray((child as THREE.Mesh).material)
          ? ((child as THREE.Mesh).material as THREE.Material[])
          : [(child as THREE.Mesh).material as THREE.Material];
        for (const mat of mats) {
          if (mat?.clippingPlanes && mat.clippingPlanes.length > 0) {
            clipConst2 = mat.clippingPlanes[0].constant;
          }
        }
      }
    });
    expect(clipConst1).not.toBeNull();
    expect(clipConst2).not.toBeNull();
    expect(clipConst1).not.toBeCloseTo(clipConst2!, 2);

    // Step another 0.60s (total 1.05s): newGrp1 finishes, while newGrp2 (elapsed 0.85s) is still animating!
    constructionAnimator.update(0.60);
    expect(constructionAnimator.isAnimating(newGrp1)).toBe(false);
    expect(constructionAnimator.isAnimating(newGrp2)).toBe(true);

    // newGrp2 must STILL have its active clipping plane even after newGrp1 finalized and restored its shared materials!
    let stillHasClip2 = false;
    newGrp2.getObjectByName('SubPart_main_tower')!.traverse((child) => {
      if ((child as THREE.Mesh).isMesh) {
        const mats = Array.isArray((child as THREE.Mesh).material)
          ? ((child as THREE.Mesh).material as THREE.Material[])
          : [(child as THREE.Mesh).material as THREE.Material];
        for (const mat of mats) {
          if (mat?.clippingPlanes && mat.clippingPlanes.length > 0) {
            stillHasClip2 = true;
          }
        }
      }
    });
    expect(stillHasClip2).toBe(true);

    // Finish newGrp2 and verify shared material reference restoration
    constructionAnimator.update(0.25);
    expect(constructionAnimator.isAnimating(newGrp2)).toBe(false);

    // Also verify RoadManager shared material isolation
    const roadManager = new RoadManager(scene);
    const road1 = roadManager.addRoad(new THREE.Vector3(0, 0, 0), new THREE.Vector3(20, 0, 0), 'local')!;
    constructionAnimator.update(0.70); // finish road1
    const roadGrp1 = roadManager.getEdgeGroup(road1.id)!;

    const road2 = roadManager.addRoad(new THREE.Vector3(0, 0, 20), new THREE.Vector3(20, 0, 20), 'local')!;
    const roadGrp2 = roadManager.getEdgeGroup(road2.id)!;
    constructionAnimator.update(0.20); // road2 mid-sweep

    roadGrp1.traverse((child) => {
      if ((child as THREE.Mesh).isMesh) {
        const mats = Array.isArray((child as THREE.Mesh).material)
          ? ((child as THREE.Mesh).material as THREE.Material[])
          : [(child as THREE.Mesh).material as THREE.Material];
        for (const mat of mats) {
          if (mat) expect(mat.clippingPlanes).toBeNull();
        }
      }
    });
    let road2HasClip = false;
    roadGrp2.traverse((child) => {
      if ((child as THREE.Mesh).isMesh) {
        const mats = Array.isArray((child as THREE.Mesh).material)
          ? ((child as THREE.Mesh).material as THREE.Material[])
          : [(child as THREE.Mesh).material as THREE.Material];
        for (const mat of mats) {
          if (mat?.clippingPlanes && mat.clippingPlanes.length > 0) {
            road2HasClip = true;
          }
        }
      }
    });
    expect(road2HasClip).toBe(true);
  });

  it('8. BuildingManager.updateLOD and applyBuildingZoneVisibility preserve 4-phase visibility and cloned clipping materials while animating, and mid-animation removal cleans up cleanly', () => {
    const buildingManager = new BuildingManager(scene);
    const bld: BuildingInstance = {
      id: 'bld_lod_mid_anim',
      presetKey: 'office_tower_glass',
      name: 'Menara Kaca LOD Mid Anim',
      category: 'commercial',
      position: new THREE.Vector3(0, 0, 0),
      rotationY: 0,
      width: 14,
      length: 14,
      floorCount: 6,
      floorHeight: 3.5,
      roofType: 'flat',
      roofOverhang: 0.4,
      wallMaterial: 'concrete',
      wallColor: '#DBF2FC',
      roofMaterial: 'concrete',
    };

    buildingManager.addBuilding(bld, { duration: 1.0 });
    const grp = buildingManager.getBuildingGroup(bld.id)!;

    // Advance to Phase 2 (progress = 0.30): DetailPropsGroup must be hidden by Phase 4 rule
    constructionAnimator.update(0.30);
    const detailProps = grp.getObjectByName('DetailPropsGroup')!;
    expect(detailProps).toBeDefined();
    expect(detailProps.visible).toBe(false);

    // Run updateLOD and applyBuildingZoneVisibility mid-animation (as Engine.loop does every 6 frames)
    buildingManager.updateLOD(new THREE.Vector3(0, 15, 15), 'orbit');
    buildingManager.applyBuildingZoneVisibility(grp, 0);

    // DetailPropsGroup must STILL be hidden at progress = 0.30, and structural tower meshes must retain their clipping plane
    expect(detailProps.visible).toBe(false);
    let mainTowerHasClip = false;
    grp.getObjectByName('SubPart_main_tower')!.traverse((child) => {
      if ((child as THREE.Mesh).isMesh) {
        const mats = Array.isArray((child as THREE.Mesh).material)
          ? ((child as THREE.Mesh).material as THREE.Material[])
          : [(child as THREE.Mesh).material as THREE.Material];
        for (const mat of mats) {
          if (mat?.clippingPlanes && mat.clippingPlanes.length === 1) {
            mainTowerHasClip = true;
          }
        }
      }
    });
    expect(mainTowerHasClip).toBe(true);

    // Demolish/remove building mid-animation and verify clean cancellation and pool return
    buildingManager.removeBuilding(bld.id);
    expect(constructionAnimator.isAnimating(grp)).toBe(false);
    expect(constructionAnimator.getPoolSizes().scaffoldingPoolSize).toBeGreaterThanOrEqual(1);
    expect(constructionAnimator.getPoolSizes().dustPoolSize).toBeGreaterThanOrEqual(1);
  });
});
