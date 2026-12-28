import * as THREE from 'three';
import type { RoadManager } from '../roads/RoadManager';
import { ROAD_PROFILES } from '../roads/RoadTypes';
import { RoadPropPlacer } from '../roads/RoadPropPlacer';
import type { BuildingManager } from '../buildings/BuildingManager';
import type { Terrain } from '../world/Terrain';
import type { WeatherType } from '../world/WeatherSystem';
import type { AmbientTrafficSystem } from './AmbientTrafficSystem';
import type { AmbientPedestrianSystem } from './AmbientPedestrianSystem';
import type { BrtTransitManager } from './BrtTransitManager';

export type CityEventToggleMode = 'auto' | 'on' | 'off';

export const CFD_AUTO_START_HOUR = 6.0;   // 06:00 WIB
export const CFD_AUTO_END_HOUR = 9.0;     // 09:00 WIB
export const PASAR_MALAM_AUTO_START_HOUR = 18.5; // 18:30 WIB
export const PASAR_MALAM_AUTO_END_HOUR = 22.5;   // 22:30 WIB

export interface CityEventScheduleEvaluation {
  carFreeDayActive: boolean;
  pasarMalamActive: boolean;
}

export interface CityEventSnapshot {
  carFreeDayActive: boolean;
  carFreeDayMode: CityEventToggleMode;
  pasarMalamActive: boolean;
  pasarMalamMode: CityEventToggleMode;
  cfdAnchor: { x: number; y: number; z: number } | null;
  pasarMalamAnchor: { x: number; y: number; z: number } | null;
  cfdPropCount: number;
  pasarMalamStallCount: number;
  festoonBulbCount: number;
  activeEventLabel: string | null;
}

/**
 * Evaluates active state for Car Free Day (06:00-09:00) and Pasar Malam (18:30-22:30)
 * combining automatic time-of-day windows with manual override toggles.
 */
export function evaluateCityEventSchedule(
  hour: number,
  carFreeDayMode: CityEventToggleMode = 'auto',
  pasarMalamMode: CityEventToggleMode = 'auto'
): CityEventScheduleEvaluation {
  const h = ((hour % 24) + 24) % 24;
  const carFreeDayActive =
    carFreeDayMode === 'on'
      ? true
      : carFreeDayMode === 'off'
        ? false
        : h >= CFD_AUTO_START_HOUR && h < CFD_AUTO_END_HOUR;

  const pasarMalamActive =
    pasarMalamMode === 'on'
      ? true
      : pasarMalamMode === 'off'
        ? false
        : h >= PASAR_MALAM_AUTO_START_HOUR && h < PASAR_MALAM_AUTO_END_HOUR;

  return { carFreeDayActive, pasarMalamActive };
}

/**
 * CityEventManager — Arscity v8.0 Gate 7 (Car Free Day & Pasar Malam)
 *
 * Orchestrates live Indonesian urban civic events:
 * - Car Free Day (06:00-09:00 or manual): frees the main arterial corridor from motor vehicles,
 *   places CFD entrance portals & cones, and boosts pedestrian strolling along the corridor.
 * - Pasar Malam (18:30-22:30 or manual): spawns Nusantara culinary stalls, warm 2700K festoon
 *   string lights, and boosts evening plaza NPC crowds.
 */
export class CityEventManager {
  private scene: THREE.Scene;
  public readonly rootGroup: THREE.Group;
  public readonly cfdGroup: THREE.Group;
  public readonly pasarMalamGroup: THREE.Group;

  public carFreeDayMode: CityEventToggleMode = 'auto';
  public pasarMalamMode: CityEventToggleMode = 'auto';
  public carFreeDayActive: boolean = false;
  public pasarMalamActive: boolean = false;
  public currentHour: number = 16.25;
  public currentWeather: WeatherType = 'clear';

  private cfdAnchor: THREE.Vector3 | null = null;
  private cfdYaw: number = 0;
  private cfdRoadWidth: number = 14.0;
  private cfdHasMedian: boolean = false;
  private cfdMedianWidth: number = 0;
  private cfdEdge: any = null;
  private cfdEdgeT: number = 0.5;
  private cfdBannerTexture: THREE.CanvasTexture | null = null;
  private pasarMalamAnchor: THREE.Vector3 | null = null;
  private cfdPropCount: number = 0;
  private pasarMalamStallCount: number = 0;
  private festoonBulbCount: number = 0;
  private propsBuiltForWorld: boolean = false;

  private roadManager: RoadManager | null = null;
  private buildingManager: BuildingManager | null = null;
  private terrain: Terrain | null = null;
  private trafficSystem: AmbientTrafficSystem | null = null;
  private pedestrianSystem: AmbientPedestrianSystem | null = null;
  private brtManager: BrtTransitManager | null = null;

  constructor(scene: THREE.Scene) {
    this.scene = scene;
    this.rootGroup = new THREE.Group();
    this.rootGroup.name = 'CityEventsMasterGroup';

    this.cfdGroup = new THREE.Group();
    this.cfdGroup.name = 'CarFreeDayPropsGroup';
    this.cfdGroup.visible = false;
    this.rootGroup.add(this.cfdGroup);

    this.pasarMalamGroup = new THREE.Group();
    this.pasarMalamGroup.name = 'PasarMalamPropsGroup';
    this.pasarMalamGroup.visible = false;
    this.rootGroup.add(this.pasarMalamGroup);

    this.scene.add(this.rootGroup);
  }

  public bindSubsystems(params: {
    roadManager?: RoadManager | null;
    buildingManager?: BuildingManager | null;
    terrain?: Terrain | null;
    trafficSystem?: AmbientTrafficSystem | null;
    pedestrianSystem?: AmbientPedestrianSystem | null;
    brtManager?: BrtTransitManager | null;
  }): void {
    if (params.roadManager !== undefined) this.roadManager = params.roadManager;
    if (params.buildingManager !== undefined) this.buildingManager = params.buildingManager;
    if (params.terrain !== undefined) this.terrain = params.terrain;
    if (params.trafficSystem !== undefined) this.trafficSystem = params.trafficSystem;
    if (params.pedestrianSystem !== undefined) this.pedestrianSystem = params.pedestrianSystem;
    if (params.brtManager !== undefined) this.brtManager = params.brtManager;
  }

  private clearChildGroup(group: THREE.Group): void {
    while (group.children.length > 0) {
      const child = group.children[0];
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

  private sampleGroundY(x: number, z: number, surfaceKind: 'asphalt' | 'sidewalk' | 'terrain' = 'terrain'): number {
    if (this.terrain && typeof (this.terrain as any).getExactGroundSupportY === 'function') {
      const y = (this.terrain as any).getExactGroundSupportY(x, z, surfaceKind);
      if (Number.isFinite(y)) return Math.max(0.06, y);
    }
    if (this.terrain) {
      const y = this.terrain.getHeightAt(x, z);
      if (Number.isFinite(y)) return Math.max(0.06, y);
    }
    return 0.06;
  }

  private getOrCreateCfdBannerTexture(): THREE.CanvasTexture | null {
    if (this.cfdBannerTexture) return this.cfdBannerTexture;
    if (typeof document === 'undefined') return null;
    const canvas = document.createElement('canvas');
    // 8:1 aspect ratio matching the ~7.5m x 0.94m centered banner plane cleanly (0 horizontal stretching!)
    canvas.width = 2048;
    canvas.height = 256;
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;

    // Dark Navy Archviz background (#0A2E5B) with Matte Pastel Crimson Pink (#FC8296) & Seal Blue (#D3EFFA) trim
    ctx.fillStyle = '#0A2E5B';
    ctx.fillRect(0, 0, canvas.width, canvas.height);

    ctx.fillStyle = '#FC8296';
    ctx.fillRect(0, 0, canvas.width, 18);
    ctx.fillRect(0, canvas.height - 18, canvas.width, 18);

    // Side architectural emblem bars (0 emojis)
    ctx.fillStyle = '#D3EFFA';
    ctx.fillRect(52, 46, 16, 164);
    ctx.fillRect(canvas.width - 68, 46, 16, 164);

    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = '#FFFFFF';
    ctx.font = '800 104px "Plus Jakarta Sans", "Segoe UI", Arial, sans-serif';
    ctx.fillText('CAR FREE DAY', canvas.width / 2, 100);

    ctx.fillStyle = '#D3EFFA';
    ctx.font = '600 44px "Plus Jakarta Sans", "Segoe UI", Arial, sans-serif';
    ctx.fillText('ZONA PEJALAN KAKI  -  BEBAS KENDARAAN BERMOTOR', canvas.width / 2, 184);

    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = 8;
    tex.needsUpdate = true;
    this.cfdBannerTexture = tex;
    return tex;
  }

  private resolveEventAnchors(): void {
    this.cfdAnchor = null;
    this.cfdYaw = 0;
    this.cfdRoadWidth = 14.0;
    this.cfdHasMedian = false;
    this.cfdMedianWidth = 0;
    this.cfdEdge = null;
    this.cfdEdgeT = 0.5;
    this.pasarMalamAnchor = null;

    // Collect active Halte BRT stop positions so CFD arch pillars NEVER spear through bus shelters!
    const haltePoints: Array<{ x: number; z: number }> = [];
    if (this.brtManager?.stopStates) {
      for (const st of this.brtManager.stopStates) {
        if (st?.stop?.position) {
          haltePoints.push({ x: st.stop.position.x, z: st.stop.position.z });
        }
      }
    }

    // 1. CFD anchor: scan longest arterial/vehicular edge for a clean pillar bay clear of Halte shelters, poles & trees
    if (this.roadManager?.graph && this.roadManager.graph.edges.size > 0) {
      let bestEdge: any = null;
      let bestScore = -1;
      for (const edge of this.roadManager.graph.edges.values()) {
        if (edge.type === 'pedestrian' || !edge.controlPoints || edge.controlPoints.length < 2) continue;
        const typeBonus = edge.type === 'arterial' ? 1000 : edge.type === 'collector' ? 300 : 0;
        const score = typeBonus + (edge.length || 0);
        if (score > bestScore) {
          bestScore = score;
          bestEdge = edge;
        }
      }
      if (bestEdge) {
        const prof = { ...ROAD_PROFILES[bestEdge.type as keyof typeof ROAD_PROFILES], ...bestEdge.customProfile };
        this.cfdEdge = bestEdge;
        this.cfdRoadWidth = Math.max(6.0, prof?.width || 14.0);
        this.cfdHasMedian = Boolean(prof?.hasMedian && (prof?.medianWidth || 0) > 0 && (bestEdge.length || 0) >= 24);
        this.cfdMedianWidth = this.cfdHasMedian ? (prof?.medianWidth || 2.0) : 0;

        const halfRoadW = Math.max(3.5, this.cfdRoadWidth * 0.5);
        const pillarHalfSpan = halfRoadW + 0.65;
        const edgeLen = Math.max(12, bestEdge.length || 60);
        const minMarginT = Math.min(0.28, 16.0 / edgeLen);
        const candidateFracs = [
          0.50, 0.44, 0.56, 0.38, 0.62, 0.32, 0.68, 0.26, 0.74, 0.20, 0.80,
          0.47, 0.53, 0.41, 0.59, 0.35, 0.65,
        ];

        let chosenT = 0.5;
        let chosenMid = this.roadManager.graph.sampleBezier(bestEdge.controlPoints, 0.5);
        let chosenYaw = 0;
        let lowestPenalty = Infinity;

        for (const rawT of candidateFracs) {
          const t = THREE.MathUtils.clamp(rawT, minMarginT, 1.0 - minMarginT);
          const mid = this.roadManager.graph.sampleBezier(bestEdge.controlPoints, t);
          const pA = this.roadManager.graph.sampleBezier(bestEdge.controlPoints, Math.max(0.01, t - 0.04));
          const pB = this.roadManager.graph.sampleBezier(bestEdge.controlPoints, Math.min(0.99, t + 0.04));
          const yaw = Math.atan2(pB.x - pA.x, pB.z - pA.z);
          const cosY = Math.cos(yaw);
          const sinY = Math.sin(yaw);

          let penalty = Math.abs(t - 0.5) * 0.5;
          for (const side of [-1, 1] as const) {
            // Arch group local (+sx, 0, 0) rotated by +yaw -> world (mid.x + sx*cosY, mid.z - sx*sinY)
            const sx = side * pillarHalfSpan;
            const px = mid.x + sx * cosY;
            const pz = mid.z - sx * sinY;

            // Strict clearance from BRT Halte bus shelters (>= 6.2m from shelter center!)
            for (let hi = 0; hi < haltePoints.length; hi++) {
              const dH = Math.hypot(px - haltePoints[hi].x, pz - haltePoints[hi].z);
              if (dH < 6.2) penalty += 1000 + (6.2 - dH) * 50;
            }
            // Strict clearance from streetlights, trees, bollards, benches, cafe tables
            if (RoadPropPlacer.isPointNearRoadProp(px, pz, 2.1)) {
              penalty += 200;
            }
            // Avoid overlapping cross-road asphalt
            if (this.roadManager.isPointOnRoadAsphalt(px, pz, 0.6, bestEdge.id)) {
              penalty += 800;
            }
          }

          if (penalty < lowestPenalty) {
            lowestPenalty = penalty;
            chosenT = t;
            chosenMid = mid;
            chosenYaw = yaw;
            if (penalty < 0.25) break;
          }
        }

        this.cfdEdgeT = chosenT;
        const y = this.sampleGroundY(chosenMid.x, chosenMid.z, 'asphalt');
        this.cfdAnchor = new THREE.Vector3(chosenMid.x, y, chosenMid.z);
        this.cfdYaw = chosenYaw;
      }
    }

    // 2. Pasar Malam anchor: near Pendopo / Alun-Alun landmark, picking the open side farthest from roads
    if (this.buildingManager?.buildings) {
      for (const b of this.buildingManager.buildings.values()) {
        const pk = (b.presetKey || '').toLowerCase();
        const nm = (b.name || '').toLowerCase();
        if (pk.includes('pendopo') || pk.includes('joglo') || nm.includes('pendopo') || nm.includes('alun')) {
          const halfW = (b.width || 12) * 0.5;
          const halfL = (b.length || 12) * 0.5;
          const candidates = [
            { x: b.position.x, z: b.position.z + halfL + 11.0 },
            { x: b.position.x, z: b.position.z - halfL - 11.0 },
            { x: b.position.x + halfW + 11.0, z: b.position.z },
            { x: b.position.x - halfW - 11.0, z: b.position.z },
          ];
          let bestCand = candidates[0];
          let bestClearanceSq = -1;
          for (const cand of candidates) {
            let minRoadSq = Infinity;
            if (this.roadManager?.graph) {
              for (const edge of this.roadManager.graph.edges.values()) {
                if (!edge.controlPoints || edge.controlPoints.length < 2) continue;
                for (let s = 0; s <= 4; s++) {
                  const pt = this.roadManager.graph.sampleBezier(edge.controlPoints, s / 4);
                  const dSq = (cand.x - pt.x) ** 2 + (cand.z - pt.z) ** 2;
                  if (dSq < minRoadSq) minRoadSq = dSq;
                }
              }
            }
            if (minRoadSq > bestClearanceSq) {
              bestClearanceSq = minRoadSq;
              bestCand = cand;
            }
          }
          this.pasarMalamAnchor = new THREE.Vector3(
            bestCand.x,
            this.sampleGroundY(bestCand.x, bestCand.z),
            bestCand.z
          );
          break;
        }
      }
    }

    if (!this.pasarMalamAnchor) {
      if (this.cfdAnchor) {
        const normalX = -Math.cos(this.cfdYaw);
        const normalZ = Math.sin(this.cfdYaw);
        const px = this.cfdAnchor.x + normalX * 14.0;
        const pz = this.cfdAnchor.z + normalZ * 14.0;
        this.pasarMalamAnchor = new THREE.Vector3(px, this.sampleGroundY(px, pz), pz);
      } else {
        this.pasarMalamAnchor = new THREE.Vector3(0, this.sampleGroundY(0, 12), 12);
      }
    }
  }

  private buildCfdProps(): void {
    this.clearChildGroup(this.cfdGroup);
    this.cfdPropCount = 0;
    const anchor = this.cfdAnchor ?? new THREE.Vector3(0, this.sampleGroundY(0, 0, 'asphalt'), 0);

    const archGroup = new THREE.Group();
    archGroup.name = 'CfdPortalArch';
    archGroup.position.copy(anchor);
    archGroup.rotation.y = this.cfdYaw;

    const navyMat = new THREE.MeshStandardMaterial({ color: 0x0a2e5b, roughness: 0.65, metalness: 0.1 });
    const pinkMat = new THREE.MeshStandardMaterial({ color: 0xfc8296, roughness: 0.6, metalness: 0.0 });
    const coneMat = new THREE.MeshStandardMaterial({ color: 0xf97316, roughness: 0.7, metalness: 0.0 });
    const bannerTex = this.getOrCreateCfdBannerTexture();
    const bannerFaceMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      map: bannerTex,
      roughness: 0.55,
      metalness: 0.04,
    });

    // Dynamically size arch pillar span strictly outside the actual carriageway curbs
    // (never sitting on the central median or inside any driving lane!)
    const halfRoadW = Math.max(3.5, this.cfdRoadWidth * 0.5);
    const pillarHalfSpan = halfRoadW + 0.65;
    const pillarH = 5.1;
    const headerW = pillarHalfSpan * 2 + 0.85;
    // Match 8:1 canvas texture aspect cleanly (7.5m x 0.94m -> 0 horizontal letter stretching on wide arterials!)
    const bannerH = 0.94;
    const bannerW = Math.min(headerW - 1.4, Math.max(5.8, bannerH * 8.0));

    const cosY = Math.cos(this.cfdYaw);
    const sinY = Math.sin(this.cfdYaw);

    for (const sx of [-pillarHalfSpan, pillarHalfSpan]) {
      const worldPx = anchor.x + sx * cosY;
      const worldPz = anchor.z - sx * sinY;
      const localGroundOffsetY = this.sampleGroundY(worldPx, worldPz, 'sidewalk') - anchor.y;
      const baseFootY = Math.min(0, localGroundOffsetY) - 0.55;
      const totalPostH = pillarH - baseFootY;

      const post = new THREE.Mesh(new THREE.BoxGeometry(0.48, totalPostH, 0.48), navyMat);
      post.name = 'CfdArchPillar';
      post.position.set(sx, baseFootY + totalPostH * 0.5, 0);
      archGroup.add(post);

      const plinth = new THREE.Mesh(new THREE.BoxGeometry(0.76, 0.42, 0.76), navyMat);
      plinth.position.set(sx, localGroundOffsetY + 0.16, 0);
      archGroup.add(plinth);
    }

    const headerBeam = new THREE.Mesh(new THREE.BoxGeometry(headerW, 1.16, 0.42), pinkMat);
    headerBeam.name = 'CfdHeaderBeam';
    headerBeam.position.set(0, pillarH - 0.32, 0);
    archGroup.add(headerBeam);

    // Crisp double-sided typography banner ("CAR FREE DAY — ZONA PEJALAN KAKI") on front & back faces
    const bannerPlaneGeo = new THREE.PlaneGeometry(bannerW, bannerH);
    const frontBanner = new THREE.Mesh(bannerPlaneGeo, bannerFaceMat);
    frontBanner.name = 'CfdBannerPanelFront';
    frontBanner.position.set(0, pillarH - 0.32, 0.225);
    archGroup.add(frontBanner);

    const backBanner = new THREE.Mesh(bannerPlaneGeo.clone(), bannerFaceMat);
    backBanner.name = 'CfdBannerPanelBack';
    backBanner.position.set(0, pillarH - 0.32, -0.225);
    backBanner.rotation.y = Math.PI;
    archGroup.add(backBanner);
    this.cfdPropCount++;

    // Traffic cones closing carriageway lanes at both portal ends (following curved road centerline & strictly skipping central median!)
    const coneGeo = new THREE.ConeGeometry(0.24, 0.68, 8);
    const medianHalfClear = this.cfdHasMedian ? this.cfdMedianWidth * 0.5 + 1.25 : 0;
    const usableLaneSpan = Math.max(1.0, halfRoadW - 0.85 - medianHalfClear);
    const edgeLen = Math.max(20, this.cfdEdge?.length || 60);
    for (const sz of [-14, 14]) {
      const dt = THREE.MathUtils.clamp(sz / edgeLen, -0.35, 0.35);
      let centerW = new THREE.Vector3(anchor.x + sz * sinY, anchor.y, anchor.z + sz * cosY);
      let rightW = new THREE.Vector3(cosY, 0, -sinY);
      if (this.cfdEdge?.controlPoints && this.roadManager?.graph) {
        const tC = THREE.MathUtils.clamp(this.cfdEdgeT + dt, 0.08, 0.92);
        const pC = this.roadManager.graph.sampleBezier(this.cfdEdge.controlPoints, tC);
        const p0 = this.roadManager.graph.sampleBezier(this.cfdEdge.controlPoints, Math.max(0.02, tC - 0.03));
        const p1 = this.roadManager.graph.sampleBezier(this.cfdEdge.controlPoints, Math.min(0.98, tC + 0.03));
        const tx = p1.x - p0.x;
        const tz = p1.z - p0.z;
        const tLen = Math.hypot(tx, tz) || 1;
        centerW.set(pC.x, anchor.y, pC.z);
        rightW.set(tz / tLen, 0, -tx / tLen);
      }

      for (const side of [-1, 1] as const) {
        for (const frac of [0.28, 0.78]) {
          const lat = side * (medianHalfClear + usableLaneSpan * frac);
          const worldX = centerW.x + rightW.x * lat;
          const worldZ = centerW.z + rightW.z * lat;
          const coneGroundY = this.sampleGroundY(worldX, worldZ, 'asphalt');
          // Transform world cone position back into archGroup local space cleanly
          const dx = worldX - anchor.x;
          const dz = worldZ - anchor.z;
          const lx = dx * cosY - dz * sinY;
          const lz = dx * sinY + dz * cosY;
          const cone = new THREE.Mesh(coneGeo, coneMat);
          cone.name = 'CfdBarrierCone';
          cone.position.set(lx, coneGroundY - anchor.y + 0.34, lz);
          archGroup.add(cone);
          this.cfdPropCount++;
        }
      }
    }

    this.cfdGroup.add(archGroup);
  }

  private buildPasarMalamProps(): void {
    this.clearChildGroup(this.pasarMalamGroup);
    this.pasarMalamStallCount = 0;
    this.festoonBulbCount = 0;
    const anchor = this.pasarMalamAnchor ?? new THREE.Vector3(0, this.sampleGroundY(0, 12), 12);

    const marketRoot = new THREE.Group();
    marketRoot.name = 'PasarMalamPlazaCluster';
    marketRoot.position.copy(anchor);

    const woodMat = new THREE.MeshStandardMaterial({ color: 0x8b5a2b, roughness: 0.85, metalness: 0.0 });
    const canopyPinkMat = new THREE.MeshStandardMaterial({ color: 0xfc8296, roughness: 0.72, metalness: 0.0 });
    const canopySealMat = new THREE.MeshStandardMaterial({ color: 0xd3effa, roughness: 0.78, metalness: 0.0 });
    const navyMat = new THREE.MeshStandardMaterial({ color: 0x0a2e5b, roughness: 0.72, metalness: 0.08 });
    const counterClothMat = new THREE.MeshStandardMaterial({ color: 0xfef3c7, roughness: 0.88, metalness: 0.0 });
    const festoonCableMat = new THREE.MeshStandardMaterial({ color: 0x1e293b, roughness: 0.85 });
    const festoonBulbMat = new THREE.MeshStandardMaterial({
      color: 0xffd27d,
      emissive: new THREE.Color(0xffc966), // Warm 2700K Nusantara street food market glow (0 neon cyan)
      emissiveIntensity: 1.45,
      roughness: 0.28,
    });

    // 6 Culinary Stalls arranged in two welcoming rows facing a central walking aisle
    const stallGeoPost = new THREE.CylinderGeometry(0.06, 0.06, 2.35, 6);
    const stallGeoCounter = new THREE.BoxGeometry(2.6, 0.92, 0.85);
    const stallGeoCanopy = new THREE.BoxGeometry(3.0, 0.14, 2.1);
    const stallGeoStool = new THREE.CylinderGeometry(0.2, 0.2, 0.45, 8);
    const stallPositions: Array<{ x: number; z: number; rotY: number }> = [
      { x: -6.5, z: -4.0, rotY: 0 },
      { x: 0.0, z: -4.0, rotY: 0 },
      { x: 6.5, z: -4.0, rotY: 0 },
      { x: -6.5, z: 4.0, rotY: Math.PI },
      { x: 0.0, z: 4.0, rotY: Math.PI },
      { x: 6.5, z: 4.0, rotY: Math.PI },
    ];

    for (let i = 0; i < stallPositions.length; i++) {
      const sp = stallPositions[i];
      const stall = new THREE.Group();
      stall.name = `PasarMalamStall_${i + 1}`;
      const stallGroundY = this.sampleGroundY(anchor.x + sp.x, anchor.z + sp.z, 'terrain');
      stall.position.set(sp.x, stallGroundY - anchor.y, sp.z);
      stall.rotation.y = sp.rotY;

      // 4 bamboo/timber corner posts
      for (const px of [-1.35, 1.35]) {
        for (const pz of [-0.85, 0.85]) {
          const post = new THREE.Mesh(stallGeoPost, woodMat);
          post.position.set(px, 1.18, pz);
          stall.add(post);
        }
      }

      // Culinary serving counter + tablecloth
      const counter = new THREE.Mesh(stallGeoCounter, woodMat);
      counter.position.set(0, 0.46, 0.35);
      stall.add(counter);

      const cloth = new THREE.Mesh(new THREE.BoxGeometry(2.64, 0.12, 0.88), counterClothMat);
      cloth.position.set(0, 0.94, 0.35);
      stall.add(cloth);

      // Alternating Matte Pastel Seal Blue / Crimson Pink striped awning
      const awningMat = i % 2 === 0 ? canopyPinkMat : canopySealMat;
      const canopy = new THREE.Mesh(stallGeoCanopy, awningMat);
      canopy.position.set(0, 2.42, 0);
      canopy.rotation.x = 0.08;
      stall.add(canopy);

      // Front customer stools
      for (const sx of [-0.7, 0.7]) {
        const stool = new THREE.Mesh(stallGeoStool, navyMat);
        stool.position.set(sx, 0.225, 1.25);
        stall.add(stool);
      }

      marketRoot.add(stall);
      this.pasarMalamStallCount++;
    }

    // Warm Festoon String Lights spanning across the culinary aisle
    const festoonGroup = new THREE.Group();
    festoonGroup.name = 'PasarMalamFestoonLights';
    const postGeo = new THREE.CylinderGeometry(0.08, 0.1, 3.8, 8);
    const bulbGeo = new THREE.SphereGeometry(0.11, 8, 6);
    const poleXs = [-9.2, 0.0, 9.2];
    const poleZs = [-4.6, 4.6];

    for (const px of poleXs) {
      for (const pz of poleZs) {
        const poleGy = this.sampleGroundY(anchor.x + px, anchor.z + pz, 'terrain');
        const footOffset = Math.min(0, poleGy - anchor.y) - 0.35;
        const pH = 3.8 - footOffset;
        const p = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.1, pH, 8), navyMat);
        p.position.set(px, footOffset + pH * 0.5, pz);
        festoonGroup.add(p);
      }
    }

    // Criss-cross catenary festoon cables + warm glowing bulbs
    const spans: Array<[THREE.Vector3, THREE.Vector3]> = [
      [new THREE.Vector3(-9.2, 3.65, -4.6), new THREE.Vector3(9.2, 3.65, -4.6)],
      [new THREE.Vector3(-9.2, 3.65, 4.6), new THREE.Vector3(9.2, 3.65, 4.6)],
      [new THREE.Vector3(-9.2, 3.65, -4.6), new THREE.Vector3(0.0, 3.65, 4.6)],
      [new THREE.Vector3(0.0, 3.65, -4.6), new THREE.Vector3(9.2, 3.65, 4.6)],
      [new THREE.Vector3(0.0, 3.65, -4.6), new THREE.Vector3(-9.2, 3.65, 4.6)],
      [new THREE.Vector3(9.2, 3.65, -4.6), new THREE.Vector3(0.0, 3.65, 4.6)],
    ];

    for (const [start, end] of spans) {
      const mid = start.clone().lerp(end, 0.5);
      mid.y -= 0.48; // Natural catenary sag
      const curve = new THREE.QuadraticBezierCurve3(start, mid, end);
      const cableGeo = new THREE.TubeGeometry(curve, 12, 0.022, 4, false);
      const cable = new THREE.Mesh(cableGeo, festoonCableMat);
      festoonGroup.add(cable);

      const bulbsPerSpan = 6;
      for (let b = 1; b <= bulbsPerSpan; b++) {
        const pt = curve.getPoint(b / (bulbsPerSpan + 1));
        const bulb = new THREE.Mesh(bulbGeo, festoonBulbMat);
        bulb.name = `FestoonBulb_${this.festoonBulbCount + 1}`;
        bulb.position.set(pt.x, pt.y - 0.11, pt.z);
        festoonGroup.add(bulb);
        this.festoonBulbCount++;
      }
    }

    marketRoot.add(festoonGroup);
    this.pasarMalamGroup.add(marketRoot);
  }

  public clearAll(): void {
    this.clearChildGroup(this.cfdGroup);
    this.clearChildGroup(this.pasarMalamGroup);
    this.cfdGroup.visible = false;
    this.pasarMalamGroup.visible = false;
    this.cfdAnchor = null;
    this.pasarMalamAnchor = null;
    this.cfdPropCount = 0;
    this.pasarMalamStallCount = 0;
    this.festoonBulbCount = 0;
    this.carFreeDayActive = false;
    this.pasarMalamActive = false;
    this.propsBuiltForWorld = false;
    this.trafficSystem?.setCarFreeDayActive(false);
    this.brtManager?.setCarFreeCorridorPaused(false);
    this.pedestrianSystem?.setCityEventState({
      carFreeDayActive: false,
      pasarMalamActive: false,
      cfdAnchor: null,
      pasarMalamAnchor: null,
    });
  }

  public rebuildForWorld(): void {
    this.resolveEventAnchors();
    this.buildCfdProps();
    this.buildPasarMalamProps();
    this.propsBuiltForWorld = true;
    this.applyActiveEventStates();
  }

  public setCarFreeDayMode(mode: CityEventToggleMode): boolean {
    this.carFreeDayMode = mode;
    return this.updateForHour(this.currentHour);
  }

  public toggleCarFreeDay(): boolean {
    const nextMode: CityEventToggleMode = this.carFreeDayActive ? 'off' : 'on';
    this.carFreeDayMode = nextMode;
    this.updateForHour(this.currentHour);
    return this.carFreeDayActive;
  }

  public setPasarMalamMode(mode: CityEventToggleMode): boolean {
    this.pasarMalamMode = mode;
    return this.updateForHour(this.currentHour);
  }

  public togglePasarMalam(): boolean {
    const nextMode: CityEventToggleMode = this.pasarMalamActive ? 'off' : 'on';
    this.pasarMalamMode = nextMode;
    this.updateForHour(this.currentHour);
    return this.pasarMalamActive;
  }

  public resetToAutoSchedules(): void {
    this.carFreeDayMode = 'auto';
    this.pasarMalamMode = 'auto';
    this.updateForHour(this.currentHour);
  }

  private applyActiveEventStates(): void {
    this.cfdGroup.visible = this.carFreeDayActive;
    this.pasarMalamGroup.visible = this.pasarMalamActive;

    // 1. Free main arterial corridor from motor vehicles during Car Free Day
    this.trafficSystem?.setCarFreeDayActive(this.carFreeDayActive);
    this.brtManager?.setCarFreeCorridorPaused(this.carFreeDayActive);

    // 2. Boost pedestrian activity for Car Free Day corridor & Pasar Malam plaza crowds
    this.pedestrianSystem?.setCityEventState({
      carFreeDayActive: this.carFreeDayActive,
      pasarMalamActive: this.pasarMalamActive,
      cfdAnchor: this.cfdAnchor,
      pasarMalamAnchor: this.pasarMalamAnchor,
    });
  }

  public setWeather(weather: WeatherType): boolean {
    if (this.currentWeather === weather) return false;
    this.currentWeather = weather;
    return this.updateForHour(this.currentHour);
  }

  public updateForHour(hour: number): boolean {
    this.currentHour = ((hour % 24) + 24) % 24;
    const hasWorldEntities =
      (this.roadManager?.graph?.edges?.size ?? 0) > 0 ||
      (this.buildingManager?.buildings?.size ?? 0) > 0;
    if (!this.propsBuiltForWorld) {
      if (!hasWorldEntities) {
        return false;
      }
      this.rebuildForWorld();
    }
    const evalRes = evaluateCityEventSchedule(
      this.currentHour,
      this.carFreeDayMode,
      this.pasarMalamMode
    );
    // Suspend outdoor civic events automatically during heavy rain so CFD arches & street stalls don't stay open in storms
    const isPouringRain = this.currentWeather === 'rain';
    const nextCfd = isPouringRain ? false : evalRes.carFreeDayActive;
    const nextPasar = isPouringRain ? false : evalRes.pasarMalamActive;
    const changed =
      nextCfd !== this.carFreeDayActive ||
      nextPasar !== this.pasarMalamActive;
    this.carFreeDayActive = nextCfd;
    this.pasarMalamActive = nextPasar;
    this.applyActiveEventStates();
    return changed;
  }

  public getSnapshot(): CityEventSnapshot {
    let activeEventLabel: string | null = null;
    if (this.carFreeDayActive && this.pasarMalamActive) {
      activeEventLabel = 'CFD & Pasar Malam';
    } else if (this.carFreeDayActive) {
      activeEventLabel = 'Car Free Day';
    } else if (this.pasarMalamActive) {
      activeEventLabel = 'Pasar Malam';
    }

    return {
      carFreeDayActive: this.carFreeDayActive,
      carFreeDayMode: this.carFreeDayMode,
      pasarMalamActive: this.pasarMalamActive,
      pasarMalamMode: this.pasarMalamMode,
      cfdAnchor: this.cfdAnchor ? { x: this.cfdAnchor.x, y: this.cfdAnchor.y, z: this.cfdAnchor.z } : null,
      pasarMalamAnchor: this.pasarMalamAnchor
        ? { x: this.pasarMalamAnchor.x, y: this.pasarMalamAnchor.y, z: this.pasarMalamAnchor.z }
        : null,
      cfdPropCount: this.carFreeDayActive ? this.cfdPropCount : 0,
      pasarMalamStallCount: this.pasarMalamActive ? this.pasarMalamStallCount : 0,
      festoonBulbCount: this.pasarMalamActive ? this.festoonBulbCount : 0,
      activeEventLabel,
    };
  }

  public dispose(): void {
    this.clearChildGroup(this.cfdGroup);
    this.clearChildGroup(this.pasarMalamGroup);
    this.cfdBannerTexture?.dispose();
    this.cfdBannerTexture = null;
    this.propsBuiltForWorld = false;
    if (this.rootGroup.parent) {
      this.rootGroup.parent.remove(this.rootGroup);
    }
  }
}
