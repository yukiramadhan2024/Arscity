/**
 * AestheticAdvisor.ts
 *
 * Penasihat Estetika Arscity (Aesthetic Advisor)
 * Menganalisis sub-skor terendah dan menghasilkan 3 rekomendasi perbaikan
 * paling berdampak tinggi dengan fitur 1-klik "Terapkan" dan "Urungkan" (Undo).
 */

import { CustomBuildingConfig } from '../buildings/CustomBuildingValidator';
import { AestheticEvaluationResult, evaluateCustomBuildingConfig } from './AestheticScorer';
import { AestheticRuleId } from './AestheticRules';

export type AdviceCategory = 'climate' | 'composition' | 'palette' | 'scale';

export interface AestheticAdviceItem {
  id: string;
  ruleId: AestheticRuleId;
  title: string;
  description: string;
  category: AdviceCategory;
  estimatedImpactScore: number; // Estimasi kenaikan skor (+points)
  apply: (config: CustomBuildingConfig) => {
    updatedConfig: CustomBuildingConfig;
    undoConfig: CustomBuildingConfig;
  };
}

export interface AdvisorAnalysisResult {
  buildingId: string;
  topAdviceList: AestheticAdviceItem[];
  criticalWarningsCount: number;
}

/**
 * Katalog perbaikan arsitektural terukur yang dapat langsung diterapkan ke model CAD.
 */
const ADVICE_CATALOG: Record<string, (subScoreVal: number) => AestheticAdviceItem | null> = {
  // A7: Adaptasi Iklim Tropis
  add_west_sun_louvers: (score) => {
    if (score >= 75) return null;
    return {
      id: 'add_west_sun_louvers',
      ruleId: 'A7',
      title: 'Pasang Kisi Peneduh Sisi Barat',
      description: 'Menambahkan sirip vertikal penangkal radiasi matahari sore (sun louvers) untuk menurunkan panas termal pada kaca barat.',
      category: 'climate',
      estimatedImpactScore: 16,
      apply: (config) => {
        const undoConfig = { ...config };
        const updatedConfig = {
          ...config,
          hasSunLouvers: true,
          hasVerticalSecondarySkin: true
        };
        return { updatedConfig, undoConfig };
      }
    };
  },

  expand_roof_overhang: (score) => {
    if (score >= 80) return null;
    return {
      id: 'expand_roof_overhang',
      ruleId: 'A7',
      title: 'Perlebar Teritisan Atap ke 1,2 Meter',
      description: 'Memperpanjang overstek atap untuk memayungi dinding dari tampias air hujan lebat dan terik radiasi langsung.',
      category: 'climate',
      estimatedImpactScore: 12,
      apply: (config) => {
        const undoConfig = { ...config };
        const updatedConfig = {
          ...config,
          roofOverhang: Math.max(1.2, config.roofOverhang + 0.4)
        };
        return { updatedConfig, undoConfig };
      }
    };
  },

  // A8: Detail Skala Manusia Lantai Dasar
  add_plinth_and_arcade: (score) => {
    if (score >= 80) return null;
    return {
      id: 'add_plinth_and_arcade',
      ruleId: 'A8',
      title: 'Tambahkan Plinth Batu dan Arkade Pejalan Kaki',
      description: 'Mempertegas dasar bangunan dengan batu alam andesit setinggi 45 cm untuk memberikan skala visual yang bersahabat.',
      category: 'scale',
      estimatedImpactScore: 10,
      apply: (config) => {
        const undoConfig = { ...config };
        const updatedConfig = {
          ...config,
          useBasePlinthMaterial: true,
          baseMaterial: 'andesite',
          hasFrontArcade: config.floorCount >= 2
        };
        return { updatedConfig, undoConfig };
      }
    };
  },

  // A5: Palet Warna Harmonis
  neutralize_palette: (score) => {
    if (score >= 75) return null;
    return {
      id: 'neutralize_palette',
      ruleId: 'A5',
      title: 'Harmonisasi Palet Netral Tropis',
      description: 'Menerapkan formula 60-30-10 dengan warna dasar Putih Kapur (#F8FAFC) dan aksen terukur.',
      category: 'palette',
      estimatedImpactScore: 14,
      apply: (config) => {
        const undoConfig = { ...config };
        const updatedConfig = {
          ...config,
          wallColor: '#F8FAFC',
          wallMaterial: 'plaster' as const
        };
        return { updatedConfig, undoConfig };
      }
    };
  },

  // A4: Proporsi Modular
  align_to_3m_module: (score) => {
    if (score >= 80) return null;
    return {
      id: 'align_to_3m_module',
      ruleId: 'A4',
      title: 'Rasionalisasi Bentang ke Modul 3,0 Meter',
      description: 'Menyelaraskan lebar bentang bangunan ke kelipatan modul 3,0 m untuk proporsi struktural yang tertib.',
      category: 'composition',
      estimatedImpactScore: 8,
      apply: (config) => {
        const undoConfig = { ...config };
        const newWidth = Math.max(6, Math.round(config.width / 3.0) * 3);
        const newLength = Math.max(6, Math.round(config.length / 3.0) * 3);
        const updatedConfig = {
          ...config,
          width: newWidth,
          length: config.roofType === 'joglo' ? newWidth : newLength
        };
        return { updatedConfig, undoConfig };
      }
    };
  },

  // A2 & A6: Keteraturan Jendela
  regularize_fenestration: (score) => {
    if (score >= 75) return null;
    return {
      id: 'regularize_fenestration',
      ruleId: 'A2',
      title: 'Standardisasi Irama Bukaan Jendela',
      description: 'Mengubah gaya jendela menjadi bukaan ribbon horizontal modular untuk menghasilkan keteraturan fasad yang tenang.',
      category: 'composition',
      estimatedImpactScore: 12,
      apply: (config) => {
        const undoConfig = { ...config };
        const updatedConfig = {
          ...config,
          windowStyle: 'modern_ribbon' as const
        };
        return { updatedConfig, undoConfig };
      }
    };
  }
};

/**
 * Menghasilkan maksimal 3 saran perbaikan terbaik berdasarkan hasil evaluasi skor bangunan saat ini.
 */
export function generateTopAestheticAdvice(
  evaluation: AestheticEvaluationResult,
  currentConfig?: CustomBuildingConfig
): AestheticAdviceItem[] {
  // Urutkan sub-skor dari yang paling rendah (memiliki ruang perbaikan terbesar)
  const sortedSubScores = Object.values(evaluation.subScores)
    .sort((a, b) => a.score - b.score);

  const candidateAdvice: AestheticAdviceItem[] = [];

  for (const sub of sortedSubScores) {
    if (sub.score >= 85) continue; // Sudah sangat baik, tidak butuh saran perbaikan prioritas

    if (sub.ruleId === 'A7') {
      const a1 = ADVICE_CATALOG.add_west_sun_louvers(sub.score);
      if (a1) candidateAdvice.push(a1);
      const a2 = ADVICE_CATALOG.expand_roof_overhang(sub.score);
      if (a2) candidateAdvice.push(a2);
    } else if (sub.ruleId === 'A8') {
      const a = ADVICE_CATALOG.add_plinth_and_arcade(sub.score);
      if (a) candidateAdvice.push(a);
    } else if (sub.ruleId === 'A5') {
      const a = ADVICE_CATALOG.neutralize_palette(sub.score);
      if (a) candidateAdvice.push(a);
    } else if (sub.ruleId === 'A4') {
      const a = ADVICE_CATALOG.align_to_3m_module(sub.score);
      if (a) candidateAdvice.push(a);
    } else if (sub.ruleId === 'A2' || sub.ruleId === 'A6') {
      const a = ADVICE_CATALOG.regularize_fenestration(sub.score);
      if (a) candidateAdvice.push(a);
    }

    if (candidateAdvice.length >= 5) break;
  }

  // Ambil top 3 saran dengan dampak estimasi tertinggi
  return candidateAdvice
    .sort((a, b) => b.estimatedImpactScore - a.estimatedImpactScore)
    .slice(0, 3);
}

/**
 * Menjalankan analisis penasihat lengkap terhadap konfigurasi gedung.
 */
export function adviseBuildingDesign(config: CustomBuildingConfig): AdvisorAnalysisResult {
  const evalResult = evaluateCustomBuildingConfig(config);
  const topAdviceList = generateTopAestheticAdvice(evalResult, config);

  return {
    buildingId: config.buildingName,
    topAdviceList,
    criticalWarningsCount: evalResult.warnings.length
  };
}
