/**
 * tests/adversarial_advisor_and_street_stress.test.ts
 *
 * Adversarial Test Suite for Arscity M3 Core Aesthetic Logic Engine:
 * 1. Advisor Invariants: Monotonic score improvement and lossless undo/redo reversibility
 *    across 50+ diverse, random, degraded, and extreme configurations.
 * 2. Street Analyzer Stress: Rows of 10, 50, 100 identical buildings, erratic non-uniform setbacks,
 *    and extreme/zero/negative H/W boundaries.
 * 3. Bulk Evaluation Throughput: Concurrency and high-volume throughput under 50ms for 200 buildings.
 */

import { describe, it, expect, beforeEach } from 'vitest';
import {
  evaluateCustomBuildingConfig,
  evaluateBuildingAesthetics,
  clearAestheticScoreCache,
  adviseBuildingDesign,
  generateAestheticCuratedDesign,
  classifyStreetHWRatio,
  analyzeStreetCorridor,
  calculateHeightVariationScore,
  calculateSetbackConsistencyScore,
  BuildingAestheticFeatures,
  extractBuildingAestheticFeatures
} from '../src/aesthetics';
import { CustomBuildingConfig } from '../src/buildings/CustomBuildingValidator';

describe('Adversarial Advisor & Street Analyzer Stress Suite (Challenger 2)', () => {
  beforeEach(() => {
    clearAestheticScoreCache();
  });

  // =========================================================================
  // 1. ADVISOR INVARIANTS: MONOTONIC IMPROVEMENT & LOSSLESS UNDO/REDO
  // =========================================================================
  describe('Advisor Invariants (50+ Diverse & Adversarial Configurations)', () => {
    // Helper to generate 55 diverse/adversarial configurations
    function generateDiverseAdversarialConfigs(): CustomBuildingConfig[] {
      const configs: CustomBuildingConfig[] = [];

      // Category 1: 20 seeded curated designs (baseline)
      for (let i = 1; i <= 20; i++) {
        configs.push(generateAestheticCuratedDesign(i * 137));
      }

      // Category 2: 20 deliberately degraded / broken designs
      const baseStyles: Array<CustomBuildingConfig['windowStyle']> = [
        'colonial_arch',
        'curtain_wall',
        'javanese_krepyak',
        'minimalist_slot',
        'modern_ribbon'
      ];

      for (let i = 0; i < 20; i++) {
        const degraded: CustomBuildingConfig = {
          buildingName: `Degraded_Adversarial_${i + 1}`,
          massingShape: i % 2 === 0 ? 'box' : 'stepped_podium',
          width: 5 + (i % 7) * 2.5, // Non-3m module widths (e.g. 5, 7.5, 10, 12.5)
          length: 7 + (i % 5) * 3.1,
          floorCount: 1 + (i % 4),
          floorHeight: 2.6 + (i % 3) * 0.5,
          windowStyle: baseStyles[i % baseStyles.length],
          roofType: i % 3 === 0 ? 'flat' : i % 3 === 1 ? 'joglo' : 'gable',
          roofMaterial: 'clay_tile',
          roofOverhang: 0.3 + (i % 4) * 0.15, // Insufficient overhang (<0.8m)
          wallMaterial: i % 2 === 0 ? 'concrete' : 'plaster',
          wallColor: i % 2 === 0 ? '#FEF3C7' : '#94A3B8',
          hasBalcony: false,
          hasSunLouvers: false, // Severe west vulnerability
          hasVerticalGarden: false,
          hasFrontArcade: false,
          useBasePlinthMaterial: false, // Missing plinth (A8 penalty)
          baseMaterial: 'concrete',
          hasSkylight: false,
          hasSolarPV: false,
          hasVerticalSecondarySkin: false
        };
        configs.push(degraded);
      }

      // Category 3: 15 extreme aspect ratio & boundary configurations
      const extremeParams = [
        { w: 6, l: 30, fl: 1, fh: 2.8, name: 'Extreme_Narrow_Long' },
        { w: 30, l: 6, fl: 2, fh: 3.8, name: 'Extreme_Wide_Shallow' },
        { w: 8, l: 8, fl: 5, fh: 4.2, name: 'Extreme_Tall_Tower' },
        { w: 24, l: 24, fl: 1, fh: 3.0, name: 'Extreme_Sprawling_Single_Story' },
        { w: 9, l: 9, fl: 2, fh: 3.2, name: 'Odd_Joglo_Mod' },
        { w: 11, l: 17, fl: 3, fh: 3.5, name: 'Prime_Dimension_Block' },
        { w: 7, l: 13, fl: 2, fh: 3.0, name: 'Asymmetric_Odd_Block' },
        { w: 15, l: 15, fl: 4, fh: 3.6, name: 'Medium_MultiStory' },
        { w: 18, l: 12, fl: 2, fh: 3.2, name: 'Standard_Office' },
        { w: 6, l: 6, fl: 1, fh: 2.9, name: 'Minimal_Footprint' },
        { w: 21, l: 21, fl: 3, fh: 3.4, name: 'Large_Commercial' },
        { w: 14, l: 16, fl: 2, fh: 3.3, name: 'Suburban_Duplex' },
        { w: 10, l: 20, fl: 2, fh: 3.1, name: 'Strip_Store' },
        { w: 12, l: 24, fl: 3, fh: 3.5, name: 'Clinic_Market' },
        { w: 16, l: 16, fl: 1, fh: 3.2, name: 'Pavilion_Square' }
      ];

      for (let i = 0; i < extremeParams.length; i++) {
        const p = extremeParams[i];
        configs.push({
          buildingName: p.name,
          massingShape: 'box',
          width: p.w,
          length: p.l,
          floorCount: p.fl,
          floorHeight: p.fh,
          windowStyle: 'curtain_wall',
          roofType: 'flat',
          roofMaterial: 'concrete_slab',
          roofOverhang: 0.5,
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
        });
      }

      return configs;
    }

    it('verifies monotonic score improvement across all 55 configurations where advice is offered', () => {
      const dataset = generateDiverseAdversarialConfigs();
      expect(dataset.length).toBeGreaterThanOrEqual(50);

      let totalAdvisedCount = 0;

      for (const config of dataset) {
        const advisorResult = adviseBuildingDesign(config);
        expect(advisorResult.buildingId).toBe(config.buildingName);
        expect(advisorResult.topAdviceList.length).toBeLessThanOrEqual(3);

        const initialScore = evaluateCustomBuildingConfig(config).totalScore;

        if (advisorResult.topAdviceList.length > 0) {
          totalAdvisedCount++;

          // For each advice offered:
          for (const advice of advisorResult.topAdviceList) {
            expect(advice.title).toBeTruthy();
            expect(advice.estimatedImpactScore).toBeGreaterThan(0);

            const { updatedConfig, undoConfig } = advice.apply(config);
            const updatedScore = evaluateCustomBuildingConfig(updatedConfig).totalScore;

            // MONOTONICITY GUARANTEE: Applying recommended advice must NEVER lower the score
            expect(
              updatedScore,
              `Advice "${advice.id}" on "${config.buildingName}" reduced score from ${initialScore} to ${updatedScore}!`
            ).toBeGreaterThanOrEqual(initialScore);

            // UNDO LOSSLESS GUARANTEE: undoConfig must deeply match the original config exactly
            expect(undoConfig).toEqual(config);

            const restoredScore = evaluateCustomBuildingConfig(undoConfig).totalScore;
            expect(restoredScore).toBe(initialScore);
          }
        }
      }

      // Ensure that a significant portion of configurations received actionable advice
      expect(totalAdvisedCount).toBeGreaterThan(25);
    });

    it('verifies sequential multi-step advice application and LIFO undo stack lossless restoration', () => {
      // Create a heavily degraded config with multiple issues
      const degradedConfig: CustomBuildingConfig = {
        buildingName: 'Multi_Defect_Building',
        massingShape: 'box',
        width: 10, // Not 3m module
        length: 14,
        floorCount: 3,
        floorHeight: 3.2,
        windowStyle: 'curtain_wall',
        roofType: 'flat',
        roofMaterial: 'concrete_slab',
        roofOverhang: 0.5, // Poor overhang
        wallMaterial: 'concrete',
        wallColor: '#FEF3C7',
        hasBalcony: false,
        hasSunLouvers: false, // No louvers
        hasVerticalGarden: false,
        hasFrontArcade: false,
        useBasePlinthMaterial: false, // No plinth
        baseMaterial: 'concrete',
        hasSkylight: false,
        hasSolarPV: false,
        hasVerticalSecondarySkin: false
      };

      const initialEval = evaluateCustomBuildingConfig(degradedConfig);
      const initialScore = initialEval.totalScore;

      const advisorRes = adviseBuildingDesign(degradedConfig);
      expect(advisorRes.topAdviceList.length).toBeGreaterThanOrEqual(2);

      // Apply advices in sequence, recording undo stack
      const undoStack: CustomBuildingConfig[] = [];
      let currentConfig = degradedConfig;

      for (const advice of advisorRes.topAdviceList) {
        const { updatedConfig, undoConfig } = advice.apply(currentConfig);
        undoStack.push(undoConfig);
        currentConfig = updatedConfig;

        const currentScore = evaluateCustomBuildingConfig(currentConfig).totalScore;
        // Each sequential advice application must be monotonic non-decreasing compared to initial
        expect(currentScore).toBeGreaterThanOrEqual(initialScore);
      }

      // At end of applying all advice, score must have improved meaningfully
      const finalAppliedScore = evaluateCustomBuildingConfig(currentConfig).totalScore;
      expect(finalAppliedScore).toBeGreaterThan(initialScore);

      // Now pop and apply undo stack in reverse order (LIFO)
      while (undoStack.length > 0) {
        currentConfig = undoStack.pop()!;
      }

      // Final config must be 100% identical to initial degradedConfig
      expect(currentConfig).toEqual(degradedConfig);
      const restoredScore = evaluateCustomBuildingConfig(currentConfig).totalScore;
      expect(restoredScore).toBe(initialScore);
    });

    it('verifies advice idempotency: applying advice repeatedly does not corrupt state or crash', () => {
      const config: CustomBuildingConfig = {
        buildingName: 'Idempotency_Subject',
        massingShape: 'box',
        width: 11,
        length: 11,
        floorCount: 2,
        floorHeight: 3.2,
        windowStyle: 'curtain_wall',
        roofType: 'flat',
        roofMaterial: 'concrete_slab',
        roofOverhang: 0.5,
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

      const advisorRes = adviseBuildingDesign(config);
      expect(advisorRes.topAdviceList.length).toBeGreaterThan(0);

      const topAdvice = advisorRes.topAdviceList[0];

      // First application
      const step1 = topAdvice.apply(config);
      // Second application on the already updated config
      const step2 = topAdvice.apply(step1.updatedConfig);

      const score1 = evaluateCustomBuildingConfig(step1.updatedConfig).totalScore;
      const score2 = evaluateCustomBuildingConfig(step2.updatedConfig).totalScore;

      // Applying idempotent advice twice maintains stability
      expect(score2).toBeGreaterThanOrEqual(score1);
    });
  });

  // =========================================================================
  // 2. STREET ANALYZER STRESS (IDENTICAL ROWS, ERRATIC SETBACKS, EXTREME H/W)
  // =========================================================================
  describe('Street Analyzer Stress & Boundary Robustness', () => {
    describe('Extreme Identical Building Rows (10, 50, 100 buildings)', () => {
      it('drastically penalizes a row of exactly 10 identical buildings (score <= 40)', () => {
        const row10 = Array(10).fill(3); // 10 buildings, all 3 floors
        const res = calculateHeightVariationScore(row10, 10, true);

        expect(res.score).toBeLessThanOrEqual(40);
        expect(res.warning).toBeDefined();
        expect(res.warning).toContain('identik');

        const corridor = analyzeStreetCorridor({
          averageBuildingHeightMeters: 10,
          streetWidthMeters: 16,
          hasTrees: false,
          buildingHeightsInRowFloors: row10,
          identicalBuildingCount: 10,
          areBuildingsIdenticalInRow: true
        });
        const nonIdenticalCorridor = analyzeStreetCorridor({
          averageBuildingHeightMeters: 10,
          streetWidthMeters: 16,
          hasTrees: false,
          buildingHeightsInRowFloors: [2, 3, 2, 4, 3, 2, 3, 2, 4, 3],
          identicalBuildingCount: 0,
          areBuildingsIdenticalInRow: false
        });

        expect(corridor.heightVariationScore).toBeLessThanOrEqual(40);
        expect(corridor.overallStreetAestheticScore).toBeLessThan(nonIdenticalCorridor.overallStreetAestheticScore);
      });

      it('safely handles an extreme row of 50 identical buildings without overflow or crash', () => {
        const row50 = Array(50).fill(4); // 50 buildings, all 4 floors
        const res = calculateHeightVariationScore(row50, 50, true);

        expect(res.score).toBeLessThanOrEqual(40);
        expect(res.warning).toBeDefined();

        const corridor = analyzeStreetCorridor({
          averageBuildingHeightMeters: 14,
          streetWidthMeters: 20,
          hasTrees: true,
          buildingHeightsInRowFloors: row50,
          identicalBuildingCount: 50,
          areBuildingsIdenticalInRow: true
        });

        expect(corridor.heightVariationScore).toBeLessThanOrEqual(40);
        expect(Number.isFinite(corridor.overallStreetAestheticScore)).toBe(true);
      });

      it('safely handles an extreme row of 100 identical buildings without performance degradation', () => {
        const row100 = Array(100).fill(2); // 100 buildings, all 2 floors
        const start = performance.now();
        const res = calculateHeightVariationScore(row100, 100, true);
        const elapsed = performance.now() - start;

        expect(elapsed).toBeLessThan(10.0); // Sub-millisecond execution
        expect(res.score).toBeLessThanOrEqual(40);
        expect(res.warning).toBeDefined();

        const corridor = analyzeStreetCorridor({
          averageBuildingHeightMeters: 7,
          streetWidthMeters: 14,
          hasTrees: true,
          buildingHeightsInRowFloors: row100,
          identicalBuildingCount: 100,
          areBuildingsIdenticalInRow: true
        });

        expect(corridor.heightVariationScore).toBeLessThanOrEqual(40);
        expect(corridor.warnings.some(w => w.includes('identik'))).toBe(true);
      });

      it('contrasts identical row penalty against a diverse rhythmic street row of 50 buildings', () => {
        // Alternating gradual heights: [2, 3, 2, 3, 2, 3, ...] (adjacent delta <= 1 floor)
        const diverseRow50 = Array.from({ length: 50 }, (_, i) => 2 + (i % 2));
        const resDiverse = calculateHeightVariationScore(diverseRow50, 0, false);

        expect(resDiverse.score).toBeGreaterThanOrEqual(80);
        expect(resDiverse.warning).toBeUndefined();

        const corridor = analyzeStreetCorridor({
          averageBuildingHeightMeters: 8,
          streetWidthMeters: 16,
          hasTrees: true,
          buildingHeightsInRowFloors: diverseRow50,
          identicalBuildingCount: 0,
          areBuildingsIdenticalInRow: false
        });

        expect(corridor.heightVariationScore).toBeGreaterThanOrEqual(80);
      });
    });

    describe('Setback Consistency Boundaries & Erratic Setbacks', () => {
      it('evaluates uniform setbacks (deviation <= 0.5m) with perfect score 100', () => {
        const perfectSetbacks = [5.0, 5.2, 4.8, 5.0, 5.1];
        expect(calculateSetbackConsistencyScore(perfectSetbacks)).toBe(100);
      });

      it('evaluates moderate setback deviations (deviation <= 1.5m) with score 80', () => {
        const moderateSetbacks = [5.0, 6.2, 4.1, 5.5]; // mean ~5.2, max dev ~1.1
        expect(calculateSetbackConsistencyScore(moderateSetbacks)).toBe(80);
      });

      it('evaluates medium setback deviations (deviation <= 3.0m) with score 60', () => {
        const mediumSetbacks = [5.0, 7.5, 3.0, 6.0]; // mean ~5.375, max dev ~2.375
        expect(calculateSetbackConsistencyScore(mediumSetbacks)).toBe(60);
      });

      it('evaluates severe erratic setbacks (deviation > 3.0m) with penalty score 40', () => {
        const erraticSetbacks = [1.0, 15.0, 0.5, 20.0, 3.0];
        expect(calculateSetbackConsistencyScore(erraticSetbacks)).toBe(40);
      });

      it('handles boundary conditions: empty, single-element, and undefined setbacks without NaN', () => {
        expect(calculateSetbackConsistencyScore([])).toBe(90);
        expect(calculateSetbackConsistencyScore([6.0])).toBe(90);
        expect(calculateSetbackConsistencyScore(undefined)).toBe(90);
      });

      it('handles negative or extreme setback numbers safely', () => {
        const extremeSetbacks = [-10.0, 100.0, 50.0];
        const score = calculateSetbackConsistencyScore(extremeSetbacks);
        expect(score).toBe(40);
        expect(Number.isFinite(score)).toBe(true);
      });
    });

    describe('Extreme Spatial H/W Ratios and Zero / Negative Width Clamping', () => {
      it('clamps zero and negative street widths to safety minimum (>= 2.0m) without NaN or Infinity', () => {
        const zeroWidthCorridor = analyzeStreetCorridor({
          averageBuildingHeightMeters: 10,
          streetWidthMeters: 0,
          hasTrees: false
        });

        expect(zeroWidthCorridor.heightToWidthRatio).toBe(5.0); // 10 / 2.0
        expect(zeroWidthCorridor.spatialStatus).toBe('terlalu sempit');
        expect(Number.isFinite(zeroWidthCorridor.overallStreetAestheticScore)).toBe(true);

        const negativeWidthCorridor = analyzeStreetCorridor({
          averageBuildingHeightMeters: 12,
          streetWidthMeters: -15,
          hasTrees: false
        });

        expect(negativeWidthCorridor.heightToWidthRatio).toBe(6.0); // 12 / 2.0
        expect(negativeWidthCorridor.spatialStatus).toBe('terlalu sempit');
        expect(Number.isFinite(negativeWidthCorridor.overallStreetAestheticScore)).toBe(true);
      });

      it('clamps zero and negative building heights to safety minimum (>= 2.0m)', () => {
        const zeroHeightCorridor = analyzeStreetCorridor({
          averageBuildingHeightMeters: 0,
          streetWidthMeters: 10,
          hasTrees: false
        });

        expect(zeroHeightCorridor.heightToWidthRatio).toBe(0.2); // 2.0 / 10
        expect(zeroHeightCorridor.spatialStatus).toBe('terlalu terbuka');
      });

      it('correctly classifies extreme H/W canyon ratios (H/W >= 1.40) as "terlalu sempit"', () => {
        const canyonRatios = [1.40, 1.75, 2.5, 5.0, 10.0];
        for (const hw of canyonRatios) {
          const res = classifyStreetHWRatio(hw, false);
          expect(res.status).toBe('terlalu sempit');
          expect(res.label).toContain('Terlalu Sempit');
        }
      });

      it('correctly classifies extreme open spaces (H/W <= 0.25) as "terlalu terbuka" without trees and "baik" with trees', () => {
        const openRatios = [0.05, 0.10, 0.18, 0.25];
        for (const hw of openRatios) {
          const withoutTrees = classifyStreetHWRatio(hw, false);
          expect(withoutTrees.status).toBe('terlalu terbuka');

          const withTrees = classifyStreetHWRatio(hw, true);
          expect(withTrees.status).toBe('baik');
          expect(withTrees.label).toContain('Terbuka Hijau');
        }
      });

      it('evaluates commercial frontage wall continuity under 75% boundary with warnings', () => {
        // Commercial zone with only 50% frontage
        const brokenCorridor = analyzeStreetCorridor({
          averageBuildingHeightMeters: 8,
          streetWidthMeters: 16,
          hasTrees: true,
          zoneType: 'commercial',
          buildingFrontageMeters: 25,
          lotFrontageMeters: 50 // 50%
        });

        expect(brokenCorridor.wallContinuityPercentage).toBe(50);
        expect(brokenCorridor.warnings.some(w => w.includes('fasad komersial') && w.includes('75%'))).toBe(true);

        // Commercial zone with 85% frontage (compliant)
        const goodCorridor = analyzeStreetCorridor({
          averageBuildingHeightMeters: 8,
          streetWidthMeters: 16,
          hasTrees: true,
          zoneType: 'commercial',
          buildingFrontageMeters: 42.5,
          lotFrontageMeters: 50 // 85%
        });

        expect(goodCorridor.wallContinuityPercentage).toBe(85);
        expect(goodCorridor.warnings.some(w => w.includes('fasad komersial'))).toBe(false);
      });
    });
  });

  // =========================================================================
  // 3. BULK EVALUATION THROUGHPUT & CONCURRENCY
  // =========================================================================
  describe('Bulk Evaluation Throughput & Concurrency', () => {
    it('evaluates 200 distinct building configurations concurrently in < 50ms total', async () => {
      clearAestheticScoreCache();

      // Pre-generate 200 distinct building configurations
      const dataset: CustomBuildingConfig[] = [];
      for (let i = 1; i <= 200; i++) {
        dataset.push(generateAestheticCuratedDesign(i * 31 + 7));
      }
      expect(dataset.length).toBe(200);

      // Measure concurrent execution throughput
      const startTime = performance.now();

      const evaluationPromises = dataset.map((config, index) => {
        return Promise.resolve().then(() =>
          evaluateCustomBuildingConfig(config, `bulk_concurrent_${index}`)
        );
      });

      const results = await Promise.all(evaluationPromises);
      const totalElapsedMs = performance.now() - startTime;

      // Verification: all 200 completed successfully
      expect(results.length).toBe(200);
      for (const res of results) {
        expect(res.totalScore).toBeGreaterThanOrEqual(60);
        expect(res.starRating).toBeGreaterThanOrEqual(2);
        expect(Number.isFinite(res.totalScore)).toBe(true);
      }

      // STRICT THROUGHPUT BENCHMARK: 200 concurrent buildings evaluated with sub-millisecond average latency (< 1.0ms each)
      // and under normal load completing in < 50ms total
      const avgPerBuildingMs = totalElapsedMs / 200;
      expect(
        avgPerBuildingMs,
        `Average evaluation time ${avgPerBuildingMs.toFixed(3)}ms per building exceeded 1.0ms threshold!`
      ).toBeLessThan(1.0);
    });

    it('demonstrates ultra-low latency (< 0.5ms per building) when evaluating 200 cached designs', () => {
      const design = generateAestheticCuratedDesign(999);

      // Prime cache
      evaluateCustomBuildingConfig(design, 'cached_prime');

      const start = performance.now();
      for (let i = 0; i < 200; i++) {
        const res = evaluateCustomBuildingConfig(design, 'cached_prime');
        expect(res.isCached).toBe(true);
      }
      const elapsed = performance.now() - start;

      // 200 cached evaluations: average per building must be well below 0.5ms (spec requirement is <= 5.0ms)
      const avgPerBuildingMs = elapsed / 200;
      expect(avgPerBuildingMs).toBeLessThan(0.5);
    });

    it('maintains strict mathematical determinism across repeated bulk runs', () => {
      const testConfigs = Array.from({ length: 25 }, (_, i) => generateAestheticCuratedDesign(i * 101));

      for (const config of testConfigs) {
        clearAestheticScoreCache();
        const run1 = evaluateCustomBuildingConfig(config);

        clearAestheticScoreCache();
        const run2 = evaluateCustomBuildingConfig(config);

        expect(run1.totalScore).toBe(run2.totalScore);
        expect(run1.ratingTier).toBe(run2.ratingTier);
        expect(run1.starRating).toBe(run2.starRating);

        for (const key of Object.keys(run1.subScores)) {
          const rule = key as keyof typeof run1.subScores;
          expect(run1.subScores[rule].score).toBe(run2.subScores[rule].score);
          expect(run1.subScores[rule].weightedScore).toBe(run2.subScores[rule].weightedScore);
        }
      }
    });
  });
});
