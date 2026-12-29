import { describe, it, expect, beforeEach } from 'vitest';
import * as fs from 'fs';
import * as path from 'path';
import * as THREE from 'three';
import { PrefabMeshBuilder, CachedMeshTemplate } from '../src/buildings/PrefabMeshBuilder';
import { BuildingCatalogRegistry } from '../src/buildings/BuildingCatalogRegistry';
import { BuildingInstance } from '../src/buildings/PrefabTypes';
import { MaterialLibrary } from '../src/materials/MaterialLibrary';
import { InteriorInteractiveSystem } from '../src/buildings/InteriorInteractiveSystem';

const ROOT_DIR = path.resolve(__dirname, '..');
const FACADE_PATH = path.join(ROOT_DIR, 'src/buildings/PrefabMeshBuilder.ts');
const PREFAB_DIR = path.join(ROOT_DIR, 'src/buildings/prefab');

const EXPECTED_SUBMODULES = [
  'PrefabShared.ts',
  'PrefabRoofHelpers.ts',
  'PrefabMeshConsolidator.ts',
  'PrefabInteriorAttachments.ts',
  'ResidentialPrefabBuilders.ts',
  'CommercialSkyscraperBuilders.ts',
  'CivicPrefabBuilders.ts',
  'CommercialArchetypeBuilders.ts',
  'CivicLandmarkArchetypeBuilders.ts',
];

function makeBuilding(overrides: Partial<BuildingInstance> = {}): BuildingInstance {
  return {
    id: `v140_bld_${Math.random().toString(36).slice(2, 8)}`,
    presetKey: 'house_36',
    name: 'Uji Modular Prefab',
    category: 'residential',
    position: new THREE.Vector3(0, 0, 0),
    rotationY: 0,
    width: 10,
    length: 10,
    floorCount: 1,
    floorHeight: 3.5,
    roofType: 'hip',
    roofOverhang: 1.2,
    wallMaterial: 'plaster',
    wallColor: '#f8fafc',
    roofMaterial: 'clay_tile',
    ...overrides,
  };
}

function inspectGroupGeometry(root: THREE.Object3D): {
  meshCount: number;
  vertexCount: number;
  nanCoords: number;
  bbox: THREE.Box3;
} {
  root.updateMatrixWorld(true);
  let meshCount = 0;
  let vertexCount = 0;
  let nanCoords = 0;

  root.traverse((obj) => {
    if (!(obj as THREE.Mesh).isMesh) return;
    const mesh = obj as THREE.Mesh;
    const pos = mesh.geometry?.getAttribute('position');
    if (!pos) return;
    meshCount++;
    vertexCount += pos.count;
    const arr = pos.array;
    for (let i = 0; i < arr.length; i++) {
      if (!Number.isFinite(arr[i])) {
        nanCoords++;
      }
    }
  });

  const bbox = new THREE.Box3().setFromObject(root);
  return { meshCount, vertexCount, nanCoords, bbox };
}

describe('Arscity v14.0 Gate 3A — Safe Facade Modularization of PrefabMeshBuilder', () => {
  beforeEach(() => {
    MaterialLibrary.getInstance().reset();
    PrefabMeshBuilder.clearCache();
    InteriorInteractiveSystem.getInstance().clearAll();
  });

  it('reduces PrefabMeshBuilder.ts cleanly below 100 KB and splits cohesive sub-modules under src/buildings/prefab/', () => {
    const facadeStat = fs.statSync(FACADE_PATH);
    const facadeKB = facadeStat.size / 1024;
    expect(facadeKB).toBeLessThan(100);
    expect(facadeKB).toBeGreaterThan(5);

    for (const fileName of EXPECTED_SUBMODULES) {
      const fullPath = path.join(PREFAB_DIR, fileName);
      expect(fs.existsSync(fullPath), `Missing sub-module ${fileName}`).toBe(true);
      expect(fs.statSync(fullPath).size).toBeGreaterThan(500);
    }
  });

  it('enforces strict one-way dependency (zero circular imports) and zero Unicode emojis across PrefabMeshBuilder & prefab sub-modules', () => {
    const filesToCheck = [
      FACADE_PATH,
      ...EXPECTED_SUBMODULES.map((f) => path.join(PREFAB_DIR, f)),
    ];
    // Matches Unicode Extended_Pictographic emoji ranges (excludes regular punctuation like middle dot)
    const emojiRegex = /\p{Extended_Pictographic}/u;

    for (const filePath of filesToCheck) {
      const content = fs.readFileSync(filePath, 'utf8');
      expect(emojiRegex.test(content), `Found Unicode emoji in ${path.basename(filePath)}`).toBe(false);

      if (filePath !== FACADE_PATH) {
        // Sub-modules MUST NEVER import back from PrefabMeshBuilder
        expect(content).not.toMatch(/from\s+['"][^'"]*PrefabMeshBuilder['"]/);
      }
    }

    // Foundation shared utilities must never depend on high-level preset or archetype builders
    const sharedSrc = fs.readFileSync(path.join(PREFAB_DIR, 'PrefabShared.ts'), 'utf8');
    const roofSrc = fs.readFileSync(path.join(PREFAB_DIR, 'PrefabRoofHelpers.ts'), 'utf8');
    expect(sharedSrc).not.toMatch(/Builders['"]/);
    expect(sharedSrc).not.toMatch(/PrefabMeshConsolidator|PrefabInteriorAttachments/);
    expect(roofSrc).not.toMatch(/Builders['"]/);
    expect(roofSrc).not.toMatch(/PrefabShared|PrefabMeshConsolidator|PrefabInteriorAttachments/);
  });

  it('preserves 100% backwards-compatible static facade API surface & CachedMeshTemplate export', () => {
    const requiredPublicMethods = [
      'clearCache',
      'getEffectiveSubParts',
      'getCacheKey',
      'getMaterial',
      'optimizeBuildingGroup',
      'partitionAndCustomizeSubParts',
      'buildBuildingGroup',
      'buildLOD2MassingGroup',
      'freezeStaticBuildingMeshes',
      'instantiateFromTemplates',
      'attachInteractiveDoors',
      'applyWallPaintToGroup',
      'attachFoundationSkirt',
      'attachEntrancePavingPath',
      'attachPlacedFurniture',
      'buildFoundationSkirt',
      'buildHollowPerimeterShell',
      'buildArchetypeShellViaWasm',
    ] as const;

    for (const methodName of requiredPublicMethods) {
      expect(typeof (PrefabMeshBuilder as any)[methodName]).toBe('function');
    }

    // Reflective private delegate parity (used by legacy test suites)
    expect(typeof (PrefabMeshBuilder as any).buildMieNusantaraRestaurant).toBe('function');

    // Type-level check for re-exported CachedMeshTemplate interface
    const sampleTemplate: CachedMeshTemplate = {
      geometry: new THREE.BoxGeometry(1, 1, 1),
      material: PrefabMeshBuilder.getMaterial('plaster', '#ffffff'),
      layer: 'exterior',
      partType: 'main_tower',
    };
    expect(sampleTemplate.layer).toBe('exterior');
    sampleTemplate.geometry.dispose();
  });

  it('builds core presets (house, ruko, pendopo/joglo, office, skyscraper, civic, cafe, resto) with 0 NaN vertices and full 6-layer structure', () => {
    const presets: Array<Partial<BuildingInstance>> = [
      { id: 'p_h36', presetKey: 'house_36', width: 8, length: 9, floorCount: 1, floorHeight: 3.4, roofType: 'gable' },
      { id: 'p_h54', presetKey: 'house_54', width: 10, length: 10, floorCount: 1, floorHeight: 3.5, roofType: 'hip' },
      { id: 'p_v2', presetKey: 'house_2fl', width: 10, length: 11, floorCount: 2, floorHeight: 3.5, roofType: 'flat' },
      { id: 'p_ruko', presetKey: 'ruko_3fl', category: 'commercial', width: 8, length: 12, floorCount: 3, floorHeight: 4.0, roofType: 'flat' },
      { id: 'p_joglo', presetKey: 'joglo', category: 'public', width: 14, length: 12, floorCount: 1, floorHeight: 4.6, roofType: 'joglo' },
      { id: 'p_office', presetKey: 'office_tower', category: 'commercial', width: 16, length: 14, floorCount: 5, floorHeight: 4.2, roofType: 'flat' },
      { id: 'p_sky', presetKey: 'skyscraper_office_tower', category: 'commercial', width: 22, length: 20, floorCount: 10, floorHeight: 3.8, roofType: 'flat' },
      { id: 'p_mosque', presetKey: 'mosque', category: 'public', width: 16, length: 16, floorCount: 1, floorHeight: 5.5, roofType: 'flat' },
      { id: 'p_school', presetKey: 'school', category: 'public', width: 18, length: 12, floorCount: 2, floorHeight: 4.0, roofType: 'gable' },
      { id: 'p_cafe', presetKey: 'cafe_kopi_rasa', category: 'commercial', width: 12, length: 10, floorCount: 1, floorHeight: 4.5, roofType: 'flat' },
      { id: 'p_mie', presetKey: 'resto_mie_nusantara', category: 'commercial', width: 14, length: 12, floorCount: 2, floorHeight: 4.4, roofType: 'flat' },
    ];

    for (const spec of presets) {
      const bld = makeBuilding(spec);
      const group = PrefabMeshBuilder.buildBuildingGroup(bld);

      expect(group.getObjectByName('ExteriorShell')).toBeTruthy();
      expect(group.getObjectByName('DetailPropsGroup')).toBeTruthy();
      expect(group.getObjectByName('InteriorDetails')).toBeTruthy();
      expect(group.getObjectByName('DynamicFurnitureGroup')).toBeTruthy();
      expect(group.getObjectByName('SubsurfaceFoundation')).toBeTruthy();
      expect(group.getObjectByName('LOD2MassingGroup')).toBeTruthy();
      expect(group.getObjectByName('SubPart_main_tower')).toBeTruthy();
      expect(group.getObjectByName('SubPart_podium_base')).toBeTruthy();
      expect(group.getObjectByName('SubPart_side_wing')).toBeTruthy();
      expect(group.getObjectByName('SubPart_roof_crown')).toBeTruthy();

      const stats = inspectGroupGeometry(group);
      expect(stats.meshCount, `No meshes for ${bld.presetKey}`).toBeGreaterThan(0);
      expect(stats.vertexCount, `No vertices for ${bld.presetKey}`).toBeGreaterThan(100);
      expect(stats.nanCoords, `NaN vertices found in ${bld.presetKey}`).toBe(0);

      const size = new THREE.Vector3();
      stats.bbox.getSize(size);
      expect(size.x).toBeGreaterThan(3);
      expect(size.y).toBeGreaterThan(2.5);
      expect(size.z).toBeGreaterThan(3);
    }
  });

  it('builds specialized commercial, infrastructure, sacred, and parametric archetypes with zero NaN vertices', () => {
    const catalogKeys = [
      'pendopo_joglo',
      'mall_atrium_kota',
      'gereja_katedral_menara',
      'menara_telekomunikasi',
      'jembatan_girder_kota',
    ];

    const allItems = BuildingCatalogRegistry.getAllBuildings();
    const chosen = catalogKeys
      .map((k) => BuildingCatalogRegistry.getBuilding(k))
      .filter((item): item is NonNullable<typeof item> => Boolean(item));

    // Also include at least one catalog item per key archetype category to ensure both archetype sub-modules are exercised
    const extraArchetypes = ['gacoan_industrial_hall', 'cafe_glasshouse', 'mall_atrium', 'pendopo_open', 'cathedral_church', 'vihara_pagoda', 'klenteng_traditional', 'stadium_arena', 'substation_power', 'water_clarifier'];
    for (const arch of extraArchetypes) {
      const found = allItems.find((it) => it.archetype === arch);
      if (found && !chosen.some((c) => c.id === found.id)) {
        chosen.push(found);
      }
    }

    expect(chosen.length).toBeGreaterThanOrEqual(8);

    for (const item of chosen) {
      const bld = makeBuilding({
        id: `arch_${item.id}`,
        presetKey: item.id,
        name: item.name,
        category: item.category,
        archetype: item.archetype,
        width: item.defaultWidth,
        length: item.defaultLength ?? item.defaultDepth,
        floorCount: item.defaultFloors,
        floorHeight: item.floorHeight,
        roofType: item.defaultRoofType ?? 'hip',
        wallMaterial: item.defaultWallMaterial ?? 'plaster',
        wallColor: item.defaultWallColor ?? '#f8fafc',
        roofMaterial: item.defaultRoofMaterial ?? 'clay_tile',
      });

      const group = PrefabMeshBuilder.buildBuildingGroup(bld);
      const stats = inspectGroupGeometry(group);
      expect(stats.meshCount, `Archetype ${item.id} produced 0 meshes`).toBeGreaterThan(0);
      expect(stats.vertexCount, `Archetype ${item.id} produced 0 vertices`).toBeGreaterThan(50);
      expect(stats.nanCoords, `Archetype ${item.id} produced NaN vertices`).toBe(0);
    }
  });

  it('maintains parity for stairwells, live interactive doors, punched windows, roof soffits, and cache-hit propagation', () => {
    const rukoA = makeBuilding({
      id: 'ruko_parity_a',
      presetKey: 'ruko_3fl',
      category: 'commercial',
      width: 8,
      length: 12,
      floorCount: 3,
      floorHeight: 3.8,
      roofType: 'gable',
      hasFrontArcade: true,
    });
    const rukoB = makeBuilding({
      id: 'ruko_parity_b',
      presetKey: 'ruko_3fl',
      category: 'commercial',
      width: 8,
      length: 12,
      floorCount: 3,
      floorHeight: 3.8,
      roofType: 'gable',
      hasFrontArcade: true,
    });

    // Build 1: cache-miss
    const grpA = PrefabMeshBuilder.buildBuildingGroup(rukoA);
    // Build 2: cache-hit (identical cache key)
    expect(PrefabMeshBuilder.getCacheKey(rukoA)).toBe(PrefabMeshBuilder.getCacheKey(rukoB));
    const grpB = PrefabMeshBuilder.buildBuildingGroup(rukoB);

    // Stairwells & stair zones present identically on both cache-miss and cache-hit
    expect(grpA.userData.stairwellSpec).toBeDefined();
    expect(grpB.userData.stairwellSpec).toBeDefined();
    expect(grpA.userData.stairZones.length).toBeGreaterThan(0);
    expect(grpB.userData.stairZones.length).toBe(grpA.userData.stairZones.length);

    // Real punched windows & upper floor cutouts propagate cleanly across cache-hit
    expect(grpA.userData.realWindowCutoutsCount).toBeGreaterThan(0);
    expect(grpB.userData.realWindowCutoutsCount).toBe(grpA.userData.realWindowCutoutsCount);
    expect(grpA.userData.upperFloorWindowCutouts.length).toBeGreaterThan(0);
    expect(grpB.userData.upperFloorWindowCutouts.length).toBe(grpA.userData.upperFloorWindowCutouts.length);
    expect(grpB.userData.windowApertureSpecs.length).toBe(grpA.userData.windowApertureSpecs.length);

    // Interactive unmerged doors mounted on both instances
    const doorsA = grpA.getObjectByName('InteractiveDoorsGroup');
    const doorsB = grpB.getObjectByName('InteractiveDoorsGroup');
    expect(doorsA).toBeTruthy();
    expect(doorsB).toBeTruthy();
    expect(doorsA!.children.length).toBeGreaterThan(0);
    expect(doorsB!.children.length).toBe(doorsA!.children.length);

    // Roof crown / soffit geometry exists inside SubPart_roof_crown with 0 NaN vertices
    const roofCrownA = grpA.getObjectByName('SubPart_roof_crown')!;
    const roofStats = inspectGroupGeometry(roofCrownA);
    expect(roofStats.meshCount).toBeGreaterThan(0);
    expect(roofStats.vertexCount).toBeGreaterThan(20);
    expect(roofStats.nanCoords).toBe(0);

    // Vertex count parity between cache-miss and cache-hit builds
    const statsA = inspectGroupGeometry(grpA);
    const statsB = inspectGroupGeometry(grpB);
    expect(statsA.nanCoords).toBe(0);
    expect(statsB.nanCoords).toBe(0);
    expect(statsB.vertexCount).toBe(statsA.vertexCount);
  });

  it('supports wall painting, custom side_wing/podium subParts, foundation skirts, and LOD2 massing parity', () => {
    const bld = makeBuilding({
      id: 'paint_subpart_test',
      presetKey: 'house_2fl',
      width: 10,
      length: 10,
      floorCount: 2,
      floorHeight: 3.5,
      roofType: 'hip',
      foundationSkirtDepth: 2.2,
      subParts: {
        main_tower: { partWidth: 10, partDepth: 10, partFloors: 2 },
        podium_base: { partWidth: 12, partDepth: 11, partFloors: 1 },
        side_wing: { partWidth: 4.2, partDepth: 6.5, partFloors: 1 },
      },
      userData: {
        paintedWallSurfaces: {
          __all_walls__: '#d97706',
        },
      },
    });

    const grp = PrefabMeshBuilder.buildBuildingGroup(bld);
    const stats = inspectGroupGeometry(grp);
    expect(stats.nanCoords).toBe(0);

    // Custom side_wing meshes generated cleanly
    const sideWing = grp.getObjectByName('SubPart_side_wing')!;
    expect(inspectGroupGeometry(sideWing).meshCount).toBeGreaterThan(0);

    // Foundation skirt & Contact AO collar attached cleanly
    expect(grp.getObjectByName('FoundationSkirt')).toBeTruthy();
    expect(grp.getObjectByName('FoundationContactAOSkirt')).toBeTruthy();

    // Wall paint cloned onto paintableWall meshes without crashing
    let paintedMeshCount = 0;
    grp.traverse((obj) => {
      const m = obj as THREE.Mesh;
      if (m.isMesh && m.userData?.paintedColorHex === '#d97706') {
        paintedMeshCount++;
      }
    });
    expect(paintedMeshCount).toBeGreaterThan(0);

    // LOD2 massing group produces valid lightweight geometry with 0 NaN vertices
    const lod2 = PrefabMeshBuilder.buildLOD2MassingGroup(bld);
    const lod2Stats = inspectGroupGeometry(lod2);
    expect(lod2Stats.meshCount).toBeGreaterThan(0);
    expect(lod2Stats.nanCoords).toBe(0);
  });
});
