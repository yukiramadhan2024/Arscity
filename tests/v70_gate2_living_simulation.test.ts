import { describe, it, expect } from 'vitest';
import * as THREE from 'three';
import {
  AmbientTrafficSystem,
  getDailyActivityProfile,
} from '../src/simulation/AmbientTrafficSystem';
import { AmbientPedestrianSystem } from '../src/simulation/AmbientPedestrianSystem';
import { CityPulseAdvisor } from '../src/simulation/CityPulseAdvisor';
import { RoadGraph } from '../src/roads/RoadGraph';
import { Terrain } from '../src/world/Terrain';

describe('Arscity v7.0 Gate 2 — Contextual Living City Simulation', () => {
  it('computes accurate daily urban rhythm profile with exact 1.0/1.0 at noon', () => {
    const noon = getDailyActivityProfile(12.0);
    expect(noon.trafficMultiplier).toBe(1.0);
    expect(noon.pedestrianMultiplier).toBe(1.0);
    expect(noon.isMiddayHeat).toBe(true);

    const morningRush = getDailyActivityProfile(8.0);
    expect(morningRush.isRushHour).toBe(true);
    expect(morningRush.trafficMultiplier).toBeGreaterThan(1.15);

    const eveningRush = getDailyActivityProfile(17.5);
    expect(eveningRush.isRushHour).toBe(true);
    expect(eveningRush.trafficMultiplier).toBeGreaterThan(1.15);

    const lateNight = getDailyActivityProfile(23.5);
    expect(lateNight.trafficMultiplier).toBeLessThanOrEqual(0.35);
    expect(lateNight.pedestrianMultiplier).toBeLessThanOrEqual(0.25);
  });

  it('slows traffic in flood water and yields to pedestrians near intersections', () => {
    const scene = new THREE.Scene();
    const terrain = new Terrain(scene, 200, 32);
    const graph = new RoadGraph();
    const n0 = graph.getOrCreateNode(new THREE.Vector3(-40, 0, 0));
    const n1 = graph.getOrCreateNode(new THREE.Vector3(0, 0, 0));
    const n2 = graph.getOrCreateNode(new THREE.Vector3(40, 0, 0));
    graph.addEdge(n0.id, n1.id, 'collector');
    graph.addEdge(n1.id, n2.id, 'collector');

    const traffic = new AmbientTrafficSystem(scene, graph, terrain);
    traffic.setDensity('low');
    traffic.setTimeOfDay(12.0);
    expect(traffic.agents.length).toBeGreaterThan(0);

    // Flood depth slowdown test
    traffic.setFloodDepthSampler(() => 0.25);
    const target = traffic.agents[0];
    target.currentSpeed = target.maxSpeed;
    for (let i = 0; i < 15; i++) {
      traffic.update(0.05);
    }
    expect(target.isInFloodWater).toBe(true);
    expect(target.currentSpeed).toBeLessThan(target.maxSpeed * 0.65);

    // Crosswalk pedestrian yield test
    traffic.setFloodDepthSampler(null);
    const yAgent = traffic.agents[0];
    const edge = graph.edges.get(yAgent.edgeId);
    if (edge) {
      const arrival = graph.nodes.get(yAgent.direction === 1 ? edge.endNodeId : edge.startNodeId);
      if (arrival) {
        yAgent.t = yAgent.direction === 1 ? 0.85 : 0.15;
        yAgent.position.copy(arrival.position).add(new THREE.Vector3(yAgent.direction === 1 ? -6.0 : 6.0, 0, 0));
        yAgent.headingYaw = yAgent.direction === 1 ? Math.PI * 0.5 : -Math.PI * 0.5;
        const fx = Math.sin(yAgent.headingYaw);
        const fz = Math.cos(yAgent.headingYaw);
        traffic.setPedestrianYieldSource({
          agents: [
            {
              position: new THREE.Vector3(
                yAgent.position.x + fx * 2.5,
                0,
                yAgent.position.z + fz * 2.5
              ),
              currentWalkSpeed: 1.0,
            },
          ],
        });
        for (let i = 0; i < 8; i++) {
          traffic.update(0.05);
        }
        expect(yAgent.isYieldingToPedestrian).toBe(true);
      }
    }

    traffic.dispose();
    terrain.dispose();
  });

  it('triggers pedestrian rain sheltering near building overhangs and shade enjoyment at midday', () => {
    const scene = new THREE.Scene();
    const terrain = new Terrain(scene, 200, 32);
    const graph = new RoadGraph();
    const n0 = graph.getOrCreateNode(new THREE.Vector3(-40, 0, 0));
    const n1 = graph.getOrCreateNode(new THREE.Vector3(40, 0, 0));
    graph.addEdge(n0.id, n1.id, 'collector');

    const mockBuildingManager = {
      buildings: new Map([
        [
          'b_shelter',
          {
            id: 'b_shelter',
            position: new THREE.Vector3(0, 0, 10.5),
            width: 10,
            length: 8,
            rotationY: 0,
          },
        ],
      ]),
    };

    const peds = new AmbientPedestrianSystem(
      scene,
      graph,
      mockBuildingManager as unknown as import('../src/buildings/BuildingManager').BuildingManager,
      terrain
    );
    peds.setDensity('low');
    peds.setTimeOfDay(12.0);
    expect(peds.agents.length).toBeGreaterThan(0);

    // Rain sheltering check
    const a = peds.agents[0];
    a.hasUmbrella = false;
    a.position.set(0, 0, 5.2); // 1.3m outside building front wall (z=6.5)
    a.zoneKind = 'plaza';
    a.plazaOrigin = new THREE.Vector3(0, 0, 5.2);
    a.plazaAxisX = new THREE.Vector3(1, 0, 0);
    a.plazaAxisZ = new THREE.Vector3(0, 0, 1);
    peds.setWetness(0.8);
    peds.update(0.05);
    expect(a.isSheltering).toBe(true);

    // Shade comfort check
    peds.setWetness(0.0);
    peds.syncShadeSources({
      items: new Map([
        [
          't1',
          {
            type: 'tree_rain',
            position: new THREE.Vector3(a.position.x + 1.0, 0, a.position.z),
            radius: 3.5,
          },
        ],
      ]),
    });
    expect(peds.isPointNearShade(a.position.x, a.position.z)).toBe(true);
    a.pauseTimer = 0;
    a.nextPauseTimer = 5.0;
    peds.update(0.05);
    expect(a.isEnjoyingShade).toBe(true);

    peds.dispose();
    terrain.dispose();
  });

  it('evaluates CityPulseAdvisor alerts with cooldown deduplication and dismissal', () => {
    const advisor = new CityPulseAdvisor();

    const floodAlert = advisor.evaluate(
      {
        hour: 14.0,
        wetnessFactor: 0.9,
        floodedAreaM2: 240,
        floodedBuildingCount: 2,
        buildingCount: 6,
        greenRatioPercent: 16,
        trafficPhaseLabel: 'Siang Plaza',
        isRushHour: false,
      },
      10
    );
    expect(floodAlert?.id).toBe('flood_active');
    expect(floodAlert?.severity).toBe('alert');

    advisor.dismiss();
    expect(advisor.getActiveAlert()).toBeNull();

    // Within 45s cooldown -> stays suppressed
    const suppressed = advisor.evaluate(
      {
        hour: 14.0,
        wetnessFactor: 0.9,
        floodedAreaM2: 240,
        floodedBuildingCount: 2,
        buildingCount: 6,
        greenRatioPercent: 16,
        trafficPhaseLabel: 'Siang Plaza',
        isRushHour: false,
      },
      30
    );
    expect(suppressed).toBeNull();

    // Positive shade corridor alert works independently
    const positive = advisor.evaluate(
      {
        hour: 12.0,
        wetnessFactor: 0.0,
        floodedAreaM2: 0,
        floodedBuildingCount: 0,
        buildingCount: 8,
        greenRatioPercent: 36,
        trafficPhaseLabel: 'Siang Plaza',
        isRushHour: false,
      },
      35
    );
    expect(positive?.id).toBe('shaded_nusantara_corridor');
    expect(positive?.severity).toBe('positive');
  });
});
