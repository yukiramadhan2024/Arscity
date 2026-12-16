import * as THREE from 'three';
import { InteriorLayout, InteriorWall, InteriorStair, RoomDefinition } from './InteriorTypes';
import { MaterialLibrary } from '../materials/MaterialLibrary';
import { BuildingInstance, StairZone } from './PrefabTypes';
import { InteriorInteractiveSystem, InteractiveDoorType } from './InteriorInteractiveSystem';
import { WasmCoreBridge } from '../wasm/WasmCoreBridge';
import { WasmGeometryBridge, ArenaBufferViews } from '../wasm/WasmGeometryBridge';

export class InteriorMeshBuilder {
  private static getMaterial(type: string, color?: string): THREE.Material {
    return MaterialLibrary.getInstance().getMaterial(type, { color });
  }

  private static computeStairwellMetrics(building: BuildingInstance, plinthH: number) {
    const totalFloors = Math.max(1, building.floorCount || 1);
    const flH = building.floorHeight || 3.8;
    const effW = building.subParts?.main_tower?.partWidth ?? building.width ?? 12;
    const effL = building.subParts?.main_tower?.partDepth ?? building.length ?? 12;
    const insetHalfW = Math.max(0.6, effW * 0.5 - 0.18);
    const insetHalfL = Math.max(0.6, effL * 0.5 - 0.18);
    const stairW = Math.min(2.8, Math.max(1.2, insetHalfW * 1.6));
    const stairL = Math.min(4.2, Math.max(1.6, insetHalfL * 1.8));
    const halfW = stairW * 0.5;
    const halfL = stairL * 0.5;
    const rawCoreX = -Math.max(1.2, Math.min(effW * 0.35, effW * 0.22));
    const coreX = Math.max(-insetHalfW + 0.85, Math.min(insetHalfW - 1.35, rawCoreX));
    const coreZ = 0;
    const runLength = Math.min(3.2, Math.max(1.2, (insetHalfL - 0.5) * 1.6));
    const flightW = Math.min(1.25, Math.max(0.7, insetHalfW * 0.55));
    const flightX = Math.max(-insetHalfW + flightW * 0.5, coreX - 0.68);

    const localMinX = coreX - halfW;
    const localMaxX = coreX + halfW;
    const localMinZ = coreZ - halfL;
    const localMaxZ = coreZ + halfL;
    const localFlightMinX = flightX - 0.81;
    const localFlightMaxX = flightX + 0.81;
    const localFlightMinZ = coreZ - runLength * 0.5 - 0.5;
    const localFlightMaxZ = coreZ + runLength * 0.5 + 0.5;

    const rot = building.rotationY || 0;
    const cos = Math.cos(rot);
    const sin = Math.sin(rot);
    const bx = building.position?.x ?? 0;
    const bz = building.position?.z ?? 0;
    const worldCenterX = bx + (cos * coreX - sin * coreZ);
    const worldCenterZ = bz + (sin * coreX + cos * coreZ);
    const halfExtentX = Math.abs(cos) * halfW + Math.abs(sin) * halfL;
    const halfExtentZ = Math.abs(sin) * halfW + Math.abs(cos) * halfL;

    return {
      totalFloors,
      flH,
      plinthH,
      coreX,
      coreZ,
      runLength,
      flightW,
      flightX,
      localMinX,
      localMaxX,
      localMinZ,
      localMaxZ,
      localFlightMinX,
      localFlightMaxX,
      localFlightMinZ,
      localFlightMaxZ,
      minX: worldCenterX - halfExtentX,
      maxX: worldCenterX + halfExtentX,
      minZ: worldCenterZ - halfExtentZ,
      maxZ: worldCenterZ + halfExtentZ,
    };
  }

  public static computeStairZones(building: BuildingInstance, plinthH: number = 0.35): StairZone[] {
    const stairZones: StairZone[] = [];
    const m = this.computeStairwellMetrics(building, plinthH);
    if (m.totalFloors <= 1) return stairZones;

    for (let fl = 0; fl < m.totalFloors - 1; fl++) {
      const baseFloorY = m.plinthH + fl * m.flH;
      const topFloorY = m.plinthH + (fl + 1) * m.flH;
      const zone: StairZone = {
        minX: m.minX,
        maxX: m.maxX,
        minZ: m.minZ,
        maxZ: m.maxZ,
        direction: 'z',
        floorHeight: m.flH,
        totalFloors: m.totalFloors,
        floorIndex: fl,
        baseFloorY,
        topFloorY,
      };
      (zone as any).localMinX = m.localMinX;
      (zone as any).localMaxX = m.localMaxX;
      (zone as any).localMinZ = m.localMinZ;
      (zone as any).localMaxZ = m.localMaxZ;
      (zone as any).localFlightMinX = m.localFlightMinX;
      (zone as any).localFlightMaxX = m.localFlightMaxX;
      (zone as any).localFlightMinZ = m.localFlightMinZ;
      (zone as any).localFlightMaxZ = m.localFlightMaxZ;
      (zone as any).coreX = m.coreX;
      stairZones.push(zone);
    }
    return stairZones;
  }

  /**
   * Builds continuous 3D flight of stairs with landings, handrails, and elevator shaft
   * connecting Floor 1 -> Floor 2 -> ... Floor 18.
   * Generates StairZone bounding boxes stored in buildingInstance.userData.stairZones.
   */
  public static buildBuildingStairwell(
    building: BuildingInstance,
    plinthH: number = 0.35
  ): { stairGroup: THREE.Group; stairZones: StairZone[] } {
    const stairGroup = new THREE.Group();
    stairGroup.name = `Stairwell_${building.id}`;
    const stairZones = this.computeStairZones(building, plinthH);

    const metrics = this.computeStairwellMetrics(building, plinthH);
    if (metrics.totalFloors <= 1) {
      building.userData = building.userData || {};
      building.userData.stairZones = stairZones;
      building.stairZones = stairZones;
      return { stairGroup, stairZones };
    }

    const { totalFloors, flH, coreX, coreZ, runLength, flightW, flightX } = metrics;
    const woodMat = this.getMaterial('wood_slat', '#78350f');
    const concreteMat = this.getMaterial('concrete_board', '#94a3b8');
    const steelMat = this.getMaterial('frame');
    const metalMat = this.getMaterial('metal', '#cbd5e1');
    const ledMat = this.getMaterial('warm_light');
    const indicatorMat = this.getMaterial('indicator_led');

    for (let fl = 0; fl < totalFloors - 1; fl++) {
      const zone = stairZones[fl];
      const baseFloorY = zone.baseFloorY;
      const topFloorY = zone.topFloorY;

      // 2. 3D Flight of Steps (15 floating treads & risers per floor)
      const flightGroup = new THREE.Group();
      flightGroup.position.set(0, 0, 0);

      const stepCount = 15;
      const riserH = flH / stepCount;
      const treadD = runLength / stepCount;

      for (let s = 0; s < stepCount; s++) {
        const stepY = baseFloorY + (s + 0.5) * riserH;
        const stepZ = (coreZ - runLength * 0.5) + (s + 0.5) * treadD;

        // Floating tread & riser step block (leaves space underneath stairs open)
        const stepGeo = new THREE.BoxGeometry(flightW, riserH, treadD);
        const stepMesh = new THREE.Mesh(stepGeo, woodMat);
        stepMesh.position.set(flightX, stepY, stepZ);
        stepMesh.castShadow = true;
        stepMesh.receiveShadow = true;
        flightGroup.add(stepMesh);
      }

      // 3. Lower & Upper Landings
      // Lower landing at foot of stairs
      const lowLandGeo = new THREE.BoxGeometry(flightW, 0.15, 0.5);
      const lowLandMesh = new THREE.Mesh(lowLandGeo, concreteMat);
      lowLandMesh.position.set(flightX, baseFloorY + 0.075, coreZ - runLength * 0.5 - 0.25);
      flightGroup.add(lowLandMesh);

      // Upper landing at top of stairs
      const topLandGeo = new THREE.BoxGeometry(flightW, 0.2, 0.5);
      const topLandMesh = new THREE.Mesh(topLandGeo, concreteMat);
      topLandMesh.position.set(flightX, topFloorY - 0.1, coreZ + runLength * 0.5 + 0.25);
      flightGroup.add(topLandMesh);

      // 4. Sloped Handrails & Baluster Posts
      const slopeLen = Math.hypot(runLength, flH);
      const slopeAngle = Math.atan2(flH, runLength);

      // Open side handrail bar
      const railGeo = new THREE.BoxGeometry(0.06, 0.06, slopeLen);
      const railMesh = new THREE.Mesh(railGeo, steelMat);
      railMesh.position.set(flightX + flightW * 0.5 + 0.03, baseFloorY + flH * 0.5 + 0.9, coreZ);
      railMesh.rotation.x = -slopeAngle;
      flightGroup.add(railMesh);

      // Balusters
      for (let b = 0; b <= stepCount; b += 4) {
        const bZ = (coreZ - runLength * 0.5) + b * treadD;
        const bY = baseFloorY + b * riserH + 0.45;
        const balGeo = new THREE.BoxGeometry(0.04, 0.9, 0.04);
        const balMesh = new THREE.Mesh(balGeo, steelMat);
        balMesh.position.set(flightX + flightW * 0.5 + 0.03, bY, bZ);
        flightGroup.add(balMesh);
      }

      // 5. Interactive Elevator Shaft Beside Stairs (for wide multi-story buildings)
      const effW = building.subParts?.main_tower?.partWidth ?? building.width ?? 12;
      if (effW >= 11.5) {
        const elevatorX = coreX + 0.72;
        const shaftGeo = new THREE.BoxGeometry(1.2, flH, 1.8);
        const shaftMesh = new THREE.Mesh(shaftGeo, concreteMat);
        shaftMesh.position.set(elevatorX, baseFloorY + flH * 0.5, coreZ);
        flightGroup.add(shaftMesh);

        // Elevator Doors
        const doorGeo = new THREE.BoxGeometry(0.04, 2.2, 1.1);
        const doorMesh = new THREE.Mesh(doorGeo, metalMat);
        doorMesh.position.set(elevatorX + 0.62, baseFloorY + 1.1, coreZ);
        flightGroup.add(doorMesh);

        // Digital Floor Indicator ("L1", "L2", ...)
        const indicatorGeo = new THREE.BoxGeometry(0.04, 0.18, 0.45);
        const indicatorMesh = new THREE.Mesh(indicatorGeo, indicatorMat);
        indicatorMesh.position.set(elevatorX + 0.63, baseFloorY + 2.35, coreZ);
        flightGroup.add(indicatorMesh);

        // Elevator Call Button
        const buttonGeo = new THREE.BoxGeometry(0.04, 0.12, 0.08);
        const buttonMesh = new THREE.Mesh(buttonGeo, ledMat);
        buttonMesh.position.set(elevatorX + 0.63, baseFloorY + 1.1, coreZ + 0.7);
        flightGroup.add(buttonMesh);
      }

      stairGroup.add(flightGroup);
    }

    building.userData = building.userData || {};
    building.userData.stairZones = stairZones;
    building.stairZones = stairZones;

    return { stairGroup, stairZones };
  }

  /**
   * Builds the complete 3D interior architecture for a given floor layout:
   * - Partition walls with 15 cm thickness and 2.2m door apertures
   * - Swung open door panels leaving open passages for walk mode
   * - Floor finishes (parquet & tiles)
   * - Contextual procedural 3D furniture (sofas, desks, beds, dining, kitchen, workstations, etc.)
   */
  public static buildFloorInterior(
    layout: InteriorLayout,
    baseY: number,
    floorHeight: number,
    buildingId: string = 'bld_default',
    buildingArchetype: string = 'residential',
    buildingWorldPos: THREE.Vector3 = new THREE.Vector3(0, 0, 0),
    overrideFloorMaterial?: string,
    overrideFloorColor?: string,
    exteriorBounds?: { width: number; length: number; insetPerSide?: number; centerX?: number; centerZ?: number }
  ): THREE.Group {
    const group = new THREE.Group();
    group.name = `FloorInterior_L${layout.floorIndex}`;

    // Compute strict interior inset envelope (>= 0.18m inset per side -> >= 0.36m narrower W & D)
    // so partition walls, floor plates, ceiling fixtures, and backing boxes NEVER sit coplanar with exterior walls.
    let rawMinX = Infinity;
    let rawMaxX = -Infinity;
    let rawMinZ = Infinity;
    let rawMaxZ = -Infinity;
    for (const w of layout.walls) {
      rawMinX = Math.min(rawMinX, w.start.x, w.end.x);
      rawMaxX = Math.max(rawMaxX, w.start.x, w.end.x);
      rawMinZ = Math.min(rawMinZ, w.start.y, w.end.y);
      rawMaxZ = Math.max(rawMaxZ, w.start.y, w.end.y);
    }
    for (const r of layout.rooms) {
      for (const pt of r.boundary) {
        rawMinX = Math.min(rawMinX, pt.x);
        rawMaxX = Math.max(rawMaxX, pt.x);
        rawMinZ = Math.min(rawMinZ, pt.y);
        rawMaxZ = Math.max(rawMaxZ, pt.y);
      }
    }
    // Compute strict interior inset envelope (>= 0.29m per side clears 0.25m exterior walls by >= +0.04m and reduces W & D by >= 0.58m >= 0.36m)
    const insetPerSide = Math.max(0.29, exteriorBounds?.insetPerSide ?? 0.29);
    const centerX = exteriorBounds?.centerX ?? 0;
    const centerZ = exteriorBounds?.centerZ ?? 0;
    const safeMinX = exteriorBounds
      ? centerX - exteriorBounds.width * 0.5 + insetPerSide
      : Number.isFinite(rawMinX)
        ? rawMinX + insetPerSide
        : -2;
    const safeMaxX = exteriorBounds
      ? centerX + exteriorBounds.width * 0.5 - insetPerSide
      : Number.isFinite(rawMaxX)
        ? rawMaxX - insetPerSide
        : 2;
    const safeMinZ = exteriorBounds
      ? centerZ - exteriorBounds.length * 0.5 + insetPerSide
      : Number.isFinite(rawMinZ)
        ? rawMinZ + insetPerSide
        : -2;
    const safeMaxZ = exteriorBounds
      ? centerZ + exteriorBounds.length * 0.5 - insetPerSide
      : Number.isFinite(rawMaxZ)
        ? rawMaxZ - insetPerSide
        : 2;

    const minXLimit = Math.min(safeMinX, (safeMinX + safeMaxX) * 0.5 - 0.1);
    const maxXLimit = Math.max(safeMaxX, (safeMinX + safeMaxX) * 0.5 + 0.1);
    const minZLimit = Math.min(safeMinZ, (safeMinZ + safeMaxZ) * 0.5 - 0.1);
    const maxZLimit = Math.max(safeMaxZ, (safeMinZ + safeMaxZ) * 0.5 + 0.1);
    const rawSpanX = Number.isFinite(rawMaxX - rawMinX) && rawMaxX - rawMinX > 0.2 ? rawMaxX - rawMinX : maxXLimit - minXLimit;
    const rawSpanZ = Number.isFinite(rawMaxZ - rawMinZ) && rawMaxZ - rawMinZ > 0.2 ? rawMaxZ - rawMinZ : maxZLimit - minZLimit;
    const extW = exteriorBounds ? exteriorBounds.width : rawSpanX;
    const extL = exteriorBounds ? exteriorBounds.length : rawSpanZ;
    const needsAffineScaleX =
      Number.isFinite(rawMinX) && (rawSpanX > extW + 0.4 || Math.abs((rawMinX + rawMaxX) * 0.5 - centerX) > 0.25);
    const needsAffineScaleZ =
      Number.isFinite(rawMinZ) && (rawSpanZ > extL + 0.4 || Math.abs((rawMinZ + rawMaxZ) * 0.5 - centerZ) > 0.25);
    const clampToInterior = (pt: THREE.Vector2, pad: number = 0): THREE.Vector2 => {
      const targetMinX = Math.min(minXLimit + pad, (minXLimit + maxXLimit) * 0.5 - 0.05);
      const targetMaxX = Math.max(maxXLimit - pad, (minXLimit + maxXLimit) * 0.5 + 0.05);
      const targetMinZ = Math.min(minZLimit + pad, (minZLimit + maxZLimit) * 0.5 - 0.05);
      const targetMaxZ = Math.max(maxZLimit - pad, (minZLimit + maxZLimit) * 0.5 + 0.05);
      const mappedX = needsAffineScaleX
        ? targetMinX + ((pt.x - rawMinX) / rawSpanX) * (targetMaxX - targetMinX)
        : pt.x;
      const mappedZ = needsAffineScaleZ
        ? targetMinZ + ((pt.y - rawMinZ) / rawSpanZ) * (targetMaxZ - targetMinZ)
        : pt.y;
      return new THREE.Vector2(
        THREE.MathUtils.clamp(mappedX, targetMinX, targetMaxX),
        THREE.MathUtils.clamp(mappedZ, targetMinZ, targetMaxZ)
      );
    };

    // Japandi & Modern Tropical Architectural Material Palette (Natural Teak, Oat Linen, Honed Terrazzo)
    const wallMat = this.getMaterial('plaster', '#F4F1EA');
    const woodMat = this.getMaterial('wood_slat', '#DEC09A');
    const darkWoodMat = this.getMaterial('wood_slat', '#A57E57');
    const tileMat = this.getMaterial('terrazzo', '#F2EFE8');
    const bathTileMat = this.getMaterial('terrazzo', '#DEDAD2');
    const fabricMat = this.getMaterial('fabric', '#E7DFD2');
    const accentFabricMat = this.getMaterial('fabric', '#C9BFB0');
    const rugMat = this.getMaterial('fabric', '#DDD5C7');
    const ceramicMat = this.getMaterial('tile', '#EAE4D8');
    const foliageMat = this.getMaterial('grass', '#4D6E48');
    const stainlessMat = this.getMaterial('metal', '#C8CDD3');
    const darkSteelMat = this.getMaterial('frame', '#1F2937');
    const glassMat = this.getMaterial('glass');
    const ledWarm = this.getMaterial('warm_light');

    const isCommercial = ['office', 'office_tower', 'commercial', 'ruko', 'minimarket', 'mall', 'skyscraper'].some(
      (k) => buildingArchetype.toLowerCase().includes(k)
    );
    const doorType: InteractiveDoorType = isCommercial ? 'sliding' : 'swing';

    // 1. Build Interior Partition Walls with 8cm Warm Teak Skirting & 2.2m Doorways
    for (const wall of layout.walls) {
      const th = wall.thickness || 0.15;
      const wallPad = th * 0.5 + 0.02;
      const p1 = clampToInterior(wall.start, wallPad);
      const p2 = clampToInterior(wall.end, wallPad);
      const dir = new THREE.Vector2().subVectors(p2, p1);
      const len = dir.length();
      if (len < 0.1) continue;

      const angle = Math.atan2(dir.y, dir.x);
      const h = wall.height || floorHeight;
      const skirtingH = 0.08;

      if (!wall.doorOpening) {
        const core = WasmCoreBridge.getShared();
        let builtWasmSolidWall = false;
        if (core && typeof core.exports.int_geo_build_partition_wall === 'function') {
          const ex = core.exports;
          const idxCount = ex.int_geo_build_partition_wall(len, 0, h, th, 0.5, 0, 0);
          const vertCount = ex.int_geo_vert_count();
          if (idxCount > 0 && vertCount > 0) {
            const views: ArenaBufferViews = {
              posPtr: ex.int_geo_positions_ptr(),
              normPtr: ex.int_geo_normals_ptr(),
              uvPtr: ex.int_geo_uvs_ptr(),
              colPtr: ex.int_geo_colors_ptr(),
              idxPtr: ex.int_geo_indices_ptr(),
              vertCount,
              indexCount: idxCount,
            };
            const wGeom = WasmGeometryBridge.extractSubRangeGeometry(
              core, views, ex.int_geo_range_start(1), ex.int_geo_range_count(1),
              { includeColor: false, includeUv: true }
            );
            const sGeom = WasmGeometryBridge.extractSubRangeGeometry(
              core, views, ex.int_geo_range_start(3), ex.int_geo_range_count(3),
              { includeColor: false, includeUv: true }
            );
            if (wGeom && sGeom) {
              const subWallGroup = new THREE.Group();
              subWallGroup.position.set(p1.x, baseY, p1.y);
              subWallGroup.rotation.y = -angle;
              const wMesh = new THREE.Mesh(wGeom, wallMat);
              wMesh.userData = { surfaceType: 'wall', xrayRole: 'wall', buildingId };
              wMesh.castShadow = true;
              wMesh.receiveShadow = true;
              subWallGroup.add(wMesh);

              const sMesh = new THREE.Mesh(sGeom, woodMat);
              sMesh.userData = { surfaceType: 'wall', xrayRole: 'wall', buildingId };
              sMesh.receiveShadow = true;
              subWallGroup.add(sMesh);

              group.add(subWallGroup);
              builtWasmSolidWall = true;
            } else {
              wGeom?.dispose();
              sGeom?.dispose();
            }
          }
        }
        if (!builtWasmSolidWall) {
          // Solid partition wall
          const geo = new THREE.BoxGeometry(len, h, th);
          MaterialLibrary.applyWorldScaleUVs(geo, 3.0);
          const mesh = new THREE.Mesh(geo, wallMat);
          mesh.userData = { surfaceType: 'wall', xrayRole: 'wall', buildingId };
          const mid = new THREE.Vector2().addVectors(p1, p2).multiplyScalar(0.5);
          mesh.position.set(mid.x, baseY + h * 0.5, mid.y);
          mesh.rotation.y = -angle;
          mesh.castShadow = true;
          mesh.receiveShadow = true;
          group.add(mesh);

          // 8cm Warm Teak Floor Skirting Baseboard
          const skirtGeo = new THREE.BoxGeometry(len, skirtingH, th + 0.024);
          MaterialLibrary.applyWorldScaleUVs(skirtGeo, 3.0);
          const skirtMesh = new THREE.Mesh(skirtGeo, woodMat);
          skirtMesh.userData = { surfaceType: 'wall', xrayRole: 'wall', buildingId };
          skirtMesh.position.set(mid.x, baseY + skirtingH * 0.5, mid.y);
          skirtMesh.rotation.y = -angle;
          skirtMesh.receiveShadow = true;
          group.add(skirtMesh);
        }
      } else {
        // Wall with door opening (standard 2.2m height)
        const op = wall.doorOpening;
        const doorW = Math.min(op.width || 0.95, Math.max(0.24, len - 0.14));
        const doorH = Math.min(h - 0.2, Math.max(2.2, op.height || 2.2));
        const halfDoorClear = Math.min(len * 0.5, doorW * 0.5 + 0.05);
        const doorCenter = THREE.MathUtils.clamp(op.positionRatio * len, halfDoorClear, Math.max(halfDoorClear, len - halfDoorClear));

        const leftLen = Math.max(0, doorCenter - doorW * 0.5);
        const rightLen = Math.max(0, len - (doorCenter + doorW * 0.5));
        const lintelH = Math.max(0, h - doorH);

        const subGroup = new THREE.Group();
        subGroup.position.set(p1.x, baseY, p1.y);
        subGroup.rotation.y = -angle;

        // Left wall slice + skirting
        if (leftLen > 0.05) {
          const lGeo = new THREE.BoxGeometry(leftLen, h, th);
          MaterialLibrary.applyWorldScaleUVs(lGeo, 3.0);
          const lMesh = new THREE.Mesh(lGeo, wallMat);
          lMesh.userData = { surfaceType: 'wall', xrayRole: 'wall', buildingId };
          lMesh.position.set(leftLen * 0.5, h * 0.5, 0);
          lMesh.castShadow = true;
          lMesh.receiveShadow = true;
          subGroup.add(lMesh);

          const lSkirtGeo = new THREE.BoxGeometry(leftLen, skirtingH, th + 0.024);
          MaterialLibrary.applyWorldScaleUVs(lSkirtGeo, 3.0);
          const lSkirt = new THREE.Mesh(lSkirtGeo, woodMat);
          lSkirt.userData = { surfaceType: 'wall', xrayRole: 'wall', buildingId };
          lSkirt.position.set(leftLen * 0.5, skirtingH * 0.5, 0);
          subGroup.add(lSkirt);
        }

        // Right wall slice + skirting
        if (rightLen > 0.05) {
          const rGeo = new THREE.BoxGeometry(rightLen, h, th);
          MaterialLibrary.applyWorldScaleUVs(rGeo, 3.0);
          const rMesh = new THREE.Mesh(rGeo, wallMat);
          rMesh.userData = { surfaceType: 'wall', xrayRole: 'wall', buildingId };
          rMesh.position.set(len - rightLen * 0.5, h * 0.5, 0);
          rMesh.castShadow = true;
          rMesh.receiveShadow = true;
          subGroup.add(rMesh);

          const rSkirtGeo = new THREE.BoxGeometry(rightLen, skirtingH, th + 0.024);
          MaterialLibrary.applyWorldScaleUVs(rSkirtGeo, 3.0);
          const rSkirt = new THREE.Mesh(rSkirtGeo, woodMat);
          rSkirt.userData = { surfaceType: 'wall', xrayRole: 'wall', buildingId };
          rSkirt.position.set(len - rightLen * 0.5, skirtingH * 0.5, 0);
          subGroup.add(rSkirt);
        }

        // Top Lintel above door
        if (lintelH > 0.05) {
          const lintelGeo = new THREE.BoxGeometry(doorW, lintelH, th);
          MaterialLibrary.applyWorldScaleUVs(lintelGeo, 3.0);
          const lintelMesh = new THREE.Mesh(lintelGeo, wallMat);
          lintelMesh.userData = { surfaceType: 'wall', xrayRole: 'wall', buildingId };
          lintelMesh.position.set(doorCenter, doorH + lintelH * 0.5, 0);
          lintelMesh.castShadow = true;
          lintelMesh.receiveShadow = true;
          subGroup.add(lintelMesh);
        }

        // Dynamic Interactive Door Panel
        const doorLeafW = doorW - 0.04;
        const doorLeafH = doorH - 0.02;

        if (doorType === 'swing') {
          // 3D Warm Teak Architectural Door Frame (Jambs & Header Casing)
          const frameMat = woodMat;
          const jambGeo = new THREE.BoxGeometry(0.05, doorH, th + 0.036);
          const jambL = new THREE.Mesh(jambGeo, frameMat);
          jambL.userData = { xrayRole: 'door', buildingId };
          jambL.position.set(doorCenter - doorW * 0.5 + 0.025, doorH * 0.5, 0);
          subGroup.add(jambL);
          const jambR = new THREE.Mesh(jambGeo, frameMat);
          jambR.userData = { xrayRole: 'door', buildingId };
          jambR.position.set(doorCenter + doorW * 0.5 - 0.025, doorH * 0.5, 0);
          subGroup.add(jambR);
          const headerGeo = new THREE.BoxGeometry(doorW + 0.02, 0.05, th + 0.036);
          const headerMesh = new THREE.Mesh(headerGeo, frameMat);
          headerMesh.userData = { xrayRole: 'door', buildingId };
          headerMesh.position.set(doorCenter, doorH - 0.025, 0);
          subGroup.add(headerMesh);

          // HINGED SWING DOOR: Pivot group at the jamb edge
          const doorPivot = new THREE.Group();
          doorPivot.name = 'DoorPivot';
          doorPivot.userData = { isAnimated: true, xrayRole: 'door', buildingId };
          doorPivot.position.set(doorCenter - doorW * 0.5 + 0.02, 0, 0);

          const leafGeo = new THREE.BoxGeometry(doorLeafW, doorLeafH, 0.042);
          const leafMesh = new THREE.Mesh(leafGeo, darkWoodMat);
          leafMesh.name = 'DoorLeafMesh';
          leafMesh.userData = { isAnimated: true, xrayRole: 'door', buildingId };
          leafMesh.position.set(doorLeafW * 0.5, doorLeafH * 0.5, 0);
          leafMesh.castShadow = false;
          doorPivot.add(leafMesh);

          // Metal door handle (both sides: front and back)
          const handleGeo = new THREE.CylinderGeometry(0.015, 0.015, 0.12, 8);
          const handleFront = new THREE.Mesh(handleGeo, stainlessMat);
          handleFront.rotation.z = Math.PI * 0.5;
          handleFront.position.set(doorLeafW - 0.08, doorLeafH * 0.45, 0.035);
          doorPivot.add(handleFront);

          const handleBack = new THREE.Mesh(handleGeo, stainlessMat);
          handleBack.rotation.z = Math.PI * 0.5;
          handleBack.position.set(doorLeafW - 0.08, doorLeafH * 0.45, -0.035);
          doorPivot.add(handleBack);

          subGroup.add(doorPivot);

          InteriorInteractiveSystem.getInstance().registerDoor({
            id: `Door_${buildingId}_L${layout.floorIndex}_${wall.id}`,
            type: 'swing',
            buildingId,
            floorIndex: layout.floorIndex,
            group: subGroup,
            leftLeafMesh: doorPivot as any,
            doorCenterLocal: new THREE.Vector3(doorCenter, doorH * 0.5, 0),
            worldPosition: new THREE.Vector3(),
            doorWidth: doorW,
            doorHeight: doorH,
            isOpen: false,
            currentRatio: 0,
            targetRatio: 0,
            swingAngle: Math.PI * 0.5,
            slideDist: doorW * 0.45
          });
        } else {
          // SLIDING GLASS DOOR: Two glass panels that slide horizontally left & right
          const slideGroup = new THREE.Group();
          slideGroup.name = 'SlideDoorGroup';
          slideGroup.userData = { isAnimated: true };
          slideGroup.position.set(doorCenter, 0, 0);

          const halfLeafW = doorLeafW * 0.5;
          const leftGeo = new THREE.BoxGeometry(halfLeafW, doorLeafH, 0.03);
          const leftMesh = new THREE.Mesh(leftGeo, glassMat);
          leftMesh.name = 'SlideDoorLeft';
          leftMesh.userData = { isAnimated: true };
          leftMesh.position.set(-halfLeafW * 0.5, doorLeafH * 0.5, 0);
          leftMesh.castShadow = false;
          slideGroup.add(leftMesh);

          const rightGeo = new THREE.BoxGeometry(halfLeafW, doorLeafH, 0.03);
          const rightMesh = new THREE.Mesh(rightGeo, glassMat);
          rightMesh.name = 'SlideDoorRight';
          rightMesh.userData = { isAnimated: true };
          rightMesh.position.set(halfLeafW * 0.5, doorLeafH * 0.5, 0);
          rightMesh.castShadow = false;
          slideGroup.add(rightMesh);

          // Sleek vertical aluminium handles
          const handleL = new THREE.Mesh(new THREE.BoxGeometry(0.02, 0.35, 0.04), darkSteelMat);
          handleL.position.set(-0.04, doorLeafH * 0.48, 0);
          slideGroup.add(handleL);

          const handleR = new THREE.Mesh(new THREE.BoxGeometry(0.02, 0.35, 0.04), darkSteelMat);
          handleR.position.set(0.04, doorLeafH * 0.48, 0);
          slideGroup.add(handleR);

          subGroup.add(slideGroup);

          InteriorInteractiveSystem.getInstance().registerDoor({
            id: `Door_${buildingId}_L${layout.floorIndex}_${wall.id}`,
            type: 'sliding',
            buildingId,
            floorIndex: layout.floorIndex,
            group: subGroup,
            leftLeafMesh: leftMesh,
            rightLeafMesh: rightMesh,
            doorCenterLocal: new THREE.Vector3(doorCenter, doorH * 0.5, 0),
            worldPosition: new THREE.Vector3(),
            doorWidth: doorW,
            doorHeight: doorH,
            isOpen: false,
            currentRatio: 0,
            targetRatio: 0,
            swingAngle: 0,
            slideDist: halfLeafW * 0.95
          });
        }

        group.add(subGroup);
      }
    }

    // 2. Build Room Floor Tiles & Contextual Procedural Furniture
    for (const room of layout.rooms) {
      const rawBoundary = room.boundary;
      if (rawBoundary.length < 3) continue;
      const b = rawBoundary.map((pt) => clampToInterior(pt));

      // Calculate room horizontal bounds
      let minX = Infinity,
        maxX = -Infinity,
        minZ = Infinity,
        maxZ = -Infinity;
      for (const pt of b) {
        if (pt.x < minX) minX = pt.x;
        if (pt.x > maxX) maxX = pt.x;
        if (pt.y < minZ) minZ = pt.y;
        if (pt.y > maxZ) maxZ = pt.y;
      }

      // Interior Floor Surface (strictly inset >= 0.18m per side from exterior shell)
      const shape = new THREE.Shape();
      shape.moveTo(b[0].x, b[0].y);
      for (let i = 1; i < b.length; i++) {
        shape.lineTo(b[i].x, b[i].y);
      }
      shape.closePath();

      const floorGeo = new THREE.ShapeGeometry(shape);
      MaterialLibrary.applyWorldScaleUVs(floorGeo, 3.0);
      const customFloorMat = overrideFloorMaterial
        ? this.getMaterial(overrideFloorMaterial, overrideFloorColor)
        : null;
      const floorMat = customFloorMat || (room.type === 'bathroom' ? bathTileMat : tileMat);
      const floorMesh = new THREE.Mesh(floorGeo, floorMat);
      floorMesh.userData = { surfaceType: 'floor', xrayRole: 'floor', buildingId };
      floorMesh.rotation.x = -Math.PI * 0.5;
      floorMesh.position.y = baseY + 0.004; // Flush honed terrazzo finish above slab so placed furniture (+0.01m) never sinks
      if (floorMat && 'polygonOffset' in floorMat) {
        floorMat.polygonOffset = true;
        floorMat.polygonOffsetFactor = -1;
        floorMat.polygonOffsetUnits = -1;
      }
      floorMesh.receiveShadow = true;
      group.add(floorMesh);

      const lp = clampToInterior(room.labelPosition, 0.2);
      const roomObjectsStartIdx = group.children.length;

      // -------------------------------------------------------------
      // CEILING FIXTURES: Tropical Ceiling Fan, Warm 2700K Cove Strip & Downlight
      // -------------------------------------------------------------
      if (room.type !== 'bathroom') {
        const fanGroup = new THREE.Group();
        fanGroup.position.set(lp.x, baseY + floorHeight - 0.25, lp.y);

        // Motor & Rod
        const motorMesh = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.11, 0.12, 12), woodMat);
        fanGroup.add(motorMesh);
        const rodMesh = new THREE.Mesh(new THREE.CylinderGeometry(0.018, 0.018, 0.22, 8), darkSteelMat);
        rodMesh.position.y = 0.11;
        fanGroup.add(rodMesh);

        // 4 Wooden Fan Blades
        const bladesGroup = new THREE.Group();
        bladesGroup.name = 'CeilingFanBlades';
        bladesGroup.userData = { isAnimated: true };
        for (let bIdx = 0; bIdx < 4; bIdx++) {
          const bAngle = (bIdx * Math.PI) / 2;
          const blade = new THREE.Mesh(new THREE.BoxGeometry(0.65, 0.012, 0.12), woodMat);
          blade.name = `FanBlade_${bIdx}`;
          blade.userData = { isAnimated: true };
          blade.position.set(Math.cos(bAngle) * 0.38, -0.02, Math.sin(bAngle) * 0.38);
          blade.rotation.y = -bAngle;
          bladesGroup.add(blade);
        }
        fanGroup.add(bladesGroup);
        group.add(fanGroup);

        // Warm 2700K Recessed Ceiling Cove Light Accent (inset cleanly from outer walls)
        const maxAllowedCoveW = Math.max(0.3, (maxXLimit - lp.x) * 1.9, (lp.x - minXLimit) * 1.9);
        const coveSpanW = Math.min(3.2, Math.max(0.4, (maxX - minX) * 0.58), maxXLimit - minXLimit - 0.08, maxAllowedCoveW);
        const coveHalfX = coveSpanW * 0.5;
        const covePosX = THREE.MathUtils.clamp(lp.x, minXLimit + coveHalfX + 0.02, maxXLimit - coveHalfX - 0.02);
        const coveStrip = new THREE.Mesh(new THREE.BoxGeometry(coveSpanW, 0.016, 0.035), ledWarm);
        coveStrip.position.set(covePosX, baseY + floorHeight - 0.04, lp.y);
        group.add(coveStrip);

        // Recessed Architectural Downlight Trim
        const lightMesh = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.11, 0.025, 16), ledWarm);
        lightMesh.position.set(lp.x, baseY + floorHeight - 0.045, lp.y);
        group.add(lightMesh);

        InteriorInteractiveSystem.getInstance().registerFixture({
          id: `Fixture_${buildingId}_L${layout.floorIndex}_${room.id || room.type}`,
          buildingId,
          floorIndex: layout.floorIndex,
          roomType: room.type,
          fanGroup: bladesGroup,
          lightMesh,
          bounds: {
            minX: buildingWorldPos.x + minX,
            maxX: buildingWorldPos.x + maxX,
            minZ: buildingWorldPos.z + minZ,
            maxZ: buildingWorldPos.z + maxZ,
            floorY: buildingWorldPos.y + baseY,
            height: floorHeight
          },
          isOccupied: false,
          fanSpeed: 0
        });
      }

      // -------------------------------------------------------------
      // A. BEDROOM (Kamar Tidur Japandi & Fluted Teak Headboard)
      // -------------------------------------------------------------
      if (room.type === 'bedroom') {
        const legGeo = new THREE.CylinderGeometry(0.025, 0.018, 0.18, 8);
        [[-0.82, -0.95], [0.82, -0.95], [-0.82, 0.95], [0.82, 0.95]].forEach(([lx, lz]) => {
          const leg = new THREE.Mesh(legGeo, darkWoodMat);
          leg.position.set(lp.x + lx, baseY + 0.09, lp.y + lz);
          group.add(leg);
        });

        // Low Teak Bed Plinth & Fluted Headboard
        const bedFrame = new THREE.Mesh(new THREE.BoxGeometry(1.86, 0.14, 2.12), woodMat);
        bedFrame.position.set(lp.x, baseY + 0.25, lp.y);
        group.add(bedFrame);

        const headboard = new THREE.Mesh(new THREE.BoxGeometry(1.94, 0.92, 0.08), darkWoodMat);
        headboard.position.set(lp.x, baseY + 0.64, lp.y - 1.02);
        group.add(headboard);

        // Oat Linen Mattress, Pillows & Taupe Throw Blanket
        const mattressMesh = new THREE.Mesh(new THREE.BoxGeometry(1.72, 0.22, 1.98), fabricMat);
        mattressMesh.position.set(lp.x, baseY + 0.43, lp.y + 0.02);
        group.add(mattressMesh);

        [-0.44, 0.44].forEach((px) => {
          const pillow = new THREE.Mesh(new THREE.BoxGeometry(0.62, 0.11, 0.38), ceramicMat);
          pillow.position.set(lp.x + px, baseY + 0.59, lp.y - 0.68);
          group.add(pillow);
        });

        const blanket = new THREE.Mesh(new THREE.BoxGeometry(1.74, 0.06, 0.85), accentFabricMat);
        blanket.position.set(lp.x, baseY + 0.56, lp.y + 0.52);
        group.add(blanket);

        // Cylindrical Teak Nightstand & Warm Linen Table Lamp
        const nightstand = new THREE.Mesh(new THREE.CylinderGeometry(0.24, 0.22, 0.46, 16), woodMat);
        nightstand.position.set(lp.x + 1.24, baseY + 0.23, lp.y - 0.72);
        group.add(nightstand);

        const lampBase = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.11, 0.14, 12), ceramicMat);
        lampBase.position.set(lp.x + 1.24, baseY + 0.53, lp.y - 0.72);
        group.add(lampBase);

        const lampShade = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.15, 0.2, 16), ledWarm);
        lampShade.position.set(lp.x + 1.24, baseY + 0.68, lp.y - 0.72);
        group.add(lampShade);

        // Minimalist Louvered Teak Wardrobe along side
        const wardrobe = new THREE.Mesh(new THREE.BoxGeometry(1.25, 2.1, 0.55), woodMat);
        wardrobe.position.set(lp.x - 1.22, baseY + 1.05, lp.y + 0.52);
        group.add(wardrobe);

        // Slim Study Console & Tapered Chair
        const deskTop = new THREE.Mesh(new THREE.BoxGeometry(1.15, 0.04, 0.55), woodMat);
        deskTop.position.set(lp.x + 1.08, baseY + 0.74, lp.y + 0.65);
        group.add(deskTop);
        [-0.5, 0.5].forEach((dx) => {
          const dLeg = new THREE.Mesh(new THREE.CylinderGeometry(0.018, 0.014, 0.72, 8), darkSteelMat);
          dLeg.position.set(lp.x + 1.08 + dx, baseY + 0.36, lp.y + 0.65);
          group.add(dLeg);
        });

        const chairSeat = new THREE.Mesh(new THREE.CylinderGeometry(0.22, 0.22, 0.05, 16), fabricMat);
        chairSeat.position.set(lp.x + 1.08, baseY + 0.44, lp.y + 0.16);
        group.add(chairSeat);
        const chairBack = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.34, 0.05), darkWoodMat);
        chairBack.position.set(lp.x + 1.08, baseY + 0.66, lp.y + 0.34);
        group.add(chairBack);

        InteriorInteractiveSystem.getInstance().registerSeat({
          id: `Seat_${buildingId}_L${layout.floorIndex}_bed_chair`,
          type: 'chair',
          buildingId,
          floorIndex: layout.floorIndex,
          worldPosition: new THREE.Vector3(
            buildingWorldPos.x + lp.x + 1.08,
            buildingWorldPos.y + baseY + 0.45,
            buildingWorldPos.z + lp.y + 0.16
          ),
          facingAngle: Math.PI,
          label: 'Kursi Belajar'
        });
      }
      // -------------------------------------------------------------
      // B. DINING ROOM (Ruang Makan Kayu Jati & Linen Minimalis)
      // -------------------------------------------------------------
      else if (room.type === 'dining') {
        const tableTop = new THREE.Mesh(new THREE.BoxGeometry(1.65, 0.05, 0.92), woodMat);
        tableTop.position.set(lp.x, baseY + 0.74, lp.y);
        group.add(tableTop);

        const legGeo = new THREE.CylinderGeometry(0.032, 0.02, 0.72, 8);
        [[-0.72, -0.36], [0.72, -0.36], [-0.72, 0.36], [0.72, 0.36]].forEach(([lx, lz]) => {
          const leg = new THREE.Mesh(legGeo, darkWoodMat);
          leg.position.set(lp.x + lx, baseY + 0.36, lp.y + lz);
          group.add(leg);
        });

        const runner = new THREE.Mesh(new THREE.BoxGeometry(1.15, 0.012, 0.32), accentFabricMat);
        runner.position.set(lp.x, baseY + 0.77, lp.y);
        group.add(runner);

        const vase = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.08, 0.22, 12), ceramicMat);
        vase.position.set(lp.x, baseY + 0.88, lp.y);
        group.add(vase);

        const chairOffsets = [
          [-0.44, -0.66, 0],
          [0.44, -0.66, 0],
          [-0.44, 0.66, Math.PI],
          [0.44, 0.66, Math.PI]
        ];
        chairOffsets.forEach(([cx, cz, rot], idx) => {
          const pad = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.06, 0.42), fabricMat);
          pad.position.set(lp.x + cx, baseY + 0.44, lp.y + cz);
          group.add(pad);

          const chBack = new THREE.Mesh(new THREE.BoxGeometry(0.4, 0.36, 0.045), darkWoodMat);
          chBack.position.set(lp.x + cx, baseY + 0.64, lp.y + cz + (cz > 0 ? 0.18 : -0.18));
          group.add(chBack);

          InteriorInteractiveSystem.getInstance().registerSeat({
            id: `Seat_${buildingId}_L${layout.floorIndex}_diningroom_${idx}`,
            type: 'chair',
            buildingId,
            floorIndex: layout.floorIndex,
            worldPosition: new THREE.Vector3(
              buildingWorldPos.x + lp.x + cx,
              buildingWorldPos.y + baseY + 0.45,
              buildingWorldPos.z + lp.y + cz
            ),
            facingAngle: rot,
            label: `Kursi Makan ${idx + 1}`
          });
        });

        // Slim Fluted Teak Sideboard Credenza
        const sideboard = new THREE.Mesh(new THREE.BoxGeometry(1.3, 0.78, 0.42), darkWoodMat);
        sideboard.position.set(lp.x, baseY + 0.39, Math.min(maxZ - 0.38, lp.y + 1.25));
        group.add(sideboard);
      }
      // -------------------------------------------------------------
      // C. LIVING ROOM (Modern Tropical & Japandi Lounge)
      // -------------------------------------------------------------
      else if (room.type === 'living_room') {
        // Textured Oat Woven Floor Rug
        const rug = new THREE.Mesh(new THREE.BoxGeometry(2.5, 0.018, 1.8), rugMat);
        rug.position.set(lp.x, baseY + 0.012, lp.y + 0.25);
        rug.receiveShadow = true;
        group.add(rug);

        // Teak Plinth Sofa Frame + Tapered Legs
        const sofaPlinth = new THREE.Mesh(new THREE.BoxGeometry(2.44, 0.08, 0.92), woodMat);
        sofaPlinth.position.set(lp.x, baseY + 0.2, lp.y - 0.45);
        group.add(sofaPlinth);

        const sofaLegGeo = new THREE.CylinderGeometry(0.025, 0.018, 0.16, 8);
        [[-1.12, -0.82], [1.12, -0.82], [-1.12, -0.08], [1.12, -0.08]].forEach(([sx, sz]) => {
          const sLeg = new THREE.Mesh(sofaLegGeo, darkWoodMat);
          sLeg.position.set(lp.x + sx, baseY + 0.08, lp.y + sz);
          group.add(sLeg);
        });

        // Plush Oat-Linen Seat & Backrest Cushions
        [-0.76, 0, 0.76].forEach((cx) => {
          const seatPad = new THREE.Mesh(new THREE.BoxGeometry(0.74, 0.16, 0.82), fabricMat);
          seatPad.position.set(lp.x + cx, baseY + 0.32, lp.y - 0.43);
          group.add(seatPad);

          const backPad = new THREE.Mesh(new THREE.BoxGeometry(0.72, 0.38, 0.22), fabricMat);
          backPad.position.set(lp.x + cx, baseY + 0.56, lp.y - 0.76);
          backPad.rotation.x = 0.08;
          group.add(backPad);
        });

        // Sculpted Armrests & Greige Throw Cushions
        [-1.15, 1.15].forEach((ax) => {
          const arm = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.34, 0.88), woodMat);
          arm.position.set(lp.x + ax, baseY + 0.4, lp.y - 0.45);
          group.add(arm);
        });

        [-0.82, 0.82].forEach((px) => {
          const cushion = new THREE.Mesh(new THREE.BoxGeometry(0.36, 0.32, 0.13), accentFabricMat);
          cushion.position.set(lp.x + px, baseY + 0.52, lp.y - 0.58);
          cushion.rotation.z = px > 0 ? -0.14 : 0.14;
          group.add(cushion);
        });

        // Rounded Organic Teak Coffee Table with Stoneware Vase
        const coffeeTop = new THREE.Mesh(new THREE.CylinderGeometry(0.54, 0.54, 0.04, 24), woodMat);
        coffeeTop.position.set(lp.x, baseY + 0.36, lp.y + 0.48);
        group.add(coffeeTop);
        const coffeeBase = new THREE.Mesh(new THREE.CylinderGeometry(0.28, 0.34, 0.34, 16), darkWoodMat);
        coffeeBase.position.set(lp.x, baseY + 0.17, lp.y + 0.48);
        group.add(coffeeBase);
        const potVase = new THREE.Mesh(new THREE.CylinderGeometry(0.065, 0.085, 0.18, 12), ceramicMat);
        potVase.position.set(lp.x + 0.12, baseY + 0.47, lp.y + 0.46);
        group.add(potVase);

        // Low Slatted Teak Credenza (only if room depth allows clear front clearance)
        const credenzaZ = Math.min(maxZ - 0.35, lp.y + 1.48);
        if (credenzaZ - (lp.y + 0.48) > 0.75) {
          const credenza = new THREE.Mesh(new THREE.BoxGeometry(1.9, 0.48, 0.42), darkWoodMat);
          credenza.position.set(lp.x, baseY + 0.24, credenzaZ);
          group.add(credenza);
        }

        // Corner Ceramic Tropical Planter
        const cornerX = Math.min(maxX - 0.45, lp.x + 1.55);
        const cornerZ = Math.max(minZ + 0.45, lp.y - 0.5);
        const pot = new THREE.Mesh(new THREE.CylinderGeometry(0.2, 0.15, 0.38, 14), ceramicMat);
        pot.position.set(cornerX, baseY + 0.19, cornerZ);
        group.add(pot);
        const canopy = new THREE.Mesh(new THREE.DodecahedronGeometry(0.28, 0), foliageMat);
        canopy.position.set(cornerX, baseY + 0.62, cornerZ);
        group.add(canopy);

        InteriorInteractiveSystem.getInstance().registerSeat({
          id: `Seat_${buildingId}_L${layout.floorIndex}_living_sofa`,
          type: 'sofa',
          buildingId,
          floorIndex: layout.floorIndex,
          worldPosition: new THREE.Vector3(
            buildingWorldPos.x + lp.x,
            buildingWorldPos.y + baseY + 0.45,
            buildingWorldPos.z + lp.y - 0.43
          ),
          facingAngle: 0,
          label: 'Sofa Ruang Tamu'
        });
      }
      // -------------------------------------------------------------
      // D. RETAIL STOREFRONT (Boutique Ritel Kayu Jati & Terazo)
      // -------------------------------------------------------------
      else if (room.type === 'retail_storefront') {
        const roomW = Math.max(3.0, maxX - minX);
        const roomL = Math.max(3.5, maxZ - minZ);
        const cx = (minX + maxX) * 0.5;
        const cz = (minZ + maxZ) * 0.5;

        const counterW = Math.min(2.1, roomW * 0.44);
        const counter = new THREE.Mesh(new THREE.BoxGeometry(counterW, 0.94, 0.64), darkWoodMat);
        counter.position.set(cx - roomW * 0.22, baseY + 0.47, cz + roomL * 0.18);
        group.add(counter);
        const counterTop = new THREE.Mesh(new THREE.BoxGeometry(counterW + 0.08, 0.05, 0.7), tileMat);
        counterTop.position.set(cx - roomW * 0.22, baseY + 0.965, cz + roomL * 0.18);
        group.add(counterTop);

        // Perimeter Modular Shelving (Matte Frame + Teak Shelves)
        const rackLen = Math.min(3.2, roomL * 0.52);
        [-1, 1].forEach((side) => {
          const rx = cx + side * Math.max(0.95, roomW * 0.4);
          const rackPostL = new THREE.Mesh(new THREE.BoxGeometry(0.05, 1.9, 0.05), darkSteelMat);
          rackPostL.position.set(rx, baseY + 0.95, cz - roomL * 0.05 - rackLen * 0.45);
          group.add(rackPostL);
          const rackPostR = new THREE.Mesh(new THREE.BoxGeometry(0.05, 1.9, 0.05), darkSteelMat);
          rackPostR.position.set(rx, baseY + 0.95, cz - roomL * 0.05 + rackLen * 0.45);
          group.add(rackPostR);

          for (let shelfIdx = 0; shelfIdx < 3; shelfIdx++) {
            const plank = new THREE.Mesh(new THREE.BoxGeometry(0.46, 0.04, rackLen), woodMat);
            plank.position.set(rx, baseY + 0.48 + shelfIdx * 0.56, cz - roomL * 0.05);
            group.add(plank);
          }
        });

        // Central Honed Terrazzo Merchandising Island
        const displayIsland = new THREE.Mesh(new THREE.BoxGeometry(1.35, 0.8, 1.35), tileMat);
        displayIsland.position.set(cx + roomW * 0.08, baseY + 0.4, cz - roomL * 0.05);
        group.add(displayIsland);
      }
      // -------------------------------------------------------------
      // E. CAFE DINING & BAR (Slow Bar Kayu Jati + Meja Bistro Bundar)
      // -------------------------------------------------------------
      else if (room.type === 'cafe_dining') {
        const roomW = Math.max(3.5, maxX - minX);
        const roomL = Math.max(3.5, maxZ - minZ);
        const cx = (minX + maxX) * 0.5;
        const cz = (minZ + maxZ) * 0.5;

        const barW = Math.min(2.8, roomW * 0.55);
        const barCounter = new THREE.Mesh(new THREE.BoxGeometry(barW, 0.98, 0.7), darkWoodMat);
        barCounter.position.set(cx, baseY + 0.49, cz - roomL * 0.25);
        group.add(barCounter);
        const barSlab = new THREE.Mesh(new THREE.BoxGeometry(barW + 0.1, 0.05, 0.78), tileMat);
        barSlab.position.set(cx, baseY + 1.005, cz - roomL * 0.25);
        group.add(barSlab);

        const espressoMachine = new THREE.Mesh(new THREE.BoxGeometry(0.58, 0.4, 0.4), stainlessMat);
        espressoMachine.position.set(cx - 0.5, baseY + 1.23, cz - roomL * 0.25);
        group.add(espressoMachine);

        const bistroOffsets = [-1.1, 1.1];
        bistroOffsets.forEach((bx, idx) => {
          const tableTop = new THREE.Mesh(new THREE.CylinderGeometry(0.46, 0.46, 0.04, 20), woodMat);
          tableTop.position.set(cx + bx, baseY + 0.74, cz + roomL * 0.16);
          group.add(tableTop);
          const tableStem = new THREE.Mesh(new THREE.CylinderGeometry(0.035, 0.18, 0.72, 12), darkSteelMat);
          tableStem.position.set(cx + bx, baseY + 0.36, cz + roomL * 0.16);
          group.add(tableStem);

          [-0.68, 0.68].forEach((czOff, cIdx) => {
            const seatPad = new THREE.Mesh(new THREE.CylinderGeometry(0.21, 0.21, 0.05, 14), fabricMat);
            seatPad.position.set(cx + bx, baseY + 0.44, cz + roomL * 0.16 + czOff);
            group.add(seatPad);
            const chBack = new THREE.Mesh(new THREE.BoxGeometry(0.38, 0.32, 0.04), darkWoodMat);
            chBack.position.set(cx + bx, baseY + 0.62, cz + roomL * 0.16 + czOff + (czOff > 0 ? 0.18 : -0.18));
            group.add(chBack);

            InteriorInteractiveSystem.getInstance().registerSeat({
              id: `Seat_${buildingId}_L${layout.floorIndex}_cafe_${idx}_${cIdx}`,
              type: 'chair',
              buildingId,
              floorIndex: layout.floorIndex,
              worldPosition: new THREE.Vector3(
                buildingWorldPos.x + cx + bx,
                buildingWorldPos.y + baseY + 0.45,
                buildingWorldPos.z + cz + roomL * 0.16 + czOff
              ),
              facingAngle: czOff > 0 ? Math.PI : 0,
              label: `Kursi Kafe ${idx * 2 + cIdx + 1}`
            });
          });
        });
      }
      // -------------------------------------------------------------
      // F. LOBBY & RECEPTION (Minimalist Architectural Gallery Lobby)
      // -------------------------------------------------------------
      else if (room.type === 'lobby_reception') {
        const roomW = Math.max(3.5, maxX - minX);
        const cx = (minX + maxX) * 0.5;
        const cz = (minZ + maxZ) * 0.5;

        const recW = Math.min(2.8, roomW * 0.42);
        const receptionDesk = new THREE.Mesh(new THREE.BoxGeometry(recW, 0.98, 0.72), darkWoodMat);
        receptionDesk.position.set(cx, baseY + 0.49, minZ + 1.05);
        group.add(receptionDesk);

        const recTop = new THREE.Mesh(new THREE.BoxGeometry(recW + 0.1, 0.06, 0.8), tileMat);
        recTop.position.set(cx, baseY + 1.01, minZ + 1.05);
        group.add(recTop);

        const conciergeLamp = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.13, 0.24, 12), ledWarm);
        conciergeLamp.position.set(cx + recW * 0.32, baseY + 1.16, minZ + 1.05);
        group.add(conciergeLamp);

        // Linen Gallery Waiting Sofa Bench + Woven Rug
        const lobbyRug = new THREE.Mesh(new THREE.BoxGeometry(2.4, 0.015, 1.4), rugMat);
        lobbyRug.position.set(cx, baseY + 0.01, cz + 0.85);
        group.add(lobbyRug);

        const waitBase = new THREE.Mesh(new THREE.BoxGeometry(2.0, 0.14, 0.76), woodMat);
        waitBase.position.set(cx, baseY + 0.22, cz + 0.85);
        group.add(waitBase);
        const waitCushion = new THREE.Mesh(new THREE.BoxGeometry(1.94, 0.16, 0.72), fabricMat);
        waitCushion.position.set(cx, baseY + 0.37, cz + 0.85);
        group.add(waitCushion);

        InteriorInteractiveSystem.getInstance().registerSeat({
          id: `Seat_${buildingId}_L${layout.floorIndex}_lobby_wait`,
          type: 'sofa',
          buildingId,
          floorIndex: layout.floorIndex,
          worldPosition: new THREE.Vector3(
            buildingWorldPos.x + cx,
            buildingWorldPos.y + baseY + 0.45,
            buildingWorldPos.z + cz + 0.85
          ),
          facingAngle: 0,
          label: 'Bangku Galeri Lobi'
        });
      }
      // -------------------------------------------------------------
      // G. CONFERENCE ROOM (Meja Rapat Kayu Jati & Kursi Linen)
      // -------------------------------------------------------------
      else if (room.type === 'conference_room') {
        const roomW = Math.max(3.0, maxX - minX);
        const cx = (minX + maxX) * 0.5;
        const cz = (minZ + maxZ) * 0.5;

        const meetTableTop = new THREE.Mesh(new THREE.BoxGeometry(Math.min(3.0, roomW * 0.65), 0.05, 1.2), woodMat);
        meetTableTop.position.set(cx, baseY + 0.74, cz);
        group.add(meetTableTop);
        const meetPedestal = new THREE.Mesh(new THREE.BoxGeometry(1.4, 0.72, 0.45), darkWoodMat);
        meetPedestal.position.set(cx, baseY + 0.36, cz);
        group.add(meetPedestal);

        [-0.85, 0, 0.85].forEach((mx, idx) => {
          [-0.82, 0.82].forEach((mz, sideIdx) => {
            const seatPad = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.06, 0.42), fabricMat);
            seatPad.position.set(cx + mx, baseY + 0.44, cz + mz);
            group.add(seatPad);
            const chBack = new THREE.Mesh(new THREE.BoxGeometry(0.4, 0.42, 0.05), darkSteelMat);
            chBack.position.set(cx + mx, baseY + 0.68, cz + mz + (mz > 0 ? 0.19 : -0.19));
            group.add(chBack);

            if (idx === 1 && sideIdx === 0) {
              InteriorInteractiveSystem.getInstance().registerSeat({
                id: `Seat_${buildingId}_L${layout.floorIndex}_conf`,
                type: 'chair',
                buildingId,
                floorIndex: layout.floorIndex,
                worldPosition: new THREE.Vector3(
                  buildingWorldPos.x + cx + mx,
                  buildingWorldPos.y + baseY + 0.45,
                  buildingWorldPos.z + cz + mz
                ),
                facingAngle: 0,
                label: 'Kursi Rapat'
              });
            }
          });
        });

        const screen = new THREE.Mesh(new THREE.BoxGeometry(1.75, 0.9, 0.04), darkSteelMat);
        screen.position.set(cx, baseY + 1.52, minZ + 0.22);
        group.add(screen);
      }
      // -------------------------------------------------------------
      // H. OFFICE WORKSTATION (Studio Kerja Minimalis)
      // -------------------------------------------------------------
      else if (room.type === 'office_workstation') {
        const roomW = Math.max(3.2, maxX - minX);
        const cx = (minX + maxX) * 0.5;
        const cz = (minZ + maxZ) * 0.5;
        const cols = roomW >= 6.0 ? 2 : 1;

        for (let c = 0; c < cols; c++) {
          const offsetX = cols === 2 ? (c === 0 ? -roomW * 0.22 : roomW * 0.22) : 0;
          const deskTop = new THREE.Mesh(new THREE.BoxGeometry(1.65, 0.04, 0.76), woodMat);
          deskTop.position.set(cx + offsetX, baseY + 0.74, cz);
          group.add(deskTop);
          [-0.72, 0.72].forEach((lx) => {
            const deskFrame = new THREE.Mesh(new THREE.BoxGeometry(0.04, 0.72, 0.68), darkSteelMat);
            deskFrame.position.set(cx + offsetX + lx, baseY + 0.36, cz);
            group.add(deskFrame);
          });

          const monitor = new THREE.Mesh(new THREE.BoxGeometry(0.62, 0.36, 0.03), darkSteelMat);
          monitor.position.set(cx + offsetX, baseY + 0.98, cz - 0.18);
          group.add(monitor);

          const chSeat = new THREE.Mesh(new THREE.BoxGeometry(0.44, 0.06, 0.44), fabricMat);
          chSeat.position.set(cx + offsetX, baseY + 0.44, cz + 0.62);
          group.add(chSeat);
          const chBack = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.44, 0.05), darkSteelMat);
          chBack.position.set(cx + offsetX, baseY + 0.68, cz + 0.82);
          group.add(chBack);

          InteriorInteractiveSystem.getInstance().registerSeat({
            id: `Seat_${buildingId}_L${layout.floorIndex}_ws_${c}`,
            type: 'chair',
            buildingId,
            floorIndex: layout.floorIndex,
            worldPosition: new THREE.Vector3(
              buildingWorldPos.x + cx + offsetX,
              buildingWorldPos.y + baseY + 0.45,
              buildingWorldPos.z + cz + 0.62
            ),
            facingAngle: Math.PI,
            label: `Kursi Studio ${c + 1}`
          });
        }
      }
      // -------------------------------------------------------------
      // I. KITCHEN & DINING (Dapur Terazo & Meja Makan Kayu)
      // -------------------------------------------------------------
      else if (room.type === 'kitchen') {
        const islandBase = new THREE.Mesh(new THREE.BoxGeometry(1.65, 0.86, 0.66), darkWoodMat);
        islandBase.position.set(lp.x - 0.32, baseY + 0.43, lp.y);
        group.add(islandBase);

        const counterTop = new THREE.Mesh(new THREE.BoxGeometry(1.72, 0.05, 0.72), tileMat);
        counterTop.position.set(lp.x - 0.32, baseY + 0.885, lp.y);
        group.add(counterTop);

        const sinkMesh = new THREE.Mesh(new THREE.BoxGeometry(0.58, 0.03, 0.44), stainlessMat);
        sinkMesh.position.set(lp.x - 0.32, baseY + 0.915, lp.y);
        group.add(sinkMesh);

        const fridge = new THREE.Mesh(new THREE.BoxGeometry(0.68, 1.85, 0.58), ceramicMat);
        fridge.position.set(lp.x - 1.58, baseY + 0.925, lp.y - 0.05);
        group.add(fridge);

        const dinTableTop = new THREE.Mesh(new THREE.BoxGeometry(1.4, 0.045, 0.85), woodMat);
        dinTableTop.position.set(lp.x + 1.1, baseY + 0.74, lp.y);
        group.add(dinTableTop);
        [[-0.58, -0.34], [0.58, -0.34], [-0.58, 0.34], [0.58, 0.34]].forEach(([tx, tz]) => {
          const leg = new THREE.Mesh(new THREE.CylinderGeometry(0.028, 0.018, 0.72, 8), darkWoodMat);
          leg.position.set(lp.x + 1.1 + tx, baseY + 0.36, lp.y + tz);
          group.add(leg);
        });

        const chairOffsets = [
          [-0.45, -0.64, 0],
          [0.45, -0.64, 0],
          [-0.45, 0.64, Math.PI],
          [0.45, 0.64, Math.PI]
        ];
        chairOffsets.forEach(([cx, cz, rot], idx) => {
          const seatPad = new THREE.Mesh(new THREE.BoxGeometry(0.4, 0.05, 0.4), fabricMat);
          seatPad.position.set(lp.x + 1.1 + cx, baseY + 0.44, lp.y + cz);
          group.add(seatPad);
          const backPad = new THREE.Mesh(new THREE.BoxGeometry(0.38, 0.34, 0.04), darkWoodMat);
          backPad.position.set(lp.x + 1.1 + cx, baseY + 0.64, lp.y + cz + (cz > 0 ? 0.18 : -0.18));
          group.add(backPad);

          InteriorInteractiveSystem.getInstance().registerSeat({
            id: `Seat_${buildingId}_L${layout.floorIndex}_dining_${idx}`,
            type: 'chair',
            buildingId,
            floorIndex: layout.floorIndex,
            worldPosition: new THREE.Vector3(
              buildingWorldPos.x + lp.x + 1.1 + cx,
              buildingWorldPos.y + baseY + 0.45,
              buildingWorldPos.z + lp.y + cz
            ),
            facingAngle: rot,
            label: `Kursi Makan ${idx + 1}`
          });
        });
      }
      // -------------------------------------------------------------
      // J. BATHROOM (Kamar Mandi Travertine Minimalis)
      // -------------------------------------------------------------
      else if (room.type === 'bathroom') {
        const wcMesh = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.42, 0.6), ceramicMat);
        wcMesh.position.set(lp.x, baseY + 0.21, lp.y - 0.4);
        group.add(wcMesh);

        const vanity = new THREE.Mesh(new THREE.BoxGeometry(0.68, 0.78, 0.42), woodMat);
        vanity.position.set(lp.x - 0.45, baseY + 0.39, lp.y + 0.35);
        group.add(vanity);
        const basin = new THREE.Mesh(new THREE.CylinderGeometry(0.18, 0.15, 0.1, 14), ceramicMat);
        basin.position.set(lp.x - 0.45, baseY + 0.83, lp.y + 0.35);
        group.add(basin);

        const showerGlass = new THREE.Mesh(new THREE.BoxGeometry(0.03, 2.0, 0.9), glassMat);
        showerGlass.position.set(lp.x + 0.55, baseY + 1.0, lp.y + 0.3);
        group.add(showerGlass);
      }
      // -------------------------------------------------------------
      // K. TERRACE / PENDOPO OPEN PAVILION (Teras Santai Kayu & Tanaman)
      // -------------------------------------------------------------
      else if (room.type === 'terrace') {
        const benchPlinth = new THREE.Mesh(new THREE.BoxGeometry(1.75, 0.16, 0.68), woodMat);
        benchPlinth.position.set(lp.x - 0.5, baseY + 0.24, lp.y);
        group.add(benchPlinth);
        const benchPad = new THREE.Mesh(new THREE.BoxGeometry(1.68, 0.12, 0.62), fabricMat);
        benchPad.position.set(lp.x - 0.5, baseY + 0.38, lp.y);
        group.add(benchPad);

        const teaTable = new THREE.Mesh(new THREE.CylinderGeometry(0.36, 0.36, 0.04, 18), woodMat);
        teaTable.position.set(lp.x + 0.72, baseY + 0.4, lp.y);
        group.add(teaTable);
        const teaLeg = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.14, 0.38, 12), darkWoodMat);
        teaLeg.position.set(lp.x + 0.72, baseY + 0.19, lp.y);
        group.add(teaLeg);

        const planterPot = new THREE.Mesh(new THREE.CylinderGeometry(0.22, 0.17, 0.42, 14), ceramicMat);
        planterPot.position.set(lp.x + 1.38, baseY + 0.21, lp.y);
        group.add(planterPot);
        const planterLeaf = new THREE.Mesh(new THREE.DodecahedronGeometry(0.3, 0), foliageMat);
        planterLeaf.position.set(lp.x + 1.38, baseY + 0.68, lp.y);
        group.add(planterLeaf);

        InteriorInteractiveSystem.getInstance().registerSeat({
          id: `Seat_${buildingId}_L${layout.floorIndex}_terrace_bench`,
          type: 'sofa',
          buildingId,
          floorIndex: layout.floorIndex,
          worldPosition: new THREE.Vector3(
            buildingWorldPos.x + lp.x - 0.5,
            buildingWorldPos.y + baseY + 0.45,
            buildingWorldPos.z + lp.y
          ),
          facingAngle: 0,
          label: 'Bangku Teras Pendopo'
        });
      }
      // -------------------------------------------------------------
      // L. CORRIDOR / SERVICE / GENERIC (Gallery Console & Potted Foliage)
      // -------------------------------------------------------------
      else {
        const benchBase = new THREE.Mesh(new THREE.BoxGeometry(1.35, 0.16, 0.48), woodMat);
        benchBase.position.set(lp.x, baseY + 0.24, lp.y);
        group.add(benchBase);
        const benchCushion = new THREE.Mesh(new THREE.BoxGeometry(1.3, 0.08, 0.44), fabricMat);
        benchCushion.position.set(lp.x, baseY + 0.36, lp.y);
        group.add(benchCushion);

        const pot = new THREE.Mesh(new THREE.CylinderGeometry(0.18, 0.14, 0.36, 12), ceramicMat);
        pot.position.set(lp.x + 0.95, baseY + 0.18, lp.y);
        group.add(pot);
        const leaf = new THREE.Mesh(new THREE.DodecahedronGeometry(0.24, 0), foliageMat);
        leaf.position.set(lp.x + 0.95, baseY + 0.55, lp.y);
        group.add(leaf);

        InteriorInteractiveSystem.getInstance().registerSeat({
          id: `Seat_${buildingId}_L${layout.floorIndex}_hall_bench`,
          type: 'sofa',
          buildingId,
          floorIndex: layout.floorIndex,
          worldPosition: new THREE.Vector3(
            buildingWorldPos.x + lp.x,
            buildingWorldPos.y + baseY + 0.45,
            buildingWorldPos.z + lp.y
          ),
          facingAngle: 0,
          label: 'Bangku Galeri'
        });
      }

      // Clamp all room fixtures & procedural furniture as a coherent cluster inside both the room's own
      // partition-cleared bounds (0.14m clear of partition walls/door frames) and the >= 0.18m/side exterior inset envelope.
      group.updateMatrixWorld(true);
      const wallClearPad = 0.14;
      const roomMinX = Math.min(
        Math.max(minXLimit, minX + wallClearPad),
        (minX + maxX) * 0.5 - 0.2
      );
      const roomMaxX = Math.max(
        Math.min(maxXLimit, maxX - wallClearPad),
        (minX + maxX) * 0.5 + 0.2
      );
      const roomMinZ = Math.min(
        Math.max(minZLimit, minZ + wallClearPad),
        (minZ + maxZ) * 0.5 - 0.2
      );
      const roomMaxZ = Math.max(
        Math.min(maxZLimit, maxZ - wallClearPad),
        (minZ + maxZ) * 0.5 + 0.2
      );
      const targetMinX = THREE.MathUtils.clamp(roomMinX, minXLimit, maxXLimit);
      const targetMaxX = THREE.MathUtils.clamp(roomMaxX, targetMinX + 0.2, maxXLimit);
      const targetMinZ = THREE.MathUtils.clamp(roomMinZ, minZLimit, maxZLimit);
      const targetMaxZ = THREE.MathUtils.clamp(roomMaxZ, targetMinZ + 0.2, maxZLimit);
      const interiorSpanX = Math.max(0.2, targetMaxX - targetMinX);
      const interiorSpanZ = Math.max(0.2, targetMaxZ - targetMinZ);
      const clusterBox = new THREE.Box3();
      const itemBox = new THREE.Box3();
      for (let ci = roomObjectsStartIdx; ci < group.children.length; ci++) {
        itemBox.setFromObject(group.children[ci]);
        if (!itemBox.isEmpty()) clusterBox.union(itemBox);
      }
      if (!clusterBox.isEmpty()) {
        const cSpanX = clusterBox.max.x - clusterBox.min.x;
        const cSpanZ = clusterBox.max.z - clusterBox.min.z;
        const cCenterX = (clusterBox.min.x + clusterBox.max.x) * 0.5;
        const cCenterZ = (clusterBox.min.z + clusterBox.max.z) * 0.5;
        const sx = cSpanX > interiorSpanX ? interiorSpanX / cSpanX : 1;
        const sz = cSpanZ > interiorSpanZ ? interiorSpanZ / cSpanZ : 1;
        if (sx < 1 || sz < 1) {
          for (let ci = roomObjectsStartIdx; ci < group.children.length; ci++) {
            const obj = group.children[ci];
            obj.position.x = cCenterX + (obj.position.x - cCenterX) * sx;
            obj.position.z = cCenterZ + (obj.position.z - cCenterZ) * sz;
            obj.scale.x *= sx;
            obj.scale.z *= sz;
            obj.updateMatrixWorld(true);
          }
          clusterBox.makeEmpty();
          for (let ci = roomObjectsStartIdx; ci < group.children.length; ci++) {
            itemBox.setFromObject(group.children[ci]);
            if (!itemBox.isEmpty()) clusterBox.union(itemBox);
          }
        }
        let shiftX = 0;
        let shiftZ = 0;
        if (clusterBox.min.x < targetMinX) {
          shiftX = targetMinX - clusterBox.min.x;
        } else if (clusterBox.max.x > targetMaxX) {
          shiftX = -(clusterBox.max.x - targetMaxX);
        }
        if (clusterBox.min.z < targetMinZ) {
          shiftZ = targetMinZ - clusterBox.min.z;
        } else if (clusterBox.max.z > targetMaxZ) {
          shiftZ = -(clusterBox.max.z - targetMaxZ);
        }
        if (shiftX !== 0 || shiftZ !== 0) {
          for (let ci = roomObjectsStartIdx; ci < group.children.length; ci++) {
            const obj = group.children[ci];
            obj.position.x += shiftX;
            obj.position.z += shiftZ;
          }
        }
      }
    }

    // Freeze static interior matrices (doors & animated fan blades keep matrixAutoUpdate = true)
    group.traverse((child) => {
      if (child !== group && !child.userData?.isAnimated) {
        child.matrixAutoUpdate = false;
        child.updateMatrix();
      }
    });
    group.updateMatrixWorld(true);

    return group;
  }
}
