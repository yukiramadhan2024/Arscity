/**
 * tests/adversarial_aesthetic_logic_stress.test.ts
 *
 * Adversarial Challenge & Stress Test Suite untuk Arscity Milestone M3
 * (Core Aesthetic Logic Engine & 8 Test Scenarios).
 *
 * Misi Pengujian Adversarial:
 * 1. Pengujian nilai ekstrem dan ketahanan numerik (0 dimensi, 20-50 lantai, rasio aspek ekstrem).
 * 2. Pengujian batas formula matematis (boundary condition tests) A1 s/d A10 secara eksak.
 * 3. Pengujian siklus hidup memori & cache eviction (> 500 entri hash unik, LRU eviction).
 * 4. Pengujian determinisme & zero-crash pada 500+ konfigurasi berbenih acak.
 * 5. Verifikasi absolut ketiadaan rasio emas (anti-golden ratio 1.618) pada seluruh basis kode estetika.
 * 6. Pengujian input tak lazim / malformed pada StreetAnalyzer dan AestheticAdvisor.
 */

import { describe, it, expect, beforeEach } from 'vitest';
import * as fs from 'fs';
import * as path from 'path';

import {
  AestheticRuleId,
  AESTHETIC_RULE_WEIGHTS,
  AESTHETIC_NUMERICAL_BOUNDS,
  validateRuleWeights,
  extractBuildingAestheticFeatures,
  evaluateBuildingAesthetics,
  evaluateCustomBuildingConfig,
  clearAestheticScoreCache,
  classifyStreetHWRatio,
  calculateHeightVariationScore,
  calculateSetbackConsistencyScore,
  analyzeStreetCorridor,
  generateAestheticCuratedDesign,
  adviseBuildingDesign,
  BuildingAestheticFeatures,
  FacadeSideFeature,
  calculateCV,
  checkABAPattern
} from '../src/aesthetics';

import {
  CustomBuildingConfig,
  validateBuildingDesign
} from '../src/buildings/CustomBuildingValidator';

describe('Adversarial Aesthetic Logic Stress & Boundary Suite', () => {
  beforeEach(() => {
    clearAestheticScoreCache();
  });

  // =========================================================================
  // 1. BOUNDARY VALUE TESTS: A1 s/d A10
  // =========================================================================
  describe('Boundary Tests: Sub-aturan A1 s/d A10', () => {

    // Helper membuat konfigurasi dasar netral dengan ID unik per uji
    const createBaseFeatures = (targetId: string = 'boundary_target'): BuildingAestheticFeatures => {
      const config: CustomBuildingConfig = {
        buildingName: `Baseline Boundary Building ${targetId}`,
        massingShape: 'box',
        width: 15,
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
        hasSolarPV: false,
        hasVerticalSecondarySkin: true
      };
      return extractBuildingAestheticFeatures(config, targetId);
    };

    it('A1 Boundary: deviasi tepat 0.05 (skor 100), 0.06 (skor 95), 0.15 (skor 50), dan 0.25 (skor 0)', () => {
      const f1 = createBaseFeatures('a1_bound_1');
      f1.sides.S.centerDeviation = 0.05; // Batas toleransi maksimal (skor harus 100)
      const res1 = evaluateBuildingAesthetics(f1);
      expect(res1.subScores.A1.score).toBe(100);

      const f2 = createBaseFeatures('a1_bound_2');
      f2.sides.S.centerDeviation = 0.06; // Di atas batas 0.05 -> skor mulai turun linear (progress = 0.01 / 0.20 = 0.05 => 95)
      const res2 = evaluateBuildingAesthetics(f2);
      expect(res2.subScores.A1.score).toBe(95);
      expect(res2.subScores.A1.score).toBeLessThan(100);

      const f3 = createBaseFeatures('a1_bound_3');
      f3.sides.S.centerDeviation = 0.15; // Tepat di tengah penurunan linear (0.05 + 0.10)
      const res3 = evaluateBuildingAesthetics(f3);
      expect(res3.subScores.A1.score).toBe(50); // Math.round(100 * (1 - 0.10 / 0.20)) = 50

      const f4 = createBaseFeatures('a1_bound_4');
      f4.sides.S.centerDeviation = 0.25; // Batas cutoff ketidakseimbangan visual (skor harus 0)
      const res4 = evaluateBuildingAesthetics(f4);
      expect(res4.subScores.A1.score).toBe(0);
      expect(res4.subScores.A1.warnings.some(w => w.includes('tidak seimbang'))).toBe(true);

      const f5 = createBaseFeatures('a1_bound_5');
      f5.sides.S.centerDeviation = 0.80; // Ekstrem jauh di luar batas
      const res5 = evaluateBuildingAesthetics(f5);
      expect(res5.subScores.A1.score).toBe(0);
    });

    it('A2 Boundary: CV bay 0.10 vs 0.20 dan variasi ukuran jendela 1 s/d 5 kelas', () => {
      // CV bay = 0.10 (skor 40)
      const f1 = createBaseFeatures('a2_bound_1');
      f1.sides.S.isABApattern = false;
      f1.sides.S.bayWidthCV = 0.10;
      const res1 = evaluateBuildingAesthetics(f1);
      // Window classes default is 1 (35), spacing is 25 => 40 + 35 + 25 = 100
      expect(res1.subScores.A2.score).toBe(100);

      // CV bay = 0.101 (bayScore turun ke 25 => total 85)
      const f2 = createBaseFeatures('a2_bound_2');
      f2.sides.S.isABApattern = false;
      f2.sides.S.bayWidthCV = 0.101;
      const res2 = evaluateBuildingAesthetics(f2);
      expect(res2.subScores.A2.score).toBe(85);

      // CV bay = 0.20 (bayScore tetap 25 => total 85)
      const f3 = createBaseFeatures('a2_bound_3');
      f3.sides.S.isABApattern = false;
      f3.sides.S.bayWidthCV = 0.20;
      const res3 = evaluateBuildingAesthetics(f3);
      expect(res3.subScores.A2.score).toBe(85);

      // CV bay = 0.201 (bayScore jatuh ke 10 => total 70)
      const f4 = createBaseFeatures('a2_bound_4');
      f4.sides.S.isABApattern = false;
      f4.sides.S.bayWidthCV = 0.201;
      const res4 = evaluateBuildingAesthetics(f4);
      expect(res4.subScores.A2.score).toBe(70);

      // Window Size Classes Boundary: 4 vs 5 kelas
      const fClass4 = createBaseFeatures('a2_bound_class4');
      fClass4.sides.S.windowSizeClasses = [
        { width: 1, height: 1, count: 1, area: 1 },
        { width: 1.2, height: 1.2, count: 1, area: 1.44 },
        { width: 1.5, height: 1.5, count: 1, area: 2.25 },
        { width: 2, height: 2, count: 1, area: 4 }
      ];
      const resClass4 = evaluateBuildingAesthetics(fClass4);
      expect(resClass4.subScores.A2.warnings.some(w => w.includes('4 kelas ukuran'))).toBe(true);

      const fClass5 = createBaseFeatures('a2_bound_class5');
      fClass5.sides.S.windowSizeClasses = [
        { width: 1, height: 1, count: 1, area: 1 },
        { width: 1.2, height: 1.2, count: 1, area: 1.44 },
        { width: 1.5, height: 1.5, count: 1, area: 2.25 },
        { width: 1.8, height: 1.8, count: 1, area: 3.24 },
        { width: 2, height: 2, count: 1, area: 4 }
      ];
      const resClass5 = evaluateBuildingAesthetics(fClass5);
      // 5 kelas jendela mematikan windowClassScore ke 0
      expect(resClass5.subScores.A2.warnings.some(w => w.includes('berlebihan'))).toBe(true);
      expect(resClass5.subScores.A2.score).toBeLessThanOrEqual(65);
    });

    it('A3 Boundary: hierarki dominan vs >= 4 elemen penekanan setara', () => {
      // 3 elemen penekanan setara (masih aman)
      const f1 = createBaseFeatures('a3_bound_1');
      f1.sides.S.equalEmphasisCount = 3;
      const res1 = evaluateBuildingAesthetics(f1);
      expect(res1.subScores.A3.warnings.some(w => w.includes('bersaing'))).toBe(false);

      // 4 elemen penekanan setara (memicu penalti & peringatan)
      const f2 = createBaseFeatures('a3_bound_2');
      f2.sides.S.equalEmphasisCount = 4;
      const res2 = evaluateBuildingAesthetics(f2);
      expect(res2.subScores.A3.warnings.some(w => w.includes('bersaing dengan penekanan setara'))).toBe(true);
      expect(res2.subScores.A3.score).toBeLessThan(res1.subScores.A3.score);

      // Tanpa pintu masuk utama yang terbaca
      const f3 = createBaseFeatures('a3_bound_3');
      f3.sides.S.hasLegibleEntrance = false;
      const res3 = evaluateBuildingAesthetics(f3);
      expect(res3.subScores.A3.warnings.some(w => w.includes('pintu masuk'))).toBe(true);
    });

    it('A4 Boundary: ergonomis tinggi lantai 2.8m - 4.2m dan plinth 0.3m - 0.6m', () => {
      // Tinggi lantai tepat di batas 2.80m dan 4.20m
      const fMin = createBaseFeatures('a4_bound_min');
      fMin.floorHeight = 2.80;
      const resMin = evaluateBuildingAesthetics(fMin);
      expect(resMin.subScores.A4.score).toBeGreaterThanOrEqual(80);

      const fMax = createBaseFeatures('a4_bound_max');
      fMax.floorHeight = 4.20;
      const resMax = evaluateBuildingAesthetics(fMax);
      expect(resMax.subScores.A4.score).toBeGreaterThanOrEqual(80);

      // Di luar batas: 2.79m dan 4.21m memicu peringatan
      const fUnder = createBaseFeatures('a4_bound_under');
      fUnder.floorHeight = 2.79;
      const resUnder = evaluateBuildingAesthetics(fUnder);
      expect(resUnder.subScores.A4.warnings.some(w => w.includes('di luar standar ergonomis'))).toBe(true);

      const fOver = createBaseFeatures('a4_bound_over');
      fOver.floorHeight = 4.21;
      const resOver = evaluateBuildingAesthetics(fOver);
      expect(resOver.subScores.A4.warnings.some(w => w.includes('di luar standar ergonomis'))).toBe(true);

      // Plinth height boundary: 0.30m (skor 10) vs 0.0m (skor 4)
      const fPlinthOk = createBaseFeatures('a4_bound_plinth_ok');
      fPlinthOk.sides.S.plinthHeight = 0.30;
      const resPlinthOk = evaluateBuildingAesthetics(fPlinthOk);

      const fPlinthZero = createBaseFeatures('a4_bound_plinth_zero');
      fPlinthZero.sides.S.plinthHeight = 0.0;
      const resPlinthZero = evaluateBuildingAesthetics(fPlinthZero);
      expect(resPlinthZero.subScores.A4.score).toBeLessThan(resPlinthOk.subScores.A4.score);
    });

    it('A5 Boundary: aksen tepat 12% vs 18% vs 25% dan batas material', () => {
      // Aksen tepat 12% (batas aman maksimal)
      const f1 = createBaseFeatures('a5_bound_1');
      f1.sides.S.accentColorPercentage = 0.12;
      f1.maxAccentPercentage = 0.12;
      f1.allAccentHues = ['#FD6E8E'];
      const res1 = evaluateBuildingAesthetics(f1);
      expect(res1.subScores.A5.score).toBeGreaterThanOrEqual(80);

      // Aksen 13% s/d 18% (mulai peringatan tapi moderat)
      const f2 = createBaseFeatures('a5_bound_2');
      f2.sides.S.accentColorPercentage = 0.15;
      f2.maxAccentPercentage = 0.15;
      f2.allAccentHues = ['#FD6E8E'];
      const res2 = evaluateBuildingAesthetics(f2);
      expect(res2.subScores.A5.warnings.some(w => w.includes('melebihi batas anjuran 12%'))).toBe(true);
      expect(res2.subScores.A5.score).toBeLessThan(res1.subScores.A5.score);

      // Aksen > 25% (pelanggaran berat memicu penalti berat dan skor < 50)
      const f3 = createBaseFeatures('a5_bound_3');
      f3.sides.S.accentColorPercentage = 0.26;
      f3.maxAccentPercentage = 0.26;
      f3.allAccentHues = ['#FD6E8E', '#EA580C', '#1E3A8A', '#D97706'];
      const res3 = evaluateBuildingAesthetics(f3);
      expect(res3.subScores.A5.score).toBeLessThan(50);
      expect(res3.subScores.A5.warnings.some(w => w.includes('terlalu dominan') || w.includes('kombinasi material'))).toBe(true);
    });

    it('A6 Boundary: jumlah jenis elemen 4-7 (ideal) vs 9 (batas) vs 10 (penalti berat)', () => {
      const fIdeal = createBaseFeatures('a6_bound_ideal');
      fIdeal.sides.S.elementTypesCount = 5;
      const resIdeal = evaluateBuildingAesthetics(fIdeal);
      expect(resIdeal.subScores.A6.score).toBe(100);

      const fNine = createBaseFeatures('a6_bound_nine');
      fNine.sides.S.elementTypesCount = 9;
      const resNine = evaluateBuildingAesthetics(fNine);
      expect(resNine.subScores.A6.score).toBeGreaterThanOrEqual(40);

      const fTen = createBaseFeatures('a6_bound_ten');
      fTen.sides.S.elementTypesCount = 10; // Melebihi batas kontrol
      const resTen = evaluateBuildingAesthetics(fTen);
      expect(resTen.subScores.A6.warnings.some(w => w.includes('kejenuhan visual'))).toBe(true);
      expect(resTen.subScores.A6.score).toBeLessThan(resNine.subScores.A6.score);
    });

    it('A7 Boundary: WWR Barat 20% vs 50% vs 60% tanpa peneduh vs dengan peneduh', () => {
      // WWR Barat tepat 20% tanpa peneduh (aman)
      const f1 = createBaseFeatures('a7_bound_1');
      f1.sides.W.wwr = 0.20;
      f1.sides.W.hasVerticalLouvers = false;
      f1.sides.W.hasSecondarySkin = false;
      const res1 = evaluateBuildingAesthetics(f1);
      expect(res1.subScores.A7.score).toBeGreaterThanOrEqual(70);

      // WWR Barat 21% tanpa peneduh (mulai peringatan melampaui batas aman)
      const f2 = createBaseFeatures('a7_bound_2');
      f2.sides.W.wwr = 0.21;
      f2.sides.W.hasVerticalLouvers = false;
      f2.sides.W.hasSecondarySkin = false;
      const res2 = evaluateBuildingAesthetics(f2);
      expect(res2.subScores.A7.warnings.some(w => w.includes('melampaui batas aman 20%'))).toBe(true);

      // WWR Barat 50% tanpa peneduh (tepat pada ambang bahaya severe, skor jatuh <= 45)
      const f3 = createBaseFeatures('a7_bound_3');
      f3.sides.W.wwr = 0.50;
      f3.sides.W.hasVerticalLouvers = false;
      f3.sides.W.hasSecondarySkin = false;
      const res3 = evaluateBuildingAesthetics(f3);
      expect(res3.subScores.A7.score).toBeLessThanOrEqual(45);
      expect(res3.subScores.A7.warnings.some(w => w.includes('Peringatan Kritis Tropis'))).toBe(true);

      // WWR Barat 60% DENGAN sun louvers vertikal -> skor pulih secara signifikan!
      const f4 = createBaseFeatures('a7_bound_4');
      f4.sides.W.wwr = 0.60;
      f4.sides.W.hasVerticalLouvers = true;
      f4.sides.W.hasSecondarySkin = true;
      const res4 = evaluateBuildingAesthetics(f4);
      expect(res4.subScores.A7.score).toBeGreaterThanOrEqual(75);
    });

    it('A8 Boundary: dinding kosong kontinu tepat 8.0m vs 8.1m', () => {
      const f8m = createBaseFeatures('a8_bound_8m');
      f8m.sides.S.maxContinuousBlankWallMeters = 8.0; // Tepat batas aman Jan Gehl
      const res8m = evaluateBuildingAesthetics(f8m);
      expect(res8m.subScores.A8.warnings.some(w => w.includes('zona mati'))).toBe(false);

      const f8_1m = createBaseFeatures('a8_bound_8_1m');
      f8_1m.sides.S.maxContinuousBlankWallMeters = 8.1; // Melebihi 8 meter
      const res8_1m = evaluateBuildingAesthetics(f8_1m);
      expect(res8_1m.subScores.A8.warnings.some(w => w.includes('zona mati'))).toBe(true);
      expect(res8_1m.subScores.A8.score).toBeLessThan(res8m.subScores.A8.score);
    });

    it('A9 Boundary: Rasio H/W Jalan 0.10, 0.25, 0.26, 0.50, 1.39, 1.40, 1.50', () => {
      // H/W 0.10
      expect(classifyStreetHWRatio(0.10, false).status).toBe('terlalu terbuka');
      expect(classifyStreetHWRatio(0.10, true).status).toBe('baik');

      // H/W 0.25 (batas tepat too-open)
      expect(classifyStreetHWRatio(0.25, false).status).toBe('terlalu terbuka');
      expect(classifyStreetHWRatio(0.25, true).status).toBe('baik');

      // H/W 0.26 (di atas batas 0.25)
      expect(classifyStreetHWRatio(0.26, false).status).toBe('baik');

      // H/W 0.50 (rasio ideal)
      expect(classifyStreetHWRatio(0.50, false).status).toBe('baik');

      // H/W 1.39 (di bawah 1.40)
      expect(classifyStreetHWRatio(1.39, false, 'commercial').status).toBe('baik');

      // H/W 1.40 (tepat ambang urban canyon)
      expect(classifyStreetHWRatio(1.40, false).status).toBe('terlalu sempit');

      // H/W 1.50 (jelas terlalu sempit)
      expect(classifyStreetHWRatio(1.50, false).status).toBe('terlalu sempit');

      // Penalti deretan identik: 9 gedung (aman) vs 10 gedung (penalti)
      const row9 = calculateHeightVariationScore(undefined, 9, false);
      expect(row9.score).toBeGreaterThanOrEqual(80);

      const row10 = calculateHeightVariationScore(undefined, 10, false);
      expect(row10.score).toBeLessThanOrEqual(40);
      expect(row10.warning).toBeDefined();

      // Kasus eksplisit areIdentical = true dengan 5 unit
      const row5Identical = calculateHeightVariationScore(undefined, 5, true);
      expect(row5Identical.score).toBeLessThanOrEqual(40);

      // Setback consistency boundary: 0.5m vs 1.5m vs 3.0m vs 3.1m
      expect(calculateSetbackConsistencyScore([4.0, 4.5, 4.0])).toBe(100); // maxDev = 0.33 <= 0.5
      expect(calculateSetbackConsistencyScore([2.0, 3.5, 2.0])).toBe(80);  // maxDev <= 1.5
      expect(calculateSetbackConsistencyScore([1.0, 4.0, 1.0])).toBe(60);  // maxDev <= 3.0
      expect(calculateSetbackConsistencyScore([1.0, 8.0, 1.0])).toBe(40);  // maxDev > 3.0
    });

    it('A10 Boundary: sempadan sungai (GSS violation) mematikan skor ke 0', () => {
      const f1 = createBaseFeatures('a10_bound_normal');
      const resNormal = evaluateBuildingAesthetics(f1, { isNearWaterBody: true, hasRiverSetbackViolation: false });
      expect(resNormal.subScores.A10.score).toBeGreaterThanOrEqual(80);

      const fViolation = createBaseFeatures('a10_bound_violation');
      const resViolation = evaluateBuildingAesthetics(fViolation, { hasRiverSetbackViolation: true });
      expect(resViolation.subScores.A10.score).toBe(0);
      expect(resViolation.subScores.A10.warnings.some(w => w.includes('Garis Sempadan Sungai'))).toBe(true);

      // East-West trees bonus
      const fTrees = createBaseFeatures('a10_bound_trees');
      const resTrees = evaluateBuildingAesthetics(fTrees, { hasEastWestTrees: true });
      expect(resTrees.subScores.A10.score).toBe(100);
    });
  });

  // =========================================================================
  // 2. EXTREME GEOMETRIES & NUMERICAL STABILITY
  // =========================================================================
  describe('Extreme Geometries & Numerical Robustness', () => {
    it('mampu mengevaluasi gedung 1 lantai vs 20 lantai vs 50 lantai tanpa crash', () => {
      const base: CustomBuildingConfig = {
        buildingName: 'Tower Multi-Floor',
        massingShape: 'box',
        width: 15,
        length: 15,
        floorCount: 1,
        floorHeight: 3.5,
        windowStyle: 'modern_ribbon',
        roofType: 'flat',
        roofMaterial: 'concrete_slab',
        roofOverhang: 1.0,
        wallMaterial: 'concrete',
        wallColor: '#F8FAFC',
        hasBalcony: false,
        hasSunLouvers: true,
        hasVerticalGarden: false,
        hasFrontArcade: false,
        useBasePlinthMaterial: true,
        baseMaterial: 'andesite',
        hasSkylight: false,
        hasSolarPV: true
      };

      // 1 lantai
      const res1 = evaluateCustomBuildingConfig({ ...base, floorCount: 1 }, 'tower_1_floor');
      expect(Number.isInteger(res1.totalScore)).toBe(true);
      expect(res1.totalScore).toBeGreaterThanOrEqual(0);
      expect(res1.totalScore).toBeLessThanOrEqual(100);

      // 20 lantai
      const res20 = evaluateCustomBuildingConfig({ ...base, floorCount: 20 }, 'tower_20_floors');
      expect(Number.isInteger(res20.totalScore)).toBe(true);
      expect(res20.totalScore).toBeGreaterThanOrEqual(0);
      expect(res20.totalScore).toBeLessThanOrEqual(100);

      // 50 lantai
      const res50 = evaluateCustomBuildingConfig({ ...base, floorCount: 50 }, 'tower_50_floors');
      expect(Number.isInteger(res50.totalScore)).toBe(true);
      expect(res50.totalScore).toBeGreaterThanOrEqual(0);
      expect(res50.totalScore).toBeLessThanOrEqual(100);
    });

    it('menangani rasio aspek ekstrem (pencil tower vs pancake flat) secara stabil tanpa NaN', () => {
      const base: CustomBuildingConfig = {
        buildingName: 'Aspect Stress',
        massingShape: 'box',
        width: 15,
        length: 15,
        floorCount: 2,
        floorHeight: 3.2,
        windowStyle: 'minimalist_slot',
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

      // Extreme Pencil Tower: lebar 3m, panjang 3m, 30 lantai (tinggi 96m)
      const pencilRes = evaluateCustomBuildingConfig({
        ...base,
        width: 3,
        length: 3,
        floorCount: 30,
        floorHeight: 3.2
      }, 'pencil_tower_3m');
      expect(Number.isNaN(pencilRes.totalScore)).toBe(false);
      expect(pencilRes.totalScore).toBeGreaterThanOrEqual(0);
      expect(pencilRes.totalScore).toBeLessThanOrEqual(100);

      // Extreme Pancake: lebar 100m, panjang 100m, 1 lantai (tinggi 3.2m)
      const pancakeRes = evaluateCustomBuildingConfig({
        ...base,
        width: 100,
        length: 100,
        floorCount: 1,
        floorHeight: 3.2
      }, 'pancake_100m');
      expect(Number.isNaN(pancakeRes.totalScore)).toBe(false);
      expect(pancakeRes.totalScore).toBeGreaterThanOrEqual(0);
      expect(pancakeRes.totalScore).toBeLessThanOrEqual(100);
    });

    it('tahan terhadap nilai input mendekati nol dan dimensi sangat kecil', () => {
      const edgeConfig: CustomBuildingConfig = {
        buildingName: 'Near Zero Building',
        massingShape: 'box',
        width: 0.1,
        length: 0.1,
        floorCount: 1,
        floorHeight: 0.1,
        windowStyle: 'modern_ribbon',
        roofType: 'flat',
        roofMaterial: 'concrete_slab',
        roofOverhang: 0.0,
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

      const result = evaluateCustomBuildingConfig(edgeConfig, 'near_zero_edge');
      expect(Number.isNaN(result.totalScore)).toBe(false);
      expect(Number.isFinite(result.totalScore)).toBe(true);
      expect(result.totalScore).toBeGreaterThanOrEqual(0);
      expect(result.totalScore).toBeLessThanOrEqual(100);
    });

    it('StreetAnalyzer tahan terhadap lebar jalan ekstrem dan array kosong', () => {
      // Lebar jalan mendekati 0
      const resNarrow = analyzeStreetCorridor({
        averageBuildingHeightMeters: 10,
        streetWidthMeters: 0.001,
        hasTrees: false
      });
      expect(Number.isFinite(resNarrow.overallStreetAestheticScore)).toBe(true);
      expect(resNarrow.spatialStatus).toBe('terlalu sempit');

      // Lebar jalan raksasa (500 meter)
      const resWide = analyzeStreetCorridor({
        averageBuildingHeightMeters: 3,
        streetWidthMeters: 500,
        hasTrees: false
      });
      expect(Number.isFinite(resWide.overallStreetAestheticScore)).toBe(true);
      expect(resWide.spatialStatus).toBe('terlalu terbuka');

      // Array heights kosong & array setbacks kosong
      const resEmptyArrays = analyzeStreetCorridor({
        averageBuildingHeightMeters: 10,
        streetWidthMeters: 15,
        hasTrees: true,
        buildingHeightsInRowFloors: [],
        setbackDistancesMeters: []
      });
      expect(Number.isFinite(resEmptyArrays.overallStreetAestheticScore)).toBe(true);
      expect(resEmptyArrays.heightVariationScore).toBe(85);
      expect(resEmptyArrays.setbackConsistencyScore).toBe(90);
    });
  });

  // =========================================================================
  // 3. CACHE EVICTION STRESS (> 500 ENTRIES)
  // =========================================================================
  describe('Cache Eviction & Memoization Stress (> 500 Entri)', () => {
    it('memvalidasi mekanisme batas kapasitas cache 500 entri dan penggusuran entri tertua (LRU-eviction)', () => {
      clearAestheticScoreCache();

      // 1. Masukkan Entri Sasaran 0 (Target Alpha)
      const targetConfig: CustomBuildingConfig = {
        buildingName: 'Target Cache Eviction Alpha',
        massingShape: 'box',
        width: 15,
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
        hasSolarPV: false
      };

      const evalTargetFirst = evaluateCustomBuildingConfig(targetConfig, 'target_alpha');
      expect(evalTargetFirst.isCached).toBe(false);

      // Verifikasi hit langsung berikutnya (harus isCached = true)
      const evalTargetSecond = evaluateCustomBuildingConfig(targetConfig, 'target_alpha');
      expect(evalTargetSecond.isCached).toBe(true);

      // 2. Sekarang hasilkan dan evaluasi 500 entri unik BERBEDA
      // Karena batas CACHE_MAX_ENTRIES adalah 500, pengisian 500 entri baru
      // akan mendepak Entri Sasaran 0 keluar dari Map cache.
      for (let i = 1; i <= 500; i++) {
        const uniqueConfig: CustomBuildingConfig = {
          ...targetConfig,
          buildingName: `Unique Stress Building #${i}`,
          width: 9 + (i % 20) * 0.5,
          length: 12 + (i % 15) * 0.5,
          floorHeight: 2.8 + (i % 10) * 0.1,
          roofOverhang: 0.8 + (i % 5) * 0.1
        };
        const res = evaluateCustomBuildingConfig(uniqueConfig, `building_stress_${i}`);
        expect(res.isCached).toBe(false);
      }

      // 3. Cek kembali entri terakhir yang baru saja dimasukkan (building_stress_500)
      // Entri ini baru saja dimasukkan, sehingga HARUS ada di cache (isCached = true).
      const latestConfig: CustomBuildingConfig = {
        ...targetConfig,
        buildingName: 'Unique Stress Building #500',
        width: 9 + (500 % 20) * 0.5,
        length: 12 + (500 % 15) * 0.5,
        floorHeight: 2.8 + (500 % 10) * 0.1,
        roofOverhang: 0.8 + (500 % 5) * 0.1
      };
      const evalLatestAgain = evaluateCustomBuildingConfig(latestConfig, 'building_stress_500');
      expect(evalLatestAgain.isCached).toBe(true);

      // 4. Cek kembali Entri Sasaran 0 (Target Alpha).
      // KARENA KAPASITAS MAKSIMAL 500 ENTRI TELAH TERLAMPAUI,
      // Target Alpha PASTI telah ter-evict (tergusur dari cache)!
      // Maka pemanggilan ini HARUS menghasilkan isCached = false!
      const evalTargetAfterEviction = evaluateCustomBuildingConfig(targetConfig, 'target_alpha');
      expect(evalTargetAfterEviction.isCached).toBe(false);

      // Dan pemanggilan berikutnya langsung hit lagi (isCached = true)
      const evalTargetReCached = evaluateCustomBuildingConfig(targetConfig, 'target_alpha');
      expect(evalTargetReCached.isCached).toBe(true);
    });
  });

  // =========================================================================
  // 4. 500+ RANDOM SEEDED CONFIGURATIONS (DETERMINISM & ROBUSTNESS)
  // =========================================================================
  describe('500+ Random Seeded Configurations: Determinisme & Robustness', () => {
    it('menjalankan 550 konfigurasi acak berbenih: 100% deterministik, 0 crash, rata-rata skor >= 75, tidak ada skor < 60', () => {
      const TOTAL_RUNS = 550;
      let scoreSum = 0;
      let minScore = 100;
      let maxScore = 0;

      for (let seed = 1; seed <= TOTAL_RUNS; seed++) {
        const config = generateAestheticCuratedDesign(seed);

        // 1. Pastikan lolos validator bentuk & Building Code
        const validation = validateBuildingDesign(config);
        expect(validation.isValid).toBe(true);
        expect(validation.warnings.length).toBe(0);

        // 2. Evaluasi ke-1 (fresh)
        const res1 = evaluateCustomBuildingConfig(config, `seed_run_${seed}`);
        expect(res1.totalScore).toBeGreaterThanOrEqual(60); // Tidak ada desain < 60
        expect(res1.totalScore).toBeLessThanOrEqual(100);

        // 3. Evaluasi ke-2 (cached) untuk menguji determinisme absolut
        const res2 = evaluateCustomBuildingConfig(config, `seed_run_${seed}`);
        expect(res2.isCached).toBe(true);
        expect(res2.totalScore).toBe(res1.totalScore);
        expect(res2.starRating).toBe(res1.starRating);
        expect(res2.ratingTier).toBe(res1.ratingTier);
        expect(res2.warnings.length).toBe(res1.warnings.length);

        // Uji konsistensi seluruh 10 sub-skor
        const ruleKeys: AestheticRuleId[] = ['A1', 'A2', 'A3', 'A4', 'A5', 'A6', 'A7', 'A8', 'A9', 'A10'];
        for (const ruleId of ruleKeys) {
          expect(res2.subScores[ruleId].score).toBe(res1.subScores[ruleId].score);
        }

        scoreSum += res1.totalScore;
        if (res1.totalScore < minScore) minScore = res1.totalScore;
        if (res1.totalScore > maxScore) maxScore = res1.totalScore;
      }

      const avgScore = scoreSum / TOTAL_RUNS;

      // Verifikasi kriteria generator terkurasi
      expect(avgScore).toBeGreaterThanOrEqual(75.0);
      expect(minScore).toBeGreaterThanOrEqual(60);
      expect(maxScore).toBeGreaterThanOrEqual(85);
    });
  });

  // =========================================================================
  // 5. STRICT ANTI-GOLDEN RATIO (1.618) CODEBASE AUDIT
  // =========================================================================
  describe('Strict Anti-Golden Ratio (1.618) Audit', () => {
    it('memastikan tidak ada penggunaan rasio emas (1.618) di seluruh berkas src/aesthetics/*.ts', () => {
      const aestheticsDir = path.resolve(__dirname, '../src/aesthetics');
      const files = fs.readdirSync(aestheticsDir).filter(f => f.endsWith('.ts'));

      expect(files.length).toBeGreaterThanOrEqual(6);

      for (const file of files) {
        const filePath = path.join(aestheticsDir, file);
        const content = fs.readFileSync(filePath, 'utf-8');

        // Pengecualian komentar deklarasi anti-rasio emas (misal: "DILARANG menggunakan 1.618")
        const lines = content.split('\n');
        for (let i = 0; i < lines.length; i++) {
          const line = lines[i];

          // Jika baris berisi 1.618 atau golden ratio, pastikan hanya dalam konteks negasi/larangan
          if (line.includes('1.618') || /golden/i.test(line)) {
            const isDisclaimerOrComment =
              line.includes('//') ||
              line.includes('*') ||
              line.includes('DILARANG') ||
              line.includes('Bukan') ||
              line.includes('tidak menggunakan');

            expect(isDisclaimerOrComment).toBe(true);

            // Baris eksekusi kode (bukan komentar) tidak boleh ada formula 1.618
            const hasCodeAssignment = /=\s*1\.618/.test(line) || /\*\s*1\.618/.test(line);
            expect(hasCodeAssignment).toBe(false);
          }
        }
      }
    });

    it('memvalidasi rasio rasional di AESTHETIC_NUMERICAL_BOUNDS hanya berisi proporsi rasional modular (3:2, 4:3, 5:8)', () => {
      const ratios = AESTHETIC_NUMERICAL_BOUNDS.rationalRatios;
      expect(ratios.length).toBe(3);

      const ratioValues = ratios.map(r => r.value);
      expect(ratioValues).toContain(1.50);    // 3:2 Sesquialtera
      expect(ratioValues).toContain(1.3333);  // 4:3 Sesquitertia
      expect(ratioValues).toContain(0.625);   // 5:8 Rasional

      // Pastikan tidak ada nilai yang mendekati 1.618
      for (const val of ratioValues) {
        expect(Math.abs(val - 1.618033)).toBeGreaterThan(0.08);
      }
    });
  });

  // =========================================================================
  // 6. ADVISOR 1-CLICK INTEGRITY & NON-CRASHING RESILIENCE
  // =========================================================================
  describe('Aesthetic Advisor 1-Click Integrity & Non-Crashing Resilience', () => {
    it('adviseBuildingDesign menghasilkan saran perbaikan yang valid dan dapat di-undo 100% identik', () => {
      // Model dengan WWR barat 60% tanpa peneduh dan tanpa plinth
      const problematicConfig: CustomBuildingConfig = {
        buildingName: 'Bangunan Butuh Perbaikan',
        massingShape: 'box',
        width: 12,
        length: 12,
        floorCount: 2,
        floorHeight: 3.2,
        windowStyle: 'curtain_wall', // WWR tinggi
        roofType: 'flat',
        roofMaterial: 'concrete_slab',
        roofOverhang: 0.6, // Teritisan sempit
        wallMaterial: 'concrete',
        wallColor: '#E2E8F0',
        hasBalcony: false,
        hasSunLouvers: false,
        hasVerticalGarden: false,
        hasFrontArcade: false,
        useBasePlinthMaterial: false,
        baseMaterial: 'concrete',
        hasSkylight: false,
        hasSolarPV: false,
        hasVerticalSecondarySkin: false
      };

      const advisorRes = adviseBuildingDesign(problematicConfig);
      expect(advisorRes.topAdviceList.length).toBeGreaterThan(0);
      expect(advisorRes.topAdviceList.length).toBeLessThanOrEqual(3);

      // Uji 1-klik apply dan undo pada saran pertama
      const topAdvice = advisorRes.topAdviceList[0];
      const { updatedConfig, undoConfig } = topAdvice.apply(problematicConfig);

      // Verifikasi updatedConfig berbeda dari aslinya
      expect(updatedConfig).not.toEqual(problematicConfig);

      // Verifikasi undoConfig persis sama dengan kondisi awal
      expect(undoConfig).toEqual(problematicConfig);

      // Evaluasi bahwa updatedConfig meningkatkan atau mempertahankan skor estetika
      const beforeEval = evaluateCustomBuildingConfig(problematicConfig, 'before_advice');
      const afterEval = evaluateCustomBuildingConfig(updatedConfig, 'after_advice');
      expect(afterEval.totalScore).toBeGreaterThanOrEqual(beforeEval.totalScore);
    });

    it('calculateCV dan checkABAPattern menangani input ekstrem secara deterministik tanpa crash', () => {
      // calculateCV edge cases
      expect(calculateCV([])).toBe(0);
      expect(calculateCV([5])).toBe(0);
      expect(calculateCV([0, 0, 0])).toBe(0);
      expect(calculateCV([3, 3, 3, 3])).toBe(0);
      expect(calculateCV([10, 20])).toBeGreaterThan(0);

      // checkABAPattern edge cases
      expect(checkABAPattern([])).toBe(false);
      expect(checkABAPattern([3, 3])).toBe(false); // Kurang dari 3 bay
      expect(checkABAPattern([3, 6, 3])).toBe(true); // A-B-A sempurna
      expect(checkABAPattern([3, 4, 4, 3])).toBe(true); // Simetris 4 elemen
      expect(checkABAPattern([3, 6, 9])).toBe(false); // Asimetris
    });
  });
});
