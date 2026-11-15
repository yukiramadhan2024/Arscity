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

  describe('WorldHubModal & Index.css (FIX 1 Verification)', () => {
    it('Saved cities list items must explicitly set boxShadow to none to eliminate dark corner halos', () => {
      const modalSrc = readSrc('src/ui/components/WorldHubModal.tsx');
      
      const mapItemIdx = modalSrc.indexOf('savedMapsList.map((m) => (');
      expect(mapItemIdx).toBeGreaterThan(-1);

      const itemSlice = modalSrc.slice(mapItemIdx, mapItemIdx + 600);
      expect(itemSlice).toContain("boxShadow: 'none'");
      expect(itemSlice).toContain("background: '#FFFFFF'");
      expect(itemSlice).toContain("border: '1.5px solid rgba(7, 45, 89, 0.16)'");
      expect(itemSlice).toContain("borderRadius: '14px'");
    });

    it('Title, section headers, and quick-bar in WorldHubModal enforce #072D59 with bold 700 font-weight', () => {
      const modalSrc = readSrc('src/ui/components/WorldHubModal.tsx');

      // 1. Quick bar "Terakhir disunting: ..."
      const quickBarIdx = modalSrc.indexOf('Terakhir disunting:');
      expect(quickBarIdx).toBeGreaterThan(-1);
      const quickBarSpan = modalSrc.slice(quickBarIdx - 200, quickBarIdx + 100);
      expect(quickBarSpan).toContain("fontWeight: 700");
      expect(quickBarSpan).toMatch(/color:\s*['"]#(0A2E5B|072D59)['"]/);

      // 2. Section header "Daftar Kota Tersimpan"
      const headerIdx = modalSrc.indexOf('Daftar Kota Tersimpan');
      expect(headerIdx).toBeGreaterThan(-1);
      const headerSlice = modalSrc.slice(headerIdx - 300, headerIdx + 50);
      expect(headerSlice).toContain("fontWeight: 700");
      expect(headerSlice).toMatch(/color:\s*['"]#(0A2E5B|072D59)['"]/);

      // 3. Saved city item title ({m.name})
      const mNameIdx = modalSrc.indexOf('{m.name}');
      expect(mNameIdx).toBeGreaterThan(-1);
      const mNameSlice = modalSrc.slice(mNameIdx - 300, mNameIdx + 50);
      expect(mNameSlice).toContain("fontWeight: 700");
      expect(mNameSlice).toContain("color: '#072D59'");
    });

    it('GlassFolder cards must have art="none" and action="none" removing abstract textures and corner buttons', () => {
      const modalSrc = readSrc('src/ui/components/WorldHubModal.tsx');

      // Check all 3 folder cards
      const folderLabels = [
        'Peta Bawaan Nusantara',
        'Penyimpanan Kota Saya',
        'Berkas Proyek & CAD'
      ];

      for (const label of folderLabels) {
        const labelIdx = modalSrc.indexOf(`label="${label}"`);
        expect(labelIdx).toBeGreaterThan(-1);
        const folderBlock = modalSrc.slice(labelIdx, labelIdx + 300);
        expect(folderBlock).toContain('art="none"');
        expect(folderBlock).toContain('action="none"');
      }
    });

    it('CSS rules in index.css strictly purge glassmorphism, blur, and corner action buttons on .wh-folders-stage', () => {
      const cssSrc = readSrc('src/app/index.css');

      expect(cssSrc).toContain('.wh-folders-stage .gf-shadow');
      expect(cssSrc).toContain('.wh-folders-stage .gf-key');
      expect(cssSrc).toMatch(/\.wh-folders-stage\s+\.gf-key\s*\{[^}]*display:\s*none\s*!important/);
      expect(cssSrc).toMatch(/\.wh-folders-stage\s+\.gf-shadow\s*\{[^}]*display:\s*none\s*!important/);
      expect(cssSrc).toMatch(/\.wh-folders-stage\s+\.gf-front\s*\{[^}]*backdrop-filter:\s*none\s*!important/);
      expect(cssSrc).toMatch(/\.wh-folders-stage\s+\.gf-front\s*\{[^}]*background:\s*#DBF2FC\s*!important/);
      expect(cssSrc).toMatch(/\.wh-folders-stage\s+>\s+:nth-child\(1\)\s+\.gf-back\s*\{[^}]*background:\s*#072D59/);
      expect(cssSrc).toMatch(/\.wh-folders-stage\s+>\s+:nth-child\(2\)\s+\.gf-back\s*\{[^}]*background:\s*#FD6E8E/);
      expect(cssSrc).toMatch(/\.wh-folders-stage\s+>\s+:nth-child\(3\)\s+\.gf-back\s*\{[^}]*background:\s*#072D59/);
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
