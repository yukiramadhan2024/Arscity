import * as THREE from 'three';
import { MaterialLibrary } from '../materials/MaterialLibrary';
import { WallOpening } from './CustomBuildingModel';
import { WasmCoreBridge } from '../wasm/WasmCoreBridge';
import { WasmGeometryBridge } from '../wasm/WasmGeometryBridge';

export interface SubQuadWallBuildOptions {
  buildingId?: string;
  wallSurfaceId?: string;
  skipStaticDoorLeaves?: boolean;
  useSeeThroughGlass?: boolean;
  sillMaterial?: THREE.Material;
  outwardSign?: 1 | -1;
  simplified?: boolean;
}

export class SubQuadWallBuilder {
  private static seeThroughGlassMat: THREE.MeshPhysicalMaterial | null = null;

  public static getSeeThroughWindowGlassMaterial(): THREE.Material {
    return MaterialLibrary.getInstance().getMaterial('glass');
  }

  public static applyWorldScaleUVs(geometry: THREE.BufferGeometry, metersPerRepeat: number = 3.0): void {
    MaterialLibrary.applyWorldScaleUVs(geometry, metersPerRepeat);
  }

  public static buildWallSegment(
    start: THREE.Vector2,
    end: THREE.Vector2,
    baseY: number,
    height: number,
    thickness: number,
    openings: WallOpening[],
    wallMaterial: THREE.Material,
    frameMaterial: THREE.Material,
    glassMaterial: THREE.Material,
    options: SubQuadWallBuildOptions = {}
  ): THREE.Group {
    const group = new THREE.Group();
    const {
      buildingId,
      wallSurfaceId,
      skipStaticDoorLeaves = false,
      useSeeThroughGlass = true,
      sillMaterial,
      outwardSign = 1,
      simplified = false,
    } = options;

    const tagWallMesh = (mesh: THREE.Mesh): void => {
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      mesh.userData = {
        ...mesh.userData,
        paintableWall: true,
        surfaceType: 'wall',
        xrayRole: 'wall',
        ...(buildingId ? { buildingId } : {}),
        ...(wallSurfaceId ? { wallSurfaceId } : {}),
      };
    };

    const dir = new THREE.Vector2().subVectors(end, start);
    const length = dir.length();
    if (length < 0.1) return group;

    // If no openings, generate single solid paintable wall box
    if (!openings || openings.length === 0) {
      const mid = new THREE.Vector2().addVectors(start, end).multiplyScalar(0.5);
      const angle = Math.atan2(dir.y, dir.x);

      const geom = new THREE.BoxGeometry(length, height, thickness);
      geom.translate(0, baseY + height * 0.5, 0);
      MaterialLibrary.applyWorldScaleUVs(geom, 3.0);

      const mesh = new THREE.Mesh(geom, wallMaterial);
      mesh.position.set(mid.x, 0, mid.y);
      mesh.rotation.y = -angle;
      tagWallMesh(mesh);
      group.add(mesh);
      return group;
    }

    const angle = Math.atan2(dir.y, dir.x);
    const wallSubGroup = new THREE.Group();
    wallSubGroup.position.set(start.x, 0, start.y);
    wallSubGroup.rotation.y = -angle;

    // Accelerated C++20/WASM BuildingGeometryKernel fast path (emits 3 batched meshes when no custom sill/door-skip requested)
    const core = WasmCoreBridge.getShared();
    if (!skipStaticDoorLeaves && !sillMaterial && core && typeof core.exports.bld_build_subquad_wall === 'function') {
      const ex = core.exports;
      ex.bld_reset_openings();
      for (const op of openings) {
        ex.bld_add_opening(op.positionRatio, op.width, op.sillHeight, op.height, op.type.startsWith('window') ? 1 : 0);
      }
      ex.bld_build_subquad_wall(length, baseY, height, thickness, -1);

      const wallGeom = WasmGeometryBridge.extractFromBuildingArena(core, 0, { includeUv: true });
      if (wallGeom) {
        const wallMesh = new THREE.Mesh(wallGeom, wallMaterial);
        tagWallMesh(wallMesh);
        wallSubGroup.add(wallMesh);
      }

      const frameGeom = WasmGeometryBridge.extractFromBuildingArena(core, 1, { includeUv: true });
      if (frameGeom) {
        const frameMesh = new THREE.Mesh(frameGeom, frameMaterial);
        frameMesh.castShadow = false;
        frameMesh.userData = { xrayRole: 'frame' };
        wallSubGroup.add(frameMesh);
      }

      const glassGeom = WasmGeometryBridge.extractFromBuildingArena(core, 2, { includeUv: true });
      if (glassGeom) {
        const glassMesh = new THREE.Mesh(glassGeom, useSeeThroughGlass ? SubQuadWallBuilder.getSeeThroughWindowGlassMaterial() : glassMaterial);
        glassMesh.name = 'WindowGlass';
        glassMesh.userData = { isWindowGlass: true, isSeeThroughWindow: true, isNoCollision: true, xrayRole: 'glass' };
        wallSubGroup.add(glassMesh);
      }

      group.add(wallSubGroup);
      return group;
    }

    const effectiveGlassMat = useSeeThroughGlass
      ? SubQuadWallBuilder.getSeeThroughWindowGlassMaterial()
      : glassMaterial;
    const effectiveSillMat = sillMaterial || frameMaterial;

    // Sort & clamp openings from left to right (0 to length) without overlapping
    const sortedRaw = [...openings]
      .map((op) => {
        const cx = op.positionRatio * length;
        const clampedW = Math.min(op.width, Math.max(0.3, length - 0.24));
        const x0 = Math.max(0.08, cx - clampedW * 0.5);
        const x1 = Math.min(length - 0.08, cx + clampedW * 0.5);
        return {
          ...op,
          x0,
          x1,
          y0: Math.max(0, op.sillHeight),
          y1: Math.min(height - 0.06, op.sillHeight + op.height),
        };
      })
      .filter((op) => op.x1 - op.x0 > 0.25 && op.y1 - op.y0 > 0.25)
      .sort((a, b) => a.x0 - b.x0);

    // Prevent overlapping adjacent openings
    const sorted: typeof sortedRaw = [];
    for (const op of sortedRaw) {
      if (sorted.length > 0 && op.x0 < sorted[sorted.length - 1].x1 + 0.08) {
        continue;
      }
      sorted.push(op);
    }

    let prevX = 0;

    for (const op of sorted) {
      // 1. Solid quad before opening
      if (op.x0 > prevX + 0.03) {
        const spanW = op.x0 - prevX;
        const geom = new THREE.BoxGeometry(spanW, height, thickness);
        geom.translate(prevX + spanW * 0.5, baseY + height * 0.5, 0);
        MaterialLibrary.applyWorldScaleUVs(geom, 3.0);
        const mesh = new THREE.Mesh(geom, wallMaterial);
        tagWallMesh(mesh);
        wallSubGroup.add(mesh);
      }

      const opW = op.x1 - op.x0;

      // 2. Sill quad below opening (real through-wall masonry spandrel)
      if (op.y0 > 0.03) {
        const sillH = op.y0;
        const geom = new THREE.BoxGeometry(opW, sillH, thickness);
        geom.translate(op.x0 + opW * 0.5, baseY + sillH * 0.5, 0);
        MaterialLibrary.applyWorldScaleUVs(geom, 3.0);
        const mesh = new THREE.Mesh(geom, wallMaterial);
        tagWallMesh(mesh);
        wallSubGroup.add(mesh);
      }

      // 3. Lintel quad above opening
      if (op.y1 < height - 0.03) {
        const lintelH = height - op.y1;
        const geom = new THREE.BoxGeometry(opW, lintelH, thickness);
        geom.translate(op.x0 + opW * 0.5, baseY + op.y1 + lintelH * 0.5, 0);
        MaterialLibrary.applyWorldScaleUVs(geom, 3.0);
        const mesh = new THREE.Mesh(geom, wallMaterial);
        tagWallMesh(mesh);
        wallSubGroup.add(mesh);
      }

      // 4. Full-Depth 3D Opening Frame (depth = wallThickness + 0.08m -> +0.04m proud on BOTH interior & exterior!)
      const opH = op.y1 - op.y0;
      const frameCasingThickness = 0.055;
      const frameDepth = thickness + 0.08;
      const sillProjection = 0.07;

      if (op.type.startsWith('window')) {
        if (!simplified) {
          // Head frame
          const headGeom = new THREE.BoxGeometry(opW, frameCasingThickness, frameDepth);
          headGeom.translate(op.x0 + opW * 0.5, baseY + op.y1 - frameCasingThickness * 0.5, 0);
          MaterialLibrary.applyWorldScaleUVs(headGeom, 3.0);
          const headMesh = new THREE.Mesh(headGeom, frameMaterial);
          headMesh.castShadow = false;
          headMesh.userData = { xrayRole: 'frame' };
          wallSubGroup.add(headMesh);

          // Left jamb frame
          const jambLeftGeom = new THREE.BoxGeometry(frameCasingThickness, opH, frameDepth);
          jambLeftGeom.translate(op.x0 + frameCasingThickness * 0.5, baseY + op.y0 + opH * 0.5, 0);
          MaterialLibrary.applyWorldScaleUVs(jambLeftGeom, 3.0);
          const jambLeftMesh = new THREE.Mesh(jambLeftGeom, frameMaterial);
          jambLeftMesh.castShadow = false;
          jambLeftMesh.userData = { xrayRole: 'frame' };
          wallSubGroup.add(jambLeftMesh);

          // Right jamb frame
          const jambRightGeom = new THREE.BoxGeometry(frameCasingThickness, opH, frameDepth);
          jambRightGeom.translate(op.x1 - frameCasingThickness * 0.5, baseY + op.y0 + opH * 0.5, 0);
          MaterialLibrary.applyWorldScaleUVs(jambRightGeom, 3.0);
          const jambRightMesh = new THREE.Mesh(jambRightGeom, frameMaterial);
          jambRightMesh.castShadow = false;
          jambRightMesh.userData = { xrayRole: 'frame' };
          wallSubGroup.add(jambRightMesh);

          // Center vertical mullion on wide windows (> 1.75m)
          if (opW > 1.75) {
            const mulGeom = new THREE.BoxGeometry(0.042, Math.max(0.1, opH - frameCasingThickness * 2), frameDepth * 0.72);
            mulGeom.translate(op.x0 + opW * 0.5, baseY + op.y0 + opH * 0.5, 0);
            const mulMesh = new THREE.Mesh(mulGeom, frameMaterial);
            mulMesh.castShadow = false;
            mulMesh.userData = { xrayRole: 'frame' };
            wallSubGroup.add(mulMesh);
          }

          // Integrated 3D Bottom Frame & Window Sill projecting outward from outer wall face
          const sillDepth = frameDepth + sillProjection;
          const sillGeom = new THREE.BoxGeometry(opW + 0.08, 0.065, sillDepth);
          sillGeom.translate(
            op.x0 + opW * 0.5,
            baseY + op.y0 + 0.025,
            outwardSign * (sillProjection * 0.5)
          );
          MaterialLibrary.applyWorldScaleUVs(sillGeom, 3.0);
          const sillMesh = new THREE.Mesh(sillGeom, effectiveSillMat);
          sillMesh.castShadow = false;
          sillMesh.userData = { xrayRole: 'frame' };
          wallSubGroup.add(sillMesh);
        }

        // Crystal-clear transparent see-through glass pane recessed inside the frame (DoubleSide PlaneGeometry = 4 verts!)
        const glassGeom = new THREE.PlaneGeometry(
          Math.max(0.1, opW - (simplified ? 0.02 : frameCasingThickness * 2)),
          Math.max(0.1, opH - (simplified ? 0.02 : frameCasingThickness * 2))
        );
        glassGeom.translate(op.x0 + opW * 0.5, baseY + op.y0 + opH * 0.5, 0);
        const hSeed = Math.abs(Math.sin((op.x0 + baseY * 3.1) * 12.9898 + (start.x + start.y) * 78.233) * 43758.5453) % 1;
        const nightGlassVariant: 'glass_lit' | 'glass_lit_soft' | 'glass_dark' =
          hSeed < 0.50 ? 'glass_lit' : hSeed < 0.75 ? 'glass_lit_soft' : 'glass_dark';
        const glassMesh = new THREE.Mesh(glassGeom, effectiveGlassMat);
        glassMesh.name = 'WindowGlass';
        glassMesh.userData = {
          isWindowGlass: true,
          isSeeThroughWindow: true,
          isNoCollision: true,
          nightGlassVariant,
          xrayRole: 'glass',
        };
        glassMesh.castShadow = false;
        glassMesh.receiveShadow = false;
        wallSubGroup.add(glassMesh);

        // Lightweight architectural sheer window curtains & valance rod on Floors 1-3 (interior reveal, 0 z-fighting)
        if (!simplified && opW >= 0.68 && opH >= 0.78 && baseY < 11.5) {
          const matLib = MaterialLibrary.getInstance();
          const curtainMat = matLib.getPooledStandardMaterial('window_curtain_linen', () =>
            new THREE.MeshStandardMaterial({
              color: 0xf2ece1,
              roughness: 0.92,
              metalness: 0.0,
              side: THREE.DoubleSide,
            })
          );
          const rodMat = matLib.getPooledStandardMaterial('window_curtain_rod', () =>
            new THREE.MeshStandardMaterial({
              color: 0x1e293b,
              roughness: 0.45,
              metalness: 0.5,
            })
          );

          const innerZ = -outwardSign * (thickness * 0.36);
          const innerSpanW = Math.max(0.2, opW - frameCasingThickness * 2);
          const innerSpanH = Math.max(0.2, opH - frameCasingThickness * 2);
          const drapeW = Math.min(0.28, innerSpanW * 0.25);

          const rodGeo = new THREE.BoxGeometry(innerSpanW, 0.024, 0.024);
          rodGeo.translate(op.x0 + opW * 0.5, baseY + op.y1 - frameCasingThickness - 0.02, innerZ);
          const rodMesh = new THREE.Mesh(rodGeo, rodMat);
          rodMesh.name = 'WindowCurtainRod';
          rodMesh.castShadow = false;
          rodMesh.receiveShadow = false;
          rodMesh.userData = { xrayRole: 'frame', isWindowCurtain: true, isNoCollision: true };
          wallSubGroup.add(rodMesh);

          const leftDrapeGeo = new THREE.BoxGeometry(drapeW, innerSpanH - 0.05, 0.022);
          leftDrapeGeo.translate(
            op.x0 + frameCasingThickness + drapeW * 0.5 + 0.01,
            baseY + op.y0 + frameCasingThickness + (innerSpanH - 0.05) * 0.5,
            innerZ
          );
          const leftDrape = new THREE.Mesh(leftDrapeGeo, curtainMat);
          leftDrape.name = 'WindowCurtainLeft';
          leftDrape.castShadow = false;
          leftDrape.receiveShadow = false;
          leftDrape.userData = { xrayRole: 'frame', isWindowCurtain: true, isNoCollision: true };
          wallSubGroup.add(leftDrape);

          const rightDrapeGeo = new THREE.BoxGeometry(drapeW, innerSpanH - 0.05, 0.022);
          rightDrapeGeo.translate(
            op.x1 - frameCasingThickness - drapeW * 0.5 - 0.01,
            baseY + op.y0 + frameCasingThickness + (innerSpanH - 0.05) * 0.5,
            innerZ
          );
          const rightDrape = new THREE.Mesh(rightDrapeGeo, curtainMat);
          rightDrape.name = 'WindowCurtainRight';
          rightDrape.castShadow = false;
          rightDrape.receiveShadow = false;
          rightDrape.userData = { xrayRole: 'frame', isWindowCurtain: true, isNoCollision: true };
          wallSubGroup.add(rightDrape);
        }
      } else {
        // Real Door Opening Casing (full wall depth + 0.08m -> +0.04m proud on both interior & exterior sides)
        const doorCasingDepth = thickness + 0.08;
        const headGeom = new THREE.BoxGeometry(opW + frameCasingThickness * 2, frameCasingThickness, doorCasingDepth);
        headGeom.translate(op.x0 + opW * 0.5, baseY + op.y1 - frameCasingThickness * 0.5, 0);
        MaterialLibrary.applyWorldScaleUVs(headGeom, 3.0);
        const headMesh = new THREE.Mesh(headGeom, frameMaterial);
        headMesh.castShadow = false;
        headMesh.userData = { xrayRole: 'door' };
        wallSubGroup.add(headMesh);

        const jambLeftGeom = new THREE.BoxGeometry(frameCasingThickness, opH, doorCasingDepth);
        jambLeftGeom.translate(op.x0 + frameCasingThickness * 0.5, baseY + op.y0 + opH * 0.5, 0);
        MaterialLibrary.applyWorldScaleUVs(jambLeftGeom, 3.0);
        const jambLeftMesh = new THREE.Mesh(jambLeftGeom, frameMaterial);
        jambLeftMesh.castShadow = false;
        jambLeftMesh.userData = { xrayRole: 'door' };
        wallSubGroup.add(jambLeftMesh);

        const jambRightGeom = new THREE.BoxGeometry(frameCasingThickness, opH, doorCasingDepth);
        jambRightGeom.translate(op.x1 - frameCasingThickness * 0.5, baseY + op.y0 + opH * 0.5, 0);
        MaterialLibrary.applyWorldScaleUVs(jambRightGeom, 3.0);
        const jambRightMesh = new THREE.Mesh(jambRightGeom, frameMaterial);
        jambRightMesh.castShadow = false;
        jambRightMesh.userData = { xrayRole: 'door' };
        wallSubGroup.add(jambRightMesh);

        // When not using external live interactive DoorPivotGroup, provide swung walk-through leaves
        if (!skipStaticDoorLeaves) {
          const leafW = (opW - frameCasingThickness * 2) * 0.45;
          const leafH = Math.max(0.1, opH - frameCasingThickness);
          const leafThick = 0.05;

          const leftDoorGeom = new THREE.BoxGeometry(leafThick, leafH, leafW);
          leftDoorGeom.translate(op.x0 + frameCasingThickness + leafThick * 0.5, baseY + op.y0 + leafH * 0.5, leafW * 0.5);
          MaterialLibrary.applyWorldScaleUVs(leftDoorGeom, 3.0);
          const leftDoorMesh = new THREE.Mesh(leftDoorGeom, frameMaterial);
          leftDoorMesh.castShadow = false;
          leftDoorMesh.userData = { isDoor: true, isWalkThroughPortal: true };
          wallSubGroup.add(leftDoorMesh);

          const rightDoorGeom = new THREE.BoxGeometry(leafThick, leafH, leafW);
          rightDoorGeom.translate(op.x1 - frameCasingThickness - leafThick * 0.5, baseY + op.y0 + leafH * 0.5, leafW * 0.5);
          MaterialLibrary.applyWorldScaleUVs(rightDoorGeom, 3.0);
          const rightDoorMesh = new THREE.Mesh(rightDoorGeom, frameMaterial);
          rightDoorMesh.castShadow = false;
          rightDoorMesh.userData = { isDoor: true, isWalkThroughPortal: true };
          wallSubGroup.add(rightDoorMesh);
        }
      }

      prevX = op.x1;
    }

    // Final solid quad after last opening
    if (prevX < length - 0.03) {
      const spanW = length - prevX;
      const geom = new THREE.BoxGeometry(spanW, height, thickness);
      geom.translate(prevX + spanW * 0.5, baseY + height * 0.5, 0);
      MaterialLibrary.applyWorldScaleUVs(geom, 3.0);
      const mesh = new THREE.Mesh(geom, wallMaterial);
      tagWallMesh(mesh);
      wallSubGroup.add(mesh);
    }

    group.add(wallSubGroup);
    return group;
  }
}
