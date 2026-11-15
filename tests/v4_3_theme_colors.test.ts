import { describe, it, expect } from 'vitest';
import { ARSCITY_THEME_PALETTE, getContrastRatio, meetsWcagAA } from '../src/ui/constants/themeTokens';
import fs from 'fs';
import path from 'path';

describe('Arscity Mandatory 8-Color Theme System (COLORS Specification Card)', () => {
  it('1. Exposes all 8 mandatory swatch colors with exact HEX values', () => {
    expect(ARSCITY_THEME_PALETTE.sealBlue).toBe('#D3EFFA');
    expect(ARSCITY_THEME_PALETTE.navyBlue).toBe('#0A2E5B');
    expect(ARSCITY_THEME_PALETTE.crimsonPink).toBe('#FC8296');
    expect(ARSCITY_THEME_PALETTE.muted).toBe('#EFF7FF');
    expect(ARSCITY_THEME_PALETTE.destructive).toBe('#133F6E');
    expect(ARSCITY_THEME_PALETTE.border).toBe('#071A38');
    expect(ARSCITY_THEME_PALETTE.card).toBe('#EFF8FD');
    expect(ARSCITY_THEME_PALETTE.background).toBe('#FEFEFE');
  });

  it('2. Navy Blue text on Background passes WCAG AAA (>= 7.0:1)', () => {
    const ratio = getContrastRatio(ARSCITY_THEME_PALETTE.navyBlue, ARSCITY_THEME_PALETTE.background);
    expect(ratio).toBeGreaterThanOrEqual(7.0);
    expect(meetsWcagAA(ARSCITY_THEME_PALETTE.navyBlue, ARSCITY_THEME_PALETTE.background)).toBe(true);
  });

  it('3. Navy Blue text on Card passes WCAG AAA (>= 7.0:1)', () => {
    const ratio = getContrastRatio(ARSCITY_THEME_PALETTE.navyBlue, ARSCITY_THEME_PALETTE.card);
    expect(ratio).toBeGreaterThanOrEqual(7.0);
    expect(meetsWcagAA(ARSCITY_THEME_PALETTE.navyBlue, ARSCITY_THEME_PALETTE.card)).toBe(true);
  });

  it('4. Destructive color (#133F6E) text or button passes high contrast requirements', () => {
    // Destructive on white background
    const ratioOnWhite = getContrastRatio(ARSCITY_THEME_PALETTE.destructive, '#FFFFFF');
    expect(ratioOnWhite).toBeGreaterThanOrEqual(7.0);

    // White text on Destructive button
    const ratioWhiteOnDestructive = getContrastRatio('#FFFFFF', ARSCITY_THEME_PALETTE.destructive);
    expect(ratioWhiteOnDestructive).toBeGreaterThanOrEqual(7.0);
  });

  it('5. index.css defines all 8 core swatches in :root', () => {
    const cssPath = path.resolve(__dirname, '../src/app/index.css');
    const cssContent = fs.readFileSync(cssPath, 'utf-8');

    expect(cssContent).toContain('--seal-blue: #D3EFFA');
    expect(cssContent).toContain('--navy-blue: #0A2E5B');
    expect(cssContent).toContain('--crimson-pink: #FC8296');
    expect(cssContent).toContain('--muted: #EFF7FF');
    expect(cssContent).toContain('--destructive: #133F6E');
    expect(cssContent).toContain('--border-color: #071A38');
    expect(cssContent).toContain('--card-bg: #EFF8FD');
    expect(cssContent).toContain('--background-bg: #FEFEFE');
  });

  it('6. .ios-btn-destructive uses #133F6E theme token', () => {
    const cssPath = path.resolve(__dirname, '../src/app/index.css');
    const cssContent = fs.readFileSync(cssPath, 'utf-8');

    expect(cssContent).toMatch(/\.ios-btn-destructive\s*\{[^}]*#133F6E/);
  });

  it('7. ArscityLogo defines crisp geometric emblem with #072D59, #DBF2FC, and #FD6E8E', () => {
    const logoPath = path.resolve(__dirname, '../src/ui/components/ArscityLogo.tsx');
    const content = fs.readFileSync(logoPath, 'utf-8');

    expect(content).toContain('#072D59');
    expect(content).toContain('#DBF2FC');
    expect(content).toContain('#FD6E8E');
    expect(content).toContain('ARSCITY');
  });

  it('8. LoginPage renders clean Architectural Launchpad with vector artwork and zero AI indicators', () => {
    const loginPath = path.resolve(__dirname, '../src/ui/components/LoginPage.tsx');
    const content = fs.readFileSync(loginPath, 'utf-8');

    expect(content).toContain('Rancang Kota Impian');
    expect(content).toContain("di <span style={{ color: '#FD6E8E' }}>ARSCITY</span>");
    expect(content).toContain('Buat Kota Baru');
    expect(content).toContain('Lanjutkan Pembangunan');
    expect(content).toContain('Buka Peta Tersimpan');
    expect(content).toContain('Studio CAD Mandiri');
    expect(content).toContain('Impor Peta');
    expect(content).toContain('ArchitecturalVectorDiorama');
    expect(content).not.toContain('Tugu Pal Putih Yogyakarta');
    expect(content).not.toContain('LRT Koridor Tropis');
    expect(content).not.toContain('LIVE 3D VIEWPORT');
    expect(content).not.toContain('STUDIO RELEASE');
    expect(content).not.toContain('Penyimpanan lokal di perangkat Anda');
    expect(content).not.toContain('4px 5px 0px #072D59');
    expect(content).not.toContain('3px 4px 0px #072D59');
    expect(content).toContain("boxShadow: '2px 2px 0px #072D59'");
    expect(content).not.toContain('0 16px 36px rgba(7, 45, 89, 0.12)');
    expect(content).toContain("width: '100vw'");
    expect(content).toContain("height: '100vh'");
    expect(content).toContain('rgba(10, 46, 91, 0.10)');
    expect(content).toContain('BM-01');
  });

    it('9. ArchitecturalVectorDiorama renders full-bleed civil & architectural CAD sheet with mandatory pastel palette', () => {
      const dioramaPath = path.resolve(__dirname, '../src/ui/components/ArchitecturalVectorDiorama.tsx');
      const content = fs.readFileSync(dioramaPath, 'utf-8');

      expect(content).toContain('rgba(211, 239, 250, 0.35)');
      expect(content).toContain('viewBox="0 0 800 680"');
      expect(content).toContain('preserveAspectRatio="xMidYMid slice"');
      expect(content).toContain('rgba(10, 46, 91,');
      expect(content).toContain('#FC8296');
      expect(content).toContain('WARREN TRUSS');
      expect(content).toContain('ALINYEMEN S-C-S');
      expect(content).toContain('BUSUR SURYA');
      expect(content).toContain('EL. +10.80');
      expect(content).toContain('PONDASI TELAPAK');
      expect(content).toContain('PERKERASAN JALAN');
      expect(content).toContain('PROYEK ARSCITY URBAN &amp; CIVIL ENGINE');
      expect(content).not.toContain('#10B981');
      expect(content).not.toContain('#059669');
      expect(content).not.toContain('#1E293B');
      expect(content).not.toContain('#0EA5E9');
      expect(content).not.toContain('riverGrad');
      expect(content).not.toContain('towerGlassGrad');
    });
  });

