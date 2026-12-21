import { describe, it, expect, beforeEach } from 'vitest';
import * as THREE from 'three';
import { WeatherSystem } from '../src/world/WeatherSystem';
import { MaterialLibrary } from '../src/materials/MaterialLibrary';
import { LightingSystem } from '../src/core/engine/LightingSystem';
import { PrefabMeshBuilder } from '../src/buildings/PrefabMeshBuilder';
import { RoofMeshBuilder } from '../src/buildings/builders/RoofMeshBuilder';
import { TectonicComponents } from '../src/buildings/TectonicComponents';
import { RoadPropPlacer } from '../src/roads/RoadPropPlacer';
import { BuildingManager } from '../src/buildings/BuildingManager';
import { LotManager } from '../src/zones/LotManager';
import { LandscapeManager } from '../src/world/LandscapeManager';
import { runoffSimulator } from '../src/simulation/RunoffSimulator';
import type { BuildingInstance } from '../src/buildings/PrefabTypes';

describe('Arscity v5.0 Fase 3: Studio Visual Realism (Contact AO, Wet-Rain PBR, & Aerial Fog)', () => {
  beforeEach(() => {
    const matLib = MaterialLibrary.getInstance();
    matLib.setNightGlow(0);
    matLib.setWetness(0);
  });

  it('1. Bakes Procedural Contact AO (15%-22% darkening) at 0.35m foundation base, under roof overhangs, and inside window recesses', () => {
    const bld: BuildingInstance = {
      id: 'ao_test_bld',
      presetKey: 'house_54',
      name: 'Rumah AO Uji',
      category: 'residential',
      position: new THREE.Vector3(0, 0, 0),
      rotationY: 0,
      width: 9,
      length: 11,
      floorCount: 1,
      floorHeight: 3.4,
      wallMaterial: 'plaster',
      wallColor: '#f8fafc',
      roofMaterial: 'clay_tile',
      roofType: 'limasan',
      roofOverhang: 1.2,
    };

    const grp = PrefabMeshBuilder.buildBuildingGroup(bld);

    // 1a. Foundation 0.35m Contact AO Skirt (15%-22% darkening)
    const foundationAO = grp.getObjectByName('FoundationContactAOSkirt') as THREE.Mesh;
    expect(foundationAO).toBeDefined();
    expect(foundationAO.userData.aoDarkening).toBeGreaterThanOrEqual(0.15);
    expect(foundationAO.userData.aoDarkening).toBeLessThanOrEqual(0.22);
    expect(foundationAO.userData.contactAOZone).toBe('foundation_0_35m');
    expect(foundationAO.geometry.getAttribute('color')).toBeDefined();

    // Verify exterior vertex color darkening at y=0 vs y>0.35m
    const extShell = grp.getObjectByName('ExteriorShell') as THREE.Group;
    let foundBakedExteriorAO = false;
    extShell.traverse((child) => {
      const mesh = child as THREE.Mesh;
      if (mesh.isMesh && mesh.geometry?.userData?.hasContactAO) {
        const col = mesh.geometry.getAttribute('color') as THREE.BufferAttribute;
        if (col && col.count > 0) {
          let minR = 1.0;
          for (let i = 0; i < col.count; i++) {
            minR = Math.min(minR, col.getX(i));
          }
          // 15%-22% darkening => base vertex channel in [0.78..0.85]
          if (minR >= 0.77 && minR <= 0.86) {
            foundBakedExteriorAO = true;
          }
        }
      }
    });
    expect(foundBakedExteriorAO).toBe(true);

    // 1b. Roof Overhang Contact AO
    const roofGroup = new THREE.Group();
    const roofMat = MaterialLibrary.get('roof_tile');
    RoofMeshBuilder.buildLimasanRoof(roofGroup, 10, 12, 3.6, 2.2, roofMat);
    const overhangAO = roofGroup.getObjectByName('OverhangContactAO') as THREE.Mesh;
    expect(overhangAO).toBeDefined();
    expect(overhangAO.userData.contactAOZone).toBe('roof_overhang');
    expect(overhangAO.userData.aoDarkening).toBeGreaterThanOrEqual(0.15);
    expect(overhangAO.userData.aoDarkening).toBeLessThanOrEqual(0.22);

    // 1c. Window Recess Contact AO
    const curtain = TectonicComponents.buildMullionCurtainWall(8, 3.2, 4, 2, 0.14);
    const recessAO = curtain.getObjectByName('WindowRecessContactAO') as THREE.Mesh;
    expect(recessAO).toBeDefined();
    expect(recessAO.userData.contactAOZone).toBe('window_recess');
    expect(recessAO.userData.aoDarkening).toBeGreaterThanOrEqual(0.15);
    expect(recessAO.userData.aoDarkening).toBeLessThanOrEqual(0.22);
  });

  it('2. Smoothly ramps wetnessFactor 0.0 -> 1.0 over 4s in rain, drops asphalt/plaza roughness 0.92 -> 0.28, boosts night streetlight reflections, and restores roughness >= 0.88 when clear', () => {
    const scene = new THREE.Scene();
    const ws = new WeatherSystem(scene);
    const matLib = MaterialLibrary.getInstance();
    const camPos = new THREE.Vector3(0, 12, 0);

    const asphalt = matLib.getMaterial('road_asphalt');
    const plaza = matLib.getMaterial('plaza_stone');
    expect(asphalt.userData.hasOrganicWetPuddleShader).toBe(true);
    expect(plaza.userData.hasOrganicWetPuddleShader).toBe(true);

    const dryAsphaltLuminance = asphalt.color.r + asphalt.color.g + asphalt.color.b;
    const dryPlazaLuminance = plaza.color.r + plaza.color.g + plaza.color.b;

    expect(ws.wetnessFactor).toBe(0);
    expect(asphalt.roughness).toBeGreaterThanOrEqual(0.88);
    expect(plaza.roughness).toBeGreaterThanOrEqual(0.88);
    expect(asphalt.metalness).toBe(0);
    expect(asphalt.envMap).not.toBeNull();
    expect(asphalt.envMapIntensity).toBeGreaterThanOrEqual(0.20);
    expect(asphalt.envMapIntensity).toBeLessThanOrEqual(0.42);

    // Activate Rain: wetness transitions smoothly over 4.0 seconds (not instant snap)
    ws.setWeather('rain');
    expect(ws.wetnessFactor).toBe(0);

    ws.update(2.0, camPos);
    expect(ws.wetnessFactor).toBeCloseTo(0.5, 2);
    expect(asphalt.roughness).toBeGreaterThan(0.28);
    expect(asphalt.roughness).toBeLessThan(0.92);

    ws.update(2.0, camPos);
    expect(ws.wetnessFactor).toBeCloseTo(1.0, 3);
    expect(asphalt.roughness).toBeCloseTo(0.28, 2);
    expect(plaza.roughness).toBeCloseTo(0.28, 2);
    expect(asphalt.metalness).toBe(0);
    expect(plaza.metalness).toBe(0);
    expect(asphalt.roughnessMap).not.toBeNull();

    // Wet albedo darkening on both asphalt & plaza stone
    const wetAsphaltLuminance = asphalt.color.r + asphalt.color.g + asphalt.color.b;
    const wetPlazaLuminance = plaza.color.r + plaza.color.g + plaza.color.b;
    expect(wetAsphaltLuminance).toBeLessThan(dryAsphaltLuminance);
    expect(wetPlazaLuminance).toBeLessThan(dryPlazaLuminance);

    // Night streetlight pool reflection boost over wet asphalt
    RoadPropPlacer.setWetness(0);
    RoadPropPlacer.setNightGlow(1.0);
    const dryPoolOpacity = (RoadPropPlacer as any).groundPoolMat.opacity;
    RoadPropPlacer.setWetness(1.0);
    const wetPoolOpacity = (RoadPropPlacer as any).groundPoolMat.opacity;
    expect(wetPoolOpacity).toBeGreaterThan(dryPoolOpacity * 1.5);
    RoadPropPlacer.setNightGlow(0);

    // Switch back to Clear and dry smoothly over 4.0 seconds
    ws.setWeather('clear');
    ws.update(4.0, camPos);
    expect(ws.wetnessFactor).toBe(0);

    // Strict restoration of clear-weather matte calibration (0 fireflies)
    expect(asphalt.roughness).toBeGreaterThanOrEqual(0.88);
    expect(plaza.roughness).toBeGreaterThanOrEqual(0.88);
    expect(asphalt.metalness).toBe(0);
    expect(plaza.metalness).toBe(0);
    expect(asphalt.envMap).not.toBeNull();
    expect(plaza.envMap).not.toBeNull();
    expect(asphalt.envMapIntensity).toBeGreaterThanOrEqual(0.20);
    expect(asphalt.envMapIntensity).toBeLessThanOrEqual(0.42);
    expect(plaza.envMapIntensity).toBeGreaterThanOrEqual(0.20);
    expect(plaza.envMapIntensity).toBeLessThanOrEqual(0.42);

    ws.dispose();
  });

  it('3. Displays stronger visual rain puddles on lots with critically low KDH (< 15%) via RunoffSimulator', () => {
    const scene = new THREE.Scene();
    const bm = new BuildingManager(scene);
    const lm = new LandscapeManager(scene);
    const lotMgr = new LotManager(scene, bm, undefined, lm);

    // Lot A: impervious (KDH = 5% < 15%)
    const lotLowKdh = lotMgr.createLot(new THREE.Vector3(-20, 0, 0), 16, 20, 'commercial');
    lotLowKdh.metrics.kdhPercent = 5;

    // Lot B: green compliant (KDH = 35% >= 15%)
    const lotGreen = lotMgr.createLot(new THREE.Vector3(20, 0, 0), 16, 20, 'residential');
    lotGreen.metrics.kdhPercent = 35;

    // Evaluate runoff low-KDH puddle specs in heavy rain
    const specs = runoffSimulator.evaluateLowKdhRainPuddles(lotMgr, lm, 1.0);
    expect(specs.length).toBe(1);
    expect(specs[0].lotId).toBe(lotLowKdh.id);
    expect(specs[0].puddleIntensity).toBeGreaterThan(0.5);

    // LotManager creates visible puddle only on low-KDH lot
    const activePuddles = lotMgr.updateRainPuddles(1.0, lm);
    expect(activePuddles).toBe(1);
    expect(lotMgr.rainPuddleMeshes.has(lotLowKdh.id)).toBe(true);
    expect(lotMgr.rainPuddleMeshes.has(lotGreen.id)).toBe(false);

    // Drying clears puddles cleanly
    const dryPuddles = lotMgr.updateRainPuddles(0.0, lm);
    expect(dryPuddles).toBe(0);
    expect(lotMgr.rainPuddleMeshes.size).toBe(0);

    lotMgr.dispose();
    lm.dispose();
    bm.dispose();
  });

  it('4. Synchronizes THREE.FogExp2 color in real time with SkyDome horizonColor across all daily phases and geographic presets', () => {
    const scene = new THREE.Scene();
    const lighting = new LightingSystem(scene);
    const skyMat = lighting.skyDome.material as THREE.ShaderMaterial;

    const testHours = [7.0, 12.0, 16.75, 21.0];
    for (const hour of testHours) {
      lighting.setTime(hour);
      expect(scene.fog).toBeInstanceOf(THREE.FogExp2);
      const fogColor = (scene.fog as THREE.FogExp2).color;
      const skyHorizon = skyMat.uniforms.uHorizonColor.value as THREE.Color;
      expect(fogColor.getHex()).toBe(skyHorizon.getHex());
    }

    // Geographic presets: highland_mist & archipelago_sunset
    lighting.applyAtmospherePreset('highland_mist');
    expect((scene.fog as THREE.FogExp2).color.getHex()).toBe(
      (skyMat.uniforms.uHorizonColor.value as THREE.Color).getHex()
    );
    expect((scene.fog as THREE.FogExp2).density).toBeGreaterThan(0.0015);

    lighting.applyAtmospherePreset('archipelago_sunset');
    expect((scene.fog as THREE.FogExp2).color.getHex()).toBe(
      (skyMat.uniforms.uHorizonColor.value as THREE.Color).getHex()
    );

    // WeatherSystem rain does not break SkyDome fog color synchronization
    const ws = new WeatherSystem(scene);
    lighting.setTime(21.0);
    ws.setWeather('rain');
    lighting.setWeatherOvercast(true);
    expect((scene.fog as THREE.FogExp2).color.getHex()).toBe(
      (skyMat.uniforms.uHorizonColor.value as THREE.Color).getHex()
    );

    ws.dispose();
    lighting.dispose();
  });
});
