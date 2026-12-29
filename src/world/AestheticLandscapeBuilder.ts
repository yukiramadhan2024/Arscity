import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { MaterialLibrary } from '../materials/MaterialLibrary';
import { ProceduralTextureGen } from '../materials/ProceduralTextureGen';
import { applyFoliageSubsurfaceShader, applyWindShader } from '../materials/WindShader';
import { WasmCoreBridge } from '../wasm/WasmCoreBridge';
import { WasmGeometryBridge, ArenaBufferViews } from '../wasm/WasmGeometryBridge';
import { blenderAssetManager } from '../assets/BlenderAssetManager';
import type { LandscapeItem, LandscapeType } from './LandscapeManager';

export const HERO_LANDMARK_SLOTS: Partial<Record<LandscapeType, { slotKey: string; nightColor: number }>> = {
  hero_tugu_nusantara: { slotKey: 'tugu_nusantara', nightColor: 0xffc66d },
  hero_gapura_nusantara: { slotKey: 'gapura_nusantara', nightColor: 0xffb84d },
  hero_kios_angkringan: { slotKey: 'kios_angkringan', nightColor: 0xffae42 },
  hero_ornate_street_lamp: { slotKey: 'ornate_street_lamp', nightColor: 0xffcf7a },
};

const HERO_EMISSIVE_NAME_RE = /warmlamp|lantern|uplight|emissive|glow|glasslantern|bulb/i;

/**
 * AestheticLandscapeBuilder
 * 100% Procedural 3D Geometry and PBR Construction for Arscity v3.0.0
 * 24 Aesthetic & Iconic Urban Placemaking Elements.
 *
 * All geometries are merged per material group to ensure minimal draw calls
 * and rock-solid 60 FPS performance.
 */
export class AestheticLandscapeBuilder {
  /**
   * Helper to safely merge an array of geometries or fallback cleanly.
   * Normalizes indexed/non-indexed buffers and mismatched attribute sets so
   * Three.js mergeGeometries never silently bails out across mixed primitives.
   */
  private static safeMerge(geometries: THREE.BufferGeometry[]): THREE.BufferGeometry {
    if (geometries.length === 0) return new THREE.BoxGeometry(0.1, 0.1, 0.1);
    if (geometries.length === 1) return geometries[0];

    const hasIndexed = geometries.some((g) => g.index !== null);
    const hasNonIndexed = geometries.some((g) => g.index === null);
    const needNonIndexed = hasIndexed && hasNonIndexed;

    // Intersect attribute keys so all geometries share identical attribute schemas
    let commonAttrs: Set<string> | null = null;
    for (const g of geometries) {
      const keys = Object.keys(g.attributes);
      if (commonAttrs === null) {
        commonAttrs = new Set(keys);
      } else {
        for (const k of Array.from(commonAttrs)) {
          if (!keys.includes(k)) commonAttrs.delete(k);
        }
      }
    }

    const prepared: THREE.BufferGeometry[] = [];
    for (const g of geometries) {
      const work = needNonIndexed && g.index !== null ? g.toNonIndexed() : g;
      if (work !== g) g.dispose();
      if (commonAttrs) {
        for (const attr of Object.keys(work.attributes)) {
          if (!commonAttrs.has(attr)) {
            work.deleteAttribute(attr);
          }
        }
      }
      prepared.push(work);
    }

    const merged = mergeGeometries(prepared, false);
    if (merged) {
      for (const g of prepared) {
        g.dispose();
      }
      return merged;
    }
    return prepared[0];
  }

  /**
   * Populates a natural bottom-to-top botanical vertex color gradient on any foliage geometry
   * so `mat.vertexColors = true` NEVER binds (0,0,0) pitch-black leaves in WebGL.
   */
  private static ensureFoliageVertexGradient(
    geom: THREE.BufferGeometry,
    bottomHex: number = 0x9ab892,
    topHex: number = 0xf4ffe8
  ): void {
    const pos = geom.attributes.position as THREE.BufferAttribute | undefined;
    if (!pos) return;
    geom.computeBoundingBox();
    const minY = geom.boundingBox ? geom.boundingBox.min.y : 0;
    const maxY = geom.boundingBox ? geom.boundingBox.max.y : 1;
    const span = Math.max(0.05, maxY - minY);
    const cBot = new THREE.Color(bottomHex);
    const cTop = new THREE.Color(topHex);
    const tmp = new THREE.Color();
    const colors = new Float32Array(pos.count * 3);
    for (let i = 0; i < pos.count; i++) {
      const t = THREE.MathUtils.clamp((pos.getY(i) - minY) / span, 0, 1);
      tmp.lerpColors(cBot, cTop, t);
      colors[i * 3] = tmp.r;
      colors[i * 3 + 1] = tmp.g;
      colors[i * 3 + 2] = tmp.b;
    }
    geom.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  }

  private static applyFoliagePbrMaps(
    mat: THREE.MeshStandardMaterial,
    matLib: MaterialLibrary,
    normalStrength: number = 0.65,
    attachAlbedoMap: boolean = true
  ): void {
    const foliageRef = matLib.getMaterial('foliage');
    if (attachAlbedoMap && foliageRef.map) {
      mat.map = foliageRef.map;
    }
    if (foliageRef.normalMap) {
      mat.normalMap = foliageRef.normalMap;
      mat.normalScale = new THREE.Vector2(normalStrength, normalStrength);
    }
    // Never attach raw high-contrast roughnessMap onto un-floored tree canopy materials (avoids plastic shine)
    mat.roughnessMap = null;
    mat.roughness = Math.max(mat.roughness, 0.88);
    mat.alphaMap = ProceduralTextureGen.getLeafClusterAlphaMask(512);
    mat.alphaTest = 0.45;
    mat.transparent = false;
    mat.side = THREE.DoubleSide;
    mat.flatShading = false;
    mat.vertexColors = true;
    mat.envMap = MaterialLibrary.getGlobalEnvMap();
    mat.envMapIntensity = 0.14;
    mat.metalness = 0.0;
    mat.userData.allowEnvMap = true;
    mat.userData.hasAlphaCardFoliage = true;
    matLib.registerExternalEnvMapMaterial(mat);
    mat.needsUpdate = true;
  }

  private static applyBarkPbrMaps(
    mat: THREE.MeshStandardMaterial,
    matLib: MaterialLibrary,
    normalStrength: number = 0.85
  ): void {
    const barkRef = matLib.getMaterial('bark');
    if (barkRef.map) {
      mat.map = barkRef.map;
    }
    if (barkRef.normalMap) {
      mat.normalMap = barkRef.normalMap;
      mat.normalScale = new THREE.Vector2(normalStrength, normalStrength);
    }
    mat.roughnessMap = null;
    mat.roughness = Math.max(mat.roughness, 0.88);
    if (barkRef.aoMap) {
      mat.aoMap = barkRef.aoMap;
      mat.aoMapIntensity = 0.90;
    }
    mat.envMap = MaterialLibrary.getGlobalEnvMap();
    mat.envMapIntensity = 0.18;
    mat.metalness = 0.0;
    mat.userData.allowEnvMap = true;
    matLib.registerExternalEnvMapMaterial(mat);
    mat.needsUpdate = true;
  }

  /**
   * Scales cylinder UVs metrically so 1K PBR bark grain ('Bark007') renders crisp and isotropic
   * without blurry vertical stretching or circumferential seam jumps.
   */
  public static applyCylindricalBarkUVs(
    geom: THREE.BufferGeometry,
    avgRadius: number,
    length: number
  ): void {
    const uv = geom.attributes.uv as THREE.BufferAttribute | undefined;
    if (!uv) return;
    const circumference = 2 * Math.PI * Math.max(0.06, avgRadius);
    const uScale = Math.max(1, Math.round(circumference / 0.90));
    const vScale = Math.max(0.45, length / 1.05);
    for (let i = 0; i < uv.count; i++) {
      uv.setXY(i, uv.getX(i) * uScale, uv.getY(i) * vScale);
    }
    uv.needsUpdate = true;
  }

  /**
   * Builds a continuous, anatomically connected 3D tree trunk + outward-arching branches:
   * - Single continuous multi-ring central trunk bole with flared root buttresses at Y = 0
   *   and upper central leader extending inside the canopy (zero horizontal ring seams).
   * - Every branch base pivot is anchored strictly at the trunk centerline (cx, startY, cz)
   *   with rBottom <= 0.80 * trunkRadiusAtFork, tilting upward/outward into the foliage crown
   *   so zero severed stumps or floating branch cylinders ever appear.
   */
  public static buildNaturalBranchingTrunk(spec: {
    trunkHeight: number;
    baseRadius: number;
    forkRadius: number;
    leaderHeight?: number;
    leanX?: number;
    leanZ?: number;
    radialSegments?: number;
    branches: Array<{
      startY: number;
      azimuthRad: number;
      tiltRad: number;
      length: number;
      rBottom: number;
      rTop: number;
      curve?: number;
    }>;
  }): THREE.BufferGeometry {
    const trunkH = Math.max(0.6, spec.trunkHeight);
    const totalH = Math.max(trunkH + 0.45, spec.leaderHeight ?? trunkH * 1.24);
    const radialSegs = Math.max(8, spec.radialSegments ?? 12);
    const heightSegs = 8;
    const leanX = spec.leanX ?? 0.06;
    const leanZ = spec.leanZ ?? 0.04;

    const sampleTrunkAxis = (yMeters: number): { cx: number; cz: number; radius: number } => {
      const tTotal = THREE.MathUtils.clamp(yMeters / totalH, 0, 1);
      const tFork = THREE.MathUtils.clamp(yMeters / trunkH, 0, 1);
      const flare = Math.pow(Math.max(0, 1.0 - yMeters / Math.max(0.35, trunkH * 0.24)), 2.2) * 0.30;
      let r: number;
      if (yMeters <= trunkH) {
        r = THREE.MathUtils.lerp(spec.baseRadius, spec.forkRadius, Math.pow(tFork, 0.78)) * (1.0 + flare);
      } else {
        const tUp = THREE.MathUtils.clamp((yMeters - trunkH) / Math.max(0.2, totalH - trunkH), 0, 1);
        r = THREE.MathUtils.lerp(spec.forkRadius, spec.forkRadius * 0.34, tUp);
      }
      const bend = Math.pow(tTotal, 1.35);
      return {
        cx: leanX * bend,
        cz: leanZ * bend,
        radius: Math.max(0.03, r),
      };
    };

    const bole = new THREE.CylinderGeometry(1, 1, totalH, radialSegs, heightSegs, false);
    bole.translate(0, totalH * 0.5, 0);
    const bolePos = bole.attributes.position as THREE.BufferAttribute;
    for (let i = 0; i < bolePos.count; i++) {
      const vx = bolePos.getX(i);
      const vy = bolePos.getY(i);
      const vz = bolePos.getZ(i);
      const { cx, cz, radius } = sampleTrunkAxis(vy);
      const rHoriz = Math.hypot(vx, vz);
      if (rHoriz > 1e-5) {
        const theta = Math.atan2(vz, vx);
        const rootFlute =
          vy < trunkH * 0.28
            ? 1.0 + 0.08 * Math.cos(theta * 4.0 + 0.5) * (1.0 - vy / (trunkH * 0.28))
            : 1.0;
        const barkWave = 1.0 + 0.025 * Math.sin(vy * 3.2 + theta * 3.0);
        const finalR = radius * rootFlute * barkWave;
        bolePos.setXYZ(i, cx + (vx / rHoriz) * finalR, vy, cz + (vz / rHoriz) * finalR);
      } else {
        bolePos.setXYZ(i, cx, vy, cz);
      }
    }
    bolePos.needsUpdate = true;
    this.applyCylindricalBarkUVs(bole, (spec.baseRadius + spec.forkRadius) * 0.55, totalH);
    bole.computeVertexNormals();

    const parts: THREE.BufferGeometry[] = [bole];

    for (let bi = 0; bi < spec.branches.length; bi++) {
      const br = spec.branches[bi];
      const forkY = THREE.MathUtils.clamp(br.startY, trunkH * 0.32, totalH * 0.94);
      const { cx, cz, radius: trunkR } = sampleTrunkAxis(forkY);
      const safeRBot = Math.min(br.rBottom, trunkR * 0.80);
      const safeRTop = Math.min(br.rTop, safeRBot * 0.78);
      const len = Math.max(0.35, br.length);

      const branchGeom = new THREE.CylinderGeometry(safeRTop, safeRBot, len, 10, 3, false);
      this.applyCylindricalBarkUVs(branchGeom, (safeRBot + safeRTop) * 0.5, len);
      // Anchor branch base strictly at local (0, 0, 0) BEFORE tilting outward
      branchGeom.translate(0, len * 0.5, 0);

      const bPos = branchGeom.attributes.position as THREE.BufferAttribute;
      const arch = br.curve ?? len * 0.075;
      for (let i = 0; i < bPos.count; i++) {
        const by = bPos.getY(i);
        const t = THREE.MathUtils.clamp(by / len, 0, 1);
        bPos.setZ(i, bPos.getZ(i) + Math.sin(t * Math.PI) * arch);
      }
      bPos.needsUpdate = true;

      branchGeom.rotateX(Math.abs(br.tiltRad));
      branchGeom.rotateY(br.azimuthRad);
      branchGeom.translate(cx, forkY, cz);
      branchGeom.computeVertexNormals();
      parts.push(branchGeom);
    }

    return this.safeMerge(parts);
  }

  /**
   * Builds an organic multi-lobe leafy foliage cluster combining:
   * 1. A shadowed inner botanical volume core (~0.58x lobe radius) so crowns stay dense from orbit.
   * 2. Layered crossed alpha-card botanical leaf-spray sprigs (12 angled cards per lobe, full [0,1] UV)
   *    paired with ProceduralTextureGen.getLeafClusterAlphaMask() (`alphaTest: 0.45`, DoubleSide)
   *    so 1:1 ground views reveal crisp sunlit leaves with airy sky gaps instead of solid plastic blobs.
   */
  public static buildOrganicCanopyCluster(
    lobes: Array<{ x: number; y: number; z: number; rx: number; ry: number; rz: number }>,
    seedOffset: number = 0
  ): THREE.BufferGeometry {
    const geoms: THREE.BufferGeometry[] = [];
    let minCrownY = Infinity;
    let maxCrownY = -Infinity;
    for (const l of lobes) {
      minCrownY = Math.min(minCrownY, l.y - l.ry);
      maxCrownY = Math.max(maxCrownY, l.y + l.ry);
    }
    const crownSpan = Math.max(0.5, maxCrownY - minCrownY);

    const rand = (n: number): number => {
      const s = Math.sin(n * 127.1 + 311.7 + seedOffset * 13.37) * 43758.5453123;
      return s - Math.floor(s);
    };

    for (let li = 0; li < lobes.length; li++) {
      const lobe = lobes[li];

      // 1. Softly sculpted shadowed inner crown core (maps inside opaque leaf-mask center [0.33..0.67] UV)
      const base = new THREE.IcosahedronGeometry(1, 2);
      const pos = base.attributes.position as THREE.BufferAttribute;
      const uv = base.attributes.uv as THREE.BufferAttribute | undefined;
      const colors = new Float32Array(pos.count * 3);
      for (let i = 0; i < pos.count; i++) {
        const vx = pos.getX(i);
        const vy = pos.getY(i);
        const vz = pos.getZ(i);
        const phase = seedOffset + li * 1.73;
        const bump =
          1.0 +
          0.11 * Math.sin(vx * 3.8 + vy * 3.1 + phase) * Math.cos(vz * 3.9 - vx * 2.4 + phase * 0.7);
        const px = vx * lobe.rx * 0.68 * bump + lobe.x;
        const py = vy * lobe.ry * 0.64 * (vy < 0 ? 0.85 : 1.02) * bump + lobe.y;
        const pz = vz * lobe.rz * 0.68 * bump + lobe.z;
        pos.setXYZ(i, px, py, pz);
        if (uv) {
          // Keep core UVs tightly within the opaque central region of the leaf alpha mask
          uv.setXY(i, 0.5 + (uv.getX(i) - 0.5) * 0.30, 0.5 + (uv.getY(i) - 0.5) * 0.30);
        }
        const localShade = THREE.MathUtils.clamp(vy * 0.5 + 0.5, 0, 1);
        const globalShade = THREE.MathUtils.clamp((py - minCrownY) / crownSpan, 0, 1);
        const aoLum = THREE.MathUtils.lerp(0.58, 0.88, localShade * 0.45 + globalShade * 0.55);
        colors[i * 3] = aoLum * 0.94;
        colors[i * 3 + 1] = aoLum;
        colors[i * 3 + 2] = aoLum * 0.90;
      }
      pos.needsUpdate = true;
      if (uv) uv.needsUpdate = true;
      base.setAttribute('color', new THREE.BufferAttribute(colors, 3));
      base.computeVertexNormals();
      geoms.push(base);

      // 2. Layered cupped (2x2 domed) botanical leaf-cluster tufts (zero stiff oversized flat square cards!)
      const sprigCount = 14;
      const goldenAngle = 2.399963229728653;
      const avgR = (lobe.rx + lobe.ry + lobe.rz) / 3.0;
      for (let si = 0; si < sprigCount; si++) {
        const sSeed = li * 37 + si * 11;
        const yNorm = 1.0 - (si / Math.max(1, sprigCount - 1)) * 1.68;
        const yClamped = THREE.MathUtils.clamp(yNorm + (rand(sSeed + 1) - 0.5) * 0.22, -0.78, 0.98);
        const radial = Math.sqrt(Math.max(0.04, 1.0 - yClamped * yClamped));
        const theta = si * goldenAngle + li * 0.9 + rand(sSeed + 2) * 0.45;
        const distFactor = 0.68 + rand(sSeed + 3) * 0.28;

        const sx = lobe.x + Math.cos(theta) * radial * lobe.rx * distFactor;
        const sy = lobe.y + yClamped * lobe.ry * distFactor;
        const sz = lobe.z + Math.sin(theta) * radial * lobe.rz * distFactor;

        // Compact organic tuft size (0.58..1.38m) curved gently outward so zero flat planes protrude
        const cardW = THREE.MathUtils.clamp(avgR * (0.68 + rand(sSeed + 4) * 0.30), 0.56, 1.38);
        const cardH = cardW * (0.88 + rand(sSeed + 5) * 0.22);

        const card = new THREE.PlaneGeometry(cardW, cardH, 2, 2);
        const rawPos = card.attributes.position as THREE.BufferAttribute;
        for (let vi = 0; vi < rawPos.count; vi++) {
          const lx = rawPos.getX(vi) / (cardW * 0.5);
          const ly = rawPos.getY(vi) / (cardH * 0.5);
          const r2 = lx * lx + ly * ly;
          // Cup corners gently backward so each leaf spray hugs the crown dome naturally
          rawPos.setZ(vi, -r2 * cardW * 0.14);
        }
        rawPos.needsUpdate = true;

        const tiltX = -yClamped * 0.62 + (rand(sSeed + 6) - 0.5) * 0.42;
        const yawY = Math.atan2(Math.cos(theta), Math.sin(theta)) + (rand(sSeed + 7) - 0.5) * 0.72;
        const rollZ = (rand(sSeed + 8) - 0.5) * 0.55;

        card.rotateX(tiltX);
        card.rotateZ(rollZ);
        card.rotateY(yawY);
        card.translate(sx, sy, sz);
        card.computeVertexNormals();

        const cPos = card.attributes.position as THREE.BufferAttribute;
        const cCol = new Float32Array(cPos.count * 3);
        const cNorm = card.attributes.normal as THREE.BufferAttribute;
        const outDirX = sx - lobe.x;
        const outDirY = sy - lobe.y + 0.42;
        const outDirZ = sz - lobe.z;
        const outLen = Math.hypot(outDirX, outDirY, outDirZ) || 1.0;

        for (let vi = 0; vi < cPos.count; vi++) {
          const py = cPos.getY(vi);
          const globalShade = THREE.MathUtils.clamp((py - minCrownY) / crownSpan, 0, 1);
          const jitter = (rand(sSeed + 19) - 0.5) * 0.10;
          const lum = THREE.MathUtils.clamp(
            THREE.MathUtils.lerp(0.72, 1.12, globalShade) + jitter,
            0.62,
            1.15
          );
          cCol[vi * 3] = lum * (0.95 + rand(sSeed + 23) * 0.06);
          cCol[vi * 3 + 1] = lum;
          cCol[vi * 3 + 2] = lum * (0.89 + rand(sSeed + 29) * 0.06);
          // Smooth spherical crown normal blending eliminates flat-card crease artifacts
          const nx = cNorm.getX(vi) * 0.18 + (outDirX / outLen) * 0.82;
          const ny = cNorm.getY(vi) * 0.18 + (outDirY / outLen) * 0.82;
          const nz = cNorm.getZ(vi) * 0.18 + (outDirZ / outLen) * 0.82;
          const nl = Math.hypot(nx, ny, nz) || 1.0;
          cNorm.setXYZ(vi, nx / nl, ny / nl, nz / nl);
        }
        cNorm.needsUpdate = true;
        card.setAttribute('color', new THREE.BufferAttribute(cCol, 3));
        geoms.push(card);
      }
    }
    return this.safeMerge(geoms);
  }

  /**
   * Aligns tree trunk/stem base strictly to local Y = 0.0 without ever calling geometry.center().
   * Computes trunk boundingBox.min.y and translates the trunk plus all canopy/flower geometries by -minY.
   */
  private static alignTreeGeometriesToGroundY0(
    trunkGeom: THREE.BufferGeometry,
    attachedGeoms: THREE.BufferGeometry[] = []
  ): void {
    trunkGeom.computeBoundingBox();
    const minY = trunkGeom.boundingBox ? trunkGeom.boundingBox.min.y : 0;
    if (Math.abs(minY) > 1e-4) {
      trunkGeom.translate(0, -minY, 0);
      trunkGeom.computeBoundingBox();
      for (const geom of attachedGeoms) {
        geom.translate(0, -minY, 0);
        geom.computeBoundingBox();
      }
    }
  }

  /**
   * Builds an aesthetic landscape item group based on its type
   */
  public static buildMesh(item: LandscapeItem, matLib: MaterialLibrary): THREE.Group {
    const group = new THREE.Group();
    group.name = `Aesthetic_${item.type}_${item.id}`;
    group.position.copy(item.position);
    if (item.rotationY) group.rotation.y = item.rotationY;
    group.userData = { landscapeId: item.id, type: item.type };

    switch (item.type) {
      case 'tree_tabebuya':
      case 'tree_tabebuia':
      case 'tree_tabebuya_pink':
        this.buildTabebuya(group, item, matLib, true);
        break;
      case 'tree_tabebuya_gold':
        this.buildTabebuya(group, item, matLib, false);
        break;
      case 'tree_flamboyan':
        this.buildFlamboyan(group, item, matLib);
        break;
      case 'tree_frangipani':
        this.buildFrangipani(group, item, matLib);
        break;
      case 'tree_banyan':
      case 'tree_banyan_kurung':
        this.buildBanyanKurung(group, item, matLib);
        break;
      case 'tree_rain':
        this.buildRainTree(group, item, matLib);
        break;
      case 'tree_palm':
        this.buildPalmTree(group, item, matLib);
        break;
      case 'tree_coconut_palm':
        this.buildCoconutPalmTree(group, item, matLib);
        break;
      case 'tree_highland_pine':
        this.buildHighlandPineTree(group, item, matLib, true);
        break;
      case 'tree_pine':
        this.buildHighlandPineTree(group, item, matLib, false);
        break;
      case 'bush_tropical':
        this.buildTropicalBush(group, item, matLib);
        break;
      case 'flora_bougainvillea_arch':
        this.buildBougainvilleaArch(group, item, matLib);
        break;
      case 'flora_yellow_bamboo':
      case 'tree_bamboo' as any:
      case 'bamboo' as any:
        this.buildYellowBamboo(group, item, matLib);
        break;
      case 'flora_lotus_water':
        this.buildLotusWater(group, item, matLib);
        break;
      case 'tree_asam_jawa':
        this.buildAsamJawa(group, item, matLib);
        break;

      case 'monument_tugu_jogja':
        this.buildTuguJogja(group, item, matLib);
        break;
      case 'sculpture_kinetic_steel':
        this.buildKineticSculpture(group, item, matLib);
        break;
      case 'sculpture_candi_stone':
        this.buildCandiStoneSculpture(group, item, matLib);
        break;
      case 'sculpture_wayang_corten':
        this.buildWayangGunungan(group, item, matLib);
        break;
      case 'fountain_reflecting_pool':
        this.buildReflectingFountain(group, item, matLib);
        break;
      case 'monument_clock_tower':
        this.buildClockTower(group, item, matLib);
        break;

      case 'street_malioboro_bollards':
        this.buildMalioboroBollards(group, item, matLib);
        break;
      case 'street_festoon_lights':
        this.buildFestoonLights(group, item, matLib);
        break;
      case 'street_timber_pergola':
        this.buildTimberPergola(group, item, matLib);
        break;
      case 'gate_candi_bentar':
        this.buildCandiBentarGate(group, item, matLib);
        break;
      case 'street_garden_lanterns':
        this.buildGardenLanterns(group, item, matLib);
        break;

      case 'plaza_mini_amphitheater':
        this.buildMiniAmphitheater(group, item, matLib);
        break;
      case 'waterfront_wood_deck':
        this.buildWaterfrontDeck(group, item, matLib);
        break;
      case 'bridge_green_pedestrian':
        this.buildGreenBridge(group, item, matLib);
        break;
      case 'pavilion_garden_gazebo':
        this.buildGardenGazebo(group, item, matLib);
        break;

      case 'hero_tugu_nusantara':
        this.buildHeroTuguNusantara(group, item, matLib);
        break;
      case 'hero_gapura_nusantara':
        this.buildHeroGapuraNusantara(group, item, matLib);
        break;
      case 'hero_kios_angkringan':
        this.buildHeroKiosAngkringan(group, item, matLib);
        break;
      case 'hero_ornate_street_lamp':
        this.buildHeroOrnateStreetLamp(group, item, matLib);
        break;
    }

    return group;
  }

  // =========================================================================
  // 1. POHON & FLORA ESTETIK
  // =========================================================================

  private static buildTabebuya(group: THREE.Group, item: LandscapeItem, matLib: MaterialLibrary, isPink: boolean): void {
    const rad = item.radius || 3.0;
    const s = rad / 3.0;

    const trunkGeom = this.buildNaturalBranchingTrunk({
      trunkHeight: 2.65 * s,
      baseRadius: 0.34 * s,
      forkRadius: 0.22 * s,
      leaderHeight: 4.15 * s,
      leanX: 0.08 * s,
      leanZ: -0.05 * s,
      branches: [
        { startY: 2.35 * s, azimuthRad: 0.35, tiltRad: 0.56, length: 1.95 * s, rBottom: 0.16 * s, rTop: 0.08 * s },
        { startY: 2.45 * s, azimuthRad: 2.35, tiltRad: 0.58, length: 1.85 * s, rBottom: 0.15 * s, rTop: 0.08 * s },
        { startY: 2.30 * s, azimuthRad: 4.35, tiltRad: 0.54, length: 1.90 * s, rBottom: 0.15 * s, rTop: 0.08 * s },
        { startY: 2.85 * s, azimuthRad: 1.35, tiltRad: 0.46, length: 1.45 * s, rBottom: 0.12 * s, rTop: 0.06 * s },
        { startY: 2.90 * s, azimuthRad: 5.30, tiltRad: 0.48, length: 1.40 * s, rBottom: 0.11 * s, rTop: 0.06 * s },
      ],
    });
    const trunkMat = matLib.getMaterial('bark', { color: 0x9c826c, roughness: 0.92 });

    // Distinct layered organic leafy bough clusters
    const canopyGeom = this.buildOrganicCanopyCluster([
      { x: 0, y: 4.35 * s, z: 0, rx: rad * 0.62, ry: rad * 0.46, rz: rad * 0.62 },
      { x: -rad * 0.54, y: 3.85 * s, z: rad * 0.32, rx: rad * 0.50, ry: rad * 0.38, rz: rad * 0.48 },
      { x: rad * 0.56, y: 3.92 * s, z: -rad * 0.28, rx: rad * 0.50, ry: rad * 0.38, rz: rad * 0.50 },
      { x: rad * 0.24, y: 3.78 * s, z: rad * 0.56, rx: rad * 0.46, ry: rad * 0.36, rz: rad * 0.46 },
      { x: -rad * 0.30, y: 4.05 * s, z: -rad * 0.52, rx: rad * 0.46, ry: rad * 0.36, rz: rad * 0.46 },
      { x: rad * 0.44, y: 4.48 * s, z: rad * 0.24, rx: rad * 0.44, ry: rad * 0.34, rz: rad * 0.42 },
      { x: -rad * 0.42, y: 4.40 * s, z: -rad * 0.16, rx: rad * 0.42, ry: rad * 0.34, rz: rad * 0.42 },
      { x: 0.04 * rad, y: 4.82 * s, z: -0.04 * rad, rx: rad * 0.48, ry: rad * 0.34, rz: rad * 0.46 },
      { x: -0.52 * rad, y: 3.72 * s, z: -0.32 * rad, rx: rad * 0.40, ry: rad * 0.32, rz: rad * 0.40 },
      { x: 0.50 * rad, y: 3.75 * s, z: 0.42 * rad, rx: rad * 0.42, ry: rad * 0.32, rz: rad * 0.42 },
    ], 1.1);
    this.alignTreeGeometriesToGroundY0(trunkGeom, [canopyGeom]);

    const trunkMesh = new THREE.Mesh(trunkGeom, trunkMat);
    trunkMesh.castShadow = true;
    trunkMesh.receiveShadow = true;
    group.add(trunkMesh);
    const canopyKey = isPink ? 'aesthetic_tabebuya_canopy_pink' : 'aesthetic_tabebuya_canopy_gold';
    const canopyMat = matLib.getPooledStandardMaterial(canopyKey, () => {
      const mat = new THREE.MeshStandardMaterial({
        color: isPink ? 0x9ec092 : 0xe4c686,
        vertexColors: true,
        roughness: 0.86,
        metalness: 0.0,
      });
      this.applyFoliagePbrMaps(mat, matLib);
      applyFoliageSubsurfaceShader(mat);
      return mat;
    });

    const canopyMesh = new THREE.Mesh(canopyGeom, canopyMat);
    canopyMesh.castShadow = true;
    canopyMesh.receiveShadow = true;
    group.add(canopyMesh);

    // Fallen petal carpet disc
    const petalGeom = new THREE.CylinderGeometry(rad * 0.88, rad * 0.92, 0.02, 16);
    petalGeom.translate(0, 0.01, 0);
    const petalKey = isPink ? 'aesthetic_tabebuya_petal_pink' : 'aesthetic_tabebuya_petal_gold';
    const petalMat = matLib.getPooledStandardMaterial(petalKey, () => new THREE.MeshStandardMaterial({
      color: isPink ? 0x3e6b4b : 0xede0b8,
      roughness: 0.88,
      metalness: 0.02,
      transparent: true,
      opacity: 0.65,
    }));
    const petalMesh = new THREE.Mesh(petalGeom, petalMat);
    petalMesh.name = 'PetalMesh';
    petalMesh.userData = { isDetail: true };
    petalMesh.castShadow = false;
    petalMesh.receiveShadow = true;
    group.add(petalMesh);
  }

  private static buildFlamboyan(group: THREE.Group, item: LandscapeItem, matLib: MaterialLibrary): void {
    const rad = item.radius || 3.8;
    const s = rad / 3.8;

    const trunkGeom = this.buildNaturalBranchingTrunk({
      trunkHeight: 2.35 * s,
      baseRadius: 0.44 * s,
      forkRadius: 0.28 * s,
      leaderHeight: 3.75 * s,
      leanX: 0.10 * s,
      leanZ: 0.06 * s,
      branches: [
        { startY: 2.05 * s, azimuthRad: 0.25, tiltRad: 0.78, length: 2.65 * s, rBottom: 0.21 * s, rTop: 0.09 * s },
        { startY: 2.15 * s, azimuthRad: 2.25, tiltRad: 0.76, length: 2.55 * s, rBottom: 0.20 * s, rTop: 0.09 * s },
        { startY: 2.10 * s, azimuthRad: 4.20, tiltRad: 0.74, length: 2.60 * s, rBottom: 0.20 * s, rTop: 0.09 * s },
        { startY: 2.55 * s, azimuthRad: 1.25, tiltRad: 0.62, length: 1.95 * s, rBottom: 0.15 * s, rTop: 0.07 * s },
        { startY: 2.60 * s, azimuthRad: 5.20, tiltRad: 0.64, length: 1.90 * s, rBottom: 0.15 * s, rTop: 0.07 * s },
      ],
    });
    const trunkMat = matLib.getMaterial('bark', { color: 0x947a64, roughness: 0.94 });

    // Wide horizontal feathery umbrella canopy clusters
    const canopyGeom = this.buildOrganicCanopyCluster([
      { x: 0, y: 3.90 * s, z: 0, rx: rad * 0.72, ry: rad * 0.36, rz: rad * 0.72 },
      { x: -rad * 0.66, y: 3.58 * s, z: rad * 0.34, rx: rad * 0.58, ry: rad * 0.28, rz: rad * 0.58 },
      { x: rad * 0.68, y: 3.62 * s, z: -rad * 0.28, rx: rad * 0.58, ry: rad * 0.28, rz: rad * 0.58 },
      { x: rad * 0.18, y: 3.50 * s, z: rad * 0.72, rx: rad * 0.54, ry: rad * 0.26, rz: rad * 0.54 },
      { x: -rad * 0.24, y: 3.68 * s, z: -rad * 0.68, rx: rad * 0.54, ry: rad * 0.26, rz: rad * 0.54 },
      { x: rad * 0.50, y: 3.98 * s, z: rad * 0.44, rx: rad * 0.48, ry: rad * 0.24, rz: rad * 0.48 },
      { x: -rad * 0.54, y: 3.92 * s, z: -rad * 0.38, rx: rad * 0.48, ry: rad * 0.24, rz: rad * 0.48 },
      { x: 0, y: 4.24 * s, z: 0, rx: rad * 0.52, ry: rad * 0.25, rz: rad * 0.52 },
    ], 2.4);
    this.alignTreeGeometriesToGroundY0(trunkGeom, [canopyGeom]);

    const trunkMesh = new THREE.Mesh(trunkGeom, trunkMat);
    trunkMesh.castShadow = true;
    trunkMesh.receiveShadow = true;
    group.add(trunkMesh);
    const canopyMat = matLib.getPooledStandardMaterial('aesthetic_flamboyan_canopy', () => {
      const mat = new THREE.MeshStandardMaterial({
        color: 0xeb7f68,
        vertexColors: true,
        roughness: 0.86,
        metalness: 0.0,
      });
      this.applyFoliagePbrMaps(mat, matLib);
      applyFoliageSubsurfaceShader(mat);
      return mat;
    });

    const canopyMesh = new THREE.Mesh(canopyGeom, canopyMat);
    canopyMesh.castShadow = true;
    canopyMesh.receiveShadow = true;
    group.add(canopyMesh);

    // Red petal scatter carpet
    const petalGeom = new THREE.CylinderGeometry(rad * 0.95, rad * 1.0, 0.02, 16);
    petalGeom.translate(0, 0.01, 0);
    const petalMat = matLib.getPooledStandardMaterial('aesthetic_flamboyan_petal', () => new THREE.MeshStandardMaterial({
      color: 0xfb923c,
      roughness: 0.85,
      metalness: 0.02,
      transparent: true,
      opacity: 0.75,
    }));
    const petalMesh = new THREE.Mesh(petalGeom, petalMat);
    petalMesh.name = 'PetalMesh';
    petalMesh.userData = { isDetail: true };
    petalMesh.castShadow = false;
    petalMesh.receiveShadow = true;
    group.add(petalMesh);
  }

  private static buildFrangipani(group: THREE.Group, item: LandscapeItem, matLib: MaterialLibrary): void {
    const rad = item.radius || 2.0;
    const s = rad / 2.0;

    // Connected sculptural frangipani limbs reaching cleanly into the 3 terminal leaf rosettes
    const trunkGeom = this.buildNaturalBranchingTrunk({
      trunkHeight: 1.55 * s,
      baseRadius: 0.22 * s,
      forkRadius: 0.15 * s,
      leaderHeight: 2.35 * s,
      leanX: 0.06 * s,
      leanZ: 0.04 * s,
      branches: [
        { startY: 1.32 * s, azimuthRad: 1.45, tiltRad: 0.62, length: 1.38 * s, rBottom: 0.12 * s, rTop: 0.07 * s },
        { startY: 1.28 * s, azimuthRad: 3.95, tiltRad: 0.60, length: 1.35 * s, rBottom: 0.11 * s, rTop: 0.07 * s },
        { startY: 1.38 * s, azimuthRad: 5.95, tiltRad: 0.56, length: 1.36 * s, rBottom: 0.11 * s, rTop: 0.07 * s },
      ],
    });
    const trunkMat = matLib.getMaterial('bark', { color: 0x9c8671, roughness: 0.90 });

    const leafGeom = this.buildOrganicCanopyCluster([
      { x: 0.78 * s, y: 2.48 * s, z: 0.10 * s, rx: 0.82 * s, ry: 0.52 * s, rz: 0.82 * s },
      { x: -0.68 * s, y: 2.40 * s, z: 0.48 * s, rx: 0.78 * s, ry: 0.50 * s, rz: 0.78 * s },
      { x: 0.08 * s, y: 2.56 * s, z: -0.68 * s, rx: 0.80 * s, ry: 0.50 * s, rz: 0.80 * s },
      { x: 0.0, y: 2.45 * s, z: 0.0, rx: 0.62 * s, ry: 0.42 * s, rz: 0.62 * s },
    ], 3.1);
    const leafMat = matLib.getPooledStandardMaterial('aesthetic_frangipani_leaf', () => {
      const mat = new THREE.MeshStandardMaterial({
        color: 0x7ea676,
        vertexColors: true,
        roughness: 0.84,
        metalness: 0.0,
      });
      this.applyFoliagePbrMaps(mat, matLib);
      applyWindShader(mat);
      return mat;
    });

    // Blossoms: 12 white-yellow flower dots
    const flowerGeoms: THREE.BufferGeometry[] = [];
    const positions = [
      [0.8 * s, 2.8 * s, 0.1 * s],
      [0.9 * s, 2.6 * s, 0.3 * s],
      [0.65 * s, 2.7 * s, -0.1 * s],
      [-0.7 * s, 2.7 * s, 0.5 * s],
      [-0.85 * s, 2.5 * s, 0.3 * s],
      [-0.5 * s, 2.6 * s, 0.7 * s],
      [0.1 * s, 2.9 * s, -0.7 * s],
      [0.3 * s, 2.8 * s, -0.6 * s],
      [-0.1 * s, 2.85 * s, -0.8 * s],
    ];

    for (const [fx, fy, fz] of positions) {
      const f = new THREE.CylinderGeometry(0.12 * s, 0.04 * s, 0.06 * s, 5);
      f.translate(fx, fy, fz);
      flowerGeoms.push(f);
    }

    const flowerGeom = this.safeMerge(flowerGeoms);
    this.alignTreeGeometriesToGroundY0(trunkGeom, [leafGeom, flowerGeom]);

    const trunkMesh = new THREE.Mesh(trunkGeom, trunkMat);
    trunkMesh.castShadow = true;
    trunkMesh.receiveShadow = true;
    group.add(trunkMesh);

    const leafMesh = new THREE.Mesh(leafGeom, leafMat);
    leafMesh.castShadow = true;
    leafMesh.receiveShadow = true;
    group.add(leafMesh);

    const flowerMat = matLib.getPooledStandardMaterial('aesthetic_frangipani_flower', () => new THREE.MeshStandardMaterial({
      color: 0xfffbeb,
      emissive: 0xfef08a,
      emissiveIntensity: 0.35,
      roughness: 0.5,
      metalness: 0.05,
    }));
    const flowerMesh = new THREE.Mesh(flowerGeom, flowerMat);
    flowerMesh.castShadow = false;
    group.add(flowerMesh);
  }

  private static buildBanyanKurung(group: THREE.Group, item: LandscapeItem, matLib: MaterialLibrary): void {
    const rad = item.radius || 6.5;
    const s = rad / 6.5;

    // Massive central banyan trunk with connected spreading limbs
    const coreTrunk = this.buildNaturalBranchingTrunk({
      trunkHeight: 3.9 * s,
      baseRadius: 0.88 * s,
      forkRadius: 0.58 * s,
      leaderHeight: 5.5 * s,
      leanX: 0.08 * s,
      leanZ: -0.06 * s,
      radialSegments: 14,
      branches: [
        { startY: 3.25 * s, azimuthRad: 0.4, tiltRad: 0.72, length: 3.3 * s, rBottom: 0.36 * s, rTop: 0.16 * s },
        { startY: 3.35 * s, azimuthRad: 1.95, tiltRad: 0.70, length: 3.2 * s, rBottom: 0.34 * s, rTop: 0.15 * s },
        { startY: 3.30 * s, azimuthRad: 3.55, tiltRad: 0.72, length: 3.3 * s, rBottom: 0.35 * s, rTop: 0.15 * s },
        { startY: 3.40 * s, azimuthRad: 5.10, tiltRad: 0.68, length: 3.1 * s, rBottom: 0.33 * s, rTop: 0.15 * s },
      ],
    });

    // 8 Hanging aerial root columns reaching cleanly from ground into the lower banyan crown
    const rootGeoms: THREE.BufferGeometry[] = [coreTrunk];
    const rootAngles = [0.3, 1.1, 1.9, 2.7, 3.5, 4.3, 5.1, 5.9];
    for (const a of rootAngles) {
      const rx = Math.cos(a) * (1.55 * s);
      const rz = Math.sin(a) * (1.55 * s);
      const rootLen = 4.65 * s;
      const root = new THREE.CylinderGeometry(0.08 * s, 0.13 * s, rootLen, 8);
      this.applyCylindricalBarkUVs(root, 0.105 * s, rootLen);
      root.translate(rx, rootLen * 0.5, rz);
      rootGeoms.push(root);
    }

    const trunkGeom = this.safeMerge(rootGeoms);
    const trunkMat = matLib.getMaterial('bark', { color: 0x8a705c, roughness: 0.95 });

    // Giant sprawling organic multi-dome canopy
    const canopyGeom = this.buildOrganicCanopyCluster([
      { x: 0, y: 5.55 * s, z: 0, rx: rad * 0.74, ry: rad * 0.46, rz: rad * 0.74 },
      { x: -rad * 0.60, y: 5.0 * s, z: rad * 0.35, rx: rad * 0.58, ry: rad * 0.38, rz: rad * 0.58 },
      { x: rad * 0.62, y: 5.1 * s, z: -rad * 0.32, rx: rad * 0.58, ry: rad * 0.38, rz: rad * 0.58 },
      { x: rad * 0.20, y: 4.8 * s, z: rad * 0.65, rx: rad * 0.54, ry: rad * 0.36, rz: rad * 0.54 },
      { x: -rad * 0.25, y: 5.2 * s, z: -rad * 0.60, rx: rad * 0.54, ry: rad * 0.36, rz: rad * 0.54 },
      { x: -rad * 0.48, y: 5.6 * s, z: -rad * 0.42, rx: rad * 0.48, ry: rad * 0.34, rz: rad * 0.48 },
      { x: rad * 0.52, y: 5.45 * s, z: rad * 0.42, rx: rad * 0.50, ry: rad * 0.34, rz: rad * 0.50 },
      { x: 0, y: 6.1 * s, z: 0, rx: rad * 0.54, ry: rad * 0.34, rz: rad * 0.54 },
    ], 3.7);

    // Pagar Kurung: Circular / 16-sided white brick perimeter enclosure wall
    const fenceRadius = 3.8 * s;
    const fenceHeight = 0.85 * s;
    const wallGeom = new THREE.CylinderGeometry(fenceRadius, fenceRadius, fenceHeight, 16, 1, true);
    wallGeom.translate(0, fenceHeight / 2, 0);
    const copingGeom = new THREE.TorusGeometry(fenceRadius, 0.12 * s, 8, 16);
    copingGeom.rotateX(Math.PI / 2);
    copingGeom.translate(0, fenceHeight, 0);

    const fenceGeom = this.safeMerge([wallGeom, copingGeom]);
    this.alignTreeGeometriesToGroundY0(trunkGeom, [canopyGeom, fenceGeom]);

    const trunkMesh = new THREE.Mesh(trunkGeom, trunkMat);
    trunkMesh.castShadow = true;
    trunkMesh.receiveShadow = true;
    group.add(trunkMesh);

    const canopyMat = matLib.getPooledStandardMaterial('aesthetic_banyan_canopy', () => {
      const mat = new THREE.MeshStandardMaterial({
        color: 0x7c9c78,
        vertexColors: true,
        roughness: 0.86,
        metalness: 0.0,
      });
      this.applyFoliagePbrMaps(mat, matLib);
      applyFoliageSubsurfaceShader(mat);
      return mat;
    });

    const canopyMesh = new THREE.Mesh(canopyGeom, canopyMat);
    canopyMesh.castShadow = true;
    canopyMesh.receiveShadow = true;
    group.add(canopyMesh);

    const fenceMat = matLib.getMaterial('plaster', { color: 0xf8fafc, roughness: 0.85 });
    const fenceMesh = new THREE.Mesh(fenceGeom, fenceMat);
    fenceMesh.castShadow = true;
    fenceMesh.receiveShadow = true;
    group.add(fenceMesh);
  }

  private static buildBougainvilleaArch(group: THREE.Group, item: LandscapeItem, matLib: MaterialLibrary): void {
    const w = item.width || 3.0;
    const l = item.length || 1.8;
    const h = 3.2;

    // Timber/steel trellis arch posts
    const p1 = new THREE.BoxGeometry(0.16, h, 0.16);
    p1.translate(-w / 2, h / 2, -l / 2);
    const p2 = new THREE.BoxGeometry(0.16, h, 0.16);
    p2.translate(w / 2, h / 2, -l / 2);
    const p3 = new THREE.BoxGeometry(0.16, h, 0.16);
    p3.translate(-w / 2, h / 2, l / 2);
    const p4 = new THREE.BoxGeometry(0.16, h, 0.16);
    p4.translate(w / 2, h / 2, l / 2);

    // Longitudinal & cross trellis rafters
    const b1 = new THREE.BoxGeometry(0.14, 0.14, l + 0.4);
    b1.translate(-w / 2, h, 0);
    const b2 = new THREE.BoxGeometry(0.14, 0.14, l + 0.4);
    b2.translate(w / 2, h, 0);

    const rafterGeoms: THREE.BufferGeometry[] = [p1, p2, p3, p4, b1, b2];
    const rCount = 6;
    for (let i = 0; i < rCount; i++) {
      const rz = -l / 2 + (i / (rCount - 1)) * l;
      const rf = new THREE.BoxGeometry(w + 0.4, 0.08, 0.1);
      rf.translate(0, h + 0.08, rz);
      rafterGeoms.push(rf);
    }

    const archFrameGeom = this.safeMerge(rafterGeoms);
    const frameMat = matLib.getMaterial('wood', { color: 0x5c3d28, roughness: 0.88 });
    const frameMesh = new THREE.Mesh(archFrameGeom, frameMat);
    frameMesh.castShadow = true;
    frameMesh.receiveShadow = true;
    group.add(frameMesh);

    // Dense green climbing foliage massing along upper pergola rafters & top post corners (zero floating mid-air clumps)
    const foliageGeoms: THREE.BufferGeometry[] = [];
    const canopyPad1 = new THREE.DodecahedronGeometry(0.62, 1);
    canopyPad1.scale(1.85, 0.36, 1.30);
    canopyPad1.translate(-0.12, h + 0.24, -0.08);
    foliageGeoms.push(canopyPad1);

    const canopyPad2 = new THREE.DodecahedronGeometry(0.52, 1);
    canopyPad2.scale(1.55, 0.34, 1.20);
    canopyPad2.translate(0.24, h + 0.26, 0.22);
    foliageGeoms.push(canopyPad2);

    // Compact climbing foliage tufts hugging upper post joints & pergola corners directly
    for (const [px, py, pz, r] of [
      [-w / 2 + 0.08, h * 0.84, -l / 2 + 0.08, 0.17],
      [-w / 2 + 0.08, h * 0.94, l / 2 - 0.08, 0.18],
      [w / 2 - 0.08, h * 0.84, l / 2 - 0.08, 0.17],
      [w / 2 - 0.08, h * 0.94, -l / 2 + 0.08, 0.18],
    ] as const) {
      const sleeve = new THREE.DodecahedronGeometry(r, 1);
      sleeve.scale(0.90, 1.45, 0.90);
      sleeve.translate(px, py, pz);
      foliageGeoms.push(sleeve);
    }

    const foliageGeom = this.safeMerge(foliageGeoms);
    this.ensureFoliageVertexGradient(foliageGeom, 0x769a68, 0xb8d89c);
    const foliageMat = matLib.getPooledStandardMaterial('aesthetic_bougainvillea_foliage', () => {
      const mat = new THREE.MeshStandardMaterial({
        color: 0xffffff,
        vertexColors: true,
        roughness: 0.84,
        metalness: 0.0,
      });
      this.applyFoliagePbrMaps(mat, matLib, 0.65, false);
      applyFoliageSubsurfaceShader(mat);
      applyWindShader(mat);
      return mat;
    });
    const foliageMesh = new THREE.Mesh(foliageGeom, foliageMat);
    foliageMesh.castShadow = true;
    foliageMesh.receiveShadow = true;
    group.add(foliageMesh);

    // Fine scattered bougainvillea magenta flower bract clusters (0.14m - 0.22m radius, never giant spheres)
    const blossomGeoms: THREE.BufferGeometry[] = [];
    const blossomCoords: Array<[number, number, number, number, number]> = [
      // Overhead canopy blooms
      [-0.95, h + 0.36, -0.55, 0.19, 0.3],
      [-0.45, h + 0.44, -0.20, 0.21, 0.8],
      [0.10, h + 0.46, 0.05, 0.22, 1.4],
      [0.65, h + 0.40, 0.38, 0.18, 2.0],
      [0.98, h + 0.32, -0.35, 0.17, 2.5],
      [-0.70, h + 0.22, 0.45, 0.16, 0.5],
      [0.35, h + 0.35, -0.62, 0.18, 1.1],
      [-0.15, h + 0.28, 0.60, 0.17, 1.9],
      [0.82, h + 0.24, 0.62, 0.15, 2.8],
      // Left post cascading blooms
      [-w / 2 + 0.18, h * 0.90, -l / 2 + 0.22, 0.18, 0.4],
      [-w / 2 + 0.22, h * 0.72, -l / 2 + 0.18, 0.16, 1.2],
      [-w / 2 + 0.14, h * 0.54, -l / 2 + 0.25, 0.15, 2.1],
      [-w / 2 + 0.20, h * 0.88, l / 2 - 0.20, 0.16, 0.9],
      // Right post cascading blooms
      [w / 2 - 0.18, h * 0.88, l / 2 - 0.22, 0.18, 1.5],
      [w / 2 - 0.20, h * 0.68, l / 2 - 0.16, 0.16, 2.3],
      [w / 2 - 0.15, h * 0.50, l / 2 - 0.22, 0.14, 0.7],
      [w / 2 - 0.18, h * 0.86, -l / 2 + 0.22, 0.16, 1.7],
    ];
    for (const [bx, by, bz, br, rot] of blossomCoords) {
      const b = new THREE.IcosahedronGeometry(br, 0);
      b.scale(1.15, 0.78, 1.05);
      b.rotateY(rot);
      b.translate(bx, by, bz);
      blossomGeoms.push(b);
    }

    const vineGeom = this.safeMerge(blossomGeoms);
    this.alignTreeGeometriesToGroundY0(archFrameGeom, [foliageGeom, vineGeom]);

    const vineMat = matLib.getPooledStandardMaterial('aesthetic_bougainvillea_vine', () => {
      const mat = new THREE.MeshStandardMaterial({
        color: 0xc0396b, // Matte natural bougainvillea rose-crimson bracts (non-neon)
        roughness: 0.82,
        metalness: 0.02,
      });
      applyWindShader(mat);
      return mat;
    });

    const vineMesh = new THREE.Mesh(vineGeom, vineMat);
    vineMesh.castShadow = true;
    vineMesh.receiveShadow = true;
    group.add(vineMesh);
  }

  private static buildYellowBamboo(group: THREE.Group, _item: LandscapeItem, matLib: MaterialLibrary): void {
    // Architectural Candi stone planter box
    const boxW = 1.68;
    const boxL = 0.96;
    const boxH = 0.44;
    const boxGeom = new THREE.BoxGeometry(boxW, boxH, boxL);
    boxGeom.translate(0, boxH / 2, 0);

    const planterMat = matLib.getMaterial('stone_candi');
    const planterMesh = new THREE.Mesh(boxGeom, planterMat);
    planterMesh.castShadow = true;
    planterMesh.receiveShadow = true;
    group.add(planterMesh);

    // Rich dark soil bed
    const soilGeom = new THREE.PlaneGeometry(boxW - 0.16, boxL - 0.16);
    soilGeom.rotateX(-Math.PI / 2);
    soilGeom.translate(0, boxH + 0.01, 0);
    const soilMat = matLib.getMaterial('soil');
    const soilMesh = new THREE.Mesh(soilGeom, soilMat);
    group.add(soilMesh);

    // 15 organically curved, jointed golden-olive bamboo culms + drooping natural green leaf sprays
    const culmGeoms: THREE.BufferGeometry[] = [];
    const nodeGeoms: THREE.BufferGeometry[] = [];
    const leafGeoms: THREE.BufferGeometry[] = [];

    const culmConfigs: Array<[number, number, number, number, number]> = [
      // [x, z, height, leanDirAngleRad, bendAmountM]
      [-0.58, -0.24, 3.65, 2.55, 0.34],
      [-0.36, -0.22, 3.95, 2.10, 0.28],
      [-0.12, -0.26, 4.15, 1.72, 0.22],
      [0.14, -0.22, 3.85, 1.25, 0.26],
      [0.38, -0.24, 3.70, 0.85, 0.32],
      [0.58, -0.22, 3.45, 0.45, 0.38],
      [-0.48, 0.02, 3.80, 3.05, 0.30],
      [-0.24, 0.00, 4.25, 2.70, 0.18],
      [0.02, -0.02, 4.35, 1.05, 0.16],
      [0.26, 0.02, 4.05, 0.18, 0.22],
      [0.50, 0.00, 3.60, -0.22, 0.34],
      [-0.52, 0.24, 3.50, -2.45, 0.36],
      [-0.22, 0.22, 3.90, -1.95, 0.26],
      [0.16, 0.24, 3.85, -1.20, 0.28],
      [0.48, 0.22, 3.55, -0.68, 0.35],
    ];

    const cLeafDark = new THREE.Color(0x4e7a44);
    const cLeafFresh = new THREE.Color(0x6b9a58);
    const cLeafTip = new THREE.Color(0x82b369);
    const cTmp = new THREE.Color();

    const addDroopingBambooCluster = (
      ax: number,
      ay: number,
      az: number,
      outAngle: number,
      scale: number,
      heightRatio: number
    ) => {
      // 3 angled drooping botanical lanceolate leaf-spray cards per node cluster
      for (let k = 0; k < 3; k++) {
        const yaw = outAngle + (k - 1) * 1.15;
        const cardW = (0.72 + (k % 2) * 0.14) * scale;
        const cardH = (0.68 + ((k + 1) % 2) * 0.12) * scale;
        const card = new THREE.PlaneGeometry(cardW, cardH, 2, 2);
        const pAttr = card.attributes.position as THREE.BufferAttribute;
        for (let vi = 0; vi < pAttr.count; vi++) {
          const lx = pAttr.getX(vi) / (cardW * 0.5);
          const ly = pAttr.getY(vi) / (cardH * 0.5);
          // Graceful downward droop at outer tips
          const droop = -(lx * lx * 0.08 + Math.max(0, -ly) * 0.11) * scale;
          pAttr.setZ(vi, droop);
        }
        pAttr.needsUpdate = true;

        card.rotateX(0.32 + (k % 3) * 0.16);
        card.rotateY(yaw);
        card.translate(
          ax + Math.cos(yaw) * 0.18 * scale,
          ay - 0.04 * k,
          az + Math.sin(yaw) * 0.18 * scale
        );
        card.computeVertexNormals();

        // Rich natural green vertex gradient (#4E7A44 inner -> #6B9A58 mid -> #82B369 sunlit top)
        const cArr = new Float32Array(pAttr.count * 3);
        const nAttr = card.attributes.normal as THREE.BufferAttribute;
        for (let vi = 0; vi < pAttr.count; vi++) {
          const t = THREE.MathUtils.clamp(heightRatio * 0.65 + (vi % 3) * 0.16, 0, 1);
          if (t < 0.6) {
            cTmp.lerpColors(cLeafDark, cLeafFresh, t / 0.6);
          } else {
            cTmp.lerpColors(cLeafFresh, cLeafTip, (t - 0.6) / 0.4);
          }
          cArr[vi * 3] = cTmp.r;
          cArr[vi * 3 + 1] = cTmp.g;
          cArr[vi * 3 + 2] = cTmp.b;
          // Soft upward-blended foliage normals so leaves catch bright sunlit green from every angle
          const nx = nAttr.getX(vi) * 0.35 + Math.cos(yaw) * 0.25;
          const ny = Math.abs(nAttr.getY(vi)) * 0.35 + 0.85;
          const nz = nAttr.getZ(vi) * 0.35 + Math.sin(yaw) * 0.25;
          const nl = Math.hypot(nx, ny, nz) || 1;
          nAttr.setXYZ(vi, nx / nl, ny / nl, nz / nl);
        }
        nAttr.needsUpdate = true;
        card.setAttribute('color', new THREE.BufferAttribute(cArr, 3));
        leafGeoms.push(card);
      }
    };

    for (let i = 0; i < culmConfigs.length; i++) {
      const [cx, cz, h, leanDir, bend] = culmConfigs[i];
      const segs = 6;
      const dirX = Math.cos(leanDir);
      const dirZ = Math.sin(leanDir);

      let prevX = cx;
      let prevY = boxH;
      let prevZ = cz;

      for (let s = 1; s <= segs; s++) {
        const t0 = (s - 1) / segs;
        const t1 = s / segs;
        const nextX = cx + dirX * bend * Math.pow(t1, 1.85);
        const nextY = boxH + h * t1;
        const nextZ = cz + dirZ * bend * Math.pow(t1, 1.85);

        const p0 = new THREE.Vector3(prevX, prevY, prevZ);
        const p1 = new THREE.Vector3(nextX, nextY, nextZ);
        const delta = new THREE.Vector3().subVectors(p1, p0);
        const segLen = delta.length();
        const mid = new THREE.Vector3().addVectors(p0, p1).multiplyScalar(0.5);

        const rBot = THREE.MathUtils.lerp(0.036, 0.017, t0);
        const rTop = THREE.MathUtils.lerp(0.036, 0.017, t1);
        const seg = new THREE.CylinderGeometry(rTop, rBot, segLen + 0.012, 8);
        const q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), delta.clone().normalize());
        seg.applyQuaternion(q);
        seg.translate(mid.x, mid.y, mid.z);
        culmGeoms.push(seg);

        // Organic segmented culm node ring
        if (s < segs) {
          const ring = new THREE.TorusGeometry(rTop * 1.12, 0.0075, 5, 10);
          ring.rotateX(Math.PI / 2);
          ring.applyQuaternion(q);
          ring.translate(nextX, nextY, nextZ);
          nodeGeoms.push(ring);
        }

        // Layered drooping leaf tufts from mid-stalk (55%) up to arching crown tip (100%)
        if (s >= 4) {
          addDroopingBambooCluster(
            nextX,
            nextY,
            nextZ,
            leanDir + s * 1.35 + i * 0.45,
            s === segs ? 1.12 : 0.86,
            t1
          );
        }

        prevX = nextX;
        prevY = nextY;
        prevZ = nextZ;
      }
    }

    const mergedCulms = this.safeMerge(culmGeoms);
    const mergedNodes = this.safeMerge(nodeGeoms);
    const mergedLeaves = this.safeMerge(leafGeoms);
    const uplightGeom = new THREE.CylinderGeometry(0.08, 0.08, 0.05, 8);
    uplightGeom.translate(0, boxH + 0.02, 0);
    this.alignTreeGeometriesToGroundY0(boxGeom, [soilGeom, mergedCulms, mergedNodes, mergedLeaves, uplightGeom]);

    // Natural golden-olive bamboo cane material (matte organic sheen, not plastic yellow)
    const bambooMat = matLib.getPooledStandardMaterial('aesthetic_yellow_bamboo_culm', () => new THREE.MeshStandardMaterial({
      color: 0xc2b052,
      roughness: 0.62,
      metalness: 0.02,
    }));
    const culmMesh = new THREE.Mesh(mergedCulms, bambooMat);
    culmMesh.name = 'BambooCulms';
    culmMesh.castShadow = true;
    culmMesh.receiveShadow = true;
    group.add(culmMesh);

    const nodeMat = matLib.getPooledStandardMaterial('aesthetic_yellow_bamboo_node', () => new THREE.MeshStandardMaterial({
      color: 0x6f6834,
      roughness: 0.78,
      metalness: 0.0,
    }));
    const nodeMesh = new THREE.Mesh(mergedNodes, nodeMat);
    nodeMesh.name = 'BambooNodes';
    nodeMesh.castShadow = false;
    group.add(nodeMesh);

    // Fresh natural bamboo green foliage (#4E7A44 -> #6B9A58 via vertexColors, zero dark albedo multiply!)
    const leafMat = matLib.getPooledStandardMaterial('aesthetic_yellow_bamboo_leaf', () => {
      const mat = new THREE.MeshStandardMaterial({
        color: 0xffffff,
        vertexColors: true,
        roughness: 0.88,
        metalness: 0.0,
      });
      this.applyFoliagePbrMaps(mat, matLib, 0.52, false);
      mat.alphaMap = ProceduralTextureGen.getBambooLeafAlphaMask(512);
      mat.alphaTest = 0.45;
      mat.needsUpdate = true;
      applyFoliageSubsurfaceShader(mat);
      applyWindShader(mat);
      return mat;
    });
    const leafMesh = new THREE.Mesh(mergedLeaves, leafMat);
    leafMesh.name = 'BambooLeaves';
    leafMesh.castShadow = true;
    leafMesh.receiveShadow = true;
    group.add(leafMesh);

    // Integrated bottom uplight in planter box (glows at night)
    const uplightMat = matLib.getPooledStandardMaterial('aesthetic_nightglow_uplight_ffb347', () => {
      const mat = new THREE.MeshStandardMaterial({
        color: 0xffedd5,
        emissive: 0x000000,
        emissiveIntensity: 0,
        roughness: 0.2,
        metalness: 0.8,
      });
      mat.userData = { isNightGlow: true, nightColor: 0xffb347, isSharedMaterial: true };
      return mat;
    });

    const uplightMesh = new THREE.Mesh(uplightGeom, uplightMat);
    uplightMesh.userData = { isNightGlow: true, nightColor: 0xffb347 };
    uplightMesh.castShadow = false;
    group.add(uplightMesh);
  }

  private static buildLotusWater(group: THREE.Group, item: LandscapeItem, matLib: MaterialLibrary): void {
    const rad = item.radius || 2.4;

    // Water surface disc
    const waterGeom = new THREE.CylinderGeometry(rad, rad, 0.08, 24);
    waterGeom.translate(0, 0.04, 0);
    const waterMat = matLib.getMaterial('water');
    const waterMesh = new THREE.Mesh(waterGeom, waterMat);
    group.add(waterMesh);

    // 10 Floating round lotus lily pads
    const padGeoms: THREE.BufferGeometry[] = [];
    const padCoords = [
      [0.6, 0.4, 0.45],
      [-0.8, -0.5, 0.50],
      [1.1, -0.7, 0.40],
      [-1.2, 0.6, 0.48],
      [0.2, -1.2, 0.42],
      [-0.3, 1.1, 0.46],
      [1.3, 0.5, 0.38],
      [-0.4, -1.3, 0.42],
      [0.9, 1.2, 0.36],
      [-1.3, -0.8, 0.44],
    ];

    for (const [px, pz, pr] of padCoords) {
      const pad = new THREE.CylinderGeometry(pr, pr, 0.015, 12, 1, false, 0.2, Math.PI * 1.85); // V-notch
      pad.translate(px, 0.085, pz);
      padGeoms.push(pad);
    }

    const mergedPads = this.safeMerge(padGeoms);
    const padMat = matLib.getPooledStandardMaterial('aesthetic_lotus_pad', () => new THREE.MeshStandardMaterial({
      color: 0x15803d,
      roughness: 0.65,
      metalness: 0.02,
    }));
    const padMesh = new THREE.Mesh(mergedPads, padMat);
    padMesh.castShadow = false;
    group.add(padMesh);

    // 5 Blossoming pink/white lotus flowers
    const blossomGeoms: THREE.BufferGeometry[] = [];
    const flowerCoords = [
      [0.55, 0.4],
      [-0.75, -0.45],
      [1.05, -0.65],
      [-0.25, 1.05],
      [0.15, -1.15],
    ];

    for (const [bx, bz] of flowerCoords) {
      const petal = new THREE.ConeGeometry(0.16, 0.18, 6);
      petal.rotateX(Math.PI);
      petal.translate(bx, 0.16, bz);
      blossomGeoms.push(petal);
    }

    const mergedFlowers = this.safeMerge(blossomGeoms);
    const flowerMat = matLib.getPooledStandardMaterial('aesthetic_lotus_flower', () => new THREE.MeshStandardMaterial({
      color: 0xfce7f3, // Soft pink petals
      emissive: 0xf472b6,
      emissiveIntensity: 0.25,
      roughness: 0.5,
      metalness: 0.02,
    }));
    const flowerMesh = new THREE.Mesh(mergedFlowers, flowerMat);
    flowerMesh.castShadow = false;
    group.add(flowerMesh);
  }

  private static buildAsamJawa(group: THREE.Group, item: LandscapeItem, matLib: MaterialLibrary): void {
    const rad = item.radius || 3.4;
    const s = rad / 3.4;

    // Tall mature heritage tamarind trunk with smoothly forked limbs reaching deep into canopy
    const trunkGeom = this.buildNaturalBranchingTrunk({
      trunkHeight: 3.05 * s,
      baseRadius: 0.38 * s,
      forkRadius: 0.25 * s,
      leaderHeight: 4.65 * s,
      leanX: 0.07 * s,
      leanZ: 0.05 * s,
      branches: [
        { startY: 2.75 * s, azimuthRad: 0.50, tiltRad: 0.58, length: 2.20 * s, rBottom: 0.18 * s, rTop: 0.09 * s },
        { startY: 2.85 * s, azimuthRad: 2.55, tiltRad: 0.56, length: 2.10 * s, rBottom: 0.17 * s, rTop: 0.08 * s },
        { startY: 2.70 * s, azimuthRad: 4.55, tiltRad: 0.60, length: 2.15 * s, rBottom: 0.17 * s, rTop: 0.08 * s },
        { startY: 3.25 * s, azimuthRad: 1.55, tiltRad: 0.46, length: 1.65 * s, rBottom: 0.13 * s, rTop: 0.07 * s },
      ],
    });
    const trunkMat = matLib.getMaterial('bark', { color: 0x8e745e, roughness: 0.94 });

    // Layered multi-cushion tamarind umbrella crown
    const canopyGeom = this.buildOrganicCanopyCluster([
      { x: 0, y: 4.72 * s, z: 0, rx: rad * 0.66, ry: rad * 0.42, rz: rad * 0.66 },
      { x: -rad * 0.56, y: 4.30 * s, z: rad * 0.34, rx: rad * 0.54, ry: rad * 0.36, rz: rad * 0.54 },
      { x: rad * 0.56, y: 4.38 * s, z: -rad * 0.30, rx: rad * 0.54, ry: rad * 0.36, rz: rad * 0.54 },
      { x: rad * 0.30, y: 4.24 * s, z: rad * 0.54, rx: rad * 0.48, ry: rad * 0.34, rz: rad * 0.48 },
      { x: -rad * 0.36, y: 4.42 * s, z: -rad * 0.50, rx: rad * 0.48, ry: rad * 0.34, rz: rad * 0.48 },
      { x: 0.38 * rad, y: 4.86 * s, z: 0.28 * rad, rx: rad * 0.44, ry: rad * 0.32, rz: rad * 0.44 },
      { x: -0.36 * rad, y: 4.82 * s, z: -0.22 * rad, rx: rad * 0.44, ry: rad * 0.32, rz: rad * 0.44 },
      { x: 0.04 * rad, y: 5.18 * s, z: -0.04 * rad, rx: rad * 0.48, ry: rad * 0.32, rz: rad * 0.48 },
    ], 5.1);
    this.alignTreeGeometriesToGroundY0(trunkGeom, [canopyGeom]);

    const trunkMesh = new THREE.Mesh(trunkGeom, trunkMat);
    trunkMesh.castShadow = true;
    trunkMesh.receiveShadow = true;
    group.add(trunkMesh);

    const canopyMat = matLib.getPooledStandardMaterial('aesthetic_asam_jawa_canopy', () => {
      const mat = new THREE.MeshStandardMaterial({
        color: 0x8fad68,
        vertexColors: true,
        roughness: 0.86,
        metalness: 0.0,
      });
      this.applyFoliagePbrMaps(mat, matLib);
      applyFoliageSubsurfaceShader(mat);
      return mat;
    });

    const canopyMesh = new THREE.Mesh(canopyGeom, canopyMat);
    canopyMesh.castShadow = true;
    canopyMesh.receiveShadow = true;
    group.add(canopyMesh);
  }

  // =========================================================================
  // 2. PATUNG, MONUMEN, & TETENGER KOTA
  // =========================================================================

  private static buildTuguJogja(group: THREE.Group, _item: LandscapeItem, matLib: MaterialLibrary): void {
    // 1. Stepped square ivory-white plinth (3 tiers)
    const p1 = new THREE.BoxGeometry(4.6, 0.45, 4.6);
    p1.translate(0, 0.225, 0);
    const p2 = new THREE.BoxGeometry(3.6, 0.40, 3.6);
    p2.translate(0, 0.65, 0);
    const p3 = new THREE.BoxGeometry(2.8, 0.40, 2.8);
    p3.translate(0, 1.05, 0);

    // Lower monument base & shaft
    const baseBlock = new THREE.BoxGeometry(2.1, 1.8, 2.1);
    baseBlock.translate(0, 2.15, 0);

    // Tapered square obelisk shaft
    const shaft = new THREE.CylinderGeometry(0.72, 0.95, 8.5, 4);
    shaft.rotateY(Math.PI / 4);
    shaft.translate(0, 7.3, 0);

    // Capital & pinnacle neck
    const cap = new THREE.BoxGeometry(1.6, 0.5, 1.6);
    cap.translate(0, 11.8, 0);

    const whiteGeom = this.safeMerge([p1, p2, p3, baseBlock, shaft, cap]);
    const whiteMat = matLib.getMaterial('plaster', { color: 0xfafafa, roughness: 0.85 });
    const whiteMesh = new THREE.Mesh(whiteGeom, whiteMat);
    whiteMesh.castShadow = true;
    whiteMesh.receiveShadow = true;
    group.add(whiteMesh);

    // 2. Gold filigree moldings & Golong-Gilig conical pinnacle
    const goldGeoms: THREE.BufferGeometry[] = [];

    // Moldings
    const mold1 = new THREE.BoxGeometry(2.25, 0.12, 2.25);
    mold1.translate(0, 1.28, 0);
    goldGeoms.push(mold1);

    const mold2 = new THREE.BoxGeometry(2.25, 0.12, 2.25);
    mold2.translate(0, 3.08, 0);
    goldGeoms.push(mold2);

    // Golong-Gilig conical spire
    const cone = new THREE.ConeGeometry(0.65, 2.4, 16);
    cone.translate(0, 13.25, 0);
    goldGeoms.push(cone);

    // Gilded pinnacle orb
    const orb = new THREE.SphereGeometry(0.28, 12, 12);
    orb.translate(0, 14.6, 0);
    goldGeoms.push(orb);

    const goldGeom = this.safeMerge(goldGeoms);
    const goldMat = matLib.getMaterial('gold_leaf');
    const goldMesh = new THREE.Mesh(goldGeom, goldMat);
    goldMesh.castShadow = true;
    group.add(goldMesh);

    // 3. Four corner spotlight fixtures (marked for night glow)
    const uplightGeoms: THREE.BufferGeometry[] = [];
    const lightCoords = [
      [-1.9, -1.9],
      [1.9, -1.9],
      [-1.9, 1.9],
      [1.9, 1.9],
    ];

    for (const [lx, lz] of lightCoords) {
      const box = new THREE.BoxGeometry(0.35, 0.25, 0.35);
      box.translate(lx, 0.125, lz);
      uplightGeoms.push(box);
    }

    const uplightGeom = this.safeMerge(uplightGeoms);
    const uplightMat = matLib.getPooledStandardMaterial('aesthetic_nightglow_fixture_ffe4b5', () => {
      const mat = new THREE.MeshStandardMaterial({
        color: 0x334155,
        emissive: 0x000000,
        emissiveIntensity: 0,
        roughness: 0.3,
        metalness: 0.8,
      });
      mat.userData = { isNightGlow: true, nightColor: 0xffe4b5, isSharedMaterial: true };
      return mat;
    });

    const uplightMesh = new THREE.Mesh(uplightGeom, uplightMat);
    uplightMesh.userData = { isNightGlow: true, nightColor: 0xffe4b5 };
    uplightMesh.castShadow = false;
    group.add(uplightMesh);
  }

  private static buildKineticSculpture(group: THREE.Group, _item: LandscapeItem, matLib: MaterialLibrary): void {
    // Polished black granite pedestal
    const p1 = new THREE.CylinderGeometry(1.4, 1.5, 0.7, 8);
    p1.translate(0, 0.35, 0);
    const granMat = matLib.getMaterial('granite');
    const granMesh = new THREE.Mesh(p1, granMat);
    granMesh.castShadow = true;
    granMesh.receiveShadow = true;
    group.add(granMesh);

    // 3D Mobius / twisted kinetic ribbon loop in polished chrome
    const knot1 = new THREE.TorusKnotGeometry(1.2, 0.18, 64, 12, 2, 3);
    knot1.rotateX(Math.PI / 2);
    knot1.translate(0, 2.2, 0);

    const metalMat = matLib.getMaterial('kinetic_metal');
    const knotMesh = new THREE.Mesh(knot1, metalMat);
    knotMesh.castShadow = true;
    knotMesh.receiveShadow = true;
    group.add(knotMesh);

    // Recessed circular uplight ring
    const ringGeom = new THREE.TorusGeometry(1.1, 0.04, 8, 24);
    ringGeom.rotateX(Math.PI / 2);
    ringGeom.translate(0, 0.71, 0);

    const ringMat = matLib.getPooledStandardMaterial('aesthetic_nightglow_ring_fbbf24', () => {
      const mat = new THREE.MeshStandardMaterial({
        color: 0xffffff,
        emissive: 0x000000,
        emissiveIntensity: 0,
        roughness: 0.1,
        metalness: 0.9,
      });
      mat.userData = { isNightGlow: true, nightColor: 0xfbbf24, isSharedMaterial: true };
      return mat;
    });

    const ringMesh = new THREE.Mesh(ringGeom, ringMat);
    ringMesh.userData = { isNightGlow: true, nightColor: 0xfbbf24 };
    ringMesh.castShadow = false;
    group.add(ringMesh);
  }

  private static buildCandiStoneSculpture(group: THREE.Group, _item: LandscapeItem, matLib: MaterialLibrary): void {
    // Stepped volcanic andesite stone block base
    const p1 = new THREE.BoxGeometry(2.4, 0.5, 2.4);
    p1.translate(0, 0.25, 0);
    const p2 = new THREE.BoxGeometry(1.8, 0.45, 1.8);
    p2.translate(0, 0.725, 0);

    // Abstract geometric chiseled monolithic totem
    const t1 = new THREE.CylinderGeometry(0.7, 0.9, 2.4, 5);
    t1.rotateY(0.4);
    t1.translate(0, 2.15, 0);

    const t2 = new THREE.ConeGeometry(0.85, 1.6, 5);
    t2.rotateX(Math.PI);
    t2.translate(0, 3.8, 0);

    const stoneGeom = this.safeMerge([p1, p2, t1, t2]);
    const stoneMat = matLib.getMaterial('stone_candi');
    const stoneMesh = new THREE.Mesh(stoneGeom, stoneMat);
    stoneMesh.castShadow = true;
    stoneMesh.receiveShadow = true;
    group.add(stoneMesh);

    // Dual ground uplights
    const l1 = new THREE.BoxGeometry(0.3, 0.2, 0.3);
    l1.translate(-1.0, 0.1, 1.0);
    const l2 = new THREE.BoxGeometry(0.3, 0.2, 0.3);
    l2.translate(1.0, 0.1, -1.0);

    const lightGeom = this.safeMerge([l1, l2]);
    const lightMat = matLib.getPooledStandardMaterial('aesthetic_nightglow_fixture_ffb347', () => {
      const mat = new THREE.MeshStandardMaterial({
        color: 0x334155,
        emissive: 0x000000,
        emissiveIntensity: 0,
        roughness: 0.3,
        metalness: 0.8,
      });
      mat.userData = { isNightGlow: true, nightColor: 0xffb347, isSharedMaterial: true };
      return mat;
    });

    const lightMesh = new THREE.Mesh(lightGeom, lightMat);
    lightMesh.userData = { isNightGlow: true, nightColor: 0xffb347 };
    lightMesh.castShadow = false;
    group.add(lightMesh);
  }

  private static buildWayangGunungan(group: THREE.Group, _item: LandscapeItem, matLib: MaterialLibrary): void {
    // Plinth in candi stone
    const plinth = new THREE.BoxGeometry(2.6, 0.45, 1.0);
    plinth.translate(0, 0.225, 0);
    const plinthMat = matLib.getMaterial('stone_candi');
    const plinthMesh = new THREE.Mesh(plinth, plinthMat);
    plinthMesh.castShadow = true;
    plinthMesh.receiveShadow = true;
    group.add(plinthMesh);

    // Layered corten steel Gunungan pointed leaf silhouette
    // We compose the Gunungan shape with 3 geometric tiers (base rect, pentagon taper, apex triangle)
    const baseArch1 = new THREE.BoxGeometry(1.8, 1.6, 0.05);
    baseArch1.translate(0, 1.25, -0.06);

    const midTaper1 = new THREE.CylinderGeometry(0.6, 0.9, 1.8, 4);
    midTaper1.rotateY(Math.PI / 4);
    midTaper1.scale(1.4, 1.0, 0.08);
    midTaper1.translate(0, 2.9, -0.06);

    const apex1 = new THREE.ConeGeometry(0.7, 1.2, 4);
    apex1.rotateY(Math.PI / 4);
    apex1.scale(1.1, 1.0, 0.08);
    apex1.translate(0, 4.3, -0.06);

    // Front plate
    const baseArch2 = baseArch1.clone();
    baseArch2.translate(0, 0, 0.12);
    const midTaper2 = midTaper1.clone();
    midTaper2.translate(0, 0, 0.12);
    const apex2 = apex1.clone();
    apex2.translate(0, 0, 0.12);

    const cortenGeom = this.safeMerge([baseArch1, midTaper1, apex1, baseArch2, midTaper2, apex2]);
    const cortenMat = matLib.getMaterial('corten_steel');
    const cortenMesh = new THREE.Mesh(cortenGeom, cortenMat);
    cortenMesh.castShadow = true;
    cortenMesh.receiveShadow = true;
    group.add(cortenMesh);

    // Central glowing acrylic core (Gunungan internal life tree glow)
    const coreGeom = new THREE.BoxGeometry(1.2, 3.4, 0.06);
    coreGeom.translate(0, 2.5, 0);
    const coreMat = matLib.getPooledStandardMaterial('aesthetic_nightglow_core_ffb347', () => {
      const mat = new THREE.MeshStandardMaterial({
        color: 0xffedd5,
        emissive: 0x000000,
        emissiveIntensity: 0,
        roughness: 0.3,
        metalness: 0.1,
        transparent: true,
        opacity: 0.90,
      });
      mat.userData = { isNightGlow: true, nightColor: 0xffb347, isSharedMaterial: true };
      return mat;
    });

    const coreMesh = new THREE.Mesh(coreGeom, coreMat);
    coreMesh.userData = { isNightGlow: true, nightColor: 0xffb347 };
    coreMesh.castShadow = false;
    group.add(coreMesh);
  }

  private static buildReflectingFountain(group: THREE.Group, item: LandscapeItem, matLib: MaterialLibrary): void {
    const rad = item.radius || 4.2;

    // Octagonal tiered granite pool basin wall
    const poolWall = new THREE.CylinderGeometry(rad, rad * 1.04, 0.65, 8, 1, true);
    poolWall.translate(0, 0.325, 0);
    const coping = new THREE.TorusGeometry(rad, 0.18, 6, 8);
    coping.rotateX(Math.PI / 2);
    coping.translate(0, 0.65, 0);

    // Central 2-tier carved stone fountain pedestal
    const p1 = new THREE.CylinderGeometry(1.1, 1.3, 0.8, 8);
    p1.translate(0, 0.4, 0);
    const bowl1 = new THREE.CylinderGeometry(1.6, 0.8, 0.35, 12);
    bowl1.translate(0, 0.95, 0);
    const p2 = new THREE.CylinderGeometry(0.5, 0.65, 0.8, 8);
    p2.translate(0, 1.45, 0);
    const bowl2 = new THREE.CylinderGeometry(0.9, 0.4, 0.3, 12);
    bowl2.translate(0, 1.95, 0);

    const stoneGeom = this.safeMerge([poolWall, coping, p1, bowl1, p2, bowl2]);
    const stoneMat = matLib.getMaterial('granite');
    const stoneMesh = new THREE.Mesh(stoneGeom, stoneMat);
    stoneMesh.castShadow = true;
    stoneMesh.receiveShadow = true;
    group.add(stoneMesh);

    // Reflecting water surface
    const waterGeom = new THREE.CylinderGeometry(rad - 0.1, rad - 0.1, 0.05, 16);
    waterGeom.translate(0, 0.50, 0);
    const waterMat = matLib.getMaterial('water');
    const waterMesh = new THREE.Mesh(waterGeom, waterMat);
    group.add(waterMesh);

    // Semburan air: Central vertical geyser + 8 ring jet plumes
    const jetGeoms: THREE.BufferGeometry[] = [];
    const geyser = new THREE.ConeGeometry(0.28, 1.8, 8);
    geyser.translate(0, 2.9, 0);
    jetGeoms.push(geyser);

    const sprayCount = 8;
    for (let i = 0; i < sprayCount; i++) {
      const a = (i / sprayCount) * Math.PI * 2;
      const jx = Math.cos(a) * 2.2;
      const jz = Math.sin(a) * 2.2;
      const jet = new THREE.ConeGeometry(0.12, 1.2, 6);
      jet.rotateZ(Math.cos(a) * 0.25);
      jet.rotateX(Math.sin(a) * 0.25);
      jet.translate(jx, 1.1, jz);
      jetGeoms.push(jet);
    }

    const mergedJets = this.safeMerge(jetGeoms);
    const jetMat = matLib.getPooledStandardMaterial('aesthetic_fountain_jet', () => new THREE.MeshStandardMaterial({
      color: 0xe0f2fe,
      roughness: 0.1,
      metalness: 0.1,
      transparent: true,
      opacity: 0.82,
    }));
    const jetMesh = new THREE.Mesh(mergedJets, jetMat);
    jetMesh.castShadow = false;
    group.add(jetMesh);

    // Underwater pool lighting ring (glowing turquoise/amber at night)
    const lampGeom = new THREE.TorusGeometry(2.2, 0.06, 6, 16);
    lampGeom.rotateX(Math.PI / 2);
    lampGeom.translate(0, 0.45, 0);

    const lampMat = matLib.getPooledStandardMaterial('aesthetic_nightglow_pool_lamp_fbbf24', () => {
      const mat = new THREE.MeshStandardMaterial({
        color: 0xfbbf24,
        emissive: 0x000000,
        emissiveIntensity: 0,
        roughness: 0.2,
        metalness: 0.5,
      });
      mat.userData = { isNightGlow: true, nightColor: 0xfbbf24, isSharedMaterial: true };
      return mat;
    });

    const lampMesh = new THREE.Mesh(lampGeom, lampMat);
    lampMesh.userData = { isNightGlow: true, nightColor: 0xfbbf24 };
    lampMesh.castShadow = false;
    group.add(lampMesh);
  }

  private static buildClockTower(group: THREE.Group, _item: LandscapeItem, matLib: MaterialLibrary): void {
    // 1. Rusticated plinth & tower body
    const base = new THREE.BoxGeometry(3.2, 1.4, 3.2);
    base.translate(0, 0.7, 0);

    const body1 = new THREE.BoxGeometry(2.6, 7.5, 2.6);
    body1.translate(0, 5.15, 0);

    const cornice = new THREE.BoxGeometry(3.0, 0.45, 3.0);
    cornice.translate(0, 9.1, 0);

    const clockChamber = new THREE.BoxGeometry(2.8, 2.4, 2.8);
    clockChamber.translate(0, 10.5, 0);

    const bodyGeom = this.safeMerge([base, body1, cornice, clockChamber]);
    const bodyMat = matLib.getMaterial('plaster', { color: 0xf1f5f9, roughness: 0.85 });
    const bodyMesh = new THREE.Mesh(bodyGeom, bodyMat);
    bodyMesh.castShadow = true;
    bodyMesh.receiveShadow = true;
    group.add(bodyMesh);

    // 2. Copper mansard roof & lantern
    const roof1 = new THREE.ConeGeometry(2.2, 2.4, 4);
    roof1.rotateY(Math.PI / 4);
    roof1.translate(0, 12.9, 0);

    const lantern = new THREE.CylinderGeometry(0.5, 0.6, 1.2, 6);
    lantern.translate(0, 14.6, 0);

    const spire = new THREE.ConeGeometry(0.18, 1.2, 6);
    spire.translate(0, 15.6, 0);

    const roofGeom = this.safeMerge([roof1, lantern, spire]);
    const roofMat = matLib.getMaterial('metal', { color: 0x334155, roughness: 0.45 });
    const roofMesh = new THREE.Mesh(roofGeom, roofMat);
    roofMesh.castShadow = true;
    group.add(roofMesh);

    // 3. Four illuminated clock dials (1.4m diameter)
    const dialGeoms: THREE.BufferGeometry[] = [];
    const offsets = [
      [0, 10.5, 1.41, 0],
      [0, 10.5, -1.41, Math.PI],
      [-1.41, 10.5, 0, -Math.PI / 2],
      [1.41, 10.5, 0, Math.PI / 2],
    ];

    for (const [dx, dy, dz, rotY] of offsets) {
      const dial = new THREE.CylinderGeometry(0.68, 0.68, 0.04, 16);
      dial.rotateX(Math.PI / 2);
      dial.rotateY(rotY);
      dial.translate(dx, dy, dz);
      dialGeoms.push(dial);
    }

    const mergedDials = this.safeMerge(dialGeoms);
    const dialMat = matLib.getPooledStandardMaterial('aesthetic_nightglow_dial_ffedd5', () => {
      const mat = new THREE.MeshStandardMaterial({
        color: 0xffffff,
        emissive: 0x000000,
        emissiveIntensity: 0,
        roughness: 0.3,
        metalness: 0.1,
      });
      mat.userData = { isNightGlow: true, nightColor: 0xffedd5, isSharedMaterial: true };
      return mat;
    });

    const dialMesh = new THREE.Mesh(mergedDials, dialMat);
    dialMesh.userData = { isNightGlow: true, nightColor: 0xffedd5 };
    dialMesh.castShadow = false;
    group.add(dialMesh);
  }

  // =========================================================================
  // 3. FURNITUR JALAN & ESTETIKA MALAM
  // =========================================================================

  private static buildMalioboroBollards(group: THREE.Group, item: LandscapeItem, matLib: MaterialLibrary): void {
    const l = item.length || 3.8;

    // 1. Pavement base strip
    const base = new THREE.BoxGeometry(1.4, 0.08, l);
    base.translate(0, 0.04, 0);
    const baseMat = matLib.getMaterial('paving_block');
    const baseMesh = new THREE.Mesh(base, baseMat);
    baseMesh.receiveShadow = true;
    group.add(baseMesh);

    // 2. Three polished round terrazzo bollard spheres (bola batu teraso Malioboro)
    const bollardGeoms: THREE.BufferGeometry[] = [];
    const bollardZ = [-l * 0.35, 0, l * 0.35];

    for (const bz of bollardZ) {
      const plinth = new THREE.BoxGeometry(0.55, 0.12, 0.55);
      plinth.translate(0.35, 0.14, bz);
      const sphere = new THREE.SphereGeometry(0.30, 16, 16);
      sphere.translate(0.35, 0.46, bz);
      bollardGeoms.push(plinth, sphere);
    }

    const mergedBollards = this.safeMerge(bollardGeoms);
    const terrazzoMat = matLib.getMaterial('terrazzo');
    const bollardMesh = new THREE.Mesh(mergedBollards, terrazzoMat);
    bollardMesh.castShadow = false;
    bollardMesh.receiveShadow = true;
    group.add(bollardMesh);

    // 3. Classic Malioboro green cast-iron & teak wood bench
    const benchGroup = new THREE.Group();
    benchGroup.position.set(-0.35, 0.08, 0);

    const leg1 = new THREE.BoxGeometry(0.12, 0.45, 0.6);
    leg1.translate(0, 0.225, -0.6);
    const leg2 = new THREE.BoxGeometry(0.12, 0.45, 0.6);
    leg2.translate(0, 0.225, 0.6);
    const benchLegGeom = this.safeMerge([leg1, leg2]);
    const legMat = matLib.getMaterial('metal', { color: 0x166534, roughness: 0.6 }); // Heritage Jogja green
    const legMesh = new THREE.Mesh(benchLegGeom, legMat);
    benchGroup.add(legMesh);

    // Teak wood slats
    const slatGeoms: THREE.BufferGeometry[] = [];
    const seatSlat1 = new THREE.BoxGeometry(0.18, 0.04, 1.5);
    seatSlat1.translate(-0.1, 0.45, 0);
    const seatSlat2 = new THREE.BoxGeometry(0.18, 0.04, 1.5);
    seatSlat2.translate(0.1, 0.45, 0);
    const backSlat = new THREE.BoxGeometry(0.04, 0.28, 1.5);
    backSlat.translate(-0.2, 0.72, 0);
    slatGeoms.push(seatSlat1, seatSlat2, backSlat);

    const mergedSlats = this.safeMerge(slatGeoms);
    const woodMat = matLib.getMaterial('wood', { color: 0x854d0e });
    const slatMesh = new THREE.Mesh(mergedSlats, woodMat);
    slatMesh.castShadow = false;
    benchGroup.add(slatMesh);

    group.add(benchGroup);
  }

  private static buildFestoonLights(group: THREE.Group, item: LandscapeItem, matLib: MaterialLibrary): void {
    const span = item.length || 8.0;
    const postH = 4.2;

    // Two slender black iron posts
    const p1 = new THREE.CylinderGeometry(0.06, 0.09, postH, 8);
    p1.translate(0, postH / 2, -span / 2);
    const arm1 = new THREE.BoxGeometry(0.4, 0.04, 0.04);
    arm1.translate(0, postH, -span / 2);

    const p2 = new THREE.CylinderGeometry(0.06, 0.09, postH, 8);
    p2.translate(0, postH / 2, span / 2);
    const arm2 = new THREE.BoxGeometry(0.4, 0.04, 0.04);
    arm2.translate(0, postH, span / 2);

    const postGeom = this.safeMerge([p1, arm1, p2, arm2]);
    const postMat = matLib.getMaterial('metal', { color: 0x1e293b, roughness: 0.5 });
    const postMesh = new THREE.Mesh(postGeom, postMat);
    postMesh.castShadow = true;
    group.add(postMesh);

    // Catenary sagging cable
    const curvePoints: THREE.Vector3[] = [];
    const segments = 12;
    for (let i = 0; i <= segments; i++) {
      const t = i / segments;
      const z = -span / 2 + t * span;
      // Parabolic sag
      const sag = 4.0 * 0.85 * t * (1.0 - t);
      const y = postH - sag;
      curvePoints.push(new THREE.Vector3(0, y, z));
    }
    const catenaryCurve = new THREE.CatmullRomCurve3(curvePoints);
    const cableGeom = new THREE.TubeGeometry(catenaryCurve, 24, 0.015, 6, false);
    const cableMesh = new THREE.Mesh(cableGeom, postMat);
    cableMesh.castShadow = false;
    group.add(cableMesh);

    // 10 hanging teardrop Edison glass bulbs
    const bulbGeoms: THREE.BufferGeometry[] = [];
    const bulbCount = 10;
    for (let i = 1; i < bulbCount; i++) {
      const t = i / bulbCount;
      const pt = catenaryCurve.getPoint(t);
      const bulb = new THREE.SphereGeometry(0.08, 8, 8);
      bulb.scale(1.0, 1.4, 1.0);
      bulb.translate(pt.x, pt.y - 0.12, pt.z);
      bulbGeoms.push(bulb);
    }

    const mergedBulbs = this.safeMerge(bulbGeoms);
    const bulbMat = matLib.getPooledStandardMaterial('aesthetic_nightglow_bulb_ffe4b5', () => {
      const mat = new THREE.MeshStandardMaterial({
        color: 0xffedd5,
        emissive: 0x000000,
        emissiveIntensity: 0,
        roughness: 0.2,
        metalness: 0.1,
      });
      mat.userData = { isNightGlow: true, nightColor: 0xffe4b5, isSharedMaterial: true };
      return mat;
    });

    const bulbMesh = new THREE.Mesh(mergedBulbs, bulbMat);
    bulbMesh.userData = { isNightGlow: true, nightColor: 0xffe4b5 };
    bulbMesh.castShadow = false;
    group.add(bulbMesh);
  }

  private static buildTimberPergola(group: THREE.Group, item: LandscapeItem, matLib: MaterialLibrary): void {
    const w = item.width || 4.0;
    const l = item.length || 2.4;
    const h = 3.2;

    // 4 Heavy square teak timber columns
    const p1 = new THREE.BoxGeometry(0.2, h, 0.2);
    p1.translate(-w / 2 + 0.2, h / 2, -l / 2 + 0.2);
    const p2 = new THREE.BoxGeometry(0.2, h, 0.2);
    p2.translate(w / 2 - 0.2, h / 2, -l / 2 + 0.2);
    const p3 = new THREE.BoxGeometry(0.2, h, 0.2);
    p3.translate(-w / 2 + 0.2, h / 2, l / 2 - 0.2);
    const p4 = new THREE.BoxGeometry(0.2, h, 0.2);
    p4.translate(w / 2 - 0.2, h / 2, l / 2 - 0.2);

    // Longitudinal main beams
    const b1 = new THREE.BoxGeometry(w + 0.6, 0.2, 0.14);
    b1.translate(0, h + 0.1, -l / 2 + 0.2);
    const b2 = new THREE.BoxGeometry(w + 0.6, 0.2, 0.14);
    b2.translate(0, h + 0.1, l / 2 - 0.2);

    // 10 Cross-rafters (kisi-kisi peneduh) casting rhythmic striped shadows
    const rafterGeoms: THREE.BufferGeometry[] = [p1, p2, p3, p4, b1, b2];
    const rCount = 10;
    for (let i = 0; i < rCount; i++) {
      const rx = -w / 2 + (i / (rCount - 1)) * w;
      const rf = new THREE.BoxGeometry(0.08, 0.14, l + 0.6);
      rf.translate(rx, h + 0.26, 0);
      rafterGeoms.push(rf);
    }

    const pergolaGeom = this.safeMerge(rafterGeoms);
    const woodMat = matLib.getMaterial('wood', { color: 0x78350f, roughness: 0.85 });
    const pergolaMesh = new THREE.Mesh(pergolaGeom, woodMat);
    pergolaMesh.castShadow = true;
    pergolaMesh.receiveShadow = true;
    group.add(pergolaMesh);

    // Ground timber decking
    const deck = new THREE.BoxGeometry(w, 0.08, l);
    deck.translate(0, 0.04, 0);
    const deckMat = matLib.getMaterial('wood', { color: 0x9a5925 });
    const deckMesh = new THREE.Mesh(deck, deckMat);
    deckMesh.receiveShadow = true;
    group.add(deckMesh);
  }

  private static buildCandiBentarGate(group: THREE.Group, item: LandscapeItem, matLib: MaterialLibrary): void {
    const openingW = item.width || 6.0;
    const towerH = 6.4;

    const buildTower = (sign: number): THREE.BufferGeometry[] => {
      const geoms: THREE.BufferGeometry[] = [];
      const cx = (openingW / 2 + 1.1) * sign;

      // 4 Stepped tiers
      const t1 = new THREE.BoxGeometry(2.0, 1.8, 1.8);
      t1.translate(cx, 0.9, 0);
      const t2 = new THREE.BoxGeometry(1.6, 1.8, 1.5);
      t2.translate(cx, 2.7, 0);
      const t3 = new THREE.BoxGeometry(1.2, 1.6, 1.2);
      t3.translate(cx, 4.4, 0);
      const t4 = new THREE.BoxGeometry(0.8, 1.2, 0.8);
      t4.translate(cx, 5.8, 0);

      // Crown finial
      const finial = new THREE.ConeGeometry(0.4, 0.8, 4);
      finial.rotateY(Math.PI / 4);
      finial.translate(cx, 6.8, 0);

      geoms.push(t1, t2, t3, t4, finial);
      return geoms;
    };

    const leftTowers = buildTower(-1);
    const rightTowers = buildTower(1);

    const gateGeom = this.safeMerge([...leftTowers, ...rightTowers]);
    const brickMat = matLib.getMaterial('brick');
    const gateMesh = new THREE.Mesh(gateGeom, brickMat);
    gateMesh.castShadow = true;
    gateMesh.receiveShadow = true;
    group.add(gateMesh);
  }

  private static buildGardenLanterns(group: THREE.Group, item: LandscapeItem, matLib: MaterialLibrary): void {
    const span = item.length || 4.2;

    const stoneGeoms: THREE.BufferGeometry[] = [];
    const lightGeoms: THREE.BufferGeometry[] = [];
    const lanternZ = [-span * 0.35, 0, span * 0.35];

    for (let i = 0; i < lanternZ.length; i++) {
      const lz = lanternZ[i];
      const lx = (i % 2 === 0 ? 0.35 : -0.35);

      // Stepped base
      const b1 = new THREE.BoxGeometry(0.5, 0.2, 0.5);
      b1.translate(lx, 0.1, lz);
      const pillar = new THREE.CylinderGeometry(0.12, 0.16, 0.45, 6);
      pillar.translate(lx, 0.425, lz);
      const shelf = new THREE.BoxGeometry(0.65, 0.12, 0.65);
      shelf.translate(lx, 0.71, lz);

      // Pagoda roof cap
      const roof = new THREE.ConeGeometry(0.55, 0.35, 4);
      roof.rotateY(Math.PI / 4);
      roof.translate(lx, 1.15, lz);
      const finial = new THREE.SphereGeometry(0.08, 6, 6);
      finial.translate(lx, 1.35, lz);

      stoneGeoms.push(b1, pillar, shelf, roof, finial);

      // Carved light chamber (glowing core)
      const chamber = new THREE.BoxGeometry(0.36, 0.28, 0.36);
      chamber.translate(lx, 0.90, lz);
      lightGeoms.push(chamber);
    }

    const mergedStone = this.safeMerge(stoneGeoms);
    const stoneMat = matLib.getMaterial('stone_candi');
    const stoneMesh = new THREE.Mesh(mergedStone, stoneMat);
    stoneMesh.castShadow = false;
    stoneMesh.receiveShadow = true;
    group.add(stoneMesh);

    const mergedLights = this.safeMerge(lightGeoms);
    const lightMat = matLib.getPooledStandardMaterial('aesthetic_nightglow_chamber_ffb347', () => {
      const mat = new THREE.MeshStandardMaterial({
        color: 0xffedd5,
        emissive: 0x000000,
        emissiveIntensity: 0,
        roughness: 0.3,
        metalness: 0.1,
      });
      mat.userData = { isNightGlow: true, nightColor: 0xffb347, isSharedMaterial: true };
      return mat;
    });

    const lightMesh = new THREE.Mesh(mergedLights, lightMat);
    lightMesh.userData = { isNightGlow: true, nightColor: 0xffb347 };
    lightMesh.castShadow = false;
    group.add(lightMesh);
  }

  // =========================================================================
  // 4. RUANG PUBLIK & TEPIAN AIR
  // =========================================================================

  private static buildMiniAmphitheater(group: THREE.Group, item: LandscapeItem, matLib: MaterialLibrary): void {
    const rad = item.radius || 7.5;

    // Semi-circular concentric stepped tiers (3 tiers)
    const stoneTiers: THREE.BufferGeometry[] = [];
    const grassTiers: THREE.BufferGeometry[] = [];

    const tierCount = 3;
    for (let i = 0; i < tierCount; i++) {
      const rInner = 2.6 + i * 1.5;
      const rOuter = rInner + 1.4;
      const tierH = 0.42 * (i + 1);

      // Stone slab tread
      const stoneTread = new THREE.CylinderGeometry(rOuter, rOuter, 0.12, 16, 1, false, 0, Math.PI);
      stoneTread.translate(0, tierH, 0);
      stoneTiers.push(stoneTread);

      // Grass terrace riser
      const grassRiser = new THREE.CylinderGeometry(rOuter - 0.1, rOuter - 0.1, tierH - 0.12, 16, 1, false, 0, Math.PI);
      grassRiser.translate(0, (tierH - 0.12) / 2, 0);
      grassTiers.push(grassRiser);
    }

    const mergedStone = this.safeMerge(stoneTiers);
    const stoneMat = matLib.getMaterial('stone_candi');
    const stoneMesh = new THREE.Mesh(mergedStone, stoneMat);
    stoneMesh.castShadow = true;
    stoneMesh.receiveShadow = true;
    group.add(stoneMesh);

    const mergedGrass = this.safeMerge(grassTiers);
    const grassMat = matLib.getMaterial('grass');
    const grassMesh = new THREE.Mesh(mergedGrass, grassMat);
    grassMesh.receiveShadow = true;
    group.add(grassMesh);

    // Circular center wooden stage
    const stage = new THREE.CylinderGeometry(2.2, 2.2, 0.28, 20);
    stage.translate(0, 0.14, 0);
    const woodMat = matLib.getMaterial('wood', { color: 0x9a5925 });
    const stageMesh = new THREE.Mesh(stage, woodMat);
    stageMesh.castShadow = true;
    stageMesh.receiveShadow = true;
    group.add(stageMesh);
  }

  private static buildWaterfrontDeck(group: THREE.Group, item: LandscapeItem, matLib: MaterialLibrary): void {
    const w = item.width || 8.0;
    const l = item.length || 4.2;

    // Teak wood boardwalk platform
    const deck = new THREE.BoxGeometry(w, 0.14, l);
    deck.translate(0, 0.22, 0);
    const woodMat = matLib.getMaterial('wood', { color: 0x9a5925, roughness: 0.72 });
    const deckMesh = new THREE.Mesh(deck, woodMat);
    deckMesh.castShadow = true;
    deckMesh.receiveShadow = true;
    group.add(deckMesh);

    // Concrete foundation pilings
    const pileGeoms: THREE.BufferGeometry[] = [];
    const pCoords = [
      [-w / 2 + 0.5, -l / 2 + 0.5],
      [0, -l / 2 + 0.5],
      [w / 2 - 0.5, -l / 2 + 0.5],
      [-w / 2 + 0.5, l / 2 - 0.5],
      [0, l / 2 - 0.5],
      [w / 2 - 0.5, l / 2 - 0.5],
    ];

    for (const [px, pz] of pCoords) {
      const pile = new THREE.CylinderGeometry(0.18, 0.22, 0.6, 8);
      pile.translate(px, -0.15, pz);
      pileGeoms.push(pile);
    }
    const pileGeom = this.safeMerge(pileGeoms);
    const concreteMat = matLib.getMaterial('concrete');
    const pileMesh = new THREE.Mesh(pileGeom, concreteMat);
    group.add(pileMesh);

    // Glass safety railings along outer perimeter
    const glassRail = new THREE.BoxGeometry(w, 0.9, 0.05);
    glassRail.translate(0, 0.75, l / 2 - 0.05);
    const glassMat = matLib.getMaterial('glass');
    const glassMesh = new THREE.Mesh(glassRail, glassMat);
    group.add(glassMesh);

    // 2 Wooden lounge chaise chairs
    const chairGeoms: THREE.BufferGeometry[] = [];
    for (const cx of [-1.8, 1.8]) {
      const seat = new THREE.BoxGeometry(0.7, 0.35, 1.6);
      seat.translate(cx, 0.45, 0);
      chairGeoms.push(seat);
    }
    const chairGeom = this.safeMerge(chairGeoms);
    const chairMat = matLib.getMaterial('wood', { color: 0x78350f });
    const chairMesh = new THREE.Mesh(chairGeom, chairMat);
    chairMesh.castShadow = false;
    group.add(chairMesh);
  }

  private static buildGreenBridge(group: THREE.Group, item: LandscapeItem, matLib: MaterialLibrary): void {
    const l = item.length || 14.0;
    const w = item.width || 3.2;

    // Arched bridge deck
    const deck = new THREE.BoxGeometry(w, 0.25, l);
    deck.translate(0, 1.4, 0);
    const woodMat = matLib.getMaterial('wood', { color: 0x854d0e });
    const deckMesh = new THREE.Mesh(deck, woodMat);
    deckMesh.castShadow = true;
    deckMesh.receiveShadow = true;
    group.add(deckMesh);

    // Structural steel arch girders
    const archGirders: THREE.BufferGeometry[] = [];
    const g1 = new THREE.BoxGeometry(0.2, 0.45, l);
    g1.translate(-w / 2, 1.2, 0);
    const g2 = new THREE.BoxGeometry(0.2, 0.45, l);
    g2.translate(w / 2, 1.2, 0);
    archGirders.push(g1, g2);

    const girderGeom = this.safeMerge(archGirders);
    const metalMat = matLib.getMaterial('metal', { color: 0x1e293b, roughness: 0.5 });
    const girderMesh = new THREE.Mesh(girderGeom, metalMat);
    girderMesh.castShadow = true;
    group.add(girderMesh);

    // Side linear planters with hanging cascading greenery
    const planterGeoms: THREE.BufferGeometry[] = [];
    const foliageGeoms: THREE.BufferGeometry[] = [];

    const pl1 = new THREE.BoxGeometry(0.35, 0.4, l - 1.0);
    pl1.translate(-w / 2 - 0.2, 1.65, 0);
    const pl2 = new THREE.BoxGeometry(0.35, 0.4, l - 1.0);
    pl2.translate(w / 2 + 0.2, 1.65, 0);
    planterGeoms.push(pl1, pl2);

    const f1 = new THREE.BoxGeometry(0.4, 0.5, l - 0.8);
    f1.translate(-w / 2 - 0.2, 1.8, 0);
    const f2 = new THREE.BoxGeometry(0.4, 0.5, l - 0.8);
    f2.translate(w / 2 + 0.2, 1.8, 0);
    foliageGeoms.push(f1, f2);

    const planterGeom = this.safeMerge(planterGeoms);
    const planterMat = matLib.getMaterial('wood', { color: 0x452212 });
    const planterMesh = new THREE.Mesh(planterGeom, planterMat);
    group.add(planterMesh);

    const foliageGeom = this.safeMerge(foliageGeoms);
    const foliageMat = matLib.getMaterial('foliage');
    const foliageMesh = new THREE.Mesh(foliageGeom, foliageMat);
    group.add(foliageMesh);
  }

  private static buildGardenGazebo(group: THREE.Group, item: LandscapeItem, matLib: MaterialLibrary): void {
    const size = item.width || 3.6;
    const h = 2.4;

    // Stone plinth base
    const plinth = new THREE.BoxGeometry(size, 0.45, size);
    plinth.translate(0, 0.225, 0);
    const stoneMat = matLib.getMaterial('stone_plinth');
    const plinthMesh = new THREE.Mesh(plinth, stoneMat);
    plinthMesh.castShadow = true;
    plinthMesh.receiveShadow = true;
    group.add(plinthMesh);

    // 4 Turned teak wood pillars
    const colGeoms: THREE.BufferGeometry[] = [];
    const half = size / 2 - 0.35;
    const cCoords = [
      [-half, -half],
      [half, -half],
      [-half, half],
      [half, half],
    ];

    for (const [cx, cz] of cCoords) {
      const col = new THREE.CylinderGeometry(0.12, 0.14, h, 8);
      col.translate(cx, 0.45 + h / 2, cz);
      colGeoms.push(col);
    }

    // Low wooden perimeter bench railings on 3 sides
    const r1 = new THREE.BoxGeometry(size - 0.7, 0.4, 0.1);
    r1.translate(0, 0.65, -half);
    const r2 = new THREE.BoxGeometry(0.1, 0.4, size - 0.7);
    r2.translate(-half, 0.65, 0);
    const r3 = new THREE.BoxGeometry(0.1, 0.4, size - 0.7);
    r3.translate(half, 0.65, 0);
    colGeoms.push(r1, r2, r3);

    const woodGeom = this.safeMerge(colGeoms);
    const woodMat = matLib.getMaterial('wood', { color: 0x854d0e });
    const woodMesh = new THREE.Mesh(woodGeom, woodMat);
    woodMesh.castShadow = true;
    group.add(woodMesh);

    // Traditional tiered pyramidal limasan roof in terracotta tiles
    const roof1 = new THREE.ConeGeometry(size * 0.85, 1.4, 4);
    roof1.rotateY(Math.PI / 4);
    roof1.translate(0, 0.45 + h + 0.7, 0);

    const roofMat = matLib.getMaterial('roof_tile');
    const roofMesh = new THREE.Mesh(roof1, roofMat);
    roofMesh.castShadow = true;
    group.add(roofMesh);
  }

  private static buildRainTree(group: THREE.Group, item: LandscapeItem, matLib: MaterialLibrary): void {
    const rad = item.radius || 4.0;
    const s = rad / 4.0;
    const trunkGeom = this.buildNaturalBranchingTrunk({
      trunkHeight: 3.15 * s,
      baseRadius: 0.46 * s,
      forkRadius: 0.30 * s,
      leaderHeight: 5.05 * s,
      leanX: 0.08 * s,
      leanZ: -0.06 * s,
      branches: [
        { startY: 2.85 * s, azimuthRad: 0.35, tiltRad: 0.68, length: 2.85 * s, rBottom: 0.22 * s, rTop: 0.10 * s },
        { startY: 2.95 * s, azimuthRad: 2.40, tiltRad: 0.66, length: 2.75 * s, rBottom: 0.21 * s, rTop: 0.10 * s },
        { startY: 2.90 * s, azimuthRad: 4.45, tiltRad: 0.68, length: 2.80 * s, rBottom: 0.21 * s, rTop: 0.10 * s },
        { startY: 3.45 * s, azimuthRad: 1.40, tiltRad: 0.54, length: 2.15 * s, rBottom: 0.16 * s, rTop: 0.08 * s },
        { startY: 3.50 * s, azimuthRad: 5.45, tiltRad: 0.56, length: 2.10 * s, rBottom: 0.16 * s, rTop: 0.08 * s },
      ],
    });

    const canopyGeom = this.buildOrganicCanopyCluster([
      { x: 0, y: 5.25 * s, z: 0, rx: rad * 0.76, ry: rad * 0.38, rz: rad * 0.76 },
      { x: -rad * 0.66, y: 4.90 * s, z: rad * 0.32, rx: rad * 0.58, ry: rad * 0.32, rz: rad * 0.58 },
      { x: rad * 0.66, y: 4.98 * s, z: -rad * 0.28, rx: rad * 0.58, ry: rad * 0.32, rz: rad * 0.58 },
      { x: rad * 0.24, y: 4.84 * s, z: rad * 0.64, rx: rad * 0.54, ry: rad * 0.30, rz: rad * 0.54 },
      { x: -rad * 0.30, y: 5.02 * s, z: -rad * 0.60, rx: rad * 0.54, ry: rad * 0.30, rz: rad * 0.54 },
      { x: rad * 0.48, y: 5.38 * s, z: rad * 0.40, rx: rad * 0.48, ry: rad * 0.28, rz: rad * 0.48 },
      { x: -rad * 0.52, y: 5.32 * s, z: -rad * 0.36, rx: rad * 0.48, ry: rad * 0.28, rz: rad * 0.48 },
      { x: 0, y: 5.66 * s, z: 0, rx: rad * 0.54, ry: rad * 0.28, rz: rad * 0.54 },
    ], 6.3);

    this.alignTreeGeometriesToGroundY0(trunkGeom, [canopyGeom]);

    const trunkMat = matLib.getMaterial('bark', { color: 0x8a725e, roughness: 0.93 });
    const trunkMesh = new THREE.Mesh(trunkGeom, trunkMat);
    trunkMesh.castShadow = true;
    trunkMesh.receiveShadow = true;
    group.add(trunkMesh);

    const canopyMat = matLib.getPooledStandardMaterial('aesthetic_rain_tree_canopy', () => {
      const mat = new THREE.MeshStandardMaterial({
        color: 0x84aa74,
        vertexColors: true,
        roughness: 0.86,
        metalness: 0.0,
      });
      this.applyFoliagePbrMaps(mat, matLib);
      applyFoliageSubsurfaceShader(mat);
      return mat;
    });
    const canopyMesh = new THREE.Mesh(canopyGeom, canopyMat);
    canopyMesh.castShadow = true;
    canopyMesh.receiveShadow = true;
    group.add(canopyMesh);
  }

  private static buildPalmTree(group: THREE.Group, item: LandscapeItem, matLib: MaterialLibrary): void {
    const rad = item.radius || 2.5;
    const s = rad / 2.5;
    const trunkSegs: THREE.BufferGeometry[] = [];
    const segCount = 6;
    const totalH = 5.4 * s;
    const segH = totalH / segCount;
    for (let i = 0; i < segCount; i++) {
      const rBot = (0.24 - i * 0.02) * s;
      const rTop = (0.22 - i * 0.02) * s;
      const seg = new THREE.CylinderGeometry(rTop, rBot, segH + 0.06 * s, 7);
      const swayX = Math.sin(i * 0.35) * 0.14 * s;
      seg.rotateZ(-0.04 * i);
      seg.translate(swayX, (i + 0.5) * segH, 0);
      trunkSegs.push(seg);
    }
    const trunkGeom = this.safeMerge(trunkSegs);

    const frondGeoms: THREE.BufferGeometry[] = [];
    const crownX = Math.sin((segCount - 1) * 0.35) * 0.14 * s;
    const crownY = totalH;
    const frondCount = 8;
    for (let i = 0; i < frondCount; i++) {
      const angle = (i / frondCount) * Math.PI * 2;
      const frond = new THREE.BoxGeometry(0.45 * s, 0.07 * s, 2.3 * s);
      frond.rotateX(0.32 + (i % 2) * 0.12);
      frond.translate(0, 0, 1.05 * s);
      frond.rotateY(angle);
      frond.translate(crownX, crownY, 0);
      frondGeoms.push(frond);
    }
    const crownCore = new THREE.DodecahedronGeometry(0.42 * s, 0);
    crownCore.translate(crownX, crownY, 0);
    frondGeoms.push(crownCore);
    const canopyGeom = this.safeMerge(frondGeoms);
    this.ensureFoliageVertexGradient(canopyGeom, 0x5c854e, 0x9bc478);

    this.alignTreeGeometriesToGroundY0(trunkGeom, [canopyGeom]);

    const trunkMat = matLib.getMaterial('bark', { color: 0xb09882, roughness: 0.90 });
    const trunkMesh = new THREE.Mesh(trunkGeom, trunkMat);
    trunkMesh.castShadow = true;
    trunkMesh.receiveShadow = true;
    group.add(trunkMesh);

    const canopyMat = matLib.getPooledStandardMaterial('aesthetic_palm_canopy', () => {
      const mat = new THREE.MeshStandardMaterial({
        color: 0xffffff,
        vertexColors: true,
        roughness: 0.84,
        metalness: 0.0,
      });
      this.applyFoliagePbrMaps(mat, matLib, 0.65, false);
      applyFoliageSubsurfaceShader(mat);
      applyWindShader(mat);
      return mat;
    });
    const canopyMesh = new THREE.Mesh(canopyGeom, canopyMat);
    canopyMesh.castShadow = true;
    canopyMesh.receiveShadow = true;
    group.add(canopyMesh);
  }

  private static buildCoconutPalmTree(group: THREE.Group, item: LandscapeItem, matLib: MaterialLibrary): void {
    const rad = item.radius || 2.8;
    const s = rad / 2.8;

    let trunkGeom: THREE.BufferGeometry | null = null;
    let canopyGeom: THREE.BufferGeometry | null = null;

    const core = WasmCoreBridge.getShared();
    if (core && typeof core.exports.flora_geo_build_coconut_palm === 'function') {
      const ex = core.exports;
      const totalIdx = ex.flora_geo_build_coconut_palm(rad);
      const vertCount = ex.flora_geo_vert_count();
      if (totalIdx > 0 && vertCount > 0) {
        const views: ArenaBufferViews = {
          posPtr: ex.flora_geo_positions_ptr(),
          normPtr: ex.flora_geo_normals_ptr(),
          uvPtr: ex.flora_geo_uvs_ptr(),
          colPtr: ex.flora_geo_colors_ptr(),
          idxPtr: ex.flora_geo_indices_ptr(),
          vertCount,
          indexCount: totalIdx,
        };
        trunkGeom = WasmGeometryBridge.extractSubRangeGeometry(
          core, views, ex.flora_geo_range_start(0), ex.flora_geo_range_count(0),
          { includeColor: false, includeUv: true }
        );
        canopyGeom = WasmGeometryBridge.extractSubRangeGeometry(
          core, views, ex.flora_geo_range_start(1), ex.flora_geo_range_count(1),
          { includeColor: false, includeUv: true }
        );
      }
    }

    if (!trunkGeom || !canopyGeom) {
      trunkGeom?.dispose();
      canopyGeom?.dispose();

      // 1. Slender organically curved trunk (leaning ~12 deg toward +Z local) with bark ring segments
      // Root base extends to Y = -0.25m below pivot Y = 0.0m so it never floats on sandy beach slopes
      const trunkGeoms: THREE.BufferGeometry[] = [];
      const segCount = 8;
      const baseRootY = -0.25;
      const crownTopY = 5.85 * s;
      const totalSpanY = crownTopY - baseRootY;
      const segH = totalSpanY / segCount;
      const maxCurveZ = 1.18 * s; // ~11.5 deg organic lean toward +Z local

      for (let i = 0; i < segCount; i++) {
        const t0 = i / segCount;
        const t1 = (i + 1) / segCount;
        const tMid = (t0 + t1) * 0.5;

        const rBot = (0.22 - t0 * 0.09) * s;
        const rTop = (0.22 - t1 * 0.09) * s;
        const yMid = baseRootY + tMid * totalSpanY;
        const zMid = Math.pow(tMid, 1.35) * maxCurveZ;
        const tiltX = (0.14 + 0.11 * tMid); // 8 deg at bottom to ~14.5 deg at crown toward +Z

        const seg = new THREE.CylinderGeometry(rTop, rBot, segH + 0.05 * s, 8);
        seg.rotateX(tiltX);
        seg.translate(0, yMid, zMid);
        trunkGeoms.push(seg);

        // Bark ring ridge at each segment node
        if (i > 0) {
          const yRing = baseRootY + t0 * totalSpanY;
          const zRing = Math.pow(t0, 1.35) * maxCurveZ;
          const ring = new THREE.TorusGeometry(rBot * 1.03, 0.018 * s, 5, 8);
          ring.rotateX(Math.PI / 2 + tiltX);
          ring.translate(0, yRing, zRing);
          trunkGeoms.push(ring);
        }
      }

      // Coconut cluster nestled right below the crown top (merged into trunk mesh to keep 2 draw calls)
      const crownZ = maxCurveZ;
      const coconutOffsets: Array<[number, number, number]> = [
        [0.14 * s, crownTopY - 0.16 * s, crownZ + 0.10 * s],
        [-0.14 * s, crownTopY - 0.16 * s, crownZ + 0.08 * s],
        [0.0, crownTopY - 0.18 * s, crownZ - 0.14 * s],
        [0.12 * s, crownTopY - 0.22 * s, crownZ - 0.08 * s],
        [-0.12 * s, crownTopY - 0.22 * s, crownZ - 0.06 * s],
      ];
      for (const [cx, cy, cz] of coconutOffsets) {
        const nut = new THREE.SphereGeometry(0.11 * s, 6, 6);
        nut.scale(0.92, 1.15, 0.92);
        nut.translate(cx, cy, cz);
        trunkGeoms.push(nut);
      }

      trunkGeom = this.safeMerge(trunkGeoms);
      trunkGeom.computeBoundingBox();
      const currentMinY = trunkGeom.boundingBox ? trunkGeom.boundingBox.min.y : baseRootY;
      const deltaY = baseRootY - currentMinY;
      if (Math.abs(deltaY) > 1e-4) {
        trunkGeom.translate(0, deltaY, 0);
        trunkGeom.computeBoundingBox();
      }

      // 2. Crown of 8 arching palm fronds (merged into 1 single canopy Mesh)
      const frondGeoms: THREE.BufferGeometry[] = [];
      const frondCount = 8;
      const effectiveCrownY = crownTopY + deltaY;

      for (let f = 0; f < frondCount; f++) {
        const yaw = (f / frondCount) * Math.PI * 2 + (f % 2) * 0.08;
        const tierLift = (f % 2) * 0.10;

        // 3-segment arching frond blade
        const seg1 = new THREE.BoxGeometry(0.36 * s, 0.05 * s, 0.95 * s);
        seg1.rotateX(-0.24 - tierLift);
        seg1.translate(0, 0.12 * s, 0.46 * s);
        seg1.rotateY(yaw);
        seg1.translate(0, effectiveCrownY, crownZ);
        frondGeoms.push(seg1);

        const seg2 = new THREE.BoxGeometry(0.48 * s, 0.045 * s, 1.05 * s);
        seg2.rotateX(0.16 - tierLift * 0.5);
        seg2.translate(0, 0.16 * s, 1.38 * s);
        seg2.rotateY(yaw);
        seg2.translate(0, effectiveCrownY, crownZ);
        frondGeoms.push(seg2);

        const seg3 = new THREE.BoxGeometry(0.30 * s, 0.04 * s, 0.92 * s);
        seg3.rotateX(0.56);
        seg3.translate(0, -0.18 * s, 2.22 * s);
        seg3.rotateY(yaw);
        seg3.translate(0, effectiveCrownY, crownZ);
        frondGeoms.push(seg3);
      }

      const crownHeart = new THREE.DodecahedronGeometry(0.28 * s, 0);
      crownHeart.translate(0, effectiveCrownY + 0.06 * s, crownZ);
      frondGeoms.push(crownHeart);

      canopyGeom = this.safeMerge(frondGeoms);
      canopyGeom.computeBoundingBox();
    }

    const trunkMat = matLib.getPooledStandardMaterial('aesthetic_coconut_palm_trunk', () => {
      const mat = new THREE.MeshStandardMaterial({
        color: 0xc7b099,
        roughness: 0.88,
        metalness: 0.0,
      });
      this.applyBarkPbrMaps(mat, matLib, 0.85);
      return mat;
    });
    const trunkMesh = new THREE.Mesh(trunkGeom, trunkMat);
    trunkMesh.name = 'CoconutPalmTrunk';
    trunkMesh.castShadow = true;
    trunkMesh.receiveShadow = true;
    group.add(trunkMesh);

    this.ensureFoliageVertexGradient(canopyGeom, 0x58824c, 0x9bc476);

    const canopyMat = matLib.getPooledStandardMaterial('aesthetic_coconut_palm_canopy', () => {
      const mat = new THREE.MeshStandardMaterial({
        color: 0xffffff,
        vertexColors: true,
        roughness: 0.88,
        metalness: 0.0,
      });
      this.applyFoliagePbrMaps(mat, matLib, 0.62, false);
      applyFoliageSubsurfaceShader(mat);
      applyWindShader(mat);
      return mat;
    });
    const canopyMesh = new THREE.Mesh(canopyGeom, canopyMat);
    canopyMesh.name = 'CoconutPalmCanopy';
    canopyMesh.castShadow = true;
    canopyMesh.receiveShadow = true;
    group.add(canopyMesh);
  }

  private static buildHighlandPineTree(
    group: THREE.Group,
    item: LandscapeItem,
    matLib: MaterialLibrary,
    extendSlopeRoot: boolean = true
  ): void {
    const rad = item.radius || 2.4;
    const s = rad / 2.4;

    let trunkGeom: THREE.BufferGeometry | null = null;
    let canopyGeom: THREE.BufferGeometry | null = null;

    const core = WasmCoreBridge.getShared();
    if (core && typeof core.exports.flora_geo_build_highland_pine === 'function') {
      const ex = core.exports;
      const totalIdx = ex.flora_geo_build_highland_pine(rad, extendSlopeRoot ? 1 : 0);
      const vertCount = ex.flora_geo_vert_count();
      if (totalIdx > 0 && vertCount > 0) {
        const views: ArenaBufferViews = {
          posPtr: ex.flora_geo_positions_ptr(),
          normPtr: ex.flora_geo_normals_ptr(),
          uvPtr: ex.flora_geo_uvs_ptr(),
          colPtr: ex.flora_geo_colors_ptr(),
          idxPtr: ex.flora_geo_indices_ptr(),
          vertCount,
          indexCount: totalIdx,
        };
        trunkGeom = WasmGeometryBridge.extractSubRangeGeometry(
          core, views, ex.flora_geo_range_start(0), ex.flora_geo_range_count(0),
          { includeColor: false, includeUv: true }
        );
        canopyGeom = WasmGeometryBridge.extractSubRangeGeometry(
          core, views, ex.flora_geo_range_start(1), ex.flora_geo_range_count(1),
          { includeColor: true, includeUv: true }
        );
      }
    }

    if (!trunkGeom || !canopyGeom) {
      trunkGeom?.dispose();
      canopyGeom?.dispose();

      // Straight dark reddish-brown trunk with bottom anchored to Y = -0.35m on mountain slopes
      const rootMinY = extendSlopeRoot ? -0.35 : 0.0;
      const trunkTopY = 6.6 * s;
      const trunkH = trunkTopY - rootMinY;
      trunkGeom = new THREE.CylinderGeometry(0.14 * s, 0.28 * s, trunkH, 8);
      trunkGeom.translate(0, rootMinY + trunkH * 0.5, 0);
      trunkGeom.computeBoundingBox();

      // 5 layered conical pine needle canopy tiers (#2D5A40 and #3A6B4E) from Y = 1.8m to Y = 8.5m
      const tierSpecs: Array<{ r: number; h: number; baseY: number; hex: number }> = [
        { r: rad * 1.00, h: 2.2 * s, baseY: 1.8 * s, hex: 0x2d5a40 },
        { r: rad * 0.84, h: 2.0 * s, baseY: 3.0 * s, hex: 0x3a6b4e },
        { r: rad * 0.68, h: 1.9 * s, baseY: 4.2 * s, hex: 0x2d5a40 },
        { r: rad * 0.52, h: 1.7 * s, baseY: 5.5 * s, hex: 0x3a6b4e },
        { r: rad * 0.35, h: 1.7 * s, baseY: 6.8 * s, hex: 0x3a6b4e }, // tip reaches 6.8 + 1.7 = 8.5m
      ];

      const tierGeoms: THREE.BufferGeometry[] = [];
      const col = new THREE.Color();
      for (let i = 0; i < tierSpecs.length; i++) {
        const spec = tierSpecs[i];
        const cone = new THREE.ConeGeometry(spec.r, spec.h, 8);
        cone.rotateY(i * 0.4);
        cone.translate(0, spec.baseY + spec.h * 0.5, 0);

        col.setHex(spec.hex);
        const count = cone.attributes.position.count;
        const colors = new Float32Array(count * 3);
        for (let v = 0; v < count; v++) {
          colors[v * 3] = col.r;
          colors[v * 3 + 1] = col.g;
          colors[v * 3 + 2] = col.b;
        }
        cone.setAttribute('color', new THREE.BufferAttribute(colors, 3));
        tierGeoms.push(cone);
      }

      canopyGeom = this.safeMerge(tierGeoms);
      canopyGeom.computeBoundingBox();
    }

    const trunkMat = matLib.getPooledStandardMaterial('aesthetic_highland_pine_trunk', () => {
      const mat = new THREE.MeshStandardMaterial({
        color: 0xa68572,
        roughness: 0.88,
        metalness: 0.0,
      });
      this.applyBarkPbrMaps(mat, matLib, 0.88);
      return mat;
    });
    const trunkMesh = new THREE.Mesh(trunkGeom, trunkMat);
    trunkMesh.name = 'HighlandPineTrunk';
    trunkMesh.castShadow = true;
    trunkMesh.receiveShadow = true;
    group.add(trunkMesh);

    const canopyMat = matLib.getPooledStandardMaterial('aesthetic_highland_pine_canopy', () => {
      const mat = new THREE.MeshStandardMaterial({
        color: 0xffffff,
        vertexColors: true,
        roughness: 0.88,
        metalness: 0.0,
      });
      // Keep vertex-colored pine needles crisp pine-green while binding real PBR normal/roughness relief
      this.applyFoliagePbrMaps(mat, matLib, 0.68, false);
      applyFoliageSubsurfaceShader(mat);
      return mat;
    });
    const canopyMesh = new THREE.Mesh(canopyGeom, canopyMat);
    canopyMesh.name = 'HighlandPineCanopy';
    canopyMesh.castShadow = true;
    canopyMesh.receiveShadow = true;
    group.add(canopyMesh);
  }

  private static buildPineTree(group: THREE.Group, item: LandscapeItem, matLib: MaterialLibrary): void {
    this.buildHighlandPineTree(group, item, matLib, false);
  }

  private static buildTropicalBush(group: THREE.Group, item: LandscapeItem, matLib: MaterialLibrary): void {
    const rad = item.radius || 1.1;
    const s = rad / 1.1;
    const b1 = new THREE.DodecahedronGeometry(0.75 * s, 1);
    b1.scale(1.15, 0.85, 1.15);
    b1.translate(0, 0.64 * s, 0);
    const b2 = new THREE.DodecahedronGeometry(0.58 * s, 1);
    b2.translate(0.45 * s, 0.50 * s, 0.25 * s);
    const b3 = new THREE.DodecahedronGeometry(0.55 * s, 1);
    b3.translate(-0.42 * s, 0.48 * s, -0.22 * s);
    const bushGeom = this.safeMerge([b1, b2, b3]);
    this.ensureFoliageVertexGradient(bushGeom, 0x4f7845, 0x8eb872);
    this.alignTreeGeometriesToGroundY0(bushGeom, []);

    const bushMat = matLib.getPooledStandardMaterial('aesthetic_tropical_bush', () => {
      const mat = new THREE.MeshStandardMaterial({
        color: 0xffffff,
        vertexColors: true,
        roughness: 0.86,
        metalness: 0.0,
      });
      this.applyFoliagePbrMaps(mat, matLib, 0.65, false);
      applyFoliageSubsurfaceShader(mat);
      return mat;
    });
    const bushMesh = new THREE.Mesh(bushGeom, bushMat);
    bushMesh.castShadow = true;
    bushMesh.receiveShadow = true;
    group.add(bushMesh);
  }

  /**
   * Builds a grounded Nusantara placemaking landmark (0..9: Pendopo, Fountain, Bridge, Pergola,
   * Candi Bentar, Tugu Monument, Amphitheater, Bamboo, Banyan, Plaza Lantern) via C++20/WASM PlacemakingPropKernel.
   */
  public static buildPlacemakingViaWasm(
    propCode: number,
    scale: number = 1.0,
    matLib: MaterialLibrary = MaterialLibrary.getInstance()
  ): THREE.Group | null {
    const core = WasmCoreBridge.getShared();
    if (!core || typeof core.exports.place_prop_build !== 'function') return null;
    const ex = core.exports;
    const idxCount = ex.place_prop_build(propCode, scale);
    const vertCount = ex.place_prop_vert_count();
    if (idxCount <= 0 || vertCount <= 0) return null;

    const views: ArenaBufferViews = {
      posPtr: ex.place_prop_positions_ptr(),
      normPtr: ex.place_prop_normals_ptr(),
      uvPtr: ex.place_prop_uvs_ptr(),
      colPtr: ex.place_prop_colors_ptr(),
      idxPtr: ex.place_prop_indices_ptr(),
      vertCount,
      indexCount: idxCount,
    };

    const mats = [
      matLib.getPooledStandardMaterial('place_stone_wasm', () => new THREE.MeshStandardMaterial({ color: 0xffffff, vertexColors: true, roughness: 0.90, metalness: 0.0 })),
      matLib.getPooledStandardMaterial('place_wood_wasm', () => new THREE.MeshStandardMaterial({ color: 0xffffff, vertexColors: true, roughness: 0.88, metalness: 0.0 })),
      matLib.getPooledStandardMaterial('place_accent_wasm', () => new THREE.MeshStandardMaterial({ color: 0xffffff, vertexColors: true, roughness: 0.72, metalness: 0.05 })),
    ];
    const group = new THREE.Group();
    group.name = `PlacemakingLandmarkWasm_${propCode}`;
    for (let r = 0; r < 3; r++) {
      const s = ex.place_prop_range_start(r);
      const c = ex.place_prop_range_count(r);
      if (c <= 0) continue;
      const geom = WasmGeometryBridge.extractSubRangeGeometry(core, views, s, c, { includeColor: true, includeUv: true });
      if (geom) {
        const mesh = new THREE.Mesh(geom, mats[r]);
        mesh.castShadow = true;
        mesh.receiveShadow = true;
        group.add(mesh);
      }
    }
    return group.children.length > 0 ? group : null;
  }

  // =========================================================================
  // 5. ARSCITY v11.0 HERO LANDMARKS (Blender 4.2 Draco .GLB + Crisp PBR Fallbacks)
  // =========================================================================

  private static tryAttachBlenderHero(
    group: THREE.Group,
    slotKey: string,
    nightColorHex: number
  ): boolean {
    const cachedGltf = blenderAssetManager.getCachedSlot('props', slotKey);
    if (!cachedGltf) return false;
    const clone = blenderAssetManager.buildCalibratedSceneClone('props', slotKey);
    if (!clone) return false;
    const cal = blenderAssetManager.getSlotCalibration('props', slotKey);
    const calSig = `${cal.yawDeg}:${cal.scaleMultiplier.toFixed(3)}:${cal.autoFit ? 1 : 0}`;

    clone.traverse((obj) => {
      const mesh = obj as THREE.Mesh;
      if (!mesh.isMesh) return;
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      // Preserve shared BufferGeometry owned by BlenderAssetManager cache against per-instance disposeGroup()
      mesh.userData = { ...(mesh.userData || {}), skipBatching: true, isSharedGeometry: true };

      const matName = Array.isArray(mesh.material)
        ? mesh.material.map((m) => m.name || '').join(' ')
        : mesh.material?.name || '';
      const isWarmLamp = HERO_EMISSIVE_NAME_RE.test(`${mesh.name || ''} ${matName}`);
      if (isWarmLamp && mesh.material) {
        const cloneLampMat = (m: THREE.Material): THREE.Material => {
          const clonedMat = m.clone() as THREE.MeshStandardMaterial;
          if ('emissive' in clonedMat) {
            clonedMat.emissive = new THREE.Color(nightColorHex);
            clonedMat.emissiveIntensity = 0.25;
          }
          clonedMat.userData = {
            ...(clonedMat.userData || {}),
            isNightGlow: true,
            isBlenderHeroLamp: true,
            nightColor: nightColorHex,
            isInstanceMaterial: true,
          };
          return clonedMat;
        };
        mesh.material = Array.isArray(mesh.material)
          ? mesh.material.map(cloneLampMat)
          : cloneLampMat(mesh.material);
        mesh.userData.isNightGlow = true;
        mesh.userData.nightColor = nightColorHex;
        mesh.castShadow = false;
      }
    });

    // Double-check strict min.y = 0 grounding
    clone.updateMatrixWorld(true);
    const box = new THREE.Box3().setFromObject(clone);
    if (!box.isEmpty() && Math.abs(box.min.y) > 1e-4) {
      clone.position.y -= box.min.y;
      clone.updateMatrixWorld(true);
    }

    group.userData.isBlenderHero = true;
    group.userData.heroSlotKey = slotKey;
    group.userData.blenderHeroSourceGltf = cachedGltf;
    group.userData.blenderHeroCalibrationSig = calSig;
    group.add(clone);
    return true;
  }

  private static createHeroLampMaterial(
    matLib: MaterialLibrary,
    cacheKey: string,
    colorHex: number,
    nightColorHex: number
  ): THREE.MeshStandardMaterial {
    return matLib.getPooledStandardMaterial(cacheKey, () => {
      const mat = new THREE.MeshStandardMaterial({
        color: colorHex,
        emissive: new THREE.Color(nightColorHex),
        emissiveIntensity: 0.15,
        roughness: 0.22,
        metalness: 0.05,
      });
      mat.userData = { isNightGlow: true, nightColor: nightColorHex, isSharedMaterial: true };
      return mat;
    });
  }

  private static buildHeroTuguNusantara(
    group: THREE.Group,
    _item: LandscapeItem,
    matLib: MaterialLibrary
  ): void {
    if (this.tryAttachBlenderHero(group, 'tugu_nusantara', 0xffc66d)) return;

    // Crisp procedural PBR fallback matching tugu_nusantara.glb (~12.5m tall, min.y = 0)
    const stoneParts: THREE.BufferGeometry[] = [];
    const oct1 = new THREE.CylinderGeometry(2.95, 3.05, 0.34, 8);
    oct1.translate(0, 0.17, 0);
    const oct2 = new THREE.CylinderGeometry(2.55, 2.65, 0.36, 8);
    oct2.translate(0, 0.52, 0);
    const pedBase = new THREE.BoxGeometry(3.3, 0.52, 3.3);
    pedBase.translate(0, 0.96, 0);
    const pedCore = new THREE.BoxGeometry(2.72, 1.38, 2.72);
    pedCore.translate(0, 1.91, 0);
    const pedCap = new THREE.BoxGeometry(3.02, 0.30, 3.02);
    pedCap.translate(0, 2.75, 0);
    stoneParts.push(oct1, oct2, pedBase, pedCore, pedCap);
    for (const sx of [-1.22, 1.22]) {
      for (const sz of [-1.22, 1.22]) {
        const pil = new THREE.BoxGeometry(0.42, 1.48, 0.42);
        pil.translate(sx, 1.90, sz);
        stoneParts.push(pil);
      }
    }
    const stoneMesh = new THREE.Mesh(this.safeMerge(stoneParts), matLib.getMaterial('stone_candi'));
    stoneMesh.castShadow = true;
    stoneMesh.receiveShadow = true;
    group.add(stoneMesh);

    const shaftParts: THREE.BufferGeometry[] = [];
    const shaftPlinth = new THREE.BoxGeometry(1.85, 0.54, 1.85);
    shaftPlinth.translate(0, 3.17, 0);
    const obelisk = new THREE.CylinderGeometry(0.66, 0.98, 5.45, 8);
    obelisk.translate(0, 6.16, 0);
    const crownBox = new THREE.BoxGeometry(1.62, 0.38, 1.62);
    crownBox.translate(0, 9.08, 0);
    const neck = new THREE.CylinderGeometry(0.44, 0.62, 0.78, 12);
    neck.translate(0, 9.66, 0);
    shaftParts.push(shaftPlinth, obelisk, crownBox, neck);
    const shaftMesh = new THREE.Mesh(
      this.safeMerge(shaftParts),
      matLib.getMaterial('plaster', { color: 0xf4f0e6, roughness: 0.78 })
    );
    shaftMesh.castShadow = true;
    shaftMesh.receiveShadow = true;
    group.add(shaftMesh);

    const goldParts: THREE.BufferGeometry[] = [];
    for (const [ry, rr] of [[3.55, 0.98], [5.40, 0.88], [7.25, 0.78], [8.85, 0.72]]) {
      const ring = new THREE.TorusGeometry(rr, 0.055, 8, 20);
      ring.rotateX(Math.PI / 2);
      ring.translate(0, ry, 0);
      goldParts.push(ring);
    }
    const lotus = new THREE.SphereGeometry(0.46, 14, 10);
    lotus.scale(1, 1.25, 1);
    lotus.translate(0, 10.60, 0);
    const spire = new THREE.ConeGeometry(0.26, 1.42, 12);
    spire.translate(0, 11.79, 0);
    goldParts.push(lotus, spire);
    const goldMat = matLib.getMaterial('gold_leaf', { color: 0xd9a83c, roughness: 0.28, metalness: 0.85 });
    const goldMesh = new THREE.Mesh(this.safeMerge(goldParts), goldMat);
    goldMesh.castShadow = true;
    group.add(goldMesh);

    const lampParts: THREE.BufferGeometry[] = [];
    for (const deg of [45, 135, 225, 315]) {
      const a = THREE.MathUtils.degToRad(deg);
      const lens = new THREE.CylinderGeometry(0.14, 0.14, 0.08, 10);
      lens.translate(Math.cos(a) * 2.15, 0.98, Math.sin(a) * 2.15);
      lampParts.push(lens);
    }
    const uplightMesh = new THREE.Mesh(
      this.safeMerge(lampParts),
      this.createHeroLampMaterial(matLib, 'hero_tugu_uplight_mat', 0xffe2a8, 0xffc66d)
    );
    uplightMesh.userData = { isNightGlow: true, nightColor: 0xffc66d };
    group.add(uplightMesh);
  }

  private static buildHeroGapuraNusantara(
    group: THREE.Group,
    _item: LandscapeItem,
    matLib: MaterialLibrary
  ): void {
    if (this.tryAttachBlenderHero(group, 'gapura_nusantara', 0xffb84d)) return;

    const stoneParts: THREE.BufferGeometry[] = [];
    const brickParts: THREE.BufferGeometry[] = [];
    const goldParts: THREE.BufferGeometry[] = [];
    const lampParts: THREE.BufferGeometry[] = [];

    for (const sx of [-3.25, 3.25]) {
      const p1 = new THREE.BoxGeometry(1.95, 0.44, 1.95);
      p1.translate(sx, 0.22, 0);
      const p2 = new THREE.BoxGeometry(1.65, 0.52, 1.65);
      p2.translate(sx, 0.70, 0);
      const cap = new THREE.BoxGeometry(1.85, 0.42, 1.80);
      cap.translate(sx, 4.32, 0);
      stoneParts.push(p1, p2, cap);

      const core = new THREE.BoxGeometry(1.32, 3.16, 1.32);
      core.translate(sx, 2.54, 0);
      brickParts.push(core);

      const lx = sx + (sx > 0 ? -0.80 : 0.80);
      const lan = new THREE.CylinderGeometry(0.15, 0.17, 0.36, 6);
      lan.translate(lx, 3.16, 0);
      lampParts.push(lan);
    }

    const lintel = new THREE.BoxGeometry(8.4, 0.52, 1.35);
    lintel.translate(0, 4.82, 0);
    stoneParts.push(lintel);

    const roofLower = new THREE.CylinderGeometry(2.8, 4.85, 0.94, 4);
    roofLower.rotateY(Math.PI / 4);
    roofLower.translate(0, 5.62, 0);
    const roofUpper = new THREE.ConeGeometry(2.65, 1.12, 4);
    roofUpper.rotateY(Math.PI / 4);
    roofUpper.translate(0, 6.65, 0);
    const roofMesh = new THREE.Mesh(
      this.safeMerge([roofLower, roofUpper]),
      matLib.getMaterial('roof_tile')
    );
    roofMesh.castShadow = true;
    roofMesh.receiveShadow = true;
    group.add(roofMesh);

    const signBoard = new THREE.Mesh(
      new THREE.BoxGeometry(3.52, 0.68, 1.42),
      matLib.getMaterial('dark_metal', { color: 0x0a2e5b, roughness: 0.40, metalness: 0.55 })
    );
    signBoard.position.set(0, 4.86, 0);
    signBoard.castShadow = true;
    group.add(signBoard);

    const finial = new THREE.ConeGeometry(0.16, 0.62, 10);
    finial.translate(0, 7.52, 0);
    goldParts.push(finial);
    const goldMesh = new THREE.Mesh(
      this.safeMerge(goldParts),
      matLib.getMaterial('gold_leaf', { color: 0xd9a83c, roughness: 0.28, metalness: 0.85 })
    );
    goldMesh.castShadow = true;
    group.add(goldMesh);

    const stoneMesh = new THREE.Mesh(this.safeMerge(stoneParts), matLib.getMaterial('stone_candi'));
    stoneMesh.castShadow = true;
    stoneMesh.receiveShadow = true;
    group.add(stoneMesh);

    const brickMesh = new THREE.Mesh(this.safeMerge(brickParts), matLib.getMaterial('brick'));
    brickMesh.castShadow = true;
    brickMesh.receiveShadow = true;
    group.add(brickMesh);

    const lampMesh = new THREE.Mesh(
      this.safeMerge(lampParts),
      this.createHeroLampMaterial(matLib, 'hero_gapura_lamp_mat', 0xffe4ad, 0xffb84d)
    );
    lampMesh.userData = { isNightGlow: true, nightColor: 0xffb84d };
    group.add(lampMesh);
  }

  private static buildHeroKiosAngkringan(
    group: THREE.Group,
    _item: LandscapeItem,
    matLib: MaterialLibrary
  ): void {
    if (this.tryAttachBlenderHero(group, 'kios_angkringan', 0xffae42)) return;

    const woodParts: THREE.BufferGeometry[] = [];
    const cartBody = new THREE.BoxGeometry(2.05, 0.68, 0.92);
    cartBody.translate(-0.35, 0.78, 0);
    const counterTop = new THREE.BoxGeometry(2.25, 0.08, 1.12);
    counterTop.translate(-0.35, 1.15, 0);
    const benchSeat = new THREE.BoxGeometry(2.35, 0.06, 0.36);
    benchSeat.translate(-0.22, 0.46, 0.96);
    woodParts.push(cartBody, counterTop, benchSeat);
    for (const lx of [-1.22, 0.0, 0.78]) {
      const leg = new THREE.BoxGeometry(0.07, 0.44, 0.32);
      leg.translate(lx, 0.22, 0.96);
      woodParts.push(leg);
    }
    for (const px of [-1.9, 1.85]) {
      for (const pz of [-0.98, 1.18]) {
        const post = new THREE.CylinderGeometry(0.04, 0.045, 2.34, 8);
        post.translate(px, 1.17, pz);
        woodParts.push(post);
      }
    }
    const woodMesh = new THREE.Mesh(this.safeMerge(woodParts), matLib.getMaterial('wood'));
    woodMesh.castShadow = true;
    woodMesh.receiveShadow = true;
    group.add(woodMesh);

    const tarpParts: THREE.BufferGeometry[] = [];
    const roofFront = new THREE.BoxGeometry(4.16, 0.06, 1.45);
    roofFront.rotateX(0.32);
    roofFront.translate(0, 2.42, 0.62);
    const roofBack = new THREE.BoxGeometry(4.16, 0.06, 1.35);
    roofBack.rotateX(-0.26);
    roofBack.translate(0, 2.48, -0.46);
    tarpParts.push(roofFront, roofBack);
    const tarpMesh = new THREE.Mesh(
      this.safeMerge(tarpParts),
      matLib.getMaterial('fabric', { color: 0x1e4072, roughness: 0.85 })
    );
    tarpMesh.castShadow = true;
    tarpMesh.receiveShadow = true;
    group.add(tarpMesh);

    const metalParts: THREE.BufferGeometry[] = [];
    for (const wz of [-0.54, 0.54]) {
      const wheel = new THREE.TorusGeometry(0.41, 0.032, 8, 16);
      wheel.translate(-0.73, 0.44, wz);
      metalParts.push(wheel);
    }
    const kettle = new THREE.CylinderGeometry(0.11, 0.14, 0.24, 12);
    kettle.translate(0.28, 1.38, 0.05);
    metalParts.push(kettle);
    const metalMesh = new THREE.Mesh(
      this.safeMerge(metalParts),
      matLib.getMaterial('dark_metal', { color: 0x8f5633, roughness: 0.35, metalness: 0.78 })
    );
    metalMesh.castShadow = true;
    group.add(metalMesh);

    const lampParts: THREE.BufferGeometry[] = [];
    for (const lx of [-0.55, 0.95]) {
      const bulb = new THREE.SphereGeometry(0.12, 10, 8);
      bulb.scale(1, 1.2, 1);
      bulb.translate(lx, 2.04, 0.22);
      lampParts.push(bulb);
    }
    const lampMesh = new THREE.Mesh(
      this.safeMerge(lampParts),
      this.createHeroLampMaterial(matLib, 'hero_angkringan_lamp_mat', 0xffe2a2, 0xffae42)
    );
    lampMesh.userData = { isNightGlow: true, nightColor: 0xffae42 };
    group.add(lampMesh);
  }

  private static buildHeroOrnateStreetLamp(
    group: THREE.Group,
    _item: LandscapeItem,
    matLib: MaterialLibrary
  ): void {
    if (this.tryAttachBlenderHero(group, 'ornate_street_lamp', 0xffcf7a)) return;

    const ironParts: THREE.BufferGeometry[] = [];
    const base = new THREE.CylinderGeometry(0.24, 0.34, 0.62, 8);
    base.translate(0, 0.31, 0);
    const shaft = new THREE.CylinderGeometry(0.085, 0.13, 3.72, 12);
    shaft.translate(0, 2.48, 0);
    const cap = new THREE.CylinderGeometry(0.18, 0.095, 0.28, 12);
    cap.translate(0, 4.46, 0);
    const arm = new THREE.BoxGeometry(1.94, 0.06, 0.06);
    arm.translate(0, 4.68, 0);
    ironParts.push(base, shaft, cap, arm);
    const ironMat = matLib.getMaterial('dark_metal', { color: 0x163829, roughness: 0.42, metalness: 0.72 });
    const ironMesh = new THREE.Mesh(this.safeMerge(ironParts), ironMat);
    ironMesh.castShadow = true;
    ironMesh.receiveShadow = true;
    group.add(ironMesh);

    const lampParts: THREE.BufferGeometry[] = [];
    for (const lx of [-0.94, 0.94]) {
      const glass = new THREE.CylinderGeometry(0.20, 0.15, 0.38, 6);
      glass.translate(lx, 4.34, 0);
      lampParts.push(glass);
    }
    const centerGlass = new THREE.CylinderGeometry(0.19, 0.14, 0.34, 6);
    centerGlass.translate(0, 5.02, 0);
    lampParts.push(centerGlass);
    const lampMesh = new THREE.Mesh(
      this.safeMerge(lampParts),
      this.createHeroLampMaterial(matLib, 'hero_ornate_lamp_mat', 0xffe8b6, 0xffcf7a)
    );
    lampMesh.userData = { isNightGlow: true, nightColor: 0xffcf7a };
    group.add(lampMesh);
  }
}
