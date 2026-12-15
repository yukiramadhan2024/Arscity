import { describe, it, expect, beforeEach } from 'vitest';
import * as THREE from 'three';
import { Terrain } from '../src/world/Terrain';
import { RoadManager } from '../src/roads/RoadManager';
import { RoadGraph } from '../src/roads/RoadGraph';
import { RoadGeometryBuilder } from '../src/roads/RoadGeometryBuilder';
import { CitySerializer } from '../src/io/CitySerializer';
import { FirstPersonController } from '../src/core/engine/FirstPersonController';
import { AmbientPedestrianSystem } from '../src/simulation/AmbientPedestrianSystem';
import { ProceduralPedestrianBuilder } from '../src/simulation/ProceduralPedestrianBuilder';
import { WasmCoreBridge } from '../src/wasm/WasmCoreBridge';
import { LightingSystem } from '../src/core/engine/LightingSystem';
import { createMalioboroMapData } from '../src/world/MalioboroPreset';
import { MaterialLibrary } from '../src/materials/MaterialLibrary';

function createMockDom() {
  return {
    requestPointerLock: () => {},
    addEventListener: () => {},
    removeEventListener: () => {},
    getBoundingClientRect: () => ({ left: 0, top: 0, width: 800, height: 600 }),
  } as any;
}

describe('Comprehensive Visual & Root-Cause Fixes (Bridges, Road UVs, FP Rescue, NPC Skin/Feet, Shadow Fill, Pergola)', () => {
  let scene: THREE.Scene;
  let terrain: Terrain;

  beforeEach(() => {
    MaterialLibrary.getInstance().reset();
    scene = new THREE.Scene();
    terrain = new Terrain(scene, 400, 128);
  });

  it('1. All procedural road, curb, skirt, intersection & bridge meshes include valid uv attributes (no black normalMap collapse)', () => {
    const pos = terrain.mesh.geometry.attributes.position;
    for (let i = 0; i < pos.count; i++) {
      const vx = pos.getX(i);
      if (Math.abs(vx) < 12) pos.setY(i, -1.6); // real river channel at x=0
    }
    pos.needsUpdate = true;

    const roadMgr = new RoadManager(scene);
    roadMgr.terrain = terrain;
    const e1 = roadMgr.addRoad(new THREE.Vector3(-45, 0, 0), new THREE.Vector3(45, 0, 0), 'arterial');
    const e2 = roadMgr.addRoad(new THREE.Vector3(35, 0, 0), new THREE.Vector3(35, 0, 45), 'collector');
    const eDead = roadMgr.addRoad(new THREE.Vector3(-45, 0, 0), new THREE.Vector3(-45, 0, -45), 'local');
    expect(e1).not.toBeNull();
    expect(e2).not.toBeNull();
    expect(eDead).not.toBeNull();

    const inspectedMeshes: string[] = [];
    roadMgr.masterGroup.traverse((obj) => {
      if ((obj as THREE.Mesh).isMesh) {
        const m = obj as THREE.Mesh;
        const p = m.geometry.attributes.position;
        if (!p || p.count === 0) return;
        const name = m.name || 'UnnamedRoadChild';
        // Every road/curb/bridge/skirt/culdesac geometry must carry valid UVs
        if (
          name.startsWith('Road') ||
          name.startsWith('Bridge') ||
          name.startsWith('Intersection') ||
          name.startsWith('CulDeSac') ||
          name.startsWith('Boulevard') ||
          m.material === (RoadGeometryBuilder as any).curbMaterial
        ) {
          if (
            name.startsWith('RoadSurfaceLabel') ||
            name.startsWith('CulDeSacIslandTree') ||
            name.includes('Marking')
          ) {
            return;
          }
          inspectedMeshes.push(name);
          const uv = m.geometry.attributes.uv;
          expect(uv, `${name} missing uv attribute`).toBeDefined();
          expect(uv.count).toBe(p.count);
        }
      }
    });
    expect(inspectedMeshes.length).toBeGreaterThan(5);
  });

  it('2. Genuine bridges build open architectural railings trimmed cleanly away from intersections/crosswalks', () => {
    const pos = terrain.mesh.geometry.attributes.position;
    for (let i = 0; i < pos.count; i++) {
      const vx = pos.getX(i);
      if (Math.abs(vx) < 10) pos.setY(i, -1.8);
    }
    pos.needsUpdate = true;

    const graph = new RoadGraph();
    const wNode = graph.getOrCreateNode(new THREE.Vector3(-45, 0, 0));
    const eNode = graph.getOrCreateNode(new THREE.Vector3(45, 0, 0));
    const nNode = graph.getOrCreateNode(new THREE.Vector3(45, 0, -40));
    const sNode = graph.getOrCreateNode(new THREE.Vector3(45, 0, 40));
    const mainEdge = graph.addEdge(wNode.id, eNode.id, 'arterial')!;
    graph.addEdge(eNode.id, nNode.id, 'arterial');
    graph.addEdge(eNode.id, sNode.id, 'arterial');

    const group = RoadGeometryBuilder.buildRoadMeshGroup(mainEdge, graph, terrain);
    expect(mainEdge.isBridge).toBe(true);

    const leftRail = group.getObjectByName('BridgeParapetRailing_Left') as THREE.Mesh;
    const rightRail = group.getObjectByName('BridgeParapetRailing_Right') as THREE.Mesh;
    expect(leftRail).toBeDefined();
    expect(rightRail).toBeDefined();

    // Open architectural railing: low concrete safety curb (<= 0.35m) + navy metal rail/posts child
    const kerbBox = new THREE.Box3().setFromObject(new THREE.Mesh(leftRail.geometry));
    expect(kerbBox.max.y - kerbBox.min.y).toBeLessThanOrEqual(0.35);

    const metalRail = leftRail.getObjectByName('BridgeParapetRailingMetal_Left') as THREE.Mesh;
    expect(metalRail).toBeDefined();
    expect(metalRail.geometry.attributes.uv).toBeDefined();

    // Railing must NOT extend into the 3-way junction at x = +45 (junction halfWidth >= 9m -> max X <= 45)
    const fullRailBox = new THREE.Box3().setFromObject(leftRail);
    expect(fullRailBox.max.x).toBeLessThan(40.0);
  });

  it('3. CitySerializer roundtrip & legacy auto-heal produce ZERO false bridges on flat Malioboro roads and keep road trenches above water (-0.45m)', () => {
    const roadMgr = new RoadManager(scene);
    roadMgr.terrain = terrain;

    const n1 = roadMgr.graph.getOrCreateNode(new THREE.Vector3(0, 0, -60));
    const n2 = roadMgr.graph.getOrCreateNode(new THREE.Vector3(0, 0, 0));
    const n3 = roadMgr.graph.getOrCreateNode(new THREE.Vector3(0, 0, 60));
    const nw = roadMgr.graph.getOrCreateNode(new THREE.Vector3(-45, 0, 0));
    const e1 = roadMgr.graph.addEdge(n1.id, n2.id, 'arterial')!;
    const e2 = roadMgr.graph.addEdge(n2.id, n3.id, 'arterial')!;
    const ew = roadMgr.graph.addEdge(n2.id, nw.id, 'collector')!;
    roadMgr.rebuildAll();

    // Verify recessed trench never drops into water plane (-0.45m)
    const pos = terrain.mesh.geometry.attributes.position;
    let minTerrainY = Infinity;
    for (let i = 0; i < pos.count; i++) minTerrainY = Math.min(minTerrainY, pos.getY(i));
    expect(minTerrainY).toBeGreaterThan(-0.35);
    expect(e1.isBridge).toBe(false);
    expect(e2.isBridge).toBe(false);
    expect(ew.isBridge).toBe(false);

    const mockEngine = {
      scene,
      terrain,
      roadManager: roadMgr,
      buildingManager: { buildings: new Map(), removeBuilding: () => {}, addBuilding: () => {}, updateAllEntranceWalkways: () => {} },
      lotManager: { lots: new Map(), removeLot: () => {}, rebuildLotMesh: () => {}, evaluateAllLots: () => {}, reconstructLot: () => {} },
      landscapeManager: { items: new Map(), removeItem: () => {}, addItem: () => {} },
      customBuildingManager: { getAllCustomBuildings: () => [], clearAll: () => {}, addCustomBuilding: () => {} },
      lightingSystem: { currentHour: 11.5, currentDayOfYear: 172 },
      weatherSystem: { currentWeather: 'sunny' },
      setTimeOfDay: () => {},
      setWeather: () => {},
    } as any;

    // Fresh serialize -> deserialize keeps zero false bridges
    const saved = CitySerializer.serialize(mockEngine, 'Malioboro Clean');
    terrain.resetFlat();
    const res = CitySerializer.deserialize(mockEngine, saved);
    expect(res.success).toBe(true);
    for (const edge of roadMgr.graph.edges.values()) {
      expect(edge.isBridge).toBe(false);
    }

    // Legacy corrupted save simulation: inject -0.36m trenches under roads in saved heights
    const legacyCorrupted = JSON.parse(JSON.stringify(saved));
    const allIndices: number[] = [];
    const allHeights: number[] = [];
    for (let i = 0; i < pos.count; i++) {
      const vx = pos.getX(i);
      const vz = pos.getZ(i);
      allIndices.push(i);
      const inCorridor = (Math.abs(vx) < 11 && vz >= -60 && vz <= 60) || (Math.abs(vz) < 9 && vx >= -45 && vx <= 0);
      allHeights.push(inCorridor ? -0.36 : 0);
    }
    legacyCorrupted.terrain = {
      size: terrain.size,
      segments: terrain.segments,
      geographicPreset: 'mainland',
      indices: allIndices,
      heights: allHeights,
    };
    const healedRes = CitySerializer.deserialize(mockEngine, legacyCorrupted);
    expect(healedRes.success).toBe(true);
    for (const edge of roadMgr.graph.edges.values()) {
      expect(edge.isBridge).toBe(false);
    }
    expect(terrain.getDesignSurfaceHeightAt(0, 0)).toBeGreaterThanOrEqual(-0.05);
  });

  it('4. FirstPersonController auto-rescues from -1.54m under-deck traps and blocks stepping into deep unbridged water', () => {
    const pos = terrain.mesh.geometry.attributes.position;
    for (let i = 0; i < pos.count; i++) {
      const vx = pos.getX(i);
      if (Math.abs(vx) < 12) pos.setY(i, -1.6); // deep river along x in (-12, 12)
    }
    pos.needsUpdate = true;

    const roadMgr = new RoadManager(scene);
    roadMgr.terrain = terrain;
    roadMgr.addRoad(new THREE.Vector3(-45, 0, 0), new THREE.Vector3(45, 0, 0), 'arterial');

    const camera = new THREE.PerspectiveCamera();
    const fp = new FirstPersonController(camera, createMockDom());
    const mockEngine = {
      roadManager: roadMgr,
      terrain,
      buildingManager: { buildings: new Map(), masterGroup: new THREE.Group() },
    } as any;
    fp.setEngine(mockEngine);

    // 4a. Trap player underneath the bridge deck at (0, -1.54, 0) -> calculateGroundHeight rescues to top deck (> 0.20m)
    fp.position.set(0, -1.54 + fp.eyeHeight, 0);
    const rescuedGroundY = (fp as any).calculateGroundHeight(0, 0, false);
    expect(rescuedGroundY).toBeGreaterThan(0.20);

    // 4b. Walking on bridge at (0, 0) is allowed (NOT unbridged deep water), while stepping off into open river (0, 25) is blocked
    expect(fp.isDeepUnbridgedWater(0, 0)).toBe(false);
    expect(fp.isDeepUnbridgedWater(0, 25)).toBe(true);
  });

  it('5. AmbientPedestrianSystem replaces #include <color_vertex> (skin stays untinted), places feet flush on sidewalk (~0.20m) in TS & WASM, and lifts daytime shadow bounce', async () => {
    const roadMgr = new RoadManager(scene);
    roadMgr.terrain = terrain;
    roadMgr.addRoad(new THREE.Vector3(-50, 0, 0), new THREE.Vector3(50, 0, 0), 'arterial');
    roadMgr.rebuildAll();

    const peds = new AmbientPedestrianSystem(scene, roadMgr.graph, null, terrain, 60);
    expect((peds.npcMaterial as any).customProgramCacheKey()).toBe('arscity_npc_tint_mask_v5_5');
    expect(peds.npcMaterial.onBeforeCompile.toString()).toContain('#include <color_vertex>');

    // Flat Y=0 arterial sidewalk surface sits at 0.24m (road 0.10m + curbStep 0.14m, not floating at 0.48m!)
    expect(peds.agents.length).toBeGreaterThan(0);
    for (const a of peds.agents) {
      expect(a.position.y).toBeCloseTo(0.24, 2);
    }

    // Also verify WASM C++20 PedestrianKernel parity
    await WasmCoreBridge.init();
    const core = WasmCoreBridge.createInstanceSync()!;
    expect(core).not.toBeNull();
    peds.attachWasmCore(core);
    peds.update(0.016);
    expect(peds.isUsingWasm()).toBe(true);
    const agentCount = core.exports.pedestrian_agent_count();
    expect(agentCount).toBeGreaterThan(0);
    const py = core.f32View(core.exports.pedestrian_pos_y_ptr(), agentCount);
    for (let i = 0; i < agentCount; i++) {
      expect(py[i]).toBeCloseTo(0.24, 2);
    }

    // Pedestrian torso height invariant still matches 1.60m-1.80m human scale & no waist gap
    const geos = ProceduralPedestrianBuilder.getArticulatedGeometries();
    expect(geos.torsoHeadGeo.boundingBox).toBeDefined();
    const totalHumanH = geos.torsoHeadGeo.boundingBox!.max.y + ProceduralPedestrianBuilder.HIP_HEIGHT_M;
    expect(totalHumanH).toBeGreaterThanOrEqual(1.62);
    expect(totalHumanH).toBeLessThanOrEqual(1.78);

    // Midday ground shadow fill is softened (Linear-sRGB luminance well above old crushed 0x383e30)
    const lighting = new LightingSystem(scene);
    lighting.setTime(12.0);
    expect(lighting.hemiLight.groundColor.r).toBeGreaterThan(0.12);
    expect(lighting.ambientLight.color.r).toBeGreaterThan(0.18);
  });

  it('6. MalioboroPreset bougainvillea pergola clears Tropical Cafe KOPI & RASA glass walls cleanly', () => {
    const malioboro = createMalioboroMapData(terrain);
    const cafe = malioboro.buildings.find((b) => b.id === 'bld_cafe_kopi_rasa')!;
    const pergola = (malioboro.landscape || []).find((l) => l.id === 'land_arch_cafe')!;
    expect(cafe).toBeDefined();
    expect(pergola).toBeDefined();

    // Cafe rotated PI/2 has X span along its length=18 -> [-35 - 9, -35 + 9] = [-44, -26]
    const cafeFrontX = cafe.position[0] + cafe.length * 0.5; // -26
    const pergolaBackX = pergola.position[0] - (pergola.width || 3.0) * 0.5;
    expect(pergolaBackX).toBeGreaterThan(cafeFrontX + 0.5);
  });
});
