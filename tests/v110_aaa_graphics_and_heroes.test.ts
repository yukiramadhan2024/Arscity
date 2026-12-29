import { describe, it, expect, afterEach } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import * as THREE from 'three';
import { blenderAssetManager } from '../src/assets/BlenderAssetManager';
import { LandscapeManager, type LandscapeType } from '../src/world/LandscapeManager';
import { AestheticLandscapeBuilder } from '../src/world/AestheticLandscapeBuilder';
import { MaterialLibrary } from '../src/materials/MaterialLibrary';
import {
  WindShaderUniforms,
  updateWindTime,
  applyWindShader,
  applyFoliageSubsurfaceShader,
} from '../src/materials/WindShader';
import { createMalioboroMapData } from '../src/world/MalioboroPreset';
import { Terrain } from '../src/world/Terrain';
import { RoadManager } from '../src/roads/RoadManager';
import { LANDSCAPE_CATALOG } from '../src/ui/components/LandscapeSubToolbar';
import { buildArscityCommandIndex } from '../src/ui/components/CommandPaletteModal';

const ROOT = process.cwd();
const HERO_SLOTS = [
  { key: 'tugu_nusantara', type: 'hero_tugu_nusantara' as LandscapeType },
  { key: 'gapura_nusantara', type: 'hero_gapura_nusantara' as LandscapeType },
  { key: 'kios_angkringan', type: 'hero_kios_angkringan' as LandscapeType },
  { key: 'ornate_street_lamp', type: 'hero_ornate_street_lamp' as LandscapeType },
] as const;

function parseGlbJson(filePath: string): any {
  const buf = fs.readFileSync(filePath);
  expect(buf.length).toBeGreaterThan(1024);
  expect(buf.readUInt32LE(0)).toBe(0x46546c67); // glTF magic
  expect(buf.readUInt32LE(4)).toBe(2);          // glTF v2
  const chunk0Len = buf.readUInt32LE(12);
  const chunk0Type = buf.readUInt32LE(16);
  expect(chunk0Type).toBe(0x4e4f534a); // JSON
  return JSON.parse(buf.subarray(20, 20 + chunk0Len).toString('utf8'));
}

afterEach(async () => {
  const matLib = MaterialLibrary.getInstance();
  matLib.setWetness(0);
  matLib.setNightGlow(0);
  for (const h of HERO_SLOTS) {
    await blenderAssetManager.resetSlotToProcedural('props', h.key);
  }
});

describe('Arscity v11.0 Gate 1 — AAA RTX 3070 Shaders & Blender 4.2 Nusantara Hero Landmarks', () => {
  it('1. Ships all 4 Draco-compressed Blender 4.2 Hero .glb landmarks grounded at min.y = 0 and wired in manifest.json', () => {
    const scriptPath = path.join(ROOT, 'scripts/blender/generate_nusantara_heroes.py');
    expect(fs.existsSync(scriptPath)).toBe(true);

    const manifest = JSON.parse(
      fs.readFileSync(path.join(ROOT, 'public/models/manifest.json'), 'utf8')
    );

    for (const hero of HERO_SLOTS) {
      const entry = manifest.categories?.props?.[hero.key];
      expect(entry, `manifest props.${hero.key}`).toBeDefined();
      expect(entry.path).toBe(`/models/props/${hero.key}.glb`);

      const glbPath = path.join(ROOT, 'public/models/props', `${hero.key}.glb`);
      expect(fs.existsSync(glbPath), `Missing ${hero.key}.glb`).toBe(true);
      const gltf = parseGlbJson(glbPath);

      // Verify Draco compression extension is used
      expect(gltf.extensionsUsed || []).toContain('KHR_draco_mesh_compression');

      // Verify strict min.y = 0 grounding across all POSITION accessors
      const accessors = gltf.accessors || [];
      let globalMinY = Infinity;
      for (const mesh of gltf.meshes || []) {
        for (const prim of mesh.primitives || []) {
          const posIdx = prim.attributes?.POSITION;
          if (posIdx !== undefined && accessors[posIdx]?.min) {
            globalMinY = Math.min(globalMinY, accessors[posIdx].min[1]);
          }
        }
      }
      expect(Number.isFinite(globalMinY)).toBe(true);
      expect(Math.abs(globalMinY)).toBeLessThan(0.02);
    }
  });

  it('2. Features all 4 Nusantara Heroes in MalioboroPreset and exposes them in Landscape Catalog & Command Palette', () => {
    const malioboro = createMalioboroMapData();
    const landItems = malioboro.landscape || [];
    const cmdIndex = buildArscityCommandIndex();

    for (const hero of HERO_SLOTS) {
      expect(
        landItems.some((it) => it.type === hero.type),
        `MalioboroPreset should include ${hero.type}`
      ).toBe(true);
      expect(
        LANDSCAPE_CATALOG.some((c) => c.type === hero.type),
        `LANDSCAPE_CATALOG should include ${hero.type}`
      ).toBe(true);
      expect(
        cmdIndex.some((c) => c.id === `nature:${hero.type}`),
        `CommandPalette should index nature:${hero.type}`
      ).toBe(true);
    }

    // Verify all Malioboro hero landmarks & their plazas sit strictly inside 400x400m playable terrain ([-190, +190])
    const heroItems = landItems.filter(
      (it) => String(it.type).startsWith('hero_') || String(it.id).includes('plaza_gapura') || String(it.id).includes('plaza_tugu')
    );
    expect(heroItems.length).toBeGreaterThanOrEqual(12);
    for (const it of heroItems) {
      const [hx, , hz] = it.position;
      expect(Math.abs(hx), `${it.id} x=${hx} must be inside 400m terrain`).toBeLessThanOrEqual(185);
      expect(Math.abs(hz), `${it.id} z=${hz} must be inside 400m terrain`).toBeLessThanOrEqual(185);
    }

    // Verify resnapAllPropsToTerrain keeps every Malioboro hero grounded at y >= 0 (never sunk in road trench)
    const scene = new THREE.Scene();
    const terrain = new Terrain(scene, 400, 64);
    const roadMgr = new RoadManager(scene);
    for (const node of malioboro.roads.nodes) {
      roadMgr.graph.nodes.set(node.id, {
        id: node.id,
        position: new THREE.Vector3(node.x, node.y, node.z),
        connectedEdgeIds: [],
      });
    }
    for (const edge of malioboro.roads.edges) {
      const s = roadMgr.graph.nodes.get(edge.startNodeId);
      const e = roadMgr.graph.nodes.get(edge.endNodeId);
      if (s && e) roadMgr.addRoad(s.position, e.position, edge.type);
    }
    const landMgr = new LandscapeManager(scene);
    for (const item of landItems) {
      if (String(item.type).startsWith('hero_')) {
        landMgr.addItem(
          {
            id: item.id,
            type: item.type as LandscapeType,
            position: new THREE.Vector3(item.position[0], item.position[1], item.position[2]),
            rotationY: item.rotationY,
            width: item.width,
            length: item.length,
          },
          { skipAnimation: true }
        );
      }
    }
    landMgr.resnapAllPropsToTerrain(terrain, roadMgr);
    for (const [id, item] of landMgr.items.entries()) {
      expect(item.position.y, `Hero ${id} must never sink below ground`).toBeGreaterThanOrEqual(0);
    }
    landMgr.dispose();
  });

  it('3. Builds grounded procedural PBR fallbacks with night glow and hot-swaps live Blender hero overrides cleanly', async () => {
    const scene = new THREE.Scene();
    const landMgr = new LandscapeManager(scene);
    const matLib = MaterialLibrary.getInstance();

    // Verify all 4 procedural fallbacks are grounded at min.y ~ 0 and expose night-glow lamps
    for (const hero of HERO_SLOTS) {
      const built = AestheticLandscapeBuilder.buildMesh(
        {
          id: `test_${hero.key}`,
          type: hero.type,
          position: new THREE.Vector3(0, 0, 0),
        },
        matLib
      );
      built.updateMatrixWorld(true);
      const box = new THREE.Box3().setFromObject(built);
      expect(box.isEmpty()).toBe(false);
      expect(Math.abs(box.min.y)).toBeLessThan(0.15);

      let hasNightGlow = false;
      built.traverse((obj) => {
        if ((obj as THREE.Mesh).isMesh) {
          const m = obj as THREE.Mesh;
          if (m.userData?.isNightGlow || (m.material as THREE.Material)?.userData?.isNightGlow) {
            hasNightGlow = true;
          }
        }
      });
      expect(hasNightGlow, `${hero.type} fallback should have warm night glow`).toBe(true);
    }

    // Place 2 Tugu hero items, apply v1 synthetic Blender override, verify hot-swap, v1->v2 in-place hot-reload,
    // shared BufferGeometry survival when deleting 1 instance, night glow, and clean revert
    const placed = landMgr.createItem('hero_tugu_nusantara', new THREE.Vector3(10, 0, -20));
    const placed2 = landMgr.createItem('hero_tugu_nusantara', new THREE.Vector3(30, 0, -20));
    expect(landMgr.getItemMesh(placed.id)?.userData.isBlenderHero).toBeFalsy();

    const syntheticTuguV1 = new THREE.Group();
    const sharedStoneGeoV1 = new THREE.BoxGeometry(3, 10, 3);
    const stone = new THREE.Mesh(
      sharedStoneGeoV1,
      new THREE.MeshStandardMaterial({ name: 'CarvedStone', color: 0x555555 })
    );
    stone.position.y = 5;
    const lantern = new THREE.Mesh(
      new THREE.SphereGeometry(0.4, 8, 8),
      new THREE.MeshStandardMaterial({ name: 'WarmLamp_Uplight', color: 0xffe4aa })
    );
    lantern.name = 'WarmLamp_UplightMesh';
    lantern.position.y = 1.2;
    syntheticTuguV1.add(stone, lantern);

    blenderAssetManager.registerSyntheticOverrideForTest('props', 'tugu_nusantara', syntheticTuguV1, {
      fileName: 'tugu_nusantara_v1.glb',
    });

    const swapped = await landMgr.tryApplyBlenderHeroOverrides();
    expect(swapped).toBeGreaterThanOrEqual(1);
    const updatedMeshV1 = landMgr.getItemMesh(placed.id)!;
    expect(updatedMeshV1.userData.isBlenderHero).toBe(true);
    expect(updatedMeshV1.position.x).toBeCloseTo(10, 2);
    expect(updatedMeshV1.position.z).toBeCloseTo(-20, 2);

    // Deleting one instance MUST NOT call dispose() on the shared cached GLTF BufferGeometry
    let sharedDisposeCalls = 0;
    const origDispose = sharedStoneGeoV1.dispose.bind(sharedStoneGeoV1);
    sharedStoneGeoV1.dispose = () => {
      sharedDisposeCalls++;
      origDispose();
    };
    landMgr.removeItem(placed2.id);
    expect(sharedDisposeCalls).toBe(0);

    // Updating the same hero slot in-place (GLB v1 -> GLB v2 via auto hot-reload) MUST rebuild live placed meshes!
    const syntheticTuguV2 = new THREE.Group();
    const stoneV2 = new THREE.Mesh(
      new THREE.BoxGeometry(4, 12, 4),
      new THREE.MeshStandardMaterial({ name: 'CarvedStoneV2', color: 0x777777 })
    );
    stoneV2.name = 'TuguV2_Body';
    stoneV2.position.y = 6;
    const lanternV2 = new THREE.Mesh(
      new THREE.SphereGeometry(0.45, 8, 8),
      new THREE.MeshStandardMaterial({ name: 'WarmLamp_UplightV2', color: 0xffe4aa })
    );
    lanternV2.name = 'WarmLamp_UplightMeshV2';
    lanternV2.position.y = 1.5;
    syntheticTuguV2.add(stoneV2, lanternV2);

    blenderAssetManager.registerSyntheticOverrideForTest('props', 'tugu_nusantara', syntheticTuguV2, {
      fileName: 'tugu_nusantara_v2.glb',
    });
    await landMgr.tryApplyBlenderHeroOverrides();
    const updatedMeshV2 = landMgr.getItemMesh(placed.id)!;
    expect(updatedMeshV2).not.toBe(updatedMeshV1);
    expect(updatedMeshV2.userData.isBlenderHero).toBe(true);
    let foundV2Mesh = false;
    updatedMeshV2.traverse((o) => {
      if (o.name === 'TuguV2_Body') foundV2Mesh = true;
    });
    expect(foundV2Mesh).toBe(true);

    // Night glow turns on cloned lantern emissive material cleanly
    landMgr.updateNightGlow(1.0);
    let lampEmissive = 0;
    updatedMeshV2.traverse((obj) => {
      if ((obj as THREE.Mesh).isMesh && obj.userData?.isNightGlow) {
        lampEmissive = ((obj as THREE.Mesh).material as THREE.MeshStandardMaterial).emissiveIntensity;
      }
    });
    expect(lampEmissive).toBeGreaterThan(2.0);

    // Resetting reverts cleanly back to procedural PBR fallback
    await blenderAssetManager.resetSlotToProcedural('props', 'tugu_nusantara');
    await landMgr.tryApplyBlenderHeroOverrides();
    expect(landMgr.getItemMesh(placed.id)?.userData.isBlenderHero).toBeFalsy();

    sharedStoneGeoV1.dispose = origDispose;
    landMgr.dispose();
  });

  it('4. Upgrades Wet Asphalt Micro-Puddle & Rain-Sheen shader (roughness 0.08-0.15 wet patches, clean dry recovery)', () => {
    const matLib = MaterialLibrary.getInstance();
    const asphalt = matLib.getMaterial('road_asphalt');
    const uniforms = matLib.getWetPuddleUniforms();

    expect(uniforms.uMicroPuddleRoughMin.value).toBeCloseTo(0.08, 2);
    expect(uniforms.uMicroPuddleRoughMax.value).toBeCloseTo(0.15, 2);
    expect(asphalt.userData.hasOrganicWetPuddleShader).toBe(true);

    // Inspect compiled shader hooks directly via mock shader object
    const mockShader: any = {
      uniforms: {},
      vertexShader: '#include <common>\n#include <worldpos_vertex>',
      fragmentShader:
        '#include <common>\n#include <color_fragment>\n#include <roughnessmap_fragment>\n#include <dithering_fragment>',
    };
    asphalt.onBeforeCompile(mockShader, {} as any);
    expect(mockShader.fragmentShader).toContain('arscityMicroPuddleMask');
    expect(mockShader.fragmentShader).toContain('uMicroPuddleRoughMin');
    expect(mockShader.fragmentShader).toContain('uMicroPuddleRoughMax');
    expect(mockShader.fragmentShader).toContain('uRainTime');

    // Wet night transitions boost streetlight reflection and lower roughness smoothly
    matLib.setNightGlow(1.0);
    matLib.setWetness(1.0);
    const t0 = uniforms.uRainTime.value;
    matLib.updateWaterTime(0.05);
    expect(uniforms.uRainTime.value).toBeGreaterThan(t0);
    expect(uniforms.uWetnessFactor.value).toBeCloseTo(1.0, 2);
    expect(uniforms.uNightStreetlightBoost.value).toBeCloseTo(1.0, 2);
    expect(asphalt.roughness).toBeLessThan(0.35);

    // Clear weather drying restores dry calibrated matte asphalt
    matLib.setNightGlow(0.0);
    matLib.setWetness(0.0);
    expect(uniforms.uWetnessFactor.value).toBe(0);
    expect(uniforms.uNightStreetlightBoost.value).toBe(0);
    expect(asphalt.roughness).toBeGreaterThanOrEqual(0.88);
    expect(asphalt.color.getHex()).toBe(0x8c939c);
  });

  it('5. Upgrades Foliage Wind Gust + Sun-Backlit Subsurface shader synced to rain, wind & day/night sun', () => {
    const foliageMat = new THREE.MeshStandardMaterial({ color: 0x4d7c4d });
    applyFoliageSubsurfaceShader(foliageMat);
    expect(foliageMat.userData.hasWindGustV11).toBe(true);
    expect(foliageMat.userData.hasSunBacklitSSS).toBe(true);

    const mockShader: any = {
      uniforms: {},
      vertexShader: '#include <begin_vertex>\n#include <worldpos_vertex>',
      fragmentShader: '#include <dithering_fragment>',
    };
    foliageMat.onBeforeCompile(mockShader, {} as any);
    expect(mockShader.vertexShader).toContain('uGustFactor');
    expect(mockShader.vertexShader).toContain('gustFront');
    expect(mockShader.fragmentShader).toContain('uSunDirection');
    expect(mockShader.fragmentShader).toContain('sunDirView');
    expect(mockShader.fragmentShader).toContain('viewMatrix');
    expect(mockShader.fragmentShader).toContain('forwardScatter');
    expect(mockShader.fragmentShader).toContain('uSunBacklightIntensity');

    // Calm clear day -> warm sun backlight active, moderate gust
    updateWindTime(0.1, 0.8, {
      rainIntensity: 0.0,
      sunDirection: new THREE.Vector3(0.8, 0.25, 0.3),
      nightFactor: 0.0,
    });
    const calmGust = WindShaderUniforms.uGustFactor.value;
    const dayBacklight = WindShaderUniforms.uSunBacklightIntensity.value;
    expect(dayBacklight).toBeGreaterThan(0.35);

    // Stormy rain night -> stronger wind gusts, backlight fades cleanly to 0
    updateWindTime(0.1, 2.4, {
      rainIntensity: 1.0,
      sunDirection: new THREE.Vector3(0.0, -0.5, 0.8),
      nightFactor: 1.0,
    });
    expect(WindShaderUniforms.uGustFactor.value).toBeGreaterThan(calmGust);
    expect(WindShaderUniforms.uSunBacklightIntensity.value).toBeCloseTo(0, 3);

    const simpleMat = new THREE.MeshStandardMaterial({ color: 0x3b7a3e });
    applyWindShader(simpleMat);
    const simpleShader: any = { uniforms: {}, vertexShader: '#include <begin_vertex>', fragmentShader: '' };
    simpleMat.onBeforeCompile(simpleShader, {} as any);
    expect(simpleShader.vertexShader).toContain('uGustFactor');

    foliageMat.dispose();
    simpleMat.dispose();
  });
});
