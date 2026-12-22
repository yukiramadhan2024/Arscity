import { describe, it, expect, beforeEach } from 'vitest';
import * as THREE from 'three';
import { Terrain } from '../src/world/Terrain';
import { RiverManager } from '../src/world/RiverManager';
import { MarineAndSkyEcosystem } from '../src/world/MarineAndSkyEcosystem';
import { RoadGraph } from '../src/roads/RoadGraph';
import {
  RoadGeometryBuilder,
  classifyLongSpanBridgeType,
} from '../src/roads/RoadGeometryBuilder';

describe('Arscity v8.0 Gate 9 — Living Water & Sky Ecosystem for 2000m Scale & Long-Span Bridges', () => {
  let scene: THREE.Scene;

  beforeEach(() => {
    scene = new THREE.Scene();
  });

  it('1. Spawns GPU-instanced wooden boats, tourist ferries, soft wakes & waterfront docks along rivers and 2000m archipelago straits', () => {
    const terrain = new Terrain(scene, 2000, 64);
    terrain.applyGeographicPresetInGame('archipelago', { preserveBuiltAreas: false });

    const riverMgr = new RiverManager(scene, terrain);
    const r0 = riverMgr.addRiverSegment(
      new THREE.Vector3(-220, 0, -40),
      new THREE.Vector3(220, 0, 40),
      'wide_river'
    );
    expect(r0).not.toBeNull();
    const navRoutes = riverMgr.getNavigableWaterRoutes();
    expect(navRoutes.length).toBeGreaterThanOrEqual(1);

    const waterScan = terrain.sampleWaterAndShorelineZones();
    expect(waterScan.hasCoastOrStrait).toBe(true);
    expect(waterScan.shorelinePoints.length).toBeGreaterThan(4);

    const eco = new MarineAndSkyEcosystem(scene);
    const snap = eco.rebuildFromWorld(terrain, riverMgr);

    expect(snap.worldSizeM).toBe(2000);
    expect(snap.boatCount).toBeGreaterThanOrEqual(4);
    expect(snap.woodenBoatCount + snap.touristFerryCount).toBe(snap.boatCount);
    expect(snap.touristFerryCount).toBeGreaterThanOrEqual(1);
    expect(snap.dockCount).toBeGreaterThanOrEqual(2);
    expect(eco.boatHullMesh).toBeInstanceOf(THREE.InstancedMesh);
    expect(eco.boatCabinMesh).toBeInstanceOf(THREE.InstancedMesh);
    expect(eco.boatWakeMesh).toBeInstanceOf(THREE.InstancedMesh);
    expect(eco.docksGroup.getObjectByName('WaterfrontDock_1')).toBeDefined();

    // Advance simulation -> boats move smoothly along routes & wakes update matrices
    const posBefore = eco.vessels[0].position.clone();
    const wakeMatBefore = new THREE.Matrix4();
    const wakeMatAfter = new THREE.Matrix4();
    eco.boatWakeMesh!.getMatrixAt(0, wakeMatBefore);

    for (let i = 0; i < 20; i++) {
      eco.update(0.1);
    }
    eco.boatWakeMesh!.getMatrixAt(0, wakeMatAfter);
    expect(eco.vessels[0].position.distanceTo(posBefore)).toBeGreaterThan(2.5);
    expect(wakeMatAfter.equals(wakeMatBefore)).toBe(false);

    eco.dispose();
    expect(eco.rootGroup.parent).toBeNull();
    riverMgr.dispose();
    terrain.dispose();
  });

  it('2. Simulates GPU-instanced coastal & urban bird flocks with animated wing-flap articulation and coastal shoreline surf foam', () => {
    const terrain = new Terrain(scene, 1200, 48);
    terrain.applyGeographicPresetInGame('coastal_beach', { preserveBuiltAreas: false });

    const eco = new MarineAndSkyEcosystem(scene);
    const snap = eco.rebuildFromWorld(terrain, null);

    expect(snap.birdCount).toBeGreaterThanOrEqual(24);
    expect(snap.coastalBirdCount).toBeGreaterThan(0);
    expect(snap.urbanBirdCount).toBeGreaterThan(0);
    expect(snap.surfFoamStripCount).toBeGreaterThan(4);

    expect(eco.birdBodyMesh).toBeInstanceOf(THREE.InstancedMesh);
    expect(eco.birdLeftWingMesh).toBeInstanceOf(THREE.InstancedMesh);
    expect(eco.birdRightWingMesh).toBeInstanceOf(THREE.InstancedMesh);
    expect(eco.surfFoamMesh).toBeInstanceOf(THREE.InstancedMesh);

    // Track bird motion, wing-flap angular oscillation, and shoreline surf foam surge
    const bird0Start = eco.birds[0].position.clone();
    const wingAngles: number[] = [];
    const surfBefore = new THREE.Matrix4();
    const surfAfter = new THREE.Matrix4();
    eco.surfFoamMesh!.getMatrixAt(0, surfBefore);

    for (let i = 0; i < 25; i++) {
      eco.update(0.08);
      wingAngles.push(eco.birds[0].currentWingAngleRad);
    }
    eco.surfFoamMesh!.getMatrixAt(0, surfAfter);

    const minWing = Math.min(...wingAngles);
    const maxWing = Math.max(...wingAngles);
    expect(maxWing - minWing).toBeGreaterThan(0.25); // Active wing-flap cycle!
    expect(eco.birds[0].position.distanceTo(bird0Start)).toBeGreaterThan(1.5);
    expect(surfAfter.equals(surfBefore)).toBe(false); // Shoreline surf foam animating!

    eco.dispose();
    terrain.dispose();
  });

  it('3. Automatically builds Long-Span Arch Bridges across wide rivers (30-61m) and Cable-Stayed Bridges across island straits (>= 62m) with frozen static matrices', () => {
    expect(classifyLongSpanBridgeType(18)).toBe('standard');
    expect(classifyLongSpanBridgeType(44)).toBe('arch');
    expect(classifyLongSpanBridgeType(95)).toBe('cable_stayed');

    // A. Wide River Arch Bridge (~44m water span)
    const riverTerrain = new Terrain(scene, 400, 64);
    const rPos = riverTerrain.mesh.geometry.attributes.position as THREE.BufferAttribute;
    for (let i = 0; i < rPos.count; i++) {
      const vx = rPos.getX(i);
      const y = Math.abs(vx) < 23 ? -1.4 : 1.0;
      rPos.setY(i, y);
      riverTerrain.unifiedHeightmap[i] = y;
    }
    rPos.needsUpdate = true;

    const graphArch = new RoadGraph();
    const a0 = graphArch.getOrCreateNode(new THREE.Vector3(-75, 1, 0));
    const a1 = graphArch.getOrCreateNode(new THREE.Vector3(75, 1, 0));
    const edgeArch = graphArch.addEdge(a0.id, a1.id, 'arterial')!;

    const archRoadGroup = RoadGeometryBuilder.buildRoadMeshGroup(edgeArch, graphArch, riverTerrain);
    expect(archRoadGroup.userData.longSpanBridgeType).toBe('arch');
    expect(archRoadGroup.userData.maxBridgeSpanM).toBeGreaterThanOrEqual(30);
    expect(archRoadGroup.getObjectByName('ArchRib_Left')).toBeDefined();
    expect(archRoadGroup.getObjectByName('ArchRib_Right')).toBeDefined();
    archRoadGroup.traverse((obj) => {
      if ((obj as THREE.Mesh).isMesh) {
        expect(obj.matrixAutoUpdate).toBe(false);
      }
    });

    // B. Island Strait Cable-Stayed Bridge (~96m open strait crossing)
    const straitTerrain = new Terrain(scene, 600, 64);
    const sPos = straitTerrain.mesh.geometry.attributes.position as THREE.BufferAttribute;
    for (let i = 0; i < sPos.count; i++) {
      const vx = sPos.getX(i);
      const y = Math.abs(vx) < 50 ? -2.2 : 1.4;
      sPos.setY(i, y);
      straitTerrain.unifiedHeightmap[i] = y;
    }
    sPos.needsUpdate = true;

    const graphCable = new RoadGraph();
    const c0 = graphCable.getOrCreateNode(new THREE.Vector3(-120, 1.4, 0));
    const c1 = graphCable.getOrCreateNode(new THREE.Vector3(120, 1.4, 0));
    const edgeCable = graphCable.addEdge(c0.id, c1.id, 'arterial')!;

    const cableRoadGroup = RoadGeometryBuilder.buildRoadMeshGroup(edgeCable, graphCable, straitTerrain);
    expect(cableRoadGroup.userData.longSpanBridgeType).toBe('cable_stayed');
    expect(cableRoadGroup.userData.maxBridgeSpanM).toBeGreaterThanOrEqual(62);
    expect(cableRoadGroup.getObjectByName('CableStayedPylonLeg_0')).toBeDefined();
    expect(cableRoadGroup.getObjectByName('CableStayedPylonLeg_1')).toBeDefined();
    expect(cableRoadGroup.getObjectByName('StayCable_0_0')).toBeDefined();
    cableRoadGroup.traverse((obj) => {
      if ((obj as THREE.Mesh).isMesh) {
        expect(obj.matrixAutoUpdate).toBe(false);
      }
    });

    riverTerrain.dispose();
    straitTerrain.dispose();
  });

  it('4. Keeps coastal/archipelago vessel routes strictly over navigable water (zero land clipping) and aligns diagonal cable-stayed pylons', () => {
    const coastTerrain = new Terrain(scene, 1000, 48);
    coastTerrain.applyGeographicPresetInGame('coastal_beach', { preserveBuiltAreas: false });

    const eco = new MarineAndSkyEcosystem(scene);
    eco.rebuildFromWorld(coastTerrain, null);

    // Step vessels across full cruise duration and verify every sampled vessel stays on water (not dry land)
    for (let step = 0; step < 30; step++) {
      eco.update(0.25);
      for (const v of eco.vessels) {
        const groundY = coastTerrain.getHeightAt(v.position.x, v.position.z);
        expect(groundY).toBeLessThan(-0.35);
      }
    }
    eco.dispose();
    coastTerrain.dispose();

    // Diagonal 45-degree Cable-Stayed Bridge: pylon legs must rotate to align with bridge yaw (non-zero rotation.y)
    const diagTerrain = new Terrain(scene, 600, 64);
    const pos = diagTerrain.mesh.geometry.attributes.position as THREE.BufferAttribute;
    for (let i = 0; i < pos.count; i++) {
      const vx = pos.getX(i);
      const vz = pos.getZ(i);
      // Strait running perpendicular to diagonal road (vx + vz ≈ 0)
      const diagDist = Math.abs(vx + vz) / Math.SQRT2;
      const y = diagDist < 48 ? -2.2 : 1.4;
      pos.setY(i, y);
      diagTerrain.unifiedHeightmap[i] = y;
    }
    pos.needsUpdate = true;

    const gDiag = new RoadGraph();
    const d0 = gDiag.getOrCreateNode(new THREE.Vector3(-90, 1.4, -90));
    const d1 = gDiag.getOrCreateNode(new THREE.Vector3(90, 1.4, 90));
    const edgeDiag = gDiag.addEdge(d0.id, d1.id, 'arterial')!;
    const diagGroup = RoadGeometryBuilder.buildRoadMeshGroup(edgeDiag, gDiag, diagTerrain);
    expect(diagGroup.userData.longSpanBridgeType).toBe('cable_stayed');
    const pylonLeg = diagGroup.getObjectByName('CableStayedPylonLeg_0') as THREE.Mesh;
    expect(pylonLeg).toBeDefined();
    expect(Math.abs(pylonLeg.rotation.y)).toBeGreaterThan(0.2);

    diagTerrain.dispose();
  });
});
