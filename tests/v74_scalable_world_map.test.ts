import { describe, it, expect, beforeEach } from 'vitest';
import * as THREE from 'three';
import * as fs from 'fs';
import * as path from 'path';
import { Terrain } from '../src/world/Terrain';
import {
  MAP_SIZE_PRESETS,
  MAX_MAP_SIZE_METERS,
  TERRAIN_CHUNK_SIZE_METERS,
  getMapSizePreset,
} from '../src/world/MapCustomGenerator';
import { LightingSystem } from '../src/core/engine/LightingSystem';
import { GridSystem } from '../src/world/GridSystem';
import { CameraController } from '../src/core/engine/CameraController';
import { RoadManager } from '../src/roads/RoadManager';
import { BuildingManager } from '../src/buildings/BuildingManager';
import { LandscapeManager } from '../src/world/LandscapeManager';
import { RiverManager } from '../src/world/RiverManager';
import { CitySerializer } from '../src/io/CitySerializer';
import {
  INITIAL_GEOGRAPHY_PRESETS,
  GAME_MODE_OPTIONS,
} from '../src/ui/components/NewMapCustomizerModal';
import { MAP_EXPANSION_SIZES } from '../src/ui/components/TerraformSubToolbar';

describe('Arscity v7.4 Gate 1 — Scalable World Map (400m-2000m), 200m Chunked Terrain & Camera-Anchored Shadows', () => {
  let scene: THREE.Scene;

  beforeEach(() => {
    scene = new THREE.Scene();
  });

  it('1. Defines the 5 official MAP_SIZE_PRESETS (400m-2000m) with exact labels, hectares, chunk counts, and WASM-safe segments', () => {
    expect(TERRAIN_CHUNK_SIZE_METERS).toBe(200);
    expect(MAX_MAP_SIZE_METERS).toBe(2000);
    expect(MAP_SIZE_PRESETS.length).toBe(5);

    expect(MAP_SIZE_PRESETS.map((p) => p.size)).toEqual([400, 800, 1200, 1600, 2000]);
    expect(MAP_SIZE_PRESETS.map((p) => p.areaHa)).toEqual([16, 64, 144, 256, 400]);
    expect(MAP_SIZE_PRESETS.map((p) => p.chunkCount)).toEqual([4, 16, 36, 64, 100]);
    expect(MAP_SIZE_PRESETS[0].label).toContain('Kompak');
    expect(MAP_SIZE_PRESETS[1].label).toContain('Menengah');
    expect(MAP_SIZE_PRESETS[2].label).toContain('Besar');
    expect(MAP_SIZE_PRESETS[3].label).toContain('Luas');
    expect(MAP_SIZE_PRESETS[4].label).toContain('Metropolitan');

    for (const preset of MAP_SIZE_PRESETS) {
      expect(preset.performanceLabel.length).toBeGreaterThan(4);
      expect(preset.recommendedSegments).toBeLessThanOrEqual(320);
      expect(preset.recommendedSegments % preset.chunksPerSide).toBe(0);
      expect(getMapSizePreset(preset.size).size).toBe(preset.size);
    }
  });

  it('2. Builds modular 200m x 200m frustum-culled terrain chunks backed by unified heightmap Float32Array while preserving terrain.mesh callers', () => {
    const terrain = new Terrain(scene, 400, 64);
    expect(terrain.chunkMeshes.length).toBe(4);
    expect(terrain.chunkGridSize).toBe(2);
    expect(terrain.mesh.visible).toBe(false);
    expect(terrain.chunkGroup.visible).toBe(true);
    expect(terrain.unifiedHeightmap).toBeInstanceOf(Float32Array);
    expect(terrain.unifiedHeightmap.length).toBe(65 * 65);

    for (const chunk of terrain.chunkMeshes) {
      expect(chunk.frustumCulled).toBe(true);
      expect(chunk.geometry.boundingBox).not.toBeNull();
      expect(chunk.geometry.boundingSphere).not.toBeNull();
      const sizeVec = new THREE.Vector3();
      chunk.geometry.boundingBox!.getSize(sizeVec);
      expect(sizeVec.x).toBeCloseTo(200, 1);
      expect(sizeVec.z).toBeCloseTo(200, 1);
      expect(chunk.geometry.attributes.position).toBe(terrain.mesh.geometry.attributes.position);
    }

    // Sculpt elevation at (-100, -100) and verify unifiedHeightmap + chunk boundingBox update
    terrain.modifyElevation(-100, -100, 30, 8.5, 'raise');
    const h = terrain.getHeightAt(-100, -100);
    expect(h).toBeGreaterThan(7.0);

    const hm = terrain.getUnifiedHeightmap();
    let maxHm = -Infinity;
    for (let i = 0; i < hm.length; i++) {
      if (hm[i] > maxHm) maxHm = hm[i];
    }
    expect(maxHm).toBeGreaterThan(7.0);

    const chunk00 = terrain.chunkGroup.getObjectByName('TerrainChunk_0_0') as THREE.Mesh;
    expect(chunk00).toBeDefined();
    expect(chunk00.geometry.boundingBox!.max.y).toBeGreaterThan(7.0);

    // Raycasting against terrain.mesh still functions for legacy callers
    terrain.mesh.updateMatrixWorld(true);
    const ray = new THREE.Raycaster(new THREE.Vector3(-100, 100, -100), new THREE.Vector3(0, -1, 0));
    const hits = ray.intersectObject(terrain.mesh, false);
    expect(hits.length).toBeGreaterThan(0);
    expect(hits[0].point.y).toBeCloseTo(h, 0);

    // Material override propagates cleanly to all chunks and restores
    const overrideMat = new THREE.MeshStandardMaterial({ color: 0xffffff });
    terrain.setMaterialOverride(overrideMat);
    for (const chunk of terrain.chunkMeshes) {
      expect(chunk.material).toBe(overrideMat);
    }
    terrain.setMaterialOverride(null);
    for (const chunk of terrain.chunkMeshes) {
      expect(chunk.material).toBe(terrain.material);
    }
    overrideMat.dispose();
    terrain.dispose();
  });

  it('3. Non-destructively expands map bounds up to 2000m (100 chunks) and supports Live Expansion Boundary Preview', () => {
    const terrain = new Terrain(scene, 400, 64);
    terrain.modifyElevation(0, 0, 35, 5.4, 'raise');
    const centerBefore = terrain.getHeightAt(0, 0);
    const innerBefore = terrain.getHeightAt(35, -35);

    // Hover preview for 1600m
    terrain.setExpansionPreviewBounds(1600);
    expect(terrain.activeExpansionPreviewSize).toBe(1600);
    expect(terrain.expansionPreviewGroup.visible).toBe(true);
    expect(terrain.expansionPreviewGroup.getObjectByName('ExpansionPreviewOuterBorder')).toBeDefined();

    // Preview for smaller/current size hides preview cleanly
    terrain.setExpansionPreviewBounds(400);
    expect(terrain.activeExpansionPreviewSize).toBeNull();
    expect(terrain.expansionPreviewGroup.visible).toBe(false);

    // Re-enable preview then expand to 1200m -> preview auto-clears, 36 chunks created
    terrain.setExpansionPreviewBounds(1200);
    const res1200 = terrain.expandMapBounds(1200);
    expect(res1200.newSize).toBe(1200);
    expect(terrain.activeExpansionPreviewSize).toBeNull();
    expect(terrain.chunkMeshes.length).toBe(36);
    expect(terrain.segments).toBeLessThanOrEqual(320);
    expect(terrain.getHeightAt(0, 0)).toBeCloseTo(centerBefore, 3);
    expect(terrain.getHeightAt(35, -35)).toBeCloseTo(innerBefore, 1);

    // Expand all the way to 2000m (Metropolitan, 100 chunks of 200m x 200m)
    const res2000 = terrain.expandMapBounds(2000);
    expect(res2000.newSize).toBe(2000);
    expect(terrain.size).toBe(2000);
    expect(terrain.chunkGridSize).toBe(10);
    expect(terrain.chunkMeshes.length).toBe(100);
    expect(terrain.segments).toBeLessThanOrEqual(320);
    expect(terrain.getHeightAt(0, 0)).toBeCloseTo(centerBefore, 3);

    for (const chunk of terrain.chunkMeshes) {
      const sz = new THREE.Vector3();
      chunk.geometry.boundingBox!.getSize(sz);
      expect(sz.x).toBeCloseTo(200, 1);
      expect(sz.z).toBeCloseTo(200, 1);
    }

    // Oversized request (> 2000m) safely clamps to 2000m
    const clamped = terrain.expandMapBounds(3200);
    expect(clamped.newSize).toBe(2000);

    terrain.dispose();
  });

  it('4. Anchors texel-snapped directional shadows tightly around camera (+-110m FP, +-180m Orbit, always < 220m on 2000m maps)', () => {
    const lighting = new LightingSystem(scene);

    // First-Person mode -> +-110m
    const fpRadius = lighting.setCameraAnchoredShadowMode('first_person', 2000);
    expect(fpRadius).toBe(110);
    expect(lighting.sunLight.shadow.camera.right).toBe(110);
    expect(lighting.sunLight.shadow.camera.left).toBe(-110);
    expect(lighting.sunLight.shadow.camera.right).toBeLessThan(220);

    // Orbit mode on 2000m metropolitan map -> +-180m (strictly < 220m)
    const orbitRadius = lighting.setCameraAnchoredShadowMode('orbit', 2000);
    expect(orbitRadius).toBe(180);
    expect(lighting.sunLight.shadow.camera.right).toBe(180);
    expect(lighting.sunLight.shadow.camera.top).toBe(180);
    expect(lighting.sunLight.shadow.camera.right).toBeLessThan(220);

    // Texel snapping across far corner of 2000m map
    const farTarget = new THREE.Vector3(643.27, 0, -781.64);
    lighting.updateCameraAnchoredShadow(farTarget, 'orbit', 2000);
    const texel = lighting.lastTexelSize;
    expect(texel).toBeCloseTo(360 / 2048, 5);
    const snapped = lighting.sunLight.target.position;
    expect(Math.abs(snapped.x - farTarget.x)).toBeLessThanOrEqual(texel);
    expect(Math.abs(snapped.z - farTarget.z)).toBeLessThanOrEqual(texel);
    expect(Math.abs(snapped.x / texel - Math.round(snapped.x / texel))).toBeLessThan(1e-4);
    expect(Math.abs(snapped.z / texel - Math.round(snapped.z / texel))).toBeLessThan(1e-4);

    lighting.dispose();
  });

  it('5. Integrates 5 Map Sizes, 6 Initial Geographies & Game Mode in single NewMapCustomizerModal and persists mapSize + gameMode in CitySerializer', () => {
    expect(INITIAL_GEOGRAPHY_PRESETS.map((g) => g.id)).toEqual([
      'mainland',
      'coastal_beach',
      'island',
      'archipelago',
      'mountain_valley',
      'caldera_lake',
    ]);
    expect(GAME_MODE_OPTIONS.map((m) => m.id)).toEqual(['sandbox', 'simulation']);
    expect(MAP_EXPANSION_SIZES).toEqual([400, 600, 800, 1000, 1200]);

    const modalSrc = fs.readFileSync(
      path.resolve(__dirname, '../src/ui/components/NewMapCustomizerModal.tsx'),
      'utf-8'
    );
    expect(modalSrc).toContain('MAP_SIZE_PRESETS');
    expect(modalSrc).toContain('Sandbox Bebas');
    expect(modalSrc).toContain('Simulasi Tata Ruang');
    expect(modalSrc).toContain('Danau Kaldera');

    const toolbarSrc = fs.readFileSync(
      path.resolve(__dirname, '../src/ui/components/TerraformSubToolbar.tsx'),
      'utf-8'
    );
    expect(toolbarSrc).toContain('setExpansionPreviewBounds');
    expect(toolbarSrc).toContain('MAP_SIZE_PRESETS');

    // CitySerializer roundtrip for 2000m + sandbox mode
    const terrain = new Terrain(scene, 400, 64);
    terrain.expandMapBounds(2000);
    const gridSystem = new GridSystem(scene, 400, 1);
    const mockDom = {
      clientWidth: 1280,
      clientHeight: 720,
      addEventListener: () => {},
      removeEventListener: () => {},
    } as any;
    const cameraController = new CameraController(mockDom);
    let currentGameMode: 'sandbox' | 'simulation' = 'sandbox';

    const mockEngine: any = {
      terrain,
      gridSystem,
      cameraController,
      roadManager: new RoadManager(scene),
      buildingManager: new BuildingManager(scene),
      lotManager: { lots: new Map(), evaluateAllLots: () => {} },
      landscapeManager: new LandscapeManager(scene),
      riverManager: new RiverManager(scene, terrain),
      lightingSystem: { currentHour: 9.0, currentDayOfYear: 172 },
      weatherSystem: { currentWeather: 'clear' },
      get gameMode() {
        return currentGameMode;
      },
      setGameMode(mode: 'sandbox' | 'simulation') {
        currentGameMode = mode;
      },
      setTimeOfDay: () => {},
      setWeather: () => {},
    };

    const saved = CitySerializer.serialize(mockEngine, 'Metropolitan Sandbox 2000m');
    expect(saved.mapSize).toBe(2000);
    expect(saved.gameMode).toBe('sandbox');

    // Reset back to 400m + simulation and verify full restore
    terrain.resize(400);
    currentGameMode = 'simulation';
    const res = CitySerializer.deserialize(mockEngine, saved);
    expect(res.success).toBe(true);
    expect(terrain.size).toBe(2000);
    expect(terrain.chunkMeshes.length).toBe(100);
    expect(gridSystem.size).toBe(2000);
    expect(currentGameMode).toBe('sandbox');

    cameraController.dispose();
    terrain.dispose();
  });
});
