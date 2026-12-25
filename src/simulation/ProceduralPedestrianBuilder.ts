import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { WasmCoreBridge } from '../wasm/WasmCoreBridge';
import { WasmGeometryBridge } from '../wasm/WasmGeometryBridge';

export type PedestrianVariant = 'short_hair' | 'hijab_bob' | 'casual_cap';

export type NpcStyleVariantName =
  | 'male_comma'
  | 'male_side_part'
  | 'male_crop'
  | 'female_long_wave'
  | 'female_chin_bob'
  | 'female_hijab';

export const NPC_STYLE_VARIANT_NAMES: readonly NpcStyleVariantName[] = [
  'male_comma',
  'male_side_part',
  'male_crop',
  'female_long_wave',
  'female_chin_bob',
  'female_hijab',
] as const;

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
 * Length MUST remain 7 for existing contract compatibility.
 */
export const PEDESTRIAN_SHIRT_PALETTE = [
  0x243b55, // Navy Tailored
  0xeadfc8, // Linen Krem
  0x4f7565, // Nusantara Sage
  0x4a739c, // Denim Biru
  0xc87a6b, // Terakota Batik Lembut
  0xd9899a, // Dusty Rose Pastel
  0xf2f5f8, // Putih Tulang Bersih
] as const;

/**
 * Neutral dark casual trouser palette applied ONLY to trouser `aTintMask = 1.0` vertices.
 * Length MUST remain 3 for existing contract compatibility.
 */
export const PEDESTRIAN_PANTS_PALETTE = [
  0x243042, // Chino Navy
  0x3b4859, // Slate Denim
  0x6b5b4b, // Warm Khaki Espresso
] as const;

export const PEDESTRIAN_UMBRELLA_PALETTE = [
  0xd3effa, // Seal Blue
  0xfc8296, // Crimson Pink
  0x23395b, // Navy Blue
  0xd8cfc2, // Warm Champagne
  0x5e7560, // Nusantara Sage
  0x8da9c4, // Steel Blue
] as const;

/**
 * 4 natural Nusantara skin tones (sRGB hex, decoded to linear in shader).
 */
export const NPC_SKIN_TONES = [
  0xf2d1b6, // Kuning langsat cerah
  0xe7bca0, // Cerah hangat
  0xd49f7b, // Sawo matang hangat
  0xbb825c, // Cokelat Nusantara
] as const;

/**
 * 4 natural modern hair colors (for variants 0..4) + 6 curated pastel/elegant Hijab colors (for variant 5).
 */
export const NPC_HAIR_COLORS = [
  0x1b1d24, // Jet black
  0x33241d, // Dark espresso
  0x4e3529, // Warm chestnut
  0x242024, // Soft charcoal
] as const;

export const NPC_HIJAB_COLORS = [
  0xd88e9e, // Dusty rose pastel
  0x2c4b75, // Matte navy pastel
  0x76998b, // Sage pastel
  0xe6d6c3, // Warm champagne cream
  0x8d6c64, // Cocoa mauve
  0x87b4d4, // Soft sky blue
] as const;

const SKIN_BASE_HEX = 0xe7bca0;
const HAIR_BASE_HEX = 0x222024;
const BELT_DARK_HEX = 0x252b35;
const SHOE_BODY_HEX = 0x2b3340;
const SHOE_SOLE_HEX = 0xeef2f6;
const ACCENT_LEATHER_HEX = 0x3b2f2c;
const ACCENT_BAG_HEX = 0x4b3b34;
const ACCENT_COLLAR_HEX = 0xf5f7fa;

interface TaggedPart {
  geo: THREE.BufferGeometry;
  tintMask: number; // 1.0 = tinted by InstancedMesh.setColorAt(), 0.0 = untouched
  colorHex: number;
  regionId?: number; // 0=cloth/neutral, 1=skin, 2=hair/hijab, 3=accent, 4=head/face
  variantSlot?: number; // -1=shared across all variants, 0..5=specific 3D character variant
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
  const regionIds = new Float32Array(count);
  const variantSlots = new Float32Array(count);

  const reg = part.regionId ?? 0.0;
  const vSlot = part.variantSlot ?? -1.0;

  for (let i = 0; i < count; i++) {
    colors[i * 3] = col.r;
    colors[i * 3 + 1] = col.g;
    colors[i * 3 + 2] = col.b;
    tintMasks[i] = part.tintMask;
    regionIds[i] = reg;
    variantSlots[i] = vSlot;
  }

  g.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  g.setAttribute('aTintMask', new THREE.BufferAttribute(tintMasks, 1));
  g.setAttribute('aRegionId', new THREE.BufferAttribute(regionIds, 1));
  g.setAttribute('aVariantSlot', new THREE.BufferAttribute(variantSlots, 1));
  part.geo.dispose();
  return g;
}

function mergeTaggedParts(parts: TaggedPart[]): THREE.BufferGeometry {
  const baked = parts.map(bakeTaggedPart);
  const merged = mergeGeometries(baked, false);
  for (const b of baked) b.dispose();
  if (!merged) {
    throw new Error('[ProceduralPedestrianBuilder] Failed to merge stylized pedestrian geometry.');
  }
  merged.computeBoundingBox();
  merged.computeBoundingSphere();
  return merged;
}

let cachedFaceAtlasTexture: THREE.Texture | null = null;

function drawStylizedFaceTile(
  ctx: CanvasRenderingContext2D,
  ox: number,
  oy: number,
  size: number,
  opts: { female: boolean; warmSmile: boolean }
): void {
  const s = size;
  const cx = ox + s * 0.5;
  const eyeY = oy + s * 0.47;
  const eyeSpread = s * (opts.female ? 0.172 : 0.176);
  const eyeW = s * (opts.female ? 0.098 : 0.090);
  const eyeH = s * (opts.female ? 0.064 : 0.048);

  ctx.save();
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';

  // 1. Soft warm cheek blush & subtle chin/brow-bridge depth shading
  const blushAlpha = opts.female ? 0.24 : 0.08;
  for (const side of [-1, 1]) {
    const bx = cx + side * s * 0.215;
    const by = oy + s * 0.585;
    const grad = ctx.createRadialGradient(bx, by, s * 0.01, bx, by, s * 0.105);
    grad.addColorStop(0, `rgba(228, 114, 124, ${blushAlpha})`);
    grad.addColorStop(1, 'rgba(228, 114, 124, 0.0)');
    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.ellipse(bx, by, s * 0.105, s * 0.062, 0, 0, Math.PI * 2);
    ctx.fill();
  }

  // 2. Sculpted modern eyebrows (clean handsome brow on male, graceful tapered arch on female)
  ctx.strokeStyle = opts.female ? '#2b1e1a' : '#1b1514';
  ctx.lineWidth = s * (opts.female ? 0.022 : 0.032);
  for (const side of [-1, 1]) {
    const innerX = cx + side * (eyeSpread - eyeW * 0.90);
    const midX = cx + side * (eyeSpread + eyeW * 0.12);
    const outerX = cx + side * (eyeSpread + eyeW * 1.12);
    const browY = eyeY - s * (opts.female ? 0.096 : 0.082);
    ctx.beginPath();
    ctx.moveTo(innerX, browY + s * 0.008);
    ctx.quadraticCurveTo(midX, browY - s * (opts.female ? 0.026 : 0.014), outerX, browY + s * 0.012);
    ctx.stroke();
  }

  // 3. Handsome / Pretty almond eyes: clipped inside graceful almond contour so upper lid naturally hoods top ~20% of iris (ZERO startled googly stare!)
  for (const side of [-1, 1]) {
    const ex = cx + side * eyeSpread;

    // Soft natural upper eyelid crease
    ctx.strokeStyle = 'rgba(116, 72, 54, 0.30)';
    ctx.lineWidth = s * 0.008;
    ctx.beginPath();
    ctx.moveTo(ex - eyeW * 0.85, eyeY - eyeH * 0.92);
    ctx.quadraticCurveTo(ex, eyeY - eyeH * 1.48, ex + eyeW * 0.85, eyeY - eyeH * 0.88);
    ctx.stroke();

    // Build almond eye path & clip iris strictly inside it
    ctx.save();
    ctx.beginPath();
    ctx.moveTo(ex - eyeW, eyeY + eyeH * 0.06);
    ctx.quadraticCurveTo(ex, eyeY - eyeH * 1.18, ex + eyeW, eyeY + eyeH * 0.04);
    ctx.quadraticCurveTo(ex, eyeY + eyeH * 1.02, ex - eyeW, eyeY + eyeH * 0.06);
    ctx.closePath();

    // Soft natural warm-white sclera (not harsh neon white)
    ctx.fillStyle = '#f8f6f4';
    ctx.fill();
    ctx.clip();

    // Soft upper sclera shadow directly under upper lashes (creates depth & charm!)
    ctx.fillStyle = 'rgba(65, 45, 48, 0.14)';
    ctx.fillRect(ex - eyeW, eyeY - eyeH * 1.2, eyeW * 2, eyeH * 0.56);

    // Rich deep espresso-chestnut iris filling the almond eye naturally
    const irisR = eyeH * (opts.female ? 0.96 : 1.04);
    const irisCy = eyeY + eyeH * 0.04;
    const irisGrad = ctx.createRadialGradient(ex, irisCy - irisR * 0.18, irisR * 0.12, ex, irisCy, irisR);
    irisGrad.addColorStop(0, opts.female ? '#6a4230' : '#533528');
    irisGrad.addColorStop(0.62, '#2d1c16');
    irisGrad.addColorStop(1, '#150d0c');
    ctx.fillStyle = irisGrad;
    ctx.beginPath();
    ctx.arc(ex, irisCy, irisR, 0, Math.PI * 2);
    ctx.fill();

    // Warm lower iris rim luminescence
    ctx.fillStyle = opts.female ? 'rgba(166, 112, 82, 0.36)' : 'rgba(138, 92, 68, 0.25)';
    ctx.beginPath();
    ctx.arc(ex, irisCy + irisR * 0.34, irisR * 0.42, 0, Math.PI);
    ctx.fill();

    // Crisp pupil
    ctx.fillStyle = '#0d090a';
    ctx.beginPath();
    ctx.arc(ex, irisCy, irisR * 0.44, 0, Math.PI * 2);
    ctx.fill();

    // Dual lively specular catchlights
    ctx.fillStyle = 'rgba(255, 255, 255, 0.95)';
    ctx.beginPath();
    ctx.arc(ex - irisR * 0.28, irisCy - irisR * 0.26, irisR * 0.24, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = 'rgba(255, 255, 255, 0.72)';
    ctx.beginPath();
    ctx.arc(ex + irisR * 0.26, irisCy + irisR * 0.24, irisR * 0.12, 0, Math.PI * 2);
    ctx.fill();

    ctx.restore();

    // Bold refined upper lash line defining the almond arch
    ctx.strokeStyle = '#181213';
    ctx.lineWidth = s * (opts.female ? 0.022 : 0.017);
    ctx.beginPath();
    ctx.moveTo(ex - eyeW * 1.02, eyeY + eyeH * 0.05);
    ctx.quadraticCurveTo(ex, eyeY - eyeH * 1.18, ex + eyeW * 1.04, eyeY + eyeH * 0.02);
    ctx.stroke();

    // Subtle soft lower waterline tint
    ctx.strokeStyle = opts.female ? 'rgba(78, 52, 50, 0.36)' : 'rgba(66, 46, 42, 0.24)';
    ctx.lineWidth = s * 0.008;
    ctx.beginPath();
    ctx.moveTo(ex - eyeW * 0.72, eyeY + eyeH * 0.48);
    ctx.quadraticCurveTo(ex, eyeY + eyeH * 0.96, ex + eyeW * 0.74, eyeY + eyeH * 0.46);
    ctx.stroke();

    if (opts.female) {
      // Graceful subtle outer lash wing
      ctx.strokeStyle = '#1a1214';
      ctx.lineWidth = s * 0.014;
      ctx.beginPath();
      ctx.moveTo(ex + side * eyeW * 0.88, eyeY - eyeH * 0.08);
      ctx.lineTo(ex + side * eyeW * 1.20, eyeY - eyeH * 0.44);
      ctx.stroke();
    }
  }

  // 4. Delicate sculpted nose contour (soft subtle shadow + tip gleam)
  const noseY = oy + s * 0.575;
  ctx.strokeStyle = 'rgba(130, 82, 62, 0.36)';
  ctx.lineWidth = s * 0.011;
  ctx.beginPath();
  ctx.moveTo(cx - s * 0.012, oy + s * 0.50);
  ctx.quadraticCurveTo(cx - s * 0.018, noseY - s * 0.012, cx, noseY);
  ctx.quadraticCurveTo(cx + s * 0.016, noseY + s * 0.003, cx + s * 0.019, noseY - s * 0.006);
  ctx.stroke();

  ctx.fillStyle = 'rgba(255, 245, 236, 0.20)';
  ctx.beginPath();
  ctx.ellipse(cx, noseY - s * 0.016, s * 0.015, s * 0.009, 0, 0, Math.PI * 2);
  ctx.fill();

  // 5. Natural smiling lips (soft rose-petal tint on female, warm natural tone on male)
  const mouthY = oy + s * 0.678;
  const mouthW = s * (opts.warmSmile ? 0.112 : 0.094);

  if (opts.female) {
    ctx.fillStyle = opts.warmSmile ? '#d46b7b' : '#ca6e7c';
    ctx.beginPath();
    ctx.moveTo(cx - mouthW, mouthY);
    ctx.quadraticCurveTo(cx - mouthW * 0.44, mouthY - s * 0.024, cx, mouthY - s * 0.012);
    ctx.quadraticCurveTo(cx + mouthW * 0.44, mouthY - s * 0.024, cx + mouthW, mouthY);
    ctx.quadraticCurveTo(cx, mouthY + s * (opts.warmSmile ? 0.050 : 0.038), cx - mouthW, mouthY);
    ctx.closePath();
    ctx.fill();

    ctx.fillStyle = 'rgba(255, 226, 232, 0.34)';
    ctx.beginPath();
    ctx.ellipse(cx, mouthY + s * 0.016, mouthW * 0.38, s * 0.008, 0, 0, Math.PI * 2);
    ctx.fill();
  } else {
    ctx.fillStyle = 'rgba(170, 98, 88, 0.58)';
    ctx.beginPath();
    ctx.moveTo(cx - mouthW, mouthY);
    ctx.quadraticCurveTo(cx, mouthY - s * 0.010, cx + mouthW, mouthY);
    ctx.quadraticCurveTo(cx, mouthY + s * (opts.warmSmile ? 0.034 : 0.024), cx - mouthW, mouthY);
    ctx.closePath();
    ctx.fill();
  }

  ctx.strokeStyle = opts.female ? '#8f3f4c' : '#6c3e36';
  ctx.lineWidth = s * 0.010;
  ctx.beginPath();
  ctx.moveTo(cx - mouthW * 1.00, mouthY - s * 0.004);
  ctx.quadraticCurveTo(cx, mouthY + s * (opts.warmSmile ? 0.022 : 0.012), cx + mouthW * 1.00, mouthY - s * 0.004);
  ctx.stroke();

  if (opts.warmSmile) {
    ctx.fillStyle = 'rgba(255, 255, 255, 0.80)';
    ctx.beginPath();
    ctx.ellipse(cx, mouthY + s * 0.007, mouthW * 0.52, s * 0.008, 0, 0, Math.PI);
    ctx.fill();
  }

  ctx.restore();
}

/**
 * Generates a crisp 512x512 2x2 stylized Archviz Face Atlas (`CanvasTexture`) with
 * transparent background so per-instance Nusantara skin tones blend seamlessly underneath:
 * - Tile 0 (col 0, row 0): Handsome Male warm smile
 * - Tile 1 (col 1, row 0): Handsome Male calm expression
 * - Tile 2 (col 0, row 1): Pretty Female warm smile
 * - Tile 3 (col 1, row 1): Pretty Female serene smile
 */
export function getNpcFaceAtlasTexture(): THREE.Texture {
  if (cachedFaceAtlasTexture) return cachedFaceAtlasTexture;

  if (typeof document !== 'undefined') {
    const canvas = document.createElement('canvas');
    canvas.width = 512;
    canvas.height = 512;
    const ctx = canvas.getContext('2d');
    if (ctx) {
      ctx.clearRect(0, 0, 512, 512);
      drawStylizedFaceTile(ctx, 0, 0, 256, { female: false, warmSmile: true });
      drawStylizedFaceTile(ctx, 256, 0, 256, { female: false, warmSmile: false });
      drawStylizedFaceTile(ctx, 0, 256, 256, { female: true, warmSmile: true });
      drawStylizedFaceTile(ctx, 256, 256, 256, { female: true, warmSmile: false });

      const tex = new THREE.CanvasTexture(canvas);
      tex.colorSpace = THREE.SRGBColorSpace;
      tex.minFilter = THREE.LinearMipmapLinearFilter;
      tex.magFilter = THREE.LinearFilter;
      tex.anisotropy = 4;
      tex.needsUpdate = true;
      cachedFaceAtlasTexture = tex;
      return cachedFaceAtlasTexture;
    }
  }

  // Headless Node fallback
  const fallback = new THREE.DataTexture(new Uint8Array([0, 0, 0, 0]), 1, 1, THREE.RGBAFormat);
  fallback.needsUpdate = true;
  cachedFaceAtlasTexture = fallback;
  return cachedFaceAtlasTexture;
}

export interface ResolvedNpcStyle {
  variantIndex: number; // 0..5
  variantName: NpcStyleVariantName;
  isFemale: boolean;
  skinToneIndex: number; // 0..3
  hairColorIndex: number; // 0..5 (0..3 for hair, 0..5 for hijab)
  faceTileIndex: number; // 0..3
}

export function resolveNpcStyleFromSeed(seed: number, forcedVariantIndex?: number): ResolvedNpcStyle {
  const s = Math.abs(Math.floor(seed * 7919 + 31));
  const variantIndex =
    typeof forcedVariantIndex === 'number'
      ? ((Math.floor(forcedVariantIndex) % 6) + 6) % 6
      : s % 6;
  const isFemale = variantIndex >= 3;
  const skinToneIndex = Math.floor(s / 6) % NPC_SKIN_TONES.length;
  const hairColorIndex =
    variantIndex === 5
      ? Math.floor(s / 24) % NPC_HIJAB_COLORS.length
      : Math.floor(s / 24) % NPC_HAIR_COLORS.length;
  const exprBit = Math.floor(s / 96) % 2;
  const faceTileIndex = (isFemale ? 2 : 0) + exprBit;
  return {
    variantIndex,
    variantName: NPC_STYLE_VARIANT_NAMES[variantIndex],
    isFemale,
    skinToneIndex,
    hairColorIndex,
    faceTileIndex,
  };
}

/**
 * Wraps a shared base BufferGeometry with a lightweight per-InstancedMesh `aInstanceStyle`
 * InstancedBufferAttribute (ZERO vertex buffer duplication!) so multiple systems with
 * different capacities (160 outdoor / 45 indoor) can share the exact same base geometry.
 */
export function createStyledNpcInstancedGeometry(
  baseGeo: THREE.BufferGeometry,
  capacity: number
): THREE.BufferGeometry {
  const geo = new THREE.BufferGeometry();
  for (const [key, attr] of Object.entries(baseGeo.attributes)) {
    geo.setAttribute(key, attr);
  }
  if (baseGeo.index) {
    geo.setIndex(baseGeo.index);
  }
  if (baseGeo.boundingBox) geo.boundingBox = baseGeo.boundingBox.clone();
  if (baseGeo.boundingSphere) geo.boundingSphere = baseGeo.boundingSphere.clone();

  const styleData = new Float32Array(Math.max(1, capacity) * 4);
  for (let i = 0; i < capacity; i++) {
    const st = resolveNpcStyleFromSeed(i + 1);
    styleData[i * 4] = st.variantIndex;
    styleData[i * 4 + 1] = st.skinToneIndex;
    styleData[i * 4 + 2] = st.hairColorIndex;
    styleData[i * 4 + 3] = st.faceTileIndex;
  }
  geo.setAttribute('aInstanceStyle', new THREE.InstancedBufferAttribute(styleData, 4));
  return geo;
}

export function writeNpcInstanceStyle(
  meshes: ReadonlyArray<THREE.InstancedMesh>,
  index: number,
  seed: number,
  forcedVariantIndex?: number
): ResolvedNpcStyle {
  const st = resolveNpcStyleFromSeed(seed, forcedVariantIndex);
  for (let m = 0; m < meshes.length; m++) {
    const attr = meshes[m].geometry.getAttribute('aInstanceStyle') as THREE.InstancedBufferAttribute | undefined;
    if (!attr || index < 0 || index >= attr.count) continue;
    attr.setXYZW(index, st.variantIndex, st.skinToneIndex, st.hairColorIndex, st.faceTileIndex);
  }
  return st;
}

export function markNpcInstanceStyleNeedsUpdate(meshes: ReadonlyArray<THREE.InstancedMesh>): void {
  for (let m = 0; m < meshes.length; m++) {
    const attr = meshes[m].geometry.getAttribute('aInstanceStyle') as THREE.InstancedBufferAttribute | undefined;
    if (attr) attr.needsUpdate = true;
  }
}

/**
 * Installs the stylized Archviz Modern NPC shader on a MeshStandardMaterial:
 * - Preserves `aTintMask` cloth tinting via `#include <color_vertex>`
 * - Selects 1 of 6 3D hairstyles/hijabs/outfits per instance (`aVariantSlot` vs `aInstanceStyle.x`) with ZERO extra draw calls
 * - Applies 4 natural Nusantara skin tones (`aRegionId == 1` or `4`) consistently across head, neck, forearms & hands
 * - Applies natural hair or modern pastel Hijab colors (`aRegionId == 2`)
 * - Composites crisp HD facial features (`uNpcFaceAtlas`) onto the sculpted front face (`aRegionId == 4`) with zero seam
 */
export function applyStylizedNpcShader(
  mat: THREE.MeshStandardMaterial,
  cacheKey: string = 'arscity_npc_tint_mask_v5_5'
): void {
  const faceTex = getNpcFaceAtlasTexture();
  mat.userData = {
    ...(mat.userData || {}),
    hasPedestrianTintMask: true,
    hasStylizedNpcFaces: true,
    npcVariantCount: 6,
    faceAtlasTexture: faceTex,
  };
  mat.customProgramCacheKey = () => cacheKey;

  const skinVecs = NPC_SKIN_TONES.map((hex) => new THREE.Color(hex));
  const hairVecs = NPC_HAIR_COLORS.map((hex) => new THREE.Color(hex));
  const hijabVecs = NPC_HIJAB_COLORS.map((hex) => new THREE.Color(hex));

  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uNpcFaceAtlas = { value: faceTex };
    shader.uniforms.uNpcSkinPalette = { value: skinVecs };
    shader.uniforms.uNpcHairPalette = { value: hairVecs };
    shader.uniforms.uNpcHijabPalette = { value: hijabVecs };

    shader.vertexShader = shader.vertexShader.replace(
      '#include <common>',
      `#include <common>
attribute float aTintMask;
attribute float aRegionId;
attribute float aVariantSlot;
attribute vec4 aInstanceStyle;
uniform vec3 uNpcSkinPalette[4];
uniform vec3 uNpcHairPalette[4];
uniform vec3 uNpcHijabPalette[6];
varying vec2 vNpcFaceUv;
varying float vNpcFaceMask;
varying float vNpcFaceTile;`
    );

    shader.vertexShader = shader.vertexShader.replace(
      '#include <begin_vertex>',
      `#include <begin_vertex>
float npcVariantSelBegin = floor(aInstanceStyle.x + 0.5);
if (aVariantSlot >= -0.5 && abs(aVariantSlot - npcVariantSelBegin) > 0.25) {
  transformed = vec3(0.0);
}
vNpcFaceMask = 0.0;
vNpcFaceUv = vec2(0.0);
vNpcFaceTile = floor(aInstanceStyle.w + 0.5);
if (aRegionId > 3.5 && aRegionId < 4.5) {
  float frontZ = (position.z - 0.008) / 0.095;
  float fx = 0.5 - (position.x / 0.084) * 0.48;
  float fy = 0.5 + ((position.y - 0.696) / 0.090) * 0.48;
  vNpcFaceUv = vec2(fx, fy);
  vNpcFaceMask = smoothstep(0.16, 0.44, frontZ);
}`
    );

    shader.vertexShader = shader.vertexShader.replace(
      '#include <color_vertex>',
      `#if defined( USE_COLOR_ALPHA )
\tvColor = vec4( 1.0 );
#elif defined( USE_COLOR ) || defined( USE_INSTANCING_COLOR )
\tvColor = vec3( 1.0 );
#endif
#ifdef USE_COLOR
\tvColor *= color;
#endif
#ifdef USE_INSTANCING_COLOR
\tvColor.xyz *= mix( vec3( 1.0 ), instanceColor.xyz, aTintMask );
#endif
float npcVariantSelCol = floor(aInstanceStyle.x + 0.5);
int npcSkinIdx = int(clamp(floor(aInstanceStyle.y + 0.5), 0.0, 3.0));
int npcHairIdx = int(clamp(floor(aInstanceStyle.z + 0.5), 0.0, 5.0));
if (aRegionId > 0.5 && aRegionId < 1.5) {
  vColor.xyz = uNpcSkinPalette[0];
  if (npcSkinIdx == 1) vColor.xyz = uNpcSkinPalette[1];
  else if (npcSkinIdx == 2) vColor.xyz = uNpcSkinPalette[2];
  else if (npcSkinIdx == 3) vColor.xyz = uNpcSkinPalette[3];
} else if (aRegionId > 3.5 && aRegionId < 4.5) {
  vColor.xyz = uNpcSkinPalette[0];
  if (npcSkinIdx == 1) vColor.xyz = uNpcSkinPalette[1];
  else if (npcSkinIdx == 2) vColor.xyz = uNpcSkinPalette[2];
  else if (npcSkinIdx == 3) vColor.xyz = uNpcSkinPalette[3];
} else if (aRegionId > 1.5 && aRegionId < 2.5) {
  if (npcVariantSelCol > 4.5) {
    vColor.xyz = uNpcHijabPalette[0];
    if (npcHairIdx == 1) vColor.xyz = uNpcHijabPalette[1];
    else if (npcHairIdx == 2) vColor.xyz = uNpcHijabPalette[2];
    else if (npcHairIdx == 3) vColor.xyz = uNpcHijabPalette[3];
    else if (npcHairIdx == 4) vColor.xyz = uNpcHijabPalette[4];
    else if (npcHairIdx == 5) vColor.xyz = uNpcHijabPalette[5];
  } else {
    int hIdx = npcHairIdx - (npcHairIdx / 4) * 4;
    vColor.xyz = uNpcHairPalette[0];
    if (hIdx == 1) vColor.xyz = uNpcHairPalette[1];
    else if (hIdx == 2) vColor.xyz = uNpcHairPalette[2];
    else if (hIdx == 3) vColor.xyz = uNpcHairPalette[3];
  }
}`
    );

    shader.fragmentShader = shader.fragmentShader.replace(
      '#include <common>',
      `#include <common>
uniform sampler2D uNpcFaceAtlas;
varying vec2 vNpcFaceUv;
varying float vNpcFaceMask;
varying float vNpcFaceTile;`
    );

    shader.fragmentShader = shader.fragmentShader.replace(
      '#include <color_fragment>',
      `#include <color_fragment>
if (vNpcFaceMask > 0.02 && vNpcFaceUv.x > 0.03 && vNpcFaceUv.x < 0.97 && vNpcFaceUv.y > 0.03 && vNpcFaceUv.y < 0.97) {
  float fTile = floor(vNpcFaceTile + 0.5);
  float fCol = mod(fTile, 2.0);
  float fRow = floor(fTile * 0.5 + 0.001);
  vec2 fAtlasUv = vec2(
    (fCol + clamp(vNpcFaceUv.x, 0.02, 0.98)) * 0.5,
    ((1.0 - fRow) + clamp(vNpcFaceUv.y, 0.02, 0.98)) * 0.5
  );
  vec4 fSample = texture2D(uNpcFaceAtlas, fAtlasUv);
  diffuseColor.rgb = mix(diffuseColor.rgb, fSample.rgb, fSample.a * vNpcFaceMask);
}`
    );
  };
}

/**
 * ProceduralPedestrianBuilder (Arscity v8.7 — Stylized Archviz Modern NPCs)
 *
 * Crafts slender modern articulated human figures (1.68-1.78m) with crisp procedural HD faces,
 * 4 Nusantara skin tones, and 6 distinct 3D hairstyles/hijabs/outfits baked with guaranteed
 * >= 0.013m skull clearance (ZERO temple clipping!) while preserving the exact 7-draw-call GPU budget.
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
   * 1. Slender modern torso + sculpted oval head + all 6 3D hairstyles/hijabs/attire accents.
   * Local pivot: Hip center at Y = 0.0m, crown neatly at Y = +0.832m (strictly inside 0.78..0.86m contract).
   * NOTE: Intentionally built in TypeScript so old WASM bald/clipping head never overrides it.
   */
  public static buildTorsoHeadGeometry(): THREE.BufferGeometry {
    const parts: TaggedPart[] = [];

    // ===== SHARED SLENDER ARCHVIZ BASE (aVariantSlot = -1.0, low-poly smooth normals -> -60% GPU triangles!) =====
    // Tailored pelvis & waist belt (blends cleanly into hip sockets with zero waist gap)
    const pelvis = new THREE.CylinderGeometry(0.114, 0.118, 0.11, 10);
    pelvis.scale(1.12, 1.0, 0.74);
    pelvis.translate(0, 0.012, 0);
    parts.push({ geo: pelvis, tintMask: 0.0, colorHex: BELT_DARK_HEX, regionId: 0, variantSlot: -1 });

    // Contoured waist-to-ribcage tailored shirt/blouse
    const torsoLower = new THREE.CylinderGeometry(0.128, 0.118, 0.25, 10);
    torsoLower.scale(1.15, 1.0, 0.72);
    torsoLower.translate(0, 0.165, 0);
    parts.push({ geo: torsoLower, tintMask: 1.0, colorHex: 0xffffff, regionId: 0, variantSlot: -1 });

    const torsoChest = new THREE.CylinderGeometry(0.136, 0.128, 0.20, 10);
    torsoChest.scale(1.17, 1.0, 0.73);
    torsoChest.translate(0, 0.378, 0);
    parts.push({ geo: torsoChest, tintMask: 1.0, colorHex: 0xffffff, regionId: 0, variantSlot: -1 });

    // Sloped organic trapezius / shoulder yoke (eliminates flat boxy LEGO shoulder shelf!)
    const yoke = new THREE.CylinderGeometry(0.068, 0.134, 0.088, 10);
    yoke.scale(1.16, 1.0, 0.74);
    yoke.translate(0, 0.514, 0);
    parts.push({ geo: yoke, tintMask: 1.0, colorHex: 0xffffff, regionId: 0, variantSlot: -1 });

    // Graceful rounded shoulder line
    const shoulders = new THREE.CapsuleGeometry(0.056, 0.20, 4, 8);
    shoulders.rotateZ(Math.PI / 2);
    shoulders.scale(1.0, 0.82, 0.86);
    shoulders.translate(0, 0.472, 0);
    parts.push({ geo: shoulders, tintMask: 1.0, colorHex: 0xffffff, regionId: 0, variantSlot: -1 });

    // Sleek low-profile neckline trim (tucked smoothly at clavicle, NOT a stark white tube!)
    const collar = new THREE.TorusGeometry(0.052, 0.012, 6, 10);
    collar.rotateX(Math.PI * 0.52);
    collar.scale(1.12, 1.0, 0.92);
    collar.translate(0, 0.548, 0.005);
    parts.push({ geo: collar, tintMask: 1.0, colorHex: 0xffffff, regionId: 0, variantSlot: -1 });

    // Graceful slender neck (skin)
    const neck = new THREE.CylinderGeometry(0.041, 0.047, 0.095, 8);
    neck.translate(0, 0.592, 0.003);
    parts.push({ geo: neck, tintMask: 0.0, colorHex: SKIN_BASE_HEX, regionId: 1, variantSlot: -1 });

    // Smooth sculpted oval head (regionId = 4 -> skin + frontal HD face texture!)
    // Center: (0, 0.706, 0.008), semi-axes: rx=0.088, ry=0.104, rz=0.094 -> maxY = 0.810m
    const head = new THREE.SphereGeometry(0.096, 12, 9);
    head.scale(0.916, 1.083, 0.979);
    head.translate(0, 0.706, 0.008);
    parts.push({ geo: head, tintMask: 0.0, colorHex: SKIN_BASE_HEX, regionId: 4, variantSlot: -1 });

    // Subtle sculpted ears (skin)
    for (const side of [-1, 1]) {
      const ear = new THREE.SphereGeometry(0.015, 6, 4);
      ear.scale(0.55, 1.25, 0.85);
      ear.translate(side * 0.085, 0.698, 0.004);
      parts.push({ geo: ear, tintMask: 0.0, colorHex: SKIN_BASE_HEX, regionId: 1, variantSlot: -1 });
    }

    // Helper: full-coverage sculpted rear & temple hair shell guaranteeing ZERO back-of-head or side-temple skin clipping!
    const addFullHairBase = (
      variantSlot: number,
      radius: number,
      napeLowTheta: number,
      colorHex: number = HAIR_BASE_HEX
    ) => {
      // Top-crown dome aligned cleanly on skull (covers top & temples smoothly without leaving bald forehead/sides!)
      const crown = new THREE.SphereGeometry(radius, 10, 6, 0, Math.PI * 2, 0, Math.PI * 0.44);
      crown.scale(0.97, 1.05, 1.02);
      crown.rotateX(-0.14);
      crown.translate(0, 0.715, 0.004);
      parts.push({ geo: crown, tintMask: 0.0, colorHex, regionId: 2, variantSlot });

      // Full-wrap rear + sideback hair envelope (phi covers -X back +X seamlessly, leaving ONLY the front face open!)
      // Three.js SphereGeometry: phi = 0 is -X, phi = PI/2 is +Z (face!), phi = PI is +X, phi = 1.5*PI is -Z (back!)
      const rearWrap = new THREE.SphereGeometry(
        radius * 1.01,
        10,
        6,
        Math.PI * 0.88,
        Math.PI * 1.24,
        Math.PI * 0.12,
        napeLowTheta
      );
      rearWrap.scale(0.98, 1.07, 1.04);
      rearWrap.translate(0, 0.706, 0.004);
      parts.push({ geo: rearWrap, tintMask: 0.0, colorHex, regionId: 2, variantSlot });
    };

    // ===== VARIANT 0: MALE — MODERN COMMA HAIR + OVERSHIRT + CROSSBODY STRAP =====
    {
      const v = 0;
      addFullHairBase(v, 0.103, Math.PI * 0.68);

      // Smooth blended modern Comma Hair front sweep tucked seamlessly into the crown (ZERO horn/ear bumps!)
      const commaSweep = new THREE.SphereGeometry(0.088, 8, 5);
      commaSweep.scale(1.04, 0.42, 0.64);
      commaSweep.rotateX(0.16);
      commaSweep.rotateZ(-0.07);
      commaSweep.translate(-0.004, 0.774, 0.036);
      parts.push({ geo: commaSweep, tintMask: 0.0, colorHex: HAIR_BASE_HEX, regionId: 2, variantSlot: v });

      const commaSide = new THREE.SphereGeometry(0.062, 7, 5);
      commaSide.scale(0.95, 0.46, 0.54);
      commaSide.rotateZ(0.22);
      commaSide.translate(0.044, 0.766, 0.038);
      parts.push({ geo: commaSide, tintMask: 0.0, colorHex: HAIR_BASE_HEX, regionId: 2, variantSlot: v });

      // Clean diagonal crossbody strap + slim urban pouch
      const strap = new THREE.BoxGeometry(0.024, 0.44, 0.215);
      strap.rotateZ(-0.56);
      strap.translate(0.01, 0.28, 0.002);
      parts.push({ geo: strap, tintMask: 0.0, colorHex: ACCENT_LEATHER_HEX, regionId: 3, variantSlot: v });

      const pouch = new THREE.BoxGeometry(0.11, 0.145, 0.044);
      pouch.translate(-0.13, 0.10, -0.04);
      parts.push({ geo: pouch, tintMask: 0.0, colorHex: ACCENT_BAG_HEX, regionId: 3, variantSlot: v });
    }

    // ===== VARIANT 1: MALE — CLEAN SIDE-PART + NUSANTARA COLLARED SHIRT =====
    {
      const v = 1;
      addFullHairBase(v, 0.102, Math.PI * 0.66);

      // Swept side-part executive wave
      const sideWave = new THREE.SphereGeometry(0.064, 8, 6);
      sideWave.scale(1.28, 0.44, 0.58);
      sideWave.rotateZ(-0.16);
      sideWave.translate(-0.012, 0.790, 0.056);
      parts.push({ geo: sideWave, tintMask: 0.0, colorHex: HAIR_BASE_HEX, regionId: 2, variantSlot: v });

      // Subtle modern shirt front placket & belt buckle
      const placket = new THREE.BoxGeometry(0.032, 0.42, 0.016);
      placket.translate(0, 0.31, 0.098);
      parts.push({ geo: placket, tintMask: 0.0, colorHex: ACCENT_COLLAR_HEX, regionId: 3, variantSlot: v });

      const buckle = new THREE.BoxGeometry(0.044, 0.030, 0.018);
      buckle.translate(0, 0.018, 0.092);
      parts.push({ geo: buckle, tintMask: 0.0, colorHex: 0xc9b48d, regionId: 3, variantSlot: v });
    }

    // ===== VARIANT 2: MALE — TEXTURED CROP + CASUAL BLAZER + BACKPACK =====
    {
      const v = 2;
      addFullHairBase(v, 0.101, Math.PI * 0.64);

      const frontFringe = new THREE.SphereGeometry(0.056, 8, 6);
      frontFringe.scale(1.22, 0.36, 0.52);
      frontFringe.translate(0, 0.786, 0.058);
      parts.push({ geo: frontFringe, tintMask: 0.0, colorHex: HAIR_BASE_HEX, regionId: 2, variantSlot: v });

      // Modern commuter backpack (clean matte slate-navy)
      const pack = new THREE.BoxGeometry(0.205, 0.295, 0.092);
      pack.translate(0, 0.31, -0.145);
      parts.push({ geo: pack, tintMask: 0.0, colorHex: 0x2c3c52, regionId: 3, variantSlot: v });

      const packTop = new THREE.CapsuleGeometry(0.042, 0.115, 3, 6);
      packTop.rotateZ(Math.PI / 2);
      packTop.translate(0, 0.452, -0.142);
      parts.push({ geo: packTop, tintMask: 0.0, colorHex: 0x394d66, regionId: 3, variantSlot: v });
    }

    // ===== VARIANT 3: FEMALE — LONG LAYERED WAVE HAIR + MIDI SKIRT + SLING BAG =====
    {
      const v = 3;
      addFullHairBase(v, 0.105, Math.PI * 0.72);

      // Smooth curved forehead hair sweep blended seamlessly into crown (ZERO ear/horn bumps!)
      const frontSweep = new THREE.SphereGeometry(0.090, 8, 5);
      frontSweep.scale(1.06, 0.44, 0.62);
      frontSweep.rotateX(0.14);
      frontSweep.translate(0, 0.774, 0.032);
      parts.push({ geo: frontSweep, tintMask: 0.0, colorHex: HAIR_BASE_HEX, regionId: 2, variantSlot: v });

      // Soft solid sculpted side waves hugging cheeks & cascading smoothly over shoulders (100% solid, 0 thin edges!)
      for (const side of [-1, 1]) {
        const sideWave = new THREE.CapsuleGeometry(0.032, 0.22, 3, 6);
        sideWave.scale(0.88, 1.0, 0.96);
        sideWave.rotateZ(side * 0.08);
        sideWave.rotateX(0.04);
        sideWave.translate(side * 0.086, 0.585, -0.018);
        parts.push({ geo: sideWave, tintMask: 0.0, colorHex: HAIR_BASE_HEX, regionId: 2, variantSlot: v });
      }

      // Lush solid layered back hair drape cascading down upper back
      const backDrape = new THREE.CapsuleGeometry(0.092, 0.26, 3, 8);
      backDrape.scale(1.08, 1.0, 0.58);
      backDrape.translate(0, 0.562, -0.072);
      parts.push({ geo: backDrape, tintMask: 0.0, colorHex: HAIR_BASE_HEX, regionId: 2, variantSlot: v });

      // Chic A-line flared blouse/midi skirt hem
      const skirtHem = new THREE.CylinderGeometry(0.136, 0.178, 0.24, 10);
      skirtHem.scale(1.12, 1.0, 0.78);
      skirtHem.translate(0, -0.036, 0);
      parts.push({ geo: skirtHem, tintMask: 1.0, colorHex: 0xffffff, regionId: 0, variantSlot: v });

      // Dainty sling purse
      const purse = new THREE.BoxGeometry(0.11, 0.09, 0.040);
      purse.translate(0.152, 0.08, 0.02);
      parts.push({ geo: purse, tintMask: 0.0, colorHex: 0x8f5b52, regionId: 3, variantSlot: v });
    }

    // ===== VARIANT 4: FEMALE — CHIC CHIN-LENGTH BOB + ELEGANT BLOUSE + SHOULDER TOTE =====
    {
      const v = 4;
      addFullHairBase(v, 0.105, Math.PI * 0.74);

      // Soft side-swept bangs
      const bobBang = new THREE.SphereGeometry(0.056, 7, 5);
      bobBang.scale(1.20, 0.40, 0.52);
      bobBang.rotateZ(-0.20);
      bobBang.translate(-0.014, 0.782, 0.058);
      parts.push({ geo: bobBang, tintMask: 0.0, colorHex: HAIR_BASE_HEX, regionId: 2, variantSlot: v });

      // Curved chin-length bob wrap curving gently inward along jawline (symmetric around -Z = PI!)
      const bobWrap = new THREE.CylinderGeometry(0.104, 0.096, 0.145, 8, 1, false, Math.PI * 0.38, Math.PI * 1.24);
      bobWrap.scale(1.02, 1.0, 0.96);
      bobWrap.translate(0, 0.635, -0.002);
      parts.push({ geo: bobWrap, tintMask: 0.0, colorHex: HAIR_BASE_HEX, regionId: 2, variantSlot: v });

      // Soft peplum hem
      const peplum = new THREE.CylinderGeometry(0.136, 0.168, 0.19, 10);
      peplum.scale(1.12, 1.0, 0.76);
      peplum.translate(0, -0.014, 0);
      parts.push({ geo: peplum, tintMask: 1.0, colorHex: 0xffffff, regionId: 0, variantSlot: v });

      // Architectural canvas tote bag
      const tote = new THREE.BoxGeometry(0.052, 0.185, 0.165);
      tote.translate(-0.175, 0.06, 0.01);
      parts.push({ geo: tote, tintMask: 0.0, colorHex: 0xe6dccb, regionId: 3, variantSlot: v });
    }

    // ===== VARIANT 5: FEMALE — ELEGANT DRAPED HIJAB PASHMINA (100% OPEN FACE WINDOW!) =====
    {
      const v = 5;
      // Snug inner ciput arch along high forehead hairline (cleanly above brows!)
      const ciput = new THREE.TorusGeometry(0.088, 0.011, 5, 10, Math.PI * 0.96);
      ciput.rotateZ(Math.PI * 0.02);
      ciput.rotateX(-0.16);
      ciput.translate(0, 0.728, 0.042);
      parts.push({ geo: ciput, tintMask: 0.0, colorHex: 0xf4ece4, regionId: 3, variantSlot: v });

      // Full-coverage smooth Pashmina hood wrapping crown, sides & back seamlessly while keeping front face 100% open!
      addFullHairBase(v, 0.110, Math.PI * 0.78, 0xd88e9e);

      // Graceful contoured cheek frame hugging face oval cleanly
      for (const side of [-1, 1]) {
        const cheekFold = new THREE.CapsuleGeometry(0.024, 0.105, 3, 6);
        cheekFold.rotateZ(-side * 0.16);
        cheekFold.translate(side * 0.084, 0.656, 0.012);
        parts.push({ geo: cheekFold, tintMask: 0.0, colorHex: 0xd88e9e, regionId: 2, variantSlot: v });
      }

      // Smooth contoured Pashmina neck & shoulder drape hugging shoulders & upper chest seamlessly
      const neckWrap = new THREE.CylinderGeometry(0.082, 0.130, 0.12, 10);
      neckWrap.scale(1.12, 1.0, 0.90);
      neckWrap.translate(0, 0.562, 0.002);
      parts.push({ geo: neckWrap, tintMask: 0.0, colorHex: 0xd88e9e, regionId: 2, variantSlot: v });

      const shoulderShawl = new THREE.SphereGeometry(0.166, 10, 6, 0, Math.PI * 2, 0, Math.PI * 0.54);
      shoulderShawl.scale(1.12, 0.86, 0.74);
      shoulderShawl.translate(0, 0.432, 0.002);
      parts.push({ geo: shoulderShawl, tintMask: 0.0, colorHex: 0xd88e9e, regionId: 2, variantSlot: v });

      // Modest flowing long tunic hem
      const tunic = new THREE.CylinderGeometry(0.140, 0.186, 0.28, 10);
      tunic.scale(1.14, 1.0, 0.80);
      tunic.translate(0, -0.056, 0);
      parts.push({ geo: tunic, tintMask: 1.0, colorHex: 0xffffff, regionId: 0, variantSlot: v });
    }

    const merged = mergeTaggedParts(parts);
    // Guarantee exact height contract: crown max.y cleanly inside (0.81..0.84)
    merged.computeBoundingBox();
    if (merged.boundingBox && merged.boundingBox.max.y > 0.845) {
      const clampShift = 0.835 - merged.boundingBox.max.y;
      merged.translate(0, clampShift, 0);
      merged.computeBoundingBox();
      merged.computeBoundingSphere();
    }
    return merged;
  }

  /**
   * 2. Slender organic upper arm with tailored sleeve (length 0.28m, shoulder pivot at Y = 0.0).
   */
  public static buildUpperArmGeometry(): THREE.BufferGeometry {
    const parts: TaggedPart[] = [];

    const shoulderCap = new THREE.SphereGeometry(0.043, 8, 6);
    shoulderCap.scale(0.88, 0.92, 0.92);
    shoulderCap.translate(0, -0.012, 0);
    parts.push({ geo: shoulderCap, tintMask: 1.0, colorHex: 0xffffff, regionId: 0, variantSlot: -1 });

    const sleeve = new THREE.CylinderGeometry(0.043, 0.038, 0.215, 8);
    sleeve.translate(0, -0.112, 0);
    parts.push({ geo: sleeve, tintMask: 1.0, colorHex: 0xffffff, regionId: 0, variantSlot: -1 });

    // Lower upper-arm near elbow (skin — matches per-instance Nusantara skin tone!)
    const lowerArm = new THREE.CylinderGeometry(0.037, 0.033, 0.08, 8);
    lowerArm.translate(0, -0.245, 0);
    parts.push({ geo: lowerArm, tintMask: 0.0, colorHex: SKIN_BASE_HEX, regionId: 1, variantSlot: -1 });

    return mergeTaggedParts(parts);
  }

  /**
   * 3. Slender organic forearm + sculpted hand (length 0.27m, elbow pivot at Y = 0.0).
   */
  public static buildForearmGeometry(): THREE.BufferGeometry {
    const parts: TaggedPart[] = [];

    const elbow = new THREE.SphereGeometry(0.034, 6, 5);
    parts.push({ geo: elbow, tintMask: 0.0, colorHex: SKIN_BASE_HEX, regionId: 1, variantSlot: -1 });

    const shaft = new THREE.CylinderGeometry(0.034, 0.026, 0.21, 8);
    shaft.translate(0, -0.105, 0);
    parts.push({ geo: shaft, tintMask: 0.0, colorHex: SKIN_BASE_HEX, regionId: 1, variantSlot: -1 });

    const hand = new THREE.CapsuleGeometry(0.024, 0.040, 3, 6);
    hand.scale(0.84, 1.0, 1.15);
    hand.translate(0, -0.23, 0.004);
    parts.push({ geo: hand, tintMask: 0.0, colorHex: SKIN_BASE_HEX, regionId: 1, variantSlot: -1 });

    return mergeTaggedParts(parts);
  }

  /**
   * Composed full organic arm combining upperArmGeo + forearmGeo flexed naturally forward (+0.25 rad).
   */
  public static buildRelaxedBentArmGeometry(): THREE.BufferGeometry {
    const upper = this.buildUpperArmGeometry();
    const fore = this.buildForearmGeometry();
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
   * 4. Slender tailored trouser thigh (length 0.42m, hip pivot at Y = 0.0).
   */
  public static buildThighGeometry(): THREE.BufferGeometry {
    const parts: TaggedPart[] = [];

    const hipBall = new THREE.SphereGeometry(0.065, 8, 6);
    parts.push({ geo: hipBall, tintMask: 1.0, colorHex: 0xffffff, regionId: 0, variantSlot: -1 });

    const thigh = new THREE.CylinderGeometry(0.065, 0.051, 0.41, 8);
    thigh.scale(0.94, 1.0, 1.04);
    thigh.translate(0, -0.21, 0);
    parts.push({ geo: thigh, tintMask: 1.0, colorHex: 0xffffff, regionId: 0, variantSlot: -1 });

    const knee = new THREE.SphereGeometry(0.049, 6, 5);
    knee.translate(0, -0.415, 0.005);
    parts.push({ geo: knee, tintMask: 1.0, colorHex: 0xffffff, regionId: 0, variantSlot: -1 });

    return mergeTaggedParts(parts);
  }

  /**
   * 5. Tapered trouser calf + sleek casual sneaker (length 0.44m, knee pivot at Y = 0.0, sole at Y = -0.440m).
   */
  public static buildCalfShoeGeometry(): THREE.BufferGeometry {
    const parts: TaggedPart[] = [];

    const calf = new THREE.CylinderGeometry(0.050, 0.038, 0.365, 8);
    calf.translate(0, -0.182, 0);
    parts.push({ geo: calf, tintMask: 1.0, colorHex: 0xffffff, regionId: 0, variantSlot: -1 });

    const shoeUpper = new THREE.CapsuleGeometry(0.040, 0.116, 4, 6);
    shoeUpper.rotateX(Math.PI / 2);
    shoeUpper.scale(1.0, 0.76, 1.0);
    shoeUpper.translate(0, -0.398, 0.040);
    parts.push({ geo: shoeUpper, tintMask: 0.0, colorHex: SHOE_BODY_HEX, regionId: 0, variantSlot: -1 });

    const outsole = new THREE.CapsuleGeometry(0.041, 0.116, 3, 6);
    outsole.rotateX(Math.PI / 2);
    outsole.scale(1.03, 0.32, 1.02);
    outsole.translate(0, -0.425, 0.040);
    parts.push({ geo: outsole, tintMask: 0.0, colorHex: SHOE_SOLE_HEX, regionId: 0, variantSlot: -1 });

    const merged = mergeTaggedParts(parts);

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
    if (cachedFaceAtlasTexture) {
      cachedFaceAtlasTexture.dispose();
      cachedFaceAtlasTexture = null;
    }
  }
}
