import { describe, it, expect, beforeEach } from 'vitest';
import * as THREE from 'three';
import { Terrain } from '../src/world/Terrain';
import { RoadGraph } from '../src/roads/RoadGraph';
import { RoadManager } from '../src/roads/RoadManager';
import { IntersectionBuilder } from '../src/roads/IntersectionBuilder';
import { BuildingManager } from '../src/buildings/BuildingManager';
import { AmbientTrafficSystem } from '../src/simulation/AmbientTrafficSystem';
import { AmbientPedestrianSystem } from '../src/simulation/AmbientPedestrianSystem';
import {
  TrafficSignalSystem,
  APILL_PHASE,
  APILL_YELLOW_CLEARANCE_SEC,
  computeApillPhaseState,
  isEligibleApillIntersection,
} from '../src/simulation/TrafficSignalSystem';
import { WasmCoreBridge } from '../src/wasm/WasmCoreBridge';

function buildFourWayArterialCollectorGraph(): { graph: RoadGraph; centerId: string } {
  const graph = new RoadGraph();
  const nC = graph.getOrCreateNode(new THREE.Vector3(0, 0, 0));
  const nW = graph.getOrCreateNode(new THREE.Vector3(-80, 0, 0));
  const nE = graph.getOrCreateNode(new THREE.Vector3(80, 0, 0));
  const nN = graph.getOrCreateNode(new THREE.Vector3(0, 0, -80));
  const nS = graph.getOrCreateNode(new THREE.Vector3(0, 0, 80));
  graph.addEdge(nW.id, nC.id, 'arterial');
  graph.addEdge(nC.id, nE.id, 'arterial');
  graph.addEdge(nN.id, nC.id, 'collector');
  graph.addEdge(nC.id, nS.id, 'collector');
  return { graph, centerId: nC.id };
}

describe('Arscity v8.0 Gate 6 — APILL Traffic Lights & Synchronized Zebra Cross (WASM ABI 560)', () => {
  let scene: THREE.Scene;
  let terrain: Terrain;

  beforeEach(() => {
    scene = new THREE.Scene();
    terrain = new Terrain(scene, 400, 32);
  });

  it('1. Loads compiled public/wasm/arscity_core.wasm at ABI 560 with live signal exports & deterministic stop-line yielding', async () => {
    expect(WasmCoreBridge.EXPECTED_ABI_VERSION).toBe(560);
    const loaded = await WasmCoreBridge.init();
    expect(loaded).toBe(true);

    const core = WasmCoreBridge.createInstanceSync();
    expect(core).not.toBeNull();
    expect(core!.version).toBe(560);
    expect(core!.exports.arscity_core_version()).toBe(560);
    expect(core!.exports.traffic_signal_yellow_sec?.()).toBeCloseTo(2.5, 4);

    // Build 4-way junction inside isolated WASM instance and verify red/yellow stop-line yielding
    const ex = core!.exports;
    ex.traffic_reset();
    ex.traffic_set_signals_enabled(1);
    ex.traffic_set_signal_timing?.(6.0, 2.5);
    const nC = ex.traffic_add_node(1, 0, 0, 0);
    const nW = ex.traffic_add_node(2, -70, 0, 0);
    const nE = ex.traffic_add_node(3, 70, 0, 0);
    const nN = ex.traffic_add_node(4, 0, 0, -70);
    const nS = ex.traffic_add_node(5, 0, 0, 70);
    ex.traffic_add_edge(1, nW, nC, 0, 12, 70, -70, 0, 0, -46, 0, 0, -23, 0, 0, 0, 0, 0);
    ex.traffic_add_edge(2, nC, nE, 0, 12, 70, 0, 0, 0, 23, 0, 0, 46, 0, 0, 70, 0, 0);
    ex.traffic_add_edge(3, nN, nC, 1, 10, 70, 0, 0, -70, 0, 0, -46, 0, 0, -23, 0, 0, 0);
    ex.traffic_add_edge(4, nC, nS, 1, 10, 70, 0, 0, 0, 0, 0, 23, 0, 0, 46, 0, 0, 70);

    const built = ex.traffic_rebuild_agents(14, 0);
    expect(built).toBeGreaterThanOrEqual(8);

    // Force EW_YELLOW (2.5s yellow clearance): N-S red & approaching E-W yellow must trigger yielding flag
    ex.traffic_set_node_signal_phase?.(nC, APILL_PHASE.EW_YELLOW);
    let sawYieldCount = 0;
    let sawYieldFlag = false;
    const TRAFFIC_FLAG_YIELDING_SIGNAL = 1 << 5;
    for (let step = 0; step < 160; step++) {
      ex.traffic_step(0.05, 0, 0);
      const yc = ex.traffic_yielding_signal_count?.() ?? 0;
      if (yc > 0) sawYieldCount += yc;
      const flags = core!.u8View(ex.traffic_flags_ptr!(), built);
      for (let i = 0; i < built; i++) {
        if ((flags[i] & TRAFFIC_FLAG_YIELDING_SIGNAL) !== 0) {
          sawYieldFlag = true;
        }
      }
    }
    expect(sawYieldCount).toBeGreaterThan(0);
    expect(sawYieldFlag).toBe(true);
    ex.traffic_clear_signal_overrides?.();
  });

  it('2. Places automatic 3-color APILL traffic-light poles via IntersectionBuilder at 3-way & 4-way arterial/collector intersections (frozen static matrices)', () => {
    const { graph, centerId } = buildFourWayArterialCollectorGraph();
    const centerNode = graph.nodes.get(centerId)!;
    expect(isEligibleApillIntersection(centerNode, graph)).toBe(true);

    const mesh4Way = IntersectionBuilder.buildIntersectionMesh(centerNode, graph, terrain);
    expect(mesh4Way).not.toBeNull();

    const rig = mesh4Way!.getObjectByName(`ApillSignalRig_${centerId}`);
    expect(rig).toBeDefined();
    expect(rig!.getObjectByName('ApillBulb_EW_Red')).toBeDefined();
    expect(rig!.getObjectByName('ApillBulb_EW_Yellow')).toBeDefined();
    expect(rig!.getObjectByName('ApillBulb_EW_Green')).toBeDefined();
    expect(rig!.getObjectByName('ApillBulb_NS_Red')).toBeDefined();
    expect(rig!.getObjectByName('ApillBulb_NS_Yellow')).toBeDefined();
    expect(rig!.getObjectByName('ApillBulb_NS_Green')).toBeDefined();

    // Every pole & housing mesh must stay frozen (matrixAutoUpdate === false)
    rig!.traverse((obj) => {
      expect(obj.matrixAutoUpdate).toBe(false);
    });

    // Also test a 3-way T-junction with a collector
    const tGraph = new RoadGraph();
    const tC = tGraph.getOrCreateNode(new THREE.Vector3(0, 0, 0));
    const tW = tGraph.getOrCreateNode(new THREE.Vector3(-50, 0, 0));
    const tE = tGraph.getOrCreateNode(new THREE.Vector3(50, 0, 0));
    const tS = tGraph.getOrCreateNode(new THREE.Vector3(0, 0, 50));
    tGraph.addEdge(tW.id, tC.id, 'collector');
    tGraph.addEdge(tC.id, tE.id, 'collector');
    tGraph.addEdge(tC.id, tS.id, 'local');
    expect(isEligibleApillIntersection(tC, tGraph)).toBe(true);
    const mesh3Way = IntersectionBuilder.buildIntersectionMesh(tC, tGraph, terrain);
    expect(mesh3Way?.getObjectByName(`ApillSignalRig_${tC.id}`)).toBeDefined();

    // Pure alley/local-only 3-way node is NOT signalized with arterial/collector APILL
    const localGraph = new RoadGraph();
    const lC = localGraph.getOrCreateNode(new THREE.Vector3(0, 0, 0));
    const l1 = localGraph.getOrCreateNode(new THREE.Vector3(-30, 0, 0));
    const l2 = localGraph.getOrCreateNode(new THREE.Vector3(30, 0, 0));
    const l3 = localGraph.getOrCreateNode(new THREE.Vector3(0, 0, 30));
    localGraph.addEdge(l1.id, lC.id, 'local');
    localGraph.addEdge(lC.id, l2.id, 'local');
    localGraph.addEdge(lC.id, l3.id, 'alley');
    expect(isEligibleApillIntersection(lC, localGraph)).toBe(false);
    const meshLocal = IntersectionBuilder.buildIntersectionMesh(lC, localGraph, terrain);
    expect(meshLocal?.getObjectByName(`ApillSignalRig_${lC.id}`)).toBeUndefined();
  });

  it('3. Coordinates N-S vs E-W phases with exact 2.5s yellow clearance and never shows conflicting green lights', () => {
    expect(APILL_YELLOW_CLEARANCE_SEC).toBe(2.5);

    // Sample entire 17s full cycle in 0.25s increments
    let ewGreenTicks = 0;
    let ewYellowTicks = 0;
    let nsGreenTicks = 0;
    let nsYellowTicks = 0;

    for (let t = 0; t < 17.0; t += 0.25) {
      const st = computeApillPhaseState(t, 0, 6.0, 2.5);
      // Safety invariant: NEVER both green or green+yellow conflicting!
      expect(st.ewColor === 'green' && st.nsColor === 'green').toBe(false);
      expect(st.ewColor === 'green' && st.nsColor === 'yellow').toBe(false);
      expect(st.nsColor === 'green' && st.ewColor === 'yellow').toBe(false);
      // Yellow clearance forbids new pedestrian crossings on BOTH axes
      if (st.ewColor === 'yellow' || st.nsColor === 'yellow') {
        expect(st.ewPedWalk).toBe(false);
        expect(st.nsPedWalk).toBe(false);
      }
      if (st.phaseCode === APILL_PHASE.EW_GREEN) ewGreenTicks++;
      if (st.phaseCode === APILL_PHASE.EW_YELLOW) ewYellowTicks++;
      if (st.phaseCode === APILL_PHASE.NS_GREEN) nsGreenTicks++;
      if (st.phaseCode === APILL_PHASE.NS_YELLOW) nsYellowTicks++;
    }

    expect(ewGreenTicks).toBe(24);  // 6.0s / 0.25s
    expect(ewYellowTicks).toBe(10); // 2.5s / 0.25s
    expect(nsGreenTicks).toBe(24);  // 6.0s / 0.25s
    expect(nsYellowTicks).toBe(10); // 2.5s / 0.25s

    // Live 3D bulb emissive updates on TrafficSignalSystem bound to RoadManager IntersectionBuilder rig
    const rm = new RoadManager(scene);
    rm.terrain = terrain;
    const nC = rm.graph.getOrCreateNode(new THREE.Vector3(0, 0, 0));
    const nW = rm.graph.getOrCreateNode(new THREE.Vector3(-60, 0, 0));
    const nE = rm.graph.getOrCreateNode(new THREE.Vector3(60, 0, 0));
    const nN = rm.graph.getOrCreateNode(new THREE.Vector3(0, 0, -60));
    const nS = rm.graph.getOrCreateNode(new THREE.Vector3(0, 0, 60));
    rm.graph.addEdge(nW.id, nC.id, 'arterial');
    rm.graph.addEdge(nC.id, nE.id, 'arterial');
    rm.graph.addEdge(nN.id, nC.id, 'collector');
    rm.graph.addEdge(nC.id, nS.id, 'collector');
    rm.rebuildAll();

    const sigSys = new TrafficSignalSystem(scene);
    const count = sigSys.rebuildFromGraph(rm.graph, terrain, rm.masterGroup);
    expect(count).toBe(1);

    sigSys.setJunctionPhaseOverride(nC.id, APILL_PHASE.EW_YELLOW);
    const jState = sigSys.getJunctionState(nC.id)!;
    expect(jState.ewColor).toBe('yellow');
    expect(jState.nsColor).toBe('red');
    expect(jState.bulbSets[0].ewYellow.emissiveIntensity).toBeGreaterThan(1.0);
    expect(jState.bulbSets[0].ewGreen.emissiveIntensity).toBeLessThan(0.2);
    expect(jState.bulbSets[0].nsRed.emissiveIntensity).toBeGreaterThan(1.0);

    // Stop-line approach query blocks both red N-S and approaching yellow E-W
    expect(sigSys.isVehicleApproachingStopSignal(-10, 0, 1, 0)).toBe(true); // E-W approaching before stop line on yellow
    expect(sigSys.isVehicleApproachingStopSignal(0, -10, 0, 1)).toBe(true); // N-S approaching on red

    sigSys.setJunctionPhaseOverride(nC.id, APILL_PHASE.NS_GREEN);
    expect(sigSys.isVehicleApproachingStopSignal(0, -10, 0, 1)).toBe(false); // N-S green -> proceed
    expect(sigSys.isVehicleApproachingStopSignal(-10, 0, 1, 0)).toBe(true);  // E-W red -> hold

    sigSys.dispose();
    rm.dispose();
  });

  it('4. Synchronizes AmbientPedestrianSystem zebra-cross crossing phases & TS traffic stop-line yielding with active APILL signals', () => {
    const { graph, centerId } = buildFourWayArterialCollectorGraph();
    const bm = new BuildingManager(scene);
    const sigSys = new TrafficSignalSystem(scene);
    sigSys.rebuildFromGraph(graph, terrain);

    const traffic = new AmbientTrafficSystem(scene, graph, terrain, 24);
    traffic.setTrafficSignalSystem(sigSys);

    const peds = new AmbientPedestrianSystem(scene, graph, bm, terrain);
    peds.setDensity('normal');
    peds.setTrafficSignalSystem(sigSys);

    // Position a pedestrian near the intersection crosswalk heading East-West (dx=1, dz=0)
    const testPed = peds.agents.find((a) => a.zoneKind === 'sidewalk')!;
    expect(testPed).toBeDefined();
    testPed.position.set(7.5, 0.2, 5.5);
    testPed.headingYaw = Math.PI * 0.5; // walking +X (E-W axis)
    testPed.pauseTimer = 0;

    // Force NS_GREEN (E-W red, so E-W crosswalk is DON'T WALK)
    sigSys.setJunctionPhaseOverride(centerId, APILL_PHASE.NS_GREEN);
    const xwalkRed = sigSys.canPedestrianCrossAt(testPed.position.x, testPed.position.z, 1, 0);
    expect(xwalkRed.nearSignalizedCrosswalk).toBe(true);
    expect(xwalkRed.allowedToCross).toBe(false);

    peds.update(0.05);
    expect(testPed.isWaitingAtZebraCross).toBe(true);
    expect(testPed.isCrossingZebra).toBe(false);
    expect(testPed.currentWalkSpeed).toBe(0);
    expect(peds.getZebraCrossTelemetry().waitingAtZebraCount).toBeGreaterThanOrEqual(1);

    // Flip to EW_GREEN -> E-W crosswalk turns WALK!
    sigSys.setJunctionPhaseOverride(centerId, APILL_PHASE.EW_GREEN);
    const xwalkGreen = sigSys.canPedestrianCrossAt(testPed.position.x, testPed.position.z, 1, 0);
    expect(xwalkGreen.nearSignalizedCrosswalk).toBe(true);
    expect(xwalkGreen.allowedToCross).toBe(true);

    testPed.position.set(7.5, 0.2, 5.5);
    testPed.headingYaw = Math.PI * 0.5;
    peds.update(0.05);
    expect(testPed.isWaitingAtZebraCross).toBe(false);
    expect(testPed.isCrossingZebra).toBe(true);

    // Verify TS traffic solver also yields vehicles cleanly on EW_YELLOW
    sigSys.setJunctionPhaseOverride(centerId, APILL_PHASE.EW_YELLOW);
    let tsYielded = 0;
    for (let s = 0; s < 140; s++) {
      traffic.update(0.05);
      tsYielded += traffic.getYieldingSignalCount();
    }
    expect(tsYielded).toBeGreaterThan(0);

    peds.dispose();
    traffic.dispose();
    sigSys.dispose();
    bm.dispose();
  });

  it('5. Shares live bulb materials across ALL 4 corner mast & overhead cantilever bulbs and enforces WASM ABI 560 zebra-cross stopping', async () => {
    await WasmCoreBridge.init();
    const core = WasmCoreBridge.createInstanceSync()!;
    expect(core).not.toBeNull();

    // 4-way arterial intersection: all 4 poles (including overhead bulbs on ewPole2/nsPole2) share live materials
    const rm = new RoadManager(scene);
    rm.terrain = terrain;
    const nC = rm.graph.getOrCreateNode(new THREE.Vector3(0, 0, 0));
    const nW = rm.graph.getOrCreateNode(new THREE.Vector3(-70, 0, 0));
    const nE = rm.graph.getOrCreateNode(new THREE.Vector3(70, 0, 0));
    const nN = rm.graph.getOrCreateNode(new THREE.Vector3(0, 0, -70));
    const nS = rm.graph.getOrCreateNode(new THREE.Vector3(0, 0, 70));
    rm.graph.addEdge(nW.id, nC.id, 'arterial');
    rm.graph.addEdge(nC.id, nE.id, 'arterial');
    rm.graph.addEdge(nN.id, nC.id, 'arterial');
    rm.graph.addEdge(nC.id, nS.id, 'arterial');
    rm.rebuildAll();

    const sigSys = new TrafficSignalSystem(scene);
    sigSys.rebuildFromGraph(rm.graph, terrain, rm.masterGroup);
    const rig = rm.masterGroup.getObjectByName(`ApillSignalRig_${nC.id}`)!;
    const ewPole2 = rig.getObjectByName(`ApillPole_EW2_${nC.id}`)!;
    expect(ewPole2).toBeDefined();
    const ovYellow2 = ewPole2.getObjectByName('ApillBulb_EW_Overhead_Yellow') as THREE.Mesh;
    expect(ovYellow2).toBeDefined();

    // Flipping to EW_YELLOW MUST illuminate overhead bulb on corner 2 (not frozen!)
    sigSys.setJunctionPhaseOverride(nC.id, APILL_PHASE.EW_YELLOW);
    expect((ovYellow2.material as THREE.MeshStandardMaterial).emissiveIntensity).toBeGreaterThan(1.0);

    // WASM Traffic + WASM Pedestrians synchronized zebra-cross stopping
    const bm = new BuildingManager(scene);
    const traffic = new AmbientTrafficSystem(scene, rm.graph, terrain, 24);
    traffic.attachWasmCore(core);
    traffic.setTrafficSignalSystem(sigSys);
    expect(traffic.isUsingWasm()).toBe(true);

    const peds = new AmbientPedestrianSystem(scene, rm.graph, bm, terrain);
    peds.attachWasmCore(core);
    peds.setDensity('normal');
    peds.setTrafficSignalSystem(sigSys);
    expect(peds.isUsingWasm()).toBe(true);

    // Sync signals into WASM and confirm real per-frame traffic_step timing is recorded
    sigSys.setJunctionPhaseOverride(nC.id, APILL_PHASE.NS_GREEN);
    sigSys.update(0.05, core);
    traffic.update(0.05);
    expect(traffic.getLastWasmTickMs()).toBeGreaterThan(0);

    // Place WASM pedestrian 0 near crosswalk walking East-West while NS_GREEN (E-W DON'T WALK)
    const ex = core.exports;
    const pedCount = ex.pedestrian_agent_count();
    expect(pedCount).toBeGreaterThan(0);
    core.f32View(ex.pedestrian_pos_x_ptr(), pedCount)[0] = -8.0;
    core.f32View(ex.pedestrian_pos_z_ptr(), pedCount)[0] = 5.5;
    core.f32View(ex.pedestrian_yaw_ptr!(), pedCount)[0] = Math.PI * 0.5;
    core.u8View(ex.pedestrian_zone_kind_ptr!(), pedCount)[0] = 0;

    peds.update(0.05);
    expect(peds.agents[0].isWaitingAtZebraCross).toBe(true);
    expect(peds.agents[0].currentWalkSpeed).toBe(0);

    // Flip to EW_GREEN -> WASM pedestrian resumes walking across zebra cross
    sigSys.setJunctionPhaseOverride(nC.id, APILL_PHASE.EW_GREEN);
    sigSys.update(0.05, core);
    traffic.update(0.05);
    peds.update(0.05);
    expect(peds.agents[0].isWaitingAtZebraCross).toBe(false);
    expect(peds.agents[0].currentWalkSpeed).toBeGreaterThan(0.05);

    peds.dispose();
    traffic.dispose();
    sigSys.dispose();
    bm.dispose();
    rm.dispose();
  });
});
