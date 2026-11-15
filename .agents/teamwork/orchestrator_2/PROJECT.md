# Project: Arscity Production Integration (Bagian A & Bagian B)

## Architecture
Arscity is an advanced Three.js and React architectural city-building and simulation application.
This production integration encompasses:
1. **Bagian A: Critical UI & Terrain Geometry Fixes**
   - **FIX 1**: Rombak Kartu Folder & Teks di WorldHubModal (`src/ui/components/WorldHubModal.tsx`, `src/app/index.css`). Matte Pastel Solid folder cards with solid Navy Blue (`#072D59`) / Crimson Pink (`#FD6E8E`) back tabs, Seal Blue (`#DBF2FC`) front body with 1.5px border and 16px radius, no glass blur, no liquid noise textures, removal of corner '...' and '+' buttons, Navy Blue (`#072D59`, font-weight 700) text for "Terakhir disunting: ..." and "DAFTAR KOTA TERSIMPAN", and elimination of black corner shadows from saved city capsules. [DONE]
   - **FIX 2**: Perbaiki Logika Perbukitan (`src/world/Terrain.ts`, `src/core/engine/Engine.ts`, `src/buildings/BuildingManager.ts`, `src/tools/BuildingTool.ts`, `src/roads/RoadGeometryBuilder.ts`, `src/zones/LotManager.ts`). Main landmass base elevation Y >= 0.30m on Perbukitan/Lembah Sungai, 2D clipping plane adjusted, building 4 corners + center footprint sampling with auto-leveling / concrete foundation plinth skirt (`maxCornerY` down to `minCornerY - 0.5m`), continuous terrain height conformance (`terrain.getHeightAt(x, z) + 0.06m`) for roads and lots. [DONE]
   - **FIX 3**: Perbaiki Posisi Snackbar (`src/ui/components/SnackbarHost.tsx`, `src/ui/state/useSnackbarStore.ts`, `src/ui/components/Snackbar.tsx`). Relocated to top center (`position: fixed; top: 76px; left: 50%; transform: translateX(-50%); z-index: 1100;`), Navy Blue solid surface, Seal Blue border, Crimson Pink Undo button without glow, and maximum 1 active snackbar. [DONE]
2. **Bagian B: Sistem Logika Estetika Bangunan Arscity (E1 s/d E6)**
   - `src/aesthetics/AestheticRules.ts`: Weights A1=8, A2=10, A3=10, A4=12, A5=12, A6=8, A7=22, A8=8, A9=5, A10=5, total 100.
   - `src/aesthetics/FacadeFeatures.ts`: Analytical feature extraction per orientation side.
   - `src/aesthetics/AestheticScorer.ts`: 0-100 scoring, 1-3 star rating, memoized (< 5ms per building), event-driven, strictly NO golden ratio 1.618.
   - `src/aesthetics/StreetAnalyzer.ts`: H/W ratios, wall continuity (>= 75%), height variation, setback consistency (~0.5m), tree shading.
   - `src/aesthetics/StylePacks.ts`: 6 building types, 5 architectural styles, 12 tropical neutral palettes + 1 accent hue.
   - `src/aesthetics/AestheticAdvisor.ts`: Top 3 1-click advice items integrated with Undo/Redo.
   - `src/ui/components/AestheticPanel.tsx`: Studio CAD panel with total score, 1-3 stars, 10 foldable sub-scores, Mode Bebas switch, "Kenapa?" educational glossary and citations.
   - Viewport Overlays: Symmetry axis, 3m module grid, 60-30-10 diagram, focal point marker, Street Inspector aesthetic score card.
   - Seeded Random Generator: 20 deterministic candidates picking score >= 75 passing validators.
   - `tests/aesthetic_logic_engine.test.ts`: 8 test scenarios passing 100%.
   - `VALIDASI.md`: Complete documentation of A1-A10 rules, "Belum diverifikasi manusia", literature list.

---

## Feature Inventory
| # | Feature | Description | Milestone | Source |
|---|---------|-------------|-----------|--------|
| 1 | FIX 1: WorldHubModal Folder Cards | Matte Pastel Solid folder cards with solid Navy/Pink tabs and Seal Blue bodies, no glassmorphism/noise, full surface click | M1 | ORIGINAL_REQUEST R1 FIX 1 (DONE) |
| 2 | FIX 1: WorldHubModal Text & Shadow | Navy Blue #072D59 bold text, clean white capsules with 0 black corner shadows | M1 | ORIGINAL_REQUEST R1 FIX 1 (DONE) |
| 3 | FIX 3: Top Center Snackbar | `top: 76px; left: 50%; transform: translateX(-50%); z-index: 1100;`, Navy Blue surface, Seal Blue border, Crimson Pink Undo button | M1 | ORIGINAL_REQUEST R1 FIX 3 (DONE) |
| 4 | FIX 3: Single Active Snackbar | `MAX_VISIBLE_SNACKBARS = 1`, immediate superseding on new notification | M1 | ORIGINAL_REQUEST R1 FIX 3 (DONE) |
| 5 | FIX 2: Terrain Elevation Y >= 0.3m | Main landmass base elevation Y >= 0.30m above water, only river trench Y < 0.0m | M2 | ORIGINAL_REQUEST R1 FIX 2 (DONE) |
| 6 | FIX 2: 2D Plan Clipping Plane | Adjust 2D architectural masterplan clipping plane so hilly terrain is not sliced | M2 | ORIGINAL_REQUEST R1 FIX 2 (DONE) |
| 7 | FIX 2: Foundation Plinth Skirt | Sample 4 corners + center via `terrain.getHeightAt`, anchor at `maxCornerY`, skirt extends down to `minCornerY - 0.5m` | M2 | ORIGINAL_REQUEST R1 FIX 2 (DONE) |
| 8 | FIX 2: Road & Lot Continuous Height | Road curves, sidewalks, zebra crossings, and lot polygons conform to `terrain.getHeightAt(x, z) + 0.06m` | M2 | ORIGINAL_REQUEST R1 FIX 2 (DONE) |
| 9 | Aesthetic Core Rules & Scorer | `AestheticRules.ts`, `FacadeFeatures.ts`, `AestheticScorer.ts` (A1-A10, weights sum to 100, < 5ms memoized, no 1.618) | M3 | ORIGINAL_REQUEST R2 Bagian B |
| 10 | Street Analyzer & Style Packs | `StreetAnalyzer.ts`, `StylePacks.ts` (6 types, 5 styles, 12 palettes + 1 accent), `AestheticAdvisor.ts` | M3 | ORIGINAL_REQUEST R2 Bagian B |
| 11 | Aesthetic Unit Test Suite | `tests/aesthetic_logic_engine.test.ts` with all 8 core test scenarios passing 100% | M3 | ORIGINAL_REQUEST R2 Bagian B |
| 12 | AestheticPanel CAD Studio UI | `src/ui/components/AestheticPanel.tsx` in CAD Studio (score, 1-3 stars, 10 sub-scores, Mode Bebas switch, "Kenapa?" popup) | M4 | ORIGINAL_REQUEST R2 Bagian B |
| 13 | Visual Overlays & Street Inspector | Symmetry axis, 3m module grid, 60-30-10 diagram, focal point marker, Street Inspector aesthetic score layer | M4 | ORIGINAL_REQUEST R2 Bagian B |
| 14 | Seeded Random Generator | 20 seeded deterministic candidates picking score >= 75 passing validators | M4 | ORIGINAL_REQUEST R2 Bagian B |
| 15 | Literature Validation Doc | `VALIDASI.md` documenting A1-A10, "Belum diverifikasi manusia", literature list | M4 | ORIGINAL_REQUEST R2 Bagian B |
| 16 | Final Verification & Hardening | `tsc --noEmit`, `vitest` suite pass, `npm run build` bundle, browser visual inspection | M5 | ORIGINAL_REQUEST Acceptance Criteria |

---

## Milestones
| # | Name | Scope | Dependencies | Status |
|---|------|-------|-------------|--------|
| M1 | UI & Notification Fixes (FIX 1 & FIX 3) | Features 1–4 (`WorldHubModal.tsx`, `index.css`, `SnackbarHost.tsx`, `useSnackbarStore.ts`, `Snackbar.tsx`) | none | DONE |
| M2 | Terrain, Physics & Engine Fixes (FIX 2) | Features 5–8 (`Terrain.ts`, `Engine.ts`, `BuildingManager.ts`, `BuildingTool.ts`, `RoadGeometryBuilder.ts`, `LotManager.ts`) | M1 | DONE |
| M3 | Aesthetic Logic Engine Core & Unit Tests | Features 9–11 (`src/aesthetics/` modules & `tests/aesthetic_logic_engine.test.ts`) | M2 | PLANNED |
| M4 | CAD Studio UI, Overlays, Generator & VALIDASI | Features 12–15 (`AestheticPanel.tsx`, overlays, Inspector, random generator, `VALIDASI.md`) | M3 | PLANNED |
| M5 | Final Verification & Dual Track E2E | Feature 16 (`tsc`, `vitest`, `build`, browser inspection) | M1, M2, M3, M4 | PLANNED |

---

## Code Layout
- `src/ui/components/`:
  - `WorldHubModal.tsx` (Owned by M1 - DONE)
  - `SnackbarHost.tsx` (Owned by M1 - DONE)
  - `Snackbar.tsx` (Owned by M1 - DONE)
  - `AestheticPanel.tsx` (Owned by M4)
  - `InspectorPanel.tsx` (Owned by M4)
  - `CustomBuildingCreatorModal.tsx` (Owned by M4)
- `src/ui/state/`:
  - `useSnackbarStore.ts` (Owned by M1 - DONE)
  - `useAestheticStore.ts` / UI state (Owned by M4)
- `src/app/`:
  - `index.css` (Owned by M1 - DONE)
  - `App.tsx` (Owned by M1)
- `src/world/`:
  - `Terrain.ts` (Owned by M2 - DONE)
- `src/core/engine/`:
  - `Engine.ts` (Owned by M2 - DONE)
- `src/buildings/`:
  - `BuildingManager.ts` (Owned by M2 - DONE)
  - `PrefabMeshBuilder.ts` (Owned by M2 - DONE)
  - `CustomBuildingMeshBuilder.ts` (Owned by M4)
- `src/tools/`:
  - `BuildingTool.ts` (Owned by M2 - DONE)
  - `RoadTool.ts` (Owned by M2 - DONE)
- `src/roads/`:
  - `RoadGeometryBuilder.ts` (Owned by M2 - DONE)
- `src/zones/`:
  - `LotManager.ts` (Owned by M2 - DONE)
- `src/aesthetics/`:
  - `AestheticRules.ts` (Owned by M3)
  - `FacadeFeatures.ts` (Owned by M3)
  - `AestheticScorer.ts` (Owned by M3)
  - `StreetAnalyzer.ts` (Owned by M3)
  - `StylePacks.ts` (Owned by M3)
  - `AestheticAdvisor.ts` (Owned by M3)
  - `index.ts` (Owned by M3)
- `tests/`:
  - `tests/snackbar_feedback_system.test.ts` (Owned by M1 - DONE)
  - `tests/adversarial_challenger_m1_ui.test.ts` (Owned by M1 - DONE)
  - `tests/adversarial_ui_snackbar_stress.test.ts` (Owned by M1 - DONE)
  - `tests/terrain_and_physics_geometry.test.ts` (Owned by M2 - DONE)
  - `tests/adversarial_terrain_and_physics_geometry.test.ts` (Owned by M2 - DONE)
  - `tests/adversarial_terrain_geometry_stress.test.ts` (Owned by M2 - DONE)
  - `tests/aesthetic_logic_engine.test.ts` (Owned by M3, M5)
- `root`:
  - `VALIDASI.md` (Owned by M4)
