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
import { Engine } from '../src/core/engine/Engine';

describe('Adversarial Stress Testing: Terrain, Physics & Engine Geometry Fixes (FIX 2)', () => {
  let scene: THREE.Scene;
  let terrain: Terrain;

  beforeEach(() => {
    scene = new THREE.Scene();
    terrain = new Terrain(scene, 400);
  });

  describe('Adversarial Challenge 1: Extreme Steep Slopes and Mountain Peaks', () => {
    it('handles building on a 45-degree 20m cliff drop with rotated angles', () => {
      terrain.resetFlat();
      const pos = terrain.mesh.geometry.attributes.position;
      // 45-degree slope: Y drops 1m for every 1m of X and Z
      for (let i = 0; i < pos.count; i++) {
        const vx = pos.getX(i);
        const vz = pos.getZ(i);
        pos.setY(i, 20.0 + vx * 0.7 + vz * 0.7);
      }
      pos.needsUpdate = true;

      const bldMgr = new BuildingManager(scene);
      bldMgr.terrain = terrain;

      // Arbitrary non-cardinal angle (e.g. 37 degrees = ~0.64577 rad)
      const rotation = 0.64577;
      const bldInstance: BuildingInstance = {
        id: 'steep_cliff_villa',
        presetKey: 'modern_minimalist_villa',
        name: 'Cliffhanger Villa',
        category: 'residential',
        position: new THREE.Vector3(15, 0, 15),
        rotationY: rotation,
        width: 14,
        length: 16,
        floorCount: 3,
        floorHeight: 3.5,
        roofType: 'flat',
        roofOverhang: 1.0,
        wallMaterial: 'concrete',
        wallColor: '#ffffff',
        roofMaterial: 'metal',
      };

      const elevs = bldMgr.getBuildingGroundElevations(bldInstance);
      expect(elevs.maxY).toBeGreaterThan(elevs.minY);
      const deltaY = elevs.maxY - elevs.minY;
      expect(deltaY).toBeGreaterThan(10.0); // Extreme drop > 10m

      bldMgr.addBuilding(bldInstance);

      // Verify building anchored at maxY
      expect(bldInstance.position.y).toBeCloseTo(elevs.maxY, 2);

      // Verify foundation skirt depth
      expect(bldInstance.foundationSkirtDepth).toBeCloseTo(deltaY + 0.65, 2);

      const group = bldMgr.masterGroup.getObjectByName('Building_steep_cliff_villa') as THREE.Group;
      expect(group).toBeDefined();

      const skirt = group.getObjectByName('FoundationSkirt') as THREE.Mesh;
      expect(skirt).toBeDefined();

      const skirtBox = new THREE.Box3().setFromObject(skirt);
      expect(skirtBox.min.y).toBeCloseTo(elevs.minY - 0.50, 1);
      expect(skirtBox.max.y).toBeCloseTo(elevs.maxY + 0.15, 1);
    });
  });

  describe('Adversarial Challenge 2: Boundary Clamping on Flat vs Subsurface Terrain', () => {
    it('guarantees 1.5m minimum foundation depth on perfectly flat ground', () => {
      terrain.resetFlat();

      const bldMgr = new BuildingManager(scene);
      bldMgr.terrain = terrain;

      const flatBld: BuildingInstance = {
        id: 'flat_villa',
        presetKey: 'modern_minimalist_villa',
        name: 'Flat Villa',
        category: 'residential',
        position: new THREE.Vector3(0, 0, 0),
        rotationY: 0,
        width: 10,
        length: 10,
        floorCount: 1,
        floorHeight: 3.5,
        roofType: 'flat',
        roofOverhang: 1.0,
        wallMaterial: 'brick',
        wallColor: '#ffffff',
        roofMaterial: 'metal',
      };

      const elevs = bldMgr.getBuildingGroundElevations(flatBld);
      expect(elevs.deltaY).toBe(0);

      bldMgr.addBuilding(flatBld);

      // Minimum skirt depth must be clamped to 1.5m
      expect(flatBld.foundationSkirtDepth).toBe(1.5);

      const group = bldMgr.masterGroup.getObjectByName('Building_flat_villa') as THREE.Group;
      const skirt = group!.getObjectByName('FoundationSkirt') as THREE.Mesh;
      expect(skirt).toBeDefined();

      const skirtBox = new THREE.Box3().setFromObject(skirt);
      expect(skirtBox.max.y).toBeCloseTo(0.15, 2);
      expect(skirtBox.min.y).toBeCloseTo(-1.35, 2); // 0.15 - 1.5 = -1.35m
    });
  });

  describe('Adversarial Challenge 3: 2D Plan Mode Dynamic Focus Offset', () => {
    it('adjusts 2D plan cut height dynamically according to high terrain elevation', () => {
      terrain.resetFlat();
      // Raise a high plateau at (50, 50) of height 18.5m
      const pos = terrain.mesh.geometry.attributes.position;
      for (let i = 0; i < pos.count; i++) {
        const vx = pos.getX(i);
        const vz = pos.getZ(i);
        if (Math.hypot(vx - 50, vz - 50) < 30) {
          pos.setY(i, 18.5);
        }
      }
      pos.needsUpdate = true;

      // Mock engine context with terrain and cameraController
      const mockEngineCtx = {
        terrain,
        cameraController: { target: new THREE.Vector3(0, 0, 0) } as any,
      };

      // Slice height on flat ground (0, 0): floor 0 -> groundY (0) + (0 * 3.6) + 2.2 = 2.2m
      const flatSlice = Engine.prototype.compute2DSliceHeight.call(mockEngineCtx, 0, 0, 0);
      expect(flatSlice).toBeCloseTo(2.2, 1);

      // Slice height on high plateau (50, 50): groundY (18.5) + 2.2 = 20.7m
      const plateauSlice = Engine.prototype.compute2DSliceHeight.call(mockEngineCtx, 0, 50, 50);
      expect(plateauSlice).toBeCloseTo(20.7, 1);

      // Second floor on plateau: 18.5 + (1 * 3.6) + 2.2 = 24.3m
      const floor2PlateauSlice = Engine.prototype.compute2DSliceHeight.call(mockEngineCtx, 1, 50, 50);
      expect(floor2PlateauSlice).toBeCloseTo(24.3, 1);

      // Default target fallback (when targetX and targetZ are omitted): should sample cameraController.target (0, 0)
      const defaultTargetSlice = Engine.prototype.compute2DSliceHeight.call(mockEngineCtx, 0);
      expect(defaultTargetSlice).toBeCloseTo(2.2, 1);
    });
  });

  describe('Adversarial Challenge 4: Road Cross-Slope Curvature Stability', () => {
    it('produces valid normals and finite vertices when traversing non-linear saddle terrain', () => {
      terrain.resetFlat();
      const pos = terrain.mesh.geometry.attributes.position;
      // Saddle / hyperbolic paraboloid: z = (x^2 - y^2) / 100
      for (let i = 0; i < pos.count; i++) {
        const vx = pos.getX(i);
        const vz = pos.getZ(i);
        pos.setY(i, 5.0 + (vx * vx - vz * vz) * 0.002);
      }
      pos.needsUpdate = true;

      const graph = new RoadGraph();
      const n1 = graph.getOrCreateNode(new THREE.Vector3(-30, 0, -30));
      const n2 = graph.getOrCreateNode(new THREE.Vector3(30, 0, 30));
      const edge = graph.addEdge(n1.id, n2.id, 'arterial');
      expect(edge).toBeDefined();

      const roadGroup = RoadGeometryBuilder.buildRoadMeshGroup(edge!, graph, terrain);
      const roadMesh = roadGroup.getObjectByName('RoadMesh') as THREE.Mesh;
      expect(roadMesh).toBeDefined();

      const geom = roadMesh.geometry;
      const positions = geom.attributes.position;
      const normals = geom.attributes.normal;

      for (let i = 0; i < positions.count; i++) {
        expect(Number.isFinite(positions.getX(i))).toBe(true);
        expect(Number.isFinite(positions.getY(i))).toBe(true);
        expect(Number.isFinite(positions.getZ(i))).toBe(true);

        expect(Number.isFinite(normals.getX(i))).toBe(true);
        expect(Number.isFinite(normals.getY(i))).toBe(true);
        expect(Number.isFinite(normals.getZ(i))).toBe(true);

        // Surface must be above terrain
        const x = positions.getX(i);
        const y = positions.getY(i);
        const z = positions.getZ(i);
        const ground = terrain.getHeightAt(x, z);
        expect(y).toBeGreaterThanOrEqual(ground + 0.05);
      }
    });
  });

  describe('Adversarial Challenge 5: Lot Conformance on Heavy Undulation', () => {
    it('preserves subdivided grid topology without inverted faces on wavy terrain', () => {
      terrain.resetFlat();
      const pos = terrain.mesh.geometry.attributes.position;
      for (let i = 0; i < pos.count; i++) {
        const vx = pos.getX(i);
        const vz = pos.getZ(i);
        pos.setY(i, 4.0 + Math.sin(vx * 0.1) * 2.0 + Math.cos(vz * 0.1) * 2.0);
      }
      pos.needsUpdate = true;

      const bldMgr = new BuildingManager(scene);
      const lotMgr = new LotManager(scene, bldMgr);
      lotMgr.terrain = terrain;

      const lot: LotParcel = {
        id: 'wavy_lot_1',
        name: 'Kavling Bergelombang',
        zone: 'commercial',
        position: new THREE.Vector3(10, 0, 10),
        width: 20,
        length: 20,
        areaM2: 400,
        containedBuildingIds: [],
        metrics: {
          groundFootprintM2: 0,
          totalFloorAreaM2: 0,
          greenAreaM2: 400,
          pavedAreaM2: 0,
          kdbPercent: 0,
          klbRatio: 0,
          kdhPercent: 100,
          gsbDistanceM: 4,
          gsbFrontActualM: 4,
          gsbSideActualM: 2,
          gsbRearActualM: 3,
          maxFloors: 4,
        },
        violations: [],
      };

      lotMgr.rebuildLotMesh(lot);

      const group = lotMgr.masterGroup.getObjectByName('Lot_wavy_lot_1') as THREE.Group;
      expect(group).toBeDefined();

      const mesh = group.children.find((c) => c instanceof THREE.Mesh) as THREE.Mesh;
      expect(mesh).toBeDefined();

      const posAttr = mesh.geometry.attributes.position;
      for (let i = 0; i < posAttr.count; i++) {
        const lx = posAttr.getX(i);
        const ly = posAttr.getY(i);
        const lz = posAttr.getZ(i);

        const wx = lot.position.x + lx;
        const wy = group.position.y + ly;
        const wz = lot.position.z + lz;

        const expectedY = terrain.getHeightAt(wx, wz) + 0.06;
        expect(wy).toBeCloseTo(expectedY, 2);
      }
    });
  });
});
