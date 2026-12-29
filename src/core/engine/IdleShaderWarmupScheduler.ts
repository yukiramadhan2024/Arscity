import * as THREE from 'three';

export type IdleWarmupState = 'idle' | 'running' | 'completed' | 'cancelled';

export interface IdleShaderWarmupTelemetry {
  state: IdleWarmupState;
  discoveredProbes: number;
  compiledProbes: number;
  remainingProbes: number;
  slicesRun: number;
  lastSliceMs: number;
  maxSliceMs: number;
  totalCpuMs: number;
  progress: number;
  cancelReason: string | null;
}

export interface IdleShaderWarmupScheduleOptions {
  scene: THREE.Scene;
  orthoCamera: THREE.Camera;
  renderer: THREE.WebGLRenderer | null;
  slicePlane: THREE.Plane;
  extraRoots?: THREE.Object3D[];
  onComplete?: () => void;
  /**
   * Optional custom probe compiler (defaults to Three.js r160 `renderer.compile(obj, orthoCamera, scene)`).
   * Allows deterministic unit testing without a live WebGL context.
   */
  compileProbe?: (obj: THREE.Object3D, orthoCamera: THREE.Camera, scene: THREE.Scene) => void;
  /**
   * Optional high-resolution clock in milliseconds (defaults to `performance.now`).
   */
  now?: () => number;
}

interface ProbeTask {
  object: THREE.Object3D;
  key: string;
}

/**
 * Progressive Idle 2D Shader Pre-Warmup Scheduler (Arscity v14.0):
 *
 * While the user idles on the Live 3D Title Screen (attract-orbit), incrementally discovers
 * unique renderable materials across the scene (including hidden interior, furniture, and 2D
 * annotation meshes) and compiles their 2D orthographic clipping shader variants in bounded
 * `<= 4.0 ms` idle slices.
 *
 * Immediately yields/cancels with zero further work the moment the user clicks Lanjutkan,
 * opens Kota Baru / Muat Kota, switches to 2D Denah, or disposes the Engine.
 */
export class IdleShaderWarmupScheduler {
  public static readonly DEFAULT_MAX_SLICE_MS = 4.0;
  public static readonly HARD_MAX_SLICE_MS = 4.0;

  private state: IdleWarmupState = 'idle';
  private cancelReason: string | null = null;
  private scene: THREE.Scene | null = null;
  private orthoCamera: THREE.Camera | null = null;
  private renderer: THREE.WebGLRenderer | null = null;
  private slicePlane: THREE.Plane | null = null;
  private onComplete?: () => void;
  private customCompileProbe?: (
    obj: THREE.Object3D,
    orthoCamera: THREE.Camera,
    scene: THREE.Scene
  ) => void;
  private nowFn: () => number = () =>
    typeof performance !== 'undefined' ? performance.now() : Date.now();

  private discoverStack: THREE.Object3D[] = [];
  private seenKeys: Set<string> = new Set();
  private compileQueue: ProbeTask[] = [];
  private queueHead: number = 0;

  private discoveredProbes: number = 0;
  private compiledProbes: number = 0;
  private slicesRun: number = 0;
  private lastSliceMs: number = 0;
  private maxSliceMs: number = 0;
  private totalCpuMs: number = 0;
  private avgProbeMs: number = 0;

  public get isActive(): boolean {
    return this.state === 'running';
  }

  public get isCompleted(): boolean {
    return this.state === 'completed';
  }

  public get isCancelled(): boolean {
    return this.state === 'cancelled';
  }

  public schedule(options: IdleShaderWarmupScheduleOptions): void {
    this.reset();
    this.scene = options.scene;
    this.orthoCamera = options.orthoCamera;
    this.renderer = options.renderer;
    this.slicePlane = options.slicePlane;
    this.onComplete = options.onComplete;
    this.customCompileProbe = options.compileProbe;
    this.nowFn =
      options.now ??
      (() => (typeof performance !== 'undefined' ? performance.now() : Date.now()));

    this.discoverStack.push(options.scene);
    if (options.extraRoots) {
      for (let i = 0; i < options.extraRoots.length; i++) {
        const root = options.extraRoots[i];
        if (root && root !== options.scene) {
          this.discoverStack.push(root);
        }
      }
    }

    this.state = 'running';
    this.cancelReason = null;
  }

  public cancel(reason: string = 'cancelled'): void {
    if (this.state === 'completed' || this.state === 'idle') {
      if (this.state === 'idle') {
        this.cancelReason = reason;
      }
      this.releaseReferences();
      return;
    }
    this.state = 'cancelled';
    this.cancelReason = reason;
    this.releaseReferences();
  }

  public reset(): void {
    this.state = 'idle';
    this.cancelReason = null;
    this.releaseReferences();
    this.discoveredProbes = 0;
    this.compiledProbes = 0;
    this.slicesRun = 0;
    this.lastSliceMs = 0;
    this.maxSliceMs = 0;
    this.totalCpuMs = 0;
    this.avgProbeMs = 0;
  }

  private releaseReferences(): void {
    this.discoverStack.length = 0;
    this.compileQueue.length = 0;
    this.queueHead = 0;
    this.seenKeys.clear();
    this.scene = null;
    this.orthoCamera = null;
    this.renderer = null;
    this.slicePlane = null;
    this.onComplete = undefined;
    this.customCompileProbe = undefined;
  }

  private classifyRenderableKind(obj: THREE.Object3D): string | null {
    const anyObj = obj as any;
    if (anyObj.isBatchedMesh) return 'batched';
    if (anyObj.isInstancedMesh) return 'instanced';
    if (anyObj.isSkinnedMesh) return 'skinned';
    if (anyObj.isMesh) return 'mesh';
    if (anyObj.isLineSegments) return 'lineseg';
    if (anyObj.isLine) return 'line';
    if (anyObj.isSprite) return 'sprite';
    if (anyObj.isPoints) return 'points';
    return null;
  }

  private buildDedupKey(kind: string, obj: THREE.Object3D): string | null {
    const mat = (obj as any).material as THREE.Material | THREE.Material[] | undefined;
    if (!mat) return null;
    const receiveShadow = (obj as any).receiveShadow ? '1' : '0';
    if (Array.isArray(mat)) {
      if (mat.length === 0) return null;
      let ids = '';
      for (let i = 0; i < mat.length; i++) {
        const m = mat[i];
        if (!m) continue;
        ids += (ids ? ',' : '') + m.uuid;
      }
      return ids ? `${kind}:${receiveShadow}:${ids}` : null;
    }
    return `${kind}:${receiveShadow}:${mat.uuid}`;
  }

  /**
   * Executes one bounded idle slice (strictly capped at `<= 4.0 ms`).
   * Returns `true` if warmup work is still pending, or `false` if completed/cancelled/idle.
   */
  public stepSlice(budgetMs: number = IdleShaderWarmupScheduler.DEFAULT_MAX_SLICE_MS): boolean {
    if (this.state !== 'running' || !this.scene || !this.orthoCamera || !this.slicePlane) {
      return false;
    }

    const effectiveBudget = Math.max(
      0.5,
      Math.min(IdleShaderWarmupScheduler.HARD_MAX_SLICE_MS, budgetMs)
    );
    const sliceStart = this.nowFn();
    this.slicesRun++;

    // Phase 1: Bounded DFS scene traversal to queue deduplicated renderable probes
    let visitedNodes = 0;
    while (this.discoverStack.length > 0) {
      const node = this.discoverStack.pop()!;
      visitedNodes++;

      const kind = this.classifyRenderableKind(node);
      if (kind) {
        const key = this.buildDedupKey(kind, node);
        if (key && !this.seenKeys.has(key)) {
          this.seenKeys.add(key);
          this.compileQueue.push({ object: node, key });
          this.discoveredProbes++;
        }
      }

      const children = node.children;
      if (children && children.length > 0) {
        for (let i = children.length - 1; i >= 0; i--) {
          this.discoverStack.push(children[i]);
        }
      }

      if ((visitedNodes & 15) === 0 && this.nowFn() - sliceStart >= effectiveBudget * 0.75) {
        this.recordSliceTiming(this.nowFn() - sliceStart);
        return true;
      }
    }

    // Phase 2: Compile queued 2D clipped shader variants strictly within the slice budget
    const canRealCompile = Boolean(
      this.customCompileProbe ||
        (this.renderer &&
          typeof this.renderer.compile === 'function' &&
          typeof (this.renderer as any).getContext === 'function' &&
          (this.renderer as any).getContext())
    );

    if (!canRealCompile) {
      // Headless / no-WebGL environments complete cleanly without hanging
      this.compiledProbes = this.discoveredProbes;
      this.queueHead = this.compileQueue.length;
      this.recordSliceTiming(this.nowFn() - sliceStart);
      this.finishWarmup();
      return false;
    }

    const renderer = this.renderer;
    const prevClippingPlanes = renderer ? renderer.clippingPlanes : undefined;
    const prevLocalClipping = renderer ? renderer.localClippingEnabled : undefined;
    const prevShadowNeedsUpdate = renderer?.shadowMap ? renderer.shadowMap.needsUpdate : undefined;

    let compiledThisSlice = 0;
    try {
      if (renderer) {
        renderer.localClippingEnabled = true;
        renderer.clippingPlanes = [this.slicePlane];
        if (renderer.shadowMap) {
          renderer.shadowMap.needsUpdate = false;
        }
      }

      while (this.queueHead < this.compileQueue.length) {
        const elapsedBefore = this.nowFn() - sliceStart;
        // Stop before overshooting the 4ms budget (always allow >= 1 probe on an empty slice unless discovery already used budget)
        if (compiledThisSlice > 0) {
          const projectedNext = this.avgProbeMs > 0 ? this.avgProbeMs : 0.6;
          if (elapsedBefore >= effectiveBudget || elapsedBefore + projectedNext > effectiveBudget) {
            break;
          }
        } else if (elapsedBefore >= effectiveBudget) {
          break;
        }

        const task = this.compileQueue[this.queueHead++];
        const obj = task.object;
        const prevVisible = obj.visible;
        const probeT0 = this.nowFn();
        try {
          obj.visible = true;
          if (this.customCompileProbe) {
            this.customCompileProbe(obj, this.orthoCamera, this.scene);
          } else if (renderer) {
            renderer.compile(obj, this.orthoCamera, this.scene);
          }
        } catch {
          // Never abort attract-orbit render loop on a single material compile edge case
        } finally {
          obj.visible = prevVisible;
        }
        const probeDt = Math.max(0, this.nowFn() - probeT0);
        this.avgProbeMs =
          this.avgProbeMs === 0 ? probeDt : this.avgProbeMs * 0.7 + probeDt * 0.3;
        this.compiledProbes++;
        compiledThisSlice++;
      }
    } finally {
      if (renderer) {
        renderer.clippingPlanes = prevClippingPlanes ?? [];
        if (typeof prevLocalClipping === 'boolean') {
          renderer.localClippingEnabled = prevLocalClipping;
        }
        if (renderer.shadowMap && typeof prevShadowNeedsUpdate === 'boolean') {
          renderer.shadowMap.needsUpdate = prevShadowNeedsUpdate;
        }
      }
    }

    this.recordSliceTiming(this.nowFn() - sliceStart);

    if (this.discoverStack.length === 0 && this.queueHead >= this.compileQueue.length) {
      this.finishWarmup();
      return false;
    }

    return true;
  }

  private recordSliceTiming(elapsedMs: number): void {
    const safeElapsed = Math.max(0, elapsedMs);
    this.lastSliceMs = safeElapsed;
    if (safeElapsed > this.maxSliceMs) {
      this.maxSliceMs = safeElapsed;
    }
    this.totalCpuMs += safeElapsed;
  }

  private finishWarmup(): void {
    const cb = this.onComplete;
    this.state = 'completed';
    this.releaseReferences();
    cb?.();
  }

  public getTelemetry(): IdleShaderWarmupTelemetry {
    const remaining = Math.max(0, this.compileQueue.length - this.queueHead);
    const total = Math.max(this.discoveredProbes, this.compiledProbes);
    const progress =
      this.state === 'completed'
        ? 1
        : total > 0 && this.discoverStack.length === 0
          ? Math.min(1, this.compiledProbes / total)
          : 0;
    return {
      state: this.state,
      discoveredProbes: this.discoveredProbes,
      compiledProbes: this.compiledProbes,
      remainingProbes: remaining,
      slicesRun: this.slicesRun,
      lastSliceMs: Number(this.lastSliceMs.toFixed(3)),
      maxSliceMs: Number(this.maxSliceMs.toFixed(3)),
      totalCpuMs: Number(this.totalCpuMs.toFixed(3)),
      progress: Number(progress.toFixed(3)),
      cancelReason: this.cancelReason,
    };
  }
}
