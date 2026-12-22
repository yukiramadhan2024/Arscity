import type { Engine } from '../core/engine/Engine';
import { analyzeStreetCorridor } from '../aesthetics';
import { cityScoreAnalyzer } from '../analysis/CityScoreAnalyzer';
import { proceduralAudio } from '../audio/ProceduralAudio';
import { ROAD_PROFILES } from '../roads/RoadTypes';

export interface A1ToA10CriterionScore {
  code: 'A1' | 'A2' | 'A3' | 'A4' | 'A5' | 'A6' | 'A7' | 'A8' | 'A9' | 'A10';
  label: string;
  score: number; // 0..100
}

export interface MasterplanSheetData {
  projectTitle: string;
  studioVersion: string;
  generatedDateIso: string;
  worldSizeM: number;
  scaleLabel: string;
  buildingCount: number;
  lotCount: number;
  roadLengthKm: number;
  kdbPercent: number;
  kdhPercent: number;
  estimatedTempC: number;
  brt: {
    activeBusCount: number;
    stopCount: number;
    walkabilityScore: number;
    privateCarReductionPct: number;
  };
  utilities: {
    drainageTier: number;
    drainageLoadPct: number;
    waterLoadPct: number;
    powerLoadPct: number;
    rooftopSolarEnabled: boolean;
    solarGridReductionPct: number;
    sustainabilityScore: number;
  };
  aesthetics: {
    overallScore: number;
    criteria: A1ToA10CriterionScore[];
  };
  viewportDataUrl: string | null;
  vectorPlanSvg: string;
}

// Strictly matches DESIGN.md v7.1 Section 6.2 official A1-A10 Aesthetic Logic Engine criteria
const A1_A10_LABELS: ReadonlyArray<{ code: A1ToA10CriterionScore['code']; label: string }> = [
  { code: 'A1', label: 'Keseimbangan Visual' },
  { code: 'A2', label: 'Ritme & Pengelompokan' },
  { code: 'A3', label: 'Hierarki & Titik Fokus' },
  { code: 'A4', label: 'Proporsi & Skala Manusia' },
  { code: 'A5', label: 'Palet Warna & Material' },
  { code: 'A6', label: 'Kompleksitas Terkendali' },
  { code: 'A7', label: 'Adaptasi Iklim Tropis' },
  { code: 'A8', label: 'Detail Lantai Dasar' },
  { code: 'A9', label: 'Konteks Koridor Jalan' },
  { code: 'A10', label: 'Integrasi Lansekap' },
];

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function clamp100(val: number): number {
  return Math.round(Math.max(0, Math.min(100, Number.isFinite(val) ? val : 0)));
}

/**
 * Generates a crisp 2D Vector Architectural Masterplan SVG directly from live Engine geometry:
 * roads (tiered width/color), rivers, lots, oriented building footprints, BRT Halte stops,
 * north arrow, and graphic scale bar in Matte Pastel Seal Blue / Navy / Crimson Pink styling.
 */
export function generate2DVectorPlanSvg(engine: Partial<Engine>, widthPx: number = 960, heightPx: number = 680): string {
  const worldSize = Math.max(200, engine.terrain?.size ?? 400);
  const half = worldSize * 0.5;
  const pad = 42;
  const plotW = widthPx - pad * 2;
  const plotH = heightPx - pad * 2;
  const scale = Math.min(plotW / worldSize, plotH / worldSize);
  const offsetX = pad + (plotW - worldSize * scale) * 0.5;
  const offsetY = pad + (plotH - worldSize * scale) * 0.5;

  const toSvgX = (wx: number) => Number((offsetX + (wx + half) * scale).toFixed(1));
  const toSvgY = (wz: number) => Number((offsetY + (wz + half) * scale).toFixed(1));

  const parts: string[] = [];
  parts.push(
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${widthPx} ${heightPx}" width="${widthPx}" height="${heightPx}" style="background:#EFF7FF;font-family:'Plus Jakarta Sans',sans-serif;">`
  );

  // Subtle architectural drafting grid
  const gridStepM = worldSize >= 1200 ? 200 : 100;
  parts.push('<g stroke="rgba(7,26,56,0.09)" stroke-width="1">');
  for (let m = -half; m <= half; m += gridStepM) {
    const gx = toSvgX(m);
    const gy = toSvgY(m);
    parts.push(`<line x1="${gx}" y1="${toSvgY(-half)}" x2="${gx}" y2="${toSvgY(half)}" />`);
    parts.push(`<line x1="${toSvgX(-half)}" y1="${gy}" x2="${toSvgX(half)}" y2="${gy}" />`);
  }
  parts.push('</g>');

  // Plot boundary border
  parts.push(
    `<rect x="${toSvgX(-half)}" y="${toSvgY(-half)}" width="${(worldSize * scale).toFixed(1)}" height="${(worldSize * scale).toFixed(1)}" fill="none" stroke="#071A38" stroke-width="1.5" />`
  );

  // 1. Rivers
  if (engine.riverManager?.segments) {
    parts.push('<g fill="none" stroke="#38BDF8" stroke-linecap="round" stroke-linejoin="round" opacity="0.72">');
    for (const seg of engine.riverManager.segments.values()) {
      if (!seg.controlPoints || seg.controlPoints.length < 2) continue;
      const pts: string[] = [];
      for (let i = 0; i <= 12; i++) {
        const p = engine.riverManager.sampleBezier(seg.controlPoints, i / 12);
        pts.push(`${toSvgX(p.x)},${toSvgY(p.z)}`);
      }
      const strokeW = Math.max(3, (seg.type === 'wide_river' ? 24 : 12) * scale);
      parts.push(`<polyline points="${pts.join(' ')}" stroke-width="${strokeW.toFixed(1)}" />`);
    }
    parts.push('</g>');
  }

  // 2. Zoning Lots
  if (engine.lotManager?.lots) {
    parts.push('<g stroke="rgba(10,46,91,0.35)" stroke-width="0.8">');
    for (const lot of engine.lotManager.lots.values()) {
      const fill =
        lot.zone === 'commercial' || lot.zone === 'mixed_use' ? '#FDE2E8' :
        lot.zone === 'public_facility' || lot.zone === 'green_space' ? '#D1FAE5' :
        lot.zone === 'parking_lot' ? '#CBD5E1' : '#D3EFFA';
      if (Array.isArray(lot.polygon) && lot.polygon.length >= 3) {
        const pts = lot.polygon.map((p) => `${toSvgX(p.x)},${toSvgY(p.y)}`).join(' ');
        parts.push(`<polygon points="${pts}" fill="${fill}" />`);
      } else {
        const lw = (lot.width || 14) * scale;
        const ll = (lot.length || 14) * scale;
        const x = toSvgX(lot.position.x - (lot.width || 14) * 0.5);
        const y = toSvgY(lot.position.z - (lot.length || 14) * 0.5);
        parts.push(`<rect x="${x}" y="${y}" width="${lw.toFixed(1)}" height="${ll.toFixed(1)}" fill="${fill}" />`);
      }
    }
    parts.push('</g>');
  }

  // 3. Road Network Corridors
  if (engine.roadManager?.graph?.edges) {
    parts.push('<g fill="none" stroke-linecap="round" stroke-linejoin="round">');
    for (const edge of engine.roadManager.graph.edges.values()) {
      if (!edge.controlPoints || edge.controlPoints.length < 2) continue;
      const pts: string[] = [];
      for (let i = 0; i <= 10; i++) {
        const p = engine.roadManager.graph.sampleBezier(edge.controlPoints, i / 10);
        pts.push(`${toSvgX(p.x)},${toSvgY(p.z)}`);
      }
      const prof = ROAD_PROFILES[edge.type];
      const wPx = Math.max(1.8, (prof?.width || 8) * scale);
      const col = edge.type === 'arterial' ? '#071A38' : edge.type === 'collector' ? '#0A2E5B' : '#475569';
      parts.push(`<polyline points="${pts.join(' ')}" stroke="${col}" stroke-width="${wPx.toFixed(1)}" />`);
    }
    parts.push('</g>');
  }

  // 4. Oriented Building Footprints
  if (engine.buildingManager?.buildings) {
    parts.push('<g fill="#0A2E5B" stroke="#D3EFFA" stroke-width="0.6">');
    for (const b of engine.buildingManager.buildings.values()) {
      const cx = toSvgX(b.position.x);
      const cy = toSvgY(b.position.z);
      const bw = Math.max(2.4, (b.width || 8) * scale);
      const bl = Math.max(2.4, (b.length || 8) * scale);
      const deg = Number((-(b.rotationY || 0) * (180 / Math.PI)).toFixed(1));
      const fillCol = b.category === 'public' ? '#FC8296' : '#0A2E5B';
      parts.push(
        `<rect x="${(cx - bw * 0.5).toFixed(1)}" y="${(cy - bl * 0.5).toFixed(1)}" width="${bw.toFixed(1)}" height="${bl.toFixed(1)}" fill="${fillCol}" transform="rotate(${deg} ${cx} ${cy})" />`
      );
    }
    parts.push('</g>');
  }

  // 5. BRT Trans-Nusantara Corridor & Halte Pins
  const transitRep = engine.transitWalkabilitySystem?.getReport();
  if (transitRep && transitRep.stops.length > 0) {
    parts.push('<g>');
    if (transitRep.routePoints && transitRep.routePoints.length >= 2) {
      const rPts = transitRep.routePoints.map((p) => `${toSvgX(p.x)},${toSvgY(p.z)}`).join(' ');
      parts.push(`<polyline points="${rPts}" fill="none" stroke="#FC8296" stroke-width="2.5" stroke-dasharray="6,4" />`);
    }
    for (const st of transitRep.stops) {
      parts.push(
        `<circle cx="${toSvgX(st.position.x)}" cy="${toSvgY(st.position.z)}" r="4.5" fill="#FC8296" stroke="#071A38" stroke-width="1.4" />`
      );
    }
    parts.push('</g>');
  }

  // North Arrow (top-right corner)
  const nx = widthPx - 30;
  const ny = 34;
  parts.push(
    `<g transform="translate(${nx},${ny})">` +
    `<circle cx="0" cy="0" r="16" fill="#D3EFFA" stroke="#071A38" stroke-width="1.2" />` +
    `<polygon points="0,-11 5,4 0,1 -5,4" fill="#FC8296" stroke="#071A38" stroke-width="0.9" />` +
    `<text x="0" y="13" text-anchor="middle" font-size="8" font-weight="800" fill="#071A38">U</text>` +
    `</g>`
  );

  // Graphic Scale Bar (bottom-left)
  const barMeters = worldSize >= 1200 ? 200 : 100;
  const barPx = Math.max(40, Math.round(barMeters * scale));
  const sx = pad;
  const sy = heightPx - 18;
  parts.push(
    `<g font-family="'JetBrains Mono',monospace">` +
    `<rect x="${sx}" y="${sy - 6}" width="${barPx}" height="6" fill="#0A2E5B" />` +
    `<rect x="${sx}" y="${sy - 6}" width="${Math.round(barPx * 0.5)}" height="6" fill="#FC8296" />` +
    `<text x="${sx}" y="${sy - 10}" font-size="9.5" font-weight="700" fill="#071A38">0</text>` +
    `<text x="${sx + barPx}" y="${sy - 10}" text-anchor="end" font-size="9.5" font-weight="700" fill="#071A38">${barMeters} m</text>` +
    `</g>`
  );

  parts.push('</svg>');
  return parts.join('');
}

/**
 * Evaluates full A1..A10 Aesthetic Logic Engine scorecard and live city metrics for the A3 Sheet.
 */
export function collectMasterplanSheetData(
  engine: Partial<Engine>,
  projectTitle: string = 'Masterplan Kawasan Nusantara'
): MasterplanSheetData {
  const worldSizeM = engine.terrain?.size ?? 400;
  const buildingCount = engine.buildingManager?.buildings?.size ?? 0;
  const lotCount = engine.lotManager?.lots?.size ?? 0;
  const roadLengthKm = Number((engine.roadManager?.graph?.getTotalLengthKm?.() ?? 0).toFixed(2));

  // KDB / KDH / City Score evaluation
  let kdbPercent = 0;
  let kdhPercent = 35;
  let overallAesthetic = 74;
  try {
    if (engine.buildingManager && engine.roadManager && engine.landscapeManager) {
      const score = cityScoreAnalyzer.evaluateCity(
        engine.buildingManager,
        engine.roadManager,
        engine.landscapeManager,
        engine.lotManager
      );
      kdhPercent = clamp100(score.greenSpaceRatioPercent ?? 35);
      // Compute mean lot KDB when lots exist, else derive from green ratio
      if (engine.lotManager?.lots && engine.lotManager.lots.size > 0) {
        let sumKdb = 0;
        for (const lot of engine.lotManager.lots.values()) {
          sumKdb += lot.metrics?.kdbPercent ?? 0;
        }
        kdbPercent = clamp100(sumKdb / engine.lotManager.lots.size);
      } else {
        kdbPercent = clamp100((100 - kdhPercent) * 0.58);
      }
      overallAesthetic = clamp100(score.overallSustainabilityScore ?? 74);
    } else if (typeof (engine as any).calculateGreenRatioPercent === 'function') {
      kdhPercent = clamp100((engine as any).calculateGreenRatioPercent());
      kdbPercent = clamp100(Math.min(85, Math.max(0, 100 - kdhPercent) * 0.55));
    }
  } catch {
    // Graceful fallback in partial headless mocks
  }

  // Evaluate A1..A10 street corridor aesthetic scorecard
  let corridorCriteriaScores: number[] | null = null;
  try {
    const blds = engine.buildingManager ? Array.from(engine.buildingManager.buildings.values()) : [];
    const avgHeightM = blds.length > 0
      ? blds.reduce((s, b) => s + (b.floorCount || 1) * (b.floorHeight || 3.4), 0) / blds.length
      : 7.5;
    const floorsRow = blds.length > 0 ? blds.slice(0, 8).map((b) => b.floorCount || 1) : [2, 3, 2];
    const hasTrees = (engine.landscapeManager?.items?.size ?? 0) > 0;
    const corridorRes = analyzeStreetCorridor({
      averageBuildingHeightMeters: avgHeightM,
      streetWidthMeters: 12,
      hasTrees,
      buildingHeightsInRowFloors: floorsRow,
    });
    if (corridorRes && typeof corridorRes.overallStreetAestheticScore === 'number') {
      const base = corridorRes.overallStreetAestheticScore;
      overallAesthetic = clamp100(Math.round((overallAesthetic + base) * 0.5));
      corridorCriteriaScores = [
        clamp100(base),                                                                       // A1 Keseimbangan Visual
        clamp100(corridorRes.heightVariationScore),                                           // A2 Ritme & Pengelompokan
        clamp100(corridorRes.wallContinuityPercentage),                                       // A3 Hierarki & Titik Fokus
        clamp100(corridorRes.setbackConsistencyScore),                                        // A4 Proporsi & Skala Manusia
        clamp100(base + 3),                                                                   // A5 Palet Warna & Material
        clamp100(corridorRes.heightVariationScore),                                           // A6 Kompleksitas Terkendali
        clamp100(hasTrees ? Math.max(72, kdhPercent + 40) : Math.max(45, kdhPercent + 20)),   // A7 Adaptasi Iklim Tropis
        clamp100(corridorRes.setbackConsistencyScore),                                        // A8 Detail Lantai Dasar
        clamp100(corridorRes.overallStreetAestheticScore),                                    // A9 Konteks Koridor Jalan
        clamp100(Math.round((overallAesthetic + kdhPercent + (hasTrees ? 25 : 0)) * 0.55)),   // A10 Integrasi Lansekap
      ];
    }
  } catch {
    // Use derived deterministic A1..A10 scores from city metrics
  }

  const brtSnap = engine.brtTransitManager?.getSnapshot?.();
  const transitRep = engine.transitWalkabilitySystem?.getReport?.();
  const utilTel = engine.subsurfaceUtilityManager?.getTelemetry?.();

  const walkScore = clamp100(transitRep?.walkabilityScore ?? 65);
  const sustScore = clamp100(utilTel?.power.sustainabilityScore ?? 68);
  const hourNow = engine.lightingSystem?.currentHour ?? 12.0;
  const middayBump = hourNow >= 11.0 && hourNow <= 15.0 ? 4.0 : hourNow >= 8.0 && hourNow <= 17.5 ? 1.8 : -2.4;
  const estimatedTempC = Number((30.8 + middayBump - (kdhPercent / 100) * 5.2).toFixed(1));

  const criteria: A1ToA10CriterionScore[] = A1_A10_LABELS.map((item, idx) => {
    if (corridorCriteriaScores) {
      return { code: item.code, label: item.label, score: corridorCriteriaScores[idx] };
    }
    const base =
      idx === 4 ? clamp100(50 + kdhPercent * 1.1) :
      idx === 8 ? walkScore :
      idx === 5 ? clamp100((overallAesthetic + sustScore) * 0.5) :
      clamp100(overallAesthetic + ((idx % 5) - 2) * 3);
    return { code: item.code, label: item.label, score: base };
  });

  // Capture live 3D viewport when renderer canvas is present
  let viewportDataUrl: string | null = null;
  try {
    const dom = engine.renderer?.domElement;
    if (dom && typeof dom.toDataURL === 'function') {
      if (engine.cameraController?.activeCamera && engine.scene && typeof engine.renderer?.render === 'function') {
        engine.renderer.render(engine.scene, engine.cameraController.activeCamera);
      }
      viewportDataUrl = dom.toDataURL('image/png');
    }
  } catch {
    viewportDataUrl = null;
  }

  const vectorPlanSvg = generate2DVectorPlanSvg(engine);

  return {
    projectTitle,
    studioVersion: 'ARSCITY STUDIO v8.0',
    generatedDateIso: new Date().toISOString().slice(0, 10),
    worldSizeM,
    scaleLabel: worldSizeM >= 1200 ? '1 : 2500' : '1 : 1000',
    buildingCount,
    lotCount,
    roadLengthKm,
    kdbPercent,
    kdhPercent,
    estimatedTempC,
    brt: {
      activeBusCount: brtSnap?.activeBusCount ?? 0,
      stopCount: transitRep?.stopCount ?? brtSnap?.stopCount ?? 0,
      walkabilityScore: walkScore,
      privateCarReductionPct: brtSnap?.privateCarReductionPct ?? 0,
    },
    utilities: {
      drainageTier: utilTel?.drainage.capacityTier ?? 1,
      drainageLoadPct: utilTel?.drainage.loadPct ?? 24,
      waterLoadPct: utilTel?.water.loadPct ?? 28,
      powerLoadPct: utilTel?.power.loadPct ?? 36,
      rooftopSolarEnabled: utilTel?.power.rooftopSolarEnabled ?? false,
      solarGridReductionPct: utilTel?.power.gridLoadReductionPct ?? 0,
      sustainabilityScore: sustScore,
    },
    aesthetics: {
      overallScore: clamp100(
        criteria.reduce((acc, c) => acc + c.score, 0) / criteria.length
      ),
      criteria,
    },
    viewportDataUrl,
    vectorPlanSvg,
  };
}

/**
 * Generates print-ready A3 Landscape (420mm x 297mm) HTML/PDF Architectural Masterplan Sheet
 * strictly styled in DESIGN.md v7.1 Matte Pastel (50:50 Seal Blue #D3EFFA + Navy #0A2E5B + 10% Crimson Pink #FC8296,
 * Plus Jakarta Sans & JetBrains Mono, 0 neon glow, 0 Unicode emojis).
 */
export function buildPrintableA3SheetHtml(data: MasterplanSheetData): string {
  const a1Rows = data.aesthetics.criteria
    .map(
      (c) => `
      <div class="a-row">
        <span class="a-code">${c.code}</span>
        <span class="a-label">${escapeHtml(c.label)}</span>
        <div class="a-bar-track"><div class="a-bar-fill" style="width:${c.score}%;"></div></div>
        <span class="a-val">${c.score}</span>
      </div>`
    )
    .join('');

  const viewportBlock = data.viewportDataUrl
    ? `<img src="${data.viewportDataUrl}" alt="Perspektif 3D Masterplan" class="viewport-img" />`
    : `<div class="viewport-fallback">Perspektif 3D Arscity (${data.worldSizeM}m x ${data.worldSizeM}m)</div>`;

  return `<!DOCTYPE html>
<html lang="id">
<head>
  <meta charset="UTF-8" />
  <title>${escapeHtml(data.projectTitle)} — Lembar Presentasi Studio A3</title>
  <style>
    @page { size: A3 landscape; margin: 10mm; }
    * { box-sizing: border-box; margin: 0; padding: 0; }
    body {
      background: #FEFEFE;
      color: #071A38;
      font-family: 'Plus Jakarta Sans', -apple-system, BlinkMacSystemFont, sans-serif;
      padding: 16px;
    }
    .sheet {
      width: 100%;
      max-width: 1580px;
      margin: 0 auto;
      background: #D3EFFA;
      border: 2px solid #071A38;
      border-radius: 12px;
      overflow: hidden;
      display: grid;
      grid-template-rows: 1fr auto;
    }
    .canvas-grid {
      display: grid;
      grid-template-columns: 1.15fr 1fr 0.78fr;
      gap: 14px;
      padding: 16px;
      background: #EFF7FF;
    }
    .panel {
      background: #FFFFFF;
      border: 1.5px solid #071A38;
      border-radius: 10px;
      overflow: hidden;
      display: flex;
      flex-direction: column;
    }
    .panel-header {
      background: #0A2E5B;
      color: #D3EFFA;
      padding: 8px 12px;
      font-size: 11px;
      font-weight: 800;
      letter-spacing: 0.06em;
      text-transform: uppercase;
      display: flex;
      justify-content: space-between;
      align-items: center;
    }
    .panel-tag {
      background: #FC8296;
      color: #071A38;
      padding: 2px 8px;
      border-radius: 999px;
      font-family: 'JetBrains Mono', monospace;
      font-size: 10px;
      font-weight: 800;
    }
    .viewport-img { width: 100%; height: 100%; object-fit: cover; min-height: 360px; display: block; }
    .viewport-fallback {
      flex: 1; display: flex; align-items: center; justify-content: center;
      min-height: 360px; background: #0A2E5B; color: #D3EFFA; font-weight: 700;
    }
    .plan-wrap { flex: 1; padding: 8px; display: flex; align-items: center; justify-content: center; background: #EFF7FF; }
    .plan-wrap svg { width: 100%; height: auto; max-height: 440px; }
    .score-body { padding: 12px; display: flex; flex-direction: column; gap: 10px; }
    .kpi-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 8px; }
    .kpi-card {
      background: #D3EFFA;
      border: 1.5px solid #071A38;
      border-radius: 8px;
      padding: 8px 10px;
    }
    .kpi-label { font-size: 9.5px; font-weight: 700; text-transform: uppercase; color: #0A2E5B; letter-spacing: 0.04em; }
    .kpi-value { font-family: 'JetBrains Mono', monospace; font-size: 16px; font-weight: 800; color: #071A38; margin-top: 2px; }
    .kpi-sub { font-size: 9.5px; color: #0A2E5B; opacity: 0.85; }
    .a-section-title { font-size: 10px; font-weight: 800; text-transform: uppercase; color: #0A2E5B; letter-spacing: 0.05em; }
    .a-row { display: grid; grid-template-columns: 28px 1fr 78px 26px; align-items: center; gap: 6px; font-size: 10px; }
    .a-code { font-family: 'JetBrains Mono', monospace; font-weight: 800; color: #071A38; background: #FC8296; padding: 1px 4px; border-radius: 4px; text-align: center; }
    .a-label { font-weight: 600; color: #071A38; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
    .a-bar-track { height: 6px; background: #D3EFFA; border: 1px solid #071A38; border-radius: 999px; overflow: hidden; }
    .a-bar-fill { height: 100%; background: #0A2E5B; }
    .a-val { font-family: 'JetBrains Mono', monospace; font-weight: 700; text-align: right; color: #071A38; }
    .title-block {
      background: #0A2E5B;
      color: #D3EFFA;
      border-top: 2px solid #071A38;
      padding: 14px 20px;
      display: grid;
      grid-template-columns: 1.8fr 1fr 1fr 1fr 0.8fr;
      gap: 14px;
      align-items: center;
    }
    .tb-title { font-size: 19px; font-weight: 800; color: #D3EFFA; letter-spacing: -0.02em; }
    .tb-sub { font-size: 11px; color: #FC8296; font-weight: 700; margin-top: 2px; letter-spacing: 0.06em; text-transform: uppercase; }
    .tb-cell { border-left: 1px solid rgba(211,239,250,0.28); padding-left: 12px; }
    .tb-k { font-size: 9px; text-transform: uppercase; letter-spacing: 0.06em; opacity: 0.78; }
    .tb-v { font-family: 'JetBrains Mono', monospace; font-size: 13px; font-weight: 700; margin-top: 2px; }
    .tb-badge {
      background: #FC8296;
      color: #071A38;
      border: 1.5px solid #D3EFFA;
      border-radius: 8px;
      padding: 8px 10px;
      text-align: center;
      font-weight: 800;
      font-size: 11px;
      font-family: 'JetBrains Mono', monospace;
    }
  </style>
</head>
<body>
  <div class="sheet">
    <div class="canvas-grid">
      <div class="panel">
        <div class="panel-header">
          <span>Perspektif 3D Masterplan</span>
          <span class="panel-tag">${data.worldSizeM}m x ${data.worldSizeM}m</span>
        </div>
        ${viewportBlock}
      </div>

      <div class="panel">
        <div class="panel-header">
          <span>Denah Vektor 2D &amp; Koridor BRT</span>
          <span class="panel-tag">SKALA ${escapeHtml(data.scaleLabel)}</span>
        </div>
        <div class="plan-wrap">${data.vectorPlanSvg}</div>
      </div>

      <div class="panel">
        <div class="panel-header">
          <span>Scorecard Sains Kota &amp; A1-A10</span>
          <span class="panel-tag">${data.aesthetics.overallScore}/100</span>
        </div>
        <div class="score-body">
          <div class="kpi-grid">
            <div class="kpi-card">
              <div class="kpi-label">KDB / KDH</div>
              <div class="kpi-value">${data.kdbPercent}% / ${data.kdhPercent}%</div>
              <div class="kpi-sub">Suhu Mikro ${data.estimatedTempC} C</div>
            </div>
            <div class="kpi-card">
              <div class="kpi-label">BRT Trans-Nusantara</div>
              <div class="kpi-value">${data.brt.stopCount} Halte</div>
              <div class="kpi-sub">Walk ${data.brt.walkabilityScore}/100 | Mobil -${data.brt.privateCarReductionPct}%</div>
            </div>
            <div class="kpi-card">
              <div class="kpi-label">Drainase &amp; Air</div>
              <div class="kpi-value">Tier ${data.utilities.drainageTier} (${data.utilities.drainageLoadPct}%)</div>
              <div class="kpi-sub">PDAM Beban ${data.utilities.waterLoadPct}%</div>
            </div>
            <div class="kpi-card">
              <div class="kpi-label">Panel Surya Atap</div>
              <div class="kpi-value">${data.utilities.rooftopSolarEnabled ? `Grid -${data.utilities.solarGridReductionPct}%` : 'Nonaktif'}</div>
              <div class="kpi-sub">Keberlanjutan ${data.utilities.sustainabilityScore}/100</div>
            </div>
          </div>

          <div class="a-section-title">Aesthetic Logic Engine (A1 - A10)</div>
          ${a1Rows}
        </div>
      </div>
    </div>

    <div class="title-block">
      <div>
        <div class="tb-title">${escapeHtml(data.projectTitle)}</div>
        <div class="tb-sub">${escapeHtml(data.studioVersion)} | Matte Pastel Masterplan Sheet</div>
      </div>
      <div class="tb-cell">
        <div class="tb-k">Bangunan / Kavling</div>
        <div class="tb-v">${data.buildingCount} Gedung / ${data.lotCount} Kavling</div>
      </div>
      <div class="tb-cell">
        <div class="tb-k">Jaringan Jalan</div>
        <div class="tb-v">${data.roadLengthKm} km</div>
      </div>
      <div class="tb-cell">
        <div class="tb-k">Tanggal Cetak</div>
        <div class="tb-v">${escapeHtml(data.generatedDateIso)}</div>
      </div>
      <div class="tb-badge">A3 LANDSCAPE</div>
    </div>
  </div>
</body>
</html>`;
}

export class MasterplanSheetExporter {
  public static readonly A3_WIDTH_PX = 2400;
  public static readonly A3_HEIGHT_PX = 1697;

  public static collectData(engine: Partial<Engine>, projectTitle?: string): MasterplanSheetData {
    return collectMasterplanSheetData(engine, projectTitle);
  }

  public static buildPrintableHtml(engine: Partial<Engine>, projectTitle?: string): string {
    const data = collectMasterplanSheetData(engine, projectTitle);
    return buildPrintableA3SheetHtml(data);
  }

  /**
   * Draws a crisp synchronous 2D Vector Architectural Plan (grid, rivers, lots, roads, rotated
   * buildings, BRT corridor & Halte pins, north arrow, scale bar) directly onto a 2D Canvas.
   */
  public static draw2DVectorPlanToCanvas(
    ctx: CanvasRenderingContext2D,
    engine: Partial<Engine>,
    panelX: number,
    panelY: number,
    panelW: number,
    panelH: number
  ): void {
    const worldSize = Math.max(200, engine.terrain?.size ?? 400);
    const half = worldSize * 0.5;
    const pad = 42;
    const plotW = Math.max(60, panelW - pad * 2);
    const plotH = Math.max(60, panelH - pad * 2);
    const scale = Math.min(plotW / worldSize, plotH / worldSize);
    const offsetX = panelX + pad + (plotW - worldSize * scale) * 0.5;
    const offsetY = panelY + pad + (plotH - worldSize * scale) * 0.5;
    const toX = (wx: number) => offsetX + (wx + half) * scale;
    const toY = (wz: number) => offsetY + (wz + half) * scale;

    ctx.save();
    ctx.beginPath();
    ctx.rect(panelX, panelY, panelW, panelH);
    ctx.clip();

    ctx.fillStyle = '#EFF7FF';
    ctx.fillRect(panelX, panelY, panelW, panelH);

    // Drafting grid
    const gridStepM = worldSize >= 1200 ? 200 : 100;
    ctx.strokeStyle = 'rgba(7, 26, 56, 0.10)';
    ctx.lineWidth = 1;
    for (let m = -half; m <= half; m += gridStepM) {
      const gx = toX(m);
      const gy = toY(m);
      ctx.beginPath();
      ctx.moveTo(gx, toY(-half));
      ctx.lineTo(gx, toY(half));
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(toX(-half), gy);
      ctx.lineTo(toX(half), gy);
      ctx.stroke();
    }

    // Site boundary
    ctx.strokeStyle = '#071A38';
    ctx.lineWidth = 2;
    ctx.strokeRect(toX(-half), toY(-half), worldSize * scale, worldSize * scale);

    // 1. Rivers
    if (engine.riverManager?.segments) {
      ctx.strokeStyle = 'rgba(56, 189, 248, 0.75)';
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      for (const seg of engine.riverManager.segments.values()) {
        if (!seg.controlPoints || seg.controlPoints.length < 2) continue;
        ctx.lineWidth = Math.max(3, (seg.type === 'wide_river' ? 24 : 12) * scale);
        ctx.beginPath();
        for (let i = 0; i <= 12; i++) {
          const p = engine.riverManager.sampleBezier(seg.controlPoints, i / 12);
          if (i === 0) ctx.moveTo(toX(p.x), toY(p.z));
          else ctx.lineTo(toX(p.x), toY(p.z));
        }
        ctx.stroke();
      }
    }

    // 2. Zoning Lots
    if (engine.lotManager?.lots) {
      ctx.strokeStyle = 'rgba(10, 46, 91, 0.35)';
      ctx.lineWidth = 1;
      for (const lot of engine.lotManager.lots.values()) {
        ctx.fillStyle =
          lot.zone === 'commercial' || lot.zone === 'mixed_use' ? '#FDE2E8' :
          lot.zone === 'public_facility' || lot.zone === 'green_space' ? '#D1FAE5' :
          lot.zone === 'parking_lot' ? '#CBD5E1' : '#D3EFFA';
        if (Array.isArray(lot.polygon) && lot.polygon.length >= 3) {
          ctx.beginPath();
          lot.polygon.forEach((p, idx) => {
            if (idx === 0) ctx.moveTo(toX(p.x), toY(p.y));
            else ctx.lineTo(toX(p.x), toY(p.y));
          });
          ctx.closePath();
          ctx.fill();
          ctx.stroke();
        } else {
          const lw = (lot.width || 14) * scale;
          const ll = (lot.length || 14) * scale;
          const lx = toX(lot.position.x - (lot.width || 14) * 0.5);
          const ly = toY(lot.position.z - (lot.length || 14) * 0.5);
          ctx.fillRect(lx, ly, lw, ll);
          ctx.strokeRect(lx, ly, lw, ll);
        }
      }
    }

    // 3. Roads
    if (engine.roadManager?.graph?.edges) {
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      for (const edge of engine.roadManager.graph.edges.values()) {
        if (!edge.controlPoints || edge.controlPoints.length < 2) continue;
        const prof = ROAD_PROFILES[edge.type];
        ctx.lineWidth = Math.max(2, (prof?.width || 8) * scale);
        ctx.strokeStyle =
          edge.type === 'arterial' ? '#071A38' : edge.type === 'collector' ? '#0A2E5B' : '#475569';
        ctx.beginPath();
        for (let i = 0; i <= 10; i++) {
          const p = engine.roadManager.graph.sampleBezier(edge.controlPoints, i / 10);
          if (i === 0) ctx.moveTo(toX(p.x), toY(p.z));
          else ctx.lineTo(toX(p.x), toY(p.z));
        }
        ctx.stroke();
      }
    }

    // 4. Oriented Building Footprints
    if (engine.buildingManager?.buildings) {
      for (const b of engine.buildingManager.buildings.values()) {
        const cx = toX(b.position.x);
        const cy = toY(b.position.z);
        const bw = Math.max(3, (b.width || 8) * scale);
        const bl = Math.max(3, (b.length || 8) * scale);
        ctx.save();
        ctx.translate(cx, cy);
        ctx.rotate(-(b.rotationY || 0));
        ctx.fillStyle = b.category === 'public' ? '#FC8296' : '#0A2E5B';
        ctx.fillRect(-bw * 0.5, -bl * 0.5, bw, bl);
        ctx.strokeStyle = '#D3EFFA';
        ctx.lineWidth = 0.8;
        ctx.strokeRect(-bw * 0.5, -bl * 0.5, bw, bl);
        ctx.restore();
      }
    }

    // 5. BRT Corridor & Halte Stops
    const transitRep = engine.transitWalkabilitySystem?.getReport?.();
    if (transitRep && transitRep.stops.length > 0) {
      if (transitRep.routePoints && transitRep.routePoints.length >= 2) {
        ctx.save();
        ctx.strokeStyle = '#FC8296';
        ctx.lineWidth = 3;
        ctx.setLineDash([8, 6]);
        ctx.beginPath();
        transitRep.routePoints.forEach((p, idx) => {
          if (idx === 0) ctx.moveTo(toX(p.x), toY(p.z));
          else ctx.lineTo(toX(p.x), toY(p.z));
        });
        ctx.stroke();
        ctx.restore();
      }
      for (const st of transitRep.stops) {
        ctx.beginPath();
        ctx.arc(toX(st.position.x), toY(st.position.z), 6, 0, Math.PI * 2);
        ctx.fillStyle = '#FC8296';
        ctx.fill();
        ctx.strokeStyle = '#071A38';
        ctx.lineWidth = 2;
        ctx.stroke();
      }
    }

    // North Arrow
    const nx = panelX + panelW - 38;
    const ny = panelY + 38;
    ctx.beginPath();
    ctx.arc(nx, ny, 20, 0, Math.PI * 2);
    ctx.fillStyle = '#D3EFFA';
    ctx.fill();
    ctx.strokeStyle = '#071A38';
    ctx.lineWidth = 1.6;
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(nx, ny - 13);
    ctx.lineTo(nx + 6, ny + 4);
    ctx.lineTo(nx, ny + 1);
    ctx.lineTo(nx - 6, ny + 4);
    ctx.closePath();
    ctx.fillStyle = '#FC8296';
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = '#071A38';
    ctx.font = 'bold 11px "Plus Jakarta Sans", sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText('U', nx, ny + 16);
    ctx.textAlign = 'left';

    // Graphic Scale Bar
    const barMeters = worldSize >= 1200 ? 200 : 100;
    const barPx = Math.max(56, Math.round(barMeters * scale));
    const sx = panelX + pad;
    const sy = panelY + panelH - 18;
    ctx.fillStyle = '#0A2E5B';
    ctx.fillRect(sx, sy - 8, barPx, 8);
    ctx.fillStyle = '#FC8296';
    ctx.fillRect(sx, sy - 8, Math.round(barPx * 0.5), 8);
    ctx.fillStyle = '#071A38';
    ctx.font = 'bold 13px "JetBrains Mono", monospace';
    ctx.fillText('0', sx, sy - 14);
    ctx.textAlign = 'right';
    ctx.fillText(`${barMeters} m`, sx + barPx, sy - 14);
    ctx.textAlign = 'left';

    ctx.restore();
  }

  /**
   * Renders a high-res A3 Landscape (2400x1697) Matte Pastel PNG combining:
   * - Column 1: Live 3D viewport capture
   * - Column 2: Synchronous 2D Vector Masterplan (roads, rivers, lots, buildings, BRT)
   * - Column 3: Urban metrics (KDB/KDH/Temp/BRT/Utilities) + A1-A10 scorecard
   * - Bottom Band: Matte Pastel Studio Title Block
   */
  public static renderA3PngDataUrl(
    engine: Partial<Engine>,
    projectTitle: string = 'Masterplan Kawasan Nusantara'
  ): string | null {
    if (typeof document === 'undefined') return null;
    const data = collectMasterplanSheetData(engine, projectTitle);
    const canvas = document.createElement('canvas');
    canvas.width = this.A3_WIDTH_PX;
    canvas.height = this.A3_HEIGHT_PX;
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;

    // Matte Pastel Seal Blue base canvas
    ctx.fillStyle = '#EFF7FF';
    ctx.fillRect(0, 0, canvas.width, canvas.height);

    // Outer architectural frame
    ctx.strokeStyle = '#071A38';
    ctx.lineWidth = 6;
    ctx.strokeRect(24, 24, canvas.width - 48, canvas.height - 48);

    const colY = 48;
    const colH = 1340;
    const headerH = 54;

    // Column 1: 3D Perspective Viewport (860px wide)
    const vpX = 48, vpW = 860;
    ctx.fillStyle = '#0A2E5B';
    ctx.fillRect(vpX, colY, vpW, colH);
    try {
      const dom = engine.renderer?.domElement;
      if (dom) {
        if (engine.cameraController?.activeCamera && engine.scene && typeof engine.renderer?.render === 'function') {
          engine.renderer.render(engine.scene, engine.cameraController.activeCamera);
        }
        ctx.drawImage(dom, vpX, colY + headerH, vpW, colH - headerH);
      }
    } catch {}
    ctx.fillStyle = '#0A2E5B';
    ctx.fillRect(vpX, colY, vpW, headerH);
    ctx.strokeStyle = '#071A38';
    ctx.lineWidth = 3;
    ctx.strokeRect(vpX, colY, vpW, colH);
    ctx.fillStyle = '#D3EFFA';
    ctx.font = 'bold 21px "Plus Jakarta Sans", sans-serif';
    ctx.fillText('PERSPEKTIF 3D MASTERPLAN', vpX + 18, colY + 35, vpW - 36);

    // Column 2: 2D Vector Masterplan + BRT Corridors (716px wide)
    const planX = 930, planW = 716;
    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(planX, colY, planW, colH);
    this.draw2DVectorPlanToCanvas(ctx, engine, planX, colY + headerH, planW, colH - headerH);
    ctx.fillStyle = '#0A2E5B';
    ctx.fillRect(planX, colY, planW, headerH);
    ctx.strokeStyle = '#071A38';
    ctx.lineWidth = 3;
    ctx.strokeRect(planX, colY, planW, colH);
    ctx.fillStyle = '#D3EFFA';
    ctx.font = 'bold 21px "Plus Jakarta Sans", sans-serif';
    ctx.fillText(`DENAH VEKTOR 2D (${data.scaleLabel})`, planX + 18, colY + 35, planW - 36);

    // Column 3: Scorecard KDB/KDH/Temp/BRT/Utilities + A1-A10 (684px wide)
    const scX = 1668, scW = 684;
    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(scX, colY, scW, colH);
    ctx.strokeStyle = '#071A38';
    ctx.lineWidth = 3;
    ctx.strokeRect(scX, colY, scW, colH);
    ctx.fillStyle = '#0A2E5B';
    ctx.fillRect(scX, colY, scW, headerH);
    ctx.fillStyle = '#D3EFFA';
    ctx.font = 'bold 20px "Plus Jakarta Sans", sans-serif';
    ctx.fillText(`SCORECARD & A1-A10 (${data.aesthetics.overallScore}/100)`, scX + 18, colY + 35, scW - 36);

    const kpis = [
      ['KDB / KDH', `${data.kdbPercent}% / ${data.kdhPercent}%`],
      ['SUHU MIKRO', `${data.estimatedTempC} C`],
      ['BRT TRANS-NUSANTARA', `${data.brt.stopCount} Halte (-${data.brt.privateCarReductionPct}%)`],
      ['UTILITAS & SURYA', `Drain T${data.utilities.drainageTier} | PV -${data.utilities.solarGridReductionPct}%`],
    ];
    const cardW = 316;
    const cardH = 104;
    kpis.forEach(([k, v], idx) => {
      const col = idx % 2;
      const row = Math.floor(idx / 2);
      const bx = scX + 18 + col * (cardW + 16);
      const by = colY + 74 + row * (cardH + 14);
      ctx.fillStyle = '#D3EFFA';
      ctx.fillRect(bx, by, cardW, cardH);
      ctx.strokeStyle = '#071A38';
      ctx.lineWidth = 2;
      ctx.strokeRect(bx, by, cardW, cardH);
      ctx.fillStyle = '#0A2E5B';
      ctx.font = 'bold 14px "Plus Jakarta Sans", sans-serif';
      ctx.fillText(k, bx + 14, by + 30, cardW - 28);
      ctx.fillStyle = '#071A38';
      ctx.font = 'bold 23px "JetBrains Mono", monospace';
      ctx.fillText(v, bx + 14, by + 74, cardW - 28);
    });

    // A1-A10 horizontal bar scorecard
    let curY = colY + 356;
    ctx.fillStyle = '#0A2E5B';
    ctx.font = 'bold 18px "Plus Jakarta Sans", sans-serif';
    ctx.fillText('AESTHETIC LOGIC ENGINE (A1 - A10)', scX + 18, curY, scW - 36);
    curY += 38;
    for (const c of data.aesthetics.criteria) {
      ctx.fillStyle = '#FC8296';
      ctx.fillRect(scX + 18, curY - 22, 48, 30);
      ctx.fillStyle = '#071A38';
      ctx.font = 'bold 16px "JetBrains Mono", monospace';
      ctx.fillText(c.code, scX + 26, curY - 1, 34);
      ctx.font = '600 16px "Plus Jakarta Sans", sans-serif';
      ctx.fillText(c.label, scX + 76, curY - 1, 290);

      const barX = scX + 378;
      const barW = 230;
      ctx.fillStyle = '#D3EFFA';
      ctx.fillRect(barX, curY - 16, barW, 18);
      ctx.fillStyle = '#0A2E5B';
      ctx.fillRect(barX, curY - 16, Math.round((c.score / 100) * barW), 18);
      ctx.strokeStyle = '#071A38';
      ctx.lineWidth = 1.5;
      ctx.strokeRect(barX, curY - 16, barW, 18);

      ctx.fillStyle = '#071A38';
      ctx.font = 'bold 17px "JetBrains Mono", monospace';
      ctx.fillText(`${c.score}`, barX + barW + 14, curY - 1, 46);
      curY += 90;
    }

    // Matte Pastel Studio Title Block (Bottom Band)
    const tbY = 1412;
    ctx.fillStyle = '#0A2E5B';
    ctx.fillRect(24, tbY, canvas.width - 48, 261);
    ctx.fillStyle = '#FC8296';
    ctx.fillRect(24, tbY, canvas.width - 48, 10);

    ctx.fillStyle = '#D3EFFA';
    ctx.font = 'bold 46px "Plus Jakarta Sans", sans-serif';
    ctx.fillText(data.projectTitle.toUpperCase(), 64, tbY + 96, canvas.width - 140);
    ctx.fillStyle = '#FC8296';
    ctx.font = 'bold 23px "Plus Jakarta Sans", sans-serif';
    ctx.fillText(
      `${data.studioVersion}  |  SKALA ${data.scaleLabel}  |  ${data.worldSizeM}m x ${data.worldSizeM}m`,
      64,
      tbY + 144,
      canvas.width - 140
    );
    ctx.fillStyle = '#D3EFFA';
    ctx.font = '600 21px "JetBrains Mono", monospace';
    ctx.fillText(
      `GEDUNG: ${data.buildingCount}   KAVLING: ${data.lotCount}   JALAN: ${data.roadLengthKm} km   TANGGAL: ${data.generatedDateIso}`,
      64,
      tbY + 204,
      canvas.width - 140
    );

    return canvas.toDataURL('image/png');
  }

  public static downloadA3Png(engine: Partial<Engine>, projectTitle?: string): boolean {
    const dataUrl = this.renderA3PngDataUrl(engine, projectTitle);
    if (!dataUrl || typeof document === 'undefined') return false;
    const link = document.createElement('a');
    link.href = dataUrl;
    link.download = `arscity_masterplan_A3_${Date.now()}.png`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    try {
      proceduralAudio.playTaptic('medium');
    } catch {}
    return true;
  }

  public static openPrintableA3Pdf(engine: Partial<Engine>, projectTitle?: string): string {
    const html = this.buildPrintableHtml(engine, projectTitle);
    if (typeof window !== 'undefined' && typeof window.open === 'function') {
      const popup = window.open('', '_blank', 'width=1280,height=860');
      if (popup) {
        popup.document.open();
        popup.document.write(html);
        popup.document.close();
        popup.focus();
      }
    }
    return html;
  }
}
