import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

export type VehicleArchetype =
  | 'hatchback'
  | 'mpv'
  | 'sedan'
  | 'shuttle'
  | 'compact_scooter'
  | 'maxi_scooter';

export function isScooterArchetype(type: VehicleArchetype): type is 'compact_scooter' | 'maxi_scooter' {
  return type === 'compact_scooter' || type === 'maxi_scooter';
}

export interface VehicleArchetypeSpec {
  type: VehicleArchetype;
  length: number;
  width: number;
  height: number;
  wheelbase: number;
  tireRadius: number;
  tireWidth: number;
  groundClearance: number;
}

export interface VehicleWheelMountPoint {
  x: number;
  y: number;
  z: number;
  radius: number;
  width: number;
  isFront: boolean;
  isRightSide: boolean;
}

export interface VehicleGeometryBundle {
  spec: VehicleArchetypeSpec;
  bodyGeo: THREE.BufferGeometry;
  glassGeo: THREE.BufferGeometry;
  trimWheelGeo: THREE.BufferGeometry;
  rimGeo: THREE.BufferGeometry;
  lightsGeo: THREE.BufferGeometry;
  shadowGeo: THREE.BufferGeometry;
  riderGeo?: THREE.BufferGeometry;
  /** Trim/chassis parts excluding tires so driven vehicles can mount spinning 3D wheels cleanly. */
  trimStaticOnlyGeo?: THREE.BufferGeometry;
  /** Chrome bezels & metallic trim excluding wheel rims so driven wheels spin independently. */
  rimStaticOnlyGeo?: THREE.BufferGeometry;
  /** Axle mount positions for dynamic spinning & steering 3D wheel assemblies. */
  wheelMounts?: VehicleWheelMountPoint[];
}

/**
 * Refined modern architectural automotive paint palette harmonized with Arscity (zero bright plastic red/pink).
 */
export const VEHICLE_PAINT_PALETTE = [
  0xe8ecef, // Pearl White
  0xc2cbd4, // Metallic Silver
  0x5e6b78, // Graphite Grey
  0x23395b, // Midnight Navy
  0xd8cfc2, // Warm Champagne
  0x6e8176, // Muted Sage
  0x8da9c4, // Steel Blue
  0x7c414b, // Deep Muted Maroon
] as const;

export const VEHICLE_RIM_ALLOY_HEX = 0x7d8a99;
export const VEHICLE_HUB_CAP_HEX = 0x2a323d;
export const VEHICLE_TIRE_RUBBER_HEX = 0x1b2028;

export const VEHICLE_ARCHETYPE_SPECS: Record<VehicleArchetype, VehicleArchetypeSpec> = {
  hatchback: {
    type: 'hatchback',
    length: 3.65,
    width: 1.68,
    height: 1.52,
    wheelbase: 2.34,
    tireRadius: 0.33,
    tireWidth: 0.22,
    groundClearance: 0.19,
  },
  mpv: {
    type: 'mpv',
    length: 4.48,
    width: 1.76,
    height: 1.72,
    wheelbase: 2.76,
    tireRadius: 0.33,
    tireWidth: 0.22,
    groundClearance: 0.21,
  },
  sedan: {
    type: 'sedan',
    length: 4.66,
    width: 1.80,
    height: 1.44,
    wheelbase: 2.80,
    tireRadius: 0.33,
    tireWidth: 0.22,
    groundClearance: 0.18,
  },
  shuttle: {
    type: 'shuttle',
    length: 6.35,
    width: 2.12,
    height: 2.62,
    wheelbase: 3.62,
    tireRadius: 0.40,
    tireWidth: 0.25,
    groundClearance: 0.28,
  },
  compact_scooter: {
    type: 'compact_scooter',
    length: 1.85,
    width: 0.70,
    height: 1.10,
    wheelbase: 1.26,
    tireRadius: 0.24,
    tireWidth: 0.11,
    groundClearance: 0.15,
  },
  maxi_scooter: {
    type: 'maxi_scooter',
    length: 1.98,
    width: 0.76,
    height: 1.16,
    wheelbase: 1.35,
    tireRadius: 0.26,
    tireWidth: 0.125,
    groundClearance: 0.16,
  },
};

function normalizeGeo(raw: THREE.BufferGeometry, vertexColorHex?: number): THREE.BufferGeometry {
  const g = raw.index ? raw.toNonIndexed() : raw.clone();
  if (!g.attributes.normal) {
    g.computeVertexNormals();
  }
  const count = g.attributes.position.count;
  if (!g.attributes.uv) {
    g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(count * 2), 2));
  }
  if (vertexColorHex !== undefined) {
    const col = new THREE.Color(vertexColorHex);
    const colors = new Float32Array(count * 3);
    for (let i = 0; i < count; i++) {
      colors[i * 3] = col.r;
      colors[i * 3 + 1] = col.g;
      colors[i * 3 + 2] = col.b;
    }
    g.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  } else if (g.attributes.color) {
    g.deleteAttribute('color');
  }
  return g;
}

function safeMerge(parts: THREE.BufferGeometry[], keepColor: boolean): THREE.BufferGeometry {
  if (parts.length === 0) {
    return normalizeGeo(new THREE.BoxGeometry(0.1, 0.1, 0.1), keepColor ? 0xffffff : undefined);
  }
  const normalized = parts.map((p) => {
    const g = p.index ? p.toNonIndexed() : p;
    if (!g.attributes.normal) g.computeVertexNormals();
    const count = g.attributes.position.count;
    if (!g.attributes.uv) {
      g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(count * 2), 2));
    }
    if (keepColor && !g.attributes.color) {
      const cols = new Float32Array(count * 3);
      cols.fill(1.0);
      g.setAttribute('color', new THREE.BufferAttribute(cols, 3));
    } else if (!keepColor && g.attributes.color) {
      g.deleteAttribute('color');
    }
    return g;
  });
  const merged = mergeGeometries(normalized, false);
  for (const p of parts) p.dispose();
  if (!merged) {
    throw new Error('[ProceduralVehicleBuilder] Failed to merge vehicle sub-geometries.');
  }
  merged.computeBoundingBox();
  merged.computeBoundingSphere();
  return merged;
}

/**
 * Extrudes a 2D automotive side profile ([Z, Y] with +Z as front) across X width,
 * sculpting true tumblehome taper (e.g. 0.82 = 18% inward roof taper), optional nose/tail plan-view rounding,
 * and subtle domed crown so vehicles look like refined architectural studio scale models rather than flat slabs.
 */
function sculptAutomotiveExtrude(
  pointsZY: Array<[number, number]>,
  totalWidth: number,
  options: {
    bevelThickness?: number;
    bevelSize?: number;
    bevelSegments?: number;
    taperTopWidthRatio?: number;
    taperBottomWidthRatio?: number;
    noseTaperRatio?: number;
    roofCrown?: number;
    colorHex?: number;
  } = {}
): THREE.BufferGeometry {
  const {
    bevelThickness = 0.058,
    bevelSize = 0.048,
    bevelSegments = 3,
    taperTopWidthRatio = 1.0,
    taperBottomWidthRatio = 1.0,
    noseTaperRatio = 0.94,
    roofCrown = 0.0,
    colorHex,
  } = options;

  const shape = new THREE.Shape();
  shape.moveTo(pointsZY[0][0], pointsZY[0][1]);
  for (let i = 1; i < pointsZY.length; i++) {
    shape.lineTo(pointsZY[i][0], pointsZY[i][1]);
  }
  shape.closePath();

  const innerDepth = Math.max(0.08, totalWidth - bevelThickness * 2);
  const geo = new THREE.ExtrudeGeometry(shape, {
    depth: innerDepth,
    bevelEnabled: bevelThickness > 0 && bevelSize > 0,
    bevelThickness,
    bevelSize,
    bevelSegments,
    curveSegments: 8,
  });

  geo.translate(0, 0, -innerDepth * 0.5);
  geo.rotateY(-Math.PI / 2);
  geo.computeBoundingBox();

  const box = geo.boundingBox!;
  const minY = box.min.y;
  const maxY = box.max.y;
  const spanY = Math.max(0.05, maxY - minY);
  const minZ = box.min.z;
  const maxZ = box.max.z;
  const midZ = (minZ + maxZ) * 0.5;
  const halfSpanZ = Math.max(0.1, (maxZ - minZ) * 0.5);
  const halfSpanX = Math.max(0.1, (box.max.x - box.min.x) * 0.5);

  const pos = geo.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    let x = pos.getX(i);
    let y = pos.getY(i);
    const z = pos.getZ(i);

    const ty = THREE.MathUtils.clamp((y - minY) / spanY, 0, 1);
    const tz = Math.abs(z - midZ) / halfSpanZ; // 0 at center, 1 at nose/tail
    const tx = Math.abs(x) / halfSpanX;        // 0 at centerline, 1 at flanks

    // Vertical tumblehome & lower rocker pinch
    const widthScaleY = THREE.MathUtils.lerp(taperBottomWidthRatio, taperTopWidthRatio, ty);
    // Plan-view corner rounding toward nose & tail bumpers
    const endRounding = THREE.MathUtils.lerp(1.0, noseTaperRatio, Math.pow(tz, 2.4));
    x *= widthScaleY * endRounding;

    // Gentle arched roof crown across X width
    if (roofCrown > 0 && ty > 0.72) {
      const crownStrength = (ty - 0.72) / 0.28;
      y += roofCrown * crownStrength * (1.0 - tx * tx);
    }

    pos.setXYZ(i, x, y, z);
  }
  pos.needsUpdate = true;
  geo.computeVertexNormals();

  const out = normalizeGeo(geo, colorHex);
  geo.dispose();
  return out;
}

function makeBox(
  w: number,
  h: number,
  d: number,
  x: number,
  y: number,
  z: number,
  colorHex?: number,
  rotX: number = 0,
  rotY: number = 0,
  rotZ: number = 0
): THREE.BufferGeometry {
  const g = new THREE.BoxGeometry(w, h, d);
  if (rotX) g.rotateX(rotX);
  if (rotY) g.rotateY(rotY);
  if (rotZ) g.rotateZ(rotZ);
  g.translate(x, y, z);
  const out = normalizeGeo(g, colorHex);
  g.dispose();
  return out;
}

/**
 * Adds a sleek pair of left/right tapered pillars flush with an 18% tumblehome cabin greenhouse.
 */
function makeTaperedPillarPair(
  xBottom: number,
  xTop: number,
  yBottom: number,
  yTop: number,
  zBottom: number,
  zTop: number,
  thicknessZ: number,
  thicknessX: number,
  colorHex?: number
): THREE.BufferGeometry[] {
  const parts: THREE.BufferGeometry[] = [];
  for (const side of [-1, 1]) {
    const p0 = new THREE.Vector3(side * xBottom, yBottom, zBottom);
    const p1 = new THREE.Vector3(side * xTop, yTop, zTop);
    const dir = new THREE.Vector3().subVectors(p1, p0);
    const len = Math.max(0.05, dir.length());
    const mid = new THREE.Vector3().addVectors(p0, p1).multiplyScalar(0.5);

    const g = new THREE.BoxGeometry(thicknessX, len, thicknessZ);
    const q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir.normalize());
    g.applyQuaternion(q);
    g.translate(mid.x, mid.y, mid.z);
    parts.push(normalizeGeo(g, colorHex));
    g.dispose();
  }
  return parts;
}

/**
 * Builds a true 3D multi-part wheel: smooth 24-seg matte charcoal tire + rounded shoulder sidewall,
 * ventilated metallic brake disc rotor + brake caliper, sculpted 5-spoke metallic alloy rim (#9EAAB8),
 * outer rim lip ring, and dark lug center hubcap (#2A323D).
 */
function buildWheelParts(
  x: number,
  y: number,
  z: number,
  tireRadius: number,
  tireWidth: number,
  isRightSide: boolean,
  trimWheelParts: THREE.BufferGeometry[],
  rimParts: THREE.BufferGeometry[],
  isTwoWheeler: boolean = false
): void {
  const sign = isRightSide ? -1 : 1; // +X = left side, -X = right side facing +Z
  const outerFaces = isTwoWheeler ? [-1, 1] : [sign];

  // 1. Smooth 24-segment matte charcoal rubber tire (#1B2028)
  const tire = new THREE.CylinderGeometry(tireRadius, tireRadius, tireWidth * 0.92, 24);
  tire.rotateZ(Math.PI / 2);
  tire.translate(x, y, z);
  trimWheelParts.push(normalizeGeo(tire, VEHICLE_TIRE_RUBBER_HEX));
  tire.dispose();

  // Rounded tire shoulder torus so wheels read as genuine pneumatic tires from every angle
  const shoulderR = tireRadius * 0.87;
  const shoulderTube = Math.min(tireRadius * 0.145, tireWidth * 0.34);
  for (const sideDir of [-1, 1]) {
    const sidewall = new THREE.TorusGeometry(shoulderR, shoulderTube, 8, 22);
    sidewall.rotateY(Math.PI / 2);
    sidewall.translate(x + sideDir * (tireWidth * 0.5 - shoulderTube * 0.88), y, z);
    trimWheelParts.push(normalizeGeo(sidewall, 0x202630));
    sidewall.dispose();
  }

  // 2. Dark recessed wheel barrel behind rim spokes
  const brakeBack = new THREE.CylinderGeometry(tireRadius * 0.63, tireRadius * 0.63, tireWidth * 0.72, 18);
  brakeBack.rotateZ(Math.PI / 2);
  brakeBack.translate(x, y, z);
  trimWheelParts.push(normalizeGeo(brakeBack, 0x161b22));
  brakeBack.dispose();

  // 3. Ventilated metallic brake disc rotor + dark brake caliper visible cleanly behind the 5 spokes
  const rotorR = tireRadius * 0.46;
  const rotor = new THREE.CylinderGeometry(rotorR, rotorR, 0.022, 18);
  rotor.rotateZ(Math.PI / 2);
  rotor.translate(x + (isTwoWheeler ? 0 : sign * (tireWidth * 0.16)), y, z);
  rimParts.push(normalizeGeo(rotor, 0x9aa6b4));
  rotor.dispose();

  const caliper = makeBox(
    0.045,
    rotorR * 0.62,
    rotorR * 0.44,
    x + (isTwoWheeler ? 0.025 : sign * (tireWidth * 0.22)),
    y + rotorR * 0.36,
    z - rotorR * 0.55,
    0x475569
  );
  trimWheelParts.push(caliper);

  // 4. Sculpted metallic alloy rim barrel lip + 5 crisp 3D spokes + center lug hubcap
  const rimR = tireRadius * 0.62;
  for (const faceSign of outerFaces) {
    const rimLip = new THREE.TorusGeometry(rimR, Math.max(0.014, tireRadius * 0.055), 8, 22);
    rimLip.rotateY(Math.PI / 2);
    rimLip.translate(x + faceSign * (tireWidth * 0.46), y, z);
    rimParts.push(normalizeGeo(rimLip, 0xa8b5c4));
    rimLip.dispose();

    const spokeWidth = Math.max(0.022, rimR * 0.21);
    const spokeThick = Math.max(0.018, tireWidth * 0.14);
    for (let s = 0; s < 5; s++) {
      const ang = (s / 5) * Math.PI * 2;
      const spoke = new THREE.BoxGeometry(spokeThick, rimR * 1.84, spokeWidth);
      spoke.rotateX(ang);
      spoke.translate(x + faceSign * (tireWidth * 0.42), y, z);
      rimParts.push(normalizeGeo(spoke, VEHICLE_RIM_ALLOY_HEX));
      spoke.dispose();
    }

    const hub = new THREE.CylinderGeometry(tireRadius * 0.20, tireRadius * 0.20, Math.max(0.03, tireWidth * 0.22), 14);
    hub.rotateZ(Math.PI / 2);
    hub.translate(x + faceSign * (tireWidth * 0.44), y, z);
    rimParts.push(normalizeGeo(hub, VEHICLE_HUB_CAP_HEX));
    hub.dispose();
  }
}

/**
 * Builds a clean feathered oval contact shadow texture for grounding vehicles on daytime asphalt.
 */
function createContactShadowTexture(): THREE.Texture {
  if (typeof document !== 'undefined') {
    const canvas = document.createElement('canvas');
    canvas.width = 128;
    canvas.height = 128;
    const ctx = canvas.getContext('2d');
    if (ctx) {
      ctx.clearRect(0, 0, 128, 128);
      const grad = ctx.createRadialGradient(64, 64, 10, 64, 64, 60);
      grad.addColorStop(0.0, 'rgba(12, 16, 22, 0.95)');
      grad.addColorStop(0.55, 'rgba(12, 16, 22, 0.72)');
      grad.addColorStop(0.82, 'rgba(12, 16, 22, 0.24)');
      grad.addColorStop(1.0, 'rgba(12, 16, 22, 0.0)');
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, 128, 128);
      const tex = new THREE.CanvasTexture(canvas);
      tex.needsUpdate = true;
      return tex;
    }
  }
  // Headless / Node test environment fallback: 16x16 smooth radial alpha DataTexture
  const size = 16;
  const data = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const nx = (x / (size - 1)) * 2 - 1;
      const ny = (y / (size - 1)) * 2 - 1;
      const d = Math.hypot(nx, ny);
      const a = Math.max(0, 1 - THREE.MathUtils.smoothstep(d, 0.25, 1.0));
      const idx = (y * size + x) * 4;
      data[idx] = 14;
      data[idx + 1] = 18;
      data[idx + 2] = 24;
      data[idx + 3] = Math.round(a * 255);
    }
  }
  const tex = new THREE.DataTexture(data, size, size, THREE.RGBAFormat);
  tex.needsUpdate = true;
  return tex;
}

/**
 * ProceduralVehicleBuilder (Arscity v5.1)
 *
 * Crafts 4 studio-grade architectural scale vehicle archetypes ('hatchback', 'mpv', 'sedan', 'shuttle')
 * featuring sculpted 2-layer bodies with true 18% tumblehome tapered greenhouses, 32-38 deg raked windshields,
 * realistic charcoal tires + metallic alloy rims (#7D8A99 / #2A323D), dark fender wheel-well cavities,
 * and feathered underbody contact shadows at Y = +0.025m.
 */
export class ProceduralVehicleBuilder {
  private static cache: Map<VehicleArchetype, VehicleGeometryBundle> = new Map();
  private static shadowTextureCache: THREE.Texture | null = null;
  private static headlightBeamTex: THREE.Texture | null = null;

  public static getArchetype(type: VehicleArchetype): VehicleGeometryBundle {
    const existing = this.cache.get(type);
    if (existing) return existing;

    const bundle = this.buildArchetype(type);
    this.cache.set(type, bundle);
    return bundle;
  }

  public static getAllArchetypes(): VehicleArchetype[] {
    return ['hatchback', 'mpv', 'sedan', 'shuttle', 'compact_scooter', 'maxi_scooter'];
  }

  public static getContactShadowTexture(): THREE.Texture {
    if (!this.shadowTextureCache) {
      this.shadowTextureCache = createContactShadowTexture();
    }
    return this.shadowTextureCache;
  }

  public static getHeadlightBeamTexture(): THREE.Texture {
    if (this.headlightBeamTex) return this.headlightBeamTex;
    if (typeof document !== 'undefined') {
      const canvas = document.createElement('canvas');
      canvas.width = 256;
      canvas.height = 256;
      const ctx = canvas.getContext('2d');
      if (ctx) {
        ctx.clearRect(0, 0, 256, 256);
        for (const cx of [88, 168]) {
          ctx.save();
          ctx.translate(cx, 128);
          ctx.scale(0.55, 1.0);
          const g = ctx.createRadialGradient(0, 68, 4, 0, 8, 120);
          g.addColorStop(0.0, 'rgba(255, 244, 210, 0.92)');
          g.addColorStop(0.28, 'rgba(255, 240, 195, 0.48)');
          g.addColorStop(0.65, 'rgba(255, 232, 175, 0.14)');
          g.addColorStop(1.0, 'rgba(255, 232, 175, 0.0)');
          ctx.fillStyle = g;
          ctx.fillRect(-130, -128, 260, 256);
          ctx.restore();
        }
        // Soft edge fade mask to eliminate any box clipping at all 4 sides
        ctx.globalCompositeOperation = 'destination-in';
        const fadeY = ctx.createLinearGradient(0, 256, 0, 0);
        fadeY.addColorStop(0.0, 'rgba(255,255,255,0.0)');
        fadeY.addColorStop(0.10, 'rgba(255,255,255,1.0)');
        fadeY.addColorStop(0.60, 'rgba(255,255,255,0.55)');
        fadeY.addColorStop(1.0, 'rgba(255,255,255,0.0)');
        ctx.fillStyle = fadeY;
        ctx.fillRect(0, 0, 256, 256);
      }
      const tex = new THREE.CanvasTexture(canvas);
      tex.colorSpace = THREE.SRGBColorSpace;
      tex.needsUpdate = true;
      this.headlightBeamTex = tex;
      return tex;
    }
    const data = new Uint8Array([255, 244, 210, 128, 255, 244, 210, 128, 0, 0, 0, 0, 0, 0, 0, 0]);
    const tex = new THREE.DataTexture(data, 2, 2, THREE.RGBAFormat);
    tex.needsUpdate = true;
    this.headlightBeamTex = tex;
    return tex;
  }

  public static buildDynamicWheelBundle(
    tireRadius: number,
    tireWidth: number,
    isRightSide: boolean,
    isTwoWheeler: boolean = false
  ): { tireGeo: THREE.BufferGeometry; rimGeo: THREE.BufferGeometry } {
    const tireParts: THREE.BufferGeometry[] = [];
    const rimParts: THREE.BufferGeometry[] = [];
    buildWheelParts(0, 0, 0, tireRadius, tireWidth, isRightSide, tireParts, rimParts, isTwoWheeler);
    return {
      tireGeo: safeMerge(tireParts, true),
      rimGeo: safeMerge(rimParts, true),
    };
  }

  public static buildArchetype(type: VehicleArchetype): VehicleGeometryBundle {
    const spec = VEHICLE_ARCHETYPE_SPECS[type];

    // Always build the crisp multi-material hard-surface Archviz PBR geometry in TypeScript
    // (replaces legacy coarse single-atlas GLB / low-poly fallback silhouettes)
    if (isScooterArchetype(type)) {
      return this.buildScooterArchetype(type, spec);
    }

    const halfL = spec.length * 0.5;
    const halfW = spec.width * 0.5;
    const gc = spec.groundClearance;
    const wheelR = spec.tireRadius;
    const wheelW = spec.tireWidth;
    const frontAxleZ = spec.wheelbase * 0.5;
    const rearAxleZ = -spec.wheelbase * 0.5;

    const bodyParts: THREE.BufferGeometry[] = [];
    const glassParts: THREE.BufferGeometry[] = [];
    const trimWheelParts: THREE.BufferGeometry[] = [];
    const rimParts: THREE.BufferGeometry[] = [];
    const lightsParts: THREE.BufferGeometry[] = [];

    const addSideMirrors = (zPos: number, yPos: number, spanX: number) => {
      for (const side of [-1, 1]) {
        trimWheelParts.push(makeBox(0.085, 0.036, 0.055, side * (spanX + 0.03), yPos, zPos, 0x1e242b));
        bodyParts.push(makeBox(0.115, 0.078, 0.115, side * (spanX + 0.09), yPos + 0.015, zPos - 0.012));
        rimParts.push(makeBox(0.095, 0.058, 0.015, side * (spanX + 0.09), yPos + 0.015, zPos - 0.072, 0xcbd5e1));
      }
    };

    const addDoorHandlesAndTrim = (beltY: number, spanX: number, handleZs: number[]) => {
      for (const side of [-1, 1]) {
        for (const hz of handleZs) {
          rimParts.push(makeBox(0.024, 0.032, 0.145, side * (spanX - 0.008), beltY - 0.10, hz, 0x94a3b8));
        }
        // Subtle chrome beltline accent trim along side glass bottom
        rimParts.push(makeBox(0.018, 0.020, spec.wheelbase * 0.88, side * (spanX - 0.042), beltY - 0.01, -0.10, 0xb8c4d0));
      }
    };

    const addLicensePlates = (frontY: number, frontZ: number, rearY: number, rearZ: number) => {
      // Indonesian crisp white/black embossed license plates proud of nose/tail bevel
      trimWheelParts.push(makeBox(0.46, 0.145, 0.026, 0, frontY, frontZ + 0.045, 0x111827));
      rimParts.push(makeBox(0.42, 0.112, 0.030, 0, frontY, frontZ + 0.052, 0xf1f5f9));
      trimWheelParts.push(makeBox(0.46, 0.145, 0.026, 0, rearY, rearZ - 0.045, 0x111827));
      rimParts.push(makeBox(0.42, 0.112, 0.030, 0, rearY, rearZ - 0.052, 0xf1f5f9));
    };

    const addLampClusterBezel = (
      xPos: number,
      yPos: number,
      zPos: number,
      w: number,
      h: number,
      isFront: boolean
    ) => {
      const zSign = isFront ? 1 : -1;
      // Dark interior projector housing cleanly proud of curved nose/tail fascia
      trimWheelParts.push(makeBox(w + 0.038, h + 0.032, 0.065, xPos, yPos, zPos + zSign * 0.014, 0x14181f));
      // Crisp chrome frame bezel surrounding lens
      rimParts.push(makeBox(w + 0.048, 0.016, 0.055, xPos, yPos + h * 0.5 + 0.012, zPos + zSign * 0.024, 0xd1dce8));
      rimParts.push(makeBox(w + 0.048, 0.014, 0.055, xPos, yPos - h * 0.5 - 0.010, zPos + zSign * 0.024, 0xb8c4d0));
    };

    const addWheelWellCavities = (archZList: number[], archRadius: number, bodyHalfW: number) => {
      for (const az of archZList) {
        for (const side of [-1, 1]) {
          // Deep dark fender cavity wrapping the upper half of each wheel
          const cavity = new THREE.CylinderGeometry(archRadius, archRadius, 0.30, 18, 1, false, 0, Math.PI);
          cavity.rotateZ(Math.PI / 2);
          cavity.rotateX(-Math.PI / 2);
          cavity.translate(side * (bodyHalfW - 0.16), wheelR, az);
          trimWheelParts.push(normalizeGeo(cavity, 0x12161c));
          cavity.dispose();

          // Dark matte wheel-arch trim lip arching over the tire
          const archRim = new THREE.TorusGeometry(archRadius + 0.012, 0.024, 8, 18, Math.PI);
          archRim.rotateY(Math.PI / 2);
          archRim.translate(side * (bodyHalfW - 0.012), wheelR + 0.01, az);
          trimWheelParts.push(normalizeGeo(archRim, 0x1e242b));
          archRim.dispose();
        }
      }
    };

    const addHorizontalGrilleSlats = (w: number, h: number, yCenter: number, zFront: number) => {
      const zFace = zFront + 0.038;
      trimWheelParts.push(makeBox(w, h, 0.075, 0, yCenter, zFace - 0.015, 0x14181f));
      // Chrome grille perimeter frame + central badge emblem cleanly proud of beveled front nose
      rimParts.push(makeBox(w + 0.044, 0.022, 0.045, 0, yCenter + h * 0.5, zFace + 0.014, 0xd8e2ec));
      rimParts.push(makeBox(w + 0.044, 0.020, 0.045, 0, yCenter - h * 0.5, zFace + 0.014, 0xb8c4d0));
      rimParts.push(makeBox(0.022, h + 0.02, 0.042, w * 0.5 + 0.01, yCenter, zFace + 0.012, 0xc5d0dc));
      rimParts.push(makeBox(0.022, h + 0.02, 0.042, -(w * 0.5 + 0.01), yCenter, zFace + 0.012, 0xc5d0dc));
      rimParts.push(makeBox(0.092, 0.066, 0.034, 0, yCenter + h * 0.14, zFace + 0.030, 0xe2eaf2));
      const slatCount = 3;
      for (let s = 0; s < slatCount; s++) {
        const sy = yCenter - h * 0.28 + (s / (slatCount - 1)) * (h * 0.56);
        rimParts.push(makeBox(w * 0.94, 0.016, 0.034, 0, sy, zFace + 0.020, 0x8594a6));
      }
    };

    if (type === 'hatchback') {
      // Compact City Car / EV: 3.65m x 1.68m x 1.52m
      const beltY = 0.87;
      const roofY = spec.height - 0.04;
      const cabinBaseW = spec.width - 0.14;
      const roofW = cabinBaseW * 0.82; // True 18% tumblehome inward taper

      // 1. Lower sculpted body with gently sloping hood & shoulder tuck
      const lowerProfile: Array<[number, number]> = [
        [-halfL + 0.08, gc + 0.03],
        [halfL - 0.08, gc + 0.03],
        [halfL + 0.01, gc + 0.22],
        [halfL - 0.04, 0.66],          // Rounded nose crest
        [halfL - 0.64, beltY + 0.01],  // Sloped hood to cowl
        [-halfL + 0.24, beltY + 0.05], // Rising dynamic beltline
        [-halfL + 0.04, 0.78],
        [-halfL - 0.01, gc + 0.22],
      ];
      bodyParts.push(
        sculptAutomotiveExtrude(lowerProfile, spec.width - 0.04, {
          bevelThickness: 0.055,
          bevelSize: 0.045,
          taperTopWidthRatio: 0.94,
          taperBottomWidthRatio: 0.96,
          noseTaperRatio: 0.92,
        })
      );

      // 2. True 18% tumblehome glazed greenhouse (36 deg raked windshield, sloped rear hatch glass)
      const wsBaseZ = halfL - 0.68;
      const wsTopZ = halfL - 1.16; // ~37 deg rake across 0.62m height
      const rearBaseZ = -halfL + 0.26;
      const rearTopZ = -halfL + 0.56;
      const glassProfile: Array<[number, number]> = [
        [rearBaseZ, beltY - 0.02],
        [wsBaseZ, beltY - 0.02],
        [wsTopZ, roofY - 0.06],
        [rearTopZ, roofY - 0.05],
      ];
      glassParts.push(
        sculptAutomotiveExtrude(glassProfile, cabinBaseW, {
          bevelThickness: 0.025,
          bevelSize: 0.02,
          taperTopWidthRatio: 0.82,
          noseTaperRatio: 0.96,
        })
      );

      // 3. Gently crowned roof cap matching tapered greenhouse top
      const roofProfile: Array<[number, number]> = [
        [rearTopZ - 0.04, roofY - 0.085],
        [wsTopZ + 0.03, roofY - 0.085],
        [wsTopZ - 0.06, roofY],
        [rearTopZ + 0.06, roofY],
      ];
      bodyParts.push(
        sculptAutomotiveExtrude(roofProfile, roofW + 0.05, {
          bevelThickness: 0.04,
          bevelSize: 0.035,
          taperTopWidthRatio: 0.94,
          roofCrown: 0.035,
        })
      );

      // 4. Slim dark A/B/C pillars flush with tumblehome taper (left & right separate posts!)
      const xB = cabinBaseW * 0.505;
      const xT = roofW * 0.505;
      trimWheelParts.push(
        ...makeTaperedPillarPair(xB, xT, beltY, roofY - 0.06, wsBaseZ, wsTopZ, 0.075, 0.045, 0x1e242b),
        ...makeTaperedPillarPair(xB * 0.99, xT * 0.99, beltY, roofY - 0.06, -0.06, -0.08, 0.085, 0.04, 0x1e242b),
        ...makeTaperedPillarPair(xB, xT, beltY + 0.02, roofY - 0.05, rearBaseZ + 0.02, rearTopZ, 0.13, 0.048, 0x1e242b)
      );
      bodyParts.push(makeBox(roofW * 0.96, 0.055, 0.16, 0, roofY - 0.01, rearTopZ - 0.07)); // Hatch spoiler

      addSideMirrors(wsBaseZ - 0.08, beltY + 0.05, halfW - 0.07);
      addWheelWellCavities([frontAxleZ, rearAxleZ], wheelR + 0.055, halfW - 0.03);
      addHorizontalGrilleSlats(spec.width * 0.56, 0.21, gc + 0.27, halfL - 0.01);

      // Subtle protruding front & rear bumpers + side sill trim
      trimWheelParts.push(makeBox(spec.width * 0.88, 0.11, 0.14, 0, gc + 0.07, halfL - 0.03, 0x1e242b));
      trimWheelParts.push(makeBox(spec.width * 0.86, 0.13, 0.14, 0, gc + 0.09, -halfL + 0.03, 0x1e242b));

      for (const side of [-1, 1]) {
        const hlX = side * (halfW * 0.64);
        const tlX = side * (halfW * 0.65);
        addLampClusterBezel(hlX, 0.60, halfL + 0.01, 0.27, 0.105, true);
        addLampClusterBezel(tlX, 0.77, -halfL - 0.01, 0.26, 0.125, false);
        lightsParts.push(makeBox(0.26, 0.095, 0.06, hlX, 0.60, halfL + 0.035, 0xfff3d1));
        lightsParts.push(makeBox(0.25, 0.115, 0.06, tlX, 0.77, -halfL - 0.035, 0xdc3545));
      }
      addDoorHandlesAndTrim(beltY, halfW, [0.16, -0.58]);
      addLicensePlates(gc + 0.16, halfL + 0.01, 0.48, -halfL - 0.01);
      lightsParts.push(makeBox(0.32, 0.035, 0.05, 0, roofY - 0.04, rearTopZ - 0.11, 0xdc3545));
    } else if (type === 'mpv') {
      // Modern Family MPV: 4.48m x 1.76m x 1.72m
      const beltY = 0.96;
      const roofY = spec.height - 0.04;
      const cabinBaseW = spec.width - 0.14;
      const roofW = cabinBaseW * 0.82; // True 18% tumblehome taper

      const lowerProfile: Array<[number, number]> = [
        [-halfL + 0.08, gc + 0.03],
        [halfL - 0.08, gc + 0.03],
        [halfL + 0.03, gc + 0.23],     // Sculpted front bumper
        [halfL - 0.04, 0.76],          // Modern upright MPV nose
        [halfL - 0.88, beltY + 0.01],  // Sloping hood to windshield cowl
        [-halfL + 0.16, beltY + 0.03], // Long 3-row beltline
        [-halfL + 0.03, 0.82],
        [-halfL - 0.02, gc + 0.23],    // Rear bumper overhang
      ];
      bodyParts.push(
        sculptAutomotiveExtrude(lowerProfile, spec.width - 0.04, {
          bevelThickness: 0.055,
          bevelSize: 0.045,
          taperTopWidthRatio: 0.95,
          taperBottomWidthRatio: 0.96,
          noseTaperRatio: 0.93,
        })
      );

      // 3-row tapered greenhouse (35 deg windshield rake, crisp D-pillar slope)
      const wsBaseZ = halfL - 0.92;
      const wsTopZ = halfL - 1.44;
      const rearBaseZ = -halfL + 0.19;
      const rearTopZ = -halfL + 0.42;
      const glassProfile: Array<[number, number]> = [
        [rearBaseZ, beltY - 0.02],
        [wsBaseZ, beltY - 0.02],
        [wsTopZ, roofY - 0.06],
        [rearTopZ, roofY - 0.05],
      ];
      glassParts.push(
        sculptAutomotiveExtrude(glassProfile, cabinBaseW, {
          bevelThickness: 0.025,
          bevelSize: 0.02,
          taperTopWidthRatio: 0.82,
          noseTaperRatio: 0.96,
        })
      );

      // Gently crowned roof + sleek rails
      const roofProfile: Array<[number, number]> = [
        [rearTopZ - 0.04, roofY - 0.085],
        [wsTopZ + 0.03, roofY - 0.085],
        [wsTopZ - 0.07, roofY],
        [rearTopZ + 0.05, roofY],
      ];
      bodyParts.push(
        sculptAutomotiveExtrude(roofProfile, roofW + 0.05, {
          bevelThickness: 0.04,
          bevelSize: 0.035,
          taperTopWidthRatio: 0.95,
          roofCrown: 0.038,
        })
      );

      // Slim dark A, B, C, D pillars tucked cleanly along the tapered glass
      const xB = cabinBaseW * 0.505;
      const xT = roofW * 0.505;
      trimWheelParts.push(
        ...makeTaperedPillarPair(xB, xT, beltY, roofY - 0.06, wsBaseZ, wsTopZ, 0.08, 0.045, 0x1e242b),
        ...makeTaperedPillarPair(xB * 0.99, xT * 0.99, beltY, roofY - 0.06, 0.30, 0.28, 0.085, 0.04, 0x1e242b),
        ...makeTaperedPillarPair(xB * 0.99, xT * 0.99, beltY, roofY - 0.06, -0.72, -0.72, 0.09, 0.04, 0x1e242b),
        ...makeTaperedPillarPair(xB, xT, beltY + 0.01, roofY - 0.05, rearBaseZ + 0.02, rearTopZ, 0.14, 0.048, 0x1e242b)
      );

      for (const side of [-1, 1]) {
        trimWheelParts.push(makeBox(0.045, 0.045, 2.05, side * (roofW * 0.44), roofY + 0.032, -0.35, 0x3f4a57));
        trimWheelParts.push(makeBox(0.05, 0.09, spec.wheelbase - wheelR * 2.25, side * (halfW - 0.03), gc + 0.055, 0, 0x1e242b));
      }

      addSideMirrors(wsBaseZ - 0.08, beltY + 0.07, halfW - 0.06);
      addWheelWellCavities([frontAxleZ, rearAxleZ], wheelR + 0.065, halfW - 0.03);
      addHorizontalGrilleSlats(spec.width * 0.62, 0.27, gc + 0.35, halfL);

      trimWheelParts.push(makeBox(spec.width * 0.92, 0.13, 0.16, 0, gc + 0.09, halfL - 0.01, 0x242c36));
      trimWheelParts.push(makeBox(spec.width * 0.90, 0.14, 0.15, 0, gc + 0.10, -halfL + 0.01, 0x242c36));

      for (const side of [-1, 1]) {
        const hlX = side * (halfW * 0.65);
        const tlX = side * (halfW * 0.66);
        addLampClusterBezel(hlX, 0.71, halfL + 0.015, 0.30, 0.115, true);
        addLampClusterBezel(tlX, 0.86, -halfL - 0.015, 0.28, 0.145, false);
        lightsParts.push(makeBox(0.29, 0.105, 0.065, hlX, 0.71, halfL + 0.042, 0xfff3d1));
        lightsParts.push(makeBox(0.27, 0.135, 0.06, tlX, 0.86, -halfL - 0.042, 0xdc3545));
      }
      addDoorHandlesAndTrim(beltY, halfW, [0.42, -0.55]);
      addLicensePlates(gc + 0.20, halfL + 0.02, 0.56, -halfL - 0.01);
      lightsParts.push(makeBox(0.38, 0.038, 0.05, 0, roofY - 0.04, rearTopZ - 0.08, 0xdc3545));
    } else if (type === 'sedan') {
      // Sleek Modern 3-Box Sedan: 4.66m x 1.80m x 1.44m
      const beltY = 0.85;
      const roofY = spec.height - 0.035;
      const cabinBaseW = spec.width - 0.16;
      const roofW = cabinBaseW * 0.82; // True 18% tumblehome inward taper

      const lowerProfile: Array<[number, number]> = [
        [-halfL + 0.08, gc + 0.03],
        [halfL - 0.08, gc + 0.03],
        [halfL + 0.03, gc + 0.19],
        [halfL - 0.04, 0.64],          // Sleek aerodynamic nose
        [halfL - 1.12, beltY],         // Long sculpted hood
        [-halfL + 0.82, beltY + 0.03], // Rear deck shoulder
        [-halfL + 0.04, 0.80],         // Crisp trunk lip
        [-halfL - 0.01, gc + 0.21],
      ];
      bodyParts.push(
        sculptAutomotiveExtrude(lowerProfile, spec.width - 0.04, {
          bevelThickness: 0.055,
          bevelSize: 0.045,
          taperTopWidthRatio: 0.94,
          taperBottomWidthRatio: 0.96,
          noseTaperRatio: 0.91,
        })
      );

      // Aerodynamic 3-box greenhouse (38 deg windshield & fastback rear glass)
      const wsBaseZ = halfL - 1.16;
      const wsTopZ = halfL - 1.80;
      const rearBaseZ = -halfL + 0.88;
      const rearTopZ = -halfL + 1.54;
      const glassProfile: Array<[number, number]> = [
        [rearBaseZ, beltY - 0.02],
        [wsBaseZ, beltY - 0.02],
        [wsTopZ, roofY - 0.05],
        [rearTopZ, roofY - 0.05],
      ];
      glassParts.push(
        sculptAutomotiveExtrude(glassProfile, cabinBaseW, {
          bevelThickness: 0.025,
          bevelSize: 0.02,
          taperTopWidthRatio: 0.82,
          noseTaperRatio: 0.95,
        })
      );

      // Gently arched coupe-sedan roof cap
      const roofProfile: Array<[number, number]> = [
        [rearTopZ - 0.04, roofY - 0.08],
        [wsTopZ + 0.03, roofY - 0.08],
        [wsTopZ - 0.08, roofY],
        [rearTopZ + 0.08, roofY],
      ];
      bodyParts.push(
        sculptAutomotiveExtrude(roofProfile, roofW + 0.04, {
          bevelThickness: 0.038,
          bevelSize: 0.032,
          taperTopWidthRatio: 0.93,
          roofCrown: 0.035,
        })
      );

      // Slim dark raked A, B, C pillars
      const xB = cabinBaseW * 0.505;
      const xT = roofW * 0.505;
      trimWheelParts.push(
        ...makeTaperedPillarPair(xB, xT, beltY, roofY - 0.05, wsBaseZ, wsTopZ, 0.075, 0.042, 0x1e242b),
        ...makeTaperedPillarPair(xB * 0.99, xT * 0.99, beltY, roofY - 0.05, -0.06, -0.08, 0.085, 0.04, 0x1e242b),
        ...makeTaperedPillarPair(xB, xT, beltY + 0.01, roofY - 0.05, rearBaseZ, rearTopZ, 0.11, 0.045, 0x1e242b)
      );

      addSideMirrors(wsBaseZ - 0.08, beltY + 0.05, halfW - 0.06);
      addWheelWellCavities([frontAxleZ, rearAxleZ], wheelR + 0.055, halfW - 0.03);
      addHorizontalGrilleSlats(spec.width * 0.64, 0.19, gc + 0.24, halfL + 0.01);

      trimWheelParts.push(makeBox(spec.width * 0.88, 0.09, 0.13, 0, gc + 0.06, halfL - 0.02, 0x1e242b));
      trimWheelParts.push(makeBox(spec.width * 0.86, 0.12, 0.13, 0, gc + 0.08, -halfL + 0.02, 0x1e242b));

      for (const side of [-1, 1]) {
        const hlX = side * (halfW * 0.65);
        const tlX = side * (halfW * 0.65);
        addLampClusterBezel(hlX, 0.59, halfL + 0.015, 0.33, 0.085, true);
        addLampClusterBezel(tlX, 0.74, -halfL - 0.015, 0.35, 0.095, false);
        lightsParts.push(makeBox(0.32, 0.078, 0.065, hlX, 0.59, halfL + 0.042, 0xfff3d1));
        lightsParts.push(makeBox(0.34, 0.088, 0.06, tlX, 0.74, -halfL - 0.042, 0xdc3545));
      }
      addDoorHandlesAndTrim(beltY, halfW, [0.18, -0.68]);
      addLicensePlates(gc + 0.16, halfL + 0.02, 0.52, -halfL - 0.01);
      lightsParts.push(makeBox(0.36, 0.032, 0.05, 0, beltY + 0.04, rearBaseZ + 0.04, 0xdc3545));
    } else {
      // Modern Urban Shuttle / Microbus: 6.35m x 2.12m x 2.62m
      const beltY = 1.20;
      const roofY = spec.height - 0.05;
      const cabinBaseW = spec.width - 0.10;
      const roofW = cabinBaseW * 0.88; // Clean subtle transit tumblehome

      const lowerProfile: Array<[number, number]> = [
        [-halfL + 0.08, gc + 0.02],
        [halfL - 0.08, gc + 0.02],
        [halfL + 0.02, gc + 0.24],
        [halfL - 0.04, beltY + 0.02],
        [-halfL + 0.04, beltY + 0.02],
        [-halfL - 0.01, gc + 0.23],
      ];
      bodyParts.push(
        sculptAutomotiveExtrude(lowerProfile, spec.width - 0.04, {
          bevelThickness: 0.055,
          bevelSize: 0.045,
          taperTopWidthRatio: 0.98,
          noseTaperRatio: 0.96,
        })
      );

      // Panoramic tinted glass band with raked front transit windshield
      const wsBaseZ = halfL - 0.08;
      const wsTopZ = halfL - 0.42;
      const rearBaseZ = -halfL + 0.10;
      const rearTopZ = -halfL + 0.20;
      const glassProfile: Array<[number, number]> = [
        [rearBaseZ, beltY - 0.02],
        [wsBaseZ, beltY - 0.02],
        [wsTopZ, roofY - 0.16],
        [rearTopZ, roofY - 0.15],
      ];
      glassParts.push(
        sculptAutomotiveExtrude(glassProfile, cabinBaseW, {
          bevelThickness: 0.025,
          bevelSize: 0.02,
          taperTopWidthRatio: 0.88,
          noseTaperRatio: 0.97,
        })
      );

      // Gently crowned shuttle roof + sleek matte grey AC pod
      const roofProfile: Array<[number, number]> = [
        [rearTopZ - 0.04, roofY - 0.18],
        [wsTopZ + 0.04, roofY - 0.18],
        [wsTopZ - 0.12, roofY],
        [rearTopZ + 0.08, roofY],
      ];
      bodyParts.push(
        sculptAutomotiveExtrude(roofProfile, roofW + 0.06, {
          bevelThickness: 0.045,
          bevelSize: 0.04,
          taperTopWidthRatio: 0.96,
          roofCrown: 0.045,
        })
      );
      trimWheelParts.push(makeBox(1.18, 0.15, 1.85, 0, roofY + 0.075, -0.25, 0xc2cbd4));

      // Slim dark vertical transit mullions along both flanks
      const xB = cabinBaseW * 0.504;
      const xT = roofW * 0.504;
      const pillarZs = [1.70, 0.58, -0.54, -1.66];
      trimWheelParts.push(
        ...makeTaperedPillarPair(xB, xT, beltY, roofY - 0.16, wsBaseZ - 0.03, wsTopZ, 0.11, 0.045, 0x1e242b),
        ...makeTaperedPillarPair(xB, xT, beltY, roofY - 0.15, rearBaseZ + 0.03, rearTopZ, 0.13, 0.045, 0x1e242b)
      );
      for (const pz of pillarZs) {
        trimWheelParts.push(
          ...makeTaperedPillarPair(xB, xT, beltY, roofY - 0.16, pz, pz, 0.08, 0.04, 0x1e242b)
        );
      }

      // Calm muted steel-navy transit livery stripe (NO garish bright pink!)
      for (const side of [-1, 1]) {
        trimWheelParts.push(makeBox(0.035, 0.14, spec.length - 0.44, side * (halfW - 0.015), beltY - 0.18, 0, 0x23395b));
      }

      addSideMirrors(halfL - 0.14, beltY + 0.16, halfW - 0.04);
      addWheelWellCavities([frontAxleZ, rearAxleZ], wheelR + 0.075, halfW - 0.03);
      addHorizontalGrilleSlats(spec.width * 0.70, 0.32, gc + 0.35, halfL);

      trimWheelParts.push(makeBox(spec.width * 0.94, 0.18, 0.16, 0, gc + 0.10, halfL - 0.01, 0x1e242b));
      trimWheelParts.push(makeBox(spec.width * 0.93, 0.18, 0.16, 0, gc + 0.10, -halfL + 0.01, 0x1e242b));
      trimWheelParts.push(makeBox(1.34, 0.21, 0.08, 0, roofY - 0.22, wsTopZ + 0.05, 0x151a22));

      for (const side of [-1, 1]) {
        addLampClusterBezel(side * (halfW - 0.30), gc + 0.39, halfL, 0.30, 0.15, true);
        addLampClusterBezel(side * (halfW - 0.24), gc + 0.54, -halfL, 0.22, 0.28, false);
        lightsParts.push(makeBox(0.30, 0.15, 0.07, side * (halfW - 0.30), gc + 0.39, halfL, 0xfff3d1));
        lightsParts.push(makeBox(0.22, 0.28, 0.06, side * (halfW - 0.24), gc + 0.54, -halfL, 0xdc3545));
      }
      addLicensePlates(gc + 0.20, halfL + 0.02, gc + 0.24, -halfL - 0.02);
      lightsParts.push(makeBox(1.14, 0.11, 0.05, 0, roofY - 0.22, wsTopZ + 0.08, 0xfde68a));
    }

    // Clone static trim & chrome bezel parts BEFORE adding static wheels so driven vehicles can spin real 3D wheels
    const trimStaticOnlyParts = trimWheelParts.map((g) => g.clone());
    const rimStaticOnlyParts = rimParts.map((g) => g.clone());

    // 4 Realistic Multi-Part 3D Wheels (matte rubber tire + brake rotor/caliper + 5-spoke metallic alloy rim)
    const trackHalfX = halfW - wheelW * 0.46;
    const wheelMounts: VehicleWheelMountPoint[] = [
      { x: trackHalfX, y: wheelR, z: frontAxleZ, radius: wheelR, width: wheelW, isFront: true, isRightSide: false },
      { x: -trackHalfX, y: wheelR, z: frontAxleZ, radius: wheelR, width: wheelW, isFront: true, isRightSide: true },
      { x: trackHalfX, y: wheelR, z: rearAxleZ, radius: wheelR, width: wheelW, isFront: false, isRightSide: false },
      { x: -trackHalfX, y: wheelR, z: rearAxleZ, radius: wheelR, width: wheelW, isFront: false, isRightSide: true },
    ];
    for (const wm of wheelMounts) {
      buildWheelParts(wm.x, wm.y, wm.z, wm.radius, wm.width, wm.isRightSide, trimWheelParts, rimParts, false);
    }

    const bodyGeo = safeMerge(bodyParts, false);
    const glassGeo = safeMerge(glassParts, false);
    const trimWheelGeo = safeMerge(trimWheelParts, true);
    const rimGeo = safeMerge(rimParts, true);
    const lightsGeo = safeMerge(lightsParts, true);
    const trimStaticOnlyGeo = safeMerge(trimStaticOnlyParts, true);
    const rimStaticOnlyGeo = safeMerge(rimStaticOnlyParts, true);

    // Exact ground calibration: shift all vehicle geometries so lowest tire contact sits at Y = 0.000m
    trimWheelGeo.computeBoundingBox();
    const minY = trimWheelGeo.boundingBox ? trimWheelGeo.boundingBox.min.y : 0;
    if (Math.abs(minY) > 1e-5) {
      const liftY = -minY;
      bodyGeo.translate(0, liftY, 0);
      glassGeo.translate(0, liftY, 0);
      trimWheelGeo.translate(0, liftY, 0);
      rimGeo.translate(0, liftY, 0);
      lightsGeo.translate(0, liftY, 0);
      trimStaticOnlyGeo.translate(0, liftY, 0);
      rimStaticOnlyGeo.translate(0, liftY, 0);
      for (const wm of wheelMounts) wm.y += liftY;
      bodyGeo.computeBoundingBox();
      glassGeo.computeBoundingBox();
      trimWheelGeo.computeBoundingBox();
      rimGeo.computeBoundingBox();
      lightsGeo.computeBoundingBox();
      trimStaticOnlyGeo.computeBoundingBox();
      rimStaticOnlyGeo.computeBoundingBox();
    }

    // Soft underbody contact drop-shadow oval sitting cleanly at Y = +0.025m above road asphalt
    const shadowGeo = new THREE.PlaneGeometry(spec.width * 1.12, spec.length * 1.08);
    shadowGeo.rotateX(-Math.PI / 2);
    shadowGeo.translate(0, 0.025, 0);
    shadowGeo.computeBoundingBox();
    shadowGeo.computeBoundingSphere();

    return {
      spec,
      bodyGeo,
      glassGeo,
      trimWheelGeo,
      rimGeo,
      lightsGeo,
      shadowGeo,
      trimStaticOnlyGeo,
      rimStaticOnlyGeo,
      wheelMounts,
    };
  }

  /**
   * Builds a flat, softly-tapered asphalt headlight light-cone fan decal (+Z ahead of bumper)
   * with warm halogen vertex gradient fading smoothly to zero for AdditiveBlending.
   */
  public static buildHeadlightConeGeometry(): THREE.BufferGeometry {
    const zNear = 1.95;
    const zFar = 9.5;
    const nearHalfW = 0.68;
    const farHalfW = 2.45;
    const y = 0.045;

    const positions = new Float32Array([
      -nearHalfW, y, zNear,
       nearHalfW, y, zNear,
       farHalfW,  y, zFar,

      -nearHalfW, y, zNear,
       farHalfW,  y, zFar,
      -farHalfW,  y, zFar,
    ]);
    const normals = new Float32Array([
      0, 1, 0,  0, 1, 0,  0, 1, 0,
      0, 1, 0,  0, 1, 0,  0, 1, 0,
    ]);
    const nearCol = new THREE.Color(0xfff1c2);
    const colors = new Float32Array([
      nearCol.r, nearCol.g, nearCol.b,
      nearCol.r, nearCol.g, nearCol.b,
      0, 0, 0,

      nearCol.r, nearCol.g, nearCol.b,
      0, 0, 0,
      0, 0, 0,
    ]);

    const uvs = new Float32Array([
      0, 0,
      1, 0,
      1, 1,

      0, 0,
      1, 1,
      0, 1,
    ]);

    const geom = new THREE.BufferGeometry();
    geom.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    geom.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
    geom.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
    geom.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    geom.computeBoundingBox();
    geom.computeBoundingSphere();
    return geom;
  }

  /**
   * Builds a sculpted Nusantara scooter ('compact_scooter' or 'maxi_scooter') with
   * matte charcoal tires, muted alloy wheel hubs (#7D8A99), fairing + dark windshield,
   * flat/two-tier saddle, muffler, mirrors, LED headlight/taillight, and a seated
   * organic helmeted rider (`riderGeo`, vertex-colored).
   */
  private static buildScooterArchetype(
    type: 'compact_scooter' | 'maxi_scooter',
    spec: VehicleArchetypeSpec
  ): VehicleGeometryBundle {
    const isMaxi = type === 'maxi_scooter';
    const bodyParts: THREE.BufferGeometry[] = [];
    const glassParts: THREE.BufferGeometry[] = [];
    const trimWheelParts: THREE.BufferGeometry[] = [];
    const rimParts: THREE.BufferGeometry[] = [];
    const lightsParts: THREE.BufferGeometry[] = [];
    const riderParts: THREE.BufferGeometry[] = [];

    const wheelR = spec.tireRadius;
    const wheelW = spec.tireWidth;
    const frontAxleZ = spec.wheelbase * 0.5;
    const rearAxleZ = -spec.wheelbase * 0.5;
    const bodyW = isMaxi ? 0.52 : 0.44;
    const deckY = isMaxi ? 0.34 : 0.31;

    // 1. Fork, twin rear shock springs, & swingarm braces (wheels added after cloning static trim)
    for (const side of [-1, 1]) {
      // Front telescopic fork tubes (metallic chrome upper + dark lower stanchion)
      trimWheelParts.push(
        makeBox(0.036, wheelR * 1.9, 0.045, side * (wheelW * 0.68), wheelR + 0.19, frontAxleZ - 0.05, 0x2a313b, 0.22)
      );
      rimParts.push(
        makeBox(0.024, wheelR * 0.9, 0.026, side * (wheelW * 0.68), wheelR + 0.36, frontAxleZ - 0.09, 0xcbd5e1, 0.22)
      );
      // Rear swingarm + metallic twin rear coil shocks
      trimWheelParts.push(
        makeBox(0.042, 0.065, 0.46, side * (wheelW * 0.72), wheelR + 0.02, rearAxleZ + 0.22, 0x2a313b)
      );
      rimParts.push(
        makeBox(0.032, 0.26, 0.032, side * (wheelW * 0.85), wheelR + 0.18, rearAxleZ + 0.04, 0xb8c4d0, -0.20)
      );
    }

    // 2. Front fender, swept front apron/fairing, side panels, rear tail cowl (painted bodyGeo)
    bodyParts.push(makeBox(wheelW * 1.38, 0.08, wheelR * 1.65, 0, wheelR * 1.88, frontAxleZ + 0.03, undefined, -0.18));
    // Sculpted side-profile chassis (extruded thin bevel for smooth scooter silhouette)
    const lowerShape = new THREE.Shape();
    lowerShape.moveTo(rearAxleZ - 0.24, deckY + 0.06);
    lowerShape.lineTo(rearAxleZ + 0.34, deckY);
    lowerShape.lineTo(frontAxleZ - 0.24, deckY);
    lowerShape.lineTo(frontAxleZ - 0.06, isMaxi ? 0.94 : 0.86);
    lowerShape.lineTo(frontAxleZ + 0.16, isMaxi ? 0.92 : 0.82);
    lowerShape.lineTo(frontAxleZ + 0.22, isMaxi ? 0.62 : 0.58);
    lowerShape.lineTo(frontAxleZ - 0.08, deckY - 0.02);
    lowerShape.lineTo(rearAxleZ + 0.26, deckY - 0.03);
    lowerShape.lineTo(rearAxleZ - 0.22, isMaxi ? 0.64 : 0.60);
    lowerShape.closePath();

    // Extrude in XY (shape X = local Z, shape Y = local Y), then rotate so +shapeX faces +Z
    const chassisExtrude = new THREE.ExtrudeGeometry(lowerShape, {
      depth: bodyW * 0.82,
      bevelEnabled: true,
      bevelThickness: 0.045,
      bevelSize: 0.03,
      bevelSegments: 2,
    });
    chassisExtrude.translate(0, 0, -(bodyW * 0.82) * 0.5);
    chassisExtrude.rotateY(-Math.PI / 2);
    bodyParts.push(normalizeGeo(chassisExtrude));
    chassisExtrude.dispose();

    // Rear side fairings wider for maxi scooter
    const rearW = isMaxi ? bodyW * 0.98 : bodyW * 0.88;
    bodyParts.push(makeBox(rearW, isMaxi ? 0.28 : 0.24, isMaxi ? 0.78 : 0.68, 0, isMaxi ? 0.66 : 0.62, rearAxleZ + 0.18, undefined, -0.09));
    // Front nose fairing & handlebar cowling
    bodyParts.push(makeBox(isMaxi ? 0.50 : 0.42, isMaxi ? 0.34 : 0.28, 0.34, 0, isMaxi ? 0.84 : 0.78, frontAxleZ - 0.04, undefined, 0.22));
    bodyParts.push(makeBox(0.30, 0.14, 0.18, 0, isMaxi ? 1.03 : 0.99, frontAxleZ - 0.15, undefined, 0.08));

    // Floorboard deck (matte charcoal)
    trimWheelParts.push(makeBox(bodyW * 0.94, 0.055, isMaxi ? 0.60 : 0.52, 0, deckY + 0.02, 0.06, 0x1e242b));
    if (isMaxi) {
      // Center fuel tunnel typical of maxi scooters
      trimWheelParts.push(makeBox(0.18, 0.20, 0.50, 0, deckY + 0.12, 0.08, 0x20262e));
    }

    // Saddle (flat bench on compact, stepped two-tier touring saddle on maxi)
    if (isMaxi) {
      trimWheelParts.push(makeBox(0.36, 0.12, 0.44, 0, 0.75, -0.02, 0x22262c, 0.03));
      trimWheelParts.push(makeBox(0.34, 0.11, 0.40, 0, 0.83, -0.44, 0x22262c, -0.05));
    } else {
      trimWheelParts.push(makeBox(0.31, 0.10, 0.72, 0, 0.74, -0.22, 0x22262c, -0.04));
    }

    // Handlebars, grips & twin mirrors
    const hbY = isMaxi ? 1.02 : 0.99;
    const hbZ = frontAxleZ - 0.18;
    const hbSpan = isMaxi ? 0.72 : 0.66;
    trimWheelParts.push(makeBox(hbSpan, 0.035, 0.035, 0, hbY, hbZ, 0x2c343f));
    for (const side of [-1, 1]) {
      trimWheelParts.push(makeBox(0.11, 0.042, 0.042, side * (hbSpan * 0.46), hbY, hbZ - 0.02, 0x15181d));
      trimWheelParts.push(makeBox(0.018, 0.18, 0.018, side * (hbSpan * 0.34), hbY + 0.10, hbZ + 0.01, 0x252b34, 0, 0, side * -0.18));
      trimWheelParts.push(makeBox(0.095, 0.06, 0.028, side * (hbSpan * 0.41), hbY + 0.19, hbZ + 0.01, 0x1e242b));
    }

    // Exhaust muffler + metallic heat shield on the right side (-X when facing +Z)
    const muffler = new THREE.CylinderGeometry(0.052, 0.044, 0.56, 14);
    muffler.rotateX(Math.PI / 2 - 0.16);
    muffler.translate(-(wheelW * 0.62 + 0.09), wheelR + 0.12, rearAxleZ + 0.12);
    trimWheelParts.push(normalizeGeo(muffler, 0x2b323c));
    muffler.dispose();
    rimParts.push(makeBox(0.022, 0.072, 0.34, -(wheelW * 0.62 + 0.135), wheelR + 0.13, rearAxleZ + 0.12, 0xb8c4d0, -0.16));

    // Rear chrome passenger grab rail + embossed license plate & rear mudguard
    rimParts.push(makeBox(bodyW * 0.78, 0.032, 0.042, 0, isMaxi ? 0.87 : 0.78, rearAxleZ - 0.08, 0xb8c4d0));
    trimWheelParts.push(makeBox(0.17, 0.24, 0.03, 0, wheelR + 0.22, rearAxleZ - 0.25, 0x1b2028, -0.35));
    rimParts.push(makeBox(0.18, 0.10, 0.022, 0, wheelR + 0.20, rearAxleZ - 0.275, 0xf1f5f9, -0.35));

    // Front shield dark air-intake V-trim, chrome emblem & embossed front license plate cleanly proud of front bevel
    trimWheelParts.push(makeBox(isMaxi ? 0.28 : 0.22, 0.22, 0.045, 0, isMaxi ? 0.66 : 0.63, frontAxleZ + 0.225, 0x161b22, 0.18));
    rimParts.push(makeBox(0.16, 0.082, 0.024, 0, isMaxi ? 0.56 : 0.54, frontAxleZ + 0.255, 0xf1f5f9, 0.18));
    rimParts.push(makeBox(0.065, 0.045, 0.026, 0, isMaxi ? 0.72 : 0.69, frontAxleZ + 0.252, 0xdce5f0, 0.18));

    // 3. Windshield / visor (dark sleek glass)
    if (isMaxi) {
      const wind = makeBox(0.36, 0.40, 0.026, 0, 1.18, frontAxleZ + 0.02, undefined, -0.44);
      glassParts.push(wind);
    } else {
      const visor = makeBox(0.26, 0.16, 0.024, 0, 1.07, frontAxleZ - 0.04, undefined, -0.40);
      glassParts.push(visor);
    }

    // 4. Chrome-bezeled LED Headlight (warm white), twin turn accents & Taillight (crimson) clearly visible on fascia
    const hlW = isMaxi ? 0.34 : 0.24;
    const hlH = isMaxi ? 0.105 : 0.115;
    const hlY = isMaxi ? 0.84 : 0.80;
    const hlZ = frontAxleZ + 0.22;
    trimWheelParts.push(makeBox(hlW + 0.055, hlH + 0.045, 0.055, 0, hlY, hlZ - 0.01, 0x14181f));
    rimParts.push(makeBox(hlW + 0.048, hlH + 0.036, 0.048, 0, hlY, hlZ + 0.008, 0xd1dce8));
    lightsParts.push(makeBox(hlW, hlH, 0.052, 0, hlY, hlZ + 0.025, 0xfff3d1));
    for (const side of [-1, 1]) {
      lightsParts.push(makeBox(0.055, 0.048, 0.045, side * (hlW * 0.56), hlY - 0.09, hlZ + 0.015, 0xfbbf24));
    }
    const tlW = isMaxi ? 0.26 : 0.18;
    const tlY = isMaxi ? 0.74 : 0.68;
    const tlZ = rearAxleZ - 0.24;
    trimWheelParts.push(makeBox(tlW + 0.048, 0.105, 0.048, 0, tlY, tlZ + 0.01, 0x14181f));
    rimParts.push(makeBox(tlW + 0.038, 0.092, 0.042, 0, tlY, tlZ - 0.006, 0xd1dce8));
    lightsParts.push(makeBox(tlW, 0.068, 0.050, 0, tlY, tlZ - 0.020, 0xdc3545));

    // 5. Seated organic helmeted rider (`riderGeo`, vertex-colored so shirt/jacket/helmet look natural)
    const jacketColor = isMaxi ? 0x334155 : 0x3b5b7c;
    const pantsColor = 0x263140;
    const shoeColor = 0x1b2028;
    const skinColor = 0xd8b094;
    const helmetColor = isMaxi ? 0x1e293b : 0xdbeafe;
    const visorColor = 0x111827;

    const addCapsulePart = (
      r: number,
      len: number,
      x: number,
      y: number,
      z: number,
      col: number,
      rotX = 0,
      rotZ = 0
    ) => {
      const g = new THREE.CapsuleGeometry(r, len, 4, 10);
      if (rotX) g.rotateX(rotX);
      if (rotZ) g.rotateZ(rotZ);
      g.translate(x, y, z);
      riderParts.push(normalizeGeo(g, col));
      g.dispose();
    };

    const seatHipY = isMaxi ? 0.84 : 0.81;
    const seatHipZ = isMaxi ? -0.10 : -0.14;
    // Pelvis & torso leaning slightly forward toward handlebars
    addCapsulePart(0.115, 0.28, 0, seatHipY + 0.24, seatHipZ + 0.05, jacketColor, 0.18);
    // Shoulders
    const sh = new THREE.SphereGeometry(0.14, 10, 8);
    sh.scale(1.38, 0.72, 0.85);
    sh.translate(0, seatHipY + 0.42, seatHipZ + 0.10);
    riderParts.push(normalizeGeo(sh, jacketColor));
    sh.dispose();
    // Neck & Helmeted Head (clean rounded helmet + dark visor)
    const helmet = new THREE.SphereGeometry(0.125, 12, 10);
    helmet.scale(0.96, 1.05, 1.12);
    helmet.translate(0, seatHipY + 0.64, seatHipZ + 0.14);
    riderParts.push(normalizeGeo(helmet, helmetColor));
    helmet.dispose();
    const hVisor = new THREE.SphereGeometry(0.108, 10, 6, -Math.PI * 0.38, Math.PI * 0.76, Math.PI * 0.32, Math.PI * 0.34);
    hVisor.rotateY(Math.PI * 0.5);
    hVisor.translate(0, seatHipY + 0.64, seatHipZ + 0.18);
    riderParts.push(normalizeGeo(hVisor, visorColor));
    hVisor.dispose();
    // Slight chin/neck skin reveal
    const neck = new THREE.CylinderGeometry(0.048, 0.054, 0.08, 8);
    neck.translate(0, seatHipY + 0.50, seatHipZ + 0.12);
    riderParts.push(normalizeGeo(neck, skinColor));
    neck.dispose();

    // Arms reaching grips & legs resting on floorboards
    for (const side of [-1, 1]) {
      // Upper arm + forearm reaching toward handlebar grip
      addCapsulePart(0.048, 0.24, side * 0.19, seatHipY + 0.33, seatHipZ + 0.18, jacketColor, 0.78, side * 0.14);
      addCapsulePart(0.040, 0.22, side * 0.27, hbY + 0.01, hbZ - 0.11, jacketColor, 1.32, side * -0.18);
      const hand = new THREE.SphereGeometry(0.036, 6, 6);
      hand.translate(side * (hbSpan * 0.44), hbY, hbZ - 0.02);
      riderParts.push(normalizeGeo(hand, skinColor));
      hand.dispose();

      // Thighs forward + calves down to footboard deck + shoes
      addCapsulePart(0.068, 0.26, side * 0.135, seatHipY - 0.02, seatHipZ + 0.18, pantsColor, 1.32, side * -0.06);
      addCapsulePart(0.055, 0.28, side * 0.155, deckY + 0.24, seatHipZ + 0.32, pantsColor, 0.12);
      riderParts.push(makeBox(0.09, 0.065, 0.21, side * 0.155, deckY + 0.075, seatHipZ + 0.37, shoeColor));
    }

    // Clone static chassis trim before adding 2 true 3D multi-part scooter wheels (brake disc + 5-spoke rims)
    const trimStaticOnlyParts = trimWheelParts.map((g) => g.clone());
    const rimStaticOnlyParts = rimParts.map((g) => g.clone());
    const wheelMounts: VehicleWheelMountPoint[] = [
      { x: 0, y: wheelR, z: frontAxleZ, radius: wheelR, width: wheelW, isFront: true, isRightSide: false },
      { x: 0, y: wheelR, z: rearAxleZ, radius: wheelR, width: wheelW, isFront: false, isRightSide: false },
    ];
    for (const wm of wheelMounts) {
      buildWheelParts(wm.x, wm.y, wm.z, wm.radius, wm.width, false, trimWheelParts, rimParts, true);
    }

    const bodyGeo = safeMerge(bodyParts, false);
    const glassGeo = safeMerge(glassParts, false);
    const trimWheelGeo = safeMerge(trimWheelParts, true);
    const rimGeo = safeMerge(rimParts, true);
    const lightsGeo = safeMerge(lightsParts, true);
    const riderGeo = safeMerge(riderParts, true);
    const trimStaticOnlyGeo = safeMerge(trimStaticOnlyParts, true);
    const rimStaticOnlyGeo = safeMerge(rimStaticOnlyParts, true);

    // Ground calibration so lowest tire contact sits exactly at Y = 0.000m
    trimWheelGeo.computeBoundingBox();
    const minY = trimWheelGeo.boundingBox ? trimWheelGeo.boundingBox.min.y : 0;
    if (Math.abs(minY) > 1e-5) {
      const liftY = -minY;
      bodyGeo.translate(0, liftY, 0);
      glassGeo.translate(0, liftY, 0);
      trimWheelGeo.translate(0, liftY, 0);
      rimGeo.translate(0, liftY, 0);
      lightsGeo.translate(0, liftY, 0);
      riderGeo.translate(0, liftY, 0);
      trimStaticOnlyGeo.translate(0, liftY, 0);
      rimStaticOnlyGeo.translate(0, liftY, 0);
      for (const wm of wheelMounts) wm.y += liftY;
    }
    bodyGeo.computeBoundingBox();
    glassGeo.computeBoundingBox();
    trimWheelGeo.computeBoundingBox();
    rimGeo.computeBoundingBox();
    lightsGeo.computeBoundingBox();
    riderGeo.computeBoundingBox();
    trimStaticOnlyGeo.computeBoundingBox();
    rimStaticOnlyGeo.computeBoundingBox();

    const shadowGeo = new THREE.PlaneGeometry(spec.width * 1.25, spec.length * 1.08);
    shadowGeo.rotateX(-Math.PI / 2);
    shadowGeo.translate(0, 0.025, 0);
    shadowGeo.computeBoundingBox();
    shadowGeo.computeBoundingSphere();

    return {
      spec,
      bodyGeo,
      glassGeo,
      trimWheelGeo,
      rimGeo,
      lightsGeo,
      shadowGeo,
      riderGeo,
      trimStaticOnlyGeo,
      rimStaticOnlyGeo,
      wheelMounts,
    };
  }

  public static disposeCache(): void {
    for (const bundle of this.cache.values()) {
      bundle.bodyGeo.dispose();
      bundle.glassGeo.dispose();
      bundle.trimWheelGeo.dispose();
      bundle.rimGeo.dispose();
      bundle.lightsGeo.dispose();
      bundle.shadowGeo.dispose();
      bundle.riderGeo?.dispose();
      bundle.trimStaticOnlyGeo?.dispose();
      bundle.rimStaticOnlyGeo?.dispose();
    }
    this.cache.clear();
    if (this.shadowTextureCache) {
      this.shadowTextureCache.dispose();
      this.shadowTextureCache = null;
    }
    if (this.headlightBeamTex) {
      this.headlightBeamTex.dispose();
      this.headlightBeamTex = null;
    }
  }
}
