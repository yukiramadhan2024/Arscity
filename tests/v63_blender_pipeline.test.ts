import { describe, it, expect, vi } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import * as THREE from 'three';
import { BlenderAssetManager } from '../src/assets/BlenderAssetManager';
import { AmbientTrafficSystem } from '../src/simulation/AmbientTrafficSystem';
import { AmbientPedestrianSystem } from '../src/simulation/AmbientPedestrianSystem';
import { LandscapeManager } from '../src/world/LandscapeManager';
import { RoadPropPlacer } from '../src/roads/RoadPropPlacer';
import { FirstPersonFurnitureBuilder } from '../src/buildings/FirstPersonFurnitureCatalog';

const ROOT = process.cwd();

describe('Arscity v6.3 Gate 4 — Drop-In Blender 3D Pipeline (.GLB + Draco)', () => {
  it('provides local Draco decoder assets, valid 6-category manifest.json, validator, and Blender export script', () => {
    const requiredFiles = [
      'public/draco/draco_decoder.js',
      'public/draco/draco_decoder.wasm',
      'public/draco/draco_wasm_wrapper.js',
      'public/models/manifest.json',
      'scripts/validate-glb.mjs',
      'scripts/blender/export_arscity_glb.py',
    ];
    for (const rel of requiredFiles) {
      const full = path.join(ROOT, rel);
      expect(fs.existsSync(full), `Expected file to exist: ${rel}`).toBe(true);
      expect(fs.statSync(full).size).toBeGreaterThan(0);
    }

    const manifest = JSON.parse(
      fs.readFileSync(path.join(ROOT, 'public/models/manifest.json'), 'utf8')
    );
    expect(manifest.dracoDecoderPath).toBe('/draco/');
    for (const cat of ['vehicles', 'npcs', 'trees', 'props', 'furniture', 'buildings']) {
      expect(manifest.categories[cat]).toBeDefined();
      expect(Object.keys(manifest.categories[cat]).length).toBeGreaterThan(0);
    }
  });

  it('silently falls back to null with zero console.error calls when no .glb override exists', async () => {
    const errSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const mgr = new BlenderAssetManager();
    const res = await mgr.loadSlot('vehicles', 'mpv');
    expect(res).toBeNull();
    expect(errSpy).not.toHaveBeenCalled();

    const summary = mgr.getStatusSummary();
    expect(summary.customLoadedCount).toBe(0);
    errSpy.mockRestore();
    mgr.dispose();
  });

  it('normalizeLoadedAsset grounds min.y to 0, sets anisotropy = 16, alphaTest = 0.45 for foliage, and clamps matte roughness >= 0.70', () => {
    const mgr = new BlenderAssetManager();
    const root = new THREE.Group();

    const tex = new THREE.DataTexture(new Uint8Array([255, 255, 255, 255]), 1, 1, THREE.RGBAFormat);
    const bodyMat = new THREE.MeshStandardMaterial({
      name: 'StoneWall',
      color: 0xd1d5db,
      roughness: 0.25,
      metalness: 0.0,
      map: tex,
    });
    const bodyMesh = new THREE.Mesh(new THREE.BoxGeometry(2, 3, 2), bodyMat);
    bodyMesh.position.set(0, 5, 0); // floating above ground
    root.add(bodyMesh);

    const leafMat = new THREE.MeshStandardMaterial({
      name: 'PalmLeaves',
      color: 0x4d7c4d,
      transparent: true,
      roughness: 0.4,
      metalness: 0.0,
    });
    const leafMesh = new THREE.Mesh(new THREE.PlaneGeometry(1.5, 1.5), leafMat);
    leafMesh.position.set(0, 7, 0);
    root.add(leafMesh);

    mgr.normalizeLoadedAsset(root, { isFoliage: true, maxAnisotropy: 16 });

    const bbox = new THREE.Box3().setFromObject(root);
    expect(Math.abs(bbox.min.y)).toBeLessThan(1e-4);
    expect(bodyMat.map?.anisotropy).toBe(16);
    expect(bodyMat.roughness).toBeGreaterThanOrEqual(0.70);
    expect(leafMat.alphaTest).toBeCloseTo(0.45, 3);
    expect(leafMat.side).toBe(THREE.DoubleSide);
    expect(leafMat.transparent).toBe(false);

    bodyMesh.geometry.dispose();
    leafMesh.geometry.dispose();
    bodyMat.dispose();
    leafMat.dispose();
    tex.dispose();
    mgr.dispose();
  });

  it('extractInstancedSubMeshes bakes local transforms and cloneRiggedAsset clones cleanly without mutating source', () => {
    const mgr = new BlenderAssetManager();
    const root = new THREE.Group();
    const child = new THREE.Group();
    child.position.set(2, 1, 0);
    const mat = new THREE.MeshStandardMaterial({ color: 0x8da9c4 });
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), mat);
    mesh.name = 'ChassisPart';
    mesh.position.set(0, 0.5, 0);
    child.add(mesh);
    root.add(child);

    const parts = mgr.extractInstancedSubMeshes(root);
    expect(parts.length).toBe(1);
    expect(parts[0].name).toBe('ChassisPart');
    parts[0].geometry.computeBoundingBox();
    expect(parts[0].geometry.boundingBox!.min.x).toBeCloseTo(1.5, 3);
    expect(parts[0].geometry.boundingBox!.min.y).toBeCloseTo(1.0, 3);

    const cloned = mgr.cloneRiggedAsset(root);
    expect(cloned).not.toBe(root);
    cloned.position.x = 10;
    expect(root.position.x).toBe(0);

    parts[0].geometry.dispose();
    mesh.geometry.dispose();
    mat.dispose();
    mgr.dispose();
  });

  it('runs optional Blender override hooks across all 5 subsystems cleanly with no errors when GLBs are absent', async () => {
    const scene = new THREE.Scene();
    const traffic = new AmbientTrafficSystem(scene, null, null, 12);
    const ped = new AmbientPedestrianSystem(scene, null, null, null, 12);
    const land = new LandscapeManager(scene);

    expect(await traffic.tryApplyBlenderVehicleOverrides()).toBe(0);
    expect(await ped.tryApplyBlenderNpcOverrides()).toBe(0);
    expect(await land.tryApplyBlenderTreeOverrides()).toBe(0);
    expect(await RoadPropPlacer.tryApplyBlenderPropOverrides()).toBe(0);
    expect(await FirstPersonFurnitureBuilder.tryGetBlenderOverride('sofa_modern')).toBeNull();

    traffic.dispose();
    ped.dispose();
  });
});
