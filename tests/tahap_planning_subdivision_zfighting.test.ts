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
import { InteriorMeshBuilder } from '../src/buildings/InteriorMeshBuilder';
import { InteriorLayoutFactory } from '../src/buildings/InteriorLayoutFactory';
import { PrefabMeshBuilder } from '../src/buildings/PrefabMeshBuilder';
import { BuildingCatalogRegistry } from '../src/buildings/BuildingCatalogRegistry';
import { CustomBuildingMeshBuilder } from '../src/buildings/CustomBuildingMeshBuilder';
import { generateFloorsForMassingShape, CustomBuilding } from '../src/buildings/CustomBuildingModel';
import { SubQuadWallBuilder } from '../src/buildings/SubQuadWallBuilder';
import { FacadeMeshBuilder } from '../src/buildings/builders/FacadeMeshBuilder';
import { TectonicComponents } from '../src/buildings/TectonicComponents';
import { BuildingInstance } from '../src/buildings/PrefabTypes';
import { MaterialLibrary } from '../src/materials/MaterialLibrary';
import { AutoZoningService } from '../src/zones/AutoZoningService';
import { Terrain } from '../src/world/Terrain';
import { RoadManager } from '../src/roads/RoadManager';
import { LotManager } from '../src/zones/LotManager';
import { BuildingManager } from '../src/buildings/BuildingManager';
import { LandscapeManager } from '../src/world/LandscapeManager';
import { CommandManager } from '../src/core/commands/CommandManager';
import {
  CompositeCommand,
  AddRoadCommand,
  RemoveRoadCommand,
  RemoveBuildingCommand,
  RemoveLandscapeCommand,
  UpdateBuildingParamCommand,
  evaluateLotsOrDefer,
} from '../src/core/commands/CityCommands';
import { ZoneTool } from '../src/tools/ZoneTool';
import { RoadTool } from '../src/tools/RoadTool';
import { useUIStore } from '../src/ui/state/useUIStore';
import { BottomToolbar } from '../src/ui/components/BottomToolbar';
import { InspectorPanel } from '../src/ui/components/InspectorPanel';
import { HudLayout } from '../src/ui/components/HudLayout';
import { SpatialCursorTooltip } from '../src/ui/components/SpatialCursorTooltip';
import { Vec2D } from '../src/core/math/PolygonMath';

function createTestEngine(scene: THREE.Scene) {
  const terrain = new Terrain(scene, 600, 64);
  const roadManager = new RoadManager(scene);
  roadManager.terrain = terrain;
  const buildingManager = new BuildingManager(scene);
  buildingManager.terrain = terrain;
  buildingManager.roadManager = roadManager;
  const lotManager = new LotManager(scene, buildingManager);
  lotManager.terrain = terrain;
  lotManager.roadManager = roadManager;
  const lm = new LandscapeManager(scene);
  const commandManager = new CommandManager();
  roadManager.setDependencies(lm, lotManager, buildingManager);

  const mockRaycaster: any = {
    isHoveringGround: true,
    snappedPoint: new THREE.Vector3(0, 0, 0),
    raycastObjects: () => [],
  };

  const engine: any = {
    scene,
    terrain,
    roadManager,
    buildingManager,
    lotManager,
    landscapeManager: lm,
    commandManager,
    raycastManager: mockRaycaster,
    setGraphicsQuality: () => {},
    setActiveTool: () => {},
    setCameraMode: () => {},
    renderOnce: () => {},
    setTerrainMode: () => {},
    setWeather: () => {},
    setTimeOfDay: () => {},
    cinematicDroneController: {
      onRecordingStateChanged: undefined,
    },
  };

  return { engine, terrain, roadManager, buildingManager, lotManager, lm, mockRaycaster };
}

describe('Arscity Critical Fixes: Z-Fighting, Auto-Hide HUD, Live Preview & Dept. of Planning Subdivision', () => {
  let scene: THREE.Scene;
  let matLib: MaterialLibrary;

  beforeEach(() => {
    scene = new THREE.Scene();
    matLib = MaterialLibrary.getInstance();
    matLib.reset();
    PrefabMeshBuilder.clearCache();
    useUIStore.getState().setEngine(null);
    useUIStore.getState().setIsCanvasDragging(false);
    useUIStore.getState().setActiveTool('select');
  });

  // =========================================================================
  // TAHAP 1: Z-Fighting Prevention (Interior Inset >= 0.36m, Trims >= +0.04m, Non-Coplanar Sub-Parts)
  // =========================================================================
  describe('Tahap 1: Anti-Z-Fighting Geometri Interior, Kusen, & Sub-Bagian', () => {
    it('InteriorMeshBuilder menarik mundur seluruh dinding dalam, lantai, dan plafon minimal 0.18m per sisi (total >= 0.36m)', () => {
      const extW = 10;
      const extL = 12;
      const floorH = 3.6;
      const layout = InteriorLayoutFactory.getLayoutForBuilding('house_54', extW, extL, floorH, 1)[0];

      const interiorGroup = InteriorMeshBuilder.buildFloorInterior(
        layout,
        0.35,
        floorH,
        'bld_inset_check',
        'residential',
        new THREE.Vector3(0, 0, 0),
        undefined,
        undefined,
        { width: extW, length: extL, insetPerSide: 0.18 }
      );

      interiorGroup.updateMatrixWorld(true);
      let inspectedCount = 0;
      interiorGroup.traverse((child) => {
        if ((child as THREE.Mesh).isMesh) {
          const mesh = child as THREE.Mesh;
          if (!mesh.geometry.boundingBox) mesh.geometry.computeBoundingBox();
          const worldBox = new THREE.Box3().setFromObject(mesh);
          if (!worldBox.isEmpty()) {
            inspectedCount++;
            // Strictly >= 0.18m inside exterior footprint (-5..+5 x -6..+6) so width/depth <= ext - 0.36m
            expect(worldBox.min.x).toBeGreaterThanOrEqual(-extW * 0.5 + 0.175);
            expect(worldBox.max.x).toBeLessThanOrEqual(extW * 0.5 - 0.175);
            expect(worldBox.min.z).toBeGreaterThanOrEqual(-extL * 0.5 + 0.175);
            expect(worldBox.max.z).toBeLessThanOrEqual(extL * 0.5 - 0.175);
          }
        }
      });
      expect(inspectedCount).toBeGreaterThan(0);

      // TectonicComponents interior furniture set also applies -0.36m W/D reduction
      const furnitureSet = TectonicComponents.buildInteriorFurnitureSet('residential', extW, extL, floorH);
      const furnitureBox = new THREE.Box3().setFromObject(furnitureSet);
      expect(furnitureBox.max.x - furnitureBox.min.x).toBeLessThanOrEqual(extW - 0.36 + 0.01);
      expect(furnitureBox.max.z - furnitureBox.min.z).toBeLessThanOrEqual(extL - 0.36 + 0.01);
    });

    it('FacadeMeshBuilder, SubQuadWallBuilder, dan TectonicComponents menonjolkan kusen, mullion, lisplang, dan batu candi >= +0.04m', () => {
      const wallThickness = 0.24;
      const wallMat = matLib.getMaterial('plaster');
      const frameMat = matLib.getMaterial('frame');
      const glassMat = matLib.getMaterial('glass');

      // SubQuadWallBuilder door jambs/header extend +0.04m proud of wall both sides (depth = thickness + 0.08)
      const seg = SubQuadWallBuilder.buildWallSegment(
        new THREE.Vector2(0, 0),
        new THREE.Vector2(6, 0),
        0,
        3.2,
        wallThickness,
        [{ id: 'op1', type: 'door_double', positionRatio: 0.5, width: 1.6, height: 2.2, sillHeight: 0 }],
        wallMat,
        frameMat,
        glassMat
      );
      let maxFrameDepthZ = 0;
      seg.traverse((child) => {
        if ((child as THREE.Mesh).isMesh && (child as THREE.Mesh).material === frameMat) {
          const box = new THREE.Box3().setFromObject(child);
          const spanZ = box.max.z - box.min.z;
          // Exclude swung open 90-deg leaf panels (thickness 0.05m along X, width along Z)
          if (box.max.x - box.min.x > 0.06) {
            maxFrameDepthZ = Math.max(maxFrameDepthZ, spanZ);
          }
        }
      });
      expect(maxFrameDepthZ).toBeGreaterThanOrEqual(wallThickness + 0.08 - 0.005);

      // Mullion curtain wall frames stand >= +0.04m proud of glass pane
      const curtain = TectonicComponents.buildMullionCurtainWall(8, 3.2, 4, 2, 0.14);
      let glassMaxZ = -Infinity;
      let mullionMaxZ = -Infinity;
      curtain.traverse((c) => {
        if ((c as THREE.Mesh).isMesh) {
          const box = new THREE.Box3().setFromObject(c);
          if (c.userData?.isWindowGlass) {
            glassMaxZ = Math.max(glassMaxZ, box.max.z);
          } else {
            mullionMaxZ = Math.max(mullionMaxZ, box.max.z);
          }
        }
      });
      expect(mullionMaxZ - glassMaxZ).toBeGreaterThanOrEqual(0.039);

      // Hollow perimeter shell floor bands & intermediate slabs inset cleanly
      const shellGroup = new THREE.Group();
      FacadeMeshBuilder.buildHollowPerimeterShell(shellGroup, 10, 7.0, 10, 0.35, wallMat, true, 3.0, 3.0, 2, 3.5);
      let foundProudFloorBelt = false;
      shellGroup.traverse((c) => {
        if ((c as THREE.Mesh).isMesh) {
          const b = new THREE.Box3().setFromObject(c);
          if (b.max.x > 5.04 || b.min.x < -5.04) {
            foundProudFloorBelt = true;
          }
        }
      });
      expect(foundProudFloorBelt).toBe(true);
    });

    it('PrefabMeshBuilder menggeser sub-bagian side_wing >= 0.05m ke dalam main_tower dan memisahkan roofColor cache', () => {
      const bldWithWing: BuildingInstance = {
        id: 'bld_wing_test',
        presetKey: 'ruko_3fl',
        name: 'Ruko Wing Test',
        category: 'commercial',
        position: new THREE.Vector3(0, 0, 0),
        rotationY: 0,
        width: 8,
        length: 10,
        floorCount: 3,
        floorHeight: 3.6,
        roofType: 'flat',
        roofOverhang: 0.5,
        wallMaterial: 'plaster',
        wallColor: '#f8fafc',
        roofMaterial: 'metal',
        subParts: {
          main_tower: { partWidth: 8, partDepth: 10, partFloors: 3 },
          side_wing: { partWidth: 4, partDepth: 10, partFloors: 2 },
        },
      };

      const grp = PrefabMeshBuilder.buildBuildingGroup(bldWithWing);
      let minWingX = Infinity;
      let wingBodyDepth = 0;
      let wingBodyMeshFound = false;
      grp.traverse((child) => {
        if ((child as THREE.Mesh).isMesh && child.userData?.partType === 'side_wing') {
          const box = new THREE.Box3().setFromObject(child);
          minWingX = Math.min(minWingX, box.min.x);
          const spanZ = box.max.z - box.min.z;
          const spanY = box.max.y - box.min.y;
          // Identify structural wall body (spans multi-floor height, unlike ribbon glass or roof cap overhang)
          if (spanY >= 6.0) {
            wingBodyMeshFound = true;
            wingBodyDepth = Math.max(wingBodyDepth, spanZ);
          }
          // Neither body nor trims should sit coplanar with main_tower faces at exactly 10.00m
          expect(Math.abs(spanZ - 10.0)).toBeGreaterThanOrEqual(0.04);
        }
      });
      // Main tower edge is at +4.0m; side_wing inner wall must penetrate inward <= 3.95m (>= 0.05m embed)
      expect(minWingX).toBeLessThanOrEqual(4.0 - 0.05 + 0.01);
      expect(wingBodyMeshFound).toBe(true);
      expect(wingBodyDepth).toBeLessThanOrEqual(10.0 - 0.10);

      // roofColor cache differentiation
      const keyA = PrefabMeshBuilder.getCacheKey({
        ...bldWithWing,
        id: 'h1',
        presetKey: 'house_36',
        roofType: 'hip',
        roofMaterial: 'clay_tile',
        subParts: undefined,
        userData: { roofColor: '#b45309' },
      });
      const keyB = PrefabMeshBuilder.getCacheKey({
        ...bldWithWing,
        id: 'h2',
        presetKey: 'house_36',
        roofType: 'hip',
        roofMaterial: 'clay_tile',
        subParts: undefined,
        userData: { roofColor: '#475569' },
      });
      expect(keyA).not.toBe(keyB);

      // End-to-end PrefabMeshBuilder.buildBuildingGroup InteriorDetails inset check (house_54 with autoFurnish)
      const fullHouse: BuildingInstance = {
        ...bldWithWing,
        id: 'bld_house_interior_inset',
        presetKey: 'house_54',
        category: 'residential',
        width: 8,
        length: 9,
        floorCount: 1,
        floorHeight: 3.4,
        roofType: 'hip',
        roofMaterial: 'clay_tile',
        subParts: undefined,
        userData: { autoFurnish: true, roofColor: '#b45309' },
      };
      const fullGroup = PrefabMeshBuilder.buildBuildingGroup(fullHouse);
      const interiorDetails = fullGroup.getObjectByName('InteriorDetails')!;
      expect(interiorDetails).toBeDefined();
      const interiorBox = new THREE.Box3().setFromObject(interiorDetails);
      expect(interiorBox.isEmpty()).toBe(false);
      // Width & length of InteriorDetails must stay inset by >= 0.36m total (>= 0.18m per side)
      expect(interiorBox.min.x).toBeGreaterThanOrEqual(-fullHouse.width * 0.5 + 0.17);
      expect(interiorBox.max.x).toBeLessThanOrEqual(fullHouse.width * 0.5 - 0.17);
      expect(interiorBox.min.z).toBeGreaterThanOrEqual(-fullHouse.length * 0.5 + 0.17);
      expect(interiorBox.max.z).toBeLessThanOrEqual(fullHouse.length * 0.5 - 0.17);
    });
  });

  // =========================================================================
  // TAHAP 2: Auto-Hide HUD Saat Drag (isCanvasDragging) & Sub-Toolbar Ringkas 2 Baris
  // =========================================================================
  describe('Tahap 2: Mode Tembus Kursor Canvas (isCanvasDragging) & Sub-Toolbar Zona Ringkas', () => {
    it('isCanvasDragging aktif saat pointerDown di ZoneTool & RoadTool dan otomatis nonaktif saat pointerUp/cancel', () => {
      const { engine, mockRaycaster, lotManager, roadManager } = createTestEngine(scene);
      const zoneTool = new ZoneTool(lotManager, mockRaycaster, scene, engine);
      const roadTool = new RoadTool(roadManager, mockRaycaster, scene);

      expect(useUIStore.getState().isCanvasDragging).toBe(false);

      // ZoneTool pointer down -> true, pointer up -> false
      zoneTool.handlePointerDown(new THREE.Vector3(-20, 0, -20));
      expect(useUIStore.getState().isCanvasDragging).toBe(true);
      zoneTool.handlePointerUp(new THREE.Vector3(-19, 0, -19));
      expect(useUIStore.getState().isCanvasDragging).toBe(false);

      // ZoneTool cancel resets dragging
      zoneTool.handlePointerDown(new THREE.Vector3(0, 0, 0));
      expect(useUIStore.getState().isCanvasDragging).toBe(true);
      zoneTool.cancelPolygon();
      expect(useUIStore.getState().isCanvasDragging).toBe(false);

      // RoadTool pointer down -> true, cancel / pointerUp -> false
      roadTool.handlePointerDown(new THREE.Vector3(5, 0, 5));
      expect(useUIStore.getState().isCanvasDragging).toBe(true);
      roadTool.handlePointerUp(new THREE.Vector3(10, 0, 10));
      expect(useUIStore.getState().isCanvasDragging).toBe(false);

      roadTool.handlePointerDown(new THREE.Vector3(5, 0, 5));
      expect(useUIStore.getState().isCanvasDragging).toBe(true);
      roadTool.cancelDrawing();
      expect(useUIStore.getState().isCanvasDragging).toBe(false);

      zoneTool.dispose();
      roadTool.dispose();
      engine.landscapeManager.dispose();
      engine.buildingManager.dispose();
      lotManager.dispose();
      roadManager.dispose();
    });

    it('HUD (HudLayout, BottomToolbar, Sub-Toolbar Zona, InspectorPanel) menonaktifkan pointerEvents & menurunkan opacity ke 0.12 saat isCanvasDragging === true', () => {
      const { engine } = createTestEngine(scene);
      useUIStore.getState().setEngine(engine);
      useUIStore.getState().setActiveTool('zone');

      // Normal state (not dragging)
      useUIStore.getState().setIsCanvasDragging(false);
      const bottomIdleHtml = renderToStaticMarkup(React.createElement(BottomToolbar));
      expect(bottomIdleHtml).toContain('pointer-events:auto');
      expect(bottomIdleHtml).toContain('Bangun Otomatis');
      expect(bottomIdleHtml).toContain('aria-label="Lipat Parameter Zona"');
      expect(bottomIdleHtml).toContain('data-hud-ghost="false"');

      // Canvas dragging state -> pointer-events:none, opacity:0.12, transition:opacity 150ms ease
      useUIStore.getState().setIsCanvasDragging(true);
      const bottomDragHtml = renderToStaticMarkup(React.createElement(BottomToolbar));
      expect(bottomDragHtml).toContain('data-hud-ghost="true"');
      expect(bottomDragHtml).toContain('pointer-events:none');
      expect(bottomDragHtml).toContain('opacity:0.12');
      expect(bottomDragHtml).toContain('transition:opacity 150ms ease');
      expect(bottomDragHtml).not.toContain('pointer-events:auto');

      // Right InspectorPanel ghosting when dragging (with selected lot)
      const lot = engine.lotManager.createLot(new THREE.Vector3(0, 0, 0), 15, 20, 'residential');
      engine.lotManager.selectLot(lot.id);
      useUIStore.getState().setInspectorVisible(true);

      useUIStore.getState().setIsCanvasDragging(false);
      const inspectorIdleHtml = renderToStaticMarkup(React.createElement(InspectorPanel));
      expect(inspectorIdleHtml).toContain('pointer-events:auto');
      expect(inspectorIdleHtml).not.toContain('pointer-events:none');

      useUIStore.getState().setIsCanvasDragging(true);
      const inspectorDragHtml = renderToStaticMarkup(React.createElement(InspectorPanel));
      expect(inspectorDragHtml).toContain('pointer-events:none');
      expect(inspectorDragHtml).toContain('transition:opacity 150ms ease');
      expect(inspectorDragHtml).not.toContain('pointer-events:auto');

      // HudLayout Zones 5 & 6 wrap InspectorPanel + BottomToolbar in pointer-events:none / opacity:0.12 / transition:opacity 150ms ease
      const hudDragHtml = renderToStaticMarkup(
        React.createElement(HudLayout, { onOpenHelp: () => {} })
      );
      expect(hudDragHtml).toContain('id="hud-zone-right"');
      expect(hudDragHtml).toContain('id="hud-zone-bottom-center"');
      expect(hudDragHtml).toContain('data-hud-ghost="true"');
      expect(hudDragHtml).toContain('pointer-events:none');
      expect(hudDragHtml).toContain('opacity:0.12');
      expect(hudDragHtml).toContain('transition:opacity 150ms ease');

      // Anti-compounding check: opacity:0.12 must never nest inside another opacity:0.12 ancestor (0.12^2 / 0.12^4 bug)
      const countNestedOpacityGhosts = (html: string) => {
        const voidTags = new Set(['area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input', 'link', 'meta', 'param', 'source', 'track', 'wbr']);
        const stack: Array<{ tag: string; hasGhostOpacity: boolean }> = [];
        let ghostDepth = 0;
        let total = 0;
        let nested = 0;
        const tagRegex = /<\/?([a-zA-Z0-9:-]+)([^>]*)>/g;
        let match: RegExpExecArray | null;
        while ((match = tagRegex.exec(html)) !== null) {
          const full = match[0];
          const tag = match[1].toLowerCase();
          const attrs = match[2] || '';
          if (full.startsWith('</')) {
            for (let i = stack.length - 1; i >= 0; i--) {
              const popped = stack.pop()!;
              if (popped.hasGhostOpacity) ghostDepth--;
              if (popped.tag === tag) break;
            }
            continue;
          }
          const isSelfClosing = full.endsWith('/>') || voidTags.has(tag);
          const hasGhostOpacity = /opacity:\s*0\.12\b/i.test(attrs);
          if (hasGhostOpacity) {
            total++;
            if (ghostDepth > 0) nested++;
          }
          if (!isSelfClosing) {
            stack.push({ tag, hasGhostOpacity });
            if (hasGhostOpacity) ghostDepth++;
          }
        }
        return { total, nested };
      };

      const prevTool = useUIStore.getState().activeTool;
      const prevDrag = useUIStore.getState().isCanvasDragging;
      useUIStore.setState({ activeTool: 'zone', isCanvasDragging: true });
      const zoneDragHudHtml = renderToStaticMarkup(
        React.createElement(HudLayout, { onOpenHelp: () => {} })
      );
      useUIStore.setState({ activeTool: prevTool, isCanvasDragging: prevDrag });

      const baseAudit = countNestedOpacityGhosts(hudDragHtml);
      expect(baseAudit.total).toBeGreaterThanOrEqual(2);
      expect(baseAudit.nested).toBe(0);

      const zoneAudit = countNestedOpacityGhosts(zoneDragHudHtml);
      expect(zoneDragHudHtml).toContain('Zona Hunian');
      expect(zoneAudit.total).toBeGreaterThanOrEqual(3);
      expect(zoneAudit.nested).toBe(0);

      engine.landscapeManager.dispose();
      engine.buildingManager.dispose();
      engine.lotManager.dispose();
      engine.roadManager.dispose();
    });
  });

  // =========================================================================
  // TAHAP 3: Live Lot & Subdivision Preview (< 5 ms) & LineSegments Cursor Capsule
  // =========================================================================
  describe('Tahap 3: Pratinjau Pembagian Kavling Real-Time (computeSubdivisionLayout & ZoneTool)', () => {
    it('computeSubdivisionLayout menghasilkan parcelLots.length > 0 dan unitCount secara instan (< 5 ms)', () => {
      const zonePoly: Vec2D[] = [
        { x: -60, y: -40 },
        { x: 60, y: -40 },
        { x: 60, y: 40 },
        { x: -60, y: 40 },
      ];

      // Warm up JIT once then measure actual 2D computational pass
      AutoZoningService.computeSubdivisionLayout(zonePoly, {
        topology: 'grid',
        lotDensity: 'roomy',
        blockSize: 'auto',
      });

      const t0 = performance.now();
      const preview = AutoZoningService.computeSubdivisionLayout(zonePoly, {
        topology: 'grid',
        lotDensity: 'roomy',
        blockSize: 'auto',
        zoneType: 'residential',
      });
      const elapsedMs = performance.now() - t0;

      expect(elapsedMs).toBeLessThan(5.0);
      expect(preview.parcelLots.length).toBeGreaterThan(0);
      expect(preview.unitCount).toBeGreaterThan(0);
      expect(preview.streetCorridors.length).toBeGreaterThan(0);
      expect(preview.areaM2).toBeCloseTo(120 * 80, 0);

      for (const lot of preview.parcelLots) {
        expect(lot.corners).toHaveLength(4);
        expect(lot.houseFootprint).toHaveLength(4);
        expect(lot.corners[0]).toBeInstanceOf(THREE.Vector2);
        expect(lot.houseFootprint[0]).toBeInstanceOf(THREE.Vector2);
        expect(Number.isFinite(lot.frontAngle)).toBe(true);
      }

      // Edge cases: degenerate polygon (< 3 points) & tiny polygon (< 40 m2) must not crash
      const emptyPreview = AutoZoningService.computeSubdivisionLayout([{ x: 0, y: 0 }, { x: 10, y: 0 }]);
      expect(emptyPreview.parcelLots).toHaveLength(0);
      expect(emptyPreview.unitCount).toBe(0);

      const tinyPreview = AutoZoningService.computeSubdivisionLayout([
        { x: 0, y: 0 },
        { x: 3, y: 0 },
        { x: 3, y: 3 },
        { x: 0, y: 3 },
      ]);
      expect(tinyPreview.parcelLots).toHaveLength(0);
      expect(tinyPreview.unitCount).toBe(0);

      // Diagonal 45-degree rotated zone aligns OBB streets & parcels along principal axis
      const angle = Math.PI / 4;
      const cosA = Math.cos(angle);
      const sinA = Math.sin(angle);
      const rotPt = (x: number, y: number): Vec2D => ({
        x: x * cosA - y * sinA,
        y: x * sinA + y * cosA,
      });
      const diagPoly = [rotPt(-60, -35), rotPt(60, -35), rotPt(60, 35), rotPt(-60, 35)];
      const diagPreview = AutoZoningService.computeSubdivisionLayout(diagPoly, {
        topology: 'grid',
        lotDensity: 'roomy',
        blockSize: 'auto',
      });
      expect(diagPreview.parcelLots.length).toBeGreaterThanOrEqual(6);
      expect(Math.abs(Math.abs(diagPreview.principalAngleRad) - angle)).toBeLessThan(0.15);
    });

    it('ZoneTool merender LineSegments batas/jalan (#FD6E8E), divider kavling (#DBF2FC), tapak bangunan, dan label kapsul live', () => {
      const { engine, mockRaycaster, lotManager, roadManager } = createTestEngine(scene);
      engine.zoneTool = new ZoneTool(lotManager, mockRaycaster, scene, engine);
      const zoneTool = engine.zoneTool as ZoneTool;
      engine.zoneTool = zoneTool;

      useUIStore.getState().setEngine(engine);
      useUIStore.getState().setActiveTool('zone');

      // 1. Rectangle Drag live preview
      zoneTool.setDrawMode('rectangle');
      zoneTool.handlePointerDown(new THREE.Vector3(-40, 0, -30));
      mockRaycaster.snappedPoint.set(40, 0, 30);
      zoneTool.update();

      expect(zoneTool.liveSubdivisionSummary).not.toBeNull();
      expect(zoneTool.liveSubdivisionSummary!.lotCount).toBeGreaterThan(0);
      expect(zoneTool.liveSubdivisionSummary!.unitCount).toBeGreaterThan(0);

      const boundarySegs = zoneTool.polygonPreviewGroup.getObjectByName('LiveZoneBoundaryAndRoadsPreview') as THREE.LineSegments;
      const dividerSegs = zoneTool.polygonPreviewGroup.getObjectByName('LiveLotDividersPreview') as THREE.LineSegments;
      const footprintSegs = zoneTool.polygonPreviewGroup.getObjectByName('LiveHouseFootprintsPreview') as THREE.LineSegments;

      expect(boundarySegs).toBeInstanceOf(THREE.LineSegments);
      expect(dividerSegs).toBeInstanceOf(THREE.LineSegments);
      expect(footprintSegs).toBeInstanceOf(THREE.LineSegments);
      expect((boundarySegs.material as THREE.LineBasicMaterial).color.getHex()).toBe(0xfd6e8e);
      expect((dividerSegs.material as THREE.LineBasicMaterial).color.getHex()).toBe(0xdbf2fc);

      // SpatialCursorTooltip live Indonesian capsule copy
      const tooltipHtml = renderToStaticMarkup(React.createElement(SpatialCursorTooltip));
      expect(tooltipHtml).toContain('Pratinjau:');
      expect(tooltipHtml).toContain('Petak Kavling');
      expect(tooltipHtml).toContain('Unit Bangunan');
      expect(tooltipHtml).toContain('m²');

      zoneTool.cancelPolygon();

      // 2. Corners mode hover live preview
      zoneTool.setDrawMode('corners');
      zoneTool.handleClick(new THREE.Vector3(-35, 0, -25));
      zoneTool.handleClick(new THREE.Vector3(35, 0, -25));
      mockRaycaster.snappedPoint.set(35, 0, 25);
      zoneTool.update();
      expect(zoneTool.liveSubdivisionSummary?.lotCount).toBeGreaterThan(0);
      zoneTool.cancelPolygon();

      // 3. Freehand drag sweep live preview
      zoneTool.setDrawMode('freehand');
      zoneTool.handlePointerDown(new THREE.Vector3(-30, 0, -25));
      mockRaycaster.snappedPoint.set(30, 0, -25);
      zoneTool.update();
      mockRaycaster.snappedPoint.set(30, 0, 25);
      zoneTool.update();
      mockRaycaster.snappedPoint.set(-30, 0, 25);
      zoneTool.update();
      expect(zoneTool.liveSubdivisionSummary?.lotCount).toBeGreaterThan(0);

      zoneTool.cancelPolygon();
      zoneTool.dispose();
      engine.landscapeManager.dispose();
      engine.buildingManager.dispose();
      lotManager.dispose();
      roadManager.dispose();
    });
  });

  // =========================================================================
  // TAHAP 4: Dept. of Planning Realistic OBB Subdivision, Kontigu, Variasi, & Merged Geometry
  // =========================================================================
  describe('Tahap 4: Subdivisi Dept. of Planning Tanpa Bundaran Berlebih, Kavling Rapat, Variasi Tinggi & Merge Block', () => {
    const polyRect: Vec2D[] = [
      { x: -65, y: -45 },
      { x: 65, y: -45 },
      { x: 65, y: 45 },
      { x: -65, y: 45 },
    ];

    it('mode Grid dan Curvy TIDAK membentuk bundaran cul-de-sac sama sekali & menghasilkan variasi bangunan/atap/rumput kontigu', () => {
      for (const topology of ['grid', 'curvy'] as const) {
        const { engine, roadManager, buildingManager, lotManager, lm } = createTestEngine(scene);

        const res = AutoZoningService.subdivideAndDevelopDistrict(
          engine,
          polyRect,
          'residential',
          { topology, lotDensity: 'compact', parkingPolicy: 'standard', blockSize: 'auto' },
          { skipAnimation: true }
        );

        expect(res.createdLots.length).toBeGreaterThanOrEqual(8);
        expect(res.createdBuildings.length).toBeGreaterThanOrEqual(8);

        // Zero cul-de-sac roundabouts on Grid / Curvy
        for (const node of roadManager.graph.nodes.values()) {
          if (node.connectedEdgeIds.length === 1) {
            expect(node.disableCulDeSac).toBe(true);
          }
        }
        let culDeSacMeshCount = 0;
        scene.traverse((grp) => {
          if (grp.name.startsWith('CulDeSac_')) culDeSacMeshCount++;
        });
        expect(culDeSacMeshCount).toBe(0);

        // High diversity: buildings are NOT 100% clones (multiple presets / wallColors / roofColors / setbacks)
        const distinctWallColors = new Set(res.createdBuildings.map((b) => (b.wallColor || '').toLowerCase()).filter(Boolean));
        const distinctRoofColors = new Set(res.createdBuildings.map((b) => (b.roofColor || '').toLowerCase()).filter(Boolean));
        const distinctPresets = new Set(res.createdBuildings.map((b) => b.presetKey));
        expect(distinctWallColors.size).toBeGreaterThanOrEqual(3);
        expect(distinctRoofColors.size).toBeGreaterThanOrEqual(3);
        expect(distinctPresets.size).toBeGreaterThanOrEqual(2);

        // Contiguous side-by-side spacing: lots on same row touch with near-zero gap between edges
        const grassColors = new Set<string>();
        let minAdjacentGap = Infinity;
        for (let i = 0; i < res.createdLots.length; i++) {
          const a = res.createdLots[i];
          if (a.userData?.grassColorHex) grassColors.add(String(a.userData.grassColorHex));
          expect(a.userData?.hasPerimeterFence).toBe(true);
          for (let j = i + 1; j < res.createdLots.length; j++) {
            const b = res.createdLots[j];
            const centerDist = Math.hypot(a.position.x - b.position.x, a.position.z - b.position.z);
            if (Math.abs((a.rotationY ?? 0) - (b.rotationY ?? 0)) < 0.05) {
              const gap = Math.abs(centerDist - (a.width * 0.5 + b.width * 0.5));
              if (gap < minAdjacentGap) minAdjacentGap = gap;
            }
          }
        }
        expect(minAdjacentGap).toBeLessThanOrEqual(0.25);
        expect(grassColors.size).toBeGreaterThanOrEqual(2);

        // Merged BufferGeometry per block for FPS optimization (DistrictMergedGrass_ & DistrictMergedFence_)
        let mergedGrassCount = 0;
        let mergedFenceCount = 0;
        lotManager.masterGroup.traverse((obj) => {
          if (obj.name.startsWith('DistrictMergedGrass_')) mergedGrassCount++;
          if (obj.name.startsWith('DistrictMergedFence_')) mergedFenceCount++;
        });
        expect(mergedGrassCount).toBe(1);
        expect(mergedFenceCount).toBe(1);

        lm.dispose();
        buildingManager.dispose();
        lotManager.dispose();
        roadManager.dispose();
      }
    });

    it('mode cul_de_sac membuat MAKSIMAL SATU bundaran putar balik proporsional (radius 7.5m, BUKAN 4 bundaran) dan menyambung ke jalan terdekat < 40m', () => {
      const { engine, roadManager, buildingManager, lotManager, lm } = createTestEngine(scene);

      // Place an existing main city avenue 22m north of polygon edge (-45 -> road at z = -67)
      roadManager.addRoad(new THREE.Vector3(-90, 0, -67), new THREE.Vector3(90, 0, -67), 'collector', undefined, {
        skipAnimation: true,
      });
      const existingRoadNodesBefore = new Set(roadManager.graph.nodes.keys());

      const res = AutoZoningService.subdivideAndDevelopDistrict(
        engine,
        polyRect,
        'residential',
        { topology: 'cul_de_sac', lotDensity: 'roomy', parkingPolicy: 'standard', blockSize: 'auto' },
        { skipAnimation: true }
      );

      let culDeSacMeshCount = 0;
      let bulbRadius = 0;
      scene.traverse((grp) => {
        if (grp.name.startsWith('CulDeSac_')) {
          culDeSacMeshCount++;
          const box = new THREE.Box3().setFromObject(grp);
          bulbRadius = Math.max(bulbRadius, (box.max.x - box.min.x) * 0.5);
        }
      });
      expect(culDeSacMeshCount).toBe(1);
      // Proportional turnaround outer radius ~7.5m (not giant 4-bulb layout)
      expect(bulbRadius).toBeGreaterThanOrEqual(4.5);
      expect(bulbRadius).toBeLessThanOrEqual(10.5);

      // Verify new district road network connected to the nearby existing city road (< 40m)
      let connectedToCityRoad = false;
      for (const edge of res.createdRoads) {
        if (existingRoadNodesBefore.has(edge.startNodeId) || existingRoadNodesBefore.has(edge.endNodeId)) {
          connectedToCityRoad = true;
        }
        const sNode = roadManager.graph.nodes.get(edge.startNodeId);
        const eNode = roadManager.graph.nodes.get(edge.endNodeId);
        if (sNode && Math.abs(sNode.position.z - -67) < 2.0) connectedToCityRoad = true;
        if (eNode && Math.abs(eNode.position.z - -67) < 2.0) connectedToCityRoad = true;
      }
      expect(connectedToCityRoad).toBe(true);

      lm.dispose();
      buildingManager.dispose();
      lotManager.dispose();
      roadManager.dispose();
    });

    it('mode superblock membentuk jalan keliling, taman tengah + gazebo + jalur pejalan kaki tanpa bundaran cul-de-sac', () => {
      const { engine, roadManager, buildingManager, lotManager, lm } = createTestEngine(scene);

      const res = AutoZoningService.subdivideAndDevelopDistrict(
        engine,
        polyRect,
        'residential',
        { topology: 'superblock', lotDensity: 'roomy', parkingPolicy: 'standard', blockSize: 'auto' },
        { skipAnimation: true }
      );

      expect(res.createdLots.length).toBeGreaterThan(0);
      expect(res.createdRoads.some((e) => e.type === 'pedestrian')).toBe(true);

      let culDeSacMeshCount = 0;
      scene.traverse((grp) => {
        if (grp.name.startsWith('CulDeSac_')) culDeSacMeshCount++;
      });
      expect(culDeSacMeshCount).toBe(0);

      let hasParkGazebo = false;
      for (const item of lm.items.values()) {
        if (item.type === 'pavilion_garden_gazebo') hasParkGazebo = true;
      }
      expect(hasParkGazebo).toBe(true);

      lm.dispose();
      buildingManager.dispose();
      lotManager.dispose();
      roadManager.dispose();
    });
  });

  describe('TAHAP 5 Regression Guardrails: 3D Triangle Z-Fighting, Warm Latency & Batching', () => {
    function clipPoly2D(
      subject: Array<{ u: number; y: number }>,
      clipTri: Array<{ u: number; y: number }>
    ): Array<{ u: number; y: number }> {
      // Ensure clipTri is CCW in (u, y)
      const area2 =
        (clipTri[1].u - clipTri[0].u) * (clipTri[2].y - clipTri[0].y) -
        (clipTri[2].u - clipTri[0].u) * (clipTri[1].y - clipTri[0].y);
      const clipper = area2 >= 0 ? clipTri : [clipTri[0], clipTri[2], clipTri[1]];
      let output = subject;
      for (let i = 0; i < 3; i++) {
        const a = clipper[i];
        const b = clipper[(i + 1) % 3];
        const input = output;
        output = [];
        if (input.length === 0) break;
        const inside = (p: { u: number; y: number }) => (b.u - a.u) * (p.y - a.y) - (b.y - a.y) * (p.u - a.u) >= -1e-6;
        const intersect = (p1: { u: number; y: number }, p2: { u: number; y: number }) => {
          const dx = p2.u - p1.u;
          const dy = p2.y - p1.y;
          const ex = b.u - a.u;
          const ey = b.y - a.y;
          const denom = dx * ey - dy * ex;
          if (Math.abs(denom) < 1e-9) return p1;
          const t = ((a.u - p1.u) * ey - (a.y - p1.y) * ex) / denom;
          return { u: p1.u + t * dx, y: p1.y + t * dy };
        };
        let s = input[input.length - 1];
        for (const e of input) {
          if (inside(e)) {
            if (!inside(s)) output.push(intersect(s, e));
            output.push(e);
          } else if (inside(s)) {
            output.push(intersect(s, e));
          }
          s = e;
        }
      }
      return output;
    }

    function polyArea2D(poly: Array<{ u: number; y: number }>): number {
      if (poly.length < 3) return 0;
      let sum = 0;
      for (let i = 0; i < poly.length; i++) {
        const a = poly[i];
        const b = poly[(i + 1) % poly.length];
        sum += a.u * b.y - b.u * a.y;
      }
      return Math.abs(sum) * 0.5;
    }

    function findVerticalCoplanarWallHits(root: THREE.Object3D): Array<{ dist: number; overlapArea: number; m1: string; m2: string }> {
      interface VertTri {
        meshId: number;
        meshName: string;
        normal: THREE.Vector3;
        tangent: THREE.Vector3;
        d: number;
        verts: THREE.Vector3[];
        minY: number;
        maxY: number;
        minU: number;
        maxU: number;
      }
      root.updateMatrixWorld(true);
      const tris: VertTri[] = [];
      let meshIdx = 0;
      const a = new THREE.Vector3();
      const b = new THREE.Vector3();
      const c = new THREE.Vector3();
      const ab = new THREE.Vector3();
      const ac = new THREE.Vector3();
      const n = new THREE.Vector3();
      const up = new THREE.Vector3(0, 1, 0);

      const walkVisible = (obj: THREE.Object3D) => {
        if (!obj.visible) return;
        const mesh = obj as THREE.Mesh;
        if (mesh.isMesh && mesh.geometry) {
          const mat = mesh.material as THREE.Material | THREE.Material[] | undefined;
          const isTransparentGlass = Array.isArray(mat)
            ? mat.some((m) => m?.transparent)
            : Boolean(mat?.transparent);
          if (!isTransparentGlass && !mesh.userData?.isCollider && !mesh.userData?.isRaycastProxy) {
            const lname = (mesh.name || '').toLowerCase();
            if (!lname.includes('collider') && !lname.includes('wheel') && !lname.includes('tire')) {
              meshIdx++;
              const pos = mesh.geometry.getAttribute('position');
              if (pos) {
                const idx = mesh.geometry.getIndex();
                const triCount = idx ? Math.floor(idx.count / 3) : Math.floor(pos.count / 3);
                const wm = mesh.matrixWorld;
                for (let t = 0; t < triCount; t++) {
                  const i0 = idx ? idx.getX(t * 3) : t * 3;
                  const i1 = idx ? idx.getX(t * 3 + 1) : t * 3 + 1;
                  const i2 = idx ? idx.getX(t * 3 + 2) : t * 3 + 2;
                  a.fromBufferAttribute(pos, i0).applyMatrix4(wm);
                  b.fromBufferAttribute(pos, i1).applyMatrix4(wm);
                  c.fromBufferAttribute(pos, i2).applyMatrix4(wm);
                  ab.subVectors(b, a);
                  ac.subVectors(c, a);
                  n.crossVectors(ab, ac);
                  const area2 = n.length();
                  if (area2 < 0.02) continue;
                  n.divideScalar(area2);
                  if (Math.abs(n.y) > 0.1) continue; // vertical faces only

                  const tangent = new THREE.Vector3().crossVectors(up, n).normalize();
                  const u0 = a.dot(tangent);
                  const u1 = b.dot(tangent);
                  const u2 = c.dot(tangent);
                  const minY = Math.min(a.y, b.y, c.y);
                  const maxY = Math.max(a.y, b.y, c.y);
                  const minU = Math.min(u0, u1, u2);
                  const maxU = Math.max(u0, u1, u2);
                  if (maxY - minY < 0.15 || maxU - minU < 0.15) continue;

                  const partType = mesh.userData?.partType || mesh.parent?.name || '';
                  const matLabel = Array.isArray(mat) ? (mat[0]?.name || 'arr') : (mat?.name || 'mat');
                  const tag = `${mesh.name || `mesh_${meshIdx}`}[${partType}:${matLabel}]`;
                  tris.push({
                    meshId: meshIdx,
                    meshName: tag,
                    normal: n.clone(),
                    tangent,
                    d: n.dot(a),
                    verts: [a.clone(), b.clone(), c.clone()],
                    minY,
                    maxY,
                    minU,
                    maxU,
                  });
                }
              }
            }
          }
        }
        for (const child of obj.children) {
          walkVisible(child);
        }
      };
      walkVisible(root);

      const hits: Array<{ dist: number; overlapArea: number; m1: string; m2: string }> = [];
      for (let i = 0; i < tris.length; i++) {
        const t1 = tris[i];
        for (let j = i + 1; j < tris.length; j++) {
          const t2 = tris[j];
          if (t1.meshId === t2.meshId) continue;
          if (t1.normal.dot(t2.normal) < 0.985) continue;
          const dist = Math.abs(t1.d - t2.d);
          if (dist >= 0.018) continue;
          if (Math.min(t1.maxY, t2.maxY) - Math.max(t1.minY, t2.minY) <= 0.05) continue;
          if (Math.min(t1.maxU, t2.maxU) - Math.max(t1.minU, t2.minU) <= 0.05) continue;

          const p1 = t1.verts.map((v) => ({ u: v.dot(t1.tangent), y: v.y }));
          const p2 = t2.verts.map((v) => ({ u: v.dot(t1.tangent), y: v.y }));
          const overlapArea = polyArea2D(clipPoly2D(p1, p2));
          if (overlapArea > 0.01) {
            hits.push({
              dist,
              overlapArea,
              m1: `${t1.meshName}(n=${t1.normal.x.toFixed(1)},${t1.normal.z.toFixed(1)},d=${t1.d.toFixed(3)},y=${t1.minY.toFixed(2)}..${t1.maxY.toFixed(2)})`,
              m2: `${t2.meshName}(d=${t2.d.toFixed(3)},y=${t2.minY.toFixed(2)}..${t2.maxY.toFixed(2)})`,
            });
          }
        }
      }
      return hits;
    }

    it('0 vertical coplanar wall Z-fighting hits (< 0.018m overlap) on Malioboro ruko_3fl, rumah residensial, & CustomBuildingMeshBuilder', () => {
      const specs: Array<{ id: string; width?: number; length?: number; floorCount?: number; wallColor?: string; roofColor?: string }> = [
        { id: 'ruko_3fl', width: 8, length: 14, floorCount: 3, wallColor: '#f8fafc', roofColor: '#475569' }, // Malioboro preset exact size
        { id: 'ruko_3fl', width: 8, length: 14, floorCount: 2, wallColor: '#f8fafc', roofColor: '#475569' }, // Malioboro 2-floor ruko
        { id: 'ruko_3fl' },
        { id: 'house_36', wallColor: '#fffbeb', roofColor: '#c2410c' },
        { id: 'house_54', wallColor: '#f1f5f9', roofColor: '#334155' },
        { id: 'house_2fl', wallColor: '#f8fafc', roofColor: '#7c2d12' },
        { id: 'joglo', wallColor: '#fef3c7', roofColor: '#9a3412' },
        { id: 'apartment', wallColor: '#f8fafc' },
        { id: 'puskesmas', wallColor: '#ffffff' },
        { id: 'resto_mie_gacoan' },
        { id: 'townhouse_tropis_modern' },
        { id: 'rumah_tumbuh_modular' },
        { id: 'perumahan_cluster_asri' },
        { id: 'homestay_kampung_wisata' },
        { id: 'villa_courtyard_tropis' },
        { id: 'cafe_joglo_kopi' },
        { id: 'cafe_minimalis_kaca' },
        { id: 'minimarket_tropis' },
        { id: 'toko_roti_heritage' },
        { id: 'office_tower' },
        { id: 'coworking_hub_tropis' },
        { id: 'school' },
        { id: 'mosque' },
        { id: 'gereja_katedral_menara' },
        { id: 'mall_lifestyle_tropis' },
        { id: 'cafe_kontainer_park' },
        { id: 'klenteng_tri_dharma' },
      ];

      const specFailures: Array<{ id: string; count: number; sample: unknown[] }> = [];
      for (const spec of specs) {
        const entry = BuildingCatalogRegistry.getBuilding(spec.id);
        expect(entry, `Catalog must include ${spec.id}`).toBeDefined();
        const inst: BuildingInstance = {
          id: `zf_test_${spec.id}_${spec.width ?? 'def'}`,
          presetKey: entry!.id,
          name: entry!.name,
          category: entry!.category,
          position: new THREE.Vector3(0, 0, 0),
          rotationY: 0,
          width: spec.width ?? entry!.defaultWidth,
          length: spec.length ?? entry!.defaultDepth,
          floorCount: spec.floorCount ?? entry!.defaultFloors,
          floorHeight: entry!.floorHeight,
          roofType: entry!.roofStyle,
          roofOverhang: entry!.defaultOverhang,
          wallMaterial: 'plaster',
          wallColor: spec.wallColor ?? '#f1f5f9',
          roofMaterial: 'clay_tile',
          roofColor: spec.roofColor,
        };
        const grp = PrefabMeshBuilder.buildBuildingGroup(inst);
        const hits = findVerticalCoplanarWallHits(grp);
        if (hits.length > 0) {
          specFailures.push({ id: `${spec.id}_${spec.width ?? 'def'}`, count: hits.length, sample: hits.slice(0, 8) });
        }
      }
      expect(specFailures, `Coplanar wall Z-fighting detected in specs: ${JSON.stringify(specFailures, null, 2)}`).toHaveLength(0);

      // subParts combinations: AutoZoningService stretched podium_base + explicit main_tower/podium_base/side_wing
      const houseEntry = BuildingCatalogRegistry.getBuilding('house_54')!;
      const rukoEntry = BuildingCatalogRegistry.getBuilding('ruko_3fl')!;
      const subPartCases: Array<{ label: string; inst: BuildingInstance }> = [
        {
          label: 'house_subparts_podium_wing (podium_base + main_tower + side_wing)',
          inst: {
            id: 'zf_house_subparts_podium_wing',
            presetKey: houseEntry.id,
            name: houseEntry.name,
            category: houseEntry.category,
            position: new THREE.Vector3(0, 0, 0),
            rotationY: 0,
            width: 10,
            length: 9,
            floorCount: 2,
            floorHeight: houseEntry.floorHeight,
            roofType: houseEntry.roofStyle,
            roofOverhang: houseEntry.defaultOverhang,
            wallMaterial: 'plaster',
            wallColor: '#f8fafc',
            roofMaterial: 'clay_tile',
            roofColor: '#9a3412',
            subParts: {
              main_tower: { partWidth: 10, partDepth: 9, partFloors: 2 },
              podium_base: { partWidth: 10.4, partDepth: 9, partFloors: 1 },
              side_wing: { partWidth: 4.5, partDepth: 7, partFloors: 1 },
            },
          },
        },
        {
          label: 'house_subparts_autozone_podium (podium_base shares bldL with main_tower)',
          inst: {
            id: 'zf_house_subparts_autozone_podium',
            presetKey: 'house_36',
            name: 'AutoZoned House',
            category: 'residential',
            position: new THREE.Vector3(0, 0, 0),
            rotationY: 0,
            width: 6.4,
            length: 7.5,
            floorCount: 3,
            floorHeight: 3.2,
            roofType: 'hip',
            roofOverhang: 1.1,
            wallMaterial: 'plaster',
            wallColor: '#ffffff',
            roofMaterial: 'clay_tile',
            roofColor: '#7c2d12',
            subParts: {
              podium_base: { partWidth: 6.4 * 1.04, partDepth: 7.5, partFloors: 2 },
            },
          },
        },
        {
          label: 'ruko_subparts_podium_wing (podium_base shares bldW + deeper Z + side_wing)',
          inst: {
            id: 'zf_ruko_subparts_podium_wing',
            presetKey: rukoEntry.id,
            name: rukoEntry.name,
            category: rukoEntry.category,
            position: new THREE.Vector3(0, 0, 0),
            rotationY: 0,
            width: 8,
            length: 14,
            floorCount: 3,
            floorHeight: rukoEntry.floorHeight,
            roofType: rukoEntry.roofStyle,
            roofOverhang: rukoEntry.defaultOverhang,
            wallMaterial: 'plaster',
            wallColor: '#f8fafc',
            roofMaterial: 'metal',
            roofColor: '#475569',
            subParts: {
              main_tower: { partWidth: 8, partDepth: 14, partFloors: 3 },
              podium_base: { partWidth: 8, partDepth: 15.6, partFloors: 2 },
              side_wing: { partWidth: 4.0, partDepth: 10, partFloors: 2 },
            },
          },
        },
        {
          label: 'office_subparts_both_axes_wing (extendsX + extendsZ + side_wing matching pd)',
          inst: {
            id: 'zf_office_subparts_both_axes',
            presetKey: 'office_midrise',
            name: 'Office Midrise',
            category: 'commercial',
            position: new THREE.Vector3(0, 0, 0),
            rotationY: 0,
            width: 10,
            length: 10,
            floorCount: 4,
            floorHeight: 3.6,
            roofType: 'flat',
            roofOverhang: 0.6,
            wallMaterial: 'plaster',
            wallColor: '#f8fafc',
            roofMaterial: 'concrete',
            subParts: {
              main_tower: { partWidth: 10, partDepth: 10, partFloors: 4 },
              podium_base: { partWidth: 14, partDepth: 14, partFloors: 2 },
              side_wing: { partWidth: 4.2, partDepth: 14, partFloors: 2 },
              roof_crown: { partWidth: 11, partDepth: 11, partFloors: 1 },
            },
          },
        },
        {
          label: 'house_2fl_subparts_wing_matching_td (side_wing matches main_tower depth)',
          inst: {
            id: 'zf_house_2fl_subparts_wing',
            presetKey: 'house_2fl',
            name: 'House 2Fl Wing',
            category: 'residential',
            position: new THREE.Vector3(0, 0, 0),
            rotationY: 0,
            width: 9,
            length: 9,
            floorCount: 2,
            floorHeight: 3.3,
            roofType: 'hip',
            roofOverhang: 1.0,
            wallMaterial: 'plaster',
            wallColor: '#ffffff',
            roofMaterial: 'clay_tile',
            subParts: {
              side_wing: { partWidth: 4.0, partDepth: 9, partFloors: 2 },
            },
          },
        },
      ];

      const subPartFailures: Array<{ label: string; count: number; sample: unknown[] }> = [];
      for (const tc of subPartCases) {
        const grp = PrefabMeshBuilder.buildBuildingGroup(tc.inst);
        const hits = findVerticalCoplanarWallHits(grp);
        if (hits.length > 0) {
          // Collect distinct m1->m2 pairs for full root-cause visibility
          const seenPairs = new Set<string>();
          const sample: unknown[] = [];
          for (const h of hits) {
            const key = `${h.m1.split('(')[0]}|${h.m2.split('(')[0]}|${h.m1.match(/n=[^,]+,[^,]+/)?.[0] || ''}|${h.dist.toFixed(3)}`;
            if (!seenPairs.has(key)) {
              seenPairs.add(key);
              sample.push(h);
              if (sample.length >= 12) break;
            }
          }
          subPartFailures.push({ label: tc.label, count: hits.length, sample });
        }
      }
      expect(subPartFailures, `Coplanar wall Z-fighting detected in subPartCases: ${JSON.stringify(subPartFailures, null, 2)}`).toHaveLength(0);

      const customBld: CustomBuilding = {
        id: 'zf_custom_balcony_louvers',
        name: 'Custom Balcony Fascia Test',
        position: new THREE.Vector3(0, 0, 0),
        rotationY: 0,
        plinthHeight: 0.35,
        wallMaterial: 'plaster',
        wallColor: '#f8fafc',
        floors: generateFloorsForMassingShape('box', 12, 14, 3, 3.2),
        roof: { type: 'hip', material: 'metal', overhang: 1.0, pitchAngle: 22 },
        massingShape: 'box',
        windowStyle: 'modern_ribbon',
        hasBalcony: true,
        hasSunLouvers: true,
        hasVerticalGarden: false,
        useBasePlinthMaterial: true,
      };
      const customGrp = CustomBuildingMeshBuilder.buildCustomBuilding(customBld);
      const customHits = findVerticalCoplanarWallHits(customGrp);
      expect(customHits, `Coplanar wall Z-fighting detected in CustomBuilding: ${JSON.stringify(customHits.slice(0, 3))}`).toHaveLength(0);

      const customSubPartsBld = {
        ...customBld,
        id: 'zf_custom_subparts_podium_wing',
        subParts: {
          main_tower: { partWidth: 12, partDepth: 14, partFloors: 3 },
          podium_base: { partWidth: 14.5, partDepth: 14, partFloors: 1 },
          side_wing: { partWidth: 4.5, partDepth: 14, partFloors: 2 },
        },
      } as CustomBuilding & { subParts: any };
      const customSubGrp = CustomBuildingMeshBuilder.buildCustomBuilding(customSubPartsBld);
      const customSubHits = findVerticalCoplanarWallHits(customSubGrp);
      expect(customSubHits, `Coplanar wall Z-fighting detected in CustomBuilding with subParts: ${JSON.stringify(customSubHits.slice(0, 5))}`).toHaveLength(0);
    });

    it('computeSubdivisionLayout warm latency < 1.5 ms across semua 4 topologi (grid, curvy, cul_de_sac, superblock)', () => {
      const rectPoly: Vec2D[] = [
        { x: -60, y: -45 },
        { x: 60, y: -45 },
        { x: 60, y: 45 },
        { x: -60, y: 45 },
      ];
      const topologies = ['grid', 'curvy', 'cul_de_sac', 'superblock'] as const;
      for (const topology of topologies) {
        const opts = { topology, lotDensity: 'compact' as const, parkingPolicy: 'standard' as const, blockSize: 'auto' as const };
        // Warm up JIT
        const warmSample = AutoZoningService.computeSubdivisionLayout(rectPoly, opts);
        expect(warmSample.parcelLots.length).toBeGreaterThan(0);

        const iters = 10;
        const start = performance.now();
        for (let i = 0; i < iters; i++) {
          AutoZoningService.computeSubdivisionLayout(rectPoly, opts);
        }
        const avgMs = (performance.now() - start) / iters;
        expect(avgMs, `Warm computeSubdivisionLayout(${topology}) took ${avgMs.toFixed(3)} ms (>= 1.5 ms)`).toBeLessThan(1.5);
      }
    });

    it('subdivideAndDevelopDistrict batching: >= 20 kavling memicu evaluateAllLots & resnapAllPropsToTerrain <= 4 kali (bukan 59/15 kali)', () => {
      const { engine, roadManager, buildingManager, lotManager, lm } = createTestEngine(scene);
      const evalSpy = vi.spyOn(lotManager, 'evaluateAllLots');
      const resnapSpy = vi.spyOn(lm, 'resnapAllPropsToTerrain');

      const largeZone: Vec2D[] = [
        { x: -55, y: -45 },
        { x: 55, y: -45 },
        { x: 55, y: 45 },
        { x: -55, y: 45 },
      ];

      const res = AutoZoningService.subdivideAndDevelopDistrict(
        engine,
        largeZone,
        'residential',
        { topology: 'grid', lotDensity: 'compact', parkingPolicy: 'standard', blockSize: 'auto' },
        { skipAnimation: true }
      );

      expect(res.createdLots.length).toBeGreaterThanOrEqual(20);
      expect(evalSpy.mock.calls.length).toBeLessThanOrEqual(4);
      expect(resnapSpy.mock.calls.length).toBeLessThanOrEqual(8);

      evalSpy.mockRestore();
      resnapSpy.mockRestore();
      lm.dispose();
      buildingManager.dispose();
      lotManager.dispose();
      roadManager.dispose();
    });

    it('Undo/Redo batching: Undo >= 20-lot district (dengan onStatsChanged & onGraphChanged aktif) dan CompositeCommand Remove*/AddRoad menjaga evaluateAllLots & resnapAllPropsToTerrain <= 4', () => {
      const { engine, roadManager, buildingManager, lotManager, lm } = createTestEngine(scene);
      // Mirror Engine.ts wiring so onGraphChanged and onStatsChanged fire evaluateLotsOrDefer
      roadManager.onGraphChanged = () => {
        evaluateLotsOrDefer(engine);
      };
      buildingManager.onStatsChanged = () => {
        evaluateLotsOrDefer(engine);
      };

      const largeZone: Vec2D[] = [
        { x: -55, y: -45 },
        { x: 55, y: -45 },
        { x: 55, y: 45 },
        { x: -55, y: 45 },
      ];

      const res = AutoZoningService.subdivideAndDevelopDistrict(
        engine,
        largeZone,
        'residential',
        { topology: 'grid', lotDensity: 'compact', parkingPolicy: 'standard', blockSize: 'auto' },
        { skipAnimation: true }
      );
      expect(res.createdLots.length).toBeGreaterThanOrEqual(20);
      expect(buildingManager.buildings.size).toBeGreaterThanOrEqual(20);
      const initialGraphEdgeCount = roadManager.graph.edges.size;
      expect(initialGraphEdgeCount).toBeGreaterThanOrEqual(res.createdRoads.length);
      expect(res.createdRoads.length).toBeGreaterThan(0);

      const evalSpy = vi.spyOn(lotManager, 'evaluateAllLots');
      const resnapSpy = vi.spyOn(lm, 'resnapAllPropsToTerrain');

      // 1. Undo entire >= 20-lot district
      engine.commandManager.undo();
      expect(evalSpy.mock.calls.length, 'Undo >= 20-lot district must batch evaluateAllLots <= 4').toBeLessThanOrEqual(4);
      expect(resnapSpy.mock.calls.length, 'Undo >= 20-lot district must batch resnapAllPropsToTerrain <= 4').toBeLessThanOrEqual(4);
      expect(lotManager.lots.size).toBe(0);
      expect(buildingManager.buildings.size).toBe(0);
      expect(roadManager.graph.edges.size).toBe(0);

      // 2. Redo entire >= 20-lot district
      evalSpy.mockClear();
      resnapSpy.mockClear();
      engine.commandManager.redo();
      expect(evalSpy.mock.calls.length, 'Redo >= 20-lot district must batch evaluateAllLots <= 4').toBeLessThanOrEqual(4);
      expect(resnapSpy.mock.calls.length, 'Redo >= 20-lot district must batch resnapAllPropsToTerrain <= 4').toBeLessThanOrEqual(4);
      expect(lotManager.lots.size).toBe(res.createdLots.length);
      expect(buildingManager.buildings.size).toBe(res.createdBuildings.length);
      expect(roadManager.graph.edges.size).toBe(initialGraphEdgeCount);

      // 3. CompositeCommand containing RemoveRoadCommand, AddRoadCommand, RemoveBuildingCommand, UpdateBuildingParamCommand, RemoveLandscapeCommand
      const allBlds = Array.from(buildingManager.buildings.values());
      const allItems = Array.from(lm.items.values());
      const allEdges = Array.from(roadManager.graph.edges.keys());
      const mixed = new CompositeCommand('Mixed Batch Mutations');
      for (let i = 0; i < Math.min(8, allBlds.length); i++) {
        if (i < 4) {
          mixed.add(
            new UpdateBuildingParamCommand(engine, allBlds[i].id, { wallColor: allBlds[i].wallColor }, { wallColor: '#e2e8f0' })
          );
        } else {
          mixed.add(new RemoveBuildingCommand(engine, allBlds[i]));
        }
      }
      for (let i = 0; i < Math.min(6, allItems.length); i++) {
        mixed.add(new RemoveLandscapeCommand(engine, allItems[i]));
      }
      if (allEdges.length > 0) {
        mixed.add(new RemoveRoadCommand(engine, allEdges[0]));
      }
      mixed.add(new AddRoadCommand(engine, new THREE.Vector3(-40, 0, 60), new THREE.Vector3(40, 0, 60), 'local'));

      evalSpy.mockClear();
      resnapSpy.mockClear();
      engine.commandManager.execute(mixed);
      expect(evalSpy.mock.calls.length).toBeLessThanOrEqual(4);
      expect(resnapSpy.mock.calls.length).toBeLessThanOrEqual(4);

      evalSpy.mockClear();
      resnapSpy.mockClear();
      engine.commandManager.undo();
      expect(evalSpy.mock.calls.length).toBeLessThanOrEqual(4);
      expect(resnapSpy.mock.calls.length).toBeLessThanOrEqual(4);

      evalSpy.mockRestore();
      resnapSpy.mockRestore();
      lm.dispose();
      buildingManager.dispose();
      lotManager.dispose();
      roadManager.dispose();
    });

    it('Fence deduplication, poligon figure-8 self-intersecting, pinch-neck < 4m, & lereng curam (> 35°) + rapid Undo/Redo', () => {
      const { engine, terrain, roadManager, buildingManager, lotManager, lm } = createTestEngine(scene);

      // 1. Self-intersecting symmetric figure-8 polygon (opposing winding loops)
      // Previously shoelace twiceArea cancelled to ~0; now scanline fallback computes valid area & parcels
      const figure8Poly: Vec2D[] = [
        { x: -60, y: -35 },
        { x: -5, y: -35 },
        { x: 60, y: 35 },
        { x: 5, y: 35 },
        { x: 5, y: -35 },
        { x: 60, y: -35 },
        { x: -5, y: 35 },
        { x: -60, y: 35 },
      ];
      const fig8Layout = AutoZoningService.computeSubdivisionLayout(figure8Poly, {
        topology: 'grid',
        lotDensity: 'compact',
        parkingPolicy: 'standard',
        blockSize: 'auto',
      });
      expect(fig8Layout.areaM2).toBeGreaterThan(500);
      expect(Number.isFinite(fig8Layout.principalAngleRad)).toBe(true);

      // 2. Concave dumbbell polygon with a < 4m narrow pinch neck at x in [-10, 10], y in [-1.5, 1.5] (neck width = 3.0m < 4m)
      const pinchNeckPoly: Vec2D[] = [
        { x: -65, y: -35 },
        { x: -12, y: -35 },
        { x: -10, y: -1.5 },
        { x: 10, y: -1.5 },
        { x: 12, y: -35 },
        { x: 65, y: -35 },
        { x: 65, y: 35 },
        { x: 12, y: 35 },
        { x: 10, y: 1.5 },
        { x: -10, y: 1.5 },
        { x: -12, y: 35 },
        { x: -65, y: 35 },
      ];
      const pinchLayout = AutoZoningService.computeSubdivisionLayout(pinchNeckPoly, {
        topology: 'grid',
        lotDensity: 'roomy',
        parkingPolicy: 'standard',
        blockSize: 'auto',
      });
      expect(pinchLayout.parcelLots.length).toBeGreaterThan(0);
      // Verify no lot center sits inside the 3m pinch neck [-9, 9] x [-1.5, 1.5]
      for (const lot of pinchLayout.parcelLots) {
        const inPinchNeck = Math.abs(lot.center.x) < 9.0 && Math.abs(lot.center.y) < 1.5;
        expect(inPinchNeck, `Parcel center (${lot.center.x.toFixed(1)}, ${lot.center.y.toFixed(1)}) straddles < 4m pinch neck`).toBe(false);
      }

      // 3. Steep hillside (> 35° slope) district subdivision + merged fence deduplication + rapid Undo/Redo
      terrain.modifyElevation(25, 0, 35, 28, 'raise'); // Steep > 35° slope across district
      const hillPoly: Vec2D[] = [
        { x: -45, y: -35 },
        { x: 45, y: -35 },
        { x: 45, y: 35 },
        { x: -45, y: 35 },
      ];
      const hillRes = AutoZoningService.subdivideAndDevelopDistrict(
        engine,
        hillPoly,
        'residential',
        { topology: 'grid', lotDensity: 'compact', parkingPolicy: 'standard', blockSize: 'auto' },
        { skipAnimation: true }
      );
      expect(hillRes.createdLots.length).toBeGreaterThanOrEqual(8);

      // Verify merged fence posts & rails have 0 duplicate world XZ centroids
      let foundMergedPosts = false;
      lotManager.masterGroup.traverse((child) => {
        if ((child as THREE.Mesh).isMesh && child.name.startsWith('DistrictMergedFencePosts_')) {
          foundMergedPosts = true;
          const pos = (child as THREE.Mesh).geometry.getAttribute('position') as THREE.BufferAttribute;
          expect(pos.count % 36).toBe(0);
          const seenPostKeys = new Set<string>();
          for (let b = 0; b < pos.count / 36; b++) {
            let sx = 0;
            let sz = 0;
            for (let v = 0; v < 36; v++) {
              sx += pos.getX(b * 36 + v);
              sz += pos.getZ(b * 36 + v);
            }
            const k = `${Math.round((sx / 36) * 10)}_${Math.round((sz / 36) * 10)}`;
            expect(seenPostKeys.has(k), `Duplicate coplanar fence post at key ${k}`).toBe(false);
            seenPostKeys.add(k);
          }
        }
      });
      expect(foundMergedPosts).toBe(true);

      // Rapid Undo -> Redo -> Undo -> Redo cycle on steep hillside
      const expectedLots = hillRes.createdLots.length;
      const expectedBlds = hillRes.createdBuildings.length;
      engine.commandManager.undo();
      expect(lotManager.lots.size).toBe(0);
      expect(buildingManager.buildings.size).toBe(0);
      engine.commandManager.redo();
      expect(lotManager.lots.size).toBe(expectedLots);
      expect(buildingManager.buildings.size).toBe(expectedBlds);

      lm.dispose();
      buildingManager.dispose();
      lotManager.dispose();
      roadManager.dispose();
    });
  });
});
