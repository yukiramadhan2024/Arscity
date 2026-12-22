import * as THREE from 'three';
import type { RoadManager } from '../roads/RoadManager';
import type { BuildingManager } from '../buildings/BuildingManager';
import type { Terrain } from '../world/Terrain';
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

  private cfdAnchor: THREE.Vector3 | null = null;
  private cfdYaw: number = 0;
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

  private sampleGroundY(x: number, z: number): number {
    if (this.terrain) {
      const y = this.terrain.getHeightAt(x, z);
      if (Number.isFinite(y)) return Math.max(0.06, y);
    }
    return 0.06;
  }

  private resolveEventAnchors(): void {
    this.cfdAnchor = null;
    this.cfdYaw = 0;
    this.pasarMalamAnchor = null;

    // 1. CFD anchor: midpoint of longest arterial edge (or longest vehicular edge)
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
        const mid = this.roadManager.graph.sampleBezier(bestEdge.controlPoints, 0.5);
        const pA = this.roadManager.graph.sampleBezier(bestEdge.controlPoints, 0.42);
        const pB = this.roadManager.graph.sampleBezier(bestEdge.controlPoints, 0.58);
        const y = this.sampleGroundY(mid.x, mid.z);
        this.cfdAnchor = new THREE.Vector3(mid.x, y, mid.z);
        this.cfdYaw = Math.atan2(pB.x - pA.x, pB.z - pA.z);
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
    const anchor = this.cfdAnchor ?? new THREE.Vector3(0, this.sampleGroundY(0, 0), 0);

    const archGroup = new THREE.Group();
    archGroup.name = 'CfdPortalArch';
    archGroup.position.copy(anchor);
    archGroup.rotation.y = this.cfdYaw;

    const navyMat = new THREE.MeshStandardMaterial({ color: 0x0a2e5b, roughness: 0.65, metalness: 0.1 });
    const pinkMat = new THREE.MeshStandardMaterial({ color: 0xfc8296, roughness: 0.6, metalness: 0.0 });
    const sealMat = new THREE.MeshStandardMaterial({ color: 0xd3effa, roughness: 0.72, metalness: 0.0 });
    const coneMat = new THREE.MeshStandardMaterial({ color: 0xf97316, roughness: 0.7, metalness: 0.0 });

    // Overhead Matte Pastel CFD Gateway Arch across arterial corridor
    const pillarGeo = new THREE.BoxGeometry(0.45, 4.6, 0.45);
    for (const sx of [-6.4, 6.4]) {
      const post = new THREE.Mesh(pillarGeo, navyMat);
      post.position.set(sx, 2.3, 0);
      archGroup.add(post);
    }
    const headerBeam = new THREE.Mesh(new THREE.BoxGeometry(13.4, 0.95, 0.35), pinkMat);
    headerBeam.position.set(0, 4.35, 0);
    archGroup.add(headerBeam);

    const bannerPanel = new THREE.Mesh(new THREE.BoxGeometry(9.6, 0.52, 0.42), sealMat);
    bannerPanel.position.set(0, 4.35, 0);
    archGroup.add(bannerPanel);
    this.cfdPropCount++;

    // Traffic cones closing arterial corridor at both portal ends
    const coneGeo = new THREE.ConeGeometry(0.24, 0.68, 8);
    for (const sz of [-14, 14]) {
      for (const sx of [-4.2, -1.4, 1.4, 4.2]) {
        const cone = new THREE.Mesh(coneGeo, coneMat);
        cone.name = 'CfdBarrierCone';
        cone.position.set(sx, 0.34, sz);
        archGroup.add(cone);
        this.cfdPropCount++;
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
      stall.position.set(sp.x, 0, sp.z);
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
        const p = new THREE.Mesh(postGeo, navyMat);
        p.position.set(px, 1.9, pz);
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

  public updateForHour(hour: number): boolean {
    this.currentHour = ((hour % 24) + 24) % 24;
    if (!this.propsBuiltForWorld) {
      this.rebuildForWorld();
    }
    const evalRes = evaluateCityEventSchedule(
      this.currentHour,
      this.carFreeDayMode,
      this.pasarMalamMode
    );
    const changed =
      evalRes.carFreeDayActive !== this.carFreeDayActive ||
      evalRes.pasarMalamActive !== this.pasarMalamActive;
    this.carFreeDayActive = evalRes.carFreeDayActive;
    this.pasarMalamActive = evalRes.pasarMalamActive;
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
    this.propsBuiltForWorld = false;
    if (this.rootGroup.parent) {
      this.rootGroup.parent.remove(this.rootGroup);
    }
  }
}
