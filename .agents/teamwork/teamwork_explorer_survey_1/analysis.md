# Technical Investigation & Architecture Analysis: FIX 1 & FIX 3

**Author**: Explorer 1 (UI & Snackbar Specialist)  
**Date**: 2026-11-09T15:42:00Z  
**Scope**: 
- **FIX 1**: WorldHubModal folder cards overhaul (removal of glassmorphism, introduction of Matte Pastel Solid folder cards with Navy Blue/Crimson Pink tabs and Seal Blue bodies, removal of corner '...' and '+' buttons, Navy Blue high-contrast text, removal of black corner shadows from saved city capsules).
- **FIX 3**: Snackbar position relocation (fixed to top center below TopHeader at `top: 76px; left: 50%; transform: translateX(-50%); z-index: 1100`), Navy Blue solid surface with Seal Blue border and Crimson Pink Undo button without glow, and strict enforcement of max 1 active snackbar.

---

## 1. Executive Summary

| Target Area | Current State | Defect / Problem | Proposed Production Fix | Target Files |
|---|---|---|---|---|
| **FIX 1: WorldHubModal Folder Cards** | Uses `GlassFolder` with `backdrop-filter: blur(22px)`, dynamic noise/marble `<ArtCanvas>` textures (`pastelSeal`, `pastelNavy`, `pastelPink`), specular gradient overlays (`.gf-spec`, `.gf-tint`), corner action buttons (`.gf-key` for `+` and `···`). | Blurry glassmorphism obscures contents, abstract marble textures clash with architectural CAD identity, corner buttons obstruct card surface and create visual clutter. | 1. Replace with **Matte Pastel Folder Solid**: solid Navy Blue (`#072D59`) and Crimson Pink (`#FD6E8E`) back tabs, solid Seal Blue (`#DBF2FC`) front body with `border: 1.5px solid rgba(7, 45, 89, 0.18)` and `border-radius: 16px`.<br>2. Eliminate `<ArtCanvas>` marble textures (`art="none"`).<br>3. Eliminate `.gf-key` buttons (`action="none"` and `display: none !important`), making the entire card clickable via `.gf-hit`.<br>4. Files rendered as clean crisp paper sheets. | `src/ui/components/WorldHubModal.tsx`, `src/app/index.css` |
| **FIX 1: Text Contrast & Corner Shadows** | Quick bar text "Terakhir disunting: ..." uses `var(--label)` (semi-transparent slate/gray), section header "DAFTAR KOTA TERSIMPAN" uses `var(--label-secondary)` (`#64748B`), saved city item capsules use `boxShadow: 'var(--shadow-card)'`. | In dark/light mode, `var(--shadow-card)` has black alpha (`rgba(0, 0, 0, 0.32)`) casting black corner smudges on light cards. Text contrast is insufficient against the pastel background. | 1. Update text colors to high-contrast Navy Blue: `color: '#072D59'`, `fontWeight: 700`.<br>2. Set capsule item `boxShadow: 'none'`, `background: '#FFFFFF'`, `border: '1.5px solid rgba(7, 45, 89, 0.16)'`, completely removing dark corner shadows. | `src/ui/components/WorldHubModal.tsx` |
| **FIX 3: Snackbar Positioning** | `SnackbarHost` positioned at `bottom: ${bottomOffset}px; right: 24px; z-index: 10000;`. | Collides with Minimap, BottomToolbar, Building Catalog, and contextual docks when tool palettes toggle. | Relocate to fixed top-center directly below TopHeader:<br>`position: fixed; top: 76px; left: 50%; transform: translateX(-50%); z-index: 1100;`<br>Never collides with bottom docks or minimap. | `src/ui/components/SnackbarHost.tsx`, `src/ui/components/Snackbar.tsx` |
| **FIX 3: Snackbar Styling & Button** | Uses `var(--surface)` with `backdropFilter: 'blur(24px)'`, `border: '1px solid var(--border-glass)'`, and low-contrast Undo button. | Glass blur and translucent background lack contrast and visual punch; inconsistent with Arscity solid pastel theme. | Solid Navy Blue (`#072D59`) surface, Seal Blue (`#DBF2FC`) 1.5px solid border, Crimson Pink (`#FD6E8E`) solid Undo button without glow, Seal Blue text (`#DBF2FC`). | `src/ui/components/SnackbarHost.tsx` |
| **FIX 3: Single Active Instance** | `useSnackbarStore` has `MAX_VISIBLE_SNACKBARS = 2`. | Multiple notifications stack vertically, causing clutter and potential overlap. | Enforce `MAX_VISIBLE_SNACKBARS = 1`. When a new snackbar arrives, clear existing timers and supersede previous message immediately. | `src/ui/state/useSnackbarStore.ts`, `tests/snackbar_feedback_system.test.ts` |

---

## 2. Deep Dive: FIX 1 (WorldHubModal & Index.css)

### 2.1 File Location & Component Architecture
- **Component File**: `src/ui/components/WorldHubModal.tsx` (1038 lines)
- **Folder Card Component**: `src/components/ui/glass-folder-cards.tsx` (1404 lines)
- **Global Styles**: `src/app/index.css` (1700 lines)

### 2.2 Current Code Observations & Line Numbers

#### 1. Folder Card Declarations (`WorldHubModal.tsx:684-766`)
```tsx
684: <GlassFolder
685:   label="Peta Bawaan Nusantara"
686:   art="pastelSeal"
687:   action="more"
688:   width={310}
689:   tone="light"
690:   files={folder1Files}
...
712: <GlassFolder
713:   label="Penyimpanan Kota Saya"
714:   art="pastelNavy"
715:   action="add"
716:   width={310}
717:   tone="light"
718:   files={folder2Files}
...
731: <GlassFolder
732:   label="Berkas Proyek & CAD"
733:   art="pastelPink"
734:   action="more"
735:   labelPlacement="top-left"
736:   width={310}
737:   tone="light"
738:   files={folder3Files}
```
**Issues Observed**:
1. `action="more"` and `action="add"` render `.gf-key` (lines 914–937 in `glass-folder-cards.tsx`), which places a 58×58px rounded button in the bottom right corner of each card.
2. `art="pastelSeal"`, `art="pastelNavy"`, `art="pastelPink"` invoke `<ArtCanvas>` (lines 803–805), rendering procedural domain-warped liquid noise textures.
3. In `folder1Files`, `folder2Files`, and `folder3Files` (lines 327–384), each file has `art: 'pastelNavy'`, `art: 'pastelSeal'`, etc., which also render liquid noise on the sheets inside the folder.

#### 2. Quick Bar Text (`WorldHubModal.tsx:628-632`)
```tsx
628: <span style={{ fontSize: '13px', fontWeight: 600, color: 'var(--label)' }}>
629:   {savedMapsList.length > 0
630:     ? `Terakhir disunting: ${savedMapsList[0].name}`
631:     : 'Belum ada kota kustom yang tersimpan'}
632: </span>
```
**Issue Observed**:
`color: 'var(--label)'` with `fontWeight: 600` produces low contrast against the card background (`linear-gradient(145deg, #DBF2FC 0%, #EBF7FD 100%)`).

#### 3. Section Title (`WorldHubModal.tsx:772-784`)
```tsx
772: <div
773:   style={{
774:     fontSize: '11px',
775:     fontWeight: 700,
776:     color: 'var(--label-secondary)',
777:     letterSpacing: '0.04em',
778:     textTransform: 'uppercase',
779:     marginBottom: '8px',
780:     paddingLeft: '4px'
781:   }}
782: >
783:   Daftar Kota Tersimpan
784: </div>
```
**Issue Observed**:
`color: 'var(--label-secondary)'` inherits `#64748B` or semi-transparent slate, making the section title faint and washed out.

#### 4. Saved City Item Capsules (`WorldHubModal.tsx:793-806`)
```tsx
793: {savedMapsList.map((m) => (
794:   <div
795:     key={m.id}
796:     style={{
797:       display: 'flex',
798:       alignItems: 'center',
799:       justifyContent: 'space-between',
800:       padding: '10px 14px',
801:       background: 'var(--surface-raised)',
802:       border: '1px solid var(--border)',
803:       borderRadius: '14px',
804:       boxShadow: 'var(--shadow-card)',
805:       transition: 'border-color 150ms ease',
806:     }}
807:   >
```
**Issue Observed**:
`boxShadow: 'var(--shadow-card)'` references `0 4px 14px rgba(0, 0, 0, 0.32)` (or dark mode variant), which creates an unsightly dark/black shadow around the rounded corners of the capsule item, clashing with the light pastel modal background.

---

### 2.3 Proposed Implementation for FIX 1

#### Step 1: Update `WorldHubModal.tsx` Props & Markup
1. **Remove `action` and `art` attributes from all 3 `GlassFolder` instances**:
   - Card 1 ("Peta Bawaan Nusantara"): set `art="none"`, `action="none"`.
   - Card 2 ("Penyimpanan Kota Saya"): set `art="none"`, `action="none"`.
   - Card 3 ("Berkas Proyek & CAD"): set `art="none"`, `action="none"`.
2. **Remove `art` from file definitions**:
   - In `folder1Files`: remove `art` from `preset-malioboro` and `preset-empty`.
   - In `folder2Files`: remove `art` from placeholder and mapped cities.
   - In `folder3Files`: remove `art` from action items.
   - When `art` and `image` are omitted, `GlassFolder` renders the file as a clean document paper sheet (`<span className="gf-lines">` with title and meta).
3. **Enhance Text in Quick Bar**:
   - Set `color: '#072D59'`, `fontWeight: 700` on the "Terakhir disunting" `span`.
   - Set `<FolderOpen size={16} style={{ color: '#072D59' }} />`.
4. **Enhance Section Title**:
   - Set `color: '#072D59'`, `fontWeight: 700` on the "DAFTAR KOTA TERSIMPAN" `div`.
5. **Clean Capsule Items in Saved Cities List**:
   - Replace `background: 'var(--surface-raised)'` with `background: '#FFFFFF'`.
   - Replace `border: '1px solid var(--border)'` with `border: '1.5px solid rgba(7, 45, 89, 0.16)'`.
   - Replace `boxShadow: 'var(--shadow-card)'` with `boxShadow: 'none'` (completely removes dark corner shadows!).
   - Title text: `color: '#072D59'`, `fontWeight: 700`.
   - Subtitle text: `color: 'rgba(7, 45, 89, 0.70)'`, `fontWeight: 500`.

#### Step 2: Add CSS Overrides in `src/app/index.css` (or `WorldHubModal.tsx` style block)
```css
/* ====================================================
   WORLDHUBMODAL: MATTE PASTEL SOLID FOLDER CARDS (FIX 1)
   ==================================================== */
.wh-folders-stage .gf-root {
  isolation: isolate;
}

/* Remove blurred glass shadows */
.wh-folders-stage .gf-shadow {
  display: none !important;
}

/* Top Back Tab Colors */
.wh-folders-stage > :nth-child(1) .gf-back {
  background: #072D59 !important; /* Navy Blue solid tab */
  box-shadow: none !important;
}
.wh-folders-stage > :nth-child(2) .gf-back {
  background: #FD6E8E !important; /* Crimson Pink solid tab */
  box-shadow: none !important;
}
.wh-folders-stage > :nth-child(3) .gf-back {
  background: #072D59 !important; /* Navy Blue solid tab */
  box-shadow: none !important;
}

/* Hide all abstract canvas textures, glossy sheens, and SVG rims */
.wh-folders-stage .gf-art,
.wh-folders-stage .gf-back-sheen,
.wh-folders-stage .gf-spec,
.wh-folders-stage .gf-tint,
.wh-folders-stage .gf-front-rim {
  display: none !important;
}

/* Front Main Body: Matte Pastel Seal Blue Solid */
.wh-folders-stage .gf-front {
  -webkit-backdrop-filter: none !important;
  backdrop-filter: none !important;
  background: #DBF2FC !important;
  border: 1.5px solid rgba(7, 45, 89, 0.18) !important;
  border-radius: 16px !important;
  clip-path: none !important;
  box-shadow: 0 4px 16px rgba(7, 45, 89, 0.08) !important;
}

/* Crisp Navy Blue Labels */
.wh-folders-stage .gf-title {
  color: #072D59 !important;
  font-weight: 700 !important;
}
.wh-folders-stage .gf-meta {
  color: rgba(7, 45, 89, 0.72) !important;
  font-weight: 600 !important;
}

/* Remove corner '...' and '+' buttons; full surface is clickable via .gf-hit */
.wh-folders-stage .gf-key {
  display: none !important;
}

/* Sheet Files: Clean Matte Paper Sheet */
.wh-folders-stage .gf-sheet {
  background: #FFFFFF !important;
  border: 1.5px solid rgba(7, 45, 89, 0.14) !important;
  border-radius: 12px !important;
  box-shadow: 0 4px 12px rgba(7, 45, 89, 0.06) !important;
}
.wh-folders-stage .gf-sheet-name {
  color: #072D59 !important;
  font-weight: 700 !important;
}
.wh-folders-stage .gf-sheet-meta {
  color: rgba(7, 45, 89, 0.65) !important;
  font-weight: 600 !important;
}
```

---

## 3. Deep Dive: FIX 3 (Snackbar & App.tsx)

### 3.1 File Location & Component Architecture
- **Component File**: `src/ui/components/SnackbarHost.tsx` (397 lines)
- **Store File**: `src/ui/state/useSnackbarStore.ts` (227 lines)
- **Mount Point**: `src/app/App.tsx:222` (`<SnackbarHost />`)
- **Compatibility Export**: Create `src/ui/components/Snackbar.tsx` re-exporting `SnackbarHost`.

### 3.2 Current Code Observations & Line Numbers

#### 1. Container Positioning (`SnackbarHost.tsx:368-382`)
```tsx
368: return (
369:   <div
370:     style={{
371:       position: 'fixed',
372:       bottom: `${bottomOffset}px`,
373:       right: '24px',
374:       zIndex: 10000,
375:       display: 'flex',
376:       flexDirection: 'column',
377:       alignItems: 'flex-end',
378:       gap: '8px',
379:       pointerEvents: 'none',
380:       transition: 'bottom 0.28s cubic-bezier(0.16, 1, 0.3, 1)',
381:     }}
382:   >
```
**Issues Observed**:
- Positioned in bottom-right corner (`bottom: ${bottomOffset}px; right: 24px`).
- Frequently collides with Minimap (right side), BottomToolbar dock, Building Catalog, and other toolbars.
- Dynamic `bottomOffset` calculation (lines 337–355) attempted to dodge toolbars but remained fragile across screen heights.

#### 2. Capsule Styling (`SnackbarHost.tsx:124-143`)
```tsx
124: style={{
125:   position: 'relative',
126:   width: 'fit-content',
127:   maxWidth: 'min(480px, calc(100vw - 48px))',
128:   padding: '8px 12px',
129:   borderRadius: '9999px',
130:   display: 'inline-flex',
131:   alignItems: 'center',
132:   gap: '8px',
133:   background: 'var(--surface)',
134:   backdropFilter: 'blur(24px) saturate(180%)',
135:   WebkitBackdropFilter: 'blur(24px) saturate(180%)',
136:   border: '1px solid var(--border-glass)',
137:   boxShadow: 'var(--shadow-glass)',
138:   userSelect: 'none',
139:   whiteSpace: 'nowrap',
140:   overflow: 'hidden',
141:   pointerEvents: 'auto',
142: }}
```
**Issues Observed**:
- Relies on frosted glass tokens (`var(--surface)`, `var(--border-glass)`, `backdropFilter: blur(24px)`).
- When placed over complex 3D scenes or map geometry, the glass background creates low legibility and blur artifacts.

#### 3. Undo Button ("Urungkan") (`SnackbarHost.tsx:251-277`)
```tsx
251: {item.undoable && (
252:   <button
253:     onClick={handleUndo}
254:     style={{
255:       display: 'inline-flex',
256:       alignItems: 'center',
257:       gap: '4px',
258:       fontFamily: 'Inter, system-ui, sans-serif',
259:       fontSize: '11px',
260:       fontWeight: 700,
261:       color: 'var(--info-ink)',
262:       background: 'var(--info-subtle)',
263:       padding: '3px 8px',
264:       borderRadius: '9999px',
265:       border: '1px solid var(--border)',
...
```
**Issues Observed**:
- Styled with faint blue (`var(--info-subtle)` / `var(--info-ink)`), lacking strong call-to-action distinction.
- Requirement mandates Crimson Pink solid (`#FD6E8E`) with Navy Blue text (`#072D59`) and no glow.

#### 4. Max Active Instances (`useSnackbarStore.ts:52`)
```ts
52: const MAX_VISIBLE_SNACKBARS = 2;
```
**Issue Observed**:
Allows up to 2 simultaneous snackbars. Requirement explicitly states:
*"Batasi hanya 1 snackbar aktif dalam satu waktu (menimpa pesan sebelumnya)."*

---

### 3.3 Proposed Implementation for FIX 3

#### Step 1: Update `SnackbarHost.tsx` Layout & Styles
1. **Container Position (Relocate to Top Center)**:
   ```tsx
   <div
     style={{
       position: 'fixed',
       top: '76px',
       left: '50%',
       transform: 'translateX(-50%)',
       zIndex: 1100,
       display: 'flex',
       flexDirection: 'column',
       alignItems: 'center',
       gap: '8px',
       pointerEvents: 'none',
     }}
   >
   ```
   *Rationale*: `top: 76px` floats cleanly right below `TopHeader` (which occupies `top: 16px` to ~`66px`). Horizontal centering (`left: 50%; transform: translateX(-50%)`) completely isolates the notification from the minimap on the right and bottom toolbars at the base of the screen.

2. **Capsule Surface (Solid Navy Blue with Seal Blue Border)**:
   ```tsx
   style={{
     position: 'relative',
     width: 'fit-content',
     maxWidth: 'min(520px, calc(100vw - 32px))',
     padding: '8px 14px',
     borderRadius: '9999px',
     display: 'inline-flex',
     alignItems: 'center',
     gap: '8px',
     background: '#072D59',
     border: '1.5px solid #DBF2FC',
     boxShadow: '0 8px 24px rgba(7, 45, 89, 0.28)',
     userSelect: 'none',
     whiteSpace: 'nowrap',
     overflow: 'hidden',
     pointerEvents: 'auto',
   }}
   ```

3. **Motion Animation (Slide in from Top)**:
   ```tsx
   initial={{ opacity: 0, y: -12, scale: 0.95 }}
   animate={{ opacity: 1, y: 0, scale: 1 }}
   exit={{ opacity: 0, y: -8, scale: 0.95 }}
   transition={SPRING_TACTILE}
   ```

4. **Internal Elements Color Harmony on Navy Blue Surface**:
   - **Title Text**: `color: '#DBF2FC'`, `fontWeight: 700`, `fontSize: '12px'`.
   - **Counter Badge (`x2`, `x3`)**: `background: '#FD6E8E'`, `color: '#072D59'`, `fontWeight: 800`, `boxShadow: 'none'`.
   - **Detail Chip**: `background: 'rgba(219, 242, 252, 0.16)'`, `color: '#DBF2FC'`, `border: '1px solid rgba(219, 242, 252, 0.25)'`.
   - **Undo Button ("Urungkan")**:
     ```tsx
     <button
       onClick={handleUndo}
       style={{
         display: 'inline-flex',
         alignItems: 'center',
         gap: '4px',
         fontFamily: 'var(--font-sans, "Plus Jakarta Sans", sans-serif)',
         fontSize: '11px',
         fontWeight: 800,
         color: '#072D59',
         background: '#FD6E8E',
         padding: '3px 10px',
         borderRadius: '9999px',
         border: 'none',
         boxShadow: 'none',
         cursor: 'pointer',
         whiteSpace: 'nowrap',
         flexShrink: 0,
         transition: 'transform 0.1s ease',
       }}
       onMouseDown={(e) => (e.currentTarget.style.transform = 'scale(0.95)')}
       onMouseUp={(e) => (e.currentTarget.style.transform = 'scale(1)')}
     >
       <Undo2 size={12} strokeWidth={2.4} />
       <span>Urungkan</span>
     </button>
     ```
   - **Action Button ("Perbaiki Sekarang")**: `background: '#FD6E8E'`, `color: '#072D59'`, `boxShadow: 'none'`.
   - **Dismiss Button (X)**: `color: '#DBF2FC'`, `opacity: 0.85` (hover: 1.0).
   - **Micro-Progress Bar**: Track: `rgba(219, 242, 252, 0.2)`, Bar fill: `#FD6E8E`.

#### Step 2: Enforce Single Active Snackbar in `useSnackbarStore.ts`
1. Set `const MAX_VISIBLE_SNACKBARS = 1;`.
2. In `showSnackbar`, when a new snackbar is triggered (not updating an existing item via `groupKey`):
   ```ts
   // Clear timers of all currently active items
   for (const item of state.items) {
     clearDismissTimer(item.id);
   }
   let newItems = [newItem];
   set({ items: newItems });
   ```
   This guarantees that any new message immediately replaces the previous one, and there is never more than 1 snackbar visible.

#### Step 3: Create Compatibility Alias `src/ui/components/Snackbar.tsx`
```tsx
import React from 'react';
import { SnackbarHost } from './SnackbarHost';

export const Snackbar: React.FC = () => {
  return <SnackbarHost />;
};

export { SnackbarHost };
export default Snackbar;
```

#### Step 4: Update Unit Tests (`tests/snackbar_feedback_system.test.ts`)
Update the test suite at lines 125–154 to reflect the 1-capsule maximum:
```ts
describe('Queue Constraints (Maksimal 1 Kapsul Aktif - Menimpa Pesan Sebelumnya)', () => {
  it('caps active capsules at 1 and supersedes previous snackbar when new enters', () => {
    showSnackbar({ groupKey: 'action_1', variant: 'info', title: 'Aksi Pertama' });
    expect(useSnackbarStore.getState().items.length).toBe(1);
    expect(useSnackbarStore.getState().items[0].title).toBe('Aksi Pertama');

    showSnackbar({ groupKey: 'action_2', variant: 'info', title: 'Aksi Kedua' });
    const items = useSnackbarStore.getState().items;
    expect(items.length).toBe(1);
    expect(items[0].title).toBe('Aksi Kedua');
  });
});
```

---

## 4. Verification & Testing Matrix

| Verification Target | Command / Check Method | Expected Result |
|---|---|---|
| **TypeScript Compilation** | `npx tsc --noEmit` | Clean run with 0 errors. |
| **Snackbar Unit Test** | `npx vitest run tests/snackbar_feedback_system.test.ts` | 100% passed (all 10 tests green). |
| **WorldHub Integration Test** | `npx vitest run tests/glass_folder_cards_and_world_hub.test.ts` | 100% passed (all 9 tests green). |
| **WorldHub Menu Auto-Flip Test** | `npx vitest run tests/world_hub_menu_autoflip.test.ts` | 100% passed (all 5 tests green). |
| **Theme Contrast Audit** | `npx vitest run tests/v4_11_contrast_3d_thumbnails.test.ts` | Verify no forbidden color codes in `SnackbarHost.tsx`. |
| **Production Build** | `npm run build` | Vite build bundles successfully with 0 errors. |

---

## 5. Summary of Deliverables for Builder Agent

1. `src/ui/components/WorldHubModal.tsx`:
   - Change `GlassFolder` props to `art="none"`, `action="none"`.
   - Remove `art` from `folder1Files`, `folder2Files`, `folder3Files`.
   - Set "Terakhir disunting: ..." text color to `#072D59` with `fontWeight: 700`.
   - Set "DAFTAR KOTA TERSIMPAN" text color to `#072D59` with `fontWeight: 700`.
   - Set capsule items in `savedMapsList.map`: `boxShadow: 'none'`, `background: '#FFFFFF'`, `border: '1.5px solid rgba(7, 45, 89, 0.16)'`, and title color `#072D59`.
2. `src/app/index.css`:
   - Append `.wh-folders-stage` Matte Pastel Solid Folder rules:
     - Tab: `#072D59` / `#FD6E8E` solid on `.gf-back`.
     - Body: `#DBF2FC` solid on `.gf-front` with `border: 1.5px solid rgba(7, 45, 89, 0.18)` and `border-radius: 16px`.
     - Hide `.gf-shadow`, `.gf-art`, `.gf-spec`, `.gf-tint`, `.gf-key`.
     - Label colors `#072D59`.
3. `src/ui/components/SnackbarHost.tsx`:
   - Position: `position: fixed; top: 76px; left: 50%; transform: translateX(-50%); z-index: 1100;`.
   - Surface: `#072D59` solid, `border: 1.5px solid #DBF2FC`, no blur.
   - Text: `#DBF2FC`.
   - Undo button: `#FD6E8E` background, `#072D59` bold text, no glow.
4. `src/ui/state/useSnackbarStore.ts`:
   - `MAX_VISIBLE_SNACKBARS = 1`.
   - Immediate timer eviction and superseding for new messages.
5. `src/ui/components/Snackbar.tsx`:
   - Re-export `SnackbarHost` as `Snackbar` and `SnackbarHost`.
6. `tests/snackbar_feedback_system.test.ts`:
   - Update queue test from 2 items to 1 item.
