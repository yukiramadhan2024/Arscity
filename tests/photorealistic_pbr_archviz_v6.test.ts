import { describe, it, expect } from 'vitest';
import * as THREE from 'three';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { MaterialLibrary } from '../src/materials/MaterialLibrary';
import { ProceduralTextureGen } from '../src/materials/ProceduralTextureGen';
import { Terrain } from '../src/world/Terrain';
import { AmbientTrafficSystem } from '../src/simulation/AmbientTrafficSystem';
import { createStandaloneVehicleVisual } from '../src/simulation/DrivableVehicleController';
import { AestheticLandscapeBuilder } from '../src/world/AestheticLandscapeBuilder';
import { GRAPHICS_PRESETS } from '../src/core/engine/GraphicsPresets';
import { RoadGraph } from '../src/roads/RoadGraph';
import { RoadGeometryBuilder } from '../src/roads/RoadGeometryBuilder';
import { RoadMaterialHelper } from '../src/roads/RoadMaterialHelper';
import { RoadManager } from '../src/roads/RoadManager';
import { RoadPropPlacer } from '../src/roads/RoadPropPlacer';
import { PrefabMeshBuilder } from '../src/buildings/PrefabMeshBuilder';
import { LandscapeManager } from '../src/world/LandscapeManager';
import { RaycastManager } from '../src/core/engine/RaycastManager';
import { GridSystem } from '../src/world/GridSystem';

describe('Photorealistic ArchViz PBR Nusantara v6 Calibration', () => {
  it('1. Ships Hybrid 2K/1K manifest (26 packs) with every referenced JPG texture present on disk', () => {
    const manifestPath = resolve(process.cwd(), 'public/assets/textures/manifest.json');
    expect(existsSync(manifestPath)).toBe(true);
    const manifest = JSON.parse(readFileSync(manifestPath, 'utf8')) as {
      resolution: string;
      materials: Record<string, { assetId: string; resolution: string; files: Record<string, string> }>;
    };

    const entries = Object.entries(manifest.materials);
    expect(entries.length).toBe(26);
    expect(manifest.resolution).toContain('Hybrid 2K/1K');
    expect(manifest.materials.daun?.assetId).toBe('Moss002');

    const dominant2KPacks = [
      'aspal', 'beton', 'bata_merah', 'plester', 'genteng', 'kayu',
      'rumput', 'paving', 'trotoar', 'tanah', 'batu_alam', 'pasir', 'tebing_batu',
    ];
    for (const pack of dominant2KPacks) {
      expect(manifest.materials[pack]?.resolution, `${pack} must be 2K`).toBe('2K');
    }

    for (const new1KPack of ['kulit_kayu', 'daun', 'kain_interior']) {
      expect(manifest.materials[new1KPack]?.resolution, `${new1KPack} must be 1K`).toBe('1K');
    }

    for (const [name, meta] of entries) {
      for (const [channel, relUrl] of Object.entries(meta.files)) {
        const diskPath = resolve(process.cwd(), 'public', relUrl.replace(/^\//, ''));
        expect(existsSync(diskPath), `Missing ${name}.${channel} file: ${diskPath}`).toBe(true);
      }
    }
  });

  it('2. Wires real /assets/textures/<pack>/ PBR sets with anisotropy=16, aoMap channel 0, anti-tiling shader, and animated water time', () => {
    const matLib = MaterialLibrary.getInstance();
    matLib.setGlobalEnvMap(ProceduralTextureGen.getEnvMapTexture('day', 256, 128));

    const brick = matLib.getMaterial('brick') as THREE.MeshStandardMaterial;
    expect(brick.map?.userData?.sourceUrl).toBe('/assets/textures/bata_merah/color.jpg');
    expect(brick.normalMap?.userData?.sourceUrl).toBe('/assets/textures/bata_merah/normal.jpg');
    expect(brick.roughnessMap?.userData?.sourceUrl).toBe('/assets/textures/bata_merah/roughness.jpg');
    expect(brick.aoMap?.userData?.sourceUrl).toBe('/assets/textures/bata_merah/ao.jpg');
    expect(brick.aoMap?.channel).toBe(0);
    expect(brick.map?.anisotropy).toBe(16);
    expect(brick.userData.hasRealLifeSurfaceShader).toBe(true);

    const fabric = matLib.getMaterial('fabric') as THREE.MeshStandardMaterial;
    expect(fabric.map?.userData?.sourceUrl).toBe('/assets/textures/kain_interior/color.jpg');
    expect(fabric.aoMap?.channel).toBe(0);

    const startTime = (matLib as any).waterUniforms.uWaterTime.value;
    matLib.updateWaterTime(0.05);
    expect((matLib as any).waterUniforms.uWaterTime.value).toBeCloseTo(startTime + 0.05, 4);
  });

  it('3. Terrain wires multi-layer photorealistic biome splat shader (uGrassMap/uSoilMap/uSandMap/uRockMap/normals) and preserves 2D clipping immunity', () => {
    const scene = new THREE.Scene();
    const terrain = new Terrain(scene, 200, 16);
    const uniforms = terrain.material.userData.contourUniforms;

    expect(terrain.material.customProgramCacheKey?.()).toBe('terrain_photoreal_biome_splat_v6');
    expect(uniforms.uGrassMap.value).not.toBeNull();
    expect(uniforms.uSoilMap.value).not.toBeNull();
    expect(uniforms.uSandMap.value).not.toBeNull();
    expect(uniforms.uRockMap.value).not.toBeNull();
    expect(uniforms.uGrassNormal.value).not.toBeNull();
    expect(uniforms.uRockNormal.value).not.toBeNull();
    expect(terrain.material.clippingPlanes).toBeNull();
  });

  it('4. Vehicles upgrade to MeshPhysicalMaterial clearcoat (>= 0.5) & HDRI reflections, and foliage/bark preserve coconut/pine roughness 0.88', () => {
    const matLib = MaterialLibrary.getInstance();
    matLib.setGlobalEnvMap(ProceduralTextureGen.getEnvMapTexture('day', 256, 128));
    const scene = new THREE.Scene();

    const traffic = new AmbientTrafficSystem(scene, null, null);
    const instBodyMat = traffic.bodyMesh.material as THREE.MeshPhysicalMaterial;
    expect(instBodyMat).toBeInstanceOf(THREE.MeshPhysicalMaterial);
    expect(instBodyMat.clearcoat).toBeGreaterThanOrEqual(0.5);
    expect(instBodyMat.envMapIntensity).toBeGreaterThanOrEqual(0.5);
    traffic.dispose();

    const drivable = createStandaloneVehicleVisual('sedan');
    expect(drivable.bodyMat).toBeInstanceOf(THREE.MeshPhysicalMaterial);
    expect(drivable.bodyMat.clearcoat).toBeGreaterThanOrEqual(0.5);
    expect(drivable.bodyMat.envMapIntensity).toBeGreaterThanOrEqual(0.5);
    drivable.dispose();

    const coconutGroup = AestheticLandscapeBuilder.buildMesh(
      { id: 'c1', type: 'tree_coconut_palm', position: new THREE.Vector3(), rotationY: 0, radius: 3.0 },
      matLib
    );
    const coconutTrunk = coconutGroup.getObjectByName('CoconutPalmTrunk') as THREE.Mesh;
    const coconutCanopy = coconutGroup.getObjectByName('CoconutPalmCanopy') as THREE.Mesh;
    const trunkMat = coconutTrunk.material as THREE.MeshStandardMaterial;
    const canopyMat = coconutCanopy.material as THREE.MeshStandardMaterial;
    expect(trunkMat.roughness).toBeCloseTo(0.88, 2);
    expect(trunkMat.normalMap).not.toBeNull();
    expect(canopyMat.roughness).toBeCloseTo(0.88, 2);
    expect(canopyMat.normalMap).not.toBeNull();

    const pineGroup = AestheticLandscapeBuilder.buildMesh(
      { id: 'p1', type: 'tree_highland_pine', position: new THREE.Vector3(), rotationY: 0, radius: 3.5 },
      matLib
    );
    const pineCanopy = pineGroup.getObjectByName('HighlandPineCanopy') as THREE.Mesh;
    const pineCanopyMat = pineCanopy.material as THREE.MeshStandardMaterial;
    expect(pineCanopyMat.roughness).toBeCloseTo(0.88, 2);
    expect(pineCanopyMat.normalMap).not.toBeNull();
    expect(pineCanopyMat.vertexColors).toBe(true);

    expect(GRAPHICS_PRESETS.high.pixelRatio).toBeGreaterThanOrEqual(1.75);
    expect(GRAPHICS_PRESETS.ultra.pixelRatio).toBeGreaterThanOrEqual(2.0);
  });

  it('5. Propagates envMap changes live to Terrain/Vehicles/Markings, avoids perturbNormalArb in water shader, and tiles arterial road UVs', () => {
    const matLib = MaterialLibrary.getInstance();
    const scene = new THREE.Scene();
    const terrain = new Terrain(scene, 200, 16);
    expect(terrain.material.roughnessMap).toBeNull();
    expect(terrain.material.roughness).toBeGreaterThanOrEqual(0.92);

    const traffic = new AmbientTrafficSystem(scene, null, null);
    const whiteMarking = RoadMaterialHelper.getWhiteMarkingMaterial();

    const nightEnv = ProceduralTextureGen.getEnvMapTexture('night', 256, 128);
    matLib.setGlobalEnvMap(nightEnv);
    expect(terrain.material.envMap).toBe(nightEnv);
    expect((traffic.bodyMesh.material as THREE.MeshPhysicalMaterial).envMap).toBe(nightEnv);
    expect(whiteMarking.envMap).toBe(nightEnv);

    const dayEnv = ProceduralTextureGen.getEnvMapTexture('day', 256, 128);
    matLib.setGlobalEnvMap(dayEnv);
    expect(terrain.material.envMap).toBe(dayEnv);
    expect((traffic.bodyMesh.material as THREE.MeshPhysicalMaterial).envMap).toBe(dayEnv);

    traffic.dispose();
    terrain.dispose();

    const matLibSrc = readFileSync(resolve(process.cwd(), 'src/materials/MaterialLibrary.ts'), 'utf8');
    expect(matLibSrc).toContain('normal = normalize( tbn * mapN );');
    expect(matLibSrc).not.toContain('perturbNormalArb(');

    const graph = new RoadGraph();
    const n0 = graph.getOrCreateNode(new THREE.Vector3(0, 0, -40));
    const n1 = graph.getOrCreateNode(new THREE.Vector3(0, 0, 40));
    const edge = graph.addEdge(n0.id, n1.id, 'arterial')!;
    const roadGroup = RoadGeometryBuilder.buildRoadMeshGroup(edge, graph, undefined);
    const roadMesh = roadGroup.getObjectByName('RoadMesh') as THREE.Mesh;
    const uvAttr = roadMesh.geometry.getAttribute('uv') as THREE.BufferAttribute;
    let maxU = 0;
    for (let i = 0; i < uvAttr.count; i++) {
      maxU = Math.max(maxU, uvAttr.getX(i));
    }
    expect(maxU).toBeGreaterThan(2.0);
  });

  it('6. Renders high-DPI anisotropic storefront signboards & road stencils, and keeps 2-storey Ruko signage 100% unobstructed by upper balcony', () => {
    const signTex = ProceduralTextureGen.getStoreSignboardTexture(1);
    expect(signTex.anisotropy).toBe(16);
    expect(signTex.generateMipmaps).toBe(true);
    if (signTex.image && typeof signTex.image.width === 'number') {
      expect(signTex.image.width).toBeGreaterThanOrEqual(1024);
      expect(signTex.image.height).toBeGreaterThanOrEqual(192);
    }

    const roadTex = ProceduralTextureGen.getRoadSurfaceNameTexture('JL. MALIOBORO');
    expect(roadTex.anisotropy).toBe(16);
    if (roadTex.image && typeof roadTex.image.width === 'number') {
      expect(roadTex.image.width).toBeGreaterThanOrEqual(1024);
      expect(roadTex.image.height).toBeGreaterThanOrEqual(256);
    }

    const rukoGroup = PrefabMeshBuilder.buildBuildingGroup({
      id: 'bld_ruko_test_1',
      presetKey: 'ruko_3fl',
      name: 'Ruko Malioboro Uji',
      category: 'commercial',
      position: new THREE.Vector3(0, 0, 0),
      rotationY: 0,
      width: 8,
      length: 14,
      floorCount: 2,
      floorHeight: 4.5,
      roofType: 'flat',
      roofOverhang: 0.6,
      wallMaterial: 'plaster',
      wallColor: '#f8fafc',
      roofMaterial: 'concrete',
    } as any);
    rukoGroup.updateMatrixWorld(true);

    let signMaxZ = -Infinity;
    let signMinY = Infinity;
    let signMaxY = -Infinity;
    let upperOverhangMaxZAboveSign = -Infinity;

    rukoGroup.traverse((child: THREE.Object3D) => {
      const mesh = child as THREE.Mesh;
      if (!mesh.isMesh || !mesh.geometry) return;
      const mat = Array.isArray(mesh.material) ? mesh.material[0] : mesh.material;
      mesh.geometry.computeBoundingBox();
      const box = mesh.geometry.boundingBox?.clone().applyMatrix4(mesh.matrixWorld);
      if (!box) return;
      if ((mat as THREE.MeshStandardMaterial)?.map === signTex || String((mat as any)?.map?.image?.width) === '1024') {
        if ((mat as THREE.MeshStandardMaterial)?.emissiveMap) {
          signMaxZ = Math.max(signMaxZ, box.max.z);
          signMinY = Math.min(signMinY, box.min.y);
          signMaxY = Math.max(signMaxY, box.max.y);
        }
      }
    });

    expect(signMaxZ).toBeGreaterThan(7.35);

    // Verify no balcony/planter mesh immediately above the signboard (within 2.0m above signMinY) overhangs past signMaxZ + 0.02m
    const posTmp = new THREE.Vector3();
    rukoGroup.traverse((child: THREE.Object3D) => {
      const mesh = child as THREE.Mesh;
      if (!mesh.isMesh || !mesh.geometry?.attributes?.position) return;
      const pos = mesh.geometry.attributes.position;
      for (let i = 0; i < pos.count; i++) {
        posTmp.fromBufferAttribute(pos, i).applyMatrix4(mesh.matrixWorld);
        if (posTmp.y > signMinY + 0.05 && posTmp.y < signMaxY + 1.8) {
          upperOverhangMaxZAboveSign = Math.max(upperOverhangMaxZAboveSign, posTmp.z);
        }
      }
    });
    expect(upperOverhangMaxZAboveSign).toBeLessThanOrEqual(signMaxZ + 0.02);
  });

  it('7. Builds connected NaN-free PBR bark tree trunks, smooth non-faceted road trees, and deduplicates overlapping sidewalk trees', () => {
    const matLib = MaterialLibrary.getInstance();
    const tamarind = AestheticLandscapeBuilder.buildMesh(
      { id: 't_asam', type: 'tree_asam_jawa', position: new THREE.Vector3(), rotationY: 0, radius: 3.2 },
      matLib
    );
    let trunkChecked = false;
    tamarind.traverse((obj) => {
      const m = obj as THREE.Mesh;
      if (!m.isMesh) return;
      const pos = m.geometry.attributes.position as THREE.BufferAttribute;
      for (let i = 0; i < pos.count; i++) {
        expect(Number.isFinite(pos.getX(i))).toBe(true);
        expect(Number.isFinite(pos.getY(i))).toBe(true);
        expect(Number.isFinite(pos.getZ(i))).toBe(true);
      }
      if (!trunkChecked) {
        m.geometry.computeBoundingBox();
        expect(Math.abs(m.geometry.boundingBox!.min.y)).toBeLessThan(0.02);
        const uv = m.geometry.attributes.uv as THREE.BufferAttribute;
        let maxV = 0;
        for (let i = 0; i < uv.count; i++) maxV = Math.max(maxV, uv.getY(i));
        expect(maxV).toBeGreaterThan(1.5);
        trunkChecked = true;
      }
    });
    expect(trunkChecked).toBe(true);

    const scene = new THREE.Scene();
    const terrain = new Terrain(scene, 200, 32);
    const roadMgr = new RoadManager(scene);
    roadMgr.terrain = terrain;
    // Register a LandscapeManager ONLY after building the road so RoadPropPlacer first populates road_trees,
    // then verify resnapAllPropsToTerrain deduplicates any colliding road tree within 7m!
    roadMgr.addRoad(new THREE.Vector3(0, 0, -40), new THREE.Vector3(0, 0, 40), 'arterial', undefined, {
      skipAnimation: true,
    });
    const landMgr = new LandscapeManager(scene);

    // Verify RoadPropPlacer tree materials are PBR bark + smooth non-flat-shaded foliage
    const trunkMat = (RoadPropPlacer as any).treeTrunkMat as THREE.MeshStandardMaterial;
    const folMat = (RoadPropPlacer as any).treeFoliageMat as THREE.MeshStandardMaterial;
    expect(trunkMat.map).not.toBeNull();
    expect(trunkMat.normalMap).not.toBeNull();
    expect(folMat.flatShading).toBe(false);
    expect(folMat.vertexColors).toBe(true);

    const beforeStats = roadMgr.propBatcher.getStats();
    const beforeTrees = beforeStats.buckets.road_trees?.count ?? 0;
    expect(beforeTrees).toBeGreaterThan(0);

    // Place a curated LandscapeManager tree right on top of the first road tree and run resnapAllPropsToTerrain
    const firstTreeMesh = roadMgr.propBatcher.getPartMesh('road_trees', 'RoadTreeTrunks')!;
    const instMat = new THREE.Matrix4();
    firstTreeMesh.getMatrixAt(0, instMat);
    const tx = instMat.elements[12];
    const tz = instMat.elements[14];

    landMgr.addItem(
      {
        id: 'curated_sidewalk_tree',
        type: 'tree_asam_jawa',
        position: new THREE.Vector3(tx + 0.5, 0, tz + 0.5),
        rotationY: 0,
        radius: 3.2,
      },
      { skipAnimation: true }
    );
    landMgr.resnapAllPropsToTerrain(terrain, roadMgr);

    const afterTrees = roadMgr.propBatcher.getStats().buckets.road_trees?.count ?? 0;
    expect(afterTrees).toBeLessThan(beforeTrees);

    landMgr.clearAll();
    roadMgr.clearAll();
    terrain.dispose();
  });

  it('8. Prevents roadbed trenches on inland mainland maps from turning roadside grass into beach sand, and hides pink cursor ring in immersive mode', () => {
    const scene = new THREE.Scene();
    const terrain = new Terrain(scene, 200, 40);
    terrain.activeGeographicPreset = 'mainland';
    const roadMgr = new RoadManager(scene);
    roadMgr.terrain = terrain;
    roadMgr.addRoad(new THREE.Vector3(0, 0, -50), new THREE.Vector3(0, 0, 50), 'arterial', undefined, {
      skipAnimation: true,
    });
    roadMgr.gradeTerrainForAllRoads();
    terrain.updateTerrainBiomeColors();

    const pos = terrain.mesh.geometry.attributes.position as THREE.BufferAttribute;
    const col = terrain.mesh.geometry.attributes.color as THREE.BufferAttribute;
    let checkedRoadsideVerts = 0;
    for (let i = 0; i < pos.count; i++) {
      const vx = Math.abs(pos.getX(i));
      const vz = Math.abs(pos.getZ(i));
      if (vx >= 18 && vx <= 26 && vz <= 35) {
        // Must be green grass (G > R and G > B), never warm beach sand (R > G > B)
        expect(col.getY(i)).toBeGreaterThan(col.getX(i));
        expect(col.getY(i)).toBeGreaterThan(col.getZ(i));
        checkedRoadsideVerts++;
      }
    }
    expect(checkedRoadsideVerts).toBeGreaterThan(0);

    if (typeof document !== 'undefined') {
      const dom = document.createElement('div');
      Object.defineProperty(dom, 'getBoundingClientRect', {
        value: () => ({ left: 0, top: 0, width: 800, height: 600 }),
      });
      const cam = new THREE.PerspectiveCamera(60, 800 / 600, 0.35, 4500);
      cam.position.set(0, 20, 20);
      cam.lookAt(0, 0, 0);
      cam.updateMatrixWorld(true);
      const grid = new GridSystem(scene, 200);
      const rayMgr = new RaycastManager(dom, cam, grid, scene);

      rayMgr.setCursorVisible(false);
      rayMgr.updateMousePosition(400, 300);
      expect(rayMgr.cursorMarker.visible).toBe(false);

      rayMgr.setCursorVisible(true);
      rayMgr.updateMousePosition(400, 300);
      expect(rayMgr.cursorMarker.visible).toBe(true);
    }

    roadMgr.clearAll();
    terrain.dispose();
  });
});
