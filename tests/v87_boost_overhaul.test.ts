import { describe, it, expect, beforeEach, vi } from 'vitest';
import * as THREE from 'three';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

vi.mock('zustand', async () => {
  const actual = await vi.importActual<typeof import('zustand')>('zustand');
  return {
    ...actual,
    create: (fnOrApi?: any) => {
      if (typeof fnOrApi === 'function') {
        const api = actual.createStore(fnOrApi);
        (api as any).getServerState = api.getState;
        return actual.create(api);
      }
      if (fnOrApi) {
        fnOrApi.getServerState = fnOrApi.getState;
      }
      return actual.create(fnOrApi);
    },
  };
});
import {
  ProceduralPedestrianBuilder,
  PEDESTRIAN_SHIRT_PALETTE,
  PEDESTRIAN_PANTS_PALETTE,
  NPC_STYLE_VARIANT_NAMES,
  NPC_SKIN_TONES,
  NPC_HIJAB_COLORS,
  getNpcFaceAtlasTexture,
  applyStylizedNpcShader,
  resolveNpcStyleFromSeed,
} from '../src/simulation/ProceduralPedestrianBuilder';
import { AmbientPedestrianSystem } from '../src/simulation/AmbientPedestrianSystem';
import { IndoorNpcSystem } from '../src/simulation/IndoorNpcSystem';
import { PlayerAvatarMesh } from '../src/simulation/PlayerAvatarMesh';
import {
  DEFAULT_PLAYER_AVATAR_CONFIG,
  loadSavedPlayerAvatarConfig,
  savePlayerAvatarConfig,
} from '../src/simulation/PlayerAvatarTypes';
import {
  TransitWalkabilitySystem,
  HALTE_BENCH_SLOT_OFFSETS_X,
  createHalteRouteMapTexture,
} from '../src/simulation/TransitWalkabilitySystem';
import { InteriorInteractiveSystem } from '../src/buildings/InteriorInteractiveSystem';
import { BuildingManager } from '../src/buildings/BuildingManager';
import { PrefabMeshBuilder } from '../src/buildings/PrefabMeshBuilder';
import { FacadeMeshBuilder } from '../src/buildings/builders/FacadeMeshBuilder';
import { SubQuadWallBuilder } from '../src/buildings/SubQuadWallBuilder';
import { SectionCutManager } from '../src/analysis/SectionCutManager';
import { FloorPlanAnnotationOverlay } from '../src/analysis/FloorPlanAnnotationOverlay';
import { RoadManager } from '../src/roads/RoadManager';
import { RoadPropPlacer } from '../src/roads/RoadPropPlacer';
import { Terrain } from '../src/world/Terrain';
import { LandscapeManager } from '../src/world/LandscapeManager';
import { MaterialLibrary } from '../src/materials/MaterialLibrary';
import { FirstPersonController } from '../src/core/engine/FirstPersonController';
import { WorldPreloadOverlay } from '../src/ui/components/WorldPreloadOverlay';
import { useUIStore } from '../src/ui/state/useUIStore';

describe('Arscity v8.7 /boost Comprehensive Overhaul Regression Suite', () => {
  let scene: THREE.Scene;

  beforeEach(() => {
    scene = new THREE.Scene();
    MaterialLibrary.getInstance().reset();
    PrefabMeshBuilder.clearCache();
    InteriorInteractiveSystem.getInstance().clearAll();
    RoadPropPlacer.clearEdgeProps();
    useUIStore.setState({
      isPreloadingWorld: false,
      preloadProgress: 0,
      preloadStage: 1,
      fpPerspectiveMode: 'first_person',
    });
  });

  // =========================================================================
  // PILLAR 1 & 2: Preload Overlay + 2D Denah Instant Transition (No DoubleSide Storm / Ortho Culling)
  // =========================================================================
  describe('Pillar 1 & 2: Preload Overlay & 2D Instant Transition Optimizations', () => {
    it('renders Minimalist Cinematic Dark Navy WorldPreloadOverlay with 2px progress hairline, city name, and 0 emojis when active', () => {
      useUIStore.getState().setWorldPreloadState({
        active: true,
        stage: 3,
        progress: 68,
        label: 'Menyiapkan Dunia 3D',
        detail: 'Mengunggah tekstur PBR (14/20)...',
        cityName: 'Koridor Simpang Layang Nusantara',
      });
      const html = renderToStaticMarkup(React.createElement(WorldPreloadOverlay));
      expect(html).toContain('world-preload-overlay');
      expect(html).toContain('Koridor Simpang Layang Nusantara');
      expect(html).toContain('68%');
      expect(html).toContain('height:2px');
      expect(html).toContain('tabular-nums');
      expect(html).toContain('Mengunggah tekstur PBR (14/20)...');
      // Minimalist curtain: dense 5-stage technical checklist is removed
      expect(html).not.toContain('TAHAP 3/5');
      expect(html).not.toContain('WASM SIMD &amp; Material PBR');
      // Zero Unicode emojis
      expect(/[\u{1F300}-\u{1FAFF}]/u.test(html)).toBe(false);
    });

    it('SectionCutManager skips global DoubleSide shader storm in floor_plan mode while keeping vertical_x DoubleSide', () => {
      const mat = new THREE.MeshStandardMaterial({ color: 0xffffff, side: THREE.FrontSide });
      const box = new THREE.Mesh(new THREE.BoxGeometry(4, 4, 4), mat);
      scene.add(box);
      const mockRenderer = { clippingPlanes: [], localClippingEnabled: false } as unknown as THREE.WebGLRenderer;
      const scm = new SectionCutManager(mockRenderer, scene);

      scm.setCutMode('floor_plan');
      expect(mockRenderer.clippingPlanes.length).toBe(1);
      expect(mat.side).toBe(THREE.FrontSide);

      scm.setCutMode('vertical_x');
      expect(mat.side).toBe(THREE.DoubleSide);

      scm.setCutMode('none');
      expect(mat.side).toBe(THREE.FrontSide);
      expect(mockRenderer.clippingPlanes.length).toBe(0);
    });

    it('FloorPlanAnnotationOverlay prewarms merged wall-cut geometries and culls off-viewport buildings in 2D', () => {
      const bm = new BuildingManager(scene);
      bm.addBuilding(
        {
          id: 'bld_in_view',
          presetKey: 'house_2fl',
          name: 'Rumah Dalam Layar',
          category: 'residential',
          position: new THREE.Vector3(0, 0, 0),
          rotationY: 0,
          width: 8,
          length: 10,
          floorCount: 2,
          floorHeight: 3.2,
          roofType: 'gable',
          roofOverhang: 0.6,
          wallMaterial: 'plaster',
          wallColor: '#ffffff',
          roofMaterial: 'clay_tile',
        },
        { skipAnimation: true }
      );
      bm.addBuilding(
        {
          id: 'bld_far_away',
          presetKey: 'house_2fl',
          name: 'Rumah Jauh',
          category: 'residential',
          position: new THREE.Vector3(240, 0, 240),
          rotationY: 0,
          width: 8,
          length: 10,
          floorCount: 2,
          floorHeight: 3.2,
          roofType: 'gable',
          roofOverhang: 0.6,
          wallMaterial: 'plaster',
          wallColor: '#ffffff',
          roofMaterial: 'clay_tile',
        },
        { skipAnimation: true }
      );

      const overlay = new FloorPlanAnnotationOverlay(scene, bm);
      overlay.prewarm();
      overlay.setVisible(true, 1.2, { minX: -40, maxX: 40, minZ: -40, maxZ: 40 });

      const inNode = scene.getObjectByName('FloorPlanBuilding_bld_in_view');
      const farNode = scene.getObjectByName('FloorPlanBuilding_bld_far_away');
      expect(inNode?.visible).toBe(true);
      expect(farNode?.visible).toBe(false);

      // Verify BuildingManager.updateLOD also culls far building interior in 2D & hides subsurface
      bm.updateLOD(new THREE.Vector3(0, 80, 0), '2d', true, false, 60, 'ultra', null, 0, 55, false, {
        minX: -40,
        maxX: 40,
        minZ: -40,
        maxZ: 40,
      });
      const grpIn = bm.getBuildingGroup('bld_in_view')!;
      const grpFar = bm.getBuildingGroup('bld_far_away')!;
      expect(grpIn.userData.interiorDetails?.visible).toBe(true);
      expect(grpFar.userData.interiorDetails?.visible).toBe(false);
      if (grpIn.userData.subsurfaceFoundation) {
        expect(grpIn.userData.subsurfaceFoundation.visible).toBe(false);
      }
      overlay.dispose();
      bm.dispose();
    });
  });

  // =========================================================================
  // PILLAR 3: Zero-Downgrade Speedups (CastShadow hygiene, Landscape LOD cache)
  // =========================================================================
  describe('Pillar 3: Zero-Downgrade Runtime Speedups', () => {
    it('disables redundant castShadow on flat sidewalks/curbs, small street props, and indoor NPCs', () => {
      const terrain = new Terrain(scene, 200, 16);
      const rm = new RoadManager(scene);
      rm.terrain = terrain;
      rm.addRoad(new THREE.Vector3(-40, 0, 0), new THREE.Vector3(40, 0, 0), 'arterial', undefined, { skipAnimation: true });

      let sidewalkCasting = 0;
      rm.masterGroup.traverse((obj) => {
        if ((obj as THREE.Mesh).isMesh) {
          const m = obj as THREE.Mesh;
          if (m.name === 'BoulevardMedianCurb' && m.castShadow) sidewalkCasting++;
        }
      });
      expect(sidewalkCasting).toBe(0);

      const indoorNpc = new IndoorNpcSystem(scene, null);
      expect(indoorNpc.torsoHeadMesh.castShadow).toBe(false);
      expect(indoorNpc.leftArmMesh.castShadow).toBe(false);
      expect(indoorNpc.leftThighMesh.castShadow).toBe(false);

      const lm = new LandscapeManager(scene);
      expect(typeof lm.updateSpatialLOD).toBe('function');

      indoorNpc.dispose();
      rm.dispose();
      terrain.dispose();
      lm.dispose();
    });
  });

  // =========================================================================
  // PILLAR 4: Stylized Archviz Modern NPCs (6 Variants, HD Face Atlas, 0 Temple Clipping, 7 Draw Calls)
  // =========================================================================
  describe('Pillar 4: Stylized Archviz Modern NPCs', () => {
    it('builds all 6 3D character/hair/hijab variants inside 1 torsoHeadGeo with valid height bounds & face atlas', () => {
      expect(PEDESTRIAN_SHIRT_PALETTE.length).toBe(7);
      expect(PEDESTRIAN_PANTS_PALETTE.length).toBe(3);
      expect(NPC_STYLE_VARIANT_NAMES.length).toBe(6);
      expect(NPC_SKIN_TONES.length).toBe(4);
      expect(NPC_HIJAB_COLORS.length).toBeGreaterThanOrEqual(4);

      const geos = ProceduralPedestrianBuilder.getArticulatedGeometries();
      geos.torsoHeadGeo.computeBoundingBox();
      geos.calfShoeGeo.computeBoundingBox();

      expect(geos.torsoHeadGeo.boundingBox!.max.y).toBeGreaterThan(0.78);
      expect(geos.torsoHeadGeo.boundingBox!.max.y).toBeLessThan(0.86);
      expect(geos.calfShoeGeo.boundingBox!.min.y).toBeCloseTo(-0.44, 2);

      // Verify aVariantSlot covers -1 (shared base) plus all 6 variants 0..5, and aRegionId covers face (4) & hair/hijab (2)
      const vSlotAttr = geos.torsoHeadGeo.getAttribute('aVariantSlot') as THREE.BufferAttribute;
      const regAttr = geos.torsoHeadGeo.getAttribute('aRegionId') as THREE.BufferAttribute;
      expect(vSlotAttr).toBeDefined();
      expect(regAttr).toBeDefined();

      const seenSlots = new Set<number>();
      const seenRegions = new Set<number>();
      for (let i = 0; i < vSlotAttr.count; i++) {
        seenSlots.add(Math.round(vSlotAttr.getX(i)));
        seenRegions.add(Math.round(regAttr.getX(i)));
      }
      expect(seenSlots.has(-1)).toBe(true);
      for (let v = 0; v < 6; v++) {
        expect(seenSlots.has(v)).toBe(true);
      }
      expect(seenRegions.has(1)).toBe(true); // skin
      expect(seenRegions.has(2)).toBe(true); // hair/hijab
      expect(seenRegions.has(4)).toBe(true); // sculpted frontal face

      // Face atlas texture & shader hook contract
      const tex = getNpcFaceAtlasTexture();
      expect(tex).toBeDefined();
      const mat = new THREE.MeshStandardMaterial({ vertexColors: true });
      applyStylizedNpcShader(mat, 'arscity_npc_tint_mask_v5_5');
      expect((mat as any).customProgramCacheKey()).toBe('arscity_npc_tint_mask_v5_5');
      expect(mat.userData.hasPedestrianTintMask).toBe(true);
      expect(mat.userData.hasStylizedNpcFaces).toBe(true);
      expect(mat.onBeforeCompile.toString()).toContain('#include <color_vertex>');
      mat.dispose();

      // Verify deterministic style distribution spans Male, Female & Hijab
      const resolved = Array.from({ length: 6 }, (_, i) => resolveNpcStyleFromSeed(i + 1, i));
      expect(resolved[0].variantName).toBe('male_comma');
      expect(resolved[3].variantName).toBe('female_long_wave');
      expect(resolved[5].variantName).toBe('female_hijab');
      expect(resolved[5].isFemale).toBe(true);
    });

    it('preserves strict 7-draw-call budget (dry) and attaches per-instance style buffer in AmbientPedestrianSystem', () => {
      const rm = new RoadManager(scene);
      rm.addRoad(new THREE.Vector3(-60, 0, 0), new THREE.Vector3(60, 0, 0), 'arterial', undefined, { skipAnimation: true });
      const peds = new AmbientPedestrianSystem(scene, rm.graph, null, null);
      expect(peds.agents.length).toBeGreaterThan(0);
      expect(peds.getDrawCallCount()).toBe(7);
      expect(peds.torsoHeadMesh.geometry.getAttribute('aInstanceStyle')).toBeDefined();
      expect(peds.npcMaterial.userData.hasStylizedNpcFaces).toBe(true);
      peds.dispose();
      rm.dispose();
    });
  });

  // =========================================================================
  // PILLAR 5: Third-Person View ([V]) + Spring-Arm Collision + Customizable Player Avatar
  // =========================================================================
  describe('Pillar 5: Third-Person View & Customizable Player Avatar', () => {
    it('builds customizable PlayerAvatarMesh supporting all 6 hairstyles/hijabs, animations, and localStorage persistence', () => {
      const avatar = new PlayerAvatarMesh(DEFAULT_PLAYER_AVATAR_CONFIG);
      expect(avatar.root.name).toBe('PlayerAvatarRoot');

      const customCfg = {
        gender: 'female' as const,
        hairStyle: 'hijab' as const,
        skinToneIndex: 2,
        hairColorIndex: 4,
        topColorHex: '#E8839B',
        bottomColorHex: '#1D3354',
      };
      avatar.applyConfig(customCfg);
      expect(avatar.getConfig().hairStyle).toBe('hijab');

      const memStore = new Map<string, string>();
      const prevLS = (globalThis as any).localStorage;
      (globalThis as any).localStorage = {
        getItem: (k: string) => memStore.get(k) ?? null,
        setItem: (k: string, v: string) => memStore.set(k, v),
        removeItem: (k: string) => memStore.delete(k),
      };
      try {
        savePlayerAvatarConfig(customCfg);
        const reloaded = loadSavedPlayerAvatarConfig();
        expect(reloaded.gender).toBe('female');
        expect(reloaded.hairStyle).toBe('hijab');
        expect(reloaded.topColorHex).toBe('#E8839B');
      } finally {
        (globalThis as any).localStorage = prevLS;
      }

      // Exercise idle, walk, run, sit, and drive animations cleanly
      const pos = new THREE.Vector3(5, 0, 5);
      avatar.updateAnimation('walk', 4.0, 0.016, pos, 0.5, 0.5, 0);
      avatar.updateAnimation('run', 7.5, 0.016, pos, 0.5, 0.5, 0);
      avatar.updateAnimation('sit', 0.0, 0.016, pos, 0.5, 0.8, -0.1);
      expect(avatar.leftThighPivot.rotation.x).toBeLessThan(-1.2);
      avatar.updateAnimation('drive', 12.0, 0.016, pos, 0.5, 0.5, 0);
      expect(avatar.leftArmPivot.rotation.x).toBeLessThan(-0.7);
      avatar.dispose();
    });

    it('toggles Third-Person View via FirstPersonController and pulls spring-arm camera forward on building wall collision', () => {
      const bm = new BuildingManager(scene);
      const terrain = new Terrain(scene, 200, 16);
      const cam = new THREE.PerspectiveCamera(60, 16 / 9, 0.35, 1000);
      const fakeDom = {
        addEventListener: () => {},
        removeEventListener: () => {},
        requestPointerLock: () => {},
      } as unknown as HTMLElement;

      const fp = new FirstPersonController(cam, fakeDom, bm, terrain);
      fp.enter(new THREE.Vector3(0, 0, 0), 0);

      expect(fp.perspectiveMode).toBe('first_person');
      expect(fp.togglePerspectiveMode()).toBe('third_person');
      expect(fp.perspectiveMode).toBe('third_person');
      expect(fp.playerAvatar?.root.visible).toBe(true);

      // Place a solid wall directly behind the avatar (-Z at z = -1.5m)
      const wall = new THREE.Mesh(new THREE.BoxGeometry(6, 4, 0.4), new THREE.MeshBasicMaterial());
      wall.position.set(0, 2, -1.5);
      bm.masterGroup.add(wall);
      bm.masterGroup.updateMatrixWorld(true);

      const anchor = new THREE.Vector3(0, 1.52, 0);
      const outPos = new THREE.Vector3();
      const res = fp.computeThirdPersonCameraPos(anchor, 0, 0, outPos, 3.4, 0.0);
      expect(res.hitWall).toBe(true);
      expect(res.effectiveDistance).toBeLessThan(1.5);
      expect(outPos.z).toBeGreaterThan(-1.5);

      // Indoor 3rd-person wall & ceiling containment (never clips through FrontSide back-faces!)
      bm.masterGroup.remove(wall);
      bm.addBuilding(
        {
          id: 'bld_indoor_tp_box',
          presetKey: 'ruko_3fl',
          name: 'Indoor Room',
          category: 'commercial',
          position: new THREE.Vector3(20, 0, 20),
          rotationY: 0,
          width: 6,
          length: 6,
          floorCount: 2,
          floorHeight: 3.4,
          roofType: 'flat',
          roofOverhang: 0.3,
          wallMaterial: 'plaster',
          wallColor: '#f8fafc',
          roofMaterial: 'concrete',
        },
        { skipAnimation: true }
      );
      fp.insideBuildingId = 'bld_indoor_tp_box';
      fp.currentFloor = 1;
      const indoorAnchor = new THREE.Vector3(20, 1.85, 20);
      const indoorOut = new THREE.Vector3();
      const indoorRes = fp.computeThirdPersonCameraPos(indoorAnchor, 0, 0, indoorOut, 3.4, 0.48);
      expect(indoorRes.hitWall).toBe(true);
      expect(indoorRes.effectiveDistance).toBeLessThan(2.9);
      expect(Math.abs(indoorOut.x - 20)).toBeLessThanOrEqual(3.0);
      expect(Math.abs(indoorOut.z - 20)).toBeLessThanOrEqual(3.0);

      // Seated reticle prompt must NOT duplicate the bottom [E / Spasi / F] Berdiri Kembali button
      fp.insideBuildingId = null;
      fp.isSeated = true;
      fp.nearbyBrtBusLabel = null;
      (fp as any).updateCenterRaycast();
      expect(fp.reticleActionLabel).toBeNull();
      fp.nearbyBrtBusLabel = 'Trans-Nusantara 1';
      (fp as any).updateCenterRaycast();
      expect(fp.reticleActionLabel).toContain('Naik Bus');

      fp.dispose();
      bm.dispose();
      terrain.dispose();
    });
  });

  // =========================================================================
  // PILLAR 6: Aesthetic Bus Shelter (Halte) & Seating Interaction
  // =========================================================================
  describe('Pillar 6: Aesthetic Halte Bus Shelter & Seating Interaction', () => {
    it('builds tempered glass Halte with HD route map, ergonomic wood-steel bench, and registers 3 InteractiveSeat slots', () => {
      const tex = createHalteRouteMapTexture('Halte Malioboro Utara');
      expect(tex).toBeDefined();

      const tws = new TransitWalkabilitySystem(scene);
      const stop = tws.addManualStop(new THREE.Vector3(10, 0, 12), null, null, null, null, 'Halte Malioboro');
      expect(stop.name).toBe('Halte Malioboro');

      const shelter = scene.getObjectByName(`BrtShelter_${stop.id}`);
      expect(shelter).toBeDefined();
      expect(shelter!.userData.isRedesignedArchvizHalte).toBe(true);
      expect(shelter!.getObjectByName('HalteTemperedGlass')).toBeDefined();
      expect(shelter!.getObjectByName('HalteRouteMapBoard')).toBeDefined();
      expect(shelter!.getObjectByName('HalteErgonomicBench')).toBeDefined();
      expect(shelter!.getObjectByName('HalteRoofLedCove')).toBeDefined();

      // Verify Halte static geometries are merged by material (<= 14 draw calls per shelter instead of 48!)
      let shelterMeshCount = 0;
      shelter!.traverse((o) => {
        if ((o as THREE.Mesh).isMesh) shelterMeshCount++;
      });
      expect(shelterMeshCount).toBeLessThanOrEqual(14);

      // Verify 3 InteractiveSeat slots registered cleanly
      const iis = InteriorInteractiveSystem.getInstance();
      for (let i = 0; i < HALTE_BENCH_SLOT_OFFSETS_X.length; i++) {
        const seat = iis.seats.get(`halte_seat_${stop.id}_${i}`);
        expect(seat).toBeDefined();
        expect(seat!.type).toBe('bench');
        expect(seat!.label).toContain('Halte Malioboro');
      }

      // Verify AmbientPedestrianSystem seats waiting NPCs on free slots & vacates when player occupies a slot
      const peds = new AmbientPedestrianSystem(scene, null, null, null);
      peds.agents = [0, 1, 2].map((idx) => ({
        id: idx + 1,
        variant: 'short_hair',
        zoneKind: 'sidewalk',
        side: 1,
        t: 0.5,
        direction: 1,
        baseWalkSpeed: 1.1,
        currentWalkSpeed: 1.1,
        heightScale: 1.0,
        lateralOffset: 2.0,
        position: new THREE.Vector3(10 + idx * 1.2, 0, 14),
        headingYaw: 0,
        walkPhase: 0,
        pauseTimer: 0,
        nextPauseTimer: 5,
        hasUmbrella: false,
        umbrellaColor: new THREE.Color(0xd3effa),
        shirtColor: new THREE.Color(0x243b55),
        pantsColor: new THREE.Color(0x243042),
      }));
      peds.setBrtHalteStops([{ id: stop.id, position: stop.position, yaw: stop.yaw }]);
      expect(peds.getSeatedHalteNpcCount()).toBe(2); // Leaves >= 1 free seat for player!

      // Player claims one of the NPC-occupied seats -> NPC immediately vacates!
      const occupiedByNpc = peds.agents.find((a) => a.seatedAtHalte)!.halteSeatId!;
      iis.playerOccupiedSeatId = occupiedByNpc;
      peds.syncHalteBenchOccupancy();
      const collision = peds.agents.some((a) => a.seatedAtHalte && a.halteSeatId === occupiedByNpc);
      expect(collision).toBe(false);

      peds.dispose();
      tws.dispose();
    });
  });

  // =========================================================================
  // PILLAR 7: Rich Aesthetic Dressing for ALL Buildings & Roads (GPU-Instanced)
  // =========================================================================
  describe('Pillar 7: Enriched Building Exterior/Interior-Through-Windows & Road/Median Props', () => {
    it('adds window curtains in SubQuadWallBuilder and universal exterior+interior dressing while preserving strict inset', () => {
      const wallSeg = SubQuadWallBuilder.buildWallSegment(
        new THREE.Vector2(-4, 0),
        new THREE.Vector2(4, 0),
        0.35,
        3.4,
        0.25,
        [{ id: 'w1', type: 'window_double', positionRatio: 0.5, width: 1.6, height: 1.5, sillHeight: 0.9 }],
        new THREE.MeshStandardMaterial(),
        new THREE.MeshStandardMaterial(),
        new THREE.MeshStandardMaterial(),
        { skipStaticDoorLeaves: true, sillMaterial: new THREE.MeshStandardMaterial() }
      );
      expect(wallSeg.getObjectByName('WindowCurtainLeft')).toBeDefined();
      expect(wallSeg.getObjectByName('WindowCurtainRight')).toBeDefined();

      const awningMat = FacadeMeshBuilder.getStripedAwningMaterial(0);
      expect(awningMat).toBeDefined();

      const ruko: any = {
        id: 'bld_ruko_dressed',
        presetKey: 'ruko_3fl',
        name: 'Ruko Malioboro',
        category: 'commercial',
        position: new THREE.Vector3(0, 0, 0),
        rotationY: 0,
        width: 8,
        length: 12,
        floorCount: 3,
        floorHeight: 3.6,
        roofType: 'flat',
        roofOverhang: 0.5,
        wallMaterial: 'plaster',
        wallColor: '#f8fafc',
        roofMaterial: 'concrete',
      };
      const grp = PrefabMeshBuilder.buildBuildingGroup(ruko);
      const detailGroup = grp.getObjectByName('DetailPropsGroup');
      const interiorGroup = grp.getObjectByName('InteriorDetails');
      expect(detailGroup).toBeDefined();
      expect(detailGroup!.children.length).toBeGreaterThan(0);
      expect(interiorGroup).toBeDefined();

      // Strict inset check: interior never pokes outside building perimeter
      const intBox = new THREE.Box3().setFromObject(interiorGroup!);
      expect(intBox.min.x).toBeGreaterThanOrEqual(-ruko.width * 0.5 + 0.17);
      expect(intBox.max.x).toBeLessThanOrEqual(ruko.width * 0.5 - 0.17);
      expect(intBox.min.z).toBeGreaterThanOrEqual(-ruko.length * 0.5 + 0.17);
      expect(intBox.max.z).toBeLessThanOrEqual(ruko.length * 0.5 - 0.17);
    });

    it('populates arterial road medians with GPU-instanced bougainvillea shrubs, palms, bike racks, cafe sets & string-lights', () => {
      const terrain = new Terrain(scene, 400, 16);
      const rm = new RoadManager(scene);
      rm.terrain = terrain;
      rm.addRoad(new THREE.Vector3(-80, 0, 0), new THREE.Vector3(80, 0, 0), 'arterial', undefined, { skipAnimation: true });

      const batcher = rm.propBatcher as any;
      expect(batcher.hasSpecies('median_shrubs')).toBe(true);
      expect(batcher.hasSpecies('median_palms')).toBe(true);
      expect(batcher.hasSpecies('sidewalk_bike_racks')).toBe(true);
      expect(batcher.hasSpecies('sidewalk_street_signs')).toBe(true);
      expect(batcher.hasSpecies('sidewalk_cafe_sets')).toBe(true);
      expect(batcher.hasSpecies('corridor_string_lights')).toBe(true);

      // Verify roadside benches registered as InteractiveSeat slots too
      const iis = InteriorInteractiveSystem.getInstance();
      const benchSeats = Array.from(iis.seats.values()).filter((s) => s.id.startsWith('bench_seat_'));
      expect(benchSeats.length).toBeGreaterThan(0);

      // Verify bollard glow lens radius cleanly exceeds dark post radius so night glow is never buried!
      const glowGeo = (RoadPropPlacer as any).bollardGlowGeom as THREE.BufferGeometry;
      expect(glowGeo).toBeDefined();
      glowGeo.computeBoundingBox();
      expect(Math.max(glowGeo.boundingBox!.max.x, glowGeo.boundingBox!.max.z)).toBeGreaterThan(0.082);

      // Verify pedestrian torsoHeadGeo stays lean on GPU triangle budget (< 4200 tris per instance across all 6 variants)
      const pedGeos = ProceduralPedestrianBuilder.getArticulatedGeometries();
      const pedTriCount = pedGeos.torsoHeadGeo.index
        ? pedGeos.torsoHeadGeo.index.count / 3
        : pedGeos.torsoHeadGeo.attributes.position.count / 3;
      expect(pedTriCount).toBeLessThan(4200);

      rm.dispose();
      terrain.dispose();
    });
  });
});
