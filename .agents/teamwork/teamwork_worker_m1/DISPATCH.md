# Task Assignment: Worker M1 (UI & Notification Fixes)

## Mandatory Context
Read `ORIGINAL_REQUEST.md` at `c:\Projects\Arscity\.agents\teamwork\ORIGINAL_REQUEST.md`.
Read `PROJECT.md` at `c:\Projects\Arscity\.agents\teamwork\orchestrator_1\PROJECT.md`.
Read Explorer 1's detailed analysis and blueprints at `c:\Projects\Arscity\.agents\teamwork\teamwork_explorer_survey_1\analysis.md`.
Read Explorer 1's handoff at `c:\Projects\Arscity\.agents\teamwork\teamwork_explorer_survey_1\handoff.md`.

## Exclusive Write Ownership
You exclusively own and may edit:
- `src/ui/components/WorldHubModal.tsx`
- `src/app/index.css`
- `src/ui/components/SnackbarHost.tsx`
- `src/ui/state/useSnackbarStore.ts`
- `src/ui/components/Snackbar.tsx` (create or edit)
- `tests/snackbar_feedback_system.test.ts`

## Tasks to Implement

### 1. FIX 1: WorldHubModal Folder Cards & Text
In `src/ui/components/WorldHubModal.tsx` and `src/app/index.css`:
- Remove glassmorphism (`backdrop-filter: blur`, transparent backgrounds, liquid canvas marble textures).
- In `WorldHubModal.tsx`:
  * Set `art="none"` and `action="none"` on all 3 `<GlassFolder>` instances ("Peta Bawaan Nusantara", "Penyimpanan Kota Saya", "Berkas Proyek & CAD").
  * In `folder1Files`, `folder2Files`, and `folder3Files`, remove all `art` properties so sheets render as clean document paper.
  * In quick action bar: change "Terakhir disunting: ..." text color to Navy Blue `#072D59` with `fontWeight: 700`.
  * In section title: change "DAFTAR KOTA TERSIMPAN" text color to Navy Blue `#072D59` with `fontWeight: 700`.
  * In saved city item capsules: remove black corner shadows by setting `boxShadow: 'none'`, `background: '#FFFFFF'`, and `border: '1.5px solid rgba(7, 45, 89, 0.16)'`. Set title text color to `#072D59`.
- In `src/app/index.css`:
  * Add Matte Pastel Solid Folder rules for `.wh-folders-stage`:
    - Top back tab solid colors: folder 1 `#072D59`, folder 2 `#FD6E8E`, folder 3 `#072D59`.
    - Main front body solid color: `#DBF2FC` with `border: 1.5px solid rgba(7, 45, 89, 0.18)`, `border-radius: 16px`, `box-shadow: 0 4px 16px rgba(7, 45, 89, 0.08)`, and `backdrop-filter: none !important`.
    - Hide `.gf-shadow`, `.gf-art`, `.gf-tint`, `.gf-spec`, `.gf-front-rim`, and `.gf-key` (corner buttons '...' and '+').
    - Label title `#072D59` (`fontWeight: 700`), meta `rgba(7, 45, 89, 0.72)`.
    - Folder sheets: `#FFFFFF` solid paper, border `1.5px solid rgba(7, 45, 89, 0.14)`, text `#072D59`.

### 2. FIX 3: Snackbar Position & Single Active Instance
In `src/ui/components/SnackbarHost.tsx`, `src/ui/state/useSnackbarStore.ts`, and `src/ui/components/Snackbar.tsx`:
- In `SnackbarHost.tsx`:
  * Move fixed container position to:
    `position: fixed; top: 76px; left: 50%; transform: translateX(-50%); z-index: 1100;`
    with `display: flex; flexDirection: column; alignItems: center; gap: 8px; pointerEvents: none;`.
  * Capsule styling: Solid Navy Blue (`#072D59`) surface with `border: 1.5px solid #DBF2FC`, `borderRadius: 9999px`, `backdropFilter: 'none'`, `boxShadow: '0 8px 24px rgba(7, 45, 89, 0.28)'`.
  * Content: Title `color: '#DBF2FC'`, `fontWeight: 700`. Counter badge `background: '#FD6E8E'`, `color: '#072D59'`.
  * Undo button ("Urungkan"): Solid Crimson Pink (`#FD6E8E`) with Navy Blue text (`#072D59`, `fontWeight: 800`), `borderRadius: 9999px`, `border: 'none'`, `boxShadow: 'none'`, without glow.
- In `src/ui/state/useSnackbarStore.ts`:
  * Enforce `const MAX_VISIBLE_SNACKBARS = 1;`.
  * In `showSnackbar`, when a new snackbar enters, clear all active timers and supersede previous message immediately so only 1 snackbar is active.
- Create `src/ui/components/Snackbar.tsx` re-exporting `SnackbarHost` as default and named export.
- In `tests/snackbar_feedback_system.test.ts`:
  * Update queue capacity test to assert `items.length === 1`.

## Verification Commands
Run and confirm:
1. `npx tsc --noEmit`
2. `npx vitest run tests/snackbar_feedback_system.test.ts tests/glass_folder_cards_and_world_hub.test.ts tests/world_hub_menu_autoflip.test.ts`

## MANDATORY INTEGRITY WARNING
DO NOT CHEAT. All implementations must be genuine. DO NOT hardcode test results, create dummy/facade implementations, or circumvent the intended task. A teamwork_auditor will independently verify your work. Integrity violations WILL be detected and your work WILL be rejected.


## 2026-11-09T15:48:01Z
[Message] timestamp=2026-11-09T15:48:01Z sender=6095ed43-d3b2-4257-bf4b-92eb856651fb priority=MESSAGE_PRIORITY_HIGH content=You are Worker M1 (UI & Snackbar Builder).
Your working directory is c:\Projects\Arscity.
Your state folder is c:\Projects\Arscity\.agents\teamwork\teamwork_worker_m1\.
Please read your task assignment in c:\Projects\Arscity\.agents\teamwork\teamwork_worker_m1\DISPATCH.md and ORIGINAL_REQUEST.md at c:\Projects\Arscity\.agents\teamwork\ORIGINAL_REQUEST.md.

Implement FIX 1 (WorldHubModal folder cards & text) and FIX 3 (Snackbar top-center relocation & single active instance) strictly following the blueprints from Explorer 1 in c:\Projects\Arscity\.agents\teamwork\teamwork_explorer_survey_1\analysis.md.
Run verification commands (tsc and vitest), document results in handoff.md, and send a completion message back to parent.
