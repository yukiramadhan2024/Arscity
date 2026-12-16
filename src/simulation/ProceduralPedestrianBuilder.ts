import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { WasmCoreBridge } from '../wasm/WasmCoreBridge';
import { WasmGeometryBridge } from '../wasm/WasmGeometryBridge';

export type PedestrianVariant = 'short_hair' | 'hijab_bob' | 'casual_cap';

export interface ArticulatedPedestrianGeometries {
  torsoHeadGeo: THREE.BufferGeometry;
  upperArmGeo: THREE.BufferGeometry;
  forearmGeo: THREE.BufferGeometry;
  armGeo: THREE.BufferGeometry; // Upper arm + forearm relaxed with +0.25 rad forward elbow bend
  thighGeo: THREE.BufferGeometry;
  calfShoeGeo: THREE.BufferGeometry;
}

/**
 * Soft casual shirt/jacket palette applied ONLY to `aTintMask = 1.0` cloth vertices.
 */
export const PEDESTRIAN_SHIRT_PALETTE = [
  0x243b55, // Navy
  0xe2d9c8, // Krem
  0x5e7560, // Zaitun
  0x4a6c91, // Denim
  0xb56b5e, // Terakota Lembut
  0x64748b, // Abu Hangat
  0xeaecef, // Putih Tulang
] as const;

/**
 * Neutral dark casual trouser palette applied ONLY to trouser `aTintMask = 1.0` vertices.
 */
export const PEDESTRIAN_PANTS_PALETTE = [
  0x2b3440, // Charcoal Navy
  0x3e4856, // Slate Denim
  0x4a4238, // Warm Espresso Chino
] as const;

export const PEDESTRIAN_UMBRELLA_PALETTE = [
  0xd3effa, // Seal Blue
  0xfc8296, // Crimson Pink
  0x23395b, // Navy Blue
  0xd8cfc2, // Warm Champagne
  0x5e7560, // Nusantara Sage
  0x8da9c4, // Steel Blue
] as const;

const SKIN_TONE_HEX = 0xd6a682;
const HAIR_DARK_HEX = 0x252120;
const BELT_DARK_HEX = 0x262930;
const SHOE_BODY_HEX = 0x2d333b;
const SHOE_SOLE_HEX = 0xd8dce2;

interface TaggedPart {
  geo: THREE.BufferGeometry;
  tintMask: number; // 1.0 = tinted by InstancedMesh.setColorAt(), 0.0 = natural skin/hair/shoe untouched
  colorHex: number;
}

function bakeTaggedPart(part: TaggedPart): THREE.BufferGeometry {
  const g = part.geo.index ? part.geo.toNonIndexed() : part.geo.clone();
  if (!g.attributes.normal) {
    g.computeVertexNormals();
  }
  const count = g.attributes.position.count;
  if (!g.attributes.uv) {
    g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(count * 2), 2));
  }

  const col = new THREE.Color(part.colorHex);
  const colors = new Float32Array(count * 3);
  const tintMasks = new Float32Array(count);

  for (let i = 0; i < count; i++) {
    colors[i * 3] = col.r;
    colors[i * 3 + 1] = col.g;
    colors[i * 3 + 2] = col.b;
    tintMasks[i] = part.tintMask;
  }

  g.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  g.setAttribute('aTintMask', new THREE.BufferAttribute(tintMasks, 1));
  part.geo.dispose();
  return g;
}

function mergeTaggedParts(parts: TaggedPart[]): THREE.BufferGeometry {
  const baked = parts.map(bakeTaggedPart);
  const merged = mergeGeometries(baked, false);
  for (const b of baked) b.dispose();
  if (!merged) {
    throw new Error('[ProceduralPedestrianBuilder] Failed to merge organic pedestrian geometry.');
  }
  merged.computeBoundingBox();
  merged.computeBoundingSphere();
  return merged;
}

/**
 * ProceduralPedestrianBuilder (Arscity v5.1)
 *
 * Crafts smooth organic articulated human body parts using CapsuleGeometry, SphereGeometry,
 * and tapered CylinderGeometry (ZERO BoxGeometry!) with exact local joint pivots at (0, 0, 0)
 * and `aTintMask` vertex separation so skin, hair, and shoes always remain natural.
 */
export class ProceduralPedestrianBuilder {
  public static readonly HIP_HEIGHT_M = 0.86;
  public static readonly THIGH_LENGTH_M = 0.42;
  public static readonly CALF_SHOE_LENGTH_M = 0.44;
  public static readonly UPPER_ARM_LENGTH_M = 0.28;
  public static readonly FOREARM_LENGTH_M = 0.27;
  public static readonly TORSO_TOP_OFFSET_M = 0.82;
  public static readonly STANDARD_HEIGHT_M = 1.68;

  private static articulatedCache: ArticulatedPedestrianGeometries | null = null;
  private static umbrellaGeoCache: THREE.BufferGeometry | null = null;

  public static getVariants(): PedestrianVariant[] {
    return ['short_hair', 'hijab_bob', 'casual_cap'];
  }

  public static getArticulatedGeometries(): ArticulatedPedestrianGeometries {
    if (this.articulatedCache) return this.articulatedCache;

    const torsoHeadGeo = this.buildTorsoHeadGeometry();
    const upperArmGeo = this.buildUpperArmGeometry();
    const forearmGeo = this.buildForearmGeometry();
    const armGeo = this.buildRelaxedBentArmGeometry();
    const thighGeo = this.buildThighGeometry();
    const calfShoeGeo = this.buildCalfShoeGeometry();

    this.articulatedCache = {
      torsoHeadGeo,
      upperArmGeo,
      forearmGeo,
      armGeo,
      thighGeo,
      calfShoeGeo,
    };
    return this.articulatedCache;
  }

  private static buildPartViaWasm(partId: number): THREE.BufferGeometry | null {
    const core = WasmCoreBridge.getShared();
    if (!core || typeof core.exports.agent_mesh_build_pedestrian_part !== 'function') return null;
    const ex = core.exports;
    const idxCount = ex.agent_mesh_build_pedestrian_part(partId);
    const vertCount = ex.agent_mesh_vert_count();
    if (idxCount <= 0 || vertCount <= 0) return null;
    return WasmGeometryBridge.extractIndexedGeometry(core, {
      posPtr: ex.agent_mesh_positions_ptr(),
      normPtr: ex.agent_mesh_normals_ptr(),
      uvPtr: ex.agent_mesh_uvs_ptr(),
      colPtr: ex.agent_mesh_colors_ptr(),
      tintPtr: ex.agent_mesh_tint_ptr(),
      idxPtr: ex.agent_mesh_indices_ptr(),
      vertCount,
      indexCount: idxCount,
    }, { includeColor: true, includeUv: true, includeTintMask: true });
  }

  /**
   * 1. Pelvis + waist-tapered organic torso + rounded shoulders + neck + smooth oval head (r=0.10m) + sculpted hair.
   * Local pivot: Hip center at Y = 0.0m, extending cleanly up to crown at Y = +0.82m.
   */
  public static buildTorsoHeadGeometry(): THREE.BufferGeometry {
    const wasmGeo = this.buildPartViaWasm(0);
    if (wasmGeo) return wasmGeo;

    const parts: TaggedPart[] = [];

    // Smooth tucked pelvis & shirt hem covering upper hip cleanly (zero dark waist gap)
    const pelvis = new THREE.CylinderGeometry(0.118, 0.125, 0.09, 10);
    pelvis.scale(1.12, 1.0, 0.74);
    pelvis.translate(0, 0.015, 0);
    parts.push({ geo: pelvis, tintMask: 0.0, colorHex: BELT_DARK_HEX });

    // Organic waist-to-chest tapered shirt/jacket torso extending neatly over hip seam
    const torsoLower = new THREE.CylinderGeometry(0.142, 0.132, 0.27, 12);
    torsoLower.scale(1.18, 1.0, 0.76);
    torsoLower.translate(0, 0.165, 0);
    parts.push({ geo: torsoLower, tintMask: 1.0, colorHex: 0xffffff });

    const torsoChest = new THREE.CylinderGeometry(0.152, 0.142, 0.22, 12);
    torsoChest.scale(1.20, 1.0, 0.75);
    torsoChest.translate(0, 0.39, 0);
    parts.push({ geo: torsoChest, tintMask: 1.0, colorHex: 0xffffff });

    // Contoured organic shoulder slope bridging chest to deltoids cleanly
    const shoulders = new THREE.CapsuleGeometry(0.068, 0.205, 5, 10);
    shoulders.rotateZ(Math.PI / 2);
    shoulders.scale(1.0, 0.84, 0.88);
    shoulders.translate(0, 0.475, 0);
    parts.push({ geo: shoulders, tintMask: 1.0, colorHex: 0xffffff });

    // Clean subtle shirt collar ring
    const collar = new THREE.CylinderGeometry(0.068, 0.080, 0.045, 10);
    collar.translate(0, 0.545, 0);
    parts.push({ geo: collar, tintMask: 1.0, colorHex: 0xf4f4f6 });

    // Natural skin neck
    const neck = new THREE.CylinderGeometry(0.048, 0.054, 0.085, 10);
    neck.translate(0, 0.585, 0);
    parts.push({ geo: neck, tintMask: 0.0, colorHex: SKIN_TONE_HEX });

    // Smooth oval head (radius 0.10m, gently elongated vertically for natural human proportions)
    const head = new THREE.SphereGeometry(0.10, 12, 10);
    head.scale(0.92, 1.08, 0.98);
    head.translate(0, 0.705, 0.008);
    parts.push({ geo: head, tintMask: 0.0, colorHex: SKIN_TONE_HEX });

    // Sculpted layered organic hair crown (top sits precisely at Y = +0.82m)
    const hairTop = new THREE.SphereGeometry(0.104, 12, 8, 0, Math.PI * 2, 0, Math.PI * 0.60);
    hairTop.scale(0.95, 1.04, 1.02);
    hairTop.translate(0, 0.712, -0.004);
    parts.push({ geo: hairTop, tintMask: 0.0, colorHex: HAIR_DARK_HEX });

    const hairBack = new THREE.SphereGeometry(0.094, 10, 8, 0, Math.PI * 2, Math.PI * 0.22, Math.PI * 0.62);
    hairBack.scale(0.94, 0.96, 0.85);
    hairBack.translate(0, 0.688, -0.028);
    parts.push({ geo: hairBack, tintMask: 0.0, colorHex: HAIR_DARK_HEX });

    return mergeTaggedParts(parts);
  }

  /**
   * 2. Tapered organic upper arm with sleeve (length 0.28m, shoulder pivot at Y = 0.0).
   */
  public static buildUpperArmGeometry(): THREE.BufferGeometry {
    const wasmGeo = this.buildPartViaWasm(1);
    if (wasmGeo) return wasmGeo;

    const parts: TaggedPart[] = [];

    // Rounded deltoid shoulder cap
    const shoulderCap = new THREE.SphereGeometry(0.056, 8, 7);
    shoulderCap.translate(0, -0.01, 0);
    parts.push({ geo: shoulderCap, tintMask: 1.0, colorHex: 0xffffff });

    // Tapered sleeve shaft (0 to -0.22m)
    const sleeve = new THREE.CylinderGeometry(0.054, 0.046, 0.22, 10);
    sleeve.translate(0, -0.115, 0);
    parts.push({ geo: sleeve, tintMask: 1.0, colorHex: 0xffffff });

    // Lower upper-arm near elbow (-0.21m to -0.28m)
    const lowerArm = new THREE.CylinderGeometry(0.042, 0.038, 0.08, 8);
    lowerArm.translate(0, -0.245, 0);
    parts.push({ geo: lowerArm, tintMask: 0.0, colorHex: SKIN_TONE_HEX });

    return mergeTaggedParts(parts);
  }

  /**
   * 3. Tapered organic forearm + rounded natural skin hand (length 0.27m, elbow pivot at Y = 0.0).
   */
  public static buildForearmGeometry(): THREE.BufferGeometry {
    const wasmGeo = this.buildPartViaWasm(2);
    if (wasmGeo) return wasmGeo;

    const parts: TaggedPart[] = [];

    // Smooth elbow joint sphere so bent elbow has zero gap
    const elbow = new THREE.SphereGeometry(0.039, 8, 6);
    parts.push({ geo: elbow, tintMask: 0.0, colorHex: SKIN_TONE_HEX });

    // Tapered organic forearm shaft
    const shaft = new THREE.CylinderGeometry(0.039, 0.030, 0.21, 8);
    shaft.translate(0, -0.105, 0);
    parts.push({ geo: shaft, tintMask: 0.0, colorHex: SKIN_TONE_HEX });

    // Rounded sculpted hand/palm (reaches precisely to Y = -0.27m)
    const hand = new THREE.CapsuleGeometry(0.028, 0.042, 4, 7);
    hand.scale(0.85, 1.0, 1.15);
    hand.translate(0, -0.23, 0.004);
    parts.push({ geo: hand, tintMask: 0.0, colorHex: SKIN_TONE_HEX });

    return mergeTaggedParts(parts);
  }

  /**
   * Composed full organic arm combining upperArmGeo + forearmGeo flexed naturally forward (+0.25 rad)
   * at the elbow pivot Y = -0.28m so arms swing gracefully without stiffness.
   */
  public static buildRelaxedBentArmGeometry(): THREE.BufferGeometry {
    const wasmGeo = this.buildPartViaWasm(3);
    if (wasmGeo) return wasmGeo;

    const upper = this.buildUpperArmGeometry();
    const fore = this.buildForearmGeometry();
    // Negative X rotation bends downward forearm FORWARD (+Z) by 0.25 rad
    fore.rotateX(-0.25);
    fore.translate(0, -ProceduralPedestrianBuilder.UPPER_ARM_LENGTH_M, 0);

    const merged = mergeGeometries([upper, fore], false);
    upper.dispose();
    fore.dispose();
    if (!merged) {
      throw new Error('[ProceduralPedestrianBuilder] Failed to merge articulated arm geometry.');
    }
    merged.computeBoundingBox();
    merged.computeBoundingSphere();
    return merged;
  }

  /**
   * 4. Tapered organic trouser thigh (length 0.42m, hip pivot at Y = 0.0).
   */
  public static buildThighGeometry(): THREE.BufferGeometry {
    const wasmGeo = this.buildPartViaWasm(4);
    if (wasmGeo) return wasmGeo;

    const parts: TaggedPart[] = [];

    // Rounded hip ball for clean pelvis transition
    const hipBall = new THREE.SphereGeometry(0.072, 8, 7);
    parts.push({ geo: hipBall, tintMask: 1.0, colorHex: 0xffffff });

    // Tapered thigh cylinder (hip to knee at Y = -0.42m)
    const thigh = new THREE.CylinderGeometry(0.072, 0.056, 0.41, 10);
    thigh.scale(0.95, 1.0, 1.04);
    thigh.translate(0, -0.21, 0);
    parts.push({ geo: thigh, tintMask: 1.0, colorHex: 0xffffff });

    // Smooth knee cap sphere so knee flexion never breaks geometry
    const knee = new THREE.SphereGeometry(0.054, 8, 6);
    knee.translate(0, -0.415, 0.005);
    parts.push({ geo: knee, tintMask: 1.0, colorHex: 0xffffff });

    return mergeTaggedParts(parts);
  }

  /**
   * 5. Tapered trouser calf + sculpted rounded casual shoe (length 0.44m, knee pivot at Y = 0.0, sole at Y = -0.44m).
   */
  public static buildCalfShoeGeometry(): THREE.BufferGeometry {
    const wasmGeo = this.buildPartViaWasm(5);
    if (wasmGeo) return wasmGeo;

    const parts: TaggedPart[] = [];

    // Tapered trouser calf from knee (0.0) to ankle (-0.365m)
    const calf = new THREE.CylinderGeometry(0.055, 0.042, 0.365, 10);
    calf.translate(0, -0.182, 0);
    parts.push({ geo: calf, tintMask: 1.0, colorHex: 0xffffff });

    // Rounded casual sneaker upper
    const shoeUpper = new THREE.CapsuleGeometry(0.044, 0.115, 5, 8);
    shoeUpper.rotateX(Math.PI / 2);
    shoeUpper.scale(1.02, 0.78, 1.0);
    shoeUpper.translate(0, -0.398, 0.038);
    parts.push({ geo: shoeUpper, tintMask: 0.0, colorHex: SHOE_BODY_HEX });

    // Clean flat outsole cushion sitting precisely at Y = -0.440m
    const outsole = new THREE.CapsuleGeometry(0.045, 0.115, 4, 8);
    outsole.rotateX(Math.PI / 2);
    outsole.scale(1.04, 0.34, 1.02);
    outsole.translate(0, -0.425, 0.038);
    parts.push({ geo: outsole, tintMask: 0.0, colorHex: SHOE_SOLE_HEX });

    const merged = mergeTaggedParts(parts);

    // Calibrate exact shoe sole bottom to Y = -0.440m (CALF_SHOE_LENGTH_M)
    merged.computeBoundingBox();
    const minY = merged.boundingBox ? merged.boundingBox.min.y : -ProceduralPedestrianBuilder.CALF_SHOE_LENGTH_M;
    const shiftY = -ProceduralPedestrianBuilder.CALF_SHOE_LENGTH_M - minY;
    if (Math.abs(shiftY) > 1e-5) {
      merged.translate(0, shiftY, 0);
      merged.computeBoundingBox();
      merged.computeBoundingSphere();
    }
    return merged;
  }

  /**
   * Rain umbrella geometry held cleanly above the head (relative to hip origin Y = 0.0).
   */
  public static getUmbrellaGeometry(): THREE.BufferGeometry {
    if (this.umbrellaGeoCache) return this.umbrellaGeoCache;

    const wasmGeo = this.buildPartViaWasm(6);
    if (wasmGeo) {
      this.umbrellaGeoCache = wasmGeo;
      return this.umbrellaGeoCache;
    }

    const parts: TaggedPart[] = [];
    // Held above shoulder clearance: handle at Y = 0.38..1.20 above hip (i.e. 1.24..2.06m world Y)
    const shaft = new THREE.CylinderGeometry(0.010, 0.010, 0.84, 6);
    shaft.translate(0.16, 0.78, 0.10);
    parts.push({ geo: shaft, tintMask: 0.0, colorHex: 0x334155 });

    const canopy = new THREE.ConeGeometry(0.54, 0.20, 10, 1, true);
    canopy.translate(0.16, 1.16, 0.10);
    parts.push({ geo: canopy, tintMask: 1.0, colorHex: 0xffffff });

    const tip = new THREE.CylinderGeometry(0.008, 0.016, 0.07, 6);
    tip.translate(0.16, 1.28, 0.10);
    parts.push({ geo: tip, tintMask: 0.0, colorHex: 0x334155 });

    this.umbrellaGeoCache = mergeTaggedParts(parts);
    return this.umbrellaGeoCache;
  }

  public static disposeCache(): void {
    if (this.articulatedCache) {
      this.articulatedCache.torsoHeadGeo.dispose();
      this.articulatedCache.upperArmGeo.dispose();
      this.articulatedCache.forearmGeo.dispose();
      this.articulatedCache.armGeo.dispose();
      this.articulatedCache.thighGeo.dispose();
      this.articulatedCache.calfShoeGeo.dispose();
      this.articulatedCache = null;
    }
    if (this.umbrellaGeoCache) {
      this.umbrellaGeoCache.dispose();
      this.umbrellaGeoCache = null;
    }
  }
}
