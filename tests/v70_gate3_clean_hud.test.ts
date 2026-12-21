import { describe, it, expect } from 'vitest';
import * as fs from 'fs';
import * as path from 'path';
import { useUIStore } from '../src/ui/state/useUIStore';
import {
  TERRAFORM_BRUSH_MODES,
  GEOGRAPHIC_PRESET_BUTTONS,
  ATMOSPHERE_PRESET_BUTTONS,
  MAP_EXPANSION_SIZES,
} from '../src/ui/components/TerraformSubToolbar';

describe('Arscity v7.0 Gate 3 — Clean Play HUD & Progressive Disclosure', () => {
  it('defaults useUIStore to Clean Play Mode (isStudioMode=false, showFps=false, showLODOverlay=false)', () => {
    const s = useUIStore.getState();
    expect(s.isStudioMode).toBe(false);
    expect(s.showFps).toBe(false);
    expect(s.showLODOverlay).toBe(false);

    s.toggleStudioMode();
    expect(useUIStore.getState().isStudioMode).toBe(true);
    s.setStudioMode(false);
    expect(useUIStore.getState().isStudioMode).toBe(false);
  });

  it('gates TopHeader Pot. X/Z behind isStudioMode while keeping responsive & contrast rules', () => {
    const src = fs.readFileSync(path.resolve(__dirname, '../src/ui/components/TopHeader.tsx'), 'utf-8');
    expect(src).toContain("(isStudioMode || sectionCutMode !== 'none') && (cameraMode === 'orbit' || cameraMode === '2d')");
    expect(src).toContain('aria-label="Mode Studio"');
    expect(src).toContain('Tampilkan FPS');
    expect(src).toContain('Overlay Telemetri LOD');
    expect(src).toContain("position: 'fixed'");
    expect(src).toContain("zIndex: 50");
    expect(src).not.toContain('!important');
  });

  it('streamlines SideUtilityDock by grouping 4 studio tools inside Popover Alat Studio with vertical centering', () => {
    const src = fs.readFileSync(path.resolve(__dirname, '../src/ui/components/SideUtilityDock.tsx'), 'utf-8');
    expect(src).toContain("top: '50%'");
    expect(src).toContain("transform: 'translateY(-50%)'");
    expect(src).toContain('Popover Alat Studio');
    expect(src).toContain('Studio & Simulasi');
    expect(src).toContain('Studio CAD');
    expect(src).toContain('Ekspor CAD/3D');
    expect(src).toContain('Lapisan Kavling');
  });

  it('turns TerraformSubToolbar into 4 compact tabs while preserving all 4 exported constants', () => {
    const src = fs.readFileSync(path.resolve(__dirname, '../src/ui/components/TerraformSubToolbar.tsx'), 'utf-8');
    expect(src).toContain('role="tablist"');
    expect(src).toContain("id: 'pahat'");
    expect(src).toContain("id: 'geografi'");
    expect(src).toContain("id: 'suasana'");
    expect(src).toContain("id: 'peta'");
    expect(TERRAFORM_BRUSH_MODES.length).toBe(9);
    expect(GEOGRAPHIC_PRESET_BUTTONS.length).toBe(6);
    expect(ATMOSPHERE_PRESET_BUTTONS.length).toBe(6);
    expect(MAP_EXPANSION_SIZES).toEqual([400, 600, 800, 1000, 1200]);
  });

  it('adds 1-click dismiss X button to InspectorPanel compact capsule', () => {
    const src = fs.readFileSync(path.resolve(__dirname, '../src/ui/components/InspectorPanel.tsx'), 'utf-8');
    expect(src).toContain('aria-label="Tutup Inspektor Objek"');
  });
});
