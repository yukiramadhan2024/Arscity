/**
 * tests/aesthetic_logic_engine.test.ts
 *
 * Test suite lengkap untuk Core Aesthetic Logic Engine Arscity.
 * Menguji 8 skenario penerimaan mandatori:
 * 1. Fasad simetris 5 bay dengan pintu masuk berkanopi mendapat skor total >= 85.
 * 2. Jendela tersebar acak dengan 5 ukuran berbeda mendapat skor ritme dan kompleksitas < 60.
 * 3. Lima warna aksen besar (> 25%) membuat skor palet < 50.
 * 4. WWR 60% di sisi barat tanpa peneduh memicu peringatan tropis (skor A7 rendah < 50).
 * 5. Rasio H/W jalan untuk kasus 0.5 (baik), 1.5 (terlalu sempit), dan 0.1 tanpa pohon (terlalu terbuka) menghasilkan status yang benar.
 * 6. Deretan 10 bangunan identik menurunkan skor variasi jalan.
 * 7. 200 desain acak berbenih dari generator memiliki rata-rata skor >= 75, tidak ada yang < 60, dan seluruhnya lolos validator bentuk serta Building Code.
 * 8. Waktu hitung skor satu bangunan <= 5 ms dan kalkulasi tidak menggunakan angka rasio emas (1.618).
 */

import { describe, it, expect, beforeEach } from 'vitest';
import * as fs from 'fs';
import * as path from 'path';

import {
  AESTHETIC_RULE_WEIGHTS,
  validateRuleWeights,
  extractBuildingAestheticFeatures,
  evaluateBuildingAesthetics,
  evaluateCustomBuildingConfig,
  clearAestheticScoreCache,
  classifyStreetHWRatio,
  analyzeStreetCorridor,
  calculateHeightVariationScore,
  generateAestheticCuratedDesign,
  adviseBuildingDesign,
  BuildingAestheticFeatures
} from '../src/aesthetics';

import {
  CustomBuildingConfig,
  validateBuildingDesign
} from '../src/buildings/CustomBuildingValidator';

describe('Aesthetic Logic Engine (Arscity M3)', () => {
  beforeEach(() => {
    clearAestheticScoreCache();
  });

  describe('Aturan Dasar & Bobot (A1 s/d A10)', () => {
    it('memastikan seluruh 10 bobot aturan berjumlah tepat 100', () => {
      expect(validateRuleWeights()).toBe(true);
      const totalWeight = Object.values(AESTHETIC_RULE_WEIGHTS).reduce((a, b) => a + b, 0);
      expect(totalWeight).toBe(100);
      expect(AESTHETIC_RULE_WEIGHTS.A7).toBe(22); // Adaptasi iklim tropis bobot tertinggi
    });
  });

  describe('Skenario 1: Fasad Simetris 5 Bay dengan Pintu Masuk Berkanopi', () => {
    it('fasad simetris 5 bay dengan pintu masuk berkanopi mendapat skor total >= 85', () => {
      const config: CustomBuildingConfig = {
        buildingName: 'Rumah Simetris 5 Bay Tropis',
        massingShape: 'box',
        width: 15, // 5 bay x 3.0m
        length: 15,
        floorCount: 2,
        floorHeight: 3.2,
        windowStyle: 'modern_ribbon',
        roofType: 'limasan',
        roofMaterial: 'clay_tile',
        roofOverhang: 1.2,
        wallMaterial: 'plaster',
        wallColor: '#F8FAFC',
        hasBalcony: true,
        hasSunLouvers: true,
        hasVerticalGarden: false,
        hasFrontArcade: false,
        useBasePlinthMaterial: true,
        baseMaterial: 'andesite',
        hasSkylight: false,
        hasSolarPV: true,
        hasVerticalSecondarySkin: true
      };

      const result = evaluateCustomBuildingConfig(config);

      // Verifikasi Skenario 1
      expect(result.totalScore).toBeGreaterThanOrEqual(85);
      expect(result.starRating).toBe(3);
      expect(result.ratingTier).toBe('Sangat baik');

      // Verifikasi sub-skor pendukung
      expect(result.subScores.A1.score).toBeGreaterThanOrEqual(90); // Keseimbangan visual simetris
      expect(result.subScores.A2.score).toBeGreaterThanOrEqual(85); // Ritme modular 5 bay
      expect(result.subScores.A3.score).toBeGreaterThanOrEqual(85); // Titik fokus pintu masuk berkanopi
      expect(result.subScores.A4.score).toBeGreaterThanOrEqual(85); // Proporsi modular 3m
      expect(result.subScores.A7.score).toBeGreaterThanOrEqual(85); // Peneduh tropis & teritisan
    });
  });

  describe('Skenario 2: Jendela Tersebar Acak dengan 5 Ukuran Berbeda', () => {
    it('jendela tersebar acak dengan 5 ukuran berbeda mendapat skor ritme dan kompleksitas < 60', () => {
      const baseConfig: CustomBuildingConfig = {
        buildingName: 'Fasad Jendela Acak',
        massingShape: 'box',
        width: 12,
        length: 12,
        floorCount: 2,
        floorHeight: 3.2,
        windowStyle: 'modern_ribbon',
        roofType: 'flat',
        roofMaterial: 'concrete_slab',
        roofOverhang: 0.8,
        wallMaterial: 'concrete',
        wallColor: '#E2E8F0',
        hasBalcony: false,
        hasSunLouvers: false,
        hasVerticalGarden: false,
        hasFrontArcade: false,
        useBasePlinthMaterial: false,
        baseMaterial: 'concrete',
        hasSkylight: false,
        hasSolarPV: false
      };

      const features: BuildingAestheticFeatures = extractBuildingAestheticFeatures(baseConfig);

      // Konfigurasikan kondisi Skenario 2 secara presisi
      features.sides.S.isRandomScattered = true;
      features.sides.S.windowSizeClasses = [
        { width: 0.6, height: 0.8, count: 2, area: 0.96 },
        { width: 1.0, height: 1.2, count: 3, area: 3.6 },
        { width: 1.4, height: 1.8, count: 2, area: 5.04 },
        { width: 0.8, height: 2.2, count: 1, area: 1.76 },
        { width: 2.0, height: 1.0, count: 2, area: 4.0 }
      ]; // 5 ukuran berbeda
      features.sides.S.bayWidthCV = 0.28; // Irama bentang acak tak seragam

      const result = evaluateBuildingAesthetics(features);

      // Verifikasi Skenario 2: A2 (Ritme) < 60 dan A6 (Kompleksitas) < 60
      expect(result.subScores.A2.score).toBeLessThan(60);
      expect(result.subScores.A6.score).toBeLessThan(60);

      // Verifikasi adanya peringatan terkait jendela acak dan variasi ukuran
      expect(result.subScores.A2.warnings.some(w => w.includes('acak') || w.includes('ukuran'))).toBe(true);
      expect(result.subScores.A6.warnings.some(w => w.includes('acak') || w.includes('keteraturan'))).toBe(true);
    });
  });

  describe('Skenario 3: Lima Warna Aksen Besar (> 25%)', () => {
    it('lima warna aksen besar (> 25%) membuat skor palet < 50', () => {
      const baseConfig: CustomBuildingConfig = {
        buildingName: 'Gedung Multi Aksen',
        massingShape: 'box',
        width: 12,
        length: 12,
        floorCount: 2,
        floorHeight: 3.2,
        windowStyle: 'modern_ribbon',
        roofType: 'flat',
        roofMaterial: 'concrete_slab',
        roofOverhang: 0.8,
        wallMaterial: 'plaster',
        wallColor: '#F8FAFC',
        hasBalcony: false,
        hasSunLouvers: true,
        hasVerticalGarden: false,
        hasFrontArcade: false,
        useBasePlinthMaterial: true,
        baseMaterial: 'andesite',
        hasSkylight: false,
        hasSolarPV: false
      };

      const features: BuildingAestheticFeatures = extractBuildingAestheticFeatures(baseConfig);

      // Konfigurasi Skenario 3: 5 warna aksen besar dengan proporsi total > 25%
      features.sides.S.accentColorPercentage = 0.32; // 32% aksen (> 25%)
      features.maxAccentPercentage = 0.32;
      features.allAccentHues = ['#EA580C', '#FD6E8E', '#1E3A8A', '#D97706', '#15803D']; // 5 warna aksen
      features.sides.S.dominantColorPercentage = 0.40;
      features.sides.S.secondaryColorPercentage = 0.28;

      const result = evaluateBuildingAesthetics(features);

      // Verifikasi Skenario 3: Skor palet A5 < 50
      expect(result.subScores.A5.score).toBeLessThan(50);
      expect(result.subScores.A5.warnings.some(w => w.includes('aksen'))).toBe(true);
    });
  });

  describe('Skenario 4: WWR 60% di Sisi Barat Tanpa Peneduh', () => {
    it('WWR 60% di sisi barat tanpa peneduh memicu peringatan tropis (skor A7 rendah < 50)', () => {
      const baseConfig: CustomBuildingConfig = {
        buildingName: 'Kantor Kaca Barat Masif',
        massingShape: 'box',
        width: 12,
        length: 12,
        floorCount: 3,
        floorHeight: 3.4,
        windowStyle: 'curtain_wall',
        roofType: 'flat',
        roofMaterial: 'concrete_slab',
        roofOverhang: 0.6,
        wallMaterial: 'concrete',
        wallColor: '#E2E8F0',
        hasBalcony: false,
        hasSunLouvers: false, // Tanpa sun louvers
        hasVerticalGarden: false,
        hasFrontArcade: false,
        useBasePlinthMaterial: false,
        baseMaterial: 'concrete',
        hasSkylight: false,
        hasSolarPV: false,
        hasVerticalSecondarySkin: false // Tanpa secondary skin
      };

      const features: BuildingAestheticFeatures = extractBuildingAestheticFeatures(baseConfig);

      // Konfigurasikan fasad barat dengan WWR 60% tanpa peneduh
      features.sides.W.wwr = 0.60;
      features.sides.W.glazingArea = features.sides.W.wallArea * 0.60;
      features.sides.W.hasVerticalLouvers = false;
      features.sides.W.hasSecondarySkin = false;
      features.sides.W.solarProtectionCoveragePct = 0.20;

      const result = evaluateBuildingAesthetics(features);

      // Verifikasi Skenario 4: Skor A7 < 50 dan memicu peringatan iklim tropis barat
      expect(result.subScores.A7.score).toBeLessThan(50);
      const hasWestWarning = result.subScores.A7.warnings.some(
        w => w.toLowerCase().includes('barat') && (w.toLowerCase().includes('radiasi') || w.toLowerCase().includes('panas') || w.toLowerCase().includes('kisi'))
      );
      expect(hasWestWarning).toBe(true);
      expect(result.warnings.some(w => w.toLowerCase().includes('barat'))).toBe(true);
    });
  });

  describe('Skenario 5: Klasifikasi Rasio H/W Jalan (0.5, 1.5, dan 0.1 Tanpa Pohon)', () => {
    it('rasio H/W jalan untuk kasus 0.5 (baik), 1.5 (terlalu sempit), dan 0.1 tanpa pohon (terlalu terbuka) menghasilkan status yang benar', () => {
      // Kasus 1: H/W = 0.5 (Ideal)
      const resBaik = classifyStreetHWRatio(0.5, false, 'residential');
      expect(resBaik.status).toBe('baik');

      const analysisBaik = analyzeStreetCorridor({
        averageBuildingHeightMeters: 10,
        streetWidthMeters: 20, // H/W = 0.5
        hasTrees: false
      });
      expect(analysisBaik.spatialStatus).toBe('baik');
      expect(analysisBaik.heightToWidthRatio).toBe(0.5);

      // Kasus 2: H/W = 1.5 (Terlalu sempit / Urban canyon)
      const resSempit = classifyStreetHWRatio(1.5, false, 'residential');
      expect(resSempit.status).toBe('terlalu sempit');

      const analysisSempit = analyzeStreetCorridor({
        averageBuildingHeightMeters: 30,
        streetWidthMeters: 20, // H/W = 1.5
        hasTrees: true
      });
      expect(analysisSempit.spatialStatus).toBe('terlalu sempit');
      expect(analysisSempit.heightToWidthRatio).toBe(1.5);

      // Kasus 3: H/W = 0.1 tanpa pohon (Terlalu terbuka)
      const resTerbuka = classifyStreetHWRatio(0.1, false, 'residential');
      expect(resTerbuka.status).toBe('terlalu terbuka');

      const analysisTerbuka = analyzeStreetCorridor({
        averageBuildingHeightMeters: 2.5,
        streetWidthMeters: 25, // H/W = 0.1
        hasTrees: false
      });
      expect(analysisTerbuka.spatialStatus).toBe('terlalu terbuka');
      expect(analysisTerbuka.heightToWidthRatio).toBe(0.1);

      // Kasus 4: H/W = 0.1 DENGAN pohon peneduh (terbantu kanopi vegetasi -> baik)
      const resTerbukaDenganPohon = classifyStreetHWRatio(0.1, true, 'residential');
      expect(resTerbukaDenganPohon.status).toBe('baik');
    });
  });

  describe('Skenario 6: Deretan 10 Bangunan Identik Menurunkan Skor Variasi Jalan', () => {
    it('deretan 10 bangunan identik menurunkan skor variasi jalan secara signifikan', () => {
      // Koridor beragam (misal variasi ketinggian halus 1-2-2-3-2 lantai)
      const resBeragam = calculateHeightVariationScore([2, 3, 2, 3, 2], 1, false);
      expect(resBeragam.score).toBeGreaterThanOrEqual(80);

      // Koridor dengan deretan 10 bangunan identik
      const resIdentik = calculateHeightVariationScore(
        [3, 3, 3, 3, 3, 3, 3, 3, 3, 3],
        10,
        true
      );

      // Verifikasi Skenario 6: Skor variasi jalan turun drastis ke <= 40
      expect(resIdentik.score).toBeLessThanOrEqual(40);
      expect(resIdentik.score).toBeLessThan(resBeragam.score);
      expect(resIdentik.warning).toBeDefined();

      // Analisis koridor lengkap juga mencerminkan penurunan skor
      const analysisIdentik = analyzeStreetCorridor({
        averageBuildingHeightMeters: 10,
        streetWidthMeters: 16,
        hasTrees: true,
        identicalBuildingCount: 10,
        areBuildingsIdenticalInRow: true
      });
      expect(analysisIdentik.heightVariationScore).toBeLessThanOrEqual(40);
      expect(analysisIdentik.warnings.some(w => w.includes('identik'))).toBe(true);
    });
  });

  describe('Skenario 7: 200 Desain Acak Berbenih dari Generator', () => {
    it('200 desain acak berbenih dari generator memiliki rata-rata skor >= 75, tidak ada yang < 60, dan seluruhnya lolos validator bentuk serta Building Code', () => {
      const sampleCount = 200;
      const scores: number[] = [];

      for (let seed = 1; seed <= sampleCount; seed++) {
        const design = generateAestheticCuratedDesign(seed);

        // 1. Cek validator geometri & struktur arsitektur tropis
        const validation = validateBuildingDesign(design);
        expect(validation.isValid).toBe(true);
        expect(validation.warnings.length).toBe(0);

        // 2. Cek kriteria Building Code:
        // - Tinggi lantai ergonomis 2.8m - 4.2m
        expect(design.floorHeight).toBeGreaterThanOrEqual(2.8);
        expect(design.floorHeight).toBeLessThanOrEqual(4.2);
        // - Teritisan atap non-flat minimal 0.60m
        if (design.roofType !== 'flat') {
          expect(design.roofOverhang).toBeGreaterThanOrEqual(0.6);
        }
        // - Dimensi sirkulasi multi-lantai >= 8m
        if (design.floorCount > 1) {
          expect(design.width).toBeGreaterThanOrEqual(8.0);
          expect(design.length).toBeGreaterThanOrEqual(8.0);
        }
        // - Atap Joglo rasio mendekati bujur sangkar dan max 2 lantai
        if (design.roofType === 'joglo') {
          const ratio = design.width / design.length;
          expect(ratio).toBeGreaterThanOrEqual(0.7);
          expect(ratio).toBeLessThanOrEqual(1.4);
          expect(design.floorCount).toBeLessThanOrEqual(2);
        }

        // 3. Evaluasi Skor Estetika
        const evalResult = evaluateCustomBuildingConfig(design, `seeded_${seed}`);
        scores.push(evalResult.totalScore);

        // Tidak ada satupun desain dengan skor < 60
        expect(evalResult.totalScore).toBeGreaterThanOrEqual(60);
      }

      // Rata-rata skor dari 200 desain harus >= 75
      const sum = scores.reduce((a, b) => a + b, 0);
      const averageScore = sum / sampleCount;

      expect(averageScore).toBeGreaterThanOrEqual(75);
    });
  });

  describe('Skenario 8: Waktu Hitung Skor <= 5 ms dan Tanpa Angka Rasio Emas (1.618)', () => {
    it('waktu hitung skor satu bangunan <= 5 ms', () => {
      const design = generateAestheticCuratedDesign(42);

      // Jalankan 100 evaluasi untuk mengukur latensi
      const iterations = 100;
      const start = performance.now();
      for (let i = 0; i < iterations; i++) {
        const res = evaluateCustomBuildingConfig(design, `perf_test_${i % 10}`);
        expect(res.totalScore).toBeGreaterThanOrEqual(0);
      }
      const totalElapsed = performance.now() - start;
      const avgPerBuilding = totalElapsed / iterations;

      // Harus <= 5 ms per bangunan
      expect(avgPerBuilding).toBeLessThanOrEqual(5.0);
    });

    it('kalkulasi dan kode sumber di src/aesthetics/ tidak menggunakan angka rasio emas (1.618)', () => {
      const aestheticsDir = path.resolve(__dirname, '../src/aesthetics');
      const files = fs.readdirSync(aestheticsDir).filter(f => f.endsWith('.ts'));

      expect(files.length).toBeGreaterThanOrEqual(6);

      for (const file of files) {
        const filePath = path.join(aestheticsDir, file);
        const content = fs.readFileSync(filePath, 'utf-8');

        // Pastikan tidak ada karakter "1.618" di seluruh file .ts dalam src/aesthetics
        const hasGoldenRatioLiteral = content.includes('1.618');
        expect(
          hasGoldenRatioLiteral,
          `File ${file} melanggar larangan rasio emas (mengandung "1.618")!`
        ).toBe(false);
      }
    });
  });

  describe('Aesthetic Advisor: Saran Perbaikan 1-Klik & Undo', () => {
    it('menghasilkan top 3 saran perbaikan dan dapat diterapkan serta di-undo', () => {
      // Konfigurasi dengan kelemahan iklim tropis barat dan tanpa plinth
      const weakConfig: CustomBuildingConfig = {
        buildingName: 'Rumah Perlu Perbaikan',
        massingShape: 'box',
        width: 10,
        length: 10,
        floorCount: 2,
        floorHeight: 3.2,
        windowStyle: 'curtain_wall',
        roofType: 'flat',
        roofMaterial: 'concrete_slab',
        roofOverhang: 0.6,
        wallMaterial: 'plaster',
        wallColor: '#FEF3C7',
        hasBalcony: false,
        hasSunLouvers: false,
        hasVerticalGarden: false,
        hasFrontArcade: false,
        useBasePlinthMaterial: false,
        baseMaterial: 'andesite',
        hasSkylight: false,
        hasSolarPV: false
      };

      const advisorResult = adviseBuildingDesign(weakConfig);

      expect(advisorResult.topAdviceList.length).toBeGreaterThan(0);
      expect(advisorResult.topAdviceList.length).toBeLessThanOrEqual(3);

      const firstAdvice = advisorResult.topAdviceList[0];
      expect(firstAdvice.title).toBeDefined();
      expect(firstAdvice.estimatedImpactScore).toBeGreaterThan(0);

      // Terapkan advice
      const { updatedConfig, undoConfig } = firstAdvice.apply(weakConfig);

      // Verifikasi skor membaik setelah diterapkan
      const scoreBefore = evaluateCustomBuildingConfig(weakConfig).totalScore;
      const scoreAfter = evaluateCustomBuildingConfig(updatedConfig).totalScore;
      expect(scoreAfter).toBeGreaterThan(scoreBefore);

      // Verifikasi undo mengembalikan konfigurasi semula
      expect(undoConfig).toEqual(weakConfig);
    });
  });
});
