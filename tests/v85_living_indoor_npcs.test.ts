import { describe, it, expect, beforeEach } from 'vitest';
import * as THREE from 'three';
import {
  IndoorNpcSystem,
  classifyIndoorVenueZone,
  isIndoorVenueOpenAtHour,
} from '../src/simulation/IndoorNpcSystem';
import {
  InteriorInteractiveSystem,
  type InteractiveDoor,
} from '../src/buildings/InteriorInteractiveSystem';
import { BuildingManager } from '../src/buildings/BuildingManager';
import { ProceduralPedestrianBuilder } from '../src/simulation/ProceduralPedestrianBuilder';
import type { BuildingInstance } from '../src/buildings/PrefabTypes';

function makeVenue(
  id: string,
  name: string,
  presetKey: string,
  category: 'residential' | 'commercial' | 'public',
  pos: THREE.Vector3
): BuildingInstance {
  return {
    id,
    name,
    presetKey,
    category,
    position: pos.clone(),
    rotationY: 0,
    width: 10,
    length: 12,
    floorCount: 2,
    floorHeight: 3.4,
    roofType: 'hip',
    roofOverhang: 1.0,
    wallMaterial: 'plaster',
    wallColor: '#F8FAFC',
    roofMaterial: 'clay_tile',
  } as BuildingInstance;
}

function makeDoor(id: string, buildingId: string, worldPos: THREE.Vector3): InteractiveDoor {
  const grp = new THREE.Group();
  grp.position.copy(worldPos);
  const leaf = new THREE.Mesh(new THREE.BoxGeometry(0.9, 2.1, 0.08), new THREE.MeshBasicMaterial());
  grp.add(leaf);
  return {
    id,
    type: 'swing',
    buildingId,
    floorIndex: 0,
    group: grp,
    leftLeafMesh: leaf,
    doorCenterLocal: new THREE.Vector3(0, 0, 0),
    worldPosition: worldPos.clone(),
    doorWidth: 0.95,
    doorHeight: 2.1,
    isOpen: false,
    currentRatio: 0,
    targetRatio: 0,
    swingAngle: Math.PI * 0.5,
    slideDist: 0,
  };
}

describe('Arscity v8.5 Gate 4 — Living 1:1 Interiors (GPU-Instanced Indoor NPCs, Doors, Seats & Schedules)', () => {
  beforeEach(() => {
    InteriorInteractiveSystem.getInstance().clearAll();
  });

  it('1. Populates Cafe, Ruko, Office & Pendopo interiors strictly within < 60m and enforces the 45-NPC GPU-instanced cap', () => {
    const scene = new THREE.Scene();
    const interactive = InteriorInteractiveSystem.getInstance();

    const blds = new Map<string, BuildingInstance>();
    // 14 nearby venues within < 60m (more than enough to exceed cap if uncapped)
    for (let i = 0; i < 14; i++) {
      const kind = i % 4;
      const presets = [
        { key: 'kafe_nusantara', name: `Kafe Kopi ${i}`, cat: 'commercial' as const },
        { key: 'ruko_nusantara', name: `Ruko Niaga ${i}`, cat: 'commercial' as const },
        { key: 'kantor_modern', name: `Kantor Kreatif ${i}`, cat: 'commercial' as const },
        { key: 'pendopo_joglo', name: `Pendopo Agung ${i}`, cat: 'public' as const },
      ][kind];
      const pos = new THREE.Vector3((i % 5) * 10 - 20, 0, Math.floor(i / 5) * 14 - 14);
      const b = makeVenue(`venue_${i}`, presets.name, presets.key, presets.cat, pos);
      blds.set(b.id, b);
      interactive.registerSeat({
        id: `seat_${b.id}_0`,
        type: 'chair',
        buildingId: b.id,
        floorIndex: 0,
        worldPosition: new THREE.Vector3(pos.x + 1.2, 0.35, pos.z),
        facingAngle: 0,
        label: 'Kursi Kafe',
      });
    }

    // Far venue at 95m (> 60m) must NOT be populated
    const farCafe = makeVenue('far_cafe', 'Kafe Jauh', 'kafe_nusantara', 'commercial', new THREE.Vector3(95, 0, 0));
    blds.set(farCafe.id, farCafe);

    const npcSys = new IndoorNpcSystem(scene, { buildings: blds } as any, interactive);
    npcSys.syncNearbyBuildings(new THREE.Vector3(0, 1.65, 0), 11.0);

    expect(npcSys.torsoHeadMesh.isInstancedMesh).toBe(true);
    expect(npcSys.agents.length).toBeGreaterThan(10);
    expect(npcSys.agents.length).toBeLessThanOrEqual(IndoorNpcSystem.MAX_ACTIVE_INDOOR_NPCS);
    expect(npcSys.torsoHeadMesh.count).toBe(npcSys.agents.length);
    expect(npcSys.agents.some((a) => a.buildingId === 'far_cafe')).toBe(false);

    // Check venue classification helper
    expect(classifyIndoorVenueZone(blds.get('venue_0')!)).toBe('cafe');
    expect(classifyIndoorVenueZone(blds.get('venue_1')!)).toBe('ruko');
    expect(classifyIndoorVenueZone(blds.get('venue_2')!)).toBe('office');
    expect(classifyIndoorVenueZone(blds.get('venue_3')!)).toBe('pendopo');

    npcSys.dispose();
  });

  it('2. Indoor NPCs walk through InteractiveDoors triggering automatic opening and claim custom player-placed chairs/sofas', () => {
    const scene = new THREE.Scene();
    const interactive = InteriorInteractiveSystem.getInstance();

    const cafe = makeVenue('cafe_1', 'Kafe Nusantara', 'kafe_nusantara', 'commercial', new THREE.Vector3(0, 0, 0));
    const doorPos = new THREE.Vector3(0, 0.35, 6.0);
    const door = makeDoor('door_cafe_1', cafe.id, doorPos);
    scene.add(door.group);
    interactive.registerDoor(door);

    // Register 1 default built-in cafe chair
    interactive.registerSeat({
      id: 'seat_cafe_builtin_1',
      type: 'chair',
      buildingId: cafe.id,
      floorIndex: 0,
      worldPosition: new THREE.Vector3(-1.5, 0.35, 1.0),
      facingAngle: Math.PI * 0.5,
      label: 'Kursi Kafe Bawaan',
    });

    const npcSys = new IndoorNpcSystem(scene, { buildings: new Map([[cafe.id, cafe]]) } as any, interactive);
    npcSys.syncNearbyBuildings(new THREE.Vector3(0, 1.65, 12), 10.0);

    // First occupant starts entering outside doorway -> steps through door & opens InteractiveDoor
    const enteringNpc = npcSys.agents.find((a) => a.activity === 'entering');
    expect(enteringNpc).toBeTruthy();

    for (let step = 0; step < 30; step++) {
      npcSys.update(0.05, new THREE.Vector3(0, 1.65, 12), 10.0);
      interactive.update(0.05, new THREE.Vector3(0, 1.65, 12), false);
    }

    expect(enteringNpc!.hasTriggeredDoor).toBe(true);
    expect(door.currentRatio).toBeGreaterThan(0.35);
    expect(door.isOpen).toBe(true);

    // Now player places a CUSTOM sofa in Furniture Placement mode!
    interactive.registerSeat({
      id: 'seat_player_custom_sofa_99',
      type: 'sofa',
      buildingId: cafe.id,
      floorIndex: 0,
      worldPosition: new THREE.Vector3(2.2, 0.35, -1.5),
      facingAngle: Math.PI,
      label: 'Sofa L Kustom Pemain',
    });

    // Re-sync & simulate walking so an indoor NPC claims and sits on the player-placed sofa!
    npcSys.syncNearbyBuildings(new THREE.Vector3(0, 1.65, 12), 10.0);
    for (let step = 0; step < 120; step++) {
      npcSys.update(0.05, new THREE.Vector3(0, 1.65, 12), 10.0);
    }

    const customSeatClaimer = npcSys.agents.find((a) => a.seatId === 'seat_player_custom_sofa_99');
    expect(customSeatClaimer).toBeTruthy();
    expect(customSeatClaimer!.activity).toBe('seated');
    expect(customSeatClaimer!.position.distanceTo(new THREE.Vector3(2.2, 0.35, -1.5))).toBeLessThan(0.35);

    npcSys.dispose();
  });

  it('3. Follows realistic opening/closing schedules per venue zone (Office closes evening, Cafe stays open until 22:30, closed 02:00 AM)', () => {
    expect(isIndoorVenueOpenAtHour('office', 10.0)).toBe(true);
    expect(isIndoorVenueOpenAtHour('office', 20.0)).toBe(false);
    expect(isIndoorVenueOpenAtHour('cafe', 20.0)).toBe(true);
    expect(isIndoorVenueOpenAtHour('cafe', 2.0)).toBe(false);
    expect(isIndoorVenueOpenAtHour('ruko', 14.0)).toBe(true);
    expect(isIndoorVenueOpenAtHour('pendopo', 7.0)).toBe(true);

    const scene = new THREE.Scene();
    const interactive = InteriorInteractiveSystem.getInstance();
    const office = makeVenue('office_1', 'Kantor Pusat', 'kantor_modern', 'commercial', new THREE.Vector3(0, 0, 0));
    const cafe = makeVenue('cafe_2', 'Kafe Sore', 'kafe_nusantara', 'commercial', new THREE.Vector3(16, 0, 0));

    const blds = new Map<string, BuildingInstance>([
      [office.id, office],
      [cafe.id, cafe],
    ]);

    const npcSys = new IndoorNpcSystem(scene, { buildings: blds } as any, interactive);
    // 10:00 AM: Both Office and Cafe are populated
    npcSys.syncNearbyBuildings(new THREE.Vector3(8, 1.65, 8), 10.0);
    expect(npcSys.agents.some((a) => a.buildingId === office.id)).toBe(true);
    expect(npcSys.agents.some((a) => a.buildingId === cafe.id)).toBe(true);

    // 20:00 PM: Office closes -> Office NPCs transition to 'exiting' and walk out; Cafe remains open!
    npcSys.syncNearbyBuildings(new THREE.Vector3(8, 1.65, 8), 20.0);
    const officeAgents = npcSys.agents.filter((a) => a.buildingId === office.id);
    expect(officeAgents.every((a) => a.activity === 'exiting')).toBe(true);
    expect(npcSys.agents.some((a) => a.buildingId === cafe.id && a.activity !== 'exiting')).toBe(true);

    // Step simulation until office NPCs finish walking out the door
    for (let s = 0; s < 220; s++) {
      npcSys.update(0.05, new THREE.Vector3(8, 1.65, 8), 20.0);
    }
    expect(npcSys.agents.filter((a) => a.buildingId === office.id).length).toBe(0);

    // 02:00 AM: Fresh sync spawns 0 indoor NPCs anywhere
    const nightNpcSys = new IndoorNpcSystem(scene, { buildings: blds } as any, interactive);
    nightNpcSys.syncNearbyBuildings(new THREE.Vector3(8, 1.65, 8), 2.0);
    expect(nightNpcSys.agents.length).toBe(0);

    npcSys.dispose();
    nightNpcSys.dispose();
  });

  it('4. Strictly respects noNpcs / urbanLifeEnabled toggle by hiding rootGroup and zeroing all GPU instanced meshes', () => {
    const scene = new THREE.Scene();
    const interactive = InteriorInteractiveSystem.getInstance();
    const pendopo = makeVenue('pendopo_1', 'Pendopo Agung', 'pendopo_joglo', 'public', new THREE.Vector3(0, 0, 0));
    const npcSys = new IndoorNpcSystem(scene, { buildings: new Map([[pendopo.id, pendopo]]) } as any, interactive);

    npcSys.syncNearbyBuildings(new THREE.Vector3(0, 1.65, 10), 11.0);
    expect(npcSys.getSnapshot().activeCount).toBeGreaterThan(0);
    expect(npcSys.torsoHeadMesh.count).toBeGreaterThan(0);

    npcSys.setEnabled(false);
    expect(npcSys.rootGroup.visible).toBe(false);
    expect(npcSys.torsoHeadMesh.count).toBe(0);
    expect(npcSys.leftArmMesh.count).toBe(0);
    expect(npcSys.leftThighMesh.count).toBe(0);
    expect(npcSys.getSnapshot().activeCount).toBe(0);

    npcSys.setEnabled(true);
    expect(npcSys.rootGroup.visible).toBe(true);
    expect(npcSys.torsoHeadMesh.count).toBeGreaterThan(0);

    npcSys.dispose();
  });

  it('5. Regression: sits on REAL BuildingManager.attachFurniture (floorIndex=1) custom chairs, aligns hip/shoulder kinematics accurately with aTintMask, respects rotated footprints & player seat, and closes NPC-held doors on noNpcs', () => {
    const scene = new THREE.Scene();
    const interactive = InteriorInteractiveSystem.getInstance();
    const bm = new BuildingManager(scene);

    // Build a real rotated rectangular cafe (width=16, length=6, rotY=Math.PI/2)
    const cafe: BuildingInstance = {
      id: 'cafe_real_1',
      name: 'Kafe Rotasi Nusantara',
      presetKey: 'cafe_kopi_rasa',
      category: 'commercial',
      position: new THREE.Vector3(0, 0, 0),
      rotationY: Math.PI * 0.5,
      width: 16,
      length: 6,
      floorCount: 1,
      floorHeight: 3.4,
      roofType: 'hip',
      roofOverhang: 0.8,
      wallMaterial: 'plaster',
      wallColor: '#F8FAFC',
      roofMaterial: 'clay_tile',
    };
    bm.addBuilding(cafe, { skipAnimation: true });

    // Clear built-in seats so we prove NPC claims a REAL player-placed sofa registered with floorIndex: 1!
    for (const sid of Array.from(interactive.seats.keys())) {
      interactive.unregisterSeat(sid);
    }

    bm.attachFurniture(
      cafe.id,
      {
        id: 'player_sofa_f1',
        type: 'sofa_l',
        name: 'Sofa L Kustom',
        position: [0, 0.35, 0],
        rotationY: 0,
        floorIndex: 1,
        isGroupLocalY: true,
      },
      { skipAnimation: true }
    );

    const regSeat = interactive.seats.get('seat_player_sofa_f1');
    expect(regSeat).toBeTruthy();
    expect(regSeat!.floorIndex).toBe(1); // Confirms 1-based ground floor convention

    const npcSys = new IndoorNpcSystem(scene, bm, interactive);
    expect((npcSys.torsoHeadMesh.material as THREE.MeshStandardMaterial).userData.hasPedestrianTintMask).toBe(true);
    npcSys.syncNearbyBuildings(new THREE.Vector3(0, 1.65, 8), 11.0);
    for (let s = 0; s < 140; s++) {
      npcSys.update(0.05, new THREE.Vector3(0, 1.65, 8), 11.0);
    }

    // 1. An indoor NPC MUST have claimed and sat on the real floorIndex=1 player sofa
    const seatedIdx = npcSys.agents.findIndex((a) => a.seatId === 'seat_player_sofa_f1');
    expect(seatedIdx).toBeGreaterThanOrEqual(0);
    expect(npcSys.agents[seatedIdx].activity).toBe('seated');

    // 2. Verify exact hip-center kinematics (torsoHead at cushionY + 0.06*s, arms at hipY + 0.472*s — NOT sunk underground or floating!)
    const mTorso = new THREE.Matrix4();
    const mArm = new THREE.Matrix4();
    const pTorso = new THREE.Vector3();
    const pArm = new THREE.Vector3();
    npcSys.torsoHeadMesh.getMatrixAt(seatedIdx, mTorso);
    npcSys.leftArmMesh.getMatrixAt(seatedIdx, mArm);
    pTorso.setFromMatrixPosition(mTorso);
    pArm.setFromMatrixPosition(mArm);

    const seatedAgent = npcSys.agents[seatedIdx];
    const expectedSeatedHipY = seatedAgent.seatCushionY + 0.06 * seatedAgent.heightScale;
    expect(pTorso.y).toBeCloseTo(expectedSeatedHipY, 2);
    expect(pArm.y).toBeCloseTo(expectedSeatedHipY + 0.472 * seatedAgent.heightScale, 2);

    // 3. Verify standing/conversing NPCs sit strictly inside the 90-deg rotated footprint (|x| <= 3m, |z| <= 8m)
    //    AND their torsoHead hip is at floorY + HIP_HEIGHT_M * scale (not 0.35m sunk underground!)
    const standIdx = npcSys.agents.findIndex((a) => a.activity === 'conversing');
    if (standIdx >= 0) {
      const st = npcSys.agents[standIdx];
      expect(Math.abs(st.position.x)).toBeLessThanOrEqual(3.1);
      expect(Math.abs(st.position.z)).toBeLessThanOrEqual(8.1);
      npcSys.torsoHeadMesh.getMatrixAt(standIdx, mTorso);
      pTorso.setFromMatrixPosition(mTorso);
      expect(pTorso.y).toBeCloseTo(st.floorY + ProceduralPedestrianBuilder.HIP_HEIGHT_M * st.heightScale, 1);
    }

    // 4. Player claiming that seat causes the NPC to yield immediately instead of sitting inside the player
    interactive.playerOccupiedSeatId = 'seat_player_sofa_f1';
    npcSys.syncNearbyBuildings(new THREE.Vector3(0, 1.65, 8), 11.0);
    expect(npcSys.agents.some((a) => a.seatId === 'seat_player_sofa_f1')).toBe(false);

    // 5. Door held by NPC closes cleanly when noNpcs disables IndoorNpcSystem even in manualDoorMode
    const door = makeDoor('door_manual_release', cafe.id, new THREE.Vector3(0, 0.35, 3.0));
    interactive.registerDoor(door);
    interactive.triggerDoorForNpc(door.id, new THREE.Vector3(0, 0.35, 3.5), 2.0);
    expect(door.targetRatio).toBe(1.0);
    npcSys.setEnabled(false);
    expect(door.targetRatio).toBe(0.0);

    npcSys.dispose();
  });
});
