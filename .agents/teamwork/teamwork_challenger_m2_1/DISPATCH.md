# Task Assignment: Challenger 1 (Terrain & Building Plinth Challenger)

## Instructions
Read `ORIGINAL_REQUEST.md` at `c:\Projects\Arscity\.agents\teamwork\ORIGINAL_REQUEST.md`.
Empirically challenge the implementation of FIX 2:
1. Terrain Elevation: Verify mathematically and across test sampling that on Perbukitan and Lembah Sungai, all non-river terrain vertices satisfy `Y >= 0.30m`, and river trench points reach `Y < 0.0m` (e.g. -2.0m).
2. Building Foundation Plinth Skirt: Empirically stress-test building placements on steep slopes (e.g. 30 degree slope with height difference `maxCornerY - minCornerY = 4.0m`). Verify that skirt bottom in world coordinates satisfies `Y_bottom <= minCornerY - 0.50m`, guaranteeing no gap or floating foundation under downhill corners.
3. Run tests:
   `npx vitest run tests/terrain_and_physics_geometry.test.ts`
   `npx tsc --noEmit`

Write your confirmation report and verdict (APPROVE or REQUEST_CHANGES) in `c:\Projects\Arscity\.agents\teamwork\teamwork_challenger_m2_1\handoff.md` and send a message to parent.


## 2026-11-09T16:55:24Z
You are Challenger 1 for Milestone M2 (Terrain & Geometry).
Your working directory is c:\Projects\Arscity.
Your state folder is c:\Projects\Arscity\.agents\teamwork\teamwork_challenger_m2_1\.
Please read ORIGINAL_REQUEST.md at c:\Projects\Arscity\.agents\teamwork\ORIGINAL_REQUEST.md and your task assignment in c:\Projects\Arscity\.agents\teamwork\teamwork_challenger_m2_1\DISPATCH.md.

Empirically challenge terrain elevation baselines and foundation plinth skirt penetration on steep slopes. Write your verdict (APPROVE or REQUEST_CHANGES) in handoff.md, and send a message back to parent.
