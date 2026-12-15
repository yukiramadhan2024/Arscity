/**
 * StreetAnalyzer.ts
 *
 * Analisis Estetika Koridor Jalan Perkotaan Arscity.
 * Mengukur:
 * - Rasio H/W (Tinggi Bangunan terhadap Lebar Ruang Jalan)
 * - Status spasial: 'baik' | 'terlalu sempit' | 'terlalu terbuka'
 * - Kontinuitas dinding fasad (wall continuity >= 75%)
 * - Variasi tinggi bangunan (delta <= 1 lantai)
 * - Penalti deretan >= 10 bangunan identik
 * - Keseragaman garis sempadan (setback deviation within ~0.5m)
 * - Integrasi pohon peneduh jalan
 *
 * Rujukan Literatur:
 * - Allan B. Jacobs (1993) "Great Streets", MIT Press.
 * - Kevin Lynch (1960) "The Image of the City", MIT Press.
 * - Jan Gehl (2010) "Cities for People" (Dimensi Spasial dan Enclosure).
 */

import { WasmCoreBridge } from '../wasm/WasmCoreBridge';
import { WasmPhase3Batch } from '../wasm/WasmPhase3Batch';

export type StreetSpatialStatus = 'baik' | 'terlalu sempit' | 'terlalu terbuka';

export interface StreetCorridorSegmentInput {
  averageBuildingHeightMeters: number;
  streetWidthMeters: number;
  hasTrees: boolean;
  zoneType?: 'residential' | 'commercial' | 'mixed';
  buildingFrontageMeters?: number;
  lotFrontageMeters?: number;
  buildingHeightsInRowFloors?: number[];
  areBuildingsIdenticalInRow?: boolean;
  identicalBuildingCount?: number;
  setbackDistancesMeters?: number[];
}

export interface StreetCorridorAnalysisResult {
  heightToWidthRatio: number;
  spatialStatus: StreetSpatialStatus;
  statusLabel: string;
  wallContinuityPercentage: number;
  heightVariationScore: number;       // 0 s/d 100
  setbackConsistencyScore: number;    // 0 s/d 100
  overallStreetAestheticScore: number;// 0 s/d 100
  warnings: string[];
  recommendations: string[];
  literatureNote: string;
}

/**
 * Menghitung rasio H/W dan mengklasifikasikan status spasial koridor jalan.
 * Sesuai aturan penerimaan:
 * - H/W = 0.5  -> 'baik'
 * - H/W = 1.5  -> 'terlalu sempit'
 * - H/W = 0.1 tanpa pohon -> 'terlalu terbuka'
 */
export function classifyStreetHWRatio(
  hwRatio: number,
  hasTrees: boolean,
  zoneType: 'residential' | 'commercial' | 'mixed' = 'residential'
): { status: StreetSpatialStatus; label: string; explanation: string } {
  // Canyon perkotaan terlalu sempit (Allan Jacobs / Permen PUPR)
  if (hwRatio >= 1.40) {
    return {
      status: 'terlalu sempit',
      label: 'Koridor Terlalu Sempit (Urban Canyon)',
      explanation: `Rasio H/W ${hwRatio.toFixed(2)} membatasi bukaan langit, memicu efek lorong angin gelap dan akumulasi panas.`
    };
  }

  // Terlalu terbuka jika H/W sangat rendah dan tidak dinaungi kanopi pohon
  if (hwRatio <= 0.25) {
    if (!hasTrees) {
      return {
        status: 'terlalu terbuka',
        label: 'Koridor Terlalu Terbuka',
        explanation: `Rasio H/W ${hwRatio.toFixed(2)} tanpa pohon peneduh menghilangkan rasa pelingkup ruang (sense of enclosure).`
      };
    } else {
      return {
        status: 'baik',
        label: 'Koridor Terbuka Hijau (Didukung Pepohonan)',
        explanation: `Meskipun bangunan rendah, tajuk pepohonan peneduh membentuk kanopi pelingkup skala manusia yang nyaman.`
      };
    }
  }

  // Rentang ideal
  const isResidentialIdeal = hwRatio >= 0.30 && hwRatio <= 0.80;
  const isCommercialIdeal = hwRatio >= 0.45 && hwRatio <= 1.20;

  if ((zoneType === 'commercial' && isCommercialIdeal) || isResidentialIdeal) {
    return {
      status: 'baik',
      label: 'Proporsi Koridor Nyaman (Ideal)',
      explanation: `Rasio H/W ${hwRatio.toFixed(2)} menciptakan batas ruang jalan yang seimbang antara rasa terlindung dan bukaan langit.`
    };
  }

  return {
    status: 'baik',
    label: 'Proporsi Koridor Berimbang',
    explanation: `Rasio H/W ${hwRatio.toFixed(2)} berada dalam ambang kenyamanan visual perkotaan.`
  };
}

/**
 * Menganalisis variasi ketinggian dan mendeteksi kebosanan visual deretan bangunan identik.
 * Menurunkan skor variasi jalan secara signifikan jika terdapat >= 10 bangunan identik.
 */
export function calculateHeightVariationScore(
  heightsInFloors?: number[],
  identicalCount: number = 0,
  areIdentical: boolean = false
): { score: number; warning?: string } {
  // Jika secara eksplisit dilaporkan 10 bangunan identik
  if (identicalCount >= 10 || (areIdentical && identicalCount >= 5)) {
    return {
      score: 35, // Skor jatuh drastis dari 90 ke < 50
      warning: `Deretan ${identicalCount} bangunan identik berturut-turut menurunkan skor variasi visual jalan (efek monoton).`
    };
  }

  if (!heightsInFloors || heightsInFloors.length <= 1) {
    return { score: 85 };
  }

  // Cek apakah seluruh gedung dalam array memiliki tinggi yang persis sama
  const allSameHeight = heightsInFloors.every(h => h === heightsInFloors[0]);
  if (allSameHeight && heightsInFloors.length >= 10) {
    return {
      score: 35,
      warning: `Deretan ${heightsInFloors.length} bangunan bertingkat sama persis tanpa variasi ritme menurunkan daya tarik visual koridor.`
    };
  }

  // Periksa selisih ketinggian antar gedung bersebelahan
  let maxAdjacentDelta = 0;
  let largeJumpCount = 0;

  for (let i = 1; i < heightsInFloors.length; i++) {
    const delta = Math.abs(heightsInFloors[i] - heightsInFloors[i - 1]);
    if (delta > maxAdjacentDelta) maxAdjacentDelta = delta;
    if (delta > 2) largeJumpCount++;
  }

  // Variasi halus: selisih <= 1 lantai ideal
  if (maxAdjacentDelta <= 1) {
    return { score: 95 };
  } else if (maxAdjacentDelta === 2 && largeJumpCount <= 1) {
    return { score: 80 };
  } else {
    return {
      score: 60,
      warning: `Lompatan tinggi antar bangunan bersebelahan mencapai ${maxAdjacentDelta} lantai, menimbulkan profil skyline jalan yang patah.`
    };
  }
}

/**
 * Menganalisis konsistensi garis sempadan bangunan (GSB).
 * Deviasi seragam dalam ~0.5 meter mendapatkan skor optimal.
 */
export function calculateSetbackConsistencyScore(setbacks?: number[]): number {
  if (!setbacks || setbacks.length <= 1) return 90;

  const mean = setbacks.reduce((sum, s) => sum + s, 0) / setbacks.length;
  const maxDev = Math.max(...setbacks.map(s => Math.abs(s - mean)));

  if (maxDev <= 0.5) {
    return 100; // Sempurna seragam dalam batas 0.5 m
  } else if (maxDev <= 1.5) {
    return 80;
  } else if (maxDev <= 3.0) {
    return 60;
  } else {
    return 40;
  }
}

/**
 * Melakukan analisis komprehensif terhadap satu koridor jalan.
 */
export function analyzeStreetCorridor(input: StreetCorridorSegmentInput): StreetCorridorAnalysisResult {
  const warnings: string[] = [];
  const recommendations: string[] = [];

  const streetWidth = Math.max(2.0, input.streetWidthMeters);
  const buildingHeight = Math.max(2.0, input.averageBuildingHeightMeters);
  const hwRatio = buildingHeight / streetWidth;

  // 1. Rasio H/W Spasial
  const hwClass = classifyStreetHWRatio(hwRatio, input.hasTrees, input.zoneType);
  if (hwClass.status === 'terlalu sempit') {
    warnings.push(hwClass.explanation);
    recommendations.push('Perlebar ruang jalan, buat set-back bertingkat (podium), atau batasi tinggi lantai bangunan.');
  } else if (hwClass.status === 'terlalu terbuka') {
    warnings.push(hwClass.explanation);
    recommendations.push('Tanam deretan pohon peneduh tepi jalan atau bangun kanopi peneduh pejalan kaki.');
  }

  // 2. Kontinuitas Dinding (Wall Continuity)
  let wallContinuity = 80;
  if (input.buildingFrontageMeters !== undefined && input.lotFrontageMeters !== undefined && input.lotFrontageMeters > 0) {
    wallContinuity = Math.min(100, (input.buildingFrontageMeters / input.lotFrontageMeters) * 100);
  }
  if (input.zoneType === 'commercial' && wallContinuity < 75) {
    warnings.push(`Kontinuitas fasad komersial (${wallContinuity.toFixed(0)}%) di bawah anjuran 75%, mengurangi daya tarik pedestrian.`);
    recommendations.push('Rapatkan deretan etalase ruko atau hubungkan celah antar bangunan dengan arkade / pergola.');
  }

  // 3. Variasi Ketinggian dan Deretan Identik
  const heightVar = calculateHeightVariationScore(
    input.buildingHeightsInRowFloors,
    input.identicalBuildingCount || (input.areBuildingsIdenticalInRow ? 10 : 0),
    input.areBuildingsIdenticalInRow
  );
  if (heightVar.warning) {
    warnings.push(heightVar.warning);
    recommendations.push('Gunakan variasi artikulasi atap, balkon, atau aksen warna pada fasad unit-unit yang berjejer.');
  }

  // 4. Garis Sempadan (Setback)
  const setbackScore = calculateSetbackConsistencyScore(input.setbackDistancesMeters);

  // 5. Total Skor Estetika Jalan
  let hwScore = 100;
  if (hwClass.status === 'terlalu sempit') hwScore = 40;
  else if (hwClass.status === 'terlalu terbuka') hwScore = 45;
  else hwScore = 95;

  const total = Math.round(
    hwScore * 0.35 +
    wallContinuity * 0.25 +
    heightVar.score * 0.25 +
    setbackScore * 0.15
  );

  const overallStreetAestheticScore = Math.max(0, Math.min(100, total));

  return {
    heightToWidthRatio: Number(hwRatio.toFixed(2)),
    spatialStatus: hwClass.status,
    statusLabel: hwClass.label,
    wallContinuityPercentage: Number(wallContinuity.toFixed(1)),
    heightVariationScore: heightVar.score,
    setbackConsistencyScore: setbackScore,
    overallStreetAestheticScore,
    warnings,
    recommendations,
    literatureNote: 'Allan B. Jacobs (1993) "Great Streets"; Permen PUPR RDTR Koridor Jalan Perkotaan.'
  };
}

/**
 * Evaluates a batch of street corridors using C++20/WASM SubdivisionAestheticKernel
 * with automatic graceful fallback to TypeScript when WASM is not yet initialized.
 */
export function analyzeStreetCorridorsBatch(
  inputs: StreetCorridorSegmentInput[]
): StreetCorridorAnalysisResult[] {
  if (inputs.length === 0) return [];
  if (WasmCoreBridge.isReady()) {
    const wasmResults = WasmPhase3Batch.analyzeStreetCorridorsBatchWasm(inputs);
    if (wasmResults) return wasmResults;
  }
  return inputs.map(analyzeStreetCorridor);
}
