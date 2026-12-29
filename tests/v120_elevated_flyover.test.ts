import { describe, it, expect, beforeAll } from 'vitest';
import * as THREE from 'three';
import fs from 'node:fs';
import path from 'node:path';
import {
  ROAD_ELEVATION_LEVELS,
  normalizeRoadElevationLevel,
} from '../src/roads/RoadTypes';
import { RoadManager } from '../src/roads/RoadManager';
import { RoadGeometryBuilder } from '../src/roads/RoadGeometryBuilder';
import { RoadPropPlacer } from '../src/roads/RoadPropPlacer';
import { RoadTool } from '../src/tools/RoadTool';
import { Terrain } from '../src/world/Terrain';
import { AmbientTrafficSystem } from '../src/simulation/AmbientTrafficSystem';
import {
  TrafficSignalSystem,
  isEligibleApillIntersection,
} from '../src/simulation/TrafficSignalSystem';
import { DrivableVehiclePhysics } from '../src/simulation/DrivableVehicleController';
import { FirstPersonController } from '../src/core/engine/FirstPersonController';
import { CitySerializer } from '../src/io/CitySerializer';
import { AddRoadCommand, RemoveRoadCommand } from '../src/core/commands/CityCommands';
import { DemolishCommand } from '../src/core/commands/TerraformCommands';
import { WasmCoreBridge } from '../src/wasm/WasmCoreBridge';
import { createSimpangLayangMapData } from '../src/world/SimpangLayangPreset';
import { useUIStore } from '../src/ui/state/useUIStore';
import { ROAD_PROFILES } from '../src/roads/RoadTypes';

function createSerializerEngine(roadManager: RoadManager, terrain?: Terrain) {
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
      resnapAllPropsToTerrain: () => {},
    },
    lightingSystem: {
      currentHour: 16.25,
      currentDayOfYear: 172,
      setTime: () => {},
    },
    weatherSystem: {
      currentWeather: 'clear' as const,
      setWeather: () => {},
    },
    terrain:
      terrain ??
      ({
        size: 400,
        segments: 32,
        getHeightAt: () => 0,
        getDesignSurfaceHeightAt: () => 0,
        resetFlat: () => {},
        restoreElevations: () => {},
      } as any),
    trafficSignalSystem: undefined as TrafficSignalSystem | undefined,
    ambientTrafficSystem: undefined as AmbientTrafficSystem | undefined,
    setTimeOfDay: () => {},
    setWeather: () => {},
    onSelectionChanged: () => {},
    executeCommand: (cmd: { execute: () => void }) => cmd.execute(),
  } as any;
}

function createMockDomElement(): HTMLElement {
  return {
    addEventListener: () => {},
    removeEventListener: () => {},
    requestPointerLock: () => Promise.resolve(),
    getBoundingClientRect: () => ({ left: 0, top: 0, width: 1280, height: 720 }),
  } as unknown as HTMLElement;
}

function isPointOnGroundRoadCorridor(
  rm: RoadManager,
  x: number,
  z: number,
  margin: number = 0.05
): boolean {
  for (const edge of rm.graph.edges.values()) {
    const e0 = rm.graph.getEdgeElevationOffsetAt(edge, 0);
    const e1 = rm.graph.getEdgeElevationOffsetAt(edge, 1);
    if (Math.max(e0, e1) >= 2.5) continue;
    const prof = { ...ROAD_PROFILES[edge.type], ...edge.customProfile };
    const halfAsphalt = (prof.width || 8) * 0.5;
    const samples = 24;
    let prev = rm.graph.sampleBezier(edge.controlPoints, 0);
    for (let i = 1; i <= samples; i++) {
      const cur = rm.graph.sampleBezier(edge.controlPoints, i / samples);
      const dx = cur.x - prev.x;
      const dz = cur.z - prev.z;
      const lenSq = dx * dx + dz * dz;
      if (lenSq > 1e-6) {
        const u = Math.max(0, Math.min(1, ((x - prev.x) * dx + (z - prev.z) * dz) / lenSq));
        const px = prev.x + u * dx;
        const pz = prev.z + u * dz;
        if (Math.hypot(x - px, z - pz) <= halfAsphalt + margin) {
          return true;
        }
      }
      prev = cur;
    }
  }
  return false;
}

describe('Arscity v12.0 Acceptance — Sistem Jalan Layang 3D (0m / +6.5m / +12.5m)', () => {
  beforeAll(async () => {
    WasmCoreBridge.resetForTests();
    const ok = await WasmCoreBridge.init();
    expect(ok).toBe(true);
  });

  describe('R1 — 3-Level Stepping, Smart Snapping, Overpass Separation & C1 Smoothstep Telemetry', () => {
    it('steps cleanly across 0m -> +6.5m -> +12.5m via RoadTool, useUIStore, and Engine PageUp/PageDown bindings', () => {
      expect(ROAD_ELEVATION_LEVELS).toEqual([0, 6.5, 12.5]);
      expect(normalizeRoadElevationLevel(0)).toBe(0);
      expect(normalizeRoadElevationLevel(6)).toBe(6.5);
      expect(normalizeRoadElevationLevel(6.5)).toBe(6.5);
      expect(normalizeRoadElevationLevel(12.5)).toBe(12.5);

      const scene = new THREE.Scene();
      const rm = new RoadManager(scene);
      const mockRaycast = {
        snappedPoint: new THREE.Vector3(),
        groundPoint: new THREE.Vector3(),
        isHoveringGround: true,
      } as any;
      const roadTool = new RoadTool(rm, mockRaycast, scene);

      expect(roadTool.elevationOffset).toBe(0);
      expect(roadTool.stepElevation(1)).toBe(6.5);
      expect(useUIStore.getState().roadElevationOffset).toBe(6.5);
      expect(roadTool.stepElevation(1)).toBe(12.5);
      expect(useUIStore.getState().roadElevationOffset).toBe(12.5);
      // Clamped at top tier
      expect(roadTool.stepElevation(1)).toBe(12.5);
      expect(roadTool.stepElevation(-1)).toBe(6.5);
      expect(roadTool.stepElevation(-1)).toBe(0);
      expect(useUIStore.getState().roadElevationOffset).toBe(0);
      // Clamped at ground tier
      expect(roadTool.stepElevation(-1)).toBe(0);

      // Verify Engine binds PageUp/PageDown to roadTool.stepElevation when road tool is active
      const engineSrc = fs.readFileSync(path.resolve('src/core/engine/Engine.ts'), 'utf8');
      expect(engineSrc).toContain("e.code === 'PageUp'");
      expect(engineSrc).toContain("e.code === 'PageDown'");
      expect(engineSrc).toContain('roadTool.stepElevation');

      roadTool.dispose();
      rm.dispose();
    });

    it('supports same-level snapping, on-ramp/off-ramp branching & T-junctions at +6.5m/+12.5m while keeping grade-separated overpasses unsplit', () => {
      const scene = new THREE.Scene();
      const rm = new RoadManager(scene);

      // Layer 0 (0m) arterial E-W
      const groundEdge = rm.addRoad(
        new THREE.Vector3(-80, 0, 0),
        new THREE.Vector3(80, 0, 0),
        'arterial',
        undefined,
        { skipAnimation: true, elevationOffset: 0 }
      )!;
      expect(groundEdge).toBeTruthy();

      // Layer 1 (+6.5m) N-S overpass crossing 0m without splitting it
      const lv1Edge = rm.addRoad(
        new THREE.Vector3(0, 0, -60),
        new THREE.Vector3(0, 0, 60),
        'collector',
        undefined,
        { skipAnimation: true, elevationOffset: 6.5 }
      )!;
      expect(lv1Edge).toBeTruthy();
      expect(rm.graph.edges.has(groundEdge.id)).toBe(true);
      expect(rm.graph.edges.size).toBe(2);

      // Layer 2 (+12.5m) E-W overpass crossing BOTH 0m and +6.5m without splitting either
      const lv2Edge = rm.addRoad(
        new THREE.Vector3(-75, 0, 0),
        new THREE.Vector3(75, 0, 0),
        'collector',
        undefined,
        { skipAnimation: true, elevationOffset: 12.5 }
      )!;
      expect(lv2Edge).toBeTruthy();
      expect(rm.graph.edges.has(groundEdge.id)).toBe(true);
      expect(rm.graph.edges.has(lv1Edge.id)).toBe(true);
      expect(rm.graph.edges.size).toBe(3);

      // Same-level on-ramp (0m -> +6.5m) snapping onto mid-span of lv1Edge creates an elevated T-junction at +6.5m
      const rampToLv1 = rm.addRoad(
        new THREE.Vector3(-50, 0, 20),
        new THREE.Vector3(0, 0, 20),
        'collector',
        undefined,
        { skipAnimation: true, startElevationOffset: 0, endElevationOffset: 6.5 }
      )!;
      expect(rampToLv1).toBeTruthy();

      const tNodeLv1 = rm.graph.findClosestNode(new THREE.Vector3(0, 0, 20), 2.5, 6.5);
      expect(tNodeLv1).toBeTruthy();
      expect(tNodeLv1!.elevationOffset).toBe(6.5);
      expect(tNodeLv1!.connectedEdgeIds.length).toBe(3);

      // Same-level branch at +12.5m splits lv2Edge into an elevated T-junction without touching 0m below
      const lv2Branch = rm.addRoad(
        new THREE.Vector3(30, 0, 0),
        new THREE.Vector3(30, 0, -45),
        'collector',
        undefined,
        { skipAnimation: true, elevationOffset: 12.5 }
      )!;
      expect(lv2Branch).toBeTruthy();
      const tNodeLv2 = rm.graph.findClosestNode(new THREE.Vector3(30, 0, 0), 2.5, 12.5);
      expect(tNodeLv2).toBeTruthy();
      expect(tNodeLv2!.elevationOffset).toBe(12.5);
      expect(tNodeLv2!.connectedEdgeIds.length).toBe(3);
      // 0m road underneath remains intact as a single unsplit edge
      expect(rm.graph.edges.has(groundEdge.id)).toBe(true);

      // Crossing check: findCrossings skips mid-ramp / multi-level crossings (|Δelev| > 1.5m)
      const crossings = rm.graph.findCrossings(
        new THREE.Vector3(-25, 0, -30),
        new THREE.Vector3(-25, 0, 40),
        undefined,
        6.5,
        6.5
      );
      expect(crossings.length).toBe(0);

      rm.dispose();
    });

    it('computes C1 smoothstep ramp curve, accurate arc-length slope %, and soft-yellow warning (< 36m) without blocking placement', () => {
      const scene = new THREE.Scene();
      const rm = new RoadManager(scene);
      const mockRaycast = {
        snappedPoint: new THREE.Vector3(),
        groundPoint: new THREE.Vector3(),
        isHoveringGround: true,
      } as any;
      const roadTool = new RoadTool(rm, mockRaycast, scene);

      // 1. C1 smoothstep invariants on 0m -> +12.5m ramp
      const ramp = rm.addRoad(
        new THREE.Vector3(-60, 0, 0),
        new THREE.Vector3(0, 0, 0),
        'collector',
        undefined,
        { skipAnimation: true, startElevationOffset: 0, endElevationOffset: 12.5 }
      )!;
      expect(rm.graph.getEdgeElevationOffsetAt(ramp, 0)).toBeCloseTo(0, 5);
      expect(rm.graph.getEdgeElevationOffsetAt(ramp, 0.5)).toBeCloseTo(6.25, 5);
      expect(rm.graph.getEdgeElevationOffsetAt(ramp, 1)).toBeCloseTo(12.5, 5);
      // Zero slope kinks at endpoints (d/du smooth(0) = d/du smooth(1) = 0)
      const eps = 0.002;
      const slopeStart =
        (rm.graph.getEdgeElevationOffsetAt(ramp, eps) - rm.graph.getEdgeElevationOffsetAt(ramp, 0)) /
        eps;
      const slopeEnd =
        (rm.graph.getEdgeElevationOffsetAt(ramp, 1) -
          rm.graph.getEdgeElevationOffsetAt(ramp, 1 - eps)) /
        eps;
      expect(Math.abs(slopeStart)).toBeLessThan(0.1);
      expect(Math.abs(slopeEnd)).toBeLessThan(0.1);

      // 2. Real-time RoadTool ramp telemetry: steep ramp < 36m triggers warning, >= 36m clears warning
      roadTool.setElevationOffset(0);
      roadTool.isDrawing = true;
      roadTool.startElevationOffset = 0;
      roadTool.startPoint = new THREE.Vector3(0, 0, 40);
      roadTool.setElevationOffset(6.5);

      // Short 20m ramp -> steep warning ON, still valid (>= 3.5m)
      mockRaycast.snappedPoint.set(20, 0, 40);
      const steepTel = roadTool.getPreviewRampTelemetry()!;
      expect(steepTel).toBeTruthy();
      expect(steepTel.isRamp).toBe(true);
      expect(steepTel.lengthM).toBeCloseTo(20, 1);
      expect(steepTel.slopePct).toBeCloseTo((6.5 / 20) * 100, 1);
      expect(steepTel.isSteepRampWarning).toBe(true);
      roadTool.update();
      expect(roadTool.isValidPlacement).toBe(true);

      // Gentle 45m ramp -> steep warning OFF
      mockRaycast.snappedPoint.set(45, 0, 40);
      const gentleTel = roadTool.getPreviewRampTelemetry()!;
      expect(gentleTel.isRamp).toBe(true);
      expect(gentleTel.lengthM).toBeCloseTo(45, 1);
      expect(gentleTel.slopePct).toBeCloseTo((6.5 / 45) * 100, 1);
      expect(gentleTel.isSteepRampWarning).toBe(false);

      // Check SpatialCursorTooltip displays slope % and soft-yellow warning (#FCD34D, zero Unicode emojis)
      const tooltipSrc = fs.readFileSync(
        path.resolve('src/ui/components/SpatialCursorTooltip.tsx'),
        'utf8'
      );
      expect(tooltipSrc).toContain('getPreviewRampTelemetry');
      expect(tooltipSrc).toContain('#FCD34D');
      expect(tooltipSrc).toContain('road-steep-ramp-warning');

      roadTool.dispose();
      rm.dispose();
    });
  });

  describe('R2 — Box-Girder, Parapets, Dual Streetlights, Straddle-Bent Piers & Auto Cable-Stayed (> 70m)', () => {
    it('builds beveled Box-Girder, concrete parapets, steel guardrails, dual streetlights (night glow), and suppresses ground flora', () => {
      const scene = new THREE.Scene();
      const rm = new RoadManager(scene);

      // Lower 0m road directly beneath the elevated flyover
      rm.addRoad(new THREE.Vector3(-40, 0, 0), new THREE.Vector3(40, 0, 0), 'arterial', undefined, {
        skipAnimation: true,
        elevationOffset: 0,
      });

      const flyover = rm.addRoad(
        new THREE.Vector3(0, 0, -48),
        new THREE.Vector3(0, 0, 48),
        'collector',
        undefined,
        { skipAnimation: true, elevationOffset: 6.5 }
      )!;
      const group = rm.getEdgeGroup(flyover.id)!;
      expect(group).toBeTruthy();

      expect(group.getObjectByName('FlyoverViaductDeck')).toBeTruthy();
      expect(group.getObjectByName('FlyoverGuardrail_Left')).toBeTruthy();
      expect(group.getObjectByName('FlyoverGuardrail_Right')).toBeTruthy();
      expect(group.getObjectByName('FlyoverGuardrailSteel_Left')).toBeTruthy();
      expect(group.getObjectByName('FlyoverGuardrailSteel_Right')).toBeTruthy();

      // Dual elevated streetlights on both left & right sides (not culled by 0m arterial underneath)
      const lampBuf = Array.from({ length: 32 }, () => new THREE.Vector3());
      const lampCount = RoadPropPlacer.getNearestStreetLights(0, 0, 32, lampBuf);
      const elevatedLights = lampBuf.slice(0, lampCount).filter((l) => l.y > 5.5);
      expect(elevatedLights.length).toBeGreaterThanOrEqual(4);
      const hasLeftSide = elevatedLights.some((l) => l.x < -1.0);
      const hasRightSide = elevatedLights.some((l) => l.x > 1.0);
      expect(hasLeftSide).toBe(true);
      expect(hasRightSide).toBe(true);

      // Trees/benches/festoon must NOT spawn on elevated flyover span
      let foundFoliageOrBench = false;
      group.traverse((obj) => {
        if (/Tree|Bench|StreetBin|TerracottaPot|Festoon/i.test(obj.name)) {
          foundFoliageOrBench = true;
        }
      });
      expect(foundFoliageOrBench).toBe(false);

      // Night glow updates lampGlowMat AND FlyoverPylonBeacon material
      RoadPropPlacer.setNightGlow(1.0);
      const beaconMat = RoadPropPlacer.getPylonBeaconMaterial();
      expect(beaconMat.emissiveIntensity).toBeGreaterThan(2.0);
      RoadPropPlacer.setNightGlow(0.0);
      expect(beaconMat.emissiveIntensity).toBeLessThan(0.5);

      rm.dispose();
    });

    it('grounds piers to actual off-centerline terrain and automatically builds Straddle-Bent Portal Piers clearing lower asphalt', () => {
      const scene = new THREE.Scene();
      const terrain = new Terrain(scene, 400, 64);
      // Create a deep off-centerline valley (|x| >= 6 -> -3.0m) while centerline x=0 stays 0m
      const posAttr = terrain.mesh.geometry.attributes.position as THREE.BufferAttribute;
      for (let i = 0; i < posAttr.count; i++) {
        const vx = posAttr.getX(i);
        if (Math.abs(vx) >= 6) {
          posAttr.setY(i, -3.0);
        }
      }
      posAttr.needsUpdate = true;
      terrain.syncChunksFromHeightmap();
      const rm = new RoadManager(scene);
      rm.terrain = terrain;

      // Ground road along x = 0 (parallel/underneath the flyover corridor to force Straddle-Bent portal piers)
      rm.addRoad(new THREE.Vector3(0, 0, -60), new THREE.Vector3(0, 0, 60), 'local', undefined, {
        skipAnimation: true,
        elevationOffset: 0,
      });

      const flyover = rm.addRoad(
        new THREE.Vector3(0, 0, -55),
        new THREE.Vector3(0, 0, 55),
        'collector',
        undefined,
        { skipAnimation: true, elevationOffset: 6.5 }
      )!;
      const group = rm.getEdgeGroup(flyover.id)!;
      expect(group).toBeTruthy();

      let straddleCount = 0;
      let straddleBeamCount = 0;
      const straddleLegs: THREE.Mesh[] = [];
      group.traverse((obj) => {
        if (obj.name.startsWith('FlyoverStraddleBent_')) straddleCount++;
        if (obj.name.startsWith('FlyoverStraddleBeam_')) straddleBeamCount++;
        if (obj.name.startsWith('FlyoverStraddleLeg_')) straddleLegs.push(obj as THREE.Mesh);
      });
      expect(straddleCount).toBeGreaterThanOrEqual(1);
      expect(straddleBeamCount).toBeGreaterThanOrEqual(1);
      expect(straddleLegs.length).toBeGreaterThanOrEqual(2);

      // Verify off-centerline leg bottoms actually extend down to the -3.0m valley terrain footing
      for (const leg of straddleLegs) {
        leg.geometry.computeBoundingBox();
        const legBottomY = leg.position.y + (leg.geometry.boundingBox?.min.y ?? 0);
        const expectedTerrainY = terrain.getHeightAt(leg.position.x, leg.position.z);
        expect(legBottomY).toBeLessThanOrEqual(expectedTerrainY - 0.5);
      }

      // Zero pier footprints inside lower road asphalt
      const recordedPiers = (group.userData.flyoverPiers || []) as Array<{
        x: number;
        z: number;
        radius: number;
        isStraddleBent: boolean;
      }>;
      expect(recordedPiers.length).toBeGreaterThan(0);
      for (const pier of recordedPiers) {
        expect(rm.isPierFootprintOnLowerRoad(pier.x, pier.z, pier.radius, 6.5, flyover.id)).toBe(false);
        expect(isPointOnGroundRoadCorridor(rm, pier.x, pier.z, 0.05)).toBe(false);
      }

      terrain.dispose();
      rm.dispose();
    });

    it('auto-builds Cable-Stayed superstructures for >70m single spans AND multi-segment degree-2 elevated chains, and cleans up on removal', () => {
      const scene = new THREE.Scene();
      const rm = new RoadManager(scene);

      // 1. Single >70m span (95m at +12.5m) over a 0m road
      rm.addRoad(new THREE.Vector3(0, 0, -40), new THREE.Vector3(0, 0, 40), 'arterial', undefined, {
        skipAnimation: true,
        elevationOffset: 0,
      });
      const longSpan = rm.addRoad(
        new THREE.Vector3(-48, 0, 0),
        new THREE.Vector3(48, 0, 0),
        'collector',
        undefined,
        { skipAnimation: true, elevationOffset: 12.5 }
      )!;
      const csGroup = rm.getEdgeGroup(longSpan.id)!;
      expect(csGroup.userData.hasCableStayed).toBe(true);
      expect(csGroup.userData.cableStayedPylonCount).toBeGreaterThanOrEqual(1);
      expect(csGroup.userData.cableStayedCableCount).toBeGreaterThanOrEqual(8);
      expect(csGroup.getObjectByName('FlyoverCableStayedGroup')).toBeTruthy();

      let towerCount = 0;
      let cableCount = 0;
      let beaconCount = 0;
      csGroup.traverse((obj) => {
        if (obj.name.startsWith('FlyoverPylonTower_')) towerCount++;
        if (obj.name.startsWith('FlyoverStayCable_')) cableCount++;
        if (obj.name.startsWith('FlyoverPylonBeacon_')) beaconCount++;
      });
      expect(towerCount).toBeGreaterThanOrEqual(2);
      expect(cableCount).toBeGreaterThanOrEqual(8);
      expect(beaconCount).toBeGreaterThanOrEqual(2);

      // Pylon foundation piers clear lower road asphalt
      const csPiers = (csGroup.userData.flyoverPiers || []) as Array<{ x: number; z: number; radius: number }>;
      for (const p of csPiers) {
        expect(rm.isPierFootprintOnLowerRoad(p.x, p.z, p.radius, 12.5, longSpan.id)).toBe(false);
      }

      // 2. Multi-segment degree-2 chain (45m + 45m = 90m > 70m at +6.5m)
      const segA = rm.addRoad(
        new THREE.Vector3(-45, 0, 45),
        new THREE.Vector3(0, 0, 45),
        'collector',
        undefined,
        { skipAnimation: true, elevationOffset: 6.5 }
      )!;
      const segB = rm.addRoad(
        new THREE.Vector3(0, 0, 45),
        new THREE.Vector3(45, 0, 45),
        'collector',
        undefined,
        { skipAnimation: true, elevationOffset: 6.5 }
      )!;

      const chainEdges = rm.collectConnectedElevatedChainEdges(segA.id);
      expect(chainEdges.length).toBe(2);

      const gA = rm.getEdgeGroup(segA.id)!;
      const gB = rm.getEdgeGroup(segB.id)!;
      const hostedCount = (gA.userData.hasCableStayed ? 1 : 0) + (gB.userData.hasCableStayed ? 1 : 0);
      expect(hostedCount).toBe(1);

      // Removing one segment drops remaining length to 45m <= 70m and cleans up Cable-Stayed superstructure
      rm.removeRoad(segA.id);
      const gBAfter = rm.getEdgeGroup(segB.id)!;
      expect(gBAfter.userData.hasCableStayed).toBe(false);
      expect(gBAfter.getObjectByName('FlyoverCableStayedGroup')).toBeFalsy();

      rm.dispose();
    });
  });

  describe('R3 — Multi-Layer [F] Driving, Elastic Parapet Bounce, Pedestrians, WASM/TS 3D Traffic & Persistence', () => {
    it('disambiguates 0m vs +6.5m vs +12.5m surfaces even with WASM attached & enforces 2.6m reachability guard on 0m grass', () => {
      const scene = new THREE.Scene();
      const rm = new RoadManager(scene);
      rm.attachWasmCore(WasmCoreBridge.getShared());

      rm.addRoad(new THREE.Vector3(-60, 0, 0), new THREE.Vector3(60, 0, 0), 'arterial', undefined, {
        skipAnimation: true,
        elevationOffset: 0,
      });
      rm.addRoad(new THREE.Vector3(0, 0, -60), new THREE.Vector3(0, 0, 60), 'collector', undefined, {
        skipAnimation: true,
        elevationOffset: 6.5,
      });
      rm.addRoad(new THREE.Vector3(-60, 0, 0), new THREE.Vector3(60, 0, 0), 'collector', undefined, {
        skipAnimation: true,
        elevationOffset: 12.5,
      });

      const layers = rm.getAllRoadSurfaceInfosAt(0, 0);
      expect(layers.length).toBe(3);
      expect(layers[0].asphaltY).toBeCloseTo(0.1, 1);
      expect(layers[1].asphaltY).toBeCloseTo(6.6, 1);
      expect(layers[2].asphaltY).toBeCloseTo(12.6, 1);

      // Multi-layer disambiguation via referenceY (WASM 2D fast-path bypassed)
      expect(rm.getRoadSurfaceInfoAt(0, 0, undefined, 0.2)!.asphaltY).toBeCloseTo(0.1, 1);
      expect(rm.getRoadSurfaceInfoAt(0, 0, undefined, 6.5)!.asphaltY).toBeCloseTo(6.6, 1);
      expect(rm.getRoadSurfaceInfoAt(0, 0, undefined, 12.5)!.asphaltY).toBeCloseTo(12.6, 1);

      // FirstPersonController: driving on 0m grass under a +6.5m flyover (no 0m road at z=30) must NOT snap up to +6.5m
      const cam = new THREE.PerspectiveCamera(60, 16 / 9, 0.3, 1000);
      const fp = new FirstPersonController(cam, createMockDomElement());
      fp.setEngine({ scene, roadManager: rm, terrain: null, buildingManager: null } as any);

      // Under +6.5m flyover at (0, 30) where there is ONLY grass at 0m
      fp.position.set(0, 1.65, 30);
      fp.setDrivingMode(true);
      expect(fp.isDrivingMode).toBe(true);
      expect(fp.activeVehiclePhysics.position.y).toBeLessThan(0.5);
      fp.exitVehicle(false);

      // Elevated spawn/exit on +6.5m deck at (0, 30) keeps player at +6.5m deck height
      fp.enterVehicle(
        {
          kind: 'sedan',
          colorHex: 0xffffff,
          position: new THREE.Vector3(0, 6.6, 30),
          headingYaw: 0,
        },
        false
      );
      expect(fp.activeVehiclePhysics.position.y).toBeCloseTo(6.6, 1);
      // Driving forward along +6.5m deck stays at ~6.6m
      fp.activeVehiclePhysics.step(
        0.05,
        { throttle: 1, brakeReverse: 0, steer: 0, boost: false, handbrake: false },
        {
          sampleGroundY: (x, z) => (fp as any).sampleDriveGroundY(x, z, fp.activeVehiclePhysics.position.y),
          canMoveTo: () => true,
        }
      );
      expect(fp.activeVehiclePhysics.position.y).toBeGreaterThan(6.0);
      fp.exitVehicle(false);
      fp.dispose();
      rm.dispose();
    });

    it('enforces elastic parapet collision bounce keeping high-speed drifting vehicles inside elevated decks & degree-2 ramp joints', () => {
      const scene = new THREE.Scene();
      const rm = new RoadManager(scene);

      // Degree-2 smooth continuation: 0m->+6.5m ramp joined to +6.5m flyover at (0, 0)
      rm.addRoad(new THREE.Vector3(0, 0, -50), new THREE.Vector3(0, 0, 0), 'collector', undefined, {
        skipAnimation: true,
        startElevationOffset: 0,
        endElevationOffset: 6.5,
      });
      rm.addRoad(new THREE.Vector3(0, 0, 0), new THREE.Vector3(0, 0, 60), 'collector', undefined, {
        skipAnimation: true,
        elevationOffset: 6.5,
      });

      // Parapet stays closed even right on the degree-2 joint at (0, 0)
      const jointHit = rm.resolveElevatedParapetCollision(12.0, 0, 6.6, 0.9);
      expect(jointHit).toBeTruthy();
      expect(jointHit!.collided).toBe(true);

      // DrivableVehiclePhysics slams diagonally toward +X parapet at high speed on +6.5m flyover
      const phys = new DrivableVehiclePhysics();
      phys.mount({
        kind: 'sedan',
        colorHex: 0xffffff,
        position: new THREE.Vector3(4.5, 6.6, 25),
        headingYaw: Math.PI * 0.25, // 45 deg diagonal into +X parapet
      });
      phys.forwardSpeed = 24.0;
      phys.lateralSpeed = 6.0;

      const env = {
        sampleGroundY: (x: number, z: number) =>
          rm.getRoadSurfaceInfoAt(x, z, undefined, phys.position.y)?.asphaltY ?? 6.6,
        canMoveTo: () => true,
        resolveParapetCollision: (x: number, z: number, y: number, hw: number) =>
          rm.resolveElevatedParapetCollision(x, z, y, hw),
      };

      for (let i = 0; i < 60; i++) {
        phys.step(0.016, { throttle: 1, brakeReverse: 0, steer: 0, boost: false, handbrake: true }, env);
      }

      // Vehicle must stay strictly inside elevated deck (never fall off to 0m) and trigger bounce trauma
      expect(phys.position.x).toBeLessThan(9.5);
      expect(phys.position.y).toBeGreaterThan(6.0);
      expect(phys.cameraTrauma).toBeGreaterThan(0);

      rm.dispose();
    });

    it('locks pedestrian surface selection & vehicle hijack check to matching vertical tier (|Δy| <= 2.8m)', () => {
      const scene = new THREE.Scene();
      const rm = new RoadManager(scene);
      rm.addRoad(new THREE.Vector3(-40, 0, 0), new THREE.Vector3(40, 0, 0), 'arterial', undefined, {
        skipAnimation: true,
        elevationOffset: 0,
      });
      rm.addRoad(new THREE.Vector3(0, 0, -40), new THREE.Vector3(0, 0, 40), 'collector', undefined, {
        skipAnimation: true,
        elevationOffset: 6.5,
      });

      const cam = new THREE.PerspectiveCamera(60, 16 / 9, 0.3, 1000);
      const fp = new FirstPersonController(cam, createMockDomElement());
      fp.setEngine({ scene, roadManager: rm, terrain: null, buildingManager: null } as any);

      // Standing at 0m under +6.5m flyover -> sampleGroundHeight stays on 0m
      fp.position.set(0, 1.65, 0);
      const sampleBelow = (fp as any).sampleGroundHeight(0, 0, false, true);
      expect(sampleBelow.y).toBeLessThan(1.0);

      // Parked vehicle on +6.5m flyover is NOT hijackable by a pedestrian standing at 0m directly beneath
      const traffic = new AmbientTrafficSystem(scene, rm.graph, null, 24);
      traffic.agents = [];
      traffic.parkVehicle({
        kind: 'mpv',
        colorHex: 0xffffff,
        position: new THREE.Vector3(0, 6.6, 0),
        headingYaw: 0,
      });
      expect(traffic.findNearestEnterableVehicle(new THREE.Vector3(0, 1.65, 0), 8.0)).toBeNull();
      expect(traffic.findNearestEnterableVehicle(new THREE.Vector3(0, 8.1, 0), 8.0)).toBeTruthy();

      traffic.dispose();
      fp.dispose();
      rm.dispose();
    });

    it('runs real WASM ABI 560 TrafficKernel with 3D smoothstep Y, free overpass crossing (|yA - yB| > 3.5m), & excludes elevated APILL', () => {
      expect(WasmCoreBridge.EXPECTED_ABI_VERSION).toBe(560);
      const core = WasmCoreBridge.getShared()!;
      expect(core.exports.arscity_core_version()).toBe(560);
      expect(core.exports.traffic_transform_stride?.()).toBe(9);
      expect(typeof core.exports.traffic_set_node_elevation).toBe('function');
      expect(typeof core.exports.traffic_set_edge_elevation).toBe('function');

      const scene = new THREE.Scene();
      const rm = new RoadManager(scene);

      // 0m E-W ground arterial + N-S ground collector (4-way junction at 0,0 -> eligible for APILL)
      rm.addRoad(new THREE.Vector3(-80, 0, 0), new THREE.Vector3(80, 0, 0), 'arterial', undefined, {
        skipAnimation: true,
        elevationOffset: 0,
      });
      rm.addRoad(new THREE.Vector3(0, 0, -80), new THREE.Vector3(0, 0, 80), 'collector', undefined, {
        skipAnimation: true,
        elevationOffset: 0,
      });

      // Elevated +6.5m 4-way junction at (40, 40) -> NOT eligible for APILL
      rm.addRoad(new THREE.Vector3(10, 0, 40), new THREE.Vector3(70, 0, 40), 'collector', undefined, {
        skipAnimation: true,
        elevationOffset: 6.5,
      });
      rm.addRoad(new THREE.Vector3(40, 0, 10), new THREE.Vector3(40, 0, 70), 'collector', undefined, {
        skipAnimation: true,
        elevationOffset: 6.5,
      });
      const elevJunctionNode = rm.graph.findClosestNode(new THREE.Vector3(40, 0, 40), 2.0, 6.5)!;
      expect(isEligibleApillIntersection(elevJunctionNode, rm.graph)).toBe(false);

      const signalSys = new TrafficSignalSystem(scene);
      const signalCount = signalSys.rebuildFromGraph(rm.graph, null, rm.masterGroup);
      expect(signalCount).toBe(1); // Only the 0m junction gets APILL
      // High referenceY (+6.5m) ignores 0m signal stop query
      expect(signalSys.isVehicleApproachingStopSignal(-8, 0, 1, 0, 7.5, 6.6)).toBe(false);

      // Ramp (0m -> +6.5m) + Elevated flyover (+6.5m) crossing 0m arterial at (0, 0)
      rm.addRoad(new THREE.Vector3(-60, 0, 0), new THREE.Vector3(-20, 0, 0), 'collector', undefined, {
        skipAnimation: true,
        startElevationOffset: 0,
        endElevationOffset: 6.5,
      });
      const flyEdge = rm.addRoad(
        new THREE.Vector3(-20, 0, 0),
        new THREE.Vector3(60, 0, 0),
        'collector',
        undefined,
        { skipAnimation: true, elevationOffset: 6.5 }
      )!;

      const traffic = new AmbientTrafficSystem(scene, rm.graph, null, 48);
      traffic.attachWasmCore(core);
      traffic.setTrafficSignalSystem(signalSys);
      traffic.setEnabled(true);
      traffic.rebuildAgents();
      expect(traffic.isUsingWasm()).toBe(true);

      // Elevate player obstacle at (0, 0.1, 0) -> vehicles overhead on +6.5m must NOT stop for 0m obstacle
      traffic.setPlayerVehicleObstacle({
        position: new THREE.Vector3(0, 0.1, 0),
        forward: new THREE.Vector3(1, 0, 0),
        speed: 0,
        halfLength: 2.2,
        halfWidth: 0.9,
      });

      for (let i = 0; i < 40; i++) {
        traffic.update(0.05);
      }

      const flyAgents = traffic.agents.filter((a) => a.edgeId === flyEdge.id);
      expect(flyAgents.length).toBeGreaterThan(0);
      expect(flyAgents.every((a) => a.position.y > 5.8)).toBe(true);

      // Verify InstancedMesh GPU matrices actually preserve elevated Y > 5.8m (never flattened to 0m)
      const tmpMat = new THREE.Matrix4();
      const tmpPos = new THREE.Vector3();
      let maxGpuY = 0;
      for (const type of ['hatchback', 'mpv', 'sedan', 'shuttle', 'compact_scooter', 'maxi_scooter'] as const) {
        const mesh = traffic.archetypeMeshes[type].body;
        for (let k = 0; k < mesh.count; k++) {
          mesh.getMatrixAt(k, tmpMat);
          tmpPos.setFromMatrixPosition(tmpMat);
          if (tmpPos.y > maxGpuY) maxGpuY = tmpPos.y;
        }
      }
      expect(maxGpuY).toBeGreaterThan(5.8);

      traffic.dispose();
      signalSys.dispose();
      rm.dispose();
    });

    it('preserves +6.5m/+12.5m elevation & legacy +6m/omitted saves in CitySerializer and Undo/Redo + ramp flip', () => {
      const sceneA = new THREE.Scene();
      const rmA = new RoadManager(sceneA);
      const engA = createSerializerEngine(rmA);

      // AddRoadCommand with +12.5m
      const addCmd = new AddRoadCommand(
        engA,
        new THREE.Vector3(-40, 0, 0),
        new THREE.Vector3(40, 0, 0),
        'collector',
        undefined,
        { elevationOffset: 12.5, startElevationOffset: 6.5, endElevationOffset: 12.5 }
      );
      addCmd.execute();
      const created = Array.from(rmA.graph.edges.values())[0];
      expect(created.elevationOffset).toBe(12.5);
      expect(created.startElevationOffset).toBe(6.5);
      expect(created.endElevationOffset).toBe(12.5);

      // Undo & Redo AddRoadCommand
      addCmd.undo();
      expect(rmA.graph.edges.size).toBe(0);
      addCmd.redo();
      expect(rmA.graph.edges.size).toBe(1);
      const reCreated = Array.from(rmA.graph.edges.values())[0];
      expect(reCreated.elevationOffset).toBe(12.5);
      expect(reCreated.startElevationOffset).toBe(6.5);
      expect(reCreated.endElevationOffset).toBe(12.5);

      // RemoveRoadCommand undo preserves elevation
      const remCmd = new RemoveRoadCommand(engA, reCreated.id);
      remCmd.execute();
      expect(rmA.graph.edges.size).toBe(0);
      remCmd.undo();
      expect(rmA.graph.edges.size).toBe(1);
      const afterRemUndo = Array.from(rmA.graph.edges.values())[0];
      expect(afterRemUndo.startElevationOffset).toBe(6.5);
      expect(afterRemUndo.endElevationOffset).toBe(12.5);

      // DemolishCommand undo preserves elevation
      const demoCmd = new DemolishCommand(engA, 'road', afterRemUndo.id);
      expect(demoCmd.execute()).toBe(true);
      expect(rmA.graph.edges.size).toBe(0);
      expect(demoCmd.undo()).toBe(true);
      expect(rmA.graph.edges.size).toBe(1);
      const afterDemoUndo = Array.from(rmA.graph.edges.values())[0];
      expect(afterDemoUndo.startElevationOffset).toBe(6.5);
      expect(afterDemoUndo.endElevationOffset).toBe(12.5);

      // Round-trip via CitySerializer
      const saved = CitySerializer.serialize(engA, 'Uji Layang v12');
      const sceneB = new THREE.Scene();
      const rmB = new RoadManager(sceneB);
      const engB = createSerializerEngine(rmB);
      expect(CitySerializer.deserialize(engB, saved).success).toBe(true);
      const loadedEdge = Array.from(rmB.graph.edges.values())[0];
      expect(loadedEdge.elevationOffset).toBe(12.5);
      expect(loadedEdge.startElevationOffset).toBe(6.5);
      expect(loadedEdge.endElevationOffset).toBe(12.5);

      // Backward compatibility: legacy +6m and omitted elevationOffset
      const legacySave: any = {
        version: '2.0.0',
        cityTitle: 'Legacy',
        timestamp: Date.now(),
        environment: { timeOfDay: 12, dayOfYear: 172, weather: 'clear' },
        roads: {
          nodes: [
            { id: 'n1', x: -30, y: 0, z: 20, connectedEdgeIds: ['e_legacy'] },
            { id: 'n2', x: 30, y: 0, z: 20, connectedEdgeIds: ['e_legacy'], elevationOffset: 6 },
            { id: 'n3', x: -30, y: 0, z: -20, connectedEdgeIds: ['e_ground'] },
            { id: 'n4', x: 30, y: 0, z: -20, connectedEdgeIds: ['e_ground'] },
          ],
          edges: [
            {
              id: 'e_legacy',
              startNodeId: 'n1',
              endNodeId: 'n2',
              type: 'collector',
              controlPoints: [[-30, 0, 20], [30, 0, 20]],
              length: 60,
              elevationOffset: 6,
              startElevationOffset: 0,
              endElevationOffset: 6,
              isFlyover: true,
              isRamp: true,
            },
            {
              id: 'e_ground',
              startNodeId: 'n3',
              endNodeId: 'n4',
              type: 'local',
              controlPoints: [[-30, 0, -20], [30, 0, -20]],
              length: 60,
            },
          ],
        },
        buildings: [],
        lots: [],
        landscape: [],
      };
      const sceneC = new THREE.Scene();
      const rmC = new RoadManager(sceneC);
      const engC = createSerializerEngine(rmC);
      expect(CitySerializer.deserialize(engC, legacySave).success).toBe(true);
      expect(rmC.graph.edges.get('e_legacy')?.elevationOffset).toBe(6);
      expect(rmC.graph.edges.get('e_ground')?.elevationOffset ?? 0).toBe(0);

      // ContextualObjectPill swaps startElevationOffset / endElevationOffset on ramp flip
      const pillSrc = fs.readFileSync(
        path.resolve('src/ui/components/ContextualObjectPill.tsx'),
        'utf8'
      );
      expect(pillSrc).toContain('selectedRoad.startElevationOffset = prevEndElev ?? 0');
      expect(pillSrc).toContain('selectedRoad.endElevationOffset = prevStartElev ?? 0');

      rmA.dispose();
      rmB.dispose();
      rmC.dispose();
    });
  });

  describe('R4 & R5 — Simpang Layang Nusantara Preset, Design Hygiene & Protected Files', () => {
    it('loads Koridor Simpang Layang Nusantara with Lv.2 Cable-Stayed (>70m), Lv.1 Straddle-Bent, 0 piers in lower asphalt, and >=36m ramps', () => {
      const data = createSimpangLayangMapData();
      expect(data.cityTitle).toBe('Koridor Simpang Layang Nusantara');

      // All ramp edges in preset must be >= 36m (gentle slope)
      const rampEdges = data.roads.edges.filter(
        (e) =>
          Math.abs((e.startElevationOffset ?? 0) - (e.endElevationOffset ?? 0)) > 0.5
      );
      expect(rampEdges.length).toBeGreaterThanOrEqual(4);
      for (const r of rampEdges) {
        expect(r.length).toBeGreaterThanOrEqual(36);
      }

      const scene = new THREE.Scene();
      const rm = new RoadManager(scene);
      const eng = createSerializerEngine(rm);
      const res = CitySerializer.deserialize(eng, data);
      expect(res.success).toBe(true);

      // Verify Lv.2 Cable-Stayed main span (>70m, +12.5m)
      const lv2Group = rm.getEdgeGroup('edge_l2_main')!;
      expect(lv2Group).toBeTruthy();
      expect(lv2Group.userData.hasCableStayed).toBe(true);
      expect(lv2Group.userData.cableStayedPylonCount).toBeGreaterThanOrEqual(2);
      expect(lv2Group.userData.cableStayedCableCount).toBeGreaterThanOrEqual(16);

      // Verify Lv.1 N-S flyover (+6.5m) generates Straddle-Bent over central Bundaran / arterials
      let straddleCount = 0;
      for (const eid of ['edge_l1_ns_1', 'edge_l1_ns_2', 'edge_l1_ns_3']) {
        const g = rm.getEdgeGroup(eid);
        g?.traverse((obj) => {
          if (obj.name.startsWith('FlyoverStraddleBent_')) straddleCount++;
        });
      }
      expect(straddleCount).toBeGreaterThanOrEqual(1);

      // Zero pier footprints inside any lower road asphalt across the entire preset
      for (const edge of rm.graph.edges.values()) {
        const g = rm.getEdgeGroup(edge.id);
        const piers = (g?.userData?.flyoverPiers || []) as Array<{
          x: number;
          z: number;
          radius: number;
        }>;
        const elev = edge.elevationOffset ?? 0;
        for (const p of piers) {
          expect(rm.isPierFootprintOnLowerRoad(p.x, p.z, p.radius, elev, edge.id)).toBe(false);
        }
      }

      // WorldHubModal exposes spotlight card & button
      const hubSrc = fs.readFileSync(
        path.resolve('src/ui/components/WorldHubModal.tsx'),
        'utf8'
      );
      expect(hubSrc).toContain('worldhub-preset-simpang-layang');
      expect(hubSrc).toContain('Koridor Simpang Layang Nusantara');
      expect(hubSrc).toContain('Buka Simpang Layang');

      rm.dispose();
    });

    it('contains zero Unicode emojis in src/ and electron/', () => {
      const emojiRegex = /[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/u;
      const walk = (dir: string, out: string[] = []): string[] => {
        if (!fs.existsSync(dir)) return out;
        for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
          const full = path.join(dir, entry.name);
          if (entry.isDirectory()) walk(full, out);
          else if (/\.(ts|tsx|js|jsx|cjs|mjs)$/.test(entry.name)) out.push(full);
        }
        return out;
      };
      const files = [...walk(path.resolve('src')), ...walk(path.resolve('electron'))];
      const violations: string[] = [];
      for (const f of files) {
        const content = fs.readFileSync(f, 'utf8');
        if (emojiRegex.test(content)) {
          violations.push(path.relative(process.cwd(), f));
        }
      }
      expect(violations).toEqual([]);
    });
  });
});
