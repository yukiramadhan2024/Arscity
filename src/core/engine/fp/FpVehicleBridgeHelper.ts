import * as THREE from 'three';
import { proceduralAudio } from '../../../audio/ProceduralAudio';
import { useUIStore } from '../../../ui/state/useUIStore';
import { WasmCoreBridge } from '../../../wasm/WasmCoreBridge';
import type { VehicleArchetype } from '../../../simulation/ProceduralVehicleBuilder';
import {
  ProceduralVehicleBuilder,
  VEHICLE_PAINT_PALETTE,
  isScooterArchetype,
} from '../../../simulation/ProceduralVehicleBuilder';
import {
  computeSafeVehicleExitPoint,
  createStandaloneVehicleVisual,
  SkidmarkPool,
  TireSmokePool,
  smoothDampVec3,
  type VehicleCameraMode,
} from '../../../simulation/DrivableVehicleController';
import { filterNearbyRayTargetsImpl } from './FpCollisionHelper';
import type { FirstPersonController } from '../FirstPersonController';

// Zero-alloc per-frame scratch vectors for chase camera, 3rd-person camera, & vehicle obstacle sync
const _tpIdealOutScratch = new THREE.Vector3();
const _initCarPosScratch = new THREE.Vector3();
const _initFwdScratch = new THREE.Vector3();
const _vehicleColliderSyncMeta = new WeakMap<
  FirstPersonController,
  { buildingCount: number; checksum: number }
>();

function syncVehicleBuildingBroadphase(fp: FirstPersonController): void {
  const internal = fp as any;
  const buildingManager = internal.buildingManager;
  if (!buildingManager?.buildings || buildingManager.buildings.size === 0) return;

  const count = buildingManager.buildings.size;
  let checksum = count * 17;
  for (const b of buildingManager.buildings.values()) {
    checksum =
      (checksum +
        Math.round((b.position?.x ?? 0) * 10) * 7 +
        Math.round((b.position?.z ?? 0) * 10) * 13 +
        Math.round((b.width ?? 10) * 10) * 3) |
      0;
  }

  const prev = _vehicleColliderSyncMeta.get(fp);
  if (prev && prev.buildingCount === count && prev.checksum === checksum && fp.activeVehiclePhysics.getCollisionKernel()) {
    return;
  }

  const core = internal.resolveWasmCore?.() ?? null;
  fp.activeVehiclePhysics.syncStaticBuildingColliders(buildingManager.buildings.values(), 0.25, core);
  _vehicleColliderSyncMeta.set(fp, { buildingCount: count, checksum });
}

const _PROBE_OFFSETS: ReadonlyArray<readonly [number, number]> = [
  [0, 0],
  [0.30, 0],
  [-0.30, 0],
  [0, 0.24],
  [0, -0.18],
];

export function resolveAttachedSceneImpl(fp: FirstPersonController): THREE.Scene | null {
  const internal = fp as any;
  if (fp.engine?.scene) return fp.engine.scene;
  const bmScene = (internal.buildingManager as any)?.scene;
  if (bmScene) return bmScene as THREE.Scene;
  const terrainParent = (internal.terrain as any)?.mesh?.parent;
  if (terrainParent && (terrainParent as THREE.Scene).isScene) return terrainParent as THREE.Scene;
  return null;
}

export function startCitizenFollowImpl(
  fp: FirstPersonController,
  tripKey: string,
  perspective: 'third_person' | 'first_person' = 'third_person',
  returnMode: 'orbit' | 'first_person' = 'orbit'
): boolean {
  const internal = fp as any;
  const tripMgr = fp.engine?.citizenTripManager;
  if (!tripMgr) return false;
  const pose = tripMgr.getLiveAgentPose(tripKey);
  if (!pose) return false;
  fp.citizenFollowTripKey = tripKey;
  fp.citizenFollowPerspective = perspective;
  fp.citizenFollowReturnMode = returnMode;
  internal.citizenFollowCamInit = false;
  if (fp.playerAvatar) fp.playerAvatar.setVisible(false);
  fp.releasePointerLock();
  useUIStore.getState().setFacadeRenovationBuildingId(null);
  updateCitizenFollowCameraImpl(fp, 0.016);
  fp.emitState();
  return true;
}

export function stopCitizenFollowImpl(fp: FirstPersonController): 'orbit' | 'first_person' {
  const internal = fp as any;
  const ret = fp.citizenFollowReturnMode;
  fp.citizenFollowTripKey = null;
  internal.citizenFollowCamInit = false;
  if (ret === 'first_person' && fp.perspectiveMode === 'third_person' && fp.playerAvatar) {
    fp.playerAvatar.setVisible(true);
  }
  fp.emitState();
  return ret;
}

export function toggleCitizenFollowPerspectiveImpl(
  fp: FirstPersonController
): 'third_person' | 'first_person' {
  const internal = fp as any;
  fp.citizenFollowPerspective =
    fp.citizenFollowPerspective === 'third_person' ? 'first_person' : 'third_person';
  internal.citizenFollowCamInit = false;
  const trip = fp.citizenFollowTripKey
    ? fp.engine?.citizenTripManager?.getTrip(fp.citizenFollowTripKey) ?? null
    : null;
  useUIStore.getState().setCitizenFollowState(trip, fp.citizenFollowPerspective);
  updateCitizenFollowCameraImpl(fp, 0.016);
  fp.emitState();
  return fp.citizenFollowPerspective;
}

export function updateCitizenFollowCameraImpl(fp: FirstPersonController, dt: number): void {
  const internal = fp as any;
  if (!fp.citizenFollowTripKey || !fp.engine?.citizenTripManager) return;
  const pose = fp.engine.citizenTripManager.getLiveAgentPose(fp.citizenFollowTripKey);
  if (!pose) {
    fp.engine.exitCitizenFollowMode();
    return;
  }

  const camera = internal.camera as THREE.PerspectiveCamera;
  const fwdX = Math.sin(pose.headingYaw);
  const fwdZ = Math.cos(pose.headingYaw);
  const rightX = Math.cos(pose.headingYaw);
  const rightZ = -Math.sin(pose.headingYaw);

  fp.yaw = pose.headingYaw;
  fp.position.set(pose.position.x, pose.position.y + 1.56, pose.position.z);
  if (fp.playerAvatar) fp.playerAvatar.setVisible(false);

  if (fp.citizenFollowPerspective === 'first_person') {
    const targetCam = internal._scratchCamOrigin.set(
      pose.position.x + fwdX * 0.24,
      pose.position.y + 1.56,
      pose.position.z + fwdZ * 0.24
    );
    if (!internal.citizenFollowCamInit) {
      internal.citizenFollowCamPos.copy(targetCam);
      internal.citizenFollowCamInit = true;
    } else {
      internal.citizenFollowCamPos.lerp(targetCam, Math.min(1, dt * 12.0));
    }
    camera.position.copy(internal.citizenFollowCamPos);
    internal._scratchLookTarget.set(
      pose.position.x + fwdX * 8.0,
      pose.position.y + 1.48,
      pose.position.z + fwdZ * 8.0
    );
    camera.lookAt(internal._scratchLookTarget);
  } else {
    const targetCam = internal._scratchCamOrigin.set(
      pose.position.x - fwdX * 3.6 + rightX * 0.65,
      pose.position.y + 2.25,
      pose.position.z - fwdZ * 3.6 + rightZ * 0.65
    );
    if (!internal.citizenFollowCamInit) {
      internal.citizenFollowCamPos.copy(targetCam);
      internal.citizenFollowCamInit = true;
    } else {
      internal.citizenFollowCamPos.lerp(targetCam, Math.min(1, dt * 7.5));
    }
    camera.position.copy(internal.citizenFollowCamPos);
    internal._scratchLookTarget.set(
      pose.position.x + fwdX * 2.2,
      pose.position.y + 1.32,
      pose.position.z + fwdZ * 2.2
    );
    camera.lookAt(internal._scratchLookTarget);
  }
  camera.updateMatrixWorld(true);
}

export function setDrivingModeImpl(fp: FirstPersonController, enabled: boolean): void {
  if (enabled) {
    if (fp.isDrivingMode) return;
    if (fp.enterNearestVehicle(12.0)) {
      return;
    }
    const feetY = fp.position.y - fp.eyeHeight;
    const groundY = sampleDriveGroundYImpl(fp, fp.position.x, fp.position.z, feetY);
    _initCarPosScratch.set(fp.position.x, Math.max(-0.1, groundY) + 0.04, fp.position.z);
    fp.enterVehicle(
      {
        kind: 'mpv',
        colorHex: VEHICLE_PAINT_PALETTE[0],
        position: _initCarPosScratch,
        headingYaw: fp.yaw,
        pitch: 0,
      },
      Boolean(fp.engine?.ambientTrafficSystem)
    );
  } else {
    fp.exitVehicle(true);
  }
}

export function enterNearestVehicleImpl(fp: FirstPersonController, maxRadiusM: number = 6.5): boolean {
  const internal = fp as any;
  const traffic = fp.engine?.ambientTrafficSystem;
  if (!traffic) return false;
  const camera = internal.camera as THREE.PerspectiveCamera;
  if (typeof camera.getWorldDirection === 'function') {
    camera.getWorldDirection(internal._scratchAimDir);
  } else {
    internal._scratchAimDir.set(Math.sin(fp.yaw), 0, Math.cos(fp.yaw));
  }
  const candidate = traffic.findNearestEnterableVehicle(fp.position, maxRadiusM, internal._scratchAimDir);
  if (!candidate) return false;
  const hijacked = traffic.hijackVehicle(candidate.source, candidate.id);
  if (!hijacked) return false;
  return fp.enterVehicle(hijacked, true);
}

export function enterVehicleImpl(
  fp: FirstPersonController,
  spec: {
    kind: VehicleArchetype;
    colorHex: number;
    position: THREE.Vector3;
    headingYaw: number;
    pitch?: number;
  },
  fromWorldTraffic: boolean = true
): boolean {
  const internal = fp as any;
  const camera = internal.camera as THREE.PerspectiveCamera;
  if (fp.isSeated) fp.standUp();
  fp.cancelGrabFurniture();
  fp.clearGhostPreview();
  fp.clearLaserMeasure();
  fp.nearbySeat = null;
  fp.nearbyVehicle = null;
  fp.insideBuildingId = null;
  fp.insideBuildingName = null;

  if (fp.activeVehicleVisual) {
    fp.activeVehicleVisual.dispose();
    fp.activeVehicleVisual = null;
  }

  fp.activeVehiclePhysics.mount(spec);
  fp.activeVehiclePhysics.cameraMode = fp.vehicleCameraMode;

  const visual = createStandaloneVehicleVisual(spec.kind, spec.colorHex);
  const scene = resolveAttachedSceneImpl(fp);
  if (scene) {
    scene.add(visual.root);
  }
  fp.activeVehicleVisual = visual;

  fp.isDrivingMode = true;
  internal.hasActiveRealWorldVehicle = fromWorldTraffic;
  internal.manualHeadlightOverride = null;
  fp.eyeHeight = 1.42;
  fp.yaw = spec.headingYaw;
  fp.pitch = 0;
  fp.currentVelocityX = 0;
  fp.currentVelocityZ = 0;
  internal.velocityY = 0;
  fp.position.set(spec.position.x, spec.position.y + 1.42, spec.position.z);
  internal.smoothedCameraY = fp.position.y;

  const driveSpec = fp.activeVehiclePhysics.getSpec();
  const fwdX = Math.sin(spec.headingYaw);
  const fwdZ = Math.cos(spec.headingYaw);
  internal.drivingCameraPos.set(
    spec.position.x - fwdX * driveSpec.chaseDist,
    spec.position.y + driveSpec.chaseHeight,
    spec.position.z - fwdZ * driveSpec.chaseDist
  );
  const initGroundUnderCam = sampleDriveGroundYImpl(
    fp,
    internal.drivingCameraPos.x,
    internal.drivingCameraPos.z,
    spec.position.y
  );
  if (internal.drivingCameraPos.y < initGroundUnderCam + 0.85) {
    internal.drivingCameraPos.y = initGroundUnderCam + 0.85;
  }
  resolveChaseCameraObstructionImpl(fp, spec.position, internal.drivingCameraPos);
  internal.drivingCameraVel.set(0, 0, 0);
  internal.chaseLookAheadOffset.set(0, 0, 0);
  if (camera && !internal.hasCapturedDrivingFov) {
    internal.baselineDrivingFov = camera.fov;
    internal.hasCapturedDrivingFov = true;
  }

  internal.lastVehicleObstacleSyncPos.copy(spec.position);
  const bodySpec = ProceduralVehicleBuilder.getArchetype(spec.kind).spec;
  _initFwdScratch.set(fwdX, 0, fwdZ);
  fp.engine?.ambientTrafficSystem?.setPlayerVehicleObstacle({
    position: spec.position,
    forward: _initFwdScratch,
    speed: 0,
    halfLength: bodySpec.length * 0.5,
    halfWidth: bodySpec.width * 0.5,
  });

  ensureVehicleHeadlightImpl(fp);
  fp.updateVehicleHeadlight();
  fp.activeVehiclePhysics.applyToVisual(fp.activeVehicleVisual, fp.isVehicleHeadlightOn);

  try {
    proceduralAudio.playCarDoor(true);
    proceduralAudio.playVehicleIgnition(isScooterArchetype(spec.kind));
  } catch {}

  fp.emitState();
  return true;
}

export function exitVehicleImpl(fp: FirstPersonController, parkInWorld: boolean = true): void {
  const internal = fp as any;
  const camera = internal.camera as THREE.PerspectiveCamera;
  const wasDriving = fp.isDrivingMode;
  const carPos = fp.activeVehiclePhysics.position.clone();
  const carKind = fp.activeVehiclePhysics.archetype;
  const carColor = fp.activeVehiclePhysics.colorHex;
  const carYaw = fp.activeVehiclePhysics.headingYaw;
  const carPitch = fp.activeVehiclePhysics.hillPitch;

  if (fp.activeVehicleVisual) {
    fp.activeVehicleVisual.dispose();
    fp.activeVehicleVisual = null;
  }

  fp.engine?.ambientTrafficSystem?.setPlayerVehicleObstacle(null);
  internal.lastVehicleObstacleSyncPos.set(Infinity, Infinity, Infinity);

  if (wasDriving && parkInWorld && internal.hasActiveRealWorldVehicle && fp.engine?.ambientTrafficSystem) {
    fp.engine.ambientTrafficSystem.parkVehicle({
      kind: carKind,
      colorHex: carColor,
      position: carPos,
      headingYaw: carYaw,
      pitch: carPitch,
    });

    const bodySpec = ProceduralVehicleBuilder.getArchetype(carKind).spec;
    const exitPt = computeSafeVehicleExitPoint(
      carPos,
      carYaw,
      bodySpec.width * 0.5,
      bodySpec.length * 0.5,
      (cx, cz) =>
        !fp.isDeepUnbridgedWater(cx, cz) &&
        isPointClearOfBuildingWallsImpl(fp, cx, cz, 0.38) &&
        Math.abs(sampleDriveGroundYImpl(fp, cx, cz, carPos.y) - carPos.y) <= 1.2,
      (cx, cz) => sampleDriveGroundYImpl(fp, cx, cz, carPos.y)
    );
    fp.eyeHeight = 1.65;
    fp.position.set(exitPt.x, Math.max(-0.1, exitPt.y) + 1.65, exitPt.z);
    internal.smoothedCameraY = fp.position.y;
    fp.yaw = carYaw;
    fp.pitch = 0;
  } else {
    fp.eyeHeight = fp.isSeated ? 1.12 : 1.65;
  }

  fp.isDrivingMode = false;
  internal.hasActiveRealWorldVehicle = false;
  internal.manualHeadlightOverride = null;
  fp.currentVelocityX = 0;
  fp.currentVelocityZ = 0;
  internal.velocityY = 0;
  fp.isVehicleHeadlightOn = false;
  fp.stopVehicleHorn();
  try {
    proceduralAudio.stopTireScreech();
  } catch {}
  if (internal.hasCapturedDrivingFov && camera && !fp.isPhotoModeOpen) {
    camera.fov = internal.baselineDrivingFov;
    camera.updateProjectionMatrix();
    internal.hasCapturedDrivingFov = false;
  }
  clearTireSprayImpl(fp);
  fp.tireSmokePool?.clear();
  if (fp.vehicleHeadlight) {
    fp.vehicleHeadlight.intensity = 0.0;
    fp.vehicleHeadlight.visible = false;
  }

  if (wasDriving) {
    try {
      proceduralAudio.playCarDoor(false);
    } catch {}
  }
  fp.emitState();
}

export function computeThirdPersonCameraPosImpl(
  fp: FirstPersonController,
  anchor: THREE.Vector3,
  yaw: number,
  pitch: number,
  outPos: THREE.Vector3,
  desiredDistance: number = fp.thirdPersonDistanceM,
  shoulderOffset: number = fp.thirdPersonShoulderOffsetM
): { hitWall: boolean; effectiveDistance: number } {
  const internal = fp as any;
  const terrain = internal.terrain;
  const buildingManager = internal.buildingManager;

  const fwdX = Math.sin(yaw);
  const fwdZ = Math.cos(yaw);
  const rightX = -Math.cos(yaw);
  const rightZ = Math.sin(yaw);

  const clampedPitch = THREE.MathUtils.clamp(pitch, -0.68, 0.72);
  const horizDist = Math.cos(clampedPitch) * desiredDistance;
  const vertOffset = -Math.sin(clampedPitch) * desiredDistance + 0.35;

  internal._tpIdeal.set(
    anchor.x - fwdX * horizDist + rightX * shoulderOffset,
    anchor.y + vertOffset,
    anchor.z - fwdZ * horizDist + rightZ * shoulderOffset
  );

  const groundY = terrain ? terrain.getHeightAt(internal._tpIdeal.x, internal._tpIdeal.z) : 0;
  if (internal._tpIdeal.y < groundY + 0.45) {
    internal._tpIdeal.y = groundY + 0.45;
  }

  let hitWall = false;
  let effectiveDistance = anchor.distanceTo(internal._tpIdeal);

  if (!fp.fpGhostWalkXRay && effectiveDistance > 0.35) {
    internal._tpRayDir.subVectors(internal._tpIdeal, anchor).multiplyScalar(1 / effectiveDistance);

    if (fp.insideBuildingId && buildingManager) {
      const bld = buildingManager.buildings.get(fp.insideBuildingId);
      if (bld) {
        const rot = bld.rotationY || 0;
        const cos = Math.cos(rot);
        const sin = Math.sin(rot);
        const adx = anchor.x - bld.position.x;
        const adz = anchor.z - bld.position.z;
        const aLocalX = adx * cos - adz * sin;
        const aLocalZ = adx * sin + adz * cos;

        const dLocalX = internal._tpRayDir.x * cos - internal._tpRayDir.z * sin;
        const dLocalZ = internal._tpRayDir.x * sin + internal._tpRayDir.z * cos;
        const dLocalY = internal._tpRayDir.y;

        const hw = Math.max(0.8, (bld.width || 8) * 0.5 - 0.38);
        const hl = Math.max(0.8, (bld.length || 8) * 0.5 - 0.38);
        const bldBaseY = bld.position.y + 0.35;
        const flH = bld.floorHeight || 3.4;
        const floorMinY = bldBaseY + Math.max(0, fp.currentFloor - 1) * flH + 0.35;
        const floorMaxY = bldBaseY + Math.max(1, fp.currentFloor) * flH - 0.25;

        let tMinHit = effectiveDistance;
        const testPlane = (originCoord: number, dirCoord: number, planeVal: number) => {
          if (Math.abs(dirCoord) < 1e-5) return;
          const t = (planeVal - originCoord) / dirCoord;
          if (t > 0.05 && t < tMinHit) {
            tMinHit = t;
          }
        };

        if (dLocalX > 0) testPlane(aLocalX, dLocalX, hw);
        else if (dLocalX < 0) testPlane(aLocalX, dLocalX, -hw);
        if (dLocalZ > 0) testPlane(aLocalZ, dLocalZ, hl);
        else if (dLocalZ < 0) testPlane(aLocalZ, dLocalZ, -hl);
        if (dLocalY > 0) testPlane(anchor.y, dLocalY, floorMaxY);
        else if (dLocalY < 0) testPlane(anchor.y, dLocalY, floorMinY);

        if (tMinHit < effectiveDistance) {
          const safeDist = Math.max(0.55, tMinHit - 0.08);
          internal._tpIdeal.copy(anchor).addScaledVector(internal._tpRayDir, safeDist);
          effectiveDistance = safeDist;
          hitWall = true;
        }
      }
    }

    if (
      buildingManager?.masterGroup &&
      buildingManager.masterGroup.children.length > 0 &&
      effectiveDistance > 0.4
    ) {
      internal.horizontalRaycaster.set(anchor, internal._tpRayDir);
      internal.horizontalRaycaster.far = effectiveDistance;
      const nearbyBlds = filterNearbyRayTargetsImpl(
        buildingManager.masterGroup.children,
        anchor,
        effectiveDistance + 1.5,
        internal._nearbyTargetsScratch,
        internal.horizontalRaycaster.ray
      );
      if (nearbyBlds.length > 0) {
        const hits = internal.horizontalRaycaster.intersectObjects(nearbyBlds, true);
        for (let i = 0; i < hits.length; i++) {
          const hit = hits[i];
          if (hit.object.userData?.isNoCollision) continue;
          if (hit.distance > 0.25 && hit.distance < effectiveDistance) {
            const safeDist = Math.max(0.55, hit.distance - 0.28);
            internal._tpIdeal.copy(anchor).addScaledVector(internal._tpRayDir, safeDist);
            effectiveDistance = safeDist;
            hitWall = true;
            break;
          }
        }
        if (!hitWall && effectiveDistance > 0.6) {
          const revDir = internal._scratchCamDir.copy(internal._tpRayDir).negate();
          internal.horizontalRaycaster.set(internal._tpIdeal, revDir);
          internal.horizontalRaycaster.far = effectiveDistance - 0.25;
          const revHits = internal.horizontalRaycaster.intersectObjects(nearbyBlds, true);
          let farthestRevDist = -1;
          for (let i = 0; i < revHits.length; i++) {
            const hit = revHits[i];
            if (hit.object.userData?.isNoCollision) continue;
            if (hit.distance > 0.02 && hit.distance < effectiveDistance - 0.25) {
              if (hit.distance > farthestRevDist) farthestRevDist = hit.distance;
            }
          }
          if (farthestRevDist > 0) {
            const wallDistFromAnchor = effectiveDistance - farthestRevDist;
            const safeDist = Math.max(0.55, wallDistFromAnchor - 0.28);
            internal._tpIdeal.copy(anchor).addScaledVector(internal._tpRayDir, safeDist);
            effectiveDistance = safeDist;
            hitWall = true;
          }
        }
      }
    }
  }

  outPos.copy(internal._tpIdeal);
  return { hitWall, effectiveDistance };
}

export function updateAvatarAndThirdPersonCameraImpl(
  fp: FirstPersonController,
  animMode: 'idle' | 'walk' | 'run' | 'sit' | 'drive',
  speedMps: number,
  dt: number,
  footGroundY: number,
  headingYaw: number
): void {
  const internal = fp as any;
  const camera = internal.camera as THREE.PerspectiveCamera;
  const avatar = fp.ensurePlayerAvatar();
  if (avatar) {
    avatar.setVisible(true);
    internal._tpFootPos.set(fp.position.x, footGroundY, fp.position.z);
    avatar.updateAnimation(animMode, speedMps, dt, internal._tpFootPos, headingYaw, fp.yaw, fp.pitch);
  }

  const anchorHeight = animMode === 'sit' ? 1.12 : 1.52;
  internal._tpAnchor.set(fp.position.x, footGroundY + anchorHeight, fp.position.z);
  const targetDist = animMode === 'sit' ? 2.85 : fp.thirdPersonDistanceM;
  const shoulder = animMode === 'sit' ? 0.35 : fp.thirdPersonShoulderOffsetM;
  fp.computeThirdPersonCameraPos(internal._tpAnchor, fp.yaw, fp.pitch, _tpIdealOutScratch, targetDist, shoulder);

  if (!internal.thirdPersonCamInitialized || internal.thirdPersonCamPos.distanceToSquared(_tpIdealOutScratch) > 64) {
    internal.thirdPersonCamPos.copy(_tpIdealOutScratch);
    internal.thirdPersonCamInitialized = true;
  } else {
    const lam = 16.0;
    internal.thirdPersonCamPos.x = THREE.MathUtils.damp(internal.thirdPersonCamPos.x, _tpIdealOutScratch.x, lam, dt);
    internal.thirdPersonCamPos.y = THREE.MathUtils.damp(internal.thirdPersonCamPos.y, _tpIdealOutScratch.y, lam, dt);
    internal.thirdPersonCamPos.z = THREE.MathUtils.damp(internal.thirdPersonCamPos.z, _tpIdealOutScratch.z, lam, dt);
  }

  camera.position.copy(internal.thirdPersonCamPos);
  const lookFwd = 6.0;
  internal._scratchLookTarget.set(
    internal._tpAnchor.x + Math.sin(fp.yaw) * Math.cos(fp.pitch) * lookFwd,
    internal._tpAnchor.y + Math.sin(fp.pitch) * lookFwd,
    internal._tpAnchor.z + Math.cos(fp.yaw) * Math.cos(fp.pitch) * lookFwd
  );
  camera.lookAt(internal._scratchLookTarget);
}

export function boardBrtBusImpl(fp: FirstPersonController, busId: string): boolean {
  const brt = fp.engine?.brtTransitManager;
  if (!brt || !brt.enabled) return false;
  const bus = brt.getBusById(busId);
  if (!bus) return false;
  if (fp.isDrivingMode) fp.exitVehicle(false);
  if (fp.isRidingTrain) fp.exitTrain();
  if (fp.isSeated) fp.standUp();
  if (fp.playerAvatar) fp.playerAvatar.setVisible(false);

  fp.isRidingBrtBus = true;
  fp.activeBrtBusId = bus.id;
  fp.activeBrtBusLabel = bus.lineName;
  fp.nearbyBrtBusId = null;
  fp.nearbyBrtBusLabel = null;
  fp.reticleActionLabel = null;
  updateRidingBrtBusImpl(fp);
  try {
    proceduralAudio.playPlacementChord();
  } catch {}
  fp.emitState();
  return true;
}

export function exitBrtBusImpl(fp: FirstPersonController): boolean {
  if (!fp.isRidingBrtBus) return false;
  const internal = fp as any;
  const camera = internal.camera as THREE.PerspectiveCamera;
  const brt = fp.engine?.brtTransitManager;
  const disembark =
    brt && fp.activeBrtBusId
      ? brt.getSafeDisembarkPosition(fp.activeBrtBusId)
      : fp.position.clone();

  fp.isRidingBrtBus = false;
  fp.activeBrtBusId = null;
  fp.activeBrtBusLabel = null;
  fp.brtBusSpeedKmh = 0;
  fp.brtBusActiveStopName = null;
  fp.position.set(disembark.x, disembark.y + 1.65, disembark.z);
  camera.position.copy(fp.position);
  internal.velocityY = 0;
  fp.currentVelocityX = 0;
  fp.currentVelocityZ = 0;
  internal.thirdPersonCamInitialized = false;
  try {
    proceduralAudio.playClick();
  } catch {}
  fp.emitState();
  return true;
}

export function updateRidingBrtBusImpl(fp: FirstPersonController): void {
  const internal = fp as any;
  const camera = internal.camera as THREE.PerspectiveCamera;
  const brt = fp.engine?.brtTransitManager;
  if (!brt || !brt.enabled || !fp.activeBrtBusId) {
    fp.exitBrtBus();
    return;
  }
  const camMode = fp.perspectiveMode === 'third_person' ? 'chase' : 'cabin';
  const pose = brt.getBusCameraPose(fp.activeBrtBusId, camMode);
  if (!pose) {
    fp.exitBrtBus();
    return;
  }
  fp.position.copy(pose.position);
  camera.position.copy(pose.position);
  camera.lookAt(pose.lookAt);
  fp.yaw = pose.headingYaw;
  fp.brtBusSpeedKmh = pose.speedKmh;
  fp.brtBusActiveStopName = pose.activeStopName;
  fp.activeBrtBusLabel = pose.lineName;
  fp.emitState();
}

export function boardTrainImpl(fp: FirstPersonController, trainId: string): boolean {
  const internal = fp as any;
  const rail = fp.engine?.railTransitSystem;
  if (!rail || !rail.enabled) return false;
  const tr = rail.getTrainById(trainId);
  if (!tr) return false;
  if (fp.isDrivingMode) fp.exitVehicle(false);
  if (fp.isSeated) fp.standUp();
  fp.isRidingTrain = true;
  fp.activeTrainId = tr.id;
  fp.activeTrainLabel = tr.name;
  internal.trainFreelookYaw = 0;
  internal.trainFreelookPitch = 0;
  updateRidingTrainImpl(fp);
  try {
    proceduralAudio.playPlacementChord();
  } catch {}
  fp.emitState();
  return true;
}

export function exitTrainImpl(fp: FirstPersonController): boolean {
  if (!fp.isRidingTrain) return false;
  const internal = fp as any;
  const camera = internal.camera as THREE.PerspectiveCamera;
  const rail = fp.engine?.railTransitSystem;
  const disembark =
    rail && fp.activeTrainId
      ? rail.getSafeDisembarkPosition(fp.activeTrainId)
      : fp.position.clone();

  fp.isRidingTrain = false;
  fp.activeTrainId = null;
  fp.activeTrainLabel = null;
  fp.trainSpeedKmh = 0;
  fp.trainActiveStationName = null;
  fp.position.set(disembark.x, disembark.y + 1.65, disembark.z);
  camera.position.copy(fp.position);
  internal.velocityY = 0;
  fp.currentVelocityX = 0;
  fp.currentVelocityZ = 0;
  try {
    proceduralAudio.playClick();
  } catch {}
  fp.emitState();
  return true;
}

export function updateRidingTrainImpl(fp: FirstPersonController): void {
  const internal = fp as any;
  const camera = internal.camera as THREE.PerspectiveCamera;
  const rail = fp.engine?.railTransitSystem;
  if (!rail || !rail.enabled || !fp.activeTrainId) {
    fp.exitTrain();
    return;
  }
  const pose = rail.getTrainCameraPose(fp.activeTrainId, 'cabin');
  if (!pose) {
    fp.exitTrain();
    return;
  }
  fp.position.copy(pose.position);
  camera.position.copy(pose.position);
  fp.yaw = pose.headingYaw + Math.PI + internal.trainFreelookYaw;
  fp.pitch = internal.trainFreelookPitch;
  camera.rotation.order = 'YXZ';
  camera.rotation.set(fp.pitch, fp.yaw, 0);
  const prevSpeed = fp.trainSpeedKmh;
  const prevStation = fp.trainActiveStationName;
  const prevLabel = fp.activeTrainLabel;
  fp.trainSpeedKmh = pose.speedKmh;
  fp.trainActiveStationName = pose.stationName;
  fp.activeTrainLabel = pose.trainName;
  if (
    fp.trainSpeedKmh !== prevSpeed ||
    fp.trainActiveStationName !== prevStation ||
    fp.activeTrainLabel !== prevLabel
  ) {
    fp.emitState();
  }
}

export function sampleDriveGroundYImpl(
  fp: FirstPersonController,
  x: number,
  z: number,
  referenceY: number = fp.activeVehiclePhysics.position.y
): number {
  const internal = fp as any;
  const roadMgr =
    (fp.engine as any)?.roadManager ??
    (internal.buildingManager as any)?.roadManager ??
    null;
  if (roadMgr && typeof roadMgr.getRoadSurfaceInfoAt === 'function') {
    const info = roadMgr.getRoadSurfaceInfoAt(x, z, undefined, referenceY);
    if (
      info &&
      (info.inJunction ||
        info.inCulDeSacAsphalt ||
        info.sample.distance <= info.sample.asphaltHalfWidth + 1.25)
    ) {
      if (Math.abs(info.asphaltY - referenceY) <= 2.6) {
        return info.asphaltY;
      }
    }
    if (info && info.sample.distance <= info.sample.corridorHalfWidth + 0.85) {
      if (Math.abs(info.sidewalkY - referenceY) <= 2.6) {
        return info.sidewalkY;
      }
    }
  }
  const terrain = internal.terrain;
  if (terrain && typeof terrain.getExactGroundSupportY === 'function') {
    const rawTerr = terrain.getHeightAt(x, z);
    const designTerr = terrain.getDesignSurfaceHeightAt(x, z);
    return Math.max(rawTerr, designTerr);
  }
  return terrain ? terrain.getHeightAt(x, z) : 0;
}

export function isPointClearOfBuildingWallsImpl(
  fp: FirstPersonController,
  x: number,
  z: number,
  margin: number
): boolean {
  const buildingManager = (fp as any).buildingManager;
  if (!buildingManager || !buildingManager.buildings) return true;
  for (const bld of buildingManager.buildings.values()) {
    const dx = x - bld.position.x;
    const dz = z - bld.position.z;
    const maxSpan = Math.max(bld.width || 12, bld.length || 12) + margin + 2.0;
    if (Math.abs(dx) > maxSpan || Math.abs(dz) > maxSpan) continue;
    const rot = bld.rotationY || 0;
    const cos = Math.cos(rot);
    const sin = Math.sin(rot);
    const localX = dx * cos - dz * sin;
    const localZ = dx * sin + dz * cos;
    const hw = (bld.width || 10) * 0.5 + margin;
    const hl = (bld.length || 10) * 0.5 + margin;
    if (Math.abs(localX) < hw && Math.abs(localZ) < hl) {
      return false;
    }
  }
  return true;
}

export function canVehicleMoveToImpl(
  fp: FirstPersonController,
  fromX: number,
  fromZ: number,
  toX: number,
  toZ: number,
  halfW: number,
  halfL: number,
  yaw: number
): boolean {
  const segDx = toX - fromX;
  const segDz = toZ - fromZ;
  const segDist = Math.hypot(segDx, segDz);
  const sweepSteps = Math.max(1, Math.min(16, Math.ceil(segDist / 0.30)));

  const fwdX = Math.sin(yaw);
  const fwdZ = Math.cos(yaw);
  const leftX = Math.cos(yaw);
  const leftZ = -Math.sin(yaw);

  for (let stepIdx = 1; stepIdx <= sweepSteps; stepIdx++) {
    const t = stepIdx / sweepSteps;
    const cx = fromX + segDx * t;
    const cz = fromZ + segDz * t;

    if (fp.isDeepUnbridgedWater(cx, cz)) return false;
    if (fp.fpGhostWalkXRay) continue;

    // Zero-alloc 7-point perimeter + center check against building OBBs
    if (!isPointClearOfBuildingWallsImpl(fp, cx, cz, 0.25)) return false;
    if (!isPointClearOfBuildingWallsImpl(fp, cx + fwdX * halfL + leftX * halfW, cz + fwdZ * halfL + leftZ * halfW, 0.25)) return false;
    if (!isPointClearOfBuildingWallsImpl(fp, cx + fwdX * halfL - leftX * halfW, cz + fwdZ * halfL - leftZ * halfW, 0.25)) return false;
    if (!isPointClearOfBuildingWallsImpl(fp, cx - fwdX * halfL + leftX * halfW, cz - fwdZ * halfL + leftZ * halfW, 0.25)) return false;
    if (!isPointClearOfBuildingWallsImpl(fp, cx - fwdX * halfL - leftX * halfW, cz - fwdZ * halfL - leftZ * halfW, 0.25)) return false;
    if (!isPointClearOfBuildingWallsImpl(fp, cx + fwdX * halfL, cz + fwdZ * halfL, 0.25)) return false;
    if (!isPointClearOfBuildingWallsImpl(fp, cx - fwdX * halfL, cz - fwdZ * halfL, 0.25)) return false;
  }
  return true;
}

export function resolveChaseCameraObstructionImpl(
  fp: FirstPersonController,
  carPos: THREE.Vector3,
  idealPos: THREE.Vector3
): { obstructed: boolean; resolvedDist: number; targetDist: number } {
  if (fp.fpGhostWalkXRay) {
    return { obstructed: false, resolvedDist: 0, targetDist: 0 };
  }
  const internal = fp as any;
  const buildingManager = internal.buildingManager;

  internal._scratchCamOrigin.set(carPos.x, carPos.y + 1.35, carPos.z);
  internal._scratchCamDir.subVectors(idealPos, internal._scratchCamOrigin);
  const targetDist = internal._scratchCamDir.length();
  if (targetDist <= 0.5) {
    return { obstructed: false, resolvedDist: targetDist, targetDist };
  }

  internal._scratchCamDir.multiplyScalar(1 / targetDist);
  let resolvedDist = targetDist;

  if (buildingManager?.masterGroup && buildingManager.masterGroup.children.length > 0) {
    internal._scratchShakeRight.crossVectors(internal._scratchCamDir, internal._scratchUpDir);
    if (internal._scratchShakeRight.lengthSq() > 1e-6) {
      internal._scratchShakeRight.normalize();
    } else {
      internal._scratchShakeRight.set(1, 0, 0);
    }
    internal._scratchShakeUp
      .crossVectors(internal._scratchShakeRight, internal._scratchCamDir)
      .normalize();

    internal.horizontalRaycaster.set(internal._scratchCamOrigin, internal._scratchCamDir);
    internal.horizontalRaycaster.far = targetDist;
    const nearbyBlds = filterNearbyRayTargetsImpl(
      buildingManager.masterGroup.children,
      internal._scratchCamOrigin,
      targetDist + 2.5,
      internal._nearbyTargetsScratch,
      internal.horizontalRaycaster.ray
    );
    if (nearbyBlds.length > 0) {
      for (let pIdx = 0; pIdx < _PROBE_OFFSETS.length; pIdx++) {
        const ox = _PROBE_OFFSETS[pIdx][0];
        const oy = _PROBE_OFFSETS[pIdx][1];
        internal._scratchProbeOrigin
          .copy(internal._scratchCamOrigin)
          .addScaledVector(internal._scratchShakeRight, ox)
          .addScaledVector(internal._scratchShakeUp, oy);
        internal._scratchProbeTarget
          .copy(idealPos)
          .addScaledVector(internal._scratchShakeRight, ox)
          .addScaledVector(internal._scratchShakeUp, oy);
        internal._scratchProbeDir.subVectors(
          internal._scratchProbeTarget,
          internal._scratchProbeOrigin
        );
        const probeLen = internal._scratchProbeDir.length();
        if (probeLen < 0.4) continue;
        internal._scratchProbeDir.multiplyScalar(1 / probeLen);
        internal.horizontalRaycaster.set(internal._scratchProbeOrigin, internal._scratchProbeDir);
        internal.horizontalRaycaster.far = Math.min(resolvedDist, probeLen);
        const hits = internal.horizontalRaycaster.intersectObjects(nearbyBlds, true);
        for (let i = 0; i < hits.length; i++) {
          const hit = hits[i];
          if (!hit.object.userData?.isPlayerVehicle && hit.distance > 0.65 && hit.distance < resolvedDist) {
            resolvedDist = Math.max(1.15, hit.distance - 0.38);
            break;
          }
        }
      }
    }
  }

  if (buildingManager?.buildings && buildingManager.buildings.size > 0) {
    const sweepSamples = 16;
    for (let s = 1; s <= sweepSamples; s++) {
      const frac = s / sweepSamples;
      const d = resolvedDist * frac;
      const px = internal._scratchCamOrigin.x + internal._scratchCamDir.x * d;
      const pz = internal._scratchCamOrigin.z + internal._scratchCamDir.z * d;
      if (!isPointClearOfBuildingWallsImpl(fp, px, pz, 0.42)) {
        resolvedDist = Math.max(1.15, resolvedDist * ((s - 1) / sweepSamples) - 0.25);
        break;
      }
    }
  }

  const obstructed = resolvedDist < targetDist - 1e-3;
  if (obstructed) {
    idealPos.copy(internal._scratchCamOrigin).addScaledVector(internal._scratchCamDir, resolvedDist);
  }
  return { obstructed, resolvedDist, targetDist };
}

export function updateDrivingImpl(
  fp: FirstPersonController,
  dt: number,
  restFov: number,
  maxFov: number
): void {
  const internal = fp as any;
  const camera = internal.camera as THREE.PerspectiveCamera;
  const buildingManager = internal.buildingManager;

  const blockedByUi = fp.isDrawerOpen || fp.isPhotoModeOpen;
  const throttle = !blockedByUi && (internal.keysDown.has('KeyW') || internal.keysDown.has('ArrowUp')) ? 1 : 0;
  const brakeReverse =
    !blockedByUi && (internal.keysDown.has('KeyS') || internal.keysDown.has('ArrowDown')) ? 1 : 0;
  let steer = 0;
  if (!blockedByUi) {
    if (internal.keysDown.has('KeyA') || internal.keysDown.has('ArrowLeft')) steer += 1;
    if (internal.keysDown.has('KeyD') || internal.keysDown.has('ArrowRight')) steer -= 1;
  }
  const boost = !blockedByUi && (internal.keysDown.has('ShiftLeft') || internal.keysDown.has('ShiftRight'));
  const handbrake = !blockedByUi && internal.keysDown.has('Space');

  const traffic = fp.engine?.ambientTrafficSystem;
  const floodSys = fp.engine?.floodSimulationSystem;
  const roadMgr =
    (fp.engine as any)?.roadManager ?? (buildingManager as any)?.roadManager ?? null;

  if (!fp.fpGhostWalkXRay) {
    syncVehicleBuildingBroadphase(fp);
  }

  fp.activeVehiclePhysics.step(
    dt,
    { throttle, brakeReverse, steer, boost, handbrake },
    {
      sampleGroundY: (x, z) => sampleDriveGroundYImpl(fp, x, z, fp.activeVehiclePhysics.position.y),
      canMoveTo: (fx, fz, tx, tz, hw, hl, yaw) =>
        canVehicleMoveToImpl(fp, fx, fz, tx, tz, hw, hl, yaw),
      collisionKernel: fp.fpGhostWalkXRay ? null : fp.activeVehiclePhysics.getCollisionKernel(),
      checkTrafficBump: traffic
        ? (x, z) => {
            internal._scratchAimDir.set(x, fp.activeVehiclePhysics.position.y, z);
            return traffic.checkCollisionWithVehicles(internal._scratchAimDir, 2.35);
          }
        : undefined,
      sampleFloodDepth: floodSys ? (x, z) => floodSys.getWaterDepthAt(x, z) : undefined,
      resolveParapetCollision:
        roadMgr && typeof roadMgr.resolveElevatedParapetCollision === 'function'
          ? (x, z, y, hw) => roadMgr.resolveElevatedParapetCollision(x, z, y, hw)
          : undefined,
    }
  );

  if (
    internal.hornPulseTimer > 0 &&
    !internal.isVehicleHornHeld &&
    !internal.keysDown.has('KeyG') &&
    !internal.keysDown.has('KeyE')
  ) {
    internal.hornPulseTimer = Math.max(0, internal.hornPulseTimer - dt);
    if (internal.hornPulseTimer === 0) {
      fp.isVehicleHornActive = false;
    }
  }

  if (!fp.isPhotoModeOpen && camera) {
    if (!internal.hasCapturedDrivingFov) {
      internal.baselineDrivingFov = camera.fov;
      internal.hasCapturedDrivingFov = true;
    }
    const dSpec = fp.activeVehiclePhysics.getSpec();
    const speedNorm = THREE.MathUtils.clamp(
      Math.abs(fp.activeVehiclePhysics.forwardSpeed) / Math.max(8, dSpec.boostSpeed),
      0,
      1
    );
    const targetFov = THREE.MathUtils.lerp(restFov, maxFov, speedNorm);
    let nextFov = THREE.MathUtils.damp(camera.fov, targetFov, 6.2, dt);
    if (Math.abs(targetFov - nextFov) <= 0.025) {
      nextFov = targetFov;
    }
    if (Math.abs(nextFov - camera.fov) > 1e-4) {
      camera.fov = nextFov;
      camera.updateProjectionMatrix();
    }
  }

  updateTireSprayImpl(fp, dt);
  const vehicleFloodDepthNow = fp.activeVehiclePhysics.currentFloodDepthM;
  const vehicleAbsSpeed = Math.abs(fp.activeVehiclePhysics.forwardSpeed);
  if (vehicleFloodDepthNow > 0.035 && vehicleAbsSpeed > 1.5) {
    const bSpec = ProceduralVehicleBuilder.getArchetype(fp.activeVehiclePhysics.archetype).spec;
    fp.engine?.splashParticlePool?.emitVehicleSplash(
      fp.activeVehiclePhysics.position.x,
      fp.activeVehiclePhysics.position.y,
      fp.activeVehiclePhysics.position.z,
      fp.activeVehiclePhysics.headingYaw,
      fp.activeVehiclePhysics.forwardSpeed,
      vehicleFloodDepthNow,
      bSpec.width * 0.48,
      bSpec.length * 0.44
    );
    proceduralAudio.playWaterSplash(
      THREE.MathUtils.clamp(0.4 + vehicleFloodDepthNow * 1.3 + vehicleAbsSpeed * 0.02, 0.4, 1.0),
      'tire'
    );
  }
  updateDriftEffectsImpl(fp, dt);

  const { position: carPos, headingYaw: renderYaw } = fp.activeVehiclePhysics.getInterpolatedPose(
    internal._scratchInterpCarPos
  );
  fp.yaw = renderYaw;
  fp.position.set(carPos.x, carPos.y + 1.42, carPos.z);
  internal.smoothedCameraY = fp.position.y;
  const fwdX = Math.sin(renderYaw);
  const fwdZ = Math.cos(renderYaw);
  fp.currentVelocityX = fwdX * fp.activeVehiclePhysics.forwardSpeed;
  fp.currentVelocityZ = fwdZ * fp.activeVehiclePhysics.forwardSpeed;
  fp.isGrounded = true;

  if (traffic) {
    const bodySpec = ProceduralVehicleBuilder.getArchetype(fp.activeVehiclePhysics.archetype).spec;
    internal.lastVehicleObstacleSyncPos.copy(fp.activeVehiclePhysics.position);
    internal._scratchCamDir.set(fwdX, 0, fwdZ);
    traffic.setPlayerVehicleObstacle({
      position: fp.activeVehiclePhysics.position,
      forward: internal._scratchCamDir,
      speed: fp.activeVehiclePhysics.forwardSpeed,
      halfLength: bodySpec.length * 0.5,
      halfWidth: bodySpec.width * 0.5,
    });
  }

  fp.updateVehicleHeadlight();
  fp.activeVehiclePhysics.applyToVisual(fp.activeVehicleVisual, fp.isVehicleHeadlightOn);

  const driveSpec = fp.activeVehiclePhysics.getSpec();
  if (fp.activeVehiclePhysics.cameraMode === 'chase') {
    const camYaw = renderYaw + fp.activeVehiclePhysics.chaseOrbitYawOffset;
    const camPitch = fp.activeVehiclePhysics.chaseOrbitPitch;
    const speedPullback = THREE.MathUtils.clamp(
      Math.abs(fp.activeVehiclePhysics.forwardSpeed) * 0.045,
      0,
      1.15
    );
    const dist = driveSpec.chaseDist + speedPullback;
    const horizDist = dist * Math.cos(camPitch);
    const vertHeight = driveSpec.chaseHeight + Math.sin(camPitch) * 2.5;

    internal._scratchChaseIdeal.set(
      carPos.x - Math.sin(camYaw) * horizDist,
      carPos.y + vertHeight,
      carPos.z - Math.cos(camYaw) * horizDist
    );

    const groundUnderCam = sampleDriveGroundYImpl(
      fp,
      internal._scratchChaseIdeal.x,
      internal._scratchChaseIdeal.z,
      carPos.y
    );
    if (internal._scratchChaseIdeal.y < groundUnderCam + 0.85) {
      internal._scratchChaseIdeal.y = groundUnderCam + 0.85;
    }

    const { obstructed } = resolveChaseCameraObstructionImpl(fp, carPos, internal._scratchChaseIdeal);

    if (
      obstructed ||
      internal.drivingCameraPos.distanceToSquared(internal._scratchChaseIdeal) > 2500 ||
      (!fp.fpGhostWalkXRay &&
        !isPointClearOfBuildingWallsImpl(fp, internal.drivingCameraPos.x, internal.drivingCameraPos.z, 0.36))
    ) {
      internal.drivingCameraPos.copy(internal._scratchChaseIdeal);
      internal.drivingCameraVel.set(0, 0, 0);
    } else {
      smoothDampVec3(internal.drivingCameraPos, internal._scratchChaseIdeal, internal.drivingCameraVel, 0.11, dt);
      if (
        !fp.fpGhostWalkXRay &&
        !isPointClearOfBuildingWallsImpl(fp, internal.drivingCameraPos.x, internal.drivingCameraPos.z, 0.34)
      ) {
        internal.drivingCameraPos.copy(internal._scratchChaseIdeal);
        internal.drivingCameraVel.set(0, 0, 0);
      }
    }

    const leftX = Math.cos(renderYaw);
    const leftZ = -Math.sin(renderYaw);
    const speedLeadFactor = THREE.MathUtils.clamp(Math.abs(fp.activeVehiclePhysics.forwardSpeed) / 18.0, 0, 1);
    const lateralLead =
      (fp.activeVehiclePhysics.steerInputSmoothed * 1.45 + fp.activeVehiclePhysics.driftSlipAngle * 3.6) *
      speedLeadFactor;
    const forwardLead = 2.4 + speedLeadFactor * 2.4;
    const dampedPitchY = Math.sin(fp.activeVehiclePhysics.smoothedCameraPitch) * 2.4;
    const leadLerp = 1.0 - Math.exp(-7.5 * Math.max(0, dt));
    internal.chaseLookAheadOffset.x = THREE.MathUtils.lerp(
      internal.chaseLookAheadOffset.x,
      fwdX * forwardLead + leftX * lateralLead,
      leadLerp
    );
    internal.chaseLookAheadOffset.y = THREE.MathUtils.lerp(
      internal.chaseLookAheadOffset.y,
      1.32 + dampedPitchY,
      leadLerp
    );
    internal.chaseLookAheadOffset.z = THREE.MathUtils.lerp(
      internal.chaseLookAheadOffset.z,
      fwdZ * forwardLead + leftZ * lateralLead,
      leadLerp
    );

    camera.position.copy(internal.drivingCameraPos);
    internal._scratchLookTarget.set(
      carPos.x + internal.chaseLookAheadOffset.x,
      carPos.y + internal.chaseLookAheadOffset.y,
      carPos.z + internal.chaseLookAheadOffset.z
    );
    const shakeOff = fp.activeVehiclePhysics.cameraShakeOffset;
    if (shakeOff.lengthSq() > 1e-8) {
      const shakeScale = obstructed ? 0.30 : 1.0;
      internal._scratchShakeFwd.subVectors(internal._scratchLookTarget, camera.position).normalize();
      internal._scratchShakeRight.crossVectors(internal._scratchShakeFwd, internal._scratchUpDir);
      if (internal._scratchShakeRight.lengthSq() > 1e-6) internal._scratchShakeRight.normalize();
      internal._scratchShakeUp
        .crossVectors(internal._scratchShakeRight, internal._scratchShakeFwd)
        .normalize();
      const candX =
        camera.position.x +
        (internal._scratchShakeRight.x * shakeOff.x +
          internal._scratchShakeUp.x * shakeOff.y +
          internal._scratchShakeFwd.x * shakeOff.z) *
          shakeScale;
      const candY =
        camera.position.y +
        (internal._scratchShakeRight.y * shakeOff.x +
          internal._scratchShakeUp.y * shakeOff.y +
          internal._scratchShakeFwd.y * shakeOff.z) *
          shakeScale;
      const candZ =
        camera.position.z +
        (internal._scratchShakeRight.z * shakeOff.x +
          internal._scratchShakeUp.z * shakeOff.y +
          internal._scratchShakeFwd.z * shakeOff.z) *
          shakeScale;
      if (fp.fpGhostWalkXRay || isPointClearOfBuildingWallsImpl(fp, candX, candZ, 0.30)) {
        camera.position.set(candX, candY, candZ);
      }
    }
    camera.lookAt(internal._scratchLookTarget);
    if (Math.abs(fp.activeVehiclePhysics.cameraShakeRoll) > 1e-5) {
      camera.rotateZ(fp.activeVehiclePhysics.cameraShakeRoll);
    }

    const driverAvatar = fp.ensurePlayerAvatar();
    if (driverAvatar) {
      const isScooter = isScooterArchetype(fp.activeVehiclePhysics.archetype);
      driverAvatar.setVisible(true);
      const seatOffsetFwd = isScooter ? -0.18 : -0.05;
      const seatOffsetSide = isScooter ? 0.0 : -0.32;
      const seatBaseY = isScooter ? carPos.y + 0.24 : carPos.y + 0.14;
      const rightX = -Math.cos(renderYaw);
      const rightZ = Math.sin(renderYaw);
      internal._tpFootPos.set(
        carPos.x + fwdX * seatOffsetFwd + rightX * seatOffsetSide,
        seatBaseY,
        carPos.z + fwdZ * seatOffsetFwd + rightZ * seatOffsetSide
      );
      driverAvatar.updateAnimation(
        'drive',
        Math.abs(fp.activeVehiclePhysics.forwardSpeed),
        dt,
        internal._tpFootPos,
        renderYaw,
        renderYaw,
        0
      );
    }
  } else {
    if (fp.playerAvatar) fp.playerAvatar.setVisible(false);
    const lookYaw = renderYaw + fp.activeVehiclePhysics.chaseOrbitYawOffset;
    const lookPitch =
      -fp.activeVehiclePhysics.chaseOrbitPitch * 0.65 +
      fp.activeVehiclePhysics.smoothedCameraPitch * 0.85;
    const shakeOff = fp.activeVehiclePhysics.cameraShakeOffset;
    camera.position.set(
      carPos.x + fwdX * driveSpec.hoodEyeZ + shakeOff.x * 0.35,
      carPos.y + driveSpec.hoodEyeY + fp.activeVehiclePhysics.suspensionHeave * 0.55 + shakeOff.y * 0.45,
      carPos.z + fwdZ * driveSpec.hoodEyeZ + shakeOff.z * 0.35
    );
    internal._scratchLookTarget.set(
      camera.position.x + Math.sin(lookYaw) * Math.cos(lookPitch),
      camera.position.y + Math.sin(lookPitch),
      camera.position.z + Math.cos(lookYaw) * Math.cos(lookPitch)
    );
    camera.lookAt(internal._scratchLookTarget);
    if (Math.abs(fp.activeVehiclePhysics.cameraShakeRoll) > 1e-5) {
      camera.rotateZ(fp.activeVehiclePhysics.cameraShakeRoll * 0.6);
    }
  }

  if (fp.fpGhostWalkXRay && buildingManager && typeof buildingManager.updateXRayMode === 'function') {
    const now = typeof performance !== 'undefined' ? performance.now() : Date.now();
    const movedSq =
      (fp.position.x - internal.lastXRaySyncPos.x) ** 2 +
      (fp.position.z - internal.lastXRaySyncPos.z) ** 2;
    if (now - internal.lastXRaySyncTime >= 150 && movedSq >= 2.25) {
      internal.lastXRaySyncTime = now;
      internal.lastXRaySyncPos.copy(fp.position);
      buildingManager.updateXRayMode(true, fp.position, 35.0);
    }
  }

  fp.reticleActionLabel = null;
  fp.emitState();
}

export function ensureDriftPoolsImpl(fp: FirstPersonController): void {
  const activeScene = resolveAttachedSceneImpl(fp);
  if (!activeScene) return;
  if (!fp.skidmarkPool) {
    fp.skidmarkPool = new SkidmarkPool(activeScene, 320);
  }
  if (!fp.tireSmokePool) {
    fp.tireSmokePool = new TireSmokePool(activeScene, 96);
  }
}

export function updateDriftEffectsImpl(fp: FirstPersonController, dt: number): void {
  const isScooter = isScooterArchetype(fp.activeVehiclePhysics.archetype);
  const intensity = fp.activeVehiclePhysics.isDrifting ? fp.activeVehiclePhysics.driftIntensity : 0;
  try {
    proceduralAudio.updateTireScreech(intensity, isScooter);
  } catch {}

  if (fp.activeVehiclePhysics.isDrifting) {
    ensureDriftPoolsImpl(fp);
    fp.skidmarkPool?.emitForVehicle(
      fp.activeVehiclePhysics,
      (x, z) => sampleDriveGroundYImpl(fp, x, z, fp.activeVehiclePhysics.position.y),
      dt
    );
  }
  if (fp.tireSmokePool) {
    fp.tireSmokePool.update(fp.activeVehiclePhysics, dt);
  }
}

export function ensureTireSprayPoolImpl(fp: FirstPersonController): void {
  const internal = fp as any;
  const activeScene = fp.engine?.scene;
  if (internal.tireSprayMesh || !activeScene) return;
  const cap = 48;
  internal.tireSprayGeo = new THREE.SphereGeometry(0.11, 5, 4);
  internal.tireSprayMat = new THREE.MeshBasicMaterial({
    color: 0xdbf2fc,
    transparent: true,
    opacity: 0.45,
    depthWrite: false,
  });
  internal.tireSprayMesh = new THREE.InstancedMesh(internal.tireSprayGeo, internal.tireSprayMat, cap);
  internal.tireSprayMesh.name = 'VehicleTireSprayPool';
  internal.tireSprayMesh.frustumCulled = false;
  internal.tireSprayMesh.count = 0;
  activeScene.add(internal.tireSprayMesh);
  internal.tireSprayParticles = Array.from({ length: cap }, () => ({
    active: false,
    age: 0,
    life: 0.42,
    pos: new THREE.Vector3(),
    vel: new THREE.Vector3(),
  }));
}

export function clearTireSprayImpl(fp: FirstPersonController): void {
  const internal = fp as any;
  if (internal.tireSprayMesh) internal.tireSprayMesh.count = 0;
  for (let i = 0; i < internal.tireSprayParticles.length; i++) {
    internal.tireSprayParticles[i].active = false;
  }
}

export function updateTireSprayImpl(fp: FirstPersonController, dt: number): void {
  const internal = fp as any;
  const wetness = fp.engine?.weatherSystem?.wetnessFactor ?? 0;
  const floodDepth = fp.activeVehiclePhysics.currentFloodDepthM;
  const speed = Math.abs(fp.activeVehiclePhysics.forwardSpeed);
  const shouldEmit = speed > 4.5 && (wetness > 0.25 || floodDepth > 0.04);

  if (!internal.tireSprayMesh) {
    if (!shouldEmit) return;
    ensureTireSprayPoolImpl(fp);
  }
  if (!internal.tireSprayMesh) return;

  if (shouldEmit) {
    internal.tireSprayEmitAccum += dt;
    const emitStep = floodDepth > 0.05 ? 0.025 : 0.045;
    while (internal.tireSprayEmitAccum >= emitStep) {
      internal.tireSprayEmitAccum -= emitStep;
      const bodySpec = ProceduralVehicleBuilder.getArchetype(fp.activeVehiclePhysics.archetype).spec;
      const fwdX = Math.sin(fp.yaw);
      const fwdZ = Math.cos(fp.yaw);
      const rightX = -fwdZ;
      const rightZ = fwdX;
      const rearDist = bodySpec.length * 0.34;
      const sideDist = bodySpec.width * 0.42;
      for (let side = -1; side <= 1; side += 2) {
        const p = internal.tireSprayParticles[internal.tireSprayCursor];
        internal.tireSprayCursor = (internal.tireSprayCursor + 1) % internal.tireSprayParticles.length;
        p.active = true;
        p.age = 0;
        p.life = floodDepth > 0.05 ? 0.48 : 0.36;
        p.pos.set(
          fp.activeVehiclePhysics.position.x - fwdX * rearDist + rightX * side * sideDist,
          fp.activeVehiclePhysics.position.y + 0.14,
          fp.activeVehiclePhysics.position.z - fwdZ * rearDist + rightZ * side * sideDist
        );
        p.vel.set(
          -fwdX * (1.2 + speed * 0.12) + rightX * side * (0.9 + floodDepth * 2.2),
          1.4 + Math.min(2.2, speed * 0.08 + floodDepth * 3.0),
          -fwdZ * (1.2 + speed * 0.12) + rightZ * side * (0.9 + floodDepth * 2.2)
        );
      }
    }
  }

  let visibleCount = 0;
  for (let i = 0; i < internal.tireSprayParticles.length; i++) {
    const p = internal.tireSprayParticles[i];
    if (!p.active) continue;
    p.age += dt;
    if (p.age >= p.life) {
      p.active = false;
      continue;
    }
    p.vel.y -= 7.8 * dt;
    p.pos.addScaledVector(p.vel, dt);
    const t = p.age / p.life;
    const sc = THREE.MathUtils.lerp(0.65, 1.85, t) * (1.0 - t * 0.6);
    internal._sprayPos.copy(p.pos);
    internal._sprayScale.set(sc, sc * 0.72, sc);
    internal._sprayMat4.compose(internal._sprayPos, internal._sprayQuat, internal._sprayScale);
    internal.tireSprayMesh.setMatrixAt(visibleCount++, internal._sprayMat4);
  }
  internal.tireSprayMesh.count = visibleCount;
  if (visibleCount > 0) {
    internal.tireSprayMesh.instanceMatrix.needsUpdate = true;
  }
}

export function ensureVehicleHeadlightImpl(fp: FirstPersonController): void {
  if (fp.vehicleHeadlight && fp.vehicleHeadlightTarget) {
    const scene = resolveAttachedSceneImpl(fp);
    if (scene) {
      if (fp.vehicleHeadlight.parent !== scene) scene.add(fp.vehicleHeadlight);
      if (fp.vehicleHeadlightTarget.parent !== scene) scene.add(fp.vehicleHeadlightTarget);
    }
    return;
  }

  const spot = new THREE.SpotLight(0xfff3d6, 0.0, 62.0, Math.PI / 4.2, 0.55, 1.4);
  spot.name = 'DrivingVehicleHeadlight';
  spot.castShadow = false;
  spot.visible = false;

  const target = new THREE.Object3D();
  target.name = 'DrivingVehicleHeadlightTarget';
  spot.target = target;

  const scene = resolveAttachedSceneImpl(fp);
  if (scene) {
    scene.add(spot);
    scene.add(target);
  }

  fp.vehicleHeadlight = spot;
  fp.vehicleHeadlightTarget = target;
}

export function shouldVehicleHeadlightBeOnImpl(fp: FirstPersonController): boolean {
  if (!fp.isDrivingMode) return false;
  const rawHour = fp.engine?.lightingSystem?.currentHour ?? 12.0;
  const h = ((rawHour % 24) + 24) % 24;
  const isNightWindow = h >= 17 + 40 / 60 - 1e-4 || h <= 5 + 45 / 60 + 1e-4;
  const weather = fp.engine?.weatherSystem?.currentWeather ?? 'clear';
  const isDarkRain = weather === 'rain' || (weather === 'overcast' && (h >= 16.5 || h <= 6.5));
  const streetlightGlow = fp.engine?.lightingSystem?.currentStreetlightGlowFactor ?? 0;
  return isNightWindow || isDarkRain || streetlightGlow >= 0.5;
}

export function updateVehicleHeadlightImpl(fp: FirstPersonController): void {
  const internal = fp as any;
  if (!fp.isDrivingMode) {
    fp.isVehicleHeadlightOn = false;
    if (fp.vehicleHeadlight) {
      fp.vehicleHeadlight.visible = false;
      fp.vehicleHeadlight.intensity = 0.0;
    }
    return;
  }

  ensureVehicleHeadlightImpl(fp);
  if (!fp.vehicleHeadlight || !fp.vehicleHeadlightTarget) return;

  const driveSpec = fp.activeVehiclePhysics.getSpec();
  const noseOffset = driveSpec.noseOffsetZ;
  const carBaseY = fp.activeVehicleVisual
    ? fp.activeVehiclePhysics.position.y
    : Math.max(0.0, internal.smoothedCameraY - fp.eyeHeight);
  const dirX = Math.sin(fp.yaw);
  const dirZ = Math.cos(fp.yaw);
  const noseY = Math.max(0.45, carBaseY + 0.68);

  fp.vehicleHeadlight.position.set(
    fp.position.x + dirX * noseOffset,
    noseY,
    fp.position.z + dirZ * noseOffset
  );
  const aimPitchOffset = Math.sin(THREE.MathUtils.clamp(fp.pitch, -0.35, 0.25)) * 5.0;
  fp.vehicleHeadlightTarget.position.set(
    fp.position.x + dirX * (noseOffset + 18.0),
    noseY - 2.6 + aimPitchOffset,
    fp.position.z + dirZ * (noseOffset + 18.0)
  );
  fp.vehicleHeadlightTarget.updateMatrixWorld();

  const shouldLight =
    internal.manualHeadlightOverride !== null
      ? internal.manualHeadlightOverride
      : shouldVehicleHeadlightBeOnImpl(fp);
  fp.isVehicleHeadlightOn = shouldLight;
  fp.vehicleHeadlight.visible = shouldLight;
  fp.vehicleHeadlight.intensity = shouldLight ? 4.5 : 0.0;
  if (fp.activeVehicleVisual) {
    fp.activeVehiclePhysics.applyToVisual(fp.activeVehicleVisual, shouldLight);
  }
}

export function solveFpMovementViaWasmImpl(params: {
  x: number;
  y: number;
  z: number;
  velY: number;
  heading: number;
  speed: number;
  wishFwd: number;
  wishRight: number;
  wishSteer: number;
  dtSec: number;
  eyeHeight?: number;
  playerRadius?: number;
  mapSize?: number;
  xRayGhost?: boolean;
  jumpPressed?: boolean;
  drivingMode?: boolean;
  useTerrain?: boolean;
  obbs?: ReadonlyArray<{
    cx: number;
    cz: number;
    halfW: number;
    halfD: number;
    yaw: number;
    minY: number;
    maxY: number;
    hasDoorway?: boolean;
  }>;
}): {
  x: number;
  y: number;
  z: number;
  velY: number;
  heading: number;
  speed: number;
  pitch: number;
  roll: number;
  collided: boolean;
} | null {
  const inst = WasmCoreBridge.getShared();
  if (!inst || typeof inst.exports.spring_kin_solve_fp !== 'function') {
    return null;
  }
  const ex = inst.exports;
  if (params.obbs) {
    ex.spring_kin_reset_obbs();
    const limit = Math.min(512, params.obbs.length);
    for (let i = 0; i < limit; i++) {
      const o = params.obbs[i];
      ex.spring_kin_add_obb(
        o.cx,
        o.cz,
        o.halfW,
        o.halfD,
        o.yaw,
        o.minY,
        o.maxY,
        o.hasDoorway ? 1 : 0
      );
    }
  }
  ex.spring_kin_solve_fp(
    params.x,
    params.y,
    params.z,
    params.velY,
    params.heading,
    params.speed,
    params.wishFwd,
    params.wishRight,
    params.wishSteer,
    params.dtSec,
    params.eyeHeight ?? 1.68,
    params.playerRadius ?? 0.42,
    params.mapSize ?? 400,
    params.xRayGhost ? 1 : 0,
    params.jumpPressed ? 1 : 0,
    params.drivingMode ? 1 : 0,
    params.useTerrain ? 1 : 0
  );
  return {
    x: ex.spring_kin_fp_x(),
    y: ex.spring_kin_fp_y(),
    z: ex.spring_kin_fp_z(),
    velY: ex.spring_kin_fp_vel_y(),
    heading: ex.spring_kin_fp_heading(),
    speed: ex.spring_kin_fp_speed(),
    pitch: ex.spring_kin_fp_pitch(),
    roll: ex.spring_kin_fp_roll(),
    collided: ex.spring_kin_fp_collided() !== 0,
  };
}
