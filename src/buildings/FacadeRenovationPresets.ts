import type { BuildingInstance, RoofMaterialType, RoofType, WallMaterialType } from './PrefabTypes';

export type FacadeArchitecturalStyleId =
  | 'tropis_jawa'
  | 'modern_brutalis'
  | 'kolonial_heritage'
  | 'minimalis_japandi';

export interface FacadeStylePreset {
  id: FacadeArchitecturalStyleId;
  name: string;
  tagline: string;
  roofType: RoofType;
  roofOverhang: number;
  wallMaterial: WallMaterialType;
  wallColor: string;
  roofMaterial: RoofMaterialType;
  windowStyle: string;
  hasSunLouvers: boolean;
  hasFrontArcade: boolean;
  hasBalcony: boolean;
  hasVerticalGarden: boolean;
  useBasePlinthMaterial: boolean;
  baseMaterial: string;
  mullionColor: string;
  microclimateCoolingC: number;
  aestheticBonus: number;
}

export const FACADE_STYLE_PRESETS: Record<FacadeArchitecturalStyleId, FacadeStylePreset> = {
  tropis_jawa: {
    id: 'tropis_jawa',
    name: 'Tropis Jawa',
    tagline: 'Atap Joglo/Limasan, teritisan lebar & kisi jati teduh',
    roofType: 'joglo',
    roofOverhang: 1.45,
    wallMaterial: 'brick',
    wallColor: '#F5E6CA',
    roofMaterial: 'clay_tile',
    windowStyle: 'javanese_krepyak',
    hasSunLouvers: true,
    hasFrontArcade: true,
    hasBalcony: false,
    hasVerticalGarden: false,
    useBasePlinthMaterial: true,
    baseMaterial: 'andesite',
    mullionColor: '#5C3A21',
    microclimateCoolingC: -1.8,
    aestheticBonus: 14,
  },
  modern_brutalis: {
    id: 'modern_brutalis',
    name: 'Modern Brutalis',
    tagline: 'Beton ekspos tegas, brise-soleil & atap dak parapet',
    roofType: 'flat_parapet',
    roofOverhang: 0.75,
    wallMaterial: 'concrete',
    wallColor: '#94A3B8',
    roofMaterial: 'concrete',
    windowStyle: 'modern_ribbon',
    hasSunLouvers: true,
    hasFrontArcade: false,
    hasBalcony: true,
    hasVerticalGarden: false,
    useBasePlinthMaterial: true,
    baseMaterial: 'concrete',
    mullionColor: '#1E293B',
    microclimateCoolingC: -0.6,
    aestheticBonus: 10,
  },
  kolonial_heritage: {
    id: 'kolonial_heritage',
    name: 'Kolonial Heritage',
    tagline: 'Plester putih kapur, jendela lengkung & selasar kolonial',
    roofType: 'limasan',
    roofOverhang: 1.25,
    wallMaterial: 'plaster',
    wallColor: '#F8FAFC',
    roofMaterial: 'clay_tile',
    windowStyle: 'colonial_arch',
    hasSunLouvers: false,
    hasFrontArcade: true,
    hasBalcony: true,
    hasVerticalGarden: false,
    useBasePlinthMaterial: true,
    baseMaterial: 'andesite',
    mullionColor: '#1F3A2E',
    microclimateCoolingC: -1.5,
    aestheticBonus: 13,
  },
  minimalis_japandi: {
    id: 'minimalis_japandi',
    name: 'Minimalis Japandi',
    tagline: 'Kayu hangat, krem pasir, taman vertikal & atap pelana bersih',
    roofType: 'gable',
    roofOverhang: 1.05,
    wallMaterial: 'wood',
    wallColor: '#F3ECE1',
    roofMaterial: 'metal',
    windowStyle: 'minimalist_slot',
    hasSunLouvers: true,
    hasFrontArcade: false,
    hasBalcony: true,
    hasVerticalGarden: true,
    useBasePlinthMaterial: true,
    baseMaterial: 'stone',
    mullionColor: '#4A3728',
    microclimateCoolingC: -1.6,
    aestheticBonus: 15,
  },
};

export const FACADE_STYLE_LIST: FacadeStylePreset[] = [
  FACADE_STYLE_PRESETS.tropis_jawa,
  FACADE_STYLE_PRESETS.modern_brutalis,
  FACADE_STYLE_PRESETS.kolonial_heritage,
  FACADE_STYLE_PRESETS.minimalis_japandi,
];

export const FACADE_WALL_COLORS: Array<{ id: string; label: string; hex: string }> = [
  { id: 'putih_kapur', label: 'Putih Kapur', hex: '#F8FAFC' },
  { id: 'krem_jogja', label: 'Krem Paras', hex: '#F5E6CA' },
  { id: 'pasir_japandi', label: 'Pasir Hangat', hex: '#F3ECE1' },
  { id: 'beton_brutalis', label: 'Beton Ekspos', hex: '#94A3B8' },
  { id: 'bata_terakota', label: 'Bata Terakota', hex: '#B45339' },
  { id: 'sage_tropis', label: 'Hijau Sage', hex: '#C7D8C5' },
  { id: 'batu_andesit', label: 'Andesit Gelap', hex: '#475569' },
  { id: 'seal_pastel', label: 'Seal Blue Muda', hex: '#D3EFFA' },
];

export const FACADE_WALL_MATERIALS: Array<{ id: WallMaterialType; label: string }> = [
  { id: 'plaster', label: 'Plester Halus' },
  { id: 'brick', label: 'Bata Ekspos' },
  { id: 'concrete', label: 'Beton Ekspos' },
  { id: 'wood', label: 'Kisi Kayu Jati' },
  { id: 'stone', label: 'Batu Alam' },
];

/**
 * Extracts the exact Partial<BuildingInstance> patch for a selected architectural style.
 */
export function buildStyleRenovationPatch(
  styleId: FacadeArchitecturalStyleId,
  currentBuilding?: BuildingInstance
): Partial<BuildingInstance> {
  const preset = FACADE_STYLE_PRESETS[styleId];
  // Preserve flat_parapet on tall >5-floor towers only if needed, otherwise apply full style roofType cleanly
  const isVeryTallTower = (currentBuilding?.floorCount ?? 1) >= 7;
  return {
    architecturalStyle: preset.id,
    roofType: isVeryTallTower && preset.roofType === 'joglo' ? 'limasan' : preset.roofType,
    roofOverhang: preset.roofOverhang,
    wallMaterial: preset.wallMaterial,
    wallColor: preset.wallColor,
    roofMaterial: preset.roofMaterial,
    windowStyle: preset.windowStyle,
    hasSunLouvers: preset.hasSunLouvers,
    hasFrontArcade: preset.hasFrontArcade,
    hasBalcony: preset.hasBalcony,
    hasVerticalGarden: preset.hasVerticalGarden,
    useBasePlinthMaterial: preset.useBasePlinthMaterial,
    baseMaterial: preset.baseMaterial,
    mullionColor: preset.mullionColor,
  };
}

/**
 * Evaluates live Aesthetic & Microclimate scores directly from building facade properties
 * so swapping styles or materials updates architectural telemetry instantaneously.
 */
export function evaluateLiveFacadeScores(bld: BuildingInstance): {
  aestheticScore: number;
  microclimateScore: number;
  coolingDeltaC: number;
  styleLabel: string;
} {
  let aesthetic = 66;
  let microclimate = 64;
  let coolingDelta = -0.3;

  const overhang = bld.roofOverhang ?? 0.6;
  if (overhang >= 1.2) {
    aesthetic += 9;
    microclimate += 14;
    coolingDelta -= 0.7;
  } else if (overhang >= 0.85) {
    aesthetic += 6;
    microclimate += 9;
    coolingDelta -= 0.4;
  }

  if (bld.hasSunLouvers) {
    aesthetic += 6;
    microclimate += 9;
    coolingDelta -= 0.5;
  }
  if (bld.hasVerticalGarden) {
    aesthetic += 6;
    microclimate += 11;
    coolingDelta -= 0.6;
  }
  if (bld.hasFrontArcade) {
    aesthetic += 5;
    microclimate += 7;
    coolingDelta -= 0.35;
  }
  if (bld.roofType === 'joglo' || bld.roofType === 'limasan') {
    aesthetic += 6;
    microclimate += 6;
    coolingDelta -= 0.25;
  } else if (bld.roofType === 'gable') {
    aesthetic += 4;
    microclimate += 4;
  }
  if (bld.wallMaterial === 'brick' || bld.wallMaterial === 'wood' || bld.wallMaterial === 'stone') {
    aesthetic += 4;
  }
  // Light/high-albedo walls reflect solar heat better
  const hex = (bld.wallColor || '#F8FAFC').replace('#', '');
  const r = parseInt(hex.slice(0, 2), 16) || 200;
  const g = parseInt(hex.slice(2, 4), 16) || 200;
  const b = parseInt(hex.slice(4, 6), 16) || 200;
  const luminance = (0.299 * r + 0.587 * g + 0.114 * b) / 255;
  if (luminance >= 0.75) {
    microclimate += 6;
    coolingDelta -= 0.3;
  } else if (luminance < 0.38) {
    microclimate -= 5;
    coolingDelta += 0.25;
  }

  const preset = bld.architecturalStyle ? FACADE_STYLE_PRESETS[bld.architecturalStyle] : null;
  return {
    aestheticScore: Math.max(40, Math.min(99, Math.round(aesthetic))),
    microclimateScore: Math.max(35, Math.min(99, Math.round(microclimate))),
    coolingDeltaC: Number(Math.max(-2.6, Math.min(0.4, coolingDelta)).toFixed(1)),
    styleLabel: preset ? preset.name : 'Standar Nusantara',
  };
}
