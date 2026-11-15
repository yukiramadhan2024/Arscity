import { describe, it, expect, beforeEach } from 'vitest';
import * as THREE from 'three';
import { LotContextBuilder } from '../src/buildings/builders/LotContextBuilder';
import { BuildingVariantGenerator } from '../src/buildings/BuildingVariantGenerator';
import { PrefabMeshBuilder } from '../src/buildings/PrefabMeshBuilder';
import { BuildingInstance } from '../src/buildings/PrefabTypes';
import { ProceduralTextureGen } from '../src/materials/ProceduralTextureGen';
import { MaterialLibrary } from '../src/materials/MaterialLibrary';

describe('Tahap V5: Konteks Kavling, Vegetasi & Generator Variasi Suite', () => {
  beforeEach(() => {
    PrefabMeshBuilder.clearCache();
  });

  describe('1. Ambient Contact Shadow & Markings PBR', () => {
    it('generates soft Gaussian radial contact shadow texture', () => {
      const tex = ProceduralTextureGen.getContactShadowTexture(256);
      expect(tex).toBeInstanceOf(THREE.CanvasTexture);
    });

    it('provides contact_shadow, marking_white, and marking_yellow materials', () => {
      const matLib = MaterialLibrary.getInstance();
      const shadowMat = matLib.getMaterial('contact_shadow') as THREE.MeshStandardMaterial;
      const whiteMat = matLib.getMaterial('marking_white') as THREE.MeshStandardMaterial;
      const yellowMat = matLib.getMaterial('marking_yellow') as THREE.MeshStandardMaterial;

      expect(shadowMat.transparent).toBe(true);
      expect(shadowMat.depthWrite).toBe(false);
      expect(whiteMat.color.getHexString()).toBe('f8fafc');
      expect(yellowMat.color.getHexString()).toBe('facc15');
    });
  });

  describe('2. Lot Context & Forecourt Builder', () => {
    const commercialBld: BuildingInstance = {
      id: 'ruko_sample',
      presetKey: 'ruko_3fl',
      name: 'Ruko 3 Lantai',
      category: 'commercial',
      position: new THREE.Vector3(0, 0, 0),
      rotationY: 0,
      width: 6,
      length: 12,
      floorCount: 3,
      floorHeight: 3.8,
      roofType: 'flat',
      roofOverhang: 0.4,
      wallMaterial: 'plaster',
      wallColor: '#f8fafc',
      roofMaterial: 'metal',
    };

    it('builds commercial parking lot with asphalt, stall striping, wheel stops and curbs', () => {
      const group = new THREE.Group();
      LotContextBuilder.buildCommercialParkingLot(group, commercialBld, { showParkedVehicles: false });

      expect(group.children.length).toBeGreaterThan(6);

      let foundWheelStops = false;
      let foundContactShadow = false;
      group.traverse((c) => {
        if ((c as THREE.Mesh).isMesh) {
          const m = c as THREE.Mesh;
          if (m.geometry instanceof THREE.PlaneGeometry && (m.material as THREE.Material).transparent) {
            foundContactShadow = true;
          }
          if (m.material === MaterialLibrary.getInstance().getMaterial('concrete_board')) {
            foundWheelStops = true;
          }
        }
      });
      expect(foundWheelStops).toBe(true);
      expect(foundContactShadow).toBe(true);
    });

    it('strictly disables parked vehicles by default', () => {
      const groupDefault = new THREE.Group();
      LotContextBuilder.buildCommercialParkingLot(groupDefault, commercialBld);

      // Verify no car/vehicle meshes when showParkedVehicles is omitted/false
      let carCount = 0;
      groupDefault.traverse((c) => {
        if ((c as THREE.Mesh).isMesh) {
          const m = c as THREE.Mesh;
          if (m.geometry instanceof THREE.CylinderGeometry && m.geometry.parameters.radialSegments === 12) {
            carCount++; // Car tire
          }
        }
      });
      expect(carCount).toBe(0);
    });

    it('renders stylized parked vehicles when optionally toggled on', () => {
      const groupToggled = new THREE.Group();
      LotContextBuilder.buildCommercialParkingLot(groupToggled, commercialBld, {
        showParkedVehicles: true,
        seed: 12345,
      });

      let foundCarTire = false;
      groupToggled.traverse((c) => {
        if ((c as THREE.Mesh).isMesh) {
          const m = c as THREE.Mesh;
          if (m.geometry instanceof THREE.CylinderGeometry && m.geometry.parameters.radialSegments === 12) {
            foundCarTire = true;
          }
        }
      });
      expect(foundCarTire).toBe(true);
    });

    it('builds residential driveway with paving, front garden stepping stones, and perimeter fence', () => {
      const resBld: BuildingInstance = {
        id: 'house_sample',
        presetKey: 'house_36',
        name: 'Rumah Tipe 36',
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
        wallColor: '#ffffff',
        roofMaterial: 'clay_tile',
      };

      const group = new THREE.Group();
      LotContextBuilder.buildResidentialDrivewayAndFence(group, resBld);

      expect(group.children.length).toBeGreaterThan(8);
      const bbox = new THREE.Box3().setFromObject(group);
      expect(bbox.max.z).toBeGreaterThan(resBld.length * 0.5);
    });

    it('builds public plaza forecourt with tactile tiles and bicycle racks', () => {
      const pubBld: BuildingInstance = {
        id: 'puskesmas_sample',
        presetKey: 'puskesmas',
        name: 'Puskesmas',
        category: 'public',
        position: new THREE.Vector3(0, 0, 0),
        rotationY: 0,
        width: 14,
        length: 16,
        floorCount: 2,
        floorHeight: 4.2,
        roofType: 'flat',
        roofOverhang: 0.5,
        wallMaterial: 'plaster',
        wallColor: '#ffffff',
        roofMaterial: 'metal',
      };

      const group = new THREE.Group();
      LotContextBuilder.buildPublicPlazaForecourt(group, pubBld);
      expect(group.children.length).toBeGreaterThan(6);
    });

    it('keeps commercial/public forecourts grass-free and within bldW, residential lawns <= 0.02m thick, and clips forecourts clear of roads (< asphaltHalfWidth + 2.0m)', () => {
      const matLib = MaterialLibrary.getInstance();
      const grassMat = matLib.getMaterial('grass');

      // 1. Commercial Ruko: 0 grassMat boxes, outer X width <= bld.width
      const comGroup = new THREE.Group();
      LotContextBuilder.buildCommercialParkingLot(comGroup, commercialBld, { showParkedVehicles: false });
      comGroup.updateMatrixWorld(true);
      let comGrassCount = 0;
      const comBox = new THREE.Box3();
      comGroup.traverse((c) => {
        if ((c as THREE.Mesh).isMesh) {
          const m = c as THREE.Mesh;
          if (m.material === grassMat) comGrassCount++;
          if (m.geometry) {
            m.geometry.computeBoundingBox();
            if (m.geometry.boundingBox) comBox.union(m.geometry.boundingBox);
          }
        }
      });
      expect(comGrassCount).toBe(0);
      expect(comBox.min.x).toBeGreaterThanOrEqual(-commercialBld.width * 0.5 - 0.001);
      expect(comBox.max.x).toBeLessThanOrEqual(commercialBld.width * 0.5 + 0.001);

      // 2. Public plaza: 0 grassMat boxes, outer X width <= bld.width
      const pubBld2: BuildingInstance = {
        id: 'puskesmas_clip_check',
        presetKey: 'puskesmas',
        name: 'Puskesmas',
        category: 'public',
        position: new THREE.Vector3(0, 0, 0),
        rotationY: 0,
        width: 14,
        length: 16,
        floorCount: 2,
        floorHeight: 4.2,
        roofType: 'flat',
        roofOverhang: 0.5,
        wallMaterial: 'plaster',
        wallColor: '#ffffff',
        roofMaterial: 'metal',
      };
      const pubGroup = new THREE.Group();
      LotContextBuilder.buildPublicPlazaForecourt(pubGroup, pubBld2);
      let pubGrassCount = 0;
      const pubBox = new THREE.Box3();
      pubGroup.traverse((c) => {
        if ((c as THREE.Mesh).isMesh) {
          const m = c as THREE.Mesh;
          if (m.material === grassMat) pubGrassCount++;
          if (m.geometry) {
            m.geometry.computeBoundingBox();
            if (m.geometry.boundingBox) pubBox.union(m.geometry.boundingBox);
          }
        }
      });
      expect(pubGrassCount).toBe(0);
      expect(pubBox.min.x).toBeGreaterThanOrEqual(-pubBld2.width * 0.5 - 0.001);
      expect(pubBox.max.x).toBeLessThanOrEqual(pubBld2.width * 0.5 + 0.001);

      // 3. Residential: grass lawn slab max thickness <= 0.02m, fits inside bld.width, clips near roads (< asphaltHalfWidth + 2.0m)
      const resBld: BuildingInstance = {
        id: 'res_clip_check',
        presetKey: 'house_54',
        name: 'Rumah 54',
        category: 'residential',
        position: new THREE.Vector3(0, 0, 0),
        rotationY: 0,
        width: 10,
        length: 10,
        floorCount: 1,
        floorHeight: 3.4,
        roofType: 'gable',
        roofOverhang: 0.5,
        wallMaterial: 'plaster',
        wallColor: '#ffffff',
        roofMaterial: 'clay_tile',
      };
      const resGroup = new THREE.Group();
      LotContextBuilder.buildResidentialDrivewayAndFence(resGroup, resBld);
      const resBox = new THREE.Box3();
      let maxLawnThickness = 0;
      resGroup.traverse((c) => {
        if ((c as THREE.Mesh).isMesh) {
          const m = c as THREE.Mesh;
          if (m.geometry) {
            m.geometry.computeBoundingBox();
            if (m.geometry.boundingBox) {
              resBox.union(m.geometry.boundingBox);
              if (m.material === grassMat) {
                maxLawnThickness = Math.max(maxLawnThickness, m.geometry.boundingBox.max.y - m.geometry.boundingBox.min.y);
              }
            }
          }
        }
      });
      expect(maxLawnThickness).toBeGreaterThan(0);
      expect(maxLawnThickness).toBeLessThanOrEqual(0.02 + 1e-4);
      expect(resBox.min.x).toBeGreaterThanOrEqual(-resBld.width * 0.5 - 0.001);
      expect(resBox.max.x).toBeLessThanOrEqual(resBld.width * 0.5 + 0.001);

      // Road centerline along Z = 13.0 with asphaltHalfWidth = 4.0 => buffer zone Z in (7.0, 19.0)
      const makeMockRoadMgr = (roadCenterZ: number) => ({
        getNearestRoadSample: (pt: THREE.Vector2) => ({
          distance: Math.abs(pt.y - roadCenterZ),
          closestPoint: new THREE.Vector2(pt.x, roadCenterZ),
          normal: new THREE.Vector2(0, 1),
          asphaltHalfWidth: 4.0,
          corridorHalfWidth: 6.0,
          edge: null,
          t: 0.5,
        }),
      } as any);

      const clippedRes = new THREE.Group();
      LotContextBuilder.buildResidentialDrivewayAndFence(clippedRes, resBld, { roadManager: makeMockRoadMgr(13.0) });
      const clippedBox = new THREE.Box3();
      let clippedGrassMaxZ = -Infinity;
      clippedRes.traverse((c) => {
        if ((c as THREE.Mesh).isMesh) {
          const m = c as THREE.Mesh;
          if (m.geometry) {
            m.geometry.computeBoundingBox();
            if (m.geometry.boundingBox) {
              clippedBox.union(m.geometry.boundingBox);
              if (m.material === grassMat) {
                clippedGrassMaxZ = Math.max(clippedGrassMaxZ, m.geometry.boundingBox.max.z);
              }
            }
          }
        }
      });
      // Since front wall is at Z = 5.0 and road clearance stops at Z = 7.0, forecourt clips to <= 7.0 and any lawn stays outside buffer (< 6.0m from Z = 13)
      expect(clippedBox.max.z).toBeLessThanOrEqual(7.01);
      expect(clippedGrassMaxZ).toBeLessThanOrEqual(7.0);

      // Tighter road at Z = 12.0 (buffer starts at Z = 6.0 -> <= 1.0m apron): grass lawn omitted completely
      const tightRes = new THREE.Group();
      LotContextBuilder.buildResidentialDrivewayAndFence(tightRes, resBld, { roadManager: makeMockRoadMgr(12.0) });
      const tightBox = new THREE.Box3();
      let tightGrassCount = 0;
      tightRes.traverse((c) => {
        if ((c as THREE.Mesh).isMesh) {
          const m = c as THREE.Mesh;
          if (m.material === grassMat) tightGrassCount++;
          if (m.geometry) {
            m.geometry.computeBoundingBox();
            if (m.geometry.boundingBox) tightBox.union(m.geometry.boundingBox);
          }
        }
      });
      expect(tightBox.max.z).toBeLessThanOrEqual(6.01);
      expect(tightGrassCount).toBe(0);
    });
  });

  describe('3. Building Variant Generator & Anti-Cloning', () => {
    it('provides at least 12 distinct neutral tropical palettes', () => {
      expect(BuildingVariantGenerator.TROPICAL_NEUTRAL_PALETTES.length).toBeGreaterThanOrEqual(12);
      for (const p of BuildingVariantGenerator.TROPICAL_NEUTRAL_PALETTES) {
        expect(p.id).toBeDefined();
        expect(p.primaryWall).toMatch(/^#[0-9a-f]{6}$/i);
        expect(p.roofMaterial).toBeDefined();
        expect(p.windowFrame).toBeDefined();
      }
    });

    it('generates reproducible deterministic variants from building ID and position', () => {
      const bld1: BuildingInstance = {
        id: 'bld_alpha',
        presetKey: 'house_54',
        name: 'Rumah 54',
        category: 'residential',
        position: new THREE.Vector3(15, 0, 30),
        rotationY: 0,
        width: 8,
        length: 12,
        floorCount: 1,
        floorHeight: 3.5,
        roofType: 'hip',
        roofOverhang: 0.5,
        wallMaterial: 'plaster',
        wallColor: '#ffffff',
        roofMaterial: 'clay_tile',
      };

      const var1 = BuildingVariantGenerator.getVariantForBuilding(bld1);
      const var2 = BuildingVariantGenerator.getVariantForBuilding(bld1);

      expect(var1.seed).toBe(var2.seed);
      expect(var1.palette.id).toBe(var2.palette.id);
      expect(var1.weatheringIntensity).toBeCloseTo(var2.weatheringIntensity, 5);
    });

    it('shifts seed when adjacent identical buildings are detected (anti-clone protection)', () => {
      const bldA: BuildingInstance = {
        id: 'bld_lot_1',
        presetKey: 'house_36',
        name: 'Rumah 36',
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
        wallColor: '#ffffff',
        roofMaterial: 'clay_tile',
      };

      // Identical building placed on next lot 8 meters away
      const bldB: BuildingInstance = {
        ...bldA,
        id: 'bld_lot_2',
        position: new THREE.Vector3(8, 0, 0),
      };

      const varA = BuildingVariantGenerator.getVariantForBuilding(bldA);
      const varB = BuildingVariantGenerator.getVariantForBuilding(bldB, [bldA]);

      // Seed must not result in identical palette
      expect(varA.seed).not.toBe(varB.seed);
    });

    it('validates form logic to ensure watertight geometry without disjoint volumes', () => {
      const validBld: BuildingInstance = {
        id: 'v_ok',
        presetKey: 'house_36',
        name: 'OK',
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
        wallColor: '#ffffff',
        roofMaterial: 'clay_tile',
      };
      expect(BuildingVariantGenerator.validateFormLogic(validBld)).toBe(true);

      const invalidBld: BuildingInstance = {
        ...validBld,
        width: -5,
      };
      expect(BuildingVariantGenerator.validateFormLogic(invalidBld)).toBe(false);
    });
  });

  describe('4. Whole Building Group Integration', () => {
    it('automatically attaches functional lot ground context to buildings in PrefabMeshBuilder', () => {
      const bld: BuildingInstance = {
        id: 'bld_complete_ruko',
        presetKey: 'ruko_3fl',
        name: 'Ruko Lengkap',
        category: 'commercial',
        position: new THREE.Vector3(20, 0, 40),
        rotationY: 0,
        width: 6,
        length: 12,
        floorCount: 3,
        floorHeight: 3.8,
        roofType: 'flat',
        roofOverhang: 0.4,
        wallMaterial: 'plaster',
        wallColor: '#f8fafc',
        roofMaterial: 'metal',
      };

      const group = PrefabMeshBuilder.buildBuildingGroup(bld);
      expect(group).toBeDefined();

      const contextGroup = group.getObjectByName('LotGroundContextGroup');
      expect(contextGroup).toBeDefined();
      expect(contextGroup!.children.length).toBeGreaterThan(0);

      // Verify no NaN coordinates in the entire building hierarchy
      group.traverse((c) => {
        if ((c as THREE.Mesh).isMesh) {
          const m = c as THREE.Mesh;
          const pos = m.geometry.attributes.position;
          expect(pos).toBeDefined();
          for (let i = 0; i < pos.count; i++) {
            expect(Number.isNaN(pos.getX(i))).toBe(false);
            expect(Number.isNaN(pos.getY(i))).toBe(false);
            expect(Number.isNaN(pos.getZ(i))).toBe(false);
          }
        }
      });
    });
  });
});
