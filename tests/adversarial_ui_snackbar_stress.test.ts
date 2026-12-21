import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import React from 'react';
import { renderToString } from 'react-dom/server';
import fs from 'fs';
import path from 'path';

import * as snackbarStoreModule from '../src/ui/state/useSnackbarStore';
import {
  useSnackbarStore,
  showSnackbar,
  dismissSnackbar,
} from '../src/ui/state/useSnackbarStore';
import { SnackbarHost } from '../src/ui/components/SnackbarHost';
import { Snackbar } from '../src/ui/components/Snackbar';
import { WorldHubModal } from '../src/ui/components/WorldHubModal';
import { useUIStore } from '../src/ui/state/useUIStore';

describe('Adversarial Stress Test: Milestone M1 (UI & Snackbar Queue)', () => {
  beforeEach(() => {
    vi.useRealTimers();
    useSnackbarStore.getState().clearAll();
    const uiStore = useUIStore.getState();
    uiStore.closeMapHub();
    uiStore.setSavedMapsList([]);
    vi.clearAllMocks();
  });

  afterEach(() => {
    vi.useRealTimers();
    useSnackbarStore.getState().clearAll();
  });

  /* =========================================================================
   * SUITE 1: EMPIRICAL STRESS ON SNACKBAR QUEUE & TIMER RACE CONDITIONS
   * ========================================================================= */
  describe('Empirical Snackbar Queue Stress & Race Conditions', () => {
    it('CHALLENGE 1.1: Rapid burst of 5 different notifications maintains store length <= 1 at every tick and displays latest message', () => {
      const titles = [
        'Notifikasi 1: Jalan Dibangun',
        'Notifikasi 2: Gedung Ditempatkan',
        'Notifikasi 3: Zonasi Ditetapkan',
        'Notifikasi 4: Pohon Ditanam',
        'Notifikasi 5: Preset Dimuat',
      ];

      for (let i = 0; i < titles.length; i++) {
        showSnackbar({
          title: titles[i],
          variant: i % 2 === 0 ? 'success' : 'info',
        });

        const currentItems = useSnackbarStore.getState().items;
        // Invariant: store length must NEVER exceed 1
        expect(currentItems.length).toBeLessThanOrEqual(1);
        expect(currentItems.length).toBe(1);
        // Invariant: current item must match the message just dispatched
        expect(currentItems[0].title).toBe(titles[i]);
      }

      // Final state: exactly 1 item, which is the 5th notification
      const finalItems = useSnackbarStore.getState().items;
      expect(finalItems.length).toBe(1);
      expect(finalItems[0].title).toBe('Notifikasi 5: Preset Dimuat');
    });

    it('CHALLENGE 1.2: Heavy stress burst (100 rapid dispatches) strictly enforces single-capsule queue invariant', () => {
      for (let i = 1; i <= 100; i++) {
        showSnackbar({
          title: `Stress Event #${i}`,
          variant: i % 4 === 0 ? 'destructive' : i % 3 === 0 ? 'warning' : 'info',
          detail: `Detail #${i}`,
        });

        const items = useSnackbarStore.getState().items;
        expect(items.length).toBe(1);
        expect(items[0].title).toBe(`Stress Event #${i}`);
      }

      const finalState = useSnackbarStore.getState().items;
      expect(finalState.length).toBe(1);
      expect(finalState[0].title).toBe('Stress Event #100');
    });

    it('CHALLENGE 1.3: Timer preemption: Previous short timer must NOT fire and kill newer snackbar prematurely', () => {
      vi.useFakeTimers();

      // Dispatch Item A with short 500ms lifespan
      showSnackbar({
        id: 'snack_short_A',
        title: 'Pesan Singkat A',
        durationMs: 500,
      });

      expect(useSnackbarStore.getState().items.length).toBe(1);
      expect(useSnackbarStore.getState().items[0].id).toBe('snack_short_A');

      // 200ms pass: Item A is still alive
      vi.advanceTimersByTime(200);
      expect(useSnackbarStore.getState().items.length).toBe(1);

      // Now dispatch Item B with 2400ms lifespan. This supersedes Item A.
      showSnackbar({
        id: 'snack_long_B',
        title: 'Pesan Panjang B',
        durationMs: 2400,
      });

      expect(useSnackbarStore.getState().items.length).toBe(1);
      expect(useSnackbarStore.getState().items[0].id).toBe('snack_long_B');

      // Advance by another 350ms (total time: 550ms, which is PAST Item A's original 500ms deadline)
      vi.advanceTimersByTime(350);

      // CRITICAL ASSERTION: Item B must STILL BE ALIVE because Item A's timer was cancelled!
      expect(useSnackbarStore.getState().items.length).toBe(1);
      expect(useSnackbarStore.getState().items[0].id).toBe('snack_long_B');
      expect(useSnackbarStore.getState().items[0].title).toBe('Pesan Panjang B');

      // Now advance another 2100ms (total 2450ms after Item B arrived): Item B should now dismiss
      vi.advanceTimersByTime(2100);
      expect(useSnackbarStore.getState().items.length).toBe(0);
    });

    it('CHALLENGE 1.4: Grouped coalescing burst maintains length 1, and ungrouped preemption resets cleanly', () => {
      // 5 grouped events in rapid succession
      for (let i = 1; i <= 5; i++) {
        showSnackbar({
          groupKey: 'coalesce_group_tree',
          title: 'Pohon Ditanam',
          detail: 'Penghijauan',
        });
        const items = useSnackbarStore.getState().items;
        expect(items.length).toBe(1);
        expect(items[0].count).toBe(i);
      }

      // Sudden ungrouped notification supersedes the coalesced group
      showSnackbar({
        title: 'Pembersihan Selesai',
        variant: 'destructive',
      });

      const itemsAfter = useSnackbarStore.getState().items;
      expect(itemsAfter.length).toBe(1);
      expect(itemsAfter[0].title).toBe('Pembersihan Selesai');
      expect(itemsAfter[0].count).toBe(1);
      expect(itemsAfter[0].groupKey).toBeUndefined();
    });

    it('CHALLENGE 1.5: Paused item preemption cleans up pause state and replaces with new unpaused item', () => {
      vi.useFakeTimers();

      const id1 = showSnackbar({
        title: 'Item to Pause',
        durationMs: 2400,
      });

      useSnackbarStore.getState().pause(id1);
      expect(useSnackbarStore.getState().isPaused(id1)).toBe(true);

      // Advance 10,000ms: item remains because it is paused
      vi.advanceTimersByTime(10000);
      expect(useSnackbarStore.getState().items.length).toBe(1);

      // Dispatch new item while previous was paused
      const id2 = showSnackbar({
        title: 'New Item Arrived',
        durationMs: 2400,
      });

      const store = useSnackbarStore.getState();
      expect(store.items.length).toBe(1);
      expect(store.items[0].id).toBe(id2);
      expect(store.isPaused(id1)).toBe(false); // Cleaned up
      expect(store.isPaused(id2)).toBe(false); // New item is not paused
    });

    it('CHALLENGE 1.6: Dismiss manual and ClearAll completely clean timers and active items', () => {
      vi.useFakeTimers();

      const id = showSnackbar({
        title: 'To Be Cleared',
      });
      expect(useSnackbarStore.getState().items.length).toBe(1);

      dismissSnackbar(id);
      expect(useSnackbarStore.getState().items.length).toBe(0);

      // Dispatch and then clearAll
      showSnackbar({ title: 'Item 1' });
      expect(useSnackbarStore.getState().items.length).toBe(1);
      useSnackbarStore.getState().clearAll();
      expect(useSnackbarStore.getState().items.length).toBe(0);

      // Advance time to verify no phantom resurrection
      vi.advanceTimersByTime(5000);
      expect(useSnackbarStore.getState().items.length).toBe(0);
    });
  });

  /* =========================================================================
   * SUITE 2: WORLDHUBMODAL DOM, NO LIQUID CANVAS, AND TEXT STYLING
   * ========================================================================= */
  describe('WorldHubModal DOM & Render Verification (FIX 1)', () => {
    it('CHALLENGE 2.1: Zero <canvas> elements rendered in WorldHubModal', () => {
      useUIStore.setState({
        isLoggedIn: true,
        userEmail: 'arsitek@arscity.id',
        isMapHubOpen: true,
        currentScreen: 'hub',
        savedMapsList: [
          {
            id: 'map_1',
            name: 'Kota Malioboro Custom',
            buildingCount: 42,
            roadCount: 15,
            updatedAt: Date.now() - 3600000,
          },
        ],
      });

      const html = renderToString(React.createElement(WorldHubModal, { isOpen: true }));

      // Strictly verify no canvas element exists
      expect(html).not.toContain('<canvas');
      expect(html.includes('<canvas')).toBe(false);
    });

    it('CHALLENGE 2.2: Zero corner action buttons (.gf-key) rendered on folder cards', () => {
      useUIStore.setState({
        isLoggedIn: true,
        userEmail: 'arsitek@arscity.id',
        isMapHubOpen: true,
        currentScreen: 'hub',
      });

      const html = renderToString(React.createElement(WorldHubModal, { isOpen: true }));

      // action="none" on all 3 cards ensures gf-key button elements are not rendered in HTML
      expect(html).not.toMatch(/class="[^"]*gf-key/);
      expect(html).not.toMatch(/class="[^"]*gf-glyph--more/);
      expect(html).not.toMatch(/class="[^"]*gf-glyph--plus/);
    });

    it('CHALLENGE 2.3: Zero liquid art preset canvases (.gf-art) rendered on folder cards', () => {
      useUIStore.setState({
        isLoggedIn: true,
        userEmail: 'arsitek@arscity.id',
        isMapHubOpen: true,
        currentScreen: 'hub',
      });

      const html = renderToString(React.createElement(WorldHubModal, { isOpen: true }));

      // art="none" ensures gf-art canvas or img elements are not rendered
      expect(html).not.toMatch(/class="[^"]*gf-art/);
      expect(html).not.toMatch(/class="[^"]*gf-sheet-art/);
    });

    it('CHALLENGE 2.4: Text "Terakhir disunting:" and "DAFTAR KOTA TERSIMPAN" use solid Navy Blue #072D59 with font-weight 700', () => {
      useUIStore.setState({
        isLoggedIn: true,
        userEmail: 'arsitek@arscity.id',
        isMapHubOpen: true,
        currentScreen: 'hub',
        savedMapsList: [
          {
            id: 'map_jogja',
            name: 'Yogya Heritage',
            buildingCount: 10,
            roadCount: 8,
            updatedAt: Date.now(),
          },
        ],
      });

      const html = renderToString(React.createElement(WorldHubModal, { isOpen: true }));

      // Quick bar text "Terakhir disunting: Yogya Heritage"
      expect(html).toContain('Terakhir disunting: Yogya Heritage');
      // Verify style inline contains color: #072D59 and font-weight: 700
      expect(html).toMatch(/color:\s*#072D59/);
      expect(html).toMatch(/font-weight:\s*700/);

      // Section header "Daftar Kota Tersimpan"
      expect(html).toContain('Daftar Kota Tersimpan');
    });

    it('CHALLENGE 2.5: Saved city capsules have no black corner halo (boxShadow: none) and white background', () => {
      useUIStore.setState({
        isLoggedIn: true,
        userEmail: 'arsitek@arscity.id',
        isMapHubOpen: true,
        currentScreen: 'hub',
        savedMapsList: [
          {
            id: 'map_test_1',
            name: 'Kota Mandiri Bersih',
            buildingCount: 18,
            roadCount: 12,
            updatedAt: Date.now(),
          },
        ],
      });

      const html = renderToString(React.createElement(WorldHubModal, { isOpen: true }));

      expect(html).toContain('Kota Mandiri Bersih');
      // Capsule inline styles
      expect(html).toContain('box-shadow:none');
      expect(html).toContain('background:#FFFFFF');
      expect(html).toContain('border:1.5px solid rgba(7, 45, 89, 0.16)');
    });
  });

  /* =========================================================================
   * SUITE 3: CSS OVERRIDES IN INDEX.CSS (ENFORCING SOLID PASTEL & NO BLUR)
   * ========================================================================= */
  describe('CSS Rule Specifications in src/app/index.css (FIX 1)', () => {
    const cssPath = path.resolve(process.cwd(), 'src/app/index.css');
    const cssContent = fs.readFileSync(cssPath, 'utf8');

    it('CHALLENGE 3.1: Enforces solid tab colors: Tab 1 & 3 = #072D59, Tab 2 = #FD6E8E', () => {
      expect(cssContent).toMatch(/\.wh-folders-stage\s*>\s*:nth-child\(1\)\s*\.gf-back\s*\{[^}]*background:\s*#072D59\s*!important/);
      expect(cssContent).toMatch(/\.wh-folders-stage\s*>\s*:nth-child\(2\)\s*\.gf-back\s*\{[^}]*background:\s*#FD6E8E\s*!important/);
      expect(cssContent).toMatch(/\.wh-folders-stage\s*>\s*:nth-child\(3\)\s*\.gf-back\s*\{[^}]*background:\s*#072D59\s*!important/);
    });

    it('CHALLENGE 3.2: Strictly disables backdrop-filter blur on front card body', () => {
      expect(cssContent).toMatch(/\.wh-folders-stage\s*\.gf-front\s*\{[^}]*backdrop-filter:\s*none\s*!important/);
      expect(cssContent).toMatch(/\.wh-folders-stage\s*\.gf-front\s*\{[^}]*-webkit-backdrop-filter:\s*none\s*!important/);
    });

    it('CHALLENGE 3.3: Enforces front card solid Seal Blue #DBF2FC and border 1.5px solid rgba(7, 45, 89, 0.18)', () => {
      expect(cssContent).toMatch(/\.wh-folders-stage\s*\.gf-front\s*\{[^}]*background:\s*#DBF2FC\s*!important/);
      expect(cssContent).toMatch(/\.wh-folders-stage\s*\.gf-front\s*\{[^}]*border:\s*1\.5px solid rgba\(7,\s*45,\s*89,\s*0\.18\)\s*!important/);
      expect(cssContent).toMatch(/\.wh-folders-stage\s*\.gf-front\s*\{[^}]*border-radius:\s*16px\s*!important/);
    });

    it('CHALLENGE 3.4: Hides abstract canvas textures, glossy sheens, and specularity', () => {
      expect(cssContent).toMatch(/\.wh-folders-stage\s*\.gf-art/);
      expect(cssContent).toMatch(/display:\s*none\s*!important/);
    });

    it('CHALLENGE 3.5: Hides corner buttons .gf-key in CSS as well', () => {
      expect(cssContent).toMatch(/\.wh-folders-stage\s*\.gf-key\s*\{[^}]*display:\s*none\s*!important/);
    });
  });

  /* =========================================================================
   * SUITE 4: SNACKBAR COORDINATES, STYLES & RE-EXPORT (FIX 3)
   * ========================================================================= */
  describe('Snackbar Coordinates, Styles & Compatibility (FIX 3)', () => {
    let hookSpy: any;
    const realGetState = snackbarStoreModule.useSnackbarStore.getState;

    beforeEach(() => {
      // In SSR / renderToString, zustand's useSyncExternalStore uses getInitialState (empty).
      // We spy on useSnackbarStore to pass current live state to the selector during renderToString.
      hookSpy = vi.spyOn(snackbarStoreModule, 'useSnackbarStore').mockImplementation(((selector: any) => {
        const state = realGetState();
        return typeof selector === 'function' ? selector(state) : state;
      }) as any);
      hookSpy.getState = realGetState;
    });

    afterEach(() => {
      if (hookSpy) hookSpy.mockRestore();
    });

    it('CHALLENGE 4.1: Snackbar container is fixed at top: 76px, left: 50%, transform: translateX(-50%), zIndex: 1100', () => {
      showSnackbar({
        title: 'Uji Koordinat',
        variant: 'info',
      });

      const html = renderToString(React.createElement(SnackbarHost));

      // Container styles
      expect(html).toContain('position:fixed');
      expect(html).toContain('top:76px');
      expect(html).toContain('left:50%');
      expect(html).toContain('transform:translateX(-50%)');
      expect(html).toContain('z-index:1100');
    });

    it('CHALLENGE 4.2: Capsule surface is solid Navy Blue #072D59 with Seal Blue border #DBF2FC and text #DBF2FC', () => {
      showSnackbar({
        title: 'Permukaan Kapsul Navy',
        variant: 'info',
      });

      const html = renderToString(React.createElement(SnackbarHost));

      expect(html).toContain('rgba(7, 22, 46, 0.92)');
      expect(html).toContain('rgba(211, 239, 250, 0.18)');
      expect(html).toContain('color:#DBF2FC');
    });

    it('CHALLENGE 4.3: Undo button "Urungkan" is solid Crimson Pink #FD6E8E with bold Navy Blue text without glow', () => {
      showSnackbar({
        title: 'Aksi Siap Diurungkan',
        undoable: true,
      });

      const html = renderToString(React.createElement(SnackbarHost));

      expect(html).toContain('Urungkan');
      // Button styles
      expect(html).toContain('background:#FD6E8E');
      expect(html).toContain('color:#072D59');
      expect(html).toContain('font-weight:800');
      expect(html).toContain('box-shadow:none');
      expect(html).toContain('border:none');
    });

    it('CHALLENGE 4.4: Snackbar.tsx re-export functions identically to SnackbarHost', () => {
      showSnackbar({
        title: 'Re-export Verification',
        variant: 'success',
      });

      const hostHtml = renderToString(React.createElement(SnackbarHost));
      const snackHtml = renderToString(React.createElement(Snackbar));

      expect(snackHtml).toBe(hostHtml);
    });
  });
});
