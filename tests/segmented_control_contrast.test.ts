import { describe, it, expect } from 'vitest';
import fs from 'fs';
import path from 'path';

describe('T1.7: SegmentedControl Graphics Preset Label Contrast & Active Pill', () => {
  const segControlPath = path.resolve(__dirname, '../src/ui/primitives/SegmentedControl.tsx');
  const segContent = fs.readFileSync(segControlPath, 'utf-8');

  it('Inactive options use var(--label) with fontWeight 600', () => {
    // Both active and inactive buttons have fontWeight 600 for high legibility
    expect(segContent).toMatch(/fontWeight:\s*isSelected\s*\?\s*(600|700)\s*:\s*600/);
    expect(segContent).not.toContain('fontWeight: isSelected ? 600 : 500');

    // Inactive button text uses var(--label), active uses on-accent high contrast
    expect(segContent).toMatch(/color:\s*isSelected\s*\?\s*('var\(--on-accent,\s*#072D59\)'|'#FFFFFF')\s*:\s*'var\(--label\)'/);
  });

  it('Active pill uses var(--accent) background with pure white text and accent shadow', () => {
    // Active pill background is var(--accent)
    expect(segContent).toMatch(/backgroundColor:\s*('var\(--accent\)'|'var\(--accent,\s*#FD6E8E\)')/);

    // Active pill shadow uses Crimson Pink accent glow token
    expect(segContent).toMatch(/boxShadow:\s*('var\(--shadow-accent\)'|'var\(--shadow-accent,\s*0 4px 14px rgba\(253, 110, 142, 0\.40\)\)')/);

    // Active icon uses on-accent
    expect(segContent).toMatch(/color:\s*isSelected\s*\?\s*('var\(--on-accent,\s*#072D59\)'|'#FFFFFF')\s*:\s*'inherit'/);
  });

  it('SettingsModal defines graphics preset options (Rendah, Sedang, Tinggi, Ultra)', () => {
    const settingsPath = path.resolve(__dirname, '../src/ui/components/SettingsModal.tsx');
    const settingsContent = fs.readFileSync(settingsPath, 'utf-8');

    expect(settingsContent).toContain("label: 'Rendah'");
    expect(settingsContent).toContain("label: 'Sedang'");
    expect(settingsContent).toContain("label: 'Tinggi'");
    expect(settingsContent).toContain("label: 'Ultra");
  });
});
