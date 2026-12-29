import { describe, it, expect } from 'vitest';
import * as THREE from 'three';
import fs from 'node:fs';
import path from 'node:path';
import { RoadManager } from '../src/roads/RoadManager';
import { RoadGeometryBuilder } from '../src/roads/RoadGeometryBuilder';
import { IntersectionBuilder } from '../src/roads/IntersectionBuilder';
import { RoadTool } from '../src/tools/RoadTool';
import { AmbientTrafficSystem } from '../src/simulation/AmbientTrafficSystem';
import { AmbientCyclistSystem } from '../src/simulation/AmbientCyclistSystem';
import {
  TrafficSignalSystem,
  isEligibleApillIntersection,
} from '../src/simulation/TrafficSignalSystem';
import { CitySerializer } from '../src/io/CitySerializer';
import { ToggleRoundaboutCommand } from '../src/core/commands/CityCommands';

function createMockEngineForSerializer(roadManager: RoadManager) {
  return {
    roadManager,
    buildingManager: {
      buildings: new Map(),
      removeBuilding: () => {},
      addBuilding: () => {},
    },
    lotManager: {
      lots: new Map(),
      removeLot: () => {},
      rebuildLotMesh: () => {},
      evaluateAllLots: () => {},
    },
    landscapeManager: {
      items: new Map(),
      removeItem: () => {},
      addItem: () => {},
    },
    lightingSystem: {
      currentHour: 11.5,
      currentDayOfYear: 172,
      setTime: () => {},
    },
    weatherSystem: {
      currentWeather: 'sunny' as const,
      setWeather: () => {},
    },
    terrain: {
      size: 400,
      segments: 32,
      getHeightAt: () => 0,
      getDesignSurfaceHeightAt: () => 0,
      resetFlat: () => {},
      restoreElevations: () => {},
    },
    trafficSignalSystem: undefined as TrafficSignalSystem | undefined,
    ambientTrafficSystem: undefined as AmbientTrafficSystem | undefined,
    setTimeOfDay: () => {},
    setWeather: () => {},
    onSelectionChanged: () => {},
  } as any;
}

describe('Arscity v8.5 Gate 1 — Multi-Level Roads (Flyover +6m, 1-Click Roundabout & Active Cyclists)', () => {
  it('1. Builds +6m Flyover with viaduct deck, concrete piers, guardrails, and grade separation over 0m road', () => {
    const scene = new THREE.Scene();
    const roadManager = new RoadManager(scene);

    // Ground road E-W at 0m
    const groundEdge = roadManager.addRoad(
      new THREE.Vector3(-40, 0, 0),
      new THREE.Vector3(40, 0, 0),
      'arterial',
      undefined,
      { skipAnimation: true, elevationOffset: 0 }
    );
    expect(groundEdge).toBeTruthy();
    const groundEdgeCountBefore = roadManager.graph.edges.size;

    // Elevated Flyover N-S at +6m crossing directly over (0, 0)
    const flyoverEdge = roadManager.addRoad(
      new THREE.Vector3(0, 0, -45),
      new THREE.Vector3(0, 0, 45),
      'collector',
      undefined,
      { skipAnimation: true, elevationOffset: 6 }
    );
    expect(flyoverEdge).toBeTruthy();
    expect(flyoverEdge!.isFlyover).toBe(true);
    expect(flyoverEdge!.elevationOffset).toBe(6);

    // Grade separation: Ground road must NOT be split into 2 edges by overhead +6m flyover
    expect(roadManager.graph.edges.size).toBe(groundEdgeCountBefore + 1);

    const flyoverGroup = roadManager.getEdgeGroup(flyoverEdge!.id);
    expect(flyoverGroup).toBeTruthy();
    expect(flyoverGroup!.getObjectByName('FlyoverViaductDeck')).toBeTruthy();
    expect(flyoverGroup!.getObjectByName('FlyoverGuardrail_Left')).toBeTruthy();
    expect(flyoverGroup!.getObjectByName('FlyoverGuardrail_Right')).toBeTruthy();

    let pierCount = 0;
    flyoverGroup!.traverse((obj) => {
      if (obj.name.startsWith('FlyoverPier_')) pierCount++;
    });
    expect(pierCount).toBeGreaterThanOrEqual(2);

    roadManager.dispose();
  });

  it('2. Builds smooth C1 Hermite transition ramp from 0m to +6m and supports RoadTool elevation stepping', () => {
    const scene = new THREE.Scene();
    const roadManager = new RoadManager(scene);
    const mockRaycast = {
      snappedPoint: new THREE.Vector3(),
      groundPoint: new THREE.Vector3(),
      isHoveringGround: true,
    } as any;
    const roadTool = new RoadTool(roadManager, mockRaycast, scene);

    expect(roadTool.elevationOffset).toBe(0);
    expect(roadTool.stepElevation(1)).toBe(6.5);
    expect(roadTool.elevationOffset).toBe(6.5);
    expect(roadTool.stepElevation(1)).toBe(12.5);
    expect(roadTool.elevationOffset).toBe(12.5);
    expect(roadTool.stepElevation(-1)).toBe(6.5);
    expect(roadTool.stepElevation(-1)).toBe(0);
    expect(roadTool.elevationOffset).toBe(0);

    // Draw ramp 0m -> +6m
    const rampEdge = roadManager.addRoad(
      new THREE.Vector3(-40, 0, 0),
      new THREE.Vector3(20, 0, 0),
      'collector',
      undefined,
      { skipAnimation: true, startElevationOffset: 0, endElevationOffset: 6 }
    );
    expect(rampEdge).toBeTruthy();
    expect(rampEdge!.isRamp).toBe(true);
    expect(rampEdge!.isFlyover).toBe(true);

    const yStart = RoadGeometryBuilder.sampleEdgeElevationY(rampEdge!, roadManager.graph, 0);
    const yMid = RoadGeometryBuilder.sampleEdgeElevationY(rampEdge!, roadManager.graph, 0.5);
    const yEnd = RoadGeometryBuilder.sampleEdgeElevationY(rampEdge!, roadManager.graph, 1.0);

    expect(yStart).toBeCloseTo(0.10, 1);
    expect(yMid).toBeGreaterThan(2.8);
    expect(yMid).toBeLessThan(3.5);
    expect(yEnd).toBeCloseTo(6.10, 1);

    // Traffic flows smoothly along the +6m flyover deck without dropping to ground level
    const flyoverContinuation = roadManager.addRoad(
      new THREE.Vector3(20, 0, 0),
      new THREE.Vector3(90, 0, 0),
      'collector',
      undefined,
      { skipAnimation: true, startElevationOffset: 6, endElevationOffset: 6 }
    );
    expect(flyoverContinuation).toBeTruthy();

    const traffic = new AmbientTrafficSystem(scene, roadManager.graph, null, 20);
    traffic.setEnabled(true);
    traffic.rebuildAgents();
    expect(traffic.agents.length).toBeGreaterThan(0);

    for (let step = 0; step < 30; step++) {
      traffic.update(0.05);
    }

    const elevatedAgents = traffic.agents.filter((a) => a.edgeId === flyoverContinuation!.id);
    if (elevatedAgents.length > 0) {
      for (const a of elevatedAgents) {
        expect(a.position.y).toBeGreaterThan(5.5);
      }
    } else {
      // Even if vehicles are on the ramp, verify their elevation tracks the smooth deck
      expect(traffic.agents.some((a) => a.position.y > 0.5)).toBe(true);
    }

    traffic.dispose();
    roadTool.dispose();
    roadManager.dispose();
  });

  it('3. Converts 4-way intersection into landscaped Roundabout, disables APILL red lights, and supports Undo/Redo', () => {
    const scene = new THREE.Scene();
    const roadManager = new RoadManager(scene);

    // Create a 4-way arterial intersection at (0, 0)
    roadManager.addRoad(new THREE.Vector3(-45, 0, 0), new THREE.Vector3(45, 0, 0), 'arterial', undefined, { skipAnimation: true });
    roadManager.addRoad(new THREE.Vector3(0, 0, -45), new THREE.Vector3(0, 0, 45), 'arterial', undefined, { skipAnimation: true });

    const centerNode = roadManager.findNearestRoundaboutCandidate(new THREE.Vector3(0, 0, 0), 5.0);
    expect(centerNode).toBeTruthy();
    expect(centerNode!.connectedEdgeIds.length).toBe(4);
    expect(isEligibleApillIntersection(centerNode!, roadManager.graph)).toBe(true);

    const signalSystem = new TrafficSignalSystem(scene);
    expect(signalSystem.rebuildFromGraph(roadManager.graph, null, roadManager.masterGroup)).toBe(1);
    expect(signalSystem.getJunctionState(centerNode!.id)).toBeTruthy();

    // Convert intersection to Roundabout via undoable ToggleRoundaboutCommand
    const mockEngine = createMockEngineForSerializer(roadManager);
    mockEngine.trafficSignalSystem = signalSystem;
    const cmd = new ToggleRoundaboutCommand(mockEngine, centerNode!.id, true);
    cmd.execute();

    expect(centerNode!.isRoundabout).toBe(true);
    expect(isEligibleApillIntersection(centerNode!, roadManager.graph)).toBe(false);
    expect(signalSystem.junctions.size).toBe(0);

    const rbMesh = roadManager.getIntersectionMesh(centerNode!.id);
    expect(rbMesh).toBeTruthy();
    expect(rbMesh!.name).toBe(`Roundabout_${centerNode!.id}`);
    expect(rbMesh!.userData.isRoundabout).toBe(true);
    expect(rbMesh!.getObjectByName(`RoundaboutCenterIsland_${centerNode!.id}`)).toBeTruthy();
    expect(rbMesh!.getObjectByName(`RoundaboutLaneMarkings_${centerNode!.id}`)).toBeTruthy();
    expect(rbMesh!.getObjectByName(`ApillSignalRig_${centerNode!.id}`)).toBeFalsy();

    // Traffic flows circularly without APILL signal holds on roundabout
    const traffic = new AmbientTrafficSystem(scene, roadManager.graph, null, 24);
    traffic.setTrafficSignalSystem(signalSystem);
    traffic.rebuildAgents();
    for (let i = 0; i < 40; i++) {
      traffic.update(0.05);
    }
    expect(traffic.yieldingSignalCount).toBe(0);

    // Undo restores original signalized intersection
    cmd.undo();
    expect(centerNode!.isRoundabout).toBe(false);
    expect(isEligibleApillIntersection(centerNode!, roadManager.graph)).toBe(true);
    expect(signalSystem.junctions.size).toBe(1);

    traffic.dispose();
    signalSystem.dispose();
    roadManager.dispose();
  });

  it('4. Spawns GPU-instanced active cyclists on cycle roads and strictly respects noVehicles / enabled toggles', () => {
    const scene = new THREE.Scene();
    const roadManager = new RoadManager(scene);

    // Add both a standard collector road and a dedicated cycle road (+6m elevated cycleway too)
    roadManager.addRoad(new THREE.Vector3(-40, 0, -20), new THREE.Vector3(40, 0, -20), 'collector', undefined, { skipAnimation: true });
    const cycleEdge = roadManager.addRoad(
      new THREE.Vector3(-40, 0, 10),
      new THREE.Vector3(40, 0, 10),
      'cycle',
      undefined,
      { skipAnimation: true }
    );
    expect(cycleEdge).toBeTruthy();

    const cyclists = new AmbientCyclistSystem(scene, roadManager.graph, null, 32);
    cyclists.setTimeOfDay(8.0); // Peak morning cycling
    cyclists.rebuildAgents();

    expect(cyclists.agents.length).toBeGreaterThanOrEqual(2);
    expect(cyclists.frameMesh.isInstancedMesh).toBe(true);
    expect(cyclists.riderMesh.isInstancedMesh).toBe(true);
    expect(cyclists.frameMesh.count).toBeGreaterThan(0);

    // Verify cyclists move strictly along cycle edge
    const beforePos = cyclists.agents[0].position.clone();
    for (let i = 0; i < 20; i++) {
      cyclists.update(0.05);
    }
    expect(cyclists.agents[0].position.distanceTo(beforePos)).toBeGreaterThan(1.0);
    expect(cyclists.agents[0].edgeId).toBe(cycleEdge!.id);

    // Disabling (noVehicles = true / urbanLifeEnabled = false) zeros all GPU instances immediately
    cyclists.setEnabled(false);
    expect(cyclists.rootGroup.visible).toBe(false);
    expect(cyclists.frameMesh.count).toBe(0);
    expect(cyclists.wheelsMesh.count).toBe(0);
    expect(cyclists.riderMesh.count).toBe(0);
    expect(cyclists.shadowMesh.count).toBe(0);
    expect(cyclists.getActiveCount()).toBe(0);

    // Re-enabling restores active cyclists
    cyclists.setEnabled(true);
    expect(cyclists.rootGroup.visible).toBe(true);
    expect(cyclists.frameMesh.count).toBeGreaterThan(0);

    cyclists.dispose();
    roadManager.dispose();
  });

  it('5. Persists flyover elevation offsets and roundabout flags through CitySerializer round-trip', () => {
    const sceneA = new THREE.Scene();
    const rmA = new RoadManager(sceneA);
    rmA.addRoad(new THREE.Vector3(-35, 0, 0), new THREE.Vector3(35, 0, 0), 'arterial', undefined, { skipAnimation: true });
    rmA.addRoad(new THREE.Vector3(0, 0, -35), new THREE.Vector3(0, 0, 35), 'arterial', undefined, { skipAnimation: true });
    const centerNode = rmA.findNearestRoundaboutCandidate(new THREE.Vector3(0, 0, 0), 5.0)!;
    rmA.setNodeRoundabout(centerNode.id, true);

    const flyover = rmA.addRoad(
      new THREE.Vector3(-40, 0, 25),
      new THREE.Vector3(40, 0, 25),
      'collector',
      undefined,
      { skipAnimation: true, startElevationOffset: 0, endElevationOffset: 6 }
    )!;

    const engA = createMockEngineForSerializer(rmA);
    const saved = CitySerializer.serialize(engA, 'Kota Multi-Level v8.5');

    expect(saved.roads.nodes.some((n) => n.isRoundabout === true)).toBe(true);
    const savedFlyover = saved.roads.edges.find((e) => e.id === flyover.id);
    expect(savedFlyover?.elevationOffset).toBe(6);
    expect(savedFlyover?.startElevationOffset).toBe(0);
    expect(savedFlyover?.endElevationOffset).toBe(6);
    expect(savedFlyover?.isFlyover).toBe(true);
    expect(savedFlyover?.isRamp).toBe(true);

    // Deserialize into a fresh scene
    const sceneB = new THREE.Scene();
    const rmB = new RoadManager(sceneB);
    const engB = createMockEngineForSerializer(rmB);
    const result = CitySerializer.deserialize(engB, saved);
    expect(result.success).toBe(true);

    const restoredRbNode = Array.from(rmB.graph.nodes.values()).find((n) => n.isRoundabout);
    expect(restoredRbNode).toBeTruthy();
    const rbMesh = rmB.getIntersectionMesh(restoredRbNode!.id);
    expect(rbMesh?.userData?.isRoundabout).toBe(true);

    const restoredFlyover = rmB.graph.edges.get(flyover.id);
    expect(restoredFlyover?.elevationOffset).toBe(6);
    expect(restoredFlyover?.isFlyover).toBe(true);
    expect(restoredFlyover?.isRamp).toBe(true);

    rmA.dispose();
    rmB.dispose();
  });

  it('6. Exposes clickable +6m Flyover & Ubah ke Bundaran controls cleanly in UI without Unicode emojis', () => {
    const pillSrc = fs.readFileSync(
      path.resolve('src/ui/components/ContextualObjectPill.tsx'),
      'utf8'
    );
    const toolbarSrc = fs.readFileSync(
      path.resolve('src/ui/components/BottomToolbar.tsx'),
      'utf8'
    );
    expect(pillSrc).toContain('Ubah ke Bundaran');
    expect(toolbarSrc).toContain('ROAD_ELEVATION_LEVELS');
    expect(toolbarSrc).toContain('road-elev-badge');
    expect(toolbarSrc).toContain('+6,5m');
    expect(toolbarSrc).toContain('+12,5m');
    expect(toolbarSrc).toContain('Ubah ke Bundaran');

    const emojiRegex = /[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/u;
    expect(emojiRegex.test(pillSrc)).toBe(false);
    expect(emojiRegex.test(toolbarSrc)).toBe(false);
  });

  it('7. Regression: initializes all cyclist colors even when built at night, clears roundabout flag on road deletion, and preserves objects under +6m flyover during enforceRoadClearance', () => {
    const scene = new THREE.Scene();
    const rm = new RoadManager(scene);

    // A. Cyclists created at 02:00 AM must still have non-black colors for ALL instances when morning arrives
    rm.addRoad(new THREE.Vector3(-80, 0, 0), new THREE.Vector3(80, 0, 0), 'cycle', undefined, { skipAnimation: true });
    const cyclists = new AmbientCyclistSystem(scene, rm.graph, null, 32);
    cyclists.setTimeOfDay(2.0);
    cyclists.rebuildAgents();
    expect(cyclists.agents.length).toBeGreaterThanOrEqual(4);
    cyclists.setTimeOfDay(8.0);
    cyclists.update(0.05);
    const activeDay = cyclists.getActiveCount();
    expect(activeDay).toBeGreaterThan(2);
    const c = new THREE.Color();
    for (let i = 0; i < activeDay; i++) {
      cyclists.frameMesh.getColorAt(i, c);
      expect(c.r + c.g + c.b).toBeGreaterThan(0.05);
    }

    // B. Deleting a branch of a 3-way roundabout cleanly resets isRoundabout=false
    const e1 = rm.addRoad(new THREE.Vector3(-30, 0, 40), new THREE.Vector3(0, 0, 40), 'arterial', undefined, { skipAnimation: true })!;
    rm.addRoad(new THREE.Vector3(0, 0, 40), new THREE.Vector3(30, 0, 40), 'arterial', undefined, { skipAnimation: true });
    rm.addRoad(new THREE.Vector3(0, 0, 40), new THREE.Vector3(0, 0, 70), 'arterial', undefined, { skipAnimation: true });
    const rbNode = rm.findNearestRoundaboutCandidate(new THREE.Vector3(0, 0, 40), 5.0)!;
    expect(rm.setNodeRoundabout(rbNode.id, true)).toBe(true);
    expect(rbNode.isRoundabout).toBe(true);
    rm.removeRoad(e1.id);
    expect(rbNode.isRoundabout).toBe(false);

    // C. enforceRoadClearance must NOT evict or shift ground items underneath a +6m elevated flyover
    const rmFly = new RoadManager(scene);
    rmFly.addRoad(new THREE.Vector3(-40, 0, 0), new THREE.Vector3(40, 0, 0), 'arterial', undefined, {
      skipAnimation: true,
      elevationOffset: 6,
    });
    const fakeTreePos = new THREE.Vector3(0, 0, 0);
    let evicted = false;
    let moved = false;
    const fakeLm = {
      items: new Map([['tree_under_flyover', { id: 'tree_under_flyover', position: fakeTreePos }]]),
      removeItem: () => { evicted = true; },
      updateItemPosition: () => { moved = true; },
    } as any;
    const clearance = rmFly.enforceRoadClearance(fakeLm);
    expect(evicted).toBe(false);
    expect(moved).toBe(false);
    expect(clearance.evictedCount).toBe(0);
    expect(clearance.relocatedLandscapeCount).toBe(0);

    cyclists.dispose();
    rm.dispose();
    rmFly.dispose();
  });
});
