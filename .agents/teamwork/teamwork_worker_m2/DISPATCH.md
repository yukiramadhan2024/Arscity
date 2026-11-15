# Task Assignment: Worker M2 (Terrain, Physics & Engine Fixes)

## Mandatory Context
Read `ORIGINAL_REQUEST.md` at `c:\Projects\Arscity\.agents\teamwork\ORIGINAL_REQUEST.md`.
Read `PROJECT.md` at `c:\Projects\Arscity\.agents\teamwork\orchestrator_1\PROJECT.md`.
Read Explorer 2's detailed analysis and blueprints at `c:\Projects\Arscity\.agents\teamwork\teamwork_explorer_survey_2\analysis.md`.
Read Explorer 2's handoff at `c:\Projects\Arscity\.agents\teamwork\teamwork_explorer_survey_2\handoff.md`.

## Exclusive Write Ownership
You exclusively own and may edit:
- `src/world/Terrain.ts`
- `src/core/engine/Engine.ts`
- `src/buildings/BuildingManager.ts`
- `src/buildings/PrefabMeshBuilder.ts`
- `src/tools/BuildingTool.ts`
- `src/roads/RoadGeometryBuilder.ts`
- `src/zones/LotManager.ts`
- `tests/terrain_and_physics_geometry.test.ts` (create new or update)

## Tasks to Implement (FIX 2)

### 1. Terrain Elevation Base (`src/world/Terrain.ts`)
- In `generateHillsWithHeight` and `generateRiverValleySlope` (and other procedural terrain generators in `Terrain.ts`):
  Ensure that main landmass base elevation for "Perbukitan" and "Lembah Sungai" is always above water:
  `baseGroundY >= 0.30m` (`Y >= 0.30 meter`).
  Only the carved river trench channels are permitted to have negative elevation (`Y < 0.0 meter`, e.g. down to -1.9m or -2.0m).

### 2. 2D Plan Clipping Plane (`src/core/engine/Engine.ts`)
- In Mode 2D Denah (architectural masterplan 2D projection), ensure the clipping plane does not slice the hilly terrain mesh.
- Either exclude the `terrain.mesh` from the clipping planes (e.g. by setting `terrain.mesh.material.clippingPlanes = null` or via custom shader compilation / selective clipping), or dynamically adjust `clippingPlane` height based on the target area's terrain elevation so that the terrain remains intact and fully visible in 2D mode.

### 3. Building Foundation Skirt & Auto-Leveling (`src/buildings/BuildingManager.ts`, `BuildingTool.ts`, `PrefabMeshBuilder.ts`)
- In `BuildingManager.ts` and `BuildingTool.ts` (including ghost preview):
  * Sample terrain height at 5 points: 4 footprint corners (`(x ± w/2, z ± d/2)`) and the footprint center `(x, z)` via `terrain.getHeightAt(sampleX, sampleZ)`.
  * Calculate `minCornerY = Math.min(...)` and `maxCornerY = Math.max(...)`.
  * Anchor the building base floor at `maxCornerY` (or level pad height).
  * Build a concrete foundation plinth skirt (`foundation plinth skirt`) extending downward to close the slope gap: from `maxCornerY` down to `minCornerY - 0.50m`.
  * Ensure this is reflected both in ghost preview placement (`BuildingTool.ts`) and permanent building generation (`BuildingManager.ts` and `PrefabMeshBuilder.ts`), so that NO building sinks into hill slopes or floats in mid-air.

### 4. Road & Lot Continuous Height Conformance (`src/roads/RoadGeometryBuilder.ts`, `src/zones/LotManager.ts`)
- In `RoadGeometryBuilder.ts`:
  * Ensure road curves, sidewalks, curbs, and pedestrian zebra crossings sample terrain height continuously along both centerlines and left/right edges, conforming smoothly to `terrain.getHeightAt(x, z) + 0.06m`.
- In `LotManager.ts`:
  * Inject terrain height sampling so that lot boundaries, lot grass polygon meshes, and setback outlines continuously conform to `terrain.getHeightAt(x, z) + 0.06m`, rather than a flat hardcoded Y=0.03m.

### 5. Unit Tests
- Create or update `tests/terrain_and_physics_geometry.test.ts` verifying:
  * Perbukitan and Lembah Sungai main landmass elevations satisfy `Y >= 0.30m`.
  * River trenches have `Y < 0.0m`.
  * Building plinth skirt depth covers `(maxCornerY - minCornerY) + 0.50m`.
  * Road geometry and Lot polygon vertices follow terrain height `+ 0.06m`.
  * 2D plan clipping plane does not slice terrain mesh.

## Verification Commands
Run and confirm:
1. `npx tsc --noEmit`
2. `npx vitest run tests/terrain_and_physics_geometry.test.ts`
3. `npm run build`

## MANDATORY INTEGRITY WARNING
DO NOT CHEAT. All implementations must be genuine. DO NOT hardcode test results, create dummy/facade implementations, or circumvent the intended task. A teamwork_auditor will independently verify your work. Integrity violations WILL be detected and your work WILL be rejected.
