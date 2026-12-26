import * as THREE from 'three';
import type { BuildingInstance } from './PrefabTypes';
import type { BuildingManager } from './BuildingManager';
import type { SolarCoordinates } from '../core/math/SolarPosition';
import type { WeatherType } from '../world/WeatherSystem';
import type { GraphicsQuality } from '../core/engine/GraphicsPresets';

export interface WindowApertureSpec {
  floor: number; // 1-indexed floor (1, 2, 3...)
  face: 'front' | 'back' | 'left' | 'right';
  localPos: [number, number, number];
  outwardNormal: [number, number, number];
  width: number;
  height: number;
}

export interface VolumetricSunbeamMetrics {
  buildingId: string | null;
  floor: number;
  activeShaftCount: number;
  unoccludedShaftCount: number;
  blockedByNeighborCount: number;
  avgOcclusionFactor: number; // 0 = clear sun, 1 = completely blocked by neighbor
  directSolarLuxContribution: number; // real direct solar lux entering the room
  blockingNeighborName: string | null;
  sunAltitudeDeg: number;
}

interface ShaftSlot {
  mesh: THREE.Mesh;
  material: THREE.MeshBasicMaterial;
  worldOrigin: THREE.Vector3;
  rayDirIn: THREE.Vector3;
  lengthM: number;
  widthM: number;
  heightM: number;
  intensity: number;
}

interface DustMote {
  shaftIdx: number;
  u: number; // longitudinal 0..1 along shaft
  v: number; // width -0.5..0.5
  w: number; // height -0.5..0.5
  driftPhase: number;
  driftSpeed: number;
}

const MAX_SHAFTS = 12;
const MAX_DUST_MOTES = 150;

/**
 * Analytical 3D Ray vs Oriented Bounding Box (OBB) intersection test in world space.
 * Returns hit distance (> 0) if the solar ray from `rayOrigin` along unit `rayDir`
 * intersects a neighboring building's 3D massing volume, or null if unobstructed.
 */
export function intersectRayBuildingOBB(
  rayOrigin: THREE.Vector3,
  rayDir: THREE.Vector3,
  neighbor: BuildingInstance
): number | null {
  const halfW = Math.max(1.5, (neighbor.width || 8) * 0.5);
  const halfL = Math.max(1.5, (neighbor.length || 8) * 0.5);
  const totalH =
    (neighbor.plinthHeight ?? 0.35) +
    Math.max(1, neighbor.floorCount || 1) * (neighbor.floorHeight || 3.4) +
    (neighbor.roofType === 'flat' || neighbor.roofType === 'flat_parapet' ? 0.6 : 2.1);

  const bx = neighbor.position.x;
  const by = neighbor.position.y;
  const bz = neighbor.position.z;
  const rot = neighbor.rotationY || 0;
  const cosR = Math.cos(-rot);
  const sinR = Math.sin(-rot);

  // Transform ray origin & direction into neighbor local space (aligned with X/Z, base Y = 0)
  const relOx = rayOrigin.x - bx;
  const relOy = rayOrigin.y - by;
  const relOz = rayOrigin.z - bz;

  const ox = relOx * cosR - relOz * sinR;
  const oy = relOy;
  const oz = relOx * sinR + relOz * cosR;

  const dx = rayDir.x * cosR - rayDir.z * sinR;
  const dy = rayDir.y;
  const dz = rayDir.x * sinR + rayDir.z * cosR;

  // Slab test against [-halfW, halfW] x [0, totalH] x [-halfL, halfL]
  let tMin = 0.05;
  let tMax = 350.0;

  const testAxis = (o: number, d: number, minB: number, maxB: number): boolean => {
    if (Math.abs(d) < 1e-6) {
      return o >= minB && o <= maxB;
    }
    let t1 = (minB - o) / d;
    let t2 = (maxB - o) / d;
    if (t1 > t2) {
      const tmp = t1;
      t1 = t2;
      t2 = tmp;
    }
    tMin = Math.max(tMin, t1);
    tMax = Math.min(tMax, t2);
    return tMin <= tMax;
  };

  if (!testAxis(ox, dx, -halfW, halfW)) return null;
  if (!testAxis(oy, dy, 0.0, totalH)) return null;
  if (!testAxis(oz, dz, -halfL, halfL)) return null;

  return tMin > 0.05 ? tMin : tMax > 0.05 ? tMax : null;
}

/**
 * Evaluates real neighbor-building shadow occlusion at a world window aperture
 * using 3 vertical samples across the window opening (bottom, center, top)
 * so tall adjacent towers create smooth physical penumbra & shadow extinguishment.
 */
export function evaluateWindowNeighborOcclusion(
  windowWorldCenter: THREE.Vector3,
  windowHeightM: number,
  sunDir: THREE.Vector3,
  hostBuildingId: string,
  allBuildings: Iterable<BuildingInstance>
): { occlusionFactor: number; blockingNeighborName: string | null } {
  if (sunDir.y <= 0.03) {
    return { occlusionFactor: 1.0, blockingNeighborName: null };
  }

  const sampleOffsets = [-windowHeightM * 0.34, 0, windowHeightM * 0.34];
  const buildingList = Array.isArray(allBuildings) ? allBuildings : Array.from(allBuildings);
  let blockedSamples = 0;
  let blockingName: string | null = null;
  const samplePos = new THREE.Vector3();

  for (let s = 0; s < sampleOffsets.length; s++) {
    samplePos.set(
      windowWorldCenter.x + sunDir.x * 0.35,
      windowWorldCenter.y + sampleOffsets[s] + sunDir.y * 0.35,
      windowWorldCenter.z + sunDir.z * 0.35
    );
    let sampleHit = false;
    for (let bi = 0; bi < buildingList.length; bi++) {
      const other = buildingList[bi];
      if (other.id === hostBuildingId) continue;
      // Fast 2D broadphase reject (> 180m away cannot cast strong urban window shadow)
      const dx = other.position.x - samplePos.x;
      const dz = other.position.z - samplePos.z;
      if (dx * dx + dz * dz > 180 * 180) continue;

      const hitDist = intersectRayBuildingOBB(samplePos, sunDir, other);
      if (hitDist !== null) {
        sampleHit = true;
        if (!blockingName) blockingName = other.name || 'Gedung Tetangga';
        break;
      }
    }
    if (sampleHit) blockedSamples++;
  }

  return {
    occlusionFactor: Number((blockedSamples / sampleOffsets.length).toFixed(3)),
    blockingNeighborName: blockingName,
  };
}

/**
 * VolumetricSunbeamSystem (Arscity v9.0 Gate 2)
 *
 * Renders soft real-time volumetric indoor sunbeam light shafts + floating dust motes
 * pouring through every sunlit window of ALL enterable buildings (Floors 1-3), aligned
 * with Yogyakarta SolarPosition and dynamically extinguished/dimmed whenever a tall
 * neighboring building blocks the sun ray.
 */
export class VolumetricSunbeamSystem {
  public readonly rootGroup: THREE.Group;
  private readonly shaftGeo: THREE.BufferGeometry;
  private readonly shaftTexture: THREE.CanvasTexture | null;
  private readonly shafts: ShaftSlot[] = [];
  private readonly dustGeo: THREE.BufferGeometry;
  private readonly dustPositions: Float32Array;
  private readonly dustMat: THREE.PointsMaterial;
  private readonly dustPoints: THREE.Points;
  private readonly dustMotes: DustMote[] = [];

  private simTime: number = 0;
  private quality: GraphicsQuality = 'ultra';
  private isHiddenFor2D: boolean = false;
  private lastMetrics: VolumetricSunbeamMetrics = {
    buildingId: null,
    floor: 1,
    activeShaftCount: 0,
    unoccludedShaftCount: 0,
    blockedByNeighborCount: 0,
    avgOcclusionFactor: 0,
    directSolarLuxContribution: 0,
    blockingNeighborName: null,
    sunAltitudeDeg: 0,
  };

  private readonly _winPos = new THREE.Vector3();
  private readonly _winNormal = new THREE.Vector3();
  private readonly _inwardDir = new THREE.Vector3();
  private readonly _rotQuat = new THREE.Quaternion();
  private readonly _upVec = new THREE.Vector3(0, 1, 0);
  private readonly _zAxis = new THREE.Vector3(0, 0, 1);
  private readonly _basisMat = new THREE.Matrix4();
  private readonly _beamRight = new THREE.Vector3();
  private readonly _beamUp = new THREE.Vector3();

  constructor(scene: THREE.Scene) {
    this.rootGroup = new THREE.Group();
    this.rootGroup.name = 'VolumetricIndoorSunbeamsGroup';
    this.rootGroup.visible = false;
    this.rootGroup.userData.excludeFromGTAO = true;
    scene.add(this.rootGroup);

    // Tapered rectangular volumetric frustum (from z = 0 at window pane -> z = +1.0 deep into room)
    this.shaftGeo = this.createShaftFrustumGeometry();
    this.shaftTexture = this.createVolumetricBeamTexture();

    for (let i = 0; i < MAX_SHAFTS; i++) {
      const mat = this.createVolumetricShaftMaterial();
      const mesh = new THREE.Mesh(this.shaftGeo, mat);
      mesh.name = `IndoorSunbeamShaft_${i}`;
      mesh.visible = false;
      mesh.frustumCulled = false;
      mesh.castShadow = false;
      mesh.receiveShadow = false;
      mesh.renderOrder = 8;
      mesh.userData.isNoCollision = true;
      mesh.userData.excludeFromGTAO = true;
      this.rootGroup.add(mesh);

      this.shafts.push({
        mesh,
        material: mat,
        worldOrigin: new THREE.Vector3(),
        rayDirIn: new THREE.Vector3(0, -0.5, -0.86),
        lengthM: 4.5,
        widthM: 1.5,
        heightM: 1.6,
        intensity: 0,
      });
    }

    // Floating indoor dust motes sparkling gently inside active sunlit shafts
    this.dustPositions = new Float32Array(MAX_DUST_MOTES * 3);
    this.dustGeo = new THREE.BufferGeometry();
    this.dustGeo.setAttribute('position', new THREE.BufferAttribute(this.dustPositions, 3));
    this.dustGeo.setDrawRange(0, 0);

    const moteTex = this.createSoftMoteTexture();
    this.dustMat = new THREE.PointsMaterial({
      color: 0xfff5d6,
      size: 0.06,
      sizeAttenuation: true,
      transparent: true,
      opacity: 0.72,
      depthWrite: false,
      fog: false,
      blending: THREE.AdditiveBlending,
      ...(moteTex ? { map: moteTex } : {}),
    });

    this.dustPoints = new THREE.Points(this.dustGeo, this.dustMat);
    this.dustPoints.name = 'IndoorSunbeamDustMotes';
    this.dustPoints.frustumCulled = false;
    this.dustPoints.visible = false;
    this.dustPoints.renderOrder = 9;
    this.dustPoints.userData.isNoCollision = true;
    this.dustPoints.userData.excludeFromGTAO = true;
    this.rootGroup.add(this.dustPoints);

    // Uncorrelated golden-ratio Halton sequence so floating dust motes scatter organically inside beams
    const halton = (idx: number, base: number): number => {
      let f = 1;
      let r = 0;
      let n = idx + 1;
      while (n > 0) {
        f /= base;
        r += f * (n % base);
        n = Math.floor(n / base);
      }
      return r;
    };
    for (let i = 0; i < MAX_DUST_MOTES; i++) {
      const s1 = halton(i, 2);
      const s2 = halton(i, 3);
      const s3 = halton(i, 5);
      const s4 = halton(i, 7);
      this.dustMotes.push({
        shaftIdx: i % MAX_SHAFTS,
        u: 0.06 + s1 * 0.88,
        v: (s2 - 0.5) * 0.84,
        w: (s3 - 0.5) * 0.84,
        driftPhase: s4 * Math.PI * 2,
        driftSpeed: 0.30 + s4 * 0.55,
      });
    }
  }

  private createShaftFrustumGeometry(): THREE.BufferGeometry {
    // Open-ended 4-wall + 2 crossed interior volumetric veil planes extending along +Z (0 -> 1)
    // Expanding slightly (1.0 -> 1.38) as the beam travels into the room
    const positions: number[] = [];
    const normals: number[] = [];
    const uvs: number[] = [];
    const indices: number[] = [];

    const addQuad = (
      a: [number, number, number],
      b: [number, number, number],
      c: [number, number, number],
      d: [number, number, number],
      n: [number, number, number]
    ) => {
      const base = positions.length / 3;
      positions.push(...a, ...b, ...c, ...d);
      normals.push(...n, ...n, ...n, ...n);
      // uv.x = cross-beam (0..1), uv.y = depth from window (0 = pane, 1 = far end)
      uvs.push(0, 0, 1, 0, 1, 1, 0, 1);
      indices.push(base, base + 1, base + 2, base, base + 2, base + 3);
    };

    const w0 = 0.48;
    const h0 = 0.48;
    const w1 = 0.68;
    const h1 = 0.64;

    // 4 outer frustum sides
    addQuad([-w0, h0, 0], [w0, h0, 0], [w1, h1, 1], [-w1, h1, 1], [0, 1, 0]);
    addQuad([w0, -h0, 0], [-w0, -h0, 0], [-w1, -h1, 1], [w1, -h1, 1], [0, -1, 0]);
    addQuad([-w0, -h0, 0], [-w0, h0, 0], [-w1, h1, 1], [-w1, -h1, 1], [-1, 0, 0]);
    addQuad([w0, h0, 0], [w0, -h0, 0], [w1, -h1, 1], [w1, h1, 1], [1, 0, 0]);

    // 2 soft interior diagonal volumetric slices so the beam reads solidly from any 1:1 camera angle
    addQuad([-w0 * 0.85, -h0 * 0.85, 0], [w0 * 0.85, h0 * 0.85, 0], [w1 * 0.85, h1 * 0.85, 1], [-w1 * 0.85, -h1 * 0.85, 1], [-0.707, 0.707, 0]);
    addQuad([w0 * 0.85, -h0 * 0.85, 0], [-w0 * 0.85, h0 * 0.85, 0], [-w1 * 0.85, h1 * 0.85, 1], [w1 * 0.85, -h1 * 0.85, 1], [0.707, 0.707, 0]);

    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    geo.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
    geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
    geo.setIndex(indices);
    return geo;
  }

  private createVolumetricBeamTexture(): THREE.CanvasTexture | null {
    if (typeof document === 'undefined') return null;
    const w = 128;
    const h = 128;
    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;

    const img = ctx.createImageData(w, h);
    const d = img.data;
    for (let y = 0; y < h; y++) {
      // Three.js flipY=true -> v = 1 - y/h; uv.y = 0 is window pane entry, uv.y = 1 is deep room tail
      const v = 1.0 - y / (h - 1);
      const entryFade = Math.min(1.0, v / 0.12);
      const tailFade = Math.pow(Math.max(0.0, 1.0 - v), 1.45);
      const longAtten = entryFade * tailFade;
      for (let x = 0; x < w; x++) {
        const u = x / (w - 1);
        const edgeFade = Math.pow(Math.sin(u * Math.PI), 1.65);
        // Soft natural god-ray vertical shaft streaks
        const rays = 0.74 + 0.26 * (0.5 + 0.5 * Math.sin(u * Math.PI * 5.0));
        const alpha = Math.max(0, Math.min(1, edgeFade * longAtten * rays));
        const idx = (y * w + x) * 4;
        d[idx + 0] = 255;
        d[idx + 1] = 232;
        d[idx + 2] = 166;
        d[idx + 3] = Math.round(alpha * 255);
      }
    }
    ctx.putImageData(img, 0, 0);
    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.needsUpdate = true;
    return tex;
  }

  /**
   * Uses native MeshBasicMaterial with feathered volumetric beam CanvasTexture + AdditiveBlending
   * so volumetric light shafts inherit Three.js logarithmicDepthBuffer & AgXToneMapping cleanly.
   */
  private createVolumetricShaftMaterial(): THREE.MeshBasicMaterial {
    return new THREE.MeshBasicMaterial({
      color: 0xffd57a,
      ...(this.shaftTexture ? { map: this.shaftTexture } : {}),
      transparent: true,
      opacity: 0.0,
      depthWrite: false,
      fog: false,
      side: THREE.DoubleSide,
      blending: THREE.AdditiveBlending,
    });
  }

  private createSoftMoteTexture(): THREE.CanvasTexture | null {
    if (typeof document === 'undefined') return null;
    const size = 32;
    const canvas = document.createElement('canvas');
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;
    const grad = ctx.createRadialGradient(size / 2, size / 2, 1, size / 2, size / 2, size / 2);
    grad.addColorStop(0.0, 'rgba(255, 250, 224, 1.0)');
    grad.addColorStop(0.4, 'rgba(255, 240, 195, 0.65)');
    grad.addColorStop(1.0, 'rgba(255, 235, 180, 0.0)');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, size, size);
    const tex = new THREE.CanvasTexture(canvas);
    tex.needsUpdate = true;
    return tex;
  }

  public setGraphicsQuality(quality: GraphicsQuality): void {
    this.quality = quality;
  }

  public set2DModeHidden(hidden: boolean): void {
    this.isHiddenFor2D = hidden;
    if (hidden) this.hideAll();
  }

  public hideAll(): void {
    this.rootGroup.visible = false;
    this.dustPoints.visible = false;
    for (let i = 0; i < this.shafts.length; i++) {
      this.shafts[i].mesh.visible = false;
      this.shafts[i].intensity = 0;
    }
  }

  /**
   * Resolves window openings for a building on Floors 1-3: uses recorded real punched
   * FacadeMeshBuilder windowApertureSpecs if present, otherwise derives matching
   * perimeter windows for any enterable building.
   */
  public resolveBuildingWindowApertures(
    bld: BuildingInstance,
    buildingGroup?: THREE.Group | null
  ): WindowApertureSpec[] {
    const recorded =
      (buildingGroup?.userData?.windowApertureSpecs as WindowApertureSpec[] | undefined) ||
      (bld.userData?.windowApertureSpecs as WindowApertureSpec[] | undefined);
    if (Array.isArray(recorded) && recorded.length > 0) {
      return recorded.filter((w) => w.floor >= 1 && w.floor <= 3);
    }

    // Also inspect ExteriorShell child userData if specs were attached on inner shell
    const extShell = buildingGroup?.getObjectByName('ExteriorShell') || buildingGroup?.userData?.exteriorShell;
    const extRecorded = extShell?.userData?.windowApertureSpecs as WindowApertureSpec[] | undefined;
    if (Array.isArray(extRecorded) && extRecorded.length > 0) {
      return extRecorded.filter((w) => w.floor >= 1 && w.floor <= 3);
    }

    // Deterministic perimeter window fallback matching FacadeMeshBuilder geometry for Floors 1-3
    const specs: WindowApertureSpec[] = [];
    const maxFloors = Math.min(3, Math.max(1, bld.floorCount || 1));
    const flH = bld.floorHeight || 3.4;
    const plinthH = bld.plinthHeight ?? 0.35;
    const halfW = (bld.width || 10) * 0.5 - 0.14;
    const halfL = (bld.length || 10) * 0.5 - 0.14;
    const winH = Math.min(1.95, Math.max(1.0, flH * 0.50));
    const sillH = Math.max(0.80, flH * 0.26);

    for (let f = 1; f <= maxFloors; f++) {
      const yCenter = plinthH + (f - 1) * flH + sillH + winH * 0.5;
      const winW = Math.min(1.85, Math.max(1.0, (bld.width || 10) * 0.25));
      const sideW = Math.min(1.85, Math.max(1.0, (bld.length || 10) * 0.25));

      // Front (+Z) & Back (-Z)
      const xOffs = (bld.width || 10) >= 6.0 ? [-halfW * 0.48, halfW * 0.48] : [0];
      for (const ox of xOffs) {
        specs.push({ floor: f, face: 'front', localPos: [ox, yCenter, halfL], outwardNormal: [0, 0, 1], width: winW, height: winH });
        specs.push({ floor: f, face: 'back', localPos: [ox, yCenter, -halfL], outwardNormal: [0, 0, -1], width: winW, height: winH });
      }
      // Left (-X) & Right (+X)
      const zOffs = (bld.length || 10) >= 6.0 ? [-halfL * 0.48, halfL * 0.48] : [0];
      for (const oz of zOffs) {
        specs.push({ floor: f, face: 'left', localPos: [-halfW, yCenter, oz], outwardNormal: [-1, 0, 0], width: sideW, height: winH });
        specs.push({ floor: f, face: 'right', localPos: [halfW, yCenter, oz], outwardNormal: [1, 0, 0], width: sideW, height: winH });
      }
    }
    return specs;
  }

  /**
   * Evaluates and updates volumetric sunbeams & floating dust motes for the active
   * indoor building & floor (Floors 1-3).
   */
  public update(params: {
    dtSec: number;
    insideBuildingId: string | null;
    currentFloor: number;
    buildingManager: BuildingManager | null;
    solarCoords: SolarCoordinates;
    weather: WeatherType;
  }): VolumetricSunbeamMetrics {
    const { dtSec, insideBuildingId, currentFloor, buildingManager, solarCoords, weather } = params;
    this.simTime += Math.max(0, Math.min(0.08, dtSec));

    if (
      this.isHiddenFor2D ||
      !insideBuildingId ||
      !buildingManager ||
      currentFloor < 1 ||
      currentFloor > 3
    ) {
      this.hideAll();
      this.lastMetrics = {
        buildingId: insideBuildingId,
        floor: currentFloor,
        activeShaftCount: 0,
        unoccludedShaftCount: 0,
        blockedByNeighborCount: 0,
        avgOcclusionFactor: 0,
        directSolarLuxContribution: 0,
        blockingNeighborName: null,
        sunAltitudeDeg: solarCoords.altitudeDegrees,
      };
      return this.lastMetrics;
    }

    const hostBld = buildingManager.buildings.get(insideBuildingId);
    if (!hostBld) {
      this.hideAll();
      return this.lastMetrics;
    }

    const sunDir = solarCoords.direction.clone().normalize();
    const sunAltDeg = solarCoords.altitudeDegrees;
    const weatherTransmittance =
      weather === 'clear' ? 1.0 : weather === 'overcast' ? 0.34 : weather === 'fog' ? 0.28 : 0.16;
    const baseSolarPower =
      solarCoords.isDaylight && sunAltDeg > 3.0
        ? THREE.MathUtils.clamp(solarCoords.intensity * weatherTransmittance, 0, 1)
        : 0;

    if (baseSolarPower <= 0.02) {
      this.hideAll();
      this.lastMetrics = {
        buildingId: insideBuildingId,
        floor: currentFloor,
        activeShaftCount: 0,
        unoccludedShaftCount: 0,
        blockedByNeighborCount: 0,
        avgOcclusionFactor: 0,
        directSolarLuxContribution: 0,
        blockingNeighborName: null,
        sunAltitudeDeg: sunAltDeg,
      };
      return this.lastMetrics;
    }

    const hostGroup = buildingManager.getBuildingGroup(insideBuildingId);
    const apertures = this.resolveBuildingWindowApertures(hostBld, hostGroup).filter(
      (a) => a.floor === currentFloor
    );

    const rotY = hostBld.rotationY || 0;
    this._rotQuat.setFromAxisAngle(this._upVec, rotY);

    // Warm golden sunlit god-ray color clearly visible against bright architectural plaster
    const lowSunFactor = THREE.MathUtils.clamp(1.0 - (sunAltDeg - 6.0) / 45.0, 0, 1);
    const beamColor = new THREE.Color().setRGB(
      1.0,
      THREE.MathUtils.lerp(0.88, 0.74, lowSunFactor),
      THREE.MathUtils.lerp(0.52, 0.30, lowSunFactor)
    );

    // Sun ray entering inward into room is -sunDir
    this._inwardDir.copy(sunDir).negate().normalize();
    const roomFloorY =
      hostBld.position.y +
      (hostBld.plinthHeight ?? 0.35) +
      (currentFloor - 1) * (hostBld.floorHeight || 3.4);

    let activeShaftCount = 0;
    let unoccludedShaftCount = 0;
    let blockedByNeighborCount = 0;
    let occlusionSum = 0;
    let sunlitCandidates = 0;
    let directLuxTotal = 0;
    let blockingNeighborName: string | null = null;
    const allBuildingsList = Array.from(buildingManager.buildings.values());
    const qualityGain = this.quality === 'low' ? 0.65 : this.quality === 'medium' ? 0.85 : 1.05;

    for (let i = 0; i < apertures.length && activeShaftCount < MAX_SHAFTS; i++) {
      const ap = apertures[i];
      this._winNormal.set(ap.outwardNormal[0], ap.outwardNormal[1], ap.outwardNormal[2]).applyQuaternion(this._rotQuat).normalize();
      const incidence = this._winNormal.dot(sunDir);
      if (incidence <= 0.08) continue; // Window faces away from the sun

      sunlitCandidates++;
      this._winPos.set(ap.localPos[0], ap.localPos[1], ap.localPos[2]).applyQuaternion(this._rotQuat).add(hostBld.position);

      const occ = evaluateWindowNeighborOcclusion(
        this._winPos,
        ap.height,
        sunDir,
        hostBld.id,
        allBuildingsList
      );
      occlusionSum += occ.occlusionFactor;
      if (occ.blockingNeighborName && !blockingNeighborName) {
        blockingNeighborName = occ.blockingNeighborName;
      }

      const openSkyFrac = 1.0 - occ.occlusionFactor;
      if (occ.occlusionFactor >= 0.65) {
        blockedByNeighborCount++;
      } else {
        unoccludedShaftCount++;
      }

      // Real direct indoor lux contribution from this window (scales with sun incidence & unblocked sky!)
      const winArea = ap.width * ap.height;
      directLuxTotal += baseSolarPower * incidence * openSkyFrac * winArea * 135.0;

      if (openSkyFrac <= 0.06) {
        // Fully occluded by tall neighbor building -> sunbeam extinguished!
        continue;
      }

      const slot = this.shafts[activeShaftCount++];
      // Compute physical ray penetration distance until hitting the room floor or opposite interior wall
      const dropY = Math.max(0.45, this._winPos.y - roomFloorY + 0.15);
      const floorHitDist = this._inwardDir.y < -0.05 ? dropY / -this._inwardDir.y : 7.5;
      const maxSpanM = Math.max(3.2, Math.min(hostBld.width || 10, hostBld.length || 10) * 0.82);
      const beamLen = THREE.MathUtils.clamp(floorHitDist, 2.2, maxSpanM);

      // Build orthonormal basis with +Z pointing along inward sun ray
      this._beamRight.crossVectors(this._upVec, this._inwardDir);
      if (this._beamRight.lengthSq() < 1e-4) {
        this._beamRight.set(1, 0, 0);
      } else {
        this._beamRight.normalize();
      }
      this._beamUp.crossVectors(this._inwardDir, this._beamRight).normalize();
      this._basisMat.makeBasis(this._beamRight, this._beamUp, this._inwardDir);

      // Start shaft slightly inside the window glass so it never pokes through exterior wall
      slot.worldOrigin.copy(this._winPos).addScaledVector(this._winNormal, -0.18);
      slot.rayDirIn.copy(this._inwardDir);
      slot.lengthM = beamLen;
      slot.widthM = Math.max(0.85, ap.width * 0.92);
      slot.heightM = Math.max(0.85, ap.height * 0.88);
      slot.intensity = THREE.MathUtils.clamp(
        baseSolarPower * (0.58 + 0.42 * incidence) * openSkyFrac * 0.68 * qualityGain,
        0.08,
        0.64
      );

      slot.mesh.position.copy(slot.worldOrigin);
      slot.mesh.quaternion.setFromRotationMatrix(this._basisMat);
      slot.mesh.scale.set(slot.widthM, slot.heightM, slot.lengthM);
      slot.material.color.copy(beamColor);
      slot.material.opacity = THREE.MathUtils.clamp(slot.intensity * 0.56, 0.08, 0.36);
      slot.mesh.visible = true;
    }

    for (let i = activeShaftCount; i < MAX_SHAFTS; i++) {
      this.shafts[i].mesh.visible = false;
      this.shafts[i].intensity = 0;
    }

    // Update floating indoor dust motes distributed inside active sunlit shafts
    const moteBudget =
      activeShaftCount === 0
        ? 0
        : this.quality === 'low'
          ? 28
          : this.quality === 'medium'
            ? 72
            : MAX_DUST_MOTES;

    if (moteBudget > 0) {
      for (let i = 0; i < moteBudget; i++) {
        const m = this.dustMotes[i];
        const slot = this.shafts[i % activeShaftCount];
        const driftU = (m.u + Math.sin(this.simTime * m.driftSpeed * 0.4 + m.driftPhase) * 0.08 + 1) % 1;
        const spread = 1.0 + driftU * 0.34;
        const localX = (m.v + Math.cos(this.simTime * m.driftSpeed + m.driftPhase) * 0.10) * slot.widthM * spread;
        const localY = (m.w + Math.sin(this.simTime * m.driftSpeed * 0.8 + m.driftPhase * 1.3) * 0.12) * slot.heightM * spread;
        const localZ = driftU * slot.lengthM;

        this._winPos.set(localX, localY, localZ).applyQuaternion(slot.mesh.quaternion).add(slot.worldOrigin);
        this.dustPositions[i * 3 + 0] = this._winPos.x;
        this.dustPositions[i * 3 + 1] = this._winPos.y;
        this.dustPositions[i * 3 + 2] = this._winPos.z;
      }
      this.dustGeo.attributes.position.needsUpdate = true;
      this.dustGeo.setDrawRange(0, moteBudget);
      this.dustMat.color.copy(beamColor);
      this.dustMat.opacity = THREE.MathUtils.clamp(baseSolarPower * 0.72 * (1.0 - (sunlitCandidates > 0 ? occlusionSum / sunlitCandidates : 0)), 0.12, 0.78);
      this.dustPoints.visible = true;
    } else {
      this.dustGeo.setDrawRange(0, 0);
      this.dustPoints.visible = false;
    }

    this.rootGroup.visible = activeShaftCount > 0;
    this.lastMetrics = {
      buildingId: insideBuildingId,
      floor: currentFloor,
      activeShaftCount,
      unoccludedShaftCount,
      blockedByNeighborCount,
      avgOcclusionFactor: sunlitCandidates > 0 ? Number((occlusionSum / sunlitCandidates).toFixed(3)) : 0,
      directSolarLuxContribution: Math.round(directLuxTotal),
      blockingNeighborName,
      sunAltitudeDeg: Number(sunAltDeg.toFixed(1)),
    };
    return this.lastMetrics;
  }

  public getLastMetrics(): VolumetricSunbeamMetrics {
    return this.lastMetrics;
  }

  public dispose(): void {
    this.hideAll();
    if (this.rootGroup.parent) this.rootGroup.parent.remove(this.rootGroup);
    this.shaftGeo.dispose();
    this.shaftTexture?.dispose();
    for (const s of this.shafts) {
      s.material.dispose();
    }
    this.dustGeo.dispose();
    this.dustMat.map?.dispose();
    this.dustMat.dispose();
  }
}
