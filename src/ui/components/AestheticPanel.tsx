import React, { useState, useMemo } from 'react';
import {
  Sparkles,
  Star,
  HelpCircle,
  ChevronDown,
  ChevronUp,
  CheckCircle2,
  AlertTriangle,
  RotateCcw,
  Check,
  BookOpen,
  Sliders,
  Eye,
  Grid,
  Layers,
  Crosshair,
  X,
  ShieldCheck,
  Info
} from 'lucide-react';
import { CustomBuildingConfig } from '../../buildings/CustomBuildingValidator';
import {
  AestheticRuleId,
  AESTHETIC_RULE_DEFINITIONS,
  AESTHETIC_RULE_WEIGHTS,
  evaluateCustomBuildingConfig,
  generateTopAestheticAdvice,
  AestheticAdviceItem,
  AestheticEvaluationResult
} from '../../aesthetics';
import { proceduralAudio } from '../../audio/ProceduralAudio';
import { showSnackbar } from '../state/useSnackbarStore';

export interface AestheticOverlayToggles {
  showSymmetryAxis: boolean;
  showModuleGrid: boolean;
  showPaletteTriad: boolean;
  showFocalPoints: boolean;
}

export interface AestheticPanelProps {
  config: CustomBuildingConfig;
  onApplyConfig: (updated: CustomBuildingConfig, undo?: CustomBuildingConfig) => void;
  freeMode: boolean;
  onToggleFreeMode: (active: boolean) => void;
  overlayToggles?: AestheticOverlayToggles;
  onToggleOverlay?: (key: keyof AestheticOverlayToggles) => void;
}

export const AestheticPanel: React.FC<AestheticPanelProps> = ({
  config,
  onApplyConfig,
  freeMode,
  onToggleFreeMode,
  overlayToggles = {
    showSymmetryAxis: false,
    showModuleGrid: false,
    showPaletteTriad: false,
    showFocalPoints: false
  },
  onToggleOverlay
}) => {
  // Evaluasi estetika deterministik
  const evalResult: AestheticEvaluationResult = useMemo(() => {
    return evaluateCustomBuildingConfig(config);
  }, [config]);

  // Top 3 saran perbaikan dari Aesthetic Advisor
  const topAdviceList = useMemo(() => {
    return generateTopAestheticAdvice(evalResult, config);
  }, [evalResult, config]);

  // Status Accordion untuk 10 sub-aturan (A1 s/d A10)
  const [expandedRules, setExpandedRules] = useState<Record<string, boolean>>({
    A1: false,
    A7: true // Adaptasi iklim tropis dibuka default karena bobot tertinggi (22%)
  });

  // Modal Glosarium Edukatif "Kenapa?"
  const [showGlossaryModal, setShowGlossaryModal] = useState<boolean>(false);

  // Riwayat Undo lokal untuk 1-klik advisor
  const [lastUndoConfig, setLastUndoConfig] = useState<CustomBuildingConfig | null>(null);
  const [lastAppliedTitle, setLastAppliedTitle] = useState<string | null>(null);

  const toggleAccordion = (ruleId: string) => {
    proceduralAudio.playTaptic('light');
    setExpandedRules((prev) => ({
      ...prev,
      [ruleId]: !prev[ruleId]
    }));
  };

  const handleApplyAdvice = (item: AestheticAdviceItem) => {
    proceduralAudio.playTaptic('selection');
    const { updatedConfig, undoConfig } = item.apply(config);
    setLastUndoConfig(undoConfig);
    setLastAppliedTitle(item.title);
    onApplyConfig(updatedConfig, undoConfig);

    showSnackbar({
      variant: 'info',
      title: 'Saran Estetika Diterapkan',
      detail: `${item.title} (+${item.estimatedImpactScore} Poin)`,
      groupKey: 'cad_aesthetic_advice'
    });
  };

  const handleUndo = () => {
    if (!lastUndoConfig) return;
    proceduralAudio.playTaptic('light');
    onApplyConfig(lastUndoConfig);
    showSnackbar({
      variant: 'info',
      title: 'Perubahan Estetika Diurungkan',
      detail: lastAppliedTitle ? `Membatalkan "${lastAppliedTitle}"` : 'Konfigurasi sebelumnya dipulihkan',
      groupKey: 'cad_aesthetic_undo'
    });
    setLastUndoConfig(null);
    setLastAppliedTitle(null);
  };

  // Skor efektif dengan mempertimbangkan Mode Bebas
  const effectiveScore = freeMode ? 100 : evalResult.totalScore;
  const effectiveStars = freeMode ? 3 : evalResult.starRating;
  const effectiveTier = freeMode ? 'Mode Bebas' : evalResult.ratingTier;

  // Warna aksen skor berdasarkan tier
  const scoreColor = effectiveScore >= 80 ? '#10B981' : effectiveScore >= 60 ? '#F59E0B' : '#FD6E8E';

  const ruleOrder: AestheticRuleId[] = ['A1', 'A2', 'A3', 'A4', 'A5', 'A6', 'A7', 'A8', 'A9', 'A10'];

  return (
    <div
      className="aesthetic-panel"
      style={{
        display: 'flex',
        flexDirection: 'column',
        gap: '12px',
        color: '#072D59',
        fontFamily: 'var(--font-sans)'
      }}
    >
      {/* 1. Header Kartu Skor Estetika Utama */}
      <div
        style={{
          background: 'linear-gradient(135deg, #DBF2FC 0%, #EFF8FD 100%)',
          borderRadius: '16px',
          border: '1.5px solid rgba(7, 45, 89, 0.18)',
          padding: '16px',
          boxShadow: '0 4px 16px rgba(7, 45, 89, 0.08)'
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '10px' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
            <div
              style={{
                width: '32px',
                height: '32px',
                borderRadius: '10px',
                background: '#FD6E8E',
                border: '1.5px solid #072D59',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                color: '#072D59',
                boxShadow: '2px 2px 0px #072D59'
              }}
            >
              <Sparkles size={16} strokeWidth={2.2} />
            </div>
            <div>
              <div style={{ fontSize: '13px', fontWeight: 800, color: '#072D59', letterSpacing: '-0.01em' }}>
                Skor Estetika Arsitektur
              </div>
              <div style={{ fontSize: '11px', color: '#133F6E', fontWeight: 500 }}>
                10 Tolok Ukur Komposisi &amp; Iklim Tropis
              </div>
            </div>
          </div>

          {/* Tombol Kenapa? (Glosarium & Literatur) */}
          <button
            type="button"
            onClick={() => {
              proceduralAudio.playTaptic('light');
              setShowGlossaryModal(true);
            }}
            className="btn-3d-pastel-light"
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: '5px',
              padding: '5px 10px',
              borderRadius: '8px',
              border: '1.5px solid #072D59',
              background: '#FFFFFF',
              color: '#072D59',
              fontSize: '11px',
              fontWeight: 700,
              cursor: 'pointer'
            }}
            title="Buka penjelasan ilmiah dan rujukan literatur"
          >
            <BookOpen size={13} strokeWidth={2.2} />
            <span>Kenapa?</span>
          </button>
        </div>

        {/* Angka Skor Besar & Bintang */}
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            background: '#FFFFFF',
            borderRadius: '12px',
            border: '1px solid rgba(7, 45, 89, 0.14)',
            padding: '12px 16px'
          }}
        >
          <div>
            <div style={{ display: 'flex', alignItems: 'baseline', gap: '6px' }}>
              <span
                style={{
                  fontSize: '32px',
                  fontWeight: 900,
                  color: scoreColor,
                  lineHeight: 1,
                  fontFamily: 'var(--font-mono)'
                }}
              >
                {effectiveScore}
              </span>
              <span style={{ fontSize: '13px', fontWeight: 700, color: '#133F6E' }}>/100</span>
            </div>
            <div
              style={{
                fontSize: '11px',
                fontWeight: 700,
                color: scoreColor,
                marginTop: '4px',
                textTransform: 'uppercase',
                letterSpacing: '0.04em'
              }}
            >
              {effectiveTier}
            </div>
          </div>

          {/* Rating Bintang (1 s/d 3 Bintang) */}
          <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-end', gap: '4px' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: '3px' }}>
              {[1, 2, 3].map((starIdx) => (
                <Star
                  key={starIdx}
                  size={18}
                  fill={starIdx <= effectiveStars ? '#F59E0B' : '#E2E8F0'}
                  color={starIdx <= effectiveStars ? '#B45309' : '#CBD5E1'}
                  strokeWidth={2}
                />
              ))}
            </div>
            <span style={{ fontSize: '10px', color: '#133F6E', fontWeight: 600 }}>
              {effectiveStars} dari 3 Bintang
            </span>
          </div>
        </div>

        {/* Saklar Mode Bebas (Free Mode) */}
        <div
          style={{
            marginTop: '10px',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            background: freeMode ? 'rgba(253, 110, 142, 0.18)' : 'rgba(7, 45, 89, 0.05)',
            border: `1px solid ${freeMode ? '#FD6E8E' : 'rgba(7, 45, 89, 0.12)'}`,
            borderRadius: '10px',
            padding: '8px 12px'
          }}
        >
          <div>
            <div style={{ fontSize: '11.5px', fontWeight: 700, color: '#072D59' }}>
              Mode Bebas
            </div>
            <div style={{ fontSize: '10.5px', color: '#133F6E', fontWeight: 500 }}>
              {freeMode
                ? 'Peringatan estetika dinonaktifkan untuk kebebasan eksplorasi bentuk'
                : 'Membungkam peringatan estetika tanpa menonaktifkan kode bangunan'}
            </div>
          </div>
          <label className="ios-switch" style={{ flexShrink: 0, marginLeft: '8px' }}>
            <input
              type="checkbox"
              checked={freeMode}
              onChange={(e) => {
                proceduralAudio.playTaptic('selection');
                onToggleFreeMode(e.target.checked);
              }}
              aria-label="Aktifkan Mode Bebas"
            />
            <span className="ios-switch-slider" />
          </label>
        </div>

        {/* Banner Peringatan Mode Bebas */}
        {freeMode && (
          <div
            style={{
              marginTop: '8px',
              background: '#FFF7ED',
              border: '1px solid #FDBA74',
              borderRadius: '8px',
              padding: '8px 10px',
              fontSize: '11px',
              color: '#9A3412',
              display: 'flex',
              alignItems: 'center',
              gap: '6px'
            }}
          >
            <ShieldCheck size={14} color="#EA580C" style={{ flexShrink: 0 }} />
            <span>
              Pemeriksaan struktur keselamatan dan Building Code tetap aktif 100%.
            </span>
          </div>
        )}
      </div>

      {/* 2. Top 3 Saran 1-Klik Penasihat Estetika (Advisor) */}
      <div
        style={{
          background: '#FFFFFF',
          borderRadius: '16px',
          border: '1.5px solid rgba(7, 45, 89, 0.16)',
          padding: '14px',
          boxShadow: '0 2px 8px rgba(7, 45, 89, 0.05)'
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '10px' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
            <Sparkles size={14} color="#FD6E8E" />
            <span style={{ fontSize: '11px', fontWeight: 800, color: '#072D59', textTransform: 'uppercase', letterSpacing: '0.04em' }}>
              Top 3 Saran Penasihat Estetika
            </span>
          </div>
          {lastUndoConfig && (
            <button
              type="button"
              onClick={handleUndo}
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: '4px',
                padding: '4px 8px',
                borderRadius: '6px',
                border: '1px solid #072D59',
                background: '#DBF2FC',
                color: '#072D59',
                fontSize: '10px',
                fontWeight: 700,
                cursor: 'pointer'
              }}
              title="Kembalikan konfigurasi sebelum perbaikan terakhir"
            >
              <RotateCcw size={11} />
              <span>Urungkan</span>
            </button>
          )}
        </div>

        {topAdviceList.length === 0 ? (
          <div
            style={{
              padding: '12px',
              background: '#F0FDF4',
              borderRadius: '10px',
              border: '1px solid #BBF7D0',
              color: '#166534',
              fontSize: '11.5px',
              display: 'flex',
              alignItems: 'center',
              gap: '8px'
            }}
          >
            <CheckCircle2 size={16} color="#16a34a" />
            <span>Komposisi arsitektur telah optimal dan memenuhi tolok ukur estetika tropis.</span>
          </div>
        ) : (
          <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
            {topAdviceList.map((item, idx) => (
              <div
                key={item.id}
                style={{
                  background: '#EFF8FD',
                  borderRadius: '10px',
                  border: '1px solid rgba(7, 45, 89, 0.12)',
                  padding: '10px 12px',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  gap: '8px'
                }}
              >
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '6px', marginBottom: '2px' }}>
                    <span
                      style={{
                        fontSize: '9px',
                        fontWeight: 800,
                        color: '#072D59',
                        background: '#DBF2FC',
                        border: '1px solid rgba(7, 45, 89, 0.20)',
                        padding: '1px 5px',
                        borderRadius: '4px'
                      }}
                    >
                      {item.ruleId}
                    </span>
                    <span
                      style={{
                        fontSize: '10px',
                        fontWeight: 700,
                        color: '#166534',
                        background: '#DCFCE7',
                        padding: '1px 5px',
                        borderRadius: '4px'
                      }}
                    >
                      +{item.estimatedImpactScore} Poin
                    </span>
                  </div>
                  <div style={{ fontSize: '11.5px', fontWeight: 700, color: '#072D59', lineHeight: 1.3 }}>
                    {item.title}
                  </div>
                  <div style={{ fontSize: '10.5px', color: '#133F6E', marginTop: '2px', lineHeight: 1.3 }}>
                    {item.description}
                  </div>
                </div>

                <button
                  type="button"
                  onClick={() => handleApplyAdvice(item)}
                  className="btn-3d-pastel-pink"
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    gap: '4px',
                    padding: '6px 10px',
                    borderRadius: '8px',
                    border: '1.5px solid #072D59',
                    fontSize: '11px',
                    fontWeight: 700,
                    cursor: 'pointer',
                    flexShrink: 0
                  }}
                >
                  <Check size={12} strokeWidth={2.5} />
                  <span>Terapkan</span>
                </button>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* 3. Kontrol Overlay Visual CAD */}
      {onToggleOverlay && (
        <div
          style={{
            background: '#FFFFFF',
            borderRadius: '16px',
            border: '1.5px solid rgba(7, 45, 89, 0.16)',
            padding: '14px',
            boxShadow: '0 2px 8px rgba(7, 45, 89, 0.05)'
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: '6px', marginBottom: '10px' }}>
            <Layers size={14} color="#072D59" />
            <span style={{ fontSize: '11px', fontWeight: 800, color: '#072D59', textTransform: 'uppercase', letterSpacing: '0.04em' }}>
              Kontrol Overlay Visual CAD
            </span>
          </div>

          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '6px' }}>
            {/* Sumbu Simetri */}
            <button
              type="button"
              onClick={() => {
                proceduralAudio.playTaptic('light');
                onToggleOverlay('showSymmetryAxis');
              }}
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: '6px',
                padding: '6px 8px',
                borderRadius: '8px',
                border: overlayToggles.showSymmetryAxis ? '1.5px solid #072D59' : '1px solid rgba(7, 45, 89, 0.16)',
                background: overlayToggles.showSymmetryAxis ? '#FD6E8E' : '#EFF8FD',
                color: '#072D59',
                fontSize: '10.5px',
                fontWeight: 700,
                cursor: 'pointer',
                textAlign: 'left'
              }}
            >
              <Eye size={12} />
              <span>Sumbu Simetri (A1)</span>
            </button>

            {/* Grid Modul 3m */}
            <button
              type="button"
              onClick={() => {
                proceduralAudio.playTaptic('light');
                onToggleOverlay('showModuleGrid');
              }}
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: '6px',
                padding: '6px 8px',
                borderRadius: '8px',
                border: overlayToggles.showModuleGrid ? '1.5px solid #072D59' : '1px solid rgba(7, 45, 89, 0.16)',
                background: overlayToggles.showModuleGrid ? '#FD6E8E' : '#EFF8FD',
                color: '#072D59',
                fontSize: '10.5px',
                fontWeight: 700,
                cursor: 'pointer',
                textAlign: 'left'
              }}
            >
              <Grid size={12} />
              <span>Grid Modul 3m (A4)</span>
            </button>

            {/* Diagram 60-30-10 */}
            <button
              type="button"
              onClick={() => {
                proceduralAudio.playTaptic('light');
                onToggleOverlay('showPaletteTriad');
              }}
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: '6px',
                padding: '6px 8px',
                borderRadius: '8px',
                border: overlayToggles.showPaletteTriad ? '1.5px solid #072D59' : '1px solid rgba(7, 45, 89, 0.16)',
                background: overlayToggles.showPaletteTriad ? '#FD6E8E' : '#EFF8FD',
                color: '#072D59',
                fontSize: '10.5px',
                fontWeight: 700,
                cursor: 'pointer',
                textAlign: 'left'
              }}
            >
              <Sliders size={12} />
              <span>Diagram 60-30-10 (A5)</span>
            </button>

            {/* Titik Fokus */}
            <button
              type="button"
              onClick={() => {
                proceduralAudio.playTaptic('light');
                onToggleOverlay('showFocalPoints');
              }}
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: '6px',
                padding: '6px 8px',
                borderRadius: '8px',
                border: overlayToggles.showFocalPoints ? '1.5px solid #072D59' : '1px solid rgba(7, 45, 89, 0.16)',
                background: overlayToggles.showFocalPoints ? '#FD6E8E' : '#EFF8FD',
                color: '#072D59',
                fontSize: '10.5px',
                fontWeight: 700,
                cursor: 'pointer',
                textAlign: 'left'
              }}
            >
              <Crosshair size={12} />
              <span>Titik Fokus (A3)</span>
            </button>
          </div>
        </div>
      )}

      {/* 4. Rincian 10 Sub-Skor Estetika (A1 s/d A10) - Accordion */}
      <div
        style={{
          background: '#FFFFFF',
          borderRadius: '16px',
          border: '1.5px solid rgba(7, 45, 89, 0.16)',
          padding: '14px',
          boxShadow: '0 2px 8px rgba(7, 45, 89, 0.05)'
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '10px' }}>
          <span style={{ fontSize: '11px', fontWeight: 800, color: '#072D59', textTransform: 'uppercase', letterSpacing: '0.04em' }}>
            Rincian 10 Parameter Estetika
          </span>
          <span style={{ fontSize: '10px', color: '#133F6E', fontWeight: 600 }}>
            Total Bobot: 100 Poin
          </span>
        </div>

        <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
          {ruleOrder.map((ruleId) => {
            const def = AESTHETIC_RULE_DEFINITIONS[ruleId];
            const sub = evalResult.subScores[ruleId];
            if (!sub) return null;

            const isExpanded = Boolean(expandedRules[ruleId]);
            const subScoreColor = sub.score >= 80 ? '#10B981' : sub.score >= 60 ? '#F59E0B' : '#FD6E8E';

            return (
              <div
                key={ruleId}
                style={{
                  borderRadius: '10px',
                  border: '1px solid rgba(7, 45, 89, 0.14)',
                  background: isExpanded ? '#EFF8FD' : '#FFFFFF',
                  overflow: 'hidden',
                  transition: 'all 0.15s ease'
                }}
              >
                {/* Header Sub-Skor */}
                <button
                  type="button"
                  onClick={() => toggleAccordion(ruleId)}
                  style={{
                    width: '100%',
                    padding: '8px 12px',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    background: 'transparent',
                    border: 'none',
                    cursor: 'pointer',
                    textAlign: 'left',
                    gap: '8px'
                  }}
                  aria-expanded={isExpanded}
                >
                  <div style={{ display: 'flex', alignItems: 'center', gap: '6px', minWidth: 0, flex: 1 }}>
                    <span
                      style={{
                        fontSize: '10px',
                        fontWeight: 800,
                        color: '#072D59',
                        background: '#DBF2FC',
                        border: '1px solid rgba(7, 45, 89, 0.20)',
                        padding: '1px 5px',
                        borderRadius: '4px'
                      }}
                    >
                      {ruleId}
                    </span>
                    <span
                      style={{
                        fontSize: '11.5px',
                        fontWeight: 700,
                        color: '#072D59',
                        whiteSpace: 'nowrap',
                        overflow: 'hidden',
                        textOverflow: 'ellipsis'
                      }}
                    >
                      {def.name}
                    </span>
                    <span style={{ fontSize: '9.5px', color: '#133F6E', fontWeight: 600 }}>
                      ({def.weight}%)
                    </span>
                  </div>

                  <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexShrink: 0 }}>
                    <span
                      style={{
                        fontSize: '12px',
                        fontWeight: 800,
                        color: subScoreColor,
                        fontFamily: 'var(--font-mono)'
                      }}
                    >
                      {sub.score}
                    </span>
                    {isExpanded ? <ChevronUp size={14} color="#072D59" /> : <ChevronDown size={14} color="#072D59" />}
                  </div>
                </button>

                {/* Progress Bar Indikator Visual */}
                <div style={{ height: '3px', background: 'rgba(7, 45, 89, 0.08)', width: '100%' }}>
                  <div
                    style={{
                      height: '100%',
                      width: `${sub.score}%`,
                      background: subScoreColor,
                      transition: 'width 0.3s ease'
                    }}
                  />
                </div>

                {/* Body Lipatan Accordion */}
                {isExpanded && (
                  <div
                    style={{
                      padding: '10px 12px',
                      fontSize: '11px',
                      lineHeight: 1.4,
                      display: 'flex',
                      flexDirection: 'column',
                      gap: '6px',
                      borderTop: '1px solid rgba(7, 45, 89, 0.08)'
                    }}
                  >
                    <div style={{ color: '#072D59', fontWeight: 500 }}>
                      {def.description}
                    </div>

                    <div style={{ fontSize: '10px', color: '#133F6E', fontStyle: 'italic' }}>
                      Rujukan: {def.academicCitation}
                    </div>

                    <div style={{ fontSize: '10px', color: '#0F3D75', fontWeight: 600 }}>
                      Kriteria Ideal: {def.idealRangeSummary}
                    </div>

                    {/* Peringatan Sub-Skor (hanya jika Mode Bebas nonaktif) */}
                    {!freeMode && sub.warnings && sub.warnings.length > 0 && (
                      <div
                        style={{
                          marginTop: '4px',
                          background: '#FEF2F2',
                          border: '1px solid #FECACA',
                          borderRadius: '6px',
                          padding: '6px 8px',
                          display: 'flex',
                          flexDirection: 'column',
                          gap: '2px'
                        }}
                      >
                        {sub.warnings.map((w, wIdx) => (
                          <div key={wIdx} style={{ display: 'flex', alignItems: 'flex-start', gap: '4px', color: '#B91C1C', fontSize: '10.5px' }}>
                            <AlertTriangle size={11} style={{ flexShrink: 0, marginTop: '2px' }} />
                            <span>{w}</span>
                          </div>
                        ))}
                      </div>
                    )}

                    {/* Rekomendasi Sub-Skor */}
                    {sub.recommendations && sub.recommendations.length > 0 && (
                      <div
                        style={{
                          marginTop: '2px',
                          background: '#EFF8FD',
                          border: '1px solid #BAE6FD',
                          borderRadius: '6px',
                          padding: '6px 8px',
                          display: 'flex',
                          flexDirection: 'column',
                          gap: '2px'
                        }}
                      >
                        {sub.recommendations.map((r, rIdx) => (
                          <div key={rIdx} style={{ display: 'flex', alignItems: 'flex-start', gap: '4px', color: '#0369A1', fontSize: '10.5px' }}>
                            <Info size={11} style={{ flexShrink: 0, marginTop: '2px' }} />
                            <span>{r}</span>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </div>

      {/* 5. Modal Glosarium Edukatif & Rujukan Literatur ("Kenapa?") */}
      {showGlossaryModal && (
        <div
          style={{
            position: 'fixed',
            inset: 0,
            zIndex: 100000,
            background: 'rgba(7, 45, 89, 0.45)',
            backdropFilter: 'blur(8px)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            padding: '16px'
          }}
          role="dialog"
          aria-modal="true"
          aria-labelledby="glossary-modal-title"
        >
          <div
            style={{
              width: '580px',
              maxWidth: '94vw',
              maxHeight: '86vh',
              background: '#FFFFFF',
              borderRadius: '20px',
              border: '2px solid #072D59',
              boxShadow: '0 20px 40px rgba(7, 45, 89, 0.25)',
              display: 'flex',
              flexDirection: 'column',
              overflow: 'hidden'
            }}
          >
            {/* Header Modal */}
            <div
              style={{
                padding: '16px 20px',
                background: '#072D59',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                color: '#DBF2FC'
              }}
            >
              <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
                <BookOpen size={18} color="#FD6E8E" />
                <div>
                  <h3 id="glossary-modal-title" style={{ margin: 0, fontSize: '14px', fontWeight: 800 }}>
                    Dasar Ilmiah &amp; Glosarium Estetika Arscity
                  </h3>
                  <div style={{ fontSize: '11px', color: 'rgba(219, 242, 252, 0.85)', marginTop: '2px' }}>
                    Formulasi Matematis 10 Aturan Arsitektur (A1 s/d A10)
                  </div>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setShowGlossaryModal(false)}
                className="btn-3d-pastel-pink"
                style={{
                  width: '28px',
                  height: '28px',
                  borderRadius: '50%',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  cursor: 'pointer',
                  padding: 0
                }}
                aria-label="Tutup Glosarium"
              >
                <X size={14} color="#072D59" strokeWidth={2.5} />
              </button>
            </div>

            {/* Disclaimer Bar */}
            <div
              style={{
                padding: '10px 16px',
                background: '#FEF3C7',
                borderBottom: '1px solid #FCD34D',
                fontSize: '11px',
                color: '#92400E',
                display: 'flex',
                alignItems: 'center',
                gap: '8px'
              }}
            >
              <Info size={14} color="#B45309" style={{ flexShrink: 0 }} />
              <div>
                <strong>Pemberitahuan Akademik:</strong> Model sederhana untuk belajar — Belum diverifikasi manusia secara empiris.
              </div>
            </div>

            {/* Isi Glosarium Daftar 10 Aturan */}
            <div
              style={{
                padding: '16px 20px',
                overflowY: 'auto',
                display: 'flex',
                flexDirection: 'column',
                gap: '12px'
              }}
            >
              {ruleOrder.map((ruleId) => {
                const def = AESTHETIC_RULE_DEFINITIONS[ruleId];
                return (
                  <div
                    key={ruleId}
                    style={{
                      padding: '10px 14px',
                      borderRadius: '12px',
                      background: '#EFF8FD',
                      border: '1px solid rgba(7, 45, 89, 0.14)'
                    }}
                  >
                    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '4px' }}>
                      <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                        <span
                          style={{
                            fontSize: '10px',
                            fontWeight: 800,
                            color: '#072D59',
                            background: '#DBF2FC',
                            border: '1px solid rgba(7, 45, 89, 0.20)',
                            padding: '1px 6px',
                            borderRadius: '4px'
                          }}
                        >
                          {ruleId}
                        </span>
                        <span style={{ fontSize: '12px', fontWeight: 800, color: '#072D59' }}>
                          {def.name}
                        </span>
                      </div>
                      <span style={{ fontSize: '10px', fontWeight: 700, color: '#133F6E' }}>
                        Bobot {def.weight}%
                      </span>
                    </div>

                    <div style={{ fontSize: '11.5px', color: '#072D59', lineHeight: 1.4, marginBottom: '6px' }}>
                      {def.description}
                    </div>

                    <div
                      style={{
                        padding: '6px 8px',
                        background: '#FFFFFF',
                        borderRadius: '6px',
                        border: '1px solid rgba(7, 45, 89, 0.10)',
                        fontSize: '10.5px',
                        color: '#133F6E',
                        display: 'flex',
                        flexDirection: 'column',
                        gap: '2px'
                      }}
                    >
                      <div>
                        <strong>Literatur Terverifikasi:</strong> {def.academicCitation}
                      </div>
                      <div>
                        <strong>Rentang Ideal:</strong> {def.idealRangeSummary}
                      </div>
                    </div>
                  </div>
                );
              })}

              {/* Rujukan Lengkap Buku & Jurnal */}
              <div
                style={{
                  marginTop: '8px',
                  padding: '12px',
                  background: '#F8FAFC',
                  borderRadius: '12px',
                  border: '1px solid #E2E8F0',
                  fontSize: '10.5px',
                  color: '#475569',
                  lineHeight: 1.5
                }}
              >
                <div style={{ fontWeight: 800, color: '#072D59', marginBottom: '6px', fontSize: '11px' }}>
                  DAFTAR RUJUKAN LITERATUR ARSITEKTUR &amp; TATA KOTA
                </div>
                <ul style={{ margin: 0, paddingLeft: '16px' }}>
                  <li>Arnheim, R. (1977). <em>The Dynamics of Architectural Form</em>. University of California Press.</li>
                  <li>Wertheimer, M. (1923). <em>Laws of Organization in Perceptual Forms</em>. Psychologische Forschung.</li>
                  <li>Alexander, C. et al. (1977). <em>A Pattern Language</em> (Pattern 110: Main Entrance). Oxford University Press.</li>
                  <li>Vitruvius Pollio, M. <em>De Architectura</em> (Buku III: Komposisi Simetri dan Modul Rasional).</li>
                  <li>Itten, J. (1961). <em>The Art of Color</em>. Reinhold Publishing.</li>
                  <li>Venturi, R. (1966). <em>Complexity and Contradiction in Architecture</em>. Museum of Modern Art.</li>
                  <li>SNI 03-6389-2000. <em>Konservasi Energi Selubung Bangunan pada Bangunan Gedung</em>. BSN.</li>
                  <li>Gehl, J. (2010). <em>Cities for People</em>. Island Press.</li>
                  <li>Jacobs, A. B. (1993). <em>Great Streets</em>. MIT Press.</li>
                  <li>Permen PUPR No. 05/PRT/M/2008. <em>Pedoman Penyediaan dan Pemanfaatan Ruang Terbuka Hijau di Kawasan Perkotaan</em>.</li>
                </ul>
              </div>
            </div>

            {/* Footer Modal */}
            <div
              style={{
                padding: '12px 20px',
                background: '#EFF8FD',
                borderTop: '1px solid rgba(7, 45, 89, 0.12)',
                display: 'flex',
                justifyContent: 'flex-end'
              }}
            >
              <button
                type="button"
                onClick={() => setShowGlossaryModal(false)}
                className="btn-3d-pastel-pink"
                style={{
                  padding: '7px 20px',
                  borderRadius: '10px',
                  fontSize: '11.5px',
                  fontWeight: 700,
                  cursor: 'pointer'
                }}
              >
                Tutup Glosarium
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
