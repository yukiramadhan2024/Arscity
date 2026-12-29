import * as THREE from 'three';
import type { Engine } from './Engine';
import { useUIStore } from '../../ui/state/useUIStore';
import {
  HALTE_SHELTER_HALF_DEPTH_M,
  HALTE_SHELTER_HALF_LENGTH_M,
} from '../../simulation/TransitWalkabilitySystem';
import {
  VEHICLE_PAINT_PALETTE,
  VEHICLE_ARCHETYPE_SPECS,
  type VehicleArchetype,
} from '../../simulation/ProceduralVehicleBuilder';
import { proceduralAudio } from '../../audio/ProceduralAudio';
import { InteriorInteractiveSystem } from '../../buildings/InteriorInteractiveSystem';
import type { ApillPhaseCode } from '../../simulation/TrafficSignalSystem';
import { LotManager } from '../../zones/LotManager';
import { ROAD_PROFILES } from '../../roads/RoadTypes';
import type { WeatherType } from '../../world/WeatherSystem';
import type { CloudDensityMode } from './LightingSystem';
import type { GraphicsQuality } from './GraphicsPresets';

export interface ArscityDebugBridge {
  getEngine(): Engine;
  loadMap(preset: 'malioboro' | 'simpang_layang' | 'empty' | 'saved'): Promise<{ buildings: number; roads: number; stops: number }>;
  clearSelection(): void;
  setTrafficEnabled(enabled: boolean): void;
  setTimeOfDay(hour: number, dayOfYear?: number): void;
  setWeather(weather: WeatherType, immediate?: boolean): void;
  setCloudDensityMode(mode: CloudDensityMode, immediate?: boolean): void;
  setRainbowPreview(enabled: boolean, immediate?: boolean): void;
  setGraphicsQuality(level: GraphicsQuality): void;
  stepSky(dtSec: number, steps?: number): ReturnType<ArscityDebugBridge['getSkyAuditState']>;
  getSkyAuditState(): {
    hour: number;
    dayOfYear: number;
    weather: WeatherType;
    cloudDensityMode: CloudDensityMode;
    cloudCoverage: number;
    cloudOctaves: number;
    cloudSilverLining: boolean;
    lunarDetail: boolean;
    cloudTime: number;
    sunAltitudeDeg: number;
    sunDirection: [number, number, number];
    sunDiscVisibility: number;
    moonDirection: [number, number, number];
    moonPhase: number;
    moonPhaseName: string;
    moonVisibility: number;
    rainbowIntensity: number;
    postRainRainbowActive: boolean;
    rainbowPreviewEnabled: boolean;
    rainbowAxis: [number, number, number];
    starOpacity: number;
    starVisible: boolean;
  };
  setCameraMode(mode: 'orbit' | 'first_person' | '2d' | 'cinematic_drone'): void;
  setOrbitCamera(pos: [number, number, number], target: [number, number, number]): void;
  setOrbitView(target: [number, number, number], distance: number, azimuthRad: number, polarRad: number): void;
  teleportFP(x: number, y: number, z: number, yawRad?: number, pitchRad?: number, options?: { handsFree?: boolean }): void;
  setHandsFree(enabled: boolean): void;
  selectMaterialPainter(materialId: string): void;
  paintAtCenter(): boolean;
  rotateFurniture(direction: 'left' | 'right', steps?: number): number;
  mountVehicle(
    kind: VehicleArchetype,
    pos?: [number, number, number],
    yawRad?: number,
    colorHex?: number
  ): ReturnType<ArscityDebugBridge['getVehicleState']>;
  stepDriving(
    controls: { throttle?: number; brakeReverse?: number; steer?: number; boost?: boolean; handbrake?: boolean },
    steps?: number,
    dt?: number
  ): ReturnType<ArscityDebugBridge['getVehicleState']>;
  setVehicleHorn(active: boolean): boolean;
  exitVehicle(): void;
  getVehicleState(): {
    isDriving: boolean;
    kind: string;
    headingYaw: number;
    yawDeg: number;
    suspensionRoll: number;
    chassisRollZ: number;
    chassisYawY: number;
    driftSlipAngle: number;
    driftSlipDeg: number;
    driftIntensity: number;
    isDrifting: boolean;
    visualSteerAngle: number;
    forwardSpeed: number;
    speedKmh: number;
    position: [number, number, number];
    skidmarkCount: number;
    tireSmokeCount: number;
    hornActive: boolean;
    tireScreechIntensity: number;
  };
  setSignalPhaseOverride(phase: ApillPhaseCode | null): void;
  getWorldAuditStats(): {
    halteCount: number;
    halteAsphaltOverlaps: number;
    haltes: Array<{ id: string; x: number; y: number; z: number; yaw: number; overlapsAsphalt: boolean }>;
    signalJunctionCount: number;
    signalPolesOnAsphalt: number;
    signalMultiLitAxes: number;
    signalDoubleHeadPoles: number;
    signalIntersections: Array<{
      nodeId: string;
      x: number;
      z: number;
      ewColor: string;
      nsColor: string;
      poleCount: number;
      litPerPole: number[];
    }>;
    trafficCount: number;
    trafficMaxGroundDeltaM: number;
    trafficMedianOverlaps: number;
    parkedVehicleCount: number;
    parkedBuildingIntersections: number;
    pedestrianCount: number;
    pedestrianMaxGroundDeltaM: number;
    buildingCount: number;
    buildings: Array<{
      id: string;
      presetKey: string;
      name: string;
      floors: number;
      x: number;
      y: number;
      z: number;
      width: number;
      length: number;
      rotationY: number;
    }>;
    flora: Array<{ type: string; x: number; y: number; z: number }>;
  };
  enterBuildingFloor(
    selector: { presetKey?: string; minFloors?: number; index?: number },
    floor: number,
    lookAt?: 'stairs' | 'window' | 'door' | 'wall' | 'center'
  ): {
    buildingId: string;
    presetKey: string;
    name: string;
    floor: number;
    totalFloors: number;
    playerPos: [number, number, number];
  } | null;
  openNearestDoor(): { doorId: string; isOpen: boolean } | null;
  placeFloraNearOrigin(type: string, x: number, z: number): { x: number; y: number; z: number } | null;
  getPerformanceTelemetry(): {
    fps: number;
    drawCalls: number;
    triangles: number;
    geometries: number;
    textures: number;
    programs: number;
    last2DSwitchMs: number;
    batchedChunks: number;
    batchedMeshes: number;
    consolidatedSourceMeshes: number;
    preloadSummary: import('./Engine').WorldPreloadSummary | null;
  };
  measure2DSwitchLatency(): {
    enter2DCpuMs: number;
    enter2DMs: number;
    exit2DCpuMs: number;
    exit2DMs: number;
    newProgramsCompiledIn2D: number;
    batchedChunksBefore: number;
    batchedChunksDuring2D: number;
    batchedChunksAfter: number;
    drawCalls3D: number;
    drawCalls2D: number;
    triangles3D: number;
    triangles2D: number;
  };
  setPerspectiveMode(mode: 'first_person' | 'third_person'): string;
  setAvatarConfig(partial: Partial<import('../../simulation/PlayerAvatarTypes').PlayerAvatarConfig>): import('../../simulation/PlayerAvatarTypes').PlayerAvatarConfig;
  sitOnHalte(stopIndex?: number, slotIndex?: number): {
    seatId: string;
    stopId: string;
    stopName: string;
    position: [number, number, number];
    yaw: number;
    seatedNpcCount: number;
  } | null;
  stageNpcShowcase(origin: [number, number, number], facingYaw: number): {
    stagedCount: number;
    variants: number[];
    positions: Array<[number, number, number]>;
  };
  getV87AuditTelemetry(): {
    drawCalls: number;
    triangles: number;
    last2DSwitchMs: number;
    batchedChunks: number;
    halteSeatCount: number;
    seatedHalteNpcCount: number;
    medianShrubInstances: number;
    medianPalmInstances: number;
    cafeSetInstances: number;
    bikeRackInstances: number;
    stringLightInstances: number;
    npcHasStylizedFaces: boolean;
    npcVariantCount: number;
    preloadStages: number;
  };
  getV90AuditTelemetry(): {
    flood: import('../../simulation/FloodSimulationSystem').FloodTelemetry;
    splashActiveCount: number;
    splashTotalBursts: number;
    venturi: ReturnType<import('../../simulation/VenturiWindCorridorSystem').VenturiWindCorridorSystem['getTelemetry']>;
    sunbeams: import('../../buildings/VolumetricSunbeamSystem').VolumetricSunbeamMetrics;
    chrono: import('../../simulation/ChronoUrbanismSystem').ChronoUrbanismTelemetry;
    construction: { count: number; avgProgressPct: number; speedMultiplier: 1 | 5 };
    citizenFollowTripKey: string | null;
    facadeRenovationBuildingId: string | null;
  };
  getV100AuditTelemetry(): {
    drawCalls: number;
    triangles: number;
    programs: number;
    last2DSwitchMs: number;
    fpsCap: number;
    roadBatchStats: {
      batchedMeshes: number;
      consolidatedSourceMeshes: number;
      visibleRoadDrawCalls: number;
    };
    buildingBatchStats: {
      batchedChunks: number;
      batchedMeshes: number;
      consolidatedSourceMeshes: number;
      batchedGlassMeshes: number;
      batchedAuxMeshes: number;
    };
    sceneGroupBreakdown: Array<{ name: string; visibleMeshes: number }>;
    planarReflection: ReturnType<import('./PlanarReflectionPass').PlanarReflectionPass['getDiagnostics']>;
    dualCascadeShadows: ReturnType<import('./LightingSystem').LightingSystem['getDualCascadeShadowState']>;
    archvizPost: ReturnType<import('./PostProcessingManager').PostProcessingManager['getArchvizPostState']>;
    gpuDiagnostics: ReturnType<Engine['getGpuInfo']>;
  };
}

export function createArscityDebugBridge(engine: Engine): ArscityDebugBridge {
  const getVehicleState = (): ReturnType<ArscityDebugBridge['getVehicleState']> => {
    const fp = engine.firstPersonController;
    const phys = fp.activeVehiclePhysics;
    const visual = fp.activeVehicleVisual;
    return {
      isDriving: fp.isDrivingMode,
      kind: phys.archetype,
      headingYaw: phys.headingYaw,
      yawDeg: THREE.MathUtils.radToDeg(phys.headingYaw),
      suspensionRoll: phys.suspensionRoll,
      chassisRollZ: visual ? visual.chassisPivot.rotation.z : -phys.suspensionRoll,
      chassisYawY: visual ? visual.chassisPivot.rotation.y : phys.driftSlipAngle,
      driftSlipAngle: phys.driftSlipAngle,
      driftSlipDeg: THREE.MathUtils.radToDeg(phys.driftSlipAngle),
      driftIntensity: phys.driftIntensity,
      isDrifting: phys.isDrifting,
      visualSteerAngle: phys.visualSteerAngle,
      forwardSpeed: phys.forwardSpeed,
      speedKmh: phys.getSpeedKmh(),
      position: [phys.position.x, phys.position.y, phys.position.z],
      skidmarkCount: fp.skidmarkPool?.getActiveCount() ?? 0,
      tireSmokeCount: fp.tireSmokePool?.getActiveCount() ?? 0,
      hornActive: proceduralAudio.isVehicleHornActive(),
      tireScreechIntensity: proceduralAudio.getTireScreechIntensity(),
    };
  };

  return {
    getEngine: () => engine,

    async loadMap(preset: 'malioboro' | 'simpang_layang' | 'empty' | 'saved') {
      useUIStore.setState({ isLoggedIn: true, currentScreen: 'game', isMapHubOpen: false });
      await engine.loadMap(preset);
      engine.setTimeOfDay(10.5, 172);
      useUIStore.setState({ timeOfDay: 10.5 });
      return {
        buildings: engine.buildingManager.buildings.size,
        roads: engine.roadManager.graph.edges.size,
        stops: engine.transitWalkabilitySystem.getReport().stopCount,
      };
    },

    clearSelection() {
      try {
        engine.buildingManager.selectBuilding(null);
      } catch {}
      try {
        useUIStore.setState({ selectedEntity: null } as any);
      } catch {}
    },

    setTrafficEnabled(enabled: boolean) {
      engine.ambientTrafficSystem.setEnabled(enabled);
      engine.brtTransitManager.setCarFreeCorridorPaused(!enabled);
    },

    setTimeOfDay(hour: number, dayOfYear: number = 172) {
      engine.setTimeOfDay(hour, dayOfYear);
      useUIStore.setState({ timeOfDay: hour, dayOfYear });
    },

    setWeather(weather: WeatherType, immediate: boolean = false) {
      engine.setWeather(weather, immediate);
      useUIStore.setState({ weather });
    },

    setCloudDensityMode(mode: CloudDensityMode, immediate: boolean = false) {
      engine.setCloudDensityMode(mode, immediate);
      useUIStore.setState({ cloudDensityMode: mode });
    },

    setRainbowPreview(enabled: boolean, immediate: boolean = false) {
      engine.setRainbowPreview(enabled, immediate);
      useUIStore.setState({ rainbowPreview: enabled });
    },

    setGraphicsQuality(level: GraphicsQuality) {
      engine.setGraphicsQuality(level);
      useUIStore.setState({ graphicsQuality: level });
    },

    getSkyAuditState() {
      const ls = engine.lightingSystem;
      const u = ls.getSkyDomeUniforms();
      const sDir = u.uSunDirection.value as THREE.Vector3;
      const mDir = u.uMoonDirection.value as THREE.Vector3;
      const rAxis = u.uRainbowAxis.value as THREE.Vector3;
      const starMat = ls.starPoints?.material as THREE.PointsMaterial | undefined;
      return {
        hour: ls.currentHour,
        dayOfYear: ls.currentDayOfYear,
        weather: engine.weatherSystem.currentWeather,
        cloudDensityMode: ls.cloudDensityMode,
        cloudCoverage: Number((u.uCloudCoverage.value as number).toFixed(4)),
        cloudOctaves: Number(u.uCloudOctaves.value),
        cloudSilverLining: Number(u.uCloudSilverLining.value) > 0.5,
        lunarDetail: Number(u.uLunarDetail.value) > 0.5,
        cloudTime: Number((u.uCloudTime.value as number).toFixed(3)),
        sunAltitudeDeg: Number(ls.currentSolarCoords.altitudeDegrees.toFixed(2)),
        sunDirection: [
          Number(sDir.x.toFixed(4)),
          Number(sDir.y.toFixed(4)),
          Number(sDir.z.toFixed(4)),
        ],
        sunDiscVisibility: Number((u.uSunDiscVisibility.value as number).toFixed(4)),
        moonDirection: [
          Number(mDir.x.toFixed(4)),
          Number(mDir.y.toFixed(4)),
          Number(mDir.z.toFixed(4)),
        ],
        moonPhase: Number((u.uMoonPhase.value as number).toFixed(4)),
        moonPhaseName: ls.currentLunarState.phaseName,
        moonVisibility: Number((u.uMoonVisibility.value as number).toFixed(4)),
        rainbowIntensity: Number((u.uRainbowIntensity.value as number).toFixed(4)),
        postRainRainbowActive: ls.postRainRainbowActive,
        rainbowPreviewEnabled: ls.rainbowPreviewEnabled,
        rainbowAxis: [
          Number(rAxis.x.toFixed(4)),
          Number(rAxis.y.toFixed(4)),
          Number(rAxis.z.toFixed(4)),
        ],
        starOpacity: Number((starMat?.opacity ?? 0).toFixed(4)),
        starVisible: Boolean(ls.starPoints?.visible),
      };
    },

    stepSky(dtSec: number, steps: number = 1) {
      for (let i = 0; i < steps; i++) {
        engine.weatherSystem.update(dtSec, engine.cameraController.activeCamera.position);
        engine.lightingSystem.updateSky(
          dtSec,
          engine.weatherSystem.getWindStrength(),
          engine.weatherSystem.getWetnessFactor()
        );
      }
      return this.getSkyAuditState();
    },

    setCameraMode(mode) {
      engine.setCameraMode(mode);
      useUIStore.setState({ cameraMode: mode });
      if (mode === 'first_person') {
        engine.firstPersonController.isPointerLocked = true;
        engine.firstPersonController.emitState();
      }
    },

    setOrbitCamera(pos, target) {
      if (engine.currentCameraMode !== 'orbit') {
        engine.setCameraMode('orbit');
        useUIStore.setState({ cameraMode: 'orbit' });
      }
      const dx = pos[0] - target[0];
      const dy = pos[1] - target[1];
      const dz = pos[2] - target[2];
      const dist = Math.max(1.5, Math.hypot(dx, dy, dz));
      const polar = THREE.MathUtils.clamp(Math.acos(THREE.MathUtils.clamp(dy / dist, -1, 1)), 0.06, 1.52);
      const azimuth = Math.atan2(dx, dz);
      const cc = engine.cameraController;
      cc.minDistance = Math.min(cc.minDistance, Math.max(1.2, dist * 0.6));
      cc.maxPolar = Math.max(cc.maxPolar, polar + 0.05);
      cc.setOrbitView(new THREE.Vector3(target[0], target[1], target[2]), dist, azimuth, polar, true);
      cc.camera.position.set(pos[0], pos[1], pos[2]);
      cc.camera.lookAt(target[0], target[1], target[2]);
      cc.camera.updateMatrixWorld(true);
    },

    setOrbitView(target, distance, azimuthRad, polarRad) {
      if (engine.currentCameraMode !== 'orbit') {
        engine.setCameraMode('orbit');
        useUIStore.setState({ cameraMode: 'orbit' });
      }
      const cc = engine.cameraController;
      cc.minDistance = Math.min(cc.minDistance, Math.max(1.2, distance * 0.6));
      cc.maxPolar = Math.max(cc.maxPolar, polarRad + 0.05);
      cc.setOrbitView(new THREE.Vector3(target[0], target[1], target[2]), distance, azimuthRad, polarRad, true);
    },

    teleportFP(x, y, z, yawRad = 0, pitchRad = 0, options) {
      const fp = engine.firstPersonController;
      if (engine.currentCameraMode !== 'first_person') {
        engine.setCameraMode('first_person');
        useUIStore.setState({ cameraMode: 'first_person' });
      }
      if (fp.isDrivingMode) {
        fp.exitVehicle(false);
      }
      fp.isPointerLocked = true;
      fp.isDrawerOpen = false;
      fp.isPhotoModeOpen = false;
      if (options?.handsFree !== undefined) {
        fp.setHandsFreeMode(options.handsFree);
      }
      fp.position.set(x, y, z);
      fp.yaw = yawRad;
      fp.pitch = pitchRad;
      fp.currentVelocityX = 0;
      fp.currentVelocityZ = 0;
      fp.update(0.016);
      fp.isPointerLocked = true;
      fp.emitState();
    },

    setHandsFree(enabled: boolean) {
      const fp = engine.firstPersonController;
      fp.setHandsFreeMode(enabled);
      fp.isPointerLocked = true;
      useUIStore.setState({ fpHandsFreeMode: enabled });
      fp.emitState();
    },

    selectMaterialPainter(materialId: string) {
      const fp = engine.firstPersonController;
      fp.setHandsFreeMode(false);
      fp.selectedMaterialId = materialId;
      fp.activeTool = 'material_painter';
      fp.isPointerLocked = true;
      fp.update(0.016);
      fp.emitState();
    },

    paintAtCenter() {
      const fp = engine.firstPersonController;
      fp.update(0.016);
      const hadHover = Boolean(fp.hoveredSurface);
      const targetBldId = fp.hoveredSurface?.buildingId || fp.insideBuildingId;
      fp.executePlacement();
      fp.emitState();
      const bld = targetBldId ? engine.buildingManager.buildings.get(targetBldId) : null;
      const paintedCount = bld?.userData?.paintedWallSurfaces ? Object.keys(bld.userData.paintedWallSurfaces).length : 0;
      return hadHover || paintedCount > 0;
    },

    rotateFurniture(direction, steps = 1) {
      const fp = engine.firstPersonController;
      fp.setHandsFreeMode(false);
      const delta = (direction === 'left' ? -1 : 1) * (Math.PI / 12) * steps;
      fp.rotatePlacement(delta);
      fp.emitState();
      return THREE.MathUtils.radToDeg(fp.placementRotation);
    },

    mountVehicle(kind, pos, yawRad = 0, colorHex) {
      const fp = engine.firstPersonController;
      if (engine.currentCameraMode !== 'first_person') {
        engine.setCameraMode('first_person');
        useUIStore.setState({ cameraMode: 'first_person' });
      }
      fp.isPointerLocked = true;
      fp.isDrawerOpen = false;
      fp.isPhotoModeOpen = false;

      let px = pos ? pos[0] : 0;
      let pz = pos ? pos[2] : 0;
      if (!pos) {
        // Pick midpoint of the longest arterial or collector edge so vehicle sits cleanly on asphalt
        let bestEdge: any = null;
        for (const e of engine.roadManager.graph.edges.values()) {
          if (e.type === 'arterial' || e.type === 'collector' || e.type === 'local') {
            if (!bestEdge || e.length > bestEdge.length) bestEdge = e;
          }
        }
        if (bestEdge) {
          const mid = engine.roadManager.graph.sampleBezier(bestEdge.controlPoints, 0.5);
          const ahead = engine.roadManager.graph.sampleBezier(bestEdge.controlPoints, 0.55);
          px = mid.x;
          pz = mid.z;
          yawRad = Math.atan2(ahead.x - mid.x, ahead.z - mid.z);
        }
      }
      const py = pos
        ? pos[1]
        : engine.terrain.getExactGroundSupportY(px, pz, 'asphalt');

      const paletteIdx = kind === 'compact_scooter' ? 6 : kind === 'maxi_scooter' ? 3 : 7;
      fp.enterVehicle(
        {
          kind,
          colorHex: colorHex ?? VEHICLE_PAINT_PALETTE[paletteIdx],
          position: new THREE.Vector3(px, py, pz),
          headingYaw: yawRad,
          pitch: 0,
        },
        false
      );
      fp.isPointerLocked = true;
      fp.update(0.016);
      return getVehicleState();
    },

    stepDriving(controls, steps = 20, dt = 0.03) {
      const fp = engine.firstPersonController;
      const keys = (fp as unknown as { keysDown: Set<string> }).keysDown;
      keys.clear();
      if ((controls.throttle ?? 0) > 0) keys.add('KeyW');
      if ((controls.brakeReverse ?? 0) > 0) keys.add('KeyS');
      if ((controls.steer ?? 0) > 0) keys.add('KeyA');
      if ((controls.steer ?? 0) < 0) keys.add('KeyD');
      if (controls.boost) keys.add('ShiftLeft');
      if (controls.handbrake) keys.add('Space');

      for (let i = 0; i < steps; i++) {
        fp.update(dt);
      }
      keys.clear();
      fp.isPointerLocked = true;
      return getVehicleState();
    },

    setVehicleHorn(active: boolean) {
      const fp = engine.firstPersonController;
      if (active) {
        fp.startVehicleHorn();
      } else {
        fp.stopVehicleHorn();
      }
      return proceduralAudio.isVehicleHornActive();
    },

    exitVehicle() {
      engine.firstPersonController.exitVehicle(false);
    },

    getVehicleState,

    setSignalPhaseOverride(phase) {
      for (const j of engine.trafficSignalSystem.junctions.values()) {
        engine.trafficSignalSystem.setJunctionPhaseOverride(j.nodeId, phase);
      }
    },

    getWorldAuditStats() {
      const rm = engine.roadManager;
      const terr = engine.terrain;
      const report = engine.transitWalkabilitySystem.getReport();

      let halteAsphaltOverlaps = 0;
      const haltes = report.stops.map((s) => {
        const fwdX = Math.sin(s.yaw);
        const fwdZ = Math.cos(s.yaw);
        const sideX = Math.cos(s.yaw);
        const sideZ = -Math.sin(s.yaw);
        let overlaps = false;
        for (const [lx, lz] of [
          [0, 0],
          [HALTE_SHELTER_HALF_LENGTH_M, HALTE_SHELTER_HALF_DEPTH_M],
          [-HALTE_SHELTER_HALF_LENGTH_M, HALTE_SHELTER_HALF_DEPTH_M],
          [HALTE_SHELTER_HALF_LENGTH_M, -HALTE_SHELTER_HALF_DEPTH_M],
          [-HALTE_SHELTER_HALF_LENGTH_M, -HALTE_SHELTER_HALF_DEPTH_M],
        ] as Array<[number, number]>) {
          const wx = s.position.x + sideX * lx + fwdX * lz;
          const wz = s.position.z + sideZ * lx + fwdZ * lz;
          if (rm.isPointOnRoadAsphalt(wx, wz, 0.15)) {
            overlaps = true;
            break;
          }
        }
        if (overlaps) halteAsphaltOverlaps++;
        return {
          id: s.id,
          x: Number(s.position.x.toFixed(2)),
          y: Number(s.position.y.toFixed(3)),
          z: Number(s.position.z.toFixed(2)),
          yaw: Number(s.yaw.toFixed(3)),
          overlapsAsphalt: overlaps,
        };
      });

      let signalPolesOnAsphalt = 0;
      let signalMultiLitAxes = 0;
      let signalDoubleHeadPoles = 0;
      const signalIntersections: ReturnType<ArscityDebugBridge['getWorldAuditStats']>['signalIntersections'] = [];

      for (const j of engine.trafficSignalSystem.junctions.values()) {
        const rig =
          rm.masterGroup.getObjectByName(`ApillSignalRig_${j.nodeId}`) ??
          engine.trafficSignalSystem.rootGroup;
        let poleCount = 0;
        const litPerPole: number[] = [];

        for (const b of j.bulbSets) {
          const ewLit =
            (b.ewRed.emissiveIntensity > 0.5 ? 1 : 0) +
            (b.ewYellow.emissiveIntensity > 0.5 ? 1 : 0) +
            (b.ewGreen.emissiveIntensity > 0.5 ? 1 : 0);
          const nsLit =
            (b.nsRed.emissiveIntensity > 0.5 ? 1 : 0) +
            (b.nsYellow.emissiveIntensity > 0.5 ? 1 : 0) +
            (b.nsGreen.emissiveIntensity > 0.5 ? 1 : 0);
          if (ewLit !== 1) signalMultiLitAxes++;
          if (nsLit !== 1) signalMultiLitAxes++;
          litPerPole.push(ewLit, nsLit);
        }

        if (rig) {
          for (const child of rig.children) {
            if (!child.name.startsWith('ApillPole_')) continue;
            if (!child.name.endsWith(`_${j.nodeId}`)) continue;
            poleCount++;
            if (rm.isPointOnRoadAsphalt(child.position.x, child.position.z, 0.05)) {
              signalPolesOnAsphalt++;
            }
            let housingCount = 0;
            child.traverse((obj) => {
              if (obj.name.startsWith('ApillHousing_')) housingCount++;
            });
            if (housingCount > 1) signalDoubleHeadPoles++;
          }
        }

        signalIntersections.push({
          nodeId: j.nodeId,
          x: Number(j.position.x.toFixed(2)),
          z: Number(j.position.z.toFixed(2)),
          ewColor: j.ewColor,
          nsColor: j.nsColor,
          poleCount,
          litPerPole,
        });
      }

      let trafficMaxGroundDeltaM = 0;
      let trafficMedianOverlaps = 0;
      const medianEdges = Array.from(rm.graph.edges.values()).filter((e) => {
        const p = { ...ROAD_PROFILES[e.type], ...e.customProfile };
        return Boolean(p.hasMedian && p.medianWidth > 0 && e.length >= 24);
      });
      const checkVehicleMedianOverlap = (vx: number, vz: number, vehHalfW: number): boolean => {
        for (const edge of medianEdges) {
          const p = { ...ROAD_PROFILES[edge.type], ...edge.customProfile };
          const halfW = (p.width || 26) * 0.5;
          const halfMed = Math.min(p.medianWidth, halfW * 0.45) * 0.5;
          const p0 = edge.controlPoints[0];
          const p1 = edge.controlPoints[edge.controlPoints.length - 1];
          const segX = p1.x - p0.x;
          const segZ = p1.z - p0.z;
          const segLen = Math.hypot(segX, segZ);
          if (segLen < 1) continue;
          const proj = ((vx - p0.x) * segX + (vz - p0.z) * segZ) / segLen;
          if (proj < segLen * 0.10 || proj > segLen * 0.90) continue;
          const latDist = Math.abs(((vx - p0.x) * -segZ + (vz - p0.z) * segX) / segLen);
          if (latDist < halfMed + vehHalfW - 0.05) {
            return true;
          }
        }
        return false;
      };
      for (const a of engine.ambientTrafficSystem.agents) {
        const exactY = terr.getExactGroundSupportY(a.position.x, a.position.z, 'asphalt');
        const delta = Math.abs(a.position.y - exactY);
        if (delta > trafficMaxGroundDeltaM) trafficMaxGroundDeltaM = delta;
        const spec = VEHICLE_ARCHETYPE_SPECS[a.kind];
        if (checkVehicleMedianOverlap(a.position.x, a.position.z, (spec?.width ?? 1.8) * 0.5)) {
          trafficMedianOverlaps++;
        }
      }
      for (const bus of engine.brtTransitManager.buses) {
        if (checkVehicleMedianOverlap(bus.position.x, bus.position.z, 1.06)) {
          trafficMedianOverlaps++;
        }
      }

      const allBlds = Array.from(engine.buildingManager.buildings.values());
      let parkedBuildingIntersections = 0;
      for (const pv of engine.ambientTrafficSystem.lotParkedVehicles) {
        for (const b of allBlds) {
          if (LotManager.doesVehicleOverlapBuilding(pv.position, pv.headingYaw, pv.kind, b, 0.55)) {
            parkedBuildingIntersections++;
            break;
          }
        }
      }

      let pedestrianMaxGroundDeltaM = 0;
      for (const p of engine.ambientPedestrianSystem.agents) {
        const exactY =
          p.zoneKind === 'plaza'
            ? Math.max(0, terr.getDesignSurfaceHeightAt(p.position.x, p.position.z)) + 0.06
            : terr.getExactGroundSupportY(p.position.x, p.position.z, 'sidewalk');
        const delta = Math.abs(p.position.y - exactY);
        if (delta > pedestrianMaxGroundDeltaM) pedestrianMaxGroundDeltaM = delta;
      }

      const buildings = Array.from(engine.buildingManager.buildings.values()).map((b) => ({
        id: b.id,
        presetKey: b.presetKey || '',
        name: b.name || '',
        floors: b.floorCount || 1,
        x: Number(b.position.x.toFixed(2)),
        y: Number(b.position.y.toFixed(2)),
        z: Number(b.position.z.toFixed(2)),
        width: b.width || 10,
        length: b.length || 10,
        rotationY: b.rotationY || 0,
      }));

      const flora: Array<{ type: string; x: number; y: number; z: number }> = [];
      for (const item of engine.landscapeManager.items.values()) {
        flora.push({
          type: String(item.type),
          x: Number(item.position.x.toFixed(2)),
          y: Number(item.position.y.toFixed(2)),
          z: Number(item.position.z.toFixed(2)),
        });
      }

      return {
        halteCount: haltes.length,
        halteAsphaltOverlaps,
        haltes,
        signalJunctionCount: signalIntersections.length,
        signalPolesOnAsphalt,
        signalMultiLitAxes,
        signalDoubleHeadPoles,
        signalIntersections,
        trafficCount: engine.ambientTrafficSystem.agents.length,
        trafficMaxGroundDeltaM: Number(trafficMaxGroundDeltaM.toFixed(4)),
        trafficMedianOverlaps,
        parkedVehicleCount: engine.ambientTrafficSystem.lotParkedVehicles.length,
        parkedBuildingIntersections,
        pedestrianCount: engine.ambientPedestrianSystem.agents.length,
        pedestrianMaxGroundDeltaM: Number(pedestrianMaxGroundDeltaM.toFixed(4)),
        buildingCount: buildings.length,
        buildings,
        flora,
      };
    },

    enterBuildingFloor(selector, floor = 1, lookAt = 'center') {
      const list = Array.from(engine.buildingManager.buildings.values());
      let bld = list.find((b) => {
        if (selector.presetKey && b.presetKey === selector.presetKey) return true;
        return false;
      });
      if (!bld && selector.minFloors) {
        bld = list.find((b) => (b.floorCount || 1) >= selector.minFloors!);
      }
      if (!bld && selector.index !== undefined) {
        bld = list[selector.index];
      }
      if (!bld) bld = list[0];
      if (!bld) return null;

      const totalFloors = Math.max(1, bld.floorCount || 1);
      const safeFloor = Math.max(1, Math.min(totalFloors, floor));
      const plinth = bld.plinthHeight ?? 0.35;
      const flH = bld.floorHeight || 3.2;
      const floorY = bld.position.y + plinth + (safeFloor - 1) * flH;
      const rot = bld.rotationY || 0;
      const cos = Math.cos(rot);
      const sin = Math.sin(rot);
      const toWorld = (lx: number, lz: number): [number, number] => [
        bld!.position.x + lx * cos + lz * sin,
        bld!.position.z - lx * sin + lz * cos,
      ];

      let localX = 0;
      let localZ = 0;
      let localTargetX = 0;
      let localTargetZ = -3.0;
      let pitch = -0.05;

      const sw = bld.stairwellSpec || bld.userData?.stairwellSpec;
      const hw = (bld.width || 10) * 0.5;
      const hl = (bld.length || 10) * 0.5;

      if (lookAt === 'stairs' && sw) {
        if (safeFloor === 1) {
          // Stand on Floor 1 looking directly up the stairs & open stairwell ceiling cutout
          localX = Math.min(hw - 0.95, sw.x + 2.4);
          localZ = Math.max(-hl + 1.0, sw.z - 2.6);
          localTargetX = sw.x;
          localTargetZ = sw.z + 0.5;
          pitch = 0.22;
        } else {
          // Stand on Floor 2+ looking down into the open stairwell hole with 0.95m 3-sided guardrails
          localX = Math.min(hw - 0.9, sw.x + 2.5);
          localZ = Math.min(hl - 0.9, sw.z + 2.1);
          localTargetX = sw.x;
          localTargetZ = sw.z - 0.2;
          pitch = -0.34;
        }
      } else if (lookAt === 'window') {
        // Stand inside Floor 2 looking straight through the punched front/side see-through window to street & sky!
        localX = Math.min(hw - 1.1, hw * 0.35);
        localZ = Math.max(-hl + 1.4, hl * 0.15);
        localTargetX = localX;
        localTargetZ = hl + 8.0;
        pitch = -0.02;
      } else if (lookAt === 'door') {
        // Stand 2.8m inside front entrance looking straight at the open interactive double door & street outside!
        localX = 0.2;
        localZ = Math.max(-hl + 1.2, hl - 2.8);
        localTargetX = 0;
        localTargetZ = hl + 4.0;
        pitch = -0.04;
      } else if (lookAt === 'wall') {
        // Stand inside Floor 1 facing the interior right wall cleanly for wall paint tool before/after
        localX = Math.max(-hw + 1.2, 0.2);
        localZ = 0.2;
        localTargetX = hw + 2.0;
        localTargetZ = 0.2;
        pitch = 0.0;
      }

      const [wx, wz] = toWorld(localX, localZ);
      const [tx, tz] = toWorld(localTargetX, localTargetZ);
      // FirstPersonController camera lookAt uses (+sin(yaw), +cos(yaw)) forward vector
      const yaw = Math.atan2(tx - wx, tz - wz);

      const fp = engine.firstPersonController;
      if (engine.currentCameraMode !== 'first_person') {
        engine.setCameraMode('first_person');
        useUIStore.setState({ cameraMode: 'first_person' });
      }
      if (fp.isDrivingMode) fp.exitVehicle(false);
      fp.targetFloor = safeFloor;
      fp.currentFloor = safeFloor;
      fp.position.set(wx, floorY + fp.eyeHeight, wz);
      fp.yaw = yaw;
      fp.pitch = pitch;
      fp.isPointerLocked = true;
      fp.isDrawerOpen = false;
      fp.update(0.016);
      fp.isPointerLocked = true;
      fp.emitState();

      return {
        buildingId: bld.id,
        presetKey: bld.presetKey || '',
        name: bld.name || '',
        floor: fp.currentFloor,
        totalFloors,
        playerPos: [fp.position.x, fp.position.y, fp.position.z],
      };
    },

    openNearestDoor() {
      const fp = engine.firstPersonController;
      const iis = InteriorInteractiveSystem.getInstance();
      let nearest: { id: string; isOpen: boolean } | null = null;
      let bestDistSq = 6.5 * 6.5;
      for (const door of iis.doors.values()) {
        if (door.group?.parent) {
          door.group.updateMatrixWorld(true);
          if (door.doorCenterLocal) {
            door.worldPosition.copy(door.doorCenterLocal).applyMatrix4(door.group.matrixWorld);
          } else {
            door.group.getWorldPosition(door.worldPosition);
          }
        }
        const dSq = door.worldPosition.distanceToSquared(fp.position);
        if (dSq < bestDistSq) {
          bestDistSq = dSq;
          nearest = door;
        }
      }
      if (!nearest) return null;
      // Ensure manual open state holds even if an NPC previously triggered this door
      if (!nearest.isOpen || !(nearest as any).manualHoldOpen) {
        (nearest as any).targetRatio = 0;
        iis.toggleDoor(nearest.id, fp.position);
      }
      // Advance animation so door swings fully open (~88 deg) for immediate screenshot capture
      for (let i = 0; i < 24; i++) {
        iis.update(0.05, fp.position, true, undefined, undefined, false);
      }
      return { doorId: nearest.id, isOpen: nearest.isOpen };
    },

    placeFloraNearOrigin(type, x, z) {
      const y = engine.terrain.getHeightAt(x, z);
      engine.landscapeManager.addItem(
        {
          id: `debug_flora_${type}_${Date.now()}_${Math.round(x)}_${Math.round(z)}`,
          type: type as any,
          position: new THREE.Vector3(x, y, z),
          rotationY: 0,
          scale: 1.0,
          radius: 2.2,
        },
        { skipAnimation: true }
      );
      return { x, y, z };
    },

    getPerformanceTelemetry() {
      const perf = engine.getPerformanceStats();
      const batch = engine.buildingManager.getBatchedDrawCallStats();
      return {
        fps: perf.fps,
        drawCalls: perf.drawCalls,
        triangles: perf.triangles,
        geometries: perf.geometries,
        textures: perf.textures,
        programs: perf.programs,
        last2DSwitchMs: engine.last2DSwitchMs,
        batchedChunks: batch.batchedChunks,
        batchedMeshes: batch.batchedMeshes,
        consolidatedSourceMeshes: batch.consolidatedSourceMeshes,
        preloadSummary: engine.lastPreloadSummary,
      };
    },

    measure2DSwitchLatency() {
      const batchBefore = engine.buildingManager.getBatchedDrawCallStats().batchedChunks;
      engine.renderer.render(engine.scene, engine.cameraController.activeCamera);
      const drawCalls3D = engine.renderer.info.render.calls;
      const triangles3D = engine.renderer.info.render.triangles;
      const programsBefore = engine.renderer.info.programs?.length ?? 0;

      const tEnter0 = performance.now();
      engine.setCameraMode('2d');
      useUIStore.setState({ cameraMode: '2d' });
      const enter2DCpuMs = Number((performance.now() - tEnter0).toFixed(2));
      const batchDuring2D = engine.buildingManager.getBatchedDrawCallStats().batchedChunks;
      // Honestly include the FIRST actual rendered 2D frame in end-to-end switch latency!
      engine.renderer.render(engine.scene, engine.cameraController.activeCamera);
      const enter2DMs = Number((performance.now() - tEnter0).toFixed(2));
      const programsAfter2D = engine.renderer.info.programs?.length ?? 0;
      const drawCalls2D = engine.renderer.info.render.calls;
      const triangles2D = engine.renderer.info.render.triangles;

      const tExit0 = performance.now();
      engine.setCameraMode('orbit');
      useUIStore.setState({ cameraMode: 'orbit' });
      const exit2DCpuMs = Number((performance.now() - tExit0).toFixed(2));
      engine.renderer.render(engine.scene, engine.cameraController.activeCamera);
      const exit2DMs = Number((performance.now() - tExit0).toFixed(2));
      const batchAfter = engine.buildingManager.getBatchedDrawCallStats().batchedChunks;

      return {
        enter2DCpuMs,
        enter2DMs,
        exit2DCpuMs,
        exit2DMs,
        newProgramsCompiledIn2D: Math.max(0, programsAfter2D - programsBefore),
        batchedChunksBefore: batchBefore,
        batchedChunksDuring2D: batchDuring2D,
        batchedChunksAfter: batchAfter,
        drawCalls3D,
        drawCalls2D,
        triangles3D,
        triangles2D,
      };
    },

    setPerspectiveMode(mode) {
      const fp = engine.firstPersonController;
      const res = fp.setPerspectiveMode(mode);
      fp.update(0.016);
      return res;
    },

    setAvatarConfig(partial) {
      const fp = engine.firstPersonController;
      const res = fp.setAvatarConfig(partial);
      fp.update(0.016);
      return res;
    },

    sitOnHalte(stopIndex = 0, slotIndex = 1) {
      const stops = engine.transitWalkabilitySystem.getReport().stops;
      if (!stops || stops.length === 0) return null;
      const st = stops[Math.max(0, Math.min(stops.length - 1, stopIndex))];
      const iis = InteriorInteractiveSystem.getInstance();
      const seatId = `halte_seat_${st.id}_${Math.max(0, Math.min(2, slotIndex))}`;
      const seat = iis.seats.get(seatId);
      if (!seat) return null;

      if (engine.currentCameraMode !== 'first_person') {
        engine.setCameraMode('first_person');
        useUIStore.setState({ cameraMode: 'first_person' });
      }
      const fp = engine.firstPersonController;
      if (fp.isDrivingMode) fp.exitVehicle(false);
      fp.position.set(seat.worldPosition.x, seat.worldPosition.y + 0.67, seat.worldPosition.z);
      fp.sitDown(seat);
      (fp as any).seatYawTarget = null;
      fp.isPointerLocked = true;
      fp.yaw = seat.facingAngle + Math.PI - 0.52;
      fp.pitch = -0.08;
      fp.setPerspectiveMode('third_person');
      engine.ambientPedestrianSystem?.syncHalteBenchOccupancy();
      engine.ambientPedestrianSystem?.update(0.016, engine.cameraController.camera.position);
      fp.update(0.016);

      return {
        seatId: seat.id,
        stopId: st.id,
        stopName: st.name,
        position: [st.position.x, st.position.y, st.position.z],
        yaw: st.yaw,
        seatedNpcCount: engine.ambientPedestrianSystem?.getSeatedHalteNpcCount() ?? 0,
      };
    },

    stageNpcShowcase(origin, facingYaw) {
      const peds = engine.ambientPedestrianSystem;
      if (!peds || peds.agents.length < 3) {
        return { stagedCount: 0, variants: [], positions: [] };
      }
      // Pause WASM pedestrian override temporarily during close-up studio inspection so staged poses stay exact
      peds.attachWasmCore(null);
      const variants = [0, 3, 5]; // Male Comma, Female Long Wave, Female Hijab Pashmina
      const offsetsX = [-0.72, 0.0, 0.72];
      const rightX = Math.cos(facingYaw);
      const rightZ = -Math.sin(facingYaw);
      const positions: Array<[number, number, number]> = [];
      const baseY = engine.terrain ? engine.terrain.getHeightAt(origin[0], origin[2]) : origin[1];

      for (let i = 0; i < 3; i++) {
        const a = peds.agents[i];
        const px = origin[0] + rightX * offsetsX[i];
        const pz = origin[2] + rightZ * offsetsX[i];
        const py = engine.terrain
          ? (typeof (engine.terrain as any).getExactGroundSupportY === 'function'
              ? (engine.terrain as any).getExactGroundSupportY(px, pz, 'sidewalk')
              : engine.terrain.getHeightAt(px, pz))
          : baseY;
        a.seatedAtHalte = false;
        a.halteSeatId = null;
        a.halteSeatPos = undefined;
        a.position.set(px, py, pz);
        a.headingYaw = facingYaw;
        a.currentWalkSpeed = 0;
        a.pauseTimer = 999;
        a.showcaseLocked = true;
        a.heightScale = i === 0 ? 1.03 : 0.99;
        a.styleVariantIndex = variants[i];
        a.shirtColor.setHex(i === 0 ? 0x243b55 : i === 1 ? 0xd9899a : 0x4f7565);
        a.pantsColor.setHex(i === 0 ? 0x243042 : 0x3b4859);
        positions.push([px, py, pz]);
      }
      (peds as any).syncInstanceBuffers(true);
      return { stagedCount: 3, variants, positions };
    },

    getV87AuditTelemetry() {
      const perf = engine.getPerformanceStats();
      const batch = engine.buildingManager.getBatchedDrawCallStats();
      const iis = InteriorInteractiveSystem.getInstance();
      let halteSeatCount = 0;
      for (const id of iis.seats.keys()) {
        if (id.startsWith('halte_seat_')) halteSeatCount++;
      }
      const propBatcher = engine.roadManager?.propBatcher;
      const propStats = propBatcher?.getStats?.();
      const countSpecies = (key: string): number => {
        const bucketStat = propStats?.buckets?.[key];
        if (bucketStat && typeof bucketStat.count === 'number') return bucketStat.count;
        const m = propBatcher?.getPartMesh?.(key, '') ?? null;
        return m ? m.count : 0;
      };
      const npcMat = engine.ambientPedestrianSystem?.npcMaterial;
      return {
        drawCalls: perf.drawCalls,
        triangles: perf.triangles,
        last2DSwitchMs: engine.last2DSwitchMs,
        batchedChunks: batch.batchedChunks,
        halteSeatCount,
        seatedHalteNpcCount: engine.ambientPedestrianSystem?.getSeatedHalteNpcCount() ?? 0,
        medianShrubInstances: countSpecies('median_shrubs'),
        medianPalmInstances: countSpecies('median_palms'),
        cafeSetInstances: countSpecies('sidewalk_cafe_sets'),
        bikeRackInstances: countSpecies('sidewalk_bike_racks'),
        stringLightInstances: countSpecies('corridor_string_lights'),
        npcHasStylizedFaces: Boolean(npcMat?.userData?.hasStylizedNpcFaces),
        npcVariantCount: Number(npcMat?.userData?.npcVariantCount ?? 0),
        preloadStages: engine.lastPreloadSummary?.stages ?? 0,
      };
    },

    getV90AuditTelemetry() {
      const cSummary = engine.constructionAnimator.getActiveBuildingConstructionSummary();
      return {
        flood: engine.floodSimulationSystem.getTelemetry(),
        splashActiveCount: engine.splashParticlePool.getActiveCount(),
        splashTotalBursts: engine.splashParticlePool.getTotalBurstsEmitted(),
        venturi: engine.venturiWindCorridorSystem.getTelemetry(),
        sunbeams: engine.volumetricSunbeamSystem.getLastMetrics(),
        chrono: engine.chronoUrbanismSystem.getTelemetry(),
        construction: {
          ...cSummary,
          speedMultiplier: engine.constructionAnimator.speedMultiplier,
        },
        citizenFollowTripKey: engine.firstPersonController.citizenFollowTripKey,
        facadeRenovationBuildingId: useUIStore.getState().facadeRenovationBuildingId,
      };
    },

    getV100AuditTelemetry() {
      const perf = engine.getPerformanceStats();
      const groupCounts = new Map<string, number>();
      for (const topChild of engine.scene.children) {
        if (!topChild.visible) continue;
        const label = topChild.name || topChild.type;
        let visMeshes = 0;
        topChild.traverse((obj) => {
          if (!obj.visible) return;
          // Ensure ancestor visibility up to topChild
          let p: THREE.Object3D | null = obj.parent;
          while (p && p !== topChild) {
            if (!p.visible) return;
            p = p.parent;
          }
          const m = obj as THREE.Mesh;
          if (m.isMesh || (obj as THREE.Points).isPoints || (obj as THREE.Line).isLine) {
            if ((m as THREE.InstancedMesh).isInstancedMesh && (m as THREE.InstancedMesh).count === 0) {
              return;
            }
            if (m.isMesh && !(m as any).isBatchedMesh) {
              const posAttr = m.geometry?.getAttribute?.('position');
              if (!posAttr || posAttr.count === 0) return;
              if (m.geometry?.drawRange && m.geometry.drawRange.count === 0) return;
            }
            visMeshes++;
          }
        });
        if (visMeshes > 0) {
          groupCounts.set(label, (groupCounts.get(label) || 0) + visMeshes);
        }
      }
      const sceneGroupBreakdown = Array.from(groupCounts.entries())
        .map(([name, visibleMeshes]) => ({ name, visibleMeshes }))
        .sort((a, b) => b.visibleMeshes - a.visibleMeshes)
        .slice(0, 14);

      return {
        drawCalls: perf.drawCalls,
        triangles: perf.triangles,
        programs: perf.programs,
        last2DSwitchMs: engine.last2DSwitchMs,
        fpsCap: engine.getFpsCap(),
        roadBatchStats: engine.roadManager.getStaticRoadBatchStats(),
        buildingBatchStats: engine.buildingManager.getBatchedDrawCallStats(),
        sceneGroupBreakdown,
        planarReflection: engine.planarReflectionPass.getDiagnostics(),
        dualCascadeShadows: engine.lightingSystem.getDualCascadeShadowState(),
        archvizPost: engine.postProcessingManager.getArchvizPostState(),
        gpuDiagnostics: engine.getGpuInfo(),
      };
    },
  };
}
