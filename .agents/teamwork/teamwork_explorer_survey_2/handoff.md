# Handoff Report: Explorer 2 (Terrain, Engine & Physics Geometry Specialist)

**State Folder**: `c:\Projects\Arscity\.agents\teamwork\teamwork_explorer_survey_2\`  
**Target Milestone**: Bagian A - FIX 2 (Terrain, Engine 2D clipping, BuildingManager/Tool plinth skirt, RoadGeometryBuilder & LotManager height alignment)  
**Date**: 2026-11-09T15:46:00Z  
**Type**: Hard (Task Complete)

---

## 1. Observation

1. **`src/world/Terrain.ts`**:
   - Lines 162-163:
     ```typescript
     this.waterMesh = new THREE.Mesh(waterGeom, waterMat);
     this.waterMesh.position.y = -0.45;
     ```
   - Lines 652-666 (`generateHillsWithHeight`):
     ```typescript
     public generateHillsWithHeight(hillHeight: number = 12): void {
       ...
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
     ```
     For `distFromCenter <= 76`, `pos.getY(i)` remains at `0.0m` (from `resetFlat()`).
   - Lines 637-643 (`generateRiverValleySlope`):
     ```typescript
     if (minDist > 32) {
       const slopeT = Math.min(1.0, (minDist - 32) / valleyHalfWidth);
       const smooth = slopeT * slopeT * (3 - 2 * slopeT);
       const undulation = Math.sin(vx * 0.03) * Math.cos(vz * 0.03) * 1.4;
       const elev = smooth * 7.5 + Math.max(0, undulation * smooth);
       pos.setY(i, pos.getY(i) + elev);
     }
     ```
     For `minDist <= 32`, `pos.getY(i)` is untouched and remains at `0.0m`.
   - Lines 517-539 (`carveRiverTrench`):
     `const riverbedBaseY = THREE.MathUtils.lerp(startElev, endElev, tProgress) - depth;`
     When `depth = 2.2` or `2.35`, the river bottom is negative (`-2.2m`).

2. **`src/core/engine/Engine.ts` and `src/analysis/SectionCutManager.ts`**:
   - `Engine.ts:792-796`:
     ```typescript
     private compute2DSliceHeight(floorIndex: number): number {
       const selectedFloor = Math.max(1, Math.floor(floorIndex) + 1);
       const baseGroundY = 0;
       return baseGroundY + ((selectedFloor - 1) * 3.6) + 2.2;
     }
     ```
   - `Engine.ts:810-818`:
     ```typescript
     if (enabled) {
       const sliceHeight = this.compute2DSliceHeight(this.active2DFloorIndex);
       this.slicePlane.constant = sliceHeight;
       this.sectionCutManager.setCutHeight(sliceHeight);
       this.sectionCutManager.setCutMode('floor_plan');
     ```
   - `SectionCutManager.ts:40, 153-155`:
     ```typescript
     this.horizontalPlane = new THREE.Plane(new THREE.Vector3(0, -1, 0), this.cutHeight);
     ...
     this.horizontalPlane.constant = this.cutHeight;
     this.renderer.clippingPlanes = [this.horizontalPlane];
     ```
   - Three.js evaluates `dot((0, -1, 0), vertex) + 2.2 < 0 <=> -y + 2.2 < 0 <=> y > 2.2m`. Every mesh using standard shaders has its fragments discarded if `y > 2.2m`. Thus, hills up to 14m–24m are sliced open in 2D Plan mode.

3. **`src/buildings/BuildingManager.ts`, `src/tools/BuildingTool.ts`, and `src/buildings/builders/FacadeMeshBuilder.ts`**:
   - `BuildingTool.ts:322-332` (`getHighestFootprintGroundY`):
     Computes only `maxY` across center and 4 corners. `minY` is ignored.
   - `BuildingTool.ts:440-442`:
     `placedPos.y = highestY;`
   - `PrefabMeshBuilder.ts:549-554`:
     ```typescript
     const foundationSkirt = this.buildFoundationSkirt(
       Math.max(effectiveBuilding.width, effSubParts.podium_base.partWidth),
       Math.max(effectiveBuilding.length, effSubParts.podium_base.partDepth),
       1.5,
       effectiveBuilding.wallMaterial === 'brick' ? 'brick' : 'concrete'
     );
     ```
   - `FacadeMeshBuilder.ts:32`:
     ```typescript
     skirtMesh.position.set(0, -depth / 2 + 0.15, 0);
     ```
     With fixed `depth = 1.5m`, bottom of skirt is at `-1.5 + 0.15 = -1.35m`. If slope drop is > 1.35m, a floating void appears between the skirt bottom and the ground.
   - `BuildingManager.ts` lacks a `terrain` property.

4. **`src/roads/RoadGeometryBuilder.ts` and `src/zones/LotManager.ts`**:
   - `LotManager.ts:1321-1322`:
     ```typescript
     const group = new THREE.Group();
     group.name = `Lot_${lot.id}`;
     group.position.set(lot.position.x, 0.03, lot.position.z);
     ```
     Hardcodes `Y = 0.03` with no terrain height query. On a 10m hill, lots are buried 9.97m underground.
   - `RoadGeometryBuilder.ts:194, 278-286`:
     Samples only centerline `gy`. Left and right vertices both use `groundY + 0.06m`, causing edge sinking or floating on cross-slopes.

---

## 2. Logic Chain

1. **Terrain Water vs. Landmass Elevation**:
   - From Obs 1.2 and 1.3, Perbukitan and Lembah Sungai generators previously left the buildable basin and riverbank margins at `Y = 0.0m`.
   - From Obs 1.1, the water mesh is at `Y = -0.45m`. Land at `Y = 0.0m` has only 0.45m freeboard, which causes edge clipping or submersion.
   - Initializing non-river vertices to `baseElevation = 0.30m` in `generateHillsWithHeight` and `generateRiverValleySlope` guarantees that all main landmass vertices have `Y >= 0.30m`.
   - From Obs 1.4, `carveRiverTrench` carves down by 2.2m to 2.35m, resulting in riverbed elevation `0.30 - 2.2 = -1.9m` (strictly `< 0.0m`). Only the river channel descends below 0.0m, fulfilling Requirement R1/FIX 2.

2. **2D Masterplan Mode Clipping Plane**:
   - From Obs 2.1–2.3, `SectionCutManager` activates `renderer.clippingPlanes = [this.horizontalPlane]` with `constant = 2.2m`.
   - Three.js discards any geometry with `Y > 2.2m`. Because `Terrain.mesh` used standard shaders, any hill higher than 2.2m was cut open.
   - In `Terrain.ts` `onBeforeCompile`, removing `#include <clipping_planes_fragment>` eliminates the discard instruction from the GPU fragment shader for the terrain mesh. Thus, `Terrain.mesh` remains 100% visible across all hill contours regardless of active clipping planes.
   - Adapting `compute2DSliceHeight` to `targetGroundY + ((selectedFloor - 1) * 3.6) + 2.2` ensures buildings on hills are sliced accurately at their local floor elevations.

3. **Building Plinth Skirt & Pad Leveling**:
   - From Obs 3.1–3.4, buildings are placed at `maxCornerY`, but the skirt depth is fixed to `1.5m`. On a slope with elevation delta $\Delta Y > 1.35\text{m}$, the building floats in mid-air on the downhill side.
   - Sampling 5 points (center + 4 corners) yields `minCornerY` and `maxCornerY`.
   - By calculating `skirtDepth = (maxCornerY - minCornerY) + 0.65m`, the skirt bottom is at `maxCornerY - (skirtDepth - 0.15) = minCornerY - 0.50m`.
   - The foundation plinth skirt penetrates exactly 0.50m into the soil below the lowest corner, eliminating floating gaps while keeping the floor at `maxCornerY` so no room sinks into the slope.

4. **Road and Lot Conformance**:
   - From Obs 4.1, `LotManager` hardcodes `group.position.y = 0.03m` because it has no reference to `terrain`.
   - Injecting `terrain` into `LotManager` and setting `group.position.set(lot.position.x, baseGroundY + 0.06, lot.position.z)` ensures lot polygons sit cleanly at `Y = terrain.getHeightAt(x, z) + 0.06m`.
   - From Obs 4.2, sampling `terrain.getHeightAt` for both left and right edges in `RoadGeometryBuilder.ts` ensures roads and sidewalks adhere to cross-slopes without sinking or floating.

---

## 3. Caveats

1. **Backwards Compatibility with `v4_2_visionary_overhaul.test.ts`**:
   - Line 171 of `v4_2_visionary_overhaul.test.ts` expects `expect(terrain.getHeightAt(0, 0)).toBeCloseTo(0, 2)` when calling `generateNaturalPerimeterHills()`.
   - To prevent breaking this test, `generateNaturalPerimeterHills()` can default `baseElevation = 0`, while `generateHillsWithHeight(hillHeight, 0.30)` is called for Perbukitan custom maps.
2. **Bridge Deck Elevation Clamping**:
   - When roads cross carved river trenches (`rawGroundY < -0.20m`), roads must NOT dip into the river channel. `RoadGeometryBuilder.ts` already clamps bridge decks to `deckY >= 0.28m`. This bridge clamping logic must be preserved and only non-bridge road segments should sample raw terrain lateral points.

---

## 4. Conclusion

The root causes of the 4 geometry issues in Bagian A - FIX 2 have been pinpointed to exact lines and functions:
1. `Terrain.ts`: Set `baseElevation = 0.30` in `generateHillsWithHeight` and `generateRiverValleySlope`.
2. `Engine.ts` / `Terrain.ts`: Remove `#include <clipping_planes_fragment>` in `Terrain.ts` `onBeforeCompile`, and offset `compute2DSliceHeight` in `Engine.ts` by camera target terrain height.
3. `BuildingTool.ts` / `BuildingManager.ts` / `PrefabMeshBuilder.ts`: Compute `minCornerY` and `maxCornerY` from 5 samples, place building at `maxCornerY`, and size foundation skirt to reach `minCornerY - 0.50m`.
4. `LotManager.ts` / `RoadGeometryBuilder.ts`: Connect `terrain` to `LotManager`, position lots at `baseGroundY + 0.06m`, and sample both left and right road/sidewalk vertices.

All blueprints are documented in detail in `analysis.md` for seamless implementation.

---

## 5. Verification Method

1. **Static Analysis**:
   ```bash
   npx tsc --noEmit
   ```
   Must pass with 0 errors.

2. **Automated Test Suites**:
   ```bash
   npx vitest run tests/simcity_build_mode_and_rivers.test.ts
   npx vitest run tests/v4_2_visionary_overhaul.test.ts
   npx vitest run tests/v3_nextgen_features.test.ts
   npx vitest run tests/v4_city_adaptation.test.ts
   ```
   All tests must pass 100%.

3. **Behavioral Invalidation Conditions**:
   - Any vertex on Perbukitan/Lembah Sungai main landmass having $Y < 0.30\text{m}$ (outside river trenches) invalidates Item 1.
   - Any terrain mesh vertex being clipped in 2D Plan mode invalidates Item 2.
   - Any gap between the bottom of a building's plinth skirt and the terrain surface on a slope invalidates Item 3.
   - Any lot polygon positioned below ground level on a hill invalidates Item 4.
