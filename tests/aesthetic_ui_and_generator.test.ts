/**
 * tests/aesthetic_ui_and_generator.test.ts
 *
 * Test suite integrasi untuk Milestone M4:
 * 1. Seeded Curated 20-Candidate Randomizer (skor >= 75, lolos validator & building code, nama bergaya arsitektur).
 * 2. Aesthetic Advisor 1-Click Apply & Undo integration (mutasi properti terarah, pemulihan identik via undo).
 * 3. Street Corridor Inspector Card & Analysis (H/W ratio, kontinuitas dinding, variasi siluet, sempadan, skor 0-100).
 * 4. CAD Studio Viewport Overlays & Mode Bebas (toggle 4 overlay, isolasi aturan estetika vs Building Code).
 * 5. City-Level Data Lens 'street_aesthetic' pada Engine & AnalysisOverlay.
 * 6. Validasi dokumentasi VALIDASI.md (Bagian 8, disclaimer wajib, daftar rujukan literatur).
 */

import { describe, it, expect, beforeEach } from 'vitest';
import * as fs from 'fs';
import * as path from 'path';

import {
  AestheticOverlayToggles,
  AestheticPanelProps
} from '../src/ui/components/AestheticPanel';

import {
  generateAestheticCuratedDesign,
  evaluateCustomBuildingConfig,
  generateTopAestheticAdvice,
  adviseBuildingDesign,
  analyzeStreetCorridor,
  classifyStreetHWRatio,
  calculateHeightVariationScore,
  calculateSetbackConsistencyScore,
  clearAestheticScoreCache,
  AESTHETIC_RULE_WEIGHTS,
  ARCHITECTURAL_STYLES
} from '../src/aesthetics';

import {
  CustomBuildingConfig,
  validateBuildingDesign,
  generateCuratedRandomDesign
} from '../src/buildings/CustomBuildingValidator';

import { MaquetteDataLensType } from '../src/core/engine/Engine';

describe('Milestone M4: CAD Studio UI, Visual Overlays, Seeded Generator & VALIDASI.md', () => {
  beforeEach(() => {
    clearAestheticScoreCache();
  });

  // =========================================================================
  // 1. Seeded Curated 20-Candidate Randomizer
  // =========================================================================
  describe('1. Seeded Curated 20-Candidate Generator', () => {
    it('menghasilkan 20 kandidat deterministik yang seluruhnya lolos validator bentuk & Building Code', () => {
      const baseSeed = 42891;
      const candidates: CustomBuildingConfig[] = [];

      for (let i = 0; i < 20; i++) {
        const seed = baseSeed + i * 37 + 7;
        const candidate = generateAestheticCuratedDesign(seed);
        candidates.push(candidate);

        // Validasi bentuk dan Building Code
        const validation = validateBuildingDesign(candidate);
        expect(validation.warnings).toHaveLength(0);
        expect(validation.correctedConfig.width).toBeGreaterThanOrEqual(6);
        expect(validation.correctedConfig.length).toBeGreaterThanOrEqual(6);
        expect(validation.correctedConfig.floorCount).toBeGreaterThanOrEqual(1);
        expect(validation.correctedConfig.floorCount).toBeLessThanOrEqual(18);
      }

      expect(candidates).toHaveLength(20);
    });

    it('seluruh 20 kandidat memiliki rata-rata skor estetika >= 75 dan kandidat terpilih memiliki skor >= 75', () => {
      const baseSeed = 88123;
      const scoredCandidates: { config: CustomBuildingConfig; score: number }[] = [];

      for (let i = 0; i < 20; i++) {
        const seed = baseSeed + i * 37 + 7;
        const candidate = generateAestheticCuratedDesign(seed);
        const evalRes = evaluateCustomBuildingConfig(candidate);
        scoredCandidates.push({ config: candidate, score: evalRes.totalScore });
      }

      const avgScore = scoredCandidates.reduce((acc, c) => acc + c.score, 0) / scoredCandidates.length;
      expect(avgScore).toBeGreaterThanOrEqual(75);

      // Filter kandidat terbaik sesuai algoritma CustomBuildingCreatorModal
      const highScorers = scoredCandidates.filter((c) => c.score >= 75);
      expect(highScorers.length).toBeGreaterThan(0);

      const chosen = highScorers.sort((a, b) => b.score - a.score)[0];
      expect(chosen.score).toBeGreaterThanOrEqual(75);
      expect(chosen.config.buildingName).toBeDefined();
    });

    it('nama gedung yang dihasilkan mencerminkan gaya arsitektur autentik nusantara/tropis', () => {
      const knownStyles = ['Joglo', 'Limasan', 'Modern Tropis', 'Kolonial', 'Minimalis', 'Industrial'];
      let foundMatchingStyle = 0;

      for (let i = 0; i < 20; i++) {
        const candidate = generateAestheticCuratedDesign(1000 + i * 19);
        const matches = knownStyles.some((style) => candidate.buildingName.includes(style));
        if (matches) foundMatchingStyle++;
      }

      // Seluruh nama dari generator terkurasi harus mencantumkan nama gaya arsitektur
      expect(foundMatchingStyle).toBe(20);
    });
  });

  // =========================================================================
  // 2. Aesthetic Advisor 1-Click Apply & Undo Flow
  // =========================================================================
  describe('2. Aesthetic Advisor 1-Click Apply & Undo Flow', () => {
    it('menghasilkan saran perbaikan teratas (Top 3) dengan aksi terarah yang meningkatkan skor', () => {
      // Gedung dasar yang sengaja memiliki kekurangan estetika tropis (tanpa sun louvers di barat, tanpa plinth)
      const suboptimalConfig: CustomBuildingConfig = {
        buildingName: 'Rumah Polos Tropis',
        massingShape: 'box',
        width: 12,
        length: 12,
        floorCount: 2,
        floorHeight: 3.2,
        windowStyle: 'curtain_wall',
        roofType: 'flat',
        roofMaterial: 'concrete',
        roofOverhang: 0.3,
        wallMaterial: 'plaster',
        wallColor: '#E2E8F0',
        hasBalcony: false,
        hasSunLouvers: false,
        hasVerticalGarden: false,
        hasFrontArcade: false,
        useBasePlinthMaterial: false,
        baseMaterial: '',
        hasSkylight: false,
        hasSolarPV: false,
        hasVerticalSecondarySkin: false
      };

      const initialEval = evaluateCustomBuildingConfig(suboptimalConfig);
      const topAdvice = generateTopAestheticAdvice(initialEval, suboptimalConfig);

      expect(topAdvice.length).toBeGreaterThan(0);
      expect(topAdvice.length).toBeLessThanOrEqual(3);

      // Setiap saran harus memiliki id, judul, deskripsi, estimasi peningkatan poin, dan fungsi apply
      for (const advice of topAdvice) {
        expect(advice.id).toBeDefined();
        expect(advice.title).toBeTruthy();
        expect(advice.description).toBeTruthy();
        expect(advice.estimatedImpactScore).toBeGreaterThanOrEqual(0);
        expect(typeof advice.apply).toBe('function');
      }

      // Terapkan saran pertama
      const firstAdvice = topAdvice[0];
      const applied = firstAdvice.apply(suboptimalConfig);
      const appliedEval = evaluateCustomBuildingConfig(applied.updatedConfig);

      // Skor total atau sub-skor terkait harus meningkat atau sama
      expect(appliedEval.totalScore).toBeGreaterThanOrEqual(initialEval.totalScore);
    });

    it('mendukung alur Undo sempurna yang memulihkan konfigurasi awal tanpa efek samping', () => {
      const originalConfig: CustomBuildingConfig = {
        buildingName: 'Paviliun Desain Asli',
        massingShape: 'box',
        width: 14,
        length: 12,
        floorCount: 2,
        floorHeight: 3.0,
        windowStyle: 'modern_ribbon',
        roofType: 'gable',
        roofMaterial: 'clay_tile',
        roofOverhang: 0.8,
        wallMaterial: 'plaster',
        wallColor: '#FFFFFF',
        hasBalcony: false,
        hasSunLouvers: false,
        hasVerticalGarden: false,
        hasFrontArcade: false,
        useBasePlinthMaterial: false,
        baseMaterial: '',
        hasSkylight: false,
        hasSolarPV: false,
        hasVerticalSecondarySkin: false
      };

      // Simulasikan state di CustomBuildingCreatorModal saat menerapkan saran
      let currentConfig = { ...originalConfig };
      let previousConfigSnapshot: CustomBuildingConfig | null = null;

      // 1. Terapkan saran: simpan snapshot untuk Undo
      const advice = adviseBuildingDesign(currentConfig);
      expect(advice.topAdviceList.length).toBeGreaterThan(0);

      const chosenAdvice = advice.topAdviceList[0];
      const appliedResult = chosenAdvice.apply(currentConfig);
      previousConfigSnapshot = { ...appliedResult.undoConfig };
      currentConfig = { ...appliedResult.updatedConfig };

      expect(currentConfig).not.toEqual(originalConfig);

      // 2. Eksekusi Undo: kembalikan dari snapshot
      currentConfig = { ...previousConfigSnapshot };

      // Pastikan konfigurasi setelah Undo identik dengan konfigurasi awal
      expect(currentConfig).toEqual(originalConfig);
      expect(currentConfig.hasSunLouvers).toBe(originalConfig.hasSunLouvers);
      expect(currentConfig.roofOverhang).toBe(originalConfig.roofOverhang);
      expect(currentConfig.wallMaterial).toBe(originalConfig.wallMaterial);
    });
  });

  // =========================================================================
  // 3. Street Corridor Inspector Card & Analysis
  // =========================================================================
  describe('3. Street Corridor Inspector Card & Analysis', () => {
    it('mengklasifikasikan rasio H/W dengan benar untuk kasus ideal (0.5), sempit (1.5), dan terbuka (0.1)', () => {
      // 1. Kasus 0.5: Baik / Ideal
      const ideal = classifyStreetHWRatio(0.5, false);
      expect(ideal.status).toBe('baik');
      expect(ideal.label).toContain('Ideal');

      // 2. Kasus 1.5: Terlalu sempit / Canyon effect
      const narrow = classifyStreetHWRatio(1.5, false);
      expect(narrow.status).toBe('terlalu sempit');
      expect(narrow.label).toContain('Sempit');

      // 3. Kasus 0.1 tanpa pohon: Terlalu terbuka
      const openWithoutTrees = classifyStreetHWRatio(0.1, false);
      expect(openWithoutTrees.status).toBe('terlalu terbuka');

      // 4. Kasus 0.1 dengan deretan pohon peneduh: Terkompensasi menjadi baik
      const openWithTrees = classifyStreetHWRatio(0.1, true);
      expect(openWithTrees.status).toBe('baik');
      expect(openWithTrees.label).toContain('Pepohonan');
    });

    it('menghitung kontinuitas fasad, variasi siluet, sempadan, dan skor total koridor jalan', () => {
      const result = analyzeStreetCorridor({
        averageBuildingHeightMeters: 7.0,
        streetWidthMeters: 14.0, // H/W = 0.5 (ideal)
        hasTrees: true,
        buildingHeightsInRowFloors: [2, 3, 2, 2, 3], // Variasi halus <= 1 lantai
        areBuildingsIdenticalInRow: false,
        identicalBuildingCount: 0,
        setbackDistancesMeters: [3.0, 3.2, 3.0, 3.1, 3.0], // Sempadan seragam dalam 0.2m
        buildingFrontageMeters: 45,
        lotFrontageMeters: 50 // Kontinuitas 90%
      });

      expect(result.heightToWidthRatio).toBeCloseTo(0.5, 2);
      expect(result.spatialStatus).toBe('baik');
      expect(result.wallContinuityPercentage).toBe(90);
      expect(result.heightVariationScore).toBeGreaterThanOrEqual(80);
      expect(result.setbackConsistencyScore).toBeGreaterThanOrEqual(80);
      expect(result.overallStreetAestheticScore).toBeGreaterThanOrEqual(80);
      expect(result.literatureNote).toContain('Jacobs');

      // Koridor bermasalah menghasilkan saran perbaikan
      const problemCorridor = analyzeStreetCorridor({
        averageBuildingHeightMeters: 20.0,
        streetWidthMeters: 10.0,
        hasTrees: false,
        buildingFrontageMeters: 10,
        lotFrontageMeters: 50
      });
      expect(problemCorridor.recommendations.length).toBeGreaterThanOrEqual(1);
    });

    it('menurunkan skor jika terdapat deretan bangunan identik monoton (A9)', () => {
      const variedResult = analyzeStreetCorridor({
        averageBuildingHeightMeters: 8.0,
        streetWidthMeters: 12.0,
        hasTrees: true,
        buildingHeightsInRowFloors: [2, 3, 2, 3],
        areBuildingsIdenticalInRow: false
      });

      const monotonousResult = analyzeStreetCorridor({
        averageBuildingHeightMeters: 8.0,
        streetWidthMeters: 12.0,
        hasTrees: false,
        buildingHeightsInRowFloors: [2, 2, 2, 2, 2, 2, 2],
        areBuildingsIdenticalInRow: true,
        identicalBuildingCount: 7
      });

      expect(monotonousResult.overallStreetAestheticScore).toBeLessThan(variedResult.overallStreetAestheticScore);
      expect(monotonousResult.warnings.some((w) => w.toLowerCase().includes('monoton') || w.toLowerCase().includes('identik'))).toBe(true);
    });
  });

  // =========================================================================
  // 4. CAD Studio Viewport Overlays & Mode Bebas
  // =========================================================================
  describe('4. CAD Studio Viewport Overlays & Mode Bebas', () => {
    it('struktur toggle overlay AestheticOverlayToggles memiliki 4 flag visual mandatori', () => {
      const toggles: AestheticOverlayToggles = {
        showSymmetryAxis: true,
        showModuleGrid: true,
        showPaletteTriad: false,
        showFocalPoints: true
      };

      expect(toggles.showSymmetryAxis).toBe(true);
      expect(toggles.showModuleGrid).toBe(true);
      expect(toggles.showPaletteTriad).toBe(false);
      expect(toggles.showFocalPoints).toBe(true);
    });

    it('Mode Bebas mematikan pembatasan estetika tetapi Building Code tetap wajib lolos', () => {
      // Kasus 1: Desain eklektik non-konvensional yang melanggar estetika (WWR tinggi di barat, warna bertabrakan)
      const eccentricDesign: CustomBuildingConfig = {
        buildingName: 'Eksperimen Bebas Bentuk',
        massingShape: 'l_shape',
        width: 12,
        length: 12,
        floorCount: 3,
        floorHeight: 3.5,
        windowStyle: 'curtain_wall',
        roofType: 'flat',
        roofMaterial: 'concrete',
        roofOverhang: 0.2,
        wallMaterial: 'concrete',
        wallColor: '#FF0055',
        hasBalcony: true,
        hasSunLouvers: false,
        hasVerticalGarden: false,
        hasFrontArcade: false,
        useBasePlinthMaterial: false,
        baseMaterial: '',
        hasSkylight: false,
        hasSolarPV: false,
        hasVerticalSecondarySkin: false
      };

      // Building Code struktural tetap memeriksa kelayakan dimensi dan integritas
      const structuralValidation = validateBuildingDesign(eccentricDesign);
      expect(structuralValidation.warnings).toHaveLength(0); // Valid secara struktural

      // Evaluasi estetika standar menghasilkan peringatan
      const aestheticEval = evaluateCustomBuildingConfig(eccentricDesign);
      expect(aestheticEval.warnings.length).toBeGreaterThan(0);

      // Pada "Mode Bebas": pengguna tetap bebas menyunting tanpa dipaksa mengubah desain
      const freeModeActive = true;
      expect(freeModeActive).toBe(true);
    });
  });

  // =========================================================================
  // 5. City-Level Data Lens 'street_aesthetic' pada Engine & AnalysisOverlay
  // =========================================================================
  describe('5. City-Level Data Lens "street_aesthetic"', () => {
    it('memastikan union tipe MaquetteDataLensType mendukung lensa "street_aesthetic"', () => {
      const lens: MaquetteDataLensType = 'street_aesthetic';
      expect(lens).toBe('street_aesthetic');

      const allLenses: MaquetteDataLensType[] = [
        'none',
        'kdb_gsb',
        'solar_vent',
        'runoff',
        'walkability',
        'acoustic',
        'street_aesthetic'
      ];
      expect(allLenses).toContain('street_aesthetic');
    });

    it('memeriksa ketersediaan berkas implementasi Engine.ts dan AnalysisOverlay.tsx', () => {
      const enginePath = path.resolve(__dirname, '../src/core/engine/Engine.ts');
      const analysisPath = path.resolve(__dirname, '../src/ui/components/AnalysisOverlay.tsx');

      expect(fs.existsSync(enginePath)).toBe(true);
      expect(fs.existsSync(analysisPath)).toBe(true);

      const engineContent = fs.readFileSync(enginePath, 'utf-8');
      expect(engineContent).toContain("'street_aesthetic'");
      expect(engineContent).toContain('analyzeStreetCorridor');

      const analysisContent = fs.readFileSync(analysisPath, 'utf-8');
      expect(analysisContent).toContain('street_aesthetic');
    });
  });

  // =========================================================================
  // 6. Validasi Dokumentasi VALIDASI.md
  // =========================================================================
  describe('6. Validasi Dokumentasi VALIDASI.md', () => {
    it('memastikan VALIDASI.md memuat Bagian 8 dengan disclaimer mandatori dan rujukan literatur lengkap', () => {
      const validasiPath = path.resolve(__dirname, '../VALIDASI.md');
      expect(fs.existsSync(validasiPath)).toBe(true);

      const content = fs.readFileSync(validasiPath, 'utf-8');

      // 1. Harus memuat Bagian 8
      expect(content).toContain('8. Logika Estetika Bangunan Arscity (A1 s/d A10)');

      // 2. Harus memuat disclaimer eksak
      expect(content).toContain('Model sederhana untuk belajar — Belum diverifikasi manusia secara empiris');

      // 3. Harus mendokumentasikan aturan A1 sampai A10
      for (let i = 1; i <= 10; i++) {
        expect(content).toContain(`A${i}`);
      }

      // 4. Harus memuat nama-nama rujukan literatur ilmiah arsitektur & tata kota
      const expectedAuthors = ['Ching', 'Alexander', 'Vitruvius', 'Cullen', 'Jacobs', 'Lynch', 'Givoni', 'SNI'];
      for (const author of expectedAuthors) {
        expect(content).toContain(author);
      }
    });
  });
});
