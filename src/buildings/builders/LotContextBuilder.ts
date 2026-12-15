import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { MaterialLibrary } from '../../materials/MaterialLibrary';
import { BuildingInstance } from '../PrefabTypes';
import type { RoadManager } from '../../roads/RoadManager';

export interface LotContextOptions {
  showParkedVehicles?: boolean;
  seed?: number;
  roadManager?: RoadManager;
}

export interface ForecourtExtent {
  categoryKind: 'commercial' | 'public' | 'residential';
  /** Inner paved apron/plaza/lot width */
  width: number;
  /** Full outer width including curbs, planter strips, or perimeter walls */
  outerWidth: number;
  /** Forward depth (+Z) from front building wall */
  depth: number;
  /** Center Z in building local space */
  zCenter: number;
  /** Forward-most local Z extent */
  frontEdgeZ: number;
}

/**
 * LotContextBuilder - Builds rich, functional ground surroundings around buildings
 * to prevent the "placed out of nowhere" (gedung ditaruh begitu saja) look.
 *
 * Provides:
 * - Commercial/Shophouse: Asphalt parking forecourts with white/yellow painted stall markings,
 *   concrete wheel stops (stoper roda), concrete curbs, drainage grates, and hedge buffers.
 * - Residential: Interlocking paving carports, front garden lawn with stepping stones,
 *   low boundary perimeter walls (0.8m) with concrete coping, and steel sliding gates.
 * - Public/Civic: Granite/concrete plaza forecourts with yellow tactile guiding lines,
 *   stainless inverted-U bicycle racks, and concrete planter islands.
 * - Soft contact shadow decals under all props and vehicles.
 * - Parked vehicles disabled by default (strictly follows rule: toggle OFF by default).
 */
export class LotContextBuilder {
  private static getMaterial(name: string, fallbackColor?: string): THREE.Material {
    return (
      MaterialLibrary.get(name) ||
      MaterialLibrary.getInstance().getMaterial(name, {
        color: fallbackColor ? parseInt(fallbackColor.replace('#', '0x')) : 0xcccccc,
      })
    );
  }

  private static createBoxGeometry(
    w: number,
    h: number,
    d: number,
    x: number,
    y: number,
    z: number,
    rotX: number = 0,
    rotY: number = 0,
    rotZ: number = 0
  ): THREE.BoxGeometry {
    const geom = new THREE.BoxGeometry(w, h, d);
    MaterialLibrary.applyWorldScaleUVs(geom, 2.0);
    if (rotX) geom.rotateX(rotX);
    if (rotY) geom.rotateY(rotY);
    if (rotZ) geom.rotateZ(rotZ);
    geom.translate(x, y, z);
    return geom;
  }

  private static createCylinderGeometry(
    rTop: number,
    rBottom: number,
    height: number,
    radialSegments: number,
    x: number,
    y: number,
    z: number,
    rotX: number = 0,
    rotY: number = 0,
    rotZ: number = 0
  ): THREE.CylinderGeometry {
    const geom = new THREE.CylinderGeometry(rTop, rBottom, height, radialSegments);
    MaterialLibrary.applyWorldScaleUVs(geom, 1.5);
    if (rotX) geom.rotateX(rotX);
    if (rotY) geom.rotateY(rotY);
    if (rotZ) geom.rotateZ(rotZ);
    geom.translate(x, y, z);
    return geom;
  }

  private static addMergedGeometries(
    group: THREE.Group,
    geoms: THREE.BufferGeometry[],
    mat: THREE.Material,
    castShadow: boolean = true,
    receiveShadow: boolean = true
  ): THREE.Mesh | null {
    if (geoms.length === 0) return null;
    if (geoms.length === 1) {
      const m = new THREE.Mesh(geoms[0], mat);
      m.castShadow = castShadow;
      m.receiveShadow = receiveShadow;
      group.add(m);
      return m;
    }
    const merged = mergeGeometries(geoms, false);
    if (merged) {
      geoms.forEach((g) => g.dispose());
      const m = new THREE.Mesh(merged, mat);
      m.castShadow = castShadow;
      m.receiveShadow = receiveShadow;
      group.add(m);
      return m;
    }
    const fallback = new THREE.Mesh(geoms[0], mat);
    fallback.castShadow = castShadow;
    fallback.receiveShadow = receiveShadow;
    group.add(fallback);
    return fallback;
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
    const geom = this.createBoxGeometry(w, h, d, x, y, z, rotX, rotY, rotZ);
    const mesh = new THREE.Mesh(geom, mat);
    mesh.castShadow = castShadow;
    mesh.receiveShadow = true;
    group.add(mesh);
    return mesh;
  }

  public static addCylinder(
    group: THREE.Group,
    rTop: number,
    rBottom: number,
    height: number,
    radialSegments: number,
    x: number,
    y: number,
    z: number,
    mat: THREE.Material,
    rotX: number = 0,
    rotY: number = 0,
    rotZ: number = 0,
    castShadow: boolean = true
  ): THREE.Mesh {
    const geom = this.createCylinderGeometry(rTop, rBottom, height, radialSegments, x, y, z, rotX, rotY, rotZ);
    const mesh = new THREE.Mesh(geom, mat);
    mesh.castShadow = castShadow;
    mesh.receiveShadow = true;
    group.add(mesh);
    return mesh;
  }

  /**
   * Soft Contact Shadow Blob Plane (Grounds props to the earth)
   */
  public static addContactShadow(
    group: THREE.Group,
    w: number,
    l: number,
    x: number,
    y: number,
    z: number,
    opacity: number = 0.65
  ): THREE.Mesh {
    const geom = new THREE.PlaneGeometry(w, l);
    geom.rotateX(-Math.PI * 0.5);
    geom.translate(x, y + 0.005, z);
    const mat = MaterialLibrary.getInstance().getMaterial('contact_shadow', { opacity });
    const mesh = new THREE.Mesh(geom, mat);
    mesh.receiveShadow = false;
    mesh.castShadow = false;
    group.add(mesh);
    return mesh;
  }

  private static localToWorldXZ(bld: BuildingInstance, lx: number, lz: number): [number, number] {
    if (!bld.position) return [lx, lz];
    const ry = bld.rotationY || 0;
    const cosR = Math.cos(ry);
    const sinR = Math.sin(ry);
    return [
      bld.position.x + lx * cosR + lz * sinR,
      bld.position.z - lx * sinR + lz * cosR,
    ];
  }

  /**
   * Positive when point is outside road asphaltHalfWidth + 2.0m clearance; negative if inside.
   */
  private static getMinRoadClearance(
    bld: BuildingInstance,
    lx: number,
    lz: number,
    roadManager?: RoadManager
  ): number {
    if (!roadManager?.getNearestRoadSample || !bld.position) return Infinity;
    const [wx, wz] = this.localToWorldXZ(bld, lx, lz);
    const sample = roadManager.getNearestRoadSample(new THREE.Vector2(wx, wz));
    if (!sample) return Infinity;
    const minAllowedDist = (sample.asphaltHalfWidth || 4.0) + 2.0;
    return sample.distance - minAllowedDist;
  }

  private static isRectClearOfRoad(
    bld: BuildingInstance,
    minX: number,
    maxX: number,
    minZ: number,
    maxZ: number,
    roadManager?: RoadManager
  ): boolean {
    if (!roadManager?.getNearestRoadSample || !bld.position) return true;
    const cx = (minX + maxX) * 0.5;
    const cz = (minZ + maxZ) * 0.5;
    const samplePts: [number, number][] = [
      [minX, minZ],
      [maxX, minZ],
      [minX, maxZ],
      [maxX, maxZ],
      [cx, maxZ],
      [cx, cz],
    ];
    for (const [px, pz] of samplePts) {
      if (this.getMinRoadClearance(bld, px, pz, roadManager) < 0) {
        return false;
      }
    }
    return true;
  }

  /**
   * Clips forward (+Z) forecourt/apron depth so no slab or grass enters < (asphaltHalfWidth + 2.0m)
   * of any RoadGraph centerline.
   */
  private static clipForecourtDepthToRoad(
    bld: BuildingInstance,
    halfWidth: number,
    desiredDepth: number,
    roadManager?: RoadManager
  ): number {
    if (!roadManager?.getNearestRoadSample || !bld.position || desiredDepth <= 0) {
      return desiredDepth;
    }
    const bldL = bld.length || 10;
    const isDepthClear = (d: number): boolean => {
      const zFront = bldL * 0.5 + d;
      const zMid = bldL * 0.5 + d * 0.5;
      for (const frac of [-1, -0.5, 0, 0.5, 1]) {
        const lx = halfWidth * frac;
        if (this.getMinRoadClearance(bld, lx, zFront, roadManager) < 0) return false;
        if (d > 0.25 && this.getMinRoadClearance(bld, lx, zMid, roadManager) < 0) return false;
      }
      return true;
    };

    if (isDepthClear(desiredDepth)) return desiredDepth;

    let lo = 0;
    let hi = desiredDepth;
    for (let i = 0; i < 10; i++) {
      const mid = (lo + hi) * 0.5;
      if (isDepthClear(mid)) {
        lo = mid;
      } else {
        hi = mid;
      }
    }
    return lo;
  }

  // =========================================================================
  // 1. COMMERCIAL & SHOPHOUSE PARKING FORECOURT
  // =========================================================================
  public static buildCommercialParkingLot(
    group: THREE.Group,
    bld: BuildingInstance,
    options: LotContextOptions = {}
  ): void {
    const bldW = Math.max(bld.width, bld.subParts?.podium_base?.partWidth ?? bld.width);
    const bldL = bld.length;
    const rawForecourtL = bld.apronDepth
      ? Math.max(4.0, bld.apronDepth)
      : Math.min(8.0, Math.max(5.0, bldL * 0.5));
    const forecourtL = this.clipForecourtDepthToRoad(bld, bldW * 0.5, rawForecourtL, options.roadManager);
    if (forecourtL < 0.8) return;

    // Fit curbs + apron strictly inside building footprint width (never protrude into adjacent roads/lots)
    const curbThick = Math.min(0.16, Math.max(0.08, bldW * 0.025));
    const forecourtW = Math.max(2.0, bldW - curbThick * 2);
    const forecourtZ = bldL * 0.5 + forecourtL * 0.5;

    const asphaltMat = this.getMaterial('asphalt');
    const curbMat = this.getMaterial('curb');
    const markingWhite = this.getMaterial('marking_white');
    const markingYellow = this.getMaterial('marking_yellow');
    const concreteMat = this.getMaterial('concrete_board');
    const darkMetal = this.getMaterial('dark_metal', '#1e293b');

    // A. Main Asphalt Parking Apron (Plat Aspal Pelataran Parkir) - items[0] in LotGroundBase
    this.addBox(group, forecourtW, 0.06, forecourtL, 0, 0.03, forecourtZ, asphaltMat, 0, 0, 0, false);

    // A2. Retaining Masonry Plinth underneath apron & flush side curbs (within bldW)
    const totalCommercialW = forecourtW + 2 * curbThick;
    this.buildForecourtRetainingTalud(
      group,
      bld,
      totalCommercialW,
      forecourtL,
      forecourtZ,
      bldL * 0.5 + forecourtL
    );

    // B. Flush Concrete Curbs (Kerb Beton Tepi) within building footprint (bottom inset below y=0 to avoid coplanar podium base Z-fighting)
    const curbH = 0.14;
    const curbEmbed = 0.012;
    const curbTotalH = curbH + curbEmbed;
    const curbCenterY = curbH * 0.5 - curbEmbed * 0.5;
    this.addMergedGeometries(group, [
      this.createBoxGeometry(curbThick, curbTotalH, forecourtL, -forecourtW * 0.5 - curbThick * 0.5, curbCenterY, forecourtZ),
      this.createBoxGeometry(curbThick, curbTotalH, forecourtL, forecourtW * 0.5 + curbThick * 0.5, curbCenterY, forecourtZ),
    ], curbMat, true, true);

    // C. Street-edge Drainage Gutter Grate (Saluran U-Ditch Tertutup Kisi Besi)
    const grateZ = bldL * 0.5 + forecourtL - 0.25;
    this.addBox(group, forecourtW, 0.03, 0.35, 0, 0.04, grateZ, darkMetal, 0, 0, 0, false);

    // D. Parking Stalls: Painted striping & Concrete Wheel Stops fitted cleanly inside forecourtW
    const stallW = 2.5;
    const stallL = Math.max(1.8, Math.min(4.8, forecourtL - 0.65));
    const usableStallW = Math.max(1.6, forecourtW - 0.9);
    const stallsCount = Math.max(1, Math.floor(usableStallW / stallW));
    const perStallW = usableStallW / stallsCount;
    const startX = -usableStallW * 0.5 + perStallW * 0.5;
    const stallCenterZ = bldL * 0.5 + stallL * 0.5 + 0.25;

    const lineThick = 0.10;
    const lineLen = Math.max(0.8, stallL - 0.35);
    const stopW = Math.min(1.8, Math.max(0.7, perStallW - 0.35));

    const dividerGeoms: THREE.BufferGeometry[] = [];
    const wheelStopGeoms: THREE.BufferGeometry[] = [];
    const yellowBandGeoms: THREE.BufferGeometry[] = [];

    for (let i = 0; i < stallsCount; i++) {
      const sx = startX + i * perStallW;

      if (i > 0) {
        const divX = sx - perStallW * 0.5;
        dividerGeoms.push(this.createBoxGeometry(lineThick, 0.01, lineLen, divX, 0.065, stallCenterZ));
      }

      const stopZ = bldL * 0.5 + Math.min(0.65, forecourtL * 0.25);
      wheelStopGeoms.push(this.createBoxGeometry(stopW, 0.12, 0.14, sx, 0.06 + 0.06, stopZ));
      const bandOffset = Math.min(0.45, stopW * 0.28);
      yellowBandGeoms.push(this.createBoxGeometry(0.22, 0.122, 0.142, sx - bandOffset, 0.06 + 0.06, stopZ));
      yellowBandGeoms.push(this.createBoxGeometry(0.22, 0.122, 0.142, sx + bandOffset, 0.06 + 0.06, stopZ));
      this.addContactShadow(group, Math.min(2.1, stopW + 0.3), 0.35, sx, 0.06, stopZ, 0.6);

      if (options.showParkedVehicles) {
        const seed = Math.abs((options.seed ?? 101) + i * 37);
        if ((stallsCount === 1 || seed % 3 !== 0) && forecourtL >= 4.4) {
          const carZ = stallCenterZ + 0.15;
          this.buildStylizedParkedCar(group, sx, 0.06, carZ, seed);
        }
      }
    }

    if (dividerGeoms.length === 0) {
      dividerGeoms.push(this.createBoxGeometry(lineThick, 0.01, lineLen, -usableStallW * 0.45, 0.065, stallCenterZ));
      dividerGeoms.push(this.createBoxGeometry(lineThick, 0.01, lineLen, usableStallW * 0.45, 0.065, stallCenterZ));
    }

    this.addMergedGeometries(group, dividerGeoms, markingWhite, false, true);
    this.addMergedGeometries(group, wheelStopGeoms, concreteMat, false, true);
    this.addMergedGeometries(group, yellowBandGeoms, markingYellow, false, true);

    // E. Compact Inset Trimmed Planter Hedges strictly inside commercial curb corners near building wall
    const hedgeMat = this.getMaterial('foliage', '#2d5a27');
    const insetW = Math.min(0.32, Math.max(0.18, forecourtW * 0.06));
    const insetL = Math.min(1.2, Math.max(0.45, forecourtL * 0.32));
    const insetX = forecourtW * 0.5 - insetW * 0.5 - 0.06;
    const insetZ = bldL * 0.5 + insetL * 0.5 + 0.15;
    this.addMergedGeometries(group, [
      this.createBoxGeometry(insetW, 0.26, insetL, -insetX, 0.06 + 0.13, insetZ),
      this.createBoxGeometry(insetW, 0.26, insetL, insetX, 0.06 + 0.13, insetZ),
    ], hedgeMat, false, true);
  }

  // =========================================================================
  // 2. RESIDENTIAL DRIVEWAY, CARPORT, GARDEN & PERIMETER WALL
  // =========================================================================
  public static buildResidentialDrivewayAndFence(
    group: THREE.Group,
    bld: BuildingInstance,
    options: LotContextOptions = {}
  ): void {
    const bldW = Math.max(bld.width, bld.subParts?.podium_base?.partWidth ?? bld.width);
    const bldL = bld.length;
    const rawLotFrontL = bld.apronDepth ? Math.max(3.5, bld.apronDepth) : 4.2;
    const lotFrontL = this.clipForecourtDepthToRoad(bld, bldW * 0.5, rawLotFrontL, options.roadManager);
    if (lotFrontL < 0.8) return;

    const wallThick = Math.min(0.14, Math.max(0.08, bldW * 0.025));
    const copingPad = 0.03;
    const totalW = Math.max(2.4, bldW - (wallThick + copingPad) * 2);
    const lotZ = bldL * 0.5 + lotFrontL * 0.5;

    const pavingMat = this.getMaterial('paving');
    const grassMat = this.getMaterial('grass');
    const wallMat = this.getMaterial('plaster', '#f8fafc');
    const plinthMat = this.getMaterial('stone_plinth', '#475569');
    const gateMat = this.getMaterial('dark_metal', '#1e293b');
    const stoneMat = this.getMaterial('stone_plinth', '#64748b');
    const isNoParkingPolicy = bld.userData?.parkingPolicy === 'none';

    // A. Carport / Driveway Interlock Paving (skipped when Parking Policy === 'none')
    const carportW = isNoParkingPolicy ? 0 : Math.min(totalW * 0.65, Math.max(2.2, totalW * 0.45));
    const carportX = totalW * 0.5 - carportW * 0.5;
    if (carportW > 0.2) {
      this.addBox(group, carportW, 0.03, lotFrontL, carportX, 0.015, lotZ, pavingMat, 0, 0, 0, false);
    }

    // A2. Retaining Masonry Plinth strictly within bldW
    const plinthWidth = Math.min(bldW, totalW + (wallThick + copingPad) * 2);
    const frontEdgeZ = bldL * 0.5 + lotFrontL;
    this.buildForecourtRetainingTalud(
      group,
      bld,
      plinthWidth,
      lotFrontL,
      lotZ,
      frontEdgeZ
    );

    // B. Front Garden Green Lawn - max 0.02m thick, inset away from walls/porch & roads
    const gardenW = isNoParkingPolicy ? totalW : Math.max(0.4, totalW - carportW - 0.20);
    const gardenX = isNoParkingPolicy ? 0 : -totalW * 0.5 + gardenW * 0.5;
    const insetLawnW = Math.max(0.3, gardenW - 0.24);
    const insetLawnL = Math.max(0.4, lotFrontL - 0.42);
    const insetLawnZ = bldL * 0.5 + 0.22 + insetLawnL * 0.5;
    const lawnClearOfRoad =
      insetLawnW >= 0.4 &&
      insetLawnL >= 0.6 &&
      this.isRectClearOfRoad(
        bld,
        gardenX - insetLawnW * 0.5,
        gardenX + insetLawnW * 0.5,
        insetLawnZ - insetLawnL * 0.5,
        insetLawnZ + insetLawnL * 0.5,
        options.roadManager
      );

    if (lawnClearOfRoad) {
      this.addBox(group, insetLawnW, 0.02, insetLawnL, gardenX, 0.01, insetLawnZ, grassMat, 0, 0, 0, false);
    } else {
      this.addBox(group, gardenW, 0.02, lotFrontL, gardenX, 0.01, lotZ, pavingMat, 0, 0, 0, false);
    }

    // Natural Andesite Stepping Stones inside inset garden strip (omitted/clamped so never > frontEdgeZ)
    if (lawnClearOfRoad && lotFrontL >= 1.2) {
      const stepStoneGeoms: THREE.BufferGeometry[] = [];
      const firstStepZ = bldL * 0.5 + 0.40;
      const lastStepZ = Math.max(firstStepZ, frontEdgeZ - 0.30);
      const stepSpan = Math.max(0, lastStepZ - firstStepZ);
      const stepCount = Math.max(2, Math.min(4, Math.floor(stepSpan / 0.75) + 1));
      for (let step = 0; step < stepCount; step++) {
        const stepZ = firstStepZ + step * (stepSpan / Math.max(1, stepCount - 1));
        stepStoneGeoms.push(this.createBoxGeometry(Math.min(0.60, gardenW * 0.65), 0.02, 0.36, gardenX, 0.02 + 0.01, stepZ));
        this.addContactShadow(group, Math.min(0.70, gardenW * 0.75), 0.44, gardenX, 0.02, stepZ, 0.45);
      }
      this.addMergedGeometries(group, stepStoneGeoms, stoneMat, false, true);
    }

    // C. Low Perimeter Masonry Wall with Coping Cap (Pagar Keliling 0.85m) strictly inside bldW
    const wallH = 0.85;
    const curbBaseH = 0.20;

    const leftX = -totalW * 0.5 - wallThick * 0.5;
    const rightX = totalW * 0.5 + wallThick * 0.5;
    const postW = 0.28;
    const frontWallZ = frontEdgeZ - postW * 0.5;
    const sideWallL = Math.max(0.2, lotFrontL - postW);
    const sideWallZ = bldL * 0.5 + sideWallL * 0.5;

    const plinthGeoms: THREE.BufferGeometry[] = [
      this.createBoxGeometry(wallThick, curbBaseH, sideWallL, leftX, curbBaseH * 0.5, sideWallZ),
      this.createBoxGeometry(wallThick + copingPad, 0.05, sideWallL, leftX, wallH + 0.025, sideWallZ),
      this.createBoxGeometry(wallThick, curbBaseH, sideWallL, rightX, curbBaseH * 0.5, sideWallZ),
      this.createBoxGeometry(wallThick + copingPad, 0.05, sideWallL, rightX, wallH + 0.025, sideWallZ),
    ];

    const wallGeoms: THREE.BufferGeometry[] = [
      this.createBoxGeometry(wallThick - 0.02, wallH - curbBaseH, sideWallL, leftX, curbBaseH + (wallH - curbBaseH) * 0.5, sideWallZ),
      this.createBoxGeometry(wallThick - 0.02, wallH - curbBaseH, sideWallL, rightX, curbBaseH + (wallH - curbBaseH) * 0.5, sideWallZ),
    ];
    if (isNoParkingPolicy) {
      // Open centered pedestrian walkway (1.4m) with lush garden low wall flanks on both sides
      const pedOpen = Math.min(1.4, totalW * 0.35);
      const pedPostW = postW * 0.75;
      const wingOuterX = totalW * 0.5 + wallThick;
      const wingInnerX = pedOpen * 0.5 + pedPostW * 0.5;
      const wingW = Math.max(0.2, wingOuterX - wingInnerX);
      const wingCenterAbsX = (wingInnerX + wingOuterX) * 0.5;
      plinthGeoms.push(
        this.createBoxGeometry(wingW, 0.05, wallThick + copingPad, -wingCenterAbsX, wallH + 0.025, frontWallZ),
        this.createBoxGeometry(wingW, 0.05, wallThick + copingPad, wingCenterAbsX, wallH + 0.025, frontWallZ)
      );
      this.addMergedGeometries(group, plinthGeoms, plinthMat, true, true);
      wallGeoms.push(
        this.createBoxGeometry(wingW, wallH, wallThick, -wingCenterAbsX, wallH * 0.5, frontWallZ),
        this.createBoxGeometry(wingW, wallH, wallThick, wingCenterAbsX, wallH * 0.5, frontWallZ)
      );
      this.addMergedGeometries(group, wallGeoms, wallMat, true, true);
      const pedLeftX = -pedOpen * 0.5;
      const pedRightX = pedOpen * 0.5;
      this.addBox(group, pedPostW, wallH + 0.2, pedPostW, pedLeftX, (wallH + 0.2) * 0.5, frontWallZ, plinthMat);
      this.addBox(group, pedPostW, wallH + 0.2, pedPostW, pedRightX, (wallH + 0.2) * 0.5, frontWallZ, plinthMat);
    } else {
      // Gate Posts (Pilar Pagar) clamped inside bldW and <= frontEdgeZ
      const leftPostX = Math.max(-bldW * 0.5 + postW * 0.5, carportX - carportW * 0.5);
      const rightPostX = Math.min(bldW * 0.5 - postW * 0.5, carportX + carportW * 0.5);
      const frontLeftEdge = -totalW * 0.5 - wallThick;
      const frontRightEdge = Math.max(frontLeftEdge + 0.2, leftPostX - postW * 0.5);
      const frontSpanW = frontRightEdge - frontLeftEdge;
      const frontSpanCenterX = (frontLeftEdge + frontRightEdge) * 0.5;

      plinthGeoms.push(this.createBoxGeometry(frontSpanW, 0.05, wallThick + copingPad, frontSpanCenterX, wallH + 0.025, frontWallZ));
      this.addMergedGeometries(group, plinthGeoms, plinthMat, true, true);

      wallGeoms.push(this.createBoxGeometry(frontSpanW, wallH, wallThick, frontSpanCenterX, wallH * 0.5, frontWallZ));
      this.addMergedGeometries(group, wallGeoms, wallMat, true, true);

      this.addBox(group, postW, wallH + 0.3, postW, leftPostX, (wallH + 0.3) * 0.5, frontWallZ, plinthMat);
      this.addBox(group, postW, wallH + 0.3, postW, rightPostX, (wallH + 0.3) * 0.5, frontWallZ, plinthMat);

      // Sliding Iron Vehicle Gate + vertical iron pickets (consolidated into 1 mesh)
      const gateW = Math.max(0.8, rightPostX - leftPostX - 0.15);
      const gateCenterX = (leftPostX + rightPostX) * 0.5;
      const gateH = 1.1;
      const gateGeoms: THREE.BufferGeometry[] = [
        this.createBoxGeometry(gateW, 0.04, 0.04, gateCenterX, gateH * 0.5, frontWallZ + 0.04),
      ];
      for (let gx = -gateW * 0.45; gx <= gateW * 0.45; gx += 0.22) {
        gateGeoms.push(this.createBoxGeometry(0.02, gateH, 0.02, gateCenterX + gx, gateH * 0.5, frontWallZ + 0.04));
      }
      this.addMergedGeometries(group, gateGeoms, gateMat, false, true);
    }
  }

  // =========================================================================
  // 3. PUBLIC & CIVIC PLAZA FORECOURT
  // =========================================================================
  public static buildPublicPlazaForecourt(
    group: THREE.Group,
    bld: BuildingInstance,
    options: LotContextOptions = {}
  ): void {
    const bldW = bld.width;
    const bldL = bld.length;
    const rawPlazaL = Math.min(8.0, Math.max(5.0, bldL * 0.45));
    const plazaL = this.clipForecourtDepthToRoad(bld, bldW * 0.5, rawPlazaL, options.roadManager);
    if (plazaL < 0.8) return;

    const curbThick = Math.min(0.16, Math.max(0.08, bldW * 0.025));
    const plazaW = Math.max(2.4, bldW - curbThick * 2);
    const plazaZ = bldL * 0.5 + plazaL * 0.5;

    const pavingMat = this.getMaterial('paving');
    const tactileMat = this.getMaterial('plaster', '#f59e0b'); // Yellow tactile guiding tiles
    const curbMat = this.getMaterial('curb');
    const steelMat = this.getMaterial('galvanized_steel', '#94a3b8');
    const concreteMat = this.getMaterial('concrete_board');
    const foliageMat = this.getMaterial('foliage', '#2d5a27');

    // A. Main Interlocking Paver Plaza Slab - items[0] in LotGroundBase
    this.addBox(group, plazaW, 0.06, plazaL, 0, 0.03, plazaZ, pavingMat, 0, 0, 0, false);

    // A2. Retaining Masonry Plinth strictly within bldW
    this.buildForecourtRetainingTalud(group, bld, plazaW + curbThick * 2, plazaL, plazaZ, bldL * 0.5 + plazaL);

    // B. Tactile Guiding Tiles (Jalur Pemandu Difabel Kuning) leading to entrance
    this.addBox(group, 0.40, 0.01, Math.max(0.6, plazaL - 0.6), 0, 0.065, plazaZ, tactileMat, 0, 0, 0, false);

    // C. Stainless Inverted-U Bicycle Parking Racks (Rak Sepeda) inside plazaW
    const bikeX = Math.max(-plazaW * 0.5 + 0.55, -plazaW * 0.34);
    const bikeGeoms: THREE.BufferGeometry[] = [];
    const rackSpan = Math.min(1.2, Math.max(0.4, plazaL * 0.3));
    for (let b = -rackSpan; b <= rackSpan; b += 0.8) {
      const bz = plazaZ + b;
      bikeGeoms.push(this.createCylinderGeometry(0.025, 0.025, 0.85, 8, bikeX - 0.3, 0.06 + 0.425, bz));
      bikeGeoms.push(this.createCylinderGeometry(0.025, 0.025, 0.85, 8, bikeX + 0.3, 0.06 + 0.425, bz));
      bikeGeoms.push(this.createBoxGeometry(0.60, 0.05, 0.05, bikeX, 0.06 + 0.85, bz));
      this.addContactShadow(group, 0.85, 0.35, bikeX, 0.06, bz, 0.5);
    }
    this.addMergedGeometries(group, bikeGeoms, steelMat, false, true);

    // D. Raised Concrete Planter Islands inside plazaW
    const planterW = Math.min(1.5, Math.max(0.6, plazaW * 0.20));
    const planterL = Math.min(2.6, Math.max(0.8, plazaL * 0.52));
    const planterX = Math.min(plazaW * 0.5 - planterW * 0.5 - 0.25, plazaW * 0.34);
    const planterH = 0.50;

    if (plazaW >= 4.2) {
      this.addBox(group, planterW, planterH, planterL, planterX, 0.06 + planterH * 0.5, plazaZ, concreteMat);
      this.addBox(group, planterW + 0.12, 0.06, planterL + 0.12, planterX, 0.06 + planterH + 0.03, plazaZ, this.getMaterial('wood_slat', '#78350f'), 0, 0, 0, false);
      this.addBox(group, planterW - 0.24, 0.30, planterL - 0.24, planterX, 0.06 + planterH + 0.18, plazaZ, foliageMat, 0, 0, 0, false);
      this.addContactShadow(group, planterW + 0.4, planterL + 0.4, planterX, 0.06, plazaZ, 0.65);
    }

    // E. Perimeter Curbs within building footprint
    const curbH = 0.14;
    this.addMergedGeometries(group, [
      this.createBoxGeometry(curbThick, curbH, plazaL, -plazaW * 0.5 - curbThick * 0.5, curbH * 0.5, plazaZ),
      this.createBoxGeometry(curbThick, curbH, plazaL, plazaW * 0.5 + curbThick * 0.5, curbH * 0.5, plazaZ),
    ], curbMat, true, true);
  }

  // =========================================================================
  // 4. LOW-POLY STYLIZED PARKED VEHICLE (Strictly for optional vehicle toggle)
  // =========================================================================
  private static buildStylizedParkedCar(
    group: THREE.Group,
    x: number,
    y: number,
    z: number,
    seed: number
  ): void {
    const CAR_COLORS = ['#f8fafc', '#1e293b', '#94a3b8', '#b91c1c', '#0369a1', '#78350f'];
    const colIdx = seed % CAR_COLORS.length;
    const bodyMat = this.getMaterial('plaster', CAR_COLORS[colIdx]);
    const glassMat = this.getMaterial('glass');
    const tireMat = this.getMaterial('dark_metal', '#18181b');

    const carW = 1.8;
    const carL = 4.2;
    const carH = 1.4;

    // Soft contact shadow under car
    this.addContactShadow(group, 2.4, 4.6, x, y, z, 0.75);

    // Lower Chassis & Body
    this.addBox(group, carW, 0.55, carL, x, y + 0.45, z, bodyMat);

    // Cabin Greenhouse & Glass
    this.addBox(group, carW * 0.88, 0.55, carL * 0.55, x, y + 0.55 + 0.35, z - 0.2, glassMat);

    // Wheels (4 tires)
    const wheelR = 0.30;
    const wheelThick = 0.22;
    const trackW = carW * 0.5;
    const wheelBaseZ = carL * 0.32;

    [
      { wx: -trackW, wz: -wheelBaseZ },
      { wx: trackW, wz: -wheelBaseZ },
      { wx: -trackW, wz: wheelBaseZ },
      { wx: trackW, wz: wheelBaseZ },
    ].forEach(({ wx, wz }) => {
      this.addCylinder(group, wheelR, wheelR, wheelThick, 12, x + wx, y + wheelR, z + wz, tireMat, 0, 0, Math.PI * 0.5);
    });
  }

  // =========================================================================
  // 5. MASTER ENTRY POINT: ATTACH LOT GROUND CONTEXT
  // =========================================================================
  public static attachLotGroundContext(
    group: THREE.Group,
    building: BuildingInstance,
    options: LotContextOptions = {}
  ): void {
    if (group.getObjectByName('LotGroundContextGroup')) return;

    const contextGroup = new THREE.Group();
    contextGroup.name = 'LotGroundContextGroup';

    const baseGroup = new THREE.Group();
    baseGroup.name = 'LotGroundBase';
    contextGroup.add(baseGroup);

    const detailGroup = new THREE.Group();
    detailGroup.name = 'LotDetailProps';
    contextGroup.add(detailGroup);

    const { isCommercial, isPublic, isResidential } = this.classifyLotCategory(building);

    const tempGroup = new THREE.Group();
    if (isCommercial && !isPublic) {
      this.buildCommercialParkingLot(tempGroup, building, options);
    } else if (isPublic) {
      this.buildPublicPlazaForecourt(tempGroup, building, options);
    } else if (isResidential) {
      this.buildResidentialDrivewayAndFence(tempGroup, building, options);
    } else {
      this.buildCommercialParkingLot(tempGroup, building, options);
    }

    const items = [...tempGroup.children];
    if (items.length > 0) {
      baseGroup.add(items[0]);
      for (let i = 1; i < items.length; i++) {
        detailGroup.add(items[i]);
      }
    } else {
      detailGroup.add(new THREE.Group());
    }

    group.add(contextGroup);
  }

  /**
   * Builds a solid concrete/stone retaining plinth underneath forecourt slabs so steep hillsides
   * never leave parking aprons, planting strips, gardens, or plazas floating in mid-air,
   * plus stepped concrete front entry stairs when the front lot sits above downhill terrain.
   */
  private static buildForecourtRetainingTalud(
    group: THREE.Group,
    bld: BuildingInstance,
    totalWidth: number,
    totalDepth: number,
    centerZ: number,
    frontEdgeZ: number
  ): void {
    const skirtDepth = Math.max(1.2, Number(bld.userData?.forecourtSkirtDepth) || (bld.foundationSkirtDepth ?? 1.5));
    const taludMatName = bld.wallMaterial === 'brick' ? 'brick' : 'concrete';
    const taludMat = this.getMaterial(taludMatName);

    const skirtW = Math.max(0.4, totalWidth - 0.06);
    const skirtD = Math.max(0.4, totalDepth - 0.06);
    const skirtGeo = new THREE.BoxGeometry(skirtW, skirtDepth, skirtD);
    MaterialLibrary.applyWorldScaleUVs(skirtGeo, 3.0);
    MaterialLibrary.applyBakedVertexAO(skirtGeo, { minY: -skirtDepth * 0.5, fadeHeight: skirtDepth * 0.85, baseOcclusion: 0.45 });
    const skirtMesh = new THREE.Mesh(skirtGeo, taludMat);
    skirtMesh.name = 'LotRetainingSkirt';
    skirtMesh.position.set(0, -skirtDepth * 0.5 - 0.005, centerZ);
    skirtMesh.castShadow = true;
    skirtMesh.receiveShadow = true;
    group.add(skirtMesh);

    const frontDrop = Math.max(0, Number(bld.userData?.frontDropM) || 0);
    if (frontDrop > 0.25) {
      const dropClamp = Math.min(frontDrop, Math.max(0.4, skirtDepth - 0.15), 2.4);
      const stepCount = Math.min(9, Math.max(2, Math.ceil(dropClamp / 0.22)));
      const stepRise = dropClamp / stepCount;
      const stepRun = 0.34;
      const stepWidth = Math.min(3.2, totalWidth * 0.42);
      const stepMat = this.getMaterial('curb');
      const stepGeoms: THREE.BufferGeometry[] = [];
      for (let s = 0; s < stepCount; s++) {
        const hRemain = dropClamp - s * stepRise;
        const sz = frontEdgeZ + (s + 0.5) * stepRun;
        stepGeoms.push(
          this.createBoxGeometry(stepWidth, hRemain, stepRun + 0.02, 0, -dropClamp + hRemain * 0.5 + 0.02, sz)
        );
      }
      const stairsMesh = this.addMergedGeometries(group, stepGeoms, stepMat, true, true);
      if (stairsMesh) {
        stairsMesh.name = 'LotRetainingSteps';
      }
    }
  }

  public static classifyLotCategory(building: BuildingInstance): {
    isCommercial: boolean;
    isPublic: boolean;
    isResidential: boolean;
  } {
    const cat = (building.category || '').toLowerCase();
    const preset = (building.presetKey || '').toLowerCase();

    const isCommercial =
      cat === 'commercial' ||
      cat === 'perdagangan_jasa' ||
      cat === 'kuliner_kafe' ||
      cat === 'mall_ritel' ||
      preset.includes('ruko') ||
      preset.includes('minimarket') ||
      preset.includes('retail') ||
      preset.includes('office') ||
      preset.includes('cafe') ||
      preset.includes('resto');

    const isPublic =
      cat === 'public' ||
      cat === 'pemerintahan_keamanan' ||
      cat === 'pendidikan' ||
      cat === 'kesehatan' ||
      cat === 'ibadah_budaya' ||
      cat === 'publik_hijau' ||
      preset.includes('school') ||
      preset.includes('puskesmas') ||
      preset.includes('hall') ||
      preset.includes('mosque') ||
      preset.includes('masjid') ||
      preset.includes('pendopo') ||
      preset.includes('temple') ||
      preset.includes('cathedral') ||
      preset.includes('vihara') ||
      preset.includes('klenteng') ||
      preset.includes('monument') ||
      (preset.includes('joglo') && cat !== 'residential' && cat !== 'hunian');

    const isResidential =
      cat === 'residential' ||
      cat === 'hunian' ||
      preset.includes('house') ||
      preset.includes('villa') ||
      preset.includes('apartment') ||
      (preset.includes('joglo') && !isPublic);

    return { isCommercial, isPublic, isResidential };
  }

  /**
   * Computes canonical forward (+Z) forecourt dimensions matching buildCommercialParkingLot,
   * buildPublicPlazaForecourt, and buildResidentialDrivewayAndFence.
   */
  public static getForecourtDimensions(building: BuildingInstance): ForecourtExtent {
    const bldW = Math.max(building.width, building.subParts?.podium_base?.partWidth ?? building.width);
    const bldL = building.length || 10;
    const { isCommercial, isPublic, isResidential } = this.classifyLotCategory(building);
    const curbThick = Math.min(0.16, Math.max(0.08, bldW * 0.025));

    if (isCommercial && !isPublic) {
      const depth = building.apronDepth
        ? Math.max(4.0, building.apronDepth)
        : Math.min(8.0, Math.max(5.0, bldL * 0.5));
      const width = Math.max(2.0, bldW - curbThick * 2);
      const outerWidth = Math.min(bldW, width + 2 * curbThick);
      return {
        categoryKind: 'commercial',
        width,
        outerWidth,
        depth,
        zCenter: bldL * 0.5 + depth * 0.5,
        frontEdgeZ: bldL * 0.5 + depth,
      };
    }
    if (isPublic) {
      const depth = Math.min(8.0, Math.max(5.0, bldL * 0.45));
      const width = Math.max(2.4, bldW - curbThick * 2);
      const outerWidth = Math.min(bldW, width + 2 * curbThick);
      return {
        categoryKind: 'public',
        width,
        outerWidth,
        depth,
        zCenter: bldL * 0.5 + depth * 0.5,
        frontEdgeZ: bldL * 0.5 + depth,
      };
    }
    if (isResidential) {
      const wallThick = Math.min(0.14, Math.max(0.08, bldW * 0.025));
      const copingPad = 0.03;
      const depth = building.apronDepth ? Math.max(3.5, building.apronDepth) : 4.2;
      const width = Math.max(2.4, bldW - (wallThick + copingPad) * 2);
      const outerWidth = Math.min(bldW, width + (wallThick + copingPad) * 2);
      return {
        categoryKind: 'residential',
        width,
        outerWidth,
        depth,
        zCenter: bldL * 0.5 + depth * 0.5,
        frontEdgeZ: bldL * 0.5 + depth,
      };
    }

    const depth = building.apronDepth
      ? Math.max(4.0, building.apronDepth)
      : Math.min(8.0, Math.max(5.0, bldL * 0.5));
    const width = Math.max(2.0, bldW - curbThick * 2);
    return {
      categoryKind: 'commercial',
      width,
      outerWidth: Math.min(bldW, width + 2 * curbThick),
      depth,
      zCenter: bldL * 0.5 + depth * 0.5,
      frontEdgeZ: bldL * 0.5 + depth,
    };
  }
}

