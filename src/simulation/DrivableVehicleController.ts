import * as THREE from 'three';
import {
  ProceduralVehicleBuilder,
  VEHICLE_PAINT_PALETTE,
  isScooterArchetype,
  type VehicleArchetype,
} from './ProceduralVehicleBuilder';
import { MaterialLibrary } from '../materials/MaterialLibrary';
import { blenderAssetManager } from '../assets/BlenderAssetManager';
import {
  applySelectiveVehiclePaintTint,
  getVehicleBodyTintProfile,
} from '../assets/VehiclePaintTintShader';
import {
  WasmCoreBridge,
  CollisionKernelAdapter,
  COLLISION_LAYER_BUILDING,
  type CollisionSweepResult,
  type WasmCoreInstance,
} from '../wasm/WasmCoreBridge';

export type VehicleCameraMode = 'chase' | 'hood';
export type VehicleGear = 'P' | 'R' | 'N' | 'D';

/**
 * Analytical critically-damped spring integrator (frame-rate independent, zero overshoot).
 * Used for chase camera follow, look-ahead, and suspension smoothing.
 */
export function smoothDampScalar(
  current: number,
  target: number,
  velocityRef: { value: number },
  smoothTime: number,
  dt: number,
  maxSpeed: number = Infinity
): number {
  const safeDt = Math.max(0, dt);
  if (safeDt <= 1e-6) return current;
  const st = Math.max(0.0001, smoothTime);
  const omega = 2.0 / st;
  const x = omega * safeDt;
  const exp = 1.0 / (1.0 + x + 0.48 * x * x + 0.235 * x * x * x);
  let change = current - target;
  const originalTarget = target;
  const maxChange = maxSpeed * st;
  change = THREE.MathUtils.clamp(change, -maxChange, maxChange);
  const clampedTarget = current - change;
  const temp = (velocityRef.value + omega * change) * safeDt;
  velocityRef.value = (velocityRef.value - omega * temp) * exp;
  let output = clampedTarget + (change + temp) * exp;
  if ((originalTarget - current > 0) === (output > originalTarget)) {
    output = originalTarget;
    velocityRef.value = (output - originalTarget) / safeDt;
  }
  return output;
}

export function smoothDampVec3(
  current: THREE.Vector3,
  target: THREE.Vector3,
  velocity: THREE.Vector3,
  smoothTime: number,
  dt: number,
  maxSpeed: number = Infinity
): THREE.Vector3 {
  const vx = { value: velocity.x };
  const vy = { value: velocity.y };
  const vz = { value: velocity.z };
  current.x = smoothDampScalar(current.x, target.x, vx, smoothTime, dt, maxSpeed);
  current.y = smoothDampScalar(current.y, target.y, vy, smoothTime, dt, maxSpeed);
  current.z = smoothDampScalar(current.z, target.z, vz, smoothTime, dt, maxSpeed);
  velocity.set(vx.value, vy.value, vz.value);
  return current;
}

export interface VehicleDriveSpec {
  label: string;
  maxForwardSpeed: number;
  boostSpeed: number;
  maxReverseSpeed: number;
  accel: number;
  brakeDecel: number;
  coastDrag: number;
  turnRate: number;
  chaseDist: number;
  chaseHeight: number;
  hoodEyeY: number;
  hoodEyeZ: number;
  noseOffsetZ: number;
}

export const VEHICLE_DRIVE_SPECS: Record<VehicleArchetype, VehicleDriveSpec> = {
  hatchback: {
    label: 'City Car',
    maxForwardSpeed: 24.0,
    boostSpeed: 30.0,
    maxReverseSpeed: 7.5,
    accel: 11.0,
    brakeDecel: 24.0,
    coastDrag: 3.2,
    turnRate: 2.35,
    chaseDist: 6.2,
    chaseHeight: 2.35,
    hoodEyeY: 1.28,
    hoodEyeZ: 0.35,
    noseOffsetZ: 1.78,
  },
  mpv: {
    label: 'MPV Keluarga',
    maxForwardSpeed: 22.0,
    boostSpeed: 28.0,
    maxReverseSpeed: 7.0,
    accel: 9.5,
    brakeDecel: 22.0,
    coastDrag: 3.0,
    turnRate: 2.05,
    chaseDist: 6.8,
    chaseHeight: 2.6,
    hoodEyeY: 1.42,
    hoodEyeZ: 0.45,
    noseOffsetZ: 2.18,
  },
  sedan: {
    label: 'Sedan Modern',
    maxForwardSpeed: 26.5,
    boostSpeed: 33.5,
    maxReverseSpeed: 8.0,
    accel: 12.2,
    brakeDecel: 25.0,
    coastDrag: 3.0,
    turnRate: 2.2,
    chaseDist: 6.7,
    chaseHeight: 2.3,
    hoodEyeY: 1.22,
    hoodEyeZ: 0.38,
    noseOffsetZ: 2.28,
  },
  shuttle: {
    label: 'Bus Kota Mini',
    maxForwardSpeed: 18.5,
    boostSpeed: 23.0,
    maxReverseSpeed: 5.8,
    accel: 7.2,
    brakeDecel: 18.5,
    coastDrag: 2.8,
    turnRate: 1.65,
    chaseDist: 8.8,
    chaseHeight: 3.35,
    hoodEyeY: 1.95,
    hoodEyeZ: 2.15,
    noseOffsetZ: 3.12,
  },
  compact_scooter: {
    label: 'Skuter Matic',
    maxForwardSpeed: 21.0,
    boostSpeed: 26.5,
    maxReverseSpeed: 3.2,
    accel: 13.5,
    brakeDecel: 24.0,
    coastDrag: 3.6,
    turnRate: 3.1,
    chaseDist: 4.2,
    chaseHeight: 1.95,
    hoodEyeY: 1.48,
    hoodEyeZ: 0.20,
    noseOffsetZ: 0.90,
  },
  maxi_scooter: {
    label: 'Skuter Maxi',
    maxForwardSpeed: 23.5,
    boostSpeed: 29.0,
    maxReverseSpeed: 3.5,
    accel: 14.2,
    brakeDecel: 25.0,
    coastDrag: 3.4,
    turnRate: 2.85,
    chaseDist: 4.5,
    chaseHeight: 2.05,
    hoodEyeY: 1.54,
    hoodEyeZ: 0.22,
    noseOffsetZ: 0.96,
  },
};

export function getVehicleArchetypeLabel(kind: VehicleArchetype): string {
  return VEHICLE_DRIVE_SPECS[kind]?.label ?? 'Kendaraan';
}

export interface EnterableVehicleCandidate {
  source: 'traffic' | 'parked';
  id: number;
  kind: VehicleArchetype;
  label: string;
  colorHex: number;
  position: THREE.Vector3;
  headingYaw: number;
  pitch: number;
  distance: number;
}

export interface VehicleVisualHandle {
  root: THREE.Group;
  chassisPivot: THREE.Group;
  bodyMat: THREE.MeshPhysicalMaterial;
  lightsMat: THREE.MeshStandardMaterial;
  brakeMat: THREE.MeshStandardMaterial;
  beamMesh: THREE.Mesh;
  updateDynamicParts?: (wheelSpinRad: number, frontSteerRad: number) => void;
  setLightingState(headlightsOn: boolean, braking: boolean): void;
  dispose(): void;
}

interface SharedVehicleAssets {
  glassMat: THREE.MeshPhysicalMaterial;
  trimWheelMat: THREE.MeshStandardMaterial;
  rimMat: THREE.MeshStandardMaterial;
  riderMat: THREE.MeshStandardMaterial;
  shadowMat: THREE.MeshBasicMaterial;
  beamGeo: THREE.BufferGeometry;
  beamMat: THREE.MeshBasicMaterial;
  brakeGeo: THREE.BoxGeometry;
}

let sharedAssets: SharedVehicleAssets | null = null;

function getSharedVehicleAssets(): SharedVehicleAssets {
  if (sharedAssets) return sharedAssets;
  const envMap = MaterialLibrary.getGlobalEnvMap();

  const matLib = MaterialLibrary.getInstance();
  // Reflective tinted automotive windshield & cabin glass (Gate 2 Hard-Surface PBR)
  const glassMat = new THREE.MeshPhysicalMaterial({
    color: 0x0e1824,
    roughness: 0.06,
    metalness: 0.10,
    clearcoat: 0.85,
    clearcoatRoughness: 0.08,
    envMap,
    envMapIntensity: 1.2,
  });
  matLib.registerExternalEnvMapMaterial(glassMat);

  const trimWheelMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    vertexColors: true,
    roughness: 0.90,
    metalness: 0.02,
    envMap: null,
    envMapIntensity: 0.0,
  });

  // Metallic 5-spoke alloy rims, brake rotors & chrome lamp bezels (Gate 2 Hard-Surface PBR)
  const rimMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    vertexColors: true,
    roughness: 0.25,
    metalness: 0.78,
    envMap,
    envMapIntensity: 1.15,
  });
  matLib.registerExternalEnvMapMaterial(rimMat);

  const shadowMat = new THREE.MeshBasicMaterial({
    map: ProceduralVehicleBuilder.getContactShadowTexture(),
    transparent: true,
    opacity: 0.44,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -2,
  });

  const beamGeo = ProceduralVehicleBuilder.buildHeadlightConeGeometry();
  const beamMat = new THREE.MeshBasicMaterial({
    color: 0xffeeb8,
    map: ProceduralVehicleBuilder.getHeadlightBeamTexture(),
    vertexColors: true,
    transparent: true,
    opacity: 0.22,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    side: THREE.DoubleSide,
    polygonOffset: true,
    polygonOffsetFactor: -3,
    polygonOffsetUnits: -3,
  });

  const brakeGeo = new THREE.BoxGeometry(0.28, 0.09, 0.04);

  const riderMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    vertexColors: true,
    roughness: 0.78,
    metalness: 0.05,
    envMap: null,
    envMapIntensity: 0.0,
  });

  sharedAssets = {
    glassMat,
    trimWheelMat,
    rimMat,
    riderMat,
    shadowMat,
    beamGeo,
    beamMat,
    brakeGeo,
  };
  return sharedAssets;
}

/**
 * Builds a single standalone 3D vehicle mesh group using ProceduralVehicleBuilder
 * so both player-driven vehicles and parked vehicles match AI traffic seamlessly.
 */
export function createStandaloneVehicleVisual(
  kind: VehicleArchetype,
  colorHex: number = VEHICLE_PAINT_PALETTE[0],
  options: { includeRider?: boolean } = {}
): VehicleVisualHandle {
  const includeRider = options.includeRider ?? true;
  const bundle = ProceduralVehicleBuilder.getArchetype(kind);
  const spec = bundle.spec;
  const shared = getSharedVehicleAssets();
  const envMap = MaterialLibrary.getGlobalEnvMap();

  const bodyMat = new THREE.MeshPhysicalMaterial({
    color: colorHex,
    roughness: 0.28,
    metalness: 0.18,
    clearcoat: 0.85,
    clearcoatRoughness: 0.12,
    envMap,
    envMapIntensity: 0.92,
  });
  MaterialLibrary.getInstance().registerExternalEnvMapMaterial(bodyMat);

  const lightsMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    vertexColors: true,
    roughness: 0.18,
    metalness: 0.05,
    emissive: new THREE.Color(0xfff4d6),
    emissiveIntensity: 0.32,
  });

  const brakeMat = new THREE.MeshStandardMaterial({
    color: 0x7f1d1d,
    roughness: 0.35,
    metalness: 0.0,
    emissive: new THREE.Color(0xef4444),
    emissiveIntensity: 0.0,
  });

  const root = new THREE.Group();
  root.name = `DrivableVehicle_${kind}`;
  root.userData.isNoCollision = true;
  root.userData.isPlayerVehicle = true;

  const shadowMesh = new THREE.Mesh(bundle.shadowGeo, shared.shadowMat);
  shadowMesh.name = 'VehicleShadow';
  shadowMesh.renderOrder = 2;
  shadowMesh.castShadow = false;
  shadowMesh.receiveShadow = false;
  shadowMesh.userData.isNoCollision = true;
  shadowMesh.userData.isPlayerVehicle = true;

  const beamMesh = new THREE.Mesh(shared.beamGeo, shared.beamMat);
  beamMesh.name = 'VehicleHeadlightBeam';
  beamMesh.scale.set(spec.width / 1.76, 1, spec.length / 4.48);
  beamMesh.visible = false;
  beamMesh.renderOrder = 3;
  beamMesh.castShadow = false;
  beamMesh.receiveShadow = false;
  beamMesh.userData.isNoCollision = true;
  beamMesh.userData.isPlayerVehicle = true;

  const chassisPivot = new THREE.Group();
  chassisPivot.name = 'VehicleChassisPivot';
  chassisPivot.userData.isNoCollision = true;
  chassisPivot.userData.isPlayerVehicle = true;

  const bodyMesh = new THREE.Mesh(bundle.bodyGeo, bodyMat);
  bodyMesh.castShadow = true;
  bodyMesh.receiveShadow = true;
  bodyMesh.userData.isNoCollision = true;
  bodyMesh.userData.isPlayerVehicle = true;

  const glassMesh = new THREE.Mesh(bundle.glassGeo, shared.glassMat);
  glassMesh.castShadow = false;
  glassMesh.receiveShadow = true;
  glassMesh.userData.isNoCollision = true;
  glassMesh.userData.isPlayerVehicle = true;

  const isScooter = isScooterArchetype(kind);
  const customClone = blenderAssetManager.buildCalibratedSceneClone('vehicles', kind);
  const useDynamicWheels = Boolean(!customClone && bundle.trimStaticOnlyGeo && bundle.rimStaticOnlyGeo && bundle.wheelMounts?.length);
  const trimWheelMesh = new THREE.Mesh(
    useDynamicWheels ? bundle.trimStaticOnlyGeo! : bundle.trimWheelGeo,
    shared.trimWheelMat
  );
  trimWheelMesh.castShadow = false;
  trimWheelMesh.receiveShadow = true;
  trimWheelMesh.userData.isNoCollision = true;
  trimWheelMesh.userData.isPlayerVehicle = true;

  const rimMesh = new THREE.Mesh(
    useDynamicWheels ? bundle.rimStaticOnlyGeo! : bundle.rimGeo,
    shared.rimMat
  );
  rimMesh.castShadow = false;
  rimMesh.receiveShadow = true;
  rimMesh.userData.isNoCollision = true;
  rimMesh.userData.isPlayerVehicle = true;

  const dynamicWheelDisposables: THREE.BufferGeometry[] = [];
  const dynamicWheelPivots: Array<{ steerPivot: THREE.Group; spinPivot: THREE.Group; isFront: boolean }> = [];
  if (useDynamicWheels && bundle.wheelMounts) {
    for (let wi = 0; wi < bundle.wheelMounts.length; wi++) {
      const wm = bundle.wheelMounts[wi];
      const wheelParts = ProceduralVehicleBuilder.buildDynamicWheelBundle(
        wm.radius,
        wm.width,
        wm.isRightSide,
        isScooter
      );
      dynamicWheelDisposables.push(wheelParts.tireGeo, wheelParts.rimGeo);

      const steerPivot = new THREE.Group();
      steerPivot.name = `WheelSteerPivot_${wi}`;
      steerPivot.position.set(wm.x, wm.y, wm.z);
      steerPivot.userData.isNoCollision = true;
      steerPivot.userData.isPlayerVehicle = true;

      const spinPivot = new THREE.Group();
      spinPivot.name = `WheelSpinPivot_${wi}`;
      spinPivot.userData.isNoCollision = true;
      spinPivot.userData.isPlayerVehicle = true;

      const tireM = new THREE.Mesh(wheelParts.tireGeo, shared.trimWheelMat);
      tireM.castShadow = true;
      tireM.receiveShadow = true;
      tireM.userData.isNoCollision = true;
      tireM.userData.isPlayerVehicle = true;

      const rimM = new THREE.Mesh(wheelParts.rimGeo, shared.rimMat);
      rimM.castShadow = false;
      rimM.receiveShadow = true;
      rimM.userData.isNoCollision = true;
      rimM.userData.isPlayerVehicle = true;

      spinPivot.add(tireM, rimM);
      steerPivot.add(spinPivot);
      chassisPivot.add(steerPivot);
      dynamicWheelPivots.push({ steerPivot, spinPivot, isFront: wm.isFront });
    }
  }

  const lightsMesh = new THREE.Mesh(bundle.lightsGeo, lightsMat);
  lightsMesh.castShadow = false;
  lightsMesh.receiveShadow = false;
  lightsMesh.userData.isNoCollision = true;
  lightsMesh.userData.isPlayerVehicle = true;

  const customLightMats: THREE.MeshStandardMaterial[] = [];
  const customClonedMats: THREE.Material[] = [];

  if (customClone) {
    const clonedMatMap = new Map<THREE.Material, THREE.Material>();
    const paintStrength = kind === 'shuttle' ? 0.50 : 0.90;
    customClone.traverse((obj) => {
      const m = obj as THREE.Mesh;
      if (!m.isMesh) return;
      m.castShadow = true;
      m.receiveShadow = true;
      m.userData.isNoCollision = true;
      m.userData.isPlayerVehicle = true;

      const cloneAndTune = (mat: THREE.Material): THREE.Material => {
        if (!mat) return mat;
        let isolated = clonedMatMap.get(mat);
        if (!isolated) {
          isolated = mat.clone();
          clonedMatMap.set(mat, isolated);
          customClonedMats.push(isolated);

          const name = `${m.name || ''} ${mat.name || ''}`;
          const std = isolated as THREE.MeshStandardMaterial;
          const isStdOrPhys = Boolean(
            std.isMeshStandardMaterial || (isolated as THREE.MeshPhysicalMaterial).isMeshPhysicalMaterial
          );
          if (isStdOrPhys) {
            if (/headlight|taillight|brake|lamp|light|emissive|led/i.test(name)) {
              customLightMats.push(std);
            } else {
              const bodyTintProfile =
                blenderAssetManager.getManifestEntry('vehicles', kind)?.bodyTintProfile ??
                getVehicleBodyTintProfile(kind);
              applySelectiveVehiclePaintTint(isolated, {
                mode: 'uniform',
                colorHex,
                strength: paintStrength,
                bodyTintProfile,
              });
            }
          }
        }
        return isolated;
      };

      if (Array.isArray(m.material)) {
        m.material = m.material.map(cloneAndTune);
      } else if (m.material) {
        m.material = cloneAndTune(m.material);
      }
    });
    chassisPivot.add(customClone);
    if (isScooter && includeRider && bundle.riderGeo) {
      const riderMesh = new THREE.Mesh(bundle.riderGeo, shared.riderMat);
      riderMesh.name = 'VehicleRider';
      riderMesh.castShadow = false;
      riderMesh.receiveShadow = true;
      riderMesh.userData.isNoCollision = true;
      riderMesh.userData.isPlayerVehicle = true;
      chassisPivot.add(riderMesh);
    }
  } else if (isScooter) {
    const centerBrake = new THREE.Mesh(shared.brakeGeo, brakeMat);
    centerBrake.scale.set(0.72, 0.78, 1);
    centerBrake.position.set(0, kind === 'maxi_scooter' ? 0.74 : 0.68, -spec.length * 0.43);
    centerBrake.userData.isNoCollision = true;
    centerBrake.userData.isPlayerVehicle = true;
    chassisPivot.add(
      bodyMesh,
      glassMesh,
      trimWheelMesh,
      rimMesh,
      lightsMesh,
      centerBrake
    );
    if (includeRider && bundle.riderGeo) {
      const riderMesh = new THREE.Mesh(bundle.riderGeo, shared.riderMat);
      riderMesh.name = 'VehicleRider';
      riderMesh.castShadow = false;
      riderMesh.receiveShadow = true;
      riderMesh.userData.isNoCollision = true;
      riderMesh.userData.isPlayerVehicle = true;
      chassisPivot.add(riderMesh);
    }
  } else {
    const tailY = spec.groundClearance + 0.44;
    const tailZ = -spec.length * 0.495;
    const tailX = spec.width * 0.34;
    const leftBrake = new THREE.Mesh(shared.brakeGeo, brakeMat);
    leftBrake.position.set(tailX, tailY, tailZ);
    leftBrake.userData.isNoCollision = true;
    leftBrake.userData.isPlayerVehicle = true;

    const rightBrake = new THREE.Mesh(shared.brakeGeo, brakeMat);
    rightBrake.position.set(-tailX, tailY, tailZ);
    rightBrake.userData.isNoCollision = true;
    rightBrake.userData.isPlayerVehicle = true;

    chassisPivot.add(
      bodyMesh,
      glassMesh,
      trimWheelMesh,
      rimMesh,
      lightsMesh,
      leftBrake,
      rightBrake
    );
  }
  root.add(shadowMesh, beamMesh, chassisPivot);

  const setLightingState = (headlightsOn: boolean, braking: boolean): void => {
    if (customClone) {
      for (const lm of customLightMats) {
        lm.emissive.setHex(headlightsOn ? 0xfff0c8 : braking ? 0xef4444 : 0x000000);
        lm.emissiveIntensity = headlightsOn ? 1.85 : braking ? 1.6 : 0.0;
      }
      beamMesh.visible = headlightsOn;
      return;
    }
    if (headlightsOn) {
      lightsMat.emissive.setHex(0xfff0c8);
      lightsMat.emissiveIntensity = 2.05;
    } else {
      lightsMat.emissive.setHex(0xfff4d6);
      lightsMat.emissiveIntensity = 0.28;
    }
    brakeMat.emissiveIntensity = braking ? 2.8 : headlightsOn ? 0.65 : 0.22;
    beamMesh.visible = headlightsOn;
  };

  const updateDynamicParts = (wheelSpinRad: number, steerRad: number): void => {
    for (let i = 0; i < dynamicWheelPivots.length; i++) {
      const wp = dynamicWheelPivots[i];
      wp.spinPivot.rotation.x = wheelSpinRad;
      if (wp.isFront) {
        wp.steerPivot.rotation.y = steerRad;
      }
    }
  };

  const dispose = (): void => {
    MaterialLibrary.getInstance().unregisterExternalEnvMapMaterial(bodyMat);
    bodyMat.dispose();
    lightsMat.dispose();
    brakeMat.dispose();
    for (const g of dynamicWheelDisposables) {
      g.dispose();
    }
    for (const cm of customClonedMats) {
      cm.dispose();
    }
    root.removeFromParent();
  };

  return {
    root,
    chassisPivot,
    bodyMat,
    lightsMat,
    brakeMat,
    beamMesh,
    setLightingState,
    updateDynamicParts,
    dispose,
  };
}

export interface DrivableVehicleMountSpec {
  kind: VehicleArchetype;
  colorHex: number;
  position: THREE.Vector3;
  headingYaw: number;
  pitch?: number;
}

export interface VehicleStepControls {
  throttle: number;
  brakeReverse: number;
  steer: number;
  boost: boolean;
  handbrake: boolean;
}

export interface VehicleBroadphaseBuildingBody {
  id?: string;
  position: { x: number; y: number; z: number };
  width?: number;
  length?: number;
  rotationY?: number;
  floorCount?: number;
  floorHeight?: number;
}

export interface VehicleBroadphaseSweepOut {
  clear: boolean;
  safeX: number;
  safeZ: number;
}

export interface VehicleStepEnvironment {
  sampleGroundY: (x: number, z: number) => number;
  canMoveTo: (
    fromX: number,
    fromZ: number,
    toX: number,
    toZ: number,
    halfWidth: number,
    halfLength: number,
    yaw: number
  ) => boolean;
  /**
   * Optional zero-alloc C++20/WASM SIMD128 CollisionKernel broadphase + swept CCD accelerator.
   * Falls back seamlessly to `canMoveTo` when omitted or empty.
   */
  collisionKernel?: CollisionKernelAdapter | null;
  collisionLayerMask?: number;
  checkTrafficBump?: (x: number, z: number) => THREE.Vector3 | null;
  sampleFloodDepth?: (x: number, z: number) => number;
  resolveParapetCollision?: (
    x: number,
    z: number,
    y: number,
    halfWidth: number
  ) => {
    collided: boolean;
    clampedX: number;
    clampedZ: number;
    normalX: number;
    normalZ: number;
    edgeId: string;
  } | null;
}

export interface SafeExitResult {
  x: number;
  y: number;
  z: number;
  sideUsed: 'right' | 'left' | 'rear' | 'center_fallback';
}

/**
 * Evaluates 3 safe exit candidates around a vehicle in Indonesian right-hand-drive order:
 *   1. Right side (driver door, +1.8m minimum lateral clearance)
 *   2. Left side (+1.8m minimum lateral clearance)
 *   3. Rear (-2.6m minimum longitudinal clearance)
 * Always clamps feet elevation to `sampleGroundY(x, z)` so the player never drops underground.
 */
export function computeSafeVehicleExitPoint(
  carPos: THREE.Vector3,
  carYaw: number,
  halfWidth: number,
  halfLength: number,
  isCandidateSafe: (x: number, z: number) => boolean,
  sampleGroundY: (x: number, z: number) => number
): SafeExitResult {
  const fwdX = Math.sin(carYaw);
  const fwdZ = Math.cos(carYaw);
  const leftX = Math.cos(carYaw);
  const leftZ = -Math.sin(carYaw);
  const rightX = -leftX;
  const rightZ = -leftZ;

  const sideDist = Math.max(1.8, halfWidth + 0.9);
  const rearDist = Math.max(2.6, halfLength + 0.9);

  const candidates: Array<{ x: number; z: number; sideUsed: 'right' | 'left' | 'rear' }> = [
    { x: carPos.x + rightX * sideDist, z: carPos.z + rightZ * sideDist, sideUsed: 'right' },
    { x: carPos.x + leftX * sideDist, z: carPos.z + leftZ * sideDist, sideUsed: 'left' },
    { x: carPos.x - fwdX * rearDist, z: carPos.z - fwdZ * rearDist, sideUsed: 'rear' },
  ];

  for (const c of candidates) {
    if (isCandidateSafe(c.x, c.z)) {
      const groundY = sampleGroundY(c.x, c.z);
      return { x: c.x, y: groundY, z: c.z, sideUsed: c.sideUsed };
    }
  }

  const fallbackGroundY = sampleGroundY(carPos.x, carPos.z);
  return { x: carPos.x, y: fallbackGroundY, z: carPos.z, sideUsed: 'center_fallback' };
}

/**
 * Arcade-simulation GTA-style vehicle dynamics controller (Arscity v11.0 Simcade):
 * - Fixed-timestep (1/60s) physics accumulator with clamped max substeps & render interpolation
 * - Swept CCD anti-tunneling collision against walls, bridges, and steep terrain
 * - Second-order spring-damper 4-wheel / scooter suspension (squat, nose-dive, roll, bump heave)
 * - Trauma-based camera micro-shake (trauma^2) on drift, impacts, splashes, and curb kicks
 */
export class DrivableVehiclePhysics {
  public static readonly FIXED_STEP_SEC = 1 / 60;
  public static readonly MAX_FIXED_SUBSTEPS = 6;
  public static readonly CCD_MAX_SWEEP_STEP_M = 0.28;

  public archetype: VehicleArchetype = 'mpv';
  public colorHex: number = VEHICLE_PAINT_PALETTE[0];
  public label: string = VEHICLE_DRIVE_SPECS.mpv.label;
  public position: THREE.Vector3 = new THREE.Vector3();
  public prevPosition: THREE.Vector3 = new THREE.Vector3();
  public headingYaw: number = 0;
  public prevHeadingYaw: number = 0;
  public hillPitch: number = 0;
  public smoothedCameraPitch: number = 0;

  // Second-order spring-damper suspension state
  public suspensionPitch: number = 0;
  public suspensionPitchVel: number = 0;
  public suspensionRoll: number = 0;
  public suspensionRollVel: number = 0;
  public suspensionHeave: number = 0;
  public suspensionHeaveVel: number = 0;
  private lastGroundY: number = 0;
  private hasLastGroundY: boolean = false;

  // Trauma-based micro-shake state (shake = trauma^2, decays cleanly to 0)
  public cameraTrauma: number = 0;
  public cameraShakeOffset: THREE.Vector3 = new THREE.Vector3();
  public cameraShakeRoll: number = 0;
  private cameraShakePhase: number = 0;
  public lastImpactStrength: number = 0;

  // Fixed-timestep accumulator & interpolation state
  private stepAccumulator: number = 0;
  public renderInterpolationAlpha: number = 1.0;
  public totalFixedStepsRun: number = 0;

  // Optional zero-alloc C++20/WASM SIMD128 CollisionKernel broadphase hook (seamless fallback when unset)
  private collisionKernel: CollisionKernelAdapter | null = null;
  public lastBroadphaseUsedWasm: boolean = false;
  public broadphaseSweepCalls: number = 0;
  private readonly _fullSweepOut: VehicleBroadphaseSweepOut = { clear: true, safeX: 0, safeZ: 0 };
  private readonly _slideXSweepOut: VehicleBroadphaseSweepOut = { clear: false, safeX: 0, safeZ: 0 };
  private readonly _slideZSweepOut: VehicleBroadphaseSweepOut = { clear: false, safeX: 0, safeZ: 0 };
  private readonly _wasmSweepScratch: CollisionSweepResult = {
    clear: true,
    toi: 1,
    safeX: 0,
    safeZ: 0,
    slideX: 0,
    slideZ: 0,
    normalX: 0,
    normalZ: 0,
    penetration: 0,
    hitBodyIdx: -1,
    hitUserId: -1,
  };

  public driftSlipAngle: number = 0;
  public driftIntensity: number = 0;
  public isDrifting: boolean = false;
  public visualSteerAngle: number = 0;
  public wheelSpinAngle: number = 0;
  public currentFloodDepthM: number = 0;
  public forwardSpeed: number = 0;
  public lateralSpeed: number = 0;
  public steerInputSmoothed: number = 0;
  public isBraking: boolean = false;
  public isHandbraking: boolean = false;
  public gear: VehicleGear = 'P';
  public cameraMode: VehicleCameraMode = 'chase';
  public chaseOrbitYawOffset: number = 0;
  public chaseOrbitPitch: number = 0.18;
  public freelookIdleTimer: number = 0;

  public mount(spec: DrivableVehicleMountSpec): void {
    this.archetype = spec.kind;
    this.colorHex = spec.colorHex;
    this.label = getVehicleArchetypeLabel(spec.kind);
    this.position.copy(spec.position);
    this.prevPosition.copy(spec.position);
    this.headingYaw = spec.headingYaw;
    this.prevHeadingYaw = spec.headingYaw;
    this.hillPitch = spec.pitch ?? 0;
    this.smoothedCameraPitch = spec.pitch ?? 0;
    this.suspensionPitch = 0;
    this.suspensionPitchVel = 0;
    this.suspensionRoll = 0;
    this.suspensionRollVel = 0;
    this.suspensionHeave = 0;
    this.suspensionHeaveVel = 0;
    this.lastGroundY = spec.position.y;
    this.hasLastGroundY = true;
    this.cameraTrauma = 0;
    this.cameraShakeOffset.set(0, 0, 0);
    this.cameraShakeRoll = 0;
    this.cameraShakePhase = 0;
    this.lastImpactStrength = 0;
    this.stepAccumulator = 0;
    this.renderInterpolationAlpha = 1.0;
    this.totalFixedStepsRun = 0;
    this.driftSlipAngle = 0;
    this.driftIntensity = 0;
    this.isDrifting = false;
    this.visualSteerAngle = 0;
    this.wheelSpinAngle = 0;
    this.currentFloodDepthM = 0;
    this.forwardSpeed = 0;
    this.lateralSpeed = 0;
    this.steerInputSmoothed = 0;
    this.isBraking = false;
    this.isHandbraking = false;
    this.gear = 'P';
    this.chaseOrbitYawOffset = 0;
    this.chaseOrbitPitch = 0.18;
    this.freelookIdleTimer = 0;
  }

  public getSpec(): VehicleDriveSpec {
    return VEHICLE_DRIVE_SPECS[this.archetype];
  }

  public getSpeedKmh(): number {
    return Math.round(Math.abs(this.forwardSpeed) * 3.6);
  }

  public addCameraTrauma(amount: number): void {
    if (!Number.isFinite(amount) || amount <= 0) return;
    this.cameraTrauma = Math.min(1.0, this.cameraTrauma + amount);
  }

  public getCameraShakeIntensity(): number {
    return this.cameraTrauma * this.cameraTrauma;
  }

  public addFreelookDelta(deltaYaw: number, deltaPitch: number): void {
    this.chaseOrbitYawOffset += deltaYaw;
    // Wrap yaw offset cleanly into [-PI, PI]
    while (this.chaseOrbitYawOffset > Math.PI) this.chaseOrbitYawOffset -= Math.PI * 2;
    while (this.chaseOrbitYawOffset < -Math.PI) this.chaseOrbitYawOffset += Math.PI * 2;
    if (this.cameraMode === 'hood') {
      this.chaseOrbitYawOffset = THREE.MathUtils.clamp(this.chaseOrbitYawOffset, -1.35, 1.35);
      this.chaseOrbitPitch = THREE.MathUtils.clamp(this.chaseOrbitPitch + deltaPitch, -0.45, 0.55);
    } else {
      this.chaseOrbitPitch = THREE.MathUtils.clamp(this.chaseOrbitPitch + deltaPitch, -0.15, 0.72);
    }
    this.freelookIdleTimer = 0;
  }

  /**
   * Attaches a pre-populated CollisionKernelAdapter (WASM SIMD128 or TS parity fallback)
   * for O(1) zero-alloc broadphase + swept OBB CCD acceleration.
   */
  public attachCollisionKernel(kernel: CollisionKernelAdapter | null): void {
    this.collisionKernel = kernel;
  }

  public getCollisionKernel(): CollisionKernelAdapter | null {
    return this.collisionKernel;
  }

  /**
   * Populates (or creates) an internal CollisionKernelAdapter with static building OBBs.
   * Uses WASM SIMD128 when initialized, with seamless 100%-parity TS fallback.
   */
  public syncStaticBuildingColliders(
    buildings: Iterable<VehicleBroadphaseBuildingBody>,
    marginM: number = 0.25,
    core?: WasmCoreInstance | null,
    cellSize: number = 16.0
  ): number {
    if (!this.collisionKernel) {
      this.collisionKernel = WasmCoreBridge.createCollisionKernel(core);
    } else if (core !== undefined) {
      this.collisionKernel.attachWasmCore(core);
    }
    this.collisionKernel.reset(cellSize);
    let idx = 1;
    let added = 0;
    for (const bld of buildings) {
      if (!bld?.position) continue;
      const hw = (bld.width ?? 10) * 0.5 + marginM;
      const hd = (bld.length ?? 10) * 0.5 + marginM;
      const totalH = Math.max(4.0, (bld.floorCount ?? 2) * (bld.floorHeight ?? 3.4) + 2.0);
      const minY = (bld.position.y ?? 0) - 2.0;
      const maxY = (bld.position.y ?? 0) + totalH;
      if (
        this.collisionKernel.addObb(
          idx++,
          COLLISION_LAYER_BUILDING,
          bld.position.x,
          bld.position.z,
          hw,
          hd,
          bld.rotationY ?? 0,
          minY,
          maxY
        ) >= 0
      ) {
        added++;
      }
    }
    return added;
  }

  /**
   * Zero-alloc swept segment CCD check (accelerated by optional WASM CollisionKernel broadphase
   * with seamless fallback to `env.canMoveTo`) so high-speed vehicles (> 90 km/h) never tunnel thin walls.
   */
  private sweepCanMoveTo(
    fromX: number,
    fromZ: number,
    toX: number,
    toZ: number,
    halfW: number,
    halfL: number,
    yaw: number,
    env: VehicleStepEnvironment,
    out: VehicleBroadphaseSweepOut
  ): VehicleBroadphaseSweepOut {
    const activeKernel = env.collisionKernel !== undefined ? env.collisionKernel : this.collisionKernel;
    if (activeKernel && activeKernel.getBodyCount() > 0) {
      const layerMask = env.collisionLayerMask ?? COLLISION_LAYER_BUILDING;
      const vehMinY = this.position.y - 0.25;
      const vehMaxY = this.position.y + 2.2;
      const wRes = activeKernel.sweepObbSegment(
        fromX,
        fromZ,
        toX,
        toZ,
        halfW,
        halfL,
        yaw,
        vehMinY,
        vehMaxY,
        layerMask,
        -1,
        DrivableVehiclePhysics.CCD_MAX_SWEEP_STEP_M,
        this._wasmSweepScratch
      );
      this.broadphaseSweepCalls++;
      this.lastBroadphaseUsedWasm = activeKernel.isUsingWasm();

      if (!wRes.clear) {
        // Broadphase/CCD detected building impact: clamp endpoint to binary-refined safe contact point
        if (env.canMoveTo(fromX, fromZ, wRes.safeX, wRes.safeZ, halfW, halfL, yaw)) {
          out.clear = false;
          out.safeX = wRes.safeX;
          out.safeZ = wRes.safeZ;
          return out;
        }
        out.clear = false;
        out.safeX = fromX;
        out.safeZ = fromZ;
        return out;
      }

      // Broadphase clear of buildings -> still verify water/world bounds via env.canMoveTo
      if (env.canMoveTo(fromX, fromZ, toX, toZ, halfW, halfL, yaw)) {
        out.clear = true;
        out.safeX = toX;
        out.safeZ = toZ;
        return out;
      }
    }

    const segDx = toX - fromX;
    const segDz = toZ - fromZ;
    const dist = Math.hypot(segDx, segDz);
    const steps = Math.max(1, Math.min(20, Math.ceil(dist / DrivableVehiclePhysics.CCD_MAX_SWEEP_STEP_M)));
    let safeX = fromX;
    let safeZ = fromZ;
    for (let s = 1; s <= steps; s++) {
      const t = s / steps;
      const nx = fromX + segDx * t;
      const nz = fromZ + segDz * t;
      if (!env.canMoveTo(safeX, safeZ, nx, nz, halfW, halfL, yaw)) {
        out.clear = false;
        out.safeX = safeX;
        out.safeZ = safeZ;
        return out;
      }
      safeX = nx;
      safeZ = nz;
    }
    out.clear = true;
    out.safeX = toX;
    out.safeZ = toZ;
    return out;
  }

  public step(
    dt: number,
    controls: VehicleStepControls,
    env: VehicleStepEnvironment
  ): void {
    const safeDt = Math.min(Math.max(dt, 0), 0.10);
    if (safeDt <= 0) return;

    const fixedDt = DrivableVehiclePhysics.FIXED_STEP_SEC;
    this.stepAccumulator += safeDt;

    let substeps = 0;
    while (this.stepAccumulator >= fixedDt - 1e-6 && substeps < DrivableVehiclePhysics.MAX_FIXED_SUBSTEPS) {
      this.prevPosition.copy(this.position);
      this.prevHeadingYaw = this.headingYaw;
      this.stepFixedSubstep(fixedDt, controls, env);
      this.stepAccumulator = Math.max(0, this.stepAccumulator - fixedDt);
      this.totalFixedStepsRun++;
      substeps++;
    }
    if (substeps >= DrivableVehiclePhysics.MAX_FIXED_SUBSTEPS) {
      this.stepAccumulator = Math.min(this.stepAccumulator, fixedDt * 0.99);
    }
    this.renderInterpolationAlpha =
      this.totalFixedStepsRun > 0
        ? THREE.MathUtils.clamp(this.stepAccumulator / fixedDt, 0, 1)
        : 1.0;

    // Update trauma-based micro-shake smoothly on render delta time (decays cleanly to 0 during cruising)
    this.updateCameraShake(safeDt);
  }

  private updateCameraShake(dt: number): void {
    // Smooth exponential decay with crisp zero cutoff so trauma decays cleanly to 0 during cruising
    this.cameraTrauma *= Math.exp(-3.6 * dt);
    if (this.cameraTrauma <= 0.008) {
      this.cameraTrauma = 0;
      this.cameraShakeOffset.set(0, 0, 0);
      this.cameraShakeRoll = 0;
      return;
    }
    const shake = this.cameraTrauma * this.cameraTrauma;
    this.cameraShakePhase += dt * 34.0;
    const t = this.cameraShakePhase;
    const maxOffsetXY = 0.14;
    const maxRollRad = 0.028;
    this.cameraShakeOffset.set(
      Math.sin(t * 1.73 + 0.4) * maxOffsetXY * shake,
      Math.sin(t * 2.31 + 1.1) * (maxOffsetXY * 0.72) * shake,
      Math.cos(t * 1.37) * (maxOffsetXY * 0.35) * shake
    );
    this.cameraShakeRoll = Math.sin(t * 1.19 + 0.7) * maxRollRad * shake;
  }

  private stepFixedSubstep(
    safeDt: number,
    controls: VehicleStepControls,
    env: VehicleStepEnvironment
  ): void {
    const spec = this.getSpec();
    const bodySpec = ProceduralVehicleBuilder.getArchetype(this.archetype).spec;
    const prevSpeed = this.forwardSpeed;
    this.lastImpactStrength = 0;

    // 1. Smooth steering response
    this.steerInputSmoothed = THREE.MathUtils.damp(
      this.steerInputSmoothed,
      THREE.MathUtils.clamp(controls.steer, -1, 1),
      9.0,
      safeDt
    );

    // 2. Longitudinal acceleration, braking, reverse & progressive handbrake drift (> 18 km/h = 5.0 m/s)
    const isScooter = isScooterArchetype(this.archetype);
    const maxDriftSlipRad = THREE.MathUtils.degToRad(isScooter ? 18 : 28);
    const speedKmhBefore = Math.abs(this.forwardSpeed) * 3.6;
    const isActiveDriftInput =
      controls.handbrake &&
      this.forwardSpeed > 5.0 && // > 18 km/h forward
      Math.abs(this.steerInputSmoothed) > 0.12;

    this.isHandbraking = controls.handbrake;
    this.isBraking = false;

    if (controls.handbrake) {
      this.isBraking = true;
      if (isActiveDriftInput) {
        // Progressive rear-grip reduction drift: maintain controllable drift momentum when holding throttle
        const driftDrag = controls.throttle > 0.01 ? 2.4 : 6.8;
        this.forwardSpeed = Math.max(0, this.forwardSpeed - driftDrag * safeDt);
        const speedDriftScale = THREE.MathUtils.clamp((speedKmhBefore - 14.0) / 26.0, 0.45, 1.0);
        const targetSlip = this.steerInputSmoothed * maxDriftSlipRad * speedDriftScale;
        this.driftSlipAngle = THREE.MathUtils.damp(this.driftSlipAngle, targetSlip, 5.8, safeDt);
        // Outward rear tail slide along local left axis (-X is right when turning left +steer)
        const targetLateral =
          -Math.sin(this.driftSlipAngle) * Math.min(isScooter ? 5.2 : 8.4, Math.abs(this.forwardSpeed) * 0.44);
        this.lateralSpeed = THREE.MathUtils.damp(this.lateralSpeed, targetLateral, 5.2, safeDt);
      } else {
        const hbDecel = 17.5 * safeDt;
        if (this.forwardSpeed > 0) {
          this.forwardSpeed = Math.max(0, this.forwardSpeed - hbDecel);
        } else if (this.forwardSpeed < 0) {
          this.forwardSpeed = Math.min(0, this.forwardSpeed + hbDecel);
        }
        this.driftSlipAngle = THREE.MathUtils.damp(this.driftSlipAngle, 0, 7.5, safeDt);
        this.lateralSpeed = THREE.MathUtils.damp(this.lateralSpeed, 0, 8.0, safeDt);
      }
    } else {
      this.driftSlipAngle = THREE.MathUtils.damp(this.driftSlipAngle, 0, 7.5, safeDt);
      this.lateralSpeed = THREE.MathUtils.damp(this.lateralSpeed, 0, 8.5, safeDt);
      if (controls.throttle > 0.01) {
        if (this.forwardSpeed < -0.5) {
          this.isBraking = true;
          this.forwardSpeed = Math.min(0, this.forwardSpeed + spec.brakeDecel * safeDt);
        } else {
          const topSpd = controls.boost ? spec.boostSpeed : spec.maxForwardSpeed;
          const targetSpd = topSpd * THREE.MathUtils.clamp(controls.throttle, 0, 1);
          this.forwardSpeed = Math.min(targetSpd, this.forwardSpeed + spec.accel * safeDt);
        }
      } else if (controls.brakeReverse > 0.01) {
        this.isBraking = true;
        if (this.forwardSpeed > 0.6) {
          this.forwardSpeed = Math.max(0, this.forwardSpeed - spec.brakeDecel * safeDt);
        } else {
          const targetRev = -spec.maxReverseSpeed * THREE.MathUtils.clamp(controls.brakeReverse, 0, 1);
          this.forwardSpeed = Math.max(targetRev, this.forwardSpeed - spec.accel * 0.65 * safeDt);
        }
      } else {
        const drag = spec.coastDrag * safeDt;
        if (Math.abs(this.forwardSpeed) <= drag || Math.abs(this.forwardSpeed) < 0.08) {
          this.forwardSpeed = 0;
        } else {
          this.forwardSpeed -= Math.sign(this.forwardSpeed) * drag;
        }
      }
    }

    this.driftIntensity = THREE.MathUtils.clamp(Math.abs(this.driftSlipAngle) / Math.max(0.05, maxDriftSlipRad), 0, 1);
    this.isDrifting = this.driftIntensity > 0.14 && this.forwardSpeed > 3.5;

    // Sustained drift induces gentle tactile tire-scrubbing trauma tremor
    if (this.isDrifting) {
      const driftFloor = 0.20 + this.driftIntensity * 0.18;
      if (this.cameraTrauma < driftFloor) {
        this.cameraTrauma = Math.min(driftFloor, this.cameraTrauma + 4.4 * safeDt);
      }
    }

    // 3. Speed-sensitive Ackerman steering (reverses sign naturally when driving in reverse)
    const absSpeed = Math.abs(this.forwardSpeed);
    const speedRatio = THREE.MathUtils.clamp(absSpeed / 3.8, 0, 1);
    const highSpeedDamp = 1.0 - THREE.MathUtils.clamp((absSpeed - 14.0) / 36.0, 0, 0.42);
    const dirSign = this.forwardSpeed >= -0.05 ? 1 : -1;
    const hbTurnMult = isActiveDriftInput ? 1.55 : controls.handbrake && absSpeed > 2.0 ? 1.4 : 1.0;
    const yawDelta =
      this.steerInputSmoothed *
      spec.turnRate *
      speedRatio *
      highSpeedDamp *
      hbTurnMult *
      dirSign *
      safeDt;
    this.headingYaw += yawDelta;

    // Front wheel / handlebar steering angle with visual counter-steer during oversteer drift
    const maxSteerVisual = isScooter ? 0.44 : 0.40;
    const targetVisualSteer = this.isDrifting
      ? THREE.MathUtils.clamp(
          this.steerInputSmoothed * maxSteerVisual * 0.45 - this.driftSlipAngle * 1.15,
          -maxSteerVisual,
          maxSteerVisual
        )
      : this.steerInputSmoothed * maxSteerVisual;
    this.visualSteerAngle = THREE.MathUtils.damp(this.visualSteerAngle, targetVisualSteer, 12.0, safeDt);
    this.wheelSpinAngle = (this.wheelSpinAngle + (this.forwardSpeed * safeDt) / Math.max(0.18, bodySpec.tireRadius)) % (Math.PI * 200);

    // 4. Swept CCD horizontal displacement with wall/water anti-tunneling & slide recovery
    const fwdX = Math.sin(this.headingYaw);
    const fwdZ = Math.cos(this.headingYaw);
    const leftX = Math.cos(this.headingYaw);
    const leftZ = -Math.sin(this.headingYaw);

    const dx = (fwdX * this.forwardSpeed + leftX * this.lateralSpeed) * safeDt;
    const dz = (fwdZ * this.forwardSpeed + leftZ * this.lateralSpeed) * safeDt;
    const halfW = bodySpec.width * 0.5;
    const halfL = bodySpec.length * 0.5;

    if (Math.abs(dx) > 1e-5 || Math.abs(dz) > 1e-5) {
      const fromX = this.position.x;
      const fromZ = this.position.z;
      const fullSweep = this.sweepCanMoveTo(
        fromX,
        fromZ,
        fromX + dx,
        fromZ + dz,
        halfW,
        halfL,
        this.headingYaw,
        env,
        this._fullSweepOut
      );
      if (fullSweep.clear) {
        this.position.x = fullSweep.safeX;
        this.position.z = fullSweep.safeZ;
      } else {
        // Move up to safe contact point first, then try axis-aligned slide
        this.position.x = fullSweep.safeX;
        this.position.z = fullSweep.safeZ;
        const remDx = (fromX + dx) - this.position.x;
        const remDz = (fromZ + dz) - this.position.z;
        const slideX = this._slideXSweepOut;
        if (Math.abs(remDx) > 1e-4) {
          this.sweepCanMoveTo(
            this.position.x,
            this.position.z,
            this.position.x + remDx,
            this.position.z,
            halfW,
            halfL,
            this.headingYaw,
            env,
            slideX
          );
        } else {
          slideX.clear = false;
          slideX.safeX = this.position.x;
          slideX.safeZ = this.position.z;
        }
        const slideZ = this._slideZSweepOut;
        if (Math.abs(remDz) > 1e-4) {
          this.sweepCanMoveTo(
            this.position.x,
            this.position.z,
            this.position.x,
            this.position.z + remDz,
            halfW,
            halfL,
            this.headingYaw,
            env,
            slideZ
          );
        } else {
          slideZ.clear = false;
          slideZ.safeX = this.position.x;
          slideZ.safeZ = this.position.z;
        }

        if (slideX.clear) {
          this.position.x = slideX.safeX;
          this.forwardSpeed *= 0.55;
          if (Math.abs(prevSpeed) > 5.0) {
            this.addCameraTrauma(THREE.MathUtils.clamp(Math.abs(prevSpeed) / 36.0, 0.14, 0.36));
          }
        } else if (slideZ.clear) {
          this.position.z = slideZ.safeZ;
          this.forwardSpeed *= 0.55;
          if (Math.abs(prevSpeed) > 5.0) {
            this.addCameraTrauma(THREE.MathUtils.clamp(Math.abs(prevSpeed) / 36.0, 0.14, 0.36));
          }
        } else {
          // Damped elastic building-wall rebound (prevents sticking/tunneling inside walls)
          const nudgeX = this.position.x - fwdX * 0.14;
          const nudgeZ = this.position.z - fwdZ * 0.14;
          if (
            Math.abs(this.forwardSpeed) > 1.2 &&
            env.canMoveTo(this.position.x, this.position.z, nudgeX, nudgeZ, halfW, halfL, this.headingYaw)
          ) {
            this.position.x = nudgeX;
            this.position.z = nudgeZ;
          }
          const impactNorm = THREE.MathUtils.clamp(Math.abs(prevSpeed) / 22.0, 0.18, 1.0);
          if (Math.abs(prevSpeed) > 2.2) {
            this.lastImpactStrength = impactNorm;
            this.addCameraTrauma(0.24 + impactNorm * 0.44);
            this.suspensionPitchVel += impactNorm * 1.45;
            this.suspensionHeaveVel -= impactNorm * 0.45;
          }
          this.forwardSpeed = THREE.MathUtils.clamp(-this.forwardSpeed * 0.22, -2.5, 2.5);
          this.lateralSpeed *= 0.3;
        }
      }
    }

    // 4b. Elastic Solid Concrete Parapet Collision on Elevated Flyovers & Ramps
    if (env.resolveParapetCollision) {
      const pHit = env.resolveParapetCollision(this.position.x, this.position.z, this.position.y, halfW);
      if (pHit && pHit.collided) {
        this.position.x = pHit.clampedX;
        this.position.z = pHit.clampedZ;
        const nx = pHit.normalX;
        const nz = pHit.normalZ;
        const vx = fwdX * this.forwardSpeed + leftX * this.lateralSpeed;
        const vz = fwdZ * this.forwardSpeed + leftZ * this.lateralSpeed;
        const vOut = vx * (-nx) + vz * (-nz);
        if (vOut > 0) {
          const vTangX = vx + vOut * nx;
          const vTangZ = vz + vOut * nz;
          const vNewX = vTangX * 0.88 + nx * (vOut * 0.38);
          const vNewZ = vTangZ * 0.88 + nz * (vOut * 0.38);

          const tangLen = Math.hypot(vTangX, vTangZ);
          if (tangLen > 0.25) {
            const signFwd = this.forwardSpeed >= -0.2 ? 1 : -1;
            const targetYaw = Math.atan2((vTangX / tangLen) * signFwd, (vTangZ / tangLen) * signFwd);
            let dYaw = targetYaw - this.headingYaw;
            while (dYaw > Math.PI) dYaw -= Math.PI * 2;
            while (dYaw < -Math.PI) dYaw += Math.PI * 2;
            this.headingYaw += THREE.MathUtils.clamp(dYaw * 0.35, -0.15, 0.15);
          }

          const newFwdX = Math.sin(this.headingYaw);
          const newFwdZ = Math.cos(this.headingYaw);
          const newLeftX = Math.cos(this.headingYaw);
          const newLeftZ = -Math.sin(this.headingYaw);
          this.forwardSpeed = vNewX * newFwdX + vNewZ * newFwdZ;
          this.lateralSpeed = vNewX * newLeftX + vNewZ * newLeftZ;

          this.addCameraTrauma(THREE.MathUtils.clamp(vOut / 18.0, 0.16, 0.42));
          const latImpactSide = Math.sign(nx * leftX + nz * leftZ) || 1;
          this.suspensionRollVel += latImpactSide * THREE.MathUtils.clamp(vOut * 0.32, 0.4, 2.4);
        }
      }
    }

    // 5. Soft elastic bump against AI traffic & parked cars (directional rebound, trauma & suspension kick)
    if (env.checkTrafficBump) {
      const push = env.checkTrafficBump(this.position.x, this.position.z);
      if (push) {
        const pushedX = this.position.x + push.x;
        const pushedZ = this.position.z + push.z;
        if (env.canMoveTo(this.position.x, this.position.z, pushedX, pushedZ, halfW, halfL, this.headingYaw)) {
          this.position.x = pushedX;
          this.position.z = pushedZ;
        }
        const impactDot = push.x * fwdX + push.z * fwdZ;
        if (
          (this.forwardSpeed > 0 && impactDot < -0.02) ||
          (this.forwardSpeed < 0 && impactDot > 0.02)
        ) {
          const bumpStrength = THREE.MathUtils.clamp(Math.abs(prevSpeed) / 20.0, 0.2, 0.9);
          this.lastImpactStrength = Math.max(this.lastImpactStrength, bumpStrength);
          this.addCameraTrauma(0.22 + bumpStrength * 0.36);
          this.suspensionPitchVel += bumpStrength * 1.1;
          if (Math.abs(prevSpeed) > 4.0) {
            this.forwardSpeed = THREE.MathUtils.clamp(-prevSpeed * 0.18, -2.2, 2.2);
          } else {
            this.forwardSpeed *= 0.42;
          }
        }
      }
    }

    // 6. Front & rear axle ground sampling for realistic hill pitch alignment + flood hydroplaning + curb kick
    const prevFlood = this.currentFloodDepthM;
    this.currentFloodDepthM = env.sampleFloodDepth
      ? Math.max(0, env.sampleFloodDepth(this.position.x, this.position.z))
      : 0;
    if (this.currentFloodDepthM > 0.035) {
      // Realistic shallow-water hydroplaning drag + subtle steering pull + splash trauma kick
      const depthNorm = THREE.MathUtils.clamp((this.currentFloodDepthM - 0.035) / 0.38, 0, 1);
      const hydroDrag = Math.max(0.76, 1.0 - (0.9 + depthNorm * 2.4) * safeDt);
      this.forwardSpeed *= hydroDrag;
      if (Math.abs(this.forwardSpeed) > 3.5) {
        const splashFloor = 0.18 + depthNorm * 0.22;
        if (prevFlood <= 0.035) {
          // Entry splash hit
          this.addCameraTrauma(0.26 + depthNorm * 0.18);
          this.suspensionHeaveVel += 0.35 + depthNorm * 0.35;
        } else if (this.cameraTrauma < splashFloor) {
          this.cameraTrauma = Math.min(splashFloor, this.cameraTrauma + 3.6 * safeDt);
        }
      }
      if (Math.abs(this.forwardSpeed) > 6.5 && depthNorm > 0.15) {
        this.driftSlipAngle = THREE.MathUtils.damp(
          this.driftSlipAngle,
          this.steerInputSmoothed * depthNorm * 0.16,
          4.5,
          safeDt
        );
      }
    }

    const halfWb = bodySpec.wheelbase * 0.5;
    const yFront = env.sampleGroundY(this.position.x + fwdX * halfWb, this.position.z + fwdZ * halfWb);
    const yRear = env.sampleGroundY(this.position.x - fwdX * halfWb, this.position.z - fwdZ * halfWb);
    const nextGroundY = (yFront + yRear) * 0.5;
    // Detect sudden curb / elevation bump steps for vertical suspension kick & subtle trauma
    const prevGroundY = this.hasLastGroundY ? this.lastGroundY : nextGroundY;
    const rawStepY = nextGroundY - prevGroundY;
    const expectedSlopeStepY = Math.sin(this.hillPitch) * (this.forwardSpeed * safeDt);
    const bumpDeltaY = rawStepY - expectedSlopeStepY;
    if (Math.abs(bumpDeltaY) > 0.03 && Math.abs(this.forwardSpeed) > 1.2) {
      // Wheel axle rises instantaneously by bumpDeltaY -> chassis inertia compresses suspension springs
      this.suspensionHeave = THREE.MathUtils.clamp(
        this.suspensionHeave - bumpDeltaY * 0.52,
        -0.14,
        0.12
      );
      const kick = THREE.MathUtils.clamp(bumpDeltaY * 4.8, -2.2, 2.2);
      this.suspensionHeaveVel -= kick;
      this.suspensionPitchVel += THREE.MathUtils.clamp(bumpDeltaY * 1.8, -0.8, 0.8);
      if (Math.abs(bumpDeltaY) > 0.06) {
        this.addCameraTrauma(THREE.MathUtils.clamp(Math.abs(bumpDeltaY) * 2.2, 0.14, 0.34));
      }
    }
    this.lastGroundY = nextGroundY;
    this.hasLastGroundY = true;

    // Vehicle tire meshes are ground-calibrated to min.y === 0.000m -> zero float offset
    this.position.y = nextGroundY;
    const rawHillPitch = THREE.MathUtils.clamp(
      Math.atan2(yFront - yRear, Math.max(0.5, bodySpec.wheelbase)),
      -0.42,
      0.42
    );
    this.hillPitch = THREE.MathUtils.damp(this.hillPitch, rawHillPitch, 8.5, safeDt);
    this.smoothedCameraPitch = THREE.MathUtils.damp(this.smoothedCameraPitch, this.hillPitch, 5.5, safeDt);

    // 7. Second-order spring-damper 4-wheel / scooter body dynamics (squat, nose-dive, roll, heave)
    // Semantic convention: positive suspensionRoll = lean LEFT (+X), negative = lean RIGHT (-X).
    const longAccel = (this.forwardSpeed - prevSpeed) / safeDt;
    const brakeBoost = controls.handbrake || this.isBraking ? 0.026 : 0;
    const targetSuspPitch = THREE.MathUtils.clamp(-longAccel * 0.0030 + brakeBoost, -0.042, 0.068);
    const speedMagFactor = THREE.MathUtils.clamp(Math.abs(this.forwardSpeed) / 15.5, 0, 1);
    const driftRollBoost = this.isDrifting ? (isScooter ? 1.12 : 1.42) : 1.0;
    const targetSuspRoll = isScooter
      ? this.steerInputSmoothed * speedMagFactor * 0.255 * driftRollBoost
      : -this.steerInputSmoothed * speedMagFactor * 0.078 * driftRollBoost;

    // Semi-implicit Euler spring-damper ODE (stable at fixed 1/60s step)
    const kPitch = isScooter ? 95.0 : 78.0;
    const cPitch = isScooter ? 16.5 : 14.2;
    this.suspensionPitchVel += ((targetSuspPitch - this.suspensionPitch) * kPitch - this.suspensionPitchVel * cPitch) * safeDt;
    this.suspensionPitch = THREE.MathUtils.clamp(this.suspensionPitch + this.suspensionPitchVel * safeDt, -0.065, 0.095);

    const kRoll = isScooter ? 88.0 : 72.0;
    const cRoll = isScooter ? 15.5 : 13.5;
    this.suspensionRollVel += ((targetSuspRoll - this.suspensionRoll) * kRoll - this.suspensionRollVel * cRoll) * safeDt;
    this.suspensionRoll = THREE.MathUtils.clamp(this.suspensionRoll + this.suspensionRollVel * safeDt, -0.32, 0.32);

    const kHeave = 64.0;
    const cHeave = 11.8;
    this.suspensionHeaveVel += ((0 - this.suspensionHeave) * kHeave - this.suspensionHeaveVel * cHeave) * safeDt;
    this.suspensionHeave = THREE.MathUtils.clamp(this.suspensionHeave + this.suspensionHeaveVel * safeDt, -0.14, 0.12);

    // 8. Gear readout (P / R / N / D)
    if (Math.abs(this.forwardSpeed) < 0.12 && controls.throttle < 0.01 && controls.brakeReverse < 0.01) {
      this.gear = 'P';
    } else if (this.forwardSpeed < -0.15) {
      this.gear = 'R';
    } else if (
      Math.abs(this.forwardSpeed) < 0.45 &&
      controls.throttle < 0.01 &&
      controls.brakeReverse < 0.01 &&
      !controls.handbrake
    ) {
      this.gear = 'N';
    } else {
      this.gear = 'D';
    }

    // 9. Gently re-center chase freelook behind car when actively driving
    if (absSpeed > 1.8) {
      this.freelookIdleTimer += safeDt;
      if (this.freelookIdleTimer > 1.6 && this.cameraMode === 'chase') {
        this.chaseOrbitYawOffset = THREE.MathUtils.damp(this.chaseOrbitYawOffset, 0, 3.2, safeDt);
        this.chaseOrbitPitch = THREE.MathUtils.damp(this.chaseOrbitPitch, 0.18, 2.8, safeDt);
      }
    }
  }

  /**
   * Computes the frame-interpolated render pose (position & yaw) from the fixed-timestep
   * physics accumulator so both vehicle mesh and chase/cockpit cameras move in lockstep at any refresh rate.
   */
  public getInterpolatedPose(outPosition: THREE.Vector3): { position: THREE.Vector3; headingYaw: number } {
    if (this.totalFixedStepsRun > 0) {
      const a = this.renderInterpolationAlpha;
      outPosition.lerpVectors(this.prevPosition, this.position, a);
      let dYaw = this.headingYaw - this.prevHeadingYaw;
      while (dYaw > Math.PI) dYaw -= Math.PI * 2;
      while (dYaw < -Math.PI) dYaw += Math.PI * 2;
      return { position: outPosition, headingYaw: this.prevHeadingYaw + dYaw * a };
    }
    outPosition.copy(this.position);
    return { position: outPosition, headingYaw: this.headingYaw };
  }

  public applyToVisual(visual: VehicleVisualHandle | null, headlightsOn: boolean): void {
    if (!visual) return;
    const { headingYaw: renderYaw } = this.getInterpolatedPose(visual.root.position);
    visual.root.rotation.order = 'YXZ';
    visual.root.rotation.set(-this.hillPitch, renderYaw, 0);
    // Right-handed Three.js (+Z forward, +Y up, +X left):
    // - Positive hillPitch (nose up) tilts +Z upward via negative X rotation.
    // - Positive suspensionRoll (lean LEFT toward +X) tilts top (+Y) toward +X via NEGATIVE Z rotation!
    // - Positive driftSlipAngle (left oversteer) yaws nose extra LEFT (+Y) while tail swings RIGHT (-X).
    visual.chassisPivot.position.y = this.suspensionHeave;
    visual.chassisPivot.rotation.order = 'YXZ';
    visual.chassisPivot.rotation.set(this.suspensionPitch, this.driftSlipAngle, -this.suspensionRoll);
    visual.updateDynamicParts?.(this.wheelSpinAngle, this.visualSteerAngle);
    visual.setLightingState(headlightsOn, this.isBraking);
  }
}

/**
 * Pooled GPU-Instanced dark rubber asphalt skidmarks emitted during handbrake drift.
 */
export class SkidmarkPool {
  public readonly mesh: THREE.InstancedMesh;
  private readonly geometry: THREE.PlaneGeometry;
  private readonly material: THREE.MeshBasicMaterial;
  private readonly capacity: number;
  private cursor: number = 0;
  private activeCount: number = 0;
  private emitAccum: number = 0;
  private readonly _mat = new THREE.Matrix4();
  private readonly _pos = new THREE.Vector3();
  private readonly _quat = new THREE.Quaternion();
  private readonly _euler = new THREE.Euler(0, 0, 0, 'YXZ');
  private readonly _scale = new THREE.Vector3(1, 1, 1);

  constructor(scene: THREE.Scene, capacity: number = 320) {
    this.capacity = capacity;
    this.geometry = new THREE.PlaneGeometry(0.24, 0.72);
    this.geometry.rotateX(-Math.PI / 2);
    this.material = new THREE.MeshBasicMaterial({
      color: 0x111419,
      transparent: true,
      opacity: 0.72,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -3,
      polygonOffsetUnits: -3,
    });
    this.mesh = new THREE.InstancedMesh(this.geometry, this.material, capacity);
    this.mesh.name = 'SkidmarkPool';
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 2;
    this.mesh.count = 0;
    this.mesh.userData.isNoCollision = true;
    scene.add(this.mesh);
  }

  public emitForVehicle(
    physics: DrivableVehiclePhysics,
    sampleGroundY: (x: number, z: number) => number,
    dt: number
  ): void {
    if (!physics.isDrifting) {
      this.emitAccum = 0;
      return;
    }
    this.emitAccum += dt;
    const step = 0.032;
    if (this.emitAccum < step) return;
    this.emitAccum = 0;

    const spec = ProceduralVehicleBuilder.getArchetype(physics.archetype).spec;
    const isScooter = isScooterArchetype(physics.archetype);
    const totalYaw = physics.headingYaw + physics.driftSlipAngle;
    const fwdX = Math.sin(totalYaw);
    const fwdZ = Math.cos(totalYaw);
    const leftX = Math.cos(totalYaw);
    const leftZ = -Math.sin(totalYaw);
    const rearOffset = spec.wheelbase * 0.5;
    const trackOffsets = isScooter ? [0] : [-spec.width * 0.40, spec.width * 0.40];
    const widthScale = isScooter ? 0.55 : 1.0;

    for (const latOff of trackOffsets) {
      const wx = physics.position.x - fwdX * rearOffset + leftX * latOff;
      const wz = physics.position.z - fwdZ * rearOffset + leftZ * latOff;
      const wy = sampleGroundY(wx, wz) + 0.026;
      this._pos.set(wx, wy, wz);
      this._euler.set(-physics.hillPitch, physics.headingYaw, 0, 'YXZ');
      this._quat.setFromEuler(this._euler);
      this._scale.set(widthScale, 1, 0.85 + physics.driftIntensity * 0.55);
      this._mat.compose(this._pos, this._quat, this._scale);
      this.mesh.setMatrixAt(this.cursor, this._mat);
      this.cursor = (this.cursor + 1) % this.capacity;
      if (this.activeCount < this.capacity) this.activeCount++;
    }
    this.mesh.count = this.activeCount;
    this.mesh.instanceMatrix.needsUpdate = true;
  }

  public getActiveCount(): number {
    return this.activeCount;
  }

  public clear(): void {
    this.cursor = 0;
    this.activeCount = 0;
    this.emitAccum = 0;
    this.mesh.count = 0;
    this.mesh.instanceMatrix.needsUpdate = true;
  }

  public dispose(): void {
    this.mesh.removeFromParent();
    this.geometry.dispose();
    this.material.dispose();
  }
}

/**
 * Pooled GPU-Instanced soft translucent tire smoke plumes emitted behind drifting rear tires.
 */
export class TireSmokePool {
  public readonly mesh: THREE.Points;
  private readonly geometry: THREE.BufferGeometry;
  private readonly material: THREE.PointsMaterial;
  private readonly smokeTexture: THREE.CanvasTexture | null;
  private readonly posArray: Float32Array;
  private readonly colorArray: Float32Array;
  private readonly particles: Array<{
    active: boolean;
    age: number;
    life: number;
    pos: THREE.Vector3;
    vel: THREE.Vector3;
    rot: number;
  }>;
  private cursor: number = 0;
  private emitAccum: number = 0;
  private visibleCount: number = 0;

  private static createSoftPuffTexture(): THREE.CanvasTexture | null {
    if (typeof document === 'undefined') return null;
    const size = 128;
    const canvas = document.createElement('canvas');
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;
    ctx.clearRect(0, 0, size, size);
    const drawLobe = (cx: number, cy: number, r: number, alpha: number) => {
      const grad = ctx.createRadialGradient(cx, cy, r * 0.05, cx, cy, r);
      grad.addColorStop(0.0, `rgba(250, 252, 255, ${alpha})`);
      grad.addColorStop(0.42, `rgba(232, 238, 245, ${alpha * 0.56})`);
      grad.addColorStop(0.76, `rgba(210, 218, 228, ${alpha * 0.16})`);
      grad.addColorStop(1.0, 'rgba(210, 218, 228, 0)');
      ctx.fillStyle = grad;
      ctx.beginPath();
      ctx.arc(cx, cy, r, 0, Math.PI * 2);
      ctx.fill();
    };
    drawLobe(64, 64, 54, 0.78);
    drawLobe(48, 56, 36, 0.45);
    drawLobe(80, 68, 34, 0.42);
    drawLobe(60, 44, 30, 0.36);
    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.needsUpdate = true;
    return tex;
  }

  constructor(scene: THREE.Scene, capacity: number = 140) {
    this.posArray = new Float32Array(capacity * 3);
    this.colorArray = new Float32Array(capacity * 3);
    this.geometry = new THREE.BufferGeometry();
    this.geometry.setAttribute('position', new THREE.BufferAttribute(this.posArray, 3));
    this.geometry.setAttribute('color', new THREE.BufferAttribute(this.colorArray, 3));
    this.geometry.setDrawRange(0, 0);
    this.smokeTexture = TireSmokePool.createSoftPuffTexture();
    // Points bypass GTAOPass's MeshNormalMaterial override so transparent smoke never casts dark AO boxes
    this.material = new THREE.PointsMaterial({
      size: 1.55,
      sizeAttenuation: true,
      ...(this.smokeTexture ? { map: this.smokeTexture } : {}),
      vertexColors: true,
      transparent: true,
      opacity: 0.48,
      depthWrite: false,
    });
    this.mesh = new THREE.Points(this.geometry, this.material);
    this.mesh.name = 'TireSmokePool';
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 3;
    this.mesh.userData.isNoCollision = true;
    scene.add(this.mesh);
    this.particles = Array.from({ length: capacity }, () => ({
      active: false,
      age: 0,
      life: 0.65,
      pos: new THREE.Vector3(),
      vel: new THREE.Vector3(),
      rot: 0,
    }));
  }

  public update(physics: DrivableVehiclePhysics, dt: number): void {
    const safeDt = Math.min(Math.max(dt, 0), 0.08);
    if (physics.isDrifting) {
      this.emitAccum += safeDt;
      const step = 0.025;
      while (this.emitAccum >= step) {
        this.emitAccum -= step;
        const spec = ProceduralVehicleBuilder.getArchetype(physics.archetype).spec;
        const isScooter = isScooterArchetype(physics.archetype);
        const totalYaw = physics.headingYaw + physics.driftSlipAngle;
        const fwdX = Math.sin(totalYaw);
        const fwdZ = Math.cos(totalYaw);
        const leftX = Math.cos(totalYaw);
        const leftZ = -Math.sin(totalYaw);
        const rearOffset = spec.wheelbase * 0.5;
        const tracks = isScooter ? [0] : [-spec.width * 0.40, spec.width * 0.40];
        for (const latOff of tracks) {
          const p = this.particles[this.cursor];
          this.cursor = (this.cursor + 1) % this.particles.length;
          p.active = true;
          p.age = 0;
          p.life = 0.55 + (this.cursor % 5) * 0.07;
          p.rot = (this.cursor * 1.17) % (Math.PI * 2);
          p.pos.set(
            physics.position.x - fwdX * rearOffset + leftX * latOff,
            physics.position.y + 0.22,
            physics.position.z - fwdZ * rearOffset + leftZ * latOff
          );
          const jitter = ((this.cursor % 7) - 3) * 0.28;
          p.vel.set(
            -fwdX * 1.6 + leftX * jitter,
            0.85 + physics.driftIntensity * 0.65,
            -fwdZ * 1.6 + leftZ * jitter
          );
        }
      }
    }

    let count = 0;
    for (let i = 0; i < this.particles.length; i++) {
      const p = this.particles[i];
      if (!p.active) continue;
      p.age += safeDt;
      if (p.age >= p.life) {
        p.active = false;
        continue;
      }
      p.pos.addScaledVector(p.vel, safeDt);
      p.vel.multiplyScalar(Math.max(0.5, 1.0 - safeDt * 2.2));
      const t = p.age / p.life;
      const shade = THREE.MathUtils.lerp(0.96, 0.72, t);
      const base = count * 3;
      this.posArray[base] = p.pos.x;
      this.posArray[base + 1] = p.pos.y;
      this.posArray[base + 2] = p.pos.z;
      this.colorArray[base] = shade;
      this.colorArray[base + 1] = shade;
      this.colorArray[base + 2] = Math.min(1.0, shade + 0.03);
      count++;
    }
    this.visibleCount = count;
    this.geometry.setDrawRange(0, count);
    if (count > 0) {
      (this.geometry.attributes.position as THREE.BufferAttribute).needsUpdate = true;
      (this.geometry.attributes.color as THREE.BufferAttribute).needsUpdate = true;
    }
  }

  public getActiveCount(): number {
    return this.visibleCount;
  }

  public clear(): void {
    for (let i = 0; i < this.particles.length; i++) {
      this.particles[i].active = false;
    }
    this.visibleCount = 0;
    this.emitAccum = 0;
    this.geometry.setDrawRange(0, 0);
  }

  public dispose(): void {
    this.mesh.removeFromParent();
    this.geometry.dispose();
    this.material.dispose();
    this.smokeTexture?.dispose();
  }
}
