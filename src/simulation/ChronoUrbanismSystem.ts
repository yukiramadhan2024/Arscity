import * as THREE from 'three';
import type { RoadManager } from '../roads/RoadManager';
import type { BuildingManager } from '../buildings/BuildingManager';
import type { LandscapeManager } from '../world/LandscapeManager';
import type { TransitWalkabilitySystem } from './TransitWalkabilitySystem';
import type { Terrain } from '../world/Terrain';
import { ROAD_PROFILES } from '../roads/RoadTypes';
import { RoadPropPlacer } from '../roads/RoadPropPlacer';
import type { WeatherType } from '../world/WeatherSystem';

export type ChronoUrbanismPhase = 'off_peak' | 'morning_market' | 'midday_terrace' | 'evening_angkringan';

export interface ChronoCorridorProfile {
  id: string;
  edgeId: string;
  roadType: string;
  position: THREE.Vector3;
  yaw: number;
  side: 1 | -1;
  sidewalkWidthM: number;
  walkabilityScore: number; // 0..100
  shadeScore: number; // 0..1
  hasRukoForecourt: boolean;
  nearestHalteDistM: number;
  qualifiesForMorningMarket: boolean;
  qualifiesForMiddayTerrace: boolean;
  qualifiesForAngkringan: boolean; // STRICT: sidewalkWidthM >= 2.2m AND walkabilityScore >= 60
}

export interface ChronoUrbanismTelemetry {
  activePhase: ChronoUrbanismPhase;
  phaseLabel: string;
  totalCorridorsEvaluated: number;
  morningStallCount: number;
  middayParasolCount: number;
  eveningAngkringanCount: number;
  eveningLesehanCount: number;
  eveningLanternCount: number;
  grillSmokeWispCount: number;
  qualifiedAngkringanCorridors: number;
  rejectedNarrowCorridors: number;
}

interface GrillSmokeOrigin {
  pos: THREE.Vector3;
  phaseOffset: number;
}

export const MORNING_START_H = 6.0;
export const MORNING_END_H = 9.5;
export const MIDDAY_START_H = 11.5;
export const MIDDAY_END_H = 14.5;
export const EVENING_START_H = 18.0;
export const EVENING_END_H = 22.5;

export const ANGKRINGAN_MIN_SIDEWALK_M = 2.2;
export const ANGKRINGAN_MIN_WALKABILITY = 60;

/**
 * Pure deterministic phase classifier for Arscity's 3-Phase Chrono-Urbanism.
 */
export function evaluateChronoUrbanismPhase(hour: number): ChronoUrbanismPhase {
  const h = ((hour % 24) + 24) % 24;
  if (h >= MORNING_START_H && h <= MORNING_END_H) return 'morning_market';
  if (h >= MIDDAY_START_H && h <= MIDDAY_END_H) return 'midday_terrace';
  if (h >= EVENING_START_H && h <= EVENING_END_H) return 'evening_angkringan';
  return 'off_peak';
}

export function getChronoPhaseLabel(phase: ChronoUrbanismPhase): string {
  switch (phase) {
    case 'morning_market':
      return 'Pasar Pagi & Komuter (06:00-09:30)';
    case 'midday_terrace':
      return 'Teras Kafe & Naungan Siang (11:30-14:30)';
    case 'evening_angkringan':
      return 'Angkringan & Lesehan Malam (18:00-22:30)';
    default:
      return 'Koridor Transisi';
  }
}

/**
 * ChronoUrbanismSystem (Arscity v9.0 Gate 3)
 *
 * Transforms Indonesian street corridors organically across 3 real daily urban phases
 * strictly driven by measured urban spatial criteria (sidewalk width, walkability score,
 * ruko forecourts, shade canopy, transit Halte proximity — never random placement).
 */
export class ChronoUrbanismSystem {
  private readonly scene: THREE.Scene;
  public readonly rootGroup: THREE.Group;
  public readonly morningGroup: THREE.Group;
  public readonly middayGroup: THREE.Group;
  public readonly eveningGroup: THREE.Group;

  private readonly smokePoints: THREE.Points;
  private readonly smokeGeo: THREE.BufferGeometry;
  private readonly smokePositions: Float32Array;
  private readonly smokeMat: THREE.PointsMaterial;
  private warmPoolTexture: THREE.CanvasTexture | null = null;
  private smokeOrigins: GrillSmokeOrigin[] = [];

  private corridors: ChronoCorridorProfile[] = [];
  private activePhase: ChronoUrbanismPhase = 'off_peak';
  private simTime: number = 0;
  private isHiddenFor2D: boolean = false;

  private morningStallCount: number = 0;
  private middayParasolCount: number = 0;
  private eveningAngkringanCount: number = 0;
  private eveningLesehanCount: number = 0;
  private eveningLanternCount: number = 0;
  private rejectedNarrowCorridors: number = 0;

  private readonly _mat = new THREE.Matrix4();
  private readonly _pos = new THREE.Vector3();
  private readonly _quat = new THREE.Quaternion();
  private readonly _scale = new THREE.Vector3();

  public static readonly MAX_SMOKE_WISPS = 96;

  constructor(scene: THREE.Scene) {
    this.scene = scene;
    this.rootGroup = new THREE.Group();
    this.rootGroup.name = 'ChronoUrbanismMasterGroup';

    this.morningGroup = new THREE.Group();
    this.morningGroup.name = 'ChronoMorningMarketGroup';
    this.morningGroup.visible = false;

    this.middayGroup = new THREE.Group();
    this.middayGroup.name = 'ChronoMiddayTerraceGroup';
    this.middayGroup.visible = false;

    this.eveningGroup = new THREE.Group();
    this.eveningGroup.name = 'ChronoEveningAngkringanGroup';
    this.eveningGroup.visible = false;

    this.smokePositions = new Float32Array(ChronoUrbanismSystem.MAX_SMOKE_WISPS * 3);
    this.smokeGeo = new THREE.BufferGeometry();
    this.smokeGeo.setAttribute('position', new THREE.BufferAttribute(this.smokePositions, 3));
    this.smokeGeo.setDrawRange(0, 0);
    const smokeTex = this.createSoftSmokeTexture();
    this.smokeMat = new THREE.PointsMaterial({
      color: 0xfef3c7, // Soft warm charcoal-lit woodsmoke wisps
      size: 0.82,
      sizeAttenuation: true,
      transparent: true,
      opacity: 0.28,
      depthWrite: false,
      ...(smokeTex ? { map: smokeTex } : {}),
    });
    this.smokePoints = new THREE.Points(this.smokeGeo, this.smokeMat);
    this.smokePoints.name = 'AngkringanGrillSmokeWisps';
    this.smokePoints.frustumCulled = false;
    this.smokePoints.renderOrder = 7;
    this.smokePoints.visible = false;
    this.smokePoints.userData.isNoCollision = true;
    this.eveningGroup.add(this.smokePoints);

    this.rootGroup.add(this.morningGroup, this.middayGroup, this.eveningGroup);
    this.scene.add(this.rootGroup);
  }

  private createSoftSmokeTexture(): THREE.CanvasTexture | null {
    if (typeof document === 'undefined') return null;
    const size = 64;
    const canvas = document.createElement('canvas');
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;
    const grad = ctx.createRadialGradient(size / 2, size / 2, 2, size / 2, size / 2, size / 2);
    grad.addColorStop(0.0, 'rgba(255, 245, 220, 0.72)');
    grad.addColorStop(0.45, 'rgba(245, 232, 210, 0.34)');
    grad.addColorStop(1.0, 'rgba(235, 224, 205, 0.0)');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, size, size);
    const tex = new THREE.CanvasTexture(canvas);
    tex.needsUpdate = true;
    return tex;
  }

  private createWarmLanternPoolTexture(): THREE.CanvasTexture | null {
    if (this.warmPoolTexture) return this.warmPoolTexture;
    if (typeof document === 'undefined') return null;
    const size = 64;
    const canvas = document.createElement('canvas');
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;
    const grad = ctx.createRadialGradient(size / 2, size / 2, 2, size / 2, size / 2, size / 2);
    grad.addColorStop(0.0, 'rgba(255, 210, 128, 0.92)');
    grad.addColorStop(0.45, 'rgba(255, 185, 88, 0.42)');
    grad.addColorStop(1.0, 'rgba(255, 165, 64, 0.0)');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, size, size);
    const tex = new THREE.CanvasTexture(canvas);
    tex.needsUpdate = true;
    this.warmPoolTexture = tex;
    return tex;
  }

  public set2DModeHidden(hidden: boolean): void {
    this.isHiddenFor2D = hidden;
    this.rootGroup.visible = !hidden;
  }

  private clearPropGroup(group: THREE.Group, preserveObj?: THREE.Object3D): void {
    const toRemove = group.children.filter((c) => c !== preserveObj);
    for (const child of toRemove) {
      group.remove(child);
      child.traverse((obj) => {
        if ((obj as THREE.Mesh).isMesh) {
          const m = obj as THREE.Mesh;
          m.geometry?.dispose();
          if (Array.isArray(m.material)) {
            m.material.forEach((mm) => mm.dispose());
          } else if (m.material) {
            m.material.dispose();
          }
        }
      });
    }
  }

  /**
   * Evaluates every road corridor's real sidewalk width, shade density, ruko forecourts,
   * transit Halte proximity, and walkability score, then constructs 3-phase street props
   * strictly on qualifying corridors.
   */
  public rebuildForWorld(deps: {
    roadManager?: RoadManager | null;
    buildingManager?: BuildingManager | null;
    landscapeManager?: LandscapeManager | null;
    transitSystem?: TransitWalkabilitySystem | null;
    terrain?: Terrain | null;
  }): ChronoCorridorProfile[] {
    const { roadManager, buildingManager, landscapeManager, transitSystem, terrain } = deps;

    this.clearPropGroup(this.morningGroup);
    this.clearPropGroup(this.middayGroup);
    this.clearPropGroup(this.eveningGroup, this.smokePoints);
    this.corridors = [];
    this.smokeOrigins = [];
    this.morningStallCount = 0;
    this.middayParasolCount = 0;
    this.eveningAngkringanCount = 0;
    this.eveningLesehanCount = 0;
    this.eveningLanternCount = 0;
    this.rejectedNarrowCorridors = 0;

    if (!roadManager?.graph || roadManager.graph.edges.size === 0) {
      this.smokeGeo.setDrawRange(0, 0);
      return this.corridors;
    }

    const buildings = buildingManager ? Array.from(buildingManager.buildings.values()) : [];
    const landscapeItems = landscapeManager ? Array.from(landscapeManager.items.values()) : [];
    const brtStops = transitSystem?.getReport?.()?.stops ?? [];

    const sampleY = (x: number, z: number, fallback: number): number => {
      if (terrain && typeof terrain.getExactGroundSupportY === 'function') {
        return terrain.getExactGroundSupportY(x, z, 'sidewalk');
      }
      if (terrain) return Math.max(0.14, terrain.getHeightAt(x, z) + 0.16);
      return Math.max(0.14, fallback + 0.16);
    };

    const isInsideAnyBuilding = (x: number, z: number, pad: number = 1.1): boolean => {
      for (let i = 0; i < buildings.length; i++) {
        const b = buildings[i];
        const dx = x - b.position.x;
        const dz = z - b.position.z;
        const rot = b.rotationY || 0;
        // World -> building local in Three.js XZ space (inverse of makeRotationY(rot)):
        // lx = dx*cos(rot) - dz*sin(rot), lz = dx*sin(rot) + dz*cos(rot)
        const cosR = Math.cos(rot);
        const sinR = Math.sin(rot);
        const lx = dx * cosR - dz * sinR;
        const lz = dx * sinR + dz * cosR;
        if (Math.abs(lx) <= (b.width || 8) * 0.5 + pad && Math.abs(lz) <= (b.length || 8) * 0.5 + pad) {
          return true;
        }
      }
      return false;
    };

    const isNearAnyHalte = (x: number, z: number): boolean => {
      for (const st of brtStops) {
        if (Math.hypot(x - st.position.x, z - st.position.z) < 7.5) return true;
      }
      return false;
    };

    // Avoid roadside trees, benches, bollards, lamp poles, AND LandscapeManager items
    // so morning stalls, midday cafe terraces, and evening Angkringan NEVER clip into trunks or street furniture!
    const isBlockedByStreetProp = (x: number, z: number, dirX: number, dirZ: number): boolean => {
      const probeOffsets = [-1.45, 0, 1.45];
      for (let pi = 0; pi < probeOffsets.length; pi++) {
        const px = x + dirX * probeOffsets[pi];
        const pz = z + dirZ * probeOffsets[pi];
        if (RoadPropPlacer.isPointNearRoadProp(px, pz, 1.15)) return true;
      }
      for (let li = 0; li < landscapeItems.length; li++) {
        const it = landscapeItems[li];
        const minClear =
          it.type === 'bioswale_channel' || it.type === 'retention_pond'
            ? Math.max(3.0, (it.length || 8) * 0.42)
            : it.type === 'shade_tree' || it.type === 'tree' || it.type.startsWith('tree_')
              ? 2.25
              : 1.65;
        if (Math.hypot(x - it.position.x, z - it.position.z) < minClear) return true;
      }
      return false;
    };

    let corridorIdx = 0;
    for (const edge of roadManager.graph.edges.values()) {
      if (!edge.controlPoints || edge.controlPoints.length < 2) continue;
      if ((edge.length || 0) < 16.0) continue;
      if ((edge.elevationOffset ?? 0) > 1.5 || edge.isFlyover || edge.isRamp) continue;

      const prof = { ...ROAD_PROFILES[edge.type], ...edge.customProfile };
      const roadW = prof.width || 8.0;
      // Real sidewalk width from RoadTypes ROAD_PROFILES (arterial = 5.5m, collector = 2.5m, local = 1.5m, alley = 0.5m)
      const sidewalkWidthM =
        edge.type === 'pedestrian'
          ? Math.max(3.0, prof.sidewalkWidth || roadW * 0.5)
          : Math.max(0.4, prof.sidewalkWidth ?? (edge.type === 'arterial' ? 5.5 : edge.type === 'collector' ? 2.5 : edge.type === 'local' ? 1.5 : 0.5));

      const sampleFractions = edge.length >= 48 ? [0.28, 0.72] : [0.50];
      const slideShifts = [0, 0.04, -0.04, 0.08, -0.08, 0.12, -0.12, 0.16, -0.16, 0.20, -0.20];
      // Place Chrono-Urbanism stalls strictly along the outer forecourt/furnishing edge of wide sidewalks
      // so the central pedestrian channel & yellow tactile paving strip stay 100% clear for walking NPCs!
      const lateralCandidates =
        edge.type === 'pedestrian'
          ? [Math.max(1.8, roadW * 0.38)]
          : sidewalkWidthM >= 4.0
            ? [roadW * 0.5 + sidewalkWidthM - 1.05, roadW * 0.5 + sidewalkWidthM * 0.78]
            : sidewalkWidthM >= 3.2
              ? [roadW * 0.5 + sidewalkWidthM - 0.95]
              : [roadW * 0.5 + sidewalkWidthM * 0.76];

      for (const baseFrac of sampleFractions) {
        for (const side of [1, -1] as const) {
          // Slide slightly along the sidewalk bay if the nominal point overlaps a tree trunk, bench, or bollard lamp
          let chosen: { sx: number; sz: number; ptY: number; yaw: number } | null = null;
          for (let li = 0; li < lateralCandidates.length && !chosen; li++) {
            const lateralDist = lateralCandidates[li];
            for (let si = 0; si < slideShifts.length; si++) {
              const frac = THREE.MathUtils.clamp(baseFrac + slideShifts[si], 0.10, 0.90);
              const pt = roadManager.graph.sampleBezier(edge.controlPoints, frac);
              const pA = roadManager.graph.sampleBezier(edge.controlPoints, Math.max(0.02, frac - 0.04));
              const pB = roadManager.graph.sampleBezier(edge.controlPoints, Math.min(0.98, frac + 0.04));
              const tx = pB.x - pA.x;
              const tz = pB.z - pA.z;
              const len = Math.hypot(tx, tz) || 1;
              const dirX = tx / len;
              const dirZ = tz / len;
              const normX = -dirZ;
              const normZ = dirX;
              const sx = pt.x + normX * side * lateralDist;
              const sz = pt.z + normZ * side * lateralDist;
              if (isNearAnyHalte(sx, sz)) continue;
              if (isInsideAnyBuilding(sx, sz, 0.35)) continue;
              if (isBlockedByStreetProp(sx, sz, dirX, dirZ)) continue;
              if (this.corridors.some((c) => Math.hypot(c.position.x - sx, c.position.z - sz) < 13.0)) {
                continue;
              }
              chosen = { sx, sz, ptY: pt.y, yaw: Math.atan2(dirX, dirZ) };
              break;
            }
          }
          if (!chosen) continue;

          const { sx, sz, ptY, yaw } = chosen;

          // Measure real urban context around (sx, sz) (30m scan covers wide 26m boulevards + front setbacks):
          let hasRukoForecourt = false;
          let nearbyCommercial = 0;
          let nearbyBuildings = 0;
          for (let bi = 0; bi < buildings.length; bi++) {
            const b = buildings[bi];
            const d = Math.hypot(b.position.x - sx, b.position.z - sz);
            if (d <= 30.0) {
              nearbyBuildings++;
              const k = `${b.presetKey || ''} ${b.name || ''} ${b.category || ''}`.toLowerCase();
              if (
                b.category === 'commercial' ||
                k.includes('ruko') ||
                k.includes('cafe') ||
                k.includes('kafe') ||
                k.includes('toko') ||
                k.includes('pasar') ||
                k.includes('pendopo') ||
                b.hasFrontArcade
              ) {
                hasRukoForecourt = true;
                nearbyCommercial++;
              }
            }
          }

          // Shade score from roadside trees + corridor trees + arcades
          let nearbyTrees = prof.hasTrees ? 2 : 0;
          for (let li = 0; li < landscapeItems.length; li++) {
            const it = landscapeItems[li];
            if (it.type === 'shade_tree' || it.type === 'tree' || it.type.startsWith('tree_')) {
              if (Math.hypot(it.position.x - sx, it.position.z - sz) <= 20.0) {
                nearbyTrees++;
              }
            }
          }
          const shadeScore = Number(THREE.MathUtils.clamp(nearbyTrees / 5.0 + (hasRukoForecourt ? 0.25 : 0), 0, 1).toFixed(2));

          let nearestHalteDistM = 999;
          for (const st of brtStops) {
            const d = Math.hypot(st.position.x - sx, st.position.z - sz);
            if (d < nearestHalteDistM) nearestHalteDistM = d;
          }

          // Real Walkability Score (0..100): sidewalk width + tree shade + active frontage + Halte access
          const widthPts = THREE.MathUtils.clamp((sidewalkWidthM / 3.0) * 38, 6, 38);
          const shadePts = shadeScore * 24;
          const frontagePts = Math.min(22, nearbyCommercial * 10 + nearbyBuildings * 4);
          const transitPts = nearestHalteDistM <= 180 ? 16 : nearestHalteDistM <= 320 ? 10 : 4;
          const walkabilityScore = Math.round(THREE.MathUtils.clamp(widthPts + shadePts + frontagePts + transitPts, 10, 100));

          const qualifiesForMorningMarket = hasRukoForecourt || nearbyCommercial > 0 || edge.type === 'pedestrian';
          const qualifiesForMiddayTerrace = (shadeScore >= 0.35 || hasRukoForecourt) && sidewalkWidthM >= 1.6;
          // STRICT URBAN DESIGN RULE: Angkringan ONLY on wide sidewalks (>= 2.2m) & high walkability (>= 60)!
          const qualifiesForAngkringan =
            sidewalkWidthM >= ANGKRINGAN_MIN_SIDEWALK_M &&
            walkabilityScore >= ANGKRINGAN_MIN_WALKABILITY;

          if (!qualifiesForAngkringan) {
            this.rejectedNarrowCorridors++;
          }

          const sy = sampleY(sx, sz, ptY);
          const corridor: ChronoCorridorProfile = {
            id: `chrono_corr_${++corridorIdx}`,
            edgeId: edge.id,
            roadType: edge.type,
            position: new THREE.Vector3(sx, sy, sz),
            yaw: side === 1 ? yaw : yaw + Math.PI,
            side,
            sidewalkWidthM: Number(sidewalkWidthM.toFixed(2)),
            walkabilityScore,
            shadeScore,
            hasRukoForecourt,
            nearestHalteDistM: Math.round(nearestHalteDistM),
            qualifiesForMorningMarket,
            qualifiesForMiddayTerrace,
            qualifiesForAngkringan,
          };
          this.corridors.push(corridor);

          if (this.corridors.length >= 16) break;
        }
        if (this.corridors.length >= 16) break;
      }
      if (this.corridors.length >= 16) break;
    }

    this.buildPhaseProps();
    return this.corridors;
  }

  private buildPhaseProps(): void {
    const teakMat = new THREE.MeshStandardMaterial({ color: 0x7c4a24, roughness: 0.82, metalness: 0.0 });
    const bambooMat = new THREE.MeshStandardMaterial({ color: 0xc29b61, roughness: 0.85, metalness: 0.0 });
    const sealCanopyMat = new THREE.MeshStandardMaterial({ color: 0xd3effa, roughness: 0.72, metalness: 0.0 });
    const pinkCanopyMat = new THREE.MeshStandardMaterial({ color: 0xfc8296, roughness: 0.72, metalness: 0.0 });
    const navyTrimMat = new THREE.MeshStandardMaterial({ color: 0x0a2e5b, roughness: 0.74, metalness: 0.06 });
    const creamClothMat = new THREE.MeshStandardMaterial({ color: 0xfdf8ec, roughness: 0.88, metalness: 0.0 });
    const lesehanMatTex = new THREE.MeshStandardMaterial({ color: 0xb99863, roughness: 0.92, metalness: 0.0 });
    const tarpMat = new THREE.MeshStandardMaterial({ color: 0x1e3a5f, roughness: 0.84, metalness: 0.0 });
    const brazierEmberMat = new THREE.MeshStandardMaterial({
      color: 0xea580c,
      emissive: new THREE.Color(0xf97316),
      emissiveIntensity: 1.35,
      roughness: 0.55,
    });
    const lanternGlowMat = new THREE.MeshStandardMaterial({
      color: 0xffe4a3,
      emissive: new THREE.Color(0xffbe55), // Warm 2700K Nusantara lantern glow (0 neon!)
      emissiveIntensity: 1.85,
      roughness: 0.28,
    });
    const warmPoolTex = this.createWarmLanternPoolTexture();
    const warmPoolMat = new THREE.MeshBasicMaterial({
      color: 0xffc66e,
      ...(warmPoolTex ? { map: warmPoolTex } : {}),
      transparent: true,
      opacity: 0.44,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });

    for (let i = 0; i < this.corridors.length; i++) {
      const c = this.corridors[i];

      // --- PHASE 1: Morning Breakfast Stall & Market Canopy (06:00 - 09:30) ---
      if (c.qualifiesForMorningMarket && this.morningStallCount < 8) {
        const stall = new THREE.Group();
        stall.name = `ChronoMorningStall_${c.id}`;
        stall.position.copy(c.position);
        stall.rotation.y = c.yaw;

        // Breakfast wooden serving counter + cream tablecloth
        const counter = new THREE.Mesh(new THREE.BoxGeometry(2.1, 0.86, 0.82), teakMat);
        counter.position.set(0, 0.43, 0);
        counter.castShadow = true;
        stall.add(counter);

        const cloth = new THREE.Mesh(new THREE.BoxGeometry(2.16, 0.14, 0.86), creamClothMat);
        cloth.position.set(0, 0.84, 0);
        stall.add(cloth);

        // Bamboo canopy posts + striped morning market awning
        for (const px of [-0.98, 0.98]) {
          for (const pz of [-0.42, 0.42]) {
            const post = new THREE.Mesh(new THREE.CylinderGeometry(0.04, 0.04, 2.25, 6), bambooMat);
            post.position.set(px, 1.12, pz);
            stall.add(post);
          }
        }
        const canopy = new THREE.Mesh(
          new THREE.BoxGeometry(2.45, 0.10, 1.55),
          i % 2 === 0 ? sealCanopyMat : pinkCanopyMat
        );
        canopy.position.set(0, 2.26, 0.08);
        canopy.rotation.x = 0.14;
        canopy.castShadow = true;
        stall.add(canopy);

        // Steaming bubur/soto stainless pots & woven market baskets
        const pot = new THREE.Mesh(
          new THREE.CylinderGeometry(0.22, 0.20, 0.28, 10),
          new THREE.MeshStandardMaterial({ color: 0xcbd5e1, roughness: 0.35, metalness: 0.65 })
        );
        pot.position.set(-0.45, 1.04, 0);
        stall.add(pot);

        const basket = new THREE.Mesh(new THREE.CylinderGeometry(0.26, 0.18, 0.22, 10), bambooMat);
        basket.position.set(0.55, 0.98, 0.05);
        stall.add(basket);

        this.morningGroup.add(stall);
        this.morningStallCount++;
      }

      // --- PHASE 2: Midday Shaded Cafe Parasols & Terrace Seating (11:30 - 14:30) ---
      if (c.qualifiesForMiddayTerrace && this.middayParasolCount < 10) {
        const terrace = new THREE.Group();
        terrace.name = `ChronoMiddayTerrace_${c.id}`;
        terrace.position.copy(c.position);
        terrace.rotation.y = c.yaw;

        for (const offsetZ of [-1.7, 1.7]) {
          const set = new THREE.Group();
          set.position.set(0, 0, offsetZ);

          // Parasol pole & wide octagonal tropical sun umbrella
          const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.04, 0.045, 2.42, 8), navyTrimMat);
          pole.position.y = 1.21;
          set.add(pole);

          const parasol = new THREE.Mesh(
            new THREE.ConeGeometry(1.38, 0.42, 8),
            (i + (offsetZ > 0 ? 1 : 0)) % 2 === 0 ? creamClothMat : sealCanopyMat
          );
          parasol.position.y = 2.42;
          parasol.castShadow = true;
          set.add(parasol);

          // Bistro round teak table + 2 terrace chairs
          const tableTop = new THREE.Mesh(new THREE.CylinderGeometry(0.48, 0.48, 0.06, 12), teakMat);
          tableTop.position.y = 0.74;
          set.add(tableTop);
          const tableLeg = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.14, 0.74, 8), navyTrimMat);
          tableLeg.position.y = 0.37;
          set.add(tableLeg);

          for (const cx of [-0.68, 0.68]) {
            const seat = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.06, 0.42), teakMat);
            seat.position.set(cx, 0.45, 0);
            set.add(seat);
            const back = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.42, 0.42), teakMat);
            back.position.set(cx + (cx > 0 ? 0.18 : -0.18), 0.68, 0);
            set.add(back);
          }

          terrace.add(set);
          this.middayParasolCount++;
        }

        this.middayGroup.add(terrace);
      }

      // --- PHASE 3: Evening Angkringan Cart, Lesehan Mats, Glowing Lanterns & Charcoal Smoke (18:00 - 22:30) ---
      if (c.qualifiesForAngkringan && this.eveningAngkringanCount < 8) {
        const angkringan = new THREE.Group();
        angkringan.name = `ChronoEveningAngkringan_${c.id}`;
        angkringan.position.copy(c.position);
        angkringan.rotation.y = c.yaw;

        // 1. Traditional Yogyakarta Gerobak Angkringan (wooden pushcart with wheels, counter, pitched roof & tarp)
        const cartBase = new THREE.Mesh(new THREE.BoxGeometry(2.15, 0.88, 0.92), teakMat);
        cartBase.position.set(0, 0.66, -1.65);
        cartBase.castShadow = true;
        angkringan.add(cartBase);

        // Two wooden spoke wheels
        for (const wx of [-0.72, 0.72]) {
          const wheel = new THREE.Mesh(new THREE.CylinderGeometry(0.32, 0.32, 0.08, 12), navyTrimMat);
          wheel.rotation.z = Math.PI * 0.5;
          wheel.position.set(wx, 0.32, -1.65);
          angkringan.add(wheel);
        }

        // Cart posts + slanted blue-navy street tarp roof
        for (const px of [-0.98, 0.98]) {
          for (const pz of [-2.05, -1.25]) {
            const p = new THREE.Mesh(new THREE.BoxGeometry(0.06, 1.35, 0.06), teakMat);
            p.position.set(px, 1.72, pz);
            angkringan.add(p);
          }
        }
        const cartRoof = new THREE.Mesh(new THREE.BoxGeometry(2.55, 0.10, 1.55), tarpMat);
        cartRoof.position.set(0, 2.42, -1.65);
        cartRoof.rotation.x = 0.16;
        angkringan.add(cartRoof);

        // Glowing terracotta charcoal grill (anglo) on side of cart -> spawns warm smoke wisps!
        const anglo = new THREE.Mesh(new THREE.CylinderGeometry(0.22, 0.18, 0.34, 10), teakMat);
        anglo.position.set(0.82, 1.24, -1.55);
        angkringan.add(anglo);

        const ember = new THREE.Mesh(new THREE.CylinderGeometry(0.17, 0.17, 0.05, 10), brazierEmberMat);
        ember.position.set(0.82, 1.42, -1.55);
        angkringan.add(ember);

        // Record world position of the charcoal brazier for animated rising smoke wisps
        const localSmoke = new THREE.Vector3(0.82, 1.52, -1.55);
        localSmoke.applyAxisAngle(new THREE.Vector3(0, 1, 0), c.yaw).add(c.position);
        this.smokeOrigins.push({ pos: localSmoke, phaseOffset: i * 1.13 });

        // Warm 2700K hanging paper/rattan lanterns along cart eaves + overhead lesehan pole
        const lanternGeo = new THREE.SphereGeometry(0.14, 10, 8);
        const lanternCoords: Array<[number, number, number]> = [
          [-0.95, 2.15, -1.10],
          [0.0, 2.22, -1.10],
          [0.95, 2.15, -1.10],
          [-0.85, 2.35, 1.35],
          [0.85, 2.35, 1.35],
        ];
        for (const [lx, ly, lz] of lanternCoords) {
          const bulb = new THREE.Mesh(lanternGeo, lanternGlowMat);
          bulb.name = 'AngkringanWarmLantern';
          bulb.position.set(lx, ly, lz);
          angkringan.add(bulb);
          this.eveningLanternCount++;
        }

        // Overhead bamboo lantern poles flanking lesehan area
        for (const sx of [-1.15, 1.15]) {
          const lp = new THREE.Mesh(new THREE.CylinderGeometry(0.035, 0.04, 2.55, 6), bambooMat);
          lp.position.set(sx, 1.28, 1.35);
          angkringan.add(lp);
        }
        const crossPole = new THREE.Mesh(new THREE.CylinderGeometry(0.025, 0.025, 2.45, 6), bambooMat);
        crossPole.rotation.z = Math.PI * 0.5;
        crossPole.position.set(0, 2.50, 1.35);
        angkringan.add(crossPole);

        // 2. Lesehan Woven Pandan Mat (tikar) + Low Wooden Tables (meja lesehan) + Floor Cushions + Warm Lantern Pool
        const warmGroundPool = new THREE.Mesh(new THREE.PlaneGeometry(5.6, 6.4), warmPoolMat);
        warmGroundPool.name = 'AngkringanWarmLanternPool';
        warmGroundPool.rotation.x = -Math.PI * 0.5;
        warmGroundPool.position.set(0, 0.014, 0.05);
        warmGroundPool.userData.isNoCollision = true;
        warmGroundPool.userData.excludeFromGTAO = true;
        angkringan.add(warmGroundPool);

        const matMesh = new THREE.Mesh(new THREE.BoxGeometry(2.35, 0.035, 2.45), lesehanMatTex);
        matMesh.name = 'AngkringanLesehanMat';
        matMesh.position.set(0, 0.02, 1.25);
        matMesh.receiveShadow = true;
        angkringan.add(matMesh);

        for (const tz of [0.65, 1.85]) {
          const lowTable = new THREE.Mesh(new THREE.BoxGeometry(1.15, 0.30, 0.56), teakMat);
          lowTable.position.set(0, 0.17, tz);
          angkringan.add(lowTable);
        }

        // Low seating cushions on the lesehan mat
        for (const cx of [-0.82, 0.82]) {
          for (const cz of [0.65, 1.85]) {
            const cushion = new THREE.Mesh(
              new THREE.BoxGeometry(0.40, 0.07, 0.40),
              (cx > 0 ? pinkCanopyMat : sealCanopyMat)
            );
            cushion.position.set(cx, 0.065, cz);
            angkringan.add(cushion);
          }
        }

        this.eveningGroup.add(angkringan);
        this.eveningAngkringanCount++;
        this.eveningLesehanCount++;
      }
    }
  }

  public update(dtSec: number, hour: number, weather: WeatherType = 'clear'): ChronoUrbanismPhase {
    const dt = Math.max(0, Math.min(0.08, dtSec));
    this.simTime += dt;

    const nextPhase = evaluateChronoUrbanismPhase(hour);
    this.activePhase = nextPhase;

    if (this.isHiddenFor2D) {
      this.rootGroup.visible = false;
      return nextPhase;
    }

    this.rootGroup.visible = true;
    const isHeavyRain = weather === 'rain';
    // Automatically pack up outdoor morning market stalls, midday cafe parasols, and evening Angkringan carts during heavy rain!
    this.morningGroup.visible = nextPhase === 'morning_market' && this.morningStallCount > 0 && !isHeavyRain;
    this.middayGroup.visible = nextPhase === 'midday_terrace' && this.middayParasolCount > 0 && !isHeavyRain;
    this.eveningGroup.visible = nextPhase === 'evening_angkringan' && this.eveningAngkringanCount > 0 && !isHeavyRain;

    // Animate rising soft feathered warm charcoal grill smoke wisps from each active Angkringan anglo
    if (this.eveningGroup.visible && this.smokeOrigins.length > 0) {
      const wispsPerOrigin = Math.min(8, Math.floor(ChronoUrbanismSystem.MAX_SMOKE_WISPS / this.smokeOrigins.length));
      let count = 0;
      for (let oi = 0; oi < this.smokeOrigins.length; oi++) {
        const origin = this.smokeOrigins[oi];
        for (let wi = 0; wi < wispsPerOrigin && count < ChronoUrbanismSystem.MAX_SMOKE_WISPS; wi++) {
          const cycle = (this.simTime * 0.30 + origin.phaseOffset + wi / wispsPerOrigin) % 1.0;
          const riseY = cycle * 2.25;
          const swayX = Math.sin(this.simTime * 1.4 + wi * 1.9 + oi) * (0.12 + cycle * 0.38);
          const swayZ = Math.cos(this.simTime * 1.15 + wi * 2.3 + oi) * (0.10 + cycle * 0.30);
          this.smokePositions[count * 3 + 0] = origin.pos.x + swayX;
          this.smokePositions[count * 3 + 1] = origin.pos.y + riseY;
          this.smokePositions[count * 3 + 2] = origin.pos.z + swayZ;
          count++;
        }
      }
      this.smokeGeo.attributes.position.needsUpdate = true;
      this.smokeGeo.setDrawRange(0, count);
      this.smokePoints.visible = count > 0;
    } else {
      this.smokeGeo.setDrawRange(0, 0);
      this.smokePoints.visible = false;
    }

    return nextPhase;
  }

  public getActivePhase(): ChronoUrbanismPhase {
    return this.activePhase;
  }

  public getCorridors(): ReadonlyArray<ChronoCorridorProfile> {
    return this.corridors;
  }

  /**
   * Returns 2D physical obstacle circles for all CURRENTLY VISIBLE outdoor Chrono-Urbanism
   * stalls, cafe terraces, and Angkringan carts so pedestrians smoothly walk around them.
   */
  public getActiveObstacles(): Array<{ x: number; z: number; r: number }> {
    if (!this.rootGroup.visible || this.corridors.length === 0) return [];
    const out: Array<{ x: number; z: number; r: number }> = [];
    for (let i = 0; i < this.corridors.length; i++) {
      const c = this.corridors[i];
      if (this.morningGroup.visible && c.qualifiesForMorningMarket) {
        out.push({ x: c.position.x, z: c.position.z, r: 1.55 });
      } else if (this.middayGroup.visible && c.qualifiesForMiddayTerrace) {
        out.push({ x: c.position.x, z: c.position.z, r: 1.45 });
      } else if (this.eveningGroup.visible && c.qualifiesForAngkringan) {
        out.push({ x: c.position.x, z: c.position.z, r: 1.85 });
      }
    }
    return out;
  }

  /**
   * Returns real-time Chrono-Urbanism vibe near a world point (feeds Kartu Pikiran Warga).
   */
  public getPhaseVibeAt(worldX: number, worldZ: number, hour: number): {
    phase: ChronoUrbanismPhase;
    nearQualifiedCorridor: boolean;
    vibeText: string;
  } {
    const phase = evaluateChronoUrbanismPhase(hour);
    let nearest: ChronoCorridorProfile | null = null;
    let bestDist = Infinity;
    for (const c of this.corridors) {
      const d = Math.hypot(c.position.x - worldX, c.position.z - worldZ);
      if (d < bestDist) {
        bestDist = d;
        nearest = c;
      }
    }

    const near = Boolean(nearest && bestDist <= 34.0);
    if (phase === 'morning_market') {
      return {
        phase,
        nearQualifiedCorridor: Boolean(near && nearest?.qualifiesForMorningMarket),
        vibeText: near && nearest?.qualifiesForMorningMarket
          ? 'Lapak sarapan pagi & pasar ruko baru buka, cocok mampir sebelum naik BRT.'
          : 'Pagi segar menuju stasiun & halte komuter.',
      };
    }
    if (phase === 'midday_terrace') {
      return {
        phase,
        nearQualifiedCorridor: Boolean(near && nearest?.qualifiesForMiddayTerrace),
        vibeText: near && nearest?.qualifiesForMiddayTerrace
          ? 'Teras kafe berpayung teduh ramai warga istirahat makan siang.'
          : 'Jam istirahat siang, mencari koridor komersial yang teduh.',
      };
    }
    if (phase === 'evening_angkringan') {
      return {
        phase,
        nearQualifiedCorridor: Boolean(near && nearest?.qualifiesForAngkringan),
        vibeText: near && nearest?.qualifiesForAngkringan
          ? 'Angkringan lesehan & lentera hangat hidup di trotoar lebar yang nyaman!'
          : 'Suasana malam tenang — trotoar sekitar belum cukup lebar untuk lesehan.',
      };
    }
    return {
      phase,
      nearQualifiedCorridor: false,
      vibeText: 'Koridor kota berjalan normal menuju pergantian fase harian.',
    };
  }

  public getTelemetry(): ChronoUrbanismTelemetry {
    const qualifiedAngkringanCorridors = this.corridors.filter((c) => c.qualifiesForAngkringan).length;
    return {
      activePhase: this.activePhase,
      phaseLabel: getChronoPhaseLabel(this.activePhase),
      totalCorridorsEvaluated: this.corridors.length,
      morningStallCount: this.morningGroup.visible ? this.morningStallCount : 0,
      middayParasolCount: this.middayGroup.visible ? this.middayParasolCount : 0,
      eveningAngkringanCount: this.eveningGroup.visible ? this.eveningAngkringanCount : 0,
      eveningLesehanCount: this.eveningGroup.visible ? this.eveningLesehanCount : 0,
      eveningLanternCount: this.eveningGroup.visible ? this.eveningLanternCount : 0,
      grillSmokeWispCount: this.smokePoints.visible ? this.smokeGeo.drawRange.count : 0,
      qualifiedAngkringanCorridors,
      rejectedNarrowCorridors: this.rejectedNarrowCorridors,
    };
  }

  public dispose(): void {
    this.clearPropGroup(this.morningGroup);
    this.clearPropGroup(this.middayGroup);
    this.clearPropGroup(this.eveningGroup, this.smokePoints);
    this.smokeGeo.dispose();
    this.smokeMat.map?.dispose();
    this.smokeMat.dispose();
    this.warmPoolTexture?.dispose();
    this.warmPoolTexture = null;
    if (this.rootGroup.parent) this.rootGroup.parent.remove(this.rootGroup);
    this.corridors = [];
    this.smokeOrigins = [];
  }
}
