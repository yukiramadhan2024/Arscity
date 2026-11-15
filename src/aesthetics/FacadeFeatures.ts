/**
 * FacadeFeatures.ts
 *
 * Ekstraksi Fitur Komposisi Fasad Bangunan untuk Evaluasi Estetika Arscity.
 *
 * PERHATIAN:
 * File ini mengekspor `FacadeSideFeature` dan `BuildingAestheticFeatures`
 * untuk menghindari tabrakan nama dengan `FacadeFeatures` di `CustomBuildingModel.ts`.
 */

import { CustomBuildingConfig } from '../buildings/CustomBuildingValidator';
import { CustomBuilding, WallOpening } from '../buildings/CustomBuildingModel';

export type CardinalDirection = 'N' | 'S' | 'E' | 'W';

/**
 * Kelas ukuran bukaan/jendela berdasarkan dimensi lebar x tinggi.
 */
export interface WindowSizeClass {
  width: number;
  height: number;
  count: number;
  area: number;
}

/**
 * Elemen komposisi fasad untuk perhitungan pusat massa dan hierarki.
 */
export interface FacadeVisualElement {
  type: 'window' | 'door' | 'entrance' | 'canopy' | 'balcony' | 'louver' | 'accent_panel' | 'arcade' | 'plinth';
  x: number;          // Posisi horizontal dari sudut kiri dinding (meter)
  y: number;          // Posisi vertikal dari permukaan tanah (meter)
  width: number;
  height: number;
  area: number;
  visualWeight: number; // Bobot visual (kontras x area)
}

/**
 * Fitur terukur pada satu sisi fasad bangunan (Utara, Selatan, Timur, atau Barat).
 */
export interface FacadeSideFeature {
  orientation: CardinalDirection;
  wallWidth: number;
  wallHeight: number;
  wallArea: number;

  // A1: Visual Balance
  centerOfMassX: number;     // Posisi horizontal pusat massa visual
  centerDeviation: number;   // d = |centerOfMassX - wallWidth/2| / wallWidth

  // A2: Rhythm & Grouping
  bayWidths: number[];
  bayWidthCV: number;        // Koefisien variasi lebar bay (stdDev / mean)
  isABApattern: boolean;     // Apakah mengikuti pola A-B-A atau simetri ritmis
  windowSizeClasses: WindowSizeClass[];
  intraGroupSpacingMaxRatio: number; // Rasio jarak dalam kelompok terhadap lebar
  interGroupSpacingMinRatio: number; // Rasio jarak antar kelompok terhadap lebar

  // A3: Hierarchy & Focal Point
  dominantElement: FacadeVisualElement | null;
  secondaryElements: FacadeVisualElement[];
  hasLegibleEntrance: boolean;
  equalEmphasisCount: number; // Jumlah elemen dengan penekanan setara

  // A4: Proportion & Human Scale
  conformsToModule3m: boolean;
  hasRationalRatio: boolean; // Rasio 3:2, 4:3, atau 5:8
  windowAspectRatios: number[]; // H / W
  plinthHeight: number;
  sillHeights: number[];
  doorHeights: number[];

  // A5: Palette & Materials
  dominantColorPercentage: number;   // Target ~60%
  secondaryColorPercentage: number;  // Target ~30%
  accentColorPercentage: number;     // Target <= 12%
  accentHuesCount: number;           // Maksimal 1
  primaryMaterialsCount: number;     // Maksimal 3
  materialDistribution: Array<{ material: string; percentage: number }>;

  // A6: Controlled Complexity
  elementTypesCount: number;         // Ideal 4-7
  isRandomScattered: boolean;        // Pola jendela acak tanpa keteraturan baris/kolom

  // A7: Tropical Climate
  glazingArea: number;
  wwr: number;                       // Window-to-Wall Ratio = glazingArea / wallArea
  overhangDepth: number;             // Teritisan peneduh (meter)
  hasHorizontalOverhang: boolean;
  hasVerticalLouvers: boolean;
  hasSecondarySkin: boolean;
  solarProtectionCoveragePct: number; // 0.0 s/d 1.0 (kaca terlindung 10:00-15:00 WIB)

  // A8: Human Scale Details
  eyeLevelElementsCount: number;     // Elemen setinggi mata di lantai dasar (0-2.5m)
  maxContinuousBlankWallMeters: number; // Panjang dinding masif tanpa bukaan
}

/**
 * Fitur teragregasi untuk seluruh massa dan selubung bangunan.
 */
export interface BuildingAestheticFeatures {
  buildingId: string;
  buildingName: string;
  buildingType: string;
  architecturalStyle: string;
  sides: Record<CardinalDirection, FacadeSideFeature>;

  // Dimensi Global
  width: number;
  length: number;
  floorCount: number;
  floorHeight: number;
  totalHeight: number;
  aspectRatioHW: number;          // Total Height / Width
  footprintRatioLW: number;       // Length / Width
  longAxisOrientation: 'N-S' | 'E-W' | 'square';

  // Karakteristik Atap Tropis
  roofType: string;
  roofPitchAngle: number;
  roofOverhang: number;
  roofMaterial: string;

  // Sirkulasi Termal
  hasCrossVentilation: boolean;

  // Material & Warna Agregat
  totalWallArea: number;
  totalGlazingArea: number;
  overallWWR: number;
  primaryMaterials: string[];
  allAccentHues: string[];
  maxAccentPercentage: number;
}

/**
 * Helper untuk menghitung koefisien variasi (CV = stdDev / mean).
 */
export function calculateCV(values: number[]): number {
  if (values.length <= 1) return 0;
  const mean = values.reduce((sum, v) => sum + v, 0) / values.length;
  if (mean === 0) return 0;
  const variance = values.reduce((sum, v) => sum + Math.pow(v - mean, 2), 0) / values.length;
  const stdDev = Math.sqrt(variance);
  return stdDev / mean;
}

/**
 * Memeriksa apakah deretan angka bay mengikuti pola ritmis simetris A-B-A.
 */
export function checkABAPattern(bays: number[]): boolean {
  if (bays.length < 3) return false;
  // Cek simetri cermin: elemen ke-i sama dengan elemen ke-(len-1-i) dengan toleransi 5%
  for (let i = 0; i < Math.floor(bays.length / 2); i++) {
    const left = bays[i];
    const right = bays[bays.length - 1 - i];
    if (Math.abs(left - right) / Math.max(left, right, 0.01) > 0.08) {
      return false;
    }
  }
  return true;
}

/**
 * Mengekstrak fitur fasad lengkap dari konfigurasi bangunan `CustomBuildingConfig`.
 */
export function extractBuildingAestheticFeatures(
  config: CustomBuildingConfig,
  buildingId: string = 'building_temp'
): BuildingAestheticFeatures {
  const width = config.width;
  const length = config.length;
  const floorCount = config.floorCount;
  const floorHeight = config.floorHeight;
  const totalHeight = floorCount * floorHeight;
  const plinthHeight = config.useBasePlinthMaterial ? 0.45 : 0.0;

  // Tentukan orientasi sumbu panjang
  let longAxisOrientation: 'N-S' | 'E-W' | 'square' = 'square';
  if (length > width * 1.1) {
    longAxisOrientation = 'N-S';
  } else if (width > length * 1.1) {
    longAxisOrientation = 'E-W';
  }

  // Helper membuat sisi fasad
  const createSideFeature = (orientation: CardinalDirection): FacadeSideFeature => {
    const isNorthSouth = orientation === 'N' || orientation === 'S';
    const sideWidth = isNorthSouth ? width : length;
    const sideArea = sideWidth * totalHeight;

    // Asumsi bay modular 3 meter
    const bayCount = Math.max(1, Math.round(sideWidth / 3.0));
    const nominalBayWidth = sideWidth / bayCount;
    const bayWidths: number[] = Array.from({ length: bayCount }, () => nominalBayWidth);
    const bayCV = 0.0; // Sempurna seragam untuk modul standar
    const isABA = bayCount >= 3;

    // Hitung WWR berdasarkan windowStyle dan fitur
    let baseWWR = 0.20;
    if (config.windowStyle === 'curtain_wall') {
      baseWWR = 0.45;
    } else if (config.windowStyle === 'modern_ribbon') {
      baseWWR = 0.28;
    } else if (config.windowStyle === 'minimalist_slot') {
      baseWWR = 0.16;
    } else if (config.windowStyle === 'javanese_krepyak') {
      baseWWR = 0.22;
    } else if (config.windowStyle === 'colonial_arch') {
      baseWWR = 0.24;
    }

    const glazingArea = sideArea * baseWWR;
    const wwr = baseWWR;

    // Shading & Louvers
    const hasHorizontalOverhang = config.roofOverhang >= 0.8;
    const hasVerticalLouvers = !!(config.hasSunLouvers || config.hasVerticalSecondarySkin);
    const hasSecondarySkin = !!config.hasVerticalSecondarySkin;
    const hasCanopy = orientation === 'S' || orientation === 'N'; // Pintu masuk biasanya di fasad depan
    const hasLegibleEntrance = orientation === 'S'; // Fasad depan utama

    // Perlindungan matahari (jam 10:00-15:00 WIB)
    let solarProtectionCoveragePct = 0.50;
    if (isNorthSouth && hasHorizontalOverhang) {
      solarProtectionCoveragePct = Math.min(1.0, 0.65 + (config.roofOverhang - 0.8) * 0.3);
    } else if (!isNorthSouth) {
      if (hasVerticalLouvers || hasSecondarySkin) {
        solarProtectionCoveragePct = 0.85;
      } else {
        // Barat/Timur tanpa sirip vertikal hanya mengandalkan teritisan atas yang tidak efektif untuk sudut rendah
        solarProtectionCoveragePct = 0.35;
      }
    }

    // Elemen visual
    const visualElements: FacadeVisualElement[] = [];
    if (hasLegibleEntrance) {
      visualElements.push({
        type: 'entrance',
        x: sideWidth / 2,
        y: 0,
        width: 2.4,
        height: 2.8,
        area: 6.72,
        visualWeight: 10.0
      });
      if (hasCanopy) {
        visualElements.push({
          type: 'canopy',
          x: sideWidth / 2,
          y: 2.8,
          width: 3.6,
          height: 0.6,
          area: 2.16,
          visualWeight: 5.0
        });
      }
    }

    if (config.hasBalcony) {
      visualElements.push({
        type: 'balcony',
        x: sideWidth / 2,
        y: floorHeight,
        width: sideWidth * 0.6,
        height: 1.0,
        area: sideWidth * 0.6 * 1.0,
        visualWeight: 4.0
      });
    }

    // Pusat massa visual (simetris default d = 0)
    const centerOfMassX = sideWidth / 2;
    const centerDeviation = 0.0;

    // Distribusi 60-30-10
    const dominantColorPercentage = 0.60;
    const secondaryColorPercentage = 0.30;
    const accentColorPercentage = 0.10;

    // Elemen setinggi mata di lantai dasar
    let eyeLevelCount = 1; // bukaan standar
    if (config.useBasePlinthMaterial) eyeLevelCount += 1; // plinth
    if (hasLegibleEntrance) eyeLevelCount += 1;          // portal / pintu
    if (hasCanopy) eyeLevelCount += 1;                   // kanopi
    if (config.hasFrontArcade) eyeLevelCount += 1;       // arkade
    if (config.hasVerticalGarden) eyeLevelCount += 1;    // taman vertikal

    // Hitung jenis elemen unik
    const elementTypes = new Set<string>(['wall', 'window', 'roof']);
    if (hasLegibleEntrance) elementTypes.add('entrance');
    if (config.hasBalcony) elementTypes.add('balcony');
    if (config.hasSunLouvers) elementTypes.add('louvers');
    if (config.hasVerticalGarden) elementTypes.add('garden');
    if (config.hasFrontArcade) elementTypes.add('arcade');
    if (config.useBasePlinthMaterial) elementTypes.add('plinth');

    return {
      orientation,
      wallWidth: sideWidth,
      wallHeight: totalHeight,
      wallArea: sideArea,
      centerOfMassX,
      centerDeviation,
      bayWidths,
      bayWidthCV: bayCV,
      isABApattern: isABA,
      windowSizeClasses: [
        { width: 1.2, height: 1.5, count: bayCount * floorCount, area: glazingArea }
      ],
      intraGroupSpacingMaxRatio: 0.4,
      interGroupSpacingMinRatio: 1.6,
      dominantElement: hasLegibleEntrance ? visualElements[0] : null,
      secondaryElements: visualElements.slice(1, 3),
      hasLegibleEntrance,
      equalEmphasisCount: 1,
      conformsToModule3m: sideWidth % 3.0 === 0 || sideWidth % 1.5 === 0,
      hasRationalRatio: true,
      windowAspectRatios: [1.25], // 1.5m / 1.2m
      plinthHeight,
      sillHeights: [0.9],
      doorHeights: [2.1],
      dominantColorPercentage,
      secondaryColorPercentage,
      accentColorPercentage,
      accentHuesCount: 1,
      primaryMaterialsCount: config.useBasePlinthMaterial ? 3 : 2,
      materialDistribution: [
        { material: config.wallMaterial, percentage: 0.65 },
        { material: 'glass', percentage: wwr },
        { material: config.baseMaterial || 'concrete', percentage: 1 - 0.65 - wwr }
      ],
      elementTypesCount: elementTypes.size,
      isRandomScattered: false,
      glazingArea,
      wwr,
      overhangDepth: config.roofOverhang,
      hasHorizontalOverhang,
      hasVerticalLouvers,
      hasSecondarySkin,
      solarProtectionCoveragePct,
      eyeLevelElementsCount: eyeLevelCount,
      maxContinuousBlankWallMeters: Math.min(6.0, sideWidth / (bayCount + 1))
    };
  };

  const sides: Record<CardinalDirection, FacadeSideFeature> = {
    N: createSideFeature('N'),
    S: createSideFeature('S'),
    E: createSideFeature('E'),
    W: createSideFeature('W')
  };

  const totalWallArea = sides.N.wallArea + sides.S.wallArea + sides.E.wallArea + sides.W.wallArea;
  const totalGlazingArea = sides.N.glazingArea + sides.S.glazingArea + sides.E.glazingArea + sides.W.glazingArea;
  const overallWWR = totalWallArea > 0 ? totalGlazingArea / totalWallArea : 0.20;

  // Atap
  let pitchAngle = 30;
  if (config.roofType === 'joglo') {
    pitchAngle = 48; // Sesuai brunjung joglo 45-50 derajat
  } else if (config.roofType === 'limasan' || config.roofType === 'gable') {
    pitchAngle = 33; // 30-35 derajat
  } else if (config.roofType === 'flat') {
    pitchAngle = 2; // Kemiringan minimal drainase dak datar
  }

  const materials: string[] = [config.wallMaterial];
  if (config.useBasePlinthMaterial && config.baseMaterial) {
    materials.push(config.baseMaterial);
  }
  materials.push(config.roofMaterial);

  return {
    buildingId,
    buildingName: config.buildingName,
    buildingType: 'rumah_tinggal',
    architecturalStyle: config.roofType === 'joglo' ? 'jawa_joglo_limasan' : 'modern_tropis',
    sides,
    width,
    length,
    floorCount,
    floorHeight,
    totalHeight,
    aspectRatioHW: totalHeight / width,
    footprintRatioLW: length / width,
    longAxisOrientation,
    roofType: config.roofType,
    roofPitchAngle: pitchAngle,
    roofOverhang: config.roofOverhang,
    roofMaterial: config.roofMaterial,
    hasCrossVentilation: true, // Bukaan di minimal 2 sisi
    totalWallArea,
    totalGlazingArea,
    overallWWR,
    primaryMaterials: Array.from(new Set(materials)),
    allAccentHues: ['#FD6E8E'],
    maxAccentPercentage: 0.10
  };
}

/**
 * Mengekstrak fitur dari objek `CustomBuilding` eksisting (dari scene CAD/world).
 */
export function extractFromCustomBuilding(building: CustomBuilding): BuildingAestheticFeatures {
  const floorCount = building.floors.length || 1;
  const floorHeight = building.floors[0]?.height || 3.0;
  const totalHeight = floorCount * floorHeight;

  // Estimasi bounding box footprint dari lantai pertama
  let minX = 0, maxX = 10, minZ = 0, maxZ = 12;
  if (building.floors[0] && building.floors[0].footprint.length > 0) {
    const pts = building.floors[0].footprint;
    minX = Math.min(...pts.map(p => p.x));
    maxX = Math.max(...pts.map(p => p.x));
    minZ = Math.min(...pts.map(p => p.y));
    maxZ = Math.max(...pts.map(p => p.y));
  }
  const width = Math.max(4, maxX - minX);
  const length = Math.max(4, maxZ - minZ);

  // Buat konfigurasi analog untuk ekstraksi
  const config: CustomBuildingConfig = {
    buildingName: building.name,
    massingShape: (building.massingShape as any) || 'box',
    width,
    length,
    floorCount,
    floorHeight,
    windowStyle: (building.windowStyle as any) || 'modern_ribbon',
    roofType: (building.roof.type as any) || 'flat',
    roofMaterial: String(building.roof.material || 'concrete_slab'),
    roofOverhang: building.roof.overhang || 1.0,
    wallMaterial: building.wallMaterial,
    wallColor: building.wallColor || '#f8fafc',
    hasBalcony: !!(building.hasBalcony || building.facadeFeatures?.hasBalcony),
    hasSunLouvers: !!building.facadeFeatures?.hasSunLouvers,
    hasVerticalGarden: !!building.facadeFeatures?.hasVerticalGarden,
    hasFrontArcade: !!building.facadeFeatures?.hasFrontArcade,
    useBasePlinthMaterial: !!building.facadeFeatures?.useBasePlinthMaterial,
    baseMaterial: String(building.facadeFeatures?.baseMaterial || 'andesite'),
    hasSkylight: false,
    hasSolarPV: false,
    hasVerticalSecondarySkin: !!building.facadeFeatures?.hasVerticalSecondarySkin
  };

  return extractBuildingAestheticFeatures(config, building.id);
}
