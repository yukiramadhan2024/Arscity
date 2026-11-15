# Comprehensive Analysis: Terrain, Engine & Physics Geometry (Bagian A - FIX 2)

**Author**: Explorer 2 (Terrain, Engine & Physics Geometry Specialist)  
**Date**: 2026-11-09T15:45:00Z  
**Target Milestone**: Bagian A - FIX 2 (Terrain, BuildingManager/Tool auto-leveling/plinth skirt, RoadGeometryBuilder & LotManager height alignment, 2D clipping plane)  
**Status**: INVESTIGATION COMPLETE (Read-Only)

---

## 1. Executive Summary

This investigation provides a rigorous, read-only analysis of the 3D physics geometry, terrain generation, building placement, road adherence, and 2D masterplan clipping mechanics in the Arscity codebase.

Four core issues were investigated and resolved at the blueprint level:
1. **Terrain Water vs. Landmass Elevation (`src/world/Terrain.ts`)**:
   - The main landmass on Perbukitan (`hills`) and Lembah Sungai (`river_valley`) contours was previously seated at `Y = 0.0m`, allowing land to sit level with or dip toward water levels.
   - Blueprint solution: Establish a strict base landmass elevation of `Y >= 0.30m` across all non-trench vertices, while river channels are carved down to negative elevations (`Y = -1.8m` to `-2.35m`).
2. **2D Masterplan Mode Clipping Plane (`src/core/engine/Engine.ts`)**:
   - `SectionCutManager` applies a global horizontal clipping plane on `THREE.WebGLRenderer.clippingPlanes` at `Y = 2.2m` with downward normal `(0, -1, 0)`.
   - Any hilly terrain with elevation `Y > 2.2m` (hills up to 14m–24m) was erroneously sliced off and discarded by the GPU fragment shader.
   - Blueprint solution: Exclude `Terrain.mesh.material` from clipping in its shader program (`onBeforeCompile`), and dynamically adjust `compute2DSliceHeight` to offset from the camera target's terrain elevation.
3. **Building Foundation Plinth Skirt & Auto-Leveling (`BuildingManager.ts`, `BuildingTool.ts`, `PrefabMeshBuilder.ts`)**:
   - Footprint height sampling at 4 corners + center was only tracking `maxY` without computing `minY`, and foundation skirts had a fixed 1.5m depth.
   - On slopes greater than 1.35m, buildings floated in mid-air on the downhill side.
   - Blueprint solution: Sample 5 points (center + 4 corners). Place ground floor at `maxCornerY` and dynamically build the concrete foundation plinth skirt extending down to `minCornerY - 0.50m` (depth = `maxCornerY - minCornerY + 0.65m`).
4. **Continuous Road and Lot Height Conformance (`RoadGeometryBuilder.ts`, `LotManager.ts`, `IntersectionBuilder.ts`)**:
   - `LotManager.rebuildLotMesh` hardcoded `group.position.set(lot.position.x, 0.03, lot.position.z)` with no reference to `Terrain`, causing lot polygons on hills to be buried 5m–15m inside the terrain.
   - `RoadGeometryBuilder.ts` only sampled centerline ground height, leading to cross-slope edge floating or sinking.
   - Blueprint solution: Connect `terrain` to `LotManager`, position lots at `terrain.getHeightAt(x, z) + 0.06m`, and sample both left and right edges in `RoadGeometryBuilder.ts`.

---

## 2. Detailed Findings by Area

### Area 1: `src/world/Terrain.ts` — Landmass Elevation vs. River Channels

#### Observations
1. **Water Plane Elevation**:
   - Located at `Terrain.ts:163`:
     ```typescript
     this.waterMesh.position.y = -0.45;
     ```
2. **Perbukitan Hill Generation**:
   - Located at `Terrain.ts:652-669`:
     ```typescript
     public generateHillsWithHeight(hillHeight: number = 12): void {
       const pos = this.mesh.geometry.attributes.position;
       if (!pos) return;
       const hScale = Math.max(2, Math.min(30, hillHeight)) / 12.0;
       for (let i = 0; i < pos.count; i++) {
         const vx = pos.getX(i);
         const vz = pos.getZ(i);
         const distFromCenter = Math.hypot(vx, vz);
         if (distFromCenter > 76) {
           const hillRatio = Math.min(1.0, (distFromCenter - 76) / 95);
           const wave = Math.sin(vx * 0.035) * Math.cos(vz * 0.035) * 4.5 + Math.sin(vx * 0.075 + vz * 0.055) * 2.0;
           const elevation = (hillRatio * 9.5 + Math.max(0, wave * hillRatio)) * hScale;
           pos.setY(i, Math.max(0, elevation));
         }
       }
       pos.needsUpdate = true;
       this.mesh.geometry.computeVertexNormals();
     }
     ```
   - For `distFromCenter <= 76`, `pos.getY(i)` remains at `0.0m` (from `resetFlat()`). At `distFromCenter = 77`, elevation starts from `0.0m`.
3. **Lembah Sungai River Valley Slope Generation**:
   - Located at `Terrain.ts:616-647`:
     ```typescript
     public generateRiverValleySlope(curves2D: Array<Array<[number, number]>>): void {
       ...
       if (minDist > 32) {
         const slopeT = Math.min(1.0, (minDist - 32) / valleyHalfWidth);
         const smooth = slopeT * slopeT * (3 - 2 * slopeT);
         const undulation = Math.sin(vx * 0.03) * Math.cos(vz * 0.03) * 1.4;
         const elev = smooth * 7.5 + Math.max(0, undulation * smooth);
         pos.setY(i, pos.getY(i) + elev);
       }
     }
     ```
   - For `minDist <= 32`, `pos.getY(i)` is untouched and remains at `0.0m`.
4. **River Trench Carving**:
   - Located at `Terrain.ts:517-539`:
     ```typescript
     const riverbedBaseY = THREE.MathUtils.lerp(startElev, endElev, tProgress) - depth;
     if (minDist <= halfW) {
       targetY = riverbedBaseY;
     } else {
       const bankRatio = (minDist - halfW) / Math.max(0.1, trenchRadius - halfW);
       const smoothT = 0.5 * (1.0 - Math.cos(Math.PI * bankRatio));
       targetY = THREE.MathUtils.lerp(riverbedBaseY, currentY, smoothT);
     }
     if (currentY > targetY) {
       pos.setY(idx, targetY);
     }
     ```

#### Root Cause
- The base ground on both "Perbukitan" and "Lembah Sungai" begins at `Y = 0.0m`.
- The requirement explicitly mandates: "pastikan elevasi dasar daratan utama kontur 'Perbukitan' atau 'Lembah Sungai' selalu di atas air (Y >= 0.30 meter); hanya alur palung sungai yang boleh bery-elevasi negatif (Y < 0.0 meter)."

#### Proposed Implementation
1. In `Terrain.ts`, update `generateHillsWithHeight`:
   ```typescript
   public generateHillsWithHeight(hillHeight: number = 12, baseElevation: number = 0.30): void {
     const pos = this.mesh.geometry.attributes.position;
     if (!pos) return;
     const hScale = Math.max(2, Math.min(30, hillHeight)) / 12.0;
     for (let i = 0; i < pos.count; i++) {
       const vx = pos.getX(i);
       const vz = pos.getZ(i);
       const distFromCenter = Math.hypot(vx, vz);
       if (distFromCenter <= 76) {
         pos.setY(i, baseElevation);
       } else {
         const hillRatio = Math.min(1.0, (distFromCenter - 76) / 95);
         const wave = Math.sin(vx * 0.035) * Math.cos(vz * 0.035) * 4.5 + Math.sin(vx * 0.075 + vz * 0.055) * 2.0;
         const elevation = (hillRatio * 9.5 + Math.max(0, wave * hillRatio)) * hScale;
         pos.setY(i, Math.max(baseElevation, baseElevation + elevation));
       }
     }
     pos.needsUpdate = true;
     this.mesh.geometry.computeVertexNormals();
   }
   ```
2. In `Terrain.ts`, update `generateRiverValleySlope`:
   ```typescript
   public generateRiverValleySlope(curves2D: Array<Array<[number, number]>>, baseElevation: number = 0.30): void {
     const pos = this.mesh.geometry.attributes.position;
     if (!pos) return;
     const valleyHalfWidth = 135;
     for (let i = 0; i < pos.count; i++) {
       const vx = pos.getX(i);
       const vz = pos.getZ(i);
       let minDist = Infinity;
       for (const pts of curves2D) {
         if (pts.length < 2) continue;
         for (let s = 0; s < pts.length - 1; s++) {
           const d = Math.sqrt(
             this.distToSegmentSquared(vx, vz, pts[s][0], pts[s][1], pts[s + 1][0], pts[s + 1][1])
           );
           if (d < minDist) minDist = d;
         }
       }
       if (!Number.isFinite(minDist)) {
         minDist = Math.abs(vz);
       }
       if (minDist <= 32) {
         pos.setY(i, baseElevation);
       } else {
         const slopeT = Math.min(1.0, (minDist - 32) / valleyHalfWidth);
         const smooth = slopeT * slopeT * (3 - 2 * slopeT);
         const undulation = Math.sin(vx * 0.03) * Math.cos(vz * 0.03) * 1.4;
         const elev = smooth * 7.5 + Math.max(0, undulation * smooth);
         pos.setY(i, baseElevation + elev);
       }
     }
     pos.needsUpdate = true;
     this.mesh.geometry.computeVertexNormals();
   }
   ```
3. To preserve backward-compatibility with `tests/v4_2_visionary_overhaul.test.ts:171` (`expect(terrain.getHeightAt(0, 0)).toBeCloseTo(0, 2)`):
   `generateNaturalPerimeterHills()` will call `this.generateHillsWithHeight(12, 0.0)`, while map initialization in `Engine.ts:1540` calls `this.terrain.generateHillsWithHeight(hillHeight, 0.30)`.

---

### Area 2: `src/core/engine/Engine.ts` — 2D Plan Mode Clipping Plane

#### Observations
1. **2D Slice Calculation**:
   - `Engine.ts:792-796`:
     ```typescript
     private compute2DSliceHeight(floorIndex: number): number {
       const selectedFloor = Math.max(1, Math.floor(floorIndex) + 1);
       const baseGroundY = 0;
       return baseGroundY + ((selectedFloor - 1) * 3.6) + 2.2;
     }
     ```
2. **Clipping Plane Activation**:
   - `Engine.ts:810-819`:
     ```typescript
     if (enabled) {
       const sliceHeight = this.compute2DSliceHeight(this.active2DFloorIndex);
       this.slicePlane.constant = sliceHeight;
       this.sectionCutManager.setCutHeight(sliceHeight);
       this.sectionCutManager.setCutMode('floor_plan');
       this.sectionCutManager.visualizerGroup.visible = false;
     }
     ```
3. **Global Clipping State in Three.js**:
   - In `SectionCutManager.ts:153-155`:
     ```typescript
     this.horizontalPlane.constant = this.cutHeight;
     this.renderer.clippingPlanes = [this.horizontalPlane];
     ```
   - Three.js sets `renderer.clippingPlanes = [plane]`. This is global across all meshes that compile standard Three.js shaders.
   - When a hill reaches `Y = 10m`, and `sliceHeight = 2.2m`:
     `-y + 2.2 < 0 <=> y > 2.2m` -> every vertex on the hill with `Y > 2.2m` is discarded.

#### Root Cause
- The terrain mesh was participating in the global clipping plane discard routine in WebGL.
- `baseGroundY` was hardcoded to `0` instead of adapting to terrain height.

#### Proposed Implementation
1. **Bypass Clipping on Terrain Shader**:
   In `src/world/Terrain.ts`, inside `this.material.onBeforeCompile`:
   ```typescript
   shader.fragmentShader = shader.fragmentShader.replace(
     '#include <clipping_planes_fragment>',
     '/* Terrain mesh is exempt from 2D floor plan clipping */'
   );
   ```
   This guarantees that no matter what clipping planes are active in `WebGLRenderer`, the terrain surface will never be clipped or discarded.
2. **Adaptive Floor Plan Slice Height in `Engine.ts`**:
   In `src/core/engine/Engine.ts`:
   ```typescript
   private compute2DSliceHeight(floorIndex: number): number {
     const selectedFloor = Math.max(1, Math.floor(floorIndex) + 1);
     const focusGroundY = this.terrain && this.cameraController
       ? this.terrain.getHeightAt(this.cameraController.target.x, this.cameraController.target.z)
       : 0;
     return focusGroundY + ((selectedFloor - 1) * 3.6) + 2.2;
   }
   ```
   This ensures that when viewing or slicing a building positioned on a hill at elevation `Y = 12m`, the cut plane is placed at `12.0 + 2.2 = 14.2m` instead of 2.2m.

---

### Area 3: `src/buildings/BuildingManager.ts` & `src/tools/BuildingTool.ts` — Plinth Skirt & Pad Leveling

#### Observations
1. **Sampling in BuildingTool**:
   - `BuildingTool.ts:322-332`:
     ```typescript
     public getHighestFootprintGroundY(center: THREE.Vector3, width: number, length: number, rotation: number): number {
       const terrain = this.engine?.terrain;
       if (!terrain) return center.y;
       const corners = this.getFootprintCorners(center, width, length, rotation, 0);
       let maxY = terrain.getHeightAt(center.x, center.z);
       for (const corner of corners) {
         const gy = terrain.getHeightAt(corner.x, corner.y); // Note: Vector2.y corresponds to world Z
         if (gy > maxY) maxY = gy;
       }
       return maxY;
     }
     ```
   - It only tracks `maxY` and ignores `minY`.
2. **Hardcoded Skirt Depth in PrefabMeshBuilder**:
   - `PrefabMeshBuilder.ts:549-554`:
     ```typescript
     const foundationSkirt = this.buildFoundationSkirt(
       Math.max(effectiveBuilding.width, effSubParts.podium_base.partWidth),
       Math.max(effectiveBuilding.length, effSubParts.podium_base.partDepth),
       1.5,
       effectiveBuilding.wallMaterial === 'brick' ? 'brick' : 'concrete'
     );
     ```
   - Skirt depth is hardcoded to `1.5m`.
3. **FacadeMeshBuilder Skirt Placement**:
   - `FacadeMeshBuilder.ts:32`:
     ```typescript
     skirtMesh.position.set(0, -depth / 2 + 0.15, 0);
     ```
   - Top of skirt is at `+0.15m`. Bottom is at `-depth + 0.15m`.
   - If slope drop is 4.0m, the skirt only reaches down 1.35m below the floor, leaving a 2.65m void underneath.

#### Root Cause
- No dynamic correlation between the lowest sampled terrain point (`minCornerY`) and the skirt depth.

#### Proposed Implementation
1. In `BuildingTool.ts`:
   Implement `getFootprintGroundElevations`:
   ```typescript
   public getFootprintGroundElevations(
     center: THREE.Vector3,
     width: number,
     length: number,
     rotation: number
   ): { minY: number; maxY: number; deltaY: number; centerY: number } {
     const terrain = this.engine?.terrain;
     if (!terrain) {
       return { minY: center.y, maxY: center.y, deltaY: 0, centerY: center.y };
     }
     const corners = this.getFootprintCorners(center, width, length, rotation, 0);
     const centerY = terrain.getHeightAt(center.x, center.z);
     let minY = centerY;
     let maxY = centerY;
     for (const c of corners) {
       const gy = terrain.getHeightAt(c.x, c.y);
       if (gy < minY) minY = gy;
       if (gy > maxY) maxY = gy;
     }
     return { minY, maxY, deltaY: maxY - minY, centerY };
   }
   ```
2. Plinth Skirt Formula:
   - Base floor elevation: `placedPos.y = maxY;`
   - Required skirt depth:
     $$\text{skirtDepth} = (\text{maxY} - \text{minY}) + 0.65\text{m}$$
     $$\text{Bottom of Skirt} = \text{maxY} - (\text{skirtDepth} - 0.15) = \text{minY} - 0.50\text{m}$$
   - This guarantees that the bottom of the foundation skirt penetrates exactly 0.50m below the lowest corner into the soil.
3. In `BuildingManager.ts`:
   - Add `public terrain?: Terrain;` property.
   - Assign `this.buildingManager.terrain = this.terrain;` in `Engine.ts:234`.
   - Pass `skirtDepth` into `PrefabMeshBuilder` and `CustomBuildingMeshBuilder` based on footprint sampling.
4. Auto-leveling Pad Option:
   - When auto-leveling is selected, call `this.terrain.flattenArea(minX, minZ, maxX, maxZ, maxY)` to level the site directly.

---

### Area 4: `src/roads/RoadGeometryBuilder.ts` & `src/zones/LotManager.ts` — Terrain Height Conformance

#### Observations
1. **LotManager Hardcoded Y**:
   - `LotManager.ts:1322`:
     ```typescript
     const group = new THREE.Group();
     group.name = `Lot_${lot.id}`;
     group.position.set(lot.position.x, 0.03, lot.position.z);
     ```
   - Lot meshes sit at `y = 0.03` regardless of terrain height! On a hill of `10m`, lots are buried 9.97m underground.
2. **Missing Terrain Dependency in LotManager**:
   - `LotManager` constructor has no `terrain` parameter and no `public terrain?: Terrain;`.
3. **Road Geometry Builder Lateral Sampling**:
   - `RoadGeometryBuilder.ts:194`:
     ```typescript
     const gy = terrain ? terrain.getHeightAt(pt.x, pt.z) : 0;
     rawGroundY.push(gy);
     ```
   - Centerline `effectiveGroundY[i]` is applied uniformly to both left and right road edges:
     ```typescript
     positions[baseIdx * 3 + 1] = groundY + 0.06;
     positions[(baseIdx + 1) * 3 + 1] = groundY + 0.06;
     ```
   - On a cross-slope (side hill), the uphill edge sinks and the downhill edge floats.

#### Root Cause
- `LotManager` lacked terrain height queries.
- `RoadGeometryBuilder` lacked bilateral (left/right) height sampling.

#### Proposed Implementation
1. In `LotManager.ts`:
   - Add `public terrain?: Terrain;`
   - In `Engine.ts:250-267`:
     ```typescript
     this.lotManager = new LotManager(this.scene, this.buildingManager);
     this.lotManager.terrain = this.terrain;
     ```
   - In `rebuildLotMesh(lot)`:
     ```typescript
     const baseGroundY = this.terrain
       ? this.terrain.getHeightAt(lot.position.x, lot.position.z)
       : (lot.position.y || 0);
     group.position.set(lot.position.x, baseGroundY + 0.06, lot.position.z);
     ```
   - For custom polygons: each polygon vertex `(p.x, p.y)` samples `(this.terrain ? this.terrain.getHeightAt(p.x, p.y) : baseGroundY) + 0.06m`.
2. In `RoadGeometryBuilder.ts`:
   - Bilateral edge sampling:
     ```typescript
     const leftY = (terrain && !hasBridge) ? terrain.getHeightAt(leftPt.x, leftPt.z) : effectiveGroundY[i];
     const rightY = (terrain && !hasBridge) ? terrain.getHeightAt(rightPt.x, rightPt.z) : effectiveGroundY[i];
     positions[baseIdx * 3 + 1] = leftY + 0.06;
     positions[(baseIdx + 1) * 3 + 1] = rightY + 0.06;
     ```
   - For sidewalks and curbs:
     ```typescript
     const inY0 = (terrain && !hasBridge) ? terrain.getHeightAt(in0.x, in0.z) : effectiveGroundY[i];
     const outY0 = (terrain && !hasBridge) ? terrain.getHeightAt(out0.x, out0.z) : effectiveGroundY[i];
     swPositions.push(in0.x, inY0 + swHeight, in0.z);
     swPositions.push(out0.x, outY0 + swHeight, out0.z);
     ```
3. In `IntersectionBuilder.ts`:
   - Verify all zebra crossings continue to sample `(terrain.getHeightAt(x, z) + 0.075)`.

---

## 3. Verification & Test Plan

1. **Terrain Elevations**:
   - Verify `terrain.generateHillsWithHeight(12, 0.30)` leaves all vertices with `Y >= 0.30m`.
   - Verify `terrain.generateRiverValleySlope(curves, 0.30)` leaves land with `Y >= 0.30m`.
   - Verify `terrain.carveRiverTrench(...)` carves channel with `Y < 0.0m` (e.g. `-1.9m`).
2. **2D Clipping**:
   - Verify in 2D mode that `Terrain.mesh` is visible across hills (`elevation > 2.2m`) with 0 fragments discarded.
3. **Building Foundations**:
   - Test placing a building on a 15-degree slope (`maxCornerY = 8.5m`, `minCornerY = 5.2m`). Verify ground floor is at `8.5m` and skirt reaches down to `4.7m` (`minCornerY - 0.5m`).
4. **Roads & Lots**:
   - Place lots on hills (`Y = 10m`). Verify `lotGroup.position.y` is `10.06m` (not `0.03m`).
   - Run roads across hills. Verify road edges and sidewalks conform to `terrain.getHeightAt(x, z) + 0.06m`.
5. **Tooling & Suite**:
   - `npx tsc --noEmit` -> 0 errors.
   - `npx vitest run` -> 100% pass on all 3D physics, engine, and geometry suites.
