import * as THREE from 'three';
import type { GraphicsQuality } from './GraphicsPresets';

export interface PlanarReflectionRenderOptions {
  renderer: THREE.WebGLRenderer;
  scene: THREE.Scene;
  camera: THREE.Camera;
  waterLevelY: number;
  hiddenObjects: THREE.Object3D[];
  onSyncSkyDome?: (cam: THREE.Camera) => void;
}

/**
 * PlanarReflectionPass (Arscity v10.0 Gate 3)
 *
 * Renders a clipped, mirrored half-resolution reflection pass into a linear HDR
 * WebGLRenderTarget (LinearFilter) on `high` and `ultra` presets using Lengyel's
 * oblique near-plane frustum clipping (zero extra shader variants, zero clipping-plane
 * shader recompilation, positive determinant basis preserving FrontSide culling).
 *
 * Cleanly disabled on `low` / `medium`, skipped in 2D Denah or when no visible water
 * exists in the scene.
 */
export class PlanarReflectionPass {
  public renderTarget: THREE.WebGLRenderTarget | null = null;
  public readonly virtualCamera: THREE.PerspectiveCamera;
  public readonly textureMatrix: THREE.Matrix4 = new THREE.Matrix4();

  private enabled: boolean = false;
  private quality: GraphicsQuality = 'high';
  private baseWidth: number = 1024;
  private baseHeight: number = 768;
  private lastWaterLevelY: number = -0.45;
  private activeStrength: number = 0.0;
  private lastRenderDrawCalls: number = 0;
  private lastSkippedReason: string | null = null;
  private renderCount: number = 0;

  // Scratch objects (0 per-frame heap allocations)
  private readonly _biasMatrix: THREE.Matrix4 = new THREE.Matrix4().set(
    0.5, 0.0, 0.0, 0.5,
    0.0, 0.5, 0.0, 0.5,
    0.0, 0.0, 0.5, 0.5,
    0.0, 0.0, 0.0, 1.0
  );
  private readonly _right: THREE.Vector3 = new THREE.Vector3();
  private readonly _up: THREE.Vector3 = new THREE.Vector3();
  private readonly _zAxis: THREE.Vector3 = new THREE.Vector3();
  private readonly _forward: THREE.Vector3 = new THREE.Vector3();
  private readonly _mirroredForward: THREE.Vector3 = new THREE.Vector3();
  private readonly _mirroredUp: THREE.Vector3 = new THREE.Vector3();
  private readonly _mirroredBack: THREE.Vector3 = new THREE.Vector3();
  private readonly _basisMat: THREE.Matrix4 = new THREE.Matrix4();
  private readonly _clipPlaneWorld: THREE.Plane = new THREE.Plane();
  private readonly _clipPlaneView: THREE.Plane = new THREE.Plane();
  private readonly _clipVec: THREE.Vector4 = new THREE.Vector4();
  private readonly _qVec: THREE.Vector4 = new THREE.Vector4();
  private readonly _invProj: THREE.Matrix4 = new THREE.Matrix4();
  private readonly _viewMatrixInverse: THREE.Matrix4 = new THREE.Matrix4();
  private readonly _fallbackTexture: THREE.DataTexture;

  constructor() {
    this.virtualCamera = new THREE.PerspectiveCamera(45, 16 / 9, 0.35, 3000);
    this.virtualCamera.name = 'PlanarReflectionVirtualCamera';

    // 1x1 neutral black fallback texture so water shaders always have a valid sampler binding
    const data = new Uint8Array([0, 0, 0, 255]);
    this._fallbackTexture = new THREE.DataTexture(data, 1, 1, THREE.RGBAFormat);
    this._fallbackTexture.minFilter = THREE.LinearFilter;
    this._fallbackTexture.magFilter = THREE.LinearFilter;
    this._fallbackTexture.needsUpdate = true;
  }

  public isEnabledForQuality(quality: GraphicsQuality): boolean {
    return quality === 'high' || quality === 'ultra';
  }

  public configure(quality: GraphicsQuality, width: number, height: number): boolean {
    this.quality = quality;
    const safeW = Math.max(64, Math.floor(Number.isFinite(width) ? width : 1024));
    const safeH = Math.max(64, Math.floor(Number.isFinite(height) ? height : 768));
    this.baseWidth = safeW;
    this.baseHeight = safeH;

    if (!this.isEnabledForQuality(quality)) {
      this.enabled = false;
      this.activeStrength = 0.0;
      this.disposeRenderTarget();
      return false;
    }

    const scale = quality === 'ultra' ? 0.55 : 0.45;
    const maxW = quality === 'ultra' ? 1024 : 768;
    const maxH = quality === 'ultra' ? 576 : 432;
    const rtW = Math.max(128, Math.min(maxW, Math.round(safeW * scale)));
    const rtH = Math.max(128, Math.min(maxH, Math.round(safeH * scale)));

    if (
      !this.renderTarget ||
      this.renderTarget.width !== rtW ||
      this.renderTarget.height !== rtH
    ) {
      this.disposeRenderTarget();
      this.renderTarget = new THREE.WebGLRenderTarget(rtW, rtH, {
        minFilter: THREE.LinearFilter,
        magFilter: THREE.LinearFilter,
        format: THREE.RGBAFormat,
        type: THREE.HalfFloatType,
        depthBuffer: true,
        stencilBuffer: false,
      });
      this.renderTarget.texture.generateMipmaps = false;
      this.renderTarget.texture.name = 'Arscity_PlanarReflection_RT';
    }

    this.enabled = true;
    return true;
  }

  public setSize(width: number, height: number): void {
    if (!this.enabled) {
      this.baseWidth = Math.max(64, Math.floor(width));
      this.baseHeight = Math.max(64, Math.floor(height));
      return;
    }
    this.configure(this.quality, width, height);
  }

  public isEnabled(): boolean {
    return this.enabled && this.renderTarget !== null;
  }

  public getTexture(): THREE.Texture {
    return this.renderTarget ? this.renderTarget.texture : this._fallbackTexture;
  }

  public getActiveStrength(): number {
    return this.activeStrength;
  }

  public getWaterLevelY(): number {
    return this.lastWaterLevelY;
  }

  public getDiagnostics(): {
    enabled: boolean;
    quality: GraphicsQuality;
    width: number;
    height: number;
    waterLevelY: number;
    activeStrength: number;
    renderCount: number;
    lastRenderDrawCalls: number;
    lastSkippedReason: string | null;
  } {
    return {
      enabled: this.isEnabled(),
      quality: this.quality,
      width: this.renderTarget?.width ?? 0,
      height: this.renderTarget?.height ?? 0,
      waterLevelY: this.lastWaterLevelY,
      activeStrength: this.activeStrength,
      renderCount: this.renderCount,
      lastRenderDrawCalls: this.lastRenderDrawCalls,
      lastSkippedReason: this.lastSkippedReason,
    };
  }

  /**
   * Computes mirrored virtual camera pose + Lengyel oblique near-plane clip matrix
   * for a horizontal water mirror plane at `y = waterLevelY`.
   * Pure math helper (directly unit-testable without WebGL).
   */
  public syncMirroredCamera(mainCamera: THREE.PerspectiveCamera, waterLevelY: number): boolean {
    mainCamera.updateMatrixWorld(true);
    const eye = mainCamera.position;
    if (eye.y <= waterLevelY + 0.06) {
      return false;
    }

    this.lastWaterLevelY = waterLevelY;

    // Extract orthonormal basis [right, up, +Z(back)] from main camera world matrix
    mainCamera.matrixWorld.extractBasis(this._right, this._up, this._zAxis);
    this._forward.copy(this._zAxis).negate();

    // Mirror across y = waterLevelY while preserving positive determinant (det = +1):
    // right' = right, forward' = (fx, -fy, fz), up' = (-ux, uy, -uz)
    // Guaranteed: cross(forward', up') === right for every yaw, pitch, and roll!
    this._mirroredForward.set(this._forward.x, -this._forward.y, this._forward.z).normalize();
    this._mirroredUp.set(-this._up.x, this._up.y, -this._up.z).normalize();
    // Re-orthogonalize right and up' cleanly against numerical drift
    this._right.crossVectors(this._mirroredForward, this._mirroredUp).normalize();
    this._mirroredUp.crossVectors(this._right, this._mirroredForward).normalize();
    this._mirroredBack.copy(this._mirroredForward).negate();

    this.virtualCamera.position.set(eye.x, 2 * waterLevelY - eye.y, eye.z);
    this._basisMat.makeBasis(this._right, this._mirroredUp, this._mirroredBack);
    this.virtualCamera.quaternion.setFromRotationMatrix(this._basisMat);
    this.virtualCamera.fov = mainCamera.fov;
    this.virtualCamera.aspect = mainCamera.aspect;
    this.virtualCamera.near = mainCamera.near;
    this.virtualCamera.far = Math.min(mainCamera.far, 3600);
    this.virtualCamera.updateProjectionMatrix();
    this.virtualCamera.updateMatrixWorld(true);
    this.virtualCamera.matrixWorldInverse.copy(this.virtualCamera.matrixWorld).invert();

    // Build texture projection matrix BEFORE oblique near-plane tweak so clip.xy/clip.w stays exact
    this.textureMatrix.copy(this._biasMatrix);
    this.textureMatrix.multiply(this.virtualCamera.projectionMatrix);
    this.textureMatrix.multiply(this.virtualCamera.matrixWorldInverse);

    // Apply Lengyel's oblique near-plane clipping (clips geometry at/below y = waterLevelY + 0.025m with 0 shader recompiles!)
    this._clipPlaneWorld.set(new THREE.Vector3(0, 1, 0), -(waterLevelY + 0.025));
    this._viewMatrixInverse.copy(this.virtualCamera.matrixWorldInverse);
    this._clipPlaneView.copy(this._clipPlaneWorld).applyMatrix4(this._viewMatrixInverse);

    this._clipVec.set(
      this._clipPlaneView.normal.x,
      this._clipPlaneView.normal.y,
      this._clipPlaneView.normal.z,
      this._clipPlaneView.constant
    );

    const proj = this.virtualCamera.projectionMatrix;
    const e = proj.elements;
    this._invProj.copy(proj).invert();

    // Calculate clip-space corner point opposite the clipping plane
    this._qVec.set(
      Math.sign(this._clipVec.x),
      Math.sign(this._clipVec.y),
      1.0,
      1.0
    ).applyMatrix4(this._invProj);

    const denom = this._clipVec.dot(this._qVec);
    if (denom > 1e-4) {
      const scale = 2.0 / denom;
      // Only apply oblique tweak when camera is clearly above plane and scale is well-conditioned
      if (Number.isFinite(scale) && scale > 0 && scale < 250) {
        e[2] = this._clipVec.x * scale;
        e[6] = this._clipVec.y * scale;
        e[10] = this._clipVec.z * scale + 1.0;
        e[14] = this._clipVec.w * scale;
      }
    }

    return true;
  }

  public skipFrame(reason: string): void {
    this.activeStrength = 0.0;
    this.lastRenderDrawCalls = 0;
    this.lastSkippedReason = reason;
  }

  /**
   * Executes the planar reflection render pass into `this.renderTarget`.
   * Returns true if a fresh reflection texture was rendered.
   */
  public render(options: PlanarReflectionRenderOptions): boolean {
    const { renderer, scene, camera, waterLevelY, hiddenObjects, onSyncSkyDome } = options;

    if (!this.enabled || !this.renderTarget) {
      this.skipFrame('disabled_by_quality');
      return false;
    }

    const perspCam = camera as THREE.PerspectiveCamera;
    if (!perspCam || !perspCam.isPerspectiveCamera) {
      this.skipFrame('non_perspective_camera');
      return false;
    }

    if (!this.syncMirroredCamera(perspCam, waterLevelY)) {
      this.skipFrame('camera_below_water');
      return false;
    }

    // Save visibility state of water & helper meshes to prevent feedback loops
    const prevVisibility: boolean[] = new Array(hiddenObjects.length);
    for (let i = 0; i < hiddenObjects.length; i++) {
      prevVisibility[i] = hiddenObjects[i].visible;
      hiddenObjects[i].visible = false;
    }

    const prevRT = renderer.getRenderTarget();
    const prevShadowAuto = renderer.shadowMap.autoUpdate;
    const prevShadowNeeds = renderer.shadowMap.needsUpdate;
    const prevXr = renderer.xr.enabled;
    const prevAutoReset = renderer.info.autoReset;
    const callsBefore = renderer.info.render.calls;

    try {
      renderer.shadowMap.autoUpdate = false;
      renderer.shadowMap.needsUpdate = false;
      renderer.xr.enabled = false;
      renderer.info.autoReset = false;

      if (onSyncSkyDome) {
        onSyncSkyDome(this.virtualCamera);
      }

      renderer.setRenderTarget(this.renderTarget);
      renderer.clear(true, true, false);
      renderer.render(scene, this.virtualCamera);

      this.lastRenderDrawCalls = Math.max(0, renderer.info.render.calls - callsBefore);
      this.activeStrength = this.quality === 'ultra' ? 0.92 : 0.80;
      this.lastSkippedReason = null;
      this.renderCount++;
      return true;
    } catch {
      this.skipFrame('render_error');
      return false;
    } finally {
      renderer.setRenderTarget(prevRT);
      renderer.shadowMap.autoUpdate = prevShadowAuto;
      renderer.shadowMap.needsUpdate = prevShadowNeeds;
      renderer.xr.enabled = prevXr;
      renderer.info.autoReset = prevAutoReset;

      if (onSyncSkyDome) {
        onSyncSkyDome(camera);
      }

      for (let i = 0; i < hiddenObjects.length; i++) {
        hiddenObjects[i].visible = prevVisibility[i];
      }
    }
  }

  private disposeRenderTarget(): void {
    if (this.renderTarget) {
      this.renderTarget.dispose();
      this.renderTarget = null;
    }
  }

  public dispose(): void {
    this.enabled = false;
    this.activeStrength = 0.0;
    this.disposeRenderTarget();
    this._fallbackTexture.dispose();
  }
}
