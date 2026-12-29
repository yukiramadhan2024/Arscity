import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { applyWindShader, applyFoliageSubsurfaceShader } from '../materials/WindShader';
import { MaterialLibrary } from '../materials/MaterialLibrary';
import { ProceduralTextureGen } from '../materials/ProceduralTextureGen';
import { AestheticLandscapeBuilder } from '../world/AestheticLandscapeBuilder';
import { ROAD_PROFILES, type RoadEdge, type RoadProfile } from './RoadTypes';
import type { RoadGraph } from './RoadGraph';
import type { RoadManager } from './RoadManager';
import type { Terrain } from '../world/Terrain';
import { blenderAssetManager } from '../assets/BlenderAssetManager';
import type { InstancedWorldBatcher } from '../world/InstancedWorldBatcher';
import { WasmCoreBridge } from '../wasm/WasmCoreBridge';
import { WasmGeometryBridge, ArenaBufferViews } from '../wasm/WasmGeometryBridge';
import { InteriorInteractiveSystem } from '../buildings/InteriorInteractiveSystem';

export interface RoadPropPlacementContext {
  edge: RoadEdge;
  profile: RoadProfile;
  graph: RoadGraph;
  group: THREE.Group;
  points: THREE.Vector3[];
  normals: THREE.Vector3[];
  distances: number[];
  effectiveGroundY: number[];
  isBridgeSample?: boolean[];
  segments: number;
  startRadius: number;
  endRadius: number;
  roadManager?: RoadManager;
  terrain?: Terrain;
  sidewalkStepAboveAsphalt?: number;
}

export class RoadPropPlacer {
  public static readonly STREETLIGHT_POLE_TOP_Y = 5.24;
  public static readonly BULB_LOCAL_OFFSET = new THREE.Vector3(0, 5.04, 1.0); // poleTopY - 0.2m

  private static lightPoleGeom: THREE.BufferGeometry | null = null;
  private static lightPoleMat: THREE.MeshStandardMaterial | null = null;
  private static lampGlowMat: THREE.MeshStandardMaterial | null = null;
  private static pylonBeaconMat: THREE.MeshStandardMaterial | null = null;
  private static bulbGeom: THREE.BufferGeometry | null = null;
  private static opticalHaloGeom: THREE.BufferGeometry | null = null;
  private static opticalHaloMat: THREE.MeshBasicMaterial | null = null;
  private static groundPoolGeom: THREE.BufferGeometry | null = null;
  private static groundPoolMat: THREE.MeshBasicMaterial | null = null;
  private static currentNightGlowFactor: number = 0;
  private static currentWetnessFactor: number = 0;
  private static registeredGlowMeshes: Set<THREE.Object3D> = new Set();
  private static registeredRainHideMeshes: Set<THREE.Object3D> = new Set();

  private static treeTrunkGeom: THREE.BufferGeometry | null = null;
  private static treeTrunkMat: THREE.MeshStandardMaterial | null = null;
  private static treeFoliageGeom: THREE.BufferGeometry | null = null;
  private static treeFoliageMat: THREE.MeshStandardMaterial | null = null;

  private static bollardPostGeom: THREE.BufferGeometry | null = null;
  private static bollardGlowGeom: THREE.BufferGeometry | null = null;
  private static bollardPostMat: THREE.MeshStandardMaterial | null = null;
  private static bollardGlowMat: THREE.MeshBasicMaterial | null = null;

  private static benchWoodGeom: THREE.BufferGeometry | null = null;
  private static benchIronGeom: THREE.BufferGeometry | null = null;
  private static benchWoodMat: THREE.MeshStandardMaterial | null = null;
  private static benchIronMat: THREE.MeshStandardMaterial | null = null;
  private static proceduralLightPoleGeom: THREE.BufferGeometry | null = null;
  private static proceduralBenchWoodGeom: THREE.BufferGeometry | null = null;
  private static proceduralBenchIronGeom: THREE.BufferGeometry | null = null;

  private static planterSoilGeom: THREE.BufferGeometry | null = null;
  private static planterCurbGeom: THREE.BufferGeometry | null = null;
  private static planterSoilMat: THREE.MeshStandardMaterial | null = null;
  private static planterCurbMat: THREE.MeshStandardMaterial | null = null;

  // Arscity v7.0 Sidewalk Micro-Storytelling Props (Terracotta Planter Pots & Architectural Street Bins)
  private static potTerracottaGeom: THREE.BufferGeometry | null = null;
  private static potFoliageGeom: THREE.BufferGeometry | null = null;
  private static potTerracottaMat: THREE.MeshStandardMaterial | null = null;
  private static potFoliageMat: THREE.MeshStandardMaterial | null = null;
  private static streetBinGeom: THREE.BufferGeometry | null = null;
  private static streetBinMat: THREE.MeshStandardMaterial | null = null;

  // Arscity v8.7 Rich GPU-Instanced Median & Streetscape Dressing (0 FPS drop)
  private static medianShrubLeafGeom: THREE.BufferGeometry | null = null;
  private static medianShrubBloomGeom: THREE.BufferGeometry | null = null;
  private static medianShrubCurbGeom: THREE.BufferGeometry | null = null;
  private static medianShrubLeafMat: THREE.MeshStandardMaterial | null = null;
  private static medianShrubBloomMat: THREE.MeshStandardMaterial | null = null;
  private static medianPalmTrunkGeom: THREE.BufferGeometry | null = null;
  private static medianPalmFrondGeom: THREE.BufferGeometry | null = null;
  private static medianPalmTrunkMat: THREE.MeshStandardMaterial | null = null;
  private static medianPalmFrondMat: THREE.MeshStandardMaterial | null = null;
  private static bikeRackGeom: THREE.BufferGeometry | null = null;
  private static bikeRackMat: THREE.MeshStandardMaterial | null = null;
  private static streetSignPostGeom: THREE.BufferGeometry | null = null;
  private static streetSignBoardGeom: THREE.BufferGeometry | null = null;
  private static streetSignBoardMat: THREE.MeshStandardMaterial | null = null;
  private static cafeWoodGeom: THREE.BufferGeometry | null = null;
  private static cafeCanopyGeom: THREE.BufferGeometry | null = null;
  private static cafeCanopyMat: THREE.MeshStandardMaterial | null = null;
  private static stringLightWireGeom: THREE.BufferGeometry | null = null;
  private static stringLightBulbGeom: THREE.BufferGeometry | null = null;
  private static stringLightWireMat: THREE.MeshStandardMaterial | null = null;
  private static stringLightBulbMat: THREE.MeshStandardMaterial | null = null;

  private static placedPropsByEdge = new Map<string, Array<{ x: number; z: number; r: number }>>();
  private static streetLightsByEdge = new Map<string, Array<{ x: number; y: number; z: number }>>();
  private static registeredBenchSeatIdsByEdge = new Map<string, string[]>();

  /**
   * Returns true if (x, z) is within `clearanceM` of any placed roadside pole, tree, bench, or bollard.
   */
  public static isPointNearRoadProp(x: number, z: number, clearanceM: number = 3.0): boolean {
    for (const props of RoadPropPlacer.placedPropsByEdge.values()) {
      for (let i = 0; i < props.length; i++) {
        const p = props[i];
        const minR = clearanceM + p.r;
        const dx = x - p.x;
        const dz = z - p.z;
        if (dx * dx + dz * dz < minR * minR) return true;
      }
    }
    return false;
  }

  /**
   * Returns a flat snapshot of all placed roadside prop obstacle circles (poles, trees, bollards, benches, cafe tables)
   * so pedestrian simulation can smoothly steer around physical streetscape furniture.
   */
  public static getPlacedPropObstacles(): Array<{ x: number; z: number; r: number }> {
    const out: Array<{ x: number; z: number; r: number }> = [];
    for (const props of RoadPropPlacer.placedPropsByEdge.values()) {
      for (let i = 0; i < props.length; i++) {
        out.push(props[i]);
      }
    }
    return out;
  }

  /**
   * Fills `out` with up to `maxCount` nearest real streetlight luminaire world positions
   * around `(x, z)` so nighttime flood reflections track real streetlamps along the camera's corridor.
   */
  public static getNearestStreetLights(
    x: number,
    z: number,
    maxCount: number,
    out: THREE.Vector3[]
  ): number {
    const cap = Math.min(maxCount, out.length);
    if (cap <= 0 || RoadPropPlacer.streetLightsByEdge.size === 0) return 0;

    const topDistSq: number[] = [];
    const topItems: Array<{ x: number; y: number; z: number }> = [];

    for (const lamps of RoadPropPlacer.streetLightsByEdge.values()) {
      for (let i = 0; i < lamps.length; i++) {
        const lp = lamps[i];
        const dx = lp.x - x;
        const dz = lp.z - z;
        const dSq = dx * dx + dz * dz;
        if (dSq > 140 * 140) continue;

        if (topItems.length < cap) {
          topItems.push(lp);
          topDistSq.push(dSq);
        } else {
          let worstIdx = 0;
          for (let j = 1; j < cap; j++) {
            if (topDistSq[j] > topDistSq[worstIdx]) worstIdx = j;
          }
          if (dSq < topDistSq[worstIdx]) {
            topItems[worstIdx] = lp;
            topDistSq[worstIdx] = dSq;
          }
        }
      }
    }

    for (let i = 0; i < topItems.length; i++) {
      out[i].set(topItems[i].x, topItems[i].y, topItems[i].z);
    }
    return topItems.length;
  }

  public static clearEdgeProps(edgeId?: string): void {
    const iis = InteriorInteractiveSystem.getInstance();
    if (edgeId) {
      RoadPropPlacer.placedPropsByEdge.delete(edgeId);
      RoadPropPlacer.streetLightsByEdge.delete(edgeId);
      const seatIds = RoadPropPlacer.registeredBenchSeatIdsByEdge.get(edgeId);
      if (seatIds) {
        for (const sid of seatIds) iis.seats.delete(sid);
        RoadPropPlacer.registeredBenchSeatIdsByEdge.delete(edgeId);
      }
    } else {
      RoadPropPlacer.placedPropsByEdge.clear();
      RoadPropPlacer.streetLightsByEdge.clear();
      for (const seatIds of RoadPropPlacer.registeredBenchSeatIdsByEdge.values()) {
        for (const sid of seatIds) iis.seats.delete(sid);
      }
      RoadPropPlacer.registeredBenchSeatIdsByEdge.clear();
    }
  }

  /**
   * Calculates lateral offset for corridor props (trees, lamps, bollards, benches)
   * following the mandatory formula:
   * lateralOffset = (edge.width * 0.5) + Math.max(0.8, edge.sidewalkWidth * 0.65)
   */
  public static calculateLateralOffset(width: number, sidewalkWidth: number): number {
    return (width * 0.5) + Math.max(0.8, sidewalkWidth * 0.65);
  }

  /**
   * Places streetlights, bollards, benches, shade trees, and planter pits along a road edge.
   * Ensures all props stay outside the asphalt carriageway and skips points overlapping intersecting roads.
   */
  public static placeRoadProps(ctx: RoadPropPlacementContext): void {
    const {
      edge,
      profile,
      graph,
      group,
      normals,
      effectiveGroundY,
      segments,
      startRadius,
      endRadius,
      roadManager,
      terrain
    } = ctx;

    const swWidth = profile.sidewalkWidth || 0;
    const lateralOffset = RoadPropPlacer.calculateLateralOffset(profile.width, swWidth);
    const sidewalkStep =
      ctx.sidewalkStepAboveAsphalt ?? Math.max(0.10, (profile.curbHeight || 0.16) - 0.06);

    const startNode = graph.nodes.get(edge.startNodeId);
    const endNode = graph.nodes.get(edge.endNodeId);
    const startElevOffset = edge.startElevationOffset ?? startNode?.elevationOffset ?? edge.elevationOffset ?? 0;
    const endElevOffset = edge.endElevationOffset ?? endNode?.elevationOffset ?? edge.elevationOffset ?? 0;
    const isElevatedEdge =
      startElevOffset > 0.1 || endElevOffset > 0.1 || Boolean(edge.isFlyover) || Boolean(edge.isRamp);
    const viaductHalfW = profile.width * 0.5 + (swWidth > 0 ? swWidth : 0.28);

    const sampleAtT = (
      t: number
    ): {
      norm: THREE.Vector3;
      gy: number;
      isBridge: boolean;
      elevAt: number;
      clearance: number;
      isElevatedSpan: boolean;
      hasElevatedParapet: boolean;
    } => {
      const clampedT = THREE.MathUtils.clamp(t, 0, 1);
      const exactIdx = clampedT * segments;
      const i0 = Math.min(segments, Math.floor(exactIdx));
      const i1 = Math.min(segments, i0 + 1);
      const frac = exactIdx - i0;

      const norm = new THREE.Vector3().lerpVectors(normals[i0], normals[i1], frac);
      norm.y = 0;
      if (norm.lengthSq() < 1e-6) norm.copy(normals[i0]);
      else norm.normalize();

      const gy = THREE.MathUtils.lerp(effectiveGroundY[i0], effectiveGroundY[i1], frac);
      const isBridge = Boolean(
        ctx.isBridgeSample && (ctx.isBridgeSample[i0] || (frac > 0.05 && ctx.isBridgeSample[i1]))
      );
      const smoothU = clampedT * clampedT * (3 - 2 * clampedT);
      const elevAt = startElevOffset + (endElevOffset - startElevOffset) * smoothU;
      const ptAt = graph.sampleBezier(edge.controlPoints, clampedT);
      const rawGround = terrain ? terrain.getHeightAt(ptAt.x, ptAt.z) : 0;
      const clearance = Math.max(elevAt, gy - rawGround);
      const isElevatedSpan = isElevatedEdge && (clearance >= 0.5 || elevAt >= 0.5);
      const hasElevatedParapet = isElevatedEdge && clearance >= 0.28;
      return { norm, gy, isBridge, elevAt, clearance, isElevatedSpan, hasElevatedParapet };
    };

    const checkOverlapOtherRoad = (wx: number, wz: number, margin: number, elevAtVal: number): boolean => {
      if (!roadManager) return false;
      const rmAny = roadManager as any;
      if (typeof rmAny.isPierFootprintOnLowerRoad === 'function' || elevAtVal < 2.5) {
        return rmAny.isPointOnRoadAsphalt(wx, wz, margin, edge.id, elevAtVal);
      }
      // Fallback before M1's referenceElevation parameter is merged: only check roads at matching elevation
      for (const node of graph.nodes.values()) {
        if (!graph.isJunctionNode(node.id)) continue;
        const nElev = node.elevationOffset ?? 0;
        if (Math.abs(nElev - elevAtVal) > 2.5) continue;
        let maxHalfW = 0;
        let count = 0;
        for (const eid of node.connectedEdgeIds) {
          if (eid === edge.id) continue;
          const oe = graph.edges.get(eid);
          if (!oe) continue;
          count++;
          const op = { ...ROAD_PROFILES[oe.type], ...oe.customProfile };
          maxHalfW = Math.max(maxHalfW, (op.width || 8.0) * 0.5);
        }
        if (count > 0 && Math.hypot(wx - node.position.x, wz - node.position.z) <= maxHalfW * 1.25 + margin) {
          return true;
        }
      }
      for (const oe of graph.edges.values()) {
        if (oe.id === edge.id || !oe.controlPoints || oe.controlPoints.length < 2) continue;
        const op = { ...ROAD_PROFILES[oe.type], ...oe.customProfile };
        const halfW = (op.width || 8.0) * 0.5;
        const steps = oe.controlPoints.length > 2 ? 16 : 2;
        let pA = graph.sampleBezier(oe.controlPoints, 0);
        for (let s = 1; s <= steps; s++) {
          const pB = graph.sampleBezier(oe.controlPoints, s / steps);
          const dx = pB.x - pA.x;
          const dz = pB.z - pA.z;
          const lenSq = dx * dx + dz * dz;
          if (lenSq > 1e-6) {
            const u = THREE.MathUtils.clamp(((wx - pA.x) * dx + (wz - pA.z) * dz) / lenSq, 0, 1);
            const globalT = (s - 1 + u) / steps;
            const otherElev = graph.getEdgeElevationOffsetAt(oe, globalT);
            if (Math.abs(otherElev - elevAtVal) <= 2.5) {
              const dist = Math.hypot(wx - (pA.x + u * dx), wz - (pA.z + u * dz));
              if (dist < halfW + margin) return true;
            }
          }
          pA = pB;
        }
      }
      return false;
    };

    const resolvePropY = (_wx: number, _wz: number, lerpedGy: number, _onBridge: boolean): number => {
      return lerpedGy + sidewalkStep;
    };

    // 1. Street Lights, Companion Bollards, Park Benches, Street Bins & Terracotta Planter Pots (All Instanced)
    const lightTransforms: THREE.Matrix4[] = [];
    const lightPoolTransforms: THREE.Matrix4[] = [];
    const posSidePoleAnchors: THREE.Vector3[] = [];
    const negSidePoleAnchors: THREE.Vector3[] = [];
    const bollardTransforms: THREE.Matrix4[] = [];
    const benchTransforms: THREE.Matrix4[] = [];
    const potTransforms: THREE.Matrix4[] = [];
    const binTransforms: THREE.Matrix4[] = [];
    if (profile.hasStreetLights && profile.lightSpacing > 0) {
      const poleOffset =
        profile.width * 0.5 +
        (swWidth > 0 ? Math.min(0.95, Math.max(0.55, swWidth * 0.28)) : 0.65);

      const tryPlaceStreetLight = (distAlong: number, side: 1 | -1, withSidewalkProps: boolean): void => {
        if (distAlong < startRadius + 3.0 || distAlong >= edge.length - endRadius - 3.0) return;
        const t = distAlong / edge.length;
        const pt = graph.sampleBezier(edge.controlPoints, t);
        const { norm, gy, isBridge, elevAt, isElevatedSpan, hasElevatedParapet } = sampleAtT(t);
        if (side === -1 && isBridge && swWidth <= 0 && !isElevatedEdge) return;

        const activePoleOffset = hasElevatedParapet ? viaductHalfW - 0.13 : poleOffset;
        const activePoolOffset = Math.max(0, activePoleOffset - 1.35);
        const lightPos = pt.clone().addScaledVector(norm, side * activePoleOffset);
        lightPos.y = hasElevatedParapet
          ? gy + (swWidth > 0 ? sidewalkStep : 0.02) + 0.68
          : resolvePropY(lightPos.x, lightPos.z, gy, isBridge);

        // Elevation-aware overlap check: elevated lamps are never culled by 0m ground roads underneath
        const lightOverlapsOtherRoad = checkOverlapOtherRoad(lightPos.x, lightPos.z, 0.4, elevAt);

        if (!lightOverlapsOtherRoad) {
          const m = new THREE.Matrix4();
          // +Z arm/lantern head points inward toward the road centerline (-side * norm)
          m.makeRotationY(Math.atan2(-side * norm.x, -side * norm.z));
          m.setPosition(lightPos);
          lightTransforms.push(m);
          if (!isBridge && !isElevatedSpan) {
            const baseAnchor = new THREE.Vector3(lightPos.x, lightPos.y, lightPos.z);
            if (side === 1) posSidePoleAnchors.push(baseAnchor);
            else negSidePoleAnchors.push(baseAnchor);
          }

          // Ground pool matrix sits flush on the carriageway surface under the lantern head
          const poolPos = pt.clone().addScaledVector(norm, side * activePoolOffset);
          poolPos.y = hasElevatedParapet ? gy + 0.03 : lightPos.y;

          const dt = Math.min(0.05, 1.5 / Math.max(edge.length, 1));
          const tBack = THREE.MathUtils.clamp(t - dt, 0, 1);
          const tAhead = THREE.MathUtils.clamp(t + dt, 0, 1);
          const pBack = graph.sampleBezier(edge.controlPoints, tBack);
          pBack.y = sampleAtT(tBack).gy;
          const pAhead = graph.sampleBezier(edge.controlPoints, tAhead);
          pAhead.y = sampleAtT(tAhead).gy;
          const tangentSlope = pAhead.sub(pBack);
          if (tangentSlope.lengthSq() < 1e-6) {
            tangentSlope.set(-norm.z, 0, norm.x);
          }
          tangentSlope.normalize();
          const localZ = norm.clone().setY(0).normalize();
          const localY = new THREE.Vector3().crossVectors(localZ, tangentSlope).normalize();
          if (localY.y < 0) localY.negate();
          const localX = new THREE.Vector3().crossVectors(localY, localZ).normalize();
          const pm = new THREE.Matrix4().makeBasis(localX, localY, localZ);
          pm.setPosition(poolPos);
          lightPoolTransforms.push(pm);

          // Add companion bollard light nearby on ground-level sidewalk (suppressed on elevated viaduct spans)
          if (withSidewalkProps && !isElevatedSpan && swWidth > 0 && distAlong + 6 < edge.length - endRadius - 2.0) {
            const bollardOffset = lateralOffset;
            const bollardPos = pt.clone().addScaledVector(norm, bollardOffset);
            bollardPos.y = resolvePropY(bollardPos.x, bollardPos.z, gy, isBridge);

            const bollardOverlaps = checkOverlapOtherRoad(bollardPos.x, bollardPos.z, 0.4, elevAt);

            if (!bollardOverlaps) {
              const bm = new THREE.Matrix4();
              bm.setPosition(bollardPos);
              bollardTransforms.push(bm);
            }
          }
        }
      };

      let d = Math.max(startRadius + 3.0, profile.lightSpacing * 0.5);
      while (d < edge.length - endRadius - 3.0) {
        if (isElevatedEdge) {
          // Paired dual elevated streetlights on left & right parapet shoulders
          tryPlaceStreetLight(d, 1, false);
          tryPlaceStreetLight(d, -1, false);
        } else {
          tryPlaceStreetLight(d, 1, true);
          // Stagger opposite side along the opposite curb so carriageway lanes are bathed cleanly from both edges
          tryPlaceStreetLight(d + profile.lightSpacing * 0.5, -1, false);
        }

        // Add park bench between light intervals (suppressed on elevated viaduct spans)
        if (swWidth >= 2.5 && d + profile.lightSpacing * 0.4 < edge.length - endRadius - 2.0) {
          const benchT = (d + profile.lightSpacing * 0.4) / edge.length;
          const benchBase = graph.sampleBezier(edge.controlPoints, benchT);
          const { norm: benchNorm, gy: benchGy, isBridge: benchBridge, elevAt: benchElev, isElevatedSpan: benchElevated } = sampleAtT(benchT);

          if (!benchElevated) {
            const benchOffset = lateralOffset;
            const benchPos = benchBase.clone().addScaledVector(benchNorm, benchOffset);
            benchPos.y = resolvePropY(benchPos.x, benchPos.z, benchGy, benchBridge);

            const benchOverlaps = checkOverlapOtherRoad(benchPos.x, benchPos.z, 0.4, benchElev);

            if (!benchOverlaps) {
              const rotY = Math.atan2(benchNorm.x, benchNorm.z) + Math.PI;
              const bm = new THREE.Matrix4();
              bm.makeRotationY(rotY);
              bm.setPosition(benchPos);
              benchTransforms.push(bm);

              // Pair an architectural street bin neatly beside the bench on wide sidewalks
              const binTangent = new THREE.Vector3(-benchNorm.z, 0, benchNorm.x);
              const binPos = benchPos.clone().addScaledVector(binTangent, 1.35);
              const binOverlaps = checkOverlapOtherRoad(binPos.x, binPos.z, 0.4, benchElev);
              if (!binOverlaps) {
                const binM = new THREE.Matrix4();
                binM.setPosition(binPos);
                binTransforms.push(binM);
              }
            }
          }
        }

        // Nusantara terracotta planter pots along medium-wide sidewalks for 1:1 human warmth (suppressed on elevated viaducts)
        if (swWidth >= 2.2 && d + profile.lightSpacing * 0.65 < edge.length - endRadius - 2.2) {
          const potT = (d + profile.lightSpacing * 0.65) / edge.length;
          const potBase = graph.sampleBezier(edge.controlPoints, potT);
          const { norm: potNorm, gy: potGy, isBridge: potBridge, elevAt: potElev, isElevatedSpan: potElevated } = sampleAtT(potT);
          if (!potElevated && !potBridge) {
            const potSide: 1 | -1 = Math.floor(d / Math.max(1, profile.lightSpacing)) % 2 === 0 ? 1 : -1;
            const potPos = potBase.clone().addScaledVector(potNorm, potSide * lateralOffset);
            potPos.y = resolvePropY(potPos.x, potPos.z, potGy, potBridge);
            const potOverlaps = checkOverlapOtherRoad(potPos.x, potPos.z, 0.45, potElev);
            if (!potOverlaps) {
              const potScale = 0.92 + ((Math.floor(d) * 13) % 4) * 0.06;
              const pm = new THREE.Matrix4().compose(
                potPos,
                new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), (d * 1.1) % (Math.PI * 2)),
                new THREE.Vector3(potScale, potScale, potScale)
              );
              potTransforms.push(pm);
            }
          }
        }

        d += profile.lightSpacing;
      }
    }

    // 2. Trees and Flush Tree Pits (curbside furnishing zone, strictly clear of yellow tactile strip, building walls, water & LandscapeManager trees)
    const treeTransforms: THREE.Matrix4[] = [];
    const planterTransforms: THREE.Matrix4[] = [];
    if (profile.hasTrees && profile.treeSpacing > 0 && swWidth > 0) {
      // Match RoadGeometryBuilder tactile strip inner edge so granite tree pits NEVER overlap yellow tactile paving
      const tacCenterFromCurb = swWidth >= 3.5 ? swWidth * 0.60 : swWidth >= 2.2 ? swWidth * 0.68 : swWidth * 0.46;
      const tacInnerEdgeFromCurb = tacCenterFromCurb - 0.225;
      const pitScale = swWidth >= 3.5 ? 1.0 : 0.68;
      const pitOuterHalf = 0.68 * pitScale;
      const maxTreeDistFromCurb = Math.max(0.50, tacInnerEdgeFromCurb - pitOuterHalf - 0.14);
      const desiredTreeFromCurb = swWidth >= 3.5 ? 1.25 : Math.min(0.75, swWidth * 0.30);
      const treeFromCurb = Math.min(desiredTreeFromCurb, maxTreeDistFromCurb);
      const treeLateral = profile.width * 0.5 + treeFromCurb;

      let rootObj: THREE.Object3D | null = group;
      while (rootObj && rootObj.parent) {
        rootObj = rootObj.parent;
      }
      const activeLandscapeMgr =
        (terrain as any)?.scene?.userData?._activeLandscapeManager ??
        (rootObj as any)?.userData?._activeLandscapeManager ??
        null;
      const activeBuildingMgr =
        (terrain as any)?.buildingManager ??
        (terrain as any)?.scene?.userData?._activeBuildingManager ??
        (rootObj as any)?.userData?._activeBuildingManager ??
        null;

      // Enforce full tree canopy clearance (>= 3.8m from every building wall) so roadside tree canopies NEVER poke into rooms!
      const isTooCloseToAnyBuilding = (wx: number, wz: number, canopyClearanceM: number = 3.8): boolean => {
        if (!activeBuildingMgr?.buildings) return false;
        for (const bld of activeBuildingMgr.buildings.values()) {
          if (!bld?.position) continue;
          const dx = wx - bld.position.x;
          const dz = wz - bld.position.z;
          const rot = bld.rotationY || 0;
          const cosR = Math.cos(rot);
          const sinR = Math.sin(rot);
          const lx = dx * cosR - dz * sinR;
          const lz = dx * sinR + dz * cosR;
          const hw = (bld.width || 10) * 0.5 + canopyClearanceM;
          const hl = (bld.length || 10) * 0.5 + canopyClearanceM;
          if (Math.abs(lx) <= hw && Math.abs(lz) <= hl) {
            return true;
          }
        }
        return false;
      };

      const hasNearbyLandscapeTree = (wx: number, wz: number, minDist: number): boolean => {
        if (!activeLandscapeMgr?.items) return false;
        const minSq = minDist * minDist;
        for (const item of activeLandscapeMgr.items.values()) {
          const tStr = String(item?.type || '');
          if (!tStr.includes('tree') && !tStr.includes('palm') && !tStr.includes('pine')) continue;
          const dx = item.position.x - wx;
          const dz = item.position.z - wz;
          if (dx * dx + dz * dz < minSq) return true;
        }
        return false;
      };

      const hasNearbyPole = (wx: number, wz: number, minDist: number): boolean => {
        const minSq = minDist * minDist;
        for (let li = 0; li < lightTransforms.length; li++) {
          const le = lightTransforms[li].elements;
          const dx = le[12] - wx;
          const dz = le[14] - wz;
          if (dx * dx + dz * dz < minSq) return true;
        }
        return false;
      };

      let d = Math.max(startRadius + 3.0, profile.treeSpacing * 0.7);
      let treeIdx = 0;
      while (d < edge.length - endRadius - 3.0) {
        const t = d / edge.length;
        const pt = graph.sampleBezier(edge.controlPoints, t);
        const { norm, gy, isBridge: onBridgeSpan, elevAt: treeElev, isElevatedSpan: treeElevated } = sampleAtT(t);

        if (treeElevated || onBridgeSpan) {
          d += profile.treeSpacing;
          continue;
        }

        const treeOffset = -treeLateral;
        const treePos = pt.clone().addScaledVector(norm, treeOffset);
        treePos.y = resolvePropY(treePos.x, treePos.z, gy, onBridgeSpan);

        // Sample pre-recess design ground height so flat mainland roadbeds (-0.36m trench) are NOT mistaken for underwater!
        const groundAtTree = terrain
          ? (typeof (terrain as any).getDesignSurfaceHeightAt === 'function'
              ? (terrain as any).getDesignSurfaceHeightAt(treePos.x, treePos.z)
              : terrain.getHeightAt(treePos.x, treePos.z))
          : treePos.y;
        const isCoastalPreset =
          terrain?.activeGeographicPreset === 'coastal_beach' ||
          terrain?.activeGeographicPreset === 'island' ||
          terrain?.activeGeographicPreset === 'archipelago' ||
          terrain?.activeGeographicPreset === 'caldera_lake';
        const isUnderwater = groundAtTree < (isCoastalPreset ? 0.20 : -0.15);

        // Check if treePos falls on another road's asphalt, water, or collides with buildings/landscape trees/lamps
        const treeOverlapsOtherRoad = checkOverlapOtherRoad(treePos.x, treePos.z, 0.5, treeElev);
        const collidesExisting =
          hasNearbyLandscapeTree(treePos.x, treePos.z, 7.0) ||
          hasNearbyPole(treePos.x, treePos.z, 2.8) ||
          isTooCloseToAnyBuilding(treePos.x, treePos.z, 3.8);

        if (!treeOverlapsOtherRoad && !onBridgeSpan && !isUnderwater && !collidesExisting) {
          const scale = 0.94 + ((Math.floor(d) * 31) % 5) * 0.045;
          const rotY = ((treeIdx * 2.39996) % (Math.PI * 2));
          const m = new THREE.Matrix4().compose(
            treePos,
            new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), rotY),
            new THREE.Vector3(scale, scale, scale)
          );
          treeTransforms.push(m);

          // Flush Granite Tree Pit scaled cleanly so it NEVER clips the yellow tactile paving strip
          const pm = new THREE.Matrix4().compose(
            treePos,
            new THREE.Quaternion(),
            new THREE.Vector3(pitScale, 1.0, pitScale)
          );
          planterTransforms.push(pm);
          treeIdx++;
        }

        d += profile.treeSpacing;
      }
    }

    // 3. Rich Median Landscaping & Boulevard Palms (fixes flat empty green median strips!)
    const medianShrubTransforms: THREE.Matrix4[] = [];
    const medianPalmTransforms: THREE.Matrix4[] = [];
    if (profile.hasMedian && profile.medianWidth > 0) {
      const medCurbH = profile.curbHeight || 0.16;
      const medSpanStart = Math.max(startRadius + 4.5, 6.0);
      const medSpanEnd = edge.length - Math.max(endRadius + 4.5, 6.0);
      let medIdx = 0;
      for (let md = medSpanStart; md < medSpanEnd; md += 5.5) {
        const mt = md / edge.length;
        const mpt = graph.sampleBezier(edge.controlPoints, mt);
        const { norm: mNorm, gy: mGy, isBridge: mBridge, elevAt: mElev, isElevatedSpan: mElevated } = sampleAtT(mt);
        if (mBridge || mElevated) continue;
        const overlapsCross = checkOverlapOtherRoad(mpt.x, mpt.z, 0.35, mElev);
        if (overlapsCross) continue;

        const medYaw = Math.atan2(-mNorm.z, mNorm.x);
        const shrubPos = new THREE.Vector3(mpt.x, mGy + medCurbH, mpt.z);
        const shrubScaleX = Math.min(1.35, Math.max(0.68, profile.medianWidth * 0.45));
        const shrubScaleY = 0.88 + (medIdx % 3) * 0.12;
        const sm = new THREE.Matrix4().compose(
          shrubPos,
          new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), medYaw),
          new THREE.Vector3(shrubScaleX, shrubScaleY, 1.0)
        );
        medianShrubTransforms.push(sm);

        // Warm architectural median bollard light standing cleanly between flower planters every ~11m
        if (medIdx % 2 === 0 && md + 2.75 < medSpanEnd) {
          const bt = Math.min(0.99, (md + 2.75) / edge.length);
          const bPt = graph.sampleBezier(edge.controlPoints, bt);
          const { gy: bGy, isBridge: bBridge, elevAt: bElev, isElevatedSpan: bElevated } = sampleAtT(bt);
          const bOverlapsCross = checkOverlapOtherRoad(bPt.x, bPt.z, 0.35, bElev);
          if (!bBridge && !bElevated && !bOverlapsCross) {
            const mbm = new THREE.Matrix4();
            mbm.setPosition(bPt.x, bGy + medCurbH, bPt.z);
            bollardTransforms.push(mbm);
          }
        }

        // Slender ornamental boulevard palms on wide medians (>= 2.0m) every 22m
        if (profile.medianWidth >= 2.0 && medIdx % 4 === 0 && md > medSpanStart + 2.0 && md < medSpanEnd - 4.0) {
          const palmScale = 0.92 + ((medIdx * 7) % 4) * 0.06;
          const pm = new THREE.Matrix4().compose(
            shrubPos,
            new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), medIdx * 1.9),
            new THREE.Vector3(palmScale, palmScale, palmScale)
          );
          medianPalmTransforms.push(pm);
        }
        medIdx++;
      }
    }

    // 4. Sidewalk Micro-Dressing: Bike Racks, Street Signs, Cafe Terrace Sets, & Corridor String-Lights
    const bikeRackTransforms: THREE.Matrix4[] = [];
    const streetSignTransforms: THREE.Matrix4[] = [];
    const cafeSetTransforms: THREE.Matrix4[] = [];
    const stringLightTransforms: THREE.Matrix4[] = [];

    if (swWidth >= 1.8 && edge.length > startRadius + endRadius + 14.0) {
      const signT = Math.min(0.88, Math.max(0.12, (startRadius + 5.5) / edge.length));
      const signBase = graph.sampleBezier(edge.controlPoints, signT);
      const { norm: signNorm, gy: signGy, isBridge: signBridge, elevAt: signElev, isElevatedSpan: signElevated } = sampleAtT(signT);
      if (!signBridge && !signElevated) {
        const signPos = signBase.clone().addScaledVector(signNorm, profile.width * 0.5 + Math.min(0.85, swWidth * 0.35));
        signPos.y = resolvePropY(signPos.x, signPos.z, signGy, false);
        const signOverlap = checkOverlapOtherRoad(signPos.x, signPos.z, 0.4, signElev);
        if (!signOverlap) {
          const sm = new THREE.Matrix4();
          sm.makeRotationY(Math.atan2(signNorm.x, signNorm.z));
          sm.setPosition(signPos);
          streetSignTransforms.push(sm);
        }
      }
    }

    if (swWidth >= 2.4 && edge.length > startRadius + endRadius + 24.0) {
      for (let bd = startRadius + 14.0; bd < edge.length - endRadius - 10.0; bd += 34.0) {
        const bt = bd / edge.length;
        const bpt = graph.sampleBezier(edge.controlPoints, bt);
        const { norm: bNorm, gy: bGy, isBridge: bBridge, elevAt: bElev, isElevatedSpan: bElevated } = sampleAtT(bt);
        if (bBridge || bElevated) continue;
        const side: 1 | -1 = Math.floor(bd / 34) % 2 === 0 ? -1 : 1;
        const rackPos = bpt.clone().addScaledVector(bNorm, side * (profile.width * 0.5 + Math.min(swWidth - 0.55, Math.max(1.1, swWidth * 0.52))));
        rackPos.y = resolvePropY(rackPos.x, rackPos.z, bGy, false);
        const rackOverlap = checkOverlapOtherRoad(rackPos.x, rackPos.z, 0.45, bElev);
        if (!rackOverlap) {
          const rm = new THREE.Matrix4();
          rm.makeRotationY(Math.atan2(-bNorm.z, bNorm.x));
          rm.setPosition(rackPos);
          bikeRackTransforms.push(rm);
        }
      }
    }

    // Cafe / Angkringan terrace table & stool sets along wide commercial/arterial sidewalks (outer building edge, clear of curb & tactile strip!)
    if (swWidth >= 3.0 && edge.length > startRadius + endRadius + 20.0) {
      const cafeLat = profile.width * 0.5 + swWidth - 0.72;
      for (let cd = startRadius + 11.0; cd < edge.length - endRadius - 11.0; cd += 26.0) {
        const ct = cd / edge.length;
        const cpt = graph.sampleBezier(edge.controlPoints, ct);
        const { norm: cNorm, gy: cGy, isBridge: cBridge, elevAt: cElev, isElevatedSpan: cElevated } = sampleAtT(ct);
        if (cBridge || cElevated) continue;
        const cSide: 1 | -1 = Math.floor(cd / 26) % 2 === 0 ? 1 : -1;
        const cafePos = cpt.clone().addScaledVector(cNorm, cSide * cafeLat);
        cafePos.y = resolvePropY(cafePos.x, cafePos.z, cGy, false);
        const cafeOverlap = checkOverlapOtherRoad(cafePos.x, cafePos.z, 0.55, cElev);
        if (!cafeOverlap) {
          const cm = new THREE.Matrix4();
          cm.makeRotationY(Math.atan2(cSide * cNorm.x, cSide * cNorm.z));
          cm.setPosition(cafePos);
          cafeSetTransforms.push(cm);
        }
      }
    }

    // Warm overhead corridor festoon string-lights anchored strictly pole-to-pole between actual placed streetlight poles
    // (3D slope compensation locks wire ends directly to pole tops with 0.000m detachment even on steep hills/embankments!)
    if (profile.hasStreetLights && swWidth >= 2.2) {
      const maxSpanDist = Math.min(30.0, Math.max(18.0, (profile.lightSpacing || 20) * 1.35));
      let rootForLights: THREE.Object3D | null = group;
      while (rootForLights && rootForLights.parent) rootForLights = rootForLights.parent;
      const bldMgrForLights =
        (terrain as any)?.buildingManager ??
        (terrain as any)?.scene?.userData?._activeBuildingManager ??
        (rootForLights as any)?.userData?._activeBuildingManager ??
        null;
      const pointInsideBuildingFootprint = (wx: number, wz: number): boolean => {
        if (!bldMgrForLights?.buildings) return false;
        for (const bld of bldMgrForLights.buildings.values()) {
          if (!bld?.position) continue;
          const dx = wx - bld.position.x;
          const dz = wz - bld.position.z;
          const rot = bld.rotationY || 0;
          const cosR = Math.cos(rot);
          const sinR = Math.sin(rot);
          const lx = dx * cosR - dz * sinR;
          const lz = dx * sinR + dz * cosR;
          if (Math.abs(lx) <= (bld.width || 10) * 0.5 + 0.35 && Math.abs(lz) <= (bld.length || 10) * 0.5 + 0.35) {
            return true;
          }
        }
        return false;
      };

      const connectSidePoles = (poles: THREE.Vector3[]): void => {
        const colX = new THREE.Vector3();
        const colY = new THREE.Vector3(0, 1, 0);
        const colZ = new THREE.Vector3();
        for (let pi = 0; pi < poles.length - 1; pi++) {
          const baseA = poles[pi];
          const baseB = poles[pi + 1];
          const spanDist = baseA.distanceTo(baseB);
          if (spanDist < 4.0 || spanDist > maxSpanDist) continue;
          const midX = (baseA.x + baseB.x) * 0.5;
          const midZ = (baseA.z + baseB.z) * 0.5;
          if (pointInsideBuildingFootprint(midX, midZ)) continue;

          // Pure vertical-Y + sloped-Z affine basis anchored at exact ground midpoint (midX, midBaseY, midZ):
          // - Local (0, +4.55, -6) maps to (baseA.x, baseA.y + 4.55, baseA.z) with 0.000m error!
          // - Local (0, +4.55, +6) maps to (baseB.x, baseB.y + 4.55, baseB.z) with 0.000m error!
          // - Hanging bulbs remain strictly vertical (colY = (0, 1, 0)), and matrix origin stays flush on sidewalk ground!
          const dx = baseB.x - baseA.x;
          const dy = baseB.y - baseA.y;
          const dz = baseB.z - baseA.z;
          const horizLen = Math.hypot(dx, dz);
          if (horizLen < 1.0) continue;
          const midBaseY = (baseA.y + baseB.y) * 0.5;
          let posY = midBaseY;
          if (terrain && typeof (terrain as any).getDesignSurfaceHeightAt === 'function') {
            const localDesignY = (terrain as any).getDesignSurfaceHeightAt(midX, midZ);
            posY = THREE.MathUtils.clamp(midBaseY, localDesignY + 0.20, localDesignY + 0.55);
          }
          const yScale = Math.max(0.5, (midBaseY + 4.55 - posY) / 4.55);
          colX.set(dz / horizLen, 0, -dx / horizLen);
          colY.set(0, yScale, 0);
          colZ.set(dx / 12.0, dy / 12.0, dz / 12.0);
          const sm = new THREE.Matrix4().makeBasis(colX, colY, colZ);
          sm.setPosition(midX, posY, midZ);
          stringLightTransforms.push(sm);
        }
      };
      connectSidePoles(posSidePoleAnchors);
      connectSidePoles(negSidePoleAnchors);
    }

    // Register roadside sidewalk benches as sittable InteractiveSeat slots cleanly per edge
    const iisRoad = InteriorInteractiveSystem.getInstance();
    const prevEdgeBenchSeats = RoadPropPlacer.registeredBenchSeatIdsByEdge.get(edge.id);
    if (prevEdgeBenchSeats) {
      for (const sid of prevEdgeBenchSeats) iisRoad.seats.delete(sid);
    }
    const newEdgeBenchSeats: string[] = [];
    const tmpBenchPos = new THREE.Vector3();
    const tmpBenchQuat = new THREE.Quaternion();
    const tmpBenchScale = new THREE.Vector3();
    const tmpBenchEuler = new THREE.Euler(0, 0, 0, 'YXZ');
    for (let bi = 0; bi < benchTransforms.length; bi++) {
      benchTransforms[bi].decompose(tmpBenchPos, tmpBenchQuat, tmpBenchScale);
      tmpBenchEuler.setFromQuaternion(tmpBenchQuat, 'YXZ');
      const seatId = `bench_seat_${edge.id}_${bi}`;
      iisRoad.registerSeat({
        id: seatId,
        type: 'bench',
        buildingId: `sidewalk_${edge.id}`,
        floorIndex: 0,
        worldPosition: new THREE.Vector3(tmpBenchPos.x, tmpBenchPos.y + 0.46, tmpBenchPos.z),
        facingAngle: tmpBenchEuler.y,
        label: 'Bangku Trotoar',
      });
      newEdgeBenchSeats.push(seatId);
    }
    RoadPropPlacer.registeredBenchSeatIdsByEdge.set(edge.id, newEdgeBenchSeats);

    // Record placed roadside prop coordinates so Halte BRT shelters cleanly avoid streetlight poles & trees
    const recorded: Array<{ x: number; z: number; r: number }> = [];
    const pushList = (list: THREE.Matrix4[], radius: number): void => {
      for (let i = 0; i < list.length; i++) {
        const e = list[i].elements;
        recorded.push({ x: e[12], z: e[14], r: radius });
      }
    };
    pushList(lightTransforms, 0.55);
    pushList(treeTransforms, 0.95);
    pushList(benchTransforms, 0.85);
    pushList(bollardTransforms, 0.45);
    pushList(potTransforms, 0.45);
    pushList(binTransforms, 0.45);
    pushList(bikeRackTransforms, 0.75);
    pushList(streetSignTransforms, 0.45);
    pushList(cafeSetTransforms, 0.95);
    RoadPropPlacer.placedPropsByEdge.set(edge.id, recorded);

    const lampList: Array<{ x: number; y: number; z: number }> = [];
    for (let i = 0; i < lightTransforms.length; i++) {
      const e = lightTransforms[i].elements;
      lampList.push({ x: e[12], y: e[13] + RoadPropPlacer.STREETLIGHT_POLE_TOP_Y, z: e[14] });
    }
    RoadPropPlacer.streetLightsByEdge.set(edge.id, lampList);

    const batcher = roadManager?.propBatcher;
    if (batcher) {
      RoadPropPlacer.syncEdgeToBatcher(batcher, edge.id, {
        lightTransforms,
        lightPoolTransforms,
        bollardTransforms,
        benchTransforms,
        treeTransforms,
        planterTransforms,
        potTransforms,
        binTransforms,
        medianShrubTransforms,
        medianPalmTransforms,
        bikeRackTransforms,
        streetSignTransforms,
        cafeSetTransforms,
        stringLightTransforms,
      });
      return;
    }

    if (lightTransforms.length > 0) {
      RoadPropPlacer.addInstancedLights(group, lightTransforms, lightPoolTransforms);
    }
    if (bollardTransforms.length > 0) {
      RoadPropPlacer.addInstancedBollards(group, bollardTransforms);
    }
    if (benchTransforms.length > 0) {
      RoadPropPlacer.addInstancedBenches(group, benchTransforms);
    }
    if (treeTransforms.length > 0) {
      RoadPropPlacer.addInstancedTrees(group, treeTransforms);
    }
    if (planterTransforms.length > 0) {
      RoadPropPlacer.addInstancedPlanterPits(group, planterTransforms);
    }
    if (potTransforms.length > 0) {
      RoadPropPlacer.addInstancedTerracottaPots(group, potTransforms);
    }
    if (binTransforms.length > 0) {
      RoadPropPlacer.addInstancedStreetBins(group, binTransforms);
    }
  }

  /**
   * Registers & upserts all road props for an edge into a centralized InstancedWorldBatcher
   * so all streetlights, road trees, bollards, benches, and planter pits across every road
   * share a tiny constant number of GPU draw calls.
   */
  public static syncEdgeToBatcher(
    batcher: InstancedWorldBatcher,
    edgeId: string,
    payload: {
      lightTransforms: THREE.Matrix4[];
      lightPoolTransforms: THREE.Matrix4[];
      bollardTransforms: THREE.Matrix4[];
      benchTransforms: THREE.Matrix4[];
      treeTransforms: THREE.Matrix4[];
      planterTransforms: THREE.Matrix4[];
      potTransforms?: THREE.Matrix4[];
      binTransforms?: THREE.Matrix4[];
      medianShrubTransforms?: THREE.Matrix4[];
      medianPalmTransforms?: THREE.Matrix4[];
      bikeRackTransforms?: THREE.Matrix4[];
      streetSignTransforms?: THREE.Matrix4[];
      cafeSetTransforms?: THREE.Matrix4[];
      stringLightTransforms?: THREE.Matrix4[];
    }
  ): void {
    this.initMaterials();
    batcher.removeByPrefix(`${edgeId}:`);
    const isNightActive = this.currentNightGlowFactor > 0.01;

    if (!batcher.hasSpecies('street_lights')) {
      batcher.registerSpecies(
        'street_lights',
        [
          {
            name: 'StreetLightPoles',
            geometry: this.lightPoleGeom!,
            material: this.lightPoleMat!,
            castShadow: true,
            receiveShadow: true,
          },
          {
            name: 'StreetLightBulbs',
            geometry: this.bulbGeom!,
            material: this.lampGlowMat!,
            castShadow: false,
            receiveShadow: false,
            visible: isNightActive,
          },
          {
            name: 'StreetLightHalos',
            geometry: this.opticalHaloGeom!,
            material: this.opticalHaloMat!,
            castShadow: false,
            receiveShadow: false,
            visible: isNightActive,
          },
          {
            name: 'StreetLightGroundPools',
            geometry: this.groundPoolGeom!,
            material: this.groundPoolMat!,
            castShadow: false,
            receiveShadow: false,
            renderOrder: 2,
            visible: isNightActive,
          },
        ],
        128
      );
    }

    const bulbsMesh = batcher.getPartMesh('street_lights', 'StreetLightBulbs');
    const halosMesh = batcher.getPartMesh('street_lights', 'StreetLightHalos');
    const poolsMesh = batcher.getPartMesh('street_lights', 'StreetLightGroundPools');
    if (bulbsMesh) {
      bulbsMesh.visible = isNightActive;
      this.registeredGlowMeshes.add(bulbsMesh);
    }
    if (halosMesh) {
      halosMesh.visible = isNightActive;
      this.registeredGlowMeshes.add(halosMesh);
    }
    if (poolsMesh) {
      poolsMesh.visible = isNightActive;
      this.registeredGlowMeshes.add(poolsMesh);
    }

    for (let i = 0; i < payload.lightTransforms.length; i++) {
      const m = payload.lightTransforms[i];
      const pm = payload.lightPoolTransforms[i] ?? m;
      batcher.upsertInstance(`${edgeId}:light:${i}`, 'street_lights', m, {
        partMatrices: { StreetLightGroundPools: pm },
        userData: { edgeId, propType: 'street_light' },
      });
    }

    if (payload.bollardTransforms.length > 0) {
      if (!batcher.hasSpecies('road_bollards')) {
        batcher.registerSpecies(
          'road_bollards',
          [
            { name: 'RoadBollardPosts', geometry: this.bollardPostGeom!, material: this.bollardPostMat!, castShadow: false },
            { name: 'RoadBollardGlows', geometry: this.bollardGlowGeom!, material: this.bollardGlowMat!, castShadow: false },
          ],
          64
        );
      }
      for (let i = 0; i < payload.bollardTransforms.length; i++) {
        batcher.upsertInstance(`${edgeId}:bollard:${i}`, 'road_bollards', payload.bollardTransforms[i]);
      }
    }

    if (payload.benchTransforms.length > 0) {
      if (!batcher.hasSpecies('road_benches')) {
        batcher.registerSpecies(
          'road_benches',
          [
            { name: 'RoadBenchWood', geometry: this.benchWoodGeom!, material: this.benchWoodMat!, castShadow: false, receiveShadow: true },
            { name: 'RoadBenchIron', geometry: this.benchIronGeom!, material: this.benchIronMat!, castShadow: false, receiveShadow: true },
          ],
          64
        );
      }
      for (let i = 0; i < payload.benchTransforms.length; i++) {
        batcher.upsertInstance(`${edgeId}:bench:${i}`, 'road_benches', payload.benchTransforms[i]);
      }
    }

    if (payload.treeTransforms.length > 0) {
      if (!batcher.hasSpecies('road_trees')) {
        batcher.registerSpecies(
          'road_trees',
          [
            { name: 'RoadTreeTrunks', geometry: this.treeTrunkGeom!, material: this.treeTrunkMat!, castShadow: true, receiveShadow: true },
            { name: 'RoadTreeFoliage', geometry: this.treeFoliageGeom!, material: this.treeFoliageMat!, castShadow: true, receiveShadow: true },
          ],
          128
        );
      }
      for (let i = 0; i < payload.treeTransforms.length; i++) {
        batcher.upsertInstance(`${edgeId}:tree:${i}`, 'road_trees', payload.treeTransforms[i]);
      }
    }

    if (payload.planterTransforms.length > 0) {
      if (!batcher.hasSpecies('road_planters')) {
        batcher.registerSpecies(
          'road_planters',
          [
            { name: 'RoadPlanterSoils', geometry: this.planterSoilGeom!, material: this.planterSoilMat!, castShadow: false, receiveShadow: true },
            { name: 'RoadPlanterCurbs', geometry: this.planterCurbGeom!, material: this.planterCurbMat!, castShadow: false, receiveShadow: true },
          ],
          128
        );
      }
      for (let i = 0; i < payload.planterTransforms.length; i++) {
        batcher.upsertInstance(`${edgeId}:planter:${i}`, 'road_planters', payload.planterTransforms[i]);
      }
    }

    if (payload.potTransforms && payload.potTransforms.length > 0) {
      if (!batcher.hasSpecies('sidewalk_pots')) {
        batcher.registerSpecies(
          'sidewalk_pots',
          [
            { name: 'SidewalkTerracottaPots', geometry: this.potTerracottaGeom!, material: this.potTerracottaMat!, castShadow: false, receiveShadow: true },
            { name: 'SidewalkPotFoliage', geometry: this.potFoliageGeom!, material: this.potFoliageMat!, castShadow: false, receiveShadow: true },
          ],
          128
        );
      }
      for (let i = 0; i < payload.potTransforms.length; i++) {
        batcher.upsertInstance(`${edgeId}:pot:${i}`, 'sidewalk_pots', payload.potTransforms[i]);
      }
    }

    if (payload.binTransforms && payload.binTransforms.length > 0) {
      if (!batcher.hasSpecies('sidewalk_bins')) {
        batcher.registerSpecies(
          'sidewalk_bins',
          [
            { name: 'SidewalkStreetBins', geometry: this.streetBinGeom!, material: this.streetBinMat!, castShadow: false, receiveShadow: true },
          ],
          64
        );
      }
      for (let i = 0; i < payload.binTransforms.length; i++) {
        batcher.upsertInstance(`${edgeId}:bin:${i}`, 'sidewalk_bins', payload.binTransforms[i]);
      }
    }

    if (payload.medianShrubTransforms && payload.medianShrubTransforms.length > 0) {
      if (!batcher.hasSpecies('median_shrubs')) {
        batcher.registerSpecies(
          'median_shrubs',
          [
            { name: 'MedianShrubCurbs', geometry: this.medianShrubCurbGeom!, material: this.planterCurbMat!, castShadow: false, receiveShadow: true },
            { name: 'MedianShrubFoliage', geometry: this.medianShrubLeafGeom!, material: this.medianShrubLeafMat!, castShadow: false, receiveShadow: true },
            { name: 'MedianBougainvilleaBlooms', geometry: this.medianShrubBloomGeom!, material: this.medianShrubBloomMat!, castShadow: false, receiveShadow: false },
          ],
          192
        );
      }
      for (let i = 0; i < payload.medianShrubTransforms.length; i++) {
        batcher.upsertInstance(`${edgeId}:med_shrub:${i}`, 'median_shrubs', payload.medianShrubTransforms[i]);
      }
    }

    if (payload.medianPalmTransforms && payload.medianPalmTransforms.length > 0) {
      if (!batcher.hasSpecies('median_palms')) {
        batcher.registerSpecies(
          'median_palms',
          [
            { name: 'MedianPalmTrunks', geometry: this.medianPalmTrunkGeom!, material: this.medianPalmTrunkMat!, castShadow: true, receiveShadow: true },
            { name: 'MedianPalmFronds', geometry: this.medianPalmFrondGeom!, material: this.medianPalmFrondMat!, castShadow: true, receiveShadow: true },
          ],
          96
        );
      }
      for (let i = 0; i < payload.medianPalmTransforms.length; i++) {
        batcher.upsertInstance(`${edgeId}:med_palm:${i}`, 'median_palms', payload.medianPalmTransforms[i]);
      }
    }

    if (payload.bikeRackTransforms && payload.bikeRackTransforms.length > 0) {
      if (!batcher.hasSpecies('sidewalk_bike_racks')) {
        batcher.registerSpecies(
          'sidewalk_bike_racks',
          [
            { name: 'SidewalkBikeRacks', geometry: this.bikeRackGeom!, material: this.bikeRackMat!, castShadow: false, receiveShadow: true },
          ],
          64
        );
      }
      for (let i = 0; i < payload.bikeRackTransforms.length; i++) {
        batcher.upsertInstance(`${edgeId}:bike_rack:${i}`, 'sidewalk_bike_racks', payload.bikeRackTransforms[i]);
      }
    }

    if (payload.streetSignTransforms && payload.streetSignTransforms.length > 0) {
      if (!batcher.hasSpecies('sidewalk_street_signs')) {
        batcher.registerSpecies(
          'sidewalk_street_signs',
          [
            { name: 'StreetSignPosts', geometry: this.streetSignPostGeom!, material: this.lightPoleMat!, castShadow: false, receiveShadow: true },
            { name: 'StreetSignBoards', geometry: this.streetSignBoardGeom!, material: this.streetSignBoardMat!, castShadow: false, receiveShadow: false },
          ],
          64
        );
      }
      for (let i = 0; i < payload.streetSignTransforms.length; i++) {
        batcher.upsertInstance(`${edgeId}:street_sign:${i}`, 'sidewalk_street_signs', payload.streetSignTransforms[i]);
      }
    }

    if (payload.cafeSetTransforms && payload.cafeSetTransforms.length > 0) {
      const showParasols = this.currentWetnessFactor <= 0.25;
      if (!batcher.hasSpecies('sidewalk_cafe_sets')) {
        batcher.registerSpecies(
          'sidewalk_cafe_sets',
          [
            { name: 'SidewalkCafeWood', geometry: this.cafeWoodGeom!, material: this.benchWoodMat!, castShadow: false, receiveShadow: true },
            { name: 'SidewalkCafeParasols', geometry: this.cafeCanopyGeom!, material: this.cafeCanopyMat!, castShadow: false, receiveShadow: true, visible: showParasols },
          ],
          64
        );
      }
      const parasolMesh = batcher.getPartMesh('sidewalk_cafe_sets', 'SidewalkCafeParasols');
      if (parasolMesh) {
        parasolMesh.visible = showParasols;
        this.registeredRainHideMeshes.add(parasolMesh);
      }
      for (let i = 0; i < payload.cafeSetTransforms.length; i++) {
        batcher.upsertInstance(`${edgeId}:cafe_set:${i}`, 'sidewalk_cafe_sets', payload.cafeSetTransforms[i]);
      }
    }

    if (payload.stringLightTransforms && payload.stringLightTransforms.length > 0) {
      if (!batcher.hasSpecies('corridor_string_lights')) {
        batcher.registerSpecies(
          'corridor_string_lights',
          [
            { name: 'CorridorStringWires', geometry: this.stringLightWireGeom!, material: this.stringLightWireMat!, castShadow: false, receiveShadow: false },
            { name: 'CorridorStringBulbs', geometry: this.stringLightBulbGeom!, material: this.stringLightBulbMat!, castShadow: false, receiveShadow: false },
          ],
          128
        );
      }
      for (let i = 0; i < payload.stringLightTransforms.length; i++) {
        batcher.upsertInstance(`${edgeId}:string_light:${i}`, 'corridor_string_lights', payload.stringLightTransforms[i]);
      }
    }
  }

  private static initMaterials(): void {
    if (this.lightPoleGeom) return;

    // Try fast single-call C++20/WASM StreetscapePropKernel for streetlight pole + LED panel
    const core = WasmCoreBridge.getShared();
    if (core && typeof core.exports.prop_geo_build === 'function') {
      const ex = core.exports;
      const idxCount = ex.prop_geo_build(0);
      const vertCount = ex.prop_geo_vert_count();
      if (idxCount > 0 && vertCount > 0) {
        const views: ArenaBufferViews = {
          posPtr: ex.prop_geo_positions_ptr(),
          normPtr: ex.prop_geo_normals_ptr(),
          uvPtr: ex.prop_geo_uvs_ptr(),
          colPtr: null,
          idxPtr: ex.prop_geo_indices_ptr(),
          vertCount,
          indexCount: idxCount,
        };
        const pGeom = WasmGeometryBridge.extractSubRangeGeometry(
          core, views, ex.prop_geo_range_start(0), ex.prop_geo_range_count(0), { includeUv: true }
        );
        const bGeom = WasmGeometryBridge.extractSubRangeGeometry(
          core, views, ex.prop_geo_range_start(1), ex.prop_geo_range_count(1), { includeUv: true }
        );
        if (pGeom && bGeom) {
          this.lightPoleGeom = pGeom;
          this.bulbGeom = bGeom;
        } else {
          pGeom?.dispose();
          bGeom?.dispose();
        }
      }
    }

    if (!this.lightPoleGeom || !this.bulbGeom) {
      // 1. Classical Yogyakarta Heritage Street Light Pole (Lampu Antik Malioboro)
      // Deep heritage forest green cast-iron with stepped pedestal and arched arm
      const basePedestal = new THREE.CylinderGeometry(0.24, 0.32, 0.6, 8);
      basePedestal.translate(0, 0.3, 0);

      const baseCollar = new THREE.CylinderGeometry(0.26, 0.26, 0.1, 8);
      baseCollar.translate(0, 0.65, 0);

      const flutedShaft = new THREE.CylinderGeometry(0.09, 0.15, 4.4, 8);
      flutedShaft.translate(0, 2.85, 0);

      const capitalCollar = new THREE.CylinderGeometry(0.18, 0.10, 0.2, 8);
      capitalCollar.translate(0, 5.05, 0);

      const archedArm = new THREE.BoxGeometry(0.08, 0.08, 1.05);
      archedArm.translate(0, 5.20, 0.50);

      // Architectural stepped flat luminaire housing & hood (replaces paper-cone cap)
      const luminaireCap = new THREE.CylinderGeometry(0.16, 0.28, 0.08, 8);
      luminaireCap.translate(0, 5.24, 1.0);

      const luminaireHousing = new THREE.BoxGeometry(0.46, 0.14, 0.62);
      luminaireHousing.translate(0, 5.13, 1.0);

      const mergedPole = mergeGeometries([
        basePedestal,
        baseCollar,
        flutedShaft,
        capitalCollar,
        archedArm,
        luminaireCap,
        luminaireHousing
      ], false);

      this.lightPoleGeom = mergedPole || flutedShaft;

      // Flat bottom architectural LED lens panel (flush beneath luminaire housing at y = poleTopY - 0.2m)
      const bulb = new THREE.BoxGeometry(0.38, 0.04, 0.52);
      bulb.translate(0, 5.04, 1.0);
      this.bulbGeom = bulb;
    }

    // Small soft optical halo wrapping only the LED lens (radius 0.55m -> 1.10m diameter)
    const haloP1 = new THREE.PlaneGeometry(1.10, 1.10);
    const haloP2 = new THREE.PlaneGeometry(1.10, 1.10);
    haloP2.rotateY(Math.PI / 2);
    const haloP3 = new THREE.PlaneGeometry(1.10, 1.10);
    haloP3.rotateX(Math.PI / 2);
    const mergedHalo = mergeGeometries([haloP1, haloP2, haloP3], false);
    haloP1.dispose();
    haloP2.dispose();
    haloP3.dispose();
    const haloGeom = mergedHalo || new THREE.PlaneGeometry(1.10, 1.10);
    haloGeom.translate(0, 5.02, 1.0);
    haloGeom.userData.isSharedGeometry = true;
    this.opticalHaloGeom = haloGeom;

    // Radial Ground Light Pool Decal (radius 7.5m, diameter 15m, +0.03m over sidewalk/asphalt)
    const pool = new THREE.PlaneGeometry(15.0, 15.0);
    pool.rotateX(-Math.PI / 2);
    pool.translate(0, 0.03, 0.0);
    pool.userData.isSharedGeometry = true;
    this.groundPoolGeom = pool;

    // Ornate Heritage Green Paint (Malioboro Yogyakarta signature color)
    this.lightPoleMat = new THREE.MeshStandardMaterial({
      color: 0x14532d,
      metalness: 0.65,
      roughness: 0.35
    });

    this.lampGlowMat = new THREE.MeshStandardMaterial({
      color: 0xfff3d1,
      emissive: new THREE.Color(0xffcc66),
      emissiveIntensity: 0.0,
      roughness: 0.20,
      metalness: 0.05
    });

    const haloTex = ProceduralTextureGen.getStreetlightHaloTexture(128);
    this.opticalHaloMat = new THREE.MeshBasicMaterial({
      map: haloTex,
      color: 0xffe4a3,
      transparent: true,
      opacity: 0.0,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    this.opticalHaloMat.userData.isSharedMaterial = true;

    const poolTex = ProceduralTextureGen.getStreetlightPoolTexture(256);
    this.groundPoolMat = new THREE.MeshBasicMaterial({
      map: poolTex,
      color: 0xfde68a,
      transparent: true,
      opacity: 0.0,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      depthTest: true,
      side: THREE.DoubleSide,
      polygonOffset: true,
      polygonOffsetFactor: -4,
      polygonOffsetUnits: -4,
    });
    this.groundPoolMat.userData.isSharedMaterial = true;

    // 2. Tropical Umbrella Shade Tree (Pohon Trembesi / Angsana Jalan Raya - Seamless Bark PBR + Connected Limbs)
    const matLib = MaterialLibrary.getInstance();
    this.treeTrunkGeom = AestheticLandscapeBuilder.buildNaturalBranchingTrunk({
      trunkHeight: 2.85,
      baseRadius: 0.34,
      forkRadius: 0.22,
      leaderHeight: 4.35,
      leanX: 0.06,
      leanZ: -0.04,
      branches: [
        { startY: 2.55, azimuthRad: 0.40, tiltRad: 0.58, length: 2.05, rBottom: 0.16, rTop: 0.08 },
        { startY: 2.65, azimuthRad: 2.45, tiltRad: 0.56, length: 1.95, rBottom: 0.15, rTop: 0.08 },
        { startY: 2.50, azimuthRad: 4.45, tiltRad: 0.58, length: 2.00, rBottom: 0.15, rTop: 0.08 },
        { startY: 3.05, azimuthRad: 1.45, tiltRad: 0.46, length: 1.50, rBottom: 0.12, rTop: 0.06 },
      ],
    });

    this.treeTrunkMat = matLib.getMaterial('bark', {
      color: 0x8f755f,
      roughness: 0.92,
    });

    // Smooth organic multi-cushion foliage crown with 1K leaf PBR + sunlit/shadow bough AO (zero flatShading polygon facets)
    this.treeFoliageGeom = AestheticLandscapeBuilder.buildOrganicCanopyCluster(
      [
        { x: 0.0, y: 4.45, z: 0.0, rx: 1.95, ry: 1.22, rz: 1.95 },
        { x: -1.55, y: 3.95, z: 0.85, rx: 1.48, ry: 0.96, rz: 1.44 },
        { x: 1.60, y: 4.02, z: -0.78, rx: 1.48, ry: 0.96, rz: 1.46 },
        { x: 0.65, y: 3.88, z: 1.58, rx: 1.38, ry: 0.92, rz: 1.38 },
        { x: -0.72, y: 4.06, z: -1.52, rx: 1.38, ry: 0.92, rz: 1.38 },
        { x: 1.18, y: 4.58, z: 0.88, rx: 1.26, ry: 0.86, rz: 1.24 },
        { x: -1.16, y: 4.52, z: -0.78, rx: 1.24, ry: 0.86, rz: 1.24 },
        { x: 0.06, y: 5.05, z: -0.05, rx: 1.42, ry: 0.88, rz: 1.40 },
      ],
      4.2
    );

    // Anchor road tree root base strictly at local Y = 0.0 (never geometry.center())
    this.treeTrunkGeom.computeBoundingBox();
    const trunkMinY = this.treeTrunkGeom.boundingBox ? this.treeTrunkGeom.boundingBox.min.y : 0;
    if (Math.abs(trunkMinY) > 1e-4) {
      this.treeTrunkGeom.translate(0, -trunkMinY, 0);
      this.treeTrunkGeom.computeBoundingBox();
      this.treeFoliageGeom.translate(0, -trunkMinY, 0);
      this.treeFoliageGeom.computeBoundingBox();
    }

    const refFol = matLib.getMaterial('foliage');
    this.treeFoliageMat = new THREE.MeshStandardMaterial({
      color: 0x7ea468,
      map: refFol.map || null,
      normalMap: refFol.normalMap || null,
      normalScale: new THREE.Vector2(0.70, 0.70),
      alphaMap: ProceduralTextureGen.getLeafClusterAlphaMask(512),
      alphaTest: 0.45,
      transparent: false,
      side: THREE.DoubleSide,
      roughnessMap: null,
      vertexColors: true,
      flatShading: false,
      roughness: 0.88,
      metalness: 0.0,
      envMap: MaterialLibrary.getGlobalEnvMap(),
      envMapIntensity: 0.14,
    });
    this.treeFoliageMat.userData.isSharedMaterial = true;
    this.treeFoliageMat.userData.allowEnvMap = true;
    matLib.registerExternalEnvMapMaterial(this.treeFoliageMat);
    applyFoliageSubsurfaceShader(this.treeFoliageMat);

    // Mark shared street light & tree geometries/materials
    this.lightPoleGeom.userData.isSharedGeometry = true;
    this.bulbGeom.userData.isSharedGeometry = true;
    this.lightPoleMat.userData.isSharedMaterial = true;
    this.lampGlowMat.userData.isSharedMaterial = true;
    this.treeTrunkGeom.userData.isSharedGeometry = true;
    this.treeTrunkMat.userData.isSharedMaterial = true;
    this.treeFoliageGeom.userData.isSharedGeometry = true;

    // 3. Cached Companion & Median Bollard Light (glow lens proudly outside 0.08m post so warm night glow is clearly visible!)
    const bShaft = new THREE.CylinderGeometry(0.08, 0.085, 0.68, 10);
    bShaft.translate(0, 0.34, 0);
    const bCap = new THREE.CylinderGeometry(0.092, 0.092, 0.06, 10);
    bCap.translate(0, 0.85, 0);
    this.bollardPostGeom = mergeGeometries([bShaft, bCap], false) || bShaft;
    bShaft.dispose();
    bCap.dispose();
    this.bollardPostGeom.userData.isSharedGeometry = true;

    this.bollardGlowGeom = new THREE.CylinderGeometry(0.086, 0.086, 0.16, 10);
    this.bollardGlowGeom.translate(0, 0.74, 0);
    this.bollardGlowGeom.userData.isSharedGeometry = true;

    this.bollardPostMat = new THREE.MeshStandardMaterial({ color: 0x18181b, roughness: 0.4, metalness: 0.8 });
    this.bollardPostMat.userData.isSharedMaterial = true;
    this.bollardGlowMat = new THREE.MeshBasicMaterial({ color: 0xffedd5 });
    this.bollardGlowMat.userData.isSharedMaterial = true;

    // 4. Cached Park Bench (Merged Wood & Iron)
    const seatG = new THREE.BoxGeometry(1.6, 0.06, 0.45);
    seatG.translate(0, 0.45, 0);
    const backG = new THREE.BoxGeometry(1.6, 0.35, 0.05);
    backG.translate(0, 0.72, -0.2);
    this.benchWoodGeom = mergeGeometries([seatG, backG], false) || seatG;
    seatG.dispose();
    backG.dispose();
    this.benchWoodGeom.userData.isSharedGeometry = true;

    const leg1G = new THREE.BoxGeometry(0.08, 0.45, 0.42);
    leg1G.translate(-0.65, 0.225, 0);
    const leg2G = new THREE.BoxGeometry(0.08, 0.45, 0.42);
    leg2G.translate(0.65, 0.225, 0);
    this.benchIronGeom = mergeGeometries([leg1G, leg2G], false) || leg1G;
    leg1G.dispose();
    leg2G.dispose();
    this.benchIronGeom.userData.isSharedGeometry = true;

    this.benchWoodMat = new THREE.MeshStandardMaterial({ color: 0x78350f, roughness: 0.65 });
    this.benchWoodMat.userData.isSharedMaterial = true;
    this.benchIronMat = new THREE.MeshStandardMaterial({ color: 0x18181b, roughness: 0.4, metalness: 0.8 });
    this.benchIronMat.userData.isSharedMaterial = true;

    // 5. Cached Flush Architectural Tree Pit (1.28m low-profile granite trim + textured dark soil)
    const pitSize = 1.28;
    const curbT = 0.08;
    const curbH = 0.042;
    this.planterSoilGeom = new THREE.PlaneGeometry(pitSize - curbT, pitSize - curbT);
    this.planterSoilGeom.rotateX(-Math.PI / 2);
    this.planterSoilGeom.translate(0, 0.012, 0);
    this.planterSoilGeom.userData.isSharedGeometry = true;

    const c1 = new THREE.BoxGeometry(pitSize, curbH, curbT);
    c1.translate(0, curbH * 0.5, pitSize * 0.5);
    const c2 = new THREE.BoxGeometry(pitSize, curbH, curbT);
    c2.translate(0, curbH * 0.5, -pitSize * 0.5);
    const c3 = new THREE.BoxGeometry(curbT, curbH, pitSize);
    c3.translate(pitSize * 0.5, curbH * 0.5, 0);
    const c4 = new THREE.BoxGeometry(curbT, curbH, pitSize);
    c4.translate(-pitSize * 0.5, curbH * 0.5, 0);
    this.planterCurbGeom = mergeGeometries([c1, c2, c3, c4], false) || c1;
    c1.dispose();
    c2.dispose();
    c3.dispose();
    c4.dispose();
    this.planterCurbGeom.userData.isSharedGeometry = true;

    this.planterSoilMat = matLib.getMaterial('soil', { color: 0x523f31, roughness: 0.96 });
    this.planterCurbMat = matLib.getMaterial('trotoar', { color: 0x8b949e, roughness: 0.90 });

    // 6. Sidewalk Terracotta Planter Pots (min.y === 0) & Architectural Street Bins (min.y === 0)
    const potBase = new THREE.CylinderGeometry(0.28, 0.21, 0.48, 10);
    potBase.translate(0, 0.24, 0);
    const potRim = new THREE.CylinderGeometry(0.31, 0.29, 0.08, 10);
    potRim.translate(0, 0.48, 0);
    this.potTerracottaGeom = mergeGeometries([potBase, potRim], false) || potBase;
    potBase.dispose();
    potRim.dispose();
    this.potTerracottaGeom.userData.isSharedGeometry = true;

    this.potFoliageGeom = AestheticLandscapeBuilder.buildOrganicCanopyCluster(
      [{ x: 0, y: 0.72, z: 0, rx: 0.36, ry: 0.26, rz: 0.36 }],
      9.4
    );
    this.potFoliageGeom.userData.isSharedGeometry = true;

    this.potTerracottaMat = new THREE.MeshStandardMaterial({
      color: 0xb86b4b,
      roughness: 0.90,
      metalness: 0.0,
    });
    this.potTerracottaMat.userData.isSharedMaterial = true;

    this.potFoliageMat = new THREE.MeshStandardMaterial({
      color: 0x628c54,
      map: refFol.map || null,
      normalMap: refFol.normalMap || null,
      normalScale: new THREE.Vector2(0.55, 0.55),
      alphaMap: ProceduralTextureGen.getLeafClusterAlphaMask(512),
      alphaTest: 0.45,
      transparent: false,
      side: THREE.DoubleSide,
      vertexColors: true,
      roughness: 0.88,
      metalness: 0.0,
    });
    this.potFoliageMat.userData.isSharedMaterial = true;
    applyFoliageSubsurfaceShader(this.potFoliageMat);

    const binBody = new THREE.CylinderGeometry(0.20, 0.18, 0.78, 10);
    binBody.translate(0, 0.39, 0);
    const binCap = new THREE.CylinderGeometry(0.215, 0.215, 0.08, 10);
    binCap.translate(0, 0.80, 0);
    this.streetBinGeom = mergeGeometries([binBody, binCap], false) || binBody;
    binBody.dispose();
    binCap.dispose();
    this.streetBinGeom.userData.isSharedGeometry = true;

    this.streetBinMat = new THREE.MeshStandardMaterial({
      color: 0x1e293b,
      roughness: 0.72,
      metalness: 0.18,
    });
    this.streetBinMat.userData.isSharedMaterial = true;

    // 7. Median Flowering Bougainvillea & Layered Tropical Shrub Planters
    const medCurb = new THREE.BoxGeometry(1.12, 0.24, 3.25);
    medCurb.translate(0, 0.12, 0);
    this.medianShrubCurbGeom = medCurb;

    const leafParts: THREE.BufferGeometry[] = [];
    for (let zi = -1; zi <= 1; zi++) {
      const bush = new THREE.DodecahedronGeometry(0.42, 0);
      bush.scale(1.18, 0.85, 1.35);
      bush.translate((zi % 2) * 0.08, 0.44, zi * 0.92);
      leafParts.push(bush);
    }
    const lowShrubL = new THREE.DodecahedronGeometry(0.30, 0);
    lowShrubL.scale(1.05, 0.75, 1.15);
    lowShrubL.translate(-0.24, 0.34, -0.42);
    leafParts.push(lowShrubL);
    const lowShrubR = new THREE.DodecahedronGeometry(0.30, 0);
    lowShrubR.scale(1.05, 0.75, 1.15);
    lowShrubR.translate(0.24, 0.34, 0.44);
    leafParts.push(lowShrubR);
    this.medianShrubLeafGeom = mergeGeometries(leafParts, false);
    for (const g of leafParts) g.dispose();

    const bloomParts: THREE.BufferGeometry[] = [];
    for (const [bx, by, bz] of [
      [-0.18, 0.68, -0.82],
      [0.20, 0.74, -0.08],
      [-0.14, 0.66, 0.78],
      [0.24, 0.56, 1.05],
      [-0.22, 0.58, -1.06],
    ]) {
      const bl = new THREE.DodecahedronGeometry(0.16, 0);
      bl.translate(bx, by, bz);
      bloomParts.push(bl);
    }
    this.medianShrubBloomGeom = mergeGeometries(bloomParts, false);
    for (const g of bloomParts) g.dispose();

    this.medianShrubLeafMat = new THREE.MeshStandardMaterial({ color: 0x2e6f3d, roughness: 0.86, metalness: 0.0 });
    this.medianShrubLeafMat.userData.isSharedMaterial = true;
    this.medianShrubBloomMat = new THREE.MeshStandardMaterial({ color: 0xec6f93, roughness: 0.74, metalness: 0.0 });
    this.medianShrubBloomMat.userData.isSharedMaterial = true;

    // 8. Ornamental Median Boulevard Palm (slender ringed trunk + fanned crown)
    const pTrunk = new THREE.CylinderGeometry(0.11, 0.19, 4.4, 8);
    pTrunk.translate(0, 2.2, 0);
    this.medianPalmTrunkGeom = pTrunk;

    const frondParts: THREE.BufferGeometry[] = [];
    for (let fi = 0; fi < 7; fi++) {
      const ang = (fi / 7) * Math.PI * 2;
      const frond = new THREE.ConeGeometry(0.42, 1.85, 5).toNonIndexed();
      frond.scale(1.0, 1.0, 0.25);
      frond.rotateX(1.18);
      frond.rotateY(ang);
      frond.translate(Math.sin(ang) * 0.85, 4.48, Math.cos(ang) * 0.85);
      frondParts.push(frond);
    }
    const crownCap = new THREE.DodecahedronGeometry(0.36, 0);
    crownCap.translate(0, 4.42, 0);
    frondParts.push(crownCap);
    this.medianPalmFrondGeom = mergeGeometries(frondParts, false);
    for (const g of frondParts) g.dispose();

    this.medianPalmTrunkMat = new THREE.MeshStandardMaterial({ color: 0x7a6554, roughness: 0.90, metalness: 0.0 });
    this.medianPalmTrunkMat.userData.isSharedMaterial = true;
    this.medianPalmFrondMat = new THREE.MeshStandardMaterial({ color: 0x3b7a45, roughness: 0.80, metalness: 0.0 });
    this.medianPalmFrondMat.userData.isSharedMaterial = true;

    // 9. Stainless Inverted-U Sidewalk Bike Racks (3 hoops on base bar)
    const rackParts: THREE.BufferGeometry[] = [];
    const baseRail = new THREE.BoxGeometry(0.12, 0.03, 1.55);
    baseRail.translate(0, 0.015, 0);
    rackParts.push(baseRail);
    for (const rz of [-0.55, 0, 0.55]) {
      const lPost = new THREE.CylinderGeometry(0.024, 0.024, 0.72, 6);
      lPost.translate(-0.24, 0.36, rz);
      rackParts.push(lPost);
      const rPost = new THREE.CylinderGeometry(0.024, 0.024, 0.72, 6);
      rPost.translate(0.24, 0.36, rz);
      rackParts.push(rPost);
      const topBar = new THREE.CylinderGeometry(0.024, 0.024, 0.52, 6);
      topBar.rotateZ(Math.PI / 2);
      topBar.translate(0, 0.72, rz);
      rackParts.push(topBar);
    }
    this.bikeRackGeom = mergeGeometries(rackParts, false);
    for (const g of rackParts) g.dispose();
    this.bikeRackMat = new THREE.MeshStandardMaterial({ color: 0x94a3b8, roughness: 0.32, metalness: 0.72 });
    this.bikeRackMat.userData.isSharedMaterial = true;

    // 10. Indonesian Architectural Street Signage Post
    const signPost = new THREE.CylinderGeometry(0.04, 0.048, 2.75, 8);
    signPost.translate(0, 1.375, 0);
    this.streetSignPostGeom = signPost;
    const signBoard = new THREE.BoxGeometry(0.82, 0.24, 0.045);
    signBoard.translate(0.32, 2.52, 0);
    this.streetSignBoardGeom = signBoard;
    this.streetSignBoardMat = new THREE.MeshStandardMaterial({ color: 0x166534, roughness: 0.55, metalness: 0.08 });
    this.streetSignBoardMat.userData.isSharedMaterial = true;

    // 11. Sidewalk Cafe / Angkringan Terrace Table + 2 Stools + Patio Parasol
    const cafeWParts: THREE.BufferGeometry[] = [];
    const tblTop = new THREE.CylinderGeometry(0.44, 0.44, 0.05, 10);
    tblTop.translate(0, 0.74, 0);
    cafeWParts.push(tblTop);
    const tblPed = new THREE.CylinderGeometry(0.045, 0.06, 0.72, 8);
    tblPed.translate(0, 0.36, 0);
    cafeWParts.push(tblPed);
    const paraPole = new THREE.CylinderGeometry(0.026, 0.026, 2.15, 6);
    paraPole.translate(0, 1.075, 0);
    cafeWParts.push(paraPole);
    for (const sz of [-0.62, 0.62]) {
      const stoolSeat = new THREE.CylinderGeometry(0.18, 0.18, 0.045, 8);
      stoolSeat.translate(0, 0.46, sz);
      cafeWParts.push(stoolSeat);
      const stoolLeg = new THREE.CylinderGeometry(0.032, 0.05, 0.44, 6);
      stoolLeg.translate(0, 0.22, sz);
      cafeWParts.push(stoolLeg);
    }
    this.cafeWoodGeom = mergeGeometries(cafeWParts, false);
    for (const g of cafeWParts) g.dispose();

    const paraCanopy = new THREE.ConeGeometry(1.05, 0.32, 8);
    paraCanopy.translate(0, 2.24, 0);
    this.cafeCanopyGeom = paraCanopy;
    this.cafeCanopyMat = new THREE.MeshStandardMaterial({ color: 0xf4ece1, roughness: 0.80, metalness: 0.02 });
    this.cafeCanopyMat.userData.isSharedMaterial = true;

    // 12. Warm Overhead Corridor String-Lights (Festoon Garland translated +4.55m above ground origin; base length 12.0m scaled exactly to pole-to-pole span)
    const wire = new THREE.CylinderGeometry(0.014, 0.014, 12.0, 5);
    wire.rotateX(Math.PI / 2);
    wire.translate(0, 4.55, 0);
    this.stringLightWireGeom = wire;
    const bulbParts: THREE.BufferGeometry[] = [];
    for (let bi = -2; bi <= 2; bi++) {
      const zOff = bi * 2.0;
      const sagY = 4.55 - 0.24 * (1 - (bi / 2.8) * (bi / 2.8));
      const b = new THREE.SphereGeometry(0.068, 6, 5);
      b.translate(0, sagY - 0.08, zOff);
      bulbParts.push(b);
    }
    this.stringLightBulbGeom = mergeGeometries(bulbParts, false);
    for (const g of bulbParts) g.dispose();
    this.stringLightWireMat = new THREE.MeshStandardMaterial({ color: 0x1e293b, roughness: 0.85 });
    this.stringLightWireMat.userData.isSharedMaterial = true;
    this.stringLightBulbMat = new THREE.MeshStandardMaterial({
      color: 0xfff5db,
      emissive: 0xffc864,
      emissiveIntensity: 0.35,
      roughness: 0.32,
    });
    this.stringLightBulbMat.userData.isSharedMaterial = true;
  }

  /**
   * Shared emissive material for Cable-Stayed flyover & bridge pylon aviation peak lights.
   * Driven dynamically by RoadPropPlacer.setNightGlow(factor).
   */
  public static getPylonBeaconMaterial(): THREE.MeshStandardMaterial {
    if (!this.pylonBeaconMat) {
      const isNightActive = this.currentNightGlowFactor > 0.01;
      this.pylonBeaconMat = new THREE.MeshStandardMaterial({
        color: 0xfc8296,
        emissive: new THREE.Color(0xfc8296),
        emissiveIntensity: isNightActive ? 0.4 + this.currentNightGlowFactor * 2.4 : 0.15,
        roughness: 0.30,
        metalness: 0.10,
      });
      this.pylonBeaconMat.userData.isSharedMaterial = true;
    }
    return this.pylonBeaconMat;
  }

  /**
   * Sets street lamp glow state based on solar elevation angle.
   * Smoothly ramps emissive intensity between dusk and night.
   */
  public static setNightGlow(factor: number): void {
    this.initMaterials();
    const clamped = THREE.MathUtils.clamp(factor, 0, 1);
    this.currentNightGlowFactor = clamped;
    const isNightActive = clamped > 0.01;

    if (this.lampGlowMat) {
      this.lampGlowMat.emissive.setHex(isNightActive ? 0xffcc66 : 0x000000);
      this.lampGlowMat.emissiveIntensity = isNightActive ? clamped * 3.2 : 0.0;
      this.lampGlowMat.color.lerpColors(new THREE.Color(0x475569), new THREE.Color(0xfff3d1), clamped);
    }

    const beaconMat = this.getPylonBeaconMaterial();
    beaconMat.emissive.setHex(0xfc8296);
    beaconMat.emissiveIntensity = isNightActive ? 0.4 + clamped * 2.4 : 0.15;

    if (this.opticalHaloMat) {
      this.opticalHaloMat.opacity = isNightActive ? clamped * 0.24 : 0.0;
    }

    if (this.groundPoolMat) {
      // Boost warm streetlight reflections over wet nighttime asphalt during rain
      const wetReflectBoost = 0.14 + 0.18 * this.currentWetnessFactor;
      this.groundPoolMat.opacity = isNightActive ? clamped * wetReflectBoost : 0.0;
    }

    if (this.bollardGlowMat) {
      this.bollardGlowMat.color.lerpColors(new THREE.Color(0x334155), new THREE.Color(0xffe099), clamped);
    }

    if (this.stringLightBulbMat) {
      this.stringLightBulbMat.emissiveIntensity = isNightActive ? 0.55 + clamped * 2.2 : 0.22;
    }

    for (const obj of this.registeredGlowMeshes) {
      // Prune detached objects whose root group has been cleared
      let hasParent = obj.parent !== null;
      if (hasParent) {
        obj.visible = isNightActive;
      } else {
        this.registeredGlowMeshes.delete(obj);
      }
    }
  }

  /**
   * Synchronizes wet-asphalt nighttime streetlight pool reflectance with WeatherSystem.wetnessFactor.
   */
  public static setWetness(factor: number): void {
    const clamped = THREE.MathUtils.clamp(factor, 0, 1);
    this.currentWetnessFactor = clamped;
    if (this.groundPoolMat) {
      const isNightActive = this.currentNightGlowFactor > 0.01;
      const wetReflectBoost = 0.14 + 0.18 * clamped;
      this.groundPoolMat.opacity = isNightActive ? this.currentNightGlowFactor * wetReflectBoost : 0.0;
    }
    const showOutdoorParasols = clamped <= 0.25;
    for (const obj of this.registeredRainHideMeshes) {
      if (obj.parent !== null) {
        obj.visible = showOutdoorParasols;
      } else {
        this.registeredRainHideMeshes.delete(obj);
      }
    }
  }

  /**
   * InstancedMesh for streetlights along road corridor (including under-hood glow cones & ground light pools)
   */
  public static addInstancedLights(
    group: THREE.Group,
    transforms: THREE.Matrix4[],
    poolTransforms?: THREE.Matrix4[]
  ): void {
    if (transforms.length === 0) return;
    this.initMaterials();

    const count = transforms.length;
    const isNightActive = this.currentNightGlowFactor > 0.01;

    const instancedPoles = new THREE.InstancedMesh(this.lightPoleGeom!, this.lightPoleMat!, count);
    instancedPoles.name = 'StreetLightPoles';
    instancedPoles.castShadow = true;

    const instancedBulbs = new THREE.InstancedMesh(this.bulbGeom!, this.lampGlowMat!, count);
    instancedBulbs.name = 'StreetLightBulbs';
    instancedBulbs.visible = isNightActive;

    const instancedHalos = new THREE.InstancedMesh(this.opticalHaloGeom!, this.opticalHaloMat!, count);
    instancedHalos.name = 'StreetLightHalos';
    instancedHalos.castShadow = false;
    instancedHalos.receiveShadow = false;
    instancedHalos.visible = isNightActive;

    const instancedPools = new THREE.InstancedMesh(this.groundPoolGeom!, this.groundPoolMat!, count);
    instancedPools.name = 'StreetLightGroundPools';
    instancedPools.castShadow = false;
    instancedPools.receiveShadow = false;
    instancedPools.renderOrder = 2;
    instancedPools.visible = isNightActive;

    for (let i = 0; i < count; i++) {
      instancedPoles.setMatrixAt(i, transforms[i]);
      instancedBulbs.setMatrixAt(i, transforms[i]);
      instancedHalos.setMatrixAt(i, transforms[i]);
      instancedPools.setMatrixAt(i, poolTransforms && poolTransforms[i] ? poolTransforms[i] : transforms[i]);
    }

    instancedPoles.instanceMatrix.needsUpdate = true;
    instancedBulbs.instanceMatrix.needsUpdate = true;
    instancedHalos.instanceMatrix.needsUpdate = true;
    instancedPools.instanceMatrix.needsUpdate = true;

    group.add(instancedPoles);
    group.add(instancedBulbs);
    group.add(instancedHalos);
    group.add(instancedPools);

    this.registeredGlowMeshes.add(instancedBulbs);
    this.registeredGlowMeshes.add(instancedHalos);
    this.registeredGlowMeshes.add(instancedPools);
  }

  /**
   * InstancedMesh for shade trees along road sidewalk
   */
  public static addInstancedTrees(group: THREE.Group, transforms: THREE.Matrix4[]): void {
    if (transforms.length === 0) return;
    this.initMaterials();

    const count = transforms.length;
    const instancedTrunks = new THREE.InstancedMesh(this.treeTrunkGeom!, this.treeTrunkMat!, count);
    instancedTrunks.castShadow = true;
    instancedTrunks.receiveShadow = true;

    const instancedFoliage = new THREE.InstancedMesh(this.treeFoliageGeom!, this.treeFoliageMat!, count);
    instancedFoliage.castShadow = true;
    instancedFoliage.receiveShadow = true;

    for (let i = 0; i < count; i++) {
      instancedTrunks.setMatrixAt(i, transforms[i]);
      instancedFoliage.setMatrixAt(i, transforms[i]);
    }

    instancedTrunks.instanceMatrix.needsUpdate = true;
    instancedFoliage.instanceMatrix.needsUpdate = true;

    group.add(instancedTrunks);
    group.add(instancedFoliage);
  }

  public static createStreetLight(position: THREE.Vector3, rotationY: number): THREE.Group {
    this.initMaterials();

    const isNightActive = this.currentNightGlowFactor > 0.01;
    const group = new THREE.Group();
    group.position.copy(position);
    group.rotation.y = rotationY;

    const poleMesh = new THREE.Mesh(this.lightPoleGeom!, this.lightPoleMat!);
    poleMesh.castShadow = true;
    group.add(poleMesh);

    const bulb = new THREE.Mesh(this.bulbGeom!, this.lampGlowMat!);
    bulb.name = 'StreetLightBulb';
    bulb.visible = isNightActive;
    group.add(bulb);

    const halo = new THREE.Mesh(this.opticalHaloGeom!, this.opticalHaloMat!);
    halo.name = 'StreetLightHalos';
    halo.visible = isNightActive;
    group.add(halo);

    const pool = new THREE.Mesh(this.groundPoolGeom!, this.groundPoolMat!);
    pool.name = 'StreetLightGroundPools';
    pool.renderOrder = 2;
    pool.visible = isNightActive;
    group.add(pool);

    this.registeredGlowMeshes.add(bulb);
    this.registeredGlowMeshes.add(halo);
    this.registeredGlowMeshes.add(pool);

    return group;
  }

  public static createShadeTree(position: THREE.Vector3, scale: number = 1.0): THREE.Group {
    this.initMaterials();

    const group = new THREE.Group();
    group.position.copy(position);
    group.scale.setScalar(scale);

    const trunk = new THREE.Mesh(this.treeTrunkGeom!, this.treeTrunkMat!);
    trunk.castShadow = true;
    trunk.receiveShadow = true;
    group.add(trunk);

    const foliage = new THREE.Mesh(this.treeFoliageGeom!, this.treeFoliageMat!);
    foliage.castShadow = true;
    foliage.receiveShadow = true;
    group.add(foliage);

    return group;
  }

  public static addInstancedBollards(group: THREE.Group, transforms: THREE.Matrix4[]): void {
    if (transforms.length === 0) return;
    this.initMaterials();

    const count = transforms.length;
    const posts = new THREE.InstancedMesh(this.bollardPostGeom!, this.bollardPostMat!, count);
    posts.castShadow = false;
    const glows = new THREE.InstancedMesh(this.bollardGlowGeom!, this.bollardGlowMat!, count);
    glows.castShadow = false;

    for (let i = 0; i < count; i++) {
      posts.setMatrixAt(i, transforms[i]);
      glows.setMatrixAt(i, transforms[i]);
    }
    posts.instanceMatrix.needsUpdate = true;
    glows.instanceMatrix.needsUpdate = true;
    group.add(posts);
    group.add(glows);
  }

  public static addInstancedBenches(group: THREE.Group, transforms: THREE.Matrix4[]): void {
    if (transforms.length === 0) return;
    this.initMaterials();

    const count = transforms.length;
    const wood = new THREE.InstancedMesh(this.benchWoodGeom!, this.benchWoodMat!, count);
    wood.castShadow = false;
    wood.receiveShadow = true;
    const iron = new THREE.InstancedMesh(this.benchIronGeom!, this.benchIronMat!, count);
    iron.castShadow = false;
    iron.receiveShadow = true;

    for (let i = 0; i < count; i++) {
      wood.setMatrixAt(i, transforms[i]);
      iron.setMatrixAt(i, transforms[i]);
    }
    wood.instanceMatrix.needsUpdate = true;
    iron.instanceMatrix.needsUpdate = true;
    group.add(wood);
    group.add(iron);
  }

  public static addInstancedPlanterPits(group: THREE.Group, transforms: THREE.Matrix4[]): void {
    if (transforms.length === 0) return;
    this.initMaterials();

    const count = transforms.length;
    const soils = new THREE.InstancedMesh(this.planterSoilGeom!, this.planterSoilMat!, count);
    soils.castShadow = false;
    soils.receiveShadow = true;
    const curbs = new THREE.InstancedMesh(this.planterCurbGeom!, this.planterCurbMat!, count);
    curbs.castShadow = false;
    curbs.receiveShadow = true;

    for (let i = 0; i < count; i++) {
      soils.setMatrixAt(i, transforms[i]);
      curbs.setMatrixAt(i, transforms[i]);
    }
    soils.instanceMatrix.needsUpdate = true;
    curbs.instanceMatrix.needsUpdate = true;
    group.add(soils);
    group.add(curbs);
  }

  public static addInstancedTerracottaPots(group: THREE.Group, transforms: THREE.Matrix4[]): void {
    if (transforms.length === 0) return;
    this.initMaterials();
    const count = transforms.length;
    const pots = new THREE.InstancedMesh(this.potTerracottaGeom!, this.potTerracottaMat!, count);
    pots.name = 'SidewalkTerracottaPots';
    pots.castShadow = false;
    pots.receiveShadow = true;
    const foliage = new THREE.InstancedMesh(this.potFoliageGeom!, this.potFoliageMat!, count);
    foliage.name = 'SidewalkPotFoliage';
    foliage.castShadow = false;
    foliage.receiveShadow = true;
    for (let i = 0; i < count; i++) {
      pots.setMatrixAt(i, transforms[i]);
      foliage.setMatrixAt(i, transforms[i]);
    }
    pots.instanceMatrix.needsUpdate = true;
    foliage.instanceMatrix.needsUpdate = true;
    group.add(pots);
    group.add(foliage);
  }

  public static addInstancedStreetBins(group: THREE.Group, transforms: THREE.Matrix4[]): void {
    if (transforms.length === 0) return;
    this.initMaterials();
    const count = transforms.length;
    const bins = new THREE.InstancedMesh(this.streetBinGeom!, this.streetBinMat!, count);
    bins.name = 'SidewalkStreetBins';
    bins.castShadow = false;
    bins.receiveShadow = true;
    for (let i = 0; i < count; i++) {
      bins.setMatrixAt(i, transforms[i]);
    }
    bins.instanceMatrix.needsUpdate = true;
    group.add(bins);
  }

  public static createBollardLight(pos: THREE.Vector3): THREE.Group {
    this.initMaterials();
    const g = new THREE.Group();
    g.position.copy(pos);

    const post = new THREE.Mesh(this.bollardPostGeom!, this.bollardPostMat!);
    post.castShadow = false;
    g.add(post);

    const glow = new THREE.Mesh(this.bollardGlowGeom!, this.bollardGlowMat!);
    glow.castShadow = false;
    g.add(glow);

    return g;
  }

  public static createParkBench(pos: THREE.Vector3, rotY: number = 0): THREE.Group {
    this.initMaterials();
    const g = new THREE.Group();
    g.position.copy(pos);
    g.rotation.y = rotY;

    const wood = new THREE.Mesh(this.benchWoodGeom!, this.benchWoodMat!);
    wood.castShadow = true;
    g.add(wood);

    const iron = new THREE.Mesh(this.benchIronGeom!, this.benchIronMat!);
    iron.castShadow = false;
    g.add(iron);

    return g;
  }

  public static createTreePlanterPit(pos: THREE.Vector3): THREE.Group {
    this.initMaterials();
    const g = new THREE.Group();
    g.position.copy(pos);

    const soil = new THREE.Mesh(this.planterSoilGeom!, this.planterSoilMat!);
    soil.castShadow = false;
    soil.receiveShadow = true;
    g.add(soil);

    const curbs = new THREE.Mesh(this.planterCurbGeom!, this.planterCurbMat!);
    curbs.castShadow = false;
    curbs.receiveShadow = true;
    g.add(curbs);

    return g;
  }

  /**
   * Optional drop-in Blender 3D (.glb) override hook for streetscape props.
   * Swaps live `InstancedWorldBatcher` prop buckets while keeping streetlight bulbs, halos & ground pools intact.
   * Restores procedural geometry cleanly when reset.
   */
  public static async tryApplyBlenderPropOverrides(
    propBatcher?: {
      hasSpecies(key: string): boolean;
      replaceSpecies(key: string, parts: any[]): boolean;
    } | null
  ): Promise<number> {
    this.initMaterials();
    if (!this.proceduralLightPoleGeom && this.lightPoleGeom) {
      this.proceduralLightPoleGeom = this.lightPoleGeom;
    }
    if (!this.proceduralBenchWoodGeom && this.benchWoodGeom) {
      this.proceduralBenchWoodGeom = this.benchWoodGeom;
    }
    if (!this.proceduralBenchIronGeom && this.benchIronGeom) {
      this.proceduralBenchIronGeom = this.benchIronGeom;
    }

    let applied = 0;

    await blenderAssetManager.loadSlot('props', 'street_lamp');
    const lampParts = blenderAssetManager.getCalibratedInstancedParts('props', 'street_lamp');
    if (lampParts && lampParts.length > 0) {
      this.lightPoleGeom = lampParts[0].geometry;
      applied++;
      if (propBatcher && propBatcher.hasSpecies('road_lights')) {
        propBatcher.replaceSpecies('road_lights', [
          ...lampParts.map((p, idx) => ({
            name: `RoadLightCustom_${idx}_${p.name}`,
            geometry: p.geometry,
            material: p.material,
            castShadow: true,
            receiveShadow: true,
          })),
          { name: 'RoadLightBulbs', geometry: this.bulbGeom!, material: this.lampGlowMat!, castShadow: false },
          { name: 'RoadLightHalos', geometry: this.opticalHaloGeom!, material: this.opticalHaloMat!, castShadow: false, receiveShadow: false },
          { name: 'RoadLightPools', geometry: this.groundPoolGeom!, material: this.groundPoolMat!, castShadow: false, receiveShadow: false, renderOrder: 2 },
        ]);
      }
    } else if (this.proceduralLightPoleGeom && this.lightPoleGeom !== this.proceduralLightPoleGeom) {
      this.lightPoleGeom = this.proceduralLightPoleGeom;
      if (propBatcher && propBatcher.hasSpecies('road_lights')) {
        propBatcher.replaceSpecies('road_lights', [
          { name: 'RoadLightPoles', geometry: this.lightPoleGeom, material: this.lightPoleMat!, castShadow: true },
          { name: 'RoadLightBulbs', geometry: this.bulbGeom!, material: this.lampGlowMat!, castShadow: false },
          { name: 'RoadLightHalos', geometry: this.opticalHaloGeom!, material: this.opticalHaloMat!, castShadow: false, receiveShadow: false },
          { name: 'RoadLightPools', geometry: this.groundPoolGeom!, material: this.groundPoolMat!, castShadow: false, receiveShadow: false, renderOrder: 2 },
        ]);
      }
    }

    await blenderAssetManager.loadSlot('props', 'bench');
    const benchParts = blenderAssetManager.getCalibratedInstancedParts('props', 'bench');
    if (benchParts && benchParts.length > 0) {
      this.benchWoodGeom = benchParts[0].geometry;
      applied++;
      if (propBatcher && propBatcher.hasSpecies('road_benches')) {
        propBatcher.replaceSpecies(
          'road_benches',
          benchParts.map((p, idx) => ({
            name: `RoadBenchCustom_${idx}_${p.name}`,
            geometry: p.geometry,
            material: p.material,
            castShadow: true,
            receiveShadow: true,
          }))
        );
      }
    } else if (this.proceduralBenchWoodGeom && this.benchWoodGeom !== this.proceduralBenchWoodGeom) {
      this.benchWoodGeom = this.proceduralBenchWoodGeom;
      if (propBatcher && propBatcher.hasSpecies('road_benches')) {
        propBatcher.replaceSpecies('road_benches', [
          { name: 'RoadBenchWood', geometry: this.benchWoodGeom, material: this.benchWoodMat!, castShadow: true },
          { name: 'RoadBenchIron', geometry: this.proceduralBenchIronGeom ?? this.benchIronGeom!, material: this.benchIronMat!, castShadow: false },
        ]);
      }
    }

    const trashGltf = await blenderAssetManager.loadSlot('props', 'trash_bin');
    if (trashGltf) {
      applied++;
    }
    return applied;
  }
}
