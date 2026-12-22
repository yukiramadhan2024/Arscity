import * as THREE from 'three';
import type { RoadManager } from '../roads/RoadManager';
import type { Terrain } from './Terrain';
import type { BuildingManager } from '../buildings/BuildingManager';

export interface DrainageCorridorSegment {
  ax: number;
  az: number;
  bx: number;
  bz: number;
  radiusM: number;
  drainRate: number;
}

export type UtilityLoadStatus = 'optimal' | 'high' | 'overloaded';
export type DrainageCapacityTier = 1 | 2 | 3;

export interface UtilitySimulationInput {
  buildingCount: number;
  solarBuildingCount?: number;
  rainIntensity: number; // 0..1
  floodedAreaM2: number;
  hour: number; // 0..24
}

export interface UtilityTelemetrySnapshot {
  isXRayVisible: boolean;
  pipeCount: number;
  manholeCount: number;
  drainage: {
    capacityTier: DrainageCapacityTier;
    capacityMultiplier: number;
    loadPct: number;
    status: UtilityLoadStatus;
  };
  water: {
    demandM3PerHour: number;
    capacityM3PerHour: number;
    loadPct: number;
    status: UtilityLoadStatus;
  };
  power: {
    baseDemandKw: number;
    solarGenerationKw: number;
    netGridLoadKw: number;
    gridLoadReductionPct: number;
    loadPct: number;
    rooftopSolarEnabled: boolean;
    solarCoveragePct: number;
    sustainabilityScore: number;
    status: UtilityLoadStatus;
  };
  flowPulseCount: number;
}

interface PipeFlowSegment {
  start: THREE.Vector3;
  end: THREE.Vector3;
  length: number;
  right: THREE.Vector3;
  kind: 'drainage' | 'water' | 'power';
}

const DRAINAGE_TIER_SPECS: Record<
  DrainageCapacityTier,
  { rateMult: number; radiusMult: number; culvertRadiusM: number; label: string }
> = {
  1: { rateMult: 1.0, radiusMult: 1.0, culvertRadiusM: 0.36, label: 'Standar U-Ditch' },
  2: { rateMult: 1.9, radiusMult: 1.35, culvertRadiusM: 0.50, label: 'Box Culvert Diperkuat' },
  3: { rateMult: 3.0, radiusMult: 1.70, culvertRadiusM: 0.64, label: 'Terowongan Drainase Super' },
};

export function classifyUtilityStatus(loadPct: number): UtilityLoadStatus {
  if (loadPct >= 95) return 'overloaded';
  if (loadPct >= 70) return 'high';
  return 'optimal';
}

export function getUtilityCapacityColorHex(
  kind: 'drainage' | 'water' | 'power',
  loadPct: number
): number {
  if (loadPct >= 95) return 0xef4444; // Matte Crimson Overload
  if (loadPct >= 70) return 0xf59e0b; // Matte Warm Amber High Load
  if (kind === 'water') return 0x38bdf8; // Matte Seal Blue Optimal
  if (kind === 'power') return 0xfc8296; // Matte Crimson Pink Power Optimal
  return 0x34d399; // Matte Emerald Stormwater Optimal
}

/**
 * SubsurfaceUtilityManager (Arscity v8.0 Gate 8 — Interactive Subsurface Utilities)
 * Builds 3D underground urban utility networks auto-aligned under every RoadGraph corridor:
 *   - Stormwater drainage culvert pipes + junction inspection manholes (upgradable Tier 1-3, accelerates FloodSimulationSystem)
 *   - Clean water distribution main (PDAM)
 *   - Underground power & fiber-optic conduit (load reduced by Rooftop Solar PV)
 * Features live load-vs-capacity simulation, animated flow pulses, and capacity color coding in Subsurface X-Ray Mode.
 */
export class SubsurfaceUtilityManager {
  private scene: THREE.Scene;
  public readonly rootGroup: THREE.Group;
  private isXRayVisible: boolean = false;
  private drainageCorridors: DrainageCorridorSegment[] = [];
  private flowSegments: PipeFlowSegment[] = [];

  public drainageCapacityTier: DrainageCapacityTier = 1;
  public rooftopSolarEnabled: boolean = false;

  private readonly culvertMat: THREE.MeshStandardMaterial;
  private readonly waterPipeMat: THREE.MeshStandardMaterial;
  private readonly powerConduitMat: THREE.MeshStandardMaterial;
  private readonly manholeMat: THREE.MeshStandardMaterial;
  private readonly flowPulseMat: THREE.MeshStandardMaterial;

  private readonly unitCylinderGeo: THREE.CylinderGeometry;
  private readonly unitManholeGeo: THREE.CylinderGeometry;
  private readonly flowPulseGeo: THREE.SphereGeometry;

  private culvertMesh: THREE.InstancedMesh | null = null;
  private waterPipeMesh: THREE.InstancedMesh | null = null;
  private powerConduitMesh: THREE.InstancedMesh | null = null;
  private manholeMesh: THREE.InstancedMesh | null = null;
  private flowPulseMesh: THREE.InstancedMesh | null = null;

  public pipeCount: number = 0;
  public manholeCount: number = 0;
  public flowPulseCount: number = 0;

  private flowClockS: number = 0;
  private lastRoadManager: RoadManager | null = null;
  private lastTerrain: Terrain | null = null;
  private lastTelemetry: UtilityTelemetrySnapshot;

  private readonly _tmpPos = new THREE.Vector3();
  private readonly _tmpQuat = new THREE.Quaternion();
  private readonly _tmpScale = new THREE.Vector3(1, 1, 1);
  private readonly _tmpMat = new THREE.Matrix4();
  private readonly _tmpColor = new THREE.Color();

  constructor(scene: THREE.Scene) {
    this.scene = scene;
    this.rootGroup = new THREE.Group();
    this.rootGroup.name = 'SubsurfaceUtilitiesGroup';
    this.rootGroup.visible = false;
    this.scene.add(this.rootGroup);

    this.culvertMat = new THREE.MeshStandardMaterial({
      color: 0x34d399,
      roughness: 0.85,
      metalness: 0.0,
    });
    this.waterPipeMat = new THREE.MeshStandardMaterial({
      color: 0x38bdf8,
      roughness: 0.72,
      metalness: 0.05,
    });
    this.powerConduitMat = new THREE.MeshStandardMaterial({
      color: 0xfc8296,
      roughness: 0.72,
      metalness: 0.05,
    });
    this.manholeMat = new THREE.MeshStandardMaterial({
      color: 0x0a2e5b,
      roughness: 0.88,
      metalness: 0.0,
    });
    this.flowPulseMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      roughness: 0.45,
      metalness: 0.0,
    });

    // Unit cylinder aligned along +Z axis for fast matrix composition
    this.unitCylinderGeo = new THREE.CylinderGeometry(1, 1, 1, 10, 1);
    this.unitCylinderGeo.rotateX(Math.PI * 0.5);
    this.unitManholeGeo = new THREE.CylinderGeometry(0.65, 0.75, 1.8, 12, 1);
    this.flowPulseGeo = new THREE.SphereGeometry(0.24, 8, 6);

    this.lastTelemetry = this.simulateUtilities({
      buildingCount: 0,
      solarBuildingCount: 0,
      rainIntensity: 0,
      floodedAreaM2: 0,
      hour: 12,
    });
  }

  public setXRayVisible(visible: boolean): void {
    this.isXRayVisible = visible;
    this.rootGroup.visible = visible;
    this.lastTelemetry.isXRayVisible = visible;
    if (visible) {
      this.applyCapacityColorCoding();
      this.animateFlowPulses(0.016);
    }
  }

  public getXRayVisible(): boolean {
    return this.isXRayVisible;
  }

  public getDrainageCapacityTier(): DrainageCapacityTier {
    return this.drainageCapacityTier;
  }

  public getDrainageCapacityMultiplier(): number {
    return DRAINAGE_TIER_SPECS[this.drainageCapacityTier].rateMult;
  }

  public setDrainageCapacityTier(
    tier: DrainageCapacityTier,
    roadManager?: RoadManager | null,
    terrain?: Terrain | null
  ): DrainageCapacityTier {
    const safeTier = (Math.max(1, Math.min(3, Math.round(tier))) as DrainageCapacityTier);
    this.drainageCapacityTier = safeTier;
    const rm = roadManager ?? this.lastRoadManager;
    const tr = terrain ?? this.lastTerrain;
    if (rm) {
      this.rebuildFromRoadNetwork(rm, tr);
    }
    this.lastTelemetry.drainage.capacityTier = safeTier;
    this.lastTelemetry.drainage.capacityMultiplier = DRAINAGE_TIER_SPECS[safeTier].rateMult;
    return safeTier;
  }

  public upgradeDrainageCapacity(
    roadManager?: RoadManager | null,
    terrain?: Terrain | null
  ): DrainageCapacityTier {
    const nextTier = (Math.min(3, this.drainageCapacityTier + 1) as DrainageCapacityTier);
    return this.setDrainageCapacityTier(nextTier, roadManager, terrain);
  }

  public setRooftopSolarEnabled(
    enabled: boolean,
    buildingManager?: BuildingManager | null
  ): boolean {
    this.rooftopSolarEnabled = enabled;
    if (buildingManager?.buildings) {
      for (const b of buildingManager.buildings.values()) {
        b.hasSolarPV = enabled;
      }
    }
    this.lastTelemetry.power.rooftopSolarEnabled = enabled;
    return enabled;
  }

  public getDrainageCorridors(): ReadonlyArray<DrainageCorridorSegment> {
    return this.drainageCorridors;
  }

  public getTelemetry(): UtilityTelemetrySnapshot {
    return {
      ...this.lastTelemetry,
      drainage: { ...this.lastTelemetry.drainage },
      water: { ...this.lastTelemetry.water },
      power: { ...this.lastTelemetry.power },
    };
  }

  /**
   * Computes live load-vs-capacity metrics for Drainage, Clean Water (PDAM), and Power Grid
   * (incorporating Drainage Capacity Tier 1-3 and District Panel Surya Atap offsets).
   */
  public simulateUtilities(input: UtilitySimulationInput): UtilityTelemetrySnapshot {
    const bldCount = Math.max(0, input.buildingCount);
    const rain = THREE.MathUtils.clamp(input.rainIntensity, 0, 1);
    const floodArea = Math.max(0, input.floodedAreaM2);
    const h = ((input.hour % 24) + 24) % 24;

    const pipeScale = Math.max(1, this.pipeCount);
    const tierSpec = DRAINAGE_TIER_SPECS[this.drainageCapacityTier];

    // 1. Stormwater Drainage Load vs Capacity
    const baseDrainDemand = 18 + rain * 72 + Math.min(48, floodArea * 0.085) + Math.min(18, bldCount * 0.45);
    const drainCap = 100 * tierSpec.rateMult * (0.85 + Math.min(0.45, pipeScale * 0.03));
    const drainageLoadPct = Math.round(THREE.MathUtils.clamp((baseDrainDemand / Math.max(1, drainCap)) * 100, 5, 130));

    // 2. Clean Water Main (PDAM) Load vs Capacity
    const waterPeakMult = (h >= 6 && h <= 9) || (h >= 17 && h <= 21) ? 1.25 : h >= 0 && h < 5 ? 0.55 : 1.0;
    const waterDemandM3 = Number((12 + bldCount * 4.2 * waterPeakMult).toFixed(1));
    const waterCapM3 = Number((85 + pipeScale * 22).toFixed(1));
    const waterLoadPct = Math.round(THREE.MathUtils.clamp((waterDemandM3 / Math.max(1, waterCapM3)) * 100, 8, 125));

    // 3. District Power Grid & Rooftop Solar PV Offset
    const powerPeakMult = (h >= 10 && h <= 16) ? 1.22 : (h >= 18 && h <= 22) ? 1.18 : 0.72;
    const baseDemandKw = Math.round(45 + bldCount * 14.5 * powerPeakMult);
    const solarBlds = this.rooftopSolarEnabled
      ? Math.max(bldCount, input.solarBuildingCount ?? bldCount)
      : Math.max(0, input.solarBuildingCount ?? 0);
    const solarCoveragePct = bldCount > 0 ? Math.min(100, Math.round((solarBlds / bldCount) * 100)) : this.rooftopSolarEnabled ? 100 : 0;

    // Daytime solar harvest + district battery buffer (28%-38% peak offset when Panel Surya Atap is enabled)
    const solarIrradiance = h >= 6.5 && h <= 17.5
      ? Math.sin(((h - 6.5) / 11.0) * Math.PI) * (1.0 - rain * 0.35)
      : 0.38; // Evening district battery storage discharge
    const solarOffsetFactor =
      (solarCoveragePct / 100) * (0.24 + 0.16 * THREE.MathUtils.clamp(solarIrradiance, 0.25, 1.0));
    const solarGenerationKw = Math.round(baseDemandKw * THREE.MathUtils.clamp(solarOffsetFactor, 0, 0.42));
    const netGridLoadKw = Math.max(0, baseDemandKw - solarGenerationKw);
    const gridLoadReductionPct = baseDemandKw > 0 ? Math.round((solarGenerationKw / baseDemandKw) * 100) : 0;

    const powerCapKw = Math.max(180, 140 + pipeScale * 48);
    const powerLoadPct = Math.round(THREE.MathUtils.clamp((netGridLoadKw / powerCapKw) * 100, 6, 130));

    // Sustainability score (0..100): combines Solar PV offset, upgraded stormwater resilience, and balanced grid load
    const solarBonus = (solarCoveragePct / 100) * 28 + gridLoadReductionPct * 0.45;
    const drainageBonus = (this.drainageCapacityTier - 1) * 9;
    const overloadPenalty =
      (drainageLoadPct > 95 ? 14 : 0) + (powerLoadPct > 95 ? 10 : 0) + (waterLoadPct > 95 ? 8 : 0);
    const sustainabilityScore = Math.round(
      THREE.MathUtils.clamp(54 + solarBonus + drainageBonus - overloadPenalty, 10, 100)
    );

    this.lastTelemetry = {
      isXRayVisible: this.isXRayVisible,
      pipeCount: this.pipeCount,
      manholeCount: this.manholeCount,
      drainage: {
        capacityTier: this.drainageCapacityTier,
        capacityMultiplier: tierSpec.rateMult,
        loadPct: drainageLoadPct,
        status: classifyUtilityStatus(drainageLoadPct),
      },
      water: {
        demandM3PerHour: waterDemandM3,
        capacityM3PerHour: waterCapM3,
        loadPct: waterLoadPct,
        status: classifyUtilityStatus(waterLoadPct),
      },
      power: {
        baseDemandKw,
        solarGenerationKw,
        netGridLoadKw,
        gridLoadReductionPct,
        loadPct: powerLoadPct,
        rooftopSolarEnabled: this.rooftopSolarEnabled,
        solarCoveragePct,
        sustainabilityScore,
        status: classifyUtilityStatus(powerLoadPct),
      },
      flowPulseCount: this.flowPulseCount,
    };

    if (this.isXRayVisible) {
      this.applyCapacityColorCoding();
    }
    return this.getTelemetry();
  }

  private applyCapacityColorCoding(): void {
    const drainHex = getUtilityCapacityColorHex('drainage', this.lastTelemetry.drainage.loadPct);
    const waterHex = getUtilityCapacityColorHex('water', this.lastTelemetry.water.loadPct);
    const powerHex = getUtilityCapacityColorHex('power', this.lastTelemetry.power.loadPct);

    this.culvertMat.color.setHex(drainHex);
    this.waterPipeMat.color.setHex(waterHex);
    this.powerConduitMat.color.setHex(powerHex);
  }

  private animateFlowPulses(dt: number): void {
    if (!this.flowPulseMesh || this.flowSegments.length === 0) return;
    this.flowClockS += dt;

    const drainSpeed = 0.25 + (this.lastTelemetry.drainage.loadPct / 100) * 0.55;
    const waterSpeed = 0.30 + (this.lastTelemetry.water.loadPct / 100) * 0.45;
    const powerSpeed = 0.55 + (this.lastTelemetry.power.loadPct / 100) * 0.60;

    const drainColor = getUtilityCapacityColorHex('drainage', this.lastTelemetry.drainage.loadPct);
    const waterColor = getUtilityCapacityColorHex('water', this.lastTelemetry.water.loadPct);
    const powerColor = getUtilityCapacityColorHex('power', this.lastTelemetry.power.loadPct);

    let idx = 0;
    const maxCount = this.flowPulseMesh.instanceMatrix.count;
    for (let i = 0; i < this.flowSegments.length && idx < maxCount; i++) {
      const seg = this.flowSegments[i];
      const speed = seg.kind === 'drainage' ? drainSpeed : seg.kind === 'water' ? waterSpeed : powerSpeed;
      const t = (this.flowClockS * speed + i * 0.19) % 1.0;

      this._tmpPos.lerpVectors(seg.start, seg.end, t);
      const radiusScale = seg.kind === 'drainage' ? 1.15 : seg.kind === 'water' ? 0.85 : 0.72;
      this._tmpScale.set(radiusScale, radiusScale, radiusScale);
      this._tmpMat.compose(this._tmpPos, this._tmpQuat, this._tmpScale);
      this.flowPulseMesh.setMatrixAt(idx, this._tmpMat);

      const hex = seg.kind === 'drainage' ? drainColor : seg.kind === 'water' ? waterColor : powerColor;
      this._tmpColor.setHex(hex);
      this.flowPulseMesh.setColorAt(idx, this._tmpColor);
      idx++;
    }

    this.flowPulseMesh.count = idx;
    this.flowPulseCount = idx;
    this.flowPulseMesh.instanceMatrix.needsUpdate = true;
    if (this.flowPulseMesh.instanceColor) {
      this.flowPulseMesh.instanceColor.needsUpdate = true;
    }
  }

  public update(deltaTime: number, simInput?: UtilitySimulationInput): void {
    const dt = Math.min(Math.max(deltaTime, 0), 0.1);
    if (simInput) {
      this.simulateUtilities(simInput);
    }
    if (this.isXRayVisible) {
      this.applyCapacityColorCoding();
      this.animateFlowPulses(dt);
    }
  }

  private clearMeshes(): void {
    const meshes = [
      this.culvertMesh,
      this.waterPipeMesh,
      this.powerConduitMesh,
      this.manholeMesh,
      this.flowPulseMesh,
    ];
    for (const m of meshes) {
      if (m) {
        this.rootGroup.remove(m);
        m.dispose();
      }
    }
    this.culvertMesh = null;
    this.waterPipeMesh = null;
    this.powerConduitMesh = null;
    this.manholeMesh = null;
    this.flowPulseMesh = null;
    this.pipeCount = 0;
    this.manholeCount = 0;
    this.flowPulseCount = 0;
    this.flowSegments = [];
  }

  public rebuildFromRoadNetwork(roadManager?: RoadManager | null, terrain?: Terrain | null): void {
    this.lastRoadManager = roadManager ?? null;
    this.lastTerrain = terrain ?? null;
    this.clearMeshes();
    this.drainageCorridors = [];
    if (!roadManager || !roadManager.graph) return;

    const edges = Array.from(roadManager.graph.edges.values());
    const nodes = Array.from(roadManager.graph.nodes.values());
    if (edges.length === 0) return;

    const sampleY = (x: number, z: number, fallback: number): number => {
      if (!terrain) return fallback;
      const d =
        typeof (terrain as any).getDesignSurfaceHeightAt === 'function'
          ? (terrain as any).getDesignSurfaceHeightAt(x, z)
          : terrain.getHeightAt(x, z);
      return Number.isFinite(d) ? d : fallback;
    };

    const tierSpec = DRAINAGE_TIER_SPECS[this.drainageCapacityTier];
    const pipeCount = edges.length;
    const culMesh = new THREE.InstancedMesh(this.unitCylinderGeo, this.culvertMat, pipeCount);
    const watMesh = new THREE.InstancedMesh(this.unitCylinderGeo, this.waterPipeMat, pipeCount);
    const powMesh = new THREE.InstancedMesh(this.unitCylinderGeo, this.powerConduitMat, pipeCount);
    culMesh.name = 'SubsurfaceStormwaterCulverts';
    watMesh.name = 'SubsurfaceWaterPipes';
    powMesh.name = 'SubsurfacePowerConduits';
    culMesh.frustumCulled = false;
    watMesh.frustumCulled = false;
    powMesh.frustumCulled = false;

    const up = new THREE.Vector3(0, 1, 0);
    const dir = new THREE.Vector3();
    const right = new THREE.Vector3();
    const mid = new THREE.Vector3();
    const quat = new THREE.Quaternion();
    const scale = new THREE.Vector3();
    const mat4 = new THREE.Matrix4();

    let builtPipes = 0;
    for (const edge of edges) {
      const nA = roadManager.graph.nodes.get(edge.startNodeId);
      const nB = roadManager.graph.nodes.get(edge.endNodeId);
      if (!nA || !nB) continue;

      const yA = sampleY(nA.position.x, nA.position.z, nA.position.y);
      const yB = sampleY(nB.position.x, nB.position.z, nB.position.y);
      const pA = new THREE.Vector3(nA.position.x, yA, nA.position.z);
      const pB = new THREE.Vector3(nB.position.x, yB, nB.position.z);

      dir.subVectors(pB, pA);
      const segLen = dir.length();
      if (segLen < 1.0) continue;
      dir.divideScalar(segLen);

      right.set(-dir.z, 0, dir.x).normalize();
      quat.setFromUnitVectors(new THREE.Vector3(0, 0, 1), dir);
      mid.addVectors(pA, pB).multiplyScalar(0.5);

      // 1. Stormwater Culvert (center, -1.35m, radius grows with drainage capacity tier 1..3)
      const culR = tierSpec.culvertRadiusM;
      mat4.compose(
        new THREE.Vector3(mid.x, mid.y - 1.35, mid.z),
        quat,
        scale.set(culR, culR, segLen)
      );
      culMesh.setMatrixAt(builtPipes, mat4);

      // 2. Clean Water Main (+0.95m lateral offset, -0.85m)
      mat4.compose(
        new THREE.Vector3(mid.x + right.x * 0.95, mid.y - 0.85, mid.z + right.z * 0.95),
        quat,
        scale.set(0.18, 0.18, segLen)
      );
      watMesh.setMatrixAt(builtPipes, mat4);

      // 3. Electric & Fiber Conduit (-0.95m lateral offset, -0.55m)
      mat4.compose(
        new THREE.Vector3(mid.x - right.x * 0.95, mid.y - 0.55, mid.z - right.z * 0.95),
        quat,
        scale.set(0.12, 0.12, segLen)
      );
      powMesh.setMatrixAt(builtPipes, mat4);

      // Track animated X-Ray flow segments for all 3 networks
      this.flowSegments.push(
        {
          start: new THREE.Vector3(pA.x, pA.y - 1.35, pA.z),
          end: new THREE.Vector3(pB.x, pB.y - 1.35, pB.z),
          length: segLen,
          right: right.clone(),
          kind: 'drainage',
        },
        {
          start: new THREE.Vector3(pA.x + right.x * 0.95, pA.y - 0.85, pA.z + right.z * 0.95),
          end: new THREE.Vector3(pB.x + right.x * 0.95, pB.y - 0.85, pB.z + right.z * 0.95),
          length: segLen,
          right: right.clone(),
          kind: 'water',
        },
        {
          start: new THREE.Vector3(pA.x - right.x * 0.95, pA.y - 0.55, pA.z - right.z * 0.95),
          end: new THREE.Vector3(pB.x - right.x * 0.95, pB.y - 0.55, pB.z - right.z * 0.95),
          length: segLen,
          right: right.clone(),
          kind: 'power',
        }
      );

      const isArterial = edge.type === 'arterial' || edge.type === 'collector';
      this.drainageCorridors.push({
        ax: pA.x,
        az: pA.z,
        bx: pB.x,
        bz: pB.z,
        radiusM: (isArterial ? 24.0 : 18.0) * tierSpec.radiusMult,
        drainRate: (isArterial ? 0.011 : 0.0075) * tierSpec.rateMult,
      });

      builtPipes++;
    }

    culMesh.count = builtPipes;
    watMesh.count = builtPipes;
    powMesh.count = builtPipes;
    culMesh.instanceMatrix.needsUpdate = true;
    watMesh.instanceMatrix.needsUpdate = true;
    powMesh.instanceMatrix.needsUpdate = true;
    this.pipeCount = builtPipes;

    this.culvertMesh = culMesh;
    this.waterPipeMesh = watMesh;
    this.powerConduitMesh = powMesh;
    this.rootGroup.add(culMesh, watMesh, powMesh);

    // 4. Animated Flow Pulse InstancedMesh (visible in Subsurface X-Ray Mode)
    const maxPulses = Math.min(360, this.flowSegments.length);
    if (maxPulses > 0) {
      const pulseMesh = new THREE.InstancedMesh(this.flowPulseGeo, this.flowPulseMat, maxPulses);
      pulseMesh.name = 'SubsurfaceFlowPulses';
      pulseMesh.frustumCulled = false;
      this.flowPulseMesh = pulseMesh;
      this.rootGroup.add(pulseMesh);
      this.animateFlowPulses(0.016);
    }

    // 5. Manhole Inspection Chambers at Road Nodes
    const junctionNodes = nodes.filter((n) => n.connectedEdgeIds.length >= 2);
    if (junctionNodes.length > 0) {
      const mMesh = new THREE.InstancedMesh(this.unitManholeGeo, this.manholeMat, junctionNodes.length);
      mMesh.name = 'SubsurfaceDrainageManholes';
      mMesh.frustumCulled = false;
      const identQ = new THREE.Quaternion();
      identQ.setFromUnitVectors(up, up);
      for (let i = 0; i < junctionNodes.length; i++) {
        const node = junctionNodes[i];
        const gy = sampleY(node.position.x, node.position.z, node.position.y);
        mat4.compose(
          new THREE.Vector3(node.position.x, gy - 0.95, node.position.z),
          identQ,
          scale.set(1, 1, 1)
        );
        mMesh.setMatrixAt(i, mat4);
      }
      mMesh.instanceMatrix.needsUpdate = true;
      this.manholeMesh = mMesh;
      this.manholeCount = junctionNodes.length;
      this.rootGroup.add(mMesh);
    }

    this.applyCapacityColorCoding();
    this.rootGroup.visible = this.isXRayVisible;
  }

  public dispose(): void {
    this.clearMeshes();
    this.unitCylinderGeo.dispose();
    this.unitManholeGeo.dispose();
    this.flowPulseGeo.dispose();
    this.culvertMat.dispose();
    this.waterPipeMat.dispose();
    this.powerConduitMat.dispose();
    this.manholeMat.dispose();
    this.flowPulseMat.dispose();
    if (this.rootGroup.parent) {
      this.rootGroup.parent.remove(this.rootGroup);
    }
  }
}
