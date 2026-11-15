import { describe, it, expect } from 'vitest';
import fs from 'fs';
import path from 'path';
import { ProceduralTextureGen } from '../src/materials/ProceduralTextureGen';
import { getContrastRatio } from '../src/ui/constants/themeTokens';

const ROOT = path.resolve(__dirname, '..');
const readSrc = (relPath: string) => fs.readFileSync(path.join(ROOT, relPath), 'utf-8');

describe('v4.11 UI Contrast, Seal Blue 3D Shadows on Navy & Genuine 3D Building Thumbnails', () => {
  it('1. ProceduralTextureGen delegates building thumbnails to BuildingThumbnailRenderer with clean blueprint fallback (no 2D roof/window gimmicks)', () => {
    const texGenSrc = readSrc('src/materials/ProceduralTextureGen.ts');
    const thumbRendererSrc = readSrc('src/buildings/BuildingThumbnailRenderer.ts');
    const toolbarSrc = readSrc('src/ui/components/BottomToolbar.tsx');
    const catalogBarSrc = readSrc('src/ui/components/BuildingCatalogBar.tsx');

    // Legacy 2D fake isometric colors (#9A3412 / #EA580C / #FDE047) must be gone from getBuildingThumbnail
    const bldMethodStart = texGenSrc.indexOf('public static getBuildingThumbnail(');
    expect(bldMethodStart).toBeGreaterThan(-1);
    const bldMethodSrc = texGenSrc.slice(bldMethodStart);

    expect(texGenSrc).not.toContain("from '../buildings/BuildingThumbnailRenderer'");
    expect(bldMethodSrc).toContain('this.thumbnailRenderer?.getCached(id)');
    expect(bldMethodSrc).toContain('this.thumbnailRenderer?.enqueue([id])');
    expect(thumbRendererSrc).toContain('ProceduralTextureGen.registerThumbnailRenderer(BuildingThumbnailRenderer)');
    expect(bldMethodSrc).not.toContain('#9A3412');
    expect(bldMethodSrc).not.toContain('#EA580C');
    expect(bldMethodSrc).not.toContain('#FDE047');

    // BuildingThumbnailRenderer builds actual 3D PrefabMeshBuilder geometry
    expect(thumbRendererSrc).toContain('PrefabMeshBuilder.buildBuildingGroup');
    expect(thumbRendererSrc).toContain('new THREE.WebGLRenderer');

    // BottomToolbar subscribes to BuildingThumbnailRenderer updates & queues visible items
    expect(toolbarSrc).toContain('BuildingThumbnailRenderer.subscribe');
    expect(toolbarSrc).toContain('BuildingThumbnailRenderer.enqueue');
    expect(toolbarSrc).toContain('ProceduralTextureGen.getBuildingThumbnail');
    expect(catalogBarSrc).not.toContain('#EA580C');

    // Safe execution in headless/Node produces valid data URL without crashing
    const url = ProceduralTextureGen.getBuildingThumbnail('rumah_modern_t36', 'residential', 'Rumah Modern Tipe 36');
    expect(url.startsWith('data:image/png;base64,')).toBe(true);
  });

  it('2. Navy Blue surfaces & Navy cards enforce Seal Blue (#8CD3F5) 3D shadows via --btn-3d-shadow-color', () => {
    const css = readSrc('src/app/index.css');

    expect(css).toContain('--btn-3d-shadow-color: #8CD3F5');
    expect(css).toMatch(/\.arscity-navy-panel\s*\{[^}]*--btn-3d-shadow-color:\s*#8CD3F5/);
    expect(css).toMatch(/\.top-header-capsule\s*\{[^}]*--btn-3d-shadow-color:\s*#8CD3F5/);
    expect(css).toMatch(/\.side-dock-container\.arscity-navy-panel\s*\{[^}]*--btn-3d-shadow-color:\s*#8CD3F5/);
    expect(css).toMatch(/\[data-theme="dark"\]\s*\.arscity-glass-bar\s*\{[^}]*--btn-3d-shadow-color:\s*#8CD3F5/);
    expect(css).toMatch(/\[data-theme="dark"\]\s*\.modal-sheet\s*\{[^}]*--btn-3d-shadow-color:\s*#8CD3F5/);
    expect(css).toContain('3px 4px 0px var(--btn-3d-shadow-color, #072D59)');
    expect(css).toContain('box-shadow: 4px 5px 0px #8CD3F5');
    expect(css).toContain('box-shadow: 3px 4px 0px #8CD3F5');

    // LoginPage arrow chip inside navy card uses #8CD3F5
    const loginSrc = readSrc('src/ui/components/LoginPage.tsx');
    expect(loginSrc).toContain('#8CD3F5');
  });

  it('3. Crimson Pink (#FD6E8E) active controls use dark Navy (#072D59) ink (>= 4.5:1 WCAG AA contrast) & dark destructive variant is readable', () => {
    const ratioNavyOnPink = getContrastRatio('#072D59', '#FD6E8E');
    const ratioWhiteOnPink = getContrastRatio('#FFFFFF', '#FD6E8E');
    expect(ratioNavyOnPink).toBeGreaterThanOrEqual(4.5);
    expect(ratioWhiteOnPink).toBeLessThan(3.0);

    const css = readSrc('src/app/index.css');
    expect(css).toContain('--on-accent: #072D59');
    expect(css).toContain('--lab-pill-active-text: #072D59');
    expect(css).toMatch(/\[data-theme="dark"\]\s*\.ios-btn-destructive\s*\{[^}]*color:\s*#FCA5A5/);

    const topHeaderSrc = readSrc('src/ui/components/TopHeader.tsx');
    const segSrc = readSrc('src/ui/primitives/SegmentedControl.tsx');
    expect(topHeaderSrc).not.toContain('0 0 8px');
    expect(segSrc).toContain("var(--on-accent, #072D59)");
    expect(segSrc).not.toContain("rgba(253, 110, 142, 0.40)");
  });

  it('4. Secondary toolbars & ModalSheet-based dialogs use theme tokens instead of hardcoded light slate/blue', () => {
    const auditedFiles = [
      'src/ui/primitives/ModalSheet.tsx',
      'src/ui/components/RoadSubToolbar.tsx',
      'src/ui/components/ZoneSubToolbar.tsx',
      'src/ui/components/TerraformSubToolbar.tsx',
      'src/ui/components/BuildingCatalogBar.tsx',
      'src/ui/components/CustomSelect.tsx',
      'src/ui/components/SpatialCursorTooltip.tsx',
      'src/ui/components/SnackbarHost.tsx',
      'src/ui/components/HelpModal.tsx',
      'src/ui/components/SaveLoadModal.tsx',
      'src/ui/components/RealWorldExportModal.tsx',
      'src/ui/components/StyleLibraryModal.tsx',
    ];

    for (const rel of auditedFiles) {
      const src = readSrc(rel);
      expect(src, `${rel} still contains #007AFF`).not.toContain('#007AFF');
      expect(src, `${rel} still contains #0F172A`).not.toContain('#0F172A');
      expect(src, `${rel} still contains #CBD5E1`).not.toContain('#CBD5E1');
      expect(src, `${rel} still contains #475569`).not.toContain('#475569');
      expect(src, `${rel} still contains #64748B`).not.toContain('#64748B');
    }

    // GlossaryModal allows #64748b only inside its illustrative wind-building SVG diagram
    const glossarySrc = readSrc('src/ui/components/GlossaryModal.tsx');
    expect(glossarySrc).not.toContain('#007AFF');
    expect(glossarySrc).not.toContain('#0F172A');
    expect(glossarySrc).not.toContain('#CBD5E1');
    expect(glossarySrc).toContain('var(--label)');
    expect(glossarySrc).toContain('var(--separator)');

    // LandscapeSubToolbar keeps #64748b only inside ITEM_PREVIEW_THEME for batu_alam metadata
    const landscapeSrc = readSrc('src/ui/components/LandscapeSubToolbar.tsx');
    expect(landscapeSrc).not.toContain('#007AFF');
    expect(landscapeSrc).not.toContain('#0F172A');
    expect(landscapeSrc).not.toContain('0 0 12px');

    // CustomBuildingCreatorModal right inspector enforces data-theme="light" and top bar uses arscity-navy-panel (#8CD3F5 shadow)
    const cadSrc = readSrc('src/ui/components/CustomBuildingCreatorModal.tsx');
    expect(cadSrc).toContain('className="arscity-navy-panel"');
    expect(cadSrc).toContain('data-theme="light"');
    expect(cadSrc).toContain('2px 2px 0px #8CD3F5');
  });
});
