import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { WasmCoreBridge } from '../wasm/WasmCoreBridge';
import { WasmGeometryBridge } from '../wasm/WasmGeometryBridge';

export type VehicleArchetype = 'hatchback' | 'mpv' | 'sedan' | 'shuttle';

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

export interface VehicleGeometryBundle {
  spec: VehicleArchetypeSpec;
  bodyGeo: THREE.BufferGeometry;
  glassGeo: THREE.BufferGeometry;
  trimWheelGeo: THREE.BufferGeometry;
  rimGeo: THREE.BufferGeometry;
  lightsGeo: THREE.BufferGeometry;
  shadowGeo: THREE.BufferGeometry;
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
    bevelThickness = 0.055,
    bevelSize = 0.045,
    bevelSegments = 2,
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
    curveSegments: 4,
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
 * Builds a realistic matte charcoal tire + recessed metallic alloy rim (60% radius, #7D8A99)
 * + dark center hubcap (#2A323D) with ZERO bright white rings.
 */
function buildWheelParts(
  x: number,
  y: number,
  z: number,
  tireRadius: number,
  tireWidth: number,
  isRightSide: boolean,
  trimWheelParts: THREE.BufferGeometry[],
  rimParts: THREE.BufferGeometry[]
): void {
  const sign = isRightSide ? -1 : 1; // +X = left side, -X = right side facing +Z

  // 1. Thick matte charcoal rubber tire (#1B2028)
  const tire = new THREE.CylinderGeometry(tireRadius, tireRadius, tireWidth, 16);
  tire.rotateZ(Math.PI / 2);
  tire.translate(x, y, z);
  trimWheelParts.push(normalizeGeo(tire, VEHICLE_TIRE_RUBBER_HEX));
  tire.dispose();

  // 2. Dark recessed brake cavity behind rim spokes
  const brakeBack = new THREE.CylinderGeometry(tireRadius * 0.62, tireRadius * 0.62, tireWidth + 0.008, 12);
  brakeBack.rotateZ(Math.PI / 2);
  brakeBack.translate(x + sign * 0.002, y, z);
  trimWheelParts.push(normalizeGeo(brakeBack, 0x222831));
  brakeBack.dispose();

  // 3. Soft metallic alloy rim dish (60% tire radius, #7D8A99 — strictly NOT white!)
  const rimR = tireRadius * 0.60;
  const rimOuter = new THREE.CylinderGeometry(rimR, rimR * 0.96, tireWidth + 0.015, 14);
  rimOuter.rotateZ(Math.PI / 2);
  rimOuter.translate(x + sign * 0.005, y, z);
  rimParts.push(normalizeGeo(rimOuter, VEHICLE_RIM_ALLOY_HEX));
  rimOuter.dispose();

  // 4. Subtle 5-spoke machined alloy ribs (adds architectural depth up close in 1:1 FP view)
  for (let s = 0; s < 5; s++) {
    const ang = (s / 5) * Math.PI * 2;
    const spoke = new THREE.BoxGeometry(0.018, rimR * 1.62, 0.036);
    spoke.rotateX(ang);
    spoke.translate(x + sign * (tireWidth * 0.5 + 0.007), y, z);
    rimParts.push(normalizeGeo(spoke, 0x6c7988));
    spoke.dispose();
  }

  // 5. Dark center hubcap boss (#2A323D)
  const hub = new THREE.CylinderGeometry(tireRadius * 0.21, tireRadius * 0.21, tireWidth + 0.026, 10);
  hub.rotateZ(Math.PI / 2);
  hub.translate(x + sign * 0.008, y, z);
  rimParts.push(normalizeGeo(hub, VEHICLE_HUB_CAP_HEX));
  hub.dispose();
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

  public static getArchetype(type: VehicleArchetype): VehicleGeometryBundle {
    const existing = this.cache.get(type);
    if (existing) return existing;

    const bundle = this.buildArchetype(type);
    this.cache.set(type, bundle);
    return bundle;
  }

  public static getAllArchetypes(): VehicleArchetype[] {
    return ['hatchback', 'mpv', 'sedan', 'shuttle'];
  }

  public static getContactShadowTexture(): THREE.Texture {
    if (!this.shadowTextureCache) {
      this.shadowTextureCache = createContactShadowTexture();
    }
    return this.shadowTextureCache;
  }

  public static buildArchetype(type: VehicleArchetype): VehicleGeometryBundle {
    const spec = VEHICLE_ARCHETYPE_SPECS[type];

    const core = WasmCoreBridge.getShared();
    if (core && typeof core.exports.agent_mesh_build_vehicle_part === 'function') {
      const ex = core.exports;
      const archMap: Record<VehicleArchetype, number> = {
        hatchback: 0,
        mpv: 1,
        sedan: 2,
        shuttle: 3,
      };
      const archId = archMap[type];
      const extractPart = (partId: number, includeColor: boolean): THREE.BufferGeometry | null => {
        const idxCount = ex.agent_mesh_build_vehicle_part(archId, partId);
        const vertCount = ex.agent_mesh_vert_count();
        if (idxCount <= 0 || vertCount <= 0) return null;
        return WasmGeometryBridge.extractIndexedGeometry(core, {
          posPtr: ex.agent_mesh_positions_ptr(),
          normPtr: ex.agent_mesh_normals_ptr(),
          uvPtr: ex.agent_mesh_uvs_ptr(),
          colPtr: includeColor ? ex.agent_mesh_colors_ptr() : null,
          idxPtr: ex.agent_mesh_indices_ptr(),
          vertCount,
          indexCount: idxCount,
        }, { includeColor, includeUv: true });
      };

      const bodyGeo = extractPart(0, false);
      const glassGeo = extractPart(1, false);
      const trimWheelGeo = extractPart(2, true);
      const rimGeo = extractPart(3, true);
      const lightsGeo = extractPart(4, true);
      const shadowGeo = extractPart(5, false);

      if (bodyGeo && glassGeo && trimWheelGeo && rimGeo && lightsGeo && shadowGeo) {
        trimWheelGeo.computeBoundingBox();
        const minY = trimWheelGeo.boundingBox ? trimWheelGeo.boundingBox.min.y : 0;
        if (Math.abs(minY) > 1e-5) {
          const liftY = -minY;
          bodyGeo.translate(0, liftY, 0);
          glassGeo.translate(0, liftY, 0);
          trimWheelGeo.translate(0, liftY, 0);
          rimGeo.translate(0, liftY, 0);
          lightsGeo.translate(0, liftY, 0);
          bodyGeo.computeBoundingBox();
          glassGeo.computeBoundingBox();
          trimWheelGeo.computeBoundingBox();
          rimGeo.computeBoundingBox();
          lightsGeo.computeBoundingBox();
        }
        return { spec, bodyGeo, glassGeo, trimWheelGeo, rimGeo, lightsGeo, shadowGeo };
      }
      bodyGeo?.dispose();
      glassGeo?.dispose();
      trimWheelGeo?.dispose();
      rimGeo?.dispose();
      lightsGeo?.dispose();
      shadowGeo?.dispose();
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
        trimWheelParts.push(makeBox(0.08, 0.036, 0.055, side * (spanX + 0.03), yPos, zPos, 0x1e242b));
        bodyParts.push(makeBox(0.11, 0.075, 0.11, side * (spanX + 0.085), yPos + 0.015, zPos - 0.012));
      }
    };

    const addWheelWellCavities = (archZList: number[], archRadius: number, bodyHalfW: number) => {
      for (const az of archZList) {
        for (const side of [-1, 1]) {
          // Deep dark fender cavity wrapping the upper half of each wheel
          const cavity = new THREE.CylinderGeometry(archRadius, archRadius, 0.28, 14, 1, false, 0, Math.PI);
          cavity.rotateZ(Math.PI / 2);
          cavity.rotateX(-Math.PI / 2);
          cavity.translate(side * (bodyHalfW - 0.15), wheelR, az);
          trimWheelParts.push(normalizeGeo(cavity, 0x12161c));
          cavity.dispose();

          // Dark matte wheel-arch trim lip arching over the tire
          const archRim = new THREE.TorusGeometry(archRadius + 0.01, 0.022, 6, 12, Math.PI);
          archRim.rotateY(Math.PI / 2);
          archRim.translate(side * (bodyHalfW - 0.01), wheelR + 0.01, az);
          trimWheelParts.push(normalizeGeo(archRim, 0x1e242b));
          archRim.dispose();
        }
      }
    };

    const addHorizontalGrilleSlats = (w: number, h: number, yCenter: number, zFront: number) => {
      trimWheelParts.push(makeBox(w, h, 0.07, 0, yCenter, zFront - 0.02, 0x161b22));
      const slatCount = 3;
      for (let s = 0; s < slatCount; s++) {
        const sy = yCenter - h * 0.3 + (s / (slatCount - 1)) * (h * 0.6);
        trimWheelParts.push(makeBox(w * 0.94, 0.018, 0.035, 0, sy, zFront + 0.012, 0x2c3540));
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
        lightsParts.push(makeBox(0.28, 0.11, 0.06, side * (halfW - 0.27), 0.62, halfL - 0.02, 0xfff3d1));
        lightsParts.push(makeBox(0.26, 0.13, 0.06, side * (halfW - 0.25), 0.77, -halfL + 0.01, 0xdc3545));
      }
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
        lightsParts.push(makeBox(0.32, 0.12, 0.07, side * (halfW - 0.28), 0.72, halfL, 0xfff3d1));
        lightsParts.push(makeBox(0.28, 0.15, 0.06, side * (halfW - 0.25), 0.86, -halfL, 0xdc3545));
      }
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
        lightsParts.push(makeBox(0.36, 0.085, 0.07, side * (halfW - 0.29), 0.60, halfL, 0xfff3d1));
        lightsParts.push(makeBox(0.38, 0.095, 0.06, side * (halfW - 0.29), 0.74, -halfL + 0.01, 0xdc3545));
      }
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
        lightsParts.push(makeBox(0.30, 0.15, 0.07, side * (halfW - 0.30), gc + 0.39, halfL, 0xfff3d1));
        lightsParts.push(makeBox(0.22, 0.28, 0.06, side * (halfW - 0.24), gc + 0.54, -halfL, 0xdc3545));
      }
      lightsParts.push(makeBox(1.14, 0.11, 0.05, 0, roofY - 0.22, wsTopZ + 0.08, 0xfde68a));
    }

    // 4 Realistic Wheels (Matte rubber tires #1B2028 + soft metallic alloy rims #7D8A99 + dark hubcap #2A323D)
    const trackHalfX = halfW - wheelW * 0.46;
    const wheelCoords: Array<[number, number, boolean]> = [
      [trackHalfX, frontAxleZ, false],
      [-trackHalfX, frontAxleZ, true],
      [trackHalfX, rearAxleZ, false],
      [-trackHalfX, rearAxleZ, true],
    ];
    for (const [wx, wz, isRight] of wheelCoords) {
      buildWheelParts(wx, wheelR, wz, wheelR, wheelW, isRight, trimWheelParts, rimParts);
    }

    const bodyGeo = safeMerge(bodyParts, false);
    const glassGeo = safeMerge(glassParts, false);
    const trimWheelGeo = safeMerge(trimWheelParts, true);
    const rimGeo = safeMerge(rimParts, true);
    const lightsGeo = safeMerge(lightsParts, true);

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
      bodyGeo.computeBoundingBox();
      glassGeo.computeBoundingBox();
      trimWheelGeo.computeBoundingBox();
      rimGeo.computeBoundingBox();
      lightsGeo.computeBoundingBox();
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

    const geom = new THREE.BufferGeometry();
    geom.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    geom.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
    geom.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    geom.computeBoundingBox();
    geom.computeBoundingSphere();
    return geom;
  }

  public static disposeCache(): void {
    for (const bundle of this.cache.values()) {
      bundle.bodyGeo.dispose();
      bundle.glassGeo.dispose();
      bundle.trimWheelGeo.dispose();
      bundle.rimGeo.dispose();
      bundle.lightsGeo.dispose();
      bundle.shadowGeo.dispose();
    }
    this.cache.clear();
    if (this.shadowTextureCache) {
      this.shadowTextureCache.dispose();
      this.shadowTextureCache = null;
    }
  }
}
