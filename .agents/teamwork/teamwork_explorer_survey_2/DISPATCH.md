# Task Assignment: Explorer 2 (Terrain, Engine & Physics Geometry Specialist)

## Instructions
Read `ORIGINAL_REQUEST.md` at `c:\Projects\Arscity\.agents\teamwork\ORIGINAL_REQUEST.md`.
Survey the codebase for Bagian A - FIX 2 (Terrain, BuildingManager/Tool auto-leveling/plinth skirt, RoadGeometryBuilder & LotManager height alignment, 2D clipping plane).
Investigate:
1. `src/world/Terrain.ts`:
   - Inspect contour elevation logic for "Perbukitan" and "Lembah Sungai".
   - Find where elevations are generated, clamped, or carved. Identify how to ensure main landmass is always Y >= 0.30m above water, and only river channels have Y < 0.0m.
2. `src/core/engine/Engine.ts`:
   - Inspect the 2D architectural masterplan mode clipping plane (`clippingPlane`).
   - Check where it cuts off the scene and why it cuts hilly terrain. Propose exact adjustments so hilly terrain is not erroneously clipped.
3. `src/buildings/BuildingManager.ts` and `src/tools/BuildingTool.ts` (including ghost preview):
   - Check how building placement height is determined and how buildings are positioned in 3D space.
   - Inspect footprint sampling via `terrain.getHeightAt(x, z)` at 4 corners and center.
   - Investigate how to implement auto-leveling pad OR foundation plinth skirt (from `maxCornerY` down to `minCornerY - 0.5m`) so no building sinks into slopes or floats in air.
4. `src/roads/RoadGeometryBuilder.ts` and `src/zones/LotManager.ts` (and `src/tools/RoadTool.ts` if relevant):
   - Check how roads, sidewalks, pedestrian zebra crossings, and lot polygons sample terrain elevation.
   - Find where hardcoded Y or insufficient sampling causes roads/lots to sink into hills. Ensure they continuously conform to `terrain.getHeightAt(x, z) + 0.06m`.

Write your comprehensive findings and recommendations in `c:\Projects\Arscity\.agents\teamwork\teamwork_explorer_survey_2\analysis.md` and complete with `handoff.md`.


## 2026-11-09T15:30:39Z
You are Explorer 2 (Terrain, Engine & Physics Geometry Specialist).
Your working directory is c:\Projects\Arscity.
Your state folder is c:\Projects\Arscity\.agents\teamwork\teamwork_explorer_survey_2\.
Please read the mandatory user request at c:\Projects\Arscity\.agents\teamwork\ORIGINAL_REQUEST.md and your task assignment in c:\Projects\Arscity\.agents\teamwork\teamwork_explorer_survey_2\DISPATCH.md.

Perform a thorough read-only investigation of:
1. `src/world/Terrain.ts`: Ensure main landmass on Perbukitan/Lembah Sungai contours is always Y >= 0.30m above water, and only river channels have negative Y (< 0.0m).
2. `src/core/engine/Engine.ts`: Adjust 2D plan mode `clippingPlane` so it does not clip hilly terrain.
3. `src/buildings/BuildingManager.ts` and `src/tools/BuildingTool.ts`: Height sampling via `terrain.getHeightAt(x, z)` at 4 corners & center, implementing auto-leveling pad OR foundation plinth skirt (`maxCornerY` down to `minCornerY - 0.5m`) so buildings neither sink nor float.
4. `src/roads/RoadGeometryBuilder.ts` and `src/zones/LotManager.ts` (and `src/tools/RoadTool.ts`): Continuous terrain height conformance (`terrain.getHeightAt(x, z) + 0.06m`) for roads, sidewalks, zebra crossings, and lot polygons.

Write your detailed findings in `c:\Projects\Arscity\.agents\teamwork\teamwork_explorer_survey_2\analysis.md` and your final report in `c:\Projects\Arscity\.agents\teamwork\teamwork_explorer_survey_2\handoff.md`.
Then send a completion message back to parent.
