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

export type VehicleCameraMode = 'chase' | 'hood';
export type VehicleGear = 'P' | 'R' | 'D';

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
  setLightingState(headlightsOn: boolean, braking: boolean): void;
  dispose(): void;
}

interface SharedVehicleAssets {
  glassMat: THREE.MeshStandardMaterial;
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
  const glassMat = new THREE.MeshStandardMaterial({
    color: 0x1e2c3a,
    roughness: 0.1,
    metalness: 0.35,
    envMap,
    envMapIntensity: 0.55,
  });
  matLib.registerExternalEnvMapMaterial(glassMat);

  const trimWheelMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    vertexColors: true,
    roughness: 0.92,
    metalness: 0.0,
    envMap: null,
    envMapIntensity: 0.0,
  });

  const rimMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    vertexColors: true,
    roughness: 0.38,
    metalness: 0.55,
    envMap,
    envMapIntensity: 0.45,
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
    clearcoat: 0.65,
    clearcoatRoughness: 0.14,
    envMap,
    envMapIntensity: 0.58,
  });
  MaterialLibrary.getInstance().registerExternalEnvMapMaterial(bodyMat);

  const lightsMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    vertexColors: true,
    roughness: 0.22,
    metalness: 0.0,
    emissive: new THREE.Color(0x000000),
    emissiveIntensity: 0.0,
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

  const trimWheelMesh = new THREE.Mesh(bundle.trimWheelGeo, shared.trimWheelMat);
  trimWheelMesh.castShadow = false;
  trimWheelMesh.receiveShadow = true;
  trimWheelMesh.userData.isNoCollision = true;
  trimWheelMesh.userData.isPlayerVehicle = true;

  const rimMesh = new THREE.Mesh(bundle.rimGeo, shared.rimMat);
  rimMesh.castShadow = false;
  rimMesh.receiveShadow = true;
  rimMesh.userData.isNoCollision = true;
  rimMesh.userData.isPlayerVehicle = true;

  const lightsMesh = new THREE.Mesh(bundle.lightsGeo, lightsMat);
  lightsMesh.castShadow = false;
  lightsMesh.receiveShadow = false;
  lightsMesh.userData.isNoCollision = true;
  lightsMesh.userData.isPlayerVehicle = true;

  const isScooter = isScooterArchetype(kind);
  const customClone = blenderAssetManager.buildCalibratedSceneClone('vehicles', kind);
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
      lightsMat.emissiveIntensity = 1.95;
    } else {
      lightsMat.emissive.setHex(0x000000);
      lightsMat.emissiveIntensity = 0.0;
    }
    brakeMat.emissiveIntensity = braking ? 2.6 : headlightsOn ? 0.55 : 0.0;
    beamMesh.visible = headlightsOn;
  };

  const dispose = (): void => {
    MaterialLibrary.getInstance().unregisterExternalEnvMapMaterial(bodyMat);
    bodyMat.dispose();
    lightsMat.dispose();
    brakeMat.dispose();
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
  checkTrafficBump?: (x: number, z: number) => THREE.Vector3 | null;
  sampleFloodDepth?: (x: number, z: number) => number;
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
 * Arcade-simulation GTA-style vehicle dynamics controller supporting hill axle pitch,
 * speed-sensitive Ackerman steering, braking/reverse, handbrake drift, and suspension lean.
 */
export class DrivableVehiclePhysics {
  public archetype: VehicleArchetype = 'mpv';
  public colorHex: number = VEHICLE_PAINT_PALETTE[0];
  public label: string = VEHICLE_DRIVE_SPECS.mpv.label;
  public position: THREE.Vector3 = new THREE.Vector3();
  public headingYaw: number = 0;
  public hillPitch: number = 0;
  public smoothedCameraPitch: number = 0;
  public suspensionPitch: number = 0;
  public suspensionRoll: number = 0;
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
    this.headingYaw = spec.headingYaw;
    this.hillPitch = spec.pitch ?? 0;
    this.smoothedCameraPitch = spec.pitch ?? 0;
    this.suspensionPitch = 0;
    this.suspensionRoll = 0;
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

  public step(
    dt: number,
    controls: VehicleStepControls,
    env: VehicleStepEnvironment
  ): void {
    const safeDt = Math.min(Math.max(dt, 0), 0.05);
    if (safeDt <= 0) return;

    const spec = this.getSpec();
    const bodySpec = ProceduralVehicleBuilder.getArchetype(this.archetype).spec;
    const prevSpeed = this.forwardSpeed;

    // 1. Smooth steering response
    this.steerInputSmoothed = THREE.MathUtils.damp(
      this.steerInputSmoothed,
      THREE.MathUtils.clamp(controls.steer, -1, 1),
      9.0,
      safeDt
    );

    // 2. Longitudinal acceleration, braking, reverse & handbrake
    this.isHandbraking = controls.handbrake;
    this.isBraking = false;

    if (controls.handbrake) {
      this.isBraking = true;
      const hbDecel = 17.5 * safeDt;
      if (this.forwardSpeed > 0) {
        this.forwardSpeed = Math.max(0, this.forwardSpeed - hbDecel);
      } else if (this.forwardSpeed < 0) {
        this.forwardSpeed = Math.min(0, this.forwardSpeed + hbDecel);
      }
      if (Math.abs(this.forwardSpeed) > 5.0 && Math.abs(this.steerInputSmoothed) > 0.15) {
        this.lateralSpeed = THREE.MathUtils.damp(
          this.lateralSpeed,
          -this.steerInputSmoothed * Math.min(3.5, Math.abs(this.forwardSpeed) * 0.2),
          7.0,
          safeDt
        );
      } else {
        this.lateralSpeed = THREE.MathUtils.damp(this.lateralSpeed, 0, 8.0, safeDt);
      }
    } else {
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

    // 3. Speed-sensitive Ackerman steering (reverses sign naturally when driving in reverse)
    const absSpeed = Math.abs(this.forwardSpeed);
    const speedRatio = THREE.MathUtils.clamp(absSpeed / 3.8, 0, 1);
    const highSpeedDamp = 1.0 - THREE.MathUtils.clamp((absSpeed - 14.0) / 36.0, 0, 0.42);
    const dirSign = this.forwardSpeed >= -0.05 ? 1 : -1;
    const hbTurnMult = controls.handbrake && absSpeed > 2.0 ? 1.45 : 1.0;
    const yawDelta =
      this.steerInputSmoothed *
      spec.turnRate *
      speedRatio *
      highSpeedDamp *
      hbTurnMult *
      dirSign *
      safeDt;
    this.headingYaw += yawDelta;

    // 4. World horizontal displacement with wall/water collision & slide recovery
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
      if (env.canMoveTo(fromX, fromZ, fromX + dx, fromZ + dz, halfW, halfL, this.headingYaw)) {
        this.position.x += dx;
        this.position.z += dz;
      } else if (
        Math.abs(dx) > 1e-5 &&
        env.canMoveTo(fromX, fromZ, fromX + dx, fromZ, halfW, halfL, this.headingYaw)
      ) {
        this.position.x += dx;
        this.forwardSpeed *= 0.55;
      } else if (
        Math.abs(dz) > 1e-5 &&
        env.canMoveTo(fromX, fromZ, fromX, fromZ + dz, halfW, halfL, this.headingYaw)
      ) {
        this.position.z += dz;
        this.forwardSpeed *= 0.55;
      } else {
        // Damped elastic building-wall rebound (prevents sticking/tunneling inside walls)
        const nudgeX = fromX - fwdX * 0.14;
        const nudgeZ = fromZ - fwdZ * 0.14;
        if (
          Math.abs(this.forwardSpeed) > 1.2 &&
          env.canMoveTo(fromX, fromZ, nudgeX, nudgeZ, halfW, halfL, this.headingYaw)
        ) {
          this.position.x = nudgeX;
          this.position.z = nudgeZ;
        }
        this.forwardSpeed = THREE.MathUtils.clamp(-this.forwardSpeed * 0.22, -2.5, 2.5);
        this.lateralSpeed *= 0.3;
      }
    }

    // 5. Soft elastic bump against AI traffic & parked cars (directional rebound & speed damping)
    if (env.checkTrafficBump) {
      const push = env.checkTrafficBump(this.position.x, this.position.z);
      if (push) {
        this.position.x += push.x;
        this.position.z += push.z;
        const impactDot = push.x * fwdX + push.z * fwdZ;
        if (
          (this.forwardSpeed > 0 && impactDot < -0.02) ||
          (this.forwardSpeed < 0 && impactDot > 0.02)
        ) {
          if (Math.abs(prevSpeed) > 4.0) {
            this.forwardSpeed = THREE.MathUtils.clamp(-prevSpeed * 0.18, -2.2, 2.2);
          } else {
            this.forwardSpeed *= 0.42;
          }
        }
      }
    }

    // 6. Front & rear axle ground sampling for realistic hill pitch alignment + critically-damped camera pitch
    this.currentFloodDepthM = env.sampleFloodDepth
      ? Math.max(0, env.sampleFloodDepth(this.position.x, this.position.z))
      : 0;
    if (this.currentFloodDepthM > 0.05) {
      const hydroDrag = Math.max(0.85, 1.0 - this.currentFloodDepthM * 1.4 * safeDt);
      this.forwardSpeed *= hydroDrag;
    }

    const halfWb = bodySpec.wheelbase * 0.5;
    const yFront = env.sampleGroundY(this.position.x + fwdX * halfWb, this.position.z + fwdZ * halfWb);
    const yRear = env.sampleGroundY(this.position.x - fwdX * halfWb, this.position.z - fwdZ * halfWb);
    this.position.y = (yFront + yRear) * 0.5 + 0.04;
    const rawHillPitch = THREE.MathUtils.clamp(
      Math.atan2(yFront - yRear, Math.max(0.5, bodySpec.wheelbase)),
      -0.42,
      0.42
    );
    this.hillPitch = THREE.MathUtils.damp(this.hillPitch, rawHillPitch, 8.5, safeDt);
    this.smoothedCameraPitch = THREE.MathUtils.damp(this.smoothedCameraPitch, this.hillPitch, 5.5, safeDt);

    // 7. Dynamic chassis squat/dive & cornering body roll (cars roll outward up to +/-0.065 rad; scooters lean inward up to +/-14 deg = 0.244 rad)
    const longAccel = (this.forwardSpeed - prevSpeed) / safeDt;
    const brakeBoost = controls.handbrake || this.isBraking ? 0.022 : 0;
    const targetSuspPitch = THREE.MathUtils.clamp(-longAccel * 0.0028 + brakeBoost, -0.032, 0.055);
    const speedFactor = THREE.MathUtils.clamp(this.forwardSpeed / 16.0, -1, 1);
    const targetSuspRoll = isScooterArchetype(this.archetype)
      ? this.steerInputSmoothed * speedFactor * 0.244
      : -this.steerInputSmoothed * speedFactor * 0.065;
    this.suspensionPitch = THREE.MathUtils.damp(this.suspensionPitch, targetSuspPitch, 10.0, safeDt);
    this.suspensionRoll = THREE.MathUtils.damp(this.suspensionRoll, targetSuspRoll, 10.0, safeDt);

    // 8. Gear readout
    if (Math.abs(this.forwardSpeed) < 0.25 && controls.throttle < 0.01 && controls.brakeReverse < 0.01) {
      this.gear = 'P';
    } else if (this.forwardSpeed < -0.15) {
      this.gear = 'R';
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

  public applyToVisual(visual: VehicleVisualHandle | null, headlightsOn: boolean): void {
    if (!visual) return;
    visual.root.position.copy(this.position);
    visual.root.rotation.order = 'YXZ';
    // Positive hillPitch (nose higher than tail) tilts local +Z upward via negative X rotation
    visual.root.rotation.set(-this.hillPitch, this.headingYaw, 0);
    visual.chassisPivot.rotation.set(this.suspensionPitch, 0, this.suspensionRoll);
    visual.setLightingState(headlightsOn, this.isBraking);
  }
}
