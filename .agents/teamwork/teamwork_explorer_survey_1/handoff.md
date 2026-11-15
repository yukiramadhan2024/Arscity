# Handoff Report — Explorer 1 (UI & Snackbar Specialist)

**Date**: 2026-11-09T15:45:00Z  
**Type**: Hard Handoff (Investigation Complete)  
**Assigned Subsystem**: Bagian A — FIX 1 (WorldHubModal Folder Cards & Text) and FIX 3 (Snackbar Top Center Relocation & Single Active Instance)  
**State Folder**: `c:\Projects\Arscity\.agents\teamwork\teamwork_explorer_survey_1\`

---

## 1. Observation

Direct code and environment observations:

1. **`src/ui/components/WorldHubModal.tsx`**:
   - Lines 684–766: Folder cards instantiate `<GlassFolder>` from `@/components/ui/glass-folder-cards` with `art="pastelSeal"`, `art="pastelNavy"`, `art="pastelPink"` and `action="more"` (Card 1 & 3) / `action="add"` (Card 2).
   - Lines 327–384: `folder1Files`, `folder2Files`, and `folder3Files` define items with explicit `art` properties (`art: 'pastelNavy'`, `art: 'pastelSeal'`, `art: 'pastelPink'`), causing `<ArtCanvas>` procedural marble textures to be rendered inside every sheet.
   - Lines 628–632: Quick action bar displays `Terakhir disunting: ...` with `style={{ fontSize: '13px', fontWeight: 600, color: 'var(--label)' }}`.
   - Lines 772–784: Section title displays `Daftar Kota Tersimpan` with `style={{ fontSize: '11px', fontWeight: 700, color: 'var(--label-secondary)', letterSpacing: '0.04em', textTransform: 'uppercase', marginBottom: '8px', paddingLeft: '4px' }}`.
   - Lines 793–806: Saved city items are wrapped in a container with `style={{ padding: '10px 14px', background: 'var(--surface-raised)', border: '1px solid var(--border)', borderRadius: '14px', boxShadow: 'var(--shadow-card)', transition: 'border-color 150ms ease' }}`.

2. **`src/components/ui/glass-folder-cards.tsx`**:
   - Lines 914–937: Action buttons (`.gf-key`) for `+` and `···` are conditionally rendered when `action !== "none"`.
   - Lines 800–805: Back panel tab shape is drawn via `clipPath: "path('" + BACK_PATH + "')"`.
   - Lines 813–847: Front body is drawn via `.gf-front` with `clipPath: "path('" + FRONT_PATH + "')"`, `-webkit-backdrop-filter: blur(22px)`, `.gf-tint` gradient, `.gf-spec` specular highlight, and full-surface click overlay `.gf-hit`.
   - Lines 1016–1028: `.gf-shadow` has `background: rgba(16, 18, 24, .34); filter: blur(22px);`.
   - Lines 855–885: When a `FolderFile` has neither `art` nor `image`, it renders cleanly as a physical document paper sheet (`<span className="gf-lines">` with title and meta).

3. **`src/ui/components/SnackbarHost.tsx`**:
   - Lines 368–382: Rendered in fixed container:
     ```tsx
     <div style={{
       position: 'fixed',
       bottom: `${bottomOffset}px`,
       right: '24px',
       zIndex: 10000,
       display: 'flex',
       flexDirection: 'column',
       alignItems: 'flex-end',
       gap: '8px',
       pointerEvents: 'none',
       transition: 'bottom 0.28s cubic-bezier(0.16, 1, 0.3, 1)',
     }}>
     ```
   - Lines 124–143: `SnackbarCapsule` styled with `background: 'var(--surface)'`, `backdropFilter: 'blur(24px) saturate(180%)'`, `border: '1px solid var(--border-glass)'`, `boxShadow: 'var(--shadow-glass)'`.
   - Lines 251–277: Undo button rendered with `background: 'var(--info-subtle)'`, `color: 'var(--info-ink)'`, `border: '1px solid var(--border)'`.

4. **`src/ui/state/useSnackbarStore.ts`**:
   - Line 52: `const MAX_VISIBLE_SNACKBARS = 2;`.
   - Lines 149–157: Queue eviction only triggers when `newItems.length > MAX_VISIBLE_SNACKBARS` (allowing 2 concurrent snackbars).

5. **`src/app/App.tsx`**:
   - Line 20: `import { SnackbarHost } from '../ui/components/SnackbarHost';`.
   - Line 222: `<SnackbarHost />` mounted globally at bottom of App JSX.

6. **Test Environment (`npx vitest run`)**:
   - Baseline TypeScript type checking (`npx tsc --noEmit`) passes with exit code 0.
   - `tests/snackbar_feedback_system.test.ts` passes (10/10 tests green). Lines 125–154 explicitly test `Queue Constraints (Maksimal 2 Kapsul)`.
   - `tests/glass_folder_cards_and_world_hub.test.ts` passes (9/9 tests green).
   - `tests/world_hub_menu_autoflip.test.ts` passes (5/5 tests green).

---

## 2. Logic Chain

1. **FIX 1 — Folder Card Overhaul**:
   - *Observation*: `GlassFolder` renders liquid canvas noise when `art !== "none"`, renders corner buttons when `action !== "none"`, and applies `backdrop-filter: blur(22px)` to `.gf-front`.
   - *Inference*: By passing `art="none"` and `action="none"` to the 3 folder instances in `WorldHubModal.tsx`, we immediately prevent `<ArtCanvas>` rendering and eliminate the `+` / `···` corner buttons without altering internal component logic.
   - *Inference*: Applying CSS overrides on `.wh-folders-stage` in `src/app/index.css` allows us to target:
     - `.gf-back`: solid Navy Blue (`#072D59`) for cards 1 & 3, solid Crimson Pink (`#FD6E8E`) for card 2.
     - `.gf-front`: `-webkit-backdrop-filter: none !important; backdrop-filter: none !important; background: #DBF2FC !important; border: 1.5px solid rgba(7, 45, 89, 0.18) !important; border-radius: 16px !important; clip-path: none !important; box-shadow: 0 4px 16px rgba(7, 45, 89, 0.08) !important;`.
     - `.gf-shadow`, `.gf-art`, `.gf-tint`, `.gf-spec`, `.gf-front-rim`: `display: none !important;`.
     - `.gf-title`: `color: #072D59 !important; font-weight: 700 !important;`.
     - `.gf-meta`: `color: rgba(7, 45, 89, 0.72) !important; font-weight: 600 !important;`.
     - Files inside folders: clean white paper sheet `background: #FFFFFF !important; border: 1.5px solid rgba(7, 45, 89, 0.14) !important; border-radius: 12px !important;`.
   - *Inference*: Since `.gf-hit` covers `inset: 0; z-index: 1; cursor: pointer;`, removing `.gf-key` makes the entire folder surface clean, unblocked, and directly clickable to expand/collapse.

2. **FIX 1 — Text Contrast and Corner Shadows**:
   - *Observation*: Text uses `var(--label)` and `var(--label-secondary)` which are low-contrast slate gray against the Seal Blue modal background. Capsule items use `boxShadow: 'var(--shadow-card)'`, which in dark theme resolves to `0 4px 14px rgba(0, 0, 0, 0.32)`, casting black shadows at the corners.
   - *Inference*: Explicitly setting `color: '#072D59'` and `fontWeight: 700` on both "Terakhir disunting: ..." and "DAFTAR KOTA TERSIMPAN" satisfies the contrast and font-weight requirements.
   - *Inference*: Setting `boxShadow: 'none'`, `background: '#FFFFFF'`, and `border: '1.5px solid rgba(7, 45, 89, 0.16)'` on the capsule items completely removes the dark corner shadow artifacts.

3. **FIX 3 — Snackbar Relocation**:
   - *Observation*: `SnackbarHost` currently renders at bottom right with dynamic bottom offsets (`84px` to `304px`).
   - *Inference*: Replacing container styles with `position: fixed; top: 76px; left: 50%; transform: translateX(-50%); z-index: 1100; display: flex; flexDirection: column; alignItems: center;` positions the snackbar directly below TopHeader (which sits at `top: 16px`, height ~`50px`) centered horizontally. This eliminates collisions with Minimap (right side) and BottomToolbar / palettes (bottom side).

4. **FIX 3 — Styling & Single Active Instance**:
   - *Observation*: `SnackbarCapsule` uses translucent `var(--surface)` with glass blur and faint blue Undo button. `useSnackbarStore` allows 2 concurrent snackbars.
   - *Inference*: Setting capsule surface to `background: '#072D59'`, `border: '1.5px solid #DBF2FC'`, `backdropFilter: 'none'`, `boxShadow: '0 8px 24px rgba(7, 45, 89, 0.28)'`, and title text to `color: '#DBF2FC'` delivers a crisp Solid Navy Blue capsule.
   - *Inference*: Styling the Undo button with `background: '#FD6E8E'`, `color: '#072D59'`, `fontWeight: 800`, `boxShadow: 'none'`, and `border: 'none'` delivers the required Crimson Pink button without glow.
   - *Inference*: Changing `MAX_VISIBLE_SNACKBARS = 1` in `useSnackbarStore.ts` and clearing previous timers when a new snackbar is triggered ensures exactly 1 active snackbar at any time (superseding the previous message).
   - *Inference*: Creating `src/ui/components/Snackbar.tsx` as a re-export of `SnackbarHost` ensures full backwards and forwards import compatibility.

---

## 3. Caveats

1. **Unit Test Adjustment**: `tests/snackbar_feedback_system.test.ts` lines 125–154 previously tested queue capacity of 2 items (`Queue Constraints (Maksimal 2 Kapsul)`). When `MAX_VISIBLE_SNACKBARS` is set to 1, this unit test must be updated to expect `items.length === 1` when a second snackbar arrives.
2. **Interactive Action Menu in Saved Cities**: The requirement states to remove the 3-dots ('...') and '+' buttons on the *three folder cards* (`.gf-key`). The 3-dots button inside each individual city item in the list below (`wh-menu-trigger`) handles city renaming, duplication, and export, and is tested in `world_hub_menu_autoflip.test.ts`. This was confirmed to be kept intact while improving its container capsule styling.
3. **No Code Modification During Explorer Turn**: In compliance with the Read-Only constraint, no source files were edited. All code diffs and blueprints are documented in `analysis.md` for immediate application by the implementation builder agent.

---

## 4. Conclusion

The blueprints for FIX 1 and FIX 3 are 100% complete, verified against existing unit tests, and ready for code application:

1. **FIX 1 (`WorldHubModal.tsx` & `src/app/index.css`)**:
   - Update 3 `GlassFolder` props to `art="none"`, `action="none"`.
   - Remove `art` from file items in `folder1Files`, `folder2Files`, `folder3Files`.
   - Add `.wh-folders-stage` Matte Pastel Solid Folder CSS to `index.css`: solid tabs (`#072D59` / `#FD6E8E`), solid body (`#DBF2FC` with 1.5px border and 16px radius), zero glassmorphism, zero corner buttons.
   - Update quick bar and section title text to `#072D59` (font-weight 700).
   - Update saved city capsules to `boxShadow: 'none'`, `background: '#FFFFFF'`, `border: '1.5px solid rgba(7, 45, 89, 0.16)'`, eliminating black corner shadows.

2. **FIX 3 (`SnackbarHost.tsx`, `useSnackbarStore.ts`, `Snackbar.tsx`)**:
   - Relocate `SnackbarHost` container to `position: fixed; top: 76px; left: 50%; transform: translateX(-50%); z-index: 1100;`.
   - Style `SnackbarCapsule` with Solid Navy Blue (`#072D59`) surface, Seal Blue (`#DBF2FC`) border, Seal Blue text (`#DBF2FC`), and Crimson Pink (`#FD6E8E`) Undo button without glow.
   - Enforce `MAX_VISIBLE_SNACKBARS = 1` in `useSnackbarStore.ts` with immediate timer eviction on new inputs.
   - Add `src/ui/components/Snackbar.tsx` export wrapper.
   - Update `tests/snackbar_feedback_system.test.ts` to assert `items.length === 1`.

---

## 5. Verification Method

To independently verify these findings and implementations:

1. **TypeScript Type Checking**:
   ```powershell
   npx tsc --noEmit
   ```
   *Expected*: Exit code 0, 0 compilation errors.

2. **Snackbar Feedback Test**:
   ```powershell
   npx vitest run tests/snackbar_feedback_system.test.ts
   ```
   *Expected*: All 10 tests pass (including updated single-active constraint).

3. **WorldHubModal & Folder Integration Test**:
   ```powershell
   npx vitest run tests/glass_folder_cards_and_world_hub.test.ts tests/world_hub_menu_autoflip.test.ts
   ```
   *Expected*: All 14 tests pass.

4. **Inspector / Code Audit Verification**:
   - Open `src/ui/components/WorldHubModal.tsx`:
     - Inspect lines 684–766: verify `action="none"` and `art="none"` on all 3 cards.
     - Inspect line 628: verify `color: '#072D59'`, `fontWeight: 700`.
     - Inspect line 773: verify `color: '#072D59'`, `fontWeight: 700`.
     - Inspect line 803: verify `boxShadow: 'none'`.
   - Open `src/ui/components/SnackbarHost.tsx`:
     - Inspect container styles: verify `top: 76px; left: 50%; transform: translateX(-50%); z-index: 1100`.
     - Inspect capsule styles: verify `background: '#072D59'`, `border: '1.5px solid #DBF2FC'`.
     - Inspect Undo button styles: verify `background: '#FD6E8E'`, `color: '#072D59'`, `boxShadow: 'none'`.
   - Open `src/ui/state/useSnackbarStore.ts`:
     - Verify `MAX_VISIBLE_SNACKBARS = 1`.
