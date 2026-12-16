import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { applyWindShader, applyFoliageSubsurfaceShader } from '../materials/WindShader';
import { ProceduralTextureGen } from '../materials/ProceduralTextureGen';
import type { RoadEdge, RoadProfile } from './RoadTypes';
import type { RoadGraph } from './RoadGraph';
import type { RoadManager } from './RoadManager';
import type { Terrain } from '../world/Terrain';
import type { InstancedWorldBatcher } from '../world/InstancedWorldBatcher';
import { WasmCoreBridge } from '../wasm/WasmCoreBridge';
import { WasmGeometryBridge, ArenaBufferViews } from '../wasm/WasmGeometryBridge';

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
  private static bulbGeom: THREE.BufferGeometry | null = null;
  private static opticalHaloGeom: THREE.BufferGeometry | null = null;
  private static opticalHaloMat: THREE.MeshBasicMaterial | null = null;
  private static groundPoolGeom: THREE.BufferGeometry | null = null;
  private static groundPoolMat: THREE.MeshBasicMaterial | null = null;
  private static currentNightGlowFactor: number = 0;
  private static currentWetnessFactor: number = 0;
  private static registeredGlowMeshes: Set<THREE.Object3D> = new Set();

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

  private static planterSoilGeom: THREE.BufferGeometry | null = null;
  private static planterCurbGeom: THREE.BufferGeometry | null = null;
  private static planterSoilMat: THREE.MeshStandardMaterial | null = null;
  private static planterCurbMat: THREE.MeshStandardMaterial | null = null;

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

    const sampleAtT = (t: number): { norm: THREE.Vector3; gy: number; isBridge: boolean } => {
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
      return { norm, gy, isBridge };
    };

    const resolvePropY = (_wx: number, _wz: number, lerpedGy: number, _onBridge: boolean): number => {
      return lerpedGy + sidewalkStep;
    };

    // 1. Street Lights, Companion Bollards, and Park Benches (All Instanced)
    const lightTransforms: THREE.Matrix4[] = [];
    const lightPoolTransforms: THREE.Matrix4[] = [];
    const bollardTransforms: THREE.Matrix4[] = [];
    const benchTransforms: THREE.Matrix4[] = [];
    if (profile.hasStreetLights && profile.lightSpacing > 0) {
      const poleOffset =
        profile.width * 0.5 +
        (swWidth > 0 ? Math.min(0.95, Math.max(0.55, swWidth * 0.28)) : 0.65);
      const poolOffset = Math.max(0, poleOffset - 1.35);

      const tryPlaceStreetLight = (distAlong: number, side: 1 | -1, withSidewalkProps: boolean): void => {
        if (distAlong < startRadius + 3.0 || distAlong >= edge.length - endRadius - 3.0) return;
        const t = distAlong / edge.length;
        const pt = graph.sampleBezier(edge.controlPoints, t);
        const { norm, gy, isBridge } = sampleAtT(t);
        if (side === -1 && isBridge && swWidth <= 0) return;

        const lightPos = pt.clone().addScaledVector(norm, side * poleOffset);
        lightPos.y = resolvePropY(lightPos.x, lightPos.z, gy, isBridge);

        // Check if lightPos falls on another road's asphalt
        const lightOverlapsOtherRoad = roadManager
          ? roadManager.isPointOnRoadAsphalt(lightPos.x, lightPos.z, 0.4, edge.id)
          : false;

        if (!lightOverlapsOtherRoad) {
          const m = new THREE.Matrix4();
          // +Z arm/lantern head points inward toward the road centerline (-side * norm)
          m.makeRotationY(Math.atan2(-side * norm.x, -side * norm.z));
          m.setPosition(lightPos);
          lightTransforms.push(m);

          // Ground pool matrix sits slightly toward the lane under the lantern head while keeping lightPos.y invariant
          const poolPos = pt.clone().addScaledVector(norm, side * poolOffset);
          poolPos.y = lightPos.y;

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

          // Add companion bollard light nearby on sidewalk
          if (withSidewalkProps && swWidth > 0 && distAlong + 6 < edge.length - endRadius - 2.0) {
            const bollardOffset = lateralOffset;
            const bollardPos = pt.clone().addScaledVector(norm, bollardOffset);
            bollardPos.y = resolvePropY(bollardPos.x, bollardPos.z, gy, isBridge);

            const bollardOverlaps = roadManager
              ? roadManager.isPointOnRoadAsphalt(bollardPos.x, bollardPos.z, 0.4, edge.id)
              : false;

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
        tryPlaceStreetLight(d, 1, true);
        // Stagger opposite side along the opposite curb so carriageway lanes are bathed cleanly from both edges
        tryPlaceStreetLight(d + profile.lightSpacing * 0.5, -1, false);

        // Add park bench between light intervals
        if (swWidth >= 2.5 && d + profile.lightSpacing * 0.4 < edge.length - endRadius - 2.0) {
          const benchT = (d + profile.lightSpacing * 0.4) / edge.length;
          const benchBase = graph.sampleBezier(edge.controlPoints, benchT);
          const { norm: benchNorm, gy: benchGy, isBridge: benchBridge } = sampleAtT(benchT);

          const benchOffset = lateralOffset;
          const benchPos = benchBase.clone().addScaledVector(benchNorm, benchOffset);
          benchPos.y = resolvePropY(benchPos.x, benchPos.z, benchGy, benchBridge);

          const benchOverlaps = roadManager
            ? roadManager.isPointOnRoadAsphalt(benchPos.x, benchPos.z, 0.4, edge.id)
            : false;

          if (!benchOverlaps) {
            const rotY = Math.atan2(benchNorm.x, benchNorm.z) + Math.PI;
            const bm = new THREE.Matrix4();
            bm.makeRotationY(rotY);
            bm.setPosition(benchPos);
            benchTransforms.push(bm);
          }
        }

        d += profile.lightSpacing;
      }
    }

    // 2. Trees and Planter Pits (negative normal flank, both Instanced)
    const treeTransforms: THREE.Matrix4[] = [];
    const planterTransforms: THREE.Matrix4[] = [];
    if (profile.hasTrees && profile.treeSpacing > 0 && swWidth > 0) {
      let d = Math.max(startRadius + 3.0, profile.treeSpacing * 0.7);
      while (d < edge.length - endRadius - 3.0) {
        const t = d / edge.length;
        const pt = graph.sampleBezier(edge.controlPoints, t);
        const { norm, gy, isBridge: onBridgeSpan } = sampleAtT(t);

        const treeOffset = -lateralOffset;
        const treePos = pt.clone().addScaledVector(norm, treeOffset);
        treePos.y = resolvePropY(treePos.x, treePos.z, gy, onBridgeSpan);

        // Check if treePos falls on another road's asphalt
        const treeOverlapsOtherRoad = roadManager
          ? roadManager.isPointOnRoadAsphalt(treePos.x, treePos.z, 0.4, edge.id)
          : false;

        if (!treeOverlapsOtherRoad && !onBridgeSpan) {
          const scale = 0.95 + ((Math.floor(d) * 31) % 5) * 0.05;
          const m = new THREE.Matrix4();
          m.makeScale(scale, scale, scale);
          m.setPosition(treePos);
          treeTransforms.push(m);

          // Tree Planter Pit around every tree
          const pm = new THREE.Matrix4();
          pm.setPosition(treePos);
          planterTransforms.push(pm);
        }

        d += profile.treeSpacing;
      }
    }

    const batcher = roadManager?.propBatcher;
    if (batcher) {
      RoadPropPlacer.syncEdgeToBatcher(batcher, edge.id, {
        lightTransforms,
        lightPoolTransforms,
        bollardTransforms,
        benchTransforms,
        treeTransforms,
        planterTransforms,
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
    if (bulbsMesh) this.registeredGlowMeshes.add(bulbsMesh);
    if (halosMesh) this.registeredGlowMeshes.add(halosMesh);
    if (poolsMesh) this.registeredGlowMeshes.add(poolsMesh);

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
            { name: 'RoadBenchWood', geometry: this.benchWoodGeom!, material: this.benchWoodMat!, castShadow: true },
            { name: 'RoadBenchIron', geometry: this.benchIronGeom!, material: this.benchIronMat!, castShadow: false },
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

    // 2. Tropical Umbrella Shade Tree (Pohon Trembesi Malioboro Multi-Cluster)
    const baseTrunk = new THREE.CylinderGeometry(0.24, 0.42, 2.8, 8);
    baseTrunk.translate(0, 1.4, 0);

    const b1 = new THREE.CylinderGeometry(0.14, 0.22, 1.8, 6);
    b1.rotateZ(0.4);
    b1.rotateY(0.3);
    b1.translate(0.45, 2.7, 0.15);

    const b2 = new THREE.CylinderGeometry(0.13, 0.20, 1.7, 6);
    b2.rotateZ(-0.38);
    b2.rotateY(2.2);
    b2.translate(-0.4, 2.8, 0.35);

    const b3 = new THREE.CylinderGeometry(0.14, 0.21, 1.8, 6);
    b3.rotateZ(-0.35);
    b3.rotateY(-2.1);
    b3.translate(-0.3, 2.6, -0.4);

    const mergedTrunk = mergeGeometries([baseTrunk, b1, b2, b3], false);
    this.treeTrunkGeom = mergedTrunk || baseTrunk;

    this.treeTrunkMat = new THREE.MeshStandardMaterial({
      color: 0x452e1e,
      roughness: 0.92
    });

    // Multi-layered lush tropical canopy generator (14 organic foliage pads with sunlit/shadow vertex AO)
    const canopyClusters: [number, number, number, number, number, number, number][] = [
      // [x, y, z, radius, scaleX, scaleY, scaleZ]
      // Lower shadow skirt layer
      [-1.85, 3.65, 0.95, 1.55, 1.28, 0.52, 1.22],
      [1.90, 3.70, -0.80, 1.55, 1.25, 0.52, 1.26],
      [0.65, 3.60, 1.85, 1.50, 1.24, 0.50, 1.20],
      [-0.75, 3.68, -1.80, 1.48, 1.22, 0.52, 1.24],
      [1.45, 3.55, 1.35, 1.38, 1.20, 0.48, 1.18],
      [-1.45, 3.62, -1.25, 1.38, 1.18, 0.50, 1.20],
      // Mid dense umbrella layer
      [0.0, 4.35, 0.0, 2.35, 1.32, 0.58, 1.32],
      [-1.25, 4.45, 0.55, 1.75, 1.25, 0.56, 1.22],
      [1.30, 4.50, -0.45, 1.75, 1.22, 0.56, 1.25],
      [0.35, 4.40, 1.30, 1.65, 1.24, 0.55, 1.20],
      [-0.40, 4.48, -1.25, 1.62, 1.20, 0.55, 1.24],
      // Upper sunlit crown layer
      [-0.45, 5.10, 0.25, 1.55, 1.22, 0.55, 1.20],
      [0.55, 5.15, -0.25, 1.50, 1.20, 0.55, 1.22],
      [0.05, 5.55, 0.05, 1.30, 1.18, 0.54, 1.18],
    ];

    const foliageParts: THREE.BufferGeometry[] = [];
    const shadowTint = new THREE.Color(0x1f4718);
    const midTint = new THREE.Color(0x2f6b22);
    const sunTint = new THREE.Color(0x529936);
    const tmpColor = new THREE.Color();

    for (let idx = 0; idx < canopyClusters.length; idx++) {
      const [cx, cy, cz, r, sx, sy, sz] = canopyClusters[idx];
      const pad = new THREE.IcosahedronGeometry(r, 1);
      // Subtle organic vertex perturbation so no cluster looks like a plain sphere
      const posAttr = pad.attributes.position;
      const colors = new Float32Array(posAttr.count * 3);
      for (let v = 0; v < posAttr.count; v++) {
        const vx = posAttr.getX(v);
        const vy = posAttr.getY(v);
        const vz = posAttr.getZ(v);
        const wave = 1.0 + 0.12 * Math.sin(vx * 2.7 + idx) * Math.cos(vz * 2.9 - idx * 0.5);
        const px = vx * sx * wave + cx;
        const py = vy * sy * (vy < 0 ? 0.78 : 1.05) + cy;
        const pz = vz * sz * wave + cz;
        posAttr.setXYZ(v, px, py, pz);

        const hNorm = THREE.MathUtils.clamp((py - 3.1) / 2.8, 0, 1);
        if (hNorm < 0.45) {
          tmpColor.lerpColors(shadowTint, midTint, hNorm / 0.45);
        } else {
          tmpColor.lerpColors(midTint, sunTint, (hNorm - 0.45) / 0.55);
        }
        colors[v * 3] = tmpColor.r;
        colors[v * 3 + 1] = tmpColor.g;
        colors[v * 3 + 2] = tmpColor.b;
      }
      pad.setAttribute('color', new THREE.BufferAttribute(colors, 3));
      pad.computeVertexNormals();
      foliageParts.push(pad);
    }

    const mergedFoliage = mergeGeometries(foliageParts, false);
    this.treeFoliageGeom = mergedFoliage || foliageParts[0];

    // Anchor road tree root base strictly at local Y = 0.0 (never geometry.center())
    this.treeTrunkGeom.computeBoundingBox();
    const trunkMinY = this.treeTrunkGeom.boundingBox ? this.treeTrunkGeom.boundingBox.min.y : 0;
    if (Math.abs(trunkMinY) > 1e-4) {
      this.treeTrunkGeom.translate(0, -trunkMinY, 0);
      this.treeTrunkGeom.computeBoundingBox();
      this.treeFoliageGeom.translate(0, -trunkMinY, 0);
      this.treeFoliageGeom.computeBoundingBox();
    }

    this.treeFoliageMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      vertexColors: true,
      flatShading: true,
      roughness: 0.78,
      metalness: 0.02
    });
    this.treeFoliageMat.userData.isSharedMaterial = true;
    applyFoliageSubsurfaceShader(this.treeFoliageMat);

    // Mark shared street light & tree geometries/materials
    this.lightPoleGeom.userData.isSharedGeometry = true;
    this.bulbGeom.userData.isSharedGeometry = true;
    this.lightPoleMat.userData.isSharedMaterial = true;
    this.lampGlowMat.userData.isSharedMaterial = true;
    this.treeTrunkGeom.userData.isSharedGeometry = true;
    this.treeTrunkMat.userData.isSharedMaterial = true;
    this.treeFoliageGeom.userData.isSharedGeometry = true;

    // 3. Cached Companion Bollard Light
    this.bollardPostGeom = new THREE.CylinderGeometry(0.08, 0.08, 0.85, 10);
    this.bollardPostGeom.translate(0, 0.425, 0);
    this.bollardPostGeom.userData.isSharedGeometry = true;

    this.bollardGlowGeom = new THREE.CylinderGeometry(0.07, 0.07, 0.15, 10);
    this.bollardGlowGeom.translate(0, 0.75, 0);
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

    // 5. Cached Tree Planter Pit (Soil + Merged 4 Concrete Curbs)
    this.planterSoilGeom = new THREE.PlaneGeometry(1.8, 1.8);
    this.planterSoilGeom.rotateX(-Math.PI / 2);
    this.planterSoilGeom.translate(0, 0.01, 0);
    this.planterSoilGeom.userData.isSharedGeometry = true;

    const pitSize = 2.0;
    const curbT = 0.12;
    const curbH = 0.14;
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

    this.planterSoilMat = new THREE.MeshStandardMaterial({ color: 0x3f2e21, roughness: 0.95 });
    this.planterSoilMat.userData.isSharedMaterial = true;
    this.planterCurbMat = new THREE.MeshStandardMaterial({ color: 0x94a3b8, roughness: 0.85 });
    this.planterCurbMat.userData.isSharedMaterial = true;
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
    wood.castShadow = true;
    const iron = new THREE.InstancedMesh(this.benchIronGeom!, this.benchIronMat!, count);
    iron.castShadow = false;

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
}
