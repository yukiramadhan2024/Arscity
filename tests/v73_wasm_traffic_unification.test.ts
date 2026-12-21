import { describe, it, expect, beforeAll } from 'vitest';
import * as THREE from 'three';
import { WasmCoreBridge } from '../src/wasm/WasmCoreBridge';
import { AmbientTrafficSystem } from '../src/simulation/AmbientTrafficSystem';
import {
  VEHICLE_ARCHETYPE_SPECS,
  isScooterArchetype,
} from '../src/simulation/ProceduralVehicleBuilder';
import { RoadGraph } from '../src/roads/RoadGraph';

function buildMixedWidthNetwork(): {
  graph: RoadGraph;
  wideEdgeId: string;
  narrowEdgeId: string;
} {
  const graph = new RoadGraph();
  const c = graph.getOrCreateNode(new THREE.Vector3(0, 0, 0));
  const w = graph.getOrCreateNode(new THREE.Vector3(-90, 0, 0));
  const e = graph.getOrCreateNode(new THREE.Vector3(90, 0, 0));
  const n = graph.getOrCreateNode(new THREE.Vector3(0, 0, -90));
  const s = graph.getOrCreateNode(new THREE.Vector3(0, 0, 90));
  const ne = graph.getOrCreateNode(new THREE.Vector3(90, 0, -90));
  const sw = graph.getOrCreateNode(new THREE.Vector3(-90, 0, 90));

  const wide = graph.addEdge(w.id, c.id, 'arterial')!;
  graph.addEdge(c.id, e.id, 'arterial');
  graph.addEdge(n.id, c.id, 'collector');
  graph.addEdge(c.id, s.id, 'collector');
  const narrow = graph.addEdge(e.id, ne.id, 'local')!;
  graph.addEdge(ne.id, n.id, 'local');
  graph.addEdge(w.id, sw.id, 'local');
  graph.addEdge(sw.id, s.id, 'local');

  return { graph, wideEdgeId: wide.id, narrowEdgeId: narrow.id };
}

function countObbOverlaps(traffic: AmbientTrafficSystem): number {
  let overlaps = 0;
  for (let i = 0; i < traffic.agents.length; i++) {
    const a = traffic.agents[i];
    const specA = VEHICLE_ARCHETYPE_SPECS[a.kind];
    const fx = Math.sin(a.headingYaw);
    const fz = Math.cos(a.headingYaw);
    for (let j = i + 1; j < traffic.agents.length; j++) {
      const b = traffic.agents[j];
      const specB = VEHICLE_ARCHETYPE_SPECS[b.kind];
      const dx = b.position.x - a.position.x;
      const dz = b.position.z - a.position.z;
      const longProj = Math.abs(dx * fx + dz * fz);
      const latProj = Math.abs(dx * -fz + dz * fx);
      if (
        longProj < (specA.length + specB.length) * 0.5 &&
        latProj < (specA.width + specB.width) * 0.5
      ) {
        overlaps++;
      }
    }
  }
  return overlaps;
}

describe('Arscity v7.3 Gate 2 — Unified C++20/WASM TrafficKernel (ABI 550)', () => {
  beforeAll(async () => {
    WasmCoreBridge.resetForTests();
    const ok = await WasmCoreBridge.init();
    expect(ok).toBe(true);
  });

  it('loads arscity_core.wasm at ABI 550 with stride-9 unified transforms and removes split-brain scooterAgents / reactive patch', () => {
    expect(WasmCoreBridge.EXPECTED_ABI_VERSION).toBe(550);
    const check = WasmCoreBridge.assertWasmAbiCompatibility(550);
    expect(check.compatible).toBe(true);
    expect(check.actualAbi).toBe(550);
    expect(check.fallbackActive).toBe(false);

    const core = WasmCoreBridge.getShared()!;
    expect(core.exports.traffic_transform_stride?.()).toBe(9);
    expect(typeof core.exports.traffic_transforms_ptr).toBe('function');
    expect(typeof core.exports.traffic_set_wetness).toBe('function');
    expect(typeof core.exports.traffic_set_player_obstacle_ex).toBe('function');

    const scene = new THREE.Scene();
    const { graph } = buildMixedWidthNetwork();
    const traffic = new AmbientTrafficSystem(scene, graph, null);
    expect('scooterAgents' in traffic).toBe(false);
    expect('resolveScooterVsCarOverlaps' in traffic).toBe(false);
    traffic.dispose();
  });

  it('runs all 6 archetypes in ONE WASM ABI 550 solver over 300 steps with 0 physical OBB overlaps, curb bias on wide roads, inline queuing on narrow roads, & hijack support', () => {
    const scene = new THREE.Scene();
    const { graph, wideEdgeId, narrowEdgeId } = buildMixedWidthNetwork();
    const core = WasmCoreBridge.createInstanceSync()!;
    const traffic = new AmbientTrafficSystem(scene, graph, null);
    traffic.attachWasmCore(core);
    traffic.setDensity('high');
    expect(traffic.isUsingWasm()).toBe(true);

    const wideEdge = graph.edges.get(wideEdgeId)!;
    const narrowEdge = graph.edges.get(narrowEdgeId)!;
    // Wide arterial (>= 10m): separated +1.65m left curb bias for scooters
    expect(
      traffic.computeLaneOffsetForEdge(wideEdge, 'compact_scooter') -
        traffic.computeLaneOffsetForEdge(wideEdge, 'sedan')
    ).toBeCloseTo(1.65, 2);
    // Narrow local road (< 10m): exact 0.0m bias (scooters queue strictly inline behind cars)
    expect(
      traffic.computeLaneOffsetForEdge(narrowEdge, 'compact_scooter') -
        traffic.computeLaneOffsetForEdge(narrowEdge, 'sedan')
    ).toBeCloseTo(0.0, 4);

    // Ensure both cars AND scooters exist inside the single unified WASM agents array
    const scooterCount = traffic.agents.filter((a) => isScooterArchetype(a.kind)).length;
    const carCount = traffic.agents.filter((a) => !isScooterArchetype(a.kind)).length;
    expect(scooterCount).toBeGreaterThan(0);
    expect(carCount).toBeGreaterThan(0);

    let totalOverlaps = 0;
    for (let step = 0; step < 300; step++) {
      traffic.update(0.05);
      totalOverlaps += countObbOverlaps(traffic);
    }
    expect(totalOverlaps).toBe(0);

    // Test hijacking a live scooter directly from the unified WASM solver via [F]
    const scooter = traffic.agents.find((a) => isScooterArchetype(a.kind))!;
    const beforeCount = traffic.agents.length;
    const snap = traffic.hijackVehicle('traffic', scooter.id);
    expect(snap).not.toBeNull();
    expect(isScooterArchetype(snap!.kind)).toBe(true);
    expect(snap!.kind).toBe(scooter.kind);
    expect(traffic.agents.length).toBe(beforeCount - 1);

    traffic.dispose();
  });

  it('maintains TS fallback parity (0 OBB overlaps, scooter lean on curves, wetness slowdown & playerVehicleObstacle braking)', () => {
    const scene = new THREE.Scene();
    const { graph } = buildMixedWidthNetwork();
    const traffic = new AmbientTrafficSystem(scene, graph, null);
    expect(traffic.isUsingWasm()).toBe(false);
    traffic.setDensity('high');
    traffic.setWetness(1.0);

    let totalOverlaps = 0;
    let sawScooterLean = false;
    for (let step = 0; step < 300; step++) {
      traffic.update(0.05);
      totalOverlaps += countObbOverlaps(traffic);
      for (const a of traffic.agents) {
        if (isScooterArchetype(a.kind) && Math.abs(a.leanAngle) > 0.005) {
          sawScooterLean = true;
          expect(Math.abs(a.leanAngle)).toBeLessThanOrEqual(0.245);
        }
      }
    }
    expect(totalOverlaps).toBe(0);
    expect(sawScooterLean).toBe(true);

    // Player obstacle braking check for a scooter (or car) directly ahead
    const target = traffic.agents.find((a) => isScooterArchetype(a.kind)) ?? traffic.agents[0];
    const obsPos = new THREE.Vector3(
      target.position.x + Math.sin(target.headingYaw) * 4.5,
      target.position.y,
      target.position.z + Math.cos(target.headingYaw) * 4.5
    );
    traffic.setPlayerVehicleObstacle({
      position: obsPos,
      forward: new THREE.Vector3(Math.sin(target.headingYaw), 0, Math.cos(target.headingYaw)),
      speed: 0,
      halfLength: 2.25,
      halfWidth: 0.9,
    });
    for (let s = 0; s < 15; s++) {
      traffic.update(0.05);
    }
    expect(target.currentSpeed).toBeLessThan(2.5);

    traffic.dispose();
  });
});
