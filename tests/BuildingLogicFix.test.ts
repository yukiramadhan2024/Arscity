import { describe, it, expect, beforeEach } from 'vitest';
import * as THREE from 'three';
import { MaterialLibrary } from '../src/materials/MaterialLibrary';
import { PrefabMeshBuilder } from '../src/buildings/PrefabMeshBuilder';
import { BuildingCatalogRegistry } from '../src/buildings/BuildingCatalogRegistry';
import { BuildingInstance } from '../src/buildings/PrefabTypes';
import { RoofMeshBuilder } from '../src/buildings/builders/RoofMeshBuilder';
import { RoofEquipmentBuilder } from '../src/buildings/builders/RoofEquipmentBuilder';
import { FacadeMeshBuilder } from '../src/buildings/builders/FacadeMeshBuilder';
import { LotContextBuilder } from '../src/buildings/builders/LotContextBuilder';
import { AestheticLandscapeBuilder } from '../src/world/AestheticLandscapeBuilder';
import { createCustomMapCityData } from '../src/world/MapCustomGenerator';

function makeBuilding(overrides: Partial<BuildingInstance> = {}): BuildingInstance {
  return {
    id: 'test_bld_1',
    presetKey: 'house_36',
    name: 'Bangunan Uji',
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

function collectMeshes(root: THREE.Object3D): THREE.Mesh[] {
  const meshes: THREE.Mesh[] = [];
  root.traverse((obj) => {
    if ((obj as THREE.Mesh).isMesh) {
      meshes.push(obj as THREE.Mesh);
    }
  });
  return meshes;
}

function scanGeometryTriangles(
  root: THREE.Object3D,
  predicate: (mesh: THREE.Mesh, cx: number, cy: number, cz: number) => boolean
): number {
  root.updateMatrixWorld(true);
  const v0 = new THREE.Vector3();
  const v1 = new THREE.Vector3();
  const v2 = new THREE.Vector3();
  const rootInv = root.matrixWorld.clone().invert();
  let hits = 0;

  root.traverse((obj) => {
    if (!(obj as THREE.Mesh).isMesh) return;
    const mesh = obj as THREE.Mesh;
    const pos = mesh.geometry?.attributes?.position;
    if (!pos) return;
    const rel = rootInv.clone().multiply(mesh.matrixWorld);
    const index = mesh.geometry.index;
    const triCount = index ? Math.floor(index.count / 3) : Math.floor(pos.count / 3);

    for (let t = 0; t < triCount; t++) {
      const i0 = index ? index.getX(t * 3) : t * 3;
      const i1 = index ? index.getX(t * 3 + 1) : t * 3 + 1;
      const i2 = index ? index.getX(t * 3 + 2) : t * 3 + 2;

      v0.fromBufferAttribute(pos, i0).applyMatrix4(rel);
      v1.fromBufferAttribute(pos, i1).applyMatrix4(rel);
      v2.fromBufferAttribute(pos, i2).applyMatrix4(rel);

      const cx = (v0.x + v1.x + v2.x) / 3;
      const cy = (v0.y + v1.y + v2.y) / 3;
      const cz = (v0.z + v1.z + v2.z) / 3;
      if (predicate(mesh, cx, cy, cz)) {
        hits++;
      }
    }
  });

  return hits;
}

describe('Perbaikan Logika Estetika & Geometri Bangunan (Part A)', () => {
  beforeEach(() => {
    MaterialLibrary.getInstance().reset();
    PrefabMeshBuilder.clearCache();
  });

  it('RoofMeshBuilder.buildJogloRoof menyatukan lisplang pas di tepi atap tanpa slab mengambang dan memakai material mustaka pooled', () => {
    const group = new THREE.Group();
    const rw = 14;
    const rl = 12;
    const roofBaseY = 4.0;
    const roofTileMat = MaterialLibrary.get('roof_tile');

    RoofMeshBuilder.buildJogloRoof(group, rw, rl, roofBaseY, roofTileMat);

    const bbox = new THREE.Box3().setFromObject(group);
    expect(bbox.max.x - bbox.min.x).toBeLessThanOrEqual(rw + 0.05);
    expect(bbox.max.z - bbox.min.z).toBeLessThanOrEqual(rl + 0.05);
    expect(bbox.min.x).toBeCloseTo(-rw * 0.5, 1);
    expect(bbox.max.x).toBeCloseTo(rw * 0.5, 1);

    const expectedLisplangCenterY = roofBaseY + 0.20 * 0.35;
    let foundFlushLisplang = false;
    let finialCone1: THREE.Mesh | null = null;

    for (const m of collectMeshes(group)) {
      const mBox = new THREE.Box3().setFromObject(m);
      const cy = (mBox.min.y + mBox.max.y) * 0.5;
      if (Math.abs(cy - expectedLisplangCenterY) < 0.02) {
        foundFlushLisplang = true;
      }
      if (m.geometry instanceof THREE.ConeGeometry) {
        finialCone1 = m;
        expect(mBox.min.y).toBeGreaterThan(roofBaseY + 3.0);
      }
    }

    expect(foundFlushLisplang).toBe(true);
    expect(finialCone1).not.toBeNull();

    const group2 = new THREE.Group();
    RoofMeshBuilder.buildJogloRoof(group2, rw, rl, roofBaseY, roofTileMat);
    const finialCone2 = collectMeshes(group2).find((m) => m.geometry instanceof THREE.ConeGeometry) || null;
    expect(finialCone2).not.toBeNull();

    // Mustaka material must be strictly shared across calls via MaterialLibrary pooled cache
    expect(finialCone1!.material).toBe(finialCone2!.material);
    const mustakaMat = finialCone1!.material as THREE.MeshStandardMaterial;
    expect(mustakaMat.color.getHex()).toBe(0x92400e);
    expect(mustakaMat.roughness).toBeCloseTo(0.45, 2);
    expect(mustakaMat.metalness).toBeCloseTo(0.35, 2);
  });

  it('PrefabMeshBuilder tidak menambahkan side_wing tak diminta, slab waffle crown pada Joglo, maupun peralatan atap pada atap miring/kubah', () => {
    const jogloWithCrownSpec = makeBuilding({
      id: 'joglo_test_1',
      presetKey: 'joglo',
      category: 'public',
      width: 12,
      length: 10,
      floorCount: 1,
      floorHeight: 3.6,
      roofType: 'joglo',
      subParts: {
        main_tower: { partWidth: 12, partDepth: 10, partFloors: 1 },
        roof_crown: { partWidth: 16, partDepth: 14, partFloors: 1 },
      },
    });

    const jogloGroup = PrefabMeshBuilder.buildBuildingGroup(jogloWithCrownSpec);
    const sideWingGroup = jogloGroup.getObjectByName('SubPart_side_wing')!;
    // Without subParts.side_wing, no protruding annex room sticks out beyond Joglo perimeter columns
    for (const m of collectMeshes(sideWingGroup)) {
      const mBox = new THREE.Box3().setFromObject(m);
      expect(mBox.max.x).toBeLessThanOrEqual(jogloWithCrownSpec.width * 0.5 + 0.35);
      expect(mBox.min.x).toBeGreaterThanOrEqual(-jogloWithCrownSpec.width * 0.5 - 0.35);
    }

    // Ensure no detached giant horizontal slab was synthesized on top of Joglo peak
    const crownGroup = jogloGroup.getObjectByName('SubPart_roof_crown')!;
    const roofPeakMaxY = new THREE.Box3().setFromObject(crownGroup).max.y;
    const flatSlabsAtPeak = collectMeshes(crownGroup).filter((m) => {
      const box = new THREE.Box3().setFromObject(m);
      const sx = box.max.x - box.min.x;
      const sy = box.max.y - box.min.y;
      return sx > 13.5 && sy < 0.5 && box.min.y > roofPeakMaxY - 1.2;
    });
    expect(flatSlabsAtPeak).toHaveLength(0);

    // Pitched/joglo/dome roofs never spawn flat rooftop mechanical equipment
    for (const rt of ['joglo', 'hip', 'gable', 'dome'] as const) {
      const equipTest = new THREE.Group();
      const sample = makeBuilding({ id: `rt_${rt}`, presetKey: 'house_54', roofType: rt });
      RoofEquipmentBuilder.scatterRooftopEquipment(equipTest, sample, 10, 10, 4.0, rt);
      expect(collectMeshes(equipTest)).toHaveLength(0);
    }

    // Flat commercial roof DOES receive rooftop equipment
    const flatEquipGroup = new THREE.Group();
    const rukoFlat = makeBuilding({
      id: 'ruko_flat',
      presetKey: 'ruko_3fl',
      category: 'commercial',
      floorCount: 3,
      roofType: 'flat',
    });
    RoofEquipmentBuilder.scatterRooftopEquipment(flatEquipGroup, rukoFlat, 10, 12, 11.5, 'flat');
    expect(collectMeshes(flatEquipGroup).length).toBeGreaterThan(0);

    // Baseline house_54 without subParts.side_wing stays inside width +/- 0.6m; explicit side_wing protrudes past +8m
    const withoutWing = makeBuilding({ id: 'house_no_wing', presetKey: 'house_54', width: 10, length: 10 });
    const noWingBox = new THREE.Box3().setFromObject(
      PrefabMeshBuilder.buildBuildingGroup(withoutWing).getObjectByName('SubPart_side_wing')!
    );
    expect(noWingBox.max.x).toBeLessThanOrEqual(5.6);

    const withWing = makeBuilding({
      id: 'house_with_wing',
      presetKey: 'house_54',
      width: 10,
      length: 10,
      subParts: {
        main_tower: { partWidth: 10, partDepth: 10, partFloors: 1 },
        side_wing: { partWidth: 4, partDepth: 6, partFloors: 1 },
      },
    });
    const wingSubGroup = PrefabMeshBuilder.buildBuildingGroup(withWing).getObjectByName('SubPart_side_wing')!;
    expect(collectMeshes(wingSubGroup).length).toBeGreaterThan(0);
    const withWingBox = new THREE.Box3().setFromObject(wingSubGroup);
    expect(withWingBox.max.x).toBeGreaterThan(8.5);
  });

  it('Pintu masuk depan bebas blokir jendela/planter dan fasad samping (+X/-X) serta belakang (-Z) memiliki bukaan jendela', () => {
    const residentialSpecs: Array<Partial<BuildingInstance>> = [
      { id: 'h36', presetKey: 'house_36', width: 8, length: 8, floorCount: 1, floorHeight: 3.2, roofType: 'gable' },
      { id: 'h54', presetKey: 'house_54', width: 10, length: 10, floorCount: 1, floorHeight: 3.4, roofType: 'hip' },
      { id: 'h2f', presetKey: 'house_2fl', width: 12, length: 11, floorCount: 2, floorHeight: 3.5, roofType: 'hip' },
    ];

    const getGlassSet = () =>
      new Set<THREE.Material>([
        MaterialLibrary.get('glass'),
        MaterialLibrary.get('glass_lit'),
        MaterialLibrary.get('glass_dark'),
      ]);

    for (const spec of residentialSpecs) {
      const bld = makeBuilding(spec);
      const group = PrefabMeshBuilder.buildBuildingGroup(bld);
      const shell = group.getObjectByName('ExteriorShell')!;
      const glassMats = getGlassSet();
      const foliageMat = MaterialLibrary.get('foliage');

      // Doorway opening in XZ center front: |x| < 0.85, z > l/2 - 0.15, y in [0.45, 2.35]
      const blockingDoorway = scanGeometryTriangles(shell, (mesh, cx, cy, cz) => {
        if (!glassMats.has(mesh.material as THREE.Material) && mesh.material !== foliageMat) return false;
        return Math.abs(cx) < 0.85 && cz > bld.length * 0.5 - 0.15 && cy >= 0.45 && cy <= 2.35;
      });
      expect(blockingDoorway).toBe(0);

      // Left, Right, and Rear windows must be present in ExteriorShell
      const leftSideWin = scanGeometryTriangles(shell, (mesh, cx, cy, cz) => {
        return glassMats.has(mesh.material as THREE.Material) && cx <= -bld.width * 0.5 + 0.15 && Math.abs(cz) < bld.length * 0.48 && cy > 0.6 && cy < bld.floorHeight + 0.5;
      });
      const rightSideWin = scanGeometryTriangles(shell, (mesh, cx, cy, cz) => {
        return glassMats.has(mesh.material as THREE.Material) && cx >= bld.width * 0.5 - 0.15 && Math.abs(cz) < bld.length * 0.48 && cy > 0.6 && cy < bld.floorHeight + 0.5;
      });
      const rearWin = scanGeometryTriangles(shell, (mesh, cx, cy, cz) => {
        return glassMats.has(mesh.material as THREE.Material) && cz <= -bld.length * 0.5 + 0.15 && Math.abs(cx) < bld.width * 0.48 && cy > 0.6 && cy < bld.floorHeight + 0.5;
      });

      expect(leftSideWin).toBeGreaterThan(0);
      expect(rightSideWin).toBeGreaterThan(0);
      expect(rearWin).toBeGreaterThan(0);
    }

    // Parametric catalog building & generic custom fallback also get multi-sided windows
    for (const fallbackSpec of [
      { id: 'std_camat', presetKey: 'kantor_kecamatan_kelurahan', category: 'public', width: 16, length: 12, floorCount: 2, floorHeight: 3.6, roofType: 'limasan' as const },
      { id: 'gen_custom', presetKey: 'unknown_custom_preset', category: 'commercial', width: 12, length: 10, floorCount: 2, floorHeight: 3.6, roofType: 'flat' as const },
    ]) {
      const bld = makeBuilding(fallbackSpec);
      const group = PrefabMeshBuilder.buildBuildingGroup(bld);
      const shell = group.getObjectByName('ExteriorShell')!;
      const glassMats = getGlassSet();

      const sideWindows = scanGeometryTriangles(shell, (mesh, cx, _cy, cz) => {
        return glassMats.has(mesh.material as THREE.Material) && Math.abs(cx) >= bld.width * 0.5 - 0.15 && Math.abs(cz) < bld.length * 0.48;
      });
      const rearWindows = scanGeometryTriangles(shell, (mesh, cx, _cy, cz) => {
        return glassMats.has(mesh.material as THREE.Material) && cz <= -bld.length * 0.5 + 0.15 && Math.abs(cx) < bld.width * 0.48;
      });
      expect(sideWindows).toBeGreaterThan(0);
      expect(rearWindows).toBeGreaterThan(0);
    }

    // Explicit facing='x' at non-zero posZ renders sideways perpendicular to X axis (thin along X, wide along Z)
    const winGroup = new THREE.Group();
    const frameMat = MaterialLibrary.get('dark_metal', { color: '#1e293b' });
    const glassMat = MaterialLibrary.get('glass');
    FacadeMeshBuilder.createWindowAssembly(winGroup, 1.8, 1.4, 5.0, 2.0, 4.5, frameMat, glassMat, false, false, 'x');
    const winBox = new THREE.Box3().setFromObject(winGroup);
    expect(winBox.max.x - winBox.min.x).toBeLessThan(0.25);
    expect(winBox.max.z - winBox.min.z).toBeGreaterThan(1.5);
  });

  it('BuildingCatalogRegistry menyelesaikan seluruh alias lawas dan membangun mesh valid', () => {
    const legacyKeys = [
      'modern_villa',
      'villa_2fl',
      'tropis_villa',
      'ruko_2fl',
      'pendopo_joglo',
      'office_glass_tower',
      'office_4fl',
      'community_hall',
      'modern_civic_hall',
      'minimarket',
    ];

    for (const key of legacyKeys) {
      const item = BuildingCatalogRegistry.getBuilding(key);
      expect(item, `Alias '${key}' harus ditemukan di katalog`).toBeDefined();
      const bld = makeBuilding({
        id: `alias_${key}`,
        presetKey: key,
        category: item!.category,
        width: item!.defaultWidth,
        length: item!.defaultDepth,
        floorCount: item!.defaultFloors,
        floorHeight: item!.floorHeight,
        roofType: item!.defaultRoofType || 'hip',
      });
      const group = PrefabMeshBuilder.buildBuildingGroup(bld);
      expect(collectMeshes(group).length).toBeGreaterThan(0);
    }
  });

  it('MapCustomGenerator dengan gaya nusantara_tropis mempertahankan ruko bertingkat dan memasang pendopo_joglo pada landmark publik', () => {
    const save = createCustomMapCityData({
      cityName: 'Kota Uji Nusantara',
      layoutTemplate: 'malioboro_corridor',
      topography: 'flat_plain',
      architecturalStyle: 'nusantara_tropis',
      startTime: 9.0,
    });
    expect(save).not.toBeNull();
    if (!save) return;

    const jogloLandmarks = save.buildings.filter(
      (b) => b.category === 'public' || b.id.includes('joglo') || b.id.includes('landmark')
    );
    expect(jogloLandmarks.length).toBeGreaterThan(0);
    for (const lm of jogloLandmarks) {
      expect(lm.presetKey).toBe('pendopo_joglo');
      expect(lm.roofType).toBe('joglo');
    }

    const commercialMulti = save.buildings.filter(
      (b) =>
        b.category === 'commercial' &&
        (b.presetKey.includes('ruko') || b.presetKey.includes('resto'))
    );
    expect(commercialMulti.length).toBeGreaterThan(0);
    for (const com of commercialMulti) {
      expect(com.floorCount).toBeGreaterThanOrEqual(2);
      expect(com.roofType).not.toBe('hip');
    }
  });

  it('LotContextBuilder membedakan plaza publik Joglo vs halaman parkir komersial tanpa drum silinder pada strip tanaman', () => {
    const jogloGroup = new THREE.Group();
    const publicJoglo = makeBuilding({
      id: 'pub_joglo',
      presetKey: 'joglo',
      category: 'public',
      width: 12,
      length: 10,
      roofType: 'joglo',
    });
    LotContextBuilder.attachLotGroundContext(jogloGroup, publicJoglo);
    const jogloDetail = jogloGroup.getObjectByName('LotDetailProps')!;
    expect(jogloDetail).toBeDefined();

    const markingWhiteMat = MaterialLibrary.get('marking_white');
    const markingYellowMat = MaterialLibrary.get('marking_yellow');
    const steelMat = MaterialLibrary.get('galvanized_steel');
    const concreteMat = MaterialLibrary.get('concrete_board');
    const jogloMeshes = collectMeshes(jogloDetail);
    // Public plaza includes galvanized_steel bike racks and NO white/yellow parking markings
    expect(jogloMeshes.some((m) => m.material === steelMat)).toBe(true);
    expect(jogloMeshes.some((m) => m.material === markingWhiteMat || m.material === markingYellowMat)).toBe(false);
    // Wheel stop concrete blocks (1.8m wide) should not be placed in Joglo public plaza
    const wideWheelStops = jogloMeshes.filter((m) => {
      if (m.material !== concreteMat) return false;
      const box = new THREE.Box3().setFromObject(m);
      return box.max.y - box.min.y < 0.2 && box.max.z - box.min.z < 0.25 && box.max.x - box.min.x < 2.2;
    });
    expect(wideWheelStops).toHaveLength(0);

    // Commercial parking lot uses continuous trimmed hedge boxes (ZERO vertical drum cylinders)
    const rukoGroup = new THREE.Group();
    const ruko = makeBuilding({
      id: 'com_ruko',
      presetKey: 'ruko_3fl',
      category: 'commercial',
      width: 10,
      length: 12,
      floorCount: 3,
      roofType: 'flat',
    });
    LotContextBuilder.attachLotGroundContext(rukoGroup, ruko);
    const rukoDetail = rukoGroup.getObjectByName('LotDetailProps')!;
    const bufferCylinders = collectMeshes(rukoDetail).filter(
      (m) => m.geometry instanceof THREE.CylinderGeometry && (m.geometry.parameters?.radiusTop ?? 0) > 0.1
    );
    expect(bufferCylinders).toHaveLength(0);
    const foliageMat = MaterialLibrary.get('foliage');
    const hedgeMeshes = collectMeshes(rukoDetail).filter((m) => m.material === foliageMat);
    expect(hedgeMeshes.length).toBeGreaterThan(0);
    expect(collectMeshes(rukoDetail).some((m) => m.material === markingWhiteMat)).toBe(true);
  });

  it('AestheticLandscapeBuilder merender flora_bougainvillea_arch sebagai gugus bunga kecil yang bebas menghalangi lorong gerbang', () => {
    const group = AestheticLandscapeBuilder.buildMesh(
      {
        id: 'arch_1',
        type: 'flora_bougainvillea_arch',
        position: new THREE.Vector3(0, 0, 0),
        width: 3.0,
        length: 1.8,
        radius: 2.0,
      },
      MaterialLibrary.getInstance()
    );

    const meshes = collectMeshes(group);
    expect(meshes.length).toBe(3);

    const vineMesh = meshes[2];
    const pos = vineMesh.geometry.attributes.position;
    let blockingCenterDoorwayVertices = 0;
    for (let i = 0; i < pos.count; i++) {
      const vx = pos.getX(i);
      const vy = pos.getY(i);
      const vz = pos.getZ(i);
      if (Math.abs(vx) < 0.9 && vy > 0.25 && vy < 2.2 && Math.abs(vz) < 0.9) {
        blockingCenterDoorwayVertices++;
      }
    }
    expect(blockingCenterDoorwayVertices).toBe(0);
  });
});
