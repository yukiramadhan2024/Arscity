import { describe, it, expect, beforeEach } from 'vitest';
import * as THREE from 'three';
import { Terrain } from '../src/world/Terrain';
import { BuildingManager } from '../src/buildings/BuildingManager';
import { BuildingTool } from '../src/tools/BuildingTool';
import { PrefabMeshBuilder } from '../src/buildings/PrefabMeshBuilder';
import { CustomBuildingMeshBuilder } from '../src/buildings/CustomBuildingMeshBuilder';
import { BuildingInstance } from '../src/buildings/PrefabTypes';
import { RoadGeometryBuilder } from '../src/roads/RoadGeometryBuilder';
import { RoadGraph } from '../src/roads/RoadGraph';
import { LotManager } from '../src/zones/LotManager';
import { LotParcel } from '../src/zones/ZoneTypes';

describe('Terrain, Physics & Engine Geometry Fixes (Bagian A - FIX 2)', () => {
  let scene: THREE.Scene;
  let terrain: Terrain;

  beforeEach(() => {
    scene = new THREE.Scene();
    terrain = new Terrain(scene, 400);
  });

  describe('1. Terrain Landmass Elevation & River Trenches', () => {
    it('1.1: Perbukitan main landmass elevation satisfies Y >= 0.30m everywhere', () => {
      terrain.generateHillsWithHeight(12, 0.30);
      const pos = terrain.mesh.geometry.attributes.position;
      expect(pos).toBeDefined();

      let minFoundY = Infinity;
      for (let i = 0; i < pos.count; i++) {
        const y = pos.getY(i);
        if (y < minFoundY) minFoundY = y;
      }

      // Base landmass must be strictly >= 0.30m above water plane (at -0.45m)
      expect(minFoundY).toBeGreaterThanOrEqual(0.30);
      expect(terrain.getHeightAt(0, 0)).toBeCloseTo(0.30, 2);

      // Outer rim perimeter hills should still be elevated
      expect(terrain.getHeightAt(120, 120)).toBeGreaterThan(4.0);
    });

    it('1.2: Lembah Sungai main landmass elevation satisfies Y >= 0.30m before river carving', () => {
      const riverCurve2D: [number, number][] = [
        [-100, 0],
        [0, 0],
        [100, 0],
      ];
      terrain.generateRiverValleySlope([riverCurve2D], 0.30);

      const pos = terrain.mesh.geometry.attributes.position;
      let minFoundY = Infinity;
      for (let i = 0; i < pos.count; i++) {
        const y = pos.getY(i);
        if (y < minFoundY) minFoundY = y;
      }

      expect(minFoundY).toBeGreaterThanOrEqual(0.30);
      expect(terrain.getHeightAt(0, 0)).toBeCloseTo(0.30, 2);
      expect(terrain.getHeightAt(0, 80)).toBeGreaterThan(0.30);
    });

    it('1.3: River trench channels are carved down below water level with Y < 0.0m', () => {
      terrain.generateHillsWithHeight(12, 0.30);

      const riverPath: Array<[number, number]> = [
        [-80, 0],
        [0, 0],
        [80, 0],
      ];
      terrain.generateCustomRiverChannels([riverPath], 18, false);

      // Deep center channel must descend below 0.0m (into negative Y, reaching water plane at -0.45m)
      const riverCenterElev = terrain.getHeightAt(0, 0);
      expect(riverCenterElev).toBeLessThan(0.0);
      expect(riverCenterElev).toBeLessThan(-1.0);

      // Land outside river trench remains securely elevated >= 0.30m
      const riverBankElev = terrain.getHeightAt(0, 45);
      expect(riverBankElev).toBeGreaterThanOrEqual(0.30);
    });

    it('1.4: generateNaturalPerimeterHills preserves Y = 0.0m center basin for backward compatibility', () => {
      terrain.resetFlat();
      terrain.generateNaturalPerimeterHills();
      expect(terrain.getHeightAt(0, 0)).toBeCloseTo(0.0, 2);
      expect(terrain.getHeightAt(20, 20)).toBeCloseTo(0.0, 2);
      expect(terrain.getHeightAt(120, 120)).toBeGreaterThan(4.0);
    });
  });

  describe('2. 2D Plan Mode Clipping Plane Immunity', () => {
    it('2.1: Terrain material has clippingPlanes set to null and exempts shader from fragment clipping', () => {
      expect(terrain.material.clippingPlanes).toBeNull();

      // Verify onBeforeCompile strips clipping_planes_fragment discard routine
      const fakeShader = {
        vertexShader: '#include <common>\n#include <worldpos_vertex>',
        fragmentShader: '#include <common>\n#include <clipping_planes_fragment>\n#include <dithering_fragment>',
        uniforms: {},
      };

      terrain.material.onBeforeCompile(fakeShader as any, {} as any);
      expect(fakeShader.fragmentShader).not.toContain('#include <clipping_planes_fragment>');
      expect(fakeShader.fragmentShader).toContain('exempt from 2D floor plan clipping');
    });
  });

  describe('3. Building Footprint 5-Point Sampling & Dynamic Foundation Plinth Skirt', () => {
    it('3.1: BuildingTool samples 5 footprint points (4 corners + center) and accurately computes elevations', () => {
      // Create uneven mock terrain
      terrain.resetFlat();
      const pos = terrain.mesh.geometry.attributes.position;
      // Sculpt a known slope
      for (let i = 0; i < pos.count; i++) {
        const vx = pos.getX(i);
        const vz = pos.getZ(i);
        pos.setY(i, 5.0 + vx * 0.1 + vz * 0.05);
      }
      pos.needsUpdate = true;

      const mockEngine = { terrain } as any;
      const bldMgr = new BuildingManager(scene);
      bldMgr.terrain = terrain;
      const tool = new BuildingTool(bldMgr, {} as any, scene, mockEngine);

      const center = new THREE.Vector3(10, 0, 10);
      const width = 10;
      const length = 12;
      const rotation = 0;

      const elevs = tool.getFootprintGroundElevations(center, width, length, rotation);
      expect(elevs.centerY).toBeCloseTo(5.0 + 10 * 0.1 + 10 * 0.05, 1);
      expect(elevs.maxY).toBeGreaterThan(elevs.centerY);
      expect(elevs.minY).toBeLessThan(elevs.centerY);
      expect(elevs.deltaY).toBeCloseTo(elevs.maxY - elevs.minY, 4);

      // Verify highest footprint Y matches maxY
      expect(tool.getHighestFootprintGroundY(center, width, length, rotation)).toBe(elevs.maxY);
    });

    it('3.2: PrefabMeshBuilder builds a foundation plinth skirt extending down to minCornerY - 0.50m', () => {
      const maxY = 12.0;
      const minY = 8.5;
      const deltaY = maxY - minY; // 3.5m drop
      const requiredSkirtDepth = deltaY + 0.65; // 4.15m depth

      const building: BuildingInstance = {
        id: 'test_sloped_bld_1',
        presetKey: 'modern_minimalist_villa',
        name: 'Villa Lereng Bukit',
        category: 'residential',
        position: new THREE.Vector3(0, maxY, 0),
        rotationY: 0,
        width: 10,
        length: 12,
        floorCount: 2,
        floorHeight: 3.5,
        roofType: 'flat',
        roofOverhang: 1.0,
        wallMaterial: 'concrete',
        wallColor: '#f1f5f9',
        roofMaterial: 'metal',
        foundationSkirtDepth: requiredSkirtDepth,
      };

      const group = PrefabMeshBuilder.buildBuildingGroup(building);
      const skirt = group.getObjectByName('FoundationSkirt') as THREE.Mesh;
      expect(skirt).toBeDefined();

      const skirtBox = new THREE.Box3().setFromObject(skirt);
      // World-space coordinates of building (at Y=maxY):
      // Top of skirt is at maxY + 0.15m
      expect(skirtBox.max.y).toBeCloseTo(maxY + 0.15, 2);
      // Bottom of skirt must reach exactly minY - 0.50m
      expect(skirtBox.min.y).toBeCloseTo(minY - 0.50, 2);
    });

    it('3.3: CustomBuildingMeshBuilder also includes foundation plinth skirt for custom buildings', () => {
      const maxY = 15.0;
      const minY = 12.0;
      const deltaY = maxY - minY; // 3.0m
      const skirtDepth = deltaY + 0.65; // 3.65m

      const customBuilding: BuildingInstance = {
        id: 'custom_sloped_bld_1',
        presetKey: 'custom_designer',
        isCustom: true,
        name: 'Custom CAD Villa',
        category: 'residential',
        position: new THREE.Vector3(0, maxY, 0),
        rotationY: 0,
        width: 8,
        length: 10,
        floorCount: 2,
        floorHeight: 3.2,
        roofType: 'hip',
        roofOverhang: 1.2,
        wallMaterial: 'brick',
        wallColor: '#ffffff',
        roofMaterial: 'clay_tile',
        foundationSkirtDepth: skirtDepth,
      };

      const bldMgr = new BuildingManager(scene);
      bldMgr.terrain = terrain;
      const bld = bldMgr.addBuilding(customBuilding);

      const group = bldMgr.masterGroup.getObjectByName('Building_custom_sloped_bld_1');
      expect(group).toBeDefined();
      const skirt = group!.getObjectByName('FoundationSkirt') as THREE.Mesh;
      expect(skirt).toBeDefined();

      const skirtBox = new THREE.Box3().setFromObject(skirt);
      // World-space coordinates:
      expect(skirtBox.max.y).toBeCloseTo(maxY + 0.15, 2);
      expect(skirtBox.min.y).toBeCloseTo(minY - 0.50, 2);
    });
  });

  describe('4. Road & Lot Continuous Height Conformance', () => {
    it('4.1: Road carriageway and sidewalks conform continuously to terrain height + 0.06m', () => {
      // Create cross-slope terrain: left at 4.0m, right at 8.0m
      terrain.resetFlat();
      const pos = terrain.mesh.geometry.attributes.position;
      for (let i = 0; i < pos.count; i++) {
        const vx = pos.getX(i);
        pos.setY(i, 6.0 + vx * 0.2); // +0.2m per meter along X
      }
      pos.needsUpdate = true;

      const graph = new RoadGraph();
      const n1 = graph.getOrCreateNode(new THREE.Vector3(0, 0, -20));
      const n2 = graph.getOrCreateNode(new THREE.Vector3(0, 0, 20));
      const edge = graph.addEdge(n1.id, n2.id, 'arterial');
      expect(edge).toBeDefined();

      const roadGroup = RoadGeometryBuilder.buildRoadMeshGroup(edge!, graph, terrain);
      const roadMesh = roadGroup.getObjectByName('RoadMesh') as THREE.Mesh;
      expect(roadMesh).toBeDefined();

      const roadGeom = roadMesh.geometry;
      const positions = roadGeom.attributes.position;
      expect(positions).toBeDefined();

      // Check cross-section pairs: left & right edges stay level at >= max(terrainL, terrainR) + 0.10m
      for (let i = 0; i + 1 < positions.count; i += 2) {
        const lx = positions.getX(i);
        const ly = positions.getY(i);
        const lz = positions.getZ(i);
        const rx = positions.getX(i + 1);
        const ry = positions.getY(i + 1);
        const rz = positions.getZ(i + 1);
        expect(Math.abs(ly - ry)).toBeLessThan(0.001);
        const maxLocalDesignY = Math.max(
          terrain.getDesignSurfaceHeightAt(lx, lz),
          terrain.getDesignSurfaceHeightAt(rx, rz)
        );
        expect(ly).toBeGreaterThanOrEqual(maxLocalDesignY + 0.10 - 0.002);
      }
    });

    it('4.2: LotManager positions lots and conforms surface vertices & border segments to terrain height + 0.06m', () => {
      terrain.resetFlat();
      const pos = terrain.mesh.geometry.attributes.position;
      for (let i = 0; i < pos.count; i++) {
        const vx = pos.getX(i);
        const vz = pos.getZ(i);
        pos.setY(i, 10.0 + vx * 0.15 + vz * 0.1);
      }
      pos.needsUpdate = true;

      const bldMgr = new BuildingManager(scene);
      const lotMgr = new LotManager(scene, bldMgr);
      lotMgr.terrain = terrain;

      const lotParcel: LotParcel = {
        id: 'lot_hill_1',
        name: 'Kavling Perbukitan 1',
        zone: 'residential',
        position: new THREE.Vector3(20, 0, 30),
        width: 14,
        length: 18,
        areaM2: 252,
        containedBuildingIds: [],
        metrics: {
          groundFootprintM2: 0,
          totalFloorAreaM2: 0,
          greenAreaM2: 252,
          pavedAreaM2: 0,
          kdbPercent: 0,
          klbRatio: 0,
          kdhPercent: 100,
          gsbDistanceM: 5,
          gsbFrontActualM: 5,
          gsbSideActualM: 3,
          gsbRearActualM: 4,
          maxFloors: 2,
        },
        violations: [],
      };

      lotMgr.rebuildLotMesh(lotParcel);

      const lotGroup = lotMgr.masterGroup.getObjectByName('Lot_lot_hill_1') as THREE.Group;
      expect(lotGroup).toBeDefined();

      // Group position Y must match terrain height at lot center + 0.06m
      const centerTerrainY = terrain.getHeightAt(20, 30);
      expect(lotGroup.position.y).toBeCloseTo(centerTerrainY + 0.06, 2);

      // Verify border segments follow terrain elevation
      const lineMesh = lotGroup.children.find((c) => c instanceof THREE.LineSegments) as THREE.LineSegments;
      expect(lineMesh).toBeDefined();
      const linePositions = lineMesh.geometry.attributes.position;

      for (let i = 0; i < linePositions.count; i++) {
        const lx = linePositions.getX(i);
        const ly = linePositions.getY(i);
        const lz = linePositions.getZ(i);

        const worldX = lotParcel.position.x + lx;
        const worldY = lotGroup.position.y + ly;
        const worldZ = lotParcel.position.z + lz;

        const localTerrainY = terrain.getHeightAt(worldX, worldZ);
        // World Y must equal localTerrainY + 0.06 + 0.01 (border line offset)
        expect(worldY).toBeCloseTo(localTerrainY + 0.07, 2);
      }
    });
  });
});
