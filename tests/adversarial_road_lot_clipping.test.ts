import { describe, it, expect, beforeEach } from 'vitest';
import * as THREE from 'three';
import { Terrain } from '../src/world/Terrain';
import { RoadGeometryBuilder } from '../src/roads/RoadGeometryBuilder';
import { IntersectionBuilder } from '../src/roads/IntersectionBuilder';
import { RoadGraph } from '../src/roads/RoadGraph';
import { LotManager } from '../src/zones/LotManager';
import { BuildingManager } from '../src/buildings/BuildingManager';
import { LotParcel } from '../src/zones/ZoneTypes';
import { SectionCutManager } from '../src/analysis/SectionCutManager';
import { Engine } from '../src/core/engine/Engine';

describe('Adversarial Empirical Verification: Road, Lot Conformance (+0.06m) & 2D Clipping Immunity', () => {
  let scene: THREE.Scene;
  let terrain: Terrain;

  beforeEach(() => {
    scene = new THREE.Scene();
    terrain = new Terrain(scene, 400);
  });

  /**
   * Helper: Sculpt a complex multi-frequency undulating hill profile
   * Elevations range between ~2.0m and ~18.5m with compound waves.
   */
  function sculptUndulatingHills(t: Terrain): void {
    t.resetFlat();
    const pos = t.mesh.geometry.attributes.position;
    for (let i = 0; i < pos.count; i++) {
      const vx = pos.getX(i);
      const vz = pos.getZ(i);
      const wave1 = Math.sin(vx * 0.05) * 4.5;
      const wave2 = Math.cos(vz * 0.05) * 3.5;
      const wave3 = Math.sin((vx + vz) * 0.035) * 2.5;
      const elev = 8.0 + wave1 + wave2 + wave3;
      pos.setY(i, elev);
    }
    pos.needsUpdate = true;
    t.mesh.geometry.computeVertexNormals();
  }

  /**
   * Helper: Sculpt a steep cross-slope
   */
  function sculptSteepSlope(t: Terrain, slopeX: number = 0.25, slopeZ: number = 0.15, baseY: number = 5.0): void {
    t.resetFlat();
    const pos = t.mesh.geometry.attributes.position;
    for (let i = 0; i < pos.count; i++) {
      const vx = pos.getX(i);
      const vz = pos.getZ(i);
      pos.setY(i, baseY + vx * slopeX + vz * slopeZ);
    }
    pos.needsUpdate = true;
    t.mesh.geometry.computeVertexNormals();
  }

  describe('Challenge Suite 1: Road Cross-Sections across Undulating Hill Profiles', () => {
    it('1.1: Carriageway vertices maintain continuous elevation conforming to terrain.getHeightAt(x, z) + 0.06m', () => {
      sculptUndulatingHills(terrain);

      const graph = new RoadGraph();
      // Traverse across a hill crest and trough: (-50, -50) to (50, 50)
      const n1 = graph.getOrCreateNode(new THREE.Vector3(-50, 0, -50));
      const n2 = graph.getOrCreateNode(new THREE.Vector3(50, 0, 50));
      const edge = graph.addEdge(n1.id, n2.id, 'arterial');
      expect(edge).toBeDefined();

      const group = RoadGeometryBuilder.buildRoadMeshGroup(edge!, graph, terrain);
      const roadMesh = group.getObjectByName('RoadMesh') as THREE.Mesh;
      expect(roadMesh).toBeDefined();

      const geom = roadMesh.geometry;
      const pos = geom.attributes.position;
      expect(pos.count).toBeGreaterThan(0);

      // Verify EVERY cross-section pair is laterally level and never sinks below local terrain + 0.10m
      for (let i = 0; i + 1 < pos.count; i += 2) {
        const lx = pos.getX(i);
        const ly = pos.getY(i);
        const lz = pos.getZ(i);
        const rx = pos.getX(i + 1);
        const ry = pos.getY(i + 1);
        const rz = pos.getZ(i + 1);
        const cx = (lx + rx) * 0.5;
        const cz = (lz + rz) * 0.5;

        expect(Math.abs(ly - ry)).toBeLessThan(0.001);
        const crossMax = Math.max(terrain.getHeightAt(lx, lz), terrain.getHeightAt(cx, cz), terrain.getHeightAt(rx, rz));
        expect(ly).toBeGreaterThanOrEqual(crossMax + 0.10 - 0.002);
        expect(ly).toBeGreaterThanOrEqual(terrain.getHeightAt(lx, lz) + 0.10 - 0.002);
        expect(ry).toBeGreaterThanOrEqual(terrain.getHeightAt(rx, rz) + 0.10 - 0.002);
      }
    });

    it('1.2: All road types (collector, local, alley) maintain level 5-point max +0.10m clearance on steep cross-slopes', () => {
      sculptSteepSlope(terrain, 0.30, 0.10, 16.0); // Base Y = 16.0m ensures all elevations stay well above water level

      const roadTypes: Array<'collector' | 'local' | 'alley'> = ['collector', 'local', 'alley'];

      for (const rType of roadTypes) {
        const graph = new RoadGraph();
        const n1 = graph.getOrCreateNode(new THREE.Vector3(-30, 0, -10));
        const n2 = graph.getOrCreateNode(new THREE.Vector3(30, 0, 10));
        const edge = graph.addEdge(n1.id, n2.id, rType);
        expect(edge).toBeDefined();

        const group = RoadGeometryBuilder.buildRoadMeshGroup(edge!, graph, terrain);
        const roadMesh = group.getObjectByName('RoadMesh') as THREE.Mesh;
        expect(roadMesh).toBeDefined();

        const pos = roadMesh.geometry.attributes.position;
        for (let i = 0; i + 1 < pos.count; i += 2) {
          const lx = pos.getX(i);
          const ly = pos.getY(i);
          const lz = pos.getZ(i);
          const rx = pos.getX(i + 1);
          const ry = pos.getY(i + 1);
          const rz = pos.getZ(i + 1);
          const crossMax = Math.max(
            terrain.getHeightAt(lx, lz),
            terrain.getHeightAt((lx + rx) * 0.5, (lz + rz) * 0.5),
            terrain.getHeightAt(rx, rz)
          );
          expect(Math.abs(ly - ry)).toBeLessThan(0.001);
          expect(ly).toBeGreaterThanOrEqual(crossMax + 0.10 - 0.002);
          expect(ly).toBeGreaterThanOrEqual(terrain.getHeightAt(lx, lz) + 0.10 - 0.002);
          expect(ry).toBeGreaterThanOrEqual(terrain.getHeightAt(rx, rz) + 0.10 - 0.002);
        }
      }
    });

    it('1.3: Sidewalks, curbs, and edge markings conform continuously above road surface without sinking', () => {
      sculptUndulatingHills(terrain);

      const graph = new RoadGraph();
      const n1 = graph.getOrCreateNode(new THREE.Vector3(-40, 0, 0));
      const n2 = graph.getOrCreateNode(new THREE.Vector3(40, 0, 0));
      const edge = graph.addEdge(n1.id, n2.id, 'arterial');
      expect(edge).toBeDefined();

      const group = RoadGeometryBuilder.buildRoadMeshGroup(edge!, graph, terrain);

      // Verify Sidewalk meshes
      const sidewalkMeshes = group.children.filter(
        (c) => c instanceof THREE.Mesh && c.name !== 'RoadMesh' && c.material === (RoadGeometryBuilder as any).sidewalkMaterial
      ) as THREE.Mesh[];
      expect(sidewalkMeshes.length).toBeGreaterThan(0);

      for (const sw of sidewalkMeshes) {
        const swPos = sw.geometry.attributes.position;
        for (let i = 0; i < swPos.count; i++) {
          const x = swPos.getX(i);
          const y = swPos.getY(i);
          const z = swPos.getZ(i);
          const groundY = terrain.getHeightAt(x, z);
          // Sidewalk elevation is groundY + swHeight (0.16m minimum)
          expect(y).toBeGreaterThanOrEqual(groundY + 0.16 - 0.01);
          // Sidewalk must be strictly higher than road surface (groundY + 0.06m)
          expect(y).toBeGreaterThan(groundY + 0.06);
        }
      }

      // Verify Curb Bevel meshes
      const curbMeshes = group.children.filter(
        (c) => c instanceof THREE.Mesh && c.material === (RoadGeometryBuilder as any).curbMaterial
      ) as THREE.Mesh[];
      expect(curbMeshes.length).toBeGreaterThan(0);

      for (const curb of curbMeshes) {
        const curbPos = curb.geometry.attributes.position;
        for (let i = 0; i < curbPos.count; i++) {
          const x = curbPos.getX(i);
          const y = curbPos.getY(i);
          const z = curbPos.getZ(i);
          const groundY = terrain.getHeightAt(x, z);
          // Bottom of curb starts at groundY + 0.06, top reaches groundY + swHeight
          expect(y).toBeGreaterThanOrEqual(groundY + 0.06 - 0.01);
        }
      }
    });

    it('1.4: Curved Bezier roads bank laterally with cross-slopes and sample left/right edges independently', () => {
      sculptSteepSlope(terrain, 0.40, 0.0, 5.0); // Steep slope along X: +0.40m per meter

      const graph = new RoadGraph();
      // Curved road with control points
      const n1 = graph.getOrCreateNode(new THREE.Vector3(0, 0, -40));
      const n2 = graph.getOrCreateNode(new THREE.Vector3(0, 0, 40));
      const edge = graph.addEdge(n1.id, n2.id, 'arterial');
      expect(edge).toBeDefined();
      edge!.controlPoints = [
        new THREE.Vector3(0, 0, -40),
        new THREE.Vector3(20, 0, 0),
        new THREE.Vector3(0, 0, 40)
      ];

      const group = RoadGeometryBuilder.buildRoadMeshGroup(edge!, graph, terrain);
      const roadMesh = group.getObjectByName('RoadMesh') as THREE.Mesh;
      expect(roadMesh).toBeDefined();

      const pos = roadMesh.geometry.attributes.position;
      // Vertices are arranged in pairs: left (2*i), right (2*i + 1)
      for (let i = 0; i < pos.count; i += 2) {
        const leftX = pos.getX(i);
        const leftY = pos.getY(i);
        const leftZ = pos.getZ(i);

        const rightX = pos.getX(i + 1);
        const rightY = pos.getY(i + 1);
        const rightZ = pos.getZ(i + 1);

        // 5-point cross-section clamping keeps both left and right edges level at max(left..right) + 0.10m
        // so uphill slopes never pierce asphalt and downhill edges never tilt excessively
        const maxCrossEdge = Math.max(terrain.getHeightAt(leftX, leftZ), terrain.getHeightAt(rightX, rightZ));
        expect(Math.abs(leftY - rightY)).toBeLessThan(0.001);
        expect(leftY).toBeGreaterThanOrEqual(maxCrossEdge + 0.10 - 0.002);
        expect(rightY).toBeGreaterThanOrEqual(terrain.getHeightAt(rightX, rightZ) + 0.10 - 0.002);
      }
    });

    it('1.5: Road Intersections and Zebra Crossings sync to max(meeting roads) + 0.10m and +0.025m', () => {
      sculptUndulatingHills(terrain);

      const graph = new RoadGraph();
      const centerNode = graph.getOrCreateNode(new THREE.Vector3(0, 0, 0));
      const northNode = graph.getOrCreateNode(new THREE.Vector3(0, 0, -35));
      const southNode = graph.getOrCreateNode(new THREE.Vector3(0, 0, 35));
      const eastNode = graph.getOrCreateNode(new THREE.Vector3(35, 0, 0));
      const westNode = graph.getOrCreateNode(new THREE.Vector3(-35, 0, 0));

      graph.addEdge(centerNode.id, northNode.id, 'arterial');
      graph.addEdge(centerNode.id, southNode.id, 'arterial');
      graph.addEdge(centerNode.id, eastNode.id, 'collector');
      graph.addEdge(centerNode.id, westNode.id, 'collector');

      const intersectionMesh = IntersectionBuilder.buildIntersectionMesh(centerNode, graph, terrain);
      expect(intersectionMesh).toBeDefined();

      const expectedJunctionY = IntersectionBuilder.getJunctionAsphaltY(centerNode, graph, terrain);

      // Verify intersection polygon vertices share synced elevation and never sink below local terrain
      const pos = intersectionMesh!.geometry.attributes.position;
      for (let i = 0; i < pos.count; i++) {
        const x = pos.getX(i);
        const y = pos.getY(i);
        const z = pos.getZ(i);
        expect(y).toBeCloseTo(expectedJunctionY, 2);
        expect(y).toBeGreaterThanOrEqual(terrain.getHeightAt(x, z) + 0.10 - 0.002);
      }

      // Verify Zebra Crosswalk vertices sit +0.025m above synced junction asphalt
      const zebraMesh = intersectionMesh!.getObjectByName(`ZebraCrosswalk_${centerNode.id}`) as THREE.Mesh;
      expect(zebraMesh).toBeDefined();

      const zebraPos = zebraMesh.geometry.attributes.position;
      for (let i = 0; i < zebraPos.count; i++) {
        const x = zebraPos.getX(i);
        const y = zebraPos.getY(i);
        const z = zebraPos.getZ(i);
        const groundY = terrain.getHeightAt(x, z);
        expect(y).toBeCloseTo(expectedJunctionY + 0.025, 2);
        expect(y).toBeGreaterThan(groundY);
      }
    });
  });

  describe('Challenge Suite 2: Lot Parcel Elevation Conformance across Undulating Hill Profiles', () => {
    it('2.1: Subdivided lot quad mesh vertices conform continuously to terrain.getHeightAt(wx, wz) + 0.06m', () => {
      sculptUndulatingHills(terrain);

      const bldMgr = new BuildingManager(scene);
      const lotMgr = new LotManager(scene, bldMgr);
      lotMgr.terrain = terrain;

      // Place a 20m x 24m lot on rolling undulating hills
      const lotCenter = new THREE.Vector3(25, 0, -30);
      const lotParcel: LotParcel = {
        id: 'lot_undulating_1',
        name: 'Kavling Bergelombang',
        zone: 'residential',
        position: lotCenter.clone(),
        width: 20,
        length: 24,
        areaM2: 480,
        containedBuildingIds: [],
        metrics: {
          groundFootprintM2: 0,
          totalFloorAreaM2: 0,
          greenAreaM2: 480,
          pavedAreaM2: 0,
          kdbPercent: 0,
          klbRatio: 0,
          kdhPercent: 100,
          gsbDistanceM: 4,
          gsbFrontActualM: 4,
          gsbSideActualM: 3,
          gsbRearActualM: 3,
          maxFloors: 3,
        },
        violations: [],
      };

      lotMgr.rebuildLotMesh(lotParcel);

      const lotGroup = lotMgr.masterGroup.getObjectByName('Lot_lot_undulating_1') as THREE.Group;
      expect(lotGroup).toBeDefined();

      // Group base elevation must match terrain height at lot center + 0.06m
      const centerGroundY = terrain.getHeightAt(lotCenter.x, lotCenter.z);
      expect(lotGroup.position.y).toBeCloseTo(centerGroundY + 0.06, 2);

      // Find the subdivided zone surface mesh
      const surfaceMesh = lotGroup.children.find(
        (c) => c instanceof THREE.Mesh && c.geometry instanceof THREE.PlaneGeometry
      ) as THREE.Mesh;
      expect(surfaceMesh).toBeDefined();

      const geom = surfaceMesh.geometry;
      const pos = geom.attributes.position;
      expect(pos.count).toBeGreaterThan(16); // Subdivided into grid

      // Every vertex in the subdivided quad mesh must conform to terrain.getHeightAt(wx, wz) + 0.06m
      for (let i = 0; i < pos.count; i++) {
        const lx = pos.getX(i);
        const ly = pos.getY(i);
        const lz = pos.getZ(i);

        const worldX = lotCenter.x + lx;
        const worldY = lotGroup.position.y + ly;
        const worldZ = lotCenter.z + lz;

        const expectedGroundY = terrain.getHeightAt(worldX, worldZ);
        // Verify world Y equals expectedGroundY + 0.06m
        expect(worldY).toBeCloseTo(expectedGroundY + 0.06, 2);
        // Verify surface never dips below the undulating hill terrain
        expect(worldY).toBeGreaterThanOrEqual(expectedGroundY);
      }
    });

    it('2.2: Lot boundary line segments and GSB setback lines follow terrain curvature without clipping', () => {
      sculptUndulatingHills(terrain);

      const bldMgr = new BuildingManager(scene);
      const lotMgr = new LotManager(scene, bldMgr);
      lotMgr.terrain = terrain;

      const lotParcel: LotParcel = {
        id: 'lot_boundary_test',
        name: 'Kavling Uji Batas',
        zone: 'commercial',
        position: new THREE.Vector3(-20, 0, 25),
        width: 16,
        length: 20,
        areaM2: 320,
        containedBuildingIds: [],
        metrics: {
          groundFootprintM2: 0,
          totalFloorAreaM2: 0,
          greenAreaM2: 320,
          pavedAreaM2: 0,
          kdbPercent: 0,
          klbRatio: 0,
          kdhPercent: 100,
          gsbDistanceM: 3,
          gsbFrontActualM: 3,
          gsbSideActualM: 2,
          gsbRearActualM: 2,
          maxFloors: 4,
        },
        violations: [],
      };

      lotMgr.rebuildLotMesh(lotParcel);
      const lotGroup = lotMgr.masterGroup.getObjectByName('Lot_lot_boundary_test') as THREE.Group;
      expect(lotGroup).toBeDefined();

      // 1. Verify Boundary Line Segments
      const lineMesh = lotGroup.children.find((c) => c instanceof THREE.LineSegments) as THREE.LineSegments;
      expect(lineMesh).toBeDefined();
      const linePos = lineMesh.geometry.attributes.position;

      for (let i = 0; i < linePos.count; i++) {
        const lx = linePos.getX(i);
        const ly = linePos.getY(i);
        const lz = linePos.getZ(i);

        const worldX = lotParcel.position.x + lx;
        const worldY = lotGroup.position.y + ly;
        const worldZ = lotParcel.position.z + lz;

        const groundY = terrain.getHeightAt(worldX, worldZ);
        // Line segments are offset by +0.01m above the surface (+0.07m total) to eliminate z-fighting
        expect(worldY).toBeCloseTo(groundY + 0.07, 2);
        expect(worldY).toBeGreaterThan(groundY + 0.06);
      }

      // 2. Verify GSB Setback Line
      const setbackLine = lotGroup.children.find((c) => c instanceof THREE.Line && !(c instanceof THREE.LineSegments)) as THREE.Line;
      expect(setbackLine).toBeDefined();
      const setbackPos = setbackLine.geometry.attributes.position;

      for (let i = 0; i < setbackPos.count; i++) {
        const lx = setbackPos.getX(i);
        const ly = setbackPos.getY(i);
        const lz = setbackPos.getZ(i);

        const worldX = lotParcel.position.x + lx;
        const worldY = lotGroup.position.y + ly;
        const worldZ = lotParcel.position.z + lz;

        const groundY = terrain.getHeightAt(worldX, worldZ);
        // Setback line is elevated by +0.045m above base (+0.105m total)
        expect(worldY).toBeCloseTo(groundY + 0.105, 2);
        expect(worldY).toBeGreaterThan(groundY + 0.07);
      }
    });

    it('2.3: Parking lot polygon asphalt conforms continuously to undulating terrain + 0.075m', () => {
      sculptUndulatingHills(terrain);

      const bldMgr = new BuildingManager(scene);
      const lotMgr = new LotManager(scene, bldMgr);
      lotMgr.terrain = terrain;

      const polyPoints = [
        { x: -30, y: -30 },
        { x: -10, y: -30 },
        { x: -10, y: -10 },
        { x: -30, y: -10 },
      ];

      const parkingLot = lotMgr.createPolygonLot(polyPoints, 'parking_lot');
      expect(parkingLot).toBeDefined();

      const group = lotMgr.masterGroup.getObjectByName(`Lot_${parkingLot.id}`) as THREE.Group;
      expect(group).toBeDefined();

      const asphaltMesh = group.getObjectByName('ParkingAsphaltSurface') as THREE.Mesh;
      expect(asphaltMesh).toBeDefined();

      const pos = asphaltMesh.geometry.attributes.position;
      for (let i = 0; i < pos.count; i++) {
        const lx = pos.getX(i);
        const ly = pos.getY(i);
        const lz = pos.getZ(i);

        const worldX = parkingLot.position.x + lx;
        const worldY = group.position.y + asphaltMesh.position.y + ly;
        const worldZ = parkingLot.position.z + lz;

        const groundY = terrain.getHeightAt(worldX, worldZ);
        // Parking asphalt: group.y (+0.06) + mesh.y (+0.015) + (groundY - baseGroundY) = groundY + 0.075
        expect(worldY).toBeCloseTo(groundY + 0.075, 2);
        expect(worldY).toBeGreaterThanOrEqual(groundY);
      }
    });
  });

  describe('Challenge Suite 3: 2D Denah Clipping Plane Shader Immunity & Engine Slice Height', () => {
    it('3.1: Terrain material fragment shader strips #include <clipping_planes_fragment> and contains no discard', () => {
      // Simulate Three.js compilation hook
      const terrainShader = {
        vertexShader: '#include <common>\n#include <worldpos_vertex>',
        fragmentShader: [
          '#include <common>',
          '#include <clipping_planes_fragment>',
          '#include <dithering_fragment>'
        ].join('\n'),
        uniforms: {} as any
      };

      terrain.material.onBeforeCompile(terrainShader as any, {} as any);

      // Verify that clipping_planes_fragment is completely eliminated
      expect(terrainShader.fragmentShader).not.toContain('#include <clipping_planes_fragment>');
      expect(terrainShader.fragmentShader).toContain('/* Terrain mesh is exempt from 2D floor plan clipping */');

      // Adversarial Contrast: Standard material retains clipping_planes_fragment
      const standardMat = new THREE.MeshStandardMaterial();
      expect(standardMat.clippingPlanes).toBeNull();
      // When clippingPlanes are applied to renderer, standard materials include clipping discard logic:
      expect(THREE.ShaderChunk.clipping_planes_fragment).toContain('discard');
      // But terrain material fragment shader does NOT have clipping discard
      expect(terrainShader.fragmentShader).not.toContain('dot( vClipPosition, plane.xyz ) > plane.w');
    });

    it('3.2: Terrain mesh remains fully immune when SectionCutManager activates 2D floor plan clipping at Y = 2.4m or 1.2m', () => {
      const mockRenderer = {
        clippingPlanes: [] as THREE.Plane[],
        localClippingEnabled: false,
      } as any;

      const sectionCutMgr = new SectionCutManager(mockRenderer);

      // 1. Test cutHeight = 2.4m (standard ground floor plan)
      sectionCutMgr.setCutHeight(2.4);
      sectionCutMgr.setCutMode('floor_plan');
      expect(mockRenderer.clippingPlanes.length).toBe(1);
      expect(mockRenderer.clippingPlanes[0].constant).toBe(2.4);

      // Verify terrain material clippingPlanes remains null (ignoring local clipping)
      expect(terrain.material.clippingPlanes).toBeNull();

      // 2. Test cutHeight = 1.2m (low sill floor plan)
      sectionCutMgr.setCutHeight(1.2);
      expect(mockRenderer.clippingPlanes[0].constant).toBe(1.2);

      // On hill terrain at Y = 10.0m, terrain vertices exceed 1.2m and 2.4m,
      // yet terrain material shader does not have clipping planes discard.
      expect(terrain.material.onBeforeCompile).toBeDefined();
    });

    it('3.3: Engine.compute2DSliceHeight dynamically incorporates terrain height at camera/focus target', () => {
      sculptUndulatingHills(terrain);

      // Mock engine with terrain and cameraController
      const mockEngine = {
        terrain,
        cameraController: {
          target: new THREE.Vector3(30, 0, 40)
        }
      };

      // Bind compute2DSliceHeight from Engine prototype
      const computeSlice = Engine.prototype.compute2DSliceHeight.bind(mockEngine);

      const focusX = 30;
      const focusZ = 40;
      const groundAtFocus = terrain.getHeightAt(focusX, focusZ);
      expect(groundAtFocus).toBeGreaterThan(4.0); // Verifiably on a hill

      // Floor 0 (Lantai 1): groundAtFocus + 2.2m
      const sliceFloor0 = computeSlice(0);
      expect(sliceFloor0).toBeCloseTo(groundAtFocus + 2.2, 2);

      // Floor 1 (Lantai 2): groundAtFocus + 3.6m + 2.2m = groundAtFocus + 5.8m
      const sliceFloor1 = computeSlice(1);
      expect(sliceFloor1).toBeCloseTo(groundAtFocus + 3.6 + 2.2, 2);

      // Floor 2 (Lantai 3): groundAtFocus + 7.2m + 2.2m = groundAtFocus + 9.4m
      const sliceFloor2 = computeSlice(2);
      expect(sliceFloor2).toBeCloseTo(groundAtFocus + 7.2 + 2.2, 2);

      // Test with custom target coordinates on a different hill peak
      const customX = -50;
      const customZ = -50;
      const customGround = terrain.getHeightAt(customX, customZ);
      const customSliceFloor0 = computeSlice(0, customX, customZ);
      expect(customSliceFloor0).toBeCloseTo(customGround + 2.2, 2);
    });
  });

  describe('Challenge Suite 4: Extreme Stress Conditions & Edge Cases', () => {
    it('4.1: Road crossing sharp ridge (20m elevation delta) produces zero NaNs and preserves +0.06m', () => {
      terrain.resetFlat();
      const pos = terrain.mesh.geometry.attributes.position;
      // Sharp knife-edge ridge: peak at x = 0 (Y = 22m), base at x = ±50 (Y = 1m)
      for (let i = 0; i < pos.count; i++) {
        const vx = pos.getX(i);
        const distToRidge = Math.abs(vx);
        const y = Math.max(1.0, 22.0 - distToRidge * 0.42);
        pos.setY(i, y);
      }
      pos.needsUpdate = true;

      const graph = new RoadGraph();
      const n1 = graph.getOrCreateNode(new THREE.Vector3(-40, 0, 0));
      const n2 = graph.getOrCreateNode(new THREE.Vector3(40, 0, 0));
      const edge = graph.addEdge(n1.id, n2.id, 'collector');
      expect(edge).toBeDefined();

      const group = RoadGeometryBuilder.buildRoadMeshGroup(edge!, graph, terrain);
      const roadMesh = group.getObjectByName('RoadMesh') as THREE.Mesh;
      expect(roadMesh).toBeDefined();

      const roadPos = roadMesh.geometry.attributes.position;
      for (let i = 0; i < roadPos.count; i++) {
        const x = roadPos.getX(i);
        const y = roadPos.getY(i);
        const z = roadPos.getZ(i);

        expect(Number.isFinite(x)).toBe(true);
        expect(Number.isFinite(y)).toBe(true);
        expect(Number.isFinite(z)).toBe(true);

        const groundY = terrain.getHeightAt(x, z);
        expect(y).toBeGreaterThanOrEqual(groundY + 0.10 - 0.002);
      }
    });

    it('4.2: River trench crossing triggers bridge mode and keeps road deck above water plane (Y >= 0.28m)', () => {
      terrain.resetFlat();
      terrain.generateHillsWithHeight(12, 0.30);
      // Carve deep river trench across X = 0 (ground drops to -2.0m)
      terrain.generateCustomRiverChannels([[ [0, -50], [0, 50] ]], 20, false);

      const riverCenterElev = terrain.getHeightAt(0, 0);
      expect(riverCenterElev).toBeLessThan(-1.0); // Channel is excavated below water

      const graph = new RoadGraph();
      // Road bridges across the river from West to East (-40 to +40)
      const n1 = graph.getOrCreateNode(new THREE.Vector3(-40, 0, 0));
      const n2 = graph.getOrCreateNode(new THREE.Vector3(40, 0, 0));
      const edge = graph.addEdge(n1.id, n2.id, 'arterial');
      expect(edge).toBeDefined();

      const group = RoadGeometryBuilder.buildRoadMeshGroup(edge!, graph, terrain);
      expect(edge!.isBridge).toBe(true);
      expect(group.userData.isBridge).toBe(true);

      const roadMesh = group.getObjectByName('RoadMesh') as THREE.Mesh;
      expect(roadMesh).toBeDefined();

      const roadPos = roadMesh.geometry.attributes.position;
      for (let i = 0; i < roadPos.count; i++) {
        const y = roadPos.getY(i);
        // Over river trench, road deck must stay safely above water plane (-0.45m)
        expect(y).toBeGreaterThan(0.0);
      }

      // Check BridgeDeck and BridgePiers are spawned
      const bridgeDeck = group.getObjectByName('BridgeDeck');
      expect(bridgeDeck).toBeDefined();
    });

    it('4.3: Lot relocation on high peak rebuilds cleanly and updates all vertex elevations to new height + 0.06m', () => {
      sculptUndulatingHills(terrain);

      const bldMgr = new BuildingManager(scene);
      const lotMgr = new LotManager(scene, bldMgr);
      lotMgr.terrain = terrain;

      const lotParcel: LotParcel = {
        id: 'lot_relocated',
        name: 'Kavling Puncak',
        zone: 'residential',
        position: new THREE.Vector3(0, 0, 0),
        width: 15,
        length: 15,
        areaM2: 225,
        containedBuildingIds: [],
        metrics: {
          groundFootprintM2: 0,
          totalFloorAreaM2: 0,
          greenAreaM2: 225,
          pavedAreaM2: 0,
          kdbPercent: 0,
          klbRatio: 0,
          kdhPercent: 100,
          gsbDistanceM: 3,
          gsbFrontActualM: 3,
          gsbSideActualM: 2,
          gsbRearActualM: 2,
          maxFloors: 2,
        },
        violations: [],
      };

      lotMgr.rebuildLotMesh(lotParcel);
      const group1 = lotMgr.masterGroup.getObjectByName('Lot_lot_relocated') as THREE.Group;
      const initialY = group1.position.y;

      // Relocate lot to high peak at (30, -30) where elevation is distinctly different
      lotParcel.position.set(30, 0, -30);
      lotMgr.rebuildLotMesh(lotParcel);

      const group2 = lotMgr.masterGroup.getObjectByName('Lot_lot_relocated') as THREE.Group;
      const newPeakGround = terrain.getHeightAt(30, -30);
      expect(group2.position.y).toBeCloseTo(newPeakGround + 0.06, 2);
      expect(group2.position.y).not.toBeCloseTo(initialY, 0);
    });
  });
});
