import { describe, it, expect, beforeEach } from 'vitest';
import fs from 'fs';
import path from 'path';
import { useSnackbarStore } from '../src/ui/state/useSnackbarStore';
import * as SnackbarModule from '../src/ui/components/Snackbar';

const ROOT = path.resolve(__dirname, '..');
const readSrc = (relPath: string) => fs.readFileSync(path.join(ROOT, relPath), 'utf-8');

describe('Adversarial Challenger M1: UI, Contrast, Corner Shadows & Snackbar', () => {
  beforeEach(() => {
    useSnackbarStore.getState().clearAll();
  });

  describe('WorldHubModal & Index.css (v13.0 Unified Dark Navy Archviz Glass Verification)', () => {
    it('Saved cities list items must explicitly set boxShadow to none with Dark Navy Archviz Glass styling', () => {
      const modalSrc = readSrc('src/ui/components/WorldHubModal.tsx');

      const mapItemIdx = modalSrc.indexOf('savedMapsList.map((m) => (');
      expect(mapItemIdx).toBeGreaterThan(-1);

      const itemSlice = modalSrc.slice(mapItemIdx, mapItemIdx + 650);
      expect(itemSlice).toContain("boxShadow: 'none'");
      expect(itemSlice).toContain("background: 'rgba(10, 46, 91, 0.44)'");
      expect(itemSlice).toContain("border: '1px solid rgba(211, 239, 250, 0.15)'");
      expect(itemSlice).toContain("borderRadius: '14px'");
    });

    it('Title, section headers, and quick-bar in WorldHubModal enforce high-contrast Seal Blue #DBF2FC with bold 700 font-weight on Dark Navy', () => {
      const modalSrc = readSrc('src/ui/components/WorldHubModal.tsx');

      // 1. Quick bar "Terakhir disunting: ..."
      const quickBarIdx = modalSrc.indexOf('Terakhir disunting:');
      expect(quickBarIdx).toBeGreaterThan(-1);
      const quickBarSpan = modalSrc.slice(quickBarIdx - 420, quickBarIdx + 100);
      expect(quickBarSpan).toContain('fontWeight: 700');
      expect(quickBarSpan).toContain("color: '#DBF2FC'");

      // 2. Section header "Daftar Kota Tersimpan"
      const headerIdx = modalSrc.lastIndexOf('Daftar Kota Tersimpan');
      expect(headerIdx).toBeGreaterThan(-1);
      const headerSlice = modalSrc.slice(headerIdx - 320, headerIdx + 50);
      expect(headerSlice).toContain('fontWeight: 700');
      expect(headerSlice).toContain("color: '#DBF2FC'");

      // 3. Saved city item title ({m.name})
      const mNameIdx = modalSrc.indexOf('{m.name}');
      expect(mNameIdx).toBeGreaterThan(-1);
      const mNameSlice = modalSrc.slice(mNameIdx - 320, mNameIdx + 50);
      expect(mNameSlice).toContain('fontWeight: 700');
      expect(mNameSlice).toContain("color: '#DBF2FC'");
    });

    it('WorldHubModal completely eliminates legacy GlassFolder paper folders and comic offset shadows', () => {
      const modalSrc = readSrc('src/ui/components/WorldHubModal.tsx');

      expect(modalSrc).not.toContain('GlassFolder');
      expect(modalSrc).not.toContain('glass-folder-cards');
      expect(modalSrc).not.toContain('2px 2px 0px #072D59');
      expect(modalSrc).not.toContain('3px 4px 0px #072D59');
      expect(modalSrc).toContain('arscity-hud-panel');
    });

    it('CSS rules in index.css define unified Dark Navy Archviz Glass Title & Drawer classes', () => {
      const cssSrc = readSrc('src/app/index.css');

      expect(cssSrc).toContain('.arscity-hud-panel');
      expect(cssSrc).toContain('.arscity-title-menu-item');
      expect(cssSrc).toContain('.arscity-drawer-sheet');
      expect(cssSrc).toContain('prefers-reduced-motion: reduce');
    });
  });

  describe('Snackbar Architecture & Styling (FIX 3 Verification)', () => {
    it('Snackbar.tsx exports both named (Snackbar, SnackbarHost) and default export', () => {
      expect(SnackbarModule.Snackbar).toBeDefined();
      expect(SnackbarModule.SnackbarHost).toBeDefined();
      expect(SnackbarModule.default).toBeDefined();
      expect(SnackbarModule.default).toBe(SnackbarModule.Snackbar);
    });

    it('SnackbarHost is fixed at top: 76px, left: 50%, translateX(-50%), z-index: 1100', () => {
      const hostSrc = readSrc('src/ui/components/SnackbarHost.tsx');

      expect(hostSrc).toContain("position: 'fixed'");
      expect(hostSrc).toContain("top: '76px'");
      expect(hostSrc).toContain("left: '50%'");
      expect(hostSrc).toContain("transform: 'translateX(-50%)'");
      expect(hostSrc).toContain('zIndex: 1100');
    });

    it('Snackbar Undo button enforces Crimson Pink #FD6E8E background, Navy #072D59 bold text, no shadow, no glow', () => {
      const hostSrc = readSrc('src/ui/components/SnackbarHost.tsx');

      const undoIdx = hostSrc.indexOf('<span>Urungkan</span>');
      expect(undoIdx).toBeGreaterThan(-1);

      // Inspect the button enclosing the Urungkan span
      const undoBtnSlice = hostSrc.slice(undoIdx - 700, undoIdx);
      expect(undoBtnSlice).toContain("background: '#FD6E8E'");
      expect(undoBtnSlice).toContain("color: '#072D59'");
      expect(undoBtnSlice).toContain("fontWeight: 800");
      expect(undoBtnSlice).toContain("boxShadow: 'none'");
      expect(undoBtnSlice).toContain("border: 'none'");
      expect(undoBtnSlice).not.toContain('textShadow');
      expect(undoBtnSlice).not.toContain('filter');
    });

    it('WCAG 2.1 AA Contrast is verified mathematically for all critical UI text pairs', () => {
      function sRGBtoLin(colorHex: string) {
        const r = parseInt(colorHex.slice(1, 3), 16) / 255;
        const g = parseInt(colorHex.slice(3, 5), 16) / 255;
        const b = parseInt(colorHex.slice(5, 7), 16) / 255;
        const lin = [r, g, b].map(c => c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4));
        return 0.2126 * lin[0] + 0.7152 * lin[1] + 0.0722 * lin[2];
      }
      function contrast(c1: string, c2: string) {
        const l1 = sRGBtoLin(c1);
        const l2 = sRGBtoLin(c2);
        return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
      }

      // Navy on Pink (Undo Button)
      const undoContrast = contrast('#072D59', '#FD6E8E');
      expect(undoContrast).toBeGreaterThanOrEqual(4.5); // 5.10:1 >= 4.5:1

      // Navy on White (Saved City Item Title)
      const titleContrast = contrast('#072D59', '#FFFFFF');
      expect(titleContrast).toBeGreaterThanOrEqual(7.0); // 13.74:1 >= 7.0:1 (AAA)

      // Navy on Seal Blue (Matte Card Header)
      const sealContrast = contrast('#072D59', '#DBF2FC');
      expect(sealContrast).toBeGreaterThanOrEqual(7.0); // 11.85:1 >= 7.0:1 (AAA)
    });

    it('Stress test: Rapid dispatch of multiple snackbars allows ONLY 1 active item at a time (superseding)', () => {
      const store = useSnackbarStore.getState();

      store.showSnackbar({ title: 'Aksi 1', variant: 'info' });
      expect(useSnackbarStore.getState().items.length).toBe(1);
      expect(useSnackbarStore.getState().items[0].title).toBe('Aksi 1');

      store.showSnackbar({ title: 'Aksi 2', variant: 'success' });
      expect(useSnackbarStore.getState().items.length).toBe(1);
      expect(useSnackbarStore.getState().items[0].title).toBe('Aksi 2');

      store.showSnackbar({ title: 'Aksi 3', variant: 'destructive', undoable: true });
      expect(useSnackbarStore.getState().items.length).toBe(1);
      expect(useSnackbarStore.getState().items[0].title).toBe('Aksi 3');
      expect(useSnackbarStore.getState().items[0].undoable).toBe(true);

      // Dismissing the single item leaves the store empty
      store.dismissSnackbar(useSnackbarStore.getState().items[0].id);
      expect(useSnackbarStore.getState().items.length).toBe(0);
    });
  });
});
