import * as THREE from 'three';
import { MaterialLibrary } from '../materials/MaterialLibrary';
import { WallOpening } from './CustomBuildingModel';
import { WasmCoreBridge } from '../wasm/WasmCoreBridge';
import { WasmGeometryBridge } from '../wasm/WasmGeometryBridge';

export class SubQuadWallBuilder {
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
    glassMaterial: THREE.Material
  ): THREE.Group {
    const group = new THREE.Group();

    const dir = new THREE.Vector2().subVectors(end, start);
    const length = dir.length();
    if (length < 0.1) return group;

    // If no openings, generate single solid wall box
    if (!openings || openings.length === 0) {
      const mid = new THREE.Vector2().addVectors(start, end).multiplyScalar(0.5);
      const angle = Math.atan2(dir.y, dir.x);

      const geom = new THREE.BoxGeometry(length, height, thickness);
      geom.translate(0, baseY + height * 0.5, 0);
      MaterialLibrary.applyWorldScaleUVs(geom, 3.0);

      const mesh = new THREE.Mesh(geom, wallMaterial);
      mesh.position.set(mid.x, 0, mid.y);
      mesh.rotation.y = -angle;
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      group.add(mesh);
      return group;
    }

    const angle = Math.atan2(dir.y, dir.x);
    const wallSubGroup = new THREE.Group();
    wallSubGroup.position.set(start.x, 0, start.y);
    wallSubGroup.rotation.y = -angle;

    // Accelerated C++20/WASM BuildingGeometryKernel fast path (emits 3 batched meshes vs ~25 boxes)
    const core = WasmCoreBridge.getShared();
    if (core && typeof core.exports.bld_build_subquad_wall === 'function') {
      const ex = core.exports;
      ex.bld_reset_openings();
      for (const op of openings) {
        ex.bld_add_opening(op.positionRatio, op.width, op.sillHeight, op.height, op.type.startsWith('window') ? 1 : 0);
      }
      ex.bld_build_subquad_wall(length, baseY, height, thickness, -1);

      const wallGeom = WasmGeometryBridge.extractFromBuildingArena(core, 0, { includeUv: true });
      if (wallGeom) {
        const wallMesh = new THREE.Mesh(wallGeom, wallMaterial);
        wallMesh.castShadow = true;
        wallMesh.receiveShadow = true;
        wallSubGroup.add(wallMesh);
      }

      const frameGeom = WasmGeometryBridge.extractFromBuildingArena(core, 1, { includeUv: true });
      if (frameGeom) {
        const frameMesh = new THREE.Mesh(frameGeom, frameMaterial);
        frameMesh.castShadow = false;
        wallSubGroup.add(frameMesh);
      }

      const glassGeom = WasmGeometryBridge.extractFromBuildingArena(core, 2, { includeUv: true });
      if (glassGeom) {
        const glassMesh = new THREE.Mesh(glassGeom, glassMaterial);
        glassMesh.name = 'WindowGlass';
        glassMesh.userData.isWindowGlass = true;
        wallSubGroup.add(glassMesh);
      }

      group.add(wallSubGroup);
      return group;
    }

    // Pure TS fallback (pre-WASM init)
    // Sort openings from left to right (0 to length)
    const sorted = [...openings].map((op) => {
      const cx = op.positionRatio * length;
      const x0 = Math.max(0, cx - op.width * 0.5);
      const x1 = Math.min(length, cx + op.width * 0.5);
      return {
        ...op,
        x0,
        x1,
        y0: op.sillHeight,
        y1: Math.min(height, op.sillHeight + op.height)
      };
    }).sort((a, b) => a.x0 - b.x0);

    let prevX = 0;

    for (const op of sorted) {
      // 1. Solid quad before opening
      if (op.x0 > prevX + 0.05) {
        const spanW = op.x0 - prevX;
        const geom = new THREE.BoxGeometry(spanW, height, thickness);
        geom.translate(prevX + spanW * 0.5, baseY + height * 0.5, 0);
        MaterialLibrary.applyWorldScaleUVs(geom, 3.0);
        const mesh = new THREE.Mesh(geom, wallMaterial);
        mesh.castShadow = true;
        mesh.receiveShadow = true;
        wallSubGroup.add(mesh);
      }

      const opW = op.x1 - op.x0;

      // 2. Sill quad below opening
      if (op.y0 > 0.05) {
        const sillH = op.y0;
        const geom = new THREE.BoxGeometry(opW, sillH, thickness);
        geom.translate(op.x0 + opW * 0.5, baseY + sillH * 0.5, 0);
        MaterialLibrary.applyWorldScaleUVs(geom, 3.0);
        const mesh = new THREE.Mesh(geom, wallMaterial);
        mesh.castShadow = true;
        mesh.receiveShadow = true;
        wallSubGroup.add(mesh);
      }

      // 3. Lintel quad above opening
      if (op.y1 < height - 0.05) {
        const lintelH = height - op.y1;
        const geom = new THREE.BoxGeometry(opW, lintelH, thickness);
        geom.translate(op.x0 + opW * 0.5, baseY + op.y1 + lintelH * 0.5, 0);
        MaterialLibrary.applyWorldScaleUVs(geom, 3.0);
        const mesh = new THREE.Mesh(geom, wallMaterial);
        mesh.castShadow = true;
        mesh.receiveShadow = true;
        wallSubGroup.add(mesh);
      }

      // 4. Opening Insert (>= 0.12m outward facade offset + polygonOffset materials for zero z-fighting)
      const opH = op.y1 - op.y0;
      const frameCasingThickness = 0.05;
      const facadeOffsetZ = thickness * 0.5 + 0.12;
      const frameDepth = 0.12;
      const sillProjection = 0.08;

      if (op.type.startsWith('window')) {
        // Window Head Frame (>= 0.06m proud of wall outer plane)
        const headGeom = new THREE.BoxGeometry(opW, frameCasingThickness, frameDepth);
        headGeom.translate(op.x0 + opW * 0.5, baseY + op.y1 - frameCasingThickness * 0.5, facadeOffsetZ);
        MaterialLibrary.applyWorldScaleUVs(headGeom, 3.0);
        const headMesh = new THREE.Mesh(headGeom, frameMaterial);
        headMesh.castShadow = false;
        wallSubGroup.add(headMesh);

        // Window Left Jamb Frame
        const jambLeftGeom = new THREE.BoxGeometry(frameCasingThickness, opH - frameCasingThickness, frameDepth);
        jambLeftGeom.translate(op.x0 + frameCasingThickness * 0.5, baseY + op.y0 + opH * 0.5, facadeOffsetZ);
        MaterialLibrary.applyWorldScaleUVs(jambLeftGeom, 3.0);
        const jambLeftMesh = new THREE.Mesh(jambLeftGeom, frameMaterial);
        jambLeftMesh.castShadow = false;
        wallSubGroup.add(jambLeftMesh);

        // Window Right Jamb Frame
        const jambRightGeom = new THREE.BoxGeometry(frameCasingThickness, opH - frameCasingThickness, frameDepth);
        jambRightGeom.translate(op.x1 - frameCasingThickness * 0.5, baseY + op.y0 + opH * 0.5, facadeOffsetZ);
        MaterialLibrary.applyWorldScaleUVs(jambRightGeom, 3.0);
        const jambRightMesh = new THREE.Mesh(jambRightGeom, frameMaterial);
        jambRightMesh.castShadow = false;
        wallSubGroup.add(jambRightMesh);

        // 3D Projecting Stone/Concrete Sill (0.08m protrusion)
        const sillDepth = frameDepth + sillProjection;
        const sillGeom = new THREE.BoxGeometry(opW + 0.12, frameCasingThickness + 0.02, sillDepth);
        sillGeom.translate(op.x0 + opW * 0.5, baseY + op.y0 + (frameCasingThickness + 0.02) * 0.5, facadeOffsetZ + sillProjection * 0.5);
        MaterialLibrary.applyWorldScaleUVs(sillGeom, 3.0);
        const sillMesh = new THREE.Mesh(sillGeom, frameMaterial);
        sillMesh.castShadow = false;
        wallSubGroup.add(sillMesh);

        // 3D Glass Pane (>= 0.06m offset from outer wall face)
        const glassGeom = new THREE.BoxGeometry(Math.max(0.1, opW - frameCasingThickness * 2), Math.max(0.1, opH - frameCasingThickness * 2), 0.02);
        glassGeom.translate(op.x0 + opW * 0.5, baseY + op.y0 + opH * 0.5, facadeOffsetZ);
        const glassMesh = new THREE.Mesh(glassGeom, glassMaterial);
        glassMesh.name = 'WindowGlass';
        glassMesh.userData.isWindowGlass = true;
        wallSubGroup.add(glassMesh);
      } else {
        // Door Head Casing (protrudes >= +0.04m on both exterior & interior wall faces)
        const doorCasingDepth = thickness + 0.08;
        const headGeom = new THREE.BoxGeometry(opW + frameCasingThickness * 2, frameCasingThickness, doorCasingDepth);
        headGeom.translate(op.x0 + opW * 0.5, baseY + op.y1 - frameCasingThickness * 0.5, 0);
        MaterialLibrary.applyWorldScaleUVs(headGeom, 3.0);
        const headMesh = new THREE.Mesh(headGeom, frameMaterial);
        headMesh.castShadow = false;
        wallSubGroup.add(headMesh);

        // Left Jamb Casing
        const jambLeftGeom = new THREE.BoxGeometry(frameCasingThickness, opH, doorCasingDepth);
        jambLeftGeom.translate(op.x0 + frameCasingThickness * 0.5, baseY + op.y0 + opH * 0.5, 0);
        MaterialLibrary.applyWorldScaleUVs(jambLeftGeom, 3.0);
        const jambLeftMesh = new THREE.Mesh(jambLeftGeom, frameMaterial);
        jambLeftMesh.castShadow = false;
        wallSubGroup.add(jambLeftMesh);

        // Right Jamb Casing
        const jambRightGeom = new THREE.BoxGeometry(frameCasingThickness, opH, doorCasingDepth);
        jambRightGeom.translate(op.x1 - frameCasingThickness * 0.5, baseY + op.y0 + opH * 0.5, 0);
        MaterialLibrary.applyWorldScaleUVs(jambRightGeom, 3.0);
        const jambRightMesh = new THREE.Mesh(jambRightGeom, frameMaterial);
        jambRightMesh.castShadow = false;
        wallSubGroup.add(jambRightMesh);
      }

      if (!op.type.startsWith('window')) {
        // Open walk-through portal: Door leaves are positioned open to the sides (swung 90 degrees)
        // leaving the central portal passage 100% open for camera (Walk Mode & Drone View) access!
        const leafW = (opW - frameCasingThickness * 2) * 0.45;
        const leafH = Math.max(0.1, opH - frameCasingThickness);
        const leafThick = 0.05;

        // Left open glass/frame leaf (resting perpendicular along door jamb)
        const leftDoorGeom = new THREE.BoxGeometry(leafThick, leafH, leafW);
        leftDoorGeom.translate(op.x0 + frameCasingThickness + leafThick * 0.5, baseY + op.y0 + leafH * 0.5, leafW * 0.5);
        MaterialLibrary.applyWorldScaleUVs(leftDoorGeom, 3.0);
        const leftDoorMesh = new THREE.Mesh(leftDoorGeom, frameMaterial);
        leftDoorMesh.castShadow = false;
        leftDoorMesh.userData = { isDoor: true, isWalkThroughPortal: true };
        wallSubGroup.add(leftDoorMesh);

        // Right open glass/frame leaf (resting perpendicular along door jamb)
        const rightDoorGeom = new THREE.BoxGeometry(leafThick, leafH, leafW);
        rightDoorGeom.translate(op.x1 - frameCasingThickness - leafThick * 0.5, baseY + op.y0 + leafH * 0.5, leafW * 0.5);
        MaterialLibrary.applyWorldScaleUVs(rightDoorGeom, 3.0);
        const rightDoorMesh = new THREE.Mesh(rightDoorGeom, frameMaterial);
        rightDoorMesh.castShadow = false;
        rightDoorMesh.userData = { isDoor: true, isWalkThroughPortal: true };
        wallSubGroup.add(rightDoorMesh);
      }

      prevX = op.x1;
    }

    // Final solid quad after last opening
    if (prevX < length - 0.05) {
      const spanW = length - prevX;
      const geom = new THREE.BoxGeometry(spanW, height, thickness);
      geom.translate(prevX + spanW * 0.5, baseY + height * 0.5, 0);
      MaterialLibrary.applyWorldScaleUVs(geom, 3.0);
      const mesh = new THREE.Mesh(geom, wallMaterial);
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      wallSubGroup.add(mesh);
    }

    group.add(wallSubGroup);
    return group;
  }
}
