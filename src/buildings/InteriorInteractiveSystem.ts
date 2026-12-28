import * as THREE from 'three';
import { proceduralAudio } from '../audio/ProceduralAudio';

export type InteractiveDoorType = 'swing' | 'sliding';
export type InteractiveSeatType = 'chair' | 'sofa' | 'bench';

export interface InteractiveDoor {
  id: string;
  type: InteractiveDoorType;
  buildingId: string;
  floorIndex: number;
  group: THREE.Group;
  leftLeafMesh: THREE.Mesh;
  rightLeafMesh?: THREE.Mesh;
  doorCenterLocal: THREE.Vector3;
  worldPosition: THREE.Vector3;
  doorWidth: number;
  doorHeight: number;
  isOpen: boolean;
  currentRatio: number; // 0.0 (closed) to 1.0 (open)
  targetRatio: number;
  swingAngle: number;
  slideDist: number;
  swingDirection?: number; // T3.3: -1 or +1 (swings away from player approach)
  closeDistance?: number; // Close threshold distance (default 3.2m for T3.3, or 2.8m for standard 90 deg)
  manualHoldOpen?: boolean; // Set when player explicitly opens via [E] / click so proximity does not slam it shut
}

export interface InteractiveSeat {
  id: string;
  type: InteractiveSeatType;
  buildingId: string;
  floorIndex: number;
  worldPosition: THREE.Vector3;
  facingAngle: number;
  label: string;
}

export interface InteractiveRoomFixture {
  id: string;
  buildingId: string;
  floorIndex: number;
  roomType: string;
  fanGroup?: THREE.Group;
  lightMesh?: THREE.Mesh;
  bounds: {
    minX: number;
    maxX: number;
    minZ: number;
    maxZ: number;
    floorY: number;
    height: number;
  };
  isOccupied: boolean;
  fanSpeed: number;
}

/**
 * Singleton system managing physical interactions for building interiors:
 * - Dynamic opening/closing doors via proximity detection (< 2.2m open, > 2.8m close)
 * - Interactive seating zones (0.45m eye level ergonomic sit/stand)
 * - Proximity room lighting & spinning tropical ceiling fans
 * - Real-time acoustic & thermal cross-ventilation telemetry
 */
export class InteriorInteractiveSystem {
  private static instance: InteriorInteractiveSystem | null = null;
  public static readonly MAX_ACTIVE_CEILING_LIGHTS: number = 3;
  public static readonly WARM_CEILING_LIGHT_HEX: number = 0xffd6a5; // Warm 2700K interior tungsten glow

  public doors: Map<string, InteractiveDoor> = new Map();
  public seats: Map<string, InteractiveSeat> = new Map();
  public fixtures: Map<string, InteractiveRoomFixture> = new Map();
  public ceilingLightPool: THREE.PointLight[] = [];
  public ceilingLightMasterEnabled: boolean = false;
  public activeIndoorBuildingId: string | null = null;
  public playerOccupiedSeatId: string | null = null;

  private scene: THREE.Scene | null = null;
  public onDoorActivate?: (doorId: string) => void;
  private readonly _scratchLightPos: THREE.Vector3 = new THREE.Vector3();

  // Cached door open factor per building for physics analyzers (0.0 = all closed, 1.0 = all open)
  private buildingDoorFactors: Map<string, number> = new Map();
  private buildingLightStates: Map<string, boolean> = new Map();
  private buildingWindowOpenFactors: Map<string, number> = new Map();
  private npcDoorHoldTimers: Map<string, number> = new Map();

  public static getInstance(): InteriorInteractiveSystem {
    if (!InteriorInteractiveSystem.instance) {
      InteriorInteractiveSystem.instance = new InteriorInteractiveSystem();
    }
    return InteriorInteractiveSystem.instance;
  }

  public setScene(scene: THREE.Scene): void {
    this.scene = scene;
    this.ensureCeilingLightPool();
  }

  private ensureCeilingLightPool(fallbackRoot?: THREE.Object3D | null): void {
    while (this.ceilingLightPool.length < InteriorInteractiveSystem.MAX_ACTIVE_CEILING_LIGHTS) {
      const light = new THREE.PointLight(
        InteriorInteractiveSystem.WARM_CEILING_LIGHT_HEX,
        2.35,
        13.5,
        1.55
      );
      light.castShadow = false;
      light.visible = false;
      light.name = `PooledCeilingLight_${this.ceilingLightPool.length + 1}`;
      this.ceilingLightPool.push(light);
    }

    const targetParent = this.scene || fallbackRoot || null;
    if (targetParent) {
      for (const light of this.ceilingLightPool) {
        if (light.parent !== targetParent) {
          targetParent.add(light);
        }
      }
    }
  }

  public disableCeilingLights(): void {
    for (const light of this.ceilingLightPool) {
      light.visible = false;
    }
  }

  public getActiveCeilingLightCount(): number {
    return this.ceilingLightPool.filter((l) => l.visible).length;
  }

  public registerDoor(door: InteractiveDoor): void {
    this.doors.set(door.id, door);
  }

  public registerSeat(seat: InteractiveSeat): void {
    this.seats.set(seat.id, seat);
  }

  public unregisterSeat(seatId: string): void {
    this.seats.delete(seatId);
  }

  public unregisterDoor(doorId: string): void {
    this.doors.delete(doorId);
  }

  public registerFixture(fixture: InteractiveRoomFixture): void {
    this.fixtures.set(fixture.id, fixture);
  }

  public clearBuilding(buildingId: string): void {
    for (const [id, door] of this.doors.entries()) {
      if (door.buildingId === buildingId) {
        this.doors.delete(id);
      }
    }
    for (const [id, seat] of this.seats.entries()) {
      if (seat.buildingId === buildingId) {
        this.seats.delete(id);
      }
    }
    for (const [id, fix] of this.fixtures.entries()) {
      if (fix.buildingId === buildingId) {
        this.fixtures.delete(id);
      }
    }
    this.buildingDoorFactors.delete(buildingId);
  }

  public clearAll(): void {
    this.doors.clear();
    this.seats.clear();
    this.fixtures.clear();
    this.buildingDoorFactors.clear();
    this.npcDoorHoldTimers.clear();
    this.ceilingLightMasterEnabled = false;
    this.activeIndoorBuildingId = null;
    this.playerOccupiedSeatId = null;
    this.disableCeilingLights();
  }

  /**
   * Triggered automatically when an Indoor NPC approaches or walks through an InteractiveDoor.
   * Swings or slides the door open away from the NPC and holds it open briefly while they pass through.
   */
  public triggerDoorForNpc(doorId: string, npcPos: THREE.Vector3, holdSeconds: number = 1.6): boolean {
    const door = this.doors.get(doorId);
    if (!door) return false;
    const triggerLeaf = (d: InteractiveDoor, opposite: boolean) => {
      this.onDoorActivate?.(d.id);
      if (d.targetRatio < 0.5 && d.group) {
        const doorNormal = new THREE.Vector3(0, 0, 1);
        const q = new THREE.Quaternion();
        d.group.getWorldQuaternion(q);
        doorNormal.applyQuaternion(q).normalize();
        const dot = (npcPos.x - d.worldPosition.x) * doorNormal.x + (npcPos.z - d.worldPosition.z) * doorNormal.z;
        const baseDir = dot >= 0 ? -1 : 1;
        d.swingDirection = opposite ? -baseDir : baseDir;
      }
      d.targetRatio = 1.0;
      const prevHold = this.npcDoorHoldTimers.get(d.id) ?? 0;
      this.npcDoorHoldTimers.set(d.id, Math.max(prevHold, holdSeconds));
    };
    triggerLeaf(door, false);
    if (doorId.endsWith('_Entrance_Left')) {
      const twin = this.doors.get(doorId.replace('_Entrance_Left', '_Entrance_Right'));
      if (twin) triggerLeaf(twin, true);
    } else if (doorId.endsWith('_Entrance_Right')) {
      const twin = this.doors.get(doorId.replace('_Entrance_Right', '_Entrance_Left'));
      if (twin) triggerLeaf(twin, true);
    }
    return true;
  }

  public clearNpcDoorHolds(): void {
    for (const doorId of this.npcDoorHoldTimers.keys()) {
      const door = this.doors.get(doorId);
      if (door) {
        door.targetRatio = 0.0;
      }
    }
    this.npcDoorHoldTimers.clear();
  }

  private resolveRootScene(obj?: THREE.Object3D | null): THREE.Object3D | null {
    let cur: THREE.Object3D | null | undefined = obj;
    let last: THREE.Object3D | null = null;
    while (cur) {
      last = cur;
      cur = cur.parent;
    }
    return last;
  }

  /**
   * Arscity v8.5 Gate 5: Pooled Real 1:1 Interior Lighting (MAX_ACTIVE_CEILING_LIGHTS = 3).
   * Illuminates the player's current room + 2 nearest adjacent rooms using warm 2700K PointLights
   * (castShadow = false for 60-144 FPS), strictly synced with the First-Person [L] light switch.
   */
  public updateCeilingLights(
    playerPos: THREE.Vector3,
    enabled: boolean,
    activeBuildingId?: string | null
  ): void {
    if (!enabled || !activeBuildingId) {
      this.disableCeilingLights();
      return;
    }

    let fallbackRoot: THREE.Object3D | null = null;
    const roomCandidates: Array<{
      fixture: InteractiveRoomFixture;
      isCurrent: boolean;
      distSq: number;
      cx: number;
      cy: number;
      cz: number;
    }> = [];

    for (const fix of this.fixtures.values()) {
      if (fix.buildingId !== activeBuildingId) continue;
      if (!fallbackRoot && fix.lightMesh) {
        fallbackRoot = this.resolveRootScene(fix.lightMesh);
      }
      const cx = (fix.bounds.minX + fix.bounds.maxX) * 0.5;
      const cz = (fix.bounds.minZ + fix.bounds.maxZ) * 0.5;
      const cy = fix.bounds.floorY + Math.max(2.1, (fix.bounds.height || 3.2) - 0.35);
      const inRoom =
        fix.isOccupied ||
        (playerPos.x >= fix.bounds.minX &&
          playerPos.x <= fix.bounds.maxX &&
          playerPos.z >= fix.bounds.minZ &&
          playerPos.z <= fix.bounds.maxZ &&
          Math.abs(playerPos.y - (fix.bounds.floorY + 1.5)) <= 2.2);
      const dx = cx - playerPos.x;
      const dy = cy - playerPos.y;
      const dz = cz - playerPos.z;
      roomCandidates.push({
        fixture: fix,
        isCurrent: inRoom,
        distSq: dx * dx + dy * dy * 4.0 + dz * dz,
        cx,
        cy,
        cz,
      });
    }

    this.ensureCeilingLightPool(fallbackRoot);

    // Prioritize player's current room first, then 2 nearest adjacent rooms
    roomCandidates.sort((a, b) => {
      if (a.isCurrent !== b.isCurrent) return a.isCurrent ? -1 : 1;
      return a.distSq - b.distSq;
    });

    if (roomCandidates.length === 0) {
      // Fallback for custom/minimal building without pre-registered room fixtures
      for (let i = 0; i < this.ceilingLightPool.length; i++) {
        const light = this.ceilingLightPool[i];
        if (i === 0) {
          light.position.set(playerPos.x, playerPos.y + 1.15, playerPos.z);
          light.color.setHex(InteriorInteractiveSystem.WARM_CEILING_LIGHT_HEX);
          light.castShadow = false;
          light.visible = true;
        } else {
          light.visible = false;
        }
      }
      return;
    }

    const activeSlots = Math.min(InteriorInteractiveSystem.MAX_ACTIVE_CEILING_LIGHTS, roomCandidates.length);
    for (let i = 0; i < this.ceilingLightPool.length; i++) {
      const light = this.ceilingLightPool[i];
      if (i < activeSlots) {
        const cand = roomCandidates[i];
        this._scratchLightPos.set(cand.cx, cand.cy, cand.cz);
        light.position.copy(this._scratchLightPos);
        light.color.setHex(InteriorInteractiveSystem.WARM_CEILING_LIGHT_HEX);
        light.intensity = cand.isCurrent ? 2.45 : 1.75;
        light.castShadow = false;
        light.visible = true;
      } else {
        light.visible = false;
      }
    }
  }

  /**
   * Evaluates proximity of player to all doors, seats, and room fixtures.
   * Updates animations smoothly with THREE.MathUtils.damp.
   */
  public update(
    deltaTime: number,
    playerPos: THREE.Vector3,
    isFirstPerson: boolean,
    isCeilingLightOn?: boolean,
    activeBuildingId?: string | null,
    manualDoorMode: boolean = false
  ): void {
    const dt = Math.min(deltaTime, 0.1);
    const effectiveLightOn = isCeilingLightOn !== undefined ? isCeilingLightOn : this.ceilingLightMasterEnabled;
    const effectiveBldId = activeBuildingId !== undefined ? activeBuildingId : this.activeIndoorBuildingId;

    // 1. Process Doors
    const buildingRatios: Record<string, { sum: number; count: number; maxOpen: number }> = {};

    for (const door of this.doors.values()) {
      // Re-evaluate world position using true door panel center if attached to scene graph
      if (door.group.parent) {
        door.group.updateMatrixWorld(true);
        if (door.doorCenterLocal) {
          door.worldPosition.copy(door.doorCenterLocal).applyMatrix4(door.group.matrixWorld);
        } else {
          door.group.getWorldPosition(door.worldPosition);
        }
      }

      const npcHoldRemaining = this.npcDoorHoldTimers.get(door.id) ?? 0;
      const heldByNpc = npcHoldRemaining > 0;
      if (heldByNpc) {
        const nextHold = npcHoldRemaining - dt;
        if (nextHold <= 0) {
          this.npcDoorHoldTimers.delete(door.id);
          if ((manualDoorMode || !isFirstPerson) && !door.manualHoldOpen) {
            door.targetRatio = 0.0;
          }
        } else {
          this.npcDoorHoldTimers.set(door.id, nextHold);
          door.targetRatio = 1.0;
        }
      } else if (isFirstPerson) {
        if (!manualDoorMode) {
          // Vertical distance check (same floor, +/- 2.2m)
          const dY = Math.abs(playerPos.y - door.worldPosition.y);
          const dHorizontal = Math.hypot(playerPos.x - door.worldPosition.x, playerPos.z - door.worldPosition.z);

          if (dY < 2.2) {
            if (dHorizontal <= 2.2) {
              // Auto-open proximity (<= 2.2m, covering all < 1.8m approaches): swing door away from player
              if (door.targetRatio === 0) {
                const doorNormal = new THREE.Vector3(0, 0, 1);
                if (door.group) {
                  const q = new THREE.Quaternion();
                  door.group.getWorldQuaternion(q);
                  doorNormal.applyQuaternion(q).normalize();
                }
                const toPlayerX = playerPos.x - door.worldPosition.x;
                const toPlayerZ = playerPos.z - door.worldPosition.z;
                const dot = toPlayerX * doorNormal.x + toPlayerZ * doorNormal.z;
                const baseDir = dot >= 0 ? -1 : 1;
                door.swingDirection = door.id.endsWith('_Entrance_Right') ? -baseDir : baseDir;
              }
              door.targetRatio = 1.0;
            } else if (door.manualHoldOpen) {
              // Player manually opened this door via [E]/click — hold open until they walk far away (> 8.5m) or close it
              if (dHorizontal > 8.5) {
                door.manualHoldOpen = false;
                door.targetRatio = 0.0;
              } else {
                door.targetRatio = 1.0;
              }
            } else {
              const closeDist = door.closeDistance ?? (door.swingAngle && Math.abs(door.swingAngle) > 1.65 ? 3.2 : 2.8);
              if (dHorizontal > closeDist) {
                door.targetRatio = 0.0;
              }
            }
          } else if (!door.manualHoldOpen) {
            door.targetRatio = 0.0;
          }
        }
      } else {
        door.targetRatio = 0.0;
      }

      // Smooth interpolation (~0.45s for 0 deg -> 88 deg swing: lambda ~7.5)
      const prevRatio = door.currentRatio;
      if (door.targetRatio > 0.001 || door.currentRatio > 0.001) {
        this.onDoorActivate?.(door.id);
      }
      door.currentRatio = THREE.MathUtils.damp(door.currentRatio, door.targetRatio, 7.5, dt);

      // Trigger hinge audio events at threshold
      if (prevRatio < 0.15 && door.currentRatio >= 0.15 && !door.isOpen) {
        door.isOpen = true;
        try { proceduralAudio.playDoorOpen(door.type); } catch { }
      } else if (prevRatio > 0.15 && door.currentRatio <= 0.15 && door.isOpen) {
        door.isOpen = false;
        try { proceduralAudio.playDoorClose(door.type); } catch { }
      }

      // Animate Geometry & sync DoorPivotGroup userData + dynamic collider bypass when open
      const passable = door.currentRatio > 0.35;
      if (door.type === 'swing') {
        const maxSwingRad = door.swingAngle > 0.1 ? door.swingAngle : THREE.MathUtils.degToRad(88);
        const dir = door.swingDirection !== undefined ? door.swingDirection : -1;
        const angle = door.currentRatio * maxSwingRad * dir;
        const targetAngle = door.targetRatio * maxSwingRad * dir;
        door.leftLeafMesh.rotation.y = angle;
        if (door.leftLeafMesh.userData) {
          door.leftLeafMesh.userData.isOpen = door.isOpen;
          door.leftLeafMesh.userData.currentAngle = angle;
          door.leftLeafMesh.userData.targetAngle = targetAngle;
          door.leftLeafMesh.userData.isNoCollision = passable;
        }
        door.leftLeafMesh.traverse((child) => {
          if (child.userData) child.userData.isNoCollision = passable;
        });
      } else if (door.type === 'sliding') {
        const slide = door.currentRatio * door.slideDist;
        door.leftLeafMesh.position.x = -slide;
        if (door.leftLeafMesh.userData) {
          door.leftLeafMesh.userData.isOpen = door.isOpen;
          door.leftLeafMesh.userData.isNoCollision = passable;
        }
        if (door.rightLeafMesh) {
          door.rightLeafMesh.position.x = slide;
          if (door.rightLeafMesh.userData) {
            door.rightLeafMesh.userData.isOpen = door.isOpen;
            door.rightLeafMesh.userData.isNoCollision = passable;
          }
        }
      }

      // Track building door factors (combine mean + dominant open aperture so opening the entrance door immediately changes room acoustics)
      if (!buildingRatios[door.buildingId]) {
        buildingRatios[door.buildingId] = { sum: 0, count: 0, maxOpen: 0 };
      }
      buildingRatios[door.buildingId].sum += door.currentRatio;
      buildingRatios[door.buildingId].count += 1;
      if (door.currentRatio > buildingRatios[door.buildingId].maxOpen) {
        buildingRatios[door.buildingId].maxOpen = door.currentRatio;
      }
    }

    for (const [bId, data] of Object.entries(buildingRatios)) {
      const avg = data.count > 0 ? data.sum / data.count : 0;
      this.buildingDoorFactors.set(bId, Math.max(avg, data.maxOpen * 0.92));
    }

    // 2. Process Room Fixtures (Lighting & Ceiling Fans)
    for (const fix of this.fixtures.values()) {
      if (isFirstPerson) {
        const inX = playerPos.x >= fix.bounds.minX && playerPos.x <= fix.bounds.maxX;
        const inZ = playerPos.z >= fix.bounds.minZ && playerPos.z <= fix.bounds.maxZ;
        const inY = playerPos.y >= fix.bounds.floorY - 0.2 && playerPos.y <= fix.bounds.floorY + fix.bounds.height;
        fix.isOccupied = inX && inZ && inY;
      } else {
        fix.isOccupied = false;
      }

      // Rotate ceiling fan
      if (fix.fanGroup) {
        const targetSpeed = fix.isOccupied ? 6.5 : 0.0;
        fix.fanSpeed = THREE.MathUtils.damp(fix.fanSpeed, targetSpeed, 2.5, dt);
        fix.fanGroup.rotation.y += fix.fanSpeed * dt;
      }

      // Modulate light intensity
      if (fix.lightMesh && fix.lightMesh.material) {
        const mat = fix.lightMesh.material as THREE.MeshBasicMaterial;
        const targetAlpha = fix.isOccupied || effectiveLightOn ? 1.0 : 0.25;
        if (mat.opacity !== undefined) {
          mat.opacity = THREE.MathUtils.damp(mat.opacity, targetAlpha, 4.0, dt);
        }
      }
    }

    // 3. Update bounded max-2 ceiling PointLight pool
    const shouldEnableLights =
      isFirstPerson &&
      effectiveLightOn &&
      (activeBuildingId !== undefined
        ? activeBuildingId === null
          ? false
          : true
        : this.activeIndoorBuildingId === null && isCeilingLightOn === undefined
          ? false
          : true);
    this.updateCeilingLights(playerPos, shouldEnableLights, effectiveBldId);
  }

  /**
   * Finds the nearest seat within interaction radius (default < 2.8m horizontal, < 1.8m vertical)
   */
  public getNearestSeat(playerPos: THREE.Vector3, maxDistance: number = 2.8): InteractiveSeat | null {
    let nearest: InteractiveSeat | null = null;
    let minDist = maxDistance;

    for (const seat of this.seats.values()) {
      const dY = Math.abs(playerPos.y - seat.worldPosition.y);
      if (dY > 1.8) continue;

      const dH = Math.hypot(playerPos.x - seat.worldPosition.x, playerPos.z - seat.worldPosition.z);
      if (dH < minDist) {
        minDist = dH;
        nearest = seat;
      }
    }

    return nearest;
  }

  /**
   * Finds the door currently aimed at by the reticle ray within maxDistance (default 3.0m).
   */
  public findTargetDoor(
    rayOrigin: THREE.Vector3,
    rayDir: THREE.Vector3,
    maxDistance: number = 3.0
  ): { door: InteractiveDoor; distance: number } | null {
    if (this.doors.size === 0) return null;

    const dirNorm = rayDir.clone().normalize();
    const ray = new THREE.Ray(rayOrigin, dirNorm);
    const caster = new THREE.Raycaster(rayOrigin, dirNorm, 0.05, maxDistance);

    let bestDoor: InteractiveDoor | null = null;
    let bestDist = Infinity;

    for (const door of this.doors.values()) {
      if (!door.group) continue;
      let ancestor: THREE.Object3D | null = door.group;
      let visible = true;
      while (ancestor) {
        if (!ancestor.visible) {
          visible = false;
          break;
        }
        ancestor = ancestor.parent;
      }
      if (!visible) continue;

      if (door.group.parent) {
        door.group.updateMatrixWorld(true);
        if (door.doorCenterLocal) {
          door.worldPosition.copy(door.doorCenterLocal).applyMatrix4(door.group.matrixWorld);
        } else {
          door.group.getWorldPosition(door.worldPosition);
        }
      }

      if (Math.abs(door.worldPosition.y - rayOrigin.y) > 2.2) continue;

      const leafTargets: THREE.Object3D[] = [];
      if (door.leftLeafMesh) leafTargets.push(door.leftLeafMesh);
      if (door.rightLeafMesh) leafTargets.push(door.rightLeafMesh);

      if (leafTargets.length > 0) {
        const hits = caster.intersectObjects(leafTargets, true);
        if (hits.length > 0 && hits[0].distance < bestDist) {
          bestDist = hits[0].distance;
          bestDoor = door;
          continue;
        }
      }

      // Analytical doorway corridor fallback (allows closing already-open doors cleanly)
      const toDoor = door.worldPosition.clone().sub(rayOrigin);
      const forwardDist = toDoor.dot(dirNorm);
      if (forwardDist > 0.05 && forwardDist <= maxDistance) {
        const perpDist = ray.distanceToPoint(door.worldPosition);
        const hitRadius = Math.max(0.55, (door.doorWidth || 0.95) * 0.65);
        if (perpDist <= hitRadius && forwardDist < bestDist) {
          bestDist = forwardDist;
          bestDoor = door;
        }
      }
    }

    return bestDoor ? { door: bestDoor, distance: bestDist } : null;
  }

  /**
   * Manually toggles an interactive door open/closed and triggers wood/glass hinge sound.
   * For twin entrance double doors (_Entrance_Left / _Entrance_Right), toggles both leaves together.
   */
  public toggleDoor(doorId: string, playerPos?: THREE.Vector3): boolean {
    const door = this.doors.get(doorId);
    if (!door) return false;

    const willOpen = door.targetRatio < 0.5;
    const applyToggle = (d: InteractiveDoor, oppositeSwing: boolean = false) => {
      this.onDoorActivate?.(d.id);
      this.npcDoorHoldTimers.delete(d.id);
      d.targetRatio = willOpen ? 1.0 : 0.0;
      d.isOpen = willOpen;
      d.manualHoldOpen = willOpen;
      if (willOpen && playerPos && d.group) {
        const doorNormal = new THREE.Vector3(0, 0, 1);
        const q = new THREE.Quaternion();
        d.group.getWorldQuaternion(q);
        doorNormal.applyQuaternion(q).normalize();
        const dot = (playerPos.x - d.worldPosition.x) * doorNormal.x + (playerPos.z - d.worldPosition.z) * doorNormal.z;
        const baseDir = dot >= 0 ? -1 : 1;
        d.swingDirection = oppositeSwing ? -baseDir : baseDir;
      }
      if (d.leftLeafMesh?.userData) {
        const maxRad = d.swingAngle > 0.1 ? d.swingAngle : THREE.MathUtils.degToRad(88);
        const dir = d.swingDirection ?? -1;
        d.leftLeafMesh.userData.isOpen = willOpen;
        d.leftLeafMesh.userData.targetAngle = willOpen ? maxRad * dir : 0;
      }
    };

    applyToggle(door, false);

    // Synchronize twin leaf of double entrance doors
    if (doorId.endsWith('_Entrance_Left')) {
      const twin = this.doors.get(doorId.replace('_Entrance_Left', '_Entrance_Right'));
      if (twin) applyToggle(twin, true);
    } else if (doorId.endsWith('_Entrance_Right')) {
      const twin = this.doors.get(doorId.replace('_Entrance_Right', '_Entrance_Left'));
      if (twin) applyToggle(twin, true);
    }

    try {
      if (willOpen) {
        proceduralAudio.playDoorOpen(door.type);
      } else {
        proceduralAudio.playDoorClose(door.type);
      }
    } catch { }

    return willOpen;
  }

  /**
   * Gets the door open factor for a building (0.0 to 1.0)
   * Used by AcousticAnalyzer and ThermalVentilationAnalyzer
   */
  public getBuildingDoorOpenFactor(buildingId: string): number {
    return this.buildingDoorFactors.get(buildingId) || 0;
  }

  /**
   * Toggles room luminaire emissive state inside a building without allocating dynamic PointLights.
   */
  public toggleBuildingLights(buildingId: string, forceState?: boolean): boolean {
    const current = this.buildingLightStates.get(buildingId) ?? false;
    const next = forceState !== undefined ? forceState : !current;
    this.buildingLightStates.set(buildingId, next);

    for (const fix of this.fixtures.values()) {
      if (fix.buildingId !== buildingId || !fix.lightMesh) continue;
      const mat = fix.lightMesh.material as THREE.MeshStandardMaterial | undefined;
      if (mat && 'emissiveIntensity' in mat) {
        mat.emissive.setHex(next ? 0xffe4b5 : 0x000000);
        mat.emissiveIntensity = next ? 0.9 : 0.0;
        mat.needsUpdate = true;
      }
    }
    return next;
  }

  public isBuildingLightsOn(buildingId: string): boolean {
    return this.buildingLightStates.get(buildingId) ?? false;
  }

  /**
   * Toggles physical cross-ventilation window openness for a building (0.0 closed <-> 1.0 open).
   */
  public toggleBuildingWindows(buildingId: string, forceFactor?: number): number {
    const current = this.buildingWindowOpenFactors.get(buildingId) ?? 0.0;
    const next =
      forceFactor !== undefined
        ? THREE.MathUtils.clamp(forceFactor, 0.0, 1.0)
        : current >= 0.5
          ? 0.0
          : 1.0;
    this.buildingWindowOpenFactors.set(buildingId, next);
    return next;
  }

  public getBuildingWindowOpenFactor(buildingId: string): number {
    return this.buildingWindowOpenFactors.get(buildingId) ?? 0.0;
  }

  /**
   * Combined physical aperture openness factor (doors + windows) in [0.0 .. 1.0].
   */
  public getBuildingVentilationFactor(buildingId: string): number {
    const door = this.buildingDoorFactors.get(buildingId) || 0;
    const win = this.buildingWindowOpenFactors.get(buildingId) || 0;
    return Math.min(1.0, door * 0.6 + win * 0.6);
  }
}
