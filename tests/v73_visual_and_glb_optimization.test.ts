import { describe, it, expect, afterEach } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import * as THREE from 'three';
import { blenderAssetManager } from '../src/assets/BlenderAssetManager';
import {
  applySelectiveVehiclePaintTint,
  getVehicleBodyTintProfile,
} from '../src/assets/VehiclePaintTintShader';
import { AmbientTrafficSystem } from '../src/simulation/AmbientTrafficSystem';
import { VEHICLE_PAINT_PALETTE } from '../src/simulation/ProceduralVehicleBuilder';

const ROOT = process.cwd();
const VEHICLE_KEYS = ['hatchback', 'mpv', 'sedan', 'shuttle', 'compact_scooter', 'maxi_scooter'] as const;

function readGlbTriangles(filePath: string): { triangles: number; bytes: number; magic: number; version: number } {
  const buf = fs.readFileSync(filePath);
  const magic = buf.readUInt32LE(0);
  const version = buf.readUInt32LE(4);
  const chunk0Len = buf.readUInt32LE(12);
  const gltf = JSON.parse(buf.subarray(20, 20 + chunk0Len).toString('utf8'));
  const accessors = gltf.accessors ?? [];
  let triangles = 0;
  for (const mesh of gltf.meshes ?? []) {
    for (const prim of mesh.primitives ?? []) {
      if (prim.indices !== undefined && accessors[prim.indices]) {
        triangles += Math.floor((accessors[prim.indices].count ?? 0) / 3);
      } else if (prim.attributes?.POSITION !== undefined && accessors[prim.attributes.POSITION]) {
        triangles += Math.floor((accessors[prim.attributes.POSITION].count ?? 0) / 3);
      }
    }
  }
  return { triangles, bytes: buf.length, magic, version };
}

afterEach(async () => {
  await blenderAssetManager.resetSlotToProcedural('vehicles', 'maxi_scooter');
});

describe('Arscity v7.3 Gate 1 — Scooter GLB Decimation, Mint-Green Tint Profile & Parking Shadow Pass', () => {
  it('decimates compact_scooter.glb and maxi_scooter.glb within budget (<= 4500 tris) and keeps all 6 GLBs valid & compact', () => {
    const manifest = JSON.parse(fs.readFileSync(path.join(ROOT, 'public/models/manifest.json'), 'utf8'));

    for (const key of VEHICLE_KEYS) {
      const entry = manifest.categories.vehicles[key];
      expect(entry).toBeDefined();
      expect([0, 90, 180, 270]).toContain(entry.calibration?.yawDeg);

      const fullPath = path.join(ROOT, 'public/models/vehicles', `${key}.glb`);
      expect(fs.existsSync(fullPath)).toBe(true);
      const info = readGlbTriangles(fullPath);
      expect(info.magic).toBe(0x46546c67);
      expect(info.version).toBe(2);
      expect(info.bytes).toBeLessThan(500 * 1024);

      if (key === 'compact_scooter' || key === 'maxi_scooter') {
        expect(info.triangles).toBeGreaterThanOrEqual(1000);
        expect(info.triangles).toBeLessThanOrEqual(4500);
      }
    }

    expect(manifest.categories.vehicles.maxi_scooter.bodyTintProfile).toBe('mint_green');
    expect(manifest.categories.vehicles.compact_scooter.bodyTintProfile).toBe('neutral');
    expect(manifest.categories.vehicles.sedan.bodyTintProfile).toBe('neutral');
  });

  it('supports neutral and mint_green selective paint tint profiles with distinct shader masks for instanced and uniform modes', () => {
    expect(getVehicleBodyTintProfile('maxi_scooter')).toBe('mint_green');
    expect(getVehicleBodyTintProfile('compact_scooter')).toBe('neutral');
    expect(getVehicleBodyTintProfile('mpv')).toBe('neutral');

    const neutralInstMat = new THREE.MeshStandardMaterial({ color: 0xffffff });
    applySelectiveVehiclePaintTint(neutralInstMat, { mode: 'instanced', bodyTintProfile: 'neutral' });
    expect(neutralInstMat.userData.vehicleBodyTintProfile).toBe('neutral');
    expect(neutralInstMat.customProgramCacheKey()).toContain('instanced_neutral');

    const mintInstMat = new THREE.MeshStandardMaterial({ color: 0x99e2c4 });
    applySelectiveVehiclePaintTint(mintInstMat, { mode: 'instanced', bodyTintProfile: 'mint_green' });
    expect(mintInstMat.userData.vehicleBodyTintProfile).toBe('mint_green');
    expect(mintInstMat.customProgramCacheKey()).toContain('instanced_mint_green');

    const mintUniMat = new THREE.MeshPhysicalMaterial({ color: 0x99e2c4 });
    const uniHandle = applySelectiveVehiclePaintTint(mintUniMat, {
      mode: 'uniform',
      colorHex: 0x23395b,
      bodyTintProfile: 'mint_green',
    });
    expect(mintUniMat.userData.vehicleBodyTintProfile).toBe('mint_green');
    expect(mintUniMat.customProgramCacheKey()).toContain('uniform_mint_green');
    expect(typeof uniHandle.setColorHex).toBe('function');

    // Compile-hook check: verify GLSL snippet injects mint_green mask logic in BOTH instanced and uniform modes
    const fakeShaderInst = {
      uniforms: {} as Record<string, any>,
      fragmentShader: '#include <common>\n#include <color_fragment>\n',
    };
    mintInstMat.onBeforeCompile(fakeShaderInst as any, null as any);
    expect(fakeShaderInst.fragmentShader).toContain('isMintHue');
    expect(fakeShaderInst.fragmentShader).toContain('baseRgb.g - baseRgb.r * 1.04');
    expect(fakeShaderInst.fragmentShader).toContain('vColor.rgb');

    const fakeShaderUni = {
      uniforms: {} as Record<string, any>,
      fragmentShader: '#include <common>\n#include <color_fragment>\n',
    };
    mintUniMat.onBeforeCompile(fakeShaderUni as any, null as any);
    expect(fakeShaderUni.fragmentShader).toContain('isMintHue');
    expect(fakeShaderUni.fragmentShader).toContain('uVehiclePaintTint');

    const fakeShaderNeutral = {
      uniforms: {} as Record<string, any>,
      fragmentShader: '#include <common>\n#include <color_fragment>\n',
    };
    neutralInstMat.onBeforeCompile(fakeShaderNeutral as any, null as any);
    expect(fakeShaderNeutral.fragmentShader).not.toContain('isMintHue');

    neutralInstMat.dispose();
    mintInstMat.dispose();
    mintUniMat.dispose();
  });

  it('disables castShadow on all static lot-parked vehicles and uses a single ParkedVehicleContactShadow pass at Y=+0.018m', async () => {
    const mockMaxi = new THREE.Group();
    const body = new THREE.Mesh(
      new THREE.BoxGeometry(0.75, 1.1, 1.95),
      new THREE.MeshStandardMaterial({ name: 'ScooterPaint', color: 0x8be0c1, roughness: 0.3, metalness: 0.1 })
    );
    mockMaxi.add(body);
    blenderAssetManager.registerSyntheticOverrideForTest('vehicles', 'maxi_scooter', mockMaxi, {
      fileName: 'mock_maxi.glb',
    });

    const scene = new THREE.Scene();
    const traffic = new AmbientTrafficSystem(scene, null, null, 24);
    await traffic.tryApplyBlenderVehicleOverrides();

    // All procedural & custom static parked lot meshes MUST have castShadow=false & receiveShadow=true
    for (const set of Object.values(traffic.lotParkedMeshes)) {
      expect(set.body.castShadow).toBe(false);
      expect(set.body.receiveShadow).toBe(true);
      expect(set.glass.castShadow).toBe(false);
      expect(set.trimWheel.castShadow).toBe(false);
      expect(set.rim.castShadow).toBe(false);
    }

    const customMaxiLot = traffic.customLotParkedMeshes.maxi_scooter;
    expect(customMaxiLot).toBeDefined();
    expect(customMaxiLot!.length).toBeGreaterThan(0);
    for (const entry of customMaxiLot!) {
      expect(entry.mesh.castShadow).toBe(false);
      expect(entry.mesh.receiveShadow).toBe(true);
      expect((entry.mesh.material as THREE.Material).userData.vehicleBodyTintProfile).toBe('mint_green');
    }

    // Contact shadow instanced mesh configuration
    const shadowMesh = traffic.lotParkedShadowMesh;
    expect(shadowMesh.name).toBe('ParkedVehicleContactShadow');
    expect(shadowMesh.castShadow).toBe(false);
    expect(shadowMesh.receiveShadow).toBe(false);
    const shadowMat = shadowMesh.material as THREE.MeshBasicMaterial;
    expect(shadowMat.depthWrite).toBe(false);
    shadowMesh.geometry.computeBoundingBox();
    expect(shadowMesh.geometry.boundingBox!.min.y).toBeCloseTo(0.018, 3);
    expect(shadowMesh.geometry.boundingBox!.max.y).toBeCloseTo(0.018, 3);

    // Sync parked vehicles and ensure contact shadow count matches exactly
    traffic.syncLotParkedVehicles([
      { lotId: 'P1', slotKey: 'P1:0', kind: 'maxi_scooter', colorHex: VEHICLE_PAINT_PALETTE[3], position: new THREE.Vector3(0, 0.075, 0), headingYaw: 0 },
      { lotId: 'P1', slotKey: 'P1:1', kind: 'sedan', colorHex: VEHICLE_PAINT_PALETTE[7], position: new THREE.Vector3(4, 0.075, 0), headingYaw: 0 },
      { lotId: 'P1', slotKey: 'P1:2', kind: 'mpv', colorHex: VEHICLE_PAINT_PALETTE[0], position: new THREE.Vector3(8, 0.075, 0), headingYaw: 0 },
    ]);
    expect(shadowMesh.count).toBe(3);
    expect(shadowMesh.visible).toBe(true);

    traffic.dispose();
  });
});
