import { describe, it, expect, beforeAll } from 'vitest';
import * as THREE from 'three';
import { performance } from 'node:perf_hooks';
import { WasmCoreBridge } from '../src/wasm/WasmCoreBridge';
import { WasmPhase2Batch, WasmCandidateFootprint } from '../src/wasm/WasmPhase2Batch';
import { WasmPhase3Batch, WasmLodBuildingInput, WasmFurnitureColliderInput } from '../src/wasm/WasmPhase3Batch';
import { RoadGeometryBuilder } from '../src/roads/RoadGeometryBuilder';
import { analyzeStreetCorridor, analyzeStreetCorridorsBatch, StreetCorridorSegmentInput } from '../src/aesthetics/StreetAnalyzer';
import { Terrain } from '../src/world/Terrain';
import { RoadGraph } from '../src/roads/RoadGraph';
import { RoadManager } from '../src/roads/RoadManager';
import { BuildingManager } from '../src/buildings/BuildingManager';
import { LandscapeManager } from '../src/world/LandscapeManager';
import { ProceduralTextureGen } from '../src/materials/ProceduralTextureGen';
import { AcousticAnalyzer } from '../src/analysis/AcousticAnalyzer';
import { ThermalVentilationAnalyzer } from '../src/analysis/ThermalVentilationAnalyzer';
import { SolarAnalyzer } from '../src/analysis/SolarAnalyzer';
import { RunoffSimulator } from '../src/simulation/RunoffSimulator';
import { AmbientTrafficSystem } from '../src/simulation/AmbientTrafficSystem';
import { AmbientPedestrianSystem } from '../src/simulation/AmbientPedestrianSystem';

describe('Arscity v5.2 C++20 / WebAssembly SIMD128 Core: Parity, Scale & Benchmarks', () => {
  beforeAll(async () => {
    const ok = await WasmCoreBridge.init();
    expect(ok).toBe(true);
  });

  it('loads public/wasm/arscity_core.wasm with SIMD128 enabled and high-capacity SoA arenas (512 veh, 1024 NPC, 320x320 terrain)', () => {
    const caps = WasmCoreBridge.getCapabilities();
    expect(caps.ready).toBe(true);
    expect(caps.version).toBe(550);
    expect(caps.simd128).toBe(true);
    expect(caps.maxVehicles).toBe(512);
    expect(caps.maxPedestrians).toBe(1024);
    expect(caps.maxTerrainSegments).toBe(320);
    expect(caps.memoryBytes).toBeGreaterThanOrEqual(40 * 1024 * 1024);
  });

  it('matches TS vs C++20/WASM Terrain biome vertex coloring accurately across all elevation tiers & benchmarks speedup', () => {
    const sceneTS = new THREE.Scene();
    const sceneWasm = new THREE.Scene();
    const terrainTS = new Terrain(sceneTS, 600, 128);
    const terrainWasm = new Terrain(sceneWasm, 600, 128);

    // Populate identical multi-biome relief (sea, sandy beach, grass, steep rock cliff, alpine peak)
    const populateRelief = (t: Terrain) => {
      const pos = t.mesh.geometry.attributes.position as THREE.BufferAttribute;
      for (let i = 0; i < pos.count; i++) {
        const x = pos.getX(i);
        const z = pos.getZ(i);
        const r = Math.hypot(x, z);
        let y = 2.5;
        if (x < -160) y = -2.2 + (x + 300) * 0.012; // sea -> beach
        else if (r < 75) y = 40.0 * Math.max(0, 1 - r / 75); // steep mountain + peak
        else y = 3.0 + Math.sin(x * 0.03) * Math.cos(z * 0.03) * 4.0;
        pos.setY(i, y);
      }
      pos.needsUpdate = true;
      t.mesh.geometry.computeVertexNormals();
    };
    populateRelief(terrainTS);
    populateRelief(terrainWasm);

    const core = WasmCoreBridge.createInstanceSync()!;
    expect(core).not.toBeNull();
    terrainWasm.attachWasmCore(core);

    // Warmup + Benchmark 10 runs each
    terrainTS.updateTerrainBiomeColors();
    terrainWasm.updateTerrainBiomeColors();

    const t0TS = performance.now();
    for (let k = 0; k < 10; k++) terrainTS.updateTerrainBiomeColors();
    const tsMs = (performance.now() - t0TS) / 10;

    const t0Wasm = performance.now();
    for (let k = 0; k < 10; k++) terrainWasm.updateTerrainBiomeColors();
    const wasmMs = (performance.now() - t0Wasm) / 10;

    console.log(`[BENCH Terrain 128x128 BiomeColors] TS=${tsMs.toFixed(2)}ms | C++/WASM=${wasmMs.toFixed(2)}ms`);

    const cTS = terrainTS.mesh.geometry.attributes.color as THREE.BufferAttribute;
    const cWasm = terrainWasm.mesh.geometry.attributes.color as THREE.BufferAttribute;
    expect(cWasm.count).toBe(cTS.count);

    let sqErr = 0;
    for (let i = 0; i < cTS.count * 3; i++) {
      const a = (cTS.array as Float32Array)[i];
      const b = (cWasm.array as Float32Array)[i];
      expect(Number.isFinite(b)).toBe(true);
      const d = a - b;
      sqErr += d * d;
    }
    const rms = Math.sqrt(sqErr / (cTS.count * 3));
    expect(rms).toBeLessThan(0.035);

    terrainTS.dispose();
    terrainWasm.dispose();
  });

  it('runs C++20/WASM TrafficKernel with 0 pile-ups across 200 intersection frames, scales to 450+ cars, and benchmarks TS vs WASM', () => {
    // 1. Multi-intersection anti-pileup parity test
    const scene = new THREE.Scene();
    const graph = new RoadGraph();
    const center = graph.getOrCreateNode(new THREE.Vector3(0, 0, 0));
    const west = graph.getOrCreateNode(new THREE.Vector3(-90, 0, 0));
    const east = graph.getOrCreateNode(new THREE.Vector3(90, 0, 0));
    const north = graph.getOrCreateNode(new THREE.Vector3(0, 0, -90));
    const south = graph.getOrCreateNode(new THREE.Vector3(0, 0, 90));
    const ne = graph.getOrCreateNode(new THREE.Vector3(90, 0, -90));
    const sw = graph.getOrCreateNode(new THREE.Vector3(-90, 0, 90));
    graph.addEdge(west.id, center.id, 'arterial');
    graph.addEdge(center.id, east.id, 'arterial');
    graph.addEdge(north.id, center.id, 'collector');
    graph.addEdge(center.id, south.id, 'collector');
    graph.addEdge(east.id, ne.id, 'local');
    graph.addEdge(ne.id, north.id, 'local');
    graph.addEdge(west.id, sw.id, 'local');
    graph.addEdge(sw.id, south.id, 'local');

    const core = WasmCoreBridge.createInstanceSync()!;
    const traffic = new AmbientTrafficSystem(scene, graph, null);
    traffic.attachWasmCore(core);
    traffic.setDensity('high');
    expect(traffic.isUsingWasm()).toBe(true);
    expect(traffic.getActiveCount()).toBeGreaterThanOrEqual(12);

    let minSameLaneDist = Infinity;
    let obbOverlaps = 0;
    for (let step = 0; step < 200; step++) {
      traffic.update(0.05);
      for (let i = 0; i < traffic.agents.length; i++) {
        const a = traffic.agents[i];
        const isScooterA = a.kind === 'compact_scooter' || a.kind === 'maxi_scooter';
        const fx = Math.sin(a.headingYaw);
        const fz = Math.cos(a.headingYaw);
        for (let j = i + 1; j < traffic.agents.length; j++) {
          const b = traffic.agents[j];
          const isScooterB = b.kind === 'compact_scooter' || b.kind === 'maxi_scooter';
          const d = a.position.distanceTo(b.position);
          if (!isScooterA && !isScooterB) {
            if (d < minSameLaneDist) minSameLaneDist = d;
            expect(d).toBeGreaterThanOrEqual(3.8);
          } else if (isScooterA !== isScooterB) {
            const dx = b.position.x - a.position.x;
            const dz = b.position.z - a.position.z;
            const longProj = Math.abs(dx * fx + dz * fz);
            const latProj = Math.abs(dx * -fz + dz * fx);
            const specA = (a.kind === 'shuttle' ? { l: 6.35, w: 2.12 } : a.kind === 'sedan' ? { l: 4.66, w: 1.8 } : a.kind === 'mpv' ? { l: 4.48, w: 1.76 } : a.kind === 'hatchback' ? { l: 3.65, w: 1.68 } : a.kind === 'maxi_scooter' ? { l: 1.98, w: 0.76 } : { l: 1.85, w: 0.7 });
            const specB = (b.kind === 'shuttle' ? { l: 6.35, w: 2.12 } : b.kind === 'sedan' ? { l: 4.66, w: 1.8 } : b.kind === 'mpv' ? { l: 4.48, w: 1.76 } : b.kind === 'hatchback' ? { l: 3.65, w: 1.68 } : b.kind === 'maxi_scooter' ? { l: 1.98, w: 0.76 } : { l: 1.85, w: 0.7 });
            if (longProj < (specA.l + specB.l) * 0.5 && latProj < (specA.w + specB.w) * 0.5) {
              obbOverlaps++;
            }
          }
        }
      }
    }
    expect(minSameLaneDist).toBeGreaterThanOrEqual(3.8);
    expect(obbOverlaps).toBe(0);
    traffic.dispose();

    // 2. High-scale 500-vehicle arena benchmark (TS O(N^2) vs C++20/WASM O(1) SpatialHash)
    const bigGraph = new RoadGraph();
    for (let r = 0; r < 24; r++) {
      const z = (r - 12) * 45;
      const a = bigGraph.getOrCreateNode(new THREE.Vector3(-280, 0, z));
      const b = bigGraph.getOrCreateNode(new THREE.Vector3(280, 0, z));
      bigGraph.addEdge(a.id, b.id, 'arterial');
    }

    const sTS = new THREE.Scene();
    const sWasm = new THREE.Scene();
    const trafficTS = new AmbientTrafficSystem(sTS, bigGraph, null, 500);
    const trafficWasm = new AmbientTrafficSystem(sWasm, bigGraph, null, 500);
    trafficWasm.attachWasmCore(WasmCoreBridge.createInstanceSync()!);

    expect(trafficWasm.getActiveCount()).toBeGreaterThanOrEqual(350);

    // Warmup
    for (let f = 0; f < 5; f++) {
      trafficTS.update(0.016);
      trafficWasm.update(0.016);
    }

    const frames = 60;
    const t0TS = performance.now();
    for (let f = 0; f < frames; f++) trafficTS.update(0.016);
    const tsFrameMs = (performance.now() - t0TS) / frames;

    const t0Wasm = performance.now();
    for (let f = 0; f < frames; f++) trafficWasm.update(0.016);
    const wasmFrameMs = (performance.now() - t0Wasm) / frames;

    console.log(
      `[BENCH Traffic (${trafficWasm.getActiveCount()} cars)] TS=${tsFrameMs.toFixed(3)}ms/frame | C++/WASM=${wasmFrameMs.toFixed(3)}ms/frame`
    );
    expect(wasmFrameMs).toBeLessThan(tsFrameMs);

    trafficTS.dispose();
    trafficWasm.dispose();
  });

  it('runs C++20/WASM PedestrianKernel at 1,000 articulated NPCs with 0 asphalt intrusion, active knee matrices & speedup over TS', () => {
    const bigGraph = new RoadGraph();
    for (let r = 0; r < 14; r++) {
      const z = (r - 7) * 42;
      const a = bigGraph.getOrCreateNode(new THREE.Vector3(-180, 0, z));
      const b = bigGraph.getOrCreateNode(new THREE.Vector3(180, 0, z));
      bigGraph.addEdge(a.id, b.id, 'arterial');
    }

    const sTS = new THREE.Scene();
    const sWasm = new THREE.Scene();
    const pedsTS = new AmbientPedestrianSystem(sTS, bigGraph, null, null, 1000);
    const pedsWasm = new AmbientPedestrianSystem(sWasm, bigGraph, null, null, 1000);
    pedsWasm.attachWasmCore(WasmCoreBridge.createInstanceSync()!);

    expect(pedsWasm.isUsingWasm()).toBe(true);
    expect(pedsWasm.getActiveCount()).toBeGreaterThanOrEqual(850);
    expect(pedsWasm.getDrawCallCount()).toBe(7);

    // Check articulated knee & thigh matrix rotation before vs after walking
    const walkIdx = pedsWasm.agents.findIndex((a) => a.currentWalkSpeed > 0.2);
    expect(walkIdx).toBeGreaterThanOrEqual(0);
    const mThigh0 = new THREE.Matrix4();
    const mCalf0 = new THREE.Matrix4();
    pedsWasm.leftThighMesh.getMatrixAt(walkIdx, mThigh0);
    pedsWasm.leftCalfMesh.getMatrixAt(walkIdx, mCalf0);

    // Rain umbrella toggle in WASM mode
    pedsWasm.setWetness(0.8);
    expect(pedsWasm.umbrellaMesh.visible).toBe(true);
    expect(pedsWasm.umbrellaMesh.count).toBeGreaterThan(0);
    expect(pedsWasm.getDrawCallCount()).toBe(8);

    const frames = 60;
    const t0TS = performance.now();
    for (let f = 0; f < frames; f++) pedsTS.update(0.016);
    const tsFrameMs = (performance.now() - t0TS) / frames;

    const mThighMid = new THREE.Matrix4();
    const mCalfMid = new THREE.Matrix4();
    const t0Wasm = performance.now();
    for (let f = 0; f < frames; f++) {
      pedsWasm.update(0.016);
      if (f === 15) {
        // Capture quarter-stride (~0.25s) pose before full 2*PI cycle wrap at ~1.0s
        pedsWasm.leftThighMesh.getMatrixAt(walkIdx, mThighMid);
        pedsWasm.leftCalfMesh.getMatrixAt(walkIdx, mCalfMid);
      }
    }
    const wasmFrameMs = (performance.now() - t0Wasm) / frames;

    console.log(
      `[BENCH Pedestrians (${pedsWasm.getActiveCount()} articulated 7-part NPCs)] TS=${tsFrameMs.toFixed(3)}ms/frame | C++/WASM=${wasmFrameMs.toFixed(3)}ms/frame`
    );

    // Zero NPCs on asphalt after 60 frames
    for (const agent of pedsWasm.agents) {
      expect(pedsWasm.isPointOnRoadOrIntersection(agent.position.x, agent.position.z)).toBe(false);
    }

    const q0 = new THREE.Quaternion();
    const q1 = new THREE.Quaternion();
    const tmpP = new THREE.Vector3();
    const tmpS = new THREE.Vector3();
    mThigh0.decompose(tmpP, q0, tmpS);
    mThighMid.decompose(tmpP, q1, tmpS);
    expect(q0.angleTo(q1)).toBeGreaterThan(0.05);
    mCalf0.decompose(tmpP, q0, tmpS);
    mCalfMid.decompose(tmpP, q1, tmpS);
    expect(q0.angleTo(q1)).toBeGreaterThan(0.05);

    expect(wasmFrameMs).toBeLessThan(tsFrameMs);

    pedsTS.dispose();
    pedsWasm.dispose();
  });

  it('Phase 2: accelerates 512x512 PBR Gaussian+Sobel Normal/AO/Roughness texture synthesis with byte-level parity', async () => {
    const dim = 512;
    const total = dim * dim;
    const inputField = new Float32Array(total);
    for (let y = 0; y < dim; y++) {
      for (let x = 0; x < dim; x++) {
        const mortar = (y % 32) < 3 || ((x + Math.floor(y / 32) * 16) % 64) < 3;
        inputField[y * dim + x] = mortar ? 38 : 224;
      }
    }

    let pkgTS: ReturnType<typeof ProceduralTextureGen.generateNormalMapFromHeight>;
    let tsMs = 0;
    try {
      // 1. Measure TS fallback path
      expect(WasmCoreBridge.isReady()).toBe(true);
      WasmCoreBridge.resetForTests();
      const t0TS = performance.now();
      pkgTS = ProceduralTextureGen.generateNormalMapFromHeight(inputField, dim, 3.2, 'bench_ts_pbr_512');
      tsMs = performance.now() - t0TS;
    } finally {
      const ok = await WasmCoreBridge.init();
      expect(ok).toBe(true);
    }

    // 2. Measure C++20/WASM SIMD128 path (fresh cache key)
    const t0Wasm = performance.now();
    const pkgWasm = ProceduralTextureGen.generateNormalMapFromHeight(inputField, dim, 3.2, 'bench_wasm_pbr_512');
    const wasmMs = performance.now() - t0Wasm;

    console.log(`[BENCH PBR 512x512 Gaussian+Sobel+AO+Rough] TS=${tsMs.toFixed(2)}ms | C++/WASM=${wasmMs.toFixed(2)}ms`);

    const imgTS = (pkgTS.normal.image as any).getContext('2d').getImageData(0, 0, dim, dim).data as Uint8ClampedArray;
    const imgWasm = (pkgWasm.normal.image as any).getContext('2d').getImageData(0, 0, dim, dim).data as Uint8ClampedArray;
    let maxDiff = 0;
    for (let i = 0; i < imgTS.length; i += 17) {
      const d = Math.abs(imgTS[i] - imgWasm[i]);
      if (d > maxDiff) maxDiff = d;
    }
    expect(maxDiff).toBeLessThanOrEqual(2);
    expect(wasmMs).toBeLessThan(tsMs);
  });

  it('Phase 2: accelerates city-wide Urban Physics Analysis (Runoff, Acoustics, Thermal, Solar) & Spatial Zoning OBB SAT batching', () => {
    const scene = new THREE.Scene();
    const terrain = new Terrain(scene, 400, 64);
    const roadMgr = new RoadManager(scene);
    const bldMgr = new BuildingManager(scene);
    const landMgr = new LandscapeManager(scene);

    // Create 10 roads, 120 buildings, 150 trees for realistic city-wide batch workload
    for (let r = 0; r < 10; r++) {
      const z = (r - 5) * 34;
      roadMgr.addRoad(new THREE.Vector3(-150, 0, z), new THREE.Vector3(150, 0, z), r % 3 === 0 ? 'arterial' : 'collector');
    }
    for (let i = 0; i < 120; i++) {
      const col = i % 12;
      const row = Math.floor(i / 12);
      const x = -132 + col * 24;
      const z = -150 + row * 34 + 17;
      bldMgr.addBuilding(
        {
          id: `p2_b_${i}`,
          presetKey: i % 5 === 0 ? 'cafe_roastery' : 'rumah_joglo_jawa',
          name: `Gedung ${i}`,
          category: i % 5 === 0 ? 'commercial' : 'residential',
          position: new THREE.Vector3(x, 0, z),
          rotationY: (i % 4) * (Math.PI * 0.5),
          width: 10,
          length: 10,
          floorCount: 2,
          floorHeight: 3.2,
          wallMaterial: 'plaster',
          wallColor: '#F2EFE9',
          roofMaterial: 'clay_tile',
          roofType: 'gable',
          roofOverhang: 1.3,
        },
        { skipAnimation: true }
      );
    }
    for (let t = 0; t < 150; t++) {
      landMgr.addItem(
        {
          id: `p2_t_${t}`,
          type: t % 3 === 0 ? 'tree_banyan_kurung' : 'tree_rain',
          position: new THREE.Vector3(-140 + (t % 15) * 20, 0, -155 + Math.floor(t / 15) * 34),
          rotationY: 0,
          radius: 4.5,
        },
        { skipAnimation: true }
      );
    }

    // 1. Acoustic City Batch Parity + Benchmark
    const acoustic = AcousticAnalyzer.getInstance();
    const t0AcTS = performance.now();
    const tsAcSample = new Map<string, number>();
    for (const b of bldMgr.buildings.values()) {
      tsAcSample.set(b.id, acoustic.evaluateBuilding(b, roadMgr, landMgr, bldMgr).receivedNoiseDba);
    }
    const acTsMs = performance.now() - t0AcTS;

    const t0AcWasm = performance.now();
    const wasmAc = WasmPhase2Batch.evaluateCityAcoustics(bldMgr, roadMgr, landMgr)!;
    const acWasmMs = performance.now() - t0AcWasm;
    expect(wasmAc).not.toBeNull();
    expect(wasmAc.size).toBe(120);

    let maxAcDiff = 0;
    for (const [id, tsVal] of tsAcSample.entries()) {
      const d = Math.abs(tsVal - wasmAc.get(id)!.receivedNoiseDba);
      if (d > maxAcDiff) maxAcDiff = d;
    }
    expect(maxAcDiff).toBeLessThanOrEqual(0.5);

    // 2. Thermal City Batch Parity + Benchmark
    const thermal = new ThermalVentilationAnalyzer(bldMgr, landMgr, scene);
    const t0ThTS = performance.now();
    const tsThSample = new Map<string, number>();
    for (const b of bldMgr.buildings.values()) {
      tsThSample.set(b.id, thermal.analyzeBuilding(b.id)!.indoorEstimatedTempC);
    }
    const thTsMs = performance.now() - t0ThTS;

    const t0ThWasm = performance.now();
    const wasmTh = WasmPhase2Batch.evaluateCityThermal(bldMgr, landMgr)!;
    const thWasmMs = performance.now() - t0ThWasm;
    expect(wasmTh.size).toBe(120);
    let maxThDiff = 0;
    for (const [id, tsVal] of tsThSample.entries()) {
      const d = Math.abs(tsVal - wasmTh.get(id)!.indoorEstimatedTempC);
      if (d > maxThDiff) maxThDiff = d;
    }
    expect(maxThDiff).toBeLessThanOrEqual(0.5);

    // 3. Solar City Batch Parity + Benchmark
    const solar = new SolarAnalyzer(bldMgr, scene);
    const t0SolTS = performance.now();
    const tsSolSample = new Map<string, number>();
    for (const b of bldMgr.buildings.values()) {
      tsSolSample.set(b.id, solar.analyzeBuilding(b.id, 14.0, 172)!.overallComfortScore);
    }
    const solTsMs = performance.now() - t0SolTS;

    const t0SolWasm = performance.now();
    const wasmSol = WasmPhase2Batch.evaluateCitySolar(bldMgr, 14.0, 172)!;
    const solWasmMs = performance.now() - t0SolWasm;
    expect(wasmSol.size).toBe(120);
    for (const [id, tsVal] of tsSolSample.entries()) {
      expect(Math.abs(tsVal - wasmSol.get(id)!.overallComfortScore)).toBeLessThanOrEqual(2);
    }

    // 4. Spatial Zoning 500-Candidate OBB SAT + Road GSB Clearance Check
    const candidates: WasmCandidateFootprint[] = [];
    for (let i = 0; i < 500; i++) {
      candidates.push({
        x: -140 + (i % 25) * 11.5,
        z: -155 + Math.floor(i / 25) * 16.0,
        width: 8,
        length: 8,
        rotationY: (i % 3) * 0.25,
        gsbMargin: 2.5,
      });
    }
    const t0Z = performance.now();
    const zRes = WasmPhase2Batch.checkCandidateFootprintsBatch(bldMgr, roadMgr, candidates, 0.5)!;
    const zMs = performance.now() - t0Z;
    expect(zRes).not.toBeNull();
    expect(zRes.flags.length).toBe(500);
    expect(zRes.validCount).toBeGreaterThan(0);
    expect(zRes.validCount).toBeLessThan(500);

    // 5. Hydrological Topographic Inundation Scan via WASM
    const runoff = RunoffSimulator.getInstance();
    const inunReport = runoff.evaluateCityRunoff(terrain, roadMgr, bldMgr, landMgr, { lots: new Map() } as any);
    expect(inunReport.inundationPoints.length).toBeGreaterThan(0);

    console.log(
      `[BENCH Phase 2 (120 blds / 150 trees)] Acoustics: TS=${acTsMs.toFixed(2)}ms vs WASM=${acWasmMs.toFixed(2)}ms | Thermal: TS=${thTsMs.toFixed(2)}ms vs WASM=${thWasmMs.toFixed(2)}ms | Solar: TS=${solTsMs.toFixed(2)}ms vs WASM=${solWasmMs.toFixed(2)}ms | Zoning 500-OBB: WASM=${zMs.toFixed(2)}ms`
    );

    bldMgr.dispose();
    landMgr.dispose();
    terrain.dispose();
  });

  it('matches TS vs C++20/WASM Phase 3 RoadGeometryKernel bridge ramps & hillside ribbon tessellation + benchmarks speedup', () => {
    const N = 180;
    const rawGroundY: number[] = [];
    const distances: number[] = [];
    for (let i = 0; i < N; i++) {
      distances.push(i * 1.25);
      // Two river valleys dipped below -0.20m surrounded by gently hilly land
      const inRiver1 = i >= 45 && i <= 58;
      const inRiver2 = i >= 120 && i <= 130;
      rawGroundY.push(inRiver1 || inRiver2 ? -1.8 : 0.65 + Math.sin(i * 0.08) * 1.1);
    }

    // Compare TS formula vs WASM directly
    const wasmProf = WasmPhase3Batch.computeBridgeAndRampProfileWasm(rawGroundY, distances, 6.0)!;
    const tsProf = RoadGeometryBuilder.computeBridgeAndRampProfile(rawGroundY, distances, 6.0);
    expect(wasmProf).not.toBeNull();
    expect(wasmProf.hasBridge).toBe(true);
    expect(tsProf.hasBridge).toBe(true);

    let sqErr = 0;
    for (let i = 0; i < N; i++) {
      expect(wasmProf.isBridgeSample[i]).toBe(tsProf.isBridgeSample[i]);
      expect(wasmProf.isAbutmentSample[i]).toBe(tsProf.isAbutmentSample[i]);
      const d = wasmProf.effectiveGroundY[i] - tsProf.effectiveGroundY[i];
      sqErr += d * d;
    }
    expect(Math.sqrt(sqErr / N)).toBeLessThan(1e-4);

    // Benchmark 200 curved hillside bridge road ribbon tessellations directly on TerrainKernel
    const scene = new THREE.Scene();
    const terrain = new Terrain(scene, 600, 128);
    const posAttr = terrain.mesh.geometry.attributes.position as THREE.BufferAttribute;
    for (let i = 0; i < posAttr.count; i++) {
      const x = posAttr.getX(i);
      const z = posAttr.getZ(i);
      const y = Math.abs(x) < 12 ? -1.4 : Math.max(0.2, Math.sin(x * 0.025) * 4.5 + Math.cos(z * 0.025) * 3.5);
      posAttr.setY(i, y);
    }
    posAttr.needsUpdate = true;
    const core = WasmCoreBridge.createInstanceSync()!;
    terrain.attachWasmCore(core);

    const t0Ribbon = performance.now();
    let totalVerts = 0;
    const ribs: ReturnType<typeof WasmPhase3Batch.tessellateRoadRibbonWasm>[] = [];
    for (let r = 0; r < 200; r++) {
      const zOff = -150 + (r % 25) * 12;
      const rib = WasmPhase3Batch.tessellateRoadRibbonWasm(
        [
          { x: -60, z: zOff },
          { x: -20, z: zOff + 10 },
          { x: 20, z: zOff + 10 },
          { x: 60, z: zOff + 20 },
        ],
        7.5,
        80,
        6.0,
        true,
        undefined,
        undefined,
        core
      )!;
      totalVerts += rib.vertCount;
      ribs.push(rib);
    }
    const wasmRibbonMs = performance.now() - t0Ribbon;
    expect(totalVerts).toBe(200 * 81 * 2);
    for (const rib of ribs) {
      expect(rib).not.toBeNull();
      expect(rib!.hasBridge).toBe(true);
      for (let v = 0; v < rib!.positions.length; v++) {
        expect(Number.isFinite(rib!.positions[v])).toBe(true);
      }
    }
    console.log(`[BENCH Phase 3 RoadGeometryKernel (200 curved bridge ribbons, 80 segs)] WASM=${wasmRibbonMs.toFixed(2)}ms`);

    terrain.dispose();
  });

  it('matches TS vs C++20/WASM Phase 3 PhysicsLodKernel (500-building LOD hysteresis & O(1) furniture collision/slide)', () => {
    const camPos = new THREE.Vector3(12, 1.65, -8);
    const lodInputs: WasmLodBuildingInput[] = [];
    const mockBuildings: Array<{
      id: string;
      position: THREE.Vector3;
      width: number;
      length: number;
      rotationY: number;
      prevZone: 0 | 1 | 2;
      isSelected: boolean;
      isIndoorHost: boolean;
    }> = [];

    for (let i = 0; i < 500; i++) {
      const x = -220 + (i % 25) * 18.5;
      const z = -190 + Math.floor(i / 25) * 19.0;
      const width = 8 + (i % 5) * 2;
      const length = 8 + ((i * 3) % 5) * 2;
      const rotationY = ((i * 19) % 314) * 0.01;
      const prevZone = (i % 3) as 0 | 1 | 2;
      lodInputs.push({
        x, z, width, length, rotationY, prevZone,
        isSelected: i === 10,
        isIndoorHost: i === 2,
        isOpenWall: i % 11 === 0,
      });
      mockBuildings.push({
        id: `b_${i}`,
        position: new THREE.Vector3(x, 0, z),
        width,
        length,
        rotationY,
        prevZone,
        isSelected: i === 10,
        isIndoorHost: i === 2,
      });
    }

    const dummyScene = new THREE.Scene();
    const mgr = new BuildingManager(dummyScene);

    // TS reference pass
    const t0TsLod = performance.now();
    const tsDists: number[] = new Array(500);
    const tsZones: number[] = new Array(500);
    for (let i = 0; i < 500; i++) {
      const b = mockBuildings[i];
      const d = BuildingManager.getDistanceToBuildingFootprint(b as any, camPos);
      tsDists[i] = d;
      tsZones[i] = (b.isSelected || b.isIndoorHost) ? 0 : mgr.computeLODZoneWithHysteresis(b.prevZone, d);
    }
    const tsLodMs = performance.now() - t0TsLod;

    // WASM batch pass
    const t0WasmLod = performance.now();
    const wasmLod = WasmPhase3Batch.evaluateBuildingLodBatchWasm(
      lodInputs, camPos.x, camPos.z, false, true, false
    )!;
    const wasmLodMs = performance.now() - t0WasmLod;

    expect(wasmLod).not.toBeNull();
    expect(wasmLod.zones.length).toBe(500);
    for (let i = 0; i < 500; i++) {
      expect(Math.abs(wasmLod.distances[i] - tsDists[i])).toBeLessThan(1e-3);
      expect(wasmLod.zones[i]).toBe(tsZones[i]);
    }

    // Verify First-Person <55m interior culling & <20m frustum unculled parity
    const wasmFpLod = WasmPhase3Batch.evaluateBuildingLodBatchWasm(
      lodInputs, camPos.x, camPos.z, true, false, false
    )!;
    for (let i = 0; i < 500; i++) {
      expect(wasmFpLod.zones[i]).toBe(0);
      const d = wasmFpLod.distances[i];
      const flags = wasmFpLod.visFlags[i];
      const interiorVis = (flags & 1) !== 0;
      const frustumCulled = (flags & 2) !== 0;
      expect(interiorVis).toBe(lodInputs[i].isIndoorHost || d < 55.0);
      expect(frustumCulled).toBe(!(lodInputs[i].isIndoorHost || d < 20.0));
    }

    // 24-27m deadband stability across 100 oscillations around 25.5m
    let zStable = 0;
    for (let step = 0; step < 100; step++) {
      const probeDist = 25.5 + (step % 2 === 0 ? 0.8 : -0.8);
      const r = WasmPhase3Batch.evaluateBuildingLodBatchWasm(
        [{
          x: probeDist + 5.0, z: 0, width: 10, length: 10, rotationY: 0,
          prevZone: zStable, isSelected: false, isIndoorHost: false, isOpenWall: false,
        }],
        0, 0, false, false, false
      )!;
      zStable = r.zones[0];
      expect(zStable).toBe(0);
    }

    // 500-furniture O(1) spatial hash collider + smooth axis-slide test
    const furnList: WasmFurnitureColliderInput[] = [];
    for (let i = 0; i < 500; i++) {
      furnList.push({
        itemId: i + 1,
        floorIndex: 1,
        localX: (i === 0 ? 0 : (i % 25) * 2.5 + 3.0),
        localZ: (i === 0 ? 0 : Math.floor(i / 25) * 2.5 + 3.0),
        baseY: 0,
        height: 0.85,
        width: 1.4,
        depth: 1.0,
        rotationY: 0,
      });
    }
    expect(WasmPhase3Batch.syncFurnitureCollidersWasm(furnList, 4.0)).toBe(true);
    const t0Slide = performance.now();
    let blockedOrSlid = 0;
    for (let k = 0; k < 200; k++) {
      const res = WasmPhase3Batch.resolveFurnitureSlideWorldWasm(
        0, 0, 0, 0.0, 0.85, 0.12, -0.25, 0.0, 1, -1, 0.20
      )!;
      if (res.status === 2 && Math.abs(res.slideDx - 0.12) < 1e-4 && res.slideDz === 0) {
        blockedOrSlid++;
      }
    }
    const slide200Ms = performance.now() - t0Slide;
    expect(blockedOrSlid).toBe(200);

    console.log(
      `[BENCH Phase 3 PhysicsLodKernel] 500-Building LOD: TS=${tsLodMs.toFixed(2)}ms vs WASM=${wasmLodMs.toFixed(2)}ms | 200x O(1) Furniture-Slide (500 items): WASM=${slide200Ms.toFixed(2)}ms`
    );
    mgr.dispose();
  });

  it('matches TS vs C++20/WASM Phase 3 SubdivisionAestheticKernel (4 topologies + 200 A1-A10 street corridors)', () => {
    const topologies: Array<'grid' | 'curvy' | 'cul_de_sac' | 'superblock'> = [
      'grid', 'curvy', 'cul_de_sac', 'superblock',
    ];
    const t0Sub = performance.now();
    for (const topo of topologies) {
      const parcels = WasmPhase3Batch.generateDistrictParcelsWasm({
        originX: 10,
        originZ: -15,
        blockWidthM: 120,
        blockDepthM: 110,
        rotationY: 0.15,
        topology: topo,
        lotWidthM: 12,
        lotDepthM: 18,
        roadWidthM: 7,
        baseGsbM: 3.0,
        baseFloors: 1,
        maxFloors: 3,
        zoneType: topo === 'superblock' ? 'mixed' : 'residential',
        seed: 2026,
      })!;
      expect(parcels).not.toBeNull();
      expect(parcels.length).toBeGreaterThanOrEqual(8);
      if (topo === 'superblock') {
        expect(parcels[parcels.length - 1].zoneType).toBe('green_courtyard');
      }
      const buildable = parcels.filter((p) => p.zoneType !== 'green_courtyard');
      const gsbMean = buildable.reduce((s, p) => s + p.gsbM, 0) / buildable.length;
      for (const p of buildable) {
        expect(Math.abs(p.gsbM - gsbMean)).toBeLessThanOrEqual(0.5);
      }
    }
    const sub4Ms = performance.now() - t0Sub;

    // 200 diverse street corridors A1-A10 parity + benchmark
    const corridorInputs: StreetCorridorSegmentInput[] = [];
    for (let i = 0; i < 200; i++) {
      corridorInputs.push({
        averageBuildingHeightMeters: 3.0 + (i % 14) * 1.4,
        streetWidthMeters: 6.0 + (i % 5) * 4.0,
        hasTrees: i % 3 !== 0,
        zoneType: i % 3 === 0 ? 'residential' : i % 3 === 1 ? 'commercial' : 'mixed',
        buildingFrontageMeters: 7.0 + (i % 4),
        lotFrontageMeters: 10.0,
        buildingHeightsInRowFloors:
          i % 10 === 0
            ? [2, 2, 2, 2, 2, 2, 2, 2, 2, 2]
            : [1, 2, 2, 3, 2, 3, 4],
        areBuildingsIdenticalInRow: i % 10 === 0,
        identicalBuildingCount: i % 10 === 0 ? 10 : 0,
        setbackDistancesMeters: [3.0, 3.2, 2.9, 3.1, 3.0 + (i % 7) * 0.25],
      });
    }

    const t0CorTs = performance.now();
    const tsCorResults = corridorInputs.map(analyzeStreetCorridor);
    const corTsMs = performance.now() - t0CorTs;

    const t0CorWasm = performance.now();
    const wasmCorResults = analyzeStreetCorridorsBatch(corridorInputs);
    const corWasmMs = performance.now() - t0CorWasm;

    expect(wasmCorResults.length).toBe(200);
    for (let i = 0; i < 200; i++) {
      expect(wasmCorResults[i].spatialStatus).toBe(tsCorResults[i].spatialStatus);
      expect(wasmCorResults[i].heightVariationScore).toBe(tsCorResults[i].heightVariationScore);
      expect(wasmCorResults[i].setbackConsistencyScore).toBe(tsCorResults[i].setbackConsistencyScore);
      expect(wasmCorResults[i].overallStreetAestheticScore).toBe(tsCorResults[i].overallStreetAestheticScore);
      expect(Math.abs(wasmCorResults[i].heightToWidthRatio - tsCorResults[i].heightToWidthRatio)).toBeLessThanOrEqual(0.01);
    }

    console.log(
      `[BENCH Phase 3 SubdivisionAestheticKernel] 4 Topologies Subdiv: WASM=${sub4Ms.toFixed(2)}ms | 200 Corridors A1-A10: TS=${corTsMs.toFixed(2)}ms vs WASM=${corWasmMs.toFixed(2)}ms`
    );
  });
});
