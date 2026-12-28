import * as THREE from 'three';
import { MaterialLibrary } from '../../materials/MaterialLibrary';
import { TectonicComponents } from '../TectonicComponents';
import { RoofMeshBuilder } from './RoofMeshBuilder';
import { SubQuadWallBuilder } from '../SubQuadWallBuilder';
import { InteriorMeshBuilder } from '../InteriorMeshBuilder';
import type { StairwellSpec } from '../PrefabTypes';
import type { WallOpening } from '../CustomBuildingModel';

/**
 * FacadeMeshBuilder - Modular builder for building facades, hollow perimeter shells,
 * window assemblies, podium towers, balconies, and foundation plinth skirts.
 */
export class FacadeMeshBuilder {
  private static getMaterial(name: string, fallbackColor?: string): THREE.Material {
    return MaterialLibrary.get(name) || MaterialLibrary.getInstance().getMaterial(name, {
      color: fallbackColor ? parseInt(fallbackColor.replace('#', '0x')) : 0xcccccc
    });
  }

  /**
   * Exposes 3D protruding stone relief wall builder (0.03m - 0.07m faceted stone courses).
   */
  public static build3DStoneReliefWall(
    width: number,
    height: number,
    depth: number = 0.24,
    thicknessProtrusion: number = 0.05,
    material?: THREE.Material | string
  ): THREE.Mesh {
    return TectonicComponents.build3DStoneReliefWall(width, height, depth, thicknessProtrusion, material);
  }

  /**
   * Constructs an automatic adaptive foundation skirt (talud batu candi / beton) beneath the building
   * with true 3D protruding stone relief blocks (0.03m - 0.07m).
   */
  public static buildFoundationSkirt(
    width: number,
    length: number,
    depth: number = 1.5,
    materialName: string = 'stone_wall'
  ): THREE.Mesh {
    // Keep horizontal bounds strictly inside ground-floor plinths (>= 0.08m clearance even for w-flush plinths)
    const skirtGeo = TectonicComponents.build3DStoneReliefGeometry(Math.max(1.0, width - 0.24), depth, Math.max(1.0, length - 0.24), 0.04);
    MaterialLibrary.applyWorldScaleUVs(skirtGeo, 3.0);
    MaterialLibrary.applyBakedVertexAO(skirtGeo, { minY: -depth * 0.5, fadeHeight: depth * 0.8, baseOcclusion: 0.50 });
    const skirtMat = this.getMaterial(materialName);
    const skirtMesh = new THREE.Mesh(skirtGeo, skirtMat);
    skirtMesh.name = 'FoundationSkirt';
    skirtMesh.position.set(0, -depth / 2 + 0.15, 0);
    skirtMesh.castShadow = true;
    skirtMesh.receiveShadow = true;
    return skirtMesh;
  }

  /**
   * Constructs a real hollow architectural perimeter shell (0.25m thickness) via SubQuadWallBuilder:
   * - Real see-through punched WindowOpening[] cutouts on ALL 4 facades across ALL floors (Floor 1, Floor 2, Floor 3+)
   *   complete with full-depth 3D window frames (depth = wallThickness + 0.04m), sills, and transparent glass (opacity 0.24)
   * - Real front DoorOpening cutout with 0 solid wall behind the entrance door (live DoorPivotGroup attached post-instantiation)
   * - Floor 2+ slabs assembled from 4 precise sub-slabs around StairwellSpec (0.00m tolerance, headroom >= 2.20m)
   */
  public static buildHollowPerimeterShell(
    group: THREE.Group,
    w: number,
    totalH: number,
    l: number,
    baseY: number,
    wallMat: THREE.Material,
    openPortalFront: boolean = true,
    portalW: number = 3.6,
    portalH: number = 3.6,
    floors: number = 1,
    flH: number = 4.2,
    stairwellSpec?: StairwellSpec,
    buildingId?: string,
    buildingTopCeilY?: number
  ): void {
    const t = 0.25;
    const frameMat = this.getMaterial('frame');
    const slabMat = this.getMaterial('concrete_board');
    const terrazzoMat = this.getMaterial('terrazzo', '#F2EFE8');
    const sillMat = this.getMaterial('stone_candi', '#64748b');
    const glassMat = SubQuadWallBuilder.getSeeThroughWindowGlassMaterial();

    // Enforce zero emissive on structural wall, frame, and slab materials
    for (const m of [wallMat, frameMat, slabMat, sillMat]) {
      const std = m as THREE.MeshStandardMaterial;
      if (std && 'emissive' in std && std.emissive) {
        std.emissive.setHex(0x000000);
        std.emissiveIntensity = 0.0;
      }
    }

    const safeFloors = Math.max(1, Math.round(floors));
    const effectiveFlH = safeFloors > 0 ? totalH / safeFloors : Math.max(2.6, flH);
    const halfW = w * 0.5;
    const halfL = l * 0.5;
    const wallCenterZFront = halfL - t * 0.5;
    const wallCenterZBack = -halfL + t * 0.5;
    const wallCenterXLeft = -halfW + t * 0.5;
    const wallCenterXRight = halfW - t * 0.5;
    const sideSpanStartZ = -halfL + t;
    const sideSpanEndZ = halfL - t;
    const sideSpanLen = Math.max(0.2, l - t * 2);

    const upperFloorWindowCutouts: Array<{ floor: number; face: string; width: number; height: number; yCenter: number }> = [];
    const windowApertureSpecs: Array<{
      floor: number;
      face: 'front' | 'back' | 'left' | 'right';
      localPos: [number, number, number];
      outwardNormal: [number, number, number];
      width: number;
      height: number;
    }> = [];
    let totalRealWindowCutouts = 0;

    // Build all 4 perimeter walls floor-by-floor through SubQuadWallBuilder so Floor 1, 2, 3+ all have real punched openings
    for (let f = 0; f < safeFloors; f++) {
      const fy = baseY + f * effectiveFlH;
      const fh = effectiveFlH;
      const winH = Math.min(2.05, Math.max(0.95, fh * 0.52));
      const sillH = Math.max(0.78, Math.min(1.05, fh * 0.26));

      const buildWindowList = (spanLen: number, isFrontGroundDoor: boolean, doorW: number): WallOpening[] => {
        const list: WallOpening[] = [];
        if (isFrontGroundDoor) {
          const pw = Math.min(Math.max(1.1, spanLen - 1.2), Math.max(1.2, Math.min(portalW, spanLen * 0.52)));
          const ph = Math.min(fh - 0.28, Math.max(2.25, Math.min(portalH, fh * 0.86)));
          list.push({
            id: `door_f${f}`,
            type: 'door_double',
            positionRatio: 0.5,
            width: pw,
            height: ph,
            sillHeight: 0,
          });
          // Flanking front windows on ground floor strictly clear of stone entrance accent pillars (>= 0.85m from portal jamb)
          const flankAvail = (spanLen - pw) * 0.5;
          if (flankAvail >= 1.95) {
            const fw = Math.min(1.65, flankAvail - 1.05);
            const leftCenterX = (flankAvail - 0.85) * 0.5 + 0.12;
            const leftCenterRatio = Math.max(0.08, leftCenterX / spanLen);
            const rightCenterRatio = 1.0 - leftCenterRatio;
            if (fw >= 0.65) {
              list.push(
                { id: `win_fl_l_${f}`, type: 'window_double', positionRatio: leftCenterRatio, width: fw, height: winH, sillHeight: sillH },
                { id: `win_fl_r_${f}`, type: 'window_double', positionRatio: rightCenterRatio, width: fw, height: winH, sillHeight: sillH }
              );
            }
          }
          return list;
        }

        // High-rise upper shaft floors (f >= 4 on > 5-floor towers) use a single clean wide ribbon window opening
        if (safeFloors > 5 && f >= 4 && spanLen >= 2.6) {
          const ribbonW = Math.min(spanLen * 0.68, Math.max(1.4, spanLen - 1.4));
          list.push({
            id: `win_rib_${f}`,
            type: 'window_double',
            positionRatio: 0.5,
            width: ribbonW,
            height: winH,
            sillHeight: sillH,
          });
          return list;
        }

        if (spanLen >= 5.2) {
          const winW = Math.min(1.95, Math.max(0.95, spanLen * 0.28));
          list.push(
            { id: `win_a_${f}`, type: 'window_double', positionRatio: 0.27, width: winW, height: winH, sillHeight: sillH },
            { id: `win_b_${f}`, type: 'window_double', positionRatio: 0.73, width: winW, height: winH, sillHeight: sillH }
          );
        } else if (spanLen >= 2.2) {
          const winW = Math.min(1.8, Math.max(0.9, spanLen * 0.45));
          list.push({
            id: `win_c_${f}`,
            type: 'window_single',
            positionRatio: 0.5,
            width: winW,
            height: winH,
            sillHeight: sillH,
          });
        }
        return list;
      };

      const isFrontDoorFloor = openPortalFront && f === 0;
      const frontOpenings = buildWindowList(w, isFrontDoorFloor, portalW);
      const backOpenings = buildWindowList(w, false, 0);
      const sideOpenings = buildWindowList(sideSpanLen, false, 0);

      // Record entrance door geometry metadata so PrefabMeshBuilder mounts a live interactive DoorPivotGroup inside this exact cutout
      if (isFrontDoorFloor) {
        const doorOp = frontOpenings.find((o) => o.type.startsWith('door'));
        if (doorOp) {
          group.userData.entranceDoorSpec = {
            x: 0,
            y: fy,
            z: wallCenterZFront,
            width: doorOp.width,
            height: doorOp.height,
            wallThickness: t,
          };
        }
      }

      const recordOpenings = (face: 'front' | 'back' | 'left' | 'right', ops: WallOpening[]) => {
        for (const op of ops) {
          if (op.type.startsWith('window')) {
            totalRealWindowCutouts++;
            const yCenter = fy + op.sillHeight + op.height * 0.5;
            const floorNumber = f >= 1 ? f + 1 : baseY >= 2.2 ? Math.max(2, Math.round(baseY / Math.max(2.6, effectiveFlH)) + 1) : 1;
            if (floorNumber <= 3) {
              let localPos: [number, number, number] = [0, yCenter, 0];
              let outwardNormal: [number, number, number] = [0, 0, 1];
              if (face === 'front') {
                localPos = [-halfW + op.positionRatio * w, yCenter, wallCenterZFront];
                outwardNormal = [0, 0, 1];
              } else if (face === 'back') {
                localPos = [halfW - op.positionRatio * w, yCenter, wallCenterZBack];
                outwardNormal = [0, 0, -1];
              } else if (face === 'left') {
                localPos = [wallCenterXLeft, yCenter, sideSpanStartZ + op.positionRatio * sideSpanLen];
                outwardNormal = [-1, 0, 0];
              } else {
                localPos = [wallCenterXRight, yCenter, sideSpanEndZ - op.positionRatio * sideSpanLen];
                outwardNormal = [1, 0, 0];
              }
              windowApertureSpecs.push({
                floor: floorNumber,
                face,
                localPos,
                outwardNormal,
                width: op.width,
                height: op.height,
              });
            }
            const isUpperLevel = f >= 1 || baseY >= 2.2;
            if (isUpperLevel) {
              upperFloorWindowCutouts.push({
                floor: floorNumber,
                face,
                width: op.width,
                height: op.height,
                yCenter,
              });
            }
          }
        }
      };
      recordOpenings('front', frontOpenings);
      recordOpenings('back', backOpenings);
      recordOpenings('left', sideOpenings);
      recordOpenings('right', sideOpenings);

      const isHighRiseUpper = safeFloors > 5 && f >= 4;

      // 1. Front wall (+Z): start (-halfW, wallCenterZFront) -> end (+halfW, wallCenterZFront), outward = +Z (+1)
      const frontWall = SubQuadWallBuilder.buildWallSegment(
        new THREE.Vector2(-halfW, wallCenterZFront),
        new THREE.Vector2(halfW, wallCenterZFront),
        fy,
        fh,
        t,
        frontOpenings,
        wallMat,
        frameMat,
        glassMat,
        {
          buildingId,
          wallSurfaceId: `ext_wall_front_f${f}`,
          skipStaticDoorLeaves: true,
          useSeeThroughGlass: true,
          sillMaterial: sillMat,
          outwardSign: 1,
          simplified: isHighRiseUpper,
        }
      );
      group.add(frontWall);

      // 2. Back wall (-Z): start (+halfW, wallCenterZBack) -> end (-halfW, wallCenterZBack), outward = -Z (+1 in local)
      const backWall = SubQuadWallBuilder.buildWallSegment(
        new THREE.Vector2(halfW, wallCenterZBack),
        new THREE.Vector2(-halfW, wallCenterZBack),
        fy,
        fh,
        t,
        backOpenings,
        wallMat,
        frameMat,
        glassMat,
        {
          buildingId,
          wallSurfaceId: `ext_wall_back_f${f}`,
          skipStaticDoorLeaves: true,
          useSeeThroughGlass: true,
          sillMaterial: sillMat,
          outwardSign: 1,
          simplified: isHighRiseUpper,
        }
      );
      group.add(backWall);

      // 3. Left wall (-X): start (wallCenterXLeft, sideSpanStartZ) -> end (wallCenterXLeft, sideSpanEndZ)
      const leftWall = SubQuadWallBuilder.buildWallSegment(
        new THREE.Vector2(wallCenterXLeft, sideSpanStartZ),
        new THREE.Vector2(wallCenterXLeft, sideSpanEndZ),
        fy,
        fh,
        t,
        sideOpenings,
        wallMat,
        frameMat,
        glassMat,
        {
          buildingId,
          wallSurfaceId: `ext_wall_left_f${f}`,
          skipStaticDoorLeaves: true,
          useSeeThroughGlass: true,
          sillMaterial: sillMat,
          outwardSign: -1,
          simplified: isHighRiseUpper,
        }
      );
      group.add(leftWall);

      // 4. Right wall (+X): start (wallCenterXRight, sideSpanEndZ) -> end (wallCenterXRight, sideSpanStartZ)
      const rightWall = SubQuadWallBuilder.buildWallSegment(
        new THREE.Vector2(wallCenterXRight, sideSpanEndZ),
        new THREE.Vector2(wallCenterXRight, sideSpanStartZ),
        fy,
        fh,
        t,
        sideOpenings,
        wallMat,
        frameMat,
        glassMat,
        {
          buildingId,
          wallSurfaceId: `ext_wall_right_f${f}`,
          skipStaticDoorLeaves: true,
          useSeeThroughGlass: true,
          sillMaterial: sillMat,
          outwardSign: -1,
          simplified: isHighRiseUpper,
        }
      );
      group.add(rightWall);
    }

    group.userData.realWindowCutoutsCount = totalRealWindowCutouts;
    group.userData.upperFloorWindowCutouts = upperFloorWindowCutouts;
    group.userData.windowApertureSpecs = windowApertureSpecs;

    // Clean projected floor belt bands (>= 0.12m outward + polygonOffset) so they never z-fight with side walls
    const beltMat = this.getMaterial('floor_belt');
    for (let f = 1; f < safeFloors; f++) {
      const grooveY = baseY + f * effectiveFlH;
      RoofMeshBuilder.addBox(group, 0.06, 0.08, sideSpanLen * 0.96, -w * 0.5 - 0.12, grooveY, 0, beltMat, 0, 0, 0, false).userData.xrayRole = 'wall';
      RoofMeshBuilder.addBox(group, 0.06, 0.08, sideSpanLen * 0.96, w * 0.5 + 0.12, grooveY, 0, beltMat, 0, 0, 0, false).userData.xrayRole = 'wall';
    }

    // Intermediate Floor 2+ Slabs: STRICTLY assembled from 4 precise sub-slabs around StairwellSpec (0.00m tolerance!)
    if (safeFloors > 1) {
      const slabThick = 0.24;
      const minInsetTotal = Math.max(t * 2, 0.44);
      const innerHalfW = Math.max(0.5, (w - minInsetTotal) * 0.5);
      const innerHalfL = Math.max(0.5, (l - minInsetTotal) * 0.5);

      const resolvedSpec =
        stairwellSpec ??
        InteriorMeshBuilder.computeStairwellSpec(
          {
            width: w,
            length: l,
            floorCount: safeFloors,
            floorHeight: effectiveFlH,
            position: new THREE.Vector3(0, 0, 0),
            rotationY: 0,
          },
          baseY
        );

      const hMinX = THREE.MathUtils.clamp(resolvedSpec.holeMinX, -innerHalfW, innerHalfW);
      const hMaxX = THREE.MathUtils.clamp(resolvedSpec.holeMaxX, hMinX, innerHalfW);
      const hMinZ = THREE.MathUtils.clamp(resolvedSpec.holeMinZ, -innerHalfL, innerHalfL);
      const hMaxZ = THREE.MathUtils.clamp(resolvedSpec.holeMaxZ, hMinZ, innerHalfL);

      const ceilingPlasterMat = this.getMaterial('plaster', '#F4F2EC');

      const addSubSlab = (minX: number, maxX: number, minZ: number, maxZ: number, slabTopY: number, label: string) => {
        const sw = maxX - minX;
        const sd = maxZ - minZ;
        if (sw <= 0.05 || sd <= 0.05) return;
        const cx = (minX + maxX) * 0.5;
        const cz = (minZ + maxZ) * 0.5;
        const slabCenterY = slabTopY - slabThick * 0.5 - 0.002;
        const structural = RoofMeshBuilder.addBox(group, sw, slabThick, sd, cx, slabCenterY, cz, terrazzoMat);
        structural.name = `FloorSubSlab_${label}`;
        structural.userData = { ...structural.userData, xrayRole: 'floor', surfaceType: 'floor', isFloorSlab: true };

        // Clean matte white architectural plaster ceiling soffit facing downward (-Y) for the lower story (4 verts!)
        const ceilGeo = new THREE.PlaneGeometry(sw, sd);
        ceilGeo.rotateX(Math.PI * 0.5);
        const ceilMesh = new THREE.Mesh(ceilGeo, ceilingPlasterMat);
        ceilMesh.position.set(cx, slabTopY - slabThick - 0.005, cz);
        ceilMesh.receiveShadow = true;
        ceilMesh.name = `FloorCeilingSoffit_${label}`;
        ceilMesh.userData = { xrayRole: 'floor', surfaceType: 'ceiling', isFloorSlab: true };
        group.add(ceilMesh);
      };

      for (let f = 1; f < safeFloors; f++) {
        const slabTopY = baseY + f * effectiveFlH;
        // 1. Left sub-slab: [-innerHalfW .. hMinX] x [-innerHalfL .. +innerHalfL]
        addSubSlab(-innerHalfW, hMinX, -innerHalfL, innerHalfL, slabTopY, `L${f + 1}_Left`);
        // 2. Right sub-slab: [hMaxX .. +innerHalfW] x [-innerHalfL .. +innerHalfL]
        addSubSlab(hMaxX, innerHalfW, -innerHalfL, innerHalfL, slabTopY, `L${f + 1}_Right`);
        // 3. Back sub-slab: [hMinX .. hMaxX] x [-innerHalfL .. hMinZ]
        addSubSlab(hMinX, hMaxX, -innerHalfL, hMinZ, slabTopY, `L${f + 1}_Back`);
        // 4. Front sub-slab: [hMinX .. hMaxX] x [hMaxZ .. +innerHalfL]
        addSubSlab(hMinX, hMaxX, hMaxZ, innerHalfL, slabTopY, `L${f + 1}_Front`);
      }

      group.userData.stairwellSpec = resolvedSpec;
    }

    // Solid opaque top-floor ceiling slab & matte plaster soffit at f = safeFloors (inset strictly inside walls -> 0 Z-fighting!).
    // Only cap the stairwell shaft when this shell actually reaches the building's topmost roof ceiling
    // (never seal intermediate podiums, stepped lower containers, or lower tiers whose stairwell climbs higher!).
    {
      const topSlabThick = 0.16;
      const minInsetTotal = Math.max(t * 2, 0.48);
      const topCeilW = Math.max(0.5, w - minInsetTotal);
      const topCeilL = Math.max(0.5, l - minInsetTotal);
      const topCeilY = baseY + safeFloors * effectiveFlH;
      const expectedTopY =
        typeof buildingTopCeilY === 'number'
          ? buildingTopCeilY
          : stairwellSpec && stairwellSpec.totalFloors > 1
            ? stairwellSpec.plinthH + stairwellSpec.totalFloors * stairwellSpec.floorHeight
            : topCeilY;
      const hasHigherStoriesAbove = topCeilY < expectedTopY - 0.35;
      if (!hasHigherStoriesAbove) {
        const topCeilingPlasterMat = RoofMeshBuilder.getSharedCeilingSoffitMaterial();
        const topSlab = RoofMeshBuilder.addBox(
          group,
          topCeilW,
          topSlabThick,
          topCeilL,
          0,
          topCeilY - topSlabThick * 0.5 - 0.004,
          0,
          topCeilingPlasterMat
        );
        topSlab.name = 'TopFloorCeilingSlab';
        topSlab.userData = {
          ...topSlab.userData,
          xrayRole: 'roof',
          surfaceType: 'ceiling',
          isFloorSlab: true,
          isRoofCeilingSlab: true,
        };
      }
    }
  }

  /**
   * Complete Window Assembly with 0.10m 3D frame, 0.08m protruding stone window sill, glass, and 3D louvers
   */
  public static createWindowAssembly(
    group: THREE.Group,
    w: number,
    h: number,
    posX: number,
    posY: number,
    posZ: number,
    frameMat: THREE.Material,
    glassMat: THREE.Material,
    isFloorToCeiling: boolean = false,
    hasLouvers: boolean = false,
    facing: 'auto' | 'x' | 'z' = 'auto'
  ): void {
    const frameThickness = 0.06;
    const minFacadeOffset = 0.12; // >= 0.12m proud of main wall face to eliminate all z-fighting
    const frameDepth = 0.10; // 3D frame 0.10m deep
    const sillProtrusion = 0.08; // Window sill protrudes 0.08m outward from wall/frame
    const sillDepth = frameDepth + sillProtrusion;
    const sillH = 0.075;
    const sillMat = this.getMaterial('stone_candi', '#64748b');

    // Window frames/mullions & stone sills stay strictly non-emissive at night
    for (const nonGlowMat of [frameMat, sillMat]) {
      const std = nonGlowMat as THREE.MeshStandardMaterial;
      if (std && 'emissive' in std && std.emissive) {
        std.emissive.setHex(0x000000);
        std.emissiveIntensity = 0.0;
      }
    }

    // Realistic seeded night window illumination (50% 2700K warm, 25% 3200K soft white, 25% dim/sleeping)
    let actualGlassMat = glassMat;
    const hash = Math.abs(Math.sin(posX * 12.9898 + posY * 78.233 + posZ * 43.123) * 43758.5453) % 1;
    let nightGlassVariant: 'glass_lit' | 'glass_lit_soft' | 'glass_dark' = 'glass_lit';
    let dayGlassKey: 'glass_lit' | 'glass' | 'glass_dark' = 'glass_lit';
    if (isFloorToCeiling || hash < 0.50) {
      nightGlassVariant = 'glass_lit';
      dayGlassKey = 'glass_lit';
    } else if (hash < 0.75) {
      nightGlassVariant = 'glass_lit_soft';
      dayGlassKey = 'glass';
    } else {
      nightGlassVariant = 'glass_dark';
      dayGlassKey = 'glass_dark';
    }
    if (!glassMat) {
      actualGlassMat = this.getMaterial(dayGlassKey);
    } else {
      const isCustomColor = (glassMat as any).color && ((glassMat as any).color.getHex() !== 0xdbeafe && (glassMat as any).color.getHex() !== 0xffffff);
      if (!isCustomColor) {
        actualGlassMat = this.getMaterial(dayGlassKey);
      }
    }

    const glassW = Math.max(0.1, w - frameThickness * 2.5);
    const glassH = Math.max(0.1, h - frameThickness * 2.5);

    // Support X-facing side walls (explicit facing='x' at any posZ, or auto when posZ is near 0)
    const isXFacing = facing === 'x' || (facing === 'auto' && Math.abs(posZ) < 0.05 && Math.abs(posX) > 0.5);
    if (isXFacing) {
      const dirX = posX >= 0 ? 1 : -1;
      const glassX = posX + dirX * minFacadeOffset;
      const frameX = posX + dirX * (minFacadeOffset + 0.03);
      const sillX = frameX + dirX * (sillProtrusion * 0.5);

      RoofMeshBuilder.addBox(group, frameDepth, frameThickness, w, frameX, posY + h * 0.5 - frameThickness * 0.5, posZ, frameMat, 0, 0, 0, false);
      RoofMeshBuilder.addBox(group, frameDepth, frameThickness, w, frameX, posY - h * 0.5 + frameThickness * 0.5, posZ, frameMat, 0, 0, 0, false);
      RoofMeshBuilder.addBox(group, frameDepth, h - frameThickness * 2, frameThickness, frameX, posY, posZ - w * 0.5 + frameThickness * 0.5, frameMat, 0, 0, 0, false);
      RoofMeshBuilder.addBox(group, frameDepth, h - frameThickness * 2, frameThickness, frameX, posY, posZ + w * 0.5 - frameThickness * 0.5, frameMat, 0, 0, 0, false);
      // 3D Stone Window Sill protruding 0.08m outward
      RoofMeshBuilder.addBox(group, sillDepth, sillH, w + 0.14, sillX, posY - h * 0.5 - sillH * 0.4, posZ, sillMat, 0, 0, 0, false);
      if (w > 2.0) {
        RoofMeshBuilder.addBox(group, frameDepth * 0.85, h - frameThickness * 2, frameThickness, frameX, posY, posZ, frameMat, 0, 0, 0, false);
      }
      const xGlassMesh = RoofMeshBuilder.addBox(group, 0.02, glassH, glassW, glassX, posY, posZ, actualGlassMat, 0, 0, 0, false);
      xGlassMesh.name = 'WindowGlass';
      xGlassMesh.userData.isWindowGlass = true;
      xGlassMesh.userData.nightGlassVariant = nightGlassVariant;
      if (hasLouvers) {
        const louverMat = this.getMaterial('wood_slat', '#451a03');
        const slats = 4;
        const slatH = 0.07;
        const slatSpacing = h / (slats + 1);
        for (let s = 1; s <= slats; s++) {
          const sy = posY - h * 0.5 + s * slatSpacing;
          RoofMeshBuilder.addBox(group, 0.12, slatH, w - 0.1, posX + dirX * (minFacadeOffset + 0.11), sy, posZ, louverMat, 0, 0, -0.25 * dirX, false);
        }
      }
      return;
    }

    const dirZ = posZ >= 0 ? 1 : -1;
    const glassZ = posZ + dirZ * minFacadeOffset;
    const frameZ = posZ + dirZ * (minFacadeOffset + 0.03);
    const sillZ = frameZ + dirZ * (sillProtrusion * 0.5);

    RoofMeshBuilder.addBox(group, w, frameThickness, frameDepth, posX, posY + h * 0.5 - frameThickness * 0.5, frameZ, frameMat, 0, 0, 0, false);
    RoofMeshBuilder.addBox(group, frameThickness, h - frameThickness * 2, frameDepth, posX - w * 0.5 + frameThickness * 0.5, posY, frameZ, frameMat, 0, 0, 0, false);
    RoofMeshBuilder.addBox(group, frameThickness, h - frameThickness * 2, frameDepth, posX + w * 0.5 - frameThickness * 0.5, posY, frameZ, frameMat, 0, 0, 0, false);
    RoofMeshBuilder.addBox(group, w, frameThickness, frameDepth, posX, posY - h * 0.5 + frameThickness * 0.5, frameZ, frameMat, 0, 0, 0, false);

    // 3D Stone Window Sill protruding 0.08m outward from frame/wall
    RoofMeshBuilder.addBox(group, w + 0.14, sillH, sillDepth, posX, posY - h * 0.5 - sillH * 0.4, sillZ, sillMat, 0, 0, 0, false);

    if (w > 2.0) {
      RoofMeshBuilder.addBox(group, frameThickness, h - frameThickness * 2, frameDepth * 0.85, posX, posY, frameZ, frameMat, 0, 0, 0, false);
    }

    const zGlassMesh = RoofMeshBuilder.addBox(group, glassW, glassH, 0.02, posX, posY, glassZ, actualGlassMat, 0, 0, 0, false);
    zGlassMesh.name = 'WindowGlass';
    zGlassMesh.userData.isWindowGlass = true;
    zGlassMesh.userData.nightGlassVariant = nightGlassVariant;

    const louverMat = this.getMaterial('wood_slat', '#451a03');
    if (hasLouvers) {
      const slats = 4;
      const slatH = 0.08;
      const slatSpacing = h / (slats + 1);
      for (let s = 1; s <= slats; s++) {
        const sy = posY - h * 0.5 + s * slatSpacing;
        RoofMeshBuilder.addBox(group, w - 0.1, slatH, 0.12, posX, sy, posZ + dirZ * (minFacadeOffset + 0.11), louverMat, 0.25 * dirZ, 0, 0, false);
      }
    } else if (!isFloorToCeiling) {
      // Top sun-shading timber louver brow on standard architectural windows
      RoofMeshBuilder.addBox(group, w + 0.08, 0.045, 0.11, posX, posY + h * 0.5 + 0.03, posZ + dirZ * (minFacadeOffset + 0.08), louverMat, 0.18 * dirZ, 0, 0, false);
    }
  }

  /**
   * Commercial Storefront Module (Ruko & Toko Lantai 1)
   * Builds an authentic Indonesian shopfront with rolling door, awning, and glowing sign.
   */
  public static createCommercialStorefront(
    group: THREE.Group,
    w: number,
    h: number,
    posX: number,
    posY: number,
    posZ: number,
    dirZ: number = 1,
    seed: number = 0
  ): void {
    const frameMat = this.getMaterial('frame');
    const rollingMat = this.getMaterial('rolling_door');
    const awningMat = this.getMaterial('awning');
    const signMat = this.getMaterial('storefront_sign', String(seed));

    const doorH = h * 0.82;
    const doorW = w - 0.40;
    const doorZ = posZ + dirZ * 0.12; // >= 0.12m proud of wall surface

    // 1. Top lintel and side guide tracks
    const trackW = 0.08;
    RoofMeshBuilder.addBox(group, trackW, doorH, 0.08, posX - doorW * 0.5 + trackW * 0.5, posY - (h - doorH) * 0.5, doorZ + dirZ * 0.02, frameMat, 0, 0, 0, false);
    RoofMeshBuilder.addBox(group, trackW, doorH, 0.08, posX + doorW * 0.5 - trackW * 0.5, posY - (h - doorH) * 0.5, doorZ + dirZ * 0.02, frameMat, 0, 0, 0, false);
    RoofMeshBuilder.addBox(group, doorW, 0.14, 0.10, posX, posY - (h - doorH) * 0.5 + doorH * 0.5, doorZ + dirZ * 0.02, frameMat, 0, 0, 0, false);

    // 2. Corrugated steel rolling shutter
    RoofMeshBuilder.addBox(group, doorW - trackW * 2, doorH - 0.14, 0.04, posX, posY - (h - doorH) * 0.5 - 0.07, doorZ, rollingMat, 0, 0, 0, false);

    // 3. Drop-down fabric canopy / awning
    const awningProjection = 1.25;
    const awningDrop = 0.65;
    const awningW = w - 0.10;
    const awningY = posY + doorH * 0.5 - 0.10;
    const awningZ = posZ + dirZ * (awningProjection * 0.5);
    RoofMeshBuilder.addBox(group, awningW, 0.04, awningProjection, posX, awningY - awningDrop * 0.5, awningZ, awningMat, 0.45 * dirZ);

    // 4. Backlit Commercial Signboard Banner (Papan Nama Toko)
    const signH = Math.max(0.60, h - doorH - 0.15);
    const signW = w - 0.20;
    const signY = posY + doorH * 0.5 + signH * 0.5 + 0.05;
    const signZ = posZ + dirZ * 0.14;
    RoofMeshBuilder.addBox(group, signW, signH, 0.06, posX, signY, signZ, signMat, 0, 0, 0, false);
  }

  /**
   * Tropical Cantilever Canopy & Carport
   */
  public static createTropicalCanopy(
    group: THREE.Group,
    w: number,
    d: number,
    posX: number,
    posY: number,
    posZ: number,
    dirZ: number = 1,
    style: 'concrete' | 'metal' = 'concrete'
  ): void {
    const soffitGlowMat = this.getMaterial('warm_light', '#ffd28e');
    const lightW = Math.max(0.8, w * 0.66);

    if (style === 'concrete') {
      const slabMat = this.getMaterial('concrete');
      const slabThick = 0.14;
      const slabZ = posZ + dirZ * d * 0.5;
      RoofMeshBuilder.addBox(group, w, slabThick, d, posX, posY, slabZ, slabMat);

      // Warm evening veranda/terrace soffit ceiling diffuser (Tahap 3)
      const lightD = Math.max(0.32, Math.min(0.90, d * 0.40));
      RoofMeshBuilder.addBox(group, lightW, 0.025, lightD, posX, posY - 0.08, posZ + dirZ * (d * 0.45), soffitGlowMat, 0, 0, 0, false);

      // Support tie rods / brackets (45 degrees)
      const bracketMat = this.getMaterial('dark_metal');
      const rodLen = Math.sqrt(d * d * 0.5);
      const rodThick = 0.04;
      RoofMeshBuilder.addBox(group, rodThick, rodLen, rodThick, posX - w * 0.45, posY + d * 0.25, posZ + dirZ * d * 0.4, bracketMat, -0.78 * dirZ, 0, 0, false);
      RoofMeshBuilder.addBox(group, rodThick, rodLen, rodThick, posX + w * 0.45, posY + d * 0.25, posZ + dirZ * d * 0.4, bracketMat, -0.78 * dirZ, 0, 0, false);
    } else {
      const metalMat = this.getMaterial('spandek');
      const frameMat = this.getMaterial('dark_metal');
      const slabZ = posZ + dirZ * d * 0.5;

      // Corrugated roof sheet
      RoofMeshBuilder.addBox(group, w, 0.06, d, posX, posY, slabZ, metalMat, 0.08 * dirZ);

      // Warm evening veranda/terrace soffit ceiling diffuser (Tahap 3)
      const lightD = Math.max(0.28, Math.min(0.75, d * 0.35));
      RoofMeshBuilder.addBox(group, lightW, 0.025, lightD, posX, posY - 0.045, posZ + dirZ * (d * 0.38), soffitGlowMat, 0.08 * dirZ, 0, 0, false);

      // Structural twin steel posts
      const postThick = 0.08;
      const postH = posY;
      RoofMeshBuilder.addBox(group, postThick, postH, postThick, posX - w * 0.45, postH * 0.5, posZ + dirZ * (d - 0.15), frameMat);
      RoofMeshBuilder.addBox(group, postThick, postH, postThick, posX + w * 0.45, postH * 0.5, posZ + dirZ * (d - 0.15), frameMat);
    }
  }

  /**
   * Decorative Tropical Roster Breeze Block Screen Wall
   */
  public static createRosterScreenWall(
    group: THREE.Group,
    w: number,
    h: number,
    posX: number,
    posY: number,
    posZ: number,
    facingDir: number = 1
  ): void {
    const rosterMat = this.getMaterial('roster');
    const frameMat = this.getMaterial('concrete');
    const t = 0.15;

    // Outer concrete perimeter framing (protrudes >= +0.04m beyond roster block surface)
    const border = 0.08;
    RoofMeshBuilder.addBox(group, w, border, t + 0.08, posX, posY + h * 0.5 - border * 0.5, posZ, frameMat);
    RoofMeshBuilder.addBox(group, w, border, t + 0.08, posX, posY - h * 0.5 + border * 0.5, posZ, frameMat);
    RoofMeshBuilder.addBox(group, border, h - border * 2, t + 0.08, posX - w * 0.5 + border * 0.5, posY, posZ, frameMat);
    RoofMeshBuilder.addBox(group, border, h - border * 2, t + 0.08, posX + w * 0.5 - border * 0.5, posY, posZ, frameMat);

    // Inner patterned roster screen
    RoofMeshBuilder.addBox(group, w - border * 2, h - border * 2, t, posX, posY, posZ, rosterMat, 0, 0, 0, false);
  }

  private static addDetailBox(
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
    rotZ: number = 0
  ): THREE.Mesh {
    const mesh = RoofMeshBuilder.addBox(group, w, h, d, x, y, z, mat, rotX, rotY, rotZ, false);
    mesh.userData = { ...mesh.userData, isDetailProp: true };
    return mesh;
  }

  /**
   * Split AC Outdoor Unit (Unit Kompresor AC Dinding Luar)
   */
  public static buildSplitACOutdoor(
    group: THREE.Group,
    x: number,
    y: number,
    z: number,
    dirZ: number = 1
  ): void {
    const acMat = this.getMaterial('plester', '#f1f5f9');
    const bracketMat = this.getMaterial('dark_metal', '#334155');
    const fanMat = this.getMaterial('dark_metal', '#1e293b');

    const acW = 0.78;
    const acH = 0.54;
    const acD = 0.28;
    const acZ = z + dirZ * (acD * 0.5 + 0.08);

    // Compressor cabinet body
    this.addDetailBox(group, acW, acH, acD, x, y, acZ, acMat);

    // Front circular fan intake grille
    this.addDetailBox(group, acH * 0.75, acH * 0.75, 0.02, x - acW * 0.12, y, acZ + dirZ * (acD * 0.5 + 0.01), fanMat);

    // Cantilever L-angle mounting brackets (stand clear >= +0.04m from outer wall plane)
    const bW = 0.04;
    const bL = acD + 0.12;
    this.addDetailBox(group, bW, 0.04, bL, x - acW * 0.38, y - acH * 0.5 - 0.02, z + dirZ * (bL * 0.5 + 0.04), bracketMat);
    this.addDetailBox(group, bW, 0.04, bL, x + acW * 0.38, y - acH * 0.5 - 0.02, z + dirZ * (bL * 0.5 + 0.04), bracketMat);
    this.addDetailBox(group, bW, 0.25, 0.04, x - acW * 0.38, y - acH * 0.5 - 0.12, z + dirZ * 0.06, bracketMat);
    this.addDetailBox(group, bW, 0.25, 0.04, x + acW * 0.38, y - acH * 0.5 - 0.12, z + dirZ * 0.06, bracketMat);

    // Insulated copper refrigerant pipe conduit
    const pipeMat = this.getMaterial('plaster', '#cbd5e1');
    this.addDetailBox(group, 0.04, 0.80, 0.04, x + acW * 0.35, y - 0.40, z + dirZ * 0.06, pipeMat);
  }

  /**
   * Rainwater Downspout Drainage Pipe (Pipa Talang Air Hujan Vertikal)
   */
  public static buildDownspoutPipe(
    group: THREE.Group,
    x: number,
    minY: number,
    maxY: number,
    z: number,
    dirZ: number = 1
  ): void {
    const pipeMat = this.getMaterial('dark_zinc', '#475569');
    const bracketMat = this.getMaterial('dark_metal', '#1e293b');

    const pipeH = Math.max(0.5, maxY - minY);
    const pipeD = 0.08;
    const pipeZ = z + dirZ * (pipeD * 0.5 + 0.04);
    const midY = (minY + maxY) * 0.5;

    // Vertical pipe
    this.addDetailBox(group, pipeD, pipeH, pipeD, x, midY, pipeZ, pipeMat);

    // Top hopper head collector
    this.addDetailBox(group, 0.22, 0.24, 0.18, x, maxY - 0.12, pipeZ, pipeMat);

    // Wall mounting strap brackets every 2 meters (clear >= +0.04m from wall plane)
    const straps = Math.max(2, Math.floor(pipeH / 2.0));
    const step = pipeH / straps;
    for (let i = 0; i <= straps; i++) {
      const sy = minY + i * step;
      this.addDetailBox(group, pipeD + 0.04, 0.03, pipeD + 0.08, x, sy, z + dirZ * (pipeD * 0.5 + 0.04), bracketMat);
    }
  }

  /**
   * PLN Digital Electricity Meter Box (Meteran Listrik PLN Dinding)
   */
  public static buildElectricMeterPLN(
    group: THREE.Group,
    x: number,
    y: number,
    z: number,
    dirZ: number = 1
  ): void {
    const boxMat = this.getMaterial('plester', '#94a3b8');
    const glassMat = this.getMaterial('glass');
    const frameMat = this.getMaterial('dark_metal');

    const mW = 0.22;
    const mH = 0.32;
    const mD = 0.14;
    const mZ = z + dirZ * (mD * 0.5 + 0.04);

    // Weatherproof meter box
    this.addDetailBox(group, mW, mH, mD, x, y, mZ, boxMat);

    // Clear digital display window
    this.addDetailBox(group, mW * 0.65, mH * 0.35, 0.02, x, y + mH * 0.15, mZ + dirZ * (mD * 0.5 + 0.04), glassMat);

    // Conduit cable entry
    this.addDetailBox(group, 0.03, 0.40, 0.03, x, y - mH * 0.5 - 0.20, z + dirZ * 0.055, frameMat);
  }

  /**
   * Balcony Greenery Planter with cascading tropical leaves
   */
  public static buildBalconyPlanter(
    group: THREE.Group,
    w: number,
    x: number,
    y: number,
    z: number,
    dirZ: number = 1
  ): void {
    const planterMat = this.getMaterial('concrete', '#e2e8f0');
    const plantMat = this.getMaterial('foliage', '#15803d');

    const pD = 0.30;
    const pH = 0.32;
    const pZ = z + dirZ * (pD * 0.5 + 0.04);

    // Concrete trough planter
    this.addDetailBox(group, w, pH, pD, x, y, pZ, planterMat);

    // Lush foliage massing cascading over edge
    this.addDetailBox(group, w - 0.05, 0.22, pD + 0.10, x, y + pH * 0.5 + 0.08, pZ + dirZ * 0.05, plantMat);
  }

  /**
   * Exterior Architectural Up/Down Wall Sconce
   */
  public static buildExteriorWallSconce(
    group: THREE.Group,
    x: number,
    y: number,
    z: number,
    dirZ: number = 1
  ): void {
    const sconceMat = this.getMaterial('dark_metal', '#0f172a');
    const lightMat = this.getMaterial('warm_light', '#fef08a');

    const sW = 0.08;
    const sH = 0.24;
    const sD = 0.08;
    const sZ = z + dirZ * (sD * 0.5 + 0.04);

    this.addDetailBox(group, sW, sH, sD, x, y, sZ, sconceMat);
    // Top & bottom light emission apertures (protruding clearly past sconce cap)
    this.addDetailBox(group, sW * 0.8, 0.02, sD * 0.8, x, y + sH * 0.5 + 0.015, sZ, lightMat);
    this.addDetailBox(group, sW * 0.8, 0.02, sD * 0.8, x, y - sH * 0.5 - 0.015, sZ, lightMat);
  }

  private static awningMaterialCache: Map<number, THREE.MeshStandardMaterial> = new Map();

  public static getStripedAwningMaterial(variantIdx: number): THREE.MeshStandardMaterial {
    const idx = ((Math.floor(variantIdx) % 3) + 3) % 3;
    const existing = this.awningMaterialCache.get(idx);
    if (existing) return existing;

    const stripeColors = [
      ['#0A2E5B', '#F4EFE6'], // Matte Navy + Warm Linen
      ['#D96B84', '#F7F2EC'], // Dusty Rose Nusantara + Warm Cream
      ['#3F6E5D', '#F4EFE6'], // Tropical Sage + Warm Linen
    ][idx];

    let tex: THREE.Texture | null = null;
    if (typeof document !== 'undefined') {
      const canvas = document.createElement('canvas');
      canvas.width = 256;
      canvas.height = 128;
      const ctx = canvas.getContext('2d');
      if (ctx) {
        const stripeCount = 8;
        const sw = canvas.width / stripeCount;
        for (let i = 0; i < stripeCount; i++) {
          ctx.fillStyle = stripeColors[i % 2];
          ctx.fillRect(i * sw, 0, sw + 0.5, canvas.height);
        }
        // Subtle fabric weave shading along scalloped lower edge
        ctx.fillStyle = 'rgba(7, 26, 56, 0.14)';
        ctx.fillRect(0, canvas.height - 14, canvas.width, 14);
        const cTex = new THREE.CanvasTexture(canvas);
        cTex.colorSpace = THREE.SRGBColorSpace;
        cTex.wrapS = THREE.RepeatWrapping;
        cTex.wrapT = THREE.ClampToEdgeWrapping;
        cTex.needsUpdate = true;
        tex = cTex;
      }
    }

    const mat = new THREE.MeshStandardMaterial({
      color: tex ? 0xffffff : new THREE.Color(stripeColors[0]),
      map: tex,
      roughness: 0.82,
      metalness: 0.02,
      side: THREE.DoubleSide,
    });
    mat.userData.isSharedMaterial = true;
    this.awningMaterialCache.set(idx, mat);
    return mat;
  }

  /**
   * Universal Aesthetic Building Dressing (Arscity v8.7):
   * Enriches EVERY enclosed building (merged per material in DetailPropsGroup & InteriorDetails -> ~0 extra draw calls):
   * 1. Vertical teak wood-slat relief panels & corner architectural pilasters on bare side walls (±X)
   * 2. Perimeter inter-floor shadow cornice bands
   * 3. Striped commercial shopfront awnings on commercial/ruko/cafe/retail/hotel ground floors
   * 4. Balcony & windowsill terracotta planter boxes with lush tropical foliage & pastel blooms
   * 5. Discreet outdoor AC condenser units + vertical piping on Floor 2+ side corners
   * 6. Warm architectural facade wall sconces flanking entrances (auto-glow at night)
   * 7. Window-visible warm pendant lamps (DetailPropsGroup) + lightweight interior furnishings (InteriorDetails, strictly inset)
   */
  public static buildAestheticFacadeDressing(
    detailGroup: THREE.Group,
    interiorGroup: THREE.Group,
    building: {
      id?: string;
      presetKey?: string;
      category?: string;
      name?: string;
      hasFrontArcade?: boolean;
      roofType?: string;
      interiorLayouts?: unknown[];
      userData?: Record<string, any>;
    },
    w: number,
    l: number,
    floors: number,
    flH: number,
    plinthH: number,
    interiorEnv: {
      width: number;
      length: number;
      centerX: number;
      centerZ: number;
      floorBaseY: number;
    },
    stairwellSpec?: StairwellSpec
  ): void {
    if (!Number.isFinite(w) || !Number.isFinite(l) || w < 3.5 || l < 3.5) return;

    const matLib = MaterialLibrary.getInstance();
    const woodMat = this.getMaterial('wood', '#8b5e3c');
    const trimMat = this.getMaterial('concrete_board', '#cbd5e1');
    const darkMetalMat = this.getMaterial('dark_metal', '#1e293b');
    const acBodyMat = matLib.getPooledStandardMaterial('aesthetic_ac_body', () =>
      new THREE.MeshStandardMaterial({ color: 0xe6ebf0, roughness: 0.62, metalness: 0.12 })
    );
    const terracottaMat = matLib.getPooledStandardMaterial('aesthetic_planter_terracotta', () =>
      new THREE.MeshStandardMaterial({ color: 0xb96c4d, roughness: 0.84, metalness: 0.02 })
    );
    const foliageMat = matLib.getPooledStandardMaterial('aesthetic_planter_foliage', () =>
      new THREE.MeshStandardMaterial({ color: 0x2f6d3c, roughness: 0.86, metalness: 0.0 })
    );
    const blossomMat = matLib.getPooledStandardMaterial('aesthetic_planter_blossom', () =>
      new THREE.MeshStandardMaterial({ color: 0xee7b96, roughness: 0.78, metalness: 0.0 })
    );
    const pendantShadeMat = matLib.getPooledStandardMaterial('aesthetic_pendant_shade', () =>
      new THREE.MeshStandardMaterial({ color: 0x243447, roughness: 0.55, metalness: 0.25 })
    );
    const warmLightMat = this.getMaterial('warm_light', '#ffdf9e');

    const safeFloors = Math.max(1, Math.min(12, Math.round(floors)));
    const dressedFloors = Math.min(3, safeFloors);
    const halfW = w * 0.5;
    const halfL = l * 0.5;
    const totalWallH = safeFloors * flH;

    // Deterministic style seed from presetKey + dimensions
    const pkStr = `${building.presetKey || ''}_${building.category || ''}`;
    let seedHash = 7;
    for (let i = 0; i < pkStr.length; i++) {
      seedHash = (seedHash * 31 + pkStr.charCodeAt(i)) | 0;
    }
    seedHash = Math.abs(seedHash);

    const pkLower = pkStr.toLowerCase();
    const isCommercial =
      building.category === 'commercial' ||
      pkLower.includes('ruko') ||
      pkLower.includes('cafe') ||
      pkLower.includes('kafe') ||
      pkLower.includes('kopi') ||
      pkLower.includes('toko') ||
      pkLower.includes('retail') ||
      pkLower.includes('hotel') ||
      pkLower.includes('resto') ||
      pkLower.includes('warung');

    const dressRoot = new THREE.Group();
    dressRoot.name = 'AestheticBuildingDressing';
    dressRoot.userData.isAestheticDressing = true;

    const addNoShadowBox = (
      parent: THREE.Group,
      bw: number,
      bh: number,
      bd: number,
      x: number,
      y: number,
      z: number,
      mat: THREE.Material,
      rotX = 0,
      rotY = 0
    ): THREE.Mesh => {
      const geo = new THREE.BoxGeometry(bw, bh, bd);
      if (rotX) geo.rotateX(rotX);
      if (rotY) geo.rotateY(rotY);
      geo.translate(x, y, z);
      const m = new THREE.Mesh(geo, mat);
      m.castShadow = false;
      m.receiveShadow = true;
      parent.add(m);
      return m;
    };

    // 1. SIDE-WALL VERTICAL TEAK WOOD-SLAT RELIEF & ARCHITECTURAL PILASTERS (fixes blank side walls!)
    const slatHeight = Math.min(totalWallH - 0.35, dressedFloors * flH - 0.25);
    if (slatHeight >= 2.2) {
      const slatBaseY = plinthH + 0.18 + slatHeight * 0.5;
      for (const sideX of [-1, 1] as const) {
        const wallOuterX = sideX * (halfW + 0.095);
        // Place corner architectural relief piers & warm teak vertical louvers clear of side windows (near ±(halfL - 0.58))
        const zAnchors = l >= 7.0 ? [-halfL + 0.58, halfL - 0.58] : [halfL - 0.52];
        for (const zCenter of zAnchors) {
          // Matte backing rail (strictly clear of ±(halfW + 0.01) window frames -> 0 coplanar Z-fighting!)
          addNoShadowBox(dressRoot, 0.036, slatHeight, 0.72, sideX * (halfW + 0.052), slatBaseY, zCenter, darkMetalMat);
          // 4 vertical warm teak wood slats creating rich shadow cadence on bare side walls
          for (let s = 0; s < 4; s++) {
            const sz = zCenter - 0.27 + s * 0.18;
            addNoShadowBox(dressRoot, 0.052, slatHeight - 0.08, 0.075, wallOuterX, slatBaseY, sz, woodMat);
          }
        }
      }
    }

    // 2. INTER-FLOOR PERIMETER SHADOW CORNICE BANDS (breaks flat boxy multi-story facades cleanly)
    const bandFloors = Math.min(4, safeFloors);
    for (let f = 1; f <= bandFloors; f++) {
      const bandY = plinthH + f * flH - 0.08;
      // Front & rear cornice ledges (strictly proud +0.06m outside ±halfL)
      addNoShadowBox(dressRoot, w + 0.16, 0.12, 0.08, 0, bandY, halfL + 0.055, trimMat);
      addNoShadowBox(dressRoot, w + 0.16, 0.12, 0.08, 0, bandY, -halfL - 0.055, trimMat);
      // Left & right cornice ledges
      addNoShadowBox(dressRoot, 0.08, 0.12, l + 0.08, -halfW - 0.055, bandY, 0, trimMat);
      addNoShadowBox(dressRoot, 0.08, 0.12, l + 0.08, halfW + 0.055, bandY, 0, trimMat);
    }

    // 3. STRIPED SHOPFRONT AWNING / CANOPY (classic ruko / retail / warung without front arcade or glass-curtain pergola)
    const nameLower = `${building.name || ''} ${building.presetKey || ''}`.toLowerCase();
    const isGlassPergolaStorefront =
      nameLower.includes('cafe') ||
      nameLower.includes('kafe') ||
      nameLower.includes('kopi') ||
      nameLower.includes('showroom') ||
      nameLower.includes('glass') ||
      nameLower.includes('pendopo') ||
      nameLower.includes('gazebo');
    if (isCommercial && !building.hasFrontArcade && !isGlassPergolaStorefront && w >= 4.2) {
      const awningMat = this.getStripedAwningMaterial(seedHash % 3);
      const awningW = Math.min(w - 0.8, Math.max(2.6, w * 0.78));
      const awningDepth = 0.94;
      const awningY = plinthH + Math.min(2.94, flH * 0.82);
      const awningZ = halfL + awningDepth * 0.48;

      // Wall-mounted header bar so awning anchors solidly to facade (never floats!)
      addNoShadowBox(dressRoot, awningW + 0.08, 0.09, 0.07, 0, awningY + 0.14, halfL + 0.04, darkMetalMat);
      // Sloped striped canopy top
      addNoShadowBox(dressRoot, awningW, 0.05, awningDepth, 0, awningY, awningZ, awningMat, 0.28);
      // Vertical scalloped front valance strip
      addNoShadowBox(dressRoot, awningW, 0.16, 0.035, 0, awningY - 0.19, halfL + awningDepth * 0.94, awningMat);
      // Twin matte dark-metal diagonal support brackets anchored cleanly to facade
      for (const side of [-1, 1] as const) {
        const bx = side * (awningW * 0.44);
        addNoShadowBox(dressRoot, 0.045, 0.045, awningDepth * 0.92, bx, awningY - 0.14, halfL + awningDepth * 0.45, darkMetalMat, 0.34);
        addNoShadowBox(dressRoot, 0.04, 0.56, 0.04, bx, awningY - 0.24, halfL + 0.045, darkMetalMat);
      }
    }

    // 4. BALCONY & WINDOWSILL PLANTER BOXES WITH TROPICAL FOLIAGE & BLOOMS (Floors 1-3)
    const winPlanterYOffset = Math.max(0.68, Math.min(0.95, flH * 0.24));
    for (let f = 0; f < dressedFloors; f++) {
      const fy = plinthH + f * flH + winPlanterYOffset;
      // Front facade window planters on upper floors (clear of ground-floor porch columns & entrance doors!)
      if (f >= 1) {
        const xPositions = w >= 6.2 ? [-w * 0.28, w * 0.28] : [0];
        for (const px of xPositions) {
          const pW = Math.min(1.18, w * 0.22);
          const pZ = halfL + 0.225;
          addNoShadowBox(dressRoot, pW, 0.20, 0.22, px, fy - 0.10, pZ, terracottaMat);
          // 3 sculpted leafy clusters + pastel bloom tuft
          for (let ci = -1; ci <= 1; ci++) {
            const bushGeo = new THREE.DodecahedronGeometry(0.145, 0);
            bushGeo.scale(1.15, 0.92, 0.95);
            bushGeo.translate(px + ci * (pW * 0.28), fy + 0.09, pZ + 0.02);
            const bush = new THREE.Mesh(bushGeo, foliageMat);
            bush.castShadow = false;
            dressRoot.add(bush);
          }
          if ((seedHash + f) % 2 === 0) {
            const bloomGeo = new THREE.DodecahedronGeometry(0.08, 0);
            bloomGeo.translate(px, fy + 0.17, pZ + 0.08);
            const bloom = new THREE.Mesh(bloomGeo, blossomMat);
            bloom.castShadow = false;
            dressRoot.add(bloom);
          }
        }
      }

      // Side facade window planter on Floor 1 / 2 (adds vibrant greenery to street-facing side walls!)
      if (l >= 5.2 && f <= 1) {
        for (const sideX of [-1, 1] as const) {
          const pX = sideX * (halfW + 0.225);
          for (const pz of [-l * 0.22, l * 0.22]) {
            addNoShadowBox(dressRoot, 0.22, 0.19, 1.05, pX, fy - 0.10, pz, terracottaMat);
            for (let ci = -1; ci <= 1; ci++) {
              const bushGeo = new THREE.DodecahedronGeometry(0.13, 0);
              bushGeo.translate(pX + sideX * 0.02, fy + 0.08, pz + ci * 0.28);
              const bush = new THREE.Mesh(bushGeo, foliageMat);
              bush.castShadow = false;
              dressRoot.add(bush);
            }
          }
        }
      }
    }

    // 5. DISCREET OUTDOOR AC CONDENSER UNITS + VERTICAL CONDUIT PIPING (Floor 2+ side/rear corner)
    if (safeFloors >= 2) {
      const acSide: 1 | -1 = seedHash % 2 === 0 ? 1 : -1;
      const acZ = -halfL + 1.15;
      const acFloors = Math.min(3, safeFloors);
      for (let f = 1; f < acFloors; f++) {
        const acY = plinthH + f * flH + 0.62;
        const acX = acSide * (halfW + 0.22);
        // Outdoor AC box
        addNoShadowBox(dressRoot, 0.30, 0.52, 0.72, acX, acY, acZ, acBodyMat);
        // Dark louver exhaust grille
        addNoShadowBox(dressRoot, 0.03, 0.36, 0.36, acX + acSide * 0.155, acY, acZ + 0.10, darkMetalMat);
        // Twin wall support brackets
        addNoShadowBox(dressRoot, 0.32, 0.04, 0.04, acSide * (halfW + 0.18), acY - 0.28, acZ - 0.24, darkMetalMat);
        addNoShadowBox(dressRoot, 0.32, 0.04, 0.04, acSide * (halfW + 0.18), acY - 0.28, acZ + 0.24, darkMetalMat);
      }
      // Clean vertical refrigerant conduit piping down corner
      const pipeH = Math.max(2.0, (acFloors - 1) * flH + 0.6);
      addNoShadowBox(dressRoot, 0.055, pipeH, 0.055, acSide * (halfW + 0.045), plinthH + pipeH * 0.5, acZ - 0.42, trimMat);
    }

    // 6. WARM ARCHITECTURAL FACADE WALL SCONCES FLANKING FRONT ENTRANCE (glows warmly at night!)
    const sconceOffsetX = Math.min(halfW - 0.45, Math.max(1.35, Math.min(w * 0.32, 2.25)));
    const sconceY = plinthH + Math.min(2.25, flH * 0.64);
    for (const side of [-1, 1] as const) {
      const sx = side * sconceOffsetX;
      addNoShadowBox(dressRoot, 0.10, 0.26, 0.10, sx, sconceY, halfL + 0.075, darkMetalMat);
      addNoShadowBox(dressRoot, 0.08, 0.04, 0.08, sx, sconceY + 0.145, halfL + 0.075, warmLightMat);
      addNoShadowBox(dressRoot, 0.08, 0.04, 0.08, sx, sconceY - 0.145, halfL + 0.075, warmLightMat);
    }

    // 7. WINDOW-VISIBLE WARM PENDANT LAMPS (Floors 1-3 in DetailPropsGroup -> visible through windows even from street/Orbit!)
    const safeIntW = Math.max(1.6, interiorEnv.width - 1.35);
    const safeIntL = Math.max(1.6, interiorEnv.length - 1.35);
    if (safeIntW >= 1.8 && safeIntL >= 1.8) {
      for (let f = 0; f < dressedFloors; f++) {
        const ceilY = interiorEnv.floorBaseY + (f + 1) * flH;
        const lampY = ceilY - 0.58;
        const lampZ = interiorEnv.centerZ + Math.min(safeIntL * 0.32, 1.8);
        const lampXs = safeIntW >= 4.2 ? [interiorEnv.centerX - safeIntW * 0.26, interiorEnv.centerX + safeIntW * 0.26] : [interiorEnv.centerX];
        for (const lx of lampXs) {
          // Slim suspension rod
          addNoShadowBox(dressRoot, 0.025, 0.48, 0.025, lx, ceilY - 0.26, lampZ, darkMetalMat);
          // Warm architectural pendant shade + glowing 2700K bulb
          const shadeGeo = new THREE.ConeGeometry(0.22, 0.18, 10, 1, true);
          shadeGeo.translate(lx, lampY, lampZ);
          const shade = new THREE.Mesh(shadeGeo, pendantShadeMat);
          shade.castShadow = false;
          dressRoot.add(shade);

          const bulbGeo = new THREE.SphereGeometry(0.085, 8, 6);
          bulbGeo.translate(lx, lampY - 0.06, lampZ);
          const bulb = new THREE.Mesh(bulbGeo, warmLightMat);
          bulb.castShadow = false;
          dressRoot.add(bulb);
        }
      }
    }

    // 7b. ROOFTOP ARCHITECTURAL DETAILS ON FLAT ROOFS (skylight/vent, parapet trim & angled solar panel)
    const roofTypeLower = String(building.roofType || 'flat').toLowerCase();
    const isFlatRoof = roofTypeLower === 'flat' || roofTypeLower === '' || roofTypeLower === 'modern_flat';
    if (isFlatRoof && w >= 5.0 && l >= 5.0) {
      const roofDeckY = plinthH + safeFloors * flH + 0.12;
      const skylightGlassMat = matLib.getPooledStandardMaterial('aesthetic_rooftop_skylight', () =>
        new THREE.MeshStandardMaterial({ color: 0x264468, roughness: 0.22, metalness: 0.45 })
      );
      const solarCellMat = matLib.getPooledStandardMaterial('aesthetic_rooftop_solar', () =>
        new THREE.MeshStandardMaterial({ color: 0x162b4d, roughness: 0.28, metalness: 0.55 })
      );

      // Framed glazed rooftop skylight & ventilation louver box (strictly inside roof footprint -> 0 wall overlap!)
      const skyW = Math.min(2.2, w * 0.26);
      const skyL = Math.min(1.6, l * 0.20);
      const skyX = -w * 0.18;
      const skyZ = -l * 0.08;
      addNoShadowBox(dressRoot, skyW + 0.14, 0.24, skyL + 0.14, skyX, roofDeckY + 0.12, skyZ, darkMetalMat);
      addNoShadowBox(dressRoot, skyW, 0.06, skyL, skyX, roofDeckY + 0.25, skyZ, skylightGlassMat);

      // Compact HVAC / exhaust vent louver housing opposite water tank
      addNoShadowBox(dressRoot, 0.95, 0.42, 0.72, w * 0.22, roofDeckY + 0.21, -l * 0.22, acBodyMat);
      addNoShadowBox(dressRoot, 0.78, 0.04, 0.56, w * 0.22, roofDeckY + 0.43, -l * 0.22, darkMetalMat);

      // Low-profile tilted rooftop solar panel array on medium/large flat roofs
      if (w >= 6.5 && l >= 6.5) {
        const panelW = Math.min(2.4, w * 0.28);
        const panelD = 1.25;
        const pX = w * 0.16;
        const pZ = l * 0.14;
        addNoShadowBox(dressRoot, panelW, 0.05, panelD, pX, roofDeckY + 0.34, pZ, solarCellMat, 0.24);
        addNoShadowBox(dressRoot, panelW + 0.06, 0.04, 0.06, pX, roofDeckY + 0.14, pZ - panelD * 0.36, darkMetalMat);
        addNoShadowBox(dressRoot, 0.06, 0.38, 0.06, pX - panelW * 0.38, roofDeckY + 0.19, pZ - panelD * 0.36, darkMetalMat);
        addNoShadowBox(dressRoot, 0.06, 0.38, 0.06, pX + panelW * 0.38, roofDeckY + 0.19, pZ - panelD * 0.36, darkMetalMat);
      }
    }

    detailGroup.add(dressRoot);

    // 8. LIGHTWEIGHT WINDOW-VISIBLE INTERIOR FURNISHINGS (Floors 1-3 in InteriorDetails, strictly inset >= 0.65m per side!)
    if (!building.userData?.autoFurnish && safeIntW >= 2.2 && safeIntL >= 2.2) {
      const furnRoot = new THREE.Group();
      furnRoot.name = 'WindowVisibleInteriorFurnishings';
      const shelfWoodMat = woodMat;
      const upholsteryMat = matLib.getPooledStandardMaterial('aesthetic_interior_fabric', () =>
        new THREE.MeshStandardMaterial({ color: 0x3b5978, roughness: 0.88, metalness: 0.0 })
      );
      const bookAccentMat = matLib.getPooledStandardMaterial('aesthetic_interior_accent', () =>
        new THREE.MeshStandardMaterial({ color: 0xd98396, roughness: 0.80, metalness: 0.0 })
      );

      for (let f = 0; f < dressedFloors; f++) {
        // Skip generic window-visible fallback furniture ONLY on floors (0..2) that build full InteriorMeshBuilder room layouts
        if (f < 3 && building.interiorLayouts && building.interiorLayouts[f]) continue;
        const fy = interiorEnv.floorBaseY + f * flH;
        // Center table & pair of chairs strictly inside safe inset bounds, avoiding stairwell hole
        let tx = interiorEnv.centerX;
        let tz = interiorEnv.centerZ + safeIntL * 0.14;
        if (stairwellSpec) {
          const nearStair =
            Math.abs(tx - stairwellSpec.x) < stairwellSpec.width * 0.65 + 0.9 &&
            Math.abs(tz - stairwellSpec.z) < stairwellSpec.runLength * 0.65 + 0.9;
          if (nearStair) {
            tx = interiorEnv.centerX - Math.sign(stairwellSpec.x - interiorEnv.centerX || 1) * Math.min(safeIntW * 0.28, 1.6);
          }
        }
        // Clamp strictly within inset box
        const maxOffX = Math.max(0.2, safeIntW * 0.5 - 0.72);
        const maxOffZ = Math.max(0.2, safeIntL * 0.5 - 0.72);
        tx = THREE.MathUtils.clamp(tx, interiorEnv.centerX - maxOffX, interiorEnv.centerX + maxOffX);
        tz = THREE.MathUtils.clamp(tz, interiorEnv.centerZ - maxOffZ, interiorEnv.centerZ + maxOffZ);

        // Table top + central pedestal
        addNoShadowBox(furnRoot, 1.15, 0.06, 0.72, tx, fy + 0.74, tz, shelfWoodMat);
        addNoShadowBox(furnRoot, 0.14, 0.72, 0.14, tx, fy + 0.36, tz, darkMetalMat);

        // Twin architectural accent chairs flanking the table
        for (const side of [-1, 1] as const) {
          const cx = THREE.MathUtils.clamp(tx + side * 0.76, interiorEnv.centerX - maxOffX, interiorEnv.centerX + maxOffX);
          addNoShadowBox(furnRoot, 0.42, 0.06, 0.42, cx, fy + 0.44, tz, upholsteryMat);
          addNoShadowBox(furnRoot, 0.06, 0.44, 0.42, cx + side * 0.18, fy + 0.66, tz, upholsteryMat);
          addNoShadowBox(furnRoot, 0.38, 0.42, 0.05, cx, fy + 0.21, tz, darkMetalMat);
        }

        // Wall-side display bookcase/shelving visible through side/front windows (strictly inset & non-coplanar!)
        const shelfX = interiorEnv.centerX - maxOffX;
        const shelfZ = interiorEnv.centerZ - maxOffZ * 0.45;
        addNoShadowBox(furnRoot, 0.36, 1.72, 1.12, shelfX, fy + 0.86, shelfZ, shelfWoodMat);
        addNoShadowBox(furnRoot, 0.24, 0.22, 0.82, shelfX + 0.12, fy + 1.24, shelfZ, bookAccentMat);

        // Indoor corner cylindrical terracotta planter pot (round profile -> realistic + zero wall coplanarity!)
        const potX = interiorEnv.centerX + maxOffX * 0.85;
        const potZ = interiorEnv.centerZ + maxOffZ * 0.38;
        const potGeo = new THREE.CylinderGeometry(0.17, 0.12, 0.34, 10);
        potGeo.translate(potX, fy + 0.17, potZ);
        const potMesh = new THREE.Mesh(potGeo, terracottaMat);
        potMesh.castShadow = false;
        furnRoot.add(potMesh);
        const plantGeo = new THREE.DodecahedronGeometry(0.24, 0);
        plantGeo.translate(potX, fy + 0.56, potZ);
        const plantMesh = new THREE.Mesh(plantGeo, foliageMat);
        plantMesh.castShadow = false;
        furnRoot.add(plantMesh);
      }

      interiorGroup.add(furnRoot);
    }
  }
}
