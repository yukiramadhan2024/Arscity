import { RoofEquipmentBuilder } from './RoofEquipmentBuilder';
import * as THREE from 'three';
import { MaterialLibrary } from '../../materials/MaterialLibrary';
import { WasmCoreBridge } from '../../wasm/WasmCoreBridge';
import { WasmGeometryBridge } from '../../wasm/WasmGeometryBridge';

/**
 * RoofMeshBuilder - Modular builder for all architectural roof typologies:
 * Joglo, Limasan (Hip), Gable (Pelana), Sawtooth, Shed, Arched Vault, Butterfly, Flat.
 */
export class RoofMeshBuilder {
  private static sharedCeilingSoffitMat: THREE.Material | null = null;

  public static getSharedCeilingSoffitMaterial(): THREE.Material {
    if (!this.sharedCeilingSoffitMat) {
      const plasterMat = this.getMaterial('plaster', '#F7F6F2');
      const soffitMat = plasterMat.clone();
      soffitMat.side = THREE.DoubleSide;
      if (soffitMat instanceof THREE.MeshStandardMaterial) {
        soffitMat.color.setHex(0xf7f6f2);
        soffitMat.emissive.setHex(0x4a4843);
        soffitMat.emissiveIntensity = 0.38;
        soffitMat.roughness = 0.92;
        soffitMat.metalness = 0.0;
      }
      soffitMat.userData.isSharedMaterial = true;
      this.sharedCeilingSoffitMat = soffitMat;
    }
    return this.sharedCeilingSoffitMat;
  }

  private static getMaterial(name: string, fallbackColor?: string): THREE.Material {
    return MaterialLibrary.get(name) || MaterialLibrary.getInstance().getMaterial(name, {
      color: fallbackColor ? parseInt(fallbackColor.replace('#', '0x')) : 0xcccccc
    });
  }

  public static addBox(
    group: THREE.Group,
    w: number,
    h: number,
    d: number,
    x: number,
    y: number,
    z: number,
    mat: THREE.Material,
    rotX: number = 0,
    rotY: number = 0,
    rotZ: number = 0,
    castShadow: boolean = true
  ): THREE.Mesh {
    const geom = new THREE.BoxGeometry(w, h, d);
    MaterialLibrary.applyWorldScaleUVs(geom, 1.6);

    if (rotX || rotY || rotZ) {
      geom.rotateX(rotX);
      geom.rotateY(rotY);
      geom.rotateZ(rotZ);
    }
    geom.translate(x, y, z);
    const mesh = new THREE.Mesh(geom, mat);
    mesh.castShadow = castShadow;
    mesh.receiveShadow = true;
    group.add(mesh);
    return mesh;
  }

  /**
   * Adds a subtle procedural Contact AO overhang shadow band (15% - 22% darkening)
   * tucked cleanly beneath roof eaves so overhangs ground upper facades visually
   * without creating coplanar z-fighting faces.
   */
  public static addOverhangContactAO(
    group: THREE.Group,
    rw: number,
    rl: number,
    baseY: number,
    darkening: number = 0.19
  ): THREE.Mesh {
    const safeDarkening = THREE.MathUtils.clamp(darkening, 0.15, 0.22);
    const core = WasmCoreBridge.getShared();
    if (core && typeof core.exports.bld_build_roof_typology === 'function') {
      core.exports.bld_build_roof_typology(7, rw, rl, baseY, 0, 0, safeDarkening);
      const geom = WasmGeometryBridge.extractFromBuildingArena(core, 0, { includeColor: true, includeUv: false });
      if (geom) {
        const aoMat = MaterialLibrary.getInstance().getContactAOSkirtMaterial(safeDarkening);
        const mesh = new THREE.Mesh(geom, aoMat);
        mesh.name = 'OverhangContactAO';
        mesh.castShadow = false;
        mesh.receiveShadow = false;
        mesh.renderOrder = 1;
        mesh.userData = {
          isContactAOSkirt: true,
          contactAOZone: 'roof_overhang',
          aoDarkening: safeDarkening,
        };
        group.add(mesh);
        return mesh;
      }
    }

    const hwOuter = Math.max(0.8, rw * 0.5 - 0.06);
    const hlOuter = Math.max(0.8, rl * 0.5 - 0.06);
    const bandInset = Math.min(0.45, Math.min(hwOuter, hlOuter) * 0.22);
    const hwInner = Math.max(0.2, hwOuter - bandInset);
    const hlInner = Math.max(0.2, hlOuter - bandInset);
    const yOuter = baseY - 0.055;
    const yInner = baseY - 0.145; // Gentle underside bevel avoids coplanar soffits/walls

    const verts = new Float32Array([
      // +Z eave underside band
      -hwOuter, yOuter, hlOuter,   hwOuter, yOuter, hlOuter,   hwInner, yInner, hlInner,
      -hwOuter, yOuter, hlOuter,   hwInner, yInner, hlInner,  -hwInner, yInner, hlInner,
      // -Z eave underside band
       hwOuter, yOuter, -hlOuter, -hwOuter, yOuter, -hlOuter, -hwInner, yInner, -hlInner,
       hwOuter, yOuter, -hlOuter, -hwInner, yInner, -hlInner,  hwInner, yInner, -hlInner,
      // +X eave underside band
       hwOuter, yOuter, hlOuter,   hwOuter, yOuter, -hlOuter,  hwInner, yInner, -hlInner,
       hwOuter, yOuter, hlOuter,   hwInner, yInner, -hlInner,  hwInner, yInner, hlInner,
      // -X eave underside band
      -hwOuter, yOuter, -hlOuter, -hwOuter, yOuter, hlOuter,  -hwInner, yInner, hlInner,
      -hwOuter, yOuter, -hlOuter, -hwInner, yInner, hlInner,  -hwInner, yInner, -hlInner,
    ]);
    const geom = new THREE.BufferGeometry();
    geom.setAttribute('position', new THREE.BufferAttribute(verts, 3));
    geom.computeVertexNormals();
    MaterialLibrary.applyContactAOVertexColors(geom, {
      minY: yInner,
      fadeHeight: 0.35,
      darkening: safeDarkening,
    });
    const aoMat = MaterialLibrary.getInstance().getContactAOSkirtMaterial(safeDarkening);
    const mesh = new THREE.Mesh(geom, aoMat);
    mesh.name = 'OverhangContactAO';
    mesh.castShadow = false;
    mesh.receiveShadow = false;
    mesh.renderOrder = 1;
    mesh.userData = {
      isContactAOSkirt: true,
      contactAOZone: 'roof_overhang',
      aoDarkening: safeDarkening,
    };
    group.add(mesh);
    return mesh;
  }

  /**
   * True Tiered Joglo Roof: Rectangular Lower Emper (exact rw x rl footprint) +
   * Steep Center Brunjung Frustum + Recessed Carved Wood Lisplang + Terracotta Ridge & Bronze Mustaka Finial
   */
  public static buildJogloRoof(
    group: THREE.Group,
    rw: number,
    rl: number,
    roofBaseY: number,
    roofTileMat: THREE.Material,
    ridgeCapMat?: THREE.Material,
    finialMat?: THREE.Material,
    lisplangMat?: THREE.Material
  ): void {
    const teakMat = lisplangMat || this.getMaterial('wood_slat', '#451a03');
    const capMat = ridgeCapMat || this.getMaterial('roof_tile', '#9a3412');
    const crownMat =
      finialMat ||
      MaterialLibrary.getInstance().getPooledStandardMaterial(
        'prefab_joglo_mustaka_bronze',
        () =>
          new THREE.MeshStandardMaterial({
            color: 0x92400e,
            roughness: 0.45,
            metalness: 0.35,
          })
      );

    // Helper: builds an exact rectangular tapered roof tier (with underside soffit so looking up is solid)
    const buildRectFrustumTier = (
      bw: number,
      bl: number,
      tw: number,
      tl: number,
      y0: number,
      h: number
    ): THREE.Mesh => {
      const core = WasmCoreBridge.getShared();
      if (core && typeof core.exports.bld_build_frustum_tier === 'function') {
        core.exports.bld_build_frustum_tier(bw, bl, tw, tl, y0, h, 1, 0.18);
        const wGeom = WasmGeometryBridge.extractFromBuildingArena(core, 0, { includeColor: true, includeUv: true });
        if (wGeom) {
          const wMesh = new THREE.Mesh(wGeom, roofTileMat);
          wMesh.castShadow = true;
          wMesh.receiveShadow = true;
          return wMesh;
        }
      }

      const bx = bw * 0.5;
      const bz = bl * 0.5;
      const tx = tw * 0.5;
      const tz = tl * 0.5;
      const y1 = y0 + h;

      const positions: number[] = [];
      const uvs: number[] = [];

      const pushTri = (
        ax: number, ay: number, az: number, au: number, av: number,
        bxp: number, byp: number, bzp: number, bu: number, bv: number,
        cx: number, cy: number, cz: number, cu: number, cv: number
      ) => {
        positions.push(ax, ay, az, bxp, byp, bzp, cx, cy, cz);
        uvs.push(au, av, bu, bv, cu, cv);
      };

      const pushQuad = (
        p0: [number, number, number], u0: [number, number],
        p1: [number, number, number], u1: [number, number],
        p2: [number, number, number], u2: [number, number],
        p3: [number, number, number], u3: [number, number]
      ) => {
        pushTri(p0[0], p0[1], p0[2], u0[0], u0[1], p1[0], p1[1], p1[2], u1[0], u1[1], p2[0], p2[1], p2[2], u2[0], u2[1]);
        pushTri(p0[0], p0[1], p0[2], u0[0], u0[1], p2[0], p2[1], p2[2], u2[0], u2[1], p3[0], p3[1], p3[2], u3[0], u3[1]);
      };

      const slopeZ = Math.hypot(bz - tz, h) / 1.5;
      const slopeX = Math.hypot(bx - tx, h) / 1.5;
      const ubw = bw / 1.5;
      const utw = tw / 1.5;
      const ubl = bl / 1.5;
      const utl = tl / 1.5;

      // Exterior 4 slopes (CCW outward)
      // +Z Front slope
      pushQuad(
        [-bx, y0, bz], [0, 0],
        [bx, y0, bz], [ubw, 0],
        [tx, y1, tz], [(ubw + utw) * 0.5, slopeZ],
        [-tx, y1, tz], [(ubw - utw) * 0.5, slopeZ]
      );
      // -Z Back slope
      pushQuad(
        [bx, y0, -bz], [0, 0],
        [-bx, y0, -bz], [ubw, 0],
        [-tx, y1, -tz], [(ubw + utw) * 0.5, slopeZ],
        [tx, y1, -tz], [(ubw - utw) * 0.5, slopeZ]
      );
      // +X Right slope
      pushQuad(
        [bx, y0, bz], [0, 0],
        [bx, y0, -bz], [ubl, 0],
        [tx, y1, -tz], [(ubl + utl) * 0.5, slopeX],
        [tx, y1, tz], [(ubl - utl) * 0.5, slopeX]
      );
      // -X Left slope
      pushQuad(
        [-bx, y0, -bz], [0, 0],
        [-bx, y0, bz], [ubl, 0],
        [-tx, y1, tz], [(ubl + utl) * 0.5, slopeX],
        [-tx, y1, -tz], [(ubl - utl) * 0.5, slopeX]
      );

      // Top ridge closure plate (+Y)
      pushQuad(
        [-tx, y1, tz], [0, 0],
        [tx, y1, tz], [utw, 0],
        [tx, y1, -tz], [utw, utl],
        [-tx, y1, -tz], [0, utl]
      );

      // Interior underside slopes (reversed winding so First-Person inside Pendopo never sees invisible roof)
      pushQuad(
        [bx, y0, bz], [ubw, 0],
        [-bx, y0, bz], [0, 0],
        [-tx, y1, tz], [(ubw - utw) * 0.5, slopeZ],
        [tx, y1, tz], [(ubw + utw) * 0.5, slopeZ]
      );
      pushQuad(
        [-bx, y0, -bz], [ubw, 0],
        [bx, y0, -bz], [0, 0],
        [tx, y1, -tz], [(ubw - utw) * 0.5, slopeZ],
        [-tx, y1, -tz], [(ubw + utw) * 0.5, slopeZ]
      );
      pushQuad(
        [bx, y0, -bz], [ubl, 0],
        [bx, y0, bz], [0, 0],
        [tx, y1, tz], [(ubl - utl) * 0.5, slopeX],
        [tx, y1, -tz], [(ubl + utl) * 0.5, slopeX]
      );
      pushQuad(
        [-bx, y0, bz], [ubl, 0],
        [-bx, y0, -bz], [0, 0],
        [-tx, y1, -tz], [(ubl - utl) * 0.5, slopeX],
        [-tx, y1, tz], [(ubl + utl) * 0.5, slopeX]
      );

      const geom = new THREE.BufferGeometry();
      geom.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
      geom.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
      geom.computeVertexNormals();
      MaterialLibrary.applyContactAOVertexColors(geom, { minY: y0, fadeHeight: 0.35, darkening: 0.18 });
      const mesh = new THREE.Mesh(geom, roofTileMat);
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      return mesh;
    };

    // 1. 3D Profiled Carved Wood Lisplang Fascia Board Trim aligned around rw x rl eave perimeter
    const lisplangH = 0.22;
    const lisplangThick = 0.08;
    const lisplangY = roofBaseY + lisplangH * 0.35;
    this.addBox(group, rw, lisplangH, lisplangThick, 0, lisplangY, rl * 0.5 - lisplangThick * 0.5, teakMat, 0, 0, 0, false);
    this.addBox(group, rw, lisplangH, lisplangThick, 0, lisplangY, -rl * 0.5 + lisplangThick * 0.5, teakMat, 0, 0, 0, false);
    this.addBox(group, lisplangThick, lisplangH, rl, rw * 0.5 - lisplangThick * 0.5, lisplangY, 0, teakMat, 0, 0, 0, false);
    this.addBox(group, lisplangThick, lisplangH, rl, -rw * 0.5 + lisplangThick * 0.5, lisplangY, 0, teakMat, 0, 0, 0, false);
    // Secondary upper 3D lisplang crown molding profile aligned flush inside rw x rl
    this.addBox(group, rw, 0.06, 0.11, 0, lisplangY + lisplangH * 0.45, rl * 0.5 - 0.055, teakMat, 0, 0, 0, false);
    this.addBox(group, rw, 0.06, 0.11, 0, lisplangY + lisplangH * 0.45, -rl * 0.5 + 0.055, teakMat, 0, 0, 0, false);
    this.addBox(group, 0.11, 0.06, rl, rw * 0.5 - 0.055, lisplangY + lisplangH * 0.45, 0, teakMat, 0, 0, 0, false);
    this.addBox(group, 0.11, 0.06, rl, -rw * 0.5 + 0.055, lisplangY + lisplangH * 0.45, 0, teakMat, 0, 0, 0, false);

    // 2. Tier 1: Lower broad eave (Atap Emper) spanning exact [rw x rl]
    const minSpan = Math.min(rw, rl);
    const t1H = Math.max(1.05, Math.min(1.6, minSpan * 0.10));
    const t1TopW = Math.max(2.4, rw * 0.48);
    const t1TopL = Math.max(2.4, rl * 0.48);
    group.add(buildRectFrustumTier(rw, rl, t1TopW, t1TopL, roofBaseY, t1H));

    // 3D Stepped Tile Courses on Tier 1 (Emper)
    const t1Courses = 4;
    for (let c = 1; c < t1Courses; c++) {
      const f = c / t1Courses;
      const cw = THREE.MathUtils.lerp(rw, t1TopW, f);
      const cl = THREE.MathUtils.lerp(rl, t1TopL, f);
      const cy = roofBaseY + t1H * f + 0.02;
      this.addBox(group, cw, 0.045, 0.06, 0, cy, cl * 0.5, roofTileMat, 0, 0, 0, false);
      this.addBox(group, cw, 0.045, 0.06, 0, cy, -cl * 0.5, roofTileMat, 0, 0, 0, false);
      this.addBox(group, 0.06, 0.045, cl, cw * 0.5, cy, 0, roofTileMat, 0, 0, 0, false);
      this.addBox(group, 0.06, 0.045, cl, -cw * 0.5, cy, 0, roofTileMat, 0, 0, 0, false);
    }

    // Teak ring collar / tumpangsari eave trim at transition between Emper and Brunjung
    const neckY = roofBaseY + t1H - 0.04;
    const t2BaseW = t1TopW + 0.45;
    const t2BaseL = t1TopL + 0.45;
    this.addBox(group, t2BaseW, 0.14, 0.10, 0, neckY, t2BaseL * 0.5 - 0.04, teakMat, 0, 0, 0, false);
    this.addBox(group, t2BaseW, 0.14, 0.10, 0, neckY, -t2BaseL * 0.5 + 0.04, teakMat, 0, 0, 0, false);
    this.addBox(group, 0.10, 0.14, t2BaseL, t2BaseW * 0.5 - 0.04, neckY, 0, teakMat, 0, 0, 0, false);
    this.addBox(group, 0.10, 0.14, t2BaseL, -t2BaseW * 0.5 + 0.04, neckY, 0, teakMat, 0, 0, 0, false);

    // 3. Tier 2: Soaring Steep Brunjung Roof (trapezoidal pyramid proportional to plan)
    const t2H = Math.max(2.6, Math.min(4.2, minSpan * 0.24));
    const ridgeLong = rl >= rw;
    const ridgeSpan = Math.max(0.9, Math.abs(t2BaseL - t2BaseW) * 0.72 + Math.min(t2BaseW, t2BaseL) * 0.14);
    const t2TopW = ridgeLong ? 0.42 : ridgeSpan;
    const t2TopL = ridgeLong ? ridgeSpan : 0.42;
    const t2BaseY = roofBaseY + t1H - 0.06;
    group.add(buildRectFrustumTier(t2BaseW, t2BaseL, t2TopW, t2TopL, t2BaseY, t2H));

    // 3D Stepped Tile Courses on Tier 2 (Brunjung)
    const t2Courses = 5;
    for (let c = 1; c < t2Courses; c++) {
      const f = c / t2Courses;
      const cw = THREE.MathUtils.lerp(t2BaseW, t2TopW, f);
      const cl = THREE.MathUtils.lerp(t2BaseL, t2TopL, f);
      const cy = t2BaseY + t2H * f + 0.025;
      this.addBox(group, cw, 0.05, 0.065, 0, cy, cl * 0.5, roofTileMat, 0, 0, 0, false);
      this.addBox(group, cw, 0.05, 0.065, 0, cy, -cl * 0.5, roofTileMat, 0, 0, 0, false);
      this.addBox(group, 0.065, 0.05, cl, cw * 0.5, cy, 0, roofTileMat, 0, 0, 0, false);
      this.addBox(group, 0.065, 0.05, cl, -cw * 0.5, cy, 0, roofTileMat, 0, 0, 0, false);
    }

    // 4. 3D Terracotta Ridge Caps (Bumbungan wuwungan nok)
    const peakY = t2BaseY + t2H;
    this.addBox(group, t2TopW + 0.20, 0.24, t2TopL + 0.20, 0, peakY + 0.09, 0, capMat);

    // 5. Stepped Bronze / Terracotta Mustaka Ridge Finials (Crown molo)
    const moloLen = ridgeLong ? t2TopL + 0.36 : t2TopW + 0.36;
    const moloW = ridgeLong ? 0.26 : moloLen;
    const moloD = ridgeLong ? moloLen : 0.26;
    this.addBox(group, moloW, 0.16, moloD, 0, peakY + 0.24, 0, crownMat);

    // Twin traditional gable-end horn / makota finials at ridge ends
    if (ridgeLong) {
      this.addBox(group, 0.22, 0.34, 0.22, 0, peakY + 0.36, -t2TopL * 0.5, crownMat);
      this.addBox(group, 0.22, 0.34, 0.22, 0, peakY + 0.36, t2TopL * 0.5, crownMat);
    } else {
      this.addBox(group, 0.22, 0.34, 0.22, -t2TopW * 0.5, peakY + 0.36, 0, crownMat);
      this.addBox(group, 0.22, 0.34, 0.22, t2TopW * 0.5, peakY + 0.36, 0, crownMat);
    }
    // Center bronze mustaka cone finial
    const finialGeo = new THREE.ConeGeometry(0.18, 0.45, 8);
    finialGeo.translate(0, peakY + 0.54, 0);
    const finialMesh = new THREE.Mesh(finialGeo, crownMat);
    finialMesh.castShadow = true;
    group.add(finialMesh);

    this.addInteriorCeilingSoffit(group, rw, rl, roofBaseY);
    this.addOverhangContactAO(group, rw, rl, roofBaseY, 0.20);
  }

  /**
   * Limasan / Hip Roof (Modern Tropical Hip Roof with 3D Stepped Tile Courses, Ridge & Hip Caps, and Profiled Lisplang)
   */
  public static buildLimasanRoof(
    group: THREE.Group,
    rw: number,
    rl: number,
    baseY: number,
    roofH: number,
    roofMat: THREE.Material,
    lisplangMat?: THREE.Material,
    skipCeilingSoffit: boolean = false
  ): void {
    const halfW = rw * 0.5;
    const halfL = rl * 0.5;
    const ridgeLen = Math.max(0.5, rl - rw * 0.75);
    const halfR = ridgeLen * 0.5;
    const core = WasmCoreBridge.getShared();
    let mesh: THREE.Mesh;
    if (core && typeof core.exports.bld_build_roof_typology === 'function') {
      core.exports.bld_build_roof_typology(1, rw, rl, baseY, roofH, 0, 0.18);
      const wGeom = WasmGeometryBridge.extractFromBuildingArena(core, 0, { includeColor: true, includeUv: true });
      if (wGeom) {
        mesh = new THREE.Mesh(wGeom, roofMat);
        mesh.castShadow = true;
        mesh.receiveShadow = true;
        group.add(mesh);
      } else {
        mesh = new THREE.Mesh(new THREE.BufferGeometry(), roofMat);
      }
    } else {
      const slopeLenSide = Math.hypot(halfW, roofH);
      const slopeLenEnd = Math.hypot(halfL - halfR, roofH);

      const geom = new THREE.BufferGeometry();
      const verts = new Float32Array([
        // Left slope
        -halfW, baseY, -halfL,
        -halfW, baseY, halfL,
        0, baseY + roofH, halfR,

        -halfW, baseY, -halfL,
        0, baseY + roofH, halfR,
        0, baseY + roofH, -halfR,

        // Right slope
        halfW, baseY, -halfL,
        0, baseY + roofH, -halfR,
        0, baseY + roofH, halfR,

        halfW, baseY, -halfL,
        0, baseY + roofH, halfR,
        halfW, baseY, halfL,

        // Front slope
        -halfW, baseY, halfL,
        halfW, baseY, halfL,
        0, baseY + roofH, halfR,

        // Back slope
        -halfW, baseY, -halfL,
        halfW, baseY, -halfL,
        0, baseY + roofH, -halfR
      ]);

      const uScaleL = rl / 1.6;
      const vScaleS = slopeLenSide / 1.6;
      const uScaleW = rw / 1.6;
      const vScaleE = slopeLenEnd / 1.6;

      const uvs = new Float32Array([
        // Left slope
        0, 0,  uScaleL, 0,  uScaleL, vScaleS,
        0, 0,  uScaleL, vScaleS,  0, vScaleS,

        // Right slope
        0, vScaleS,  uScaleL, vScaleS,  uScaleL, 0,
        0, vScaleS,  uScaleL, 0,  0, 0,

        // Front slope
        0, 0,  uScaleW, 0,  uScaleW * 0.5, vScaleE,

        // Back slope
        0, 0,  uScaleW, 0,  uScaleW * 0.5, vScaleE
      ]);

      geom.setAttribute('position', new THREE.BufferAttribute(verts, 3));
      geom.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
      geom.computeVertexNormals();
      MaterialLibrary.applyContactAOVertexColors(geom, { minY: baseY, fadeHeight: 0.35, darkening: 0.18 });

      mesh = new THREE.Mesh(geom, roofMat);
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      group.add(mesh);
    }

    // 3D Stepped Tile Courses (Rusuk Baris Genteng 3D)
    const courses = 4;
    for (let c = 1; c < courses; c++) {
      const f = c / courses;
      const cw = THREE.MathUtils.lerp(rw, 0.12, f);
      const cl = THREE.MathUtils.lerp(rl, ridgeLen, f);
      const cy = baseY + roofH * f + 0.025;
      this.addBox(group, cw, 0.045, 0.06, 0, cy, cl * 0.5, roofMat, 0, 0, 0, false);
      this.addBox(group, cw, 0.045, 0.06, 0, cy, -cl * 0.5, roofMat, 0, 0, 0, false);
      this.addBox(group, 0.06, 0.045, cl, cw * 0.5, cy, 0, roofMat, 0, 0, 0, false);
      this.addBox(group, 0.06, 0.045, cl, -cw * 0.5, cy, 0, roofMat, 0, 0, 0, false);
    }

    // 3D Ridge Cap Beam (Bumbungan Utama Nok 3D)
    this.addBox(group, 0.26, 0.20, ridgeLen + 0.24, 0, baseY + roofH + 0.08, 0, roofMat);

    // 3D Profiled Lisplang Fascia Board (Two-tier 3D trim)
    const fasciaMat = lisplangMat || this.getMaterial('wood_slat', '#451a03');
    this.addBox(group, rw + 0.1, 0.20, 0.07, 0, baseY - 0.04, halfL, fasciaMat, 0, 0, 0, false);
    this.addBox(group, rw + 0.1, 0.20, 0.07, 0, baseY - 0.04, -halfL, fasciaMat, 0, 0, 0, false);
    this.addBox(group, 0.07, 0.20, rl + 0.1, halfW, baseY - 0.04, 0, fasciaMat, 0, 0, 0, false);
    this.addBox(group, 0.07, 0.20, rl + 0.1, -halfW, baseY - 0.04, 0, fasciaMat, 0, 0, 0, false);
    this.addBox(group, rw + 0.16, 0.06, 0.10, 0, baseY + 0.04, halfL + 0.02, fasciaMat, 0, 0, 0, false);
    this.addBox(group, rw + 0.16, 0.06, 0.10, 0, baseY + 0.04, -halfL - 0.02, fasciaMat, 0, 0, 0, false);
    this.addBox(group, 0.10, 0.06, rl + 0.16, halfW + 0.02, baseY + 0.04, 0, fasciaMat, 0, 0, 0, false);
    this.addBox(group, 0.10, 0.06, rl + 0.16, -halfW - 0.02, baseY + 0.04, 0, fasciaMat, 0, 0, 0, false);
    if (!skipCeilingSoffit) {
      this.addInteriorCeilingSoffit(group, rw, rl, baseY);
    }
    this.addOverhangContactAO(group, rw, rl, baseY, 0.19);
  }

  /**
   * Gable / Pelana Roof with 3D Stepped Tile Courses, 3D Ridge Cap Beam, and 3D Profiled Lisplang
   */
  public static buildGableRoof(
    group: THREE.Group,
    rw: number,
    rl: number,
    baseY: number,
    roofH: number,
    roofMat: THREE.Material,
    lisplangMat?: THREE.Material,
    skipCeilingSoffit: boolean = false
  ): void {
    const halfW = rw * 0.5;
    const halfL = rl * 0.5;
    const slopeLen = Math.hypot(halfW, roofH);

    const core = WasmCoreBridge.getShared();
    let mesh: THREE.Mesh;
    if (core && typeof core.exports.bld_build_roof_typology === 'function') {
      core.exports.bld_build_roof_typology(2, rw, rl, baseY, roofH, 0, 0.18);
      const wGeom = WasmGeometryBridge.extractFromBuildingArena(core, 0, { includeColor: true, includeUv: true });
      if (wGeom) {
        mesh = new THREE.Mesh(wGeom, roofMat);
        mesh.castShadow = true;
        mesh.receiveShadow = true;
        group.add(mesh);
      } else {
        mesh = new THREE.Mesh(new THREE.BufferGeometry(), roofMat);
      }
    } else {
      const geom = new THREE.BufferGeometry();
      const verts = new Float32Array([
        // Left slope
        -halfW, baseY, -halfL,
        -halfW, baseY, halfL,
        0, baseY + roofH, halfL,

        -halfW, baseY, -halfL,
        0, baseY + roofH, halfL,
        0, baseY + roofH, -halfL,

        // Right slope
        0, baseY + roofH, -halfL,
        0, baseY + roofH, halfL,
        halfW, baseY, halfL,

        0, baseY + roofH, -halfL,
        halfW, baseY, halfL,
        halfW, baseY, -halfL,

        // Front gable
        -halfW, baseY, halfL,
        halfW, baseY, halfL,
        0, baseY + roofH, halfL,

        // Back gable
        -halfW, baseY, -halfL,
        0, baseY + roofH, -halfL,
        halfW, baseY, -halfL
      ]);

      const uScaleL = rl / 1.6;
      const vScaleS = slopeLen / 1.6;
      const uScaleW = rw / 1.6;
      const vScaleH = roofH / 1.6;

      const uvs = new Float32Array([
        0, 0,  uScaleL, 0,  uScaleL, vScaleS,
        0, 0,  uScaleL, vScaleS,  0, vScaleS,
        0, vScaleS,  uScaleL, vScaleS,  uScaleL, 0,
        0, vScaleS,  uScaleL, 0,  0, 0,
        0, 0,  uScaleW, 0,  uScaleW * 0.5, vScaleH,
        0, 0,  uScaleW * 0.5, vScaleH,  uScaleW, 0
      ]);

      geom.setAttribute('position', new THREE.BufferAttribute(verts, 3));
      geom.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
      geom.computeVertexNormals();
      MaterialLibrary.applyContactAOVertexColors(geom, { minY: baseY, fadeHeight: 0.35, darkening: 0.18 });

      mesh = new THREE.Mesh(geom, roofMat);
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      group.add(mesh);
    }

    // 3D Stepped Tile Courses along Left & Right Slopes
    const courses = 4;
    for (let c = 1; c < courses; c++) {
      const f = c / courses;
      const cx = THREE.MathUtils.lerp(halfW, 0.06, f);
      const cy = baseY + roofH * f + 0.025;
      this.addBox(group, 0.06, 0.045, rl + 0.04, -cx, cy, 0, roofMat, 0, 0, 0, false);
      this.addBox(group, 0.06, 0.045, rl + 0.04, cx, cy, 0, roofMat, 0, 0, 0, false);
    }

    // 3D Ridge Cap Beam
    this.addBox(group, 0.26, 0.20, rl + 0.24, 0, baseY + roofH + 0.08, 0, roofMat);

    // 3D Profiled Lisplang & Sloped Gable Bargeboards
    const fasciaMat = lisplangMat || this.getMaterial('wood_slat', '#451a03');
    const slopeAngle = Math.atan2(roofH, halfW);
    this.addBox(group, 0.07, 0.20, rl + 0.14, -halfW, baseY - 0.04, 0, fasciaMat, 0, 0, 0, false);
    this.addBox(group, 0.07, 0.20, rl + 0.14, halfW, baseY - 0.04, 0, fasciaMat, 0, 0, 0, false);
    this.addBox(group, 0.10, 0.06, rl + 0.18, -halfW - 0.02, baseY + 0.04, 0, fasciaMat, 0, 0, 0, false);
    this.addBox(group, 0.10, 0.06, rl + 0.18, halfW + 0.02, baseY + 0.04, 0, fasciaMat, 0, 0, 0, false);
    // Front & back sloped bargeboards
    this.addBox(group, slopeLen + 0.12, 0.18, 0.08, -halfW * 0.5, baseY + roofH * 0.5, halfL + 0.02, fasciaMat, 0, 0, slopeAngle, false);
    this.addBox(group, slopeLen + 0.12, 0.18, 0.08, halfW * 0.5, baseY + roofH * 0.5, halfL + 0.02, fasciaMat, 0, 0, -slopeAngle, false);
    this.addBox(group, slopeLen + 0.12, 0.18, 0.08, -halfW * 0.5, baseY + roofH * 0.5, -halfL - 0.02, fasciaMat, 0, 0, slopeAngle, false);
    this.addBox(group, slopeLen + 0.12, 0.18, 0.08, halfW * 0.5, baseY + roofH * 0.5, -halfL - 0.02, fasciaMat, 0, 0, -slopeAngle, false);
    if (!skipCeilingSoffit) {
      this.addInteriorCeilingSoffit(group, rw, rl, baseY);
    }
    this.addOverhangContactAO(group, rw, rl, baseY, 0.19);
  }

  /**
   * Adds an opaque downward-facing matte plaster ceiling slab/soffit at the base of any pitched/curved roof
   * so standing on the top floor and looking up NEVER exposes sky, clouds, or floating pendant lamps.
   */
  public static addInteriorCeilingSoffit(
    group: THREE.Group,
    rw: number,
    rl: number,
    baseY: number
  ): THREE.Mesh {
    // Inset slightly inside roof eave overhang so ceiling slab never z-fights with exterior fascia or stone walls
    const slabW = Math.max(0.5, rw - 0.58);
    const slabL = Math.max(0.5, rl - 0.58);
    const slabThickness = 0.14;
    const soffitMat = this.getSharedCeilingSoffitMaterial();
    const slabGeo = new THREE.BoxGeometry(slabW, slabThickness, slabL);
    const slabMesh = new THREE.Mesh(slabGeo, soffitMat);
    slabMesh.position.set(0, baseY - slabThickness * 0.5 - 0.004, 0);
    slabMesh.receiveShadow = true;
    slabMesh.castShadow = false;
    slabMesh.name = 'RoofInteriorCeilingSlab';
    slabMesh.userData = {
      xrayRole: 'roof',
      surfaceType: 'ceiling',
      isFloorSlab: true,
      isRoofCeilingSlab: true,
    };
    group.add(slabMesh);
    return slabMesh;
  }

  /**
   * Sawtooth Industrial Roof
   */
  public static buildSawtoothRoof(
    group: THREE.Group,
    rw: number,
    rl: number,
    baseY: number,
    roofH: number,
    teethCount: number = 3,
    roofMat: THREE.Material,
    glassMat: THREE.Material
  ): void {
    const toothLen = rl / teethCount;
    const slopeLen = Math.hypot(toothLen, roofH);
    const angle = Math.atan2(roofH, toothLen);

    for (let t = 0; t < teethCount; t++) {
      const toothCenterZ = -rl * 0.5 + (t + 0.5) * toothLen;
      this.addBox(group, rw, 0.12, slopeLen, 0, baseY + roofH * 0.5, toothCenterZ, roofMat, -angle);
      this.addBox(group, rw * 0.95, roofH, 0.05, 0, baseY + roofH * 0.5, toothCenterZ + toothLen * 0.5, glassMat, 0, 0, 0, false);
    }
    this.addInteriorCeilingSoffit(group, rw, rl, baseY);
  }

  /**
   * Shed (Sandar) Roof
   */
  public static buildShedRoof(
    group: THREE.Group,
    rw: number,
    rl: number,
    baseY: number,
    roofH: number,
    roofMat: THREE.Material,
    lisplangMat?: THREE.Material
  ): void {
    const slopeLen = Math.hypot(rl, roofH);
    const angle = Math.atan2(roofH, rl);
    this.addBox(group, rw, 0.15, slopeLen, 0, baseY + roofH * 0.5 + 0.1, 0, roofMat, -angle);

    // 3D Ridge Cap at upper eave
    this.addBox(group, rw + 0.1, 0.16, 0.18, 0, baseY + roofH + 0.1, -rl * 0.5, roofMat);

    // Papan Lisplang
    const fasciaMat = lisplangMat || this.getMaterial('wood_slat', '#451a03');
    this.addBox(group, rw + 0.1, 0.18, 0.08, 0, baseY + 0.09, rl * 0.5, fasciaMat, 0, 0, 0, false);
    this.addInteriorCeilingSoffit(group, rw, rl, baseY);
    this.addOverhangContactAO(group, rw, rl, baseY, 0.18);
  }

  /**
   * Arched Vault Roof
   */
  public static buildArchedVaultRoof(
    group: THREE.Group,
    rw: number,
    rl: number,
    baseY: number,
    vaultH: number,
    roofMat: THREE.Material
  ): void {
    const segs = 8;
    const radius = rw * 0.55;
    const totalAngle = Math.PI * 0.7;
    const angleStep = totalAngle / segs;
    const startAngle = -totalAngle * 0.5;

    for (let i = 0; i < segs; i++) {
      const a = startAngle + (i + 0.5) * angleStep;
      const segW = (rw * 1.1) / segs;
      const px = Math.sin(a) * radius;
      const py = baseY + Math.cos(a) * vaultH;
      this.addBox(group, segW, 0.14, rl, px, py, 0, roofMat, 0, 0, -a);
    }
    this.addInteriorCeilingSoffit(group, rw, rl, baseY);
  }

  /**
   * Butterfly Roof
   */
  public static buildButterflyRoof(
    group: THREE.Group,
    rw: number,
    rl: number,
    baseY: number,
    roofH: number,
    roofMat: THREE.Material,
    lisplangMat?: THREE.Material
  ): void {
    const halfW = rw * 0.5;
    const slopeLen = Math.hypot(halfW, roofH);
    const angle = Math.atan2(roofH, halfW);

    this.addBox(group, slopeLen, 0.14, rl, -halfW * 0.5, baseY + roofH * 0.5, 0, roofMat, 0, 0, angle);
    this.addBox(group, slopeLen, 0.14, rl, halfW * 0.5, baseY + roofH * 0.5, 0, roofMat, 0, 0, -angle);

    const fasciaMat = lisplangMat || this.getMaterial('wood_slat', '#451a03');
    this.addBox(group, 0.08, 0.18, rl + 0.1, -halfW, baseY + roofH + 0.09, 0, fasciaMat, 0, 0, 0, false);
    this.addBox(group, 0.08, 0.18, rl + 0.1, halfW, baseY + roofH + 0.09, 0, fasciaMat, 0, 0, 0, false);
    this.addInteriorCeilingSoffit(group, rw, rl, baseY);
  }

  /**
   * Modern Flat Roof with Overhang
   */
  public static buildFlatRoofWithOverhang(
    group: THREE.Group,
    rw: number,
    rl: number,
    baseY: number,
    fasciaMat: THREE.Material,
    slabMat: THREE.Material
  ): void {
    RoofEquipmentBuilder.buildDetailedFlatRoof(group, rw, rl, baseY, {
      parapetHeight: 0.75,
      parapetThickness: 0.16,
      deckSurface: 'gravel',
      wallMat: fasciaMat,
      copingMat: fasciaMat,
      hasScuppers: true,
    });
    this.addOverhangContactAO(group, rw, rl, baseY, 0.18);
  }

  /**
   * Ultra-low-poly roof cap geometry for LOD2 massing shell (> 250m).
   * Generates a simple 6-8 triangle geometry to represent the building's silhouette.
   */
  public static buildSimplifiedRoofCap(
    w: number,
    l: number,
    roofH: number,
    roofType: string
  ): THREE.BufferGeometry {
    const isGable = roofType === 'gable' || roofType === 'pelana';
    const core = WasmCoreBridge.getShared();
    if (core && typeof core.exports.bld_build_roof_typology === 'function') {
      core.exports.bld_build_roof_typology(8, w, l, 0, roofH, isGable ? 1 : 0, 0);
      const wGeom = WasmGeometryBridge.extractFromBuildingArena(core, 0, { includeUv: true });
      if (wGeom) return wGeom;
    }

    const hw = w * 0.5 + 0.15;
    const hl = l * 0.5 + 0.15;
    const ridgeH = Math.max(0.8, roofH);

    const geom = new THREE.BufferGeometry();
    let positions: number[];
    let indices: number[];

    if (roofType === 'gable' || roofType === 'pelana') {
      positions = [
        0, ridgeH, -hl, // 0: ridge rear
        0, ridgeH, hl,  // 1: ridge front
        -hw, 0, -hl,    // 2: bottom left rear
        -hw, 0, hl,     // 3: bottom left front
        hw, 0, -hl,     // 4: bottom right rear
        hw, 0, hl,      // 5: bottom right front
      ];
      indices = [
        // Left slope
        2, 0, 3,  3, 0, 1,
        // Right slope
        0, 4, 1,  4, 5, 1,
        // Front gable
        1, 5, 3,
        // Back gable
        0, 2, 4,
      ];
    } else {
      // Hip / Limasan / Joglo
      const ridgeW = Math.max(0.4, w * 0.3);
      positions = [
        -ridgeW * 0.5, ridgeH, 0, // 0: ridge left
        ridgeW * 0.5, ridgeH, 0,  // 1: ridge right
        -hw, 0, -hl,              // 2: rear left
        hw, 0, -hl,               // 3: rear right
        hw, 0, hl,                // 4: front right
        -hw, 0, hl,               // 5: front left
      ];
      indices = [
        // Front slope
        5, 4, 0,  4, 1, 0,
        // Back slope
        2, 0, 3,  3, 0, 1,
        // Left hip
        2, 5, 0,
        // Right hip
        4, 3, 1,
      ];
    }

    geom.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    geom.setIndex(indices);
    geom.computeVertexNormals();
    return geom;
  }

  public static buildRoofGeometryViaWasm(
    roofStyleCode: number,
    width: number,
    depth: number,
    baseY: number = 0.0,
    overhang: number = 0.85,
    pitchDeg: number = 30.0,
    ridgeHeight: number = 0.0
  ): { geometry: THREE.BufferGeometry; peakY: number } | null {
    const inst = WasmCoreBridge.getShared();
    if (!inst || typeof inst.exports.roof_super_build !== 'function') {
      return null;
    }
    const ex = inst.exports;
    const totalIdx = ex.roof_super_build(roofStyleCode, width, depth, baseY, overhang, pitchDeg, ridgeHeight);
    const vCount = ex.roof_super_vert_count();
    if (totalIdx <= 0 || vCount <= 0) return null;

    const geom = new THREE.BufferGeometry();
    geom.setAttribute('position', new THREE.BufferAttribute(new Float32Array(inst.f32View(ex.roof_super_positions_ptr(), vCount * 3)), 3));
    geom.setAttribute('normal', new THREE.BufferAttribute(new Float32Array(inst.f32View(ex.roof_super_normals_ptr(), vCount * 3)), 3));
    geom.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(inst.f32View(ex.roof_super_uvs_ptr(), vCount * 2)), 2));
    geom.setAttribute('color', new THREE.BufferAttribute(new Float32Array(inst.f32View(ex.roof_super_colors_ptr(), vCount * 3)), 3));
    geom.setIndex(new THREE.BufferAttribute(new Uint32Array(inst.u32View(ex.roof_super_indices_ptr(), totalIdx)), 1));
    for (let r = 0; r < 4; r++) {
      const start = ex.roof_super_range_start(r);
      const count = ex.roof_super_range_count(r);
      if (count > 0) geom.addGroup(start, count, r);
    }
    geom.computeBoundingSphere();
    return { geometry: geom, peakY: ex.roof_super_peak_y() };
  }
}
