import { describe, it, expect, beforeEach } from 'vitest';
import * as THREE from 'three';
import { Terrain } from '../src/world/Terrain';
import { RoadManager } from '../src/roads/RoadManager';
import { RoadGraph } from '../src/roads/RoadGraph';
import { RoadGeometryBuilder } from '../src/roads/RoadGeometryBuilder';
import { IntersectionBuilder } from '../src/roads/IntersectionBuilder';
import { GridSystem } from '../src/world/GridSystem';
import { RaycastManager } from '../src/core/engine/RaycastManager';
import { RoadTool } from '../src/tools/RoadTool';
import { CitySerializer, CitySaveData } from '../src/io/CitySerializer';
import { MaterialLibrary } from '../src/materials/MaterialLibrary';
import { BuildingManager } from '../src/buildings/BuildingManager';
import { createCustomMapCityData } from '../src/world/MapCustomGenerator';

function createMockCanvasDom(width = 800, height = 600): HTMLElement {
  return {
    addEventListener: () => {},
    removeEventListener: () => {},
    getBoundingClientRect: () => ({ left: 0, top: 0, width, height }),
  } as unknown as HTMLElement;
}

describe('Perbaikan Logika Jalan di Perbukitan & Turunan (Part B)', () => {
  let scene: THREE.Scene;
  let terrain: Terrain;
  let roadManager: RoadManager;

  beforeEach(() => {
    MaterialLibrary.getInstance().reset();
    scene = new THREE.Scene();
    terrain = new Terrain(scene, 400, 100);
    terrain.generateHillsWithHeight(12, 0.3);
    roadManager = new RoadManager(scene);
    roadManager.terrain = terrain;
  });

  it('Menempatkan jalan lurus & lengkung di perbukitan membentuk grading halus, tanpa terrain menusuk aspal, dan talud memakai material terpisah', () => {
    // 1. Straight collector running from flat basin (x=20) up onto steep hills (x=150)
    const hillEdge = roadManager.addRoad(
      new THREE.Vector3(20, 0, 0),
      new THREE.Vector3(150, 0, 0),
      'collector'
    );
    expect(hillEdge).not.toBeNull();

    // 2. Curved Bezier road climbing hillside diagonally
    const p0 = new THREE.Vector3(40, 0, -40);
    const p1 = new THREE.Vector3(85, 0, -60);
    const p2 = new THREE.Vector3(120, 0, -25);
    const p3 = new THREE.Vector3(145, 0, 45);
    const curvedHillEdge = roadManager.addRoad(p0, p3, 'local', [p0, p1, p2, p3]);
    expect(curvedHillEdge).not.toBeNull();

    // Verify carriageway vertices maintain >= 0.15m clearance above recessed terrain bed and stay level laterally
    let checkedRoadMeshes = 0;
    roadManager.masterGroup.traverse((obj) => {
      if ((obj as THREE.Mesh).isMesh && obj.name === 'RoadMesh') {
        checkedRoadMeshes++;
        const pos = (obj as THREE.Mesh).geometry.attributes.position;
        for (let i = 0; i < pos.count; i++) {
          const vx = pos.getX(i);
          const vy = pos.getY(i);
          const vz = pos.getZ(i);
          const groundY = terrain.getHeightAt(vx, vz);
          expect(vy).toBeGreaterThanOrEqual(groundY + 0.15);
        }

        // Cross-section left/right vertex pair stays level laterally and subgrade delta stays bounded
        for (let i = 0; i + 1 < pos.count; i += 2) {
          const lx = pos.getX(i);
          const ly = pos.getY(i);
          const lz = pos.getZ(i);
          const rx = pos.getX(i + 1);
          const ry = pos.getY(i + 1);
          const rz = pos.getZ(i + 1);
          expect(Math.abs(ly - ry)).toBeLessThan(0.001);
          const midX = (lx + rx) * 0.5;
          const midY = (ly + ry) * 0.5;
          const midZ = (lz + rz) * 0.5;
          expect(midY).toBeGreaterThanOrEqual(terrain.getHeightAt(midX, midZ) + 0.15);
          const designL = terrain.getDesignSurfaceHeightAt(lx, lz);
          const designR = terrain.getDesignSurfaceHeightAt(rx, rz);
          expect(ly).toBeGreaterThanOrEqual(Math.max(designL, designR) + 0.10 - 0.01);
          expect(Math.abs(designL - designR)).toBeLessThan(1.0);
          const tL = terrain.getHeightAt(lx, lz);
          const tR = terrain.getHeightAt(rx, rz);
          expect(Math.abs(tL - tR)).toBeLessThan(1.0);
        }
      }
    });
    expect(checkedRoadMeshes).toBeGreaterThanOrEqual(2);

    // Embankment skirts exist with separate material distinct from curb & sidewalk materials
    const skirts: THREE.Mesh[] = [];
    const nonSkirtConcretes: THREE.Material[] = [];
    roadManager.masterGroup.traverse((obj) => {
      if ((obj as THREE.Mesh).isMesh) {
        const m = obj as THREE.Mesh;
        if (m.name === 'RoadEmbankmentSkirt_Left' || m.name === 'RoadEmbankmentSkirt_Right') {
          skirts.push(m);
        } else if (m.geometry && !m.name) {
          const mat = m.material as THREE.MeshStandardMaterial;
          if (mat && mat.color) nonSkirtConcretes.push(mat);
        }
      }
    });
    expect(skirts.length).toBeGreaterThanOrEqual(4);
    const skirtMat = skirts[0].material as THREE.MeshStandardMaterial;
    expect(skirtMat.color.getHex()).toBe(0x64748b);
    expect(skirtMat).not.toBe((RoadGeometryBuilder as any).curbMaterial);
    expect(skirtMat).not.toBe((RoadGeometryBuilder as any).sidewalkMaterial);
  });

  it('Persimpangan di puncak bukit bersubdivisi radial bintang, tikungan tajam 2-sisi halus tanpa takik, dan segmen kolinear tidak membuat simpul persimpangan', () => {
    // 1. Cross a straight hilltop road with a curved Bezier road -> creates 4-way hilltop junction
    roadManager.addRoad(
      new THREE.Vector3(85, 0, 0),
      new THREE.Vector3(165, 0, 0),
      'collector'
    );
    const cp0 = new THREE.Vector3(125, 0, -45);
    const cp1 = new THREE.Vector3(115, 0, -15);
    const cp2 = new THREE.Vector3(135, 0, 15);
    const cp3 = new THREE.Vector3(125, 0, 45);
    roadManager.addRoad(cp0, cp3, 'local', [cp0, cp1, cp2, cp3]);

    // Locate the 4-way hilltop junction node
    const fourWayNodes = Array.from(roadManager.graph.nodes.values()).filter(
      (n) => n.connectedEdgeIds.length >= 4
    );
    expect(fourWayNodes.length).toBe(1);
    const jNode = fourWayNodes[0];

    const jMesh = roadManager.masterGroup.getObjectByName(`Intersection_${jNode.id}`) as THREE.Mesh;
    expect(jMesh).toBeDefined();

    // Star-subdivided mesh has center hub + mid-ring + outer ring vertices (1 + 2 * nRing)
    const pos = jMesh.geometry.attributes.position;
    expect(pos.count).toBeGreaterThan(1 + 2 * 10);
    expect((pos.count - 1) % 2).toBe(0);

    // Every intersection vertex shares synced junction asphalt elevation (>= max ground + 0.10m and >= recessed bed + 0.15m)
    const syncedJunctionY = IntersectionBuilder.getJunctionAsphaltY(jNode, roadManager.graph, terrain);
    for (let i = 0; i < pos.count; i++) {
      const vx = pos.getX(i);
      const vy = pos.getY(i);
      const vz = pos.getZ(i);
      expect(vy).toBeCloseTo(syncedJunctionY, 2);
      expect(vy).toBeGreaterThanOrEqual(terrain.getHeightAt(vx, vz) + 0.15);
      expect(vy).toBeGreaterThanOrEqual(terrain.getDesignSurfaceHeightAt(vx, vz) + 0.10 - 0.01);
    }

    // Hilltop junction includes embankment skirt + zebra crosswalk
    expect(jMesh.getObjectByName(`IntersectionSkirt_${jNode.id}`)).toBeDefined();
    expect(jMesh.getObjectByName(`ZebraCrosswalk_${jNode.id}`)).toBeDefined();

    // 2. Two-edge 90-degree bend builds smooth corner cap (no zebra crosswalk)
    const bendGraph = new RoadGraph();
    const nA = bendGraph.getOrCreateNode(new THREE.Vector3(100, 0, 100));
    const nCorner = bendGraph.getOrCreateNode(new THREE.Vector3(130, 0, 100));
    const nB = bendGraph.getOrCreateNode(new THREE.Vector3(130, 0, 130));
    bendGraph.addEdge(nA.id, nCorner.id, 'collector');
    bendGraph.addEdge(nCorner.id, nB.id, 'collector');
    expect(bendGraph.isJunctionNode(nCorner.id)).toBe(true);
    const bendMesh = IntersectionBuilder.buildIntersectionMesh(nCorner, bendGraph, terrain);
    expect(bendMesh).not.toBeNull();
    // 2-edge bend has 1 inner arc (2 fillet points + p1/p2) and 1 outer reflex arc (3 arc points + p1/p2) -> nRing = 9
    expect(bendMesh!.geometry.attributes.position.count).toBe(1 + 2 * 9);
    expect(bendMesh!.getObjectByName(`ZebraCrosswalk_${nCorner.id}`)).toBeUndefined();

    // 3. Smooth collinear 2-edge continuation is NOT treated as a junction
    const straightGraph = new RoadGraph();
    const s0 = straightGraph.getOrCreateNode(new THREE.Vector3(0, 0, 0));
    const sMid = straightGraph.getOrCreateNode(new THREE.Vector3(30, 0, 0));
    const s1 = straightGraph.getOrCreateNode(new THREE.Vector3(60, 0, 0));
    straightGraph.addEdge(s0.id, sMid.id, 'collector');
    straightGraph.addEdge(sMid.id, s1.id, 'collector');
    expect(straightGraph.isJunctionNode(sMid.id)).toBe(false);
    expect(IntersectionBuilder.buildIntersectionMesh(sMid, straightGraph, terrain)).toBeNull();
  });

  it('RoadPropPlacer menempelkan tiang lampu/pohon/kursi mengikuti kontur tanah bukit + curbHeight secara akurat', () => {
    roadManager.addRoad(
      new THREE.Vector3(30, 0, 0),
      new THREE.Vector3(150, 0, 0),
      'collector'
    );

    const matrix = new THREE.Matrix4();
    const pos = new THREE.Vector3();
    let instancedChecked = 0;

    roadManager.masterGroup.traverse((obj) => {
      if ((obj as THREE.InstancedMesh).isInstancedMesh) {
        const inst = obj as THREE.InstancedMesh;
        for (let i = 0; i < inst.count; i++) {
          inst.getMatrixAt(i, matrix);
          pos.setFromMatrixPosition(matrix);
          const expectedDesignGround = terrain.getDesignSurfaceHeightAt(pos.x, pos.z);
          const recessedGround = terrain.getHeightAt(pos.x, pos.z);
          // Sidewalk props sit atop asphalt (+0.10m) + curbStep (+0.10m) = design ground + ~0.20m (up to cross-slope max clamp)
          expect(pos.y).toBeGreaterThanOrEqual(expectedDesignGround + 0.18);
          expect(pos.y).toBeLessThanOrEqual(expectedDesignGround + 0.65);
          expect(pos.y).toBeGreaterThanOrEqual(recessedGround + 0.15);
          instancedChecked++;
        }
      }
    });

    expect(instancedChecked).toBeGreaterThan(4);
  });

  it('RaycastManager & RoadTool mengikuti elevasi perbukitan pada kursor, ghost preview, garis panduan, dan continuation snap', () => {
    const hillX = 140;
    const hillZ = 0;
    const expectedHillY = terrain.getHeightAt(hillX, hillZ);
    expect(expectedHillY).toBeGreaterThan(2.5);

    const camera = new THREE.PerspectiveCamera(60, 4 / 3, 0.1, 2000);
    camera.position.set(hillX, expectedHillY + 40, 35);
    camera.lookAt(hillX, expectedHillY, hillZ);
    camera.updateMatrixWorld(true);

    const grid = new GridSystem(scene);
    const raycastMgr = new RaycastManager(createMockCanvasDom(800, 600), camera, grid, scene);
    raycastMgr.setTerrain(terrain);

    // Raycast through screen center directly onto the hill slope
    raycastMgr.updateMousePosition(400, 300);
    expect(raycastMgr.isHoveringGround).toBe(true);
    expect(raycastMgr.groundPoint.y).toBeGreaterThan(2.0);
    expect(raycastMgr.groundPoint.y).toBeCloseTo(
      terrain.getHeightAt(raycastMgr.groundPoint.x, raycastMgr.groundPoint.z),
      1
    );
    expect(raycastMgr.snappedPoint.y).toBe(0);
    expect(raycastMgr.cursorMarker.position.y).toBeCloseTo(
      terrain.getHeightAt(raycastMgr.snappedPoint.x, raycastMgr.snappedPoint.z) + 0.08,
      2
    );

    // Place a hill road so dead-end snap markers & continuation guide lines exist on the hillside
    roadManager.addRoad(
      new THREE.Vector3(60, 0, 0),
      new THREE.Vector3(120, 0, 0),
      'collector'
    );

    const roadTool = new RoadTool(roadManager, raycastMgr, scene);
    roadTool.setVisible(true);

    // Continuation guide line on dead-end at hill follows terrain elevation instead of flattening to y = 0
    const hillDeadEnd = Array.from(roadManager.graph.nodes.values()).find(
      (n) => Math.abs(n.position.x - 120) < 1.0
    )!;
    expect(hillDeadEnd).toBeDefined();
    const deadEndMarker = roadTool.snapMarkersGroup.getObjectByName(`DeadEndSnap_${hillDeadEnd.id}`)!;
    expect(deadEndMarker).toBeDefined();
    expect(deadEndMarker.position.y).toBeCloseTo(terrain.getHeightAt(120, 0) + 0.16, 2);

    const contLine = deadEndMarker.getObjectByName('ContinuationGuideLine') as THREE.Line;
    expect(contLine).toBeDefined();
    const contPos = contLine.geometry.attributes.position;
    deadEndMarker.updateMatrixWorld(true);
    for (let i = 0; i < contPos.count; i++) {
      const worldPt = new THREE.Vector3()
        .fromBufferAttribute(contPos, i)
        .applyMatrix4(deadEndMarker.matrixWorld);
      const localH = terrain.getHeightAt(worldPt.x, worldPt.z);
      expect(worldPt.y).toBeGreaterThanOrEqual(localH + 0.05);
    }

    // Start drawing from flat basin (40, 0, 0) to hillside cursor (140, 0, 0) and check preview ribbon
    roadTool.handleClick(new THREE.Vector3(40, 0, 0));
    raycastMgr.snappedPoint.set(140, 0, 0);
    roadTool.update();

    const ghostMesh = scene.getObjectByName('RoadGhostPreview') as THREE.Mesh;
    expect(ghostMesh.visible).toBe(true);
    const ghostPos = ghostMesh.geometry.attributes.position;
    let maxPreviewY = -Infinity;
    for (let i = 0; i < ghostPos.count; i++) {
      const gx = ghostPos.getX(i);
      const gy = ghostPos.getY(i);
      const gz = ghostPos.getZ(i);
      maxPreviewY = Math.max(maxPreviewY, gy);
      expect(gy).toBeGreaterThanOrEqual(terrain.getHeightAt(gx, gz) + 0.10);
    }
    expect(maxPreviewY).toBeGreaterThan(2.5);

    const guides = scene.getObjectByName('RoadGhostGuides') as THREE.Group;
    expect(guides.visible).toBe(true);
    for (const child of guides.children) {
      const line = child as THREE.Line;
      const lp = line.geometry.attributes.position;
      for (let i = 0; i < lp.count; i++) {
        const lx = lp.getX(i);
        const ly = lp.getY(i);
        const lz = lp.getZ(i);
        expect(ly).toBeGreaterThanOrEqual(terrain.getHeightAt(lx, lz) + 0.15);
      }
    }

    roadTool.dispose();
  });

  it('CitySerializer.deserialize menjalankan gradeTerrainForAllRoads sebelum membangun ulang mesh jalan berbukit', () => {
    const saveData: CitySaveData = {
      version: CitySerializer.CURRENT_VERSION,
      cityTitle: 'Kota Bukit Uji',
      timestamp: Date.now(),
      environment: { timeOfDay: 11.0, dayOfYear: 172, weather: 'clear' },
      roads: {
        nodes: [
          { id: 'n_low', x: 50, y: 0, z: 0, connectedEdgeIds: ['e_climb'] },
          { id: 'n_high', x: 150, y: 0, z: 0, connectedEdgeIds: ['e_climb'] },
        ],
        edges: [
          {
            id: 'e_climb',
            startNodeId: 'n_low',
            endNodeId: 'n_high',
            type: 'collector',
            controlPoints: [
              [50, 0, 0],
              [150, 0, 0],
            ],
            length: 100,
          },
        ],
      },
      buildings: [],
      customBuildings: [],
      lots: [],
      landscape: [],
      displaySettings: {},
    };

    const callOrder: string[] = [];
    const origGrade = roadManager.gradeTerrainForAllRoads.bind(roadManager);
    const origRebuild = roadManager.rebuildEdgeMesh.bind(roadManager);
    roadManager.gradeTerrainForAllRoads = () => {
      callOrder.push('gradeTerrainForAllRoads');
      origGrade();
    };
    roadManager.rebuildEdgeMesh = (id: string) => {
      callOrder.push(`rebuildEdgeMesh:${id}`);
      origRebuild(id);
    };

    const mockEngine = {
      scene,
      terrain,
      roadManager,
      buildingManager: { buildings: new Map(), removeBuilding: () => {}, addBuilding: () => {} },
      lotManager: { lots: new Map(), removeLot: () => {}, rebuildLotMesh: () => {}, evaluateAllLots: () => {} },
      landscapeManager: { items: new Map(), removeItem: () => {}, addItem: () => {} },
      lightingSystem: { setTime: () => {}, setDayOfYear: () => {}, setWeather: () => {} },
      customBuildingManager: { removeCustomBuilding: () => {} },
      commandHistory: { clear: () => {} },
      setTimeOfDay: () => {},
      setWeather: () => {},
    } as any;

    const result = CitySerializer.deserialize(mockEngine, saveData);
    expect(result.success).toBe(true);
    expect(callOrder[0]).toBe('gradeTerrainForAllRoads');
    expect(callOrder).toContain('rebuildEdgeMesh:e_climb');

    // Reloaded road mesh sits strictly above graded terrain without poke-through
    const rebuiltRoad = roadManager.masterGroup.getObjectByName('RoadMesh') as THREE.Mesh;
    expect(rebuiltRoad).toBeDefined();
    const pos = rebuiltRoad.geometry.attributes.position;
    for (let i = 0; i < pos.count; i++) {
      const vx = pos.getX(i);
      const vy = pos.getY(i);
      const vz = pos.getZ(i);
      expect(vy).toBeGreaterThanOrEqual(terrain.getHeightAt(vx, vz) + 0.05);
    }
  });

  it('Membentuk subgrade trench -0.22m & 5-point clamping sehingga roadY - terrainY >= 0.15m di puncak dan lereng bukit (centerline + tepi)', () => {
    terrain.resetFlat();
    terrain.generateHillsWithHeight(12, 0.35);

    const ridgeEdge = roadManager.addRoad(
      new THREE.Vector3(-80, 0, -25),
      new THREE.Vector3(80, 0, 25),
      'arterial'
    );
    expect(ridgeEdge).not.toBeNull();

    const roadMesh = roadManager.masterGroup.getObjectByName('RoadMesh') as THREE.Mesh;
    expect(roadMesh).toBeDefined();
    const pos = roadMesh.geometry.attributes.position;

    let pairsChecked = 0;
    for (let i = 0; i + 1 < pos.count; i += 2) {
      const lx = pos.getX(i);
      const ly = pos.getY(i);
      const lz = pos.getZ(i);
      const rx = pos.getX(i + 1);
      const ry = pos.getY(i + 1);
      const rz = pos.getZ(i + 1);
      const cx = (lx + rx) * 0.5;
      const cz = (lz + rz) * 0.5;
      const cy = (ly + ry) * 0.5;

      expect(ly - terrain.getHeightAt(lx, lz)).toBeGreaterThanOrEqual(0.15);
      expect(ry - terrain.getHeightAt(rx, rz)).toBeGreaterThanOrEqual(0.15);
      expect(cy - terrain.getHeightAt(cx, cz)).toBeGreaterThanOrEqual(0.15);
      pairsChecked++;
    }
    expect(pairsChecked).toBeGreaterThan(20);
  });

  it('Repro Malioboro Perbukitan di koordinat (3.4, -80.6): raycast permukaan segitiga aspal mulus di atas terrain & 0 blok rumput menabrak jalan/pelataran', () => {
    terrain.resetFlat();
    terrain.generateHillsWithHeight(12);

    const buildingManager = new BuildingManager(scene);
    buildingManager.terrain = terrain;
    buildingManager.setDependencies(roadManager, undefined);

    const saveData = createCustomMapCityData({
      cityName: 'Bukit Malioboro QA',
      layoutTemplate: 'malioboro_corridor',
      topography: 'hills',
      hillHeight: 12,
      startTime: 8.5,
    })!;
    expect(saveData).not.toBeNull();

    const mockEngine = {
      scene,
      terrain,
      roadManager,
      buildingManager,
      lotManager: { lots: new Map(), removeLot: () => {}, rebuildLotMesh: () => {}, evaluateAllLots: () => {} },
      landscapeManager: { items: new Map(), removeItem: () => {}, addItem: () => {} },
      lightingSystem: { setTime: () => {}, setDayOfYear: () => {}, setWeather: () => {} },
      customBuildingManager: { removeCustomBuilding: () => {} },
      commandHistory: { clear: () => {} },
      setTimeOfDay: () => {},
      setWeather: () => {},
    } as any;

    const result = CitySerializer.deserialize(mockEngine, saveData);
    expect(result.success).toBe(true);

    scene.updateMatrixWorld(true);
    terrain.mesh.updateMatrixWorld(true);
    roadManager.masterGroup.updateMatrixWorld(true);
    buildingManager.masterGroup.updateMatrixWorld(true);

    const asphaltMeshes: THREE.Object3D[] = [];
    roadManager.masterGroup.traverse((obj) => {
      if ((obj as THREE.Mesh).isMesh && (obj.name === 'RoadMesh' || obj.name.startsWith('Intersection_'))) {
        asphaltMeshes.push(obj);
      }
    });
    expect(asphaltMeshes.length).toBeGreaterThan(0);

    // Downward raycast over the exact bug corridor around (3.4, -80.6) and across the Malioboro hillside
    const raycaster = new THREE.Raycaster();
    const down = new THREE.Vector3(0, -1, 0);
    const probeCoords: Array<[number, number]> = [[3.4, -80.6], [-3.4, -80.6], [5.5, -80.6], [3.4, -60.0], [3.4, -120.0]];
    for (let z = -170; z <= 165; z += 4) {
      for (const x of [-5.0, -2.8, 2.8, 5.0]) {
        probeCoords.push([x, z]);
      }
    }

    let asphaltHitCount = 0;
    for (const [px, pz] of probeCoords) {
      raycaster.set(new THREE.Vector3(px, 200, pz), down);
      const roadHits = raycaster.intersectObjects(asphaltMeshes, false);
      if (roadHits.length === 0) continue;
      const roadTopY = roadHits[0].point.y;
      const terrainHits = raycaster.intersectObject(terrain.mesh, false);
      if (terrainHits.length > 0) {
        const terrainTopY = terrainHits[0].point.y;
        expect(roadTopY - terrainTopY, `Terrain triangle poked asphalt at (${px}, ${pz})`).toBeGreaterThanOrEqual(0.14);
      }
      asphaltHitCount++;
    }
    expect(asphaltHitCount).toBeGreaterThan(50);

    // Zero grassMat meshes from building lot contexts overlap any road carriageway (|x| < 10m along Malioboro corridor)
    const grassMat = MaterialLibrary.getInstance().getMaterial('grass');
    const grassBox = new THREE.Box3();
    let intrudingBuildingGrassCount = 0;
    buildingManager.masterGroup.traverse((obj) => {
      if ((obj as THREE.Mesh).isMesh && (obj as THREE.Mesh).material === grassMat) {
        grassBox.setFromObject(obj);
        if (grassBox.min.x < 10.0 && grassBox.max.x > -10.0) {
          intrudingBuildingGrassCount++;
        }
      }
    });
    expect(intrudingBuildingGrassCount).toBe(0);

    buildingManager.dispose();
  });
});
