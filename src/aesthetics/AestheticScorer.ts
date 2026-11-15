/**
 * AestheticScorer.ts
 *
 * Mesin Kalkulasi Skor Estetika Arscity (A1 s/d A10)
 * Menghitung sub-skor (0-100) dan skor terbobot total (0-100).
 *
 * Persyaratan Mutlak:
 * - Kategori rating: 0-59 "Perlu diperbaiki" (1 bintang), 60-79 "Baik" (2 bintang), 80-100 "Sangat baik" (3 bintang).
 * - Kinerja memoized: waktu eksekusi <= 5 ms per bangunan (cache hit < 0.1 ms).
 * - DILARANG MEMAKSAKAN ANGKA RASIO EMAS (GOLDEN RATIO).
 */

import {
  AestheticRuleId,
  AESTHETIC_RULE_WEIGHTS,
  AESTHETIC_NUMERICAL_BOUNDS
} from './AestheticRules';
import {
  BuildingAestheticFeatures,
  FacadeSideFeature,
  extractBuildingAestheticFeatures,
  extractFromCustomBuilding
} from './FacadeFeatures';
import { CustomBuildingConfig } from '../buildings/CustomBuildingValidator';
import { CustomBuilding } from '../buildings/CustomBuildingModel';

export type StarRating = 1 | 2 | 3;
export type AestheticRatingTier = 'Perlu diperbaiki' | 'Baik' | 'Sangat baik';

export interface AestheticSubScore {
  ruleId: AestheticRuleId;
  name: string;
  weight: number;
  score: number;       // 0 s/d 100
  weightedScore: number; // score * (weight / 100)
  warnings: string[];
  recommendations: string[];
}

export interface AestheticEvaluationResult {
  buildingId: string;
  totalScore: number;         // 0 s/d 100 bulat
  ratingTier: AestheticRatingTier;
  starRating: StarRating;
  subScores: Record<AestheticRuleId, AestheticSubScore>;
  warnings: string[];
  recommendations: string[];
  executionTimeMs: number;
  isCached: boolean;
}

export interface ContextualEnvironmentOptions {
  streetHWRatio?: number;
  streetType?: 'residential' | 'commercial';
  wallContinuityPct?: number;
  rowIdenticalCount?: number;
  streetHasTrees?: boolean;
  adjacentHeightDeltaFloors?: number;
  isNearWaterBody?: boolean;
  hasRiverSetbackViolation?: boolean;
  hasEastWestTrees?: boolean;
  treeCanopyWindowCoveragePct?: number;
}

/**
 * Cache memoization untuk hasil evaluasi estetika.
 */
interface CacheEntry {
  hash: string;
  result: AestheticEvaluationResult;
  timestamp: number;
}

const aestheticScoreCache = new Map<string, CacheEntry>();
const CACHE_MAX_ENTRIES = 500;

/**
 * Membuat hash deterministik dari fitur bangunan untuk memoization.
 */
function createFeaturesHash(
  features: BuildingAestheticFeatures,
  envOptions?: ContextualEnvironmentOptions
): string {
  const f = features;
  const w = f.sides.W;
  const s = f.sides.S;
  const envKey = envOptions
    ? `${envOptions.streetHWRatio || 0}-${envOptions.rowIdenticalCount || 0}-${envOptions.streetHasTrees ? 1 : 0}`
    : 'noenv';

  return [
    f.buildingId,
    f.width,
    f.length,
    f.floorCount,
    f.floorHeight,
    f.roofType,
    f.roofOverhang,
    f.overallWWR.toFixed(2),
    w.wwr.toFixed(2),
    w.hasVerticalLouvers ? 1 : 0,
    s.centerDeviation.toFixed(3),
    s.isRandomScattered ? 1 : 0,
    s.bayWidthCV.toFixed(3),
    s.windowSizeClasses.length,
    f.maxAccentPercentage.toFixed(2),
    f.allAccentHues.length,
    envKey
  ].join('|');
}

/**
 * Evaluator Sub-skor A1: Keseimbangan Visual (Bobot: 8)
 * d = |cx - center| / width.
 * Skor 100 jika d <= 0.05, turun linear ke 0 pada d = 0.25.
 */
function evaluateA1_VisualBalance(features: BuildingAestheticFeatures): AestheticSubScore {
  const weight = AESTHETIC_RULE_WEIGHTS.A1;
  const warnings: string[] = [];
  const recommendations: string[] = [];

  // Fokus utama pada fasad depan (Selatan/Utara) dan rata-rata
  const primarySide = features.sides.S || features.sides.N;
  const d = primarySide.centerDeviation;

  let score = 100;
  if (d <= AESTHETIC_NUMERICAL_BOUNDS.maxCenterDeviationTolerance) {
    score = 100;
  } else if (d >= AESTHETIC_NUMERICAL_BOUNDS.unbalancedCenterDeviationCutoff) {
    score = 0;
    warnings.push(
      `Komposisi fasad tidak seimbang secara visual (deviasi pusat massa ${(d * 100).toFixed(1)}%).`
    );
    recommendations.push('Seimbangkan penempatan bukaan dan elemen masif terhadap sumbu tengah fasad.');
  } else {
    // Penurunan linear antara 0.05 s/d 0.25
    const span = AESTHETIC_NUMERICAL_BOUNDS.unbalancedCenterDeviationCutoff - AESTHETIC_NUMERICAL_BOUNDS.maxCenterDeviationTolerance;
    const progress = (d - AESTHETIC_NUMERICAL_BOUNDS.maxCenterDeviationTolerance) / span;
    score = Math.round(100 * (1 - progress));
    if (score < 70) {
      warnings.push(`Pusat gravitasi visual agak condong dari sumbu tengah (deviasi ${(d * 100).toFixed(1)}%).`);
      recommendations.push('Geser bukaan atau tambahkan aksen penyeimbang di sisi yang lebih ringan.');
    }
  }

  score = Math.max(0, Math.min(100, score));
  return {
    ruleId: 'A1',
    name: 'Keseimbangan Visual',
    weight,
    score,
    weightedScore: (score * weight) / 100,
    warnings,
    recommendations
  };
}

/**
 * Evaluator Sub-skor A2: Ritme & Pengelompokan (Bobot: 10)
 * Modul 3.0 m, CV bay <= 0.10 atau A-B-A, max 3 kelas ukuran jendela, jarak bukaan teratur.
 */
function evaluateA2_RhythmAndGrouping(features: BuildingAestheticFeatures): AestheticSubScore {
  const weight = AESTHETIC_RULE_WEIGHTS.A2;
  const warnings: string[] = [];
  const recommendations: string[] = [];
  const side = features.sides.S || features.sides.N;

  let bayScore = 40;
  if (side.bayWidthCV <= AESTHETIC_NUMERICAL_BOUNDS.maxBayWidthCV || side.isABApattern) {
    bayScore = 40;
  } else if (side.bayWidthCV <= 0.20) {
    bayScore = 25;
  } else {
    bayScore = 10;
    warnings.push('Irama bentang fasad (bay) tidak beraturan (CV > 0.20).');
    recommendations.push('Gunakan modul bentang seragam 3,0 m atau pola ritmik A-B-A.');
  }

  let windowClassScore = 35;
  const classCount = side.windowSizeClasses.length;
  if (classCount <= 2) {
    windowClassScore = 35;
  } else if (classCount === 3) {
    windowClassScore = 30;
  } else if (classCount === 4) {
    windowClassScore = 15;
    warnings.push('Terlalu banyak variasi ukuran jendela (4 kelas ukuran).');
    recommendations.push('Batasi maksimal 3 kelas ukuran jendela untuk menjaga keteraturan visual.');
  } else {
    // 5 atau lebih ukuran jendela -> penalti berat
    windowClassScore = 0;
    warnings.push(`Variasi ukuran jendela berlebihan (${classCount} kelas ukuran berbeda).`);
    recommendations.push('Sederhanakan bukaan menjadi 2-3 kelas ukuran terstandarisasi.');
  }

  let spacingScore = 25;
  if (side.intraGroupSpacingMaxRatio <= AESTHETIC_NUMERICAL_BOUNDS.intraGroupSpacingMaxFactor &&
      side.interGroupSpacingMinRatio >= AESTHETIC_NUMERICAL_BOUNDS.interGroupSpacingMinFactor) {
    spacingScore = 25;
  } else {
    spacingScore = 15;
  }

  // Penalti jika jendela tersebar acak
  let scatterPenalty = 0;
  if (side.isRandomScattered) {
    scatterPenalty = 45;
    warnings.push('Jendela tersebar acak tanpa garis irama yang jelas.');
    recommendations.push('Susun posisi jendela sejajar grid horizontal dan vertikal.');
  }

  let totalScore = Math.max(0, Math.min(100, bayScore + windowClassScore + spacingScore - scatterPenalty));

  return {
    ruleId: 'A2',
    name: 'Ritme & Pengelompokan',
    weight,
    score: totalScore,
    weightedScore: (totalScore * weight) / 100,
    warnings,
    recommendations
  };
}

/**
 * Evaluator Sub-skor A3: Hierarki & Titik Fokus (Bobot: 10)
 * Tepat 1 elemen dominan (>= 1.5x sekunder) + 0-2 sekunder. Pintu masuk terbaca jelas.
 */
function evaluateA3_HierarchyAndFocalPoint(features: BuildingAestheticFeatures): AestheticSubScore {
  const weight = AESTHETIC_RULE_WEIGHTS.A3;
  const warnings: string[] = [];
  const recommendations: string[] = [];
  const side = features.sides.S || features.sides.N;

  let dominantScore = 0;
  if (side.dominantElement) {
    dominantScore = 40;
  } else {
    dominantScore = 15;
    recommendations.push('Tambahkan satu elemen arsitektur utama sebagai titik tangkap pandang (focal point).');
  }

  let secondaryScore = 0;
  const secondaryCount = side.secondaryElements.length;
  if (secondaryCount >= 0 && secondaryCount <= AESTHETIC_NUMERICAL_BOUNDS.maxSecondaryElements) {
    secondaryScore = 25;
  } else {
    secondaryScore = 10;
  }

  // Peringatan >= 4 elemen penekanan setara
  if (side.equalEmphasisCount >= AESTHETIC_NUMERICAL_BOUNDS.excessiveEmphasisThreshold) {
    dominantScore = Math.max(0, dominantScore - 20);
    warnings.push('Terlalu banyak elemen bersaing dengan penekanan setara (tidak ada hierarki visual yang jelas).');
    recommendations.push('Pilih satu elemen utama dan redam elemen lain menjadi latar belakang.');
  }

  let entranceScore = 0;
  if (side.hasLegibleEntrance) {
    entranceScore = 35;
  } else {
    entranceScore = 10;
    warnings.push('Posisi pintu masuk utama kurang tegas dan sulit diidentifikasi dari luar.');
    recommendations.push('Pertegas pintu masuk utama dengan kanopi peneduh, portal, atau trap undakan.');
  }

  const score = Math.max(0, Math.min(100, dominantScore + secondaryScore + entranceScore));

  return {
    ruleId: 'A3',
    name: 'Hierarki & Titik Fokus',
    weight,
    score,
    weightedScore: (score * weight) / 100,
    warnings,
    recommendations
  };
}

/**
 * Evaluator Sub-skor A4: Proporsi & Skala Manusia (Bobot: 12)
 * Modul 3.0 m, rasio rasional (3:2, 4:3, 5:8), jendela 1.0-2.0, tinggi lantai 2.8-4.2 m, plinth 0.3-0.6 m.
 * DILARANG MEMAKSAKAN ANGKA RASIO EMAS (GOLDEN RATIO)!
 */
function evaluateA4_ProportionAndHumanScale(features: BuildingAestheticFeatures): AestheticSubScore {
  const weight = AESTHETIC_RULE_WEIGHTS.A4;
  const warnings: string[] = [];
  const recommendations: string[] = [];

  let moduleScore = 0;
  if (features.sides.S.conformsToModule3m) {
    moduleScore = 30;
  } else {
    moduleScore = 15;
    recommendations.push('Sesuaikan dimensi lebar fasad dengan modul struktural kelipatan 1,5 m atau 3,0 m.');
  }

  let rationalRatioScore = 25;
  if (features.sides.S.hasRationalRatio) {
    rationalRatioScore = 25;
  } else {
    rationalRatioScore = 15;
  }

  let windowAspectScore = 20;
  const aspects = features.sides.S.windowAspectRatios;
  const allAspectsValid = aspects.length > 0 && aspects.every(
    a => a >= AESTHETIC_NUMERICAL_BOUNDS.windowAspectMin && a <= AESTHETIC_NUMERICAL_BOUNDS.windowAspectMax
  );
  if (allAspectsValid) {
    windowAspectScore = 20;
  } else {
    windowAspectScore = 10;
    recommendations.push('Proporsi tinggi terhadap lebar jendela idealnya berkisar antara 1,00 hingga 2,00.');
  }

  let floorHeightScore = 0;
  if (features.floorHeight >= AESTHETIC_NUMERICAL_BOUNDS.floorHeightMinMeters &&
      features.floorHeight <= AESTHETIC_NUMERICAL_BOUNDS.floorHeightMaxMeters) {
    floorHeightScore = 15;
  } else {
    floorHeightScore = 5;
    warnings.push(`Tinggi lantai ${features.floorHeight.toFixed(2)} m di luar standar ergonomis tropis (2,80 - 4,20 m).`);
  }

  let plinthScore = 0;
  const plinth = features.sides.S.plinthHeight;
  if (plinth >= AESTHETIC_NUMERICAL_BOUNDS.plinthHeightMinMeters &&
      plinth <= AESTHETIC_NUMERICAL_BOUNDS.plinthHeightMaxMeters) {
    plinthScore = 10;
  } else if (plinth > 0) {
    plinthScore = 6;
  } else {
    plinthScore = 4;
  }

  const score = Math.max(0, Math.min(100, moduleScore + rationalRatioScore + windowAspectScore + floorHeightScore + plinthScore));

  return {
    ruleId: 'A4',
    name: 'Proporsi & Skala Manusia',
    weight,
    score,
    weightedScore: (score * weight) / 100,
    warnings,
    recommendations
  };
}

/**
 * Evaluator Sub-skor A5: Palet Warna & Material (Bobot: 12)
 * Pola 60-30-10 toleransi ~10%, aksen maksimal 12%, maksimal 3 material utama.
 * 5 warna aksen besar (> 25%) membuat skor palet < 50.
 */
function evaluateA5_PaletteAndMaterials(features: BuildingAestheticFeatures): AestheticSubScore {
  const weight = AESTHETIC_RULE_WEIGHTS.A5;
  const warnings: string[] = [];
  const recommendations: string[] = [];

  const side = features.sides.S;
  const dominantPct = side.dominantColorPercentage;
  const secondaryPct = side.secondaryColorPercentage;
  const accentPct = Math.max(side.accentColorPercentage, features.maxAccentPercentage);
  const accentHues = features.allAccentHues;

  let distributionScore = 40;
  const dominantDelta = Math.abs(dominantPct - AESTHETIC_NUMERICAL_BOUNDS.paletteDominantTarget);
  const secondaryDelta = Math.abs(secondaryPct - AESTHETIC_NUMERICAL_BOUNDS.paletteSecondaryTarget);

  if (dominantDelta <= AESTHETIC_NUMERICAL_BOUNDS.paletteTolerance &&
      secondaryDelta <= AESTHETIC_NUMERICAL_BOUNDS.paletteTolerance) {
    distributionScore = 40;
  } else {
    distributionScore = 20;
    recommendations.push('Terapkan aturan harmoni warna 60-30-10 (60% warna dominan, 30% sekunder, 10% aksen).');
  }

  let accentScore = 35;
  if (accentPct <= AESTHETIC_NUMERICAL_BOUNDS.maxAccentPercentage && accentHues.length <= 1) {
    accentScore = 35;
  } else if (accentPct <= 0.18 && accentHues.length <= 2) {
    accentScore = 20;
    warnings.push(`Porsi warna aksen (${(accentPct * 100).toFixed(1)}%) melebihi batas anjuran 12%.`);
  } else {
    // Pelanggaran berat jika aksen berlebih atau banyak warna aksen
    accentScore = 5;
    warnings.push(`Proporsi warna aksen terlalu dominan (${(accentPct * 100).toFixed(1)}%) dan mengaburkan harmoni bangunan.`);
    recommendations.push('Batasi warna aksen kontras maksimal 10-12% dan gunakan maksimal 1 rona aksen.');
  }

  // Material limit
  let materialScore = 25;
  const matCount = features.primaryMaterials.length;
  if (matCount <= AESTHETIC_NUMERICAL_BOUNDS.maxPrimaryMaterials) {
    materialScore = 25;
  } else if (matCount === 4) {
    materialScore = 15;
    warnings.push('Penggunaan 4 material berbeda mulai menimbulkan kesan visual yang terpecah.');
  } else {
    materialScore = 5;
    warnings.push(`Terlalu banyak kombinasi material (${matCount} material).`);
    recommendations.push('Sederhanakan kombinasi selubung bangunan menjadi maksimal 3 material utama.');
  }

  // Penalti khusus jika ada banyak aksen besar (> 25% aksen dengan >= 3 hue)
  let heavyPenalty = 0;
  if (accentPct > AESTHETIC_NUMERICAL_BOUNDS.heavyAccentPenaltyThreshold || accentHues.length >= 3) {
    if (accentHues.length >= 4 || accentPct >= 0.25) {
      heavyPenalty = 55; // Menjamin skor jatuh < 50
    } else {
      heavyPenalty = 30;
    }
  }

  let score = Math.max(0, Math.min(100, distributionScore + accentScore + materialScore - heavyPenalty));

  return {
    ruleId: 'A5',
    name: 'Palet Warna & Material',
    weight,
    score,
    weightedScore: (score * weight) / 100,
    warnings,
    recommendations
  };
}

/**
 * Evaluator Sub-skor A6: Kompleksitas Terkendali (Bobot: 8)
 * Jumlah jenis elemen ideal 4-7, > 9 penalti. Jendela acak dipenalti.
 */
function evaluateA6_ControlledComplexity(features: BuildingAestheticFeatures): AestheticSubScore {
  const weight = AESTHETIC_RULE_WEIGHTS.A6;
  const warnings: string[] = [];
  const recommendations: string[] = [];

  const side = features.sides.S;
  const elementCount = side.elementTypesCount;

  let elementScore = 60;
  if (elementCount >= AESTHETIC_NUMERICAL_BOUNDS.elementTypesIdealMin &&
      elementCount <= AESTHETIC_NUMERICAL_BOUNDS.elementTypesIdealMax) {
    elementScore = 60; // Ideal (4-7 jenis elemen)
  } else if (elementCount === 3 || elementCount === 8) {
    elementScore = 40;
  } else if (elementCount > AESTHETIC_NUMERICAL_BOUNDS.elementTypesMaxLimit) {
    elementScore = 15;
    warnings.push(`Fasad memiliki variasi jenis elemen berlebih (${elementCount} jenis), memicu kejenuhan visual.`);
    recommendations.push('Kurangi variasi ornamen dan elemen tempelan untuk mencapai tampilan yang lebih tenang.');
  } else {
    // Terlalu monoton (< 3)
    elementScore = 30;
    recommendations.push('Tambahkan artikulasi arsitektural (misal: kanopi, kisi peneduh, atau plinth) untuk memperkaya karakter.');
  }

  let regularityScore = 40;
  let chaosPenalty = 0;
  if (side.isRandomScattered) {
    regularityScore = 0;
    chaosPenalty = 20;
    warnings.push('Penempatan bukaan tanpa grid keteraturan meningkatkan kekacauan perseptual fasad.');
    recommendations.push('Atur peletakan jendela dalam lajur kolom dan baris yang jelas.');
  }

  if (side.windowSizeClasses && side.windowSizeClasses.length >= 5) {
    chaosPenalty += 15;
    warnings.push(`Variasi ukuran jendela (${side.windowSizeClasses.length} kelas) melebihi batas kontrol kompleksitas visual.`);
  }

  const score = Math.max(0, Math.min(100, elementScore + regularityScore - chaosPenalty));

  return {
    ruleId: 'A6',
    name: 'Kompleksitas Terkendali',
    weight,
    score,
    weightedScore: (score * weight) / 100,
    warnings,
    recommendations
  };
}

/**
 * Evaluator Sub-skor A7: Adaptasi Iklim Tropis (Bobot: 22 - Tertinggi)
 * Kaca terlindung 10:00-15:00 WIB >= 70%.
 * Peneduh horizontal N/S, sirip vertikal E/W.
 * WWR Barat max 20% kecuali bersirip. WWR 60% barat tanpa peneduh memicu peringatan & skor A7 < 50.
 * Atap tropis 30-35 / Joglo 45-50 / dak dengan parapet & drainase.
 */
function evaluateA7_TropicalClimate(features: BuildingAestheticFeatures): AestheticSubScore {
  const weight = AESTHETIC_RULE_WEIGHTS.A7;
  const warnings: string[] = [];
  const recommendations: string[] = [];

  const westSide = features.sides.W;
  const northSide = features.sides.N;
  const southSide = features.sides.S;

  // 1. Perlindungan Kaca Sisi Barat (Titik paling rawan radiasi panas sore di Indonesia)
  let westProtectionScore = 35;
  const isWestGlazingHeavy = westSide.wwr > AESTHETIC_NUMERICAL_BOUNDS.wwrMaxEastWestWithoutLouvers;
  const hasWestShading = westSide.hasVerticalLouvers || westSide.hasSecondarySkin;

  if (westSide.wwr >= AESTHETIC_NUMERICAL_BOUNDS.wwrSevereThreshold && !hasWestShading) {
    // Skenario 4: WWR 60% di barat tanpa peneduh -> skor jatuh drastis
    westProtectionScore = 0;
    warnings.push(
      `Peringatan Kritis Tropis: Bukaan kaca sisi barat ${(westSide.wwr * 100).toFixed(0)}% tanpa kisi peneduh menyebabkan panas radiasi sore ekstrem.`
    );
    recommendations.push('Pasang sirip penangkal sinar matahari vertikal (vertical louvers) atau secondary skin di sisi barat.');
  } else if (isWestGlazingHeavy && !hasWestShading) {
    westProtectionScore = 10;
    warnings.push(`WWR sisi barat ${(westSide.wwr * 100).toFixed(0)}% melampaui batas aman 20% tanpa peneduh vertikal.`);
    recommendations.push('Perkecil bukaan kaca barat atau pasang sun louvers vertikal.');
  } else if (hasWestShading) {
    westProtectionScore = 35;
  } else {
    // Bukaan kaca kecil <= 20%
    westProtectionScore = 30;
  }

  // 2. Perlindungan Fasad Utara dan Selatan (Peneduh Horizontal / Overhang)
  let northSouthProtectionScore = 25;
  const nsWwr = Math.max(northSide.wwr, southSide.wwr);
  const hasNsOverhang = features.roofOverhang >= AESTHETIC_NUMERICAL_BOUNDS.minTropicalEaveOverhangMeters;

  if (hasNsOverhang && nsWwr <= AESTHETIC_NUMERICAL_BOUNDS.wwrMaxNorthSouth) {
    northSouthProtectionScore = 25;
  } else if (hasNsOverhang) {
    northSouthProtectionScore = 18;
  } else {
    northSouthProtectionScore = 10;
    warnings.push(`Teritisan atap ${features.roofOverhang.toFixed(2)} m terlalu sempit untuk melindungi bukaan dari tampias hujan lebat dan terik utara-selatan.`);
    recommendations.push('Perlebar teritisan atap minimal 0,80 m hingga 1,20 m.');
  }

  // 3. Ventilasi Silang (Cross Ventilation)
  let ventilationScore = 15;
  if (features.hasCrossVentilation) {
    ventilationScore = 15;
  } else {
    ventilationScore = 5;
    warnings.push('Bangunan berisiko mengalami akumulasi panas dalam ruang karena minim ventilasi silang.');
    recommendations.push('Sediakan bukaan udara pada minimal dua sisi fasad yang berseberangan.');
  }

  // 4. Kemiringan dan Tipe Atap Tropis
  let roofScore = 15;
  const rType = features.roofType;
  const pitch = features.roofPitchAngle;

  if (rType === 'joglo') {
    if (pitch >= AESTHETIC_NUMERICAL_BOUNDS.roofPitchJogloBrunjungMinDeg &&
        pitch <= AESTHETIC_NUMERICAL_BOUNDS.roofPitchJogloBrunjungMaxDeg) {
      roofScore = 15;
    } else {
      roofScore = 10;
    }
  } else if (rType === 'limasan' || rType === 'gable') {
    if (pitch >= AESTHETIC_NUMERICAL_BOUNDS.roofPitchPelanaMinDeg &&
        pitch <= AESTHETIC_NUMERICAL_BOUNDS.roofPitchPelanaMaxDeg) {
      roofScore = 15;
    } else {
      roofScore = 10;
    }
  } else if (rType === 'flat') {
    // Dak datar boleh asal ada sistem teritisan dan drainase yang memadai
    roofScore = 12;
  } else {
    roofScore = 10;
  }

  // 5. Orientasi Sumbu Panjang Massa
  let orientationScore = 10;
  if (features.longAxisOrientation === 'N-S') {
    orientationScore = 10; // Ideal di Indonesia: meminimalkan bidang panas timur-barat
  } else if (features.longAxisOrientation === 'square') {
    orientationScore = 8;
  } else {
    orientationScore = 5; // Sumbu panjang timur-barat menangkap lebih banyak radiasi matahari
    recommendations.push('Orientasikan sumbu panjang bangunan membujur utara-selatan jika memungkinkan.');
  }

  let totalScore = westProtectionScore + northSouthProtectionScore + ventilationScore + roofScore + orientationScore;

  // Penalti khusus jika barat telanjang kaca masif (Skenario 4)
  if (westSide.wwr >= 0.50 && !hasWestShading) {
    totalScore = Math.min(45, totalScore - 30);
  }

  const score = Math.max(0, Math.min(100, totalScore));

  return {
    ruleId: 'A7',
    name: 'Adaptasi Iklim Tropis',
    weight,
    score,
    weightedScore: (score * weight) / 100,
    warnings,
    recommendations
  };
}

/**
 * Evaluator Sub-skor A8: Detail Skala Manusia Lantai Dasar (Bobot: 8)
 * Lantai dasar minimal 3 elemen setinggi mata, dinding masif kosong > 8 m dipenalti.
 */
function evaluateA8_HumanScaleDetails(features: BuildingAestheticFeatures): AestheticSubScore {
  const weight = AESTHETIC_RULE_WEIGHTS.A8;
  const warnings: string[] = [];
  const recommendations: string[] = [];

  const side = features.sides.S;
  const eyeCount = side.eyeLevelElementsCount;

  let eyeLevelScore = 60;
  if (eyeCount >= AESTHETIC_NUMERICAL_BOUNDS.minEyeLevelElementsCount) {
    eyeLevelScore = 60;
  } else if (eyeCount === 2) {
    eyeLevelScore = 38;
    recommendations.push('Tambahkan plinth batu alam atau kanopi di lantai dasar untuk menyapa pejalan kaki.');
  } else {
    eyeLevelScore = 15;
    warnings.push('Lantai dasar kurang interaktif dan terkesan kaku bagi pejalan kaki (skala 5 km/jam Jan Gehl).');
    recommendations.push('Tambahkan minimal 3 elemen detail setinggi mata (portal, kanopi, plinth, jendela, atau tanaman).');
  }

  let blankWallScore = 40;
  if (side.maxContinuousBlankWallMeters <= AESTHETIC_NUMERICAL_BOUNDS.maxContinuousBlankWallMeters) {
    blankWallScore = 40;
  } else {
    blankWallScore = 10;
    warnings.push(`Dinding masif tanpa artikulasi sepanjang ${side.maxContinuousBlankWallMeters.toFixed(1)} m (> 8 m) menciptakan zona mati di tepi jalan.`);
    recommendations.push('Pecah bidang dinding masif dengan bukaan, roster kerawangan, atau tekstur material.');
  }

  const score = Math.max(0, Math.min(100, eyeLevelScore + blankWallScore));

  return {
    ruleId: 'A8',
    name: 'Detail Skala Manusia',
    weight,
    score,
    weightedScore: (score * weight) / 100,
    warnings,
    recommendations
  };
}

/**
 * Evaluator Sub-skor A9: Konteks Koridor Jalan (Bobot: 5)
 */
function evaluateA9_StreetContext(
  features: BuildingAestheticFeatures,
  envOptions?: ContextualEnvironmentOptions
): AestheticSubScore {
  const weight = AESTHETIC_RULE_WEIGHTS.A9;
  const warnings: string[] = [];
  const recommendations: string[] = [];

  if (!envOptions) {
    // Default jika dievaluasi mandiri di Studio CAD
    return {
      ruleId: 'A9',
      name: 'Konteks Koridor Jalan',
      weight,
      score: 85,
      weightedScore: (85 * weight) / 100,
      warnings,
      recommendations
    };
  }

  let score = 85;

  // Rasio H/W
  if (envOptions.streetHWRatio !== undefined) {
    const hw = envOptions.streetHWRatio;
    if (hw >= AESTHETIC_NUMERICAL_BOUNDS.streetHWCanyonThreshold) {
      score -= 30;
      warnings.push(`Rasio tinggi bangunan terhadap lebar jalan H/W (${hw.toFixed(2)}) terlalu sempit (efek urban canyon).`);
    } else if (hw <= AESTHETIC_NUMERICAL_BOUNDS.streetHWTooOpenThreshold && !envOptions.streetHasTrees) {
      score -= 35;
      warnings.push(`Rasio jalan H/W (${hw.toFixed(2)}) tanpa pepohonan terlalu terbuka dan kehilangan batas ruang manusia.`);
    }
  }

  // Deretan identik beruntun
  if (envOptions.rowIdenticalCount && envOptions.rowIdenticalCount >= AESTHETIC_NUMERICAL_BOUNDS.identicalRowPenaltyCount) {
    score -= 40;
    warnings.push(`Deretan ${envOptions.rowIdenticalCount} bangunan identik menurunkan kualitas ritme dan variasi visual jalan.`);
    recommendations.push('Berikan sedikit variasi material, warna aksen, atau artikulasi atap antar unit berderet.');
  }

  // Kontinuitas dinding komersial
  if (envOptions.streetType === 'commercial' && envOptions.wallContinuityPct !== undefined) {
    if (envOptions.wallContinuityPct < AESTHETIC_NUMERICAL_BOUNDS.minCommercialWallContinuity) {
      score -= 15;
    }
  }

  score = Math.max(0, Math.min(100, score));

  return {
    ruleId: 'A9',
    name: 'Konteks Koridor Jalan',
    weight,
    score,
    weightedScore: (score * weight) / 100,
    warnings,
    recommendations
  };
}

/**
 * Evaluator Sub-skor A10: Integrasi Lansekap (Bobot: 5)
 */
function evaluateA10_Landscape(
  features: BuildingAestheticFeatures,
  envOptions?: ContextualEnvironmentOptions
): AestheticSubScore {
  const weight = AESTHETIC_RULE_WEIGHTS.A10;
  const warnings: string[] = [];
  const recommendations: string[] = [];

  if (!envOptions) {
    return {
      ruleId: 'A10',
      name: 'Integrasi Lansekap',
      weight,
      score: 85,
      weightedScore: (85 * weight) / 100,
      warnings,
      recommendations
    };
  }

  let score = 85;

  if (envOptions.hasRiverSetbackViolation) {
    score = 0;
    warnings.push('Pelanggaran Garis Sempadan Sungai (GSS): Bangunan atau perkerasan melanggar sempadan sempadan air.');
    recommendations.push('Mundurkan tapak bangunan minimal 10 meter dari tepi sempadan air/sungai.');
  }

  if (envOptions.treeCanopyWindowCoveragePct &&
      envOptions.treeCanopyWindowCoveragePct > AESTHETIC_NUMERICAL_BOUNDS.maxTreeCanopyWindowCoveragePct) {
    score -= 20;
    warnings.push('Tajuk pohon terlalu lebat dan menutupi lebih dari 50% bukaan jendela.');
  }

  if (envOptions.hasEastWestTrees) {
    score = Math.min(100, score + 15);
  }

  score = Math.max(0, Math.min(100, score));

  return {
    ruleId: 'A10',
    name: 'Integrasi Lansekap',
    weight,
    score,
    weightedScore: (score * weight) / 100,
    warnings,
    recommendations
  };
}

/**
 * Evaluator Utama: Menghitung total skor estetika bangunan (A1 s/d A10).
 * Menggunakan memoization deterministik untuk performa <= 5 ms.
 */
export function evaluateBuildingAesthetics(
  features: BuildingAestheticFeatures,
  envOptions?: ContextualEnvironmentOptions
): AestheticEvaluationResult {
  const startTime = performance.now();
  const hash = createFeaturesHash(features, envOptions);

  // Cek cache
  const cached = aestheticScoreCache.get(hash);
  if (cached) {
    const elapsed = performance.now() - startTime;
    return {
      ...cached.result,
      executionTimeMs: elapsed,
      isCached: true
    };
  }

  // Hitung ke-10 sub-skor
  const subScores: Record<AestheticRuleId, AestheticSubScore> = {
    A1: evaluateA1_VisualBalance(features),
    A2: evaluateA2_RhythmAndGrouping(features),
    A3: evaluateA3_HierarchyAndFocalPoint(features),
    A4: evaluateA4_ProportionAndHumanScale(features),
    A5: evaluateA5_PaletteAndMaterials(features),
    A6: evaluateA6_ControlledComplexity(features),
    A7: evaluateA7_TropicalClimate(features),
    A8: evaluateA8_HumanScaleDetails(features),
    A9: evaluateA9_StreetContext(features, envOptions),
    A10: evaluateA10_Landscape(features, envOptions)
  };

  // Kalkulasi total terbobot (0 s/d 100)
  const weightedSum = Object.values(subScores).reduce((acc, sub) => acc + sub.weightedScore, 0);
  const totalScore = Math.max(0, Math.min(100, Math.round(weightedSum)));

  // Tentukan bintang dan tier
  let starRating: StarRating = 1;
  let ratingTier: AestheticRatingTier = 'Perlu diperbaiki';

  if (totalScore >= 80) {
    starRating = 3;
    ratingTier = 'Sangat baik';
  } else if (totalScore >= 60) {
    starRating = 2;
    ratingTier = 'Baik';
  } else {
    starRating = 1;
    ratingTier = 'Perlu diperbaiki';
  }

  // Kumpulkan pesan peringatan dan rekomendasi
  const allWarnings: string[] = [];
  const allRecommendations: string[] = [];

  for (const sub of Object.values(subScores)) {
    allWarnings.push(...sub.warnings);
    allRecommendations.push(...sub.recommendations);
  }

  const elapsed = performance.now() - startTime;

  const result: AestheticEvaluationResult = {
    buildingId: features.buildingId,
    totalScore,
    ratingTier,
    starRating,
    subScores,
    warnings: Array.from(new Set(allWarnings)),
    recommendations: Array.from(new Set(allRecommendations)),
    executionTimeMs: elapsed,
    isCached: false
  };

  // Simpan di cache (kelola batas memori)
  if (aestheticScoreCache.size >= CACHE_MAX_ENTRIES) {
    const firstKey = aestheticScoreCache.keys().next().value;
    if (firstKey) aestheticScoreCache.delete(firstKey);
  }
  aestheticScoreCache.set(hash, {
    hash,
    result,
    timestamp: Date.now()
  });

  return result;
}

/**
 * Helper pembungkus untuk langsung mengevaluasi `CustomBuildingConfig`.
 */
export function evaluateCustomBuildingConfig(
  config: CustomBuildingConfig,
  buildingId?: string,
  envOptions?: ContextualEnvironmentOptions
): AestheticEvaluationResult {
  const features = extractBuildingAestheticFeatures(config, buildingId);
  return evaluateBuildingAesthetics(features, envOptions);
}

/**
 * Helper pembungkus untuk langsung mengevaluasi `CustomBuilding`.
 */
export function evaluateCustomBuildingInstance(
  building: CustomBuilding,
  envOptions?: ContextualEnvironmentOptions
): AestheticEvaluationResult {
  const features = extractFromCustomBuilding(building);
  return evaluateBuildingAesthetics(features, envOptions);
}

/**
 * Membersihkan cache evaluator estetika.
 */
export function clearAestheticScoreCache(): void {
  aestheticScoreCache.clear();
}
