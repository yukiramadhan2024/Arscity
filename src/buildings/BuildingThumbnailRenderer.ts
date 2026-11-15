import * as THREE from 'three';
import { BuildingCatalogRegistry } from './BuildingCatalogRegistry';
import { PrefabMeshBuilder } from './PrefabMeshBuilder';
import { BuildingInstance, PREFAB_CATALOG } from './PrefabTypes';
import { ProceduralTextureGen } from '../materials/ProceduralTextureGen';

const THUMB_WIDTH = 256;
const THUMB_HEIGHT = 168;
const PRIORITIZED_FRAME_BUDGET_MS = 14;
const BACKGROUND_FRAME_BUDGET_MS = 6;

/**
 * Offscreen WebGL 3D Thumbnail Renderer for Arscity Building Catalog.
 * Renders real 3D architectural geometry from PrefabMeshBuilder using a single
 * reusable offscreen WebGLRenderer + studio IBL + fitted isometric framing.
 */
class BuildingThumbnailRendererImpl {
  private cache = new Map<string, string>();
  private queue: string[] = [];
  private queuedSet = new Set<string>();
  private prioritizedSet = new Set<string>();
  private listeners = new Set<() => void>();
  private rafId: number | null = null;
  private notifyScheduled = false;

  private renderer: THREE.WebGLRenderer | null = null;
  private scene: THREE.Scene | null = null;
  private camera: THREE.PerspectiveCamera | null = null;
  private envTarget: THREE.WebGLRenderTarget | null = null;
  private groundShadowMesh: THREE.Mesh | null = null;
  private webglFailed = false;

  public getCached(id: string): string | null {
    return this.cache.get(id) ?? null;
  }

  public subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  private scheduleNotify(): void {
    if (this.notifyScheduled) return;
    this.notifyScheduled = true;
    const emit = () => {
      this.notifyScheduled = false;
      for (const listener of this.listeners) {
        try {
          listener();
        } catch {
          // Ignore individual listener errors
        }
      }
    };
    if (typeof requestAnimationFrame === 'function') {
      requestAnimationFrame(emit);
    } else {
      setTimeout(emit, 0);
    }
  }

  /**
   * Queues building preset IDs for progressive idle-budget 3D rendering.
   * Front-prioritizes IDs currently visible in the catalog carousel.
   */
  public enqueue(ids: string[], prioritize: boolean = false): void {
    if (this.webglFailed) return;
    if (typeof window === 'undefined' || typeof document === 'undefined') return;

    const toAdd: string[] = [];
    const toPromote = new Set<string>();
    for (const id of ids) {
      if (!id || this.cache.has(id)) continue;
      if (prioritize) {
        this.prioritizedSet.add(id);
      }
      if (this.queuedSet.has(id)) {
        if (prioritize) toPromote.add(id);
        continue;
      }
      if (!PREFAB_CATALOG[id] && !BuildingCatalogRegistry.getBuilding(id)) continue;
      this.queuedSet.add(id);
      toAdd.push(id);
    }

    if (toPromote.size > 0) {
      const seenPromoted = new Set<string>();
      const orderedPromoted: string[] = [];
      for (const id of ids) {
        if (toPromote.has(id) && !seenPromoted.has(id)) {
          seenPromoted.add(id);
          orderedPromoted.push(id);
        }
      }
      const rest = this.queue.filter((id) => !toPromote.has(id));
      this.queue = [...orderedPromoted, ...rest];
    }

    if (toAdd.length > 0) {
      if (prioritize) {
        this.queue = [...toAdd, ...this.queue];
      } else {
        this.queue.push(...toAdd);
      }
    }

    if (this.queue.length > 0) {
      this.scheduleBatch();
    }
  }

  /**
   * Synchronously renders a single preset thumbnail (useful in diagnostic capture scripts).
   */
  public renderImmediate(id: string): string | null {
    if (this.cache.has(id)) return this.cache.get(id)!;
    if (this.webglFailed) return null;
    if (!this.ensureContext()) return null;
    const dataUrl = this.renderPresetToDataUrl(id);
    if (dataUrl) {
      this.cache.set(id, dataUrl);
      this.queuedSet.delete(id);
      this.scheduleNotify();
    }
    return dataUrl;
  }

  private scheduleBatch(): void {
    if (this.rafId !== null) return;
    if (typeof requestAnimationFrame !== 'function') return;

    this.rafId = requestAnimationFrame(() => {
      this.rafId = null;
      this.processBatch();
    });
  }

  private processBatch(): void {
    if (this.queue.length === 0 || this.webglFailed) return;
    if (!this.ensureContext()) return;

    const startTime = typeof performance !== 'undefined' ? performance.now() : Date.now();
    let renderedCount = 0;

    while (this.queue.length > 0) {
      const id = this.queue.shift()!;
      const isPrioritized = this.prioritizedSet.delete(id);
      this.queuedSet.delete(id);

      if (this.cache.has(id)) continue;

      const dataUrl = this.renderPresetToDataUrl(id);
      if (dataUrl) {
        this.cache.set(id, dataUrl);
        renderedCount++;
      }

      const elapsed = (typeof performance !== 'undefined' ? performance.now() : Date.now()) - startTime;
      const maxBatch = isPrioritized ? 6 : 2;
      const budgetMs = isPrioritized ? PRIORITIZED_FRAME_BUDGET_MS : BACKGROUND_FRAME_BUDGET_MS;
      if (renderedCount >= maxBatch || elapsed >= budgetMs) {
        break;
      }
    }

    if (renderedCount > 0) {
      this.scheduleNotify();
    }

    if (this.queue.length > 0) {
      this.scheduleBatch();
    }
  }

  private ensureContext(): boolean {
    if (this.renderer && this.scene && this.camera) return true;
    if (this.webglFailed) return false;
    if (typeof document === 'undefined') return false;

    try {
      const canvas = document.createElement('canvas');
      canvas.width = THUMB_WIDTH;
      canvas.height = THUMB_HEIGHT;

      const renderer = new THREE.WebGLRenderer({
        canvas,
        alpha: true,
        antialias: true,
        preserveDrawingBuffer: true,
        powerPreference: 'default',
      });
      renderer.setPixelRatio(1);
      renderer.setSize(THUMB_WIDTH, THUMB_HEIGHT, false);
      renderer.outputColorSpace = THREE.SRGBColorSpace;
      renderer.toneMapping = THREE.ACESFilmicToneMapping;
      renderer.toneMappingExposure = 1.15;
      renderer.setClearColor(0x000000, 0);
      renderer.localClippingEnabled = true;
      renderer.clippingPlanes = [new THREE.Plane(new THREE.Vector3(0, 1, 0), 0.02)];

      const scene = new THREE.Scene();

      // Daylight sky PMREM environment so architectural glass and steel shimmer cleanly
      try {
        const pmrem = new THREE.PMREMGenerator(renderer);
        pmrem.compileEquirectangularShader();
        const envCanvas = document.createElement('canvas');
        envCanvas.width = 256;
        envCanvas.height = 128;
        const ctx = envCanvas.getContext('2d');
        if (ctx) {
          const grad = ctx.createLinearGradient(0, 0, 0, 128);
          grad.addColorStop(0.0, '#7FB5F2');
          grad.addColorStop(0.42, '#DCEEFF');
          grad.addColorStop(0.68, '#FFF4E0');
          grad.addColorStop(0.84, '#E2ECE9');
          grad.addColorStop(1.0, '#7D9979');
          ctx.fillStyle = grad;
          ctx.fillRect(0, 0, 256, 128);

          const tex = new THREE.CanvasTexture(envCanvas);
          tex.mapping = THREE.EquirectangularReflectionMapping;
          tex.colorSpace = THREE.SRGBColorSpace;
          this.envTarget = pmrem.fromEquirectangular(tex);
          scene.environment = this.envTarget.texture;
          tex.dispose();
        }
        pmrem.dispose();
      } catch {
        // Fallback to directional + hemisphere lighting only
      }

      // Clean 3-point architectural daylight studio rig
      const hemi = new THREE.HemisphereLight(0xf2f8ff, 0x8ea48d, 1.05);
      scene.add(hemi);

      const keyLight = new THREE.DirectionalLight(0xfff7ea, 1.9);
      keyLight.position.set(28, 42, 34);
      scene.add(keyLight);

      const fillRimLight = new THREE.DirectionalLight(0xbadcff, 0.78);
      fillRimLight.position.set(-26, 20, -22);
      scene.add(fillRimLight);

      // Subtle radial contact shadow disc under the building base
      const shadowTex = this.createContactShadowTexture();
      const shadowGeo = new THREE.PlaneGeometry(1, 1);
      shadowGeo.rotateX(-Math.PI * 0.5);
      const shadowMat = new THREE.MeshBasicMaterial({
        map: shadowTex,
        transparent: true,
        opacity: 0.34,
        depthWrite: false,
      });
      const groundShadow = new THREE.Mesh(shadowGeo, shadowMat);
      groundShadow.position.set(0, -0.005, 0);
      groundShadow.renderOrder = -1;
      scene.add(groundShadow);

      const camera = new THREE.PerspectiveCamera(30, THUMB_WIDTH / THUMB_HEIGHT, 0.2, 2000);

      this.renderer = renderer;
      this.scene = scene;
      this.camera = camera;
      this.groundShadowMesh = groundShadow;
      return true;
    } catch {
      this.webglFailed = true;
      return false;
    }
  }

  private createContactShadowTexture(): THREE.CanvasTexture {
    const c = document.createElement('canvas');
    c.width = 128;
    c.height = 128;
    const ctx = c.getContext('2d');
    if (ctx) {
      const grad = ctx.createRadialGradient(64, 64, 8, 64, 64, 62);
      grad.addColorStop(0.0, 'rgba(7, 45, 89, 0.65)');
      grad.addColorStop(0.55, 'rgba(7, 45, 89, 0.28)');
      grad.addColorStop(1.0, 'rgba(7, 45, 89, 0)');
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, 128, 128);
    }
    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    return tex;
  }

  private createDummyBuildingInstance(id: string): BuildingInstance | null {
    const catalogItem = BuildingCatalogRegistry.getBuilding(id);
    const preset = PREFAB_CATALOG[id];
    if (!catalogItem && !preset) return null;

    const width = preset?.defaultWidth ?? catalogItem?.defaultWidth ?? 10;
    const length = preset?.defaultLength ?? catalogItem?.defaultDepth ?? 10;
    const floorCount = preset?.defaultFloorCount ?? catalogItem?.defaultFloors ?? 1;
    const floorHeight = preset?.floorHeight ?? catalogItem?.floorHeight ?? 3.8;
    const roofType = preset?.defaultRoofType ?? catalogItem?.defaultRoofType ?? (catalogItem?.roofStyle as any) ?? 'hip';
    const roofOverhang = preset?.defaultRoofOverhang ?? catalogItem?.defaultOverhang ?? 1.0;
    const wallMaterial = preset?.defaultWallMaterial ?? catalogItem?.defaultWallMaterial ?? 'plaster';
    const wallColor = preset?.defaultWallColor ?? catalogItem?.defaultWallColor ?? '#f8fafc';
    const roofMaterial = preset?.defaultRoofMaterial ?? catalogItem?.defaultRoofMaterial ?? 'metal';
    const category = (preset?.category ?? catalogItem?.category ?? 'hunian') as BuildingInstance['category'];
    const name = preset?.name ?? catalogItem?.name ?? id;

    return {
      id: `thumb_${id}`,
      presetKey: id,
      name,
      category,
      position: new THREE.Vector3(0, 0, 0),
      rotationY: 0,
      width,
      length,
      floorCount,
      floorHeight,
      roofType,
      roofOverhang,
      wallMaterial,
      wallColor,
      roofMaterial,
    };
  }

  private renderPresetToDataUrl(id: string): string | null {
    if (!this.renderer || !this.scene || !this.camera) return null;

    const instance = this.createDummyBuildingInstance(id);
    if (!instance) return null;

    let group: THREE.Group | null = null;
    try {
      group = PrefabMeshBuilder.buildBuildingGroup(instance);

      // Keep building geometry + exterior details + interior through windows;
      // Hide underground foundation, LOD2 proxy, and external parking/yard aprons so the building fills the card.
      const lotContext = group.getObjectByName('LotGroundContextGroup');
      if (lotContext) lotContext.visible = false;
      const entrancePath = group.getObjectByName('EntrancePavingPath');
      if (entrancePath) entrancePath.visible = false;
      const subsurface = group.getObjectByName('SubsurfaceFoundation');
      if (subsurface) subsurface.visible = false;
      const lod2 = group.getObjectByName('LOD2MassingGroup');
      if (lod2) lod2.visible = false;

      group.updateMatrixWorld(true);

      // Compute tight above-ground bounding box using exterior shell + facade/roof props
      const box = new THREE.Box3();
      const exteriorShell = group.getObjectByName('ExteriorShell');
      const detailProps = group.getObjectByName('DetailPropsGroup');
      if (exteriorShell) box.expandByObject(exteriorShell);
      if (detailProps) box.expandByObject(detailProps);
      if (box.isEmpty()) {
        box.setFromObject(group);
      }
      if (box.isEmpty()) {
        return null;
      }

      // Ignore the -1.5m subsurface foundation skirt depth when framing camera
      box.min.y = Math.max(0, box.min.y);

      const size = box.getSize(new THREE.Vector3());
      const center = box.getCenter(new THREE.Vector3());

      // Fit subtle pedestal shadow underneath building footprint
      if (this.groundShadowMesh) {
        this.groundShadowMesh.position.set(center.x, -0.005, center.z);
        this.groundShadowMesh.scale.set(
          Math.max(4, size.x * 1.45),
          1,
          Math.max(4, size.z * 1.45)
        );
      }

      this.fitCameraToBox(this.camera, box, center, size);

      this.scene.add(group);
      this.renderer.render(this.scene, this.camera);

      const canvas = this.renderer.domElement;
      const webpUrl = canvas.toDataURL('image/webp', 0.90);
      if (webpUrl && webpUrl.startsWith('data:image/webp')) {
        return webpUrl;
      }
      return canvas.toDataURL('image/png');
    } catch {
      return null;
    } finally {
      if (group) {
        this.scene.remove(group);
        this.cleanupGroup(group);
      }
    }
  }

  private fitCameraToBox(
    camera: THREE.PerspectiveCamera,
    box: THREE.Box3,
    center: THREE.Vector3,
    size: THREE.Vector3
  ): void {
    const horizMax = Math.max(1, size.x, size.z);
    const tallRatio = size.y / horizMax;

    // Heroic architectural 3/4 view showing front (+Z) entrance & side (+X) elevation + roof profile
    const azimuth = THREE.MathUtils.degToRad(36);
    const elevation = tallRatio > 1.75
      ? THREE.MathUtils.degToRad(16)
      : tallRatio > 1.15
        ? THREE.MathUtils.degToRad(20)
        : THREE.MathUtils.degToRad(24);

    const viewDir = new THREE.Vector3(
      Math.sin(azimuth) * Math.cos(elevation),
      Math.sin(elevation),
      Math.cos(azimuth) * Math.cos(elevation)
    ).normalize();

    const forward = viewDir.clone().negate();
    const right = new THREE.Vector3().crossVectors(forward, new THREE.Vector3(0, 1, 0)).normalize();
    const up = new THREE.Vector3().crossVectors(right, forward).normalize();

    let minRx = Infinity;
    let maxRx = -Infinity;
    let minUy = Infinity;
    let maxUy = -Infinity;
    let minFz = Infinity;
    let maxFz = -Infinity;

    const corners = [
      new THREE.Vector3(box.min.x, box.min.y, box.min.z),
      new THREE.Vector3(box.min.x, box.min.y, box.max.z),
      new THREE.Vector3(box.min.x, box.max.y, box.min.z),
      new THREE.Vector3(box.min.x, box.max.y, box.max.z),
      new THREE.Vector3(box.max.x, box.min.y, box.min.z),
      new THREE.Vector3(box.max.x, box.min.y, box.max.z),
      new THREE.Vector3(box.max.x, box.max.y, box.min.z),
      new THREE.Vector3(box.max.x, box.max.y, box.max.z),
    ];

    for (const c of corners) {
      const rel = c.sub(center);
      const rx = rel.dot(right);
      const uy = rel.dot(up);
      const fz = rel.dot(forward);
      if (rx < minRx) minRx = rx;
      if (rx > maxRx) maxRx = rx;
      if (uy < minUy) minUy = uy;
      if (uy > maxUy) maxUy = uy;
      if (fz < minFz) minFz = fz;
      if (fz > maxFz) maxFz = fz;
    }

    const halfWidth = (maxRx - minRx) * 0.5;
    const halfHeight = (maxUy - minUy) * 0.5;
    const nearDepth = Math.max(0, -minFz);

    const fovRad = THREE.MathUtils.degToRad(camera.fov);
    const tanHalfY = Math.tan(fovRad * 0.5);
    const tanHalfX = tanHalfY * camera.aspect;
    const fillRatio = 0.86;

    const distY = halfHeight / (fillRatio * tanHalfY) + nearDepth;
    const distX = halfWidth / (fillRatio * tanHalfX) + nearDepth;
    const dist = Math.max(distX, distY, 4);

    camera.position.copy(center).addScaledVector(viewDir, dist);
    camera.lookAt(center);
    camera.near = Math.max(0.1, dist * 0.05);
    camera.far = dist * 4 + 200;
    camera.updateProjectionMatrix();
  }

  private cleanupGroup(group: THREE.Group): void {
    // Only dispose transient ground/apron geometries not cached in PrefabMeshBuilder.geometryCache.
    // Never dispose shared/cached geometries or singleton materials owned by MaterialLibrary.
    const disposableRoots = ['LotGroundContextGroup', 'EntrancePavingPath'];
    for (const rootName of disposableRoots) {
      const target = group.getObjectByName(rootName);
      if (!target) continue;
      target.traverse((obj) => {
        if ((obj as THREE.Mesh).isMesh) {
          const mesh = obj as THREE.Mesh;
          if (mesh.geometry && !mesh.userData?.isSharedGeometry && !mesh.geometry.userData?.isSharedGeometry) {
            mesh.geometry.dispose();
          }
        }
      });
    }
  }
}

export const BuildingThumbnailRenderer = new BuildingThumbnailRendererImpl();
ProceduralTextureGen.registerThumbnailRenderer(BuildingThumbnailRenderer);
