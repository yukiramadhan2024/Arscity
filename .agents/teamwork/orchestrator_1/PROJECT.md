# Project: Arscity Production Integration (Bagian A & Bagian B)

## Architecture
Arscity is an advanced Three.js and React architectural city-building and simulation application.
This production integration encompasses:
1. **Bagian A: Critical UI & Terrain Geometry Fixes**
   - **FIX 1**: Rombak Kartu Folder & Teks di WorldHubModal (`src/ui/components/WorldHubModal.tsx`, `src/app/index.css`). Matte Pastel Solid folder cards with solid Navy Blue (`#072D59`) / Crimson Pink (`#FD6E8E`) back tabs, Seal Blue (`#DBF2FC`) front body with 1.5px border and 16px radius, no glass blur, no liquid noise textures, removal of corner '...' and '+' buttons, Navy Blue (`#072D59`, font-weight 700) text for "Terakhir disunting: ..." and "DAFTAR KOTA TERSIMPAN", and elimination of black corner shadows from saved city capsules. [DONE]
   - **FIX 2**: Perbaiki Logika Perbukitan (`src/world/Terrain.ts`, `src/core/engine/Engine.ts`, `src/buildings/BuildingManager.ts`, `src/tools/BuildingTool.ts`, `src/roads/RoadGeometryBuilder.ts`, `src/zones/LotManager.ts`). Main landmass base elevation Y >= 0.30m on Perbukitan/Lembah Sungai, 2D clipping plane adjusted, building 4 corners + center footprint sampling with auto-leveling / concrete foundation plinth skirt (`maxCornerY` down to `minCornerY - 0.5m`), continuous terrain height conformance (`terrain.getHeightAt(x, z) + 0.06m`) for roads and lots. [DONE]
   - **FIX 3**: Perbaiki Posisi Snackbar (`src/ui/components/SnackbarHost.tsx`, `src/ui/state/useSnackbarStore.ts`, `src/ui/components/Snackbar.tsx`). Relocated to top center (`position: fixed; top: 76px; left: 50%; transform: translateX(-50%); z-index: 1100;`), Navy Blue solid surface, Seal Blue border, Crimson Pink Undo button without glow, and maximum 1 active snackbar. [DONE]
2. **Bagian B: Sistem Logika Estetika Bangunan Arscity (E1 s/d E6)**
   - `src/aesthetics/AestheticRules.ts`: Weights A1=8, A2=10, A3=10, A4=12, A5=12, A6=8, A7=22, A8=8, A9=5, A10=5, total 100. [DONE]
   - `src/aesthetics/FacadeFeatures.ts`: Analytical feature extraction per orientation side (`FacadeSideFeature`, `BuildingAestheticFeatures`). [DONE]
   - `src/aesthetics/AestheticScorer.ts`: 0-100 scoring, 1-3 star rating, memoized (< 5ms per building), event-driven, strictly NO golden ratio 1.618. [DONE]
   - `src/aesthetics/StreetAnalyzer.ts`: H/W ratios, wall continuity (>= 75%), height variation, setback consistency (~0.5m), tree shading. [DONE]
   - `src/aesthetics/StylePacks.ts`: 6 building types, 5 architectural styles, 12 tropical neutral palettes + 1 accent hue. [DONE]
   - `src/aesthetics/AestheticAdvisor.ts`: Top 3 1-click advice items integrated with Undo/Redo. [DONE]
   - `src/ui/components/AestheticPanel.tsx`: Studio CAD panel with total score, 1-3 stars, 10 foldable sub-scores, Mode Bebas switch, "Kenapa?" educational glossary and citations. [DONE]
   - Viewport Overlays: Symmetry axis, 3m module grid, 60-30-10 diagram, focal point marker, Street Inspector aesthetic score card. [DONE]
   - Seeded Random Generator: 20 deterministic candidates picking score >= 75 passing validators. [DONE]
   - `tests/aesthetic_logic_engine.test.ts`: 8 test scenarios passing 100%. [DONE]
   - `VALIDASI.md`: Complete documentation of A1-A10 rules, "Belum diverifikasi manusia", literature list. [DONE]
   - Final Verification & Acceptance: `tsc --noEmit` (0 errors), `vitest` (88 files, 844 tests passing 100%), `npm run build` clean bundle in 9.73s. [DONE]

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
| 9 | Aesthetic Core Rules & Scorer | `AestheticRules.ts`, `FacadeFeatures.ts`, `AestheticScorer.ts` (A1-A10, weights sum to 100, < 5ms memoized, no 1.618) | M3 | ORIGINAL_REQUEST R2 Bagian B (DONE) |
| 10 | Street Analyzer & Style Packs | `StreetAnalyzer.ts`, `StylePacks.ts` (6 types, 5 styles, 12 palettes + 1 accent), `AestheticAdvisor.ts` | M3 | ORIGINAL_REQUEST R2 Bagian B (DONE) |
| 11 | Aesthetic Unit Test Suite | `tests/aesthetic_logic_engine.test.ts` with all 8 core test scenarios passing 100% | M3 | ORIGINAL_REQUEST R2 Bagian B (DONE) |
| 12 | AestheticPanel CAD Studio UI | `src/ui/components/AestheticPanel.tsx` in CAD Studio (score, 1-3 stars, 10 sub-scores, Mode Bebas switch, "Kenapa?" popup) | M4 | ORIGINAL_REQUEST R2 Bagian B (DONE) |
| 13 | Visual Overlays & Street Inspector | Symmetry axis, 3m module grid, 60-30-10 diagram, focal point marker, Street Inspector aesthetic score layer | M4 | ORIGINAL_REQUEST R2 Bagian B (DONE) |
| 14 | Seeded Random Generator | 20 seeded deterministic candidates picking score >= 75 passing validators | M4 | ORIGINAL_REQUEST R2 Bagian B (DONE) |
| 15 | Literature Validation Doc | `VALIDASI.md` documenting A1-A10, "Belum diverifikasi manusia", literature list | M4 | ORIGINAL_REQUEST R2 Bagian B (DONE) |
| 16 | Final Verification & Hardening | `tsc --noEmit`, `vitest` suite pass, `npm run build` bundle, browser visual inspection | M5 | ORIGINAL_REQUEST Acceptance Criteria (DONE) |

---

## Milestones
| # | Name | Scope | Dependencies | Status |
|---|------|-------|-------------|--------|
| M1 | UI & Notification Fixes (FIX 1 & FIX 3) | Features 1–4 (`WorldHubModal.tsx`, `index.css`, `SnackbarHost.tsx`, `useSnackbarStore.ts`, `Snackbar.tsx`) | none | DONE |
| M2 | Terrain, Physics & Engine Fixes (FIX 2) | Features 5–8 (`Terrain.ts`, `Engine.ts`, `BuildingManager.ts`, `BuildingTool.ts`, `RoadGeometryBuilder.ts`, `LotManager.ts`) | M1 | DONE |
| M3 | Aesthetic Logic Engine Core & Unit Tests | Features 9–11 (`src/aesthetics/` modules & `tests/aesthetic_logic_engine.test.ts`) | M2 | DONE |
| M4 | CAD Studio UI, Overlays, Generator & VALIDASI | Features 12–15 (`AestheticPanel.tsx`, overlays, Inspector, random generator, `VALIDASI.md`) | M3 | DONE |
| M5 | Final Verification & Dual Track E2E | Feature 16 (`tsc`, `vitest`, `build`, browser inspection) | M1, M2, M3, M4 | DONE |
