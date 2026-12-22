import { describe, it, expect, beforeEach, vi } from 'vitest';
import * as THREE from 'three';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import * as fs from 'fs';
import * as path from 'path';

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

import { Terrain } from '../src/world/Terrain';
import { RoadManager } from '../src/roads/RoadManager';
import { BuildingManager } from '../src/buildings/BuildingManager';
import { LotManager } from '../src/zones/LotManager';
import { LandscapeManager } from '../src/world/LandscapeManager';
import { RiverManager } from '../src/world/RiverManager';
import { TransitWalkabilitySystem } from '../src/simulation/TransitWalkabilitySystem';
import { BrtTransitManager } from '../src/simulation/BrtTransitManager';
import { SubsurfaceUtilityManager } from '../src/world/SubsurfaceUtilityManager';
import { CinematicDroneController } from '../src/core/engine/CinematicDroneController';
import { CitySerializer } from '../src/io/CitySerializer';
import {
  MasterplanSheetExporter,
  collectMasterplanSheetData,
  generate2DVectorPlanSvg,
  buildPrintableA3SheetHtml,
} from '../src/io/MasterplanSheetExporter';
import {
  PerformanceProfilerPanel,
  estimateRendererVramMb,
  measureWasmAbi560TickMs,
  run2000mBenchmarkSweep,
} from '../src/ui/components/PerformanceProfilerPanel';
import { useUIStore } from '../src/ui/state/useUIStore';
import { WasmCoreBridge } from '../src/wasm/WasmCoreBridge';

function buildMockEngine(scene: THREE.Scene) {
  const terrain = new Terrain(scene, 800, 32);
  const roadManager = new RoadManager(scene);
  roadManager.terrain = terrain;
  const n0 = roadManager.graph.getOrCreateNode(new THREE.Vector3(-120, 0, 0));
  const n1 = roadManager.graph.getOrCreateNode(new THREE.Vector3(120, 0, 0));
  roadManager.graph.addEdge(n0.id, n1.id, 'arterial');

  const buildingManager = new BuildingManager(scene);
  buildingManager.addBuilding(
    {
      id: 'mp_bld_1',
      presetKey: 'pendopo_joglo',
      name: 'Pendopo Studio',
      category: 'public',
      position: new THREE.Vector3(0, 0, 26),
      rotationY: 0,
      width: 14,
      length: 14,
      floorCount: 1,
      floorHeight: 4.0,
      roofType: 'joglo',
      roofOverhang: 1.2,
      wallMaterial: 'wood',
      wallColor: '#f8fafc',
      roofMaterial: 'clay_tile',
    },
    { skipAnimation: true }
  );
  const lotManager = new LotManager(scene, buildingManager);
  lotManager.createLot(new THREE.Vector3(0, 0, 26), 24, 24, 'public_facility');
  const landscapeManager = new LandscapeManager(scene);
  const riverManager = new RiverManager(scene, terrain);
  riverManager.addRiverSegment(new THREE.Vector3(-160, 0, -50), new THREE.Vector3(160, 0, -50), 'urban_river');

  const transitWalkabilitySystem = new TransitWalkabilitySystem(scene);
  transitWalkabilitySystem.rebuildTransitNetwork(roadManager, buildingManager, lotManager, terrain);
  const brtTransitManager = new BrtTransitManager(scene);
  brtTransitManager.rebuildFromTransitSystem(transitWalkabilitySystem, roadManager, terrain, null, null);

  const subsurfaceUtilityManager = new SubsurfaceUtilityManager(scene);
  subsurfaceUtilityManager.rebuildFromRoadNetwork(roadManager, terrain);
  subsurfaceUtilityManager.setDrainageCapacityTier(2, roadManager, terrain);
  subsurfaceUtilityManager.setRooftopSolarEnabled(true, buildingManager);
  subsurfaceUtilityManager.simulateUtilities({
    buildingCount: 1,
    solarBuildingCount: 1,
    rainIntensity: 0,
    floodedAreaM2: 0,
    hour: 12.5,
  });

  const camera = new THREE.PerspectiveCamera(45, 16 / 9, 0.35, 3000);
  camera.position.set(45, 30, 75);
  camera.lookAt(0, 0, 0);
  const renderer = {
    domElement: {
      toDataURL: () => 'data:image/png;base64,FAKE_VIEWPORT_CAPTURE',
    },
    info: {
      render: { calls: 42, triangles: 68500 },
      memory: { geometries: 85, textures: 18 },
    },
    render: () => {},
  } as any;

  const cinematicDroneController = new CinematicDroneController(camera, renderer, buildingManager);

  const mockEngine: any = {
    scene,
    terrain,
    roadManager,
    buildingManager,
    lotManager,
    landscapeManager,
    riverManager,
    transitWalkabilitySystem,
    brtTransitManager,
    subsurfaceUtilityManager,
    cinematicDroneController,
    renderer,
    cameraController: {
      camera,
      activeCamera: camera,
      target: new THREE.Vector3(0, 0, 0),
      setWorldBounds: () => {},
    },
    lightingSystem: { currentHour: 12.5, currentDayOfYear: 172 },
    weatherSystem: { currentWeather: 'clear' },
    gridSystem: { resize: () => {} },
    gameMode: 'simulation',
    setTimeOfDay: () => {},
    setWeather: () => {},
    setDrainageCapacityTier: (tier: 1 | 2 | 3) =>
      subsurfaceUtilityManager.setDrainageCapacityTier(tier, roadManager, terrain),
    setRooftopSolarEnabled: (enabled: boolean) =>
      subsurfaceUtilityManager.setRooftopSolarEnabled(enabled, buildingManager),
    getPerformanceStats: () => ({
      fps: 60,
      drawCalls: 42,
      triangles: 68500,
      geometries: 85,
      textures: 18,
      programs: 12,
    }),
  };

  return {
    mockEngine,
    dispose: () => {
      cinematicDroneController.dispose();
      subsurfaceUtilityManager.dispose();
      brtTransitManager.dispose();
      transitWalkabilitySystem.dispose();
      riverManager.dispose();
      landscapeManager.dispose();
      lotManager.dispose();
      buildingManager.dispose();
      roadManager.dispose();
      terrain.dispose();
    },
  };
}

describe('Arscity v8.0 Gate 10 — Studio A3 Masterplan Sheet, .arscity Bundle, & In-Game Profiler', () => {
  let scene: THREE.Scene;

  beforeEach(() => {
    scene = new THREE.Scene();
    useUIStore.setState({
      engine: null,
      fps: 60,
      showPerformanceProfiler: false,
    });
  });

  it('1. Generates Studio A3 Masterplan Presentation Sheet combining 3D viewport capture, 2D vector plan SVG, KDB/KDH/Temp/BRT/Utilities/A1-A10 scorecard, and Matte Pastel Title Block', () => {
    const { mockEngine, dispose } = buildMockEngine(scene);

    const data = collectMasterplanSheetData(mockEngine, 'Kawasan Malioboro Studio A3');
    expect(data.projectTitle).toBe('Kawasan Malioboro Studio A3');
    expect(data.worldSizeM).toBe(800);
    expect(data.buildingCount).toBe(1);
    expect(data.viewportDataUrl).toBe('data:image/png;base64,FAKE_VIEWPORT_CAPTURE');
    expect(data.aesthetics.criteria).toHaveLength(10);
    expect(data.aesthetics.criteria[0].code).toBe('A1');
    expect(data.aesthetics.criteria[9].code).toBe('A10');
    expect(data.brt.stopCount).toBeGreaterThanOrEqual(2);
    expect(data.utilities.drainageTier).toBe(2);
    expect(data.utilities.rooftopSolarEnabled).toBe(true);
    expect(data.utilities.solarGridReductionPct).toBeGreaterThan(15);

    const svg = generate2DVectorPlanSvg(mockEngine);
    expect(svg).toContain('<svg');
    expect(svg).toContain('stroke="#071A38"');
    expect(svg).toContain('stroke="#FC8296"'); // BRT corridor & Halte pins

    const html = buildPrintableA3SheetHtml(data);
    expect(html).toContain('@page { size: A3 landscape;');
    expect(html).toContain('Kawasan Malioboro Studio A3');
    expect(html).toContain('A3 LANDSCAPE');
    expect(html).toContain('#D3EFFA');
    expect(html).toContain('#0A2E5B');
    expect(html).toContain('#FC8296');
    expect(html).toContain('A10');
    expect(html).toContain('BRT Trans-Nusantara');
    expect(html).toContain('Panel Surya Atap');
    expect(MasterplanSheetExporter.A3_WIDTH_PX).toBe(2400);
    expect(MasterplanSheetExporter.A3_HEIGHT_PX).toBe(1697);

    dispose();
  });

  it('2. Exports and imports portable .arscity city bundles (full city state + Cinematic Keyframes + Blender GLB manifest + Utilities) with validation', () => {
    const { mockEngine, dispose } = buildMockEngine(scene);

    // Record 2 Cinematic Drone Keyframes before export
    mockEngine.cameraController.camera.position.set(40, 28, 70);
    mockEngine.cinematicDroneController.addKeyframe('Opening Aerial', 7.5);
    mockEngine.cameraController.camera.position.set(-55, 36, 45);
    mockEngine.cinematicDroneController.addKeyframe('Golden Sunset Sweep', 17.0);
    expect(mockEngine.cinematicDroneController.getKeyframes()).toHaveLength(2);

    const bundleJson = CitySerializer.stringifyPortableBundle(mockEngine, 'Kota Nusantara Bundel');
    const parsed = CitySerializer.parsePortableBundle(bundleJson);
    expect(parsed.valid).toBe(true);
    expect(parsed.bundle!.format).toBe('arscity-bundle');
    expect(parsed.bundle!.abiVersion).toBe(560);
    expect(parsed.bundle!.city.cityTitle).toBe('Kota Nusantara Bundel');
    expect(parsed.bundle!.cinematicKeyframes).toHaveLength(2);
    expect(parsed.bundle!.blenderManifest.categories).toBeDefined();
    expect(parsed.bundle!.utilities?.drainageCapacityTier).toBe(2);
    expect(parsed.bundle!.utilities?.rooftopSolarEnabled).toBe(true);

    // Clear keyframes & utilities, then re-import the .arscity bundle
    mockEngine.cinematicDroneController.clearKeyframes();
    mockEngine.setDrainageCapacityTier(1);
    mockEngine.setRooftopSolarEnabled(false);
    expect(mockEngine.cinematicDroneController.getKeyframes()).toHaveLength(0);

    const importRes = CitySerializer.importPortableBundle(mockEngine, bundleJson);
    expect(importRes.success).toBe(true);
    expect(importRes.restoredKeyframes).toBe(2);
    expect(importRes.manifestSlotCount).toBeGreaterThan(0);
    expect(mockEngine.cinematicDroneController.getKeyframes()).toHaveLength(2);
    expect(mockEngine.cinematicDroneController.getKeyframes()[0].name).toBe('Opening Aerial');
    expect(mockEngine.subsurfaceUtilityManager.getDrainageCapacityTier()).toBe(2);
    expect(mockEngine.subsurfaceUtilityManager.rooftopSolarEnabled).toBe(true);

    // Corrupted JSON rejected safely without throwing
    const badRes = CitySerializer.importPortableBundle(mockEngine, '{broken json');
    expect(badRes.success).toBe(false);
    expect(badRes.error).toBeTruthy();

    // RealWorldExportModal wires both A3 Sheet & .arscity controls
    const modalSrc = fs.readFileSync(
      path.resolve(__dirname, '../src/ui/components/RealWorldExportModal.tsx'),
      'utf-8'
    );
    expect(modalSrc).toContain('Ekspor .arscity');
    expect(modalSrc).toContain('Impor .arscity');
    expect(modalSrc).toContain('Cetak PDF A3');
    expect(modalSrc).toContain('MasterplanSheetExporter');

    dispose();
  });

  it('3. Renders In-Game PerformanceProfilerPanel (FPS, frame-time graph, draw calls, triangles, VRAM, WASM ABI 560 tick ms, & 2000m benchmark sweep)', async () => {
    await WasmCoreBridge.init();
    const { mockEngine, dispose } = buildMockEngine(scene);

    // Hidden by default
    useUIStore.setState({ engine: mockEngine, showPerformanceProfiler: false });
    expect(renderToStaticMarkup(React.createElement(PerformanceProfilerPanel))).toBe('');

    // Visible when toggled from Settings / TopHeader
    useUIStore.setState({ engine: mockEngine, showPerformanceProfiler: true, fps: 60 });
    const html = renderToStaticMarkup(React.createElement(PerformanceProfilerPanel));
    expect(html).toContain('Profiler Performa');
    expect(html).toContain('ABI 560');
    expect(html).toContain('60 FPS');
    expect(html).toContain('Draw Calls');
    expect(html).toContain('Triangles');
    expect(html).toContain('Est. VRAM');
    expect(html).toContain('WASM Tick');
    expect(html).toContain('Benchmark Sweep 2000m');
    expect(html).toContain('<polyline');

    // VRAM estimator scales monotonically with geometry & texture load
    const vramLow = estimateRendererVramMb({ geometries: 20, textures: 4, triangles: 12000, worldSizeM: 400 });
    const vramHigh = estimateRendererVramMb({ geometries: 300, textures: 32, triangles: 450000, worldSizeM: 2000 });
    expect(vramHigh).toBeGreaterThan(vramLow);

    // 1-click 2000m benchmark sweep returns valid ABI 560 metrics & 100 chunks at 2000m
    const sweep = run2000mBenchmarkSweep(mockEngine);
    expect(sweep.worldSizeM).toBe(2000);
    expect(sweep.abiVersion).toBe(560);
    expect(sweep.wasmReady).toBe(true);
    expect(sweep.wasmTickMs).toBeGreaterThan(0);
    expect(sweep.estimatedVramMb).toBeGreaterThan(20);
    expect(sweep.terrainChunkCount).toBeGreaterThanOrEqual(16);
    expect(['excellent', 'good', 'heavy']).toContain(sweep.verdict);

    // Accessible from both SettingsModal & TopHeader
    const settingsSrc = fs.readFileSync(
      path.resolve(__dirname, '../src/ui/components/SettingsModal.tsx'),
      'utf-8'
    );
    const headerSrc = fs.readFileSync(
      path.resolve(__dirname, '../src/ui/components/TopHeader.tsx'),
      'utf-8'
    );
    expect(settingsSrc).toContain('Profiler Performa In-Game (ABI 560)');
    expect(headerSrc).toContain('Profiler Performa (ABI 560)');

    dispose();
  });

  it('4. Enforces DESIGN.md Section 6.2 A1-A10 labels, synchronous 2D vector plan canvas rendering, stale manual BRT cleanup, & real WASM tick telemetry', async () => {
    await WasmCoreBridge.init();
    const { mockEngine, dispose } = buildMockEngine(scene);

    // Official DESIGN.md Section 6.2 A1-A10 labels
    const data = collectMasterplanSheetData(mockEngine, 'Studio Masterplan v8');
    expect(data.aesthetics.criteria[0].label).toBe('Keseimbangan Visual');
    expect(data.aesthetics.criteria[6].label).toBe('Adaptasi Iklim Tropis');
    expect(data.aesthetics.criteria[8].label).toBe('Konteks Koridor Jalan');
    expect(data.aesthetics.criteria[9].label).toBe('Integrasi Lansekap');

    // Synchronous 2D vector plan canvas renderer draws grid, river, lot, road, building, BRT & scale bar
    const ops: string[] = [];
    const mockCtx: any = {
      save: () => ops.push('save'),
      restore: () => ops.push('restore'),
      beginPath: () => ops.push('beginPath'),
      closePath: () => ops.push('closePath'),
      rect: () => ops.push('rect'),
      clip: () => ops.push('clip'),
      fillRect: () => ops.push('fillRect'),
      strokeRect: () => ops.push('strokeRect'),
      moveTo: () => ops.push('moveTo'),
      lineTo: () => ops.push('lineTo'),
      arc: () => ops.push('arc'),
      fill: () => ops.push('fill'),
      stroke: () => ops.push('stroke'),
      translate: () => ops.push('translate'),
      rotate: () => ops.push('rotate'),
      setLineDash: () => ops.push('setLineDash'),
      fillText: (txt: string) => ops.push(`text:${txt}`),
      fillStyle: '',
      strokeStyle: '',
      lineWidth: 1,
      lineCap: 'butt',
      lineJoin: 'miter',
      font: '',
      textAlign: 'left',
    };
    MasterplanSheetExporter.draw2DVectorPlanToCanvas(mockCtx, mockEngine, 930, 102, 716, 1286);
    expect(ops).toContain('text:U');
    expect(ops).toContain('text:100 m');
    expect(ops.filter((o) => o === 'arc').length).toBeGreaterThanOrEqual(3); // North arrow + BRT Halte pins

    // CitySerializer.deserialize clears stale manual BRT stops when loading a city without manual stops
    mockEngine.transitWalkabilitySystem.addManualStop(
      new THREE.Vector3(10, 0, 10),
      mockEngine.roadManager,
      mockEngine.buildingManager,
      mockEngine.lotManager,
      mockEngine.terrain,
      'Stale Stop'
    );
    expect(mockEngine.transitWalkabilitySystem.getManualStops()).toHaveLength(1);
    const cleanSave = CitySerializer.serialize(mockEngine);
    cleanSave.manualBrtStops = [];
    const deserRes = CitySerializer.deserialize(mockEngine, cleanSave);
    expect(deserRes.success).toBe(true);
    expect(mockEngine.transitWalkabilitySystem.getManualStops()).toHaveLength(0);

    // PerformanceProfilerPanel prefers real per-frame AmbientTrafficSystem.getLastWasmTickMs()
    mockEngine.ambientTrafficSystem = { getLastWasmTickMs: () => 0.42 };
    const measured = measureWasmAbi560TickMs(mockEngine);
    expect(measured.ready).toBe(true);
    expect(measured.abiVersion).toBe(560);
    expect(measured.tickMs).toBeCloseTo(0.42, 3);

    dispose();
  });
});
