/**
 * AestheticRules.ts
 *
 * Sistem Aturan Estetika Arscity (A1 s/d A10)
 * Mengubah prinsip-prinsip komposisi arsitektur, iklim tropis, dan ruang kota
 * menjadi formula matematis terukur dan deterministik.
 *
 * Seluruh bobot sub-skor berjumlah tepat 100.
 * Sesuai prinsip keaslian arsitektur: DILARANG memaksakan rasio emas (golden ratio).
 * Menggunakan proporsi rasional modular (3:2, 4:3, 5:8) berbasis modul 3,0 m.
 *
 * Rujukan Literatur:
 * - A1: Rudolf Arnheim (1977) "The Dynamics of Architectural Form", Univ. of California Press.
 * - A2: Max Wertheimer (1923) "Laws of Organization in Perceptual Forms", Psychologische Forschung.
 * - A3: Christopher Alexander et al. (1977) "A Pattern Language" (Pattern 110: Main Entrance), Oxford.
 * - A4: Marcus Vitruvius Pollio "De Architectura", Buku III (Komposisi Simetri dan Modul Rasional).
 * - A5: Johannes Itten (1961) "The Art of Color", Reinhold; Frank H. Mahnke (1996) "Color, Environment & Human Response".
 * - A6: Robert Venturi (1966) "Complexity and Contradiction in Architecture", MoMA; Amos Rapoport (1990).
 * - A7: SNI 03-6389-2000 (Konservasi Energi Selubung Bangunan); Kenneth Yeang (1994) "Bioclimatic Skyscrapers".
 * - A8: Jan Gehl (2010) "Cities for People" (Active Ground Floor Façades, Skala 5 km/jam), Island Press.
 * - A9: Allan B. Jacobs (1993) "Great Streets", MIT Press; Kevin Lynch (1960) "The Image of the City".
 * - A10: Permen PUPR No. 05/PRT/M/2008 (Pedoman Penyediaan dan Pemanfaatan RTH di Kawasan Perkotaan).
 */

export type AestheticRuleId =
  | 'A1'
  | 'A2'
  | 'A3'
  | 'A4'
  | 'A5'
  | 'A6'
  | 'A7'
  | 'A8'
  | 'A9'
  | 'A10';

export interface AestheticRuleDefinition {
  id: AestheticRuleId;
  name: string;
  weight: number;
  description: string;
  academicCitation: string;
  idealRangeSummary: string;
}

/**
 * Bobot baku 10 sub-aturan estetika Arscity (Total = 100).
 */
export const AESTHETIC_RULE_WEIGHTS: Record<AestheticRuleId, number> = {
  A1: 8,   // Visual Balance
  A2: 10,  // Rhythm & Grouping
  A3: 10,  // Hierarchy & Focal Point
  A4: 12,  // Proportion & Human Scale
  A5: 12,  // Color Palette & Materials
  A6: 8,   // Controlled Complexity
  A7: 22,  // Tropical Climate (Bobot tertinggi)
  A8: 8,   // Human Scale Details
  A9: 5,   // Street Context
  A10: 5   // Landscape & Environment
};

/**
 * Metadata dan deskripsi akademik lengkap untuk setiap aturan estetika.
 */
export const AESTHETIC_RULE_DEFINITIONS: Record<AestheticRuleId, AestheticRuleDefinition> = {
  A1: {
    id: 'A1',
    name: 'Keseimbangan Visual',
    weight: AESTHETIC_RULE_WEIGHTS.A1,
    description: 'Keseimbangan massa dan bukaan fasad terhadap sumbu pusat gravitasi visual.',
    academicCitation: 'Arnheim (1977) "The Dynamics of Architectural Form"; Ching (2014).',
    idealRangeSummary: 'Deviasi pusat massa d <= 0.05 (sempurna 100), d >= 0.25 (tidak seimbang 0).'
  },
  A2: {
    id: 'A2',
    name: 'Ritme & Pengelompokan',
    weight: AESTHETIC_RULE_WEIGHTS.A2,
    description: 'Keteraturan bay modular 3,0 m, variasi kelas ukuran jendela, dan hukum kedekatan Gestalt.',
    academicCitation: 'Wertheimer (1923) "Gestalt Laws of Proximity & Simplicity"; Ching (2014).',
    idealRangeSummary: 'CV bay <= 0.10 atau pola A-B-A; max 3 kelas ukuran jendela; jarak kelompok bukaan proporsional.'
  },
  A3: {
    id: 'A3',
    name: 'Hierarki & Titik Fokus',
    weight: AESTHETIC_RULE_WEIGHTS.A3,
    description: 'Kejelasan elemen dominan utama (>= 1.5x sekunder) dan ketegasan artikulasi pintu masuk.',
    academicCitation: 'Alexander et al. (1977) Pattern 110 (Main Entrance); Ching (2014).',
    idealRangeSummary: 'Tepat 1 elemen dominan, 0-2 sekunder, pintu masuk terbaca, hindari >= 4 penekanan setara.'
  },
  A4: {
    id: 'A4',
    name: 'Proporsi & Skala Manusia',
    weight: AESTHETIC_RULE_WEIGHTS.A4,
    description: 'Penerapan modul dasar 3,0 m dan rasio rasional (3:2, 4:3, 5:8) tanpa rasio emas.',
    academicCitation: 'Vitruvius "De Architectura" Buku III; Le Corbusier "Le Modulor".',
    idealRangeSummary: 'Tinggi lantai 2.8-4.2 m, plinth 0.3-0.6 m, rasio jendela 1.0-2.0, fasad rumah 0.4-1.6.'
  },
  A5: {
    id: 'A5',
    name: 'Palet Warna & Material',
    weight: AESTHETIC_RULE_WEIGHTS.A5,
    description: 'Harmoni distribusi 60-30-10, maksimal 3 material utama, palet netral tropis, aksen <= 12%.',
    academicCitation: 'Itten (1961) "The Art of Color"; Mahnke (1996) "Color, Environment & Human Response".',
    idealRangeSummary: 'Dominan ~60%, Sekunder ~30%, Aksen <= 12% (1 rona), max 3 material utama.'
  },
  A6: {
    id: 'A6',
    name: 'Kompleksitas Terkendali',
    weight: AESTHETIC_RULE_WEIGHTS.A6,
    description: 'Keseimbangan antara stimulasi visual dan keteraturan tanpa penataan acak yang membingungkan.',
    academicCitation: 'Venturi (1966) "Complexity & Contradiction"; Rapoport (1990).',
    idealRangeSummary: '4-7 jenis elemen fasad; tidak ada jendela tersebar acak (posisi tak beraturan).'
  },
  A7: {
    id: 'A7',
    name: 'Adaptasi Iklim Tropis',
    weight: AESTHETIC_RULE_WEIGHTS.A7,
    description: 'Perlindungan termal matahari sore, peneduh horizontal/vertikal, WWR, dan ventilasi silang.',
    academicCitation: 'SNI 03-6389-2000 (Selubung Bangunan); Yeang (1994); Frick (2006).',
    idealRangeSummary: 'Kaca terlindung 10:00-15:00 >= 70%; WWR Barat <= 20% (atau bersirip); teritisan >= 0.8m.'
  },
  A8: {
    id: 'A8',
    name: 'Detail Skala Manusia Lantai Dasar',
    weight: AESTHETIC_RULE_WEIGHTS.A8,
    description: 'Keaktifan dan artikulasi fasad pada ketinggian mata pejalan kaki (0-2.5 m).',
    academicCitation: 'Jan Gehl (2010) "Cities for People" (Prinsip fasad aktif lantai bawah).',
    idealRangeSummary: '>= 3 elemen setinggi mata di lantai dasar; tidak ada dinding kosong > 8 m.'
  },
  A9: {
    id: 'A9',
    name: 'Konteks Koridor Jalan',
    weight: AESTHETIC_RULE_WEIGHTS.A9,
    description: 'Rasio ketinggian terhadap lebar jalan (H/W), kontinuitas dinding, dan variasi deretan bangunan.',
    academicCitation: 'Allan B. Jacobs (1993) "Great Streets"; Permen PUPR RDTR.',
    idealRangeSummary: 'H/W hunian 0.33-0.67, komersial 0.5-1.0; variasi lantai <= 1; hindari >= 10 gedung identik.'
  },
  A10: {
    id: 'A10',
    name: 'Integrasi Lansekap & Lingkungan',
    weight: AESTHETIC_RULE_WEIGHTS.A10,
    description: 'Pohon peneduh di sisi timur/barat, kanopi ramah cahaya, dan kepatuhan sempadan air.',
    academicCitation: 'Permen PUPR No. 05/PRT/M/2008 (Pedoman Penyediaan RTH Perkotaan).',
    idealRangeSummary: 'Peneduh barat/timur; kanopi <= 50% menutupi jendela; tidak menabrak sempadan air.'
  }
};

/**
 * Batas numerik terukur untuk kalkulasi estetika.
 */
export const AESTHETIC_NUMERICAL_BOUNDS = {
  // A1: Visual Balance
  maxCenterDeviationTolerance: 0.05, // d <= 0.05 skor 100
  unbalancedCenterDeviationCutoff: 0.25, // d >= 0.25 skor 0

  // A2: Rhythm & Grouping
  baseModuleMeters: 3.0,
  maxBayWidthCV: 0.10, // Koefisien variasi lebar bay
  maxWindowSizeClasses: 3,
  intraGroupSpacingMaxFactor: 0.5,
  interGroupSpacingMinFactor: 1.5,

  // A3: Hierarchy
  dominantElementMinRatio: 1.5, // Dominan >= 1.5x elemen sekunder
  maxSecondaryElements: 2,
  excessiveEmphasisThreshold: 4,

  // A4: Proportion & Rational Ratios (Bukan Rasio Emas!)
  rationalRatios: [
    { name: '3:2 (Sesquialtera)', value: 1.50 },
    { name: '4:3 (Sesquitertia)', value: 1.3333 },
    { name: '5:8 (Rasio Rasional)', value: 0.625 }
  ],
  windowAspectMin: 1.0,
  windowAspectMax: 2.0,
  floorHeightMinMeters: 2.8,
  floorHeightMaxMeters: 4.2,
  plinthHeightMinMeters: 0.3,
  plinthHeightMaxMeters: 0.6,
  sillHeightMinMeters: 0.8,
  sillHeightMaxMeters: 1.1,
  doorHeightNominalMeters: 2.1,
  residentialFacadeAspectMin: 0.4,
  residentialFacadeAspectMax: 1.6,

  // A5: Color & Material (60-30-10)
  paletteDominantTarget: 0.60,
  paletteSecondaryTarget: 0.30,
  paletteAccentTarget: 0.10,
  paletteTolerance: 0.10,
  maxAccentPercentage: 0.12, // Maksimal 12% aksen
  heavyAccentPenaltyThreshold: 0.25, // > 25% aksen = pelanggaran berat
  maxPrimaryMaterials: 3,
  fourthMaterialMaxPercent: 0.05,

  // A6: Controlled Complexity
  elementTypesIdealMin: 4,
  elementTypesIdealMax: 7,
  elementTypesMaxLimit: 9,

  // A7: Tropical Climate
  minSolarProtectedGlazingPct: 0.70, // 70% kaca terlindung 10:00-15:00 WIB
  wwrMaxNorthSouth: 0.30,
  wwrMaxEastWestWithoutLouvers: 0.20,
  wwrSevereThreshold: 0.50, // WWR >= 50% di barat tanpa peneduh = bahaya
  roofPitchPelanaMinDeg: 30,
  roofPitchPelanaMaxDeg: 35,
  roofPitchJogloBrunjungMinDeg: 45,
  roofPitchJogloBrunjungMaxDeg: 50,
  roofPitchKelilingMinDeg: 25,
  roofPitchKelilingMaxDeg: 30,
  minTropicalEaveOverhangMeters: 0.8,

  // A8: Human Scale Details
  minEyeLevelElementsCount: 3,
  maxContinuousBlankWallMeters: 8.0,

  // A9: Street Context
  streetHWRatioResidentialMin: 0.33,
  streetHWRatioResidentialMax: 0.67,
  streetHWRatioCommercialMin: 0.50,
  streetHWRatioCommercialMax: 1.00,
  streetHWCanyonThreshold: 1.40, // >= 1.40 terlalu sempit
  streetHWTooOpenThreshold: 0.25, // <= 0.25 tanpa pohon terlalu terbuka
  minCommercialWallContinuity: 0.75,
  maxStreetFloorVariation: 1, // Variasi tinggi bertahap max 1 lantai
  identicalRowPenaltyCount: 10, // Deretan >= 10 identik dipenalti
  setbackToleranceMeters: 0.5,

  // A10: Landscape
  maxTreeCanopyWindowCoveragePct: 0.50
} as const;

/**
 * Validasi internal bahwa total bobot tepat 100.
 */
export function validateRuleWeights(): boolean {
  const sum = Object.values(AESTHETIC_RULE_WEIGHTS).reduce((acc, w) => acc + w, 0);
  return sum === 100;
}
