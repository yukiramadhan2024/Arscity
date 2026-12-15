import * as THREE from 'three';
import { GLTFExporter } from 'three/examples/jsm/exporters/GLTFExporter.js';
import { OBJExporter } from 'three/examples/jsm/exporters/OBJExporter.js';
import { BuildingManager } from '../buildings/BuildingManager';
import { LotManager } from '../zones/LotManager';
import { RoadManager } from '../roads/RoadManager';
import { CitySaveData, CitySerializer } from './CitySerializer';
import { cityScoreAnalyzer } from '../analysis/CityScoreAnalyzer';
import { costEstimator } from '../simulation/CostEstimator';
import { analyzeStreetCorridor } from '../aesthetics';
import type { Engine } from '../core/engine/Engine';

export class RealWorldExporter {
  /**
   * Generates a 2D Architectural CAD DXF (Drawing Exchange Format) string
   * containing lot parcel perimeters, building exterior walls, interior partition walls,
   * doors, and room text annotations.
   */
  public static exportFloorPlanToDXF(
    buildingManager: BuildingManager,
    lotManager: LotManager,
    roadManager: RoadManager
  ): string {
    const lines: string[] = [];

    // DXF Header
    lines.push('0', 'SECTION', '2', 'HEADER', '9', '$ACADVER', '1', 'AC1009', '0', 'ENDSEC');

    // DXF Tables: Layers
    lines.push('0', 'SECTION', '2', 'TABLES', '0', 'TABLE', '2', 'LAYER', '70', '4');
    // Layer 1: LOT_BOUNDARY (Green)
    lines.push('0', 'LAYER', '2', 'LOT_BOUNDARY', '70', '0', '62', '3', '6', 'CONTINUOUS');
    // Layer 2: BUILDING_WALLS (White)
    lines.push('0', 'LAYER', '2', 'BUILDING_WALLS', '70', '0', '62', '7', '6', 'CONTINUOUS');
    // Layer 3: INTERIOR_PARTITIONS (Cyan)
    lines.push('0', 'LAYER', '2', 'INTERIOR_PARTITIONS', '70', '0', '62', '4', '6', 'CONTINUOUS');
    // Layer 4: ROAD_NETWORK (Yellow)
    lines.push('0', 'LAYER', '2', 'ROAD_NETWORK', '70', '0', '62', '2', '6', 'CONTINUOUS');
    lines.push('0', 'ENDTAB', '0', 'ENDSEC');

    // DXF Entities
    lines.push('0', 'SECTION', '2', 'ENTITIES');

    // 1. Export Lots
    for (const lot of (lotManager.lots?.values() || [])) {
      if ((lot as any).polygon && Array.isArray((lot as any).polygon) && (lot as any).polygon.length > 0) {
        const poly = (lot as any).polygon;
        for (let i = 0; i < poly.length; i++) {
          const p1 = poly[i];
          const p2 = poly[(i + 1) % poly.length];
          this.addDXFLine(lines, 'LOT_BOUNDARY', p1.x, -p1.y, p2.x, -p2.y);
        }
      } else {
        const halfW = (lot.width || 20) / 2;
        const halfL = (lot.length || 20) / 2;
        const posX = lot.position?.x ?? 0;
        const posZ = lot.position?.z ?? 0;
        const pts = [
          { x: posX - halfW, y: posZ - halfL },
          { x: posX + halfW, y: posZ - halfL },
          { x: posX + halfW, y: posZ + halfL },
          { x: posX - halfW, y: posZ + halfL },
        ];
        for (let i = 0; i < pts.length; i++) {
          const p1 = pts[i];
          const p2 = pts[(i + 1) % pts.length];
          this.addDXFLine(lines, 'LOT_BOUNDARY', p1.x, -p1.y, p2.x, -p2.y);
        }
      }
    }

    // 2. Export Roads
    for (const edge of roadManager.graph.edges.values()) {
      const p1 = roadManager.graph.nodes.get(edge.startNodeId)?.position;
      const p2 = roadManager.graph.nodes.get(edge.endNodeId)?.position;
      if (p1 && p2) {
        this.addDXFLine(lines, 'ROAD_NETWORK', p1.x, -p1.z, p2.x, -p2.z);
      }
    }

    // 3. Export Buildings & Interior Partitions
    for (const bld of buildingManager.buildings.values()) {
      const cos = Math.cos(bld.rotationY);
      const sin = Math.sin(bld.rotationY);
      const hw = bld.width / 2;
      const hl = bld.length / 2;

      // Outer Footprint Rectangle
      const localCorners = [
        { x: -hw, y: -hl },
        { x: hw, y: -hl },
        { x: hw, y: hl },
        { x: -hw, y: hl }
      ];
      const worldCorners = localCorners.map(c => ({
        x: bld.position.x + (c.x * cos - c.y * sin),
        y: bld.position.z + (c.x * sin + c.y * cos)
      }));

      for (let i = 0; i < worldCorners.length; i++) {
        const p1 = worldCorners[i];
        const p2 = worldCorners[(i + 1) % worldCorners.length];
        this.addDXFLine(lines, 'BUILDING_WALLS', p1.x, -p1.y, p2.x, -p2.y);
      }

      // Interior Partition Walls
      if (bld.interiorLayouts && bld.interiorLayouts.length > 0) {
        const groundLayout = bld.interiorLayouts[0];
        for (const wall of groundLayout.walls) {
          const w1 = {
            x: bld.position.x + (wall.start.x * cos - wall.start.y * sin),
            y: bld.position.z + (wall.start.x * sin + wall.start.y * cos)
          };
          const w2 = {
            x: bld.position.x + (wall.end.x * cos - wall.end.y * sin),
            y: bld.position.z + (wall.end.x * sin + wall.end.y * cos)
          };
          this.addDXFLine(lines, 'INTERIOR_PARTITIONS', w1.x, -w1.y, w2.x, -w2.y);
        }

        // Room Labels
        for (const room of groundLayout.rooms) {
          const rx = bld.position.x + (room.labelPosition.x * cos - room.labelPosition.y * sin);
          const ry = bld.position.z + (room.labelPosition.x * sin + room.labelPosition.y * cos);
          this.addDXFText(lines, 'INTERIOR_PARTITIONS', `${room.name} (${room.areaM2.toFixed(1)}m²)`, rx, -ry, 0.45);
        }
      }
    }

    lines.push('0', 'ENDSEC', '0', 'EOF');
    return lines.join('\n');
  }

  private static addDXFLine(lines: string[], layer: string, x1: number, y1: number, x2: number, y2: number): void {
    lines.push('0', 'LINE', '8', layer);
    lines.push('10', x1.toFixed(3), '20', y1.toFixed(3), '30', '0.0');
    lines.push('11', x2.toFixed(3), '21', y2.toFixed(3), '31', '0.0');
  }

  private static addDXFText(lines: string[], layer: string, text: string, x: number, y: number, height: number): void {
    lines.push('0', 'TEXT', '8', layer);
    lines.push('10', x.toFixed(3), '20', y.toFixed(3), '30', '0.0');
    lines.push('40', height.toFixed(3));
    lines.push('1', text);
  }

  /**
   * Exports master scene or building group to glTF / GLB format.
   */
  public static async exportToGLTF(targetObject: THREE.Object3D, filename: string = 'arscity_model.gltf'): Promise<void> {
    const exporter = new GLTFExporter();
    exporter.parse(
      targetObject,
      (gltf) => {
        const output = typeof gltf === 'string' ? gltf : JSON.stringify(gltf, null, 2);
        const blob = new Blob([output], { type: 'application/json' });
        this.triggerDownload(blob, filename);
      },
      (error) => {
        console.error('Error exporting glTF:', error);
      },
      { binary: false, embedImages: true }
    );
  }

  /**
   * Exports master scene or building group to Wavefront OBJ format.
   */
  public static exportToOBJ(targetObject: THREE.Object3D, filename: string = 'arscity_model.obj'): void {
    const exporter = new OBJExporter();
    const result = exporter.parse(targetObject);
    const blob = new Blob([result], { type: 'text/plain' });
    this.triggerDownload(blob, filename);
  }

  /**
   * Downloads DXF file directly to browser.
   */
  public static downloadDXF(dxfContent: string, filename: string = 'arscity_denah.dxf'): void {
    const blob = new Blob([dxfContent], { type: 'application/dxf' });
    this.triggerDownload(blob, filename);
  }

  /**
   * Exports entire city state into compressed binary .arscity format using CompressionStream('gzip').
   * Fully offline and standards-compliant.
   */
  public static async exportToArscity(data: CitySaveData): Promise<Blob> {
    const jsonString = JSON.stringify(data);
    const textBlob = new Blob([jsonString], { type: 'application/json' });

    if (typeof CompressionStream !== 'undefined' && typeof Response !== 'undefined') {
      try {
        const stream = textBlob.stream();
        const compressedStream = stream.pipeThrough(new CompressionStream('gzip'));
        const response = new Response(compressedStream);
        return await response.blob();
      } catch (err) {
        console.warn('[RealWorldExporter] CompressionStream error, returning plain blob:', err);
        return textBlob;
      }
    }

    return textBlob;
  }

  /**
   * Imports and decompresses .arscity file using DecompressionStream('gzip').
   */
  public static async importFromArscity(fileOrBlob: Blob): Promise<CitySaveData> {
    if (typeof DecompressionStream !== 'undefined' && typeof Response !== 'undefined') {
      try {
        const stream = fileOrBlob.stream();
        const decompressedStream = stream.pipeThrough(new DecompressionStream('gzip'));
        const response = new Response(decompressedStream);
        const jsonText = await response.text();
        const rawData = JSON.parse(jsonText);
        return CitySerializer.migrateCityData(rawData);
      } catch (decompError) {
        try {
          const text = await fileOrBlob.text();
          const rawData = JSON.parse(text);
          return CitySerializer.migrateCityData(rawData);
        } catch {
          throw new Error('Gagal membaca berkas .arscity: Format kompresi atau JSON tidak sah.');
        }
      }
    }

    const text = await fileOrBlob.text();
    const rawData = JSON.parse(text);
    return CitySerializer.migrateCityData(rawData);
  }

  /**
   * Direct browser trigger for downloading compressed .arscity file
   */
  public static async downloadArscityFile(data: CitySaveData, filename?: string): Promise<void> {
    const blob = await this.exportToArscity(data);
    const safeTitle = (data.cityTitle || 'kota_arscity').toLowerCase().replace(/[^a-z0-9_-]/g, '_');
    const targetFilename = filename || `${safeTitle}.arscity`;
    this.triggerDownload(blob, targetFilename);
  }

  public static triggerDownload(blob: Blob, filename: string): void {
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = filename;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
  }

  /**
   * Exports a 2D Architectural Section Cut (Terrain profile + sliced Building walls, slabs, and roofs)
   * along `axis = sliceCoord` to AutoCAD-compatible 2D DXF format.
   */
  public static exportSectionCutToDXF(
    engine: Engine,
    axis: 'x' | 'z' = 'z',
    sliceCoord: number = 0
  ): string {
    const lines: string[] = [];
    lines.push('0', 'SECTION', '2', 'HEADER', '9', '$ACADVER', '1', 'AC1009', '0', 'ENDSEC');
    lines.push('0', 'SECTION', '2', 'TABLES', '0', 'TABLE', '2', 'LAYER', '70', '4');
    lines.push('0', 'LAYER', '2', 'SECTION_GROUND', '70', '0', '62', '3', '6', 'CONTINUOUS');
    lines.push('0', 'LAYER', '2', 'SECTION_WALLS', '70', '0', '62', '7', '6', 'CONTINUOUS');
    lines.push('0', 'LAYER', '2', 'SECTION_SLABS', '70', '0', '62', '4', '6', 'CONTINUOUS');
    lines.push('0', 'LAYER', '2', 'SECTION_ROOF', '70', '0', '62', '1', '6', 'CONTINUOUS');
    lines.push('0', 'ENDTAB', '0', 'ENDSEC', '0', 'SECTION', '2', 'ENTITIES');

    const mapSize = engine.terrain?.size || 400;
    const half = mapSize * 0.5;
    const step = Math.max(4, mapSize / 80);

    // 1. Sample Terrain Elevation Section Profile
    for (let u = -half; u < half; u += step) {
      const uNext = Math.min(half, u + step);
      const y1 = engine.terrain ? (axis === 'z' ? engine.terrain.getHeightAt(u, sliceCoord) : engine.terrain.getHeightAt(sliceCoord, u)) : 0;
      const y2 = engine.terrain ? (axis === 'z' ? engine.terrain.getHeightAt(uNext, sliceCoord) : engine.terrain.getHeightAt(sliceCoord, uNext)) : 0;
      this.addDXFLine(lines, 'SECTION_GROUND', u, y1, uNext, y2);
    }

    // 2. Slice Buildings Intersecting Plane `axis = sliceCoord`
    for (const bld of engine.buildingManager.buildings.values()) {
      const perpCenter = axis === 'z' ? bld.position.z : bld.position.x;
      const spanPerp = (axis === 'z' ? bld.length : bld.width) * 0.5;
      if (Math.abs(perpCenter - sliceCoord) > spanPerp + 0.5) continue;

      const uCenter = axis === 'z' ? bld.position.x : bld.position.z;
      const halfSpanU = (axis === 'z' ? bld.width : bld.length) * 0.5;
      const uMin = uCenter - halfSpanU;
      const uMax = uCenter + halfSpanU;
      const baseY = bld.position.y;
      const floors = Math.max(1, bld.floorCount || 1);
      const fh = bld.floorHeight || 3.2;
      const topY = baseY + floors * fh;

      // Left & Right cut walls
      this.addDXFLine(lines, 'SECTION_WALLS', uMin, baseY, uMin, topY);
      this.addDXFLine(lines, 'SECTION_WALLS', uMax, baseY, uMax, topY);

      // Floor slabs
      for (let f = 0; f <= floors; f++) {
        const sy = baseY + f * fh;
        this.addDXFLine(lines, 'SECTION_SLABS', uMin, sy, uMax, sy);
      }

      // Roof silhouette
      const overhang = bld.roofOverhang ?? 1.2;
      const ridgeH = bld.roofType === 'flat' ? 0.4 : 2.6;
      this.addDXFLine(lines, 'SECTION_ROOF', uMin - overhang, topY, uCenter, topY + ridgeH);
      this.addDXFLine(lines, 'SECTION_ROOF', uCenter, topY + ridgeH, uMax + overhang, topY);
    }

    lines.push('0', 'ENDSEC', '0', 'EOF');
    return lines.join('\n');
  }

  /**
   * Generates a complete print-ready HTML/PDF Architectural Studio Report with Matte Pastel DESIGN.md tokens and 0 Unicode emojis.
   */
  public static generateArchitecturalStudioReportHTML(
    engine: Engine,
    options?: { title?: string; snapshotDataUrl?: string }
  ): string {
    const title = options?.title || 'Laporan Studio Arsitektur & Tata Kota Arscity';
    const score = cityScoreAnalyzer.evaluateCity(
      engine.buildingManager,
      engine.roadManager,
      engine.landscapeManager,
      engine.lotManager
    );
    const rab = costEstimator.estimateCityBudget(engine.buildingManager, engine.roadManager, engine.landscapeManager);
    const flood = engine.floodSimulationSystem?.getTelemetry();
    const transit = engine.transitWalkabilitySystem?.getReport();
    const corridor = analyzeStreetCorridor({
      averageBuildingHeightMeters: 7.5,
      streetWidthMeters: 10,
      hasTrees: engine.landscapeManager.items.size > 0,
      buildingHeightsInRowFloors: [2, 3, 2],
    });

    const lotRows: string[] = [];
    for (const lot of engine.lotManager.lots.values()) {
      const m = lot.metrics;
      lotRows.push(
        `<tr><td>${lot.name}</td><td>${lot.zone}</td><td>${m.kdbPercent}%</td><td>${m.klbRatio}</td><td>${m.kdhPercent}%</td><td>${m.gsbFrontActualM}m</td><td>${lot.violations.length}</td></tr>`
      );
    }

    const previewImg = options?.snapshotDataUrl
      ? `<div style="margin:14px 0;border:2px solid #0A2E5B;border-radius:12px;overflow:hidden;"><img src="${options.snapshotDataUrl}" alt="Pratinjau Kota" style="width:100%;max-height:320px;object-fit:cover;display:block;"/></div>`
      : '';

    return `<!DOCTYPE html>
<html lang="id">
<head>
<meta charset="UTF-8"/>
<title>${title}</title>
<style>
  @page { size: A4 portrait; margin: 14mm; }
  body { font-family: "Plus Jakarta Sans", system-ui, sans-serif; color: #0A2E5B; background: #FFFFFF; margin: 0; padding: 20px; }
  .header { background: #D3EFFA; border: 2px solid #0A2E5B; border-radius: 14px; padding: 16px 20px; display: flex; justify-content: space-between; align-items: center; }
  .badge { background: #FC8296; color: #0A2E5B; font-family: "JetBrains Mono", monospace; font-weight: 700; padding: 4px 10px; border-radius: 8px; border: 1.5px solid #0A2E5B; font-size: 12px; }
  .kpi-grid { display: grid; grid-template-columns: repeat(4, 1fr); gap: 10px; margin: 16px 0; }
  .kpi { background: #F0F9FF; border: 1.5px solid #0A2E5B; border-radius: 10px; padding: 10px 12px; }
  .kpi-label { font-size: 11px; opacity: 0.8; text-transform: uppercase; font-weight: 700; }
  .kpi-val { font-family: "JetBrains Mono", monospace; font-size: 18px; font-weight: 700; margin-top: 4px; }
  table { width: 100%; border-collapse: collapse; margin-top: 10px; font-size: 12px; }
  th, td { border: 1px solid #0A2E5B; padding: 6px 8px; text-align: left; }
  th { background: #0A2E5B; color: #D3EFFA; }
  h2 { font-size: 15px; border-bottom: 2px solid #0A2E5B; padding-bottom: 4px; margin-top: 18px; }
</style>
</head>
<body>
  <div class="header">
    <div>
      <h1 style="margin:0;font-size:19px;">${title}</h1>
      <div style="font-size:12px;margin-top:4px;">Dokumen Evaluasi Tata Ruang, Kepatuhan SNI, Hidrologi &amp; Estetika Kota</div>
    </div>
    <div class="badge">SKOR KOTA: ${score.overallSustainabilityScore}/100</div>
  </div>
  ${previewImg}
  <div class="kpi-grid">
    <div class="kpi"><div class="kpi-label">Bangunan</div><div class="kpi-val">${engine.buildingManager.buildings.size}</div></div>
    <div class="kpi"><div class="kpi-label">Estimasi RAB</div><div class="kpi-val">${rab.formattedTotalCityCost}</div></div>
    <div class="kpi"><div class="kpi-label">Genangan Banjir 2D</div><div class="kpi-val">${flood?.floodedAreaM2 ?? 0} m2</div></div>
    <div class="kpi"><div class="kpi-label">Walkability 15-Mnt</div><div class="kpi-val">${transit?.walkabilityScore ?? 0}/100</div></div>
  </div>
  <h2>Evaluasi Kepatuhan Kavling (KDB / KLB / KDH / GSB)</h2>
  <table>
    <thead><tr><th>Kavling</th><th>Zona</th><th>KDB</th><th>KLB</th><th>KDH</th><th>GSB Depan</th><th>Pelanggaran</th></tr></thead>
    <tbody>${lotRows.length > 0 ? lotRows.join('') : '<tr><td colspan="7">Belum ada kavling terdaftar.</td></tr>'}</tbody>
  </table>
  <h2>Rekomendasi Estetika &amp; Kualitas Ruang (Skor Koridor ${corridor.overallStreetAestheticScore}/100)</h2>
  <ul>${
    corridor.recommendations.length > 0
      ? corridor.recommendations.map((rec) => `<li>${rec}</li>`).join('')
      : `<li>Koridor jalan memiliki kualitas proporsi (${corridor.spatialStatus}) dan kontinuitas yang baik.</li>`
  }</ul>
</body>
</html>`;
  }

  public static exportArchitecturalStudioReport(
    engine: Engine,
    title: string = 'Laporan Studio Arscity'
  ): string {
    const html = this.generateArchitecturalStudioReportHTML(engine, { title });
    if (typeof document !== 'undefined' && typeof Blob !== 'undefined') {
      const blob = new Blob([html], { type: 'text/html;charset=utf-8' });
      this.triggerDownload(blob, 'arscity_laporan_studio.html');
    }
    return html;
  }

  /**
   * Encodes active city state as a compact UTF-8 Base64 shareable string code.
   */
  public static encodeShareableCityCode(engine: Engine): string {
    const data = CitySerializer.serializeCity(engine);
    const json = JSON.stringify(data);
    if (typeof TextEncoder !== 'undefined') {
      const bytes = new TextEncoder().encode(json);
      let bin = '';
      for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
      if (typeof btoa === 'function') return `ARSCITY1:${btoa(bin)}`;
    }
    return `ARSCITY1:${Buffer.from(json, 'utf8').toString('base64')}`;
  }

  public static decodeShareableCityCode(code: string): CitySaveData | null {
    const trimmed = (code || '').trim();
    const b64 = trimmed.startsWith('ARSCITY1:') ? trimmed.slice(9) : trimmed;
    if (!b64) return null;
    try {
      let json = '';
      if (typeof atob === 'function' && typeof TextDecoder !== 'undefined') {
        const bin = atob(b64);
        const bytes = new Uint8Array(bin.length);
        for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
        json = new TextDecoder().decode(bytes);
      } else {
        json = Buffer.from(b64, 'base64').toString('utf8');
      }
      return CitySerializer.migrateCityData(JSON.parse(json));
    } catch {
      return null;
    }
  }
}
