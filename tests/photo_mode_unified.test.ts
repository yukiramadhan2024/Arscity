import { describe, it, expect } from 'vitest';
import * as fs from 'fs';
import * as path from 'path';
import { DSLR_LENS_MAP, DslrLensType } from '../src/core/engine/CinematicDroneController';

describe('T1.8: Mode Foto Arsitektur Unifikasi Bar & 35mm Lens', () => {
  it('supports all 4 DSLR lenses including 35mm in DSLR_LENS_MAP', () => {
    const expectedLenses: DslrLensType[] = ['24mm', '35mm', '50mm', '85mm'];
    expectedLenses.forEach((lens) => {
      expect(DSLR_LENS_MAP[lens]).toBeDefined();
      expect(DSLR_LENS_MAP[lens].fov).toBeGreaterThan(0);
      expect(typeof DSLR_LENS_MAP[lens].name).toBe('string');
      expect(typeof DSLR_LENS_MAP[lens].desc).toBe('string');
    });

    expect(DSLR_LENS_MAP['35mm'].fov).toBe(63);
    expect(DSLR_LENS_MAP['35mm'].name).toContain('35mm');
  });

  it('verifies FirstPersonHUD defers Photo Mode viewfinder to unified PhotoModeOverlay without duplicates', () => {
    const fpHudPath = path.resolve(__dirname, '../src/ui/components/FirstPersonHUD.tsx');
    const content = fs.readFileSync(fpHudPath, 'utf-8');

    // Ensure FirstPersonHUD returns null when not in first person, drone, or recording video
    expect(content).toContain('if (!isFirstPerson && !isDrone && !isRecordingVideo) {');
    // Ensure FirstPersonHUD no longer renders a duplicate photo viewfinder bar
    expect(content).not.toContain('<span>Ambil Foto PNG</span>');
  });

  it('verifies PhotoModeOverlay unifies Orbit, Drone, and First-Person with 24/35/50/85mm lenses and 4K PNG capture', () => {
    const photoOverlayPath = path.resolve(__dirname, '../src/ui/components/PhotoModeOverlay.tsx');
    const content = fs.readFileSync(photoOverlayPath, 'utf-8');

    expect(content).toContain("if (!isPhotoMode) return null;");
    expect(content).toContain("'24mm', '35mm', '50mm', '85mm'");
    expect(content).toContain('<span>Potret Resolusi Tinggi (4K PNG)</span>');
  });
});
