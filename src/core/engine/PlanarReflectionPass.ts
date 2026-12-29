import * as THREE from 'three';
import type { GraphicsQuality } from './GraphicsPresets';

export interface PlanarReflectionRenderOptions {
  renderer: THREE.WebGLRenderer;
  scene: THREE.Scene;
  camera: THREE.Camera;
  waterLevelY: number;
  hiddenObjects: THREE.Object3D[];
  onSyncSkyDome?: (cam: THREE.Camera) => void;
  /** Optional explicit world-space AABBs of reflective water/puddle surfaces for frustum & range culling */
  waterBounds?: readonly THREE.Box3[];
  /** Optional explicit reflective water objects (falls back to inspecting hiddenObjects water meshes) */
  waterObjects?: readonly THREE.Object3D[];
  /** Maximum distance (meters) from camera to nearest point on a water surface before skipping reflection */
  maxReflectionDistance?: number;
}

export interface PlanarReflectionStats {
  renderedPasses: number;
  skippedPasses: number;
  cullRate: number;
  lastSkippedReason: string | null;
}

export interface WaterVisibilityResult {
  visible: boolean;
  reason: string | null;
}

const REFLECTIVE_WATER_NAMES = new Set([
  'RiverWater',
  'LakeWaterMesh',
  'FloodWaterOverlayMesh',
  'RiverWaterPlane',
  'LakeWaterGroup',
]);

/**
 * PlanarReflectionPass (Arscity v10.0 Gate 3 + v14.0 Smart Frustum Culling)
 *
 * Renders a clipped, mirrored half-resolution reflection pass into a linear HDR
 * WebGLRenderTarget (LinearFilter) on `high` and `ultra` presets using Lengyel's
 * oblique near-plane frustum clipping (zero extra shader variants, zero clipping-plane
 * shader recompilation, positive determinant basis preserving FrontSide culling).
 *
 * Zero-Downgrade Smart Visibility Culling:
 * - Skips the duplicate mirrored scene render pass ONLY when no reflective water surface
 *   or puddle bounds intersect the camera frustum, or when water is disabled / out of range.
 * - Whenever ANY reflective water surface IS visible in the camera frustum, renders the
 *   full-fidelity planar reflection pass identically with 0% quality loss.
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
  private _renderedPasses: number = 0;
  private _skippedPasses: number = 0;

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
  private readonly _projScreenMatrix: THREE.Matrix4 = new THREE.Matrix4();
  private readonly _frustum: THREE.Frustum = new THREE.Frustum();
  private readonly _waterBox: THREE.Box3 = new THREE.Box3();
  private readonly _meshBox: THREE.Box3 = new THREE.Box3();
  private readonly _closestPt: THREE.Vector3 = new THREE.Vector3();
  private readonly _ndcCorner: THREE.Vector3 = new THREE.Vector3();
  private readonly _localizedWaterScratch: THREE.Mesh[] = [];
  private readonly _oceanPlaneScratch: THREE.Mesh[] = [];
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

  public get renderedPasses(): number {
    return this._renderedPasses;
  }

  public get skippedPasses(): number {
    return this._skippedPasses;
  }

  public getStats(): PlanarReflectionStats {
    const total = this._renderedPasses + this._skippedPasses;
    return {
      renderedPasses: this._renderedPasses,
      skippedPasses: this._skippedPasses,
      cullRate: total > 0 ? this._skippedPasses / total : 0,
      lastSkippedReason: this.lastSkippedReason,
    };
  }

  public resetStats(): void {
    this._renderedPasses = 0;
    this._skippedPasses = 0;
    this.renderCount = 0;
    this.lastRenderDrawCalls = 0;
    this.lastSkippedReason = null;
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
    renderedPasses: number;
    skippedPasses: number;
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
      renderedPasses: this._renderedPasses,
      skippedPasses: this._skippedPasses,
      lastRenderDrawCalls: this.lastRenderDrawCalls,
      lastSkippedReason: this.lastSkippedReason,
    };
  }

  private isObjectEffectivelyVisible(obj: THREE.Object3D): boolean {
    let cur: THREE.Object3D | null = obj;
    while (cur) {
      if (!cur.visible) return false;
      cur = cur.parent;
    }
    return true;
  }

  private isReflectiveWaterMesh(mesh: THREE.Mesh, explicitObjectSource: boolean): boolean {
    if (mesh.type === 'GridHelper' || mesh.type === 'LineSegments') return false;
    if (explicitObjectSource) return true;
    if (REFLECTIVE_WATER_NAMES.has(mesh.name)) return true;
    if (mesh.userData?.isReflectiveWater === true) return true;
    const mat = mesh.material;
    if (Array.isArray(mat)) {
      return mat.some((m) => Boolean(m?.userData?.hasPlanarReflectionWaterV10));
    }
    return Boolean(mat?.userData?.hasPlanarReflectionWaterV10);
  }

  private collectWaterMeshesFromRoot(
    root: THREE.Object3D,
    explicitObjectSource: boolean,
    localizedOut: THREE.Mesh[],
    oceanOut: THREE.Mesh[]
  ): void {
    const isOceanRoot = root.name === 'RiverWaterPlane';
    const isLakeGroup = root.name === 'LakeWaterGroup';
    if ((root as THREE.Mesh).isMesh) {
      const m = root as THREE.Mesh;
      if (this.isReflectiveWaterMesh(m, explicitObjectSource)) {
        if (isOceanRoot) {
          oceanOut.push(m);
        } else {
          localizedOut.push(m);
        }
      }
      return;
    }

    if (explicitObjectSource || isLakeGroup || REFLECTIVE_WATER_NAMES.has(root.name)) {
      for (let i = 0; i < root.children.length; i++) {
        this.collectWaterMeshesFromRoot(
          root.children[i],
          explicitObjectSource || isLakeGroup,
          localizedOut,
          oceanOut
        );
      }
    }
  }

  private testBoxInFrustumAndRange(
    box: THREE.Box3,
    cameraPos: THREE.Vector3,
    maxDistSq: number
  ): 'visible' | 'outside_frustum' | 'out_of_range' {
    if (box.isEmpty()) return 'outside_frustum';
    // Conservative 0.25m padding ensures grazing shorelines / waves never prematurely pop
    this._waterBox.copy(box).expandByScalar(0.25);
    if (!this._frustum.intersectsBox(this._waterBox)) {
      return 'outside_frustum';
    }
    this._waterBox.clampPoint(cameraPos, this._closestPt);
    if (this._closestPt.distanceToSquared(cameraPos) > maxDistSq) {
      return 'out_of_range';
    }
    return 'visible';
  }

  private testMeshInFrustumAndRange(
    mesh: THREE.Mesh,
    cameraPos: THREE.Vector3,
    maxDistSq: number
  ): 'visible' | 'outside_frustum' | 'out_of_range' {
    const geom = mesh.geometry;
    if (!geom) return 'outside_frustum';
    if (!geom.boundingBox) {
      geom.computeBoundingBox();
    }
    if (!geom.boundingBox || geom.boundingBox.isEmpty()) {
      return 'outside_frustum';
    }
    mesh.updateMatrixWorld(false);
    this._meshBox.copy(geom.boundingBox).applyMatrix4(mesh.matrixWorld);
    return this.testBoxInFrustumAndRange(this._meshBox, cameraPos, maxDistSq);
  }

  /**
   * Zero-downgrade smart visibility check: tests whether ANY reflective water surface
   * or puddle intersects the perspective camera frustum within effective reflection range.
   * Pure math helper (zero per-frame heap allocations, directly unit-testable without WebGL).
   */
  public checkWaterVisibility(
    camera: THREE.PerspectiveCamera,
    waterLevelY: number,
    hiddenObjects?: readonly THREE.Object3D[],
    waterBounds?: readonly THREE.Box3[],
    waterObjects?: readonly THREE.Object3D[],
    maxReflectionDistance?: number
  ): WaterVisibilityResult {
    camera.updateMatrixWorld(false);
    camera.matrixWorldInverse.copy(camera.matrixWorld).invert();
    this._projScreenMatrix.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
    this._frustum.setFromProjectionMatrix(this._projScreenMatrix);

    const maxDist =
      Number.isFinite(maxReflectionDistance) && (maxReflectionDistance as number) > 0
        ? (maxReflectionDistance as number)
        : Math.max(camera.far, 1);
    const maxDistSq = maxDist * maxDist;

    // 1. Explicit world-space water / puddle AABBs (highest precision)
    if (waterBounds !== undefined) {
      if (waterBounds.length === 0) {
        return { visible: false, reason: 'no_water_bounds' };
      }
      let sawInFrustumButTooFar = false;
      for (let i = 0; i < waterBounds.length; i++) {
        const res = this.testBoxInFrustumAndRange(waterBounds[i], camera.position, maxDistSq);
        if (res === 'visible') {
          return { visible: true, reason: null };
        }
        if (res === 'out_of_range') {
          sawInFrustumButTooFar = true;
        }
      }
      return {
        visible: false,
        reason: sawInFrustumButTooFar ? 'water_out_of_range' : 'water_outside_frustum',
      };
    }

    // 2. Explicit waterObjects or reflective water meshes extracted from hiddenObjects
    const explicitSource = waterObjects !== undefined;
    const candidates = explicitSource ? waterObjects : hiddenObjects;

    if (candidates && candidates.length > 0) {
      this._localizedWaterScratch.length = 0;
      this._oceanPlaneScratch.length = 0;

      for (let i = 0; i < candidates.length; i++) {
        const obj = candidates[i];
        if (obj) {
          this.collectWaterMeshesFromRoot(
            obj,
            explicitSource,
            this._localizedWaterScratch,
            this._oceanPlaneScratch
          );
        }
      }

      const hasLocalized = this._localizedWaterScratch.length > 0;
      const hasOcean = this._oceanPlaneScratch.length > 0;

      if (hasLocalized || hasOcean) {
        let anyEnabledWater = false;
        let anyVisibleLocalized = false;
        let sawInFrustumButTooFar = false;

        for (let i = 0; i < this._localizedWaterScratch.length; i++) {
          const mesh = this._localizedWaterScratch[i];
          if (!this.isObjectEffectivelyVisible(mesh)) continue;
          anyEnabledWater = true;
          anyVisibleLocalized = true;
          const res = this.testMeshInFrustumAndRange(mesh, camera.position, maxDistSq);
          if (res === 'visible') {
            return { visible: true, reason: null };
          }
          if (res === 'out_of_range') {
            sawInFrustumButTooFar = true;
          }
        }

        // Test Terrain.waterMesh (`RiverWaterPlane`) when no higher-elevation localized water supersedes it
        for (let i = 0; i < this._oceanPlaneScratch.length; i++) {
          const planeMesh = this._oceanPlaneScratch[i];
          if (!this.isObjectEffectivelyVisible(planeMesh)) continue;
          planeMesh.updateMatrixWorld(false);
          const planeWorldY = planeMesh.matrixWorld.elements[13];
          if (anyVisibleLocalized && Math.abs(planeWorldY - waterLevelY) > 0.35) {
            continue;
          }
          anyEnabledWater = true;
          const res = this.testMeshInFrustumAndRange(planeMesh, camera.position, maxDistSq);
          if (res === 'visible') {
            return { visible: true, reason: null };
          }
          if (res === 'out_of_range') {
            sawInFrustumButTooFar = true;
          }
        }

        if (!anyEnabledWater) {
          return { visible: false, reason: 'water_disabled' };
        }
        return {
          visible: false,
          reason: sawInFrustumButTooFar ? 'water_out_of_range' : 'water_outside_frustum',
        };
      }

      if (explicitSource) {
        return { visible: false, reason: 'water_disabled' };
      }
    } else if (explicitSource) {
      return { visible: false, reason: 'water_disabled' };
    }

    // 3. Fallback when caller passed no explicit water bounds or water meshes:
    // Verify the horizontal mirror plane y = waterLevelY actually intersects the camera frustum
    // (skips when camera is pitched upward at the sky with all far corners strictly above water).
    const verticalDist = camera.position.y - waterLevelY;
    if (verticalDist > maxDist) {
      return { visible: false, reason: 'water_out_of_range' };
    }

    let minFarCornerY = Infinity;
    for (let sx = -1; sx <= 1; sx += 2) {
      for (let sy = -1; sy <= 1; sy += 2) {
        this._ndcCorner.set(sx, sy, 1.0).unproject(camera);
        if (this._ndcCorner.y < minFarCornerY) {
          minFarCornerY = this._ndcCorner.y;
        }
      }
    }
    if (minFarCornerY > waterLevelY + 0.25) {
      return { visible: false, reason: 'water_outside_frustum' };
    }

    return { visible: true, reason: null };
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
    this._skippedPasses++;
  }

  /**
   * Executes the planar reflection render pass into `this.renderTarget`.
   * Skips cleanly when no reflective water intersects the camera frustum or water is out of range.
   * Returns true if a fresh full-fidelity reflection texture was rendered.
   */
  public render(options: PlanarReflectionRenderOptions): boolean {
    const {
      renderer,
      scene,
      camera,
      waterLevelY,
      hiddenObjects,
      onSyncSkyDome,
      waterBounds,
      waterObjects,
      maxReflectionDistance,
    } = options;

    if (!this.enabled || !this.renderTarget) {
      this.skipFrame('disabled_by_quality');
      return false;
    }

    const perspCam = camera as THREE.PerspectiveCamera;
    if (!perspCam || !perspCam.isPerspectiveCamera) {
      this.skipFrame('non_perspective_camera');
      return false;
    }

    if (perspCam.position.y <= waterLevelY + 0.06) {
      this.skipFrame('camera_below_water');
      return false;
    }

    const visibility = this.checkWaterVisibility(
      perspCam,
      waterLevelY,
      hiddenObjects,
      waterBounds,
      waterObjects,
      maxReflectionDistance
    );
    if (!visibility.visible) {
      this.skipFrame(visibility.reason || 'water_outside_frustum');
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
      this._renderedPasses++;
      this.renderCount = this._renderedPasses;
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
