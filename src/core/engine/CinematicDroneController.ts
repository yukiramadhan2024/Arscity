import * as THREE from 'three';
import { BuildingManager } from '../../buildings/BuildingManager';

export interface TourWaypoint {
  position: THREE.Vector3;
  lookAt: THREE.Vector3;
  name: string;
}

export type CinematicPresetType = 'landmark_tour' | 'cinematic_orbit' | 'vehicle_chase';

export interface ChaseVehicleSnapshot {
  id: number;
  position: THREE.Vector3;
  headingYaw: number;
  currentSpeed: number;
}

export interface SerializedCinematicKeyframe {
  id: string;
  name: string;
  position: [number, number, number];
  quaternion: [number, number, number, number];
  fov: number;
  lens: DslrLensType;
  timeOfDay: number;
}

export interface DroneTourState {
  isActive: boolean;
  progress: number; // 0.0 to 1.0
  currentWaypointName: string;
  isPaused: boolean;
  speed: number;
  subMode?: 'free_fly' | 'tour_auto' | 'custom_tour' | 'cinematic_orbit' | 'vehicle_chase';
  activePreset?: CinematicPresetType | null;
  keyframeCount?: number;
}

export type DslrLensType = '24mm' | '35mm' | '50mm' | '85mm';

export const DSLR_LENS_MAP: Record<DslrLensType, { name: string; fov: number; desc: string }> = {
  '24mm': { name: '24mm Wide Angle', fov: 84, desc: 'Lensa lanskap sudut lebar untuk menangkap seluruh kawasan kota' },
  '35mm': { name: '35mm Street & Architecture', fov: 63, desc: 'Lensa dokumentasi arsitektur dan ruang publik' },
  '50mm': { name: '50mm Standard', fov: 40, desc: 'Lensa standar natural mirip perspektif mata manusia' },
  '85mm': { name: '85mm Telephoto', fov: 28, desc: 'Lensa telefoto untuk detail fasad dan kompresi kedalaman' }
};

export interface CustomKeyframe {
  id: string;
  name: string;
  position: THREE.Vector3;
  rotation: THREE.Euler;
  quaternion: THREE.Quaternion;
  fov: number;
  lens: DslrLensType;
  timeOfDay: number;
}

export class CinematicDroneController {
  private camera: THREE.PerspectiveCamera;
  private renderer: THREE.WebGLRenderer;
  private buildingManager: BuildingManager;

  public isActive: boolean = false;
  public isPaused: boolean = false;
  public progress: number = 0; // 0 to 1
  public tourDurationSec: number = 45; // seconds for a complete loop
  public subMode: 'free_fly' | 'tour_auto' | 'custom_tour' | 'cinematic_orbit' | 'vehicle_chase' = 'free_fly';
  public activePreset: CinematicPresetType | null = null;

  private splineCurve: THREE.CatmullRomCurve3 | null = null;
  private waypoints: TourWaypoint[] = [];

  // Orbit Sinematik preset state
  private orbitCenter: THREE.Vector3 = new THREE.Vector3(0, 4, 0);
  private orbitRadius: number = 72;
  private orbitHeight: number = 26;

  // Vehicle Chase Cam preset state
  private vehicleProvider: (() => ReadonlyArray<ChaseVehicleSnapshot>) | null = null;
  private chaseTargetVehicleId: number | null = null;
  private chaseElapsedS: number = 0;
  private readonly _chaseDesiredPos: THREE.Vector3 = new THREE.Vector3();
  private readonly _chaseLookPos: THREE.Vector3 = new THREE.Vector3();

  // Custom Keyframe Sequencer
  public customKeyframes: CustomKeyframe[] = [];

  // MediaRecorder video capture
  private mediaRecorder: MediaRecorder | null = null;
  private recordedChunks: Blob[] = [];
  public isRecording: boolean = false;
  public recordingSeconds: number = 0;
  private recordingIntervalId: number | null = null;

  // DSLR Photo Mode
  public currentLens: DslrLensType = '50mm';
  private savedFov: number = 45;

  // Reusable scratch vectors to eliminate 60fps render loop GC pressure
  private readonly _scratchCamPos: THREE.Vector3 = new THREE.Vector3();
  private readonly _scratchTangent: THREE.Vector3 = new THREE.Vector3();
  private readonly _scratchLookTarget: THREE.Vector3 = new THREE.Vector3();

  // Callbacks
  public onStateChanged?: (state: DroneTourState) => void;
  public onRecordingStateChanged?: (isRecording: boolean, seconds: number) => void;
  public onTimeOfDayInterpolated?: (hour: number) => void;

  constructor(
    camera: THREE.PerspectiveCamera,
    renderer: THREE.WebGLRenderer,
    buildingManager: BuildingManager
  ) {
    this.camera = camera;
    this.renderer = renderer;
    this.buildingManager = buildingManager;
  }

  // =========================================================================
  // CUSTOM KEYFRAME TOUR DIRECTOR
  // =========================================================================

  public addKeyframe(nameOrFov?: string | number, timeOfDay: number = 12): CustomKeyframe {
    const isFov = typeof nameOrFov === 'number';
    const name = !isFov && typeof nameOrFov === 'string' ? nameOrFov : `Titik ${this.customKeyframes.length + 1}`;
    const fov = isFov ? nameOrFov : this.camera.fov;
    const kf: CustomKeyframe = {
      id: `kf_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`,
      name,
      position: this.camera.position.clone(),
      rotation: this.camera.rotation.clone(),
      quaternion: this.camera.quaternion.clone(),
      fov,
      lens: this.currentLens,
      timeOfDay
    };
    this.customKeyframes.push(kf);
    this.emitState();
    return kf;
  }

  public removeKeyframe(target: string | number): void {
    if (typeof target === 'number') {
      this.customKeyframes.splice(target, 1);
    } else {
      this.customKeyframes = this.customKeyframes.filter((k) => k.id !== target);
    }
    this.emitState();
  }

  public clearKeyframes(): void {
    this.customKeyframes = [];
    this.emitState();
  }

  public getKeyframes(): CustomKeyframe[] {
    return [...this.customKeyframes];
  }

  public serializeKeyframes(): SerializedCinematicKeyframe[] {
    return this.customKeyframes.map((k) => ({
      id: k.id,
      name: k.name,
      position: [k.position.x, k.position.y, k.position.z],
      quaternion: [k.quaternion.x, k.quaternion.y, k.quaternion.z, k.quaternion.w],
      fov: k.fov,
      lens: k.lens,
      timeOfDay: k.timeOfDay,
    }));
  }

  public loadKeyframes(serialized: ReadonlyArray<SerializedCinematicKeyframe>): void {
    this.customKeyframes = [];
    for (const item of serialized) {
      if (!item || !Array.isArray(item.position) || item.position.length !== 3) continue;
      const q =
        Array.isArray(item.quaternion) && item.quaternion.length === 4
          ? new THREE.Quaternion(item.quaternion[0], item.quaternion[1], item.quaternion[2], item.quaternion[3])
          : new THREE.Quaternion();
      const euler = new THREE.Euler().setFromQuaternion(q, 'YXZ');
      this.customKeyframes.push({
        id: item.id || `kf_${this.customKeyframes.length + 1}`,
        name: item.name || `Titik ${this.customKeyframes.length + 1}`,
        position: new THREE.Vector3(item.position[0], item.position[1], item.position[2]),
        rotation: euler,
        quaternion: q,
        fov: Number.isFinite(item.fov) ? item.fov : 40,
        lens: item.lens || '50mm',
        timeOfDay: Number.isFinite(item.timeOfDay) ? item.timeOfDay : 12,
      });
    }
    this.emitState();
  }

  public setVehicleProvider(provider: (() => ReadonlyArray<ChaseVehicleSnapshot>) | null): void {
    this.vehicleProvider = provider;
  }

  /**
   * Interactive Timeline Scrubber: evaluates Catmull-Rom position, Quaternion slerp rotation,
   * 24-85mm lens FOV, and solar timelapse at any normalized progress in [0, 1].
   */
  public scrubCustomTour(progress01: number): boolean {
    if (this.customKeyframes.length < 2) return false;
    const p = THREE.MathUtils.clamp(progress01, 0, 1);
    const points = this.customKeyframes.map((k) => k.position.clone());
    if (!this.splineCurve || this.subMode !== 'custom_tour') {
      this.splineCurve = new THREE.CatmullRomCurve3(points, false, 'catmullrom', 0.5);
    }
    this.progress = p;
    this.applyCustomTourFrame(p);
    this.emitState();
    return true;
  }

  private applyCustomTourFrame(progress01: number): void {
    if (this.customKeyframes.length < 2) return;
    const p = THREE.MathUtils.clamp(progress01, 0, 1);
    if (this.customKeyframes.length === 2) {
      this._scratchCamPos.lerpVectors(
        this.customKeyframes[0].position,
        this.customKeyframes[1].position,
        p
      );
    } else if (this.splineCurve) {
      this.splineCurve.getPointAt(p, this._scratchCamPos);
    } else {
      return;
    }
    this.camera.position.copy(this._scratchCamPos);

    const segCount = this.customKeyframes.length - 1;
    const t = p * segCount;
    const idx0 = Math.min(segCount, Math.floor(t));
    const idx1 = Math.min(segCount, idx0 + 1);
    const localT = t - idx0;

    const q0 = this.customKeyframes[idx0].quaternion;
    const q1 = this.customKeyframes[idx1].quaternion;
    this.camera.quaternion.slerpQuaternions(q0, q1, localT);

    const fov0 = this.customKeyframes[idx0].fov;
    const fov1 = this.customKeyframes[idx1].fov;
    this.camera.fov = THREE.MathUtils.lerp(fov0, fov1, localT);
    this.camera.updateProjectionMatrix();

    const tod0 = this.customKeyframes[idx0].timeOfDay ?? 12;
    const tod1 = this.customKeyframes[idx1].timeOfDay ?? 12;
    const currentHour = THREE.MathUtils.lerp(tod0, tod1, localT);
    if (this.onTimeOfDayInterpolated) {
      this.onTimeOfDayInterpolated(currentHour);
    }
  }

  public dispose(): void {
    this.stopTour();
    this.stopCustomTour();
    this.stopVideoRecording();
    this.customKeyframes = [];
  }

  public startCustomTour(durationSec: number = 30): boolean {
    if (this.customKeyframes.length < 2) {
      console.warn('[CinematicDrone] Minimal butuh 2 titik keyframe untuk memutar tur custom.');
      return false;
    }

    const points = this.customKeyframes.map((k) => k.position.clone());
    // Smooth Catmull-Rom 3D curve through all keyframe positions
    this.splineCurve = new THREE.CatmullRomCurve3(points, false, 'catmullrom', 0.5);

    this.subMode = 'custom_tour';
    this.tourDurationSec = Math.max(5, durationSec);
    this.isActive = true;
    this.isPaused = false;
    this.progress = 0;
    this.savedFov = this.camera.fov;

    this.emitState();
    return true;
  }

  public stopCustomTour(): void {
    this.stopTour();
    this.subMode = 'free_fly';
    this.emitState();
  }

  // =========================================================================
  // AUTOMATIC CITY LANDMARK TOUR
  // =========================================================================

  public generateTourPath(): void {
    const blds = Array.from(this.buildingManager.buildings.values());
    const rawPoints: THREE.Vector3[] = [];
    this.waypoints = [];

    if (blds.length >= 3) {
      const sortedBlds = [...blds].sort((a, b) => b.width * b.length - a.width * a.length);
      const selected = sortedBlds.slice(0, Math.min(8, sortedBlds.length));

      selected.forEach((bld, idx) => {
        const camPos = new THREE.Vector3(
          bld.position.x + Math.sin((idx * Math.PI) / 2) * 22,
          Math.max(14, bld.position.y + bld.floorCount * 3.5 + 8),
          bld.position.z + Math.cos((idx * Math.PI) / 2) * 22
        );
        rawPoints.push(camPos);
        this.waypoints.push({
          position: camPos,
          lookAt: bld.position.clone(),
          name: bld.name
        });
      });
    }

    if (rawPoints.length < 3) {
      const radius = 65;
      const height = 22;
      const count = 6;
      for (let i = 0; i < count; i++) {
        const theta = (i / count) * Math.PI * 2;
        const pt = new THREE.Vector3(
          Math.cos(theta) * radius,
          height + Math.sin(theta * 2) * 4,
          Math.sin(theta) * radius
        );
        rawPoints.push(pt);
        this.waypoints.push({
          position: pt,
          lookAt: new THREE.Vector3(0, 2, 0),
          name: `Panorama Sudut ${i + 1}`
        });
      }
    }

    this.splineCurve = new THREE.CatmullRomCurve3(rawPoints, true, 'catmullrom', 0.5);
  }

  public startTour(): void {
    this.generateTourPath();
    this.subMode = 'tour_auto';
    this.activePreset = 'landmark_tour';
    this.isActive = true;
    this.isPaused = false;
    this.progress = 0;
    this.savedFov = this.camera.fov || 45;
    this.emitState();
  }

  /**
   * Instant Preset 2: Orbit Sinematik (360-deg smooth low-altitude architectural orbital sweep).
   */
  public startCinematicOrbit(
    center?: THREE.Vector3,
    radius: number = 72,
    height: number = 26,
    durationSec: number = 32
  ): void {
    if (center) {
      this.orbitCenter.copy(center);
    } else {
      const blds = Array.from(this.buildingManager.buildings.values());
      if (blds.length > 0) {
        let sx = 0;
        let sz = 0;
        for (const b of blds) {
          sx += b.position.x;
          sz += b.position.z;
        }
        this.orbitCenter.set(sx / blds.length, 4, sz / blds.length);
      } else {
        this.orbitCenter.set(0, 4, 0);
      }
    }
    this.orbitRadius = Math.max(24, radius);
    this.orbitHeight = Math.max(8, height);
    this.tourDurationSec = Math.max(8, durationSec);
    this.subMode = 'cinematic_orbit';
    this.activePreset = 'cinematic_orbit';
    this.isActive = true;
    this.isPaused = false;
    this.progress = 0;
    this.savedFov = this.camera.fov || 45;
    this.emitState();
  }

  /**
   * Instant Preset 3: Vehicle Chase Cam (follows a live moving vehicle with smooth cinema damping).
   */
  public startVehicleChaseCam(
    providerOverride?: () => ReadonlyArray<ChaseVehicleSnapshot>
  ): boolean {
    if (providerOverride) {
      this.vehicleProvider = providerOverride;
    }
    const list = this.vehicleProvider ? this.vehicleProvider() : [];
    const active = list.find((v) => v.currentSpeed > 0.5) ?? list[0] ?? null;
    this.chaseTargetVehicleId = active ? active.id : null;
    this.chaseElapsedS = 0;
    this.subMode = 'vehicle_chase';
    this.activePreset = 'vehicle_chase';
    this.isActive = true;
    this.isPaused = false;
    this.progress = 0;
    this.savedFov = this.camera.fov || 45;
    this.emitState();
    return active !== null;
  }

  public stopTour(): void {
    this.isActive = false;
    this.isPaused = false;
    this.subMode = 'free_fly';
    this.activePreset = null;
    this.chaseTargetVehicleId = null;
    if (this.isRecording) {
      this.stopVideoRecording();
    }
    this.camera.fov = this.savedFov > 10 ? this.savedFov : 45;
    this.camera.updateProjectionMatrix();
    this.emitState();
  }

  public togglePause(): boolean {
    this.isPaused = !this.isPaused;
    this.emitState();
    return this.isPaused;
  }

  public setProgress(p: number): void {
    this.progress = THREE.MathUtils.clamp(p, 0, 1);
  }

  public update(deltaTime: number): void {
    if (!this.isActive || this.isPaused) return;

    const dt = Math.min(deltaTime, 0.1);

    if (this.subMode === 'cinematic_orbit') {
      this.progress = (this.progress + dt / Math.max(5, this.tourDurationSec)) % 1.0;
      const angle = this.progress * Math.PI * 2;
      const bobY = Math.sin(angle * 2) * 3.5;
      this.camera.position.set(
        this.orbitCenter.x + Math.cos(angle) * this.orbitRadius,
        this.orbitCenter.y + this.orbitHeight + bobY,
        this.orbitCenter.z + Math.sin(angle) * this.orbitRadius
      );
      this.camera.lookAt(this.orbitCenter);
      this.emitState();
      return;
    }

    if (this.subMode === 'vehicle_chase') {
      this.chaseElapsedS += dt;
      const vehicles = this.vehicleProvider ? this.vehicleProvider() : [];
      let target =
        this.chaseTargetVehicleId !== null
          ? vehicles.find((v) => v.id === this.chaseTargetVehicleId) ?? null
          : null;
      if (!target && vehicles.length > 0) {
        target = vehicles.find((v) => v.currentSpeed > 0.5) ?? vehicles[0];
        this.chaseTargetVehicleId = target.id;
      }

      if (target) {
        const fx = Math.sin(target.headingYaw);
        const fz = Math.cos(target.headingYaw);
        this._chaseDesiredPos.set(
          target.position.x - fx * 9.5,
          Math.max(2.6, target.position.y + 3.6),
          target.position.z - fz * 9.5
        );
        const lerpAlpha = 1 - Math.exp(-5.5 * Math.max(0.001, dt));
        this.camera.position.lerp(this._chaseDesiredPos, lerpAlpha);
        this._chaseLookPos.set(
          target.position.x + fx * 6.0,
          target.position.y + 1.4,
          target.position.z + fz * 6.0
        );
        this.camera.lookAt(this._chaseLookPos);
      } else {
        // Graceful fallback smooth street-level tracking glide when city has 0 active vehicles
        const a = this.chaseElapsedS * 0.25;
        this.camera.position.set(Math.cos(a) * 38, 6.5, Math.sin(a) * 38);
        this.camera.lookAt(0, 2.0, 0);
      }
      this.progress = (this.chaseElapsedS % 30) / 30;
      this.emitState();
      return;
    }

    if (!this.splineCurve) return;
    this.progress += dt / this.tourDurationSec;

    if (this.subMode === 'custom_tour') {
      if (this.progress >= 1.0) {
        this.progress = 1.0;
        this.applyCustomTourFrame(1.0);
        this.stopCustomTour();
        return;
      }
      this.applyCustomTourFrame(this.progress);
      this.emitState();
      return;
    }

    // Default Automatic Landmark Tour Loop
    if (this.progress > 1.0) {
      this.progress = 0.0;
    }

    this.splineCurve.getPointAt(this.progress, this._scratchCamPos);
    this.splineCurve.getTangentAt(this.progress, this._scratchTangent);

    this.camera.position.copy(this._scratchCamPos);

    this._scratchLookTarget.copy(this._scratchCamPos).addScaledVector(this._scratchTangent, 20);
    this._scratchLookTarget.y = Math.max(1.5, this._scratchLookTarget.y - 3.5);
    this.camera.lookAt(this._scratchLookTarget);

    this.emitState();
  }

  // =========================================================================
  // VIDEO RECORDING & DSLR PHOTO CAPTURE
  // =========================================================================

  public startVideoRecording(): boolean {
    if (this.isRecording || typeof window === 'undefined') return false;

    const canvas = this.renderer.domElement;
    const stream = canvas.captureStream ? canvas.captureStream(60) : null;
    if (!stream) {
      console.warn('[CinematicDrone] Canvas captureStream not supported in this browser.');
      return false;
    }

    try {
      const mimeTypes = ['video/webm;codecs=vp9', 'video/webm;codecs=vp8', 'video/webm'];
      const supportedMime = mimeTypes.find((m) => MediaRecorder.isTypeSupported(m)) || 'video/webm';

      this.recordedChunks = [];
      this.mediaRecorder = new MediaRecorder(stream, {
        mimeType: supportedMime,
        videoBitsPerSecond: 6_000_000
      });

      this.mediaRecorder.ondataavailable = (e) => {
        if (e.data && e.data.size > 0) {
          this.recordedChunks.push(e.data);
        }
      };

      this.mediaRecorder.onstop = () => {
        this.downloadRecordedVideo();
      };

      this.mediaRecorder.start(250);
      this.isRecording = true;
      this.recordingSeconds = 0;

      this.recordingIntervalId = window.setInterval(() => {
        this.recordingSeconds++;
        if (this.onRecordingStateChanged) {
          this.onRecordingStateChanged(this.isRecording, this.recordingSeconds);
        }
      }, 1000);

      if (this.onRecordingStateChanged) {
        this.onRecordingStateChanged(this.isRecording, this.recordingSeconds);
      }
      return true;
    } catch (err) {
      console.error('[CinematicDrone] Failed to start MediaRecorder:', err);
      return false;
    }
  }

  public stopVideoRecording(): void {
    if (!this.isRecording || !this.mediaRecorder) return;

    if (this.recordingIntervalId !== null) {
      clearInterval(this.recordingIntervalId);
      this.recordingIntervalId = null;
    }

    this.mediaRecorder.stop();
    this.isRecording = false;

    if (this.onRecordingStateChanged) {
      this.onRecordingStateChanged(this.isRecording, this.recordingSeconds);
    }
  }

  private downloadRecordedVideo(): void {
    if (this.recordedChunks.length === 0) return;

    const blob = new Blob(this.recordedChunks, { type: 'video/webm' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.style.display = 'none';
    a.href = url;
    a.download = `Arscity_Cinematic_Flythrough_${Date.now()}.webm`;
    document.body.appendChild(a);
    a.click();

    setTimeout(() => {
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
      this.recordedChunks = [];
    }, 1500);
  }

  public setDslrLens(lens: DslrLensType): void {
    this.currentLens = lens;
    const config = DSLR_LENS_MAP[lens];
    if (config) {
      this.camera.fov = config.fov;
      this.camera.updateProjectionMatrix();
    }
  }

  public capturePhoto(cityName: string = 'Arscity'): string {
    const dataUrl = this.renderer.domElement.toDataURL('image/png', 1.0);
    const a = document.createElement('a');
    a.href = dataUrl;
    a.download = `${cityName.replace(/\s+/g, '_')}_DSLR_${this.currentLens}_${Date.now()}.png`;
    document.body.appendChild(a);
    a.click();
    setTimeout(() => document.body.removeChild(a), 1000);
    return dataUrl;
  }

  private emitState(): void {
    if (this.onStateChanged) {
      let wpName = 'Drone Free-Fly';
      if (this.subMode === 'custom_tour') {
        const seg = Math.floor(this.progress * Math.max(1, this.customKeyframes.length));
        wpName = this.customKeyframes[seg]?.name ?? 'Tur Custom';
      } else if (this.subMode === 'tour_auto') {
        const activeIdx = Math.floor(this.progress * Math.max(1, this.waypoints.length));
        wpName = this.waypoints[activeIdx]?.name ?? 'Tur Landmark';
      } else if (this.subMode === 'cinematic_orbit') {
        wpName = 'Orbit Sinematik 360°';
      } else if (this.subMode === 'vehicle_chase') {
        wpName = 'Vehicle Chase Cam';
      }

      this.onStateChanged({
        isActive: this.isActive,
        progress: this.progress,
        currentWaypointName: wpName,
        isPaused: this.isPaused,
        speed: 1.0,
        subMode: this.subMode,
        activePreset: this.activePreset,
        keyframeCount: this.customKeyframes.length
      });
    }
  }
}
