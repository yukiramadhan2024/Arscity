import * as THREE from 'three';
import type { BuildingManager } from '../buildings/BuildingManager';
import type { BuildingInstance } from '../buildings/PrefabTypes';
import {
  InteriorInteractiveSystem,
  type InteractiveDoor,
  type InteractiveSeat,
} from '../buildings/InteriorInteractiveSystem';
import {
  ProceduralPedestrianBuilder,
  PEDESTRIAN_SHIRT_PALETTE,
  PEDESTRIAN_PANTS_PALETTE,
  type ArticulatedPedestrianGeometries,
} from './ProceduralPedestrianBuilder';

export type IndoorVenueZone = 'cafe' | 'ruko' | 'office' | 'pendopo';
export type IndoorNpcActivity = 'entering' | 'walking_to_seat' | 'seated' | 'conversing' | 'exiting';

export interface VenueSchedule {
  zone: IndoorVenueZone;
  openHour: number;
  closeHour: number;
  maxOccupants: number;
}

export const INDOOR_VENUE_SCHEDULES: Record<IndoorVenueZone, VenueSchedule> = {
  cafe: { zone: 'cafe', openHour: 7.0, closeHour: 22.5, maxOccupants: 6 },
  ruko: { zone: 'ruko', openHour: 8.0, closeHour: 21.0, maxOccupants: 5 },
  office: { zone: 'office', openHour: 8.0, closeHour: 17.5, maxOccupants: 6 },
  pendopo: { zone: 'pendopo', openHour: 6.0, closeHour: 22.0, maxOccupants: 5 },
};

export interface IndoorNpcAgent {
  id: number;
  buildingId: string;
  zone: IndoorVenueZone;
  activity: IndoorNpcActivity;
  floorY: number;
  seatCushionY: number;
  position: THREE.Vector3;
  targetPos: THREE.Vector3;
  doorEntryPos: THREE.Vector3;
  doorId: string | null;
  seatId: string | null;
  seatFacingYaw: number;
  headingYaw: number;
  walkSpeed: number;
  walkPhase: number;
  activityTimerS: number;
  heightScale: number;
  shirtColor: THREE.Color;
  pantsColor: THREE.Color;
  hasTriggeredDoor: boolean;
}

export interface IndoorNpcSnapshot {
  enabled: boolean;
  activeCount: number;
  seatedCount: number;
  conversingCount: number;
  walkingCount: number;
  populatedBuildingCount: number;
  maxCapacity: number;
}

function seededHash(seed: number): number {
  const x = Math.sin(seed * 78.233 + 19.19) * 43758.5453;
  return x - Math.floor(x);
}

/**
 * Classifies whether a building is an active indoor-NPC venue (Cafe, Ruko, Office, or Pendopo)
 * and resolves its operating hours.
 */
export function classifyIndoorVenueZone(building: BuildingInstance): IndoorVenueZone | null {
  const key = `${building.presetKey || ''} ${building.name || ''} ${building.category || ''}`.toLowerCase();

  if (
    key.includes('kafe') ||
    key.includes('cafe') ||
    key.includes('kopi') ||
    key.includes('warung') ||
    key.includes('mie') ||
    key.includes('resto') ||
    key.includes('kuliner')
  ) {
    return 'cafe';
  }
  if (
    key.includes('pendopo') ||
    key.includes('joglo') ||
    key.includes('museum') ||
    key.includes('balai') ||
    key.includes('galeri') ||
    key.includes('masjid') ||
    key.includes('hotel')
  ) {
    return 'pendopo';
  }
  if (
    key.includes('ruko') ||
    key.includes('toko') ||
    key.includes('pasar') ||
    key.includes('minimarket') ||
    key.includes('boutique')
  ) {
    return 'ruko';
  }
  if (
    key.includes('kantor') ||
    key.includes('office') ||
    key.includes('menara') ||
    key.includes('tower') ||
    key.includes('bank') ||
    key.includes('sekolah') ||
    key.includes('kampus') ||
    key.includes('klinik') ||
    building.category === 'commercial' ||
    building.category === 'public'
  ) {
    return 'office';
  }
  return null;
}

export function isIndoorVenueOpenAtHour(zone: IndoorVenueZone, hour: number): boolean {
  const h = ((hour % 24) + 24) % 24;
  const sched = INDOOR_VENUE_SCHEDULES[zone];
  return h >= sched.openHour && h <= sched.closeHour;
}

/**
 * IndoorNpcSystem — Arscity v8.5 Gate 4 (Living 1:1 Interiors)
 *
 * GPU-instanced articulated indoor NPCs (hard-capped at 45 active NPCs for 60-144 FPS)
 * populating Cafe, Ruko, Office, & Pendopo interiors within < 60m of the camera.
 * - Walks through InteractiveDoors (triggering automatic door opening)
 * - Claims & sits accurately on InteractiveSeat slots (including custom player-placed chairs/sofas!)
 * - Stands & converses naturally at counters/lobbies
 * - Follows realistic opening/closing schedules per venue zone
 * - Strictly respects noNpcs & urbanLifeEnabled toggles.
 */
export class IndoorNpcSystem {
  public static readonly MAX_ACTIVE_INDOOR_NPCS = 45;
  public static readonly ACTIVE_CAMERA_RADIUS_M = 60.0;

  private scene: THREE.Scene;
  private buildingManager: BuildingManager | null = null;
  private interactiveSystem: InteriorInteractiveSystem;

  public readonly rootGroup: THREE.Group;
  public readonly torsoHeadMesh: THREE.InstancedMesh;
  public readonly leftArmMesh: THREE.InstancedMesh;
  public readonly rightArmMesh: THREE.InstancedMesh;
  public readonly leftThighMesh: THREE.InstancedMesh;
  public readonly rightThighMesh: THREE.InstancedMesh;
  public readonly leftCalfMesh: THREE.InstancedMesh;
  public readonly rightCalfMesh: THREE.InstancedMesh;

  private geometries: ArticulatedPedestrianGeometries;
  private clothMat: THREE.MeshStandardMaterial;

  public enabled: boolean = true;
  public currentHour: number = 11.5;
  public agents: IndoorNpcAgent[] = [];
  private occupiedSeatIds: Set<string> = new Set();
  private nextNpcId: number = 1;
  private syncAccumS: number = 0;

  // Scratch math objects (0 per-frame heap allocations)
  private readonly _mat = new THREE.Matrix4();
  private readonly _hipPos = new THREE.Vector3();
  private readonly _socketPos = new THREE.Vector3();
  private readonly _kneePos = new THREE.Vector3();
  private readonly _offsetVec = new THREE.Vector3();
  private readonly _rootQuat = new THREE.Quaternion();
  private readonly _localQuat = new THREE.Quaternion();
  private readonly _partQuat = new THREE.Quaternion();
  private readonly _euler = new THREE.Euler(0, 0, 0, 'XYZ');
  private readonly _scale = new THREE.Vector3(1, 1, 1);

  constructor(
    scene: THREE.Scene,
    buildingManager: BuildingManager | null = null,
    interactiveSystem?: InteriorInteractiveSystem
  ) {
    this.scene = scene;
    this.buildingManager = buildingManager;
    this.interactiveSystem = interactiveSystem ?? InteriorInteractiveSystem.getInstance();

    this.rootGroup = new THREE.Group();
    this.rootGroup.name = 'IndoorNpcSystemGroup';
    this.scene.add(this.rootGroup);

    this.geometries = ProceduralPedestrianBuilder.getArticulatedGeometries();
    this.clothMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      vertexColors: true,
      roughness: 0.78,
      metalness: 0.04,
    });
    // Mask per-instance shirt/trouser tinting strictly to cloth vertices (aTintMask = 1.0) so skin, hair & shoes stay natural
    this.clothMat.userData = { ...(this.clothMat.userData || {}), hasPedestrianTintMask: true };
    this.clothMat.customProgramCacheKey = () => 'arscity_indoor_npc_tint_mask_v8_5';
    this.clothMat.onBeforeCompile = (shader) => {
      shader.vertexShader = shader.vertexShader.replace(
        '#include <common>',
        '#include <common>\nattribute float aTintMask;'
      );
      shader.vertexShader = shader.vertexShader.replace(
        '#include <color_vertex>',
        `#if defined( USE_COLOR_ALPHA )
\tvColor = vec4( 1.0 );
#elif defined( USE_COLOR )
\tvColor = vec3( 1.0 );
#endif
#if defined( USE_COLOR_ALPHA ) || defined( USE_COLOR )
\tvColor *= color;
#endif
#ifdef USE_INSTANCING_COLOR
\tvColor.xyz *= mix( vec3( 1.0 ), instanceColor.xyz, aTintMask );
#endif`
      );
    };

    const cap = IndoorNpcSystem.MAX_ACTIVE_INDOOR_NPCS;
    const makeInst = (geo: THREE.BufferGeometry, name: string): THREE.InstancedMesh => {
      const m = new THREE.InstancedMesh(geo, this.clothMat, cap);
      m.name = name;
      m.castShadow = true;
      m.receiveShadow = false;
      m.frustumCulled = false;
      m.count = 0;
      return m;
    };

    this.torsoHeadMesh = makeInst(this.geometries.torsoHeadGeo, 'IndoorNpcTorsoHead');
    this.leftArmMesh = makeInst(this.geometries.armGeo, 'IndoorNpcLeftArm');
    this.rightArmMesh = makeInst(this.geometries.armGeo, 'IndoorNpcRightArm');
    this.leftThighMesh = makeInst(this.geometries.thighGeo, 'IndoorNpcLeftThigh');
    this.rightThighMesh = makeInst(this.geometries.thighGeo, 'IndoorNpcRightThigh');
    this.leftCalfMesh = makeInst(this.geometries.calfShoeGeo, 'IndoorNpcLeftCalf');
    this.rightCalfMesh = makeInst(this.geometries.calfShoeGeo, 'IndoorNpcRightCalf');

    this.rootGroup.add(
      this.torsoHeadMesh,
      this.leftArmMesh,
      this.rightArmMesh,
      this.leftThighMesh,
      this.rightThighMesh,
      this.leftCalfMesh,
      this.rightCalfMesh
    );
  }

  public setBuildingManager(buildingManager: BuildingManager | null): void {
    this.buildingManager = buildingManager;
  }

  public setTimeOfDay(hour: number): void {
    this.currentHour = ((hour % 24) + 24) % 24;
  }

  public setEnabled(enabled: boolean): void {
    this.enabled = enabled;
    this.rootGroup.visible = enabled;
    if (!enabled) {
      this.zeroAllMeshCounts();
      this.interactiveSystem.clearNpcDoorHolds();
    } else {
      this.syncInstanceMatrices(true);
    }
  }

  private zeroAllMeshCounts(): void {
    this.torsoHeadMesh.count = 0;
    this.leftArmMesh.count = 0;
    this.rightArmMesh.count = 0;
    this.leftThighMesh.count = 0;
    this.rightThighMesh.count = 0;
    this.leftCalfMesh.count = 0;
    this.rightCalfMesh.count = 0;
  }

  private getBuildingSeats(buildingId: string, floorY: number): InteractiveSeat[] {
    const out: InteractiveSeat[] = [];
    for (const seat of this.interactiveSystem.seats.values()) {
      if (seat.buildingId !== buildingId) continue;
      // Built-in interior seats use 0-based floorIndex (0 = ground floor),
      // while custom player-placed chairs/sofas from BuildingManager.attachFurniture use 1-based floorIndex (1 = ground floor).
      const isCustomPlayerSeat = seat.id.startsWith('seat_');
      const isGroundByIndex = isCustomPlayerSeat
        ? (seat.floorIndex ?? 1) <= 1
        : (seat.floorIndex ?? 0) === 0;
      const isGroundByHeight = Math.abs(seat.worldPosition.y - floorY) <= 1.45;
      if (isGroundByIndex && isGroundByHeight) {
        out.push(seat);
      }
    }
    return out;
  }

  private resolveSeatCushionY(seat: InteractiveSeat, floorY: number): number {
    // Built-in seats store cushion top (~floorY + 0.45m); custom player-placed furniture stores floor slab Y
    return seat.worldPosition.y - floorY > 0.25 ? seat.worldPosition.y : floorY + 0.45;
  }

  private getBuildingPrimaryDoor(buildingId: string): InteractiveDoor | null {
    let best: InteractiveDoor | null = null;
    for (const door of this.interactiveSystem.doors.values()) {
      if (door.buildingId === buildingId && (door.floorIndex ?? 0) === 0) {
        best = door;
        break;
      }
    }
    return best;
  }

  /**
   * Synchronizes the indoor NPC roster within `< 60m` of cameraPos:
   * - Evicts NPCs in buildings > 64m away (hysteresis) or deleted buildings
   * - Sends NPCs in closed venues to `'exiting'` state
   * - Spawns indoor NPCs in open Cafe / Ruko / Office / Pendopo venues within `< 60m`
   * - Assigns free `InteractiveSeat` slots (including newly placed player chairs/sofas!)
   */
  public syncNearbyBuildings(cameraPos: THREE.Vector3, hour?: number): void {
    if (hour !== undefined) this.setTimeOfDay(hour);
    if (!this.enabled || !this.buildingManager) {
      this.agents = [];
      this.occupiedSeatIds.clear();
      this.zeroAllMeshCounts();
      return;
    }

    const radiusM = IndoorNpcSystem.ACTIVE_CAMERA_RADIUS_M;
    const evictRadiusSq = (radiusM + 4.0) * (radiusM + 4.0);
    const activeRadiusSq = radiusM * radiusM;

    // 1. Prune NPCs outside hysteresis radius or whose building/seat disappeared
    const kept: IndoorNpcAgent[] = [];
    for (const agent of this.agents) {
      const bld = this.buildingManager.buildings.get(agent.buildingId);
      if (!bld) {
        if (agent.seatId) this.occupiedSeatIds.delete(agent.seatId);
        continue;
      }
      const dx = bld.position.x - cameraPos.x;
      const dz = bld.position.z - cameraPos.z;
      if (dx * dx + dz * dz > evictRadiusSq) {
        if (agent.seatId) this.occupiedSeatIds.delete(agent.seatId);
        continue;
      }

      // Verify claimed seat still exists & was not claimed by the player in 1:1 mode
      if (
        agent.seatId &&
        (!this.interactiveSystem.seats.has(agent.seatId) ||
          this.interactiveSystem.playerOccupiedSeatId === agent.seatId)
      ) {
        this.occupiedSeatIds.delete(agent.seatId);
        agent.seatId = null;
        if (agent.activity === 'seated' || agent.activity === 'walking_to_seat') {
          agent.activity = 'conversing';
        }
      }

      // Schedule closing transition: send NPCs out through door when venue closes
      if (!isIndoorVenueOpenAtHour(agent.zone, this.currentHour)) {
        if (agent.activity !== 'exiting') {
          if (agent.seatId) {
            this.occupiedSeatIds.delete(agent.seatId);
            agent.seatId = null;
          }
          agent.activity = 'exiting';
          agent.targetPos.copy(agent.doorEntryPos);
        }
      }

      kept.push(agent);
    }
    this.agents = kept;

    // 2. Collect open nearby venues sorted closest to camera first
    const nearbyVenues: Array<{ building: BuildingInstance; zone: IndoorVenueZone; distSq: number }> = [];
    for (const bld of this.buildingManager.buildings.values()) {
      const zone = classifyIndoorVenueZone(bld);
      if (!zone) continue;
      if (!isIndoorVenueOpenAtHour(zone, this.currentHour)) continue;
      const dx = bld.position.x - cameraPos.x;
      const dz = bld.position.z - cameraPos.z;
      const dSq = dx * dx + dz * dz;
      if (dSq < activeRadiusSq) {
        nearbyVenues.push({ building: bld, zone, distSq: dSq });
      }
    }
    nearbyVenues.sort((a, b) => a.distSq - b.distSq);

    // 3. Let conversing NPCs dynamically claim newly placed player seats (excluding player's occupied seat)!
    for (const agent of this.agents) {
      if (agent.activity === 'conversing' && !agent.seatId) {
        const seats = this.getBuildingSeats(agent.buildingId, agent.floorY);
        const freeSeat = seats.find(
          (s) => !this.occupiedSeatIds.has(s.id) && s.id !== this.interactiveSystem.playerOccupiedSeatId
        );
        if (freeSeat) {
          this.occupiedSeatIds.add(freeSeat.id);
          agent.seatId = freeSeat.id;
          agent.seatFacingYaw = freeSeat.facingAngle;
          agent.seatCushionY = this.resolveSeatCushionY(freeSeat, agent.floorY);
          agent.targetPos.set(freeSeat.worldPosition.x, agent.floorY, freeSeat.worldPosition.z);
          agent.activity = 'walking_to_seat';
          agent.activityTimerS = 0;
        }
      }
    }

    // 4. Populate open venues up to MAX_ACTIVE_INDOOR_NPCS (45)
    for (const { building, zone } of nearbyVenues) {
      if (this.agents.length >= IndoorNpcSystem.MAX_ACTIVE_INDOOR_NPCS) break;

      const existingCount = this.agents.filter((a) => a.buildingId === building.id).length;
      const floorY = (building.position.y || 0) + (building.plinthHeight ?? 0.35);
      const seats = this.getBuildingSeats(building.id, floorY);
      const sched = INDOOR_VENUE_SCHEDULES[zone];
      const desiredCount = Math.min(sched.maxOccupants, Math.max(2, seats.length + 1));

      if (existingCount >= desiredCount) continue;

      const door = this.getBuildingPrimaryDoor(building.id);
      const rot = building.rotationY || 0;
      const frontDist = (building.length || 10) * 0.5 + 1.1;
      const fallbackThreshold = new THREE.Vector3(
        building.position.x + Math.sin(rot) * frontDist,
        floorY,
        building.position.z + Math.cos(rot) * frontDist
      );
      const doorPos = door ? door.worldPosition.clone() : fallbackThreshold;
      doorPos.y = floorY;

      const toSpawn = Math.min(
        desiredCount - existingCount,
        IndoorNpcSystem.MAX_ACTIVE_INDOOR_NPCS - this.agents.length
      );

      for (let s = 0; s < toSpawn; s++) {
        const id = this.nextNpcId++;
        const freeSeat =
          seats.find(
            (st) => !this.occupiedSeatIds.has(st.id) && st.id !== this.interactiveSystem.playerOccupiedSeatId
          ) ?? null;
        let targetPos: THREE.Vector3;
        let seatId: string | null = null;
        let seatFacingYaw = rot;
        let seatCushionY = floorY + 0.45;

        if (freeSeat) {
          this.occupiedSeatIds.add(freeSeat.id);
          seatId = freeSeat.id;
          seatFacingYaw = freeSeat.facingAngle;
          seatCushionY = this.resolveSeatCushionY(freeSeat, floorY);
          targetPos = new THREE.Vector3(freeSeat.worldPosition.x, floorY, freeSeat.worldPosition.z);
        } else {
          // Counter / interior standing conversation spot strictly inside rotated building footprint (Three.js +Y rotation)
          const halfW = Math.max(1.5, (building.width || 8) * 0.28);
          const halfL = Math.max(1.5, (building.length || 10) * 0.24);
          const localX = (seededHash(id * 17) - 0.5) * 2 * halfW;
          const localZ = (seededHash(id * 29) - 0.5) * 2 * halfL;
          const cos = Math.cos(rot);
          const sin = Math.sin(rot);
          targetPos = new THREE.Vector3(
            building.position.x + localX * cos + localZ * sin,
            floorY,
            building.position.z - localX * sin + localZ * cos
          );
          seatFacingYaw = rot + (id % 2 === 0 ? 0.5 : -0.5);
        }

        // First occupant starts entering through the door so players see live door-opening choreography;
        // subsequent occupants populate inside immediately so interiors feel immediately alive through windows.
        const startAtDoor = existingCount === 0 && s === 0 && door !== null;
        const startPos = startAtDoor
          ? doorPos.clone().add(new THREE.Vector3(Math.sin(rot) * 1.4, 0, Math.cos(rot) * 1.4))
          : targetPos.clone();
        startPos.y = floorY;

        const initialActivity: IndoorNpcActivity = startAtDoor
          ? 'entering'
          : seatId
            ? 'seated'
            : 'conversing';

        const agent: IndoorNpcAgent = {
          id,
          buildingId: building.id,
          zone,
          activity: initialActivity,
          floorY,
          seatCushionY,
          position: startPos,
          targetPos,
          doorEntryPos: doorPos.clone(),
          doorId: door?.id ?? null,
          seatId,
          seatFacingYaw,
          headingYaw: initialActivity === 'seated' ? seatFacingYaw : Math.atan2(targetPos.x - startPos.x, targetPos.z - startPos.z),
          walkSpeed: 0.95 + seededHash(id * 31) * 0.35,
          walkPhase: seededHash(id * 43) * Math.PI * 2,
          activityTimerS: 0,
          heightScale: 0.95 + seededHash(id * 11) * 0.08,
          shirtColor: new THREE.Color(PEDESTRIAN_SHIRT_PALETTE[id % PEDESTRIAN_SHIRT_PALETTE.length]),
          pantsColor: new THREE.Color(PEDESTRIAN_PANTS_PALETTE[id % PEDESTRIAN_PANTS_PALETTE.length]),
          hasTriggeredDoor: false,
        };

        this.agents.push(agent);
      }
    }

    this.syncInstanceMatrices(true);
  }

  public update(deltaTime: number, cameraPos: THREE.Vector3, hour?: number): void {
    if (hour !== undefined) this.setTimeOfDay(hour);
    if (!this.enabled) {
      this.zeroAllMeshCounts();
      return;
    }

    const dt = Math.min(Math.max(deltaTime, 0), 0.1);
    if (dt <= 0) return;

    this.syncAccumS += dt;
    if (this.syncAccumS >= 0.85 || this.agents.length === 0) {
      this.syncAccumS = 0;
      this.syncNearbyBuildings(cameraPos, this.currentHour);
    }

    const remainingAgents: IndoorNpcAgent[] = [];
    let rosterShifted = false;

    for (let i = 0; i < this.agents.length; i++) {
      const a = this.agents[i];
      a.activityTimerS += dt;

      // Trigger InteractiveDoor automatically when NPC walks near the building's door
      if (a.doorId && (a.activity === 'entering' || a.activity === 'exiting' || a.activity === 'walking_to_seat')) {
        const door = this.interactiveSystem.doors.get(a.doorId);
        if (door) {
          const dDoor = Math.hypot(a.position.x - door.worldPosition.x, a.position.z - door.worldPosition.z);
          if (dDoor < 2.15) {
            this.interactiveSystem.triggerDoorForNpc(door.id, a.position, 1.8);
            a.hasTriggeredDoor = true;
          }
        }
      }

      if (a.activity === 'entering') {
        // Walk through doorway threshold, then head to claimed seat or counter spot
        const dx = a.doorEntryPos.x - a.position.x;
        const dz = a.doorEntryPos.z - a.position.z;
        const dist = Math.hypot(dx, dz);
        if (dist < 0.35) {
          a.activity = a.seatId ? 'walking_to_seat' : 'conversing';
        } else {
          const step = Math.min(dist, a.walkSpeed * dt);
          a.position.x += (dx / dist) * step;
          a.position.z += (dz / dist) * step;
          a.headingYaw = Math.atan2(dx, dz);
          a.walkPhase += dt * a.walkSpeed * 4.5;
        }
      } else if (a.activity === 'walking_to_seat') {
        const dx = a.targetPos.x - a.position.x;
        const dz = a.targetPos.z - a.position.z;
        const dist = Math.hypot(dx, dz);
        if (dist < 0.22) {
          a.position.copy(a.targetPos);
          a.headingYaw = a.seatFacingYaw;
          a.activity = a.seatId ? 'seated' : 'conversing';
          a.activityTimerS = 0;
        } else {
          const step = Math.min(dist, a.walkSpeed * dt);
          a.position.x += (dx / dist) * step;
          a.position.z += (dz / dist) * step;
          a.position.y = a.floorY;
          a.headingYaw = Math.atan2(dx, dz);
          a.walkPhase += dt * a.walkSpeed * 4.5;
        }
      } else if (a.activity === 'seated') {
        a.headingYaw = a.seatFacingYaw;
        a.walkPhase += dt * 1.1; // Subtle breathing & seated hand gesture phase
      } else if (a.activity === 'conversing') {
        // Gentle idle weight shift & subtle conversational turn at counter
        a.walkPhase += dt * 1.4;
        a.headingYaw = a.seatFacingYaw + Math.sin(a.walkPhase * 0.45) * 0.18;
      } else if (a.activity === 'exiting') {
        const dx = a.doorEntryPos.x - a.position.x;
        const dz = a.doorEntryPos.z - a.position.z;
        const dist = Math.hypot(dx, dz);
        if (dist < 0.45) {
          // Despawn cleanly after exiting through closed venue door
          if (a.seatId) this.occupiedSeatIds.delete(a.seatId);
          rosterShifted = true;
          continue;
        }
        const step = Math.min(dist, a.walkSpeed * dt);
        a.position.x += (dx / dist) * step;
        a.position.z += (dz / dist) * step;
        a.headingYaw = Math.atan2(dx, dz);
        a.walkPhase += dt * a.walkSpeed * 4.5;
      }

      remainingAgents.push(a);
    }

    this.agents = remainingAgents;
    this.syncInstanceMatrices(rosterShifted);
  }

  private syncInstanceMatrices(updateColors: boolean): void {
    const count = this.enabled ? Math.min(IndoorNpcSystem.MAX_ACTIVE_INDOOR_NPCS, this.agents.length) : 0;
    this.torsoHeadMesh.count = count;
    this.leftArmMesh.count = count;
    this.rightArmMesh.count = count;
    this.leftThighMesh.count = count;
    this.rightThighMesh.count = count;
    this.leftCalfMesh.count = count;
    this.rightCalfMesh.count = count;

    const hipHeightM = ProceduralPedestrianBuilder.HIP_HEIGHT_M;
    const thighLenM = ProceduralPedestrianBuilder.THIGH_LENGTH_M;

    for (let i = 0; i < count; i++) {
      const a = this.agents[i];
      const s = a.heightScale;
      const isSeated = a.activity === 'seated';
      const isWalking =
        a.activity === 'entering' ||
        a.activity === 'walking_to_seat' ||
        a.activity === 'exiting';

      const swing = isWalking ? Math.sin(a.walkPhase) * 0.48 : 0;
      const bobY = isWalking ? Math.abs(Math.sin(a.walkPhase)) * 0.025 : 0;

      // Exact hip-center kinematics matching ProceduralPedestrianBuilder (hip pivot = local Y=0, crown = +0.82m)
      // Seated hips rest cleanly right on the chair cushion (~floorY + 0.51m); standing hips sit at floorY + 0.86m.
      const hipY = isSeated ? a.seatCushionY + 0.06 * s : a.floorY + hipHeightM * s + bobY;
      this._hipPos.set(a.position.x, hipY, a.position.z);
      this._euler.set(0, a.headingYaw, 0, 'YXZ');
      this._rootQuat.setFromEuler(this._euler);
      this._scale.set(s, s, s);

      // 1. Torso + Head mounted at hip center
      this._mat.compose(this._hipPos, this._rootQuat, this._scale);
      this.torsoHeadMesh.setMatrixAt(i, this._mat);

      // 2. Left & Right Legs (hip sockets at +-0.095*s, knees computed via exact thigh length 0.42*s)
      const leftHipAngle = isSeated ? -1.48 : -swing * 0.85;
      const rightHipAngle = isSeated ? -1.48 : swing * 0.85;
      const leftKneeBend = isSeated ? 1.52 : Math.max(0, -Math.cos(a.walkPhase)) * 0.55 * (isWalking ? 1 : 0);
      const rightKneeBend = isSeated ? 1.52 : Math.max(0, Math.cos(a.walkPhase)) * 0.55 * (isWalking ? 1 : 0);

      // Left Leg (+X local = character's left side facing +Z)
      this._offsetVec.set(0.095 * s, 0, 0).applyQuaternion(this._rootQuat);
      this._socketPos.copy(this._hipPos).add(this._offsetVec);
      this._euler.set(leftHipAngle, 0, 0, 'XYZ');
      this._localQuat.setFromEuler(this._euler);
      this._partQuat.copy(this._rootQuat).multiply(this._localQuat);
      this._mat.compose(this._socketPos, this._partQuat, this._scale);
      this.leftThighMesh.setMatrixAt(i, this._mat);

      this._offsetVec.set(0, -thighLenM * s, 0).applyQuaternion(this._partQuat);
      this._kneePos.copy(this._socketPos).add(this._offsetVec);
      this._euler.set(leftHipAngle + leftKneeBend, 0, 0, 'XYZ');
      this._localQuat.setFromEuler(this._euler);
      this._partQuat.copy(this._rootQuat).multiply(this._localQuat);
      this._mat.compose(this._kneePos, this._partQuat, this._scale);
      this.leftCalfMesh.setMatrixAt(i, this._mat);

      // Right Leg (-X local = character's right side facing +Z)
      this._offsetVec.set(-0.095 * s, 0, 0).applyQuaternion(this._rootQuat);
      this._socketPos.copy(this._hipPos).add(this._offsetVec);
      this._euler.set(rightHipAngle, 0, 0, 'XYZ');
      this._localQuat.setFromEuler(this._euler);
      this._partQuat.copy(this._rootQuat).multiply(this._localQuat);
      this._mat.compose(this._socketPos, this._partQuat, this._scale);
      this.rightThighMesh.setMatrixAt(i, this._mat);

      this._offsetVec.set(0, -thighLenM * s, 0).applyQuaternion(this._partQuat);
      this._kneePos.copy(this._socketPos).add(this._offsetVec);
      this._euler.set(rightHipAngle + rightKneeBend, 0, 0, 'XYZ');
      this._localQuat.setFromEuler(this._euler);
      this._partQuat.copy(this._rootQuat).multiply(this._localQuat);
      this._mat.compose(this._kneePos, this._partQuat, this._scale);
      this.rightCalfMesh.setMatrixAt(i, this._mat);

      // 3. Left & Right Arms at exact shoulder sockets (+-0.178*s, +0.472*s from hip center)
      const leftArmRot = a.activity === 'conversing'
        ? Math.sin(a.walkPhase * 1.4) * 0.22 - 0.25
        : isSeated
          ? -0.45
          : swing;
      const rightArmRot = a.activity === 'conversing'
        ? Math.cos(a.walkPhase * 1.1) * 0.16 - 0.18
        : isSeated
          ? -0.42
          : -swing;

      this._offsetVec.set(0.178 * s, 0.472 * s, 0).applyQuaternion(this._rootQuat);
      this._socketPos.copy(this._hipPos).add(this._offsetVec);
      this._euler.set(leftArmRot, 0, 0.055, 'XYZ');
      this._localQuat.setFromEuler(this._euler);
      this._partQuat.copy(this._rootQuat).multiply(this._localQuat);
      this._mat.compose(this._socketPos, this._partQuat, this._scale);
      this.leftArmMesh.setMatrixAt(i, this._mat);

      this._offsetVec.set(-0.178 * s, 0.472 * s, 0).applyQuaternion(this._rootQuat);
      this._socketPos.copy(this._hipPos).add(this._offsetVec);
      this._euler.set(rightArmRot, 0, -0.055, 'XYZ');
      this._localQuat.setFromEuler(this._euler);
      this._partQuat.copy(this._rootQuat).multiply(this._localQuat);
      this._mat.compose(this._socketPos, this._partQuat, this._scale);
      this.rightArmMesh.setMatrixAt(i, this._mat);

      if (updateColors) {
        this.torsoHeadMesh.setColorAt(i, a.shirtColor);
        this.leftArmMesh.setColorAt(i, a.shirtColor);
        this.rightArmMesh.setColorAt(i, a.shirtColor);
        this.leftThighMesh.setColorAt(i, a.pantsColor);
        this.rightThighMesh.setColorAt(i, a.pantsColor);
        this.leftCalfMesh.setColorAt(i, a.pantsColor);
        this.rightCalfMesh.setColorAt(i, a.pantsColor);
      }
    }

    this.torsoHeadMesh.instanceMatrix.needsUpdate = true;
    this.leftArmMesh.instanceMatrix.needsUpdate = true;
    this.rightArmMesh.instanceMatrix.needsUpdate = true;
    this.leftThighMesh.instanceMatrix.needsUpdate = true;
    this.rightThighMesh.instanceMatrix.needsUpdate = true;
    this.leftCalfMesh.instanceMatrix.needsUpdate = true;
    this.rightCalfMesh.instanceMatrix.needsUpdate = true;

    if (updateColors) {
      if (this.torsoHeadMesh.instanceColor) this.torsoHeadMesh.instanceColor.needsUpdate = true;
      if (this.leftArmMesh.instanceColor) this.leftArmMesh.instanceColor.needsUpdate = true;
      if (this.rightArmMesh.instanceColor) this.rightArmMesh.instanceColor.needsUpdate = true;
      if (this.leftThighMesh.instanceColor) this.leftThighMesh.instanceColor.needsUpdate = true;
      if (this.rightThighMesh.instanceColor) this.rightThighMesh.instanceColor.needsUpdate = true;
      if (this.leftCalfMesh.instanceColor) this.leftCalfMesh.instanceColor.needsUpdate = true;
      if (this.rightCalfMesh.instanceColor) this.rightCalfMesh.instanceColor.needsUpdate = true;
    }
  }

  public clearAll(): void {
    this.agents = [];
    this.occupiedSeatIds.clear();
    this.zeroAllMeshCounts();
    this.interactiveSystem.clearNpcDoorHolds();
  }

  public getSnapshot(): IndoorNpcSnapshot {
    let seated = 0;
    let conversing = 0;
    let walking = 0;
    const blds = new Set<string>();
    for (const a of this.agents) {
      blds.add(a.buildingId);
      if (a.activity === 'seated') seated++;
      else if (a.activity === 'conversing') conversing++;
      else walking++;
    }
    return {
      enabled: this.enabled,
      activeCount: this.enabled ? this.agents.length : 0,
      seatedCount: this.enabled ? seated : 0,
      conversingCount: this.enabled ? conversing : 0,
      walkingCount: this.enabled ? walking : 0,
      populatedBuildingCount: this.enabled ? blds.size : 0,
      maxCapacity: IndoorNpcSystem.MAX_ACTIVE_INDOOR_NPCS,
    };
  }

  public dispose(): void {
    this.zeroAllMeshCounts();
    this.agents = [];
    this.occupiedSeatIds.clear();
    // Shared articulated geometries are cached statically by ProceduralPedestrianBuilder
    this.clothMat.dispose();
    if (this.rootGroup.parent) {
      this.rootGroup.parent.remove(this.rootGroup);
    }
  }
}
