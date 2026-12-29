import { describe, it, expect, vi, afterEach } from 'vitest';
import * as THREE from 'three';
import fs from 'node:fs';
import path from 'node:path';

import { Engine } from '../src/core/engine/Engine';
import {
  FirstPersonController,
  computeRotatedFurnitureHalfExtents,
} from '../src/core/engine/FirstPersonController';
import { IdleShaderWarmupScheduler } from '../src/core/engine/IdleShaderWarmupScheduler';
import {
  auditSceneGpuResources,
  clearCurrentWorldResources,
  isProtectedLibraryOrSharedTexture,
  sweepOrphanChildrenResources,
} from '../src/core/engine/EngineDisposalHelper';
import { evaluateBuildingFrustumVisibilityImpl } from '../src/core/engine/EngineFrameLoopHelper';
import {
  enterGameplayFromTitleBackdropImpl,
  loadMapImpl,
} from '../src/core/engine/EngineSceneLifecycle';
import { set2DPlanModeImpl } from '../src/core/engine/EngineInputAndLensHelper';
import { BuildingManager } from '../src/buildings/BuildingManager';
import { RoadManager } from '../src/roads/RoadManager';
import { LotManager } from '../src/zones/LotManager';
import { LandscapeManager } from '../src/world/LandscapeManager';
import { RiverManager } from '../src/world/RiverManager';
import { Terrain } from '../src/world/Terrain';
import { FloorPlanAnnotationOverlay } from '../src/analysis/FloorPlanAnnotationOverlay';
import { RunoffOverlay } from '../src/analysis/RunoffOverlay';
import { CityScoreOverlay } from '../src/analysis/CityScoreOverlay';
import { InteriorInteractiveSystem } from '../src/buildings/InteriorInteractiveSystem';
import { CommandManager } from '../src/core/commands/CommandManager';
import { DrivableVehiclePhysics } from '../src/simulation/DrivableVehicleController';
import { WasmCoreBridge } from '../src/wasm/WasmCoreBridge';

const ROOT = path.resolve(__dirname, '..');

function buildSyntheticSceneWithHiddenInteriors(uniqueMatCount: number, copiesPerMat: number): {
  scene: THREE.Scene;
  hiddenMeshes: THREE.Mesh[];
  materials: THREE.Material[];
  geometries: THREE.BufferGeometry[];
} {
  const scene = new THREE.Scene();
  const hiddenMeshes: THREE.Mesh[] = [];
  const materials: THREE.Material[] = [];
  const geometries: THREE.BufferGeometry[] = [];
  const sharedGeo = new THREE.BoxGeometry(1, 1, 1);
  geometries.push(sharedGeo);

  for (let m = 0; m < uniqueMatCount; m++) {
    const mat = new THREE.MeshStandardMaterial({ color: 0x224466 + m * 17 });
    materials.push(mat);
    for (let c = 0; c < copiesPerMat; c++) {
      const mesh = new THREE.Mesh(sharedGeo, mat);
      mesh.name = `ProbeMesh_${m}_${c}`;
      if (m % 2 === 1) {
        // Simulate hidden interior/furniture meshes during Title Screen attract-orbit
        mesh.visible = false;
        hiddenMeshes.push(mesh);
      }
      scene.add(mesh);
    }
  }

  return { scene, hiddenMeshes, materials, geometries };
}

describe('Arscity v14.0 Gate 3B — Progressive Idle 2D Warmup, Leak-Free Disposal & Facade Modularization', () => {
  afterEach(() => {
    InteriorInteractiveSystem.getInstance().clearAll();
  });

  describe('1. Progressive Idle 2D Shader Pre-Warmup (<= 4ms budget & immediate cancellation)', () => {
    it('deduplicates materials, budgets every idle slice <= 4.0ms, preserves visibility/clipping state, and marks completion', () => {
      const { scene, hiddenMeshes, materials, geometries } = buildSyntheticSceneWithHiddenInteriors(12, 5);
      const orthoCam = new THREE.OrthographicCamera(-50, 50, 50, -50, 0.1, 1000);
      const slicePlane = new THREE.Plane(new THREE.Vector3(0, -1, 0), 2.2);

      // Synthetic high-res clock where each shader compile takes 1.1ms
      let virtualClockMs = 100.0;
      const compiledOrder: string[] = [];
      const seenClippingActiveDuringCompile: boolean[] = [];

      const mockRenderer = {
        clippingPlanes: [] as THREE.Plane[],
        localClippingEnabled: true,
        shadowMap: { needsUpdate: true },
        getContext: () => ({}),
        compile: (obj: THREE.Object3D) => {
          compiledOrder.push(obj.name);
          seenClippingActiveDuringCompile.push(
            mockRenderer.clippingPlanes.length === 1 && mockRenderer.clippingPlanes[0] === slicePlane
          );
          expect(obj.visible).toBe(true);
          expect(mockRenderer.shadowMap.needsUpdate).toBe(false);
          virtualClockMs += 1.1;
        },
      } as unknown as THREE.WebGLRenderer;

      let completedFlag = false;
      const scheduler = new IdleShaderWarmupScheduler();
      scheduler.schedule({
        scene,
        orthoCamera: orthoCam,
        renderer: mockRenderer,
        slicePlane,
        now: () => virtualClockMs,
        onComplete: () => {
          completedFlag = true;
        },
      });

      expect(scheduler.isActive).toBe(true);

      // Step attract-orbit idle slices until completed
      let guard = 0;
      while (scheduler.isActive && guard < 40) {
        scheduler.stepSlice(4.0);
        // After EVERY single slice, visible state & clipping planes MUST be restored (0 visual flicker!)
        expect(mockRenderer.clippingPlanes).toEqual([]);
        expect(mockRenderer.shadowMap.needsUpdate).toBe(true);
        for (const hm of hiddenMeshes) {
          expect(hm.visible).toBe(false);
        }
        guard++;
      }

      const tel = scheduler.getTelemetry();
      expect(completedFlag).toBe(true);
      expect(scheduler.isCompleted).toBe(true);
      expect(scheduler.isActive).toBe(false);
      // 12 unique materials across 60 meshes -> deduplicated to exactly 12 shader compiles
      expect(tel.discoveredProbes).toBe(12);
      expect(tel.compiledProbes).toBe(12);
      expect(compiledOrder.length).toBe(12);
      expect(seenClippingActiveDuringCompile.every(Boolean)).toBe(true);
      // Strictly spread across multiple <= 4.0ms slices (never one blocking stall)
      expect(tel.slicesRun).toBeGreaterThanOrEqual(4);
      expect(tel.maxSliceMs).toBeLessThanOrEqual(4.0);
      expect(tel.progress).toBe(1);

      geometries.forEach((g) => g.dispose());
      materials.forEach((m) => m.dispose());
    });

    it('immediately yields and cancels with 0 further work when user clicks Lanjutkan, opens 2D Denah, or loads another map', async () => {
      const { scene, materials, geometries } = buildSyntheticSceneWithHiddenInteriors(20, 2);
      const orthoCam = new THREE.OrthographicCamera(-50, 50, 50, -50, 0.1, 1000);
      const slicePlane = new THREE.Plane(new THREE.Vector3(0, -1, 0), 2.2);

      // Case A: Cancel via enterGameplayFromTitleBackdrop ("Lanjutkan")
      let clockA = 0;
      let compilesA = 0;
      let completedA = false;
      const schedulerA = new IdleShaderWarmupScheduler();
      schedulerA.schedule({
        scene,
        orthoCamera: orthoCam,
        renderer: null,
        slicePlane,
        now: () => clockA,
        compileProbe: () => {
          compilesA++;
          clockA += 1.5;
        },
        onComplete: () => {
          completedA = true;
        },
      });

      // Run 1 partial slice (should compile only 2 probes within 4ms budget, leaving 18 pending)
      expect(schedulerA.stepSlice(4.0)).toBe(true);
      expect(compilesA).toBeGreaterThanOrEqual(1);
      expect(compilesA).toBeLessThan(20);

      const mockEngineA = {
        _worldLoadGeneration: 0,
        idle2DWarmupScheduler: schedulerA,
        cancelIdle2DShaderWarmup: (reason?: string) => schedulerA.cancel(reason),
        gridSystem: { setVisible: vi.fn() },
        lotManager: { updateVisibility: vi.fn() },
        setActiveTool: vi.fn(),
        clearSelection: vi.fn(),
        titleBackdropMapType: 'simpang_layang',
        cameraController: {
          target: new THREE.Vector3(),
          transitionFromTitleToGameplay: vi.fn(),
        },
        lightingSystem: { markShadowsDirty: vi.fn() },
      } as unknown as Engine;

      enterGameplayFromTitleBackdropImpl(mockEngineA);
      expect(schedulerA.isCancelled).toBe(true);
      expect(schedulerA.isActive).toBe(false);
      expect(schedulerA.getTelemetry().cancelReason).toBe('enter_gameplay');
      const countAtCancel = compilesA;
      // Further step calls must be strict 0-work no-ops
      expect(schedulerA.stepSlice(4.0)).toBe(false);
      expect(compilesA).toBe(countAtCancel);
      expect(completedA).toBe(false);

      // Case B: Cancel via set2DPlanMode(true)
      const schedulerB = new IdleShaderWarmupScheduler();
      schedulerB.schedule({
        scene,
        orthoCamera: orthoCam,
        renderer: null,
        slicePlane,
        compileProbe: () => {},
      });
      const mockEngineB = {
        is2DPlanMode: false,
        active2DFloorIndex: 0,
        last2DSwitchMs: 0,
        slicePlane: new THREE.Plane(new THREE.Vector3(0, -1, 0), 2.2),
        cancelIdle2DShaderWarmup: (reason?: string) => schedulerB.cancel(reason),
        compute2DSliceHeight: () => 2.2,
        compute2DViewportBounds: () => null,
        cameraController: { setOrthographicMode: vi.fn(), activeCamera: orthoCam },
        raycastManager: { setCamera: vi.fn() },
        sectionCutManager: {
          setCamera: vi.fn(),
          setCutHeight: vi.fn(),
          setCutMode: vi.fn(),
          visualizerGroup: { visible: true },
        },
        floorPlanAnnotationOverlay: { setActiveFloor: vi.fn(), setVisible: vi.fn() },
        landscapeManager: { set2DSymbolMode: vi.fn() },
      } as unknown as Engine;

      set2DPlanModeImpl(mockEngineB, true);
      expect(schedulerB.isCancelled).toBe(true);
      expect(schedulerB.getTelemetry().cancelReason).toBe('enter_2d_plan');

      // Case C: Cancel via loadMap('empty')
      const schedulerC = new IdleShaderWarmupScheduler();
      schedulerC.schedule({
        scene,
        orthoCamera: orthoCam,
        renderer: null,
        slicePlane,
        compileProbe: () => {},
      });
      const mockEngineC = {
        _worldLoadGeneration: 0,
        cancelIdle2DShaderWarmup: (reason?: string) => schedulerC.cancel(reason),
        cameraController: {
          isTitleAttractMode: true,
          resetCamera: vi.fn(),
          focusAt: vi.fn(),
        },
        gridSystem: { setVisible: vi.fn() },
        clearCurrentWorld: vi.fn(),
        riverManager: { clearAll: vi.fn() },
        terrain: { resetFlat: vi.fn() },
        setTimeOfDay: vi.fn(),
        setWeather: vi.fn(),
        preloadAndWarmupWorld: vi.fn(async () => ({})),
      } as unknown as Engine;

      await loadMapImpl(mockEngineC, 'empty');
      expect(schedulerC.isCancelled).toBe(true);
      expect(schedulerC.getTelemetry().cancelReason).toBe('load_map');

      geometries.forEach((g) => g.dispose());
      materials.forEach((m) => m.dispose());
    });
  });

  describe('2. Leak-Free Repeated Map Reload / clearCurrentWorld() Disposal Audit', () => {
    it('leaves 0 leaked geometries, textures, overlays, indoor registries, or timers across 5 reload cycles', () => {
      const scene = new THREE.Scene();
      const terrain = new Terrain(scene, 400);
      const roadManager = new RoadManager(scene);
      roadManager.terrain = terrain;
      const buildingManager = new BuildingManager(scene);
      buildingManager.terrain = terrain;
      const lotManager = new LotManager(scene, buildingManager);
      lotManager.terrain = terrain;
      const landscapeManager = new LandscapeManager(scene);
      const riverManager = new RiverManager(scene, terrain);
      const floorPlanAnnotationOverlay = new FloorPlanAnnotationOverlay(scene, buildingManager);
      const runoffOverlay = new RunoffOverlay(scene);
      const cityScoreOverlay = new CityScoreOverlay(scene);
      const commandManager = new CommandManager();

      lotManager.setDependencies(roadManager, landscapeManager);
      roadManager.setDependencies(landscapeManager, lotManager, buildingManager);
      buildingManager.setDependencies(roadManager, lotManager);

      const idleScheduler = new IdleShaderWarmupScheduler();
      let violationTimersCleared = 0;

      const harnessEngine = {
        scene,
        terrain,
        roadManager,
        buildingManager,
        lotManager,
        landscapeManager,
        riverManager,
        floorPlanAnnotationOverlay,
        runoffOverlay,
        cityScoreOverlay,
        commandManager,
        idle2DWarmupScheduler: idleScheduler,
        currentMaquetteLens: 'none',
        setMaquetteDataLens: vi.fn(),
        clearActiveViolationHighlights: () => {
          violationTimersCleared++;
          return 1;
        },
        constructionAnimator: { clear: vi.fn() },
        springAnimator: { clear: vi.fn() },
        stopFollowingTrain: vi.fn(),
        spatialHighlighter: { hideHover: vi.fn(), hideGsbGuideline: vi.fn() },
        solarAnalyzer: { setHeatmapVisible: vi.fn() },
        ventilationAnalyzer: { clearVisuals: vi.fn() },
        volumetricSunbeamSystem: { hideAll: vi.fn() },
        underlayPlanManager: { disposeMesh: vi.fn() },
        floodSimulationSystem: { clearWater: vi.fn() },
        raycastManager: { clearSpatialGrid: vi.fn() },
        roadTool: { cancelDrawing: vi.fn() },
        railTool: { cancelDrawing: vi.fn() },
        footprintTool: { cancelDrawing: vi.fn() },
        measurementTool: { clearAll: vi.fn() },
        riverTool: { cancel: vi.fn() },
        cameraController: { isWalkMode: false, setWalkMode: vi.fn() },
      } as unknown as Engine;

      // Capture baseline empty-world resource counts inside the world entity groups + overlays
      const measureWorldGroups = () => {
        const roots = [
          buildingManager.masterGroup,
          roadManager.masterGroup,
          lotManager.masterGroup,
          landscapeManager.masterGroup,
          riverManager.masterGroup,
          (floorPlanAnnotationOverlay as any).overlayGroup,
          (runoffOverlay as any).overlayGroup,
          (cityScoreOverlay as any).overlayGroup,
        ].filter(Boolean) as THREE.Object3D[];

        const geoUuids = new Set<string>();
        const texUuids = new Set<string>();
        for (const r of roots) {
          const audit = auditSceneGpuResources(r);
          for (const g of audit.geometryUuids) geoUuids.add(g);
          for (const t of audit.textureUuids) texUuids.add(t);
        }
        return { geometries: geoUuids.size, textures: texUuids.size };
      };

      const baseline = measureWorldGroups();

      let totalOrphansSwept = 0;
      for (let cycle = 0; cycle < 5; cycle++) {
        // Populate realistic world entities: road, building, tree, river, orphan mesh with exclusive CanvasTexture
        roadManager.addRoad(
          new THREE.Vector3(-40, 0, 0),
          new THREE.Vector3(40, 0, 0),
          'arterial',
          undefined,
          { skipAnimation: true }
        );
        buildingManager.addBuilding(
          {
            id: `bld_cycle_${cycle}`,
            presetKey: 'house_36',
            name: `Rumah Siklus ${cycle}`,
            category: 'residential',
            position: new THREE.Vector3(16, 0, 18),
            rotationY: 0,
            width: 8,
            length: 10,
            floorCount: 1,
            floorHeight: 3.2,
            roofType: 'gable',
            roofOverhang: 0.6,
            wallMaterial: 'plaster',
            wallColor: '#F5F0E6',
            roofMaterial: 'clay_tile',
          },
          { skipAnimation: true }
        );
        landscapeManager.addItem(
          {
            id: `tree_cycle_${cycle}`,
            type: 'shade_tree',
            position: new THREE.Vector3(-18, 0, 18),
            rotationY: 0,
            radius: 3.0,
          },
          { skipAnimation: true }
        );
        riverManager.addRiverSegment(
          new THREE.Vector3(-60, 0, -40),
          new THREE.Vector3(60, 0, -40),
          'urban_river'
        );

        // Simulate a stray orphan mesh + exclusive texture inside building masterGroup to prove sweep catches it
        const orphanGeo = new THREE.BoxGeometry(1, 1, 1);
        const orphanTex = new THREE.Texture();
        orphanTex.userData.isExclusiveTexture = true;
        const orphanGeoDispose = vi.spyOn(orphanGeo, 'dispose');
        const orphanTexDispose = vi.spyOn(orphanTex, 'dispose');
        const orphanMat = new THREE.MeshBasicMaterial({ map: orphanTex });
        orphanMat.userData.isSharedMaterial = false;
        const orphanMesh = new THREE.Mesh(orphanGeo, orphanMat);
        orphanMesh.name = `OrphanLeakProbe_${cycle}`;
        buildingManager.masterGroup.add(orphanMesh);

        // Verify world is genuinely populated before clearing
        const populated = measureWorldGroups();
        expect(populated.geometries).toBeGreaterThan(baseline.geometries);

        const report = clearCurrentWorldResources(harnessEngine);
        totalOrphansSwept += report.disposedOrphanGeometries;

        expect(orphanGeoDispose).toHaveBeenCalledTimes(1);
        expect(orphanTexDispose).toHaveBeenCalledTimes(1);
        expect(buildingManager.buildings.size).toBe(0);
        expect(roadManager.graph.edges.size).toBe(0);
        expect(landscapeManager.items.size).toBe(0);
        expect(riverManager.segments.size).toBe(0);
        expect(InteriorInteractiveSystem.getInstance().doors.size).toBe(0);
        expect(InteriorInteractiveSystem.getInstance().seats.size).toBe(0);

        const afterClear = measureWorldGroups();
        expect(afterClear.geometries).toBe(baseline.geometries);
        expect(afterClear.textures).toBe(baseline.textures);
      }

      expect(totalOrphansSwept).toBeGreaterThanOrEqual(5);
      expect(violationTimersCleared).toBe(5);

      // Clean up test scene resources
      floorPlanAnnotationOverlay.dispose();
      runoffOverlay.dispose();
      cityScoreOverlay.dispose();
      riverManager.dispose();
      landscapeManager.dispose();
      lotManager.dispose();
      buildingManager.dispose();
      roadManager.dispose();
      terrain.dispose();
    });

    it('sweepOrphanChildrenResources preserves shared pool containers while disposing stray geometries', () => {
      const group = new THREE.Group();
      const preservedPool = new THREE.Group();
      preservedPool.name = 'RoadPropsInstancedBatcher';
      group.add(preservedPool);

      const strayGeo = new THREE.SphereGeometry(0.5);
      const strayDispose = vi.spyOn(strayGeo, 'dispose');
      const strayMat = new THREE.MeshBasicMaterial();
      strayMat.userData.isSharedMaterial = true;
      const strayMatDispose = vi.spyOn(strayMat, 'dispose');
      group.add(new THREE.Mesh(strayGeo, strayMat));

      const res = sweepOrphanChildrenResources(group, {
        preserveChildrenNamed: new Set(['RoadPropsInstancedBatcher']),
      });

      expect(res.geometries).toBe(1);
      expect(res.materials).toBe(0); // Shared material untouched!
      expect(strayDispose).toHaveBeenCalledTimes(1);
      expect(strayMatDispose).toHaveBeenCalledTimes(0);
      expect(group.children.length).toBe(1);
      expect(group.children[0].name).toBe('RoadPropsInstancedBatcher');

      strayMat.dispose();
    });

    it('sweepOrphanChildrenResources NEVER disposes shared/MaterialLibrary/ImageBitmap textures even on cloned materials', () => {
      const group = new THREE.Group();

      const makeCanvasLikeTex = (userData: Record<string, unknown>) => {
        const tex = new THREE.Texture();
        (tex as any).isCanvasTexture = true;
        tex.userData = { ...userData };
        return tex;
      };

      const protectedCases = [
        makeCanvasLikeTex({ isSharedTexture: true }),
        makeCanvasLikeTex({ sourceUrl: '/assets/textures/brick_color.jpg' }),
        makeCanvasLikeTex({ realLoaded: true }),
        makeCanvasLikeTex({ decodedViaImageBitmap: true }),
        makeCanvasLikeTex({ isInstantPlaceholder: true }),
        makeCanvasLikeTex({ bitmapClosed: true }),
        makeCanvasLikeTex({ uploadedSourceVersion: 3 }),
      ];

      const protectedSpies = protectedCases.map((t) => vi.spyOn(t, 'dispose'));

      const exclusiveTex = new THREE.Texture();
      (exclusiveTex as any).isCanvasTexture = true;
      exclusiveTex.userData = { isExclusiveTexture: true };
      const exclusiveSpy = vi.spyOn(exclusiveTex, 'dispose');

      for (let i = 0; i < protectedCases.length; i++) {
        const geo = new THREE.BoxGeometry(1, 1, 1);
        const mat = new THREE.MeshStandardMaterial({ map: protectedCases[i] });
        mat.userData.isSharedMaterial = false;
        group.add(new THREE.Mesh(geo, mat));
      }

      const exGeo = new THREE.PlaneGeometry(1, 1);
      const exMat = new THREE.MeshBasicMaterial({ map: exclusiveTex });
      exMat.userData.isSharedMaterial = false;
      group.add(new THREE.Mesh(exGeo, exMat));

      for (const tex of protectedCases) {
        expect(isProtectedLibraryOrSharedTexture(tex)).toBe(true);
      }
      expect(isProtectedLibraryOrSharedTexture(exclusiveTex)).toBe(false);

      const res = sweepOrphanChildrenResources(group);
      expect(res.geometries).toBe(protectedCases.length + 1);
      expect(res.textures).toBe(1); // ONLY the genuinely exclusive texture!
      expect(exclusiveSpy).toHaveBeenCalledTimes(1);
      for (let i = 0; i < protectedSpies.length; i++) {
        expect(protectedSpies[i], `Protected library texture #${i} was illegally disposed`).toHaveBeenCalledTimes(0);
      }

      protectedCases.forEach((t) => t.dispose());
    });
  });

  describe('3. Engine & FirstPersonController Facade Parity, Modular Size Reduction, Hygiene & WASM Hooks', () => {
    it('reduces Engine.ts (< 120 KB) & FirstPersonController.ts (< 130 KB) with 0 circular runtime imports and 0 Unicode emojis', () => {
      const enginePath = path.join(ROOT, 'src/core/engine/Engine.ts');
      const fpPath = path.join(ROOT, 'src/core/engine/FirstPersonController.ts');

      const engineSizeKB = fs.statSync(enginePath).size / 1024;
      const fpSizeKB = fs.statSync(fpPath).size / 1024;

      expect(engineSizeKB).toBeLessThan(120);
      expect(fpSizeKB).toBeLessThan(130);

      const engineHelpers = [
        'src/core/engine/IdleShaderWarmupScheduler.ts',
        'src/core/engine/EngineDisposalHelper.ts',
        'src/core/engine/EngineSceneLifecycle.ts',
        'src/core/engine/EngineFrameLoopHelper.ts',
        'src/core/engine/EngineInputAndLensHelper.ts',
      ];
      const fpHelpers = [
        'src/core/engine/fp/FpCollisionHelper.ts',
        'src/core/engine/fp/FpFurnitureInteractionHelper.ts',
        'src/core/engine/fp/FpVehicleBridgeHelper.ts',
      ];

      const emojiRegex = /[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/u;

      for (const rel of [
        'src/core/engine/Engine.ts',
        'src/core/engine/FirstPersonController.ts',
        'src/simulation/DrivableVehicleController.ts',
        ...engineHelpers,
        ...fpHelpers,
      ]) {
        const full = path.join(ROOT, rel);
        expect(fs.existsSync(full), `Missing module ${rel}`).toBe(true);
        const content = fs.readFileSync(full, 'utf8');
        expect(emojiRegex.test(content), `Unicode emoji found in ${rel}`).toBe(false);
      }

      // Enforce strict one-way DAG (no runtime import back to Engine.ts or FirstPersonController.ts)
      const runtimeImportEngine = /^\s*import\s+(?!type\b)[^;]*['"]\.\/Engine['"]/m;
      for (const rel of engineHelpers) {
        const content = fs.readFileSync(path.join(ROOT, rel), 'utf8');
        expect(runtimeImportEngine.test(content), `Circular runtime import to Engine in ${rel}`).toBe(false);
      }
      const runtimeImportFp = /^\s*import\s+(?!type\b)[^;]*['"]\.\.\/FirstPersonController['"]/m;
      for (const rel of fpHelpers) {
        const content = fs.readFileSync(path.join(ROOT, rel), 'utf8');
        expect(runtimeImportFp.test(content), `Circular runtime import to FirstPersonController in ${rel}`).toBe(false);
      }
    });

    it('preserves 100% public facade API parity on Engine and FirstPersonController', () => {
      const engineProto = Engine.prototype as any;
      const expectedEngineMethods = [
        'setGameMode',
        'setDataLens',
        'refreshDataOverlay',
        'start',
        'stop',
        'setFpsCap',
        'getFpsCap',
        'setActiveTool',
        'setCameraMode',
        'set2DPlanMode',
        'set2DFloor',
        'compute2DSliceHeight',
        'compute2DViewportBounds',
        'preloadAndWarmupWorld',
        'prewarm2DShadersIfNeeded',
        'startIdle2DShaderWarmup',
        'cancelIdle2DShaderWarmup',
        'stepIdle2DShaderWarmup',
        'getIdle2DShaderWarmupTelemetry',
        'loadTitleBackdrop',
        'enterGameplayFromTitleBackdrop',
        'enterTitleAttractFromCurrentWorld',
        'loadMap',
        'loadWorldState',
        'initializeCustomMap',
        'clearCurrentWorld',
        'setMaquetteDataLens',
        'resolveActivePlanarWaterContext',
        'evaluateBuildingFrustumVisibility',
        'dispose',
      ];
      for (const fn of expectedEngineMethods) {
        expect(typeof engineProto[fn], `Engine.prototype.${fn} missing`).toBe('function');
      }

      const fpProto = FirstPersonController.prototype as any;
      const expectedFpMethods = [
        'setEngine',
        'enter',
        'exit',
        'update',
        'testWallCollision',
        'testFurnitureCollision2D',
        'isDeepUnbridgedWater',
        'evaluatePredictiveStepUp',
        'detectSurfaceMaterial',
        'checkFurniturePlacementValidity',
        'updateGhostPreview',
        'clearGhostPreview',
        'executePlacement',
        'executeRemove',
        'grabHoveredFurniture',
        'cancelGrabFurniture',
        'cloneHoveredFurniture',
        'getCurrentRoomMetrics',
        'getOutdoorComfortTelemetry',
        'enterVehicle',
        'exitVehicle',
        'setDrivingMode',
        'toggleVehicleCameraMode',
        'computeThirdPersonCameraPos',
        'boardTrain',
        'exitTrain',
        'boardBrtBus',
        'exitBrtBus',
        'startCitizenFollow',
        'stopCitizenFollow',
        'dispose',
      ];
      for (const fn of expectedFpMethods) {
        expect(typeof fpProto[fn], `FirstPersonController.prototype.${fn} missing`).toBe('function');
      }
      expect(typeof FirstPersonController.formatLaserDistanceLabel).toBe('function');
      expect(typeof FirstPersonController.solveFpMovementViaWasm).toBe('function');
      expect(typeof computeRotatedFurnitureHalfExtents).toBe('function');
      expect(FirstPersonController.formatLaserDistanceLabel(4.25)).toBe('4.25 m');
    });

    it('accelerates DrivableVehiclePhysics swept CCD via WASM CollisionKernel with seamless TS fallback & evaluates VisibilityCuller', async () => {
      await WasmCoreBridge.init();
      const core = WasmCoreBridge.createInstanceSync();

      const wallBuildings = [
        {
          id: 'wall_block',
          position: { x: 0, y: 0, z: 12 },
          width: 12,
          length: 2,
          rotationY: 0,
          floorCount: 2,
          floorHeight: 3.4,
        },
      ];

      // 1. WASM-backed (or auto-resolved) CollisionKernel stops high-speed vehicle before wall at z in [11, 13]
      const carWasm = new DrivableVehiclePhysics();
      carWasm.mount({ kind: 'sedan', colorHex: 0x23395b, position: new THREE.Vector3(0, 0, 0), headingYaw: 0 });
      const synced = carWasm.syncStaticBuildingColliders(wallBuildings, 0.25, core);
      expect(synced).toBe(1);
      carWasm.forwardSpeed = 28.0;

      for (let i = 0; i < 60; i++) {
        carWasm.step(
          1 / 60,
          { throttle: 1, brakeReverse: 0, steer: 0, boost: true, handbrake: false },
          { sampleGroundY: () => 0, canMoveTo: () => true }
        );
        expect(carWasm.position.z).toBeLessThan(11.0);
      }
      expect(carWasm.broadphaseSweepCalls).toBeGreaterThan(0);

      // 2. Seamless TS fallback parity when forceTsFallback = true
      const carTs = new DrivableVehiclePhysics();
      carTs.mount({ kind: 'sedan', colorHex: 0x23395b, position: new THREE.Vector3(0, 0, 0), headingYaw: 0 });
      const tsKernel = WasmCoreBridge.createCollisionKernel(null, true);
      carTs.attachCollisionKernel(tsKernel);
      carTs.syncStaticBuildingColliders(wallBuildings, 0.25, null);
      carTs.forwardSpeed = 28.0;

      for (let i = 0; i < 60; i++) {
        carTs.step(
          1 / 60,
          { throttle: 1, brakeReverse: 0, steer: 0, boost: true, handbrake: false },
          { sampleGroundY: () => 0, canMoveTo: () => true }
        );
        expect(carTs.position.z).toBeLessThan(11.0);
      }
      expect(carTs.lastBroadphaseUsedWasm).toBe(false);
      expect(Math.abs(carWasm.position.z - carTs.position.z)).toBeLessThan(0.15);

      // 3. VisibilityCullerKernel hookup on EngineFrameLoopHelper
      const cam = new THREE.PerspectiveCamera(60, 16 / 9, 0.35, 1000);
      cam.position.set(0, 10, 0);
      cam.lookAt(0, 0, -50);
      cam.updateMatrixWorld();

      const culler = WasmCoreBridge.createVisibilityCuller(core);
      const mockEngineVis = {
        visibilityCuller: culler,
        cameraController: { activeCamera: cam },
        buildingManager: {
          buildings: new Map([
            ['front_near', { position: new THREE.Vector3(0, 0, -40), width: 10, length: 10, floorCount: 2, floorHeight: 3.4 }],
            ['behind_far', { position: new THREE.Vector3(0, 0, 180), width: 10, length: 10, floorCount: 2, floorHeight: 3.4 }],
          ]),
        },
      } as unknown as Engine;

      const visRes = evaluateBuildingFrustumVisibilityImpl(mockEngineVis, cam, 85, 220, 1400);
      expect(visRes.visibleCount).toBe(1);
      expect(visRes.frustumCulledCount).toBe(1);
      expect(visRes.lod0Count).toBe(1);
    });
  });
});
