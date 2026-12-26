import * as THREE from 'three';
import { freezeStaticHierarchy } from './engine/MatrixOptimizer';
import { WasmCoreBridge } from '../wasm/WasmCoreBridge';
import { proceduralAudio } from '../audio/ProceduralAudio';

export type StagedConstructionPhase =
  | 'foundation'
  | 'framing_scaffolding'
  | 'finished_facade_roof';

export interface BuildingAnimationOptions {
  duration?: number;
  delay?: number;
  staged?: boolean;
  realistic?: boolean;
  floorCount?: number;
  scene?: THREE.Scene | null;
  onComplete?: () => void;
}

export interface RoadAnimationOptions {
  duration?: number;
  onComplete?: () => void;
}

export interface LandscapeAnimationOptions {
  duration?: number;
  delay?: number;
  onComplete?: () => void;
}

export interface FurnitureAnimationOptions {
  duration?: number;
  onComplete?: () => void;
}

interface SubPartSnapshot {
  object: THREE.Object3D;
  basePosition: THREE.Vector3;
  baseRotation: THREE.Euler;
  baseScale: THREE.Vector3;
  baseVisible: boolean;
}

interface InstancedMeshSnapshot {
  mesh: THREE.InstancedMesh;
  originalArray: Float32Array;
  instanceNormT: Float32Array;
}

interface ActiveBuildingAnimation {
  type: 'building';
  group: THREE.Group;
  duration: number;
  delay: number;
  elapsed: number;
  started: boolean;
  staged: boolean;
  realistic: boolean;
  floorCount: number;
  stagedAudioPhase: number; // 0 -> 1 (foundation) -> 2 (framing) -> 3 (finished)
  sceneRef?: THREE.Scene | null;
  onComplete?: () => void;
  basePosition: THREE.Vector3;
  baseRotation: THREE.Euler;
  baseScale: THREE.Vector3;
  width: number;
  length: number;
  plinthHeight: number;
  totalHeight: number;
  worldBaseY: number;
  scaffolding: THREE.Group;
  dustRing: THREE.Group;
  sitePropsGroup: THREE.Group | null;
  safetyFenceGroup: THREE.Group | null;
  scaffoldingRigGroup: THREE.Group | null;
  foundationSlabMesh: THREE.Mesh | null;
  towerCraneGroup: THREE.Group | null;
  craneJibPivot: THREE.Group | null;
  craneTrolleyGroup: THREE.Group | null;
  craneCableMesh: THREE.Mesh | null;
  craneHookGroup: THREE.Group | null;
  workersGroup: THREE.Group | null;
  workerEntries: Array<{
    group: THREE.Group;
    leftArm: THREE.Mesh;
    rightArm: THREE.Mesh;
    phase: number;
    angleOffset: number;
    radiusX: number;
    radiusZ: number;
    patrolSpeed: number;
    isHammering: boolean;
  }>;
  clipPlane: THREE.Plane;
  clippedMaterials: Set<THREE.Material>;
  originalMaterials: Map<THREE.Mesh, THREE.Material | THREE.Material[]>;
  podiumSnapshots: SubPartSnapshot[];
  structureSnapshots: SubPartSnapshot[];
  roofSnapshots: SubPartSnapshot[];
  detailSnapshots: SubPartSnapshot[];
}

interface ActiveRoadAnimation {
  type: 'road';
  group: THREE.Group;
  duration: number;
  elapsed: number;
  onComplete?: () => void;
  basePosition: THREE.Vector3;
  baseRotation: THREE.Euler;
  baseScale: THREE.Vector3;
  startPoint: THREE.Vector3;
  endPoint: THREE.Vector3;
  sweepDir: THREE.Vector3;
  sweepLength: number;
  clipPlane: THREE.Plane;
  clippedMaterials: Set<THREE.Material>;
  originalMaterials: Map<THREE.Mesh, THREE.Material | THREE.Material[]>;
  instancedSnapshots: InstancedMeshSnapshot[];
}

interface ActiveLandscapeAnimation {
  type: 'landscape';
  group: THREE.Group;
  duration: number;
  elapsed: number;
  onComplete?: () => void;
  basePosition: THREE.Vector3;
  baseRotation: THREE.Euler;
  baseScale: THREE.Vector3;
}

interface ActiveFurnitureAnimation {
  type: 'furniture';
  group: THREE.Group;
  targetLocalPos: THREE.Vector3;
  duration: number;
  elapsed: number;
  onComplete?: () => void;
  baseRotation: THREE.Euler;
}

type ActiveConstructionAnimation =
  | ActiveBuildingAnimation
  | ActiveRoadAnimation
  | ActiveLandscapeAnimation
  | ActiveFurnitureAnimation;

// Matte Pastel Architectural Palette (DESIGN.md compliant)
const COLOR_CRIMSON_PINK = 0xfd6e8e; // #FD6E8E — Primary corner scaffolding posts
const COLOR_NAVY_BLUE = 0x072d59;    // #072D59 — Structural floor grid lines
const COLOR_SEAL_BLUE = 0xdbf2fc;    // #DBF2FC — Secondary bracing & pastel dust
const COLOR_WARM_CREAM = 0xf8fafc;   // #F8FAFC — Soft architectural maquette dust

const DUST_PUFF_COUNT = 10;

function clamp01(val: number): number {
  return Math.max(0, Math.min(1, val));
}

function easeOutQuad(t: number): number {
  const x = clamp01(t);
  return 1 - (1 - x) * (1 - x);
}

function easeOutCubic(t: number): number {
  const x = clamp01(t);
  return 1 - Math.pow(1 - x, 3);
}

function easeInOutCubic(t: number): number {
  const x = clamp01(t);
  return x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2;
}

/**
 * Smooth backOut curve with controlled architectural overshoot.
 */
function easeOutBack(t: number, overshoot: number = 1.45): number {
  const x = clamp01(t);
  const c1 = overshoot;
  const c3 = c1 + 1;
  return 1 + c3 * Math.pow(x - 1, 3) + c1 * Math.pow(x - 1, 2);
}

/**
 * Light organic elasticOut curve (0.0 -> ~1.08 -> 1.0) for trees & landscape props.
 */
function easeOutElasticLight(t: number): number {
  const x = clamp01(t);
  if (x === 0 || x === 1) return x;
  return Math.pow(2, -9 * x) * Math.sin((x * 1.25 - 0.15) * (2 * Math.PI)) * -0.35 + easeOutCubic(x);
}

/**
 * Centralized 3D Architectural Construction Animator (60-144 FPS Safe).
 * Orchestrates 4-phase building construction with CAD wireframe scaffolding & pastel ground dust,
 * forward road ribbon clipping sweeps, organic landscape tree growth, and opaque first-person furniture drops.
 */
export class ConstructionAnimator {
  public static readonly STAGED_CONSTRUCTION_DURATION_S = 2.5;
  public static readonly REALISTIC_CONSTRUCTION_DURATION_S = 18.0;

  public instantConstruction: boolean = false;
  public speedMultiplier: 1 | 5 = 1;
  private hazardStripeTexture: THREE.CanvasTexture | null = null;
  private activeAnimations: Map<THREE.Group, ActiveConstructionAnimation> = new Map();
  private scaffoldingPool: THREE.Group[] = [];
  private dustRingPool: THREE.Group[] = [];
  private sharedDustGeometry: THREE.BufferGeometry | null = null;
  private sharedCornerGeometry: THREE.BufferGeometry | null = null;
  private sharedGridGeometry: THREE.BufferGeometry | null = null;

  // Arscity v7.0 Pooled Impact Puff System (64 instanced matte puffs, 0 per-frame heap allocs)
  private impactPuffMesh: THREE.InstancedMesh | null = null;
  private impactPuffGeo: THREE.BufferGeometry | null = null;
  private impactPuffMat: THREE.MeshBasicMaterial | null = null;
  private impactPuffs: Array<{
    active: boolean;
    age: number;
    life: number;
    pos: THREE.Vector3;
    vel: THREE.Vector3;
    baseScale: number;
    color: THREE.Color;
  }> = [];
  private impactPuffCursor: number = 0;
  private readonly _puffMat4 = new THREE.Matrix4();
  private readonly _puffScale = new THREE.Vector3();
  private readonly _puffQuat = new THREE.Quaternion();

  private readonly tempMat4 = new THREE.Matrix4();
  private readonly tempPos = new THREE.Vector3();
  private readonly tempQuat = new THREE.Quaternion();
  private readonly tempScale = new THREE.Vector3();
  private readonly tempBox = new THREE.Box3();

  /**
   * Returns number of currently active construction animations.
   */
  public get activeCount(): number {
    return this.activeAnimations.size;
  }

  /**
   * Checks whether a 3D group currently has an active construction animation.
   */
  public isAnimating(group: THREE.Group | undefined | null): boolean {
    if (!group) return false;
    return this.activeAnimations.has(group);
  }

  /**
   * Returns true if an animation is registered for the given group AND has begun stepping via update(dt).
   */
  public isActivelyStepping(group: THREE.Object3D | undefined | null): boolean {
    if (!group) return false;
    const anim = this.activeAnimations.get(group as THREE.Group);
    if (!anim) return false;
    if (anim.type === 'building') {
      return anim.started || anim.elapsed > -anim.delay;
    }
    return anim.elapsed > 0;
  }

  /**
   * Returns normalized progress [0..1] for an active animation, or null if not animating.
   */
  public getProgress(group: THREE.Group | undefined | null): number | null {
    if (!group) return null;
    const anim = this.activeAnimations.get(group);
    if (!anim) return null;
    if (anim.elapsed <= 0) return 0;
    return clamp01(anim.elapsed / anim.duration);
  }

  /**
   * Returns current pool sizes for unit testing & telemetry.
   */
  public getPoolCounts(): { scaffolding: number; dustRings: number } {
    return {
      scaffolding: this.scaffoldingPool.length,
      dustRings: this.dustRingPool.length,
    };
  }

  /**
   * Alias for pool sizes inspection in unit tests.
   */
  public getPoolSizes(): { scaffoldingPoolSize: number; dustPoolSize: number } {
    return {
      scaffoldingPoolSize: this.scaffoldingPool.length,
      dustPoolSize: this.dustRingPool.length,
    };
  }

  /**
   * 1a. 4-Phase Building Construction Choreography (default 1.10s):
   * - Phase 1 (0.00 - 0.25): Foundation & Plinth Rise + Pastel Ground Dust Ring
   * - Phase 2 (0.15 - 0.78): Vertical Structure Growth (THREE.Plane downward clip) + CAD Scaffolding Wireframe
   * - Phase 3 (0.65 - 0.96): Roof & Canopy Drop-Lock (+1.5m drop with backOut overshoot)
   * - Phase 4 (0.80 - 1.00): Tectonic Detail Pop (windows, louvers, balconies, lot vegetation) & Scaffolding Fade
   */
  public setInstantConstruction(instant: boolean): void {
    this.instantConstruction = instant;
  }

  public setSpeedMultiplier(speed: 1 | 5): void {
    this.speedMultiplier = speed === 5 ? 5 : 1;
  }

  /**
   * Immediately completes all currently running building construction animations
   * ("Selesaikan Instan" button in Sandbox HUD), cleanly tearing down scaffolding,
   * safety fences, workers, and tower cranes.
   */
  public completeAllActiveConstructions(): number {
    const activeBuildings = Array.from(this.activeAnimations.values()).filter(
      (a) => a.type === 'building'
    );
    for (const anim of activeBuildings) {
      this.finalizeAnimation(anim, true);
    }
    return activeBuildings.length;
  }

  public getActiveBuildingConstructionSummary(): { count: number; avgProgressPct: number } {
    let count = 0;
    let sum = 0;
    for (const anim of this.activeAnimations.values()) {
      if (anim.type === 'building') {
        count++;
        sum += clamp01(anim.elapsed / Math.max(0.05, anim.duration));
      }
    }
    return {
      count,
      avgProgressPct: count > 0 ? Math.round((sum / count) * 100) : 0,
    };
  }

  public hasTowerCrane(group: THREE.Group | undefined | null): boolean {
    if (!group) return false;
    const anim = this.activeAnimations.get(group);
    return Boolean(anim && anim.type === 'building' && anim.towerCraneGroup);
  }

  /**
   * Realistic 18-second Multi-Stage Construction Choreography (Arscity v9.0 Gate 4):
   * - Phase 1 (0-25%): Yellow-black striped project safety fence + concrete foundation slab
   * - Phase 2 (25-75%): Structural columns/beams + perimeter scaffolding + animated helmeted workers
   *   + rotating yellow Tower Crane with lifting hook (automatically mounted for >= 3 floors)
   * - Phase 3 (75-100%): Walls, glazing, and roof completion + clean teardown of all site props
   */
  public animateRealisticBuildingConstruction(
    buildingGroup: THREE.Group,
    options?: BuildingAnimationOptions
  ): void {
    this.animateBuildingConstruction(buildingGroup, {
      ...options,
      staged: true,
      realistic: true,
      duration: options?.duration ?? ConstructionAnimator.REALISTIC_CONSTRUCTION_DURATION_S,
    });
  }

  /**
   * Returns the current 3-phase staged construction stage for an animating building,
   * or null if the building is not currently animating.
   */
  public getStagedPhase(group: THREE.Group | undefined | null): StagedConstructionPhase | null {
    const progress = this.getProgress(group);
    if (progress === null) return null;
    if (progress < 0.28) return 'foundation';
    if (progress < 0.72) return 'framing_scaffolding';
    return 'finished_facade_roof';
  }

  /**
   * 3-Phase Staged Building Construction Choreography (2.5s default):
   * Phase 1 (0.00-0.28): Foundation & plinth rise + dust
   * Phase 2 (0.28-0.72): Structural framing + CAD scaffolding + subtle dust particles & framing audio
   * Phase 3 (0.72-1.00): Finished facade & roof lock + completion audio
   * Respects `instantConstruction` toggle (skips cleanly when instant mode is enabled).
   */
  public animateStagedBuildingConstruction(
    buildingGroup: THREE.Group,
    options?: BuildingAnimationOptions
  ): void {
    this.animateBuildingConstruction(buildingGroup, {
      ...options,
      staged: true,
      duration: options?.duration ?? ConstructionAnimator.STAGED_CONSTRUCTION_DURATION_S,
    });
  }

  public animateBuildingConstruction(
    buildingGroup: THREE.Group,
    options?: BuildingAnimationOptions
  ): void {
    if (!buildingGroup) return;

    // Cancel any existing animation on this group first so snapshots are clean
    if (this.activeAnimations.has(buildingGroup)) {
      this.cancelAnimation(buildingGroup);
    }

    // Instant Construction Mode (Tanpa Tahap Konstruksi): settle immediately with zero scaffolding
    if (this.instantConstruction) {
      buildingGroup.scale.set(1, 1, 1);
      buildingGroup.updateMatrix();
      buildingGroup.updateMatrixWorld(true);
      freezeStaticHierarchy(buildingGroup);
      options?.onComplete?.();
      return;
    }

    const realistic = Boolean(options?.realistic);
    const staged = Boolean(options?.staged || realistic);
    const defaultDuration = realistic
      ? ConstructionAnimator.REALISTIC_CONSTRUCTION_DURATION_S
      : staged
        ? ConstructionAnimator.STAGED_CONSTRUCTION_DURATION_S
        : 1.10;
    const duration = Math.max(0.05, options?.duration ?? defaultDuration);
    const delay = Math.max(0, options?.delay ?? 0);

    const basePosition = buildingGroup.position.clone();
    const baseRotation = buildingGroup.rotation.clone();
    const baseScale = new THREE.Vector3(1, 1, 1);

    // Extract or compute building dimensions
    const dims = buildingGroup.userData?.constructionDimensions;
    let width = dims?.width ?? 10;
    let length = dims?.length ?? 10;
    let plinthHeight = dims?.plinthHeight ?? 0.35;
    let totalHeight = dims?.totalHeight ?? 7.5;

    if (!dims) {
      this.tempBox.setFromObject(buildingGroup);
      if (!this.tempBox.isEmpty()) {
        const sizeX = this.tempBox.max.x - this.tempBox.min.x;
        const sizeY = this.tempBox.max.y - this.tempBox.min.y;
        const sizeZ = this.tempBox.max.z - this.tempBox.min.z;
        if (sizeX > 0.5 && sizeX < 200) width = sizeX;
        if (sizeZ > 0.5 && sizeZ < 200) length = sizeZ;
        if (sizeY > 0.5 && sizeY < 300) totalHeight = sizeY;
      }
    }

    buildingGroup.updateMatrixWorld(true);
    const worldPos = new THREE.Vector3();
    buildingGroup.getWorldPosition(worldPos);
    const worldBaseY = worldPos.y;

    // Collect 4-phase sub-part targets
    const podiumSnapshots: SubPartSnapshot[] = [];
    const structureSnapshots: SubPartSnapshot[] = [];
    const roofSnapshots: SubPartSnapshot[] = [];
    const detailSnapshots: SubPartSnapshot[] = [];

    const subPartGroups = buildingGroup.userData?.subPartGroups as Record<string, THREE.Group> | undefined;
    const extShell = (buildingGroup.getObjectByName('ExteriorShell') || buildingGroup.userData?.exteriorShell) as THREE.Group | undefined;
    const lotContext = (buildingGroup.getObjectByName('LotGroundContextGroup') || buildingGroup.userData?.lotGroundContext) as THREE.Group | undefined;
    const detailProps = (buildingGroup.getObjectByName('DetailPropsGroup') || buildingGroup.userData?.detailPropsGroup) as THREE.Group | undefined;

    if (subPartGroups) {
      if (subPartGroups.podium_base) {
        podiumSnapshots.push(this.captureSnapshot(subPartGroups.podium_base));
      }
      if (subPartGroups.main_tower) {
        structureSnapshots.push(this.captureSnapshot(subPartGroups.main_tower));
      }
      if (subPartGroups.side_wing) {
        structureSnapshots.push(this.captureSnapshot(subPartGroups.side_wing));
      }
      if (subPartGroups.roof_crown) {
        roofSnapshots.push(this.captureSnapshot(subPartGroups.roof_crown));
      }
    } else if (extShell) {
      for (const child of extShell.children) {
        const pt = child.userData?.partType || child.name;
        if (pt === 'podium_base' || pt === 'SubPart_podium_base' || child.userData?.isFoundationSkirt) {
          podiumSnapshots.push(this.captureSnapshot(child));
        } else if (pt === 'roof_crown' || pt === 'SubPart_roof_crown' || pt === 'RoofGroup') {
          roofSnapshots.push(this.captureSnapshot(child));
        } else {
          structureSnapshots.push(this.captureSnapshot(child));
        }
      }
    } else {
      // Fallback for generic/mock THREE.Group in unit tests without ExteriorShell
      for (const child of buildingGroup.children) {
        if (child.userData?.isConstructionEffect) continue;
        const name = child.name.toLowerCase();
        const pt = child.userData?.partType;
        if (pt === 'podium_base' || name.includes('plinth') || name.includes('podium') || name.includes('foundation')) {
          podiumSnapshots.push(this.captureSnapshot(child));
        } else if (pt === 'roof_crown' || name.includes('roof')) {
          roofSnapshots.push(this.captureSnapshot(child));
        } else if (name.includes('detail') || name.includes('window') || name.includes('prop')) {
          detailSnapshots.push(this.captureSnapshot(child));
        } else {
          structureSnapshots.push(this.captureSnapshot(child));
        }
      }
    }

    if (lotContext) {
      podiumSnapshots.push(this.captureSnapshot(lotContext));
    }
    if (detailProps) {
      detailSnapshots.push(this.captureSnapshot(detailProps));
    }

    // Acquire pooled CAD Scaffolding Cage and Ground Dust Ring
    const scaffolding = this.acquireScaffolding();
    scaffolding.position.set(0, 0, 0);
    scaffolding.scale.set(width + 0.5, 0.01, length + 0.5);
    scaffolding.visible = true;
    scaffolding.matrixAutoUpdate = true;
    buildingGroup.add(scaffolding);

    const dustRing = this.acquireDustRing();
    dustRing.position.set(0, 0.05, 0);
    dustRing.scale.set(1, 1, 1);
    dustRing.visible = true;
    dustRing.matrixAutoUpdate = true;
    this.positionDustRingPuffs(dustRing, width, length, 0);
    buildingGroup.add(dustRing);

    // Ensure matrixAutoUpdate = true on group and animated children while in ConstructionAnimator queue
    buildingGroup.matrixAutoUpdate = true;
    if (extShell) extShell.matrixAutoUpdate = true;
    for (const snap of podiumSnapshots) snap.object.matrixAutoUpdate = true;
    for (const snap of structureSnapshots) snap.object.matrixAutoUpdate = true;
    for (const snap of roofSnapshots) snap.object.matrixAutoUpdate = true;
    for (const snap of detailSnapshots) snap.object.matrixAutoUpdate = true;
    if (!extShell) {
      buildingGroup.traverse((child) => {
        child.matrixAutoUpdate = true;
      });
    }

    const clipPlane = new THREE.Plane(new THREE.Vector3(0, -1, 0), worldBaseY + totalHeight + 5);
    const clippedMaterials = new Set<THREE.Material>();
    const originalMaterials = new Map<THREE.Mesh, THREE.Material | THREE.Material[]>();

    const floorCount = Math.max(
      1,
      Math.round(
        options?.floorCount ??
          buildingGroup.userData?.floorCount ??
          dims?.floorCount ??
          totalHeight / 3.4
      )
    );
    const siteRig = realistic
      ? this.buildRealisticConstructionSiteProps(width, length, totalHeight, floorCount)
      : null;
    if (siteRig) {
      siteRig.sitePropsGroup.matrixAutoUpdate = true;
      buildingGroup.add(siteRig.sitePropsGroup);
    }

    const anim: ActiveBuildingAnimation = {
      type: 'building',
      group: buildingGroup,
      duration,
      delay,
      elapsed: -delay,
      started: false,
      staged,
      realistic,
      floorCount,
      stagedAudioPhase: 0,
      sceneRef: options?.scene ?? ((buildingGroup.parent as THREE.Scene | null)?.isScene ? (buildingGroup.parent as THREE.Scene) : null),
      onComplete: options?.onComplete,
      basePosition,
      baseRotation,
      baseScale,
      width,
      length,
      plinthHeight,
      totalHeight,
      worldBaseY,
      scaffolding,
      dustRing,
      sitePropsGroup: siteRig?.sitePropsGroup ?? null,
      safetyFenceGroup: siteRig?.safetyFenceGroup ?? null,
      scaffoldingRigGroup: siteRig?.scaffoldingRigGroup ?? null,
      foundationSlabMesh: siteRig?.foundationSlabMesh ?? null,
      towerCraneGroup: siteRig?.towerCraneGroup ?? null,
      craneJibPivot: siteRig?.craneJibPivot ?? null,
      craneTrolleyGroup: siteRig?.craneTrolleyGroup ?? null,
      craneCableMesh: siteRig?.craneCableMesh ?? null,
      craneHookGroup: siteRig?.craneHookGroup ?? null,
      workersGroup: siteRig?.workersGroup ?? null,
      workerEntries: siteRig?.workerEntries ?? [],
      clipPlane,
      clippedMaterials,
      originalMaterials,
      podiumSnapshots,
      structureSnapshots,
      roofSnapshots,
      detailSnapshots,
    };

    this.activeAnimations.set(buildingGroup, anim);
  }

  /**
   * 1b. Road & Bridge Ribbon Forward Sweep Animation (default 0.60s):
   * - Forward clipping plane sweep from road start to end
   * - Subtle vertical spring rise (y: -0.15m -> 0m)
   * - Sequential pop-in of instanced sidewalk trees & streetlights from start to end
   */
  public animateRoadConstruction(
    roadMeshGroup: THREE.Group,
    options?: RoadAnimationOptions
  ): void {
    if (!roadMeshGroup) return;

    if (this.activeAnimations.has(roadMeshGroup)) {
      this.cancelAnimation(roadMeshGroup);
    }

    const duration = Math.max(0.05, options?.duration ?? 0.60);
    const basePosition = roadMeshGroup.position.clone();
    const baseRotation = roadMeshGroup.rotation.clone();
    const baseScale = new THREE.Vector3(1, 1, 1);

    let startPoint = (roadMeshGroup.userData?.startPoint as THREE.Vector3 | undefined)?.clone();
    let endPoint = (roadMeshGroup.userData?.endPoint as THREE.Vector3 | undefined)?.clone();

    if (!startPoint || !endPoint) {
      this.tempBox.setFromObject(roadMeshGroup);
      if (!this.tempBox.isEmpty()) {
        startPoint = new THREE.Vector3(this.tempBox.min.x, 0, this.tempBox.min.z);
        endPoint = new THREE.Vector3(this.tempBox.max.x, 0, this.tempBox.max.z);
      } else {
        startPoint = new THREE.Vector3(-10, 0, 0);
        endPoint = new THREE.Vector3(10, 0, 0);
      }
    }

    const delta = endPoint.clone().sub(startPoint);
    const sweepLength = Math.max(1.0, delta.length());
    const sweepDir = delta.lengthSq() > 1e-4 ? delta.normalize() : new THREE.Vector3(1, 0, 0);

    // Plane keeps points where (-sweepDir) . P + constant >= 0  <=>  (P - startPoint) . sweepDir <= sweepDist
    const clipPlane = new THREE.Plane(
      sweepDir.clone().negate(),
      startPoint.dot(sweepDir) + sweepLength + 10
    );
    const clippedMaterials = new Set<THREE.Material>();
    const originalMaterials = new Map<THREE.Mesh, THREE.Material | THREE.Material[]>();

    // Snapshot any InstancedMesh props (trees, lamps, benches, bollards) for sequential pop-in
    const instancedSnapshots: InstancedMeshSnapshot[] = [];
    roadMeshGroup.traverse((child) => {
      if ((child as THREE.InstancedMesh).isInstancedMesh) {
        const inst = child as THREE.InstancedMesh;
        const count = inst.count;
        if (count > 0 && inst.instanceMatrix?.array) {
          const originalArray = new Float32Array(inst.instanceMatrix.array);
          const instanceNormT = new Float32Array(count);
          for (let i = 0; i < count; i++) {
            inst.getMatrixAt(i, this.tempMat4);
            this.tempPos.setFromMatrixPosition(this.tempMat4);
            const proj = this.tempPos.clone().sub(startPoint!).dot(sweepDir);
            instanceNormT[i] = clamp01(proj / sweepLength);
          }
          instancedSnapshots.push({
            mesh: inst,
            originalArray,
            instanceNormT,
          });
        }
      }
    });

    roadMeshGroup.matrixAutoUpdate = true;

    this.activeAnimations.set(roadMeshGroup, {
      type: 'road',
      group: roadMeshGroup,
      duration,
      elapsed: 0,
      onComplete: options?.onComplete,
      basePosition,
      baseRotation,
      baseScale,
      startPoint,
      endPoint,
      sweepDir,
      sweepLength,
      clipPlane,
      clippedMaterials,
      originalMaterials,
      instancedSnapshots,
    });
  }

  /**
   * 1c. Organic Tree & Landscape Placement Animation (default 0.48s):
   * - Light elasticOut scale (0.0 -> 1.08 -> 1.0)
   * - Subtle rotation.y twist (baseRotY + 0.15 rad -> baseRotY)
   */
  public animateLandscapePlacement(
    propGroup: THREE.Group,
    options?: LandscapeAnimationOptions
  ): void {
    if (!propGroup) return;

    if (this.activeAnimations.has(propGroup)) {
      this.cancelAnimation(propGroup);
    }

    const duration = Math.max(0.05, options?.duration ?? 0.48);
    const basePosition = propGroup.position.clone();
    const baseRotation = propGroup.rotation.clone();
    const baseScale = new THREE.Vector3(1, 1, 1);

    propGroup.matrixAutoUpdate = true;
    propGroup.scale.set(0.001, 0.001, 0.001);
    propGroup.rotation.y = baseRotation.y + 0.15;
    propGroup.updateMatrix();
    propGroup.updateMatrixWorld(true);

    this.activeAnimations.set(propGroup, {
      type: 'landscape',
      group: propGroup,
      duration,
      elapsed: -(options?.delay ?? 0),
      onComplete: options?.onComplete,
      basePosition,
      baseRotation,
      baseScale,
    });
  }

  /**
   * 1d. First-Person Furniture Drop Animation (default 0.35s):
   * - Drops from targetY + 0.22m to targetY with crisp settle curve
   * - Enforces 100% opaque materials (transparent = false, opacity = 1.0) from millisecond 0
   */
  public animateFurnitureDrop(
    furnitureGroup: THREE.Group,
    targetLocalPos: THREE.Vector3,
    options?: FurnitureAnimationOptions
  ): void {
    if (!furnitureGroup || !targetLocalPos) return;

    if (this.activeAnimations.has(furnitureGroup)) {
      this.cancelAnimation(furnitureGroup);
    }

    const duration = Math.max(0.05, options?.duration ?? 0.35);
    const targetClone = targetLocalPos.clone();
    const baseRotation = furnitureGroup.rotation.clone();

    furnitureGroup.visible = true;
    furnitureGroup.matrixAutoUpdate = true;
    furnitureGroup.position.set(targetClone.x, targetClone.y + 0.22, targetClone.z);
    this.enforceOpaqueFurnitureMaterials(furnitureGroup, true);
    furnitureGroup.updateMatrix();
    furnitureGroup.updateMatrixWorld(true);

    this.activeAnimations.set(furnitureGroup, {
      type: 'furniture',
      group: furnitureGroup,
      targetLocalPos: targetClone,
      duration,
      elapsed: 0,
      onComplete: options?.onComplete,
      baseRotation,
    });
  }

  /**
   * Advances all active construction animations by dt seconds.
   */
  public update(dt: number): void {
    const safeDt = Number.isFinite(dt) && dt > 0 ? dt : 0;
    if (safeDt <= 0) return;
    this.updateImpactPuffs(safeDt);
    if (this.activeAnimations.size === 0) return;

    const completed: ActiveConstructionAnimation[] = [];

    for (const anim of this.activeAnimations.values()) {
      // If group was removed from parent/scene externally, cancel cleanly
      if (!anim.group) {
        completed.push(anim);
        continue;
      }

      const dtEffective = anim.type === 'building' && anim.realistic ? safeDt * this.speedMultiplier : safeDt;
      anim.elapsed += dtEffective;

      if (anim.type === 'building') {
        this.stepBuildingAnimation(anim);
        if (anim.elapsed >= anim.duration) {
          completed.push(anim);
        }
      } else if (anim.type === 'road') {
        this.stepRoadAnimation(anim);
        if (anim.elapsed >= anim.duration) {
          completed.push(anim);
        }
      } else if (anim.type === 'landscape') {
        this.stepLandscapeAnimation(anim);
        if (anim.elapsed >= anim.duration) {
          completed.push(anim);
        }
      } else if (anim.type === 'furniture') {
        this.stepFurnitureAnimation(anim);
        if (anim.elapsed >= anim.duration) {
          completed.push(anim);
        }
      }
    }

    for (const anim of completed) {
      this.finalizeAnimation(anim, true);
    }
  }

  /**
   * Cancels an active animation on a group and restores its exact final state and pools.
   */
  public cancelAnimation(group: THREE.Group | undefined | null): void {
    if (!group) return;
    const anim = this.activeAnimations.get(group);
    if (!anim) return;
    this.finalizeAnimation(anim, false);
  }

  /**
   * Cancels and finalizes all active animations, returning all temporary objects to pools.
   */
  public clear(): void {
    const all = Array.from(this.activeAnimations.values());
    for (const anim of all) {
      this.finalizeAnimation(anim, false);
    }
    this.activeAnimations.clear();
  }

  private stepBuildingAnimation(anim: ActiveBuildingAnimation): void {
    const { group } = anim;

    // Ensure group and animated children have matrixAutoUpdate = true while running
    group.matrixAutoUpdate = true;
    group.traverse((child) => {
      if (!child.userData?.isFurniture) {
        child.matrixAutoUpdate = true;
      }
    });

    // If still waiting on domino stagger delay, hold initial foundation prep state
    if (anim.elapsed < 0) {
      group.scale.set(1, 0.001, 1);
      anim.scaffolding.visible = false;
      anim.dustRing.visible = false;
      group.updateMatrix();
      group.updateMatrixWorld(true);
      return;
    }

    const progress = clamp01(anim.elapsed / anim.duration);

    // Register clipping planes on structural materials on first active step
    if (!anim.started) {
      anim.started = true;
      this.bindBuildingClippingPlanes(anim);
    }

    // 3-Phase Staged Construction subtle dust particles + audio choreography
    if (anim.staged) {
      const worldCenter = new THREE.Vector3();
      group.getWorldPosition(worldCenter);
      const radius = Math.max(2.2, Math.max(anim.width, anim.length) * 0.45);
      const sceneTarget =
        anim.sceneRef ??
        (group.parent && (group.parent as any).isScene
          ? (group.parent as THREE.Scene)
          : group.parent?.parent && (group.parent.parent as any).isScene
            ? (group.parent.parent as THREE.Scene)
            : null);

      if (anim.stagedAudioPhase < 1) {
        anim.stagedAudioPhase = 1;
        this.triggerImpactPuff(sceneTarget, worldCenter, 'build', radius);
        try {
          proceduralAudio.playFoleyAction('earth');
        } catch {}
      } else if (progress >= 0.28 && anim.stagedAudioPhase < 2) {
        anim.stagedAudioPhase = 2;
        this.triggerImpactPuff(
          sceneTarget,
          new THREE.Vector3(worldCenter.x, worldCenter.y + anim.totalHeight * 0.35, worldCenter.z),
          'build',
          radius * 0.85
        );
        try {
          proceduralAudio.playFoleyAction('wood');
        } catch {}
      } else if (progress >= 0.72 && anim.stagedAudioPhase < 3) {
        anim.stagedAudioPhase = 3;
        this.triggerImpactPuff(
          sceneTarget,
          new THREE.Vector3(worldCenter.x, worldCenter.y + anim.totalHeight * 0.75, worldCenter.z),
          'build',
          radius * 0.7
        );
        try {
          proceduralAudio.playPlacementChord();
        } catch {}
      }
    }

    // Overall group scale remains (1, 1, 1) while sub-parts and clipping planes choreograph the 4 phases.
    // If no sub-parts exist (e.g. a single-mesh group), modulate group scale subtly so progress is visible.
    const hasSubParts =
      anim.podiumSnapshots.length > 0 ||
      anim.structureSnapshots.length > 0 ||
      anim.roofSnapshots.length > 0 ||
      anim.detailSnapshots.length > 0;

    if (!hasSubParts) {
      const s = Math.max(0.01, easeOutBack(progress, 1.15));
      group.scale.set(1, s, 1);
    } else {
      group.scale.set(1, 1, 1);
    }

    // -------------------------------------------------------------------------
    // PHASE 1 (Progress 0.00 - 0.25): Foundation & Plinth Rise + Ground Dust Ring
    // -------------------------------------------------------------------------
    if (progress <= 0.28) {
      const t1 = clamp01(progress / 0.25);
      const ease1 = easeOutCubic(t1);
      anim.dustRing.visible = true;
      this.positionDustRingPuffs(anim.dustRing, anim.width, anim.length, t1);

      for (const snap of anim.podiumSnapshots) {
        snap.object.visible = true;
        snap.object.position.set(
          snap.basePosition.x,
          snap.basePosition.y - (1 - ease1) * 0.55,
          snap.basePosition.z
        );
        snap.object.scale.set(
          snap.baseScale.x,
          snap.baseScale.y * Math.max(0.05, ease1),
          snap.baseScale.z
        );
      }
    } else {
      anim.dustRing.visible = false;
      for (const snap of anim.podiumSnapshots) {
        snap.object.visible = snap.baseVisible;
        snap.object.position.copy(snap.basePosition);
        snap.object.scale.copy(snap.baseScale);
      }
    }

    // -------------------------------------------------------------------------
    // PHASE 2 (Progress 0.15 - 0.78): Vertical Structure Growth & CAD Scaffolding
    // -------------------------------------------------------------------------
    const t2 = clamp01((progress - 0.15) / (0.78 - 0.15));
    const ease2 = easeInOutCubic(t2);
    const currentWorldY =
      anim.worldBaseY +
      (progress < 0.15
        ? anim.plinthHeight * clamp01(progress / 0.15)
        : anim.plinthHeight + ease2 * (anim.totalHeight + 1.2));

    anim.clipPlane.normal.set(0, -1, 0);
    anim.clipPlane.constant = currentWorldY;

    for (const snap of anim.structureSnapshots) {
      snap.object.visible = progress >= 0.10 ? snap.baseVisible : false;
      snap.object.position.copy(snap.basePosition);
      snap.object.scale.copy(snap.baseScale);
    }

    // CAD Scaffolding growth & Phase 4 fade-out
    if (progress >= 0.05 && progress < 0.99) {
      anim.scaffolding.visible = true;
      const scafGrow = clamp01((progress - 0.05) / 0.68);
      const scafH = Math.max(0.1, easeOutCubic(scafGrow) * (anim.totalHeight + 0.4));
      anim.scaffolding.scale.set(anim.width + 0.55, scafH, anim.length + 0.55);

      const fadeAlpha = progress >= 0.80 ? 1.0 - clamp01((progress - 0.80) / 0.20) : 1.0;
      this.setScaffoldingOpacity(anim.scaffolding, fadeAlpha);
    } else {
      anim.scaffolding.visible = false;
    }

    // -------------------------------------------------------------------------
    // PHASE 3 (Progress 0.65 - 0.96): Roof & Canopy Drop-Lock (+1.5m backOut)
    // -------------------------------------------------------------------------
    for (const snap of anim.roofSnapshots) {
      if (progress < 0.65) {
        snap.object.visible = false;
        snap.object.position.set(
          snap.basePosition.x,
          snap.basePosition.y + 1.5,
          snap.basePosition.z
        );
      } else {
        snap.object.visible = snap.baseVisible;
        const t3 = clamp01((progress - 0.65) / (0.96 - 0.65));
        const dropProgress = easeOutBack(t3, 1.55);
        snap.object.position.set(
          snap.basePosition.x,
          snap.basePosition.y + 1.5 * (1.0 - dropProgress),
          snap.basePosition.z
        );
        snap.object.scale.copy(snap.baseScale);
      }
    }

    // -------------------------------------------------------------------------
    // PHASE 4 (Progress 0.80 - 1.00): Tectonic Detail Pop (Windows, Balconies, Lot)
    // -------------------------------------------------------------------------
    for (const snap of anim.detailSnapshots) {
      if (progress < 0.80) {
        snap.object.visible = false;
        snap.object.scale.set(0.001, 0.001, 0.001);
      } else {
        snap.object.visible = snap.baseVisible;
        const t4 = clamp01((progress - 0.80) / 0.20);
        const popScale = Math.max(0.001, easeOutBack(t4, 1.4));
        snap.object.scale.set(
          snap.baseScale.x * popScale,
          snap.baseScale.y * popScale,
          snap.baseScale.z * popScale
        );
      }
    }

    // -------------------------------------------------------------------------
    // REALISTIC CONSTRUCTION SITE CHOREOGRAPHY (Fence, Foundation, Workers, Tower Crane)
    // -------------------------------------------------------------------------
    if (anim.sitePropsGroup) {
      const siteTime = Math.max(0, anim.elapsed);
      anim.sitePropsGroup.visible = progress < 0.99;

      // Phase 1 (0-25%): Yellow-black project safety fence + rising concrete foundation slab
      if (anim.safetyFenceGroup) {
        const fenceFade = progress > 0.92 ? 1.0 - clamp01((progress - 0.92) / 0.08) : 1.0;
        anim.safetyFenceGroup.visible = fenceFade > 0.02;
        anim.safetyFenceGroup.scale.set(1, Math.max(0.05, easeOutCubic(clamp01(progress / 0.08)) * fenceFade), 1);
      }
      if (anim.foundationSlabMesh) {
        const slabGrow = easeOutCubic(clamp01(progress / 0.25));
        anim.foundationSlabMesh.visible = progress < 0.78;
        anim.foundationSlabMesh.scale.set(1, Math.max(0.05, slabGrow), 1);
      }

      // Phase 2 (25-75%): Multi-tier perimeter steel scaffolding & catwalks rise after foundation completes
      if (anim.scaffoldingRigGroup) {
        const scafActive = progress >= 0.22 && progress < 0.91;
        anim.scaffoldingRigGroup.visible = scafActive;
        if (scafActive) {
          const scafGrow = easeOutCubic(clamp01((progress - 0.22) / 0.14));
          const scafTeardown = progress > 0.80 ? 1.0 - clamp01((progress - 0.80) / 0.11) : 1.0;
          anim.scaffoldingRigGroup.scale.set(1, Math.max(0.05, scafGrow * scafTeardown), 1);
        }
      }

      // Phase 2 (25-75%): Animated helmeted workers patrol perimeter & hammer structural framing
      if (anim.workersGroup) {
        const workersActive = progress >= 0.06 && progress < 0.92;
        anim.workersGroup.visible = workersActive;
        if (workersActive) {
          for (let wi = 0; wi < anim.workerEntries.length; wi++) {
            const w = anim.workerEntries[wi];
            const tAnim = siteTime * w.patrolSpeed + w.phase;
            const ang = w.angleOffset + Math.sin(tAnim * 0.45) * 0.55;
            const wx = Math.cos(ang) * w.radiusX;
            const wz = Math.sin(ang) * w.radiusZ;
            const onCatwalk = progress >= 0.30 && progress <= 0.78 && wi % 2 === 1;
            const wy = onCatwalk
              ? Math.min(anim.totalHeight * 0.65, anim.plinthHeight + Math.max(0, (progress - 0.28) * anim.totalHeight * 0.85))
              : 0.04;
            w.group.position.set(wx, wy, wz);
            w.group.rotation.y = Math.atan2(-Math.sin(ang) * w.radiusX, Math.cos(ang) * w.radiusZ);

            const swing = w.isHammering
              ? Math.sin(siteTime * 8.5 + w.phase) * 0.95 - 0.6
              : Math.sin(siteTime * 4.5 + w.phase) * 0.55;
            w.rightArm.rotation.x = swing;
            w.leftArm.rotation.x = -swing * 0.5;
          }
        }
      }

      // Phase 2 (25-75%): Rotating Yellow Tower Crane with Moving Trolley & Lifting Hook (>= 3 floors)
      if (anim.towerCraneGroup && anim.craneJibPivot) {
        const craneActive = progress >= 0.16 && progress < 0.94;
        anim.towerCraneGroup.visible = craneActive;
        if (craneActive) {
          const craneGrow = easeOutCubic(clamp01((progress - 0.16) / 0.12));
          const craneTeardown = progress > 0.84 ? 1.0 - clamp01((progress - 0.84) / 0.10) : 1.0;
          anim.towerCraneGroup.scale.set(1, Math.max(0.05, craneGrow * craneTeardown), 1);
          anim.craneJibPivot.rotation.y = Math.sin(siteTime * 0.42) * 1.15 + 0.45;
          if (anim.craneTrolleyGroup && anim.craneCableMesh && anim.craneHookGroup) {
            const trolleyDist = 4.2 + Math.sin(siteTime * 0.68) * 2.8;
            anim.craneTrolleyGroup.position.x = trolleyDist;
            const cableLen = 3.2 + (Math.sin(siteTime * 1.1) * 0.5 + 0.5) * Math.min(7.5, anim.totalHeight * 0.52);
            anim.craneCableMesh.scale.set(1, cableLen, 1);
            anim.craneCableMesh.position.y = -cableLen * 0.5;
            anim.craneHookGroup.position.y = -cableLen;
            anim.craneHookGroup.rotation.y = siteTime * 0.7;
          }
        }
      }
    }

    group.updateMatrix();
    group.updateMatrixWorld(true);
    if (typeof group.userData?.onTransformChanged === 'function') {
      group.userData.onTransformChanged(group);
    }
  }

  private stepRoadAnimation(anim: ActiveRoadAnimation): void {
    const { group } = anim;
    const progress = clamp01(anim.elapsed / anim.duration);

    group.matrixAutoUpdate = true;
    group.traverse((child) => {
      child.matrixAutoUpdate = true;
    });

    if (anim.clippedMaterials.size === 0) {
      this.bindRoadClippingPlanes(anim);
    }

    // 1. Forward clipping plane sweep from startPoint to endPoint
    const sweepDist = easeOutCubic(progress) * (anim.sweepLength + 3.0);
    anim.clipPlane.normal.copy(anim.sweepDir).negate();
    anim.clipPlane.constant = anim.startPoint.dot(anim.sweepDir) + sweepDist;

    // 2. Subtle vertical spring rise (-0.15m -> 0m)
    const riseProgress = easeOutBack(progress, 1.25);
    group.position.set(
      anim.basePosition.x,
      anim.basePosition.y - 0.15 * (1.0 - riseProgress),
      anim.basePosition.z
    );

    // 3. Sequential pop-in of sidewalk trees & streetlights from start to end
    for (const instSnap of anim.instancedSnapshots) {
      const { mesh, originalArray, instanceNormT } = instSnap;
      const count = mesh.count;
      for (let i = 0; i < count; i++) {
        const tStart = instanceNormT[i] * 0.65;
        const localT = clamp01((progress - tStart) / 0.35);
        const s = localT <= 0 ? 0.0001 : Math.max(0.0001, easeOutBack(localT, 1.35));

        this.tempMat4.fromArray(originalArray, i * 16);
        this.tempMat4.decompose(this.tempPos, this.tempQuat, this.tempScale);
        this.tempScale.multiplyScalar(s);
        this.tempMat4.compose(this.tempPos, this.tempQuat, this.tempScale);
        mesh.setMatrixAt(i, this.tempMat4);
      }
      mesh.instanceMatrix.needsUpdate = true;
    }

    group.updateMatrix();
    group.updateMatrixWorld(true);
    if (typeof group.userData?.onTransformChanged === 'function') {
      group.userData.onTransformChanged(group);
    }
  }

  private stepLandscapeAnimation(anim: ActiveLandscapeAnimation): void {
    const { group } = anim;
    if (anim.elapsed < 0) {
      group.scale.set(0.001, 0.001, 0.001);
      group.updateMatrix();
      group.updateMatrixWorld(true);
      return;
    }
    const progress = clamp01(anim.elapsed / anim.duration);

    group.matrixAutoUpdate = true;

    const elasticScale = Math.max(0.001, easeOutElasticLight(progress));
    group.scale.set(
      anim.baseScale.x * elasticScale,
      anim.baseScale.y * elasticScale,
      anim.baseScale.z * elasticScale
    );

    const rotOffset = 0.15 * (1.0 - easeOutCubic(progress));
    group.rotation.set(
      anim.baseRotation.x,
      anim.baseRotation.y + rotOffset,
      anim.baseRotation.z
    );

    group.updateMatrix();
    group.updateMatrixWorld(true);
    if (typeof group.userData?.onTransformChanged === 'function') {
      group.userData.onTransformChanged(group);
    }
  }

  private stepFurnitureAnimation(anim: ActiveFurnitureAnimation): void {
    const { group, targetLocalPos } = anim;
    const progress = clamp01(anim.elapsed / anim.duration);

    group.visible = true;
    group.matrixAutoUpdate = true;
    this.enforceOpaqueFurnitureMaterials(group, true);

    // Crisp settle drop from targetY + 0.22m to targetY
    const settleT = easeOutBack(progress, 1.15);
    const currentY = targetLocalPos.y + 0.22 * (1.0 - settleT);
    group.position.set(targetLocalPos.x, currentY, targetLocalPos.z);

    group.updateMatrix();
    group.updateMatrixWorld(true);
    if (group.parent) {
      group.parent.updateMatrixWorld(true);
    }
  }

  private finalizeAnimation(anim: ActiveConstructionAnimation, invokeCallback: boolean): void {
    this.activeAnimations.delete(anim.group);
    const { group } = anim;
    if (!group) return;

    if (anim.type === 'building') {
      // Restore group transform
      group.position.copy(anim.basePosition);
      group.rotation.copy(anim.baseRotation);
      group.scale.set(1, 1, 1);

      // Restore all sub-part snapshots
      const allSnapshots = [
        ...anim.podiumSnapshots,
        ...anim.structureSnapshots,
        ...anim.roofSnapshots,
        ...anim.detailSnapshots,
      ];
      for (const snap of allSnapshots) {
        snap.object.position.copy(snap.basePosition);
        snap.object.rotation.copy(snap.baseRotation);
        snap.object.scale.set(1, 1, 1);
        snap.object.visible = snap.baseVisible;
      }

      // Restore original shared materials and dispose temporary per-mesh clipped material clones
      for (const [mesh, origMat] of anim.originalMaterials.entries()) {
        mesh.material = origMat;
      }
      anim.originalMaterials.clear();

      for (const mat of anim.clippedMaterials) {
        mat.clippingPlanes = null;
        mat.needsUpdate = true;
        mat.dispose();
      }
      anim.clippedMaterials.clear();
      this.clearHierarchyClippingPlanes(group);

      // Detach and return scaffolding & dust ring to object pools
      if (anim.scaffolding.parent) {
        anim.scaffolding.parent.remove(anim.scaffolding);
      }
      this.releaseScaffolding(anim.scaffolding);

      if (anim.dustRing.parent) {
        anim.dustRing.parent.remove(anim.dustRing);
      }
      this.releaseDustRing(anim.dustRing);

      // Clean teardown & disposal of realistic construction site props (fence, workers, tower crane, slab)
      if (anim.sitePropsGroup) {
        if (anim.sitePropsGroup.parent) {
          anim.sitePropsGroup.parent.remove(anim.sitePropsGroup);
        }
        this.disposeTransientGroup(anim.sitePropsGroup);
        anim.sitePropsGroup = null;
        anim.safetyFenceGroup = null;
        anim.scaffoldingRigGroup = null;
        anim.foundationSlabMesh = null;
        anim.towerCraneGroup = null;
        anim.craneJibPivot = null;
        anim.craneTrolleyGroup = null;
        anim.craneCableMesh = null;
        anim.craneHookGroup = null;
        anim.workersGroup = null;
        anim.workerEntries.length = 0;
      }

      // Update world matrices and freeze static hierarchy (0 CPU matrix overhead)
      group.updateMatrix();
      group.updateMatrixWorld(true);
      freezeStaticHierarchy(group);
      group.matrixAutoUpdate = false;
    } else if (anim.type === 'road') {
      group.position.copy(anim.basePosition);
      group.rotation.copy(anim.baseRotation);
      group.scale.set(1, 1, 1);

      for (const [mesh, origMat] of anim.originalMaterials.entries()) {
        mesh.material = origMat;
      }
      anim.originalMaterials.clear();

      for (const mat of anim.clippedMaterials) {
        mat.clippingPlanes = null;
        mat.needsUpdate = true;
        mat.dispose();
      }
      anim.clippedMaterials.clear();
      this.clearHierarchyClippingPlanes(group);

      for (const instSnap of anim.instancedSnapshots) {
        instSnap.mesh.instanceMatrix.array.set(instSnap.originalArray);
        instSnap.mesh.instanceMatrix.needsUpdate = true;
      }

      group.updateMatrix();
      group.updateMatrixWorld(true);
      freezeStaticHierarchy(group);
      group.matrixAutoUpdate = false;
    } else if (anim.type === 'landscape') {
      group.position.copy(anim.basePosition);
      group.rotation.copy(anim.baseRotation);
      group.scale.set(1, 1, 1);

      group.updateMatrix();
      group.updateMatrixWorld(true);
      freezeStaticHierarchy(group);
      group.matrixAutoUpdate = false;
      if (typeof group.userData?.onTransformChanged === 'function') {
        group.userData.onTransformChanged(group);
      }
    } else if (anim.type === 'furniture') {
      group.position.copy(anim.targetLocalPos);
      group.rotation.copy(anim.baseRotation);
      group.scale.set(1, 1, 1);
      this.enforceOpaqueFurnitureMaterials(group, Boolean(group.userData?.isDynamic || group.userData?.furnitureId));

      group.updateMatrix();
      group.updateMatrixWorld(true);
      if (group.parent) {
        group.parent.updateMatrixWorld(true);
      }
      if (!group.userData?.isDynamic && !group.userData?.furnitureId) {
        freezeStaticHierarchy(group);
        group.matrixAutoUpdate = false;
      }
    }

    if (invokeCallback && anim.onComplete) {
      anim.onComplete();
    }
  }

  private captureSnapshot(object: THREE.Object3D): SubPartSnapshot {
    return {
      object,
      basePosition: object.position.clone(),
      baseRotation: object.rotation.clone(),
      baseScale: object.scale.clone(),
      baseVisible: object.visible,
    };
  }

  private bindBuildingClippingPlanes(anim: ActiveBuildingAnimation): void {
    const targets =
      anim.structureSnapshots.length > 0
        ? anim.structureSnapshots.map((s) => s.object)
        : [anim.group];

    for (const root of targets) {
      root.traverse((child) => {
        if (child.userData?.isConstructionEffect || child.userData?.isFurniture) return;
        if ((child as THREE.Mesh).isMesh) {
          const mesh = child as THREE.Mesh;
          if (!anim.originalMaterials.has(mesh)) {
            anim.originalMaterials.set(mesh, mesh.material);
          }
          const origMat = anim.originalMaterials.get(mesh)!;
          if (Array.isArray(origMat)) {
            mesh.material = origMat.map((mat) => {
              if (!mat) return mat;
              const cloned = mat.clone();
              cloned.clippingPlanes = [anim.clipPlane];
              cloned.clipShadows = true;
              cloned.needsUpdate = true;
              anim.clippedMaterials.add(cloned);
              return cloned;
            });
          } else if (origMat) {
            const cloned = origMat.clone();
            cloned.clippingPlanes = [anim.clipPlane];
            cloned.clipShadows = true;
            cloned.needsUpdate = true;
            anim.clippedMaterials.add(cloned);
            mesh.material = cloned;
          }
        }
      });
    }
  }

  private bindRoadClippingPlanes(anim: ActiveRoadAnimation): void {
    anim.group.traverse((child) => {
      if ((child as THREE.Mesh).isMesh) {
        const mesh = child as THREE.Mesh;
        if (!anim.originalMaterials.has(mesh)) {
          anim.originalMaterials.set(mesh, mesh.material);
        }
        const origMat = anim.originalMaterials.get(mesh)!;
        if (Array.isArray(origMat)) {
          mesh.material = origMat.map((mat) => {
            if (!mat) return mat;
            const cloned = mat.clone();
            cloned.clippingPlanes = [anim.clipPlane];
            cloned.clipShadows = true;
            cloned.needsUpdate = true;
            anim.clippedMaterials.add(cloned);
            return cloned;
          });
        } else if (origMat) {
          const cloned = origMat.clone();
          cloned.clippingPlanes = [anim.clipPlane];
          cloned.clipShadows = true;
          cloned.needsUpdate = true;
          anim.clippedMaterials.add(cloned);
          mesh.material = cloned;
        }
      }
    });
  }

  private clearHierarchyClippingPlanes(root: THREE.Object3D): void {
    root.traverse((child) => {
      if ((child as THREE.Mesh).isMesh) {
        const mesh = child as THREE.Mesh;
        const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
        for (const mat of mats) {
          if (!mat) continue;
          mat.clippingPlanes = null;
        }
      }
    });
  }

  private enforceOpaqueFurnitureMaterials(root: THREE.Object3D, keepAutoUpdate: boolean): void {
    root.traverse((child) => {
      child.visible = true;
      child.frustumCulled = false;
      child.matrixAutoUpdate = keepAutoUpdate;
      if ((child as THREE.Mesh).isMesh) {
        const mesh = child as THREE.Mesh;
        const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
        for (const mat of mats) {
          if (!mat) continue;
          mat.transparent = false;
          mat.opacity = 1.0;
          mat.depthWrite = true;
          mat.clippingPlanes = null;
        }
      }
    });
  }

  /**
   * Acquires a reusable 3D Architectural Scaffolding Wireframe Grid from the pool.
   * Uses THREE.LineSegments in Crimson Pink (#FD6E8E) for main corner posts and
   * Navy Blue (#072D59) / Seal Blue (#DBF2FC) for horizontal floor grid levels.
   */
  private acquireScaffolding(): THREE.Group {
    const pooled = this.scaffoldingPool.pop();
    if (pooled) {
      this.setScaffoldingOpacity(pooled, 1.0);
      return pooled;
    }

    if (!this.sharedCornerGeometry || !this.sharedGridGeometry) {
      this.buildSharedScaffoldingGeometries();
    }

    const group = new THREE.Group();
    group.name = 'ConstructionScaffolding';
    group.userData = {
      isScaffolding: true,
      isConstructionEffect: true,
      isAnimated: true,
    };

    const cornerMat = new THREE.LineBasicMaterial({
      color: COLOR_CRIMSON_PINK,
      transparent: true,
      opacity: 0.92,
      depthWrite: false,
    });
    cornerMat.userData = { baseOpacity: 0.92 };

    const gridMat = new THREE.LineBasicMaterial({
      color: COLOR_NAVY_BLUE,
      transparent: true,
      opacity: 0.72,
      depthWrite: false,
    });
    gridMat.userData = { baseOpacity: 0.72 };

    const braceMat = new THREE.LineBasicMaterial({
      color: COLOR_SEAL_BLUE,
      transparent: true,
      opacity: 0.65,
      depthWrite: false,
    });
    braceMat.userData = { baseOpacity: 0.65 };

    const cornerLines = new THREE.LineSegments(this.sharedCornerGeometry!, cornerMat);
    cornerLines.name = 'ScaffoldingCornerPosts';
    cornerLines.userData = { isScaffolding: true, isConstructionEffect: true, isAnimated: true };

    const gridLines = new THREE.LineSegments(this.sharedGridGeometry!, gridMat);
    gridLines.name = 'ScaffoldingFloorGrid';
    gridLines.userData = { isScaffolding: true, isConstructionEffect: true, isAnimated: true };

    const braceLines = new THREE.LineSegments(this.sharedGridGeometry!, braceMat);
    braceLines.name = 'ScaffoldingSealBraces';
    braceLines.scale.set(1.01, 0.98, 1.01);
    braceLines.userData = { isScaffolding: true, isConstructionEffect: true, isAnimated: true };

    group.add(cornerLines, gridLines, braceLines);
    return group;
  }

  private releaseScaffolding(scaffolding: THREE.Group): void {
    scaffolding.visible = false;
    scaffolding.position.set(0, 0, 0);
    scaffolding.rotation.set(0, 0, 0);
    scaffolding.scale.set(1, 1, 1);
    this.scaffoldingPool.push(scaffolding);
  }

  private setScaffoldingOpacity(scaffolding: THREE.Group, alpha: number): void {
    const clamped = clamp01(alpha);
    scaffolding.traverse((child) => {
      if ((child as THREE.LineSegments).isLineSegments) {
        const mat = (child as THREE.LineSegments).material as THREE.LineBasicMaterial;
        if (mat) {
          const baseOp = mat.userData?.baseOpacity ?? 0.85;
          mat.opacity = baseOp * clamped;
        }
      }
    });
  }

  private buildSharedScaffoldingGeometries(): void {
    // Unit cage [-0.5 .. 0.5] in X/Z, [0 .. 1.0] in Y
    // 1. Corner posts + vertical mid-posts + top corner ticks (Crimson Pink #FD6E8E)
    const cornerVerts: number[] = [];
    const corners = [
      [-0.5, -0.5],
      [0.5, -0.5],
      [0.5, 0.5],
      [-0.5, 0.5],
    ];
    for (const [cx, cz] of corners) {
      cornerVerts.push(cx, 0, cz, cx, 1.05, cz);
      // Inner double-post CAD column detail
      const ix = cx * 0.94;
      const iz = cz * 0.94;
      cornerVerts.push(ix, 0, iz, ix, 1.02, iz);
    }
    const cornerGeo = new THREE.BufferGeometry();
    cornerGeo.setAttribute('position', new THREE.Float32BufferAttribute(cornerVerts, 3));
    this.sharedCornerGeometry = cornerGeo;

    // 2. Horizontal floor levels & X-bracing (Navy Blue #072D59 & Seal Blue #DBF2FC)
    const gridVerts: number[] = [];
    const levels = [0.02, 0.25, 0.5, 0.75, 1.0];
    for (const y of levels) {
      gridVerts.push(
        -0.5, y, -0.5,  0.5, y, -0.5,
         0.5, y, -0.5,  0.5, y,  0.5,
         0.5, y,  0.5, -0.5, y,  0.5,
        -0.5, y,  0.5, -0.5, y, -0.5
      );
    }
    // Diagonal cross-braces on each elevation face
    for (let i = 0; i < levels.length - 1; i++) {
      const y0 = levels[i];
      const y1 = levels[i + 1];
      // Front & back diagonals
      gridVerts.push(-0.5, y0, 0.5, 0.5, y1, 0.5);
      gridVerts.push(0.5, y0, -0.5, -0.5, y1, -0.5);
      // Left & right diagonals
      gridVerts.push(-0.5, y0, -0.5, -0.5, y1, 0.5);
      gridVerts.push(0.5, y0, 0.5, 0.5, y1, -0.5);
    }
    const gridGeo = new THREE.BufferGeometry();
    gridGeo.setAttribute('position', new THREE.Float32BufferAttribute(gridVerts, 3));
    this.sharedGridGeometry = gridGeo;
  }

  /**
   * Acquires a reusable Pastel Ground Dust Ring (10 low-poly spheres in Seal Blue #DBF2FC & Cream #F8FAFC).
   */
  private acquireDustRing(): THREE.Group {
    const pooled = this.dustRingPool.pop();
    if (pooled) {
      return pooled;
    }

    if (!this.sharedDustGeometry) {
      this.sharedDustGeometry = new THREE.IcosahedronGeometry(0.38, 1);
    }

    const group = new THREE.Group();
    group.name = 'ConstructionDustRing';
    group.userData = {
      isDustRing: true,
      isConstructionEffect: true,
      isAnimated: true,
    };

    const sealBlueMat = new THREE.MeshBasicMaterial({
      color: COLOR_SEAL_BLUE,
      transparent: true,
      opacity: 0.85,
    });
    const creamMat = new THREE.MeshBasicMaterial({
      color: COLOR_WARM_CREAM,
      transparent: true,
      opacity: 0.85,
    });

    for (let i = 0; i < DUST_PUFF_COUNT; i++) {
      const puff = new THREE.Mesh(
        this.sharedDustGeometry,
        i % 2 === 0 ? sealBlueMat : creamMat
      );
      puff.name = `DustPuff_${i}`;
      puff.userData = {
        isDustPuff: true,
        isConstructionEffect: true,
        isAnimated: true,
        puffIndex: i,
      };
      puff.matrixAutoUpdate = true;
      group.add(puff);
    }

    return group;
  }

  private releaseDustRing(dustRing: THREE.Group): void {
    dustRing.visible = false;
    dustRing.position.set(0, 0, 0);
    dustRing.scale.set(1, 1, 1);
    this.dustRingPool.push(dustRing);
  }

  private positionDustRingPuffs(
    dustRing: THREE.Group,
    width: number,
    length: number,
    t1: number
  ): void {
    const halfW = width * 0.5;
    const halfL = length * 0.5;
    const spread = easeOutQuad(t1) * 1.65;
    // Scale peaks around t1 = 0.35 then shrinks cleanly to 0 at t1 = 1.0
    const puffScale =
      t1 < 0.35
        ? 0.25 + (t1 / 0.35) * 0.95
        : Math.max(0.001, 1.2 * (1.0 - (t1 - 0.35) / 0.65));
    const liftY = 0.16 + Math.sin(t1 * Math.PI) * 0.32;

    const children = dustRing.children;
    for (let i = 0; i < children.length; i++) {
      const puff = children[i];
      const angle = (i / children.length) * Math.PI * 2 + 0.25;
      const cosA = Math.cos(angle);
      const sinA = Math.sin(angle);
      const px = cosA * (halfW + 0.25 + spread);
      const pz = sinA * (halfL + 0.25 + spread);

      puff.position.set(px, liftY, pz);
      puff.scale.set(puffScale, puffScale * 0.72, puffScale);
      puff.updateMatrix();
    }
  }

  public triggerImpactPuff(
    scene: THREE.Scene | null | undefined,
    position: THREE.Vector3,
    kind: 'build' | 'tree' | 'demolish' = 'build',
    radius: number = 3.0
  ): number {
    if (!scene) return 0;
    if (!this.impactPuffMesh) {
      const cap = 64;
      this.impactPuffGeo = new THREE.IcosahedronGeometry(0.45, 0);
      this.impactPuffMat = new THREE.MeshBasicMaterial({
        color: 0xffffff,
        transparent: true,
        opacity: 0.58,
        depthWrite: false,
      });
      this.impactPuffMesh = new THREE.InstancedMesh(this.impactPuffGeo, this.impactPuffMat, cap);
      this.impactPuffMesh.name = 'ConstructionImpactPuffPool';
      this.impactPuffMesh.frustumCulled = false;
      this.impactPuffMesh.count = 0;
      scene.add(this.impactPuffMesh);
      this.impactPuffs = Array.from({ length: cap }, () => ({
        active: false,
        age: 0,
        life: 0.55,
        pos: new THREE.Vector3(),
        vel: new THREE.Vector3(),
        baseScale: 1,
        color: new THREE.Color(0xf8fafc),
      }));
    } else if (this.impactPuffMesh.parent !== scene) {
      scene.add(this.impactPuffMesh);
    }

    const paletteHex =
      kind === 'tree'
        ? [0x7ea468, 0x9ec488]
        : kind === 'demolish'
          ? [0xcbd5e1, 0x94a3b8]
          : [0xf8fafc, 0xdbf2fc];
    const puffCount = kind === 'tree' ? 6 : 8;
    const clampedR = Math.max(0.8, Math.min(10.0, Number.isFinite(radius) ? radius : 3.0));

    for (let i = 0; i < puffCount; i++) {
      const p = this.impactPuffs[this.impactPuffCursor];
      this.impactPuffCursor = (this.impactPuffCursor + 1) % this.impactPuffs.length;
      const angle = (i / puffCount) * Math.PI * 2 + 0.35;
      p.active = true;
      p.age = 0;
      p.life = kind === 'demolish' ? 0.62 : 0.55;
      p.pos.set(
        position.x + Math.cos(angle) * clampedR * 0.45,
        position.y + 0.25,
        position.z + Math.sin(angle) * clampedR * 0.45
      );
      const speedOut = kind === 'demolish' ? 3.8 : 2.6;
      p.vel.set(Math.cos(angle) * speedOut, kind === 'tree' ? 2.2 : 1.7, Math.sin(angle) * speedOut);
      p.baseScale = Math.max(0.55, Math.min(1.6, clampedR * 0.28));
      p.color.setHex(paletteHex[i % paletteHex.length]);
    }
    this.updateImpactPuffs(0.001);
    return puffCount;
  }

  public getActiveImpactPuffCount(): number {
    let active = 0;
    for (let i = 0; i < this.impactPuffs.length; i++) {
      if (this.impactPuffs[i].active) active++;
    }
    return active;
  }

  private updateImpactPuffs(dt: number): void {
    if (!this.impactPuffMesh || this.impactPuffs.length === 0) return;
    let visibleCount = 0;
    for (let i = 0; i < this.impactPuffs.length; i++) {
      const p = this.impactPuffs[i];
      if (!p.active) continue;
      p.age += dt;
      if (p.age >= p.life) {
        p.active = false;
        continue;
      }
      const t = p.age / p.life;
      p.pos.addScaledVector(p.vel, dt);
      p.vel.multiplyScalar(0.92);
      const sc = p.baseScale * (1.0 + t * 0.85) * (1.0 - t);
      this._puffScale.set(sc, sc * 0.72, sc);
      this._puffMat4.compose(p.pos, this._puffQuat, this._puffScale);
      this.impactPuffMesh.setMatrixAt(visibleCount, this._puffMat4);
      this.impactPuffMesh.setColorAt(visibleCount, p.color);
      visibleCount++;
    }
    this.impactPuffMesh.count = visibleCount;
    if (visibleCount > 0) {
      this.impactPuffMesh.instanceMatrix.needsUpdate = true;
      if (this.impactPuffMesh.instanceColor) {
        this.impactPuffMesh.instanceColor.needsUpdate = true;
      }
    }
  }

  private getHazardStripeTexture(): THREE.CanvasTexture | null {
    if (this.hazardStripeTexture) return this.hazardStripeTexture;
    if (typeof document === 'undefined') return null;
    const canvas = document.createElement('canvas');
    canvas.width = 128;
    canvas.height = 64;
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;
    ctx.fillStyle = '#FACC15'; // Construction safety yellow
    ctx.fillRect(0, 0, 128, 64);
    ctx.fillStyle = '#111827'; // High-contrast black stripes
    for (let x = -64; x < 192; x += 28) {
      ctx.beginPath();
      ctx.moveTo(x, 64);
      ctx.lineTo(x + 14, 64);
      ctx.lineTo(x + 42, 0);
      ctx.lineTo(x + 28, 0);
      ctx.closePath();
      ctx.fill();
    }
    const tex = new THREE.CanvasTexture(canvas);
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.ClampToEdgeWrapping;
    tex.repeat.set(4, 1);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.needsUpdate = true;
    this.hazardStripeTexture = tex;
    return tex;
  }

  private buildRealisticConstructionSiteProps(
    width: number,
    length: number,
    totalHeight: number,
    floorCount: number
  ) {
    const sitePropsGroup = new THREE.Group();
    sitePropsGroup.name = 'RealisticConstructionSiteProps';
    sitePropsGroup.userData = { isConstructionEffect: true, isNoCollision: true };

    const halfW = Math.max(2.5, width * 0.5);
    const halfL = Math.max(2.5, length * 0.5);
    const fencePad = 1.45;

    // 1. Yellow-Black Striped Project Safety Fence (Phase 1-3)
    const safetyFenceGroup = new THREE.Group();
    safetyFenceGroup.name = 'ProjectSafetyFence';
    safetyFenceGroup.userData = { isConstructionEffect: true };
    const stripeTex = this.getHazardStripeTexture();
    const fenceMat = new THREE.MeshStandardMaterial({
      color: stripeTex ? 0xffffff : 0xfacc15,
      ...(stripeTex ? { map: stripeTex } : {}),
      roughness: 0.72,
      metalness: 0.05,
    });
    const postMat = new THREE.MeshStandardMaterial({ color: 0x1e293b, roughness: 0.75, metalness: 0.25 });
    const fenceH = 1.18;
    const spanW = (halfW + fencePad) * 2;
    const spanL = (halfL + fencePad) * 2;

    const frontFence = new THREE.Mesh(new THREE.BoxGeometry(spanW, fenceH, 0.10), fenceMat);
    frontFence.position.set(0, fenceH * 0.5, halfL + fencePad);
    const backFence = new THREE.Mesh(new THREE.BoxGeometry(spanW, fenceH, 0.10), fenceMat);
    backFence.position.set(0, fenceH * 0.5, -(halfL + fencePad));
    const leftFence = new THREE.Mesh(new THREE.BoxGeometry(0.10, fenceH, spanL), fenceMat);
    leftFence.position.set(-(halfW + fencePad), fenceH * 0.5, 0);
    const rightFence = new THREE.Mesh(new THREE.BoxGeometry(0.10, fenceH, spanL), fenceMat);
    rightFence.position.set(halfW + fencePad, fenceH * 0.5, 0);
    safetyFenceGroup.add(frontFence, backFence, leftFence, rightFence);

    const postGeo = new THREE.BoxGeometry(0.14, fenceH + 0.22, 0.14);
    for (const sx of [-1, 1]) {
      for (const sz of [-1, 1]) {
        const post = new THREE.Mesh(postGeo, postMat);
        post.position.set(sx * (halfW + fencePad), (fenceH + 0.22) * 0.5, sz * (halfL + fencePad));
        safetyFenceGroup.add(post);
      }
    }
    sitePropsGroup.add(safetyFenceGroup);

    // 2. Concrete Foundation Slab + Steel Scaffolding Catwalk Planks
    const foundationSlabMesh = new THREE.Mesh(
      new THREE.BoxGeometry(width + 0.45, 0.36, length + 0.45),
      new THREE.MeshStandardMaterial({ color: 0x94a3b8, roughness: 0.92, metalness: 0.0 })
    );
    foundationSlabMesh.name = 'ConstructionFoundationSlab';
    foundationSlabMesh.position.set(0, 0.18, 0);
    foundationSlabMesh.userData = { isConstructionEffect: true };
    sitePropsGroup.add(foundationSlabMesh);

    // Multi-tier perimeter steel scaffolding tubes & timber catwalks (Phase 2: 25-75%, separate from Phase 1 fence!)
    const scaffoldingRigGroup = new THREE.Group();
    scaffoldingRigGroup.name = 'PerimeterScaffoldingRig';
    scaffoldingRigGroup.visible = false;
    scaffoldingRigGroup.userData = { isConstructionEffect: true };
    const scafPoleMat = new THREE.MeshStandardMaterial({ color: 0x64748b, roughness: 0.52, metalness: 0.65 });
    const plankMat = new THREE.MeshStandardMaterial({ color: 0xb47b44, roughness: 0.85, metalness: 0.0 });
    const scafPad = 0.65;
    const poleGeo = new THREE.CylinderGeometry(0.045, 0.045, Math.max(3.2, totalHeight + 0.5), 6);
    for (const sx of [-1, 0, 1]) {
      for (const sz of [-1, 1]) {
        const pole = new THREE.Mesh(poleGeo, scafPoleMat);
        pole.position.set(sx * (halfW + scafPad), Math.max(1.6, (totalHeight + 0.5) * 0.5), sz * (halfL + scafPad));
        scaffoldingRigGroup.add(pole);
      }
    }
    const tiers = Math.max(1, Math.min(4, floorCount));
    for (let ti = 1; ti <= tiers; ti++) {
      const ty = Math.min(totalHeight - 0.5, ti * 3.2);
      const plankF = new THREE.Mesh(new THREE.BoxGeometry(width + scafPad * 2, 0.08, 0.45), plankMat);
      plankF.position.set(0, ty, halfL + scafPad);
      const plankB = new THREE.Mesh(new THREE.BoxGeometry(width + scafPad * 2, 0.08, 0.45), plankMat);
      plankB.position.set(0, ty, -(halfL + scafPad));
      scaffoldingRigGroup.add(plankF, plankB);
    }
    sitePropsGroup.add(scaffoldingRigGroup);

    // 3. Animated Helmeted Construction Workers (yellow hardhats + hi-vis orange vests)
    const workersGroup = new THREE.Group();
    workersGroup.name = 'ConstructionWorkersGroup';
    workersGroup.userData = { isConstructionEffect: true };

    const helmetMat = new THREE.MeshStandardMaterial({ color: 0xfacc15, roughness: 0.35, metalness: 0.08 });
    const vestMat = new THREE.MeshStandardMaterial({ color: 0xf97316, roughness: 0.72, metalness: 0.0 });
    const pantsMat = new THREE.MeshStandardMaterial({ color: 0x0a2e5b, roughness: 0.84, metalness: 0.0 });
    const skinMat = new THREE.MeshStandardMaterial({ color: 0xdba982, roughness: 0.78, metalness: 0.0 });

    const workerEntries: ActiveBuildingAnimation['workerEntries'] = [];
    const workerCount = floorCount >= 3 ? 5 : 3;
    for (let wi = 0; wi < workerCount; wi++) {
      const wGrp = new THREE.Group();
      wGrp.name = `ConstructionWorker_${wi + 1}`;

      const legs = new THREE.Mesh(new THREE.BoxGeometry(0.32, 0.78, 0.22), pantsMat);
      legs.position.y = 0.39;
      const torso = new THREE.Mesh(new THREE.BoxGeometry(0.40, 0.56, 0.26), vestMat);
      torso.position.y = 1.04;
      const head = new THREE.Mesh(new THREE.SphereGeometry(0.15, 8, 8), skinMat);
      head.position.y = 1.46;
      const helmet = new THREE.Mesh(new THREE.SphereGeometry(0.18, 10, 8, 0, Math.PI * 2, 0, Math.PI * 0.58), helmetMat);
      helmet.position.y = 1.49;
      const brim = new THREE.Mesh(new THREE.CylinderGeometry(0.21, 0.21, 0.025, 10), helmetMat);
      brim.position.y = 1.48;

      const armGeo = new THREE.BoxGeometry(0.11, 0.46, 0.11);
      armGeo.translate(0, -0.20, 0);
      const leftArm = new THREE.Mesh(armGeo, vestMat);
      leftArm.position.set(-0.26, 1.24, 0);
      const rightArm = new THREE.Mesh(armGeo, vestMat);
      rightArm.position.set(0.26, 1.24, 0);

      wGrp.add(legs, torso, head, helmet, brim, leftArm, rightArm);
      workersGroup.add(wGrp);

      workerEntries.push({
        group: wGrp,
        leftArm,
        rightArm,
        phase: wi * 1.45,
        angleOffset: (wi / workerCount) * Math.PI * 2,
        radiusX: halfW + 0.85,
        radiusZ: halfL + 0.85,
        patrolSpeed: 0.75 + (wi % 3) * 0.22,
        isHammering: wi % 2 === 0,
      });
    }
    sitePropsGroup.add(workersGroup);

    // 4. Rotating Yellow Tower Crane with Lifting Hook (auto-mounted for buildings >= 3 floors!)
    let towerCraneGroup: THREE.Group | null = null;
    let craneJibPivot: THREE.Group | null = null;
    let craneTrolleyGroup: THREE.Group | null = null;
    let craneCableMesh: THREE.Mesh | null = null;
    let craneHookGroup: THREE.Group | null = null;

    if (floorCount >= 3 || totalHeight >= 9.0) {
      towerCraneGroup = new THREE.Group();
      towerCraneGroup.name = 'ConstructionTowerCrane';
      towerCraneGroup.userData = { isConstructionEffect: true };
      towerCraneGroup.position.set(halfW + 1.55, 0, -(halfL + 1.15));

      const craneYellowMat = new THREE.MeshStandardMaterial({ color: 0xeab308, roughness: 0.45, metalness: 0.35 });
      const craneDarkMat = new THREE.MeshStandardMaterial({ color: 0x1e293b, roughness: 0.65, metalness: 0.45 });
      const counterweightMat = new THREE.MeshStandardMaterial({ color: 0x94a3b8, roughness: 0.9, metalness: 0.0 });
      const cabGlassMat = new THREE.MeshStandardMaterial({ color: 0x93c5fd, roughness: 0.15, metalness: 0.25 });

      const mastH = Math.max(15.5, totalHeight + 6.5);
      // Heavy concrete crane base pad
      const basePad = new THREE.Mesh(new THREE.BoxGeometry(2.4, 0.5, 2.4), counterweightMat);
      basePad.position.y = 0.25;
      towerCraneGroup.add(basePad);

      // Vertical lattice mast (4 corner chords + horizontal bracing rungs)
      const chordGeo = new THREE.BoxGeometry(0.14, mastH, 0.14);
      for (const cx of [-0.48, 0.48]) {
        for (const cz of [-0.48, 0.48]) {
          const chord = new THREE.Mesh(chordGeo, craneYellowMat);
          chord.position.set(cx, mastH * 0.5, cz);
          chord.castShadow = true;
          towerCraneGroup.add(chord);
        }
      }
      const rungCount = Math.floor(mastH / 1.6);
      const rungGeoX = new THREE.BoxGeometry(1.05, 0.09, 0.09);
      const rungGeoZ = new THREE.BoxGeometry(0.09, 0.09, 1.05);
      for (let ri = 1; ri <= rungCount; ri++) {
        const ry = ri * 1.55;
        for (const sz of [-0.48, 0.48]) {
          const rx = new THREE.Mesh(rungGeoX, craneYellowMat);
          rx.position.set(0, ry, sz);
          towerCraneGroup.add(rx);
        }
        for (const sx of [-0.48, 0.48]) {
          const rz = new THREE.Mesh(rungGeoZ, craneYellowMat);
          rz.position.set(sx, ry, 0);
          towerCraneGroup.add(rz);
        }
      }

      // Rotating top slewing jib assembly
      craneJibPivot = new THREE.Group();
      craneJibPivot.name = 'TowerCraneJibPivot';
      craneJibPivot.position.set(0, mastH, 0);

      // Operator cabin
      const cab = new THREE.Mesh(new THREE.BoxGeometry(1.35, 1.55, 1.25), cabGlassMat);
      cab.position.set(0.4, -0.55, 0.95);
      craneJibPivot.add(cab);

      // Top apex cathead tower
      const apex = new THREE.Mesh(new THREE.ConeGeometry(0.75, 2.8, 4), craneYellowMat);
      apex.position.set(0, 1.4, 0);
      apex.rotation.y = Math.PI * 0.25;
      craneJibPivot.add(apex);

      // Main horizontal jib boom extending over building footprint (+X)
      const jibLen = Math.max(13.5, Math.max(width, length) * 1.12);
      const mainJib = new THREE.Mesh(new THREE.BoxGeometry(jibLen, 0.85, 0.78), craneYellowMat);
      mainJib.position.set(jibLen * 0.5 - 0.6, 0.25, 0);
      mainJib.castShadow = true;
      craneJibPivot.add(mainJib);

      // Counter-jib (-X) + heavy concrete counterweights
      const counterJib = new THREE.Mesh(new THREE.BoxGeometry(5.2, 0.65, 0.82), craneYellowMat);
      counterJib.position.set(-2.9, 0.22, 0);
      craneJibPivot.add(counterJib);

      const cwBlock = new THREE.Mesh(new THREE.BoxGeometry(1.65, 1.25, 1.35), counterweightMat);
      cwBlock.position.set(-4.8, 0.45, 0);
      craneJibPivot.add(cwBlock);

      // Moving trolley + hoist cable + yellow hook + lifted steel I-beam load
      craneTrolleyGroup = new THREE.Group();
      craneTrolleyGroup.position.set(5.5, -0.22, 0);

      const trolleyBody = new THREE.Mesh(new THREE.BoxGeometry(0.95, 0.34, 0.92), craneDarkMat);
      craneTrolleyGroup.add(trolleyBody);

      craneCableMesh = new THREE.Mesh(new THREE.CylinderGeometry(0.035, 0.035, 1.0, 6), craneDarkMat);
      craneCableMesh.position.y = -2.0;
      craneTrolleyGroup.add(craneCableMesh);

      craneHookGroup = new THREE.Group();
      craneHookGroup.name = 'TowerCraneLiftingHook';
      craneHookGroup.position.y = -4.0;

      const hookBlock = new THREE.Mesh(new THREE.BoxGeometry(0.45, 0.52, 0.32), craneYellowMat);
      const liftedBeam = new THREE.Mesh(new THREE.BoxGeometry(3.2, 0.26, 0.34), craneDarkMat);
      liftedBeam.position.y = -0.58;
      craneHookGroup.add(hookBlock, liftedBeam);
      craneTrolleyGroup.add(craneHookGroup);

      craneJibPivot.add(craneTrolleyGroup);
      towerCraneGroup.add(craneJibPivot);
      sitePropsGroup.add(towerCraneGroup);
    }

    return {
      sitePropsGroup,
      safetyFenceGroup,
      scaffoldingRigGroup,
      foundationSlabMesh,
      towerCraneGroup,
      craneJibPivot,
      craneTrolleyGroup,
      craneCableMesh,
      craneHookGroup,
      workersGroup,
      workerEntries,
    };
  }

  private disposeTransientGroup(group: THREE.Group): void {
    const geometries = new Set<THREE.BufferGeometry>();
    const materials = new Set<THREE.Material>();
    group.traverse((obj) => {
      if ((obj as THREE.Mesh).isMesh) {
        const m = obj as THREE.Mesh;
        if (m.geometry) geometries.add(m.geometry);
        if (Array.isArray(m.material)) {
          m.material.forEach((mat) => materials.add(mat));
        } else if (m.material) {
          materials.add(m.material);
        }
      }
    });
    geometries.forEach((g) => g.dispose());
    materials.forEach((mat) => mat.dispose());
  }

  public static stepSpringBatchViaWasm(
    channels: ReadonlyArray<{ pos: number; vel: number; target: number; stiffness?: number; damping?: number }>,
    dtSec: number
  ): { pos: number[]; vel: number[]; activeCount: number } | null {
    const inst = WasmCoreBridge.getShared();
    if (!inst || typeof inst.exports.spring_kin_step_batch !== 'function' || channels.length === 0) {
      return null;
    }
    const ex = inst.exports;
    const count = Math.min(1024, channels.length);
    ex.spring_kin_reset_springs();
    const pView = inst.f32View(ex.spring_kin_pos_ptr(), count);
    const vView = inst.f32View(ex.spring_kin_vel_ptr(), count);
    const tView = inst.f32View(ex.spring_kin_target_ptr(), count);
    const kView = inst.f32View(ex.spring_kin_stiffness_ptr(), count);
    const dView = inst.f32View(ex.spring_kin_damping_ptr(), count);
    const aView = inst.u8View(ex.spring_kin_active_ptr(), count);
    for (let i = 0; i < count; i++) {
      const ch = channels[i];
      pView[i] = ch.pos;
      vView[i] = ch.vel;
      tView[i] = ch.target;
      kView[i] = ch.stiffness ?? 180.0;
      dView[i] = ch.damping ?? 22.0;
      aView[i] = 1;
    }
    const activeCount = ex.spring_kin_step_batch(count, dtSec);
    return {
      pos: Array.from(pView),
      vel: Array.from(vView),
      activeCount,
    };
  }
}

export const constructionAnimator = new ConstructionAnimator();
